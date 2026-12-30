// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_primitives 内部共享基础设施实现：长度解析、摘要族映射、RNG 桥接、缓冲区输出与异常映射。

#include "crypto_primitives_internal.h"

#include "ofsn_random.h"
#include "ofsn_utf8.h"

#include <botan/exceptn.h>
#include <botan/hash.h>
#include <botan/kdf.h>

#include <cstring>
#include <limits>
#include <new>
#include <stdexcept>

namespace ofsl::crypto_primitives {
namespace internal {

bool OfslRandomNumberGenerator::accepts_input() const {
  return false;
}

std::string OfslRandomNumberGenerator::name() const {
  return "OFSL host RNG";
}

void OfslRandomNumberGenerator::clear() {}

bool OfslRandomNumberGenerator::is_seeded() const {
  return true;
}

void OfslRandomNumberGenerator::fill_bytes_with_input(std::span<std::uint8_t> output,
                                                      std::span<const std::uint8_t>) {
  if (!output.empty() &&
      ofsn_random_fill(output.data(), static_cast<std::uint64_t>(output.size())) != OFSN_OK) {
    throw std::runtime_error("csprng unavailable");
  }
}

std::size_t digestSize(HashKind kind) {
  switch (kind) {
    case HashKind::Md5: return 16;
    case HashKind::Sha1: return 20;
    case HashKind::Sha224: return 28;
    case HashKind::Sha256: return 32;
    case HashKind::Sha384: return 48;
    case HashKind::Sha512: return 64;
    case HashKind::Ripemd160: return 20;
    case HashKind::FipsSha3_224: return 28;
    case HashKind::FipsSha3_256: return 32;
    case HashKind::FipsSha3_384: return 48;
    case HashKind::FipsSha3_512: return 64;
    case HashKind::Keccak256: return 32;
  }
  return 0;
}

std::string_view hashName(HashKind kind) {
  switch (kind) {
    case HashKind::Md5: return "MD5";
    case HashKind::Sha1: return "SHA-1";
    case HashKind::Sha224: return "SHA-224";
    case HashKind::Sha256: return "SHA-256";
    case HashKind::Sha384: return "SHA-384";
    case HashKind::Sha512: return "SHA-512";
    case HashKind::Ripemd160: return "RIPEMD-160";
    case HashKind::FipsSha3_224: return "SHA-3(224)";
    case HashKind::FipsSha3_256: return "SHA-3(256)";
    case HashKind::FipsSha3_384: return "SHA-3(384)";
    case HashKind::FipsSha3_512: return "SHA-3(512)";
    case HashKind::Keccak256: return "Keccak-1600(256)";
  }
  throw std::invalid_argument("unsupported hash kind");
}

std::string hmacName(HashKind kind) {
  return "HMAC(" + std::string(hashName(kind)) + ")";
}

std::vector<std::uint8_t> digest(HashKind kind, const std::uint8_t* data, std::size_t len) {
  auto hash = Botan::HashFunction::create_or_throw(hashName(kind));
  if (len > 0) {
    hash->update(data, len);
  }
  return hash->final_stdvec();
}

LenField readLenField(const std::vector<std::uint8_t>& payload, std::size_t pos) {
  if (pos + 4 > payload.size()) {
    throw std::invalid_argument("payload truncated length prefix");
  }
  const std::uint32_t fieldLen = ofsl::ofstd::readU32Be(payload.data() + pos);
  pos += 4;
  if (pos + fieldLen > payload.size()) {
    throw std::invalid_argument("payload field length out of range");
  }
  return {payload.data() + pos, fieldLen, pos + fieldLen};
}

std::vector<std::uint8_t> hkdfDerive(HashKind kind,
                                     const std::uint8_t* ikm, std::size_t ikmLen,
                                     const std::uint8_t* salt, std::size_t saltLen,
                                     const std::uint8_t* info, std::size_t infoLen,
                                     std::size_t outLen) {
  auto kdf = Botan::KDF::create_or_throw("HKDF(" + std::string(hashName(kind)) + ")");
  const std::span<const std::uint8_t> ikmSpan{ikm, ikmLen};
  const std::span<const std::uint8_t> saltSpan{salt, saltLen};
  const std::span<const std::uint8_t> infoSpan{info, infoLen};
  return kdf->derive_key<std::vector<std::uint8_t>>(outLen, ikmSpan, saltSpan, infoSpan);
}

}  // namespace internal

namespace detail {
namespace {

bool fitsSizeT(std::uint64_t len) noexcept {
  return len <= static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max());
}

}  // namespace

internal::OfslRandomNumberGenerator& threadRng() noexcept {
  thread_local internal::OfslRandomNumberGenerator rng;
  return rng;
}

ofsn_status_t checkInputSpan(const std::uint8_t* ptr,
                             std::uint64_t len,
                             std::span<const std::uint8_t>* outSpan) noexcept {
  if (outSpan == nullptr) return OFSN_ERR_NULL_PTR;
  if (ptr == nullptr && len != 0ULL) return OFSN_ERR_NULL_PTR;
  if (!fitsSizeT(len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *outSpan = std::span<const std::uint8_t>(ptr, static_cast<std::size_t>(len));
  return OFSN_OK;
}

ofsn_status_t checkUtf8Arg(const char* ptr,
                           std::uint64_t len,
                           std::string_view* outView) noexcept {
  if (outView == nullptr) return OFSN_ERR_NULL_PTR;
  if (ptr == nullptr && len != 0ULL) return OFSN_ERR_NULL_PTR;
  if (!fitsSizeT(len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(ptr), len)) {
    return OFSN_ERR_INVALID_ARG;
  }
  *outView = std::string_view(ptr == nullptr ? "" : ptr, static_cast<std::size_t>(len));
  return OFSN_OK;
}

ofsn_status_t checkOutputArgs(const std::uint8_t* outBuf,
                              std::uint64_t outCap,
                              const std::uint64_t* outLen) noexcept {
  if (outLen == nullptr || (outBuf == nullptr && outCap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  return OFSN_OK;
}

ofsn_status_t writeBytesOutput(std::span<const std::uint8_t> bytes,
                               std::uint8_t* outBuf,
                               std::uint64_t outCap,
                               std::uint64_t* outLen) noexcept {
  if (const auto status = checkOutputArgs(outBuf, outCap, outLen); status != OFSN_OK) {
    return status;
  }
  *outLen = static_cast<std::uint64_t>(bytes.size());
  if (outBuf == nullptr && outCap == 0ULL) {
    return OFSN_OK;
  }
  if (outCap < bytes.size()) {
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (!bytes.empty()) {
    std::memcpy(outBuf, bytes.data(), bytes.size());
  }
  return OFSN_OK;
}

ofsn_status_t writeStringOutput(std::string_view text,
                                std::uint8_t* outBuf,
                                std::uint64_t outCap,
                                std::uint64_t* outLen) noexcept {
  const auto* ptr = reinterpret_cast<const std::uint8_t*>(text.data());
  return writeBytesOutput(std::span<const std::uint8_t>(ptr, text.size()), outBuf, outCap, outLen);
}

Botan::secure_vector<std::uint8_t> copyToSecure(std::span<const std::uint8_t> bytes) {
  return Botan::secure_vector<std::uint8_t>(bytes.begin(), bytes.end());
}

ofsn_status_t mapExceptionToStatus(const std::exception& ex) noexcept {
  if (dynamic_cast<const Botan::Invalid_Authentication_Tag*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Integrity_Failure*>(&ex) != nullptr) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT;
  }
  if (dynamic_cast<const Botan::Lookup_Error*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Not_Implemented*>(&ex) != nullptr) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_UNSUPPORTED_ALGORITHM;
  }
  if (dynamic_cast<const Botan::Invalid_Key_Length*>(&ex) != nullptr) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }
  if (dynamic_cast<const Botan::Invalid_IV_Length*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Invalid_Argument*>(&ex) != nullptr ||
      dynamic_cast<const std::invalid_argument*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Decoding_Error*>(&ex) != nullptr) {
    return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_ERR_INTERNAL;
}

}  // namespace detail
}  // namespace ofsl::crypto_primitives
