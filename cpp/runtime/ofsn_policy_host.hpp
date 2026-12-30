// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
#pragma once
// 宿主准备态只托管真实Provider及事件租约，不保存另一份授权活性。
#include "ofsn_policy_state.hpp"
#include "../pal/filesystem/filesystem_provider.hpp"
namespace ofsl::runtime::policy {
struct PreparedHost final {
  std::vector<FileSelector> roots;
  std::vector<pal::filesystem::RootConfig> rootConfigs;
  std::shared_ptr<pal::filesystem::Provider> provider;
  bool trustedTime = false;
  std::shared_ptr<void> lifecycle;
};
ofsn_status_t prepareTrustedApplicationHost(std::string_view providerId, const Json& roots,
    PreparedHost* result) noexcept;
}
