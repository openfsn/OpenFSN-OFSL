/* 由 OFSL Generator 自动生成的 crypto_otp 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for crypto_otp. */
#ifndef OFSN_CRYPTO_OTP_H
#define OFSN_CRYPTO_OTP_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_crypto_otp_otp_hash_algorithm_t;
#define OFSN_CRYPTO_OTP_OTP_HASH_ALGORITHM_SHA1 (1)
#define OFSN_CRYPTO_OTP_OTP_HASH_ALGORITHM_SHA256 (2)
#define OFSN_CRYPTO_OTP_OTP_HASH_ALGORITHM_SHA512 (3)



#define OFSN_CRYPTO_OTP_ERR_INVALID_SECRET (-51001)

#define OFSN_CRYPTO_OTP_ERR_INVALID_PARAMETERS (-51002)

#define OFSN_CRYPTO_OTP_ERR_INVALID_URI (-51003)



ofsn_status_t ofsn_crypto_hotp_generate(const uint8_t* secret, uint64_t secret_len, uint64_t counter, uint32_t digits, ofsn_crypto_otp_otp_hash_algorithm_t algorithm, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_crypto_hotp_verify(const uint8_t* secret, uint64_t secret_len, const char* code, uint64_t code_len, uint64_t counter, uint32_t window, uint32_t digits, ofsn_crypto_otp_otp_hash_algorithm_t algorithm, int64_t* out_value);

ofsn_status_t ofsn_crypto_totp_generate(const uint8_t* secret, uint64_t secret_len, uint64_t unix_time_sec, uint32_t step_sec, uint32_t digits, ofsn_crypto_otp_otp_hash_algorithm_t algorithm, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_crypto_totp_verify(const uint8_t* secret, uint64_t secret_len, const char* code, uint64_t code_len, uint64_t unix_time_sec, uint32_t step_sec, uint32_t skew_steps, uint32_t digits, ofsn_crypto_otp_otp_hash_algorithm_t algorithm, int32_t* out_value);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_CRYPTO_OTP_H */
