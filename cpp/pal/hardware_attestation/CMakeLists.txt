# @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
# 硬件证明 PAL 六端声明：由通用 CMake 入口按宿主平台自动发现并链接最小系统库。
set(OFSL_MODULE_PAL_HOSTS windows linux macos android ios wasm)

set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SOURCES
    windows/hardware_attestation_windows.cpp)
set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SYSTEM_LIBRARIES
    ncrypt
    crypt32)

set(OFSL_MODULE_PAL_NATIVE_LINUX_SOURCES
    linux/hardware_attestation_linux.cpp)
set(OFSL_MODULE_PAL_NATIVE_LINUX_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_MACOS_SOURCES
    macos/hardware_attestation_macos.cpp)
set(OFSL_MODULE_PAL_NATIVE_MACOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_ANDROID_SOURCES
    android/hardware_attestation_android.cpp)
set(OFSL_MODULE_PAL_NATIVE_ANDROID_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_IOS_SOURCES
    ios/hardware_attestation_ios.cpp)
set(OFSL_MODULE_PAL_NATIVE_IOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_WASM_SOURCES
    wasm/hardware_attestation_wasm.cpp)
set(OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES)
