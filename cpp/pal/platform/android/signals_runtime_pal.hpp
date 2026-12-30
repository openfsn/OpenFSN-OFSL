// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-platform-signals
#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_ANDROID_SIGNALS_RUNTIME_PAL_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_ANDROID_SIGNALS_RUNTIME_PAL_HPP_

// Android 信号监听与运行态信息 PAL 占位：未接入宿主 JNI 桥接时显式返回 OFSN_ERR_NOT_SUPPORTED。

#include "../platform_signals_runtime_pal.hpp"

namespace ofsl::platform::pal {

ofsn_status_t openPlatformSignalWatch(std::uint32_t signalMask, SignalWatchPal** outWatch) noexcept {
  if (outWatch == nullptr) return OFSN_ERR_NULL_PTR;
  *outWatch = nullptr;
  if (signalMask == 0u || (signalMask & ~15u) != 0u) return OFSN_ERR_INVALID_ARG;
  return OFSN_ERR_NOT_SUPPORTED;
}

void wakePlatformSignalWatch(SignalWatchPal* watch) noexcept {
  static_cast<void>(watch);
}

void destroyPlatformSignalWatch(SignalWatchPal* watch) noexcept {
  delete watch;
}

ofsn_status_t queryPlatformOsRuntimeStats(RawOsRuntimeStats* outStats) noexcept {
  if (outStats == nullptr) return OFSN_ERR_NULL_PTR;
  *outStats = RawOsRuntimeStats{};
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::platform::pal

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_ANDROID_SIGNALS_RUNTIME_PAL_HPP_
