import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';

import { validateJsonBySchema } from '@openfsn/codegen-kit';
import { PackageConfigError } from '@openfsn/package-config/errors';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import {
  loadPackageApi,
  validatePackageApi,
} from '@openfsn/package-config/api';
import { validatePackageConfig } from '@openfsn/package-config/package-config';
import { baseConfig, repoRoot } from './testSupport.mjs';

const tempRoot = resolve(repoRoot, 'temp');
const pathTempRoot = resolve(tempRoot, 'p42-catalog-path-performance-test-20261014');
const schemaPath = resolve(repoRoot, 'packages/package-config/schema/package-api.v1.schema.json');
const schemaV2Path = resolve(repoRoot, 'packages/package-config/schema/package-api.v2.schema.json');
const packageConfigSchemaPath = resolve(repoRoot, 'packages/package-config/schema/openfsn-package.v1.schema.json');
const packageIdentity = { name: '@openfsn/example', version: '1.2.3' };

function createFixture(context, { withPackageJson = true, fixtureParent = tempRoot, fixturePrefix = 'package-api-catalog-' } = {}) {
  if (!existsSync(fixtureParent)) mkdirSync(fixtureParent, { recursive: true });
  const packageRoot = mkdtempSync(join(fixtureParent, fixturePrefix));
  context.after(() => rmSync(packageRoot, { recursive: true, force: true }));
  mkdirSync(join(packageRoot, 'docs/api'), { recursive: true });
  mkdirSync(join(packageRoot, 'types'), { recursive: true });
  writeFileSync(join(packageRoot, 'types/index.d.ts'), 'export declare class Widget {}\n', 'utf8');
  writeFileSync(join(packageRoot, 'types/Widget.d.ts'), 'export declare class Widget { run(): void }\n', 'utf8');
  if (withPackageJson) {
    writeFileSync(join(packageRoot, 'package.json'), `${JSON.stringify(packageIdentity, null, 2)}\n`, 'utf8');
  }
  return packageRoot;
}

function catalog(overrides = {}) {
  return {
    schemaVersion: 1,
    package: { ...packageIdentity },
    bindings: [
      { id: 'ts', language: 'typescript', format: 'declarations', entry: 'types/index.d.ts' },
    ],
    symbols: [
      {
        id: 'example.Widget.run',
        kind: 'method',
        name: 'run',
        owner: 'example.Widget',
        bindings: [{ id: 'ts', name: 'Widget.run', declaration: 'types/Widget.d.ts' }],
      },
    ],
    includes: [],
    ...overrides,
  };
}

function writeCatalog(packageRoot, value, relativePath = 'docs/api/base.api.json') {
  const path = join(packageRoot, ...relativePath.split('/'));
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return path;
}

test('API schema 同时接受根清单和无嵌套 includes 的分类 fragment', () => {
  const schema = JSON.parse(requireText(schemaPath));
  const baseResult = validateJsonBySchema({ schema, data: catalog(), label: 'base API catalog' });
  const fragmentResult = validateJsonBySchema({
    schema,
    data: { schemaVersion: 1, symbols: catalog().symbols },
    label: 'API fragment',
  });

  assert.equal(baseResult.ok, true, baseResult.errors.join('\n'));
  assert.equal(fragmentResult.ok, true, fragmentResult.errors.join('\n'));
  const invalidResult = validateJsonBySchema({
    schema,
    data: { ...catalog(), unexpected: true },
    label: 'invalid API catalog',
  });
  assert.equal(invalidResult.ok, false);
  const copiedSignature = validateJsonBySchema({
    schema,
    data: catalog({ symbols: [{ ...catalog().symbols[0], parameters: [{ name: 'value', type: 'string' }] }] }),
    label: 'API catalog 不复制完整签名模型',
  });
  assert.equal(copiedSignature.ok, false);
  assert.equal(validatePackageApi({
    ...catalog(),
    symbols: [{ ...catalog().symbols[0], parameters: [] }],
  }, { packageMetadata: packageIdentity }).errors.some((item) => item.code === 'API_FIELD_UNKNOWN'), true);
});

test('API schema 与运行时校验 symbol 可选 targetSupport（含非 supported 必填与 256 字节预算）', () => {
  const schema = JSON.parse(requireText(schemaPath));
  const validTargets = [
    { web: 'supported' },
    { web: 'degraded', webReason: '受限运行' },
    { web: 'gateway', webReason: '需经网关代理' },
    { web: 'unsupported', webReason: `${'中'.repeat(85)}a` },
  ];
  for (const targetSupport of validTargets) {
    const doc = catalog({ symbols: [{ ...catalog().symbols[0], targetSupport }] });
    const schemaRes = validateJsonBySchema({ schema, data: doc, label: `valid targetSupport ${targetSupport.web}` });
    const runtimeRes = validatePackageApi(doc, { packageMetadata: packageIdentity });
    assert.equal(schemaRes.ok, true, schemaRes.errors.join('\n'));
    assert.equal(runtimeRes.valid, true, JSON.stringify(runtimeRes.errors));
  }

  const invalidCases = [
    [{ web: 'invalid' }, 'API_VALUE_INVALID'],
    [{ web: 'unsupported' }, 'API_FIELD_REQUIRED'],
    [{ web: 'degraded', webReason: '   ' }, 'API_VALUE_INVALID'],
    [{ web: 'unsupported', webReason: 'line1\nline2' }, 'API_VALUE_INVALID'],
    [{ web: 'gateway', webReason: 'line1\r\nline2' }, 'API_VALUE_INVALID'],
    [{ web: 'supported', extra: true }, 'API_FIELD_UNKNOWN'],
    [{ web: 'unsupported', webReason: '中'.repeat(86) }, 'API_VALUE_INVALID'],
  ];
  for (const [targetSupport, expectedCode] of invalidCases) {
    const doc = catalog({ symbols: [{ ...catalog().symbols[0], targetSupport }] });
    const runtimeRes = validatePackageApi(doc, { packageMetadata: packageIdentity });
    assert.equal(runtimeRes.valid, false, JSON.stringify(targetSupport));
    assert.ok(runtimeRes.errors.some((item) => item.code === expectedCode), JSON.stringify(runtimeRes.errors));
  }
});

test('validator 保留未来语言标识并解析显式 fragment 引用', () => {
  const root = catalog({
    bindings: [
      { id: 'future', language: 'future-language', format: 'future-format', entry: 'types/index.d.ts' },
    ],
    symbols: [],
    includes: [{ category: 'future', file: 'future.api.json' }],
  });
  const fragments = {
    'future.api.json': {
      schemaVersion: 1,
      symbols: [{
        id: 'example.Widget.run',
        kind: 'method',
        name: 'run',
        owner: 'example.Widget',
        bindings: [{ id: 'future', name: 'Widget.run', declaration: 'types/Widget.d.ts' }],
      }],
    },
  };

  const result = validatePackageApi(root, { packageMetadata: packageIdentity, fragments });

  assert.deepEqual(result, { valid: true, errors: [], warnings: [] });
});

test('API binding 拒绝将 wasm 伪装成语言并继续接受未来语言', () => {
  const schema = JSON.parse(requireText(schemaPath));
  const wasmLanguageCatalog = catalog({
    bindings: [{ id: 'wasm', language: 'wasm', format: 'wasm', entry: 'types/index.d.ts' }],
    symbols: [],
  });
  const schemaResult = validateJsonBySchema({
    schema,
    data: wasmLanguageCatalog,
    label: 'wasm 不是 binding language',
  });
  const validation = validatePackageApi(wasmLanguageCatalog, { packageMetadata: packageIdentity });
  const futureLanguage = validatePackageApi(catalog({
    bindings: [{ id: 'future', language: 'future-language', format: 'wasm', entry: 'types/index.d.ts' }],
    symbols: [],
  }), { packageMetadata: packageIdentity });

  assert.equal(schemaResult.ok, false);
  assert.equal(validation.valid, false);
  assert.ok(validation.errors.some((item) => item.code === 'API_BINDING_LANGUAGE_INVALID'));
  assert.equal(futureLanguage.valid, true, JSON.stringify(futureLanguage.errors));
});

test('API schema 与运行时一致拒绝 Windows 不安全路径和纯空白文本', () => {
  const schema = JSON.parse(requireText(schemaPath));
  const base = catalog();
  for (const entry of ['types/CON/Widget.d.ts', 'types/name./Widget.d.ts', 'types/name /Widget.d.ts']) {
    const value = catalog({ bindings: [{ ...base.bindings[0], entry }] });
    const schemaResult = validateJsonBySchema({ schema, data: value, label: `非法 API 路径 ${entry}` });
    const runtimeResult = validatePackageApi(value, { packageMetadata: packageIdentity });
    assert.equal(schemaResult.ok, false, `schema 必须拒绝 ${entry}`);
    assert.equal(runtimeResult.valid, false, `运行时必须拒绝 ${entry}`);
  }
  const blankText = catalog({
    symbols: [{ ...base.symbols[0], summary: ' \t\n' }],
  });
  assert.equal(validateJsonBySchema({ schema, data: blankText, label: '纯空白 summary' }).ok, false);
  assert.equal(validatePackageApi(blankText, { packageMetadata: packageIdentity }).valid, false);
});

test('package config 和 Generator 入口只接受安全的 JSON API 路径', () => {
  const packageConfigSchema = JSON.parse(requireText(packageConfigSchemaPath));
  const safeConfig = baseConfig();
  const unsafeConfig = baseConfig({ api: 'Crypto.d.ts' });
  const safeSchemaResult = validateJsonBySchema({
    schema: packageConfigSchema,
    data: safeConfig,
    label: '安全 API JSON 路径',
  });
  const unsafeSchemaResult = validateJsonBySchema({
    schema: packageConfigSchema,
    data: unsafeConfig,
    label: '非 JSON API 路径',
  });
  const validation = validatePackageConfig(unsafeConfig);

  assert.equal(safeSchemaResult.ok, true, safeSchemaResult.errors.join('\n'));
  assert.equal(unsafeSchemaResult.ok, false);
  assert.equal(validation.valid, false);
  assert.ok(validation.errors.some((item) => item.path === 'api' && item.code === 'CONFIG_API_PATH_INVALID'));

  const metadata = readJson('ofsl/registry/modules.json').modules.crypto_primitives;
  const failures = [];
  buildEmitContext({
    idl: readJson(metadata.idl),
    requestedModuleName: 'crypto_primitives',
    sdkSurface: metadata.sdkSurface,
    sdkTargetIds: metadata.sdkTargets,
    coreBinding: metadata.coreBinding,
    apiPath: 'Crypto.d.ts',
  }, failures);
  assert.ok(failures.some((item) => item.toLowerCase().includes('.json')));

  for (const apiPath of ['$HOME/api/base.api.json', '%TEMP%/api/base.api.json']) {
    const variablePathFailures = [];
    buildEmitContext({
      idl: readJson(metadata.idl),
      requestedModuleName: 'crypto_primitives',
      sdkSurface: metadata.sdkSurface,
      sdkTargetIds: metadata.sdkTargets,
      coreBinding: metadata.coreBinding,
      apiPath,
    }, variablePathFailures);
    assert.ok(variablePathFailures.some((item) => item.includes('安全 .json 路径')), apiPath);
  }
});

test('binding id 按精确值引用，不隐式折叠大小写', () => {
  const exact = catalog({
    bindings: [{ id: 'TS', language: 'typescript', format: 'declarations', entry: 'types/index.d.ts' }],
    symbols: [{ ...catalog().symbols[0], bindings: [{ id: 'TS', name: 'Widget.run' }] }],
  });
  const wrongCase = {
    ...exact,
    symbols: [{ ...exact.symbols[0], bindings: [{ id: 'ts', name: 'Widget.run' }] }],
  };

  assert.equal(validatePackageApi(exact, { packageMetadata: packageIdentity }).valid, true);
  assert.ok(validatePackageApi(wrongCase, { packageMetadata: packageIdentity }).errors
    .some((item) => item.code === 'API_BINDING_REFERENCE_INVALID'));
});

test('validator 拒绝重复身份、重复符号、悬空 binding 和路径逃逸', () => {
  const invalid = catalog({
    bindings: [
      { id: 'ts', language: 'typescript', format: 'declarations', entry: '../outside.d.ts' },
      { id: 'ts', language: 'javascript', format: 'esm', entry: 'types/index.d.ts' },
    ],
    symbols: [
      ...catalog().symbols,
      { id: 'example.Widget.run', kind: 'method', name: 'run', bindings: [{ id: 'missing', name: 'run' }] },
    ],
    includes: [{ category: 'escape', file: '../outside.api.json' }],
  });

  const result = validatePackageApi(invalid, { packageMetadata: { ...packageIdentity, version: '9.9.9' } });

  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === 'API_BINDING_ID_DUPLICATE'));
  assert.ok(result.errors.some((item) => item.code === 'API_SYMBOL_ID_DUPLICATE'));
  assert.ok(result.errors.some((item) => item.code === 'API_BINDING_REFERENCE_INVALID'));
  assert.ok(result.errors.some((item) => item.code === 'API_PATH_INVALID'));
  assert.ok(result.errors.some((item) => item.code === 'API_PACKAGE_IDENTITY_MISMATCH'));
});

test('validator 拒绝 fragment 嵌套、重复文件和未引用 fragment', () => {
  const root = catalog({
    symbols: [],
    includes: [
      { category: 'one', file: 'same.api.json' },
      { category: 'two', file: 'same.api.json' },
    ],
  });
  const fragments = {
    'same.api.json': { schemaVersion: 1, symbols: [], includes: [] },
    'unused.api.json': { schemaVersion: 1, symbols: [] },
  };

  const result = validatePackageApi(root, { packageMetadata: packageIdentity, fragments });

  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === 'API_FRAGMENT_NESTED'));
  assert.ok(result.errors.some((item) => item.code === 'API_FRAGMENT_FILE_DUPLICATE'));
  assert.ok(result.errors.some((item) => item.code === 'API_FRAGMENT_UNREFERENCED'));
});

test('loader 默认读取包内 base 并合并显式 fragment，核对 package.json 身份及声明入口', (context) => {
  const packageRoot = createFixture(context);
  const fragment = {
    schemaVersion: 1,
    symbols: [{
      id: 'example.Widget.dispose',
      kind: 'method',
      name: 'dispose',
      owner: 'example.Widget',
      bindings: [{ id: 'ts', name: 'Widget.dispose', declaration: 'types/Widget.d.ts' }],
    }],
  };
  const rootCatalog = catalog({ includes: [{ category: 'lifecycle', file: 'lifecycle.api.json' }] });
  writeCatalog(packageRoot, rootCatalog);
  writeCatalog(packageRoot, fragment, 'docs/api/lifecycle.api.json');

  const loaded = loadPackageApi({ packageRoot });

  assert.equal(loaded.catalog.package.name, packageIdentity.name);
  assert.deepEqual(loaded.symbols.map((symbol) => symbol.id), [
    'example.Widget.run',
    'example.Widget.dispose',
  ]);
  assert.deepEqual(loaded.warnings, []);
});

test('loader 拒绝合法 JSON null 作为 catalog 根值', (context) => {
  const packageRoot = createFixture(context);
  const path = writeCatalog(packageRoot, catalog());
  writeFileSync(path, 'null\n', 'utf8');

  assert.throws(
    () => loadPackageApi({ packageRoot }),
    (error) => error instanceof PackageConfigError
      && error.diagnostics.some((item) => item.code === 'API_TYPE_INVALID'),
  );
});

test('loader 拒绝包身份不一致、缺少实际 entry 和无显式 Native 身份', (context) => {
  const packageRoot = createFixture(context);
  writeCatalog(packageRoot, catalog({ package: { ...packageIdentity, version: '9.9.9' } }));

  assert.throws(
    () => loadPackageApi({ packageRoot }),
    (error) => error instanceof PackageConfigError
      && error.diagnostics.some((item) => item.code === 'API_PACKAGE_IDENTITY_MISMATCH'),
  );

  const noPackageRoot = createFixture(context, { withPackageJson: false });
  writeCatalog(noPackageRoot, catalog());
  assert.throws(
    () => loadPackageApi({ packageRoot: noPackageRoot }),
    (error) => error instanceof PackageConfigError
      && error.diagnostics.some((item) => item.code === 'API_PACKAGE_IDENTITY_REQUIRED'),
  );
  assert.equal(loadPackageApi({ packageRoot: noPackageRoot, packageMetadata: packageIdentity }).symbols.length, 1);
  writeCatalog(noPackageRoot, catalog({
    bindings: [{ id: 'ts', language: 'typescript', format: 'declarations', entry: 'types/missing.d.ts' }],
  }));
  assert.throws(
    () => loadPackageApi({ packageRoot: noPackageRoot, packageMetadata: packageIdentity }),
    (error) => error instanceof PackageConfigError
      && error.diagnostics.some((item) => item.code === 'API_ENTRY_NOT_FOUND'),
  );
});

test('loader 对 WASM binding 读取二进制 exports 并拒绝不存在的公开 export', (context) => {
  const packageRoot = createFixture(context);
  mkdirSync(join(packageRoot, 'wasm'), { recursive: true });
  writeFileSync(join(packageRoot, 'wasm/module.wasm'), minimalWasmWithDoWorkExport());
  writeCatalog(packageRoot, catalog({
    bindings: [{ id: 'wasm', format: 'wasm', entry: 'wasm/module.wasm' }],
    symbols: [{
      id: 'example.Widget.doWork',
      kind: 'method',
      name: 'do_work',
      owner: 'example.Widget',
      bindings: [{ id: 'wasm', name: 'do_work' }],
    }],
  }));

  assert.equal(loadPackageApi({ packageRoot }).symbols.length, 1);
  writeCatalog(packageRoot, catalog({
    bindings: [{ id: 'wasm', format: 'wasm', entry: 'wasm/module.wasm' }],
    symbols: [{
      id: 'example.Widget.missing',
      kind: 'method',
      name: 'missing',
      owner: 'example.Widget',
      bindings: [{ id: 'wasm', name: 'missing' }],
    }],
  }));
  assert.throws(
    () => loadPackageApi({ packageRoot }),
    (error) => error instanceof PackageConfigError
      && error.diagnostics.some((item) => item.code === 'API_WASM_EXPORT_MISSING'),
  );
});

test('loader 拒绝相对路径 symlink/Junction 越出包根', (context) => {
  const packageRoot = createFixture(context);
  const outsideRoot = createFixture(context);
  mkdirSync(join(packageRoot, 'docs/api/linked'), { recursive: true });
  symlinkSync(join(outsideRoot, 'types'), join(packageRoot, 'linked-types'), 'junction');
  writeCatalog(packageRoot, catalog({
    bindings: [{ id: 'ts', language: 'typescript', format: 'declarations', entry: 'linked-types/index.d.ts' }],
  }));

  assert.throws(
    () => loadPackageApi({ packageRoot }),
    (error) => error instanceof PackageConfigError
      && error.diagnostics.some((item) => item.code === 'API_PATH_LINK_ESCAPE'),
  );
});

function createPathFixture(context) {
  mkdirSync(pathTempRoot, { recursive: true });
  const readme = join(pathTempRoot, 'README.md');
  if (!existsSync(readme)) writeFileSync(readme, '此目录用于 API catalog 真实路径边界回归；仅清理本次创建的夹具。\n', 'utf8');
  return createFixture(context, { fixtureParent: pathTempRoot, fixturePrefix: 'package-api-中文Ω-' });
}

function expectPathDiagnostic(packageRoot, code, diagnosticPath) {
  assert.throws(() => loadPackageApi({ packageRoot }), (error) => (
    error instanceof PackageConfigError
      && error.diagnostics.some((item) => item.code === code && item.path === diagnosticPath)
  ));
}

function createJunction(context, target, link) {
  try {
    symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) throw error;
    context.skip(`当前环境不能创建真实目录链接：${error.code}`);
    return false;
  }
}

test('loader 保持嵌套中文 Unicode 声明路径的 canonical 结果及 Windows 大小写语义', (context) => {
  const packageRoot = createPathFixture(context);
  const declaration = 'types/中文Ω/嵌套/Widget.d.ts';
  const filename = join(packageRoot, ...declaration.split('/'));
  mkdirSync(resolve(filename, '..'), { recursive: true });
  writeFileSync(filename, 'export declare class Widget {}\n', 'utf8');
  assert.equal(fs.realpathSync(filename), fs.realpathSync.native(filename));
  const values = [declaration];
  if (process.platform === 'win32') values.push(declaration.replace('types', 'TYPES').replace('Widget', 'WIDGET'));
  for (const value of values) {
    const expected = catalog({ symbols: [{ ...catalog().symbols[0], bindings: [{ id: 'ts', name: 'Widget.run', declaration: value }] }] });
    writeCatalog(packageRoot, expected);
    assert.deepEqual(loadPackageApi({ packageRoot }), { catalog: expected, symbols: expected.symbols, warnings: [] });
    const ordinary = fs.realpathSync(join(packageRoot, ...value.split('/')));
    const native = fs.realpathSync.native(join(packageRoot, ...value.split('/')));
    assert.equal(process.platform === 'win32' ? ordinary.toLowerCase() : ordinary,
      process.platform === 'win32' ? native.toLowerCase() : native);
    const ordinaryInfo = fs.statSync(ordinary);
    const nativeInfo = fs.statSync(native);
    assert.equal(ordinaryInfo.dev, nativeInfo.dev);
    assert.equal(ordinaryInfo.ino, nativeInfo.ino);
  }
});

test('loader 允许包内 Junction 并拒绝 fragment Junction 越出 API 目录', (context) => {
  const packageRoot = createPathFixture(context);
  if (!createJunction(context, join(packageRoot, 'types'), join(packageRoot, 'linked-types'))) return;
  const expected = catalog({ bindings: [{ ...catalog().bindings[0], entry: 'linked-types/index.d.ts' }] });
  writeCatalog(packageRoot, expected);
  assert.deepEqual(loadPackageApi({ packageRoot }), { catalog: expected, symbols: expected.symbols, warnings: [] });
  const fragmentRoot = join(packageRoot, 'fragments');
  mkdirSync(fragmentRoot);
  writeFileSync(join(fragmentRoot, 'outside.api.json'), `${JSON.stringify({ schemaVersion: 1, symbols: [] })}\n`, 'utf8');
  if (!createJunction(context, fragmentRoot, join(packageRoot, 'docs/api/linked'))) return;
  writeCatalog(packageRoot, catalog({ includes: [{ category: 'linked', file: 'linked/outside.api.json' }] }));
  expectPathDiagnostic(packageRoot, 'API_PATH_LINK_ESCAPE', 'includes.linked/outside.api.json');
});

test('loader 对断链、非普通文件和非目录中间项保留精确诊断', (context) => {
  const packageRoot = createPathFixture(context);
  if (!createJunction(context, join(packageRoot, 'missing-target'), join(packageRoot, 'broken-types'))) return;
  writeCatalog(packageRoot, catalog({ bindings: [{ ...catalog().bindings[0], entry: 'broken-types/index.d.ts' }] }));
  expectPathDiagnostic(packageRoot, 'API_PATH_LINK_INVALID', 'bindings.0.entry');
  for (const [entry, code] of [['types', 'API_ENTRY_NOT_FILE'], ['types/index.d.ts/child', 'API_PATH_NOT_DIRECTORY']]) {
    writeCatalog(packageRoot, catalog({ bindings: [{ ...catalog().bindings[0], entry }] }));
    expectPathDiagnostic(packageRoot, code, 'bindings.0.entry');
  }
});

test('loader 拒绝先越出包根再经 Junction 返回包内的路径', (context) => {
  const packageRoot = createPathFixture(context);
  const outsideRoot = createPathFixture(context);
  if (!createJunction(context, join(packageRoot, 'types'), join(outsideRoot, 'return-types'))) return;
  if (!createJunction(context, outsideRoot, join(packageRoot, 'outside'))) return;
  writeCatalog(packageRoot, catalog({ bindings: [{ ...catalog().bindings[0], entry: 'outside/return-types/index.d.ts' }] }));
  expectPathDiagnostic(packageRoot, 'API_PATH_LINK_ESCAPE', 'bindings.0.entry');
});

test('loader 在目录 lstat 后被真实 Junction 替换时仍拒绝越界', (context) => {
  const packageRoot = createPathFixture(context);
  const outsideRoot = createPathFixture(context);
  const inspected = join(packageRoot, 'moving-types');
  const backup = join(packageRoot, 'original-types');
  mkdirSync(inspected);
  writeFileSync(join(inspected, 'index.d.ts'), 'export declare class Widget {}\n', 'utf8');
  const probe = join(packageRoot, 'probe-link');
  if (!createJunction(context, join(outsideRoot, 'types'), probe)) return;
  fs.unlinkSync(probe);
  writeCatalog(packageRoot, catalog({ bindings: [{ ...catalog().bindings[0], entry: 'moving-types/index.d.ts' }] }));
  const original = fs.lstatSync;
  let replaced = false;
  fs.lstatSync = function observeLstat(filename, ...args) {
    const info = original.call(this, filename, ...args);
    if (!replaced && resolve(String(filename)) === inspected) {
      replaced = true;
      fs.renameSync(inspected, backup);
      symlinkSync(join(outsideRoot, 'types'), inspected, process.platform === 'win32' ? 'junction' : 'dir');
    }
    return info;
  };
  syncBuiltinESMExports();
  try {
    expectPathDiagnostic(packageRoot, 'API_PATH_LINK_ESCAPE', 'bindings.0.entry');
    assert.equal(replaced, true, '必须实际发生路径替换');
  } finally {
    fs.lstatSync = original;
    syncBuiltinESMExports();
    if (replaced) fs.unlinkSync(inspected);
  }
});

test('loader 在同次回读的重复声明引用之间重新拒绝真实 Junction 越界', (context) => {
  const packageRoot = createPathFixture(context);
  const outsideRoot = createPathFixture(context);
  const inspected = join(packageRoot, 'moving-types');
  const backup = join(packageRoot, 'original-types');
  const declaration = 'moving-types/Widget.d.ts';
  const filename = join(packageRoot, ...declaration.split('/'));
  mkdirSync(inspected);
  writeFileSync(filename, 'export declare class Widget { run(): void }\n', 'utf8');
  const probe = join(packageRoot, 'probe-link');
  if (!createJunction(context, join(outsideRoot, 'types'), probe)) return;
  fs.unlinkSync(probe);
  const first = { ...catalog().symbols[0], bindings: [{ id: 'ts', name: 'Widget.run', declaration }] };
  writeCatalog(packageRoot, catalog({ symbols: [first, { ...first, id: 'example.Widget.dispose', name: 'dispose' }] }));
  const original = fs.statSync;
  let replaced = false;
  fs.statSync = function observeStat(path, ...args) {
    const info = original.call(this, path, ...args);
    if (!replaced && resolve(String(path)) === filename) {
      replaced = true;
      fs.renameSync(inspected, backup);
      symlinkSync(join(outsideRoot, 'types'), inspected, process.platform === 'win32' ? 'junction' : 'dir');
    }
    return info;
  };
  syncBuiltinESMExports();
  try {
    expectPathDiagnostic(packageRoot, 'API_PATH_LINK_ESCAPE', 'symbols.1.bindings.0.declaration');
    assert.equal(replaced, true, '必须在第一次声明检查后实际替换目录');
  } finally {
    fs.statSync = original;
    syncBuiltinESMExports();
    if (replaced) fs.unlinkSync(inspected);
  }
});

test('loader 对一次性路径检查错误立即失败且保留原诊断', (context) => {
  const packageRoot = createPathFixture(context);
  const filename = join(packageRoot, 'types/Widget.d.ts');
  writeCatalog(packageRoot, catalog());
  for (const [operation, code] of [
    ['lstatSync', 'API_PATH_INSPECTION_FAILED'],
    ['realpathSync', 'API_PATH_LINK_INVALID'],
    ['statSync', 'API_ENTRY_NOT_FOUND'],
  ]) {
    const owner = operation === 'realpathSync' && process.platform === 'win32' ? fs.realpathSync : fs;
    const key = owner === fs.realpathSync ? 'native' : operation;
    const original = owner[key];
    let injected = false;
    owner[key] = function rejectOnce(path, ...args) {
      if (!injected && resolve(String(path)) === filename) {
        injected = true;
        throw Object.assign(new Error('受控的一次性路径检查错误'), { code: 'EACCES' });
      }
      return original.call(this, path, ...args);
    };
    syncBuiltinESMExports();
    try {
      expectPathDiagnostic(packageRoot, code, 'symbols.0.bindings.0.declaration');
      assert.equal(injected, true, `${operation} 必须实际抛出一次受控错误`);
    } finally {
      owner[key] = original;
      syncBuiltinESMExports();
    }
  }
});

function requireText(path) {
  return readFileSync(path, 'utf8');
}

function readJson(path) {
  return JSON.parse(requireText(resolve(repoRoot, path)));
}

function minimalWasmWithDoWorkExport() {
  return Buffer.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    0x01, 0x04, 0x01, 0x60, 0x00, 0x00,
    0x03, 0x02, 0x01, 0x00,
    0x07, 0x0b, 0x01, 0x07, 0x64, 0x6f, 0x5f, 0x77, 0x6f, 0x72, 0x6b, 0x00, 0x00,
    0x0a, 0x04, 0x01, 0x02, 0x00, 0x0b,
  ]);
}

function v2Catalog(overrides = {}) {
  return {
    schemaVersion: 2,
    package: { ...packageIdentity },
    bindings: [
      { id: 'c', language: 'c', format: 'header', entry: 'include/ofsn_example.h' },
      { id: 'ts', language: 'typescript', format: 'declarations', entry: 'types/index.d.ts' },
    ],
    symbols: [
      {
        id: 'ofsl:example:method:example.Widget:open:ofsn_example_open',
        kind: 'method',
        name: 'open',
        owner: 'example.Widget',
        cAbi: {
          cSymbol: 'ofsn_example_open',
          header: 'include/ofsn_example.h',
          prototype: 'ofsn_status_t ofsn_example_open(const ofsn_context_t* context, const char* path, uint64_t path_len, ofsn_example_t** out_handle);',
          contextParameterIndex: 0,
          parameters: [
            {
              name: 'path',
              cName: 'path',
              direction: 'in',
              cDecls: ['const char* path', 'uint64_t path_len'],
              abiKind: 'string',
              marshalKind: 'string',
              logicalType: 'string',
            },
          ],
          returns: {
            abiKind: 'resource',
            cDecls: ['ofsn_example_t** out_handle'],
            isOptional: false,
          },
          asyncKind: 'deferred',
          deferredSymbols: {
            start: 'ofsn_example_open_operation_start',
            requestTake: 'ofsn_example_open_operation_request_take',
            complete: 'ofsn_example_open_operation_complete',
            poll: 'ofsn_example_open_operation_poll',
            take: 'ofsn_example_open_operation_take',
            cancel: 'ofsn_example_open_operation_cancel',
            destroy: 'ofsn_example_open_operation_destroy',
          },
          resourceLifecycle: {
            role: 'create',
            resource: 'WidgetHandle',
            cType: 'ofsn_example_t',
            destroyCSymbol: 'ofsn_example_close',
            ownerCleanupCSymbol: 'ofsn_example_owner_cleanup',
          },
        },
        permissions: {
          authorizationRoute: 'managed_r1',
          requires: {
            all: ['example.grant'],
            select: {
              parameter: 'request',
              field: 'mode',
              cases: [{ value: 'r', all: ['example.read'] }],
            },
          },
        },
        bindings: [
          { id: 'c', name: 'ofsn_example_open' },
          { id: 'ts', name: 'Widget.open', declaration: 'types/Widget.d.ts' },
        ],
      },
      {
        id: 'ofsl:example:type:Widget',
        kind: 'resource',
        name: 'Widget',
        owner: 'example.Widget',
        resource: {
          cType: 'ofsn_example_t',
          cTag: 'ofsn_example',
          createCSymbols: ['ofsn_example_open'],
          destroyCSymbol: 'ofsn_example_close',
          ownerCleanupCSymbol: 'ofsn_example_owner_cleanup',
        },
        bindings: [{ id: 'c', name: 'ofsn_example_t' }],
      },
      {
        id: 'ofsl:example:error:OFSN_EXAMPLE_ERR_FAILED',
        kind: 'error',
        name: 'OFSN_EXAMPLE_ERR_FAILED',
        owner: 'example.errors',
        summary: 'operation failed',
        error: { module: 'example', cMacro: 'OFSN_EXAMPLE_ERR_FAILED', code: -1001 },
        bindings: [{ id: 'c', name: 'OFSN_EXAMPLE_ERR_FAILED' }],
      },
    ],
    includes: [],
    ...overrides,
  };
}

test('API schema v2 与双读校验器接受完整 C ABI、权限、资源与错误码内联契约', (context) => {
  const schemaV2 = JSON.parse(requireText(schemaV2Path));
  const doc = v2Catalog();
  const schemaRes = validateJsonBySchema({ schema: schemaV2, data: doc, label: 'v2 catalog' });
  const runtimeRes = validatePackageApi(doc, { packageMetadata: packageIdentity });
  assert.equal(schemaRes.ok, true, schemaRes.errors.join('\n'));
  assert.equal(runtimeRes.valid, true, JSON.stringify(runtimeRes.errors));

  const frag = { schemaVersion: 2, symbols: doc.symbols };
  const rootWithFrag = v2Catalog({ symbols: [], includes: [{ category: 'example-0001', file: 'fragments/part-0001.api.json' }] });
  assert.equal(validateJsonBySchema({ schema: schemaV2, data: frag, label: 'v2 fragment' }).ok, true);
  assert.equal(validatePackageApi(rootWithFrag, {
    packageMetadata: packageIdentity,
    fragments: { 'fragments/part-0001.api.json': frag },
  }).valid, true);

  const packageRoot = createFixture(context);
  mkdirSync(join(packageRoot, 'include'), { recursive: true });
  writeFileSync(join(packageRoot, 'include/ofsn_example.h'), '#define OFSN_EXAMPLE_ERR_FAILED -1001\n', 'utf8');
  writeCatalog(packageRoot, rootWithFrag);
  writeCatalog(packageRoot, frag, 'docs/api/fragments/part-0001.api.json');
  const loaded = loadPackageApi({ packageRoot });
  assert.equal(loaded.catalog.schemaVersion, 2);
  assert.equal(loaded.symbols.length, 3);
  assert.equal(loaded.symbols[0].cAbi?.deferredSymbols?.requestTake, 'ofsn_example_open_operation_request_take');
});

test('API 双读校验器严格保持 v1 隔离并拒绝跨版本混用与 v2 非法字段', (context) => {
  const schemaV2 = JSON.parse(requireText(schemaV2Path));

  // v1 必须继续拒绝 v2 新增字段
  const v1WithCAbi = catalog({
    symbols: [{ ...catalog().symbols[0], cAbi: v2Catalog().symbols[0].cAbi }],
  });
  assert.ok(validatePackageApi(v1WithCAbi, { packageMetadata: packageIdentity })
    .errors.some((item) => item.code === 'API_FIELD_UNKNOWN'));

  // 根与 fragment 版本混用必须拒绝
  const mixed = validatePackageApi(
    v2Catalog({ symbols: [], includes: [{ category: 'mix-0001', file: 'fragments/part-0001.api.json' }] }),
    { packageMetadata: packageIdentity, fragments: { 'fragments/part-0001.api.json': { schemaVersion: 1, symbols: [] } } },
  );
  assert.equal(mixed.valid, false);
  assert.ok(mixed.errors.some((item) => item.code === 'API_SCHEMA_VERSION_UNSUPPORTED'));

  // 含 C header binding 却缺失 cAbi.header
  const missingHeader = structuredClone(v2Catalog());
  delete missingHeader.symbols[0].cAbi.header;
  assert.ok(validatePackageApi(missingHeader, { packageMetadata: packageIdentity })
    .errors.some((item) => item.code === 'API_FIELD_REQUIRED' && item.path === 'symbols.0.cAbi.header'));

  // deferred 缺 deferredSymbols；sync 带 deferredSymbols
  const missingDeferred = structuredClone(v2Catalog());
  delete missingDeferred.symbols[0].cAbi.deferredSymbols;
  assert.equal(validateJsonBySchema({ schema: schemaV2, data: missingDeferred, label: 'missing deferredSymbols' }).ok, false);
  assert.ok(validatePackageApi(missingDeferred, { packageMetadata: packageIdentity })
    .errors.some((item) => item.code === 'API_FIELD_REQUIRED' && item.path === 'symbols.0.cAbi.deferredSymbols'));

  const unexpectedDeferred = structuredClone(v2Catalog());
  unexpectedDeferred.symbols[0].cAbi.asyncKind = 'sync';
  assert.equal(validateJsonBySchema({ schema: schemaV2, data: unexpectedDeferred, label: 'sync with deferredSymbols' }).ok, false);
  assert.ok(validatePackageApi(unexpectedDeferred, { packageMetadata: packageIdentity })
    .errors.some((item) => item.code === 'API_VALUE_INVALID' && item.path === 'symbols.0.cAbi.deferredSymbols'));

  // 未定义垃圾字段、错误 kind 绑定与非法枚举/类型
  const extraField = structuredClone(v2Catalog());
  extraField.symbols[0].cAbi.extra = true;
  assert.equal(validateJsonBySchema({ schema: schemaV2, data: extraField, label: 'cAbi extra' }).ok, false);
  assert.ok(validatePackageApi(extraField, { packageMetadata: packageIdentity })
    .errors.some((item) => item.code === 'API_FIELD_UNKNOWN'));

  const wrongKind = structuredClone(v2Catalog());
  wrongKind.symbols[1].error = { module: 'example', cMacro: 'OFSN_X', code: -1 };
  assert.equal(validateJsonBySchema({ schema: schemaV2, data: wrongKind, label: 'wrong kind error' }).ok, false);
  assert.ok(validatePackageApi(wrongKind, { packageMetadata: packageIdentity })
    .errors.some((item) => item.code === 'API_VALUE_INVALID' && item.path === 'symbols.1.error'));

  const badCode = structuredClone(v2Catalog());
  badCode.symbols[2].error.code = 1.5;
  assert.equal(validateJsonBySchema({ schema: schemaV2, data: badCode, label: 'non-integer error code' }).ok, false);
  assert.ok(validatePackageApi(badCode, { packageMetadata: packageIdentity })
    .errors.some((item) => item.code === 'API_VALUE_INVALID' && item.path === 'symbols.2.error.code'));

  // loadPackageApi 对不存在的 cAbi.header 报错
  const packageRoot = createFixture(context);
  mkdirSync(join(packageRoot, 'include'), { recursive: true });
  writeFileSync(join(packageRoot, 'include/ofsn_example.h'), '/* header */\n', 'utf8');
  const missingCAbiHeaderDoc = structuredClone(v2Catalog());
  missingCAbiHeaderDoc.symbols[0].cAbi.header = 'include/missing.h';
  writeCatalog(packageRoot, missingCAbiHeaderDoc);
  assert.throws(
    () => loadPackageApi({ packageRoot }),
    (error) => error instanceof PackageConfigError
      && error.diagnostics.some((item) => item.code === 'API_ENTRY_NOT_FOUND' && item.path === 'symbols.0.cAbi.header'),
  );
});

test('API schema v2 与双读校验器严格约束 asyncKind=async 与 operationSymbols 契约', () => {
  const schemaV2 = JSON.parse(requireText(schemaV2Path));
  const opBase = {
    handleType: 'ofsn_example_open_operation_t', stateType: 'ofsn_example_operation_state_t',
    poll: 'ofsn_example_open_operation_poll', take: 'ofsn_example_open_operation_take_info_json',
    payloadTake: 'ofsn_example_open_operation_take_payload_bytes',
    cancel: 'ofsn_example_open_operation_cancel', destroy: 'ofsn_example_open_operation_destroy',
    resultKind: 'metadata_payload',
  };
  const asyncDoc = v2Catalog();
  const cAbi = asyncDoc.symbols[0].cAbi;
  cAbi.asyncKind = 'async';
  delete cAbi.deferredSymbols;
  cAbi.prototype = 'ofsn_status_t ofsn_example_open(const ofsn_context_t* context, const char* path, uint64_t path_len, ofsn_example_open_operation_t** out_operation);';
  cAbi.returns = { abiKind: 'utf8_json', cDecls: ['ofsn_example_open_operation_t** out_operation'] };
  cAbi.operationSymbols = opBase;
  assert.equal(validateJsonBySchema({ schema: schemaV2, data: asyncDoc, label: 'async metadata_payload' }).ok, true);
  assert.equal(validatePackageApi(asyncDoc, { packageMetadata: packageIdentity }).valid, true);

  const nullableDoc = structuredClone(asyncDoc);
  nullableDoc.symbols[0].cAbi.returns.isOptional = true;
  Object.assign(nullableDoc.symbols[0].cAbi.operationSymbols, { take: 'ofsn_example_open_operation_take_json', resultKind: 'nullable_json', nullableJson: true });
  delete nullableDoc.symbols[0].cAbi.operationSymbols.payloadTake;
  assert.equal(validateJsonBySchema({ schema: schemaV2, data: nullableDoc, label: 'async nullable_json' }).ok, true);
  assert.equal(validatePackageApi(nullableDoc, { packageMetadata: packageIdentity }).valid, true);

  const invalidCases = [
    ['missing operationSymbols', (c) => { delete c.operationSymbols; }, 'API_FIELD_REQUIRED', 'symbols.0.cAbi.operationSymbols'],
    ['async with deferredSymbols', (c) => { c.deferredSymbols = v2Catalog().symbols[0].cAbi.deferredSymbols; }, 'API_VALUE_INVALID', 'symbols.0.cAbi.deferredSymbols'],
    ['sync with operationSymbols', (c) => { c.asyncKind = 'sync'; }, 'API_VALUE_INVALID', 'symbols.0.cAbi.operationSymbols'],
    ['deferred with operationSymbols', (c) => { c.asyncKind = 'deferred'; c.deferredSymbols = v2Catalog().symbols[0].cAbi.deferredSymbols; }, 'API_VALUE_INVALID', 'symbols.0.cAbi.operationSymbols'],
    ['operationSymbols missing destroy', (c) => { delete c.operationSymbols.destroy; }, 'API_FIELD_REQUIRED', 'symbols.0.cAbi.operationSymbols.destroy'],
    ['operationSymbols extra', (c) => { c.operationSymbols.extra = 'bad'; }, 'API_FIELD_UNKNOWN', 'symbols.0.cAbi.operationSymbols.extra'],
    ['operationSymbols invalid resultKind', (c) => { c.operationSymbols.resultKind = 'invalid_kind'; }, 'API_VALUE_INVALID', 'symbols.0.cAbi.operationSymbols.resultKind'],
    ['operationSymbols bad nullableJson', (c) => { c.operationSymbols.nullableJson = 'yes'; }, 'API_VALUE_INVALID', 'symbols.0.cAbi.operationSymbols.nullableJson'],
  ];
  for (const [label, mutate, code, path] of invalidCases) {
    const doc = structuredClone(asyncDoc);
    mutate(doc.symbols[0].cAbi);
    assert.equal(validateJsonBySchema({ schema: schemaV2, data: doc, label }).ok, false, label);
    assert.ok(validatePackageApi(doc, { packageMetadata: packageIdentity }).errors.some((e) => e.code === code && e.path === path), label);
  }
});
