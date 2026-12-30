// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
// network_quic PAL 客户端连接、服务端监听/Retry/接收、流读写与 RFC 9221 Datagram 接口实现。

#include "network_quic_internal.hpp"

#include <openssl/crypto.h>
#include <openssl/err.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::network::pal {
namespace {

using namespace quic_detail;

[[nodiscard]] std::chrono::steady_clock::time_point makeDeadline(std::uint32_t timeoutMs) {
  return std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
}

void onUdpAlloc(uv_handle_t*, std::size_t suggested, uv_buf_t* buf) noexcept {
  const auto allocLen = (std::max)(suggested, static_cast<std::size_t>(65536U));
  auto* mem = new (std::nothrow) char[allocLen];
  *buf = uv_buf_init(mem, mem != nullptr ? static_cast<unsigned int>(allocLen) : 0U);
}

void onClientUdpRecv(
    uv_udp_t* handle,
    ssize_t nread,
    const uv_buf_t* buf,
    const sockaddr* addr,
    unsigned) noexcept {
  std::unique_ptr<char[]> guard(buf != nullptr ? buf->base : nullptr);
  if (nread <= 0 || addr == nullptr || handle == nullptr || handle->data == nullptr) return;
  auto* box = static_cast<QuicUvHandleBox<uv_udp_t, QuicConnState>*>(handle->data);
  auto state = box->owner.lock();
  if (!state || state->disposed.load(std::memory_order_acquire)
      || state->closed.load(std::memory_order_acquire) || state->conn == nullptr) {
    return;
  }
  int remoteLen = addr->sa_family == AF_INET ? static_cast<int>(sizeof(sockaddr_in))
                                             : static_cast<int>(sizeof(sockaddr_in6));
  ngtcp2_path path{
      {reinterpret_cast<sockaddr*>(&state->localAddr), static_cast<ngtcp2_socklen>(state->localAddrLen)},
      {const_cast<sockaddr*>(addr), static_cast<ngtcp2_socklen>(remoteLen)},
      nullptr};
  ngtcp2_pkt_info pi{};
  const int rv = ngtcp2_conn_read_pkt(
      state->conn, &path, &pi,
      reinterpret_cast<const std::uint8_t*>(buf->base),
      static_cast<std::size_t>(nread),
      nowNanoseconds());
  if (rv != 0) {
    handleConnReadErrorOnLoop(state, rv);
    return;
  }
  flushWritesOnLoop(state);
}

void freeAlpnProtocolsExData(void*, void* ptr, CRYPTO_EX_DATA*, int, long, void*) noexcept {
  delete static_cast<std::shared_ptr<const std::vector<std::string>>*>(ptr);
}

int alpnExDataIndex() noexcept {
  static const int idx = SSL_CTX_get_ex_new_index(0, nullptr, nullptr, nullptr, freeAlpnProtocolsExData);
  return idx;
}

int alpnSelectCallback(
    SSL*,
    const unsigned char** out,
    unsigned char* outlen,
    const unsigned char* in,
    unsigned int inlen,
    void* arg) noexcept {
  const auto* protocols = static_cast<const std::vector<std::string>*>(arg);
  if (protocols == nullptr) return SSL_TLSEXT_ERR_ALERT_FATAL;
  for (const auto& allowed : *protocols) {
    std::size_t offset = 0U;
    while (offset < inlen) {
      const auto protoLen = static_cast<std::size_t>(in[offset]);
      ++offset;
      if (offset + protoLen > inlen) break;
      if (protoLen == allowed.size()
          && std::memcmp(in + offset, allowed.data(), protoLen) == 0) {
        *out = in + offset;
        *outlen = static_cast<unsigned char>(protoLen);
        return SSL_TLSEXT_ERR_OK;
      }
      offset += protoLen;
    }
  }
  return SSL_TLSEXT_ERR_ALERT_FATAL;
}

void sendServerRetryOnLoop(
    QuicListenerState& listener,
    const ngtcp2_pkt_hd& clientHd,
    const sockaddr* remoteAddr,
    int remoteLen,
    std::size_t incomingLen) noexcept {
  ngtcp2_cid retryScid{};
  retryScid.datalen = kQuicServerScidLen;
  if (RAND_bytes(retryScid.data, static_cast<int>(retryScid.datalen)) != 1) return;
  std::array<std::uint8_t, NGTCP2_CRYPTO_MAX_RETRY_TOKENLEN2> token{};
  const auto tokenLen = ngtcp2_crypto_generate_retry_token2(
      token.data(),
      listener.retrySecret.data(),
      listener.retrySecret.size(),
      clientHd.version,
      remoteAddr,
      static_cast<ngtcp2_socklen>(remoteLen),
      &retryScid,
      &clientHd.dcid,
      nowNanoseconds());
  if (tokenLen < 0) return;
  const std::size_t cap = (std::min)(
      static_cast<std::size_t>(NGTCP2_MAX_UDP_PAYLOAD_SIZE),
      incomingLen * 3U);
  std::vector<std::uint8_t> pkt(cap);
  const auto nwrite = ngtcp2_crypto_write_retry(
      pkt.data(),
      pkt.size(),
      clientHd.version,
      &clientHd.scid,
      &retryScid,
      &clientHd.dcid,
      token.data(),
      static_cast<std::size_t>(tokenLen));
  if (nwrite <= 0) return;
  pkt.resize(static_cast<std::size_t>(nwrite));
  if (listener.udpBox != nullptr) {
    sendUdpPacketOnLoop(listener.udpBox->handle, remoteAddr, std::move(pkt));
  }
}

void sendStatelessCloseOnLoop(
    QuicListenerState& listener,
    const ngtcp2_pkt_hd& clientHd,
    const sockaddr* remoteAddr,
    std::uint64_t transportErrCode) noexcept {
  std::array<std::uint8_t, NGTCP2_MAX_UDP_PAYLOAD_SIZE> pkt{};
  const auto nwrite = ngtcp2_crypto_write_connection_close(
      pkt.data(),
      pkt.size(),
      clientHd.version,
      &clientHd.scid,
      &clientHd.dcid,
      transportErrCode,
      nullptr,
      0U);
  if (nwrite <= 0 || listener.udpBox == nullptr) return;
  sendUdpPacketOnLoop(
      listener.udpBox->handle,
      remoteAddr,
      std::vector<std::uint8_t>(pkt.data(), pkt.data() + static_cast<std::size_t>(nwrite)));
}

void acceptNewServerConnectionOnLoop(
    const std::shared_ptr<QuicListenerState>& listener,
    const sockaddr* remoteAddr,
    int remoteLen,
    const std::uint8_t* data,
    std::size_t len) noexcept {
  ngtcp2_pkt_hd hd{};
  if (ngtcp2_accept(&hd, data, len) != 0 || hd.type != NGTCP2_PKT_INITIAL) return;

  ngtcp2_cid ocid{};
  const ngtcp2_cid* pocid = nullptr;
  bool tokenValidated = false;
  if (listener->enableAddressValidation) {
    if (hd.tokenlen == 0U) {
      sendServerRetryOnLoop(*listener, hd, remoteAddr, remoteLen, len);
      return;
    }
    if (hd.token[0] != NGTCP2_CRYPTO_TOKEN_MAGIC_RETRY2
        || ngtcp2_crypto_verify_retry_token2(
               &ocid,
               hd.token,
               hd.tokenlen,
               listener->retrySecret.data(),
               listener->retrySecret.size(),
               hd.version,
               remoteAddr,
               static_cast<ngtcp2_socklen>(remoteLen),
               &hd.dcid,
               10ULL * NGTCP2_SECONDS,
               nowNanoseconds()) != 0) {
      sendStatelessCloseOnLoop(*listener, hd, remoteAddr, NGTCP2_INVALID_TOKEN);
      return;
    }
    pocid = &ocid;
    tokenValidated = true;
  }

  std::erase_if(listener->activeConns, [](const std::shared_ptr<QuicConnState>& c) {
    return !c || c->closed.load(std::memory_order_acquire) || c->disposed.load(std::memory_order_acquire);
  });
  if (listener->activeConns.size() >= listener->maxConnections) {
    sendStatelessCloseOnLoop(*listener, hd, remoteAddr, NGTCP2_CONNECTION_REFUSED);
    return;
  }

  auto connState = std::make_shared<QuicConnState>();
  connState->isServer = true;
  connState->ownsUdp = false;
  connState->loop = listener->loop;
  connState->listenerWeak = listener;
  connState->listenerAlpnRef = listener->alpnProtocols;
  connState->localAddr = listener->localAddr;
  connState->localAddrLen = listener->localAddrLen;
  std::memcpy(&connState->remoteAddr, remoteAddr, static_cast<std::size_t>(remoteLen));
  connState->remoteAddrLen = remoteLen;
  connState->addressValidated = tokenValidated;
  connState->providerIdentity = listener->providerIdentity;

  ngtcp2_cid scid{};
  scid.datalen = kQuicServerScidLen;
  if (RAND_bytes(scid.data, static_cast<int>(scid.datalen)) != 1) return;

  ngtcp2_settings settings{};
  ngtcp2_settings_default(&settings);
  settings.initial_ts = nowNanoseconds();
  settings.token = hd.token;
  settings.tokenlen = hd.tokenlen;
  settings.token_type = tokenValidated ? NGTCP2_TOKEN_TYPE_RETRY : NGTCP2_TOKEN_TYPE_UNKNOWN;

  ngtcp2_transport_params params{};
  ngtcp2_transport_params_default(&params);
  params.initial_max_streams_bidi = 100U;
  params.initial_max_streams_uni = 100U;
  params.initial_max_stream_data_bidi_local = 256U * 1024U;
  params.initial_max_stream_data_bidi_remote = 256U * 1024U;
  params.initial_max_stream_data_uni = 256U * 1024U;
  params.initial_max_data = 1024U * 1024U;
  params.max_idle_timeout = static_cast<std::uint64_t>(listener->idleTimeoutMs) * NGTCP2_MILLISECONDS;
  params.max_datagram_frame_size = listener->maxDatagramFrameSize;
  params.original_dcid = pocid != nullptr ? *pocid : hd.dcid;
  params.original_dcid_present = 1U;
  if (pocid != nullptr) {
    params.retry_scid = hd.dcid;
    params.retry_scid_present = 1U;
  }

  ngtcp2_path path{
      {reinterpret_cast<sockaddr*>(&connState->localAddr), static_cast<ngtcp2_socklen>(connState->localAddrLen)},
      {reinterpret_cast<sockaddr*>(&connState->remoteAddr), static_cast<ngtcp2_socklen>(connState->remoteAddrLen)},
      nullptr};
  const auto callbacks = makeNgtcp2Callbacks(true);
  if (ngtcp2_conn_server_new(
          &connState->conn, &hd.scid, &scid, &path, hd.version,
          &callbacks, &settings, &params, nullptr, connState.get()) != 0) {
    return;
  }

  connState->ssl = SSL_new(listener->sslCtx);
  if (connState->ssl == nullptr) return;
  connState->connRef.get_conn = [](ngtcp2_crypto_conn_ref* r) noexcept -> ngtcp2_conn* {
    return static_cast<QuicConnState*>(r->user_data)->conn;
  };
  connState->connRef.user_data = connState.get();
  SSL_set_app_data(connState->ssl, &connState->connRef);
  SSL_set_accept_state(connState->ssl);
  ngtcp2_conn_set_tls_native_handle(connState->conn, connState->ssl);

  auto* timerBox = new (std::nothrow) QuicUvHandleBox<uv_timer_t, QuicConnState>();
  if (timerBox != nullptr) {
    timerBox->owner = connState;
    if (uv_timer_init(listener->loop, &timerBox->handle) == 0) {
      timerBox->handle.data = timerBox;
      connState->timerBox = timerBox;
    } else {
      delete timerBox;
    }
  }

  connState->registeredCids.push_back(scid);
  listener->cidMap.insert_or_assign(cidKey(scid), connState);
  if (!tokenValidated) {
    connState->initialClientDcid = hd.dcid;
    listener->initialDcidMap.insert_or_assign(cidKey(hd.dcid), connState);
  }
  listener->activeConns.push_back(connState);

  ngtcp2_pkt_info pi{};
  const int rv = ngtcp2_conn_read_pkt(connState->conn, &path, &pi, data, len, nowNanoseconds());
  if (rv != 0) {
    handleConnReadErrorOnLoop(connState, rv);
    return;
  }
  flushWritesOnLoop(connState);
}

void onListenerUdpRecv(
    uv_udp_t* handle,
    ssize_t nread,
    const uv_buf_t* buf,
    const sockaddr* addr,
    unsigned) noexcept {
  std::unique_ptr<char[]> guard(buf != nullptr ? buf->base : nullptr);
  if (nread <= 0 || addr == nullptr || handle == nullptr || handle->data == nullptr) return;
  auto* box = static_cast<QuicUvHandleBox<uv_udp_t, QuicListenerState>*>(handle->data);
  auto listener = box->owner.lock();
  if (!listener || listener->disposed.load(std::memory_order_acquire)) return;

  const auto* pkt = reinterpret_cast<const std::uint8_t*>(buf->base);
  const auto len = static_cast<std::size_t>(nread);
  ngtcp2_version_cid vc{};
  if (ngtcp2_pkt_decode_version_cid(&vc, pkt, len, kQuicServerScidLen) != 0) return;

  const auto key = cidKey(vc.dcid, vc.dcidlen);
  std::shared_ptr<QuicConnState> target;
  if (const auto it = listener->cidMap.find(key); it != listener->cidMap.end()) {
    target = it->second;
  } else if (const auto it2 = listener->initialDcidMap.find(key); it2 != listener->initialDcidMap.end()) {
    target = it2->second;
  }
  const int remoteLen = addr->sa_family == AF_INET ? static_cast<int>(sizeof(sockaddr_in))
                                                   : static_cast<int>(sizeof(sockaddr_in6));
  if (!target) {
    acceptNewServerConnectionOnLoop(listener, addr, remoteLen, pkt, len);
    return;
  }
  if (target->disposed.load(std::memory_order_acquire)
      || target->closed.load(std::memory_order_acquire) || target->conn == nullptr) {
    return;
  }
  ngtcp2_path path{
      {reinterpret_cast<sockaddr*>(&target->localAddr), static_cast<ngtcp2_socklen>(target->localAddrLen)},
      {const_cast<sockaddr*>(addr), static_cast<ngtcp2_socklen>(remoteLen)},
      nullptr};
  ngtcp2_pkt_info pi{};
  const int rv = ngtcp2_conn_read_pkt(target->conn, &path, &pi, pkt, len, nowNanoseconds());
  if (rv != 0) {
    handleConnReadErrorOnLoop(target, rv);
    return;
  }
  flushWritesOnLoop(target);
}

[[nodiscard]] NetworkProviderIdentity resolveQuicProviderIdentity(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    std::string_view operationPermission) {
  if (requested != NetworkProviderMode::Auto && requested != NetworkProviderMode::Native) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Native QUIC 不支持请求的 Provider mode");
  }
  const NetworkProviderAuthorization auth{
      {std::string(operationPermission)}, {NetworkProviderMode::Native}, NetworkPlacement::Local};
  const NetworkProviderResolver resolver({{NetworkProviderMode::Native, true}});
  const auto decision = resolver.resolve(
      NetworkUnitId::QUIC, NetworkPlatform::Native, requested, auth);
  const NetworkProviderFactory factory;
  auto unit = factory.create(NetworkUnitId::QUIC, context, decision);
  return unit->identity();
}

}  // namespace

std::unique_ptr<NetworkQuicConnectionProvider> connectNativeQUIC(
    const ofsl::runtime::ContextLease& context,
    const QuicEndpoint& endpoint,
    const QuicConnectOptions& options) {
  if (options.alpnProtocols.empty()) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC alpnProtocols 不能为空");
  }
  if (options.clientCertificateRef.has_value() != options.clientPrivateKeyRef.has_value()) {
    throw NetworkProviderError(
        OFSN_ERR_INVALID_ARG, "QUIC clientCertificateRef 与 clientPrivateKeyRef 必须成对提供");
  }
  std::optional<std::string> normalizedCertPin;
  if (options.pinnedCertSha256Hex.has_value()) {
    normalizedCertPin = normalizeSha256HexPin(*options.pinnedCertSha256Hex);
    if (!normalizedCertPin.has_value()) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC pinnedCertSha256Hex 格式非法");
    }
  }
  if (options.pinnedSpkiSha256Base64.has_value()
      && !isValidSha256Base64Pin(*options.pinnedSpkiSha256Base64)) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC pinnedSpkiSha256Base64 格式非法");
  }
  // 提前校验显式 sniHostname 格式，确保非法参数优先返回 INVALID_ARG 而不被默认 SSRF 掩盖。
  if (options.sniHostname.has_value()) {
    const std::string sniHost = stripBracketsAndZone(*options.sniHostname);
    if (sniHost.empty() || (!isIpLiteralHost(sniHost) && !isValidDnsHostname(sniHost))) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC 客户端 sniHostname 必须为合法 DNS 主机名");
    }
  }
  if (options.timeoutMs == 0U) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "QUIC connect timeoutMs=0 不等待");
  }
  const auto identity = resolveQuicProviderIdentity(
      context, options.provider, "network.quic.connect");

  sockaddr_storage remoteAddr{};
  int remoteLen = 0;
  toSockaddr(endpoint, remoteAddr, remoteLen);
  if (options.rejectPrivateIp
      && isPrivateOrReservedSockaddr(reinterpret_cast<const sockaddr*>(&remoteAddr))) {
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "QUIC SSRF 防护拦截私网或保留 IP 连接");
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

  auto state = std::make_shared<QuicConnState>();
  state->isServer = false;
  state->ownsUdp = true;
  state->remoteAddr = remoteAddr;
  state->remoteAddrLen = remoteLen;
  state->pinnedCertSha256Hex = std::move(normalizedCertPin);
  state->pinnedSpkiSha256Base64 = options.pinnedSpkiSha256Base64;
  state->providerIdentity = identity;
  state->alpnWire = encodeAlpnWireList(options.alpnProtocols);

  state->ownedSslCtx = SSL_CTX_new(TLS_method());
  if (state->ownedSslCtx == nullptr
      || ngtcp2_crypto_boringssl_configure_client_context(state->ownedSslCtx) != 0) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC AWS-LC 客户端上下文配置失败");
  }
  SSL_CTX_set_verify(state->ownedSslCtx, SSL_VERIFY_PEER, nullptr);
  if (trustMat.explicitMaterial()) {
    configureSslCtxTrustBundle(state->ownedSslCtx, trustMat.bytes());
    trustMat.clear();
  } else {
    loadDefaultTrustStoreIntoCtx(state->ownedSslCtx);
  }
  if (certMat.explicitMaterial()) {
    configureSslCtxIdentity(state->ownedSslCtx, certMat.bytes(), keyMat.bytes());
    certMat.clear();
    keyMat.clear();
  }

  state->ssl = SSL_new(state->ownedSslCtx);
  if (state->ssl == nullptr) {
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC SSL 创建失败");
  }
  state->connRef.get_conn = [](ngtcp2_crypto_conn_ref* r) noexcept -> ngtcp2_conn* {
    return static_cast<QuicConnState*>(r->user_data)->conn;
  };
  state->connRef.user_data = state.get();
  SSL_set_app_data(state->ssl, &state->connRef);
  SSL_set_connect_state(state->ssl);
  if (SSL_set_alpn_protos(state->ssl, state->alpnWire.data(), state->alpnWire.size()) != 0) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC 客户端 ALPN 配置失败");
  }
  const std::string targetHost = stripBracketsAndZone(options.sniHostname.value_or(endpoint.address));
  if (targetHost.empty()) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC 客户端目标主机名与地址不能均为空");
  }
  if (!isIpLiteralHost(targetHost)) {
    if (!isValidDnsHostname(targetHost)) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC 客户端 sniHostname 必须为合法 DNS 主机名");
    }
    if (SSL_set_tlsext_host_name(state->ssl, targetHost.c_str()) != 1) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC AWS-LC SNI 设置失败");
    }
    if (SSL_set1_host(state->ssl, targetHost.c_str()) != 1) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC AWS-LC 主机名校验配置失败");
    }
  } else {
    X509_VERIFY_PARAM* param = SSL_get0_param(state->ssl);
    if (param == nullptr || X509_VERIFY_PARAM_set1_ip_asc(param, targetHost.c_str()) != 1) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC AWS-LC IP 校验配置失败");
    }
  }

  try {
    state->runtime.invoke([state, &endpoint, &options](uv_loop_t& loop) {
      state->loop = &loop;
      auto* udpBox = new (std::nothrow) QuicUvHandleBox<uv_udp_t, QuicConnState>();
      if (udpBox == nullptr) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC 客户端 UDP 包装分配失败");
      }
      udpBox->owner = state;
      if (uv_udp_init(&loop, &udpBox->handle) != 0) {
        delete udpBox;
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC 客户端 UDP 初始化失败");
      }
      udpBox->handle.data = udpBox;
      state->udpBox = udpBox;

      sockaddr_storage bindAddr{};
      if (endpoint.family == QuicAddressFamily::IPv4) {
        sockaddr_in v4{};
        (void)uv_ip4_addr("0.0.0.0", 0, &v4);
        std::memcpy(&bindAddr, &v4, sizeof(v4));
      } else {
        sockaddr_in6 v6{};
        (void)uv_ip6_addr("::", 0, &v6);
        std::memcpy(&bindAddr, &v6, sizeof(v6));
      }
      if (uv_udp_bind(&state->udpBox->handle, reinterpret_cast<const sockaddr*>(&bindAddr), 0U) != 0) {
        throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC 客户端 UDP 绑定失败");
      }
      int nameLen = static_cast<int>(sizeof(state->localAddr));
      if (uv_udp_getsockname(
              &state->udpBox->handle, reinterpret_cast<sockaddr*>(&state->localAddr), &nameLen) != 0) {
        throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC 客户端本地端点读取失败");
      }
      state->localAddrLen = nameLen;

      auto* timerBox = new (std::nothrow) QuicUvHandleBox<uv_timer_t, QuicConnState>();
      if (timerBox == nullptr) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC timer 包装分配失败");
      }
      timerBox->owner = state;
      if (uv_timer_init(&loop, &timerBox->handle) != 0) {
        delete timerBox;
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC timer 初始化失败");
      }
      timerBox->handle.data = timerBox;
      state->timerBox = timerBox;

      ngtcp2_cid dcid{};
      ngtcp2_cid scid{};
      dcid.datalen = NGTCP2_MIN_INITIAL_DCIDLEN;
      scid.datalen = 8U;
      (void)RAND_bytes(dcid.data, static_cast<int>(dcid.datalen));
      (void)RAND_bytes(scid.data, static_cast<int>(scid.datalen));

      ngtcp2_settings settings{};
      ngtcp2_settings_default(&settings);
      settings.initial_ts = nowNanoseconds();
      settings.handshake_timeout = static_cast<std::uint64_t>(options.timeoutMs) * NGTCP2_MILLISECONDS;

      ngtcp2_transport_params params{};
      ngtcp2_transport_params_default(&params);
      params.initial_max_streams_bidi = 100U;
      params.initial_max_streams_uni = 100U;
      params.initial_max_stream_data_bidi_local = 256U * 1024U;
      params.initial_max_stream_data_bidi_remote = 256U * 1024U;
      params.initial_max_stream_data_uni = 256U * 1024U;
      params.initial_max_data = 1024U * 1024U;
      params.max_idle_timeout = static_cast<std::uint64_t>(options.idleTimeoutMs) * NGTCP2_MILLISECONDS;
      params.max_datagram_frame_size = options.maxDatagramFrameSize;

      ngtcp2_path path{
          {reinterpret_cast<sockaddr*>(&state->localAddr), static_cast<ngtcp2_socklen>(state->localAddrLen)},
          {reinterpret_cast<sockaddr*>(&state->remoteAddr), static_cast<ngtcp2_socklen>(state->remoteAddrLen)},
          nullptr};
      const auto callbacks = makeNgtcp2Callbacks(false);
      if (ngtcp2_conn_client_new(
              &state->conn, &dcid, &scid, &path, NGTCP2_PROTO_VER_V1,
              &callbacks, &settings, &params, nullptr, state.get()) != 0) {
        throw NetworkProviderError(OFSN_ERR_INTERNAL, "ngtcp2 客户端连接创建失败");
      }
      ngtcp2_conn_set_tls_native_handle(state->conn, state->ssl);
      if (uv_udp_recv_start(&state->udpBox->handle, onUdpAlloc, onClientUdpRecv) != 0) {
        throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC 客户端 UDP recv 启动失败");
      }
      flushWritesOnLoop(state);
    });

    const auto deadline = makeDeadline(options.timeoutMs);
    std::unique_lock lock(state->mutex);
    while (!state->handshakeConfirmed
           && !state->closed.load(std::memory_order_acquire)
           && !state->disposed.load(std::memory_order_acquire)) {
      if (state->cv.wait_until(lock, deadline) == std::cv_status::timeout) {
        if (!state->handshakeConfirmed
            && !state->closed.load(std::memory_order_acquire)
            && !state->disposed.load(std::memory_order_acquire)) {
          lock.unlock();
          throw NetworkProviderError(OFSN_ERR_TIMEOUT, "QUIC 握手超时");
        }
      }
    }
    if (!state->handshakeConfirmed
        || state->closed.load(std::memory_order_acquire)
        || state->disposed.load(std::memory_order_acquire)) {
      const auto st = state->terminalStatus != OFSN_OK ? state->terminalStatus : OFSN_ERR_PERMISSION_DENIED;
      const auto msg = state->terminalDetail.empty() ? std::string("QUIC 握手失败") : state->terminalDetail;
      throw NetworkProviderError(st, msg.c_str());
    }
  } catch (...) {
    state->disposed.store(true, std::memory_order_release);
    failAllConnWaiters(*state, OFSN_ERR_NOT_INITIALIZED, "QUIC 连接建立失败");
    closeConnHandlesAndWait(*state);
    throw;
  }
  return std::make_unique<NetworkQuicConnectionProvider>(nullptr, std::move(state));
}

std::unique_ptr<NetworkQuicListenerProvider> listenNativeQUIC(
    const ofsl::runtime::ContextLease& context,
    const QuicListenOptions& options) {
  if (options.certificateRef.empty() || options.privateKeyRef.empty()) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC listen 证书与私钥引用不能为空");
  }
  if (options.alpnProtocols.empty()) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC listen alpnProtocols 不能为空");
  }
  if (options.maxConnections == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC listen maxConnections 必须非零");
  }
  if (options.endpoint.address.empty()) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC listen 地址不能为空");
  }
  const auto identity = resolveQuicProviderIdentity(
      context, options.provider, "network.quic.listen");

  sockaddr_storage bindAddr{};
  int bindLen = 0;
  std::memset(&bindAddr, 0, sizeof(bindAddr));
  if (options.endpoint.family == QuicAddressFamily::IPv4) {
    sockaddr_in v4{};
    if (uv_ip4_addr(options.endpoint.address.c_str(), options.endpoint.port, &v4) != 0) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC listen IPv4 地址非法");
    }
    std::memcpy(&bindAddr, &v4, sizeof(v4));
    bindLen = static_cast<int>(sizeof(v4));
  } else if (options.endpoint.family == QuicAddressFamily::IPv6) {
    sockaddr_in6 v6{};
    if (uv_ip6_addr(options.endpoint.address.c_str(), options.endpoint.port, &v6) != 0) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC listen IPv6 地址非法");
    }
    v6.sin6_scope_id = options.endpoint.scopeId.value_or(0U);
    std::memcpy(&bindAddr, &v6, sizeof(v6));
    bindLen = static_cast<int>(sizeof(v6));
  } else {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC listen address family 非法");
  }
  (void)bindLen;

  auto certMat = resolveTLSMaterial(context, options.certificateRef, OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE);
  auto keyMat = resolveTLSMaterial(context, options.privateKeyRef, OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY);
  validateTLSCertificatePrivateKeyPair(certMat.bytes(), keyMat.bytes());
  ResolvedTLSMaterial clientTrustMat;
  if (options.clientTrustRef.has_value()) {
    clientTrustMat = resolveTLSMaterial(
        context, options.clientTrustRef, OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE);
  }

  auto listener = std::make_shared<QuicListenerState>();
  (void)encodeAlpnWireList(options.alpnProtocols);
  listener->alpnProtocols = std::make_shared<const std::vector<std::string>>(options.alpnProtocols);
  listener->enableAddressValidation = options.enableAddressValidation;
  listener->idleTimeoutMs = options.idleTimeoutMs;
  listener->maxConnections = options.maxConnections;
  listener->maxDatagramFrameSize = options.maxDatagramFrameSize;
  listener->providerIdentity = identity;
  if (RAND_bytes(listener->retrySecret.data(), static_cast<int>(listener->retrySecret.size())) != 1) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC Retry secret 随机生成失败");
  }

  listener->sslCtx = SSL_CTX_new(TLS_method());
  if (listener->sslCtx == nullptr
      || ngtcp2_crypto_boringssl_configure_server_context(listener->sslCtx) != 0) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC AWS-LC 服务端上下文配置失败");
  }
  configureSslCtxIdentity(listener->sslCtx, certMat.bytes(), keyMat.bytes());
  certMat.clear();
  keyMat.clear();
  if (clientTrustMat.explicitMaterial() || options.requireClientCert) {
    configureSslCtxClientAuth(listener->sslCtx, clientTrustMat.bytes(), options.requireClientCert);
    clientTrustMat.clear();
  }
  auto* alpnHolder = new std::shared_ptr<const std::vector<std::string>>(listener->alpnProtocols);
  if (alpnExDataIndex() < 0
      || SSL_CTX_set_ex_data(listener->sslCtx, alpnExDataIndex(), alpnHolder) != 1) {
    delete alpnHolder;
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC ALPN 上下文绑定失败");
  }
  SSL_CTX_set_alpn_select_cb(
      listener->sslCtx,
      alpnSelectCallback,
      const_cast<void*>(static_cast<const void*>(listener->alpnProtocols.get())));

  try {
    listener->runtime.invoke([listener, &bindAddr](uv_loop_t& loop) {
      listener->loop = &loop;
      auto* udpBox = new (std::nothrow) QuicUvHandleBox<uv_udp_t, QuicListenerState>();
      if (udpBox == nullptr) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC listener UDP 包装分配失败");
      }
      udpBox->owner = listener;
      if (uv_udp_init(&loop, &udpBox->handle) != 0) {
        delete udpBox;
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC listener UDP 初始化失败");
      }
      udpBox->handle.data = udpBox;
      listener->udpBox = udpBox;
      if (uv_udp_bind(&listener->udpBox->handle, reinterpret_cast<const sockaddr*>(&bindAddr), 0U) != 0) {
        throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC listener UDP 绑定失败");
      }
      int nameLen = static_cast<int>(sizeof(listener->localAddr));
      if (uv_udp_getsockname(
              &listener->udpBox->handle, reinterpret_cast<sockaddr*>(&listener->localAddr), &nameLen) != 0) {
        throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC listener 本地端点读取失败");
      }
      listener->localAddrLen = nameLen;
      if (uv_udp_recv_start(&listener->udpBox->handle, onUdpAlloc, onListenerUdpRecv) != 0) {
        throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC listener UDP recv 启动失败");
      }
    });
  } catch (...) {
    listener->disposed.store(true, std::memory_order_release);
    closeListenerHandlesAndWait(*listener);
    throw;
  }

  return std::make_unique<NetworkQuicListenerProvider>(nullptr, std::move(listener));
}

}  // namespace ofsl::network::pal
