// @aiep ofsl-regexp-module-implementation-plan#feature/regexp-pcre2-integration
#ifndef OPENFSN_OFSL_CPP_CORE_REGEXP_REGEXP_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_REGEXP_REGEXP_INTERNAL_HPP_

// Regexp Core 内部共享定义：预算上下文、字节码包装、UTF-16 映射、编解码与操作声明。

#include "regexp_core.h"
#include "../ofstd/ofstd_canonical_json.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::regexp {

// 前向声明 Generator 在 regexp_c_api.part-000.cpp / part-001.cpp 生成的 Canonical JSON 编解码器。
ofsn_status_t generatedCanonicalDecodeOptionalRegExpOptions(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::optional<RegExpOptions>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeTestStartUtf16Index(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::optional<std::uint32_t>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeExecStartUtf16Index(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::optional<std::uint32_t>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeMatchAllStartUtf16Index(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::optional<std::uint32_t>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeMatchAllMaxMatches(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::optional<std::uint32_t>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeReplaceStartUtf16Index(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::optional<std::uint32_t>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeSplitLimit(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::optional<std::uint32_t>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeSplitStartUtf16Index(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::optional<std::uint32_t>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeSplitMaxItems(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::optional<std::uint32_t>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalEncodeRegExpMatch(
    const RegExpMatch& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalEncodeRegExpMatchPage(
    const RegExpMatchPage& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalEncodeRegExpSplitPage(
    const RegExpSplitPage& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

namespace detail {

// Spec 0001 规定的硬预算默认值与上下限。
inline constexpr std::uint64_t kDefaultMatchLimit = 10'000'000ULL;
inline constexpr std::uint64_t kMinMatchLimit = 10'000ULL;
inline constexpr std::uint64_t kMaxMatchLimit = 200'000'000ULL;

// Canonical JSON 分页响应固定壳字节数（精确计入花括号、键名、冒号、逗号与空数组括号）。
// {"done":,"matches":[],"nextIndex":} = 35 字节；{"done":,"items":[],"nextIndex":} = 33 字节。
inline constexpr std::uint64_t kMatchPageShellBytes = 35ULL;
inline constexpr std::uint64_t kSplitPageShellBytes = 33ULL;

inline constexpr std::uint32_t kDefaultDepthLimit = 256U;
inline constexpr std::uint32_t kMinDepthLimit = 1U;
inline constexpr std::uint32_t kMaxDepthLimit = 1024U;

inline constexpr std::uint64_t kDefaultHeapLimitKiB = 4096ULL;
inline constexpr std::uint64_t kMinHeapLimitKiB = 64ULL;
inline constexpr std::uint64_t kMaxHeapLimitKiB = 65536ULL;

inline constexpr std::uint64_t kDefaultMaxOutputBytes = 16ULL * 1024ULL * 1024ULL;
inline constexpr std::uint64_t kMinMaxOutputBytes = 1ULL;
inline constexpr std::uint64_t kMaxMaxOutputBytes = 64ULL * 1024ULL * 1024ULL;
inline constexpr std::uint64_t kEscapeMaxOutputBytes = 16ULL * 1024ULL * 1024ULL;

inline constexpr std::uint32_t kDefaultPageSize = 256U;
inline constexpr std::uint64_t kMaxPageJsonNodes = 65536ULL;
inline constexpr std::uint32_t kMaxJsonDepth = 64U;

inline constexpr std::uint64_t kMaxPatternUtf8Bytes = 64ULL * 1024ULL;
inline constexpr std::uint64_t kMaxInputUtf8Bytes = 64ULL * 1024ULL * 1024ULL;
inline constexpr std::uint64_t kMaxReplacementUtf8Bytes = 64ULL * 1024ULL * 1024ULL;
inline constexpr std::size_t kMaxLiveHandles =
    static_cast<std::size_t>(OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_HARD_MAX);
inline constexpr std::uint64_t kMaxOptionsJsonBytes = 64ULL * 1024ULL;

inline constexpr std::uint64_t kTimeoutPollStepCost = 10'000ULL;

#if defined(__EMSCRIPTEN__)
inline constexpr std::size_t kStackSoftCapBytes = 320ULL * 1024ULL;
#else
inline constexpr std::size_t kStackSoftCapBytes = 512ULL * 1024ULL;
#endif

inline constexpr std::uint32_t kNoUtf8Boundary = 0xFFFF'FFFFU;

// 引擎回调期间记录的首个资源失败原因（按 Spec 0001 优先级保留首个失败）。
enum class BudgetFailureKind : std::uint8_t {
  none = 0,
  depth_limit,
  match_limit,
  heap_limit,
  resource_exhausted,
};

struct ResolvedOptions final {
  std::uint64_t matchLimit = kDefaultMatchLimit;
  std::uint32_t depthLimit = kDefaultDepthLimit;
  std::uint64_t heapLimitKiB = kDefaultHeapLimitKiB;
  std::uint64_t maxOutputBytes = kDefaultMaxOutputBytes;
};

// 单次 compile 或 exec 公开调用传入 libregexp opaque 的预算上下文。
struct RegExpOpaqueContext final {
  std::uintptr_t entryStackPtr = 0;
  std::uint32_t depthLimit = kDefaultDepthLimit;
  std::uint64_t matchRemaining = kDefaultMatchLimit;
  std::uint64_t callHeapLimitBytes = kDefaultHeapLimitKiB * 1024ULL;
  std::uint64_t currentCallHeapBytes = 0;
  BudgetFailureKind firstFailure = BudgetFailureKind::none;

  void recordFailure(BudgetFailureKind kind) noexcept {
    if (firstFailure == BudgetFailureKind::none && kind != BudgetFailureKind::none) {
      firstFailure = kind;
    }
  }

  bool chargeMatchSteps(std::uint64_t steps) noexcept {
    if (matchRemaining < steps) {
      recordFailure(BudgetFailureKind::match_limit);
      return false;
    }
    matchRemaining -= steps;
    return true;
  }
};

// 释放经由 lre_realloc 对齐头部封装分配的内存块。
void freeLreOwnedBlock(void* ptr) noexcept;

// 从已转入持久句柄持有的内存块中扣除当前调用账目。
std::size_t detachLreBlockFromCall(RegExpOpaqueContext* ctx, void* ptr) noexcept;

// 持有并按配对原则销毁一条已校验的 libregexp 字节码。
struct CompiledBytecode final {
  std::uint8_t* data = nullptr;
  int length = 0;
  std::uint32_t captureCount = 0;  // 含组 0
  std::uint32_t allocCount = 0;
  int lreFlags = 0;
  bool hasNamedGroups = false;
  std::vector<std::string> groupNames;  // 长度等于 captureCount - 1

  CompiledBytecode() noexcept = default;
  CompiledBytecode(const CompiledBytecode&) = delete;
  CompiledBytecode& operator=(const CompiledBytecode&) = delete;

  CompiledBytecode(CompiledBytecode&& other) noexcept
      : data(other.data),
        length(other.length),
        captureCount(other.captureCount),
        allocCount(other.allocCount),
        lreFlags(other.lreFlags),
        hasNamedGroups(other.hasNamedGroups),
        groupNames(std::move(other.groupNames)) {
    other.data = nullptr;
    other.length = 0;
    other.captureCount = 0;
    other.allocCount = 0;
    other.lreFlags = 0;
    other.hasNamedGroups = false;
  }

  CompiledBytecode& operator=(CompiledBytecode&& other) noexcept {
    if (this != &other) {
      reset();
      data = other.data;
      length = other.length;
      captureCount = other.captureCount;
      allocCount = other.allocCount;
      lreFlags = other.lreFlags;
      hasNamedGroups = other.hasNamedGroups;
      groupNames = std::move(other.groupNames);
      other.data = nullptr;
      other.length = 0;
      other.captureCount = 0;
      other.allocCount = 0;
      other.lreFlags = 0;
      other.hasNamedGroups = false;
    }
    return *this;
  }

  ~CompiledBytecode() noexcept { reset(); }

  void reset() noexcept {
    if (data != nullptr) {
      freeLreOwnedBlock(data);
      data = nullptr;
    }
    length = 0;
    captureCount = 0;
    allocCount = 0;
    lreFlags = 0;
    hasNamedGroups = false;
    groupNames.clear();
  }
};

// 将编码后的 UTF-16 输入串与码元->UTF-8 字节偏移表打包；空串提供非空哑基址。
struct Utf16Input final {
  std::vector<std::uint16_t> units;
  std::vector<std::uint32_t> utf16ToUtf8Offset;  // 长度 = units.size() + 1

  const std::uint16_t* dataPtr() const noexcept;
  std::size_t length() const noexcept { return units.size(); }
};

struct JsonSizeMetrics final {
  std::uint64_t nodes = 0;
  std::uint64_t bytes = 0;
  bool hasNul = false;
};

// 正则预算与编译函数（regexp_budget_callbacks.cpp）。
ofsn_status_t prescanPatternDepth(std::string_view patternUtf8,
                                  bool unicodeSets,
                                  std::uint32_t depthLimit) noexcept;

ofsn_status_t compileBytecode(std::string_view patternUtf8,
                              int lreFlags,
                              const ResolvedOptions& options,
                              CompiledBytecode* outCode) noexcept;

ofsn_status_t mapLreExecFailure(int lreRet,
                                const RegExpOpaqueContext& ctx) noexcept;

// 编解码与计量函数（regexp_codec.cpp）。
ofsn_status_t parseFlags(std::string_view flagsUtf8, int* outLreFlags) noexcept;

ofsn_status_t decodeOptions(const std::uint8_t* raw,
                            std::uint64_t len,
                            ResolvedOptions* out) noexcept;

ofsn_status_t decodeOptionalU32Arg(const std::uint8_t* raw,
                                   std::uint64_t len,
                                   ofsn_status_t (*decoder)(
                                       const std::uint8_t*,
                                       std::uint64_t,
                                       std::optional<std::uint32_t>*,
                                       const ofsl::ofstd::JsonBudget&),
                                   std::optional<std::uint32_t>* out) noexcept;

ofsn_status_t buildUtf16Input(std::string_view utf8, Utf16Input* out);

std::string encodePatternForLibregexp(std::string_view utf8, bool unicodeOrSets);

bool utf16SliceToUtf8(const std::uint16_t* units,
                      std::size_t start,
                      std::size_t end,
                      std::string* out);

bool containsNul(std::string_view text) noexcept;

std::uint64_t canonicalStringJsonBytes(std::string_view text, bool* hasNul) noexcept;
std::uint64_t uint32JsonBytes(std::uint32_t value) noexcept;
std::uint64_t int32JsonBytes(std::int32_t value) noexcept;

JsonSizeMetrics measureMatchMetrics(const RegExpMatch& match) noexcept;
JsonSizeMetrics measureMatchPageMetrics(const RegExpMatchPage& page) noexcept;
JsonSizeMetrics measureSplitPageMetrics(const RegExpSplitPage& page) noexcept;

ofsn_status_t encodeMatchDto(const RegExpMatch& match,
                             std::uint64_t maxOutputBytes,
                             std::uint8_t* outBuf,
                             std::uint64_t outCap,
                             std::uint64_t* outLen) noexcept;

ofsn_status_t encodeMatchPageDto(const RegExpMatchPage& page,
                                 std::uint64_t maxOutputBytes,
                                 std::uint8_t* outBuf,
                                 std::uint64_t outCap,
                                 std::uint64_t* outLen) noexcept;

ofsn_status_t encodeSplitPageDto(const RegExpSplitPage& page,
                                 std::uint64_t maxOutputBytes,
                                 std::uint8_t* outBuf,
                                 std::uint64_t outCap,
                                 std::uint64_t* outLen) noexcept;

ofsn_status_t writeRawStringOutput(std::string_view text,
                                   std::uint8_t* outBuf,
                                   std::uint64_t outCap,
                                   std::uint64_t* outLen) noexcept;

}  // namespace detail
}  // namespace ofsl::regexp

// 公开 C ABI 不透明句柄真实定义，生命周期由注册表与 shared_ptr 管理。
struct ofsn_regexp final {
  std::mutex execMutex;
  ofsl::regexp::detail::ResolvedOptions options;
  std::string patternUtf8;
  int baseFlags = 0;
  ofsl::regexp::detail::CompiledBytecode mainCode;
  bool stickyReady = false;
  std::unique_ptr<ofsl::regexp::detail::CompiledBytecode> stickyCode;
};

namespace ofsl::regexp::detail {

// 句柄注册表操作（regexp_core.cpp）。
bool isHandleLimitReached() noexcept;
ofsn_status_t registerHandle(std::shared_ptr<ofsn_regexp> impl,
                             ofsn_regexp_t** outHandle) noexcept;
std::shared_ptr<ofsn_regexp> retainHandle(ofsn_regexp_t* handle) noexcept;
ofsn_status_t unregisterHandle(ofsn_regexp_t* handle) noexcept;
void cleanupAllHandles() noexcept;

// 共享执行辅助（regexp_operations.cpp）与正则操作实现。
std::uint32_t advanceStringIndex(const std::vector<std::uint16_t>& units,
                                 std::uint32_t len,
                                 std::uint32_t index,
                                 bool isUnicode) noexcept;

bool capturePtrToIndex(const std::uint8_t* ptr,
                       const std::uint8_t* cbufBase,
                       std::size_t utf16Len,
                       std::uint32_t* outIndex) noexcept;

RegExpOpaqueContext makeCallContext(const ResolvedOptions& options) noexcept;

ofsn_status_t runLreExec(const CompiledBytecode& code,
                         const Utf16Input& input16,
                         std::uint32_t startIndex,
                         RegExpOpaqueContext* ctx,
                         std::vector<std::uint8_t*>* capture,
                         int* outRet) noexcept;

ofsn_status_t opTest(const std::shared_ptr<ofsn_regexp>& impl,
                     std::string_view inputUtf8,
                     std::optional<std::uint32_t> startUtf16Index,
                     std::int32_t* outValue);

ofsn_status_t opExec(const std::shared_ptr<ofsn_regexp>& impl,
                     std::string_view inputUtf8,
                     std::optional<std::uint32_t> startUtf16Index,
                     std::uint8_t* outBuf,
                     std::uint64_t outCap,
                     std::uint64_t* outLen);

ofsn_status_t opMatchAll(const std::shared_ptr<ofsn_regexp>& impl,
                         std::string_view inputUtf8,
                         std::optional<std::uint32_t> startUtf16Index,
                         std::optional<std::uint32_t> maxMatches,
                         std::uint8_t* outBuf,
                         std::uint64_t outCap,
                         std::uint64_t* outLen);

ofsn_status_t opSearch(const std::shared_ptr<ofsn_regexp>& impl,
                       std::string_view inputUtf8,
                       std::int32_t* outValue);

ofsn_status_t opReplace(const std::shared_ptr<ofsn_regexp>& impl,
                        std::string_view inputUtf8,
                        std::string_view replacementUtf8,
                        bool replaceAll,
                        std::optional<std::uint32_t> startUtf16Index,
                        std::uint8_t* outBuf,
                        std::uint64_t outCap,
                        std::uint64_t* outLen);

ofsn_status_t opSplit(const std::shared_ptr<ofsn_regexp>& impl,
                      std::string_view inputUtf8,
                      std::optional<std::uint32_t> limit,
                      std::optional<std::uint32_t> startUtf16Index,
                      std::optional<std::uint32_t> maxItems,
                      std::uint8_t* outBuf,
                      std::uint64_t outCap,
                      std::uint64_t* outLen);

ofsn_status_t opEscape(std::string_view literalUtf8,
                       std::uint8_t* outBuf,
                       std::uint64_t outCap,
                       std::uint64_t* outLen);

}  // namespace ofsl::regexp::detail

#endif  // OPENFSN_OFSL_CPP_CORE_REGEXP_REGEXP_INTERNAL_HPP_
