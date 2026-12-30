#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_HTTP_COOKIE_SUPPORT_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_HTTP_COOKIE_SUPPORT_HPP_

// HTTP Provider Cookie、域名后缀校验与代理 URL 校验辅助函数。

#include "network_ascii.hpp"
#include "network_http_provider.hpp"

#include <curl/curl.h>

#include <algorithm>
#include <cctype>
#include <charconv>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::network::pal::detail {

[[nodiscard]] inline std::string_view trimAscii(std::string_view value) {
  while (!value.empty() && (value.front() == ' ' || value.front() == '\t')) value.remove_prefix(1);
  while (!value.empty() && (value.back() == ' ' || value.back() == '\t')) value.remove_suffix(1);
  return value;
}

[[nodiscard]] inline std::string lowerAscii(std::string value) {
  std::transform(value.begin(), value.end(), value.begin(), [](unsigned char character) {
    return static_cast<char>(std::tolower(character));
  });
  return value;
}

struct CookieTarget final {
  std::string host;
  std::string path;
  bool secure = false;
};

[[nodiscard]] inline std::string cookieDefaultPath(std::string_view path) {
  if (path.empty() || path.front() != '/') return "/";
  const auto slash = path.rfind('/');
  return slash == 0U ? "/" : std::string(path.substr(0U, slash));
}

[[nodiscard]] inline std::string canonicalCookieDomain(std::string_view domain) {
  if (domain.starts_with('.')) domain.remove_prefix(1U);
  return lowerAscii(std::string(domain));
}

[[nodiscard]] inline bool isIpAddressHost(std::string_view host) {
  if (host.empty()) return false;
  if (host.find(':') != std::string_view::npos
      || host.front() == '[' || host.back() == ']') {
    return true;
  }
  // 检查最后一个标签是否全为数字（拦截十进制/十六进制 IPv4 或数字 TLD）。
  const auto lastDot = host.rfind('.');
  const auto tail = lastDot == std::string_view::npos ? host : host.substr(lastDot + 1U);
  if (!tail.empty() && std::all_of(tail.begin(), tail.end(), [](unsigned char ch) {
        return std::isdigit(ch) != 0;
      })) {
    return true;
  }
  return false;
}

// 结构化静态公共后缀（PSL）多级规则引擎：支持精确 2–4 级后缀、通配规则（*.cc / k12.*.us）与例外规则（!www.ck / !city.*.jp）。
[[nodiscard]] inline bool isPublicSuffix(std::string_view canonical) {
  if (canonical.empty()) return true;
  if (canonical.find('.') == std::string_view::npos) return true;

  // 1. PSL 例外规则（!rule）：命中例外时，该域名本身为可注册域而非公共后缀。
  static constexpr std::string_view kExceptionDomains[] = {
      "www.ck",
      "city.kawasaki.jp",
      "city.kitakyushu.jp",
      "city.kobe.jp",
      "city.nagoya.jp",
      "city.sapporo.jp",
      "city.sendai.jp",
      "city.yokohama.jp",
  };
  for (const auto entry : kExceptionDomains) {
    if (canonical == entry) return false;
  }

  // 2. 精确多级（2–4 级）公共后缀规则（ICANN + 常见 Private/Cloud 后缀）。
  static constexpr std::string_view kExactPublicSuffixes[] = {
      // .uk
      "ac.uk", "co.uk", "gov.uk", "ltd.uk", "me.uk", "mod.uk", "net.uk",
      "nhs.uk", "org.uk", "plc.uk", "police.uk", "sch.uk",
      // .cn
      "ac.cn", "ah.cn", "bj.cn", "com.cn", "cq.cn", "edu.cn", "fj.cn",
      "gd.cn", "gov.cn", "gs.cn", "gx.cn", "gz.cn", "ha.cn", "hb.cn",
      "he.cn", "hi.cn", "hk.cn", "hl.cn", "hn.cn", "jl.cn", "js.cn",
      "jx.cn", "ln.cn", "mil.cn", "mo.cn", "net.cn", "nm.cn", "nx.cn",
      "org.cn", "qh.cn", "sc.cn", "sd.cn", "sh.cn", "sn.cn", "sx.cn",
      "tj.cn", "tw.cn", "xj.cn", "xz.cn", "yn.cn", "zj.cn",
      // .au / .jp / .kr / .tw / .hk / .sg / .br / .mx / .in / .nz / .za / .tr
      "asn.au", "com.au", "edu.au", "gov.au", "id.au", "net.au", "org.au",
      "ac.jp", "ad.jp", "co.jp", "ed.jp", "go.jp", "gr.jp", "lg.jp",
      "ne.jp", "or.jp",
      "ac.kr", "co.kr", "go.kr", "ne.kr", "or.kr",
      "com.tw", "edu.tw", "gov.tw", "net.tw", "org.tw",
      "com.hk", "edu.hk", "gov.hk", "net.hk", "org.hk",
      "com.sg", "edu.sg", "gov.sg", "net.sg", "org.sg",
      "com.br", "gov.br", "net.br", "org.br",
      "com.mx", "gob.mx", "org.mx",
      "ac.in", "co.in", "gov.in", "net.in", "org.in",
      "ac.nz", "co.nz", "govt.nz", "net.nz", "org.nz",
      "ac.za", "co.za", "gov.za", "net.za", "org.za",
      "com.ru", "net.ru", "org.ru",
      "ac.il", "co.il", "gov.il", "org.il",
      "com.tr", "edu.tr", "gov.tr", "net.tr", "org.tr",
      "com.ar", "gov.ar", "org.ar",
      "com.my", "edu.my", "gov.my", "net.my", "org.my",
      "ac.th", "co.th", "go.th", "in.th", "or.th",
      "ac.id", "co.id", "go.id", "or.id", "web.id",
      "com.vn", "edu.vn", "gov.vn", "net.vn", "org.vn",
      "com.ph", "gov.ph", "net.ph", "org.ph",
      "com.pl", "edu.pl", "gov.pl", "net.pl", "org.pl",
      // 常见多级私有/托管公共后缀（2–4 级）
      "eu.org", "github.io", "githubusercontent.com",
      "pages.dev", "workers.dev", "vercel.app", "netlify.app",
      "herokuapp.com", "amazonaws.com", "s3.amazonaws.com", "elb.amazonaws.com",
      "cloudfront.net", "appspot.com", "azurewebsites.net", "blogspot.com",
  };
  for (const auto entry : kExactPublicSuffixes) {
    if (canonical == entry) return true;
  }

  // 3. 通配后缀规则（*.suffix）：同时禁止将裸 suffix 自身及其直属子域设为 Cookie 域（例外除外）。
  static constexpr std::string_view kWildcardBaseSuffixes[] = {
      "ck", "fk", "jm", "kh", "kw", "mm", "np", "pg", "ye",
      "kawasaki.jp", "kitakyushu.jp", "kobe.jp", "nagoya.jp",
      "sapporo.jp", "sendai.jp", "yokohama.jp",
  };
  for (const auto base : kWildcardBaseSuffixes) {
    if (canonical == base) return true;
    if (canonical.size() > base.size() + 1U && canonical.ends_with(base)
        && canonical[canonical.size() - base.size() - 1U] == '.') {
      const auto prefix = canonical.substr(0U, canonical.size() - base.size() - 1U);
      if (prefix.find('.') == std::string_view::npos) {
        return true;
      }
    }
  }

  // 4. 美国州属 K12 / 机构多级通配规则（如 k12.*.us / pvt.k12.*.us / cc.*.us / lib.*.us / state.*.us）。
  if (canonical.ends_with(".us")) {
    const auto stem = canonical.substr(0U, canonical.size() - 3U);
    const auto lastDot = stem.rfind('.');
    if (lastDot != std::string_view::npos) {
      const auto head = stem.substr(0U, lastDot);
      const auto state = stem.substr(lastDot + 1U);
      if (state.size() == 2U
          && (head == "k12" || head == "pvt.k12" || head == "cc" || head == "lib" || head == "state")) {
        return true;
      }
    }
  }

  // 5. 兜底通用 ccTLD 二级标签启发式（仅针对其余两位国家顶级域）。
  const auto dot = canonical.find('.');
  if (dot == std::string_view::npos || canonical.find('.', dot + 1U) != std::string_view::npos) {
    return false;
  }
  const auto first = canonical.substr(0U, dot);
  const auto second = canonical.substr(dot + 1U);
  if (second.size() != 2U) return false;
  static constexpr std::string_view kGenericSecondLevelLabels[] = {
      "ac", "co", "com", "ed", "edu", "go", "gob", "gov", "govt",
      "id", "me", "mil", "ne", "net", "nic", "or", "org", "sch", "web",
  };
  for (const auto label : kGenericSecondLevelLabels) {
    if (first == label) return true;
  }
  return false;
}

[[nodiscard]] inline bool isValidCookieDomainSyntax(std::string_view canonical) {
  if (canonical.empty() || canonical.size() > 253U
      || canonical.front() == '.' || canonical.back() == '.') {
    return false;
  }
  std::size_t start = 0U;
  while (start < canonical.size()) {
    const auto dot = canonical.find('.', start);
    const auto end = dot == std::string_view::npos ? canonical.size() : dot;
    const auto label = canonical.substr(start, end - start);
    if (label.empty() || label.size() > 63U
        || label.front() == '-' || label.back() == '-') {
      return false;
    }
    for (const char ch : label) {
      const auto byte = static_cast<unsigned char>(ch);
      if (std::isalnum(byte) == 0 && ch != '-') return false;
    }
    if (dot == std::string_view::npos) break;
    start = dot + 1U;
  }
  return true;
}

[[nodiscard]] inline bool isValidCookieDomain(
    std::string_view rawDomain,
    std::string_view targetHost) {
  // 不允许双前导点（如 ..example.com）或尾部点。
  if (rawDomain.empty() || rawDomain.starts_with("..")) return false;
  const auto canonical = canonicalCookieDomain(rawDomain);
  const auto canonicalHost = canonicalCookieDomain(targetHost);
  if (!isValidCookieDomainSyntax(canonical)) return false;
  if (isIpAddressHost(canonical) || isIpAddressHost(canonicalHost)) return false;
  if (canonical.find('.') == std::string_view::npos) {
    // 单标签域仅允许精确 localhost 自身匹配，禁止裸 TLD supercookie。
    return canonical == "localhost" && canonicalHost == "localhost"
        && !rawDomain.starts_with('.');
  }
  if (isPublicSuffix(canonical)) {
    return false;
  }
  return true;
}

[[nodiscard]] inline bool cookieDomainApplies(
    std::string_view host,
    std::string_view rawDomain) {
  if (!isValidCookieDomain(rawDomain, host)) return false;
  const auto canonicalHost = canonicalCookieDomain(host);
  const auto canonicalDomain = canonicalCookieDomain(rawDomain);
  if (canonicalHost == canonicalDomain) return true;
  if (canonicalDomain == "localhost") return false;
  return canonicalHost.size() > canonicalDomain.size()
      && canonicalHost.ends_with(canonicalDomain)
      && canonicalHost[canonicalHost.size() - canonicalDomain.size() - 1U] == '.';
}

[[nodiscard]] inline CookieTarget parseCookieTarget(std::string_view url) {
  const auto schemeEnd = url.find("://");
  if (schemeEnd == std::string_view::npos || url.find('\0') != std::string_view::npos
      || url.find('#') != std::string_view::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP cookie URL 非法");
  }
  const auto authorityStart = schemeEnd + 3U;
  const auto authorityEnd = url.find_first_of("/?", authorityStart);
  const auto authority = url.substr(
      authorityStart, authorityEnd == std::string_view::npos
          ? std::string_view::npos : authorityEnd - authorityStart);
  if (authority.empty() || authority.find('@') != std::string_view::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP cookie URL authority 非法");
  }
  CURLU* parsed = curl_url();
  if (parsed == nullptr) {
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl cookie URL 初始化失败");
  }
  const auto cleanup = [&] { curl_url_cleanup(parsed); };
  const std::string source(url);
  if (curl_url_set(parsed, CURLUPART_URL, source.c_str(), 0U) != CURLUE_OK) {
    cleanup();
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP cookie URL 非法");
  }
  char* host = nullptr;
  char* path = nullptr;
  char* scheme = nullptr;
  const auto hostStatus = curl_url_get(parsed, CURLUPART_HOST, &host, 0U);
  const auto pathStatus = curl_url_get(parsed, CURLUPART_PATH, &path, 0U);
  const auto schemeStatus = curl_url_get(parsed, CURLUPART_SCHEME, &scheme, 0U);
  if (hostStatus != CURLUE_OK || pathStatus != CURLUE_OK || schemeStatus != CURLUE_OK
      || host == nullptr || path == nullptr || scheme == nullptr) {
    if (host != nullptr) curl_free(host);
    if (path != nullptr) curl_free(path);
    if (scheme != nullptr) curl_free(scheme);
    cleanup();
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP cookie URL 非法");
  }
  const auto normalizedScheme = lowerAscii(scheme);
  if (normalizedScheme != "http" && normalizedScheme != "https") {
    curl_free(host);
    curl_free(path);
    curl_free(scheme);
    cleanup();
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP cookie URL 协议非法");
  }
  CookieTarget target{lowerAscii(host), path, normalizedScheme == "https"};
  curl_free(host);
  curl_free(path);
  curl_free(scheme);
  cleanup();
  return target;
}

inline void validateProxyUrlStrict(std::string_view url) {
  if (url.empty() || url.find_first_of("\r\n\0") != std::string_view::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP proxy URL 非法");
  }
  for (const char ch : url) {
    const auto byte = static_cast<unsigned char>(ch);
    if (byte <= 0x20U || byte == 0x7fU) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP proxy URL 含非法控制字符");
    }
  }
  if (!url.starts_with("http://") && !url.starts_with("https://")) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP proxy URL 仅允许 http:// 或 https://");
  }
  static_cast<void>(parseCookieTarget(url));
}

[[nodiscard]] inline std::string encodeCookieListEntry(
    const HTTPProviderCookie& cookie,
    const CookieTarget& target) {
  const auto canonicalDomain = cookie.domain.has_value()
      ? canonicalCookieDomain(*cookie.domain)
      : target.host;
  const auto path = cookie.path.value_or(cookieDefaultPath(target.path));
  const auto includeSubdomains = (cookie.domain.has_value() && canonicalDomain != "localhost")
      ? "TRUE" : "FALSE";
  const auto secure = cookie.secure.value_or(false) ? "TRUE" : "FALSE";
  std::uint64_t expires = 0;
  if (cookie.expiresEpochMs.has_value()) {
    const auto expiresMs = static_cast<std::uint64_t>(*cookie.expiresEpochMs);
    expires = expiresMs / 1000U;
    if (expiresMs % 1000U != 0U) ++expires;
  }
  std::string result;
  result.reserve(canonicalDomain.size() + path.size() + cookie.name.size() + cookie.value.size() + 48U);
  if (cookie.httpOnly.value_or(false)) result.append("#HttpOnly_");
  result.append(canonicalDomain);
  result.append("\t");
  result.append(includeSubdomains);
  result.append("\t");
  result.append(path);
  result.append("\t");
  result.append(secure);
  result.append("\t");
  result.append(std::to_string(expires));
  result.append("\t");
  result.append(cookie.name);
  result.append("\t");
  result.append(cookie.value);
  return result;
}

[[nodiscard]] inline std::optional<std::int64_t> parseCookieExpiry(std::string_view value) {
  const auto timestamp = curl_getdate(std::string(value).c_str(), nullptr);
  if (timestamp == static_cast<time_t>(-1)) return std::nullopt;
  constexpr auto milliseconds = std::int64_t{1000};
  constexpr auto maximum = (std::numeric_limits<std::int64_t>::max)();
  constexpr auto minimum = (std::numeric_limits<std::int64_t>::min)();
  if (timestamp > maximum / milliseconds || timestamp < minimum / milliseconds) {
    return std::nullopt;
  }
  return static_cast<std::int64_t>(timestamp) * milliseconds;
}

[[nodiscard]] inline std::optional<std::int64_t> parseCookieMaxAge(std::string_view value) {
  std::int64_t seconds = 0;
  const auto parsed = std::from_chars(value.data(), value.data() + value.size(), seconds);
  if (parsed.ec != std::errc{} || parsed.ptr != value.data() + value.size()) return std::nullopt;
  if (seconds <= 0) return std::int64_t{0};
  const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count();
  constexpr auto maximum = (std::numeric_limits<std::int64_t>::max)();
  if (seconds > (maximum - now) / 1000) {
    return maximum;
  }
  return now + seconds * 1000;
}

[[nodiscard]] inline std::optional<HTTPProviderCookie> parseSetCookie(std::string_view value) {
  const auto firstDelimiter = value.find(';');
  const auto pair = trimAscii(value.substr(0U, firstDelimiter));
  const auto equals = pair.find('=');
  if (equals == std::string_view::npos || equals == 0U) return std::nullopt;
  HTTPProviderCookie cookie;
  cookie.name = std::string(trimAscii(pair.substr(0U, equals)));
  cookie.value = std::string(trimAscii(pair.substr(equals + 1U)));
  std::size_t cursor = firstDelimiter == std::string_view::npos ? value.size() : firstDelimiter + 1U;
  while (cursor < value.size()) {
    const auto delimiter = value.find(';', cursor);
    const auto attribute = trimAscii(value.substr(cursor, delimiter - cursor));
    const auto attributeEquals = attribute.find('=');
    const auto name = lowerAscii(std::string(trimAscii(attribute.substr(0U, attributeEquals))));
    const auto attributeValue = attributeEquals == std::string_view::npos
        ? std::string_view{} : trimAscii(attribute.substr(attributeEquals + 1U));
    if (name == "domain" && !attributeValue.empty()) {
      cookie.domain = std::string(attributeValue);
    } else if (name == "path" && !attributeValue.empty()) {
      cookie.path = std::string(attributeValue);
    } else if (name == "secure") {
      cookie.secure = true;
    } else if (name == "httponly") {
      cookie.httpOnly = true;
    } else if (name == "samesite") {
      const auto policy = lowerAscii(std::string(attributeValue));
      if (policy == "strict") cookie.sameSite = 1;
      else if (policy == "lax") cookie.sameSite = 2;
      else if (policy == "none") cookie.sameSite = 3;
    } else if (name == "max-age") {
      if (const auto expires = parseCookieMaxAge(attributeValue); expires.has_value()) {
        cookie.expiresEpochMs = *expires;
      }
    } else if (name == "expires" && !cookie.expiresEpochMs.has_value()) {
      if (const auto expires = parseCookieExpiry(attributeValue); expires.has_value()) {
        cookie.expiresEpochMs = *expires;
      }
    }
    if (delimiter == std::string_view::npos) break;
    cursor = delimiter + 1U;
  }
  return cookie.name.empty() ? std::nullopt : std::optional<HTTPProviderCookie>(std::move(cookie));
}

}  // namespace ofsl::network::pal::detail

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_HTTP_COOKIE_SUPPORT_HPP_
