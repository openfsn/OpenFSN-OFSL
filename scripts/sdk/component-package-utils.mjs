// 组件包只在调用方提供的独占槽内写入；路径和摘要共用同一实现。
import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { resolveCmakeTools } from '../cmake/resolve-cmake-tools.mjs';
import { resolveModuleBinaryUnit } from '../generator/load-sdk-targets.mjs';
import { findOfslPackage } from '../lib/ofsl-package-plan-loader.mjs';
import { readNpmPackageMetadata } from '../release/lib/npm-package-metadata.mjs';
import { runReleaseProcess } from '../release/lib/release-utils.mjs';
import { FILESYSTEM_BINARY_UNIT, FILESYSTEM_OPFS_WASM_BINARY_UNIT } from './sdk-packages.mjs';

export const slash = (path) => path.split(sep).join('/');

export function slotPath(root, path) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || /^[A-Za-z]:/u.test(path)
      || path.replaceAll('\\', '/').split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`组件包路径非法：${String(path)}`);
  }
  const target = resolve(root, ...path.replaceAll('\\', '/').split('/'));
  assertOwnedPath({ baseRoot: root, target, label: '组件包文件' });
  return target;
}

export function copyComponentFile(source, root, path) {
  const stat = lstatSync(source);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`组件输入必须是普通文件：${source}`);
  const target = slotPath(root, path);
  mkdirSync(dirname(target), { recursive: true });
  if (existsSync(target)) {
    if (!lstatSync(target).isFile() || !readFileSync(source).equals(readFileSync(target))) {
      throw new Error(`组件资产路径冲突：${path}`);
    }
    return;
  }
  copyFileSync(source, target, constants.COPYFILE_EXCL);
}

export function writeComponentFile(root, path, bytes) {
  const target = slotPath(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes, { flag: 'wx' });
}

export function walkComponentFiles(root, excluded = new Set()) {
  const visit = (directory, prefix = '') => readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).flatMap((entry) => {
      if (!prefix && excluded.has(entry.name)) return [];
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error(`组件树不允许链接：${path}`);
      if (entry.isDirectory()) return visit(resolve(directory, entry.name), path);
      if (!entry.isFile()) throw new Error(`组件树必须由普通文件组成：${path}`);
      return [path];
    });
  return visit(root);
}

export function identityOf(path) {
  const content = readFileSync(path);
  return { bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') };
}

export function exactDependencies(plan, identity, { web = false } = {}) {
  const result = {};
  for (const [id, edge] of Object.entries(identity.dependencies)) {
    if (web && !edge.kinds.some((kind) => kind === 'sdk' || kind === 'runtime')) continue;
    if (!web && !edge.kinds.some((kind) => kind === 'static' || kind === 'dynamic' || kind === 'header')) continue;
    const dependency = findOfslPackage(plan, id);
    if (dependency.publish && dependency.name !== identity.name) result[dependency.name] = edge.version;
  }
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

export function componentFiles(root) {
  return walkComponentFiles(root).filter((path) => path !== 'openfsn.package.json')
    .map((path) => ({ path, ...identityOf(resolve(root, ...path.split('/'))) }));
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function writeJson(root, path, value) {
  writeComponentFile(root, path, `${JSON.stringify(value, null, 2)}\n`);
}

const DETERMINISTIC_ZIP_DOS_TIME = 0;
const DETERMINISTIC_ZIP_DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

function collectSortedPackageFiles(packageRoot) {
  const entries = [];
  const visit = (directory) => {
    for (const name of readdirSync(directory).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const fullPath = resolve(directory, name);
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) throw new Error(`Native ZIP 拒绝符号链接：${fullPath}`);
      if (stat.isDirectory()) visit(fullPath);
      else if (stat.isFile()) entries.push(slash(relative(packageRoot, fullPath)));
      else throw new Error(`Native ZIP 拒绝特殊文件：${fullPath}`);
    }
  };
  visit(packageRoot);
  return entries.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

// 使用固定 DOS 时间戳与排序文件列表生成确定性 ZIP，避免 cmake -E tar 写入 NTFS ctime 导致跨 profile 合并冲突。
function buildDeterministicZip(packageRoot) {
  const paths = collectSortedPackageFiles(packageRoot);
  if (paths.length > 0xffff) throw new Error('Native ZIP 文件数超过标准 ZIP 上限');
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const relPath of paths) {
    const data = readFileSync(resolve(packageRoot, ...relPath.split('/')));
    if (data.length > 0xffffffff) throw new Error(`Native ZIP 单文件超过 4 GiB 上限：${relPath}`);
    const nameBuf = Buffer.from(relPath, 'utf8');
    const compressed = deflateRawSync(data, { level: 6 });
    const useDeflate = compressed.length < data.length;
    const payload = useDeflate ? compressed : data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(data) >>> 0;
    const isShared = /\.(?:dll|so(?:\.\d+)*|dylib)$/u.test(relPath);
    const mode = isShared ? 0o100755 : 0o100644;
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(DETERMINISTIC_ZIP_DOS_TIME, 10);
    localHeader.writeUInt16LE(DETERMINISTIC_ZIP_DOS_DATE, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(DETERMINISTIC_ZIP_DOS_TIME, 12);
    centralHeader.writeUInt16LE(DETERMINISTIC_ZIP_DOS_DATE, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((mode << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + payload.length;
    if (offset > 0xffffffff) throw new Error('Native ZIP 总偏移超过 4 GiB 上限');
  }
  const centralBuffer = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(paths.length, 8);
  endRecord.writeUInt16LE(paths.length, 10);
  endRecord.writeUInt32LE(centralBuffer.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuffer, endRecord]);
}

export function createNativeArchive(packageRoot, archive) {
  if (existsSync(archive)) throw new Error(`拒绝覆盖 Native ZIP：${archive}`);
  const { cmake } = resolveCmakeTools({ absolutePaths: true, allowRelativeOverrides: true });
  writeFileSync(archive, buildDeterministicZip(packageRoot), { flag: 'wx' });
  return cmake;
}

export function verifyNpmArchive(archive, packageRoot, manifest) {
  const inspected = readNpmPackageMetadata(archive);
  assertExactFiles(inspected.files, manifest);
  for (const path of ['package.json', 'openfsn.package.json']) {
    if (!inspected.readFile(path).equals(readFileSync(resolve(packageRoot, path)))) {
      throw new Error(`npm 归档元数据与组件原字节不一致：${path}`);
    }
  }
}

export function verifyNativeArchive(archive, cmake, manifest) {
  const list = (flag) => {
    const result = runReleaseProcess(cmake, ['-E', 'tar', flag, archive],
      { cwd: dirname(archive), timeout: 30_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
    if (result.error || result.status !== 0) throw new Error(`Native ZIP 清单读取失败：${result.error?.message ?? result.stderr ?? result.status}`);
    return result.stdout.replace(/\r?\n$/u, '').split(/\r?\n/u);
  };
  const names = list('tf');
  const descriptions = list('tvf');
  if (names.length !== descriptions.length) throw new Error('Native ZIP 目录记录不一致');
  const seen = new Set();
  const files = [];
  for (const [index, raw] of names.entries()) {
    const type = descriptions[index][0];
    if (!['-', 'd'].includes(type)) throw new Error(`Native ZIP 拒绝链接或特殊文件：${raw}`);
    const path = raw.replace(/^\.\//u, '').replace(/\/$/u, '');
    if (!path && type === 'd') continue;
    if (!path || /[\\\u0000-\u001f<>:"|?*]/u.test(path)
        || path.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error(`Native ZIP 路径非法：${raw}`);
    const key = path.toLowerCase();
    if (seen.has(key)) throw new Error(`Native ZIP 路径重复：${raw}`);
    seen.add(key);
    if (type === '-') files.push(path);
  }
  assertExactFiles(files, manifest);
}

function assertExactFiles(files, manifest) {
  const expected = [...manifest.files.map((item) => item.path), 'openfsn.package.json'].sort();
  const actual = [...files].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('组件归档文件集合与清单不一致');
}

// 仅为 regexp 组件包附带 third_party/libregexp/LICENSE（MIT）与 libunicode-table.h 头部（Unicode License V3）完整声明，不改变其他模块行为。
export function writeRegexpThirdPartyNotices(sourceRoot, packageRoot) {
  const mitLicensePath = resolve(sourceRoot, 'third_party/libregexp/LICENSE');
  const unicodeTablePath = resolve(sourceRoot, 'third_party/libregexp/libunicode-table.h');
  if (!existsSync(mitLicensePath) || !existsSync(unicodeTablePath)) {
    throw new Error('regexp 组件缺少 third_party/libregexp/LICENSE 或 libunicode-table.h 许可声明源');
  }
  const mitLicenseText = readFileSync(mitLicensePath, 'utf8').replace(/\r\n/gu, '\n').trimEnd();
  const tableHeaderText = readFileSync(unicodeTablePath, 'utf8').replace(/\r\n/gu, '\n');
  const unicodeMatch = tableHeaderText.match(/\/\*\s*\n(UNICODE LICENSE V3[\s\S]*?)\n\*\//u);
  if (!unicodeMatch) {
    throw new Error('third_party/libregexp/libunicode-table.h 缺少 UNICODE LICENSE V3 头部声明');
  }
  const unicodeLicenseText = unicodeMatch[1].trimEnd();
  const baseNoticesPath = resolve(sourceRoot, 'THIRD_PARTY_NOTICES');
  const sections = [];
  if (existsSync(baseNoticesPath)) {
    sections.push(readFileSync(baseNoticesPath, 'utf8').replace(/\r\n/gu, '\n').trimEnd());
  }
  sections.push(
    '---',
    '## regexp Engine Notices (`third_party/libregexp` — QuickJS-ng v0.18.0)',
    '### MIT License (`third_party/libregexp/LICENSE`)',
    mitLicenseText,
    '### Unicode License V3 (`third_party/libregexp/libunicode-table.h`)',
    unicodeLicenseText,
  );
  writeComponentFile(packageRoot, 'THIRD_PARTY_NOTICES', `${sections.join('\n\n')}\n`);
}

// 为 compression 组件包写入完整 5 个压缩依赖库许可声明（zlib、bzip2、liblzma 0BSD、Brotli MIT、Zstd BSD-3-Clause）。
export function writeCompressionThirdPartyNotices(sourceRoot, packageRoot) {
  const specs = [
    {
      heading: '## compression Engine Notices: zlib 1.3.1 (`Zlib`)',
      file: 'third_party/zlib/LICENSE',
      title: '### zlib License (`third_party/zlib/LICENSE`)',
    },
    {
      heading: '## compression Engine Notices: bzip2 1.0.8 (`bzip2-1.0.6`)',
      file: 'third_party/bzip2/LICENSE',
      title: '### bzip2 License (`third_party/bzip2/LICENSE`)',
    },
    {
      heading: '## compression Engine Notices: XZ Utils liblzma subset 5.6.3 (`0BSD`)',
      file: 'third_party/xz/COPYING.0BSD',
      title: '### BSD Zero Clause License (`third_party/xz/COPYING.0BSD`)',
    },
    {
      heading: '## compression Engine Notices: Brotli v1.2.1 (`MIT`)',
      file: 'third_party/brotli/LICENSE',
      title: '### MIT License (`third_party/brotli/LICENSE`)',
    },
    {
      heading: '## compression Engine Notices: Zstandard v1.5.7 (`BSD-3-Clause`)',
      file: 'third_party/zstd/LICENSE',
      title: '### BSD-3-Clause License (`third_party/zstd/LICENSE`)',
    },
  ];
  const baseNoticesPath = resolve(sourceRoot, 'THIRD_PARTY_NOTICES');
  const sections = [];
  if (existsSync(baseNoticesPath)) {
    sections.push(readFileSync(baseNoticesPath, 'utf8').replace(/\r\n/gu, '\n').trimEnd());
  }
  for (const spec of specs) {
    const absPath = resolve(sourceRoot, spec.file);
    if (!existsSync(absPath)) {
      throw new Error(`compression 组件缺少第三方许可声明源：${spec.file}`);
    }
    const text = readFileSync(absPath, 'utf8').replace(/\r\n/gu, '\n').trimEnd();
    sections.push('---', spec.heading, spec.title, text);
  }
  writeComponentFile(packageRoot, 'THIRD_PARTY_NOTICES', `${sections.join('\n\n')}\n`);
}

// 为包含 ofsl_filesystem 的 Web 组件包附带独立 Browser OPFS WASM 变体（双产物交付）：
// 1. 保持默认 wasm/ofsl_filesystem.{wasm,wasm.js} 100% 非 pthread 零污染；
// 2. 拷贝并验证独立 wasm/ofsl_filesystem_opfs.{wasm,wasm.js}，重写 pthread Worker 自身脚本 URL 为 .wasm.js；
// 3. 同步导出 ./wasm/opfs、更新 js/Assets.js 与 types/{default,web}/Assets.d.ts，并在 sdks.wasm.variants 登记。
export function attachBrowserOpfsWasmVariant({ layout, registry, packageRoot, projected, identity, units }) {
  const dirs = Object.fromEntries(Object.entries(layout.config.directories.modules.web)
    .map(([key, path]) => [key, path.replaceAll('\\', '/')]));
  const typesDir = dirs.types ?? 'types';
  const defaultTypesDir = `${typesDir}/default`;
  const webTypesDir = `${typesDir}/web`;
  const wasmSourceDir = resolve(layout.paths.generated, 'wasm', FILESYSTEM_BINARY_UNIT);
  const opfsSourceWasm = resolve(wasmSourceDir, `${FILESYSTEM_OPFS_WASM_BINARY_UNIT}.wasm`);
  const opfsSourceJs = resolve(wasmSourceDir, `${FILESYSTEM_OPFS_WASM_BINARY_UNIT}.js`);
  if (!existsSync(opfsSourceWasm) || !existsSync(opfsSourceJs)) {
    throw new Error(`缺少独立 Browser OPFS WASM 变体产物：${wasmSourceDir}`);
  }

  const defaultLoaderPath = slotPath(packageRoot, `${dirs.wasm}/${FILESYSTEM_BINARY_UNIT}.wasm.js`);
  const defaultLoaderSource = readFileSync(defaultLoaderPath, 'utf8');
  if (/var __wasmfs_opfs_init_root_directory|\bPThread\b/u.test(defaultLoaderSource)) {
    throw new Error('默认 ofsl_filesystem.wasm.js 不得包含 pthread 或 WasmFS OPFS 后端');
  }

  const opfsWasmBytes = readFileSync(opfsSourceWasm);
  if (!WebAssembly.validate(opfsWasmBytes)) {
    throw new Error(`Browser OPFS WASM 二进制校验失败：${opfsSourceWasm}`);
  }
  const opfsJsRaw = readFileSync(opfsSourceJs, 'utf8');
  for (const [pattern, label] of [
    [/ofsl_probe_browser_opfs_worker_env/u, 'OPFS Worker 安全探测桩'],
    [/_wasmfs_opfs_init_root_directory/u, 'WasmFS OPFS 根初始化入口'],
    [/\bPThread\b/u, 'Emscripten PThread 运行时'],
  ]) {
    if (!pattern.test(opfsJsRaw)) {
      throw new Error(`Browser OPFS WASM glue 缺少必需符号（${label}）：${opfsSourceJs}`);
    }
  }

  // Emscripten -pthread 生成的 Worker 路径默认指向输出文件名 .js；包内落地为 .wasm.js，必须同步重定向避免 404。
  const workerUrlPattern = /new URL\(\s*(['"])ofsl_filesystem_opfs\.js\1\s*,\s*import\.meta\.url\s*\)/gu;
  let workerUrlRewrites = 0;
  const relocatedOpfsJs = opfsJsRaw.replace(workerUrlPattern, (_match, quote) => {
    workerUrlRewrites += 1;
    return `new URL(${quote}${FILESYSTEM_OPFS_WASM_BINARY_UNIT}.wasm.js${quote}, import.meta.url)`;
  });
  if (workerUrlRewrites === 0) {
    throw new Error(`Browser OPFS WASM glue 未找到可重定向的 pthread Worker URL：${opfsSourceJs}`);
  }

  const opfsBinaryRel = `${dirs.wasm}/${FILESYSTEM_OPFS_WASM_BINARY_UNIT}.wasm`;
  const opfsLoaderRel = `${dirs.wasm}/${FILESYSTEM_OPFS_WASM_BINARY_UNIT}.wasm.js`;
  copyComponentFile(opfsSourceWasm, packageRoot, opfsBinaryRel);
  writeComponentFile(packageRoot, opfsLoaderRel, relocatedOpfsJs);

  const packageJsonPath = slotPath(packageRoot, 'package.json');
  const metadata = readJson(packageJsonPath);
  metadata.exports = {
    ...(metadata.exports ?? {}),
    './wasm/opfs': `./${opfsLoaderRel}`,
  };
  writeFileSync(packageJsonPath, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');

  const opfsUnits = units.filter((unit) => resolveModuleBinaryUnit(unit, { registry }) === FILESYSTEM_BINARY_UNIT);
  const opfsWasmSha256 = createHash('sha256').update(opfsWasmBytes).digest('hex');
  updateFilesystemPackageAssetsForOpfs({
    packageRoot,
    dirs,
    defaultTypesDir,
    webTypesDir,
    identity,
    opfsUnits,
    opfsBinaryRel,
    opfsLoaderRel,
    opfsWasmBytes: opfsWasmBytes.byteLength,
    opfsWasmSha256,
  });

  if (projected?.sdks?.wasm) {
    projected.sdks.wasm.variants = {
      ...(projected.sdks.wasm.variants ?? {}),
      opfs: {
        binary: opfsBinaryRel,
        loader: opfsLoaderRel,
        binaryUnit: FILESYSTEM_OPFS_WASM_BINARY_UNIT,
        units: opfsUnits,
      },
    };
  }
}

function updateFilesystemPackageAssetsForOpfs({
  packageRoot,
  dirs,
  defaultTypesDir,
  webTypesDir,
  identity,
  opfsUnits,
  opfsBinaryRel,
  opfsLoaderRel,
  opfsWasmBytes,
  opfsWasmSha256,
}) {
  const assetsJsPath = slotPath(packageRoot, `${dirs.js}/Assets.js`);
  const existingSource = readFileSync(assetsJsPath, 'utf8');
  const match = existingSource.match(/^const assets = (\{[\s\S]*?\n\});\nexport function resolveWasmAsset/mu);
  if (!match) {
    throw new Error(`无法解析现有 Assets.js 资产映射表：${assetsJsPath}`);
  }
  const assets = JSON.parse(match[1]);
  const primaryUnit = opfsUnits[0];
  const primaryDefaultIdentity = assets[primaryUnit]?.assetIdentity ?? null;
  const opfsModuleRelFromJs = `../${opfsLoaderRel}`;
  const opfsWasmRelFromJs = `../${opfsBinaryRel}`;
  const opfsAssetEntry = {
    moduleUrl: opfsModuleRelFromJs,
    wasmUrl: opfsWasmRelFromJs,
    baseModuleUrl: opfsLoaderRel,
    baseWasmUrl: opfsBinaryRel,
    ...(primaryDefaultIdentity ? {
      assetIdentity: {
        unit: primaryUnit,
        packageName: identity.name,
        packageVersion: identity.version,
        inputDigest: primaryDefaultIdentity.inputDigest,
        wasmSha256: opfsWasmSha256,
        wasmBytes: opfsWasmBytes,
        expectedCAbi: primaryDefaultIdentity.expectedCAbi,
        binaryUnit: FILESYSTEM_OPFS_WASM_BINARY_UNIT,
      },
    } : {}),
  };

  const nextSource = [
    '// 由 OFSL 正式包 binding 生成；路径始终相对本包，默认保持非 pthread，显式 variant="opfs" 返回独立 OPFS 变体。',
    `const assets = ${JSON.stringify(assets, null, 2)};`,
    `const opfsAsset = ${JSON.stringify(opfsAssetEntry, null, 2)};`,
    `const opfsUnits = new Set(${JSON.stringify(opfsUnits)});`,
    'function resolveAssetBaseUrl(assetBaseURL) {',
    '  if (assetBaseURL === undefined) return import.meta.url;',
    '  try {',
    '    const explicit = new URL(assetBaseURL);',
    '    if (!["file:", "http:", "https:"].includes(explicit.protocol) || !explicit.pathname.endsWith("/") || explicit.search || explicit.hash) throw new TypeError();',
    '    return explicit;',
    '  } catch {',
    '    throw Object.assign(new TypeError("OFSL assetBaseURL 必须是以 / 结尾且不含 query/hash 的绝对 URL"), { code: "OFSL_ASSET_BASE_URL_INVALID" });',
    '  }',
    '}',
    'export function resolveOpfsWasmAsset({ assetBaseURL } = {}) {',
    '  const base = resolveAssetBaseUrl(assetBaseURL);',
    '  const explicitBase = assetBaseURL !== undefined;',
    '  return {',
    '    moduleUrl: new URL(explicitBase ? opfsAsset.baseModuleUrl : opfsAsset.moduleUrl, base),',
    '    wasmUrl: new URL(explicitBase ? opfsAsset.baseWasmUrl : opfsAsset.wasmUrl, base),',
    '    ...(opfsAsset.assetIdentity ? { assetIdentity: Object.freeze({ ...opfsAsset.assetIdentity }) } : {}),',
    '  };',
    '}',
    'export function resolveWasmAsset(unit, { assetBaseURL, variant = "default" } = {}) {',
    '  if (typeof unit !== "string" || !Object.hasOwn(assets, unit)) {',
    '    throw Object.assign(new TypeError(`OFSL WASM 包不包含契约单元：${String(unit)}`), { code: "OFSL_ASSET_UNKNOWN_UNIT" });',
    '  }',
    '  if (variant !== "default" && variant !== "opfs") {',
    '    throw Object.assign(new TypeError(`OFSL WASM 变体不受支持：${String(variant)}`), { code: "OFSL_ASSET_UNKNOWN_VARIANT" });',
    '  }',
    '  if (variant === "opfs") {',
    '    if (!opfsUnits.has(unit)) {',
    '      throw Object.assign(new TypeError(`OFSL 契约单元不包含 OPFS 变体：${String(unit)}`), { code: "OFSL_ASSET_UNKNOWN_VARIANT" });',
    '    }',
    '    const resolved = resolveOpfsWasmAsset({ assetBaseURL });',
    '    return {',
    '      moduleUrl: resolved.moduleUrl,',
    '      wasmUrl: resolved.wasmUrl,',
    '      ...(resolved.assetIdentity ? { assetIdentity: Object.freeze({ ...resolved.assetIdentity, unit }) } : {}),',
    '    };',
    '  }',
    '  const base = resolveAssetBaseUrl(assetBaseURL);',
    '  const explicitBase = assetBaseURL !== undefined;',
    '  return { moduleUrl: new URL(explicitBase ? (assets[unit].baseModuleUrl ?? assets[unit].moduleUrl) : assets[unit].moduleUrl, base),',
    '    wasmUrl: new URL(explicitBase ? (assets[unit].baseWasmUrl ?? assets[unit].wasmUrl) : assets[unit].wasmUrl, base),',
    '    ...(assets[unit].assetIdentity ? { assetIdentity: Object.freeze({ ...assets[unit].assetIdentity }) } : {}) };',
    '}',
    '',
  ].join('\n');
  writeFileSync(assetsJsPath, nextSource, 'utf8');

  const nextDeclaration = [
    'export interface OfslWasmAssetIdentity { readonly unit: string; readonly packageName: string; readonly packageVersion: string; readonly inputDigest: string; readonly wasmSha256: string; readonly wasmBytes: number; readonly expectedCAbi: string; readonly binaryUnit?: string; }',
    "export type OfslWasmAssetVariant = 'default' | 'opfs';",
    'export interface WasmAssetOptions { assetBaseURL?: string | URL; variant?: OfslWasmAssetVariant; }',
    'export interface WasmAssetLocation { readonly moduleUrl: URL; readonly wasmUrl: URL; readonly assetIdentity: OfslWasmAssetIdentity; }',
    'export declare function resolveWasmAsset(unit: string, options?: WasmAssetOptions): WasmAssetLocation;',
    'export declare function resolveOpfsWasmAsset(options?: { assetBaseURL?: string | URL }): WasmAssetLocation;',
    '',
  ].join('\n');
  writeFileSync(slotPath(packageRoot, `${defaultTypesDir}/Assets.d.ts`), nextDeclaration, 'utf8');
  writeFileSync(slotPath(packageRoot, `${webTypesDir}/Assets.d.ts`), nextDeclaration, 'utf8');
}
