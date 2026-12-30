import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
  buildOperationCHeader,
  buildOperationGlue,
  buildOperationModel,
  buildOperationSdkProjection,
} from '../../scripts/generator/lib/operation-model.mjs';
import {
  buildV2CppSdkMethodBody,
  buildV2WasmSdkMethodBody,
} from '../../scripts/generator/lib/emit-context-sdk-v2-methods.mjs';
import {
  buildDeferredOperationModel,
  buildDeferredOperationSdkProjection,
} from '../../scripts/generator/lib/deferred-operation-model.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

test('入口时间只传给显式启用的私有 Core anchor', () => {
  const makeContext = (capture) => {
    const idl = strictAsyncFixture();
    const fn = idl.services.Inspector.functions.inspect;
    fn.params.push({ name: 'entryTime', type: { type: 'int32' } });
    if (capture !== undefined) fn.attributes.capture_entry_time = capture;
    const failures = [];
    const context = buildEmitContext({
      coreBinding: 'generated_core_anchor', deliveryProfile: 'test_fixture', idl,
      requestedModuleName: 'nested_core_fixture', sdkSurface: 'NestedCoreFixture', sdkTargetIds: [],
    }, failures);
    assert.deepEqual(failures, []);
    return context;
  };
  const ordinary = makeContext(undefined);
  const disabled = makeContext(false);
  const captured = makeContext(true);
  assert.equal(disabled.operationGlue, ordinary.operationGlue);
  assert.deepEqual(disabled.generatedCoreAnchorBindings, ordinary.generatedCoreAnchorBindings);
  assert.equal(ordinary.cAbiGlueNeedsChrono, false);
  assert.equal(captured.cAbiGlueNeedsChrono, true);
  const failures = [];
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', { ...captured, functions: [] }, failures);
  assert.deepEqual(failures, []);
  assert.equal((glue.match(/#include <chrono>/gu) ?? []).length, 1);
  assert.equal(captured.operationCHeaders.join('\n'), ordinary.operationCHeaders.join('\n'));
  assert.deepEqual(captured.functions[0].operationSdkProjection, ordinary.functions[0].operationSdkProjection);
  assert.deepEqual(captured.generatedCoreAnchorBindings[0].params, [
    'std::chrono::steady_clock::time_point', 'const ofsl::ofstd::CanonicalJsonValue&', 'uint64_t', 'int32_t entry_time',
  ]);
  assert.match(captured.operationGlue, /ofsn_nested_info\([^\n]+\) \{\n  const auto entry_time_2 = std::chrono::steady_clock::now\(\);/u);
  assert.match(captured.operationGlue, /inspect\(entry_time_2, options_typed, options_len, entry_time\)/u);
  assert.doesNotMatch(ordinary.operationGlue, /steady_clock|entry_time_2/u);
});

test('普通 async 的闭合 struct 入参必须在 Core 前拒绝未知字段', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行严格入参 fixture');
    return;
  }
  const idl = strictAsyncFixture();
  const failures = [];
  const context = buildEmitContext({
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
    idl,
    requestedModuleName: 'nested_core_fixture',
    sdkSurface: 'NestedCoreFixture',
    sdkTargetIds: [],
  }, failures);
  assert.deepEqual(failures, []);
  assert.doesNotMatch(context.cppCanonicalJsonAdapter.descriptors, /kEmptyCanonicalJsonFields\[\]/);
  assert.deepEqual(context.generatedCoreAnchorBindings[0].params, [
    'const ofsl::ofstd::CanonicalJsonValue&', 'uint64_t',
  ]);
  const limitCheck = /options_len\s*>\s*256(?:ULL)?/u.exec(context.operationGlue);
  assert.ok(limitCheck && limitCheck.index < context.operationGlue.indexOf('ofsl::ofstd::decodeCanonicalJsonValue('), '必须在复制 carrier 之前检查上限');
  const ofstdHeader = resolve(repoRoot, 'cpp/core/ofstd/ofstd_canonical_json.h').replaceAll('\\', '/');
  const runtimeSource = resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp').replaceAll('\\', '/');
  const source = `#include <cstdint>
#include <cstring>
#include <new>
#include <string>
#include <vector>
#include "${runtimeSource}"
#include "${ofstdHeader}"
${context.operationCHeaders.join('\n')}
namespace {
${context.cppCanonicalJsonAdapter.descriptors}
int g_core_calls = 0;
}
namespace ofsl::nested_core_fixture {
ofsn_status_t inspect(const ofsl::ofstd::CanonicalJsonValue&, std::uint64_t) noexcept;
}
${context.operationGlue}
namespace ofsl::nested_core_fixture {
ofsn_status_t inspect(const ofsl::ofstd::CanonicalJsonValue& value, std::uint64_t wire_size) noexcept {
  ++g_core_calls;
  if (value.kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value) return wire_size == 4 ? OFSN_OK : OFSN_ERR_INTERNAL;
  const auto& items = ofsl::ofstd::canonicalJsonMember(value, "items");
  if (items.kind != ofsl::ofstd::CanonicalJsonValue::Kind::array || items.elements.size() != 1) return OFSN_ERR_INTERNAL;
  const auto& member = ofsl::ofstd::canonicalJsonMember(items.elements[0], "value");
  if (member.kind != ofsl::ofstd::CanonicalJsonValue::Kind::signed_integer || member.signedValue != 1) return OFSN_ERR_INTERNAL;
  const auto& id = ofsl::ofstd::canonicalJsonMember(items.elements[0], "id");
  if (id.kind != ofsl::ofstd::CanonicalJsonValue::Kind::signed_integer || id.signedValue != 9'007'199'254'740'993LL) return OFSN_ERR_INTERNAL;
  const auto& payload = ofsl::ofstd::canonicalJsonMember(items.elements[0], "payload");
  if (payload.kind != ofsl::ofstd::CanonicalJsonValue::Kind::bytes || payload.bytesValue.size() != 2
      || payload.bytesValue[0] != 0 || payload.bytesValue[1] != 1) return OFSN_ERR_INTERNAL;
  const auto& note = ofsl::ofstd::canonicalJsonMember(value, "note");
  if (note.kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value) {
    if (wire_size != std::strlen(R"({"empty":{},"items":[{"id":"9007199254740993","payload":"AAE","value":1}],"note":null})")) return OFSN_ERR_INTERNAL;
  } else if (note.kind != ofsl::ofstd::CanonicalJsonValue::Kind::string || wire_size != 256) {
    return OFSN_ERR_INTERNAL;
  }
  return OFSN_OK;
}
}
int main() {
  using Operation = ofsn_nested_info_operation_t;
  auto call = [](const char* text, Operation** output) {
    return ofsn_nested_info(reinterpret_cast<const std::uint8_t*>(text), std::strlen(text), output);
  };
  Operation* operation = nullptr;
  if (call("null", &operation) != OFSN_OK || operation == nullptr || g_core_calls != 1) return 10;
  if (ofsn_nested_info_operation_take(operation) != OFSN_OK) return 18;
  if (ofsn_nested_info_operation_destroy(operation) != OFSN_OK) return 11;
  operation = nullptr;
  if (call(R"({"empty":{},"items":[{"id":"9007199254740993","payload":"AAE","value":1}],"note":null})", &operation) != OFSN_OK || operation == nullptr || g_core_calls != 2) return 12;
  if (ofsn_nested_info_operation_take(operation) != OFSN_OK) return 19;
  if (ofsn_nested_info_operation_destroy(operation) != OFSN_OK) return 13;
  std::string boundary = R"({"empty":{},"items":[{"id":"9007199254740993","payload":"AAE","value":1}],"note":""})";
  boundary.insert(boundary.size() - 2, 256 - boundary.size(), 'x');
  std::string oversized = boundary;
  oversized.insert(oversized.size() - 2, 1, 'x');
  Operation sentinel{};
  operation = &sentinel;
  if (oversized.size() != 257 || call(oversized.c_str(), &operation) != OFSN_ERR_RESOURCE_EXHAUSTED
      || operation != nullptr || g_core_calls != 2) return 15;
  if (boundary.size() != 256 || call(boundary.c_str(), &operation) != OFSN_OK || operation == nullptr || g_core_calls != 3) return 16;
  if (ofsn_nested_info_operation_take(operation) != OFSN_OK) return 20;
  if (ofsn_nested_info_operation_destroy(operation) != OFSN_OK) return 17;
  for (const auto* invalid : {
      R"({"empty":{},"host":"remote","items":[{"id":"9007199254740993","payload":"AAE","value":1}],"note":null})",
      R"({"empty":{},"items":[{"id":"9007199254740993","payload":"AAE","secretRef":"x","value":1}],"note":null})",
      R"({"empty":{"extra":1},"items":[{"id":"9007199254740993","payload":"AAE","value":1}],"note":null})",
      R"({"empty":{},"items":[{"id":"9007199254740993","payload":"AAE","value":1}]})"}) {
    operation = &sentinel;
    if (call(invalid, &operation) != OFSN_ERR_INVALID_ARG || operation != nullptr || g_core_calls != 3) return 14;
  }
  return 0;
}
`;
  compileAndRun(t, compiler, source, 'async-strict-input');
});

test('普通 async 的闭合入参局部值不得与其他 C 形参重名', () => {
  const idl = strictAsyncFixture();
  idl.services.Inspector.functions.inspect.params.push({
    name: 'optionsTyped', type: { type: 'optional', item: { type: 'Envelope' } },
  });
  const failures = [];
  const context = buildEmitContext({
    coreBinding: 'generated_core_anchor', deliveryProfile: 'test_fixture', idl,
    requestedModuleName: 'nested_core_fixture', sdkSurface: 'NestedCoreFixture', sdkTargetIds: [],
  }, failures);

  assert.deepEqual(failures, []);
  assert.deepEqual(context.generatedCoreAnchorBindings[0].params, [
    'const ofsl::ofstd::CanonicalJsonValue&', 'uint64_t',
    'const ofsl::ofstd::CanonicalJsonValue&', 'uint64_t',
  ]);
  assert.match(context.operationGlue, /CanonicalJsonValue options_typed_2;/u);
  assert.match(context.operationGlue, /options_typed_2 = ofsl::ofstd::decodeCanonicalJsonValue\(/u);
  assert.match(context.operationGlue, /CanonicalJsonValue options_typed_typed;/u);
  assert.match(context.operationGlue, /inspect\(options_typed_2, options_len, options_typed_typed, options_typed_len\)/u);
});

test('普通 async 接受与生成变量重名的合法入参并可编译执行', (t) => {
  const idl = strictAsyncFixture();
  idl.services.Inspector.functions.inspect.params.push(
    { name: 'optionsTyped', type: { type: 'int32' } },
    { name: 'optionsWireSize', type: { type: 'int32' } },
    { name: 'carrier', type: { type: 'optional', item: { type: 'Envelope' } } },
    { name: 'carrierTyped', type: { type: 'int32' } },
    { name: 'carrierWireSize', type: { type: 'int32' } },
  );
  const failures = [];
  const context = buildEmitContext({
    coreBinding: 'generated_core_anchor', deliveryProfile: 'test_fixture', idl,
    requestedModuleName: 'nested_core_fixture', sdkSurface: 'NestedCoreFixture', sdkTargetIds: [],
  }, failures);
  assert.deepEqual(failures, []);
  const binding = context.generatedCoreAnchorBindings[0];
  assert.deepEqual(binding.params, [
    'const ofsl::ofstd::CanonicalJsonValue&', 'uint64_t',
    'int32_t options_typed', 'int32_t options_wire_size',
    'const ofsl::ofstd::CanonicalJsonValue&', 'uint64_t',
    'int32_t carrier_typed', 'int32_t carrier_wire_size',
  ]);
  assert.match(context.operationCHeaders.join('\n'), /int32_t options_typed, int32_t options_wire_size, const uint8_t\* carrier, uint64_t carrier_len, int32_t carrier_typed, int32_t carrier_wire_size/u);

  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行同名入参 fixture');
    return;
  }
  const ofstdHeader = resolve(repoRoot, 'cpp/core/ofstd/ofstd_canonical_json.h').replaceAll('\\', '/');
  const runtimeSource = resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp').replaceAll('\\', '/');
  const source = `#include <cstdint>
#include <cstring>
#include <new>
#include <vector>
#include "${runtimeSource}"
#include "${ofstdHeader}"
${context.operationCHeaders.join('\n')}
namespace {
${context.cppCanonicalJsonAdapter.descriptors}
int g_core_calls = 0;
}
namespace ${binding.namespace} {
ofsn_status_t ${binding.symbol}(${binding.params.join(', ')}) noexcept;
}
${context.operationGlue}
namespace ${binding.namespace} {
ofsn_status_t inspect(const ofsl::ofstd::CanonicalJsonValue& first, std::uint64_t first_length,
                      std::int32_t first_typed, std::int32_t first_wire_size,
                      const ofsl::ofstd::CanonicalJsonValue& second, std::uint64_t second_length,
                      std::int32_t second_typed, std::int32_t second_wire_size) noexcept {
  ++g_core_calls;
  return first.kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value && first_length == 4
      && second.kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value && second_length == 4
      && first_typed == 11 && first_wire_size == 12 && second_typed == 13 && second_wire_size == 14
      ? OFSN_OK : OFSN_ERR_INTERNAL;
}
}
int main() {
  const auto* input = reinterpret_cast<const std::uint8_t*>("null");
  ofsn_nested_info_operation_t* operation = nullptr;
  if (ofsn_nested_info(input, 4, 11, 12, input, 4, 13, 14, &operation) != OFSN_OK
      || operation == nullptr || g_core_calls != 1) return 1;
  if (ofsn_nested_info_operation_take(operation) != OFSN_OK) return 2;
  if (ofsn_nested_info_operation_destroy(operation) != OFSN_OK) return 3;
  const auto* invalid = reinterpret_cast<const std::uint8_t*>("[]");
  operation = nullptr;
  if (ofsn_nested_info(input, 4, 11, 12, invalid, 2, 13, 14, &operation) != OFSN_ERR_INVALID_ARG
      || operation != nullptr || g_core_calls != 1) return 4;
  return 0;
}
`;
  compileAndRun(t, compiler, source, 'async-canonical-name-collisions');
});

test('普通 async 闭合具名返回复用生成的 descriptor 编码 owned 值', (t) => {
  const idl = strictAsyncFixture();
  idl.services.Inspector.functions.inspect.returns = { type: 'Envelope' };
  const failures = [];
  const context = buildEmitContext({
    coreBinding: 'generated_core_anchor', deliveryProfile: 'test_fixture', idl,
    requestedModuleName: 'nested_core_fixture', sdkSurface: 'NestedCoreFixture', sdkTargetIds: [],
  }, failures);
  assert.deepEqual(failures, []);
  assert.match(context.cppCanonicalJsonAdapter.bridges,
    /generatedCanonicalEncodeEnvelope\(\s*const ofsl::ofstd::CanonicalJsonValue&/u);
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 typed 输出 fixture');
    return;
  }
  const ofstdHeader = resolve(repoRoot, 'cpp/core/ofstd/ofstd_canonical_json.h').replaceAll('\\', '/');
  const runtimeSource = resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp').replaceAll('\\', '/');
  const source = `#include <cstdint>
#include <cstring>
#include <new>
#include <optional>
#include <vector>
#include "${runtimeSource}"
#include "${ofstdHeader}"
${context.operationCHeaders.join('\n')}
namespace {
${context.cppCanonicalJsonAdapter.descriptors}
}
namespace ofsl::nested_core_fixture {
${context.cppCanonicalJsonAdapter.aliases}
${context.cppCanonicalJsonAdapter.lowering}
${context.cppCanonicalJsonAdapter.bridges}
ofsn_status_t inspect(const ofsl::ofstd::CanonicalJsonValue&, std::uint64_t,
                      std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
}
${context.operationGlue}
namespace ofsl::nested_core_fixture {
ofsn_status_t inspect(const ofsl::ofstd::CanonicalJsonValue& input, std::uint64_t,
                      std::uint8_t* out, std::uint64_t capacity, std::uint64_t* length) noexcept {
  const auto& items = ofsl::ofstd::canonicalJsonMember(input, "items");
  if (items.elements.size() != 1) return OFSN_ERR_INVALID_ARG;
  const ofsl::ofstd::JsonBudget budget{256, 256, 64, 65536};
  return generatedCanonicalEncodeEnvelope(input, out, capacity, length, budget);
}
}
int main() {
  const char* input = R"({"empty":{},"items":[{"id":"9007199254740993","payload":"AAE","value":1}],"note":null})";
  ofsn_nested_info_operation_t* operation = nullptr;
  if (ofsn_nested_info(reinterpret_cast<const std::uint8_t*>(input), std::strlen(input), &operation) != OFSN_OK) return 1;
  std::uint8_t output[128]{};
  std::uint64_t length = 0;
  if (ofsn_nested_info_operation_take_json(operation, output, sizeof(output), &length) != OFSN_OK) return 2;
  if (length != std::strlen(input) || std::memcmp(output, input, static_cast<std::size_t>(length)) != 0) return 3;
  if (ofsn_nested_info_operation_destroy(operation) != OFSN_OK) return 4;
  const auto unknown = ofsl::ofstd::CanonicalJsonValue::object({
      {"empty", ofsl::ofstd::CanonicalJsonValue::object({})},
      {"items", ofsl::ofstd::CanonicalJsonValue::array({})},
      {"note", {}}, {"secret", ofsl::ofstd::CanonicalJsonValue::string("x")}});
  const ofsl::ofstd::JsonBudget budget{128, 128, 64, 65536};
  if (ofsl::nested_core_fixture::generatedCanonicalEncodeEnvelope(unknown, output, sizeof(output), &length, budget)
      != OFSN_ERR_INVALID_ARG) return 5;
  return 0;
}
`;
  compileAndRun(t, compiler, source, 'async-canonical-output');
});

test('async resource operation 必须 typed take、单次转移并在未 take 时走 canonical destroy', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 resource ownership fixture');
    return;
  }
  const cAbi = resourceCAbi();
  const model = resourceOperationModel();
  const header = buildOperationCHeader({ model, cAbi });
  const glue = buildOperationGlue({ model, cAbi, generatedCoreAnchor: 'ofsl::network_tcp::connect' });

  assert.equal(model.takeSymbol, 'ofsn_tcp_connect_operation_take_socket');
  assert.match(header, /ofsn_tcp_connect_operation_take_socket\([^;]*ofsn_tcp_socket_t\*\* out_resource\)/);
  assert.doesNotMatch(header, /void\*\* out_resource/);
  assert.match(glue, /ofsn_tcp_socket_destroy\(operation->resource_value\)/);

  const source = `#include <cstdint>
#include <new>
#include <vector>

using ofsn_status_t = std::int32_t;
#define OFSN_OK 0
#define OFSN_ERR_NULL_PTR -1
#define OFSN_ERR_INVALID_ARG -2
#define OFSN_ERR_BUFFER_TOO_SMALL -3
#define OFSN_ERR_NOT_INITIALIZED -4
#define OFSN_ERR_INTERNAL -5
#define OFSN_ERR_RESOURCE_EXHAUSTED -6
#define OFSN_ERR_PERMISSION_DENIED -7
#define OFSN_ERR_BUSY -9

typedef struct ofsn_tcp_socket ofsn_tcp_socket_t;
${header}

struct ofsn_tcp_socket { int value = 0; };
namespace {
int g_connect_calls = 0;
int g_destroy_calls = 0;
}

ofsn_status_t ofsn_tcp_socket_destroy(ofsn_tcp_socket_t* socket) {
  if (socket == nullptr) return OFSN_ERR_NULL_PTR;
  ++g_destroy_calls;
  delete socket;
  return OFSN_OK;
}

namespace ofsl::network_tcp {
ofsn_status_t connect(ofsn_tcp_socket_t** out_handle) noexcept;
}

${glue}

namespace ofsl::network_tcp {
ofsn_status_t connect(ofsn_tcp_socket_t** out_handle) noexcept {
  ++g_connect_calls;
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = new (std::nothrow) ofsn_tcp_socket_t();
  return *out_handle == nullptr ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_OK;
}
}

int main() {
  ofsn_tcp_connect_operation_t* operation = nullptr;
  if (ofsn_tcp_connect(&operation) != OFSN_OK || operation == nullptr || g_connect_calls != 1) return 10;
  ofsn_network_tcp_operation_state_t state{};
  if (ofsn_tcp_connect_operation_poll(operation, &state) != OFSN_OK || state != OFSN_NETWORK_TCP_OPERATION_READY) return 11;
  if (ofsn_tcp_connect_operation_cancel(operation) != OFSN_ERR_BUSY) return 16;
  if (ofsn_tcp_connect_operation_poll(operation, &state) != OFSN_OK || state != OFSN_NETWORK_TCP_OPERATION_READY) return 17;
  ofsn_tcp_socket_t* socket = nullptr;
  if (ofsn_tcp_connect_operation_take_socket(operation, &socket) != OFSN_OK || socket == nullptr) return 12;
  if (ofsn_tcp_connect_operation_take_socket(operation, &socket) != OFSN_ERR_BUSY) return 13;
  if (ofsn_tcp_connect_operation_destroy(operation) != OFSN_OK || g_destroy_calls != 0) return 14;
  if (ofsn_tcp_socket_destroy(socket) != OFSN_OK || g_destroy_calls != 1) return 15;

  operation = nullptr;
  if (ofsn_tcp_connect(&operation) != OFSN_OK || operation == nullptr || g_connect_calls != 2) return 20;
  if (ofsn_tcp_connect_operation_destroy(operation) != OFSN_OK || g_destroy_calls != 2) return 21;
  return 0;
}
`;
  compileAndRun(t, compiler, source, 'async-resource-runtime');
});

test('public TS/C++ async resource method 必须返回 resource wrapper 而非裸 operation/handle', () => {
  const cAbi = { ...resourceCAbi(), requiresAuth: true };
  const model = resourceOperationModel();
  const operationSdkProjection = buildOperationSdkProjection({ model, moduleName: 'network_tcp', cAbi });
  const fn = { publicOwner: 'TCP', operationModel: model, operationSdkProjection };
  const context = {
    moduleName: 'network_tcp',
    namedTypeModels: {
      TCPSocket: { kind: 'resource', publicOwner: 'TCP.TCPSocket' },
    },
  };

  const tsBody = buildV2WasmSdkMethodBody(fn, cAbi, context);
  const cppBody = buildV2CppSdkMethodBody(fn, cAbi, context);
  assert.match(tsBody, /ofsn_tcp_connect', \[context\]/);
  assert.match(tsBody, /return TCPSocket\.createFromOwner\(ownerToken, wasm, raw as OfslHandle, ownerToken\)/);
  assert.doesNotMatch(tsBody, /createFromOwner\([^;]*auth/);
  assert.doesNotMatch(tsBody, /return rawOperation/);
  assert.match(cppBody, /ofsn_tcp_socket_t\* out_handle = nullptr/);
  assert.match(cppBody, /ofsn_tcp_connect\(context\.nativeHandle\(\), &operation\)/);
  assert.match(cppBody, /return __V2_RETURN_TYPE__\(out_handle, ::openfsn::network_tcp::moduleOwnerToken\(\)\)/);
  assert.doesNotMatch(cppBody, /return __V2_RETURN_TYPE__\([^\n]*auth\.nativeHandle/);
  assert.doesNotMatch(cppBody, /return guard\.value/);
  assert.doesNotMatch(tsBody, /_with_auth/);
  assert.doesNotMatch(cppBody, /_with_auth/);
});

test('deferred scalar/resource result 必须从 Store bytes carrier typed-decode，不走不存在的 typed take ABI', () => {
  const context = {
    moduleName: 'network_tcp',
    namedTypeModels: {
      TCPSocket: { kind: 'resource', publicOwner: 'network_tcp.TCP' },
    },
  };
  const scalarModel = buildDeferredOperationModel({
    moduleName: 'network_tcp', functionName: 'resolve_code', cSymbol: 'ofsn_tcp_resolve_code',
    generatedCoreAnchor: 'ofsl::network_tcp::resolve_code',
  });
  const scalarAbi = {
    cName: 'ofsn_tcp_resolve_code', requiresAuth: false, requires: [], params: [], explicitOutParams: [],
    returns: {
      abiKind: 'scalar', scalarDescriptor: { name: 'uint32', cType: 'std::uint32_t', width: 32, signed: false },
      cDecls: ['uint32_t* out_value'], publicTypes: { ts: 'number', cpp_sdk: 'std::uint32_t' },
    },
  };
  const scalarFn = {
    publicOwner: 'network_tcp.TCP', isDeferredOperation: true, operationModel: scalarModel,
    operationSdkProjection: buildDeferredOperationSdkProjection({ model: scalarModel, moduleName: 'network_tcp', cAbi: scalarAbi }),
  };
  const scalarTs = buildV2WasmSdkMethodBody(scalarFn, scalarAbi, context);
  const scalarCpp = buildV2CppSdkMethodBody(scalarFn, scalarAbi, context);

  assert.match(scalarTs, /deferredResult\.byteLength !== 4/u);
  assert.match(scalarTs, /view\.getUint32\(resultOffset, true\)/u);
  assert.match(scalarCpp, /sizeof\(std::uint32_t\)/u);
  assert.match(scalarCpp, /std::memcpy\(&out_value, output\.data\(\), sizeof\(out_value\)\)/u);
  assert.doesNotMatch(scalarCpp, /operation_take\(guard\.value,\s*&out_value\)/u);

  const resourceModel = buildDeferredOperationModel({
    moduleName: 'network_tcp', functionName: 'connect_deferred', cSymbol: 'ofsn_tcp_connect_deferred',
    generatedCoreAnchor: 'ofsl::network_tcp::connect_deferred',
  });
  const resourceAbi = resourceCAbi();
  resourceAbi.cName = 'ofsn_tcp_connect_deferred';
  resourceAbi.returns = { ...resourceAbi.returns, cDecls: ['ofsn_tcp_socket_t** out_handle'], isOptionalReturn: false };
  const resourceFn = {
    publicOwner: 'network_tcp.TCP', isDeferredOperation: true, operationModel: resourceModel,
    operationSdkProjection: buildDeferredOperationSdkProjection({ model: resourceModel, moduleName: 'network_tcp', cAbi: resourceAbi }),
  };
  const resourceTs = buildV2WasmSdkMethodBody(resourceFn, resourceAbi, context);
  const resourceCpp = buildV2CppSdkMethodBody(resourceFn, resourceAbi, context);

  assert.match(resourceTs, /wasm\.ptrSize === 8 \? view\.getBigUint64\(resultOffset, true\) : view\.getUint32\(resultOffset, true\)/u);
  assert.match(resourceTs, /TCP\.createFromOwner\(ownerToken, wasm, raw as OfslHandle, ownerToken\)/u);
  assert.match(resourceCpp, /sizeof\(ofsn_tcp_socket_t\*\)/u);
  assert.match(resourceCpp, /std::memcpy\(&out_handle, output\.data\(\), sizeof\(out_handle\)\)/u);
  assert.match(resourceCpp, /__V2_RETURN_TYPE__\(out_handle, ::openfsn::network_tcp::moduleOwnerToken\(\)\)/u);
});

test('operation 原始句柄仅允许 owner factory 构造，destroy 失败后保留所有权以便重试', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 operation destroy 失败注入');
    return;
  }
  const cAbi = resourceCAbi();
  const model = resourceOperationModel();
  const projection = buildOperationSdkProjection({ model, moduleName: 'network_tcp', cAbi });
  assert.doesNotMatch(projection.tsWrapperCode, /export class ConnectOperation/u);
  assert.match(projection.tsWrapperCode, /private constructor\(private readonly wasm:/u);
  assert.match(projection.tsWrapperCode, /static createInternal\(/u);
  assert.match(projection.cppHeaderCode, /private:\s+friend class TCP;\s+explicit ConnectOperation\(/u);
  assert.doesNotMatch(projection.cppHeaderCode, /public:\s+explicit ConnectOperation\(/u);
  assert.match(projection.cppSourceCode, /if \(status == OFSN_OK\) operation_ = nullptr;/u);

  const source = `#include <cstdint>
#include <stdexcept>
using ofsn_status_t = std::int32_t;
#define OFSN_OK 0
#define OFSN_ERR_BUSY -7
#define OFSN_ERR_INTERNAL -999
typedef struct ofsn_tcp_socket ofsn_tcp_socket_t;
typedef struct ofsn_tcp_connect_operation_t ofsn_tcp_connect_operation_t;
typedef enum ofsn_network_tcp_operation_state_t { OFSN_NETWORK_TCP_OPERATION_READY = 1 } ofsn_network_tcp_operation_state_t;
ofsn_status_t ofsn_tcp_connect_operation_poll(ofsn_tcp_connect_operation_t*, ofsn_network_tcp_operation_state_t*);
ofsn_status_t ofsn_tcp_connect_operation_take_socket(ofsn_tcp_connect_operation_t*, ofsn_tcp_socket_t**);
ofsn_status_t ofsn_tcp_connect_operation_cancel(ofsn_tcp_connect_operation_t*);
ofsn_status_t ofsn_tcp_connect_operation_destroy(ofsn_tcp_connect_operation_t*);
namespace openfsn::network_tcp {
class OFSLError final : public std::runtime_error { public: explicit OFSLError(ofsn_status_t) : std::runtime_error("status") {} };
${projection.cppHeaderCode}
class TCP final { public: static ConnectOperation create(ofsn_tcp_connect_operation_t* value) { return ConnectOperation(value); } };
${projection.cppSourceCode}
}
struct ofsn_tcp_socket {};
struct ofsn_tcp_connect_operation_t {};
static int destroy_calls = 0;
ofsn_status_t ofsn_tcp_connect_operation_poll(ofsn_tcp_connect_operation_t*, ofsn_network_tcp_operation_state_t* state) { *state = OFSN_NETWORK_TCP_OPERATION_READY; return OFSN_OK; }
ofsn_status_t ofsn_tcp_connect_operation_take_socket(ofsn_tcp_connect_operation_t*, ofsn_tcp_socket_t**) { return OFSN_ERR_BUSY; }
ofsn_status_t ofsn_tcp_connect_operation_cancel(ofsn_tcp_connect_operation_t*) { return OFSN_OK; }
ofsn_status_t ofsn_tcp_connect_operation_destroy(ofsn_tcp_connect_operation_t* value) {
  ++destroy_calls;
  if (destroy_calls == 1) return OFSN_ERR_BUSY;
  delete value;
  return OFSN_OK;
}
int main() {
  auto operation = openfsn::network_tcp::TCP::create(new ofsn_tcp_connect_operation_t());
  operation.destroy();
  if (destroy_calls != 1) return 10;
  operation.destroy();
  if (destroy_calls != 2) return 11;
  return 0;
}
`;
  compileAndRun(t, compiler, source, 'async-operation-destroy-retry');
});

test('async resource take noun 必须由 canonical C type stem 推导而非 Ref 类型尾缀', () => {
  const tcp = buildOperationModel({
    moduleName: 'network_tcp',
    functionName: 'connect',
    cSymbol: 'ofsn_tcp_connect',
    resultKind: 'resource',
    resourceCType: 'ofsn_tcp_socket_t',
    resourceDestroySymbol: 'ofsn_tcp_socket_destroy',
    resourceName: 'TCPSocketRef',
  });
  const udp = buildOperationModel({
    moduleName: 'network_udp',
    functionName: 'bind',
    cSymbol: 'ofsn_udp_bind',
    resultKind: 'resource',
    resourceCType: 'ofsn_udp_socket_t',
    resourceDestroySymbol: 'ofsn_udp_socket_destroy',
    resourceName: 'UDPSocketRef',
  });
  const database = buildOperationModel({
    moduleName: 'database',
    functionName: 'open',
    cSymbol: 'ofsn_database_session_open',
    resultKind: 'resource',
    resourceCType: 'ofsn_database_session_t',
    resourceDestroySymbol: 'ofsn_database_session_destroy',
    resourceName: 'DatabaseSessionRef',
  });

  assert.equal(tcp.takeSymbol, 'ofsn_tcp_connect_operation_take_socket');
  assert.equal(udp.takeSymbol, 'ofsn_udp_bind_operation_take_socket');
  assert.equal(database.takeSymbol, 'ofsn_database_session_open_operation_take_session');
});

test('TCP/UDP C++ resource 仅授权真实 factory owner，且 dispose 声明定义保持 noexcept parity', () => {
  for (const fixture of [
    { moduleName: 'network_tcp', serviceName: 'NetworkTcp', factoryMethod: 'connect', sdkSurface: 'TCP', resource: 'TCPSocket', factory: 'TCP' },
    { moduleName: 'network_udp', serviceName: 'NetworkUdp', factoryMethod: 'bind', sdkSurface: 'UDP', resource: 'UDPSocket', factory: 'UDP' },
  ]) {
    const idl = resourceOwnerFixtureIdl(fixture);
    const failures = [];
    const context = buildEmitContext({
      idl,
      requestedModuleName: fixture.moduleName,
      sdkSurface: fixture.sdkSurface,
      sdkTargetIds: ['ts', 'cpp_sdk'],
      deliveryProfile: 'module',
      coreBinding: 'generated_core_anchor',
    }, failures);
    const header = renderTemplate('generator/templates/cpp_sdk/sdk.hpp.ejs', context, failures);
    const source = renderTemplate('generator/templates/cpp_sdk/sdk.cpp.ejs', context, failures);
    const resourceOwner = context.cppSdkDeclarationModels.find((owner) => owner.className === fixture.resource);
    const resourceClass = header.match(new RegExp(`class ${fixture.resource} final \\{[\\s\\S]*?\\n\\};`))?.[0] ?? '';

    assert.deepEqual(failures, []);
    assert.deepEqual(resourceOwner?.resourceFriendClasses, [fixture.factory]);
    assert.match(header, new RegExp(`friend class ${fixture.factory};`));
    assert.doesNotMatch(resourceClass, new RegExp(`friend class ${fixture.resource};`));
    assert.match(header, new RegExp(`void dispose\\(\\) noexcept;`));
    assert.match(source, new RegExp(`void ${fixture.resource}::dispose\\(\\) noexcept`));
  }
});

test('resource owner fixture 仍对重复 canonical C symbol fail-fast', () => {
  const fixture = { moduleName: 'network_tcp', serviceName: 'NetworkTcp', factoryMethod: 'connect', additionalMethods: ['info'] };
  const idl = resourceOwnerFixtureIdl(fixture);
  const functions = idl.services[fixture.serviceName].functions;
  functions.info.cSymbol = functions[fixture.factoryMethod].cSymbol;

  assert.throws(() => buildEmitContext({
    idl,
    requestedModuleName: fixture.moduleName,
    sdkSurface: 'TCP',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'module',
    coreBinding: 'generated_core_anchor',
  }, []), /network_tcp module C symbol is duplicated: ofsn_tcp_connect/);
});

function strictAsyncFixture() {
  const struct = (name, fields) => ({
    action: 'add', exposure: 'value_type', kind: 'struct',
    publicOwner: `nested_core_fixture.${name}`, rejectUnknownFields: true, fields,
  });
  return {
    encoding: { composite: 'utf8_json' }, errors: { values: [] }, idlVersion: '2.1.0',
    module: 'nested_core_fixture', namespace: 'ofsl.nested_core_fixture', permissionDefinitions: [],
    types: {
      Empty: struct('Empty', []),
      Leaf: struct('Leaf', [
        { name: 'id', type: { type: 'int64' } },
        { name: 'payload', type: { type: 'bytes' } },
        { name: 'value', type: { type: 'int32' } },
      ]),
      Envelope: struct('Envelope', [
        { name: 'empty', type: { type: 'Empty' } },
        { name: 'items', type: { type: 'array', items: { type: 'Leaf' } } },
        { name: 'note', type: { type: 'optional', item: { type: 'string' } } },
      ]),
    },
    services: { Inspector: { functions: { inspect: {
      action: 'add', attributes: { async: true, canonical_input_max_bytes: 256, requires: { all: [] }, thread_safe: true },
      cSymbol: 'ofsn_nested_info', errors: [], exposure: 'portable_api',
      generatedCoreAnchor: 'ofsl::nested_core_fixture::inspect',
      params: [{ name: 'options', type: { type: 'optional', item: { type: 'Envelope' } } }],
      publicMethod: 'inspect', publicOwner: 'nested_core_fixture.Inspector',
      publicSubject: 'nested', publicVerb: 'info', returns: { type: 'void' },
    } } } },
  };
}

function resourceOwnerFixtureIdl(fixture) {
  const idl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl', 'idl', fixture.moduleName, `${fixture.moduleName}.json`), 'utf8'));
  const service = idl.services[fixture.serviceName];
  const functionNames = [fixture.factoryMethod, ...(fixture.additionalMethods ?? []), 'dispose'];
  // WHY：此 fixture 只验 resource owner；async lifecycle 由单函数 V2 fixture 覆盖，避免把整份 IDL 的真实符号碰撞带入本测试。
  service.functions = Object.fromEntries(functionNames.map((name) => {
    const fn = service.functions[name];
    return [name, { ...fn, attributes: { ...fn.attributes, async: false } }];
  }));
  return idl;
}

function resourceOperationModel() {
  return buildOperationModel({
    moduleName: 'network_tcp',
    functionName: 'connect',
    cSymbol: 'ofsn_tcp_connect',
    resultKind: 'resource',
    publicOwner: 'network_tcp.TCP',
    generatedCoreAnchor: 'ofsl::network_tcp::connect',
    resourceCType: 'ofsn_tcp_socket_t',
    resourceDestroySymbol: 'ofsn_tcp_socket_destroy',
    resourceName: 'TCPSocketRef',
  });
}

function resourceCAbi() {
  return {
    cName: 'ofsn_tcp_connect',
    requiresAuth: false,
    requires: [],
    params: [],
    explicitOutParams: [],
    returns: {
      abiKind: 'resource',
      resourceName: 'TCPSocket',
      cDecls: ['ofsn_tcp_socket_t** out_handle'],
      publicTypes: { ts: 'TCPSocket', cpp: 'TCPSocket' },
    },
  };
}

function compileAndRun(t, compiler, source, stem) {
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(resolve(tempParent, `${stem}-`));
  try {
    const sourcePath = resolve(tempDir, 'probe.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'probe.exe' : 'probe');
    writeFileSync(sourcePath, source, 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', sourcePath, `/Fo:${resolve(tempDir, 'probe.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', sourcePath, '-o', executablePath];
    let build;
    if (compiler.kind === 'cl' && compiler.batchPath) {
      const script = resolve(tempDir, 'build.cmd');
      writeFileSync(script, [
        '@echo off',
        `call "${compiler.batchPath}"`,
        'if errorlevel 1 exit /b 1',
        `"${compiler.command}" ${args.map((arg) => /[\s"]/.test(arg) && !arg.startsWith('/Fe:') ? `"${arg}"` : arg).join(' ')}`,
        'exit /b %errorlevel%',
        '',
      ].join('\r\n'), 'utf8');
      build = spawnSync(compiler.shell, ['/d', '/c', script], { cwd: repoRoot, encoding: 'utf8', shell: false });
    } else {
      build = spawnSync(compiler.command, args, { cwd: repoRoot, encoding: 'utf8', shell: false, env: compiler.env });
    }
    assert.equal(build.status, 0, [build.error?.message, build.stdout, build.stderr].filter(Boolean).join('\n'));
    const run = spawnSync(executablePath, [], { cwd: repoRoot, encoding: 'utf8', shell: false });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function findCompiler() {
  const visualStudioCl = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC\\14.44.35207\\bin\\Hostx64\\x64\\cl.exe';
  if (existsSync(visualStudioCl)) {
    const visualStudioRoot = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools';
    const batchPath = [
      `${visualStudioRoot}\\VC\\Auxiliary\\Build\\vcvars64.bat`,
      `${visualStudioRoot}\\Common7\\Tools\\VsDevCmd.bat`,
    ].find((candidate) => existsSync(candidate));
    if (!batchPath) throw new Error('发现 Visual Studio cl.exe，但未发现可加载的 x64 开发环境脚本');
    return { command: visualStudioCl, kind: 'cl', batchPath, shell: process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe' };
  }
  const candidates = process.platform === 'win32'
    ? [{ command: 'clang++', kind: 'clang++' }, { command: 'g++', kind: 'g++' }, { command: 'c++', kind: 'c++' }, { command: 'cl', kind: 'cl' }]
    : [{ command: 'clang++', kind: 'clang++' }, { command: 'g++', kind: 'g++' }, { command: 'c++', kind: 'c++' }];
  return candidates.find((candidate) => {
    const result = spawnSync(candidate.command, candidate.kind === 'cl' ? ['/nologo'] : ['--version'], { encoding: 'utf8', shell: false });
    return result.error?.code !== 'ENOENT' ? { ...candidate, env: process.env } : false;
  }) ?? null;
}

test('生成的普通异步门面等待 PENDING 时首拍微任务、后续让渡宏任务且不饿死事件循环', async () => {
  const { default: ts } = await import('typescript');
  const cAbi = resourceCAbi();
  const model = resourceOperationModel();
  const fn = { publicOwner: 'TCP', operationModel: model,
    operationSdkProjection: buildOperationSdkProjection({ model, moduleName: 'network_tcp', cAbi }) };
  const context = { moduleName: 'network_tcp', namedTypeModels: { TCPSocket: { kind: 'resource', publicOwner: 'TCP.TCPSocket' } } };
  const body = buildV2WasmSdkMethodBody(fn, cAbi, context)
    .replace(/const wasm = await loadOfslWasm\([\s\S]*?\);/u, 'const wasm = injectedWasm;');
  assert.doesNotMatch(body, /\bsetTimeout\b/u);
  assert.match(body, /Promise\.resolve\(\)\.then/u);
  assert.match(body, /setImmediate|MessageChannel/u);
  const source = ts.transpileModule(`async function invoke() { ${body} }`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const calls = [];
  let polls = 0, setTimeoutCalls = 0, microtaskYields = 0, macrotaskRan = false;
  const wasm = {
    async call(callback) { return callback.call(this); },
    async callNoHandle(name) {
      calls.push(name);
      if (name === model.startSymbol) return 7;
      if (name === model.pollSymbol) {
        polls += 1;
        if (polls === 1) { queueMicrotask(() => { microtaskYields += 1; }); return { state: 0 }; }
        if (polls === 2) {
          assert.equal(microtaskYields, 1);
          setImmediate(() => { macrotaskRan = true; });
          return { state: 0 };
        }
        assert.equal(macrotaskRan, true);
        return { state: 1 };
      }
      if (name === model.takeSymbol) { assert.equal(polls, 3); return 9; }
      throw new Error(`未知调用 ${name}`);
    },
    async destroyHandle(name) { calls.push(name); },
  };
  const socket = { createFromOwner: (_owner, _wasm, handle) => handle };
  const invoke = new Function('injectedWasm', 'TCPSocket', 'setTimeout', `${source}; return invoke();`);
  const result = await invoke(wasm, socket, (cb, ms) => { setTimeoutCalls += 1; return setTimeout(cb, ms); });
  assert.deepEqual({ result, polls, microtaskYields, macrotaskRan, setTimeoutCalls, last: calls.at(-1) },
    { result: 9, polls: 3, microtaskYields: 1, macrotaskRan: true, setTimeoutCalls: 0, last: model.destroySymbol });
});
