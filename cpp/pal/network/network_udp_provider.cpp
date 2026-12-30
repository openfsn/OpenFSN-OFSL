// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-udp-unit
// v2.13.0 UDP 扩展遵循 Plan 0011 约束（同文件保持单一 docId 绑定）。
#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#endif

#include "network_udp_provider.hpp"

#include "network_native_runtime.hpp"
#include "network_operation_deadline.hpp"

#include <uv.h>

#include <array>
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <shared_mutex>
#include <utility>

namespace ofsl::network::pal {
namespace {

[[noreturn]] void throwLibuvError(int status, const char* operation) {
  switch (status) {
    case UV_ETIMEDOUT: throw NetworkProviderError(OFSN_ERR_TIMEOUT, operation);
    case UV_ECANCELED:
    case UV_EAGAIN:
    case UV_EBUSY: throw NetworkProviderError(OFSN_ERR_BUSY, operation);
    case UV_ENOBUFS:
    case UV_ENOMEM:
    case UV_EMFILE:
    case UV_ENFILE: throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, operation);
    case UV_EINVAL:
    case UV_EAFNOSUPPORT:
    case UV_EADDRNOTAVAIL:
    case UV_ENODEV: throw NetworkProviderError(OFSN_ERR_INVALID_ARG, operation);
    case UV_EACCES:
    case UV_EPERM: throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, operation);
    case UV_EBADF:
    case UV_ENOTSOCK:
    case UV_EPIPE:
    case UV_ECONNRESET:
    case UV_ENOTCONN:
    case UV_ESHUTDOWN: throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, operation);
    default: throw NetworkProviderError(OFSN_ERR_INTERNAL, operation);
  }
}

[[nodiscard]] std::uint64_t deadlinePollIntervalMs(NetworkOperationDeadline deadline) {
  const auto remaining = remainingNetworkOperationTimeoutMs(deadline);
  if (remaining == 0U) return 1U;
  return std::min<std::uint64_t>(remaining, 10U);
}

struct NativeUDPAddress final {
  sockaddr_storage storage{};
  int length = 0;
};

[[nodiscard]] NativeUDPAddress toNativeAddress(const UDPProviderEndpoint& endpoint) {
  NativeUDPAddress result;
  if (endpoint.family == UDPProviderFamily::IPv4) {
    sockaddr_in address{};
    if (uv_ip4_addr(endpoint.address.c_str(), endpoint.port, &address) != 0) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "UDP IPv4 地址非法");
    }
    std::memcpy(&result.storage, &address, sizeof(address));
    result.length = static_cast<int>(sizeof(address));
    return result;
  }
  if (endpoint.family == UDPProviderFamily::IPv6) {
    sockaddr_in6 address{};
    if (uv_ip6_addr(endpoint.address.c_str(), endpoint.port, &address) != 0) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "UDP IPv6 地址非法");
    }
    if (endpoint.scopeId.has_value()) {
      if (endpoint.address.find('%') != std::string::npos
          && address.sin6_scope_id != *endpoint.scopeId) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "UDP IPv6 scopeId 与地址 zone 不一致");
      }
      address.sin6_scope_id = *endpoint.scopeId;
    }
    std::memcpy(&result.storage, &address, sizeof(address));
    result.length = static_cast<int>(sizeof(address));
    return result;
  }
  throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "UDP address family 非法");
}

[[nodiscard]] UDPProviderEndpoint fromNativeAddress(const sockaddr* address) {
  if (address == nullptr) throw NetworkProviderError(OFSN_ERR_INTERNAL, "libuv UDP endpoint 为空");
  std::array<char, INET6_ADDRSTRLEN> text{};
  if (address->sa_family == AF_INET) {
    const auto* ipv4 = reinterpret_cast<const sockaddr_in*>(address);
    if (uv_ip4_name(ipv4, text.data(), text.size()) != 0) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "UDP IPv4 endpoint 格式化失败");
    }
    return {UDPProviderFamily::IPv4, text.data(), std::nullopt, ntohs(ipv4->sin_port)};
  }
  if (address->sa_family == AF_INET6) {
    const auto* ipv6 = reinterpret_cast<const sockaddr_in6*>(address);
    if (uv_ip6_name(ipv6, text.data(), text.size()) != 0) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "UDP IPv6 endpoint 格式化失败");
    }
    const auto scope = ipv6->sin6_scope_id == 0U
        ? std::nullopt : std::optional<std::uint32_t>(ipv6->sin6_scope_id);
    return {UDPProviderFamily::IPv6, text.data(), scope, ntohs(ipv6->sin6_port)};
  }
  throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "libuv UDP 返回未知地址族");
}

struct UDPReceiveOperation;

struct LibuvUDPState final {
  LibuvUDPState() : runtime(networkNativeRuntime().acquire()) {}

  NetworkNativeRuntime::Lease runtime;
  uv_loop_t* loop = nullptr;
  uv_udp_t socket{};
  std::atomic<bool> disposed{false};
  std::atomic<bool> socketInitialized{false};
  std::atomic<bool> transportClosing{false};
  UDPReceiveOperation* activeReceive = nullptr;
  std::mutex closeMutex;
  std::condition_variable closeChanged;
  std::size_t pendingCloses = 0U;
};

void onStateHandleClosed(uv_handle_t* handle) noexcept {
  auto* state = static_cast<LibuvUDPState*>(handle->data);
  if (state == nullptr) return;
  std::lock_guard lock(state->closeMutex);
  if (state->pendingCloses != 0U) --state->pendingCloses;
  state->closeChanged.notify_all();
}

void closeStateNoexcept(LibuvUDPState& state) noexcept {
  try {
    state.runtime.invokeCleanup([&state](uv_loop_t&) {
      if (state.socketInitialized.exchange(false)
          && !uv_is_closing(reinterpret_cast<uv_handle_t*>(&state.socket))) {
        {
          std::lock_guard lock(state.closeMutex);
          ++state.pendingCloses;
        }
        uv_close(reinterpret_cast<uv_handle_t*>(&state.socket), onStateHandleClosed);
      }
    });
    std::unique_lock lock(state.closeMutex);
    state.closeChanged.wait(lock, [&state] { return state.pendingCloses == 0U; });
  } catch (...) {
    // lease 尚存时关闭路径必须在 owner loop；异常只允许阻止后续 I/O，不能越过析构边界。
  }
}

struct StateCloser final {
  void operator()(LibuvUDPState* state) const noexcept {
    if (state == nullptr) return;
    closeStateNoexcept(*state);
    delete state;
  }
};

using StatePtr = std::unique_ptr<LibuvUDPState, StateCloser>;

[[nodiscard]] LibuvUDPState* stateFromAddress(std::uintptr_t address) {
  return reinterpret_cast<LibuvUDPState*>(address);
}

struct TimerCloseWaiter final {
  std::mutex mutex;
  std::condition_variable changed;
  bool closed = false;
};

void closeTimer(NetworkNativeRuntime::Lease& runtime, uv_timer_t& timer) {
  auto waiter = std::make_shared<TimerCloseWaiter>();
  runtime.invokeCleanup([&timer, waiter](uv_loop_t&) {
    uv_timer_stop(&timer);
    if (uv_is_closing(reinterpret_cast<uv_handle_t*>(&timer))) {
      std::lock_guard lock(waiter->mutex);
      waiter->closed = true;
      waiter->changed.notify_all();
      return;
    }
    timer.data = waiter.get();
    uv_close(reinterpret_cast<uv_handle_t*>(&timer), [](uv_handle_t* handle) {
      auto* signal = static_cast<TimerCloseWaiter*>(handle->data);
      if (signal == nullptr) return;
      std::lock_guard lock(signal->mutex);
      signal->closed = true;
      signal->changed.notify_all();
    });
  });
  std::unique_lock lock(waiter->mutex);
  waiter->changed.wait(lock, [&waiter] { return waiter->closed; });
}

struct UDPReceiveOperation final {
  uv_timer_t timer{};
  LibuvUDPState* state = nullptr;
  NetworkOperationDeadline deadline{};
  UDPProviderDatagram datagram{};
  std::mutex mutex;
  std::condition_variable changed;
  int status = UV_ECANCELED;
  bool completed = false;
  bool timedOut = false;
  bool interrupted = false;
  bool truncated = false;
};

void finishUDPReceive(UDPReceiveOperation& operation, int status) {
  (void)uv_udp_recv_stop(&operation.state->socket);
  {
    std::lock_guard lock(operation.mutex);
    operation.status = status;
    operation.completed = true;
  }
  operation.changed.notify_all();
}

void onUDPReceiveAllocate(uv_handle_t* handle, std::size_t suggested, uv_buf_t* buffer) {
  auto& state = *static_cast<LibuvUDPState*>(handle->data);
  if (state.activeReceive == nullptr || state.activeReceive->datagram.payload.empty()) {
    *buffer = uv_buf_init(nullptr, 0);
    return;
  }
  auto& payload = state.activeReceive->datagram.payload;
  const auto length = static_cast<unsigned int>(std::min(suggested, payload.size()));
  *buffer = uv_buf_init(reinterpret_cast<char*>(payload.data()), length);
}

void onUDPReceive(uv_udp_t* socket, ssize_t count, const uv_buf_t*, const sockaddr* peer, unsigned flags) {
  auto& state = *static_cast<LibuvUDPState*>(socket->data);
  if (state.activeReceive == nullptr) return;
  auto& operation = *state.activeReceive;
  if (count < 0) {
    finishUDPReceive(operation, static_cast<int>(count));
    return;
  }
  if (peer == nullptr) return;
  if ((flags & UV_UDP_PARTIAL) != 0U) {
    operation.truncated = true;
    finishUDPReceive(operation, UV_ENOBUFS);
    return;
  }
  operation.datagram.peer = fromNativeAddress(peer);
  operation.datagram.payload.resize(static_cast<std::size_t>(count));
  finishUDPReceive(operation, 0);
}

void onUDPReceiveDeadline(uv_timer_t* timer) {
  auto& operation = *static_cast<UDPReceiveOperation*>(timer->data);
  if (operation.completed) return;
  if (operation.state->disposed.load()) {
    operation.interrupted = true;
    finishUDPReceive(operation, UV_ECANCELED);
    return;
  }
  if (remainingNetworkOperationTimeoutMs(operation.deadline) == 0U) {
    operation.timedOut = true;
    finishUDPReceive(operation, UV_ETIMEDOUT);
  }
}

struct UDPSendOperation final {
  uv_udp_send_t request{};
  uv_timer_t timer{};
  LibuvUDPState* state = nullptr;
  NetworkOperationDeadline deadline{};
  std::mutex mutex;
  std::condition_variable changed;
  int status = UV_ECANCELED;
  bool completed = false;
  bool timedOut = false;
  bool interrupted = false;
};

void finishUDPSend(UDPSendOperation& operation, int status) {
  {
    std::lock_guard lock(operation.mutex);
    operation.status = status;
    operation.completed = true;
  }
  operation.changed.notify_all();
}

void onUDPSend(uv_udp_send_t* request, int status) {
  finishUDPSend(*static_cast<UDPSendOperation*>(request->data), status);
}

void closeSendTransport(UDPSendOperation& operation) {
  if (operation.state->transportClosing.exchange(true)
      || uv_is_closing(reinterpret_cast<uv_handle_t*>(&operation.state->socket))) return;
  {
    std::lock_guard lock(operation.state->closeMutex);
    ++operation.state->pendingCloses;
  }
  uv_close(reinterpret_cast<uv_handle_t*>(&operation.state->socket), onStateHandleClosed);
}

void onUDPSendDeadline(uv_timer_t* timer) {
  auto& operation = *static_cast<UDPSendOperation*>(timer->data);
  if (operation.completed) return;
  if (operation.state->disposed.load()) {
    operation.interrupted = true;
    closeSendTransport(operation);
    return;
  }
  if (remainingNetworkOperationTimeoutMs(operation.deadline) == 0U) {
    operation.timedOut = true;
    closeSendTransport(operation);
  }
}

void waitForReceive(UDPReceiveOperation& operation) {
  std::unique_lock lock(operation.mutex);
  operation.changed.wait(lock, [&operation] { return operation.completed; });
}

void waitForSend(UDPSendOperation& operation) {
  std::unique_lock lock(operation.mutex);
  operation.changed.wait(lock, [&operation] { return operation.completed; });
}

}  // namespace

NetworkUDPProvider::NetworkUDPProvider(std::unique_ptr<NetworkUnitProvider> provider,
                                       UDPProviderEndpoint endpoint,
                                       bool reuseAddress,
                                       bool broadcast)
    : provider_(std::move(provider)), local_(std::move(endpoint)), broadcast_(broadcast) {
  if (!provider_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "UDP Provider 不能为空");
  StatePtr state(new LibuvUDPState());
  auto boundEndpoint = local_;
  state->runtime.invoke([&state, &boundEndpoint, reuseAddress, broadcast](uv_loop_t& loop) {
    state->loop = &loop;
    if (const auto status = uv_udp_init(&loop, &state->socket); status != 0) {
      throwLibuvError(status, "libuv UDP socket 初始化失败");
    }
    state->socketInitialized = true;
    state->socket.data = state.get();
    const auto address = toNativeAddress(boundEndpoint);
    const auto bindFlags = reuseAddress ? UV_UDP_REUSEADDR : 0U;
    if (const auto status = uv_udp_bind(&state->socket,
                                        reinterpret_cast<const sockaddr*>(&address.storage), bindFlags); status != 0) {
      throwLibuvError(status, "libuv UDP bind 失败");
    }
    if (broadcast && boundEndpoint.family == UDPProviderFamily::IPv4) {
      if (const auto status = uv_udp_set_broadcast(&state->socket, 1); status != 0) {
        throwLibuvError(status, "libuv UDP broadcast 配置失败");
      }
    }
    sockaddr_storage actual{};
    int actualLength = static_cast<int>(sizeof(actual));
    if (const auto status = uv_udp_getsockname(&state->socket,
                                               reinterpret_cast<sockaddr*>(&actual), &actualLength); status != 0) {
      throwLibuvError(status, "libuv UDP local endpoint 读取失败");
    }
    boundEndpoint = fromNativeAddress(reinterpret_cast<const sockaddr*>(&actual));
  });
  local_ = std::move(boundEndpoint);
  socket_.store(reinterpret_cast<std::uintptr_t>(state.release()));
}

NetworkUDPProvider::~NetworkUDPProvider() noexcept { dispose(); }

void NetworkUDPProvider::assertActive() const {
  const auto* state = stateFromAddress(socket_.load());
  if (disposed_.load() || state == nullptr || state->disposed.load() || state->transportClosing.load()) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "UDP Provider 已释放");
  }
}

UDPProviderEndpoint NetworkUDPProvider::localEndpoint() const {
  std::shared_lock lock(ioMutex_);
  assertActive();
  return local_;
}

NetworkProviderIdentity NetworkUDPProvider::identity() const {
  std::shared_lock lock(ioMutex_);
  assertActive();
  return provider_->identity();
}

namespace {

[[nodiscard]] std::string formatIpv6ScopeInterface(
    const UDPProviderEndpoint* iface,
    std::uint32_t scopeId) {
  std::string baseIp = "::";
  if (iface != nullptr) {
    const auto percent = iface->address.find('%');
    baseIp = percent == std::string::npos ? iface->address : iface->address.substr(0, percent);
  }
  if (scopeId == 0U) return baseIp;
  std::array<char, 128> iid{};
  std::size_t iidSize = iid.size();
  if (uv_if_indextoiid(scopeId, iid.data(), &iidSize) != 0 || iidSize == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "IPv6 组播接口 scopeId 无效");
  }
  baseIp.push_back('%');
  baseIp.append(iid.data(), iidSize);
  return baseIp;
}

}  // namespace

void NetworkUDPProvider::multicast(
    const UDPProviderEndpoint* group,
    const UDPProviderEndpoint* iface,
    bool join,
    const MulticastSettings& settings) {
  std::unique_lock lock(ioMutex_);
  assertActive();
  if (group == nullptr && !settings.ttl.has_value() && !settings.loopback.has_value()) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "UDP 组播配置至少需要提供 ttl 或 loopback");
  }
  if (settings.ttl.has_value() && (*settings.ttl == 0U || *settings.ttl > 255U)) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "组播 TTL 必须在 1 到 255 之间");
  }

  std::string groupAddr;
  std::optional<std::string> ifaceAddr;
  if (group != nullptr) {
    if (group->family != local_.family || (iface != nullptr && iface->family != group->family)) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "组播地址族不匹配");
    }
    const auto groupNative = toNativeAddress(*group);
    if (group->family == UDPProviderFamily::IPv4) {
      const auto* v4 = reinterpret_cast<const sockaddr_in*>(&groupNative.storage);
      if ((ntohl(v4->sin_addr.s_addr) >> 28) != 14U) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "地址不是 IPv4 组播地址");
      }
      groupAddr = group->address;
      if (iface != nullptr) {
        (void)toNativeAddress(*iface);
        ifaceAddr = iface->address;
      }
    } else {
      const auto* v6 = reinterpret_cast<const sockaddr_in6*>(&groupNative.storage);
      if (v6->sin6_addr.s6_addr[0] != 0xffU) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "地址不是 IPv6 组播地址");
      }
      const std::uint32_t groupScope = v6->sin6_scope_id;
      std::uint32_t ifaceScope = 0U;
      if (iface != nullptr) {
        const auto ifaceNative = toNativeAddress(*iface);
        ifaceScope = reinterpret_cast<const sockaddr_in6*>(&ifaceNative.storage)->sin6_scope_id;
      }
      if (groupScope != 0U && ifaceScope != 0U && groupScope != ifaceScope) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "IPv6 组播 group 与 interface 的 scopeId 不一致");
      }
      const std::uint32_t effectiveScope = ifaceScope != 0U ? ifaceScope : groupScope;
      const auto groupPercent = group->address.find('%');
      groupAddr = groupPercent == std::string::npos
          ? group->address
          : group->address.substr(0, groupPercent);
      if (effectiveScope != 0U) {
        ifaceAddr = formatIpv6ScopeInterface(iface, effectiveScope);
      } else if (iface != nullptr) {
        ifaceAddr = iface->address;
      }
    }
  }

  auto& state = *stateFromAddress(socket_.load());
  state.runtime.invoke([&](uv_loop_t&) {
    auto* socket = &state.socket;
    if (uv_is_closing(reinterpret_cast<uv_handle_t*>(socket))) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "组播套接字已关闭");
    }
    const auto membership = [&](uv_membership action) {
      return uv_udp_set_membership(
          socket, groupAddr.c_str(), ifaceAddr.has_value() ? ifaceAddr->c_str() : nullptr, action);
    };
    if (group != nullptr) {
      const int status = membership(join ? UV_JOIN_GROUP : UV_LEAVE_GROUP);
      if (status != 0) throwLibuvError(status, "组播成员变更失败");
      if (!join) return;
    }
    int status = 0;
    if (settings.ttl.has_value()) {
      status = uv_udp_set_multicast_ttl(socket, static_cast<int>(*settings.ttl));
    }
    if (status == 0 && settings.loopback.has_value()) {
      status = uv_udp_set_multicast_loop(socket, *settings.loopback ? 1 : 0);
    }
    if (status != 0) {
      if (group != nullptr) {
        const int rollback = membership(UV_LEAVE_GROUP);
        if (rollback != 0) throwLibuvError(rollback, "组播配置失败且退出组播失败");
      }
      throwLibuvError(status, "组播选项配置失败");
    }
  });
}

UDPProviderDatagram NetworkUDPProvider::receive(std::uint32_t maxBytes, std::uint32_t timeoutMs) {
  if (maxBytes == 0U) throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "UDP maxBytes 必须大于 0");
  std::unique_lock lock(ioMutex_);
  assertActive();
  auto& state = *stateFromAddress(socket_.load());
  UDPReceiveOperation operation;
  operation.state = &state;
  operation.deadline = makeNetworkOperationDeadline(timeoutMs);
  operation.datagram.payload.resize(std::min<std::uint32_t>(maxBytes, 65507U));
  state.runtime.invoke([&state, &operation](uv_loop_t& loop) {
    operation.timer.data = &operation;
    state.activeReceive = &operation;
    if (const auto status = uv_udp_recv_start(&state.socket, onUDPReceiveAllocate, onUDPReceive); status != 0) {
      state.activeReceive = nullptr;
      throwLibuvError(status, "libuv UDP receive 启动失败");
    }
    if (const auto status = uv_timer_init(&loop, &operation.timer); status != 0) {
      (void)uv_udp_recv_stop(&state.socket);
      state.activeReceive = nullptr;
      throwLibuvError(status, "libuv UDP receive timer 初始化失败");
    }
    const auto interval = deadlinePollIntervalMs(operation.deadline);
    (void)uv_timer_start(&operation.timer, onUDPReceiveDeadline, interval, interval);
  });
  waitForReceive(operation);
  state.runtime.invokeCleanup([&state](uv_loop_t&) { state.activeReceive = nullptr; });
  closeTimer(state.runtime, operation.timer);
  if (disposed_.load() || state.disposed.load()) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "UDP Provider 已释放");
  if (operation.interrupted) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "UDP Provider 已释放");
  if (operation.timedOut) throw NetworkProviderError(OFSN_ERR_TIMEOUT, "UDP I/O 超时");
  if (operation.truncated) throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "UDP datagram 超过 maxBytes");
  if (operation.status != 0) throwLibuvError(operation.status, "libuv UDP receive 失败");
  return std::move(operation.datagram);
}

std::uint64_t NetworkUDPProvider::send(const UDPProviderEndpoint& peer,
                                       const std::vector<std::byte>& payload,
                                       std::uint32_t timeoutMs) {
  if (payload.size() > 65507U) throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "UDP payload 超过协议上限");
  std::unique_lock lock(ioMutex_);
  assertActive();
  auto& state = *stateFromAddress(socket_.load());
  UDPSendOperation operation;
  operation.state = &state;
  operation.deadline = makeNetworkOperationDeadline(timeoutMs);
  const auto address = toNativeAddress(peer);
  bool timerInitialized = false;
  const auto sendStatus = state.runtime.invoke([&state, &operation, &payload, &address, &timerInitialized](uv_loop_t& loop) {
    operation.request.data = &operation;
    operation.timer.data = &operation;
    const auto timerStatus = uv_timer_init(&loop, &operation.timer);
    if (timerStatus != 0) return timerStatus;
    timerInitialized = true;
    auto buffer = uv_buf_init(const_cast<char*>(reinterpret_cast<const char*>(payload.data())),
                              static_cast<unsigned int>(payload.size()));
    const auto requestStatus = uv_udp_send(&operation.request, &state.socket, &buffer, 1,
                                           reinterpret_cast<const sockaddr*>(&address.storage), onUDPSend);
    if (requestStatus != 0) return requestStatus;
    const auto interval = deadlinePollIntervalMs(operation.deadline);
    (void)uv_timer_start(&operation.timer, onUDPSendDeadline, interval, interval);
    return 0;
  });
  if (sendStatus != 0) {
    if (timerInitialized) closeTimer(state.runtime, operation.timer);
    throwLibuvError(sendStatus, "libuv UDP send 启动失败");
  }
  waitForSend(operation);
  closeTimer(state.runtime, operation.timer);
  if (disposed_.load() || state.disposed.load()) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "UDP Provider 已释放");
  if (operation.interrupted) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "UDP Provider 已释放");
  if (operation.timedOut) throw NetworkProviderError(OFSN_ERR_TIMEOUT, "UDP I/O 超时");
  if (operation.status != 0) throwLibuvError(operation.status, "libuv UDP send 失败");
  return static_cast<std::uint64_t>(payload.size());
}

void NetworkUDPProvider::dispose() noexcept {
  if (disposed_.exchange(true)) return;
  if (auto* state = stateFromAddress(socket_.load()); state != nullptr) state->disposed.store(true);
  std::unique_lock lock(ioMutex_);
  StateCloser{}(stateFromAddress(socket_.exchange(0U)));
  if (provider_) provider_->dispose();
}

std::unique_ptr<NetworkUDPProvider> createNativeUDPProvider(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    UDPProviderEndpoint endpoint,
    bool reuseAddress,
    bool broadcast) {
  const NetworkProviderAuthorization authorization{{"network.udp.bind"}, {}, NetworkPlacement::Local};
  const NetworkProviderResolver resolver({{NetworkProviderMode::Native, true}});
  const auto decision = resolver.resolve(NetworkUnitId::UDP, NetworkPlatform::Native, requested, authorization);
  const NetworkProviderFactory factory;
  return std::make_unique<NetworkUDPProvider>(factory.create(NetworkUnitId::UDP, context, decision),
                                              std::move(endpoint), reuseAddress, broadcast);
}

}  // namespace ofsl::network::pal
