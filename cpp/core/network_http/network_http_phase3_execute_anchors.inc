// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-http-client-lane
// HTTP Phase 3 executeWithProxy / executeMultipart / cookieJarExecute 同步执行锚点。

ofsn_status_t executeWithProxy(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    const std::uint8_t* requestBody,
    std::uint64_t requestBodyLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* outInfo,
    std::uint64_t outInfoCapacity,
    std::uint64_t* outInfoLength,
    std::uint8_t* outBody,
    std::uint64_t outBodyCapacity,
    std::uint64_t* outBodyLength) noexcept {
  if (outInfoLength == nullptr || outBodyLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outInfoLength = 0;
  *outBodyLength = 0;
  if ((request == nullptr && requestLength != 0)
      || (requestBody == nullptr && requestBodyLength != 0)
      || (options == nullptr && optionsLength != 0)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (requestLength == 0 || optionsLength == 0) return OFSN_ERR_INVALID_ARG;
  if (requestBodyLength > kMaxV213PayloadBytes
      || requestBodyLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return translateAnchor([&] {
    const auto requestValue = ofsl::ofstd::decodeCanonicalJsonValue(
        bytesOf(request, requestLength), kExecuteRequestDescriptor);
    const auto lowered = lowerExecuteRequest(requestValue);
    validateExecuteBody(lowered, requestBodyLength);
    auto executeOptions = decodeExecuteOptions(options, optionsLength);
    if (!executeOptions.proxy.has_value()) {
      throw std::invalid_argument("HTTP executeWithProxy 必须提供 proxy");
    }
    const auto maximumResponse = executeOptions.maxResponseBytes.value_or(kMaxV213PayloadBytes);
    if (maximumResponse == 0 || maximumResponse > kMaxV213PayloadBytes) {
      throw std::invalid_argument("HTTP executeWithProxy 响应上限必须为 1..16 MiB");
    }
    const bool isMultipart = attachMultipartPartsIfNeeded(
        lowered, executeOptions, requestBody, requestBodyLength);
    const auto* body = reinterpret_cast<const std::byte*>(requestBody);
    performAddedExecute(
        auth, lowered.request, std::move(executeOptions),
        isMultipart ? std::span<const std::byte>{}
                    : std::span<const std::byte>(body, static_cast<std::size_t>(requestBodyLength)),
        maximumResponse, outInfo, outInfoCapacity, outInfoLength,
        outBody, outBodyCapacity, outBodyLength);
  });
}

ofsn_status_t executeMultipart(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    const std::uint8_t* fields,
    std::uint64_t fieldsLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* outInfo,
    std::uint64_t outInfoCapacity,
    std::uint64_t* outInfoLength,
    std::uint8_t* outBody,
    std::uint64_t outBodyCapacity,
    std::uint64_t* outBodyLength) noexcept {
  if (outInfoLength == nullptr || outBodyLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outInfoLength = 0;
  *outBodyLength = 0;
  if ((request == nullptr && requestLength != 0)
      || (fields == nullptr && fieldsLength != 0)
      || (options == nullptr && optionsLength != 0)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (requestLength == 0 || fieldsLength == 0) return OFSN_ERR_INVALID_ARG;
  if (fieldsLength > kMaxExecuteBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return translateAnchor([&] {
    const auto requestValue = ofsl::ofstd::decodeCanonicalJsonValue(
        bytesOf(request, requestLength), kExecuteRequestDescriptor);
    const auto lowered = lowerExecuteRequest(requestValue);
    if (lowered.body.has_value()) {
      throw std::invalid_argument("HTTP executeMultipart request 不得另含 body");
    }
    const auto fieldValue = ofsl::ofstd::decodeCanonicalJsonValue(
        bytesOf(fields, fieldsLength, kMaxExecuteBytes), kMultipartFormFieldArrayDescriptor);
    auto executeOptions = decodeExecuteOptions(options, optionsLength);
    executeOptions.multipartFields = lowerMultipartFields(fieldValue);
    const auto maximumResponse = executeOptions.maxResponseBytes.value_or(kMaxV213PayloadBytes);
    if (maximumResponse == 0 || maximumResponse > kMaxV213PayloadBytes) {
      throw std::invalid_argument("HTTP executeMultipart 响应上限必须为 1..16 MiB");
    }
    performAddedExecute(
        auth, lowered.request, std::move(executeOptions), {}, maximumResponse,
        outInfo, outInfoCapacity, outInfoLength, outBody, outBodyCapacity, outBodyLength);
  });
}

ofsn_status_t cookieJarExecute(
    const ofsn_context_t* auth,
    ofsn_http_cookie_jar_t* jar,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    const std::uint8_t* requestBody,
    std::uint64_t requestBodyLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* outInfo,
    std::uint64_t outInfoCapacity,
    std::uint64_t* outInfoLength,
    std::uint8_t* outBody,
    std::uint64_t outBodyCapacity,
    std::uint64_t* outBodyLength) noexcept {
  if (outInfoLength == nullptr || outBodyLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outInfoLength = 0;
  *outBodyLength = 0;
  if (jar == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if ((request == nullptr && requestLength != 0)
      || (requestBody == nullptr && requestBodyLength != 0)
      || (options == nullptr && optionsLength != 0)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (requestLength == 0) return OFSN_ERR_INVALID_ARG;
  if (requestBodyLength > kMaxV213PayloadBytes
      || requestBodyLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return translateAnchor([&] {
    auto jarProvider = borrowCookieJarHandle(jar);
    if (!jarProvider || jarProvider->isDisposed()) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP Cookie Jar 已释放");
    }
    const auto requestValue = ofsl::ofstd::decodeCanonicalJsonValue(
        bytesOf(request, requestLength), kExecuteRequestDescriptor);
    const auto lowered = lowerExecuteRequest(requestValue);
    validateExecuteBody(lowered, requestBodyLength);
    auto executeOptions = decodeExecuteOptions(options, optionsLength);
    const auto maximumResponse = executeOptions.maxResponseBytes.value_or(kMaxV213PayloadBytes);
    if (maximumResponse == 0 || maximumResponse > kMaxV213PayloadBytes) {
      throw std::invalid_argument("HTTP cookieJarExecute 响应上限必须为 1..16 MiB");
    }
    executeOptions.cookieJar = std::move(jarProvider);
    const bool isMultipart = attachMultipartPartsIfNeeded(
        lowered, executeOptions, requestBody, requestBodyLength);
    const auto* body = reinterpret_cast<const std::byte*>(requestBody);
    performAddedExecute(
        auth, lowered.request, std::move(executeOptions),
        isMultipart ? std::span<const std::byte>{}
                    : std::span<const std::byte>(body, static_cast<std::size_t>(requestBodyLength)),
        maximumResponse, outInfo, outInfoCapacity, outInfoLength,
        outBody, outBodyCapacity, outBodyLength);
  });
}
