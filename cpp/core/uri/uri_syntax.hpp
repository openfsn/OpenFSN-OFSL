// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
// URI/URL/FormQuery 共用的纯语法叶子；由 URI 与 HTTP 各自静态编入，不跨 unit 调用 C ABI。
#ifndef OPENFSN_OFSL_CPP_CORE_URI_URI_SYNTAX_HPP_
#define OPENFSN_OFSL_CPP_CORE_URI_URI_SYNTAX_HPP_

#include "../ofstd/ofstd_utf8.h"

#include <cstddef>
#include <cstdint>
#include <new>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::uri::detail {

inline constexpr std::size_t kMaxStringBytes = 64U * 1024U;
inline constexpr std::size_t kMaxQueryEntries = 4096U;
inline constexpr std::size_t kMaxStructuredInputBytes = 256U * 1024U;
inline constexpr std::size_t kMaxOutputCarrierBytes = 512U * 1024U;

struct UriReferenceValue final {
  std::optional<std::string> scheme;
  std::optional<std::string> authority;
  std::string path;
  std::optional<std::string> query;
  std::optional<std::string> fragment;
};

struct UrlView final {
  std::string scheme;
  std::optional<std::string> username;
  std::optional<std::string> password;
  std::string host;
  std::optional<std::uint16_t> port;
  std::string path;
  std::optional<std::string> query;
  std::optional<std::string> fragment;
};

struct QueryEntryValue final {
  std::string key;
  std::string value;
};

class UnsupportedUriError final : public std::runtime_error {
 public:
  explicit UnsupportedUriError(const std::string& message) : std::runtime_error(message) {}
};

struct RawReference final {
  bool hasScheme = false;
  bool hasAuthority = false;
  bool hasQuery = false;
  bool hasFragment = false;
  std::string_view scheme;
  std::string_view authority;
  std::string_view path;
  std::string_view query;
  std::string_view fragment;
};

[[nodiscard]] inline bool isAsciiAlpha(unsigned char ch) noexcept {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z');
}

[[nodiscard]] inline bool isAsciiDigit(unsigned char ch) noexcept {
  return ch >= '0' && ch <= '9';
}

[[nodiscard]] inline int hexDigitValue(unsigned char ch) noexcept {
  if (ch >= '0' && ch <= '9') return static_cast<int>(ch - '0');
  if (ch >= 'a' && ch <= 'f') return static_cast<int>(ch - 'a') + 10;
  if (ch >= 'A' && ch <= 'F') return static_cast<int>(ch - 'A') + 10;
  return -1;
}

[[nodiscard]] inline char toLowerAscii(unsigned char ch) noexcept {
  if (ch >= 'A' && ch <= 'Z') return static_cast<char>(ch - 'A' + 'a');
  return static_cast<char>(ch);
}

[[nodiscard]] inline char toUpperAscii(unsigned char ch) noexcept {
  if (ch >= 'a' && ch <= 'z') return static_cast<char>(ch - 'a' + 'A');
  return static_cast<char>(ch);
}

[[nodiscard]] inline bool isUnreservedChar(unsigned char ch) noexcept {
  return isAsciiAlpha(ch) || isAsciiDigit(ch) || ch == '-' || ch == '.' || ch == '_' || ch == '~';
}

[[nodiscard]] inline bool isSubDelimChar(unsigned char ch) noexcept {
  switch (ch) {
    case '!': case '$': case '&': case '\'': case '(': case ')':
    case '*': case '+': case ',': case ';': case '=':
      return true;
    default:
      return false;
  }
}

[[nodiscard]] inline bool isValidUtf8View(std::string_view text) noexcept {
  if (text.empty()) return true;
  try {
    struct ByteView final {
      const std::uint8_t* ptr;
      std::size_t len;
      [[nodiscard]] std::size_t size() const noexcept { return len; }
      [[nodiscard]] std::uint8_t operator[](std::size_t index) const noexcept { return ptr[index]; }
    };
    const ByteView view{reinterpret_cast<const std::uint8_t*>(text.data()), text.size()};
    ofsl::ofstd::validateUtf8(view, true);
    return true;
  } catch (...) {
    return false;
  }
}

inline void assertNoControlOrSpace(std::string_view text, const char* label) {
  for (const char ch : text) {
    const auto byte = static_cast<unsigned char>(ch);
    if (byte <= 0x20U || byte == 0x7FU) {
      throw std::invalid_argument(std::string(label) + " 包含非法空白或控制字符");
    }
  }
}

inline void assertValidPercentEncoding(std::string_view text, const char* label) {
  for (std::size_t i = 0U; i < text.size(); ++i) {
    if (text[i] != '%') continue;
    if (i + 2U >= text.size()
        || hexDigitValue(static_cast<unsigned char>(text[i + 1U])) < 0
        || hexDigitValue(static_cast<unsigned char>(text[i + 2U])) < 0) {
      throw std::invalid_argument(std::string(label) + " 包含非法百分号编码");
    }
    i += 2U;
  }
}

[[nodiscard]] inline bool isValidSchemeSyntax(std::string_view raw) noexcept {
  if (raw.empty() || !isAsciiAlpha(static_cast<unsigned char>(raw.front()))) return false;
  for (const char ch : raw) {
    const auto byte = static_cast<unsigned char>(ch);
    if (!isAsciiAlpha(byte) && !isAsciiDigit(byte) && byte != '+' && byte != '-' && byte != '.') {
      return false;
    }
  }
  return true;
}

[[nodiscard]] inline std::string normalizeScheme(std::string_view raw) {
  if (!isValidSchemeSyntax(raw)) throw std::invalid_argument("URL scheme 非法");
  std::string out;
  out.reserve(raw.size());
  for (const char ch : raw) out.push_back(toLowerAscii(static_cast<unsigned char>(ch)));
  return out;
}

[[nodiscard]] inline std::optional<std::uint16_t> defaultPortForScheme(std::string_view scheme) noexcept {
  if (scheme == "http" || scheme == "ws") return static_cast<std::uint16_t>(80U);
  if (scheme == "https" || scheme == "wss") return static_cast<std::uint16_t>(443U);
  return std::nullopt;
}

[[nodiscard]] inline std::optional<std::uint16_t> normalizePortValue(
    std::string_view scheme,
    std::optional<std::uint16_t> port) {
  if (!port.has_value()) return std::nullopt;
  if (*port == 0U) throw std::invalid_argument("URL port 不能为 0");
  const auto defaultPort = defaultPortForScheme(scheme);
  if (defaultPort.has_value() && *defaultPort == *port) return std::nullopt;
  return port;
}

[[nodiscard]] inline std::uint16_t parsePortDigits(std::string_view raw) {
  if (raw.empty() || raw.size() > 5U) throw std::invalid_argument("URL port 非法");
  std::uint32_t value = 0U;
  for (const char ch : raw) {
    const auto byte = static_cast<unsigned char>(ch);
    if (!isAsciiDigit(byte)) throw std::invalid_argument("URL port 必须为数字");
    value = value * 10U + static_cast<std::uint32_t>(byte - '0');
    if (value > 65535U) throw std::invalid_argument("URL port 超出 1..65535");
  }
  if (value == 0U) throw std::invalid_argument("URL port 不能为 0");
  return static_cast<std::uint16_t>(value);
}

[[nodiscard]] inline bool isValidIpv4Literal(std::string_view text) noexcept {
  int octets = 0;
  std::size_t pos = 0U;
  while (pos <= text.size()) {
    const std::size_t dot = text.find('.', pos);
    const std::string_view part = dot == std::string_view::npos
        ? text.substr(pos) : text.substr(pos, dot - pos);
    if (part.empty() || part.size() > 3U || (part.size() > 1U && part[0] == '0')) return false;
    unsigned int value = 0U;
    for (const char ch : part) {
      const auto byte = static_cast<unsigned char>(ch);
      if (!isAsciiDigit(byte)) return false;
      value = value * 10U + static_cast<unsigned int>(byte - '0');
    }
    if (value > 255U) return false;
    ++octets;
    if (dot == std::string_view::npos) break;
    pos = dot + 1U;
  }
  return octets == 4;
}

[[nodiscard]] inline bool isValidIpv6Groups(
    std::string_view side,
    int& groups,
    bool allowTrailingIpv4) noexcept {
  if (side.empty()) {
    groups = 0;
    return true;
  }
  groups = 0;
  std::size_t pos = 0U;
  while (pos <= side.size()) {
    const std::size_t colon = side.find(':', pos);
    const bool isLast = colon == std::string_view::npos;
    const std::string_view part = isLast ? side.substr(pos) : side.substr(pos, colon - pos);
    if (part.empty()) return false;
    if (isLast && allowTrailingIpv4 && part.find('.') != std::string_view::npos) {
      if (!isValidIpv4Literal(part)) return false;
      groups += 2;
      break;
    }
    if (part.size() > 4U) return false;
    for (const char ch : part) {
      if (hexDigitValue(static_cast<unsigned char>(ch)) < 0) return false;
    }
    ++groups;
    if (isLast) break;
    pos = colon + 1U;
  }
  return true;
}

[[nodiscard]] inline bool isValidIpv6Inner(std::string_view inner) noexcept {
  if (inner.empty()) return false;
  const std::size_t doubleColon = inner.find("::");
  if (doubleColon != std::string_view::npos) {
    if (inner.find("::", doubleColon + 2U) != std::string_view::npos) return false;
    const std::string_view left = inner.substr(0U, doubleColon);
    const std::string_view right = inner.substr(doubleColon + 2U);
    if ((!left.empty() && left.back() == ':') || (!right.empty() && right.front() == ':')) return false;
    int leftGroups = 0;
    int rightGroups = 0;
    if (!isValidIpv6Groups(left, leftGroups, false)) return false;
    if (!isValidIpv6Groups(right, rightGroups, true)) return false;
    return (leftGroups + rightGroups) < 8;
  }
  int groups = 0;
  return isValidIpv6Groups(inner, groups, true) && groups == 8;
}

[[nodiscard]] inline bool isValidIpvFuture(std::string_view inner) noexcept {
  if (inner.size() < 4U || (inner[0] != 'v' && inner[0] != 'V')) return false;
  const std::size_t dot = inner.find('.');
  if (dot <= 1U || dot + 1U >= inner.size()) return false;
  for (std::size_t i = 1U; i < dot; ++i) {
    if (hexDigitValue(static_cast<unsigned char>(inner[i])) < 0) return false;
  }
  for (std::size_t i = dot + 1U; i < inner.size(); ++i) {
    const auto byte = static_cast<unsigned char>(inner[i]);
    if (!isUnreservedChar(byte) && !isSubDelimChar(byte) && byte != ':') return false;
  }
  return true;
}

[[nodiscard]] inline std::string normalizeHost(std::string_view raw) {
  if (raw.empty()) throw std::invalid_argument("URL host 不能为空");
  assertNoControlOrSpace(raw, "URL host");
  if (raw.front() == '[') {
    if (raw.size() < 4U || raw.back() != ']') throw std::invalid_argument("URL IPv6 host 括号不完整");
    const std::string_view inner = raw.substr(1U, raw.size() - 2U);
    if (!isValidIpv6Inner(inner)) throw std::invalid_argument("URL IPv6 host 语法非法");
    std::string out;
    out.reserve(raw.size());
    out.push_back('[');
    for (const char ch : inner) out.push_back(toLowerAscii(static_cast<unsigned char>(ch)));
    out.push_back(']');
    return out;
  }

  assertValidPercentEncoding(raw, "URL host");
  std::string out;
  out.reserve(raw.size());
  for (const char ch : raw) {
    const auto byte = static_cast<unsigned char>(ch);
    if (!isUnreservedChar(byte) && !isSubDelimChar(byte) && byte != '%') {
      throw std::invalid_argument("URL host 包含非法字符");
    }
    out.push_back(toLowerAscii(byte));
  }
  return out;
}

inline void validateUserinfoPart(std::string_view part, const char* label) {
  assertNoControlOrSpace(part, label);
  assertValidPercentEncoding(part, label);
  for (const char ch : part) {
    const auto byte = static_cast<unsigned char>(ch);
    if (!isUnreservedChar(byte) && !isSubDelimChar(byte) && byte != '%') {
      throw std::invalid_argument(std::string(label) + " 包含非法字符");
    }
  }
}

inline void validatePathCharacters(std::string_view path) {
  assertNoControlOrSpace(path, "URL path");
  assertValidPercentEncoding(path, "URL path");
  for (const char ch : path) {
    const auto byte = static_cast<unsigned char>(ch);
    if (byte == '?' || byte == '#' || byte == '\\' || byte == '<' || byte == '>'
        || byte == '"' || byte == '{' || byte == '}' || byte == '|' || byte == '^' || byte == '`') {
      throw std::invalid_argument("URL path 包含非法字符");
    }
  }
}

[[nodiscard]] inline std::string removeDotSegments(std::string_view rawPath) {
  if (rawPath.empty()) return {};
  if (rawPath.front() != '/') {
    throw UnsupportedUriError("URI rootless path 的点段归一暂不支持");
  }

  // 一次扫描保留重复斜杠，避免对最多 64 KiB 的路径反复擦除前缀。
  std::vector<std::string_view> segments;
  bool trailingSlash = false;
  std::size_t position = 1U;
  while (position <= rawPath.size()) {
    const std::size_t nextSlash = rawPath.find('/', position);
    const bool hasSlash = nextSlash != std::string_view::npos;
    const std::string_view segment = hasSlash
        ? rawPath.substr(position, nextSlash - position)
        : rawPath.substr(position);

    if (segment == ".") {
      trailingSlash = true;
    } else if (segment == "..") {
      if (!segments.empty()) segments.pop_back();
      trailingSlash = true;
    } else if (segment.empty()) {
      if (hasSlash) {
        segments.push_back(segment);
        trailingSlash = false;
      } else {
        trailingSlash = true;
      }
    } else {
      segments.push_back(segment);
      trailingSlash = hasSlash && nextSlash + 1U == rawPath.size();
    }

    if (!hasSlash) break;
    position = nextSlash + 1U;
    if (position == rawPath.size()) {
      trailingSlash = true;
      break;
    }
  }

  std::string output;
  output.reserve(rawPath.size());
  for (const std::string_view segment : segments) {
    output.push_back('/');
    output.append(segment);
  }
  if (output.empty()) output.push_back('/');
  else if (trailingSlash) output.push_back('/');
  return output;
}

[[nodiscard]] inline std::string normalizeAbsolutePath(std::string_view rawPath) {
  if (rawPath.empty()) return "/";
  if (rawPath.front() != '/') throw std::invalid_argument("绝对 URL 的 path 必须以 '/' 开头");
  validatePathCharacters(rawPath);
  std::string normalized = removeDotSegments(rawPath);
  if (normalized.empty()) return "/";
  return normalized;
}

inline void validateQueryOrFragment(std::string_view text, const char* label) {
  assertNoControlOrSpace(text, label);
  assertValidPercentEncoding(text, label);
  for (const char ch : text) {
    const auto byte = static_cast<unsigned char>(ch);
    if (byte == '#' || byte == '\\' || byte == '<' || byte == '>' || byte == '"') {
      throw std::invalid_argument(std::string(label) + " 包含非法字符");
    }
  }
}

[[nodiscard]] inline bool isUriPchar(unsigned char byte) noexcept {
  return isUnreservedChar(byte) || isSubDelimChar(byte) || byte == ':' || byte == '@' || byte == '%';
}

inline void validateUriComponent(std::string_view text, const char* label, bool allowSlash, bool allowQuestion) {
  assertValidPercentEncoding(text, label);
  for (const char ch : text) {
    const auto byte = static_cast<unsigned char>(ch);
    if (byte >= 0x80U || byte <= 0x20U || byte == 0x7FU
        || (!isUriPchar(byte) && !(allowSlash && byte == '/') && !(allowQuestion && byte == '?'))) {
      throw std::invalid_argument(std::string(label) + " 含 RFC 3986 URI 不允许的字符");
    }
  }
}

inline void validateUriAuthority(std::string_view authority) {
  const std::size_t at = authority.find('@');
  std::string_view hostPort = authority;
  if (at != std::string_view::npos) {
    if (authority.find('@', at + 1U) != std::string_view::npos) {
      throw std::invalid_argument("URI authority 含多个未编码的 '@'");
    }
    validateUriComponent(authority.substr(0U, at), "URI userinfo", false, false);
    hostPort = authority.substr(at + 1U);
  }
  if (hostPort.empty()) return;

  std::string_view host;
  std::string_view port;
  bool hasPort = false;
  if (hostPort.front() == '[') {
    const std::size_t close = hostPort.find(']');
    if (close == std::string_view::npos) throw std::invalid_argument("URI IP-literal 缺少 ']'");
    const std::string_view inside = hostPort.substr(1U, close - 1U);
    if (!isValidIpv6Inner(inside) && !isValidIpvFuture(inside)) {
      throw std::invalid_argument("URI IP-literal 语法非法");
    }
    const std::string_view after = hostPort.substr(close + 1U);
    if (!after.empty()) {
      if (after.front() != ':') throw std::invalid_argument("URI IP-literal 后字符非法");
      hasPort = true;
      port = after.substr(1U);
    }
  } else {
    const std::size_t colon = hostPort.find(':');
    if (colon == std::string_view::npos) {
      host = hostPort;
    } else {
      if (hostPort.find(':', colon + 1U) != std::string_view::npos) {
        throw std::invalid_argument("URI IPv6 host 必须使用方括号");
      }
      host = hostPort.substr(0U, colon);
      port = hostPort.substr(colon + 1U);
      hasPort = true;
    }
    validateUriComponent(host, "URI reg-name", false, false);
  }
  if (hasPort) {
    for (const char ch : port) {
      if (!isAsciiDigit(static_cast<unsigned char>(ch))) {
        throw std::invalid_argument("URI port 必须为空或十进制数字");
      }
    }
  }
}

[[nodiscard]] inline RawReference scanReference(std::string_view input) {
  if (input.size() > kMaxStringBytes) throw std::bad_alloc();
  if (!isValidUtf8View(input)) throw std::invalid_argument("URI 输入不是合法 UTF-8");
  assertNoControlOrSpace(input, "URI");

  RawReference raw;
  std::string_view beforeFragment = input;
  const std::size_t fragmentPosition = input.find('#');
  if (fragmentPosition != std::string_view::npos) {
    raw.hasFragment = true;
    raw.fragment = input.substr(fragmentPosition + 1U);
    beforeFragment = input.substr(0U, fragmentPosition);
  }
  std::string_view hierarchyAndQuery = beforeFragment;
  const std::size_t queryPosition = beforeFragment.find('?');
  if (queryPosition != std::string_view::npos) {
    raw.hasQuery = true;
    raw.query = beforeFragment.substr(queryPosition + 1U);
    hierarchyAndQuery = beforeFragment.substr(0U, queryPosition);
  }

  std::string_view hierarchy = hierarchyAndQuery;
  const std::size_t colon = hierarchyAndQuery.find(':');
  const std::size_t slash = hierarchyAndQuery.find('/');
  if (colon != std::string_view::npos
      && (slash == std::string_view::npos || colon < slash)
      && isValidSchemeSyntax(hierarchyAndQuery.substr(0U, colon))) {
    raw.hasScheme = true;
    raw.scheme = hierarchyAndQuery.substr(0U, colon);
    hierarchy = hierarchyAndQuery.substr(colon + 1U);
  }

  if (hierarchy.size() >= 2U && hierarchy[0] == '/' && hierarchy[1] == '/') {
    raw.hasAuthority = true;
    const std::size_t authorityEnd = hierarchy.find('/', 2U);
    if (authorityEnd == std::string_view::npos) {
      raw.authority = hierarchy.substr(2U);
    } else {
      raw.authority = hierarchy.substr(2U, authorityEnd - 2U);
      raw.path = hierarchy.substr(authorityEnd);
    }
  } else {
    raw.path = hierarchy;
  }
  return raw;
}

[[nodiscard]] inline UriReferenceValue parseUriReference(std::string_view input) {
  const RawReference raw = scanReference(input);
  if (raw.hasScheme) {
    if (!isValidSchemeSyntax(raw.scheme)) throw std::invalid_argument("URI scheme 非法");
    if (!raw.hasAuthority && !raw.path.empty() && raw.path.front() != '/') {
      throw UnsupportedUriError("URI 带 scheme 的 rootless/opaque 形式暂不支持");
    }
  }
  if (raw.hasAuthority) validateUriAuthority(raw.authority);
  if (raw.hasAuthority && !raw.path.empty() && raw.path.front() != '/') {
    throw std::invalid_argument("含 authority 的 URI path 必须为空或以 '/' 开头");
  }
  validateUriComponent(raw.path, "URI path", true, false);
  if (!raw.hasScheme && !raw.hasAuthority) {
    const std::size_t firstSlash = raw.path.find('/');
    const std::string_view firstSegment = firstSlash == std::string_view::npos
        ? std::string_view(raw.path) : raw.path.substr(0U, firstSlash);
    if (firstSegment.find(':') != std::string_view::npos) {
      throw std::invalid_argument("URI path-noscheme 首段不得包含冒号");
    }
  }
  if (raw.hasQuery) validateUriComponent(raw.query, "URI query", true, true);
  if (raw.hasFragment) validateUriComponent(raw.fragment, "URI fragment", true, true);

  UriReferenceValue result;
  if (raw.hasScheme) result.scheme = std::string(raw.scheme);
  if (raw.hasAuthority) result.authority = std::string(raw.authority);
  result.path = std::string(raw.path);
  if (raw.hasQuery) result.query = std::string(raw.query);
  if (raw.hasFragment) result.fragment = std::string(raw.fragment);
  return result;
}

[[nodiscard]] inline std::string formatUriReference(const UriReferenceValue& reference) {
  if (reference.scheme.has_value()) {
    if (!isValidSchemeSyntax(*reference.scheme)) throw std::invalid_argument("URI scheme 非法");
    if (!reference.authority.has_value() && !reference.path.empty() && reference.path.front() != '/') {
      throw UnsupportedUriError("URI 带 scheme 的 rootless/opaque 形式暂不支持");
    }
  }
  if (reference.authority.has_value()) validateUriAuthority(*reference.authority);
  if (reference.authority.has_value() && !reference.path.empty() && reference.path.front() != '/') {
    throw std::invalid_argument("含 authority 的 URI path 必须为空或以 '/' 开头");
  }
  validateUriComponent(reference.path, "URI path", true, false);
  if (!reference.scheme.has_value() && !reference.authority.has_value()) {
    const std::size_t firstSlash = reference.path.find('/');
    const std::string_view firstSegment = firstSlash == std::string::npos
        ? std::string_view(reference.path) : std::string_view(reference.path).substr(0U, firstSlash);
    if (firstSegment.find(':') != std::string_view::npos) {
      throw std::invalid_argument("URI path-noscheme 首段不得包含冒号");
    }
  }
  if (reference.query.has_value()) validateUriComponent(*reference.query, "URI query", true, true);
  if (reference.fragment.has_value()) validateUriComponent(*reference.fragment, "URI fragment", true, true);

  std::string output;
  output.reserve(reference.path.size() + reference.scheme.value_or("").size() + 16U);
  if (reference.scheme.has_value()) {
    output.append(*reference.scheme);
    output.push_back(':');
  }
  if (reference.authority.has_value()) {
    output.append("//");
    output.append(*reference.authority);
  }
  output.append(reference.path);
  if (reference.query.has_value()) {
    output.push_back('?');
    output.append(*reference.query);
  }
  if (reference.fragment.has_value()) {
    output.push_back('#');
    output.append(*reference.fragment);
  }
  if (output.size() > kMaxStringBytes) throw std::bad_alloc();
  return output;
}

[[nodiscard]] inline std::string normalizePercentTriplets(std::string_view text) {
  std::string output;
  output.reserve(text.size());
  for (std::size_t i = 0U; i < text.size(); ++i) {
    if (text[i] != '%') {
      output.push_back(text[i]);
      continue;
    }
    output.push_back('%');
    output.push_back(toUpperAscii(static_cast<unsigned char>(text[i + 1U])));
    output.push_back(toUpperAscii(static_cast<unsigned char>(text[i + 2U])));
    i += 2U;
  }
  return output;
}

[[nodiscard]] inline std::string normalizeUri(std::string_view input) {
  UriReferenceValue reference = parseUriReference(input);
  if (reference.scheme.has_value()) {
    for (char& ch : *reference.scheme) ch = toLowerAscii(static_cast<unsigned char>(ch));
  }
  if (reference.authority.has_value()) reference.authority = normalizePercentTriplets(*reference.authority);
  reference.path = normalizePercentTriplets(reference.path);
  if (reference.query.has_value()) reference.query = normalizePercentTriplets(*reference.query);
  if (reference.fragment.has_value()) reference.fragment = normalizePercentTriplets(*reference.fragment);
  return formatUriReference(reference);
}

[[nodiscard]] inline std::string mergePaths(const UriReferenceValue& base, std::string_view referencePath) {
  if (base.authority.has_value() && base.path.empty()) {
    std::string output("/");
    output.append(referencePath);
    return output;
  }
  const std::size_t slash = base.path.rfind('/');
  if (slash == std::string::npos) return std::string(referencePath);
  std::string output = base.path.substr(0U, slash + 1U);
  output.append(referencePath);
  return output;
}

[[nodiscard]] inline std::string resolveUri(std::string_view baseInput, std::string_view referenceInput) {
  UriReferenceValue base = parseUriReference(baseInput);
  UriReferenceValue reference = parseUriReference(referenceInput);
  if (!base.scheme.has_value()) throw std::invalid_argument("URI resolve 基址必须是绝对 URI");

  UriReferenceValue target;
  if (reference.scheme.has_value()) {
    target = reference;
    target.path = removeDotSegments(reference.path);
  } else {
    target.scheme = base.scheme;
    if (reference.authority.has_value()) {
      target.authority = reference.authority;
      target.path = removeDotSegments(reference.path);
      target.query = reference.query;
    } else {
      target.authority = base.authority;
      if (reference.path.empty()) {
        target.path = base.path;
        target.query = reference.query.has_value() ? reference.query : base.query;
      } else {
        const std::string merged = reference.path.front() == '/'
            ? reference.path : mergePaths(base, reference.path);
        target.path = removeDotSegments(merged);
        target.query = reference.query;
      }
    }
    target.fragment = reference.fragment;
  }
  return formatUriReference(target);
}

[[nodiscard]] inline std::string decodeQueryComponent(std::string_view encoded) {
  std::string output;
  output.reserve(encoded.size());
  for (std::size_t i = 0U; i < encoded.size(); ++i) {
    const char ch = encoded[i];
    if (ch == '+') {
      output.push_back(' ');
    } else if (ch == '%') {
      if (i + 2U >= encoded.size()) throw std::invalid_argument("URL query 百分号编码被截断");
      const int high = hexDigitValue(static_cast<unsigned char>(encoded[i + 1U]));
      const int low = hexDigitValue(static_cast<unsigned char>(encoded[i + 2U]));
      if (high < 0 || low < 0) {
        throw std::invalid_argument("URL query 百分号编码包含非十六进制字符");
      }
      output.push_back(static_cast<char>((high << 4) | low));
      i += 2U;
    } else {
      output.push_back(ch);
    }
  }
  if (!isValidUtf8View(output)) throw std::invalid_argument("URL query 解码结果不是合法 UTF-8");
  return output;
}

inline void appendPercentEncoded(std::string& output, std::string_view raw) {
  static constexpr char kHex[] = "0123456789ABCDEF";
  for (const char ch : raw) {
    const auto byte = static_cast<unsigned char>(ch);
    if (isUnreservedChar(byte)) {
      output.push_back(ch);
    } else {
      output.push_back('%');
      output.push_back(kHex[(byte >> 4U) & 0x0FU]);
      output.push_back(kHex[byte & 0x0FU]);
    }
  }
}

[[nodiscard]] inline UrlView parseHttpUrl(std::string_view input) {
  if (input.empty()) throw std::invalid_argument("URL 输入为空或不是合法 UTF-8");
  const RawReference raw = scanReference(input);
  if (!raw.hasScheme || !raw.hasAuthority) throw std::invalid_argument("URL 缺少 scheme:// 前缀");

  UrlView result;
  result.scheme = normalizeScheme(raw.scheme);
  std::string_view hostPort = raw.authority;
  const std::size_t atPosition = raw.authority.rfind('@');
  if (atPosition != std::string_view::npos) {
    const std::string_view userInfo = raw.authority.substr(0U, atPosition);
    if (userInfo.find('@') != std::string_view::npos) {
      throw std::invalid_argument("URL userinfo 包含未编码的 '@'");
    }
    const std::size_t colonPosition = userInfo.find(':');
    if (colonPosition == std::string_view::npos) {
      validateUserinfoPart(userInfo, "URL username");
      result.username = std::string(userInfo);
    } else {
      const std::string_view user = userInfo.substr(0U, colonPosition);
      const std::string_view password = userInfo.substr(colonPosition + 1U);
      validateUserinfoPart(user, "URL username");
      validateUserinfoPart(password, "URL password");
      result.username = std::string(user);
      result.password = std::string(password);
    }
    hostPort = raw.authority.substr(atPosition + 1U);
  }
  if (hostPort.empty()) throw std::invalid_argument("URL host 不能为空");

  std::string_view rawHost;
  std::optional<std::uint16_t> parsedPort;
  if (hostPort.front() == '[') {
    const std::size_t closeBracket = hostPort.find(']');
    if (closeBracket == std::string_view::npos) throw std::invalid_argument("URL IPv6 host 缺少 ']'");
    rawHost = hostPort.substr(0U, closeBracket + 1U);
    const std::string_view afterBracket = hostPort.substr(closeBracket + 1U);
    if (!afterBracket.empty()) {
      if (afterBracket.front() != ':') throw std::invalid_argument("URL IPv6 host 后字符非法");
      const std::string_view portText = afterBracket.substr(1U);
      if (!portText.empty()) parsedPort = parsePortDigits(portText);
    }
  } else {
    const std::size_t colonPosition = hostPort.find(':');
    if (colonPosition != std::string_view::npos) {
      if (hostPort.find(':', colonPosition + 1U) != std::string_view::npos) {
        throw std::invalid_argument("URL host 包含多个未加括号的 ':'");
      }
      rawHost = hostPort.substr(0U, colonPosition);
      const std::string_view portText = hostPort.substr(colonPosition + 1U);
      if (!portText.empty()) parsedPort = parsePortDigits(portText);
    } else {
      rawHost = hostPort;
    }
  }
  result.host = normalizeHost(rawHost);
  result.port = normalizePortValue(result.scheme, parsedPort);
  result.path = normalizeAbsolutePath(raw.path);
  if (raw.hasQuery) {
    validateQueryOrFragment(raw.query, "URL query");
    result.query = std::string(raw.query);
  }
  if (raw.hasFragment) {
    validateQueryOrFragment(raw.fragment, "URL fragment");
    result.fragment = std::string(raw.fragment);
  }
  return result;
}

[[nodiscard]] inline std::string formatHttpUrl(const UrlView& parts) {
  const std::string scheme = normalizeScheme(parts.scheme);
  const std::string host = normalizeHost(parts.host);
  const std::optional<std::uint16_t> port = normalizePortValue(scheme, parts.port);
  if (parts.password.has_value() && !parts.username.has_value()) {
    throw std::invalid_argument("URL 存在 password 但缺少 username");
  }
  if (parts.username.has_value()) {
    if (!isValidUtf8View(*parts.username)) throw std::invalid_argument("URL username 不是合法 UTF-8");
    validateUserinfoPart(*parts.username, "URL username");
  }
  if (parts.password.has_value()) {
    if (!isValidUtf8View(*parts.password)) throw std::invalid_argument("URL password 不是合法 UTF-8");
    validateUserinfoPart(*parts.password, "URL password");
  }
  if (!isValidUtf8View(parts.path)) throw std::invalid_argument("URL path 不是合法 UTF-8");
  const std::string normalizedPath = normalizeAbsolutePath(parts.path);
  if (parts.query.has_value()) {
    if (!isValidUtf8View(*parts.query)) throw std::invalid_argument("URL query 不是合法 UTF-8");
    validateQueryOrFragment(*parts.query, "URL query");
  }
  if (parts.fragment.has_value()) {
    if (!isValidUtf8View(*parts.fragment)) throw std::invalid_argument("URL fragment 不是合法 UTF-8");
    validateQueryOrFragment(*parts.fragment, "URL fragment");
  }

  std::string output;
  output.reserve(scheme.size() + 3U + host.size() + normalizedPath.size() + 32U);
  output.append(scheme);
  output.append("://");
  if (parts.username.has_value()) {
    output.append(*parts.username);
    if (parts.password.has_value()) {
      output.push_back(':');
      output.append(*parts.password);
    }
    output.push_back('@');
  }
  output.append(host);
  if (port.has_value()) {
    output.push_back(':');
    output.append(std::to_string(*port));
  }
  output.append(normalizedPath);
  if (parts.query.has_value()) {
    output.push_back('?');
    output.append(*parts.query);
  }
  if (parts.fragment.has_value()) {
    output.push_back('#');
    output.append(*parts.fragment);
  }
  if (output.size() > kMaxStringBytes) throw std::bad_alloc();
  return output;
}

[[nodiscard]] inline std::vector<QueryEntryValue> parseFormQuery(std::string_view query) {
  if (query.size() > kMaxStringBytes) throw std::bad_alloc();
  if (!isValidUtf8View(query)) throw std::invalid_argument("URL query 不是合法 UTF-8");
  if (!query.empty() && query.front() == '?') query.remove_prefix(1U);
  std::vector<QueryEntryValue> entries;
  if (query.empty()) return entries;

  std::size_t pos = 0U;
  while (pos <= query.size()) {
    const std::size_t ampPosition = query.find('&', pos);
    const bool hasAmp = ampPosition != std::string_view::npos;
    const std::string_view pair = hasAmp ? query.substr(pos, ampPosition - pos) : query.substr(pos);
    if (!pair.empty()) {
      if (entries.size() >= kMaxQueryEntries) throw std::bad_alloc();
      const std::size_t equalsPosition = pair.find('=');
      if (equalsPosition == std::string_view::npos) {
        entries.push_back({decodeQueryComponent(pair), ""});
      } else {
        entries.push_back({decodeQueryComponent(pair.substr(0U, equalsPosition)),
                           decodeQueryComponent(pair.substr(equalsPosition + 1U))});
      }
    }
    if (!hasAmp) break;
    pos = ampPosition + 1U;
  }
  return entries;
}

[[nodiscard]] inline std::string formatFormQuery(const std::vector<QueryEntryValue>& entries) {
  if (entries.size() > kMaxQueryEntries) throw std::bad_alloc();
  std::string output;
  for (std::size_t i = 0U; i < entries.size(); ++i) {
    if (!isValidUtf8View(entries[i].key) || !isValidUtf8View(entries[i].value)) {
      throw std::invalid_argument("URL query 键值必须为合法 UTF-8");
    }
    if (entries[i].key.size() > kMaxStringBytes || entries[i].value.size() > kMaxStringBytes) {
      throw std::bad_alloc();
    }
    if (i > 0U) output.push_back('&');
    appendPercentEncoded(output, entries[i].key);
    output.push_back('=');
    appendPercentEncoded(output, entries[i].value);
    if (output.size() > kMaxStringBytes) throw std::bad_alloc();
  }
  return output;
}

}  // namespace ofsl::uri::detail

#endif
