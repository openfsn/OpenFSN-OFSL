# @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
# 宿主机外设静态只读脱敏枚举 PAL 六端声明：由通用 CMake 入口按宿主平台自动发现并链接最小系统库。
set(OFSL_MODULE_PAL_HOSTS windows linux macos android ios wasm)

set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SOURCES
    windows/hardware_peripherals_windows.cpp)
set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_LINUX_SOURCES
    linux/hardware_peripherals_linux.cpp)
set(OFSL_MODULE_PAL_NATIVE_LINUX_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_MACOS_SOURCES
    macos/hardware_peripherals_macos.cpp)
set(OFSL_MODULE_PAL_NATIVE_MACOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_ANDROID_SOURCES
    android/hardware_peripherals_android.cpp)
set(OFSL_MODULE_PAL_NATIVE_ANDROID_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_IOS_SOURCES
    ios/hardware_peripherals_ios.cpp)
set(OFSL_MODULE_PAL_NATIVE_IOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_WASM_SOURCES
    wasm/hardware_peripherals_wasm.cpp)
set(OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES)
