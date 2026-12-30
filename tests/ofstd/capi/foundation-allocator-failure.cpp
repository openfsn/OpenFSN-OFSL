#include "ofsn_abi.h"
#include "ofsn_alloc.h"
#include "ofsn_random.h"

#include <cstdint>
#include <cstdio>
#include <limits>

int main() {
  int checks = 0;
  int failures = 0;
  const auto check = [&](bool condition, const char* label, const char* receipt) {
    ++checks;
    if (!condition) {
      ++failures;
      std::fprintf(stderr, "失败：%s\n", label);
    }
    if (condition && receipt != nullptr) {
      std::printf("OFSTD_RECEIPT id=%s path=direct-raw outcome=specified-negative status=0 ok=1\n", receipt);
    }
  };

  check(ofsn_version_get(nullptr) == OFSN_ERR_NULL_PTR, "ABI null output 返回 status", "foundation-allocator:null-output");
  check(ofsn_random_fill(nullptr, 1) == OFSN_ERR_NULL_PTR, "随机输入 null 返回 status", "foundation-allocator:null-random-length");
  check(ofsn_random_fill(nullptr, 0) == OFSN_OK, "空随机输入允许 null", nullptr);
  auto* allocation = ofsn_alloc(std::numeric_limits<std::uint64_t>::max());
  check(allocation == nullptr, "超大分配必须显式失败", "foundation-allocator:allocation-overflow");
  if (allocation != nullptr) ofsn_free(allocation);
  ofsn_free(nullptr);
  std::printf("FOUNDATION_CAPI_ALLOCATOR checks=%d failures=%d\n", checks, failures);
  return failures == 0 ? 0 : 1;
}
