// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// 统一单事件循环 HTTP/3 QUIC 握手、CID 管理、UDP 发送封装与 Stateless Close 入口（由 network_unified_server_h3.cpp 拆分）。

namespace {

struct UdpSendBox final {
  uv_udp_send_t req{};
  std::vector<std::uint8_t> pkt;
  uv_buf_t buf{};
  std::function<void()> onSent;
};

void onUdpSendDone(uv_udp_send_t* req, int) noexcept {
  try {
    if (req == nullptr) return;
    auto* box = static_cast<UdpSendBox*>(req->data);
    if (box != nullptr && box->onSent) {
      try { box->onSent(); } catch (...) {}
    }
    delete box;
  } catch (...) {}
}

void sendH3UdpPacketOnLoop(uv_udp_t* udp, const sockaddr* dest, std::vector<std::uint8_t> pkt,
    std::function<void()> onSent) noexcept {
  if (udp == nullptr || dest == nullptr || pkt.empty()) {
    if (onSent) onSent();
    return;
  }
  auto* box = new (std::nothrow) UdpSendBox();
  if (box == nullptr) {
    if (onSent) onSent();
    return;
  }
  box->pkt = std::move(pkt);
  box->buf = uv_buf_init(reinterpret_cast<char*>(box->pkt.data()), static_cast<unsigned int>(box->pkt.size()));
  box->onSent = std::move(onSent);
  box->req.data = box;
  if (uv_udp_send(&box->req, udp, &box->buf, 1U, dest, onUdpSendDone) != 0) {
    auto cb = std::move(box->onSent);
    delete box;
    if (cb) cb();
  }
}

int quicOnGetNewCid(ngtcp2_conn*, ngtcp2_cid* cid, std::uint8_t* token,
    std::size_t cidlen, void* userData) noexcept {
  try {
    if (RAND_bytes(cid->data, static_cast<int>(cidlen)) != 1
        || RAND_bytes(token, NGTCP2_STATELESS_RESET_TOKENLEN) != 1) {
      return NGTCP2_ERR_CALLBACK_FAILURE;
    }
    cid->datalen = cidlen;
    auto* state = static_cast<H3ConnState*>(userData);
    if (state != nullptr) {
      state->registeredCids.push_back(*cid);
      if (auto l = state->listenerWeak.lock()) l->quicCidMap.insert_or_assign(cidKey(*cid), state->shared_from_this());
    }
    return 0;
  } catch (...) {
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
}

int quicOnRemoveCid(ngtcp2_conn*, const ngtcp2_cid* cid, void* userData) noexcept {
  try {
    auto* state = static_cast<H3ConnState*>(userData);
    if (state != nullptr && cid != nullptr) {
      if (auto l = state->listenerWeak.lock()) l->quicCidMap.erase(cidKey(*cid));
    }
    return 0;
  } catch (...) {
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
}

[[nodiscard]] ngtcp2_callbacks makeH3Ngtcp2Callbacks() noexcept {
  ngtcp2_callbacks cbs{};
  cbs.recv_client_initial = ngtcp2_crypto_recv_client_initial_cb;
  cbs.recv_crypto_data = ngtcp2_crypto_recv_crypto_data_cb;
  cbs.encrypt = ngtcp2_crypto_encrypt_cb;
  cbs.decrypt = ngtcp2_crypto_decrypt_cb;
  cbs.hp_mask = ngtcp2_crypto_hp_mask_cb;
  cbs.recv_stream_data = quicOnRecvStreamData;
  cbs.acked_stream_data_offset = quicOnAckedStreamData;
  cbs.stream_close = quicOnStreamClose;
  cbs.stream_reset = quicOnStreamReset;
  cbs.handshake_completed = quicOnHandshakeCompleted;
  cbs.rand = [](std::uint8_t* dest, std::size_t len, const ngtcp2_rand_ctx*) noexcept {
    if (dest != nullptr && len > 0U) (void)RAND_bytes(dest, static_cast<int>(len));
  };
  cbs.get_new_connection_id = quicOnGetNewCid;
  cbs.remove_connection_id = quicOnRemoveCid;
  cbs.update_key = ngtcp2_crypto_update_key_cb;
  cbs.delete_crypto_aead_ctx = ngtcp2_crypto_delete_crypto_aead_ctx_cb;
  cbs.delete_crypto_cipher_ctx = ngtcp2_crypto_delete_crypto_cipher_ctx_cb;
  cbs.get_path_challenge_data = ngtcp2_crypto_get_path_challenge_data_cb;
  cbs.version_negotiation = ngtcp2_crypto_version_negotiation_cb;
  return cbs;
}

void sendStatelessH3Close(UnifiedListenerState& listener, const ngtcp2_pkt_hd& hd,
    const sockaddr* remoteAddr, std::size_t incomingLen, std::uint64_t code) noexcept {
  if (listener.udpListener == nullptr || listener.udpClosing) return;
  const std::size_t maxCap = (std::min<std::size_t>)(
      NGTCP2_MAX_UDP_PAYLOAD_SIZE,
      incomingLen * OFSN_LIMIT_QUIC_ANTI_AMPLIFICATION_RATIO_DEFAULT);
  if (maxCap == 0U) return;
  std::vector<std::uint8_t> pkt(maxCap);
  const auto n = ngtcp2_crypto_write_connection_close(
      pkt.data(), pkt.size(), hd.version, &hd.scid, &hd.dcid, code, nullptr, 0U);
  if (n > 0) {
    pkt.resize(static_cast<std::size_t>(n));
    sendH3UdpPacketOnLoop(listener.udpListener, remoteAddr, std::move(pkt));
  }
}

void sendServerH3RetryOnLoop(
    UnifiedListenerState& listener,
    const ngtcp2_pkt_hd& clientHd,
    const sockaddr* remoteAddr,
    int remoteLen,
    std::size_t incomingLen) noexcept {
  if (listener.udpListener == nullptr || listener.udpClosing) return;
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
  const std::size_t cap = (std::min<std::size_t>)(
      static_cast<std::size_t>(NGTCP2_MAX_UDP_PAYLOAD_SIZE),
      incomingLen * OFSN_LIMIT_QUIC_ANTI_AMPLIFICATION_RATIO_DEFAULT);
  if (cap == 0U) return;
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
  sendH3UdpPacketOnLoop(listener.udpListener, remoteAddr, std::move(pkt));
}

}  // namespace

void handleQuicUdpDatagramOnLoop(const std::shared_ptr<UnifiedListenerState>& listener,
    const sockaddr* remoteAddr, int remoteLen, const std::uint8_t* data, std::size_t len) noexcept {
  if (!listener || listener->quicSslCtx == nullptr || listener->stopping.load()) return;
  ngtcp2_version_cid vc{};
  if (ngtcp2_pkt_decode_version_cid(&vc, data, len, kQuicServerScidLen) != 0) return;

  const auto key = cidKey(vc.dcid, vc.dcidlen);
  std::shared_ptr<H3ConnState> target;
  if (const auto it = listener->quicCidMap.find(key); it != listener->quicCidMap.end()) {
    target = it->second;
  } else if (const auto it2 = listener->quicInitialDcidMap.find(key); it2 != listener->quicInitialDcidMap.end()) {
    target = it2->second;
  }

  if (!target) {
    ngtcp2_pkt_hd hd{};
    if (ngtcp2_accept(&hd, data, len) != 0 || hd.type != NGTCP2_PKT_INITIAL) return;
    bool refuse = listener->draining.load() || listener->stopping.load();
    {
      std::lock_guard lock(listener->mutex);
      if (listener->activeCapacityCountLocked() >= listener->limits.maxSessions) refuse = true;
    }
    if (refuse) {
      sendStatelessH3Close(*listener, hd, remoteAddr, len, NGTCP2_CONNECTION_REFUSED);
      return;
    }

    ngtcp2_cid ocid{};
    const ngtcp2_cid* pocid = nullptr;
    bool tokenValidated = false;
    if (listener->limits.enableQuicRetry) {
      if (hd.tokenlen == 0U) {
        sendServerH3RetryOnLoop(*listener, hd, remoteAddr, remoteLen, len);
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
        sendStatelessH3Close(*listener, hd, remoteAddr, len, NGTCP2_INVALID_TOKEN);
        return;
      }
      pocid = &ocid;
      tokenValidated = true;
    }

    auto state = std::make_shared<H3ConnState>();
    state->listenerWeak = listener;
    state->localAddr = listener->quicLocalAddr;
    state->localAddrLen = listener->quicLocalAddrLen;
    std::memcpy(&state->remoteAddr, remoteAddr, static_cast<std::size_t>(remoteLen));
    state->remoteAddrLen = remoteLen;
    state->addressValidated = tokenValidated;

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
    params.initial_max_streams_bidi = 128U;
    params.initial_max_streams_uni = 16U;
    params.initial_max_stream_data_bidi_local = 256U * 1024U;
    params.initial_max_stream_data_bidi_remote = 256U * 1024U;
    params.initial_max_stream_data_uni = 256U * 1024U;
    params.initial_max_data = 1024U * 1024U;
    params.max_idle_timeout = static_cast<std::uint64_t>(listener->limits.idleTimeoutMs) * NGTCP2_MILLISECONDS;
    params.original_dcid = pocid != nullptr ? *pocid : hd.dcid;
    params.original_dcid_present = 1U;
    if (pocid != nullptr) {
      params.retry_scid = hd.dcid;
      params.retry_scid_present = 1U;
    }

    ngtcp2_path path{
        {reinterpret_cast<sockaddr*>(&state->localAddr), static_cast<ngtcp2_socklen>(state->localAddrLen)},
        {reinterpret_cast<sockaddr*>(&state->remoteAddr), static_cast<ngtcp2_socklen>(state->remoteAddrLen)},
        nullptr};
    const auto cbs = makeH3Ngtcp2Callbacks();
    if (ngtcp2_conn_server_new(&state->conn, &hd.scid, &scid, &path, hd.version,
                               &cbs, &settings, &params, nullptr, state.get()) != 0) {
      return;
    }
    state->ssl = SSL_new(listener->quicSslCtx);
    if (state->ssl == nullptr) return;
    state->connRef.get_conn = [](ngtcp2_crypto_conn_ref* r) noexcept -> ngtcp2_conn* {
      return static_cast<H3ConnState*>(r->user_data)->conn;
    };
    state->connRef.user_data = state.get();
    SSL_set_app_data(state->ssl, &state->connRef);
    SSL_set_accept_state(state->ssl);
    ngtcp2_conn_set_tls_native_handle(state->conn, state->ssl);

    if (uv_timer_init(listener->loop, &state->expiryTimer) == 0) {
      state->expiryTimer.data = state.get();
      state->timerInitialized = true;
    }
    state->registeredCids.push_back(scid);
    listener->quicCidMap.insert_or_assign(cidKey(scid), state);
    state->initialDcid = hd.dcid;
    listener->quicInitialDcidMap.insert_or_assign(cidKey(hd.dcid), state);
    {
      std::lock_guard lock(listener->mutex);
      ++listener->activeMultiplexedConns;
      state->countedInListener = true;
    }
    listener->h3Conns.push_back(state);
    target = state;
  }

  if (target->closed || target->conn == nullptr) return;
  target->bytesReceived += static_cast<std::uint64_t>(len);
  ngtcp2_path path{
      {reinterpret_cast<sockaddr*>(&target->localAddr), static_cast<ngtcp2_socklen>(target->localAddrLen)},
      {const_cast<sockaddr*>(remoteAddr), static_cast<ngtcp2_socklen>(remoteLen)},
      nullptr};
  ngtcp2_pkt_info pi{};
  if (ngtcp2_conn_read_pkt(target->conn, &path, &pi, data, len, nowNanoseconds()) != 0) {
    closeH3ConnectionOnLoop(target);
    return;
  }
  flushH3WritesOnLoop(target);
}

void closeAllH3ConnectionsOnLoop(const std::shared_ptr<UnifiedListenerState>& listener) noexcept {
  if (!listener) return;
  auto list = listener->h3Conns;
  for (const auto& c : list) closeH3ConnectionOnLoop(c);
  listener->h3Conns.clear();
  listener->quicCidMap.clear();
  listener->quicInitialDcidMap.clear();
}
