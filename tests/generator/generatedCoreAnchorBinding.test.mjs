import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readJson } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { listActiveModuleNames } from '../../scripts/generator/load-sdk-targets.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const registry = readJson('ofsl/registry/modules.json');
const schema = readJson('ofsl/schema/idl.v2.schema.json');
const ofstdExpectedCounts = new Map([
  ['numeric', 27],
  ['math', 3],
  ['binary', 11],
  ['memory_buffer', 22],
  ['text_codec', 25],
  ['collections', 20],
  ['time', 22],
  ['deterministic_random', 10],
  ['atomic', 8],
  ['synchronization', 38],
  ['execution', 32],
  ['debug', 9],
]);
const independentExpectedCounts = new Map([
  ['app_shell', 6],
  ['collections_concurrent', 27],
  ['compression', 14],
  ['compression_xz_bzip2', 8],
  ['config', 11],
  ['crypto_asymmetric', 26],
  ['crypto_gm', 8],
  ['crypto_pqc', 9],
  ['crypto_primitives', 44],
  ['crypto_stream', 13],
  ['crypto_symmetric', 27],
  ['crypto_x509', 8],
  ['database', 35],
  ['execution_channel', 11],
  ['execution_timer', 7],
  ['filesystem_acl', 3],
  ['filesystem_io', 30],
  ['filesystem_lock', 6],
  ['filesystem_meta', 11],
  ['filesystem_watch', 5],
  ['hardware', 3],
  ['id_snowflake', 14],
  ['json', 6],
  ['logger', 10],
  ['network_capability', 1],
  ['network_dns', 2],
  ['network_http', 20],
  ['network_quic', 14],
  ['network_server', 14],
  ['network_tcp', 7],
  ['network_udp', 8],
  ['network_websocket', 6],
  ['platform', 11],
  ['process', 9],
  ['regexp', 10],
  ['secret_store', 3],
  ['storage', 9],
  ['uri', 30],
]);
const expectedCounts = new Map([...ofstdExpectedCounts, ...independentExpectedCounts]);

test('generatedCoreAnchor：current IDL 使用 registry binding，且保留鉴权 anchor lowering', () => {
  const idl = structuredClone(readJson('ofsl/idl/crypto_symmetric/crypto_symmetric.json'));
  const moduleName = 'crypto_symmetric';
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: moduleName,
    sdkSurface: registry.modules[moduleName].sdkSurface,
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: registry.modules[moduleName].coreBinding,
  }, failures);

  assert.deepEqual(failures, []);
  assert.equal(context.coreBinding, 'generated_core_anchor',
    'current public C API 的 core binding 必须由 registry 决定，不得由 IDL 数字版本改写');
  const fn = context.functions.find((candidate) => candidate.name === 'aes256GcmEncrypt');
  assert.ok(fn?.cAbi.requiresAuth, '敏感 AES 方法必须从 requires 派生鉴权参数');
  assert.equal(fn.cAbi.cName, fn.cSymbol, '鉴权不得创建第二个公开 C 符号');
  assert.match(fn.cAbi.prototype, /^ofsn_status_t ofsn_aes256gcm_encrypt\(const ofsn_context_t\* context,/u);
  assert.match(fn.cAbi.sdk.v2WasmBody, /callNoHandle\('ofsn_aes256gcm_encrypt', \[context, payload\]/u,
    'TS SDK 必须将经 Runtime 验证的 context descriptor 作为 canonical C symbol 绝对首参');
  assert.doesNotMatch(fn.cAbi.sdk.v2WasmBody, /context\.handle/u,
    'TS SDK 不得公开解包或传递未经实例校验的裸 context handle');
  assert.match(fn.cAbi.sdk.cppBody, /ofsn_aes256gcm_encrypt\(context\.nativeHandle\(\),/u,
    'C++ SDK 必须调用 canonical C symbol 并按 ABI 顺序传 context');
  const binding = context.generatedCoreAnchorBindings.find((candidate) => candidate.name === fn.name);
  assert.deepEqual(binding?.params[0], 'const ofsn_context_t* context');
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const wasmExports = renderTemplate('generator/templates/wasm/exports.cmake.ejs', context, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  assert.deepEqual(failures, []);
  assert.match(header, /ofsn_status_t ofsn_aes256gcm_encrypt\(const ofsn_context_t\* context,/u,
    'C header 模板必须在唯一 cSymbol 上投影 requires 参数');
  assert.doesNotMatch(header, /_with_auth/u, 'C header 模板不得输出第二个公开符号');
  assert.equal(context.nativeExportSurface.moduleSymbols.filter((symbol) => symbol === fn.cSymbol).length, 1,
    'Native export surface 必须仅包含一次 canonical cSymbol');
  assert.equal(context.nativeExportSurface.moduleSymbols.some((symbol) => symbol.endsWith('_with_auth')), false,
    'Native export surface 不得导出 auth 变体');
  assert.match(wasmExports, /_ofsn_aes256gcm_encrypt/u, 'WASM 模板必须导出 canonical cSymbol');
  assert.doesNotMatch(wasmExports, /aes256gcm_encrypt_with_auth/u, 'WASM 模板不得导出 auth 变体');
  assert.match(functionBody(glue, fn.cAbi.cName), /ofsl::crypto_symmetric::aes256GcmEncrypt\(context,/,
    'canonical C ABI 必须将公开 context 传入唯一 IDL 声明的 Core anchor');
});

test('generatedCoreAnchor：50个active unit精确声明713个受管C carrier→Core seam', () => {
  const failures = [];
  const actualModules = listActiveModuleNames(failures)
    .filter((moduleName) => moduleName !== 'foundation'
      && registry.modules[moduleName].coreBinding === 'generated_core_anchor');
  assert.deepEqual(failures, []);
  assert.deepEqual(actualModules, [...expectedCounts.keys()].sort());
  for (const moduleName of expectedCounts.keys()) {
    assert.equal(registry.modules[moduleName].coreBinding, 'generated_core_anchor',
      `${moduleName} active unit 必须保持受管 Core anchor`);
  }
  assert.deepEqual(schema.$defs.function.properties.generatedCoreAnchor, {
    type: 'string',
    pattern: '^ofsl::[a-z][a-z0-9_]{0,63}::[a-z][A-Za-z0-9]{0,127}$',
  });

  let total = 0;
  for (const [moduleName, expectedCount] of expectedCounts) {
    const idl = readJson(`ofsl/idl/${moduleName}/${moduleName}.json`);
    const functions = readFunctions(idl);
    assert.equal(functions.length, expectedCount, `${moduleName} 函数数不得漂移`);
    total += functions.length;
    for (const fn of functions) {
      assert.equal(fn.generatedCoreAnchor, `ofsl::${moduleName}::${fn.name}`,
        `${moduleName}.${fn.name} 必须显式绑定唯一 Core-facing anchor`);
    }
  }
  assert.equal([...ofstdExpectedCounts.values()].reduce((sum, count) => sum + count, 0), 227,
    'OFSTD非Foundation的227个公开方法不得漂移');
  assert.equal([...independentExpectedCounts.values()].reduce((sum, count) => sum + count, 0), 486,
    '独立模块active methods不得漂移');
  assert.equal(total, 713, '50个active unit的受管anchor总数必须一次闭合');
});

test('generatedCoreAnchor：Generator 只按 IDL anchor 生成 transport、权限和资源 carrier 调用', () => {
  for (const [moduleName, expectedCount] of expectedCounts) {
    const idl = readJson(`ofsl/idl/${moduleName}/${moduleName}.json`);
    const failures = [];
    const context = buildEmitContext({
      idl,
      requestedModuleName: moduleName,
      sdkSurface: registry.modules[moduleName].sdkSurface,
      sdkTargetIds: [],
      deliveryProfile: 'test_fixture',
      coreBinding: registry.modules[moduleName].coreBinding,
    }, failures);
    assert.deepEqual(failures, [], `${moduleName} anchor context 必须可构造`);
    assert.equal(context.generatedCoreAnchorBindings.length, expectedCount);
    const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
    assert.deepEqual(failures, [], `${moduleName} anchor glue 必须可渲染`);
    for (const fn of context.functions) {
      const anchor = fn.generatedCoreAnchor;
      assert.ok(anchor, `${moduleName}.${fn.name} 不得走未声明 fallback`);
      assert.match(glue, new RegExp(`${escapeRegExp(anchor)}\\(`), `${fn.name} 必须调用其显式 anchor`);
      const body = functionBody(glue, fn.cAbi.cName);
      assert.doesNotMatch(body, /^\s*return\s+OFSN_ERR_NOT_SUPPORTED\s*;|ctx->core/m,
        `${fn.name} 不得生成 pending 或模块 context fallback`);
      if (fn.cAbi.requiresAuth) {
        assert.equal(fn.cAbi.cName, fn.cSymbol, `${fn.name} 的鉴权必须留在 canonical C ABI 符号`);
        assert.match(glue, new RegExp(`${escapeRegExp(fn.cAbi.cName)}\\(`), `${fn.name} 必须只有 canonical C ABI 入口`);
        if (body.includes('ofsl::runtime::DeferredCoreInvocation')) {
          assert.match(body, /ofsn_context_has_permission\(context,/,
            `${fn.name} 延迟入口必须在调用 Core 前校验 context 权限`);
        } else {
          assert.match(body, new RegExp(`${escapeRegExp(anchor)}\\([^;]*\\bcontext\\b`),
            `${fn.name} 的内部 Core anchor 必须接收已验证的 context`);
        }
      }
    }
  }
});

test('generatedCoreAnchor：资源生命周期与鉴权参数仍由同一 C ABI lowering 承载', () => {
  const idl = structuredClone(readJson('ofsl/idl/deterministic_random/deterministic_random.json'));
  idl.services.DeterministicRandom.functions.engineCreate.attributes.requires = { all: ['deterministic_random.sequence'] };
  idl.services.DeterministicRandom.functions.engineDestroy.attributes.requires = { all: [] };
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'deterministic_random',
    sdkSurface: registry.modules.deterministic_random.sdkSurface,
    sdkTargetIds: [],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  assert.deepEqual(failures, []);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  assert.deepEqual(failures, []);
  for (const name of ['engineCreate', 'engineDestroy']) {
    const requiresContext = name === 'engineCreate';
    const fn = context.functions.find((candidate) => candidate.name === name);
    assert.equal(fn.cAbi.requiresAuth, requiresContext, `${name} 的 context 参数必须由 requires 决定`);
    assert.equal(fn.cAbi.cName, fn.cSymbol, `${name} 不得创建第二个公开 C 符号`);
    const contextIndex = fn.cAbi.prototypeParams.indexOf('const ofsn_context_t* context');
    assert.equal(contextIndex, requiresContext ? 0 : -1,
      `${name} 仅在 requires 非空时于绝对参数 0 接收 context`);
    assert.match(functionBody(glue, fn.cAbi.cName), new RegExp(`${escapeRegExp(fn.generatedCoreAnchor)}\\(${requiresContext ? 'context,' : ''}`),
      `${name} 的内部 Core anchor 参数必须与公开 context 要求一致`);
    assert.doesNotMatch(functionBody(glue, fn.cAbi.cName), /OFSN_ERR_NOT_SUPPORTED|ctx->core/);
    if (name === 'engineDestroy') {
      assert.match(fn.cAbi.sdk.cppBody, /ofsn_random_sequence_destroy\(handle_\)/u,
        'C++ 清理型 destroy 只能传 owner handle，不得借用 context');
      assert.doesNotMatch(fn.cAbi.sdk.cppBody, /\bauth_|\bcontext\b/u,
        'C++ resource state 不得保存或转传借用 context');
      assert.doesNotMatch(fn.cAbi.sdk.v2WasmBody, /this\.auth|context/u,
        'TS 清理型 destroy 不得保存或转传借用 context');
    }
  }
});

test('generatedCoreAnchor：缺失、畸形或 profile 不匹配必须在生成前 fail-closed', () => {
  const idl = structuredClone(readJson('ofsl/idl/numeric/numeric.json'));
  const convert = idl.services.Numeric.functions.convert;
  delete convert.generatedCoreAnchor;
  const missingFailures = [];
  buildEmitContext(anchorOptions(idl), missingFailures);
  assert.match(missingFailures.join('\n'), /generated_core_anchor convert: missing generatedCoreAnchor/);

  const malformed = structuredClone(readJson('ofsl/idl/numeric/numeric.json'));
  malformed.services.Numeric.functions.convert.generatedCoreAnchor = 'ofsl::numeric::not-valid-anchor';
  const malformedFailures = [];
  buildEmitContext(anchorOptions(malformed), malformedFailures);
  assert.match(malformedFailures.join('\n'), /generatedCoreAnchor.*not-valid-anchor|generated_core_anchor convert/);

  const foreign = structuredClone(readJson('ofsl/idl/numeric/numeric.json'));
  foreign.services.Numeric.functions.convert.generatedCoreAnchor = 'ofsl::math::convert';
  const foreignFailures = [];
  buildEmitContext(anchorOptions(foreign), foreignFailures);
  assert.match(foreignFailures.join('\n'), /generatedCoreAnchor must remain in ofsl::numeric/);

  const duplicate = structuredClone(readJson('ofsl/idl/numeric/numeric.json'));
  duplicate.services.Numeric.functions.parse.generatedCoreAnchor = duplicate.services.Numeric.functions.convert.generatedCoreAnchor;
  const duplicateFailures = [];
  buildEmitContext(anchorOptions(duplicate), duplicateFailures);
  assert.match(duplicateFailures.join('\n'), /invalid or duplicate generatedCoreAnchor/);

  const mismatchedFailures = [];
  buildEmitContext({ ...anchorOptions(readJson('ofsl/idl/numeric/numeric.json')), coreBinding: 'direct_status' }, mismatchedFailures);
  assert.match(mismatchedFailures.join('\n'), /unsupported coreBinding direct_status.*generated_core_anchor/);
});

test('generatedCoreAnchor：每个active profile的缺失、越界与重复元数据均不得进入emit', () => {
  for (const [moduleName] of expectedCounts) {
    const idl = readJson(`ofsl/idl/${moduleName}/${moduleName}.json`);
    const first = readFunctions(idl)[0];
    const missing = structuredClone(idl);
    delete missing.services[Object.keys(missing.services)[0]].functions[first.name].generatedCoreAnchor;
    const missingFailures = [];
    buildEmitContext(optionsFor(moduleName, missing), missingFailures);
    assert.match(missingFailures.join('\n'), new RegExp(`generated_core_anchor ${first.name}: missing generatedCoreAnchor`));

    const foreign = structuredClone(idl);
    foreign.services[Object.keys(foreign.services)[0]].functions[first.name].generatedCoreAnchor = `ofsl::foreign::${first.name}`;
    const foreignFailures = [];
    buildEmitContext(optionsFor(moduleName, foreign), foreignFailures);
    assert.match(foreignFailures.join('\n'), new RegExp(`generatedCoreAnchor must remain in ofsl::${moduleName}`));
  }
});

function anchorOptions(idl) {
  return optionsFor('numeric', idl);
}

function optionsFor(moduleName, idl) {
  return {
    idl,
    requestedModuleName: moduleName,
    sdkSurface: registry.modules[moduleName].sdkSurface,
    sdkTargetIds: [],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  };
}

function readFunctions(idl) {
  return Object.entries(idl.services ?? {}).flatMap(([, service]) => Object.entries(service.functions ?? {})
    .filter(([, fn]) => fn.action !== 'delete')
    .map(([name, fn]) => ({ name, ...fn })));
}

function functionBody(source, cName) {
  const start = source.lastIndexOf(`ofsn_status_t ${cName}(`);
  assert.notEqual(start, -1, `缺少 ${cName}`);
  const next = source.indexOf('\nofsn_status_t ', start + 1);
  return source.slice(start, next === -1 ? source.length : next);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
