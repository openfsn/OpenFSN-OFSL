// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "cpu_list_core.h"
#include "../../pal/hardware/cpu_architecture.hpp"

#include <algorithm>
#include <cstring>
#include <limits>
#include <new>
#include <string_view>
#include <utility>

namespace ofsl::hardware {

ofsn_status_t generatedCanonicalEncodeCPUListResult(
    const CPUListResult& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
ofsn_status_t generatedCanonicalEncodeCPUListResult(
    const CPUListResult& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

namespace {

using ofsl::ofstd::ByteStorage;

inline constexpr ofsl::ofstd::JsonBudget kP005CpuJsonBudget{65'536, 8'192, 5, 4'096};

Source mapSource(const pal::CPUListSource source) {
  switch (source) {
    case pal::CPUListSource::WINDOWS: return Source::WINDOWS;
    case pal::CPUListSource::LINUX: return Source::LINUX;
    case pal::CPUListSource::MACOS: return Source::MACOS;
    case pal::CPUListSource::IOS: return Source::IOS;
    case pal::CPUListSource::ANDROID: return Source::ANDROID;
    case pal::CPUListSource::WEB: return Source::WEB;
    case pal::CPUListSource::UNKNOWN: return Source::UNKNOWN;
  }
  throw CPUListError(OFSN_ERR_INTERNAL, "CPU.list source 非法");
}

void normalizeOptionalText(
    std::optional<std::string>& value,
    const std::string_view field) {
  if (value.has_value()) common::validateText(*value, field);
}

bool normalizeCPU(CPUInfo& info) {
  normalizeOptionalText(info.manufacturer, "cpu.manufacturer");
  normalizeOptionalText(info.model, "cpu.model");
  normalizeOptionalText(info.architecture, "cpu.architecture");
  const bool invalidArchitecture = info.architecture.has_value()
      && !pal::isCanonicalCPUArchitecture(*info.architecture);
  if (invalidArchitecture) info.architecture.reset();
  if (info.instructionSets.has_value()) {
    for (auto& instructionSet : *info.instructionSets) {
      common::validateText(instructionSet, "cpu.instructionSets");
    }
  }
  return invalidArchitecture;
}

bool hasIssueForField(
    const std::vector<FieldIssue>& issues,
    const std::string_view field) {
  for (const auto& issue : issues) {
    if (issue.field == field) return true;
  }
  return false;
}

void appendUnsupportedIssue(
    std::vector<FieldIssue>& issues,
    const std::string& field) {
  if (hasIssueForField(issues, field)) return;
  issues.push_back(common::unsupportedIssue(field, "CPU 字段不可用"));
}

void appendCPUFieldIssues(
    const CPUInfo& info,
    const std::size_t itemIndex,
    const bool invalidArchitecture,
    std::vector<FieldIssue>& issues) {
  const auto itemPrefix = "items[" + std::to_string(itemIndex) + "].";
  if (invalidArchitecture) {
    issues.push_back(FieldIssue{
        itemPrefix + "architecture",
        OFSN_ERR_INTERNAL,
        IssueReason::INVALID_SOURCE,
        IssueSeverity::ERROR,
        "CPU 架构来源值非法",
    });
  }
  const auto appendOptional = [&](const auto& value, const std::string_view field) {
    if (!value.has_value()) appendUnsupportedIssue(issues, itemPrefix + std::string(field));
  };
  appendOptional(info.manufacturer, "manufacturer");
  appendOptional(info.model, "model");
  appendOptional(info.architecture, "architecture");
  appendOptional(info.physicalCores, "physicalCores");
  appendOptional(info.logicalProcessors, "logicalProcessors");
  appendOptional(info.baseFrequencyHz, "baseFrequencyHz");
  appendOptional(info.maxFrequencyHz, "maxFrequencyHz");
  if (!info.caches.has_value()) {
    appendUnsupportedIssue(issues, itemPrefix + "caches");
  } else {
    for (std::size_t cacheIndex = 0; cacheIndex < info.caches->size(); ++cacheIndex) {
      const auto cachePrefix = itemPrefix + "caches[" + std::to_string(cacheIndex) + "].";
      const auto& cache = (*info.caches)[cacheIndex];
      if (!cache.level.has_value()) appendUnsupportedIssue(issues, cachePrefix + "level");
      if (!cache.sizeBytes.has_value()) appendUnsupportedIssue(issues, cachePrefix + "sizeBytes");
      if (!cache.lineBytes.has_value()) appendUnsupportedIssue(issues, cachePrefix + "lineBytes");
    }
  }
  appendOptional(info.instructionSets, "instructionSets");
}

bool hasAnyCPUField(const CPUInfo& info) {
  return info.manufacturer.has_value() || info.model.has_value()
      || info.architecture.has_value() || info.physicalCores.has_value()
      || info.logicalProcessors.has_value() || info.baseFrequencyHz.has_value()
      || info.maxFrequencyHz.has_value() || info.caches.has_value()
      || info.instructionSets.has_value();
}

ByteStorage generatedEncode(
    const CPUListResult& result,
    const ofsl::ofstd::JsonBudget* const budget) {
  const auto mapStatus = [budget](const ofsn_status_t status) {
    return status == OFSN_ERR_RESOURCE_EXHAUSTED
            || (budget != nullptr && status == OFSN_ERR_INVALID_ARG)
        ? OFSN_ERR_RESOURCE_EXHAUSTED
        : OFSN_ERR_INTERNAL;
  };
  std::uint64_t requiredLength = 0;
  const auto probeStatus = budget == nullptr
      ? generatedCanonicalEncodeCPUListResult(result, nullptr, 0, &requiredLength)
      : generatedCanonicalEncodeCPUListResult(result, nullptr, 0, &requiredLength, *budget);
  if (probeStatus != OFSN_OK) {
    throw CPUListError(
        mapStatus(probeStatus),
        "CPU.list 生成 JSON probe 失败");
  }
  if (requiredLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw CPUListError(OFSN_ERR_RESOURCE_EXHAUSTED, "CPU.list 生成 JSON 长度溢出");
  }
  ByteStorage output(static_cast<std::size_t>(requiredLength));
  std::uint64_t writtenLength = 0;
  const auto writeStatus = budget == nullptr
      ? generatedCanonicalEncodeCPUListResult(
          result, output.data(), output.size(), &writtenLength)
      : generatedCanonicalEncodeCPUListResult(
          result, output.data(), output.size(), &writtenLength, *budget);
  if (writeStatus != OFSN_OK || writtenLength != requiredLength) {
    throw CPUListError(
        mapStatus(writeStatus),
        "CPU.list 生成 JSON 写入失败");
  }
  return output;
}

ByteStorage canonicalItemSortKey(const CPUInfo& item) {
  CPUListResult keyCarrier;
  keyCarrier.items.push_back(item);
  return generatedEncode(keyCarrier, &kP005CpuJsonBudget);
}

}  // namespace

CPUListError::CPUListError(ofsn_status_t status, const char* message)
    : std::runtime_error(message), status_(status) {}

ofsn_status_t CPUListError::status() const noexcept {
  return status_;
}

ListOptions CPUListCore::normalizeOptions(std::optional<ListOptions> options) const {
  return common::normalizeListOptions(std::move(options));
}

ListOptions CPUListCore::normalizeOptionsJson(const ByteStorage& options) const {
  return common::decodeListOptions(options);
}

CPUListResult CPUListCore::list(
    std::optional<ListOptions> options,
    const pal::CPUListProvider& provider) const {
  const auto normalizedOptions = normalizeOptions(std::move(options));
  const auto source = mapSource(provider.source());

  pal::CPUListObservation observation;
  const auto status = provider.collect(&observation);
  if (status != OFSN_OK) throw CPUListError(status, "CPU.list PAL 观测失败");

  CPUListResult result;
  result.meta.source = source;
  try {
    result.meta.observedAtUtc = common::currentObservedAtUtc();
  } catch (const PlatformClockError& error) {
    throw CPUListError(error.status(), "CPU.list UTC 时钟观测失败");
  }
  result.meta.ageMs = 0;
  result.totalCount = static_cast<std::uint64_t>(observation.items.size());

  struct DecoratedItem final {
    ByteStorage key;
    std::size_t ordinal;
    CPUInfo item;
    bool invalidArchitecture;
  };
  const auto canonicalLess = [](const DecoratedItem& left, const DecoratedItem& right) {
    if (std::lexicographical_compare(
            left.key.begin(), left.key.end(), right.key.begin(), right.key.end())) {
      return true;
    }
    if (std::lexicographical_compare(
            right.key.begin(), right.key.end(), left.key.begin(), left.key.end())) {
      return false;
    }
    return left.ordinal < right.ordinal;
  };
  std::vector<DecoratedItem> selectedItems;
  selectedItems.reserve(std::min<std::size_t>(
      observation.items.size(), normalizedOptions.maxItems));
  try {
    std::size_t ordinal = 0;
    for (auto& item : observation.items) {
      const bool invalidArchitecture = normalizeCPU(item);
      DecoratedItem candidate{
          canonicalItemSortKey(item), ordinal++, std::move(item), invalidArchitecture};
      if (selectedItems.size() < normalizedOptions.maxItems) {
        selectedItems.push_back(std::move(candidate));
        std::push_heap(selectedItems.begin(), selectedItems.end(), canonicalLess);
      } else if (canonicalLess(candidate, selectedItems.front())) {
        std::pop_heap(selectedItems.begin(), selectedItems.end(), canonicalLess);
        selectedItems.back() = std::move(candidate);
        std::push_heap(selectedItems.begin(), selectedItems.end(), canonicalLess);
      }
    }
  } catch (const std::invalid_argument&) {
    throw CPUListError(OFSN_ERR_INTERNAL, "CPU.list PAL 字段非法");
  }
  std::sort_heap(selectedItems.begin(), selectedItems.end(), canonicalLess);
  std::vector<bool> invalidArchitectures;
  invalidArchitectures.reserve(selectedItems.size());
  result.items.reserve(selectedItems.size());
  for (auto& selected : selectedItems) {
    invalidArchitectures.push_back(selected.invalidArchitecture);
    result.items.push_back(std::move(selected.item));
  }

  result.truncated = observation.items.size() > normalizedOptions.maxItems;

  bool hasAnyField = false;
  for (std::size_t itemIndex = 0; itemIndex < result.items.size(); ++itemIndex) {
    const auto& item = result.items[itemIndex];
    hasAnyField = hasAnyField || hasAnyCPUField(item);
    appendCPUFieldIssues(
        item, itemIndex, invalidArchitectures[itemIndex], result.meta.issues);
  }
  result.meta.visibility = result.items.empty() || hasAnyField
      ? Visibility::PUBLIC : Visibility::UNAVAILABLE;
  result.meta.coverage = result.meta.issues.empty()
      ? Coverage::COMPLETE : Coverage::PARTIAL;
  if (observation.topologyAggregated) {
    result.meta.coverage = Coverage::PARTIAL;
    result.meta.issues.push_back(FieldIssue{
        "items",
        OFSN_ERR_NOT_SUPPORTED,
        IssueReason::PARTIAL,
        IssueSeverity::WARNING,
        "CPU 拓扑来源为聚合信息",
    });
  }
  if (result.truncated) {
    result.meta.coverage = Coverage::PARTIAL;
    result.meta.issues.push_back(FieldIssue{
        "items",
        0,
        IssueReason::PARTIAL,
        IssueSeverity::INFO,
        "items 按 maxItems 截断",
    });
  }
  return result;
}

ByteStorage CPUListCore::encode(const CPUListResult& result) const {
  CPUListResult normalized = result;
  try {
    common::validateMeta(normalized.meta);
    for (auto& item : normalized.items) {
      if (normalizeCPU(item)) {
        throw CPUListError(OFSN_ERR_INTERNAL, "CPU.list 结果架构字段非法");
      }
    }
  } catch (const std::invalid_argument&) {
    throw CPUListError(OFSN_ERR_INTERNAL, "CPU.list 结果字段非法");
  }
  try {
    return generatedEncode(normalized, &kP005CpuJsonBudget);
  } catch (const CPUListError&) {
    throw;
  } catch (...) {
    throw CPUListError(OFSN_ERR_INTERNAL, "CPU.list 输出编码失败");
  }
}

ofsn_status_t CPUListCore::listJson(
    const std::uint8_t* const optionsBuf,
    const std::uint64_t optionsLen,
    const pal::CPUListProvider& provider,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) const noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  *outLen = 0;
  if (optionsBuf == nullptr && optionsLen != 0) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0) return OFSN_ERR_NULL_PTR;
  if (optionsLen > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  try {
    ByteStorage options;
    if (optionsLen != 0) options.assign(optionsBuf, optionsBuf + optionsLen);
    const auto normalizedOptions = normalizeOptionsJson(options);
    const auto result = list(normalizedOptions, provider);
    const auto encoded = encode(result);
    *outLen = static_cast<std::uint64_t>(encoded.size());
    if (outCap < *outLen) return OFSN_ERR_BUFFER_TOO_SMALL;
    if (*outLen != 0) std::memcpy(outBuf, encoded.data(), encoded.size());
    return OFSN_OK;
  } catch (const CPUListError& error) {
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
