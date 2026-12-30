// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// 拆分后全量 7 单元 Native 扩展接口往返与安全负例测试主套。
#include "CryptoAsymmetric.hpp"
#include "CryptoGm.hpp"
#include "CryptoPqc.hpp"
#include "CryptoPrimitives.hpp"
#include "CryptoStream.hpp"
#include "CryptoSymmetric.hpp"
#include "CryptoX509.hpp"
#include "crypto_x509_suite.hpp"
#include "ofsn_context.h"
#include "ofsn_crypto_stream.h"

#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#endif

namespace {

using crypto_x509_test::expectOfslError;
using crypto_x509_test::toUtf8Bytes;

std::string toHex(const std::vector<std::uint8_t>& bytes) {
  static constexpr char kHex[] = "0123456789abcdef";
  std::string out;
  out.reserve(bytes.size() * 2);
  for (const auto b : bytes) {
    out.push_back(kHex[(b >> 4) & 0x0f]);
    out.push_back(kHex[b & 0x0f]);
  }
  return out;
}

std::vector<std::uint8_t> fromHex(const std::string& hex) {
  std::vector<std::uint8_t> out;
  out.reserve(hex.size() / 2);
  for (std::size_t i = 0; i + 1 < hex.size(); i += 2) {
    out.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));
  }
  return out;
}

void runStreamAndRandomSuite(const openfsn::crypto_primitives::OfslContext& primCtx,
                             const openfsn::crypto_stream::OfslContext& streamCtx,
                             const openfsn::crypto_stream::OfslContext& streamEmptyCtx,
                             int& failures) {
  using openfsn::crypto::mac::HMAC;
  using openfsn::crypto::mac::KMAC;
  using openfsn::crypto::random::CSPRNG;
  using openfsn::crypto::stream::AeadStream;
  using openfsn::crypto::stream::HashStream;
  using openfsn::crypto::stream::HmacStream;
  using PrimErr = openfsn::crypto_primitives::OFSLError;
  using StreamErr = openfsn::crypto_stream::OFSLError;

  // 1. CSPRNG.randomBytes
  const auto r1 = CSPRNG::randomBytes(32);
  const auto r2 = CSPRNG::randomBytes(32);
  if (r1.size() != 32 || r2.size() != 32 || r1 == r2) {
    std::printf("FAIL[csprng]: randomBytes 长度或熵异常\n");
    failures += 1;
  }
  expectOfslError<PrimErr>([&]() { (void)CSPRNG::randomBytes(0); }, OFSN_ERR_INVALID_ARG, "csprng.zero", failures);
  expectOfslError<PrimErr>([&]() { (void)CSPRNG::randomBytes(1048577U); },
                           OFSN_ERR_RESOURCE_EXHAUSTED, "csprng.oversized", failures);

  // 2. HashStream 全算法 + 状态机负例
  expectOfslError<StreamErr>([&]() { (void)HashStream::create(streamEmptyCtx, "SHA-256", 0); },
                             OFSN_ERR_PERMISSION_DENIED, "hashStream.unauth", failures);
  const auto abc = toUtf8Bytes("abc");
  {
    auto hs = HashStream::create(streamCtx, "SHA-256", 0);
    hs.update(streamCtx, std::span<const std::uint8_t>(abc.data(), 1));
    hs.update(streamCtx, std::span<const std::uint8_t>(abc.data() + 1, 2));
    const auto d = hs.digest(streamCtx);
    if (toHex(d) != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") {
      std::printf("FAIL[hashStream.sha256]: digest mismatch %s\n", toHex(d).c_str());
      failures += 1;
    }
    expectOfslError<StreamErr>([&]() { hs.update(streamCtx, abc); },
                               OFSN_CRYPTO_STREAM_ERR_INVALID_STATE, "hashStream.update_after_final", failures);
    expectOfslError<StreamErr>([&]() { (void)hs.digest(streamCtx); },
                               OFSN_CRYPTO_STREAM_ERR_INVALID_STATE, "hashStream.digest_after_final", failures);
    hs.dispose();
  }
  for (const char* alg : {"SHA-384", "SHA-512", "SHA3-256", "SHA3-384", "SHA3-512", "BLAKE2b-256", "BLAKE2b-512", "SM3"}) {
    auto hs = HashStream::create(streamCtx, alg, 0);
    hs.update(streamCtx, abc);
    const auto d = hs.digest(streamCtx);
    if (std::string(alg) == "SM3" && toHex(d) != "66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0") {
      std::printf("FAIL[hashStream.SM3]: digest=%s\n", toHex(d).c_str());
      failures += 1;
    }
    if (d.size() < 32) {
      std::printf("FAIL[hashStream.%s]: len=%zu\n", alg, d.size());
      failures += 1;
    }
  }
  {
    auto hs = HashStream::create(streamCtx, "SHAKE-256", 64);
    hs.update(streamCtx, abc);
    if (hs.digest(streamCtx).size() != 64) {
      std::printf("FAIL[hashStream.SHAKE-256]: len\n");
      failures += 1;
    }
  }

  // 3. HmacStream + KMAC 流式与一次性对比 + 状态机负例
  const auto key = toUtf8Bytes("0123456789abcdef0123456789abcdef");
  const auto custom = toUtf8Bytes("ctx-label");
  for (const char* alg : {"HMAC-SHA256", "HMAC-SHA384", "HMAC-SHA512", "HMAC-SHA3-256", "HMAC-SHA3-384", "HMAC-SHA3-512", "HMAC-SM3"}) {
    auto s = HmacStream::create(streamCtx, alg, key, {}, 0);
    s.update(streamCtx, std::span<const std::uint8_t>(abc.data(), 1));
    s.update(streamCtx, std::span<const std::uint8_t>(abc.data() + 1, 2));
    const auto streamMac = s.finalize(streamCtx);
    const auto oneShot = HMAC::compute(primCtx, alg, key, abc);
    if (streamMac != oneShot) {
      std::printf("FAIL[hmacStream.%s]: stream != oneshot\n", alg);
      failures += 1;
    }
    expectOfslError<StreamErr>([&]() { (void)s.finalize(streamCtx); },
                               OFSN_CRYPTO_STREAM_ERR_INVALID_STATE, "hmacStream.after_final", failures);
  }
  {
    auto km = HmacStream::create(streamCtx, "KMAC-256", key, custom, 48);
    km.update(streamCtx, abc);
    const auto streamKmac = km.finalize(streamCtx);
    const auto oneShotKmac = KMAC::compute(primCtx, "KMAC-256", key, abc, custom, 48);
    if (streamKmac.size() != 48 || streamKmac != oneShotKmac) {
      std::printf("FAIL[kmacStream]: mismatch\n");
      failures += 1;
    }
  }

  // 4. AeadStream 全算法分段加密解密 + 篡改检测 + 状态机负例
  const auto aad = toUtf8Bytes("header-aad");
  const std::vector<std::uint8_t> plain(103, 0x42U);
  struct AeadSpec { const char* alg; std::size_t keyLen; std::size_t nonceLen; };
  const AeadSpec specs[] = {
      {"AES-128-GCM", 16, 12}, {"AES-192-GCM", 24, 12}, {"AES-256-GCM", 32, 12},
      {"ChaCha20-Poly1305", 32, 12}, {"XChaCha20-Poly1305", 32, 24}, {"SM4-GCM", 16, 12},
  };
  for (const auto& sp : specs) {
    const auto ak = CSPRNG::randomBytes(static_cast<std::uint32_t>(sp.keyLen));
    const auto an = CSPRNG::randomBytes(static_cast<std::uint32_t>(sp.nonceLen));
    auto enc = AeadStream::create(streamCtx, sp.alg, true, ak, an, aad);
    std::vector<std::uint8_t> ct;
    auto c1 = enc.update(streamCtx, std::span<const std::uint8_t>(plain.data(), 17));
    auto c2 = enc.update(streamCtx, std::span<const std::uint8_t>(plain.data() + 17, 40));
    auto c3 = enc.finish(streamCtx, std::span<const std::uint8_t>(plain.data() + 57, plain.size() - 57));
    ct.insert(ct.end(), c1.begin(), c1.end());
    ct.insert(ct.end(), c2.begin(), c2.end());
    ct.insert(ct.end(), c3.begin(), c3.end());
    expectOfslError<StreamErr>([&]() { (void)enc.finish(streamCtx, {}); },
                               OFSN_CRYPTO_STREAM_ERR_INVALID_STATE, "aead.enc_after_finish", failures);

    auto dec = AeadStream::create(streamCtx, sp.alg, false, ak, an, aad);
    std::vector<std::uint8_t> pt;
    auto p1 = dec.update(streamCtx, std::span<const std::uint8_t>(ct.data(), 33));
    if (!p1.empty()) {
      std::printf("FAIL[aeadStream.%s]: 解密 update 不得输出未认证明文\n", sp.alg);
      failures += 1;
    }
    auto p2 = dec.finish(streamCtx, std::span<const std::uint8_t>(ct.data() + 33, ct.size() - 33));
    pt.insert(pt.end(), p1.begin(), p1.end());
    pt.insert(pt.end(), p2.begin(), p2.end());
    if (pt != plain) {
      std::printf("FAIL[aeadStream.%s]: 明文往返不一致\n", sp.alg);
      failures += 1;
    }

    auto tampered = ct;
    tampered.back() ^= 0x01U;
    auto decBad = AeadStream::create(streamCtx, sp.alg, false, ak, an, aad);
    const auto badUp = decBad.update(streamCtx, std::span<const std::uint8_t>(tampered.data(), 33));
    if (!badUp.empty()) {
      std::printf("FAIL[aeadStream.%s]: 篡改分块 update 泄漏未认证明文\n", sp.alg);
      failures += 1;
    }
    expectOfslError<StreamErr>(
        [&]() { (void)decBad.finish(streamCtx, std::span<const std::uint8_t>(tampered.data() + 33, tampered.size() - 33)); },
        OFSN_CRYPTO_STREAM_ERR_INVALID_CIPHERTEXT, "aead.tampered", failures);
  }

  // C ABI 分块解密零未认证输出（RUP 防护）回归测试：128B 明文 -> 144B 密文，96B+48B 分块
  {
    const std::vector<std::uint8_t> rupPlain(128U, 0x5AU);
    const auto rupKey = CSPRNG::randomBytes(32);
    const auto rupNonce = CSPRNG::randomBytes(12);
    auto enc = AeadStream::create(streamCtx, "AES-256-GCM", true, rupKey, rupNonce, aad);
    const auto rupCt = enc.finish(streamCtx, rupPlain);
    if (rupCt.size() != 144U) {
      std::printf("FAIL[aeadStream.rup]: 密文长度期望 144 实际 %zu\n", rupCt.size());
      failures += 1;
    } else {
      const char aeadName[] = "AES-256-GCM";
      ofsn_aead_stream_t* hOk = nullptr;
      if (ofsn_aead_stream_create(
              streamCtx.nativeHandle(), aeadName, 11, 0, rupKey.data(), rupKey.size(),
              rupNonce.data(), rupNonce.size(), aad.data(), aad.size(), &hOk) != OFSN_OK) {
        std::printf("FAIL[aeadStream.rup]: 创建正常解密流失败\n");
        failures += 1;
      } else {
        std::vector<std::uint8_t> leakGuard(128U, 0xA5U);
        std::uint64_t upLen = 999U;
        const auto sUp = ofsn_aead_stream_update(
            streamCtx.nativeHandle(), hOk, rupCt.data(), 96U, leakGuard.data(), leakGuard.size(), &upLen);
        if (sUp != OFSN_OK || upLen != 0ULL || leakGuard != std::vector<std::uint8_t>(128U, 0xA5U)) {
          std::printf("FAIL[aeadStream.rup.ok_update]: status=%d outLen=%llu\n",
                      static_cast<int>(sUp), static_cast<unsigned long long>(upLen));
          failures += 1;
        }
        std::vector<std::uint8_t> ptOut(128U, 0x00U);
        std::uint64_t finLen = 0U;
        const auto sFin = ofsn_aead_stream_complete(
            streamCtx.nativeHandle(), hOk, rupCt.data() + 96U, 48U, ptOut.data(), ptOut.size(), &finLen);
        if (sFin != OFSN_OK || finLen != 128ULL || ptOut != rupPlain) {
          std::printf("FAIL[aeadStream.rup.ok_finish]: status=%d finLen=%llu\n",
                      static_cast<int>(sFin), static_cast<unsigned long long>(finLen));
          failures += 1;
        }
        static_cast<void>(ofsn_aead_stream_destroy(hOk));
      }

      auto badCt = rupCt;
      badCt.back() ^= 0xFFU;
      ofsn_aead_stream_t* hBad = nullptr;
      if (ofsn_aead_stream_create(
              streamCtx.nativeHandle(), aeadName, 11, 0, rupKey.data(), rupKey.size(),
              rupNonce.data(), rupNonce.size(), aad.data(), aad.size(), &hBad) != OFSN_OK) {
        std::printf("FAIL[aeadStream.rup]: 创建篡改解密流失败\n");
        failures += 1;
      } else {
        std::vector<std::uint8_t> leakGuard(128U, 0xA5U);
        std::uint64_t upLen = 999U;
        const auto sUp = ofsn_aead_stream_update(
            streamCtx.nativeHandle(), hBad, badCt.data(), 96U, leakGuard.data(), leakGuard.size(), &upLen);
        if (sUp != OFSN_OK || upLen != 0ULL || leakGuard != std::vector<std::uint8_t>(128U, 0xA5U)) {
          std::printf("FAIL[aeadStream.rup.bad_update]: 泄漏了未认证明文\n");
          failures += 1;
        }
        std::vector<std::uint8_t> outGuard(128U, 0xA5U);
        std::uint64_t finLen = 0U;
        const auto sFin = ofsn_aead_stream_complete(
            streamCtx.nativeHandle(), hBad, badCt.data() + 96U, 48U, outGuard.data(), outGuard.size(), &finLen);
        if (sFin != OFSN_CRYPTO_STREAM_ERR_INVALID_CIPHERTEXT || outGuard != std::vector<std::uint8_t>(128U, 0xA5U)) {
          std::printf("FAIL[aeadStream.rup.bad_finish]: status=%d\n", static_cast<int>(sFin));
          failures += 1;
        }
        static_cast<void>(ofsn_aead_stream_destroy(hBad));
      }
    }
  }

  // 5. ownerCleanup 清理泄漏 C ABI 句柄
  ofsn_hash_stream_t* rawHash = nullptr;
  const char algName[] = "SHA-256";
  if (ofsn_hash_stream_create(streamCtx.nativeHandle(), algName, 7, 0, &rawHash) != OFSN_OK || rawHash == nullptr) {
    std::printf("FAIL[ownerCleanup]: 创建测试句柄失败\n");
    failures += 1;
  } else {
    if (ofsn_crypto_stream_owner_cleanup() != OFSN_OK) {
      std::printf("FAIL[ownerCleanup]: 调用失败\n");
      failures += 1;
    }
    if (ofsn_hash_stream_destroy(rawHash) != OFSN_ERR_NOT_INITIALIZED) {
      std::printf("FAIL[ownerCleanup]: 清理后原句柄未失效\n");
      failures += 1;
    }
  }
  std::printf("OK: CSPRNG 与流式 Hash/HMAC/AEAD 验证通过\n");
}

void runMacGmPqcModernSuite(const openfsn::crypto_primitives::OfslContext& primCtx,
                            const openfsn::crypto_symmetric::OfslContext& symCtx,
                            const openfsn::crypto_asymmetric::OfslContext& asymCtx,
                            const openfsn::crypto_gm::OfslContext& gmCtx,
                            const openfsn::crypto_pqc::OfslContext& pqcCtx,
                            const openfsn::crypto_pqc::OfslContext& pqcEmptyCtx,
                            int& failures) {
  using openfsn::crypto::asymmetric::Ed448;
  using openfsn::crypto::asymmetric::X448;
  using openfsn::crypto::gm::SM2;
  using openfsn::crypto::gm::SM3;
  using openfsn::crypto::gm::SM4;
  using openfsn::crypto::hash::SHAKE;
  using openfsn::crypto::kdf::Argon2;
  using openfsn::crypto::kdf::Bcrypt;
  using openfsn::crypto::mac::HMAC;
  using openfsn::crypto::mac::KMAC;
  using openfsn::crypto::pqc::MLDSA;
  using openfsn::crypto::pqc::MLKEM;
  using openfsn::crypto::pqc::SLHDSA;
  using openfsn::crypto::random::CSPRNG;
  using openfsn::crypto::symmetric::AESKW;
  using openfsn::crypto::symmetric::AESSIV;
  using openfsn::crypto::symmetric::XChaCha20Poly1305;

  using PrimErr = openfsn::crypto_primitives::OFSLError;
  using SymErr = openfsn::crypto_symmetric::OFSLError;
  using AsymErr = openfsn::crypto_asymmetric::OFSLError;
  using GmErr = openfsn::crypto_gm::OFSLError;
  using PqcErr = openfsn::crypto_pqc::OFSLError;

  const auto msg = toUtf8Bytes("openfsn-crypto-expansion-vector");
  const auto abc = toUtf8Bytes("abc");

  // 1. HMAC RFC 4231 Test Case 2 + SHAKE + KMAC + SM3
  const auto rfcKey = toUtf8Bytes("Jefe");
  const auto rfcData = toUtf8Bytes("what do ya want for nothing?");
  const auto hmacVec = HMAC::compute(primCtx, "HMAC-SHA256", rfcKey, rfcData);
  if (toHex(hmacVec) != "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843") {
    std::printf("FAIL[hmac.rfc4231]: %s\n", toHex(hmacVec).c_str());
    failures += 1;
  }
  const auto hmac384Vec = HMAC::compute(primCtx, "HMAC-SHA384", rfcKey, rfcData);
  if (toHex(hmac384Vec) != "af45d2e376484031617f78d2b58a6b1b9c7ef464f5a01b47e42ec3736322445e8e2240ca5e69e2c78b3239ecfab21649") {
    std::printf("FAIL[hmac384.rfc4231]: %s\n", toHex(hmac384Vec).c_str());
    failures += 1;
  }
  const auto shake128 = SHAKE::derive(primCtx, "SHAKE-128", abc, 32);
  if (toHex(shake128) != "5881092dd818bf5cf8a3ddb793fbcba74097d5c526a6d35f97b83351940f2cc8") {
    std::printf("FAIL[shake128.abc]: %s\n", toHex(shake128).c_str());
    failures += 1;
  }
  const auto shake256 = SHAKE::derive(primCtx, "SHAKE-256", abc, 32);
  if (toHex(shake256) != "483366601360a8771c6863080cc4114d8db44530f8f1e1ee4f94ea37e78b5739") {
    std::printf("FAIL[shake256.abc]: %s\n", toHex(shake256).c_str());
    failures += 1;
  }
  {
    const auto kmacKey = fromHex("404142434445464748494a4b4c4d4e4f505152535455565758595a5b5c5d5e5f");
    const auto kmacMsg = fromHex("00010203");
    const auto kmacKat = KMAC::compute(primCtx, "KMAC-128", kmacKey, kmacMsg, {}, 32);
    if (toHex(kmacKat) != "e5780b0d3ea6f7d3a429c5706aa43a00fadbd7d49628839e3187243f456ee14e") {
      std::printf("FAIL[kmac128.nist]: %s\n", toHex(kmacKat).c_str());
      failures += 1;
    }
  }
  if (toHex(SM3::digest(gmCtx, abc)) != "66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0") {
    std::printf("FAIL[sm3.abc]: mismatch\n");
    failures += 1;
  }

  // 2. SM4-GCM / SM4-CBC / SM4-CTR
  const auto sm4Key = CSPRNG::randomBytes(16);
  const auto sm4Iv12 = CSPRNG::randomBytes(12);
  const auto sm4Iv16 = CSPRNG::randomBytes(16);
  const auto aad = toUtf8Bytes("sm4-aad");
  for (const char* mode : {"SM4-GCM", "SM4-CBC", "SM4-CTR"}) {
    const bool isGcm = std::string(mode) == "SM4-GCM";
    const auto& iv = isGcm ? sm4Iv12 : sm4Iv16;
    const std::vector<std::uint8_t> modeAad = isGcm ? aad : std::vector<std::uint8_t>{};
    const auto ct = SM4::encrypt(gmCtx, mode, sm4Key, iv, modeAad, msg);
    const auto pt = SM4::decrypt(gmCtx, mode, sm4Key, iv, modeAad, ct);
    if (pt != msg) {
      std::printf("FAIL[sm4.%s]: 往返不一致\n", mode);
      failures += 1;
    }
  }
  expectOfslError<GmErr>([&]() { (void)SM4::encrypt(gmCtx, "SM4-CBC", sm4Key, sm4Iv16, aad, msg); },
                         OFSN_ERR_INVALID_ARG, "sm4_cbc.non_empty_aad", failures);
  auto badSm4Key = sm4Key;
  badSm4Key.pop_back();
  expectOfslError<GmErr>([&]() { (void)SM4::encrypt(gmCtx, "SM4-GCM", badSm4Key, sm4Iv12, aad, msg); },
                         OFSN_CRYPTO_GM_ERR_INVALID_KEY, "sm4.bad_key_len", failures);
  auto badGcm = SM4::encrypt(gmCtx, "SM4-GCM", sm4Key, sm4Iv12, aad, msg);
  badGcm[0] ^= 0x80U;
  expectOfslError<GmErr>([&]() { (void)SM4::decrypt(gmCtx, "SM4-GCM", sm4Key, sm4Iv12, aad, badGcm); },
                         OFSN_CRYPTO_GM_ERR_INVALID_CIPHERTEXT, "sm4_gcm.tampered", failures);

  // 3. SM2 密钥/签名/验签/加解密 + 逗号注入拒绝
  const auto sm2Kp = SM2::generateKeyPair(gmCtx);
  const auto sm2Sig = SM2::sign(gmCtx, sm2Kp.privateKey, "", msg);
  if (!SM2::verify(gmCtx, sm2Kp.publicKey, "", msg, sm2Sig)
      || SM2::verify(gmCtx, sm2Kp.publicKey, "other-id", msg, sm2Sig)) {
    std::printf("FAIL[sm2.sign_verify]: 验签行为错误\n");
    failures += 1;
  }
  const auto sm2CustomSig = SM2::sign(gmCtx, sm2Kp.privateKey, "alice@openfsn", msg);
  if (!SM2::verify(gmCtx, sm2Kp.publicKey, "alice@openfsn", msg, sm2CustomSig)) {
    std::printf("FAIL[sm2.custom_id]: 自定义 userId 验签失败\n");
    failures += 1;
  }
  expectOfslError<GmErr>([&]() { (void)SM2::sign(gmCtx, sm2Kp.privateKey, "bad,id", msg); },
                         OFSN_ERR_INVALID_ARG, "sm2.comma_in_userid", failures);
  const auto sm2Ct = SM2::encrypt(gmCtx, sm2Kp.publicKey, msg);
  if (SM2::decrypt(gmCtx, sm2Kp.privateKey, sm2Ct) != msg) {
    std::printf("FAIL[sm2.encrypt_decrypt]: 明文不一致\n");
    failures += 1;
  }
  auto badSm2Ct = sm2Ct;
  badSm2Ct.back() ^= 0x01U;
  expectOfslError<GmErr>([&]() { (void)SM2::decrypt(gmCtx, sm2Kp.privateKey, badSm2Ct); },
                         OFSN_CRYPTO_GM_ERR_INVALID_CIPHERTEXT, "sm2.tampered_ct", failures);
  const auto p256PubDer = fromHex(
      "3059301306072a8648ce3d020106082a8648ce3d03010703420004"
      "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"
      "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5");
  expectOfslError<GmErr>([&]() { (void)SM2::verify(gmCtx, p256PubDer, "", msg, sm2Sig); },
                         OFSN_CRYPTO_GM_ERR_INVALID_KEY, "sm2.non_sm2_curve_verify", failures);
  expectOfslError<GmErr>([&]() { (void)SM2::encrypt(gmCtx, p256PubDer, msg); },
                         OFSN_CRYPTO_GM_ERR_INVALID_KEY, "sm2.non_sm2_curve_encrypt", failures);

  // 4. PQC: ML-KEM, ML-DSA, SLH-DSA
  expectOfslError<PqcErr>([&]() { (void)MLKEM::generateKeyPair(pqcEmptyCtx, "ML-KEM-768"); },
                          OFSN_ERR_PERMISSION_DENIED, "mlkem.unauth", failures);
  for (const char* variant : {"ML-KEM-512", "ML-KEM-768", "ML-KEM-1024"}) {
    const auto kp1 = MLKEM::generateKeyPair(pqcCtx, variant);
    const auto kp2 = MLKEM::generateKeyPair(pqcCtx, variant);
    const auto encap = MLKEM::encapsulate(pqcCtx, variant, kp1.publicKey);
    const auto ss1 = MLKEM::decapsulate(pqcCtx, variant, kp1.privateKey, encap.ciphertext);
    const auto ssWrong = MLKEM::decapsulate(pqcCtx, variant, kp2.privateKey, encap.ciphertext);
    if (ss1 != encap.sharedSecret || ss1.size() != 32 || ssWrong == ss1) {
      std::printf("FAIL[mlkem.%s]: 封装解封一致性或隐式拒绝校验失败\n", variant);
      failures += 1;
    }
  }
  for (const char* variant : {"ML-DSA-44", "ML-DSA-65", "ML-DSA-87"}) {
    const auto kp = MLDSA::generateKeyPair(pqcCtx, variant);
    const auto sig = MLDSA::sign(pqcCtx, variant, kp.privateKey, msg);
    if (!MLDSA::verify(pqcCtx, variant, kp.publicKey, msg, sig)) {
      std::printf("FAIL[mldsa.%s]: 验签失败\n", variant);
      failures += 1;
    }
    auto tamperedMsg = msg;
    tamperedMsg[0] ^= 0xffU;
    if (MLDSA::verify(pqcCtx, variant, kp.publicKey, tamperedMsg, sig)) {
      std::printf("FAIL[mldsa.%s]: 篡改消息通过验签\n", variant);
      failures += 1;
    }
  }
  for (const char* variant : {
           "SLH-DSA-SHA2-128f", "SLH-DSA-SHA2-192f", "SLH-DSA-SHA2-256f",
           "SLH-DSA-SHAKE-128f", "SLH-DSA-SHAKE-192f", "SLH-DSA-SHAKE-256f",
           "SLH-DSA-SHA2-128s"}) {
    const auto kp = SLHDSA::generateKeyPair(pqcCtx, variant);
    const auto sig = SLHDSA::sign(pqcCtx, variant, kp.privateKey, msg);
    if (!SLHDSA::verify(pqcCtx, variant, kp.publicKey, msg, sig)) {
      std::printf("FAIL[slhdsa.%s]: 验签失败\n", variant);
      failures += 1;
    }
  }

  // 5. XChaCha20-Poly1305 / AES-SIV / AES-KW
  const auto xKey = CSPRNG::randomBytes(32);
  const auto xNonce = CSPRNG::randomBytes(24);
  const auto xCt = XChaCha20Poly1305::encrypt(symCtx, xKey, xNonce, aad, msg);
  if (XChaCha20Poly1305::decrypt(symCtx, xKey, xNonce, aad, xCt) != msg) {
    std::printf("FAIL[xchacha20]: 往返不一致\n");
    failures += 1;
  }
  expectOfslError<SymErr>([&]() { (void)XChaCha20Poly1305::decrypt(symCtx, xKey, xNonce, abc, xCt); },
                          OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT, "xchacha20.wrong_aad", failures);

  for (const std::uint32_t sivKeyLen : {32U, 48U, 64U}) {
    const auto sKey = CSPRNG::randomBytes(sivKeyLen);
    const auto sNonce = CSPRNG::randomBytes(16);
    const auto sCt = AESSIV::encrypt(symCtx, sKey, sNonce, aad, msg);
    if (AESSIV::decrypt(symCtx, sKey, sNonce, aad, sCt) != msg) {
      std::printf("FAIL[aes_siv.%u]: 往返不一致\n", sivKeyLen);
      failures += 1;
    }
  }
  const auto kek = CSPRNG::randomBytes(32);
  const auto targetKey16 = CSPRNG::randomBytes(16);
  const auto wrapped = AESKW::wrap(symCtx, kek, targetKey16, false);
  if (AESKW::unwrap(symCtx, kek, wrapped, false) != targetKey16) {
    std::printf("FAIL[aes_kw]: unpadded 往返不一致\n");
    failures += 1;
  }
  auto badWrapped = wrapped;
  badWrapped[0] ^= 0x01U;
  expectOfslError<SymErr>([&]() { (void)AESKW::unwrap(symCtx, kek, badWrapped, false); },
                          OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT, "aes_kw.tampered", failures);
  const auto targetKey13 = CSPRNG::randomBytes(13);
  const auto wrappedPad = AESKW::wrap(symCtx, kek, targetKey13, true);
  if (AESKW::unwrap(symCtx, kek, wrappedPad, true) != targetKey13) {
    std::printf("FAIL[aes_kwp]: padded 往返不一致\n");
    failures += 1;
  }
  expectOfslError<SymErr>([&]() { (void)AESKW::wrap(symCtx, kek, targetKey13, false); },
                          OFSN_ERR_INVALID_ARG, "aes_kw.unaligned_unpadded", failures);
  {
    const auto rfcKek = fromHex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
    const auto rfcDataKey = fromHex("00112233445566778899aabbccddeeff000102030405060708090a0b0c0d0e0f");
    const auto rfcWrapped = AESKW::wrap(symCtx, rfcKek, rfcDataKey, false);
    if (toHex(rfcWrapped) != "28c9f404c4b810f4cbccb35cfb87f8263f5786e2d80ed326cbc7f0e71a99f43bfb988b9b7a02dd21") {
      std::printf("FAIL[aes_kw.rfc3394]: %s\n", toHex(rfcWrapped).c_str());
      failures += 1;
    }
  }

  // 6. Ed448 (+ Ed448ctx) / X448
  const auto edKp = Ed448::generateKeyPair(asymCtx);
  const auto edCtx = toUtf8Bytes("ed448-ctx-v1");
  const auto edSig = Ed448::sign(asymCtx, edKp.privateKey, {}, msg);
  const auto edCtxSig = Ed448::sign(asymCtx, edKp.privateKey, edCtx, msg);
  if (!Ed448::verify(asymCtx, edKp.publicKey, {}, msg, edSig)
      || !Ed448::verify(asymCtx, edKp.publicKey, edCtx, msg, edCtxSig)
      || Ed448::verify(asymCtx, edKp.publicKey, {}, msg, edCtxSig)) {
    std::printf("FAIL[ed448]: 签名或上下文隔离失败\n");
    failures += 1;
  }
  std::vector<std::uint8_t> oversizeEdCtx(256, 0x11U);
  expectOfslError<AsymErr>([&]() { (void)Ed448::sign(asymCtx, edKp.privateKey, oversizeEdCtx, msg); },
                           OFSN_ERR_INVALID_ARG, "ed448.oversize_ctx", failures);

  const auto xAlice = X448::generateKeyPair(asymCtx);
  const auto xBob = X448::generateKeyPair(asymCtx);
  const auto secA = X448::deriveSharedSecret(asymCtx, xAlice.privateKey, xBob.publicKey);
  const auto secB = X448::deriveSharedSecret(asymCtx, xBob.privateKey, xAlice.publicKey);
  if (secA.size() != 56 || secA != secB) {
    std::printf("FAIL[x448]: 共享密钥不一致 len=%zu\n", secA.size());
    failures += 1;
  }

  // 7. Argon2i / Argon2d / Argon2id + Bcrypt
  const auto pwd = toUtf8Bytes("correct-horse-battery-staple");
  const auto salt = toUtf8Bytes("0123456789abcdef");
  for (const char* v : {"Argon2i", "Argon2d", "Argon2id"}) {
    const auto d1 = Argon2::derive(primCtx, v, pwd, salt, 64, 2, 2, 32);
    const auto d2 = Argon2::derive(primCtx, v, pwd, salt, 64, 2, 2, 32);
    if (d1.size() != 32 || d1 != d2) {
      std::printf("FAIL[argon2.%s]: 派生异常\n", v);
      failures += 1;
    }
  }
  expectOfslError<PrimErr>([&]() { (void)Argon2::derive(primCtx, "Argon2id", pwd, salt, 65537U, 1, 1, 32); },
                           OFSN_ERR_RESOURCE_EXHAUSTED, "argon2.over_budget_mem", failures);
  expectOfslError<PrimErr>([&]() { (void)Argon2::derive(primCtx, "Argon2id", pwd, salt, 8U, 1, 2, 32); },
                           OFSN_ERR_INVALID_ARG, "argon2.mem_lt_8p", failures);
  {
    const auto rfcPwd = fromHex("0101010101010101010101010101010101010101010101010101010101010101");
    const auto rfcSalt = fromHex("02020202020202020202020202020202");
    const auto rfcOut = Argon2::derive(primCtx, "Argon2id", rfcPwd, rfcSalt, 32U, 3U, 4U, 32U);
    if (toHex(rfcOut) != "03aab965c12001c9d7d0d2de33192c0494b684bb148196d73c1df1acaf6d0c2e") {
      std::printf("FAIL[argon2id.rfc9106]: %s\n", toHex(rfcOut).c_str());
      failures += 1;
    }
  }

  const auto bcHash = Bcrypt::hash(primCtx, "openfsn-password", 4);
  if (!Bcrypt::verify(primCtx, "openfsn-password", bcHash) || Bcrypt::verify(primCtx, "wrong", bcHash)) {
    std::printf("FAIL[bcrypt]: 校验行为异常\n");
    failures += 1;
  }
  expectOfslError<PrimErr>([&]() { (void)Bcrypt::hash(primCtx, std::string(73, 'x'), 4); },
                           OFSN_ERR_INVALID_ARG, "bcrypt.over_72_bytes", failures);
  std::string nulPwd("abc\0def", 7);
  expectOfslError<PrimErr>([&]() { (void)Bcrypt::hash(primCtx, nulPwd, 4); },
                           OFSN_ERR_INVALID_ARG, "bcrypt.nul_byte", failures);

  std::printf("OK: MAC/GM/PQC/Modern/KDF 全域正反例验证通过\n");
}

using CreateContextFn = ofsn_status_t (*)(const std::uint8_t*, std::uint64_t, ofsn_context_t**);
using DestroyContextFn = ofsn_status_t (*)(ofsn_context_t*);

// 遵守 H3/P9 句柄隔离边界：每个独立 shared DLL 维护各自的 context 句柄表，绝不跨 DLL 共享裸 context。
struct UnitContextGuard final {
  ofsn_context_t* handle = nullptr;
  DestroyContextFn destroyFn = nullptr;

  UnitContextGuard() = default;
  UnitContextGuard(const UnitContextGuard&) = delete;
  UnitContextGuard& operator=(const UnitContextGuard&) = delete;
  ~UnitContextGuard() noexcept {
    if (handle != nullptr && destroyFn != nullptr) {
      static_cast<void>(destroyFn(handle));
      handle = nullptr;
    }
  }

  bool init(const char* dllName, const char* permsJson) {
    CreateContextFn createFn = &ofsn_context_create_from_json;
    destroyFn = &ofsn_context_destroy;
#ifdef _WIN32
    HMODULE mod = GetModuleHandleA(dllName);
    if (mod == nullptr) mod = LoadLibraryA(dllName);
    if (mod == nullptr) {
      std::printf("FATAL: 无法加载 %s\n", dllName);
      return false;
    }
    createFn = reinterpret_cast<CreateContextFn>(GetProcAddress(mod, "ofsn_context_create_from_json"));
    destroyFn = reinterpret_cast<DestroyContextFn>(GetProcAddress(mod, "ofsn_context_destroy"));
    if (createFn == nullptr || destroyFn == nullptr) {
      std::printf("FATAL: %s 缺少 context 导出符号\n", dllName);
      return false;
    }
#else
    static_cast<void>(dllName);
#endif
    const auto len = static_cast<std::uint64_t>(std::strlen(permsJson));
    if (createFn(reinterpret_cast<const std::uint8_t*>(permsJson), len, &handle) != OFSN_OK || handle == nullptr) {
      std::printf("FATAL: 为 %s 创建权限上下文失败\n", dllName);
      return false;
    }
    return true;
  }
};

}  // namespace

int main() {
  std::setvbuf(stdout, nullptr, _IONBF, 0);
  int failures = 0;

  constexpr char kEmptyPerms[] = "[]";
  constexpr char kPrimPerms[] =
      "[\"crypto_primitives.hmac_compute\",\"crypto_primitives.shake_derive\",\"crypto_primitives.kmac_compute\","
      "\"crypto_primitives.argon2_derive\",\"crypto_primitives.bcrypt_hash\",\"crypto_primitives.bcrypt_verify\"]";
  constexpr char kSymPerms[] =
      "[\"crypto_symmetric.xchacha20_poly1305_encrypt\",\"crypto_symmetric.xchacha20_poly1305_decrypt\","
      "\"crypto_symmetric.aes_siv_encrypt\",\"crypto_symmetric.aes_siv_decrypt\","
      "\"crypto_symmetric.aes_kw_wrap\",\"crypto_symmetric.aes_kw_unwrap\"]";
  constexpr char kAsymPerms[] =
      "[\"crypto_asymmetric.ed448_generate_keypair\",\"crypto_asymmetric.ed448_sign\",\"crypto_asymmetric.ed448_verify\","
      "\"crypto_asymmetric.x448_generate_keypair\",\"crypto_asymmetric.x448_derive_shared_secret\"]";
  constexpr char kStreamPerms[] = "[\"crypto_stream.stream\"]";
  constexpr char kGmPerms[] = "[\"crypto_gm.gm\"]";
  constexpr char kPqcPerms[] = "[\"crypto_pqc.pqc\"]";
  constexpr char kX509Perms[] = "[\"crypto_x509.x509\"]";

  UnitContextGuard primRaw;
  UnitContextGuard symRaw;
  UnitContextGuard asymRaw;
  UnitContextGuard streamRaw;
  UnitContextGuard streamEmptyRaw;
  UnitContextGuard gmRaw;
  UnitContextGuard pqcRaw;
  UnitContextGuard pqcEmptyRaw;
  UnitContextGuard x509Raw;
  UnitContextGuard x509EmptyRaw;
  if (!primRaw.init("ofsl_crypto_primitives.dll", kPrimPerms)
      || !symRaw.init("ofsl_crypto_symmetric.dll", kSymPerms)
      || !asymRaw.init("ofsl_crypto_asymmetric.dll", kAsymPerms)
      || !streamRaw.init("ofsl_crypto_stream.dll", kStreamPerms)
      || !streamEmptyRaw.init("ofsl_crypto_stream.dll", kEmptyPerms)
      || !gmRaw.init("ofsl_crypto_gm.dll", kGmPerms)
      || !pqcRaw.init("ofsl_crypto_pqc.dll", kPqcPerms)
      || !pqcEmptyRaw.init("ofsl_crypto_pqc.dll", kEmptyPerms)
      || !x509Raw.init("ofsl_crypto_x509.dll", kX509Perms)
      || !x509EmptyRaw.init("ofsl_crypto_x509.dll", kEmptyPerms)) {
    return 2;
  }

  try {
    const openfsn::crypto_primitives::OfslContext primCtx(primRaw.handle);
    const openfsn::crypto_symmetric::OfslContext symCtx(symRaw.handle);
    const openfsn::crypto_asymmetric::OfslContext asymCtx(asymRaw.handle);
    const openfsn::crypto_stream::OfslContext streamCtx(streamRaw.handle);
    const openfsn::crypto_stream::OfslContext streamEmptyCtx(streamEmptyRaw.handle);
    const openfsn::crypto_gm::OfslContext gmCtx(gmRaw.handle);
    const openfsn::crypto_pqc::OfslContext pqcCtx(pqcRaw.handle);
    const openfsn::crypto_pqc::OfslContext pqcEmptyCtx(pqcEmptyRaw.handle);
    const openfsn::crypto_x509::OfslContext x509Ctx(x509Raw.handle);
    const openfsn::crypto_x509::OfslContext x509EmptyCtx(x509EmptyRaw.handle);

    runStreamAndRandomSuite(primCtx, streamCtx, streamEmptyCtx, failures);
    runMacGmPqcModernSuite(primCtx, symCtx, asymCtx, gmCtx, pqcCtx, pqcEmptyCtx, failures);
    crypto_x509_test::runX509Suite(x509Ctx, x509EmptyCtx, asymCtx, pqcCtx, failures);
  } catch (const std::exception& err) {
    std::printf("FATAL std::exception: %s\n", err.what());
    failures += 1;
  }

  if (failures == 0) {
    std::printf("CRYPTO_EXPANSION_NATIVE_SUITE=passed\n");
    return 0;
  }
  std::printf("CRYPTO_EXPANSION_NATIVE_SUITE=failed (%d)\n", failures);
  return 1;
}
