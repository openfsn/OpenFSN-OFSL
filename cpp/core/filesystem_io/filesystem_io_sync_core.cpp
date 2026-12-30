// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// 受管同步读写与句柄文件操作：经 Runtime OperationTicket 与 PAL Provider 执行，登记受管句柄供 ownerCleanup 清理。
#include "filesystem_io_sync_core.hpp"
#include "filesystem_io_sync_io.hpp"
#include "../../pal/filesystem/filesystem_provider.hpp"
#include "../../pal/filesystem/filesystem_errors.hpp"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"

#include <array>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <vector>

namespace ofsl::filesystem_io {
namespace {
namespace runtime = ofsl::runtime;
namespace provider = ofsl::pal::filesystem;

constexpr std::uint64_t kFileQuota = 128;

// 活性、owner 和创建授权绑定均由 Runtime 表仲裁；此处同时登记托管标识以支持 ownerCleanup 批量释放。
struct ManagedFile final {
  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> owner{};
  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> companion{};
  std::unique_ptr<provider::File> file;
  std::uint64_t token = 0;
  std::size_t activeIndex = 0;
  bool writable = false;
  bool closing = false;
};

using SyncFileHandleTable = ofsl::runtime::l0::GenerationalHandleTable<ManagedFile*, 16U>;

std::mutex& syncFileTableMutex() noexcept {
  static std::mutex mutex;
  return mutex;
}

SyncFileHandleTable& syncFileTable() noexcept {
  static SyncFileHandleTable table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::OsIoDefault),
      SyncFileHandleTable::maxPlatformPointerGeneration()};
  return table;
}

std::vector<std::uint64_t>& syncActiveTokens() noexcept {
  static std::vector<std::uint64_t> tokens;
  return tokens;
}

ofsn_file_t* encodeSyncFileToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_file_t*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeSyncFileToken(const ofsn_file_t* handle) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
}

std::uint64_t registerSyncFile(ManagedFile* mf) noexcept {
  if (!mf) return 0;
  std::lock_guard<std::mutex> lock(syncFileTableMutex());
  const std::uint64_t token = syncFileTable().allocate(mf);
  if (token == 0) return 0;
  try {
    syncActiveTokens().push_back(token);
  } catch (...) {
    syncFileTable().release(token);
    return 0;
  }
  mf->token = token;
  mf->activeIndex = syncActiveTokens().size() - 1U;
  return token;
}

void unregisterSyncFile(ManagedFile* mf) noexcept {
  if (!mf || mf->token == 0) return;
  std::lock_guard<std::mutex> lock(syncFileTableMutex());
  auto** slot = syncFileTable().borrow(mf->token);
  if (slot != nullptr && *slot == mf) {
    auto& tokens = syncActiveTokens();
    const std::size_t index = mf->activeIndex;
    if (index < tokens.size() && tokens[index] == mf->token) {
      const std::size_t lastIndex = tokens.size() - 1U;
      if (index != lastIndex) {
        const std::uint64_t movedToken = tokens[lastIndex];
        tokens[index] = movedToken;
        if (auto** movedSlot = syncFileTable().borrow(movedToken);
            movedSlot != nullptr && *movedSlot != nullptr) {
          (*movedSlot)->activeIndex = index;
        }
      }
      tokens.pop_back();
    }
    syncFileTable().release(mf->token);
  }
  mf->token = 0;
}

ManagedFile* resolveSyncFile(const ofsn_file_t* handle) noexcept {
  if (!handle) return nullptr;
  std::lock_guard<std::mutex> lock(syncFileTableMutex());
  auto** slot = syncFileTable().borrow(decodeSyncFileToken(handle));
  if (slot == nullptr || *slot == nullptr || (*slot)->closing) return nullptr;
  return *slot;
}

void cleanupFile(void* payload) noexcept {
  auto* mf = static_cast<ManagedFile*>(payload);
  if (!mf) return;
  unregisterSyncFile(mf);
  if (mf->file) {
    (void)mf->file->close();
    mf->file.reset();
  }
  delete mf;
}

template <typename Callback>
ofsn_status_t barrier(Callback&& callback) noexcept {
  try {
    return callback();
  } catch (...) {
    return static_cast<ofsn_status_t>(runtime::statusFromException(std::current_exception()));
  }
}

template <typename Callback>
ofsn_status_t commit(runtime::OperationTicket& ticket, Callback& callback) noexcept {
  return ticket.commit([](void* pointer) { return (*static_cast<Callback*>(pointer))(); }, &callback);
}

template <typename Callback>
ofsn_status_t commitOwned(runtime::OperationTicket& ticket, Callback& callback) noexcept {
  return ticket.commitOwnedResource([](void* payload, void* pointer) {
    return (*static_cast<Callback*>(pointer))(*static_cast<ManagedFile*>(payload));
  }, &callback);
}

ofsn_status_t begin(const ofsn_context_t* context, const std::uint8_t* owner, std::uint64_t ownerLength,
    const std::string& uri, std::string_view scope, runtime::OperationTicket* ticket,
    runtime::FileOperationTarget* target) noexcept {
  const auto status = runtime::beginOperation(owner, ownerLength, context, uri, scope, ticket);
  return status == OFSN_OK ? ticket->fileTarget(target) : status;
}

ofsn_status_t metadata(runtime::OperationTicket& ticket, const runtime::FileOperationTarget& target,
    provider::Metadata* output) noexcept {
  std::unique_ptr<provider::PreparedMetadata> prepared;
  const auto status = target.provider->prepareMetadata(
      target.resourceDomain, target.rootId, target.canonicalURI, &prepared);
  if (status != OFSN_OK) return status;
  auto action = [&] { return prepared->commit(output); };
  return commit(ticket, action);
}

bool validRange(std::uint64_t offset, std::uint64_t length, std::uint64_t bufferLength) noexcept {
  return offset <= bufferLength && length <= bufferLength - offset;
}

ofsn_status_t owned(const ofsn_context_t* context, const std::uint8_t* owner, std::uint64_t ownerLength,
    ofsn_file_t* handle, const std::uint8_t* companion, std::uint64_t companionLength,
    std::string_view scope, runtime::OperationTicket* ticket) noexcept {
  if (!handle) return OFSN_ERR_NULL_PTR;
  ManagedFile* const mf = resolveSyncFile(handle);
  if (!mf) return OFSN_ERR_PERMISSION_DENIED;
  return runtime::beginOwnedResourceOperation(owner, ownerLength, context, companion, companionLength,
      runtime::ResourceKind::FilesystemFile, mf, scope, ticket);
}

}  // namespace

ofsn_status_t syncRead(const ofsn_context_t* context, const std::uint8_t* owner, std::uint64_t ownerLength,
    const SyncPathRequest& request, std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  return barrier([&] {
    // 容量探测只查元数据，不读取敏感字节、不创建持久资源或推进 cursor。
    runtime::OperationTicket query;
    runtime::FileOperationTarget target;
    auto status = begin(context, owner, ownerLength, request.uri, "filesystem.read", &query, &target);
    if (status != OFSN_OK) return status;
    provider::Metadata value;
    status = metadata(query, target, &value);
    if (status != OFSN_OK) return status;
    if (!value.exists) return OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND;
    if (value.directory) return OFSN_FILESYSTEM_IO_ERR_READ_IS_DIRECTORY;
    if (!output && !capacity) {
      *length = value.byteLength;
      return OFSN_OK;
    }
    if (capacity < value.byteLength) {
      *length = value.byteLength;
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    runtime::OperationTicket ticket;
    status = begin(context, owner, ownerLength, request.uri, "filesystem.read", &ticket, &target);
    if (status != OFSN_OK) return status;
    std::unique_ptr<provider::PreparedOpen> prepared;
    status = target.provider->prepareOpen(
        target.resourceDomain, target.rootId, target.canonicalURI, false, &prepared);
    if (status != OFSN_OK) return status;
    auto action = [&]() -> ofsn_status_t {
      std::unique_ptr<provider::File> file;
      auto result = prepared->commit(&file);
      if (result != OFSN_OK) return result;
      std::uint64_t actualSize = 0;
      result = file->size(&actualSize);
      if (result != OFSN_OK) return result;
      if (actualSize > capacity) {
        *length = actualSize;
        return OFSN_ERR_BUFFER_TOO_SMALL;
      }
      if (actualSize > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      const auto shape = provider::validateTransfer(actualSize, 0);
      if (shape != OFSN_OK) return shape;
      runtime::WorkingMemoryLease memory;
      if (actualSize) {
        result = ticket.reserveWorkingBytes(actualSize, &memory);
        if (result != OFSN_OK) return result;
      }
      std::vector<std::uint8_t> bytes(static_cast<std::size_t>(actualSize));
      std::uint64_t count = 0;
      result = detail::readAndClose(*file, bytes.data(), actualSize, &count);
      if (result != OFSN_OK) return result;
      if (count) std::memcpy(output, bytes.data(), static_cast<std::size_t>(count));
      *length = count;
      return OFSN_OK;
    };
    return commit(ticket, action);
  });
}

ofsn_status_t syncWrite(const ofsn_context_t* context, const std::uint8_t* owner, std::uint64_t ownerLength,
    const SyncPathRequest& request, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint64_t* output) noexcept {
  if (!output || (!data && dataLength)) return OFSN_ERR_NULL_PTR;
  const auto shape = provider::validateTransfer(dataLength, 0);
  if (shape != OFSN_OK) return shape;
  return barrier([&] {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = begin(context, owner, ownerLength, request.uri, "filesystem.write", &ticket, &target);
    if (status != OFSN_OK) return status;
    std::unique_ptr<provider::PreparedOpen> prepared;
    status = target.provider->prepareOpen(
        target.resourceDomain, target.rootId, target.canonicalURI, true, &prepared);
    if (status != OFSN_OK) return status;
    auto action = [&]() -> ofsn_status_t {
      std::unique_ptr<provider::File> file;
      auto result = prepared->commit(&file);
      if (result != OFSN_OK) return result;
      return detail::writeAndClose(*file, data, dataLength, output);
    };
    return commit(ticket, action);
  });
}

ofsn_status_t syncOpen(const ofsn_context_t* context, const std::uint8_t* owner, std::uint64_t ownerLength,
    const SyncOpenRequest& request, std::uint8_t* companion, std::uint64_t companionCapacity,
    std::uint64_t* companionLength, ofsn_file_t** output) noexcept {
  if (!companionLength || !output || (!companion && companionCapacity)) return OFSN_ERR_NULL_PTR;
  if (request.mode != "r" && request.mode != "w" && request.mode != "wx") return OFSN_ERR_INVALID_ARG;
  if (!owner || ownerLength != OFSN_AUTHORITY_TOKEN_BYTES) return OFSN_ERR_INVALID_ARG;
  return barrier([&] {
    const bool exclusive = request.mode == "wx";
    const bool writable = request.mode == "w" || exclusive;
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = begin(context, owner, ownerLength, request.uri,
        writable ? "filesystem.write" : "filesystem.read", &ticket, &target);
    if (status != OFSN_OK) return status;
    if (companionCapacity < OFSN_AUTHORITY_TOKEN_BYTES) {
      *companionLength = OFSN_AUTHORITY_TOKEN_BYTES;
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    auto payload = std::make_unique<ManagedFile>();
    std::memcpy(payload->owner.data(), owner, OFSN_AUTHORITY_TOKEN_BYTES);
    payload->writable = writable;

    runtime::ResourceReservation reservation;
    status = runtime::reserveTypedResource(owner, ownerLength, runtime::ResourceKind::FilesystemFile,
        target.canonicalURI, target.rootId, kFileQuota,
        sizeof(ManagedFile) + provider::maximumFilePayloadBytes, &reservation);
    if (status != OFSN_OK) return status;
    std::unique_ptr<provider::PreparedOpen> prepared;
    status = exclusive
        ? target.provider->prepareExclusive(target.resourceDomain, target.rootId, target.canonicalURI, false, &prepared)
        : target.provider->prepareOpen(target.resourceDomain, target.rootId, target.canonicalURI, writable, &prepared);
    if (status != OFSN_OK) return status;
    struct Pending {
      provider::PreparedOpen* prepared;
      ManagedFile* payload;
    } pending{prepared.get(), payload.get()};

    std::uint64_t committedCompanionLen = 0;
    status = ticket.commitResource([](void* pointer) -> ofsn_status_t {
      auto& state = *static_cast<Pending*>(pointer);
      return state.prepared->commit(&state.payload->file);
    }, &pending, reservation, payload.get(), cleanupFile,
        payload->companion.data(), OFSN_AUTHORITY_TOKEN_BYTES, &committedCompanionLen);
    if (status == OFSN_OK) {
      auto* raw = payload.release();
      const std::uint64_t token = registerSyncFile(raw);
      if (token == 0) {
        auto rawCompanion = raw->companion;
        (void)runtime::cleanupOwnedResource(
            owner, ownerLength, rawCompanion.data(), committedCompanionLen,
            runtime::ResourceKind::FilesystemFile, raw);
        *output = nullptr;
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      *companionLength = committedCompanionLen;
      std::memcpy(companion, raw->companion.data(), OFSN_AUTHORITY_TOKEN_BYTES);
      *output = encodeSyncFileToken(token);
    }
    return status;
  });
}

ofsn_status_t handleRead(const ofsn_context_t* context, const std::uint8_t* owner, std::uint64_t ownerLength,
    ofsn_file_t* handle, const std::uint8_t* companion, std::uint64_t companionLength, std::uint64_t offset,
    std::uint64_t requested, std::uint64_t bufferLength, std::optional<std::uint64_t> position,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  if (!validRange(offset, requested, bufferLength)) return OFSN_ERR_INVALID_ARG;
  const auto shape = provider::validateTransfer(requested, position);
  if (shape != OFSN_OK) return shape;
  return barrier([&] {
    runtime::OperationTicket ticket;
    const auto status = owned(context, owner, ownerLength, handle, companion, companionLength, "filesystem.read", &ticket);
    if (status != OFSN_OK) return status;
    if (!output && !capacity) {
      *length = requested;
      return OFSN_OK;
    }
    if (capacity < requested) {
      *length = requested;
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    if (requested > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    auto action = [&](ManagedFile& payload) -> ofsn_status_t {
      // 暂存属于 Runtime 预算；fence 内先租约再分配，失败不读取或改变 cursor。
      runtime::WorkingMemoryLease memory;
      if (requested) {
        const auto reserved = ticket.reserveWorkingBytes(requested, &memory);
        if (reserved != OFSN_OK) return reserved;
      }
      std::vector<std::uint8_t> bytes(static_cast<std::size_t>(requested));
      std::uint64_t count = 0;
      const auto result = payload.file->read(bytes.data(), requested, position, &count);
      if (result != OFSN_OK) return result;
      if (count) std::memcpy(output, bytes.data(), static_cast<std::size_t>(count));
      *length = count;
      return OFSN_OK;
    };
    return commitOwned(ticket, action);
  });
}

ofsn_status_t handleWrite(const ofsn_context_t* context, const std::uint8_t* owner, std::uint64_t ownerLength,
    ofsn_file_t* handle, const std::uint8_t* companion, std::uint64_t companionLength, const std::uint8_t* data,
    std::uint64_t dataLength, std::uint64_t offset, std::uint64_t requested, std::uint64_t bufferLength,
    std::optional<std::uint64_t> position, std::uint64_t* output) noexcept {
  if (!output || (!data && dataLength)) return OFSN_ERR_NULL_PTR;
  if (dataLength != bufferLength || !validRange(offset, requested, bufferLength)
      || offset > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())) {
    return OFSN_ERR_INVALID_ARG;
  }
  const auto shape = provider::validateTransfer(requested, position);
  if (shape != OFSN_OK) return shape;
  return barrier([&] {
    runtime::OperationTicket ticket;
    const auto status = owned(context, owner, ownerLength, handle, companion, companionLength, "filesystem.write", &ticket);
    if (status != OFSN_OK) return status;
    auto action = [&](ManagedFile& payload) -> ofsn_status_t {
      if (!payload.writable) return OFSN_FILESYSTEM_IO_ERR_WRITE_BAD_DESCRIPTOR;
      std::uint64_t count = 0;
      const auto result = payload.file->write(
          data ? data + static_cast<std::size_t>(offset) : nullptr, requested, position, &count);
      if (result == OFSN_OK) *output = count;
      return result;
    };
    return commitOwned(ticket, action);
  });
}

ofsn_status_t handleClose(const ofsn_context_t* context, const std::uint8_t* owner, std::uint64_t ownerLength,
    ofsn_file_t* handle, const std::uint8_t* companion, std::uint64_t companionLength) noexcept {
  runtime::OperationTicket ticket;
  const auto status = owned(context, owner, ownerLength, handle, companion, companionLength, "filesystem.close", &ticket);
  if (status != OFSN_OK) return status;
  return ticket.commitCloseResource([](void* payload, void*) noexcept -> ofsn_status_t {
    auto* mf = static_cast<ManagedFile*>(payload);
    if (!mf || !mf->file) return OFSN_OK;
    const auto closeRes = mf->file->close();
    mf->file.reset();
    return closeRes;
  }, nullptr, true);
}

ofsn_status_t syncCreateDirectory(const ofsn_context_t* context, const std::uint8_t* owner, std::uint64_t ownerLength,
    const CreateDirectoryRequest& request) noexcept {
  return barrier([&] {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = begin(context, owner, ownerLength, request.uri, "filesystem.write", &ticket, &target);
    if (status != OFSN_OK) return status;
    std::unique_ptr<provider::PreparedCreateDirectory> prepared;
    status = target.provider->prepareCreateDirectory(
        target.resourceDomain, target.rootId, target.canonicalURI, request.recursive, &prepared);
    if (status != OFSN_OK) return status;
    auto action = [&] { return prepared->commit(); };
    return commit(ticket, action);
  });
}

ofsn_status_t cleanupManagedSyncFiles() noexcept {
  return barrier([]() -> ofsn_status_t {
    for (;;) {
      std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> owner{};
      std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> companion{};
      ManagedFile* target = nullptr;
      {
        std::lock_guard<std::mutex> lock(syncFileTableMutex());
        for (const std::uint64_t token : syncActiveTokens()) {
          auto** slot = syncFileTable().borrow(token);
          if (slot && *slot && !(*slot)->closing) {
            (*slot)->closing = true;
            owner = (*slot)->owner;
            companion = (*slot)->companion;
            target = *slot;
            break;
          }
        }
      }
      if (!target) break;
      (void)runtime::cleanupOwnedResource(
          owner.data(), OFSN_AUTHORITY_TOKEN_BYTES,
          companion.data(), OFSN_AUTHORITY_TOKEN_BYTES,
          runtime::ResourceKind::FilesystemFile, target);
      unregisterSyncFile(target);
    }
    return OFSN_OK;
  });
}

}  // namespace ofsl::filesystem_io
