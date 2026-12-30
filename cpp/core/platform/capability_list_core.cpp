// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "capability_list_core.h"

#include <array>
#include <cstring>
#include <limits>
#include <new>
#include <string_view>
#include <utility>

namespace ofsl::platform {
namespace {

inline constexpr ofsl::ofstd::JsonBudget kCapabilityListJsonBudget{65'536, 8'192, 4, 256};

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;

struct CapabilityDefinition final {
  pal::CapabilityId id;
  std::string_view name;
  DeviceCategory category;
};

constexpr std::array<CapabilityDefinition, 25> kDefinitions = {{
    {pal::CapabilityId::P001, "platform.System.info", DeviceCategory::OTHER},
    {pal::CapabilityId::P002, "platform.Runtime.info", DeviceCategory::OTHER},
    {pal::CapabilityId::P003, "platform.Machine.info", DeviceCategory::OTHER},
    {pal::CapabilityId::P004, "platform.Firmware.info", DeviceCategory::OTHER},
    {pal::CapabilityId::P005, "platform.CPU.list", DeviceCategory::CPU},
    {pal::CapabilityId::P006, "platform.RAM.info", DeviceCategory::RAM},
    {pal::CapabilityId::P007, "platform.RAM.listModules", DeviceCategory::RAM},
    {pal::CapabilityId::P008, "platform.GPU.list", DeviceCategory::GPU},
    {pal::CapabilityId::P009, "platform.Display.list", DeviceCategory::DISPLAY},
    {pal::CapabilityId::P010, "platform.Disk.list", DeviceCategory::DISK},
    {pal::CapabilityId::P011, "platform.NetworkAdapter.list", DeviceCategory::NETWORK},
    {pal::CapabilityId::P012, "platform.InputDevice.list", DeviceCategory::INPUT},
    {pal::CapabilityId::P013, "platform.Peripheral.list", DeviceCategory::OTHER},
    {pal::CapabilityId::P014, "platform.AudioDevice.list", DeviceCategory::AUDIO},
    {pal::CapabilityId::P015, "platform.Camera.list", DeviceCategory::CAMERA},
    {pal::CapabilityId::P016, "platform.Sensor.list", DeviceCategory::SENSOR},
    {pal::CapabilityId::P017, "platform.Power.info", DeviceCategory::POWER},
    {pal::CapabilityId::P018, "platform.Battery.list", DeviceCategory::BATTERY},
    {pal::CapabilityId::P019, "platform.Environment.info", DeviceCategory::OTHER},
    {pal::CapabilityId::P020, "platform.Environment.readVariable", DeviceCategory::OTHER},
    {pal::CapabilityId::P021, "platform.Process.info", DeviceCategory::OTHER},
    {pal::CapabilityId::P022, "platform.Process.readArguments", DeviceCategory::OTHER},
    {pal::CapabilityId::P023, "platform.Process.readWorkingDirectory", DeviceCategory::OTHER},
    {pal::CapabilityId::P024, "platform.Identifier.list", DeviceCategory::OTHER},
    {pal::CapabilityId::P025, "platform.Capability.list", DeviceCategory::OTHER},
}};

inline constexpr CanonicalJsonTypeDescriptor kOptionalDeviceCategoryDescriptor{
    CanonicalJsonTypeKind::optional,
    "optional",
    &common::kDeviceCategoryDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalBoolDescriptor{
    CanonicalJsonTypeKind::optional,
    "optional",
    &ofsl::ofstd::kCanonicalJsonBoolDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kCapabilityInfoFields[] = {
    {"category", &common::kDeviceCategoryDescriptor},
    {"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"available", &ofsl::ofstd::kCanonicalJsonBoolDescriptor},
    {"source", &common::kSourceDescriptor},
    {"reason", &common::kOptionalStringDescriptor},
    {"version", &common::kOptionalStringDescriptor},
    {"requiresPermission", &kOptionalBoolDescriptor},
    {"notes", &common::kOptionalStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kCapabilityInfoDescriptor{
    CanonicalJsonTypeKind::structure,
    "CapabilityInfo",
    nullptr,
    nullptr,
    nullptr,
    kCapabilityInfoFields,
    std::size(kCapabilityInfoFields)};
inline constexpr CanonicalJsonTypeDescriptor kCapabilityItemsDescriptor{
    CanonicalJsonTypeKind::array,
    "CapabilityItems",
    &kCapabilityInfoDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kCapabilityListResultFields[] = {
    {"meta", &common::kMetaDescriptor},
    {"items", &kCapabilityItemsDescriptor},
    {"truncated", &ofsl::ofstd::kCanonicalJsonBoolDescriptor},
    {"totalCount", &common::kOptionalUInt64Descriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kCapabilityListResultDescriptor{
    CanonicalJsonTypeKind::structure,
    "CapabilityListResult",
    nullptr,
    nullptr,
    nullptr,
    kCapabilityListResultFields,
    std::size(kCapabilityListResultFields)};

struct DecodedRequest final {
  std::optional<DeviceCategory> category;
  std::optional<ListOptions> options;
};

Source mapSource(const pal::CapabilitySource source) {
  switch (source) {
    case pal::CapabilitySource::WINDOWS: return Source::WINDOWS;
    case pal::CapabilitySource::LINUX: return Source::LINUX;
    case pal::CapabilitySource::MACOS: return Source::MACOS;
    case pal::CapabilitySource::IOS: return Source::IOS;
    case pal::CapabilitySource::ANDROID: return Source::ANDROID;
    case pal::CapabilitySource::WEB: return Source::WEB;
    case pal::CapabilitySource::UNKNOWN: return Source::UNKNOWN;
  }
  throw CapabilityListError(OFSN_ERR_INTERNAL, "Capability.list source 非法");
}

std::optional<DeviceCategory> decodeCategory(const ByteStorage& category) {
  if (category.empty()) throw std::invalid_argument("Capability.list category 不能为空");
  if (common::isNullQuery(category)) return std::nullopt;
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(
      category,
      kOptionalDeviceCategoryDescriptor,
      common::kPlatformJsonBudget);
  if (value.kind == CanonicalJsonValue::Kind::null_value) return std::nullopt;
  if (value.kind != CanonicalJsonValue::Kind::signed_integer
      || value.signedValue < std::numeric_limits<std::int32_t>::min()
      || value.signedValue > std::numeric_limits<std::int32_t>::max()) {
    throw std::invalid_argument("Capability.list category 类型非法");
  }
  const auto categoryValue = static_cast<DeviceCategory>(value.signedValue);
  if (!common::validDeviceCategory(categoryValue)) {
    throw std::invalid_argument("Capability.list category 值非法");
  }
  return categoryValue;
}

DecodedRequest decodeRequest(
    const ByteStorage& category,
    const ByteStorage& options) {
  const auto categoryValue = decodeCategory(category);
  const auto optionsValue = common::decodeListOptions(options);
  return DecodedRequest{categoryValue, optionsValue};
}

CanonicalJsonValue optionalString(const std::optional<std::string>& value) {
  if (!value.has_value()) return {};
  return CanonicalJsonValue::string(*value);
}

CanonicalJsonValue optionalBool(const std::optional<bool>& value) {
  if (!value.has_value()) return {};
  return CanonicalJsonValue::boolean(*value);
}

CanonicalJsonValue optionalTotalCount(const std::optional<std::uint64_t>& value) {
  if (!value.has_value()) return {};
  return CanonicalJsonValue::unsignedInteger(*value);
}

CanonicalJsonValue toCanonical(const CapabilityInfo& info) {
  return CanonicalJsonValue::object({
      {"available", CanonicalJsonValue::boolean(info.available)},
      {"category", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(info.category))},
      {"name", CanonicalJsonValue::string(info.name)},
      {"notes", optionalString(info.notes)},
      {"reason", optionalString(info.reason)},
      {"requiresPermission", optionalBool(info.requiresPermission)},
      {"source", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(info.source))},
      {"version", optionalString(info.version)},
  });
}

void validateCapability(const CapabilityInfo& info) {
  if (!common::validDeviceCategory(info.category)) {
    throw std::invalid_argument("Capability.list category 非法");
  }
  common::validateText(info.name, "capability.name");
  if (!common::validSource(info.source)) throw std::invalid_argument("Capability.list source 非法");
  if (info.available) {
    if (info.reason.has_value()) throw std::invalid_argument("可用能力不得带 reason");
  } else if (!info.reason.has_value() || *info.reason != "能力尚未接入当前宿主") {
    throw std::invalid_argument("不可用能力 reason 非法");
  }
  if (info.reason.has_value()) common::validateText(*info.reason, "capability.reason");
  if (info.version.has_value()) common::validateText(*info.version, "capability.version");
  if (info.notes.has_value()) common::validateText(*info.notes, "capability.notes");
}

}  // namespace

CapabilityListError::CapabilityListError(ofsn_status_t status, const char* message)
    : std::runtime_error(message), status_(status) {}

ofsn_status_t CapabilityListError::status() const noexcept {
  return status_;
}

ListOptions CapabilityListCore::normalizeOptions(std::optional<ListOptions> options) const {
  return common::normalizeListOptions(std::move(options));
}

ListOptions CapabilityListCore::normalizeOptionsJson(const ByteStorage& options) const {
  return common::decodeListOptions(options);
}

CapabilityListResult CapabilityListCore::list(
    std::optional<DeviceCategory> category,
    std::optional<ListOptions> options,
    const pal::CapabilityProvider& provider) const {
  const auto normalizedOptions = normalizeOptions(std::move(options));
  const auto source = mapSource(provider.source());
  std::vector<CapabilityInfo> all;
  all.reserve(kDefinitions.size());
  for (const auto& definition : kDefinitions) {
    if (category.has_value() && definition.category != *category) continue;
    const auto& support = provider.support(definition.id);
    CapabilityInfo info;
    info.category = definition.category;
    info.name = std::string(definition.name);
    info.available = support.available;
    info.source = source;
    info.reason = support.available
        ? std::nullopt
        : std::optional<std::string>("能力尚未接入当前宿主");
    info.version = support.version;
    info.requiresPermission = support.requiresPermission;
    info.notes = support.notes;
    all.push_back(std::move(info));
  }

  CapabilityListResult result;
  result.meta.source = source;
  result.meta.visibility = Visibility::PUBLIC;
  try {
    result.meta.observedAtUtc = common::currentObservedAtUtc();
  } catch (const PlatformClockError& error) {
    throw CapabilityListError(error.status(), "Capability.list UTC 时钟观测失败");
  }
  result.meta.ageMs = 0;
  result.totalCount = static_cast<std::uint64_t>(all.size());
  result.truncated = all.size() > normalizedOptions.maxItems;
  if (result.truncated) {
    result.meta.coverage = Coverage::PARTIAL;
    result.meta.issues.push_back(FieldIssue{
        "items",
        0,
        IssueReason::PARTIAL,
        IssueSeverity::INFO,
        "items 按 maxItems 截断",
    });
    all.resize(normalizedOptions.maxItems);
  } else {
    result.meta.coverage = Coverage::COMPLETE;
  }
  result.items = std::move(all);
  return result;
}

ByteStorage CapabilityListCore::encode(const CapabilityListResult& result) const {
  try {
    common::validateMeta(result.meta);
    for (const auto& info : result.items) validateCapability(info);
  } catch (const std::invalid_argument&) {
    throw CapabilityListError(OFSN_ERR_INTERNAL, "Capability.list PAL 元数据非法");
  }
  try {
    std::vector<CanonicalJsonValue> items;
    items.reserve(result.items.size());
    for (const auto& info : result.items) items.push_back(toCanonical(info));
    return ofsl::ofstd::encodeCanonicalJsonValue(
        CanonicalJsonValue::object({
            {"items", CanonicalJsonValue::array(std::move(items))},
            {"meta", common::toCanonical(result.meta)},
            {"totalCount", optionalTotalCount(result.totalCount)},
            {"truncated", CanonicalJsonValue::boolean(result.truncated)},
        }),
        kCapabilityListResultDescriptor,
        kCapabilityListJsonBudget);
  } catch (const std::invalid_argument&) {
    throw CapabilityListError(OFSN_ERR_RESOURCE_EXHAUSTED, "Capability.list 输出超出通用 JSON 预算");
  }
}

ofsn_status_t CapabilityListCore::listJson(
    const std::uint8_t* const categoryBuf,
    const std::uint64_t categoryLen,
    const std::uint8_t* const optionsBuf,
    const std::uint64_t optionsLen,
    const pal::CapabilityProvider& provider,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) const noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  *outLen = 0;
  if (categoryBuf == nullptr && categoryLen != 0) return OFSN_ERR_NULL_PTR;
  if (optionsBuf == nullptr && optionsLen != 0) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0) return OFSN_ERR_NULL_PTR;
  if (categoryLen > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())
      || optionsLen > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  try {
    ByteStorage category;
    ByteStorage options;
    if (categoryLen != 0) category.assign(categoryBuf, categoryBuf + categoryLen);
    if (optionsLen != 0) options.assign(optionsBuf, optionsBuf + optionsLen);
    const auto request = decodeRequest(category, options);
    const auto result = list(request.category, request.options, provider);
    const auto encoded = encode(result);
    *outLen = static_cast<std::uint64_t>(encoded.size());
    if (outCap < *outLen) return OFSN_ERR_BUFFER_TOO_SMALL;
    if (*outLen != 0) std::memcpy(outBuf, encoded.data(), encoded.size());
    return OFSN_OK;
  } catch (const CapabilityListError& error) {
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
