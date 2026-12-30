// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// FIX-04 & FIX-06 安全回归测试：校验 regexp 分配 provenance 防伪造指针与代际句柄表防 UAF / 双重释放。

#include "regexp_internal.hpp"
#include "ofsn_status.h"

#include <libregexp.h>

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>
#include <string_view>

namespace {

int gFailures = 0;

void expect(bool cond, const char* msg) {
  if (!cond) {
    std::printf("FAIL[regexp_security]: %s\n", msg);
    ++gFailures;
  }
}

}  // namespace

int main() {
  using namespace ofsl::regexp;
  using namespace ofsl::regexp::detail;

  // 1. FIX-04: 校验 lre_realloc 对栈伪造指针、未登记块与尺寸溢出的安全拒绝（不得发生未校验减法解引用）
  {
    RegExpOpaqueContext ctx{};
    ctx.callHeapLimitBytes = 4096U;
    std::uint8_t stackBuf[64]{};
    void* forged = stackBuf + 32;

    void* r1 = lre_realloc(&ctx, forged, 64U);
    expect(r1 == nullptr && ctx.firstFailure == BudgetFailureKind::heap_limit,
           "伪造栈指针传入 lre_realloc 必须被 provenance 表安全拦截且不解引用头部");

    // 传入未登记指针 size=0 释放应安全忽略而不崩溃
    RegExpOpaqueContext ctx2{};
    void* r2 = lre_realloc(&ctx2, forged, 0U);
    expect(r2 == nullptr && ctx2.firstFailure == BudgetFailureKind::heap_limit,
           "伪造栈指针传入 lre_realloc(size=0) 必须被 provenance 表拦截");
    freeLreOwnedBlock(forged);
    expect(detachLreBlockFromCall(&ctx2, forged) == 0U, "未登记块 detach 必须返回 0");

    // 尺寸回绕溢出检查
    RegExpOpaqueContext ctx3{};
    void* r3 = lre_realloc(&ctx3, nullptr, (std::numeric_limits<std::size_t>::max)());
    expect(r3 == nullptr && ctx3.firstFailure == BudgetFailureKind::heap_limit,
           "size_t 上界溢出必须被 checked_add_u64 拦截");

    // 正常分配 + realloc + 释放 + 二次释放 provenance 拦截
    RegExpOpaqueContext ctx4{};
    ctx4.callHeapLimitBytes = 65536U;
    void* blk = lre_realloc(&ctx4, nullptr, 128U);
    expect(blk != nullptr && ctx4.currentCallHeapBytes > 128U, "正常 lre_realloc 分配应记账");
    std::memset(blk, 0xAB, 128U);
    void* grown = lre_realloc(&ctx4, blk, 512U);
    expect(grown != nullptr && ctx4.currentCallHeapBytes >= 512U, "正常 lre_realloc 扩容应保留前缀");
    expect(static_cast<std::uint8_t*>(grown)[0] == 0xABU, "realloc 后既有字节必须保留");
    // 旧指针若发生地址变更则已从 provenance 摘除
    if (grown != blk) {
      RegExpOpaqueContext ctx5{};
      expect(lre_realloc(&ctx5, blk, 32U) == nullptr, "已迁移的旧指针不得再次通过 provenance 校验");
    }
    expect(lre_realloc(&ctx4, grown, 0U) == nullptr && ctx4.currentCallHeapBytes == 0U, "正常释放后调用堆账归零");
    RegExpOpaqueContext ctx6{};
    expect(lre_realloc(&ctx6, grown, 0U) == nullptr && ctx6.firstFailure == BudgetFailureKind::heap_limit,
           "已释放块二次释放必须被 provenance 拦截");
  }

  // 2. FIX-06: 校验 compile / dispose / test 对 UAF、双重释放与伪造句柄的安全拦截
  {
    ofsn_regexp_t* h1 = nullptr;
    const char pat[] = "^hello";
    const char flags[] = "";
    const auto* const kJsonNull = reinterpret_cast<const std::uint8_t*>("null");
    constexpr std::uint64_t kJsonNullLen = 4ULL;
    expect(compile(pat, 6U, flags, 0U, kJsonNull, kJsonNullLen, &h1) == OFSN_OK && h1 != nullptr,
           "正常编译 regexp 句柄应成功");

    std::int32_t matched = 0;
    const char input[] = "hello world";
    expect(test(h1, input, 11U, kJsonNull, kJsonNullLen, &matched) == OFSN_OK && matched == 1,
           "有效代际句柄 test 应命中");

    expect(dispose(h1) == OFSN_OK, "首次销毁 regexp 句柄应成功");
    expect(dispose(h1) == OFSN_ERR_NOT_INITIALIZED, "双重释放旧句柄必须返回 NOT_INITIALIZED");
    expect(test(h1, input, 11U, kJsonNull, kJsonNullLen, &matched) == OFSN_ERR_NOT_INITIALIZED,
           "释放后继续使用旧句柄 (UAF) 必须返回 NOT_INITIALIZED");

    // 复用同一槽位创建新句柄，代次递增绝不与旧句柄相等
    ofsn_regexp_t* h2 = nullptr;
    expect(compile(pat, 6U, flags, 0U, kJsonNull, kJsonNullLen, &h2) == OFSN_OK && h2 != nullptr && h2 != h1,
           "槽位复用后代际句柄值必须递增变更");
    expect(test(h1, input, 11U, kJsonNull, kJsonNullLen, &matched) == OFSN_ERR_NOT_INITIALIZED,
           "槽位复用后旧句柄仍然不得访问新对象（防 ABA）");

    // 伪造裸指针句柄拦截
    int dummy = 42;
    auto* fake = reinterpret_cast<ofsn_regexp_t*>(&dummy);
    expect(test(fake, input, 11U, kJsonNull, kJsonNullLen, &matched) == OFSN_ERR_NOT_INITIALIZED,
           "伪造裸指针句柄必须被代际句柄表拒绝");
    expect(dispose(fake) == OFSN_ERR_NOT_INITIALIZED, "伪造裸指针释放必须安全拒绝");

    expect(dispose(h2) == OFSN_OK, "清理 h2");
    expect(ownerCleanup() == OFSN_OK, "ownerCleanup 应成功");
  }

  std::printf(gFailures == 0 ? "REGEXP SECURITY TESTS PASSED\n" : "REGEXP SECURITY TESTS FAILED (%d)\n", gFailures);
  return gFailures == 0 ? 0 : 1;
}
