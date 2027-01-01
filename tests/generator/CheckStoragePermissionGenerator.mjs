#!/usr/bin/env node
// @aiep ofsl-zero-trust-permission-runtime-closure-plan#generator-glue
// @aiep ofsl-zero-trust-permission-runtime-closure-plan#feature/generator-glue
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  resolveModuleIdlPath,
  resolveModuleSdkSurface,
  resolveModuleSdkTargetIds,
} from '../../scripts/generator/load-sdk-targets.mjs';
import { loadIdl } from '../../scripts/generator/lib/load-idl.mjs';
import { resolve } from 'node:path';
import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

function buildStorageEmitContext(idl, requestedTargets = null) {
  const failures = [];
  const emitContext = buildEmitContext(
    {
      idl,
      requestedModuleName: 'storage',
      sdkSurface: resolveModuleSdkSurface('storage', failures),
      sdkTargetIds: requestedTargets ?? resolveModuleSdkTargetIds('storage', failures),
      coreBinding: 'generated_core_anchor',
      deliveryProfile: 'test_fixture',
    },
    failures,
  );
  assert.deepEqual(failures, [], `buildEmitContext failures: ${failures.join('\n')}`);
  return emitContext;
}

function loadLiveStorageIdl() {
  const failures = [];
  const idlPath = resolveModuleIdlPath('storage', failures);
  const idl = loadIdl(idlPath, failures);
  assert.ok(idl, `live Storage V2 IDL must enter current Generator lowering: ${failures.join('\n')}`);
  assert.deepEqual(failures, []);
  return idl;
}

function renderStorageTemplate(templatePath, requestedTargets = null) {
  return renderTemplate(templatePath, buildStorageEmitContext(storageFixture(), requestedTargets), []);
}

function findFunction(emitContext, name) {
  const fn = emitContext.functions.find((item) => item.name === name);
  assert.ok(fn, `missing function ${name}`);
  return fn;
}

function storageFixture() {
  const operation = (name, params, returns, requires, verb, subject = 'storage') => ({
    params,
    returns,
    errors: [],
    action: 'move',
    exposure: 'portable_api',
    publicOwner: 'storage.Storage',
    publicSubject: subject,
    publicVerb: verb,
    publicMethod: name,
    cSymbol: `ofsn_${subject}_${verb}`,
    generatedCoreAnchor: `ofsl::storage::${name}`,
    attributes: { async: false, requires, thread_safe: true },
  });
  const input = (name, type) => ({ name, type: { type } });
  return {
    encoding: { composite: 'utf8_json' },
    errors: { values: [] },
    idlVersion: '2.0.0',
    module: 'storage',
    namespace: 'ofsl.storage',
    types: {
      Storage: {
        kind: 'resource',
        action: 'move',
        exposure: 'portable_api',
        publicOwner: 'storage.Storage',
        resourceCapability: 'linearized',
        threadSafe: true,
        lifecycle: { create: 'createStorage', destroy: 'destroyStorage' },
      },
    },
    services: {
      StorageService: {
        lifecycle: { create: true, destroy: true },
        functions: {
          createStorage: {
            ...operation('createStorage', [], { type: 'Storage' }, [], 'create'),
            resource_result: { relation: 'independent', dependencies: [] },
          },
          destroyStorage: {
            ...operation('destroyStorage', [input('storage', 'Storage')], { type: 'void' }, [], 'destroy'),
            publicMethod: 'dispose',
          },
          init: operation('init', [input('storage', 'Storage'), input('payload', 'bytes')], { type: 'bytes' }, ['storage.init'], 'open'),
          stringScalar: operation('stringScalar', [input('value', 'string')], { type: 'int32' }, ['storage.write'], 'write', 'storage_string'),
          stringOut: operation('stringOut', [input('value', 'string')], { type: 'string' }, ['storage.read'], 'read', 'storage_string'),
          touchSession: operation('touchSession', [input('storage', 'Storage')], { type: 'void' }, ['storage.touch'], 'execute', 'storage_session'),
          closeSession: operation('closeSession', [input('storage', 'Storage')], { type: 'void' }, ['storage.session.close'], 'close', 'storage_session'),
        },
      },
    },
  };
}

test('live Storage V2 IDL 进入当前 Generator lowering，权限事实来自正式 IDL', () => {
  const idl = loadLiveStorageIdl();
  assert.equal(idl.idlVersion, '2.0.0');
  assert.deepEqual(idl.services.Storage.functions.create.attributes.requires, ['storage.init']);
});

test('emitContext.cFunctionPrototype 对有 requires 的 storage.init 必须将 context 纳入 canonical ABI 签名', () => {
  const emitContext = buildStorageEmitContext(storageFixture());
  const initFn = findFunction(emitContext, 'init');

  assert.equal(initFn.cAbi.requiresAuth, true);
  assert.equal(
    emitContext.cFunctionPrototype(initFn),
    'ofsn_status_t ofsn_storage_open(const ofsn_context_t* context, ofsn_storage_t* storage, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);',
  );
});

test('c_api/header.ejs 对有 requires 的 storage 函数必须只声明带条件 context 的 canonical 符号', () => {
  const rendered = renderTemplate(
    'generator/templates/c_api/header.ejs',
    buildStorageEmitContext(storageFixture()),
    [],
  );

  assert.match(
    rendered,
    /ofsn_status_t ofsn_storage_open\(const ofsn_context_t\* context, ofsn_storage_t\* storage, const uint8_t\* payload, uint64_t payload_len, uint8_t\* out_buf, uint64_t out_cap, uint64_t\* out_len\);/,
  );
  assert.equal(countLiteral(rendered, 'ofsn_status_t ofsn_storage_open('), 1);
  assert.doesNotMatch(rendered, /ofsn_storage_init_with_auth/);
});

test('c_api_glue.ejs 对有 requires 的 storage.init 必须只生成带条件 context 的 canonical 入口', () => {
  const rendered = renderTemplate(
    'generator/templates/cpp_core/c_api_glue.ejs',
    buildStorageEmitContext(storageFixture()),
    [],
  );

  assert.match(
    rendered,
    /ofsn_status_t ofsn_storage_open\(const ofsn_context_t\* context, ofsn_storage_t\* storage, const uint8_t\* payload, uint64_t payload_len, uint8_t\* out_buf, uint64_t out_cap, uint64_t\* out_len\) \{/,
  );
  assert.doesNotMatch(rendered, /ofsn_storage_init_with_auth/);
  assert.match(rendered, /if \(context == nullptr\) return OFSN_ERR_PERMISSION_DENIED;/);
  assert.match(rendered, /storage\.init/);
  assert.match(rendered, /return OFSN_ERR_PERMISSION_DENIED;/);

  const firstPermissionDenied = rendered.indexOf('return OFSN_ERR_PERMISSION_DENIED;');
  const firstScopeCheck = rendered.indexOf('storage.init');
  const firstCoreCall = rendered.indexOf('ofsl::storage::init(context, storage,');
  assert.notEqual(firstPermissionDenied, -1, 'glue should return OFSN_ERR_PERMISSION_DENIED on permission failure');
  assert.notEqual(firstScopeCheck, -1, 'glue should reference the storage.init permission scope');
  assert.notEqual(firstCoreCall, -1, 'glue should still invoke the generated Core anchor after permission checks');
  assert.ok(firstPermissionDenied < firstCoreCall, 'permission denial path must happen before Core call');
  assert.ok(firstScopeCheck < firstCoreCall, 'scope check must happen before Core call');
});

test('requires 的 storage bytes 入口必须只定义一次 canonical auth 符号', () => {
  const emitContext = buildStorageEmitContext(storageFixture());
  const init = findFunction(emitContext, 'init');

  assert.equal(init.cAbi.requiresAuth, true);
  assertRequiresSingleEntry(init);
});

for (const name of ['stringScalar', 'stringOut', 'serviceSessionProbe', 'touchSession', 'closeSession']) {
  test(`requires 的 ${name} carrier 必须共享唯一 canonical auth 规则`, () => {
    const context = buildPermissionCarrierContext();
    const fn = findFunction(context, name);

    assert.equal(fn.cAbi.requiresAuth, true, `${name} 必须是 requires 函数`);
    assertRequiresSingleEntry(fn);
  });
}

test('publicOwner 仅分组 SDK，canonical C ABI 只投影 context 与显式参数', () => {
  const context = buildPermissionCarrierContext();
  const cases = [
    ['stringScalar', 'permissioncarrier.PermissionCarrier'],
    ['serviceSessionProbe', 'permissioncarrier.PermissionCarrier'],
    ['touchSession', 'permissioncarrier.Session'],
  ];

  for (const [name, publicOwner] of cases) {
    const fn = findFunction(context, name);
    const expectedParams = [
      ...(fn.cAbi.requiresAuth ? ['const ofsn_context_t* context'] : []),
      ...fn.cAbi.params.flatMap((param) => param.cDecls),
      ...fn.cAbi.returns.cDecls,
    ];

    assert.equal(fn.publicOwner, publicOwner, `${name} SDK owner 分类必须保持明确`);
    assert.deepEqual(fn.cAbi.prototypeParams, expectedParams,
      `${name} canonical C ABI 仅允许 context 与显式 IDL 参数，禁止隐式注入 owner handle`);
  }
});

test('resource create/destroy 清理生命周期无 requires 时 canonical 符号省略 context', () => {
  const context = buildPermissionCarrierContext();
  const createSession = findFunction(context, 'createSession');
  const destroySession = findFunction(context, 'destroySession');

  assert.equal(createSession.cAbi.requiresAuth, false);
  assertRequiresSingleEntry(createSession);
  assert.equal(destroySession.cAbi.requiresAuth, false);
  assertRequiresSingleEntry(destroySession);
});

function buildPermissionCarrierContext() {
  const failures = [];
  const context = buildEmitContext({
    idl: permissionCarrierFixture(),
    requestedModuleName: 'permissioncarrier',
    sdkSurface: 'PermissionCarrier',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
  }, failures);
  assert.ok(context, 'permission carrier fixture 必须成功建立 context');
  assert.deepEqual(failures, [], 'permission carrier fixture 本身不得产生 Generator 错误');
  return context;
}

test('空 requires 的 synthetic fixture 不得生成 context 参数', () => {
  const synthetic = storageFixture();
  synthetic.services.StorageService.functions.noAuthProbe = {
    action: 'move',
    exposure: 'portable_api',
    publicOwner: 'storage.Storage',
    publicSubject: 'storage_probe',
    publicVerb: 'get',
    publicMethod: 'noAuthProbe',
    cSymbol: 'ofsn_storage_probe_get',
    generatedCoreAnchor: 'ofsl::storage::noAuthProbe',
    attributes: {
      async: false,
      requires: [],
    },
    errors: [],
    params: [
      {
        name: 'storage',
        type: {
          type: 'Storage',
        },
      },
      {
        name: 'payload',
        type: {
          ownership: 'borrow',
          type: 'bytes',
        },
      },
    ],
    returns: {
      ownership: 'caller',
      type: 'bytes',
    },
  };

  const emitContext = buildStorageEmitContext(synthetic);
  const noAuthProbe = findFunction(emitContext, 'noAuthProbe');

  assert.equal(
    emitContext.cFunctionPrototype(noAuthProbe),
    'ofsn_status_t ofsn_storage_probe_get(ofsn_storage_t* storage, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);',
  );
  assert.doesNotMatch(emitContext.cFunctionPrototype(noAuthProbe), /\bcontext\b/);
});

test('cpp_sdk 对有 requires 的 storage 函数必须逐操作接收 context 且不得保存借用指针', () => {
  const emitContext = buildStorageEmitContext(storageFixture());
  const init = findFunction(emitContext, 'init');
  const failures = [];
  const renderedAll = renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: 'dist/cpp_sdk/storage/Storage.hpp',
    outputPath: resolve(process.cwd(), 'dist/cpp_sdk/storage/Storage.hpp'),
  }, emitContext, failures).map((item) => item.text).join('\n');
  assert.deepEqual(failures, []);

  assert.match(init.cAbi.sdk.cppParamList, /(?:OfslContext|ofsn_context_t)[^,]*\bcontext\b/u);
  assert.match(init.cAbi.sdk.cppBody, /ofsn_storage_open\(context\.nativeHandle\(\),\s*handle_,/u);
  assert.match(renderedAll, /init\([^)]*\bcontext\b[^)]*,/u);
  assert.match(renderedAll, /(?:OfslContext|ofsn_context_t)/u);
  assert.doesNotMatch(renderedAll, /setPermissionContext|auth_|owner_state_->context/u);
  assert.match(renderedAll, /callBytesOutput\("storage",[\s\S]*ofsn_storage_open\(context\.nativeHandle\(\),\s*handle_,\s*ofsl_payload_buf_, ofsl_payload_len_, b_, c_, l_\)/u);
});

test('ts_sdk 对 requires 的 storage 必须逐操作接收 OfslContext 并走 canonical C 入口', () => {
  const emitContext = buildStorageEmitContext(storageFixture());
  const init = findFunction(emitContext, 'init');
  const tsOwnerInit = emitContext.tsSdkOwnerParts
    .flatMap((part) => part.functions)
    .find((fn) => fn.name === 'init');
  assert.ok(tsOwnerInit, 'V2 Storage owner shard 必须保留 init 方法投影');
  const ownerPart = emitContext.tsSdkOwnerParts.find((part) => part.functions.some((fn) => fn.name === 'init'));
  assert.ok(ownerPart, 'V2 Storage.init 必须保留在实际 owner shard 中');
  const rendered = renderTemplate(
    'generator/templates/ts_sdk/sdk-owner.ejs',
    { ...emitContext, tsSdkOwnerPart: ownerPart },
    [],
  );

  assert.match(
    rendered,
    /\bOfslContext\b/,
    'TS/WASM storage SDK 必须使用受 wasm 实例约束的 OfslContext 参数类型。',
  );
  assert.match(tsOwnerInit.sdkSignatureModel.tsParamList, /^context: OfslContext,/u,
    'TS SDK 敏感方法必须以公开 context 参数开始');
  assert.equal(init.cAbi.prototypeParams[0], 'const ofsn_context_t* context');
  assert.equal(init.cAbi.prototypeParams[1], 'ofsn_storage_t* storage',
    'TS/WASM C ABI 中 resource owner 紧随 context');
  assert.match(init.cAbi.sdk.v2WasmBody,
    /callNoHandle\('ofsn_storage_open', \[context,\s*this\.liveHandle,/u,
    'TS SDK 必须把受实例校验的 context 对象和 owner 顺序交给 canonical runtime');
  assert.doesNotMatch(init.cAbi.sdk.v2WasmBody, /callNoHandle\('ofsn_storage_open', \[this\.liveHandle,\s*context,/u,
    'TS/WASM 不得把 resource owner 放在 context 前');
  assert.doesNotMatch(rendered, /this\.auth\b|setPermissionContext/u,
    'TS resource owner 不得保存借用 context 或提供隐藏绑定 setter');
});

test('wasm exports 对 requires 的 storage 必须导出 canonical 符号与 context runtime', () => {
  const rendered = renderStorageTemplate('generator/templates/wasm/exports.cmake.ejs');

  assert.match(rendered, /"_ofsn_storage_open"/);
  assert.doesNotMatch(rendered, /"_ofsn_storage_init_with_auth"/);
  assert.match(rendered, /"_ofsn_context_create_from_json"/);
  assert.match(rendered, /"_ofsn_context_destroy"/);
  assert.match(rendered, /"_ofsn_context_has_permission"/);
});

function assertRequiresSingleEntry(fn) {
  const body = fn.cAbi.glueBody;
  const signature = fn.cAbi.prototype.replace(/;$/, '');
  const params = signature.match(/\((.*)\)$/u)?.[1]?.split(',').map((param) => param.trim()) ?? [];
  const hasContextParameter = params.some((param) => param === 'const ofsn_context_t* context');
  assert.equal(hasContextParameter, fn.cAbi.requiresAuth, `${fn.name} context 参数必须仅由 requires 条件决定`);
  if (fn.cAbi.requiresAuth) assert.equal(params[0], 'const ofsn_context_t* context', `${fn.name} context 必须位于绝对参数 0`);
  assert.equal(countLiteral(body, `${signature} {`), 1, `${fn.name} canonical 定义必须恰好一次`);
  assert.doesNotMatch(signature, /_with_auth\b/, `${fn.name} 不得保留兼容 C 符号`);
  assert.doesNotMatch(body, /_with_auth\b/, `${fn.name} glue 不得生成兼容 C 符号`);
}

function permissionCarrierFixture() {
  const requires = ['permissioncarrier.use'];
  const fn = (params, returns, fnRequires, subject, verb, publicMethod, publicOwner) => ({
    params,
    returns,
    errors: [],
    action: 'move',
    exposure: 'portable_api',
    publicOwner,
    publicSubject: subject,
    publicVerb: verb,
    publicMethod,
    cSymbol: `ofsn_${subject}_${verb}`,
    generatedCoreAnchor: `ofsl::permissioncarrier::${publicMethod}`,
    ...(publicMethod === 'create' ? { resource_result: { relation: 'independent', dependencies: [] } } : {}),
    attributes: { async: false, requires: fnRequires },
  });
  const input = (name, type) => ({ name, type: { type } });
  const output = (name, type) => ({ name, direction: 'out', type: { type } });
  return {
    encoding: { composite: 'utf8_json' },
    errors: { values: [] },
    idlVersion: '2.0.0',
    module: 'permissioncarrier',
    namespace: 'ofsl.permissioncarrier',
    types: {
      Session: {
        kind: 'resource', action: 'move', exposure: 'portable_api',
        publicOwner: 'permissioncarrier.Session', resourceCapability: 'linearized', threadSafe: true,
        lifecycle: { create: 'createSession', destroy: 'destroySession' },
      },
    },
    services: {
      PermissionCarrier: {
        lifecycle: { create: true, destroy: true },
        functions: {
          createSession: fn([], { type: 'Session' }, [], 'session', 'create', 'create', 'permissioncarrier.Session'),
          destroySession: fn([input('session', 'Session')], { type: 'void' }, [], 'session', 'destroy', 'dispose', 'permissioncarrier.Session'),
          closeSession: fn([input('session', 'Session')], { type: 'void' }, requires, 'session', 'close', 'close', 'permissioncarrier.Session'),
          stringScalar: fn([input('text', 'string')], { type: 'int32' }, requires, 'permissioncarrier_string_scalar', 'read', 'stringScalar', 'permissioncarrier.PermissionCarrier'),
          stringOut: fn([input('text', 'string'), output('count', 'int32')], { type: 'void' }, requires, 'permissioncarrier_string_out', 'read', 'stringOut', 'permissioncarrier.PermissionCarrier'),
          serviceSessionProbe: fn(
            [input('session', 'Session'), input('payload', 'bytes')],
            { type: 'void' },
            requires,
            'permissioncarrier_service_session',
            'write',
            'serviceSessionProbe',
            'permissioncarrier.PermissionCarrier',
          ),
          touchSession: fn([input('session', 'Session')], { type: 'void' }, requires, 'session', 'write', 'touchSession', 'permissioncarrier.Session'),
        },
      },
    },
  };
}

function countLiteral(source, value) {
  return source.split(value).length - 1;
}
