// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// 独审修复回归断言集：覆盖 HTML/CSV/XML/TOML/CBOR/MsgPack/Config 全部安全边界（拆分控体积 <= 39KB）。
#ifndef OPENFSN_OFSL_TESTS_FORMAT_PARSERS_AND_CONFIG_LAYERED_REGRESSIONS_HPP_
#define OPENFSN_OFSL_TESTS_FORMAT_PARSERS_AND_CONFIG_LAYERED_REGRESSIONS_HPP_

#include <chrono>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

namespace ofsl_test_regressions {

template <typename CheckFn, typename CallTextFn>
void runHtmlRegressions(CheckFn&& check, CallTextFn&& callTextOut) {
  std::string out;
  std::string valJson;
  // B2 + m7 回归：非 foreign 自闭合危险容器（<script/>/<iframe/>）必须进入 drop.active 丢弃子树。
  const std::string selfCloseScript = "<script/><a href=\"https://evil.example\">x</a></script>";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_html::sanitize(selfCloseScript.data(), selfCloseScript.size(), nullptr, 0ULL, b, c, l);
        }, out) == OFSN_OK && out.find("\"html\":\"\"") != std::string::npos,
        "B2: <script/> unconditionally drops subtree until </script>");
  const std::string selfCloseIframe = "<iframe/><iframe>hidden</iframe><p>keep</p>";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_html::sanitize(selfCloseIframe.data(), selfCloseIframe.size(), nullptr, 0ULL, b, c, l);
        }, out) == OFSN_OK && out.find("\"html\":\"<p>keep</p>\"") != std::string::npos,
        "B2: iframe rawtext drop does not nest and preserves following content");
  // foreign 命名空间内 <svg/> 自闭合不递增 drop.depth，避免吞噬后续正常文档。
  const std::string svgSelfClose = "<svg><svg/><circle/></svg><p>after</p>";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_html::sanitize(svgSelfClose.data(), svgSelfClose.size(), nullptr, 0ULL, b, c, l);
        }, out) == OFSN_OK && out.find("\"html\":\"<p>after</p>\"") != std::string::npos,
        "B2: self-closing <svg/> inside <svg> does not swallow trailing document");
  // 孤立闭合危险标签 validate("</script>") 必须报 safe:false + HTML_DANGEROUS_TAG。
  const std::string loneClose = "</script>";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_html::validate(loneClose.data(), loneClose.size(), nullptr, 0ULL, b, c, l);
        }, valJson) == OFSN_OK && valJson.find("\"safe\":false") != std::string::npos &&
            valJson.find("HTML_DANGEROUS_TAG") != std::string::npos,
        "B2: validate(\"</script>\") reports safe:false and HTML_DANGEROUS_TAG");
  // 注释/PI/闭合标签计入 maxNodes 上限。
  const std::string manyComments = "<!--1--><!--2--><!--3-->";
  const std::string lowNodeOpt = "{\"allowFormatting\":true,\"allowImages\":false,\"allowLinks\":true,\"allowTables\":true,\"maxDepth\":64,\"maxNodes\":2,\"maxOutputBytes\":null}";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_html::sanitize(manyComments.data(), manyComments.size(),
                                             reinterpret_cast<const std::uint8_t*>(lowNodeOpt.data()), lowNodeOpt.size(), b, c, l);
        }, out) == OFSN_FORMAT_HTML_ERR_HTML_NODE_LIMIT_EXCEEDED,
        "B2: comment/PI/close-tag lexical nodes count against maxNodes");
  // m7: 重复白名单属性去重保留首个有效值，且保持幂等。
  const std::string dupHref = "<a href=\"https://a.example\" href=\"https://b.example\" title=\"first\" title=\"second\">go</a>";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_html::sanitize(dupHref.data(), dupHref.size(), nullptr, 0ULL, b, c, l);
        }, out) == OFSN_OK &&
            out.find("https://a.example") != std::string::npos &&
            out.find("https://b.example") == std::string::npos &&
            out.find("title=\\\"first\\\"") != std::string::npos &&
            out.find("second") == std::string::npos,
        "m7: duplicate whitelisted attributes keep first valid value only");
}

template <typename CheckFn, typename CallTextFn>
void runCsvXmlTomlRegressions(CheckFn&& check, CallTextFn&& callTextOut) {
  std::string out;
  // B4 回归：前导控制字符（\n/\v/\f）与 UTF-8 BOM + 公式触发符均强制转义。
  const std::string extraTriggers[] = {"\n=1+1", "\xEF\xBB\xBF=1+1", "\xEF\xBB\xBF  +cmd", "\vnote", "\fnote"};
  for (const auto& t : extraTriggers) {
    std::string esc;
    check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
            return ofsl::format_csv::escapeFormula(t.data(), t.size(), b, c, l);
          }, esc) == OFSN_OK && !esc.empty() && esc[0] == '\'',
          "B4: escapeFormula escapes BOM/LF/VT/FF formula injection payloads");
  }
  // B3 回归：稀疏对象数组展开超 kCsvHardMaxCells（1000 列 x 1100 行 = 1.1M cells）拒绝 OOM。
  std::string bombJson = "[";
  for (int i = 0; i < 1000; ++i) {
    if (i > 0) bombJson += ",";
    bombJson += "{\"k" + std::to_string(i) + "\":1}";
  }
  for (int i = 0; i < 100; ++i) bombJson += ",{}";
  bombJson += "]";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_csv::stringify(bombJson.data(), bombJson.size(), nullptr, 0ULL, b, c, l);
        }, out) == OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED,
        "B3: stringify array-of-objects blocks cell-count explosion OOM");
  // m6 回归：超表头列自动生成 _colN 避开既有表头重名。
  const std::string opt = "{\"delimiter\":null,\"hasHeader\":true,\"maxColumns\":null,\"maxFieldBytes\":null,\"maxRows\":null,\"quote\":null,\"strictCrlf\":true}";
  const std::string extraColCsv = "a,_col2\r\n1,2,3,4\r\n";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_csv::parse(extraColCsv.data(), extraColCsv.size(),
                                         reinterpret_cast<const std::uint8_t*>(opt.data()), opt.size(), b, c, l);
        }, out) == OFSN_OK &&
            out.find("\\\"_col2\\\":\\\"2\\\"") != std::string::npos &&
            out.find("\\\"_col3\\\":\\\"3\\\"") != std::string::npos &&
            out.find("\\\"_col4\\\":\\\"4\\\"") != std::string::npos,
        "m6: extra CSV columns avoid colliding with existing _colN header");
  // m3 回归：XML stringify 拒绝 \b/\f 非法 XML 控制符及重复属性键。
  const std::string badXmlCtrl = "{\"name\":\"r\",\"text\":\"a\\bb\"}";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_xml::stringify(badXmlCtrl.data(), badXmlCtrl.size(), nullptr, 0ULL, b, c, l);
        }, out) == OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR,
        "m3: format_xml::stringify rejects \\b control character");
  const std::string badXmlDupAttr = "{\"name\":\"r\",\"attributes\":{\"a\":\"1\",\"a\":\"2\"}}";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_xml::stringify(badXmlDupAttr.data(), badXmlDupAttr.size(), nullptr, 0ULL, b, c, l);
        }, out) == OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR,
        "m3: format_xml::stringify rejects duplicate attribute keys");
  // B5 + m5 回归：TOML 嵌套表数组按真实 DOM 容器层数（+2/层）超 64 即拒，且 # 注释拒非法控制符。
  std::string deepAot;
  std::string path;
  for (int i = 1; i <= 35; ++i) {
    if (i > 1) path += ".";
    path += "k" + std::to_string(i);
    deepAot += "[[" + path + "]]\n";
  }
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_toml_ini::parseToml(deepAot.data(), deepAot.size(), nullptr, 0ULL, b, c, l);
        }, out) == OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED,
        "B5: parseToml rejects nested array-of-tables exceeding 64 DOM depth");
  const std::string badCommentToml = "a = 1 # bad\x01" "ctrl\n";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_toml_ini::parseToml(badCommentToml.data(), badCommentToml.size(), nullptr, 0ULL, b, c, l);
        }, out) == OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR,
        "m5: parseToml rejects disallowed control character in # comment");
}

template <typename CheckFn, typename CallTextFn, typename CallBytesFn, typename MakeSourceFn>
void runCborMsgpackConfigRegressions(
    CheckFn&& check, CallTextFn&& callTextOut, CallBytesFn&& callBytesOut, MakeSourceFn&& makeLayeredSource) {
  std::string tmp;
  std::vector<std::uint8_t> binOut;
  // M4 + m4 回归：CBOR & MsgPack 跨类型 Map 键冲突、CBOR tag+container 叠加深度、空容器深度 65 与 Ext maxBytes。
  const std::uint8_t cborCrossDup[] = {0xa2, 0x01, 0x61, 'a', 0x61, '1', 0x61, 'b'};
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_cbor::decode(cborCrossDup, sizeof(cborCrossDup), nullptr, 0ULL, b, c, l);
        }, tmp) == OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR,
        "m4: CBOR rejects cross-type duplicate JSON keys (1 vs \"1\")");
  std::vector<std::uint8_t> cborTagPlusArr(60, 0xc0);
  for (int i = 0; i < 5; ++i) cborTagPlusArr.push_back(0x81);
  cborTagPlusArr.push_back(0x00);
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_cbor::decode(cborTagPlusArr.data(), cborTagPlusArr.size(), nullptr, 0ULL, b, c, l);
        }, tmp) == OFSN_FORMAT_CBOR_ERR_CBOR_DEPTH_EXCEEDED,
        "m4: CBOR accounts for tag_depth + container depth <= max_depth");
  std::string deepEmptyJson(65, '[');
  deepEmptyJson.append(65, ']');
  check(callBytesOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_cbor::encode(deepEmptyJson.data(), deepEmptyJson.size(), b, c, l);
        }, binOut) == OFSN_FORMAT_CBOR_ERR_CBOR_DEPTH_EXCEEDED,
        "m4: CBOR encode rejects depth-65 empty array");
  const std::uint8_t mpCrossDup[] = {0x82, 0x01, 0xa1, 'a', 0xa1, '1', 0xa1, 'b'};
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_msgpack::decode(mpCrossDup, sizeof(mpCrossDup), nullptr, 0ULL, b, c, l);
        }, tmp) == OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR,
        "m4: MsgPack rejects cross-type duplicate JSON keys (1 vs \"1\")");
  check(callBytesOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_msgpack::encode(deepEmptyJson.data(), deepEmptyJson.size(), b, c, l);
        }, binOut) == OFSN_FORMAT_MSGPACK_ERR_MSGPACK_DEPTH_EXCEEDED,
        "m4: MsgPack encode rejects depth-65 empty array");
  const std::uint8_t mpFixExt4[] = {0xd6, 0x05, 0x01, 0x02, 0x03, 0x04};
  const std::string tinyMpOpt = "{\"maxBytes\":20,\"maxDepth\":null,\"maxNodes\":null}";
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsl::format_msgpack::decode(
              mpFixExt4, sizeof(mpFixExt4), reinterpret_cast<const std::uint8_t*>(tinyMpOpt.data()), tinyMpOpt.size(), b, c, l);
        }, tmp) == OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SIZE_LIMIT_EXCEEDED,
        "m4: MsgPack Ext JSON serialization enforces maxBytes budget");

  // B6 + m8 回归：Config 空源 replaceLayered + find("") 零崩溃，ENV 超深返 RESOURCE_EXHAUSTED，dispose 后句柄先校验。
  using namespace ofsl::config;
  ofsn_config_t* cfg = nullptr;
  check(create(&cfg) == OFSN_OK && cfg != nullptr, "B6: config create ok");
  auto emptyLayered = ofsl::ofstd::CanonicalJsonValue::emptyArray();
  check(replaceLayered(std::chrono::steady_clock::now(), cfg, emptyLayered, 2ULL) == OFSN_OK,
        "B6: replaceLayered accepts empty source list");
  check(callTextOut([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return find(cfg, "", 0ULL, b, c, l);
        }, tmp) == OFSN_OK && tmp.find("\"found\":true") != std::string::npos &&
            tmp.find("\"source\":\"\"") != std::string::npos,
        "B6: find(\"\") on empty layered snapshot does not dereference null source");
  std::string deepEnvKey = "APP_A";
  for (int i = 0; i < 65; ++i) deepEnvKey += "__B";
  deepEnvKey += "=1\n";
  auto deepEnvArr = ofsl::ofstd::CanonicalJsonValue::emptyArray();
  deepEnvArr.pushElement(makeLayeredSource("deep-env", 2, deepEnvKey, 10, false, "APP_", "__"));
  check(replaceLayered(std::chrono::steady_clock::now(), cfg, deepEnvArr, 512ULL) == OFSN_ERR_RESOURCE_EXHAUSTED,
        "m8: ENV exceeding maxDepth returns OFSN_ERR_RESOURCE_EXHAUSTED");
  check(dispose(cfg) == OFSN_OK, "B6: config dispose ok");
  check(replaceLayered(std::chrono::steady_clock::now(), cfg, ofsl::ofstd::CanonicalJsonValue::boolean(false), 1ULL) ==
            OFSN_ERR_NOT_INITIALIZED,
        "m8: replaceLayered validates handle before parsing request");
}

}  // namespace ofsl_test_regressions

#endif  // OPENFSN_OFSL_TESTS_FORMAT_PARSERS_AND_CONFIG_LAYERED_REGRESSIONS_HPP_
