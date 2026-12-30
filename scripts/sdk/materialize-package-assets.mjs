// WASM 资源定位由已验证的包 binding 投影，不引入第二模块清单或 loader。
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { createHash } from 'node:crypto';
import { normalizeRelativeConfigPath } from '@openfsn/package-config/internal';
import { findOfslPackage } from '../lib/ofsl-package-plan-loader.mjs';
import { projectWasmAssetIdentity } from '../wasm/wasm-artifact-freshness.mjs';

export function writePackageWasmAssetResolver({ packageRoot, bindings, wasmAssetSource, assetPaths } = {}) {
  const metadata = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'));
  let plannedPackage;
  if (wasmAssetSource !== undefined) {
    const { sourceRoot, generatedRoot, packagePlan } = wasmAssetSource ?? {};
    if (typeof sourceRoot !== 'string' || typeof generatedRoot !== 'string' || packagePlan?.valid !== true) {
      throw new TypeError('WASM 正式包资产必须提供 receipt 与包计划真实来源');
    }
    plannedPackage = findOfslPackage(packagePlan, metadata.name);
    if (plannedPackage.version !== metadata.version) throw new Error('WASM 包计划与实际 package.json 版本不一致');
  }
  const wasmBindings = bindings.filter((binding) => binding.format === 'wasm');
  const prefix = wasmBindings.length > 0 && wasmBindings.every((binding) => binding.entry?.startsWith('dist/')) ? 'dist/' : '';
  const javascript = assetPaths?.js ?? `${prefix}Assets.js`;
  const hasDeclarations = assetPaths?.declarations !== null;
  const declarationPath = hasDeclarations ? (assetPaths?.declarations ?? `${prefix}Assets.d.ts`) : null;
  const webDeclarationPath = hasDeclarations && typeof assetPaths?.webDeclarations === 'string' && assetPaths.webDeclarations.length > 0
    ? assetPaths.webDeclarations
    : null;
  for (const path of [javascript, declarationPath, webDeclarationPath].filter(Boolean)) {
    if (typeof path !== 'string' || normalizeRelativeConfigPath(path) === null || posix.normalize(path) !== path || path.startsWith('/')
        || path.split('/').some((part) => !part || part === '.' || part === '..') || /[\\:\r\n]/u.test(path)) {
      throw new TypeError('WASM resolver 路径必须位于包内');
    }
  }
  const fromResolver = (path) => posix.relative(posix.dirname(javascript), path);
  const assets = Object.fromEntries(wasmBindings.map((binding) => {
    const entry = binding.entry;
    const unit = binding.moduleName ?? (binding.modules?.length === 1 ? binding.modules[0] : null);
    if (!/^[a-z][a-z0-9_]*$/u.test(unit ?? '') || typeof entry !== 'string'
        || !entry.endsWith('.wasm') || posix.normalize(entry) !== entry || entry.startsWith('../')
        || entry.startsWith('/') || /[\\:\r\n]/u.test(entry)) throw new TypeError('WASM binding 必须引用本包安全资产');
    const moduleEntry = `${entry}.js`;
    for (const path of [entry, moduleEntry]) {
      assertOwnedPath({ baseRoot: packageRoot, target: resolve(packageRoot, path), label: 'WASM 包资产' });
      if (!lstatSync(resolve(packageRoot, path)).isFile()) throw new Error(`OFSL WASM 包资产缺失：${path}`);
    }
    let assetIdentity;
    if (plannedPackage) {
      if (!plannedPackage.units?.includes(unit)) throw new Error(`WASM 包计划不包含单元：${unit}`);
      assetIdentity = projectWasmAssetIdentity(unit, wasmAssetSource.sourceRoot, {
        generatedRoot: wasmAssetSource.generatedRoot, packageIdentity: plannedPackage,
      });
      const bytes = readFileSync(resolve(packageRoot, entry));
      if (bytes.byteLength !== assetIdentity.wasmBytes
          || createHash('sha256').update(bytes).digest('hex') !== assetIdentity.wasmSha256) {
        throw new Error(`WASM 包复制字节与原 receipt 不一致：${unit}`);
      }
    }
    return [unit, { moduleUrl: fromResolver(moduleEntry), wasmUrl: fromResolver(entry),
      ...(assetPaths ? { baseModuleUrl: moduleEntry, baseWasmUrl: entry } : {}),
      ...(assetIdentity ? { assetIdentity } : {}) }];
  }));
  if (Object.keys(assets).length === 0) return;
  const source = [
    '// 由 OFSL 正式包 binding 生成；路径始终相对本包。',
    `const assets = ${JSON.stringify(assets, null, 2)};`,
    'export function resolveWasmAsset(unit, { assetBaseURL } = {}) {',
    '  if (typeof unit !== "string" || !Object.hasOwn(assets, unit)) {',
    '    throw Object.assign(new TypeError(`OFSL WASM 包不包含契约单元：${String(unit)}`), { code: "OFSL_ASSET_UNKNOWN_UNIT" });',
    '  }',
    '  let base = import.meta.url;',
    '  if (assetBaseURL !== undefined) {',
    '    try {',
    '      const explicit = new URL(assetBaseURL);',
    '      if (!["file:", "http:", "https:"].includes(explicit.protocol) || !explicit.pathname.endsWith("/") || explicit.search || explicit.hash) throw new TypeError();',
    '      base = explicit;',
    '    } catch {',
    '      throw Object.assign(new TypeError("OFSL assetBaseURL 必须是以 / 结尾且不含 query/hash 的绝对 URL"), { code: "OFSL_ASSET_BASE_URL_INVALID" });',
    '    }',
    '  }',
    '  const explicitBase = assetBaseURL !== undefined;',
    '  return { moduleUrl: new URL(explicitBase ? (assets[unit].baseModuleUrl ?? assets[unit].moduleUrl) : assets[unit].moduleUrl, base),',
    '    wasmUrl: new URL(explicitBase ? (assets[unit].baseWasmUrl ?? assets[unit].wasmUrl) : assets[unit].wasmUrl, base),',
    '    ...(assets[unit].assetIdentity ? { assetIdentity: Object.freeze({ ...assets[unit].assetIdentity }) } : {}) };',
    '}', '',
  ].join('\n');
  const declaration = [
    'export interface OfslWasmAssetIdentity { readonly unit: string; readonly packageName: string; readonly packageVersion: string; readonly inputDigest: string; readonly wasmSha256: string; readonly wasmBytes: number; readonly expectedCAbi: string; readonly binaryUnit?: string; }',
    'export interface WasmAssetOptions { assetBaseURL?: string | URL; }',
    `export interface WasmAssetLocation { readonly moduleUrl: URL; readonly wasmUrl: URL; readonly assetIdentity${plannedPackage ? '' : '?'}: OfslWasmAssetIdentity; }`,
    'export declare function resolveWasmAsset(unit: string, options?: WasmAssetOptions): WasmAssetLocation;', '',
  ].join('\n');
  const outputs = [[javascript, source]];
  if (declarationPath) outputs.push([declarationPath, declaration]);
  if (webDeclarationPath && webDeclarationPath !== declarationPath) outputs.push([webDeclarationPath, declaration]);
  for (const [path, text] of outputs) writeOwnedText(packageRoot, path, text);
  metadata.exports['./assets'] = webDeclarationPath
    ? {
        'ofsl-web': { types: `./${webDeclarationPath}`, default: `./${javascript}` },
        browser: { types: `./${webDeclarationPath}`, default: `./${javascript}` },
        default: { types: `./${declarationPath}`, default: `./${javascript}` },
      }
    : declarationPath
      ? { types: `./${declarationPath}`, default: `./${javascript}` }
      : { default: `./${javascript}` };
  metadata.files = [...new Set([...(metadata.files ?? []), ...outputs.map(([path]) => path)])];
  writeOwnedText(packageRoot, 'package.json', `${JSON.stringify(metadata, null, 2)}\n`);
}

function writeOwnedText(root, path, text) {
  const target = resolve(root, path);
  assertOwnedPath({ baseRoot: root, target, label: 'WASM resolver 产物' });
  try { if (readFileSync(target, 'utf8') === text) return; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text, 'utf8');
}
