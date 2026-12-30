import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  decodeOfslCanonicalJson,
  encodeOfslCanonicalJson,
} from '@openfsn/ofsl-runtime/canonicalJson';
import { buildCppCanonicalJsonAdapter } from '../../scripts/generator/lib/emit-context-cpp-canonical-json.mjs';
import { buildV2CppCanonicalSupport } from '../../scripts/generator/lib/emit-context-sdk-v2-canonical-support.mjs';
import { cppV2Type } from '../../scripts/generator/lib/emit-context-sdk-v2-types.mjs';
import { buildTypescriptInlinePreamble } from '../../scripts/generator/lib/emit-context-sdk-preamble.mjs';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoUrl = new URL('../../', import.meta.url);

test('json_value 生成面必须复用 OFSTD canonical leaf，不得生成模块私有 codec', () => {
  const param = {
    name: 'payload',
    cName: 'payload',
    abiKind: 'utf8_json',
    logicalType: { type: 'json_value' },
  };
  const functions = [{
    name: 'echo',
    generatedCoreAnchor: 'ofsl::json_value_probe::echo',
    cAbi: { params: [param] },
  }];

  const adapter = buildCppCanonicalJsonAdapter({ functions, types: {} });

  assert.equal(adapter.active, true);
  assert.match(adapter.aliases, /ofsl::ofstd::CanonicalJsonValue/);
  assert.doesNotMatch(adapter.aliases, /language|json_value_probe/i);
  assert.match(
    readFileSync(new URL('../../cpp/core/ofstd/ofstd_canonical_json.h', import.meta.url), 'utf8'),
    /class CanonicalJsonValidator|struct CanonicalJsonValue/,
  );

  const typescriptPreamble = buildTypescriptInlinePreamble({}, 'ts', '{}', 'json-value-probe');
  assert.match(typescriptPreamble, /JsonValue/);
  assert.doesNotMatch(typescriptPreamble, /language|json_value_probe/i);
});

test('json_value runtime 只接受 canonical UTF-8 JSON，并拒绝非 canonical 输入', () => {
  const value = {
    z: [true, null, 1.5],
    a: 'text',
  };
  const options = { profile: 'v2' };
  const encoded = encodeOfslCanonicalJson({ type: 'json_value' }, value, options);

  assert.equal(encoded, '{"a":"text","z":[true,null,1.5]}');
  assert.deepEqual(decodeOfslCanonicalJson({ type: 'json_value' }, encoded, options), value);
  assert.throws(
    () => encodeOfslCanonicalJson({ type: 'json_value' }, { value: Number.NaN }, options),
    /finite .*value expected/,
  );
  assert.throws(
    () => decodeOfslCanonicalJson({ type: 'json_value' }, '{"z":[],"a":"text"}', options),
    /non-canonical JSON/,
  );
});

test('json_value runtime 必须拒绝非法 UTF-8、危险对象形状和超安全整数', () => {
  const options = { profile: 'v2' };
  const typeRef = { type: 'json_value' };

  assert.throws(
    () => decodeOfslCanonicalJson(typeRef, new Uint8Array([0x22, 0xff, 0x22]), options),
    /UTF-8|encoding|invalid/i,
  );

  const sparse = [];
  sparse.length = 1;
  assert.throws(() => encodeOfslCanonicalJson(typeRef, sparse, options), /sparse/i);

  let getterCalls = 0;
  const getterValue = {};
  Object.defineProperty(getterValue, 'text', {
    enumerable: true,
    get() {
      getterCalls += 1;
      return 'must not be read';
    },
  });
  assert.throws(() => encodeOfslCanonicalJson(typeRef, getterValue, options), /accessor|get|data property/i);
  assert.equal(getterCalls, 0);

  const customPrototype = Object.create({ inherited: true });
  customPrototype.own = 'value';
  assert.throws(() => encodeOfslCanonicalJson(typeRef, customPrototype, options), /plain object|prototype/i);

  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => encodeOfslCanonicalJson(typeRef, cyclic, options), /circular|cycle/i);

  assert.throws(
    () => encodeOfslCanonicalJson(typeRef, Number.MAX_SAFE_INTEGER + 1, options),
    /safe integer|integer range/i,
  );
});

test('json_value 通用 encode/decode 必须执行显式 limits', () => {
  const typeRef = { type: 'json_value' };
  const options = { profile: 'v2', limits: { maxTotalBytes: 12, maxStringBytes: 4, maxDepth: 2, maxNodes: 4 } };

  assert.throws(
    () => encodeOfslCanonicalJson(typeRef, { text: '12345' }, options),
    /string|limit|budget/i,
  );
  assert.throws(
    () => encodeOfslCanonicalJson(typeRef, [[[null]]], options),
    /depth|limit|budget/i,
  );
  assert.throws(
    () => decodeOfslCanonicalJson(typeRef, '{"a":1,"b":2}', { profile: 'v2', limits: { maxNodes: 2 } }),
    /nodes|limit|budget/i,
  );
  assert.equal(
    encodeOfslCanonicalJson(typeRef, { ok: true }, { profile: 'v2', limits: { maxTotalBytes: 20, maxStringBytes: 8, maxDepth: 4, maxNodes: 8 } }),
    '{"ok":true}',
  );
});

test('JS 与 Native 对边界浮点必须输出逐字节一致的 canonical number', () => {
  const float64Values = [
    1e-7,
    1e21,
    1e-6,
    -0,
    Number.MIN_VALUE,
    2.2250738585072014e-308,
    Number.MAX_VALUE,
    1.0000000000000002,
    0.9999999999999999,
    1.2345678901234567,
    1.234567890123456,
  ];
  const float32Values = [
    1e-7,
    1e21,
    1e-6,
    -0,
    1.401298464324817e-45,
    1.1754943508222875e-38,
    3.4028234663852886e38,
    1.0000001192092896,
    0.9999999403953552,
  ];
  const expectedRows = [
    ...float64Values.map((value) => `D|${encodeOfslCanonicalJson({ type: 'float64' }, value, { profile: 'v2' })}`),
    ...float32Values.map((value) => `F|${encodeOfslCanonicalJson({ type: 'float32' }, value, { profile: 'v2' })}`),
  ];

  const tempDir = mkRepoTempDir(fileURLToPath(repoUrl), ['tests', 'json-value-canonical-projection'], 'float-boundary');
  const source = resolve(tempDir, 'canonical_float_boundary.cpp');
  const executable = resolve(tempDir, process.platform === 'win32' ? 'canonical_float_boundary.exe' : 'canonical_float_boundary');
  writeFileSync(source, `
#include "cpp/core/ofstd/ofstd_canonical_json.h"
#include <iostream>
#include <limits>

int main() {
  const double float64Values[] = {
      1e-7, 1e21, 1e-6, -0.0, std::numeric_limits<double>::denorm_min(),
      std::numeric_limits<double>::min(), std::numeric_limits<double>::max(),
      1.0000000000000002, 0.9999999999999999, 1.2345678901234567, 1.234567890123456};
  const float float32Values[] = {
      1e-7f, 1e21f, 1e-6f, -0.0f, std::numeric_limits<float>::denorm_min(),
      std::numeric_limits<float>::min(), std::numeric_limits<float>::max(),
      1.0000001192092896f, 0.9999999403953552f};
  for (const auto value : float64Values) {
    std::cout << "D|" << ::ofsl::ofstd::CanonicalJsonValidator::formatNumber(value) << '\\n';
  }
  for (const auto value : float32Values) {
    std::cout << "F|" << ::ofsl::ofstd::CanonicalJsonValidator::formatNumber(value) << '\\n';
  }
  return 0;
}
`, 'utf8');
  try {
    const result = runNativeFixture({
      cwd: tempDir,
      sources: [source],
      includeDirectories: [fileURLToPath(repoUrl)],
      output: executable,
      label: 'json_value float boundary parity',
      compileTimeout: 60_000,
      runTimeout: 30_000,
    });
    assert.equal(result.compile.status, 0, `${result.compile?.stderr ?? ''}\n${result.compile?.stdout ?? ''}`);
    assert.equal(result.run?.status, 0, `${result.run?.stderr ?? ''}\n${result.run?.stdout ?? ''}`);
    const actualRows = result.run.stdout.trim().split(/\r?\n/u);
    const expectedRowsBytes = expectedRows.map((row) => [...Buffer.from(row, 'utf8')]);
    const actualRowsBytes = actualRows.map((row) => [...Buffer.from(row, 'utf8')]);
    const expectedText = expectedRows.join('\n');
    const actualText = actualRows.join('\n');
    assert.deepEqual(
      actualRowsBytes,
      expectedRowsBytes,
      `Native/JS canonical bytes 不一致\nexpected=${expectedText}\nactual=${actualText}`,
    );
  } finally {
    cleanupRepoTempDir(fileURLToPath(repoUrl), tempDir);
  }
});

test('index.d.ts 必须声明 canonical limits 全字段及 safe-integer 范围', () => {
  const declaration = readFileSync(new URL('../../packages/ofsl-runtime/dist/index.d.ts', import.meta.url), 'utf8');
  const limits = declaration.match(/export interface OfslCanonicalJsonLimits\s*\{[\s\S]*?\n\}/u)?.[0] ?? '';

  assert.notEqual(limits, '', '缺少 OfslCanonicalJsonLimits 声明');
  for (const field of ['maxTotalBytes', 'maxStringBytes', 'maxDepth', 'maxNodes']) {
    assert.match(limits, new RegExp(`\\b${field}\\s*:\\s*number\\b`));
  }
  assert.match(limits, /safe integer|MAX_SAFE_INTEGER/u);
  const options = declaration.match(/export interface OfslCanonicalJsonOptions\s*\{[\s\S]*?\n\}/u)?.[0] ?? '';
  assert.match(options, /limits\?:\s*OfslCanonicalJsonLimits/u);
});

test('json_value C++ SDK support 必须为 shared CanonicalJsonValue 提供真实可编译 trait', () => {
  const support = buildV2CppCanonicalSupport({
    moduleName: 'json_value_probe',
    serviceName: 'Probe',
    namedTypeModels: {},
    operationModels: [],
    idl: { services: { Probe: { functions: {} } } },
  });
  assert.match(support, /CanonicalTraits<CanonicalJsonValue>/);
  assert.match(support, /JsonBudget& budget/);

  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'json-value-canonical-projection'], 'cpp-support');
  const source = resolve(tempDir, 'json_value_support.cpp');
  const executable = resolve(tempDir, process.platform === 'win32' ? 'json_value_support.exe' : 'json_value_support');
  writeFileSync(source, `
#include "cpp/core/ofstd/ofstd_canonical_json.h"
#include <cstdint>
#include <map>
#include <optional>
#include <set>
#include <type_traits>
#include <vector>

${support}

int main() {
  ::openfsn::JsonValue value = ::openfsn::JsonValue::object({
    {"z", ::openfsn::JsonValue::number(1.5)},
    {"a", ::openfsn::JsonValue::boolean(true)},
  });
  const ::ofsl::ofstd::JsonBudget budget{128, 16, 4, 16};
  const auto raw = ::openfsn::json_value_probe::ofsl_v2::encode(value, budget);
  const auto decoded = ::openfsn::json_value_probe::ofsl_v2::decode<::openfsn::JsonValue>(raw, budget);
  const std::string unsafeText = "9007199254740992";
  const ::ofsl::ofstd::ByteStorage unsafeRaw(unsafeText.begin(), unsafeText.end());
  try {
    (void)::ofsl::ofstd::decodeCanonicalJsonValue(
        unsafeRaw, ::ofsl::ofstd::kCanonicalJsonValueDescriptor, budget);
    return 2;
  } catch (const std::invalid_argument&) {
  }
  try {
    (void)::openfsn::json_value_probe::ofsl_v2::encode(value,
        ::ofsl::ofstd::JsonBudget{4, 16, 4, 16});
    return 1;
  } catch (const std::invalid_argument&) {
    return decoded.kind == ::ofsl::ofstd::CanonicalJsonValue::Kind::object ? 0 : 1;
  }
}
`, 'utf8');
  try {
    const result = runNativeFixture({
      cwd: tempDir,
      sources: [source, resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp')],
      includeDirectories: [repoRoot, resolve(repoRoot, 'cpp/core/ofstd')],
      output: executable,
      label: 'json_value C++ SDK shared trait',
      compileTimeout: 60_000,
      runTimeout: 30_000,
    });
    assert.equal(result.compile.status, 0, `${result.compile?.stderr ?? ''}\n${result.compile?.stdout ?? ''}`);
    assert.equal(result.run?.status, 0, `${result.run?.stderr ?? ''}\n${result.run?.stdout ?? ''}`);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('nested ConfigLookup JsonValue descriptor decodes non-null primitive and object/array values', (t) => {
  const repoRoot = fileURLToPath(repoUrl);
  const idl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/config/config.json'), 'utf8'));
  const lookupIdl = idl.types.ConfigLookup;
  assert.ok(lookupIdl, 'Config IDL 必须声明 ConfigLookup');
  const lookupModel = {
    name: 'ConfigLookup',
    kind: lookupIdl.kind,
    publicOwner: lookupIdl.publicOwner,
    fields: lookupIdl.fields.map((field) => ({ name: field.name, logicalType: field.type })),
  };
  const context = {
    moduleName: 'config',
    serviceName: 'Config',
    idl,
    operationModels: [],
    namedTypeModels: { ConfigLookup: lookupModel },
    cppV2PublicTypeBindings: { json_value: '::openfsn::JsonValue' },
  };
  const support = buildV2CppCanonicalSupport(context);
  assert.match(support, /\{"value", &::ofsl::ofstd::kCanonicalJsonValueDescriptor\}/u);

  const dto = `namespace openfsn::config { struct ConfigLookup {\n${lookupIdl.fields
    .map((field) => `  ${cppV2Type(field.type, context)} ${field.name}{};`).join('\n')}\n}; }`;
  const tempDir = mkRepoTempDir(repoRoot, ['temp', 'generator'], 'config-json-value-descriptor');
  const source = resolve(tempDir, 'config_json_value_descriptor.cpp');
  const executable = resolve(tempDir, process.platform === 'win32' ? 'config_json_value_descriptor.exe' : 'config_json_value_descriptor');
  writeFileSync(source, `
#include "cpp/core/ofstd/ofstd_canonical_json.h"
#include <string>
#include <string_view>
#include <vector>

${dto}
${support}

int main() {
  using Lookup = ::openfsn::config::ConfigLookup;
  using Kind = ::ofsl::ofstd::CanonicalJsonValue::Kind;
  const auto decode = [](std::string_view text) {
    const ::ofsl::ofstd::ByteStorage raw(text.begin(), text.end());
    const auto wire = ::ofsl::ofstd::decodeCanonicalJsonValue(
        raw, ::openfsn::config::ofsl_v2::CanonicalTraits<Lookup>::descriptor());
    return ::openfsn::config::ofsl_v2::fromCanonical<Lookup>(wire);
  };

  const auto primitive = decode(R"({"found":true,"source":"primitive","value":true})");
  if (!primitive.found || primitive.source != "primitive"
      || primitive.value.kind != Kind::boolean || !primitive.value.booleanValue) return 1;

  const auto nested = decode(R"({"found":true,"source":"nested","value":{"array":[true,null],"object":{"k":"v"}}})");
  if (!nested.found || nested.source != "nested" || nested.value.kind != Kind::object
      || nested.value.members.size() != 2U
      || nested.value.members[0].first != "array"
      || nested.value.members[0].second.kind != Kind::array
      || nested.value.members[0].second.elements.size() != 2U
      || nested.value.members[1].first != "object"
      || nested.value.members[1].second.kind != Kind::object) return 2;
  return 0;
}
`, 'utf8');
  try {
    const result = runNativeFixture({
      cwd: tempDir,
      sources: [source, resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp')],
      includeDirectories: [repoRoot, resolve(repoRoot, 'cpp/core/ofstd')],
      output: executable,
      label: 'nested ConfigLookup JsonValue descriptor',
      compileTimeout: 60_000,
      runTimeout: 30_000,
    });
    assert.equal(result.compile.status, 0, `${result.compile?.stderr ?? ''}\n${result.compile?.stdout ?? ''}`);
    assert.equal(result.run?.status, 0, `${result.run?.stderr ?? ''}\n${result.run?.stdout ?? ''}`);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});
