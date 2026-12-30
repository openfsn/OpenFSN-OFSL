// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-http-client-lane
// HTTP Phase 3 C API 锚点共用辅助函数：权限复验、进度编码、Multipart Part 接线与同步执行包装。

void requireHTTPPermission(const ofsn_context_t* auth, std::string_view permission) {
  const ofsl::runtime::ContextLease context(auth);
  std::int32_t allowed = 0;
  const auto status = context.hasPermission(permission, &allowed);
  if (status != OFSN_OK) {
    throw network::pal::NetworkProviderError(status, "HTTP context 权限查询失败");
  }
  if (allowed == 0) {
    throw network::pal::NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "HTTP 操作未授权");
  }
}

[[nodiscard]] ByteStorage encodeProgress(const HTTPProgress& progressValue) {
  return ofsl::ofstd::encodeCanonicalJsonValue(CanonicalJsonValue::object({
      {"done", CanonicalJsonValue::boolean(progressValue.done)},
      {"downloadTotalBytes", progressValue.downloadTotalBytes.has_value()
          ? CanonicalJsonValue::unsignedInteger(*progressValue.downloadTotalBytes) : CanonicalJsonValue{}},
      {"downloadedBytes", CanonicalJsonValue::unsignedInteger(progressValue.downloadedBytes)},
      {"uploadTotalBytes", progressValue.uploadTotalBytes.has_value()
          ? CanonicalJsonValue::unsignedInteger(*progressValue.uploadTotalBytes) : CanonicalJsonValue{}},
      {"uploadedBytes", CanonicalJsonValue::unsignedInteger(progressValue.uploadedBytes)},
  }), kProgressDescriptor);
}

[[nodiscard]] NetworkHeaderWire normalizeMultipartPartHeader(NetworkHeaderWire header) {
  if (header.name.empty()) {
    throw std::invalid_argument("HTTP multipart part header name 非法");
  }
  constexpr std::string_view punctuation = "!#$%&'*+-.^_`|~";
  for (const char ch : header.name) {
    const bool isAsciiAlnum = (ch >= '0' && ch <= '9')
        || (ch >= 'A' && ch <= 'Z')
        || (ch >= 'a' && ch <= 'z');
    if (!isAsciiAlnum && punctuation.find(ch) == std::string_view::npos) {
      throw std::invalid_argument("HTTP multipart part header name 非法");
    }
  }
  for (const char ch : header.value) {
    const auto byte = static_cast<unsigned char>(ch);
    if (ch == '\r' || ch == '\n' || ch == '\0'
        || (byte < 0x20U && ch != '\t') || byte == 0x7fU) {
      throw std::invalid_argument("HTTP multipart part header value 非法");
    }
  }
  std::transform(header.name.begin(), header.name.end(), header.name.begin(), [](char value) {
    return (value >= 'A' && value <= 'Z') ? static_cast<char>(value + ('a' - 'A')) : value;
  });
  return header;
}

[[nodiscard]] bool attachMultipartPartsIfNeeded(
    const HTTPExecuteRequest& lowered,
    HTTPExecuteOptions& executeOptions,
    const std::uint8_t* requestBody,
    std::uint64_t requestBodyLength) {
  if (!lowered.body.has_value() || lowered.body->kind != 3) return false;
  if (!lowered.body->parts.has_value() || lowered.body->parts->empty()) {
    throw std::invalid_argument("HTTP multipart body parts 不能为空");
  }
  ofsl::ofstd::ValueStorage<HTTPMultipartPartPayload> parts;
  parts.reserve(lowered.body->parts->size());
  for (const auto& part : *lowered.body->parts) {
    if (part.offset > requestBodyLength || part.length > requestBodyLength - part.offset) {
      throw std::invalid_argument("HTTP multipart body range 非法");
    }
    HTTPMultipartPartPayload payload;
    payload.headers.entries.reserve(part.headers.entries.size());
    for (const auto& entry : part.headers.entries) {
      payload.headers.entries.push_back(normalizeMultipartPartHeader(entry));
    }
    const auto beginOffset = static_cast<std::size_t>(part.offset);
    const auto sliceLength = static_cast<std::size_t>(part.length);
    if (sliceLength != 0U) {
      const auto* bytes = reinterpret_cast<const std::byte*>(requestBody + beginOffset);
      payload.data.assign(bytes, bytes + sliceLength);
    }
    parts.push_back(std::move(payload));
  }
  executeOptions.multipartParts = std::move(parts);
  return true;
}

void performAddedExecute(
    const ofsn_context_t* auth,
    const HTTPStreamRequest& request,
    HTTPExecuteOptions options,
    std::span<const std::byte> requestBody,
    std::uint64_t maximumResponse,
    std::uint8_t* outInfo,
    std::uint64_t outInfoCapacity,
    std::uint64_t* outInfoLength,
    std::uint8_t* outBody,
    std::uint64_t outBodyCapacity,
    std::uint64_t* outBodyLength) {
  const bool usesMultipart = options.multipartFields.has_value() || options.multipartParts.has_value();
  auto exchange = HTTPCore{}.openForExecute(auth, request, std::move(options));
  const std::span<const std::byte> bodyToWrite = usesMultipart
      ? std::span<const std::byte>{}
      : requestBody;
  static_cast<void>(exchange->writeForExecute(bodyToWrite, true));
  const auto encodedInfo = encodeExecuteInfo(exchange->infoForExecute());
  std::vector<std::byte> responseBody;
  responseBody.reserve(static_cast<std::size_t>(std::min<std::uint64_t>(maximumResponse, 1048576U)));
  bool end = false;
  while (!end) {
    auto chunk = exchange->readForExecute(1048576U);
    if (chunk.data.size() > maximumResponse - responseBody.size()) {
      throw network::pal::NetworkProviderError(
          OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP execute response 超过 maxResponseBytes");
    }
    responseBody.insert(responseBody.end(), chunk.data.begin(), chunk.data.end());
    end = chunk.end;
  }
  const auto infoStatus = copyBytes(
      std::span<const std::byte>(
          reinterpret_cast<const std::byte*>(encodedInfo.data()), encodedInfo.size()),
      outInfo, outInfoCapacity, outInfoLength);
  if (infoStatus != OFSN_OK) {
    throw network::pal::NetworkProviderError(infoStatus, "HTTP execute head 输出缓冲不足");
  }
  const auto bodyStatus = copyBytes(responseBody, outBody, outBodyCapacity, outBodyLength);
  if (bodyStatus != OFSN_OK) {
    throw network::pal::NetworkProviderError(bodyStatus, "HTTP execute body 输出缓冲不足");
  }
}
