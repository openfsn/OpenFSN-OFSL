const MODULE_NAME = /^[a-z][a-z0-9_]*$/;
const FUNCTION_NAME = /^[a-z][A-Za-z0-9_]*$/;
const C_SYMBOL = /^ofsn_[a-z][a-z0-9_]*$/;

import { buildContextPermissionChecks } from './context-permission-checks.mjs';

export function buildDeferredOperationModel({
  moduleName,
  functionName,
  cSymbol,
  publicOwner = null,
  publicMethod = null,
  generatedCoreAnchor = null,
} = {}) {
  if (!MODULE_NAME.test(String(moduleName ?? ''))) throw new Error(`invalid deferred operation module name: ${moduleName ?? '[missing]'}`);
  if (!FUNCTION_NAME.test(String(functionName ?? ''))) throw new Error(`invalid deferred operation function name: ${functionName ?? '[missing]'}`);
  if (!C_SYMBOL.test(String(cSymbol ?? ''))) throw new Error(`invalid deferred operation C symbol: ${cSymbol ?? '[missing]'}`);
  const stem = `${cSymbol}_operation`;
  const symbols = {
    start: `${stem}_start`,
    requestTake: `${stem}_request_take`,
    complete: `${stem}_complete`,
    poll: `${stem}_poll`,
    take: `${stem}_take`,
    cancel: `${stem}_cancel`,
    destroy: `${stem}_destroy`,
  };
  const callbackScope = { kind: 'scoped', causalToken: true };
  Object.defineProperty(callbackScope, 'fields', {
    value: ['ownerToken', 'generation', 'requestToken', 'causalToken'],
    enumerable: false,
  });
  const model = {
    callbackScope,
    handleType: `${stem}_t`,
    stateType: `${stem}_t_state`,
    symbols,
    // 扁平字段与 symbols 共享同一对象，避免不同生成面各自推导符号。
    startSymbol: symbols.start,
    requestTakeSymbol: symbols.requestTake,
    completeSymbol: symbols.complete,
    pollSymbol: symbols.poll,
    takeSymbol: symbols.take,
    cancelSymbol: symbols.cancel,
    destroySymbol: symbols.destroy,
  };
  Object.defineProperties(model, {
    moduleName: { value: moduleName },
    functionName: { value: functionName },
    cSymbol: { value: cSymbol },
    publicOwner: { value: publicOwner },
    publicMethod: { value: publicMethod ?? functionName },
    generatedCoreAnchor: { value: generatedCoreAnchor },
  });
  return model;
}

export function buildDeferredCoreInputStatements(params = [], invocationName = 'invocation') {
  return params.map((param, index) => {
    const isByteCarrier = param.marshalKind === 'string'
      || param.marshalKind === 'buffer'
      || param.abiKind === 'utf8_json';
    const kind = isByteCarrier ? 'bytes' : param.abiKind === 'resource' ? 'resource' : 'scalar';
    const value = isByteCarrier ? param.cName : `&${param.cName}`;
    const length = isByteCarrier ? `${param.cName}_len` : `sizeof(${param.cName})`;
    const status = `deferred_input_status_${index}`;
    return `  const auto ${status} = ofsl::runtime::appendDeferredCoreRawCarrier(${invocationName}, ofsl::runtime::DeferredCoreCarrierKind::${kind}, ${value}, ${length});\n  if (${status} != OFSN_OK) return ${status};`;
  }).join('\n');
}

function deferredResultEncoding(cAbi, invocationName, outputName) {
  const result = cAbi?.returns ?? {};
  const kind = result.abiKind === 'scalar' || result.abiKind === 'resource'
    ? result.abiKind
    : 'bytes';
  let expectedSize = '0';
  if (result.abiKind === 'scalar') {
    expectedSize = `sizeof(${result.enumModel?.cType ?? result.scalarDescriptor?.cType ?? 'std::int32_t'})`;
  } else if (result.abiKind === 'resource') {
    const declaration = result.cDecls?.find((item) => /\*\*\s*out_handle\s*$/u.test(item));
    const match = /^\s*(.+?)\s*\*\*\s*out_handle\s*$/u.exec(String(declaration ?? ''));
    if (!match) throw new Error(`${cAbi?.cName ?? 'deferred function'}: resource return is missing typed out_handle`);
    expectedSize = `sizeof(${match[1].trim()}*)`;
  }
  const scalarType = result.enumModel?.cType ?? result.scalarDescriptor?.cType ?? 'std::int32_t';
  const scalarValidation = result.abiKind !== 'scalar'
    ? ''
    : result.enumModel
      ? `  if (${invocationName}.resultPresent) {
    if (${invocationName}.result.size() != sizeof(${scalarType})) return OFSN_ERR_INTERNAL;
    ${scalarType} deferred_result_value{};
    std::memcpy(&deferred_result_value, ${invocationName}.result.data(), sizeof(deferred_result_value));
    if (!(${result.enumModel.cValues.map((item) => `deferred_result_value == ${item.cName}`).join(' || ') || 'false'})) return OFSN_ERR_INTERNAL;
  }\n`
      : result.scalarDescriptor?.name === 'bool'
        ? `  if (${invocationName}.resultPresent) {
    if (${invocationName}.result.size() != sizeof(${scalarType})) return OFSN_ERR_INTERNAL;
    ${scalarType} deferred_result_value{};
    std::memcpy(&deferred_result_value, ${invocationName}.result.data(), sizeof(deferred_result_value));
    if (deferred_result_value != 0 && deferred_result_value != 1) return OFSN_ERR_INTERNAL;
  }\n`
        : '';
  const encode = `ofsl::runtime::encodeDeferredCoreResult(${invocationName}, ofsl::runtime::DeferredCoreCarrierKind::${kind}, ${expectedSize}, ${result.isOptionalReturn === true ? 'true' : 'false'}, ${result.abiKind === 'void' ? 'true' : 'false'}, &${outputName})`;
  return scalarValidation ? `([&]() noexcept -> ofsn_status_t {\n${scalarValidation}  return ${encode};\n}())` : encode;
}

export function buildDeferredOperationCHeader({ model, cAbi, includeState = true, stateTypeAlias = null } = {}) {
  if (!model) return '';
  const inputDeclarations = cAbi?.params?.flatMap((param) => param.cDecls ?? []) ?? [];
  const startParameters = [
    ...(cAbi?.requiresAuth ? ['const ofsn_context_t* context'] : []),
    'uint64_t scope_owner_token',
    'uint64_t scope_generation',
    'uint64_t scope_request_token',
    'uint64_t scope_causal_token',
    ...inputDeclarations,
    `${model.handleType}** out_operation`,
  ].join(', ');
  const prefix = `OFSN_${model.moduleName.toUpperCase()}_DEFERRED_OPERATION`;
  const declarations = [
    `typedef struct ${model.handleType} ${model.handleType};`,
    '#ifndef OFSN_CALLBACK_SCOPE_T_DEFINED',
    '#define OFSN_CALLBACK_SCOPE_T_DEFINED',
    'typedef struct { uint64_t owner_token; uint64_t generation; uint64_t request_token; uint64_t causal_token; } ofsn_callback_scope_t;',
    '#endif',
    includeState
      ? `typedef enum ${model.stateType} { ${prefix}_PENDING = 0, ${prefix}_READY = 1, ${prefix}_FAILED = 2, ${prefix}_CANCELLED = 3, ${prefix}_CONSUMED = 4 } ${model.stateType};`
      : stateTypeAlias && stateTypeAlias !== model.stateType ? `typedef ${stateTypeAlias} ${model.stateType};` : '',
    `ofsn_status_t ${model.startSymbol}(${startParameters});`,
    `ofsn_status_t ${model.requestTakeSymbol}(${model.handleType}* operation, uint8_t* out_request, uint64_t request_capacity, uint64_t* out_request_length, uint64_t* out_owner_token, uint64_t* out_generation, uint64_t* out_request_token, uint64_t* out_causal_token);`,
    `ofsn_status_t ${model.completeSymbol}(${model.handleType}* operation, uint64_t owner_token, uint64_t generation, uint64_t request_token, uint64_t causal_token, const uint8_t* output, uint64_t output_length, ofsn_status_t completion_status);`,
    `ofsn_status_t ${model.pollSymbol}(${model.handleType}* operation, ${model.stateType}* out_state);`,
    `ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);`,
    `ofsn_status_t ${model.cancelSymbol}(${model.handleType}* operation);`,
    `ofsn_status_t ${model.destroySymbol}(${model.handleType}* operation);`,
  ];
  return declarations.filter(Boolean).join('\n');
}

export function buildDeferredOperationGlue({ model, cAbi } = {}) {
  if (!model) return '';
  const params = cAbi?.params ?? [];
  const inputDeclarations = params.flatMap((param) => param.cDecls ?? []);
  const inputStatements = buildDeferredCoreInputStatements(params);
  const permissionChecks = buildContextPermissionChecks(cAbi?.requires);
  const startParameters = [
    ...(cAbi?.requiresAuth ? ['const ofsn_context_t* context'] : []),
    'uint64_t scope_owner_token',
    'uint64_t scope_generation',
    'uint64_t scope_request_token',
    'uint64_t scope_causal_token',
    ...inputDeclarations,
    `${model.handleType}** out_operation`,
  ].join(', ');
  const statePrefix = `OFSN_${model.moduleName.toUpperCase()}_DEFERRED_OPERATION`;
  return `#include "ofsn_deferred_completion.hpp"
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <string>
#include <utility>
#include <vector>

using ${model.handleType}_store_t = ofsl::runtime::DeferredCompletionStore<std::vector<std::uint8_t>, std::vector<std::uint8_t>>;

static ${model.handleType}_store_t* ${model.handleType}_store() noexcept {
  // 生成的 operation family 共享一个 store，保证同 key inflight waiter 可共享。
  static ${model.handleType}_store_t store(ofsl::runtime::nextDeferredOwnerToken());
  return &store;
}

struct ${model.handleType}_entry {
  std::uintptr_t token = 0;
  std::mutex mutex;
  ${model.handleType}_store_t* store = nullptr;
  ofsl::runtime::DeferredRequestToken request{};
  ofsl::runtime::DeferredWaiterToken waiter{};
  std::vector<std::uint8_t> cached_output;
  ofsn_status_t cached_status = OFSN_ERR_INTERNAL;
  bool destroyed = false;
  bool waiter_active = false;
  bool output_cached = false;
};

// WHY：句柄只携带单调 token，注册表查找避免 stale pointer 的 ABA 和悬空解引用。
static constexpr std::size_t ${model.handleType}_active_limit = 64;
static std::mutex ${model.handleType}_registry_mutex;
static std::vector<std::shared_ptr<${model.handleType}_entry>> ${model.handleType}_registry;
static std::uintptr_t ${model.handleType}_next_token = 1;

static std::shared_ptr<${model.handleType}_entry> ${model.handleType}_lookup(
    const ${model.handleType}* operation) noexcept {
  const auto token = reinterpret_cast<std::uintptr_t>(operation);
  if (token == 0) return {};
  std::lock_guard registry_lock(${model.handleType}_registry_mutex);
  for (const auto& candidate : ${model.handleType}_registry) {
    if (candidate->token == token) return candidate;
  }
  return {};
}

static ${model.handleType}* ${model.handleType}_acquire(
    ${model.handleType}_store_t* store,
    const ofsl::runtime::DeferredRequestToken& request,
    const ofsl::runtime::DeferredWaiterToken& waiter) noexcept {
  std::lock_guard registry_lock(${model.handleType}_registry_mutex);
  if (${model.handleType}_registry.size() >= ${model.handleType}_active_limit
      || ${model.handleType}_next_token == 0
      || ${model.handleType}_next_token == std::numeric_limits<std::uintptr_t>::max()) return nullptr;
  std::shared_ptr<${model.handleType}_entry> candidate;
  try {
    candidate = std::make_shared<${model.handleType}_entry>();
    candidate->token = ${model.handleType}_next_token++;
    candidate->store = store;
    candidate->request = request;
    candidate->waiter = waiter;
    candidate->waiter_active = true;
    ${model.handleType}_registry.push_back(candidate);
  } catch (const std::bad_alloc&) {
    return nullptr;
  }
  return reinterpret_cast<${model.handleType}*>(candidate->token);
}

static void ${model.handleType}_erase(std::uintptr_t token) noexcept {
  std::lock_guard registry_lock(${model.handleType}_registry_mutex);
  for (auto iterator = ${model.handleType}_registry.begin(); iterator != ${model.handleType}_registry.end(); ++iterator) {
    if ((*iterator)->token == token) {
      ${model.handleType}_registry.erase(iterator);
      return;
    }
  }
}

static ofsl::runtime::CallbackScope ${model.handleType}_scope(
    std::uint64_t owner_token,
    std::uint64_t generation,
    std::uint64_t request_token,
    std::uint64_t causal_token) noexcept {
  return {owner_token, generation, request_token, causal_token};
}

ofsn_status_t ${model.startSymbol}(${startParameters}) {
  if (out_operation == nullptr) return OFSN_ERR_NULL_PTR;
  *out_operation = nullptr;
${permissionChecks ? `${permissionChecks}\n` : ''}  auto* store = ${model.handleType}_store();
  if (store == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const bool has_scope = scope_owner_token != 0 || scope_generation != 0 || scope_request_token != 0 || scope_causal_token != 0;
  const auto scope = ${model.handleType}_scope(scope_owner_token, scope_generation, scope_request_token, scope_causal_token);
  if (has_scope && (scope_owner_token == 0 || scope_generation == 0 || scope_request_token == 0 || scope_causal_token == 0)) return OFSN_ERR_INVALID_ARG;
  ${model.handleType}_store_t::BeginResult begun{};
  bool core_initialized = false;
  try {
    ofsl::runtime::DeferredCoreInvocation invocation{};
    invocation.phase = ofsl::runtime::DeferredCorePhase::start;
${inputStatements}
    const auto key = invocation.correlationKey();
    const std::vector<std::uint8_t> empty_request;
    begun = store->beginWithRequest(key, empty_request, has_scope ? &scope : nullptr, true);
    if (begun.status != OFSN_OK) return begun.status;
    if (begun.created) {
      auto core_status = ${model.generatedCoreAnchor}(&invocation);
      std::vector<std::uint8_t> final_result;
      if (core_status == OFSN_OK && !invocation.pending) {
        const auto result_status = ${deferredResultEncoding(cAbi, 'invocation', 'final_result')};
        if (result_status != OFSN_OK) core_status = result_status;
      }
      const auto initialized = store->initializeCore(
          begun.request,
          core_status == OFSN_OK && invocation.pending,
          invocation.request,
          std::move(invocation.continuation),
          std::move(invocation.retainedOwner),
          std::move(final_result),
          core_status);
      core_initialized = initialized == OFSN_OK;
      if (initialized != OFSN_OK || core_status != OFSN_OK) {
        (void)store->destroy(begun.waiter);
        return initialized == OFSN_OK ? core_status : initialized;
      }
    }
    auto* operation = ${model.handleType}_acquire(store, begun.request, begun.waiter);
    if (operation == nullptr) {
      // WHY：共享 operation 只回滚本次 waiter，不能误删其他调用者的请求。
      (void)store->destroy(begun.waiter);
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    *out_operation = operation;
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    if (begun.status == OFSN_OK) {
      if (begun.created && !core_initialized) (void)store->failCoreInitialization(begun.request, OFSN_ERR_RESOURCE_EXHAUSTED);
      (void)store->destroy(begun.waiter);
    }
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    if (begun.status == OFSN_OK) {
      if (begun.created && !core_initialized) (void)store->failCoreInitialization(begun.request, OFSN_ERR_INTERNAL);
      (void)store->destroy(begun.waiter);
    }
    return OFSN_ERR_INTERNAL;
  }
}

// WHY：C ABI 边界严禁 C++ 异常穿透（P3），所有 store 调用与载体赋值均须转换为状态码。
ofsn_status_t ${model.requestTakeSymbol}(${model.handleType}* operation, uint8_t* out_request, uint64_t request_capacity, uint64_t* out_request_length, uint64_t* out_owner_token, uint64_t* out_generation, uint64_t* out_request_token, uint64_t* out_causal_token) {
  if (operation == nullptr || out_request_length == nullptr || out_owner_token == nullptr || out_generation == nullptr || out_request_token == nullptr || out_causal_token == nullptr) return OFSN_ERR_NULL_PTR;
  auto state = ${model.handleType}_lookup(operation);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  try {
    std::lock_guard lock(state->mutex);
    if (state->destroyed || state->store == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    const auto result = state->store->requestTake(state->request);
    if (result.status != OFSN_OK) return result.status;
    *out_request_length = static_cast<uint64_t>(result.requestBytes.size());
    if (out_request == nullptr && request_capacity != 0) return OFSN_ERR_NULL_PTR;
    if (request_capacity < result.requestBytes.size()
        && !(out_request == nullptr && request_capacity == 0)) return OFSN_ERR_BUFFER_TOO_SMALL;
    if (out_request != nullptr && !result.requestBytes.empty()) std::memcpy(out_request, result.requestBytes.data(), result.requestBytes.size());
    *out_owner_token = result.scope.ownerToken;
    *out_generation = result.scope.generation;
    *out_request_token = result.scope.requestToken;
    *out_causal_token = result.scope.causalToken;
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t ${model.completeSymbol}(${model.handleType}* operation, uint64_t owner_token, uint64_t generation, uint64_t request_token, uint64_t causal_token, const uint8_t* output, uint64_t output_length, ofsn_status_t completion_status) {
  if (operation == nullptr) return OFSN_ERR_NULL_PTR;
  auto state = ${model.handleType}_lookup(operation);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  try {
    ${model.handleType}_store_t* store = nullptr;
    {
      std::lock_guard lock(state->mutex);
      if (state->destroyed || state->store == nullptr) return OFSN_ERR_NOT_INITIALIZED;
      store = state->store;
    }
    const auto scope = ${model.handleType}_scope(owner_token, generation, request_token, causal_token);
    return store->completeCore(scope, [&](
        const std::vector<std::uint8_t>& continuation,
        const std::shared_ptr<void>& retained_owner) {
      ofsl::runtime::DeferredCoreCompletionResult<std::vector<std::uint8_t>> completion{};
      if (output == nullptr && output_length != 0) {
        completion.dispatchStatus = OFSN_ERR_NULL_PTR;
        return completion;
      }
      if (output_length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
        completion.dispatchStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
        return completion;
      }
      ofsl::runtime::DeferredCoreInvocation invocation{};
      invocation.phase = ofsl::runtime::DeferredCorePhase::complete;
      invocation.retainedOwner = retained_owner;
      try {
        if (output_length != 0) invocation.response.assign(output, output + output_length);
        invocation.responseStatus = completion_status;
        invocation.continuation = continuation;
        completion.coreStatus = ${model.generatedCoreAnchor}(&invocation);
        if (completion.coreStatus == OFSN_OK) {
          completion.coreStatus = ${deferredResultEncoding(cAbi, 'invocation', 'completion.value')};
        }
      } catch (const std::bad_alloc&) {
        completion.dispatchStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
        return completion;
      } catch (...) {
        completion.dispatchStatus = OFSN_ERR_INTERNAL;
        return completion;
      }
      return completion;
    });
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t ${model.pollSymbol}(${model.handleType}* operation, ${model.stateType}* out_state) {
  if (operation == nullptr || out_state == nullptr) return OFSN_ERR_NULL_PTR;
  auto state = ${model.handleType}_lookup(operation);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  try {
    std::lock_guard lock(state->mutex);
    if (state->destroyed || state->store == nullptr || !state->waiter_active) return OFSN_ERR_NOT_INITIALIZED;
    const auto result = state->store->poll(state->waiter);
    if (result.status != OFSN_OK) return result.status;
    switch (result.state) {
      case ofsl::runtime::DeferredOperationState::pending: *out_state = ${statePrefix}_PENDING; break;
      case ofsl::runtime::DeferredOperationState::ready: *out_state = ${statePrefix}_READY; break;
      case ofsl::runtime::DeferredOperationState::failed: *out_state = ${statePrefix}_FAILED; break;
      case ofsl::runtime::DeferredOperationState::cancelled: *out_state = ${statePrefix}_CANCELLED; break;
      case ofsl::runtime::DeferredOperationState::consumed: *out_state = ${statePrefix}_CONSUMED; break;
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length) {
  if (operation == nullptr || output_length == nullptr) return OFSN_ERR_NULL_PTR;
  auto state = ${model.handleType}_lookup(operation);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  try {
    std::lock_guard lock(state->mutex);
    if (state->destroyed || state->store == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    if (!state->output_cached) {
      if (!state->waiter_active) return OFSN_ERR_NOT_INITIALIZED;
      const auto result = state->store->take(state->waiter);
      if (result.status != OFSN_OK) return result.status;
      state->cached_status = result.status;
      if (result.value.has_value()) state->cached_output = std::move(*result.value);
      state->output_cached = true;
      state->waiter_active = false;
    }
    *output_length = static_cast<uint64_t>(state->cached_output.size());
    if (output == nullptr && output_capacity == 0) return OFSN_OK;
    if (output == nullptr) return OFSN_ERR_NULL_PTR;
    if (output_capacity < state->cached_output.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
    if (!state->cached_output.empty()) std::memcpy(output, state->cached_output.data(), state->cached_output.size());
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t ${model.cancelSymbol}(${model.handleType}* operation) {
  if (operation == nullptr) return OFSN_ERR_NULL_PTR;
  auto state = ${model.handleType}_lookup(operation);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  try {
    std::lock_guard lock(state->mutex);
    if (state->destroyed || state->store == nullptr || !state->waiter_active) return OFSN_ERR_NOT_INITIALIZED;
    const auto status = state->store->cancel(state->waiter);
    if (status == OFSN_OK) state->waiter_active = false;
    return status;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t ${model.destroySymbol}(${model.handleType}* operation) {
  if (operation == nullptr) return OFSN_ERR_NULL_PTR;
  auto state = ${model.handleType}_lookup(operation);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  const auto token = state->token;
  bool should_erase = false;
  struct RegistryEraseGuard {
    decltype(token) value;
    bool* active;
    ~RegistryEraseGuard() noexcept {
      if (*active) ${model.handleType}_erase(value);
    }
  } erase_guard{token, &should_erase};
  try {
    std::lock_guard lock(state->mutex);
    if (state->destroyed) return OFSN_ERR_NOT_INITIALIZED;
    state->destroyed = true;
    should_erase = true;
    if (state->store == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    if (state->waiter_active) {
      state->waiter_active = false;
      (void)state->store->destroy(state->waiter);
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}`;
}

export function buildDeferredOperationSdkProjection({ model, moduleName, cAbi = null, includeCallbackScope = true, context = null } = {}) {
  if (!model) return null;
  const className = `${toPascalCase(model.functionName)}DeferredOperation`;
  const tsContextInput = cAbi?.requiresAuth ? ['context: OfslHandle'] : [];
  const tsInputs = (cAbi?.params ?? []).map((param) => `${param.name}: ${param.abiKind === 'resource'
    ? 'OfslHandle' : param.publicTypes?.ts ?? 'Uint8Array'}`);
  const tsPreparations = (cAbi?.params ?? []).map((param) => {
    if (param.marshalKind === 'string') return `    const ${param.name}Utf8 = OFSL_TEXT_ENCODER.encode(${param.name});`;
    if (param.abiKind === 'utf8_json') {
      return `    const ${param.name}Json = OFSL_TEXT_ENCODER.encode(encodeOfslCanonicalJson(${JSON.stringify(param.logicalType)}, ${param.name}, { types: OFSL_CANONICAL_JSON_TYPES, profile: 'v2' }));`;
    }
    return '';
  }).filter(Boolean).join('\n');
  const tsInputsWire = (cAbi?.params ?? []).map((param) => {
    if (param.marshalKind === 'string') return `${param.name}Utf8`;
    if (param.abiKind === 'utf8_json') return `${param.name}Json`;
    return param.name;
  }).join(', ');
  const tsStart = tsInputsWire.length > 0 ? `, ${tsInputsWire}` : '';
  const tsContextArg = cAbi?.requiresAuth ? 'context, ' : '';
  const tsCallbackScope = includeCallbackScope ? `class CallbackScope {
  constructor(readonly ownerToken: bigint, readonly generation: bigint, readonly requestToken: bigint, readonly causalToken: bigint, readonly requestBytes: Uint8Array = new Uint8Array()) {}
}
` : '';
  const tsWrapperCode = `${tsCallbackScope}class ${className} {
  private destroyed = false;
  private constructor(private readonly wasm: OfslWasmModule, private readonly operation: OfslHandle) {}
  static createInternal(wasm: OfslWasmModule, operation: OfslHandle): ${className} { return new ${className}(wasm, operation); }
  static async start(wasm: OfslWasmModule${[...tsContextInput, ...tsInputs].length ? `, ${[...tsContextInput, ...tsInputs].join(', ')}` : ''}, scope: CallbackScope | null = null): Promise<${className}> {
${tsPreparations}
    const rawOperation = await wasm.callNoHandle('${model.startSymbol}', [${tsContextArg}scope?.ownerToken ?? 0n, scope?.generation ?? 0n, scope?.requestToken ?? 0n, scope?.causalToken ?? 0n${tsStart}], { kind: 'resource' }) as OfslHandle;
    if (rawOperation === null || rawOperation === undefined || rawOperation === 0 || rawOperation === 0n) throw new OFSLError('${moduleName}', -999, 'OFSN_ERR_INTERNAL', 'async operation start returned no handle');
    return new ${className}(wasm, rawOperation);
  }
  private assertLive(): void { if (this.destroyed) throw new OFSLError('${moduleName}', -4, 'OFSN_ERR_NOT_INITIALIZED', 'operation is already destroyed'); }
  async requestTake(): Promise<CallbackScope> {
    this.assertLive();
    const result = await this.wasm.callDeferredRequestTake('${model.requestTakeSymbol}', this.operation);
    return new CallbackScope(result.scope.ownerToken, result.scope.generation, result.scope.requestToken, result.scope.causalToken, result.requestBytes);
  }
  async complete(scope: CallbackScope, output: Uint8Array, status = 0): Promise<void> {
    this.assertLive();
    await this.wasm.callNoHandle('${model.completeSymbol}', [this.operation, scope.ownerToken, scope.generation, scope.requestToken, scope.causalToken, output, status], 'void');
  }
  async poll(): Promise<number> {
    this.assertLive();
    const result = await this.wasm.callNoHandle('${model.pollSymbol}', [this.operation], { outputs: [{ name: 'state', kind: 'int32' }] }) as Record<string, number>;
    return Number(result.state);
  }
  async take(): Promise<Uint8Array> { this.assertLive(); return this.wasm.callBytesVector('${model.takeSymbol}', this.operation, []); }
  async cancel(): Promise<void> { this.assertLive(); await this.wasm.callNoHandle('${model.cancelSymbol}', [this.operation], 'void'); }
  async destroy(): Promise<void> { if (this.destroyed) return; await this.wasm.destroyHandle('${model.destroySymbol}', this.operation); this.destroyed = true; }
}
`;
  const cppResources = new Map((context?.isV2 ? cAbi?.params ?? [] : [])
    .filter((param) => param.abiKind === 'resource')
    .map((param) => {
      const owner = context.namedTypeModels?.[param.resourceName]?.publicOwner;
      if (!owner) throw new Error(`${model.startSymbol}: resource ${param.resourceName} 缺少 canonical publicOwner`);
      return [param.name, owner];
    }));
  const cppResourceOwners = [...new Set(cppResources.values())];
  const cppForwardDeclarations = cppResourceOwners.filter((owner) => owner === model.publicOwner)
    .map((owner) => `class ${owner.split('.').at(-1)};\n`).join('');
  const modLit = JSON.stringify(moduleName);
  const startRet = `::openfsn::Result<${className}>`;
  const cppResourceGuard = cppResources.size === 0 ? '' : `  const void* ofsl_tag_ = ${cppResources.keys().next().value}.bindingOwnerTag();
  if (ofsl_tag_ == nullptr) return ${startRet}::failure(${modLit}, OFSN_ERR_NOT_INITIALIZED);
${[...cppResources.keys()].map((name) => `  if (!${name}.bindingIsLiveFor(ofsl_tag_)) return ${startRet}::failure(${modLit}, OFSN_ERR_NOT_INITIALIZED);`).join('\n')}
`;
  const cppParamList = [
    ...(cAbi?.requiresAuth ? ['const ::openfsn::OfslContext& context'] : []),
    ...(cAbi?.params ?? []).map((param) => `${cppResources.has(param.name)
      ? `const ::openfsn::${cppResources.get(param.name).split('.').join('::')}&`
      : cppTypeForParam(param)} ${param.name}`),
  ];
  const cppInput = cppParamList.join(', ');
  const cppForwardArgs = [
    ...(cAbi?.requiresAuth ? ['context'] : []),
    ...(cAbi?.params ?? []).map((param) => param.name),
  ];
  const cppInputMarshal = (cAbi?.params ?? []).map((param) => {
    if (param.marshalKind === 'string') {
      return `  char* ofsl_${param.cName}_buf_ = nullptr;
  uint64_t ofsl_${param.cName}_len_ = 0U;
  if (const ofsn_status_t ofsl_cs_ = ::openfsn::detail::copyInString(${param.name}, &ofsl_${param.cName}_buf_, &ofsl_${param.cName}_len_); ofsl_cs_ != OFSN_OK) return ${startRet}::failure(${modLit}, ofsl_cs_);
  ::openfsn::detail::OfsnAllocGuard ofsl_${param.cName}_guard_(ofsl_${param.cName}_buf_);`;
    }
    if (param.marshalKind === 'buffer' || param.abiKind === 'utf8_json') {
      return `  uint8_t* ofsl_${param.cName}_buf_ = nullptr;
  uint64_t ofsl_${param.cName}_len_ = 0U;
  if (const ofsn_status_t ofsl_cs_ = ::openfsn::detail::copyInBytes(${param.name}, &ofsl_${param.cName}_buf_, &ofsl_${param.cName}_len_); ofsl_cs_ != OFSN_OK) return ${startRet}::failure(${modLit}, ofsl_cs_);
  ::openfsn::detail::OfsnAllocGuard ofsl_${param.cName}_guard_(ofsl_${param.cName}_buf_);`;
    }
    return '';
  }).filter(Boolean).join('\n');
  const cppInputNames = (cAbi?.params ?? []).map((param) => {
    if (param.marshalKind === 'string' || param.marshalKind === 'buffer' || param.abiKind === 'utf8_json') {
      return `ofsl_${param.cName}_buf_, ofsl_${param.cName}_len_`;
    }
    if (cppResources.has(param.name)) return `${param.name}.bindingNativeHandle()`;
    if (param.enumModel) return `static_cast<int32_t>(${param.name})`;
    if (param.scalarDescriptor?.name === 'bool') return `static_cast<int32_t>(${param.name} ? 1 : 0)`;
    return param.name;
  }).join(', ');
  const cppStartArgs = cppInputNames.length > 0 ? `, ${cppInputNames}` : '';
  const cppForwardPrefix = cppForwardArgs.length > 0 ? `${cppForwardArgs.join(', ')}, ` : '';
  const cppHeaderCode = `${cppForwardDeclarations}class ${className} final {
public:
  static ${startRet} start(${cppInput}) noexcept;
  static ${startRet} start(${cppInput}${cppInput ? ', ' : ''}const ::openfsn::CallbackScope& scope) noexcept;
  ::openfsn::Result<::openfsn::CallbackScope> requestTake() const noexcept;
  ::openfsn::Status complete(const ::openfsn::CallbackScope& scope, ::openfsn::ByteSpan output, ofsn_status_t status = OFSN_OK) const noexcept;
  ::openfsn::Result<${model.stateType}> poll() const noexcept;
  ::openfsn::Result<::openfsn::Bytes> take() const noexcept;
  ::openfsn::Status cancel() const noexcept;
  void destroy() noexcept;
  ~${className}() noexcept { destroy(); }
  ${className}(const ${className}&) = delete;
  ${className}& operator=(const ${className}&) = delete;
  ${className}(${className}&& other) noexcept : operation_(::openfsn::detail::xchg(other.operation_, nullptr)) {}
  ${className}& operator=(${className}&& other) noexcept { if (this != &other) { destroy(); operation_ = ::openfsn::detail::xchg(other.operation_, nullptr); } return *this; }
private:
  static ${startRet} startWithTokens(${cppInput}${cppInput ? ', ' : ''}uint64_t owner_token, uint64_t generation, uint64_t request_token, uint64_t causal_token) noexcept;
  explicit ${className}(${model.handleType}* operation) noexcept : operation_(operation) {}
  ${model.handleType}* operation_ = nullptr;
};
`;
  const cppSourceCode = `inline ${startRet} ${className}::startWithTokens(${cppInput}${cppInput ? ', ' : ''}uint64_t owner_token, uint64_t generation, uint64_t request_token, uint64_t causal_token) noexcept {
${cppResourceGuard}${cppInputMarshal}${cppInputMarshal ? '\n' : ''}  ${model.handleType}* ofsl_op_ = nullptr;
  const ofsn_status_t ofsl_status_ = ${model.startSymbol}(${cAbi?.requiresAuth ? 'context.nativeHandle(), ' : ''}owner_token, generation, request_token, causal_token${cppStartArgs}, &ofsl_op_);
  if (ofsl_status_ != OFSN_OK) return ${startRet}::failure(${modLit}, ofsl_status_);
  if (ofsl_op_ == nullptr) return ${startRet}::failure(${modLit}, OFSN_ERR_INTERNAL);
  return ${startRet}::success(${className}(ofsl_op_));
}
inline ${startRet} ${className}::start(${cppInput}) noexcept {
  return startWithTokens(${cppForwardPrefix}0U, 0U, 0U, 0U);
}
inline ${startRet} ${className}::start(${cppInput}${cppInput ? ', ' : ''}const ::openfsn::CallbackScope& scope) noexcept {
  return startWithTokens(${cppForwardPrefix}::openfsn::detail::CallbackScopeAccess::ownerToken(scope),
      ::openfsn::detail::CallbackScopeAccess::generation(scope),
      ::openfsn::detail::CallbackScopeAccess::requestToken(scope),
      ::openfsn::detail::CallbackScopeAccess::causalToken(scope));
}
inline ::openfsn::Result<::openfsn::CallbackScope> ${className}::requestTake() const noexcept {
  using R_ = ::openfsn::Result<::openfsn::CallbackScope>;
  uint64_t ofsl_owner_ = 0U, ofsl_gen_ = 0U, ofsl_req_ = 0U, ofsl_causal_ = 0U;
  uint64_t ofsl_len_ = 0U, ofsl_cap_ = 0U;
  ofsn_status_t ofsl_status_ = ${model.requestTakeSymbol}(operation_, nullptr, 0U, &ofsl_len_, &ofsl_owner_, &ofsl_gen_, &ofsl_req_, &ofsl_causal_);
  if (ofsl_status_ != OFSN_OK && ofsl_status_ != OFSN_ERR_BUFFER_TOO_SMALL) return R_::failure(${modLit}, ofsl_status_);
  ::openfsn::detail::OfsnAllocGuard ofsl_buf_;
  ofsl_status_ = ::openfsn::detail::runTwoPhase(ofsl_len_, ofsl_cap_, ofsl_buf_, [&](uint8_t* b_, uint64_t c_, uint64_t* l_) noexcept {
    return ${model.requestTakeSymbol}(operation_, b_, c_, l_, &ofsl_owner_, &ofsl_gen_, &ofsl_req_, &ofsl_causal_);
  });
  if (ofsl_status_ != OFSN_OK) return R_::failure(${modLit}, ofsl_status_);
  return R_::success(::openfsn::detail::CallbackScopeAccess::create(
      ofsl_owner_, ofsl_gen_, ofsl_req_, ofsl_causal_, ::openfsn::detail::adoptGuard(ofsl_buf_, ofsl_len_, ofsl_cap_)));
}
inline ::openfsn::Status ${className}::complete(const ::openfsn::CallbackScope& scope, ::openfsn::ByteSpan output, ofsn_status_t status) const noexcept {
  uint8_t* ofsl_buf_ = nullptr;
  uint64_t ofsl_len_ = 0U;
  if (const ofsn_status_t ofsl_cs_ = ::openfsn::detail::copyInBytes(output, &ofsl_buf_, &ofsl_len_); ofsl_cs_ != OFSN_OK) {
    return ::openfsn::Status::failure(${modLit}, ofsl_cs_);
  }
  ::openfsn::detail::OfsnAllocGuard ofsl_guard_(ofsl_buf_);
  const ofsn_status_t ofsl_res_ = ${model.completeSymbol}(operation_,
      ::openfsn::detail::CallbackScopeAccess::ownerToken(scope),
      ::openfsn::detail::CallbackScopeAccess::generation(scope),
      ::openfsn::detail::CallbackScopeAccess::requestToken(scope),
      ::openfsn::detail::CallbackScopeAccess::causalToken(scope),
      ofsl_buf_, ofsl_len_, status);
  return ofsl_res_ == OFSN_OK ? ::openfsn::Status::success() : ::openfsn::Status::failure(${modLit}, ofsl_res_);
}
inline ::openfsn::Result<${model.stateType}> ${className}::poll() const noexcept {
  ${model.stateType} ofsl_state_{};
  const ofsn_status_t ofsl_status_ = ${model.pollSymbol}(operation_, &ofsl_state_);
  if (ofsl_status_ != OFSN_OK) return ::openfsn::Result<${model.stateType}>::failure(${modLit}, ofsl_status_);
  return ::openfsn::Result<${model.stateType}>::success(ofsl_state_);
}
inline ::openfsn::Result<::openfsn::Bytes> ${className}::take() const noexcept {
  return ::openfsn::detail::callOperationTakeBuffer(${modLit}, &${model.takeSymbol}, operation_);
}
inline ::openfsn::Status ${className}::cancel() const noexcept {
  const ofsn_status_t ofsl_status_ = ${model.cancelSymbol}(operation_);
  return ofsl_status_ == OFSN_OK ? ::openfsn::Status::success() : ::openfsn::Status::failure(${modLit}, ofsl_status_);
}
inline void ${className}::destroy() noexcept {
  if (operation_ == nullptr) return;
  if (${model.destroySymbol}(operation_) == OFSN_OK) operation_ = nullptr;
}
`;
  return { ...model, className, moduleName, tsWrapperCode, cppHeaderCode, cppSourceCode, cppResourceOwners };
}

function cppTypeForParam(param) {
  if (param.marshalKind === 'string') return '::openfsn::StringView';
  if (param.marshalKind === 'buffer' || param.abiKind === 'utf8_json') return '::openfsn::ByteSpan';
  return param.publicTypes?.cpp_sdk ?? 'int64_t';
}

function toPascalCase(value) {
  return String(value ?? '').replace(/(^|_)([a-z0-9])/g, (_match, _prefix, char) => char.toUpperCase());
}
