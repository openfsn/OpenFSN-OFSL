// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "system_core.h"

#include <cstring>
#include <limits>
#include <new>
#include <utility>

namespace ofsl::platform {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;

inline constexpr CanonicalJsonFieldDescriptor kSystemInfoFields[] = {
    {"family", &common::kOptionalStringDescriptor},
    {"name", &common::kOptionalStringDescriptor},
    {"version", &common::kOptionalStringDescriptor},
    {"buildNumber", &common::kOptionalStringDescriptor},
    {"kernelName", &common::kOptionalStringDescriptor},
    {"kernelVersion", &common::kOptionalStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kSystemInfoDescriptor{
    CanonicalJsonTypeKind::structure,
    "SystemInfo",
    nullptr,
    nullptr,
    nullptr,
    kSystemInfoFields,
    std::size(kSystemInfoFields)};
inline constexpr CanonicalJsonFieldDescriptor kSystemInfoResultFields[] = {
    {"meta", &common::kMetaDescriptor},
    {"data", &kSystemInfoDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kSystemInfoResultDescriptor{
    CanonicalJsonTypeKind::structure,
    "SystemInfoResult",
    nullptr,
    nullptr,
    nullptr,
    kSystemInfoResultFields,
    std::size(kSystemInfoResultFields)};

void normalizeField(std::optional<std::string>& value, const std::string_view field) {
  if (value.has_value()) common::validateText(*value, field);
}

CanonicalJsonValue optionalString(const std::optional<std::string>& value) {
  if (!value.has_value()) return {};
  return CanonicalJsonValue::string(*value);
}

CanonicalJsonValue toCanonical(const SystemInfo& info) {
  return CanonicalJsonValue::object({
      {"buildNumber", optionalString(info.buildNumber)},
      {"family", optionalString(info.family)},
      {"kernelName", optionalString(info.kernelName)},
      {"kernelVersion", optionalString(info.kernelVersion)},
      {"name", optionalString(info.name)},
      {"version", optionalString(info.version)},
  });
}

bool appendUnavailableIssues(const SystemInfo& info, std::vector<FieldIssue>& issues) {
  bool complete = true;
  const auto append = [&](const bool available, const std::string_view field) {
    if (available) return;
    complete = false;
    issues.push_back(common::unsupportedIssue(field, "系统信息不可用"));
  };
  append(info.family.has_value(), "family");
  append(info.name.has_value(), "name");
  append(info.version.has_value(), "version");
  append(info.buildNumber.has_value(), "buildNumber");
  append(info.kernelName.has_value(), "kernelName");
  append(info.kernelVersion.has_value(), "kernelVersion");
  return complete;
}

bool hasAnyField(const SystemInfo& info) {
  return info.family.has_value() || info.name.has_value() || info.version.has_value()
      || info.buildNumber.has_value() || info.kernelName.has_value()
      || info.kernelVersion.has_value();
}

}  // namespace

SystemInfoError::SystemInfoError(ofsn_status_t status, const char* message)
    : std::runtime_error(message), status_(status) {}

ofsn_status_t SystemInfoError::status() const noexcept {
  return status_;
}

QueryOptions SystemCore::normalizeQuery(std::optional<QueryOptions> query) const {
  return common::normalizeQuery(std::move(query));
}

QueryOptions SystemCore::normalizeQueryJson(const ByteStorage& query) const {
  return common::decodeQuery(query);
}

SystemInfo SystemCore::normalize(SystemInfo info) const {
  normalizeField(info.family, "family");
  normalizeField(info.name, "name");
  normalizeField(info.version, "version");
  normalizeField(info.buildNumber, "buildNumber");
  normalizeField(info.kernelName, "kernelName");
  normalizeField(info.kernelVersion, "kernelVersion");
  return info;
}

SystemInfoResult SystemCore::query(
    std::optional<QueryOptions> queryOptions,
    const pal::SystemInfoProvider& provider) const {
  static_cast<void>(normalizeQuery(std::move(queryOptions)));
  pal::SystemInfoObservation observation;
  const auto status = provider.collect(&observation);
  if (status != OFSN_OK) throw SystemInfoError(status, "System.info PAL 观测失败");

  SystemInfoResult result;
  result.data = normalize(std::move(observation));
  const auto source = static_cast<Source>(provider.source());
  if (!common::validSource(source)) {
    throw SystemInfoError(OFSN_ERR_INTERNAL, "System.info source 非法");
  }
  result.meta.source = source;
  try {
    result.meta.observedAtUtc = common::currentObservedAtUtc();
  } catch (const PlatformClockError& error) {
    throw SystemInfoError(error.status(), "System.info UTC 时钟观测失败");
  }
  result.meta.ageMs = 0;
  const bool complete = appendUnavailableIssues(result.data, result.meta.issues);
  result.meta.coverage = complete ? Coverage::COMPLETE : Coverage::PARTIAL;
  result.meta.visibility = hasAnyField(result.data)
      ? Visibility::PUBLIC : Visibility::UNAVAILABLE;
  return result;
}

ByteStorage SystemCore::encode(const SystemInfoResult& result) const {
  const auto normalized = SystemInfoResult{result.meta, normalize(result.data)};
  common::validateMeta(normalized.meta);
  try {
    return ofsl::ofstd::encodeCanonicalJsonValue(
        CanonicalJsonValue::object({
            {"data", toCanonical(normalized.data)},
            {"meta", common::toCanonical(normalized.meta)},
        }),
        kSystemInfoResultDescriptor,
        common::kPlatformJsonBudget);
  } catch (const std::invalid_argument&) {
    throw SystemInfoError(OFSN_ERR_RESOURCE_EXHAUSTED, "System.info 输出超出通用 JSON 预算");
  }
}

ofsn_status_t SystemCore::queryJson(
    const std::uint8_t* queryBuf,
    const std::uint64_t queryLen,
    const pal::SystemInfoProvider& provider,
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
  } catch (const SystemInfoError& error) {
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
