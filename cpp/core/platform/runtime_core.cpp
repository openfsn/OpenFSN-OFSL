// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "runtime_core.h"

#include <algorithm>
#include <array>
#include <cstring>
#include <limits>
#include <new>
#include <string_view>
#include <utility>

namespace ofsl::platform {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;

constexpr std::array<std::string_view, 2> kExecutionKinds = {"NATIVE", "WASM"};
constexpr std::array<std::string_view, 7> kArchitectures = {
    "X86", "X64", "ARM", "ARM64", "WASM32", "WASM64", "UNKNOWN"};
constexpr std::array<std::string_view, 2> kByteOrders = {"LITTLE", "BIG"};

inline constexpr CanonicalJsonFieldDescriptor kRuntimeInfoFields[] = {
    {"executionKind", &common::kOptionalStringDescriptor},
    {"processArchitecture", &common::kOptionalStringDescriptor},
    {"pointerBits", &common::kOptionalUInt32Descriptor},
    {"byteOrder", &common::kOptionalStringDescriptor},
    {"runtimeName", &common::kOptionalStringDescriptor},
    {"runtimeVersion", &common::kOptionalStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kRuntimeInfoDescriptor{
    CanonicalJsonTypeKind::structure,
    "RuntimeInfo",
    nullptr,
    nullptr,
    nullptr,
    kRuntimeInfoFields,
    std::size(kRuntimeInfoFields)};
inline constexpr CanonicalJsonFieldDescriptor kRuntimeInfoResultFields[] = {
    {"meta", &common::kMetaDescriptor},
    {"data", &kRuntimeInfoDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kRuntimeInfoResultDescriptor{
    CanonicalJsonTypeKind::structure,
    "RuntimeInfoResult",
    nullptr,
    nullptr,
    nullptr,
    kRuntimeInfoResultFields,
    std::size(kRuntimeInfoResultFields)};

bool inSet(const std::string_view value, const auto& values) {
  return std::find(values.begin(), values.end(), value) != values.end();
}

CanonicalJsonValue optionalString(const std::optional<std::string>& value) {
  if (!value.has_value()) return {};
  return CanonicalJsonValue::string(*value);
}

CanonicalJsonValue optionalUInt32(const std::optional<std::uint32_t>& value) {
  if (!value.has_value()) return {};
  return CanonicalJsonValue::unsignedInteger(*value);
}

CanonicalJsonValue toCanonical(const pal::RuntimeInfo& info) {
  return CanonicalJsonValue::object({
      {"byteOrder", optionalString(info.byteOrder)},
      {"executionKind", optionalString(info.executionKind)},
      {"pointerBits", optionalUInt32(info.pointerBits)},
      {"processArchitecture", optionalString(info.processArchitecture)},
      {"runtimeName", optionalString(info.runtimeName)},
      {"runtimeVersion", optionalString(info.runtimeVersion)},
  });
}

bool appendUnavailableIssues(
    const pal::RuntimeInfo& info,
    std::vector<FieldIssue>& issues) {
  bool complete = true;
  const auto append = [&](const bool available, const std::string_view field) {
    if (available) return;
    complete = false;
    issues.push_back(common::unsupportedIssue(field, "运行时信息不可用"));
  };
  append(info.executionKind.has_value(), "executionKind");
  append(info.processArchitecture.has_value(), "processArchitecture");
  append(info.pointerBits.has_value(), "pointerBits");
  append(info.byteOrder.has_value(), "byteOrder");
  append(info.runtimeName.has_value(), "runtimeName");
  append(info.runtimeVersion.has_value(), "runtimeVersion");
  return complete;
}

}  // namespace

RuntimeInfoError::RuntimeInfoError(ofsn_status_t status, const char* message)
    : std::runtime_error(message), status_(status) {}

ofsn_status_t RuntimeInfoError::status() const noexcept {
  return status_;
}

RuntimeQueryOptions RuntimeCore::normalizeQuery(
    std::optional<RuntimeQueryOptions> query) const {
  return common::normalizeQuery(std::move(query));
}

RuntimeQueryOptions RuntimeCore::normalizeQueryJson(const ByteStorage& query) const {
  return common::decodeQuery(query);
}

pal::RuntimeInfo RuntimeCore::normalize(pal::RuntimeInfo info) const {
  if (info.executionKind.has_value()) {
    common::validateText(*info.executionKind, "executionKind");
    if (!inSet(*info.executionKind, kExecutionKinds)) {
      throw std::invalid_argument("executionKind 不是受控值");
    }
  }
  if (info.processArchitecture.has_value()) {
    common::validateText(*info.processArchitecture, "processArchitecture");
    if (!inSet(*info.processArchitecture, kArchitectures)) {
      throw std::invalid_argument("processArchitecture 不是受控值");
    }
  }
  if (info.pointerBits.has_value()
      && *info.pointerBits != 32U && *info.pointerBits != 64U) {
    throw std::invalid_argument("pointerBits 不是受控值");
  }
  if (info.processArchitecture.has_value() && info.pointerBits.has_value()) {
    const auto& architecture = *info.processArchitecture;
    const auto bits = *info.pointerBits;
    const bool is32BitArchitecture = architecture == "X86"
        || architecture == "ARM" || architecture == "WASM32";
    const bool is64BitArchitecture = architecture == "X64"
        || architecture == "ARM64" || architecture == "WASM64";
    if ((is32BitArchitecture && bits != 32U)
        || (is64BitArchitecture && bits != 64U)) {
      throw std::invalid_argument("processArchitecture 与 pointerBits 不一致");
    }
  }
  if (info.byteOrder.has_value()) {
    common::validateText(*info.byteOrder, "byteOrder");
    if (!inSet(*info.byteOrder, kByteOrders)) {
      throw std::invalid_argument("byteOrder 不是受控值");
    }
  }
  if (info.executionKind.has_value() && info.processArchitecture.has_value()) {
    const auto& executionKind = *info.executionKind;
    const auto& architecture = *info.processArchitecture;
    const bool wasmArchitecture = architecture == "WASM32" || architecture == "WASM64";
    if ((executionKind == "WASM" && !wasmArchitecture)
        || (executionKind == "NATIVE" && wasmArchitecture)) {
      throw std::invalid_argument("executionKind 与 processArchitecture 不一致");
    }
  }
  if (info.runtimeName.has_value()) common::validateText(*info.runtimeName, "runtimeName");
  if (info.runtimeVersion.has_value()) common::validateText(*info.runtimeVersion, "runtimeVersion");
  return info;
}

RuntimeInfoResult RuntimeCore::query(
    std::optional<QueryOptions> queryOptions,
    const pal::RuntimeInfoProvider& provider) const {
  static_cast<void>(normalizeQuery(std::move(queryOptions)));
  pal::RuntimeInfoObservation observation;
  const auto status = provider.collect(&observation);
  if (status != OFSN_OK) throw RuntimeInfoError(status, "Runtime.info PAL 观测失败");
  RuntimeInfoResult result;
  result.data = normalize(std::move(observation));
  const auto source = static_cast<Source>(provider.source());
  if (!common::validSource(source)) {
    throw RuntimeInfoError(OFSN_ERR_INTERNAL, "Runtime.info source 非法");
  }
  result.meta.source = source;
  result.meta.visibility = Visibility::PUBLIC;
  try {
    result.meta.observedAtUtc = common::currentObservedAtUtc();
  } catch (const PlatformClockError& error) {
    throw RuntimeInfoError(error.status(), "Runtime.info UTC 时钟观测失败");
  }
  // WHY：首版无缓存；同一次 PAL 观测必然 fresh，ageMs 固定为 0。
  result.meta.ageMs = 0;
  result.meta.coverage = appendUnavailableIssues(result.data, result.meta.issues)
      ? Coverage::COMPLETE : Coverage::PARTIAL;
  return result;
}

ByteStorage RuntimeCore::encode(const RuntimeInfoResult& result) const {
  const auto normalized = RuntimeInfoResult{result.meta, normalize(result.data)};
  common::validateMeta(normalized.meta);
  try {
    return ofsl::ofstd::encodeCanonicalJsonValue(
        CanonicalJsonValue::object({
            {"data", toCanonical(normalized.data)},
            {"meta", common::toCanonical(normalized.meta)},
        }),
        kRuntimeInfoResultDescriptor,
        common::kPlatformJsonBudget);
  } catch (const std::invalid_argument&) {
    throw RuntimeInfoError(OFSN_ERR_RESOURCE_EXHAUSTED, "Runtime.info 输出超出通用 JSON 预算");
  }
}

ofsn_status_t RuntimeCore::queryJson(
    const std::uint8_t* queryBuf,
    const std::uint64_t queryLen,
    const pal::RuntimeInfoProvider& provider,
    std::uint8_t* outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) const noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  *outLen = 0;
  if (queryBuf == nullptr && queryLen != 0) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0) return OFSN_ERR_NULL_PTR;
  if (queryLen > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  try {
    ByteStorage query;
    if (queryLen != 0) query.assign(queryBuf, queryBuf + queryLen);
    const auto options = normalizeQueryJson(query);
    const auto result = this->query(options, provider);
    const auto encoded = encode(result);
    *outLen = static_cast<std::uint64_t>(encoded.size());
    if (outCap < *outLen) return OFSN_ERR_BUFFER_TOO_SMALL;
    if (*outLen != 0) std::memcpy(outBuf, encoded.data(), encoded.size());
    return OFSN_OK;
  } catch (const RuntimeInfoError& error) {
    return error.status();
  } catch (const PlatformClockError& error) {
    return error.status();
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

}  // namespace ofsl::platform
