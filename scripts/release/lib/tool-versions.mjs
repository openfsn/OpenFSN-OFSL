// Release manifest 的唯一工具版本绑定：命令、实际版本与工具源摘要必须成组记录。
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  realpathSync,
  readFileSync,
  readSync,
  readdirSync,
} from 'node:fs';
import { resolve } from 'node:path';

import { repoRoot } from '../../lib/ofsl-contract-utils.mjs';

export const REQUIRED_TOOL_VERSION_KEYS = Object.freeze([
  'compiler',
  'generator',
  'runtime',
  'emscripten',
  'node',
  'cmake',
]);

const TOOL_RECORD_KEYS = Object.freeze(['command', 'version', 'sourceDigest']);
const DIGEST_PATTERN = /^[0-9a-f]{64}$/;

export function collectToolVersions({
  rootDir = repoRoot,
  env = process.env,
  spawn = spawnSync,
  execPath = process.execPath,
} = {}) {
  const root = resolve(rootDir);
  const codegenVersion = readPackageVersion(root, 'packages/codegen-kit/package.json');
  const runtimeVersion = readPackageVersion(root, 'packages/ofsl-runtime/package.json');
  const compilerSource = digestSourcePath(root, 'scripts/compiler');
  const generatorSource = digestSourcePath(root, 'scripts/generator');
  const runtimeSource = digestSourcePath(root, 'packages/ofsl-runtime');

  const node = executableRecord({
    command: `${execPath} --version`,
    executable: execPath,
    args: ['--version'],
    env,
    spawn,
    root,
    fallbackVersion: process.version.replace(/^v/, ''),
  });
  const cmakeExecutable = resolveExecutable(env.OFSL_CMAKE ?? 'cmake', env, root);
  const cmake = executableRecord({
    command: `${cmakeExecutable} --version`,
    executable: cmakeExecutable,
    args: ['--version'],
    env,
    spawn,
    root,
  });
  const emsdkRoot = resolveEmsdkRoot(env, root);
  const emscriptenExecutable = resolveEmscriptenExecutable(env, emsdkRoot);
  const emxxExecutable = resolveEmscriptenCompanion(env, emsdkRoot);
  const emscriptenCmake = resolve(emsdkRoot, 'upstream', 'emscripten', 'cmake', 'Modules', 'Platform', 'Emscripten.cmake');
  const emscripten = emscriptenExecutableRecord({
    executable: emscriptenExecutable,
    scriptName: 'emcc.py',
    emsdkRoot,
    env,
    spawn,
    root,
  });
  const emxx = emscriptenExecutableRecord({
    executable: emxxExecutable,
    scriptName: 'em++.py',
    emsdkRoot,
    env,
    spawn,
    root,
  });

  const versions = {
    compiler: scriptRecord({
      command: `${execPath} scripts/compiler/compile-dsl.mjs --check --all-modules --profile v2`,
      version: codegenVersion,
      sourceDigest: compilerSource,
    }),
    generator: scriptRecord({
      command: `${execPath} scripts/generator/generate-from-idl.mjs --check --all-modules`,
      version: codegenVersion,
      sourceDigest: generatorSource,
    }),
    runtime: scriptRecord({
      command: `${execPath} --input-type=module -e import('@openfsn/ofsl-runtime')`,
      version: runtimeVersion,
      sourceDigest: runtimeSource,
    }),
    emscripten: {
      command: emscripten.command,
      version: emscripten.version,
      sourceDigest: sha256Json({ emcc: emscripten, emxx, cmake: digestFile(emscriptenCmake) }),
      path: emscripten.path,
      root: resolve(emsdkRoot),
      rootDigest: digestSourcePath(emsdkRoot, '.'),
      emcc: { path: emscripten.path, version: emscripten.version, sourceDigest: emscripten.sourceDigest },
      emxx: { path: emxx.path, version: emxx.version, sourceDigest: emxx.sourceDigest },
      cmake: { path: emscriptenCmake, sourceDigest: digestFile(emscriptenCmake) },
    },
    node: {
      ...node,
      sourceDigest: digestExecutable(execPath),
    },
    cmake: {
      ...cmake,
      sourceDigest: digestExecutable(cmakeExecutable),
    },
  };
  const failures = validateToolVersions(versions);
  if (failures.length > 0) throw new Error(`release toolVersions 不完整：${failures.join('；')}`);
  return versions;
}

export function validateToolVersions(actual, { expected = null } = {}) {
  const failures = [];
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return ['toolVersions 缺失或不是对象'];
  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = [...REQUIRED_TOOL_VERSION_KEYS].sort();
  if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
    const missing = expectedKeys.filter((key) => !actualKeys.includes(key));
    const extra = actualKeys.filter((key) => !expectedKeys.includes(key));
    failures.push(`toolVersions key 集合不完整：missing=${missing.join(',') || 'none'} extra=${extra.join(',') || 'none'}`);
  }
  for (const key of REQUIRED_TOOL_VERSION_KEYS) {
    const record = actual[key];
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      failures.push(`toolVersions.${key} 缺失或不是结构化记录`);
      continue;
    }
    const recordKeys = Object.keys(record).sort();
    const requiredKeys = key === 'emscripten'
      ? ['command', 'version', 'sourceDigest', 'path', 'root', 'rootDigest', 'emcc', 'emxx', 'cmake']
      : TOOL_RECORD_KEYS;
    if (JSON.stringify(recordKeys) !== JSON.stringify([...requiredKeys].sort())) failures.push(`toolVersions.${key} 字段集合不完整`);
    for (const field of ['command', 'version']) {
      if (typeof record[field] !== 'string' || record[field].trim().length === 0) failures.push(`toolVersions.${key}.${field} 缺失`);
    }
    if (!DIGEST_PATTERN.test(record.sourceDigest ?? '')) failures.push(`toolVersions.${key}.sourceDigest 无效`);
    if (key === 'emscripten') {
      if (typeof record.path !== 'string' || typeof record.root !== 'string') failures.push('toolVersions.emscripten 缺少 canonical path/root');
      if (!DIGEST_PATTERN.test(record.rootDigest ?? '')) failures.push('toolVersions.emscripten.rootDigest 无效');
      for (const tool of ['emcc', 'emxx']) {
        if (!record[tool] || typeof record[tool].path !== 'string' || typeof record[tool].version !== 'string' || !DIGEST_PATTERN.test(record[tool].sourceDigest ?? '')) {
          failures.push(`toolVersions.emscripten.${tool} 绑定不完整`);
        }
      }
      if (!record.cmake || typeof record.cmake.path !== 'string' || !DIGEST_PATTERN.test(record.cmake.sourceDigest ?? '')) failures.push('toolVersions.emscripten.cmake 绑定不完整');
    }
  }
  if (expected) {
    for (const key of REQUIRED_TOOL_VERSION_KEYS) {
      if (JSON.stringify(actual[key] ?? null) !== JSON.stringify(expected[key] ?? null)) {
        failures.push(`toolVersions.${key} 与当前实际工具绑定漂移`);
      }
    }
  }
  return failures;
}

function scriptRecord({ command, version, sourceDigest }) {
  return { command, version, sourceDigest };
}

function executableRecord({ command, executable, args, env, spawn, root, fallbackVersion = null, includePath = false }) {
  let selected;
  try {
    selected = probeVersionCandidates([{ command, executable, args, evidencePath: executable, fallbackVersion }], { env, spawn, root });
  } catch {
    throw new Error(`工具不可用或版本无法读取：${command}`);
  }
  return {
    command: selected.command,
    version: selected.version,
    sourceDigest: digestExecutable(selected.evidencePath),
    ...(includePath ? { path: resolve(selected.evidencePath) } : {}),
  };
}

function emscriptenExecutableRecord({ executable, scriptName, emsdkRoot, env, spawn, root }) {
  const command = `${executable} --version`;
  const candidates = [{ command, executable, args: ['--version'], evidencePath: executable }];
  const python = resolveBundledEmsdkPython(emsdkRoot);
  const script = resolve(emsdkRoot, 'upstream', 'emscripten', scriptName);
  if (python && isFile(script)) {
    candidates.push({
      command: `${python} -E ${script} --version`,
      executable: python,
      args: ['-E', script, '--version'],
      evidencePath: script,
    });
  }
  let selected;
  try {
    selected = probeVersionCandidates(candidates, { env, spawn, root });
  } catch {
    throw new Error(`工具不可用或版本无法读取：${command}`);
  }
  return {
    command: selected.command,
    version: selected.version,
    sourceDigest: digestExecutable(selected.evidencePath),
    path: resolve(selected.evidencePath),
  };
}

export function probeVersionCandidates(candidates, { env = process.env, spawn = spawnSync, root = repoRoot } = {}) {
  for (const candidate of candidates) {
    const result = spawn(candidate.executable, candidate.args, {
      cwd: root,
      env,
      encoding: 'utf8',
      shell: false,
      stdio: 'pipe',
    });
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    const version = parseToolVersion(output) ?? candidate.fallbackVersion ?? null;
    if (!result.error && result.status === 0 && version) return { ...candidate, version };
  }
  throw new Error('所有受管工具版本候选均不可用');
}

function resolveBundledEmsdkPython(emsdkRoot) {
  if (process.platform !== 'win32') return null;
  const pythonRoot = resolve(emsdkRoot, 'python');
  try {
    for (const entry of readdirSync(pythonRoot).sort()) {
      const candidate = resolve(pythonRoot, entry, 'python.exe');
      if (isFile(candidate)) return candidate;
    }
  } catch {
    return null;
  }
  return null;
}

function isFile(path) {
  try { return lstatSync(path).isFile(); } catch { return false; }
}

function parseToolVersion(output) {
  const match = /(?:^|\s)v?(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)/m.exec(output);
  return match?.[1] ?? null;
}

function resolveExecutable(requested, env, root) {
  const candidates = [requested];
  if (requested && !isAbsolutePath(requested)) candidates.push(resolve(root, requested));
  if (requested && !isAbsolutePath(requested)) {
    for (const directory of String(env.PATH ?? '').split(pathSeparator())) {
      if (!directory) continue;
      for (const suffix of process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : ['']) {
        candidates.push(resolve(directory, `${requested}${suffix}`));
      }
    }
  }
  for (const candidate of candidates) {
    try {
      if (lstatSync(candidate).isFile()) return resolve(candidate);
    } catch {
      // 让 spawn 处理 PATH 查找；缺少工具最终必须 fail-closed。
    }
  }
  return requested;
}

function resolveEmsdkRoot(env, root) {
  const candidate = env.EMSDK ? resolve(env.EMSDK) : resolve(root, 'build', 'emsdk');
  if (!isDirectory(candidate)) throw new Error(`EMSDK root 缺失或不可用：${candidate}`);
  return candidate;
}

function resolveEmscriptenExecutable(env, emsdkRoot) {
  const suffixes = process.platform === 'win32' ? ['', '.bat', '.cmd', '.exe'] : [''];
  const candidates = [env.EMCC && isWithin(emsdkRoot, env.EMCC) ? resolve(env.EMCC) : null, ...suffixes.map((suffix) => resolve(emsdkRoot, 'upstream', 'emscripten', `emcc${suffix}`))].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (lstatSync(candidate).isFile()) return resolve(candidate);
    } catch {
      // 继续尝试同一受管候选集合。
    }
  }
  throw new Error(`EMSDK emcc 缺失：${candidates.at(-1)}`);
}

function resolveEmscriptenCompanion(env, emsdkRoot) {
  const suffixes = process.platform === 'win32' ? ['', '.bat', '.cmd', '.exe'] : [''];
  const candidates = [env.EMXX && isWithin(emsdkRoot, env.EMXX) ? resolve(env.EMXX) : null, ...suffixes.map((suffix) => resolve(emsdkRoot, 'upstream', 'emscripten', `em++${suffix}`))].filter(Boolean);
  for (const candidate of candidates) {
    try { if (lstatSync(candidate).isFile()) return resolve(candidate); } catch { /* fail-closed below */ }
  }
  throw new Error(`EMSDK em++ 缺失：${candidates.at(-1)}`);
}

function digestExecutable(path) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('不是普通文件');
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch (error) {
    throw new Error(`工具 source digest 读取失败：${path}（${error.message}）`);
  }
}

function digestFile(path) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('不是普通文件');
    return digestFileBytes(path);
  } catch (error) {
    throw new Error(`工具 source digest 读取失败：${path}（${error.message}）`);
  }
}

function digestFileBytes(path) {
  const fd = openSync(path, 'r');
  try {
    const before = fstatSync(fd, { bigint: true });
    if (!before.isFile()) throw new Error('不是普通文件');
    const buffer = Buffer.allocUnsafe(Math.max(1, Math.min(Number(before.size), 1024 * 1024)));
    const hash = createHash('sha256');
    let total = 0n;
    while (total < before.size) {
      const length = Math.min(buffer.length, Number(before.size - total));
      const bytesRead = readSync(fd, buffer, 0, length, null);
      if (bytesRead === 0) throw new Error(`工具 source 读取不完整：${path}`);
      hash.update(buffer.subarray(0, bytesRead));
      total += BigInt(bytesRead);
    }
    const extra = readSync(fd, buffer, 0, 1, null);
    const after = fstatSync(fd, { bigint: true });
    if (extra !== 0 || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      throw new Error(`工具 source 读取期间变化：${path}`);
    }
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}

function sha256Json(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function relativePath(root, absolute) {
  const value = absolute.slice(resolve(root).length).replace(/^[/\\]+/, '');
  return value || '.';
}

function isDirectory(path) {
  try { return lstatSync(path).isDirectory() && !lstatSync(path).isSymbolicLink(); } catch { return false; }
}

function isWithin(root, candidate) {
  const base = resolve(root);
  const path = resolve(candidate);
  return path === base || path.startsWith(`${base}${process.platform === 'win32' ? '\\' : '/'}`);
}

export function digestSourcePath(root, relativePath) {
  const absolute = resolve(root, relativePath);
  const entries = [];
  walkSource(absolute, '', entries, absolute, new Set());
  if (entries.length === 0) throw new Error(`工具 source 缺失：${relativePath}`);
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

function walkSource(directory, relative, entries, boundary, ancestors) {
  const stat = lstatSync(directory);
  if (stat.isSymbolicLink()) {
    let target;
    try {
      target = realpathSync(directory);
    } catch (error) {
      throw new Error(`工具 source symlink 无法解析：${directory}（${error.message}）`);
    }
    if (!isWithin(boundary, target)) throw new Error(`工具 source symlink 越界：${directory} -> ${target}`);
    if (ancestors.has(target)) throw new Error(`工具 source symlink 循环：${directory} -> ${target}`);
    entries.push([relative, 'symlink', relativePath(boundary, target).replaceAll('\\', '/')]);
    walkSource(target, relative, entries, boundary, ancestors);
    return;
  }
  if (stat.isFile()) {
    entries.push([relative, digestFileBytes(directory)]);
    return;
  }
  const physical = process.platform === 'win32' ? realpathSync.native(directory) : realpathSync(directory);
  if (ancestors.has(physical)) throw new Error(`工具 source 目录循环：${directory}`);
  const nextAncestors = new Set(ancestors);
  nextAncestors.add(physical);
  for (const name of readdirSync(directory).sort()) {
    walkSource(resolve(directory, name), `${relative}/${name}`.replace(/^\//, ''), entries, boundary, nextAncestors);
  }
}

function readPackageVersion(root, relativePath) {
  try {
    const value = JSON.parse(readFileSync(resolve(root, relativePath), 'utf8'));
    if (typeof value.version !== 'string' || value.version.length === 0) throw new Error('version 缺失');
    return value.version;
  } catch (error) {
    throw new Error(`工具 package 版本读取失败：${relativePath}（${error.message}）`);
  }
}

function isAbsolutePath(value) {
  return /^([A-Za-z]:[\\/]|[\\/])/.test(value ?? '');
}

function pathSeparator() {
  return process.platform === 'win32' ? ';' : ':';
}
