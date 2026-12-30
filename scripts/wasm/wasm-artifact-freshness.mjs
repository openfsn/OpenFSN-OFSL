import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveOfslOutputLayout } from '../lib/ofsl-output-layout.mjs';
import { isStrictSemVer } from '../lib/ofsl-semver.mjs';
import { isOfslNpmPackageName } from '../lib/ofsl-package-identity.mjs';

function resolveWasmReceiptScope(moduleOrBinaryUnit, root) {
  assertModuleName(moduleOrBinaryUnit);
  const registryPath = resolve(root, 'ofsl/registry/modules.json');
  if (!existsSync(registryPath)) {
    return { binaryUnit: moduleOrBinaryUnit, units: [moduleOrBinaryUnit] };
  }
  let registry;
  try {
    registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  } catch {
    return { binaryUnit: moduleOrBinaryUnit, units: [moduleOrBinaryUnit] };
  }
  const modules = registry?.modules;
  if (!modules || typeof modules !== 'object') {
    return { binaryUnit: moduleOrBinaryUnit, units: [moduleOrBinaryUnit] };
  }
  const unitDescriptor = modules[moduleOrBinaryUnit];
  const binaryUnit = unitDescriptor
    ? (unitDescriptor.binaryUnit ?? moduleOrBinaryUnit)
    : moduleOrBinaryUnit;
  const memberUnits = Object.entries(modules)
    .filter(([unitName, descriptor]) => (descriptor?.binaryUnit ?? unitName) === binaryUnit)
    .map(([unitName]) => unitName)
    .sort(comparePaths);
  if (memberUnits.length > 0) {
    return { binaryUnit, units: memberUnits };
  }
  return { binaryUnit, units: [moduleOrBinaryUnit] };
}

// WHY：WASM 不能只凭磁盘存在性进入矩阵，必须绑定其生成输入以拒绝旧交付物。
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RECEIPT_NAME = 'wasm-input-receipt.json';
const RECEIPT_VERSION = 1;
const RUNTIME_HEADER_NAMES = Object.freeze([
  'ofsn_abi.h',
  'ofsn_alloc.h',
  'ofsn_authority.h',
  'ofsn_context.h',
  'ofsn_policy.h',
  'ofsn_random.h',
  'ofsn_status.h',
]);

export function wasmArtifactReceiptPath(moduleName, root = repoRoot, options = {}) {
  const { binaryUnit } = resolveWasmReceiptScope(moduleName, root);
  return resolve(resolveGeneratedRoot(root, options), 'wasm', binaryUnit, RECEIPT_NAME);
}

export function createWasmArtifactReceipt(moduleName, root = repoRoot, options = {}) {
  const { binaryUnit, units } = resolveWasmReceiptScope(moduleName, root);
  const generatedRoot = resolveGeneratedRoot(root, options);
  const inputs = collectWasmBuildInputs(units, root, generatedRoot);
  const outputs = hashFiles(root, [
    resolve(generatedRoot, 'wasm', binaryUnit, `${binaryUnit}.js`),
    resolve(generatedRoot, 'wasm', binaryUnit, `${binaryUnit}.wasm`),
  ], { required: true });
  return {
    kind: 'ofsl-wasm-input-receipt',
    version: RECEIPT_VERSION,
    module: binaryUnit,
    inputDigest: digestJson(inputs),
    inputs,
    outputs,
  };
}

export function writeWasmArtifactReceipt(moduleName, root = repoRoot, options = {}) {
  const receipt = createWasmArtifactReceipt(moduleName, root, options);
  const path = wasmArtifactReceiptPath(moduleName, root, options);
  writeFileSync(path, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  return { path, receipt };
}

export function assertWasmArtifactFreshness(moduleName, root = repoRoot, options = {}) {
  const { binaryUnit } = resolveWasmReceiptScope(moduleName, root);
  const receiptPath = wasmArtifactReceiptPath(moduleName, root, options);
  if (!existsSync(receiptPath)) {
    throw staleArtifactError(moduleName, `缺少 ${toRepoPath(root, receiptPath)}`);
  }

  let recorded;
  try {
    recorded = JSON.parse(readFileSync(receiptPath, 'utf8'));
  } catch (error) {
    throw staleArtifactError(moduleName, `无法读取 receipt：${error.message}`);
  }
  if (recorded?.kind !== 'ofsl-wasm-input-receipt' || recorded.version !== RECEIPT_VERSION || recorded.module !== binaryUnit) {
    throw staleArtifactError(moduleName, 'receipt identity 无效');
  }

  const current = createWasmArtifactReceipt(moduleName, root, options);
  if (recorded.inputDigest !== current.inputDigest) {
    throw staleArtifactError(moduleName, 'IDL/exports.cmake/Runtime 构建输入摘要漂移');
  }
  if (digestJson(recorded.outputs) !== digestJson(current.outputs)) {
    throw staleArtifactError(moduleName, 'WASM 输出摘要漂移');
  }
  return recorded;
}

export function projectWasmAssetIdentity(moduleName, root = repoRoot, options = {}) {
  const { name, version } = options.packageIdentity ?? {};
  if (!isOfslNpmPackageName(name) || !isStrictSemVer(version)) {
    throw new TypeError('WASM 资产身份必须绑定包计划的名称与严格 SemVer');
  }
  const { binaryUnit } = resolveWasmReceiptScope(moduleName, root);
  const receipt = assertWasmArtifactFreshness(moduleName, root, options);
  const wasmPath = resolve(resolveGeneratedRoot(root, options), 'wasm', binaryUnit, `${binaryUnit}.wasm`);
  const output = receipt.outputs.files.find((item) => item.path === toRepoPath(root, wasmPath));
  if (!/^[a-f0-9]{64}$/u.test(receipt.inputDigest) || !/^[a-f0-9]{64}$/u.test(output?.sha256 ?? '')) {
    throw new TypeError('WASM receipt 身份摘要必须是64位小写 hex');
  }
  const bytes = readFileSync(wasmPath);
  if (createHash('sha256').update(bytes).digest('hex') !== output.sha256) {
    throw staleArtifactError(moduleName, '身份投影期间 WASM 输出摘要漂移');
  }
  const headerBytes = readFileSync(resolve(root, 'cpp/runtime/ofsn_abi.h'));
  const headerInput = receipt.inputs.runtimeHeaders.files.find((item) => item.path === 'cpp/runtime/ofsn_abi.h');
  if (createHash('sha256').update(headerBytes).digest('hex') !== headerInput?.sha256) {
    throw staleArtifactError(moduleName, '身份投影期间 ABI 头摘要漂移');
  }
  const header = headerBytes.toString('utf8');
  const abi = ['MAJOR', 'MINOR', 'PATCH'].map((part, index) => {
    const matches = [...header.matchAll(new RegExp(`^#define\\s+OFSN_ABI_VERSION_${part}\\s+(0|[1-9][0-9]*)\\s*$`, 'gmu'))];
    const value = matches.length === 1 ? Number(matches[0][1]) : NaN;
    if (!Number.isSafeInteger(value) || value > (index === 2 ? 4294967295 : 65535)) {
      throw new TypeError(`WASM ABI 宏 ${part} 无效或越界`);
    }
    return String(value);
  }).join('.');
  return Object.freeze({
    unit: moduleName,
    packageName: name,
    packageVersion: version,
    inputDigest: receipt.inputDigest,
    wasmSha256: output.sha256,
    wasmBytes: bytes.byteLength,
    expectedCAbi: abi,
    ...(binaryUnit !== moduleName ? { binaryUnit } : {}),
  });
}

const LIBUNICODE_WASM_MODULES = new Set(['memory', 'memory_buffer', 'collections', 'collections_concurrent', 'json', 'synchronization', 'execution', 'execution_channel', 'execution_timer', 'uri', 'regexp']);
const LIBREGEXP_WASM_MODULES = new Set(['regexp']);
const ZLIB_WASM_MODULES = new Set(['binary', 'compression', 'compression_xz_bzip2', 'time']);
const BZIP2_WASM_MODULES = new Set(['compression', 'compression_xz_bzip2']);
const LZMA_WASM_MODULES = new Set(['compression', 'compression_xz_bzip2']);
const BROTLI_WASM_MODULES = new Set(['compression']);
const ZSTD_WASM_MODULES = new Set(['compression']);
const LEXBOR_ENCODING_WASM_MODULES = new Set(['memory', 'memory_buffer', 'collections', 'collections_concurrent', 'json', 'synchronization', 'execution', 'execution_channel', 'execution_timer']);
const MUSL_LIBM_WASM_MODULES = new Set(['math']);
const CCTZ_WASM_MODULES = new Set(['time']);

function collectWasmBuildInputs(units, root, generatedRoot) {
  const unitSet = new Set(units);
  const usesLibunicode = units.some((unit) => LIBUNICODE_WASM_MODULES.has(unit));
  const usesLibregexp = units.some((unit) => LIBREGEXP_WASM_MODULES.has(unit));
  const usesZlib = units.some((unit) => ZLIB_WASM_MODULES.has(unit));
  const usesBzip2 = units.some((unit) => BZIP2_WASM_MODULES.has(unit));
  const usesLzma = units.some((unit) => LZMA_WASM_MODULES.has(unit));
  const usesBrotli = units.some((unit) => BROTLI_WASM_MODULES.has(unit));
  const usesZstd = units.some((unit) => ZSTD_WASM_MODULES.has(unit));
  const usesLexborEncoding = units.some((unit) => LEXBOR_ENCODING_WASM_MODULES.has(unit));
  const usesMuslLibm = units.some((unit) => MUSL_LIBM_WASM_MODULES.has(unit));
  const usesCctz = units.some((unit) => CCTZ_WASM_MODULES.has(unit));
  const usesDatabase = unitSet.has('database');
  return {
    exportsCmake: hashRequiredFiles(root, units.map((unit) => resolve(generatedRoot, 'wasm', unit, 'exports.cmake'))),
    idl: hashRequiredFiles(root, units.map((unit) => `ofsl/idl/${unit}/${unit}.json`)),
    runtimeHeaders: hashRequiredFiles(root, RUNTIME_HEADER_NAMES.map((name) => `cpp/runtime/${name}`)),
    runtimeSources: hashExistingTree(root, 'cpp/runtime'),
    moduleSources: hashExistingPaths(root, [
      ...units.flatMap((unit) => [
        `cpp/c_api/ofsn_${unit}.h`,
        `cpp/core/${unit}`,
        `cpp/pal/${unit}`,
        resolve(generatedRoot, 'cpp', unit),
      ]),
      ...(usesLibunicode ? [
        'third_party/libregexp/libunicode.c',
        'third_party/libregexp/libunicode.h',
        'third_party/libregexp/libunicode-table.h',
        'third_party/libregexp/cutils.h',
      ] : []),
      ...(usesLibregexp ? [
        'third_party/libregexp/libregexp.c',
        'third_party/libregexp/libregexp.h',
        'third_party/libregexp/libregexp-opcode.h',
        'third_party/libregexp/cutils.h',
        'third_party/libregexp/LICENSE',
      ] : []),
      ...(usesZlib ? [
        'third_party/zlib/zlib.h',
        'third_party/zlib/zconf.h.cmakein',
        'third_party/zlib/crc32.h',
        'third_party/zlib/deflate.h',
        'third_party/zlib/inffast.h',
        'third_party/zlib/inffixed.h',
        'third_party/zlib/inflate.h',
        'third_party/zlib/inftrees.h',
        'third_party/zlib/trees.h',
        'third_party/zlib/zutil.h',
        'third_party/zlib/adler32.c',
        'third_party/zlib/compress.c',
        'third_party/zlib/crc32.c',
        'third_party/zlib/deflate.c',
        'third_party/zlib/infback.c',
        'third_party/zlib/inffast.c',
        'third_party/zlib/inflate.c',
        'third_party/zlib/inftrees.c',
        'third_party/zlib/trees.c',
        'third_party/zlib/uncompr.c',
        'third_party/zlib/zutil.c',
      ] : []),
      ...(usesBzip2 ? [
        'third_party/bzip2/bzlib.h',
        'third_party/bzip2/bzlib_private.h',
        'third_party/bzip2/blocksort.c',
        'third_party/bzip2/huffman.c',
        'third_party/bzip2/crctable.c',
        'third_party/bzip2/randtable.c',
        'third_party/bzip2/compress.c',
        'third_party/bzip2/decompress.c',
        'third_party/bzip2/bzlib.c',
        'third_party/bzip2/LICENSE',
      ] : []),
      ...(usesLzma ? [
        'third_party/xz/src/liblzma',
        'third_party/xz/src/common',
        'third_party/xz/COPYING.0BSD',
      ] : []),
      ...(usesBrotli ? [
        'third_party/brotli/c',
        'third_party/brotli/LICENSE',
      ] : []),
      ...(usesZstd ? [
        'third_party/zstd/lib',
        'third_party/zstd/LICENSE',
      ] : []),
      ...(usesLexborEncoding ? [
        'third_party/lexbor-encoding/source',
      ] : []),
      ...(usesMuslLibm ? [
        'third_party/musl-libm/include',
        'third_party/musl-libm/src',
      ] : []),
      ...(usesCctz ? [
        'third_party/cctz/include',
        'third_party/cctz/src',
        'third_party/iana-tzdata/ofsl_embedded_tzdata.h',
        'third_party/iana-tzdata/ofsl_embedded_tzdata.cpp',
      ] : []),
      ...(usesDatabase ? [
        'cpp/pal/filesystem',
        'third_party/sqlite3/sqlite3.c',
        'third_party/sqlite3/sqlite3.h',
        'third_party/sqlite3/wasm',
        'third_party/soci/CMakeLists.txt',
        'third_party/soci/include',
        'third_party/soci/src/core',
        'third_party/soci/src/backends/sqlite3',
        'scripts/wasm/build-module-wasm.mjs',
        'scripts/wasm/normalize-wasm-text.mjs',
      ] : []),
    ]),
    // Layer 0 包装脚本通过 hashExistingPaths 收集，兼容省略第三方 CMake 夹具文件的合成测试根。
    layer0Cmake: hashExistingPaths(root, [
      ...(usesLibunicode ? ['cmake/ofsl-libunicode.cmake'] : []),
      ...(usesLibregexp ? ['cmake/ofsl-libregexp.cmake'] : []),
      ...(usesZlib ? ['cmake/ofsl-zlib.cmake'] : []),
      ...(usesBzip2 ? ['cmake/ofsl-bzip2.cmake'] : []),
      ...(usesLzma ? ['cmake/ofsl-lzma.cmake'] : []),
      ...(usesBrotli ? ['cmake/ofsl-brotli.cmake'] : []),
      ...(usesZstd ? ['cmake/ofsl-zstd.cmake'] : []),
      ...(usesLexborEncoding ? ['cmake/ofsl-lexbor-encoding.cmake'] : []),
      ...(usesMuslLibm ? ['cmake/ofsl-musl-libm.cmake'] : []),
      ...(usesCctz ? ['cmake/ofsl-cctz.cmake'] : []),
    ]),
    cmake: hashRequiredFiles(root, [
      'CMakeLists.txt',
      'cmake/ofsl-module.cmake',
      'cmake/ofsl-network-native-targets.cmake',
      'cmake/ofsl-native-module.cmake',
      'cmake/ofsl-native-plan.cmake',
      ...(usesDatabase ? ['cmake/ofsl-soci.cmake', 'cmake/ofsl-sqlite.cmake'] : []),
      'cmake/ofsl-runtime-objects.cmake',
      'cmake/ofsl-policy-catalog.cmake',
      'cmake/wasm.cmake',
      'scripts/generator/lib/native-runtime-catalog.mjs',
    ]),
    buildPlan: hashRequiredFiles(root, [
      'ofsl/registry/modules.json',
      'ofsl/registry/sdk-targets.json',
    ]),
  };
}

function resolveGeneratedRoot(root, options) {
  if (options.generatedRoot !== undefined) return resolve(options.generatedRoot);
  if (existsSync(resolve(root, 'openfsn.package.json'))) {
    return resolveOfslOutputLayout({ sourceRoot: root, outputTarget: 'web' }).paths.generated;
  }
  return resolve(root, 'dist');
}

function hashRequiredFiles(root, paths) {
  return hashFiles(root, paths.map((path) => resolve(root, path)), { required: true });
}

function hashExistingPaths(root, paths) {
  const files = [];
  for (const path of paths) {
    const absolute = resolve(root, path);
    if (!existsSync(absolute)) continue;
    files.push(...collectFiles(absolute));
  }
  return hashFiles(root, files, { required: false });
}

function hashExistingTree(root, path) {
  const absolute = resolve(root, path);
  return hashFiles(root, existsSync(absolute) ? collectFiles(absolute) : [], { required: false });
}

function hashFiles(root, files, { required }) {
  const normalized = [...new Set(files.map((path) => resolve(path)))].sort(comparePaths);
  const records = normalized.map((path) => {
    if (!existsSync(path)) {
      if (required) throw new Error(`WASM receipt input 缺失：${toRepoPath(root, path)}`);
      return null;
    }
    return { path: toRepoPath(root, path), sha256: sha256File(path) };
  }).filter(Boolean);
  return {
    digest: digestJson(records),
    files: records,
  };
}

function collectFiles(path) {
  const stat = lstatSync(path);
  if (stat.isFile()) return [path];
  if (!stat.isDirectory()) return [];
  const entries = readdirSync(path, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name));
  const files = [];
  for (const entry of entries) {
    const child = resolve(path, entry.name);
    if (entry.isDirectory()) files.push(...collectFiles(child));
    else if (entry.isFile()) files.push(child);
  }
  return files;
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function digestJson(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function staleArtifactError(moduleName, reason) {
  return new Error(`WASM 产物陈旧：module=${moduleName} reason=${reason}；请运行 node scripts/wasm/build-module-wasm.mjs --module ${moduleName} 或对应 matrix --build`);
}

function assertModuleName(moduleName) {
  if (typeof moduleName !== 'string' || !/^[a-z][a-z0-9_]*$/u.test(moduleName)) {
    throw new Error(`非法 WASM module：${moduleName}`);
  }
}

function toRepoPath(root, path) {
  const value = relative(root, path);
  if (value === '' || value === '..' || value.startsWith(`..${sep}`)) {
    throw new Error(`WASM receipt 路径越出 repo：${path}`);
  }
  return value.split(sep).join('/');
}

function comparePaths(left, right) {
  return left.localeCompare(right, 'en');
}
