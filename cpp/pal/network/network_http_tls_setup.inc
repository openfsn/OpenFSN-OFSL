// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// HTTP Provider AWS-LC TLS、mTLS、双 Pin、SSRF、connectAddress/sniHostname、UDS 与 HTTP/3 扩展成员。

  std::shared_ptr<CurlTlsAndSsrfBinding> tlsAndSsrfBinding;
  std::optional<std::string> connectAddress;
  std::optional<std::string> sniHostname;
  std::optional<std::string> udsPath;
  HTTPProviderVersionPreference httpVersion = HTTPProviderVersionPreference::Auto;
  bool rejectPrivateIp = true;
  curl_slist* connectToList = nullptr;
  CurlResolvedRoute resolvedRoute;
  std::optional<std::string> preservedRouteHostHeader;
  std::string routingAndTlsIdentity;

  void initV217TlsAndRouting(const HTTPProviderOpenOptions& options, bool secure) {
    connectAddress = options.connectAddress;
    sniHostname = options.sniHostname;
    udsPath = options.udsPath;
    httpVersion = options.httpVersion;
    rejectPrivateIp = options.rejectPrivateIp;

    if (udsPath.has_value()) {
      validateUdsPath(*udsPath);
      if (connectAddress.has_value() || proxy.has_value()) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP udsPath 不可与 connectAddress 或 proxy 并存");
      }
      if (followRedirects) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP udsPath 不支持自动重定向");
      }
    }

    if (options.clientCertificateRef.has_value() != options.clientPrivateKeyRef.has_value()) {
      throw NetworkProviderError(
          OFSN_ERR_INVALID_ARG, "clientCertificateRef 与 clientPrivateKeyRef 必须成对提供");
    }
    if (!secure && (options.clientCertificateRef.has_value()
                    || options.pinnedCertSha256Hex.has_value()
                    || options.pinnedSpkiSha256Base64.has_value()
                    || options.sniHostname.has_value())) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "cleartext HTTP 不接受 TLS 选项");
    }

    std::optional<std::string> normalizedCertPin;
    if (options.pinnedCertSha256Hex.has_value()) {
      normalizedCertPin = normalizeSha256HexPin(*options.pinnedCertSha256Hex);
      if (!normalizedCertPin.has_value()) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "pinnedCertSha256Hex 格式非法");
      }
    }
    if (options.pinnedSpkiSha256Base64.has_value()
        && !isValidSha256Base64Pin(*options.pinnedSpkiSha256Base64)) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "pinnedSpkiSha256Base64 格式非法");
    }

    ResolvedTLSMaterial clientCertMat;
    ResolvedTLSMaterial clientKeyMat;
    if (secure && options.clientCertificateRef.has_value()) {
      clientCertMat = resolveTLSMaterial(
          context, options.clientCertificateRef, OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE);
      clientKeyMat = resolveTLSMaterial(
          context, options.clientPrivateKeyRef, OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY);
      validateTLSCertificatePrivateKeyPair(clientCertMat.bytes(), clientKeyMat.bytes());
    }

    resolvedRoute = buildCurlRouteWithSniAndConnectAddress(url, connectAddress, sniHostname);
    if (!udsPath.has_value()) {
      enforceLiteralUrlSsrfPolicy(url, connectAddress, rejectPrivateIp);
    }
    preservedRouteHostHeader.reset();
    if (resolvedRoute.preservedHostHeader.has_value()) {
      const bool hasExplicitHost = std::any_of(
          requestHeaderValues.begin(), requestHeaderValues.end(),
          [](const HTTPProviderHeader& h) { return lowerAscii(h.name) == "host"; });
      if (!hasExplicitHost) {
        preservedRouteHostHeader = *resolvedRoute.preservedHostHeader;
      }
    }

    auto binding = std::make_shared<CurlTlsAndSsrfBinding>();
    binding->isTls = secure;
    binding->rejectPrivateIp = rejectPrivateIp;
    binding->pinnedCertSha256Hex = std::move(normalizedCertPin);
    binding->pinnedSpkiSha256Base64 = options.pinnedSpkiSha256Base64;
    if (trustMaterial.explicitMaterial()) {
      const auto span = trustMaterial.bytes();
      binding->trustBytes.assign(span.begin(), span.end());
      trustMaterial.clear();
    }
    if (clientCertMat.explicitMaterial()) {
      const auto cspan = clientCertMat.bytes();
      binding->clientCertBytes.assign(cspan.begin(), cspan.end());
      const auto kspan = clientKeyMat.bytes();
      binding->clientKeyBytes.assign(kspan.begin(), kspan.end());
      clientCertMat.clear();
      clientKeyMat.clear();
    }
    tlsAndSsrfBinding = std::move(binding);

    appendCacheIdentityPart(routingAndTlsIdentity, "ver", std::to_string(static_cast<int>(httpVersion)));
    appendCacheIdentityPart(routingAndTlsIdentity, "ssrf", rejectPrivateIp ? "1" : "0");
    appendCacheIdentityPart(routingAndTlsIdentity, "uds", udsPath.value_or(""));
    appendCacheIdentityPart(routingAndTlsIdentity, "conn", connectAddress.value_or(""));
    appendCacheIdentityPart(routingAndTlsIdentity, "sni", sniHostname.value_or(""));
    appendCacheIdentityPart(routingAndTlsIdentity, "mcert", clientCertMat.cacheIdentity());
    appendCacheIdentityPart(routingAndTlsIdentity, "mkey", clientKeyMat.cacheIdentity());
    appendCacheIdentityPart(routingAndTlsIdentity, "pcert", tlsAndSsrfBinding->pinnedCertSha256Hex.value_or(""));
    appendCacheIdentityPart(routingAndTlsIdentity, "pspki", tlsAndSsrfBinding->pinnedSpkiSha256Base64.value_or(""));
  }

  void applyHttpVersionOnLoop(bool secure) {
    // 按 HTTPVersionPreference 映射 libcurl 协议版本与多路复用等待策略：
    // - HTTP1_1：锁定 HTTP/1.1 且关闭 PIPEWAIT，确保明文/TLS 并发请求行为稳定；
    // - Auto：使用 CURL_HTTP_VERSION_2TLS（HTTPS 经 ALPN 协商 h2/h1.1，明文走 HTTP/1.1 不发 Upgrade）；
    // - HTTP2：HTTPS 经 ALPN 协商 h2，明文使用 CURL_HTTP_VERSION_2_PRIOR_KNOWLEDGE（h2c 先验知识）；
    // - HTTP3：保持 CURL_HTTP_VERSION_3。
    switch (httpVersion) {
      case HTTPProviderVersionPreference::HTTP1_1:
        requireCurl(curl_easy_setopt(easy, CURLOPT_HTTP_VERSION, CURL_HTTP_VERSION_1_1));
        requireCurl(curl_easy_setopt(easy, CURLOPT_PIPEWAIT, 0L));
        break;
      case HTTPProviderVersionPreference::HTTP2:
        requireCurl(curl_easy_setopt(
            easy, CURLOPT_HTTP_VERSION,
            secure ? CURL_HTTP_VERSION_2TLS : CURL_HTTP_VERSION_2_PRIOR_KNOWLEDGE));
        requireCurl(curl_easy_setopt(easy, CURLOPT_PIPEWAIT, 1L));
        break;
      case HTTPProviderVersionPreference::HTTP3:
        requireCurl(curl_easy_setopt(easy, CURLOPT_HTTP_VERSION, CURL_HTTP_VERSION_3));
        requireCurl(curl_easy_setopt(easy, CURLOPT_PIPEWAIT, 1L));
        break;
      case HTTPProviderVersionPreference::Auto:
      default:
        requireCurl(curl_easy_setopt(easy, CURLOPT_HTTP_VERSION, CURL_HTTP_VERSION_2TLS));
        requireCurl(curl_easy_setopt(easy, CURLOPT_PIPEWAIT, secure ? 1L : 0L));
        break;
    }
  }

  void applyV217CurlOptionsOnLoop() {
    if (tlsAndSsrfBinding && tlsAndSsrfBinding->isTls) {
      requireCurl(curl_easy_setopt(easy, CURLOPT_SSL_CTX_FUNCTION, &curlAwsLcSslCtxCallback));
      requireCurl(curl_easy_setopt(easy, CURLOPT_SSL_CTX_DATA, tlsAndSsrfBinding.get()));
    }
    if (rejectPrivateIp && tlsAndSsrfBinding) {
      requireCurl(curl_easy_setopt(easy, CURLOPT_OPENSOCKETFUNCTION, &curlSsrfGuardOpenSocketCallback));
      requireCurl(curl_easy_setopt(easy, CURLOPT_OPENSOCKETDATA, tlsAndSsrfBinding.get()));
    }
    if (udsPath.has_value()) {
      requireCurl(curl_easy_setopt(easy, CURLOPT_UNIX_SOCKET_PATH, udsPath->c_str()));
    }
    if (!resolvedRoute.connectToEntry.empty()) {
      if (connectToList != nullptr) {
        curl_slist_free_all(connectToList);
        connectToList = nullptr;
      }
      connectToList = curl_slist_append(nullptr, resolvedRoute.connectToEntry.c_str());
      if (connectToList == nullptr) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl CONNECT_TO 分配失败");
      }
      requireCurl(curl_easy_setopt(easy, CURLOPT_CONNECT_TO, connectToList));
    }
    applyHttpVersionOnLoop(tlsAndSsrfBinding && tlsAndSsrfBinding->isTls);
  }

  void freeV217CurlResources() noexcept {
    if (connectToList != nullptr) {
      curl_slist_free_all(connectToList);
      connectToList = nullptr;
    }
    if (tlsAndSsrfBinding) tlsAndSsrfBinding->cleanseSecrets();
  }

  void translateV217CurlFailure() const {
    if (!tlsAndSsrfBinding) return;
    if (tlsAndSsrfBinding->ssrfBlocked.load(std::memory_order_acquire)) {
      throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "SSRF 防护拦截私网或保留 IP 连接");
    }
    if (tlsAndSsrfBinding->pinRejected.load(std::memory_order_acquire)) {
      throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "TLS 证书 DER/SPKI Pin 校验不匹配");
    }
    if (tlsAndSsrfBinding->tlsConfigInvalid.load(std::memory_order_acquire)) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS 凭证或信任束格式非法");
    }
    if (tlsAndSsrfBinding->peerVerifyFailed.load(std::memory_order_acquire)) {
      throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "TLS peer 证书链或主机名校验失败");
    }
  }
