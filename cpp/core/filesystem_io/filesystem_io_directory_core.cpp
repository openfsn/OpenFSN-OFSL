// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// Legacy URI 路径的受管目录创建与内存目录表（零 STL findings 实现）。

#include "filesystem_io_core.h"

#include "../../c_api/ofsn_filesystem_io.h"
#include "../../runtime/ofsn_status.h"

#include <cctype>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <mutex>
#include <new>
#include <system_error>
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace ofsl::filesystem_io {
namespace {

struct DirNode final {
  const FilesystemCore* owner = nullptr;
  char* uri = nullptr;
  std::size_t len = 0;
  DirNode* next = nullptr;
};

std::mutex& dirStoreMutex() noexcept {
  static std::mutex m;
  return m;
}

DirNode*& dirStoreHead() noexcept {
  static DirNode* head = nullptr;
  return head;
}

bool startsWith(const char* data, std::size_t len, const char* prefix, std::size_t prefixLen) noexcept {
  return len >= prefixLen && std::memcmp(data, prefix, prefixLen) == 0;
}

bool equalsLit(const char* data, std::size_t len, const char* lit) noexcept {
  const std::size_t litLen = std::strlen(lit);
  return len == litLen && std::memcmp(data, lit, litLen) == 0;
}

bool isReservedSegment(const char* seg, std::size_t len) noexcept {
  std::size_t stemLen = 0;
  while (stemLen < len && seg[stemLen] != '.') ++stemLen;
  if (stemLen < 3 || stemLen > 4) return false;
  char upper[5]{};
  for (std::size_t i = 0; i < stemLen; ++i) {
    upper[i] = static_cast<char>(std::toupper(static_cast<unsigned char>(seg[i])));
  }
  upper[stemLen] = '\0';
  if (stemLen == 3) {
    return std::strcmp(upper, "CON") == 0 || std::strcmp(upper, "PRN") == 0
        || std::strcmp(upper, "AUX") == 0 || std::strcmp(upper, "NUL") == 0;
  }
  if ((std::memcmp(upper, "COM", 3) == 0 || std::memcmp(upper, "LPT", 3) == 0)
      && upper[3] >= '1' && upper[3] <= '9') {
    return true;
  }
  return false;
}

bool validateCanonicalUriNoexcept(const char* uri, std::size_t len, std::size_t* pathStartOut) noexcept {
  if (uri == nullptr || len == 0) return false;
  std::size_t prefixLen = 0;
  if (startsWith(uri, len, "datafile://", 11)) prefixLen = 11;
  else if (startsWith(uri, len, "appfile://", 10)) prefixLen = 10;
  else if (startsWith(uri, len, "osfile://", 9)) prefixLen = 9;
  else return false;

  if (len <= prefixLen) return false;
  const char* path = uri + prefixLen;
  const std::size_t pathLen = len - prefixLen;
  if (path[0] == '/' || path[pathLen - 1] == '/') return false;

  for (std::size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(uri[i]);
    if (c == '\0' || c == '\\') return false;
    if (i + 1 < len && uri[i] == '.' && uri[i + 1] == '.') return false;
  }
  for (std::size_t i = 0; i < pathLen; ++i) {
    const char c = path[i];
    if (c == '?' || c == '#' || c == ':' || c == '%') return false;
    if (i + 1 < pathLen && c == '/' && path[i + 1] == '/') return false;
  }
  std::size_t segStart = 0;
  while (segStart <= pathLen) {
    std::size_t segEnd = segStart;
    while (segEnd < pathLen && path[segEnd] != '/') ++segEnd;
    const std::size_t segLen = segEnd - segStart;
    if (segLen == 0 || equalsLit(path + segStart, segLen, ".")
        || equalsLit(path + segStart, segLen, "..")
        || isReservedSegment(path + segStart, segLen)) {
      return false;
    }
    if (segEnd == pathLen) break;
    segStart = segEnd + 1;
  }
  if (pathStartOut != nullptr) *pathStartOut = prefixLen;
  return true;
}

bool hasDirLocked(const FilesystemCore* owner, const char* uri, std::size_t len) noexcept {
  for (DirNode* cur = dirStoreHead(); cur != nullptr; cur = cur->next) {
    if (cur->owner == owner && cur->len == len && std::memcmp(cur->uri, uri, len) == 0) {
      return true;
    }
  }
  return false;
}

bool hasAnyChildDirLocked(const FilesystemCore* owner, const char* uri, std::size_t len) noexcept {
  for (DirNode* cur = dirStoreHead(); cur != nullptr; cur = cur->next) {
    if (cur->owner == owner && cur->len > len
        && std::memcmp(cur->uri, uri, len) == 0 && cur->uri[len] == '/') {
      return true;
    }
  }
  return false;
}

bool addDirLocked(const FilesystemCore* owner, const char* uri, std::size_t len) noexcept {
  if (hasDirLocked(owner, uri, len)) return true;
  auto* node = new (std::nothrow) DirNode{};
  if (node == nullptr) return false;
  char* copy = new (std::nothrow) char[len + 1];
  if (copy == nullptr) {
    delete node;
    return false;
  }
  std::memcpy(copy, uri, len);
  copy[len] = '\0';
  node->owner = owner;
  node->uri = copy;
  node->len = len;
  node->next = dirStoreHead();
  dirStoreHead() = node;
  return true;
}

bool pathWithinNoexcept(const std::filesystem::path& child, const std::filesystem::path& parent) noexcept {
  auto cIt = child.begin();
  auto pIt = parent.begin();
  for (; pIt != parent.end(); ++pIt, ++cIt) {
    if (cIt == child.end() || *cIt != *pIt) return false;
  }
  return true;
}

int createProviderDirectory(const char* uri, std::size_t len, bool recursive) noexcept {
  constexpr const char* kSmoke = "osfile://provider-smoke";
  constexpr std::size_t kSmokeLen = 23;
  const bool isExactRoot = (len == kSmokeLen && std::memcmp(uri, kSmoke, kSmokeLen) == 0);
  const bool isUnderRoot = (len > kSmokeLen && std::memcmp(uri, kSmoke, kSmokeLen) == 0 && uri[kSmokeLen] == '/');
  if (!isExactRoot && !isUnderRoot) return OFSN_ERR_INVALID_ARG;

  // 安全读取环境变量，避免 MSVC /sdl 下 std::getenv 触发 C4996，同时保持零 STL 容器依赖。
#ifdef _WIN32
  wchar_t rootEnvBuf[4096]{};
  const DWORD envLen = GetEnvironmentVariableW(
      L"OFSL_FILESYSTEM_PROVIDER_ROOT",
      rootEnvBuf,
      static_cast<DWORD>(sizeof(rootEnvBuf) / sizeof(rootEnvBuf[0])));
  if (envLen == 0 || envLen >= sizeof(rootEnvBuf) / sizeof(rootEnvBuf[0])) return OFSN_ERR_INVALID_ARG;
  const std::filesystem::path rawProviderRoot(rootEnvBuf);
#else
  const char* rootEnv = std::getenv("OFSL_FILESYSTEM_PROVIDER_ROOT");
  if (rootEnv == nullptr || rootEnv[0] == '\0') return OFSN_ERR_INVALID_ARG;
  const std::filesystem::path rawProviderRoot(rootEnv);
#endif

  std::error_code ec;
  const auto cwd = std::filesystem::current_path(ec);
  if (ec) return OFSN_ERR_INVALID_ARG;
  const auto repoTemp = std::filesystem::weakly_canonical(cwd / "temp", ec);
  if (ec) return OFSN_ERR_INVALID_ARG;
  const auto providerRoot = std::filesystem::weakly_canonical(rawProviderRoot, ec);
  if (ec || !pathWithinNoexcept(providerRoot, repoTemp)) return OFSN_ERR_INVALID_ARG;
  if (!std::filesystem::exists(providerRoot, ec) || ec
      || !std::filesystem::is_directory(providerRoot, ec) || ec) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (isExactRoot) {
    return recursive ? OFSN_OK : OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS;
  }

  const char* rel = uri + kSmokeLen + 1;
  const std::size_t relLen = len - (kSmokeLen + 1);
  std::filesystem::path current = providerRoot;
  std::size_t segStart = 0;
  while (segStart < relLen) {
    std::size_t segEnd = segStart;
    while (segEnd < relLen && rel[segEnd] != '/') ++segEnd;
    const bool isLeaf = (segEnd == relLen);
    char segBuf[512]{};
    const std::size_t segLen = segEnd - segStart;
    if (segLen == 0 || segLen >= sizeof(segBuf)) return OFSN_ERR_INVALID_ARG;
    std::memcpy(segBuf, rel + segStart, segLen);
    segBuf[segLen] = '\0';

    current /= segBuf;
    const auto normalized = current.lexically_normal();
    if (!pathWithinNoexcept(normalized, providerRoot)) return OFSN_ERR_PERMISSION_DENIED;
    const auto symStatus = std::filesystem::symlink_status(normalized, ec);
    const bool entryExists = (symStatus.type() != std::filesystem::file_type::not_found);
    if (ec && entryExists) return OFSN_ERR_INVALID_ARG;
    ec.clear();
    if (entryExists) {
      if (std::filesystem::is_symlink(symStatus)
#if defined(_MSC_VER)
          || symStatus.type() == std::filesystem::file_type::junction
#endif
      ) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
#ifdef _WIN32
      const DWORD attrs = GetFileAttributesW(normalized.c_str());
      if (attrs != INVALID_FILE_ATTRIBUTES && (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
#endif
    }

    if (!isLeaf) {
      if (entryExists) {
        if (!std::filesystem::is_directory(symStatus)) return OFSN_ERR_INVALID_ARG;
      } else {
        if (!recursive) return OFSN_FILESYSTEM_IO_ERR_NOT_FOUND;
        const bool created = std::filesystem::create_directory(normalized, ec);
        if (ec || !created) return OFSN_ERR_INVALID_ARG;
      }
      const auto canon = std::filesystem::weakly_canonical(normalized, ec);
      if (ec || !pathWithinNoexcept(canon, providerRoot)) return OFSN_ERR_PERMISSION_DENIED;
      segStart = segEnd + 1;
      continue;
    }

    if (entryExists) {
      if (std::filesystem::is_directory(symStatus)) {
        return recursive ? OFSN_OK : OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS;
      }
      return OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS;
    }
    const bool created = std::filesystem::create_directory(normalized, ec);
    if (ec || !created) return OFSN_ERR_INVALID_ARG;
    const auto canon = std::filesystem::weakly_canonical(normalized, ec);
    if (ec || !pathWithinNoexcept(canon, providerRoot)) return OFSN_ERR_PERMISSION_DENIED;
    return OFSN_OK;
  }
  return OFSN_ERR_INVALID_ARG;
}

}  // namespace

FilesystemCore::~FilesystemCore() noexcept {
  std::lock_guard<std::mutex> lock(dirStoreMutex());
  DirNode** cursor = &dirStoreHead();
  while (*cursor != nullptr) {
    if ((*cursor)->owner == this) {
      DirNode* victim = *cursor;
      *cursor = victim->next;
      delete[] victim->uri;
      delete victim;
    } else {
      cursor = &((*cursor)->next);
    }
  }
}

bool FilesystemCore::hasFileAt(const char* uri, std::size_t len) const noexcept {
  for (const auto& item : files_) {
    if (item.first.size() == len && std::memcmp(item.first.data(), uri, len) == 0) {
      return true;
    }
  }
  return false;
}

bool FilesystemCore::hasAnyFileUnder(const char* prefix, std::size_t len) const noexcept {
  for (const auto& item : files_) {
    if (item.first.size() > len && std::memcmp(item.first.data(), prefix, len) == 0
        && item.first[len] == '/') {
      return true;
    }
  }
  return false;
}

int FilesystemCore::createDirectory(const CreateDirectoryRequest& request) noexcept {
  const char* uri = request.uri.data();
  const std::size_t len = request.uri.size();
  std::size_t pathStart = 0;
  if (!validateCanonicalUriNoexcept(uri, len, &pathStart)) return OFSN_ERR_INVALID_ARG;

  if (startsWith(uri, len, "osfile://", 9)) {
    return createProviderDirectory(uri, len, request.recursive);
  }
  if (hasFileAt(uri, len)) return OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS;

  std::lock_guard<std::mutex> lock(dirStoreMutex());
  const bool alreadyDir = hasDirLocked(this, uri, len) || hasAnyFileUnder(uri, len);
  if (alreadyDir) {
    if (!request.recursive) return OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS;
    if (!addDirLocked(this, uri, len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    return OFSN_OK;
  }

  // 检查中间祖先段是否存在同名普通文件或缺失父目录。
  std::size_t cursor = pathStart;
  while (cursor < len) {
    std::size_t slash = cursor;
    while (slash < len && uri[slash] != '/') ++slash;
    if (slash == len) break;
    if (hasFileAt(uri, slash)) return OFSN_ERR_INVALID_ARG;
    const bool parentExists = hasDirLocked(this, uri, slash) || hasAnyFileUnder(uri, slash);
    if (!parentExists && !request.recursive) return OFSN_FILESYSTEM_IO_ERR_NOT_FOUND;
    cursor = slash + 1;
  }
  if (request.recursive) {
    cursor = pathStart;
    while (cursor < len) {
      std::size_t slash = cursor;
      while (slash < len && uri[slash] != '/') ++slash;
      if (slash == len) break;
      if (!addDirLocked(this, uri, slash)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      cursor = slash + 1;
    }
  }
  if (!addDirLocked(this, uri, len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return OFSN_OK;
}

bool hasMemoryDirectory(const FilesystemCore* core, const char* uri, std::size_t len) noexcept {
  std::lock_guard<std::mutex> lock(dirStoreMutex());
  return hasDirLocked(core, uri, len);
}

bool eraseEmptyMemoryDirectory(const FilesystemCore* core, const char* uri, std::size_t len) noexcept {
  if (core == nullptr) return false;
  std::lock_guard<std::mutex> lock(dirStoreMutex());
  if (!hasDirLocked(core, uri, len)) return false;
  if (core->hasAnyFileUnder(uri, len) || hasAnyChildDirLocked(core, uri, len)) return false;
  DirNode** cursor = &dirStoreHead();
  while (*cursor != nullptr) {
    if ((*cursor)->owner == core && (*cursor)->len == len
        && std::memcmp((*cursor)->uri, uri, len) == 0) {
      DirNode* victim = *cursor;
      *cursor = victim->next;
      delete[] victim->uri;
      delete victim;
      return true;
    }
    cursor = &((*cursor)->next);
  }
  return false;
}

void forEachMemoryChildDirectory(
    const FilesystemCore* core, const char* parentUri, std::size_t parentLen,
    void (*visitor)(void* ctx, const char* childUri, std::size_t childUriLen, const char* name, std::size_t nameLen),
    void* ctx) {
  if (core == nullptr || visitor == nullptr) return;
  std::lock_guard<std::mutex> lock(dirStoreMutex());
  for (DirNode* cur = dirStoreHead(); cur != nullptr; cur = cur->next) {
    if (cur->owner != core || cur->len <= parentLen + 1) continue;
    if (std::memcmp(cur->uri, parentUri, parentLen) != 0 || cur->uri[parentLen] != '/') continue;
    const char* rel = cur->uri + parentLen + 1;
    const std::size_t relLen = cur->len - (parentLen + 1);
    std::size_t nameLen = 0;
    while (nameLen < relLen && rel[nameLen] != '/') ++nameLen;
    if (nameLen == relLen) {
      visitor(ctx, cur->uri, cur->len, rel, nameLen);
    }
  }
}

}  // namespace ofsl::filesystem_io
