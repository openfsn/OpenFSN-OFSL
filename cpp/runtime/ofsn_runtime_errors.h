#ifndef OPENFSN_OFSL_CPP_RUNTIME_OFSN_RUNTIME_ERRORS_H_
#define OPENFSN_OFSL_CPP_RUNTIME_OFSN_RUNTIME_ERRORS_H_

// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/resource-lifecycle-linearization
// 内部异常只用于把 Core 生命周期状态映射到既有全局 status，不进入 C ABI。

#include <stdexcept>

namespace ofsl::runtime {

class BusyError final : public std::runtime_error {
public:
  BusyError() : std::runtime_error("resource busy") {}
};

class NotSupportedError final : public std::runtime_error {
public:
  NotSupportedError() : std::runtime_error("not supported") {}
};

}  // namespace ofsl::runtime

#endif
