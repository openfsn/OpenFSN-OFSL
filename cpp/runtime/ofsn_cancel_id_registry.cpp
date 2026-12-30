// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// Layer 0 协作取消令牌 ID 注册表公共 Runtime 对象编译单元（挂入 ofsl-runtime-objects.cmake，严格零 STL）。

#include "ofsn_cancel_id_registry.hpp"

namespace ofsl::runtime {

// 编译锚点：确保公共 Runtime 对象库始终实例化并校验 CancelIdTable 完整布局。
CancelIdTable* cancelIdRegistryObjectAnchor() noexcept {
  return &globalLocalCancelIdTable();
}

}  // namespace ofsl::runtime
