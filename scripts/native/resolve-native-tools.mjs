// 解析本机 Native 工具链路径：MSVC vcvars 与 Node/npm/npx。
// 优先读环境变量（OFSL_VCVARS / NODE / NPM），再探测 vswhere 与常见安装目录。
import { existsSync, readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const NATIVE_TOOL_PROBE_TIMEOUT_MS = 10_000;

export function resolveNativeTools(options = {}) {
  const failures = [];
  const runProbe = createNativeToolProbe(options.spawnSyncImpl);
  const vcvars = resolveVcvars(runProbe);
  // vcvars 仅在 Windows 工具链下需要；POSIX（Linux/WSL）用 gcc/clang，缺 vcvars 不算失败。
  if (!vcvars && process.platform === 'win32') {
    failures.push('MSVC vcvars64.bat not found (set OFSL_VCVARS or install VS 2022 Build Tools with C++ workload)');
  }

  const node = resolveExecutable([
    process.env.OFSL_NODE,
    process.env.NODE,
    process.execPath,
    'node',
    'node.exe',
  ], runProbe);
  if (!node) {
    failures.push('Node.js not found (set OFSL_NODE or add node to PATH)');
  }

  const npm = resolveExecutable([
    process.env.OFSL_NPM,
    process.env.NPM,
    node ? join(dirname(node), 'npm') : null,
    'npm',
  ], runProbe);
  if (!npm) {
    failures.push('npm not found (set OFSL_NPM or install Node.js npm)');
  }

  const npx = resolveExecutable([
    process.env.OFSL_NPX,
    node ? join(dirname(node), 'npx') : null,
    'npx',
  ], runProbe);

  if (failures.length > 0 && !options.allowMissing) {
    throw new Error(`Native toolchain resolution failed:\n- ${failures.join('\n- ')}`);
  }

  return { root, vcvars, node, npm, npx, failures };
}

function resolveVcvars(runProbe) {
  return resolveVisualStudioVcvars({ runProbe })[0] ?? null;
}

export function resolveVisualStudioVcvars(options = {}) {
  if (process.platform !== 'win32') {
    return [];
  }
  const env = options.env ?? process.env;
  const exists = options.exists ?? existsSync;
  const runProbe = options.runProbe ?? createNativeToolProbe(options.spawnSyncImpl);
  const explicit = typeof env.OFSL_VCVARS === 'string' && env.OFSL_VCVARS.trim().length > 0
    ? env.OFSL_VCVARS.trim()
    : null;
  const candidates = explicit
    ? [explicit]
    : [
      queryVswhereVcvars(runProbe, env, exists),
      'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',
      'C:/Program Files/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',
      'C:/Program Files/Microsoft Visual Studio/2022/Professional/VC/Auxiliary/Build/vcvars64.bat',
    ].filter(Boolean);

  return [...new Set(candidates.map(normalizeToolPath))]
    .filter(exists)
    .filter((candidate) => options.requiredEdition === undefined
      || hasVisualStudioEdition(candidate, options.requiredEdition))
    .filter((candidate) => options.requiredToolset === undefined
      || hasMsvcToolset(candidate, options.requiredToolset, exists));
}

function hasVisualStudioEdition(vcvars, requiredEdition) {
  const normalized = vcvars.replaceAll('\\', '/').toLowerCase();
  return normalized.includes(`/${String(requiredEdition).toLowerCase()}/`);
}

function hasMsvcToolset(vcvars, requiredToolset, exists) {
  const vcRoot = dirname(dirname(dirname(vcvars)));
  const toolRoot = join(vcRoot, 'Tools', 'MSVC', String(requiredToolset), 'bin', 'Hostx64', 'x64');
  return exists(join(toolRoot, 'cl.exe')) && exists(join(toolRoot, 'link.exe'));
}

function queryVswhereVcvars(runProbe, env, exists) {
  const vswhereCandidates = [
    env.VSWHERE,
    'C:/Program Files (x86)/Microsoft Visual Studio/Installer/vswhere.exe',
  ].filter(Boolean);

  for (const vswhere of vswhereCandidates) {
    const normalized = normalizeToolPath(vswhere);
    if (!exists(normalized)) continue;
    const result = runProbe(normalized, [
      '-latest',
      '-products', '*',
      '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
      '-property', 'installationPath',
    ]);
    if (result.error !== undefined || result.status !== 0) continue;
    const installPath = readProbeOutput(result).trim().split(/\r?\n/).find(Boolean);
    if (!installPath) continue;
    const vcvars = join(installPath, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    if (exists(vcvars)) {
      return vcvars;
    }
  }
  return null;
}

function resolveExecutable(candidates, runProbe) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.includes('/') || candidate.includes('\\')) {
      const normalized = normalizeToolPath(candidate);
      if (existsSync(normalized)) {
        return normalized;
      }
      continue;
    }
    const result = runProbe(process.platform === 'win32' ? 'where' : 'which', [candidate]);
    if (result.error !== undefined || result.status !== 0) continue;
    const resolved = readProbeOutput(result).trim().split(/\r?\n/).find(Boolean);
    if (resolved && existsSync(normalizeToolPath(resolved))) {
      return normalizeToolPath(resolved);
    }
  }
  return null;
}

export function createNativeToolProbe(spawnSyncImpl = spawnSync) {
  if (typeof spawnSyncImpl !== 'function') {
    throw new TypeError('spawnSyncImpl must be a function');
  }
  return (command, argumentsList) => {
    const result = spawnSyncImpl(command, argumentsList, {
      encoding: 'utf8',
      shell: false,
      timeout: NATIVE_TOOL_PROBE_TIMEOUT_MS,
      windowsHide: true,
    });
    return normalizeProbeResult(result);
  };
}

function normalizeProbeResult(result) {
  if (result?.error !== undefined && result.status === null) {
    return { ...result, status: 1 };
  }
  return result ?? { status: 1, stdout: '', stderr: '', error: new Error('tool probe returned no result') };
}

function readProbeOutput(result) {
  return typeof result.stdout === 'string' ? result.stdout : '';
}

// Windows 下把 / 归一为 \\ 再 resolve；POSIX 下直接 resolve，避免把 /usr/bin/node 误改成反斜杠路径。
function normalizeToolPath(path) {
  if (process.platform === 'win32') {
    return resolve(path.replace(/\//g, '\\'));
  }
  return resolve(path);
}

export function parseNativeCmakeToolchainPaths(output, { vcvars } = {}) {
  const compiler = findToolPath(output, 'cl.exe');
  const linker = findToolPath(output, 'link.exe');
  const toolset = readMsvcToolsetVersion(compiler, 'cl.exe');
  if (readMsvcToolsetVersion(linker, 'link.exe') !== toolset) {
    throw new Error('Native CMake compiler and linker use different MSVC toolsets');
  }
  const toolchain = Object.freeze({
    key: `msvc-${toolset}`,
    compiler,
    linker,
  });
  if (vcvars) assertToolchainBelongsToVcvars({ vcvars, toolchain, toolset });
  return toolchain;
}

function findToolPath(output, name) {
  if (typeof output !== 'string') throw new TypeError('Native CMake toolchain output must be a string');
  const normalizedName = name.toLowerCase();
  const path = output.split(/\r?\n/u)
    .map((line) => line.trim().replace(/^"|"$/gu, ''))
    .find((line) => line.toLowerCase().endsWith(`/${normalizedName}`)
      || line.toLowerCase().endsWith(`\\${normalizedName}`));
  if (!path) throw new Error(`Native CMake toolchain did not resolve ${name}`);
  return path.replaceAll('\\', '/');
}

function readMsvcToolsetVersion(path, executable) {
  const match = path.match(new RegExp(`/VC/Tools/MSVC/([^/]+)/bin/Hostx64/x64/${executable}$`, 'iu'));
  if (!match) throw new Error(`Native CMake ${executable} is not an x64 MSVC toolset path`);
  return match[1];
}

function assertToolchainBelongsToVcvars({ vcvars, toolchain, toolset }) {
  const vcRoot = dirname(dirname(dirname(vcvars)));
  const expectedRoot = normalizeWindowsPath(join(
    vcRoot,
    'Tools',
    'MSVC',
    toolset,
    'bin',
    'Hostx64',
    'x64',
  ));
  for (const [name, path] of [['cl.exe', toolchain.compiler], ['link.exe', toolchain.linker]]) {
    const normalized = normalizeWindowsPath(path);
    if (!normalized.startsWith(`${expectedRoot}/`) || !normalized.endsWith(`/${name}`)) {
      throw new Error(`Native CMake ${name} 不在所选 vcvars 的 MSVC toolset 路径下`);
    }
  }
}


export const NATIVE_VCVARS_SESSION_ENV = 'OPENFSN_NATIVE_VCVARS_SESSION';
const SESSION_ENVIRONMENT_FIELDS = [
  'PATH', 'VSINSTALLDIR', 'VCINSTALLDIR', 'VCToolsInstallDir', 'VCToolsVersion',
  'VSCMD_VER', 'VSCMD_ARG_TGT_ARCH', 'VSCMD_ARG_HOST_ARCH',
  'WindowsSDKVersion', 'WindowsSdkDir', 'UniversalCRTSdkDir', 'UCRTVersion',
  'INCLUDE', 'LIB', 'LIBPATH', 'CL', '_CL_', 'LINK', '_LINK_', 'CFLAGS', 'CXXFLAGS', 'LDFLAGS',
];

// 此绑定仅限定本轮构建会话，不提供Runtime权限或进程安全身份。
export function createNativeVcvarsSessionBinding({ vcvars, cwd, env }) {
  const toolchain = verifyNativeVcvarsEnvironment({ vcvars, cwd, env });
  return {
    schemaVersion: 1, sessionId: randomUUID(), ownerPid: process.pid,
    vcvars: normalizeToolPath(vcvars), compiler: toolchain.compiler, linker: toolchain.linker,
    environmentDigest: nativeSessionEnvironmentDigest(env),
    rawDigests: nativeSessionRawDigests(vcvars, toolchain),
  };
}

export function validateNativeVcvarsSession({ vcvars, cwd, env }) {
  try {
    const binding = JSON.parse(nativeEnvironmentValue(env, NATIVE_VCVARS_SESSION_ENV));
    if (binding?.schemaVersion !== 1 || !/^[0-9a-f-]{36}$/u.test(binding.sessionId)
      || ![process.pid, process.ppid].includes(binding.ownerPid)
      || normalizeWindowsPath(binding.vcvars) !== normalizeWindowsPath(normalizeToolPath(vcvars))
      || binding.environmentDigest !== nativeSessionEnvironmentDigest(env)) {
      throw new Error('绑定或关键环境不匹配');
    }
    const toolchain = verifyNativeVcvarsEnvironment({ vcvars, cwd, env });
    if (normalizeWindowsPath(binding.compiler) !== normalizeWindowsPath(toolchain.compiler)
      || normalizeWindowsPath(binding.linker) !== normalizeWindowsPath(toolchain.linker)
      || JSON.stringify(binding.rawDigests) !== JSON.stringify(nativeSessionRawDigests(vcvars, toolchain))) {
      throw new Error('工具路径或原字节不匹配');
    }
    return toolchain;
  } catch {
    // 不把任意环境值、vcvars输出或绑定正文写入失败日志。
    throw new Error('Native vcvars 会话验证失败：绑定、工具或关键环境已漂移');
  }
}

export function nativeEnvironmentValue(env, name) {
  return Object.entries(env).find(([key]) => key.toUpperCase() === name.toUpperCase())?.[1] ?? '';
}

function verifyNativeVcvarsEnvironment({ vcvars, cwd, env }) {
  const result = spawnSync('where.exe', ['cl.exe', 'link.exe'], {
    cwd, env, encoding: 'utf8', shell: false, windowsHide: true, timeout: 60_000,
  });
  if (result.error || result.status !== 0) throw new Error('Native vcvars 会话工具路径解析失败');
  const toolchain = parseNativeCmakeToolchainPaths(result.stdout, { vcvars });
  const value = (name) => nativeEnvironmentValue(env, name);
  const toolset = toolchain.key.slice('msvc-'.length);
  const vcRoot = dirname(dirname(dirname(normalizeToolPath(vcvars))));
  const toolsetRoot = join(vcRoot, 'Tools', 'MSVC', toolset);
  const samePath = (a, b) => normalizeWindowsPath(a) === normalizeWindowsPath(b);
  if (value('VSCMD_ARG_TGT_ARCH') !== 'x64' || value('VSCMD_ARG_HOST_ARCH') !== 'x64'
    || value('VCToolsVersion').replace(/[\\/]+$/u, '') !== toolset
    || !samePath(value('VSINSTALLDIR'), dirname(vcRoot)) || !samePath(value('VCINSTALLDIR'), vcRoot)
    || !samePath(value('VCToolsInstallDir'), toolsetRoot)) throw new Error('Native vcvars 会话VS工具环境不匹配');
  const sdkVersion = value('WindowsSDKVersion').replace(/[\\/]+$/u, '');
  const sdkRoot = value('WindowsSdkDir');
  const ucrtVersion = value('UCRTVersion').replace(/[\\/]+$/u, '');
  if (!/^\d+\.\d+\.\d+\.\d+$/u.test(sdkVersion) || ucrtVersion !== sdkVersion
    || !samePath(value('UniversalCRTSdkDir'), sdkRoot) || !existsSync(sdkRoot)) {
    throw new Error('Native vcvars 会话SDK环境不匹配');
  }
  for (const [field, required] of [
    ['INCLUDE', [join(toolsetRoot, 'include'), join(sdkRoot, 'Include', sdkVersion, 'ucrt')]],
    ['LIB', [join(toolsetRoot, 'lib', 'x64'), join(sdkRoot, 'Lib', sdkVersion, 'ucrt', 'x64')]],
  ]) {
    const paths = value(field).split(';').map(normalizeWindowsPath);
    if (required.some((path) => !existsSync(path) || !paths.includes(normalizeWindowsPath(path)))) {
      throw new Error('Native vcvars 会话include/lib环境不匹配');
    }
  }
  if (!value('LIBPATH')) throw new Error('Native vcvars 会话LIBPATH缺失');
  return toolchain;
}

export function nativeSessionEnvironmentDigest(env) {
  const values = SESSION_ENVIRONMENT_FIELDS.map((name) => [name, nativeEnvironmentValue(env, name)]);
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

function nativeSessionRawDigests(vcvars, toolchain) {
  return [vcvars, toolchain.compiler, toolchain.linker]
    .map((path) => createHash('sha256').update(readFileSync(path)).digest('hex'));
}

function normalizeWindowsPath(path) {
  return String(path).replaceAll('\\', '/').replace(/\/+$/u, '').toLowerCase();
}
