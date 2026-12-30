// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
#ifndef OPENFSN_OFSL_TESTS_NETWORK_HTTP_NATIVE_URL_DIFFERENTIAL_FIXTURE_HPP_
#define OPENFSN_OFSL_TESTS_NETWORK_HTTP_NATIVE_URL_DIFFERENTIAL_FIXTURE_HPP_

// Native HTTP URL/Query 全边界测试与 vendored libcurl CURLU 真实差分对齐校验。

#include "network_http_core.h"
#include "network_http_url.hpp"
#include "ofsn_network_http.h"

#if defined(OFSL_HTTP_TEST_HAS_LIBCURL)
#include <curl/curl.h>
#endif

#include <cstddef>
#include <cstdint>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::network_http::test {

inline void assertUrlCheck(bool condition, const std::string& message) {
  if (!condition) {
    throw std::runtime_error("URL 验收失败: " + message);
  }
}

#if defined(OFSL_HTTP_TEST_HAS_LIBCURL)
inline std::optional<std::string> curlUrlPart(CURLU* handle, CURLUPart part, unsigned int flags = 0U) {
  char* value = nullptr;
  const CURLUcode rc = curl_url_get(handle, part, &value, flags);
  if (rc == CURLUE_OK && value != nullptr) {
    std::string out(value);
    curl_free(value);
    return out;
  }
  if (rc == CURLUE_NO_SCHEME || rc == CURLUE_NO_USER || rc == CURLUE_NO_PASSWORD
      || rc == CURLUE_NO_HOST || rc == CURLUE_NO_PORT || rc == CURLUE_NO_QUERY
      || rc == CURLUE_NO_FRAGMENT) {
    return std::nullopt;
  }
  throw std::runtime_error("libcurl curl_url_get 意外错误码: " + std::to_string(static_cast<int>(rc)));
}

inline void verifySingleUrlAgainstLibcurl(std::string_view rawUrl) {
  const URLParts ours = parseUrl(rawUrl);

  CURLU* handle = curl_url();
  assertUrlCheck(handle != nullptr, "curl_url() 返回空句柄");
  struct Guard final {
    CURLU* ptr;
    ~Guard() noexcept { curl_url_cleanup(ptr); }
  } guard{handle};

  const std::string owned(rawUrl);
  const CURLUcode setRc = curl_url_set(handle, CURLUPART_URL, owned.c_str(), 0U);
  assertUrlCheck(setRc == CURLUE_OK, "libcurl 拒绝合法样本: " + owned);

  const auto curlScheme = curlUrlPart(handle, CURLUPART_SCHEME);
  const auto curlUser = curlUrlPart(handle, CURLUPART_USER);
  const auto curlPassword = curlUrlPart(handle, CURLUPART_PASSWORD);
  const auto curlHost = curlUrlPart(handle, CURLUPART_HOST);
  const auto curlPort = curlUrlPart(handle, CURLUPART_PORT, CURLU_NO_DEFAULT_PORT);
  const auto curlPath = curlUrlPart(handle, CURLUPART_PATH);
  const auto curlQuery = curlUrlPart(handle, CURLUPART_QUERY);
  const auto curlFragment = curlUrlPart(handle, CURLUPART_FRAGMENT);

  assertUrlCheck(curlScheme.has_value() && *curlScheme == ours.scheme,
                 "scheme 与 libcurl 不一致: " + owned);
  assertUrlCheck(curlUser == ours.username,
                 "username 与 libcurl 不一致: " + owned);
  assertUrlCheck(curlPassword == ours.password,
                 "password 与 libcurl 不一致: " + owned);
  assertUrlCheck(curlHost.has_value(), "libcurl 未返回 host: " + owned);
  std::string curlHostLower = *curlHost;
  for (char& ch : curlHostLower) {
    if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
  }
  assertUrlCheck(curlHostLower == ours.host,
                 "host 与 libcurl 不一致: " + owned + " ours=" + ours.host
                 + " curl=" + *curlHost);
  const std::optional<std::string> ourPortText = ours.port.has_value()
      ? std::optional<std::string>(std::to_string(*ours.port))
      : std::nullopt;
  assertUrlCheck(curlPort == ourPortText,
                 "port 与 libcurl 不一致: " + owned);
  assertUrlCheck(curlPath.has_value() && *curlPath == ours.path,
                 "path 与 libcurl 不一致: " + owned + " ours=" + ours.path
                 + " curl=" + (curlPath ? *curlPath : "<null>"));
  assertUrlCheck(curlQuery == ours.query,
                 "query 与 libcurl 不一致: " + owned);
  assertUrlCheck(curlFragment == ours.fragment,
                 "fragment 与 libcurl 不一致: " + owned);
}
#endif

inline std::string callCAbiUrlFormat(std::string_view partsJson) {
  std::uint64_t required = 0U;
  const ofsn_status_t probe = ofsn_http_url_format(
      reinterpret_cast<const std::uint8_t*>(partsJson.data()),
      static_cast<std::uint64_t>(partsJson.size()),
      nullptr, 0U, &required);
  assertUrlCheck(probe == OFSN_ERR_BUFFER_TOO_SMALL && required > 0U, "url_format probe 失败");
  std::string out(static_cast<std::size_t>(required), '\0');
  const ofsn_status_t status = ofsn_http_url_format(
      reinterpret_cast<const std::uint8_t*>(partsJson.data()),
      static_cast<std::uint64_t>(partsJson.size()),
      reinterpret_cast<std::uint8_t*>(out.data()),
      required, &required);
  assertUrlCheck(status == OFSN_OK, "url_format 二阶段写入失败");
  out.resize(static_cast<std::size_t>(required));
  return out;
}

inline std::string callCAbiUrlParseJson(std::string_view input) {
  std::uint64_t required = 0U;
  const ofsn_status_t probe = ofsn_http_url_parse(
      input.data(), static_cast<std::uint64_t>(input.size()), nullptr, 0U, &required);
  assertUrlCheck(probe == OFSN_ERR_BUFFER_TOO_SMALL && required > 0U, "url_parse probe 失败");
  std::string out(static_cast<std::size_t>(required), '\0');
  const ofsn_status_t status = ofsn_http_url_parse(
      input.data(), static_cast<std::uint64_t>(input.size()),
      reinterpret_cast<std::uint8_t*>(out.data()),
      required, &required);
  assertUrlCheck(status == OFSN_OK, "url_parse 二阶段写入失败");
  out.resize(static_cast<std::size_t>(required));
  return out;
}

inline void verifyUrlAndQueryWithLibcurlDifferential() {
#if !defined(OFSL_HTTP_TEST_HAS_LIBCURL)
  throw std::runtime_error("Native HTTP 测试缺少 OFSL_HTTP_TEST_HAS_LIBCURL，无法完成 libcurl CURLU 差分校验");
#else
  const std::vector<std::string_view> differentialSamples = {
      "https://EXAMPLE.COM:443/a/b/../c/./d?k=1&b=two#sec",
      "http://example.com:80",
      "http://example.com:8080/api/v1/users/?active=true&tag=a%20b",
      "https://[::1]:8443/v1/chat?room=1#top",
      "wss://WS.Example.org:443/socket/./live/../stream",
      "ws://127.0.0.1:9001/ws?token=abc",
      "https://alice:s3cr3t@api.example.com/private/path?x=1",
      "https://example.com//",
      "https://example.com/a//",
      "https://example.com/a//.",
  };
  for (const std::string_view sample : differentialSamples) {
    verifySingleUrlAgainstLibcurl(sample);
    const URLParts parsed = parseUrl(sample);
    const std::string formatted = formatUrl(parsed);
    const URLParts reparsed = parseUrl(formatted);
    assertUrlCheck(reparsed.scheme == parsed.scheme
                       && reparsed.host == parsed.host
                       && reparsed.port == parsed.port
                       && reparsed.path == parsed.path
                       && reparsed.query == parsed.query
                       && reparsed.fragment == parsed.fragment,
                   "formatUrl -> parseUrl 幂等性失败: " + std::string(sample));
  }
#endif

  // C ABI 往返与安全负例校验
  const std::string parsedJson = callCAbiUrlParseJson("HTTPS://API.Example.COM:443/v1/../v2/items?a=1#frag");
  const std::string formattedBack = callCAbiUrlFormat(parsedJson);
  assertUrlCheck(formattedBack == "https://api.example.com/v2/items?a=1#frag",
                 "C ABI urlParse->urlFormat 规范化不匹配: " + formattedBack);

  const std::vector<std::string_view> invalidUrls = {
      "",
      "http://",
      "https://example.com:0/path",
      "https://example.com:70000/path",
      "https://example.com/bad\r\nHeader:1",
      "https://example.com/bad%2",
      "https://[::1/path",
      "https://[:::]",
      "https://[a:]/path",
      "https://[1:2:3:4:5:6:7:8:9]/path",
      "relative/path",
  };
  for (const std::string_view bad : invalidUrls) {
    std::uint64_t required = 0U;
    const ofsn_status_t st = ofsn_http_url_parse(
        bad.data(), static_cast<std::uint64_t>(bad.size()), nullptr, 0U, &required);
    assertUrlCheck(st == OFSN_ERR_INVALID_ARG, "未拒绝非法 URL: " + std::string(bad));
  }

  // P0 防回归：HTTPCore::normalizeRequest 必须继续拒绝大写 HTTPS:// 防止绕过 PAL 防降级重定向与 TLS 校验
  bool rejectedUppercaseHttp = false;
  try {
    (void)HTTPCore{}.normalizeRequest({"GET", "HTTPS://example.com/secret", std::nullopt});
  } catch (const std::invalid_argument&) {
    rejectedUppercaseHttp = true;
  }
  assertUrlCheck(rejectedUppercaseHttp, "HTTPCore::normalizeRequest 必须拒绝大写 HTTPS://");

  // 超 64KiB 预算返回 OFSN_ERR_RESOURCE_EXHAUSTED
  const std::string oversized = "https://example.com/" + std::string(70000U, 'a');
  std::uint64_t oversizedLen = 0U;
  assertUrlCheck(
      ofsn_http_url_parse(oversized.data(), static_cast<std::uint64_t>(oversized.size()),
                          nullptr, 0U, &oversizedLen) == OFSN_ERR_RESOURCE_EXHAUSTED,
      "超长 URL 必须返回 OFSN_ERR_RESOURCE_EXHAUSTED");

  // Query 编解码往返（含前导 '?'、'+' 空格、同名多值、中文 UTF-8）
  const auto entries = parseUrlQuery("?q=hello+world&tag=c%2B%2B&tag=%E4%B8%AD%E6%96%87&flag");
  assertUrlCheck(entries.size() == 4U, "query 条目数错误");
  assertUrlCheck(entries[0].key == "q" && entries[0].value == "hello world", "query + 解码错误");
  assertUrlCheck(entries[1].key == "tag" && entries[1].value == "c++", "query %2B 解码错误");
  assertUrlCheck(entries[2].key == "tag" && entries[2].value == "\xE4\xB8\xAD\xE6\x96\x87", "query UTF-8 解码错误");
  assertUrlCheck(entries[3].key == "flag" && entries[3].value.empty(), "query 无值键解析错误");

  const std::string encodedQuery = formatUrlQuery(entries);
  assertUrlCheck(encodedQuery == "q=hello%20world&tag=c%2B%2B&tag=%E4%B8%AD%E6%96%87&flag=",
                 "formatUrlQuery 编码不匹配: " + encodedQuery);

  // 非法 UTF-8 与截断百分号必须拒绝
  std::uint64_t badQueryLen = 0U;
  const std::string_view badUtf8Query = "a=%FF%FE";
  assertUrlCheck(
      ofsn_http_url_query_parse(badUtf8Query.data(), static_cast<std::uint64_t>(badUtf8Query.size()),
                                nullptr, 0U, &badQueryLen) == OFSN_ERR_INVALID_ARG,
      "非法 UTF-8 query 必须返回 OFSN_ERR_INVALID_ARG");
  const std::string_view truncatedPct = "a=%2";
  assertUrlCheck(
      ofsn_http_url_query_parse(truncatedPct.data(), static_cast<std::uint64_t>(truncatedPct.size()),
                                nullptr, 0U, &badQueryLen) == OFSN_ERR_INVALID_ARG,
      "截断百分号 query 必须返回 OFSN_ERR_INVALID_ARG");

  const std::string_view encodedNul = "q=%00";
  assertUrlCheck(
      ofsn_http_url_query_parse(encodedNul.data(), static_cast<std::uint64_t>(encodedNul.size()),
                                nullptr, 0U, &badQueryLen) == OFSN_ERR_INVALID_ARG,
      "解码为 NUL 的 query 值必须返回 OFSN_ERR_INVALID_ARG");

  // 旧 Query 允许 44,000 个 U+0001：canonical JSON 转义超过 256 KiB 输入载体限额，仍须完整成功。
  std::string expandedQuery = "q=";
  expandedQuery.append(44000U, '\x01');
  std::uint64_t expandedLength = 0U;
  const ofsn_status_t expandedProbe = ofsn_http_url_query_parse(
      expandedQuery.data(), static_cast<std::uint64_t>(expandedQuery.size()),
      nullptr, 0U, &expandedLength);
  assertUrlCheck(
      expandedProbe == OFSN_ERR_BUFFER_TOO_SMALL
          && expandedLength > 256ULL * 1024ULL
          && expandedLength < 512ULL * 1024ULL,
      "旧 Query 的 44,000 个 U+0001 载体须大于 256 KiB 且小于 512 KiB");

  std::vector<std::uint8_t> expandedOutput(static_cast<std::size_t>(expandedLength), 0xA5U);
  std::uint64_t shortLength = 0U;
  const ofsn_status_t shortWrite = ofsn_http_url_query_parse(
      expandedQuery.data(), static_cast<std::uint64_t>(expandedQuery.size()),
      expandedOutput.data(), expandedLength - 1U, &shortLength);
  assertUrlCheck(shortWrite == OFSN_ERR_BUFFER_TOO_SMALL && shortLength == expandedLength,
                 "旧 Query 短 buffer 须返回 BUFFER_TOO_SMALL 和完整所需长度");
  for (const std::uint8_t byte : expandedOutput) {
    assertUrlCheck(byte == 0xA5U, "旧 Query 短 buffer 不得部分写入");
  }

  const ofsn_status_t expandedWrite = ofsn_http_url_query_parse(
      expandedQuery.data(), static_cast<std::uint64_t>(expandedQuery.size()),
      expandedOutput.data(), expandedLength, &expandedLength);
  assertUrlCheck(expandedWrite == OFSN_OK, "旧 Query 大于 256 KiB 的 JSON 结果须可完整写入");
  const std::string expandedJson(
      expandedOutput.begin(), expandedOutput.begin() + static_cast<std::ptrdiff_t>(expandedLength));
  std::size_t escapedControls = 0U;
  for (std::size_t pos = 0U; (pos = expandedJson.find("\\u0001", pos)) != std::string::npos; pos += 6U) {
    ++escapedControls;
  }
  assertUrlCheck(escapedControls == 44000U, "旧 Query JSON 结果须保留全部 44,000 个控制字符");
}

}  // namespace ofsl::network_http::test

#endif
