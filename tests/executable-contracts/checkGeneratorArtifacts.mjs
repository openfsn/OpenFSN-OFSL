// Generator 通用化路径的执行门禁：验证 artifact 计划 / 严格检测行为 / 产物渲染关键字段。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';

import { resolveModuleCoreBinding, resolveModuleIdlPath, resolveModuleSdkSurface, resolveModuleSdkTargetIds } from '../../scripts/generator/load-sdk-targets.mjs';
import { loadIdl } from '../../scripts/generator/lib/load-idl.mjs';
import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { expandTemplates } from '../../scripts/generator/lib/expand-templates.mjs';
import { planArtifacts } from '../../scripts/generator/lib/plan-artifacts.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { checkArtifacts, writeArtifacts } from '../../scripts/generator/lib/artifact-checker.mjs';
import {
  SYNTHETIC_FIXTURE_LANES,
  buildCurrentCryptoSyntheticContext,
  buildSyntheticBinaryContext,
  buildSyntheticCompareContext,
  buildV2SyntheticContext,
} from './lib/syntheticCryptoFixture.mjs';

function renderCppAll(context, failures) {
  return renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: `dist/cpp_sdk/${context.moduleName}/${context.sdkSurface}.hpp`,
    outputPath: resolve(process.cwd(), `dist/cpp_sdk/${context.moduleName}/${context.sdkSurface}.hpp`),
  }, context, failures).map((item) => item.text).join('\n');
}

function renderTsOwner(context, functionName, failures) {
  const ownerPart = context.tsSdkOwnerParts.find((part) =>
    part.functions.some((fn) => fn.name === functionName));
  assert.ok(ownerPart, `v2 TypeScript owner must contain ${functionName}`);
  return renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context,
    tsSdkOwnerPart: ownerPart,
  }, failures);
}

test('synthetic adapter fixture 必须只投影 active SDK targets 并到达 lowering 层', () => {
  assert.equal(SYNTHETIC_FIXTURE_LANES.length, 8);
  assert.equal(new Set(SYNTHETIC_FIXTURE_LANES.map(([id]) => id)).size, 8);
  const activeTargets = resolveModuleSdkTargetIds('crypto', []).sort();
  assert.deepEqual(activeTargets, ['cpp_sdk', 'ts']);
  for (const [id, buildContext] of SYNTHETIC_FIXTURE_LANES) {
    const failures = [];
    const emitContext = buildContext(failures);
    assert.ok(emitContext, `${id} 必须生成 emit context`);
    assert.equal(emitContext.isV2, true, `${id} 必须使用当前 IDL profile`);
    assert.deepEqual([...emitContext.sdkTargetIds].sort(), activeTargets, `${id} 只能投影 active SDK targets`);
    assert.deepEqual(failures, [], `${id} 不得被 v2 public owner 校验提前截断`);
    const [fn] = emitContext.functions;
    assert.ok(fn, `${id} 必须保留 synthetic function`);
    assert.doesNotMatch(emitContext.cFunctionPrototype(fn), /ofsn_crypto_t\* ctx/, `${id} 不得回退到旧 C ABI adapter`);
  }
});

test('planArtifacts 应按模板顺序产出绝对路径清单', () => {
  const failures = [];
  const moduleName = 'crypto';
  const idlPath = resolveModuleIdlPath(moduleName, failures);
  const idl = loadIdl(idlPath, failures);
  assert.equal(failures.length, 0);
  assert.equal(idl.module, moduleName);

  const emitContext = buildEmitContext(
    {
      idl,
      requestedModuleName: moduleName,
      sdkSurface: resolveModuleSdkSurface(moduleName, failures),
      sdkTargetIds: resolveModuleSdkTargetIds(moduleName, failures),
      coreBinding: resolveModuleCoreBinding(moduleName, failures),
    },
    failures,
  );
  assert.equal(failures.length, 0);
  assert.equal(emitContext.moduleName, moduleName);
  assert.ok(emitContext.exceptionAdapters.length > 0, 'exceptionAdapters');

  const templates = expandTemplates({
    moduleName: emitContext.moduleName,
    sdkSurface: emitContext.sdkSurface,
    sdkTargetIds: emitContext.sdkTargetIds,
    failures,
  });

  const tmpRoot = mkdtempSync(join(tmpdir(), 'ofsl-generator-test-'));
  const plans = planArtifacts(templates, tmpRoot, failures);

  assert.ok(plans.length > 0, 'templates should be planned');
  assert.ok(plans[0].outputPath.startsWith(tmpRoot));
  assert.ok(plans.every((item) => item.relativeOutputPath));
  rmSync(tmpRoot, { recursive: true, force: true });
});

test('checkArtifacts 在缺失产物时必须失败', () => {
  const failures = [];
  const missingPlan = [{
    templatePath: 'generator/templates/c_api/header.ejs',
    outputPath: join(mkdtempSync(join(tmpdir(), 'ofsl-generator-test-')), 'missing.txt'),
    relativeOutputPath: 'missing.txt',
    text: 'expected',
  }];

  const root = dirname(missingPlan[0].outputPath);
  checkArtifacts(missingPlan, failures, { repoRoot: root, outputRoot: root });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /missing generated artifact/);
  rmSync(dirname(missingPlan[0].outputPath), { recursive: true, force: true });
});

test('checkArtifacts 会校验内容一致性（write 生成再比对）', () => {
  const failures = [];
  const moduleName = 'crypto';
  const idlPath = resolveModuleIdlPath(moduleName, failures);
  const idl = loadIdl(idlPath, failures);
  const emitContext = buildEmitContext(
    {
      idl,
      requestedModuleName: moduleName,
      sdkSurface: resolveModuleSdkSurface(moduleName, failures),
      sdkTargetIds: resolveModuleSdkTargetIds(moduleName, failures),
    },
    failures,
  );

  const templatePath = 'generator/templates/cpp_core/c_api_glue.ejs';
  const rendered = renderTemplate(templatePath, emitContext, failures);
  const root = mkdtempSync(join(tmpdir(), 'ofsl-generator-test-'));
  const plan = [{
    templatePath,
    outputPath: join(root, 'dist', 'cpp', moduleName, `${moduleName}_c_api.cpp`),
    relativeOutputPath: `dist/cpp/${moduleName}/${moduleName}_c_api.cpp`,
    text: `${rendered.trim()}\n`,
  }];

  writeArtifacts(plan, { repoRoot: root, outputRoot: root, failures });
  const passFailures = [];
  const verified = checkArtifacts(plan, passFailures, { repoRoot: root, outputRoot: root });
  assert.equal(verified, 1);
  assert.equal(passFailures.length, 0);

  writeFileSync(plan[0].outputPath, 'drifted', 'utf8');
  const staleFailures = [];
  checkArtifacts(plan, staleFailures, { repoRoot: root, outputRoot: root });
  assert.equal(staleFailures.length, 1);
  assert.match(staleFailures[0], /generated artifact is stale/);
  rmSync(root, { recursive: true, force: true });
});

test('writeArtifacts 写入失败必须返回路径、错误码与系统调用，不得吞没 Windows 句柄诊断', () => {
  const root = mkdtempSync(join(tmpdir(), 'ofsl-generator-write-failure-'));
  const outputPath = join(root, 'dist', 'blocked');
  mkdirSync(outputPath, { recursive: true });
  const failures = [];
  try {
    const verified = writeArtifacts([{
      templatePath: 'generator/templates/c_api/header.ejs',
      outputPath,
      relativeOutputPath: 'dist/blocked',
      text: 'must fail because the output path is a directory',
    }], { repoRoot: root, outputRoot: root, failures });
    assert.equal(verified, 0);
    assert.equal(failures.length, 1);
    assert.match(failures[0], /^dist\/blocked: generated artifact write failed path=/u);
    assert.match(failures[0], /code=\S+ syscall=\S+ message=/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('c_api_glue 模板不再硬编码 crypto 异常类名', () => {
  const templatePath = 'generator/templates/cpp_core/c_api_glue.ejs';
  const source = readFileSync(templatePath, 'utf8');
  assert.equal(
    /InvalidCiphertext|InvalidKey|UnsupportedCurve/.test(source),
    false,
    'c_api_glue should not contain crypto hard-coded exception class names',
  );
});

test('Generator emit context 应为多参数 IDL 建立 C ABI adapter 模型', () => {
  const failures = [];
  const idl = loadIdl(resolveModuleIdlPath('crypto', failures), failures);
  const synthetic = JSON.parse(JSON.stringify(idl));
  synthetic.types = {};
  synthetic.services.Crypto.functions = {
    compare: {
      params: [
        { name: 'left', type: { ownership: 'borrow', type: 'bytes' } },
        { name: 'right', type: { ownership: 'borrow', type: 'bytes' } },
      ],
      returns: { type: 'bool' },
      errors: [],
      attributes: {},
    },
  };

  const emitContext = buildCurrentCryptoSyntheticContext(synthetic, failures);

  assert.equal(failures.length, 0);
  const [fn] = emitContext.functions;
  assert.equal(fn.cAbi.params.length, 2);
  assert.equal(fn.cAbi.legacySingleBytes, false);
  assert.equal(
    emitContext.cFunctionPrototype(fn),
    'ofsn_status_t ofsn_crypto_compare(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, int32_t* out_value);',
  );
});

test('当前 IDL synthetic 缺少 Core anchor 时必须报告契约错误', () => {
  const failures = [];
  const idl = loadIdl(resolveModuleIdlPath('crypto', failures), failures);
  const synthetic = JSON.parse(JSON.stringify(idl));
  synthetic.types = {};
  synthetic.services.Crypto.functions = {
    compare: {
      params: [
        { name: 'left', type: { ownership: 'borrow', type: 'bytes' } },
        { name: 'right', type: { ownership: 'borrow', type: 'bytes' } },
      ],
      returns: { type: 'bool' },
      errors: [],
      attributes: { async: false, requires: { all: [] }, authorizationRoute: 'legacy_literal', thread_safe: false },
      action: 'move', exposure: 'portable_api', publicOwner: 'crypto.Crypto', publicSubject: 'crypto',
      publicVerb: 'compare', publicMethod: 'compare', cSymbol: 'ofsn_crypto_compare',
    },
  };

  const emitContext = buildEmitContext({
    idl: synthetic,
    requestedModuleName: 'crypto',
    sdkSurface: resolveModuleSdkSurface('crypto', failures),
    sdkTargetIds: resolveModuleSdkTargetIds('crypto', failures),
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);

  assert.ok(emitContext);
  assert.equal(failures.some((item) => item.includes('generated_core_anchor compare: missing generatedCoreAnchor')), true);
});

test('TypeScript WASM SDK 模板可按 adapter model 渲染多参数与 bool 返回', () => {
  const failures = [];
  const idl = loadIdl(resolveModuleIdlPath('crypto', failures), failures);
  const synthetic = JSON.parse(JSON.stringify(idl));
  synthetic.types = {};
  synthetic.services.Crypto.functions = {
    compare: {
      params: [
        { name: 'left', type: { ownership: 'borrow', type: 'bytes' } },
        { name: 'right', type: { ownership: 'borrow', type: 'bytes' } },
      ],
      returns: { type: 'bool' },
      errors: [],
      attributes: {},
    },
  };

  const emitContext = buildCurrentCryptoSyntheticContext(synthetic, failures);
  const sdk = renderTsOwner(emitContext, 'compare', failures);

  assert.equal(failures.length, 0);
  assert.match(sdk, /async compare\(left: Uint8Array, right: Uint8Array\): Promise<boolean>/);
  assert.match(sdk, /wasm\.callNoHandle\('ofsn_crypto_compare', \[left, right\], \{ kind: 'bool', optional: false \}\)/);
});

test('C++ SDK 模板可按 adapter model 渲染多 bytes 参数与 bool 返回', () => {
  const failures = [];
  const emitContext = buildSyntheticCompareContext(failures);
  const cpp = renderCppAll(emitContext, failures);

  assert.equal(failures.length, 0);
  assert.match(cpp, /::openfsn::Result<bool> compare\(::openfsn::ByteSpan left, ::openfsn::ByteSpan right\) noexcept;/);
  assert.match(cpp, /inline ::openfsn::Result<bool> ConstantTime::compare\(::openfsn::ByteSpan left, ::openfsn::ByteSpan right\) noexcept/);
  assert.match(cpp, /const ofsn_status_t ofsl_status_ = ofsn_constant_time_equal\(ofsl_left_buf_, ofsl_left_len_, ofsl_right_buf_, ofsl_right_len_, &ofsl_out_val_\)/);
  assert.match(cpp, /return R_::success\(\(ofsl_out_val_ != 0\)\)/);
});

test('TypeScript SDK 模板可按 adapter model 渲染多 bytes 参数与 int64 返回', () => {
  const failures = [];
  const emitContext = buildSyntheticBinaryContext(failures, { name: 'distance', returnType: 'int64' });
  const [fn] = emitContext.functions;
  const tsWasm = renderTsOwner(emitContext, 'distance', failures);
  assert.equal(failures.length, 0);
  assert.equal(
    emitContext.cFunctionPrototype(fn),
    'ofsn_status_t ofsn_constant_time_equal(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, int64_t* out_value);',
  );
  assert.match(tsWasm, /async distance\(left: Uint8Array, right: Uint8Array\): Promise<bigint>/);
  assert.match(tsWasm, /wasm\.callNoHandle\('ofsn_constant_time_equal', \[left, right\], \{ kind: 'int64', optional: false \}\)/);
});

test('TS/C++ SDK 模板可按 adapter model 渲染多 bytes 参数与 uint64 返回', () => {
  const failures = [];
  const emitContext = buildSyntheticBinaryContext(failures, { name: 'totalSize', returnType: 'uint64' });
  const [fn] = emitContext.functions;
  const tsWasm = renderTsOwner(emitContext, 'totalSize', failures);
  const cppSdk = renderCppAll(emitContext, failures);
  assert.equal(failures.length, 0);
  assert.equal(
    emitContext.cFunctionPrototype(fn),
    'ofsn_status_t ofsn_constant_time_equal(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, uint64_t* out_value);',
  );
  assert.match(tsWasm, /wasm\.callNoHandle\('ofsn_constant_time_equal', \[left, right\], \{ kind: 'uint64', optional: false \}\)/);
  assert.match(cppSdk, /const ofsn_status_t ofsl_status_ = ofsn_constant_time_equal\(ofsl_left_buf_, ofsl_left_len_, ofsl_right_buf_, ofsl_right_len_, &ofsl_out_val_\)/);
  assert.match(cppSdk, /return R_::success\(ofsl_out_val_\)/);
});

test('TypeScript SDK 模板可按 adapter model 渲染多 bytes 参数与 UTF-8 JSON 返回', () => {
  const failures = [];
  const emitContext = buildSyntheticBinaryContext(failures, { name: 'summary', returnType: 'Summary' });
  const [fn] = emitContext.functions;
  const tsWasm = renderTsOwner(emitContext, 'summary', failures);
  assert.equal(failures.length, 0);
  assert.equal(
    emitContext.cFunctionPrototype(fn),
    'ofsn_status_t ofsn_constant_time_equal(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);',
  );
  assert.match(tsWasm, /async summary\(left: Uint8Array, right: Uint8Array\): Promise<Summary>/);
  assert.match(tsWasm, /wasm\.callNoHandle\('ofsn_constant_time_equal', \[left, right\], \{ kind: 'utf8_json', optional: false \}\)/);
  assert.match(tsWasm, /decodeOfslCanonicalJson\(\{"type":"Summary"\}, raw, \{ types: OFSL_CANONICAL_JSON_TYPES, profile: 'v2' \}\) as Summary/);
});

test('C++/TS SDK 模板可按 adapter model 渲染多 bytes 参数与 string 返回', () => {
  const failures = [];
  const emitContext = buildSyntheticBinaryContext(failures, { name: 'label', returnType: 'string' });
  const [fn] = emitContext.functions;
  const cppGlue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', emitContext, failures);
  const tsWasm = renderTsOwner(emitContext, 'label', failures);
  const cppSdk = renderCppAll(emitContext, failures);
  assert.equal(failures.length, 0);
  assert.equal(
    emitContext.cFunctionPrototype(fn),
    'ofsn_status_t ofsn_constant_time_equal(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);',
  );
  assert.match(cppGlue, /return ofsl::crypto::generatedCoreAnchorLabel\(left, left_len, right, right_len, out_buf, out_cap, out_len\)/);
  assert.match(tsWasm, /async label\(left: Uint8Array, right: Uint8Array\): Promise<string>/);
  assert.match(tsWasm, /wasm\.callNoHandle\('ofsn_constant_time_equal', \[left, right\], 'string'\)/);
  assert.match(cppSdk, /::openfsn::Result<::openfsn::String> label\(::openfsn::ByteSpan left, ::openfsn::ByteSpan right\) noexcept;/);
  assert.match(cppSdk, /inline ::openfsn::Result<::openfsn::String> ConstantTime::label\(::openfsn::ByteSpan left, ::openfsn::ByteSpan right\) noexcept/);
  assert.match(cppSdk, /callStringOutput\("crypto_primitives",[\s\S]*ofsn_constant_time_equal\(ofsl_left_buf_, ofsl_left_len_, ofsl_right_buf_, ofsl_right_len_, b_, c_, l_\)/);
});

test('Generator adapter model 允许受管 carrier，并对未知类型 fail-fast', () => {
  const failures = [];
  const idl = loadIdl(resolveModuleIdlPath('crypto', failures), failures);
  const synthetic = JSON.parse(JSON.stringify(idl));
  synthetic.types = {};
  synthetic.types.Mode = {
    kind: 'enum',
    values: [
      { name: 'FAST', value: 1 },
    ],
  };
  synthetic.types.SessionHandle = {
    kind: 'resource',
    lifecycle: {
      create: 'openSession',
      destroy: 'closeSession',
    },
  };
  synthetic.types.PublicHandle = {
    kind: 'resource',
    lifecycle: {
      create: 'openPublic',
      destroy: 'closePublic',
    },
  };
  synthetic.services.Crypto.functions = {
    openSession: {
      params: [],
      returns: { type: 'SessionHandle' },
      errors: [],
      attributes: { requires: { all: ['crypto.session.open'] } },
    },
    closeSession: {
      params: [{ name: 'handle', type: { type: 'SessionHandle' } }],
      returns: { type: 'void' },
      errors: [],
      attributes: { requires: { all: ['crypto.session.close'] } },
    },
    openPublic: {
      params: [],
      returns: { type: 'PublicHandle' },
      errors: [],
      attributes: {},
    },
    closePublic: {
      params: [{ name: 'handle', type: { type: 'PublicHandle' } }],
      returns: { type: 'void' },
      errors: [],
      attributes: {},
    },
    get: {
      params: [
        { name: 'flag', type: { type: 'bool' } },
        { name: 'signedCount', type: { type: 'int64' } },
        { name: 'unsignedCount', type: { type: 'uint64' } },
        { name: 'label', type: { type: 'string' } },
        { name: 'ratio', type: { type: 'float64' } },
        { name: 'handle', type: { type: 'SessionHandle' } },
      ],
      returns: { type: 'Mode' },
      errors: [],
      attributes: {},
    },
  };

  const emitContext = buildCurrentCryptoSyntheticContext(synthetic, failures);

  assert.equal(failures.some((item) => item.includes('bool parameter is not supported')), false);
  assert.equal(failures.some((item) => item.includes('int64 parameter is not supported')), false);
  assert.equal(failures.some((item) => item.includes('uint64 parameter is not supported')), false);
  assert.equal(failures.some((item) => item.includes('string parameter is not supported')), false);
  assert.equal(failures.some((item) => item.includes('float64 is not supported')), false);
  assert.equal(failures.some((item) => item.includes('resource is not supported')), false);
  assert.equal(failures.some((item) => item.includes('enum is not supported')), false);
  assert.equal(failures.some((item) => item.includes('unknown is not supported')), false);

  const unknownType = JSON.parse(JSON.stringify(idl));
  unknownType.types = {};
  unknownType.services.Crypto.functions = {
    compare: { params: [], returns: { type: 'MissingStruct' }, errors: [], attributes: {} },
  };
  assert.throws(
    () => buildCurrentCryptoSyntheticContext(unknownType, []),
    /v2 SDK signature has no public type mapping: MissingStruct/,
  );

  const unsupportedVerb = JSON.parse(JSON.stringify(idl));
  unsupportedVerb.types = {};
  unsupportedVerb.services.Crypto.functions = {
    compare: {
      ...unsupportedVerb.services.Crypto.functions.compare,
      publicVerb: 'not_registered',
    },
  };
  const verbFailures = [];
  buildCurrentCryptoSyntheticContext(unsupportedVerb, verbFailures);
  assert.ok(
    verbFailures.some((item) => item.includes('publicVerb not_registered is not in the closed registry')),
    'unknown publicVerb must remain fail-fast against the canonical closed registry',
  );

  const cApiHeader = renderTemplate('generator/templates/c_api/header.ejs', emitContext, failures);
  const cApiGlue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', emitContext, failures);
  const cppSdk = renderCppAll(emitContext, failures);
  assert.match(cApiHeader, /ofsn_status_t ofsn_crypto_session_handle_destroy\(const ofsn_context_t\* context/);
  assert.match(cApiHeader, /ofsn_status_t ofsn_crypto_public_handle_destroy\(/);
  assert.match(cApiGlue, /ofsn_status_t ofsn_crypto_session_handle_destroy\(const ofsn_context_t\* context/);
  assert.match(cApiGlue, /ofsn_status_t ofsn_crypto_public_handle_destroy\(/);
  assert.match(cppSdk, /ofsn_crypto_session_handle_destroy\(context\.nativeHandle\(\), handle_\)/);
  assert.match(cppSdk, /ofsn_crypto_public_handle_destroy\(handle_\)/);
  assert.doesNotMatch(cppSdk, /ofsn_crypto_public_handle_destroy_with_auth/);
});

test('Generator 模板必须经 adapter model 消费函数入参', () => {
  const templatePaths = [
    'generator/templates/ts_sdk/sdk.ejs',
    'generator/templates/cpp_sdk/sdk.hpp.ejs',
    'generator/templates/cpp_sdk/sdk-owner.hpp.ejs',
    'generator/templates/cpp_core/c_api_glue.ejs',
  ];

  for (const templatePath of templatePaths) {
    const source = readFileSync(templatePath, 'utf8');
    assert.equal(
      /fn\.params\s*\[\s*0\s*\]/.test(source),
      false,
      `${templatePath} should use fn.cAbi instead of fn.params[0]`,
    );
  }
});
