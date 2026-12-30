// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// hardware_keystore 持久化元数据 JSON 编解码、键标识派生、P-256 SPKI 与 ASN.1 DER 签名转换共用辅助头
// （供 Windows 与 Linux 持久化 PAL 共用，零异常接口、无额外依赖）。
#ifndef OFSL_PAL_HARDWARE_KEYSTORE_META_CODEC_HPP
#define OFSL_PAL_HARDWARE_KEYSTORE_META_CODEC_HPP

#include "hardware_keystore_pal.hpp"
#include "../../runtime/ofsn_internal_sha256.hpp"
#include "../../runtime/ofsn_l0_security.hpp"

#include <botan/base64.h>

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

namespace ofsl::pal::hardware_keystore::detail {

inline void copyText(char* const dst, const std::size_t cap, const char* const src) noexcept {
  if (dst == nullptr || cap == 0U) return;
  if (src == nullptr) {
    dst[0] = '\0';
    return;
  }
  const std::size_t len = std::strlen(src);
  const std::size_t n = len < (cap - 1U) ? len : (cap - 1U);
  std::memcpy(dst, src, n);
  dst[n] = '\0';
}

struct PersistedMetaRecord final {
  PalKeyMetadata meta{};
  std::string providerKeyName;
};

// 派生全局统一键标识：storageKeyId = "ofsl-hwks-v1-" + sha256(principalId + "\0" + alias)，
// aliasTag16 = sha256("ofsl-hwks-alias-v1\0" + alias)[0..15]。
inline void deriveStorageAndAliasIds(
    const char* const principalId,
    const std::size_t principalLen,
    const char* const alias,
    const std::size_t aliasLen,
    std::string& outStorageKeyId,
    std::string& outAliasTag16) {
  static constexpr std::uint8_t kZero = 0U;
  ofsl::runtime::InternalSha256 keySha;
  keySha.update(reinterpret_cast<const std::uint8_t*>(principalId), principalLen);
  keySha.update(&kZero, 1U);
  keySha.update(reinterpret_cast<const std::uint8_t*>(alias), aliasLen);
  char keyHex[65]{};
  keySha.finalHex(keyHex);
  outStorageKeyId = std::string("ofsl-hwks-v1-") + keyHex;

  static constexpr char kAliasDomain[] = "ofsl-hwks-alias-v1";
  ofsl::runtime::InternalSha256 aliasSha;
  aliasSha.update(reinterpret_cast<const std::uint8_t*>(kAliasDomain), sizeof(kAliasDomain));
  aliasSha.update(reinterpret_cast<const std::uint8_t*>(alias), aliasLen);
  char aliasHex[65]{};
  aliasSha.finalHex(aliasHex);
  outAliasTag16.assign(aliasHex, 16U);
}

// 将 64 字节未压缩 P-256 坐标 (X||Y) 编码为标准 91 字节 SPKI DER 并输出 Base64。
inline bool encodeEccP256XyToSpkiBase64(const std::uint8_t xy[64], std::string& outB64) {
  static constexpr std::uint8_t kP256SpkiPrefix[26] = {
      0x30U, 0x59U, 0x30U, 0x13U, 0x06U, 0x07U, 0x2AU, 0x86U, 0x48U, 0xCEU, 0x3DU, 0x02U, 0x01U,
      0x06U, 0x08U, 0x2AU, 0x86U, 0x48U, 0xCEU, 0x3DU, 0x03U, 0x01U, 0x07U, 0x03U, 0x42U, 0x00U,
  };
  std::uint8_t spki[91]{};
  std::memcpy(spki, kP256SpkiPrefix, 26U);
  spki[26] = 0x04U;
  std::memcpy(spki + 27U, xy, 64U);
  outB64 = Botan::base64_encode(spki, sizeof(spki));
  return !outB64.empty();
}

// 将 64 字节 IEEE P1363 (R||S) 转为规范 ASN.1 DER ECDSA 签名（<= 72 字节）。
inline bool encodeP1363ToAsn1Der(
    const std::uint8_t p1363[64],
    std::uint8_t* const outDer,
    const std::size_t outCap,
    std::size_t* const outLen) noexcept {
  if (p1363 == nullptr || outDer == nullptr || outLen == nullptr || outCap < 72U) return false;
  auto encInt = [](const std::uint8_t in[32], std::uint8_t dst[35], std::size_t& dstLen) noexcept {
    std::size_t start = 0U;
    while (start < 31U && in[start] == 0x00U) ++start;
    const std::size_t rawLen = 32U - start;
    const bool needPad = (in[start] & 0x80U) != 0U;
    dst[0] = 0x02U;
    dst[1] = static_cast<std::uint8_t>(rawLen + (needPad ? 1U : 0U));
    std::size_t pos = 2U;
    if (needPad) dst[pos++] = 0x00U;
    std::memcpy(dst + pos, in + start, rawLen);
    dstLen = pos + rawLen;
  };
  std::uint8_t rDer[35]{};
  std::uint8_t sDer[35]{};
  std::size_t rLen = 0U;
  std::size_t sLen = 0U;
  encInt(p1363, rDer, rLen);
  encInt(p1363 + 32U, sDer, sLen);
  if (2U + rLen + sLen > outCap) return false;
  outDer[0] = 0x30U;
  outDer[1] = static_cast<std::uint8_t>(rLen + sLen);
  std::memcpy(outDer + 2U, rDer, rLen);
  std::memcpy(outDer + 2U + rLen, sDer, sLen);
  *outLen = 2U + rLen + sLen;
  return true;
}

inline void appendJsonEscaped(std::string& out, const char* const s) {
  out.push_back('"');
  static constexpr char kHex[] = "0123456789abcdef";
  for (std::size_t i = 0U; s != nullptr && s[i] != '\0'; ++i) {
    const unsigned char c = static_cast<unsigned char>(s[i]);
    if (c == '"') out += "\\\"";
    else if (c == '\\') out += "\\\\";
    else if (c == '\n') out += "\\n";
    else if (c == '\r') out += "\\r";
    else if (c == '\t') out += "\\t";
    else if (c < 0x20U) {
      char u[6] = {'\\', 'u', '0', '0', kHex[(c >> 4U) & 0x0FU], kHex[c & 0x0FU]};
      out.append(u, 6U);
    } else {
      out.push_back(static_cast<char>(c));
    }
  }
  out.push_back('"');
}

inline std::string serializePersistedMeta(const PersistedMetaRecord& rec) {
  std::string j;
  j.reserve(1024U);
  j += "{\"algorithm\":" + std::to_string(rec.meta.algorithm) + ",\"alias\":";
  appendJsonEscaped(j, rec.meta.alias);
  j += ",\"createdAtUnixSec\":\"" + std::to_string(rec.meta.createdAtUnixSec) + "\",\"hardwareBacked\":";
  j += rec.meta.hardwareBacked ? "true" : "false";
  j += ",\"principalId\":";
  appendJsonEscaped(j, rec.meta.principalId);
  j += ",\"protectionLevel\":" + std::to_string(rec.meta.protectionLevel)
      + ",\"providerKeyName\":";
  appendJsonEscaped(j, rec.providerKeyName.c_str());
  j += ",\"providerKind\":" + std::to_string(rec.meta.providerKind)
      + ",\"publicKeySpkiBase64\":";
  appendJsonEscaped(j, rec.meta.publicKeySpkiBase64);
  j += ",\"requireBiometric\":";
  j += rec.meta.requireBiometric ? "true" : "false";
  j += ",\"signCounter\":\"" + std::to_string(rec.meta.signCounter) + "\",\"storageKeyId\":";
  appendJsonEscaped(j, rec.meta.storageKeyId);
  j += ",\"version\":1}";
  return j;
}

inline bool extractJsonStringField(const std::string& json, const char* const key, std::string& out) {
  out.clear();
  const std::string needle = std::string("\"") + key + "\":\"";
  const std::size_t pos = json.find(needle);
  if (pos == std::string::npos) return false;
  std::size_t i = pos + needle.size();
  while (i < json.size()) {
    const char c = json[i++];
    if (c == '"') return true;
    if (c == '\\') {
      if (i >= json.size()) return false;
      const char e = json[i++];
      switch (e) {
        case '"': out.push_back('"'); break;
        case '\\': out.push_back('\\'); break;
        case '/': out.push_back('/'); break;
        case 'n': out.push_back('\n'); break;
        case 'r': out.push_back('\r'); break;
        case 't': out.push_back('\t'); break;
        default: return false;
      }
    } else {
      out.push_back(c);
    }
  }
  return false;
}

inline bool extractJsonBoolField(const std::string& json, const char* const key, bool& out) {
  const std::string needle = std::string("\"") + key + "\":";
  const std::size_t pos = json.find(needle);
  if (pos == std::string::npos) return false;
  const std::size_t v = pos + needle.size();
  if (json.compare(v, 4U, "true") == 0) { out = true; return true; }
  if (json.compare(v, 5U, "false") == 0) { out = false; return true; }
  return false;
}

inline bool extractJsonInt32Field(const std::string& json, const char* const key, std::int32_t& out) {
  const std::string needle = std::string("\"") + key + "\":";
  const std::size_t pos = json.find(needle);
  if (pos == std::string::npos) return false;
  const std::size_t v = pos + needle.size();
  std::size_t end = v;
  if (end < json.size() && json[end] == '-') ++end;
  while (end < json.size() && json[end] >= '0' && json[end] <= '9') ++end;
  const auto r = std::from_chars(json.data() + v, json.data() + end, out, 10);
  return r.ec == std::errc{} && r.ptr == json.data() + end;
}

inline bool parsePersistedMeta(const std::vector<std::uint8_t>& raw, PersistedMetaRecord& out) {
  out = PersistedMetaRecord{};
  const std::string json(reinterpret_cast<const char*>(raw.data()), raw.size());
  std::string alias, pid, spki, keyId, createdStr, counterStr;
  if (!extractJsonStringField(json, "alias", alias)
      || !extractJsonStringField(json, "principalId", pid)
      || !extractJsonStringField(json, "publicKeySpkiBase64", spki)
      || !extractJsonStringField(json, "storageKeyId", keyId)
      || !extractJsonStringField(json, "providerKeyName", out.providerKeyName)
      || !extractJsonStringField(json, "createdAtUnixSec", createdStr)
      || !extractJsonStringField(json, "signCounter", counterStr)
      || !extractJsonInt32Field(json, "algorithm", out.meta.algorithm)
      || !extractJsonInt32Field(json, "protectionLevel", out.meta.protectionLevel)
      || !extractJsonInt32Field(json, "providerKind", out.meta.providerKind)
      || !extractJsonBoolField(json, "requireBiometric", out.meta.requireBiometric)
      || !extractJsonBoolField(json, "hardwareBacked", out.meta.hardwareBacked)) {
    return false;
  }
  const auto r1 = std::from_chars(
      createdStr.data(), createdStr.data() + createdStr.size(), out.meta.createdAtUnixSec, 10);
  const auto r2 = std::from_chars(
      counterStr.data(), counterStr.data() + counterStr.size(), out.meta.signCounter, 10);
  if (r1.ec != std::errc{} || r2.ec != std::errc{}) return false;
  copyText(out.meta.alias, sizeof(out.meta.alias), alias.c_str());
  copyText(out.meta.principalId, sizeof(out.meta.principalId), pid.c_str());
  copyText(out.meta.publicKeySpkiBase64, sizeof(out.meta.publicKeySpkiBase64), spki.c_str());
  copyText(out.meta.storageKeyId, sizeof(out.meta.storageKeyId), keyId.c_str());
  return true;
}

}  // namespace ofsl::pal::hardware_keystore::detail

#endif  // OFSL_PAL_HARDWARE_KEYSTORE_META_CODEC_HPP
