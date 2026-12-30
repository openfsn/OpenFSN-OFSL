import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { runCommandResult } from '../framework/run-command.mjs';
import {
  buildDeferredOperationCHeader,
  buildDeferredOperationGlue,
  buildDeferredOperationModel,
} from '../../scripts/generator/lib/deferred-operation-model.mjs';
import { buildFixtureContext, findCompiler, repoRoot, runCompiler } from './deferredCallbackFixtures.mjs';

test('deferred start 拒权时不触发 Store accessor 或 Core anchor', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 deferred permission fixture');
    return;
  }

  const { context, failures } = buildFixtureContext({ requires: ['storage.read'] });
  assert.deepEqual(failures, []);
  const fn = context.functions[0];
  const model = fn.operationModel;
  const binding = context.generatedCoreAnchorBindings.find((candidate) => candidate.name === fn.name);
  const operationGlue = context.deferredOperationGlueSections[0].text;
  const start = operationGlue.slice(operationGlue.indexOf(`ofsn_status_t ${model.startSymbol}(`));
  const permission = start.indexOf('ofsn_context_has_permission');
  const store = start.indexOf(`${model.handleType}_store()`);
  assert.notEqual(permission, -1);
  assert.notEqual(store, -1);
  assert.ok(permission < store, '权限拒绝必须发生在初始化或读取 operation Store 之前');

  const accessor = `static ${model.handleType}_store_t* ${model.handleType}_store() noexcept {`;
  const instrumentedGlue = operationGlue.replace(accessor, `${accessor}\n  ++deferredStoreAccessorCalls;`);
  assert.notEqual(instrumentedGlue, operationGlue, 'fixture 必须计数真实生成的 Store accessor 调用');
  const source = `#include "ofsn_status.h"
#include "ofsn_context.h"
#include "ofsn_deferred_completion.hpp"
#include <cstdint>
#include <vector>

static int deferredStoreAccessorCalls = 0;
static int deferredCoreCalls = 0;
static int deferredPermissionCalls = 0;
${context.deferredOperationCHeaders[0]}
namespace ${binding.namespace} { ofsn_status_t ${binding.symbol}(${binding.params.join(', ')}) noexcept; }
extern "C" ofsn_status_t ofsn_context_check_authorization_route_v1(
    const ofsn_context_t* context, uint32_t route) {
  (void)route;
  return context == nullptr ? OFSN_ERR_NULL_PTR : OFSN_OK;
}
extern "C" ofsn_status_t ofsn_context_has_permission(
    const ofsn_context_t* context, const char* scope, std::uint64_t scope_len, std::int32_t* out_allowed) {
  ++deferredPermissionCalls;
  if (context == nullptr || scope == nullptr || out_allowed == nullptr) return OFSN_ERR_NULL_PTR;
  (void)scope_len;
  *out_allowed = 0;
  return OFSN_OK;
}
namespace ${binding.namespace} {
ofsn_status_t ${binding.symbol}(ofsl::runtime::DeferredCoreInvocation*) noexcept {
  ++deferredCoreCalls;
  return OFSN_OK;
}
}
${instrumentedGlue}
int main() {
  const auto* context = reinterpret_cast<const ofsn_context_t*>(static_cast<std::uintptr_t>(1));
  const std::uint8_t request[] = {'x'};
  ${model.handleType}* operation = nullptr;
  const auto status = ${model.startSymbol}(context, 0, 0, 0, 0, request, sizeof(request), &operation);
  return status == OFSN_ERR_PERMISSION_DENIED && operation == nullptr
      && deferredPermissionCalls == 1 && deferredStoreAccessorCalls == 0 && deferredCoreCalls == 0 ? 0 : 1;
}
`;
  const tempDir = mkdtempSync(resolve(repoRoot, 'temp', 'deferred-permission-order-'));
  try {
    const sourcePath = resolve(tempDir, 'probe.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'deferred-permission-order.exe' : 'deferred-permission-order');
    writeFileSync(sourcePath, source, 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${resolve(tempDir, 'probe.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', executablePath];
    const compile = runCompiler(compiler, args, tempDir);
    assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));
    const run = runCommandResult(executablePath, [], { cwd: repoRoot, timeout: 5000 });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('deferred canonical cSymbol 拒绝非 0/1 bool Core 结果', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 canonical deferred bool fixture');
    return;
  }

  const { context, failures } = buildFixtureContext({ returns: { type: 'bool' } });
  assert.deepEqual(failures, []);
  const fn = context.functions[0];
  const binding = context.generatedCoreAnchorBindings.find((candidate) => candidate.name === fn.name);
  assert.ok(binding);
  const source = `#include "ofsn_status.h"
#include "ofsn_deferred_completion.hpp"
#include <cstdint>
#include <cstring>

${fn.cAbi.prototype}
namespace ${binding.namespace} { ofsn_status_t ${binding.symbol}(${binding.params.join(', ')}) noexcept; }
namespace ${binding.namespace} {
ofsn_status_t ${binding.symbol}(ofsl::runtime::DeferredCoreInvocation* invocation) noexcept {
  const std::int32_t invalid = 2;
  invocation->result.assign(reinterpret_cast<const std::uint8_t*>(&invalid), reinterpret_cast<const std::uint8_t*>(&invalid) + sizeof(invalid));
  return OFSN_OK;
}
}
${fn.cAbi.glueBody}
int main() {
  const std::uint8_t input[] = {'x'};
  std::int32_t output = -7;
  return ${fn.cAbi.cName}(input, sizeof(input), &output) == OFSN_ERR_INTERNAL && output == -7 ? 0 : 1;
}
`;
  const tempDir = mkdtempSync(resolve(repoRoot, 'temp', 'deferred-canonical-bool-'));
  try {
    const sourcePath = resolve(tempDir, 'probe.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'deferred-canonical-bool.exe' : 'deferred-canonical-bool');
    writeFileSync(sourcePath, source, 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${resolve(tempDir, 'probe.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', executablePath];
    const compile = runCompiler(compiler, args, tempDir);
    assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));
    const run = runCommandResult(executablePath, [], { cwd: repoRoot, timeout: 5000 });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('deferred 同步/start/complete 经同一 phase-aware Core anchor，重入不死锁且 take 只交付 Core 结果', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 deferred Core anchor fixture');
    return;
  }

  const { context, failures } = buildFixtureContext();
  assert.deepEqual(failures, []);
  const fn = context.functions[0];
  const model = fn.operationModel;
  const binding = context.generatedCoreAnchorBindings.find((candidate) => candidate.name === fn.name);
  assert.ok(binding, 'deferred logical function 必须保留唯一 generatedCoreAnchor binding');
  const operationHeader = context.deferredOperationCHeaders[0];
  const operationGlue = context.deferredOperationGlueSections[0].text;
  const anchorDeclaration = `namespace ${binding.namespace} { ofsn_status_t ${binding.symbol}(${binding.params.join(', ')}) noexcept; }`;
  const source = `#include "ofsn_status.h"
#include "ofsn_deferred_completion.hpp"
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>
#include <vector>

#ifndef OFSN_DEFERRED_CORE_INVOCATION_DEFINED
#define OFSN_DEFERRED_CORE_INVOCATION_DEFINED
namespace ofsl::runtime {
enum class DeferredCorePhase : std::uint8_t { synchronous, start, complete };
enum class DeferredCoreCarrierKind : std::uint8_t { bytes, scalar, resource };
struct DeferredCoreRawCarrier final {
  DeferredCoreCarrierKind kind = DeferredCoreCarrierKind::bytes;
  std::vector<std::uint8_t> value;
};
struct DeferredCoreInvocation final {
  DeferredCorePhase phase = DeferredCorePhase::synchronous;
  std::vector<DeferredCoreRawCarrier> inputs;
  std::vector<std::uint8_t> request;
  std::vector<std::uint8_t> response;
  std::vector<std::uint8_t> result;
  std::vector<std::uint8_t> continuation;
  ofsn_status_t responseStatus = OFSN_OK;
  bool pending = false;
};
}
#endif

typedef struct ${model.handleType} ${model.handleType};
${fn.cAbi.prototype}
${operationHeader}
${anchorDeclaration}

static int phaseCalls[3]{};
static int legacyCalls = 0;
static ${model.handleType}* reentryOperation = nullptr;
static std::uint64_t reentryOwner = 0;
static std::uint64_t reentryGeneration = 0;
static std::uint64_t reentryRequest = 0;
static std::uint64_t reentryCausal = 0;
static ofsn_status_t reentryStatus = OFSN_ERR_INTERNAL;

namespace ${binding.namespace} {
ofsn_status_t ${binding.symbol}(ofsl::runtime::DeferredCoreInvocation* invocation) noexcept {
  if (invocation == nullptr) return OFSN_ERR_NULL_PTR;
  const auto input = invocation->inputs.empty() ? std::vector<std::uint8_t>{} : invocation->inputs[0].value;
  if (invocation->phase == ofsl::runtime::DeferredCorePhase::synchronous) {
    ++phaseCalls[0];
    invocation->result = {'S'};
    invocation->result.insert(invocation->result.end(), input.begin(), input.end());
  } else if (invocation->phase == ofsl::runtime::DeferredCorePhase::start) {
    ++phaseCalls[1];
    invocation->request = {'D'};
    invocation->request.insert(invocation->request.end(), input.begin(), input.end());
    invocation->continuation = {'C', '1'};
    invocation->pending = true;
  } else {
    ++phaseCalls[2];
    if (phaseCalls[2] == 1 && reentryOperation != nullptr) {
      reentryStatus = ${model.completeSymbol}(reentryOperation, reentryOwner, reentryGeneration,
          reentryRequest, reentryCausal, nullptr, 0, OFSN_OK);
    }
    invocation->result = {'F'};
    invocation->result.insert(invocation->result.end(), invocation->continuation.begin(), invocation->continuation.end());
    invocation->result.insert(invocation->result.end(), invocation->response.begin(), invocation->response.end());
  }
  return OFSN_OK;
}

ofsn_status_t ${binding.symbol}(const std::uint8_t* request, std::uint64_t request_len, std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  ++legacyCalls;
  if (out_len == nullptr || (request == nullptr && request_len != 0)) return OFSN_ERR_NULL_PTR;
  *out_len = request_len;
  if (out_buf == nullptr && out_cap == 0) return OFSN_OK;
  if (out_buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_cap < request_len) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (request_len != 0) std::memcpy(out_buf, request, static_cast<std::size_t>(request_len));
  return OFSN_OK;
}
}

${operationGlue}
${fn.cAbi.glueBody}

int main() {
  const std::vector<std::uint8_t> input{'I', 'N'};
  const std::vector<std::uint8_t> response{'H', 'R'};
  const std::vector<std::uint8_t> expectedSync{'S', 'I', 'N'};
  const std::vector<std::uint8_t> expectedRequest{'D', 'I', 'N'};
  const std::vector<std::uint8_t> expectedFinal{'F', 'C', '1', 'H', 'R'};
  std::uint8_t syncOutput[32]{};
  std::uint64_t syncLength = 0;
  if (${fn.cAbi.cName}(input.data(), input.size(), syncOutput, sizeof(syncOutput), &syncLength) != OFSN_OK) return 1;
  if (syncLength != expectedSync.size() || std::memcmp(syncOutput, expectedSync.data(), syncLength) != 0) return 2;

  ${model.handleType}* operation = nullptr;
  if (${model.startSymbol}(0, 0, 0, 0, input.data(), input.size(), &operation) != OFSN_OK || operation == nullptr) return 3;
  std::uint64_t requestLength = 0;
  std::uint64_t owner = 0;
  std::uint64_t generation = 0;
  std::uint64_t requestToken = 0;
  std::uint64_t causalToken = 0;
  if (${model.requestTakeSymbol}(operation, nullptr, 0, &requestLength, &owner, &generation, &requestToken, &causalToken) != OFSN_OK) return 4;
  std::vector<std::uint8_t> request(requestLength);
  if (${model.requestTakeSymbol}(operation, request.data(), request.size(), &requestLength, &owner, &generation, &requestToken, &causalToken) != OFSN_OK) return 5;
  if (request != expectedRequest) return 6;
  reentryOperation = operation;
  reentryOwner = owner;
  reentryGeneration = generation;
  reentryRequest = requestToken;
  reentryCausal = causalToken;
  if (${model.completeSymbol}(operation, owner, generation, requestToken, causalToken + 1, nullptr, 1, OFSN_OK) != OFSN_ERR_INVALID_ARG) return 7;
  if (phaseCalls[2] != 0) return 8;
  if (${model.completeSymbol}(operation, owner, generation, requestToken, causalToken, nullptr, 1, OFSN_OK) != OFSN_ERR_NULL_PTR) return 9;
  ${model.stateType} state{};
  if (${model.pollSymbol}(operation, &state) != OFSN_OK || state != OFSN_DEFERRED_FIXTURE_DEFERRED_OPERATION_PENDING) return 10;
  if (phaseCalls[2] != 0) return 11;
  if (${model.completeSymbol}(operation, owner, generation, requestToken, causalToken, response.data(), response.size(), OFSN_OK) != OFSN_OK) return 12;
  if (reentryStatus != OFSN_ERR_BUSY) return 18;
  std::uint64_t resultLength = 0;
  if (${model.takeSymbol}(operation, nullptr, 0, &resultLength) != OFSN_OK) return 13;
  std::vector<std::uint8_t> result(resultLength);
  if (${model.takeSymbol}(operation, result.data(), result.size(), &resultLength) != OFSN_OK) return 14;
  if (result != expectedFinal || result == response) return 15;
  if (${model.destroySymbol}(operation) != OFSN_OK) return 16;
  if (phaseCalls[0] != 1 || phaseCalls[1] != 1 || phaseCalls[2] != 1 || legacyCalls != 0) return 17;
  return 0;
}
`;
  const tempDir = mkdtempSync(resolve(repoRoot, 'temp', 'deferred-core-anchor-'));
  try {
    const sourcePath = resolve(tempDir, 'probe.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'deferred-core-anchor.exe' : 'deferred-core-anchor');
    writeFileSync(sourcePath, source, 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', `/I${tempDir}`, `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${resolve(tempDir, 'probe.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-I', tempDir, '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', executablePath];
    const compile = runCompiler(compiler, args, tempDir);
    assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));
    const run = runCommandResult(executablePath, [], { cwd: repoRoot, timeout: 5000 });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('deferred scalar 拒绝非法 bool/enum，并保持 optional presence 为 0/1', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 deferred scalar validation fixture');
    return;
  }

  const fixtures = [
    createDeferredScalarFixture({ moduleName: 'deferred_bool_probe', functionName: 'read_flag', cSymbol: 'ofsn_deferred_bool_probe_read_flag', scalarName: 'bool', resultValue: 2 }),
    createDeferredScalarFixture({ moduleName: 'deferred_enum_probe', functionName: 'read_mode', cSymbol: 'ofsn_deferred_enum_probe_read_mode', scalarName: 'int32', enumValues: [0, 1], resultValue: 2 }),
    createDeferredScalarFixture({ moduleName: 'deferred_optional_probe', functionName: 'read_optional', cSymbol: 'ofsn_deferred_optional_probe_read_optional', scalarName: 'bool', optional: true, resultPresent: false, resultValue: 0 }),
    createDeferredScalarFixture({ moduleName: 'deferred_optional_present_probe', functionName: 'read_optional', cSymbol: 'ofsn_deferred_optional_present_probe_read_optional', scalarName: 'bool', optional: true, resultPresent: true, resultValue: 1 }),
  ];
  const declarations = fixtures.map(({ model, header }) => `typedef struct ${model.handleType} ${model.handleType};\n${header}`).join('\n');
  const enumDeclarations = fixtures.flatMap(({ cAbi }) => (cAbi.returns.enumModel?.cValues ?? [])
    .map(({ cName, value }) => `constexpr ${cAbi.returns.enumModel.cType} ${cName} = ${value};`)).join('\n');
  const anchors = fixtures.map(({ model, namespace, resultValue, resultPresent }) => `namespace ${namespace} {
ofsn_status_t ${model.generatedCoreAnchor.split('::').at(-1)}(ofsl::runtime::DeferredCoreInvocation* invocation) noexcept {
  if (invocation == nullptr) return OFSN_ERR_NULL_PTR;
  std::int32_t value = ${resultValue};
  invocation->result.assign(reinterpret_cast<const std::uint8_t*>(&value), reinterpret_cast<const std::uint8_t*>(&value) + sizeof(value));
  invocation->resultPresent = ${resultPresent ? 'true' : 'false'};
  return OFSN_OK;
}
}`).join('\n');
  const glue = fixtures.map(({ model, cAbi }) => buildDeferredOperationGlue({ model, cAbi })).join('\n');
  const startChecks = fixtures.map(({ model, cAbi, resultPresent }, index) => cAbi.returns.isOptionalReturn
    ? `
  ${model.handleType}* optionalOperation${index} = nullptr;
  if (${model.startSymbol}(0, 0, 0, 0, &optionalOperation${index}) != OFSN_OK || optionalOperation${index} == nullptr) return 3;
  std::uint64_t optionalLength${index} = 0;
  if (${model.takeSymbol}(optionalOperation${index}, nullptr, 0, &optionalLength${index}) != OFSN_OK || optionalLength${index} != ${resultPresent ? 5 : 1}) return 4;
  std::uint8_t optionalBytes${index}[5]{};
  if (${model.takeSymbol}(optionalOperation${index}, optionalBytes${index}, sizeof(optionalBytes${index}), &optionalLength${index}) != OFSN_OK || optionalBytes${index}[0] != ${resultPresent ? 1 : 0}) return 5;
  if (${resultPresent ? `([&]() { std::int32_t value = 0; std::memcpy(&value, optionalBytes${index} + 1, sizeof(value)); return value != 1; }())` : 'false'}) return 8;
  if (${model.destroySymbol}(optionalOperation${index}) != OFSN_OK) return 6;`
    : `
  ${model.handleType}* operation${index} = nullptr;
  if (${model.startSymbol}(0, 0, 0, 0, &operation${index}) != OFSN_ERR_INTERNAL || operation${index} != nullptr) return ${index + 1};`).join('');
  const source = `#include "ofsn_status.h"
#include "ofsn_deferred_completion.hpp"
#include <cstdint>
#include <cstring>
#include <vector>

${declarations}
${fixtures.map(({ model }) => `namespace ${model.generatedCoreAnchor.split('::').slice(0, -1).join('::')} { ofsn_status_t ${model.generatedCoreAnchor.split('::').at(-1)}(ofsl::runtime::DeferredCoreInvocation*) noexcept; }`).join('\n')}
${enumDeclarations}
${glue}
${anchors}
int main() {${startChecks}
  return 0;
}
`;
  const tempDir = mkdtempSync(resolve(repoRoot, 'temp', 'deferred-scalar-validation-'));
  try {
    const sourcePath = resolve(tempDir, 'probe.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'deferred-scalar-validation.exe' : 'deferred-scalar-validation');
    writeFileSync(sourcePath, source, 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', `/I${tempDir}`, `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${resolve(tempDir, 'probe.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-I', tempDir, '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', executablePath];
    const compile = runCompiler(compiler, args, tempDir);
    assert.equal(compile.status, 0, `deferred scalar fixture compile: ${JSON.stringify({ error: compile.error?.message, stdout: compile.stdout, stderr: compile.stderr, status: compile.status })}`);
    const run = runCommandResult(executablePath, [], { cwd: repoRoot, timeout: 5000 });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Store 唯一持有 resource lease，dispose 后 late complete 由 Core 安全拒绝并保留 scope reentry', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 deferred resource lease fixture');
    return;
  }
  const source = `#include "ofsn_status.h"
#include "ofsn_deferred_completion.hpp"
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <utility>
#include <vector>

struct ResourceState final { bool disposed = false; };
struct ResourceHandle final { std::shared_ptr<ResourceState> state; };
using Store = ofsl::runtime::DeferredCompletionStore<std::vector<std::uint8_t>, std::vector<std::uint8_t>>;

static ofsn_status_t anchor(ofsl::runtime::DeferredCoreInvocation* invocation) noexcept {
  if (invocation == nullptr) return OFSN_ERR_NULL_PTR;
  if (invocation->phase == ofsl::runtime::DeferredCorePhase::start) {
    if (invocation->inputs.size() != 1 || invocation->inputs.front().value.size() != sizeof(ResourceHandle*)) return OFSN_ERR_INVALID_ARG;
    ResourceHandle* resource = nullptr;
    std::memcpy(&resource, invocation->inputs.front().value.data(), sizeof(resource));
    if (resource == nullptr || resource->state == nullptr) return OFSN_ERR_INVALID_ARG;
    invocation->retainedOwner = resource->state;
    invocation->request = {'r'};
    invocation->continuation = {'c'};
    invocation->pending = true;
    return OFSN_OK;
  }
  if (invocation->phase != ofsl::runtime::DeferredCorePhase::complete || !invocation->inputs.empty()
      || invocation->continuation != std::vector<std::uint8_t>{'c'}) return OFSN_ERR_INVALID_ARG;
  const auto state = std::static_pointer_cast<ResourceState>(invocation->retainedOwner);
  if (!state || !state->disposed) return OFSN_ERR_INTERNAL;
  return OFSN_ERR_NOT_INITIALIZED;
}

int main() {
  int releaseCount = 0;
  auto state = std::shared_ptr<ResourceState>(new ResourceState(), [&releaseCount](ResourceState* value) {
    ++releaseCount;
    delete value;
  });
  auto resource = std::make_unique<ResourceHandle>(ResourceHandle{state});
  Store store(77);
  Store::BeginResult begun{};
  ofsl::runtime::CallbackScope scope{};
  {
    ofsl::runtime::DeferredCoreInvocation invocation{};
    invocation.phase = ofsl::runtime::DeferredCorePhase::start;
    auto* rawResource = resource.get();
    if (ofsl::runtime::appendDeferredCoreRawCarrier(invocation,
        ofsl::runtime::DeferredCoreCarrierKind::resource, &rawResource, sizeof(rawResource)) != OFSN_OK) return 10;
    const auto key = invocation.correlationKey();
    const std::vector<std::uint8_t> empty;
    begun = store.beginWithRequest(key, empty, nullptr, true);
    if (begun.status != OFSN_OK || !begun.created || anchor(&invocation) != OFSN_OK) return 11;
    if (store.initializeCore(begun.request, invocation.pending, invocation.request,
        std::move(invocation.continuation), std::move(invocation.retainedOwner),
        std::move(invocation.result)) != OFSN_OK) return 12;
    const auto request = store.requestTake(begun.request);
    if (request.status != OFSN_OK) return 13;
    scope = request.scope;
  }
  state->disposed = true;
  resource.reset();
  state.reset();
  if (releaseCount != 0) return 14;
  const std::string key = "resource-correlation";
  const std::vector<std::uint8_t> empty;
  auto status = store.completeCore(scope, [&](const auto& continuation, const std::shared_ptr<void>& lease) {
    const auto reentry = store.beginWithRequest(key, empty, &scope, true);
    if (reentry.status != OFSN_ERR_BUSY) return ofsl::runtime::DeferredCoreCompletionResult<std::vector<std::uint8_t>>{OFSN_ERR_INTERNAL, OFSN_ERR_INTERNAL, {}};
    ofsl::runtime::DeferredCoreInvocation completion{};
    completion.phase = ofsl::runtime::DeferredCorePhase::complete;
    completion.continuation = continuation;
    completion.retainedOwner = lease;
    const auto coreStatus = anchor(&completion);
    return ofsl::runtime::DeferredCoreCompletionResult<std::vector<std::uint8_t>>{OFSN_OK, coreStatus, std::move(completion.result)};
  });
  if (status != OFSN_OK || releaseCount != 1) return 15;
  const auto result = store.take(begun.waiter);
  if (result.status != OFSN_ERR_NOT_INITIALIZED || result.state != ofsl::runtime::DeferredOperationState::consumed) return 16;
  if (releaseCount != 1) return 17;

  Store failureStore(78);
  const std::string failureKey = "initialization-failure";
  auto failedWaiter = failureStore.beginWithRequest(failureKey, empty, nullptr, true);
  auto sharedWaiter = failureStore.beginWithRequest(failureKey, empty, nullptr, true);
  if (failedWaiter.status != OFSN_OK || sharedWaiter.status != OFSN_OK || !failedWaiter.created || sharedWaiter.created) return 18;
  if (failureStore.failCoreInitialization(failedWaiter.request, OFSN_ERR_RESOURCE_EXHAUSTED) != OFSN_OK) return 19;
  if (failureStore.destroy(failedWaiter.waiter) != OFSN_OK) return 20;
  const auto failedPoll = failureStore.poll(sharedWaiter.waiter);
  if (failedPoll.status != OFSN_OK || failedPoll.state != ofsl::runtime::DeferredOperationState::failed) return 21;
  const auto failedTake = failureStore.take(sharedWaiter.waiter);
  if (failedTake.status != OFSN_ERR_RESOURCE_EXHAUSTED || failedTake.state != ofsl::runtime::DeferredOperationState::consumed) return 22;
  return 0;
}
`;
  const tempDir = mkdtempSync(resolve(repoRoot, 'temp', 'deferred-resource-lease-'));
  try {
    const sourcePath = resolve(tempDir, 'lease_probe.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'lease_probe.exe' : 'lease_probe');
    writeFileSync(sourcePath, source, 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${resolve(tempDir, 'lease_probe.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', executablePath];
    const compile = runCompiler(compiler, args, tempDir);
    assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));
    const run = runCommandResult(executablePath, [], { cwd: repoRoot });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

function createDeferredScalarFixture({ moduleName, functionName, cSymbol, scalarName, enumValues = null, optional = false, resultPresent = true, resultValue }) {
  const generatedCoreAnchor = `ofsl::${moduleName}::${functionName}`;
  const model = buildDeferredOperationModel({ moduleName, functionName, cSymbol, generatedCoreAnchor });
  const cAbi = {
    cName: cSymbol,
    requiresAuth: false,
    requires: [],
    params: [],
    returns: {
      abiKind: 'scalar',
      scalarDescriptor: { name: scalarName, cType: 'std::int32_t', width: 4, signed: true },
      enumModel: enumValues ? {
        cType: 'std::int32_t',
        cValues: enumValues.map((value) => ({ value, cName: `${cSymbol.toUpperCase()}_VALUE_${value}` })),
      } : null,
      isOptionalReturn: optional,
    },
  };
  return {
    model,
    cAbi,
    header: buildDeferredOperationCHeader({ model, cAbi }),
    namespace: `ofsl::${moduleName}`,
    resultValue,
    resultPresent,
  };
}
