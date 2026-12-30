// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// Crypto Native 基线与矩阵驱动：消费拆分后的 crypto_primitives/symmetric/asymmetric/stream Core 与 C ABI。
#include "../../crypto_stream/native/hash_stream_capi_suite.hpp"
#include "../../crypto_stream/native/hash_stream_core_suite.hpp"
#include "CryptoAsymmetric.hpp"
#include "CryptoPrimitives.hpp"
#include "CryptoSymmetric.hpp"
#include "crypto_asymmetric_core.h"
#include "crypto_primitives_core.h"
#include "crypto_symmetric_core.h"
#include "ofsn_context.h"
#include "ofsn_crypto_asymmetric.h"
#include "ofsn_crypto_primitives.h"
#include "ofsn_crypto_symmetric.h"

#include <charconv>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <iostream>
#include <span>
#include <string>
#include <string_view>
#include <vector>

using PrimCore = ofsl::crypto_primitives::CryptoPrimitivesCore;
using SymCore = ofsl::crypto_symmetric::CryptoSymmetricCore;
using AsymCore = ofsl::crypto_asymmetric::CryptoAsymmetricCore;

static_assert(sizeof(openfsn::crypto::hash::SHA256) > 0);
static_assert(sizeof(openfsn::crypto::symmetric::AES256GCM) > 0);
static_assert(sizeof(openfsn::crypto::asymmetric::Ed25519) > 0);

namespace {
std::vector<std::uint8_t> toBytes(const std::string& text) {
  return std::vector<std::uint8_t>(text.begin(), text.end());
}
const std::vector<std::uint8_t>& view(const std::vector<std::uint8_t>& data) {
  return data;
}
std::vector<std::uint8_t> concat(const std::vector<std::uint8_t>& a, const std::vector<std::uint8_t>& b) {
  std::vector<std::uint8_t> out(a);
  out.insert(out.end(), b.begin(), b.end());
  return out;
}
std::string toHex(const std::vector<std::uint8_t>& data) {
  static const char* digits = "0123456789abcdef";
  std::string out;
  out.reserve(data.size() * 2);
  for (const auto byte : data) {
    out.push_back(digits[(byte >> 4) & 0x0f]);
    out.push_back(digits[byte & 0x0f]);
  }
  return out;
}
std::vector<std::uint8_t> fromHex(const std::string& hex) {
  std::vector<std::uint8_t> out;
  out.reserve(hex.size() / 2);
  for (std::size_t i = 0; i + 1 < hex.size(); i += 2) {
    const auto byte = static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16));
    out.push_back(byte);
  }
  return out;
}

void runSha256CapiCase(const std::uint8_t* data, std::uint64_t dataLen,
                       const ofsn_context_t* context, const char* label,
                       const char* expectedHex, int& failures) {
  constexpr std::uint64_t digestLength = 32;
  std::uint64_t outLen = 0;
  auto status = ofsn_sha256(context, data, dataLen, nullptr, 0, &outLen);
  if (status != OFSN_OK || outLen != digestLength) {
    std::printf("FAIL: ofsn_sha256 %s probe status=%d out_len=%llu\n", label,
                static_cast<int>(status), static_cast<unsigned long long>(outLen));
    failures += 1;
    return;
  }

  std::vector<std::uint8_t> shortBuffer(digestLength - 1);
  outLen = 0;
  status = ofsn_sha256(context, data, dataLen, shortBuffer.data(), shortBuffer.size(), &outLen);
  if (status != OFSN_ERR_BUFFER_TOO_SMALL || outLen != digestLength) {
    std::printf("FAIL: ofsn_sha256 %s short-buffer status=%d out_len=%llu\n", label,
                static_cast<int>(status), static_cast<unsigned long long>(outLen));
    failures += 1;
    return;
  }

  std::vector<std::uint8_t> digest(digestLength);
  outLen = 0;
  status = ofsn_sha256(context, data, dataLen, digest.data(), digest.size(), &outLen);
  if (status != OFSN_OK || outLen != digestLength || digest != fromHex(expectedHex)) {
    std::printf("FAIL: ofsn_sha256 %s retry status=%d out_len=%llu digest=%s\n", label,
                static_cast<int>(status), static_cast<unsigned long long>(outLen), toHex(digest).c_str());
    failures += 1;
    return;
  }
  std::printf("OK: ofsn_sha256 %s probe/short-buffer/retry\n", label);
}

using CryptoBytes = std::vector<std::uint8_t>;
using PrimFn = CryptoBytes (PrimCore::*)(const CryptoBytes&) const;
using SymFn = CryptoBytes (SymCore::*)(const CryptoBytes&) const;
using AsymFn = CryptoBytes (AsymCore::*)(const CryptoBytes&) const;

struct MatrixBusinessError {
  int code;
  const char* name;
};

constexpr MatrixBusinessError kInvalidCiphertextError{
    OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT, "OFSN_CRYPTO_ERR_INVALID_CIPHERTEXT"};
constexpr MatrixBusinessError kInvalidKeyError{
    OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY, "OFSN_CRYPTO_ERR_INVALID_KEY"};
constexpr MatrixBusinessError kUnsupportedCurveError{
    OFSN_CRYPTO_ASYMMETRIC_ERR_UNSUPPORTED_CURVE, "OFSN_CRYPTO_ERR_UNSUPPORTED_CURVE"};
constexpr MatrixBusinessError kInvalidArgumentError{OFSN_ERR_INVALID_ARG, "OFSN_ERR_INVALID_ARG"};

const char* cryptoStatusName(ofsn_status_t status) {
  switch (status) {
    case OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT: return "OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT";
    case OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY: return "OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY";
    case OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_SIGNATURE: return "OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_SIGNATURE";
    case OFSN_CRYPTO_ASYMMETRIC_ERR_UNSUPPORTED_CURVE: return "OFSN_CRYPTO_ASYMMETRIC_ERR_UNSUPPORTED_CURVE";
    default: return ofsn_status_name_get(status);
  }
}

std::string escapeMatrixJson(const char* value) {
  static constexpr char kHex[] = "0123456789abcdef";
  std::string out;
  for (const auto ch : std::string_view{value == nullptr ? "" : value}) {
    switch (ch) {
      case '\\': out += "\\\\"; break;
      case '"': out += "\\\""; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default: {
        const auto byte = static_cast<unsigned char>(ch);
        if (byte < 0x20U) {
          out += "\\u00";
          out.push_back(kHex[(byte >> 4U) & 0x0fU]);
          out.push_back(kHex[byte & 0x0fU]);
        } else {
          out.push_back(ch);
        }
      }
    }
  }
  return out;
}

int emitMatrixStatusError(ofsn_status_t status, const char* message) {
  std::printf("{\"ok\":false,\"error\":{\"code\":%d,\"name\":\"%s\",\"module\":\"crypto\",\"message\":\"%s\"}}\n",
              static_cast<int>(status), cryptoStatusName(status),
              escapeMatrixJson(message != nullptr ? message : ofsn_status_message_get(status)).c_str());
  return 0;
}

using AnchorBytesFn = ofsn_status_t (*)(
    const ofsn_context_t*, const std::uint8_t*, std::uint64_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

bool dispatchAnchorBytes(const std::string& method, const CryptoBytes& input) {
  static const struct { const char* name; AnchorBytesFn fn; } kAnchorMethods[] = {
      {"blake2b256", &ofsl::crypto_primitives::blake2b256},
      {"blake2b512", &ofsl::crypto_primitives::blake2b512},
      {"scryptDerive", &ofsl::crypto_primitives::scryptDerive},
      {"pkcs8EncryptedEncode", &ofsl::crypto_primitives::pkcs8EncryptedEncode},
      {"pkcs8EncryptedDecode", &ofsl::crypto_primitives::pkcs8EncryptedDecode},
      {"pemEncode", &ofsl::crypto_primitives::pemEncode},
      {"pemDecode", &ofsl::crypto_primitives::pemDecode},
      {"derEncode", &ofsl::crypto_primitives::derEncode},
      {"derDecode", &ofsl::crypto_primitives::derDecode},
      {"jwkEncode", &ofsl::crypto_primitives::jwkEncode},
      {"jwkDecode", &ofsl::crypto_primitives::jwkDecode},
  };
  for (const auto& entry : kAnchorMethods) {
    if (method != entry.name) continue;
    std::uint64_t outLen = 0;
    auto status = entry.fn(nullptr, input.data(), static_cast<std::uint64_t>(input.size()), nullptr, 0, &outLen);
    if (status != OFSN_OK && status != OFSN_ERR_BUFFER_TOO_SMALL) {
      emitMatrixStatusError(status, nullptr);
      return true;
    }
    CryptoBytes out(static_cast<std::size_t>(outLen));
    status = entry.fn(nullptr, input.data(), static_cast<std::uint64_t>(input.size()),
                      out.data(), static_cast<std::uint64_t>(out.size()), &outLen);
    if (status != OFSN_OK) {
      emitMatrixStatusError(status, nullptr);
      return true;
    }
    out.resize(static_cast<std::size_t>(outLen));
    std::printf("{\"ok\":true,\"bytes\":\"%s\"}\n", toHex(out).c_str());
    return true;
  }
  return false;
}

bool parseI64ArgToken(std::string_view token, std::int64_t& out) {
  const auto tagPos = token.find("\"$ofslI64\":\"");
  std::string_view numText;
  if (tagPos != std::string_view::npos) {
    const auto start = tagPos + 12U;
    const auto end = token.find('"', start);
    if (end == std::string_view::npos) return false;
    numText = token.substr(start, end - start);
  } else {
    numText = token;
  }
  const auto res = std::from_chars(numText.data(), numText.data() + numText.size(), out);
  return res.ec == std::errc{} && res.ptr == numText.data() + numText.size();
}

int dispatchTypedArgsMatrix(const std::string& method, const std::string& line) {
  if (method == "randomInt") {
    const auto argsPos = line.find("\"args\":[");
    if (argsPos == std::string::npos) return emitMatrixStatusError(OFSN_ERR_INVALID_ARG, "missing args");
    const auto arrStart = argsPos + 8U;
    const auto arrEnd = line.find(']', arrStart);
    if (arrEnd == std::string::npos) return emitMatrixStatusError(OFSN_ERR_INVALID_ARG, "bad args");
    const std::string_view arr(line.data() + arrStart, arrEnd - arrStart);
    const auto sep = arr.find("},{");
    std::string_view firstTok;
    std::string_view secondTok;
    if (sep != std::string::npos) {
      firstTok = arr.substr(0, sep + 1U);
      secondTok = arr.substr(sep + 2U);
    } else {
      const auto comma = arr.find(',');
      if (comma == std::string::npos) return emitMatrixStatusError(OFSN_ERR_INVALID_ARG, "missing args");
      firstTok = arr.substr(0, comma);
      secondTok = arr.substr(comma + 1U);
    }
    std::int64_t minV = 0;
    std::int64_t maxV = 0;
    if (!parseI64ArgToken(firstTok, minV) || !parseI64ArgToken(secondTok, maxV)) {
      return emitMatrixStatusError(OFSN_ERR_INVALID_ARG, "invalid int64 arg");
    }
    std::int64_t outVal = 0;
    const auto status = ofsl::crypto_primitives::randomInt(minV, maxV, &outVal);
    if (status != OFSN_OK) return emitMatrixStatusError(status, nullptr);
    std::printf("{\"ok\":true,\"value\":{\"$ofslI64\":\"%lld\"}}\n", static_cast<long long>(outVal));
    return 0;
  }
  if (method == "randomFloat") {
    double outVal = 0.0;
    const auto status = ofsl::crypto_primitives::randomFloat(&outVal);
    if (status != OFSN_OK) return emitMatrixStatusError(status, nullptr);
    char buf[64]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), outVal);
    const std::string numStr = res.ec == std::errc{} ? std::string(buf, res.ptr) : std::to_string(outVal);
    std::printf("{\"ok\":true,\"value\":%s}\n", numStr.c_str());
    return 0;
  }
  if (method == "uuidV4") {
    std::uint64_t len = 0;
    auto status = ofsl::crypto_primitives::uuidV4(nullptr, 0, &len);
    if (status != OFSN_OK && status != OFSN_ERR_BUFFER_TOO_SMALL) return emitMatrixStatusError(status, nullptr);
    std::string uuid(static_cast<std::size_t>(len), '\0');
    status = ofsl::crypto_primitives::uuidV4(reinterpret_cast<std::uint8_t*>(uuid.data()), uuid.size(), &len);
    if (status != OFSN_OK) return emitMatrixStatusError(status, nullptr);
    uuid.resize(static_cast<std::size_t>(len));
    std::printf("{\"ok\":true,\"value\":\"%s\"}\n", escapeMatrixJson(uuid.c_str()).c_str());
    return 0;
  }
  return emitMatrixStatusError(OFSN_ERR_INVALID_ARG, "unknown method");
}

int emitMatrixBusinessError(const MatrixBusinessError& error, const std::exception& exception) {
  std::printf("{\"ok\":false,\"error\":{\"code\":%d,\"name\":\"%s\",\"module\":\"crypto\",\"message\":\"%s\"}}\n",
              error.code, error.name, escapeMatrixJson(exception.what()).c_str());
  return 0;
}

bool dispatchMatrixInvoke(const PrimCore& prim, const SymCore& sym, const AsymCore& asym,
                          const std::string& method, const CryptoBytes& input) {
  static const struct { const char* name; PrimFn fn; } kPrimMethods[] = {
      {"sha256", &PrimCore::sha256},
      {"sha1Legacy", &PrimCore::sha1Legacy},
      {"sha224", &PrimCore::sha224},
      {"sha384", &PrimCore::sha384},
      {"sha512", &PrimCore::sha512},
      {"md5Legacy", &PrimCore::md5Legacy},
      {"ripemd160Legacy", &PrimCore::ripemd160Legacy},
      {"fipsSha3224", &PrimCore::fipsSha3224},
      {"fipsSha3256", &PrimCore::fipsSha3256},
      {"fipsSha3384", &PrimCore::fipsSha3384},
      {"fipsSha3512", &PrimCore::fipsSha3512},
      {"keccak256", &PrimCore::keccak256},
      {"hmacSha256", &PrimCore::hmacSha256},
      {"hmacSha512", &PrimCore::hmacSha512},
      {"cmacAes128", &PrimCore::cmacAes128},
      {"cmacAes256", &PrimCore::cmacAes256},
      {"poly1305Mac", &PrimCore::poly1305Mac},
      {"hkdfSha256", &PrimCore::hkdfSha256},
      {"hkdfSha512", &PrimCore::hkdfSha512},
      {"pbkdf2Sha256", &PrimCore::pbkdf2Sha256},
      {"pbkdf2Sha512", &PrimCore::pbkdf2Sha512},
      {"argon2idDerive", &PrimCore::argon2idDerive},
      {"constantTimeEqual", &PrimCore::constantTimeEqual},
  };
  for (const auto& entry : kPrimMethods) {
    if (method == entry.name) {
      const auto out = std::invoke(entry.fn, prim, view(input));
      std::printf("{\"ok\":true,\"bytes\":\"%s\"}\n", toHex(out).c_str());
      return true;
    }
  }
  static const struct { const char* name; SymFn fn; } kSymMethods[] = {
      {"aes256GcmEncrypt", &SymCore::aes256GcmEncrypt},
      {"aes256GcmDecrypt", &SymCore::aes256GcmDecrypt},
      {"aes256CbcEncrypt", &SymCore::aes256CbcEncrypt},
      {"aes256CbcDecrypt", &SymCore::aes256CbcDecrypt},
      {"aes128GcmEncrypt", &SymCore::aes128GcmEncrypt},
      {"aes128GcmDecrypt", &SymCore::aes128GcmDecrypt},
      {"aes128CbcEncrypt", &SymCore::aes128CbcEncrypt},
      {"aes128CbcDecrypt", &SymCore::aes128CbcDecrypt},
      {"aes192GcmEncrypt", &SymCore::aes192GcmEncrypt},
      {"aes192GcmDecrypt", &SymCore::aes192GcmDecrypt},
      {"aes192CbcEncrypt", &SymCore::aes192CbcEncrypt},
      {"aes192CbcDecrypt", &SymCore::aes192CbcDecrypt},
      {"aes128CtrCrypt", &SymCore::aes128CtrCrypt},
      {"aes256CtrCrypt", &SymCore::aes256CtrCrypt},
      {"aes128CcmEncrypt", &SymCore::aes128CcmEncrypt},
      {"aes128CcmDecrypt", &SymCore::aes128CcmDecrypt},
      {"aes256CcmEncrypt", &SymCore::aes256CcmEncrypt},
      {"aes256CcmDecrypt", &SymCore::aes256CcmDecrypt},
      {"chacha20Crypt", &SymCore::chacha20Crypt},
      {"chacha20Poly1305Encrypt", &SymCore::chacha20Poly1305Encrypt},
      {"chacha20Poly1305Decrypt", &SymCore::chacha20Poly1305Decrypt},
  };
  for (const auto& entry : kSymMethods) {
    if (method == entry.name) {
      const auto out = std::invoke(entry.fn, sym, view(input));
      std::printf("{\"ok\":true,\"bytes\":\"%s\"}\n", toHex(out).c_str());
      return true;
    }
  }
  static const struct { const char* name; AsymFn fn; } kAsymMethods[] = {
      {"rsaGenerateKeyPair", &AsymCore::rsaGenerateKeyPair},
      {"rsaOaepEncrypt", &AsymCore::rsaOaepEncrypt},
      {"rsaOaepDecrypt", &AsymCore::rsaOaepDecrypt},
      {"rsaPkcs1v15Encrypt", &AsymCore::rsaPkcs1v15Encrypt},
      {"rsaPkcs1v15Decrypt", &AsymCore::rsaPkcs1v15Decrypt},
      {"rsaPkcs1v15Sign", &AsymCore::rsaPkcs1v15Sign},
      {"rsaPkcs1v15Verify", &AsymCore::rsaPkcs1v15Verify},
      {"rsaPssSign", &AsymCore::rsaPssSign},
      {"rsaPssVerify", &AsymCore::rsaPssVerify},
      {"ecGenerateKeyPair", &AsymCore::ecGenerateKeyPair},
      {"ecdsaSign", &AsymCore::ecdsaSign},
      {"ecdsaVerify", &AsymCore::ecdsaVerify},
      {"ecdhDeriveSharedSecret", &AsymCore::ecdhDeriveSharedSecret},
      {"ed25519GenerateKeyPair", &AsymCore::ed25519GenerateKeyPair},
      {"ed25519PublicFromPrivate", &AsymCore::ed25519PublicFromPrivate},
      {"ed25519Sign", &AsymCore::ed25519Sign},
      {"ed25519Verify", &AsymCore::ed25519Verify},
      {"x25519GenerateKeyPair", &AsymCore::x25519GenerateKeyPair},
      {"x25519DeriveSharedSecret", &AsymCore::x25519DeriveSharedSecret},
      {"eciesEncrypt", &AsymCore::eciesEncrypt},
      {"eciesDecrypt", &AsymCore::eciesDecrypt},
  };
  for (const auto& entry : kAsymMethods) {
    if (method == entry.name) {
      const auto out = std::invoke(entry.fn, asym, view(input));
      std::printf("{\"ok\":true,\"bytes\":\"%s\"}\n", toHex(out).c_str());
      return true;
    }
  }
  if (dispatchAnchorBytes(method, input)) return true;
  std::printf("{\"ok\":false,\"error\":{\"code\":-2,\"name\":\"OFSN_ERR_INVALID_ARG\",\"module\":\"crypto\",\"message\":\"unknown method\"}}\n");
  return false;
}

int runMatrixMode() {
  std::string line;
  if (!std::getline(std::cin, line) || line.empty()) {
    std::printf("{\"ok\":false,\"error\":{\"code\":-2,\"name\":\"OFSN_ERR_INVALID_ARG\",\"module\":\"crypto\",\"message\":\"empty request\"}}\n");
    return 1;
  }
  const auto methodKey = std::string{"\"method\":\""};
  const auto methodPos = line.find(methodKey);
  if (methodPos == std::string::npos) {
    std::printf("{\"ok\":false,\"error\":{\"code\":-2,\"name\":\"OFSN_ERR_INVALID_ARG\",\"module\":\"crypto\",\"message\":\"bad json\"}}\n");
    return 1;
  }
  const auto methodStart = methodPos + methodKey.size();
  const auto methodEnd = line.find('"', methodStart);
  if (methodEnd == std::string::npos) {
    std::printf("{\"ok\":false,\"error\":{\"code\":-2,\"name\":\"OFSN_ERR_INVALID_ARG\",\"module\":\"crypto\",\"message\":\"bad json\"}}\n");
    return 1;
  }
  const std::string method = line.substr(methodStart, methodEnd - methodStart);
  if (line.find("\"inputKind\":\"ofsl.matrix.typedArgs.v1\"") != std::string::npos) {
    return dispatchTypedArgsMatrix(method, line);
  }
  const auto inputKey = std::string{"\"input\":\""};
  const auto inputPos = line.find(inputKey);
  if (inputPos == std::string::npos) {
    std::printf("{\"ok\":false,\"error\":{\"code\":-2,\"name\":\"OFSN_ERR_INVALID_ARG\",\"module\":\"crypto\",\"message\":\"bad json\"}}\n");
    return 1;
  }
  const auto inputStart = inputPos + inputKey.size();
  const auto inputEnd = line.find('"', inputStart);
  const std::string inputHex = line.substr(inputStart, inputEnd - inputStart);
  try {
    PrimCore prim;
    SymCore sym;
    AsymCore asym;
    dispatchMatrixInvoke(prim, sym, asym, method, fromHex(inputHex));
    return 0;
  } catch (const ofsl::crypto_primitives::InvalidCiphertext& err) {
    return emitMatrixBusinessError(kInvalidCiphertextError, err);
  } catch (const ofsl::crypto_symmetric::InvalidCiphertext& err) {
    return emitMatrixBusinessError(kInvalidCiphertextError, err);
  } catch (const ofsl::crypto_asymmetric::InvalidCiphertext& err) {
    return emitMatrixBusinessError(kInvalidCiphertextError, err);
  } catch (const ofsl::crypto_primitives::InvalidKey& err) {
    return emitMatrixBusinessError(kInvalidKeyError, err);
  } catch (const ofsl::crypto_symmetric::InvalidKey& err) {
    return emitMatrixBusinessError(kInvalidKeyError, err);
  } catch (const ofsl::crypto_asymmetric::InvalidKey& err) {
    return emitMatrixBusinessError(kInvalidKeyError, err);
  } catch (const ofsl::crypto_asymmetric::UnsupportedCurve& err) {
    return emitMatrixBusinessError(kUnsupportedCurveError, err);
  } catch (const std::invalid_argument& err) {
    return emitMatrixBusinessError(kInvalidArgumentError, err);
  } catch (const std::exception& err) {
    std::printf("{\"ok\":false,\"error\":{\"code\":-999,\"name\":\"OFSN_ERR_INTERNAL\",\"module\":\"crypto\",\"message\":\"%s\"}}\n",
                err.what());
    return 1;
  }
}
}  // namespace

int main(int argc, char** argv) {
  if (argc >= 2 && std::string(argv[1]) == "--matrix") {
    return runMatrixMode();
  }

  int failures = 0;
  failures += hash_stream_tests::runHashStreamCoreSuite();
  failures += hash_stream_capi_tests::runHashStreamCapiSuite();
  constexpr char noPermissions[] = "[]";
  ofsn_context_t* deniedContext = nullptr;
  auto contextStatus = ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(noPermissions), sizeof(noPermissions) - 1,
      &deniedContext);
  if (contextStatus != OFSN_OK || deniedContext == nullptr) {
    std::printf("失败：创建 SHA256 无权限上下文，状态=%d\n", static_cast<int>(contextStatus));
    failures += 1;
  } else {
    constexpr std::uint8_t deniedInput[] = {'a'};
    std::uint8_t deniedOutput[32]{};
    std::uint64_t deniedLength = 0;
    const auto deniedStatus = ofsn_sha256(deniedContext, deniedInput, sizeof(deniedInput),
                                          deniedOutput, sizeof(deniedOutput), &deniedLength);
    if (deniedStatus != OFSN_ERR_PERMISSION_DENIED) {
      std::printf("失败：SHA256 无授权时状态=%d\n", static_cast<int>(deniedStatus));
      failures += 1;
    } else {
      std::printf("通过：SHA256 无授权时拒绝访问\n");
    }
  }
  if (deniedContext != nullptr && ofsn_context_destroy(deniedContext) != OFSN_OK) {
    std::printf("失败：销毁 SHA256 无权限上下文\n");
    failures += 1;
  }

  constexpr char sha256Permissions[] = "[\"crypto_primitives.sha256\"]";
  ofsn_context_t* sha256Context = nullptr;
  contextStatus = ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(sha256Permissions), sizeof(sha256Permissions) - 1,
      &sha256Context);
  if (contextStatus != OFSN_OK || sha256Context == nullptr) {
    std::printf("失败：创建 SHA256 授权上下文，状态=%d\n", static_cast<int>(contextStatus));
    failures += 1;
  } else {
    runSha256CapiCase(nullptr, 0, sha256Context, "empty",
                      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", failures);
  }
  constexpr std::uint8_t abc[] = {'a', 'b', 'c'};
  if (sha256Context != nullptr) {
    runSha256CapiCase(abc, sizeof(abc), sha256Context, "abc",
                      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", failures);
    if (ofsn_context_destroy(sha256Context) != OFSN_OK) {
      std::printf("失败：销毁 SHA256 授权上下文\n");
      failures += 1;
    }
  }
  try {
    SymCore sym;

    const auto key = toBytes("kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk");
    const auto plaintext = toBytes("openfsn-\xE4\xB8\xAD\xE6\x96\x87");
    const auto encryptPayload = concat(key, plaintext);
    const auto ciphertext = sym.aes256GcmEncrypt(view(encryptPayload));
    if (ciphertext.size() != 12 + plaintext.size() + 16) {
      std::printf("FAIL: ciphertext length mismatch\n");
      failures += 1;
    }
    if (ciphertext == plaintext) {
      std::printf("FAIL: ciphertext equals plaintext\n");
      failures += 1;
    }
    const auto decryptPayload = concat(key, ciphertext);
    const auto recovered = sym.aes256GcmDecrypt(view(decryptPayload));
    if (recovered != plaintext) {
      std::printf("FAIL: roundtrip mismatch\n");
      failures += 1;
    } else {
      std::printf("OK: roundtrip(non-empty) len=%zu\n", ciphertext.size());
    }

    const auto emptyCipher = sym.aes256GcmEncrypt(view(key));
    const auto emptyDecryptPayload = concat(key, emptyCipher);
    const auto emptyBack = sym.aes256GcmDecrypt(view(emptyDecryptPayload));
    if (!emptyBack.empty()) {
      std::printf("FAIL: empty roundtrip not empty\n");
      failures += 1;
    } else {
      std::printf("OK: roundtrip(empty) cipher_len=%zu\n", emptyCipher.size());
    }

    try {
      const std::vector<std::uint8_t> bad = {1, 2, 3};
      const auto badPayload = concat(key, bad);
      (void)sym.aes256GcmDecrypt(view(badPayload));
      std::printf("FAIL: invalid ciphertext did not throw\n");
      failures += 1;
    } catch (const ofsl::crypto_symmetric::InvalidCiphertext&) {
      std::printf("OK: invalid ciphertext code=%d name=OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT\n",
                  OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT);
    }
  } catch (const std::exception& err) {
    std::printf("FATAL: %s\n", err.what());
    return 2;
  }

  if (failures == 0) {
    std::printf("CRYPTO_CORE_BASELINE=passed\n");
    std::printf("CRYPTO_V2_SDK_PENDING_COMPILE=passed\n");
  }
  std::printf(failures == 0 ? "ALL CRYPTO NATIVE BASELINE CHECKS PASSED\n" : "CRYPTO NATIVE BASELINE CHECKS FAILED (%d)\n", failures);
  return failures == 0 ? 0 : 1;
}
