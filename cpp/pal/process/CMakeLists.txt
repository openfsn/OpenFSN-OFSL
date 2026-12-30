# WHY：宿主选择与链接由通用 CMake 入口负责，模块声明只维护各宿主的独立源集。
set(OFSL_MODULE_PAL_HOSTS windows linux macos wasm)

set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SOURCES
    windows/process_windows.cpp)
set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SYSTEM_LIBRARIES
    kernel32
    advapi32)

set(OFSL_MODULE_PAL_NATIVE_LINUX_SOURCES
    posix/process_posix.cpp)
set(OFSL_MODULE_PAL_NATIVE_LINUX_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_MACOS_SOURCES
    posix/process_posix.cpp)
set(OFSL_MODULE_PAL_NATIVE_MACOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_WASM_SOURCES
    wasm/process_wasm.cpp)
set(OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES)
