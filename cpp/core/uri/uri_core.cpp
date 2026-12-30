// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
// URI、URL 与 FormQuery 的薄 Core 门面共享同一纯语法叶子。

#include "uri_core.hpp"

namespace ofsl::uri {

URIReference parseUri(std::string_view input) {
  return detail::parseUriReference(input);
}

std::string formatUri(const URIReference& reference) {
  return detail::formatUriReference(reference);
}

std::string resolveUri(std::string_view base, std::string_view reference) {
  return detail::resolveUri(base, reference);
}

std::string normalizeUri(std::string_view input) {
  return detail::normalizeUri(input);
}

URLParts parseUrl(std::string_view input) {
  return detail::parseHttpUrl(input);
}

std::string formatUrl(const URLParts& parts) {
  return detail::formatHttpUrl(parts);
}

std::vector<QueryEntry> parseFormQuery(std::string_view query) {
  return detail::parseFormQuery(query);
}

std::string formatFormQuery(const std::vector<QueryEntry>& entries) {
  return detail::formatFormQuery(entries);
}

}  // namespace ofsl::uri
