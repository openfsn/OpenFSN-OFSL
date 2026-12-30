// @aiep ofsl-zero-trust-permission-runtime-closure-plan#feature/context-runtime
// TLS 材料解析回调同线程重入守卫（零堆分配、零异常），配合阻塞互斥锁实现跨线程安全共享 context。
#ifndef OFSL_RUNTIME_OFSN_TLS_REENTRANCY_GUARD_HPP
#define OFSL_RUNTIME_OFSN_TLS_REENTRANCY_GUARD_HPP

#include "ofsn_context.h"

namespace ofsl::runtime {

// 跟踪当前线程正在执行 TLS 材料解析回调的上下文链表。
struct ActiveTlsResolveScope {
  const ofsn_context_t* context;
  const ActiveTlsResolveScope* previous;

  static const ActiveTlsResolveScope*& head() noexcept {
    static thread_local const ActiveTlsResolveScope* tlsHead = nullptr;
    return tlsHead;
  }

  static bool isActive(const ofsn_context_t* target) noexcept {
    for (const auto* node = head(); node != nullptr; node = node->previous) {
      if (node->context == target) return true;
    }
    return false;
  }

  explicit ActiveTlsResolveScope(const ofsn_context_t* target) noexcept
      : context(target), previous(head()) {
    head() = this;
  }

  ~ActiveTlsResolveScope() noexcept {
    head() = previous;
  }

  ActiveTlsResolveScope(const ActiveTlsResolveScope&) = delete;
  ActiveTlsResolveScope& operator=(const ActiveTlsResolveScope&) = delete;
};

}  // namespace ofsl::runtime

#endif  // OFSL_RUNTIME_OFSN_TLS_REENTRANCY_GUARD_HPP
