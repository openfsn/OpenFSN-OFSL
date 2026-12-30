# @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
# 应用深链白名单校验与受控外部打开 PAL 六端声明：由通用 CMake 入口按宿主平台自动发现并链接最小系统库。
set(OFSL_MODULE_PAL_HOSTS windows linux macos android ios wasm)

set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SOURCES
    windows/app_deeplink_windows.cpp)
set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SYSTEM_LIBRARIES
    kernel32
    shell32
    user32)

set(OFSL_MODULE_PAL_NATIVE_LINUX_SOURCES
    linux/app_deeplink_linux.cpp)
set(OFSL_MODULE_PAL_NATIVE_LINUX_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_MACOS_SOURCES
    macos/app_deeplink_macos.cpp)
set(OFSL_MODULE_PAL_NATIVE_MACOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_ANDROID_SOURCES
    android/app_deeplink_android.cpp)
set(OFSL_MODULE_PAL_NATIVE_ANDROID_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_IOS_SOURCES
    ios/app_deeplink_ios.cpp)
set(OFSL_MODULE_PAL_NATIVE_IOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_WASM_SOURCES
    wasm/app_deeplink_wasm.cpp)
set(OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES)
