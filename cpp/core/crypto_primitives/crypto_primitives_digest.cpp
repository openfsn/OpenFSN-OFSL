// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_primitives 摘要算法实现：维护 SHA-2、SHA3、Keccak 与历史兼容摘要族。

#include "crypto_primitives_internal.h"

namespace ofsl::crypto_primitives {

std::vector<std::uint8_t> CryptoPrimitivesCore::sha256(const std::vector<std::uint8_t>& data) const {
  return internal::digest(internal::HashKind::Sha256, data.data(), data.size());
}

std::vector<std::uint8_t> CryptoPrimitivesCore::sha1Legacy(const std::vector<std::uint8_t>& data) const {
  return internal::digest(internal::HashKind::Sha1, data.data(), data.size());
}

std::vector<std::uint8_t> CryptoPrimitivesCore::sha224(const std::vector<std::uint8_t>& data) const {
  return internal::digest(internal::HashKind::Sha224, data.data(), data.size());
}

std::vector<std::uint8_t> CryptoPrimitivesCore::sha384(const std::vector<std::uint8_t>& data) const {
  return internal::digest(internal::HashKind::Sha384, data.data(), data.size());
}

std::vector<std::uint8_t> CryptoPrimitivesCore::sha512(const std::vector<std::uint8_t>& data) const {
  return internal::digest(internal::HashKind::Sha512, data.data(), data.size());
}

std::vector<std::uint8_t> CryptoPrimitivesCore::md5Legacy(const std::vector<std::uint8_t>& data) const {
  return internal::digest(internal::HashKind::Md5, data.data(), data.size());
}

std::vector<std::uint8_t> CryptoPrimitivesCore::ripemd160Legacy(const std::vector<std::uint8_t>& data) const {
  return internal::digest(internal::HashKind::Ripemd160, data.data(), data.size());
}

std::vector<std::uint8_t> CryptoPrimitivesCore::fipsSha3224(const std::vector<std::uint8_t>& data) const {
  return internal::digest(internal::HashKind::FipsSha3_224, data.data(), data.size());
}

std::vector<std::uint8_t> CryptoPrimitivesCore::fipsSha3256(const std::vector<std::uint8_t>& data) const {
  return internal::digest(internal::HashKind::FipsSha3_256, data.data(), data.size());
}

std::vector<std::uint8_t> CryptoPrimitivesCore::fipsSha3384(const std::vector<std::uint8_t>& data) const {
  return internal::digest(internal::HashKind::FipsSha3_384, data.data(), data.size());
}

std::vector<std::uint8_t> CryptoPrimitivesCore::fipsSha3512(const std::vector<std::uint8_t>& data) const {
  return internal::digest(internal::HashKind::FipsSha3_512, data.data(), data.size());
}

std::vector<std::uint8_t> CryptoPrimitivesCore::keccak256(const std::vector<std::uint8_t>& data) const {
  return internal::digest(internal::HashKind::Keccak256, data.data(), data.size());
}

}  // namespace ofsl::crypto_primitives
