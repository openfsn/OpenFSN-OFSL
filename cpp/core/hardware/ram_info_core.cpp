// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "ram_info_core.h"

#include <array>
#include <cstring>
#include <limits>
#include <new>
#include <string_view>
#include <utility>

namespace ofsl::hardware {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;

inline constexpr CanonicalJsonFieldDescriptor kRAMInfoFields[] = {
    {"installedBytes", &common::kOptionalUInt64Descriptor},
    {"usableBytes", &common::kOptionalUInt64Descriptor},
    {"availableBytes", &common::kOptionalUInt64Descriptor},
    {"swapTotalBytes", &common::kOptionalUInt64Descriptor},
    {"swapFreeBytes", &common::kOptionalUInt64Descriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kRAMInfoDescriptor{
    CanonicalJsonTypeKind::structure,
    "RAMInfo",
    nullptr,
    nullptr,
    nullptr,
    kRAMInfoFields,
    std::size(kRAMInfoFields)};
inline constexpr CanonicalJsonFieldDescriptor kRAMInfoResultFields[] = {
    {"meta", &common::kMetaDescriptor},
    {"data", &kRAMInfoDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kRAMInfoResultDescriptor{
    CanonicalJsonTypeKind::structure,
    "RAMInfoResult",
    nullptr,
    nullptr,
    nullptr,
    kRAMInfoResultFields,
    std::size(kRAMInfoResultFields)};

bool hasIssueForField(const std::vector<FieldIssue>& issues, const std::string_view field) {
  for (const auto& issue : issues) {
    if (issue.field == field) return true;
  }
  return false;
}

FieldIssue invalidSourceIssue(const std::string_view field, const std::string_view message) {
  return FieldIssue{
      std::string(field),
      OFSN_ERR_INTERNAL,
      IssueReason::INVALID_SOURCE,
      IssueSeverity::ERROR,
      std::string(message),
  };
}

CanonicalJsonValue optionalUInt64(const std::optional<std::uint64_t>& value) {
  if (!value.has_value()) return {};
  return CanonicalJsonValue::unsignedInteger(*value);
}

CanonicalJsonValue toCanonical(const RAMInfo& info) {
  return CanonicalJsonValue::object({
      {"availableBytes", optionalUInt64(info.availableBytes)},
      {"installedBytes", optionalUInt64(info.installedBytes)},
      {"swapFreeBytes", optionalUInt64(info.swapFreeBytes)},
      {"swapTotalBytes", optionalUInt64(info.swapTotalBytes)},
      {"usableBytes", optionalUInt64(info.usableBytes)},
  });
}

void appendRelationshipIssues(RAMInfo& info, std::vector<FieldIssue>& issues) {
  const auto installed = info.installedBytes;
  const auto usable = info.usableBytes;
  const auto available = info.availableBytes;
  const auto swapTotal = info.swapTotalBytes;
  const auto swapFree = info.swapFreeBytes;

  if (installed.has_value() && usable.has_value() && *usable > *installed) {
    info.usableBytes.reset();
    issues.push_back(invalidSourceIssue("usableBytes", "usableBytes 大于 installedBytes"));
  }
  if (usable.has_value() && available.has_value() && *available > *usable) {
    info.availableBytes.reset();
    issues.push_back(invalidSourceIssue("availableBytes", "availableBytes 大于 usableBytes"));
  }
  if (swapTotal.has_value() && swapFree.has_value() && *swapFree > *swapTotal) {
    info.swapFreeBytes.reset();
    issues.push_back(invalidSourceIssue("swapFreeBytes", "swapFreeBytes 大于 swapTotalBytes"));
  }
}

void appendUnavailableIssues(const RAMInfo& info, std::vector<FieldIssue>& issues) {
  const auto append = [&](const bool available, const std::string_view field) {
    if (available || hasIssueForField(issues, field)) return;
    issues.push_back(common::unsupportedIssue(field, "RAM 信息不可用"));
  };
  append(info.installedBytes.has_value(), "installedBytes");
  append(info.usableBytes.has_value(), "usableBytes");
  append(info.availableBytes.has_value(), "availableBytes");
  append(info.swapTotalBytes.has_value(), "swapTotalBytes");
  append(info.swapFreeBytes.has_value(), "swapFreeBytes");
}

void appendSourceIssues(
    const pal::RAMInfoObservation& observation,
    RAMInfo& info,
    std::vector<FieldIssue>& issues) {
  constexpr std::array<std::string_view, 5> kFields = {
      "installedBytes", "usableBytes", "availableBytes", "swapTotalBytes", "swapFreeBytes"};
  std::array<std::optional<std::uint64_t>*, 5> values = {
      &info.installedBytes, &info.usableBytes, &info.availableBytes,
      &info.swapTotalBytes, &info.swapFreeBytes};
  for (std::size_t index = 0; index < kFields.size(); ++index) {
    if (!observation.invalidSource[index]) continue;
    values[index]->reset();
    issues.push_back(invalidSourceIssue(kFields[index], "RAM 来源数值溢出"));
  }
}

bool hasAnyField(const RAMInfo& info) {
  return info.installedBytes.has_value() || info.usableBytes.has_value()
      || info.availableBytes.has_value() || info.swapTotalBytes.has_value()
      || info.swapFreeBytes.has_value();
}

}  // namespace

RAMInfoError::RAMInfoError(ofsn_status_t status, const char* message)
    : std::runtime_error(message), status_(status) {}

ofsn_status_t RAMInfoError::status() const noexcept {
  return status_;
}

QueryOptions RAMCore::normalizeQuery(std::optional<QueryOptions> query) const {
  return common::normalizeQuery(std::move(query));
}

QueryOptions RAMCore::normalizeQueryJson(const ByteStorage& query) const {
  return common::decodeQuery(query);
}

RAMInfo RAMCore::normalize(RAMInfo info) const {
  return info;
}

RAMInfoResult RAMCore::query(
    std::optional<QueryOptions> queryOptions,
    const pal::RAMInfoProvider& provider) const {
  static_cast<void>(normalizeQuery(std::move(queryOptions)));
  pal::RAMInfoObservation observation;
  const auto status = provider.collect(&observation);
  if (status != OFSN_OK) throw RAMInfoError(status, "RAM.info PAL 观测失败");

  RAMInfoResult result;
  result.data = observation.data;
  const auto source = static_cast<Source>(provider.source());
  if (!common::validSource(source)) {
    throw RAMInfoError(OFSN_ERR_INTERNAL, "RAM.info source 非法");
  }
  result.meta.source = source;
  try {
    result.meta.observedAtUtc = common::currentObservedAtUtc();
  } catch (const PlatformClockError& error) {
    throw RAMInfoError(error.status(), "RAM.info UTC 时钟观测失败");
  }
  result.meta.ageMs = 0;
  appendSourceIssues(observation, result.data, result.meta.issues);
  appendRelationshipIssues(result.data, result.meta.issues);
  appendUnavailableIssues(result.data, result.meta.issues);
  result.meta.coverage = result.meta.issues.empty()
      ? Coverage::COMPLETE : Coverage::PARTIAL;
  result.meta.visibility = hasAnyField(result.data)
      ? Visibility::PUBLIC : Visibility::UNAVAILABLE;
  return result;
}

ByteStorage RAMCore::encode(const RAMInfoResult& result) const {
  const auto normalized = RAMInfoResult{result.meta, normalize(result.data)};
  common::validateMeta(normalized.meta);
  try {
    return ofsl::ofstd::encodeCanonicalJsonValue(
        CanonicalJsonValue::object({
            {"data", toCanonical(normalized.data)},
            {"meta", common::toCanonical(normalized.meta)},
        }),
        kRAMInfoResultDescriptor,
        common::kPlatformJsonBudget);
  } catch (const std::invalid_argument&) {
    throw RAMInfoError(OFSN_ERR_RESOURCE_EXHAUSTED, "RAM.info 输出超出通用 JSON 预算");
  }
}

ofsn_status_t RAMCore::queryJson(
    const std::uint8_t* queryBuf,
    const std::uint64_t queryLen,
    const pal::RAMInfoProvider& provider,
    std::uint8_t* const outBuf,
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
  } catch (const RAMInfoError& error) {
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

}  // namespace ofsl::hardware
