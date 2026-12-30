// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-process-module
// WASM 不支持创建本地子进程：全部返回 NOT_SUPPORTED(-5)。
#include "../process_provider.hpp"

namespace ofsl::process::pal {

ofsn_status_t spawn(const SpawnRequest&, std::unique_ptr<Process>* output) noexcept {
  if (output) output->reset();
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t probe(std::uint32_t, bool* exists, std::uint64_t*) noexcept {
  if (exists) *exists = false;
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::process::pal
