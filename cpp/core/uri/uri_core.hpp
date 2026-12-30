// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
// Core 接口复用语法层的 URI、HTTP URL 与表单查询值类型。
#ifndef OPENFSN_OFSL_CPP_CORE_URI_URI_CORE_HPP_
#define OPENFSN_OFSL_CPP_CORE_URI_URI_CORE_HPP_

#include "uri_syntax.hpp"

#include <string>
#include <string_view>
#include <vector>

namespace ofsl::uri {

// 这些别名分别表示 URI 引用、HTTP URL 字段和表单查询键值项。
using URIReference = detail::UriReferenceValue;
using URLParts = detail::UrlView;
using QueryEntry = detail::QueryEntryValue;

// 将 URI 引用文本拆分为 URIReference 的各组成部分。
[[nodiscard]] URIReference parseUri(std::string_view input);
// 将 URIReference 的各组成部分按 URI 语法格式化为文本。
[[nodiscard]] std::string formatUri(const URIReference& reference);
// 将 reference 相对于 base 解析为 URI 文本。
[[nodiscard]] std::string resolveUri(std::string_view base, std::string_view reference);
// 规范化 URI 引用文本并返回结果。
[[nodiscard]] std::string normalizeUri(std::string_view input);

// 将 HTTP URL 文本解析为 URLParts 字段。
[[nodiscard]] URLParts parseUrl(std::string_view input);
// 将 URLParts 字段格式化为 HTTP URL 文本。
[[nodiscard]] std::string formatUrl(const URLParts& parts);
// 将表单查询串解析为键值项列表。
[[nodiscard]] std::vector<QueryEntry> parseFormQuery(std::string_view query);
// 将键值项列表编码为表单查询串。
[[nodiscard]] std::string formatFormQuery(const std::vector<QueryEntry>& entries);

}  // namespace ofsl::uri

#endif
