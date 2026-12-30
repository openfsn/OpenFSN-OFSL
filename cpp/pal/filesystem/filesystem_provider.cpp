// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
#include "filesystem_provider.hpp"
#include "filesystem_errors.hpp"
#include <algorithm>
#include <cctype>
#include <cstddef>
#include <cstdlib>
#include <filesystem>
#include <limits>
#include <new>
#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#endif
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_utf8.h"

namespace ofsl::pal::filesystem {
namespace {

constexpr uint64_t kRangeChunkBytes = 65536ULL;
constexpr uint64_t kMaximumRangeOffset =
    static_cast<uint64_t>((std::numeric_limits<int64_t>::max)());

uint64_t saturatedIncrement(uint64_t value) noexcept {
  constexpr uint64_t maximum = (std::numeric_limits<uint64_t>::max)();
  return value < maximum ? value + 1U : maximum;
}

ofsn_status_t formatSandboxedUri(std::string_view uriRoot, std::string_view relative,
    std::string* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  try {
    if (relative.empty()) {
      *result = std::string(uriRoot);
      return OFSN_OK;
    }
    if (relative.front() == '/') return OFSN_ERR_PERMISSION_DENIED;
    std::string full;
    full.reserve(uriRoot.size() + 1U + relative.size());
    full.append(uriRoot);
    full.push_back('/');
    full.append(relative);
    if (!validUri(full)) return OFSN_ERR_PERMISSION_DENIED;
    *result = std::move(full);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

#if !defined(__EMSCRIPTEN__)
bool pathWithinControlledRoot(const std::filesystem::path& child,
    const std::filesystem::path& parent) noexcept {
  auto cIt = child.begin();
  auto pIt = parent.begin();
  for (; pIt != parent.end(); ++pIt, ++cIt) {
    if (cIt == child.end() || *cIt != *pIt) return false;
  }
  return true;
}

bool readControlledProviderRootUtf8(std::string* outUtf8) noexcept {
  if (!outUtf8) return false;
  outUtf8->clear();
  try {
#if defined(_WIN32)
    const DWORD needed = GetEnvironmentVariableW(L"OFSL_FILESYSTEM_PROVIDER_ROOT", nullptr, 0);
    if (needed <= 1U || needed > 32768U) return false;
    std::wstring wide(static_cast<size_t>(needed), L'\0');
    const DWORD written = GetEnvironmentVariableW(
        L"OFSL_FILESYSTEM_PROVIDER_ROOT", wide.data(), needed);
    if (written == 0U || written >= needed) return false;
    wide.resize(static_cast<size_t>(written));
    const int utf8Len = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, wide.data(),
        static_cast<int>(wide.size()), nullptr, 0, nullptr, nullptr);
    if (utf8Len <= 0) return false;
    outUtf8->assign(static_cast<size_t>(utf8Len), '\0');
    if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, wide.data(),
        static_cast<int>(wide.size()), outUtf8->data(), utf8Len, nullptr, nullptr) != utf8Len) {
      outUtf8->clear();
      return false;
    }
    return true;
#else
    const char* value = std::getenv("OFSL_FILESYSTEM_PROVIDER_ROOT");
    if (!value || value[0] == '\0') return false;
    *outUtf8 = value;
    return true;
#endif
  } catch (...) {
    outUtf8->clear();
    return false;
  }
}
#endif

}  // namespace

ofsn_status_t File::readRange(uint64_t offset, bool hasLength, uint64_t requestedLength,
    uint8_t* output, uint64_t capacity, uint64_t* outputLength) noexcept {
  if (outputLength == nullptr || (output == nullptr && capacity != 0U)) {
    (void)close();
    return OFSN_ERR_NULL_PTR;
  }
  if (offset > kMaximumRangeOffset
      || (hasLength && requestedLength > kMaximumRangeOffset - offset)) {
    (void)close();
    return OFSN_ERR_INVALID_ARG;
  }

  const uint64_t targetLimit = hasLength
      ? (requestedLength < capacity ? requestedLength : capacity)
      : capacity;
  uint64_t totalRead = 0;
  uint64_t currentOffset = offset;
  ofsn_status_t ioStatus = OFSN_OK;
  bool hitEof = false;

  // 零字节读仍经 PAL 校验文件/root 状态，保持 Native 与 Web 的可观察行为一致。
  if (targetLimit == 0U) {
    uint64_t zeroCount = 0;
    ioStatus = read(nullptr, 0U, currentOffset, &zeroCount);
  }

  while (ioStatus == OFSN_OK && totalRead < targetLimit && currentOffset < kMaximumRangeOffset) {
    const uint64_t remaining = targetLimit - totalRead;
    const uint64_t maxByOffset = kMaximumRangeOffset - currentOffset;
    const uint64_t chunkLength = std::min(remaining, std::min(maxByOffset, kRangeChunkBytes));
    uint64_t count = 0;
    const auto status = read(output + static_cast<std::size_t>(totalRead), chunkLength,
        currentOffset, &count);
    if (status != OFSN_OK) {
      ioStatus = status;
      break;
    }
    if (count == 0U) {
      hitEof = true;
      break;
    }
    totalRead += count;
    currentOffset += count;
  }

  const bool callerWantedMoreThanCapacity = !hasLength || requestedLength > capacity;
  if (ioStatus == OFSN_OK && callerWantedMoreThanCapacity && !hitEof
      && totalRead == capacity && currentOffset < kMaximumRangeOffset) {
    uint8_t probeByte = 0;
    uint64_t probeCount = 0;
    const auto probeStatus = read(&probeByte, 1U, currentOffset, &probeCount);
    if (probeStatus != OFSN_OK) {
      ioStatus = probeStatus;
    } else if (probeCount > 0U) {
      *outputLength = saturatedIncrement(capacity);
      ioStatus = OFSN_ERR_BUFFER_TOO_SMALL;
    }
  }

  const ofsn_status_t closeStatus = close();
  if (ioStatus != OFSN_OK) return ioStatus;
  if (closeStatus != OFSN_OK) return closeStatus;
  *outputLength = totalRead;
  return OFSN_OK;
}

ofsn_status_t File::writeRange(uint64_t offset, const uint8_t* data,
    uint64_t dataLength, uint64_t* outputWritten) noexcept {
  if (outputWritten == nullptr || (data == nullptr && dataLength != 0U)) {
    (void)close();
    return OFSN_ERR_NULL_PTR;
  }
  if (offset > kMaximumRangeOffset || dataLength > kMaximumRangeOffset - offset) {
    (void)close();
    return OFSN_ERR_INVALID_ARG;
  }

  uint64_t totalWritten = 0;
  uint64_t currentOffset = offset;
  ofsn_status_t ioStatus = OFSN_OK;
  while (totalWritten < dataLength) {
    const uint64_t remaining = dataLength - totalWritten;
    const uint64_t chunkLength = std::min(remaining, kRangeChunkBytes);
    uint64_t count = 0;
    const auto status = write(data + static_cast<std::size_t>(totalWritten), chunkLength,
        currentOffset, &count);
    if (status != OFSN_OK) {
      ioStatus = status;
      break;
    }
    if (count == 0U) {
      ioStatus = filesystemError(ErrorOperation::Write, ErrorCondition::Io);
      break;
    }
    totalWritten += count;
    currentOffset += count;
  }

  const ofsn_status_t closeStatus = close();
  if (ioStatus != OFSN_OK) return ioStatus;
  if (closeStatus != OFSN_OK) return closeStatus;
  *outputWritten = totalWritten;
  return OFSN_OK;
}

bool validUri(std::string_view uri) noexcept {
  if (uri.empty() || uri.size() > 16384
      || !ofsl::runtime::is_valid_utf8(reinterpret_cast<const uint8_t*>(uri.data()), uri.size())) {
    return false;
  }
  const auto scheme = uri.find("://");
  if (scheme == std::string_view::npos || (uri.substr(0, scheme) != "datafile"
      && uri.substr(0, scheme) != "appfile" && uri.substr(0, scheme) != "osfile")) {
    return false;
  }
  auto path = uri.substr(scheme + 3);
  if (path.empty() || path.back() == '/') return false;
  while (!path.empty()) {
    const auto slash = path.find('/');
    const auto part = path.substr(0, slash);
    if (part.empty() || part == "." || part == ".." || part.back() == '.' || part.back() == ' ') {
      return false;
    }
    if (ofsl::runtime::l0::is_windows_reserved_device_name(part.data(), part.size())) {
      return false;
    }
    for (unsigned char c : part) {
      if (c <= 0x20 || c == 0x7f || c == '\\' || c == ':'
          || c == '%' || c == '?' || c == '#' || c == '*' || c == '"' || c == '<' || c == '>' || c == '|') {
        return false;
      }
    }
    if (slash == std::string_view::npos) break;
    path.remove_prefix(slash + 1);
  }
  return true;
}

bool allowsAccess(std::string_view uri, bool writable) noexcept {
  return !writable || !uri.starts_with("appfile://");
}

ErrorCategory classifyFilesystemStatus(ofsn_status_t status) noexcept {
  switch (status) {
    case OFSN_OK: return ErrorCategory::Ok;
    case OFSN_FILESYSTEM_IO_ERR_NOT_FOUND:
    case OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND:
    case OFSN_FILESYSTEM_IO_ERR_STAT_NOT_FOUND:
      return ErrorCategory::NotFound;
    case OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS:
    case OFSN_FILESYSTEM_IO_ERR_OPEN_ALREADY_EXISTS:
      return ErrorCategory::AlreadyExists;
    case OFSN_FILESYSTEM_IO_ERR_OPEN_IS_DIRECTORY:
    case OFSN_FILESYSTEM_IO_ERR_READ_IS_DIRECTORY:
    case OFSN_FILESYSTEM_IO_ERR_WRITE_IS_DIRECTORY:
      return ErrorCategory::IsDirectory;
    case OFSN_FILESYSTEM_IO_ERR_OPEN_PARENT_NOT_DIRECTORY:
    case OFSN_FILESYSTEM_IO_ERR_STAT_PARENT_NOT_DIRECTORY:
      return ErrorCategory::NotDirectory;
    case OFSN_FILESYSTEM_IO_ERR_OPEN_ACCESS_DENIED:
    case OFSN_FILESYSTEM_IO_ERR_OPEN_OPERATION_NOT_PERMITTED:
    case OFSN_FILESYSTEM_IO_ERR_READ_ACCESS_DENIED:
    case OFSN_FILESYSTEM_IO_ERR_READ_OPERATION_NOT_PERMITTED:
    case OFSN_FILESYSTEM_IO_ERR_WRITE_ACCESS_DENIED:
    case OFSN_FILESYSTEM_IO_ERR_WRITE_OPERATION_NOT_PERMITTED:
    case OFSN_FILESYSTEM_IO_ERR_STAT_ACCESS_DENIED:
    case OFSN_FILESYSTEM_IO_ERR_STAT_OPERATION_NOT_PERMITTED:
    case OFSN_FILESYSTEM_IO_ERR_FSTAT_ACCESS_DENIED:
    case OFSN_FILESYSTEM_IO_ERR_FSTAT_OPERATION_NOT_PERMITTED:
      return ErrorCategory::AccessDenied;
    case OFSN_FILESYSTEM_IO_ERR_OPEN_BUSY:
    case OFSN_FILESYSTEM_IO_ERR_READ_BUSY:
    case OFSN_FILESYSTEM_IO_ERR_WRITE_BUSY:
    case OFSN_FILESYSTEM_IO_ERR_STAT_BUSY:
    case OFSN_FILESYSTEM_IO_ERR_FSTAT_BUSY:
      return ErrorCategory::Busy;
    case OFSN_FILESYSTEM_IO_ERR_OPEN_IO:
    case OFSN_FILESYSTEM_IO_ERR_READ_IO:
    case OFSN_FILESYSTEM_IO_ERR_WRITE_IO:
    case OFSN_FILESYSTEM_IO_ERR_CLOSE_IO:
    case OFSN_FILESYSTEM_IO_ERR_STAT_IO:
    case OFSN_FILESYSTEM_IO_ERR_FSTAT_IO:
    case OFSN_FILESYSTEM_IO_ERR_OPEN_NO_SPACE:
    case OFSN_FILESYSTEM_IO_ERR_WRITE_NO_SPACE:
    case OFSN_FILESYSTEM_IO_ERR_OPEN_READ_ONLY_FILESYSTEM:
    case OFSN_FILESYSTEM_IO_ERR_WRITE_READ_ONLY_FILESYSTEM:
    case OFSN_FILESYSTEM_IO_ERR_OPEN_BAD_DESCRIPTOR:
    case OFSN_FILESYSTEM_IO_ERR_READ_BAD_DESCRIPTOR:
    case OFSN_FILESYSTEM_IO_ERR_WRITE_BAD_DESCRIPTOR:
    case OFSN_FILESYSTEM_IO_ERR_CLOSE_BAD_DESCRIPTOR:
    case OFSN_FILESYSTEM_IO_ERR_STAT_BAD_DESCRIPTOR:
    case OFSN_FILESYSTEM_IO_ERR_FSTAT_BAD_DESCRIPTOR:
      return ErrorCategory::Io;
    default:
      return ErrorCategory::Other;
  }
}

const Provider::Entry* Provider::findEntry(std::string_view resourceDomain,
    std::string_view rootId, std::string_view uri, std::string_view* relative, bool allowRoot) const noexcept {
  if (!relative) return nullptr;
  for (const auto& entry : roots_) {
    const auto& config = entry.config;
    if (config.rootId != rootId || config.resourceDomain != resourceDomain) continue;
    if (allowRoot && uri == config.uriRoot) {
      *relative = {};
      return &entry;
    }
    if (uri.size() <= config.uriRoot.size()
        || uri.substr(0, config.uriRoot.size()) != config.uriRoot
        || uri[config.uriRoot.size()] != '/') {
      return nullptr;
    }
    *relative = uri.substr(config.uriRoot.size() + 1U);
    return &entry;
  }
  return nullptr;
}

ofsn_status_t Provider::prepareOpen(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, bool writable, std::unique_ptr<PreparedOpen>* result) const noexcept {
  return prepareOpen(resourceDomain, rootId, uri, writable, true, result);
}

ofsn_status_t Provider::prepareOpen(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, bool writable, bool truncate, std::unique_ptr<PreparedOpen>* result) const noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(uri, writable)) return OFSN_ERR_PERMISSION_DENIED;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  return entry ? entry->root->prepare(relative, writable, truncate, result) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::prepareMetadata(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, std::unique_ptr<PreparedMetadata>* result) const noexcept {
  // 与open复用同一root配置；真实missing及OS错误只由commit中的平台查询裁定。
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  return entry ? entry->root->prepareMetadata(relative, result) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::prepareCreateDirectory(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, bool recursive, std::unique_ptr<PreparedCreateDirectory>* result) const noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(uri, true)) return OFSN_ERR_PERMISSION_DENIED;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  return entry ? entry->root->prepareCreateDirectory(relative, recursive, result) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::rmRecursive(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri) const noexcept {
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(uri, true)) return OFSN_ERR_PERMISSION_DENIED;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  return entry ? entry->root->rmRecursive(relative) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::mkdtemp(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, std::string* result) const noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(uri, true)) return OFSN_ERR_PERMISSION_DENIED;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  if (!entry) return OFSN_ERR_PERMISSION_DENIED;
  std::string createdRelative;
  const auto status = entry->root->mkdtemp(relative, &createdRelative);
  if (status != OFSN_OK) return status;
  if (createdRelative.empty()) return OFSN_ERR_PERMISSION_DENIED;
  return formatSandboxedUri(entry->config.uriRoot, createdRelative, result);
}

ofsn_status_t Provider::lstat(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, Metadata* result) const noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  return entry ? entry->root->lstat(relative, result) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::symlink(std::string_view resourceDomain, std::string_view rootId,
    std::string_view linkUri, std::string_view targetUri, std::optional<bool> isDirectory) const noexcept {
  if (!validUri(linkUri) || !validUri(targetUri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(linkUri, true)) return OFSN_ERR_PERMISSION_DENIED;
  std::string_view linkRelative, targetRelative;
  const auto* linkEntry = findEntry(resourceDomain, rootId, linkUri, &linkRelative);
  const auto* targetEntry = findEntry(resourceDomain, rootId, targetUri, &targetRelative);
  if (!linkEntry || !targetEntry || linkEntry != targetEntry) return OFSN_ERR_PERMISSION_DENIED;
  return linkEntry->root->symlink(linkRelative, targetRelative, isDirectory);
}

ofsn_status_t Provider::readlink(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, std::string* result) const noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  if (!entry) return OFSN_ERR_PERMISSION_DENIED;
  std::string targetRelative;
  const auto status = entry->root->readlink(relative, &targetRelative);
  if (status != OFSN_OK) return status;
  return formatSandboxedUri(entry->config.uriRoot, targetRelative, result);
}

ofsn_status_t Provider::realpath(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, std::string* result) const noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  if (!entry) return OFSN_ERR_PERMISSION_DENIED;
  std::string resolvedRelative;
  const auto status = entry->root->realpath(relative, &resolvedRelative);
  if (status != OFSN_OK) return status;
  return formatSandboxedUri(entry->config.uriRoot, resolvedRelative, result);
}

ofsn_status_t Provider::chmod(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, uint32_t mode) const noexcept {
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(uri, true)) return OFSN_ERR_PERMISSION_DENIED;
  if ((mode & ~0777U) != 0U) return OFSN_ERR_INVALID_ARG;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  return entry ? entry->root->chmod(relative, mode) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::utimes(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, int64_t atimeMs, int64_t mtimeMs) const noexcept {
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(uri, true)) return OFSN_ERR_PERMISSION_DENIED;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  return entry ? entry->root->utimes(relative, atimeMs, mtimeMs) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::watchOpen(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, bool recursive, std::shared_ptr<Watcher>* result) const noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  return entry ? entry->root->watchOpen(relative, recursive, result) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::prepareExclusive(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, bool privateAcl, std::unique_ptr<PreparedOpen>* result) const noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(uri, true)) return OFSN_ERR_PERMISSION_DENIED;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  return entry ? entry->root->prepareExclusive(relative, privateAcl, result) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::statEx(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, bool followSymlinks, ExtendedMetadata* result) const noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative, true);
  return entry ? entry->root->statEx(relative, followSymlinks, result) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::hardLink(std::string_view resourceDomain, std::string_view rootId,
    std::string_view existingUri, std::string_view newUri) const noexcept {
  if (!validUri(existingUri) || !validUri(newUri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(existingUri, true) || !allowsAccess(newUri, true)) return OFSN_ERR_PERMISSION_DENIED;
  std::string_view existingRelative, newRelative;
  const auto* existingEntry = findEntry(resourceDomain, rootId, existingUri, &existingRelative);
  const auto* newEntry = findEntry(resourceDomain, rootId, newUri, &newRelative);
  if (!existingEntry || !newEntry || existingEntry != newEntry) return OFSN_ERR_PERMISSION_DENIED;
  return existingEntry->root->hardLink(existingRelative, newRelative);
}

ofsn_status_t Provider::fsyncDir(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri) const noexcept {
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(uri, true)) return OFSN_ERR_PERMISSION_DENIED;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative, true);
  return entry ? entry->root->fsyncDir(relative) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::statfs(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, FilesystemStats* result) const noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative, true);
  return entry ? entry->root->statfs(relative, result) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::writeAtomic(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri, const uint8_t* data, uint64_t length, bool privateAcl) const noexcept {
  if (!data && length != 0U) return OFSN_ERR_NULL_PTR;
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(uri, true)) return OFSN_ERR_PERMISSION_DENIED;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative);
  return entry ? entry->root->writeAtomic(relative, data, length, privateAcl) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t Provider::cpRecursive(std::string_view resourceDomain, std::string_view rootId,
    std::string_view sourceUri, std::string_view targetUri, bool overwrite) const noexcept {
  if (!validUri(sourceUri) || !validUri(targetUri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(targetUri, true)) return OFSN_ERR_PERMISSION_DENIED;
  std::string_view sourceRelative, targetRelative;
  const auto* sourceEntry = findEntry(resourceDomain, rootId, sourceUri, &sourceRelative);
  const auto* targetEntry = findEntry(resourceDomain, rootId, targetUri, &targetRelative);
  if (!sourceEntry || !targetEntry || sourceEntry != targetEntry) return OFSN_ERR_PERMISSION_DENIED;
  return sourceEntry->root->cpRecursive(sourceRelative, targetRelative, overwrite);
}

ofsn_status_t Provider::mkstemp(std::string_view resourceDomain, std::string_view rootId,
    std::string_view prefixUri, std::string* outUri, std::unique_ptr<File>* outFile) const noexcept {
  if (!outUri || !outFile) return OFSN_ERR_NULL_PTR;
  if (!outUri->empty() || *outFile) return OFSN_ERR_BUSY;
  if (!validUri(prefixUri)) return OFSN_ERR_INVALID_ARG;
  if (!allowsAccess(prefixUri, true)) return OFSN_ERR_PERMISSION_DENIED;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, prefixUri, &relative);
  if (!entry) return OFSN_ERR_PERMISSION_DENIED;
  std::string createdRelative;
  const auto status = entry->root->mkstemp(relative, &createdRelative, outFile);
  if (status != OFSN_OK) return status;
  if (createdRelative.empty() || !*outFile) {
    outFile->reset();
    return OFSN_ERR_PERMISSION_DENIED;
  }
  const auto uriStatus = formatSandboxedUri(entry->config.uriRoot, createdRelative, outUri);
  if (uriStatus != OFSN_OK) {
    outFile->reset();
    return uriStatus;
  }
  return OFSN_OK;
}

ofsn_status_t Provider::verifyPrivateAccess(std::string_view resourceDomain, std::string_view rootId,
    std::string_view uri) const noexcept {
  if (!validUri(uri)) return OFSN_ERR_INVALID_ARG;
  std::string_view relative;
  const auto* entry = findEntry(resourceDomain, rootId, uri, &relative, true);
  return entry ? entry->root->verifyPrivateAccess(relative) : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t prepareProvider(std::string_view providerId, const std::vector<RootConfig>& roots,
    std::shared_ptr<Provider>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  if (roots.empty() || roots.size() > 64) return OFSN_ERR_INVALID_ARG;
#if defined(_WIN32)
  if (providerId != "windows-native-file-v1") return OFSN_ERR_NOT_SUPPORTED;
#elif defined(__EMSCRIPTEN__)
  if (providerId != "browser-volatile-fs-v1" && providerId != "browser-opfs-fs-v1") {
    return OFSN_ERR_NOT_SUPPORTED;
  }
#elif defined(__linux__) && !defined(__ANDROID__)
  if (providerId != "linux-native-file-v1") return OFSN_ERR_NOT_SUPPORTED;
#elif defined(__APPLE__)
  if (providerId != "macos-native-file-v1") return OFSN_ERR_NOT_SUPPORTED;
#else
  (void)providerId;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
  try {
    for (size_t i = 0; i < roots.size(); ++i) {
      const auto& value = roots[i];
      if (value.rootId.empty() || value.resourceDomain.empty() || !validUri(value.uriRoot)) {
        return OFSN_ERR_INVALID_ARG;
      }
      for (size_t j = 0; j < i; ++j) {
        if (roots[j].rootId == value.rootId) return OFSN_ERR_INVALID_ARG;
      }
      const auto status = validatePlatformRoot(providerId, value);
      if (status != OFSN_OK) return status;
    }
    auto prepared = std::make_shared<Provider>();
    prepared->roots_.reserve(roots.size());
    for (const auto& config : roots) {
      std::shared_ptr<Root> root;
      const auto status = preparePlatformRoot(providerId, config, &root);
      if (status != OFSN_OK) return status;
      prepared->roots_.push_back({config, std::move(root)});
    }
    *result = std::move(prepared);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

#if !defined(__EMSCRIPTEN__)
ofsn_status_t validatePlatformRoot(std::string_view, const RootConfig& config) noexcept {
  if (!config.persistentNamespace.empty()) return OFSN_ERR_INVALID_ARG;
  return validatePlatformRoot(config);
}
ofsn_status_t preparePlatformRoot(std::string_view, const RootConfig& config,
    std::shared_ptr<Root>* result) noexcept {
  if (!config.persistentNamespace.empty()) return OFSN_ERR_INVALID_ARG;
  return preparePlatformRoot(config, result);
}
#endif

#if !defined(_WIN32) && !defined(__EMSCRIPTEN__) && !(defined(__linux__) && !defined(__ANDROID__)) && !defined(__APPLE__)
ofsn_status_t validateTransfer(uint64_t, std::optional<uint64_t>) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
ofsn_status_t validatePlatformRoot(const RootConfig&) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
ofsn_status_t preparePlatformRoot(const RootConfig&, std::shared_ptr<Root>*) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
#endif

ofsn_status_t openControlledLegacyRootFile(std::string_view relativePath, bool writable, bool truncate,
    std::unique_ptr<File>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  if (relativePath.empty()) return OFSN_ERR_INVALID_ARG;
#if defined(__EMSCRIPTEN__)
  (void)writable;
  (void)truncate;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  try {
    // 纵深防御：在 PAL 唯一受控入口自身校验相对路径规范性，避免任何调用方绕过 URI 校验传入穿越或保留段。
    if (!validUri("osfile://provider-smoke/" + std::string(relativePath))) return OFSN_ERR_INVALID_ARG;
    std::string rawRoot;
    if (!readControlledProviderRootUtf8(&rawRoot)) return OFSN_ERR_INVALID_ARG;
    std::error_code ec;
    const auto cwd = std::filesystem::current_path(ec);
    if (ec) return OFSN_ERR_INVALID_ARG;
    const auto repoTemp = std::filesystem::weakly_canonical(cwd / "temp", ec);
    if (ec) return OFSN_ERR_INVALID_ARG;
    const auto u8Root = std::filesystem::path(
        reinterpret_cast<const char8_t*>(rawRoot.data()),
        reinterpret_cast<const char8_t*>(rawRoot.data() + rawRoot.size()));
    const auto canonicalRoot = std::filesystem::weakly_canonical(u8Root, ec);
    if (ec || !pathWithinControlledRoot(canonicalRoot, repoTemp)) return OFSN_ERR_INVALID_ARG;
    if (!std::filesystem::exists(canonicalRoot, ec) || ec
        || !std::filesystem::is_directory(canonicalRoot, ec) || ec) {
      return OFSN_ERR_INVALID_ARG;
    }
    const auto u8Canon = canonicalRoot.u8string();
    RootConfig config;
    config.rootId = "legacy-provider-smoke";
    config.resourceDomain = "filesystem";
    config.uriRoot = "osfile://provider-smoke";
    config.nativePath.assign(reinterpret_cast<const char*>(u8Canon.data()), u8Canon.size());
    std::shared_ptr<Root> root;
    auto status = preparePlatformRoot(config, &root);
    if (status != OFSN_OK) return status;
    if (writable) {
      const auto slash = relativePath.rfind('/');
      if (slash != std::string_view::npos && slash > 0U) {
        std::unique_ptr<PreparedCreateDirectory> dirPrep;
        status = root->prepareCreateDirectory(relativePath.substr(0, slash), true, &dirPrep);
        if (status != OFSN_OK) return status;
        status = dirPrep->commit();
        if (status != OFSN_OK) return status;
      }
    }
    std::unique_ptr<PreparedOpen> openPrep;
    status = root->prepare(relativePath, writable, truncate, &openPrep);
    if (status != OFSN_OK) return status;
    return openPrep->commit(result);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
#endif
}
}
