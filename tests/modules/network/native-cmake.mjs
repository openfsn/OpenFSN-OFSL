import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { runTestProcess } from '../../framework/run-test-process.mjs';
import { fileURLToPath } from 'node:url';

import { resolveCmakeTools } from '../../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeCmakeBuildTimeout } from '../../../scripts/native/native-build-timeout.mjs';
import {
  assertNativeCmakeCacheToolchain,
  createNativeCmakeConfiguration,
  resolveNativeCmakeToolchain,
} from '../../../scripts/native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../../scripts/native/resolve-native-tools.mjs';
import { resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const buildLockRoot = resolve(repoRoot, 'temp', 'network-native-build-locks');
const globalBuildLockPath = resolve(buildLockRoot, 'all-network-modules');
const buildLockWaitBuffer = new Int32Array(new SharedArrayBuffer(4));
const buildLockOwnerFile = 'owner.json';
const incompleteLockGraceMs = 10_000;
const buildLockPollIntervalMs = 100;
const processIdentityRefreshMs = 5_000;
const networkNativeTestHarnessBufferMs = 5_000;
const windowsProcessIdEnvironmentKey = 'OPENFSN_OFSL_NETWORK_PROCESS_ID';
const windowsProcessIdentityCommand = '$processId = [int]::Parse($env:OPENFSN_OFSL_NETWORK_PROCESS_ID); (Get-Process -Id $processId -ErrorAction Stop).StartTime.ToUniversalTime().Ticks';
const unreadableBuildLockOwner = Symbol('unreadableBuildLockOwner');
export const NETWORK_NATIVE_GROUP_BUILD_ROOT_ENV = 'OPENFSN_OFSL_NETWORK_NATIVE_GROUP_BUILD_ROOT';
const networkNativeGroupModules = [
  'platform',
  'network_capability',
  'network_dns',
  'network_tcp',
  'network_udp',
  'network_http',
  'network_websocket',
  'network_server',
];
let cachedCurrentProcessStartIdentity;
let currentProcessStartIdentityResolved = false;

function outputOf(result) {
  return [result?.stdout, result?.stderr, result?.error?.message].filter(Boolean).join('\n');
}

export function buildNetworkNative(moduleName, timeout = resolveNativeCmakeBuildTimeout(), outputRoot) {
  const budget = resolveNetworkNativeBuildBudget(timeout);
  const groupBuild = resolveNetworkNativeGroupBuild(moduleName, outputRoot);
  if (groupBuild) {
    return withNetworkBuildLock(moduleName, budget.lockWaitTimeoutMs, () => runTestProcess(groupBuild.cmakeTools.cmake, [
      '--build', groupBuild.cacheRoot,
      '--target', `ofsl_${moduleName}_cpp_test`,
      '--parallel',
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      windowsHide: true,
      timeout,
      env: groupBuild.toolchain.executionEnvironment,
    }));
  }
  return withNetworkBuildLock(moduleName, budget.lockWaitTimeoutMs, () => runTestProcess(process.execPath, [
      resolve(repoRoot, 'scripts', 'native', 'build-module-native.mjs'),
      ...networkNativeBuildArguments(moduleName, outputRoot),
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      windowsHide: true,
      timeout,
      env: networkNativeBuildEnvironment(budget.buildTimeoutMs),
    }));
}

export function networkNativeBuildEnvironment(buildTimeoutMs, environment = process.env) {
  const budget = resolveNetworkNativeBuildBudget(buildTimeoutMs);
  return {
    ...environment,
    OPENFSN_NATIVE_CMAKE_BUILD_TIMEOUT_MS: String(budget.buildTimeoutMs),
  };
}

export function networkNativeTestTimeout(runBudgetMs, buildTimeoutMs = resolveNativeCmakeBuildTimeout()) {
  if (!Number.isSafeInteger(runBudgetMs) || runBudgetMs <= 0) {
    throw new Error('Network Native 测试运行预算必须是正整数毫秒值');
  }
  const budget = resolveNetworkNativeBuildBudget(buildTimeoutMs);
  return budget.lockWaitTimeoutMs + budget.buildTimeoutMs + runBudgetMs
    + networkNativeTestHarnessBufferMs;
}

export function networkNativeBuildArguments(moduleName, outputRoot) {
  if (!/^network_[a-z0-9_]+$/u.test(moduleName)) throw new Error(`非法 Network module：${moduleName}`);
  return [
    '--module', moduleName,
    '--enable-network-native-provider-migration',
    ...(outputRoot ? ['--output-root', outputRoot] : []),
  ];
}

export function resolveNetworkNativeGroupBuild(moduleName, outputRoot, environment = process.env) {
  const cacheRootValue = environment?.[NETWORK_NATIVE_GROUP_BUILD_ROOT_ENV];
  if (cacheRootValue === undefined) return null;
  if (!/^network_(?:capability|dns|tcp|udp|http|websocket|server)$/u.test(moduleName)) {
    throw new Error(`当前 Network group cache 不包含模块：${moduleName}`);
  }
  if (typeof cacheRootValue !== 'string' || !isAbsolute(cacheRootValue)) {
    throw new Error(`${NETWORK_NATIVE_GROUP_BUILD_ROOT_ENV} 必须是绝对 CMake cache 目录`);
  }

  const args = outputRoot ? ['--output-root', outputRoot] : [];
  const { paths } = resolveOfslOutputLayoutBinding({
    sourceRoot: repoRoot,
    args,
    environment,
    defaultOutputTarget: 'windows-x64',
  });
  if (paths.outputTarget !== 'windows-x64') {
    throw new Error('Network Native group cache 仅适用于 windows-x64 输出');
  }
  if (outputRoot && !samePath(resolve(outputRoot), paths.outputBaseRoot)) {
    throw new Error('Network Native group cache 不接受不同 outputRoot');
  }

  const cacheRoot = resolve(cacheRootValue);
  const windowsBuildRoot = resolve(paths.build, 'windows-x64');
  assertPathInside(windowsBuildRoot, cacheRoot, 'Network Native group cache 必须位于绑定输出根的 build/windows-x64 下');
  for (const path of [paths.outputBaseRoot, paths.build, windowsBuildRoot, cacheRoot]) {
    assertOrdinaryDirectory(path, 'Network Native group build 路径');
  }

  const cachePath = resolve(cacheRoot, 'CMakeCache.txt');
  const ninjaPath = resolve(cacheRoot, 'build.ninja');
  assertOrdinaryFile(cachePath, 'Network Native group CMakeCache');
  assertOrdinaryFile(ninjaPath, 'Network Native group Ninja 图');
  const cache = readFileSync(cachePath, 'utf8');
  const generator = readCacheValue(cache, 'CMAKE_GENERATOR');
  if (generator !== 'Ninja') throw new Error('Network Native group cache 必须由 Ninja 生成');
  const moduleIds = readCacheValue(cache, 'OFSL_NATIVE_LIBRARY_IDS')?.split(';').sort();
  if (JSON.stringify(moduleIds) !== JSON.stringify([...networkNativeGroupModules].sort())) {
    throw new Error('Network Native group cache 必须精确包含 platform 与七个 Network 模块');
  }
  const ninjaGraph = readFileSync(ninjaPath, 'utf8');
  for (const targetModule of networkNativeGroupModules.filter((name) => name.startsWith('network_'))) {
    if (!ninjaGraph.includes(`ofsl_${targetModule}_cpp_test`)) {
      throw new Error(`Network Native group Ninja 图缺少 ${targetModule} cpp_test target`);
    }
  }

  const cachedConfigurationKey = readCacheValue(cache, 'OFSL_NATIVE_CONFIGURATION_KEY');
  if (typeof cachedConfigurationKey !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/u.test(cachedConfigurationKey)) {
    throw new Error('Network Native group cache 缺少有效 OFSL_NATIVE_CONFIGURATION_KEY');
  }
  const configuredNativeRoot = resolve(paths.libraries, 'native', '.toolchains', cachedConfigurationKey);
  assertPathInside(resolve(paths.libraries, 'native', '.toolchains'), configuredNativeRoot,
    'Network Native group cache OFSL_NATIVE_CONFIGURATION_KEY 越出当前输出布局');
  assertCachePathMatches(cache, 'CMAKE_HOME_DIRECTORY', repoRoot,
    '当前 OpenFSN-OFSL checkout');
  assertCachePathMatches(cache, 'OFSL_OUTPUT_BASE_ROOT', paths.outputBaseRoot,
    '当前绑定输出根');
  assertCachePathMatches(cache, 'OFSL_NATIVE_OUTPUT_ROOT', configuredNativeRoot,
    '当前绑定 Native toolchain 输出根');

  const cmakeTools = resolveCmakeTools({ absolutePaths: true, allowRelativeOverrides: true });
  const nativeTools = resolveNativeTools({ allowMissing: true });
  if (!nativeTools.vcvars) throw new Error('Network Native group cache 需要已注册的 MSVC vcvars64.bat');
  const toolchain = resolveNativeCmakeToolchain({ vcvars: nativeTools.vcvars, cwd: repoRoot });
  const configuration = createNativeCmakeConfiguration({ toolchain, cmakeTools, nativeTools });
  assertNativeCmakeCacheToolchain({ cachePath, toolchain });
  if (readCacheValue(cache, 'OFSL_NATIVE_CONFIGURATION_KEY') !== configuration.key) {
    throw new Error('Network Native group cache toolchain configuration 与当前环境不匹配');
  }

  const nativeOutputRoot = resolve(paths.libraries, 'native', '.toolchains', configuration.key);
  assertPathInside(resolve(paths.libraries, 'native', '.toolchains'), nativeOutputRoot,
    'Network Native toolchain output 必须位于当前输出布局');
  assertOrdinaryDirectory(nativeOutputRoot, 'Network Native toolchain output');
  const executablePath = resolve(nativeOutputRoot, moduleName, `${moduleName}_cpp_test.exe`);
  return {
    cacheRoot,
    cmakeTools,
    configuration,
    executablePath,
    moduleIds: [...networkNativeGroupModules],
    nativeOutputRoot,
    paths,
    sourceRoot: repoRoot,
    toolchain,
  };
}

function readCacheValue(cache, name) {
  const match = new RegExp(`^${name}:[^=]+=([^\\r\\n]*)$`, 'mu').exec(cache);
  return match?.[1];
}

function assertCachePathMatches(cache, name, expectedPath, description) {
  const actualPath = readCacheValue(cache, name);
  if (typeof actualPath !== 'string' || !isAbsolute(actualPath) || !samePath(actualPath, expectedPath)) {
    throw new Error(`Network Native group cache ${name} 与 ${description} 不匹配`);
  }
}

function samePath(left, right) {
  const normalizedLeft = resolve(left);
  const normalizedRight = resolve(right);
  return process.platform === 'win32'
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}

function assertPathInside(parent, candidate, message) {
  const child = relative(parent, candidate);
  if (!child || child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child)) {
    throw new Error(message);
  }
}

function assertOrdinaryDirectory(path, label) {
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`${label} 必须是普通目录：${path}`);
  if (!samePath(realpathSync(path), path)) throw new Error(`${label} 不得经链接解析：${path}`);
}

function assertOrdinaryFile(path, label) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${label} 必须是普通文件：${path}`);
  if (!samePath(realpathSync(path), path)) throw new Error(`${label} 不得经链接解析：${path}`);
}

function resolveNetworkNativeBuildBudget(buildTimeoutMs) {
  if (!Number.isSafeInteger(buildTimeoutMs) || buildTimeoutMs <= 0) {
    throw new Error('Network Native 构建预算必须是正整数毫秒值');
  }
  return {
    lockWaitTimeoutMs: buildTimeoutMs,
    buildTimeoutMs,
  };
}

export function withNetworkBuildLock(moduleName, timeout, callback, options = {}) {
  if (!/^network_[a-z0-9_]+$/u.test(moduleName)) throw new Error(`非法 Network module：${moduleName}`);
  const lockPath = options.lockPath ?? globalBuildLockPath;
  const lockRoot = resolve(lockPath, '..');
  mkdirSync(lockRoot, { recursive: true });
  const deadline = Date.now() + timeout;
  const processIdentityCache = new Map();
  const readIdentity = options.readProcessStartIdentity ?? readProcessStartIdentity;
  let acquiredOwner = null;
  while (true) {
    try {
      // WHY：不同 unit 仍共享编译器、磁盘和 CMake 资源；跨 unit 并行会让本机稳定构建退化成 ETIMEDOUT。
      mkdirSync(lockPath);
      try {
        acquiredOwner = writeBuildLockOwner(lockPath, readIdentity);
      } catch (error) {
        rmSync(lockPath, { recursive: true, force: true });
        throw error;
      }
      break;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      if (reclaimStaleNetworkBuildLock(lockPath, Date.now(), {
        processIdentityCache,
        readProcessStartIdentity: readIdentity,
      })) continue;
      if (Date.now() >= deadline) throw new Error(`等待 ${moduleName} 全局 Network CMake 构建锁超时`);
      Atomics.wait(buildLockWaitBuffer, 0, 0, Math.min(buildLockPollIntervalMs, deadline - Date.now()));
    }
  }
  try {
    return callback();
  } finally {
    if (buildLockOwnedBy(lockPath, acquiredOwner)) {
      rmSync(lockPath, { recursive: true, force: true });
    }
  }
}

function writeBuildLockOwner(lockPath, readIdentity) {
  const owner = {
    pid: process.pid,
    processStartIdentity: currentProcessStartIdentity(readIdentity),
    token: randomUUID(),
  };
  writeFileSync(resolve(lockPath, buildLockOwnerFile), `${JSON.stringify(owner)}\n`, 'utf8');
  return owner;
}

function readBuildLockOwner(lockPath) {
  try {
    return JSON.parse(readFileSync(resolve(lockPath, buildLockOwnerFile), 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT' || error instanceof SyntaxError) return null;
    // WHY：Windows 可能在 owner 文件创建窗口短暂返回 EPERM/EACCES；未知 owner 必须按活锁保守保留。
    if (error?.code === 'EPERM' || error?.code === 'EACCES') return unreadableBuildLockOwner;
    throw error;
  }
}

function processIsAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function buildLockOwnedBy(lockPath, expectedOwner) {
  if (!expectedOwner) return false;
  const owner = readBuildLockOwner(lockPath);
  return owner?.pid === expectedOwner.pid
    && owner?.processStartIdentity === expectedOwner.processStartIdentity
    && owner?.token === expectedOwner.token;
}

export function reclaimStaleNetworkBuildLock(lockPath, now = Date.now(), options = {}) {
  const owner = readBuildLockOwner(lockPath);
  if (owner === unreadableBuildLockOwner) return false;
  if (owner && processIsAlive(owner.pid)
      && lockOwnerMatchesLiveProcess(owner, now, options)) return false;
  if (!owner) {
    try {
      if (now - statSync(lockPath).mtimeMs < incompleteLockGraceMs) return false;
    } catch (error) {
      if (error?.code === 'ENOENT') return true;
      throw error;
    }
  }
  const stalePath = `${lockPath}.stale-${process.pid}-${now}`;
  try {
    renameSync(lockPath, stalePath);
  } catch (error) {
    if (error?.code === 'ENOENT') return true;
    throw error;
  }
  rmSync(stalePath, { recursive: true, force: true });
  return true;
}

function lockOwnerMatchesLiveProcess(owner, now, options) {
  if (typeof owner.processStartIdentity !== 'string' || owner.processStartIdentity.length === 0) {
    return true;
  }
  const readIdentity = options.readProcessStartIdentity ?? readProcessStartIdentity;
  const cache = options.processIdentityCache;
  const cacheKey = `${owner.pid}:${owner.processStartIdentity}:${owner.token ?? ''}`;
  const cached = cache?.get(cacheKey);
  if (cached && now - cached.checkedAt < processIdentityRefreshMs) {
    return cached.identity === null || cached.identity === owner.processStartIdentity;
  }
  const identity = safelyReadProcessStartIdentity(readIdentity, owner.pid);
  cache?.set(cacheKey, { checkedAt: now, identity });
  return identity === null || identity === owner.processStartIdentity;
}

function currentProcessStartIdentity(readIdentity) {
  if (readIdentity !== readProcessStartIdentity) {
    return safelyReadProcessStartIdentity(readIdentity, process.pid);
  }
  if (!currentProcessStartIdentityResolved) {
    cachedCurrentProcessStartIdentity = safelyReadProcessStartIdentity(readIdentity, process.pid);
    currentProcessStartIdentityResolved = true;
  }
  return cachedCurrentProcessStartIdentity;
}

function safelyReadProcessStartIdentity(readIdentity, pid) {
  try {
    const identity = readIdentity(pid);
    return typeof identity === 'string' && identity.length > 0 ? identity : null;
  } catch {
    return null;
  }
}

function readProcessStartIdentity(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  if (process.platform === 'linux') return readLinuxProcessStartIdentity(pid);
  if (process.platform === 'win32') return readWindowsProcessStartIdentity(pid);
  if (process.platform === 'darwin') return readDarwinProcessStartIdentity(pid);
  return null;
}

function readLinuxProcessStartIdentity(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').trim();
    const commandEnd = stat.lastIndexOf(')');
    if (commandEnd < 0) return null;
    const fields = stat.slice(commandEnd + 2).trim().split(/\s+/u);
    const startTicks = fields[19];
    if (!startTicks) return null;
    const bootId = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    return `linux:${bootId}:${startTicks}`;
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'EACCES') return null;
    throw error;
  }
}

export function readWindowsProcessStartIdentity(pid, options = {}) {
  if (!options || typeof options !== 'object') return null;
  const { environment = process.env, spawnSyncImpl = runTestProcess } = options;
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 2_147_483_647) return null;
  if (!environment || typeof environment !== 'object') return null;
  const systemRoot = environment.SystemRoot || environment.WINDIR;
  const powershell = resolveWindowsPowerShellPath(systemRoot, environment);
  if (!powershell) return null;
  const childEnvironment = { ...environment };
  for (const key of Object.keys(childEnvironment)) {
    if (key.toUpperCase() === windowsProcessIdEnvironmentKey) delete childEnvironment[key];
  }
  childEnvironment[windowsProcessIdEnvironmentKey] = String(pid);

  let result;
  try {
    result = spawnSyncImpl(powershell, [
      '-NoLogo', '-NoProfile', '-NonInteractive',
      '-Command', windowsProcessIdentityCommand,
    ], {
      encoding: 'utf8',
      env: childEnvironment,
      shell: false,
      windowsHide: true,
      timeout: 10_000,
    });
  } catch {
    return null;
  }
  const identity = result?.status === 0 && !result.error && typeof result.stdout === 'string'
    ? result.stdout.trim()
    : '';
  return /^\d+$/u.test(identity) ? `win32:${identity}` : null;
}

function resolveWindowsPowerShellPath(systemRoot, environment) {
  if (typeof systemRoot !== 'string' || !systemRoot || !isAbsolute(systemRoot)) return null;
  const systemRootPath = resolve(systemRoot);
  const alternateRoot = environment.SystemRoot && environment.WINDIR
    ? normalizeWindowsSystemPath(environment.WINDIR)
    : null;
  if (alternateRoot && normalizeWindowsSystemPath(environment.SystemRoot) !== alternateRoot) return null;

  const pathParts = [
    { path: systemRootPath, kind: 'directory' },
    { path: resolve(systemRootPath, 'System32'), kind: 'directory' },
    { path: resolve(systemRootPath, 'System32', 'WindowsPowerShell'), kind: 'directory' },
    { path: resolve(systemRootPath, 'System32', 'WindowsPowerShell', 'v1.0'), kind: 'directory' },
    { path: resolve(systemRootPath, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), kind: 'file' },
  ];

  try {
    for (const { path, kind } of pathParts) {
      const metadata = lstatSync(path);
      if (metadata.isSymbolicLink()) return null;
      if (kind === 'directory' ? !metadata.isDirectory() : !metadata.isFile()) return null;
      if (normalizeWindowsSystemPath(realpathSync(path)) !== normalizeWindowsSystemPath(path)) return null;
    }
  } catch {
    return null;
  }

  return pathParts[pathParts.length - 1].path;
}

function normalizeWindowsSystemPath(path) {
  return resolve(path).toLowerCase();
}

function readDarwinProcessStartIdentity(pid) {
  const result = runTestProcess('ps', ['-o', 'lstart=', '-p', String(pid)], {
    encoding: 'utf8',
    shell: false,
    timeout: 10_000,
  });
  const identity = result.status === 0 ? result.stdout.trim().replace(/\s+/gu, ' ') : '';
  const startedAtMs = Date.parse(identity);
  return Number.isFinite(startedAtMs) ? `darwin:${Math.trunc(startedAtMs / 1_000)}` : null;
}

export function networkNativeExecutable(moduleName, target = 'cpp_test', outputRoot) {
  const groupBuild = resolveNetworkNativeGroupBuild(moduleName, outputRoot);
  if (groupBuild) {
    if (target !== 'cpp_test') throw new Error('Network Native group cache 仅支持 cpp_test target');
    assertOrdinaryFile(groupBuild.executablePath, 'Network Native group cpp_test executable');
    return groupBuild.executablePath;
  }
  const args = outputRoot ? ['--output-root', outputRoot] : [];
  const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot, args });
  const outputDir = resolve(paths.libraries, 'native', moduleName);
  const candidates = process.platform === 'win32'
    ? [`${moduleName}_${target}.exe`, `${moduleName}_${target}`]
    : [`${moduleName}_${target}`, `${moduleName}_${target}.exe`];
  return candidates
    .map((name) => resolve(outputDir, name))
    .find((path) => existsSync(path)) ?? resolve(outputDir, candidates[0]);
}

export function recordNetworkNativeGroupRunEvidence(moduleName, executablePath, outputRoot) {
  const groupBuild = resolveNetworkNativeGroupBuild(moduleName, outputRoot);
  if (!groupBuild) return null;
  if (!/^network_(?:capability|dns|tcp|udp|http|websocket|server)$/u.test(moduleName)) {
    throw new Error(`当前 Network group cache 不包含模块：${moduleName}`);
  }
  assertOrdinaryFile(executablePath, `Network Native ${moduleName} executable`);
  const actualExecutablePath = realpathSync(executablePath);
  if (!samePath(actualExecutablePath, groupBuild.executablePath)) {
    throw new Error(`Network Native ${moduleName} 执行 EXE 与已验证 group cache 目标不一致`);
  }
  const evidence = {
    cacheRoot: groupBuild.cacheRoot,
    moduleIds: groupBuild.moduleIds,
    moduleName,
    nativeOutputRoot: groupBuild.nativeOutputRoot,
    outputBaseRoot: groupBuild.paths.outputBaseRoot,
    sourceRoot: groupBuild.sourceRoot,
    executablePath: actualExecutablePath,
    executableSha256: createHash('sha256').update(readFileSync(actualExecutablePath)).digest('hex'),
  };
  console.log(`[Network Native group run evidence] ${JSON.stringify(evidence)}`);
  return evidence;
}

export function runNetworkNativeTarget(moduleName, target = 'cpp_test', args = [], options = {}) {
  const build = buildNetworkNative(moduleName,
    options.buildTimeout ?? resolveNativeCmakeBuildTimeout(), options.outputRoot);
  if (build.status !== 0) {
    return { build, run: null, output: outputOf(build) };
  }
  const executable = networkNativeExecutable(moduleName, target, options.outputRoot);
  const run = runTestProcess(executable, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    timeout: options.runTimeout ?? 30_000,
  });
  const groupRunEvidence = recordNetworkNativeGroupRunEvidence(moduleName, executable, options.outputRoot);
  return { build, run, executable, groupRunEvidence, output: outputOf(run) };
}

export function runNetworkNative(moduleName, args = [], options = {}) {
  return runNetworkNativeTarget(moduleName, 'cpp_test', args, options);
}

export { outputOf };
