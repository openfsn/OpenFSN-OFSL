// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_primitives 现代原语实现：CSPRNG、通用 HMAC、SHAKE、KMAC、Argon2 与 Bcrypt。

#include "crypto_primitives_internal.h"

#include "ofsn_random.h"

#include <botan/bcrypt.h>
#include <botan/exceptn.h>
#include <botan/hash.h>
#include <botan/mac.h>
#include <botan/mem_ops.h>
#include <botan/pwdhash.h>

#include <cstdint>
#include <span>
#include <string>
#include <string_view>

namespace ofsl::crypto_primitives {
namespace {

using detail::kMaxArgon2Iterations;
using detail::kMaxArgon2MemoryKiB;
using detail::kMaxArgon2Parallelism;
using detail::kMaxBcryptPasswordBytes;
using detail::kMaxBcryptWorkFactor;
using detail::kMaxRandomOrXofBytes;
using detail::kMinArgon2MemoryKiB;
using detail::kMinBcryptWorkFactor;

ofsn_status_t resolveOneShotHmacName(std::string_view algo, std::string* outName) noexcept {
  if (algo == "HMAC-SHA256") *outName = "HMAC(SHA-256)";
  else if (algo == "HMAC-SHA384") *outName = "HMAC(SHA-384)";
  else if (algo == "HMAC-SHA512") *outName = "HMAC(SHA-512)";
  else if (algo == "HMAC-SHA3-256") *outName = "HMAC(SHA-3(256))";
  else if (algo == "HMAC-SHA3-384") *outName = "HMAC(SHA-3(384))";
  else if (algo == "HMAC-SHA3-512") *outName = "HMAC(SHA-3(512))";
  else if (algo == "HMAC-SM3") *outName = "HMAC(SM3)";
  else return OFSN_CRYPTO_PRIMITIVES_ERR_UNSUPPORTED_ALGORITHM;
  return OFSN_OK;
}

}  // namespace

ofsn_status_t randomBytes(
    std::uint32_t length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto ptrStatus = detail::checkOutputArgs(out_buf, out_cap, out_len);
      ptrStatus != OFSN_OK) {
    return ptrStatus;
  }
  if (length == 0U) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (length > kMaxRandomOrXofBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  *out_len = static_cast<std::uint64_t>(length);
  if (out_buf == nullptr && out_cap == 0ULL) {
    return OFSN_OK;
  }
  if (out_cap < length) {
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  return ofsn_random_fill(out_buf, static_cast<std::uint64_t>(length));
}

ofsn_status_t hmacCompute(
    const ofsn_context_t*,
    const char* algorithm,
    std::uint64_t algorithm_len,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* data,
    std::uint64_t data_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = detail::checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::string_view algoView;
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> dataSpan;
    if (const auto s = detail::checkUtf8Arg(algorithm, algorithm_len, &algoView); s != OFSN_OK) return s;
    if (const auto s = detail::checkInputSpan(key, key_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = detail::checkInputSpan(data, data_len, &dataSpan); s != OFSN_OK) return s;
    if (keySpan.empty()) return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;

    std::string botanName;
    if (const auto s = resolveOneShotHmacName(algoView, &botanName); s != OFSN_OK) return s;

    auto mac = Botan::MessageAuthenticationCode::create_or_throw(botanName);
    auto secKey = detail::copyToSecure(keySpan);
    try {
      mac->set_key(secKey);
    } catch (const Botan::Invalid_Key_Length&) {
      return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
    }
    if (!dataSpan.empty()) mac->update(dataSpan);
    auto tag = mac->final();
    const auto status = detail::writeBytesOutput(tag, out_buf, out_cap, out_len);
    Botan::zap(tag);
    return status;
  });
}

ofsn_status_t shakeDerive(
    const ofsn_context_t*,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* data,
    std::uint64_t data_len,
    std::uint32_t output_length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = detail::checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::string_view variantView;
    std::span<const std::uint8_t> dataSpan;
    if (const auto s = detail::checkUtf8Arg(variant, variant_len, &variantView); s != OFSN_OK) return s;
    if (const auto s = detail::checkInputSpan(data, data_len, &dataSpan); s != OFSN_OK) return s;
    if (variantView != "SHAKE-128" && variantView != "SHAKE-256") {
      return OFSN_CRYPTO_PRIMITIVES_ERR_UNSUPPORTED_ALGORITHM;
    }
    if (output_length == 0U) return OFSN_ERR_INVALID_ARG;
    if (output_length > kMaxRandomOrXofBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

    *out_len = static_cast<std::uint64_t>(output_length);
    if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
    if (out_cap < output_length) return OFSN_ERR_BUFFER_TOO_SMALL;

    const std::uint64_t bits = static_cast<std::uint64_t>(output_length) * 8ULL;
    auto hash = Botan::HashFunction::create_or_throw(
        std::string(variantView) + "(" + std::to_string(bits) + ")");
    if (!dataSpan.empty()) hash->update(dataSpan);
    auto out = hash->final();
    const auto status = detail::writeBytesOutput(out, out_buf, out_cap, out_len);
    Botan::zap(out);
    return status;
  });
}

ofsn_status_t kmacCompute(
    const ofsn_context_t*,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* data,
    std::uint64_t data_len,
    const std::uint8_t* customization,
    std::uint64_t customization_len,
    std::uint32_t output_length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = detail::checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::string_view variantView;
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> dataSpan;
    std::span<const std::uint8_t> customSpan;
    if (const auto s = detail::checkUtf8Arg(variant, variant_len, &variantView); s != OFSN_OK) return s;
    if (const auto s = detail::checkInputSpan(key, key_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = detail::checkInputSpan(data, data_len, &dataSpan); s != OFSN_OK) return s;
    if (const auto s = detail::checkInputSpan(customization, customization_len, &customSpan); s != OFSN_OK) {
      return s;
    }
    if (variantView != "KMAC-128" && variantView != "KMAC-256") {
      return OFSN_CRYPTO_PRIMITIVES_ERR_UNSUPPORTED_ALGORITHM;
    }
    if (keySpan.empty()) return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
    if (output_length == 0U) return OFSN_ERR_INVALID_ARG;
    if (output_length > kMaxRandomOrXofBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

    *out_len = static_cast<std::uint64_t>(output_length);
    if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
    if (out_cap < output_length) return OFSN_ERR_BUFFER_TOO_SMALL;

    const std::uint64_t bits = static_cast<std::uint64_t>(output_length) * 8ULL;
    auto mac = Botan::MessageAuthenticationCode::create_or_throw(
        std::string(variantView) + "(" + std::to_string(bits) + ")");
    auto secKey = detail::copyToSecure(keySpan);
    try {
      mac->set_key(secKey);
    } catch (const Botan::Invalid_Key_Length&) {
      return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
    }
    mac->start(customSpan);
    if (!dataSpan.empty()) mac->update(dataSpan);
    auto out = mac->final();
    const auto status = detail::writeBytesOutput(out, out_buf, out_cap, out_len);
    Botan::zap(out);
    return status;
  });
}

ofsn_status_t argon2Derive(
    const ofsn_context_t*,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* password,
    std::uint64_t password_len,
    const std::uint8_t* salt,
    std::uint64_t salt_len,
    std::uint32_t memory_ki_b,
    std::uint32_t iterations,
    std::uint32_t parallelism,
    std::uint32_t output_length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = detail::checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::string_view variantView;
    std::span<const std::uint8_t> pwdSpan;
    std::span<const std::uint8_t> saltSpan;
    if (const auto s = detail::checkUtf8Arg(variant, variant_len, &variantView); s != OFSN_OK) return s;
    if (const auto s = detail::checkInputSpan(password, password_len, &pwdSpan); s != OFSN_OK) return s;
    if (const auto s = detail::checkInputSpan(salt, salt_len, &saltSpan); s != OFSN_OK) return s;

    if (variantView != "Argon2i" && variantView != "Argon2d" && variantView != "Argon2id") {
      return OFSN_CRYPTO_PRIMITIVES_ERR_UNSUPPORTED_ALGORITHM;
    }
    if (memory_ki_b > kMaxArgon2MemoryKiB ||
        iterations > kMaxArgon2Iterations ||
        parallelism > kMaxArgon2Parallelism ||
        output_length > kMaxRandomOrXofBytes) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (memory_ki_b < kMinArgon2MemoryKiB ||
        iterations < 1U ||
        parallelism < 1U ||
        memory_ki_b < 8U * parallelism ||
        output_length == 0U) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (saltSpan.size() < 8U) {
      return OFSN_ERR_INVALID_ARG;
    }

    *out_len = static_cast<std::uint64_t>(output_length);
    if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
    if (out_cap < output_length) return OFSN_ERR_BUFFER_TOO_SMALL;

    auto family = Botan::PasswordHashFamily::create_or_throw(variantView);
    auto ph = family->from_params(memory_ki_b, iterations, parallelism);
    auto secPwd = detail::copyToSecure(pwdSpan);
    Botan::secure_vector<std::uint8_t> derived(output_length);
    ph->derive_key(
        derived.data(),
        derived.size(),
        reinterpret_cast<const char*>(secPwd.data()),
        secPwd.size(),
        saltSpan.data(),
        saltSpan.size());
    return detail::writeBytesOutput(derived, out_buf, out_cap, out_len);
  });
}

ofsn_status_t bcryptHash(
    const ofsn_context_t*,
    const char* password,
    std::uint64_t password_len,
    std::uint32_t work_factor,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = detail::checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::string_view pwdView;
    if (const auto s = detail::checkUtf8Arg(password, password_len, &pwdView); s != OFSN_OK) return s;
    if (work_factor < kMinBcryptWorkFactor || work_factor > kMaxBcryptWorkFactor) {
      return OFSN_ERR_INVALID_ARG;
    }
    // 禁止静默截断 > 72 B 口令及嵌入 NUL 字节。
    if (pwdView.empty() || pwdView.size() > kMaxBcryptPasswordBytes ||
        pwdView.find('\0') != std::string_view::npos) {
      return OFSN_ERR_INVALID_ARG;
    }

    *out_len = 60ULL;
    if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
    if (out_cap < 60ULL) return OFSN_ERR_BUFFER_TOO_SMALL;

    const std::string hashed = Botan::generate_bcrypt(
        pwdView, detail::threadRng(), static_cast<std::uint16_t>(work_factor), 'b');
    return detail::writeStringOutput(hashed, out_buf, out_cap, out_len);
  });
}

ofsn_status_t bcryptVerify(
    const ofsn_context_t*,
    const char* password,
    std::uint64_t password_len,
    const char* hash,
    std::uint64_t hash_len,
    std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::string_view pwdView;
    std::string_view hashView;
    if (const auto s = detail::checkUtf8Arg(password, password_len, &pwdView); s != OFSN_OK) return s;
    if (const auto s = detail::checkUtf8Arg(hash, hash_len, &hashView); s != OFSN_OK) return s;
    if (pwdView.empty() || pwdView.size() > kMaxBcryptPasswordBytes ||
        pwdView.find('\0') != std::string_view::npos) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (hashView.empty()) {
      *out_value = 0;
      return OFSN_OK;
    }
    *out_value = Botan::check_bcrypt(pwdView, hashView) ? 1 : 0;
    return OFSN_OK;
  });
}

}  // namespace ofsl::crypto_primitives
