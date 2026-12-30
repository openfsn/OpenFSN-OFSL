// 只读原 CMake/Ninja 的实际编译记录；不扫描源码猜测 include，也不创建第二份构建图。
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveCmakeTools } from '../cmake/resolve-cmake-tools.mjs';

const slash = (path) => path.replaceAll('\\', '/');
const key = (path) => process.platform === 'win32' ? slash(resolve(path)).toLowerCase() : resolve(path);

export function readNativeCompileInputs({ sourceRoot, buildDir, ninja, expectedSources = [] } = {}) {
  const root = resolve(sourceRoot);
  const directory = resolve(buildDir);
  const reasons = [];
  const fail = (reason) => ({ complete: false, buildDir: directory, inputs: [], compilations: [], reasons: [reason] });
  for (const name of ['CMakeCache.txt', 'build.ninja', '.ninja_deps']) {
    const file = resolve(directory, name);
    if (!ordinaryFile(file)) return fail(`缺少真实Ninja编译事实：${file}`);
  }
  const cache = readFileSync(resolve(directory, 'CMakeCache.txt'), 'utf8');
  const cacheValue = (name) => new RegExp(`^${name}:[^=]*=(.*)$`, 'mu').exec(cache)?.[1]?.trim();
  if (key(cacheValue('CMAKE_HOME_DIRECTORY') ?? directory) !== key(root)
    || cacheValue('CMAKE_GENERATOR') !== 'Ninja') return fail('CMake Source/generator与当前编译事实不一致');
  let make;
  try { make = ninja === undefined ? resolveCmakeTools({ absolutePaths: true }).ninja : ninja; }
  catch (error) { return fail(`可信Ninja工具绑定失败：${error.message}`); }
  if (typeof make !== 'string' || !isAbsolute(make) || !ordinaryFile(make)) {
    return fail('可信Ninja工具缺失或不是普通文件的绝对真实路径');
  }
  const cachedMake = cacheValue('CMAKE_MAKE_PROGRAM');
  if (!cachedMake || !isAbsolute(cachedMake) || !ordinaryFile(cachedMake) || key(cachedMake) !== key(make)) {
    return fail('CMake缓存Ninja与可信工具来源不一致或路径无效');
  }
  const run = (args) => {
    const result = spawnSync(make, ['-C', directory, '-t', ...args], {
      cwd: root, encoding: 'utf8', windowsHide: true, shell: false, timeout: 30_000, maxBuffer: 32 * 1024 * 1024,
    });
    if (result.error || result.status !== 0) throw new Error(`Ninja事实读取失败：${result.error?.message ?? result.stderr}`);
    return result.stdout;
  };
  let database;
  let dependencies;
  try { database = JSON.parse(run(['compdb'])); dependencies = parseNinjaDependencies(run(['deps']), directory); }
  catch (error) { return fail(error.message); }
  if (!Array.isArray(database)) return fail('Ninja compdb不是实际编译集合');
  const expected = new Set(expectedSources.map((path) => key(resolve(root, path))));
  const found = new Set();
  const compilations = [];
  const allInputs = new Set();
  for (const item of database) {
    if (!/\.(?:c|cc|cpp|cxx|C)$/u.test(item.file ?? '') || !/\.(?:o|obj)$/iu.test(item.output ?? '')) continue;
    const cwd = resolve(item.directory ?? directory);
    if (key(cwd) !== key(directory) || typeof item.command !== 'string' || !item.command.trim()) {
      reasons.push(`编译命令或工作目录不完整：${item.output}`); continue;
    }
    const source = resolve(cwd, item.file);
    if (expected.size > 0 && !expected.has(key(source))) continue;
    found.add(key(source));
    const object = resolve(cwd, item.output);
    const dep = dependencies.get(key(object));
    const inputs = [...new Set([source, ...(dep?.inputs ?? [])])].sort();
    const unknown = [];
    if (!dep?.valid) unknown.push('缺少VALID编译器deps');
    if (!ordinaryFile(object)) unknown.push('实际object缺失');
    const objectTime = ordinaryFile(object) ? lstatSync(object).mtimeMs : -1;
    for (const path of inputs) {
      if (!ordinaryFile(path)) unknown.push(`编译输入缺失或为链接：${path}`);
      else if (lstatSync(path).mtimeMs > objectTime) unknown.push(`编译后输入已变化：${path}`);
      allInputs.add(path);
    }
    reasons.push(...unknown.map((reason) => `${slash(relative(root, source))}：${reason}`));
    compilations.push({ source, object, command: item.command, inputs, complete: unknown.length === 0, reasons: unknown });
  }
  for (const path of expected) if (!found.has(path)) reasons.push(`未找到真实编译单元：${path}`);
  if (compilations.length === 0) reasons.push('没有已编译的实际translation unit');
  return { complete: reasons.length === 0, lane: cacheValue('OFSL_TARGET_WASM') === 'ON' ? 'wasm' : 'native',
    buildDir: directory, inputs: [...allInputs].sort(), compilations,
    metadata: ['CMakeCache.txt', 'build.ninja', 'CMakeFiles/rules.ninja', '.ninja_deps'].map((name) => resolve(directory, name)),
    toolchain: Object.fromEntries(['CMAKE_C_COMPILER', 'CMAKE_CXX_COMPILER', 'CMAKE_LINKER', 'CMAKE_MAKE_PROGRAM',
      'CMAKE_MSVC_RUNTIME_LIBRARY', 'CMAKE_BUILD_TYPE', 'OFSL_NATIVE_CONFIGURATION_KEY'].map((name) => [name, cacheValue(name) ?? null])),
    reasons: [...new Set(reasons)].sort() };
}

function parseNinjaDependencies(text, directory) {
  const result = new Map();
  let active;
  for (const line of text.split(/\r?\n/u)) {
    const match = /^(.*): #deps (\d+), deps mtime \d+ \((VALID|STALE)\)$/u.exec(line);
    if (match) {
      active = { valid: match[3] === 'VALID', expected: Number(match[2]), inputs: [] };
      result.set(key(resolve(directory, match[1])), active);
    } else if (/^\s{4}\S/u.test(line) && active) active.inputs.push(resolve(directory, line.trim()));
  }
  for (const value of result.values()) if (value.inputs.length !== value.expected) value.valid = false;
  return result;
}

function ordinaryFile(path) {
  if (!existsSync(path) || !lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()) return false;
  // 不允许父级 Junction 把编译输入悄悄换为另一个owner。
  return key(realpathSync(path)) === key(path);
}
