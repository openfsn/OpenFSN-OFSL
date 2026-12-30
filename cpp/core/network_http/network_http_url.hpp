// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_HTTP_NETWORK_HTTP_URL_HPP_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_HTTP_NETWORK_HTTP_URL_HPP_

// 双轨同源确定性 RFC 3986 URL 与 application/x-www-form-urlencoded Query 编解码核心。

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::network_http {

constexpr std::size_t kMaxUrlBytes = 65536U;
constexpr std::size_t kMaxQueryEntries = 4096U;

struct URLQueryEntry final {
  std::string key;
  std::string value;
};

struct URLParts final {
  std::string scheme;
  std::optional<std::string> username;
  std::optional<std::string> password;
  std::string host;
  std::optional<std::uint16_t> port;
  std::string path;
  std::optional<std::string> query;
  std::optional<std::string> fragment;
};

// 解析并规范化绝对 URL（RFC 3986）；无效输入抛 std::invalid_argument，超预算抛 std::bad_alloc。
[[nodiscard]] URLParts parseUrl(std::string_view input);

// 将结构化 URLParts 校验并规范化格式化为绝对 URL。
[[nodiscard]] std::string formatUrl(const URLParts& parts);

// 解析 URL query 字符串（兼容可选前导 '?'）；无效百分号或非法 UTF-8 抛 std::invalid_argument。
[[nodiscard]] std::vector<URLQueryEntry> parseUrlQuery(std::string_view query);

// 将有序键值对编码为 RFC 3986 percent-encoded 查询字符串（不含前导 '?'）。
[[nodiscard]] std::string formatUrlQuery(const std::vector<URLQueryEntry>& entries);

}  // namespace ofsl::network_http

#endif
