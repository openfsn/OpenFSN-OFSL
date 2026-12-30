// @aiep ofsl-network-v2-5-server-gateway-plan#feature/network-server-local
#include "network_server_provider.hpp"
#include "network_native_runtime.hpp"
#include "network_operation_deadline.hpp"

#include <uv.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <condition_variable>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <utility>

namespace ofsl::network::pal {
namespace {

[[noreturn]] void throwStandardWebUnsupported() {
  throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Standard Web 不支持 local Server");
}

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
    case UV_EADDRINUSE:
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
  return remaining == 0U ? 1U : std::min<std::uint64_t>(remaining, 10U);
}

struct NativeEndpoint final {
  sockaddr_storage storage{};
  int length = 0;
};

[[nodiscard]] NativeEndpoint nativeEndpoint(const ServerProviderEndpoint& endpoint) {
  if (endpoint.address.empty()) throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server endpoint 非法");
  NativeEndpoint result;
  if (endpoint.family == ServerProviderAddressFamily::IPv4) {
    sockaddr_in address{};
    if (uv_ip4_addr(endpoint.address.c_str(), endpoint.port, &address) != 0) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server IPv4 endpoint 非法");
    }
    std::memcpy(&result.storage, &address, sizeof(address));
    result.length = static_cast<int>(sizeof(address));
    return result;
  }
  if (endpoint.family == ServerProviderAddressFamily::IPv6) {
    sockaddr_in6 address{};
    if (uv_ip6_addr(endpoint.address.c_str(), endpoint.port, &address) != 0) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server IPv6 endpoint 非法");
    }
    address.sin6_scope_id = endpoint.scopeId.value_or(0U);
    std::memcpy(&result.storage, &address, sizeof(address));
    result.length = static_cast<int>(sizeof(address));
    return result;
  }
  throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server address family 非法");
}

[[nodiscard]] ServerProviderEndpoint providerEndpoint(const sockaddr* address) {
  if (address == nullptr) throw NetworkProviderError(OFSN_ERR_INTERNAL, "Server endpoint 为空");
  std::array<char, INET6_ADDRSTRLEN> text{};
  if (address->sa_family == AF_INET) {
    const auto* value = reinterpret_cast<const sockaddr_in*>(address);
    if (uv_ip4_name(value, text.data(), text.size()) != 0) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "Server IPv4 endpoint 格式化失败");
    }
    return {ServerProviderAddressFamily::IPv4, text.data(), std::nullopt, ntohs(value->sin_port)};
  }
  if (address->sa_family == AF_INET6) {
    const auto* value = reinterpret_cast<const sockaddr_in6*>(address);
    if (uv_ip6_name(value, text.data(), text.size()) != 0) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "Server IPv6 endpoint 格式化失败");
    }
    const auto scope = value->sin6_scope_id == 0U
        ? std::nullopt : std::optional<std::uint32_t>(value->sin6_scope_id);
    return {ServerProviderAddressFamily::IPv6, text.data(), scope, ntohs(value->sin6_port)};
  }
  throw NetworkProviderError(OFSN_ERR_INTERNAL, "Server endpoint address family 非法");
}

struct ServerReadOperation;
struct ServerAcceptOperation;

struct LibuvServerState final {
  LibuvServerState() : runtime(networkNativeRuntime().acquire()) {}

  NetworkNativeRuntime::Lease runtime;
  uv_loop_t* loop = nullptr;
  uv_tcp_t socket{};
  std::atomic<bool> disposed{false};
  std::atomic<bool> initialized{false};
  std::atomic<bool> closing{false};
  ServerReadOperation* activeRead = nullptr;
  ServerAcceptOperation* activeAccept = nullptr;
  std::mutex closeMutex;
  std::condition_variable closeChanged;
  std::size_t pendingCloses = 0U;
};

void onStateClosed(uv_handle_t* handle) noexcept {
  auto* state = static_cast<LibuvServerState*>(handle->data);
  if (state == nullptr) return;
  std::lock_guard lock(state->closeMutex);
  if (state->pendingCloses != 0U) --state->pendingCloses;
  state->closeChanged.notify_all();
}

void closeStateOnLoop(LibuvServerState& state) noexcept {
  if (state.closing.exchange(true) || !state.initialized.exchange(false)
      || uv_is_closing(reinterpret_cast<uv_handle_t*>(&state.socket))) return;
  {
    std::lock_guard lock(state.closeMutex);
    ++state.pendingCloses;
  }
  uv_close(reinterpret_cast<uv_handle_t*>(&state.socket), onStateClosed);
}

void closeStateNoexcept(LibuvServerState& state) noexcept {
  try {
    state.runtime.invokeCleanup([&state](uv_loop_t&) { closeStateOnLoop(state); });
    std::unique_lock lock(state.closeMutex);
    state.closeChanged.wait(lock, [&state] { return state.pendingCloses == 0U; });
  } catch (...) {
  }
}

struct StateCloser final {
  void operator()(LibuvServerState* state) const noexcept {
    if (state == nullptr) return;
    closeStateNoexcept(*state);
    delete state;
  }
};

using StatePtr = std::unique_ptr<LibuvServerState, StateCloser>;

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

struct ServerReadOperation final {
  uv_timer_t timer{};
  LibuvServerState* state = nullptr;
  NetworkOperationDeadline deadline{};
  const ServerOperationControl* control = nullptr;
  std::vector<std::byte> payload;
  std::mutex mutex;
  std::condition_variable changed;
  int status = UV_ECANCELED;
  bool completed = false;
  bool timedOut = false;
  bool cancelled = false;
};

template <typename Operation>
void complete(Operation& operation, int status) noexcept {
  {
    std::lock_guard lock(operation.mutex);
    if (operation.completed) return;
    operation.status = status;
    operation.completed = true;
  }
  operation.changed.notify_all();
}

void finishServerRead(ServerReadOperation& operation, int status) noexcept {
  (void)uv_read_stop(reinterpret_cast<uv_stream_t*>(&operation.state->socket));
  complete(operation, status);
}

void onServerReadAllocate(uv_handle_t* handle, std::size_t suggested, uv_buf_t* buffer) noexcept {
  auto& state = *static_cast<LibuvServerState*>(handle->data);
  if (state.activeRead == nullptr || state.activeRead->payload.empty()) {
    *buffer = uv_buf_init(nullptr, 0);
    return;
  }
  auto& payload = state.activeRead->payload;
  const auto length = static_cast<unsigned int>(std::min(suggested, payload.size()));
  *buffer = uv_buf_init(reinterpret_cast<char*>(payload.data()), length);
}

void onServerRead(uv_stream_t* stream, ssize_t count, const uv_buf_t*) noexcept {
  auto& state = *static_cast<LibuvServerState*>(stream->data);
  if (state.activeRead == nullptr) return;
  auto& operation = *state.activeRead;
  if (count > 0) {
    operation.payload.resize(static_cast<std::size_t>(count));
    finishServerRead(operation, 0);
  } else if (count == UV_EOF) {
    operation.payload.clear();
    finishServerRead(operation, 0);
  } else if (count < 0) {
    finishServerRead(operation, static_cast<int>(count));
  }
}

void onServerReadDeadline(uv_timer_t* timer) noexcept {
  auto& operation = *static_cast<ServerReadOperation*>(timer->data);
  if (operation.completed) return;
  if (operation.state->disposed.load() || (operation.control != nullptr && operation.control->cancelled())) {
    operation.cancelled = true;
    finishServerRead(operation, UV_ECANCELED);
  } else if (remainingNetworkOperationTimeoutMs(operation.deadline) == 0U) {
    operation.timedOut = true;
    finishServerRead(operation, UV_ETIMEDOUT);
  }
}

struct ServerWriteOperation final {
  uv_write_t request{};
  uv_timer_t timer{};
  LibuvServerState* state = nullptr;
  NetworkOperationDeadline deadline{};
  const ServerOperationControl* control = nullptr;
  std::mutex mutex;
  std::condition_variable changed;
  int status = UV_ECANCELED;
  bool completed = false;
  bool timedOut = false;
  bool cancelled = false;
};

void onServerWrite(uv_write_t* request, int status) noexcept {
  complete(*static_cast<ServerWriteOperation*>(request->data), status);
}

void onServerWriteDeadline(uv_timer_t* timer) noexcept {
  auto& operation = *static_cast<ServerWriteOperation*>(timer->data);
  if (operation.completed) return;
  if (operation.state->disposed.load() || (operation.control != nullptr && operation.control->cancelled())) {
    operation.cancelled = true;
    closeStateOnLoop(*operation.state);
  } else if (remainingNetworkOperationTimeoutMs(operation.deadline) == 0U) {
    operation.timedOut = true;
    closeStateOnLoop(*operation.state);
  }
}

struct ServerAcceptOperation final {
  uv_timer_t timer{};
  LibuvServerState* listener = nullptr;
  StatePtr accepted{nullptr};
  NetworkOperationDeadline deadline{};
  const ServerOperationControl* control = nullptr;
  ServerProviderEndpoint local;
  ServerProviderEndpoint peer;
  std::mutex mutex;
  std::condition_variable changed;
  int status = UV_ECANCELED;
  bool completed = false;
  bool timedOut = false;
  bool cancelled = false;
};

void onServerConnection(uv_stream_t* listener, int status) noexcept {
  auto& state = *static_cast<LibuvServerState*>(listener->data);
  auto* operation = state.activeAccept;
  if (operation == nullptr || operation->completed) return;
  if (status != 0) {
    complete(*operation, status);
    return;
  }
  if (operation->accepted == nullptr) {
    complete(*operation, UV_ECANCELED);
    return;
  }
  if (const auto accepted = uv_accept(listener, reinterpret_cast<uv_stream_t*>(&operation->accepted->socket)); accepted != 0) {
    complete(*operation, accepted);
    return;
  }
  sockaddr_storage local{};
  sockaddr_storage peer{};
  int localLength = static_cast<int>(sizeof(local));
  int peerLength = static_cast<int>(sizeof(peer));
  const auto localStatus = uv_tcp_getsockname(&operation->accepted->socket,
      reinterpret_cast<sockaddr*>(&local), &localLength);
  const auto peerStatus = uv_tcp_getpeername(&operation->accepted->socket,
      reinterpret_cast<sockaddr*>(&peer), &peerLength);
  if (localStatus != 0 || peerStatus != 0) {
    complete(*operation, localStatus != 0 ? localStatus : peerStatus);
    return;
  }
  try {
    operation->local = providerEndpoint(reinterpret_cast<const sockaddr*>(&local));
    operation->peer = providerEndpoint(reinterpret_cast<const sockaddr*>(&peer));
    complete(*operation, 0);
  } catch (...) {
    complete(*operation, UV_EINVAL);
  }
}

void onServerAcceptDeadline(uv_timer_t* timer) noexcept {
  auto& operation = *static_cast<ServerAcceptOperation*>(timer->data);
  if (operation.completed) return;
  if (operation.listener->disposed.load() || (operation.control != nullptr && operation.control->cancelled())) {
    operation.cancelled = true;
    complete(operation, UV_ECANCELED);
  } else if (remainingNetworkOperationTimeoutMs(operation.deadline) == 0U) {
    operation.timedOut = true;
    complete(operation, UV_ETIMEDOUT);
  }
}

template <typename Operation>
void waitForCompletion(Operation& operation) {
  std::unique_lock lock(operation.mutex);
  operation.changed.wait(lock, [&operation] { return operation.completed; });
}

void interruptSession(LibuvServerState& state) noexcept {
  state.disposed.store(true);
  try {
    state.runtime.invokeCleanup([&state](uv_loop_t&) {
      if (state.activeRead != nullptr) {
        state.activeRead->cancelled = true;
        finishServerRead(*state.activeRead, UV_ECANCELED);
      }
      closeStateOnLoop(state);
    });
  } catch (...) {
  }
}

void interruptListener(LibuvServerState& state) noexcept {
  state.disposed.store(true);
  try {
    state.runtime.invokeCleanup([&state](uv_loop_t&) {
      if (state.activeAccept != nullptr) {
        state.activeAccept->cancelled = true;
        complete(*state.activeAccept, UV_ECANCELED);
      }
      closeStateOnLoop(state);
    });
  } catch (...) {
  }
}

}  // namespace

struct NetworkServerProviderSession::Impl final {
  explicit Impl(std::uintptr_t stateAddress) : state(reinterpret_cast<LibuvServerState*>(stateAddress)) {}
  StatePtr state;
  std::mutex readMutex;
  std::mutex writeMutex;
  std::atomic<bool> disposed_{false};
};

struct NetworkServerProviderListener::Impl final {
  explicit Impl(std::uintptr_t stateAddress) : state(reinterpret_cast<LibuvServerState*>(stateAddress)) {}
  StatePtr state;
  std::mutex acceptMutex;
  std::atomic<bool> disposed_{false};
};

void ServerOperationControl::cancel() noexcept { cancelled_.store(true); }
bool ServerOperationControl::cancelled() const noexcept { return cancelled_.load(); }

NetworkServerProviderSession::NetworkServerProviderSession(
    std::uintptr_t nativeSocket, ServerProviderEndpoint local, ServerProviderEndpoint peer,
    NetworkProviderIdentity identity)
    : impl_(std::make_unique<Impl>(nativeSocket)), local_(std::move(local)), peer_(std::move(peer)),
      identity_(std::move(identity)) {}

NetworkServerProviderSession::~NetworkServerProviderSession() noexcept { dispose(); }

void NetworkServerProviderSession::assertActive() const {
  if (!impl_ || impl_->disposed_.load() || !impl_->state || impl_->state->disposed.load()
      || impl_->state->closing.load()) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
  }
}

std::vector<std::byte> NetworkServerProviderSession::readSome(
    std::uint32_t maxBytes, std::uint32_t timeoutMs, const ServerOperationControl* control) {
#if defined(__EMSCRIPTEN__)
  (void)maxBytes; (void)timeoutMs; (void)control; throwStandardWebUnsupported();
#endif
  if (maxBytes == 0U || maxBytes > static_cast<std::uint32_t>((std::numeric_limits<int>::max)())) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server read maxBytes 非法");
  }
  if (control != nullptr && control->cancelled()) throw NetworkProviderError(OFSN_ERR_BUSY, "Server operation 已取消");
  std::lock_guard lock(impl_->readMutex);
  assertActive();
  auto& state = *impl_->state;
  ServerReadOperation operation;
  operation.state = &state;
  operation.deadline = makeNetworkOperationDeadline(timeoutMs);
  operation.control = control;
  operation.payload.resize(maxBytes);
  bool timerInitialized = false;
  try {
    state.runtime.invoke([&state, &operation, &timerInitialized](uv_loop_t& loop) {
      state.activeRead = &operation;
      operation.timer.data = &operation;
      if (const auto status = uv_read_start(reinterpret_cast<uv_stream_t*>(&state.socket),
                                             onServerReadAllocate, onServerRead); status != 0) {
        state.activeRead = nullptr;
        throwLibuvError(status, "libuv Server read 启动失败");
      }
      if (const auto status = uv_timer_init(&loop, &operation.timer); status != 0) {
        (void)uv_read_stop(reinterpret_cast<uv_stream_t*>(&state.socket));
        state.activeRead = nullptr;
        throwLibuvError(status, "libuv Server read timer 初始化失败");
      }
      timerInitialized = true;
      const auto interval = deadlinePollIntervalMs(operation.deadline);
      (void)uv_timer_start(&operation.timer, onServerReadDeadline, interval, interval);
    });
  } catch (...) {
    if (timerInitialized) closeTimer(state.runtime, operation.timer);
    throw;
  }
  waitForCompletion(operation);
  state.runtime.invokeCleanup([&state](uv_loop_t&) { state.activeRead = nullptr; });
  closeTimer(state.runtime, operation.timer);
  if (impl_->disposed_.load() || state.disposed.load()) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
  }
  if (operation.cancelled) throw NetworkProviderError(OFSN_ERR_BUSY, "Server operation 已取消");
  if (operation.timedOut) throw NetworkProviderError(OFSN_ERR_TIMEOUT, "Server operation 超时");
  if (operation.status != 0) throwLibuvError(operation.status, "libuv Server read 失败");
  return std::move(operation.payload);
}

void NetworkServerProviderSession::writeAll(
    std::span<const std::byte> data, std::uint32_t timeoutMs, const ServerOperationControl* control) {
#if defined(__EMSCRIPTEN__)
  (void)data; (void)timeoutMs; (void)control; throwStandardWebUnsupported();
#endif
  if (data.size() > static_cast<std::size_t>((std::numeric_limits<unsigned int>::max)())) {
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "Server write payload 过大");
  }
  if (data.empty()) return;
  if (control != nullptr && control->cancelled()) throw NetworkProviderError(OFSN_ERR_BUSY, "Server operation 已取消");
  std::lock_guard lock(impl_->writeMutex);
  assertActive();
  auto& state = *impl_->state;
  ServerWriteOperation operation;
  operation.state = &state;
  operation.deadline = makeNetworkOperationDeadline(timeoutMs);
  operation.control = control;
  bool timerInitialized = false;
  try {
    state.runtime.invoke([&state, &operation, data, &timerInitialized](uv_loop_t& loop) {
      operation.request.data = &operation;
      operation.timer.data = &operation;
      if (const auto status = uv_timer_init(&loop, &operation.timer); status != 0) {
        throwLibuvError(status, "libuv Server write timer 初始化失败");
      }
      timerInitialized = true;
      auto buffer = uv_buf_init(const_cast<char*>(reinterpret_cast<const char*>(data.data())),
                                static_cast<unsigned int>(data.size()));
      if (const auto status = uv_write(&operation.request, reinterpret_cast<uv_stream_t*>(&state.socket),
                                       &buffer, 1, onServerWrite); status != 0) {
        throwLibuvError(status, "libuv Server write 启动失败");
      }
      const auto interval = deadlinePollIntervalMs(operation.deadline);
      (void)uv_timer_start(&operation.timer, onServerWriteDeadline, interval, interval);
    });
  } catch (...) {
    if (timerInitialized) closeTimer(state.runtime, operation.timer);
    throw;
  }
  waitForCompletion(operation);
  closeTimer(state.runtime, operation.timer);
  if (impl_->disposed_.load() || state.disposed.load()) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
  }
  if (operation.cancelled) throw NetworkProviderError(OFSN_ERR_BUSY, "Server operation 已取消");
  if (operation.timedOut) throw NetworkProviderError(OFSN_ERR_TIMEOUT, "Server operation 超时");
  if (operation.status != 0) throwLibuvError(operation.status, "libuv Server write 失败");
}

ServerProviderSessionInfo NetworkServerProviderSession::info() const {
  assertActive();
  return {local_, peer_, identity_};
}

void NetworkServerProviderSession::interruptPending() noexcept {
  if (impl_ && impl_->state) interruptSession(*impl_->state);
}

void NetworkServerProviderSession::shutdownTransport() noexcept { interruptPending(); }

ServerProviderProtocol NetworkServerProviderSession::negotiatedProtocol() const noexcept {
  return ServerProviderProtocol::TCP;
}

void NetworkServerProviderSession::dispose() noexcept {
  if (!impl_ || impl_->disposed_.exchange(true)) return;
  interruptPending();
  std::scoped_lock lock(impl_->readMutex, impl_->writeMutex);
  impl_->state.reset();
}

NetworkServerProviderListener::NetworkServerProviderListener(
    std::unique_ptr<NetworkUnitProvider> provider, std::uintptr_t nativeSocket, ServerProviderEndpoint endpoint)
    : provider_(std::move(provider)), impl_(std::make_unique<Impl>(nativeSocket)), endpoint_(std::move(endpoint)) {
  if (!provider_ || !impl_->state) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server Provider 不能为空");
}

NetworkServerProviderListener::~NetworkServerProviderListener() noexcept { dispose(); }

void NetworkServerProviderListener::assertActive() const {
  if (!impl_ || impl_->disposed_.load() || !impl_->state || impl_->state->disposed.load()
      || impl_->state->closing.load()) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
  }
}

std::unique_ptr<NetworkServerProviderSession> NetworkServerProviderListener::accept(
    std::uint32_t timeoutMs, const ServerOperationControl* control) {
#if defined(__EMSCRIPTEN__)
  (void)timeoutMs; (void)control; throwStandardWebUnsupported();
#endif
  if (control != nullptr && control->cancelled()) throw NetworkProviderError(OFSN_ERR_BUSY, "Server operation 已取消");
  std::lock_guard lock(impl_->acceptMutex);
  assertActive();
  auto& listener = *impl_->state;
  ServerAcceptOperation operation;
  operation.listener = &listener;
  operation.deadline = makeNetworkOperationDeadline(timeoutMs);
  operation.control = control;
  operation.accepted.reset(new LibuvServerState());
  bool timerInitialized = false;
  try {
    listener.runtime.invoke([&listener, &operation, &timerInitialized](uv_loop_t& loop) {
      operation.accepted->loop = &loop;
      if (const auto status = uv_tcp_init(&loop, &operation.accepted->socket); status != 0) {
        throwLibuvError(status, "libuv Server session 初始化失败");
      }
      operation.accepted->initialized = true;
      operation.accepted->socket.data = operation.accepted.get();
      operation.timer.data = &operation;
      listener.activeAccept = &operation;
      if (const auto status = uv_timer_init(&loop, &operation.timer); status != 0) {
        listener.activeAccept = nullptr;
        throwLibuvError(status, "libuv Server accept timer 初始化失败");
      }
      timerInitialized = true;
      const auto interval = deadlinePollIntervalMs(operation.deadline);
      (void)uv_timer_start(&operation.timer, onServerAcceptDeadline, interval, interval);
    });
  } catch (...) {
    if (timerInitialized) closeTimer(listener.runtime, operation.timer);
    throw;
  }
  waitForCompletion(operation);
  listener.runtime.invokeCleanup([&listener](uv_loop_t&) { listener.activeAccept = nullptr; });
  closeTimer(listener.runtime, operation.timer);
  if (impl_->disposed_.load() || listener.disposed.load()) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
  }
  if (operation.cancelled) throw NetworkProviderError(OFSN_ERR_BUSY, "Server operation 已取消");
  if (operation.timedOut) throw NetworkProviderError(OFSN_ERR_TIMEOUT, "Server operation 超时");
  if (operation.status != 0) throwLibuvError(operation.status, "libuv Server accept 失败");
  return std::make_unique<NetworkServerProviderSession>(
      reinterpret_cast<std::uintptr_t>(operation.accepted.release()),
      std::move(operation.local), std::move(operation.peer), provider_->identity());
}

ServerProviderEndpoint NetworkServerProviderListener::endpoint() const {
  assertActive();
  return endpoint_;
}

NetworkProviderIdentity NetworkServerProviderListener::identity() const {
  std::lock_guard lock(impl_->acceptMutex);
  assertActive();
  return provider_->identity();
}

void NetworkServerProviderListener::drain(std::uint32_t timeoutMs) {
  (void)timeoutMs;
  dispose();
}

void NetworkServerProviderListener::dispose() noexcept {
  if (!impl_ || impl_->disposed_.exchange(true)) return;
  if (impl_->state) interruptListener(*impl_->state);
  std::lock_guard lock(impl_->acceptMutex);
  impl_->state.reset();
  if (provider_) provider_->dispose();
}

std::unique_ptr<NetworkServerProviderListener> listenNativeServer(
    const ofsl::runtime::ContextLease& context, NetworkProviderMode requested, const ServerProviderEndpoint& endpoint,
    std::uint32_t backlog, ServerProviderProtocol protocol, std::uint64_t maximumFrameBytes,
    std::uint32_t idleTimeoutMs, ServerProviderTLSOptions tls,
    std::optional<std::string> udsPath, ServerProviderLimits limits) {
#if defined(__EMSCRIPTEN__)
  (void)context; (void)requested; (void)endpoint; (void)backlog;
  (void)protocol; (void)maximumFrameBytes; (void)idleTimeoutMs; (void)tls;
  (void)udsPath; (void)limits;
  throwStandardWebUnsupported();
#endif
  (void)protocol;
  (void)maximumFrameBytes;
  (void)idleTimeoutMs;
  (void)udsPath;
  (void)limits;
  if (tls.terminate) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "legacy Server Provider 不支持 TLS");
  }
  if (requested != NetworkProviderMode::Auto && requested != NetworkProviderMode::Native) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Native Server 不支持请求的 Provider mode");
  }
  if (backlog == 0U || backlog > static_cast<std::uint32_t>((std::numeric_limits<int>::max)())) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server backlog 非法");
  }
  const NetworkProviderAuthorization authorization{
      {"network.server.listen"}, {NetworkProviderMode::Native}, NetworkPlacement::Local};
  const NetworkProviderResolver resolver({{NetworkProviderMode::Native, true}});
  const auto decision = resolver.resolve(NetworkUnitId::Server, NetworkPlatform::Native, requested, authorization);
  const NetworkProviderFactory factory;
  auto provider = factory.create(NetworkUnitId::Server, context, decision);
  StatePtr state(new LibuvServerState());
  auto boundEndpoint = endpoint;
  const auto target = nativeEndpoint(endpoint);
  state->runtime.invoke([&state, &boundEndpoint, &target, backlog](uv_loop_t& loop) {
    state->loop = &loop;
    if (const auto status = uv_tcp_init(&loop, &state->socket); status != 0) {
      throwLibuvError(status, "libuv Server listener 初始化失败");
    }
    state->initialized = true;
    state->socket.data = state.get();
    if (const auto status = uv_tcp_bind(&state->socket, reinterpret_cast<const sockaddr*>(&target.storage), 0U); status != 0) {
      throwLibuvError(status, "libuv Server bind 失败");
    }
    if (const auto status = uv_listen(reinterpret_cast<uv_stream_t*>(&state->socket), static_cast<int>(backlog), onServerConnection); status != 0) {
      throwLibuvError(status, "libuv Server listen 失败");
    }
    sockaddr_storage actual{};
    int actualLength = static_cast<int>(sizeof(actual));
    if (const auto status = uv_tcp_getsockname(&state->socket, reinterpret_cast<sockaddr*>(&actual), &actualLength); status != 0) {
      throwLibuvError(status, "libuv Server listener endpoint 失败");
    }
    boundEndpoint = providerEndpoint(reinterpret_cast<const sockaddr*>(&actual));
  });
  return std::make_unique<NetworkServerProviderListener>(
      std::move(provider), reinterpret_cast<std::uintptr_t>(state.release()), std::move(boundEndpoint));
}

}  // namespace ofsl::network::pal
