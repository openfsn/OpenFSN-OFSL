// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// Filesystem I/O 进阶操作与实例级清理实现：递归删/拷、临时目录、符号/硬链接、刷盘、截断、原子写与 ownerCleanup。
#include "filesystem_io_core.h"

#include "../../c_api/ofsn_filesystem_io.h"
#include "../../pal/filesystem/filesystem_provider.hpp"
#include "../../runtime/ofsn_authority.h"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_status.h"

#include <cstring>
#include <limits>
#include <memory>

namespace ofsl::filesystem_io {
namespace runtime = ofsl::runtime;
namespace provider = ofsl::pal::filesystem;

namespace {

template <typename Callback>
ofsn_status_t barrier(Callback&& callback) noexcept {
  ofsn_status_t result = OFSN_ERR_INTERNAL;
  const auto exceptionStatus = runtime::invokeWithExceptionStatus([&] { result = callback(); });
  return exceptionStatus == OFSN_OK ? result : exceptionStatus;
}

template <typename Callback>
ofsn_status_t commitTicket(runtime::OperationTicket& ticket, Callback& callback) noexcept {
  return ticket.commit([](void* pointer) { return (*static_cast<Callback*>(pointer))(); }, &callback);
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

ofsn_status_t mapPalError(ofsn_status_t status, bool mapPermissionAsPrivateAcl = false) noexcept {
  if (status == OFSN_OK) return OFSN_OK;
  if (mapPermissionAsPrivateAcl && status == OFSN_ERR_PERMISSION_DENIED) {
    return OFSN_FILESYSTEM_IO_ERR_PRIVATE_ACCESS_DENIED;
  }
  switch (provider::classifyFilesystemStatus(status)) {
    case provider::ErrorCategory::Ok: return OFSN_OK;
    case provider::ErrorCategory::NotFound: return OFSN_FILESYSTEM_IO_ERR_NOT_FOUND;
    case provider::ErrorCategory::AlreadyExists: return OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS;
    case provider::ErrorCategory::IsDirectory: return OFSN_FILESYSTEM_IO_ERR_IS_DIRECTORY;
    case provider::ErrorCategory::NotDirectory: return OFSN_FILESYSTEM_IO_ERR_NOT_DIRECTORY;
    case provider::ErrorCategory::AccessDenied: return OFSN_FILESYSTEM_IO_ERR_ACCESS_DENIED;
    case provider::ErrorCategory::Io: return OFSN_FILESYSTEM_IO_ERR_IO_FAILED;
    default: return status;
  }
}

}  // namespace

ofsn_status_t ownerCleanup() noexcept {
  (void)cleanupLegacyHandles();
  (void)cleanupFileStreams();
  return cleanupManagedSyncFiles();
}

ofsn_status_t rmRecursive(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const SyncPathRequest& request) noexcept {
  return barrier([&] {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    const auto status = beginPathOp(context, owner, ownerLength, request.uri,
        "filesystem.delete", &ticket, &target);
    if (status != OFSN_OK) return status;
    auto action = [&] {
      return target.provider->rmRecursive(target.resourceDomain, target.rootId, target.canonicalURI);
    };
    return commitTicket(ticket, action);
  });
}

ofsn_status_t mkdtemp(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const SyncPathRequest& request, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* outputLength) noexcept {
  if (!outputLength || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  return barrier([&] {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOp(context, owner, ownerLength, request.uri,
        "filesystem.write", &ticket, &target);
    if (status != OFSN_OK) return status;
    if (target.canonicalURI.size() < 6U
        || target.canonicalURI.compare(target.canonicalURI.size() - 6U, 6U, "XXXXXX") != 0) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (target.canonicalURI.size() > static_cast<std::size_t>((std::numeric_limits<std::uint64_t>::max)())) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    // 长度探测或缓冲区不足时绝不在磁盘提前创建临时目录。
    *outputLength = static_cast<std::uint64_t>(target.canonicalURI.size());
    if (!output && capacity == 0) return OFSN_OK;
    if (!output) return OFSN_ERR_NULL_PTR;
    if (capacity < target.canonicalURI.size()) return OFSN_ERR_BUFFER_TOO_SMALL;

    ofsl::ofstd::TextStorage createdUri;
    auto action = [&] {
      return target.provider->mkdtemp(
          target.resourceDomain, target.rootId, target.canonicalURI, &createdUri);
    };
    status = commitTicket(ticket, action);
    if (status != OFSN_OK) return status;

    if (createdUri.size() > capacity) {
      // 若创建后结果长度超出容量，立即清理已建临时目录并回报真实所需长度。
      (void)target.provider->rmRecursive(target.resourceDomain, target.rootId, createdUri);
      *outputLength = static_cast<std::uint64_t>(createdUri.size());
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    return encodeString(createdUri, output, capacity, outputLength);
  });
}

ofsn_status_t symlink(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const SymlinkRequest& request) noexcept {
  return barrier([&] {
    runtime::OperationTicket linkTicket;
    runtime::FileOperationTarget linkTarget;
    auto status = beginPathOpWithScope(context, owner, ownerLength, request.linkUri,
        "filesystem.write", "filesystem.link", &linkTicket, &linkTarget);
    if (status != OFSN_OK) return status;

    // 同步校验 targetUri 所属同一 managed_r1 Grant 授权范围、同一 rootId 且已规范化。
    runtime::OperationTicket targetTicket;
    runtime::FileOperationTarget targetTarget;
    status = beginPathOp(context, owner, ownerLength, request.targetUri,
        "filesystem.link", &targetTicket, &targetTarget);
    if (status != OFSN_OK) return status;

    if (linkTarget.provider != targetTarget.provider
        || linkTarget.resourceDomain != targetTarget.resourceDomain
        || linkTarget.rootId != targetTarget.rootId) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    targetTicket.abort();

    auto action = [&] {
      return linkTarget.provider->symlink(linkTarget.resourceDomain, linkTarget.rootId,
          linkTarget.canonicalURI, targetTarget.canonicalURI, request.isDirectory);
    };
    return commitTicket(linkTicket, action);
  });
}

ofsn_status_t fsyncFile(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request) noexcept {
  return barrier([&]() -> ofsn_status_t {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOp(context, owner, owner_len, request.uri,
        "filesystem.write", &ticket, &target);
    if (status != OFSN_OK) return status;
    std::unique_ptr<provider::PreparedOpen> prepared;
    status = target.provider->prepareOpen(
        target.resourceDomain, target.rootId, target.canonicalURI, true, false, &prepared);
    if (status != OFSN_OK) return mapPalError(status);
    auto action = [&]() -> ofsn_status_t {
      std::unique_ptr<provider::File> file;
      auto res = prepared->commit(&file);
      if (res != OFSN_OK) return mapPalError(res);
      res = file->sync();
      const auto closeStatus = file->close();
      if (res != OFSN_OK) return mapPalError(res);
      return mapPalError(closeStatus);
    };
    return commitTicket(ticket, action);
  });
}

ofsn_status_t fsyncDir(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request) noexcept {
  return barrier([&]() -> ofsn_status_t {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOp(context, owner, owner_len, request.uri,
        "filesystem.write", &ticket, &target);
    if (status != OFSN_OK) return status;
    auto action = [&]() -> ofsn_status_t {
      return mapPalError(target.provider->fsyncDir(
          target.resourceDomain, target.rootId, target.canonicalURI));
    };
    return commitTicket(ticket, action);
  });
}

ofsn_status_t hardLink(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const HardLinkRequest& request) noexcept {
  return barrier([&]() -> ofsn_status_t {
    runtime::OperationTicket existingTicket, newTicket;
    runtime::FileOperationTarget existingTarget, newTarget;
    auto status = beginPathOp(context, owner, owner_len, request.existingUri,
        "filesystem.write", &existingTicket, &existingTarget);
    if (status != OFSN_OK) return status;
    status = beginPathOp(context, owner, owner_len, request.newUri,
        "filesystem.write", &newTicket, &newTarget);
    if (status != OFSN_OK) return status;
    if (existingTarget.provider != newTarget.provider
        || existingTarget.resourceDomain != newTarget.resourceDomain
        || existingTarget.rootId != newTarget.rootId) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    existingTicket.abort();
    auto action = [&]() -> ofsn_status_t {
      return mapPalError(newTarget.provider->hardLink(
          newTarget.resourceDomain, newTarget.rootId,
          existingTarget.canonicalURI, newTarget.canonicalURI));
    };
    return commitTicket(newTicket, action);
  });
}

ofsn_status_t ftruncateFile(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const TruncateFileRequest& request) noexcept {
  if (request.length > static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)())) {
    return OFSN_FILESYSTEM_IO_ERR_INVALID_SIZE;
  }
  return barrier([&]() -> ofsn_status_t {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOp(context, owner, owner_len, request.uri,
        "filesystem.write", &ticket, &target);
    if (status != OFSN_OK) return status;
    std::unique_ptr<provider::PreparedOpen> prepared;
    status = target.provider->prepareOpen(
        target.resourceDomain, target.rootId, target.canonicalURI, true, false, &prepared);
    if (status != OFSN_OK) return mapPalError(status);
    auto action = [&]() -> ofsn_status_t {
      std::unique_ptr<provider::File> file;
      auto res = prepared->commit(&file);
      if (res != OFSN_OK) return mapPalError(res);
      res = file->truncateTo(request.length);
      const auto closeStatus = file->close();
      if (res != OFSN_OK) return mapPalError(res);
      return mapPalError(closeStatus);
    };
    return commitTicket(ticket, action);
  });
}

ofsn_status_t cpRecursive(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const CopyRecursiveRequest& request) noexcept {
  return barrier([&]() -> ofsn_status_t {
    runtime::OperationTicket srcTicket, dstTicket;
    runtime::FileOperationTarget srcTarget, dstTarget;
    auto status = beginPathOp(context, owner, owner_len, request.sourceUri,
        "filesystem.read", &srcTicket, &srcTarget);
    if (status != OFSN_OK) return status;
    status = beginPathOp(context, owner, owner_len, request.targetUri,
        "filesystem.write", &dstTicket, &dstTarget);
    if (status != OFSN_OK) return status;
    if (srcTarget.provider != dstTarget.provider
        || srcTarget.resourceDomain != dstTarget.resourceDomain
        || srcTarget.rootId != dstTarget.rootId) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    srcTicket.abort();
    auto action = [&]() -> ofsn_status_t {
      const auto res = dstTarget.provider->cpRecursive(
          dstTarget.resourceDomain, dstTarget.rootId,
          srcTarget.canonicalURI, dstTarget.canonicalURI, request.overwrite);
      if (res == OFSN_ERR_RESOURCE_EXHAUSTED) return OFSN_FILESYSTEM_IO_ERR_DEPTH_EXCEEDED;
      return mapPalError(res);
    };
    return commitTicket(dstTicket, action);
  });
}

ofsn_status_t writeAtomic(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const WriteAtomicRequest& request,
    const std::uint8_t* data, std::uint64_t data_len) noexcept {
  if (!data && data_len != 0U) return OFSN_ERR_NULL_PTR;
  return barrier([&]() -> ofsn_status_t {
    if (request.privateAcl) {
      constexpr const char kPrivateScope[] = "filesystem.private_acl";
      std::int32_t allowed = 0;
      const auto permStatus = ofsn_context_has_permission(
          context, kPrivateScope, sizeof(kPrivateScope) - 1U, &allowed);
      if (permStatus != OFSN_OK) return permStatus;
      if (allowed == 0) return OFSN_ERR_PERMISSION_DENIED;
    }
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = request.privateAcl
        ? beginPathOpWithScope(context, owner, owner_len, request.uri,
            "filesystem.write", "filesystem.private_acl", &ticket, &target)
        : beginPathOp(context, owner, owner_len, request.uri,
            "filesystem.write", &ticket, &target);
    if (status != OFSN_OK) return status;
    auto action = [&]() -> ofsn_status_t {
      return mapPalError(target.provider->writeAtomic(
          target.resourceDomain, target.rootId, target.canonicalURI,
          data, data_len, request.privateAcl), request.privateAcl);
    };
    return commitTicket(ticket, action);
  });
}

}  // namespace ofsl::filesystem_io
