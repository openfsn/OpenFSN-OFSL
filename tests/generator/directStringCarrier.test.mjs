import assert from 'node:assert/strict';
import test from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const enabledTargets = ['ts', 'cpp_sdk'];

function createFixtureIdl() {
  const moduleName = 'direct_string_fixture';
  const serviceName = 'DirectStringFixture';
  const functionDefinition = (name, params, returns) => {
    const subject = `${moduleName}_${name.replace(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`)}`;
    return {
      params,
      returns,
      errors: [],
      action: 'move',
      exposure: 'portable_api',
      publicOwner: `${moduleName}.${serviceName}`,
      publicSubject: subject,
      publicVerb: 'execute',
      publicMethod: name,
      cSymbol: `ofsn_${subject}_execute`,
      generatedCoreAnchor: `ofsl::${moduleName}::${name}`,
      attributes: { async: false, requires: [] },
    };
  };
  return {
    encoding: { composite: 'utf8_json' },
    errors: { values: [] },
    idlVersion: '2.0.0',
    module: moduleName,
    namespace: `ofsl.${moduleName}`,
    types: {
      Profile: {
        kind: 'struct',
        action: 'move',
        exposure: 'value_type',
        publicOwner: `${moduleName}.Profile`,
        fields: [
          {
            name: 'displayName',
            type: { type: 'string' }
          }
        ]
      }
    },
    services: {
      [serviceName]: {
        lifecycle: { create: true, destroy: true },
        functions: {
          echoText: functionDefinition('echoText', [{ name: 'text', type: { type: 'string' } }], { type: 'string' }),
          echoBytes: functionDefinition('echoBytes', [{ name: 'data', type: { type: 'bytes' } }], { type: 'bytes' }),
          echoProfile: functionDefinition('echoProfile', [{ name: 'profile', type: { type: 'Profile' } }], { type: 'Profile' }),
          acceptMixed: functionDefinition('acceptMixed', [
            { name: 'text', type: { type: 'string' } },
            { name: 'data', type: { type: 'bytes' } },
            { name: 'profile', type: { type: 'Profile' } },
          ], { type: 'void' }),
          legacyBytes: functionDefinition('legacyBytes', [{ name: 'payload', type: { type: 'bytes' } }], { type: 'bytes' }),
        },
      },
    },
  };
}

function createContext() {
  const failures = [];
  const context = buildEmitContext({
    idl: createFixtureIdl(),
    requestedModuleName: 'direct_string_fixture',
    sdkSurface: 'DirectStringFixture',
    sdkTargetIds: enabledTargets,
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  return { context, failures };
}

function getFunction(context, name) {
  return context.functions.find((fn) => fn.name === name);
}

function render(context, templateName) {
  return renderTemplate(templateName, context);
}

function expectMatch(source, expression, message) {
  assert.ok(expression.test(source), message);
}

function expectNoMatch(source, expression, message) {
  assert.ok(!expression.test(source), message);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fixtureModels() {
  const { context, failures } = createContext();
  assert.ok(context, 'fixture 必须生成上下文，便于各 carrier 组独立报告');
  return {
    context,
    failures,
    echoText: getFunction(context, 'echoText'),
    echoBytes: getFunction(context, 'echoBytes'),
    echoProfile: getFunction(context, 'echoProfile'),
    acceptMixed: getFunction(context, 'acceptMixed'),
    legacyBytes: getFunction(context, 'legacyBytes')
  };
}

test('Generator 必须接受 direct string 输入', () => {
  const { failures } = fixtureModels();
  assert.deepEqual(failures, []);
});

test('C ABI 输入模型和生成头必须分流 string、bytes、UTF-8 JSON', () => {
  const { context, echoText, echoBytes, echoProfile, acceptMixed } = fixtureModels();

  assert.deepEqual(echoText.cAbi.params[0].cDecls, ['const char* text', 'uint64_t text_len']);
  assert.deepEqual(echoBytes.cAbi.params[0].cDecls, ['const uint8_t* data', 'uint64_t data_len']);
  assert.deepEqual(echoProfile.cAbi.params[0].cDecls, ['const uint8_t* profile', 'uint64_t profile_len']);
  assert.deepEqual(acceptMixed.cAbi.params.map((param) => param.cDecls), [
    ['const char* text', 'uint64_t text_len'],
    ['const uint8_t* data', 'uint64_t data_len'],
    ['const uint8_t* profile', 'uint64_t profile_len']
  ]);

  const cHeader = render(context, 'generator/templates/c_api/header.ejs');
  expectMatch(cHeader, /const char\* text, uint64_t text_len/, 'C header 必须把 direct string 投影为 char + length');
  expectMatch(cHeader, /const uint8_t\* data, uint64_t data_len/, 'C header 必须保持 bytes 为 uint8 + length');
  expectMatch(cHeader, /const uint8_t\* profile, uint64_t profile_len/, 'C header 必须保持 UTF-8 JSON 为 uint8 + length');
});

test('所有 string、bytes、UTF-8 JSON 返回必须保持 uint8_t 两阶段', () => {
  const { context, echoText, echoBytes, echoProfile } = fixtureModels();

  for (const fn of [echoText, echoBytes, echoProfile]) {
    assert.deepEqual(fn.cAbi.returns.cDecls, [
      'uint8_t* out_buf',
      'uint64_t out_cap',
      'uint64_t* out_len'
    ]);
  }

  const cHeader = render(context, 'generator/templates/c_api/header.ejs');
  expectNoMatch(cHeader, /char\* out_buf/, 'C ABI 返回不得因 direct string 改为 char buffer');
});

test('V2 C glue 必须以 canonical pointer+length carrier 保留 string、bytes 与 JSON 边界', () => {
  const { echoText, echoBytes, echoProfile } = fixtureModels();
  const cGlue = [echoText, echoBytes, echoProfile].map((fn) => fn.cAbi.glueBody).join('\n');

  expectMatch(echoText.cAbi.glueBody, /text == nullptr && text_len != 0/, 'V2 C glue 必须拒绝非零长度的 null string pointer');
  expectMatch(echoText.cAbi.glueBody, /ofsl::direct_string_fixture::echoText\(text, text_len,/, 'V2 C glue 必须把 string 的 char pointer 与显式长度原样传给唯一 Core anchor');
  expectMatch(echoBytes.cAbi.glueBody, /ofsl::direct_string_fixture::echoBytes\(data, data_len,/, 'V2 C glue 必须把 bytes pointer 与长度原样传给唯一 Core anchor');
  expectMatch(echoProfile.cAbi.glueBody, /ofsl::direct_string_fixture::echoProfile\(profile, profile_len,/, 'V2 C glue 必须把 UTF-8 JSON pointer 与长度原样传给唯一 Core anchor');
  expectNoMatch(cGlue, /\bstrlen\s*\(/, 'C glue 不得用 strlen 推导 string 长度');
});

test('V2 C glue 在 zero-length direct string 时必须接受 null pointer 且不推导长度', () => {
  const { echoText } = fixtureModels();

  expectMatch(echoText.cAbi.glueBody, /if \(text == nullptr && text_len != 0\) return OFSN_ERR_NULL_PTR;/,
    'V2 C glue 只拒绝 null 且非零长度，不得拒绝 null+zero 空串');
  expectMatch(echoText.cAbi.glueBody, /echoText\(text, text_len,/,
    '空串仍须以 pointer+zero length 交给 Core，不得经 NUL 推导长度');
});

test('TS/WASM 必须只对 direct string 执行 TextEncoder', () => {
  const { context } = fixtureModels();
  const ownerPart = context.tsSdkOwnerParts.find((part) => part.functions.some((fn) => fn.name === 'echoText'));
  assert.ok(ownerPart, 'V2 direct string 方法必须出现在实际 owner shard 中');
  const tsSdk = renderTemplate(
    'generator/templates/ts_sdk/sdk-owner.ejs',
    { ...context, tsSdkOwnerPart: ownerPart },
    [],
  );

  expectMatch(tsSdk, /OFSL_TEXT_ENCODER\.encode\(text\)/, 'TS/WASM 必须对 direct string UTF-8 编码');
  expectNoMatch(tsSdk, /OFSL_TEXT_ENCODER\.encode\(data\)/, 'TS/WASM 不得对 bytes 文本编码');
  expectMatch(tsSdk, /encodeOfslCanonicalJson\(\s*\{[^}]*"type"\s*:\s*"Profile"[^}]*\}\s*,\s*profile\s*,\s*\{[^}]*types[^}]*\}\s*\)/, 'TS/WASM 必须以 typeRef、profile、options 三参数 canonical JSON 编码复合类型');
  expectNoMatch(tsSdk, /OFSL_TEXT_ENCODER\.encode\(profile\)/, 'TS/WASM 不得跳过 canonical JSON 直接编码复合类型');
});

test('C++ SDK 必须公开 StringView 并以 char ABI + RAII OfsnAllocGuard 调用 direct string', () => {
  const { echoText, echoBytes, echoProfile } = fixtureModels();

  expectMatch(echoText.cAbi.sdk.cppParamList, /::openfsn::StringView text/, 'C++ SDK 必须公开 ::openfsn::StringView direct string 参数');
  expectMatch(echoText.cAbi.sdk.cppBody, /::openfsn::detail::copyInString\(text, &ofsl_text_buf_, &ofsl_text_len_\)/, 'C++ SDK 必须经 copyInString 传入 char carrier');
  expectMatch(echoText.cAbi.sdk.cppBody, /ofsl_text_buf_, ofsl_text_len_/, 'C++ SDK 必须以 char* + len 调用 C ABI');
  expectMatch(echoBytes.cAbi.sdk.cppBody, /ofsl_data_buf_, ofsl_data_len_/, 'C++ SDK 必须保持 bytes uint8 carrier');
  expectMatch(echoProfile.cAbi.sdk.cppBody, /::openfsn::encodeCanonicalJson\(profile, ofsl_profile_json_\)/, 'C++ SDK 必须经 encodeCanonicalJson 编码复合类型');
});

test('C++ acceptMixed 必须按 char、uint8、uint8 顺序调用并经 OfsnAllocGuard RAII 自动逆序释放（零 catch）', () => {
  const { acceptMixed } = fixtureModels();
  const cppBody = acceptMixed.cAbi.sdk.cppBody;
  assert.doesNotMatch(cppBody, /\bcatch\b|\bthrow\b/u, 'v3 Header-Only C++ SDK 不得包含 try/catch/throw');
  const textGuardPos = cppBody.indexOf('::openfsn::detail::OfsnAllocGuard ofsl_text_guard_(ofsl_text_buf_);');
  const dataGuardPos = cppBody.indexOf('::openfsn::detail::OfsnAllocGuard ofsl_data_guard_(ofsl_data_buf_);');
  const jsonPos = cppBody.indexOf('::openfsn::encodeCanonicalJson(profile, ofsl_profile_json_);');
  assert.ok(textGuardPos >= 0 && dataGuardPos > textGuardPos && jsonPos > dataGuardPos,
    'C++ acceptMixed 必须按参数顺序构造 OfsnAllocGuard/Bytes RAII 守卫（作用域结束自动逆序释放）');
  const cCall = cppBody.match(new RegExp(`${escapeRegExp(acceptMixed.cAbi.cName)}\\(\\s*ofsl_text_buf_,\\s*ofsl_text_len_,\\s*ofsl_data_buf_,\\s*ofsl_data_len_,\\s*ofsl_profile_json_\\.empty\\(\\) \\? nullptr : ofsl_profile_json_\\.data\\(\\),\\s*static_cast<uint64_t>\\(ofsl_profile_json_\\.size\\(\\)\\)\\)`));
  assert.ok(cCall, 'C++ acceptMixed 必须依次传入 char pointer+length、bytes pointer+length、JSON pointer+length');
});

test('legacySingleBytes 必须保持 bytes-only', () => {
  const { echoText, legacyBytes } = fixtureModels();

  assert.equal(echoText.cAbi.legacySingleBytes, false);
  assert.equal(legacyBytes.cAbi.legacySingleBytes, true);
});

test('空串、非 ASCII、内嵌 NUL 必须由长度驱动而非 NUL 截断', () => {
  const { echoText } = fixtureModels();
  const directStringVectors = [
    { value: '', expectedByteLength: 0 },
    { value: '汉', expectedByteLength: 3 },
    { value: 'a\u0000b', expectedByteLength: 3 }
  ];
  const textEncoder = new TextEncoder();

  assert.deepEqual(
    directStringVectors.map(({ value }) => textEncoder.encode(value).byteLength),
    directStringVectors.map(({ expectedByteLength }) => expectedByteLength)
  );
  expectMatch(echoText.cAbi.glueBody, /text_len/, 'C glue snapshot 必须保留直接 string 长度');
  expectNoMatch(echoText.cAbi.glueBody, /\bstrlen\s*\(/, 'NUL vector 不得被 strlen 截断');
});
