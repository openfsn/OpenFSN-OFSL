import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  bindings,
  createPackageRoot,
  fixtureHeader,
  makeCompositionContexts,
  makeContext,
  packageIdentity,
  writeScriptBindingFixture,
} from './packageApiCatalogFixtures.mjs';

import { loadPackageApi } from '@openfsn/package-config/api';
import { writePackageApiCatalog } from '../../scripts/sdk/package-api-catalog.mjs';
import { hasPackageScriptClassMember, loadPackageScriptBindings } from '../../scripts/sdk/package-api-script-exports.mjs';
import { createFixtureRoot, removeFixtureRoot, foundationMethods, writeActualFoundationFixture, assertFoundationCatalog,
  assertFoundationFailureCases, assertDuplicateOwnerFailure } from './support/foundationCatalogAssertions.mjs';

test('API producer 覆盖 crypto 的全部公开 owner 方法并稳定写入包内目录', (context) => {
  const packageRoot = createPackageRoot();
  context.after(() => removeFixtureRoot(packageRoot));
  const emitContext = makeContext('crypto_primitives');

  const first = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext,
    bindings: bindings(),
  });
  const firstBytes = readApiSnapshot(packageRoot);
  const second = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext,
    bindings: bindings(),
  });

  const publicMethods = emitContext.publicOwnerModels.flatMap((owner) => owner.functions.map((fn) => ({ owner, fn })));
  const methods = first.symbols.filter((symbol) => symbol.kind === 'method');
  assert.equal(methods.length, publicMethods.length);
  for (const { owner, fn } of publicMethods) {
    const symbol = methods.find((candidate) => candidate.owner === owner.owner && candidate.name === fn.method);
    assert.ok(symbol, `${owner.owner}.${fn.method} 必须进入公开 catalog`);
    assert.ok(symbol.bindings.some((reference) => reference.id === 'c' && reference.name === fn.cSymbol));
    assert.ok(symbol.bindings.some((reference) => reference.id === 'cpp'));
    assert.ok(symbol.bindings.some((reference) => reference.id === 'ts'));
    assert.ok(symbol.bindings.some((reference) => reference.id === 'js'));
    assert.ok(symbol.bindings.find((reference) => reference.id === 'cpp')?.name.startsWith('openfsn::crypto::'));
  }
  for (const owner of emitContext.publicOwnerModels) {
    if (owner.functions.length === 0 && typeof owner.typeKind !== 'string') continue;
    const expectedKind = owner.resource ? 'resource' : 'class';
    const symbol = first.symbols.find((candidate) => candidate.kind === expectedKind
      && candidate.name === owner.className && candidate.owner === owner.owner);
    assert.ok(symbol, `${owner.owner} 的公开 ${expectedKind} 必须进入 catalog`);
    assert.ok(symbol.bindings.find((reference) => reference.id === 'cpp')?.name.startsWith('openfsn::crypto::'));
  }
  for (const owner of emitContext.publicOwnerModels) {
    for (const result of owner.resultModels) {
      const symbol = first.symbols.find((candidate) => candidate.kind === 'type' && candidate.name === result.name);
      assert.ok(symbol, `${owner.owner}.${result.name} 必须作为公开 result type 列出`);
      assert.ok(symbol.bindings.some((reference) => reference.id === 'ts'));
      assert.ok(symbol.bindings.some((reference) => reference.id === 'ts:types'));
      assert.ok(symbol.bindings.find((reference) => reference.id === 'cpp')?.name.endsWith(`::${result.cppName}`));
      assert.ok(!symbol.bindings.some((reference) => reference.id === 'js'));
    }
  }
  assert.deepEqual(readApiSnapshot(packageRoot), firstBytes);
  assert.deepEqual(second.symbols, first.symbols);
  assert.ok(first.catalog.bindings.every((binding) => !Object.hasOwn(binding, 'projection')));
  assert.deepEqual(loadPackageApi({ packageRoot }).symbols, first.symbols);
});

function readApiSnapshot(packageRoot, apiPath = 'docs/api/base.api.json') {
  const apiDirectory = apiPath.split(/[\\/]/u).slice(0, -1).join('/');
  const rootPath = join(packageRoot, ...apiPath.split(/[\\/]/u));
  const rootCatalog = JSON.parse(readFileSync(rootPath, 'utf8'));
  const paths = [rootPath, ...(rootCatalog.includes ?? []).map((include) => join(
    packageRoot,
    ...apiDirectory.split('/').filter(Boolean),
    ...include.file.split('/'),
  ))];
  return paths.map((path) => [path.slice(packageRoot.length + 1), readFileSync(path)]);
}

test('API producer 将 Network 类型、union codec 和真实 sidecar 导出分开列出', (context) => {
  const packageRoot = createPackageRoot({
    moduleName: 'network_capability',
    sdkSurface: 'Network',
    wasmExports: ['ofsn_network_capability_info'],
  });
  context.after(() => removeFixtureRoot(packageRoot));
  const emitContext = makeContext('network_capability');
  const output = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'network_capability',
    sdkSurface: 'Network',
    emitContext,
    bindings: bindings({ moduleName: 'network_capability', sdkSurface: 'Network', wasm: true }),
  });
  const byName = new Map(output.symbols.map((symbol) => [symbol.name, symbol]));

  for (const typeName of ['NetworkBytes', 'NetworkMessage']) {
    const symbol = byName.get(typeName);
    assert.ok(symbol, `${typeName} 必须被列为公开类型`);
    assert.ok(symbol.bindings.some((reference) => reference.id === 'ts'));
    assert.ok(!symbol.bindings.some((reference) => reference.id === 'js'));
    assert.ok(!symbol.bindings.some((reference) => reference.id.endsWith(':types')));
  }
  const publicStruct = byName.get('NetworkCapabilitySnapshot');
  assert.ok(publicStruct.bindings.some((reference) => reference.id === 'ts:types'));
  const enumAssertion = byName.get('assertIPFamily');
  assert.ok(enumAssertion.bindings.some((reference) => reference.id === 'ts:types'));
  assert.ok(enumAssertion.bindings.some((reference) => reference.id === 'js:types'));
  const networkClass = byName.get('Network');
  assert.equal(networkClass?.kind, 'class', 'typeKind 为空的函数 owner 仍是生成的公开 class');
  assert.ok(networkClass.bindings.some((reference) => reference.id === 'cpp' && reference.name === 'openfsn::network_capability::Network'));
  for (const helper of ['encodeNetworkMessageTransport', 'decodeNetworkMessageTransport']) {
    const symbol = byName.get(helper);
    assert.equal(symbol?.kind, 'function');
    assert.ok(symbol.bindings.some((reference) => reference.id === 'ts'));
    assert.ok(symbol.bindings.some((reference) => reference.id === 'js'));
  }
  const info = output.symbols.find((symbol) => symbol.kind === 'method' && symbol.name === 'info');
  assert.ok(info.bindings.some((reference) => reference.id === 'wasm' && reference.name === 'ofsn_network_capability_info'));
  assert.ok(!output.symbols.some((symbol) => (
    symbol.kind === 'method' && symbol.bindings.some((reference) => reference.id === 'wasm' && reference.name !== 'ofsn_network_capability_info')
  )));
  assert.ok(output.catalog.bindings.some((binding) => binding.id === 'wasm' && binding.format === 'wasm' && !Object.hasOwn(binding, 'language')));
});

test('API producer 拒绝包身份错配和越界 binding 文件', (context) => {
  const packageRoot = createPackageRoot();
  context.after(() => removeFixtureRoot(packageRoot));
  const emitContext = makeContext('crypto_primitives');

  assert.throws(() => writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity: { name: '@openfsn/other', version: '2.0.0' },
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext,
    bindings: bindings(),
  }));
  assert.throws(() => writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext,
    bindings: [{ ...bindings()[0], entry: '../outside.h' }],
  }));
});

test('API producer 在写入前拒绝入口、package.json、其他 exports 与 fragment 碰撞', (context) => {
  const emitContext = makeContext('crypto_primitives');
  const packageExports = {
    '.': { types: './CryptoPrimitives.d.ts', default: './CryptoPrimitives.js' },
    './CryptoPrimitivesTypes': { types: './CryptoPrimitivesTypes.d.ts', default: './CryptoPrimitivesTypes.js' },
    './api': './docs/api/base.api.json',
    './published-json': './docs/api/published.json',
  };
  const declarationRootExports = { ...packageExports, './api': './CryptoPrimitives.d.ts' };
  const packageRoot = createPackageRoot({ packageExports: declarationRootExports });
  context.after(() => removeFixtureRoot(packageRoot));
  const declarationPath = join(packageRoot, 'CryptoPrimitives.d.ts');
  const declarationBefore = readFileSync(declarationPath);
  assert.throws(() => writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext,
    bindings: bindings(),
    apiPath: 'CryptoPrimitives.d.ts',
  }));
  assert.deepEqual(readFileSync(declarationPath), declarationBefore);
  assert.equal(exists(join(packageRoot, 'docs/api/base.api.json')), false);

  const packageJsonRoot = createPackageRoot({
    packageExports: { ...packageExports, './api': './package.json' },
    files: ['package.json', 'docs/api', 'include', 'CryptoPrimitives.d.ts', 'CryptoPrimitives.js', 'CryptoPrimitivesTypes.d.ts', 'CryptoPrimitivesTypes.js', 'crypto_primitives.wasm'],
  });
  context.after(() => removeFixtureRoot(packageJsonRoot));
  const packageJsonPath = join(packageJsonRoot, 'package.json');
  const packageJsonBefore = readFileSync(packageJsonPath);
  assert.throws(() => writePackageApiCatalog({
    packageRoot: packageJsonRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext,
    bindings: bindings(),
    apiPath: 'package.json',
  }));
  assert.deepEqual(readFileSync(packageJsonPath), packageJsonBefore);

  const exportedJsonRoot = createPackageRoot({
    packageExports: { ...packageExports, './api': './docs/api/published.json' },
  });
  context.after(() => removeFixtureRoot(exportedJsonRoot));
  const exportedJsonPath = join(exportedJsonRoot, 'docs/api/published.json');
  assert.throws(() => writePackageApiCatalog({
    packageRoot: exportedJsonRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext,
    bindings: bindings(),
    apiPath: 'docs/api/published.json',
  }));
  assert.equal(exists(exportedJsonPath), false);
  assert.equal(exists(join(exportedJsonRoot, 'docs/api/base.api.json')), false);

  const fragmentRoot = createPackageRoot();
  context.after(() => removeFixtureRoot(fragmentRoot));
  const fragmentPath = join(fragmentRoot, 'docs/api/fragments/part-0001.api.json');
  mkdirSync(join(fragmentPath, '..'), { recursive: true });
  const fragmentBefore = Buffer.from('{"owner":"user"}\n', 'utf8');
  writeFileSync(fragmentPath, fragmentBefore);
  assert.throws(() => writePackageApiCatalog({
    packageRoot: fragmentRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext,
    bindings: bindings(),
  }));
  assert.deepEqual(readFileSync(fragmentPath), fragmentBefore);
  assert.equal(exists(join(fragmentRoot, 'docs/api/base.api.json')), false);

  for (const extraExport of [
    { './other': './docs/api/base.api.json' },
    { './other': './docs' },
    { './other': './docs/api/*.json' },
  ]) {
    const protectedExportRoot = createPackageRoot({ packageExports: { ...packageExports, ...extraExport } });
    context.after(() => removeFixtureRoot(protectedExportRoot));
    assert.throws(() => writePackageApiCatalog({
      packageRoot: protectedExportRoot,
      surfaceKind: 'package',
      packageIdentity,
      moduleName: 'crypto_primitives',
      sdkSurface: 'CryptoPrimitives',
      emitContext,
      bindings: bindings(),
    }));
    assert.equal(exists(join(protectedExportRoot, 'docs/api/base.api.json')), false);
  }

  const mismatchedApiRoot = createPackageRoot({ apiExport: './docs/api/other.json' });
  context.after(() => removeFixtureRoot(mismatchedApiRoot));
  assert.throws(() => writePackageApiCatalog({
    packageRoot: mismatchedApiRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext,
    bindings: bindings(),
  }));
  assert.equal(exists(join(mismatchedApiRoot, 'docs/api/base.api.json')), false);
});

test('API producer 拒绝空 TS/JS 出口、缺失 owner class 或缺失方法', (context) => {
  const packageRoot = createPackageRoot();
  context.after(() => removeFixtureRoot(packageRoot));
  const emitContext = makeContext('crypto_primitives');
  const cases = [
    ['CryptoPrimitives.d.ts', 'export {}\n'],
    ['CryptoPrimitives.js', 'export {}\n'],
    ['owners/hash/SHA256.js', 'export const MissingOwner = 1;\n'],
    ['owners/hash/SHA256.js', 'export class SHA256 { static missing() {} }\n'],
  ];
  for (const [relativePath, source] of cases) {
    writeFileSync(join(packageRoot, relativePath), source, 'utf8');
    assert.throws(() => writePackageApiCatalog({
      packageRoot,
      surfaceKind: 'package',
      packageIdentity,
      moduleName: 'crypto_primitives',
      sdkSurface: 'CryptoPrimitives',
      emitContext,
      bindings: bindings(),
    }), undefined, `必须拒绝缺少实际符号的 ${relativePath}`);
    assert.equal(exists(join(packageRoot, 'docs/api/base.api.json')), false);
  }
});

test('API producer 将 private 和 protected class member 排除在公开方法之外', (context) => {
  const packageRoot = createPackageRoot();
  context.after(() => removeFixtureRoot(packageRoot));
  const emitContext = makeContext('crypto_primitives');
  const owner = emitContext.publicOwnerModels.find((item) => item.className === 'SHA256');
  const method = owner.functions[0].method;
  const ownerPath = join(packageRoot, 'owners/hash/SHA256.d.ts');
  const declaration = readFileSync(ownerPath, 'utf8');
  const member = `static ${method}(`;
  const memberOffset = declaration.indexOf(member);
  assert.notEqual(memberOffset, -1);

  for (const visibility of ['private', 'protected']) {
    writeFileSync(ownerPath, `${declaration.slice(0, memberOffset)}${visibility} ${declaration.slice(memberOffset)}`, 'utf8');
    assert.throws(() => writePackageApiCatalog({
      packageRoot,
      surfaceKind: 'package',
      packageIdentity,
      moduleName: 'crypto_primitives',
      sdkSurface: 'CryptoPrimitives',
      emitContext,
      bindings: bindings(),
    }), undefined, `${visibility} 方法不得视为公开 API`);
  }
});

test('API producer 沿 import alias 解析本地 re-export class 和 method', (context) => {
  const packageRoot = createPackageRoot();
  context.after(() => removeFixtureRoot(packageRoot));
  const emitContext = makeContext('crypto_primitives');
  const owner = emitContext.publicOwnerModels.find((item) => item.className === 'SHA256');
  const ownerModule = `owners/${owner.owner.split('.').slice(1, -1).join('/')}/${owner.className}.js`;
  const directExport = `export { ${owner.className} } from './${ownerModule}';`;
  const aliasedExport = `import { ${owner.className} as LocalWidget } from './${ownerModule}';\nexport { LocalWidget as ${owner.className} };`;
  for (const entry of ['CryptoPrimitives.js', 'CryptoPrimitives.d.ts']) {
    const filename = join(packageRoot, entry);
    const source = readFileSync(filename, 'utf8');
    assert.ok(source.includes(directExport));
    writeFileSync(filename, source.replace(directExport, aliasedExport), 'utf8');
  }

  const output = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext,
    bindings: bindings(),
  });
  assert.ok(output.symbols.some((symbol) => (
    symbol.kind === 'method' && symbol.owner === owner.owner && symbol.name === owner.functions[0].method
  )));
});

test('SDK export analyzer 保留 class 与同名 namespace 合并并检查分片继承成员', (context) => {
  const packageRoot = createFixtureRoot('merged-class-namespace-');
  context.after(() => removeFixtureRoot(packageRoot));
  const files = {
    'Platform.js': `export { Clipboard } from './owners/Clipboard.js';\n`,
    'Platform.d.ts': `export { Clipboard } from './owners/Clipboard.js';\n`,
    'owners/Clipboard.js': [
      `import { ClipboardPart002 } from './Clipboard/002-ClipboardPart.js';`,
      'export class Clipboard extends ClipboardPart002 {}',
      '',
    ].join('\n'),
    'owners/Clipboard.d.ts': [
      `import { ClipboardPart002 } from './Clipboard/002-ClipboardPart.js';`,
      'export declare class Clipboard extends ClipboardPart002 { private constructor(); }',
      'export declare namespace Clipboard { type DeferredCallback = (value: Uint8Array) => void; }',
      '',
    ].join('\n'),
    'owners/Clipboard/002-ClipboardPart.js': [
      `import { ClipboardPart001 } from './001-ClipboardPart.js';`,
      'export class ClipboardPart002 extends ClipboardPart001 { static readText() {} }',
      '',
    ].join('\n'),
    'owners/Clipboard/002-ClipboardPart.d.ts': [
      `import { ClipboardPart001 } from './001-ClipboardPart.js';`,
      'export declare class ClipboardPart002 extends ClipboardPart001 { static readText(): void; }',
      '',
    ].join('\n'),
    'owners/Clipboard/001-ClipboardPart.js': [
      `import { ClipboardPart000 } from './000-ClipboardPart.js';`,
      'export class ClipboardPart001 extends ClipboardPart000 { static writeBytes() {} }',
      '',
    ].join('\n'),
    'owners/Clipboard/001-ClipboardPart.d.ts': [
      `import { ClipboardPart000 } from './000-ClipboardPart.js';`,
      'export declare class ClipboardPart001 extends ClipboardPart000 { static writeBytes(): void; }',
      '',
    ].join('\n'),
    'owners/Clipboard/000-ClipboardPart.js': [
      'export class ClipboardPart000 {',
      '  static readBytes() {}',
      '  static hidden() {}',
      '}',
      '',
    ].join('\n'),
    'owners/Clipboard/000-ClipboardPart.d.ts': [
      'export declare class ClipboardPart000 {',
      '  static readBytes(): void;',
      '  private static hidden();',
      '}',
      '',
    ].join('\n'),
  };
  for (const [relativePath, source] of Object.entries(files)) {
    const path = join(packageRoot, ...relativePath.split('/'));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source, 'utf8');
  }

  const bindings = [
    { id: 'ts:platform', language: 'typescript', entry: 'Platform.d.ts' },
    { id: 'js:platform', language: 'javascript', entry: 'Platform.js', declaration: 'Platform.d.ts' },
  ];
  const loaded = loadPackageScriptBindings(packageRoot, bindings);
  for (const id of ['ts:platform', 'js:platform']) {
    const surface = loaded.get(id);
    assert.equal(hasPackageScriptClassMember(surface, 'Clipboard', 'readBytes'), true, `${id} 必须沿分片继承找到公开 readBytes`);
    assert.equal(hasPackageScriptClassMember(surface, 'Clipboard', 'missing'), false, `${id} 不得接受不存在的成员`);
    assert.equal(hasPackageScriptClassMember(surface, 'Clipboard', 'hidden'), false, `${id} 不得将 private 成员当作公开成员`);
  }
});

test('API producer 拒绝将 wasm 作为语言字段输入', (context) => {
  const packageRoot = createPackageRoot();
  context.after(() => removeFixtureRoot(packageRoot));
  assert.throws(() => writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext: makeContext('crypto_primitives'),
    bindings: [{ id: 'wasm', language: 'wasm', format: 'wasm', entry: 'crypto_primitives.wasm' }],
  }));
  assert.equal(exists(join(packageRoot, 'docs/api/base.api.json')), false);
});

test('API producer 将自定义 Windows 配置分隔符规范化为包内 POSIX 目录', (context) => {
  const packageRoot = createPackageRoot({
    apiExport: './reference/public/base.api.json',
    files: ['reference/public', 'include', 'CryptoPrimitives.d.ts', 'CryptoPrimitives.js', 'CryptoPrimitivesTypes.d.ts', 'CryptoPrimitivesTypes.js', 'crypto_primitives.wasm'],
  });
  context.after(() => removeFixtureRoot(packageRoot));
  const emitContext = makeContext('crypto_primitives');
  const apiPath = 'reference\\public\\base.api.json';
  const output = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext,
    bindings: bindings(),
    apiPath,
  });

  assert.equal(output.catalog.package.name, packageIdentity.name);
  assert.ok(loadPackageApi({ packageRoot, apiPath: 'reference/public/base.api.json' }).symbols.length > 0);
  assert.ok(readApiSnapshot(packageRoot, 'reference/public/base.api.json').some(([path]) => (
    path.replaceAll('\\', '/') === 'reference/public/base.api.json'
  )));
});

test('API producer 按真实 C header 声明区分 Foundation binding', (context) => {
  const packageRoot = createPackageRoot({ moduleName: 'foundation', sdkSurface: 'Foundation' });
  context.after(() => removeFixtureRoot(packageRoot));
  const abiPath = join(packageRoot, 'c/include/ofsn_abi.h');
  const runtimePath = join(packageRoot, 'c/include/ofsn_runtime.h');
  const randomPath = join(packageRoot, 'c/include/ofsn_random.h');
  mkdirSync(join(abiPath, '..'), { recursive: true });
  writeFileSync(abiPath, '/* void ofsn_random_fill(void); */\nvoid ofsn_version_get(void);\nvoid ofsn_capability_query(void);\n', 'utf8');
  writeFileSync(runtimePath, '#include "ofsn_random.h"\nvoid ofsn_status_message_get(void);\nvoid ofsn_status_name_get(void);\n', 'utf8');
  writeFileSync(randomPath, 'void ofsn_random_fill(void);\n', 'utf8');

  const output = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'module-delivery',
    packageIdentity,
    emitContext: makeContext('foundation'),
    bindings: [
      { id: 'c:abi', language: 'c', format: 'header', entry: 'c/include/ofsn_abi.h', moduleName: 'foundation' },
      { id: 'c:runtime', language: 'c', format: 'header', entry: 'c/include/ofsn_runtime.h', moduleName: 'foundation' },
    ],
  });
  const referenceIds = (cSymbol) => output.symbols.flatMap((symbol) => symbol.bindings
    .filter((reference) => reference.name === cSymbol).map((reference) => reference.id));
  assert.deepEqual(referenceIds('ofsn_version_get'), ['c:abi']);
  assert.deepEqual(referenceIds('ofsn_capability_query'), ['c:abi']);
  assert.deepEqual(referenceIds('ofsn_random_fill'), ['c:runtime']);
  assert.deepEqual(referenceIds('ofsn_status_message_get'), ['c:runtime']);

  const statusPath = join(packageRoot, 'c/include/ofsn_status.h');
  writeFileSync(statusPath, 'const char* ofsn_status_message_get(int32_t status);\nconst char* ofsn_status_name_get(int32_t status);\n', 'utf8');
  writeFileSync(abiPath, '#include "ofsn_status.h"\nvoid ofsn_version_get(void);\nvoid ofsn_capability_query(void);\n', 'utf8');
  const exactHeaderOut = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'module-delivery',
    packageIdentity,
    emitContext: makeContext('foundation'),
    bindings: [
      { id: 'c:foundation:ofsn_abi.h', language: 'c', format: 'header', entry: 'c/include/ofsn_abi.h', moduleName: 'foundation' },
      { id: 'c:foundation:ofsn_random.h', language: 'c', format: 'header', entry: 'c/include/ofsn_random.h', moduleName: 'foundation' },
      { id: 'c:foundation:ofsn_status.h', language: 'c', format: 'header', entry: 'c/include/ofsn_status.h', moduleName: 'foundation' },
    ],
  });
  const byC = new Map(exactHeaderOut.symbols.filter((s) => s.kind === 'method').map((s) => [s.cAbi?.cSymbol, s.cAbi?.header]));
  assert.equal(byC.get('ofsn_status_message_get'), 'c/include/ofsn_status.h');
  assert.equal(byC.get('ofsn_status_name_get'), 'c/include/ofsn_status.h');
  assert.equal(byC.get('ofsn_random_fill'), 'c/include/ofsn_random.h');
  assert.equal(byC.get('ofsn_version_get'), 'c/include/ofsn_abi.h');
});

test('API producer 合并 OFSTD 真实单元上下文并按公开导出拆分分类文件', (context) => {
  const emitContexts = makeCompositionContexts();
  const identity = { name: '@openfsn/ofstd', version: '2.0.0' };
  const packageExports = { '.': { types: './Foundation.d.ts', default: './Foundation.js' } };
  const bindingList = [];
  for (const emitContext of emitContexts) {
    const module = emitContext.moduleName;
    const entry = module === 'foundation'
      ? { declaration: 'Foundation.d.ts', runtime: 'Foundation.js' }
      : {
        declaration: `units/${module}/${emitContext.sdkSurface}.d.ts`,
        runtime: `units/${module}/${emitContext.sdkSurface}.js`,
      };
    if (module !== 'foundation') {
      packageExports[`./${module}`] = { types: `./${entry.declaration}`, import: `./${entry.runtime}` };
      const typesEntry = `units/${module}/${emitContext.sdkSurface}Types`;
      packageExports[`./${module}/types`] = {
        types: `./${typesEntry}.d.ts`,
        import: `./${typesEntry}.js`,
      };
      bindingList.push(
        {
          id: `ts-types:${module}`,
          language: 'typescript',
          format: 'declarations',
          entry: `${typesEntry}.d.ts`,
          declaration: `${typesEntry}.d.ts`,
          projection: 'types',
          moduleName: module,
        },
        {
          id: `js-types:${module}`,
          language: 'javascript',
          format: 'esm',
          entry: `${typesEntry}.js`,
          declaration: `${typesEntry}.d.ts`,
          projection: 'types',
          moduleName: module,
        },
      );
    }
    bindingList.push(
      {
        id: `ts:${module}`,
        language: 'typescript',
        format: 'declarations',
        entry: entry.declaration,
        declaration: entry.declaration,
        moduleName: module,
      },
      {
        id: `js:${module}`,
        language: 'javascript',
        format: 'esm',
        entry: entry.runtime,
        declaration: entry.declaration,
        moduleName: module,
      },
      {
        id: `cpp:${module}`,
        language: 'cpp',
        format: 'header',
        entry: `units/${module}/${emitContext.sdkSurface}.hpp`,
        moduleName: module,
      },
    );
  }
  const packageRoot = createPackageRoot({
    moduleName: 'foundation',
    sdkSurface: 'Foundation',
    identity,
    packageExports,
    files: ['docs/api', 'Foundation.d.ts', 'Foundation.js', 'units'],
  });
  context.after(() => removeFixtureRoot(packageRoot));
  for (const binding of bindingList) {
    const path = join(packageRoot, binding.entry);
    mkdirSync(join(path, '..'), { recursive: true });
    if (binding.language === 'cpp') {
      writeFileSync(path, fixtureHeader(emitContexts.find((item) => item.moduleName === binding.moduleName), 'cpp'), 'utf8');
    } else {
      writeScriptBindingFixture(
        packageRoot,
        emitContexts.find((item) => item.moduleName === binding.moduleName),
        binding,
      );
    }
  }
  writeActualFoundationFixture(packageRoot, 'units/foundation');

  const output = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity: identity,
    emitContexts,
    bindings: bindingList,
  });
  const expectedMethods = emitContexts.flatMap((item) => item.publicOwnerModels.flatMap((owner) => (
    owner.functions.map((fn) => `${owner.owner}.${fn.method}`)
  ))).concat(foundationMethods.map(([owner, method]) => `${owner}.${method}`)).sort();
  assert.deepEqual(output.symbols.filter((symbol) => symbol.kind === 'method')
    .map(({ owner, name }) => `${owner}.${name}`).sort(), expectedMethods);
  assertFoundationCatalog(output.symbols, 'ts:foundation', 'js:foundation', 'cpp:foundation');
  assert.ok(output.catalog.includes.length > 0, '大 catalog 必须使用显式分类 fragment');
  assert.equal(output.catalog.symbols.length, 0, '分类模式下根文件不得重复存放符号');
  assert.ok(output.symbols.some((symbol) => symbol.kind === 'class' && symbol.name === 'SecureRandom'
    && symbol.bindings.some((reference) => reference.id === 'js:foundation' && reference.name === 'SecureRandom')));
  assert.ok(output.symbols.some((symbol) => symbol.kind === 'method' && symbol.name === 'fill'
    && symbol.bindings.some((reference) => reference.id === 'cpp:foundation' && reference.name === 'openfsn::foundation::SecureRandom::fill')));
  const atomicType = output.symbols.find((symbol) => symbol.kind === 'enum' && symbol.name === 'AtomicType');
  assert.ok(atomicType?.bindings.some((reference) => reference.id === 'ts-types:atomic' && reference.name === 'Type'));
  assert.ok(atomicType?.bindings.some((reference) => reference.id === 'js-types:atomic' && reference.name === 'Type'));
  const atomicTypeAssertion = output.symbols.find((symbol) => symbol.kind === 'function' && symbol.name === 'assertType');
  assert.ok(atomicTypeAssertion?.bindings.some((reference) => reference.id === 'ts-types:atomic'));
  assert.ok(atomicTypeAssertion?.bindings.some((reference) => reference.id === 'js-types:atomic'));
  for (const item of emitContexts) {
    for (const owner of item.publicOwnerModels) {
      for (const result of owner.resultModels) {
        assert.ok(output.symbols.some((symbol) => symbol.kind === 'type' && symbol.name === result.name
          && symbol.bindings.some((reference) => reference.id === `ts-types:${item.moduleName}`)));
        assert.ok(output.symbols.some((symbol) => symbol.kind === 'type' && symbol.name === result.name
          && referenceNamed(referenceFor(symbol, `cpp:${item.moduleName}`), `openfsn::${owner.cppNamespace}::${result.cppName}`)));
      }
    }
  }
  assert.deepEqual(loadPackageApi({ packageRoot }).symbols, output.symbols);
});

test('API producer Foundation 实际公开成员或 NamedResult 缺失必须拒绝', (context) => {
  const packageRoot = createPackageRoot({ moduleName: 'foundation', sdkSurface: 'Foundation' });
  context.after(() => removeFixtureRoot(packageRoot));
  assertFoundationFailureCases({ packageRoot, packageIdentity, makeContext, bindings, exists });
});

test('API producer 拒绝重复的非 Foundation owner 符号而不全局去重', (context) => {
  const packageRoot = createPackageRoot();
  context.after(() => removeFixtureRoot(packageRoot));
  assertDuplicateOwnerFailure({ packageRoot, packageIdentity, emitContext: makeContext('crypto_primitives'), bindings, exists });
});

test('API producer 只清理旧 catalog 引用的 fragment 并稳定处理分类数量变化', (context) => {
  const packageRoot = createPackageRoot();
  context.after(() => removeFixtureRoot(packageRoot));
  const cryptoContext = makeContext('crypto_primitives');
  const largeBindings = bindings();
  const large = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext: cryptoContext,
    bindings: largeBindings,
  });
  assert.ok(large.catalog.includes.length > 1);
  const managedFiles = large.catalog.includes.map((include) => join(packageRoot, 'docs/api', include.file));
  const unknownPath = join(packageRoot, 'docs/api/fragments/part-9999.api.json');
  mkdirSync(join(unknownPath, '..'), { recursive: true });
  const unknownBytes = Buffer.from('{"未归属": true}\n', 'utf8');
  writeFileSync(unknownPath, unknownBytes);

  const foundationHeader = join(packageRoot, 'include/ofsn_foundation.h');
  writeFileSync(foundationHeader, '/* 公开头文件 */\n', 'utf8');
  const compact = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    emitContext: makeContext('foundation'),
    bindings: [{ id: 'c:foundation', language: 'c', format: 'header', entry: 'include/ofsn_foundation.h', moduleName: 'foundation' }],
  });
  assert.equal(compact.catalog.includes.length, 0);
  for (const path of managedFiles) assert.equal(exists(path), false);
  assert.deepEqual(readFileSync(unknownPath), unknownBytes);

  const expanded = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext: cryptoContext,
    bindings: largeBindings,
  });
  const snapshot = readApiSnapshot(packageRoot);
  writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext: cryptoContext,
    bindings: largeBindings,
  });
  assert.ok(expanded.catalog.includes.length > 1);
  assert.deepEqual(readApiSnapshot(packageRoot), snapshot);
  assert.deepEqual(readFileSync(unknownPath), unknownBytes);
});

function exists(path) {
  try {
    readFileSync(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function referenceFor(symbol, bindingId) {
  return symbol.bindings.find((reference) => reference.id === bindingId);
}

function referenceNamed(reference, expectedName) {
  return reference?.name === expectedName;
}
