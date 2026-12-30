// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
#include "runtime_info_windows.hpp"

// WHY：Windows PAL 只采集进程可证明的架构与编译运行时信息，Core 统一归一化输出。
#include <climits>
#include <new>
#include <string>
#include <string_view>
#include <utility>

#if defined(_WIN32)
#include <windows.h>
#endif

namespace ofsl::platform::pal::windows {
namespace {

const char* compileArchitecture() noexcept {
#if defined(_M_IX86) || defined(__i386__)
  return "X86";
#elif defined(_M_X64) || defined(__x86_64__)
  return "X64";
#elif defined(_M_ARM64) || defined(__aarch64__)
  return "ARM64";
#elif defined(_M_ARM) || defined(__arm__)
  return "ARM";
#else
  return "UNKNOWN";
#endif
}

const char* machineArchitecture(unsigned short machine) noexcept {
#if defined(_WIN32)
  switch (machine) {
    case IMAGE_FILE_MACHINE_I386: return "X86";
    case IMAGE_FILE_MACHINE_AMD64: return "X64";
    case IMAGE_FILE_MACHINE_ARM: return "ARM";
    case IMAGE_FILE_MACHINE_ARM64: return "ARM64";
    default: return "UNKNOWN";
  }
#else
  (void)machine;
  return "UNKNOWN";
#endif
}

const char* processArchitecture() noexcept {
#if defined(_WIN32)
  USHORT processMachine = IMAGE_FILE_MACHINE_UNKNOWN;
  USHORT nativeMachine = IMAGE_FILE_MACHINE_UNKNOWN;
  if (IsWow64Process2(GetCurrentProcess(), &processMachine, &nativeMachine)) {
    const auto actualMachine = processMachine == IMAGE_FILE_MACHINE_UNKNOWN
        ? nativeMachine : processMachine;
    const auto* result = machineArchitecture(actualMachine);
    if (std::string_view(result) != "UNKNOWN") return result;
  }
#endif
  return compileArchitecture();
}

void fillCompilerRuntime(RuntimeInfo& result) {
#if defined(__clang__)
  result.runtimeName = "clang-cl";
  result.runtimeVersion = std::to_string(__clang_major__) + "."
      + std::to_string(__clang_minor__) + "." + std::to_string(__clang_patchlevel__);
#elif defined(_MSC_VER)
  result.runtimeName = "msvc";
  result.runtimeVersion = std::to_string(_MSC_VER);
#else
  (void)result;
#endif
}

}  // namespace

ofsn_status_t WindowsRuntimeInfoProvider::collect(RuntimeInfoObservation* out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    RuntimeInfo result;
    result.executionKind = "NATIVE";
    result.processArchitecture = processArchitecture();
    result.pointerBits = static_cast<std::uint32_t>(sizeof(void*) * CHAR_BIT);
    result.byteOrder = "LITTLE";
    fillCompilerRuntime(result);
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

RuntimeInfoSource WindowsRuntimeInfoProvider::source() const noexcept {
  return RuntimeInfoSource::WINDOWS;
}

}  // namespace ofsl::platform::pal::windows

namespace ofsl::platform::pal {

RuntimeInfoProvider& defaultRuntimeInfoProvider() noexcept {
  static windows::WindowsRuntimeInfoProvider provider;
  return provider;
}

}  // namespace ofsl::platform::pal
