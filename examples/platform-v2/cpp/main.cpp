#include "Platform.hpp"
#include "ofsn_context.h"

#if defined(__APPLE__)
#include <TargetConditionals.h>
#endif

#include <algorithm>
#include <array>
#include <cstdint>
#include <iostream>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>

namespace {

class ContextOwner final {
public:
  explicit ContextOwner(const char* permissions) {
    const std::string value(permissions);
    const auto status = ofsn_context_create_from_json(
        reinterpret_cast<const std::uint8_t*>(value.data()),
        static_cast<std::uint64_t>(value.size()),
        &context_);
    if (status != OFSN_OK || context_ == nullptr) {
      throw std::runtime_error("platform source-free consumer context 创建失败");
    }
  }

  ~ContextOwner() { ofsn_context_destroy(context_); }

  ContextOwner(const ContextOwner&) = delete;
  ContextOwner& operator=(const ContextOwner&) = delete;

  [[nodiscard]] ofsn_context_t* get() const noexcept { return context_; }

private:
  ofsn_context_t* context_ = nullptr;
};

bool isLegalPartialIssue(const openfsn::platform::FieldIssue& issue) {
  const bool knownField = issue.field == "runtimeName" || issue.field == "runtimeVersion";
  return knownField
      && issue.code == OFSN_ERR_NOT_SUPPORTED
      && issue.reason == openfsn::platform::IssueReason::UNSUPPORTED
      && issue.severity == openfsn::platform::IssueSeverity::INFO
      && !issue.message.empty();
}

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
#error "platform source-free C++ 示例不支持当前宿主"
#endif
}

const char* expectedArchitecture() {
#if defined(_M_X64) || defined(__x86_64__)
  return "X64";
#elif defined(_M_ARM64) || defined(__aarch64__)
  return "ARM64";
#else
#error "platform source-free C++ 示例不支持当前架构"
#endif
}

void assertRuntimeInfo(const openfsn::platform::RuntimeInfoResult& result) {
  if (result.meta.source != expectedSource()
      || result.meta.visibility != openfsn::platform::Visibility::PUBLIC
      || result.meta.ageMs != 0
      || result.meta.observedAtUtc.size() != 24
      || result.meta.observedAtUtc[23] != 'Z') {
    throw std::runtime_error("platform Runtime.info meta 字段非法");
  }
  if (result.meta.coverage == openfsn::platform::Coverage::COMPLETE) {
    if (!result.meta.issues.empty()) throw std::runtime_error("完整 Runtime.info 不得包含 issues");
  } else if (result.meta.coverage == openfsn::platform::Coverage::PARTIAL) {
    for (const auto& issue : result.meta.issues) {
      if (!isLegalPartialIssue(issue)) throw std::runtime_error("partial Runtime.info issue 字段非法");
    }
  } else {
    throw std::runtime_error("Runtime.info coverage 非法");
  }

  if (!result.data.executionKind.has_value()
      || *result.data.executionKind != "NATIVE"
      || !result.data.processArchitecture.has_value()
      || *result.data.processArchitecture != expectedArchitecture()
      || !result.data.pointerBits.has_value()
      || *result.data.pointerBits != sizeof(void*) * 8U
      || !result.data.byteOrder.has_value()
      || *result.data.byteOrder != "LITTLE") {
    throw std::runtime_error("platform Runtime.info data 字段非法");
  }
}

bool hasSystemIssue(
    const openfsn::Array<openfsn::platform::FieldIssue>& issues,
    openfsn::StringView field) {
  for (const auto& issue : issues) {
    if (issue.field == field) return true;
  }
  return false;
}

bool isLegalSystemIssue(const openfsn::platform::FieldIssue& issue) {
  static constexpr std::array<openfsn::StringView, 6> kFields = {
      "family", "name", "version", "buildNumber", "kernelName", "kernelVersion"};
  bool knownField = false;
  for (const auto& field : kFields) {
    if (issue.field == field) {
      knownField = true;
      break;
    }
  }
  return knownField
      && issue.code == OFSN_ERR_NOT_SUPPORTED
      && issue.reason == openfsn::platform::IssueReason::UNSUPPORTED
      && issue.severity == openfsn::platform::IssueSeverity::WARNING
      && !issue.message.empty();
}

void assertSystemInfo(const openfsn::platform::SystemInfoResult& result) {
  if (result.meta.source != expectedSource()
      || result.meta.visibility != openfsn::platform::Visibility::PUBLIC
      || result.meta.ageMs != 0
      || result.meta.observedAtUtc.size() != 24
      || result.meta.observedAtUtc[23] != 'Z') {
    throw std::runtime_error("platform System.info meta 字段非法");
  }

  const std::array<std::pair<openfsn::StringView, const openfsn::Optional<openfsn::String>*>, 6> fields = {{
      {"family", &result.data.family},
      {"name", &result.data.name},
      {"version", &result.data.version},
      {"buildNumber", &result.data.buildNumber},
      {"kernelName", &result.data.kernelName},
      {"kernelVersion", &result.data.kernelVersion},
  }};
  std::size_t missing = 0;
  for (const auto& [field, value] : fields) {
    if (!value->has_value()) {
      ++missing;
      if (!hasSystemIssue(result.meta.issues, field)) {
        throw std::runtime_error("System.info null 字段缺少 UNSUPPORTED issue");
      }
    }
  }
  if (result.meta.coverage == openfsn::platform::Coverage::COMPLETE) {
    if (missing != 0 || !result.meta.issues.empty()) {
      throw std::runtime_error("完整 System.info 不得包含 null 或 issues");
    }
  } else if (result.meta.coverage == openfsn::platform::Coverage::PARTIAL) {
    if (missing == 0 || result.meta.issues.size() != missing) {
      throw std::runtime_error("partial System.info issue 数量非法");
    }
    for (const auto& issue : result.meta.issues) {
      if (!isLegalSystemIssue(issue)) {
        throw std::runtime_error("partial System.info issue 字段非法");
      }
      const auto it = std::find_if(fields.begin(), fields.end(), [&](const auto& field) {
        return issue.field == field.first;
      });
      if (it == fields.end() || it->second->has_value()) {
        throw std::runtime_error("System.info issue 必须对应 null 字段");
      }
    }
  } else {
    throw std::runtime_error("System.info coverage 非法");
  }
}

void assertCapabilityList(const openfsn::platform::CapabilityListResult& result) {
  if (result.meta.source != expectedSource()
      || result.meta.visibility != openfsn::platform::Visibility::PUBLIC
      || result.meta.coverage != openfsn::platform::Coverage::COMPLETE
      || result.meta.ageMs != 0
      || !result.meta.issues.empty()
      || result.truncated
      || !result.totalCount.has_value()
      || *result.totalCount != 25U
      || result.items.size() != 25U) {
    throw std::runtime_error("platform Capability.list meta 或数量非法");
  }
  constexpr std::array<std::pair<openfsn::StringView, openfsn::platform::DeviceCategory>, 25> capabilities = {{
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
    const auto& item = result.items[index];
    if (item.name != capabilities[index].first
        || item.category != capabilities[index].second
        || item.source != expectedSource()
        || item.available != available[index]
        || item.requiresPermission.has_value() != available[index]
        || (available[index] && *item.requiresPermission)) {
      throw std::runtime_error("platform Capability.list 项顺序或字段非法");
    }
  }
  if (result.meta.observedAtUtc.size() != 24 || result.meta.observedAtUtc[23] != 'Z') {
    throw std::runtime_error("platform Capability.list UTC 时间格式非法");
  }
}

}  // namespace

int main(int argc, char** argv) {
  if (argc > 1 && (argc != 2 || std::string(argv[1]) != "--ci-json")) {
    std::cerr << "用法：OFSL.CPP.platform.Example [--ci-json]\n";
    return 2;
  }

  try {
    std::uint64_t deniedLength = 0;
    const auto deniedStatus = ofsn_runtime_info(nullptr, nullptr, 0, nullptr, 0, &deniedLength);
    if (deniedStatus != OFSN_ERR_PERMISSION_DENIED) {
      throw std::runtime_error("platform Runtime.info 未授权未拒绝");
    }
    const auto deniedSystemStatus = ofsn_system_info(nullptr, nullptr, 0, nullptr, 0, &deniedLength);
    if (deniedSystemStatus != OFSN_ERR_PERMISSION_DENIED) {
      throw std::runtime_error("platform System.info 未授权未拒绝");
    }

    const ContextOwner deniedContext("[]");
    {
      const openfsn::platform::OfslContext context(deniedContext.get());
      const auto deniedRuntime = openfsn::platform::Runtime::info(context, openfsn::nullopt);
      if (deniedRuntime.ok() || deniedRuntime.code() != OFSN_ERR_PERMISSION_DENIED) {
        throw std::runtime_error("platform C++ SDK 错 scope 未拒绝");
      }
      const auto deniedSystem = openfsn::platform::System::info(context, openfsn::nullopt);
      if (deniedSystem.ok() || deniedSystem.code() != OFSN_ERR_PERMISSION_DENIED) {
        throw std::runtime_error("platform C++ SDK System.info 错 scope 未拒绝");
      }
      const auto deniedCapabilities = openfsn::platform::Capability::list(
          context, openfsn::nullopt, openfsn::nullopt);
      if (deniedCapabilities.ok() || deniedCapabilities.code() != OFSN_ERR_PERMISSION_DENIED) {
        throw std::runtime_error("platform C++ SDK Capability.list 错 scope 未拒绝");
      }
    }
    const ContextOwner allowedContext("[\"platform.runtime.read\",\"platform.system.read\",\"platform.capability.read\"]");
    const openfsn::platform::OfslContext context(allowedContext.get());
    const auto resultRes = openfsn::platform::Runtime::info(
        context, openfsn::platform::QueryOptions{60'000});
    if (!resultRes.ok()) throw std::runtime_error(resultRes.message());
    const auto& result = resultRes.value();

    const auto systemRes = openfsn::platform::System::info(
        context, openfsn::platform::QueryOptions{60'000});
    if (!systemRes.ok()) throw std::runtime_error(systemRes.message());
    const auto& system = systemRes.value();

    const auto capabilitiesRes = openfsn::platform::Capability::list(
        context, openfsn::nullopt, openfsn::nullopt);
    if (!capabilitiesRes.ok()) throw std::runtime_error(capabilitiesRes.message());
    const auto& capabilities = capabilitiesRes.value();

    assertRuntimeInfo(result);
    assertSystemInfo(system);
    assertCapabilityList(capabilities);
    const auto ramCapabilitiesRes = openfsn::platform::Capability::list(
        context, openfsn::platform::DeviceCategory::RAM, openfsn::nullopt);
    if (!ramCapabilitiesRes.ok()) throw std::runtime_error(ramCapabilitiesRes.message());
    const auto& ramCapabilities = ramCapabilitiesRes.value();
    if (ramCapabilities.items.size() != 2U
        || !ramCapabilities.totalCount.has_value()
        || *ramCapabilities.totalCount != 2U
        || ramCapabilities.truncated
        || ramCapabilities.meta.ageMs != 0
        || ramCapabilities.items[0].name != "platform.RAM.info"
        || ramCapabilities.items[1].name != "platform.RAM.listModules") {
      throw std::runtime_error("platform Capability.list 分类筛选非法");
    }
    const auto limitedCapabilitiesRes = openfsn::platform::Capability::list(
        context,
        openfsn::nullopt,
        openfsn::platform::ListOptions{openfsn::nullopt, 1U});
    if (!limitedCapabilitiesRes.ok()) throw std::runtime_error(limitedCapabilitiesRes.message());
    const auto& limitedCapabilities = limitedCapabilitiesRes.value();
    if (limitedCapabilities.items.size() != 1U
        || !limitedCapabilities.truncated
        || !limitedCapabilities.totalCount.has_value()
        || *limitedCapabilities.totalCount != 25U
        || limitedCapabilities.meta.coverage != openfsn::platform::Coverage::PARTIAL
        || limitedCapabilities.meta.ageMs != 0
        || limitedCapabilities.meta.issues.empty()) {
      throw std::runtime_error("platform Capability.list 截断元数据非法");
    }
        std::cout << R"({"schemaVersion":"ofsl.source-free-cpp.example@1","module":"platform","caseId":"PLATFORM-P001-P002-P025-CPP-SOURCE-FREE-001","status":"pass","unauthorizedStatus":-9,"authorized":{"system":{"source":)"
              << static_cast<std::int32_t>(system.meta.source)
              << R"(,"visibility":1,"coverage":)"
              << static_cast<std::int32_t>(system.meta.coverage)
              << R"(,"ageMs":0,"issueCount":)"
              << system.meta.issues.size()
              << R"(},"runtime":{"source":)"
              << static_cast<std::int32_t>(result.meta.source)
              << R"(,"visibility":1,"coverage":)"
              << static_cast<std::int32_t>(result.meta.coverage)
              << R"(,"ageMs":0,"executionKind":"NATIVE","processArchitecture":")"
              << result.data.processArchitecture->c_str()
              << R"(","pointerBits":)"
              << *result.data.pointerBits
              << R"(,"byteOrder":"LITTLE","issueCount":)"
              << result.meta.issues.size()
              << R"(},"capability":{"source":)"
              << static_cast<std::int32_t>(capabilities.meta.source)
              << R"(,"visibility":1,"coverage":)"
              << static_cast<std::int32_t>(capabilities.meta.coverage)
              << R"(,"ageMs":0,"itemCount":)"
              << capabilities.items.size()
              << R"(,"totalCount":)"
              << *capabilities.totalCount
              << R"(,"truncated":false,"issueCount":)"
              << capabilities.meta.issues.size() << "}}}\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
  }
}
