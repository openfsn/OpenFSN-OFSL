// @aiep ofsl-regexp-module-implementation-plan#feature/regexp-pcre2-integration
// Regexp Core 公开锚点与句柄生命周期注册表；10 个 noexcept 入口严格隔离异常与 ABI 边界。

#include "regexp_internal.hpp"

#include "ofsn_utf8.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::regexp {
namespace detail {
namespace {

class HandleRegistry final {
public:
  using Table = ofsl::runtime::l0::GenerationalHandleTable<std::shared_ptr<ofsn_regexp>, 16U>;

  HandleRegistry() noexcept
      : table_(kMaxLiveHandles, Table::maxPlatformPointerGeneration()) {}

  bool isFull() noexcept {
    std::lock_guard<std::mutex> lock(mutex_);
    return table_.activeCount() >= kMaxLiveHandles;
  }

  ofsn_status_t insert(std::shared_ptr<ofsn_regexp> impl,
                       ofsn_regexp_t** outHandle) noexcept {
    if (impl == nullptr || outHandle == nullptr) return OFSN_ERR_NULL_PTR;
    std::lock_guard<std::mutex> lock(mutex_);
    if (table_.activeCount() >= kMaxLiveHandles) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    try {
      activeIds_.reserve(activeIds_.size() + 1U);
    } catch (const std::bad_alloc&) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      return OFSN_ERR_INTERNAL;
    }
    const std::uint64_t handleId = table_.allocate(std::move(impl));
    if (handleId == 0U) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    activeIds_.push_back(handleId);
    *outHandle = reinterpret_cast<ofsn_regexp_t*>(static_cast<std::uintptr_t>(handleId));
    return OFSN_OK;
  }

  std::shared_ptr<ofsn_regexp> retain(ofsn_regexp_t* handle) noexcept {
    if (handle == nullptr) return {};
    const auto handleId = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
    std::lock_guard<std::mutex> lock(mutex_);
    auto* const slot = table_.borrow(handleId);
    if (slot == nullptr) return {};
    return *slot;
  }

  ofsn_status_t erase(ofsn_regexp_t* handle) noexcept {
    if (handle == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    const auto handleId = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
    std::shared_ptr<ofsn_regexp> removed;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (!table_.release(handleId, &removed)) {
        return OFSN_ERR_NOT_INITIALIZED;
      }
      const auto it = std::find(activeIds_.begin(), activeIds_.end(), handleId);
      if (it != activeIds_.end()) {
        *it = activeIds_.back();
        activeIds_.pop_back();
      }
    }
    // 在注册表锁外释放句柄及其字节码资源。
    removed.reset();
    return OFSN_OK;
  }

  void clearAll() noexcept {
    std::vector<std::shared_ptr<ofsn_regexp>> drained;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      for (const std::uint64_t id : activeIds_) {
        std::shared_ptr<ofsn_regexp> removed;
        if (table_.release(id, &removed) && removed) {
          drained.push_back(std::move(removed));
        }
      }
      activeIds_.clear();
    }
    drained.clear();
  }

private:
  std::mutex mutex_;
  Table table_;
  std::vector<std::uint64_t> activeIds_;
};

HandleRegistry& registry() noexcept {
  static HandleRegistry instance;
  return instance;
}

template <typename Fn>
ofsn_status_t runNoexcept(Fn&& fn) noexcept {
  try {
    return fn();
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

bool fitsSizeT(std::uint64_t len) noexcept {
  return len <= static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max());
}

ofsn_status_t checkUtf8InputArg(const char* ptr,
                                std::uint64_t len,
                                std::string_view* outView) noexcept {
  if (ptr == nullptr && len != 0U) return OFSN_ERR_NULL_PTR;
  if (!fitsSizeT(len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(ptr), len)) {
    return OFSN_ERR_INVALID_ARG;
  }
  *outView = std::string_view(ptr == nullptr ? "" : ptr, static_cast<std::size_t>(len));
  return OFSN_OK;
}

ofsn_status_t checkBufferOut(const std::uint8_t* outBuf,
                             std::uint64_t outCap,
                             const std::uint64_t* outLen) noexcept {
  if (outLen == nullptr || (outBuf == nullptr && outCap != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  return OFSN_OK;
}

}  // namespace

bool isHandleLimitReached() noexcept {
  return registry().isFull();
}

ofsn_status_t registerHandle(std::shared_ptr<ofsn_regexp> impl,
                             ofsn_regexp_t** outHandle) noexcept {
  return registry().insert(std::move(impl), outHandle);
}

std::shared_ptr<ofsn_regexp> retainHandle(ofsn_regexp_t* handle) noexcept {
  return registry().retain(handle);
}

ofsn_status_t unregisterHandle(ofsn_regexp_t* handle) noexcept {
  return registry().erase(handle);
}

void cleanupAllHandles() noexcept {
  registry().clearAll();
}

}  // namespace detail

ofsn_status_t compile(
    const char* pattern, std::uint64_t pattern_len,
    const char* flags, std::uint64_t flags_len,
    const std::uint8_t* options, std::uint64_t options_len,
    ofsn_regexp_t** out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;

  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::string_view patternView;
    if (const auto st = detail::checkUtf8InputArg(pattern, pattern_len, &patternView);
        st != OFSN_OK) {
      return st;
    }
    std::string_view flagsView;
    if (const auto st = detail::checkUtf8InputArg(flags, flags_len, &flagsView);
        st != OFSN_OK) {
      return st;
    }
    if (options == nullptr && options_len != 0U) return OFSN_ERR_NULL_PTR;
    if (!detail::fitsSizeT(options_len)) return OFSN_ERR_RESOURCE_EXHAUSTED;

    detail::ResolvedOptions resolvedOpts;
    if (const auto st = detail::decodeOptions(options, options_len, &resolvedOpts);
        st != OFSN_OK) {
      return st;
    }

    int lreFlags = 0;
    if (const auto st = detail::parseFlags(flagsView, &lreFlags); st != OFSN_OK) {
      return st;
    }

    if (patternView.size() > detail::kMaxPatternUtf8Bytes) {
      return OFSN_REGEXP_ERR_INVALID_PATTERN;
    }

    if (detail::isHandleLimitReached()) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }

    auto impl = std::make_shared<ofsn_regexp>();
    impl->options = resolvedOpts;
    impl->patternUtf8.assign(patternView);
    impl->baseFlags = lreFlags;

    const auto compileStatus = detail::compileBytecode(
        impl->patternUtf8, lreFlags, impl->options, &impl->mainCode);
    if (compileStatus != OFSN_OK) {
      return compileStatus;
    }

    return detail::registerHandle(std::move(impl), out_handle);
  });
}

ofsn_status_t dispose(ofsn_regexp_t* handle) noexcept {
  return detail::runNoexcept([&]() -> ofsn_status_t {
    return detail::unregisterHandle(handle);
  });
}

ofsn_status_t ownerCleanup() noexcept {
  return detail::runNoexcept([]() -> ofsn_status_t {
    detail::cleanupAllHandles();
    return OFSN_OK;
  });
}

ofsn_status_t test(
    ofsn_regexp_t* handle,
    const char* input, std::uint64_t input_len,
    const std::uint8_t* start_utf16_index, std::uint64_t start_utf16_index_len,
    std::int32_t* out_value) noexcept {
  return detail::runNoexcept([&]() -> ofsn_status_t {
    const auto impl = detail::retainHandle(handle);
    if (!impl) return OFSN_ERR_NOT_INITIALIZED;
    if (out_value == nullptr) return OFSN_ERR_NULL_PTR;

    std::string_view inputView;
    if (const auto st = detail::checkUtf8InputArg(input, input_len, &inputView);
        st != OFSN_OK) {
      return st;
    }
    if (start_utf16_index == nullptr && start_utf16_index_len != 0U) return OFSN_ERR_NULL_PTR;
    if (!detail::fitsSizeT(start_utf16_index_len)) return OFSN_ERR_RESOURCE_EXHAUSTED;

    std::optional<std::uint32_t> startIdx;
    if (const auto st = detail::decodeOptionalU32Arg(
            start_utf16_index, start_utf16_index_len,
            &generatedCanonicalDecodeTestStartUtf16Index, &startIdx);
        st != OFSN_OK) {
      return st;
    }

    return detail::opTest(impl, inputView, startIdx, out_value);
  });
}

ofsn_status_t exec(
    ofsn_regexp_t* handle,
    const char* input, std::uint64_t input_len,
    const std::uint8_t* start_utf16_index, std::uint64_t start_utf16_index_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return detail::runNoexcept([&]() -> ofsn_status_t {
    const auto impl = detail::retainHandle(handle);
    if (!impl) return OFSN_ERR_NOT_INITIALIZED;
    if (const auto st = detail::checkBufferOut(out_buf, out_cap, out_len); st != OFSN_OK) {
      return st;
    }

    std::string_view inputView;
    if (const auto st = detail::checkUtf8InputArg(input, input_len, &inputView);
        st != OFSN_OK) {
      return st;
    }
    if (start_utf16_index == nullptr && start_utf16_index_len != 0U) return OFSN_ERR_NULL_PTR;
    if (!detail::fitsSizeT(start_utf16_index_len)) return OFSN_ERR_RESOURCE_EXHAUSTED;

    std::optional<std::uint32_t> startIdx;
    if (const auto st = detail::decodeOptionalU32Arg(
            start_utf16_index, start_utf16_index_len,
            &generatedCanonicalDecodeExecStartUtf16Index, &startIdx);
        st != OFSN_OK) {
      return st;
    }

    return detail::opExec(impl, inputView, startIdx, out_buf, out_cap, out_len);
  });
}

ofsn_status_t matchAll(
    ofsn_regexp_t* handle,
    const char* input, std::uint64_t input_len,
    const std::uint8_t* start_utf16_index, std::uint64_t start_utf16_index_len,
    const std::uint8_t* max_matches, std::uint64_t max_matches_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return detail::runNoexcept([&]() -> ofsn_status_t {
    const auto impl = detail::retainHandle(handle);
    if (!impl) return OFSN_ERR_NOT_INITIALIZED;
    if (const auto st = detail::checkBufferOut(out_buf, out_cap, out_len); st != OFSN_OK) {
      return st;
    }

    std::string_view inputView;
    if (const auto st = detail::checkUtf8InputArg(input, input_len, &inputView);
        st != OFSN_OK) {
      return st;
    }
    if (start_utf16_index == nullptr && start_utf16_index_len != 0U) return OFSN_ERR_NULL_PTR;
    if (!detail::fitsSizeT(start_utf16_index_len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (max_matches == nullptr && max_matches_len != 0U) return OFSN_ERR_NULL_PTR;
    if (!detail::fitsSizeT(max_matches_len)) return OFSN_ERR_RESOURCE_EXHAUSTED;

    std::optional<std::uint32_t> startIdx;
    if (const auto st = detail::decodeOptionalU32Arg(
            start_utf16_index, start_utf16_index_len,
            &generatedCanonicalDecodeMatchAllStartUtf16Index, &startIdx);
        st != OFSN_OK) {
      return st;
    }
    std::optional<std::uint32_t> maxMatches;
    if (const auto st = detail::decodeOptionalU32Arg(
            max_matches, max_matches_len,
            &generatedCanonicalDecodeMatchAllMaxMatches, &maxMatches);
        st != OFSN_OK) {
      return st;
    }

    return detail::opMatchAll(impl, inputView, startIdx, maxMatches, out_buf, out_cap, out_len);
  });
}

ofsn_status_t search(
    ofsn_regexp_t* handle,
    const char* input, std::uint64_t input_len,
    std::int32_t* out_value) noexcept {
  return detail::runNoexcept([&]() -> ofsn_status_t {
    const auto impl = detail::retainHandle(handle);
    if (!impl) return OFSN_ERR_NOT_INITIALIZED;
    if (out_value == nullptr) return OFSN_ERR_NULL_PTR;

    std::string_view inputView;
    if (const auto st = detail::checkUtf8InputArg(input, input_len, &inputView);
        st != OFSN_OK) {
      return st;
    }

    return detail::opSearch(impl, inputView, out_value);
  });
}

ofsn_status_t replace(
    ofsn_regexp_t* handle,
    const char* input, std::uint64_t input_len,
    const char* replacement, std::uint64_t replacement_len,
    std::int32_t replace_all,
    const std::uint8_t* start_utf16_index, std::uint64_t start_utf16_index_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return detail::runNoexcept([&]() -> ofsn_status_t {
    const auto impl = detail::retainHandle(handle);
    if (!impl) return OFSN_ERR_NOT_INITIALIZED;
    if (const auto st = detail::checkBufferOut(out_buf, out_cap, out_len); st != OFSN_OK) {
      return st;
    }

    std::string_view inputView;
    if (const auto st = detail::checkUtf8InputArg(input, input_len, &inputView);
        st != OFSN_OK) {
      return st;
    }
    std::string_view replacementView;
    if (const auto st = detail::checkUtf8InputArg(replacement, replacement_len, &replacementView);
        st != OFSN_OK) {
      return st;
    }
    if (start_utf16_index == nullptr && start_utf16_index_len != 0U) return OFSN_ERR_NULL_PTR;
    if (!detail::fitsSizeT(start_utf16_index_len)) return OFSN_ERR_RESOURCE_EXHAUSTED;

    std::optional<std::uint32_t> startIdx;
    if (const auto st = detail::decodeOptionalU32Arg(
            start_utf16_index, start_utf16_index_len,
            &generatedCanonicalDecodeReplaceStartUtf16Index, &startIdx);
        st != OFSN_OK) {
      return st;
    }

    return detail::opReplace(
        impl, inputView, replacementView, replace_all != 0, startIdx, out_buf, out_cap, out_len);
  });
}

ofsn_status_t split(
    ofsn_regexp_t* handle,
    const char* input, std::uint64_t input_len,
    const std::uint8_t* limit, std::uint64_t limit_len,
    const std::uint8_t* start_utf16_index, std::uint64_t start_utf16_index_len,
    const std::uint8_t* max_items, std::uint64_t max_items_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return detail::runNoexcept([&]() -> ofsn_status_t {
    const auto impl = detail::retainHandle(handle);
    if (!impl) return OFSN_ERR_NOT_INITIALIZED;
    if (const auto st = detail::checkBufferOut(out_buf, out_cap, out_len); st != OFSN_OK) {
      return st;
    }

    std::string_view inputView;
    if (const auto st = detail::checkUtf8InputArg(input, input_len, &inputView);
        st != OFSN_OK) {
      return st;
    }
    if ((limit == nullptr && limit_len != 0U) ||
        (start_utf16_index == nullptr && start_utf16_index_len != 0U) ||
        (max_items == nullptr && max_items_len != 0U)) {
      return OFSN_ERR_NULL_PTR;
    }
    if (!detail::fitsSizeT(limit_len) ||
        !detail::fitsSizeT(start_utf16_index_len) ||
        !detail::fitsSizeT(max_items_len)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }

    std::optional<std::uint32_t> limitOpt;
    if (const auto st = detail::decodeOptionalU32Arg(
            limit, limit_len, &generatedCanonicalDecodeSplitLimit, &limitOpt);
        st != OFSN_OK) {
      return st;
    }
    std::optional<std::uint32_t> startIdx;
    if (const auto st = detail::decodeOptionalU32Arg(
            start_utf16_index, start_utf16_index_len,
            &generatedCanonicalDecodeSplitStartUtf16Index, &startIdx);
        st != OFSN_OK) {
      return st;
    }
    std::optional<std::uint32_t> maxItems;
    if (const auto st = detail::decodeOptionalU32Arg(
            max_items, max_items_len, &generatedCanonicalDecodeSplitMaxItems, &maxItems);
        st != OFSN_OK) {
      return st;
    }

    return detail::opSplit(
        impl, inputView, limitOpt, startIdx, maxItems, out_buf, out_cap, out_len);
  });
}

ofsn_status_t escape(
    const char* literal, std::uint64_t literal_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return detail::runNoexcept([&]() -> ofsn_status_t {
    if (const auto st = detail::checkBufferOut(out_buf, out_cap, out_len); st != OFSN_OK) {
      return st;
    }
    std::string_view literalView;
    if (const auto st = detail::checkUtf8InputArg(literal, literal_len, &literalView);
        st != OFSN_OK) {
      return st;
    }
    return detail::opEscape(literalView, out_buf, out_cap, out_len);
  });
}

}  // namespace ofsl::regexp
