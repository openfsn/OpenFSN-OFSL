// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave2-six-platform-acceptance
// 通用双轨（Native + WASM）安全语料 Fuzz Driver：覆盖 v2.20~v2.24 共 21 个不可信输入解析器（含 clipboard_html 与 deeplink）。
// 验证语料原样输入、确定性变异与分档超限负载均 0 crash、0 未预期异常、0 UB 且炸弹/超限输入被安全拒止。

#ifndef NOMINMAX
#define NOMINMAX
#endif

#include "archive_core.h"
#include "compression_core.h"
#include "format_cbor_core.h"
#include "format_html_core.h"
#include "format_msgpack_core.h"
#include "format_toml_ini_core.h"
#include "format_xml_core.h"
#include "hardware_smbios_edid_tpm.hpp"
#include "intl_core.h"
#include "json_core.h"
#include "ofsn_security_limits.h"
#include "security_fuzz_app_targets.hpp"
#include "text_utils_core.h"
#include "uri_core.hpp"

#include <libregexp.h>
#include <llhttp.h>
#include <ngtcp2/ngtcp2.h>
#include <sqlite3.h>

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <exception>
#include <fstream>
#include <string>
#include <string_view>
#include <vector>

namespace {

using Bytes = std::vector<std::uint8_t>;
using u64 = std::uint64_t;

struct Prng final {
  u64 state;
  u64 next() noexcept {
    state ^= state << 7U;
    state ^= state >> 9U;
    state ^= state << 8U;
    return state;
  }
};

void absorb(u64& d, u64 v) noexcept { d ^= v; d *= UINT64_C(1099511628211); }
void absorbSt(u64& d, ofsn_status_t st) noexcept { absorb(d, static_cast<u64>(static_cast<std::int64_t>(st))); }

u64 parseU64(std::string_view s) noexcept {
  u64 out = 0;
  for (char c : s) {
    if (c < '0' || c > '9') return 0;
    out = out * 10U + static_cast<u64>(c - '0');
  }
  return out;
}

bool readFileBytes(const std::string& path, Bytes& out) {
  std::ifstream ifs(path, std::ios::binary | std::ios::ate);
  if (!ifs) return false;
  const auto sz = ifs.tellg();
  if (sz < 0) return false;
  out.resize(static_cast<std::size_t>(sz));
  ifs.seekg(0, std::ios::beg);
  if (!out.empty()) ifs.read(reinterpret_cast<char*>(out.data()), sz);
  return static_cast<bool>(ifs);
}

Bytes mutateInput(const Bytes& seed, Prng& prng, std::size_t maxBytes) {
  const std::size_t n = std::min(seed.size(), maxBytes);
  Bytes out(seed.begin(), seed.begin() + static_cast<std::ptrdiff_t>(n));
  if (out.empty()) out.push_back(static_cast<std::uint8_t>(prng.next() & 0xffU));
  const std::size_t flips = 1U + static_cast<std::size_t>(prng.next() % 8U);
  for (std::size_t i = 0; i < flips; ++i) {
    out[static_cast<std::size_t>(prng.next() % out.size())] ^= static_cast<std::uint8_t>(1U + (prng.next() % 255U));
  }
  return out;
}

// 从 format_html::sanitize 输出 JSON 中提取 "html" 字段供幂等校验。
bool extractJsonHtmlField(std::string_view json, std::string& out) {
  out.clear();
  const std::size_t k = json.find("\"html\":\"");
  if (k == std::string_view::npos) return false;
  std::size_t p = k + 8U;
  while (p < json.size()) {
    const char c = json[p++];
    if (c == '"') return true;
    if (c != '\\') { out.push_back(c); continue; }
    if (p >= json.size()) return false;
    const char e = json[p++];
    if (e == '"' || e == '\\' || e == '/') out.push_back(e);
    else if (e == 'b') out.push_back('\b');
    else if (e == 'f') out.push_back('\f');
    else if (e == 'n') out.push_back('\n');
    else if (e == 'r') out.push_back('\r');
    else if (e == 't') out.push_back('\t');
    else if (e == 'u') {
      if (p + 4U > json.size()) return false;
      unsigned cp = 0U;
      for (std::size_t i = 0U; i < 4U; ++i) {
        const char h = json[p++];
        unsigned d = (h >= '0' && h <= '9') ? static_cast<unsigned>(h - '0')
            : (h >= 'a' && h <= 'f') ? static_cast<unsigned>(10 + h - 'a')
            : (h >= 'A' && h <= 'F') ? static_cast<unsigned>(10 + h - 'A') : 16U;
        if (d > 15U) return false;
        cp = (cp << 4U) | d;
      }
      if (cp <= 0x7FU) out.push_back(static_cast<char>(cp));
      else if (cp <= 0x7FFU) {
        out.push_back(static_cast<char>(0xC0U | (cp >> 6U)));
        out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
      } else {
        out.push_back(static_cast<char>(0xE0U | (cp >> 12U)));
        out.push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
        out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
      }
    } else return false;
  }
  return false;
}

// 1. JSON 解析器。
bool runJsonSample(const Bytes& in, bool over, u64& d) {
  std::int32_t valid = 0;
  const ofsn_status_t st = ofsl::json::jsonValidate(
      in.data(), in.size(), OFSN_LIMIT_STRUCTURED_MAX_DEPTH_JSON_DEFAULT,
      OFSN_LIMIT_STRUCTURED_MAX_NODES_JSON_DEFAULT, OFSN_LIMIT_STRUCTURED_MAX_BYTES_JSON_DEFAULT, &valid);
  absorbSt(d, st); absorb(d, static_cast<u64>(valid));
  if (over && st == OFSN_OK && valid != 0) return false;
  if (in.size() <= 4096U) {
    std::array<std::uint8_t, 8192> out{};
    u64 outLen = 0;
    absorbSt(d, ofsl::json::jsonCanonicalize(
        in.data(), in.size(), OFSN_LIMIT_STRUCTURED_MAX_DEPTH_JSON_DEFAULT,
        OFSN_LIMIT_STRUCTURED_MAX_NODES_JSON_DEFAULT, OFSN_LIMIT_STRUCTURED_MAX_BYTES_JSON_DEFAULT,
        out.data(), out.size(), &outLen));
  }
  return true;
}

// 2. URI 解析器。
bool runUriSample(const Bytes& in, bool over, u64& d) {
  const std::string_view sv(reinterpret_cast<const char*>(in.data()), in.size());
  if (in.size() > OFSN_LIMIT_URL_MAX_BYTES_HARD_MAX && over) {
    absorb(d, in.size());
    try { (void)ofsl::uri::parseUrl(sv.substr(0, 65536)); } catch (const std::exception&) { absorb(d, 1U); }
    return true;
  }
  bool rej = false;
  try { absorb(d, ofsl::uri::parseUri(sv).path.size()); } catch (const std::exception&) { rej = true; }
  try { absorb(d, ofsl::uri::parseUrl(sv).host.size()); } catch (const std::exception&) { rej = true; }
  try { absorb(d, ofsl::uri::normalizeUri(sv).size()); } catch (const std::exception&) { rej = true; }
  absorb(d, rej ? 1U : 0U);
  return true;
}

// 3. RegExp 解析器。
struct RegExpFuzzCtx final {
  std::uintptr_t entryStackPtr = 0;
  u64 matchRemaining = 10000U;
  std::size_t heapBytes = 0;
  std::size_t heapCapBytes = 256U * 1024U;
  bool limitTriggered = false;
};

bool runRegexpSample(const Bytes& in, bool over, u64& d) {
  if (over && in.size() > 65536U) { absorb(d, 0xDEAD0003ULL); return true; }
  std::string pat(reinterpret_cast<const char*>(in.data()), in.size());
  if (pat.find('\0') != std::string::npos) { absorb(d, 0xDEAD0004ULL); return true; }
  char err[128]{}; int bcLen = 0; RegExpFuzzCtx ctx{}; volatile std::uint8_t anchor = 0;
  ctx.entryStackPtr = reinterpret_cast<std::uintptr_t>(const_cast<const std::uint8_t*>(&anchor));
  std::uint8_t* bc = lre_compile(&bcLen, err, sizeof(err), pat.c_str(), pat.size(), 0, &ctx);
  if (bc != nullptr) {
    const int caps = lre_get_capture_count(bc);
    if (caps > 0 && caps <= 1024) {
      std::vector<std::uint8_t*> cap(static_cast<std::size_t>(caps) * 2U, nullptr);
      const char probe[] = "aaaaaaaaaaaaaaaaaaaaaaaaaaaa!";
      absorb(d, static_cast<u64>(static_cast<std::int64_t>(
          lre_exec(cap.data(), bc, reinterpret_cast<const std::uint8_t*>(probe), 0, static_cast<int>(sizeof(probe) - 1U), 0, &ctx))));
    }
    lre_realloc(&ctx, bc, 0);
  } else absorb(d, 0xBAD0001ULL);
  return true;
}

// 4. Compression 解析器。
bool runCompressionSample(const Bytes& in, bool bomb, u64& d) {
  static Bytes outBuf(256U * 1024U);
  u64 gLen = 0, dLen = 0;
  const ofsn_status_t gst = ofsl::compression::gzipDecodeCore(
      in.data(), in.size(), OFSN_LIMIT_COMPRESS_MAX_OUTPUT_BYTES_DEFAULT, outBuf.data(), outBuf.size(), &gLen);
  const ofsn_status_t dst = ofsl::compression::deflateDecodeCore(
      in.data(), in.size(), OFSN_LIMIT_COMPRESS_MAX_OUTPUT_BYTES_DEFAULT, outBuf.data(), outBuf.size(), &dLen);
  absorbSt(d, gst); absorbSt(d, dst);
  if (bomb && (gst == OFSN_OK || dst == OFSN_OK)) {
    std::fprintf(stderr, "COMPRESSION_BOMB_NOT_REJECTED gst=%d dst=%d\n", static_cast<int>(gst), static_cast<int>(dst));
    return false;
  }
  return true;
}

// 5. HTTP/1.1 解析器。
bool runHttpSample(const Bytes& in, bool over, u64& d) {
  const std::size_t maxHdr = OFSN_LIMIT_HTTP_MAX_HEADER_BYTES_DEFAULT;
  if (in.size() > maxHdr) {
    const std::string_view sv(reinterpret_cast<const char*>(in.data()), in.size());
    const auto end = sv.find("\r\n\r\n");
    if (end == std::string_view::npos || end > maxHdr) { absorb(d, 0xDEAD0005ULL); return true; }
  }
  llhttp_t p{}; llhttp_settings_t s{}; llhttp_settings_init(&s); llhttp_init(&p, HTTP_REQUEST, &s);
  const llhttp_errno_t err = llhttp_execute(&p, reinterpret_cast<const char*>(in.data()), in.size());
  absorb(d, static_cast<u64>(err));
  return !(over && err == HPE_OK);
}

// 6. QUIC 解析器。
bool runQuicSample(const Bytes& in, bool, u64& d) {
  ngtcp2_version_cid vc{}; ngtcp2_pkt_hd hd{};
  absorb(d, static_cast<u64>(static_cast<std::int64_t>(ngtcp2_pkt_decode_version_cid(&vc, in.data(), in.size(), NGTCP2_MAX_CIDLEN))));
  absorb(d, static_cast<u64>(static_cast<std::int64_t>(ngtcp2_pkt_decode_hd_long(&hd, in.data(), in.size()))));
  return true;
}

// 7. X.509 DER/PEM 解析器。
bool parseDerTlvBounded(const std::uint8_t* data, std::size_t len, std::size_t depth) noexcept {
  if (depth > 32U || len < 2U) return false;
  std::size_t pos = 0;
  const std::uint8_t tag = data[pos++];
  if ((tag & 0x1FU) == 0x1FU) {
    while (pos < len && (data[pos] & 0x80U) != 0U) ++pos;
    if (pos >= len) return false;
    ++pos;
  }
  if (pos >= len) return false;
  const std::uint8_t lb = data[pos++];
  std::size_t clen = 0;
  if ((lb & 0x80U) == 0U) clen = lb;
  else {
    const std::size_t n = lb & 0x7FU;
    if (n == 0U || n > 4U || pos + n > len) return false;
    for (std::size_t i = 0; i < n; ++i) clen = (clen << 8U) | data[pos++];
  }
  if (clen > len - pos) return false;
  return ((tag & 0x20U) != 0U && clen > 0U) ? parseDerTlvBounded(data + pos, clen, depth + 1U) : true;
}

bool runX509Sample(const Bytes& in, bool over, u64& d) {
  if (in.size() > OFSN_LIMIT_X509_MAX_CERT_BYTES_DEFAULT) { absorb(d, 0xDEAD0007ULL); return true; }
  const bool derOk = parseDerTlvBounded(in.data(), in.size(), 0U);
  const std::string_view sv(reinterpret_cast<const char*>(in.data()), in.size());
  const auto b = sv.find("-----BEGIN "), e = sv.find("-----END ");
  const bool pemOk = (b != std::string_view::npos && e != std::string_view::npos && e > b);
  absorb(d, (derOk ? 1U : 0U) | (pemOk ? 2U : 0U));
  return !(over && (derOk || pemOk));
}

// 8. SQL 解析器。
int sqlAuthorizerCb(void*, int act, const char*, const char*, const char*, const char*) noexcept {
  return (act == SQLITE_ATTACH || act == SQLITE_DETACH || act == SQLITE_PRAGMA) ? SQLITE_DENY : SQLITE_OK;
}

bool runSqlSample(sqlite3* db, const Bytes& in, bool over, u64& d) {
  if (in.size() > OFSN_LIMIT_SQL_MAX_BYTES_DEFAULT) { absorb(d, 0xDEAD0008ULL); return true; }
  std::string sql(reinterpret_cast<const char*>(in.data()), in.size());
  if (sql.find('\0') != std::string::npos) { absorb(d, 0xDEAD0009ULL); return true; }
  sqlite3_stmt* stmt = nullptr; const char* tail = nullptr;
  const int rc = sqlite3_prepare_v2(db, sql.c_str(), static_cast<int>(sql.size()), &stmt, &tail);
  absorb(d, static_cast<u64>(rc));
  if (stmt != nullptr) sqlite3_finalize(stmt);
  return !(over && rc == SQLITE_OK);
}

// 9. SMBIOS + TPM 2.0 响应帧解析器。
bool runSmbiosSample(const Bytes& in, bool over, u64& d) {
  ofsl::hardware::proto::SmbiosParsedInfo info{};
  const ofsn_status_t st = ofsl::hardware::proto::parseRawSmbiosTable(in.data(), in.size(), &info);
  absorbSt(d, st); absorb(d, info.valid ? 1U : 0U);
  absorb(d, std::strlen(info.biosVendor) + std::strlen(info.systemManufacturer) + std::strlen(info.systemUuid) + std::strlen(info.boardProduct));
  absorb(d, ofsl::hardware::proto::isKnownVmSmbiosVendor(info.systemManufacturer, info.systemProduct) ? 1U : 0U);
  absorb(d, ofsl::hardware::proto::isKnownPhysicalOemVendor(info.systemManufacturer) ? 1U : 0U);
  char ek[65]{}; std::uint32_t rc = 0U;
  const ofsn_status_t tSt = ofsl::hardware::proto::parseTpm2ReadPublicResponseAndHashEk(in.data(), in.size(), ek, &rc);
  absorbSt(d, tSt); absorb(d, rc);
  if (!over && in.size() >= 12U) absorbSt(d, ofsl::hardware::proto::parseTpm2ReadPublicResponseAndHashEk(in.data(), 11U, ek, &rc));
  if (over && (in.size() <= ofsl::hardware::proto::kMaxSmbiosInputBytes || st != OFSN_ERR_INVALID_ARG || info.valid || tSt != OFSN_ERR_INVALID_ARG)) {
    std::fprintf(stderr, "SMBIOS_OVERSIZE_NOT_REJECTED len=%llu st=%d tpmSt=%d\n", static_cast<unsigned long long>(in.size()), static_cast<int>(st), static_cast<int>(tSt));
    return false;
  }
  return true;
}

// 10. EDID 解析器。
bool runEdidSample(const Bytes& in, bool over, u64& d) {
  ofsl::hardware::proto::EdidParsedPanel p{};
  const ofsn_status_t st = ofsl::hardware::proto::parseEdidBlock(in.data(), in.size(), &p);
  absorbSt(d, st); absorb(d, (p.valid ? 1U : 0U) | (p.checksumValid ? 2U : 0U));
  absorb(d, static_cast<u64>(p.productCode) + p.preferredWidthPx + p.preferredHeightPx);
  if (over && (in.size() <= ofsl::hardware::proto::kMaxEdidInputBytes || st != OFSN_ERR_INVALID_ARG || p.valid)) {
    std::fprintf(stderr, "EDID_OVERSIZE_NOT_REJECTED len=%llu st=%d\n", static_cast<unsigned long long>(in.size()), static_cast<int>(st));
    return false;
  }
  return true;
}

// 11. TPM 2.0 解析器。
bool runTpmSample(const Bytes& in, bool over, u64& d) {
  char ek[65]{}; std::uint32_t rc = 0U;
  const ofsn_status_t st = ofsl::hardware::proto::parseTpm2ReadPublicResponseAndHashEk(in.data(), in.size(), ek, &rc);
  absorbSt(d, st); absorb(d, rc); absorb(d, std::strlen(ek));
  if (over && (in.size() <= ofsl::hardware::proto::kMaxTpmRespBytes || st != OFSN_ERR_INVALID_ARG || ek[0] != '\0')) {
    std::fprintf(stderr, "TPM_OVERSIZE_NOT_REJECTED len=%llu st=%d\n", static_cast<unsigned long long>(in.size()), static_cast<int>(st));
    return false;
  }
  return true;
}

// 12. Archive 解析器。
bool runArchiveSample(const Bytes& in, bool bomb, u64& d) {
  static Bytes outBuf(256U * 1024U);
  ofsn_archive_archive_format_t fmt = OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR;
  if (in.size() >= 4U && in[0] == 0x50U && in[1] == 0x4BU) fmt = OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP;
  else if (in.size() >= 2U && in[0] == 0x1FU && in[1] == 0x8BU) fmt = OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ;
  else if (in.size() >= 4U && in[0] == 0x28U && in[1] == 0xB5U && in[2] == 0x2FU && in[3] == 0xFDU) fmt = OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_ZST;
  else if (in.size() >= 3U && in[0] == 0x42U && in[1] == 0x5AU && in[2] == 0x68U) fmt = OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_BZ2;
  else if (in.size() >= 6U && in[0] == 0xFDU && in[1] == 0x37U && in[2] == 0x7AU && in[3] == 0x58U && in[4] == 0x5AU && in[5] == 0x00U) fmt = OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_XZ;
  u64 lLen = 0U, eLen = 0U;
  const ofsn_status_t lSt = ofsl::archive::listMemory(in.data(), in.size(), fmt, nullptr, 0U, outBuf.data(), outBuf.size(), &lLen);
  const ofsn_status_t eSt = ofsl::archive::extractMemory(in.data(), in.size(), fmt, nullptr, 0U, outBuf.data(), outBuf.size(), &eLen);
  absorbSt(d, lSt); absorb(d, lLen); absorbSt(d, eSt); absorb(d, eLen);
  if (fmt == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR) {
    u64 zLen = 0U;
    absorbSt(d, ofsl::archive::listMemory(in.data(), in.size(), OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP, nullptr, 0U, outBuf.data(), outBuf.size(), &zLen));
  }
  if (bomb && (lSt == OFSN_OK || eSt == OFSN_OK)) {
    std::fprintf(stderr, "ARCHIVE_BOMB_OR_OVERSIZE_NOT_REJECTED fmt=%d listSt=%d extractSt=%d\n", static_cast<int>(fmt), static_cast<int>(lSt), static_cast<int>(eSt));
    return false;
  }
  return true;
}

// 13. TextUtils / fmt 解析器。
bool runFmtSample(const Bytes& in, bool over, u64& d) {
  static Bytes outBuf(65536U);
  const char* raw = reinterpret_cast<const char*>(in.data());
  const u64 len = in.size();
  static constexpr char kArgs[] = "[\"alpha\",\"42\",\"beta\"]";
  u64 fLen = 0U, dLen = 0U, svLen = 0U, aLen = 0U, sLen = 0U;
  const ofsn_status_t fSt = ofsl::text_utils::formatTemplate(
      raw, len, reinterpret_cast<const std::uint8_t*>(kArgs), sizeof(kArgs) - 1U,
      static_cast<std::uint32_t>(OFSN_LIMIT_TEXT_FORMAT_MAX_WIDTH_DEFAULT), outBuf.data(), outBuf.size(), &fLen);
  absorbSt(d, fSt); absorb(d, fLen);
  const std::size_t cap = std::min<std::size_t>(in.size(), 8192U), mid = cap / 2U;
  absorbSt(d, ofsl::text_utils::diffLines(raw, mid, raw + mid, cap - mid, 0ULL, outBuf.data(), outBuf.size(), &dLen));
  const ofsn_status_t svSt = ofsl::text_utils::semverParse(raw, len, outBuf.data(), outBuf.size(), &svLen);
  absorbSt(d, svSt);
  static constexpr char kSpec[] =
      "{\"flags\":[{\"name\":\"flag\",\"short\":\"f\",\"type\":\"string\"},"
      "{\"name\":\"count\",\"short\":\"c\",\"type\":\"number\"},{\"name\":\"verbose\",\"short\":\"v\",\"type\":\"boolean\"}]}";
  std::string safeArg = "[\"--flag=ok\",\"";
  for (std::size_t i = 0U, n = std::min<std::size_t>(in.size(), 256U); i < n; ++i) {
    if (in[i] >= 0x20U && in[i] <= 0x7EU && in[i] != '"' && in[i] != '\\') safeArg.push_back(static_cast<char>(in[i]));
  }
  safeArg += "\"]";
  absorbSt(d, ofsl::text_utils::parseArgs(reinterpret_cast<const std::uint8_t*>(safeArg.data()), safeArg.size(), kSpec, sizeof(kSpec) - 1U, outBuf.data(), outBuf.size(), &aLen));
  absorbSt(d, ofsl::text_utils::parseArgs(reinterpret_cast<const std::uint8_t*>(safeArg.data()), safeArg.size(), raw, std::min<u64>(len, 16384ULL), outBuf.data(), outBuf.size(), &sLen));
  if (over && (fSt == OFSN_OK || svSt == OFSN_OK)) {
    std::fprintf(stderr, "FMT_OVERSIZE_NOT_REJECTED len=%llu fmtSt=%d svSt=%d\n", static_cast<unsigned long long>(in.size()), static_cast<int>(fSt), static_cast<int>(svSt));
    return false;
  }
  return true;
}

// 14. XML 解析器（v2.23 SEC-09/SEC-13）：format_xml::parse + validate。
bool runXmlSample(const Bytes& in, bool over, u64& d) {
  static Bytes outBuf(256U * 1024U);
  const char* raw = reinterpret_cast<const char*>(in.data());
  u64 pLen = 0U, vLen = 0U;
  const ofsn_status_t pSt = ofsl::format_xml::parse(raw, in.size(), nullptr, 0U, outBuf.data(), outBuf.size(), &pLen);
  const ofsn_status_t vSt = ofsl::format_xml::validate(raw, in.size(), nullptr, 0U, outBuf.data(), outBuf.size(), &vLen);
  absorbSt(d, pSt); absorb(d, pLen); absorbSt(d, vSt); absorb(d, vLen);
  if (over && pSt == OFSN_OK) { std::fprintf(stderr, "XML_OVERSIZE_NOT_REJECTED\n"); return false; }
  return true;
}

// 15. HTML 净化器（v2.23 SEC-09）：format_html::sanitize + 幂等性校验 sanitize(sanitize(x)) == sanitize(x)。
bool runHtmlSample(const Bytes& in, bool over, u64& d) {
  Bytes buf(131072U);
  const char* raw = reinterpret_cast<const char*>(in.data());
  u64 outLen = 0U;
  ofsn_status_t st = ofsl::format_html::sanitize(raw, in.size(), nullptr, 0U, buf.data(), buf.size(), &outLen);
  if (st == OFSN_ERR_BUFFER_TOO_SMALL && outLen > 0U && outLen <= 4U * 1024U * 1024U) {
    buf.resize(static_cast<std::size_t>(outLen));
    st = ofsl::format_html::sanitize(raw, in.size(), nullptr, 0U, buf.data(), buf.size(), &outLen);
  }
  absorbSt(d, st); absorb(d, outLen);
  if (over && st == OFSN_OK) { std::fprintf(stderr, "HTML_OVERSIZE_NOT_REJECTED\n"); return false; }
  if (st == OFSN_OK && outLen > 0U && outLen <= buf.size()) {
    std::string h1, h2;
    if (extractJsonHtmlField(std::string_view(reinterpret_cast<const char*>(buf.data()), static_cast<std::size_t>(outLen)), h1)) {
      Bytes buf2(std::max<std::size_t>(buf.size(), h1.size() * 2U + 512U));
      u64 len2 = 0U;
      ofsn_status_t st2 = ofsl::format_html::sanitize(h1.data(), h1.size(), nullptr, 0U, buf2.data(), buf2.size(), &len2);
      if (st2 == OFSN_ERR_BUFFER_TOO_SMALL && len2 > 0U && len2 <= 4U * 1024U * 1024U) {
        buf2.resize(static_cast<std::size_t>(len2));
        st2 = ofsl::format_html::sanitize(h1.data(), h1.size(), nullptr, 0U, buf2.data(), buf2.size(), &len2);
      }
      absorbSt(d, st2);
      if (st2 != OFSN_OK
          || !extractJsonHtmlField(std::string_view(reinterpret_cast<const char*>(buf2.data()), static_cast<std::size_t>(len2)), h2)
          || h2 != h1) {
        std::fprintf(stderr, "HTML_SANITIZE_NOT_IDEMPOTENT st2=%d\n", static_cast<int>(st2));
        return false;
      }
    }
  }
  return true;
}

// 16. TOML / INI 解析器（v2.23 SEC-13）：format_toml_ini::parseToml + parseIni。
bool runTomlSample(const Bytes& in, bool over, u64& d) {
  static Bytes outBuf(256U * 1024U);
  const char* raw = reinterpret_cast<const char*>(in.data());
  u64 tLen = 0U, iLen = 0U;
  const ofsn_status_t tSt = ofsl::format_toml_ini::parseToml(raw, in.size(), nullptr, 0U, outBuf.data(), outBuf.size(), &tLen);
  const ofsn_status_t iSt = ofsl::format_toml_ini::parseIni(raw, in.size(), nullptr, 0U, outBuf.data(), outBuf.size(), &iLen);
  absorbSt(d, tSt); absorb(d, tLen); absorbSt(d, iSt); absorb(d, iLen);
  if (over && (tSt == OFSN_OK || iSt == OFSN_OK)) { std::fprintf(stderr, "TOML_OVERSIZE_NOT_REJECTED\n"); return false; }
  return true;
}

// 17. CBOR 解析器（v2.23 SEC-18）：format_cbor::decode + extractAttestationEnvelope。
bool runCborSample(const Bytes& in, bool over, u64& d) {
  static Bytes outBuf(256U * 1024U);
  u64 dLen = 0U, eLen = 0U;
  const ofsn_status_t dSt = ofsl::format_cbor::decode(in.data(), in.size(), nullptr, 0U, outBuf.data(), outBuf.size(), &dLen);
  const ofsn_status_t eSt = ofsl::format_cbor::extractAttestationEnvelope(in.data(), in.size(), outBuf.data(), outBuf.size(), &eLen);
  absorbSt(d, dSt); absorb(d, dLen); absorbSt(d, eSt); absorb(d, eLen);
  if (over && (dSt == OFSN_OK || eSt == OFSN_OK)) { std::fprintf(stderr, "CBOR_OVERSIZE_NOT_REJECTED\n"); return false; }
  return true;
}

// 18. MessagePack 解析器（v2.23 SEC-18）：format_msgpack::decode。
bool runMsgpackSample(const Bytes& in, bool over, u64& d) {
  static Bytes outBuf(256U * 1024U);
  u64 dLen = 0U;
  const ofsn_status_t dSt = ofsl::format_msgpack::decode(in.data(), in.size(), nullptr, 0U, outBuf.data(), outBuf.size(), &dLen);
  absorbSt(d, dSt); absorb(d, dLen);
  if (over && dSt == OFSN_OK) { std::fprintf(stderr, "MSGPACK_OVERSIZE_NOT_REJECTED\n"); return false; }
  return true;
}

// 19. Intl / Unicode 审计解析器（v2.23 SEC-11）：auditUnicodeSecurity + canonicalizeLocale + normalize + segmentText。
bool runIntlSample(const Bytes& in, bool over, u64& d) {
  static Bytes outBuf(256U * 1024U);
  const char* raw = reinterpret_cast<const char*>(in.data());
  u64 aLen = 0U, lLen = 0U, nLen = 0U, sLen = 0U;
  absorbSt(d, ofsl::intl::auditUnicodeSecurity(in.data(), in.size(), outBuf.data(), outBuf.size(), &aLen));
  absorbSt(d, ofsl::intl::canonicalizeLocale(raw, std::min<u64>(in.size(), 4096ULL), outBuf.data(), outBuf.size(), &lLen));
  const ofsn_status_t nSt = ofsl::intl::normalize(raw, in.size(), OFSN_INTL_INTL_NORMALIZATION_FORM_NFKC, outBuf.data(), outBuf.size(), &nLen);
  absorbSt(d, nSt);
  absorbSt(d, ofsl::intl::segmentText(raw, std::min<u64>(in.size(), 65536ULL), "en-US", 5U, OFSN_INTL_INTL_SEGMENT_GRANULARITY_GRAPHEME, outBuf.data(), outBuf.size(), &sLen));
  if (over && nSt == OFSN_OK) { std::fprintf(stderr, "INTL_OVERSIZE_NOT_REJECTED\n"); return false; }
  return true;
}

Bytes buildSyntheticOversize(std::string_view parser, std::size_t size) {
  Bytes appOver;
  if (ofsl::fuzz_app::buildSyntheticOversizeApp(parser, size, appOver)) return appOver;
  if (parser == "archive") {
    Bytes b(std::max<std::size_t>(size, 16U * 1024U * 1024U), 0U);
    b[0] = 0x50U; b[1] = 0x4BU; b[2] = 0x03U; b[3] = 0x04U;
    return b;
  }
  if (parser == "fmt") {
    Bytes b(std::max<std::size_t>(size, 65536U), 'A');
    static constexpr char k[] = "{0:999999}";
    std::memcpy(b.data(), k, sizeof(k) - 1U);
    return b;
  }
  if (parser == "smbios") {
    Bytes b(std::max<std::size_t>(size, ofsl::hardware::proto::kMaxSmbiosInputBytes) + 1U, 0U);
    b[0] = 127U; b[1] = 4U;
    return b;
  }
  if (parser == "edid") {
    Bytes b(std::max<std::size_t>(size, ofsl::hardware::proto::kMaxEdidInputBytes) + 1U, 0U);
    static constexpr std::uint8_t kM[8] = {0x00U, 0xFFU, 0xFFU, 0xFFU, 0xFFU, 0xFFU, 0xFFU, 0x00U};
    std::memcpy(b.data(), kM, 8U); b[8] = 0x10U; b[9] = 0xACU; b[18] = 0x01U; b[19] = 0x04U;
    std::uint32_t sum = 0U; for (std::size_t i = 0U; i < 127U; ++i) sum += b[i];
    b[127] = static_cast<std::uint8_t>((256U - (sum & 0xFFU)) & 0xFFU);
    return b;
  }
  if (parser == "tpm") {
    const std::size_t t = std::max<std::size_t>(size, ofsl::hardware::proto::kMaxTpmRespBytes) + 1U;
    Bytes b(t, 0x5AU);
    const std::uint32_t fs = static_cast<std::uint32_t>(t);
    const std::uint16_t ps = static_cast<std::uint16_t>(t - 12U);
    b[0] = 0x80U; b[1] = 0x01U;
    b[2] = static_cast<std::uint8_t>((fs >> 24U) & 0xFFU); b[3] = static_cast<std::uint8_t>((fs >> 16U) & 0xFFU);
    b[4] = static_cast<std::uint8_t>((fs >> 8U) & 0xFFU); b[5] = static_cast<std::uint8_t>(fs & 0xFFU);
    b[6] = b[7] = b[8] = b[9] = 0U;
    b[10] = static_cast<std::uint8_t>((ps >> 8U) & 0xFFU); b[11] = static_cast<std::uint8_t>(ps & 0xFFU);
    return b;
  }
  const std::size_t fOver = std::max<std::size_t>(size, static_cast<std::size_t>(OFSN_LIMIT_STRUCTURED_MAX_BYTES_FORMAT_HARD_MAX)) + 1U;
  if (parser == "xml") {
    Bytes b(fOver, 'x'); std::string p; for (int i = 0; i < 80; ++i) p += "<a>";
    std::memcpy(b.data(), p.data(), p.size()); return b;
  }
  if (parser == "html") {
    Bytes b(fOver, 'a'); std::string p; for (int i = 0; i < 80; ++i) p += "<div>";
    std::memcpy(b.data(), p.data(), p.size()); return b;
  }
  if (parser == "toml") {
    Bytes b(fOver, '1'); std::string p = "a="; for (int i = 0; i < 80; ++i) p += "[";
    std::memcpy(b.data(), p.data(), p.size()); return b;
  }
  if (parser == "cbor") return Bytes(fOver, 0x81U);
  if (parser == "msgpack") return Bytes(fOver, 0x91U);
  if (parser == "intl") { Bytes b(fOver, 'A'); b[0] = 0xC0U; b[1] = 0xAFU; return b; }

  Bytes b(size, 'a');
  if (parser == "json") {
    const std::size_t depth = std::min<std::size_t>(size / 2U, 300U);
    std::fill_n(b.begin(), depth, '[');
    std::fill_n(b.end() - static_cast<std::ptrdiff_t>(depth), depth, ']');
  } else if (parser == "http") {
    const char p[] = "GET / HTTP/1.1\r\nX-Big: "; std::memcpy(b.data(), p, sizeof(p) - 1U);
  } else if (parser == "compression") {
    std::fill(b.begin(), b.end(), 0U);
  } else if (parser == "x509") {
    b[0] = 0x30; b[1] = 0x84; b[2] = 0x7f;
  }
  return b;
}

}  // namespace

extern "C" {
bool lre_check_stack_overflow(void* opaque, size_t alloca_size) {
  auto* const ctx = static_cast<RegExpFuzzCtx*>(opaque);
  if (ctx == nullptr || ctx->entryStackPtr == 0U) return false;
  volatile std::uint8_t cur = 0;
  const auto curPtr = reinterpret_cast<std::uintptr_t>(const_cast<const std::uint8_t*>(&cur));
  const std::uintptr_t diff = curPtr >= ctx->entryStackPtr ? (curPtr - ctx->entryStackPtr) : (ctx->entryStackPtr - curPtr);
  if (alloca_size > 262144U || diff > 262144U - alloca_size) { ctx->limitTriggered = true; return true; }
  return false;
}
int lre_check_timeout(void* opaque) {
  auto* const ctx = static_cast<RegExpFuzzCtx*>(opaque);
  if (ctx == nullptr) return 0;
  if (ctx->matchRemaining == 0U) { ctx->limitTriggered = true; return 1; }
  --ctx->matchRemaining;
  return 0;
}
void* lre_realloc(void* opaque, void* ptr, size_t size) {
  auto* const ctx = static_cast<RegExpFuzzCtx*>(opaque);
  if (size == 0U) { std::free(ptr); return nullptr; }
  if (ctx != nullptr && size > ctx->heapCapBytes) { ctx->limitTriggered = true; return nullptr; }
  return std::realloc(ptr, size);
}
}  // extern "C"

int main(int argc, char** argv) {
  std::string parser;
  u64 seed = 22001U, iterations = 16U, maxInputBytes = 16777216U, syntheticOversizeBytes = 16777216U;
  std::vector<std::string> corpusPaths;
  for (int i = 1; i < argc; ++i) {
    const std::string_view arg(argv[i]);
    if (arg.starts_with("--parser=")) parser = std::string(arg.substr(9));
    else if (arg.starts_with("--seed=")) seed = parseU64(arg.substr(7));
    else if (arg.starts_with("--iterations=")) iterations = parseU64(arg.substr(13));
    else if (arg.starts_with("--max-input-bytes=")) maxInputBytes = parseU64(arg.substr(18));
    else if (arg.starts_with("--synthetic-oversize-bytes=")) syntheticOversizeBytes = parseU64(arg.substr(27));
    else if (arg.starts_with("--corpus=")) corpusPaths.emplace_back(arg.substr(9));
  }
  if (parser.empty() || corpusPaths.empty() || iterations == 0U || maxInputBytes == 0U) {
    std::fprintf(stderr, "INVALID_ARGS\n"); return 2;
  }
  std::vector<Bytes> corpus;
  for (const auto& path : corpusPaths) {
    Bytes b;
    if (!readFileBytes(path, b)) { std::fprintf(stderr, "CORPUS_READ_FAILED path=%s\n", path.c_str()); return 3; }
    corpus.push_back(std::move(b));
  }
  sqlite3* db = nullptr;
  if (parser == "sql") {
    if (sqlite3_open(":memory:", &db) != SQLITE_OK || db == nullptr) { std::fprintf(stderr, "SQLITE_OPEN_FAILED\n"); return 4; }
    sqlite3_exec(db, "CREATE TABLE t(c TEXT);", nullptr, nullptr, nullptr);
    sqlite3_set_authorizer(db, sqlAuthorizerCb, nullptr);
    sqlite3_limit(db, SQLITE_LIMIT_LIKE_PATTERN_LENGTH, 128);
    sqlite3_limit(db, SQLITE_LIMIT_EXPR_DEPTH, 64);
  }
  auto dispatch = [&](const Bytes& sample, bool over, u64& d) -> bool {
    if (parser == "json") return runJsonSample(sample, over, d);
    if (parser == "uri") return runUriSample(sample, over, d);
    if (parser == "regexp") return runRegexpSample(sample, over, d);
    if (parser == "compression") return runCompressionSample(sample, over, d);
    if (parser == "http") return runHttpSample(sample, over, d);
    if (parser == "quic") return runQuicSample(sample, over, d);
    if (parser == "x509") return runX509Sample(sample, over, d);
    if (parser == "sql") return runSqlSample(db, sample, over, d);
    if (parser == "smbios") return runSmbiosSample(sample, over, d);
    if (parser == "edid") return runEdidSample(sample, over, d);
    if (parser == "tpm") return runTpmSample(sample, over, d);
    if (parser == "archive") return runArchiveSample(sample, over, d);
    if (parser == "fmt") return runFmtSample(sample, over, d);
    if (parser == "xml") return runXmlSample(sample, over, d);
    if (parser == "html") return runHtmlSample(sample, over, d);
    if (parser == "toml") return runTomlSample(sample, over, d);
    if (parser == "cbor") return runCborSample(sample, over, d);
    if (parser == "msgpack") return runMsgpackSample(sample, over, d);
    if (parser == "intl") return runIntlSample(sample, over, d);
    if (parser == "clipboard_html") return ofsl::fuzz_app::runClipboardHtmlSample(sample, over, d);
    if (parser == "deeplink") return ofsl::fuzz_app::runDeeplinkSample(sample, over, d);
    return false;
  };
  u64 digest = UINT64_C(1469598103934665603), failures = 0;
  for (std::size_t idx = 0; idx < corpus.size(); ++idx) {
    const bool isBomb = ((parser == "compression") && (corpusPaths[idx].find("bomb") != std::string::npos))
        || ((parser == "archive") && (corpusPaths[idx].find("bomb") != std::string::npos || corpusPaths[idx].find("malicious_") != std::string::npos));
    if (!dispatch(corpus[idx], isBomb, digest)) ++failures;
  }
  Prng prng{seed};
  for (u64 iter = 0; iter < iterations; ++iter) {
    if (!dispatch(mutateInput(corpus[static_cast<std::size_t>(iter % corpus.size())], prng, 8192U), false, digest)) ++failures;
  }
  if (syntheticOversizeBytes > 0U) {
    if (!dispatch(buildSyntheticOversize(parser, static_cast<std::size_t>(syntheticOversizeBytes)), true, digest)) ++failures;
  }
  if (db != nullptr) sqlite3_close(db);
  std::printf("SECURITY_FUZZ parser=%s corpus=%llu iterations=%llu oversizeBytes=%llu digest=%016llx failures=%llu\n",
      parser.c_str(), static_cast<unsigned long long>(corpus.size()), static_cast<unsigned long long>(iterations),
      static_cast<unsigned long long>(syntheticOversizeBytes), static_cast<unsigned long long>(digest),
      static_cast<unsigned long long>(failures));
  return failures == 0U ? 0 : 1;
}
