// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_primitives 生成 C ABI 锚点适配器（23 项 raw carrier 入口转发到唯一 CryptoPrimitivesCore）。

#include "crypto_primitives_core.h"

#include "ofsn_exception_status.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <exception>
#include <limits>
#include <new>
#include <vector>

namespace ofsl::crypto_primitives {
namespace {

using CoreMethod = std::vector<std::uint8_t> (CryptoPrimitivesCore::*)(
    const std::vector<std::uint8_t>&) const;

CryptoPrimitivesCore& generatedCore() noexcept {
  static CryptoPrimitivesCore core;
  return core;
}

std::vector<std::uint8_t> readCarrier(
    const std::uint8_t* input, std::uint64_t inputLength) {
  if (inputLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw std::bad_alloc();
  }
  std::vector<std::uint8_t> carrier;
  if (inputLength != 0) {
    carrier.assign(input, input + static_cast<std::size_t>(inputLength));
  }
  return carrier;
}

ofsn_status_t writeCarrier(
    const std::vector<std::uint8_t>& carrier,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  const auto required = static_cast<std::uint64_t>(carrier.size());
  if (output == nullptr && capacity == 0) {
    *requiredLength = required;
    return OFSN_OK;
  }
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < required) {
    *requiredLength = required;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (!carrier.empty()) std::memcpy(output, carrier.data(), carrier.size());
  *requiredLength = required;
  return OFSN_OK;
}

ofsn_status_t statusFromCurrentException() noexcept {
  try {
    throw;
  } catch (const InvalidCiphertext&) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT;
  } catch (const InvalidKey&) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

template <CoreMethod Method>
ofsn_status_t invokeCore(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && inputLength != 0) return OFSN_ERR_NULL_PTR;
  try {
    const auto carrier = readCarrier(input, inputLength);
    const auto result = (generatedCore().*Method)(carrier);
    return writeCarrier(result, output, capacity, requiredLength);
  } catch (...) {
    return statusFromCurrentException();
  }
}

}  // namespace

ofsn_status_t sha256(
    const ofsn_context_t*, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::sha256>(data, dataLength, output, capacity, requiredLength);
}

ofsn_status_t sha1Legacy(
    const ofsn_context_t*, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::sha1Legacy>(data, dataLength, output, capacity, requiredLength);
}

ofsn_status_t sha224(
    const ofsn_context_t*, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::sha224>(data, dataLength, output, capacity, requiredLength);
}

ofsn_status_t sha384(
    const ofsn_context_t*, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::sha384>(data, dataLength, output, capacity, requiredLength);
}

ofsn_status_t sha512(
    const ofsn_context_t*, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::sha512>(data, dataLength, output, capacity, requiredLength);
}

ofsn_status_t md5Legacy(
    const ofsn_context_t*, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::md5Legacy>(data, dataLength, output, capacity, requiredLength);
}

ofsn_status_t ripemd160Legacy(
    const ofsn_context_t*, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::ripemd160Legacy>(data, dataLength, output, capacity, requiredLength);
}

ofsn_status_t fipsSha3224(
    const ofsn_context_t*, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::fipsSha3224>(data, dataLength, output, capacity, requiredLength);
}

ofsn_status_t fipsSha3256(
    const ofsn_context_t*, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::fipsSha3256>(data, dataLength, output, capacity, requiredLength);
}

ofsn_status_t fipsSha3384(
    const ofsn_context_t*, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::fipsSha3384>(data, dataLength, output, capacity, requiredLength);
}

ofsn_status_t fipsSha3512(
    const ofsn_context_t*, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::fipsSha3512>(data, dataLength, output, capacity, requiredLength);
}

ofsn_status_t keccak256(
    const ofsn_context_t*, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::keccak256>(data, dataLength, output, capacity, requiredLength);
}

ofsn_status_t hmacSha256(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::hmacSha256>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t hmacSha512(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::hmacSha512>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t cmacAes128(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::cmacAes128>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t cmacAes256(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::cmacAes256>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t poly1305Mac(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::poly1305Mac>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t hkdfSha256(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::hkdfSha256>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t hkdfSha512(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::hkdfSha512>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t pbkdf2Sha256(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::pbkdf2Sha256>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t pbkdf2Sha512(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::pbkdf2Sha512>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t argon2idDerive(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::argon2idDerive>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t constantTimeEqual(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoPrimitivesCore::constantTimeEqual>(payload, payloadLength, output, capacity, requiredLength);
}

}  // namespace ofsl::crypto_primitives
