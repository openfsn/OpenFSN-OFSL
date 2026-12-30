// Plan 0025 RED：RFC-0015 要求所有生成 SDK 使用共享 owner token，而非 raw handle/address 判活。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { importGeneratedTsSdkFromIdl } from '../framework/generated-ts-sdk-fixture.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');

const targetTemplates = Object.freeze({
  ts: ['generator/templates/ts_sdk/sdk.ejs'],
  cpp_sdk: ['generator/templates/cpp_sdk/sdk.hpp.ejs', 'generator/templates/cpp_sdk/sdk.cpp.ejs'],
});

const rendered = renderLifecycleSdkTargets();
const GeneratedTsSdk = await importGeneratedTsSdkFromIdl(repoRoot, {
  idl: lifecycleIdl(),
  moduleName: 'lifecyclesdkfixture',
  sdkSurface: 'LifecycleSdkFixture',
  className: 'LifecycleSdkFixture',
});

for (const [target, source] of Object.entries(rendered)) {
  test(`${target} resource wrapper 必须以共享 owner token 判活并统一映射 OFSLError(-4)`, () => {
    assertPattern(
      source,
      /(?:owner[_A-Za-z]*(?:token|state)|(?:token|state)[_A-Za-z]*owner)/i,
      `${target} 不得只保存 raw owner handle/address；resource 必须共享 owner token/state`,
    );
    assertPattern(
      source,
      /OFSLError\s*\([^)]*(?:-4|OFSN_ERR_NOT_INITIALIZED)/s,
      `${target} dead、closed 与 wrong-owner 业务调用必须本地映射为 OFSLError(-4)`,
    );
  });
}

test('C++ SDK 必须禁止 orphan 下穿，并把 resource close 设计为可重试的本地幂等操作', () => {
  const source = rendered.cpp_sdk;
  assertNoPattern(
    source,
    /ofsn_lifecyclesdkfixture_session_destroy\s*\(\s*nullptr\s*,/,
    'owner 已 dead 时不得以 nullptr owner 调用 C ABI orphan destroy',
  );
  assertPattern(
    source,
    /if\s*\(handle_\s*==\s*nullptr\)\s*return\s+OFSN_OK\s*;/,
    'resource 首次 close 成功后，重复 close 必须本地返回 OFSN_OK',
  );
  assertPattern(source, /~Session\s*\(\)\s+noexcept/, 'C++ 可靠 destructor 必须 noexcept');
});

test('active SDK resource 构造入口不得允许调用方伪造 raw handle 与独立 owner token', () => {
  assertPattern(rendered.ts, /const\s+OFSL_RESOURCE_FACTORY\s*=\s*Symbol\(/, 'TS/WASM 必须使用模块私有工厂令牌');
  assertPattern(rendered.ts, /private\s+constructor\s*\(/, 'TS/WASM resource raw constructor 必须私有');

  const cppResource = resourceSection(rendered.cpp_sdk, 'class Session {', 'class OFSLError');
  assertPattern(cppResource, /friend\s+class\s+LifecycleSdkFixture\s*;/, 'C++ resource 只允许真实 owner 注入共享 state');
  assertNoPattern(
    sectionBetween(cppResource, 'public:', 'private:'),
    /Session\s*\(\s*ofsn_lifecyclesdkfixture_session_t\s*\*/,
    'C++ public 构造面不得接受 raw handle',
  );

});

test('TS/WASM Session.dispose 成功后重复调用必须本地成功且不再次下穿 C ABI', async () => {
  const harness = createTsLifecycleHarness();
  configureLifecycleHarness(harness);
  const session = await GeneratedTsSdk.createSession();

  await session.dispose();
  await session.dispose();

  assert.equal(harness.calls.createSession, 1, 'V2 resource 必须由真实 public owner factory 建立');
  assert.equal(harness.calls.destroySession, 1, '第二次 destroySession 不得再次调用 C ABI');
});

test('TS/WASM wrong-owner 与 disposed-resource 业务调用必须本地返回 -4 且不下穿 C ABI', async () => {
  const firstHarness = createTsLifecycleHarness();
  configureLifecycleHarness(firstHarness);
  const first = await GeneratedTsSdk.createSession();
  const secondHarness = createTsLifecycleHarness();
  configureLifecycleHarness(secondHarness);

  await assert.rejects(
    () => GeneratedTsSdk.useSession(first),
    (error) => error?.code === -4,
    'wrong-owner 业务调用必须映射为 OFSLError(-4)',
  );
  assert.equal(secondHarness.calls.useSession, 0, 'wrong-owner 业务调用不得下穿 C ABI');

  const second = await GeneratedTsSdk.createSession();
  assert.equal(await GeneratedTsSdk.useSession(second), 7, '同实例存活 resource 必须调用 canonical C ABI');
  await second.dispose();
  await assert.rejects(
    () => GeneratedTsSdk.useSession(second),
    (error) => error?.code === -4,
    'disposed resource 业务调用必须映射为 OFSLError(-4)',
  );
  assert.equal(secondHarness.calls.useSession, 1, 'disposed resource 业务调用不得再次下穿 C ABI');
});

test('C++ owner 必须公开返回 status 的显式 destroy，以观察首错并支持本地幂等重试', () => {
  const source = sectionBetween(rendered.cpp_sdk, 'class LifecycleSdkFixture {', '\n};');
  assertPattern(
    source,
    /ofsn_status_t\s+destroy\s*\(\s*\)\s+noexcept\s*;/,
    'C++ owner 必须公开 ofsn_status_t destroy() noexcept，不能只靠静默 destructor',
  );
  assertPattern(
    rendered.cpp_sdk,
    /ofsn_status_t\s+LifecycleSdkFixture::destroy\s*\(\s*\)\s+noexcept/,
    'C++ owner 显式 destroy 必须有真实实现并返回首个 C ABI 错误',
  );
});

test('C++ owner destroy 必须先标 dead/清 handle，再下穿 C ABI；重复调用本地返回 OK', () => {
  const body = sectionBetween(
    rendered.cpp_sdk,
    'ofsn_status_t LifecycleSdkFixture::destroy() noexcept {',
    'LifecycleSdkFixture::~LifecycleSdkFixture()',
  );
  const downcall = body.indexOf('ofsn_lifecyclesdkfixture_destroy');
  assert.ok(downcall >= 0, 'C++ owner destroy 必须调用现有 ofsn_* ABI');
  const beforeDowncall = body.slice(0, downcall);
  assertPattern(beforeDowncall, /owner_state_->live\s*=\s*false/, 'C++ owner 必须在下穿前令共享 token dead');
  assertPattern(beforeDowncall, /handle_\s*=\s*nullptr|std::exchange\(handle_,\s*nullptr\)/, 'C++ owner 必须在下穿前清除公开 handle');
  assertPattern(body, /if\s*\(handle_\s*==\s*nullptr\)\s*return\s+OFSN_OK\s*;/, 'C++ owner 重复 destroy 必须本地返回 OFSN_OK');
});

test('C++ resource nativeHandle 在 owner dead 后不得暴露旧指针', () => {
  const declaration = rendered.cpp_sdk.match(/ofsn_lifecyclesdkfixture_session_t\*\s+nativeHandle\(\)\s+const\s+noexcept\s*\{[^}]*\}/s)?.[0] ?? '';
  assert.ok(declaration, '必须能定位 C++ resource nativeHandle 实现');
  assertNoPattern(declaration, /\{\s*return\s+handle_\s*;\s*\}/, 'nativeHandle 不得无条件返回 stale handle');
  assertPattern(declaration, /state_->live[\s\S]*nullptr|nullptr[\s\S]*state_->live/, 'nativeHandle 必须在 owner dead 时返回 nullptr');
});

test('C++ resource move assignment 在旧资源 destroy 失败时必须保留旧状态供重试', () => {
  const body = rendered.cpp_sdk.match(/Session&\s+Session::operator=\(Session&&\s+other\)\s+noexcept\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.ok(body, '必须能定位 C++ resource move assignment');
  assertNoPattern(body, /\(void\)destroy\(\)/, 'move assignment 不得丢弃旧资源 destroy 错误');
  assertPattern(
    body,
    /(?:if\s*\(\s*destroy\(\)\s*!=\s*OFSN_OK\s*\)|if\s*\([^)]*(?:status|destroy_status)[^)]*!=\s*OFSN_OK[^)]*\))\s*(?:\{\s*)?return\s+\*this\s*;/s,
    '旧资源 destroy 失败时必须在覆盖 handle/owner/state 前返回并保持可重试',
  );
});

test('active SDK 只能使用已有的可靠终结机制，且资源终结器必须静默', () => {
  assertNoPattern(rendered.ts, /FinalizationRegistry/, '浏览器 TS 不得伪造 GC finalizer');
  assertPattern(rendered.cpp_sdk, /~Session\s*\(\)\s+noexcept/, 'C++ resource 必须使用 noexcept destructor');
});

test('active SDK 生成面必须保持真实语法入口，不以测试 mock 替代模板渲染', () => {
  for (const [target, source] of Object.entries(rendered)) {
    assertNoPattern(source, /NotImplemented|not supported/i, `${target} resource 语义不得退化为 fallback`);
    assertPattern(source, /createSession/, `${target} 必须保留真实 resource create 入口`);
    assertPattern(source, /destroySession/, `${target} 必须保留真实 resource destroy 入口`);
    assertPattern(source, /useSession/, `${target} 必须保留真实 resource business-call 入口`);
  }
});

function renderLifecycleSdkTargets() {
  const failures = [];
  const context = buildEmitContext({
    idl: lifecycleIdl(),
    requestedModuleName: 'lifecyclesdkfixture',
    sdkSurface: 'LifecycleSdkFixture',
    sdkTargetIds: Object.keys(targetTemplates),
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  assert.deepEqual(failures, [], 'lifecycle fixture 必须可由真实 Generator 生成');

  return Object.fromEntries(Object.entries(targetTemplates).map(([target, templates]) => {
    const output = templates.map((template) => {
      const templateFailures = [];
      const source = renderTemplate(template, context, templateFailures);
      assert.deepEqual(templateFailures, [], `${template} 必须成功渲染`);
      return source;
    }).join('\n');
    return [target, output];
  }));
}

function lifecycleIdl() {
  const fn = (params, returns = { type: 'void' }) => ({
    params,
    returns,
    errors: [],
    action: 'move',
    exposure: 'portable_api',
    publicOwner: 'lifecyclesdkfixture.Session',
    publicMethod: 'lifecycle',
    generatedCoreAnchor: 'ofsl::lifecyclesdkfixture::lifecycle',
    attributes: { async: false, requires: [] },
  });
  const input = (name, type) => ({ name, type: { type } });
  const functions = {
    createSession: {
      ...fn([], { type: 'Session' }),
      publicSubject: 'lifecyclesdkfixture_session',
      publicVerb: 'create',
      publicMethod: 'createSession',
      cSymbol: 'ofsn_lifecyclesdkfixture_session_create',
      generatedCoreAnchor: 'ofsl::lifecyclesdkfixture::createSession',
      resource_result: { relation: 'independent', dependencies: [] },
    },
    destroySession: {
      ...fn([input('session', 'Session')]),
      publicSubject: 'lifecyclesdkfixture_session',
      publicVerb: 'destroy',
      publicMethod: 'dispose',
      cSymbol: 'ofsn_lifecyclesdkfixture_session_destroy',
      generatedCoreAnchor: 'ofsl::lifecyclesdkfixture::destroySession',
    },
    useSession: {
      ...fn([input('session', 'Session')], { type: 'int32' }),
      publicSubject: 'lifecyclesdkfixture_session',
      publicVerb: 'execute',
      publicMethod: 'useSession',
      cSymbol: 'ofsn_lifecyclesdkfixture_session_execute',
      generatedCoreAnchor: 'ofsl::lifecyclesdkfixture::useSession',
    },
  };
  return {
    encoding: { composite: 'utf8_json' },
    errors: { values: [] },
    idlVersion: '2.0.0',
    module: 'lifecyclesdkfixture',
    namespace: 'ofsl.lifecyclesdkfixture',
    types: {
      Session: {
        kind: 'resource',
        action: 'move',
        exposure: 'portable_api',
        publicOwner: 'lifecyclesdkfixture.Session',
        resourceCapability: 'linearized',
        threadSafe: true,
        lifecycle: { create: 'createSession', destroy: 'destroySession' },
      },
    },
    services: {
      LifecycleSdkFixture: {
        lifecycle: { create: true, destroy: true },
        functions,
      },
    },
  };
}

function resourceSection(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `无法定位 resource section: ${startMarker}`);
  return source.slice(start, end);
}

function sectionBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `无法定位 section 起点: ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(end > start, `无法定位 section 终点: ${endMarker}`);
  return source.slice(start, end);
}

function createTsLifecycleHarness() {
  const calls = { destroyOwner: 0, destroySession: 0, useSession: 0 };
  let nextPtr = 64;
  let nextSession = 101n;
  const memory = {
    alloc(size) {
      const ptr = nextPtr;
      nextPtr += Math.max(8, Number(size));
      return ptr;
    },
    free() {},
    readPtr() { return nextSession++; },
    readI32() { return 7; },
  };
  const makeError = (status) => Object.assign(new Error(`status ${status}`), { code: Number(status) });
  const wasm = {
    call(callback) { return callback(memory); },
    destroyHandle() { calls.destroyOwner += 1; return 0; },
    exports: {
      ofsn_lifecyclesdkfixture_session_create() { return 0; },
      ofsn_lifecyclesdkfixture_session_destroy() { calls.destroySession += 1; return 0; },
      ofsn_lifecyclesdkfixture_use_session() { calls.useSession += 1; return 0; },
    },
    toError(_module, status) { return makeError(status); },
  };
  return { calls, wasm };
}

function createTsResourceDouble(ownerToken, nativeHandle) {
  let destroyed = false;
  const notInitialized = () => Object.assign(new Error('resource is not initialized'), { code: -4 });
  return {
    get destroyed() { return destroyed; },
    get closed() { return destroyed; },
    get nativeHandle() {
      if (destroyed || !ownerToken.live) throw notInitialized();
      return nativeHandle;
    },
    assertOwner(candidate) {
      if (destroyed || !ownerToken.live || candidate !== ownerToken) throw notInitialized();
    },
    isDestroyedFor(candidate) { return destroyed && candidate === ownerToken; },
    isClosedFor(candidate) { return destroyed && candidate === ownerToken; },
    markDestroyed() { destroyed = true; },
  };
}

function assertPattern(source, pattern, message) {
  if (!pattern.test(source)) assert.fail(message);
}

function assertNoPattern(source, pattern, message) {
  if (pattern.test(source)) assert.fail(message);
}
