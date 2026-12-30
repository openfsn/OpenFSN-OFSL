// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-http-client-lane
// HTTP Follow 重定向逐跳权限、跨源粘性剥离、状态同步与完成收集成员。

  void failTransfer(ofsn_status_t status, std::string_view detail) noexcept {
    try {
      std::lock_guard lock(ioMutex);
      transferErrorStatus = status;
      transferErrorDetail.assign(detail);
      completionCode = CURLE_OK;
      transferCompleted = true;
      transportTerminal.store(true);
    } catch (...) {
      callbackFailed = true;
      transferCompleted = true;
      transportTerminal.store(true);
    }
    if (progressState) progressState->done.store(true, std::memory_order_release);
  }

  void authorizeRedirectHop() const {
    std::int32_t allowed = 0;
    if (context.hasPermission(requiredPermission, &allowed) != OFSN_OK || allowed == 0) {
      throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED,
                                 "HTTP redirect permission denied");
    }
  }

  [[nodiscard]] std::string redirectTargetOnLoop() {
    char* target = nullptr;
    requireCurl(curl_easy_getinfo(easy, CURLINFO_REDIRECT_URL, &target));
    return target == nullptr ? std::string{} : std::string(target);
  }

  void syncProgressSnapshotOnLoop() noexcept {
    if (!progressState || easy == nullptr) return;
    curl_off_t uploaded = 0;
    curl_off_t uploadTotal = -1;
    curl_off_t downloaded = 0;
    curl_off_t downloadTotal = -1;
    if (curl_easy_getinfo(easy, CURLINFO_SIZE_UPLOAD_T, &uploaded) == CURLE_OK) {
      progressState->uploadedBytes.store(
          uploaded > 0 ? static_cast<std::uint64_t>(uploaded) : 0U,
          std::memory_order_relaxed);
    }
    if (curl_easy_getinfo(easy, CURLINFO_CONTENT_LENGTH_UPLOAD_T, &uploadTotal) == CURLE_OK
        && uploadTotal >= 0) {
      progressState->uploadTotalBytes.store(
          static_cast<std::int64_t>(uploadTotal), std::memory_order_relaxed);
    }
    if (curl_easy_getinfo(easy, CURLINFO_SIZE_DOWNLOAD_T, &downloaded) == CURLE_OK) {
      progressState->downloadedBytes.store(
          downloaded > 0 ? static_cast<std::uint64_t>(downloaded) : 0U,
          std::memory_order_relaxed);
    }
    if (curl_easy_getinfo(easy, CURLINFO_CONTENT_LENGTH_DOWNLOAD_T, &downloadTotal) == CURLE_OK
        && downloadTotal >= 0) {
      progressState->downloadTotalBytes.store(
          static_cast<std::int64_t>(downloadTotal), std::memory_order_relaxed);
    }
  }

  void prepareRedirect(std::string target, std::uint16_t status) {
    std::lock_guard redirectLock(redirectMutex);
    if (transportCancelled.load()) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP exchange 已取消");
    }
    bool secureInitial = false;
    bool rewriteToGet = false;
    bool hasBody = false;
    bool replayable = false;
    std::uint16_t followed = 0;
    std::uint16_t limit = 0;
    std::string originInitial;
    {
      std::lock_guard ioLock(ioMutex);
      followed = redirectsFollowed;
      limit = maxRedirects;
      secureInitial = initialRequestWasSecure;
      originInitial = initialOrigin;
      rewriteToGet = (status == 303U && method != "HEAD")
          || ((status == 301U || status == 302U) && method == "POST");
      hasBody = multipartFields.has_value() || multipartParts.has_value()
          || requestBodyStreaming || requestBodyBuffered;
      replayable = requestBodyReplayable;
    }
    if (followed >= limit) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED,
                                 "HTTP redirect 次数超过 maxRedirects");
    }
    authorizeRedirectHop();
    const auto parsedTarget = detail::parseCookieTarget(target);
    if (secureInitial && !parsedTarget.secure) {
      throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED,
                                 "HTTP redirect 禁止 HTTPS 降级到 HTTP");
    }
    if (hasBody && !rewriteToGet && !replayable) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG,
                                 "HTTP streaming request body 不支持 redirect 重放");
    }
    const bool targetIsHttps = parsedTarget.secure;
    const bool hopCrossOrigin = cacheOrigin(target) != originInitial;
    bool stripCredentials = false;
    std::string hopUrl;
    {
      std::lock_guard ioLock(ioMutex);
      // 粘性跨源标记：一旦经历过跨源跳转（如 A -> B -> A），后续所有跳均不得重发初始凭据。
      if (hopCrossOrigin) everCrossOrigin = true;
      stripCredentials = everCrossOrigin;
      if (rewriteToGet) {
        method = "GET";
        discardEntityHeaders = true;
        requestBodyStreaming = false;
        requestBodyBuffered = false;
        requestBodyReplayable = true;
        requestEnded = true;
        declaredContentLength.reset();
        bufferedPostBody.clear();
        bufferedPostBody.shrink_to_fit();
        requestChunks.clear();
        requestChunkOffset = 0U;
        requestQueuedBytes = 0U;
        multipartFields.reset();
        multipartParts.reset();
      }
      url = std::move(target);
      hopUrl = url;
      ++redirectsFollowed;
    }
    bridge->invoke([this, stripCredentials, hopCrossOrigin, targetIsHttps, rewriteToGet, &hopUrl](CURLM*) {
      if (transferDeadlineStarted) {
        const auto now = std::chrono::steady_clock::now();
        if (now >= transferDeadline) {
          throw NetworkProviderError(OFSN_ERR_TIMEOUT, "HTTP redirect 超出请求总超时");
        }
        auto remaining = std::chrono::duration_cast<std::chrono::milliseconds>(
            transferDeadline - now);
        if (remaining < transferDeadline - now) ++remaining;
        const auto remainingCount = remaining.count();
        const auto remainingMs = static_cast<std::uint32_t>(
            std::clamp<std::int64_t>(remainingCount, 1, (std::numeric_limits<std::uint32_t>::max)()));
        requireCurl(curl_easy_setopt(easy, CURLOPT_CONNECTTIMEOUT_MS,
                                     boundedLibcurlTimeoutMs(remainingMs)));
        requireCurl(curl_easy_setopt(easy, CURLOPT_TIMEOUT_MS,
                                     boundedLibcurlTimeoutMs(remainingMs)));
      }
      if (rewriteToGet) {
        (void)curl_easy_setopt(easy, CURLOPT_MIMEPOST, static_cast<curl_mime*>(nullptr));
        if (mime != nullptr) {
          curl_mime_free(mime);
          mime = nullptr;
        }
        requireCurl(curl_easy_setopt(easy, CURLOPT_POSTFIELDS, static_cast<const char*>(nullptr)));
        requireCurl(curl_easy_setopt(easy, CURLOPT_POSTFIELDSIZE_LARGE, static_cast<curl_off_t>(0)));
        requireCurl(curl_easy_setopt(easy, CURLOPT_INFILESIZE_LARGE, static_cast<curl_off_t>(-1)));
      }
      std::lock_guard lock(ioMutex);
      if (hopCrossOrigin) {
        preservedRouteHostHeader.reset();
        resolvedRoute.connectToEntry.clear();
        if (connectToList != nullptr) {
          curl_slist_free_all(connectToList);
          connectToList = nullptr;
        }
        requireCurl(curl_easy_setopt(easy, CURLOPT_CONNECT_TO, static_cast<curl_slist*>(nullptr)));
      }
      if (targetIsHttps && tlsAndSsrfBinding) {
        tlsAndSsrfBinding->isTls = true;
        requireCurl(curl_easy_setopt(easy, CURLOPT_SSL_CTX_FUNCTION, &curlAwsLcSslCtxCallback));
        requireCurl(curl_easy_setopt(easy, CURLOPT_SSL_CTX_DATA, tlsAndSsrfBinding.get()));
      }
      applyHttpVersionOnLoop(targetIsHttps);
      requireCurl(curl_easy_setopt(easy, CURLOPT_URL, url.c_str()));
      configureMethodOnLoop();
      configureRequestHeadersOnLoop(stripCredentials);
      configureCookiesForHop(hopUrl, stripCredentials);
      configureRequestBodyOnLoop();
      responseStatus = 0U;
      responseVersion = "http1_1";
      responseHeaders.clear();
      responseCookies.clear();
      responseChunks.clear();
      responseChunkOffset = 0U;
      responseQueuedBytes = 0U;
      responsePaused = false;
      responseHeadReady = false;
      responseBodyWasDecoded = false;
      currentResponseHasLocation = false;
      transferCompleted = false;
      completionCode = CURLE_OK;
      transferErrorStatus.reset();
      transferErrorDetail.clear();
      activeGeneration.store(generation.load());
      transportTerminal.store(false);
    });
    if (progressState) {
      progressState->downloadedBytes.store(0U, std::memory_order_relaxed);
      progressState->downloadTotalBytes.store(-1, std::memory_order_relaxed);
    }
    bridge->add(easy);
  }

  void collectCompletion() {
    const auto completion = bridge->takeCompletion(easy);
    if (!completion.has_value()) return;
    bool redirectPending = false;
    std::uint16_t status = 0U;
    std::string hopUrl;
    std::vector<HTTPProviderCookie> hopSetCookies;
    {
      std::lock_guard lock(ioMutex);
      if (!acceptsCallbacks()) return;
      if (*completion == CURLE_OK && cookieJar) {
        hopUrl = url;
        hopSetCookies = responseCookies;
      }
    }
    if (cookieJar && !hopSetCookies.empty()) {
      cookieJar->ingestResponseCookies(hopUrl, hopSetCookies);
    }
    {
      std::lock_guard lock(ioMutex);
      if (!acceptsCallbacks()) return;
      completionCode = *completion;
      redirectPending = *completion == CURLE_OK && followRedirects
          && isRedirectStatus(responseStatus) && currentResponseHasLocation;
      status = responseStatus;
      transferCompleted = !redirectPending;
      transportTerminal.store(true);
    }
    if (!redirectPending) {
      try {
        bridge->invoke([this](CURLM*) { syncProgressSnapshotOnLoop(); });
      } catch (...) {
        // runtime 停止期间忽略最后一次非关键指标刷新。
      }
      if (progressState) progressState->done.store(true, std::memory_order_release);
      return;
    }
    bridge->remove(easy);
    try {
      const auto target = bridge->invoke([this](CURLM*) { return redirectTargetOnLoop(); });
      if (target.empty()) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG,
                                   "HTTP redirect Location 无法解析为目标 URL");
      }
      prepareRedirect(target, status);
    } catch (const NetworkProviderError& error) {
      failTransfer(error.status(), error.what());
    } catch (const std::exception& error) {
      failTransfer(OFSN_ERR_INTERNAL, error.what());
    } catch (...) {
      failTransfer(OFSN_ERR_INTERNAL, "HTTP redirect 处理失败");
    }
  }

  static int onProgress(
      void* clientp,
      curl_off_t dltotal,
      curl_off_t dlnow,
      curl_off_t ultotal,
      curl_off_t ulnow) noexcept {
    auto* self = static_cast<LibcurlHTTPImplementation*>(clientp);
    if (self == nullptr || !self->acceptsCallbacks()) return 1;
    if (self->progressState) {
      self->progressState->uploadedBytes.store(
          ulnow > 0 ? static_cast<std::uint64_t>(ulnow) : 0U,
          std::memory_order_relaxed);
      if (ultotal > 0) {
        self->progressState->uploadTotalBytes.store(
            static_cast<std::int64_t>(ultotal), std::memory_order_relaxed);
      }
      self->progressState->downloadedBytes.store(
          dlnow > 0 ? static_cast<std::uint64_t>(dlnow) : 0U,
          std::memory_order_relaxed);
      if (dltotal > 0) {
        self->progressState->downloadTotalBytes.store(
            static_cast<std::int64_t>(dltotal), std::memory_order_relaxed);
      }
    }
    return 0;
  }

  static std::size_t onRead(char* data, std::size_t size, std::size_t count, void* opaque) noexcept {
    auto* self = static_cast<LibcurlHTTPImplementation*>(opaque);
    if (self == nullptr || (size != 0U && data == nullptr)) return CURL_READFUNC_ABORT;
    const auto capacity = size * count;
    try {
      std::lock_guard lock(self->ioMutex);
      if (!self->acceptsCallbacks()) return CURL_READFUNC_ABORT;
      if (self->requestChunks.empty()) {
        if (self->requestEnded) return 0U;
        self->requestPaused = true;
        return CURL_READFUNC_PAUSE;
      }
      const auto& source = self->requestChunks.front();
      const auto available = source.size() - self->requestChunkOffset;
      const auto copied = available < capacity ? available : capacity;
      if (copied != 0U) {
        std::memcpy(data, source.data() + self->requestChunkOffset, copied);
        self->requestChunkOffset += copied;
        self->requestQueuedBytes -= copied;
      }
      if (self->requestChunkOffset == source.size()) {
        self->requestChunks.pop_front();
        self->requestChunkOffset = 0U;
      }
      return copied;
    } catch (...) {
      return CURL_READFUNC_ABORT;
    }
  }

  static std::size_t onBody(char* data, std::size_t size, std::size_t count, void* opaque) noexcept {
    auto* self = static_cast<LibcurlHTTPImplementation*>(opaque);
    const auto bytes = size * count;
    if (self == nullptr || (bytes != 0U && data == nullptr)) return CURL_WRITEFUNC_ERROR;
    try {
      std::lock_guard lock(self->ioMutex);
      if (!self->acceptsCallbacks()) return bytes;
      if (bytes == 0U) return 0U;
      if (self->followRedirects && isRedirectStatus(self->responseStatus)
          && self->currentResponseHasLocation) {
        // WHY：跟随重定向时丢弃中间 3xx 提示页正文，避免混入最终目标响应体。
        return bytes;
      }
      if (bytes > self->responseQueueLimit - self->responseQueuedBytes) {
        self->responsePaused = true;
        responsePauseCountForTest.fetch_add(1U, std::memory_order_relaxed);
        return CURL_WRITEFUNC_PAUSE;
      }
      std::vector<std::byte> chunk(bytes);
      std::memcpy(chunk.data(), data, bytes);
      self->responseQueuedBytes += chunk.size();
      self->responseChunks.push_back(std::move(chunk));
      observeResponseQueuePeakForTest(self->responseQueuedBytes);
      return bytes;
    } catch (...) {
      std::lock_guard lock(self->ioMutex);
      self->callbackFailed = true;
      return CURL_WRITEFUNC_ERROR;
    }
  }

  [[nodiscard]] static std::optional<std::string> mapCurlHttpVersion(long actualVersion) {
    switch (actualVersion) {
      case CURL_HTTP_VERSION_2_0:
      case CURL_HTTP_VERSION_2TLS:
      case CURL_HTTP_VERSION_2_PRIOR_KNOWLEDGE:
        return std::string("http2");
      case CURL_HTTP_VERSION_3:
        return std::string("http3");
      case CURL_HTTP_VERSION_1_0:
      case CURL_HTTP_VERSION_1_1:
        return std::string("http1_1");
      default:
        return std::nullopt;
    }
  }

  [[nodiscard]] static std::string resolveObservedHttpVersion(
      CURL* easyHandle,
      std::string_view statusLine) {
    // 优先查询 libcurl 真实协商协议版本（CURLINFO_HTTP_VERSION），并兼容状态行前缀识别，严禁将 HTTP/3 静默误报为 HTTP/1.1。
    if (easyHandle != nullptr) {
      long actualVersion = CURL_HTTP_VERSION_NONE;
      if (curl_easy_getinfo(easyHandle, CURLINFO_HTTP_VERSION, &actualVersion) == CURLE_OK) {
        if (auto mapped = mapCurlHttpVersion(actualVersion); mapped.has_value()) {
          return *mapped;
        }
      }
    }
    if (startsWithAsciiCaseInsensitive(statusLine, "HTTP/2")) return "http2";
    if (startsWithAsciiCaseInsensitive(statusLine, "HTTP/3")) return "http3";
    return "http1_1";
  }

  static std::size_t onHeader(char* data, std::size_t size, std::size_t count, void* opaque) noexcept {
    auto* self = static_cast<LibcurlHTTPImplementation*>(opaque);
    const auto bytes = size * count;
    if (self == nullptr || (bytes != 0U && data == nullptr)) return CURL_WRITEFUNC_ERROR;
    try {
      std::lock_guard lock(self->ioMutex);
      if (!self->acceptsCallbacks()) return bytes;
      std::string_view line(data, bytes);
      while (!line.empty() && (line.back() == '\r' || line.back() == '\n')) line.remove_suffix(1);
      if (startsWithAsciiCaseInsensitive(line, "HTTP/")) {
        const auto firstSpace = line.find(' ');
        if (firstSpace == std::string_view::npos || firstSpace + 4U > line.size()) {
          self->callbackFailed = true;
          return CURL_WRITEFUNC_ERROR;
        }
        std::uint16_t status = 0;
        const auto parsed = std::from_chars(line.data() + firstSpace + 1U,
                                            line.data() + firstSpace + 4U, status);
        if (parsed.ec != std::errc{} || status < 100U || status > 999U) {
          self->callbackFailed = true;
          return CURL_WRITEFUNC_ERROR;
        }
        self->responseStatus = status;
        self->responseVersion = resolveObservedHttpVersion(self->easy, line);
        self->responseHeaders.clear();
        self->responseCookies.clear();
        self->responseChunks.clear();
        self->responseChunkOffset = 0U;
        self->responseQueuedBytes = 0U;
        self->responsePaused = false;
        self->responseHeadReady = false;
        self->responseBodyWasDecoded = false;
        self->currentResponseHasLocation = false;
        if (self->progressState) {
          self->progressState->downloadedBytes.store(0U, std::memory_order_relaxed);
          self->progressState->downloadTotalBytes.store(-1, std::memory_order_relaxed);
        }
        return bytes;
      }
      if (line.empty()) {
        if (self->easy != nullptr) {
          long actualVersion = CURL_HTTP_VERSION_NONE;
          if (curl_easy_getinfo(self->easy, CURLINFO_HTTP_VERSION, &actualVersion) == CURLE_OK) {
            if (auto mapped = mapCurlHttpVersion(actualVersion); mapped.has_value()) {
              self->responseVersion = std::move(*mapped);
            }
          }
        }
        const bool pendingRedirect = self->followRedirects
            && isRedirectStatus(self->responseStatus)
            && self->currentResponseHasLocation;
        if (pendingRedirect && self->responseStatus == 303U) {
          // WHY：303 See Other 必须按 RFC 9110 切换为 GET；清除 CUSTOMREQUEST/UPLOAD 防止原写方法透传。
          (void)curl_easy_setopt(self->easy, CURLOPT_CUSTOMREQUEST, static_cast<const char*>(nullptr));
          (void)curl_easy_setopt(self->easy, CURLOPT_UPLOAD, 0L);
        }
        if (self->decompress && self->responseBodyWasDecoded && self->progressState) {
          self->progressState->downloadTotalBytes.store(-1, std::memory_order_relaxed);
        }
        if (!pendingRedirect && self->responseStatus >= 200U) self->responseHeadReady = true;
        return bytes;
      }
      const auto colon = line.find(':');
      if (colon == std::string_view::npos || colon == 0U) {
        self->callbackFailed = true;
        return CURL_WRITEFUNC_ERROR;
      }
      auto name = std::string(line.substr(0U, colon));
      auto value = std::string(trimAscii(line.substr(colon + 1U)));
      const auto lowerName = lowerAscii(name);
      if (lowerName == "location" && !value.empty()) {
        self->currentResponseHasLocation = true;
      }
      if (lowerName == "content-encoding" && self->decompress
          && isDecodedContentEncoding(value)) {
        self->responseBodyWasDecoded = true;
      }
      if (lowerName == "content-length" && self->progressState
          && !(self->decompress && self->responseBodyWasDecoded)) {
        std::uint64_t contentLength = 0U;
        const auto cl = trimAscii(value);
        const auto conv = std::from_chars(cl.data(), cl.data() + cl.size(), contentLength);
        if (!cl.empty() && conv.ec == std::errc{} && conv.ptr == cl.data() + cl.size()
            && contentLength <= static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)())) {
          self->progressState->downloadTotalBytes.store(
              static_cast<std::int64_t>(contentLength), std::memory_order_relaxed);
        }
      }
      if (lowerName == "set-cookie") {
        if (const auto cookie = detail::parseSetCookie(value); cookie.has_value()) {
          self->responseCookies.push_back(*cookie);
        }
      }
      self->responseHeaders.push_back({std::move(name), std::move(value)});
      return bytes;
    } catch (...) {
      std::lock_guard lock(self->ioMutex);
      self->callbackFailed = true;
      return CURL_WRITEFUNC_ERROR;
    }
  }
