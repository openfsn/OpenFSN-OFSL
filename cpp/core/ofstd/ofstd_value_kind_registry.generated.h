#ifndef OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_VALUE_KIND_REGISTRY_GENERATED_H_
#define OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_VALUE_KIND_REGISTRY_GENERATED_H_

// 由 scripts/compiler/lib/type-registry.mjs 机械生成，禁止手工编辑。
// @aiep ofsl-ofstd-v0-4-0-value-collections-json-plan#feature/value-contract

#include <array>
#include <cstdint>

namespace ofsl::ofstd {

struct ValueKindDescriptor final {
  std::int32_t value;
  bool hashable;
  bool orderable;
};

inline constexpr std::array<ValueKindDescriptor, 19> kValueKindDescriptors{{
    {1, false, false},
    {2, true, true},
    {3, true, true},
    {4, true, true},
    {5, true, true},
    {6, true, true},
    {7, true, true},
    {8, true, true},
    {9, true, true},
    {10, true, true},
    {11, false, true},
    {12, false, true},
    {13, true, true},
    {14, true, true},
    {15, true, true},
    {16, false, false},
    {17, false, false},
    {18, false, false},
    {19, false, false},
}};

inline constexpr const ValueKindDescriptor* findValueKind(std::int32_t value) noexcept {
  for (const auto& descriptor : kValueKindDescriptors) {
    if (descriptor.value == value) return &descriptor;
  }
  return nullptr;
}

}  // namespace ofsl::ofstd

#endif
