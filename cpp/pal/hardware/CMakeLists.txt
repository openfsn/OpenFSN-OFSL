# WHY：宿主选择与链接由通用 CMake 入口负责，模块声明只维护各宿主的独立源集。
set(OFSL_MODULE_PAL_HOSTS windows linux macos android ios wasm)

set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SOURCES
    hardware_identity_l0.cpp
    hardware_smbios_edid_tpm.cpp
    windows/cpu_list_windows.cpp
    windows/ram_info_windows.cpp
    windows/power_info_windows.cpp
    windows/hardware_battery_list_windows.cpp
    windows/hardware_extended_windows_hw.cpp
    windows/hardware_extended_windows_id.cpp)
set(OFSL_MODULE_PAL_NATIVE_WINDOWS_SYSTEM_LIBRARIES
    advapi32
    iphlpapi
    kernel32
    psapi
    setupapi)

set(OFSL_MODULE_PAL_NATIVE_LINUX_SOURCES
    hardware_identity_l0.cpp
    hardware_smbios_edid_tpm.cpp
    linux/cpu_list_linux.cpp
    linux/ram_info_linux.cpp
    linux/power_info_linux.cpp
    linux/hardware_battery_list_linux.cpp
    linux/hardware_extended_linux_hw.cpp
    linux/hardware_extended_linux_id.cpp)
set(OFSL_MODULE_PAL_NATIVE_LINUX_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_MACOS_SOURCES
    hardware_identity_l0.cpp
    hardware_smbios_edid_tpm.cpp
    macos/cpu_list_macos.cpp
    macos/ram_info_macos.cpp
    macos/power_info_macos.cpp
    macos/hardware_battery_list_macos.cpp
    macos/hardware_extended_macos.cpp)
set(OFSL_MODULE_PAL_NATIVE_MACOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_ANDROID_SOURCES
    hardware_identity_l0.cpp
    hardware_smbios_edid_tpm.cpp
    android/cpu_list_android.cpp
    android/ram_info_android.cpp
    android/power_info_android.cpp
    android/hardware_battery_list_android.cpp
    android/hardware_extended_android.cpp)
set(OFSL_MODULE_PAL_NATIVE_ANDROID_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_NATIVE_IOS_SOURCES
    hardware_identity_l0.cpp
    hardware_smbios_edid_tpm.cpp
    ios/cpu_list_ios.cpp
    ios/ram_info_ios.cpp
    ios/power_info_ios.cpp
    ios/hardware_battery_list_ios.cpp
    ios/hardware_extended_ios.cpp)
set(OFSL_MODULE_PAL_NATIVE_IOS_SYSTEM_LIBRARIES)

set(OFSL_MODULE_PAL_WASM_SOURCES
    hardware_identity_l0.cpp
    hardware_smbios_edid_tpm.cpp
    wasm/cpu_list_wasm.cpp
    wasm/ram_info_wasm.cpp
    wasm/power_info_wasm.cpp
    wasm/hardware_battery_list_wasm.cpp
    wasm/hardware_extended_wasm.cpp)
set(OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES)
