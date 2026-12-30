/* 由 OFSL Generator 自动生成的 device_biometrics 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for device_biometrics. */
#ifndef OFSN_DEVICE_BIOMETRICS_H
#define OFSN_DEVICE_BIOMETRICS_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_device_biometrics_biometric_auth_level_t;
#define OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_UNAVAILABLE (1)
#define OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_DEVICE_CREDENTIAL (2)
#define OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_BIOMETRIC_STRONG (3)


typedef int32_t ofsn_device_biometrics_biometric_kind_t;
#define OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_NONE (1)
#define OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_FINGERPRINT (2)
#define OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_FACE (3)
#define OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_IRIS (4)
#define OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_WINDOWS_HELLO (5)
#define OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_TOUCH_ID (6)
#define OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_WEBAUTHN_PLATFORM (7)



#define OFSN_DEVICE_BIOMETRICS_ERR_BIOMETRICS_UNAVAILABLE (-68001)

#define OFSN_DEVICE_BIOMETRICS_ERR_INVALID_CHALLENGE (-68002)

#define OFSN_DEVICE_BIOMETRICS_ERR_AUTH_CANCELLED (-68003)

#define OFSN_DEVICE_BIOMETRICS_ERR_AUTH_FAILED (-68004)

#define OFSN_DEVICE_BIOMETRICS_ERR_LOCKOUT (-68005)

#define OFSN_DEVICE_BIOMETRICS_ERR_KEY_UNAVAILABLE (-68006)

#define OFSN_DEVICE_BIOMETRICS_ERR_HEADLESS_SESSION (-68007)



ofsn_status_t ofsn_device_biometrics_get_capabilities(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_device_biometrics_assertion_sign(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_DEVICE_BIOMETRICS_H */
