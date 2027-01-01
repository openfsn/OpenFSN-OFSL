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
import {
  buildV2CppCanonicalSupport,
  buildV2CppOwnerJsonSupport,
} from '../../scripts/generator/lib/emit-context-sdk-v2-canonical-support.mjs';
import { cppV2Type } from '../../scripts/generator/lib/emit-context-sdk-v2-types.mjs';
import { buildTypescriptInlinePreamble } from '../../scripts/generator/lib/emit-context-sdk-preamble.mjs';
import { runNativeFixture, runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoUrl = new URL('../../', import.meta.url);

function runZeroExceptionCppFixture({ cwd, source, includeDirectories, executable, label }) {
  const compiler = ['clang++', 'g++', 'c++'].find((cmd) => {
    const probe = runReleaseProcess(cmd, ['--version'], { windowsHide: true });
    return !probe.error && probe.status === 0;
  });
  if (compiler) {
    const compile = runReleaseProcess(compiler, [
      '-std=c++20', '-fno-exceptions', '-Wall', '-Wextra', '-Werror',
      ...includeDirectories.flatMap((dir) => ['-I', dir]),
      source, '-o', executable,
    ], { cwd, windowsHide: true, timeout: 60_000 });
    if (compile.status !== 0) return { compile, run: null };
    const run = runReleaseProcess(executable, [], { cwd, windowsHide: true, timeout: 30_000 });
    return { compile, run };
  }
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `${label}: 无可用 C++20 编译器`);
    const quote = (value) => (/[\s&()^]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
    const args = [
      '/nologo', '/std:c++20', '/EHs-c-', '/D_HAS_EXCEPTIONS=0', '/utf-8', '/W4', '/WX',
      ...includeDirectories.map((dir) => `/I${dir}`),
      source, `/Fe:${executable}`,
    ];
    const compile = runWithVcvars({
      vcvars: tools.vcvars,
      cwd,
      commands: [`cl.exe ${args.map(quote).join(' ')}`],
      label,
      timeout: 60_000,
      temporaryDirectory: cwd,
    });
    const run = runReleaseProcess(executable, [], { cwd, windowsHide: true, timeout: 30_000 });
    return { compile, run };
  }
  assert.fail(`${label}: 未找到可用 C++20 编译器`);
}

const RUNTIME_ALLOC_STUBS = `
#include <cstdlib>
extern "C" {
void* ofsn_alloc(uint64_t size) { return std::malloc(size == 0U ? 1U : static_cast<size_t>(size)); }
void ofsn_free(void* ptr) { std::free(ptr); }
void* ofsn_realloc(void* ptr, uint64_t new_size) { return std::realloc(ptr, new_size == 0U ? 1U : static_cast<size_t>(new_size)); }
const char* ofsn_status_name_get(ofsn_status_t) { return "OFSN_ERR_STUB"; }
const char* ofsn_status_message_get(ofsn_status_t) { return "stub"; }
}
`;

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

test('json_value C++ SDK support 必须由零异常 ofsn_cpp_json.hpp 提供真实可编译 trait', () => {
  assert.equal(buildV2CppCanonicalSupport(), '', 'v3 Header-Only 模式不再内联整套 canonical support');

  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'json-value-canonical-projection'], 'cpp-support');
  const source = resolve(tempDir, 'json_value_support.cpp');
  const executable = resolve(tempDir, process.platform === 'win32' ? 'json_value_support.exe' : 'json_value_support');
  writeFileSync(source, `
#include "ofsn_cpp_json.hpp"
${RUNTIME_ALLOC_STUBS}

int main() {
  ::openfsn::JsonValue value = ::openfsn::JsonValue::emptyObject();
  if (!value.setMember("z", ::openfsn::JsonValue::number(1.5))) return 10;
  if (!value.setMember("a", ::openfsn::JsonValue::boolean(true))) return 11;
  const ::openfsn::JsonBudget budget{128, 16, 4, 16};
  ::openfsn::Bytes raw;
  if (::openfsn::encodeCanonicalJson(value, raw, budget) != OFSN_OK) return 1;
  const ::openfsn::StringView encodedView(reinterpret_cast<const char*>(raw.data()), raw.size());
  if (encodedView != "{\\"a\\":true,\\"z\\":1.5}") return 2;

  ::openfsn::JsonValue decoded;
  if (::openfsn::decodeCanonicalJson(raw.view(), decoded, budget) != OFSN_OK) return 3;
  if (decoded.kind != ::openfsn::JsonValue::Kind::object) return 4;

  const auto parsed = ::openfsn::JsonValue::parse(encodedView, budget);
  if (!parsed.ok() || parsed.value().kind != ::openfsn::JsonValue::Kind::object) return 5;
  const auto stringified = parsed.value().stringify(budget);
  if (!stringified.ok() || stringified.value().view() != encodedView) return 6;

  ::openfsn::JsonValue unsafeDecoded;
  if (::openfsn::decodeCanonicalJson(::openfsn::StringView("9007199254740992"), unsafeDecoded, budget)
      != OFSN_ERR_INVALID_ARG) return 7;

  ::openfsn::Bytes tooSmall;
  if (::openfsn::encodeCanonicalJson(value, tooSmall, ::openfsn::JsonBudget{4, 16, 4, 16})
      != OFSN_ERR_INVALID_ARG) return 8;
  return 0;
}
`, 'utf8');
  try {
    const result = runZeroExceptionCppFixture({
      cwd: tempDir,
      source,
      includeDirectories: [repoRoot, resolve(repoRoot, 'cpp/runtime')],
      executable,
      label: 'json_value C++ SDK shared trait',
    });
    assert.equal(result.compile.status, 0, `${result.compile?.stderr ?? ''}\n${result.compile?.stdout ?? ''}`);
    assert.equal(result.run?.status, 0, `rc=${result.run?.status}\n${result.run?.stderr ?? ''}\n${result.run?.stdout ?? ''}`);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('nested ConfigLookup JsonValue JsonTraits 在零异常下解码原始值与嵌套对象数组', () => {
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
    cppSdkNeedsJson: true,
    operationModels: [],
    namedTypeModels: { ConfigLookup: lookupModel },
    cppV2PublicTypeBindings: { json_value: '::openfsn::JsonValue' },
  };
  const ownerPart = { owner: 'config.ConfigLookup', cppNamespace: 'config', className: 'ConfigLookup' };
  const support = buildV2CppOwnerJsonSupport(ownerPart, context);
  assert.match(support, /decodeStructField\(p, "value", r\.value\)/u);

  const dto = `namespace openfsn::config { struct ConfigLookup {\n${lookupIdl.fields
    .map((field) => `  ${cppV2Type(field.type, context)} ${field.name}{};`).join('\n')}\n}; }`;
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'json-value-canonical-projection'], 'config-json-value-descriptor');
  const source = resolve(tempDir, 'config_json_value_descriptor.cpp');
  const executable = resolve(tempDir, process.platform === 'win32' ? 'config_json_value_descriptor.exe' : 'config_json_value_descriptor');
  writeFileSync(source, `
#include "ofsn_cpp_json.hpp"
${RUNTIME_ALLOC_STUBS}

${dto}
${support}

int main() {
  using Lookup = ::openfsn::config::ConfigLookup;
  using Kind = ::openfsn::JsonValue::Kind;

  Lookup primitive{};
  if (::openfsn::decodeCanonicalJson<Lookup>(
      ::openfsn::StringView(R"({"found":true,"source":"primitive","value":true})"), primitive) != OFSN_OK) return 10;
  if (!primitive.found || primitive.source.view() != "primitive"
      || primitive.value.kind != Kind::boolean || !primitive.value.booleanValue) return 1;

  Lookup nested{};
  if (::openfsn::decodeCanonicalJson<Lookup>(
      ::openfsn::StringView(R"({"found":true,"source":"nested","value":{"array":[true,null],"object":{"k":"v"}}})"), nested) != OFSN_OK) return 11;
  if (!nested.found || nested.source.view() != "nested" || nested.value.kind != Kind::object
      || nested.value.members.size() != 2U
      || nested.value.members[0].key.view() != "array"
      || nested.value.members[0].value.kind != Kind::array
      || nested.value.members[0].value.elements.size() != 2U
      || nested.value.members[1].key.view() != "object"
      || nested.value.members[1].value.kind != Kind::object) return 2;
  return 0;
}
`, 'utf8');
  try {
    const result = runZeroExceptionCppFixture({
      cwd: tempDir,
      source,
      includeDirectories: [repoRoot, resolve(repoRoot, 'cpp/runtime')],
      executable,
      label: 'nested ConfigLookup JsonValue JsonTraits',
    });
    assert.equal(result.compile.status, 0, `${result.compile?.stderr ?? ''}\n${result.compile?.stdout ?? ''}`);
    assert.equal(result.run?.status, 0, `rc=${result.run?.status}\n${result.run?.stderr ?? ''}\n${result.run?.stdout ?? ''}`);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});
