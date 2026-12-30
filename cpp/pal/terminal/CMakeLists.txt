# @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
# WHY：宿主选择与链接由通用 CMake 入口负责，模块声明只维护各宿主的独立源集。
set(OFSL_MODULE_PAL_HOSTS windows linux macos android ios wasm)

set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SOURCES
    windows/terminal_windows.cpp)
set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SYSTEM_LIBRARIES
    kernel32)

set(OFSL_MODULE_PAL_NATIVE_LINUX_SOURCES
    posix/terminal_posix.cpp)
set(OFSL_MODULE_PAL_NATIVE_LINUX_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_MACOS_SOURCES
    posix/terminal_posix.cpp)
set(OFSL_MODULE_PAL_NATIVE_MACOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_ANDROID_SOURCES
    posix/terminal_posix.cpp)
set(OFSL_MODULE_PAL_NATIVE_ANDROID_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_IOS_SOURCES
    posix/terminal_posix.cpp)
set(OFSL_MODULE_PAL_NATIVE_IOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_WASM_SOURCES
    wasm/terminal_wasm.cpp)
set(OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES)
