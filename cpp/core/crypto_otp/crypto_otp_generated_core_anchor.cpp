// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// WHY：该适配器仅桥接 crypto_otp 唯一 Core 实现，不承载第二套语义。

#include "crypto_otp_core.h"

namespace ofsl::crypto_otp {

ofsn_status_t hotpGenerate(
    const std::uint8_t* secret, std::uint64_t secretLength,
    std::uint64_t counter, std::uint32_t digits,
    ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return hotpGenerateCore(
      secret, secretLength, counter, digits, algorithm, output, capacity, requiredLength);
}

ofsn_status_t hotpVerify(
    const std::uint8_t* secret, std::uint64_t secretLength,
    const char* code, std::uint64_t codeLength,
    std::uint64_t counter, std::uint32_t window, std::uint32_t digits,
    ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::int64_t* outValue) noexcept {
  return hotpVerifyCore(
      secret, secretLength, code, codeLength, counter, window, digits, algorithm, outValue);
}

ofsn_status_t totpGenerate(
    const std::uint8_t* secret, std::uint64_t secretLength,
    std::uint64_t unixTimeSec, std::uint32_t stepSec, std::uint32_t digits,
    ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return totpGenerateCore(
      secret, secretLength, unixTimeSec, stepSec, digits, algorithm, output, capacity, requiredLength);
}

ofsn_status_t totpVerify(
    const std::uint8_t* secret, std::uint64_t secretLength,
    const char* code, std::uint64_t codeLength,
    std::uint64_t unixTimeSec, std::uint32_t stepSec, std::uint32_t skewSteps,
    std::uint32_t digits, ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::int32_t* outValue) noexcept {
  return totpVerifyCore(
      secret, secretLength, code, codeLength, unixTimeSec, stepSec, skewSteps,
      digits, algorithm, outValue);
}

}  // namespace ofsl::crypto_otp
