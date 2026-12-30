// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-http-client-lane
// HTTP Phase 3 progress 与 HTTPCookieJar 操作锚点。

ofsn_status_t progress(
    const ofsn_context_t* auth,
    ofsn_http_exchange_t* exchange,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (exchange == nullptr || outLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outLength = 0;
  return translateAnchor([&] {
    requireHTTPPermission(auth, "network.http.read");
    const auto core = borrowHttpExchangeHandle(exchange);
    if (!core) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP exchange handle 已释放");
    }
    const auto encoded = encodeProgress(core->progress(auth));
    *outLength = static_cast<std::uint64_t>(encoded.size());
    if (outBuffer == nullptr && outCapacity == 0) return;
    const auto status = copyBytes(
        std::span<const std::byte>(
            reinterpret_cast<const std::byte*>(encoded.data()), encoded.size()),
        outBuffer, outCapacity, outLength);
    if (status != OFSN_OK) {
      throw network::pal::NetworkProviderError(status, "HTTP progress 输出缓冲不足");
    }
  });
}

ofsn_status_t cookieJarCreate(
    const ofsn_context_t* auth,
    ofsn_http_cookie_jar_t** outHandle) noexcept {
  if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
  *outHandle = nullptr;
  return translateAnchor([&] {
    network::pal::requireNetworkRuntimeIdentity();
    requireHTTPPermission(auth, "network.http.open");
    auto jarProvider = std::make_shared<network::pal::NetworkHTTPCookieJarProvider>();
    *outHandle = allocateCookieJarHandle(std::move(jarProvider));
  });
}

ofsn_status_t cookieJarSet(
    const ofsn_context_t* auth,
    ofsn_http_cookie_jar_t* jar,
    const char* url,
    std::uint64_t urlLength,
    const std::uint8_t* cookie,
    std::uint64_t cookieLength) noexcept {
  if (jar == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (url == nullptr || cookie == nullptr) return OFSN_ERR_NULL_PTR;
  if (urlLength == 0 || cookieLength == 0 || urlLength > kMaxOperationBytes) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (urlLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (cookieLength > kMaxOperationBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return translateAnchor([&] {
    requireHTTPPermission(auth, "network.http.write");
    auto jarProvider = borrowCookieJarHandle(jar);
    if (!jarProvider || jarProvider->isDisposed()) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP Cookie Jar 已释放");
    }
    const std::string_view urlValue(url, static_cast<std::size_t>(urlLength));
    if (urlValue.find('\0') != std::string_view::npos) {
      throw std::invalid_argument("HTTP cookie URL 含 NUL");
    }
    const auto cookieValue = ofsl::ofstd::decodeCanonicalJsonValue(
        bytesOf(cookie, cookieLength), kCookieDescriptor);
    const auto lowered = lowerCookie(cookieValue);
    jarProvider->set(urlValue, {lowered.name, lowered.value, lowered.domain, lowered.path,
                                lowered.expiresEpochMs, lowered.secure, lowered.httpOnly,
                                lowered.sameSite});
  });
}

ofsn_status_t cookieJarList(
    const ofsn_context_t* auth,
    ofsn_http_cookie_jar_t* jar,
    const char* url,
    std::uint64_t urlLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (jar == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (url == nullptr || outLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outLength = 0;
  if (urlLength == 0 || urlLength > kMaxOperationBytes) return OFSN_ERR_INVALID_ARG;
  if (urlLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return translateAnchor([&] {
    requireHTTPPermission(auth, "network.http.read");
    auto jarProvider = borrowCookieJarHandle(jar);
    if (!jarProvider || jarProvider->isDisposed()) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP Cookie Jar 已释放");
    }
    const std::string_view urlValue(url, static_cast<std::size_t>(urlLength));
    if (urlValue.find('\0') != std::string_view::npos) {
      throw std::invalid_argument("HTTP cookie URL 含 NUL");
    }
    std::vector<HTTPCookie> values;
    const auto cookies = jarProvider->list(urlValue);
    values.reserve(cookies.size());
    for (const auto& cookie : cookies) {
      values.push_back({cookie.name, cookie.value, cookie.domain, cookie.path,
                        cookie.expiresEpochMs, cookie.secure, cookie.httpOnly,
                        cookie.sameSite});
    }
    const auto encoded = ofsl::ofstd::encodeCanonicalJsonValue(
        encodeCookies(values), kCookieArrayDescriptor);
    *outLength = static_cast<std::uint64_t>(encoded.size());
    if (outBuffer == nullptr && outCapacity == 0) return;
    const auto status = copyBytes(
        std::span<const std::byte>(
            reinterpret_cast<const std::byte*>(encoded.data()), encoded.size()),
        outBuffer, outCapacity, outLength);
    if (status != OFSN_OK) {
      throw network::pal::NetworkProviderError(status, "HTTP Cookie Jar 输出缓冲不足");
    }
  });
}

ofsn_status_t cookieJarClear(
    const ofsn_context_t* auth,
    ofsn_http_cookie_jar_t* jar) noexcept {
  if (jar == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  return translateAnchor([&] {
    requireHTTPPermission(auth, "network.http.write");
    auto jarProvider = borrowCookieJarHandle(jar);
    if (!jarProvider || jarProvider->isDisposed()) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP Cookie Jar 已释放");
    }
    jarProvider->clear();
  });
}

ofsn_status_t cookieJarDispose(ofsn_http_cookie_jar_t* jar) noexcept {
  if (jar == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  std::shared_ptr<network::pal::NetworkHTTPCookieJarProvider> released;
  if (!releaseCookieJarHandle(jar, &released)) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (released) released->dispose();
  return OFSN_OK;
}
