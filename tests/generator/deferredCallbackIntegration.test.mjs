import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import test from 'node:test';

import { runCommandResult } from '../framework/run-command.mjs';
import {
  buildFixtureContext,
  deferredCallbackCanonicalVector,
  findCompiler,
  repoRoot,
  runCompiler,
} from './deferredCallbackFixtures.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { sortPublicOwnerModelsForCpp } from '../../scripts/generator/lib/emit-context-v2-projection.mjs';
import {
  buildDeferredOperationCHeader,
  buildDeferredOperationGlue,
  buildDeferredOperationSdkProjection,
} from '../../scripts/generator/lib/deferred-operation-model.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import {
  buildCppSdkOwnerHeaderParts,
  renderCppSdkHeaderPlans,
  renderCppSdkImplementationPlans,
} from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';

const CALLBACK_SCOPE_FIELDS = ['ownerToken', 'generation', 'requestToken', 'causalToken'];

test('deferred model 必须把 CallbackScope 扁平字段与 operation symbols 绑定', () => {
  const { context, failures } = buildFixtureContext();
  assert.deepEqual(failures, []);
  const model = context.deferredOperationModels[0];

  assert.deepEqual(model.callbackScope.fields, CALLBACK_SCOPE_FIELDS);
  assert.deepEqual(Object.keys(model.symbols), [
    'start',
    'requestTake',
    'complete',
    'poll',
    'take',
    'cancel',
    'destroy',
  ]);
  for (const [name, symbol] of Object.entries(model.symbols)) {
    assert.equal(symbol, `ofsn_deferred_fixture_resolve_operation_${toSnakeCase(name)}`);
  }
});

test('native exports 必须完整包含 generated deferred symbols，不能出现 undefined', () => {
  const { context, failures } = buildFixtureContext();
  const def = renderTemplate('generator/templates/c_api/native-exports.def.ejs', context, failures);

  assert.deepEqual(failures, []);
  const model = context.deferredOperationModels[0];
  for (const symbol of Object.values(model.symbols)) {
    assert.ok(context.nativeExportSurface.symbols.includes(symbol), `缺少 native export: ${symbol}`);
    assert.match(def, new RegExp(`^${symbol}$`, 'mu'));
  }
  assert.doesNotMatch(def, /\bundefined\b/u);
});

test('generated deferred glue 不得通过 raw delete 让 late complete 解引用悬空 operation', () => {
  const { context, failures } = buildFixtureContext();
  assert.deepEqual(failures, []);
  const model = context.deferredOperationModels[0];
  const glue = buildDeferredOperationGlue({ model, cAbi: context.functions[0].cAbi });

  assert.doesNotMatch(glue, /\bdelete\s+operation\s*;/u);
});

test('deferred operation header 只声明机械 C family，不保留 C++ compatibility overload', () => {
  const { context, failures } = buildFixtureContext();
  const model = context.deferredOperationModels[0];
  const header = buildDeferredOperationCHeader({ model, cAbi: context.functions[0].cAbi });

  assert.deepEqual(failures, []);
  assert.equal((header.match(new RegExp(`\\b${model.startSymbol}\\s*\\(`, 'gu')) ?? []).length, 1);
  assert.doesNotMatch(header, /inline\s+[^;]*operation_(?:start|complete)\s*\(/u);
});

test('public deferred 方法不得生成 start 后立即 poll/take/finally destroy 的同步假链', () => {
  const { context, failures } = buildFixtureContext();
  const owner = context.tsSdkOwnerParts.find((part) => part.owner === 'DeferredFixture');
  assert.ok(owner, '缺少 DeferredFixture owner 分片');
  const source = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context,
    tsSdkOwnerPart: owner,
  }, failures);

  assert.deepEqual(failures, []);
  const methodStart = source.search(/(?:static\s+)?async\s+resolve\(/u);
  assert.ok(methodStart >= 0, `无法定位 resolve 公开方法：owner=${owner.owner}`);
  const publicMethod = source.slice(methodStart);
  assert.doesNotMatch(publicMethod, /(?:poll|take|destroy)/u);
});

test('requestTake C ABI/glue 必须交付 canonical request bytes 的 pointer+length carrier', () => {
  const { context, failures } = buildFixtureContext();
  const model = context.deferredOperationModels[0];
  const header = buildDeferredOperationCHeader({ model, cAbi: context.functions[0].cAbi });
  const glue = buildDeferredOperationGlue({ model, cAbi: context.functions[0].cAbi });
  const declaration = header.match(new RegExp(`${model.symbols.requestTake}\\([^;]+\\);`, 'u'))?.[0] ?? '';
  const body = glue.match(new RegExp(`${model.symbols.requestTake}\\([\\s\\S]*?\\n\\}`, 'u'))?.[0] ?? '';

  assert.deepEqual(failures, []);
  assert.match(declaration, /uint8_t\s*\*\s*\*?\s*out_(?:request|envelope)(?:_bytes|_pointer)?/u);
  assert.match(declaration, /uint64_t\s*\*\s*out_(?:request|envelope)(?:_length|_size)/u);
  assert.match(body, /out_(?:request|envelope)/u);
});

test('json_value 生成面必须保持 canonical bytes，并在 C ABI 使用 pointer+length', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: jsonValueFixtureIdl(),
    requestedModuleName: 'json_value_probe',
    sdkSurface: 'JsonValueProbe',
    sdkTargetIds: ['cpp_sdk', 'ts'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  const cHeader = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const cppHeader = renderTemplate('generator/templates/cpp_sdk/sdk.hpp.ejs', context, failures);
  const cppSource = renderTemplate('generator/templates/cpp_sdk/sdk.cpp.ejs', context, failures);
  const tsOwner = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context,
    tsSdkOwnerPart: context.tsSdkOwnerParts[0],
  }, failures);

  assert.deepEqual(failures, []);
  assert.equal(context.functions[0].cAbi.params[0].abiKind, 'utf8_json');
  assert.equal(context.functions[0].cAbi.params[0].publicTypes.ts, 'JsonValue');
  assert.equal(context.functions[0].cAbi.params[0].publicTypes.cpp_sdk, 'openfsn::JsonValue');
  assert.match(cHeader, /const uint8_t\s*\*\s*payload[^;]*uint64_t\s+payload_len/u);
  assert.match(cppHeader, /openfsn::JsonValue/u);
  assert.match(cppSource, /cppCanonicalSetCodec|CanonicalJson/u);
  assert.match(tsOwner, /encodeOfslCanonicalJson|decodeOfslCanonicalJson/u);
});

test('standalone TS json_value deferred projection 必须先编码 canonical bytes', () => {
  const { context, failures } = buildJsonDeferredFixtureContext();
  const projection = context.deferredOperationModels[0]
    ? context.functions[0].operationSdkProjection
    : null;

  assert.deepEqual(failures, []);
  assert.ok(projection?.className, 'json_value deferred operation projection 不可达');
  assert.match(projection.tsWrapperCode, /encodeOfslCanonicalJson/u);
  assert.match(projection.tsWrapperCode, /JsonValue/u);
});

test('C++ CallbackScope token 私有', () => {
  const { context, failures } = buildFixtureContext();
  const monolithicHeader = renderTemplate('generator/templates/cpp_sdk/sdk.hpp.ejs', {
    ...context,
    cppSdkDeclarationModels: context.cppSdkDeclarationModels.map((owner) => ({ ...owner, cppNamespace: 'deferred_fixture' })),
  }, failures);
  const scope = monolithicHeader.match(/class CallbackScope final \{([\s\S]*?)\n\};/u)?.[1] ?? '';
  assert.match(scope, /public:[\s\S]*requestBytes;[\s\S]*private:[\s\S]*ownerToken[\s\S]*generation[\s\S]*requestToken[\s\S]*causalToken/u);

  const owners = sortPublicOwnerModelsForCpp(['Alpha', 'Beta'].map((className) => ({ owner: `deferred_fixture.${className}`, className, cppNamespace: 'deferred_fixture', functions: [{ isAsyncOperation: true, operationSdkProjection: { className: `${className}Op` } }] })));
  const expectedFriends = ['AlphaOp', 'BetaOp'];
  const friendNames = (model) => model.callbackScopeFriends.map(({ className }) => className);
  assert.deepEqual(owners.map(friendNames), [expectedFriends, expectedFriends]);
  const ownerParts = buildCppSdkOwnerHeaderParts({ isV2: true, cppSdkDeclarationModels: owners }, []);
  assert.deepEqual(ownerParts.map(friendNames), [expectedFriends, expectedFriends]);
});

test('生成的 bytes/json_value C++ deferred wrapper 必须真实编译并执行 pointer+length carrier', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 generated C++ deferred wrapper fixture');
    return;
  }

  const bytesEntry = buildFixtureContext();
  const jsonEntry = buildJsonDeferredFixtureContext();
  assert.deepEqual(bytesEntry.failures, []);
  assert.deepEqual(jsonEntry.failures, []);
  const bytesModel = bytesEntry.context.deferredOperationModels[0];
  const jsonModel = jsonEntry.context.deferredOperationModels[0];
  const jsonProjection = jsonModel && buildDeferredOperationSdkProjection({
    model: jsonModel,
    moduleName: 'json_value_probe',
    cAbi: jsonEntry.context.functions[0].cAbi,
  });
  assert.ok(jsonProjection, '缺少 json_value C++ deferred projection');
  const bytesSdkContext = {
    ...bytesEntry.context,
    cppSdkDeclarationModels: bytesEntry.context.cppSdkDeclarationModels.map((owner) => ({
      ...owner,
      cppNamespace: owner.cppNamespace || 'deferred_fixture',
    })),
  };

  const tempDir = mkdtempSync(resolve(repoRoot, 'temp', 'deferred-cpp-wrapper-'));
  try {
    const failures = [];
    const bytesCHeader = renderTemplate('generator/templates/c_api/header.ejs', bytesSdkContext, failures);
    const jsonCHeader = renderTemplate('generator/templates/c_api/header.ejs', jsonEntry.context, failures);
    const bytesHeaderPlans = renderCppSdkHeaderPlans({
      templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
      relativeOutputPath: `dist/cpp_sdk/${bytesSdkContext.moduleName}/${bytesSdkContext.sdkSurface}.hpp`,
      outputPath: resolve(tempDir, `${bytesSdkContext.sdkSurface}.hpp`),
    }, bytesSdkContext, failures);
    const bytesSourcePlans = renderCppSdkImplementationPlans({
      templatePath: 'generator/templates/cpp_sdk/sdk.cpp.ejs',
      relativeOutputPath: `dist/cpp_sdk/${bytesSdkContext.moduleName}/${bytesSdkContext.sdkSurface}.cpp`,
      outputPath: resolve(tempDir, `${bytesSdkContext.sdkSurface}.cpp`),
    }, bytesSdkContext, failures);
    assert.deepEqual(failures, []);
    writeFileSync(resolve(tempDir, `ofsn_${bytesSdkContext.moduleName}.h`), bytesCHeader, 'utf8');
    writeFileSync(resolve(tempDir, `ofsn_${jsonEntry.context.moduleName}.h`), jsonCHeader, 'utf8');
    for (const artifact of [...bytesHeaderPlans, ...bytesSourcePlans]) {
      mkdirSync(dirname(artifact.outputPath), { recursive: true });
      writeFileSync(artifact.outputPath, artifact.text, 'utf8');
    }
    const sourcePath = resolve(tempDir, 'generated_deferred.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'generated_deferred.exe' : 'generated_deferred');
    const bytesGlue = buildDeferredOperationGlue({ model: bytesModel, cAbi: bytesEntry.context.functions[0].cAbi });
    const jsonGlue = buildDeferredOperationGlue({ model: jsonModel, cAbi: jsonEntry.context.functions[0].cAbi });
    const sdkSourceIncludes = bytesSourcePlans
      .filter((plan) => plan.relativeOutputPath.endsWith('.cpp'))
      .map((plan) => `#include "${relative(tempDir, plan.outputPath).replaceAll('\\', '/')}"`)
      .join('\n');
    writeFileSync(sourcePath, `#include "DeferredFixture.hpp"
#include "ofsn_deferred_fixture.h"
#include "ofsn_json_value_probe.h"
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <future>
#include <limits>
#include <span>
#include <stdexcept>
#include <type_traits>
#include <vector>

extern "C" void* ofsn_alloc(std::uint64_t size) { return std::malloc(static_cast<std::size_t>(size)); }
extern "C" void ofsn_free(void* pointer) { std::free(pointer); }
extern "C" const char* ofsn_status_message_get(ofsn_status_t) { return "status"; }
extern "C" const char* ofsn_status_name_get(ofsn_status_t) { return "OFSN_ERR_TEST"; }

#include "ofsn_deferred_completion.hpp"
${buildDeferredCoreAnchorStub(bytesModel)}
${buildDeferredCoreAnchorStub(jsonModel)}
${bytesEntry.context.functions[0].cAbi.glueBody}
${bytesGlue}
${jsonGlue}
${sdkSourceIncludes}

namespace openfsn::json_value_probe {
class OFSLError final : public std::runtime_error {
public:
  explicit OFSLError(ofsn_status_t code) : std::runtime_error("status"), code(code) {}
  ofsn_status_t code;
};
${jsonProjection.cppHeaderCode}
${jsonProjection.cppSourceCode}
}

template <typename T> concept HasOwnerToken = requires(const T& scope) { scope.ownerToken; };
template <typename T> concept HasGeneration = requires(const T& scope) { scope.generation; };
template <typename T> concept HasRequestToken = requires(const T& scope) { scope.requestToken; };
template <typename T> concept HasCausalToken = requires(const T& scope) { scope.causalToken; };
using BytesScope = openfsn::deferred_fixture::CallbackScope;
static_assert(!HasOwnerToken<BytesScope> && !HasGeneration<BytesScope>);
static_assert(!HasRequestToken<BytesScope> && !HasCausalToken<BytesScope>);
static_assert(!std::is_default_constructible_v<BytesScope>);
static_assert(std::is_copy_constructible_v<BytesScope> && std::is_copy_assignable_v<BytesScope>);

int main() {
  const std::vector<std::uint8_t> bytesRequest = {'{', '"', 'q', '"', ':', '1', '}'};
  const std::vector<std::uint8_t> bytesResponse = {'{', '"', 't', '"', ':', '1', '}'};
  auto bytesOperation = openfsn::deferred_fixture::ResolveDeferredOperation::start(bytesRequest);
  const auto bytesScope = bytesOperation.requestTake();
  if (bytesScope.requestBytes != bytesRequest) return 10;
  const auto reentryStatus = std::async(std::launch::async, [request = bytesRequest, scope = bytesScope]() {
    try {
      auto nested = openfsn::deferred_fixture::ResolveDeferredOperation::start(request, scope);
      nested.destroy();
      return OFSN_OK;
    } catch (const openfsn::deferred_fixture::OFSLError& error) {
      return error.code;
    }
  }).get();
  if (reentryStatus != OFSN_ERR_BUSY) return 15;
  bytesOperation.complete(bytesScope, std::span<const std::uint8_t>(bytesResponse.data(), bytesResponse.size()));
  if (bytesOperation.take() != bytesResponse) return 11;
  bytesOperation.destroy();

  const std::vector<std::uint8_t> jsonRequest = {'{', '"', 'a', '"', ':', '1', '}'};
  const std::vector<std::uint8_t> jsonResponse = {'{', '"', 'b', '"', ':', '2', '}'};
  auto jsonOperation = openfsn::json_value_probe::EchoDeferredOperation::start(jsonRequest);
  const auto jsonScope = jsonOperation.requestTake();
  if (jsonScope.requestBytes != jsonRequest) return 12;
  jsonOperation.complete(jsonScope, std::span<const std::uint8_t>(jsonResponse.data(), jsonResponse.size()));
  if (jsonOperation.take() != jsonResponse) return 13;
  jsonOperation.destroy();
  return 0;
}
`, 'utf8');
    const includeDirectories = [
      tempDir,
      resolve(repoRoot, 'cpp/runtime'),
      resolve(repoRoot, 'cpp/core/ofstd'),
    ];
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', ...includeDirectories.map((directory) => `/I${directory}`), sourcePath, `/Fo:${resolve(tempDir, 'generated_deferred.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', ...includeDirectories.flatMap((directory) => ['-I', directory]), sourcePath, '-o', executablePath];
    const compile = runCompiler(compiler, args, tempDir);
    assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));
    const run = runCommandResult(executablePath, [], { cwd: repoRoot });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('generated deferred tombstone 在压力下必须有界回收，同时保证 late complete 安全', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 tombstone pressure fixture');
    return;
  }
  const { context, failures } = buildFixtureContext();
  assert.deepEqual(failures, []);
  const model = context.deferredOperationModels[0];
  const cAbi = context.functions[0].cAbi;
  const header = buildDeferredOperationCHeader({ model, cAbi });
  const glue = buildDeferredOperationGlue({ model, cAbi });
  const tempDir = mkdtempSync(resolve(repoRoot, 'temp', 'deferred-tombstone-'));
  try {
    const headerPath = resolve(tempDir, 'ofsn_deferred_fixture.h');
    const sourcePath = resolve(tempDir, 'tombstone_probe.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'tombstone_probe.exe' : 'tombstone_probe');
    writeFileSync(headerPath, `#include "ofsn_status.h"\n#include <cstdint>\n${header}\n`, 'utf8');
    writeFileSync(sourcePath, `#include "ofsn_deferred_fixture.h"
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <new>
#include "ofsn_deferred_completion.hpp"
${buildDeferredCoreAnchorStub(model)}

namespace live_allocations { std::size_t count = 0; }
void* operator new(std::size_t size) {
  void* pointer = std::malloc(size == 0 ? 1 : size);
  if (pointer == nullptr) throw std::bad_alloc();
  ++live_allocations::count;
  return pointer;
}
void* operator new[](std::size_t size) {
  void* pointer = std::malloc(size == 0 ? 1 : size);
  if (pointer == nullptr) throw std::bad_alloc();
  ++live_allocations::count;
  return pointer;
}
void* operator new(std::size_t size, const std::nothrow_t&) noexcept {
  try { return ::operator new(size); } catch (...) { return nullptr; }
}
void* operator new[](std::size_t size, const std::nothrow_t&) noexcept {
  try { return ::operator new[](size); } catch (...) { return nullptr; }
}
void operator delete(void* pointer) noexcept { if (pointer != nullptr) { --live_allocations::count; std::free(pointer); } }
void operator delete(void* pointer, std::size_t) noexcept { ::operator delete(pointer); }
void operator delete[](void* pointer) noexcept { if (pointer != nullptr) { --live_allocations::count; std::free(pointer); } }
void operator delete[](void* pointer, std::size_t) noexcept { ::operator delete[](pointer); }
void operator delete(void* pointer, const std::nothrow_t&) noexcept { ::operator delete(pointer); }
void operator delete[](void* pointer, const std::nothrow_t&) noexcept { ::operator delete[](pointer); }

extern "C" void* ofsn_alloc(std::uint64_t size) { return std::malloc(static_cast<std::size_t>(size)); }
extern "C" void ofsn_free(void* pointer) { std::free(pointer); }

${glue}

int main() {
  const std::uint8_t request[] = {'{', '"', 'q', '"', ':', '1', '}'};
  const std::uint8_t response[] = {'{', '"', 'o', 'k', '"', ':', '1', '}'};
  ofsn_deferred_fixture_resolve_operation_t* warmup = nullptr;
  if (ofsn_deferred_fixture_resolve_operation_start(0, 0, 0, 0, request, sizeof(request), &warmup) != OFSN_OK) return 10;
  if (ofsn_deferred_fixture_resolve_operation_destroy(warmup) != OFSN_OK) return 11;
  const auto baseline = live_allocations::count;
  for (int index = 0; index < 256; ++index) {
    ofsn_deferred_fixture_resolve_operation_t* operation = nullptr;
    if (ofsn_deferred_fixture_resolve_operation_start(0, 0, 0, 0, request, sizeof(request), &operation) != OFSN_OK) return 12;
    if (ofsn_deferred_fixture_resolve_operation_destroy(operation) != OFSN_OK) return 13;
    ofsn_callback_scope_t scope{};
    const auto late = deferredFixtureComplete(operation, scope, response, sizeof(response), OFSN_OK);
    if (late != OFSN_ERR_NOT_INITIALIZED && late != OFSN_ERR_INVALID_ARG) return 14;
  }
  const auto delta = live_allocations::count - baseline;
  std::printf("TOMBSTONE_LIVE_DELTA=%zu\\n", delta);
  return delta <= 8 ? 0 : 1;
}
`, 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', `/I${tempDir}`, `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${resolve(tempDir, 'tombstone_probe.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-I', tempDir, '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', executablePath];
    const compile = runCompiler(compiler, args, tempDir);
    assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));
    const run = runCommandResult(executablePath, [], { cwd: repoRoot });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('generated deferred stale handle 在 ABA 序列中不得作用于新 operation', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 generated deferred ABA fixture');
    return;
  }
  const { context, failures } = buildFixtureContext();
  assert.deepEqual(failures, []);
  const model = context.deferredOperationModels[0];
  const cAbi = context.functions[0].cAbi;
  const header = buildDeferredOperationCHeader({ model, cAbi });
  const glue = buildDeferredOperationGlue({ model, cAbi });
  const tempDir = mkdtempSync(resolve(repoRoot, 'temp', 'deferred-aba-'));
  try {
    const headerPath = resolve(tempDir, 'ofsn_deferred_fixture.h');
    const sourcePath = resolve(tempDir, 'aba_probe.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'aba_probe.exe' : 'aba_probe');
    writeFileSync(headerPath, `#include "ofsn_status.h"\n#include <cstdint>\n${header}\n`, 'utf8');
    writeFileSync(sourcePath, `#include "ofsn_deferred_fixture.h"
#include <cstdint>
#include <cstring>
#include <new>
#include "ofsn_deferred_completion.hpp"
${buildDeferredCoreAnchorStub(model)}

${glue}

int main() {
  int failures = 0;
  const std::uint8_t request[] = {'{', '"', 'q', '"', ':', '1', '}'};
  const std::uint8_t response[] = {'{', '"', 'o', 'k', '"', ':', '1', '}'};
  auto expect = [&failures](bool value, int code) {
    if (!value) {
      std::printf("FAIL:%d\\n", code);
      ++failures;
    }
  };

  ofsn_deferred_fixture_resolve_operation_t* stale = nullptr;
  expect(ofsn_deferred_fixture_resolve_operation_start(0, 0, 0, 0, request, sizeof(request), &stale) == OFSN_OK, 1);
  if (stale == nullptr) return failures + 2;
  ofsn_callback_scope_t staleScope{};
  expect(deferredFixtureRequestTake(stale, &staleScope) == OFSN_OK, 3);
  expect(ofsn_deferred_fixture_resolve_operation_destroy(stale) == OFSN_OK, 4);

  ofsn_deferred_fixture_resolve_operation_t* fresh = nullptr;
  expect(ofsn_deferred_fixture_resolve_operation_start(0, 0, 0, 0, request, sizeof(request), &fresh) == OFSN_OK, 5);
  if (fresh == nullptr) return failures + 6;
  ofsn_callback_scope_t freshScope{};
  expect(deferredFixtureRequestTake(fresh, &freshScope) == OFSN_OK, 7);

  ofsn_deferred_fixture_resolve_operation_t_state state{};
  expect(ofsn_deferred_fixture_resolve_operation_poll(stale, &state) == OFSN_ERR_NOT_INITIALIZED, 8);
  std::uint8_t output[32]{};
  std::uint64_t outputLength = 0;
  expect(ofsn_deferred_fixture_resolve_operation_take(stale, output, sizeof(output), &outputLength)
      == OFSN_ERR_NOT_INITIALIZED, 9);
  expect(ofsn_deferred_fixture_resolve_operation_cancel(stale) == OFSN_ERR_NOT_INITIALIZED, 10);
  expect(ofsn_deferred_fixture_resolve_operation_destroy(stale) == OFSN_ERR_NOT_INITIALIZED, 11);
  expect(deferredFixtureComplete(stale, staleScope, response, sizeof(response), OFSN_OK) == OFSN_ERR_NOT_INITIALIZED, 12);
  expect(ofsn_deferred_fixture_resolve_operation_poll(fresh, &state) == OFSN_OK, 13);
  expect(state == OFSN_DEFERRED_FIXTURE_DEFERRED_OPERATION_PENDING, 14);

  expect(deferredFixtureComplete(fresh, freshScope, response, sizeof(response), OFSN_OK) == OFSN_OK, 15);
  expect(ofsn_deferred_fixture_resolve_operation_poll(fresh, &state) == OFSN_OK, 16);
  expect(state == OFSN_DEFERRED_FIXTURE_DEFERRED_OPERATION_READY, 17);
  expect(ofsn_deferred_fixture_resolve_operation_take(
      fresh, output, sizeof(output), &outputLength) == OFSN_OK, 18);
  expect(outputLength == sizeof(response), 19);
  expect(std::memcmp(output, response, sizeof(response)) == 0, 20);
  expect(ofsn_deferred_fixture_resolve_operation_destroy(fresh) == OFSN_OK, 21);
  return failures;
}
`, 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', `/I${tempDir}`, `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${resolve(tempDir, 'aba_probe.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-I', tempDir, '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', executablePath];
    const compile = runCompiler(compiler, args, tempDir);
    assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));
    const run = runCommandResult(executablePath, [], { cwd: repoRoot });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('generated deferred 达到 64 个并发 operation 时第 65 个必须资源耗尽且共享 waiter 回滚', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 generated deferred capacity fixture');
    return;
  }
  const { context, failures } = buildFixtureContext();
  assert.deepEqual(failures, []);
  const model = context.deferredOperationModels[0];
  const cAbi = context.functions[0].cAbi;
  const header = buildDeferredOperationCHeader({ model, cAbi });
  const glue = buildDeferredOperationGlue({ model, cAbi });
  const tempDir = mkdtempSync(resolve(repoRoot, 'temp', 'deferred-capacity-'));
  try {
    const headerPath = resolve(tempDir, 'ofsn_deferred_fixture.h');
    const sourcePath = resolve(tempDir, 'capacity_probe.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'capacity_probe.exe' : 'capacity_probe');
    writeFileSync(headerPath, `#include "ofsn_status.h"\n#include <cstdint>\n${header}\n`, 'utf8');
    writeFileSync(sourcePath, `#include "ofsn_deferred_fixture.h"
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <new>
#include <string>
#include <vector>
#include "ofsn_deferred_completion.hpp"
${buildDeferredCoreAnchorStub(model)}

${glue}

int main() {
  int failures = 0;
  auto expect = [&failures](bool value, int code) {
    if (!value) {
      std::printf("FAIL:%d\\n", code);
      ++failures;
    }
  };
  std::vector<std::string> requests;
  std::vector<ofsn_deferred_fixture_resolve_operation_t*> operations;
  requests.reserve(64);
  operations.reserve(64);
  for (int index = 0; index < 64; ++index) {
    requests.push_back("{\\\"q\\\":" + std::to_string(index) + "}");
    ofsn_deferred_fixture_resolve_operation_t* operation = nullptr;
    const auto status = ofsn_deferred_fixture_resolve_operation_start(0, 0, 0, 0,
        reinterpret_cast<const std::uint8_t*>(requests.back().data()), requests.back().size(), &operation);
    expect(status == OFSN_OK, 100 + index);
    if (status != OFSN_OK || operation == nullptr) return failures + 200;
    operations.push_back(operation);
  }

  const std::string overflowRequest = "{\\\"q\\\":64}";
  ofsn_deferred_fixture_resolve_operation_t* overflow = nullptr;
  expect(ofsn_deferred_fixture_resolve_operation_start(0, 0, 0, 0,
      reinterpret_cast<const std::uint8_t*>(overflowRequest.data()), overflowRequest.size(), &overflow)
      == OFSN_ERR_RESOURCE_EXHAUSTED, 1);
  expect(overflow == nullptr, 2);

  ofsn_deferred_fixture_resolve_operation_t* sharedFailure = nullptr;
  expect(ofsn_deferred_fixture_resolve_operation_start(0, 0, 0, 0,
      reinterpret_cast<const std::uint8_t*>(requests.front().data()), requests.front().size(), &sharedFailure)
      == OFSN_ERR_RESOURCE_EXHAUSTED, 3);
  expect(sharedFailure == nullptr, 4);

  const std::uint8_t response[] = {'{', '"', 'o', 'k', '"', ':', '1', '}'};
  ofsn_callback_scope_t scope{};
  expect(deferredFixtureRequestTake(operations.front(), &scope) == OFSN_OK, 5);
  expect(deferredFixtureComplete(operations.front(), scope, response, sizeof(response), OFSN_OK) == OFSN_OK, 6);
  ofsn_deferred_fixture_resolve_operation_t_state state{};
  expect(ofsn_deferred_fixture_resolve_operation_poll(operations.front(), &state) == OFSN_OK, 7);
  expect(state == OFSN_DEFERRED_FIXTURE_DEFERRED_OPERATION_READY, 8);
  std::uint8_t output[32]{};
  std::uint64_t outputLength = 0;
  expect(ofsn_deferred_fixture_resolve_operation_take(
      operations.front(), output, sizeof(output), &outputLength) == OFSN_OK, 9);
  expect(outputLength == sizeof(response), 10);
  expect(std::memcmp(output, response, sizeof(response)) == 0, 11);
  for (auto* operation : operations) {
    (void)ofsn_deferred_fixture_resolve_operation_destroy(operation);
  }
  return failures;
}
`, 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', `/I${tempDir}`, `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${resolve(tempDir, 'capacity_probe.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-I', tempDir, '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', executablePath];
    const compile = runCompiler(compiler, args, tempDir);
    assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));
    const run = runCommandResult(executablePath, [], { cwd: repoRoot });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('generated deferred cached output 销毁后必须释放句柄容量并有界回收', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 generated deferred cached-output fixture');
    return;
  }
  const { context, failures } = buildFixtureContext();
  assert.deepEqual(failures, []);
  const model = context.deferredOperationModels[0];
  const cAbi = context.functions[0].cAbi;
  const header = buildDeferredOperationCHeader({ model, cAbi });
  const glue = buildDeferredOperationGlue({ model, cAbi });
  const tempDir = mkdtempSync(resolve(repoRoot, 'temp', 'deferred-cached-output-'));
  try {
    const headerPath = resolve(tempDir, 'ofsn_deferred_fixture.h');
    const sourcePath = resolve(tempDir, 'cached_output_probe.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'cached_output_probe.exe' : 'cached_output_probe');
    writeFileSync(headerPath, `#include "ofsn_status.h"\n#include <cstdint>\n${header}\n`, 'utf8');
    writeFileSync(sourcePath, `#include "ofsn_deferred_fixture.h"
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <new>
#include <string>
#include <vector>
#include "ofsn_deferred_completion.hpp"
${buildDeferredCoreAnchorStub(model)}

${glue}

int main() {
  int failures = 0;
  const std::string response = "{\\\"ok\\\":1}";
  auto expect = [&failures](bool value, int code) {
    if (!value) {
      std::printf("FAIL:%d\\n", code);
      ++failures;
    }
  };
  for (int index = 0; index < 96; ++index) {
    const auto request = "{\\\"q\\\":" + std::to_string(index) + "}";
    ofsn_deferred_fixture_resolve_operation_t* operation = nullptr;
    expect(ofsn_deferred_fixture_resolve_operation_start(0, 0, 0, 0,
        reinterpret_cast<const std::uint8_t*>(request.data()), request.size(), &operation) == OFSN_OK, 100 + index);
    if (operation == nullptr) return failures + 200;
    ofsn_callback_scope_t scope{};
    expect(deferredFixtureRequestTake(operation, &scope) == OFSN_OK, 300 + index);
    expect(deferredFixtureComplete(operation, scope, reinterpret_cast<const std::uint8_t*>(response.data()), response.size(), OFSN_OK)
        == OFSN_OK, 500 + index);
    std::uint64_t outputLength = 0;
    expect(ofsn_deferred_fixture_resolve_operation_take(operation, nullptr, 0, &outputLength) == OFSN_OK, 700 + index);
    std::vector<std::uint8_t> output(outputLength);
    expect(ofsn_deferred_fixture_resolve_operation_take(
        operation, output.empty() ? nullptr : output.data(), output.size(), &outputLength) == OFSN_OK, 900 + index);
    expect(outputLength == response.size(), 1100 + index);
    expect(std::memcmp(output.data(), response.data(), response.size()) == 0, 1300 + index);
    expect(ofsn_deferred_fixture_resolve_operation_destroy(operation) == OFSN_OK, 1500 + index);
  }
  return failures;
}
`, 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', `/I${tempDir}`, `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${resolve(tempDir, 'cached_output_probe.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-I', tempDir, '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', executablePath];
    const compile = runCompiler(compiler, args, tempDir);
    assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));
    const run = runCommandResult(executablePath, [], { cwd: repoRoot });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('生成 C header/glue 必须真实运行完整 deferred 生命周期并安全拒绝 late complete', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 generated C header/glue runtime fixture');
    return;
  }

  const { context, failures } = buildFixtureContext();
  assert.deepEqual(failures, []);
  const model = context.deferredOperationModels[0];
  const cAbi = context.functions[0].cAbi;
  const header = buildDeferredOperationCHeader({ model, cAbi });
  const glue = buildDeferredOperationGlue({ model, cAbi });
  const requestBytes = Array.from(new TextEncoder().encode(deferredCallbackCanonicalVector.request)).join(', ');
  const responseBytes = Array.from(new TextEncoder().encode(deferredCallbackCanonicalVector.response)).join(', ');
  const tempDir = mkdtempSync(resolve(repoRoot, 'temp', 'deferred-generated-'));
  try {
    const headerPath = resolve(tempDir, 'ofsn_deferred_fixture.h');
    const sourcePath = resolve(tempDir, 'probe.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'deferred-generated.exe' : 'deferred-generated');
    writeFileSync(headerPath, `#include "ofsn_status.h"\n#include <cstdint>\n${header}\n`, 'utf8');
    writeFileSync(sourcePath, `#include "ofsn_deferred_fixture.h"
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <new>
#include "ofsn_deferred_completion.hpp"
${buildDeferredCoreAnchorStub(model)}

${glue}

int main() {
  int failures = 0;
  const std::uint8_t request[] = {${requestBytes}};
  const std::uint8_t response[] = {${responseBytes}};
  ofsn_deferred_fixture_resolve_operation_t* operation = nullptr;
  auto expect = [&failures](bool value, int code) {
    if (!value) {
      std::printf("FAIL:%d\\n", code);
      ++failures;
    }
  };

  expect(ofsn_deferred_fixture_resolve_operation_start(0, 0, 0, 0, request, sizeof(request), &operation) == OFSN_OK, 1);
  expect(operation != nullptr, 2);
  ofsn_callback_scope_t scope{};
  expect(deferredFixtureRequestTake(operation, &scope) == OFSN_OK, 3);
  expect(deferredFixtureComplete(operation, scope, response, sizeof(response), OFSN_OK) == OFSN_OK, 4);
  ofsn_deferred_fixture_resolve_operation_t_state state{};
  expect(ofsn_deferred_fixture_resolve_operation_poll(operation, &state) == OFSN_OK, 5);
  expect(state == OFSN_DEFERRED_FIXTURE_DEFERRED_OPERATION_READY, 6);
  std::uint8_t output[64]{};
  std::uint64_t outputLength = 0;
  expect(ofsn_deferred_fixture_resolve_operation_take(
      operation, output, sizeof(output), &outputLength) == OFSN_OK, 7);
  expect(outputLength == sizeof(response), 8);
  expect(std::memcmp(output, response, sizeof(response)) == 0, 9);
  expect(ofsn_deferred_fixture_resolve_operation_destroy(operation) == OFSN_OK, 10);
  const auto lateStatus = deferredFixtureComplete(operation, scope, response, sizeof(response), OFSN_OK);
  expect(lateStatus == OFSN_ERR_INVALID_ARG || lateStatus == OFSN_ERR_NOT_INITIALIZED, 11);
  return failures == 0 ? 0 : 1;
}
`, 'utf8');

    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', `/I${tempDir}`, `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${resolve(tempDir, 'probe.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-I', tempDir, '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', executablePath];
    const compile = runCompiler(compiler, args, tempDir);
    assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));
    const run = runCommandResult(executablePath, [], { cwd: repoRoot });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

function buildDeferredCoreAnchorStub(model) {
  const segments = String(model?.generatedCoreAnchor ?? '').split('::');
  assert.equal(segments[0], 'ofsl', 'fixture anchor 必须属于 ofsl 命名空间');
  const functionName = segments.pop();
  const namespaceName = segments.join('::');
  assert.ok(namespaceName.length > 0 && functionName, 'fixture 缺少 generatedCoreAnchor');
  return `namespace ${namespaceName} {
inline ofsn_status_t ${functionName}(ofsl::runtime::DeferredCoreInvocation* invocation) noexcept {
  if (invocation == nullptr) return OFSN_ERR_NULL_PTR;
  if (invocation->phase == ofsl::runtime::DeferredCorePhase::start) {
    if (invocation->inputs.empty()) return OFSN_ERR_INVALID_ARG;
    invocation->request = invocation->inputs.front().value;
    invocation->continuation = {'c'};
    invocation->pending = true;
    return OFSN_OK;
  }
  if (invocation->phase == ofsl::runtime::DeferredCorePhase::complete) {
    invocation->result = invocation->response;
    return invocation->responseStatus;
  }
  invocation->result = invocation->inputs.empty() ? std::vector<std::uint8_t>{} : invocation->inputs.front().value;
  return OFSN_OK;
}
}
[[maybe_unused]] static ofsn_status_t deferredFixtureRequestTake(${model.handleType}* operation, ofsn_callback_scope_t* scope) {
  std::uint64_t ignored_request_length = 0;
  return ${model.requestTakeSymbol}(operation, nullptr, 0, &ignored_request_length,
      &scope->owner_token, &scope->generation, &scope->request_token, &scope->causal_token);
}
[[maybe_unused]] static ofsn_status_t deferredFixtureComplete(
    ${model.handleType}* operation,
    const ofsn_callback_scope_t& scope,
    const std::uint8_t* output,
    std::uint64_t output_length,
    ofsn_status_t completion_status) {
  return ${model.completeSymbol}(operation, scope.owner_token, scope.generation,
      scope.request_token, scope.causal_token, output, output_length, completion_status);
}`;
}

function buildJsonDeferredFixtureContext() {
  const idl = jsonValueFixtureIdl();
  idl.services.Probe.functions.echo.attributes = { async: true, deferred: true, requires: [], thread_safe: true };
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'json_value_probe',
    sdkSurface: 'JsonValueProbe',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  return { context, failures };
}

function jsonValueFixtureIdl() {
  return {
    idlVersion: '2.0.0',
    module: 'json_value_probe',
    namespace: 'ofsl.json_value_probe',
    types: {},
    errors: { values: [] },
    services: {
      Probe: {
        functions: {
          echo: {
            params: [{ name: 'payload', type: { type: 'json_value' } }],
            returns: { type: 'json_value' },
            errors: [],
            action: 'move',
            exposure: 'portable_api',
            publicOwner: 'json_value_probe.Probe',
            publicSubject: 'json_value_probe',
            publicVerb: 'get',
            publicMethod: 'echo',
            cSymbol: 'ofsn_json_value_probe_get',
            attributes: { async: false, requires: [], thread_safe: true },
            generatedCoreAnchor: 'ofsl::json_value_probe::echo',
          },
        },
      },
    },
    encoding: { composite: 'utf8_json' },
  };
}

function toSnakeCase(value) {
  return String(value).replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);
}
