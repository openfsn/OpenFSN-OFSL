// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// crypto_otp 核心实现：复用仓内 Botan::HOTP / Botan::TOTP，全路径安全清零与常时间口令比对。

#include "crypto_otp_core.h"

#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_status.h"

#include <botan/mem_ops.h>
#include <botan/otp.h>
#include <botan/secmem.h>

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>

namespace ofsl::crypto_otp {
namespace {

constexpr std::uint64_t kMaxOtpSecretBytes = 1024ULL;
constexpr std::uint32_t kMaxHotpWindow = 1000U;
constexpr std::uint32_t kMaxTotpSkewSteps = 100U;
constexpr std::uint32_t kMaxTotpStepSec = 86400U;
constexpr std::uint32_t kBotanTotpMaxStepExclusive = 300U;

struct FixedScrubGuard final {
  void* ptr = nullptr;
  std::size_t len = 0U;
  FixedScrubGuard(void* p, std::size_t n) noexcept : ptr(p), len(n) {}
  FixedScrubGuard(const FixedScrubGuard&) = delete;
  FixedScrubGuard& operator=(const FixedScrubGuard&) = delete;
  ~FixedScrubGuard() noexcept {
    ofsl::runtime::l0::secure_zero(ptr, len);
  }
};

struct SecureVecGuard final {
  Botan::secure_vector<std::uint8_t>& buf;
  explicit SecureVecGuard(Botan::secure_vector<std::uint8_t>& b) noexcept : buf(b) {}
  SecureVecGuard(const SecureVecGuard&) = delete;
  SecureVecGuard& operator=(const SecureVecGuard&) = delete;
  ~SecureVecGuard() noexcept {
    if (!buf.empty()) {
      Botan::secure_scrub_memory(buf.data(), buf.size());
      ofsl::runtime::l0::secure_zero(buf.data(), buf.size());
      buf.clear();
    }
  }
};

const char* resolveHashAlgo(ofsn_crypto_otp_otp_hash_algorithm_t algorithm) noexcept {
  switch (algorithm) {
    case OFSN_CRYPTO_OTP_OTP_HASH_ALGORITHM_SHA1: return "SHA-1";
    case OFSN_CRYPTO_OTP_OTP_HASH_ALGORITHM_SHA256: return "SHA-256";
    case OFSN_CRYPTO_OTP_OTP_HASH_ALGORITHM_SHA512: return "SHA-512";
    default: return nullptr;
  }
}

bool isValidDigits(std::uint32_t digits) noexcept {
  return digits >= 6U && digits <= 8U;
}

void formatOtpDigits(std::uint32_t value, std::uint32_t digits, char out[8]) noexcept {
  for (std::uint32_t i = digits; i > 0U; --i) {
    out[i - 1U] = static_cast<char>('0' + (value % 10U));
    value /= 10U;
  }
}

bool isAsciiDigits(const char* code, std::uint64_t codeLen, std::uint32_t expectedDigits) noexcept {
  if (code == nullptr || codeLen != static_cast<std::uint64_t>(expectedDigits)) return false;
  for (std::uint32_t i = 0U; i < expectedDigits; ++i) {
    if (code[i] < '0' || code[i] > '9') return false;
  }
  return true;
}

}  // namespace

ofsn_status_t hotpGenerateCore(
    const std::uint8_t* secret, std::uint64_t secretLength,
    std::uint64_t counter, std::uint32_t digits,
    ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (secret == nullptr || secretLength == 0U || secretLength > kMaxOtpSecretBytes) {
    return OFSN_CRYPTO_OTP_ERR_INVALID_SECRET;
  }
  const char* hashAlgo = resolveHashAlgo(algorithm);
  if (hashAlgo == nullptr || !isValidDigits(digits)) {
    return OFSN_CRYPTO_OTP_ERR_INVALID_PARAMETERS;
  }

  *requiredLength = static_cast<std::uint64_t>(digits);
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < static_cast<std::uint64_t>(digits)) return OFSN_ERR_BUFFER_TOO_SMALL;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    Botan::secure_vector<std::uint8_t> secretCopy(
        secret, secret + static_cast<std::size_t>(secretLength));
    SecureVecGuard secretGuard(secretCopy);

    Botan::HOTP hotp(secretCopy.data(), secretCopy.size(), hashAlgo, digits);
    const std::uint32_t codeNum = hotp.generate_hotp(counter);
    char formatted[8]{};
    FixedScrubGuard fmtGuard(formatted, sizeof(formatted));
    formatOtpDigits(codeNum, digits, formatted);
    std::memcpy(output, formatted, digits);
    innerStatus = OFSN_OK;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t hotpVerifyCore(
    const std::uint8_t* secret, std::uint64_t secretLength,
    const char* code, std::uint64_t codeLength,
    std::uint64_t counter, std::uint32_t window, std::uint32_t digits,
    ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::int64_t* outValue) noexcept {
  if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
  if (secret == nullptr || secretLength == 0U || secretLength > kMaxOtpSecretBytes) {
    return OFSN_CRYPTO_OTP_ERR_INVALID_SECRET;
  }
  const char* hashAlgo = resolveHashAlgo(algorithm);
  if (hashAlgo == nullptr || !isValidDigits(digits) || window > kMaxHotpWindow) {
    return OFSN_CRYPTO_OTP_ERR_INVALID_PARAMETERS;
  }
  if (!isAsciiDigits(code, codeLength, digits)) {
    *outValue = -1;
    return OFSN_OK;
  }

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    Botan::secure_vector<std::uint8_t> secretCopy(
        secret, secret + static_cast<std::size_t>(secretLength));
    SecureVecGuard secretGuard(secretCopy);

    Botan::HOTP hotp(secretCopy.data(), secretCopy.size(), hashAlgo, digits);
    char candidate[8]{};
    FixedScrubGuard candGuard(candidate, sizeof(candidate));

    // 遍历整个搜索窗口且不提前短路，采用常时间字节比对降低时序侧信道风险。
    bool found = false;
    std::uint64_t matchedCounter = 0U;
    for (std::uint32_t offset = 0U; offset <= window; ++offset) {
      if (counter > (std::numeric_limits<std::uint64_t>::max)() - static_cast<std::uint64_t>(offset)) {
        break;
      }
      const std::uint64_t curCounter = counter + static_cast<std::uint64_t>(offset);
      const std::uint32_t otpVal = hotp.generate_hotp(curCounter);
      formatOtpDigits(otpVal, digits, candidate);
      const bool eq = ofsl::runtime::l0::ct_equal(candidate, code, digits);
      if (eq && !found) {
        found = true;
        matchedCounter = curCounter;
      }
    }

    if (!found) {
      *outValue = -1;
      innerStatus = OFSN_OK;
      return;
    }
    if (matchedCounter > static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)())) {
      innerStatus = OFSN_CRYPTO_OTP_ERR_INVALID_PARAMETERS;
      return;
    }
    *outValue = static_cast<std::int64_t>(matchedCounter);
    innerStatus = OFSN_OK;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t totpGenerateCore(
    const std::uint8_t* secret, std::uint64_t secretLength,
    std::uint64_t unixTimeSec, std::uint32_t stepSec, std::uint32_t digits,
    ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (secret == nullptr || secretLength == 0U || secretLength > kMaxOtpSecretBytes) {
    return OFSN_CRYPTO_OTP_ERR_INVALID_SECRET;
  }
  const char* hashAlgo = resolveHashAlgo(algorithm);
  if (hashAlgo == nullptr || !isValidDigits(digits) || stepSec == 0U || stepSec > kMaxTotpStepSec) {
    return OFSN_CRYPTO_OTP_ERR_INVALID_PARAMETERS;
  }

  *requiredLength = static_cast<std::uint64_t>(digits);
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < static_cast<std::uint64_t>(digits)) return OFSN_ERR_BUFFER_TOO_SMALL;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    Botan::secure_vector<std::uint8_t> secretCopy(
        secret, secret + static_cast<std::size_t>(secretLength));
    SecureVecGuard secretGuard(secretCopy);

    std::uint32_t codeNum = 0U;
    if (stepSec < kBotanTotpMaxStepExclusive) {
      Botan::TOTP totp(secretCopy.data(), secretCopy.size(), hashAlgo, digits, stepSec);
      codeNum = totp.generate_totp(unixTimeSec);
    } else {
      Botan::HOTP hotp(secretCopy.data(), secretCopy.size(), hashAlgo, digits);
      codeNum = hotp.generate_hotp(unixTimeSec / static_cast<std::uint64_t>(stepSec));
    }

    char formatted[8]{};
    FixedScrubGuard fmtGuard(formatted, sizeof(formatted));
    formatOtpDigits(codeNum, digits, formatted);
    std::memcpy(output, formatted, digits);
    innerStatus = OFSN_OK;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t totpVerifyCore(
    const std::uint8_t* secret, std::uint64_t secretLength,
    const char* code, std::uint64_t codeLength,
    std::uint64_t unixTimeSec, std::uint32_t stepSec, std::uint32_t skewSteps,
    std::uint32_t digits, ofsn_crypto_otp_otp_hash_algorithm_t algorithm,
    std::int32_t* outValue) noexcept {
  if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
  if (secret == nullptr || secretLength == 0U || secretLength > kMaxOtpSecretBytes) {
    return OFSN_CRYPTO_OTP_ERR_INVALID_SECRET;
  }
  const char* hashAlgo = resolveHashAlgo(algorithm);
  if (hashAlgo == nullptr || !isValidDigits(digits) || stepSec == 0U
      || stepSec > kMaxTotpStepSec || skewSteps > kMaxTotpSkewSteps) {
    return OFSN_CRYPTO_OTP_ERR_INVALID_PARAMETERS;
  }
  if (!isAsciiDigits(code, codeLength, digits)) {
    *outValue = 0;
    return OFSN_OK;
  }

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    Botan::secure_vector<std::uint8_t> secretCopy(
        secret, secret + static_cast<std::size_t>(secretLength));
    SecureVecGuard secretGuard(secretCopy);

    Botan::HOTP hotp(secretCopy.data(), secretCopy.size(), hashAlgo, digits);
    char candidate[8]{};
    FixedScrubGuard candGuard(candidate, sizeof(candidate));

    const std::uint64_t baseStep = unixTimeSec / static_cast<std::uint64_t>(stepSec);
    const std::uint64_t minStep = baseStep > static_cast<std::uint64_t>(skewSteps)
        ? (baseStep - static_cast<std::uint64_t>(skewSteps)) : 0ULL;
    const std::uint64_t maxStep =
        (baseStep <= (std::numeric_limits<std::uint64_t>::max)() - static_cast<std::uint64_t>(skewSteps))
            ? (baseStep + static_cast<std::uint64_t>(skewSteps))
            : (std::numeric_limits<std::uint64_t>::max)();

    unsigned int matched = 0U;
    for (std::uint64_t step = minStep; ; ++step) {
      const std::uint32_t otpVal = hotp.generate_hotp(step);
      formatOtpDigits(otpVal, digits, candidate);
      matched |= ofsl::runtime::l0::ct_equal(candidate, code, digits) ? 1U : 0U;
      if (step == maxStep) break;
    }

    *outValue = matched != 0U ? 1 : 0;
    innerStatus = OFSN_OK;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

}  // namespace ofsl::crypto_otp
