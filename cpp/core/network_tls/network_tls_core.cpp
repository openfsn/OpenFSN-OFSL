// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// network_tls 核心入口：Connect-time IP pinning、会话读写、STARTTLS 预注入残留拦截与生命周期收口。

#include "network_tls_internal.hpp"

#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_exception_status.h"

#include <cstring>
#include <utility>

#if !defined(__EMSCRIPTEN__)
#include "../../pal/network/network_native_runtime.hpp"
#if !defined(_WIN32)
#include <cerrno>
#include <netdb.h>
#endif
#endif

namespace ofsl::network_tls {

ofsn_status_t tlsConnect(
    const ofsn_context_t* context,
    const std::uint8_t* options,
    std::uint64_t options_len,
    ofsn_tls_session_t** out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
#if defined(__EMSCRIPTEN__)
  (void)context;
  (void)options;
  (void)options_len;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  using namespace detail;
  if (context == nullptr) return OFSN_NETWORK_TLS_ERR_PERMISSION_DENIED;
  if (ofsl::network::pal::verifyNetworkRuntimeIdentity() != OFSN_OK) {
    return OFSN_NETWORK_TLS_ERR_NOT_SUPPORTED;
  }

  ofsn_status_t resultStatus = OFSN_NETWORK_TLS_ERR_INTERNAL;
  const ofsn_status_t excStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TlsConnectOptions decoded{};
    const ofsn_status_t decodeSt = generatedCanonicalDecodeTlsConnectOptions(options, options_len, &decoded);
    if (decodeSt != OFSN_OK) {
      resultStatus = decodeSt;
      return;
    }

    if (decoded.host.empty() || decoded.port == 0U || decoded.port > 65535U) {
      resultStatus = OFSN_NETWORK_TLS_ERR_INVALID_ARG;
      return;
    }
    if (decoded.caBundlePem.size() > kMaxCaBundleBytes
        || decoded.alpnProtocols.size() > kMaxAlpnEntries
        || decoded.pinnedSha256List.size() > kMaxPinnedEntries
        || decoded.blockedCidrs.size() > kMaxBlockedCidrs
        || decoded.startTlsBannerPrefix.size() > kMaxStartTlsBannerBytes) {
      resultStatus = OFSN_NETWORK_TLS_ERR_INVALID_ARG;
      return;
    }

    // 受管/MiniApp 上下文强制禁止关闭私网 SSRF 拦截。
    if (decoded.allowPrivateIp && ofsl::runtime::isManagedVerifiedContext(context)) {
      resultStatus = OFSN_NETWORK_TLS_ERR_PERMISSION_DENIED;
      return;
    }

    // 校验全部 pin 格式合法性。
    for (const auto& pin : decoded.pinnedSha256List) {
      TextStorage dummyHex;
      if (!normalizeHexPin64(pin, &dummyHex) && !isValidBase64Pin44(pin)) {
        resultStatus = OFSN_NETWORK_TLS_ERR_INVALID_ARG;
        return;
      }
    }

    ValueStorage<ParsedCidr> blockedRules;
    if (!parseBlockedCidrList(decoded.blockedCidrs, &blockedRules)) {
      resultStatus = OFSN_NETWORK_TLS_ERR_INVALID_ARG;
      return;
    }

    const std::uint32_t timeoutMs = (decoded.timeoutMs == 0U)
        ? kDefaultTimeoutMs
        : ((decoded.timeoutMs > kHardMaxTimeoutMs) ? kHardMaxTimeoutMs : decoded.timeoutMs);

    // 校验主机文本为合法 IP 字面量或合法 DNS 主机名。
    ParsedIp literalIp{};
    const bool isIpHost = parseStrictIp(decoded.host.data(), decoded.host.size(), &literalIp);
    if (!isIpHost && !isValidDnsHostnameLocal(decoded.host.data(), decoded.host.size())) {
      resultStatus = OFSN_NETWORK_TLS_ERR_INVALID_ARG;
      return;
    }
    if (!decoded.serverName.empty()) {
      ParsedIp sniIp{};
      if (!parseStrictIp(decoded.serverName.data(), decoded.serverName.size(), &sniIp)
          && !isValidDnsHostnameLocal(decoded.serverName.data(), decoded.serverName.size())) {
        resultStatus = OFSN_NETWORK_TLS_ERR_INVALID_ARG;
        return;
      }
    }

    ensureWinsockInitialized();

    char portBuf[16]{};
    std::uint32_t pVal = decoded.port;
    std::size_t pIdx = 0U;
    char rev[16]{};
    while (pVal > 0U) {
      rev[pIdx++] = static_cast<char>('0' + (pVal % 10U));
      pVal /= 10U;
    }
    for (std::size_t i = 0; i < pIdx; ++i) portBuf[i] = rev[pIdx - 1U - i];
    portBuf[pIdx] = '\0';

    addrinfo hints{};
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    hints.ai_protocol = IPPROTO_TCP;
    if (isIpHost) hints.ai_flags = AI_NUMERICHOST;

    addrinfo* res = nullptr;
    if (getaddrinfo(decoded.host.c_str(), portBuf, &hints, &res) != 0 || res == nullptr) {
      resultStatus = OFSN_NETWORK_TLS_ERR_INTERNAL;
      return;
    }
    std::unique_ptr<addrinfo, decltype(&freeaddrinfo)> guard(res, &freeaddrinfo);

    // Connect-time IP pinning：先核验全部解析 IP，任一命中私网（未授权）或 blockedCidrs 即 fail-closed 拦截！
    struct PinnedCandidate final {
      sockaddr_storage addr{};
      int len = 0;
      TextStorage ipText;
    };
    ValueStorage<PinnedCandidate> candidates;
    for (const addrinfo* cur = res; cur != nullptr; cur = cur->ai_next) {
      if (cur->ai_addr == nullptr || cur->ai_addrlen > sizeof(sockaddr_storage)) continue;
      ParsedIp resolvedIp{};
      TextStorage ipText;
      if (!sockaddrToParsedIp(cur->ai_addr, &resolvedIp, &ipText)) continue;
      if (!decoded.allowPrivateIp && isPrivateOrReservedIpParsed(resolvedIp)) {
        resultStatus = OFSN_NETWORK_TLS_ERR_PERMISSION_DENIED;
        return;
      }
      if (matchesBlockedCidrs(resolvedIp, blockedRules)) {
        resultStatus = OFSN_NETWORK_TLS_ERR_PERMISSION_DENIED;
        return;
      }
      PinnedCandidate cand{};
      std::memcpy(&cand.addr, cur->ai_addr, cur->ai_addrlen);
      cand.len = static_cast<int>(cur->ai_addrlen);
      cand.ipText = std::move(ipText);
      candidates.push_back(std::move(cand));
    }
    if (candidates.empty()) {
      resultStatus = OFSN_NETWORK_TLS_ERR_PERMISSION_DENIED;
      return;
    }

    // 直连已通过 pinning 校验的精确 sockaddr（彻底杜绝二次 DNS 查询导致的 DNS Rebinding）。
    NativeSocket connectedSock = kInvalidNativeSocket;
    TextStorage peerIp;
    ofsn_status_t lastConnErr = OFSN_NETWORK_TLS_ERR_INTERNAL;
    for (const auto& cand : candidates) {
      lastConnErr = connectPinnedAddress(
          reinterpret_cast<const sockaddr*>(&cand.addr), cand.len, timeoutMs, &connectedSock);
      if (lastConnErr == OFSN_OK) {
        peerIp = cand.ipText;
        break;
      }
    }
    if (connectedSock == kInvalidNativeSocket) {
      resultStatus = lastConnErr;
      return;
    }

    auto rec = std::make_shared<TlsSessionRecord>();
    rec->transportState = std::make_unique<SocketTransportState>();
    rec->transportState->sock = connectedSock;
    rec->savedOptions = std::move(decoded);
    rec->savedOptions.timeoutMs = timeoutMs;
    rec->peerIp = std::move(peerIp);

    if (!rec->savedOptions.startTlsBannerPrefix.empty()) {
      // STARTTLS 前置明文模式：等待预期明文 banner，由后续 tlsUpgradeStartTls 完成升级。
      const ofsn_status_t bannerSt = readStartTlsBanner(*rec, rec->savedOptions.startTlsBannerPrefix, timeoutMs);
      if (bannerSt != OFSN_OK) {
        rec->closeResources();
        resultStatus = bannerSt;
        return;
      }
    } else {
      const ofsn_status_t hsSt = performAwsLcHandshake(*rec, TextStorage(), timeoutMs);
      if (hsSt != OFSN_OK) {
        rec->closeResources();
        resultStatus = hsSt;
        return;
      }
    }

    resultStatus = insertSession(std::move(rec), out_handle);
  });
  return excStatus == OFSN_OK ? resultStatus : excStatus;
#endif
}

ofsn_status_t tlsGetInfo(
    const ofsn_context_t* context,
    ofsn_tls_session_t* session,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
#if defined(__EMSCRIPTEN__)
  (void)session;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  using namespace detail;
  auto rec = lookupSession(session);
  if (!rec) return OFSN_NETWORK_TLS_ERR_NOT_INITIALIZED;
  std::lock_guard<std::mutex> ioLock(rec->ioMutex);
  if (rec->closed) return OFSN_NETWORK_TLS_ERR_NOT_INITIALIZED;
  ofsn_status_t status = OFSN_ERR_INTERNAL;
  const ofsn_status_t exc = ofsl::runtime::invokeWithExceptionStatus([&] {
    const TlsSessionInfo info = buildSessionInfo(*rec);
    status = generatedCanonicalEncodeTlsSessionInfo(info, out_buf, out_cap, out_len);
  });
  return exc == OFSN_OK ? status : exc;
#endif
}

ofsn_status_t tlsWrite(
    const ofsn_context_t* context,
    ofsn_tls_session_t* session,
    const std::uint8_t* data,
    std::uint64_t data_len,
    std::uint64_t* out_value) noexcept {
  (void)context;
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  *out_value = 0U;
#if defined(__EMSCRIPTEN__)
  (void)session;
  (void)data;
  (void)data_len;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  using namespace detail;
  if (data == nullptr && data_len != 0U) return OFSN_ERR_NULL_PTR;
  if (data_len > kMaxTlsIoBytes) return OFSN_NETWORK_TLS_ERR_RESOURCE_EXHAUSTED;
  auto rec = lookupSession(session);
  if (!rec) return OFSN_NETWORK_TLS_ERR_NOT_INITIALIZED;
  std::lock_guard<std::mutex> ioLock(rec->ioMutex);
  if (rec->closed || !rec->transportState || rec->transportState->sock == kInvalidNativeSocket) {
    return OFSN_NETWORK_TLS_ERR_NOT_INITIALIZED;
  }
  if (data_len == 0U) return OFSN_OK;

  const std::uint32_t timeoutMs = rec->savedOptions.timeoutMs > 0U ? rec->savedOptions.timeoutMs : kDefaultTimeoutMs;
  if (!rec->tlsActive) {
    // STARTTLS 升级前的明文指令发送阶段（如发送 "STARTTLS\r\n"），全链路受 OOM 保护。
    ofsn_status_t plainStatus = OFSN_OK;
    const ofsn_status_t plainExc = ofsl::runtime::invokeWithExceptionStatus([&] {
      ofsl::ofstd::ValueStorage<std::byte> plainBuf(static_cast<std::size_t>(data_len));
      std::memcpy(plainBuf.data(), data, static_cast<std::size_t>(data_len));
      rec->transportState->timedOut.store(false, std::memory_order_release);
      rec->transportState->ioFailed.store(false, std::memory_order_release);
      rawTransportWriteAllBytes(rec->transportState.get(), plainBuf.data(), plainBuf.size(), timeoutMs, nullptr, nullptr);
      if (rec->transportState->timedOut.load(std::memory_order_acquire)) {
        plainStatus = OFSN_NETWORK_TLS_ERR_TIMEOUT;
        return;
      }
      if (rec->transportState->ioFailed.load(std::memory_order_acquire)) {
        plainStatus = OFSN_NETWORK_TLS_ERR_INTERNAL;
        return;
      }
      *out_value = data_len;
    });
    return plainExc == OFSN_OK ? plainStatus : plainExc;
  }

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exc = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<std::byte> buf(static_cast<std::size_t>(data_len));
    std::memcpy(buf.data(), data, static_cast<std::size_t>(data_len));
    rec->transportState->timedOut.store(false, std::memory_order_release);
    rec->transportState->ioFailed.store(false, std::memory_order_release);
    rec->tlsSocket->writeAll(buf, timeoutMs);
    *out_value = data_len;
  });
  if (exc != OFSN_OK) {
    status = (exc == OFSN_ERR_RESOURCE_EXHAUSTED)
        ? OFSN_ERR_RESOURCE_EXHAUSTED
        : (rec->transportState->timedOut.load(std::memory_order_acquire)
            ? OFSN_NETWORK_TLS_ERR_TIMEOUT
            : OFSN_NETWORK_TLS_ERR_INTERNAL);
  }
  return status;
#endif
}

ofsn_status_t tlsRead(
    const ofsn_context_t* context,
    ofsn_tls_session_t* session,
    std::uint64_t max_bytes,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
#if defined(__EMSCRIPTEN__)
  (void)session;
  (void)max_bytes;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  using namespace detail;
  if (max_bytes == 0U) return OFSN_OK;
  if (max_bytes > kMaxTlsIoBytes) return OFSN_NETWORK_TLS_ERR_RESOURCE_EXHAUSTED;
  auto rec = lookupSession(session);
  if (!rec) return OFSN_NETWORK_TLS_ERR_NOT_INITIALIZED;
  std::lock_guard<std::mutex> ioLock(rec->ioMutex);
  if (rec->closed || !rec->transportState || rec->transportState->sock == kInvalidNativeSocket) {
    return OFSN_NETWORK_TLS_ERR_NOT_INITIALIZED;
  }
  if (out_buf == nullptr && out_cap == 0U) {
    *out_len = max_bytes;
    return OFSN_OK;
  }
  if (out_buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_cap < max_bytes) {
    *out_len = max_bytes;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }

  const std::uint32_t timeoutMs = rec->savedOptions.timeoutMs > 0U ? rec->savedOptions.timeoutMs : kDefaultTimeoutMs;
  if (!rec->tlsActive) {
    ofsn_status_t plainStatus = OFSN_OK;
    const ofsn_status_t plainExc = ofsl::runtime::invokeWithExceptionStatus([&] {
      ofsl::ofstd::ValueStorage<std::byte> plainBuf(static_cast<std::size_t>(max_bytes));
      rec->transportState->timedOut.store(false, std::memory_order_release);
      rec->transportState->ioFailed.store(false, std::memory_order_release);
      const std::size_t n = rawTransportReadSomeBytes(
          rec->transportState.get(), plainBuf.data(), plainBuf.size(), timeoutMs, nullptr, nullptr);
      if (n == 0U && rec->transportState->timedOut.load(std::memory_order_acquire)) {
        plainStatus = OFSN_NETWORK_TLS_ERR_TIMEOUT;
        return;
      }
      if (n == 0U && rec->transportState->ioFailed.load(std::memory_order_acquire)) {
        plainStatus = OFSN_NETWORK_TLS_ERR_INTERNAL;
        return;
      }
      if (n > 0U) std::memcpy(out_buf, plainBuf.data(), n);
      *out_len = static_cast<std::uint64_t>(n);
    });
    return plainExc == OFSN_OK ? plainStatus : plainExc;
  }

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exc = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<std::byte> buf(static_cast<std::size_t>(max_bytes));
    rec->transportState->timedOut.store(false, std::memory_order_release);
    rec->transportState->ioFailed.store(false, std::memory_order_release);
    const std::size_t n = rec->tlsSocket->read(buf, timeoutMs);
    if (n > 0U) std::memcpy(out_buf, buf.data(), n);
    *out_len = static_cast<std::uint64_t>(n);
  });
  if (exc != OFSN_OK) {
    status = (exc == OFSN_ERR_RESOURCE_EXHAUSTED)
        ? OFSN_ERR_RESOURCE_EXHAUSTED
        : (rec->transportState->timedOut.load(std::memory_order_acquire)
            ? OFSN_NETWORK_TLS_ERR_TIMEOUT
            : OFSN_NETWORK_TLS_ERR_INTERNAL);
  }
  return status;
#endif
}

ofsn_status_t tlsUpgradeStartTls(
    const ofsn_context_t* context,
    ofsn_tls_session_t* session,
    const char* server_name,
    std::uint64_t server_name_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
#if defined(__EMSCRIPTEN__)
  (void)session;
  (void)server_name;
  (void)server_name_len;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  using namespace detail;
  if (server_name == nullptr && server_name_len != 0U) return OFSN_ERR_NULL_PTR;
  if (server_name_len > 253U) return OFSN_NETWORK_TLS_ERR_INVALID_ARG;

  auto rec = lookupSession(session);
  if (!rec) return OFSN_NETWORK_TLS_ERR_NOT_INITIALIZED;
  std::lock_guard<std::mutex> ioLock(rec->ioMutex);
  if (rec->closed || !rec->transportState || rec->transportState->sock == kInvalidNativeSocket) {
    return OFSN_NETWORK_TLS_ERR_NOT_INITIALIZED;
  }
  if (rec->tlsActive) {
    return OFSN_NETWORK_TLS_ERR_INVALID_ARG;
  }

  ofsn_status_t status = OFSN_NETWORK_TLS_ERR_INTERNAL;
  const ofsn_status_t exc = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage overrideName;
    if (server_name_len > 0U) {
      overrideName.assign(server_name, static_cast<std::size_t>(server_name_len));
      ParsedIp ipCheck{};
      if (!parseStrictIp(overrideName.data(), overrideName.size(), &ipCheck)
          && !isValidDnsHostnameLocal(overrideName.data(), overrideName.size())) {
        status = OFSN_NETWORK_TLS_ERR_INVALID_ARG;
        return;
      }
    }

    // 防 STARTTLS 预注入攻击（CVE-2021-35942）：升级前严检用户态与内核接收队列零未消费明文残留！
    if (!rec->plaintextPending.empty()) {
      status = OFSN_NETWORK_TLS_ERR_PERMISSION_DENIED;
      return;
    }
    char peekByte = '\0';
#if defined(_WIN32)
    const auto peekRc = recv(rec->transportState->sock, &peekByte, 1, MSG_PEEK);
#else
    ssize_t peekRc = -1;
    do {
      peekRc = ::recv(rec->transportState->sock, &peekByte, 1, MSG_PEEK);
    } while (peekRc < 0 && errno == EINTR);
#endif
    if (peekRc > 0) {
      // 检测到明文缓冲有未消费的预注入数据，立即 fail-closed 拒绝 STARTTLS 升级！
      status = OFSN_NETWORK_TLS_ERR_PERMISSION_DENIED;
      return;
    }
    if (peekRc == 0) {
      status = OFSN_NETWORK_TLS_ERR_PERMISSION_DENIED;
      return;
    }
    if (!lastErrorWouldBlock()) {
      status = OFSN_NETWORK_TLS_ERR_INTERNAL;
      return;
    }

    const std::uint32_t timeoutMs = rec->savedOptions.timeoutMs > 0U ? rec->savedOptions.timeoutMs : kDefaultTimeoutMs;
    const ofsn_status_t hsSt = performAwsLcHandshake(*rec, overrideName, timeoutMs);
    if (hsSt != OFSN_OK) {
      status = hsSt;
      return;
    }

    rec->startTlsUpgraded = true;
    const TlsSessionInfo info = buildSessionInfo(*rec);
    status = generatedCanonicalEncodeTlsSessionInfo(info, out_buf, out_cap, out_len);
  });
  return exc == OFSN_OK ? status : exc;
#endif
}

ofsn_status_t tlsClose(ofsn_tls_session_t* session) noexcept {
#if defined(__EMSCRIPTEN__)
  (void)session;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  auto target = detail::removeSession(session);
  if (target) {
    std::lock_guard<std::mutex> ioLock(target->ioMutex);
    target->closeResources();
  }
  return OFSN_OK;
#endif
}

ofsn_status_t tlsOwnerCleanup() noexcept {
#if defined(__EMSCRIPTEN__)
  // WASM 实例 teardown 清理空句柄表必须幂等成功，避免 runtime 卸载模块时误报 -5。
  return OFSN_OK;
#else
  // 零堆分配逐槽摘除关闭，彻底免疫 noexcept OOM。
  for (;;) {
    auto rec = detail::popNextSession();
    if (!rec) break;
    std::lock_guard<std::mutex> ioLock(rec->ioMutex);
    rec->closeResources();
  }
  return OFSN_OK;
#endif
}

}  // namespace ofsl::network_tls
