/* 由 OFSL Generator 自动生成的 hardware 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for hardware. */
#ifndef OFSN_HARDWARE_H
#define OFSN_HARDWARE_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_hardware_coverage_t;
#define OFSN_HARDWARE_COVERAGE_COMPLETE (1)
#define OFSN_HARDWARE_COVERAGE_PARTIAL (2)


typedef int32_t ofsn_hardware_device_category_t;
#define OFSN_HARDWARE_DEVICE_CATEGORY_CPU (1)
#define OFSN_HARDWARE_DEVICE_CATEGORY_RAM (2)
#define OFSN_HARDWARE_DEVICE_CATEGORY_GPU (3)
#define OFSN_HARDWARE_DEVICE_CATEGORY_DISPLAY (4)
#define OFSN_HARDWARE_DEVICE_CATEGORY_DISK (5)
#define OFSN_HARDWARE_DEVICE_CATEGORY_NETWORK (6)
#define OFSN_HARDWARE_DEVICE_CATEGORY_INPUT (7)
#define OFSN_HARDWARE_DEVICE_CATEGORY_AUDIO (8)
#define OFSN_HARDWARE_DEVICE_CATEGORY_CAMERA (9)
#define OFSN_HARDWARE_DEVICE_CATEGORY_SENSOR (10)
#define OFSN_HARDWARE_DEVICE_CATEGORY_POWER (11)
#define OFSN_HARDWARE_DEVICE_CATEGORY_BATTERY (12)
#define OFSN_HARDWARE_DEVICE_CATEGORY_OTHER (13)


typedef int32_t ofsn_hardware_fingerprint_confidence_t;
#define OFSN_HARDWARE_FINGERPRINT_CONFIDENCE_LOW (1)
#define OFSN_HARDWARE_FINGERPRINT_CONFIDENCE_MEDIUM (2)
#define OFSN_HARDWARE_FINGERPRINT_CONFIDENCE_HIGH (3)


typedef int32_t ofsn_hardware_hardware_component_kind_t;
#define OFSN_HARDWARE_HARDWARE_COMPONENT_KIND_TPM_EK_DIGEST (1)
#define OFSN_HARDWARE_HARDWARE_COMPONENT_KIND_SYSTEM_SERIAL (2)
#define OFSN_HARDWARE_HARDWARE_COMPONENT_KIND_MAINBOARD_SERIAL (3)
#define OFSN_HARDWARE_HARDWARE_COMPONENT_KIND_DISK_SERIAL (4)
#define OFSN_HARDWARE_HARDWARE_COMPONENT_KIND_PERMANENT_MAC (5)
#define OFSN_HARDWARE_HARDWARE_COMPONENT_KIND_APP_SCOPED_ID (6)
#define OFSN_HARDWARE_HARDWARE_COMPONENT_KIND_OS_MACHINE_ID (7)
#define OFSN_HARDWARE_HARDWARE_COMPONENT_KIND_CPU_SIGNATURE (8)
#define OFSN_HARDWARE_HARDWARE_COMPONENT_KIND_PCI_TOPOLOGY (9)
#define OFSN_HARDWARE_HARDWARE_COMPONENT_KIND_EDID_PANEL (10)


typedef int32_t ofsn_hardware_identifier_kind_t;
#define OFSN_HARDWARE_IDENTIFIER_KIND_ANDROID_ID (1)
#define OFSN_HARDWARE_IDENTIFIER_KIND_APPLE_IDFV (2)
#define OFSN_HARDWARE_IDENTIFIER_KIND_OS_MACHINE_ID (3)
#define OFSN_HARDWARE_IDENTIFIER_KIND_SYSTEM_SERIAL (4)
#define OFSN_HARDWARE_IDENTIFIER_KIND_MAINBOARD_SERIAL (5)
#define OFSN_HARDWARE_IDENTIFIER_KIND_DISK_SERIAL (6)
#define OFSN_HARDWARE_IDENTIFIER_KIND_NETWORK_MAC (7)


typedef int32_t ofsn_hardware_identifier_reset_condition_t;
#define OFSN_HARDWARE_IDENTIFIER_RESET_CONDITION_FACTORY_RESET (1)
#define OFSN_HARDWARE_IDENTIFIER_RESET_CONDITION_SIGNING_KEY_CHANGE (2)
#define OFSN_HARDWARE_IDENTIFIER_RESET_CONDITION_VENDOR_APPS_REMOVED (3)
#define OFSN_HARDWARE_IDENTIFIER_RESET_CONDITION_OS_REINSTALL (4)
#define OFSN_HARDWARE_IDENTIFIER_RESET_CONDITION_OS_RECONFIGURED (5)
#define OFSN_HARDWARE_IDENTIFIER_RESET_CONDITION_HARDWARE_REPLACED (6)
#define OFSN_HARDWARE_IDENTIFIER_RESET_CONDITION_FIRMWARE_CHANGED (7)
#define OFSN_HARDWARE_IDENTIFIER_RESET_CONDITION_ADDRESS_RANDOMIZED (8)
#define OFSN_HARDWARE_IDENTIFIER_RESET_CONDITION_ADMIN_CHANGED (9)
#define OFSN_HARDWARE_IDENTIFIER_RESET_CONDITION_UNKNOWN (10)


typedef int32_t ofsn_hardware_identifier_scope_t;
#define OFSN_HARDWARE_IDENTIFIER_SCOPE_KEY_USER_DEVICE (1)
#define OFSN_HARDWARE_IDENTIFIER_SCOPE_VENDOR_DEVICE (2)
#define OFSN_HARDWARE_IDENTIFIER_SCOPE_OS_INSTALLATION (3)
#define OFSN_HARDWARE_IDENTIFIER_SCOPE_SYSTEM (4)
#define OFSN_HARDWARE_IDENTIFIER_SCOPE_MAINBOARD (5)
#define OFSN_HARDWARE_IDENTIFIER_SCOPE_DISK (6)
#define OFSN_HARDWARE_IDENTIFIER_SCOPE_NETWORK_INTERFACE (7)


typedef int32_t ofsn_hardware_identifier_source_t;
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_ANDROID_SETTINGS (1)
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_APPLE_UIDEVICE (2)
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_WINDOWS_MACHINE_GUID (3)
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_LINUX_MACHINE_ID (4)
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_SMBIOS_SYSTEM (5)
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_LINUX_DMI_SYSTEM (6)
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_MAC_IOREG_SYSTEM (7)
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_SMBIOS_BOARD (8)
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_LINUX_DMI_BOARD (9)
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_WINDOWS_STORAGE (10)
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_LINUX_SYSFS_DISK (11)
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_MAC_IOKIT_DISK (12)
#define OFSN_HARDWARE_IDENTIFIER_SOURCE_NETWORK_ASSIGNED (13)


typedef int32_t ofsn_hardware_identifier_stability_t;
#define OFSN_HARDWARE_IDENTIFIER_STABILITY_APPLICATION_SCOPED (1)
#define OFSN_HARDWARE_IDENTIFIER_STABILITY_OS_INSTALLATION (2)
#define OFSN_HARDWARE_IDENTIFIER_STABILITY_HARDWARE_ASSIGNED (3)
#define OFSN_HARDWARE_IDENTIFIER_STABILITY_MUTABLE (4)
#define OFSN_HARDWARE_IDENTIFIER_STABILITY_UNKNOWN (5)


typedef int32_t ofsn_hardware_issue_reason_t;
#define OFSN_HARDWARE_ISSUE_REASON_UNSUPPORTED (1)
#define OFSN_HARDWARE_ISSUE_REASON_PERMISSION_REQUIRED (2)
#define OFSN_HARDWARE_ISSUE_REASON_REDACTED (3)
#define OFSN_HARDWARE_ISSUE_REASON_OS_ERROR (4)
#define OFSN_HARDWARE_ISSUE_REASON_PARTIAL (5)
#define OFSN_HARDWARE_ISSUE_REASON_STALE_REJECTED (6)
#define OFSN_HARDWARE_ISSUE_REASON_INVALID_SOURCE (7)


typedef int32_t ofsn_hardware_issue_severity_t;
#define OFSN_HARDWARE_ISSUE_SEVERITY_INFO (1)
#define OFSN_HARDWARE_ISSUE_SEVERITY_WARNING (2)
#define OFSN_HARDWARE_ISSUE_SEVERITY_ERROR (3)


typedef int32_t ofsn_hardware_source_t;
#define OFSN_HARDWARE_SOURCE_WINDOWS (1)
#define OFSN_HARDWARE_SOURCE_LINUX (2)
#define OFSN_HARDWARE_SOURCE_MACOS (3)
#define OFSN_HARDWARE_SOURCE_IOS (4)
#define OFSN_HARDWARE_SOURCE_ANDROID (5)
#define OFSN_HARDWARE_SOURCE_WEB (6)
#define OFSN_HARDWARE_SOURCE_UNKNOWN (7)


typedef int32_t ofsn_hardware_visibility_t;
#define OFSN_HARDWARE_VISIBILITY_PUBLIC (1)
#define OFSN_HARDWARE_VISIBILITY_AUTHORIZED (2)
#define OFSN_HARDWARE_VISIBILITY_REDACTED (3)
#define OFSN_HARDWARE_VISIBILITY_UNAVAILABLE (4)





ofsn_status_t ofsn_ram_info(const ofsn_context_t* context, const uint8_t* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_cpu_list(const ofsn_context_t* context, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_power_info(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_battery_list(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hardware_inventory_query(const ofsn_context_t* context, const uint8_t* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hardware_inventory_deep_query(const ofsn_context_t* context, const uint8_t* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hardware_integrity_inspect(const ofsn_context_t* context, const uint8_t* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hardware_fingerprint_derive(const ofsn_context_t* context, const uint8_t* scope_salt, uint64_t scope_salt_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_identifier_list(const ofsn_context_t* context, const uint8_t* kinds, uint64_t kinds_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_HARDWARE_H */
