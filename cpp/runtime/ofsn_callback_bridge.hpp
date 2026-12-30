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

  [[nodiscard]] Function function() const noexcept { return function_; }
  [[nodiscard]] void* userData() const noexcept { return userData_; }

private:
  Function function_;
  Release release_;
  void* userData_;
};

}  // namespace ofsl::runtime

#endif
