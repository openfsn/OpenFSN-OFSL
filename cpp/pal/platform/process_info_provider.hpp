#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_PROCESS_INFO_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_PROCESS_INFO_PROVIDER_HPP_

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// platform 进程基础信息 PAL 统一抽象接口（纯 C 边界载体，零 STL 依赖）。

#include "capability_provider.hpp"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::platform::pal {

// 进程信息原始采样载体（经 Core 二次白名单投影与安全截断，禁止暴露无白名单 argv）。
struct RawProcessInfo final {
  std::int32_t source = static_cast<std::int32_t>(CapabilitySource::UNKNOWN);
  bool hasProcessId = false;
  std::uint64_t processId = 0;
  bool hasUptimeMs = false;
  std::uint64_t uptimeMs = 0;
  char executableName[256]{};
  std::size_t executableNameLen = 0;
  char workingDirName[256]{};
  std::size_t workingDirNameLen = 0;
  // 原始参数按 NUL 分隔存储，供 Core 执行白名单前缀过滤；超出容量安全截断。
  char rawArgsBuf[4096]{};
  std::size_t rawArgsTotalBytes = 0;
  std::uint32_t rawArgCount = 0;
};

ofsn_status_t queryPlatformProcessInfo(RawProcessInfo* outInfo) noexcept;

}  // namespace ofsl::platform::pal

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_PROCESS_INFO_PROVIDER_HPP_
