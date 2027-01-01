#ifndef OPENFSN_OFSL_CPP_RUNTIME_OFSN_CALLBACK_BRIDGE_HPP_
#define OPENFSN_OFSL_CPP_RUNTIME_OFSN_CALLBACK_BRIDGE_HPP_

// named callback 的宿主所有权在此收敛，禁止各 SDK 自建第二套释放协议。

// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/callback-runtime

#include "ofsn_status.h"

#include <exception>
#include <utility>

namespace ofsl::runtime {

class CallbackStatusError final : public std::exception {
public:
  explicit CallbackStatusError(ofsn_status_t status) noexcept : status_(status) {}
  [[nodiscard]] ofsn_status_t status() const noexcept { return status_; }

private:
  ofsn_status_t status_;
};

template <typename Function, typename Release>
class CallbackOwner final {
public:
  CallbackOwner(Function function, Release release, void* userData) noexcept
      : function_(function), release_(release), userData_(userData) {}
  ~CallbackOwner() {
    if (release_ != nullptr) release_(userData_);
  }
  CallbackOwner(const CallbackOwner&) = delete;
  CallbackOwner& operator=(const CallbackOwner&) = delete;
  CallbackOwner(CallbackOwner&& other) noexcept
      : function_(std::move(other.function_)),
        release_(std::exchange(other.release_, nullptr)),
        userData_(std::exchange(other.userData_, nullptr)) {}
  CallbackOwner& operator=(CallbackOwner&& other) noexcept {
    if (this == &other) return *this;
    if (release_ != nullptr) release_(userData_);
    function_ = std::move(other.function_);
    release_ = std::exchange(other.release_, nullptr);
    userData_ = std::exchange(other.userData_, nullptr);
    return *this;
  }

  // 失败路径解除回调释放所有权，确保仅成功接管时触发 release。
  void disarm() noexcept { release_ = nullptr; }

  [[nodiscard]] Function function() const noexcept { return function_; }
  [[nodiscard]] void* userData() const noexcept { return userData_; }

private:
  Function function_;
  Release release_;
  void* userData_;
};

}  // namespace ofsl::runtime

#endif
