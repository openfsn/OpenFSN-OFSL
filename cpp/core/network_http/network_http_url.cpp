// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
// network_http 的旧 URL/Query 视图只投影共享纯语法叶子的结果。

#include "network_http_url.hpp"

#include "../uri/uri_syntax.hpp"

namespace ofsl::network_http {

static_assert(kMaxUrlBytes == ofsl::uri::detail::kMaxStringBytes, "旧 URL 字符串预算须与共享叶子一致");
static_assert(kMaxQueryEntries == ofsl::uri::detail::kMaxQueryEntries, "旧 Query 项数须与共享叶子一致");

URLParts parseUrl(std::string_view input) {
  const auto parsed = ofsl::uri::detail::parseHttpUrl(input);
  URLParts result;
  result.scheme = parsed.scheme;
  result.username = parsed.username;
  result.password = parsed.password;
  result.host = parsed.host;
  result.port = parsed.port;
  result.path = parsed.path;
  result.query = parsed.query;
  result.fragment = parsed.fragment;
  return result;
}

std::string formatUrl(const URLParts& parts) {
  ofsl::uri::detail::UrlView view;
  view.scheme = parts.scheme;
  view.username = parts.username;
  view.password = parts.password;
  view.host = parts.host;
  view.port = parts.port;
  view.path = parts.path;
  view.query = parts.query;
  view.fragment = parts.fragment;
  return ofsl::uri::detail::formatHttpUrl(view);
}

std::vector<URLQueryEntry> parseUrlQuery(std::string_view query) {
  const auto parsed = ofsl::uri::detail::parseFormQuery(query);
  std::vector<URLQueryEntry> result;
  result.reserve(parsed.size());
  for (const auto& entry : parsed) result.push_back({entry.key, entry.value});
  return result;
}

std::string formatUrlQuery(const std::vector<URLQueryEntry>& entries) {
  std::vector<ofsl::uri::detail::QueryEntryValue> view;
  view.reserve(entries.size());
  for (const auto& entry : entries) view.push_back({entry.key, entry.value});
  return ofsl::uri::detail::formatFormQuery(view);
}

}  // namespace ofsl::network_http
