// @aiep ofsl-regexp-module-implementation-plan#feature/regexp-pcre2-integration
// Regexp 预算防线：libregexp 三回调、O(n) 模式预扫深度状态机与编译校验封装。

#include "regexp_internal.hpp"

#include "ofsn_alloc.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <libregexp.h>
#include <libunicode.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <mutex>
#include <new>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::regexp::detail {
namespace {

// 所有由 lre_realloc 分配的内存块均前置最大对齐头部，记录净载荷与含头总账。
struct alignas(std::max_align_t) LreAllocHeader final {
  std::size_t payloadSize = 0;
  std::size_t totalCharged = 0;
};

static_assert(sizeof(LreAllocHeader) % alignof(std::max_align_t) == 0,
              "LreAllocHeader 必须保持最大对齐步长，确保后续载荷对齐。");

void* payloadFromHeader(LreAllocHeader* header) noexcept {
  return static_cast<std::uint8_t*>(static_cast<void*>(header)) + sizeof(LreAllocHeader);
}

LreAllocHeader* headerFromPayloadUnchecked(void* ptr) noexcept {
  return reinterpret_cast<LreAllocHeader*>(
      static_cast<std::uint8_t*>(ptr) - sizeof(LreAllocHeader));
}

// 受 mutex 保护的活跃块 provenance 登记表（开放寻址散列表，零 STL 容器与零异常），
// 确保仅对确实由 lre_realloc 分配且尚未释放的载荷指针读取前置头部，禁止未校验指针减法。
class OwnedBlockRegistry final {
public:
  struct Slot final {
    const void* payload = nullptr;
    std::uint8_t state = 0U;  // 0=空槽, 1=活跃, 2=墓碑
  };

  ~OwnedBlockRegistry() noexcept {
    if (slots_ != nullptr) {
      ofsn_free(slots_);
      slots_ = nullptr;
    }
  }

  bool contains(const void* payload) noexcept {
    if (payload == nullptr) return false;
    std::lock_guard<std::mutex> lock(mutex_);
    return findSlotIndex(payload) != kInvalidSlot;
  }

  bool insert(const void* payload) noexcept {
    if (payload == nullptr) return false;
    std::lock_guard<std::mutex> lock(mutex_);
    if (!ensureCapacity()) return false;
    const std::size_t idx = findInsertSlot(slots_, capacity_, payload);
    if (slots_[idx].state == 1U) return false;
    if (slots_[idx].state == 0U) ++usedCount_;
    slots_[idx].payload = payload;
    slots_[idx].state = 1U;
    ++liveCount_;
    return true;
  }

  bool erase(const void* payload) noexcept {
    if (payload == nullptr) return false;
    std::lock_guard<std::mutex> lock(mutex_);
    const std::size_t idx = findSlotIndex(payload);
    if (idx == kInvalidSlot) return false;
    slots_[idx].payload = nullptr;
    slots_[idx].state = 2U;
    --liveCount_;
    return true;
  }

  bool replace(const void* oldPayload, const void* newPayload) noexcept {
    if (oldPayload == nullptr || newPayload == nullptr) return false;
    std::lock_guard<std::mutex> lock(mutex_);
    const std::size_t oldIdx = findSlotIndex(oldPayload);
    if (oldIdx == kInvalidSlot) return false;
    if (oldPayload == newPayload) return true;
    slots_[oldIdx].payload = nullptr;
    slots_[oldIdx].state = 2U;
    --liveCount_;
    if (!ensureCapacity()) {
      // 回滚旧槽位记录以维持登记一致性
      slots_[oldIdx].payload = oldPayload;
      slots_[oldIdx].state = 1U;
      ++liveCount_;
      return false;
    }
    const std::size_t newIdx = findInsertSlot(slots_, capacity_, newPayload);
    if (slots_[newIdx].state == 0U) ++usedCount_;
    slots_[newIdx].payload = newPayload;
    slots_[newIdx].state = 1U;
    ++liveCount_;
    return true;
  }

private:
  static constexpr std::size_t kInvalidSlot = (std::numeric_limits<std::size_t>::max)();

  static std::size_t hashPtr(const void* ptr) noexcept {
    auto v = reinterpret_cast<std::uintptr_t>(ptr);
    v ^= v >> 16;
    v *= static_cast<std::uintptr_t>(0x9e3779b9U);
    v ^= v >> 13;
    return static_cast<std::size_t>(v);
  }

  static std::size_t findInsertSlot(const Slot* table, std::size_t cap, const void* payload) noexcept {
    const std::size_t mask = cap - 1U;
    std::size_t idx = hashPtr(payload) & mask;
    std::size_t firstTombstone = kInvalidSlot;
    for (std::size_t probe = 0U; probe < cap; ++probe) {
      const Slot& s = table[idx];
      if (s.state == 0U) {
        return firstTombstone != kInvalidSlot ? firstTombstone : idx;
      }
      if (s.state == 1U && s.payload == payload) {
        return idx;
      }
      if (s.state == 2U && firstTombstone == kInvalidSlot) {
        firstTombstone = idx;
      }
      idx = (idx + 1U) & mask;
    }
    return firstTombstone != kInvalidSlot ? firstTombstone : 0U;
  }

  std::size_t findSlotIndex(const void* payload) const noexcept {
    if (slots_ == nullptr || capacity_ == 0U || liveCount_ == 0U) return kInvalidSlot;
    const std::size_t mask = capacity_ - 1U;
    std::size_t idx = hashPtr(payload) & mask;
    for (std::size_t probe = 0U; probe < capacity_; ++probe) {
      const Slot& s = slots_[idx];
      if (s.state == 0U) return kInvalidSlot;
      if (s.state == 1U && s.payload == payload) return idx;
      idx = (idx + 1U) & mask;
    }
    return kInvalidSlot;
  }

  bool ensureCapacity() noexcept {
    if (slots_ == nullptr) {
      return rehash(64U);
    }
    // 当活跃+墓碑超过容量的 62.5% 时重哈希，保持探查长度有界
    if ((usedCount_ + 1U) * 8U <= capacity_ * 5U) {
      return true;
    }
    const std::size_t nextCap = (liveCount_ * 4U <= capacity_) ? capacity_ : (capacity_ * 2U);
    if (nextCap < capacity_ || nextCap > (std::numeric_limits<std::size_t>::max)() / sizeof(Slot)) {
      return false;
    }
    return rehash(nextCap);
  }

  bool rehash(std::size_t newCap) noexcept {
    std::uint64_t allocBytes = 0U;
    if (!ofsl::runtime::l0::checked_mul_u64(
            static_cast<std::uint64_t>(newCap),
            static_cast<std::uint64_t>(sizeof(Slot)),
            &allocBytes)) {
      return false;
    }
    if (allocBytes > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())) {
      return false;
    }
    auto* const fresh = static_cast<Slot*>(ofsn_malloc(static_cast<std::size_t>(allocBytes)));
    if (fresh == nullptr) return false;
    for (std::size_t i = 0U; i < newCap; ++i) {
      fresh[i].payload = nullptr;
      fresh[i].state = 0U;
    }
    if (slots_ != nullptr) {
      for (std::size_t i = 0U; i < capacity_; ++i) {
        if (slots_[i].state == 1U && slots_[i].payload != nullptr) {
          const std::size_t dst = findInsertSlot(fresh, newCap, slots_[i].payload);
          fresh[dst].payload = slots_[i].payload;
          fresh[dst].state = 1U;
        }
      }
      ofsn_free(slots_);
    }
    slots_ = fresh;
    capacity_ = newCap;
    usedCount_ = liveCount_;
    return true;
  }

  std::mutex mutex_;
  Slot* slots_ = nullptr;
  std::size_t capacity_ = 0U;
  std::size_t liveCount_ = 0U;
  std::size_t usedCount_ = 0U;
};

OwnedBlockRegistry& ownedBlocks() noexcept {
  static OwnedBlockRegistry instance;
  return instance;
}

// 依据首个资源失败原因映射到公开 OFSL 状态码。
ofsn_status_t statusFromBudgetFailure(BudgetFailureKind kind) noexcept {
  switch (kind) {
    case BudgetFailureKind::depth_limit:
      return OFSN_REGEXP_ERR_DEPTH_LIMIT_EXCEEDED;
    case BudgetFailureKind::match_limit:
      return OFSN_REGEXP_ERR_MATCH_LIMIT_EXCEEDED;
    case BudgetFailureKind::heap_limit:
      return OFSN_REGEXP_ERR_HEAP_LIMIT_EXCEEDED;
    case BudgetFailureKind::resource_exhausted:
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    case BudgetFailureKind::none:
      return OFSN_ERR_INTERNAL;
  }
  return OFSN_ERR_INTERNAL;
}

// 从字节偏移处向前跳过 1 个合法 UTF-8 码点（按首字节确定序列宽度并防越界）。
std::size_t advanceOneUtf8CodePoint(std::string_view text, std::size_t pos) noexcept {
  if (pos >= text.size()) return text.size();
  const auto lead = static_cast<std::uint8_t>(text[pos]);
  std::size_t width = 1U;
  if ((lead & 0x80U) == 0U) {
    width = 1U;
  } else if ((lead & 0xE0U) == 0xC0U) {
    width = 2U;
  } else if ((lead & 0xF0U) == 0xE0U) {
    width = 3U;
  } else if ((lead & 0xF8U) == 0xF0U) {
    width = 4U;
  }
  const std::size_t next = pos + width;
  return next <= text.size() ? next : text.size();
}

// 在同一入口栈帧中采样真实栈指针并调用上游 lre_compile。
#if defined(_MSC_VER)
__declspec(noinline)
#elif defined(__GNUC__) || defined(__clang__)
__attribute__((noinline))
#endif
std::uint8_t* invokeLreCompile(int* outLen,
                               char* errorBuf,
                               int errorBufSize,
                               const char* encodedPattern,
                               std::size_t encodedLen,
                               int lreFlags,
                               RegExpOpaqueContext* ctx) noexcept {
  volatile std::uint8_t entryAnchor = 0;
  ctx->entryStackPtr = reinterpret_cast<std::uintptr_t>(const_cast<const std::uint8_t*>(&entryAnchor));
  return lre_compile(outLen, errorBuf, errorBufSize, encodedPattern, encodedLen, lreFlags, ctx);
}

// 按 Spec 0001 / 0002 有界读取并验证具名捕获组表（严格匹配 captureCount - 1 条且末端吻合）。
bool parseValidatedGroupNames(const std::uint8_t* bc,
                              int bcLen,
                              std::uint32_t captureCount,
                              int compiledFlags,
                              std::vector<std::string>* outNames) {
  const std::uint32_t explicitCount = captureCount - 1U;
  outNames->clear();
  if ((compiledFlags & LRE_FLAG_NAMED_GROUPS) == 0) {
    outNames->assign(explicitCount, std::string{});
    return true;
  }

  const char* const rawBase = reinterpret_cast<const char*>(bc);
  const char* const rawEnd = rawBase + static_cast<std::size_t>(bcLen);
  const char* cursor = lre_get_groupnames(bc);
  if (cursor == nullptr || cursor < rawBase || cursor > rawEnd) {
    return false;
  }

  outNames->reserve(explicitCount);
  for (std::uint32_t idx = 0; idx < explicitCount; ++idx) {
    if (cursor >= rawEnd) return false;
    const auto remaining = static_cast<std::size_t>(rawEnd - cursor);
    const void* nulVoid = std::memchr(cursor, '\0', remaining);
    if (nulVoid == nullptr) return false;
    const char* const nulPos = static_cast<const char*>(nulVoid);
    const auto nameLen = static_cast<std::size_t>(nulPos - cursor);
    if (nameLen > remaining || remaining - nameLen < static_cast<std::size_t>(LRE_GROUP_NAME_TRAILER_LEN)) {
      return false;
    }
    outNames->emplace_back(cursor, nameLen);
    cursor += nameLen + static_cast<std::size_t>(LRE_GROUP_NAME_TRAILER_LEN);
  }
  return cursor == rawEnd;
}

}  // namespace

void freeLreOwnedBlock(void* ptr) noexcept {
  if (ptr == nullptr) return;
  // 必须先校验 provenance 再计算前置头地址并释放，防伪造指针或双重释放
  if (!ownedBlocks().erase(ptr)) return;
  ofsn_free(headerFromPayloadUnchecked(ptr));
}

std::size_t detachLreBlockFromCall(RegExpOpaqueContext* ctx, void* ptr) noexcept {
  if (ptr == nullptr || !ownedBlocks().contains(ptr)) return 0U;
  const LreAllocHeader* const header = headerFromPayloadUnchecked(ptr);
  const std::size_t total = header->totalCharged;
  if (ctx != nullptr) {
    std::uint64_t nextHeap = 0U;
    if (ofsl::runtime::l0::checked_sub_u64(
            ctx->currentCallHeapBytes, static_cast<std::uint64_t>(total), &nextHeap)) {
      ctx->currentCallHeapBytes = nextHeap;
    } else {
      ctx->currentCallHeapBytes = 0U;
    }
  }
  return total;
}

ofsn_status_t prescanPatternDepth(std::string_view patternUtf8,
                                  bool unicodeSets,
                                  std::uint32_t depthLimit) noexcept {
  std::uint32_t parenDepth = 0;
  std::uint32_t classDepth = 0;
  bool inQString = false;
  std::uint32_t qBraceDepth = 0;

  std::size_t i = 0;
  const std::size_t len = patternUtf8.size();
  while (i < len) {
    const char ch = patternUtf8[i];
    if (inQString) {
      if (ch == '\\') {
        // 识别 \q{...} 内部嵌套的 \u{...}，防止其 '}' 提前退出 inQString。
        if (i + 2U < len && patternUtf8[i + 1U] == 'u' && patternUtf8[i + 2U] == '{') {
          ++qBraceDepth;
          i += 3U;
        } else {
          i = (i + 1U < len) ? advanceOneUtf8CodePoint(patternUtf8, i + 1U) : len;
        }
      } else if (ch == '}') {
        if (qBraceDepth > 0U) {
          --qBraceDepth;
        } else {
          inQString = false;
        }
        ++i;
      } else {
        ++i;
      }
      continue;
    }

    if (classDepth > 0) {
      if (ch == '\\') {
        // v 模式下 \q{...} 优先级高于普通转义，内部 ']' 不关闭外层字符类。
        if (unicodeSets && i + 2U < len && patternUtf8[i + 1U] == 'q' && patternUtf8[i + 2U] == '{') {
          inQString = true;
          i += 3U;
        } else {
          i = (i + 1U < len) ? advanceOneUtf8CodePoint(patternUtf8, i + 1U) : len;
        }
      } else if (ch == '[') {
        if (unicodeSets) {
          ++classDepth;
          if (parenDepth + classDepth > depthLimit) {
            return OFSN_REGEXP_ERR_DEPTH_LIMIT_EXCEEDED;
          }
        }
        ++i;
      } else if (ch == ']') {
        --classDepth;
        ++i;
      } else {
        ++i;
      }
      continue;
    }

    // 外层上下文。
    if (ch == '\\') {
      i = (i + 1U < len) ? advanceOneUtf8CodePoint(patternUtf8, i + 1U) : len;
    } else if (ch == '(') {
      ++parenDepth;
      if (parenDepth + classDepth > depthLimit) {
        return OFSN_REGEXP_ERR_DEPTH_LIMIT_EXCEEDED;
      }
      ++i;
    } else if (ch == ')') {
      if (parenDepth > 0U) {
        --parenDepth;
      }
      ++i;
    } else if (ch == '[') {
      classDepth = 1U;
      if (parenDepth + classDepth > depthLimit) {
        return OFSN_REGEXP_ERR_DEPTH_LIMIT_EXCEEDED;
      }
      ++i;
    } else {
      ++i;
    }
  }
  return OFSN_OK;
}

ofsn_status_t compileBytecode(std::string_view patternUtf8,
                              int lreFlags,
                              const ResolvedOptions& options,
                              CompiledBytecode* outCode) noexcept {
  if (outCode == nullptr) return OFSN_ERR_NULL_PTR;
  outCode->reset();

  if (patternUtf8.size() > kMaxPatternUtf8Bytes) {
    return OFSN_REGEXP_ERR_INVALID_PATTERN;
  }

  const bool unicodeSets = (lreFlags & LRE_FLAG_UNICODE_SETS) != 0;
  const bool unicodeOrSets = (lreFlags & (LRE_FLAG_UNICODE | LRE_FLAG_UNICODE_SETS)) != 0;

  const auto prescanStatus = prescanPatternDepth(patternUtf8, unicodeSets, options.depthLimit);
  if (prescanStatus != OFSN_OK) {
    return prescanStatus;
  }

  std::string encodedPattern;
  try {
    encodedPattern = encodePatternForLibregexp(patternUtf8, unicodeOrSets);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }

  RegExpOpaqueContext ctx{};
  ctx.depthLimit = options.depthLimit;
  ctx.matchRemaining = options.matchLimit;
  ctx.callHeapLimitBytes = options.heapLimitKiB * 1024ULL;

  int bcLen = 0;
  char errorMsg[128] = {};
  std::uint8_t* const bc = invokeLreCompile(
      &bcLen, errorMsg, static_cast<int>(sizeof(errorMsg)),
      encodedPattern.c_str(), encodedPattern.size(), lreFlags, &ctx);

  // Spec 0001：不论编译是否返回非空指针，均先检查资源/预算首个失败原因并配对清理。
  if (ctx.firstFailure != BudgetFailureKind::none) {
    if (bc != nullptr) {
      freeLreOwnedBlock(bc);
    }
    return statusFromBudgetFailure(ctx.firstFailure);
  }

  if (bc == nullptr) {
    return OFSN_REGEXP_ERR_INVALID_PATTERN;
  }

  if (bcLen <= 0 || lre_check_bytecode(bc, bcLen) != 0) {
    freeLreOwnedBlock(bc);
    return OFSN_ERR_INTERNAL;
  }

  const int captureCount = lre_get_capture_count(bc);
  const int allocCount = lre_get_alloc_count(bc);
  const int compiledFlags = lre_get_flags(bc);
  if (captureCount < 1 || allocCount < captureCount * 2) {
    freeLreOwnedBlock(bc);
    return OFSN_ERR_INTERNAL;
  }

  std::vector<std::string> groupNames;
  bool parsedOk = false;
  try {
    parsedOk = parseValidatedGroupNames(
        bc, bcLen, static_cast<std::uint32_t>(captureCount), compiledFlags, &groupNames);
  } catch (const std::bad_alloc&) {
    freeLreOwnedBlock(bc);
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    freeLreOwnedBlock(bc);
    return OFSN_ERR_INTERNAL;
  }

  if (!parsedOk) {
    freeLreOwnedBlock(bc);
    return OFSN_ERR_INTERNAL;
  }

  // 将已保留字节码从当前调用级账目移交至句柄持有账目。
  static_cast<void>(detachLreBlockFromCall(&ctx, bc));

  outCode->data = bc;
  outCode->length = bcLen;
  outCode->captureCount = static_cast<std::uint32_t>(captureCount);
  outCode->allocCount = static_cast<std::uint32_t>(allocCount);
  outCode->lreFlags = compiledFlags;
  outCode->hasNamedGroups = (compiledFlags & LRE_FLAG_NAMED_GROUPS) != 0;
  outCode->groupNames = std::move(groupNames);
  return OFSN_OK;
}

ofsn_status_t mapLreExecFailure(int lreRet,
                                const RegExpOpaqueContext& ctx) noexcept {
  if (ctx.firstFailure != BudgetFailureKind::none) {
    return statusFromBudgetFailure(ctx.firstFailure);
  }
  switch (lreRet) {
    case LRE_RET_TIMEOUT:
      return OFSN_REGEXP_ERR_MATCH_LIMIT_EXCEEDED;
    case LRE_RET_MEMORY_ERROR:
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    case LRE_RET_BYTECODE_ERROR:
    default:
      return OFSN_ERR_INTERNAL;
  }
}

}  // namespace ofsl::regexp::detail

// 以下 3 个 extern "C" 回调供静态库 ofsl_libregexp 直接链接（签名严格匹配 libregexp.h）。
extern "C" {

#if defined(_MSC_VER)
__declspec(noinline)
#elif defined(__GNUC__) || defined(__clang__)
__attribute__((noinline))
#endif
bool lre_check_stack_overflow(void* opaque, size_t alloca_size) {
  auto* const ctx = static_cast<ofsl::regexp::detail::RegExpOpaqueContext*>(opaque);
  if (ctx == nullptr || ctx->entryStackPtr == 0U) return false;

  volatile std::uint8_t currentAnchor = 0;
  const auto currentPtr = reinterpret_cast<std::uintptr_t>(const_cast<const std::uint8_t*>(&currentAnchor));
  const std::uintptr_t diff = currentPtr >= ctx->entryStackPtr
      ? (currentPtr - ctx->entryStackPtr)
      : (ctx->entryStackPtr - currentPtr);

  constexpr std::size_t kSoftCap = ofsl::regexp::detail::kStackSoftCapBytes;
  if (alloca_size > kSoftCap || diff > static_cast<std::uintptr_t>(kSoftCap - alloca_size)) {
    ctx->recordFailure(ofsl::regexp::detail::BudgetFailureKind::depth_limit);
    return true;
  }
  return false;
}

int lre_check_timeout(void* opaque) {
  auto* const ctx = static_cast<ofsl::regexp::detail::RegExpOpaqueContext*>(opaque);
  if (ctx == nullptr) return 0;
  if (!ctx->chargeMatchSteps(ofsl::regexp::detail::kTimeoutPollStepCost)) {
    return 1;
  }
  return 0;
}

void* lre_realloc(void* opaque, void* ptr, size_t size) {
  auto* const ctx = static_cast<ofsl::regexp::detail::RegExpOpaqueContext*>(opaque);
  constexpr std::size_t kHeaderSize = sizeof(ofsl::regexp::detail::LreAllocHeader);

  if (size == 0U) {
    if (ptr == nullptr) return nullptr;
    if (!ofsl::regexp::detail::ownedBlocks().erase(ptr)) {
      if (ctx != nullptr) {
        ctx->recordFailure(ofsl::regexp::detail::BudgetFailureKind::heap_limit);
      }
      return nullptr;
    }
    auto* const oldHeader = ofsl::regexp::detail::headerFromPayloadUnchecked(ptr);
    const std::size_t oldTotal = oldHeader->totalCharged;
    if (ctx != nullptr) {
      std::uint64_t nextHeap = 0U;
      if (ofsl::runtime::l0::checked_sub_u64(
              ctx->currentCallHeapBytes, static_cast<std::uint64_t>(oldTotal), &nextHeap)) {
        ctx->currentCallHeapBytes = nextHeap;
      } else {
        ctx->currentCallHeapBytes = 0U;
      }
    }
    ofsn_free(oldHeader);
    return nullptr;
  }

  std::uint64_t newTotalU64 = 0U;
  if (!ofsl::runtime::l0::checked_add_u64(
          static_cast<std::uint64_t>(kHeaderSize),
          static_cast<std::uint64_t>(size),
          &newTotalU64)
      || newTotalU64 > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())) {
    if (ctx != nullptr) {
      ctx->recordFailure(ofsl::regexp::detail::BudgetFailureKind::heap_limit);
    }
    return nullptr;
  }

  const auto newTotal = static_cast<std::size_t>(newTotalU64);
  ofsl::regexp::detail::LreAllocHeader* oldHeader = nullptr;
  std::size_t oldTotal = 0U;

  if (ptr != nullptr) {
    if (!ofsl::regexp::detail::ownedBlocks().contains(ptr)) {
      if (ctx != nullptr) {
        ctx->recordFailure(ofsl::regexp::detail::BudgetFailureKind::heap_limit);
      }
      return nullptr;
    }
    oldHeader = ofsl::regexp::detail::headerFromPayloadUnchecked(ptr);
    oldTotal = oldHeader->totalCharged;
    if (newTotal == oldTotal) {
      oldHeader->payloadSize = size;
      return ptr;
    }
  }

  if (ctx != nullptr && newTotal > oldTotal) {
    std::uint64_t netIncrease = 0U;
    std::uint64_t projectedHeap = 0U;
    if (!ofsl::runtime::l0::checked_sub_u64(newTotalU64, static_cast<std::uint64_t>(oldTotal), &netIncrease)
        || !ofsl::runtime::l0::checked_add_u64(ctx->currentCallHeapBytes, netIncrease, &projectedHeap)
        || projectedHeap > ctx->callHeapLimitBytes) {
      ctx->recordFailure(ofsl::regexp::detail::BudgetFailureKind::heap_limit);
      return nullptr;
    }
  }

  if (oldHeader == nullptr) {
    void* const rawNew = ofsn_malloc(newTotal);
    if (rawNew == nullptr) {
      if (ctx != nullptr) {
        ctx->recordFailure(ofsl::regexp::detail::BudgetFailureKind::resource_exhausted);
      }
      return nullptr;
    }
    auto* const newHeader = new (rawNew) ofsl::regexp::detail::LreAllocHeader();
    newHeader->payloadSize = size;
    newHeader->totalCharged = newTotal;
    void* const newPayload = ofsl::regexp::detail::payloadFromHeader(newHeader);
    if (!ofsl::regexp::detail::ownedBlocks().insert(newPayload)) {
      ofsn_free(rawNew);
      if (ctx != nullptr) {
        ctx->recordFailure(ofsl::regexp::detail::BudgetFailureKind::resource_exhausted);
      }
      return nullptr;
    }
    if (ctx != nullptr) {
      std::uint64_t nextHeap = 0U;
      if (ofsl::runtime::l0::checked_add_u64(ctx->currentCallHeapBytes, newTotalU64, &nextHeap)) {
        ctx->currentCallHeapBytes = nextHeap;
      } else {
        ctx->currentCallHeapBytes = ctx->callHeapLimitBytes;
      }
    }
    return newPayload;
  }

  void* const rawRealloc = ofsn_realloc(oldHeader, newTotal);
  if (rawRealloc == nullptr) {
    if (ctx != nullptr) {
      ctx->recordFailure(ofsl::regexp::detail::BudgetFailureKind::resource_exhausted);
    }
    return nullptr;
  }
  auto* const newHeader = static_cast<ofsl::regexp::detail::LreAllocHeader*>(rawRealloc);
  newHeader->payloadSize = size;
  newHeader->totalCharged = newTotal;
  void* const newPayload = ofsl::regexp::detail::payloadFromHeader(newHeader);
  if (!ofsl::regexp::detail::ownedBlocks().replace(ptr, newPayload)) {
    // 登记表更新失败时不得泄漏新块：从调用账目扣减旧块并释放后返回失败
    if (ctx != nullptr) {
      std::uint64_t nextHeap = 0U;
      if (ofsl::runtime::l0::checked_sub_u64(
              ctx->currentCallHeapBytes, static_cast<std::uint64_t>(oldTotal), &nextHeap)) {
        ctx->currentCallHeapBytes = nextHeap;
      } else {
        ctx->currentCallHeapBytes = 0U;
      }
      ctx->recordFailure(ofsl::regexp::detail::BudgetFailureKind::resource_exhausted);
    }
    ofsn_free(rawRealloc);
    return nullptr;
  }

  if (ctx != nullptr) {
    std::uint64_t baseHeap = 0U;
    std::uint64_t nextHeap = 0U;
    if (!ofsl::runtime::l0::checked_sub_u64(
            ctx->currentCallHeapBytes, static_cast<std::uint64_t>(oldTotal), &baseHeap)) {
      baseHeap = 0U;
    }
    if (ofsl::runtime::l0::checked_add_u64(baseHeap, newTotalU64, &nextHeap)) {
      ctx->currentCallHeapBytes = nextHeap;
    } else {
      ctx->currentCallHeapBytes = ctx->callHeapLimitBytes;
    }
  }
  return newPayload;
}

}  // extern "C"
