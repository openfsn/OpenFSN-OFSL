// @aiep ofsl-cross-module-plan-0006-canonical-context-c-abi-cutover#feature/production-v2-migration
#include "language_core.h"

#include "../../c_api/ofsn_language.h"
#include "../../runtime/ofsn_deferred_completion.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>

namespace ofsl::language {
namespace {

using Bytes = ofsl::ofstd::ValueStorage<std::uint8_t>;
using JsonValue = ofsl::ofstd::CanonicalJsonValue;
using ofsl::runtime::DeferredCoreCarrierKind;
using ofsl::runtime::DeferredCoreInvocation;
using ofsl::runtime::DeferredCorePhase;
using LanguageHandleTable =
    ofsl::runtime::l0::GenerationalHandleTable<std::shared_ptr<LanguageCore>, 16U>;

struct LanguageOwner final {
  std::mutex mutex;
  LanguageHandleTable table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::LightweightDefault),
      LanguageHandleTable::maxPlatformPointerGeneration()};
};

LanguageOwner& languageOwner() noexcept {
  static LanguageOwner owner;
  return owner;
}

ofsn_language_t* encodeLanguageToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_language_t*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeLanguageToken(const ofsn_language_t* handle) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
}

constexpr std::uint64_t kMaxJsonBytes = 16'777'216;
constexpr std::uint64_t kMaxStringBytes = 1'048'576;
constexpr std::uint32_t kMaxJsonDepth = 256;
constexpr std::uint64_t kMaxJsonNodes = 1'000'000;

std::shared_ptr<LanguageCore> acquireCore(ofsn_language_t* handle) {
  if (handle == nullptr) return {};
  auto& owner = languageOwner();
  std::lock_guard lock(owner.mutex);
  auto* slot = owner.table.borrow(decodeLanguageToken(handle));
  if (slot == nullptr) return {};
  return *slot;
}

bool decodeJson(const Bytes& input, JsonValue& output, ofsn_status_t& status) {
  if (input.size() > kMaxJsonBytes) {
    status = OFSN_LANGUAGE_ERR_LIMIT_EXCEEDED;
    return false;
  }
  ofsl::ofstd::ByteStorage ownedBytes;
  ownedBytes.assign(input.begin(), input.end());
  output = ofsl::ofstd::decodeCanonicalJsonValue(
      ownedBytes,
      ofsl::ofstd::kCanonicalJsonValueDescriptor,
      ofsl::ofstd::JsonBudget{kMaxJsonBytes, kMaxStringBytes, kMaxJsonDepth, kMaxJsonNodes});
  return true;
}

bool decodeResource(const ofsl::runtime::DeferredCoreRawCarrier& carrier,
                    ofsn_language_t*& handle, ofsn_status_t& status) {
  if (carrier.kind != DeferredCoreCarrierKind::resource || carrier.value.size() != sizeof(ofsn_language_t*)) {
    status = OFSN_LANGUAGE_ERR_INVALID_DATA;
    return false;
  }
  handle = nullptr;
  std::memcpy(&handle, carrier.value.data(), sizeof(handle));
  if (handle == nullptr) {
    status = OFSN_LANGUAGE_ERR_INVALID_DATA;
    return false;
  }
  return true;
}

bool decodeBytesCarrier(const ofsl::runtime::DeferredCoreRawCarrier& carrier,
                        const Bytes*& bytes, ofsn_status_t& status) {
  if (carrier.kind != DeferredCoreCarrierKind::bytes) {
    status = OFSN_LANGUAGE_ERR_INVALID_DATA;
    return false;
  }
  bytes = &carrier.value;
  return true;
}

ofsn_status_t statusFromLanguageError(ErrorCode error) noexcept {
  switch (error) {
    case ErrorCode::key_not_found:
      return OFSN_LANGUAGE_ERR_KEY_NOT_FOUND;
    case ErrorCode::limit_exceeded:
      return OFSN_LANGUAGE_ERR_LIMIT_EXCEEDED;
    case ErrorCode::invalid_data:
      return OFSN_LANGUAGE_ERR_INVALID_DATA;
    case ErrorCode::invalid_options:
      return OFSN_LANGUAGE_ERR_INVALID_OPTIONS;
    case ErrorCode::callback_protocol_error:
      return OFSN_LANGUAGE_ERR_CALLBACK_PROTOCOL_ERROR;
  }
  return OFSN_ERR_INTERNAL;
}

ofsn_status_t languageExceptionStatus(ofsn_status_t status) noexcept {
  return status == OFSN_ERR_INVALID_ARG ? OFSN_LANGUAGE_ERR_INVALID_DATA : status;
}

ofsn_status_t configureCore(
    const std::shared_ptr<LanguageCore>& core,
    const std::uint8_t* config,
    std::uint64_t length) noexcept {
  if (config == nullptr && length != 0) return OFSN_ERR_NULL_PTR;
  if (length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max()) ||
      length > static_cast<std::uint64_t>(std::numeric_limits<std::ptrdiff_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  ofsn_status_t operationStatus = OFSN_OK;
  const auto exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    Bytes input;
    if (length != 0) input.assign(config, config + static_cast<std::size_t>(length));
    JsonValue configValue;
    if (!decodeJson(input, configValue, operationStatus)) return;
    ErrorCode error = ErrorCode::invalid_data;
    if (!core->configure(configValue, error)) operationStatus = statusFromLanguageError(error);
  });
  return exceptionStatus == OFSN_OK ? operationStatus : languageExceptionStatus(exceptionStatus);
}

ofsn_status_t translate(DeferredCoreInvocation& invocation) noexcept {
  if (invocation.phase == DeferredCorePhase::complete) {
    // WHY：完成阶段必须由 Core 判定 continuation 状态，C ABI 层只负责封口与状态投影。
    if (!invocation.retainedOwner) {
      return statusFromLanguageError(ErrorCode::callback_protocol_error);
    }
    ofsn_status_t operationStatus = OFSN_OK;
    const auto exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
      const auto core = std::static_pointer_cast<LanguageCore>(invocation.retainedOwner);
      if (core == nullptr) {
        operationStatus = statusFromLanguageError(ErrorCode::callback_protocol_error);
        return;
      }
      ErrorCode error = ErrorCode::invalid_data;
      if (!core->complete(invocation.response, invocation.continuation, error)) {
        operationStatus = statusFromLanguageError(error);
      }
    });
    return exceptionStatus == OFSN_OK ? operationStatus : languageExceptionStatus(exceptionStatus);
  }
  if (invocation.phase != DeferredCorePhase::synchronous && invocation.phase != DeferredCorePhase::start) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (invocation.inputs.size() != 3) return OFSN_ERR_INVALID_ARG;

  ofsn_status_t operationStatus = OFSN_OK;
  const auto exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsn_language_t* handle = nullptr;
    if (!decodeResource(invocation.inputs[0], handle, operationStatus)) return;
    auto core = acquireCore(handle);
    if (core == nullptr) {
      operationStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }

    const Bytes* valueBytes = nullptr;
    const Bytes* optionsBytes = nullptr;
    if (!decodeBytesCarrier(invocation.inputs[1], valueBytes, operationStatus) ||
        !decodeBytesCarrier(invocation.inputs[2], optionsBytes, operationStatus)) return;
    JsonValue value;
    if (!decodeJson(*valueBytes, value, operationStatus)) return;
    JsonValue options;
    const JsonValue* optionsPointer = nullptr;
    if (!optionsBytes->empty()) {
      if (!decodeJson(*optionsBytes, options, operationStatus)) return;
      if (options.kind != JsonValue::Kind::null_value) optionsPointer = &options;
    }

    JsonValue translated;
    ErrorCode error = ErrorCode::invalid_data;
    if (!core->trans(value, optionsPointer, translated, error)) {
      operationStatus = statusFromLanguageError(error);
      return;
    }
    const auto encoded = ofsl::ofstd::encodeCanonicalJsonValue(
        translated,
        ofsl::ofstd::kCanonicalJsonValueDescriptor,
        ofsl::ofstd::JsonBudget{kMaxJsonBytes, kMaxStringBytes, kMaxJsonDepth, kMaxJsonNodes});
    Bytes candidate(encoded.begin(), encoded.end());

    if (invocation.phase == DeferredCorePhase::start) invocation.retainedOwner = core;
    invocation.result.swap(candidate);
    invocation.resultPresent = true;
    invocation.pending = false;
  });
  return exceptionStatus == OFSN_OK ? operationStatus : languageExceptionStatus(exceptionStatus);
}

} // namespace

ofsn_status_t create(ofsn_language_t** outHandle) noexcept {
  if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
  *outHandle = nullptr;
  return ofsl::runtime::invokeWithExceptionStatus([&] {
    auto core = std::make_shared<LanguageCore>();
    auto& owner = languageOwner();
    std::lock_guard lock(owner.mutex);
    const std::uint64_t token = owner.table.allocate(std::move(core));
    if (token == 0) throw std::bad_alloc();
    *outHandle = encodeLanguageToken(token);
  });
}

ofsn_status_t configure(ofsn_language_t* handle, const std::uint8_t* config,
                        std::uint64_t length) noexcept {
  if (handle == nullptr) return OFSN_ERR_NULL_PTR;
  ofsn_status_t operationStatus = OFSN_OK;
  const auto exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto core = acquireCore(handle);
    if (core == nullptr) {
      operationStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    operationStatus = configureCore(core, config, length);
  });
  return exceptionStatus == OFSN_OK ? operationStatus : languageExceptionStatus(exceptionStatus);
}

ofsn_status_t trans(DeferredCoreInvocation* invocation) noexcept {
  if (invocation == nullptr) return OFSN_ERR_NULL_PTR;
  return translate(*invocation);
}

ofsn_status_t destroy(ofsn_language_t* handle) noexcept {
  if (handle == nullptr) return OFSN_ERR_NULL_PTR;
  ofsn_status_t operationStatus = OFSN_OK;
  const auto exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    auto& owner = languageOwner();
    std::lock_guard lock(owner.mutex);
    if (!owner.table.release(decodeLanguageToken(handle))) {
      operationStatus = OFSN_ERR_NOT_INITIALIZED;
    }
  });
  return exceptionStatus == OFSN_OK ? operationStatus : languageExceptionStatus(exceptionStatus);
}

} // namespace ofsl::language
