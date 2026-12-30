// crypto v2.13.0 Track A 14 方法 C++ Core 单元测试套件（供 cpp_core_suite.cpp 调用）。
// @aiep ofsl-crypto-plan-0011-v2-13-botan-reuse-expansion#feature/plan0011-wycheproof-and-delivery
#ifndef OFSL_TESTS_CRYPTO_WEBCRYPTO_EXPANSION_CORE_SUITE_HPP
#define OFSL_TESTS_CRYPTO_WEBCRYPTO_EXPANSION_CORE_SUITE_HPP

#include "crypto_asymmetric_core.h"
#include "crypto_primitives_core.h"
#include "ofsn_crypto_primitives.h"

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>
#include <set>
#include <string>
#include <vector>

namespace webcrypto_expansion_tests {

using AnchorBytesFn = ofsn_status_t (*)(
    const ofsn_context_t*, const std::uint8_t*, std::uint64_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

inline std::vector<std::uint8_t> u32Be(std::uint32_t value) {
  return {
      static_cast<std::uint8_t>((value >> 24U) & 0xFFU),
      static_cast<std::uint8_t>((value >> 16U) & 0xFFU),
      static_cast<std::uint8_t>((value >> 8U) & 0xFFU),
      static_cast<std::uint8_t>(value & 0xFFU),
  };
}

inline void appendField(std::vector<std::uint8_t>& dst, const std::vector<std::uint8_t>& field) {
  const auto len = u32Be(static_cast<std::uint32_t>(field.size()));
  dst.insert(dst.end(), len.begin(), len.end());
  dst.insert(dst.end(), field.begin(), field.end());
}

inline void appendFieldStr(std::vector<std::uint8_t>& dst, const std::string& text) {
  appendField(dst, std::vector<std::uint8_t>(text.begin(), text.end()));
}

inline ofsn_status_t callTwoPhase(AnchorBytesFn fn, const std::vector<std::uint8_t>& input, std::vector<std::uint8_t>& out) {
  std::uint64_t reqLen = 0;
  auto status = fn(nullptr, input.data(), static_cast<std::uint64_t>(input.size()), nullptr, 0, &reqLen);
  if (status != OFSN_OK && status != OFSN_ERR_BUFFER_TOO_SMALL) return status;
  out.assign(static_cast<std::size_t>(reqLen), 0);
  status = fn(nullptr, input.data(), static_cast<std::uint64_t>(input.size()),
              out.data(), static_cast<std::uint64_t>(out.size()), &reqLen);
  if (status == OFSN_OK) out.resize(static_cast<std::size_t>(reqLen));
  return status;
}

inline std::string bytesToHex(const std::vector<std::uint8_t>& data) {
  constexpr char kDigits[] = "0123456789abcdef";
  std::string out;
  out.reserve(data.size() * 2U);
  for (const auto b : data) {
    out.push_back(kDigits[(b >> 4U) & 0x0FU]);
    out.push_back(kDigits[b & 0x0FU]);
  }
  return out;
}

inline int runWebCryptoExpansionSuite(ofsl::crypto_asymmetric::CryptoAsymmetricCore& asymCore) {
  int failures = 0;
  const auto check = [&](bool cond, const char* msg) {
    if (!cond) {
      std::printf("FAIL: [webcrypto] %s\n", msg);
      failures += 1;
    }
  };

  // 1. BLAKE2b 256 / 512 (RFC 7693)
  {
    std::vector<std::uint8_t> out;
    check(callTwoPhase(&ofsl::crypto_primitives::blake2b256, {}, out) == OFSN_OK
              && bytesToHex(out) == "0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8",
          "BLAKE2b-256 空输入向量");
    check(callTwoPhase(&ofsl::crypto_primitives::blake2b256, {'a', 'b', 'c'}, out) == OFSN_OK
              && bytesToHex(out) == "bddd813c634239723171ef3fee98579b94964e3bb1cb3e427262c8c068d52319",
          "BLAKE2b-256 abc 向量");
    check(callTwoPhase(&ofsl::crypto_primitives::blake2b512, {}, out) == OFSN_OK
              && bytesToHex(out) == "786a02f742015903c6c6fd852552d272912f4740e15847618a86e217f71f5419d25e1031afee585313896444934eb04b903a685b1448b755d56f701afe9be2ce",
          "BLAKE2b-512 空输入向量");
    check(callTwoPhase(&ofsl::crypto_primitives::blake2b512, {'a', 'b', 'c'}, out) == OFSN_OK
              && bytesToHex(out) == "ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923",
          "BLAKE2b-512 abc 向量");
  }

  // 2. scrypt (RFC 7914 + 硬上限负例)
  {
    std::vector<std::uint8_t> scryptIn;
    appendField(scryptIn, {});
    appendField(scryptIn, {});
    for (const auto p : {16U, 1U, 1U, 64U}) {
      const auto b = u32Be(p);
      scryptIn.insert(scryptIn.end(), b.begin(), b.end());
    }
    std::vector<std::uint8_t> out;
    check(callTwoPhase(&ofsl::crypto_primitives::scryptDerive, scryptIn, out) == OFSN_OK
              && bytesToHex(out) == "77d6576238657b203b19ca42c18a0497f16b4844e3074ae8dfdffa3fede21442fcd0069ded0948f8326a753a0fc81f17e8d3e0fb2e0d3628cf35e20c38d18906",
          "scrypt RFC7914 empty 向量");

    // 64 MiB 超限负例：N=65536, r=8, p=2 -> 128 MiB > 64 MiB -> OFSN_ERR_INVALID_ARG (-2)
    std::vector<std::uint8_t> overMem;
    appendFieldStr(overMem, "pw");
    appendFieldStr(overMem, "salt");
    for (const auto p : {65536U, 8U, 2U, 32U}) {
      const auto b = u32Be(p);
      overMem.insert(overMem.end(), b.begin(), b.end());
    }
    check(callTwoPhase(&ofsl::crypto_primitives::scryptDerive, overMem, out) == OFSN_ERR_INVALID_ARG,
          "scrypt 超 64 MiB 应返回 OFSN_ERR_INVALID_ARG (-2)");

    // PKCS#8 PBES2-PBKDF2 超 2,000,000 次与 PBES2-scrypt 超 64 MiB 统一返回 OFSN_ERR_INVALID_ARG (-2)
    const auto makeDerTlv = [](std::uint8_t tag, const std::vector<std::uint8_t>& body) {
      std::vector<std::uint8_t> out{tag};
      const std::size_t n = body.size();
      if (n < 0x80U) {
        out.push_back(static_cast<std::uint8_t>(n));
      } else if (n <= 0xFFU) {
        out.push_back(0x81U);
        out.push_back(static_cast<std::uint8_t>(n));
      } else {
        out.push_back(0x82U);
        out.push_back(static_cast<std::uint8_t>((n >> 8U) & 0xFFU));
        out.push_back(static_cast<std::uint8_t>(n & 0xFFU));
      }
      out.insert(out.end(), body.begin(), body.end());
      return out;
    };
    const auto makeDerUint = [&](std::uint32_t v) {
      std::vector<std::uint8_t> raw;
      if (v >= 0x1000000U) raw.push_back(static_cast<std::uint8_t>((v >> 24U) & 0xFFU));
      if (v >= 0x10000U || !raw.empty()) raw.push_back(static_cast<std::uint8_t>((v >> 16U) & 0xFFU));
      if (v >= 0x100U || !raw.empty()) raw.push_back(static_cast<std::uint8_t>((v >> 8U) & 0xFFU));
      raw.push_back(static_cast<std::uint8_t>(v & 0xFFU));
      if ((raw[0] & 0x80U) != 0U) raw.insert(raw.begin(), 0x00U);
      return makeDerTlv(0x02U, raw);
    };
    const auto concatAll = [](std::initializer_list<std::vector<std::uint8_t>> parts) {
      std::vector<std::uint8_t> dst;
      for (const auto& p : parts) dst.insert(dst.end(), p.begin(), p.end());
      return dst;
    };
    const std::vector<std::uint8_t> kOidPbes2{0x06U, 0x09U, 0x2AU, 0x86U, 0x48U, 0x86U, 0xF7U, 0x0DU, 0x01U, 0x05U, 0x0DU};
    const std::vector<std::uint8_t> kOidPbkdf2{0x06U, 0x09U, 0x2AU, 0x86U, 0x48U, 0x86U, 0xF7U, 0x0DU, 0x01U, 0x05U, 0x0CU};
    const std::vector<std::uint8_t> kOidScrypt{0x06U, 0x09U, 0x2BU, 0x06U, 0x01U, 0x04U, 0x01U, 0xDAU, 0x47U, 0x04U, 0x0BU};
    const std::vector<std::uint8_t> kOidAes256Cbc{0x06U, 0x09U, 0x60U, 0x86U, 0x48U, 0x01U, 0x65U, 0x03U, 0x04U, 0x01U, 0x2AU};
    const std::vector<std::uint8_t> kSalt(8U, 0x55U);
    const std::vector<std::uint8_t> kIv(16U, 0x22U);
    const std::vector<std::uint8_t> kCt(16U, 0x33U);
    const auto encScheme = makeDerTlv(0x30U, concatAll({kOidAes256Cbc, makeDerTlv(0x04U, kIv)}));
    const auto pbkdf2Over = makeDerTlv(0x30U, concatAll({
        makeDerTlv(0x30U, concatAll({
            kOidPbes2,
            makeDerTlv(0x30U, concatAll({
                makeDerTlv(0x30U, concatAll({
                    kOidPbkdf2,
                    makeDerTlv(0x30U, concatAll({makeDerTlv(0x04U, kSalt), makeDerUint(2000001U)}))})),
                encScheme}))})),
        makeDerTlv(0x04U, kCt)}));
    std::vector<std::uint8_t> pkcs8PbkdfIn;
    appendField(pkcs8PbkdfIn, pbkdf2Over);
    appendFieldStr(pkcs8PbkdfIn, "pw");
    check(callTwoPhase(&ofsl::crypto_primitives::pkcs8EncryptedDecode, pkcs8PbkdfIn, out) == OFSN_ERR_INVALID_ARG,
          "pkcs8EncryptedDecode PBKDF2 超过 2,000,000 次应返回 OFSN_ERR_INVALID_ARG (-2)");

    const auto scryptOver = makeDerTlv(0x30U, concatAll({
        makeDerTlv(0x30U, concatAll({
            kOidPbes2,
            makeDerTlv(0x30U, concatAll({
                makeDerTlv(0x30U, concatAll({
                    kOidScrypt,
                    makeDerTlv(0x30U, concatAll({
                        makeDerTlv(0x04U, kSalt), makeDerUint(65536U), makeDerUint(8U), makeDerUint(2U)}))})),
                encScheme}))})),
        makeDerTlv(0x04U, kCt)}));
    std::vector<std::uint8_t> pkcs8ScryptIn;
    appendField(pkcs8ScryptIn, scryptOver);
    appendFieldStr(pkcs8ScryptIn, "pw");
    check(callTwoPhase(&ofsl::crypto_primitives::pkcs8EncryptedDecode, pkcs8ScryptIn, out) == OFSN_ERR_INVALID_ARG,
          "pkcs8EncryptedDecode scrypt 超 64 MiB 应返回 OFSN_ERR_INVALID_ARG (-2)");

    // N 非 2 的幂 -> OFSN_ERR_INVALID_ARG
    std::vector<std::uint8_t> badN;
    appendFieldStr(badN, "pw");
    appendFieldStr(badN, "salt");
    for (const auto p : {3U, 1U, 1U, 32U}) {
      const auto b = u32Be(p);
      badN.insert(badN.end(), b.begin(), b.end());
    }
    check(callTwoPhase(&ofsl::crypto_primitives::scryptDerive, badN, out) == OFSN_ERR_INVALID_ARG,
          "scrypt 非 2 的幂 N 应返回 OFSN_ERR_INVALID_ARG");
  }

  // 3. PEM / DER 编解码往返 + 超 1 MiB / 非法格式负例
  {
    const std::vector<std::uint8_t> sampleDer = {0x30U, 0x06U, 0x02U, 0x01U, 0x01U, 0x02U, 0x01U, 0x2AU};
    std::vector<std::uint8_t> pemIn;
    appendFieldStr(pemIn, "TEST DATA");
    appendField(pemIn, sampleDer);
    std::vector<std::uint8_t> pemOut;
    check(callTwoPhase(&ofsl::crypto_primitives::pemEncode, pemIn, pemOut) == OFSN_OK, "pemEncode 应成功");
    std::vector<std::uint8_t> derBack;
    check(callTwoPhase(&ofsl::crypto_primitives::pemDecode, pemOut, derBack) == OFSN_OK && derBack == sampleDer,
          "pemDecode 往返应还原 DER");

    std::vector<std::uint8_t> derEncoded;
    check(callTwoPhase(&ofsl::crypto_primitives::derEncode, sampleDer, derEncoded) == OFSN_OK && derEncoded == sampleDer,
          "derEncode 应验证并输出规范 DER");
    std::vector<std::uint8_t> derDecoded;
    check(callTwoPhase(&ofsl::crypto_primitives::derDecode, derEncoded, derDecoded) == OFSN_OK && derDecoded == sampleDer,
          "derDecode 应验证并输出规范 DER");

    // 超 1 MiB (1048577 字节) 负例
    const std::vector<std::uint8_t> oversized(1048577U, 0x41U);
    std::vector<std::uint8_t> errOut;
    check(callTwoPhase(&ofsl::crypto_primitives::pemDecode, oversized, errOut) == OFSN_ERR_INVALID_ARG,
          "pemDecode 超 1 MiB 应拒绝");
    check(callTwoPhase(&ofsl::crypto_primitives::derEncode, oversized, errOut) == OFSN_ERR_INVALID_ARG,
          "derEncode 超 1 MiB 应拒绝");
    check(callTwoPhase(&ofsl::crypto_primitives::derDecode, oversized, errOut) == OFSN_ERR_INVALID_ARG,
          "derDecode 超 1 MiB 应拒绝");
    std::vector<std::uint8_t> pemOversizedIn;
    appendFieldStr(pemOversizedIn, "TEST");
    appendField(pemOversizedIn, oversized);
    check(callTwoPhase(&ofsl::crypto_primitives::pemEncode, pemOversizedIn, errOut) == OFSN_ERR_INVALID_ARG,
          "pemEncode 超 1 MiB 应拒绝");

    // 非法 PEM / DER 负例
    const std::vector<std::uint8_t> badPem = {'N', 'O', 'T', ' ', 'P', 'E', 'M'};
    check(callTwoPhase(&ofsl::crypto_primitives::pemDecode, badPem, errOut) == OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY,
          "非法 PEM 应返回 INVALID_KEY");
    const std::vector<std::uint8_t> indefDer = {0x30U, 0x80U, 0x00U, 0x00U};
    check(callTwoPhase(&ofsl::crypto_primitives::derDecode, indefDer, errOut) == OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY,
          "不定长 BER 应返回 INVALID_KEY");
  }

  // 4. PKCS#8 encrypted 往返 + 错口令负例 + JWK (EC / RSA) 往返
  {
    const auto ecPair = asymCore.ecGenerateKeyPair(u32Be(2U));
    const std::uint32_t pubLen = (static_cast<std::uint32_t>(ecPair[0]) << 24U)
        | (static_cast<std::uint32_t>(ecPair[1]) << 16U)
        | (static_cast<std::uint32_t>(ecPair[2]) << 8U)
        | static_cast<std::uint32_t>(ecPair[3]);
    const std::vector<std::uint8_t> ecPub(ecPair.begin() + 4, ecPair.begin() + 4 + pubLen);
    const std::vector<std::uint8_t> ecPriv(ecPair.begin() + 4 + pubLen, ecPair.end());

    // PKCS#8 encrypted PEM & DER roundtrip
    for (const std::uint32_t fmt : {0U, 1U}) {
      std::vector<std::uint8_t> encIn;
      appendField(encIn, ecPriv);
      appendFieldStr(encIn, "correct-horse-battery");
      const auto fmtBytes = u32Be(fmt);
      encIn.insert(encIn.end(), fmtBytes.begin(), fmtBytes.end());
      std::vector<std::uint8_t> encOut;
      check(callTwoPhase(&ofsl::crypto_primitives::pkcs8EncryptedEncode, encIn, encOut) == OFSN_OK,
            "pkcs8EncryptedEncode 应成功");

      std::vector<std::uint8_t> decIn;
      appendField(decIn, encOut);
      appendFieldStr(decIn, "correct-horse-battery");
      std::vector<std::uint8_t> decOut;
      check(callTwoPhase(&ofsl::crypto_primitives::pkcs8EncryptedDecode, decIn, decOut) == OFSN_OK && decOut == ecPriv,
            "pkcs8EncryptedDecode 往返应一致");

      std::vector<std::uint8_t> wrongIn;
      appendField(wrongIn, encOut);
      appendFieldStr(wrongIn, "wrong-password");
      std::vector<std::uint8_t> wrongOut;
      check(callTwoPhase(&ofsl::crypto_primitives::pkcs8EncryptedDecode, wrongIn, wrongOut) == OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT,
            "pkcs8EncryptedDecode 错口令应返回 INVALID_CIPHERTEXT");
    }

    // JWK EC 公私钥往返
    std::vector<std::uint8_t> jwkPub, jwkPriv, derBack;
    check(callTwoPhase(&ofsl::crypto_primitives::jwkEncode, ecPub, jwkPub) == OFSN_OK, "jwkEncode EC 公钥应成功");
    check(callTwoPhase(&ofsl::crypto_primitives::jwkDecode, jwkPub, derBack) == OFSN_OK && derBack == ecPub,
          "jwkDecode EC 公钥往返应一致");
    check(callTwoPhase(&ofsl::crypto_primitives::jwkEncode, ecPriv, jwkPriv) == OFSN_OK, "jwkEncode EC 私钥应成功");
    check(callTwoPhase(&ofsl::crypto_primitives::jwkDecode, jwkPriv, derBack) == OFSN_OK,
          "jwkDecode EC 私钥应成功");
    std::vector<std::uint8_t> jwkPrivAgain;
    check(callTwoPhase(&ofsl::crypto_primitives::jwkEncode, derBack, jwkPrivAgain) == OFSN_OK && jwkPrivAgain == jwkPriv,
          "jwk EC 私钥规范往返应一致");

    // JWK RSA 公私钥往返
    const auto rsaPair = asymCore.rsaGenerateKeyPair(u32Be(2048U));
    const std::uint32_t rsaPubLen = (static_cast<std::uint32_t>(rsaPair[0]) << 24U)
        | (static_cast<std::uint32_t>(rsaPair[1]) << 16U)
        | (static_cast<std::uint32_t>(rsaPair[2]) << 8U)
        | static_cast<std::uint32_t>(rsaPair[3]);
    const std::vector<std::uint8_t> rsaPub(rsaPair.begin() + 4, rsaPair.begin() + 4 + rsaPubLen);
    const std::vector<std::uint8_t> rsaPriv(rsaPair.begin() + 4 + rsaPubLen, rsaPair.end());
    check(callTwoPhase(&ofsl::crypto_primitives::jwkEncode, rsaPub, jwkPub) == OFSN_OK, "jwkEncode RSA 公钥应成功");
    check(callTwoPhase(&ofsl::crypto_primitives::jwkDecode, jwkPub, derBack) == OFSN_OK && derBack == rsaPub,
          "jwkDecode RSA 公钥往返应一致");
    check(callTwoPhase(&ofsl::crypto_primitives::jwkEncode, rsaPriv, jwkPriv) == OFSN_OK, "jwkEncode RSA 私钥应成功");
    check(callTwoPhase(&ofsl::crypto_primitives::jwkDecode, jwkPriv, derBack) == OFSN_OK && derBack == rsaPriv,
          "jwkDecode RSA 私钥往返应一致");
  }

  // 5. CSPRNG: randomInt / randomFloat / uuidV4
  {
    std::int64_t val = 0;
    check(ofsl::crypto_primitives::randomInt(5, 5, &val) == OFSN_ERR_INVALID_ARG, "randomInt min==max 应报错");
    check(ofsl::crypto_primitives::randomInt(10, 5, &val) == OFSN_ERR_INVALID_ARG, "randomInt min>max 应报错");
    check(ofsl::crypto_primitives::randomInt(42, 43, &val) == OFSN_OK && val == 42, "randomInt 单点区间应返回 min");

    const std::int64_t i64Min = std::numeric_limits<std::int64_t>::min();
    const std::int64_t i64Max = std::numeric_limits<std::int64_t>::max();
    for (int i = 0; i < 64; ++i) {
      check(ofsl::crypto_primitives::randomInt(i64Min, i64Max, &val) == OFSN_OK && val >= i64Min && val < i64Max,
            "randomInt 全 int64 跨度应无溢出且在区间内");
      check(ofsl::crypto_primitives::randomInt(-10, 10, &val) == OFSN_OK && val >= -10 && val < 10,
            "randomInt [-10, 10) 应在区间内");
    }

    for (int i = 0; i < 64; ++i) {
      double f = -1.0;
      check(ofsl::crypto_primitives::randomFloat(&f) == OFSN_OK && f >= 0.0 && f < 1.0, "randomFloat 应在 [0, 1)");
    }

    std::set<std::string> uuids;
    for (int i = 0; i < 16; ++i) {
      std::uint8_t buf[36]{};
      std::uint64_t len = 0;
      check(ofsl::crypto_primitives::uuidV4(buf, sizeof(buf), &len) == OFSN_OK && len == 36U, "uuidV4 应输出 36 字节");
      const std::string u(reinterpret_cast<const char*>(buf), 36U);
      const bool fmtOk = u[8] == '-' && u[13] == '-' && u[18] == '-' && u[23] == '-'
          && u[14] == '4' && (u[19] == '8' || u[19] == '9' || u[19] == 'a' || u[19] == 'b');
      check(fmtOk, "uuidV4 格式与 version/variant 必须符合 RFC 4122/9562");
      uuids.insert(u);
    }
    check(uuids.size() == 16U, "uuidV4 连续生成不应重复");
  }

  return failures;
}

} // namespace webcrypto_expansion_tests

#endif /* OFSL_TESTS_CRYPTO_WEBCRYPTO_EXPANSION_CORE_SUITE_HPP */
