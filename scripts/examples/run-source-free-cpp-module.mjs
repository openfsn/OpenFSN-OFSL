#!/usr/bin/env node
// 通用 Native C++ 消费入口：只物化指定模块的预编译交付，再由 CMake 编译一个消费者 main.cpp。
// 论证：消费者不得重新编译 OFSL 源码，后续模块只需提供同样的物化布局和 CMake 示例。
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runMaterialize } from '../sdk/materialize-delivery.mjs';
import { commandExists, repoRoot } from '../sdk/sdk-packages.mjs';
import { resolveModuleSdkSurface } from '../generator/load-sdk-targets.mjs';
import { readRepositoryVersion } from '../lib/ofsl-contract-utils.mjs';
import { loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { buildNativeLibraryConsumerPlan, nativeConsumerArtifactPath } from '../native/native-library-consumer-plan.mjs';
import { resolveVisualStudioVcvars } from '../native/resolve-native-tools.mjs';
import { runReleaseProcess } from '../release/lib/release-utils.mjs';
import {
  ConsumerEnvironmentUnavailableError,
  classifyConsumerFailure,
  createArtifactManifestBinding,
  createGitSourceTreeBinding,
  loadCandidateArtifactManifestBinding,
} from '../evidence/consumer-receipt.mjs';

const DEFAULT_MODULE_NAME = 'platform';
const DEFAULT_RELEASE_VERSION = readRepositoryVersion({ sourceRoot: repoRoot });
const CMAKE_GENERATOR = process.platform === 'win32' ? 'Visual Studio 17 2022' : 'Ninja';
const NATIVE_HOSTS = new Set(['windows', 'linux', 'macos', 'android', 'ios']);

export class SourceFreeCppConsumerError extends Error {}
export class SourceFreeCppEnvironmentUnavailableError extends ConsumerEnvironmentUnavailableError {}

export function createSourceFreeCppConfig({
  moduleName = DEFAULT_MODULE_NAME,
  releaseVersion = DEFAULT_RELEASE_VERSION,
  rootDir = repoRoot,
  runRoot = resolve(rootDir, 'temp', 'examples', 'source-free-cpp', `${moduleName}-${Date.now()}-${process.pid}`),
  projectRoot = resolve(rootDir, 'examples', `${moduleName}-v2`, 'cpp'),
  host = nativeHostForPlatform(process.platform),
  artifactManifestPath = null,
  artifactManifestDigest = null,
  packagePlan,
} = {}) {
  assertSafeModuleName(moduleName);
  assertSemver(releaseVersion);
  const targetHost = String(host).trim().toLowerCase();
  if (!NATIVE_HOSTS.has(targetHost)) throw new SourceFreeCppConsumerError(`host 不是已知 Native 宿主：${String(host)}`);
  const root = resolve(rootDir);
  packagePlan ??= loadOfslPackagePlan({ rootDir: root });
  const resolvedRunRoot = resolve(runRoot);
  const tempRoot = resolve(root, 'temp');
  if (resolvedRunRoot !== tempRoot && !resolvedRunRoot.startsWith(`${tempRoot}${pathSeparator()}`)) {
    throw new SourceFreeCppConsumerError(`source-free C++ runRoot 必须位于本仓 temp/**：${resolvedRunRoot}`);
  }
  const deliveryRoot = resolve(resolvedRunRoot, 'delivery');
  const sdkSurface = resolveModuleSdkSurface(moduleName, [], { rootDir: root });
  const sdkVariableName = `${moduleName.toUpperCase().replaceAll('-', '_')}_SDK_ROOT`;
  return Object.freeze({
    moduleName,
    releaseVersion,
    rootDir: root,
    runRoot: resolvedRunRoot,
    projectRoot: resolve(projectRoot),
    deliveryRoot,
    sdkRoot: resolve(deliveryRoot, 'modules', moduleName, 'cpp'),
    sourceFiles: [resolve(projectRoot, 'main.cpp')],
    executableName: `OFSL.CPP.${moduleName}.Example`,
    sdkSurface,
    sdkVariableName,
    get nativeConsumer() {
      return buildNativeLibraryConsumerPlan({ unit: moduleName, packagePlan,
        scopeRoot: resolve(deliveryRoot, 'modules', moduleName, 'cpp') });
    },
    targetHost,
    artifactManifestPath,
    artifactManifestDigest,
    materializeOptions: Object.freeze({
      deliverySurface: 'native-cpp',
      deliveryRoot,
      skipBuild: true,
      moduleNames: [moduleName],
      releaseVersion,
      sourceRoot: root,
      packagePlan,
    }),
  });
}

export function runSourceFreeCppModule(options = {}, dependencies = {}) {
  const config = createSourceFreeCppConfig(options);
  mkdirSync(config.runRoot, { recursive: true });
  const receiptPath = resolve(config.runRoot, 'receipt.json');
  const receipt = createReceipt(config);
  const materialize = dependencies.runMaterialize ?? runMaterialize;
  const runStep = dependencies.runStep ?? runCmakeStep;
  const runExecutable = dependencies.runExecutable ?? runNativeExecutable;

  try {
    assertRequestedNativeHostAvailable(config.targetHost);
    assertSourceFreeCppToolchainAvailable({
      commandExistsImpl: dependencies.commandExists ?? commandExists,
    });
    materialize(config.materializeOptions);
    receipt.artifacts = collectArtifactDigests(config);
    assertMaterializedCppInputs(config);

    const windowsGeneratorInstance = process.platform === 'win32'
      ? resolveVisualStudioGeneratorInstance()
      : null;
    const configureArgs = [
      '-S', config.projectRoot,
      '-B', resolve(config.runRoot, 'build'),
      '-G', CMAKE_GENERATOR,
      ...(process.platform === 'win32'
        ? ['-A', 'x64', `-DCMAKE_GENERATOR_INSTANCE=${windowsGeneratorInstance}`]
        : ['-DCMAKE_BUILD_TYPE=Release', '-DCMAKE_EXPORT_COMPILE_COMMANDS=ON']),
      `-D${config.sdkVariableName}=${config.deliveryRoot}`,
      `-D${config.moduleName.toUpperCase()}_C_ABI_LINK_LIBRARY=${nativeConsumerArtifactPath(config.sdkRoot, config.nativeConsumer.linkArtifact)}`,
      `-D${config.moduleName.toUpperCase()}_NATIVE_LINKAGE=${config.nativeConsumer.linkage}`,
      `-D${config.moduleName.toUpperCase()}_NATIVE_DEPENDENCIES=${[...config.nativeConsumer.dependencyArtifacts.map((spec) => nativeConsumerArtifactPath(config.sdkRoot, spec)), ...config.nativeConsumer.systemLibraries].join(';')}`,
      `-D${config.moduleName.toUpperCase()}_RUNTIME_LIBRARY=${config.nativeConsumer.runtimeArtifact ? nativeConsumerArtifactPath(config.sdkRoot, config.nativeConsumer.runtimeArtifact) : ''}`,
    ];
    receipt.commands.push({ name: 'cmake-configure', command: 'cmake', args: configureArgs });
    const configure = runStep({
      command: 'cmake',
      args: configureArgs,
      cwd: config.rootDir,
      temporaryDirectory: config.runRoot,
      label: `${config.moduleName} source-free C++ CMake configure`,
    });
    receipt.commands.at(-1).exitCode = normalizeExitCode(configure);
    if (normalizeExitCode(configure) !== 0) throw new SourceFreeCppConsumerError('CMake configure 未通过');

    const buildArgs = ['--build', resolve(config.runRoot, 'build'), '--config', 'Release', '--verbose'];
    receipt.commands.push({ name: 'cmake-build', command: 'cmake', args: buildArgs });
    const build = runStep({
      command: 'cmake',
      args: buildArgs,
      cwd: config.rootDir,
      temporaryDirectory: config.runRoot,
      label: `${config.moduleName} source-free C++ CMake build`,
    });
    receipt.commands.at(-1).exitCode = normalizeExitCode(build);
    if (normalizeExitCode(build) !== 0) throw new SourceFreeCppConsumerError('CMake build 未通过');

    receipt.buildInputs = assertBuildOnlyContainsConsumer(config);
    const executable = locateExecutable(config);
    const runtimeLibrary = copyRuntimeLibrary(config, executable);
    if (runtimeLibrary) receipt.artifacts.runtimeLibrary = fileDigest(runtimeLibrary, config.runRoot);

    receipt.commands.push({ name: 'execute', command: executable, args: ['--ci-json'] });
    const execution = runExecutable({ executable, args: ['--ci-json'], cwd: dirname(executable) });
    receipt.commands.at(-1).exitCode = normalizeExitCode(execution);
    if (normalizeExitCode(execution) !== 0) throw new SourceFreeCppConsumerError('Native C++ consumer 执行未通过');
    const result = parseLastJsonLine(execution.stdout);
    receipt.result = result;
    if (result.status !== 'pass') throw new SourceFreeCppConsumerError('Native C++ consumer 返回非 pass');
    receipt.status = 'pass';
  } catch (error) {
    receipt.status = classifySourceFreeCppFailure(error);
    receipt.reason = error instanceof Error ? error.message : 'Native C++ consumer 执行失败';
    receipt.result = { status: receipt.status, reason: receipt.reason };
  }

  const consumedArtifacts = createArtifactManifestBinding([
    ...(receipt.artifacts.files ?? []),
    ...(receipt.artifacts.runtimeLibrary ? [receipt.artifacts.runtimeLibrary] : []),
  ]);
  receipt.consumedArtifacts = consumedArtifacts;
  if (config.artifactManifestPath) {
    try {
      receipt.artifactManifest = loadCandidateArtifactManifestBinding({
        rootDir: config.rootDir,
        manifestPath: config.artifactManifestPath,
        moduleName: config.moduleName,
        releaseVersion: config.releaseVersion,
        sourceHead: receipt.source.checkout.head,
        expectedDigest: config.artifactManifestDigest,
      });
    } catch (error) {
      receipt.status = 'fail';
      receipt.reason = error instanceof Error ? error.message : String(error);
      receipt.result = { status: 'fail', reason: receipt.reason };
      receipt.artifactManifest = consumedArtifacts;
    }
  } else {
    receipt.artifactManifest = consumedArtifacts;
  }
  receipt.candidate = {
    module: config.moduleName,
    releaseVersion: config.releaseVersion,
    sourceTreeDigest: receipt.source.checkout.digest,
    artifactManifestDigest: receipt.artifactManifest.digest,
  };
  receipt.command.exitCode = receipt.status === 'pass' ? 0 : receipt.status === 'blocked' ? 3 : 1;
  receipt.exitCode = receipt.command.exitCode;

  writeCanonicalReceipt(receiptPath, receipt);
  return { ...receipt, receiptPath };
}

export function resolveVisualStudioGeneratorInstance() {
  const vcvars = resolveVisualStudioVcvars()[0];
  if (!vcvars) throw new SourceFreeCppEnvironmentUnavailableError('未发现可用的 Visual Studio C++ 工具链实例');
  return dirname(dirname(dirname(dirname(vcvars))));
}

export function nativeHostForPlatform(platform = process.platform) {
  const host = ({ win32: 'windows', linux: 'linux', darwin: 'macos' })[platform];
  if (!host) throw new SourceFreeCppEnvironmentUnavailableError(`当前 Node platform 无法映射到 Native 宿主：${platform}`);
  return host;
}

function assertRequestedNativeHostAvailable(targetHost, platform = process.platform) {
  const actualHost = nativeHostForPlatform(platform);
  if (targetHost !== actualHost) {
    throw new SourceFreeCppEnvironmentUnavailableError(
      `请求 Native 宿主 ${targetHost}，当前运行宿主为 ${actualHost}；该宿主必须在对应环境显式运行`,
    );
  }
}

export function assertSourceFreeCppToolchainAvailable({
  platform = process.platform,
  environment = process.env,
  commandExistsImpl = commandExists,
} = {}) {
  if (!commandExistsImpl('cmake')) throw new SourceFreeCppEnvironmentUnavailableError('未发现外部 CMake 命令');
  if (platform === 'win32') return;
  if (!commandExistsImpl('ninja')) throw new SourceFreeCppEnvironmentUnavailableError('未发现外部 Ninja 命令');
  const configuredCompiler = environment.CXX?.trim();
  const compilerCandidates = configuredCompiler ? [configuredCompiler] : ['c++', 'g++', 'clang++'];
  if (!compilerCandidates.some((command) => commandExistsImpl(command))) {
    throw new SourceFreeCppEnvironmentUnavailableError('未发现外部 C++ compiler 命令');
  }
}

function createReceipt(config) {
  const source = digestSourceFiles(config);
  return {
    schemaVersion: 'ofsl.source-free-cpp.receipt@1',
    module: config.moduleName,
    releaseVersion: config.releaseVersion,
    status: 'blocked',
    source: {
      head: readGitHead(config.rootDir),
      digest: source.digest,
      files: source.files,
      checkout: createGitSourceTreeBinding(config.rootDir),
    },
    artifacts: {},
    commands: [],
    environment: {
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      generator: CMAKE_GENERATOR,
      msvcRequired: process.platform === 'win32',
      requestedHost: config.targetHost,
      actualHost: nativeHostForPlatform(process.platform),
    },
    target: { host: config.targetHost },
    command: { exitCode: 3 },
  };
}

function digestSourceFiles(config) {
  const hash = createHash('sha256');
  const files = [];
  for (const file of config.sourceFiles.concat(resolve(config.projectRoot, 'CMakeLists.txt'))) {
    if (!existsSync(file)) throw new SourceFreeCppConsumerError(`缺少消费者源码：${file}`);
    const relativePath = relative(config.rootDir, file).replaceAll('\\', '/');
    const bytes = readFileSync(file);
    hash.update(relativePath).update('\0').update(bytes).update('\0');
    files.push({ path: relativePath, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length });
  }
  return { digest: hash.digest('hex'), files };
}

function collectArtifactDigests(config) {
  const files = walkFiles(config.sdkRoot).map((file) => fileDigest(file, config.deliveryRoot));
  return { root: relative(config.runRoot, config.sdkRoot).replaceAll('\\', '/'), files };
}

function fileDigest(file, root) {
  const bytes = readFileSync(file);
  return {
    path: relative(root, file).replaceAll('\\', '/'),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length,
  };
}

function assertMaterializedCppInputs(config) {
  const expected = [
    resolve(config.sdkRoot, 'include', `${config.sdkSurface}.hpp`),
    resolve(config.sdkRoot, 'include', `${config.sdkSurface}Types.hpp`),
    resolve(config.sdkRoot, 'include', `ofsn_${config.moduleName}.h`),
    resolve(config.sdkRoot, 'include', 'ofsn_context.h'),
    resolve(config.sdkRoot, 'include', 'ofsn_status.h'),
    ...config.nativeConsumer.artifacts.map((spec) => nativeConsumerArtifactPath(config.sdkRoot, spec)),
  ];
  for (const file of expected) {
    if (!existsSync(file) || !lstatSync(file).isFile()) {
      throw new SourceFreeCppConsumerError(`物化 ${config.moduleName} C++ 交付缺少文件：${relative(config.deliveryRoot, file).replaceAll('\\', '/')}`);
    }
  }
}

function assertBuildOnlyContainsConsumer(config) {
  if (process.platform === 'win32') return assertVisualStudioProjectOnlyContainsConsumer(config);
  const compileCommandsPath = resolve(config.runRoot, 'build', 'compile_commands.json');
  if (!existsSync(compileCommandsPath)) throw new SourceFreeCppConsumerError('缺少 CMake compile_commands.json');
  const compileCommands = JSON.parse(readFileSync(compileCommandsPath, 'utf8'));
  const sourceFiles = compileCommands.map((entry) => resolve(entry.directory ?? config.rootDir, entry.file));
  const expected = config.sourceFiles.map(resolvePathForComparison);
  const actual = sourceFiles.map(resolvePathForComparison);
  if (actual.length !== 1 || actual[0] !== expected[0]) {
    throw new SourceFreeCppConsumerError(`消费者编译输入必须只有 main.cpp：${sourceFiles.join(', ')}`);
  }
  return sourceFiles.map((file) => relative(config.rootDir, file).replaceAll('\\', '/'));
}

function assertVisualStudioProjectOnlyContainsConsumer(config) {
  const expectedSource = resolvePathForComparison(config.sourceFiles[0]);
  const projectFiles = walkFiles(resolve(config.runRoot, 'build'))
    .filter((file) => file.endsWith('.vcxproj'))
    .filter((file) => [...readFileSync(file, 'utf8').matchAll(/<ClCompile Include="([^"]+)"/gu)]
      .some((match) => resolvePathForComparison(resolve(match[1])) === expectedSource));
  if (projectFiles.length !== 1) throw new SourceFreeCppConsumerError('必须恰好生成一个消费者 vcxproj');
  const project = readFileSync(projectFiles[0], 'utf8');
  const sources = [...project.matchAll(/<ClCompile Include="([^"]+)"/gu)].map((match) => resolve(match[1]));
  const expected = config.sourceFiles.map(resolvePathForComparison);
  const actual = sources.map(resolvePathForComparison);
  if (actual.length !== 1 || actual[0] !== expected[0]) {
    throw new SourceFreeCppConsumerError(`消费者编译输入必须只有 main.cpp：${sources.join(', ')}`);
  }
  return sources.map((file) => relative(config.rootDir, file).replaceAll('\\', '/'));
}

function locateExecutable(config) {
  const candidates = walkFiles(resolve(config.runRoot, 'build')).filter((file) => {
    const name = file.split(/[\\/]/u).at(-1);
    return name === config.executableName || name === `${config.executableName}.exe`;
  });
  if (candidates.length !== 1) throw new SourceFreeCppConsumerError(`必须恰好生成一个 ${config.executableName}.exe`);
  return candidates[0];
}

function copyRuntimeLibrary(config, executable) {
  if (!config.nativeConsumer.runtimeArtifact) return null;
  const source = nativeConsumerArtifactPath(config.sdkRoot, config.nativeConsumer.runtimeArtifact);
  const filename = source.split(/[\\/]/u).at(-1);
  const target = resolve(dirname(executable), filename);
  cpSync(source, target);
  return target;
}

function runCmakeStep({ command, args, cwd }) {
  const result = runReleaseProcess(command, args, {
    cwd,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error ?? null };
}

function runNativeExecutable({ executable, args, cwd }) {
  const result = runReleaseProcess(executable, args, {
    cwd,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error ?? null };
}

function parseLastJsonLine(stdout) {
  const line = String(stdout ?? '').trim().split(/\r?\n/u).filter(Boolean).at(-1);
  if (!line) throw new SourceFreeCppConsumerError('Native C++ consumer 没有 JSON 输出');
  try {
    return JSON.parse(line);
  } catch {
    throw new SourceFreeCppConsumerError('Native C++ consumer JSON 输出非法');
  }
}

function writeCanonicalReceipt(receiptPath, receipt) {
  writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
}

function readGitHead(rootDir) {
  const result = runReleaseProcess('git', ['rev-parse', 'HEAD'], { cwd: rootDir, windowsHide: true });
  const head = String(result.stdout ?? '').trim();
  return /^[0-9a-f]{40}$/u.test(head) ? head : '0'.repeat(40);
}

function walkFiles(rootDir) {
  if (!existsSync(rootDir)) return [];
  const stat = lstatSync(rootDir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new SourceFreeCppConsumerError(`交付路径必须是普通目录：${rootDir}`);
  const files = [];
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    const file = resolve(rootDir, entry.name);
    if (entry.isSymbolicLink()) throw new SourceFreeCppConsumerError(`交付目录禁止 symlink/Junction：${file}`);
    if (entry.isDirectory()) files.push(...walkFiles(file));
    else if (entry.isFile()) files.push(file);
  }
  return files.sort();
}

function normalizeExitCode(result) {
  return Number.isInteger(result?.status) ? result.status : 1;
}

export function classifySourceFreeCppFailure(error) {
  return classifyConsumerFailure(error);
}

function assertSafeModuleName(moduleName) {
  if (typeof moduleName !== 'string' || !/^[a-z][a-z0-9_]*$/u.test(moduleName)) throw new SourceFreeCppConsumerError('moduleName 必须是安全模块名');
}

function assertSemver(version) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(version)) throw new SourceFreeCppConsumerError(`releaseVersion 不是有效 semver：${String(version)}`);
}

function resolvePathForComparison(value) {
  const normalized = resolve(value).replaceAll('\\', '/');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function pathSeparator() {
  return process.platform === 'win32' ? '\\' : '/';
}

export function main(args = process.argv.slice(2)) {
  if (args.includes('--help')) {
    process.stdout.write('用法：run-source-free-cpp-module.mjs [--module <name>] [--release-version <semver>] [--host <windows|linux|macos|android|ios>] [--artifact-manifest <temp|reports JSON>] [--artifact-manifest-digest <sha256>]\n');
    return 0;
  }
  const moduleName = readSingleOption(args, '--module') ?? DEFAULT_MODULE_NAME;
  const releaseVersion = readSingleOption(args, '--release-version') ?? DEFAULT_RELEASE_VERSION;
  const host = readSingleOption(args, '--host') ?? undefined;
  const artifactManifestPath = readSingleOption(args, '--artifact-manifest') ?? undefined;
  const artifactManifestDigest = readSingleOption(args, '--artifact-manifest-digest') ?? undefined;
  try {
    const result = runSourceFreeCppModule({
      moduleName,
      releaseVersion,
      ...(host ? { host } : {}),
      ...(artifactManifestPath ? { artifactManifestPath } : {}),
      ...(artifactManifestDigest ? { artifactManifestDigest } : {}),
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return result.status === 'pass' ? 0 : result.status === 'blocked' ? 3 : 1;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'source-free C++ runner 失败'}\n`);
    return 2;
  }
}

function readSingleOption(args, option) {
  const index = args.indexOf(option);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new SourceFreeCppConsumerError(`${option} 缺少值`);
  return value;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) process.exitCode = main();
