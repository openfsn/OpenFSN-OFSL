// WHY：用业务无关的深层复合值一次性锁定 C ABI、C++ SDK、TS SDK 与 canonical JSON 的共同投影。
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { resolve } from 'node:path';

test('v2 Generator 通用深层复合值必须闭合三端类型与 canonical JSON roundtrip 投影', () => {
  const failures = [];
  const context = buildEmitContext({
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
    idl: deepCompositeFixture(),
    requestedModuleName: 'deep_projection_fixture',
    sdkSurface: 'DeepProjectionFixture',
    sdkTargetIds: ['cpp_sdk', 'ts'],
  }, failures);
  assert.deepEqual(failures, [], '深层复合 fixture 的通用 emit context 必须可构造');

  const cHeader = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const cppHeaderPlans = renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: 'dist/cpp_sdk/deep_projection_fixture/DeepProjectionFixture.hpp',
    outputPath: resolve('temp/deep-projection-fixture/DeepProjectionFixture.hpp'),
  }, context, failures);
  const cppHeader = cppHeaderPlans.map((plan) => plan.text).join('\n');
  const cppSource = cppHeader;
  const cppGlue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  const reportOwner = context.tsSdkOwnerParts.find((part) => part.owner === 'deep_projection_fixture.Report');
  const inspectorOwner = context.tsSdkOwnerParts.find((part) => part.owner === 'deep_projection_fixture.Inspector');
  assert.ok(reportOwner, '深层复合 fixture 必须生成 Report TS owner');
  assert.ok(inspectorOwner, '深层复合 fixture 必须生成 Inspector TS owner');
  const tsReport = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context,
    tsSdkOwnerPart: reportOwner,
  }, failures);
  const tsInspector = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context,
    tsSdkOwnerPart: inspectorOwner,
  }, failures);
  assert.deepEqual(failures, [], '深层复合 fixture 的通用模板必须全部渲染成功');

  const [fn] = context.functions;
  assert.equal(fn.cAbi.params[0].abiKind, 'utf8_json', '复合输入必须使用 UTF-8 JSON C ABI carrier');
  assert.equal(fn.cAbi.returns.abiKind, 'utf8_json', 'struct 结果必须使用 UTF-8 JSON C ABI carrier');
  assert.match(cHeader, /ofsn_status_t ofsn_records_list\(const uint8_t\* options, uint64_t options_len, uint8_t\* out_buf, uint64_t out_cap, uint64_t\* out_len\);/u);
  assert.match(cppGlue, /ofsl::deep_projection_fixture::list\(options, options_len, out_buf, out_cap, out_len\)/u);

  assert.match(cppHeader, /::openfsn::Array<::openfsn::deep_projection_fixture::Item> items\{\};/u);
  assert.match(cppHeader, /::openfsn::Optional<::openfsn::Array<::openfsn::deep_projection_fixture::Item>> optionalItems\{\};/u);
  assert.match(cppHeader, /::openfsn::Optional<::openfsn::Array<::openfsn::String>> optionalLabels\{\};/u);
  assert.match(cppHeader, /::openfsn::Optional<uint64_t> optionalSize\{\};/u);
  assert.match(tsReport, /readonly items!: Array<Item>;/u);
  assert.match(tsReport, /readonly optionalItems!: Array<Item> \| null;/u);
  assert.match(tsReport, /readonly optionalLabels!: Array<string> \| null;/u);
  assert.match(tsReport, /readonly optionalSize!: bigint \| null;/u);
  assert.match(tsInspector, /Promise<Report>/u);

  assert.match(cppSource, /#include "ofsn_cpp_json\.hpp"/u);
  assert.match(cppSource, /template <> struct JsonTraits<::openfsn::deep_projection_fixture::Item>/u);
  assert.match(cppSource, /template <> struct JsonTraits<::openfsn::deep_projection_fixture::Report>/u);
  assert.match(cppSource, /encodeStructField\(w, "items", v\.items,/u);
  assert.match(cppSource, /encodeStructField\(w, "optionalItems", v\.optionalItems,/u);
  assert.match(cppSource, /encodeStructField\(w, "optionalLabels", v\.optionalLabels,/u);
  assert.match(cppSource, /encodeStructField\(w, "optionalSize", v\.optionalSize,/u);
  assert.match(cppSource, /decodeStructField\(p, "items", r\.items\)/u);
  assert.match(cppSource, /decodeStructField\(p, "optionalItems", r\.optionalItems\)/u);
  assert.match(cppSource, /decodeStructField\(p, "optionalLabels", r\.optionalLabels\)/u);
  assert.match(cppSource, /decodeStructField\(p, "optionalSize", r\.optionalSize\)/u);
  assert.match(reportOwner.canonicalJsonTypesLiteral, /"optionalItems"/u);
  assert.match(reportOwner.canonicalJsonTypesLiteral, /"optionalLabels"/u);
  assert.match(reportOwner.canonicalJsonTypesLiteral, /"optionalSize"/u);
  assert.match(tsInspector, /encodeOfslCanonicalJson\(\{"type":"optional","item":\{"type":"Item"\}\}, options/u);
  assert.match(tsInspector, /decodeOfslCanonicalJson\(\{"type":"Report"\}/u);
});

function deepCompositeFixture() {
  return {
    encoding: { composite: 'utf8_json' },
    errors: { values: [] },
    idlVersion: '2.0.0',
    module: 'deep_projection_fixture',
    namespace: 'ofsl.deep_projection_fixture',
    types: {
      Item: {
        action: 'add',
        exposure: 'value_type',
        fields: [
          { name: 'id', type: { type: 'uint64' } },
          { name: 'label', type: { type: 'string' } },
        ],
        kind: 'struct',
        publicOwner: 'deep_projection_fixture.Item',
      },
      Report: {
        action: 'add',
        exposure: 'value_type',
        fields: [
          { name: 'items', type: { items: { type: 'Item' }, type: 'array' } },
          {
            name: 'optionalItems',
            type: { item: { items: { type: 'Item' }, type: 'array' }, type: 'optional' },
          },
          {
            name: 'optionalLabels',
            type: { item: { items: { type: 'string' }, type: 'array' }, type: 'optional' },
          },
          { name: 'optionalSize', type: { item: { type: 'uint64' }, type: 'optional' } },
        ],
        kind: 'struct',
        publicOwner: 'deep_projection_fixture.Report',
      },
    },
    services: {
      Inspector: {
        functions: {
          recordsList: {
            action: 'add',
            attributes: { async: false, requires: [], thread_safe: true },
            cSymbol: 'ofsn_records_list',
            errors: [],
            exposure: 'portable_api',
            generatedCoreAnchor: 'ofsl::deep_projection_fixture::list',
            params: [{ name: 'options', type: { item: { type: 'Item' }, type: 'optional' } }],
            publicMethod: 'list',
            publicOwner: 'deep_projection_fixture.Inspector',
            publicSubject: 'records',
            publicVerb: 'list',
            returns: { type: 'Report' },
          },
        },
      },
    },
  };
}
