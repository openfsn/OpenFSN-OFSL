// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
#include "runtime_info_ios.hpp"

// WHY：iOS PAL 仅使用编译目标与可证明的 libc++ 常量，不访问敏感设备标识。
#include <climits>
#include <new>
#include <string>
#include <utility>

#include <version>

namespace ofsl::platform::pal::ios {
namespace {

const char* processArchitecture() noexcept {
#if defined(__i386__) || defined(_M_IX86)
  return "X86";
#elif defined(__x86_64__) || defined(_M_X64)
  return "X64";
#elif defined(__aarch64__) || defined(_M_ARM64)
  return "ARM64";
#elif defined(__arm__) || defined(_M_ARM)
  return "ARM";
#else
  return "UNKNOWN";
#endif
}

void fillCppRuntime(RuntimeInfo& result) {
#if defined(_LIBCPP_VERSION)
  result.runtimeName = "libc++";
  result.runtimeVersion = std::to_string(_LIBCPP_VERSION);
#else
  (void)result;
#endif
}

}  // namespace

ofsn_status_t IOSRuntimeInfoProvider::collect(RuntimeInfoObservation* out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    RuntimeInfo result;
    result.executionKind = "NATIVE";
    result.processArchitecture = processArchitecture();
    result.pointerBits = static_cast<std::uint32_t>(sizeof(void*) * CHAR_BIT);
#if defined(__BYTE_ORDER__) && defined(__ORDER_BIG_ENDIAN__) \
    && (__BYTE_ORDER__ == __ORDER_BIG_ENDIAN__)
    result.byteOrder = "BIG";
#elif defined(__BYTE_ORDER__) && defined(__ORDER_LITTLE_ENDIAN__) \
    && (__BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__)
    result.byteOrder = "LITTLE";
#else
    result.byteOrder = std::nullopt;
#endif
    fillCppRuntime(result);
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

RuntimeInfoSource IOSRuntimeInfoProvider::source() const noexcept {
  return RuntimeInfoSource::IOS;
}

}  // namespace ofsl::platform::pal::ios

namespace ofsl::platform::pal {

RuntimeInfoProvider& defaultRuntimeInfoProvider() noexcept {
  static ios::IOSRuntimeInfoProvider provider;
  return provider;
}

}  // namespace ofsl::platform::pal
