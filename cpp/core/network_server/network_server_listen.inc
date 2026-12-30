// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// ServerCore listen 参数规范化与 PAL 分发（从 network_server_core.cpp 拆分，保持单文件 <= 35 KB）。

NetworkListenOptions ServerCore::normalizeOptions(NetworkListenOptions options) const {
  if (options.protocol != NetworkServerProtocolWire::TCP
      && options.protocol != NetworkServerProtocolWire::HTTP
      && options.protocol != NetworkServerProtocolWire::WebSocket
      && options.protocol != NetworkServerProtocolWire::HTTP2
      && options.protocol != NetworkServerProtocolWire::HTTP3
      && options.protocol != NetworkServerProtocolWire::UDS) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server protocol 非法");
  }
  if (options.udsPath.has_value()) {
    if (options.udsPath->empty() || options.udsPath->find('\0') != std::string::npos
        || options.udsPath->size() > 107U) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server udsPath 非法");
    }
    if (options.protocol != NetworkServerProtocolWire::UDS
        && options.protocol != NetworkServerProtocolWire::HTTP
        && options.protocol != NetworkServerProtocolWire::WebSocket) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server protocol 不支持 udsPath");
    }
  } else {
    if (options.protocol == NetworkServerProtocolWire::UDS) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "UDS Server 必须提供 udsPath");
    }
    if (options.endpoint.address.value.empty()) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server endpoint 非法");
    }
  }
  if (options.limits.maxSessions == 0U
      || options.limits.maxSessions > OFSN_LIMIT_SERVER_MAX_SESSIONS_HARD_MAX
      || options.limits.maxFrameBytes == 0U
      || options.limits.idleTimeoutMs == 0U || options.limits.acceptTimeoutMs == 0U
      || (options.limits.headerTimeoutMs.has_value() && *options.limits.headerTimeoutMs == 0U)
      || (options.limits.bodyTimeoutMs.has_value() && *options.limits.bodyTimeoutMs == 0U)
      || (options.limits.keepAliveTimeoutMs.has_value() && *options.limits.keepAliveTimeoutMs == 0U)
      || (options.limits.maxRequestsPerConnection.has_value() && *options.limits.maxRequestsPerConnection == 0U)
      || (options.limits.maxHeaderBytes.has_value() && *options.limits.maxHeaderBytes == 0U)
      || (options.limits.maxBodyBytes.has_value() && *options.limits.maxBodyBytes == 0ULL)) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server limits 非法");
  }
  if ((options.protocol == NetworkServerProtocolWire::TCP || options.protocol == NetworkServerProtocolWire::UDS)
      && options.limits.maxFrameBytes
          > static_cast<std::uint64_t>((std::numeric_limits<unsigned int>::max)())) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_RESOURCE_EXHAUSTED, "TCP maxFrameBytes 超过 Native Provider 单帧限制");
  }
  if (options.placement == NetworkServerPlacementWire::Gateway) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Server Gateway Provider 不可用");
  }
  if (options.placement != NetworkServerPlacementWire::Auto
      && options.placement != NetworkServerPlacementWire::Local) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server placement 非法");
  }
  if (options.tls.mode != ServerTLSModeWire::Disabled
      && options.tls.mode != ServerTLSModeWire::Terminate) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server TLS mode 非法");
  }
  if (options.tls.mode == ServerTLSModeWire::Terminate) {
    if (options.protocol == NetworkServerProtocolWire::UDS || options.udsPath.has_value()
        || !options.tls.certificateRef.has_value() || options.tls.certificateRef->empty()
        || !options.tls.privateKeyRef.has_value() || options.tls.privateKeyRef->empty()
        || (options.tls.clientTrustRef.has_value() && options.tls.clientTrustRef->empty())
        || (options.tls.requireClientCert && !options.tls.clientTrustRef.has_value())) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server TLS options 非法");
    }
  } else {
    if (options.protocol == NetworkServerProtocolWire::HTTP3) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP/3 必须启用 TLS Terminate");
    }
    if (options.tls.certificateRef.has_value() || options.tls.privateKeyRef.has_value()
        || options.tls.clientTrustRef.has_value() || options.tls.requireClientCert
        || !options.tls.alpnProtocols.empty() || options.tls.enableHttp2 || options.tls.enableHttp3) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server TLS disabled 不接受 TLS 选项");
    }
  }
  if (options.provider != network::pal::NetworkProviderMode::Auto
      && options.provider != network::pal::NetworkProviderMode::Native) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Server Provider mode 不可用");
  }
  return options;
}

std::unique_ptr<NetworkListenerCore> ServerCore::listen(
    const ofsn_context_t* context,
    NetworkListenOptions options) const {
  network::pal::requireNetworkRuntimeIdentity();
  options = normalizeOptions(std::move(options));
  network::pal::ServerProviderLimits providerLimits{};
  providerLimits.maxSessions = options.limits.maxSessions;
  providerLimits.maxFrameBytes = options.limits.maxFrameBytes;
  providerLimits.idleTimeoutMs = options.limits.idleTimeoutMs;
  providerLimits.acceptTimeoutMs = options.limits.acceptTimeoutMs;
  providerLimits.headerTimeoutMs = options.limits.headerTimeoutMs.value_or(15000U);
  providerLimits.bodyTimeoutMs = options.limits.bodyTimeoutMs.value_or(30000U);
  providerLimits.keepAliveTimeoutMs = options.limits.keepAliveTimeoutMs.value_or(options.limits.idleTimeoutMs);
  providerLimits.maxRequestsPerConnection = options.limits.maxRequestsPerConnection.value_or(1000U);
  providerLimits.maxHeaderBytes = options.limits.maxHeaderBytes.value_or(65536U);
  providerLimits.maxBodyBytes = options.limits.maxBodyBytes.value_or(options.limits.maxFrameBytes);
  providerLimits.allowedOrigins = options.limits.allowedOrigins;
  providerLimits.requireOrigin = options.limits.requireOrigin;
  auto provider = network::pal::listenNativeServer(
      context, options.provider, providerEndpoint(options.endpoint), options.limits.maxSessions,
      providerProtocol(options.protocol), options.limits.maxFrameBytes, options.limits.idleTimeoutMs,
      network::pal::ServerProviderTLSOptions{
          options.tls.mode == ServerTLSModeWire::Terminate,
          options.tls.certificateRef,
          options.tls.privateKeyRef,
          options.tls.clientTrustRef,
          options.tls.requireClientCert,
          options.tls.alpnProtocols,
          options.tls.enableHttp2,
          options.tls.enableHttp3},
      options.udsPath,
      providerLimits);
  return std::make_unique<NetworkListenerCore>(
      std::move(provider), options.protocol, options.placement, options.limits);
}
