# WHY：宿主选择与链接由通用 CMake 入口负责，模块声明只维护各宿主的独立源集。
set(OFSL_MODULE_PAL_HOSTS windows linux macos android ios wasm)

set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SOURCES
    windows/runtime_info_windows.cpp
    windows/system_info_windows.cpp
    windows/capability_list_windows.cpp
    windows/environment_windows.cpp
    windows/environment_info_windows.cpp
    windows/app_directory_windows.cpp
    windows/process_info_windows.cpp)
set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SYSTEM_LIBRARIES
    advapi32
    kernel32
    ole32
    shell32
    user32)

set(OFSL_MODULE_PAL_NATIVE_LINUX_SOURCES
    linux/runtime_info_linux.cpp
    linux/system_info_linux.cpp
    linux/capability_list_linux.cpp
    linux/environment_linux.cpp
    linux/environment_info_linux.cpp
    linux/app_directory_linux.cpp
    linux/process_info_linux.cpp)
set(OFSL_MODULE_PAL_NATIVE_LINUX_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_MACOS_SOURCES
    macos/runtime_info_macos.cpp
    macos/system_info_macos.cpp
    macos/capability_list_macos.cpp
    macos/environment_macos.cpp
    macos/environment_info_macos.cpp
    macos/app_directory_macos.cpp
    macos/process_info_macos.cpp)
set(OFSL_MODULE_PAL_NATIVE_MACOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_ANDROID_SOURCES
    android/runtime_info_android.cpp
    android/system_info_android.cpp
    android/capability_list_android.cpp
    android/environment_android.cpp
    android/environment_info_android.cpp
    android/app_directory_android.cpp
    android/process_info_android.cpp)
set(OFSL_MODULE_PAL_NATIVE_ANDROID_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_IOS_SOURCES
    ios/runtime_info_ios.cpp
    ios/system_info_ios.cpp
    ios/capability_list_ios.cpp
    ios/environment_ios.cpp
    ios/environment_info_ios.cpp
    ios/app_directory_ios.cpp
    ios/process_info_ios.cpp)
set(OFSL_MODULE_PAL_NATIVE_IOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_WASM_SOURCES
    wasm/runtime_info_wasm.cpp
    wasm/system_info_wasm.cpp
    wasm/capability_list_wasm.cpp
    wasm/environment_wasm.cpp
    wasm/environment_info_wasm.cpp
    wasm/app_directory_wasm.cpp
    wasm/process_info_wasm.cpp)
set(OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES)
