// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-http-client-lane
// HTTP Cookie Jar libcurl 适配器实现（含 TLD/PSL/IP supercookie 防护与 Set-Cookie 回写）。

struct ParsedNetscapeCookie final {
  HTTPProviderCookie cookie;
  std::string matchingDomain;
  bool includeSubdomains = false;
};

[[nodiscard]] std::string cookieMetadataKey(
    std::string_view domain,
    std::string_view path,
    std::string_view name) {
  std::string key = detail::canonicalCookieDomain(domain);
  key.push_back('\t');
  key.append(path);
  key.push_back('\t');
  key.append(name);
  return key;
}

[[nodiscard]] bool isCookieTokenName(std::string_view name) {
  if (name.empty()) return false;
  constexpr std::string_view punctuation = "!#$%&'*+-.^_`|~";
  for (const char ch : name) {
    const auto byte = static_cast<unsigned char>(ch);
    if (std::isalnum(byte) == 0 && punctuation.find(ch) == std::string_view::npos) {
      return false;
    }
  }
  return true;
}

[[nodiscard]] bool hasInvalidCookieText(std::string_view value) {
  return value.find_first_of("\t\r\n") != std::string_view::npos
      || value.find('\0') != std::string_view::npos;
}

[[nodiscard]] std::optional<ParsedNetscapeCookie> parseNetscapeCookie(std::string_view line) {
  bool httpOnly = false;
  if (line.starts_with("#HttpOnly_")) {
    line.remove_prefix(10U);
    httpOnly = true;
  } else if (line.empty() || line.front() == '#') {
    return std::nullopt;
  }
  std::string_view fields[7];
  for (std::size_t index = 0; index < 6U; ++index) {
    const auto delimiter = line.find('\t');
    if (delimiter == std::string_view::npos) return std::nullopt;
    fields[index] = line.substr(0U, delimiter);
    line.remove_prefix(delimiter + 1U);
  }
  fields[6] = line;
  if (fields[0].empty() || fields[2].empty() || fields[5].empty()) return std::nullopt;
  std::int64_t expirySeconds = 0;
  const auto converted = std::from_chars(
      fields[4].data(), fields[4].data() + fields[4].size(), expirySeconds);
  if (converted.ec != std::errc{} || converted.ptr != fields[4].data() + fields[4].size()) {
    return std::nullopt;
  }
  ParsedNetscapeCookie parsed;
  parsed.matchingDomain = detail::canonicalCookieDomain(fields[0]);
  parsed.includeSubdomains = lowerAscii(std::string(fields[1])) == "true";
  parsed.cookie.name = std::string(fields[5]);
  parsed.cookie.value = std::string(fields[6]);
  // 默认按 host-only 恢复，由 metadata 表精确区分显式 domain 与 host-only。
  parsed.cookie.domain = std::nullopt;
  parsed.cookie.path = std::string(fields[2]);
  parsed.cookie.secure = lowerAscii(std::string(fields[3])) == "true";
  parsed.cookie.httpOnly = httpOnly;
  if (expirySeconds > 0 && expirySeconds <= (std::numeric_limits<std::int64_t>::max)() / 1000) {
    parsed.cookie.expiresEpochMs = expirySeconds * 1000;
  }
  return parsed;
}

[[nodiscard]] bool cookieDomainMatches(
    const detail::CookieTarget& target,
    const ParsedNetscapeCookie& cookie) {
  if (!cookie.includeSubdomains) return target.host == cookie.matchingDomain;
  if (target.host == cookie.matchingDomain) return true;
  return target.host.size() > cookie.matchingDomain.size()
      && target.host.ends_with(cookie.matchingDomain)
      && target.host[target.host.size() - cookie.matchingDomain.size() - 1U] == '.';
}

[[nodiscard]] bool cookiePathMatches(std::string_view target, std::string_view cookiePath) {
  if (!target.starts_with(cookiePath)) return false;
  return target.size() == cookiePath.size() || cookiePath.ends_with('/')
      || target[cookiePath.size()] == '/';
}

}  // namespace

struct NetworkHTTPCookieJarProvider::Impl final {
  struct Metadata final {
    std::optional<std::string> domain;
    std::optional<std::int32_t> sameSite;
  };

  CURL* easy = nullptr;
  std::map<std::string, Metadata> metadata;
};

NetworkHTTPCookieJarProvider::NetworkHTTPCookieJarProvider() {
  ensureLibcurlGlobalInitialization();
  auto implementation = std::make_unique<Impl>();
  implementation->easy = curl_easy_init();
  if (implementation->easy == nullptr) {
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl Cookie Jar 初始化失败");
  }
  const auto status = curl_easy_setopt(implementation->easy, CURLOPT_COOKIEFILE, "");
  if (status != CURLE_OK) {
    curl_easy_cleanup(implementation->easy);
    implementation->easy = nullptr;
    throwCurlError(status);
  }
  implementation_ = std::move(implementation);
}

NetworkHTTPCookieJarProvider::~NetworkHTTPCookieJarProvider() noexcept { dispose(); }

void NetworkHTTPCookieJarProvider::set(std::string_view url, HTTPProviderCookie cookie) {
  const auto target = detail::parseCookieTarget(url);
  if (!isCookieTokenName(cookie.name)) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP cookie name 非法");
  }
  if (cookie.value.find_first_of(";\t\r\n") != std::string::npos
      || cookie.value.find('\0') != std::string::npos
      || (cookie.domain.has_value() && (cookie.domain->empty() || hasInvalidCookieText(*cookie.domain)))
      || (cookie.path.has_value() && (cookie.path->empty() || !cookie.path->starts_with('/')
                                     || hasInvalidCookieText(*cookie.path)))
      || (cookie.sameSite.has_value() && (*cookie.sameSite < 1 || *cookie.sameSite > 3))
      || (cookie.expiresEpochMs.has_value() && *cookie.expiresEpochMs < 0)) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP cookie 字段非法");
  }
  if (cookie.domain.has_value()) {
    if (!detail::cookieDomainApplies(target.host, *cookie.domain)) {
      throw NetworkProviderError(
          OFSN_ERR_INVALID_ARG,
          "HTTP cookie domain 非法：禁止顶级域、公共后缀、IP 或跨站域");
    }
    cookie.domain = detail::canonicalCookieDomain(*cookie.domain);
  }
  if (cookie.name.starts_with("__Secure-")
      && (!cookie.secure.value_or(false) || !target.secure)) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "__Secure- cookie 必须来自 HTTPS 且启用 secure");
  }
  if (cookie.name.starts_with("__Host-")
      && (!cookie.secure.value_or(false) || !target.secure
          || cookie.domain.has_value() || cookie.path.value_or("/") != "/")) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "__Host- cookie 约束非法");
  }
  const auto domain = cookie.domain.value_or(target.host);
  const auto path = cookie.path.value_or(detail::cookieDefaultPath(target.path));
  const auto key = cookieMetadataKey(domain, path, cookie.name);
  const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count();
  std::lock_guard lock(mutex_);
  if (!implementation_ || implementation_->easy == nullptr) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP Cookie Jar 已释放");
  }
  auto cookieForCurl = cookie;
  const bool expired = cookie.expiresEpochMs.has_value() && *cookie.expiresEpochMs <= now;
  if (expired) cookieForCurl.expiresEpochMs = std::int64_t{1000};
  const auto encoded = detail::encodeCookieListEntry(cookieForCurl, target);
  requireCurl(curl_easy_setopt(implementation_->easy, CURLOPT_COOKIELIST, encoded.c_str()));
  if (expired) {
    implementation_->metadata.erase(key);
  } else {
    implementation_->metadata[key] = {cookie.domain, cookie.sameSite};
  }
}

void NetworkHTTPCookieJarProvider::ingestResponseCookies(
    std::string_view url,
    const std::vector<HTTPProviderCookie>& setCookies) {
  if (setCookies.empty()) return;
  const auto target = detail::parseCookieTarget(url);
  const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count();
  std::lock_guard lock(mutex_);
  if (!implementation_ || implementation_->easy == nullptr) return;
  for (auto cookie : setCookies) {
    if (!isCookieTokenName(cookie.name)) continue;
    if (cookie.value.find_first_of(";\t\r\n") != std::string::npos
        || cookie.value.find('\0') != std::string::npos) {
      continue;
    }
    if (cookie.domain.has_value()) {
      if (cookie.domain->empty() || hasInvalidCookieText(*cookie.domain)
          || !detail::cookieDomainApplies(target.host, *cookie.domain)) {
        // RFC 6265：忽略顶级域、公共后缀、IP 或不匹配请求 host 的 Set-Cookie Domain。
        continue;
      }
      cookie.domain = detail::canonicalCookieDomain(*cookie.domain);
    }
    if (cookie.path.has_value()) {
      if (cookie.path->empty() || !cookie.path->starts_with('/')
          || hasInvalidCookieText(*cookie.path)) {
        cookie.path = detail::cookieDefaultPath(target.path);
      }
    }
    if (cookie.name.starts_with("__Secure-")
        && (!cookie.secure.value_or(false) || !target.secure)) {
      continue;
    }
    if (cookie.name.starts_with("__Host-")
        && (!cookie.secure.value_or(false) || !target.secure
            || cookie.domain.has_value() || cookie.path.value_or("/") != "/")) {
      continue;
    }
    const auto domain = cookie.domain.value_or(target.host);
    const auto path = cookie.path.value_or(detail::cookieDefaultPath(target.path));
    const auto key = cookieMetadataKey(domain, path, cookie.name);
    auto cookieForCurl = cookie;
    const bool expired = cookie.expiresEpochMs.has_value() && *cookie.expiresEpochMs <= now;
    if (expired) cookieForCurl.expiresEpochMs = std::int64_t{1000};
    const auto encoded = detail::encodeCookieListEntry(cookieForCurl, target);
    if (curl_easy_setopt(implementation_->easy, CURLOPT_COOKIELIST, encoded.c_str()) != CURLE_OK) {
      continue;
    }
    if (expired) {
      implementation_->metadata.erase(key);
    } else {
      implementation_->metadata[key] = {cookie.domain, cookie.sameSite};
    }
  }
}

std::vector<HTTPProviderCookie> NetworkHTTPCookieJarProvider::list(std::string_view url) const {
  return listInternal(url, false);
}

std::vector<HTTPProviderCookie> NetworkHTTPCookieJarProvider::listForRequest(
    std::string_view url) const {
  return listInternal(url, true);
}

std::vector<HTTPProviderCookie> NetworkHTTPCookieJarProvider::listInternal(
    std::string_view url,
    bool includeHttpOnly) const {
  const auto target = detail::parseCookieTarget(url);
  std::lock_guard lock(mutex_);
  if (!implementation_ || implementation_->easy == nullptr) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP Cookie Jar 已释放");
  }
  curl_slist* rawCookies = nullptr;
  requireCurl(curl_easy_getinfo(implementation_->easy, CURLINFO_COOKIELIST, &rawCookies));
  const std::unique_ptr<curl_slist, decltype(&curl_slist_free_all)> cookies(rawCookies, curl_slist_free_all);
  const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count();
  std::vector<HTTPProviderCookie> result;
  for (auto* item = rawCookies; item != nullptr; item = item->next) {
    if (item->data == nullptr) continue;
    const auto parsed = parseNetscapeCookie(item->data);
    if (!parsed.has_value() || !cookieDomainMatches(target, *parsed)
        || (!includeHttpOnly && parsed->cookie.httpOnly.value_or(false))
        || (parsed->cookie.secure.value_or(false) && !target.secure)
        || !cookiePathMatches(target.path, parsed->cookie.path.value_or("/"))
        || (parsed->cookie.expiresEpochMs.has_value() && *parsed->cookie.expiresEpochMs <= now)) {
      continue;
    }
    auto cookie = parsed->cookie;
    const auto key = cookieMetadataKey(parsed->matchingDomain, *cookie.path, cookie.name);
    const auto metadata = implementation_->metadata.find(key);
    if (metadata != implementation_->metadata.end()) {
      cookie.domain = metadata->second.domain;
      cookie.sameSite = metadata->second.sameSite;
    } else if (parsed->includeSubdomains) {
      cookie.domain = parsed->matchingDomain;
    }
    result.push_back(std::move(cookie));
  }
  std::sort(result.begin(), result.end(), [](const HTTPProviderCookie& left, const HTTPProviderCookie& right) {
    return std::tie(left.name, left.domain, left.path) < std::tie(right.name, right.domain, right.path);
  });
  return result;
}

void NetworkHTTPCookieJarProvider::clear() {
  std::lock_guard lock(mutex_);
  if (!implementation_ || implementation_->easy == nullptr) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP Cookie Jar 已释放");
  }
  requireCurl(curl_easy_setopt(implementation_->easy, CURLOPT_COOKIELIST, "ALL"));
  implementation_->metadata.clear();
}

void NetworkHTTPCookieJarProvider::dispose() noexcept {
  std::lock_guard lock(mutex_);
  if (!implementation_) return;
  if (implementation_->easy != nullptr) curl_easy_cleanup(implementation_->easy);
  implementation_->easy = nullptr;
  implementation_->metadata.clear();
  implementation_.reset();
}

bool NetworkHTTPCookieJarProvider::isDisposed() const noexcept {
  std::lock_guard lock(mutex_);
  return !implementation_ || implementation_->easy == nullptr;
}
