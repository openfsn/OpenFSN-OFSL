// SDK 三槽纯净性门禁（check-sdk-purity.mjs）正负例单元测试（RFC-0042 红线 14）。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import {
  discoverSdkPackageRoots,
  validateSdkPackagePurity,
} from '../../scripts/quality/check-sdk-purity.mjs';
import { repoRoot } from '../config/testSupport.mjs';

const tempBase = resolve(repoRoot, 'temp');

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function createCleanPackageFixture(rootDir) {
  writeText(join(rootDir, 'ts/Crypto.ts'), [
    'export { SHA256 } from "./owners/SHA256";',
    'export const wasmUrl = new URL("../wasm/crypto.wasm.js", import.meta.url);',
    'export const globalWasmUrl = new globalThis.URL("../wasm/crypto.wasm.js", import.meta.url);',
    '',
  ].join('\n'));
  writeText(join(rootDir, 'ts/owners/SHA256.ts'), [
    'export class SHA256 {',
    '  static async digest(data: Uint8Array): Promise<Uint8Array> {',
    '    return data;',
    '  }',
    '}',
    '',
  ].join('\n'));

  writeText(join(rootDir, 'js/Crypto.js'), [
    'export { SHA256 } from "./owners/SHA256.js";',
    'export const wasmUrl = new URL("../wasm/crypto.wasm.js", import.meta.url);',
    '',
  ].join('\n'));
  writeText(join(rootDir, 'js/owners/SHA256.js'), [
    'export class SHA256 {',
    '  static async digest(data) {',
    '    return data;',
    '  }',
    '}',
    '',
  ].join('\n'));
  writeText(join(rootDir, 'js/Assets.js'), 'export function resolveWasmAsset() { return null; }\n');

  writeText(join(rootDir, 'types/default/Crypto.d.ts'), 'export { SHA256 } from "./owners/SHA256.js";\n');
  writeText(join(rootDir, 'types/default/owners/SHA256.d.ts'), 'export declare class SHA256 { static digest(data: Uint8Array): Promise<Uint8Array>; }\n');
  writeText(join(rootDir, 'types/default/Assets.d.ts'), 'export declare function resolveWasmAsset(unit: string): unknown;\n');
  writeText(join(rootDir, 'types/default/Support.d.ts'), 'export interface SupportMarker { readonly ok: boolean; }\n');

  writeText(join(rootDir, 'types/web/Crypto.d.ts'), 'export { SHA256 } from "./owners/SHA256.js";\n');
  writeText(join(rootDir, 'types/web/owners/SHA256.d.ts'), 'export declare class SHA256 { static digest(data: Uint8Array): Promise<Uint8Array>; }\n');
  writeText(join(rootDir, 'types/web/Assets.d.ts'), 'export declare function resolveWasmAsset(unit: string): unknown;\n');
  writeText(join(rootDir, 'types/web/Support.d.ts'), 'export interface SupportMarker { readonly ok: boolean; }\n');

  writeText(join(rootDir, 'wasm/crypto.wasm.js'), 'export default function init() {}\n');

  writeText(join(rootDir, 'package.json'), `${JSON.stringify({
    name: '@openfsn/ofsl-crypto-purity-fixture',
    version: '2.11.0',
    type: 'module',
    exports: {
      '.': {
        'ofsl-web': { types: './types/web/Crypto.d.ts', default: './js/Crypto.js' },
        browser: { types: './types/web/Crypto.d.ts', default: './js/Crypto.js' },
        'openfsn-src': './ts/Crypto.ts',
        default: { types: './types/default/Crypto.d.ts', default: './js/Crypto.js' },
      },
      './assets': {
        'ofsl-web': { types: './types/web/Assets.d.ts', default: './js/Assets.js' },
        browser: { types: './types/web/Assets.d.ts', default: './js/Assets.js' },
        default: { types: './types/default/Assets.d.ts', default: './js/Assets.js' },
      },
    },
  }, null, 2)}\n`);
}

function makeCaseDir(context, prefix) {
  mkdirSync(tempBase, { recursive: true });
  const dir = mkdtempSync(join(tempBase, prefix));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('正例：纯净三槽 + .wasm.js URL 放行 + 四条件 exports 全部通过', (context) => {
  const pkgRoot = makeCaseDir(context, 'purity-pass-');
  createCleanPackageFixture(pkgRoot);

  const result = validateSdkPackagePurity(pkgRoot);
  assert.equal(result.valid, true, result.errors.join('\n'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.stats.tsFiles, 2);
  assert.equal(result.stats.jsFiles, 3);
  assert.equal(result.stats.defaultTypeFiles, 4);
  assert.equal(result.stats.webTypeFiles, 4);
});

test('负例：ts/ 相对导入带 .js 后缀、混入 .d.ts、导入 node:fs 或非 .wasm.js URL 均精准拦截', (context) => {
  const relJsRoot = makeCaseDir(context, 'purity-ts-reljs-');
  createCleanPackageFixture(relJsRoot);
  writeText(join(relJsRoot, 'ts/Crypto.ts'), 'export { SHA256 } from "./owners/SHA256.js";\n');
  const relJsRes = validateSdkPackagePurity(relJsRoot);
  assert.equal(relJsRes.valid, false);
  assert.ok(relJsRes.errors.some((e) => e.includes('禁止带 .js/.mjs/.cjs 后缀')), relJsRes.errors.join('\n'));

  const dtsInTsRoot = makeCaseDir(context, 'purity-ts-dts-');
  createCleanPackageFixture(dtsInTsRoot);
  writeText(join(dtsInTsRoot, 'ts/Crypto.d.ts'), 'export {};\n');
  const dtsRes = validateSdkPackagePurity(dtsInTsRoot);
  assert.equal(dtsRes.valid, false);
  assert.ok(dtsRes.errors.some((e) => e.includes('ts/ 槽位仅允许纯 .ts 源码文件')), dtsRes.errors.join('\n'));

  const nodeInTsRoot = makeCaseDir(context, 'purity-ts-node-');
  createCleanPackageFixture(nodeInTsRoot);
  writeText(join(nodeInTsRoot, 'ts/owners/SHA256.ts'), 'import { readFileSync } from "node:fs";\nexport class SHA256 { static x = readFileSync; }\n');
  const nodeRes = validateSdkPackagePurity(nodeInTsRoot);
  assert.equal(nodeRes.valid, false);
  assert.ok(nodeRes.errors.some((e) => e.includes('禁止导入 Node 内置模块 node:fs')), nodeRes.errors.join('\n'));

  const nonWasmUrlRoot = makeCaseDir(context, 'purity-ts-badurl-');
  createCleanPackageFixture(nonWasmUrlRoot);
  writeText(join(nonWasmUrlRoot, 'ts/Crypto.ts'), 'export { SHA256 } from "./owners/SHA256";\nexport const u = new URL("./helper.js", import.meta.url);\n');
  const urlRes = validateSdkPackagePurity(nonWasmUrlRoot);
  assert.equal(urlRes.valid, false);
  assert.ok(urlRes.errors.some((e) => e.includes('仅放行 *.wasm.js 资产 URL')), urlRes.errors.join('\n'));
});

test('负例：js/ 混入 .d.ts、包含 TS 类型语法、导入 node:fs 或非法相对导入均精准拦截', (context) => {
  const dtsInJsRoot = makeCaseDir(context, 'purity-js-dts-');
  createCleanPackageFixture(dtsInJsRoot);
  writeText(join(dtsInJsRoot, 'js/Crypto.d.ts'), 'export {};\n');
  const dtsRes = validateSdkPackagePurity(dtsInJsRoot);
  assert.equal(dtsRes.valid, false);
  assert.ok(dtsRes.errors.some((e) => e.includes('js/ 槽位仅允许纯 .js 文件')), dtsRes.errors.join('\n'));

  for (const [label, code] of [
    ['interface', 'export interface BadInterface { a: string; }\n'],
    ['type-alias', 'export type BadAlias = string;\n'],
    ['import-type', 'import type { SHA256 } from "./owners/SHA256.js";\nexport const ref = null;\n'],
    ['type-annotation', 'export function bad(x: number) { return x; }\n'],
  ]) {
    const tsSyntaxRoot = makeCaseDir(context, `purity-js-${label}-`);
    createCleanPackageFixture(tsSyntaxRoot);
    writeText(join(tsSyntaxRoot, 'js/Bad.js'), code);
    const res = validateSdkPackagePurity(tsSyntaxRoot);
    assert.equal(res.valid, false, `${label} 必须被 js/ AST 拦截`);
    assert.ok(
      res.errors.some((e) => e.includes('TypeScript 类型语法') || e.includes('非法 JS 或残留 TS 语法')),
      `${label}: ${res.errors.join('\n')}`,
    );
  }

  const nodeInJsRoot = makeCaseDir(context, 'purity-js-node-');
  createCleanPackageFixture(nodeInJsRoot);
  writeText(join(nodeInJsRoot, 'js/owners/SHA256.js'), 'import fs from "node:fs";\nexport class SHA256 { static fs = fs; }\n');
  const nodeRes = validateSdkPackagePurity(nodeInJsRoot);
  assert.equal(nodeRes.valid, false);
  assert.ok(nodeRes.errors.some((e) => e.includes('禁止导入 Node 内置模块 node:fs')), nodeRes.errors.join('\n'));

  const badRelJsRoot = makeCaseDir(context, 'purity-js-missing-');
  createCleanPackageFixture(badRelJsRoot);
  writeText(join(badRelJsRoot, 'js/Crypto.js'), 'export { Missing } from "./owners/Missing.js";\n');
  const missingRes = validateSdkPackagePurity(badRelJsRoot);
  assert.equal(missingRes.valid, false);
  assert.ok(missingRes.errors.some((e) => e.includes('相对导入目标不存在')), missingRes.errors.join('\n'));
});

test('负例：types/ 混入非 .d.ts 文件与四条件 exports 路径错配均被拦截', (context) => {
  const jsInTypesRoot = makeCaseDir(context, 'purity-types-js-');
  createCleanPackageFixture(jsInTypesRoot);
  writeText(join(jsInTypesRoot, 'types/web/Bad.js'), 'export const x = 1;\n');
  const jsTypesRes = validateSdkPackagePurity(jsInTypesRoot);
  assert.equal(jsTypesRes.valid, false);
  assert.ok(jsTypesRes.errors.some((e) => e.includes('仅允许 .d.ts 声明文件')), jsTypesRes.errors.join('\n'));

  const badExportsRoot = makeCaseDir(context, 'purity-exports-');
  createCleanPackageFixture(badExportsRoot);
  const pkgPath = join(badExportsRoot, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  pkg.exports['.']['ofsl-web'].types = './types/default/Crypto.d.ts';
  delete pkg.exports['.']['openfsn-src'];
  writeText(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  const expRes = validateSdkPackagePurity(badExportsRoot);
  assert.equal(expRes.valid, false);
  assert.ok(expRes.errors.some((e) => e.includes('ofsl-web') && e.includes('types/web/')), expRes.errors.join('\n'));
  assert.ok(expRes.errors.some((e) => e.includes('openfsn-src')), expRes.errors.join('\n'));
});

test('静态约束：check-sdk-purity.mjs 仅使用允许列表内的静态导入，且默认扫描跳过 2.10.1 固定槽', (context) => {
  const purityScriptPath = resolve(repoRoot, 'scripts/quality/check-sdk-purity.mjs');
  const purityScript = readFileSync(purityScriptPath, 'utf8');
  const sourceFile = ts.createSourceFile(purityScriptPath, purityScript, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const allowedImports = new Set([
    'node:fs',
    'node:path',
    'node:url',
    '@openfsn/ofsl-delivery-kit',
    '../lib/ofsl-contract-utils.mjs',
  ]);
  const foundImports = [];
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        foundImports.push(node.moduleSpecifier.text);
      }
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      assert.fail('check-sdk-purity.mjs 不得包含动态 import() 调用');
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  assert.ok(foundImports.length > 0);
  for (const specifier of foundImports) {
    assert.equal(allowedImports.has(specifier), true, `存在未列入白名单的模块导入：${specifier}`);
  }

  const fakeRepo = makeCaseDir(context, 'purity-discovery-');
  const realPkgConfig = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  const targetVersion = realPkgConfig.version;
  writeText(join(fakeRepo, 'openfsn.package.json'), `${JSON.stringify(realPkgConfig, null, 2)}\n`);
  // 2.10.1 历史固定槽即使不纯净也不得被默认扫描触碰
  writeText(join(fakeRepo, 'dist/web/2.10.1/openfsn_modules/@openfsn/ofsl-crypto/package.json'), '{}');
  writeText(join(fakeRepo, 'dist/web/2.10.1/openfsn_modules/@openfsn/ofsl-crypto/js/Legacy.ts'), 'export interface Legacy {}\n');

  // 当前开发槽应被发现
  const currentPkg = join(fakeRepo, `dist/web/dev-${targetVersion}/openfsn_modules/@openfsn/ofsl-crypto`);
  createCleanPackageFixture(currentPkg);

  const discovered = discoverSdkPackageRoots({ sourceRoot: fakeRepo });
  assert.equal(discovered.length, 1);
  assert.ok(discovered[0].includes(`dev-${targetVersion}`));
  assert.equal(discovered.some((p) => p.includes('2.10.1')), false);
});
