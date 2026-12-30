// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_primitives 扩展核心实现（part 1）：BLAKE2b、scrypt、PEM/DER 与 CSPRNG。

#include "crypto_primitives_internal.h"

#include "ofsn_exception_status.h"
#include "ofsn_random.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../ofstd/ofstd_binary.h"

#include <botan/asn1_obj.h>
#include <botan/base64.h>
#include <botan/ber_dec.h>
#include <botan/der_enc.h>
#include <botan/hash.h>
#include <botan/pem.h>
#include <botan/pwdhash.h>

#include <cstring>
#include <limits>

namespace ofsl::crypto_primitives {
namespace webcrypto {
namespace {

constexpr std::size_t kMaxDerDepth = 32U;
constexpr std::size_t kMaxPemLabelLen = 64U;

bool isAsciiSpace(char ch) noexcept {
  return ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n';
}

bool isValidPemLabelChar(char ch) noexcept {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')
      || (ch >= '0' && ch <= '9') || ch == ' ';
}

bool isBase64DataChar(char ch) noexcept {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')
      || (ch >= '0' && ch <= '9') || ch == '+' || ch == '/';
}

int base64CharValue(char ch) noexcept {
  if (ch >= 'A' && ch <= 'Z') return ch - 'A';
  if (ch >= 'a' && ch <= 'z') return 26 + (ch - 'a');
  if (ch >= '0' && ch <= '9') return 52 + (ch - '0');
  if (ch == '+') return 62;
  if (ch == '/') return 63;
  return -1;
}

bool validatePemBase64Body(const char* body, std::size_t bodyLen) noexcept {
  std::size_t nonWsCount = 0;
  std::size_t eqCount = 0;
  int lastFour[4]{0, 0, 0, 0};
  for (std::size_t i = 0; i < bodyLen; ++i) {
    const char ch = body[i];
    if (isAsciiSpace(ch)) continue;
    if (ch == '=') {
      if (eqCount >= 2) return false;
      lastFour[nonWsCount % 4U] = -1;
      ++eqCount;
      ++nonWsCount;
      continue;
    }
    if (eqCount > 0 || !isBase64DataChar(ch)) return false;
    lastFour[nonWsCount % 4U] = base64CharValue(ch);
    ++nonWsCount;
  }
  if (nonWsCount == 0 || (nonWsCount % 4U) != 0) return false;
  if (eqCount == 1) {
    if (lastFour[3] != -1 || lastFour[2] < 0 || (lastFour[2] & 0x03) != 0) return false;
  } else if (eqCount == 2) {
    if (lastFour[2] != -1 || lastFour[3] != -1 || lastFour[1] < 0 || (lastFour[1] & 0x0F) != 0) return false;
  }
  return true;
}

ofsn_status_t digestBlake2b(const char* algorithmName,
                            std::size_t expectedLen,
                            const std::uint8_t* data,
                            std::uint64_t dataLen,
                            std::uint8_t* outBuf,
                            std::uint64_t outCap,
                            std::uint64_t* outLen) noexcept {
  const auto argStatus = validateCarrierArgs(data, dataLen, outBuf, outCap, outLen);
  if (argStatus != OFSN_OK) return argStatus;
  if (outBuf == nullptr && outCap == 0) {
    *outLen = static_cast<std::uint64_t>(expectedLen);
    return OFSN_OK;
  }
  if (outCap < expectedLen) {
    *outLen = static_cast<std::uint64_t>(expectedLen);
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    auto hash = Botan::HashFunction::create(algorithmName);
    if (!hash || hash->output_length() != expectedLen) {
      innerStatus = OFSN_ERR_INTERNAL;
      return;
    }
    if (dataLen > 0) {
      hash->update(data, static_cast<std::size_t>(dataLen));
    }
    const auto out = hash->final();
    if (out.size() != expectedLen) {
      innerStatus = OFSN_ERR_INTERNAL;
      return;
    }
    std::memcpy(outBuf, out.data(), expectedLen);
    *outLen = static_cast<std::uint64_t>(expectedLen);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

}  // namespace

ofsn_status_t validateCarrierArgs(const std::uint8_t* input, std::uint64_t input_len,
                                  const std::uint8_t* out_buf, std::uint64_t out_cap,
                                  const std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && input_len != 0) return OFSN_ERR_NULL_PTR;
  if (input_len > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;
  return OFSN_OK;
}

ofsn_status_t writeTwoPhaseBytes(const std::uint8_t* data, std::size_t size,
                                 std::uint8_t* out_buf, std::uint64_t out_cap,
                                 std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  const auto required = static_cast<std::uint64_t>(size);
  if (out_buf == nullptr && out_cap == 0) {
    *out_len = required;
    return OFSN_OK;
  }
  if (out_buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_cap < required) {
    *out_len = required;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (size > 0) std::memcpy(out_buf, data, size);
  *out_len = required;
  return OFSN_OK;
}

bool readLenSlice(const std::uint8_t* data, std::size_t size, std::size_t pos, SliceView& out) noexcept {
  if (pos > size || size - pos < 4U) return false;
  const std::uint32_t fieldLen = ofsl::ofstd::readU32Be(data + pos);
  pos += 4U;
  if (static_cast<std::size_t>(fieldLen) > size - pos) return false;
  out.data = data + pos;
  out.len = static_cast<std::size_t>(fieldLen);
  out.next = pos + out.len;
  return true;
}

bool parseDerTlv(const std::uint8_t* data, std::size_t len, DerTlvView& out) noexcept {
  if (data == nullptr || len < 2U) return false;
  const std::uint8_t tag = data[0];
  if ((tag & 0x1FU) == 0x1FU) return false;
  const std::uint8_t lenByte = data[1];
  std::size_t headerLen = 2U;
  std::size_t contentLen = 0U;
  if ((lenByte & 0x80U) == 0U) {
    contentLen = lenByte;
  } else {
    const std::size_t numOctets = lenByte & 0x7FU;
    if (numOctets == 0U || numOctets > 4U || len < 2U + numOctets) return false;
    if (data[2] == 0U) return false;
    for (std::size_t i = 0; i < numOctets; ++i) {
      contentLen = (contentLen << 8U) | data[2U + i];
    }
    if (contentLen < 128U) return false;
    headerLen = 2U + numOctets;
  }
  if (contentLen > len - headerLen) return false;
  out.tag = tag;
  out.headerLen = headerLen;
  out.contentLen = contentLen;
  out.totalLen = headerLen + contentLen;
  out.content = data + headerLen;
  return true;
}

bool validateDerTree(const std::uint8_t* data, std::size_t len, std::size_t depth) noexcept {
  if (depth > kMaxDerDepth) return false;
  DerTlvView node{};
  if (!parseDerTlv(data, len, node) || node.totalLen != len) return false;
  if ((node.tag & 0x20U) == 0U) {
    if (node.tag == 0x05U && node.contentLen != 0U) return false;
    if (node.tag == 0x01U) {
      if (node.contentLen != 1U) return false;
      if (node.content[0] != 0x00U && node.content[0] != 0xFFU) return false;
    }
    if (node.tag == 0x02U) {
      if (node.contentLen == 0U) return false;
      if (node.contentLen > 1U) {
        if ((node.content[0] == 0x00U && (node.content[1] & 0x80U) == 0U)
            || (node.content[0] == 0xFFU && (node.content[1] & 0x80U) != 0U)) {
          return false;
        }
      }
    }
    return true;
  }
  std::size_t offset = 0U;
  while (offset < node.contentLen) {
    DerTlvView child{};
    if (!parseDerTlv(node.content + offset, node.contentLen - offset, child)) return false;
    if (!validateDerTree(node.content + offset, child.totalLen, depth + 1U)) return false;
    offset += child.totalLen;
  }
  return offset == node.contentLen;
}

bool parsePemBlockStrict(const std::uint8_t* data, std::size_t len,
                         ofsl::ofstd::TextStorage& out_label,
                         Botan::secure_vector<std::uint8_t>& out_der) {
  if (data == nullptr || len == 0U || len > kMaxPayloadBytes) return false;
  const char* text = reinterpret_cast<const char*>(data);
  for (std::size_t i = 0; i < len; ++i) {
    const unsigned char byte = data[i];
    if (byte == 0U || byte >= 0x80U) return false;
  }
  std::size_t pos = 0U;
  while (pos < len && isAsciiSpace(text[pos])) ++pos;
  constexpr char kBeginPrefix[] = "-----BEGIN ";
  constexpr std::size_t kBeginPrefixLen = sizeof(kBeginPrefix) - 1U;
  if (len - pos < kBeginPrefixLen || std::memcmp(text + pos, kBeginPrefix, kBeginPrefixLen) != 0) return false;
  pos += kBeginPrefixLen;

  const std::size_t labelStart = pos;
  while (pos < len && text[pos] != '-') {
    if (!isValidPemLabelChar(text[pos])) return false;
    ++pos;
  }
  const std::size_t labelLen = pos - labelStart;
  if (labelLen == 0U || labelLen > kMaxPemLabelLen) return false;
  if (len - pos < 5U || std::memcmp(text + pos, "-----", 5U) != 0) return false;
  pos += 5U;
  while (pos < len && (text[pos] == ' ' || text[pos] == '\t')) ++pos;
  if (pos >= len || (text[pos] != '\n' && text[pos] != '\r')) return false;
  const std::size_t bodyStart = pos;

  const ofsl::ofstd::TextStorage label(text + labelStart, labelLen);
  ofsl::ofstd::TextStorage trailer("-----END ");
  trailer += label;
  trailer += "-----";

  std::size_t trailerPos = len;
  if (len - bodyStart >= trailer.size()) {
    for (std::size_t i = bodyStart; i <= len - trailer.size(); ++i) {
      if (std::memcmp(text + i, trailer.data(), trailer.size()) == 0) {
        trailerPos = i;
        break;
      }
    }
  }
  if (trailerPos == len) return false;
  if (trailerPos > bodyStart && text[trailerPos - 1U] != '\n' && text[trailerPos - 1U] != '\r') return false;
  for (std::size_t i = trailerPos + trailer.size(); i < len; ++i) {
    if (!isAsciiSpace(text[i])) return false;
  }
  if (!validatePemBase64Body(text + bodyStart, trailerPos - bodyStart)) return false;

  const ofsl::ofstd::TextStorage pemSlice(text, len);
  ofsl::ofstd::TextStorage decodedLabel;
  auto decoded = Botan::PEM_Code::decode(pemSlice, decodedLabel);
  if (decodedLabel != label || decoded.empty() || decoded.size() > kMaxPayloadBytes) return false;
  out_label = decodedLabel;
  out_der = std::move(decoded);
  return true;
}

bool decodeSpkiOrPkcs8Kind(const std::uint8_t* der, std::size_t len, bool& out_is_private) {
  DerTlvView root{};
  if (!parseDerTlv(der, len, root) || root.totalLen != len || root.tag != 0x30U) return false;
  DerTlvView first{};
  if (!parseDerTlv(root.content, root.contentLen, first)) return false;
  if (first.tag == 0x30U) {
    DerTlvView second{};
    if (!parseDerTlv(root.content + first.totalLen, root.contentLen - first.totalLen, second)) return false;
    if (first.totalLen + second.totalLen != root.contentLen || second.tag != 0x03U) return false;
    out_is_private = false;
    return true;
  }
  if (first.tag == 0x02U && first.contentLen == 1U && first.content[0] == 0x00U) {
    out_is_private = true;
    return true;
  }
  return false;
}

}  // namespace webcrypto

ofsn_status_t blake2b256(const ofsn_context_t*, const std::uint8_t* data, std::uint64_t data_len,
                         std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return webcrypto::digestBlake2b("BLAKE2b(256)", 32U, data, data_len, out_buf, out_cap, out_len);
}

ofsn_status_t blake2b512(const ofsn_context_t*, const std::uint8_t* data, std::uint64_t data_len,
                         std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return webcrypto::digestBlake2b("BLAKE2b(512)", 64U, data, data_len, out_buf, out_cap, out_len);
}

ofsn_status_t scryptDerive(const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payload_len,
                           std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  const auto argStatus = webcrypto::validateCarrierArgs(payload, payload_len, out_buf, out_cap, out_len);
  if (argStatus != OFSN_OK) return argStatus;
  const auto size = static_cast<std::size_t>(payload_len);

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    webcrypto::SliceView pw{};
    webcrypto::SliceView salt{};
    if (!webcrypto::readLenSlice(payload, size, 0U, pw) || !webcrypto::readLenSlice(payload, size, pw.next, salt)) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    if (salt.next > size || size - salt.next != 16U) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    const std::uint32_t paramN = ofsl::ofstd::readU32Be(payload + salt.next);
    const std::uint32_t paramR = ofsl::ofstd::readU32Be(payload + salt.next + 4U);
    const std::uint32_t paramP = ofsl::ofstd::readU32Be(payload + salt.next + 8U);
    const std::uint32_t outByteLen = ofsl::ofstd::readU32Be(payload + salt.next + 12U);

    const bool nIsPowerOfTwo = paramN >= 2U
        && static_cast<std::uint64_t>(paramN) >= OFSN_LIMIT_SCRYPT_MAX_N_HARD_MIN
        && static_cast<std::uint64_t>(paramN) <= OFSN_LIMIT_SCRYPT_MAX_N_HARD_MAX
        && ((paramN & (paramN - 1U)) == 0U);
    if (!nIsPowerOfTwo
        || static_cast<std::uint64_t>(paramR) < OFSN_LIMIT_SCRYPT_MAX_R_HARD_MIN
        || static_cast<std::uint64_t>(paramR) > OFSN_LIMIT_SCRYPT_MAX_R_HARD_MAX
        || static_cast<std::uint64_t>(paramP) < OFSN_LIMIT_SCRYPT_MAX_P_HARD_MIN
        || static_cast<std::uint64_t>(paramP) > OFSN_LIMIT_SCRYPT_MAX_P_HARD_MAX
        || outByteLen < 1U || outByteLen > webcrypto::kMaxPayloadBytes) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    std::uint64_t nrBytes = 0;
    std::uint64_t memoryBytes = 0;
    if (!ofsl::runtime::l0::checked_mul_u64(128ULL, static_cast<std::uint64_t>(paramN), &nrBytes)
        || !ofsl::runtime::l0::checked_mul_u64(nrBytes, static_cast<std::uint64_t>(paramR), &nrBytes)
        || !ofsl::runtime::l0::checked_mul_u64(nrBytes, static_cast<std::uint64_t>(paramP), &memoryBytes)
        || memoryBytes > OFSN_LIMIT_SCRYPT_MAX_MEMORY_BYTES_HARD_MAX) {
      // 参数超界统一按 INVALID_ARG (-2) 拒绝，避免误报资源耗尽
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    if (out_buf == nullptr && out_cap == 0) {
      *out_len = static_cast<std::uint64_t>(outByteLen);
      return;
    }
    if (out_cap < outByteLen) {
      *out_len = static_cast<std::uint64_t>(outByteLen);
      innerStatus = OFSN_ERR_BUFFER_TOO_SMALL;
      return;
    }

    auto family = Botan::PasswordHashFamily::create("Scrypt");
    if (!family) {
      innerStatus = OFSN_ERR_NOT_SUPPORTED;
      return;
    }
    auto scrypt = family->from_params(paramN, paramR, paramP);
    Botan::secure_vector<std::uint8_t> derived(outByteLen);
    scrypt->derive_key(derived.data(), derived.size(),
                       reinterpret_cast<const char*>(pw.data), pw.len,
                       salt.data, salt.len);
    std::memcpy(out_buf, derived.data(), derived.size());
    *out_len = static_cast<std::uint64_t>(derived.size());
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t pemEncode(const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payload_len,
                        std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  const auto argStatus = webcrypto::validateCarrierArgs(payload, payload_len, out_buf, out_cap, out_len);
  if (argStatus != OFSN_OK) return argStatus;
  const auto size = static_cast<std::size_t>(payload_len);

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    webcrypto::SliceView label{};
    webcrypto::SliceView body{};
    if (!webcrypto::readLenSlice(payload, size, 0U, label)) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    if (label.len == 0U || label.len > webcrypto::kMaxPemLabelLen) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    for (std::size_t i = 0; i < label.len; ++i) {
      if (!webcrypto::isValidPemLabelChar(static_cast<char>(label.data[i]))) {
        innerStatus = OFSN_ERR_INVALID_ARG;
        return;
      }
    }
    if (label.next > size || size - label.next < 4U) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    const std::uint32_t declaredDataLen = ofsl::ofstd::readU32Be(payload + label.next);
    if (declaredDataLen > webcrypto::kMaxPayloadBytes) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    if (!webcrypto::readLenSlice(payload, size, label.next, body) || body.next != size) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    if (body.len == 0U) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }
    const ofsl::ofstd::TextStorage labelStr(reinterpret_cast<const char*>(label.data), label.len);
    const auto pem = Botan::PEM_Code::encode(body.data, body.len, labelStr);
    if (pem.size() > webcrypto::kMaxPayloadBytes * 2U) {
      innerStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    innerStatus = webcrypto::writeTwoPhaseBytes(
        reinterpret_cast<const std::uint8_t*>(pem.data()), pem.size(), out_buf, out_cap, out_len);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t pemDecode(const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payload_len,
                        std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  const auto argStatus = webcrypto::validateCarrierArgs(payload, payload_len, out_buf, out_cap, out_len);
  if (argStatus != OFSN_OK) return argStatus;
  if (payload_len > webcrypto::kMaxPayloadBytes) return OFSN_ERR_INVALID_ARG;
  if (payload_len == 0U) return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::TextStorage label;
    Botan::secure_vector<std::uint8_t> der;
    if (!webcrypto::parsePemBlockStrict(payload, static_cast<std::size_t>(payload_len), label, der)) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }
    innerStatus = webcrypto::writeTwoPhaseBytes(der.data(), der.size(), out_buf, out_cap, out_len);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t derEncode(const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payload_len,
                        std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  const auto argStatus = webcrypto::validateCarrierArgs(payload, payload_len, out_buf, out_cap, out_len);
  if (argStatus != OFSN_OK) return argStatus;
  if (payload_len > webcrypto::kMaxPayloadBytes) return OFSN_ERR_INVALID_ARG;
  if (payload_len == 0U) return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto size = static_cast<std::size_t>(payload_len);
    Botan::secure_vector<std::uint8_t> derBuf;
    const std::uint8_t* derPtr = payload;
    std::size_t derLen = size;

    std::size_t ws = 0U;
    while (ws < size && webcrypto::isAsciiSpace(static_cast<char>(payload[ws]))) ++ws;
    if (size - ws >= 11U && std::memcmp(payload + ws, "-----BEGIN ", 11U) == 0) {
      ofsl::ofstd::TextStorage label;
      if (!webcrypto::parsePemBlockStrict(payload, size, label, derBuf)) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      derPtr = derBuf.data();
      derLen = derBuf.size();
    }

    if (!webcrypto::validateDerTree(derPtr, derLen, 0U)) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }
    Botan::BER_Decoder decoder(derPtr, derLen);
    const auto obj = decoder.get_next_object();
    decoder.verify_end();
    if (obj.is_a(Botan::ASN1_Type::NoObject, Botan::ASN1_Class::NoObject)) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }
    ofsl::ofstd::ValueStorage<std::uint8_t> encoded;
    Botan::DER_Encoder encoder(encoded);
    encoder.raw_bytes(derPtr, derLen);
    innerStatus = webcrypto::writeTwoPhaseBytes(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t derDecode(const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payload_len,
                        std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  const auto argStatus = webcrypto::validateCarrierArgs(payload, payload_len, out_buf, out_cap, out_len);
  if (argStatus != OFSN_OK) return argStatus;
  if (payload_len > webcrypto::kMaxPayloadBytes) return OFSN_ERR_INVALID_ARG;
  if (payload_len == 0U) return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto size = static_cast<std::size_t>(payload_len);
    if (!webcrypto::validateDerTree(payload, size, 0U)) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }
    Botan::BER_Decoder decoder(payload, size);
    const auto obj = decoder.get_next_object();
    decoder.verify_end();
    if (obj.is_a(Botan::ASN1_Type::NoObject, Botan::ASN1_Class::NoObject)) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }
    innerStatus = webcrypto::writeTwoPhaseBytes(payload, size, out_buf, out_cap, out_len);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t randomInt(std::int64_t min_inclusive, std::int64_t max_exclusive, std::int64_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  if (min_inclusive >= max_exclusive) return OFSN_ERR_INVALID_ARG;

  const std::uint64_t minU = static_cast<std::uint64_t>(min_inclusive);
  const std::uint64_t maxU = static_cast<std::uint64_t>(max_exclusive);
  const std::uint64_t range = maxU - minU;
  if (range == 1ULL) {
    *out_value = min_inclusive;
    return OFSN_OK;
  }

  // 无偏拒绝采样：阈值 = (2^64) % range，保证 [0, range) 完全等概率且支持全 int64 跨度。
  const std::uint64_t threshold = (0ULL - range) % range;
  std::uint8_t raw[8]{};
  while (true) {
    const auto rngStatus = ofsn_random_fill(raw, sizeof(raw));
    if (rngStatus != OFSN_OK) return rngStatus;
    std::uint64_t sample = 0ULL;
    for (std::size_t i = 0U; i < 8U; ++i) {
      sample = (sample << 8ULL) | static_cast<std::uint64_t>(raw[i]);
    }
    if (sample >= threshold) {
      const std::uint64_t offset = sample % range;
      *out_value = static_cast<std::int64_t>(minU + offset);
      return OFSN_OK;
    }
  }
}

ofsn_status_t randomFloat(double* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  std::uint8_t raw[8]{};
  const auto rngStatus = ofsn_random_fill(raw, sizeof(raw));
  if (rngStatus != OFSN_OK) return rngStatus;
  std::uint64_t bits = 0ULL;
  for (std::size_t i = 0U; i < 8U; ++i) {
    bits = (bits << 8ULL) | static_cast<std::uint64_t>(raw[i]);
  }
  const std::uint64_t mantissa = bits >> 11ULL;
  *out_value = static_cast<double>(mantissa) / 9007199254740992.0;
  return OFSN_OK;
}

ofsn_status_t uuidV4(std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap == 0) {
    *out_len = 36ULL;
    return OFSN_OK;
  }
  if (out_buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_cap < 36ULL) {
    *out_len = 36ULL;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  std::uint8_t bytes[16]{};
  const auto rngStatus = ofsn_random_fill(bytes, sizeof(bytes));
  if (rngStatus != OFSN_OK) return rngStatus;

  // 按 RFC 4122 / 9562 设置 version=4（0100）与 variant=10xx。
  bytes[6] = static_cast<std::uint8_t>((bytes[6] & 0x0FU) | 0x40U);
  bytes[8] = static_cast<std::uint8_t>((bytes[8] & 0x3FU) | 0x80U);

  constexpr char kHex[] = "0123456789abcdef";
  std::size_t outPos = 0U;
  for (std::size_t i = 0U; i < 16U; ++i) {
    if (i == 4U || i == 6U || i == 8U || i == 10U) {
      out_buf[outPos++] = static_cast<std::uint8_t>('-');
    }
    out_buf[outPos++] = static_cast<std::uint8_t>(kHex[(bytes[i] >> 4U) & 0x0FU]);
    out_buf[outPos++] = static_cast<std::uint8_t>(kHex[bytes[i] & 0x0FU]);
  }
  *out_len = 36ULL;
  return OFSN_OK;
}

}  // namespace ofsl::crypto_primitives
