#include "Platform.hpp"
#include "ofsn_context.h"

#if defined(__APPLE__)
#include <TargetConditionals.h>
#endif

#include <array>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>

namespace {

openfsn::platform::Source expectedSource() {
#if defined(__EMSCRIPTEN__)
  return openfsn::platform::Source::WEB;
#elif defined(__ANDROID__)
  return openfsn::platform::Source::ANDROID;
#elif defined(__APPLE__) && TARGET_OS_IPHONE
  return openfsn::platform::Source::IOS;
#elif defined(__APPLE__)
  return openfsn::platform::Source::MACOS;
#elif defined(_WIN32)
  return openfsn::platform::Source::WINDOWS;
#elif defined(__linux__)
  return openfsn::platform::Source::LINUX;
#else
#error "platform typed SDK smoke 不支持当前宿主"
#endif
}

ofsn_context_t* createContext(const std::string& permissions) {
  ofsn_context_t* context = nullptr;
  const auto status = ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permissions.data()),
      static_cast<std::uint64_t>(permissions.size()),
      &context);
  if (status != OFSN_OK || context == nullptr) {
    throw std::runtime_error("platform typed SDK context 创建失败");
  }
  return context;
}

template <typename T>
T requireOk(openfsn::Result<T>&& res, const char* label) {
  if (!res.ok()) {
    throw std::runtime_error(std::string(label) + " 失败 code=" + std::to_string(res.code()));
  }
  if constexpr (!std::is_void_v<T>) return std::move(res.value());
}

}  // namespace

int main() {
  try {
    auto* denied = createContext("[]");
    {
      const openfsn::platform::OfslContext context(denied);
      const auto rtRes = openfsn::platform::Runtime::info(context, openfsn::nullopt);
      if (rtRes.ok() || rtRes.code() != OFSN_ERR_PERMISSION_DENIED) {
        throw std::runtime_error("platform typed SDK 错 scope 未拒绝");
      }
      const auto sysRes = openfsn::platform::System::info(context, openfsn::nullopt);
      if (sysRes.ok() || sysRes.code() != OFSN_ERR_PERMISSION_DENIED) {
        throw std::runtime_error("platform typed SDK System.info 错 scope 未拒绝");
      }
      const auto capRes = openfsn::platform::Capability::list(context, openfsn::nullopt, openfsn::nullopt);
      if (capRes.ok() || capRes.code() != OFSN_ERR_PERMISSION_DENIED) {
        throw std::runtime_error("platform typed SDK Capability.list 错 scope 未拒绝");
      }
    }
    ofsn_context_destroy(denied);

    auto* allowed = createContext("[\"platform.runtime.read\",\"platform.system.read\",\"platform.capability.read\"]");
    const openfsn::platform::OfslContext context(allowed);
    const auto result = requireOk(
        openfsn::platform::Runtime::info(
            context, openfsn::Optional<openfsn::platform::QueryOptions>(openfsn::platform::QueryOptions{60'000})),
        "platform typed SDK Runtime.info");
    if (result.meta.source != expectedSource()
        || result.meta.visibility != openfsn::platform::Visibility::PUBLIC
        || result.meta.coverage != openfsn::platform::Coverage::COMPLETE
        || result.meta.ageMs != 0
        || !result.meta.issues.empty()) {
      throw std::runtime_error("platform typed SDK meta 映射错误");
    }
    if (!result.data.executionKind.has_value()
        || *result.data.executionKind != "NATIVE"
        || !result.data.processArchitecture.has_value()
        || *result.data.processArchitecture != "X64"
        || !result.data.pointerBits.has_value()
        || *result.data.pointerBits != 64U
        || !result.data.byteOrder.has_value()
        || *result.data.byteOrder != "LITTLE") {
      throw std::runtime_error("platform typed SDK RuntimeInfo 映射错误");
    }
    if (result.meta.observedAtUtc.size() != 24
        || result.meta.observedAtUtc[result.meta.observedAtUtc.size() - 1U] != 'Z') {
      throw std::runtime_error("platform typed SDK UTC 时间格式错误");
    }

    const auto systemResult = requireOk(
        openfsn::platform::System::info(
            context, openfsn::Optional<openfsn::platform::QueryOptions>(openfsn::platform::QueryOptions{60'000})),
        "platform typed SDK System.info");
    if (systemResult.meta.source != expectedSource()
        || systemResult.meta.visibility != openfsn::platform::Visibility::PUBLIC
        || systemResult.meta.coverage != openfsn::platform::Coverage::COMPLETE
        || systemResult.meta.ageMs != 0
        || !systemResult.meta.issues.empty()) {
      throw std::runtime_error("platform typed SDK System.info meta 映射错误");
    }
    const std::array<const openfsn::Optional<openfsn::String>*, 6> systemFields = {
        &systemResult.data.family,
        &systemResult.data.name,
        &systemResult.data.version,
        &systemResult.data.buildNumber,
        &systemResult.data.kernelName,
        &systemResult.data.kernelVersion,
    };
    for (const auto* field : systemFields) {
      if (!field->has_value() || (**field).empty()) {
        throw std::runtime_error("platform typed SDK System.info 字段缺失");
      }
    }
    if (systemResult.meta.observedAtUtc.size() != 24
        || systemResult.meta.observedAtUtc[systemResult.meta.observedAtUtc.size() - 1U] != 'Z') {
      throw std::runtime_error("platform typed SDK System.info UTC 时间格式错误");
    }

    const auto capabilityResult = requireOk(
        openfsn::platform::Capability::list(context, openfsn::nullopt, openfsn::nullopt),
        "platform typed SDK Capability.list");
    if (capabilityResult.meta.source != expectedSource()
        || capabilityResult.meta.visibility != openfsn::platform::Visibility::PUBLIC
        || capabilityResult.meta.coverage != openfsn::platform::Coverage::COMPLETE
        || capabilityResult.meta.ageMs != 0
        || !capabilityResult.meta.issues.empty()
        || capabilityResult.truncated
        || !capabilityResult.totalCount.has_value()
        || *capabilityResult.totalCount != 25U
        || capabilityResult.items.size() != 25U) {
      throw std::runtime_error("platform typed SDK Capability.list meta 或数量错误");
    }
    constexpr std::array<std::pair<const char*, openfsn::platform::DeviceCategory>, 25> capabilities = {{
        {"platform.System.info", openfsn::platform::DeviceCategory::OTHER},
        {"platform.Runtime.info", openfsn::platform::DeviceCategory::OTHER},
        {"platform.Machine.info", openfsn::platform::DeviceCategory::OTHER},
        {"platform.Firmware.info", openfsn::platform::DeviceCategory::OTHER},
        {"platform.CPU.list", openfsn::platform::DeviceCategory::CPU},
        {"platform.RAM.info", openfsn::platform::DeviceCategory::RAM},
        {"platform.RAM.listModules", openfsn::platform::DeviceCategory::RAM},
        {"platform.GPU.list", openfsn::platform::DeviceCategory::GPU},
        {"platform.Display.list", openfsn::platform::DeviceCategory::DISPLAY},
        {"platform.Disk.list", openfsn::platform::DeviceCategory::DISK},
        {"platform.NetworkAdapter.list", openfsn::platform::DeviceCategory::NETWORK},
        {"platform.InputDevice.list", openfsn::platform::DeviceCategory::INPUT},
        {"platform.Peripheral.list", openfsn::platform::DeviceCategory::OTHER},
        {"platform.AudioDevice.list", openfsn::platform::DeviceCategory::AUDIO},
        {"platform.Camera.list", openfsn::platform::DeviceCategory::CAMERA},
        {"platform.Sensor.list", openfsn::platform::DeviceCategory::SENSOR},
        {"platform.Power.info", openfsn::platform::DeviceCategory::POWER},
        {"platform.Battery.list", openfsn::platform::DeviceCategory::BATTERY},
        {"platform.Environment.info", openfsn::platform::DeviceCategory::OTHER},
        {"platform.Environment.readVariable", openfsn::platform::DeviceCategory::OTHER},
        {"platform.Process.info", openfsn::platform::DeviceCategory::OTHER},
        {"platform.Process.readArguments", openfsn::platform::DeviceCategory::OTHER},
        {"platform.Process.readWorkingDirectory", openfsn::platform::DeviceCategory::OTHER},
        {"platform.Identifier.list", openfsn::platform::DeviceCategory::OTHER},
        {"platform.Capability.list", openfsn::platform::DeviceCategory::OTHER},
    }};
    constexpr std::array<bool, 25> available = {
        true, true, false, false, true, true, false, false, false, false,
        false, false, false, false, false, false, false, false, false, false,
        false, false, false, false, true,
    };
    for (std::size_t index = 0; index < capabilities.size(); ++index) {
      const auto& item = capabilityResult.items[index];
      if (item.name != capabilities[index].first
          || item.category != capabilities[index].second
          || item.source != expectedSource()
          || item.available != available[index]
          || item.requiresPermission.has_value() != available[index]
          || (available[index] && *item.requiresPermission)) {
        throw std::runtime_error("platform typed SDK Capability.list 项顺序或字段错误");
      }
    }
    if (capabilityResult.meta.observedAtUtc.size() != 24
        || capabilityResult.meta.observedAtUtc[capabilityResult.meta.observedAtUtc.size() - 1U] != 'Z') {
      throw std::runtime_error("platform typed SDK Capability.list UTC 时间格式错误");
    }
    const auto ramCapabilities = requireOk(
        openfsn::platform::Capability::list(
            context,
            openfsn::Optional<openfsn::platform::DeviceCategory>(openfsn::platform::DeviceCategory::RAM),
            openfsn::nullopt),
        "platform typed SDK Capability.list RAM");
    if (ramCapabilities.items.size() != 2U
        || !ramCapabilities.totalCount.has_value()
        || *ramCapabilities.totalCount != 2U
        || ramCapabilities.truncated
        || ramCapabilities.meta.ageMs != 0
        || ramCapabilities.items[0].name != "platform.RAM.info"
        || ramCapabilities.items[1].name != "platform.RAM.listModules") {
      throw std::runtime_error("platform typed SDK Capability.list 分类筛选错误");
    }
    const auto limitedCapabilities = requireOk(
        openfsn::platform::Capability::list(
            context,
            openfsn::nullopt,
            openfsn::Optional<openfsn::platform::ListOptions>(openfsn::platform::ListOptions{openfsn::nullopt, 1U})),
        "platform typed SDK Capability.list limited");
    if (limitedCapabilities.items.size() != 1U
        || !limitedCapabilities.truncated
        || !limitedCapabilities.totalCount.has_value()
        || *limitedCapabilities.totalCount != 25U
        || limitedCapabilities.meta.coverage != openfsn::platform::Coverage::PARTIAL
        || limitedCapabilities.meta.ageMs != 0
        || limitedCapabilities.meta.issues.empty()) {
      throw std::runtime_error("platform typed SDK Capability.list 截断元数据错误");
    }
    ofsn_context_destroy(allowed);
    std::cout << "PLATFORM_TYPED_SDK_OK source="
              << static_cast<std::int32_t>(result.meta.source)
              << " ageMs=" << result.meta.ageMs << '\n';
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
  }
}
