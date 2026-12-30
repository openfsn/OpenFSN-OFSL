// LLVM 工具链探测：定位 C++ 覆盖率 / sanitizer gate 所需的 clang++ / llvm-cov / llvm-profdata，
// 以及在 windows-msvc 目标下链接 compiler-rt 插桩运行时（profile / asan）所需的 MSVC vcvars 与库目录。
// META-Acceptance §15 规定 C++ 用 llvm-cov 测覆盖率、ASAN+UBSAN 跑 sanitizer；clang 插桩产物在 MSVC ABI 下
// 优先由所选 clang 自带的 profile 运行时满足链接，兼容原 MSVC 库布局。
// 本探测只读环境变量与磁盘，不安装任何工具、不修改 PATH；缺失即如实回报，由调用方据此判定。
import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { repoRoot, runReleaseProcess, sha256OfCanonicalJson, sha256OfFile } from './release-utils.mjs';
import { NATIVE_TOOL_PROBE_TIMEOUT_MS, resolveVisualStudioVcvars } from '../../native/resolve-native-tools.mjs';

const exe = (name, platform) => (platform === 'win32' ? `${name}.exe` : name);

// 仓库自带 emsdk 的 LLVM 工具目录（携带 clang/llvm-cov/llvm-profdata，见 scripts/wasm/build-crypto-wasm.mjs）。
function emsdkLlvmBin(env) {
  const configuredRoot = env.EMSDK && existsSync(resolve(env.EMSDK))
    ? resolve(env.EMSDK)
    : resolve(repoRoot, 'build', 'emsdk');
  return resolve(configuredRoot, 'upstream', 'bin');
}

// 在显式路径与 PATH 中收集所有命中的可执行文件候选；带路径分隔符的候选按存在性判断，裸名走 where/which。
function resolveExecutableCandidates(candidates, env, spawn, platform) {
  const results = [];
  const seen = new Set();
  const pushIfValid = (path) => {
    if (!path || !existsSync(path)) return;
    const key = platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
    if (seen.has(key)) return;
    seen.add(key);
    results.push(path);
  };
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.includes('/') || candidate.includes('\\')) {
      pushIfValid(candidate);
      continue;
    }
    const probe = probeTool(spawn, platform === 'win32' ? 'where' : 'which', [candidate], env);
    if (probe.status !== 0 || typeof probe.stdout !== 'string') continue;
    for (const line of probe.stdout.trim().split(/\r?\n/u)) {
      pushIfValid(line.trim());
    }
  }
  return results;
}

// 在显式路径与 PATH 中解析单个可执行文件。
function resolveExecutable(candidates, env, spawn, platform) {
  return resolveExecutableCandidates(candidates, env, spawn, platform)[0] ?? null;
}

// 动态推导平台已知的 LLVM bin 回落目录（不包含任何写死版本号，优先按环境变量与系统常见安装位置）。
function knownLlvmBinDirs(env, platform) {
  if (platform !== 'win32') {
    return ['/usr/bin', '/usr/local/bin', '/opt/homebrew/opt/llvm/bin'];
  }
  const dirs = [];
  const pushDir = (dir) => {
    if (dir && existsSync(dir)) dirs.push(dir);
  };
  if (env.LLVM_DIR) pushDir(join(env.LLVM_DIR, 'bin'));
  if (env.LLVM_ROOT) pushDir(join(env.LLVM_ROOT, 'bin'));
  if (env.ProgramFiles) pushDir(join(env.ProgramFiles, 'LLVM', 'bin'));
  if (env['ProgramFiles(x86)']) pushDir(join(env['ProgramFiles(x86)'], 'LLVM', 'bin'));
  if (env.LOCALAPPDATA) pushDir(join(env.LOCALAPPDATA, 'Programs', 'LLVM', 'bin'));
  // 若环境已指定 CLANG/CLANGXX，将其所在 bin 目录纳入同源回落候选。
  for (const configured of [env.CLANG_CL, env.CLANG, env.CLANGXX]) {
    if (configured && (configured.includes('/') || configured.includes('\\'))) {
      pushDir(dirname(configured));
    }
  }
  return dirs;
}

// 根据宿主架构推导 Windows compiler-rt ASan 文件名架构段。
function windowsCompilerRtArch(arch) {
  if (arch === 'x64') return 'x86_64';
  if (arch === 'arm64') return 'aarch64';
  if (arch === 'ia32') return 'i386';
  return arch;
}

// 通过 clang-cl --print-resource-dir 动态推导 Windows ASan 运行库路径（禁止硬编码 LLVM 主版本目录）。
function resolveWindowsAsanRuntimeFromClangCl(clangCl, env, spawn, arch) {
  if (!clangCl) return null;
  const probe = probeTool(spawn, clangCl, ['--print-resource-dir'], env);
  if (probe.status !== 0 || typeof probe.stdout !== 'string' || !probe.stdout.trim()) return null;
  const resourceDir = resolve(probe.stdout.trim().split(/\r?\n/u)[0].trim());
  const rtArch = windowsCompilerRtArch(arch);
  const asanLibDir = resolve(resourceDir, 'lib', 'windows');
  const asanThunk = resolve(asanLibDir, `clang_rt.asan_dynamic_runtime_thunk-${rtArch}.lib`);
  const asanLib = resolve(asanLibDir, `clang_rt.asan_dynamic-${rtArch}.lib`);
  const asanDll = resolve(asanLibDir, `clang_rt.asan_dynamic-${rtArch}.dll`);
  const complete = isRegularFile(asanThunk) && isRegularFile(asanLib) && isRegularFile(asanDll);
  return { resourceDir, asanLibDir, asanThunk, asanLib, asanDll, complete };
}

// 解析 clang-tidy 可执行文件：按「环境变量 CLANG_TIDY → OFSL_LLVM_BIN → PATH → 已知回落目录」顺序查找。
export function resolveClangTidyBinary({ env = process.env, spawn = runReleaseProcess, platform = process.platform } = {}) {
  const toolName = 'clang-tidy';
  const toolExe = exe(toolName, platform);
  const candidates = [
    env.CLANG_TIDY,
    env.OFSL_LLVM_BIN ? join(env.OFSL_LLVM_BIN, toolExe) : null,
    toolName,
    toolExe,
    ...knownLlvmBinDirs(env, platform).map((dir) => join(dir, toolExe)),
  ];
  return resolveExecutable(candidates, env, spawn, platform);
}

// 解析 clang-cl / lld-link 与动态 ASan 运行库（零硬编码版本号或盘符死路径）。
// 优先选择带完整 compiler-rt ASan 运行库的 clang-cl 实例，其次回落至首个可用 clang-cl。
export function resolveClangClToolchain({
  env = process.env,
  spawn = runReleaseProcess,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  const isWindows = platform === 'win32';
  const clangClExe = exe('clang-cl', platform);
  const lldLinkExe = exe('lld-link', platform);
  const fallbackDirs = knownLlvmBinDirs(env, platform);

  const clangClCandidates = resolveExecutableCandidates([
    env.CLANG_CL,
    env.OFSL_LLVM_BIN ? join(env.OFSL_LLVM_BIN, clangClExe) : null,
    'clang-cl',
    clangClExe,
    ...fallbackDirs.map((dir) => join(dir, clangClExe)),
  ], env, spawn, platform);

  let clangCl = clangClCandidates[0] ?? null;
  let asanRuntime = null;
  if (isWindows) {
    for (const candidate of clangClCandidates) {
      const probed = resolveWindowsAsanRuntimeFromClangCl(candidate, env, spawn, arch);
      if (probed?.complete) {
        clangCl = candidate;
        asanRuntime = probed;
        break;
      }
      if (!asanRuntime && probed) {
        asanRuntime = probed;
      }
    }
  }

  const lldLink = resolveExecutable([
    env.LLD_LINK,
    clangCl ? join(dirname(clangCl), lldLinkExe) : null,
    env.OFSL_LLVM_BIN ? join(env.OFSL_LLVM_BIN, lldLinkExe) : null,
    'lld-link',
    lldLinkExe,
    ...fallbackDirs.map((dir) => join(dir, lldLinkExe)),
  ], env, spawn, platform);

  const asanThunk = asanRuntime && isRegularFile(asanRuntime.asanThunk) ? asanRuntime.asanThunk : null;
  const asanLib = asanRuntime && isRegularFile(asanRuntime.asanLib) ? asanRuntime.asanLib : null;
  const asanDll = asanRuntime && isRegularFile(asanRuntime.asanDll) ? asanRuntime.asanDll : null;
  const asanAvailable = Boolean(clangCl && asanRuntime?.complete);

  const missing = [];
  if (!clangCl) missing.push('clang-cl');
  if (!lldLink) missing.push('lld-link');
  if (isWindows && clangCl && !asanRuntime?.resourceDir) missing.push('clang-cl resource-dir');
  if (isWindows && !asanThunk) missing.push(`clang_rt.asan_dynamic_runtime_thunk-${windowsCompilerRtArch(arch)}.lib`);
  if (isWindows && !asanLib) missing.push(`clang_rt.asan_dynamic-${windowsCompilerRtArch(arch)}.lib`);
  if (isWindows && !asanDll) missing.push(`clang_rt.asan_dynamic-${windowsCompilerRtArch(arch)}.dll`);

  return {
    clangCl,
    lldLink,
    resourceDir: asanRuntime?.resourceDir ?? null,
    asanLibDir: asanRuntime?.asanLibDir ?? null,
    asanThunk,
    asanLib,
    asanDll,
    isWindows,
    available: Boolean(clangCl),
    asanAvailable,
    missing,
  };
}

// 按「环境变量 → OFSL_LLVM_BIN/emsdk bin → 系统 PATH」解析单个 LLVM 工具。
function resolveLlvmTool(envValue, toolName, env, spawn, platform) {
  const llvmBinEnv = env.OFSL_LLVM_BIN;
  return resolveExecutable([
    envValue,
    llvmBinEnv ? join(llvmBinEnv, exe(toolName, platform)) : null,
    join(emsdkLlvmBin(env), exe(toolName, platform)),
    toolName,
    exe(toolName, platform),
  ], env, spawn, platform);
}

function probeTool(spawn, command, args, env) {
  return spawn(command, args, { env, encoding: 'utf8', shell: false, windowsHide: true, timeout: NATIVE_TOOL_PROBE_TIMEOUT_MS });
}

function isRegularFile(path) {
  try { return lstatSync(realpathSync(path)).isFile(); } catch { return false; }
}

function resolveClangProfileLib(clangxx, env, spawn, platform) {
  if (!clangxx) return null;
  if (platform !== 'win32') {
    const targetProbe = probeTool(spawn, clangxx, ['-dumpmachine'], env);
    const target = targetProbe.status === 0 && typeof targetProbe.stdout === 'string'
      ? targetProbe.stdout.trim().split('-')[0] : '';
    if (!target) return null;
    const targetArch = /^i[3-6]86$/u.test(target) ? 'i386' : target;
    const names = platform === 'darwin'
      ? ['libclang_rt.profile_osx.a']
      : [`libclang_rt.profile-${targetArch}.a`, 'libclang_rt.profile.a'];
    for (const name of names) {
      const probe = probeTool(spawn, clangxx, [`--print-file-name=${name}`], env);
      const path = probe.status === 0 && typeof probe.stdout === 'string' ? probe.stdout.trim() : '';
      if (isAbsolute(path) && isRegularFile(path)) return path;
    }
    return null;
  }
  const probe = probeTool(spawn, clangxx, ['--print-resource-dir'], env);
  if (probe.status !== 0 || typeof probe.stdout !== 'string' || !probe.stdout.trim()) return null;
  const profileLib = resolve(probe.stdout.trim(), 'lib', 'windows', 'clang_rt.profile-x86_64.lib');
  return isRegularFile(profileLib) ? profileLib : null;
}

// 由 vcvars 路径回推 MSVC 库目录（VC/Tools/MSVC/<ver>/lib/x64），返回含 compiler-rt 运行时的目录。
function resolveMsvcLibDir(vcvars) {
  if (!vcvars) return null;
  // vcvars 位于 <VSROOT>/VC/Auxiliary/Build/vcvars64.bat → 回到 <VSROOT>/VC。
  const vcDir = resolve(dirname(vcvars), '..', '..');
  const msvcRoot = join(vcDir, 'Tools', 'MSVC');
  if (!existsSync(msvcRoot)) return null;
  const versions = readdirSync(msvcRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse();
  for (const version of versions) {
    const libDir = join(msvcRoot, version, 'lib', 'x64');
    if (isRegularFile(join(libDir, 'clang_rt.profile-x86_64.lib'))) {
      return libDir;
    }
  }
  return null;
}

// 解析 LLVM + 链接运行时工具链：返回各工具与库目录、是否齐备与缺失清单。
// 覆盖率需 clang++ + llvm-cov + llvm-profdata + 可链接的 profile 运行时；sanitizer 需 clang++ + asan 运行时。
export function resolveLlvmToolchain({ env = process.env, spawn = runReleaseProcess, platform = process.platform } = {}) {
  const isWindows = platform === 'win32';
  const clangxx = resolveLlvmTool(env.CLANG ?? env.CLANGXX, 'clang++', env, spawn, platform);
  const llvmCov = resolveLlvmTool(env.LLVM_COV, 'llvm-cov', env, spawn, platform);
  const llvmProfdata = resolveLlvmTool(env.LLVM_PROFDATA, 'llvm-profdata', env, spawn, platform);

  let vcvars = null;
  try {
    vcvars = resolveVisualStudioVcvars({ env, spawnSyncImpl: spawn })[0] ?? null;
  } catch {
    vcvars = null;
  }
  const msvcLibDir = isWindows ? resolveMsvcLibDir(vcvars) : null;
  const profileLib = resolveClangProfileLib(clangxx, env, spawn, platform)
    ?? (msvcLibDir ? join(msvcLibDir, 'clang_rt.profile-x86_64.lib') : null);
  // 同 clang 的 resource 库优先，旧 MSVC 布局继续作为兼容入口。
  // windows-msvc 目标需 vcvars 与实际 profile 库；
  // 非 Windows 仅采集 clang 报告的实际 archive，原编译器仍自动链接它。
  const profileRuntimeOk = Boolean(profileLib && (!isWindows || vcvars));

  const missing = [];
  if (!clangxx) missing.push('clang++');
  if (!llvmCov) missing.push('llvm-cov');
  if (!llvmProfdata) missing.push('llvm-profdata');
  if (isWindows && !vcvars) missing.push('MSVC vcvars64.bat');
  if (!profileLib) missing.push(isWindows ? 'LLVM/MSVC compiler-rt (clang_rt.profile-x86_64.lib)' : 'clang compiler-rt profile archive');

  return {
    clangxx,
    llvmCov,
    llvmProfdata,
    vcvars,
    msvcLibDir,
    profileLib,
    isWindows,
    coverageAvailable: Boolean(clangxx && llvmCov && llvmProfdata && profileRuntimeOk),
    missing,
  };
}

export function collectNativeCoverageToolchain(options = {}) {
  const toolchain = resolveLlvmToolchain(options);
  if (!toolchain.coverageAvailable) throw new Error(`Native 覆盖工具链不可用：${toolchain.missing.join(' / ')}`);
  if (!toolchain.profileLib) throw new Error('无法完整采集当前平台的 Native profile 运行时，不能产生工具摘要');
  const spawn = options.spawn ?? runReleaseProcess;
  const env = options.env ?? process.env;
  const inputs = {};
  for (const key of ['clangxx', 'llvmCov', 'llvmProfdata']) {
    const path = toolchain[key];
    if (!isRegularFile(path)) throw new Error(`Native 覆盖工具不是普通文件：${path}`);
    const probe = probeTool(spawn, path, ['--version'], env);
    const version = typeof probe.stdout === 'string' ? probe.stdout.trim() : '';
    if (probe.status !== 0 || !version) throw new Error(`Native 覆盖工具版本探测失败：${path}`);
    const canonicalPath = realpathSync(path);
    inputs[key] = { path: canonicalPath, version, rawSha256: sha256OfFile(basename(canonicalPath), { rootDir: dirname(canonicalPath) }) };
  }
  if (!isRegularFile(toolchain.profileLib)) throw new Error('Native profile 库不是普通文件');
  const profilePath = realpathSync(toolchain.profileLib);
  inputs.profileLib = { path: profilePath, rawSha256: sha256OfFile(basename(profilePath), { rootDir: dirname(profilePath) }) };
  return { digest: sha256OfCanonicalJson(inputs), inputs };
}
