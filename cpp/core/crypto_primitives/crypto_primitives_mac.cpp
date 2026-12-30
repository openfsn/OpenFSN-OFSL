// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_primitives MAC 算法实现：HMAC-SHA256/512、CMAC-AES128/256 与 Poly1305。

#include "crypto_primitives_internal.h"

#include <botan/mac.h>

#include <stdexcept>

namespace ofsl::crypto_primitives {
namespace {

std::vector<std::uint8_t> hmacPayload(internal::HashKind kind, const std::vector<std::uint8_t>& payload) {
  if (payload.size() < 4) {
    throw std::invalid_argument("hmac payload shorter than length prefix");
  }
  const std::uint32_t keyLen = ofsl::ofstd::readU32Be(payload.data());
  if (static_cast<std::size_t>(4) + keyLen > payload.size()) {
    throw std::invalid_argument("hmac key length out of range");
  }
  const std::uint8_t* key = payload.data() + 4;
  const std::uint8_t* msg = payload.data() + 4 + keyLen;
  const std::size_t msgLen = payload.size() - 4 - keyLen;

  auto mac = Botan::MessageAuthenticationCode::create_or_throw(internal::hmacName(kind));
  mac->set_key(key, keyLen);
  if (msgLen > 0) {
    mac->update(msg, msgLen);
  }
  return mac->final_stdvec();
}

std::vector<std::uint8_t> cmacPayload(std::string_view macName, std::size_t keyLen,
                                      const std::vector<std::uint8_t>& payload) {
  if (payload.size() < keyLen) {
    throw std::invalid_argument("cmac payload shorter than key");
  }
  const std::uint8_t* key = payload.data();
  const std::uint8_t* msg = payload.data() + keyLen;
  const std::size_t msgLen = payload.size() - keyLen;

  auto mac = Botan::MessageAuthenticationCode::create_or_throw(macName);
  mac->set_key(key, keyLen);
  if (msgLen > 0) {
    mac->update(msg, msgLen);
  }
  return mac->final_stdvec();
}

}  // namespace

std::vector<std::uint8_t> CryptoPrimitivesCore::hmacSha256(const std::vector<std::uint8_t>& payload) const {
  return hmacPayload(internal::HashKind::Sha256, payload);
}

std::vector<std::uint8_t> CryptoPrimitivesCore::hmacSha512(const std::vector<std::uint8_t>& payload) const {
  return hmacPayload(internal::HashKind::Sha512, payload);
}

std::vector<std::uint8_t> CryptoPrimitivesCore::cmacAes128(const std::vector<std::uint8_t>& payload) const {
  return cmacPayload("CMAC(AES-128)", internal::kKeyLen128, payload);
}

std::vector<std::uint8_t> CryptoPrimitivesCore::cmacAes256(const std::vector<std::uint8_t>& payload) const {
  return cmacPayload("CMAC(AES-256)", internal::kKeyLen, payload);
}

std::vector<std::uint8_t> CryptoPrimitivesCore::poly1305Mac(const std::vector<std::uint8_t>& payload) const {
  if (payload.size() < internal::kKeyLen) {
    throw std::invalid_argument("payload shorter than key length");
  }
  const std::uint8_t* message = payload.data() + internal::kKeyLen;
  const std::size_t messageLen = payload.size() - internal::kKeyLen;
  auto mac = Botan::MessageAuthenticationCode::create_or_throw("Poly1305");
  mac->set_key(payload.data(), internal::kKeyLen);
  if (messageLen > 0) {
    mac->update(message, messageLen);
  }
  return mac->final_stdvec();
}

}  // namespace ofsl::crypto_primitives
