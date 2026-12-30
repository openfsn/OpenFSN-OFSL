// C++ Core 覆盖率 / sanitizer 测试入口：直接消费唯一 Core，避免把 Plan0036 前的 v2 SDK skeleton 误作语义证据。
// crypto 模块全部能力与错误分支，供 release 的 coverage-cpp / sanitizer-cpp gate 插桩编译运行。
// 覆盖面：generic encrypt/decrypt（AES-256-GCM 别名）、AES-256/128 GCM 与 CBC 往返与各错误分支
//（密钥不足 / 长度不足 / 篡改 tag / 非分组整倍数 / 填充非法）；SHA/HMAC/HKDF/PBKDF2/randomBytes/constantTimeEqual
// 与 RFC 向量及错误分支；exit 0 表示全部断言通过且无 sanitizer 报告。
#include "../../crypto_stream/native/hash_stream_core_suite.hpp"
#include "crypto_asymmetric_core.h"
#include "crypto_primitives_core.h"
#include "crypto_symmetric_core.h"
#include "webcrypto_expansion_core_suite.hpp"

#include <cstdint>
#include <cstdio>
#include <span>
#include <string>
#include <vector>

using PrimCore = ofsl::crypto_primitives::CryptoPrimitivesCore;
using SymCore = ofsl::crypto_symmetric::CryptoSymmetricCore;
using AsymCore = ofsl::crypto_asymmetric::CryptoAsymmetricCore;

namespace {

int g_failures = 0;

void expect(bool condition, const char* what) {
  if (!condition) {
    std::printf("FAIL: %s\n", what);
    g_failures += 1;
  }
}

const std::vector<std::uint8_t>& view(const std::vector<std::uint8_t>& data) {
  return data;
}

std::vector<std::uint8_t> bytes(std::initializer_list<std::uint8_t> values) {
  return std::vector<std::uint8_t>(values);
}

std::vector<std::uint8_t> repeat(std::uint8_t value, std::size_t count) {
  return std::vector<std::uint8_t>(count, value);
}

std::vector<std::uint8_t> concat(const std::vector<std::uint8_t>& a, const std::vector<std::uint8_t>& b) {
  std::vector<std::uint8_t> out(a);
  out.insert(out.end(), b.begin(), b.end());
  return out;
}

std::vector<std::uint8_t> packU32Be(std::uint32_t value) {
  return bytes({
      static_cast<std::uint8_t>((value >> 24) & 0xffU),
      static_cast<std::uint8_t>((value >> 16) & 0xffU),
      static_cast<std::uint8_t>((value >> 8) & 0xffU),
      static_cast<std::uint8_t>(value & 0xffU),
  });
}

std::vector<std::uint8_t> packField(const std::vector<std::uint8_t>& field) {
  return concat(packU32Be(static_cast<std::uint32_t>(field.size())), field);
}

std::uint32_t readU32Be(const std::vector<std::uint8_t>& data, std::size_t pos) {
  return (static_cast<std::uint32_t>(data[pos]) << 24)
      | (static_cast<std::uint32_t>(data[pos + 1]) << 16)
      | (static_cast<std::uint32_t>(data[pos + 2]) << 8)
      | static_cast<std::uint32_t>(data[pos + 3]);
}

struct FieldView {
  std::vector<std::uint8_t> data;
  std::size_t next;
};

FieldView readField(const std::vector<std::uint8_t>& payload, std::size_t pos) {
  const auto len = readU32Be(payload, pos);
  const auto begin = pos + 4;
  const auto end = begin + len;
  return {std::vector<std::uint8_t>(payload.begin() + static_cast<std::ptrdiff_t>(begin),
                                   payload.begin() + static_cast<std::ptrdiff_t>(end)),
          end};
}

struct KeyPair {
  std::vector<std::uint8_t> pub;
  std::vector<std::uint8_t> priv;
};

KeyPair splitKeyPair(const std::vector<std::uint8_t>& packed) {
  const auto pub = readField(packed, 0);
  return {pub.data, std::vector<std::uint8_t>(packed.begin() + static_cast<std::ptrdiff_t>(pub.next), packed.end())};
}

std::vector<std::uint8_t> packAeadPayload(const std::vector<std::uint8_t>& key,
                                          const std::vector<std::uint8_t>& nonce,
                                          const std::vector<std::uint8_t>& ad,
                                          const std::vector<std::uint8_t>& data) {
  return concat(concat(concat(key, packField(nonce)), packField(ad)), data);
}

std::vector<std::uint8_t> packAeadDecryptPayload(const std::vector<std::uint8_t>& key,
                                                 const std::vector<std::uint8_t>& ad,
                                                 const std::vector<std::uint8_t>& sealed) {
  const auto nonce = readField(sealed, 0);
  const auto tag = readField(sealed, nonce.next);
  const auto ciphertext = std::vector<std::uint8_t>(sealed.begin() + static_cast<std::ptrdiff_t>(tag.next), sealed.end());
  return concat(concat(concat(concat(key, packField(nonce.data)), packField(ad)), packField(tag.data)), ciphertext);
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

std::uint8_t hexNibble(char ch) {
  if (ch >= '0' && ch <= '9') {
    return static_cast<std::uint8_t>(ch - '0');
  }
  if (ch >= 'a' && ch <= 'f') {
    return static_cast<std::uint8_t>(10 + ch - 'a');
  }
  if (ch >= 'A' && ch <= 'F') {
    return static_cast<std::uint8_t>(10 + ch - 'A');
  }
  return 0;
}

std::vector<std::uint8_t> fromHex(const char* hex) {
  std::string input(hex);
  std::vector<std::uint8_t> out;
  out.reserve(input.size() / 2);
  for (std::size_t i = 0; i + 1 < input.size(); i += 2) {
    out.push_back(static_cast<std::uint8_t>((hexNibble(input[i]) << 4) | hexNibble(input[i + 1])));
  }
  return out;
}

void expectHex(const std::vector<std::uint8_t>& actual, const char* expectedHex, const char* what) {
  expect(toHex(actual) == expectedHex, what);
}

// 断言 Core 以异常报告错误分支；未抛出即记失败。
template <typename Fn>
void expectThrows(Fn&& fn, const char* what) {
  bool threw = false;
  try {
    (void)fn();
  } catch (const std::exception&) {
    threw = true;
  }
  expect(threw, what);
}

// 32 字节固定密钥（与对称测试同向量）。
const std::vector<std::uint8_t> kKey = repeat('k', 32);
// 16 字节固定密钥（AES-128 系列）。
const std::vector<std::uint8_t> kKey128 = repeat('j', 16);

void runGenericEncrypt(SymCore& sdk) {
  const auto plaintext = bytes({'o', 'p', 'e', 'n', 'f', 's', 'n'});
  const auto encryptPayload = concat(kKey, plaintext);
  const auto cipher = sdk.aes256GcmEncrypt(view(encryptPayload));
  expect(cipher.size() == 12 + plaintext.size() + 16, "AES-256-GCM 应返回标准线格式");
  const auto decryptPayload = concat(kKey, cipher);
  expect(sdk.aes256GcmDecrypt(view(decryptPayload)) == plaintext, "AES-256-GCM 往返应一致");

  const auto emptyCipher = sdk.aes256GcmEncrypt(view(kKey));
  const auto emptyDecryptPayload = concat(kKey, emptyCipher);
  expect(sdk.aes256GcmDecrypt(view(emptyDecryptPayload)).empty(), "AES-256-GCM 空往返应为空");

  expectThrows([&] { return sdk.aes256GcmEncrypt(view(repeat('k', 10))); }, "AES-256-GCM 密钥不足应报错");
  expectThrows([&] {
    const auto badPayload = concat(kKey, bytes({1, 2, 3}));
    return sdk.aes256GcmDecrypt(view(badPayload));
  }, "AES-256-GCM 过短密文应判非法");
}

template <typename Fn>
void runPhase(const char* name, Fn&& fn) {
  std::printf("PHASE: %s\n", name);
  std::fflush(stdout);
  fn();
}

void runGcm(SymCore& sdk) {
  for (const std::size_t len : {std::size_t{0}, std::size_t{3}, std::size_t{16}, std::size_t{31}, std::size_t{64}}) {
    const auto payload = concat(kKey, repeat(static_cast<std::uint8_t>(len + 1), len));
    const auto wire = sdk.aes256GcmEncrypt(view(payload));
    expect(wire.size() == 12 + len + 16, "GCM 线格式长度应为 iv12 + ct + tag16");
    const auto recovered = sdk.aes256GcmDecrypt(view(concat(kKey, wire)));
    expect(recovered.size() == len, "GCM 往返长度应一致");
  }

  // 篡改 tag 末字节 → 认证失败。
  auto wire = sdk.aes256GcmEncrypt(view(concat(kKey, repeat('p', 10))));
  wire.back() ^= 0xffU;
  expectThrows([&] { return sdk.aes256GcmDecrypt(view(concat(kKey, wire))); }, "GCM 篡改 tag 应判非法");

  expectThrows([&] { return sdk.aes256GcmEncrypt(view(repeat('k', 10))); }, "GCM 密钥不足应报错");
  expectThrows([&] { return sdk.aes256GcmDecrypt(view(repeat('k', 40))); }, "GCM 载荷不足以容纳 iv+tag 应判非法");
}

void runCbc(SymCore& sdk) {
  for (const std::size_t len : {std::size_t{0}, std::size_t{5}, std::size_t{16}, std::size_t{17}, std::size_t{48}}) {
    const auto payload = concat(kKey, repeat(static_cast<std::uint8_t>(len + 7), len));
    const auto wire = sdk.aes256CbcEncrypt(view(payload));
    expect(wire.size() % 16 == 0, "CBC 线格式应为分组整倍数");
    const auto recovered = sdk.aes256CbcDecrypt(view(concat(kKey, wire)));
    expect(recovered.size() == len, "CBC 往返长度应一致");
  }

  expectThrows([&] { return sdk.aes256CbcEncrypt(view(repeat('k', 10))); }, "CBC 密钥不足应报错");
  expectThrows([&] { return sdk.aes256CbcDecrypt(view(repeat('k', 40))); }, "CBC 载荷不足应判非法");
  // iv16 + 非分组整倍数密文（17 字节）→ 命中分组整倍数校验分支，确定性非法。
  expectThrows([&] { return sdk.aes256CbcDecrypt(view(concat(kKey, repeat('z', 16 + 17)))); }, "CBC 非分组整倍数应判非法");
  // 篡改 PKCS#7 填充字节 → 命中填充校验分支。
  auto cbcWire = sdk.aes256CbcEncrypt(view(concat(kKey, repeat('q', 20))));
  cbcWire.back() ^= 0xffU;
  expectThrows([&] { return sdk.aes256CbcDecrypt(view(concat(kKey, cbcWire))); }, "CBC 非法 PKCS#7 填充应判非法");
}

void runAes128(SymCore& sdk) {
  for (const std::size_t len : {std::size_t{0}, std::size_t{4}, std::size_t{16}, std::size_t{20}}) {
    const auto payload = concat(kKey128, repeat(static_cast<std::uint8_t>(len + 3), len));
    const auto gcmWire = sdk.aes128GcmEncrypt(view(payload));
    expect(gcmWire.size() == 12 + len + 16, "AES-128 GCM 线格式长度应为 iv12 + ct + tag16");
    expect(sdk.aes128GcmDecrypt(view(concat(kKey128, gcmWire))).size() == len, "AES-128 GCM 往返长度应一致");

    const auto cbcWire = sdk.aes128CbcEncrypt(view(payload));
    expect(cbcWire.size() % 16 == 0, "AES-128 CBC 线格式应为分组整倍数");
    expect(sdk.aes128CbcDecrypt(view(concat(kKey128, cbcWire))).size() == len, "AES-128 CBC 往返长度应一致");
  }

  expectThrows([&] { return sdk.aes128GcmEncrypt(view(repeat('j', 10))); }, "AES-128 GCM 密钥不足应报错");
  expectThrows([&] { return sdk.aes128CbcDecrypt(view(repeat('j', 40))); }, "AES-128 CBC 载荷不足应判非法");
}

void runExtendedSymmetric(SymCore& sdk, PrimCore& prim) {
  const auto key192 = repeat('m', 24);
  const auto nonce12 = repeat('n', 12);
  const auto nonce16 = repeat('i', 16);
  const auto ad = bytes({'a', 'd'});
  const auto text = bytes({'p', 'a', 'y', 'l', 'o', 'a', 'd'});

  const auto gcm192 = sdk.aes192GcmEncrypt(view(packAeadPayload(key192, nonce12, ad, text)));
  expect(sdk.aes192GcmDecrypt(view(packAeadDecryptPayload(key192, ad, gcm192))) == text, "AES-192 GCM prefixed 往返");
  expectThrows([&] { return sdk.aes192GcmEncrypt(view(packAeadPayload(key192, repeat('n', 8), ad, text))); }, "AES-192 GCM nonce 长度错误应报错");

  const auto cbc192 = sdk.aes192CbcEncrypt(view(concat(key192, text)));
  expect(sdk.aes192CbcDecrypt(view(concat(key192, cbc192))) == text, "AES-192 CBC 往返");

  const auto ctr128 = sdk.aes128CtrCrypt(view(concat(concat(kKey128, packField(nonce16)), text)));
  expect(sdk.aes128CtrCrypt(view(concat(concat(kKey128, packField(nonce16)), ctr128))) == text, "AES-128 CTR 二次异或回原文");
  const auto ctr256 = sdk.aes256CtrCrypt(view(concat(concat(kKey, packField(nonce16)), text)));
  expect(sdk.aes256CtrCrypt(view(concat(concat(kKey, packField(nonce16)), ctr256))) == text, "AES-256 CTR 二次异或回原文");

  const auto ccm128 = sdk.aes128CcmEncrypt(view(packAeadPayload(kKey128, nonce12, ad, text)));
  expect(sdk.aes128CcmDecrypt(view(packAeadDecryptPayload(kKey128, ad, ccm128))) == text, "AES-128 CCM 往返");
  const auto ccm256 = sdk.aes256CcmEncrypt(view(packAeadPayload(kKey, nonce12, ad, text)));
  expect(sdk.aes256CcmDecrypt(view(packAeadDecryptPayload(kKey, ad, ccm256))) == text, "AES-256 CCM 往返");

  const auto chachaPayload = concat(concat(concat(kKey, packField(nonce12)), packU32Be(1)), text);
  const auto chacha = sdk.chacha20Crypt(view(chachaPayload));
  expect(sdk.chacha20Crypt(view(concat(concat(concat(kKey, packField(nonce12)), packU32Be(1)), chacha))) == text, "ChaCha20 二次异或回原文");
  expect(prim.poly1305Mac(view(concat(kKey, text))).size() == 16, "Poly1305 输出长度应为 16");
  const auto chachaAead = sdk.chacha20Poly1305Encrypt(view(packAeadPayload(kKey, nonce12, ad, text)));
  expect(sdk.chacha20Poly1305Decrypt(view(packAeadDecryptPayload(kKey, ad, chachaAead))) == text, "ChaCha20-Poly1305 往返");
}

void runDigests(PrimCore& sdk) {
  expectHex(sdk.sha256(view(bytes({}))), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "SHA-256 空输入");
  expectHex(sdk.sha256(view(bytes({'a', 'b', 'c'}))), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "SHA-256 abc");
  expectHex(sdk.sha384(view(bytes({'a', 'b', 'c'}))), "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7", "SHA-384 abc");
  expectHex(sdk.sha512(view(bytes({'a', 'b', 'c'}))), "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f", "SHA-512 abc");
  expectHex(sdk.md5Legacy(view(bytes({}))), "d41d8cd98f00b204e9800998ecf8427e", "MD5 legacy 空输入");
  expectHex(sdk.md5Legacy(view(bytes({'a', 'b', 'c'}))), "900150983cd24fb0d6963f7d28e17f72", "MD5 legacy abc");
  expectHex(sdk.fipsSha3256(view(bytes({}))), "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a", "FIPS SHA3-256 空输入");
  expectHex(sdk.fipsSha3256(view(bytes({'a', 'b', 'c'}))), "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532", "FIPS SHA3-256 abc");
  expectHex(sdk.fipsSha3384(view(bytes({}))), "0c63a75b845e4f7d01107d852e4c2485c51a50aaaa94fc61995e71bbee983a2ac3713831264adb47fb6bd1e058d5f004", "FIPS SHA3-384 空输入");
  expectHex(sdk.fipsSha3384(view(bytes({'a', 'b', 'c'}))), "ec01498288516fc926459f58e2c6ad8df9b473cb0fc08c2596da7cf0e49be4b298d88cea927ac7f539f1edf228376d25", "FIPS SHA3-384 abc");
  expectHex(sdk.fipsSha3512(view(bytes({}))), "a69f73cca23a9ac5c8b567dc185a756e97c982164fe25859e0d1dcc1475c80a615b2123af1f5f94c11e3e9402c3ac558f500199d95b6d3e301758586281dcd26", "FIPS SHA3-512 空输入");
  expectHex(sdk.fipsSha3512(view(bytes({'a', 'b', 'c'}))), "b751850b1a57168a5693cd924b6b096e08f621827444f70d884f5d0240d2712e10e116e9192af3c91a7ec57647e3934057340b4cf408d5a56592f8274eec53f0", "FIPS SHA3-512 abc");
  expectHex(sdk.keccak256(view(bytes({}))), "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470", "Keccak-256 空输入");
  expectHex(sdk.keccak256(view(bytes({'a', 'b', 'c'}))), "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45", "Keccak-256 abc");
}

void runAdditionalDigests(PrimCore& sdk) {
  const auto abc = bytes({'a', 'b', 'c'});
  expect(sdk.sha1Legacy(view(abc)).size() == 20, "SHA-1 legacy 输出长度应为 20");
  expect(sdk.sha224(view(abc)).size() == 28, "SHA-224 输出长度应为 28");
  expect(sdk.ripemd160Legacy(view(abc)).size() == 20, "RIPEMD-160 legacy 输出长度应为 20");
  expect(sdk.fipsSha3224(view(abc)).size() == 28, "FIPS SHA3-224 输出长度应为 28");
}

void runHmac(PrimCore& sdk) {
  const auto key = repeat(static_cast<std::uint8_t>(0x0b), 20);
  const auto message = bytes({'H', 'i', ' ', 'T', 'h', 'e', 'r', 'e'});
  const auto payload = concat(packField(key), message);
  expectHex(sdk.hmacSha256(view(payload)), "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7", "HMAC-SHA256 RFC4231");
  expect(sdk.hmacSha512(view(payload)).size() == 64, "HMAC-SHA512 输出长度应为 64");
  expectThrows([&] { return sdk.hmacSha256(view(repeat('x', 2))); }, "HMAC 长度前缀越界应报错");
}

void runMacs(PrimCore& sdk) {
  expect(sdk.cmacAes128(view(concat(kKey128, bytes({'m', 's', 'g'})))).size() == 16, "CMAC-AES128 输出长度应为 16");
  expect(sdk.cmacAes256(view(concat(kKey, bytes({'m', 's', 'g'})))).size() == 16, "CMAC-AES256 输出长度应为 16");
  expectThrows([&] { return sdk.cmacAes128(view(repeat('c', 4))); }, "CMAC-AES128 密钥不足应报错");
}

void runHkdf(PrimCore& sdk) {
  const auto ikm = repeat(static_cast<std::uint8_t>(0x0b), 22);
  const auto salt = bytes({0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12});
  const auto info = bytes({0xf0, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9});
  const auto payload = concat(concat(concat(packField(ikm), packField(salt)), packField(info)), packU32Be(42));
  const auto okm = sdk.hkdfSha256(view(payload));
  expect(okm.size() == 42, "HKDF-SHA256 输出长度应匹配 outLen");
  expectHex(okm, "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865", "HKDF-SHA256 RFC5869 case1");
  expect(sdk.hkdfSha512(view(payload)).size() == 42, "HKDF-SHA512 输出长度应为 42");
  expect(sdk.hkdfSha256(view(concat(concat(concat(packField(ikm), packField(salt)), packField(info)), packU32Be(0)))).empty(), "HKDF outLen=0 应返回空");
  expectThrows([&] { return sdk.hkdfSha256(view(repeat('h', 3))); }, "HKDF 截断 payload 应报错");
}

void runPbkdf2(PrimCore& sdk) {
  const auto password = bytes({'p', 'a', 's', 's', 'w', 'o', 'r', 'd'});
  const auto salt = bytes({'s', 'a', 'l', 't'});
  const auto payload = concat(concat(concat(packField(password), packField(salt)), packU32Be(1)), packU32Be(32));
  expectHex(sdk.pbkdf2Sha256(view(payload)), "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b", "PBKDF2-SHA256 iter=1");
  expect(sdk.pbkdf2Sha512(view(payload)).size() == 32, "PBKDF2-SHA512 输出长度应为 32");
  expectThrows([&] { return sdk.pbkdf2Sha256(view(concat(concat(concat(packField(password), packField(salt)), packU32Be(0)), packU32Be(32)))); }, "PBKDF2 iterations=0 应报错");
  expectThrows([&] { return sdk.pbkdf2Sha256(view(concat(concat(concat(packField(password), packField(salt)), packU32Be(2000001)), packU32Be(32)))); }, "PBKDF2 iterations>2000000 应报错");
}

void runArgon2id(PrimCore& sdk) {
  const auto password = bytes({'p', 'a', 's', 's'});
  const auto salt = bytes({'1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f'});
  const auto payload = concat(
      concat(concat(packField(password), packField(salt)), packU32Be(8)),
      concat(concat(packU32Be(1), packU32Be(1)), packU32Be(32)));
  expectHex(sdk.argon2idDerive(view(payload)), "fa201c84c6bababb4652fa92d9cda5cb94b149bdc98fd4bf9eae1265a2202da2", "Argon2id Botan 向量");
  expectThrows([&] {
    return sdk.argon2idDerive(view(concat(
        concat(concat(packField(password), packField(salt)), packU32Be(0)),
        concat(concat(packU32Be(1), packU32Be(1)), packU32Be(32)))));
  }, "Argon2id memoryKiB=0 应报错");
  expectThrows([&] {
    return sdk.argon2idDerive(view(concat(
        concat(concat(packField(password), packField(salt)), packU32Be(4)),
        concat(concat(packU32Be(1), packU32Be(1)), packU32Be(32)))));
  }, "Argon2id memoryKiB<8 应报错");
  expectThrows([&] {
    return sdk.argon2idDerive(view(concat(
        concat(concat(packField(password), packField(salt)), packU32Be(65537)),
        concat(concat(packU32Be(1), packU32Be(1)), packU32Be(32)))));
  }, "Argon2id memoryKiB>65536 应报错");
  expectThrows([&] {
    return sdk.argon2idDerive(view(concat(
        concat(concat(packField(password), packField(salt)), packU32Be(16)),
        concat(concat(packU32Be(65), packU32Be(1)), packU32Be(32)))));
  }, "Argon2id iterations>64 应报错");
  expectThrows([&] {
    return sdk.argon2idDerive(view(concat(
        concat(concat(packField(password), packField(salt)), packU32Be(16)),
        concat(concat(packU32Be(1), packU32Be(9)), packU32Be(32)))));
  }, "Argon2id parallelism>8 应报错");
}

void runEd25519(AsymCore& sdk) {
  const auto priv = fromHex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60");
  const auto pub = fromHex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
  const auto sig = fromHex("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b");
  const auto message = bytes({});

  std::printf("PHASE: ed25519.generate\n");
  std::fflush(stdout);
  expect(sdk.ed25519GenerateKeyPair(view(bytes({}))).size() == 68, "Ed25519 生成应返回 len32 + pub32 + seed32");
  std::printf("PHASE: ed25519.public\n");
  std::fflush(stdout);
  expect(sdk.ed25519PublicFromPrivate(view(priv)) == pub, "Ed25519 seed 应导出权威 public key");
  std::printf("PHASE: ed25519.sign\n");
  std::fflush(stdout);
  expect(sdk.ed25519Sign(view(concat(packField(priv), message))) == sig, "Ed25519 Pure 签名应匹配权威向量");
  std::printf("PHASE: ed25519.verify-ok\n");
  std::fflush(stdout);
  expect(sdk.ed25519Verify(view(concat(concat(packField(pub), packField(sig)), message))) == bytes({0x01}), "Ed25519 验签应通过");
  std::printf("PHASE: ed25519.verify-bad\n");
  std::fflush(stdout);
  expect(sdk.ed25519Verify(view(concat(concat(packField(pub), packField(sig)), bytes({'x'})))) == bytes({0x00}), "Ed25519 篡改消息应验签失败");
  std::printf("PHASE: ed25519.bad-key\n");
  std::fflush(stdout);
  expectThrows([&] { return sdk.ed25519PublicFromPrivate(view(repeat('e', 31))); }, "Ed25519 非法私钥长度应报错");
}

void runX25519(AsymCore& sdk) {
  const auto priv = fromHex("4852834d9d6b77dadeabaaf2e11dca66d19fe74993a7bec36c6e16a0983feaba");
  const auto peer = fromHex("9c647d9ae589b9f58fdc3ca4947efbc915c4b2e08e744a0edf469dac59c8f85a");
  const auto shared = fromHex("87b7f212b627f7a54ca5e0bcdaddd5389d9de6156cdbcf8ebe14ffbcfb436551");

  expect(sdk.x25519GenerateKeyPair(view(bytes({}))).size() == 68, "X25519 生成应返回 len32 + pub32 + priv32");
  expect(sdk.x25519DeriveSharedSecret(view(concat(packField(priv), packField(peer)))) == shared, "X25519 shared secret 应匹配权威向量");
  expectThrows([&] { return sdk.x25519DeriveSharedSecret(view(concat(packField(priv), packField(repeat(0, 32))))); }, "X25519 低阶点应报错");
}

void runRsaEc(AsymCore& sdk) {
  const auto message = bytes({'o', 'f', 's', 'l'});
  expectThrows([&] { return sdk.rsaGenerateKeyPair(view(packU32Be(1024))); }, "RSA unsupported bits 应报错");

  expectThrows([&] { return sdk.ecGenerateKeyPair(view(packU32Be(99))); }, "EC unsupported curve 应报错");

  // FIX-07: RSA PKCS#1 v1.5 Bleichenbacher 防预言机定长伪随机回退回归测试
  const auto kp = sdk.rsaGenerateKeyPair(view(packU32Be(2048)));
  const std::uint32_t pubLen = (static_cast<std::uint32_t>(kp[0]) << 24U)
      | (static_cast<std::uint32_t>(kp[1]) << 16U)
      | (static_cast<std::uint32_t>(kp[2]) << 8U)
      | static_cast<std::uint32_t>(kp[3]);
  const std::vector<std::uint8_t> pub(kp.begin() + 4, kp.begin() + 4 + pubLen);
  const std::vector<std::uint8_t> priv(kp.begin() + 4 + pubLen, kp.end());
  const auto pt32 = repeat('s', 32);
  auto ct = sdk.rsaPkcs1v15Encrypt(view(concat(packField(pub), pt32)));
  expect(sdk.rsaPkcs1v15Decrypt(view(concat(packField(priv), ct)), 32U) == pt32,
         "RSA PKCS1v15 expectedPlaintextBytes=32 正常解密应一致");
  ct.back() ^= 0x5AU;
  const auto fakePt = sdk.rsaPkcs1v15Decrypt(view(concat(packField(priv), ct)), 32U);
  expect(fakePt.size() == 32U && fakePt != pt32,
         "RSA PKCS1v15 篡改密文+expectedPlaintextBytes=32 必须定长伪随机返回且不区分填充错误");
  expectThrows([&] { return sdk.rsaPkcs1v15Decrypt(view(concat(packField(priv), ct)), 0U); },
               "RSA PKCS1v15 expectedPlaintextBytes=0 应拒绝");
  expectThrows([&] { return sdk.rsaPkcs1v15Decrypt(view(concat(packField(priv), ct)), 1024U); },
               "RSA PKCS1v15 expectedPlaintextBytes 超模上限应拒绝");
}

void runRandom() {
  std::vector<std::uint8_t> rnd(32U);
  std::uint64_t outLen = 0;
  expect(ofsl::crypto_primitives::randomBytes(32U, rnd.data(), rnd.size(), &outLen) == OFSN_OK && outLen == 32U,
         "randomBytes 应返回请求长度");
  expect(ofsl::crypto_primitives::randomBytes(0U, nullptr, 0U, &outLen) == OFSN_ERR_INVALID_ARG,
         "randomBytes n=0 应拒绝");
}

void runConstantTime(PrimCore& sdk) {
  const auto a = bytes({'s', 'e', 'c', 'r', 'e', 't'});
  const auto b = bytes({'s', 'e', 'c', 'r', 'e', 't'});
  const auto c = bytes({'s', 'e', 'c', 'r', 'e', 'x'});
  expect(sdk.constantTimeEqual(view(concat(packField(a), b))) == bytes({0x01}), "constantTimeEqual 相等应返回 0x01");
  expect(sdk.constantTimeEqual(view(concat(packField(a), c))) == bytes({0x00}), "constantTimeEqual 不等应返回 0x00");
  expect(sdk.constantTimeEqual(view(concat(packField(a), bytes({'s', 'e', 'c'})))) == bytes({0x00}), "constantTimeEqual 长度不同应返回 0x00");
  expectThrows([&] { return sdk.constantTimeEqual(view(repeat('e', 2))); }, "constantTimeEqual 长度前缀越界应报错");
}

} // namespace

int main() {
  try {
    PrimCore prim;
    SymCore sym;
    AsymCore asym;
    runPhase("generic", [&] { runGenericEncrypt(sym); });
    runPhase("gcm", [&] { runGcm(sym); });
    runPhase("cbc", [&] { runCbc(sym); });
    runPhase("aes128", [&] { runAes128(sym); });
    runPhase("digests", [&] { runDigests(prim); });
    runPhase("hash-stream", [&] { g_failures += hash_stream_tests::runHashStreamCoreSuite(); });
    runPhase("additional-digests", [&] { runAdditionalDigests(prim); });
    runPhase("hmac", [&] { runHmac(prim); });
    runPhase("macs", [&] { runMacs(prim); });
    runPhase("hkdf", [&] { runHkdf(prim); });
    runPhase("pbkdf2", [&] { runPbkdf2(prim); });
    runPhase("argon2id", [&] { runArgon2id(prim); });
    runPhase("extended-symmetric", [&] { runExtendedSymmetric(sym, prim); });
    runPhase("ed25519", [&] { runEd25519(asym); });
    runPhase("x25519", [&] { runX25519(asym); });
    runPhase("rsa-ec", [&] { runRsaEc(asym); });
    runPhase("random", [&] { runRandom(); });
    runPhase("constant-time", [&] { runConstantTime(prim); });
    runPhase("webcrypto-expansion", [&] { g_failures += webcrypto_expansion_tests::runWebCryptoExpansionSuite(asym); });
  } catch (const std::exception& err) {
    std::printf("FATAL: %s\n", err.what());
    return 2;
  }
  std::printf(g_failures == 0 ? "ALL C++ CORE SUITE CHECKS PASSED\n" : "C++ CORE SUITE FAILED (%d)\n", g_failures);
  return g_failures == 0 ? 0 : 1;
}
