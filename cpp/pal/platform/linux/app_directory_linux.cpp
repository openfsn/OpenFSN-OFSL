// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// Linux 受管应用基础目录只读 PAL：遵循 XDG Base Directory 规范解析。

#include "../app_directory_provider.hpp"

#include <cstdlib>
#include <cstring>
#include <string>

namespace ofsl::platform::pal {
namespace {

bool isSafePosixAbsolutePath(const char* value, std::size_t len) noexcept {
  if (value == nullptr || len == 0 || value[0] != '/') return false;
  for (std::size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(value[i]);
    if (c < 0x20u || c == 0x7fu) return false;
  }
  if (len == 1) return true;
  std::size_t segStart = 1;
  while (segStart <= len) {
    std::size_t segEnd = segStart;
    while (segEnd < len && value[segEnd] != '/') ++segEnd;
    const std::size_t segLen = segEnd - segStart;
    if (segLen == 0) {
      if (segEnd == len) break;
      return false;
    }
    if ((segLen == 1 && value[segStart] == '.')
        || (segLen == 2 && value[segStart] == '.' && value[segStart + 1] == '.')) {
      return false;
    }
    if (segEnd == len) break;
    segStart = segEnd + 1;
  }
  return true;
}

std::string nonEmptyAbsoluteEnv(const char* name) {
  const char* value = std::getenv(name);
  if (value == nullptr) return {};
  const std::size_t len = std::strlen(value);
  if (!isSafePosixAbsolutePath(value, len)) return {};
  std::string out(value, len);
  while (out.size() > 1 && out.back() == '/') out.pop_back();
  return out;
}

}  // namespace

ofsn_status_t resolvePlatformAppBaseDirectory(
    AppDirectoryKind kind,
    std::int32_t* outSource,
    char* outPath,
    std::size_t outCapacity,
    std::size_t* outPathLen,
    char* outSeparator) noexcept {
  if (outSource == nullptr || outPathLen == nullptr || outSeparator == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  *outSource = static_cast<std::int32_t>(CapabilitySource::LINUX);
  *outPathLen = 0;
  *outSeparator = '/';
  try {
    std::string base;
    if (kind == AppDirectoryKind::TEMP) {
      base = nonEmptyAbsoluteEnv("TMPDIR");
      if (base.empty()) base = "/tmp";
    } else if (kind == AppDirectoryKind::HOME) {
      base = nonEmptyAbsoluteEnv("HOME");
      if (base.empty()) return OFSN_ERR_NOT_SUPPORTED;
    } else {
      const char* xdgVar = nullptr;
      const char* homeSuffix = nullptr;
      switch (kind) {
        case AppDirectoryKind::CONFIG: xdgVar = "XDG_CONFIG_HOME"; homeSuffix = "/.config"; break;
        case AppDirectoryKind::DATA: xdgVar = "XDG_DATA_HOME"; homeSuffix = "/.local/share"; break;
        case AppDirectoryKind::CACHE: xdgVar = "XDG_CACHE_HOME"; homeSuffix = "/.cache"; break;
        case AppDirectoryKind::LOGS: xdgVar = "XDG_STATE_HOME"; homeSuffix = "/.local/state"; break;
        case AppDirectoryKind::DESKTOP: xdgVar = "XDG_DESKTOP_DIR"; homeSuffix = "/Desktop"; break;
        case AppDirectoryKind::DOCUMENTS: xdgVar = "XDG_DOCUMENTS_DIR"; homeSuffix = "/Documents"; break;
        case AppDirectoryKind::DOWNLOADS: xdgVar = "XDG_DOWNLOAD_DIR"; homeSuffix = "/Downloads"; break;
        case AppDirectoryKind::PICTURES: xdgVar = "XDG_PICTURES_DIR"; homeSuffix = "/Pictures"; break;
        case AppDirectoryKind::MUSIC: xdgVar = "XDG_MUSIC_DIR"; homeSuffix = "/Music"; break;
        case AppDirectoryKind::VIDEOS: xdgVar = "XDG_VIDEOS_DIR"; homeSuffix = "/Videos"; break;
        default: return OFSN_ERR_INVALID_ARG;
      }
      base = nonEmptyAbsoluteEnv(xdgVar);
      if (base.empty()) {
        const std::string home = nonEmptyAbsoluteEnv("HOME");
        if (home.empty()) return OFSN_ERR_NOT_SUPPORTED;
        base = (home == "/") ? std::string(homeSuffix) : (home + homeSuffix);
      }
    }
    while (base.size() > 1 && base.back() == '/') base.pop_back();
    *outPathLen = base.size();
    if (outPath == nullptr || outCapacity < base.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
    std::memcpy(outPath, base.data(), base.size());
    return OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
}

}  // namespace ofsl::platform::pal
