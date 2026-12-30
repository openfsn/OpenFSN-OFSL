#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ChatProcessBlockedError,
  ChatProcessContractError,
  startProcess,
  stopProcess,
  waitForReady,
} from './chat-process-lifecycle.mjs';
import {
  ChatAssetBlockedError,
  closeChatAssetServer,
  compileWebClient,
  createChatAssetServer,
  installArtifacts,
  listenChatAssetServer,
} from './chat-asset-server.mjs';
import { resolveNetworkV2ReleaseVersion } from './run-consumers.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const vectorPath = resolve(root, 'tests/modules/network/vectors/network-v2-vectors.json');
const tempRoot = resolve(root, 'temp/network-v2/chat-manual');
const defaultCaseId = 'NET-CHAT-WS-MSG-ACK-CHAT-001';
const executableNames = Object.freeze({
  server: 'ofsl_network_chat_server.exe',
  client: 'ofsl_network_chat_client.exe',
});

export class ManualChatContractError extends Error {}
export class ManualChatBlockedError extends Error {}

function optionValue(args, name) {
  const inline = args.find((item) => item.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const index = args.indexOf(`--${name}`);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new ManualChatContractError(`--${name} 缺少值`);
  return value;
}

function optionOccurrences(args, name) {
  return args.filter((item) => item === `--${name}` || item.startsWith(`--${name}=`)).length;
}

function integerOption(value, name, { minimum, maximum }) {
  if (value === undefined) return undefined;
  if (!/^\d+$/u.test(value)) throw new ManualChatContractError(`--${name} 必须是整数`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new ManualChatContractError(`--${name} 超出范围 ${minimum}..${maximum}`);
  }
  return parsed;
}

function isWithin(candidate, parent) {
  const childRelative = relative(resolve(parent), resolve(candidate));
  return childRelative === '' || (!childRelative.startsWith('..') && !isAbsolute(childRelative));
}

export function validateChatExecutable(kind, executable, buildRoot) {
  const expectedName = executableNames[kind];
  if (!expectedName) throw new ManualChatContractError(`未知聊天 EXE 类型：${kind}`);
  if (typeof executable !== 'string' || !isAbsolute(executable)) {
    throw new ManualChatContractError(`聊天 ${kind} EXE 必须是绝对路径`);
  }
  if (typeof buildRoot !== 'string' || !isAbsolute(buildRoot)) {
    throw new ManualChatContractError('build-root 必须是绝对路径');
  }
  const resolvedExecutable = resolve(executable);
  const resolvedBuildRoot = resolve(buildRoot);
  if (!existsSync(resolvedBuildRoot) || !statSync(resolvedBuildRoot).isDirectory()) {
    throw new ManualChatContractError(`build-root 不存在或不是目录：${resolvedBuildRoot}`);
  }
  if (!existsSync(resolvedExecutable) || !statSync(resolvedExecutable).isFile()
    || basename(resolvedExecutable).toLowerCase() !== expectedName
    || !isWithin(resolvedExecutable, resolvedBuildRoot)) {
    throw new ManualChatContractError(`聊天 ${kind} EXE 不在固定名称和 build-root allowlist：${resolvedExecutable}`);
  }
  return resolvedExecutable;
}

export function resolveReadyOutput(value) {
  if (typeof value !== 'string' || value.length === 0) throw new ManualChatContractError('--ready-output 不能为空');
  if (isAbsolute(value)) return resolve(value);
  const normalized = value.replaceAll('\\', '/');
  const candidate = normalized === 'temp' || normalized.startsWith('temp/')
    ? resolve(root, normalized)
    : resolve(root, 'temp', value);
  const repositoryTempRoot = resolve(root, 'temp');
  if (!isWithin(candidate, repositoryTempRoot)) throw new ManualChatContractError('--ready-output 相对路径必须位于仓库 temp/ 内');
  return candidate;
}

export function parseArguments(args = process.argv.slice(2)) {
  if (args.includes('--help') || args.includes('-h')) return { help: true };
  const recognized = new Set([
    '--server-exe', '--client-exe', '--build-root', '--case-id', '--ready-output', '--release-version',
    '--asset-port', '--ready-timeout-ms', '--chat-max-message-bytes', '--keep-run-root',
  ]);
  for (const arg of args) {
    if (arg.startsWith('--') && !recognized.has(arg) && ![...recognized].some((name) => arg.startsWith(`${name}=`))) {
      throw new ManualChatContractError(`未知参数：${arg}`);
    }
  }
  for (const name of ['server-exe', 'client-exe', 'build-root', 'case-id', 'ready-output', 'release-version', 'asset-port', 'ready-timeout-ms', 'chat-max-message-bytes']) {
    if (optionOccurrences(args, name) > 1) throw new ManualChatContractError(`--${name} 只能指定一次`);
  }
  const serverExe = optionValue(args, 'server-exe');
  const clientExe = optionValue(args, 'client-exe');
  const buildRoot = optionValue(args, 'build-root');
  if (!serverExe || !clientExe || !buildRoot) throw new ManualChatContractError('必须提供 --server-exe、--client-exe 和 --build-root');
  let releaseVersion;
  try {
    releaseVersion = resolveNetworkV2ReleaseVersion(args);
  } catch (error) {
    throw new ManualChatContractError(error instanceof Error ? error.message : String(error));
  }
  const assetPort = integerOption(optionValue(args, 'asset-port') ?? '0', 'asset-port', { minimum: 0, maximum: 65535 });
  const readyTimeoutMs = integerOption(optionValue(args, 'ready-timeout-ms') ?? '10000', 'ready-timeout-ms', { minimum: 100, maximum: 120000 });
  const chatMaxMessageBytes = integerOption(optionValue(args, 'chat-max-message-bytes'), 'chat-max-message-bytes', { minimum: 1, maximum: 16 * 1024 * 1024 });
  return {
    releaseVersion,
    serverExe,
    clientExe,
    buildRoot,
    caseId: optionValue(args, 'case-id') ?? defaultCaseId,
    readyOutput: optionValue(args, 'ready-output'),
    assetPort,
    readyTimeoutMs,
    chatMaxMessageBytes,
    keepRunRoot: args.includes('--keep-run-root'),
  };
}

function loadVector(caseId) {
  if (!existsSync(vectorPath)) throw new ManualChatBlockedError(`缺少 Network vector SSOT：${vectorPath}`);
  const text = readFileSync(vectorPath, 'utf8');
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch (error) {
    throw new ManualChatContractError(`Network vector SSOT 不是有效 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  const vector = manifest.cases?.find((item) => item.scenario === 'network_chat' && item.id === caseId);
  if (!vector) throw new ManualChatContractError(`未找到聊天 case：${caseId}`);
  return { vector, vectorDigest: createHash('sha256').update(text).digest('hex') };
}

function writeAtomicJson(filePath, value) {
  mkdirSync(dirname(filePath), { recursive: true });
  if (existsSync(filePath)) throw new ManualChatContractError(`ready-output 已存在，请指定新路径：${filePath}`);
  const temporaryPath = `${filePath}.tmp-${process.pid}-${randomUUID()}`;
  writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(temporaryPath, filePath);
}

function pageUrl(origin, httpEndpoint, wsEndpoint) {
  const query = new URLSearchParams({ httpEndpoint, wsEndpoint });
  return `${origin}/index.html?${query.toString()}`;
}

export function manualReadyReceipt({ releaseVersion, pageUrl: page, httpEndpoint, wsEndpoint, serverExecutable, clientExecutable, serverPid, runRoot, vectorId, vectorDigest }) {
  if (typeof releaseVersion !== 'string' || releaseVersion.length === 0) throw new ManualChatContractError('ready receipt 缺少 releaseVersion');
  return {
    schemaVersion: 'ofsl-network-chat-manual-ready@1',
    unit: 'network_chat',
    releaseVersion,
    pageUrl: page,
    httpEndpoint,
    wsEndpoint,
    serverExecutable,
    clientExecutable,
    serverPid,
    runRoot,
    vectorId,
    vectorDigest,
    provider: { server: 'ofsl-native', browser: 'standard-web-browser', client: 'native-cpp' },
    stop: '向启动器 stdin 写入 STOP，或按 Ctrl+C；启动器只停止自己创建的 Native Server 子进程',
  };
}

function waitForStop(serverProcess) {
  return new Promise((resolvePromise) => {
    const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
    let finished = false;
    const finish = (reason) => {
      if (finished) return;
      finished = true;
      input.close();
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      resolvePromise(reason);
    };
    const onSignal = () => finish('signal');
    input.on('line', (line) => {
      const command = line.trim().toUpperCase();
      if (command === 'STOP' || command === 'QUIT' || command === 'DONE') finish(command);
    });
    input.once('close', () => finish('stdin-eof'));
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    serverProcess.exited.then(() => finish('server-exit'));
  });
}

async function closeManualResources(asset, serverProcess, runRoot, readyOutput, keepRunRoot) {
  await closeChatAssetServer(asset?.server);
  const processResult = await stopProcess(serverProcess);
  if (!keepRunRoot && !isWithin(readyOutput, runRoot)) rmSync(runRoot, { recursive: true, force: true });
  return processResult;
}

export async function runManual(options) {
  const serverExecutable = validateChatExecutable('server', options.serverExe, options.buildRoot);
  const clientExecutable = validateChatExecutable('client', options.clientExe, options.buildRoot);
  const { vector, vectorDigest } = loadVector(options.caseId);
  const runId = `${Date.now()}-${process.pid}-${randomUUID()}`;
  const runRoot = resolve(tempRoot, runId);
  mkdirSync(runRoot, { recursive: true });
  const readyOutput = resolveReadyOutput(options.readyOutput ?? resolve(tempRoot, `${runId}-manual-ready.json`));
  const serverReadyFile = resolve(runRoot, 'server-ready.json');
  let serverProcess;
  let asset;
  let keepRunRoot = options.keepRunRoot;
  try {
    const serverArgs = [
      '--ci-json',
      '--vector-id', vector.id,
      '--vector-digest', vectorDigest,
      '--ready-file', serverReadyFile,
    ];
    if (options.chatMaxMessageBytes !== undefined) serverArgs.push('--chat-max-message-bytes', String(options.chatMaxMessageBytes));
    serverProcess = startProcess(serverExecutable, serverArgs, dirname(serverExecutable));
    const ready = await waitForReady(serverProcess, serverReadyFile, vector.id, vectorDigest, options.readyTimeoutMs);
    const installed = installArtifacts(runRoot, options.releaseVersion);
    const compiled = compileWebClient(runRoot, installed.sandbox, options.releaseVersion);
    asset = createChatAssetServer({ runRoot, installed, compiled });
    const { origin } = await listenChatAssetServer(asset.server, options.assetPort);
    const receipt = manualReadyReceipt({
      releaseVersion: options.releaseVersion,
      pageUrl: pageUrl(origin, ready.httpEndpoint, ready.wsEndpoint),
      httpEndpoint: ready.httpEndpoint,
      wsEndpoint: ready.wsEndpoint,
      serverExecutable,
      clientExecutable,
      serverPid: serverProcess.child.pid,
      runRoot,
      vectorId: vector.id,
      vectorDigest,
    });
    writeAtomicJson(readyOutput, receipt);
    process.stdout.write(`${JSON.stringify(receipt)}\n`);
    const stopReason = await waitForStop(serverProcess);
    const processResult = await closeManualResources(asset, serverProcess, runRoot, readyOutput, keepRunRoot);
    keepRunRoot = true;
    if (asset.violations.length > 0) throw new ManualChatContractError(`asset server 收到聊天端点请求：${asset.violations.join(',')}`);
    if (processResult?.forcedKill) throw new ManualChatBlockedError(`Native Server 未在超时时间内停止：${stopReason}`);
    if (processResult?.code !== 0 && stopReason !== 'server-exit') throw new ManualChatBlockedError(`Native Server 退出码异常：${processResult?.code}`);
    process.stderr.write(`人工聊天启动器已停止：${stopReason}\n`);
    return { status: 'pass', receipt, processResult, stopReason };
  } catch (error) {
    await closeManualResources(asset, serverProcess, runRoot, readyOutput, keepRunRoot).catch(() => undefined);
    throw error;
  }
}

export function usage() {
  return [
    '用法：node scripts/examples/network-v2/start-chat-manual.mjs',
    '  --server-exe <绝对路径/ofsl_network_chat_server.exe>',
    '  --client-exe <绝对路径/ofsl_network_chat_client.exe>',
    '  --build-root <包含上述两个 EXE 的绝对目录>',
    '  --release-version <semver>',
    '  [--case-id NET-CHAT-*] [--ready-output <绝对路径或仓库 temp/ 路径>]',
    '  [--asset-port 0..65535] [--keep-run-root]',
    '运行后打开 receipt.pageUrl；向 stdin 写入 STOP 或按 Ctrl+C。',
  ].join('\n');
}

export async function main(args = process.argv.slice(2)) {
  try {
    const options = parseArguments(args);
    if (options.help) {
      process.stdout.write(`${usage()}\n`);
      return 0;
    }
    const output = await runManual(options);
    return output.status === 'pass' ? 0 : 1;
  } catch (error) {
    const status = error instanceof ManualChatBlockedError || error instanceof ChatProcessBlockedError || error instanceof ChatAssetBlockedError ? 'blocked' : 'fail';
    process.stderr.write(`${status}：${error instanceof Error ? error.message : String(error)}\n`);
    return status === 'blocked' ? 3 : error instanceof ManualChatContractError || error instanceof ChatProcessContractError ? 2 : 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
