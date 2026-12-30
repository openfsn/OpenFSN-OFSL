// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// Filesystem 私有 ACL 与独占临时文件核心：全部经 Runtime OperationTicket 与 PAL Provider 执行。
#include "filesystem_acl_core.h"

#include "../../c_api/ofsn_filesystem_acl.h"
#include "../../pal/filesystem/filesystem_provider.hpp"
#include "../../runtime/ofsn_authority.h"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_status.h"

#include <cstring>
#include <memory>
#include <string>
#include <utility>

namespace ofsl::filesystem_acl {
namespace runtime = ofsl::runtime;
namespace provider = ofsl::pal::filesystem;

ofsn_status_t generatedCanonicalEncodeMkstempResult(
    const MkstempResult&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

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

ofsn_status_t mapPalError(ofsn_status_t status, bool mapPermissionAsPrivateAcl = false) noexcept {
  if (status == OFSN_OK) return OFSN_OK;
  if (mapPermissionAsPrivateAcl && status == OFSN_ERR_PERMISSION_DENIED) {
    return OFSN_FILESYSTEM_ACL_ERR_PRIVATE_ACCESS_DENIED;
  }
  switch (provider::classifyFilesystemStatus(status)) {
    case provider::ErrorCategory::Ok: return OFSN_OK;
    case provider::ErrorCategory::NotFound: return OFSN_FILESYSTEM_ACL_ERR_NOT_FOUND;
    case provider::ErrorCategory::AlreadyExists: return OFSN_FILESYSTEM_ACL_ERR_ALREADY_EXISTS;
    case provider::ErrorCategory::AccessDenied: return OFSN_FILESYSTEM_ACL_ERR_ACCESS_DENIED;
    case provider::ErrorCategory::Io: return OFSN_FILESYSTEM_ACL_ERR_IO_FAILED;
    default: return status;
  }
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

}  // namespace

ofsn_status_t mkstemp(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const MkstempRequest& request,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  if (!out_len || (!out_buf && out_cap)) return OFSN_ERR_NULL_PTR;
  return barrier([&]() -> ofsn_status_t {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOpWithScope(context, owner, owner_len, request.prefixUri,
        "filesystem.write", "filesystem.private_acl", &ticket, &target);
    if (status != OFSN_OK) return status;
    ofsl::ofstd::TextStorage createdUri;
    auto action = [&]() -> ofsn_status_t {
      std::string rawUri;
      std::unique_ptr<provider::File> created;
      auto res = target.provider->mkstemp(
          target.resourceDomain, target.rootId, target.canonicalURI, &rawUri, &created);
      if (created) (void)created->close();
      if (res != OFSN_OK) return mapPalError(res, true);
      createdUri.assign(rawUri.data(), rawUri.size());
      return OFSN_OK;
    };
    status = commitTicket(ticket, action);
    if (status != OFSN_OK) return status;
    MkstempResult result{};
    result.uri = std::move(createdUri);
    return encodeComposite(generatedCanonicalEncodeMkstempResult, result, out_buf, out_cap, out_len);
  });
}

ofsn_status_t createPrivateFile(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const CreatePrivateFileRequest& request,
    const std::uint8_t* data, std::uint64_t data_len) noexcept {
  if (!data && data_len != 0U) return OFSN_ERR_NULL_PTR;
  return barrier([&]() -> ofsn_status_t {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOpWithScope(context, owner, owner_len, request.uri,
        "filesystem.write", "filesystem.private_acl", &ticket, &target);
    if (status != OFSN_OK) return status;
    std::unique_ptr<provider::PreparedOpen> prepared;
    status = target.provider->prepareExclusive(
        target.resourceDomain, target.rootId, target.canonicalURI, true, &prepared);
    if (status != OFSN_OK) return mapPalError(status, true);
    auto action = [&]() -> ofsn_status_t {
      std::unique_ptr<provider::File> file;
      auto res = prepared->commit(&file);
      if (res != OFSN_OK) return mapPalError(res, true);
      std::uint64_t offset = 0;
      while (offset < data_len) {
        const auto remaining = data_len - offset;
        const auto chunk = remaining > 65536ULL ? 65536ULL : remaining;
        std::uint64_t written = 0;
        res = file->write(data + static_cast<std::size_t>(offset), chunk, std::nullopt, &written);
        if (res != OFSN_OK) {
          (void)file->close();
          return mapPalError(res);
        }
        if (written == 0) {
          (void)file->close();
          return OFSN_FILESYSTEM_ACL_ERR_IO_FAILED;
        }
        offset += written;
      }
      res = file->sync();
      const auto closeRes = file->close();
      if (res != OFSN_OK) return mapPalError(res);
      return mapPalError(closeRes);
    };
    return commitTicket(ticket, action);
  });
}

ofsn_status_t verifyPrivateAccess(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request) noexcept {
  return barrier([&]() -> ofsn_status_t {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOp(context, owner, owner_len, request.uri,
        "filesystem.private_acl", &ticket, &target);
    if (status != OFSN_OK) return status;
    auto action = [&]() -> ofsn_status_t {
      return mapPalError(target.provider->verifyPrivateAccess(
          target.resourceDomain, target.rootId, target.canonicalURI), true);
    };
    return commitTicket(ticket, action);
  });
}

}  // namespace ofsl::filesystem_acl
