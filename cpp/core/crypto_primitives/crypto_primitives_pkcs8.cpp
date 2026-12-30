// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_primitives 扩展核心实现（part 2）：DER 密钥预校验与加密 PKCS#8。

#include "crypto_primitives_internal.h"

#include "ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../ofstd/ofstd_binary.h"

#include <botan/asn1_obj.h>
#include <botan/bigint.h>
#include <botan/block_cipher.h>
#include <botan/data_src.h>
#include <botan/ec_group.h>
#include <botan/mem_ops.h>
#include <botan/numthry.h>
#include <botan/pkcs8.h>
#include <botan/pwdhash.h>
#include <botan/rsa.h>

#include <cstring>
#include <memory>

namespace ofsl::crypto_primitives {
namespace {

constexpr std::size_t kMaxPasswordBytes = 4096U;
constexpr std::size_t kPkcs8Pbkdf2Iterations =
    static_cast<std::size_t>(OFSN_LIMIT_PBKDF2_ITERATIONS_CRYPTO_PKCS8_DEFAULT);
constexpr std::size_t kMaxPbkdf2Iterations =
    static_cast<std::size_t>(OFSN_LIMIT_PBKDF2_ITERATIONS_HARD_MAX);

struct PassphraseScrubGuard {
  ofsl::ofstd::TextStorage& text;
  explicit PassphraseScrubGuard(ofsl::ofstd::TextStorage& target) noexcept : text(target) {}
  ~PassphraseScrubGuard() {
    if (!text.empty()) {
      Botan::secure_scrub_memory(text.data(), text.size());
    }
  }
  PassphraseScrubGuard(const PassphraseScrubGuard&) = delete;
  PassphraseScrubGuard& operator=(const PassphraseScrubGuard&) = delete;
};

constexpr std::uint8_t kOidRsa[] = {0x2AU, 0x86U, 0x48U, 0x86U, 0xF7U, 0x0DU, 0x01U, 0x01U, 0x01U};
constexpr std::uint8_t kOidEcPublicKey[] = {0x2AU, 0x86U, 0x48U, 0xCEU, 0x3DU, 0x02U, 0x01U};
constexpr std::uint8_t kOidEd25519[] = {0x2BU, 0x65U, 0x70U};
constexpr std::uint8_t kOidX25519[] = {0x2BU, 0x65U, 0x6EU};

constexpr std::uint8_t kOidSecp256r1[] = {0x2AU, 0x86U, 0x48U, 0xCEU, 0x3DU, 0x03U, 0x01U, 0x07U};
constexpr std::uint8_t kOidSecp384r1[] = {0x2BU, 0x81U, 0x04U, 0x00U, 0x22U};
constexpr std::uint8_t kOidSecp521r1[] = {0x2BU, 0x81U, 0x04U, 0x00U, 0x23U};
constexpr std::uint8_t kOidSecp256k1[] = {0x2BU, 0x81U, 0x04U, 0x00U, 0x0AU};

constexpr std::uint8_t kOidPbes2[] = {0x2AU, 0x86U, 0x48U, 0x86U, 0xF7U, 0x0DU, 0x01U, 0x05U, 0x0DU};
constexpr std::uint8_t kOidPbkdf2[] = {0x2AU, 0x86U, 0x48U, 0x86U, 0xF7U, 0x0DU, 0x01U, 0x05U, 0x0CU};
constexpr std::uint8_t kOidScrypt[] = {0x2BU, 0x06U, 0x01U, 0x04U, 0x01U, 0xDAU, 0x47U, 0x04U, 0x0BU};

constexpr std::uint8_t kOidHmacSha1[] = {0x2AU, 0x86U, 0x48U, 0x86U, 0xF7U, 0x0DU, 0x02U, 0x07U};
constexpr std::uint8_t kOidHmacSha224[] = {0x2AU, 0x86U, 0x48U, 0x86U, 0xF7U, 0x0DU, 0x02U, 0x08U};
constexpr std::uint8_t kOidHmacSha256[] = {0x2AU, 0x86U, 0x48U, 0x86U, 0xF7U, 0x0DU, 0x02U, 0x09U};
constexpr std::uint8_t kOidHmacSha384[] = {0x2AU, 0x86U, 0x48U, 0x86U, 0xF7U, 0x0DU, 0x02U, 0x0AU};
constexpr std::uint8_t kOidHmacSha512[] = {0x2AU, 0x86U, 0x48U, 0x86U, 0xF7U, 0x0DU, 0x02U, 0x0BU};

constexpr std::uint8_t kOidAes128Cbc[] = {0x60U, 0x86U, 0x48U, 0x01U, 0x65U, 0x03U, 0x04U, 0x01U, 0x02U};
constexpr std::uint8_t kOidAes192Cbc[] = {0x60U, 0x86U, 0x48U, 0x01U, 0x65U, 0x03U, 0x04U, 0x01U, 0x16U};
constexpr std::uint8_t kOidAes256Cbc[] = {0x60U, 0x86U, 0x48U, 0x01U, 0x65U, 0x03U, 0x04U, 0x01U, 0x2AU};

template <std::size_t N>
bool oidEquals(const webcrypto::DerTlvView& node, const std::uint8_t (&expected)[N]) {
  return node.tag == 0x06U && node.contentLen == N && std::memcmp(node.content, expected, N) == 0;
}

bool loadValidatedPrivateKey(const std::uint8_t* raw, std::size_t len,
                             std::unique_ptr<Botan::Private_Key>& outKey) {
  Botan::secure_vector<std::uint8_t> pemDecoded;
  const std::uint8_t* der = raw;
  std::size_t derLen = len;

  std::size_t ws = 0U;
  while (ws < len && (raw[ws] == ' ' || raw[ws] == '\t' || raw[ws] == '\r' || raw[ws] == '\n')) ++ws;
  if (len - ws >= 11U && std::memcmp(raw + ws, "-----BEGIN ", 11U) == 0) {
    ofsl::ofstd::TextStorage label;
    if (!webcrypto::parsePemBlockStrict(raw, len, label, pemDecoded)) return false;
    if (label != "PRIVATE KEY" && label != "RSA PRIVATE KEY") return false;
    der = pemDecoded.data();
    derLen = pemDecoded.size();
  }

  if (webcrypto::validatePkcs8PrivateInfoDer(der, derLen)) {
    Botan::DataSource_Memory ds(der, derLen);
    outKey = Botan::PKCS8::load_key(ds);
    return outKey != nullptr;
  }
  if (webcrypto::validateRsaPrivateDer(der, derLen)) {
    const Botan::secure_vector<std::uint8_t> rsaBits(der, der + derLen);
    outKey = std::make_unique<Botan::RSA_PrivateKey>(
        Botan::AlgorithmIdentifier("RSA", Botan::AlgorithmIdentifier::USE_NULL_PARAM),
        rsaBits);
    return outKey != nullptr;
  }
  return false;
}

bool constantTimePkcs7Unpad(const Botan::secure_vector<std::uint8_t>& buf,
                            Botan::secure_vector<std::uint8_t>& outPlain) {
  if (buf.empty() || (buf.size() % 16U) != 0U) return false;
  const std::uint8_t pad = buf.back();
  std::uint8_t bad = (pad == 0U || pad > 16U) ? 1U : 0U;
  const std::size_t checkLen = buf.size();
  for (std::size_t i = 0U; i < 16U; ++i) {
    const std::uint8_t inPad = (i < pad) ? 1U : 0U;
    const std::uint8_t byte = buf[checkLen - 1U - i];
    bad |= static_cast<std::uint8_t>(inPad & ((byte ^ pad) != 0U ? 1U : 0U));
  }
  if (bad != 0U) return false;
  outPlain.assign(buf.begin(), buf.end() - static_cast<std::ptrdiff_t>(pad));
  return true;
}

ofsn_status_t verifyPbes2AndDecrypt(const std::uint8_t* encDer,
                                    std::size_t encDerLen,
                                    const char* passPtr,
                                    std::size_t passLen,
                                    Botan::secure_vector<std::uint8_t>& outDecrypted) {
  if (!webcrypto::validateDerTree(encDer, encDerLen, 0U)) return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  webcrypto::DerTlvView root{};
  if (!webcrypto::parseDerTlv(encDer, encDerLen, root) || root.tag != 0x30U || root.totalLen != encDerLen) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }
  webcrypto::DerTlvView pbeAlgSeq{};
  webcrypto::DerTlvView encOct{};
  if (!webcrypto::parseDerTlv(root.content, root.contentLen, pbeAlgSeq) || pbeAlgSeq.tag != 0x30U) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }
  if (!webcrypto::parseDerTlv(root.content + pbeAlgSeq.totalLen, root.contentLen - pbeAlgSeq.totalLen, encOct)
      || pbeAlgSeq.totalLen + encOct.totalLen != root.contentLen || encOct.tag != 0x04U) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }

  webcrypto::DerTlvView pbeOid{};
  webcrypto::DerTlvView pbes2Params{};
  if (!webcrypto::parseDerTlv(pbeAlgSeq.content, pbeAlgSeq.contentLen, pbeOid) || !oidEquals(pbeOid, kOidPbes2)) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }
  if (!webcrypto::parseDerTlv(pbeAlgSeq.content + pbeOid.totalLen, pbeAlgSeq.contentLen - pbeOid.totalLen, pbes2Params)
      || pbeOid.totalLen + pbes2Params.totalLen != pbeAlgSeq.contentLen || pbes2Params.tag != 0x30U) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }

  webcrypto::DerTlvView kdfSeq{};
  webcrypto::DerTlvView cipherSeq{};
  if (!webcrypto::parseDerTlv(pbes2Params.content, pbes2Params.contentLen, kdfSeq) || kdfSeq.tag != 0x30U) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }
  if (!webcrypto::parseDerTlv(pbes2Params.content + kdfSeq.totalLen, pbes2Params.contentLen - kdfSeq.totalLen, cipherSeq)
      || kdfSeq.totalLen + cipherSeq.totalLen != pbes2Params.contentLen || cipherSeq.tag != 0x30U) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }

  webcrypto::DerTlvView cipherOid{};
  webcrypto::DerTlvView ivOct{};
  if (!webcrypto::parseDerTlv(cipherSeq.content, cipherSeq.contentLen, cipherOid)) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }
  if (!webcrypto::parseDerTlv(cipherSeq.content + cipherOid.totalLen, cipherSeq.contentLen - cipherOid.totalLen, ivOct)
      || cipherOid.totalLen + ivOct.totalLen != cipherSeq.contentLen || ivOct.tag != 0x04U || ivOct.contentLen != 16U) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }
  const char* blockName = nullptr;
  std::size_t keyLen = 0U;
  if (oidEquals(cipherOid, kOidAes128Cbc)) { blockName = "AES-128"; keyLen = 16U; }
  else if (oidEquals(cipherOid, kOidAes192Cbc)) { blockName = "AES-192"; keyLen = 24U; }
  else if (oidEquals(cipherOid, kOidAes256Cbc)) { blockName = "AES-256"; keyLen = 32U; }
  else return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;

  if (encOct.contentLen == 0U || (encOct.contentLen % 16U) != 0U) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT;
  }

  webcrypto::DerTlvView kdfOid{};
  webcrypto::DerTlvView kdfParams{};
  if (!webcrypto::parseDerTlv(kdfSeq.content, kdfSeq.contentLen, kdfOid)) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }
  if (!webcrypto::parseDerTlv(kdfSeq.content + kdfOid.totalLen, kdfSeq.contentLen - kdfOid.totalLen, kdfParams)
      || kdfOid.totalLen + kdfParams.totalLen != kdfSeq.contentLen || kdfParams.tag != 0x30U) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }

  Botan::secure_vector<std::uint8_t> symKey(keyLen);
  if (oidEquals(kdfOid, kOidPbkdf2)) {
    webcrypto::DerTlvView saltOct{};
    webcrypto::DerTlvView iterNode{};
    std::size_t off = 0U;
    if (!webcrypto::parseDerTlv(kdfParams.content, kdfParams.contentLen, saltOct) || saltOct.tag != 0x04U) {
      return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
    }
    off += saltOct.totalLen;
    if (!webcrypto::parseDerTlv(kdfParams.content + off, kdfParams.contentLen - off, iterNode)) {
      return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
    }
    off += iterNode.totalLen;
    std::size_t iterations = 0U;
    if (!webcrypto::decodePositiveDerUint(iterNode, iterations) || iterations == 0U || saltOct.contentLen < 8U) {
      return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
    }
    if (iterations > kMaxPbkdf2Iterations) {
      return OFSN_ERR_INVALID_ARG;
    }
    const char* famName = "PBKDF2(HMAC(SHA-1))";
    if (off < kdfParams.contentLen) {
      webcrypto::DerTlvView next{};
      if (!webcrypto::parseDerTlv(kdfParams.content + off, kdfParams.contentLen - off, next)) {
        return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      }
      if (next.tag == 0x02U) {
        std::size_t optKeyLen = 0U;
        if (!webcrypto::decodePositiveDerUint(next, optKeyLen) || (optKeyLen != 0U && optKeyLen != keyLen)) {
          return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        }
        off += next.totalLen;
      }
      if (off < kdfParams.contentLen) {
        webcrypto::DerTlvView prfSeq{};
        if (!webcrypto::parseDerTlv(kdfParams.content + off, kdfParams.contentLen - off, prfSeq)
            || prfSeq.tag != 0x30U || off + prfSeq.totalLen != kdfParams.contentLen) {
          return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        }
        webcrypto::DerTlvView prfOid{};
        if (!webcrypto::parseDerTlv(prfSeq.content, prfSeq.contentLen, prfOid)) {
          return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        }
        if (oidEquals(prfOid, kOidHmacSha1)) famName = "PBKDF2(HMAC(SHA-1))";
        else if (oidEquals(prfOid, kOidHmacSha224)) famName = "PBKDF2(HMAC(SHA-224))";
        else if (oidEquals(prfOid, kOidHmacSha256)) famName = "PBKDF2(HMAC(SHA-256))";
        else if (oidEquals(prfOid, kOidHmacSha384)) famName = "PBKDF2(HMAC(SHA-384))";
        else if (oidEquals(prfOid, kOidHmacSha512)) famName = "PBKDF2(HMAC(SHA-512))";
        else return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      }
    }
    auto fam = Botan::PasswordHashFamily::create(famName);
    if (!fam) return OFSN_ERR_NOT_SUPPORTED;
    auto pbkdf = fam->from_params(iterations);
    pbkdf->derive_key(symKey.data(), symKey.size(), passPtr, passLen, saltOct.content, saltOct.contentLen);
  } else if (oidEquals(kdfOid, kOidScrypt)) {
    webcrypto::DerTlvView saltOct{};
    webcrypto::DerTlvView nNode{};
    webcrypto::DerTlvView rNode{};
    webcrypto::DerTlvView pNode{};
    std::size_t off = 0U;
    if (!webcrypto::parseDerTlv(kdfParams.content, kdfParams.contentLen, saltOct) || saltOct.tag != 0x04U) {
      return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
    }
    off += saltOct.totalLen;
    if (!webcrypto::parseDerTlv(kdfParams.content + off, kdfParams.contentLen - off, nNode)) {
      return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
    }
    off += nNode.totalLen;
    if (!webcrypto::parseDerTlv(kdfParams.content + off, kdfParams.contentLen - off, rNode)) {
      return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
    }
    off += rNode.totalLen;
    if (!webcrypto::parseDerTlv(kdfParams.content + off, kdfParams.contentLen - off, pNode)) {
      return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
    }
    off += pNode.totalLen;
    std::size_t nVal = 0U;
    std::size_t rVal = 0U;
    std::size_t pVal = 0U;
    if (!webcrypto::decodePositiveDerUint(nNode, nVal)
        || !webcrypto::decodePositiveDerUint(rNode, rVal)
        || !webcrypto::decodePositiveDerUint(pNode, pVal)) {
      return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
    }
    if (nVal < 2U
        || static_cast<std::uint64_t>(nVal) < OFSN_LIMIT_SCRYPT_MAX_N_HARD_MIN
        || static_cast<std::uint64_t>(nVal) > OFSN_LIMIT_SCRYPT_MAX_N_HARD_MAX
        || (nVal & (nVal - 1U)) != 0U
        || static_cast<std::uint64_t>(rVal) < OFSN_LIMIT_SCRYPT_MAX_R_HARD_MIN
        || static_cast<std::uint64_t>(rVal) > OFSN_LIMIT_SCRYPT_MAX_R_HARD_MAX
        || static_cast<std::uint64_t>(pVal) < OFSN_LIMIT_SCRYPT_MAX_P_HARD_MIN
        || static_cast<std::uint64_t>(pVal) > OFSN_LIMIT_SCRYPT_MAX_P_HARD_MAX) {
      return OFSN_ERR_INVALID_ARG;
    }
    std::uint64_t nrBytes = 0;
    std::uint64_t memoryBytes = 0;
    if (!ofsl::runtime::l0::checked_mul_u64(128ULL, static_cast<std::uint64_t>(nVal), &nrBytes)
        || !ofsl::runtime::l0::checked_mul_u64(nrBytes, static_cast<std::uint64_t>(rVal), &nrBytes)
        || !ofsl::runtime::l0::checked_mul_u64(nrBytes, static_cast<std::uint64_t>(pVal), &memoryBytes)
        || memoryBytes > OFSN_LIMIT_SCRYPT_MAX_MEMORY_BYTES_HARD_MAX) {
      return OFSN_ERR_INVALID_ARG;
    }
    auto fam = Botan::PasswordHashFamily::create("Scrypt");
    if (!fam) return OFSN_ERR_NOT_SUPPORTED;
    auto scrypt = fam->from_params(nVal, rVal, pVal);
    scrypt->derive_key(symKey.data(), symKey.size(), passPtr, passLen, saltOct.content, saltOct.contentLen);
  } else {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  }

  auto cipher = Botan::BlockCipher::create(blockName);
  if (!cipher) return OFSN_ERR_NOT_SUPPORTED;
  cipher->set_key(symKey.data(), symKey.size());
  Botan::secure_vector<std::uint8_t> decrypted(encOct.content, encOct.content + encOct.contentLen);
  const std::size_t blocks = decrypted.size() / 16U;
  std::uint8_t prev[16]{};
  std::memcpy(prev, ivOct.content, 16U);
  for (std::size_t b = 0U; b < blocks; ++b) {
    std::uint8_t ctBlock[16]{};
    std::uint8_t* ptr = decrypted.data() + (b * 16U);
    std::memcpy(ctBlock, ptr, 16U);
    cipher->decrypt(ptr);
    for (std::size_t k = 0U; k < 16U; ++k) ptr[k] ^= prev[k];
    std::memcpy(prev, ctBlock, 16U);
  }
  Botan::secure_scrub_memory(prev, sizeof(prev));

  if (!constantTimePkcs7Unpad(decrypted, outDecrypted)) {
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT;
  }
  if (!webcrypto::validatePkcs8PrivateInfoDer(outDecrypted.data(), outDecrypted.size())) {
    Botan::secure_scrub_memory(outDecrypted.data(), outDecrypted.size());
    outDecrypted.clear();
    return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT;
  }
  return OFSN_OK;
}

}  // namespace

namespace webcrypto {

bool decodePositiveDerUint(const DerTlvView& node, std::size_t& out_value) {
  if (node.tag != 0x02U || node.contentLen == 0U || node.contentLen > sizeof(std::size_t)) return false;
  if ((node.content[0] & 0x80U) != 0U) return false;
  std::size_t val = 0U;
  for (std::size_t i = 0U; i < node.contentLen; ++i) {
    val = (val << 8U) | node.content[i];
  }
  out_value = val;
  return true;
}

bool decodeNonNegativeBigInt(const DerTlvView& node, Botan::BigInt& out) {
  if (node.tag != 0x02U || node.contentLen == 0U || (node.content[0] & 0x80U) != 0U) return false;
  const Botan::secure_vector<std::uint8_t> bytes(node.content, node.content + node.contentLen);
  out = Botan::BigInt::from_bytes(bytes);
  return true;
}

const char* curveNameFromOid(const DerTlvView& oid_node, std::size_t& out_coord_len) {
  if (oidEquals(oid_node, kOidSecp256r1)) { out_coord_len = 32U; return "secp256r1"; }
  if (oidEquals(oid_node, kOidSecp384r1)) { out_coord_len = 48U; return "secp384r1"; }
  if (oidEquals(oid_node, kOidSecp521r1)) { out_coord_len = 66U; return "secp521r1"; }
  if (oidEquals(oid_node, kOidSecp256k1)) { out_coord_len = 32U; return "secp256k1"; }
  return nullptr;
}

bool validateRsaPrivateParams(const Botan::BigInt& n, const Botan::BigInt& e, const Botan::BigInt& d,
                              const Botan::BigInt& p, const Botan::BigInt& q,
                              const Botan::BigInt& dp, const Botan::BigInt& dq,
                              const Botan::BigInt& qi) {
  const Botan::BigInt one = Botan::BigInt::one();
  if (p <= one || q <= one || p.is_even() || q.is_even() || p == q) return false;
  if (Botan::gcd(p, q) != one) return false;
  if (n.is_negative() || n.is_even() || n.bits() < 5U || n != (p * q)) return false;
  if (e < Botan::BigInt::from_u64(3U) || e.is_even()) return false;
  if (d <= one || d >= n) return false;
  const Botan::BigInt pMinus1 = p - one;
  const Botan::BigInt qMinus1 = q - one;
  if (((e * d) % pMinus1) != one || ((e * d) % qMinus1) != one) return false;
  if (dp != (d % pMinus1) || dq != (d % qMinus1)) return false;
  if (((qi * (q % p)) % p) != one) return false;
  return true;
}

bool validateRsaPrivateDer(const std::uint8_t* der, std::size_t len) {
  if (!validateDerTree(der, len, 0U)) return false;
  DerTlvView seq{};
  if (!parseDerTlv(der, len, seq) || seq.tag != 0x30U || seq.totalLen != len) return false;
  DerTlvView fields[9]{};
  std::size_t off = 0U;
  for (std::size_t i = 0U; i < 9U; ++i) {
    if (!parseDerTlv(seq.content + off, seq.contentLen - off, fields[i])) return false;
    off += fields[i].totalLen;
  }
  if (off != seq.contentLen) return false;
  std::size_t ver = 0U;
  if (!decodePositiveDerUint(fields[0], ver) || ver != 0U) return false;
  Botan::BigInt vals[8];
  for (std::size_t i = 0U; i < 8U; ++i) {
    if (!decodeNonNegativeBigInt(fields[i + 1U], vals[i])) return false;
  }
  return validateRsaPrivateParams(vals[0], vals[1], vals[2], vals[3], vals[4], vals[5], vals[6], vals[7]);
}

bool validateSpkiDer(const std::uint8_t* der, std::size_t len) {
  if (!validateDerTree(der, len, 0U)) return false;
  DerTlvView root{};
  if (!parseDerTlv(der, len, root) || root.tag != 0x30U || root.totalLen != len) return false;
  DerTlvView algSeq{};
  DerTlvView bitStr{};
  if (!parseDerTlv(root.content, root.contentLen, algSeq) || algSeq.tag != 0x30U) return false;
  if (!parseDerTlv(root.content + algSeq.totalLen, root.contentLen - algSeq.totalLen, bitStr)) return false;
  if (algSeq.totalLen + bitStr.totalLen != root.contentLen || bitStr.tag != 0x03U || bitStr.contentLen < 2U) return false;
  if (bitStr.content[0] != 0x00U) return false;
  const std::uint8_t* keyBits = bitStr.content + 1U;
  const std::size_t keyBitsLen = bitStr.contentLen - 1U;

  DerTlvView oid{};
  if (!parseDerTlv(algSeq.content, algSeq.contentLen, oid) || oid.tag != 0x06U) return false;
  if (oidEquals(oid, kOidRsa)) {
    if (algSeq.contentLen != oid.totalLen) {
      DerTlvView param{};
      if (!parseDerTlv(algSeq.content + oid.totalLen, algSeq.contentLen - oid.totalLen, param)
          || oid.totalLen + param.totalLen != algSeq.contentLen || param.tag != 0x05U) return false;
    }
    DerTlvView rsaSeq{};
    if (!parseDerTlv(keyBits, keyBitsLen, rsaSeq) || rsaSeq.tag != 0x30U || rsaSeq.totalLen != keyBitsLen) return false;
    DerTlvView nNode{};
    DerTlvView eNode{};
    if (!parseDerTlv(rsaSeq.content, rsaSeq.contentLen, nNode)) return false;
    if (!parseDerTlv(rsaSeq.content + nNode.totalLen, rsaSeq.contentLen - nNode.totalLen, eNode)) return false;
    if (nNode.totalLen + eNode.totalLen != rsaSeq.contentLen) return false;
    Botan::BigInt n;
    Botan::BigInt e;
    if (!decodeNonNegativeBigInt(nNode, n) || !decodeNonNegativeBigInt(eNode, e)) return false;
    return !n.is_negative() && !n.is_even() && n.bits() >= 5U && e >= Botan::BigInt::from_u64(3U) && e.is_odd();
  }
  if (oidEquals(oid, kOidEcPublicKey)) {
    DerTlvView curveOid{};
    if (!parseDerTlv(algSeq.content + oid.totalLen, algSeq.contentLen - oid.totalLen, curveOid)
        || oid.totalLen + curveOid.totalLen != algSeq.contentLen) return false;
    std::size_t coordLen = 0U;
    const char* curveName = curveNameFromOid(curveOid, coordLen);
    if (curveName == nullptr) return false;
    const auto group = Botan::EC_Group::from_name(curveName);
    const Botan::secure_vector<std::uint8_t> ptBytes(keyBits, keyBits + keyBitsLen);
    const auto pt = Botan::EC_AffinePoint::deserialize(group, ptBytes);
    return pt.has_value();
  }
  if (oidEquals(oid, kOidEd25519) || oidEquals(oid, kOidX25519)) {
    return algSeq.contentLen == oid.totalLen && keyBitsLen == 32U;
  }
  return false;
}

bool validatePkcs8PrivateInfoDer(const std::uint8_t* der, std::size_t len) {
  if (!validateDerTree(der, len, 0U)) return false;
  DerTlvView root{};
  if (!parseDerTlv(der, len, root) || root.tag != 0x30U || root.totalLen != len) return false;
  DerTlvView verNode{};
  DerTlvView algSeq{};
  DerTlvView privOct{};
  std::size_t off = 0U;
  if (!parseDerTlv(root.content, root.contentLen, verNode)) return false;
  off += verNode.totalLen;
  std::size_t ver = 0U;
  if (!decodePositiveDerUint(verNode, ver) || ver != 0U) return false;
  if (!parseDerTlv(root.content + off, root.contentLen - off, algSeq) || algSeq.tag != 0x30U) return false;
  off += algSeq.totalLen;
  if (!parseDerTlv(root.content + off, root.contentLen - off, privOct) || privOct.tag != 0x04U) return false;
  off += privOct.totalLen;
  if (off < root.contentLen) {
    DerTlvView attrs{};
    if (!parseDerTlv(root.content + off, root.contentLen - off, attrs)
        || attrs.tag != 0xA0U || off + attrs.totalLen != root.contentLen) return false;
  }

  DerTlvView oid{};
  if (!parseDerTlv(algSeq.content, algSeq.contentLen, oid) || oid.tag != 0x06U) return false;
  if (oidEquals(oid, kOidRsa)) {
    if (algSeq.contentLen != oid.totalLen) {
      DerTlvView param{};
      if (!parseDerTlv(algSeq.content + oid.totalLen, algSeq.contentLen - oid.totalLen, param)
          || oid.totalLen + param.totalLen != algSeq.contentLen || param.tag != 0x05U) return false;
    }
    return validateRsaPrivateDer(privOct.content, privOct.contentLen);
  }
  if (oidEquals(oid, kOidEcPublicKey)) {
    DerTlvView curveOid{};
    if (!parseDerTlv(algSeq.content + oid.totalLen, algSeq.contentLen - oid.totalLen, curveOid)
        || oid.totalLen + curveOid.totalLen != algSeq.contentLen) return false;
    std::size_t coordLen = 0U;
    const char* curveName = curveNameFromOid(curveOid, coordLen);
    if (curveName == nullptr) return false;
    const auto group = Botan::EC_Group::from_name(curveName);
    DerTlvView ecSeq{};
    if (!parseDerTlv(privOct.content, privOct.contentLen, ecSeq)
        || ecSeq.tag != 0x30U || ecSeq.totalLen != privOct.contentLen) return false;
    DerTlvView ecVer{};
    DerTlvView scalarOct{};
    if (!parseDerTlv(ecSeq.content, ecSeq.contentLen, ecVer)) return false;
    std::size_t ecVerNum = 0U;
    if (!decodePositiveDerUint(ecVer, ecVerNum) || ecVerNum != 1U) return false;
    if (!parseDerTlv(ecSeq.content + ecVer.totalLen, ecSeq.contentLen - ecVer.totalLen, scalarOct)
        || scalarOct.tag != 0x04U) return false;
    const Botan::secure_vector<std::uint8_t> scalarBytes(scalarOct.content, scalarOct.content + scalarOct.contentLen);
    const auto scalar = Botan::EC_Scalar::deserialize(group, scalarBytes);
    if (!scalar.has_value()) return false;
    bool allZero = true;
    for (std::size_t i = 0U; i < scalarOct.contentLen; ++i) {
      if (scalarOct.content[i] != 0U) allZero = false;
    }
    if (allZero) return false;
    std::size_t ecOff = ecVer.totalLen + scalarOct.totalLen;
    while (ecOff < ecSeq.contentLen) {
      DerTlvView opt{};
      if (!parseDerTlv(ecSeq.content + ecOff, ecSeq.contentLen - ecOff, opt)) return false;
      if (opt.tag == 0xA1U) {
        DerTlvView pubBit{};
        if (!parseDerTlv(opt.content, opt.contentLen, pubBit)
            || pubBit.totalLen != opt.contentLen || pubBit.tag != 0x03U
            || pubBit.contentLen < 2U || pubBit.content[0] != 0x00U) return false;
        const Botan::secure_vector<std::uint8_t> pubPointBytes(
            pubBit.content + 1U, pubBit.content + pubBit.contentLen);
        const auto pt = Botan::EC_AffinePoint::deserialize(group, pubPointBytes);
        if (!pt.has_value()) return false;
      } else if (opt.tag != 0xA0U) {
        return false;
      }
      ecOff += opt.totalLen;
    }
    return ecOff == ecSeq.contentLen;
  }
  if (oidEquals(oid, kOidEd25519) || oidEquals(oid, kOidX25519)) {
    if (algSeq.contentLen != oid.totalLen) return false;
    DerTlvView innerOct{};
    return parseDerTlv(privOct.content, privOct.contentLen, innerOct)
        && innerOct.tag == 0x04U && innerOct.totalLen == privOct.contentLen && innerOct.contentLen == 32U;
  }
  return false;
}

}  // namespace webcrypto

ofsn_status_t pkcs8EncryptedEncode(const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payload_len,
                                   std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  const auto argStatus = webcrypto::validateCarrierArgs(payload, payload_len, out_buf, out_cap, out_len);
  if (argStatus != OFSN_OK) return argStatus;
  const auto size = static_cast<std::size_t>(payload_len);

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    webcrypto::SliceView keySlice{};
    webcrypto::SliceView passSlice{};
    if (!webcrypto::readLenSlice(payload, size, 0U, keySlice) || !webcrypto::readLenSlice(payload, size, keySlice.next, passSlice)) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    if (keySlice.len > webcrypto::kMaxPayloadBytes || passSlice.len == 0U || passSlice.len > kMaxPasswordBytes) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    std::uint32_t format = 1U;
    if (passSlice.next != size) {
      if (size - passSlice.next != 4U) {
        innerStatus = OFSN_ERR_INVALID_ARG;
        return;
      }
      format = ofsl::ofstd::readU32Be(payload + passSlice.next);
      if (format > 1U) {
        innerStatus = OFSN_ERR_INVALID_ARG;
        return;
      }
    }
    if (keySlice.len == 0U) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }
    std::unique_ptr<Botan::Private_Key> priv;
    if (!loadValidatedPrivateKey(keySlice.data, keySlice.len, priv)) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }
    ofsl::ofstd::TextStorage passText(reinterpret_cast<const char*>(passSlice.data), passSlice.len);
    PassphraseScrubGuard passGuard(passText);
    internal::OfslRandomNumberGenerator rng;
    if (format == 0U) {
      const auto ber = Botan::PKCS8::BER_encode_encrypted_pbkdf_iter(
          *priv, rng, passText, kPkcs8Pbkdf2Iterations);
      innerStatus = webcrypto::writeTwoPhaseBytes(ber.data(), ber.size(), out_buf, out_cap, out_len);
    } else {
      const auto pem = Botan::PKCS8::PEM_encode_encrypted_pbkdf_iter(
          *priv, rng, passText, kPkcs8Pbkdf2Iterations);
      innerStatus = webcrypto::writeTwoPhaseBytes(
          reinterpret_cast<const std::uint8_t*>(pem.data()), pem.size(), out_buf, out_cap, out_len);
    }
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t pkcs8EncryptedDecode(const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payload_len,
                                   std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  const auto argStatus = webcrypto::validateCarrierArgs(payload, payload_len, out_buf, out_cap, out_len);
  if (argStatus != OFSN_OK) return argStatus;
  const auto size = static_cast<std::size_t>(payload_len);

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    webcrypto::SliceView encSlice{};
    webcrypto::SliceView passSlice{};
    if (!webcrypto::readLenSlice(payload, size, 0U, encSlice) || !webcrypto::readLenSlice(payload, size, encSlice.next, passSlice)
        || passSlice.next != size) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    if (encSlice.len > webcrypto::kMaxPayloadBytes || passSlice.len == 0U || passSlice.len > kMaxPasswordBytes) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    if (encSlice.len == 0U) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }

    Botan::secure_vector<std::uint8_t> pemDer;
    const std::uint8_t* encDer = encSlice.data;
    std::size_t encDerLen = encSlice.len;

    std::size_t ws = 0U;
    while (ws < encSlice.len && (encSlice.data[ws] == ' ' || encSlice.data[ws] == '\t'
           || encSlice.data[ws] == '\r' || encSlice.data[ws] == '\n')) ++ws;
    if (encSlice.len - ws >= 11U && std::memcmp(encSlice.data + ws, "-----BEGIN ", 11U) == 0) {
      ofsl::ofstd::TextStorage label;
      if (!webcrypto::parsePemBlockStrict(encSlice.data, encSlice.len, label, pemDer) || label != "ENCRYPTED PRIVATE KEY") {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      encDer = pemDer.data();
      encDerLen = pemDer.size();
    }

    Botan::secure_vector<std::uint8_t> passBuf(passSlice.len);
    std::memcpy(passBuf.data(), passSlice.data, passSlice.len);
    Botan::secure_vector<std::uint8_t> decrypted;
    const auto decStatus = verifyPbes2AndDecrypt(
        encDer, encDerLen, reinterpret_cast<const char*>(passBuf.data()), passBuf.size(), decrypted);
    Botan::secure_scrub_memory(passBuf.data(), passBuf.size());
    if (decStatus != OFSN_OK) {
      innerStatus = decStatus;
      return;
    }
    Botan::DataSource_Memory decDs(decrypted.data(), decrypted.size());
    auto priv = Botan::PKCS8::load_key(decDs);
    if (!priv) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }
    const auto outDer = Botan::PKCS8::BER_encode(*priv);
    innerStatus = webcrypto::writeTwoPhaseBytes(outDer.data(), outDer.size(), out_buf, out_cap, out_len);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

}  // namespace ofsl::crypto_primitives
