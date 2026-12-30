#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_APP_DIRECTORY_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_APP_DIRECTORY_PROVIDER_HPP_

// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// 受管应用目录只读 PAL 抽象：只解析平台标准基础根目录，不做写盘副作用。

#include "capability_provider.hpp"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::platform::pal {

enum class AppDirectoryKind : std::int32_t {
  CONFIG = 1,
  DATA = 2,
  CACHE = 3,
  TEMP = 4,
  LOGS = 5,
  HOME = 6,
  DESKTOP = 7,
  DOCUMENTS = 8,
  DOWNLOADS = 9,
  PICTURES = 10,
  MUSIC = 11,
  VIDEOS = 12,
};

ofsn_status_t resolvePlatformAppBaseDirectory(
    AppDirectoryKind kind,
    std::int32_t* outSource,
    char* outPath,
    std::size_t outCapacity,
    std::size_t* outPathLen,
    char* outSeparator) noexcept;

}  // namespace ofsl::platform::pal

#endif
