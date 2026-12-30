import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildV2CppCanonicalSupport,
  buildV2CppSdkMethodBody,
} from '../../scripts/generator/lib/emit-context-sdk-v2-methods.mjs';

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

test('v2 C++ 输出在正式调用仍返回 BUFFER_TOO_SMALL 时仅进行一次有界 retry', () => {
  const source = buildStringReturnBody();

  assert.equal(
    (source.match(/if \(status == OFSN_ERR_BUFFER_TOO_SMALL\)/g) ?? []).length,
    1,
    '正式调用后的 BUFFER_TOO_SMALL 必须只有一个 retry 分支',
  );
  assert.match(
    source,
    /if \(status == OFSN_ERR_BUFFER_TOO_SMALL\) \{[\s\S]*?ofsn_free\(out_buf\);[\s\S]*?out_buf = nullptr;[\s\S]*?status = ofsn_fixture_read\(out_buf, out_len, &out_len\);[\s\S]*?\}/,
    'retry 必须释放首个 owner、按新长度重分配并再次调用 C ABI',
  );
  assert.equal(
    (source.match(/(?:auto )?status = ofsn_fixture_read\(/g) ?? []).length,
    3,
    'C ABI 调用必须恰为 probe、正式调用、一次 retry',
  );
  assert.match(
    source,
    /status = ofsn_fixture_read\(out_buf, out_len, &out_len\);[\s\S]*?if \(status != OFSN_OK\) throw OFSLError\(status\);/,
    '第二次 BUFFER_TOO_SMALL 必须落到最终 status 检查并停止',
  );
  assert.doesNotMatch(source, /while \(status == OFSN_ERR_BUFFER_TOO_SMALL\)/,
    'retry 不得形成无界循环');
});

test('v2 C++ optional 输出必须闭合 present、输入 owner 与长度溢出边界', () => {
  const source = buildOptionalBufferReturnBody();
  const presentChecks = source.match(/if \(out_present != 0 && out_present != 1\) throw OFSLError\(OFSN_ERR_INTERNAL\);/g) ?? [];
  const outputLengthChecks = source.match(/if \(out_len > static_cast<std::uint64_t>\(std::numeric_limits<std::size_t>::max\(\)\)\) throw OFSLError\(OFSN_ERR_RESOURCE_EXHAUSTED\);/g) ?? [];

  assert.equal(presentChecks.length, 2,
    'probe 与最终成功调用都必须拒绝非法 out_present');
  assert.match(
    source,
    /if \(out_present == 0\) \{[\s\S]*?ofsn_free\(payload_buf\);[\s\S]*?payload_buf = nullptr;[\s\S]*?return std::nullopt;/,
    'probe absent 必须先释放输入 buffer 再返回 nullopt',
  );
  assert.match(
    source,
    /if \(status != OFSN_OK\) throw OFSLError\(status\);[\s\S]*?if \(out_present != 0 && out_present != 1\)/,
    '最终 status 必须先保留 C ABI 错误，再校验成功结果的 out_present',
  );
  assert.match(
    source,
    /if \(status != OFSN_OK\) throw OFSLError\(status\);[\s\S]*?if \(out_present != 0 && out_present != 1\)[\s\S]*?if \(out_present == 0\) \{[\s\S]*?ofsn_free\(out_buf\);[\s\S]*?ofsn_free\(payload_buf\);[\s\S]*?return std::nullopt;/,
    '正式或 retry absent 必须释放输出与输入并返回 nullopt',
  );
  assert.equal(outputLengthChecks.length, 2,
    '初次与 retry 分配前都必须拒绝 uint64_t 到 size_t 溢出');
  assert.match(buildV2CppCanonicalSupport({
    moduleName: 'fixture',
    idl: { services: {} },
    namedTypeModels: {},
    operationModels: [],
  }), /#include <limits>/, 'v2 C++ 公共 support 必须提供 numeric_limits 声明');
});

test('v2 C++ optional 无输入 buffer 时不得生成仅含空格的行', () => {
  assert.doesNotMatch(buildOptionalReturnWithoutInputBufferBody(), /^ +$/mu);
});
