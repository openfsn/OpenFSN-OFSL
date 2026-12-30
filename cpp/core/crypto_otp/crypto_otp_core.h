// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// crypto_otp 单元唯一 Core 头：RFC 4226 HOTP / RFC 6238 TOTP 生成与恒定时间校验。
#ifndef OPENFSN_OFSL_CPP_CORE_CRYPTO_OTP_CRYPTO_OTP_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_CRYPTO_OTP_CRYPTO_OTP_CORE_H_

#include "../../c_api/ofsn_crypto_otp.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::crypto_otp {

ofsn_status_t hotpGenerateCore(
    const std::uint8_t* secret, std::uint64_t secretLength,
    std::uint64_t counter, std::uint32_t digits,
    ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t hotpVerifyCore(
    const std::uint8_t* secret, std::uint64_t secretLength,
    const char* code, std::uint64_t codeLength,
    std::uint64_t counter, std::uint32_t window, std::uint32_t digits,
    ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::int64_t* outValue) noexcept;

ofsn_status_t totpGenerateCore(
    const std::uint8_t* secret, std::uint64_t secretLength,
    std::uint64_t unixTimeSec, std::uint32_t stepSec, std::uint32_t digits,
    ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t totpVerifyCore(
    const std::uint8_t* secret, std::uint64_t secretLength,
    const char* code, std::uint64_t codeLength,
    std::uint64_t unixTimeSec, std::uint32_t stepSec, std::uint32_t skewSteps,
    std::uint32_t digits, ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::int32_t* outValue) noexcept;

// Generator 锚点声明（crypto_otp_generated_core_anchor.cpp）。
ofsn_status_t hotpGenerate(
    const std::uint8_t* secret, std::uint64_t secretLength,
    std::uint64_t counter, std::uint32_t digits,
    ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t hotpVerify(
    const std::uint8_t* secret, std::uint64_t secretLength,
    const char* code, std::uint64_t codeLength,
    std::uint64_t counter, std::uint32_t window, std::uint32_t digits,
    ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::int64_t* outValue) noexcept;

ofsn_status_t totpGenerate(
    const std::uint8_t* secret, std::uint64_t secretLength,
    std::uint64_t unixTimeSec, std::uint32_t stepSec, std::uint32_t digits,
    ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t totpVerify(
    const std::uint8_t* secret, std::uint64_t secretLength,
    const char* code, std::uint64_t codeLength,
    std::uint64_t unixTimeSec, std::uint32_t stepSec, std::uint32_t skewSteps,
    std::uint32_t digits, ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::int32_t* outValue) noexcept;

}  // namespace ofsl::crypto_otp

#endif  // OPENFSN_OFSL_CPP_CORE_CRYPTO_OTP_CRYPTO_OTP_CORE_H_
