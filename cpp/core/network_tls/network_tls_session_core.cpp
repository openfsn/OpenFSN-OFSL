// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// network_tls 会话表、平台 socket 传输适配、AWS-LC 握手与 STARTTLS banner 读取核心。

#include "network_tls_internal.hpp"

#include "../../runtime/ofsn_exception_status.h"

#include <chrono>
#include <cstring>
#include <utility>

#if !defined(__EMSCRIPTEN__) && !defined(_WIN32)
#include <arpa/inet.h>
#include <cerrno>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <unistd.h>
#endif

namespace ofsl::network_tls::detail {

#if !defined(__EMSCRIPTEN__)

namespace {

struct SessionSlot final {
  std::uint32_t generation = 1U;
  std::shared_ptr<TlsSessionRecord> record;
};

struct SessionTable final {
  std::mutex mutex;
  ValueStorage<SessionSlot> slots;
};

SessionTable& sessionTable() {
  static SessionTable table;
  return table;
}

constexpr std::uint32_t kMaxGeneration = (sizeof(std::uintptr_t) >= 8U) ? 0xffffffffU : 0xffffU;

[[nodiscard]] ofsn_tls_session_t* encodeHandle(std::uint32_t slotIndex, std::uint32_t generation) noexcept {
  if constexpr (sizeof(std::uintptr_t) >= 8U) {
    const std::uintptr_t raw = (static_cast<std::uintptr_t>(generation) << 32U)
        | static_cast<std::uintptr_t>(slotIndex + 1U);
    return reinterpret_cast<ofsn_tls_session_t*>(raw);
  } else {
    const std::uintptr_t raw = (static_cast<std::uintptr_t>(generation & 0xffffU) << 16U)
        | static_cast<std::uintptr_t>((slotIndex + 1U) & 0xffffU);
    return reinterpret_cast<ofsn_tls_session_t*>(raw);
  }
}

[[nodiscard]] bool decodeHandle(
    ofsn_tls_session_t* handle,
    std::uint32_t* slotIndex,
    std::uint32_t* generation) noexcept {
  const auto raw = reinterpret_cast<std::uintptr_t>(handle);
  if (raw == 0U) return false;
  std::uint32_t low = 0U;
  std::uint32_t high = 0U;
  if constexpr (sizeof(std::uintptr_t) >= 8U) {
    low = static_cast<std::uint32_t>(raw & 0xffffffffULL);
    high = static_cast<std::uint32_t>((raw >> 32U) & 0xffffffffULL);
  } else {
    low = static_cast<std::uint32_t>(raw & 0xffffU);
    high = static_cast<std::uint32_t>((raw >> 16U) & 0xffffU);
  }
  if (low == 0U || high == 0U) return false;
  *slotIndex = low - 1U;
  *generation = high;
  return true;
}

template <typename OutSpan>
std::size_t rawTransportReadSomeAdapter(
    void* ctx,
    OutSpan output,
    std::uint32_t timeoutMs,
    ofsl::network::pal::NetworkTLSOperationCheck check,
    void* opCtx) {
  return rawTransportReadSomeBytes(
      static_cast<SocketTransportState*>(ctx),
      output.data(),
      output.size(),
      timeoutMs,
      check,
      opCtx);
}

template <typename InSpan>
void rawTransportWriteAllAdapter(
    void* ctx,
    InSpan input,
    std::uint32_t timeoutMs,
    ofsl::network::pal::NetworkTLSOperationCheck check,
    void* opCtx) {
  rawTransportWriteAllBytes(
      static_cast<SocketTransportState*>(ctx),
      input.data(),
      input.size(),
      timeoutMs,
      check,
      opCtx);
}

}  // namespace

void TlsSessionRecord::closeResources() noexcept {
  if (closed) return;
  closed = true;
  if (tlsSocket) {
    tlsSocket->closeNotify();
    tlsSocket.reset();
  }
  if (transportState && transportState->sock != kInvalidNativeSocket) {
    closeNativeSocket(transportState->sock);
    transportState->sock = kInvalidNativeSocket;
  }
  plaintextPending.clear();
}

TlsSessionRecord::~TlsSessionRecord() noexcept {
  closeResources();
}

#if defined(_WIN32)
void ensureWinsockInitialized() noexcept {
  static std::once_flag once;
  std::call_once(once, [] {
    WSADATA wsa{};
    (void)WSAStartup(MAKEWORD(2, 2), &wsa);
  });
}

void closeNativeSocket(NativeSocket s) noexcept {
  if (s != kInvalidNativeSocket) {
    closesocket(s);
  }
}

bool setSocketNonBlocking(NativeSocket s) noexcept {
  u_long mode = 1UL;
  return ioctlsocket(s, FIONBIO, &mode) == 0;
}

int pollSocket(NativeSocket s, short events, int timeoutMs) noexcept {
  WSAPOLLFD pfd{};
  pfd.fd = s;
  pfd.events = events;
  return WSAPoll(&pfd, 1U, timeoutMs);
}

bool lastErrorWouldBlock() noexcept {
  const int e = WSAGetLastError();
  return e == WSAEWOULDBLOCK || e == WSAEINPROGRESS;
}
#else
void ensureWinsockInitialized() noexcept {}

void closeNativeSocket(NativeSocket s) noexcept {
  if (s >= 0) {
    close(s);
  }
}

bool setSocketNonBlocking(NativeSocket s) noexcept {
  const int flags = fcntl(s, F_GETFL, 0);
  if (flags < 0) return false;
  return fcntl(s, F_SETFL, flags | O_NONBLOCK) == 0;
}

int pollSocket(NativeSocket s, short events, int timeoutMs) noexcept {
  struct pollfd pfd{};
  pfd.fd = s;
  pfd.events = events;
  for (;;) {
    const int rc = poll(&pfd, 1U, timeoutMs);
    if (rc < 0 && errno == EINTR) continue;
    return rc;
  }
}

bool lastErrorWouldBlock() noexcept {
  return errno == EWOULDBLOCK || errno == EAGAIN || errno == EINPROGRESS;
}
#endif

bool sockaddrToParsedIp(const sockaddr* sa, ParsedIp* out, TextStorage* outText) {
  if (sa == nullptr || out == nullptr) return false;
  char ipBuf[INET6_ADDRSTRLEN]{};
  if (sa->sa_family == AF_INET) {
    const auto* v4 = reinterpret_cast<const sockaddr_in*>(sa);
    out->version = 4U;
    std::memcpy(out->bytes.data(), &v4->sin_addr, 4U);
    if (outText != nullptr) {
      if (inet_ntop(AF_INET, &v4->sin_addr, ipBuf, sizeof(ipBuf)) != nullptr) {
        outText->assign(ipBuf);
      }
    }
    return true;
  }
  if (sa->sa_family == AF_INET6) {
    const auto* v6 = reinterpret_cast<const sockaddr_in6*>(sa);
    out->version = 6U;
    std::memcpy(out->bytes.data(), &v6->sin6_addr, 16U);
    if (outText != nullptr) {
      if (inet_ntop(AF_INET6, &v6->sin6_addr, ipBuf, sizeof(ipBuf)) != nullptr) {
        outText->assign(ipBuf);
      }
    }
    return true;
  }
  return false;
}

std::size_t rawTransportReadSomeBytes(
    SocketTransportState* st,
    std::byte* outputData,
    std::size_t outputSize,
    std::uint32_t timeoutMs,
    ofsl::network::pal::NetworkTLSOperationCheck check,
    void* opCtx) {
  if (check != nullptr) check(opCtx);
  if (st == nullptr || st->sock == kInvalidNativeSocket || outputData == nullptr || outputSize == 0U) {
    return 0U;
  }

  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
  for (;;) {
    if (check != nullptr) check(opCtx);
    const auto now = std::chrono::steady_clock::now();
    if (now >= deadline) {
      st->timedOut.store(true, std::memory_order_release);
      return 0U;
    }
    const auto remMs = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now).count();
    const int waitMs = (remMs <= 0) ? 1 : ((remMs > 1000) ? 1000 : static_cast<int>(remMs));
    const int polled = pollSocket(st->sock, POLLIN, waitMs);
    if (polled == 0) continue;
    if (polled < 0) {
      st->ioFailed.store(true, std::memory_order_release);
      return 0U;
    }
    const int toRead = (outputSize > 65536U) ? 65536 : static_cast<int>(outputSize);
    const auto n = recv(st->sock, reinterpret_cast<char*>(outputData), toRead, 0);
    if (n > 0) return static_cast<std::size_t>(n);
    if (n == 0) return 0U;
#if !defined(_WIN32)
    if (errno == EINTR) continue;
#endif
    if (lastErrorWouldBlock()) continue;
    st->ioFailed.store(true, std::memory_order_release);
    return 0U;
  }
}

void rawTransportWriteAllBytes(
    SocketTransportState* st,
    const std::byte* inputData,
    std::size_t inputSize,
    std::uint32_t timeoutMs,
    ofsl::network::pal::NetworkTLSOperationCheck check,
    void* opCtx) {
  if (st == nullptr || st->sock == kInvalidNativeSocket || (inputData == nullptr && inputSize != 0U)) {
    return;
  }
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
  std::size_t offset = 0U;
  while (offset < inputSize) {
    if (check != nullptr) check(opCtx);
    const auto now = std::chrono::steady_clock::now();
    if (now >= deadline) {
      st->timedOut.store(true, std::memory_order_release);
      return;
    }
    const auto remMs = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now).count();
    const int waitMs = (remMs <= 0) ? 1 : ((remMs > 1000) ? 1000 : static_cast<int>(remMs));
    const int polled = pollSocket(st->sock, POLLOUT, waitMs);
    if (polled == 0) continue;
    if (polled < 0) {
      st->ioFailed.store(true, std::memory_order_release);
      return;
    }
    const std::size_t remaining = inputSize - offset;
    const int toWrite = (remaining > 65536U) ? 65536 : static_cast<int>(remaining);
#if defined(_WIN32)
    const int flags = 0;
#else
    const int flags = MSG_NOSIGNAL;
#endif
    const auto n = send(
        st->sock,
        reinterpret_cast<const char*>(inputData) + offset,
        toWrite,
        flags);
    if (n > 0) {
      offset += static_cast<std::size_t>(n);
      continue;
    }
#if !defined(_WIN32)
    if (n < 0 && errno == EINTR) continue;
#endif
    if (n < 0 && lastErrorWouldBlock()) continue;
    st->ioFailed.store(true, std::memory_order_release);
    return;
  }
}

ofsn_status_t connectPinnedAddress(
    const sockaddr* sa,
    int saLen,
    std::uint32_t timeoutMs,
    NativeSocket* outSocket) noexcept {
  *outSocket = kInvalidNativeSocket;
  const NativeSocket sock = socket(sa->sa_family, SOCK_STREAM, IPPROTO_TCP);
  if (sock == kInvalidNativeSocket) return OFSN_NETWORK_TLS_ERR_INTERNAL;
  if (!setSocketNonBlocking(sock)) {
    closeNativeSocket(sock);
    return OFSN_NETWORK_TLS_ERR_INTERNAL;
  }
  const int nodelay = 1;
  (void)setsockopt(sock, IPPROTO_TCP, TCP_NODELAY, reinterpret_cast<const char*>(&nodelay), sizeof(nodelay));

  const int rc = connect(sock, sa, saLen);
  if (rc != 0) {
    if (!lastErrorWouldBlock()) {
      closeNativeSocket(sock);
      return OFSN_NETWORK_TLS_ERR_INTERNAL;
    }
    const int polled = pollSocket(sock, POLLOUT, static_cast<int>(timeoutMs));
    if (polled == 0) {
      closeNativeSocket(sock);
      return OFSN_NETWORK_TLS_ERR_TIMEOUT;
    }
    if (polled < 0) {
      closeNativeSocket(sock);
      return OFSN_NETWORK_TLS_ERR_INTERNAL;
    }
    int soErr = 0;
    socklen_t soLen = static_cast<socklen_t>(sizeof(soErr));
    if (getsockopt(sock, SOL_SOCKET, SO_ERROR, reinterpret_cast<char*>(&soErr), &soLen) != 0 || soErr != 0) {
      closeNativeSocket(sock);
      return OFSN_NETWORK_TLS_ERR_INTERNAL;
    }
  }
  *outSocket = sock;
  return OFSN_OK;
}

bool normalizeHexPin64(const TextStorage& pin, TextStorage* outLower) {
  if (pin.size() != 64U) return false;
  outLower->clear();
  outLower->reserve(64U);
  for (const char ch : pin) {
    if (hexVal(ch) < 0) return false;
    outLower->push_back(toLowerAscii(ch));
  }
  return true;
}

bool isValidBase64Pin44(const TextStorage& pin) noexcept {
  if (pin.size() != 44U || pin[43] != '=') return false;
  for (std::size_t i = 0; i < 43U; ++i) {
    const char c = pin[i];
    const bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
        || (c >= '0' && c <= '9') || c == '+' || c == '/';
    if (!ok) return false;
  }
  return true;
}

std::shared_ptr<TlsSessionRecord> lookupSession(ofsn_tls_session_t* handle) noexcept {
  std::uint32_t idx = 0U;
  std::uint32_t gen = 0U;
  if (!decodeHandle(handle, &idx, &gen)) return {};
  auto& table = sessionTable();
  std::lock_guard<std::mutex> lock(table.mutex);
  if (idx >= table.slots.size()) return {};
  if (table.slots[idx].generation != gen || !table.slots[idx].record) return {};
  return table.slots[idx].record;
}

ofsn_status_t insertSession(
    std::shared_ptr<TlsSessionRecord> record,
    ofsn_tls_session_t** outHandle) {
  auto& table = sessionTable();
  std::lock_guard<std::mutex> lock(table.mutex);
  for (std::size_t i = 0; i < table.slots.size(); ++i) {
    if (!table.slots[i].record) {
      table.slots[i].record = std::move(record);
      *outHandle = encodeHandle(static_cast<std::uint32_t>(i), table.slots[i].generation);
      return OFSN_OK;
    }
  }
  if (table.slots.size() >= kMaxSessions) {
    return OFSN_NETWORK_TLS_ERR_RESOURCE_EXHAUSTED;
  }
  SessionSlot slot{};
  slot.generation = 1U;
  slot.record = std::move(record);
  const auto idx = static_cast<std::uint32_t>(table.slots.size());
  table.slots.push_back(std::move(slot));
  *outHandle = encodeHandle(idx, 1U);
  return OFSN_OK;
}

std::shared_ptr<TlsSessionRecord> removeSession(ofsn_tls_session_t* handle) noexcept {
  std::uint32_t idx = 0U;
  std::uint32_t gen = 0U;
  if (!decodeHandle(handle, &idx, &gen)) return {};
  auto& table = sessionTable();
  std::lock_guard<std::mutex> lock(table.mutex);
  if (idx < table.slots.size() && table.slots[idx].generation == gen && table.slots[idx].record) {
    auto target = std::move(table.slots[idx].record);
    table.slots[idx].generation = (table.slots[idx].generation >= kMaxGeneration) ? 1U : (table.slots[idx].generation + 1U);
    return target;
  }
  return {};
}

void drainAllSessions(ValueStorage<std::shared_ptr<TlsSessionRecord>>* outSessions) {
  auto& table = sessionTable();
  std::lock_guard<std::mutex> lock(table.mutex);
  for (auto& slot : table.slots) {
    if (slot.record) {
      outSessions->push_back(std::move(slot.record));
      slot.generation = (slot.generation >= kMaxGeneration) ? 1U : (slot.generation + 1U);
    }
  }
}

std::shared_ptr<TlsSessionRecord> popNextSession() noexcept {
  auto& table = sessionTable();
  std::lock_guard<std::mutex> lock(table.mutex);
  for (auto& slot : table.slots) {
    if (slot.record) {
      auto target = std::move(slot.record);
      slot.generation = (slot.generation >= kMaxGeneration) ? 1U : (slot.generation + 1U);
      return target;
    }
  }
  return {};
}

ofsn_status_t performAwsLcHandshake(
    TlsSessionRecord& rec,
    const TextStorage& overrideServerName,
    std::uint32_t timeoutMs) noexcept {
  ofsn_status_t status = OFSN_NETWORK_TLS_ERR_INTERNAL;
  const ofsn_status_t exc = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::network::pal::NetworkTLSClientOptions tlsOpts{};
    tlsOpts.peerHost = rec.savedOptions.host;
    tlsOpts.sniHostname = !overrideServerName.empty()
        ? overrideServerName
        : (!rec.savedOptions.serverName.empty() ? rec.savedOptions.serverName : rec.savedOptions.host);
    if (!rec.savedOptions.caBundlePem.empty()) {
      const auto* ptr = reinterpret_cast<const std::uint8_t*>(rec.savedOptions.caBundlePem.data());
      tlsOpts.trustBytes.assign(ptr, ptr + rec.savedOptions.caBundlePem.size());
    }
    tlsOpts.alpnProtocols = rec.savedOptions.alpnProtocols;

    // 校验并传递完整多 Pin 集合（不丢弃 [1..N-1]），由 AWS-LC 层以 CRYPTO_memcmp 恒定时间匹配任一 Pin。
    ValueStorage<TextStorage> normalizedPins;
    ValueStorage<const char*> pinPtrs;
    if (!rec.savedOptions.pinnedSha256List.empty()) {
      normalizedPins.reserve(rec.savedOptions.pinnedSha256List.size());
      pinPtrs.reserve(rec.savedOptions.pinnedSha256List.size());
      for (const auto& pin : rec.savedOptions.pinnedSha256List) {
        TextStorage hexNorm;
        if (normalizeHexPin64(pin, &hexNorm)) {
          normalizedPins.push_back(std::move(hexNorm));
        } else if (isValidBase64Pin44(pin)) {
          normalizedPins.push_back(pin);
        } else {
          status = OFSN_NETWORK_TLS_ERR_INVALID_ARG;
          return;
        }
      }
      for (const auto& item : normalizedPins) {
        pinPtrs.push_back(item.c_str());
      }
    }

    ofsl::network::pal::NetworkTLSRawTransport rawTransport{};
    rawTransport.context = rec.transportState.get();
    rawTransport.readSome = &rawTransportReadSomeAdapter;
    rawTransport.writeAll = &rawTransportWriteAllAdapter;
    rec.transportState->timedOut.store(false, std::memory_order_release);
    rec.transportState->ioFailed.store(false, std::memory_order_release);

    ofsl::network::pal::NetworkTLSSessionInfoSnapshot snap{};
    std::unique_ptr<ofsl::network::pal::NetworkTLSSocket> connected;
    const ofsn_status_t connExc = ofsl::runtime::invokeWithExceptionStatus([&] {
      connected = ofsl::network::pal::connectNetworkTlsSocketWithPinList(
          rawTransport,
          tlsOpts,
          pinPtrs.empty() ? nullptr : pinPtrs.data(),
          pinPtrs.size(),
          timeoutMs,
          &snap);
    });
    if (connExc != OFSN_OK || !connected) {
      if (rec.transportState->timedOut.load(std::memory_order_acquire)) {
        status = OFSN_NETWORK_TLS_ERR_TIMEOUT;
      } else if (connExc == OFSN_ERR_RESOURCE_EXHAUSTED) {
        status = OFSN_ERR_RESOURCE_EXHAUSTED;
      } else {
        status = OFSN_NETWORK_TLS_ERR_PERMISSION_DENIED;
      }
      return;
    }
    rec.negotiatedProtocolVersion.assign(snap.protocolVersion);
    rec.negotiatedCipherSuite.assign(snap.cipherSuite);
    rec.negotiatedAlpn = (snap.negotiatedAlpn[0] != '\0')
        ? TextStorage(snap.negotiatedAlpn)
        : connected->negotiatedAlpn();
    rec.peerCertSha256Hex.assign(snap.peerCertSha256Hex);
    rec.tlsSocket = std::move(connected);
    rec.tlsActive = true;
    status = OFSN_OK;
  });
  return exc == OFSN_OK ? status : exc;
}

TlsSessionInfo buildSessionInfo(const TlsSessionRecord& rec) {
  TlsSessionInfo info{};
  info.protocolVersion = rec.tlsActive ? rec.negotiatedProtocolVersion : "plaintext";
  info.cipherSuite = rec.tlsActive ? rec.negotiatedCipherSuite : "";
  info.negotiatedAlpn = rec.negotiatedAlpn;
  info.peerSha256Hex = rec.tlsActive ? rec.peerCertSha256Hex : "";
  info.peerIp = rec.peerIp;
  info.startTlsUpgraded = rec.startTlsUpgraded;
  return info;
}

ofsn_status_t readStartTlsBanner(
    TlsSessionRecord& rec,
    const TextStorage& expectedPrefix,
    std::uint32_t timeoutMs) noexcept {
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exc = ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
    TextStorage received;
    while (received.size() < kMaxStartTlsBannerBytes) {
      const auto now = std::chrono::steady_clock::now();
      if (now >= deadline) {
        status = OFSN_NETWORK_TLS_ERR_TIMEOUT;
        return;
      }
      const auto remMs = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now).count();
      const int waitMs = (remMs <= 0) ? 1 : ((remMs > 500) ? 500 : static_cast<int>(remMs));
      const int polled = pollSocket(rec.transportState->sock, POLLIN, waitMs);
      if (polled == 0) continue;
      if (polled < 0) {
        status = OFSN_NETWORK_TLS_ERR_INTERNAL;
        return;
      }

      char ch = '\0';
      const auto n = recv(rec.transportState->sock, &ch, 1, 0);
      if (n <= 0) {
#if !defined(_WIN32)
        if (n < 0 && errno == EINTR) continue;
#endif
        if (n < 0 && lastErrorWouldBlock()) continue;
        status = OFSN_NETWORK_TLS_ERR_PERMISSION_DENIED;
        return;
      }
      received.push_back(ch);
      if (ch == '\n') break;
    }
    if (received.size() < expectedPrefix.size()
        || std::memcmp(received.data(), expectedPrefix.data(), expectedPrefix.size()) != 0) {
      status = OFSN_NETWORK_TLS_ERR_PERMISSION_DENIED;
      return;
    }
    status = OFSN_OK;
  });
  return exc == OFSN_OK ? status : exc;
}

#endif  // !defined(__EMSCRIPTEN__)

}  // namespace ofsl::network_tls::detail
