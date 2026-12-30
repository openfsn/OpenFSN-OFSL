// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-tcp-unit
// v2.13.0 TCP 扩展遵循 Plan 0011 约束（同文件保持单一 docId 绑定）。
#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#endif

#include "network_tcp_provider.hpp"
#include "network_native_runtime.hpp"
#include "network_operation_deadline.hpp"
#include "network_tls_helpers.hpp"
#include "network_tls_material.hpp"
#include "network_tls_socket.hpp"
#include "../../runtime/ofsn_context_internal.hpp"

#include <openssl/crypto.h>
#include <uv.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <condition_variable>
#include <cstring>
#include <functional>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <shared_mutex>
#include <string_view>
#include <utility>
#include <vector>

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
    case UV_EADDRNOTAVAIL: throw NetworkProviderError(OFSN_ERR_INVALID_ARG, operation);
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

class BusyGuard final {
public:
  explicit BusyGuard(std::atomic<bool>& active) : active_(active) {
    bool expected = false;
    if (!active_.compare_exchange_strong(expected, true)) {
      throw NetworkProviderError(OFSN_ERR_BUSY, "TCP 同方向操作正在执行");
    }
  }
  ~BusyGuard() noexcept { active_.store(false); }

private:
  std::atomic<bool>& active_;
};

void requireNotCancelled(const TCPOperationControl* control) {
  if (control != nullptr && control->cancelled()) {
    throw NetworkProviderError(OFSN_ERR_BUSY, "TCP operation 已取消");
  }
}

[[nodiscard]] std::uint64_t deadlinePollIntervalMs(NetworkOperationDeadline deadline) {
  const auto remaining = remainingNetworkOperationTimeoutMs(deadline);
  return remaining == 0U ? 1U : std::min<std::uint64_t>(remaining, 10U);
}

struct NativeTCPAddress final {
  sockaddr_storage storage{};
  int length = 0;
};

[[nodiscard]] NativeTCPAddress toNativeAddress(const TCPProviderEndpoint& endpoint) {
  if (endpoint.address.empty() || endpoint.port == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TCP endpoint 非法");
  }
  NativeTCPAddress result;
  if (endpoint.family == TCPProviderAddressFamily::IPv4) {
    sockaddr_in address{};
    if (uv_ip4_addr(endpoint.address.c_str(), endpoint.port, &address) != 0) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TCP IPv4 地址非法");
    }
    std::memcpy(&result.storage, &address, sizeof(address));
    result.length = static_cast<int>(sizeof(address));
    return result;
  }
  if (endpoint.family == TCPProviderAddressFamily::IPv6) {
    sockaddr_in6 address{};
    if (uv_ip6_addr(endpoint.address.c_str(), endpoint.port, &address) != 0) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TCP IPv6 地址非法");
    }
    address.sin6_scope_id = endpoint.scopeId.value_or(0U);
    std::memcpy(&result.storage, &address, sizeof(address));
    result.length = static_cast<int>(sizeof(address));
    return result;
  }
  throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TCP address family 非法");
}

[[nodiscard]] TCPProviderEndpoint fromNativeAddress(const sockaddr* address) {
  if (address == nullptr) throw NetworkProviderError(OFSN_ERR_INTERNAL, "libuv TCP endpoint 为空");
  std::array<char, INET6_ADDRSTRLEN> text{};
  if (address->sa_family == AF_INET) {
    const auto* ipv4 = reinterpret_cast<const sockaddr_in*>(address);
    if (uv_ip4_name(ipv4, text.data(), text.size()) != 0) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "TCP IPv4 endpoint 格式化失败");
    }
    return {TCPProviderAddressFamily::IPv4, text.data(), std::nullopt, ntohs(ipv4->sin_port)};
  }
  if (address->sa_family == AF_INET6) {
    const auto* ipv6 = reinterpret_cast<const sockaddr_in6*>(address);
    if (uv_ip6_name(ipv6, text.data(), text.size()) != 0) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "TCP IPv6 endpoint 格式化失败");
    }
    const auto scope = ipv6->sin6_scope_id == 0U
        ? std::nullopt : std::optional<std::uint32_t>(ipv6->sin6_scope_id);
    return {TCPProviderAddressFamily::IPv6, text.data(), scope, ntohs(ipv6->sin6_port)};
  }
  throw NetworkProviderError(OFSN_ERR_INTERNAL, "libuv TCP 返回未知地址族");
}

struct TCPReadOperation;

struct LibuvTCPState final {
  LibuvTCPState() : runtime(networkNativeRuntime().acquire()) {}

  NetworkNativeRuntime::Lease runtime;
  uv_loop_t* loop = nullptr;
  uv_tcp_t socket{};
  uv_pipe_t pipe{};
  bool local = false;
  uv_stream_t* stream() noexcept {
    return local ? reinterpret_cast<uv_stream_t*>(&pipe) : reinterpret_cast<uv_stream_t*>(&socket);
  }
  std::atomic<bool> disposed{false};
  std::atomic<bool> socketInitialized{false};
  std::atomic<bool> transportClosing{false};
  std::unique_ptr<NetworkTLSSocket> tlsSocket;
  TCPReadOperation* activeRead = nullptr;
  std::mutex closeMutex;
  std::condition_variable closeChanged;
  std::size_t pendingCloses = 0U;
};

void onStateHandleClosed(uv_handle_t* handle) noexcept {
  auto* state = static_cast<LibuvTCPState*>(handle->data);
  if (state == nullptr) return;
  std::lock_guard lock(state->closeMutex);
  if (state->pendingCloses != 0U) --state->pendingCloses;
  state->closeChanged.notify_all();
}

void closeSocketOnLoop(LibuvTCPState& state) noexcept {
  if (state.transportClosing.exchange(true)
      || !state.socketInitialized.exchange(false)
      || uv_is_closing(reinterpret_cast<uv_handle_t*>(state.stream()))) return;
  {
    std::lock_guard lock(state.closeMutex);
    ++state.pendingCloses;
  }
  uv_close(reinterpret_cast<uv_handle_t*>(state.stream()), onStateHandleClosed);
}

void closeStateNoexcept(LibuvTCPState& state) noexcept {
  try {
    state.runtime.invokeCleanup([&state](uv_loop_t&) { closeSocketOnLoop(state); });
    std::unique_lock lock(state.closeMutex);
    state.closeChanged.wait(lock, [&state] { return state.pendingCloses == 0U; });
  } catch (...) {
    // runtime 拒绝任务时，lease 的最后关闭路径仍负责回收 owner-loop handle。
  }
}

struct StateCloser final {
  void operator()(LibuvTCPState* state) const noexcept {
    if (state == nullptr) return;
    closeStateNoexcept(*state);
    delete state;
  }
};

using StatePtr = std::unique_ptr<LibuvTCPState, StateCloser>;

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

struct TCPConnectOperation final {
  uv_connect_t request{};
  uv_timer_t timer{};
  LibuvTCPState* state = nullptr;
  NetworkOperationDeadline deadline{};
  const TCPOperationControl* control = nullptr;
  std::mutex mutex;
  std::condition_variable changed;
  int status = UV_ECANCELED;
  bool completed = false;
  bool timedOut = false;
  bool cancelled = false;
};

void finishTCPConnect(TCPConnectOperation& operation, int status) noexcept {
  {
    std::lock_guard lock(operation.mutex);
    if (operation.completed) return;
    operation.status = status;
    operation.completed = true;
  }
  operation.changed.notify_all();
}

void onTCPConnect(uv_connect_t* request, int status) noexcept {
  finishTCPConnect(*static_cast<TCPConnectOperation*>(request->data), status);
}

void onTCPConnectDeadline(uv_timer_t* timer) noexcept {
  auto& operation = *static_cast<TCPConnectOperation*>(timer->data);
  if (operation.completed) return;
  if (operation.state->disposed.load() || (operation.control != nullptr && operation.control->cancelled())) {
    operation.cancelled = true;
    closeSocketOnLoop(*operation.state);
    return;
  }
  if (remainingNetworkOperationTimeoutMs(operation.deadline) == 0U) {
    operation.timedOut = true;
    closeSocketOnLoop(*operation.state);
  }
}

struct TCPReadOperation final {
  uv_timer_t timer{};
  LibuvTCPState* state = nullptr;
  NetworkOperationDeadline deadline{};
  const TCPOperationControl* control = nullptr;
  std::vector<std::byte> payload;
  std::mutex mutex;
  std::condition_variable changed;
  int status = UV_ECANCELED;
  bool completed = false;
  bool timedOut = false;
  bool cancelled = false;
};

void finishTCPRead(TCPReadOperation& operation, int status) noexcept {
  (void)uv_read_stop(operation.state->stream());
  {
    std::lock_guard lock(operation.mutex);
    if (operation.completed) return;
    operation.status = status;
    operation.completed = true;
  }
  operation.changed.notify_all();
}

void onTCPReadAllocate(uv_handle_t* handle, std::size_t suggested, uv_buf_t* buffer) noexcept {
  auto& state = *static_cast<LibuvTCPState*>(handle->data);
  if (state.activeRead == nullptr || state.activeRead->payload.empty()) {
    *buffer = uv_buf_init(nullptr, 0);
    return;
  }
  auto& payload = state.activeRead->payload;
  const auto length = static_cast<unsigned int>(std::min(suggested, payload.size()));
  *buffer = uv_buf_init(reinterpret_cast<char*>(payload.data()), length);
}

void onTCPRead(uv_stream_t* stream, ssize_t count, const uv_buf_t*) noexcept {
  auto& state = *static_cast<LibuvTCPState*>(stream->data);
  if (state.activeRead == nullptr) return;
  auto& operation = *state.activeRead;
  if (count > 0) {
    operation.payload.resize(static_cast<std::size_t>(count));
    finishTCPRead(operation, 0);
  } else if (count == UV_EOF) {
    operation.payload.clear();
    finishTCPRead(operation, 0);
  } else if (count < 0) {
    finishTCPRead(operation, static_cast<int>(count));
  }
}

void onTCPReadDeadline(uv_timer_t* timer) noexcept {
  auto& operation = *static_cast<TCPReadOperation*>(timer->data);
  if (operation.completed) return;
  if (operation.state->disposed.load() || (operation.control != nullptr && operation.control->cancelled())) {
    operation.cancelled = true;
    finishTCPRead(operation, UV_ECANCELED);
    return;
  }
  if (remainingNetworkOperationTimeoutMs(operation.deadline) == 0U) {
    operation.timedOut = true;
    finishTCPRead(operation, UV_ETIMEDOUT);
  }
}

struct TCPWriteOperation final {
  uv_write_t request{};
  uv_timer_t timer{};
  LibuvTCPState* state = nullptr;
  NetworkOperationDeadline deadline{};
  const TCPOperationControl* control = nullptr;
  std::mutex mutex;
  std::condition_variable changed;
  int status = UV_ECANCELED;
  bool completed = false;
  bool timedOut = false;
  bool cancelled = false;
};

void finishTCPWrite(TCPWriteOperation& operation, int status) noexcept {
  {
    std::lock_guard lock(operation.mutex);
    if (operation.completed) return;
    operation.status = status;
    operation.completed = true;
  }
  operation.changed.notify_all();
}

void onTCPWrite(uv_write_t* request, int status) noexcept {
  finishTCPWrite(*static_cast<TCPWriteOperation*>(request->data), status);
}

void onTCPWriteDeadline(uv_timer_t* timer) noexcept {
  auto& operation = *static_cast<TCPWriteOperation*>(timer->data);
  if (operation.completed) return;
  if (operation.state->disposed.load() || (operation.control != nullptr && operation.control->cancelled())) {
    operation.cancelled = true;
    closeSocketOnLoop(*operation.state);
    return;
  }
  if (remainingNetworkOperationTimeoutMs(operation.deadline) == 0U) {
    operation.timedOut = true;
    closeSocketOnLoop(*operation.state);
  }
}

template <typename Operation>
void waitForCompletion(Operation& operation) {
  std::unique_lock lock(operation.mutex);
  operation.changed.wait(lock, [&operation] { return operation.completed; });
}

void interruptState(LibuvTCPState& state) noexcept {
  state.disposed.store(true);
  try {
    state.runtime.invokeCleanup([&state](uv_loop_t&) {
      if (state.activeRead != nullptr) {
        state.activeRead->cancelled = true;
        finishTCPRead(*state.activeRead, UV_ECANCELED);
      }
      closeSocketOnLoop(state);
    });
  } catch (...) {
  }
}

void applySocketOptions(
    uv_tcp_t& socket,
    std::optional<bool> noDelay,
    std::optional<std::uint32_t> keepAliveMs) {
  if (noDelay.has_value()) {
    if (const auto status = uv_tcp_nodelay(&socket, *noDelay ? 1 : 0); status != 0) {
      throwLibuvError(status, "libuv TCP_NODELAY 配置失败");
    }
  }
  if (keepAliveMs.has_value()) {
    // libuv keepalive 初始延迟单位为秒，非零毫秒向上取整，0 表示禁用。
    const unsigned int seconds = *keepAliveMs != 0U ? 1U + (*keepAliveMs - 1U) / 1000U : 0U;
    if (const auto status = uv_tcp_keepalive(&socket, seconds != 0U ? 1 : 0, seconds); status != 0) {
      throwLibuvError(status, "libuv TCP keepalive 配置失败");
    }
  }
}

[[nodiscard]] StatePtr createConnectedState(
    const TCPProviderEndpoint& endpoint,
    const TCPProviderConnectOptions& options,
    const TCPOperationControl* control,
    std::string_view pipeName = {}) {
  requireNotCancelled(control);
  StatePtr state(new LibuvTCPState());
  TCPConnectOperation operation;
  operation.state = state.get();
  operation.deadline = makeNetworkOperationDeadline(options.timeoutMs);
  operation.control = control;
  state->local = !pipeName.empty();
  bool timerInitialized = false;
  try {
    state->runtime.invoke([&](uv_loop_t& loop) {
      state->loop = &loop;
      if (const auto status = state->local
              ? uv_pipe_init(&loop, &state->pipe, 0)
              : uv_tcp_init(&loop, &state->socket);
          status != 0) {
        throwLibuvError(status, "libuv TCP socket 初始化失败");
      }
      state->socketInitialized = true;
      state->stream()->data = state.get();
      if (!state->local) {
        applySocketOptions(state->socket, options.noDelay, options.keepAliveMs);
      }
      operation.request.data = &operation;
      operation.timer.data = &operation;
      if (const auto status = uv_timer_init(&loop, &operation.timer); status != 0) {
        throwLibuvError(status, "libuv TCP deadline timer 初始化失败");
      }
      timerInitialized = true;
      if (state->local) {
        validateUdsPath(pipeName);
        const int rc = uv_pipe_connect2(
            &operation.request, &state->pipe, pipeName.data(), pipeName.size(),
            UV_PIPE_NO_TRUNCATE, onTCPConnect);
        if (rc != 0) throwLibuvError(rc, "libuv 本地管道连接启动失败");
      } else {
        const auto target = toNativeAddress(endpoint);
        if (options.rejectPrivateIp
            && isPrivateOrReservedSockaddr(reinterpret_cast<const sockaddr*>(&target.storage))) {
          throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "TCP SSRF 防护拦截私网或保留 IP 连接");
        }
        const int rc = uv_tcp_connect(
            &operation.request, &state->socket,
            reinterpret_cast<const sockaddr*>(&target.storage), onTCPConnect);
        if (rc != 0) throwLibuvError(rc, "libuv TCP connect 启动失败");
      }
      const auto interval = deadlinePollIntervalMs(operation.deadline);
      (void)uv_timer_start(&operation.timer, onTCPConnectDeadline, interval, interval);
    });
  } catch (...) {
    if (timerInitialized) closeTimer(state->runtime, operation.timer);
    throw;
  }
  waitForCompletion(operation);
  closeTimer(state->runtime, operation.timer);
  if (operation.cancelled) throw NetworkProviderError(OFSN_ERR_BUSY, "TCP connect 已取消");
  if (operation.timedOut) throw NetworkProviderError(OFSN_ERR_TIMEOUT, "TCP connect 超时");
  if (operation.status != 0) throwLibuvError(operation.status, "libuv TCP connect 失败");
  return state;
}

#include "network_tcp_tls_setup.inc"

}  // namespace

struct NetworkTCPSocketProvider::Impl final {
  explicit Impl(std::uintptr_t stateAddress) : state(reinterpret_cast<LibuvTCPState*>(stateAddress)) {}

  StatePtr state;
  mutable std::shared_mutex ioMutex;
  std::atomic<bool> disposed{false};
  std::atomic<bool> readActive{false};
  std::atomic<bool> writeActive{false};
};

void TCPOperationControl::cancel() noexcept { cancelled_.store(true); }
bool TCPOperationControl::cancelled() const noexcept { return cancelled_.load(); }

NetworkTCPSocketProvider::NetworkTCPSocketProvider(
    std::unique_ptr<NetworkUnitProvider> provider, std::uintptr_t nativeSocket)
    : provider_(std::move(provider)), impl_(std::make_unique<Impl>(nativeSocket)) {
  if (!provider_ || !impl_->state) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "TCP Provider 不能为空");
}

NetworkTCPSocketProvider::~NetworkTCPSocketProvider() noexcept { dispose(); }

void NetworkTCPSocketProvider::assertActive() const {
  if (!impl_ || impl_->disposed.load() || !impl_->state || impl_->state->disposed.load()
      || impl_->state->transportClosing.load()) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "TCP socket 已释放");
  }
}

std::vector<std::byte> NetworkTCPSocketProvider::read(
    std::uint32_t maxBytes, std::uint32_t timeoutMs, const TCPOperationControl* control) {
  if (maxBytes == 0U || maxBytes > static_cast<std::uint32_t>((std::numeric_limits<int>::max)())) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TCP read maxBytes 非法");
  }
  requireNotCancelled(control);
  BusyGuard guard(impl_->readActive);
  std::unique_lock lock(impl_->ioMutex);
  assertActive();
  auto& state = *impl_->state;
  if (state.tlsSocket) {
    std::vector<std::byte> output(maxBytes);
    const auto n = state.tlsSocket->read(
        output, timeoutMs, &checkTCPControlOp, const_cast<TCPOperationControl*>(control));
    output.resize(n);
    return output;
  }
  std::vector<std::byte> output(maxBytes);
  const auto n = readRawTCP(state, output, timeoutMs, control, &impl_->disposed);
  output.resize(n);
  return output;
}

std::uint64_t NetworkTCPSocketProvider::write(
    std::span<const std::byte> data, std::uint32_t timeoutMs, const TCPOperationControl* control) {
  if (data.size() > static_cast<std::size_t>((std::numeric_limits<unsigned int>::max)())) {
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "TCP write payload 过大");
  }
  if (data.empty()) return 0U;
  requireNotCancelled(control);
  BusyGuard guard(impl_->writeActive);
  std::unique_lock lock(impl_->ioMutex);
  assertActive();
  auto& state = *impl_->state;
  if (state.tlsSocket) {
    state.tlsSocket->writeAll(
        data, timeoutMs, &checkTCPControlOp, const_cast<TCPOperationControl*>(control));
    return static_cast<std::uint64_t>(data.size());
  }
  writeRawTCP(state, data, timeoutMs, control, &impl_->disposed);
  return static_cast<std::uint64_t>(data.size());
}

TCPProviderSocketInfo NetworkTCPSocketProvider::info() const {
  std::shared_lock lock(impl_->ioMutex);
  assertActive();
  if (impl_->state->local) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "本地管道连接不暴露 IP 端点");
  }
  sockaddr_storage local{};
  sockaddr_storage peer{};
  int localLength = static_cast<int>(sizeof(local));
  int peerLength = static_cast<int>(sizeof(peer));
  impl_->state->runtime.invoke([&](uv_loop_t&) {
    const auto localStatus = uv_tcp_getsockname(&impl_->state->socket,
        reinterpret_cast<sockaddr*>(&local), &localLength);
    const auto peerStatus = uv_tcp_getpeername(&impl_->state->socket,
        reinterpret_cast<sockaddr*>(&peer), &peerLength);
    if (localStatus != 0) throwLibuvError(localStatus, "libuv TCP local endpoint 读取失败");
    if (peerStatus != 0) throwLibuvError(peerStatus, "libuv TCP peer endpoint 读取失败");
  });
  return {fromNativeAddress(reinterpret_cast<const sockaddr*>(&local)),
          fromNativeAddress(reinterpret_cast<const sockaddr*>(&peer)), provider_->identity()};
}

void NetworkTCPSocketProvider::configure(
    std::optional<bool> noDelay,
    std::optional<std::uint32_t> keepAliveMs) {
  if (!noDelay.has_value() && !keepAliveMs.has_value()) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TCP configure 至少需要设置 noDelay 或 keepAliveMs");
  }
  std::unique_lock lock(impl_->ioMutex);
  assertActive();
  if (impl_->state->local) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "本地管道连接不支持 TCP 选项配置");
  }
  impl_->state->runtime.invoke([&](uv_loop_t&) {
    applySocketOptions(impl_->state->socket, noDelay, keepAliveMs);
  });
}

NetworkProviderIdentity NetworkTCPSocketProvider::identity() const {
  std::shared_lock lock(impl_->ioMutex);
  assertActive();
  return provider_->identity();
}

void NetworkTCPSocketProvider::dispose() noexcept {
  if (!impl_ || impl_->disposed.exchange(true)) return;
  {
    std::unique_lock lock(impl_->ioMutex, std::try_to_lock);
    if (lock.owns_lock() && impl_->state && impl_->state->tlsSocket
        && !impl_->state->transportClosing.load()) {
      impl_->state->tlsSocket->closeNotify();
      impl_->state->tlsSocket.reset();
    }
  }
  if (impl_->state) interruptState(*impl_->state);
  std::unique_lock lock(impl_->ioMutex);
  if (impl_->state && impl_->state->tlsSocket) {
    impl_->state->tlsSocket.reset();
  }
  impl_->state.reset();
  if (provider_) provider_->dispose();
}

namespace {

using ProfileOwner = std::weak_ptr<const runtime::ContextCacheIdentity>;
std::mutex gLocalProfileMutex;
std::map<ProfileOwner, std::map<std::string, std::string, std::less<>>, std::owner_less<>> gLocalProfiles;

void validateProfileId(std::string_view id) {
  constexpr std::string_view kAllowed =
      "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-";
  if (id.empty() || id.size() > 128U || id.find_first_not_of(kAllowed) != std::string_view::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "本地连接必须使用受限逻辑 profileId");
  }
}

[[nodiscard]] std::unique_ptr<NetworkTCPSocketProvider> connectStream(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    const TCPProviderEndpoint& endpoint,
    const TCPProviderConnectOptions& options,
    const TCPOperationControl* control,
    std::string_view pipeName) {
  requireNotCancelled(control);
  if (requested != NetworkProviderMode::Auto && requested != NetworkProviderMode::Native) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Native TCP 不支持请求的 Provider mode");
  }
  const NetworkProviderAuthorization authorization{
      {"network.tcp.connect"}, {NetworkProviderMode::Native}, NetworkPlacement::Local};
  const NetworkProviderResolver resolver({{NetworkProviderMode::Native, true}});
  const auto decision = resolver.resolve(
      NetworkUnitId::TCP, NetworkPlatform::Native, requested, authorization);
  const NetworkProviderFactory factory;
  auto provider = factory.create(NetworkUnitId::TCP, context, decision);
  const std::string effectivePipe = !pipeName.empty()
      ? std::string(pipeName) : options.udsPath.value_or(std::string{});
  const auto deadline = makeNetworkOperationDeadline(options.timeoutMs);
  auto state = createConnectedState(endpoint, options, control, effectivePipe);
  if (options.enableTls) {
    attachTlsToState(context, *state, endpoint, options, control, deadline);
  }
  auto socket = std::make_unique<NetworkTCPSocketProvider>(
      std::move(provider), reinterpret_cast<std::uintptr_t>(state.get()));
  state.release();
  return socket;
}

}  // namespace

void registerLocalTCPProfile(
    const ofsl::runtime::ContextLease& context,
    std::string_view id,
    std::string_view endpoint) {
  validateProfileId(id);
  const auto owner = context.cacheIdentity();
  if (!owner || !owner->alive.load()) {
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "上下文已失效");
  }
  if (endpoint.empty() || endpoint.find('\0') != std::string_view::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "无效本地端点");
  }
#ifdef _WIN32
  constexpr std::string_view kPipePrefix = R"(\\.\pipe\)";
  if (!endpoint.starts_with(kPipePrefix) || endpoint.size() <= kPipePrefix.size()
      || endpoint.find("..") != std::string_view::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Windows 本地连接仅允许本机命名管道");
  }
#else
  if (!endpoint.starts_with('/') || endpoint.size() <= 1U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "POSIX 本地连接仅允许绝对 Unix 域套接字路径");
  }
#endif
  std::lock_guard lock(gLocalProfileMutex);
  std::erase_if(gLocalProfiles, [](const auto& entry) {
    const auto identity = entry.first.lock();
    return !identity || !identity->alive.load();
  });
  if (!gLocalProfiles[owner].try_emplace(std::string(id), std::string(endpoint)).second) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "本地连接 profileId 重复注册");
  }
}

std::unique_ptr<NetworkTCPSocketProvider> connectLocalTCP(
    const ofsl::runtime::ContextLease& context,
    std::string_view id,
    std::uint32_t timeoutMs) {
  validateProfileId(id);
  const auto owner = context.cacheIdentity();
  std::string endpoint;
  {
    std::lock_guard lock(gLocalProfileMutex);
    const auto found = gLocalProfiles.find(owner);
    if (!owner || !owner->alive.load() || found == gLocalProfiles.end()) {
      throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "未授权或未注册的本地连接 profile");
    }
    const auto profileIt = found->second.find(id);
    if (profileIt == found->second.end()) {
      throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "未授权或未注册的本地连接 profile");
    }
    endpoint = profileIt->second;
  }
  if (timeoutMs == 0U) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "TCP connectLocalProfile timeoutMs=0 不等待");
  }
  TCPProviderConnectOptions options;
  options.timeoutMs = timeoutMs;
  return connectStream(context, NetworkProviderMode::Native, {}, options, nullptr, endpoint);
}

std::unique_ptr<NetworkTCPSocketProvider> connectNativeTCP(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    const TCPProviderEndpoint& endpoint,
    const TCPProviderConnectOptions& options,
    const TCPOperationControl* control) {
  return connectStream(context, requested, endpoint, options, control, {});
}

}  // namespace ofsl::network::pal
