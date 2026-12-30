// Emscripten 工具链探测：定位 sanitizer gate 所需的 em++ 与运行 wasm 的 node。
// Emscripten 自带与 clang 同源匹配的 wasm ASAN/UBSAN 运行时（libasan_rt.a / libubsan_rt.a），
// 是本仓库 §15 sanitizer 的真实可运行路径；优先用仓库自带 build/emsdk，缺失回退系统 PATH。
// 与 scripts/wasm/build-crypto-wasm.mjs 的解析同模式（toolEnv + resolveTool），仅服务 release sanitizer gate。
import { existsSync, readdirSync } from 'node:fs';
import { delimiter, extname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { repoRoot } from './release-utils.mjs';
import { readPathVariable, writePathVariable } from '../../lib/path-environment.mjs';

const isWindows = process.platform === 'win32';

// 组装 Emscripten 调用环境：把仓库自带 emsdk 的 emscripten 目录前置进 PATH，供 em++ 找到 node/python。
function buildToolEnv(emsdkRoot, emscriptenRoot, localNode, localPython, environment) {
  const result = {
    ...environment,
    EMSDK: existsSync(emsdkRoot) ? emsdkRoot : environment.EMSDK,
    EMSDK_NODE: localNode ?? environment.EMSDK_NODE,
    EMSDK_PYTHON: localPython ?? environment.EMSDK_PYTHON,
  };
  const pathValue = [
    existsSync(emsdkRoot) ? emsdkRoot : null,
    existsSync(emscriptenRoot) ? emscriptenRoot : null,
    readPathVariable(environment),
  ].filter(Boolean).join(delimiter);
  return writePathVariable(result, pathValue);
}

function resolveTool(candidates, env, python, empp) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (isWindows && ['.cmd', '.bat'].includes(extname(candidate).toLowerCase()) && python && empp) {
      const result = spawnSync(python, ['-E', empp, '--version'], { cwd: repoRoot, env, encoding: 'utf8', shell: false });
      if (result.status === 0) return { command: python, prefixArgs: ['-E', empp], displayPath: candidate };
      continue;
    }
    const result = spawnSync(candidate, ['--version'], { cwd: repoRoot, env, encoding: 'utf8', shell: false });
    if (result.status === 0) return { command: candidate, prefixArgs: [], displayPath: candidate };
  }
  return null;
}

// 解析 Emscripten 工具链：返回 em++ 路径、运行 wasm 的 node、调用环境与是否可用。
export function resolveEmscriptenToolchain({ root = repoRoot, env = process.env } = {}) {
  const emsdkRoot = env.EMSDK && existsSync(resolve(env.EMSDK))
    ? resolve(env.EMSDK)
    : resolve(root, 'build', 'emsdk');
  const emscriptenRoot = resolve(emsdkRoot, 'upstream', 'emscripten');
  const localNode = firstExisting([
    env.EMSDK_NODE,
    resolve(emsdkRoot, 'node', '22.16.0_64bit', 'bin', isWindows ? 'node.exe' : 'node'),
    resolve(emsdkRoot, 'node', '22.16.0_64bit', 'bin', 'node.exe'),
    ...versionedToolCandidates(emsdkRoot, 'node', isWindows ? 'node.exe' : 'node'),
  ]);
  const localPython = firstExisting([
    env.EMSDK_PYTHON,
    resolve(emsdkRoot, 'python', '3.13.3_64bit', isWindows ? 'python.exe' : 'python'),
    resolve(emsdkRoot, 'python', '3.13.3_64bit', 'python.exe'),
    ...versionedToolCandidates(emsdkRoot, 'python', isWindows ? 'python.exe' : 'python'),
  ]);
  const emcc = firstExisting([resolve(emscriptenRoot, 'emcc.py')]);
  const empp = firstExisting([resolve(emscriptenRoot, 'em++.py')]);
  const toolEnv = buildToolEnv(emsdkRoot, emscriptenRoot, localNode, localPython, env);
  const emccLauncher = resolveTool([
    env.EMCC,
    isWindows ? resolve(emscriptenRoot, 'emcc.bat') : null,
    isWindows ? resolve(emscriptenRoot, 'emcc.exe') : null,
    resolve(emscriptenRoot, 'emcc'),
    'emcc',
  ], toolEnv, localPython, emcc);
  const emxxLauncher = resolveTool([
    env.EMXX,
    isWindows ? resolve(emscriptenRoot, 'em++.bat') : null,
    isWindows ? resolve(emscriptenRoot, 'em++.exe') : null,
    resolve(emscriptenRoot, 'em++'),
    'em++',
  ], toolEnv, localPython, empp);
  // 运行 wasm 的 node：优先 emsdk 自带，回退当前进程 node。
  const node = localNode ?? process.execPath;

  const missing = [];
  if (!emccLauncher) missing.push('emcc (emscripten)');
  if (!emxxLauncher) missing.push('em++ (emscripten)');

  return {
    emcc: emccLauncher?.command ?? null,
    emccPrefixArgs: emccLauncher?.prefixArgs ?? [],
    emccDisplayPath: emccLauncher?.displayPath ?? null,
    emxx: emxxLauncher?.command ?? null,
    emxxPrefixArgs: emxxLauncher?.prefixArgs ?? [],
    emxxDisplayPath: emxxLauncher?.displayPath ?? null,
    emsdkRoot,
    emscriptenRoot,
    node,
    env: toolEnv,
    available: Boolean(emccLauncher && emxxLauncher),
    missing,
  };
}

function firstExisting(candidates) {
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function versionedToolCandidates(emsdkRoot, tool, executable) {
  try {
    return readdirSync(resolve(emsdkRoot, tool), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => resolve(emsdkRoot, tool, entry.name, 'bin', executable));
  } catch {
    return [];
  }
}
