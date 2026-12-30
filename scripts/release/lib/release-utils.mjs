// OFSL release 治理工具链公共库：被 scripts/release/ 下各脚本共享。
// 职责：sha256 摘要、canonical JSON 写入、git commit 读取、C API 头与 WASM 导出清单解析、
// gate 命令执行与 release schema 实例校验。各 release 脚本只表达「做什么」，
// 「怎么算摘要 / 怎么写 canonical / 怎么解析符号 / 怎么校验」统一收敛在此。
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { repoRoot, toRepoPath, validateJsonAgainstSchema } from '../../lib/ofsl-contract-utils.mjs';
import {
  collectToolVersions,
  REQUIRED_TOOL_VERSION_KEYS,
  validateToolVersions,
} from './tool-versions.mjs';
import { normalizedCandidateWorktreeStatus } from '../../build/candidate-dirty-state.mjs';
import { releaseGitEnvironment } from './release-git-environment.mjs';

// 递归按 key 排序，得到确定性 JSON 结构（P12）。
export function sortKeysDeep(value) {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value !== null && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = sortKeysDeep(value[key]);
    }
    return sorted;
  }
  return value;
}

export function sha256OfCanonicalJson(value) {
  return createHash('sha256')
    .update(JSON.stringify(sortKeysDeep(value)))
    .digest('hex');
}

export const STRICT_SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function assertReleaseVersion(version) {
  if (typeof version !== 'string' || !STRICT_SEMVER_PATTERN.test(version)) {
    throw new Error(`release version 不是严格 semver：${String(version)}`);
  }
  return version;
}

// canonical 写盘：key 排序、2 空格缩进、UTF-8 无 BOM、结尾换行。
export function writeCanonicalJson(repoRelativePath, value, { exclusive = false, rootDir = repoRoot } = {}) {
  assertSafePathForWrite(repoRelativePath, { rootDir });
  const absolutePath = resolve(rootDir, repoRelativePath);
  mkdirSync(dirname(absolutePath), { recursive: true });
  const text = `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`;
  writeFileSync(absolutePath, text, { encoding: 'utf8', flag: exclusive ? 'wx' : 'w' });
  return relative(rootDir, absolutePath).replaceAll('\\', '/');
}

export function fileExists(repoRelativePath, { rootDir = repoRoot } = {}) {
  try {
    assertRegularFilePath(repoRelativePath, { rootDir });
    return true;
  } catch {
    return false;
  }
}

export function sha256OfFile(repoRelativePath, { rootDir = repoRoot } = {}) {
  const buffer = readRegularFile(repoRelativePath, { rootDir });
  return createHash('sha256').update(buffer).digest('hex');
}

export function sizeOfFile(repoRelativePath, { rootDir = repoRoot } = {}) {
  return assertRegularFilePath(repoRelativePath, { rootDir }).size;
}

export function readText(repoRelativePath, { rootDir = repoRoot } = {}) {
  return readRegularFile(repoRelativePath, { rootDir }).toString('utf8');
}

export function readBinary(repoRelativePath, { rootDir = repoRoot } = {}) {
  return readRegularFile(repoRelativePath, { rootDir });
}

// 所有 release 写入、readback、hash 与 delivery closure 入口共用这一条 no-follow 路径规则。
export function assertManagedPath(
  repoRelativePath,
  {
    rootDir = repoRoot,
    kind = 'file',
    allowMissing = false,
    lstatFn = lstatSync,
    realpathFn = process.platform === 'win32' ? realpathSync.native : realpathSync,
  } = {},
) {
  const root = resolve(rootDir);
  const rootMetadata = lstatFn(root);
  if (rootMetadata.isSymbolicLink() || isJunction(rootMetadata) || !rootMetadata.isDirectory()) {
    throw new Error(`受管 root 必须是普通目录：${root}`);
  }
  const realRoot = resolve(realpathFn(root));
  if (normalizePathForComparison(root) !== normalizePathForComparison(realRoot)) {
    throw new Error(`受管 root 或祖先链禁止 symlink/junction：${root} -> ${realRoot}`);
  }
  const absolute = resolve(root, repoRelativePath);
  if (absolute !== root && !absolute.startsWith(`${root}${requirePathSeparator()}`)) {
    throw new Error(`文件路径越出受管 root：${repoRelativePath}`);
  }
  const relative = absolute.slice(root.length).split(/[\\/]/).filter(Boolean);
  let current = root;
  for (const segment of relative.slice(0, -1)) {
    current = resolve(current, segment);
    let metadata;
    try {
      metadata = lstatFn(current);
    } catch (error) {
      if (allowMissing && error.code === 'ENOENT') return null;
      throw error;
    }
    if (metadata.isSymbolicLink() || isJunction(metadata)) {
      throw new Error(`文件路径父级禁止 symlink/junction：${current}`);
    }
    if (!metadata.isDirectory()) throw new Error(`文件路径父级必须是普通目录：${current}`);
  }
  let metadata;
  try {
    metadata = lstatFn(absolute);
  } catch (error) {
    if (allowMissing && error.code === 'ENOENT') return null;
    throw error;
  }
  if (metadata.isSymbolicLink() || isJunction(metadata)) {
    throw new Error(`文件路径目标禁止 symlink/junction：${absolute}`);
  }
  if (kind === 'file' && !metadata.isFile()) throw new Error(`文件路径必须是普通文件：${absolute}`);
  if (kind === 'directory' && !metadata.isDirectory()) throw new Error(`目录路径必须是普通目录：${absolute}`);
  return metadata;
}

// 所有 release readback/hash 入口都必须经过 lstat；父级目录同样禁止 symlink/junction。
export function assertRegularFilePath(repoRelativePath, options = {}) {
  return assertManagedPath(repoRelativePath, { ...options, kind: 'file', allowMissing: false });
}

// 写入允许目标尚不存在，但最终对象和父链一旦存在就必须是 no-follow 普通路径。
export function assertSafePathForWrite(repoRelativePath, options = {}) {
  return assertManagedPath(repoRelativePath, { ...options, kind: 'file', allowMissing: true });
}

function readRegularFile(repoRelativePath, { rootDir = repoRoot } = {}) {
  assertRegularFilePath(repoRelativePath, { rootDir });
  return readFileSync(resolve(rootDir, repoRelativePath));
}

function isJunction(metadata) {
  return metadata.isDirectory() && metadata.isSymbolicLink();
}

function requirePathSeparator() {
  return process.platform === 'win32' ? '\\' : '/';
}

function normalizePathForComparison(value) {
  const normalized = resolve(value).replaceAll('\\', '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

// 当前 HEAD 的完整 40 位 commit hash；非 git 环境返回 40 个 0 占位（manifest 仍合规）。
export function gitCommit() {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, env: releaseGitEnvironment(), encoding: 'utf8' });
  const value = (result.stdout ?? '').trim();
  return /^[0-9a-f]{40}$/.test(value) ? value : '0'.repeat(40);
}

// release manifest 只能绑定干净 checkout；否则 HEAD 不能代表待发布的工作树内容。
export function gitWorktreeStatus() {
  const result = spawnSync('git', ['status', '--porcelain=v1', '--untracked-files=all'], { cwd: repoRoot, env: releaseGitEnvironment(), encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    return null;
  }
  return normalizedCandidateWorktreeStatus(String(result.stdout ?? '').trim(), { rootDir: repoRoot });
}

// 执行一个底层 node 脚本作为 release gate，直接用 process.execPath 起 node，shell:false，
// 不经 npm / cmd，避免 .cmd 执行红线与跨平台解析问题；仅捕获退出码与末尾摘要。
export function runNodeGate(scriptPath, args = []) {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  if (result.error) {
    return { ok: false, code: null, summary: `spawn 失败: ${result.error.message}` };
  }
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  const tail = `${stdout}${stderr}`.trim().split(/\r?\n/).slice(-2).join(' | ').slice(0, 280);
  return { ok: result.status === 0, code: result.status, summary: tail };
}

export function runReleaseProcess(command, args = [], options = {}) {
  return spawnSync(command, args, {
    ...options,
    cwd: options.cwd ?? repoRoot,
    encoding: options.encoding === null ? null : 'utf8',
    shell: false,
  });
}

// 解析 C API 头里的 ofsn_* 顶层函数声明，返回 {name, signature} 源序数组。
export function parseCApiSymbols(source) {
  const withoutBlock = source.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const withoutLine = withoutBlock.replace(/\/\/[^\n]*/g, ' ');
  const withoutPreprocessor = withoutLine.replace(/^[ \t]*#(?:[^\r\n]*\\\r?\n)*[^\r\n]*$/gm, ' ');
  const withoutExternC = withoutPreprocessor.replace(/extern\s+"C"\s*\{|}/g, ' ');
  const symbols = [];
  for (const rawChunk of withoutExternC.split(';')) {
    const chunk = rawChunk.replace(/\s+/g, ' ').trim();
    const match = chunk.match(/^([A-Za-z_][A-Za-z0-9_ *]*?[ *])(ofsn_[a-z0-9_]+)\s*\(([^()]*)\)$/);
    if (!match) {
      continue;
    }
    const returnType = match[1].replace(/\s+/g, ' ').trim();
    const name = match[2];
    const params = match[3]
      .split(',')
      .map((part) => part.replace(/\s+/g, ' ').trim())
      .filter((part) => part.length > 0)
      .join(', ');
    symbols.push({ name, signature: `${returnType} ${name}(${params})` });
  }
  return symbols;
}

// 解析 C 头中的公开 OFSN 宏常量；忽略 include guard 与函数式宏。
export function parseCApiConstants(source) {
  const constants = [];
  const matcher = /^[ \t]*#define[ \t]+(OFSN_[A-Z0-9_]+)[ \t]+([^\r\n]*)$/gm;
  let match;
  while ((match = matcher.exec(source)) !== null) {
    const name = match[1];
    if (name.endsWith('_H')) continue;
    constants.push({
      name,
      value: match[2].replace(/\/\/.*$/, '').replace(/\s+/g, ' ').trim(),
    });
  }
  return constants;
}

// 解析 WASM exports.cmake 里的导出符号清单，返回源序字符串数组。
export function parseWasmExports(source) {
  const exports = [];
  const matcher = /"([^"]+)"/g;
  let match;
  while ((match = matcher.exec(source)) !== null) {
    exports.push(match[1]);
  }
  return exports;
}

export function normalizeWasmExportName(name) {
  if (name.startsWith('_ofsn_')) return name.slice(1);
  if (name === '_malloc' || name === '_free') return name.slice(1);
  return name;
}

const EMSCRIPTEN_BASE_FUNCTION_EXPORTS = new Set([
  '__wasm_call_ctors',
  'malloc',
  'free',
  'fflush',
  'strerror',
  'setThrew',
  '_emscripten_tempret_set',
  'emscripten_stack_init',
  'emscripten_stack_get_free',
  'emscripten_stack_get_base',
  'emscripten_stack_get_end',
  '_emscripten_stack_restore',
  '_emscripten_stack_alloc',
  'emscripten_stack_get_current',
  '__cxa_decrement_exception_refcount',
  '__cxa_increment_exception_refcount',
  '__get_exception_message',
  '__cxa_can_catch',
  '__cxa_get_exception_ptr',
]);

export function isEmscriptenBaseFunctionExport(name) {
  return EMSCRIPTEN_BASE_FUNCTION_EXPORTS.has(name);
}

function parseWasmModule(binary) {
  try {
    return new WebAssembly.Module(binary);
  } catch (error) {
    throw new Error(`WASM binary 解析失败: ${error.message}`);
  }
}

// 返回所有函数导出，供 ABI baseline 对未知函数导出执行 fail-closed 校验。
export function parseWasmBinaryFunctionExports(binary) {
  const wasmModule = parseWasmModule(binary);
  return WebAssembly.Module.exports(wasmModule)
    .filter((entry) => entry.kind === 'function')
    .map((entry) => normalizeWasmExportName(entry.name));
}

// 用 Node 内置 WebAssembly.Module 读取实际 binary，避免仅信任 exports.cmake。
export function parseWasmBinaryExports(binary) {
  return parseWasmBinaryFunctionExports(binary)
    .filter((name) => name.startsWith('ofsn_') || name === 'malloc' || name === 'free');
}

export function loadSchema(repoRelativePath) {
  return JSON.parse(readText(repoRelativePath));
}

// 用仓库内置最小校验器对 release 实例做 schema 校验，返回失败说明数组。
export function validateAgainstSchema(instance, schema) {
  return validateJsonAgainstSchema(instance, schema);
}

export { collectToolVersions, REQUIRED_TOOL_VERSION_KEYS, repoRoot, toRepoPath, validateToolVersions };
