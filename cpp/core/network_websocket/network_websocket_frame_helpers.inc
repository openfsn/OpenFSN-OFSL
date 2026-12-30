// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// WebSocket v2.17 选项校验与 PAL 转发辅助。

inline void normalizeWebSocketV217Options(const WebSocketConnectOptions& options) {
  const auto checkNonEmpty = [](const std::optional<std::string>& v, const char* msg) {
    if (v.has_value() && v->empty()) throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, msg);
  };
  checkNonEmpty(options.clientCertificateRef, "WebSocket clientCertificateRef 不能为空");
  checkNonEmpty(options.clientPrivateKeyRef, "WebSocket clientPrivateKeyRef 不能为空");
  checkNonEmpty(options.pinnedCertSha256Hex, "WebSocket pinnedCertSha256Hex 不能为空");
  checkNonEmpty(options.pinnedSpkiSha256Base64, "WebSocket pinnedSpkiSha256Base64 不能为空");
  checkNonEmpty(options.connectAddress, "WebSocket connectAddress 不能为空");
  checkNonEmpty(options.sniHostname, "WebSocket sniHostname 不能为空");
  if (options.clientCertificateRef.has_value() != options.clientPrivateKeyRef.has_value()) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_INVALID_ARG, "WebSocket clientCertificateRef 与 clientPrivateKeyRef 必须成对提供");
  }
}

inline void forwardWebSocketV217Options(
    const WebSocketConnectOptions& options,
    network::pal::WebSocketProviderConnectOptions& providerOptions) {
  providerOptions.clientCertificateRef = options.clientCertificateRef;
  providerOptions.clientPrivateKeyRef = options.clientPrivateKeyRef;
  providerOptions.pinnedCertSha256Hex = options.pinnedCertSha256Hex;
  providerOptions.pinnedSpkiSha256Base64 = options.pinnedSpkiSha256Base64;
  providerOptions.connectAddress = options.connectAddress;
  providerOptions.sniHostname = options.sniHostname;
  providerOptions.rejectPrivateIp = options.rejectPrivateIp.value_or(true);
}
