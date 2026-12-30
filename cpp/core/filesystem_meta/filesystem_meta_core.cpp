// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// Filesystem 元信息与属性查询核心：Legacy 内存核查询经 filesystem_io 共享实例，受管查询经 Runtime/PAL 执行。
#include "filesystem_meta_core.h"

#include "../filesystem_io/filesystem_io_core.h"
#include "../../c_api/ofsn_filesystem_meta.h"
#include "../../pal/filesystem/filesystem_provider.hpp"
#include "../../runtime/ofsn_authority.h"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_status.h"

#include <cstring>
#include <exception>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::filesystem_meta {
namespace runtime = ofsl::runtime;
namespace provider = ofsl::pal::filesystem;

ofsn_status_t generatedCanonicalDecodePathRequest(
    const std::uint8_t*, std::uint64_t, PathRequest*) noexcept;
ofsn_status_t generatedCanonicalEncodeFileStat(
    const FileStat&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalEncodeListDirectoryResult(
    const std::vector<DirectoryEntry>&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalEncodeExtendedMetadata(
    const ExtendedMetadata&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalEncodeFilesystemStats(
    const FilesystemStats&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

ofsn_status_t statusFromCurrentException() noexcept {
  try {
    throw;
  } catch (const ofsl::filesystem_io::NotFound&) {
    return OFSN_FILESYSTEM_META_ERR_NOT_FOUND;
  } catch (...) {
    return static_cast<ofsn_status_t>(runtime::statusFromException(std::current_exception()));
  }
}

template <typename Callback>
ofsn_status_t barrier(Callback&& callback) noexcept {
  ofsn_status_t result = OFSN_ERR_INTERNAL;
  const auto exceptionStatus = runtime::invokeWithExceptionStatus([&] { result = callback(); });
  return exceptionStatus == OFSN_OK ? result : exceptionStatus;
}

template <typename Callback>
ofsn_status_t invokeLegacyCore(Callback&& callback) noexcept {
  try {
    std::lock_guard<std::mutex> lock(ofsl::filesystem_io::sharedLegacyCoreMutex());
    return callback(ofsl::filesystem_io::sharedLegacyCore());
  } catch (...) {
    return statusFromCurrentException();
  }
}

template <typename Callback>
ofsn_status_t commitTicket(runtime::OperationTicket& ticket, Callback& callback) noexcept {
  return ticket.commit([](void* pointer) { return (*static_cast<Callback*>(pointer))(); }, &callback);
}

ofsn_status_t requirePermission(const ofsn_context_t* auth, std::string_view scope) noexcept {
  if (auth == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  std::int32_t allowed = 0;
  const auto status = ofsn_context_has_permission(auth, scope.data(), scope.size(), &allowed);
  if (status != OFSN_OK) return status;
  return allowed != 0 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t requireUriGrant(
    const ofsn_context_t* auth,
    std::string_view uri,
    std::string_view action) noexcept {
  try {
    ofsl::filesystem_io::validateFilesystemUri(uri);
    const auto separator = uri.find("://");
    if (separator == std::string_view::npos) return OFSN_ERR_INVALID_ARG;
    const std::string scheme(uri.substr(0, separator));
    auto status = requirePermission(auth, "filesystem.scheme." + scheme);
    if (status != OFSN_OK) return status;

    std::string root(uri);
    const auto minimum = separator + 3;
    while (root.size() > minimum) {
      status = requirePermission(
          auth,
          "filesystem.grant." + scheme + "." + std::string(action) + ":" + root);
      if (status == OFSN_OK) return OFSN_OK;
      if (status != OFSN_ERR_PERMISSION_DENIED) return status;
      const auto slash = root.rfind('/');
      if (slash < minimum) break;
      root.resize(slash);
    }
    return OFSN_ERR_PERMISSION_DENIED;
  } catch (...) {
    return statusFromCurrentException();
  }
}

ofsn_status_t beginPathOp(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const ofsl::ofstd::TextStorage& uri, const char* scope,
    runtime::OperationTicket* ticket, runtime::FileOperationTarget* target) noexcept {
  const auto status = runtime::beginOperation(owner, ownerLength, context,
      uri.data(), static_cast<std::uint64_t>(uri.size()),
      scope, static_cast<std::uint64_t>(std::strlen(scope)), ticket);
  return status == OFSN_OK ? ticket->fileTarget(target) : status;
}

ofsn_status_t beginPathOpWithScope(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const ofsl::ofstd::TextStorage& uri,
    const char* scope, const char* extraScope,
    runtime::OperationTicket* ticket, runtime::FileOperationTarget* target) noexcept {
  const auto status = runtime::beginOperationWithScope(owner, ownerLength, context,
      uri.data(), static_cast<std::uint64_t>(uri.size()),
      scope, static_cast<std::uint64_t>(std::strlen(scope)),
      extraScope, static_cast<std::uint64_t>(std::strlen(extraScope)), ticket);
  return status == OFSN_OK ? ticket->fileTarget(target) : status;
}

ofsn_status_t encodeString(const ofsl::ofstd::TextStorage& value, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* outputLength) noexcept {
  if (!outputLength || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  *outputLength = static_cast<std::uint64_t>(value.size());
  if (!output && capacity == 0) return OFSN_OK;
  if (!output) return OFSN_ERR_NULL_PTR;
  if (capacity < value.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!value.empty()) std::memcpy(output, value.data(), value.size());
  return OFSN_OK;
}

template <typename Encoder, typename Value>
ofsn_status_t encodeComposite(Encoder&& encoder, const Value& value,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* outputLength) noexcept {
  if (!outputLength || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  std::uint64_t required = 0;
  const auto probed = encoder(value, nullptr, 0, &required);
  if (probed != OFSN_OK) return probed;
  *outputLength = required;
  if (!output && capacity == 0) return OFSN_OK;
  if (!output) return OFSN_ERR_NULL_PTR;
  if (capacity < required) return OFSN_ERR_BUFFER_TOO_SMALL;
  return encoder(value, output, capacity, outputLength);
}

ofsn_status_t mapPalError(ofsn_status_t status) noexcept {
  if (status == OFSN_OK) return OFSN_OK;
  switch (provider::classifyFilesystemStatus(status)) {
    case provider::ErrorCategory::Ok: return OFSN_OK;
    case provider::ErrorCategory::NotFound: return OFSN_FILESYSTEM_META_ERR_NOT_FOUND;
    case provider::ErrorCategory::AccessDenied: return OFSN_FILESYSTEM_META_ERR_ACCESS_DENIED;
    case provider::ErrorCategory::Io: return OFSN_FILESYSTEM_META_ERR_IO_FAILED;
    default: return status;
  }
}

void copyExtendedMetadata(const provider::ExtendedMetadata& src, ExtendedMetadata* dst) noexcept {
  dst->dev = src.dev;
  dst->ino = src.ino;
  dst->nlink = src.nlink;
  dst->uid = src.uid;
  dst->gid = src.gid;
  dst->mode = src.mode;
  dst->size = src.size;
  dst->isDirectory = src.isDirectory;
  dst->isSymlink = src.isSymlink;
  dst->atimeMs = src.atimeMs;
  dst->mtimeMs = src.mtimeMs;
  dst->ctimeMs = src.ctimeMs;
  dst->birthtimeMs = src.birthtimeMs;
}

}  // namespace

ofsn_status_t exists(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    std::int32_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  PathRequest typedRequest;
  const auto decoded = generatedCanonicalDecodePathRequest(request, requestLength, &typedRequest);
  if (decoded != OFSN_OK) return decoded;
  const auto authorized = requireUriGrant(auth, typedRequest.uri, "read");
  if (authorized != OFSN_OK) return authorized;
  return invokeLegacyCore([&](ofsl::filesystem_io::FilesystemCore& core) {
    const ofsl::filesystem_io::PathRequest ioRequest{typedRequest.uri};
    *output = core.exists(ioRequest) ? 1 : 0;
    return OFSN_OK;
  });
}

ofsn_status_t stat(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  PathRequest typedRequest;
  const auto decoded = generatedCanonicalDecodePathRequest(request, requestLength, &typedRequest);
  if (decoded != OFSN_OK) return decoded;
  const auto authorized = requireUriGrant(auth, typedRequest.uri, "read");
  if (authorized != OFSN_OK) return authorized;
  return invokeLegacyCore([&](ofsl::filesystem_io::FilesystemCore& core) {
    const ofsl::filesystem_io::PathRequest ioRequest{typedRequest.uri};
    const auto raw = core.stat(ioRequest);
    const FileStat mapped{raw.uri, raw.kind, raw.size};
    return generatedCanonicalEncodeFileStat(mapped, output, capacity, requiredLength);
  });
}

ofsn_status_t listDirectory(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  PathRequest typedRequest;
  const auto decoded = generatedCanonicalDecodePathRequest(request, requestLength, &typedRequest);
  if (decoded != OFSN_OK) return decoded;
  const auto authorized = requireUriGrant(auth, typedRequest.uri, "read");
  if (authorized != OFSN_OK) return authorized;
  return invokeLegacyCore([&](ofsl::filesystem_io::FilesystemCore& core) {
    const ofsl::filesystem_io::PathRequest ioRequest{typedRequest.uri};
    const auto rawEntries = core.listDirectory(ioRequest);
    std::vector<DirectoryEntry> mapped;
    mapped.reserve(rawEntries.size());
    for (const auto& entry : rawEntries) {
      mapped.push_back(DirectoryEntry{entry.uri, entry.name, entry.kind});
    }
    return generatedCanonicalEncodeListDirectoryResult(mapped, output, capacity, requiredLength);
  });
}

ofsn_status_t syncExists(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const SyncPathRequest& request, std::int32_t* output) noexcept {
  if (!output) return OFSN_ERR_NULL_PTR;
  return barrier([&] {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOp(context, owner, ownerLength, request.uri, "filesystem.stat", &ticket, &target);
    if (status != OFSN_OK) return status;
    std::unique_ptr<provider::PreparedMetadata> prepared;
    status = target.provider->prepareMetadata(
        target.resourceDomain, target.rootId, target.canonicalURI, &prepared);
    if (status == OFSN_OK) {
      provider::Metadata value;
      auto action = [&] { return prepared->commit(&value); };
      status = commitTicket(ticket, action);
      if (status == OFSN_OK) {
        *output = value.exists ? 1 : 0;
        return OFSN_OK;
      }
    }
    const auto category = provider::classifyFilesystemStatus(status);
    if (category == provider::ErrorCategory::NotFound
        || category == provider::ErrorCategory::NotDirectory
        || category == provider::ErrorCategory::AccessDenied
        || status == OFSN_FILESYSTEM_META_ERR_OPEN_NOT_FOUND
        || status == OFSN_FILESYSTEM_META_ERR_OPEN_PARENT_NOT_DIRECTORY
        || status == OFSN_FILESYSTEM_META_ERR_OPEN_ACCESS_DENIED
        || status == OFSN_FILESYSTEM_META_ERR_OPEN_OPERATION_NOT_PERMITTED
        || status == OFSN_FILESYSTEM_META_ERR_STAT_NOT_FOUND
        || status == OFSN_FILESYSTEM_META_ERR_STAT_PARENT_NOT_DIRECTORY
        || status == OFSN_FILESYSTEM_META_ERR_STAT_ACCESS_DENIED
        || status == OFSN_FILESYSTEM_META_ERR_STAT_OPERATION_NOT_PERMITTED
        || status == OFSN_FILESYSTEM_META_ERR_FSTAT_ACCESS_DENIED
        || status == OFSN_FILESYSTEM_META_ERR_FSTAT_OPERATION_NOT_PERMITTED) {
      *output = 0;
      return OFSN_OK;
    }
    return status;
  });
}

ofsn_status_t lstat(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const SyncPathRequest& request, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* outputLength) noexcept {
  if (!outputLength || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  return barrier([&] {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOp(context, owner, ownerLength, request.uri,
        "filesystem.stat", &ticket, &target);
    if (status != OFSN_OK) return status;
    provider::Metadata metadata;
    auto action = [&] {
      return target.provider->lstat(
          target.resourceDomain, target.rootId, target.canonicalURI, &metadata);
    };
    status = commitTicket(ticket, action);
    if (status != OFSN_OK) return status;
    if (!metadata.exists) return OFSN_FILESYSTEM_META_ERR_STAT_NOT_FOUND;
    if (metadata.byteLength > static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)())) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    const FileStat value{target.canonicalURI,
        metadata.symlink ? "symlink" : metadata.directory ? "directory" : "file",
        static_cast<std::int64_t>(metadata.byteLength)};
    return encodeComposite(generatedCanonicalEncodeFileStat, value, output, capacity, outputLength);
  });
}

ofsn_status_t readlink(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const SyncPathRequest& request, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* outputLength) noexcept {
  if (!outputLength || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  return barrier([&] {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOpWithScope(context, owner, ownerLength, request.uri,
        "filesystem.read", "filesystem.link", &ticket, &target);
    if (status != OFSN_OK) return status;
    ofsl::ofstd::TextStorage value;
    auto action = [&] {
      return target.provider->readlink(
          target.resourceDomain, target.rootId, target.canonicalURI, &value);
    };
    status = commitTicket(ticket, action);
    return status == OFSN_OK ? encodeString(value, output, capacity, outputLength) : status;
  });
}

ofsn_status_t realpath(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const SyncPathRequest& request, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* outputLength) noexcept {
  if (!outputLength || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  return barrier([&] {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOpWithScope(context, owner, ownerLength, request.uri,
        "filesystem.read", "filesystem.link", &ticket, &target);
    if (status != OFSN_OK) return status;
    ofsl::ofstd::TextStorage value;
    auto action = [&] {
      return target.provider->realpath(
          target.resourceDomain, target.rootId, target.canonicalURI, &value);
    };
    status = commitTicket(ticket, action);
    return status == OFSN_OK ? encodeString(value, output, capacity, outputLength) : status;
  });
}

ofsn_status_t chmod(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const ChmodRequest& request) noexcept {
  return barrier([&] {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    const auto status = beginPathOpWithScope(context, owner, ownerLength, request.uri,
        "filesystem.write", "filesystem.metadata", &ticket, &target);
    if (status != OFSN_OK) return status;
    auto action = [&] {
      return target.provider->chmod(
          target.resourceDomain, target.rootId, target.canonicalURI, request.mode);
    };
    return commitTicket(ticket, action);
  });
}

ofsn_status_t utimes(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const UtimesRequest& request) noexcept {
  return barrier([&] {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    const auto status = beginPathOpWithScope(context, owner, ownerLength, request.uri,
        "filesystem.write", "filesystem.metadata", &ticket, &target);
    if (status != OFSN_OK) return status;
    auto action = [&] {
      return target.provider->utimes(target.resourceDomain, target.rootId,
          target.canonicalURI, request.atimeMs, request.mtimeMs);
    };
    return commitTicket(ticket, action);
  });
}

ofsn_status_t fileStatEx(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const StatExRequest& request,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  if (!out_len || (!out_buf && out_cap)) return OFSN_ERR_NULL_PTR;
  return barrier([&]() -> ofsn_status_t {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOp(context, owner, owner_len, request.uri,
        "filesystem.metadata", &ticket, &target);
    if (status != OFSN_OK) return status;
    provider::ExtendedMetadata palMeta{};
    auto action = [&]() -> ofsn_status_t {
      return mapPalError(target.provider->statEx(
          target.resourceDomain, target.rootId, target.canonicalURI, request.followSymlinks, &palMeta));
    };
    status = commitTicket(ticket, action);
    if (status != OFSN_OK) return status;
    ExtendedMetadata encoded{};
    copyExtendedMetadata(palMeta, &encoded);
    return encodeComposite(generatedCanonicalEncodeExtendedMetadata, encoded, out_buf, out_cap, out_len);
  });
}

ofsn_status_t statfs(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  if (!out_len || (!out_buf && out_cap)) return OFSN_ERR_NULL_PTR;
  return barrier([&]() -> ofsn_status_t {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOp(context, owner, owner_len, request.uri,
        "filesystem.metadata", &ticket, &target);
    if (status != OFSN_OK) return status;
    provider::FilesystemStats palStats{};
    auto action = [&]() -> ofsn_status_t {
      return mapPalError(target.provider->statfs(
          target.resourceDomain, target.rootId, target.canonicalURI, &palStats));
    };
    status = commitTicket(ticket, action);
    if (status != OFSN_OK) return status;
    FilesystemStats encoded{};
    encoded.totalBytes = palStats.totalBytes;
    encoded.freeBytes = palStats.freeBytes;
    encoded.availableBytes = palStats.availableBytes;
    encoded.blockSize = palStats.blockSize;
    return encodeComposite(generatedCanonicalEncodeFilesystemStats, encoded, out_buf, out_cap, out_len);
  });
}

}  // namespace ofsl::filesystem_meta
