// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// Filesystem 文件锁句柄核心：全部经 Runtime OperationTicket 与 PAL Provider 执行，严禁绕过沙箱访问宿主路径。
#include "filesystem_lock_core.h"

#include "../../c_api/ofsn_filesystem_lock.h"
#include "../../pal/filesystem/filesystem_provider.hpp"
#include "../../runtime/ofsn_authority.h"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_status.h"

#include <array>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <vector>

struct ofsn_lock_handle final {
  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> owner{};
  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> companion{};
  std::unique_ptr<ofsl::pal::filesystem::File> file;
  std::uint64_t token = 0;
  std::size_t activeIndex = 0;
  bool writable = false;
  bool closing = false;
};

namespace ofsl::filesystem_lock {
namespace runtime = ofsl::runtime;
namespace provider = ofsl::pal::filesystem;

ofsn_status_t generatedCanonicalEncodeExtendedMetadata(
    const ExtendedMetadata&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

constexpr std::size_t kMaxLockSlots = 128;

using LockHandleTable = ofsl::runtime::l0::GenerationalHandleTable<ofsn_lock_handle*, 16U>;

std::mutex lockTableMutex;
LockHandleTable lockTable{
    ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::OsIoDefault),
    LockHandleTable::maxPlatformPointerGeneration()};
std::vector<std::uint64_t> lockActiveTokens;

ofsn_lock_handle_t* encodeLockToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_lock_handle_t*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeLockToken(const ofsn_lock_handle_t* handle) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
}

std::uint64_t registerLockSlot(ofsn_lock_handle* state) noexcept {
  if (!state) return 0;
  std::lock_guard<std::mutex> lock(lockTableMutex);
  const std::uint64_t token = lockTable.allocate(state);
  if (token == 0) return 0;
  try {
    lockActiveTokens.push_back(token);
  } catch (...) {
    lockTable.release(token);
    return 0;
  }
  state->token = token;
  state->activeIndex = lockActiveTokens.size() - 1U;
  return token;
}

void unregisterLockSlot(ofsn_lock_handle* state) noexcept {
  if (!state || state->token == 0) return;
  std::lock_guard<std::mutex> lock(lockTableMutex);
  auto** slot = lockTable.borrow(state->token);
  if (slot != nullptr && *slot == state) {
    const std::size_t index = state->activeIndex;
    if (index < lockActiveTokens.size() && lockActiveTokens[index] == state->token) {
      const std::size_t lastIndex = lockActiveTokens.size() - 1U;
      if (index != lastIndex) {
        const std::uint64_t movedToken = lockActiveTokens[lastIndex];
        lockActiveTokens[index] = movedToken;
        if (auto** movedSlot = lockTable.borrow(movedToken);
            movedSlot != nullptr && *movedSlot != nullptr) {
          (*movedSlot)->activeIndex = index;
        }
      }
      lockActiveTokens.pop_back();
    }
    lockTable.release(state->token);
  }
  state->token = 0;
}

bool findLockSlot(ofsn_lock_handle_t* handle,
    ofsn_lock_handle** rawStateOut,
    std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES>* ownerOut,
    std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES>* companionOut,
    bool markClosing = false) noexcept {
  if (!handle) return false;
  std::lock_guard<std::mutex> lock(lockTableMutex);
  auto** slot = lockTable.borrow(decodeLockToken(handle));
  if (slot == nullptr || *slot == nullptr) return false;
  ofsn_lock_handle* const state = *slot;
  if (state->closing) return false;
  if (rawStateOut) *rawStateOut = state;
  if (ownerOut) *ownerOut = state->owner;
  if (companionOut) *companionOut = state->companion;
  if (markClosing) state->closing = true;
  return true;
}

void cleanupLockState(void* payload) noexcept {
  auto* state = static_cast<ofsn_lock_handle*>(payload);
  if (!state) return;
  unregisterLockSlot(state);
  if (state->file) {
    (void)state->file->unlock();
    (void)state->file->close();
    state->file.reset();
  }
  delete state;
}

template <typename Callback>
ofsn_status_t barrier(Callback&& callback) noexcept {
  ofsn_status_t result = OFSN_ERR_INTERNAL;
  const auto exceptionStatus = runtime::invokeWithExceptionStatus([&] { result = callback(); });
  return exceptionStatus == OFSN_OK ? result : exceptionStatus;
}

template <typename Callback>
ofsn_status_t commitOwnedLock(runtime::OperationTicket& ticket, Callback& callback) noexcept {
  return ticket.commitOwnedResource([](void* payload, void* pointer) {
    return (*static_cast<Callback*>(pointer))(*static_cast<ofsn_lock_handle*>(payload));
  }, &callback);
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

ofsn_status_t mapPalError(ofsn_status_t status) noexcept {
  if (status == OFSN_OK) return OFSN_OK;
  switch (provider::classifyFilesystemStatus(status)) {
    case provider::ErrorCategory::Ok: return OFSN_OK;
    case provider::ErrorCategory::NotFound: return OFSN_FILESYSTEM_LOCK_ERR_NOT_FOUND;
    case provider::ErrorCategory::IsDirectory: return OFSN_FILESYSTEM_LOCK_ERR_IS_DIRECTORY;
    case provider::ErrorCategory::AccessDenied: return OFSN_FILESYSTEM_LOCK_ERR_ACCESS_DENIED;
    case provider::ErrorCategory::Busy: return OFSN_FILESYSTEM_LOCK_ERR_LOCK_CONFLICT;
    case provider::ErrorCategory::Io: return OFSN_FILESYSTEM_LOCK_ERR_IO_FAILED;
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

ofsn_status_t ownerCleanup() noexcept {
  return barrier([]() -> ofsn_status_t {
    for (;;) {
      std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> owner{};
      std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> companion{};
      ofsn_lock_handle* target = nullptr;
      {
        std::lock_guard<std::mutex> lock(lockTableMutex);
        for (const std::uint64_t token : lockActiveTokens) {
          auto** slot = lockTable.borrow(token);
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
      // 仅经 Runtime 唯一登记路径清理：无论成功与否均不得在外部重复 delete，避免 Double-Free / UAF。
      (void)runtime::cleanupOwnedResource(
          owner.data(), OFSN_AUTHORITY_TOKEN_BYTES,
          companion.data(), OFSN_AUTHORITY_TOKEN_BYTES,
          runtime::ResourceKind::FilesystemFile, target);
    }
    return OFSN_OK;
  });
}

ofsn_status_t openLockHandle(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const LockOpenRequest& request,
    ofsn_lock_handle_t** out_handle) noexcept {
  if (!out_handle) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
  return barrier([&]() -> ofsn_status_t {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = request.writable
        ? beginPathOpWithScope(context, owner, owner_len, request.uri,
            "filesystem.lock", "filesystem.write", &ticket, &target)
        : beginPathOp(context, owner, owner_len, request.uri,
            "filesystem.lock", &ticket, &target);
    if (status != OFSN_OK) return status;

    auto state = std::make_unique<ofsn_lock_handle>();
    std::memcpy(state->owner.data(), owner, OFSN_AUTHORITY_TOKEN_BYTES);
    state->writable = request.writable;

    runtime::ResourceReservation reservation;
    status = runtime::reserveTypedResource(owner, owner_len, runtime::ResourceKind::FilesystemFile,
        target.canonicalURI, target.rootId, kMaxLockSlots,
        sizeof(ofsn_lock_handle) + provider::maximumFilePayloadBytes, &reservation);
    if (status != OFSN_OK) return status;

    std::unique_ptr<provider::PreparedOpen> prepared;
    status = target.provider->prepareOpen(
        target.resourceDomain, target.rootId, target.canonicalURI, request.writable, false, &prepared);
    if (status != OFSN_OK) return mapPalError(status);

    struct Pending final {
      provider::PreparedOpen* prepared;
      ofsn_lock_handle* state;
      bool exclusive;
      bool nonBlocking;
    } pending{prepared.get(), state.get(), request.exclusive, request.nonBlocking};

    std::uint64_t companionLen = 0;
    status = ticket.commitResource([](void* raw) -> ofsn_status_t {
      auto& p = *static_cast<Pending*>(raw);
      auto res = p.prepared->commit(&p.state->file);
      if (res != OFSN_OK) return mapPalError(res);
      res = p.state->file->lock(p.exclusive, p.nonBlocking);
      if (res != OFSN_OK) {
        (void)p.state->file->close();
        p.state->file.reset();
        return mapPalError(res);
      }
      return OFSN_OK;
    }, &pending, reservation, state.get(), cleanupLockState,
        state->companion.data(), OFSN_AUTHORITY_TOKEN_BYTES, &companionLen);

    if (status == OFSN_OK) {
      auto* rawState = state.release();
      const std::uint64_t token = registerLockSlot(rawState);
      if (token == 0) {
        // 先拷贝 token 到栈上，避免 cleanupOwnedResource 释放 rawState 后访问触发 UAF。
        auto companion = rawState->companion;
        (void)runtime::cleanupOwnedResource(
            owner, owner_len, companion.data(), companionLen,
            runtime::ResourceKind::FilesystemFile, rawState);
        *out_handle = nullptr;
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      *out_handle = encodeLockToken(token);
    } else {
      *out_handle = nullptr;
    }
    return status;
  });
}

ofsn_status_t handleFstat(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, ofsn_lock_handle_t* handle,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  if (!handle) return OFSN_ERR_NOT_INITIALIZED;
  if (!out_len || (!out_buf && out_cap)) return OFSN_ERR_NULL_PTR;
  return barrier([&]() -> ofsn_status_t {
    ofsn_lock_handle* rawState = nullptr;
    std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> companion{};
    if (!findLockSlot(handle, &rawState, nullptr, &companion)) return OFSN_ERR_PERMISSION_DENIED;
    runtime::OperationTicket ticket;
    auto status = runtime::beginOwnedResourceOperation(
        owner, owner_len, context, companion.data(), OFSN_AUTHORITY_TOKEN_BYTES,
        runtime::ResourceKind::FilesystemFile, rawState, "filesystem.metadata", &ticket);
    if (status != OFSN_OK) return status;
    provider::ExtendedMetadata palMeta{};
    auto action = [&](ofsn_lock_handle& state) -> ofsn_status_t {
      if (!state.file) return OFSN_FILESYSTEM_LOCK_ERR_IO_FAILED;
      return mapPalError(state.file->statEx(&palMeta));
    };
    status = commitOwnedLock(ticket, action);
    if (status != OFSN_OK) return status;
    ExtendedMetadata encoded{};
    copyExtendedMetadata(palMeta, &encoded);
    return encodeComposite(generatedCanonicalEncodeExtendedMetadata, encoded, out_buf, out_cap, out_len);
  });
}

ofsn_status_t handleFsync(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, ofsn_lock_handle_t* handle) noexcept {
  if (!handle) return OFSN_ERR_NOT_INITIALIZED;
  return barrier([&]() -> ofsn_status_t {
    ofsn_lock_handle* rawState = nullptr;
    std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> companion{};
    if (!findLockSlot(handle, &rawState, nullptr, &companion)) return OFSN_ERR_PERMISSION_DENIED;
    runtime::OperationTicket ticket;
    auto status = runtime::beginOwnedResourceOperation(
        owner, owner_len, context, companion.data(), OFSN_AUTHORITY_TOKEN_BYTES,
        runtime::ResourceKind::FilesystemFile, rawState, "filesystem.write", &ticket);
    if (status != OFSN_OK) return status;
    auto action = [&](ofsn_lock_handle& state) -> ofsn_status_t {
      if (!state.file) return OFSN_FILESYSTEM_LOCK_ERR_IO_FAILED;
      return mapPalError(state.file->sync());
    };
    return commitOwnedLock(ticket, action);
  });
}

ofsn_status_t handleFtruncate(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, ofsn_lock_handle_t* handle, std::uint64_t length) noexcept {
  if (!handle) return OFSN_ERR_NOT_INITIALIZED;
  if (length > static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)())) {
    return OFSN_FILESYSTEM_LOCK_ERR_INVALID_SIZE;
  }
  return barrier([&]() -> ofsn_status_t {
    ofsn_lock_handle* rawState = nullptr;
    std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> companion{};
    if (!findLockSlot(handle, &rawState, nullptr, &companion)) return OFSN_ERR_PERMISSION_DENIED;
    runtime::OperationTicket ticket;
    auto status = runtime::beginOwnedResourceOperation(
        owner, owner_len, context, companion.data(), OFSN_AUTHORITY_TOKEN_BYTES,
        runtime::ResourceKind::FilesystemFile, rawState, "filesystem.write", &ticket);
    if (status != OFSN_OK) return status;
    auto action = [&](ofsn_lock_handle& state) -> ofsn_status_t {
      if (!state.file) return OFSN_FILESYSTEM_LOCK_ERR_IO_FAILED;
      return mapPalError(state.file->truncateTo(length));
    };
    return commitOwnedLock(ticket, action);
  });
}

// 依据 VIR-009：线性化销毁方法不设前置权限拦截，直接沿槽位登记释放文件锁与句柄。
ofsn_status_t unlockAndClose(ofsn_lock_handle_t* handle) noexcept {
  if (!handle) return OFSN_ERR_NOT_INITIALIZED;
  return barrier([&]() -> ofsn_status_t {
    ofsn_lock_handle* rawState = nullptr;
    std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> owner{};
    std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> companion{};
    if (!findLockSlot(handle, &rawState, &owner, &companion, true)) return OFSN_ERR_NOT_INITIALIZED;
    ofsn_status_t ioError = OFSN_OK;
    const auto status = runtime::closeOwnedResource(
        owner.data(), OFSN_AUTHORITY_TOKEN_BYTES,
        companion.data(), OFSN_AUTHORITY_TOKEN_BYTES,
        runtime::ResourceKind::FilesystemFile, rawState,
        [](void* payload, void* request) noexcept -> ofsn_status_t {
          auto* state = static_cast<ofsn_lock_handle*>(payload);
          auto* errOut = static_cast<ofsn_status_t*>(request);
          if (state && state->file) {
            const auto unlockStatus = state->file->unlock();
            const auto closeStatus = state->file->close();
            state->file.reset();
            if (unlockStatus != OFSN_OK) {
              *errOut = mapPalError(unlockStatus);
            } else if (closeStatus != OFSN_OK) {
              *errOut = mapPalError(closeStatus);
            }
          }
          // 始终返回 OFSN_OK 确保 Runtime 注销并释放 resource，避免悬垂指针与 Double-Free。
          return OFSN_OK;
        }, &ioError);
    if (status != OFSN_OK) return status;
    return ioError;
  });
}

}  // namespace ofsl::filesystem_lock
