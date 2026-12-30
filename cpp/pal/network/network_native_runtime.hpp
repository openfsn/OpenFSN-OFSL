#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_NATIVE_RUNTIME_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_NATIVE_RUNTIME_HPP_

// Native Network Provider 只允许通过这一 owner 在专属线程访问共享 libuv loop；
// 同时导出稳定 ABI 主版本与确定性构建 ID，供各 Network 单元在加载期校验运行库一致性。

#include "network_provider.hpp"

#include <cstdint>
#include <string_view>

#ifndef OFSL_NETWORK_RUNTIME_API
#if defined(_WIN32)
#if defined(OFSL_NETWORK_NATIVE_RUNTIME_EXPORTS)
#define OFSL_NETWORK_RUNTIME_API __declspec(dllexport)
#elif defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION) && !defined(__EMSCRIPTEN__)
#define OFSL_NETWORK_RUNTIME_API __declspec(dllimport)
#else
#define OFSL_NETWORK_RUNTIME_API
#endif
#elif defined(__GNUC__) || defined(__clang__)
#define OFSL_NETWORK_RUNTIME_API __attribute__((visibility("default")))
#else
#define OFSL_NETWORK_RUNTIME_API
#endif
#endif

#ifndef OFSL_NETWORK_RUNTIME_BUILD_ID
#define OFSL_NETWORK_RUNTIME_BUILD_ID "ofsl-network-runtime-unconfigured"
#endif

extern "C" {
// 返回共享 Native Network runtime 的 ABI 主版本（仅协议大版本，不含产品小版本号）。
OFSL_NETWORK_RUNTIME_API std::uint32_t ofsn_network_runtime_abi_major() noexcept;
// 返回共享 Native Network runtime 的编译期确定性构建 ID。
OFSL_NETWORK_RUNTIME_API const char* ofsn_network_runtime_build_id() noexcept;
}

namespace ofsl::network::pal {

inline constexpr std::uint32_t kNetworkRuntimeAbiMajor = 1u;

// 在首次进入共享 Native Network runtime 前核对 ABI 主版本与构建 ID，不匹配则立即返回错误码。
[[nodiscard]] inline ofsn_status_t verifyNetworkRuntimeIdentity() noexcept {
#if defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION) && !defined(__EMSCRIPTEN__)
  if (ofsn_network_runtime_abi_major() != kNetworkRuntimeAbiMajor) {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  const char* const actualBuildId = ofsn_network_runtime_build_id();
  if (actualBuildId == nullptr
      || std::string_view(actualBuildId) != std::string_view(OFSL_NETWORK_RUNTIME_BUILD_ID)) {
    return OFSN_ERR_NOT_SUPPORTED;
  }
#endif
  return OFSN_OK;
}

// 供各 Network Core 入口在进入 PAL 前调用，校验失败即抛出携带 OFSN_ERR_NOT_SUPPORTED 的 NetworkProviderError。
inline void requireNetworkRuntimeIdentity() {
  const ofsn_status_t status = verifyNetworkRuntimeIdentity();
  if (status != OFSN_OK) {
    throw NetworkProviderError(
        status,
        "Native Network runtime ABI 主版本或 build ID 不匹配，拒绝静默继续执行");
  }
}

}  // namespace ofsl::network::pal

#if defined(OFSL_NETWORK_NATIVE_RUNTIME_EXPORTS) || (defined(__has_include) && __has_include(<uv.h>))

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#endif

#include "network_native_runtime_test_access.hpp"

#include <uv.h>

#include <atomic>
#include <condition_variable>
#include <cstddef>
#include <exception>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <type_traits>
#include <utility>

namespace ofsl::network::pal {

class NetworkNativeRuntime final {
public:
  class Lease final {
  public:
    Lease() = default;
    Lease(const Lease&) = delete;
    Lease& operator=(const Lease&) = delete;
    Lease(Lease&& other) noexcept;
    Lease& operator=(Lease&& other) noexcept;
    ~Lease() noexcept;

    [[nodiscard]] explicit operator bool() const noexcept { return owner_ != nullptr; }
    [[nodiscard]] bool isLoopThread() const noexcept;

    template <typename Function>
    auto invoke(Function&& function) const
        -> std::invoke_result_t<std::decay_t<Function>&, uv_loop_t&> {
      if (owner_ == nullptr) {
        throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Native Network runtime lease 已释放");
      }
      return owner_->invoke(std::forward<Function>(function));
    }

    template <typename Function>
    auto invokeCleanup(Function&& function) const
        -> std::invoke_result_t<std::decay_t<Function>&, uv_loop_t&> {
      if (owner_ == nullptr) {
        throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Native Network runtime lease 已释放");
      }
      return owner_->invokeCleanup(std::forward<Function>(function));
    }

    void dispatch(std::function<void(uv_loop_t&)> task) const;

  private:
    friend class NetworkNativeRuntime;
    explicit Lease(NetworkNativeRuntime* owner) noexcept : owner_(owner) {}
    NetworkNativeRuntime* owner_ = nullptr;
  };

  [[nodiscard]] static NetworkNativeRuntime& instance() noexcept;
  [[nodiscard]] Lease acquire();
  [[nodiscard]] std::uint64_t activeLeases() const noexcept {
    return activeLeases_.load(std::memory_order_acquire);
  }
  [[nodiscard]] bool isLoopThread() const noexcept;
  [[nodiscard]] NetworkNativeRuntimeTestState testStateForTest() const noexcept;

  template <typename Function>
  auto invoke(Function&& function)
      -> std::invoke_result_t<std::decay_t<Function>&, uv_loop_t&> {
    return invokeImpl(std::forward<Function>(function), false);
  }

  template <typename Function>
  auto invokeCleanup(Function&& function)
      -> std::invoke_result_t<std::decay_t<Function>&, uv_loop_t&> {
    return invokeImpl(std::forward<Function>(function), true);
  }

  NetworkNativeRuntime(const NetworkNativeRuntime&) = delete;
  NetworkNativeRuntime& operator=(const NetworkNativeRuntime&) = delete;

private:
  using Task = std::function<void(uv_loop_t&)>;
  using SyncCallback = void (*)(uv_loop_t&, void*) noexcept;

  template <typename Function>
  auto invokeImpl(Function&& function, bool cleanup)
      -> std::invoke_result_t<std::decay_t<Function>&, uv_loop_t&> {
    using Callable = std::decay_t<Function>;
    using Result = std::invoke_result_t<Callable&, uv_loop_t&>;
    static_assert(!std::is_reference_v<Result>, "NetworkNativeRuntime::invoke 不支持引用返回类型");
    if (isLoopThread()) {
      uv_loop_t* const activeLoop = currentLoop();
      if (activeLoop == nullptr) {
        throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Native Network runtime loop 未初始化");
      }
      Callable callable(std::forward<Function>(function));
      return std::invoke(callable, *activeLoop);
    }

    Callable callable(std::forward<Function>(function));
    if constexpr (std::is_void_v<Result>) {
      struct VoidFrame final {
        Callable* fn;
        std::exception_ptr failure;
      } frame{&callable, {}};
      invokeSync(
          [](uv_loop_t& loop, void* raw) noexcept {
            auto* f = static_cast<VoidFrame*>(raw);
            try {
              std::invoke(*f->fn, loop);
            } catch (...) {
              f->failure = std::current_exception();
            }
          },
          &frame,
          cleanup);
      if (frame.failure) std::rethrow_exception(frame.failure);
    } else {
      struct ValueFrame final {
        Callable* fn;
        std::optional<Result> value;
        std::exception_ptr failure;
      } frame{&callable, std::nullopt, {}};
      invokeSync(
          [](uv_loop_t& loop, void* raw) noexcept {
            auto* f = static_cast<ValueFrame*>(raw);
            try {
              f->value.emplace(std::invoke(*f->fn, loop));
            } catch (...) {
              f->failure = std::current_exception();
            }
          },
          &frame,
          cleanup);
      if (frame.failure) std::rethrow_exception(frame.failure);
      return std::move(*frame.value);
    }
  }

  NetworkNativeRuntime() = default;
  ~NetworkNativeRuntime() noexcept;

  [[nodiscard]] uv_loop_t* currentLoop() const noexcept;
  void release() noexcept;
  void dispatch(Task task);
  void invokeSync(SyncCallback callback, void* userData, bool cleanup);

  static constexpr std::size_t kMaximumQueuedTasks = 256U;

  // 所有底层 uv_loop_t 与事件循环线程均委托给本网络二进制单元唯一 ofsn_async_executor。
  mutable std::mutex mutex_;
  std::condition_variable changed_;
  std::atomic<std::uint64_t> activeLeases_{0};
  std::size_t queuedTasks_ = 0U;
  bool loopInitialized_ = false;
  bool accepting_ = false;
  bool stopping_ = false;
  std::int32_t loopCloseStatus_ = UV_EBUSY;
};

[[nodiscard]] inline NetworkNativeRuntime& networkNativeRuntime() noexcept {
  return NetworkNativeRuntime::instance();
}

}  // namespace ofsl::network::pal

#endif  // OFSL_NETWORK_NATIVE_RUNTIME_EXPORTS || __has_include(<uv.h>)

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_NATIVE_RUNTIME_HPP_
