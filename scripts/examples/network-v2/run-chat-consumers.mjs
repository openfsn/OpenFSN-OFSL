#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  classifyCmakeFailure,
  ConsumerBlockedError,
  ConsumerContractError,
  findArtifact,
  isNetworkV2ReleaseVersion,
  readMaterializedSdkManifest,
  resolveNetworkV2ReleaseVersion,
  runConsumerCmake,
  selectConsumerExecutable,
  verifyConsumerRuntime,
} from './run-consumers.mjs';
import { runServerGatewayConsumers } from './run-server-gateway-consumers.mjs';
import { runConsumers } from './run-consumers.mjs';
import {
  assertNoWorkspaceLeakageTrace,
  assertSourceFreeTrace,
} from './run-foundation-consumers.mjs';
import { startLoopbackFixtureProcess } from './loopback-fixture.mjs';
import {
  ChatProcessBlockedError as ChatBlockedError,
  ChatProcessContractError as ChatContractError,
  delay,
  parseSingleJson,
  startProcess,
  stopProcess,
  validateReadyReceipt,
  waitForReady,
} from './chat-process-lifecycle.mjs';
import { runBrowserProjection } from './chat-browser-projection.mjs';
import {
  assertNativeCmakeCacheConfiguration,
  resolveNativeCmakeToolchain,
} from '../../native/native-cmake-toolchain.mjs';
import { resolveVisualStudioVcvars } from '../../native/resolve-native-tools.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const vectorPath = path.resolve(root, 'tests/modules/network/vectors/network-v2-vectors.json');
const chatRoot = path.resolve(root, 'examples/network-v2/chat');
const tempRoot = path.resolve(process.env.OFSL_CHAT_CONSUMER_TEMP_ROOT ?? path.resolve(root, 'temp/network-v2/chat-consumers'));
const tempRelative = path.relative(path.resolve(root, 'temp'), tempRoot);
if (tempRelative.startsWith('..') || path.isAbsolute(tempRelative)) {
  throw new Error(`聊天 consumer 临时目录必须位于 ${path.resolve(root, 'temp')} 内：${tempRoot}`);
}
const diagnostics = new Set(['dns', 'tcp', 'udp', 'server', 'gateway']);
const chatExecutableNames = Object.freeze({
  server: 'ofsl_network_chat_server.exe',
  client: 'ofsl_network_chat_client.exe',
});
const requiredNativeToolset = '14.36.32532';
export function parseArguments(args = process.argv.slice(2)) {
  const value = (name) => {
    const inline = args.find((item) => item.startsWith(`--${name}=`));
    if (inline) return inline.slice(name.length + 3);
    const index = args.indexOf(`--${name}`);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const diagnosticIndex = args.indexOf('--diagnostic');
  if (diagnosticIndex >= 0 && typeof args[diagnosticIndex + 1] !== 'string') {
    throw new ChatContractError('--diagnostic 缺少值');
  }
  const diagnostic = value('diagnostic');
  if (diagnostic !== undefined && !diagnostics.has(diagnostic)) {
    throw new ChatContractError(`未知 diagnostic：${diagnostic ?? ''}`);
  }
  let version;
  try {
    version = resolveNetworkV2ReleaseVersion(args);
  } catch (error) {
    throw new ChatContractError(error instanceof Error ? error.message : String(error));
  }
  const caseOptions = args.filter((item) => item === '--case' || item === '--case-id'
    || item.startsWith('--case=') || item.startsWith('--case-id='));
  if (caseOptions.length > 1) throw new ChatContractError('--case 与 --case-id 只能指定一个');
  const caseId = value('case') ?? value('case-id');
  if (caseOptions.length > 0 && (!caseId || typeof caseId !== 'string')) throw new ChatContractError('--case 缺少值');
  if (diagnostic !== undefined && caseId !== undefined) throw new ChatContractError('--diagnostic 与 --case 互斥');
  return {
    releaseVersion: version,
    diagnostic,
    caseId,
    browser: value('browser') ?? 'chromium',
    ciJson: args.includes('--ci-json'),
  };
}

function sha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function run(command, args, cwd, input = undefined) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    input,
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error ? String(result.error.message) : null,
  };
}

function allowedChatExecutable(kind, executable, buildRoot) {
  const expectedName = chatExecutableNames[kind];
  const resolved = path.resolve(executable);
  const rootPath = path.resolve(buildRoot);
  const relative = path.relative(rootPath, resolved);
  if (!expectedName
    || path.basename(resolved).toLowerCase() !== expectedName
    || !existsSync(resolved)
    || relative.startsWith('..')
    || path.isAbsolute(relative)) {
    throw new ChatContractError(`聊天 ${kind} EXE 不在显式 allowlist：${resolved}`);
  }
  return resolved;
}

function runChatExecutable(kind, executable, buildRoot, args, cwd, input = undefined) {
  return run(allowedChatExecutable(kind, executable, buildRoot), args, cwd, input);
}

function startChatExecutable(kind, executable, buildRoot, args, cwd) {
  return startProcess(allowedChatExecutable(kind, executable, buildRoot), args, cwd);
}

function walk(directory) {
  if (!existsSync(directory) || !lstatSync(directory).isDirectory()) return [];
  const files = [];
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const child = path.join(current, entry.name);
      if (entry.isDirectory()) visit(child);
      else files.push(child);
    }
  };
  visit(directory);
  return files;
}

function assertNoLinks(target, label) {
  for (const candidate of [target, ...walk(target)]) {
    const stat = lstatSync(candidate);
    if (stat.isSymbolicLink() || (stat.isDirectory() && stat.isReparsePoint?.())) {
      throw new ChatContractError(`${label} 禁止 Junction/symlink：${candidate}`);
    }
  }
}

function loadVectors(caseId = undefined, releaseVersion) {
  if (!isNetworkV2ReleaseVersion(releaseVersion)) throw new ChatContractError('聊天 consumer 必须提供有效 --release-version');
  if (!existsSync(vectorPath)) throw new ChatBlockedError(`缺少 Network vector SSOT：${vectorPath}`);
  const text = readFileSync(vectorPath, 'utf8');
  const manifest = JSON.parse(text);
  const cases = manifest.cases?.filter((item) => item.scenario === 'network_chat' && /^NET-CHAT-/u.test(item.id)) ?? [];
  if (cases.length < 18) throw new ChatContractError(`聊天向量少于 18 个：${cases.length}`);
  if (new Set(cases.map((item) => item.id)).size !== cases.length) throw new ChatContractError('聊天向量 id 必须唯一');
  if (caseId !== undefined && !cases.some((item) => item.id === caseId)) {
    throw new ChatContractError(`未找到聊天 case：${caseId}`);
  }
  const selected = caseId === undefined ? cases : cases.filter((item) => item.id === caseId);
  return { manifest, text, cases: selected.map((item) => ({ ...item, version: releaseVersion })), digest: sha256(vectorPath) };
}

function packageArtifact(name, version) {
  const artifact = findArtifact(name, version);
  return { name, version, path: artifact, sha256: sha256(artifact) };
}

function compositionPath(name, releaseVersion) {
  const materialized = readMaterializedSdkManifest(releaseVersion, [name]);
  return materialized.compositions[name].path;
}

function stageComposition(name, runRoot, releaseVersion) {
  const source = compositionPath(name, releaseVersion);
  const destination = path.resolve(runRoot, 'packages', name, 'cpp');
  mkdirSync(path.dirname(destination), { recursive: true });
  cpSync(source, destination, { recursive: true });
  assertNoLinks(destination, `${name} 临时 CMake package`);
  return destination;
}

function packageInventory(composition, materializedPrefix) {
  const files = walk(composition)
    .filter((file) => /\.(?:h|hpp|lib|dll|wasm|js|json|cmake)$/iu.test(file))
    .map((file) => ({
      path: path.relative(composition, file).replaceAll('\\', '/'),
      sha256: sha256(file),
    }));
  return { root: composition, sha256: materializedPrefix.sha256, files };
}

function stageProject(source, destination, releaseVersion) {
  mkdirSync(path.dirname(destination), { recursive: true });
  cpSync(source, destination, { recursive: true });
  const descriptorPath = path.resolve(destination, 'example.json');
  const sourceVersion = existsSync(descriptorPath) ? JSON.parse(readFileSync(descriptorPath, 'utf8')).version : undefined;
  if (sourceVersion && sourceVersion !== releaseVersion) {
    for (const file of walk(destination).filter((candidate) => /\.(?:cpp|cmake|json|md|hpp|h|txt)$/iu.test(candidate))) {
      const sourceText = readFileSync(file, 'utf8');
      if (sourceText.includes(sourceVersion)) writeFileSync(file, sourceText.replaceAll(sourceVersion, releaseVersion), 'utf8');
    }
  }
  assertNoLinks(destination, '临时 source-free consumer');
  return destination;
}

function discoverVcvars() {
  return resolveVisualStudioVcvars({
    requiredEdition: 'Professional',
    requiredToolset: requiredNativeToolset,
  })[0] ?? null;
}

export function assertChatConsumerTrace(trace, options = {}) {
  if (typeof trace !== 'string' || trace.trim().length === 0) {
    throw new ChatContractError('C++ compile/link trace 为空');
  }
  const implementationSourceHits = assertSourceFreeTrace(trace, options.projectRoot ?? root);
  const workspaceLeakageHits = assertNoWorkspaceLeakageTrace(trace, {
    projectRoot: options.projectRoot ?? root,
    allowedRoots: options.allowedRoots ?? [],
  });
  const expectedLibraries = options.expectedLibraries ?? [];
  const linkCommands = String(trace)
    .split(/\r?\n/u)
    .filter(isConcreteLinkCommand);
  const linkedLibraries = expectedLibraries.filter((library) => linkCommands
    .some((command) => linkCommandContainsLibrary(command, library)));
  if (linkedLibraries.length !== expectedLibraries.length) {
    throw new ChatContractError(`C++ compile/link trace 未证明真实链接命令包含聊天 aggregate target：${expectedLibraries.join(', ')}`);
  }
  return { implementationSourceHits, workspaceLeakageHits, linkedLibraries, linkCommands };
}

export function compileCommandsInventory(buildRoot, expectedSource, options = {}) {
  const compilePath = path.resolve(buildRoot, 'compile_commands.json');
  if (!existsSync(compilePath)) throw new ChatContractError(`缺少 compile_commands.json：${compilePath}`);
  const commands = JSON.parse(readFileSync(compilePath, 'utf8'));
  if (!Array.isArray(commands)) throw new ChatContractError(`compile_commands.json 必须是数组：${compilePath}`);
  const compileCommandSourceHits = [];
  const sourceFiles = commands.map((entry) => {
    const entryDirectory = resolveCompileEntryDirectory(buildRoot, entry);
    const command = readCompileEntryCommand(entry);
    compileCommandSourceHits.push(...assertCompileEntrySourceFree(command, {
      entryDirectory,
      projectRoot: options.projectRoot ?? root,
    }));
    return path.isAbsolute(entry.file)
      ? path.resolve(entry.file)
      : path.resolve(entryDirectory, entry.file);
  });
  if (sourceFiles.length !== 1 || sourceFiles[0] !== path.resolve(expectedSource)) {
    throw new ChatContractError(`source-free C++ 编译清单异常：${sourceFiles.join(', ')}`);
  }
  const trace = options.trace ?? '';
  return {
    sourceFiles,
    compileCommandSourceHits,
    ...assertChatConsumerTrace(trace, options),
  };
}

function readCompileEntryCommand(entry) {
  const commandParts = [];
  if (typeof entry?.command === 'string' && entry.command.trim().length > 0) commandParts.push(entry.command);
  if (Array.isArray(entry?.arguments) && entry.arguments.length > 0) commandParts.push(entry.arguments.join(' '));
  if (commandParts.length === 0) throw new ChatContractError('compile_commands.json entry 缺少 command/arguments');
  return commandParts.join('\n');
}

function resolveCompileEntryDirectory(buildRoot, entry) {
  if (typeof entry?.directory !== 'string' || entry.directory.trim().length === 0) return path.resolve(buildRoot);
  return path.isAbsolute(entry.directory)
    ? path.resolve(entry.directory)
    : path.resolve(buildRoot, entry.directory);
}

function assertCompileEntrySourceFree(command, { entryDirectory, projectRoot }) {
  const absoluteSourceHits = assertSourceFreeTrace(command, projectRoot);
  const relativeCandidates = extractCompileCommandPathCandidates(command);
  const resolvedCandidates = [];
  for (const candidate of relativeCandidates) {
    if (path.isAbsolute(candidate)) continue;
    for (const base of [entryDirectory, projectRoot]) {
      resolvedCandidates.push(path.resolve(base, candidate));
    }
  }
  const relativeSourceHits = resolvedCandidates.length > 0
    ? assertSourceFreeTrace(resolvedCandidates.join('\n'), projectRoot)
    : [];
  return [...absoluteSourceHits, ...relativeSourceHits];
}

function extractCompileCommandPathCandidates(command) {
  const tokens = String(command).match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/gu) ?? [];
  const candidates = [];
  for (const token of tokens) {
    const stripped = token.replace(/^['"]|['"]$/gu, '').replace(/[;,]+$/gu, '');
    if (!stripped) continue;
    candidates.push(stripped);
    const withoutPrefix = stripped.replace(/^(?:[-/]external:)?i/iu, '')
      .replace(/^[-/](?:fo|fd)/iu, '');
    if (withoutPrefix !== stripped) candidates.push(withoutPrefix);
  }
  return candidates;
}

function isConcreteLinkCommand(line) {
  const trimmed = String(line).trim();
  if (!trimmed || trimmed.startsWith('#') || /^(?:description|target)\s*=/iu.test(trimmed)) return false;
  if (/(?:^|[\\/\s"'=])link\.exe(?:["']?)(?:\s|$)/iu.test(trimmed)) return true;
  const tokens = trimmed.match(/"[^"]*"|'[^']*'|[^\s"']+/gu)
    ?.map((token) => token.replace(/^["']|["']$/gu, '')) ?? [];
  if (tokens.some((token) => ['-c', '-E', '-S'].includes(token))) return false;
  const hasCompilerDriver = tokens.some((token) => {
    const executable = token.replaceAll('\\', '/').split('/').at(-1) ?? '';
    return /^(?:(?:[a-z0-9_]+-)+)?(?:c\+\+|g\+\+|clang\+\+)(?:-[0-9.]+)?$/iu.test(executable);
  });
  if (!hasCompilerDriver) return false;
  return tokens.some((token) => /\.(?:a|dylib|so(?:\.[0-9]+)*)(?:[,;)]+)?$/iu.test(token)
    || /^-l(?::)?[^\s]+$/u.test(token));
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function linkCommandContainsLibrary(command, library) {
  const escaped = escapeRegExp(library);
  const artifact = new RegExp(
    `(?:^|[\\\\/\\s"'=])(?:lib)?${escaped}(?:\\.lib|\\.a|\\.dylib|\\.so(?:\\.[0-9]+)*)(?=$|[\\s"',;)])`,
    'iu',
  );
  const linkerFlag = new RegExp(
    `(?:^|\\s)-l(?::lib)?${escaped}(?:\\.a|\\.dylib|\\.so(?:\\.[0-9]+)*)?(?=$|\\s)`,
    'iu',
  );
  return artifact.test(command) || linkerFlag.test(command);
}

function buildNativeProject({ kind, runRoot, releaseVersion: version }) {
  const sourceProject = path.resolve(chatRoot, kind, 'cpp');
  const staged = stageProject(sourceProject, path.resolve(runRoot, `${kind}-source`), version);
  const buildRoot = path.resolve(runRoot, `${kind}-build`);
  const vcvars = discoverVcvars();
  if (process.platform === 'win32' && !vcvars) throw new ChatBlockedError('未发现可用的 VS x64 vcvars64.bat');
  let nativeToolchain = null;
  if (process.platform === 'win32') {
    nativeToolchain = resolveNativeCmakeToolchain({ vcvars, cwd: root });
    if (nativeToolchain.key !== `msvc-${requiredNativeToolset}`) {
      throw new ChatContractError(`Native chat 必须使用 exact Professional MSVC toolset ${requiredNativeToolset}：${nativeToolchain.key}`);
    }
  }
  const composition = kind === 'server' ? 'network_server' : 'network_http';
  const compositionNames = kind === 'server' ? ['network_server'] : ['network_http', 'network_websocket'];
  const materialized = readMaterializedSdkManifest(version, compositionNames);
  const prefix = stageComposition(composition, runRoot, version);
  const args = [
    '-S', staged,
    '-B', buildRoot,
    '-G', 'Ninja',
    '-DCMAKE_BUILD_TYPE=Release',
    '-DCMAKE_EXPORT_COMPILE_COMMANDS=ON',
    `-DCMAKE_PREFIX_PATH=${prefix}`,
  ];
  if (nativeToolchain) {
    args.push(`-DCMAKE_C_COMPILER=${nativeToolchain.compiler}`);
    args.push(`-DCMAKE_CXX_COMPILER=${nativeToolchain.compiler}`);
    args.push(`-DCMAKE_LINKER=${nativeToolchain.linker}`);
    args.push('-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded');
  }
  if (kind === 'client') {
    args.push(`-DOFSL_NETWORK_HTTP_PREFIX=${prefix}`);
    args.push(`-DOFSL_NETWORK_WEBSOCKET_PREFIX=${stageComposition('network_websocket', runRoot, version)}`);
  } else {
    args.push(`-DOFSL_NETWORK_SERVER_PREFIX=${prefix}`);
  }
  const configure = runConsumerCmake({ vcvars, args, cwd: root });
  if (configure.status === 0 && nativeToolchain) {
    assertNativeCmakeCacheConfiguration({
      cachePath: path.resolve(buildRoot, 'CMakeCache.txt'),
      toolchain: nativeToolchain,
      generator: 'Ninja',
      generatorInstance: '',
      generatorToolset: '',
      runtimeLibrary: 'MultiThreaded',
    });
  }
  const build = configure.status === 0
    ? runConsumerCmake({ vcvars, args: ['--build', buildRoot, '--config', 'Release', '--verbose'], cwd: root })
    : null;
  const buildStatus = classifyCmakeFailure(configure, build);
  if (buildStatus) {
    return { status: buildStatus, configure, build, sourceRoot: staged, buildRoot, package: packageInventory(prefix, materialized.compositions[composition]), materialized, version };
  }
  const executableName = kind === 'server' ? 'ofsl_network_chat_server' : 'ofsl_network_chat_client';
  const executable = selectConsumerExecutable(walk(buildRoot), executableName);
  if (!executable) throw new ChatContractError(`构建成功但缺少 ${executableName}`);
  const inventory = compileCommandsInventory(buildRoot, path.resolve(staged, 'main.cpp'), {
    trace: [
      build.stdout,
      build.stderr,
      existsSync(path.resolve(buildRoot, 'build.ninja'))
        ? readFileSync(path.resolve(buildRoot, 'build.ninja'), 'utf8')
        : '',
    ].join('\n'),
    projectRoot: root,
    allowedRoots: [runRoot],
    expectedLibraries: kind === 'server'
      ? ['ofsl_network_server_static']
      : ['ofsl_network_http_static', 'ofsl_network_websocket_static'],
  });
  const nativeRuntime = verifyConsumerRuntime(executable, materialized);
  return { status: 'pass', delivery: 'materialized-cmake', executable, sourceRoot: staged, buildRoot, package: packageInventory(prefix, materialized.compositions[composition]), inventory, materialized, nativeRuntime, nativeToolchain, version };
}

export function projectionFor(vector) {
  const input = vector.input ?? {};
  const lines = [`CASE ${vector.id}`, `TRANSPORT ${input.transport ?? 'http'}`];
  if (input.method) lines.push(`METHOD ${input.method}`);
  if (input.route) lines.push(`ROUTE ${input.route}`);
  for (const [name, value] of Object.entries(input.headers ?? {})) lines.push(`HEADER ${name}:${value}`);
  if (input.permissions) lines.push(`PERMISSIONS ${input.permissions.join(',') || '[]'}`);
  if (input.rawBytesHex) lines.push(`RAW ${input.rawBytesHex}`);
  for (const frame of input.frames ?? []) {
    lines.push(`HEX_FRAME ${Buffer.from(frame, 'utf8').toString('hex')}`);
  }
  if (input.wire) lines.push(`HEX_FRAME ${Buffer.from(input.wire, 'utf8').toString('hex')}`);
  if (input.delayMs) lines.push(`DELAY_MS ${input.delayMs}`);
  if (input.holdMsAfterJoin) lines.push(`HOLD ${input.holdMsAfterJoin}`);
  if (input.control?.action === 'close') lines.push(`CLOSE ${input.control.code ?? 1000} ${input.control.reason ?? ''}`);
  const expectedCloseCode = vector.expected?.applicationResponse?.closeCode;
  if (input.control?.action !== 'close' && Number.isInteger(expectedCloseCode)) {
    lines.push(`CLOSE ${expectedCloseCode} peer-close`);
  }
  lines.push('END');
  return `${lines.join('\n')}\n`;
}

export function nativeCasePass(vector, result, expectedDigest) {
  const exactOutcome = result.outcome === vector.expected.outcome;
  if (result.schemaVersion !== 'ofsl-network-example@1'
    || result.version !== vectorVersion(vector)
    || result.vectorId !== vector.id
    || result.caseId !== vector.id
    || result.vectorDigest !== expectedDigest
    || result.provider?.requested !== 'native'
    || result.provider?.resolved !== 'native'
    || result.status !== 'pass'
    || result.passed !== 1
    || result.failed !== 0
    || result.cases?.length !== 1
    || result.cases[0]?.id !== vector.id
    || result.cases[0]?.status !== 'pass'
    || !exactOutcome) return false;
  if (vector.expected.outcome === 'success'
    && (result.clientError !== undefined || result.applicationError !== undefined)) return false;
  if (vector.expected.clientError) {
    return result.applicationError === undefined
      && result.clientError?.code === vector.expected.clientError.code
      && result.clientError?.name === vector.expected.clientError.name;
  }
  const transcript = result.transcript ?? [];
  const expectedResponse = vector.expected.applicationResponse;
  const expectedError = vector.expected.applicationError;
  if (expectedError) {
    if (result.clientError !== undefined
      || result.applicationError?.code !== expectedError.code
      || result.applicationError?.wire !== expectedError.wire) return false;
  }
  if (vector.input.transport === 'http') {
    const expectedStatus = expectedResponse?.httpStatus ?? 200;
    const expectedWire = expectedResponse?.wire ?? expectedError?.wire;
    const response = transcript.find((item) => item.startsWith('HTTP RESPONSE '));
    if (!response || !response.startsWith(`HTTP RESPONSE ${expectedStatus} `)) return false;
    if (expectedWire !== undefined && response !== `HTTP RESPONSE ${expectedStatus} ${expectedWire}`) return false;
    return true;
  }
  if (expectedResponse?.sessionState !== undefined
    && (result.sessionState !== expectedResponse.sessionState || result.clientId !== expectedResponse.clientId)) return false;
  const received = transcript.filter((item) => item.startsWith('WS RECV ')).map((item) => item.slice(8));
  const expectedFrames = expectedResponse?.frames ?? [];
  const expectedReceived = [...expectedFrames, ...(expectedError ? [expectedError.wire] : [])];
  if (JSON.stringify(received) !== JSON.stringify(expectedReceived)) return false;
  if (expectedResponse?.closeCode !== undefined
    && (result.closeCode !== expectedResponse.closeCode || result.state !== 'closed')) return false;
  if (expectedResponse?.state !== undefined && result.state !== expectedResponse.state) return false;
  return true;
}

function broadcastReceiverVector(vector) {
  const broadcast = vector.broadcast;
  if (!broadcast) return null;
  return {
    ...vector,
    input: {
      ...vector.input,
      frames: [`JOIN ${broadcast.receiverClientId}`],
      holdMsAfterJoin: broadcast.receiverHoldMs,
    },
    expected: {
      ...vector.expected,
      applicationResponse: {
        ...vector.expected.applicationResponse,
        frames: broadcast.receiverFrames,
        sessionState: 'joined',
        clientId: broadcast.receiverClientId,
      },
    },
  };
}

function receivedFrames(result) {
  return (result?.transcript ?? [])
    .filter((item) => item.startsWith('WS RECV '))
    .map((item) => item.slice(8));
}

export function broadcastCasePass(vector, senderResult, receiverResult, expectedDigest) {
  const broadcast = vector.broadcast;
  const receiverVector = broadcastReceiverVector(vector);
  if (!broadcast || !receiverVector) return false;
  if (!nativeCasePass(vector, senderResult, expectedDigest)
    || !nativeCasePass(receiverVector, receiverResult, expectedDigest)) return false;
  if (senderResult.sessionState !== 'joined' || senderResult.clientId !== broadcast.senderClientId) return false;
  if (receiverResult.sessionState !== 'joined' || receiverResult.clientId !== broadcast.receiverClientId) return false;
  const senderFrames = receivedFrames(senderResult);
  const receiverFrames = receivedFrames(receiverResult);
  return broadcast.senderFrames.every((frame) => senderFrames.includes(frame))
    && broadcast.receiverFrames.every((frame) => receiverFrames.includes(frame));
}

export function validateBroadcastReceiverReadyReceipt(receipt, vectorId, vectorDigest, clientId) {
  if (receipt?.schemaVersion !== 'ofsl-network-chat-join-ready@1'
    || receipt.vectorId !== vectorId
    || receipt.vectorDigest !== vectorDigest
    || receipt.clientId !== clientId
    || receipt.provider !== 'ofsl-native') {
    throw new ChatContractError('receiver join-ready receipt 字段不符合契约');
  }
  return receipt;
}

function readBroadcastReceiverReadyReceipt(readyFile, vectorId, vectorDigest, clientId) {
  if (!existsSync(readyFile)) return null;
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(readyFile, 'utf8'));
  } catch (error) {
    throw new ChatContractError(`receiver join-ready receipt 不是有效 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  return validateBroadcastReceiverReadyReceipt(receipt, vectorId, vectorDigest, clientId);
}

export async function waitForBroadcastReceiverReady({ receiver, server, readyFile, vectorId,
  vectorDigest, clientId, timeoutMs = 10_000 }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const receipt = readBroadcastReceiverReadyReceipt(readyFile, vectorId, vectorDigest, clientId);
    if (receipt) return receipt;
    const state = await Promise.race([
      receiver.exited.then((result) => ({ source: 'receiver', result })),
      server.exited.then((result) => ({ source: 'server', result })),
      delay(25).then(() => null),
    ]);
    if (state) {
      const Failure = state.result.code === 3 ? ChatBlockedError : ChatContractError;
      throw new Failure(`Native ${state.source} 在 receiver JOIN ready 前退出：${state.result.stderr || state.result.code}`);
    }
  }
  throw new ChatContractError(`等待 receiver join-ready receipt 超时：${readyFile}`);
}

export function assertChatReceiptTargetsAvailable(receiptPaths) {
  const existing = receiptPaths.filter((receiptPath) => existsSync(receiptPath));
  if (existing.length > 0) {
    throw new ChatContractError(`聊天 receipt 已存在，拒绝复用或覆盖：${existing.join(', ')}`);
  }
  return true;
}

function runNativeCase(client, vector, vectorDigest, endpoints) {
  const projection = projectionFor(vector);
  const endpoint = vector.input.transport === 'websocket' ? endpoints.ws : endpoints.http;
  const args = [
    '--ci-json',
    '--vector-id', vector.id,
    '--vector-digest', vectorDigest,
    '--endpoint', vector.input.endpoint ?? endpoint,
    '--transport', vector.input.transport ?? 'http',
    '--case-id', vector.id,
  ];
  const execution = runChatExecutable('client', client.executable, client.buildRoot, args, path.dirname(client.executable), projection);
  if (execution.error || execution.status === null) return { id: vector.id, platform: 'native-cpp', status: 'blocked', reason: execution.error || 'Native client 未能启动' };
  let result;
  try {
    result = parseSingleJson(execution.stdout, `Native client ${vector.id}`);
  } catch (error) {
    return { id: vector.id, platform: 'native-cpp', status: 'fail', reason: error.message, stderr: execution.stderr, exit: execution.status };
  }
  const passed = execution.status === 0 && nativeCasePass(vector, result, vectorDigest);
  return {
    id: vector.id,
    platform: 'native-cpp',
    status: passed ? 'pass' : 'fail',
    provider: result.provider,
    vectorDigest: result.vectorDigest,
    outcome: result.outcome,
    transcript: result.transcript,
    clientError: result.clientError,
    result,
    stderr: execution.stderr || undefined,
    exit: execution.status,
  };
}

async function runNativeBroadcastCase(client, vector, vectorDigest, endpoints, readiness) {
  const receiverVector = broadcastReceiverVector(vector);
  if (!receiverVector) return runNativeCase(client, vector, vectorDigest, endpoints);
  const receiverArgs = [
    '--ci-json',
    '--vector-id', vector.id,
    '--vector-digest', vectorDigest,
    '--endpoint', endpoints.ws,
    '--transport', 'websocket',
    '--case-id', vector.id,
  ];
  const receiver = startChatExecutable('client', client.executable, client.buildRoot, receiverArgs, path.dirname(client.executable));
  let receiverExecution;
  try {
    receiver.child.stdin.end(projectionFor(receiverVector));
    await waitForBroadcastReceiverReady({
      receiver,
      server: readiness.server,
      readyFile: readiness.readyFile,
      vectorId: vector.id,
      vectorDigest,
      clientId: vector.broadcast.receiverClientId,
      timeoutMs: readiness.timeoutMs,
    });
    const sender = runNativeCase(client, vector, vectorDigest, endpoints);
    receiverExecution = await Promise.race([
      receiver.exited,
      delay(Math.max(5_000, (vector.broadcast.receiverHoldMs ?? 1_500) + 2_000)).then(() => null),
    ]);
    if (!receiverExecution) receiverExecution = await stopProcess(receiver);
    let receiverResult;
    let receiverStatus = 'fail';
    let receiverReason;
    try {
      receiverResult = parseSingleJson(receiverExecution.stdout, `Native receiver ${vector.id}`);
      receiverStatus = receiverExecution.code === 0 && nativeCasePass(receiverVector, receiverResult, vectorDigest) ? 'pass' : 'fail';
    } catch (error) {
      receiverReason = error instanceof Error ? error.message : String(error);
    }
    const passed = sender.status === 'pass'
      && receiverStatus === 'pass'
      && broadcastCasePass(vector, sender.result, receiverResult, vectorDigest);
    return {
      id: vector.id,
      platform: 'native-cpp',
      status: passed ? 'pass' : sender.status === 'blocked' || receiverExecution?.code === 3 ? 'blocked' : 'fail',
      broadcast: {
        sender,
        receiver: {
          id: vector.id,
          platform: 'native-cpp',
          status: receiverStatus,
          outcome: receiverResult?.outcome,
          transcript: receiverResult?.transcript,
          clientError: receiverResult?.clientError,
          result: receiverResult,
          stderr: receiverExecution?.stderr || undefined,
          exit: receiverExecution?.code ?? null,
          reason: receiverReason,
        },
      },
    };
  } catch (error) {
    await stopProcess(receiver);
    return {
      id: vector.id,
      platform: 'native-cpp',
      status: error instanceof ChatBlockedError ? 'blocked' : 'fail',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

function vectorVersion(vector) {
  return vector.version;
}

export function serverFinalPass(vector, vectorDigest, ready, processResult, result) {
  return processResult?.code === 0
    && processResult.signal === null
    && processResult.stderr.trim() === ''
    && result?.schemaVersion === 'ofsl-network-example@1'
    && result.version === vectorVersion(vector)
    && result.vectorId === vector.id
    && result.vectorDigest === vectorDigest
    && result.provider?.requested === 'native'
    && result.provider?.resolved === 'native'
    && result.outcome === 'success'
    && result.status === 'pass'
    && result.passed === 1
    && result.failed === 0
    && result.httpEndpoint === ready.httpEndpoint
    && result.wsEndpoint === ready.wsEndpoint
    && result.cases?.length === 1
    && result.cases[0]?.id === vector.id
    && result.cases[0]?.status === 'pass';
}

async function runPlatformCase({ platform, vector, client, serverBuild, options, vectorDigest, parentRoot }) {
  const caseRoot = path.resolve(parentRoot, vector.id, platform);
  mkdirSync(caseRoot, { recursive: true });
  const readyFile = path.resolve(caseRoot, 'chat-ready.json');
  const broadcastReceiverReadyFile = path.resolve(caseRoot, 'broadcast-receiver-ready.json');
  const receiptTargets = [readyFile];
  if (platform === 'native-cpp' && vector.broadcast) receiptTargets.push(broadcastReceiverReadyFile);
  assertChatReceiptTargetsAvailable(receiptTargets);
  const serverArgs = [
    '--ci-json',
    '--vector-id', vector.id,
    '--vector-digest', vectorDigest,
    '--ready-file', readyFile,
  ];
  if (platform === 'native-cpp' && vector.broadcast) {
    serverArgs.push('--join-ready-file', broadcastReceiverReadyFile);
    serverArgs.push('--join-ready-client-id', vector.broadcast.receiverClientId);
  }
  if (vector.input.limits?.chatMaxMessageBytes) {
    serverArgs.push('--chat-max-message-bytes', String(vector.input.limits.chatMaxMessageBytes));
  }
  const server = startChatExecutable('server', serverBuild.executable, serverBuild.buildRoot, serverArgs, path.dirname(serverBuild.executable));
  let ready = null;
  let platformResult;
  let finalResult = null;
  let processResult = null;
  try {
    ready = await waitForReady(server, readyFile, vector.id, vectorDigest, vector.timeoutMs ?? 10_000);
    if (platform === 'native-cpp') {
      platformResult = vector.broadcast
        ? await runNativeBroadcastCase(
          client,
          vector,
          vectorDigest,
          { http: ready.httpEndpoint, ws: ready.wsEndpoint },
          {
            server,
            readyFile: broadcastReceiverReadyFile,
            timeoutMs: vector.timeoutMs ?? 10_000,
          },
        )
        : runNativeCase(client, vector, vectorDigest, { http: ready.httpEndpoint, ws: ready.wsEndpoint });
    } else {
      const browserResult = await runBrowserProjection(
        options,
        vector,
        ready,
        vector.broadcast ? broadcastReceiverVector(vector) : undefined,
      );
      platformResult = { id: vector.id, platform, status: browserResult.status, result: browserResult };
    }
  } catch (error) {
    platformResult = {
      id: vector.id,
      platform,
      status: error instanceof ChatBlockedError ? 'blocked' : 'fail',
      reason: error instanceof Error ? error.message : String(error),
    };
  } finally {
    processResult = await stopProcess(server);
    if (processResult?.stdout?.trim()) {
      try { finalResult = parseSingleJson(processResult.stdout, `Native Server ${vector.id}/${platform}`); } catch (error) {
        platformResult ??= { id: vector.id, platform, status: 'fail' };
        platformResult.serverFinalError = error instanceof Error ? error.message : String(error);
      }
    }
    const serverPass = ready !== null && serverFinalPass(vector, vectorDigest, ready, processResult, finalResult);
    platformResult ??= { id: vector.id, platform, status: 'fail', reason: '平台投影没有结果' };
    platformResult.server = {
      status: serverPass ? 'pass' : processResult?.code === 3 ? 'blocked' : 'fail',
      exit: processResult?.code ?? null,
      signal: processResult?.signal ?? null,
      stderr: processResult?.stderr || undefined,
      stdout: processResult?.stdout || undefined,
      receipt: ready,
      final: finalResult,
    };
    platformResult.status = statusOf([platformResult]);
    if (existsSync(readyFile)) rmSync(readyFile, { force: true });
    if (existsSync(broadcastReceiverReadyFile)) rmSync(broadcastReceiverReadyFile, { force: true });
  }
  return platformResult;
}

export function statusOf(results) {
  const statuses = results.flatMap((item) => [item.status, ...(item.server ? [item.server.status] : [])]);
  if (statuses.length === 0 || statuses.some((status) => !['pass', 'blocked'].includes(status))) return 'fail';
  if (statuses.includes('blocked')) return 'blocked';
  return 'pass';
}

function buildStatusForChatBuilds(serverBuild, clientBuild) {
  if (serverBuild?.status === 'fail' || clientBuild?.status === 'fail') return 'fail';
  return 'blocked';
}

async function runChat(options) {
  const vectors = loadVectors(options.caseId, options.releaseVersion);
  const runRoot = path.resolve(tempRoot, `${Date.now()}-${process.pid}-${randomUUID()}`);
  mkdirSync(runRoot, { recursive: true });
  const artifacts = [
    packageArtifact('openfsn-ofsl-runtime', options.releaseVersion),
    packageArtifact('openfsn-ofsl-network', options.releaseVersion),
    packageArtifact('openfsn-ofsl-network-http', options.releaseVersion),
    packageArtifact('openfsn-ofsl-network-websocket', options.releaseVersion),
    packageArtifact('openfsn-ofsl-network-server', options.releaseVersion),
  ];
  const serverBuild = buildNativeProject({ kind: 'server', runRoot, releaseVersion: options.releaseVersion });
  const clientBuild = buildNativeProject({ kind: 'client', runRoot, releaseVersion: options.releaseVersion });
  if (serverBuild.status !== 'pass' || clientBuild.status !== 'pass') {
    return {
      schemaVersion: 'ofsl-network-example@1',
      unit: 'network_chat',
      version: options.releaseVersion,
      runtime: 'native-cpp+browser-ts-wasm',
      status: buildStatusForChatBuilds(serverBuild, clientBuild),
      reason: 'Native Server/client CMake consumer blocked',
      artifacts,
      builds: { server: serverBuild, client: clientBuild },
      vectorDigest: vectors.digest,
      runRoot,
    };
  }
  const results = [];
  for (const vector of vectors.cases) {
    for (const platform of vector.requiredPlatforms ?? []) {
      if (platform !== 'native-cpp' && platform !== 'web-ts-wasm') continue;
      results.push(await runPlatformCase({
        platform,
        vector,
        client: clientBuild,
        serverBuild,
        options,
        vectorDigest: vectors.digest,
        parentRoot: runRoot,
      }));
    }
  }
  return {
      schemaVersion: 'ofsl-network-example@1',
      package: '@openfsn/ofsl-network-chat',
      unit: 'network_chat',
      version: options.releaseVersion,
      runtime: 'native-cpp+browser-ts-wasm',
      provider: { native: 'ofsl-native', browser: 'standard-web-browser' },
      vectorDigest: vectors.digest,
      projections: vectors.cases.length,
      results,
      diagnostics: { status: 'not-run', available: [...diagnostics], hint: '--diagnostic <name>' },
      passed: results.filter((item) => item.status === 'pass').length,
      failed: results.filter((item) => item.status === 'fail').length,
      blocked: results.filter((item) => item.status === 'blocked').length,
      status: statusOf(results),
      artifacts,
      builds: { server: serverBuild, client: clientBuild },
      runRoot,
    };
}

async function runDiagnostic(options) {
  const args = ['--release-version', options.releaseVersion, '--cpp-only'];
  if (options.diagnostic === 'gateway') {
    const output = await runServerGatewayConsumers(['--release-version', options.releaseVersion]);
    return { diagnostic: options.diagnostic, ...output };
  }
  let fixtureProcess;
  try {
    if (options.diagnostic === 'tcp') fixtureProcess = await startLoopbackFixtureProcess();
    const output = runConsumers(['--lane', options.diagnostic, ...args]);
    return {
      diagnostic: options.diagnostic,
      fixture: fixtureProcess?.fixtures?.find((item) => item.lane === options.diagnostic) ?? null,
      ...output,
    };
  } finally {
    await fixtureProcess?.close();
  }
}

export async function main(args = process.argv.slice(2)) {
  try {
    const options = parseArguments(args);
    const output = options.diagnostic ? await runDiagnostic(options) : await runChat(options);
    const finalStdoutContract = 'stdout 仅输出一个最终 JSON';
    void finalStdoutContract;
    process.stdout.write(`${JSON.stringify(output)}\n`);
    return output.status === 'pass' ? 0 : output.status === 'blocked' ? 3 : 1;
  } catch (error) {
    const output = {
      schemaVersion: 'ofsl-network-example@1',
      unit: 'network_chat',
      status: error instanceof ChatBlockedError || error instanceof ConsumerBlockedError ? 'blocked' : 'fail',
      reason: error instanceof Error ? error.message : String(error),
    };
    const finalStdoutContract = 'stdout 仅输出一个最终 JSON';
    void finalStdoutContract;
    process.stdout.write(`${JSON.stringify(output)}\n`);
    return output.status === 'blocked' ? 3 : error instanceof ChatContractError || error instanceof ConsumerContractError ? 2 : 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
