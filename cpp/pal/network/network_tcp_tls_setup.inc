// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// TCP 底层 libuv raw read/write 与 AWS-LC TLS 握手挂载辅助实现。

std::size_t readRawTCP(
    LibuvTCPState& state,
    std::span<std::byte> output,
    std::uint32_t timeoutMs,
    const TCPOperationControl* control,
    const std::atomic<bool>* outerDisposed = nullptr) {
  if (output.empty()) return 0U;
  TCPReadOperation operation;
  operation.state = &state;
  operation.deadline = makeNetworkOperationDeadline(timeoutMs);
  operation.control = control;
  operation.payload.resize(output.size());
  bool timerInitialized = false;
  try {
    state.runtime.invoke([&state, &operation, &timerInitialized](uv_loop_t& loop) {
      operation.timer.data = &operation;
      state.activeRead = &operation;
      if (const auto status = uv_read_start(state.stream(),
                                             onTCPReadAllocate, onTCPRead); status != 0) {
        state.activeRead = nullptr;
        throwLibuvError(status, "libuv TCP read 启动失败");
      }
      if (const auto status = uv_timer_init(&loop, &operation.timer); status != 0) {
        (void)uv_read_stop(state.stream());
        state.activeRead = nullptr;
        throwLibuvError(status, "libuv TCP read timer 初始化失败");
      }
      timerInitialized = true;
      const auto interval = deadlinePollIntervalMs(operation.deadline);
      (void)uv_timer_start(&operation.timer, onTCPReadDeadline, interval, interval);
    });
  } catch (...) {
    if (timerInitialized) closeTimer(state.runtime, operation.timer);
    throw;
  }
  waitForCompletion(operation);
  state.runtime.invokeCleanup([&state](uv_loop_t&) { state.activeRead = nullptr; });
  closeTimer(state.runtime, operation.timer);
  if ((outerDisposed != nullptr && outerDisposed->load()) || state.disposed.load()) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "TCP socket 已释放");
  }
  if (operation.cancelled) throw NetworkProviderError(OFSN_ERR_BUSY, "TCP read 已取消");
  if (operation.timedOut) throw NetworkProviderError(OFSN_ERR_TIMEOUT, "TCP read 超时");
  if (operation.status != 0) throwLibuvError(operation.status, "libuv TCP read 失败");
  if (!operation.payload.empty()) {
    std::memcpy(output.data(), operation.payload.data(), operation.payload.size());
  }
  return operation.payload.size();
}

void writeRawTCP(
    LibuvTCPState& state,
    std::span<const std::byte> data,
    std::uint32_t timeoutMs,
    const TCPOperationControl* control,
    const std::atomic<bool>* outerDisposed = nullptr) {
  if (data.empty()) return;
  TCPWriteOperation operation;
  operation.state = &state;
  operation.deadline = makeNetworkOperationDeadline(timeoutMs);
  operation.control = control;
  bool timerInitialized = false;
  try {
    state.runtime.invoke([&state, &operation, data, &timerInitialized](uv_loop_t& loop) {
      operation.request.data = &operation;
      operation.timer.data = &operation;
      if (const auto status = uv_timer_init(&loop, &operation.timer); status != 0) {
        throwLibuvError(status, "libuv TCP write timer 初始化失败");
      }
      timerInitialized = true;
      auto buffer = uv_buf_init(const_cast<char*>(reinterpret_cast<const char*>(data.data())),
                                static_cast<unsigned int>(data.size()));
      if (const auto status = uv_write(&operation.request, state.stream(),
                                       &buffer, 1, onTCPWrite); status != 0) {
        throwLibuvError(status, "libuv TCP write 启动失败");
      }
      const auto interval = deadlinePollIntervalMs(operation.deadline);
      (void)uv_timer_start(&operation.timer, onTCPWriteDeadline, interval, interval);
    });
  } catch (...) {
    if (timerInitialized) closeTimer(state.runtime, operation.timer);
    throw;
  }
  waitForCompletion(operation);
  closeTimer(state.runtime, operation.timer);
  if ((outerDisposed != nullptr && outerDisposed->load()) || state.disposed.load()) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "TCP socket 已释放");
  }
  if (operation.cancelled) throw NetworkProviderError(OFSN_ERR_BUSY, "TCP write 已取消");
  if (operation.timedOut) throw NetworkProviderError(OFSN_ERR_TIMEOUT, "TCP write 超时");
  if (operation.status != 0) throwLibuvError(operation.status, "libuv TCP write 失败");
}

std::size_t tcpTlsReadRaw(
    void* ctx,
    std::span<std::byte> output,
    std::uint32_t timeoutMs,
    NetworkTLSOperationCheck,
    void* opCtx) {
  return readRawTCP(*static_cast<LibuvTCPState*>(ctx), output, timeoutMs,
                    static_cast<const TCPOperationControl*>(opCtx));
}

void tcpTlsWriteAllRaw(
    void* ctx,
    std::span<const std::byte> input,
    std::uint32_t timeoutMs,
    NetworkTLSOperationCheck,
    void* opCtx) {
  writeRawTCP(*static_cast<LibuvTCPState*>(ctx), input, timeoutMs,
              static_cast<const TCPOperationControl*>(opCtx));
}

void checkTCPControlOp(void* opaque) {
  requireNotCancelled(static_cast<const TCPOperationControl*>(opaque));
}

void attachTlsToState(
    const ofsl::runtime::ContextLease& context,
    LibuvTCPState& state,
    const TCPProviderEndpoint& endpoint,
    const TCPProviderConnectOptions& options,
    const TCPOperationControl* control,
    NetworkOperationDeadline deadline) {
  if (options.clientCertificateRef.has_value() != options.clientPrivateKeyRef.has_value()) {
    throw NetworkProviderError(
        OFSN_ERR_INVALID_ARG, "TCP clientCertificateRef 与 clientPrivateKeyRef 必须成对提供");
  }
  if (options.pinnedCertSha256Hex.has_value()
      && !normalizeSha256HexPin(*options.pinnedCertSha256Hex).has_value()) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TCP pinnedCertSha256Hex 格式非法");
  }
  if (options.pinnedSpkiSha256Base64.has_value()
      && !isValidSha256Base64Pin(*options.pinnedSpkiSha256Base64)) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TCP pinnedSpkiSha256Base64 格式非法");
  }
  ResolvedTLSMaterial trustMat;
  ResolvedTLSMaterial certMat;
  ResolvedTLSMaterial keyMat;
  if (options.trustRef.has_value()) {
    trustMat = resolveTLSMaterial(context, options.trustRef, OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE);
  }
  if (options.clientCertificateRef.has_value()) {
    certMat = resolveTLSMaterial(context, options.clientCertificateRef, OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE);
    keyMat = resolveTLSMaterial(context, options.clientPrivateKeyRef, OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY);
    validateTLSCertificatePrivateKeyPair(certMat.bytes(), keyMat.bytes());
  }
  NetworkTLSClientOptions tlsOpts;
  detail::CleanseVectorGuard clientKeyGuard(tlsOpts.clientKeyBytes);
  tlsOpts.peerHost = state.local ? std::string{} : endpoint.address;
  tlsOpts.sniHostname = options.sniHostname.value_or("");
  if (trustMat.explicitMaterial()) {
    const auto s = trustMat.bytes();
    tlsOpts.trustBytes.assign(s.begin(), s.end());
    trustMat.clear();
  }
  if (certMat.explicitMaterial()) {
    const auto cs = certMat.bytes();
    tlsOpts.clientCertBytes.assign(cs.begin(), cs.end());
    const auto ks = keyMat.bytes();
    tlsOpts.clientKeyBytes.assign(ks.begin(), ks.end());
    certMat.clear();
    keyMat.clear();
  }
  if (options.pinnedCertSha256Hex.has_value()) {
    tlsOpts.pinnedCertSha256Hex = normalizeSha256HexPin(*options.pinnedCertSha256Hex);
  }
  tlsOpts.pinnedSpkiSha256Base64 = options.pinnedSpkiSha256Base64;
  if (options.alpnProtocols.has_value()) tlsOpts.alpnProtocols = *options.alpnProtocols;
  const NetworkTLSRawTransport rawTransport{&state, &tcpTlsReadRaw, &tcpTlsWriteAllRaw};
  const auto remaining = remainingNetworkOperationTimeoutMs(deadline);
  const auto handshakeBudget = remaining == 0U ? 1U : static_cast<std::uint32_t>(remaining);
  state.tlsSocket = NetworkTLSSocket::connect(
      rawTransport, tlsOpts, handshakeBudget, &checkTCPControlOp, const_cast<TCPOperationControl*>(control));
}
