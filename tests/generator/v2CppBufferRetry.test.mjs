import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  buildV2CppCanonicalSupport,
  buildV2CppSdkMethodBody,
} from '../../scripts/generator/lib/emit-context-sdk-v2-methods.mjs';

const baseHeader = readFileSync(resolve(import.meta.dirname, '../../cpp/runtime/ofsn_cpp_sdk_base.hpp'), 'utf8');

function buildStringReturnBody() {
  return buildV2CppSdkMethodBody(
    { publicOwner: 'Fixture' },
    {
      cName: 'ofsn_fixture_read',
      params: [],
      returns: { abiKind: 'string', logicalType: { type: 'string' } },
    },
    { moduleName: 'fixture', namedTypeModels: {} },
  );
}

function buildOptionalBufferReturnBody() {
  return buildV2CppSdkMethodBody(
    { publicOwner: 'Fixture' },
    {
      cName: 'ofsn_fixture_optional',
      params: [{ name: 'payload', cName: 'payload', marshalKind: 'buffer', abiKind: 'buffer' }],
      returns: {
        abiKind: 'utf8_json',
        logicalType: { type: 'optional', item: { type: 'string' } },
        isOptionalReturn: true,
      },
    },
    { moduleName: 'fixture', namedTypeModels: {} },
  );
}

function buildOptionalReturnWithoutInputBufferBody() {
  return buildV2CppSdkMethodBody(
    { publicOwner: 'Fixture' },
    {
      cName: 'ofsn_fixture_optional_without_input',
      params: [],
      returns: {
        abiKind: 'utf8_json',
        logicalType: { type: 'optional', item: { type: 'string' } },
        isOptionalReturn: true,
      },
    },
    { moduleName: 'fixture', namedTypeModels: {} },
  );
}

test('v2 C++ 输出经共享底座 callStringOutput/callBytesOutput/runTwoPhase 在 BUFFER_TOO_SMALL 时仅进行一次有界 retry', () => {
  const source = buildStringReturnBody();
  assert.match(source, /callStringOutput\("fixture",[\s\S]*ofsn_fixture_read\(b_, c_, l_\)/,
    'string 返回方法体必须委托给共享零异常 callStringOutput');
  assert.doesNotMatch(source, /\bthrow\b|OFSLError/, '生成方法体不得包含异常或 OFSLError');

  const helperStart = baseHeader.indexOf('runTwoPhase(');
  const helperEnd = baseHeader.indexOf('callStringOutput(', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'ofsn_cpp_sdk_base.hpp 必须定义 runTwoPhase 与 callBytesOutput');
  const helper = baseHeader.slice(helperStart, helperEnd);
  assert.equal((helper.match(/OFSN_ERR_BUFFER_TOO_SMALL/g) ?? []).length, 2,
    'callBytesOutput + runTwoPhase 必须恰好处理 probe 与一次正式调用的 BUFFER_TOO_SMALL');
  assert.doesNotMatch(helper, /while\s*\([^)]*BUFFER_TOO_SMALL/, 'retry 不得形成无界循环');
});

test('v2 C++ optional 输出必须经 OfsnAllocGuard 与 callOptionalBytesOutput 闭合 present、输入 owner 与溢出边界', () => {
  const source = buildOptionalBufferReturnBody();
  assert.match(source, /copyInBytes\(payload, &ofsl_payload_buf_, &ofsl_payload_len_\)/,
    '输入 bytes 必须经 copyInBytes 拷贝');
  assert.match(source, /OfsnAllocGuard ofsl_payload_guard_\(ofsl_payload_buf_\)/,
    '输入缓冲必须绑定 RAII OfsnAllocGuard 确保任意提前返回释放');
  assert.match(source, /callOptionalBytesOutput\("fixture",[\s\S]*ofsn_fixture_optional\(ofsl_payload_buf_, ofsl_payload_len_, b_, c_, l_, p_\)/,
    'optional 输出必须委托给共享 callOptionalBytesOutput');
  assert.match(source, /if \(!ofsl_raw_->has_value\(\)\) return R_::success\(::openfsn::nullopt\);/,
    'absent 分支必须返回 nullopt');
  assert.match(source, /::openfsn::decodeCanonicalJson<::openfsn::String>/,
    'present 分支必须走零异常 decodeCanonicalJson');

  const allocStart = baseHeader.indexOf('allocExact(');
  const optStart = baseHeader.indexOf('callOptionalBytesOutput(');
  assert.ok(allocStart >= 0 && optStart > allocStart, 'ofsn_cpp_sdk_base.hpp 必须定义 allocExact 与 callOptionalBytesOutput');
  assert.match(baseHeader.slice(allocStart, optStart), /SIZE_MAX/, 'allocExact 必须拒绝 uint64_t 到 size_t 溢出');
  const optHelper = baseHeader.slice(optStart, optStart + 1800);
  assert.equal((optHelper.match(/pres != 0 && pres != 1/g) ?? []).length, 2,
    'callOptionalBytesOutput 的 probe 与最终调用都必须校验非法 out_present');
  assert.equal(buildV2CppCanonicalSupport(), '', 'v3 Header-Only 模式不再内联旧 canonical support');
});

test('v2 C++ optional 无输入 buffer 时不得生成仅含空格的行', () => {
  assert.doesNotMatch(buildOptionalReturnWithoutInputBufferBody(), /^ +$/mu);
});
