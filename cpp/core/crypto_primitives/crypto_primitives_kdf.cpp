// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_primitives KDF 实现：维护 HKDF、PBKDF2 与 Argon2id。

#include "crypto_primitives_internal.h"
#include "crypto_primitives.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <botan/pwdhash.h>

#include <stdexcept>

namespace ofsl::crypto_primitives {
namespace {

std::vector<std::uint8_t> hkdfPayload(internal::HashKind kind, const std::vector<std::uint8_t>& payload) {
  std::size_t pos = 0;
  const auto readField = [&](const std::uint8_t*& ptr, std::size_t& len) {
    if (pos + 4 > payload.size()) {
      throw std::invalid_argument("hkdf payload truncated length prefix");
    }
    const std::uint32_t fieldLen = ofsl::ofstd::readU32Be(payload.data() + pos);
    pos += 4;
    if (pos + fieldLen > payload.size()) {
      throw std::invalid_argument("hkdf field length out of range");
    }
    ptr = payload.data() + pos;
    len = fieldLen;
    pos += fieldLen;
  };

  const std::uint8_t* ikm = nullptr;
  const std::uint8_t* salt = nullptr;
  const std::uint8_t* info = nullptr;
  std::size_t ikmLen = 0;
  std::size_t saltLen = 0;
  std::size_t infoLen = 0;
  readField(ikm, ikmLen);
  readField(salt, saltLen);
  readField(info, infoLen);

  if (pos + 4 > payload.size()) {
    throw std::invalid_argument("hkdf payload truncated outLen");
  }
  const std::uint32_t outLen = ofsl::ofstd::readU32Be(payload.data() + pos);
  if (outLen > 255u * internal::digestSize(kind)) {
    throw std::invalid_argument("hkdf outLen exceeds 255*HashLen");
  }
  if (outLen == 0) {
    return {};
  }

  const std::uint8_t* saltPtr = (saltLen == 0) ? nullptr : salt;
  const std::uint8_t* infoPtr = (infoLen == 0) ? nullptr : info;
  return internal::hkdfDerive(kind, ikm, ikmLen, saltPtr, saltLen, infoPtr, infoLen, outLen);
}

std::vector<std::uint8_t> pbkdf2Payload(internal::HashKind kind, const std::vector<std::uint8_t>& payload) {
  std::size_t pos = 0;
  const auto readField = [&](const std::uint8_t*& ptr, std::size_t& len) {
    if (pos + 4 > payload.size()) {
      throw std::invalid_argument("pbkdf2 payload truncated length prefix");
    }
    const std::uint32_t fieldLen = ofsl::ofstd::readU32Be(payload.data() + pos);
    pos += 4;
    if (pos + fieldLen > payload.size()) {
      throw std::invalid_argument("pbkdf2 field length out of range");
    }
    ptr = payload.data() + pos;
    len = fieldLen;
    pos += fieldLen;
  };

  const std::uint8_t* pw = nullptr;
  const std::uint8_t* salt = nullptr;
  std::size_t pwLen = 0;
  std::size_t saltLen = 0;
  readField(pw, pwLen);
  readField(salt, saltLen);

  if (pos + 8 > payload.size()) {
    throw std::invalid_argument("pbkdf2 payload truncated iterations/dkLen");
  }
  const std::uint32_t iterations = ofsl::ofstd::readU32Be(payload.data() + pos);
  const std::uint32_t dkLen = ofsl::ofstd::readU32Be(payload.data() + pos + 4);
  if (static_cast<std::uint64_t>(iterations) < OFSN_LIMIT_PBKDF2_ITERATIONS_HARD_MIN
      || static_cast<std::uint64_t>(iterations) > OFSN_LIMIT_PBKDF2_ITERATIONS_HARD_MAX
      || dkLen == 0 || dkLen > (1U << 20)) {
    throw std::invalid_argument("pbkdf2 iterations/dkLen out of range");
  }

  return ofsl::crypto::primitives::pbkdf2Derive(
      internal::hashName(kind), pw, pwLen, salt, saltLen, iterations, dkLen);
}

std::vector<std::uint8_t> argon2idPayload(const std::vector<std::uint8_t>& payload) {
  std::size_t pos = 0;
  const auto passwordField = internal::readLenField(payload, pos);
  pos = passwordField.next;
  const auto saltField = internal::readLenField(payload, pos);
  pos = saltField.next;
  if (pos + 16 != payload.size()) {
    throw std::invalid_argument("argon2id payload must end with four u32 params");
  }

  const std::uint32_t memoryKiB = ofsl::ofstd::readU32Be(payload.data() + pos);
  const std::uint32_t iterations = ofsl::ofstd::readU32Be(payload.data() + pos + 4);
  const std::uint32_t parallelism = ofsl::ofstd::readU32Be(payload.data() + pos + 8);
  const std::uint32_t outLen = ofsl::ofstd::readU32Be(payload.data() + pos + 12);
  if (static_cast<std::uint64_t>(memoryKiB) < OFSN_LIMIT_ARGON2_MEMORY_KI_B_HARD_MIN
      || static_cast<std::uint64_t>(memoryKiB) > OFSN_LIMIT_ARGON2_MEMORY_KI_B_HARD_MAX
      || static_cast<std::uint64_t>(iterations) < OFSN_LIMIT_ARGON2_ITERATIONS_HARD_MIN
      || static_cast<std::uint64_t>(iterations) > OFSN_LIMIT_ARGON2_ITERATIONS_HARD_MAX
      || static_cast<std::uint64_t>(parallelism) < OFSN_LIMIT_ARGON2_PARALLELISM_HARD_MIN
      || static_cast<std::uint64_t>(parallelism) > OFSN_LIMIT_ARGON2_PARALLELISM_HARD_MAX
      || outLen == 0 || outLen > (1U << 20)) {
    throw std::invalid_argument("argon2id params out of range");
  }

  std::vector<std::uint8_t> out(outLen);
  const auto family = Botan::PasswordHashFamily::create_or_throw("Argon2id");
  const auto argon2id = family->from_params(memoryKiB, iterations, parallelism);
  argon2id->hash(out,
                 std::string_view(reinterpret_cast<const char*>(passwordField.data), passwordField.len),
                 std::span<const std::uint8_t>{saltField.data, saltField.len});
  return out;
}

}  // namespace

std::vector<std::uint8_t> CryptoPrimitivesCore::hkdfSha256(const std::vector<std::uint8_t>& payload) const {
  return hkdfPayload(internal::HashKind::Sha256, payload);
}

std::vector<std::uint8_t> CryptoPrimitivesCore::hkdfSha512(const std::vector<std::uint8_t>& payload) const {
  return hkdfPayload(internal::HashKind::Sha512, payload);
}

std::vector<std::uint8_t> CryptoPrimitivesCore::pbkdf2Sha256(const std::vector<std::uint8_t>& payload) const {
  return pbkdf2Payload(internal::HashKind::Sha256, payload);
}

std::vector<std::uint8_t> CryptoPrimitivesCore::pbkdf2Sha512(const std::vector<std::uint8_t>& payload) const {
  return pbkdf2Payload(internal::HashKind::Sha512, payload);
}

std::vector<std::uint8_t> CryptoPrimitivesCore::argon2idDerive(const std::vector<std::uint8_t>& payload) const {
  return argon2idPayload(payload);
}

}  // namespace ofsl::crypto_primitives
