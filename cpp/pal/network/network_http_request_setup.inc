// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-http-client-lane
// HTTP 请求方法、Header、Multipart、Body、Proxy 与 Cookie 配置成员。

  void configureMethodOnLoop() {
    requireCurl(curl_easy_setopt(easy, CURLOPT_CUSTOMREQUEST, static_cast<const char*>(nullptr)));
    requireCurl(curl_easy_setopt(easy, CURLOPT_NOBODY, 0L));
    requireCurl(curl_easy_setopt(easy, CURLOPT_UPLOAD, 0L));
    requireCurl(curl_easy_setopt(easy, CURLOPT_POST, 0L));
    if (method == "GET") {
      requireCurl(curl_easy_setopt(easy, CURLOPT_HTTPGET, 1L));
    } else if (method == "HEAD") {
      requireCurl(curl_easy_setopt(easy, CURLOPT_NOBODY, 1L));
    } else if (followRedirects && method == "POST") {
      // WHY：保留 POST 的原生 request mode，由本适配器按 301/302/303 逐跳执行方法转换。
      requireCurl(curl_easy_setopt(easy, CURLOPT_POST, 1L));
    } else {
      requireCurl(curl_easy_setopt(easy, CURLOPT_CUSTOMREQUEST, method.c_str()));
    }
  }

  void configureRequestHeadersOnLoop(bool stripInitialCredentials) {
    requireCurl(curl_easy_setopt(easy, CURLOPT_HTTPHEADER, static_cast<curl_slist*>(nullptr)));
    if (requestHeaders != nullptr) curl_slist_free_all(requestHeaders);
    requestHeaders = nullptr;
    bool hasContentTypeHeader = false;
    const bool hasMultipart = multipartFields.has_value() || multipartParts.has_value();
    for (const auto& header : requestHeaderValues) {
      const auto name = lowerAscii(header.name);
      if (stripInitialCredentials
          && (name == "authorization" || name == "cookie"
              || name == "proxy-authorization" || name == "host")) {
        continue;
      }
      if (discardEntityHeaders
          && (name == "content-type" || name == "content-length"
              || name == "content-encoding" || name == "content-language"
              || name == "content-location" || name == "content-md5"
              || name == "content-range" || name == "transfer-encoding")) {
        continue;
      }
      if (name == "content-type") hasContentTypeHeader = true;
      const auto line = header.name + ": " + header.value;
      auto* next = curl_slist_append(requestHeaders, line.c_str());
      if (next == nullptr) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl HTTP header 分配失败");
      }
      requestHeaders = next;
    }
    if (!stripInitialCredentials && preservedRouteHostHeader.has_value()) {
      const auto hostLine = "Host: " + *preservedRouteHostHeader;
      auto* next = curl_slist_append(requestHeaders, hostLine.c_str());
      if (next == nullptr) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl HTTP Host header 分配失败");
      }
      requestHeaders = next;
    }
    if (followRedirects && method == "POST" && !hasMultipart
        && !discardEntityHeaders && !hasContentTypeHeader) {
      // WHY：禁用 CURLOPT_POST 自动注入 application/x-www-form-urlencoded，保持调用方原始请求头。
      auto* next = curl_slist_append(requestHeaders, "Content-Type:");
      if (next == nullptr) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl HTTP header 分配失败");
      }
      requestHeaders = next;
    }
    requireCurl(curl_easy_setopt(easy, CURLOPT_HTTPHEADER, requestHeaders));
  }

  void configureMultipartOnLoop() {
    if (mime != nullptr) {
      (void)curl_easy_setopt(easy, CURLOPT_MIMEPOST, static_cast<curl_mime*>(nullptr));
      curl_mime_free(mime);
      mime = nullptr;
    }
    mime = curl_mime_init(easy);
    if (mime == nullptr) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl MIME 初始化失败");
    }
    const auto isValidMultipartText = [](std::string_view value) {
      if (value.empty()) return false;
      for (const char ch : value) {
        const auto byte = static_cast<unsigned char>(ch);
        if (byte < 0x20U || byte == 0x7fU || ch == '"') return false;
      }
      return true;
    };
    if (multipartFields.has_value()) {
      for (const auto& field : *multipartFields) {
        if (!isValidMultipartText(field.name)
            || (field.filename.has_value() && !isValidMultipartText(*field.filename))
            || (field.contentType.has_value() && !isValidMultipartText(*field.contentType))) {
          throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP multipart 字段含非法控制字符或引号");
        }
        auto* part = curl_mime_addpart(mime);
        if (part == nullptr) {
          throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl MIME part 分配失败");
        }
        requireCurl(curl_mime_name(part, field.name.c_str()));
        if (field.filename.has_value()) {
          requireCurl(curl_mime_filename(part, field.filename->c_str()));
        }
        if (field.contentType.has_value()) {
          requireCurl(curl_mime_type(part, field.contentType->c_str()));
        }
        const char* data = field.data.empty()
            ? "" : reinterpret_cast<const char*>(field.data.data());
        requireCurl(curl_mime_data(part, data, field.data.size()));
      }
    } else if (multipartParts.has_value()) {
      for (const auto& spec : *multipartParts) {
        auto* part = curl_mime_addpart(mime);
        if (part == nullptr) {
          throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl MIME part 分配失败");
        }
        curl_slist* partHeaders = nullptr;
        for (const auto& header : spec.headers) {
          const auto lowerName = lowerAscii(header.name);
          if (lowerName == "content-type") {
            if (!isValidMultipartText(header.value)) {
              if (partHeaders != nullptr) curl_slist_free_all(partHeaders);
              throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP multipart part Content-Type 非法");
            }
            const auto typeStatus = curl_mime_type(part, header.value.c_str());
            if (typeStatus != CURLE_OK) {
              if (partHeaders != nullptr) curl_slist_free_all(partHeaders);
              throwCurlError(typeStatus);
            }
            continue;
          }
          const auto line = header.name + ": " + header.value;
          auto* next = curl_slist_append(partHeaders, line.c_str());
          if (next == nullptr) {
            if (partHeaders != nullptr) curl_slist_free_all(partHeaders);
            throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl MIME part header 分配失败");
          }
          partHeaders = next;
        }
        if (partHeaders != nullptr) {
          const auto hdrStatus = curl_mime_headers(part, partHeaders, 1);
          if (hdrStatus != CURLE_OK) {
            curl_slist_free_all(partHeaders);
            throwCurlError(hdrStatus);
          }
        }
        const char* data = spec.data.empty()
            ? "" : reinterpret_cast<const char*>(spec.data.data());
        requireCurl(curl_mime_data(part, data, spec.data.size()));
      }
    }
    requireCurl(curl_easy_setopt(easy, CURLOPT_MIMEPOST, mime));
  }

  void configureRequestBodyOnLoop() {
    const bool hasMultipart = multipartFields.has_value() || multipartParts.has_value();
    if (!hasMultipart && !requestBodyStreaming && !requestBodyBuffered) return;
    if (method == "GET" && discardEntityHeaders) return;
    if (hasMultipart) {
      configureMultipartOnLoop();
    } else if (requestBodyBuffered) {
      const char* payloadPtr = bufferedPostBody.empty()
          ? "" : reinterpret_cast<const char*>(bufferedPostBody.data());
      requireCurl(curl_easy_setopt(easy, CURLOPT_POSTFIELDS, payloadPtr));
      requireCurl(curl_easy_setopt(easy, CURLOPT_POSTFIELDSIZE_LARGE,
                                   static_cast<curl_off_t>(bufferedPostBody.size())));
    } else if (followRedirects && method == "POST") {
      // WHY：以 read callback 发送的 POST 正文仍按声明长度或 chunked framing 处理。
      requireCurl(curl_easy_setopt(easy, CURLOPT_POSTFIELDSIZE_LARGE,
                                   declaredContentLength.value_or(static_cast<curl_off_t>(-1))));
    } else if (requestBodyStreaming) {
      const auto knownLength = declaredContentLength.has_value()
          ? static_cast<curl_off_t>(*declaredContentLength)
          : (requestEnded && requestAcceptedBytes <= static_cast<std::uint64_t>((std::numeric_limits<curl_off_t>::max)())
                 ? static_cast<curl_off_t>(requestAcceptedBytes)
                 : static_cast<curl_off_t>(-1));
      requireCurl(curl_easy_setopt(easy, CURLOPT_UPLOAD, 1L));
      requireCurl(curl_easy_setopt(easy, CURLOPT_INFILESIZE_LARGE, knownLength));
    }
  }

  void configureProxy() {
    if (!proxy.has_value()) {
      // WHY：空 proxy 必须覆盖宿主环境变量，避免请求静默经过未声明的代理。
      requireCurl(curl_easy_setopt(easy, CURLOPT_PROXY, ""));
      requireCurl(curl_easy_setopt(easy, CURLOPT_NOPROXY, ""));
      return;
    }
    detail::validateProxyUrlStrict(proxy->url);
    requireCurl(curl_easy_setopt(easy, CURLOPT_PROXY, proxy->url.c_str()));
    requireCurl(curl_easy_setopt(easy, CURLOPT_NOPROXY, ""));
    for (const auto& header : proxy->headers) {
      const auto line = header.name + ": " + header.value;
      auto* next = curl_slist_append(proxyHeaders, line.c_str());
      if (next == nullptr) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl HTTP proxy header 分配失败");
      }
      proxyHeaders = next;
    }
    if (proxyHeaders != nullptr) {
      requireCurl(curl_easy_setopt(easy, CURLOPT_PROXYHEADER, proxyHeaders));
    }
  }

  void configureCookiesForHop(std::string_view hopUrl, bool stripInitialCredentials) {
    requireCurl(curl_easy_setopt(easy, CURLOPT_COOKIEFILE, ""));
    requireCurl(curl_easy_setopt(easy, CURLOPT_COOKIELIST, "ALL"));
    const auto target = detail::parseCookieTarget(hopUrl);
    const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
    if (cookieJar) {
      const auto jarCookies = cookieJar->listForRequest(hopUrl);
      for (const auto& cookie : jarCookies) {
        if (cookie.expiresEpochMs.has_value() && *cookie.expiresEpochMs <= now) continue;
        if (cookie.secure.value_or(false) && !target.secure) continue;
        const auto encoded = detail::encodeCookieListEntry(cookie, target);
        requireCurl(curl_easy_setopt(easy, CURLOPT_COOKIELIST, encoded.c_str()));
      }
    }
    if (stripInitialCredentials || requestCookies.empty()) return;
    for (const auto& cookie : requestCookies) {
      // WHY：Netscape cookie 的 0 表示 session，显式过期的 cookie 必须在入库前排除。
      if (cookie.expiresEpochMs.has_value() && *cookie.expiresEpochMs <= now) continue;
      if (cookie.secure.value_or(false) && !target.secure) continue;
      if (cookie.domain.has_value() && !detail::cookieDomainApplies(target.host, *cookie.domain)) {
        throw NetworkProviderError(
            OFSN_ERR_INVALID_ARG,
            "HTTP cookie domain 非法或不属于请求 URL host");
      }
      const auto encoded = detail::encodeCookieListEntry(cookie, target);
      requireCurl(curl_easy_setopt(easy, CURLOPT_COOKIELIST, encoded.c_str()));
    }
  }
