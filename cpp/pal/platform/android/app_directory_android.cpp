// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// Android 受管应用目录 PAL：需宿主管桥接，未接入时显式返回 OFSN_ERR_NOT_SUPPORTED。

#include "../app_directory_provider.hpp"

namespace ofsl::platform::pal {

ofsn_status_t resolvePlatformAppBaseDirectory(
    AppDirectoryKind kind, std::int32_t* outSource, char*, std::size_t,
    std::size_t* outPathLen, char* outSeparator) noexcept {
  if (outSource != nullptr) *outSource = static_cast<std::int32_t>(CapabilitySource::ANDROID);
  if (outPathLen != nullptr) *outPathLen = 0;
  if (outSeparator != nullptr) *outSeparator = '/';
  switch (kind) {
    case AppDirectoryKind::CONFIG:
    case AppDirectoryKind::DATA:
    case AppDirectoryKind::CACHE:
    case AppDirectoryKind::TEMP:
    case AppDirectoryKind::LOGS:
    case AppDirectoryKind::HOME:
    case AppDirectoryKind::DESKTOP:
    case AppDirectoryKind::DOCUMENTS:
    case AppDirectoryKind::DOWNLOADS:
    case AppDirectoryKind::PICTURES:
    case AppDirectoryKind::MUSIC:
    case AppDirectoryKind::VIDEOS:
      return OFSN_ERR_NOT_SUPPORTED;
    default:
      return OFSN_ERR_INVALID_ARG;
  }
}

}  // namespace ofsl::platform::pal
