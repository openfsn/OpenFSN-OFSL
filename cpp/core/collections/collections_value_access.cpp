#include "collections_core.h"

// @aiep ofsl-ofstd-v0-4-0-value-collections-json-plan#feature/value-contract
// @aiep ofsl-ofstd-v0-4-0-value-collections-json-plan#feature/algorithms
// @aiep ofsl-ofstd-v0-4-0-value-collections-json-plan#feature/collection-resources
// @aiep ofsl-ofstd-v0-4-0-value-collections-json-plan#feature/conformance

#include <stdexcept>

namespace ofsl::collections {

// 访问器仍经过统一构造校验，防止宿主直接组装的 typed value 绕过不变量。
Value CollectionsCore::valueClone(const Value& value) const {
  return valueCreate(value.kind, value.scalarPayload, value.bytesPayload);
}

std::int32_t CollectionsCore::valueGetKind(const Value& value) const {
  return valueCreate(value.kind, value.scalarPayload, value.bytesPayload).kind;
}

std::uint64_t CollectionsCore::valueGetScalar(const Value& value) const {
  const auto checked = valueCreate(value.kind, value.scalarPayload, value.bytesPayload);
  if (checked.kind < 1 || checked.kind > 13) {
    throw std::invalid_argument("Value does not use scalar carrier");
  }
  return checked.scalarPayload;
}

std::vector<std::uint8_t> CollectionsCore::valueCopyBytes(const Value& value) const {
  const auto checked = valueCreate(value.kind, value.scalarPayload, value.bytesPayload);
  if (checked.kind < 14) throw std::invalid_argument("Value does not use bytes carrier");
  return checked.bytesPayload;
}

}  // namespace ofsl::collections
