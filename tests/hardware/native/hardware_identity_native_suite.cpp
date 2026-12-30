// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave2-hardware-pkg-and-seal
// v2.21 hardware 与 device_identity 跨平台 Native 实机验收套件：
// 覆盖 5 个新 hardware C API、跨 binaryUnit device_identity、Layer 0/1 原语协议与 >=1200 并发/TPM 限流压测。

#include "ofsn_device_identity.h"
#include "ofsn_hardware.h"
#include "ofsn_runtime.h"
#include "cpp/pal/hardware/hardware_extended_pal.hpp"
#include "cpp/pal/hardware/hardware_identity_l0.hpp"
#include "cpp/pal/hardware/hardware_smbios_edid_tpm.hpp"

#include <atomic>
#include <cctype>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <new>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace {

namespace l0 = ofsl::hardware::l0;
namespace proto = ofsl::hardware::proto;

void check(bool cond, const char* label) {
  if (!cond) { std::fprintf(stderr, "[FAIL] 断言失败：%s\n", label); std::exit(1); }
}

void expectStatus(ofsn_status_t actual, ofsn_status_t expected, const char* label) {
  if (actual != expected) {
    std::fprintf(stderr, "[FAIL] 状态码不匹配：%s（预期 %d，实际 %d）\n", label, static_cast<int>(expected), static_cast<int>(actual));
    std::exit(1);
  }
}

const std::uint8_t* u8p(std::string_view s) { return reinterpret_cast<const std::uint8_t*>(s.data()); }
bool has(std::string_view s, std::string_view sub) { return s.find(sub) != std::string_view::npos; }

ofsn_context_t* createLegacyContext(std::string_view scopesJson) {
  ofsn_context_t* ctx = nullptr;
  expectStatus(ofsn_context_create_from_json(u8p(scopesJson), scopesJson.size(), &ctx), OFSN_OK, "创建上下文");
  check(ctx != nullptr, "上下文非空");
  return ctx;
}

template <typename Fn>
std::pair<ofsn_status_t, std::string> invokeJsonApi(Fn&& fn) {
  std::vector<std::uint8_t> buf(131072u, 0u);
  std::uint64_t outLen = 0u;
  ofsn_status_t st = fn(buf.data(), static_cast<std::uint64_t>(buf.size()), &outLen);
  if (st == OFSN_ERR_BUFFER_TOO_SMALL && outLen > 0u && outLen <= 4u * 1024u * 1024u) {
    buf.resize(static_cast<std::size_t>(outLen));
    outLen = 0u;
    st = fn(buf.data(), static_cast<std::uint64_t>(buf.size()), &outLen);
  }
  if (st != OFSN_OK) return {st, {}};
  return {st, std::string(reinterpret_cast<const char*>(buf.data()), static_cast<std::size_t>(outLen))};
}

std::string toLowerAscii(std::string_view s) {
  std::string out(s.size(), '\0');
  for (std::size_t i = 0u; i < s.size(); ++i) out[i] = static_cast<char>(std::tolower(static_cast<unsigned char>(s[i])));
  return out;
}
bool containsCI(std::string_view h, std::string_view n) { return !n.empty() && toLowerAscii(h).find(toLowerAscii(n)) != std::string::npos; }
bool isLowerHex64(std::string_view v) {
  if (v.size() != 64u) return false;
  for (const char c : v) if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  return true;
}

// 扫描 JSON 对象键名，严禁出现序列号/MAC/UUID 敏感键（排除合法键 machine）。
bool jsonContainsForbiddenKey(std::string_view json) {
  for (std::size_t i = 0u; i < json.size(); ) {
    if (json[i] != '"') { ++i; continue; }
    std::string key;
    for (++i; i < json.size() && json[i] != '"'; ) {
      if (json[i] == '\\' && i + 1u < json.size()) { key.push_back(json[i + 1u]); i += 2u; }
      else key.push_back(json[i++]);
    }
    if (i < json.size()) ++i;
    std::size_t j = i;
    while (j < json.size() && (json[j] == ' ' || json[j] == '\t' || json[j] == '\r' || json[j] == '\n')) ++j;
    if (j < json.size() && json[j] == ':') {
      const std::string l = toLowerAscii(key);
      if (has(l, "serial") || has(l, "uuid") || l == "mac" || has(l, "macaddr")
          || has(l, "permanentmac") || has(l, "networkmac") || has(l, "hwaddr")) {
        std::fprintf(stderr, "[FAIL] 禁止键：%s\n", key.c_str());
        return true;
      }
    }
  }
  return false;
}

std::string extractJsonObject(std::string_view json, std::string_view keyPrefix) {
  const std::size_t pos = json.find(keyPrefix);
  check(pos != std::string_view::npos, "含目标键");
  std::size_t idx = pos + keyPrefix.size();
  while (idx < json.size() && json[idx] == ' ') ++idx;
  check(idx < json.size() && json[idx] == '{', "值为对象");
  const std::size_t start = idx;
  int depth = 0; bool inStr = false;
  for (; idx < json.size(); ++idx) {
    const char c = json[idx];
    if (inStr) { if (c == '\\' && idx + 1u < json.size()) { ++idx; continue; } if (c == '"') inStr = false; }
    else if (c == '"') inStr = true;
    else if (c == '{') ++depth;
    else if (c == '}' && --depth == 0) return std::string(json.substr(start, idx - start + 1u));
  }
  check(false, "对象未闭合");
  return {};
}

std::string extractJsonStr(std::string_view json, std::string_view key) {
  const std::string needle = "\"" + std::string(key) + "\":\"";
  const std::size_t pos = json.find(needle);
  if (pos == std::string_view::npos) return {};
  std::string out;
  for (std::size_t i = pos + needle.size(); i < json.size() && json[i] != '"'; ) {
    if (json[i] == '\\' && i + 1u < json.size()) { out.push_back(json[i + 1u]); i += 2u; }
    else out.push_back(json[i++]);
  }
  return out;
}

std::map<int, std::string> extractComponentDigests(std::string_view snapJson) {
  std::map<int, std::string> res;
  const std::size_t arrPos = snapJson.find("\"componentDigests\":[");
  check(arrPos != std::string_view::npos, "含componentDigests");
  for (std::size_t cur = arrPos + 20u; cur < snapJson.size() && snapJson[cur] != ']'; ) {
    const std::size_t s = snapJson.find('{', cur), endArr = snapJson.find(']', cur);
    if (s == std::string_view::npos || (endArr != std::string_view::npos && s > endArr)) break;
    const std::size_t e = snapJson.find('}', s);
    check(e != std::string_view::npos, "comp闭合");
    const std::string_view elem = snapJson.substr(s, e - s + 1u);
    const std::string hex = extractJsonStr(elem, "digestHex");
    check(isLowerHex64(hex), "hex64");
    const std::size_t kp = elem.find("\"kind\":");
    check(kp != std::string_view::npos, "含kind");
    const int kind = std::atoi(std::string(elem.substr(kp + 7u, 8u)).c_str());
    check(kind >= 1 && kind <= 10 && res.find(kind) == res.end(), "kind唯一");
    res.emplace(kind, hex);
    cur = e + 1u;
  }
  return res;
}

void extractIdentifiers(std::string_view json, std::vector<std::string>* keys, std::vector<std::string>* vals) {
  const std::size_t ip = json.find("\"items\":["), mp = json.find("],\"meta\":", ip);
  check(ip != std::string_view::npos && mp != std::string_view::npos, "IdList结构");
  const std::string_view slice = json.substr(ip + 9u, mp - (ip + 9u));
  for (std::size_t cur = 0u; cur < slice.size(); ) {
    const std::size_t s = slice.find('{', cur);
    if (s == std::string_view::npos) break;
    const std::size_t e = slice.find('}', s);
    check(e != std::string_view::npos, "IdInfo闭合");
    const std::string_view item = slice.substr(s, e - s + 1u);
    for (const char* k : {"\"kind\":", "\"observationKey\":", "\"resetConditions\":", "\"scope\":",
                          "\"source\":", "\"stability\":", "\"subjectCategory\":", "\"value\":"}) {
      check(has(item, k), "IdInfo字段");
    }
    keys->push_back(extractJsonStr(item, "observationKey"));
    const std::string v = extractJsonStr(item, "value");
    if (v.size() >= 6u) vals->push_back(v);
    cur = e + 1u;
  }
}

std::string mkComp(int kind, const std::string& hex, std::uint32_t w, bool uniq, bool deg, const char* tag) {
  return std::string("{\"degraded\":") + (deg ? "true" : "false") + ",\"digestHex\":\"" + hex
      + "\",\"kind\":" + std::to_string(kind) + ",\"sourceTag\":\"" + tag
      + "\",\"uniqueSignal\":" + (uniq ? "true" : "false") + ",\"weight\":" + std::to_string(w) + "}";
}

std::string mkSnap(int conf, bool low, std::uint32_t uniq, std::uint32_t tw, bool tpm, bool lim, const std::string& cs, const char* ver = "ofsl.fp.v1") {
  return std::string("{\"blacklistVersion\":\"2026.12.v1\",\"componentDigests\":[") + cs
      + "],\"confidence\":" + std::to_string(conf) + ",\"insufficientEntropy\":" + (low ? "true" : "false")
      + ",\"schemaVersion\":\"" + ver + "\",\"totalWeight\":" + std::to_string(tw)
      + ",\"tpmAvailable\":" + (tpm ? "true" : "false") + ",\"tpmRateLimited\":" + (lim ? "true" : "false")
      + ",\"uniqueSignalCount\":" + std::to_string(uniq) + "}";
}

// 1. Layer 0/1 原语与协议边界单测。
void testLayer0PrimitivesAndProtocols() {
  check(std::strcmp(l0::kBlacklistVersion, "2026.12.v1") == 0, "黑名单版本 2026.12.v1");
  for (const char* p : {"To Be Filled By O.E.M.", "Default string", "00000000-0000-0000-0000-000000000000",
                        "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF", "System Serial Number", "None", "N/A", "123456789", "   ", ""}) {
    check(l0::isOemPlaceholder(p, std::strlen(p)), "OEM 占位黑名单过滤");
  }
  check(!l0::isOemPlaceholder("PF3X9K2M-8812", 13u), "真实序列号放行");
  check(l0::computeShannonEntropy("aaaa", 4u) < 0.01 && !l0::hasSufficientSignalEntropy("aabbcc", 6u)
            && !l0::hasSufficientSignalEntropy("aaaaaa1234", 10u)
            && l0::hasSufficientSignalEntropy("SN-98A4F2C7E1B0", 15u), "香农熵与连续重复过滤");

  const std::uint8_t rndMac[6] = {0x02u, 0xAAu, 0xBBu, 0xCCu, 0xDDu, 0xEEu};
  const std::uint8_t physMac[6] = {0x00u, 0x1Au, 0x2Bu, 0x3Cu, 0x4Du, 0x5Eu};
  check(l0::isRandomOrDockMac(rndMac, "Intel Wi-Fi 6E", 14u)
            && l0::isRandomOrDockMac(physMac, "USB Type-C Gigabit Dock", 23u)
            && !l0::isRandomOrDockMac(physMac, "Intel(R) Ethernet Controller I225-V", 35u), "随机/扩展坞 MAC 过滤");

  std::uint8_t salt[32]{};
  for (std::size_t i = 0u; i < 32u; ++i) salt[i] = static_cast<std::uint8_t>(0x30u + i * 3u);
  // 高连续重复盐（20B 相同 + 12B 不同，占比 62.5% >= 60%）必须被拒绝。
  std::uint8_t repSalt[32]{};
  std::memset(repSalt, 0x5Au, 20u);
  for (std::size_t i = 0u; i < 12u; ++i) repSalt[20u + i] = static_cast<std::uint8_t>(0x10u + i);
  check(!l0::isValidScopeSalt(repSalt, 32u), "60%+连续重复盐拒绝");

  const l0::RawSignalInput macIn[2] = {
      {l0::ComponentKind::PERMANENT_MAC, "02:aa:bb:cc:dd:ee", 17u, "wifi_rnd", false, true},
      {l0::ComponentKind::PERMANENT_MAC, "00:1a:2b:3c:4d:5e", 17u, "usb_dock", false, true},
  };
  l0::FingerprintBuildOutput macOut{};
  expectStatus(l0::buildSanitizedFingerprint(salt, 32u, macIn, 2u, &macOut), OFSN_OK, "随机MAC构建");
  check(macOut.componentCount == 0u && macOut.totalWeight == 0u, "随机MAC降权0忽略");

  // 20 个虚拟/随机 MAC 不得挤满 entries[16]，后续物理 MAC 必须正常入槽并进入指纹。
  ofsl::hardware::pal::RawFingerprintCollection palCol{};
  for (int i = 0; i < 20; ++i) {
    check(!palCol.addSignal(static_cast<std::int32_t>(l0::ComponentKind::PERMANENT_MAC), "02:aa:bb:cc:dd:ee", 17u, "virt", false, true), "虚拟MAC不占槽");
  }
  check(palCol.entryCount == 0u && palCol.addSignal(static_cast<std::int32_t>(l0::ComponentKind::PERMANENT_MAC), "00:1a:2b:3c:4d:5e", 17u, "phys", false, false) && palCol.entryCount == 1u, "物理MAC正常入槽");
  l0::RawSignalInput physIn[1] = {{static_cast<l0::ComponentKind>(palCol.entries[0].kind), palCol.entries[0].value, palCol.entries[0].valueLen, palCol.entries[0].sourceTag, false, false}};
  l0::FingerprintBuildOutput physOut{};
  expectStatus(l0::buildSanitizedFingerprint(salt, 32u, physIn, 1u, &physOut), OFSN_OK, "物理MAC指纹");
  check(physOut.componentCount == 1u && physOut.totalWeight == 10u && physOut.confidence == 2, "物理MAC正常生效");

  // 置信度阈值回归：U=2,W=25 -> MEDIUM(2)；U=2,W=40 -> HIGH(3)。
  const l0::RawSignalInput w25In[2] = {
      {l0::ComponentKind::DISK_SERIAL, "DISK-SN-9A8B7C6D", 16u, "dsk", false, false},
      {l0::ComponentKind::PERMANENT_MAC, "00:1a:2b:3c:4d:5e", 17u, "mac", false, false},
  };
  l0::FingerprintBuildOutput w25Out{};
  expectStatus(l0::buildSanitizedFingerprint(salt, 32u, w25In, 2u, &w25Out), OFSN_OK, "W=25构建");
  check(w25Out.uniqueSignalCount == 2u && w25Out.totalWeight == 25u && w25Out.confidence == 2, "L0 U=2,W=25->MEDIUM");
  const l0::RawSignalInput w40In[2] = {
      {l0::ComponentKind::SYSTEM_SERIAL, "SYS-SN-9A8B7C6D5E", 17u, "sys", false, false},
      {l0::ComponentKind::DISK_SERIAL, "DISK-SN-9A8B7C6D", 16u, "dsk", false, false},
  };
  l0::FingerprintBuildOutput w40Out{};
  expectStatus(l0::buildSanitizedFingerprint(salt, 32u, w40In, 2u, &w40Out), OFSN_OK, "W=40构建");
  check(w40Out.uniqueSignalCount == 2u && w40Out.totalWeight == 40u && w40Out.confidence == 3, "L0 U=2,W=40->HIGH");

  check(proto::isKnownPhysicalOemVendor("LENOVO") && !proto::isKnownVmSmbiosVendor("LENOVO", "82SF")
            && !proto::isKnownPhysicalOemVendor("VMware, Inc.")
            && proto::isKnownVmSmbiosVendor("VMware, Inc.", "VMware Virtual Platform")
            && proto::isKnownVmSmbiosVendor("Microsoft Corporation", "Virtual Machine")
            && !proto::isKnownVmSmbiosVendor("Microsoft Corporation", "Surface Laptop 5"), "OEM/VM 防误封交叉校验");

  // 合成 SMBIOS RawSMBIOSData 解析 + 析构 secure_zero 验证
  std::vector<std::uint8_t> body;
  auto pushBytes = [&](const void* p, std::size_t n) { const auto* b = static_cast<const std::uint8_t*>(p); body.insert(body.end(), b, b + n); };
  const std::uint8_t t0[] = {0u, 9u, 0u, 0u, 1u, 2u, 0u, 0u, 3u};
  const char t0s[] = "LENOVO\0" "JKCN42WW\0" "08/15/2025\0";
  pushBytes(t0, sizeof(t0)); pushBytes(t0s, sizeof(t0s));
  std::uint8_t t1[27]{}; t1[0] = 1u; t1[1] = 27u; t1[4] = 1u; t1[5] = 2u; t1[7] = 3u;
  for (std::size_t i = 0u; i < 16u; ++i) t1[8u + i] = static_cast<std::uint8_t>(0x10u + i);
  const char t1s[] = "LENOVO\0" "82SF\0" "SYS-SER-9A8B7C\0";
  pushBytes(t1, sizeof(t1)); pushBytes(t1s, sizeof(t1s));
  const std::uint8_t t2[8] = {2u, 8u, 2u, 0u, 1u, 2u, 0u, 3u};
  const char t2s[] = "LENOVO\0" "LNVNB161216\0" "BRD-SER-7D6E5F\0";
  const std::uint8_t t127[6] = {127u, 4u, 0x7Fu, 0u, 0u, 0u};
  pushBytes(t2, sizeof(t2)); pushBytes(t2s, sizeof(t2s)); pushBytes(t127, sizeof(t127));

  std::vector<std::uint8_t> raw(8u + body.size(), 0u);
  raw[1] = 3u;
  const std::uint32_t bl = static_cast<std::uint32_t>(body.size());
  raw[4] = static_cast<std::uint8_t>(bl & 0xFFu); raw[5] = static_cast<std::uint8_t>((bl >> 8u) & 0xFFu);
  raw[6] = static_cast<std::uint8_t>((bl >> 16u) & 0xFFu); raw[7] = static_cast<std::uint8_t>((bl >> 24u) & 0xFFu);
  std::memcpy(raw.data() + 8u, body.data(), body.size());

  alignas(proto::SmbiosParsedInfo) std::uint8_t storage[sizeof(proto::SmbiosParsedInfo)]{};
  auto* info = new (storage) proto::SmbiosParsedInfo();
  expectStatus(proto::parseRawSmbiosTable(raw.data(), raw.size(), info), OFSN_OK, "SMBIOS解析");
  check(info->valid && std::strcmp(info->systemManufacturer, "LENOVO") == 0
            && std::strcmp(info->systemSerial, "SYS-SER-9A8B7C") == 0
            && std::strcmp(info->boardSerial, "BRD-SER-7D6E5F") == 0 && std::strlen(info->systemUuid) == 36u, "SMBIOS字段");
  const auto off = [&](const char* f) { return static_cast<std::size_t>(reinterpret_cast<const std::uint8_t*>(f) - storage); };
  const std::size_t oSys = off(info->systemSerial), oUuid = off(info->systemUuid), oBrd = off(info->boardSerial);
  const std::size_t nSys = sizeof(info->systemSerial), nUuid = sizeof(info->systemUuid), nBrd = sizeof(info->boardSerial);
  info->~SmbiosParsedInfo();
  const volatile std::uint8_t* vb = storage;
  for (std::size_t i = 0u; i < nSys; ++i) check(vb[oSys + i] == 0u, "清零sysSer");
  for (std::size_t i = 0u; i < nUuid; ++i) check(vb[oUuid + i] == 0u, "清零uuid");
  for (std::size_t i = 0u; i < nBrd; ++i) check(vb[oBrd + i] == 0u, "清零brdSer");
  const std::uint8_t badSm[2] = {1u, 0u};
  proto::SmbiosParsedInfo badOut{};
  expectStatus(proto::parseRawSmbiosTable(badSm, 2u, &badOut), OFSN_ERR_INVALID_ARG, "截断SMBIOS");

  // EDID 128 字节合法/坏校验和解析
  std::uint8_t edid[128]{};
  const std::uint8_t hdr[8] = {0u, 0xFFu, 0xFFu, 0xFFu, 0xFFu, 0xFFu, 0xFFu, 0u};
  std::memcpy(edid, hdr, 8u);
  edid[8] = 0x30u; edid[9] = 0xAEu; edid[10] = 0xA9u; edid[11] = 0x40u; edid[17] = 34u; edid[21] = 34u; edid[22] = 19u;
  edid[54] = 0x02u; edid[55] = 0x3Au; edid[56] = 0x80u; edid[58] = 0x70u; edid[59] = 0x38u; edid[61] = 0x40u;
  std::uint32_t sum = 0u;
  for (std::size_t i = 0u; i < 127u; ++i) sum += edid[i];
  edid[127] = static_cast<std::uint8_t>((256u - (sum & 0xFFu)) & 0xFFu);
  proto::EdidParsedPanel panel{};
  expectStatus(proto::parseEdidBlock(edid, 128u, &panel), OFSN_OK, "合法EDID");
  check(panel.valid && panel.checksumValid && std::strcmp(panel.manufacturerCode, "LEN") == 0
            && panel.preferredWidthPx == 1920u && panel.preferredHeightPx == 1080u, "EDID字段");
  edid[127] ^= 1u;
  expectStatus(proto::parseEdidBlock(edid, 128u, &panel), OFSN_ERR_INVALID_ARG, "坏EDID");

  // TPM 2.0 命令帧与响应解析
  std::uint8_t cmd[14]{};
  check(proto::buildTpm2ReadPublicCommand(proto::kTpmEkRsaHandle, cmd) == 14u && cmd[0] == 0x80u && cmd[1] == 0x01u
            && cmd[5] == 14u && cmd[8] == 0x01u && cmd[9] == 0x73u && cmd[10] == 0x81u && cmd[11] == 0x01u && cmd[13] == 0x01u, "TPM命令");
  std::uint8_t resp[44]{};
  resp[0] = 0x80u; resp[1] = 0x01u; resp[5] = 44u; resp[11] = 32u;
  for (std::size_t i = 0u; i < 32u; ++i) resp[12u + i] = static_cast<std::uint8_t>(0xA0u + i);
  char ekHex[65]{}; std::uint32_t rc = 99u;
  expectStatus(proto::parseTpm2ReadPublicResponseAndHashEk(resp, 44u, ekHex, &rc), OFSN_OK, "合法TPM");
  check(rc == 0u && isLowerHex64(ekHex), "EK hex64");
  const std::uint8_t errResp[10] = {0x80u, 0x01u, 0u, 0u, 0u, 10u, 0u, 0u, 1u, 0x8Bu};
  expectStatus(proto::parseTpm2ReadPublicResponseAndHashEk(errResp, 10u, ekHex, &rc), OFSN_ERR_NOT_SUPPORTED, "TPM RC");
  check(rc == 0x18Bu, "回传RC");
  resp[10] = 1u; resp[11] = 0u;
  expectStatus(proto::parseTpm2ReadPublicResponseAndHashEk(resp, 44u, ekHex, &rc), OFSN_ERR_INVALID_ARG, "越界pubSize");
}

struct LiveSnapshots final { std::string snapA1, snapA2, snapB; };

// 2. 实机全链路测试与零原值泄漏校验。
LiveSnapshots testLiveHardwareApisAndZeroLeakage() {
  ofsn_context_t* ctx = createLegacyContext(
      "[\"hardware.ram.read\",\"hardware.cpu.read\",\"hardware.power.read\",\"hardware.inventory.read\","
      "\"hardware.inventory.deep.read\",\"hardware.integrity.read\",\"hardware.fingerprint.read\",\"hardware.identifier.raw.read\"]");
  const std::string nullJson = "null";
  const auto* np = reinterpret_cast<const std::uint8_t*>(nullJson.data());
  auto callIdList = [&](std::string_view k, std::string_view opt) {
    return invokeJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
      return ofsn_identifier_list(ctx, u8p(k), k.size(), u8p(opt), opt.size(), b, c, l);
    });
  };
  auto callFp = [&](const std::uint8_t* s, std::uint64_t sl, std::string_view opt) {
    return invokeJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
      return ofsn_hardware_fingerprint_derive(ctx, s, sl, u8p(opt), opt.size(), b, c, l);
    });
  };

  // 2.1 Identifier.list（P024）
  std::string tooMany = "[";
  for (int i = 0; i < 33; ++i) { if (i > 0) tooMany += ","; tooMany += std::to_string((i % 7) + 1); }
  tooMany += "]";
  for (const std::string& bk : {std::string("[]"), std::string("[3,3]"), std::string("[0]"), std::string("[8]"), tooMany}) {
    expectStatus(callIdList(bk, "null").first, OFSN_ERR_INVALID_ARG, "非法kinds");
  }
  expectStatus(callIdList("[3]", "{\"maxItems\":16,\"query\":{\"maxAgeMs\":500}}").first, OFSN_ERR_INVALID_ARG, "maxAgeMs!=0");
  for (const char* m : {"[1]", "[2]", "[1,2]"}) expectStatus(callIdList(m, "null").first, OFSN_ERR_NOT_SUPPORTED, "移动端-5");
  const auto mix = callIdList("[1,3]", "null");
  expectStatus(mix.first, OFSN_OK, "混合Identifier.list");
  check(has(mix.second, "\"coverage\":2") && has(mix.second, "\"field\":\"selector:ANDROID_ID\""), "混合PARTIAL");

  std::vector<std::string> obsKeys, rawSecrets;
  const auto idRes = callIdList("[3,4,5,6,7]", "null");
  expectStatus(idRes.first, OFSN_OK, "桌面标识全量");
  extractIdentifiers(idRes.second, &obsKeys, &rawSecrets);
  check(!obsKeys.empty(), "返回有效标识");
  for (std::size_t i = 0u; i < obsKeys.size(); ++i) check(obsKeys[i] == ("item-" + std::to_string(i + 1u)), "obsKey递增");

  // 2.2 Hardware.inventory
  const auto inv = invokeJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) { return ofsn_hardware_inventory_query(ctx, np, 4u, b, c, l); });
  expectStatus(inv.first, OFSN_OK, "inventory");
  check(has(inv.second, "\"machine\":{") && has(inv.second, "\"ram\":{") && has(inv.second, "\"cpus\":[")
            && has(inv.second, "\"disks\":[") && has(inv.second, "\"networkAdapters\":["), "inventory字段");
  check(!jsonContainsForbiddenKey(inv.second), "inventory无敏感键");
  for (const auto& s : rawSecrets) check(!containsCI(inv.second, s), "inventory零泄漏");

  // 2.3 Hardware.inventoryDeep
  const auto deep = invokeJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) { return ofsn_hardware_inventory_deep_query(ctx, np, 4u, b, c, l); });
  expectStatus(deep.first, OFSN_OK, "inventoryDeep");
  check(has(deep.second, "\"pcieDevices\":[") && has(deep.second, "\"edidPanels\":[") && has(deep.second, "\"sessionHeadless\":"), "deep结构");
  check(!jsonContainsForbiddenKey(deep.second), "deep无敏感键");

  // 2.4 Hardware.integritySignals（物理 OEM 宿主机防误封）
  const auto sig = invokeJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) { return ofsn_hardware_integrity_inspect(ctx, np, 4u, b, c, l); });
  expectStatus(sig.first, OFSN_OK, "integritySignals");
  check(has(sig.second, "\"hypervisorPresent\":") && has(sig.second, "\"virtualMachineDetected\":") && has(sig.second, "\"hostVirtualizationEnabled\":"), "integrity字段");
  const std::string hostMfg = extractJsonStr(extractJsonObject(inv.second, "\"machine\":"), "manufacturer");
  if (!hostMfg.empty() && proto::isKnownPhysicalOemVendor(hostMfg.c_str())) {
    check(has(sig.second, "\"virtualMachineDetected\":false"), "OEM防误封");
    if (has(sig.second, "\"hypervisorPresent\":true")) check(has(sig.second, "\"hostVirtualizationEnabled\":true"), "宿主机虚拟化");
  }

  // 2.5 Hardware.fingerprint（参数拦截、确定性、Salt 域分离与零原值泄漏）
  const std::uint8_t shortS[15] = {1,2,3,4,5,6,7,8,9,10,11,12,13,14,15};
  const std::uint8_t zeroS[32]{};
  std::uint8_t lowS[32]{}; std::memset(lowS, 'A', 32u);
  std::uint8_t repS[32]{}; std::memset(repS, 0x5Au, 20u);
  for (std::size_t i = 0u; i < 12u; ++i) repS[20u + i] = static_cast<std::uint8_t>(0x10u + i);
  expectStatus(callFp(nullptr, 0u, "null").first, OFSN_ERR_INVALID_ARG, "空salt");
  expectStatus(callFp(shortS, 15u, "null").first, OFSN_ERR_INVALID_ARG, "短salt");
  expectStatus(callFp(zeroS, 32u, "null").first, OFSN_ERR_INVALID_ARG, "全零salt");
  expectStatus(callFp(lowS, 32u, "null").first, OFSN_ERR_INVALID_ARG, "低熵盐");
  expectStatus(callFp(repS, 32u, "null").first, OFSN_ERR_INVALID_ARG, "60%+重复盐");

  std::uint8_t saltA[32]{}, saltB[32]{};
  for (std::size_t i = 0u; i < 32u; ++i) {
    saltA[i] = static_cast<std::uint8_t>(0x11u + i * 5u);
    saltB[i] = static_cast<std::uint8_t>(0xA3u ^ (i * 7u));
  }
  expectStatus(callFp(saltA, 32u, "{\"includeDeepSignals\":false,\"includeTpm\":false,\"maxAgeMs\":1}").first, OFSN_ERR_INVALID_ARG, "fp maxAgeMs!=0");

  l0::resetTpmRateLimiterForTesting();
  const std::string fpOpt = "{\"includeDeepSignals\":true,\"includeTpm\":true,\"maxAgeMs\":0}";
  const auto fpA1 = callFp(saltA, 32u, fpOpt), fpA2 = callFp(saltA, 32u, fpOpt), fpB = callFp(saltB, 32u, fpOpt);
  expectStatus(fpA1.first, OFSN_OK, "fpA1"); expectStatus(fpA2.first, OFSN_OK, "fpA2"); expectStatus(fpB.first, OFSN_OK, "fpB");

  const std::string snapA1 = extractJsonObject(fpA1.second, "\"data\":");
  const std::string snapA2 = extractJsonObject(fpA2.second, "\"data\":");
  const std::string snapB = extractJsonObject(fpB.second, "\"data\":");
  const auto digA1 = extractComponentDigests(snapA1), digA2 = extractComponentDigests(snapA2), digB = extractComponentDigests(snapB);
  check(!digA1.empty() && digA1 == digA2, "同Salt摘要一致");
  std::size_t common = 0u;
  for (const auto& [k, hA] : digA1) {
    if (const auto it = digB.find(k); it != digB.end()) { ++common; check(hA != it->second, "异Salt摘要不同"); }
  }
  check(common > 0u, "存在共同信号");
  for (const auto& s : rawSecrets) check(!containsCI(fpA1.second, s) && !containsCI(fpB.second, s), "fp零泄漏");
  expectStatus(ofsn_context_destroy(ctx), OFSN_OK, "销毁ctx");
  return {snapA1, snapA2, snapB};
}

// 3. 跨 binaryUnit 纯计算 device_identity 端到端与边界测试。
void testDeviceIdentityPureCore(const LiveSnapshots& live) {
  auto runEval = [&](const std::string& snap) {
    return invokeJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
      return ofsn_device_identity_inspect(u8p(snap), snap.size(), b, c, l);
    });
  };
  auto runCmp = [&](const std::string& a, const std::string& b, const std::string& pol) {
    return invokeJsonApi([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) {
      return ofsn_device_identity_compare(u8p(a), a.size(), u8p(b), b.size(), u8p(pol), pol.size(), out, cap, len);
    });
  };

  expectStatus(runEval(live.snapA1).first, OFSN_OK, "eval真实快照");
  const auto cmpSame = runCmp(live.snapA1, live.snapA2, "null");
  expectStatus(cmpSame.first, OFSN_OK, "cmp同盐");
  if (has(live.snapA1, "\"insufficientEntropy\":false")) {
    check(has(cmpSame.second, "\"matched\":true") && has(cmpSame.second, "\"matchScorePermille\":1000"), "同盐1000‰");
  }
  const auto cmpDiff = runCmp(live.snapA1, live.snapB, "null");
  expectStatus(cmpDiff.first, OFSN_OK, "cmp异盐");
  check(has(cmpDiff.second, "\"matched\":false") && has(cmpDiff.second, "\"matchScorePermille\":0"), "异盐0‰");

  const std::string h1(64u, '1'), h2(64u, '2'), h3(64u, '3'), h4(64u, '4'), h4Alt(64u, 'a'), h1Alt(64u, 'b');
  const std::string tampered = mkSnap(1, true, 0u, 99999u, false, false,
      mkComp(2, h2, 9999u, false, false, "sys") + "," + mkComp(3, h3, 9999u, false, false, "brd"));
  const auto evTamp = runEval(tampered);
  check(evTamp.first == OFSN_OK && has(evTamp.second, "\"totalWeight\":45") && has(evTamp.second, "\"uniqueSignalCount\":2")
            && has(evTamp.second, "\"confidence\":3") && has(evTamp.second, "\"valid\":true"), "权重防篡改");

  const std::string lowSnap = mkSnap(3, false, 9u, 999u, false, false,
      mkComp(7, h1, 500u, true, false, "os") + "," + mkComp(8, h2, 500u, true, false, "cpu"));
  const auto evLow = runEval(lowSnap);
  check(evLow.first == OFSN_OK && has(evLow.second, "\"insufficientEntropy\":true") && has(evLow.second, "\"confidence\":1")
            && has(evLow.second, "\"valid\":false"), "Unique=0门槛");
  const auto cmpLow = runCmp(lowSnap, lowSnap, "null");
  check(cmpLow.first == OFSN_OK && has(cmpLow.second, "\"matched\":false") && has(cmpLow.second, "\"insufficient_entropy\""), "低熵拒匹配");

  const std::string stored = mkSnap(3, false, 4u, 95u, true, false,
      mkComp(1, h1, 35u, true, false, "tpm") + "," + mkComp(2, h2, 25u, true, false, "sys") + ","
          + mkComp(3, h3, 20u, true, false, "brd") + "," + mkComp(4, h4, 15u, true, false, "dsk"));
  const std::string dskChg = mkSnap(3, false, 4u, 95u, true, false,
      mkComp(1, h1, 35u, true, false, "tpm") + "," + mkComp(2, h2, 25u, true, false, "sys") + ","
          + mkComp(3, h3, 20u, true, false, "brd") + "," + mkComp(4, h4Alt, 15u, true, false, "dsk"));
  const std::string tpmChg = mkSnap(3, false, 4u, 95u, true, false,
      mkComp(1, h1Alt, 35u, true, false, "tpm") + "," + mkComp(2, h2, 25u, true, false, "sys") + ","
          + mkComp(3, h3, 20u, true, false, "brd") + "," + mkComp(4, h4, 15u, true, false, "dsk"));
  const std::string noTpm = mkSnap(3, false, 3u, 60u, false, true,
      mkComp(2, h2, 25u, true, false, "sys") + "," + mkComp(3, h3, 20u, true, false, "brd") + ","
          + mkComp(4, h4, 15u, true, false, "dsk"));

  // U=2,W=25 (DISK+MAC) -> MEDIUM(2)；U=2,W=40 (SYS+DISK) -> HIGH(3)；双 evil.v999 -> matched=false。
  const auto evW25 = runEval(mkSnap(3, false, 2u, 25u, false, false, mkComp(4, h4, 15u, true, false, "d") + "," + mkComp(5, h1, 10u, true, false, "m")));
  check(evW25.first == OFSN_OK && has(evW25.second, "\"totalWeight\":25") && has(evW25.second, "\"confidence\":2"), "DI U=2,W=25->MEDIUM");
  const auto evW40 = runEval(mkSnap(2, false, 2u, 40u, false, false, mkComp(2, h2, 25u, true, false, "s") + "," + mkComp(4, h4, 15u, true, false, "d")));
  check(evW40.first == OFSN_OK && has(evW40.second, "\"totalWeight\":40") && has(evW40.second, "\"confidence\":3"), "DI U=2,W=40->HIGH");
  const std::string evilSnap = mkSnap(3, false, 2u, 45u, false, false, mkComp(2, h2, 25u, true, false, "s") + "," + mkComp(3, h3, 20u, true, false, "b"), "evil.v999");
  const auto cmpEvil = runCmp(evilSnap, evilSnap, "null");
  check(cmpEvil.first == OFSN_OK && has(cmpEvil.second, "\"matched\":false") && has(cmpEvil.second, "\"unsupported_schema_version\""), "双非法schema拒匹配");

  auto mkPol = [](int score, const char* maxChg, bool reqTpm) {
    return std::string("{\"allowDegradedFallback\":false,\"maxChangedComponents\":") + maxChg
        + ",\"minMatchScorePermille\":" + std::to_string(score)
        + ",\"minMatchedUniqueSignals\":1,\"requireTpmMatchIfPresent\":" + (reqTpm ? "true}" : "false}");
  };
  const auto rDsk = runCmp(stored, dskChg, "null");
  check(rDsk.first == OFSN_OK && has(rDsk.second, "\"matched\":true") && has(rDsk.second, "\"matchScorePermille\":842")
            && has(rDsk.second, "\"changedKinds\":[4]") && has(rDsk.second, "\"tpmMatched\":true"), "单硬盘842‰");
  check(has(runCmp(stored, dskChg, mkPol(842, "1", true)).second, "\"matched\":true"), "842‰匹配");
  check(has(runCmp(stored, dskChg, mkPol(843, "1", true)).second, "\"score_below_threshold\""), "843‰拒绝");
  check(has(runCmp(stored, dskChg, mkPol(700, "0", true)).second, "\"too_many_changed_components\""), "maxChg=0拒绝");
  check(has(runCmp(stored, tpmChg, "null").second, "\"tpm_mismatch\""), "TPM不匹配");
  check(has(runCmp(stored, tpmChg, mkPol(600, "null", false)).second, "\"matched\":true"), "放宽TPM");
  const auto rMissTpm = runCmp(stored, noTpm, "null");
  check(has(rMissTpm.second, "\"matched\":true") && has(rMissTpm.second, "\"tpmMatched\":null") && has(rMissTpm.second, "\"missingInCurrentKinds\":[1]"), "缺失TPM降级");

  for (const std::string& bad : {
      "{\"extra\":1," + stored.substr(1u),
      mkSnap(3, false, 1u, 25u, false, false, mkComp(2, std::string(64u, 'A'), 25u, true, false, "s")),
      mkSnap(3, false, 1u, 25u, false, false, mkComp(11, h2, 25u, true, false, "s")),
      mkSnap(4, false, 1u, 25u, false, false, mkComp(2, h2, 25u, true, false, "s")),
  }) {
    expectStatus(runEval(bad).first, OFSN_ERR_INVALID_ARG, "非法快照");
  }
  expectStatus(runCmp(stored, dskChg, mkPol(1001, "null", true)).first, OFSN_ERR_INVALID_ARG, "越界阈值");
}

// 4. >=1,200 次多线程并发与 TPM 30 次/分限流压测。
void testConcurrencyAndTpmRateLimitStress() {
  l0::resetTpmRateLimiterForTesting();
  constexpr std::uint64_t kBaseMs = 1'000'000ULL;
  constexpr int kThreads = 8, kIters = 160;
  std::atomic<bool> start{false};
  std::atomic<int> ready{0}, okCnt{0}, busyCnt{0}, errCnt{0};
  std::vector<std::thread> workers;
  for (int t = 0; t < kThreads; ++t) {
    workers.emplace_back([&]() {
      ready.fetch_add(1, std::memory_order_acq_rel);
      while (!start.load(std::memory_order_acquire)) std::this_thread::yield();
      for (int i = 0; i < kIters; ++i) {
        const ofsn_status_t st = l0::acquireTpmRateLimitSlot(kBaseMs);
        (st == OFSN_OK ? okCnt : (st == OFSN_ERR_BUSY ? busyCnt : errCnt)).fetch_add(1, std::memory_order_relaxed);
      }
    });
  }
  while (ready.load(std::memory_order_acquire) < kThreads) std::this_thread::yield();
  start.store(true, std::memory_order_release);
  for (auto& w : workers) w.join();
  check(okCnt.load() == 30 && busyCnt.load() == (kThreads * kIters - 30) && errCnt.load() == 0, "1280并发限流");
  expectStatus(l0::acquireTpmRateLimitSlot(kBaseMs + 59'999ULL), OFSN_ERR_BUSY, "59999ms限流");
  expectStatus(l0::acquireTpmRateLimitSlot(kBaseMs + 60'001ULL), OFSN_OK, "60001ms恢复");

  // 8 线程并发 64 次实机 fingerprint（共 1,344 次并发），限流时仅降级 TPM、其余信号照常输出。
  l0::resetTpmRateLimiterForTesting();
  ofsn_context_t* fpCtx = createLegacyContext("[\"hardware.fingerprint.read\"]");
  std::uint8_t salt[32]{};
  for (std::size_t i = 0u; i < 32u; ++i) salt[i] = static_cast<std::uint8_t>(0x41u + i * 3u);
  const std::string opt = "{\"includeDeepSignals\":false,\"includeTpm\":true,\"maxAgeMs\":0}";
  std::atomic<bool> fpStart{false};
  std::atomic<int> fpReady{0}, fpLim{0}, fpNorm{0}, fpFail{0};
  std::vector<std::thread> fpWorkers;
  for (int t = 0; t < kThreads; ++t) {
    fpWorkers.emplace_back([&]() {
      fpReady.fetch_add(1, std::memory_order_acq_rel);
      while (!fpStart.load(std::memory_order_acquire)) std::this_thread::yield();
      for (int i = 0; i < 8; ++i) {
        const auto res = invokeJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_hardware_fingerprint_derive(fpCtx, salt, 32u, u8p(opt), opt.size(), b, c, l);
        });
        if (res.first != OFSN_OK || !has(res.second, "\"componentDigests\":[{")) fpFail.fetch_add(1, std::memory_order_relaxed);
        else if (has(res.second, "\"tpmRateLimited\":true")) fpLim.fetch_add(1, std::memory_order_relaxed);
        else if (has(res.second, "\"tpmRateLimited\":false")) fpNorm.fetch_add(1, std::memory_order_relaxed);
        else fpFail.fetch_add(1, std::memory_order_relaxed);
      }
    });
  }
  while (fpReady.load(std::memory_order_acquire) < kThreads) std::this_thread::yield();
  fpStart.store(true, std::memory_order_release);
  for (auto& w : fpWorkers) w.join();
  check(fpFail.load() == 0 && fpNorm.load() == 30 && fpLim.load() == 34, "并发fp 30正常+34限流");
  expectStatus(ofsn_context_destroy(fpCtx), OFSN_OK, "销毁fpCtx");
  l0::resetTpmRateLimiterForTesting();
}

}  // namespace

int main() {
  testLayer0PrimitivesAndProtocols();
  const LiveSnapshots live = testLiveHardwareApisAndZeroLeakage();
  testDeviceIdentityPureCore(live);
  testConcurrencyAndTpmRateLimitStress();
  std::puts("HARDWARE_IDENTITY_NATIVE_SUITE_OK total_concurrent_ops=1344 rate_limit_ok=30 rate_limit_busy=1250 fp_limited=34");
  return 0;
}
