// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/package-api-v2
// 验证 package-api v2 完整 C ABI、权限、资源生命周期配对、错误码内联及 <=32 KiB 分片预算。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { validateJsonBySchema } from '@openfsn/codegen-kit';
import { loadPackageApi, validatePackageApi } from '@openfsn/package-config/api';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildOperationCHeader, buildOperationStartPrototype } from '../../scripts/generator/lib/operation-model.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { normalizeCDeclaration, stripCommentsOnly, validateApiV2 } from '../../scripts/quality/verify-v3-native-api-check.mjs';
import { writePackageApiCatalog } from '../../scripts/sdk/package-api-catalog.mjs';
import { resolveMethodCAbi } from '../../scripts/sdk/package-api-target-support.mjs';
import { repoRoot } from '../config/testSupport.mjs';
import {
  bindings,
  createPackageRoot,
  fixtureHeader,
  makeCompositionContexts,
  makeContext,
  packageIdentity,
  writeScriptBindingFixture,
} from './packageApiCatalogFixtures.mjs';
import { removeFixtureRoot, writeActualFoundationFixture } from './support/foundationCatalogAssertions.mjs';

const schemaV2 = JSON.parse(
  readFileSync(resolve(repoRoot, 'packages/package-config/schema/package-api.v2.schema.json'), 'utf8'),
);

function headerWithErrorDefines(emitContext) {
  const base = fixtureHeader(emitContext, 'c');
  const defines = [];
  if (emitContext.moduleName === 'foundation') {
    for (const err of emitContext.foundationGlobalErrors ?? []) {
      defines.push(`#define ${err.name} ${err.code}`);
    }
  }
  for (const err of emitContext.errors ?? []) {
    defines.push(`#define ${emitContext.cErrorMacro(err)} -${emitContext.moduleBase + err.value}`);
  }
  return `${base}${defines.join('\n')}\n`;
}

function assertAllDocumentsMatchV2SchemaAndBudget(packageRoot, apiPath = 'docs/api/base.api.json') {
  const rootPath = join(packageRoot, ...apiPath.split('/'));
  const rootBytes = statSync(rootPath).size;
  assert.ok(rootBytes <= 32 * 1024, `根 catalog 超出 32 KiB：${rootBytes}`);
  const rootDoc = JSON.parse(readFileSync(rootPath, 'utf8'));
  assert.equal(rootDoc.schemaVersion, 2);
  const rootSchemaRes = validateJsonBySchema({ schema: schemaV2, data: rootDoc, label: 'v2 root' });
  assert.equal(rootSchemaRes.ok, true, rootSchemaRes.errors.join('\n'));
  const apiDir = apiPath.split('/').slice(0, -1).join('/');
  let maxFragmentBytes = 0;
  for (const include of rootDoc.includes ?? []) {
    const fragPath = join(packageRoot, ...apiDir.split('/'), ...include.file.split('/'));
    const fragBytes = statSync(fragPath).size;
    if (fragBytes > maxFragmentBytes) maxFragmentBytes = fragBytes;
    assert.ok(fragBytes <= 32 * 1024, `fragment ${include.file} 超出 32 KiB：${fragBytes}`);
    const fragDoc = JSON.parse(readFileSync(fragPath, 'utf8'));
    assert.equal(fragDoc.schemaVersion, 2);
    const fragSchemaRes = validateJsonBySchema({ schema: schemaV2, data: fragDoc, label: include.file });
    assert.equal(fragSchemaRes.ok, true, fragSchemaRes.errors.join('\n'));
  }
  return { rootBytes, maxFragmentBytes, fragmentCount: (rootDoc.includes ?? []).length };
}

test('v2 API catalog 为 crypto_primitives 内联完整 C ABI、权限与模块错误码（核验 #define）', (context) => {
  const packageRoot = createPackageRoot({ moduleName: 'crypto_primitives', sdkSurface: 'CryptoPrimitives' });
  context.after(() => removeFixtureRoot(packageRoot));
  const emitContext = makeContext('crypto_primitives');
  writeFileSync(join(packageRoot, 'include/ofsn_crypto_primitives.h'), headerWithErrorDefines(emitContext), 'utf8');

  const output = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'crypto_primitives',
    sdkSurface: 'CryptoPrimitives',
    emitContext,
    bindings: bindings({ moduleName: 'crypto_primitives', sdkSurface: 'CryptoPrimitives' }),
  });

  assert.equal(output.catalog.schemaVersion, 2);
  assertAllDocumentsMatchV2SchemaAndBudget(packageRoot);

  const sha256 = output.symbols.find((s) => s.id === 'ofsl:crypto_primitives:method:crypto.hash.SHA256:digest:ofsn_sha256');
  assert.ok(sha256?.cAbi);
  assert.equal(sha256.cAbi.cSymbol, 'ofsn_sha256');
  assert.equal(sha256.cAbi.header, 'include/ofsn_crypto_primitives.h');
  assert.equal(sha256.cAbi.contextParameterIndex, 0);
  assert.equal(sha256.cAbi.asyncKind, 'sync');
  assert.ok(sha256.cAbi.prototype?.includes('ofsn_sha256('));
  assert.deepEqual(sha256.cAbi.parameters.map((p) => [p.name, p.direction, p.abiKind]), [['data', 'in', 'bytes']]);
  assert.equal(sha256.cAbi.returns.abiKind, 'bytes');
  assert.equal(sha256.permissions?.authorizationRoute, 'legacy_literal');
  assert.deepEqual(sha256.permissions?.requires.all, ['crypto_primitives.sha256']);

  const errorSymbols = output.symbols.filter((s) => s.kind === 'error');
  assert.equal(errorSymbols.length, emitContext.errors.length);
  for (const err of emitContext.errors) {
    const macro = emitContext.cErrorMacro(err);
    const sym = errorSymbols.find((s) => s.name === macro);
    assert.ok(sym, `缺少错误码符号：${macro}`);
    assert.deepEqual(sym.error, { module: 'crypto_primitives', cMacro: macro, code: -(emitContext.moduleBase + err.value) });
    assert.deepEqual(sym.bindings, [{ id: 'c', name: macro }]);
  }
});

test('v2 API catalog 为 foundation 5 个公开符号补全精确 cAbi/permissions 并输出 11 个全局错误码', (context) => {
  const packageRoot = createPackageRoot({ moduleName: 'foundation', sdkSurface: 'Foundation' });
  context.after(() => removeFixtureRoot(packageRoot));
  const emitContext = makeContext('foundation');
  const abiHeader = join(packageRoot, 'include/ofsn_abi.h');
  const randomHeader = join(packageRoot, 'include/ofsn_random.h');
  const statusHeader = join(packageRoot, 'include/ofsn_status.h');
  writeFileSync(abiHeader, [
    '#include "ofsn_status.h"',
    'ofsn_status_t ofsn_version_get(ofsn_version_t* out_version);',
    'ofsn_status_t ofsn_capability_query(ofsn_capability_t capability, ofsn_version_t* out_version, int32_t* out_supported);',
  ].join('\n') + '\n', 'utf8');
  writeFileSync(randomHeader, [
    '#include "ofsn_status.h"',
    'ofsn_status_t ofsn_random_fill(uint8_t* out, uint64_t out_len);',
  ].join('\n') + '\n', 'utf8');
  writeFileSync(statusHeader, [
    ...emitContext.foundationGlobalErrors.map((err) => `#define ${err.name} ${err.code}`),
    'const char* ofsn_status_message_get(ofsn_status_t status);',
    'const char* ofsn_status_name_get(ofsn_status_t status);',
  ].join('\n') + '\n', 'utf8');

  const output = writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'module-delivery',
    packageIdentity,
    emitContext,
    bindings: [
      { id: 'c:foundation:ofsn_abi.h', language: 'c', format: 'header', entry: 'include/ofsn_abi.h', moduleName: 'foundation' },
      { id: 'c:foundation:ofsn_random.h', language: 'c', format: 'header', entry: 'include/ofsn_random.h', moduleName: 'foundation' },
      { id: 'c:foundation:ofsn_status.h', language: 'c', format: 'header', entry: 'include/ofsn_status.h', moduleName: 'foundation' },
    ],
  });

  assertAllDocumentsMatchV2SchemaAndBudget(packageRoot);
  const byCSymbol = new Map(
    output.symbols.filter((s) => s.kind === 'method').map((s) => [s.cAbi?.cSymbol, s]),
  );
  assert.deepEqual([...byCSymbol.keys()].sort(), [
    'ofsn_capability_query',
    'ofsn_random_fill',
    'ofsn_status_message_get',
    'ofsn_status_name_get',
    'ofsn_version_get',
  ]);
  for (const sym of byCSymbol.values()) {
    assert.deepEqual(sym.permissions, { requires: { all: [] } });
    assert.equal(sym.cAbi.contextParameterIndex, null);
    assert.equal(sym.cAbi.asyncKind, 'sync');
  }
  assert.equal(byCSymbol.get('ofsn_version_get').cAbi.header, 'include/ofsn_abi.h');
  assert.equal(byCSymbol.get('ofsn_capability_query').cAbi.header, 'include/ofsn_abi.h');
  assert.equal(byCSymbol.get('ofsn_random_fill').cAbi.header, 'include/ofsn_random.h');
  assert.equal(byCSymbol.get('ofsn_status_message_get').cAbi.header, 'include/ofsn_status.h');
  assert.equal(byCSymbol.get('ofsn_status_name_get').cAbi.header, 'include/ofsn_status.h');
  assert.equal(byCSymbol.get('ofsn_version_get').cAbi.prototype, 'ofsn_status_t ofsn_version_get(ofsn_version_t* out_version);');
  assert.deepEqual(byCSymbol.get('ofsn_random_fill').cAbi.parameters.map((p) => [p.name, p.direction, p.abiKind, p.marshalKind]), [
    ['out', 'out', 'pointer', 'pointer'],
    ['outLen', 'in', 'scalar', 'scalar'],
  ]);
  assert.deepEqual(byCSymbol.get('ofsn_status_name_get').cAbi.returns, { abiKind: 'string', cDecls: ['const char*'] });
  assert.deepEqual(byCSymbol.get('ofsn_capability_query').cAbi.parameters.map((p) => p.direction), ['in', 'out', 'out']);

  const globalErrors = output.symbols.filter((s) => s.kind === 'error');
  assert.equal(globalErrors.length, 11);
  assert.deepEqual(globalErrors.find((s) => s.name === 'OFSN_OK')?.error, { module: 'foundation', cMacro: 'OFSN_OK', code: 0 });
  assert.deepEqual(globalErrors.find((s) => s.name === 'OFSN_ERR_INTERNAL')?.error, { module: 'foundation', cMacro: 'OFSN_ERR_INTERNAL', code: -999 });
  assert.equal(globalErrors.every((s) => s.bindings.some((b) => b.id === 'c:foundation:ofsn_status.h')), true);
});

test('v2 API catalog 完整内联 filesystem_io 权限 select、资源配对、async 与 app_shell deferred 7 符号及 numeric out 参数', (context) => {
  // 1. filesystem_io: requires.select + resource create/destroy/use + async + 错误码
  const fsCtx = makeContext('filesystem_io');
  const fsRoot = createPackageRoot({ moduleName: 'filesystem_io', sdkSurface: fsCtx.sdkSurface });
  context.after(() => removeFixtureRoot(fsRoot));
  writeFileSync(join(fsRoot, 'include/ofsn_filesystem_io.h'), headerWithErrorDefines(fsCtx), 'utf8');
  const fsOut = writePackageApiCatalog({
    packageRoot: fsRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'filesystem_io',
    sdkSurface: fsCtx.sdkSurface,
    emitContext: fsCtx,
    bindings: bindings({ moduleName: 'filesystem_io', sdkSurface: fsCtx.sdkSurface }),
  });
  assertAllDocumentsMatchV2SchemaAndBudget(fsRoot);

  const openSync = fsOut.symbols.find((s) => s.cAbi?.cSymbol === 'ofsn_file_sync_open');
  assert.equal(openSync.cAbi.contextParameterIndex, 0);
  assert.equal(openSync.permissions?.authorizationRoute, 'managed_r1');
  assert.deepEqual(openSync.permissions?.requires.all, ['filesystem.grant_valid']);
  assert.equal(openSync.permissions?.requires.select?.parameter, 'request');
  assert.equal(openSync.permissions?.requires.select?.field, 'mode');
  assert.ok(openSync.permissions?.requires.select?.cases.some((c) => c.value === 'r' && c.all[0] === 'filesystem.read'));
  assert.equal(openSync.cAbi.resourceLifecycle?.role, 'create');
  assert.equal(openSync.cAbi.resourceLifecycle?.destroyCSymbol, 'ofsn_file_close');

  const asyncRead = fsOut.symbols.find((s) => s.cAbi?.cSymbol === 'ofsn_file_async_read');
  assert.equal(asyncRead.cAbi.asyncKind, 'async');
  assert.equal(asyncRead.cAbi.deferredSymbols, undefined);
  assert.equal(
    asyncRead.cAbi.prototype,
    'ofsn_status_t ofsn_file_async_read(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, ofsn_file_async_read_operation_t** out_operation);',
  );
  assert.deepEqual(asyncRead.cAbi.returns, {
    abiKind: 'bytes',
    cDecls: ['ofsn_file_async_read_operation_t** out_operation'],
  });
  assert.deepEqual(asyncRead.cAbi.operationSymbols, {
    handleType: 'ofsn_file_async_read_operation_t',
    stateType: 'ofsn_filesystem_io_operation_state_t',
    poll: 'ofsn_file_async_read_operation_poll',
    take: 'ofsn_file_async_read_operation_take_bytes',
    cancel: 'ofsn_file_async_read_operation_cancel',
    destroy: 'ofsn_file_async_read_operation_destroy',
    resultKind: 'bytes',
  });

  const handleClose = fsOut.symbols.find((s) => s.cAbi?.cSymbol === 'ofsn_file_handle_close');
  assert.equal(handleClose.cAbi.resourceLifecycle?.role, 'destroy');
  assert.equal(handleClose.cAbi.resourceLifecycle?.cType, 'ofsn_file_t');

  const handleRead = fsOut.symbols.find((s) => s.cAbi?.cSymbol === 'ofsn_file_handle_read');
  assert.equal(handleRead.cAbi.resourceLifecycle?.role, 'use');
  assert.equal(handleRead.cAbi.resourceLifecycle?.resource, 'FileHandleRef');

  const fileHandleRes = fsOut.symbols.find((s) => s.kind === 'resource' && s.name === 'FileHandle');
  assert.ok(fileHandleRes?.resource);
  assert.equal(fileHandleRes.resource.cType, 'ofsn_file_t');
  assert.equal(fileHandleRes.resource.cTag, 'ofsn_file');
  assert.deepEqual(fileHandleRes.resource.createCSymbols, ['ofsn_file_open', 'ofsn_file_sync_open']);
  assert.equal(fileHandleRes.resource.destroyCSymbol, 'ofsn_file_close');
  assert.equal(fileHandleRes.resource.ownerCleanupCSymbol, 'ofsn_filesystem_io_owner_cleanup');

  // 2. app_shell: deferred 同步/异步双投影与完整 7 个 deferredSymbols
  const appRoot = createPackageRoot({ moduleName: 'app_shell', sdkSurface: 'AppShell' });
  context.after(() => removeFixtureRoot(appRoot));
  const appCtx = makeContext('app_shell');
  writeFileSync(join(appRoot, 'include/ofsn_app_shell.h'), headerWithErrorDefines(appCtx), 'utf8');
  const appOut = writePackageApiCatalog({
    packageRoot: appRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'app_shell',
    sdkSurface: 'AppShell',
    emitContext: appCtx,
    bindings: bindings({ moduleName: 'app_shell', sdkSurface: 'AppShell' }),
  });
  assertAllDocumentsMatchV2SchemaAndBudget(appRoot);
  const clipSync = appOut.symbols.find((s) => s.kind === 'method' && s.name === 'readText');
  const clipAsync = appOut.symbols.find((s) => s.kind === 'method' && s.name === 'readTextAsync');
  assert.equal(clipSync.cAbi.asyncKind, 'sync');
  assert.equal(clipSync.cAbi.deferredSymbols, undefined);
  assert.equal(clipAsync.cAbi.asyncKind, 'deferred');
  assert.deepEqual(clipAsync.cAbi.deferredSymbols, {
    start: 'ofsn_clipboard_text_get_operation_start',
    requestTake: 'ofsn_clipboard_text_get_operation_request_take',
    complete: 'ofsn_clipboard_text_get_operation_complete',
    poll: 'ofsn_clipboard_text_get_operation_poll',
    take: 'ofsn_clipboard_text_get_operation_take',
    cancel: 'ofsn_clipboard_text_get_operation_cancel',
    destroy: 'ofsn_clipboard_text_get_operation_destroy',
  });

  // 3. numeric: explicitOutParams 纳入 parameters 且方向为 out
  const numRoot = createPackageRoot({ moduleName: 'numeric', sdkSurface: 'Numeric' });
  context.after(() => removeFixtureRoot(numRoot));
  const numCtx = makeContext('numeric');
  writeFileSync(join(numRoot, 'include/ofsn_numeric.h'), headerWithErrorDefines(numCtx), 'utf8');
  const numOut = writePackageApiCatalog({
    packageRoot: numRoot,
    surfaceKind: 'package',
    packageIdentity,
    moduleName: 'numeric',
    sdkSurface: 'Numeric',
    emitContext: numCtx,
    bindings: bindings({ moduleName: 'numeric', sdkSurface: 'Numeric' }),
  });
  assertAllDocumentsMatchV2SchemaAndBudget(numRoot);
  const binExec = numOut.symbols.find((s) => s.cAbi?.cSymbol === 'ofsn_numeric_binary_execute');
  const outParams = binExec.cAbi.parameters.filter((p) => p.direction === 'out');
  assert.deepEqual(outParams.map((p) => [p.name, p.cName, p.abiKind]), [
    ['type', 'out_type', 'scalar'],
    ['payload', 'out_payload', 'scalar'],
  ]);
});

test('v2 OFSTD 14 单元组合包根 base.api.json 恒定 < 20 KiB 且所有分片 <= 32 KiB 并覆盖全部错误码', (context) => {
  const emitContexts = makeCompositionContexts();
  const identity = { name: '@openfsn/ofstd', version: '3.0.0' };
  const packageExports = { '.': { types: './Foundation.d.ts', default: './Foundation.js' } };
  const bindingList = [];
  for (const emitContext of emitContexts) {
    const mod = emitContext.moduleName;
    const entry = mod === 'foundation'
      ? { declaration: 'Foundation.d.ts', runtime: 'Foundation.js' }
      : { declaration: `units/${mod}/${emitContext.sdkSurface}.d.ts`, runtime: `units/${mod}/${emitContext.sdkSurface}.js` };
    if (mod !== 'foundation') packageExports[`./${mod}`] = { types: `./${entry.declaration}`, import: `./${entry.runtime}` };
    bindingList.push(
      { id: `ts:${mod}`, language: 'typescript', format: 'declarations', entry: entry.declaration, declaration: entry.declaration, moduleName: mod },
      { id: `js:${mod}`, language: 'javascript', format: 'esm', entry: entry.runtime, declaration: entry.declaration, moduleName: mod },
      { id: `c:${mod}`, language: 'c', format: 'header', entry: `include/ofsn_${mod}.h`, moduleName: mod },
    );
  }
  const packageRoot = createPackageRoot({
    moduleName: 'foundation',
    sdkSurface: 'Foundation',
    identity,
    packageExports,
    files: ['docs/api', 'Foundation.d.ts', 'Foundation.js', 'units', 'include'],
  });
  context.after(() => removeFixtureRoot(packageRoot));
  for (const binding of bindingList) {
    const ctx = emitContexts.find((c) => c.moduleName === binding.moduleName);
    if (binding.language === 'c') {
      const path = join(packageRoot, binding.entry);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, headerWithErrorDefines(ctx), 'utf8');
    } else {
      writeScriptBindingFixture(packageRoot, ctx, binding);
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

  const stats = assertAllDocumentsMatchV2SchemaAndBudget(packageRoot);
  assert.ok(stats.rootBytes < 20 * 1024, `OFSTD 根 base.api.json 必须 < 20 KiB，实际 ${stats.rootBytes}`);
  assert.ok(stats.fragmentCount > 0, 'OFSTD 必须触发自动分片');
  assert.equal(output.catalog.symbols.length, 0);
  const loaded = loadPackageApi({ packageRoot });
  assert.equal(loaded.symbols.length, output.symbols.length);
  const expectedErrors = emitContexts.reduce(
    (sum, ctx) => sum + (ctx.errors?.length ?? 0) + (ctx.foundationGlobalErrors?.length ?? 0),
    0,
  );
  assert.equal(loaded.symbols.filter((s) => s.kind === 'error').length, expectedErrors);
});

test('v2 API catalog 全部 79 个 async 方法与真实 C 头文件声明及 operationSymbols 100% 逐字符一致', () => {
  const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
  const packagePlan = loadOfslPackagePlan();
  const asyncModules = [
    'config', 'database', 'filesystem_io', 'filesystem_watch',
    'network_http', 'network_quic', 'network_server', 'network_websocket',
    'network_capability', 'network_dns', 'network_tcp', 'network_udp', 'process',
  ];
  const distBase = resolve(repoRoot, 'dist/windows-x64/dev-3.0.0/openfsn_modules/openfsn');
  const distExists = existsSync(distBase);
  let asyncCount = 0;
  let metadataPayloadCount = 0;
  let nullableJsonCount = 0;

  for (const mod of asyncModules) {
    const meta = registry.modules[mod];
    const failures = [];
    const emitCtx = buildEmitContext({
      idl: JSON.parse(readFileSync(resolve(repoRoot, meta.idl), 'utf8')),
      requestedModuleName: mod,
      sdkSurface: meta.sdkSurface,
      sdkTargetIds: meta.sdkTargets,
      coreBinding: meta.coreBinding,
      packagePlan,
    }, failures);
    assert.deepEqual(failures, []);
    const headerEntry = `include/ofsn_${mod}.h`;
    const cBinding = { id: `c:${mod}:ofsn_${mod}.h`, language: 'c', format: 'header', entry: headerEntry };

    let deliveredHeaderNormalized = null;
    if (distExists) {
      const candidates = [
        join(distBase, `ofsl-${mod.replaceAll('_', '-')}`, headerEntry),
        join(distBase, `ofsl-${mod}`, headerEntry),
        join(distBase, 'ofsl-filesystem', headerEntry),
        join(distBase, 'ofsl-execution', headerEntry),
      ];
      const hdrPath = candidates.find((p) => existsSync(p));
      assert.ok(hdrPath, `dist 存在时必须定位到真实头文件：${mod}/${headerEntry}`);
      deliveredHeaderNormalized = normalizeCDeclaration(stripCommentsOnly(readFileSync(hdrPath, 'utf8')));
    }

    for (const owner of emitCtx.publicOwnerModels) {
      for (const fn of owner.functions ?? []) {
        if (fn.isAsyncOperation !== true || fn.isDeferredOperation === true) continue;
        asyncCount += 1;
        const cAbi = resolveMethodCAbi(emitCtx, fn, [{ id: cBinding.id, name: fn.cSymbol }], [cBinding]);
        assert.equal(cAbi.asyncKind, 'async', fn.cSymbol);
        assert.equal(cAbi.header, headerEntry);
        assert.equal(cAbi.deferredSymbols, undefined);

        const expectedProto = buildOperationStartPrototype({ model: fn.operationModel, cAbi: fn.cAbi });
        assert.equal(cAbi.prototype, expectedProto, `${mod}:${fn.cSymbol} prototype 必须来自 buildOperationStartPrototype`);
        assert.deepEqual(cAbi.returns.cDecls, [`${fn.operationModel.handleType}** out_operation`]);

        const op = cAbi.operationSymbols;
        assert.ok(op, `${fn.cSymbol} 缺少 operationSymbols`);
        assert.equal(op.handleType, fn.operationModel.handleType);
        assert.equal(op.stateType, fn.operationModel.stateType);
        assert.equal(op.poll, fn.operationModel.pollSymbol);
        assert.equal(op.take, fn.operationModel.takeSymbol);
        assert.equal(op.cancel, fn.operationModel.cancelSymbol);
        assert.equal(op.destroy, fn.operationModel.destroySymbol);
        assert.equal(op.resultKind, fn.operationModel.resultKind);

        if (op.resultKind === 'metadata_payload') {
          metadataPayloadCount += 1;
          assert.equal(op.payloadTake, fn.operationModel.payloadTakeSymbol);
        } else {
          assert.equal(op.payloadTake, undefined);
        }
        if (op.resultKind === 'nullable_json') {
          nullableJsonCount += 1;
          assert.equal(op.nullableJson, true);
          assert.equal(cAbi.returns.isOptional, true);
        } else {
          assert.equal(op.nullableJson, undefined);
        }

        const renderedOpHeader = normalizeCDeclaration(
          buildOperationCHeader({ model: fn.operationModel, cAbi: fn.cAbi, includeState: true }),
        );
        assert.ok(renderedOpHeader.includes(normalizeCDeclaration(cAbi.prototype)));
        for (const sym of [op.handleType, op.stateType, op.poll, op.take, op.payloadTake, op.cancel, op.destroy].filter(Boolean)) {
          assert.ok(renderedOpHeader.includes(sym), `${fn.cSymbol} 渲染头缺少 ${sym}`);
        }
        if (deliveredHeaderNormalized) {
          assert.ok(
            deliveredHeaderNormalized.includes(normalizeCDeclaration(cAbi.prototype)),
            `真实交付头 ${headerEntry} 缺失精确声明：${cAbi.prototype}`,
          );
          for (const sym of [op.handleType, op.stateType, op.poll, op.take, op.payloadTake, op.cancel, op.destroy].filter(Boolean)) {
            assert.ok(deliveredHeaderNormalized.includes(sym), `真实交付头 ${headerEntry} 缺失 ${sym}`);
          }
        }

        const syntheticDoc = {
          schemaVersion: 2,
          package: { name: '@openfsn/async-verify', version: '3.0.0' },
          bindings: [cBinding],
          symbols: [{
            id: `ofsl:${mod}:method:${owner.owner}:${fn.method}:${fn.cSymbol}`,
            kind: 'method',
            name: fn.method,
            owner: owner.owner,
            cAbi,
            permissions: { requires: { all: [] } },
            bindings: [{ id: cBinding.id, name: fn.cSymbol }],
          }],
          includes: [],
        };
        assert.equal(validateJsonBySchema({ schema: schemaV2, data: syntheticDoc, label: fn.cSymbol }).ok, true);
        const runtimeRes = validatePackageApi(syntheticDoc, { packageMetadata: syntheticDoc.package });
        assert.equal(runtimeRes.valid, true, JSON.stringify(runtimeRes.errors));
      }
    }
  }

  assert.equal(asyncCount, 79, `全仓 async 方法数量应为 79，实际为 ${asyncCount}`);
  assert.equal(metadataPayloadCount, 10);
  assert.equal(nullableJsonCount, 3);
});

test('verify-v3-native-api-check 硬门禁精确拦截 prototype 失配、foundation 错指头与缺失 operationSymbols', (context) => {
  const pkgRoot = createPackageRoot({ moduleName: 'foundation', sdkSurface: 'Foundation' });
  context.after(() => removeFixtureRoot(pkgRoot));
  const pkgDir = join(pkgRoot, 'gate1-check');
  mkdirSync(join(pkgDir, 'include'), { recursive: true });
  mkdirSync(join(pkgDir, 'docs/api'), { recursive: true });

  const manifest = { name: '@openfsn/ofsl-gate1-fixture', version: '3.0.0' };
  writeFileSync(join(pkgDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  writeFileSync(join(pkgDir, 'include/ofsn_abi.h'), [
    '#include "ofsn_status.h"',
    'ofsn_status_t ofsn_version_get(ofsn_version_t* out_version);',
  ].join('\n') + '\n', 'utf8');
  writeFileSync(join(pkgDir, 'include/ofsn_status.h'), 'const char* ofsn_status_name_get(ofsn_status_t status);\n', 'utf8');
  writeFileSync(join(pkgDir, 'include/ofsn_demo.h'), [
    'typedef struct ofsn_demo_run_operation_t ofsn_demo_run_operation_t;',
    'typedef enum ofsn_demo_operation_state_t { OFSN_DEMO_OPERATION_PENDING = 0 } ofsn_demo_operation_state_t;',
    'ofsn_status_t ofsn_demo_run(const uint8_t* req, uint64_t req_len, ofsn_demo_run_operation_t** out_operation);',
    'ofsn_status_t ofsn_demo_run_operation_poll(ofsn_demo_run_operation_t* op, ofsn_demo_operation_state_t* out_state);',
    'ofsn_status_t ofsn_demo_run_operation_take_bytes(ofsn_demo_run_operation_t* op, uint8_t* out, uint64_t cap, uint64_t* len);',
    'ofsn_status_t ofsn_demo_run_operation_cancel(ofsn_demo_run_operation_t* op);',
    'ofsn_status_t ofsn_demo_run_operation_destroy(ofsn_demo_run_operation_t* op);',
    'ofsn_status_t ofsn_demo_def(const uint8_t* req, uint64_t req_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);',
    'ofsn_status_t ofsn_demo_def_operation_start(uint64_t a, uint64_t b, uint64_t c, uint64_t d, const uint8_t* req, uint64_t req_len, void** out_op);',
    'ofsn_status_t ofsn_demo_def_operation_request_take(void* op);',
    'ofsn_status_t ofsn_demo_def_operation_complete(void* op);',
    'ofsn_status_t ofsn_demo_def_operation_poll(void* op);',
    'ofsn_status_t ofsn_demo_def_operation_take(void* op);',
    'ofsn_status_t ofsn_demo_def_operation_cancel(void* op);',
    'ofsn_status_t ofsn_demo_def_operation_destroy(void* op);',
  ].join('\n') + '\n', 'utf8');

  const validDoc = {
    schemaVersion: 2,
    package: manifest,
    bindings: [
      { id: 'c:abi', language: 'c', format: 'header', entry: 'include/ofsn_abi.h' },
      { id: 'c:status', language: 'c', format: 'header', entry: 'include/ofsn_status.h' },
      { id: 'c:demo', language: 'c', format: 'header', entry: 'include/ofsn_demo.h' },
    ],
    symbols: [
      {
        id: 'ofsl:foundation:method:foundation.Status:name:ofsn_status_name_get',
        kind: 'method',
        name: 'name',
        owner: 'foundation.Status',
        cAbi: {
          cSymbol: 'ofsn_status_name_get',
          header: 'include/ofsn_status.h',
          prototype: 'const char* ofsn_status_name_get(ofsn_status_t status);',
          contextParameterIndex: null,
          parameters: [{ name: 'status', cName: 'status', direction: 'in', cDecls: ['ofsn_status_t status'], abiKind: 'scalar', logicalType: 'status' }],
          returns: { abiKind: 'string', cDecls: ['const char*'] },
          asyncKind: 'sync',
        },
        permissions: { requires: { all: [] } },
        bindings: [{ id: 'c:status', name: 'ofsn_status_name_get' }],
      },
      {
        id: 'ofsl:demo:method:demo.Runner:run:ofsn_demo_run',
        kind: 'method',
        name: 'run',
        owner: 'demo.Runner',
        cAbi: {
          cSymbol: 'ofsn_demo_run',
          header: 'include/ofsn_demo.h',
          prototype: 'ofsn_status_t ofsn_demo_run(const uint8_t* req, uint64_t req_len, ofsn_demo_run_operation_t** out_operation);',
          contextParameterIndex: null,
          parameters: [{ name: 'req', cName: 'req', direction: 'in', cDecls: ['const uint8_t* req', 'uint64_t req_len'], abiKind: 'bytes', logicalType: 'bytes' }],
          returns: { abiKind: 'bytes', cDecls: ['ofsn_demo_run_operation_t** out_operation'] },
          asyncKind: 'async',
          operationSymbols: {
            handleType: 'ofsn_demo_run_operation_t',
            stateType: 'ofsn_demo_operation_state_t',
            poll: 'ofsn_demo_run_operation_poll',
            take: 'ofsn_demo_run_operation_take_bytes',
            cancel: 'ofsn_demo_run_operation_cancel',
            destroy: 'ofsn_demo_run_operation_destroy',
            resultKind: 'bytes',
          },
        },
        permissions: { requires: { all: [] } },
        bindings: [{ id: 'c:demo', name: 'ofsn_demo_run' }],
      },
      {
        id: 'ofsl:demo:method:demo.Runner:defAsync:ofsn_demo_def',
        kind: 'method',
        name: 'defAsync',
        owner: 'demo.Runner',
        cAbi: {
          cSymbol: 'ofsn_demo_def',
          header: 'include/ofsn_demo.h',
          prototype: 'ofsn_status_t ofsn_demo_def(const uint8_t* req, uint64_t req_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);',
          contextParameterIndex: null,
          parameters: [{ name: 'req', cName: 'req', direction: 'in', cDecls: ['const uint8_t* req', 'uint64_t req_len'], abiKind: 'bytes', logicalType: 'bytes' }],
          returns: { abiKind: 'bytes', cDecls: ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len'] },
          asyncKind: 'deferred',
          deferredSymbols: {
            start: 'ofsn_demo_def_operation_start',
            requestTake: 'ofsn_demo_def_operation_request_take',
            complete: 'ofsn_demo_def_operation_complete',
            poll: 'ofsn_demo_def_operation_poll',
            take: 'ofsn_demo_def_operation_take',
            cancel: 'ofsn_demo_def_operation_cancel',
            destroy: 'ofsn_demo_def_operation_destroy',
          },
        },
        permissions: { requires: { all: [] } },
        bindings: [{ id: 'c:demo', name: 'ofsn_demo_def' }],
      },
    ],
    includes: [],
  };

  const runCheck = (doc) => {
    writeFileSync(join(pkgDir, 'docs/api/base.api.json'), `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
    const failures = [];
    validateApiV2(
      { dirName: 'gate1-check', pkgDir, manifest },
      (tag, msg) => failures.push(`[${tag}] ${msg}`),
      { walkFiles: () => [{ relPath: 'base.api.json', size: 1024 }], maxApiFileBytes: 40 * 1024 },
    );
    return failures;
  };

  assert.deepEqual(runCheck(validDoc), []);

  // 负例 1：foundation ofsn_status_name_get 错指 include/ofsn_abi.h（即便有 #include "ofsn_status.h" 也必须拦截）
  const wrongHeader = structuredClone(validDoc);
  wrongHeader.symbols[0].cAbi.header = 'include/ofsn_abi.h';
  assert.ok(runCheck(wrongHeader).some((msg) => msg.includes('ofsn_status_name_get') && msg.includes('include/ofsn_abi.h')));

  // 负例 2：async prototype 错写为同步声明
  const wrongProto = structuredClone(validDoc);
  wrongProto.symbols[1].cAbi.prototype = 'ofsn_status_t ofsn_demo_run(const uint8_t* req, uint64_t req_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);';
  assert.ok(runCheck(wrongProto).some((msg) => msg.includes('ofsn_demo_run') && msg.includes('未精确存在于')));

  // 负例 3：async operationSymbols 引用不存在的头文件符号
  const missingOpSym = structuredClone(validDoc);
  missingOpSym.symbols[1].cAbi.operationSymbols.cancel = 'ofsn_demo_run_operation_missing_cancel';
  assert.ok(runCheck(missingOpSym).some((msg) => msg.includes('ofsn_demo_run_operation_missing_cancel')));

  // 负例 4：deferred deferredSymbols 引用不存在的头文件符号
  const missingDefSym = structuredClone(validDoc);
  missingDefSym.symbols[2].cAbi.deferredSymbols.complete = 'ofsn_demo_def_operation_missing_complete';
  assert.ok(runCheck(missingDefSym).some((msg) => msg.includes('ofsn_demo_def_operation_missing_complete')));
});
