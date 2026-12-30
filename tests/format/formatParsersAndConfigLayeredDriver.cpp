// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// Wave 1A 格式解析器全家桶 + Layer 0 html_sanitizer + Config 多源原子快照与并发热更新端到端 C++ 测试驱动。

#include "cpp/core/config/config_core.h"
#include "cpp/core/ofstd/ofstd_canonical_json.h"
#include "cpp/core/format_cbor/format_cbor_core.h"
#include "cpp/core/format_csv/format_csv_core.h"
#include "cpp/core/format_html/format_html_core.h"
#include "cpp/core/format_msgpack/format_msgpack_core.h"
#include "cpp/core/format_toml_ini/format_toml_ini_core.h"
#include "cpp/core/format_xml/format_xml_core.h"
#include "cpp/core/html_sanitizer/html_sanitizer.hpp"
#include "cpp/runtime/ofsn_alloc.h"
#include "cpp/runtime/ofsn_status.h"
#include "tests/format/formatParsersAndConfigLayeredRegressions.hpp"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>
#include <thread>
#include <vector>

// 独立驱动所需最小 Runtime allocator 与 ConfigLookup 编码桩（仅测试用）。
extern "C" void* ofsn_alloc(uint64_t size) {
  return std::malloc(size == 0 ? 1U : static_cast<std::size_t>(size));
}
extern "C" void ofsn_free(void* ptr) { std::free(ptr); }

namespace ofsl::config {
ofsn_status_t generatedCanonicalEncodeConfigLookup(
    const ConfigLookup& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength, const ofsl::ofstd::JsonBudget& budget) noexcept {
  (void)budget;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  ofsl::ofstd::CanonicalJsonValue obj = ofsl::ofstd::CanonicalJsonValue::emptyObject();
  obj.setMember("found", ofsl::ofstd::CanonicalJsonValue::boolean(input.found));
  obj.setMember("source", ofsl::ofstd::CanonicalJsonValue::text(input.source.data(), input.source.size()));
  obj.setMember("value", input.value);
  const auto encoded = ofsl::ofstd::encodeCanonicalJsonValue(
      obj, ofsl::ofstd::kCanonicalJsonValueDescriptor,
      ofsl::ofstd::JsonBudget{8388608ULL, 8388608ULL, 65U, 65540ULL});
  *requiredLength = static_cast<std::uint64_t>(encoded.size());
  if (output == nullptr && capacity == 0ULL) return OFSN_OK;
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < encoded.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!encoded.empty()) std::memcpy(output, encoded.data(), encoded.size());
  return OFSN_OK;
}
}  // namespace ofsl::config

namespace {

int gChecks = 0;
int gFailures = 0;

void check(bool cond, const char* msg) {
  ++gChecks;
  if (!cond) {
    std::printf("FAIL: %s\n", msg);
    ++gFailures;
  }
}

template <typename Fn>
ofsn_status_t callTextOut(Fn&& fn, std::string& out) {
  std::uint64_t len = 0ULL;
  ofsn_status_t st = fn(nullptr, 0ULL, &len);
  if (st != OFSN_OK) return st;
  out.assign(static_cast<std::size_t>(len), '\0');
  std::uint64_t written = 0ULL;
  st = fn(len == 0ULL ? nullptr : reinterpret_cast<std::uint8_t*>(out.data()), len, &written);
  if (st == OFSN_OK) out.resize(static_cast<std::size_t>(written));
  return st;
}

template <typename Fn>
ofsn_status_t callBytesOut(Fn&& fn, std::vector<std::uint8_t>& out) {
  std::uint64_t len = 0ULL;
  ofsn_status_t st = fn(nullptr, 0ULL, &len);
  if (st != OFSN_OK) return st;
  out.resize(static_cast<std::size_t>(len));
  std::uint64_t written = 0ULL;
  st = fn(len == 0ULL ? nullptr : out.data(), len, &written);
  if (st == OFSN_OK) out.resize(static_cast<std::size_t>(written));
  return st;
}

void testHtmlSanitizerAndFormatHtml() {
  using namespace ofsl::html_sanitizer;
  SanitizeConfig cfg{};
  const std::string mxssSamples[] = {
      "<p>Hello <b>World</b> &amp; <a href=\"https://openfsn.org\">OFSL</a></p>",
      "<div onclick=\"alert(1)\"><script>steal()</script><style>body{background:url(javascript:1)}</style><p>safe</p></div>",
      "<math><mtext><table><mglyph><style><!--</style><img src=x onerror=alert(1)>--></style></mglyph></table></mtext></math>",
      "<svg onload=alert(1)><script>alert(2)</script></svg><template><script>x</script></template>",
      "<a href=\"&#x6a;&#97;va&#x09;script&colon;alert(1)\">bad</a><a href=\"mailto:dev@openfsn.org\">ok</a>",
      "<div style=\"width:expression(1)\" srcdoc=\"<script>1</script>\"><p><b><i>unclosed &lt;tag&gt;<!-- c -->",
      "<b><i>interleaved</b></i> 1 < 2 & \"quote\" 'single'",
  };
  for (const auto& sample : mxssSamples) {
    std::size_t len1 = 0U;
    SanitizeStats st1{};
    check(sanitize_html(sample.data(), sample.size(), cfg, nullptr, 0U, &len1, &st1) == OFSN_OK,
          "html_sanitizer probe ok");
    std::string pass1(len1, '\0');
    check(sanitize_html(sample.data(), sample.size(), cfg,
                        len1 == 0U ? nullptr : pass1.data(), len1, &len1, &st1) == OFSN_OK,
          "html_sanitizer pass1 ok");
    // 绝不残留危险关键字或事件属性。
    check(pass1.find("<script") == std::string::npos, "no script tag");
    check(pass1.find("javascript:") == std::string::npos, "no javascript uri");
    check(pass1.find("onclick") == std::string::npos && pass1.find("onerror") == std::string::npos, "no on* attr");
    check(pass1.find("<!--") == std::string::npos, "no html comment");
    check(pass1.find("expression(") == std::string::npos, "no css expression");

    // 数学级严格幂等性：sanitize(sanitize(x)) == sanitize(x)
    std::size_t len2 = 0U;
    SanitizeStats st2{};
    check(sanitize_html(pass1.data(), pass1.size(), cfg, nullptr, 0U, &len2, &st2) == OFSN_OK,
          "html_sanitizer pass2 probe ok");
    std::string pass2(len2, '\0');
    check(sanitize_html(pass1.data(), pass1.size(), cfg,
                        len2 == 0U ? nullptr : pass2.data(), len2, &len2, &st2) == OFSN_OK,
          "html_sanitizer pass2 ok");
    check(pass1 == pass2, "html_sanitizer strict idempotency sanitize(sanitize(x)) == sanitize(x)");
  }

  // format_html::extractText
  std::string plain;
  const std::string rich = "<p>Hi &amp; <script>evil()</script><style>a{}</style><b>OFSL</b></p>";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_html::extractText(rich.data(), rich.size(), nullptr, 0ULL, b, c, l);
        }, plain) == OFSN_OK && plain == "Hi & OFSL",
        "format_html::extractText strips script/style and decodes entities");

  // format_html::validate 报告违规
  std::string valJson;
  const std::string badHtml = "<script>1</script><a href=\"javascript:alert(1)\" onclick=\"x\">a</a>";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_html::validate(badHtml.data(), badHtml.size(), nullptr, 0ULL, b, c, l);
        }, valJson) == OFSN_OK,
        "format_html::validate ok");
  check(valJson.find("\"safe\":false") != std::string::npos &&
            valJson.find("HTML_DANGEROUS_TAG") != std::string::npos &&
            valJson.find("HTML_DANGEROUS_URI") != std::string::npos,
        "format_html::validate reports dangerous violations");

  // 65 层嵌套返回 HTML_DEPTH_EXCEEDED
  std::string deepHtml;
  for (int i = 0; i < 65; ++i) deepHtml += "<div>";
  deepHtml += "x";
  for (int i = 0; i < 65; ++i) deepHtml += "</div>";
  std::string unused;
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_html::sanitize(deepHtml.data(), deepHtml.size(), nullptr, 0ULL, b, c, l);
        }, unused) == OFSN_FORMAT_HTML_ERR_HTML_DEPTH_EXCEEDED,
        "format_html::sanitize rejects depth 65");
  ofsl_test_regressions::runHtmlRegressions(check, [](auto&& fn, std::string& o) { return callTextOut(fn, o); });
}

void testFormatCsv() {
  std::string out;
  const std::string csv = "name,note\r\nAlice,\"hi, \"\"OFSL\"\"\"\r\nBob,=SUM(A1:A2)\r\n";
  const std::string opt = "{\"delimiter\":null,\"hasHeader\":true,\"maxColumns\":null,\"maxFieldBytes\":null,\"maxRows\":null,\"quote\":null,\"strictCrlf\":true}";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_csv::parse(
              csv.data(), csv.size(), reinterpret_cast<const std::uint8_t*>(opt.data()), opt.size(), b, c, l);
        }, out) == OFSN_OK,
        "format_csv::parse strictCrlf + hasHeader ok");
  check(out.find("\"rowCount\":2") != std::string::npos && out.find("\"headers\":[\"name\",\"note\"]") != std::string::npos,
        "format_csv::parse header/rowCount match");

  // strictCrlf 拒裸 LF
  const std::string bareLf = "a,b\n1,2\n";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_csv::parse(
              bareLf.data(), bareLf.size(), reinterpret_cast<const std::uint8_t*>(opt.data()), opt.size(), b, c, l);
        }, out) == OFSN_FORMAT_CSV_ERR_CSV_SYNTAX_ERROR,
        "format_csv::parse strictCrlf rejects bare LF");

  // 孤立 UTF-16 代理项返回 CSV_INVALID_UTF8
  const std::string badUtf8 = "a,\xED\xA0\x80";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_csv::parse(badUtf8.data(), badUtf8.size(), nullptr, 0ULL, b, c, l);
        }, out) == OFSN_FORMAT_CSV_ERR_CSV_INVALID_UTF8,
        "format_csv::parse rejects lone surrogate UTF-8");

  // 公式防注入
  const char* triggers[] = {"=1+1", "+cmd", "-2+3", "@SUM(A1)", "\tcmd", "\r=1", "  =HYPERLINK()"};
  for (const char* t : triggers) {
    std::string esc;
    check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
            return ofsl::format_csv::escapeFormula(t, std::strlen(t), b, c, l);
          }, esc) == OFSN_OK && !esc.empty() && esc[0] == '\'',
          "format_csv::escapeFormula prefixes single quote on dangerous cell");
  }

  // stringify 带默认公式防注入
  const std::string rowsJson = "[[\"user\",\"formula\"],[\"alice\",\"=CMD()\"]]";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_csv::stringify(rowsJson.data(), rowsJson.size(), nullptr, 0ULL, b, c, l);
        }, out) == OFSN_OK && out == "user,formula\r\nalice,'=CMD()",
        "format_csv::stringify escapes formula by default");
}

void testFormatXml() {
  std::string domJson;
  const std::string xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><root id=\"7\"><!-- hi --><items><ns:item k=\"a&amp;b\">val&lt;1&gt;</ns:item><ns:item><![CDATA[raw&txt]]></ns:item></items></root>";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_xml::parse(xml.data(), xml.size(), nullptr, 0ULL, b, c, l);
        }, domJson) == OFSN_OK,
        "format_xml::parse valid document ok");

  std::string roundtripXml;
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_xml::stringify(domJson.data(), domJson.size(), nullptr, 0ULL, b, c, l);
        }, roundtripXml) == OFSN_OK && roundtripXml.find("ns:item") != std::string::npos,
        "format_xml::stringify roundtrip preserves namespace prefix");

  std::string queried;
  const std::string qpath = "/root/items/ns:item";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_xml::queryText(xml.data(), xml.size(), qpath.data(), qpath.size(), nullptr, 0ULL, b, c, l);
        }, queried) == OFSN_OK && queried == "[\"val<1>\",\"raw&txt\"]",
        "format_xml::queryText extracts matching texts");

  // XXE / DTD / XInclude 全部立即返回 XML_DTD_FORBIDDEN
  const char* dtdAttacks[] = {
      "<!DOCTYPE r [<!ENTITY x SYSTEM \"file:///etc/passwd\">]><r>&x;</r>",
      "<!ENTITY foo \"bar\"><r/>",
      "<r xmlns:xi=\"http://www.w3.org/2001/XInclude\"><xi:include href=\"a\"/></r>",
      "<r>&custom;</r>",
  };
  for (const char* atk : dtdAttacks) {
    std::string tmp;
    check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
            return ofsl::format_xml::parse(atk, std::strlen(atk), nullptr, 0ULL, b, c, l);
          }, tmp) == OFSN_FORMAT_XML_ERR_XML_DTD_FORBIDDEN,
          "format_xml::parse strictly rejects DTD/XXE/XInclude/custom entity");
  }

  // 65 层嵌套返回 XML_DEPTH_EXCEEDED
  std::string deepXml;
  for (int i = 0; i < 65; ++i) deepXml += "<a>";
  deepXml += "x";
  for (int i = 0; i < 65; ++i) deepXml += "</a>";
  std::string tmp;
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_xml::parse(deepXml.data(), deepXml.size(), nullptr, 0ULL, b, c, l);
        }, tmp) == OFSN_FORMAT_XML_ERR_XML_DEPTH_EXCEEDED,
        "format_xml::parse rejects depth 65");
}

void testFormatTomlIni() {
  std::string jsonOut;
  const std::string toml =
      "title = \"OFSL\"\n"
      "hex = 0x10_ff\n"
      "flag = true\n"
      "dt = 2026-12-25T16:30:00Z\n"
      "[db]\n"
      "host = '127.0.0.1'\n"
      "ports = [5432, 5433]\n"
      "inline = { a = 1, b = \"ok\" }\n"
      "[[nodes]]\n"
      "id = 1\n"
      "[[nodes]]\n"
      "id = 2\n";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_toml_ini::parseToml(toml.data(), toml.size(), nullptr, 0ULL, b, c, l);
        }, jsonOut) == OFSN_OK,
        "format_toml_ini::parseToml valid v1.0 ok");
  check(jsonOut.find("\"hex\":4351") != std::string::npos && jsonOut.find("\"nodes\":[{\"id\":1},{\"id\":2}]") != std::string::npos,
        "format_toml_ini::parseToml decoded hex & array-of-tables");

  // 重复键拒绝 + 脱敏错误不回显原始值
  const std::string dupToml = "secret = \"TOP_SECRET_VALUE_999\"\nsecret = \"ANOTHER_SECRET\"\n";
  std::string valRes;
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_toml_ini::parseToml(dupToml.data(), dupToml.size(), nullptr, 0ULL, b, c, l);
        }, valRes) == OFSN_FORMAT_TOML_INI_ERR_TOML_DUPLICATE_KEY,
        "format_toml_ini::parseToml rejects duplicate key");
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_toml_ini::validateToml(dupToml.data(), dupToml.size(), nullptr, 0ULL, b, c, l);
        }, valRes) == OFSN_OK &&
            valRes.find("TOML_DUPLICATE_KEY") != std::string::npos &&
            valRes.find("TOP_SECRET_VALUE_999") == std::string::npos &&
            valRes.find("ANOTHER_SECRET") == std::string::npos,
        "format_toml_ini::validateToml redacts raw values in error messages");

  // 65 层嵌套内联表拒绝
  std::string deepToml = "x = ";
  for (int i = 0; i < 65; ++i) deepToml += "{a=";
  deepToml += "1";
  for (int i = 0; i < 65; ++i) deepToml += "}";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_toml_ini::parseToml(deepToml.data(), deepToml.size(), nullptr, 0ULL, b, c, l);
        }, valRes) == OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED,
        "format_toml_ini::parseToml rejects depth 65");
  ofsl_test_regressions::runCsvXmlTomlRegressions(check, [](auto&& fn, std::string& o) { return callTextOut(fn, o); });

  // INI 正常 + 重复键 + 控制符注入拒绝
  const std::string ini = "; comment\n[sec]\nk1 = \"v1\"\nk2 = plain\n";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_toml_ini::parseIni(ini.data(), ini.size(), nullptr, 0ULL, b, c, l);
        }, jsonOut) == OFSN_OK && jsonOut == "{\"sec\":{\"k1\":\"v1\",\"k2\":\"plain\"}}",
        "format_toml_ini::parseIni valid ok");
  const std::string dupIni = "[s]\na=1\na=2\n";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_toml_ini::parseIni(dupIni.data(), dupIni.size(), nullptr, 0ULL, b, c, l);
        }, valRes) == OFSN_FORMAT_TOML_INI_ERR_INI_DUPLICATE_KEY,
        "format_toml_ini::parseIni rejects duplicate key");
  const std::string ctrlIni = "[s]\na=1\rb=2\n";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_toml_ini::parseIni(ctrlIni.data(), ctrlIni.size(), nullptr, 0ULL, b, c, l);
        }, valRes) == OFSN_FORMAT_TOML_INI_ERR_INI_CONTROL_CHAR_FORBIDDEN,
        "format_toml_ini::parseIni rejects bare CR injection");
}

void testFormatCborAndMsgpack() {
  // CBOR encode -> decode 往返
  const std::string sampleJson = "{\"a\":-7,\"b\":[true,false,null,3.5],\"c\":\"OFSL\"}";
  std::vector<std::uint8_t> cborBytes;
  check(callBytesOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_cbor::encode(sampleJson.data(), sampleJson.size(), b, c, l);
        }, cborBytes) == OFSN_OK && !cborBytes.empty(),
        "format_cbor::encode ok");
  std::string cborDecoded;
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_cbor::decode(cborBytes.data(), cborBytes.size(), nullptr, 0ULL, b, c, l);
        }, cborDecoded) == OFSN_OK && cborDecoded == sampleJson,
        "format_cbor::decode roundtrip exact match");

  // CBOR validate consumedBytes 必须编码为字符串（uint64 Canonical JSON 对齐）
  std::string cborVal;
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_cbor::validate(cborBytes.data(), cborBytes.size(), nullptr, 0ULL, b, c, l);
        }, cborVal) == OFSN_OK && cborVal.find("\"consumedBytes\":\"") != std::string::npos &&
            cborVal.find("\"valid\":true") != std::string::npos,
        "format_cbor::validate encodes uint64 consumedBytes as string");

  // CBOR 伪造 uint64 长度 0x5b ffffffffffffffff 阻断 OOM
  const std::uint8_t forgedCbor[] = {0x5b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x41};
  std::string tmp;
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_cbor::decode(forgedCbor, sizeof(forgedCbor), nullptr, 0ULL, b, c, l);
        }, tmp) == OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED,
        "format_cbor::decode blocks forged uint64 bstr OOM");

  // CBOR WebAuthn extractAttestationEnvelope（含 authData 内嵌 COSE 公钥）
  std::vector<std::uint8_t> authData(37, 0x11);
  authData[32] = 0x41;  // UP | AT flags
  for (int i = 0; i < 16; ++i) authData.push_back(0x22);  // AAGUID
  authData.push_back(0x00);
  authData.push_back(0x02);  // credIdLen = 2
  authData.push_back(0xAA);
  authData.push_back(0xBB);
  // COSE Key CBOR map: {1: 2, 3: -7} -> a2 01 02 03 26
  const std::uint8_t coseKey[] = {0xa2, 0x01, 0x02, 0x03, 0x26};
  authData.insert(authData.end(), coseKey, coseKey + sizeof(coseKey));

  std::vector<std::uint8_t> attObj;
  const auto pushText = [&](const char* s) {
    const std::size_t n = std::strlen(s);
    attObj.push_back(static_cast<std::uint8_t>(0x60U | n));
    attObj.insert(attObj.end(), reinterpret_cast<const std::uint8_t*>(s), reinterpret_cast<const std::uint8_t*>(s) + n);
  };
  attObj.push_back(0xa3);
  pushText("fmt"); pushText("packed");
  pushText("authData");
  attObj.push_back(0x58); attObj.push_back(static_cast<std::uint8_t>(authData.size()));
  attObj.insert(attObj.end(), authData.begin(), authData.end());
  pushText("attStmt");
  attObj.push_back(0xa3);
  pushText("alg"); attObj.push_back(0x26);  // -7
  pushText("sig"); attObj.push_back(0x44); attObj.push_back(0xde); attObj.push_back(0xad); attObj.push_back(0xbe); attObj.push_back(0xef);
  pushText("x5c"); attObj.push_back(0x81); attObj.push_back(0x43); attObj.push_back(0x30); attObj.push_back(0x82); attObj.push_back(0x01);

  std::string envJson;
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_cbor::extractAttestationEnvelope(attObj.data(), attObj.size(), b, c, l);
        }, envJson) == OFSN_OK,
        "format_cbor::extractAttestationEnvelope ok");
  check(envJson.find("\"fmt\":\"packed\"") != std::string::npos &&
            envJson.find("\"alg\":-7") != std::string::npos &&
            envJson.find("\"signatureHex\":\"deadbeef\"") != std::string::npos &&
            envJson.find("\"credentialPublicKeyHex\":\"a201020326\"") != std::string::npos &&
            envJson.find("\"x5cDerBase64List\":[\"MIIB\"]") != std::string::npos,
        "format_cbor::extractAttestationEnvelope extracts fmt/alg/sig/x5c/pubkey accurately");

  // CBOR 不定长数组在 allowIndefiniteLength=false 时拒绝，在 true 时正常解码
  const std::uint8_t indefCbor[] = {0x9f, 0x01, 0x02, 0xff};
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_cbor::decode(indefCbor, sizeof(indefCbor), nullptr, 0ULL, b, c, l);
        }, tmp) == OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR,
        "format_cbor::decode rejects indefinite array by default");
  const std::string indefOpt = "{\"allowIndefiniteLength\":true,\"maxBytes\":null,\"maxDepth\":null,\"maxNodes\":null}";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_cbor::decode(
              indefCbor, sizeof(indefCbor), reinterpret_cast<const std::uint8_t*>(indefOpt.data()), indefOpt.size(), b, c, l);
        }, tmp) == OFSN_OK && tmp == "[1,2]",
        "format_cbor::decode allows indefinite array when enabled");

  // MessagePack encode -> decode 往返 + 伪造 array32 0xffffffff 防 OOM
  std::vector<std::uint8_t> mpBytes;
  check(callBytesOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_msgpack::encode(sampleJson.data(), sampleJson.size(), b, c, l);
        }, mpBytes) == OFSN_OK && !mpBytes.empty(),
        "format_msgpack::encode ok");
  std::string mpDecoded;
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_msgpack::decode(mpBytes.data(), mpBytes.size(), nullptr, 0ULL, b, c, l);
        }, mpDecoded) == OFSN_OK && mpDecoded == sampleJson,
        "format_msgpack::decode roundtrip exact match");
  const std::uint8_t forgedMp[] = {0xdd, 0xff, 0xff, 0xff, 0xff, 0x01};
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_msgpack::decode(forgedMp, sizeof(forgedMp), nullptr, 0ULL, b, c, l);
        }, tmp) == OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED,
        "format_msgpack::decode blocks forged array32 OOM");
}

ofsl::ofstd::CanonicalJsonValue makeLayeredSource(
    const char* name, int kind, const std::string& raw, int priority,
    bool optional, const char* envPrefix = nullptr, const char* nestedDelim = nullptr) {
  auto obj = ofsl::ofstd::CanonicalJsonValue::emptyObject();
  ofsl::ofstd::ByteStorage bytes(
      reinterpret_cast<const std::uint8_t*>(raw.data()),
      reinterpret_cast<const std::uint8_t*>(raw.data()) + raw.size());
  obj.setMember("data", ofsl::ofstd::CanonicalJsonValue::bytes(std::move(bytes)));
  obj.setMember("envPrefix", envPrefix ? ofsl::ofstd::CanonicalJsonValue::text(envPrefix) : ofsl::ofstd::CanonicalJsonValue{});
  obj.setMember("kind", ofsl::ofstd::CanonicalJsonValue::signedInteger(kind));
  obj.setMember("name", ofsl::ofstd::CanonicalJsonValue::text(name));
  obj.setMember("nestedDelimiter", nestedDelim ? ofsl::ofstd::CanonicalJsonValue::text(nestedDelim) : ofsl::ofstd::CanonicalJsonValue{});
  obj.setMember("optional", ofsl::ofstd::CanonicalJsonValue::boolean(optional));
  obj.setMember("priority", ofsl::ofstd::CanonicalJsonValue::signedInteger(priority));
  return obj;
}

void testConfigLayeredAndConcurrency() {
  using namespace ofsl::config;
  ofsn_config_t* cfg = nullptr;
  check(create(&cfg) == OFSN_OK && cfg != nullptr, "config create ok");

  auto arr = ofsl::ofstd::CanonicalJsonValue::emptyArray();
  arr.pushElement(makeLayeredSource("env-override", 2, "OTHER_X=1\nAPP_DB__HOST=prod.db\nAPP_FEATURE__MODE=strict\n", 30, false, "APP_", "__"));
  arr.pushElement(makeLayeredSource("base-json", 1, "{\"db\":{\"host\":\"localhost\",\"port\":5432},\"keep\":true}", 10, false));
  arr.pushElement(makeLayeredSource("flat-props", 3, "db.host = staging.db\ndb.pool = 16\n", 20, false));
  arr.pushElement(makeLayeredSource("empty-opt", 1, "", 5, true));

  check(replaceLayered(std::chrono::steady_clock::now(), cfg, arr, 512ULL) == OFSN_OK,
        "config replaceLayered 3-source merge ok");

  std::string strVal;
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return getString(cfg, "db.host", 7ULL, b, c, l);
        }, strVal) == OFSN_OK && strVal == "prod.db",
        "config layered highest priority ENV overrides host");
  double port = 0.0;
  check(getNumber(cfg, "db.port", 7ULL, &port) == OFSN_OK && port == 5432.0,
        "config layered deep merge preserves base json db.port");
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return getString(cfg, "db.pool", 7ULL, b, c, l);
        }, strVal) == OFSN_OK && strVal == "16",
        "config layered flat properties db.pool merged");

  std::string originJson;
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return getValueSource(cfg, "/db/host", 8ULL, b, c, l);
        }, originJson) == OFSN_OK &&
            originJson == "{\"found\":true,\"kind\":2,\"priority\":30,\"sourceName\":\"env-override\"}",
        "config getValueSource traces /db/host to env-override");
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return getValueSource(cfg, "/db/port", 8ULL, b, c, l);
        }, originJson) == OFSN_OK &&
            originJson == "{\"found\":true,\"kind\":1,\"priority\":10,\"sourceName\":\"base-json\"}",
        "config getValueSource traces /db/port to base-json");
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return getValueSource(cfg, "/missing", 8ULL, b, c, l);
        }, originJson) == OFSN_OK &&
            originJson == "{\"found\":false,\"kind\":1,\"priority\":0,\"sourceName\":\"\"}",
        "config getValueSource reports not found cleanly");

  // 拒绝 ENV 重复键与裸 CR 注入
  auto badArr = ofsl::ofstd::CanonicalJsonValue::emptyArray();
  badArr.pushElement(makeLayeredSource("dup-env", 2, "APP_A=1\nAPP_A=2\n", 10, false, "APP_", "__"));
  check(replaceLayered(std::chrono::steady_clock::now(), cfg, badArr, 64ULL) == OFSN_ERR_INVALID_ARG,
        "config replaceLayered rejects duplicate env keys");

  // 严格初始化后再并发 1200 次热替换 + 4 个并发读线程（单次充足缓冲原子读），断言 0 错误 / 0 撕裂 / 0 UAF
  auto initHot = ofsl::ofstd::CanonicalJsonValue::emptyArray();
  initHot.pushElement(makeLayeredSource("hot-init", 1, "{\"gen\":\"init\"}", 10, false));
  check(replaceLayered(std::chrono::steady_clock::now(), cfg, initHot, 64ULL) == OFSN_OK,
        "config hot swap seed ok");
  std::atomic<bool> stop2{false};
  std::atomic<int> strictErrors{0};
  std::atomic<std::uint64_t> totalReads{0};
  std::vector<std::thread> readers2;
  for (int t = 0; t < 4; ++t) {
    readers2.emplace_back([&]() {
      std::uint8_t valBuf[128]{};
      std::uint8_t origBuf[256]{};
      while (!stop2.load(std::memory_order_relaxed)) {
        std::uint64_t vlen = 0ULL;
        if (getString(cfg, "gen", 3ULL, valBuf, sizeof(valBuf), &vlen) != OFSN_OK || vlen == 0ULL || vlen > 16ULL) {
          strictErrors.fetch_add(1, std::memory_order_relaxed);
        }
        std::uint64_t olen = 0ULL;
        if (getValueSource(cfg, "/gen", 4ULL, origBuf, sizeof(origBuf), &olen) != OFSN_OK ||
            std::string(reinterpret_cast<const char*>(origBuf), static_cast<std::size_t>(olen)).find("\"found\":true") == std::string::npos) {
          strictErrors.fetch_add(1, std::memory_order_relaxed);
        }
        totalReads.fetch_add(1, std::memory_order_relaxed);
      }
    });
  }
  for (int i = 0; i < 1200; ++i) {
    auto hot = ofsl::ofstd::CanonicalJsonValue::emptyArray();
    hot.pushElement(makeLayeredSource("hot-gen", 1, "{\"gen\":\"" + std::to_string(i) + "\"}", 10, false));
    if (replaceLayered(std::chrono::steady_clock::now(), cfg, hot, 64ULL) != OFSN_OK) {
      strictErrors.fetch_add(1, std::memory_order_relaxed);
    }
  }
  stop2.store(true, std::memory_order_relaxed);
  for (auto& th : readers2) th.join();
  check(strictErrors.load() == 0 && totalReads.load() > 0ULL,
        "config >=1200 concurrent hot swaps 0 errors / 0 UAF");
  check(dispose(cfg) == OFSN_OK, "config dispose ok");
  ofsl_test_regressions::runCborMsgpackConfigRegressions(
      check,
      [](auto&& fn, std::string& o) { return callTextOut(fn, o); },
      [](auto&& fn, std::vector<std::uint8_t>& o) { return callBytesOut(fn, o); },
      [](const char* n, int k, const std::string& r, int p, bool opt, const char* ep, const char* nd) {
        return makeLayeredSource(n, k, r, p, opt, ep, nd);
      });
}

void replayFuzzCorpora(const std::filesystem::path& fuzzRoot) {
  const char* parsers[] = {"xml", "html", "toml", "cbor", "msgpack"};
  std::uint64_t rng = 0x223001ULL;
  const auto nextRand = [&]() noexcept {
    rng ^= rng << 7U;
    rng ^= rng >> 9U;
    rng ^= rng << 8U;
    return rng;
  };
  int totalSamples = 0;
  for (const char* p : parsers) {
    const auto dir = fuzzRoot / p / "corpus";
    check(std::filesystem::exists(dir), "fuzz corpus directory exists");
    int count = 0;
    for (const auto& entry : std::filesystem::directory_iterator(dir)) {
      if (!entry.is_regular_file()) continue;
      std::ifstream ifs(entry.path(), std::ios::binary | std::ios::ate);
      const auto sz = static_cast<std::streamoff>(ifs.tellg());
      std::vector<std::uint8_t> raw(static_cast<std::size_t>(sz > 0 ? sz : 0));
      ifs.seekg(0, std::ios::beg);
      if (!raw.empty()) ifs.read(reinterpret_cast<char*>(raw.data()), sz);
      ++count;
      ++totalSamples;

      for (int iter = 0; iter < 17; ++iter) {
        std::vector<std::uint8_t> buf = raw;
        if (iter > 0 && !buf.empty()) {
          const std::size_t flips = 1U + static_cast<std::size_t>(nextRand() % 4U);
          for (std::size_t f = 0U; f < flips; ++f) {
            buf[static_cast<std::size_t>(nextRand() % buf.size())] ^=
                static_cast<std::uint8_t>(1U + (nextRand() % 255U));
          }
        }
        std::uint64_t outLen = 0ULL;
        std::uint8_t smallBuf[4096];
        if (std::strcmp(p, "xml") == 0) {
          static_cast<void>(ofsl::format_xml::validate(
              reinterpret_cast<const char*>(buf.data()), buf.size(), nullptr, 0ULL, smallBuf, sizeof(smallBuf), &outLen));
        } else if (std::strcmp(p, "html") == 0) {
          static_cast<void>(ofsl::format_html::sanitize(
              reinterpret_cast<const char*>(buf.data()), buf.size(), nullptr, 0ULL, smallBuf, sizeof(smallBuf), &outLen));
        } else if (std::strcmp(p, "toml") == 0) {
          static_cast<void>(ofsl::format_toml_ini::validateToml(
              reinterpret_cast<const char*>(buf.data()), buf.size(), nullptr, 0ULL, smallBuf, sizeof(smallBuf), &outLen));
        } else if (std::strcmp(p, "cbor") == 0) {
          static_cast<void>(ofsl::format_cbor::validate(
              buf.data(), buf.size(), nullptr, 0ULL, smallBuf, sizeof(smallBuf), &outLen));
          static_cast<void>(ofsl::format_cbor::extractAttestationEnvelope(
              buf.data(), buf.size(), smallBuf, sizeof(smallBuf), &outLen));
        } else if (std::strcmp(p, "msgpack") == 0) {
          static_cast<void>(ofsl::format_msgpack::validate(
              buf.data(), buf.size(), nullptr, 0ULL, smallBuf, sizeof(smallBuf), &outLen));
        }
      }
    }
    check(count >= 6, "each parser has >= 6 fuzz corpus seeds");
  }
  check(totalSamples >= 40, "all 5 parsers have >= 40 fuzz corpus seeds total");
}

}  // namespace

int main(int argc, char** argv) {
  testHtmlSanitizerAndFormatHtml();
  testFormatCsv();
  testFormatXml();
  testFormatTomlIni();
  testFormatCborAndMsgpack();
  testConfigLayeredAndConcurrency();
  if (argc >= 2) {
    replayFuzzCorpora(std::filesystem::path(argv[1]));
  }
  std::printf("FORMAT_WAVE1A_CORE checks=%d failures=%d\n", gChecks, gFailures);
  return gFailures == 0 ? 0 : 1;
}
