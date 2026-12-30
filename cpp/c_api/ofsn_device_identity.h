/* 由 OFSL Generator 自动生成的 device_identity 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for device_identity. */
#ifndef OFSN_DEVICE_IDENTITY_H
#define OFSN_DEVICE_IDENTITY_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_device_identity_attestation_verification_level_t;
#define OFSN_DEVICE_IDENTITY_ATTESTATION_VERIFICATION_LEVEL_NONE (1)
#define OFSN_DEVICE_IDENTITY_ATTESTATION_VERIFICATION_LEVEL_SOFTWARE (2)
#define OFSN_DEVICE_IDENTITY_ATTESTATION_VERIFICATION_LEVEL_TRUSTED_ENVIRONMENT (3)
#define OFSN_DEVICE_IDENTITY_ATTESTATION_VERIFICATION_LEVEL_HARDWARE_TPM (4)
#define OFSN_DEVICE_IDENTITY_ATTESTATION_VERIFICATION_LEVEL_STRONGBOX_SE (5)


typedef int32_t ofsn_device_identity_fingerprint_confidence_t;
#define OFSN_DEVICE_IDENTITY_FINGERPRINT_CONFIDENCE_LOW (1)
#define OFSN_DEVICE_IDENTITY_FINGERPRINT_CONFIDENCE_MEDIUM (2)
#define OFSN_DEVICE_IDENTITY_FINGERPRINT_CONFIDENCE_HIGH (3)


typedef int32_t ofsn_device_identity_hardware_component_kind_t;
#define OFSN_DEVICE_IDENTITY_HARDWARE_COMPONENT_KIND_TPM_EK_DIGEST (1)
#define OFSN_DEVICE_IDENTITY_HARDWARE_COMPONENT_KIND_SYSTEM_SERIAL (2)
#define OFSN_DEVICE_IDENTITY_HARDWARE_COMPONENT_KIND_MAINBOARD_SERIAL (3)
#define OFSN_DEVICE_IDENTITY_HARDWARE_COMPONENT_KIND_DISK_SERIAL (4)
#define OFSN_DEVICE_IDENTITY_HARDWARE_COMPONENT_KIND_PERMANENT_MAC (5)
#define OFSN_DEVICE_IDENTITY_HARDWARE_COMPONENT_KIND_APP_SCOPED_ID (6)
#define OFSN_DEVICE_IDENTITY_HARDWARE_COMPONENT_KIND_OS_MACHINE_ID (7)
#define OFSN_DEVICE_IDENTITY_HARDWARE_COMPONENT_KIND_CPU_SIGNATURE (8)
#define OFSN_DEVICE_IDENTITY_HARDWARE_COMPONENT_KIND_PCI_TOPOLOGY (9)
#define OFSN_DEVICE_IDENTITY_HARDWARE_COMPONENT_KIND_EDID_PANEL (10)





ofsn_status_t ofsn_device_identity_inspect(const uint8_t* snapshot, uint64_t snapshot_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_device_identity_compare(const uint8_t* stored, uint64_t stored_len, const uint8_t* current, uint64_t current_len, const uint8_t* policy, uint64_t policy_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_device_identity_attestation_verify(const uint8_t* input, uint64_t input_len, const uint8_t* policy, uint64_t policy_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_DEVICE_IDENTITY_H */
