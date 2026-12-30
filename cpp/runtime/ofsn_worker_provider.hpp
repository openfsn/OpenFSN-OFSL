#ifndef OPENFSN_OFSL_CPP_RUNTIME_OFSN_WORKER_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_RUNTIME_OFSN_WORKER_PROVIDER_HPP_

// execution worker 只能经此 Runtime Provider 创建，宿主不支持时统一 fail-closed。

// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/thread

#include "ofsn_runtime_errors.h"

#include <thread>
#include <utility>

namespace ofsl::runtime {

class WorkerProvider final {
public:
  [[nodiscard]] static constexpr bool supported() noexcept {
#if defined(__EMSCRIPTEN__) || defined(OFSL_EXECUTION_DISABLE_PARALLEL_THREADS)
    return false;
#else
    return true;
#endif
  }

  template <typename Function>
  [[nodiscard]] static std::thread create(Function&& function) {
    if (!supported()) throw NotSupportedError();
    return std::thread(std::forward<Function>(function));
  }
};

}  // namespace ofsl::runtime

#endif
