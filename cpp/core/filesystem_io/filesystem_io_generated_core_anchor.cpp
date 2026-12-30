// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// WHY：该适配器只在 raw C seam 与唯一 typed FilesystemCore（filesystem_io）之间转换，并提供共享内存核与遗留句柄清理。
#include "filesystem_io_core.h"

#include "../../c_api/ofsn_filesystem_io.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"

#include <cstdint>
#include <cstring>
#include <exception>
#include <mutex>
#include <new>
#include <string_view>
#include <vector>

struct ofsn_file final {
  std::uint64_t value = 0;
  std::string uri;
  std::size_t activeIndex = 0;
};

namespace ofsl::filesystem_io {

ofsn_status_t generatedCanonicalDecodeCopyRequest(
    const std::uint8_t*, std::uint64_t, CopyRequest*) noexcept;
ofsn_status_t generatedCanonicalDecodeMoveRequest(
    const std::uint8_t*, std::uint64_t, MoveRequest*) noexcept;
ofsn_status_t generatedCanonicalDecodeOpenFileRequest(
    const std::uint8_t*, std::uint64_t, OpenFileRequest*) noexcept;
ofsn_status_t generatedCanonicalDecodePathRequest(
    const std::uint8_t*, std::uint64_t, PathRequest*) noexcept;
ofsn_status_t generatedCanonicalDecodeReadFileRequest(
    const std::uint8_t*, std::uint64_t, ReadFileRequest*) noexcept;
ofsn_status_t generatedCanonicalDecodeWriteFileRequest(
    const std::uint8_t*, std::uint64_t, WriteFileRequest*) noexcept;
ofsn_status_t generatedCanonicalDecodeCreateDirectoryRequest(
    const std::uint8_t*, std::uint64_t, CreateDirectoryRequest*) noexcept;

namespace {

// sharedLegacyCore 与 sharedLegacyCoreMutex 现定义于 filesystem_io_core.cpp，
// 供同 binaryUnit 的 filesystem_meta 独立目标链接复用。
FilesystemCore& generatedCore() noexcept {
  return sharedLegacyCore();
}

std::mutex& generatedCoreMutex() noexcept {
  return sharedLegacyCoreMutex();
}

using LegacyFileHandleTable = ofsl::runtime::l0::GenerationalHandleTable<ofsn_file, 16U>;

LegacyFileHandleTable& activeHandleTable() noexcept {
  static LegacyFileHandleTable table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::OsIoDefault),
      LegacyFileHandleTable::maxPlatformPointerGeneration()};
  return table;
}

std::vector<std::uint64_t>& activeHandleTokens() noexcept {
  static std::vector<std::uint64_t> tokens;
  return tokens;
}

ofsn_file_t* encodeLegacyFileToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_file_t*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeLegacyFileToken(const ofsn_file_t* handle) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
}

void removeLegacyFileToken(const std::size_t index) noexcept {
  auto& tokens = activeHandleTokens();
  if (index >= tokens.size()) return;
  const std::size_t lastIndex = tokens.size() - 1U;
  if (index != lastIndex) {
    const std::uint64_t movedToken = tokens[lastIndex];
    tokens[index] = movedToken;
    if (auto* movedEntry = activeHandleTable().borrow(movedToken); movedEntry != nullptr) {
      movedEntry->activeIndex = index;
    }
  }
  tokens.pop_back();
}

ofsn_status_t statusFromCurrentException() noexcept {
  try {
    throw;
  } catch (const NotFound&) {
    return OFSN_FILESYSTEM_IO_ERR_NOT_FOUND;
  } catch (const AlreadyExists&) {
    return OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS;
  } catch (...) {
    return static_cast<ofsn_status_t>(
        ofsl::runtime::statusFromException(std::current_exception()));
  }
}

template <typename Callback>
ofsn_status_t invokeCore(Callback&& callback) noexcept {
  try {
    std::lock_guard<std::mutex> lock(generatedCoreMutex());
    return callback(generatedCore());
  } catch (...) {
    return statusFromCurrentException();
  }
}

ofsn_status_t writeBytes(
    const std::vector<std::uint8_t>& value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  *requiredLength = static_cast<std::uint64_t>(value.size());
  if (output == nullptr && capacity == 0) return OFSN_OK;
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < value.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!value.empty()) std::memcpy(output, value.data(), value.size());
  return OFSN_OK;
}

bool isOutputQuery(
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength,
    ofsn_status_t* status) noexcept {
  if (requiredLength == nullptr) {
    *status = OFSN_ERR_NULL_PTR;
    return true;
  }
  if (output == nullptr && capacity == 0) {
    *requiredLength = 0;
    *status = OFSN_OK;
    return true;
  }
  if (output == nullptr) {
    *status = OFSN_ERR_NULL_PTR;
    return true;
  }
  return false;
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
    validateFilesystemUri(uri);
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

}  // namespace

ofsn_status_t open(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    ofsn_file_t** output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  OpenFileRequest typedRequest;
  const auto decoded = generatedCanonicalDecodeOpenFileRequest(request, requestLength, &typedRequest);
  if (decoded != OFSN_OK) return decoded;
  const auto permitted = requirePermission(auth, "filesystem.read");
  if (permitted != OFSN_OK) return permitted;
  const auto authorized = requireUriGrant(auth, typedRequest.uri, "read");
  if (authorized != OFSN_OK) return authorized;
  ofsn_file_t* encoded = nullptr;
  const auto status = invokeCore([&](FilesystemCore& core) {
    const std::uint64_t coreValue = core.open(typedRequest);
    const std::uint64_t token = activeHandleTable().allocate(
        ofsn_file{coreValue, typedRequest.uri, activeHandleTokens().size()});
    if (token == 0) {
      core.close(coreValue);
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    try {
      activeHandleTokens().push_back(token);
    } catch (...) {
      activeHandleTable().release(token);
      core.close(coreValue);
      throw;
    }
    encoded = encodeLegacyFileToken(token);
    return OFSN_OK;
  });
  if (status != OFSN_OK) return status;
  *output = encoded;
  return OFSN_OK;
}

ofsn_status_t read(
    const ofsn_context_t* auth,
    ofsn_file_t* handle,
    std::int64_t length,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (handle == nullptr) return OFSN_ERR_NULL_PTR;
  if (auth == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  return invokeCore([&](FilesystemCore& core) {
    const auto* entry = activeHandleTable().borrow(decodeLegacyFileToken(handle));
    if (entry == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    // 在持有句柄表锁的前提下复验权限与打开时记录的 URI grant，防止跨上下文越权读取。
    const auto permitted = requirePermission(auth, "filesystem.read");
    if (permitted != OFSN_OK) return permitted;
    const auto authorized = requireUriGrant(auth, entry->uri, "read");
    if (authorized != OFSN_OK) return authorized;
    return writeBytes(core.read(entry->value, length), output, capacity, requiredLength);
  });
}

// 依据 VIR-009：线性化销毁方法不设前置权限拦截，允许句柄随时清理释放。
ofsn_status_t close(ofsn_file_t* handle) noexcept {
  if (handle == nullptr) return OFSN_ERR_NULL_PTR;
  return invokeCore([&](FilesystemCore& core) {
    const std::uint64_t token = decodeLegacyFileToken(handle);
    auto* entry = activeHandleTable().borrow(token);
    if (entry == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    core.close(entry->value);
    removeLegacyFileToken(entry->activeIndex);
    activeHandleTable().release(token);
    return OFSN_OK;
  });
}

ofsn_status_t readFile(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  ReadFileRequest typedRequest;
  const auto decoded = generatedCanonicalDecodeReadFileRequest(request, requestLength, &typedRequest);
  if (decoded != OFSN_OK) return decoded;
  const auto authorized = requireUriGrant(auth, typedRequest.uri, "read");
  if (authorized != OFSN_OK) return authorized;
  return invokeCore([&](FilesystemCore& core) {
    return writeBytes(core.readFile(typedRequest), output, capacity, requiredLength);
  });
}

ofsn_status_t writeFile(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  WriteFileRequest typedRequest;
  const auto decoded = generatedCanonicalDecodeWriteFileRequest(request, requestLength, &typedRequest);
  if (decoded != OFSN_OK) return decoded;
  const auto authorized = requireUriGrant(auth, typedRequest.uri, "write");
  if (authorized != OFSN_OK) return authorized;
  ofsn_status_t queryStatus = OFSN_OK;
  if (isOutputQuery(output, capacity, requiredLength, &queryStatus)) return queryStatus;
  return invokeCore([&](FilesystemCore& core) {
    return writeBytes(core.writeFile(typedRequest), output, capacity, requiredLength);
  });
}

ofsn_status_t remove(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  PathRequest typedRequest;
  const auto decoded = generatedCanonicalDecodePathRequest(request, requestLength, &typedRequest);
  if (decoded != OFSN_OK) return decoded;
  const auto authorized = requireUriGrant(auth, typedRequest.uri, "write");
  if (authorized != OFSN_OK) return authorized;
  ofsn_status_t queryStatus = OFSN_OK;
  if (isOutputQuery(output, capacity, requiredLength, &queryStatus)) return queryStatus;
  return invokeCore([&](FilesystemCore& core) {
    return writeBytes(core.remove(typedRequest), output, capacity, requiredLength);
  });
}

ofsn_status_t copy(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  CopyRequest typedRequest;
  const auto decoded = generatedCanonicalDecodeCopyRequest(request, requestLength, &typedRequest);
  if (decoded != OFSN_OK) return decoded;
  auto authorized = requireUriGrant(auth, typedRequest.sourceUri, "read");
  if (authorized != OFSN_OK) return authorized;
  authorized = requireUriGrant(auth, typedRequest.targetUri, "write");
  if (authorized != OFSN_OK) return authorized;
  ofsn_status_t queryStatus = OFSN_OK;
  if (isOutputQuery(output, capacity, requiredLength, &queryStatus)) return queryStatus;
  return invokeCore([&](FilesystemCore& core) {
    return writeBytes(core.copy(typedRequest), output, capacity, requiredLength);
  });
}

ofsn_status_t move(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  MoveRequest typedRequest;
  const auto decoded = generatedCanonicalDecodeMoveRequest(request, requestLength, &typedRequest);
  if (decoded != OFSN_OK) return decoded;
  auto authorized = requireUriGrant(auth, typedRequest.sourceUri, "read");
  if (authorized != OFSN_OK) return authorized;
  authorized = requireUriGrant(auth, typedRequest.targetUri, "write");
  if (authorized != OFSN_OK) return authorized;
  ofsn_status_t queryStatus = OFSN_OK;
  if (isOutputQuery(output, capacity, requiredLength, &queryStatus)) return queryStatus;
  return invokeCore([&](FilesystemCore& core) {
    return writeBytes(core.move(typedRequest), output, capacity, requiredLength);
  });
}

ofsn_status_t createDirectory(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength) noexcept {
  CreateDirectoryRequest typedRequest;
  const auto decoded = generatedCanonicalDecodeCreateDirectoryRequest(request, requestLength, &typedRequest);
  if (decoded != OFSN_OK) return decoded;
  const auto authorized = requireUriGrant(auth, typedRequest.uri, "write");
  if (authorized != OFSN_OK) return authorized;
  return invokeCore([&](FilesystemCore& core) {
    return static_cast<ofsn_status_t>(core.createDirectory(typedRequest));
  });
}

ofsn_status_t cleanupLegacyHandles() noexcept {
  return invokeCore([&](FilesystemCore& core) {
    for (const std::uint64_t token : activeHandleTokens()) {
      if (const auto* entry = activeHandleTable().borrow(token); entry != nullptr) {
        core.close(entry->value);
      }
      activeHandleTable().release(token);
    }
    activeHandleTokens().clear();
    return OFSN_OK;
  });
}

}  // namespace ofsl::filesystem_io
