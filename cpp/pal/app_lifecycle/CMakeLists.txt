# @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
# 应用生命周期与内存压力 PAL 六端声明：由通用 CMake 入口按宿主平台自动发现并链接最小系统库。
set(OFSL_MODULE_PAL_HOSTS windows linux macos android ios wasm)

set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SOURCES
    windows/app_lifecycle_windows.cpp)
set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SYSTEM_LIBRARIES
    kernel32
    user32)

set(OFSL_MODULE_PAL_NATIVE_LINUX_SOURCES
    linux/app_lifecycle_linux.cpp)
set(OFSL_MODULE_PAL_NATIVE_LINUX_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_MACOS_SOURCES
    macos/app_lifecycle_macos.cpp)
set(OFSL_MODULE_PAL_NATIVE_MACOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_ANDROID_SOURCES
    android/app_lifecycle_android.cpp)
set(OFSL_MODULE_PAL_NATIVE_ANDROID_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_IOS_SOURCES
    ios/app_lifecycle_ios.cpp)
set(OFSL_MODULE_PAL_NATIVE_IOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_WASM_SOURCES
    wasm/app_lifecycle_wasm.cpp)
set(OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES)
