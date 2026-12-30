// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_asymmetric 非对称算法实现（RSA / EC / ECDSA / ECDH / Ed25519 / X25519 / ECIES）及 C ABI 锚点。

#include "crypto_asymmetric_core.h"

#include "../crypto_primitives/crypto_primitives.hpp"
#include "../ofstd/ofstd_binary.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "ofsn_exception_status.h"
#include "ofsn_random.h"

#include <botan/ec_group.h>
#include <botan/ecdh.h>
#include <botan/ecdsa.h>
#include <botan/ed25519.h>
#include <botan/exceptn.h>
#include <botan/kdf.h>
#include <botan/pkcs8.h>
#include <botan/pubkey.h>
#include <botan/rng.h>
#include <botan/rsa.h>
#include <botan/x25519.h>
#include <botan/x509_key.h>

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <exception>
#include <limits>
#include <memory>
#include <new>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <vector>

namespace ofsl::crypto_asymmetric {
namespace {

inline constexpr std::size_t kKeyLen = 32;
inline constexpr std::size_t kIvGcm = 12;
inline constexpr std::size_t kTagGcm = 16;
constexpr const char kEciesHkdfInfo[] = "OFSL-ECIES-v1";

struct LenField {
  const std::uint8_t* data;
  std::size_t len;
  std::size_t next;
};

// RAII 安全清零守卫：确保作用域正常返回或异常提前退出时强制擦除敏感内存。
template <typename Container>
struct SecureZeroGuard final {
  Container& buf;
  bool active = true;
  explicit SecureZeroGuard(Container& target) noexcept : buf(target) {}
  ~SecureZeroGuard() noexcept {
    if (active && !buf.empty()) {
      ofsl::runtime::l0::secure_zero(buf.data(), buf.size());
    }
  }
  void dismiss() noexcept { active = false; }
  SecureZeroGuard(const SecureZeroGuard&) = delete;
  SecureZeroGuard& operator=(const SecureZeroGuard&) = delete;
};

class OfslAsymmetricRng final : public Botan::RandomNumberGenerator {
public:
  bool accepts_input() const override { return false; }
  std::string name() const override { return "OFSL host RNG"; }
  void clear() override {}
  bool is_seeded() const override { return true; }

private:
  void fill_bytes_with_input(std::span<std::uint8_t> output, std::span<const std::uint8_t>) override {
    if (!output.empty() &&
        ofsn_random_fill(output.data(), static_cast<std::uint64_t>(output.size())) != OFSN_OK) {
      throw std::runtime_error("csprng unavailable");
    }
  }
};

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

// 解码可选 uint32 参数（支持 Canonical JSON "null"、空输入或非负十进制整数，其余一律按非法参数拒绝）。
bool decodeOptionalUint32Arg(const std::uint8_t* data,
                             std::uint64_t len,
                             std::optional<std::uint32_t>* outValue) noexcept {
  if (outValue == nullptr) return false;
  outValue->reset();
  if (len == 0U) return true;
  if (data == nullptr || len > 16U) return false;
  const std::string_view text(reinterpret_cast<const char*>(data), static_cast<std::size_t>(len));
  if (text == "null") return true;
  if (text.empty()) return false;
  if (text.size() > 1U && text[0] == '0') return false;
  std::uint64_t acc = 0U;
  for (const char ch : text) {
    if (ch < '0' || ch > '9') return false;
    acc = acc * 10U + static_cast<std::uint64_t>(ch - '0');
    if (acc > static_cast<std::uint64_t>((std::numeric_limits<std::uint32_t>::max)())) {
      return false;
    }
  }
  *outValue = static_cast<std::uint32_t>(acc);
  return true;
}

std::vector<std::uint8_t> verifyByte(bool ok) {
  return {static_cast<std::uint8_t>(ok ? 0x01 : 0x00)};
}

std::vector<std::uint8_t> toVector(const Botan::secure_vector<std::uint8_t>& input) {
  return {input.begin(), input.end()};
}

std::vector<std::uint8_t> packKeyPairDer(const std::vector<std::uint8_t>& pubDer,
                                         const std::vector<std::uint8_t>& privDer) {
  if (pubDer.size() > 0xFFFFFFFFu) {
    throw std::invalid_argument("public key DER too large");
  }
  const std::uint32_t pubLen = static_cast<std::uint32_t>(pubDer.size());
  std::vector<std::uint8_t> out;
  out.reserve(4 + pubDer.size() + privDer.size());
  ofsl::ofstd::appendU32Be(out, pubLen);
  out.insert(out.end(), pubDer.begin(), pubDer.end());
  out.insert(out.end(), privDer.begin(), privDer.end());
  return out;
}

std::vector<std::uint8_t> packRawKeyPair(const std::vector<std::uint8_t>& pubRaw,
                                         const std::vector<std::uint8_t>& privRaw) {
  if (pubRaw.size() != 32) {
    throw std::invalid_argument("raw public key must be 32 bytes");
  }
  std::vector<std::uint8_t> out;
  out.reserve(4 + pubRaw.size() + privRaw.size());
  ofsl::ofstd::appendU32Be(out, static_cast<std::uint32_t>(pubRaw.size()));
  out.insert(out.end(), pubRaw.begin(), pubRaw.end());
  out.insert(out.end(), privRaw.begin(), privRaw.end());
  return out;
}

Botan::secure_vector<std::uint8_t> toSecureVector(const std::uint8_t* data, std::size_t len) {
  return Botan::secure_vector<std::uint8_t>(data, data + len);
}

Botan::Ed25519_PrivateKey ed25519PrivateFromRaw(const std::uint8_t* raw, std::size_t len) {
  if (len != 32 && len != 64) {
    throw InvalidKey();
  }
  try {
    return Botan::Ed25519_PrivateKey(toSecureVector(raw, len));
  } catch (const Botan::Exception&) {
    throw InvalidKey();
  }
}

Botan::EC_Group curveIdToGroup(std::uint32_t curveId) {
  switch (curveId) {
    case 1: return Botan::EC_Group::from_name("secp256k1");
    case 2: return Botan::EC_Group::from_name("secp256r1");
    case 3: return Botan::EC_Group::from_name("secp384r1");
    case 4: return Botan::EC_Group::from_name("secp521r1");
    case 5: return Botan::EC_Group::from_name("brainpool256r1");
    case 6: return Botan::EC_Group::from_name("brainpool384r1");
    case 7: return Botan::EC_Group::from_name("brainpool512r1");
    default: throw UnsupportedCurve();
  }
}

std::size_t expectedHashLen(std::uint32_t curveId) {
  switch (curveId) {
    case 3:
    case 6:
      return 48;
    case 4:
    case 7:
      return 64;
    default:
      return 32;
  }
}

std::unique_ptr<Botan::Public_Key> parsePublicKey(const std::uint8_t* der, std::size_t derLen) {
  try {
    return Botan::X509::load_key(std::span<const std::uint8_t>{der, derLen});
  } catch (const Botan::Exception&) {
    throw InvalidKey();
  }
}

std::unique_ptr<Botan::Private_Key> parsePrivateKey(const std::uint8_t* der, std::size_t derLen) {
  const std::span<const std::uint8_t> keyDer{der, derLen};
  try {
    return Botan::PKCS8::load_key(keyDer);
  } catch (const Botan::Exception&) {
    try {
      return std::make_unique<Botan::RSA_PrivateKey>(
        Botan::AlgorithmIdentifier("RSA", Botan::AlgorithmIdentifier::USE_NULL_PARAM),
        keyDer);
    } catch (const Botan::Exception&) {
      throw InvalidKey();
    }
  }
}

const Botan::EC_PublicKey& requireEcPublic(const Botan::Public_Key& key) {
  const auto* ec = dynamic_cast<const Botan::EC_PublicKey*>(&key);
  if (ec == nullptr) {
    throw InvalidKey();
  }
  return *ec;
}

const Botan::EC_PrivateKey& requireEcPrivate(const Botan::Private_Key& key) {
  const auto* ec = dynamic_cast<const Botan::EC_PrivateKey*>(&key);
  if (ec == nullptr) {
    throw InvalidKey();
  }
  return *ec;
}

Botan::ECDSA_PrivateKey toEcdsaPrivate(const Botan::Private_Key& key) {
  const auto& ec = requireEcPrivate(key);
  return Botan::ECDSA_PrivateKey(ec.domain(), Botan::EC_Scalar::from_bigint(ec.domain(), ec.private_value()));
}

Botan::ECDSA_PublicKey toEcdsaPublic(const Botan::Public_Key& key) {
  const auto& ec = requireEcPublic(key);
  return Botan::ECDSA_PublicKey(ec.domain(), ec._public_ec_point());
}

Botan::ECDH_PrivateKey toEcdhPrivate(const Botan::Private_Key& key) {
  const auto& ec = requireEcPrivate(key);
  return Botan::ECDH_PrivateKey(ec.domain(), Botan::EC_Scalar::from_bigint(ec.domain(), ec.private_value()));
}

std::vector<std::uint8_t> ecdhSharedSecret(const std::uint8_t* privDer, std::size_t privLen,
                                           const std::uint8_t* peerPubDer, std::size_t peerPubLen) {
  auto priv = parsePrivateKey(privDer, privLen);
  auto peer = parsePublicKey(peerPubDer, peerPubLen);
  auto ecdhPriv = toEcdhPrivate(*priv);
  const auto& peerEc = requireEcPublic(*peer);
  const auto peerRaw = peerEc.raw_public_key_bits();

  OfslAsymmetricRng rng;
  Botan::PK_Key_Agreement ka(ecdhPriv, rng, "Raw");
  return toVector(ka.derive_key(0, peerRaw).bits_of());
}

std::vector<std::uint8_t> hkdfSha256DeriveLocal(const std::uint8_t* ikm, std::size_t ikmLen,
                                                const std::uint8_t* info, std::size_t infoLen,
                                                std::size_t outLen) {
  auto kdf = Botan::KDF::create_or_throw("HKDF(SHA-256)");
  return kdf->derive_key<std::vector<std::uint8_t>>(
      outLen,
      std::span<const std::uint8_t>{ikm, ikmLen},
      std::span<const std::uint8_t>{},
      std::span<const std::uint8_t>{info, infoLen});
}

using CoreMethod = std::vector<std::uint8_t> (CryptoAsymmetricCore::*)(
    const std::vector<std::uint8_t>&) const;

CryptoAsymmetricCore& generatedCore() noexcept {
  static CryptoAsymmetricCore core;
  return core;
}

std::vector<std::uint8_t> readCarrier(const std::uint8_t* input, std::uint64_t inputLength) {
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
    return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_CIPHERTEXT;
  } catch (const InvalidKey&) {
    return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
  } catch (const UnsupportedCurve&) {
    return OFSN_CRYPTO_ASYMMETRIC_ERR_UNSUPPORTED_CURVE;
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
    auto carrier = readCarrier(input, inputLength);
    SecureZeroGuard<std::vector<std::uint8_t>> carrierGuard(carrier);
    const auto result = (generatedCore().*Method)(carrier);
    return writeCarrier(result, output, capacity, requiredLength);
  } catch (...) {
    return statusFromCurrentException();
  }
}

}  // namespace

std::vector<std::uint8_t> CryptoAsymmetricCore::rsaGenerateKeyPair(const std::vector<std::uint8_t>& payload) const {
  if (payload.size() < 4) {
    throw std::invalid_argument("rsaGenerateKeyPair payload too short");
  }
  const std::uint32_t bits = ofsl::ofstd::readU32Be(payload.data());
  if (bits != 2048 && bits != 3072) {
    throw std::invalid_argument("rsaGenerateKeyPair unsupported modulus bits");
  }

  OfslAsymmetricRng rng;
  Botan::RSA_PrivateKey key(rng, bits, 65537);
  const auto pub = key.public_key();
  auto privSec = Botan::PKCS8::BER_encode(key);
  SecureZeroGuard<Botan::secure_vector<std::uint8_t>> privSecGuard(privSec);
  auto privVec = toVector(privSec);
  SecureZeroGuard<std::vector<std::uint8_t>> privVecGuard(privVec);
  return packKeyPairDer(Botan::X509::BER_encode(*pub), privVec);
}

std::vector<std::uint8_t> CryptoAsymmetricCore::rsaOaepEncrypt(const std::vector<std::uint8_t>& payload) const {
  const auto pubField = readLenField(payload, 0);
  const std::uint8_t* pt = payload.data() + pubField.next;
  const std::size_t ptLen = payload.size() - pubField.next;

  auto pub = parsePublicKey(pubField.data, pubField.len);
  OfslAsymmetricRng rng;
  Botan::PK_Encryptor_EME enc(*pub, rng, "OAEP(SHA-256)");
  return enc.encrypt(pt, ptLen, rng);
}

std::vector<std::uint8_t> CryptoAsymmetricCore::rsaOaepDecrypt(const std::vector<std::uint8_t>& payload) const {
  const auto privField = readLenField(payload, 0);
  const std::uint8_t* ct = payload.data() + privField.next;
  const std::size_t ctLen = payload.size() - privField.next;

  auto priv = parsePrivateKey(privField.data, privField.len);
  OfslAsymmetricRng rng;
  Botan::PK_Decryptor_EME dec(*priv, rng, "OAEP(SHA-256)");
  try {
    auto secPt = dec.decrypt(ct, ctLen);
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> ptGuard(secPt);
    return toVector(secPt);
  } catch (const Botan::Exception&) {
    throw InvalidCiphertext();
  }
}

std::vector<std::uint8_t> CryptoAsymmetricCore::rsaPkcs1v15Encrypt(const std::vector<std::uint8_t>& payload) const {
  const auto pubField = readLenField(payload, 0);
  const std::uint8_t* pt = payload.data() + pubField.next;
  const std::size_t ptLen = payload.size() - pubField.next;

  auto pub = parsePublicKey(pubField.data, pubField.len);
  OfslAsymmetricRng rng;
  Botan::PK_Encryptor_EME enc(*pub, rng, "PKCS1v15");
  return enc.encrypt(pt, ptLen, rng);
}

std::vector<std::uint8_t> CryptoAsymmetricCore::rsaPkcs1v15Decrypt(const std::vector<std::uint8_t>& payload) const {
  return rsaPkcs1v15Decrypt(payload, std::nullopt);
}

std::vector<std::uint8_t> CryptoAsymmetricCore::rsaPkcs1v15Decrypt(
    const std::vector<std::uint8_t>& payload,
    std::optional<std::uint32_t> expectedPlaintextBytes) const {
  const auto privField = readLenField(payload, 0);
  const std::uint8_t* ct = payload.data() + privField.next;
  const std::size_t ctLen = payload.size() - privField.next;

  auto priv = parsePrivateKey(privField.data, privField.len);
  OfslAsymmetricRng rng;
  Botan::PK_Decryptor_EME dec(*priv, rng, "PKCS1v15");
  if (expectedPlaintextBytes.has_value()) {
    const std::size_t maxPlaintextLen = dec.plaintext_length(ctLen);
    if (*expectedPlaintextBytes == 0U || static_cast<std::size_t>(*expectedPlaintextBytes) > maxPlaintextLen) {
      throw std::invalid_argument("expectedPlaintextBytes out of range");
    }
    // 恒定时间返回 expectedPlaintextBytes 字节：填充错误时返回伪随机字节，绝不暴露 Bleichenbacher 区分预言机
    auto secPt = dec.decrypt_or_random(ct, ctLen, static_cast<std::size_t>(*expectedPlaintextBytes), rng);
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> ptGuard(secPt);
    return std::vector<std::uint8_t>(secPt.begin(), secPt.end());
  }
  try {
    auto secPt = dec.decrypt(ct, ctLen);
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> ptGuard(secPt);
    return std::vector<std::uint8_t>(secPt.begin(), secPt.end());
  } catch (const Botan::Exception&) {
    throw InvalidCiphertext();
  }
}

std::vector<std::uint8_t> CryptoAsymmetricCore::rsaPkcs1v15Sign(const std::vector<std::uint8_t>& payload) const {
  const auto privField = readLenField(payload, 0);
  const std::uint8_t* msg = payload.data() + privField.next;
  const std::size_t msgLen = payload.size() - privField.next;

  auto priv = parsePrivateKey(privField.data, privField.len);
  OfslAsymmetricRng rng;
  Botan::PK_Signer signer(*priv, rng, "PKCS1v15(SHA-256)");
  return signer.sign_message(msg, msgLen, rng);
}

std::vector<std::uint8_t> CryptoAsymmetricCore::rsaPkcs1v15Verify(const std::vector<std::uint8_t>& payload) const {
  std::size_t pos = 0;
  const auto pubField = readLenField(payload, pos);
  pos = pubField.next;
  const auto sigField = readLenField(payload, pos);
  pos = sigField.next;
  if (pos > payload.size()) {
    throw std::invalid_argument("rsa verify payload truncated");
  }
  const std::uint8_t* msg = payload.data() + pos;
  const std::size_t msgLen = payload.size() - pos;

  auto pub = parsePublicKey(pubField.data, pubField.len);
  Botan::PK_Verifier verifier(*pub, "PKCS1v15(SHA-256)");
  return verifyByte(verifier.verify_message(msg, msgLen, sigField.data, sigField.len));
}

std::vector<std::uint8_t> CryptoAsymmetricCore::rsaPssSign(const std::vector<std::uint8_t>& payload) const {
  const auto privField = readLenField(payload, 0);
  const std::uint8_t* msg = payload.data() + privField.next;
  const std::size_t msgLen = payload.size() - privField.next;

  auto priv = parsePrivateKey(privField.data, privField.len);
  OfslAsymmetricRng rng;
  Botan::PK_Signer signer(*priv, rng, "PSS(SHA-256,MGF1,32)");
  return signer.sign_message(msg, msgLen, rng);
}

std::vector<std::uint8_t> CryptoAsymmetricCore::rsaPssVerify(const std::vector<std::uint8_t>& payload) const {
  std::size_t pos = 0;
  const auto pubField = readLenField(payload, pos);
  pos = pubField.next;
  const auto sigField = readLenField(payload, pos);
  pos = sigField.next;
  if (pos > payload.size()) {
    throw std::invalid_argument("rsa pss verify payload truncated");
  }
  const std::uint8_t* msg = payload.data() + pos;
  const std::size_t msgLen = payload.size() - pos;

  auto pub = parsePublicKey(pubField.data, pubField.len);
  Botan::PK_Verifier verifier(*pub, "PSS(SHA-256,MGF1,32)");
  return verifyByte(verifier.verify_message(msg, msgLen, sigField.data, sigField.len));
}

std::vector<std::uint8_t> CryptoAsymmetricCore::ecGenerateKeyPair(const std::vector<std::uint8_t>& payload) const {
  if (payload.size() < 4) {
    throw std::invalid_argument("ecGenerateKeyPair payload too short");
  }
  const std::uint32_t curveId = ofsl::ofstd::readU32Be(payload.data());
  auto group = curveIdToGroup(curveId);

  OfslAsymmetricRng rng;
  Botan::ECDSA_PrivateKey key(rng, group);
  const auto pub = key.public_key();
  return packKeyPairDer(Botan::X509::BER_encode(*pub), toVector(Botan::PKCS8::BER_encode(key)));
}

std::vector<std::uint8_t> CryptoAsymmetricCore::ecdsaSign(const std::vector<std::uint8_t>& payload) const {
  if (payload.size() < 8) {
    throw std::invalid_argument("ecdsaSign payload too short");
  }
  const std::uint32_t curveId = ofsl::ofstd::readU32Be(payload.data());
  const auto privField = readLenField(payload, 4);
  const std::uint8_t* hash = payload.data() + privField.next;
  const std::size_t hashLen = payload.size() - privField.next;
  if (hashLen != expectedHashLen(curveId)) {
    throw std::invalid_argument("ecdsaSign hash length mismatch");
  }

  auto priv = parsePrivateKey(privField.data, privField.len);
  auto ecdsaPriv = toEcdsaPrivate(*priv);
  OfslAsymmetricRng rng;
  Botan::PK_Signer signer(ecdsaPriv, rng, "Raw", Botan::Signature_Format::DerSequence);
  return signer.sign_message(hash, hashLen, rng);
}

std::vector<std::uint8_t> CryptoAsymmetricCore::ecdsaVerify(const std::vector<std::uint8_t>& payload) const {
  if (payload.size() < 8) {
    throw std::invalid_argument("ecdsaVerify payload too short");
  }
  const std::uint32_t curveId = ofsl::ofstd::readU32Be(payload.data());
  std::size_t pos = 4;
  const auto pubField = readLenField(payload, pos);
  pos = pubField.next;
  const auto sigField = readLenField(payload, pos);
  pos = sigField.next;
  if (pos > payload.size()) {
    throw std::invalid_argument("ecdsaVerify payload truncated");
  }
  const std::uint8_t* hash = payload.data() + pos;
  const std::size_t hashLen = payload.size() - pos;
  if (hashLen != expectedHashLen(curveId)) {
    throw std::invalid_argument("ecdsaVerify hash length mismatch");
  }

  auto pub = parsePublicKey(pubField.data, pubField.len);
  auto ecdsaPub = toEcdsaPublic(*pub);
  Botan::PK_Verifier verifier(ecdsaPub, "Raw", Botan::Signature_Format::DerSequence);
  return verifyByte(verifier.verify_message(hash, hashLen, sigField.data, sigField.len));
}

std::vector<std::uint8_t> CryptoAsymmetricCore::ecdhDeriveSharedSecret(const std::vector<std::uint8_t>& payload) const {
  if (payload.size() < 8) {
    throw std::invalid_argument("ecdh payload too short");
  }
  std::size_t pos = 4;
  const auto privField = readLenField(payload, pos);
  pos = privField.next;
  const auto peerField = readLenField(payload, pos);
  return ecdhSharedSecret(privField.data, privField.len, peerField.data, peerField.len);
}

std::vector<std::uint8_t> CryptoAsymmetricCore::ed25519GenerateKeyPair(const std::vector<std::uint8_t>& payload) const {
  if (!payload.empty()) {
    throw std::invalid_argument("ed25519GenerateKeyPair payload must be empty");
  }
  OfslAsymmetricRng rng;
  Botan::Ed25519_PrivateKey key(rng);
  const auto pub = key.get_public_key();
  auto priv = key.raw_private_key_bits();
  SecureZeroGuard<Botan::secure_vector<std::uint8_t>> privGuard(priv);
  std::vector<std::uint8_t> privSlice(priv.begin(), priv.begin() + 32);
  SecureZeroGuard<std::vector<std::uint8_t>> sliceGuard(privSlice);
  return packRawKeyPair(pub, privSlice);
}

std::vector<std::uint8_t> CryptoAsymmetricCore::ed25519PublicFromPrivate(const std::vector<std::uint8_t>& payload) const {
  const auto key = ed25519PrivateFromRaw(payload.data(), payload.size());
  return key.get_public_key();
}

std::vector<std::uint8_t> CryptoAsymmetricCore::ed25519Sign(const std::vector<std::uint8_t>& payload) const {
  const auto privField = readLenField(payload, 0);
  const auto key = ed25519PrivateFromRaw(privField.data, privField.len);
  const std::uint8_t* msg = payload.data() + privField.next;
  const std::size_t msgLen = payload.size() - privField.next;

  // 使用 Botan 3 非弃用的 PK_Signer("Pure") 进行 Ed25519 签名，兼容 MSVC /sdl 下的 C4996 硬化。
  OfslAsymmetricRng rng;
  Botan::PK_Signer signer(key, rng, "Pure");
  return signer.sign_message(msg, msgLen, rng);
}

std::vector<std::uint8_t> CryptoAsymmetricCore::ed25519Verify(const std::vector<std::uint8_t>& payload) const {
  std::size_t pos = 0;
  const auto pubField = readLenField(payload, pos);
  pos = pubField.next;
  const auto sigField = readLenField(payload, pos);
  pos = sigField.next;
  if (pubField.len != 32 || sigField.len != 64 || pos > payload.size()) {
    throw InvalidKey();
  }
  const std::uint8_t* msg = payload.data() + pos;
  const std::size_t msgLen = payload.size() - pos;

  try {
    const Botan::Ed25519_PublicKey pub(std::span<const std::uint8_t>{pubField.data, pubField.len});
    Botan::PK_Verifier verifier(pub, "Pure");
    return verifyByte(verifier.verify_message(msg, msgLen, sigField.data, sigField.len));
  } catch (const Botan::Exception&) {
    throw InvalidKey();
  }
}

std::vector<std::uint8_t> CryptoAsymmetricCore::x25519GenerateKeyPair(const std::vector<std::uint8_t>& payload) const {
  if (!payload.empty()) {
    throw std::invalid_argument("x25519GenerateKeyPair payload must be empty");
  }
  OfslAsymmetricRng rng;
  Botan::X25519_PrivateKey key(rng);
  const auto pub = key.public_value();
  auto priv = key.raw_private_key_bits();
  SecureZeroGuard<Botan::secure_vector<std::uint8_t>> privGuard(priv);
  std::vector<std::uint8_t> privCopy(priv.begin(), priv.end());
  SecureZeroGuard<std::vector<std::uint8_t>> copyGuard(privCopy);
  return packRawKeyPair(pub, privCopy);
}

std::vector<std::uint8_t> CryptoAsymmetricCore::x25519DeriveSharedSecret(const std::vector<std::uint8_t>& payload) const {
  std::size_t pos = 0;
  const auto privField = readLenField(payload, pos);
  pos = privField.next;
  const auto peerField = readLenField(payload, pos);
  if (privField.len != 32 || peerField.len != 32 || peerField.next != payload.size()) {
    throw InvalidKey();
  }

  try {
    const Botan::X25519_PrivateKey priv(toSecureVector(privField.data, privField.len));
    auto shared = toVector(priv.agree(peerField.data, peerField.len));
    bool allZero = true;
    for (const auto byte : shared) {
      allZero = allZero && byte == 0;
    }
    if (allZero) {
      throw InvalidKey();
    }
    return shared;
  } catch (const Botan::Exception&) {
    throw InvalidKey();
  }
}

std::vector<std::uint8_t> CryptoAsymmetricCore::eciesEncrypt(const std::vector<std::uint8_t>& payload) const {
  if (payload.size() < 8) {
    throw std::invalid_argument("eciesEncrypt payload too short");
  }
  const std::uint32_t curveId = ofsl::ofstd::readU32Be(payload.data());
  auto group = curveIdToGroup(curveId);
  const auto recipientField = readLenField(payload, 4);
  const std::uint8_t* pt = payload.data() + recipientField.next;
  const std::size_t ptLen = payload.size() - recipientField.next;

  OfslAsymmetricRng rng;
  Botan::ECDSA_PrivateKey ephKey(rng, group);
  const auto ephPub = ephKey.public_key();
  const auto ephPubDer = Botan::X509::BER_encode(*ephPub);
  auto ephPrivSec = Botan::PKCS8::BER_encode(ephKey);
  SecureZeroGuard<Botan::secure_vector<std::uint8_t>> ephPrivSecGuard(ephPrivSec);
  auto ephPrivDer = toVector(ephPrivSec);
  SecureZeroGuard<std::vector<std::uint8_t>> ephPrivGuard(ephPrivDer);

  auto shared = ecdhSharedSecret(ephPrivDer.data(), ephPrivDer.size(), recipientField.data, recipientField.len);
  SecureZeroGuard<std::vector<std::uint8_t>> sharedGuard(shared);
  auto aesKey = hkdfSha256DeriveLocal(
      shared.data(), shared.size(),
      reinterpret_cast<const std::uint8_t*>(kEciesHkdfInfo), sizeof(kEciesHkdfInfo) - 1, kKeyLen);
  SecureZeroGuard<std::vector<std::uint8_t>> aesKeyGuard(aesKey);

  std::array<std::uint8_t, kIvGcm> iv{};
  SecureZeroGuard<std::array<std::uint8_t, kIvGcm>> ivGuard(iv);
  if (ofsn_random_fill(iv.data(), iv.size()) != OFSN_OK) {
    throw std::runtime_error("csprng unavailable");
  }
  std::array<std::uint8_t, kTagGcm> tag{};
  const auto ct = ofsl::crypto::primitives::aeadEncrypt(
      "AES-256/GCM", aesKey.data(), aesKey.size(), iv.data(), iv.size(), nullptr, 0, pt, ptLen, tag.data());

  if (ephPubDer.size() > 0xFFFFFFFFu) {
    throw std::invalid_argument("ephemeral pub DER too large");
  }
  std::vector<std::uint8_t> out;
  out.reserve(4 + ephPubDer.size() + kIvGcm + ct.size() + kTagGcm);
  ofsl::ofstd::appendU32Be(out, static_cast<std::uint32_t>(ephPubDer.size()));
  out.insert(out.end(), ephPubDer.begin(), ephPubDer.end());
  out.insert(out.end(), iv.begin(), iv.end());
  out.insert(out.end(), ct.begin(), ct.end());
  out.insert(out.end(), tag.begin(), tag.end());
  return out;
}

std::vector<std::uint8_t> CryptoAsymmetricCore::eciesDecrypt(const std::vector<std::uint8_t>& payload) const {
  if (payload.size() < 8) {
    throw std::invalid_argument("eciesDecrypt payload too short");
  }
  std::size_t pos = 4;
  const auto privField = readLenField(payload, pos);
  pos = privField.next;
  const auto ephPubField = readLenField(payload, pos);
  pos = ephPubField.next;
  if (pos + kIvGcm + kTagGcm > payload.size()) {
    throw InvalidCiphertext();
  }
  const std::uint8_t* iv = payload.data() + pos;
  const std::size_t ctLen = payload.size() - pos - kIvGcm - kTagGcm;
  const std::uint8_t* ct = iv + kIvGcm;
  const std::uint8_t* tag = ct + ctLen;

  auto shared = ecdhSharedSecret(privField.data, privField.len, ephPubField.data, ephPubField.len);
  SecureZeroGuard<std::vector<std::uint8_t>> sharedGuard(shared);
  auto aesKey = hkdfSha256DeriveLocal(
      shared.data(), shared.size(),
      reinterpret_cast<const std::uint8_t*>(kEciesHkdfInfo), sizeof(kEciesHkdfInfo) - 1, kKeyLen);
  SecureZeroGuard<std::vector<std::uint8_t>> aesKeyGuard(aesKey);

  std::vector<std::uint8_t> opened;
  if (!ofsl::crypto::primitives::aeadDecrypt(
          "AES-256/GCM", aesKey.data(), aesKey.size(), iv, kIvGcm, nullptr, 0, ct, ctLen, tag, opened)) {
    throw InvalidCiphertext();
  }
  return opened;
}

ofsn_status_t rsaGenerateKeyPair(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::rsaGenerateKeyPair>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t rsaOaepEncrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::rsaOaepEncrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t rsaOaepDecrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::rsaOaepDecrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t rsaPkcs1v15Encrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::rsaPkcs1v15Encrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t rsaPkcs1v15Decrypt(
    const ofsn_context_t*,
    const std::uint8_t* payload, std::uint64_t payloadLength,
    const std::uint8_t* expected_plaintext_bytes, std::uint64_t expected_plaintext_bytes_len,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (payload == nullptr && payloadLength != 0) return OFSN_ERR_NULL_PTR;
  if (expected_plaintext_bytes == nullptr && expected_plaintext_bytes_len != 0) return OFSN_ERR_NULL_PTR;
  std::optional<std::uint32_t> expectedLen;
  if (!decodeOptionalUint32Arg(expected_plaintext_bytes, expected_plaintext_bytes_len, &expectedLen)) {
    return OFSN_ERR_INVALID_ARG;
  }
  try {
    auto carrier = readCarrier(payload, payloadLength);
    SecureZeroGuard<std::vector<std::uint8_t>> carrierGuard(carrier);
    const auto result = generatedCore().rsaPkcs1v15Decrypt(carrier, expectedLen);
    return writeCarrier(result, output, capacity, requiredLength);
  } catch (...) {
    return statusFromCurrentException();
  }
}

ofsn_status_t rsaPkcs1v15Sign(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::rsaPkcs1v15Sign>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t rsaPkcs1v15Verify(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::rsaPkcs1v15Verify>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t rsaPssSign(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::rsaPssSign>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t rsaPssVerify(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::rsaPssVerify>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t ecGenerateKeyPair(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::ecGenerateKeyPair>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t ecdsaSign(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::ecdsaSign>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t ecdsaVerify(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::ecdsaVerify>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t ecdhDeriveSharedSecret(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::ecdhDeriveSharedSecret>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t ed25519GenerateKeyPair(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::ed25519GenerateKeyPair>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t ed25519PublicFromPrivate(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::ed25519PublicFromPrivate>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t ed25519Sign(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::ed25519Sign>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t ed25519Verify(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::ed25519Verify>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t x25519GenerateKeyPair(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::x25519GenerateKeyPair>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t x25519DeriveSharedSecret(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::x25519DeriveSharedSecret>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t eciesEncrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::eciesEncrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t eciesDecrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoAsymmetricCore::eciesDecrypt>(payload, payloadLength, output, capacity, requiredLength);
}

}  // namespace ofsl::crypto_asymmetric
