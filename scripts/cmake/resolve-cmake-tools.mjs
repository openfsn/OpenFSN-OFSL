// 统一解析 CMake / Ninja / Emscripten 工具链：供 Native/WASM 薄包装脚本复用。
// 目标：让脚本只负责 `cmake -S/-B --build`，具体工具查找与环境拼装集中在这里。
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { resolveVisualStudioVcvars } from '../native/resolve-native-tools.mjs';
import { readPathVariable, writePathVariable } from '../lib/path-environment.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOOL_PROBE_TIMEOUT_MS = 10_000;

export function resolveCmakeTools(options = {}) {
  if (options.absolutePaths) {
    for (const name of ['OFSL_CMAKE', 'CMAKE', 'OFSL_NINJA', 'NINJA']) {
      const value = process.env[name];
      const permittedRelative = value && options.allowRelativeOverrides && !isAbsolute(value)
        && (!isPathLike(value) || isOrdinaryTool(resolve(repoRoot, value)));
      if (value && !permittedRelative && (!isAbsolute(value) || !isOrdinaryTool(value))) {
        throw new Error(`${name} 必须指定普通文件的绝对真实工具路径`);
      }
    }
  }
  let cmake = resolveExecutable([
    process.env.OFSL_CMAKE,
    process.env.CMAKE,
    process.platform === 'win32'
      ? null
      : resolve(repoRoot, 'build', 'cmake-linux', 'bin', 'cmake'),
    'cmake',
    'cmake.exe',
  ], ['--version'], options);
  if (!cmake && process.platform === 'win32') {
    cmake = resolveExecutable(resolveVisualStudioCmakeCandidates(), ['--version'], options);
  }
  if (!cmake) {
    throw new Error('CMake not found (set OFSL_CMAKE or add cmake to PATH)');
  }

  const ninja = resolveExecutable([
    process.env.OFSL_NINJA,
    process.env.NINJA,
    'ninja',
    'ninja.exe',
  ], ['--version'], options);

  return { repoRoot, cmake, ninja };
}

export function resolveVisualStudioCmakePath(vcvarsPath) {
  if (!vcvarsPath) return null;
  return resolve(
    dirname(vcvarsPath),
    '..', '..', '..',
    'Common7', 'IDE', 'CommonExtensions', 'Microsoft', 'CMake', 'CMake', 'bin',
    'cmake.exe',
  );
}

function resolveVisualStudioCmakeCandidates() {
  return resolveVisualStudioVcvars().map(resolveVisualStudioCmakePath).filter(Boolean);
}

export function resolveEmscriptenToolchain(options = {}) {
  const env = options.env ?? process.env;
  const exists = options.exists ?? existsSync;
  const layout = resolveEmscriptenLayout({ ...options, env, exists });
  const selectedEmsdk = layout.emsdk;
  const selectedEmscripten = layout.emscripten;
  const toolchainFile = layout.toolchainFile;
  const emscriptenEnv = buildEmscriptenEnv({
    env,
    selectedEmsdk,
    selectedEmscripten,
    exists,
    platform: options.platform ?? process.platform,
  });

  const emcc = resolveExecutable([
    env.EMCC,
    process.platform === 'win32' ? resolve(selectedEmscripten, 'emcc.exe') : resolve(selectedEmscripten, 'emcc'),
    process.platform === 'win32' ? resolve(selectedEmscripten, 'emcc.bat') : null,
    'emcc',
    'emcc.exe',
  ], ['--version'], {
    env: emscriptenEnv,
    exists,
    probe: options.probeExecutable,
  });
  const emxx = resolveExecutable([
    env.EMXX,
    process.platform === 'win32' ? resolve(selectedEmscripten, 'em++.exe') : resolve(selectedEmscripten, 'em++'),
    process.platform === 'win32' ? resolve(selectedEmscripten, 'em++.bat') : null,
    'em++',
    'em++.exe',
  ], ['--version'], {
    env: emscriptenEnv,
    exists,
    probe: options.probeExecutable,
  });

  if (!emcc || !emxx || !exists(toolchainFile)) {
    throw new Error('Emscripten toolchain not found (expected build/emsdk/upstream/emscripten or activated emsdk on PATH)');
  }

  return {
    emsdk: selectedEmsdk,
    emcc,
    emxx,
    toolchainFile,
    env: emscriptenEnv,
  };
}

function buildEmscriptenEnv({ env, selectedEmsdk, selectedEmscripten, exists, platform }) {
  const selectedNode = process.platform === 'win32'
    ? resolve(selectedEmsdk, 'node', '22.16.0_64bit', 'bin', 'node.exe')
    : resolve(selectedEmsdk, 'node', '22.16.0_64bit', 'bin', 'node');
  const selectedPython = process.platform === 'win32'
    ? resolve(selectedEmsdk, 'python', '3.13.3_64bit', 'python.exe')
    : null;
  const result = {
    ...env,
    EMSDK: selectedEmsdk,
  };
  const pathValue = [selectedEmsdk, selectedEmscripten, readPathVariable(env, platform)]
    .filter(Boolean)
    .join(platform === 'win32' ? ';' : ':');
  const normalized = writePathVariable(result, pathValue, platform);

  if (exists(selectedNode)) {
    normalized.EMSDK_NODE = selectedNode;
  } else {
    delete normalized.EMSDK_NODE;
  }
  if (selectedPython && exists(selectedPython)) {
    normalized.EMSDK_PYTHON = selectedPython;
  } else {
    delete normalized.EMSDK_PYTHON;
  }
  return normalized;
}

export function resolveEmscriptenLayout(options = {}) {
  const root = options.repoRoot ?? repoRoot;
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const exists = options.exists ?? existsSync;
  const localEmsdk = resolveLocalEmsdk({ repoRoot: root, platform, exists });
  const localEmscripten = resolve(localEmsdk, 'upstream', 'emscripten');
  const envEmsdk = env.EMSDK ? resolve(env.EMSDK) : null;
  const envEmscripten = envEmsdk ? resolve(envEmsdk, 'upstream', 'emscripten') : null;
  const explicitCompilerLayouts = [
    ['EMCC', env.EMCC],
    ['EMXX', env.EMXX],
  ]
    .filter(([, compiler]) => compiler)
    .map(([name, compiler]) => resolveExplicitCompilerLayout({
      name,
      compiler,
      emsdk: envEmsdk,
    }));

  const explicitEmscriptenRoots = [
    ['EMSDK', envEmscripten],
    ...explicitCompilerLayouts.map(({ name, emscripten }) => [name, emscripten]),
  ].filter(([, rootPath]) => rootPath);
  assertExplicitToolchainRoots({ explicitEmscriptenRoots, exists });

  const explicitExternalEmscripten = explicitEmscriptenRoots[0]?.[1] ?? null;
  const emscriptenCandidates = [
    explicitExternalEmscripten,
    localEmscripten,
  ].filter(Boolean);
  const emscripten = emscriptenCandidates.find((candidate) => exists(toolchainPath(candidate))) ?? emscriptenCandidates[0];
  const emsdk = selectEmsdkForEmscripten({
    emscripten,
    localEmscripten,
    localEmsdk,
    envEmscripten,
    envEmsdk,
  });
  return {
    localEmsdk,
    localEmscripten,
    emsdk,
    emscripten,
    toolchainFile: toolchainPath(emscripten),
  };
}

function resolveExplicitCompilerLayout({ name, compiler, emsdk }) {
  if (!isPathLike(compiler)) {
    return { name, emscripten: null };
  }

  const compilerDirectory = resolve(dirname(compiler));
  const inferredEmsdk = emsdk ?? inferEmsdkFromCompilerDirectory(compilerDirectory);
  const managedEmscripten = resolve(inferredEmsdk, 'upstream', 'emscripten');
  if (!samePath(compilerDirectory, inferredEmsdk) && !samePath(compilerDirectory, managedEmscripten)) {
    throw new Error(`${name} must be an EMSDK-root wrapper or a compiler in ${managedEmscripten}`);
  }
  return { name, emscripten: managedEmscripten };
}

function inferEmsdkFromCompilerDirectory(compilerDirectory) {
  if (isUpstreamEmscriptenDirectory(compilerDirectory)) {
    return resolve(compilerDirectory, '..', '..');
  }
  return compilerDirectory;
}

function isUpstreamEmscriptenDirectory(directory) {
  return samePath(resolve(directory, '..', '..', 'upstream', 'emscripten'), directory);
}

function isPathLike(value) {
  return value.includes('/') || value.includes('\\');
}

function assertExplicitToolchainRoots({ explicitEmscriptenRoots, exists }) {
  if (explicitEmscriptenRoots.length === 0) return;

  const [selectedName, selectedRoot] = explicitEmscriptenRoots[0];
  const mismatched = explicitEmscriptenRoots
    .filter(([, rootPath]) => !samePath(rootPath, selectedRoot))
    .map(([name]) => name);
  if (mismatched.length > 0) {
    throw new Error(`${mismatched.join('/')} must come from the same Emscripten toolchain root as ${selectedName}`);
  }

  for (const [name, rootPath] of explicitEmscriptenRoots) {
    const file = toolchainPath(rootPath);
    if (!exists(file)) {
      throw new Error(`${name} Emscripten toolchain is missing ${file}`);
    }
  }
}

function selectEmsdkForEmscripten({ emscripten, localEmscripten, localEmsdk, envEmscripten, envEmsdk }) {
  if (samePath(emscripten, localEmscripten)) return localEmsdk;
  if (envEmscripten && samePath(emscripten, envEmscripten)) return envEmsdk;
  return resolve(emscripten, '..', '..');
}

function resolveLocalEmsdk(options = {}) {
  const root = options.repoRoot ?? repoRoot;
  const platform = options.platform ?? process.platform;
  const exists = options.exists ?? existsSync;
  const platformEmsdk = platform === 'win32'
    ? resolve(root, 'build', 'emsdk')
    : resolve(root, 'build', `emsdk-${platform}`);
  if (exists(platformEmsdk)) {
    return platformEmsdk;
  }
  return resolve(root, 'build', 'emsdk');
}

function toolchainPath(emscriptenRoot) {
  return resolve(emscriptenRoot, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake');
}

function samePath(left, right) {
  return resolve(left).toLowerCase() === resolve(right).toLowerCase();
}

function resolveExecutable(candidates, probeArgs, options = {}) {
  const exists = options.exists ?? existsSync;
  const probe = options.probe ?? probeExecutable;
  for (const candidate of candidates.filter(Boolean)) {
    if (options.absolutePaths) {
      let absolute = candidate;
      if (!isAbsolute(candidate)) {
        if (isPathLike(candidate)) {
          if (!options.allowRelativeOverrides) continue;
          absolute = resolve(repoRoot, candidate);
        } else {
          const lookup = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [candidate], {
            cwd: repoRoot, encoding: 'utf8', shell: false, windowsHide: true, timeout: TOOL_PROBE_TIMEOUT_MS,
          });
          if (lookup.error || lookup.status !== 0) continue;
          absolute = lookup.stdout?.split(/\r?\n/u).find((line) => line.trim())?.trim();
        }
      }
      if (absolute && isAbsolute(absolute) && isOrdinaryTool(absolute) && probe(absolute, probeArgs, options.env)) {
        return normalizeToolPath(absolute);
      }
      continue;
    }
    if (candidate.includes('/') || candidate.includes('\\')) {
      const absolute = normalizeToolPath(candidate);
      if (exists(absolute) && probe(absolute, probeArgs, options.env)) {
        return absolute;
      }
      continue;
    }
    if (probe(candidate, probeArgs, options.env)) {
      return candidate;
    }
  }
  return null;
}

function isOrdinaryTool(path) {
  try {
    const stat = lstatSync(path);
    const key = (value) => process.platform === 'win32' ? normalizeToolPath(value).toLowerCase() : resolve(value);
    return stat.isFile() && !stat.isSymbolicLink() && key(realpathSync(path)) === key(path);
  } catch { return false; }
}

function probeExecutable(command, args, env) {
  const isWindowsBatch = process.platform === 'win32' && /\.(?:bat|cmd)$/iu.test(command);
  if (isWindowsBatch && /[\r\n&|<>^%!]/u.test(command)) return false;
  const executable = isWindowsBatch ? 'cmd.exe' : command;
  const executableArgs = isWindowsBatch
    ? ['/d', '/s', '/c', `"${command}" ${args.join(' ')}`]
    : args;
  const result = spawnSync(executable, executableArgs, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    env,
    timeout: TOOL_PROBE_TIMEOUT_MS,
    windowsVerbatimArguments: isWindowsBatch,
    windowsHide: true,
  });
  return result.status === 0;
}

function normalizeToolPath(path) {
  if (process.platform === 'win32') {
    return resolve(path.replace(/\//g, '\\'));
  }
  return resolve(path);
}
