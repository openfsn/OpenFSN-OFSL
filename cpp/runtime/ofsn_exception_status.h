#ifndef OPENFSN_OFSL_CPP_RUNTIME_OFSN_EXCEPTION_STATUS_H_
#define OPENFSN_OFSL_CPP_RUNTIME_OFSN_EXCEPTION_STATUS_H_
// @aiep ofsl-ofstd-v0-9-0-module-migration-gates-plan#feature/exception-status-migration
#include "ofsn_callback_bridge.hpp"
#include "ofsn_debug_internal.hpp"
#include "ofsn_runtime_errors.h"
#include <new>
#if defined(__has_include) && __has_include(<source_location>)
#include <source_location>
#endif
#if defined(__has_include) && __has_include(<source_location>) && defined(__cpp_lib_source_location) && __cpp_lib_source_location >= 201907L
namespace ofsl::runtime { using ExceptionSourceLocation = std::source_location; }
#else
namespace ofsl::runtime { using ExceptionSourceLocation = detail::FallbackSourceLocation; }
#endif
namespace ofsl::runtime {  // 将跨越 C/C++ 边界的异常统一映射为既有 status 并采集 O1 诊断故障，保持 fail-closed 行为。
template <typename Callback> inline ofsn_status_t invokeWithExceptionStatus(Callback&& callback, ExceptionSourceLocation loc = ExceptionSourceLocation::current()) noexcept {
  try {
    callback(); return OFSN_OK;
  } catch (const std::bad_alloc& e) {
    return detail::recordExceptionStatus(OFSN_ERR_RESOURCE_EXHAUSTED, e.what(), loc);
  } catch (const std::invalid_argument& e) {
    return detail::recordExceptionStatus(OFSN_ERR_INVALID_ARG, e.what(), loc);
  } catch (const CallbackStatusError& error) {
    return detail::recordExceptionStatus(error.status(), "CallbackStatusError", loc);
  } catch (const BusyError& e) {
    return detail::recordExceptionStatus(OFSN_ERR_BUSY, e.what(), loc);
  } catch (const NotSupportedError& e) {
    return detail::recordExceptionStatus(OFSN_ERR_NOT_SUPPORTED, e.what(), loc);
  } catch (const std::exception& e) {
    return detail::recordExceptionStatus(OFSN_ERR_INTERNAL, e.what(), loc);
  } catch (...) {
    return detail::recordExceptionStatus(OFSN_ERR_INTERNAL, "unknown non-std exception", loc);
  }
  return OFSN_ERR_INTERNAL;
}

// 保留非内存异常的传播边界，由调用方指定内存分配失败的既有映射并记录 O1 故障环。
template <typename Callback>
inline ofsn_status_t invokeWithBadAllocStatus(Callback&& callback, ofsn_status_t badAllocStatus, ExceptionSourceLocation loc = ExceptionSourceLocation::current()) {
  try {
    callback(); return OFSN_OK;
  } catch (const std::bad_alloc& e) {
    return detail::recordExceptionStatus(badAllocStatus, e.what(), loc);
  }
}

inline ofsn_status_t statusFromException(const std::exception_ptr& exception, ExceptionSourceLocation loc = ExceptionSourceLocation::current()) noexcept {
  if (exception == nullptr) return detail::recordExceptionStatus(OFSN_ERR_INTERNAL, "null exception_ptr", loc);
  return invokeWithExceptionStatus([&exception] { std::rethrow_exception(exception); }, loc);
}

}  // namespace ofsl::runtime

#endif
