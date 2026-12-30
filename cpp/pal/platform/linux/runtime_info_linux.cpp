// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
#include "runtime_info_linux.hpp"

// WHY：Linux PAL 只使用构建目标与 libc 可证明常量，不推断 hostArchitecture。
#include <climits>
#include <new>
#include <string>

namespace ofsl::platform::pal::linux_native {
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

void fillLibcRuntime(RuntimeInfo& result) {
#if defined(__GLIBC__)
  result.runtimeName = "glibc";
  result.runtimeVersion = std::to_string(__GLIBC__) + "." + std::to_string(__GLIBC_MINOR__);
#else
  (void)result;
#endif
}

}  // namespace

ofsn_status_t LinuxRuntimeInfoProvider::collect(RuntimeInfoObservation* out) const noexcept {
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
    fillLibcRuntime(result);
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

RuntimeInfoSource LinuxRuntimeInfoProvider::source() const noexcept {
  return RuntimeInfoSource::LINUX;
}

}  // namespace ofsl::platform::pal::linux_native

namespace ofsl::platform::pal {

RuntimeInfoProvider& defaultRuntimeInfoProvider() noexcept {
  static linux_native::LinuxRuntimeInfoProvider provider;
  return provider;
}

}  // namespace ofsl::platform::pal
