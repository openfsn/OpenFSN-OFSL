// @aiep ofsl-filesystem-plan-0006-v2-13-libuv-expansion#feature/plan0006-libuv-core-impl
// libuv 文件 I/O 与错误映射仅由 filesystem PAL 调用；Core 只持有平台中立接口。
#pragma once

#include "filesystem_errors.hpp"

#if defined(OFSL_FILESYSTEM_USE_LIBUV) && OFSL_FILESYSTEM_USE_LIBUV && !defined(__EMSCRIPTEN__)

#if defined(_WIN32) && !defined(NOMINMAX)
#define NOMINMAX
#endif

#include <uv.h>

#include <cstdint>
#include <limits>

#if defined(_WIN32)
#include <io.h>
#endif

namespace ofsl::pal::filesystem::detail {

inline constexpr std::uint64_t kLibuvChunkBytes = 65536ULL;
inline constexpr std::uint64_t kLibuvMaxOffset =
    static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)());

inline ofsn_status_t mapLibuvError(int error, ErrorOperation operation) noexcept {
  ErrorCondition condition = ErrorCondition::Unclassified;
  switch (error) {
    case UV_ENOENT: condition = ErrorCondition::NotFound; break;
    case UV_EACCES: condition = ErrorCondition::AccessDenied; break;
    case UV_EPERM: condition = ErrorCondition::OperationNotPermitted; break;
    case UV_EISDIR: condition = ErrorCondition::IsDirectory; break;
    case UV_ENOTDIR: condition = ErrorCondition::ParentNotDirectory; break;
    case UV_EBADF: condition = ErrorCondition::BadDescriptor; break;
    case UV_ENOSPC: condition = ErrorCondition::NoSpace; break;
    case UV_EMFILE: condition = ErrorCondition::TooManyOpenFiles; break;
    case UV_ENFILE: condition = ErrorCondition::FileTableFull; break;
    case UV_ENOMEM: condition = ErrorCondition::OutOfMemory; break;
    case UV_EBUSY:
    case UV_EAGAIN: condition = ErrorCondition::Busy; break;
    case UV_EIO: condition = ErrorCondition::Io; break;
    case UV_ENAMETOOLONG: condition = ErrorCondition::NameTooLong; break;
    case UV_ENOSYS:
    case UV_ENOTSUP: condition = ErrorCondition::Unsupported; break;
    case UV_ELOOP: return OFSN_ERR_PERMISSION_DENIED;
    case UV_EFBIG: condition = ErrorCondition::FileTooLarge; break;
    case UV_EEXIST: condition = ErrorCondition::AlreadyExists; break;
    case UV_EINTR: condition = ErrorCondition::Interrupted; break;
    default: break;
  }
  return filesystemError(operation, condition);
}

inline ofsn_status_t closeLibuvFd(int fd) noexcept {
  if (fd < 0) return filesystemError(ErrorOperation::Close, ErrorCondition::BadDescriptor);
#if defined(_WIN32)
  // libuv 会跳过标准 fd；仍显式回收被宿主意外交给本层的 0–2。
  if (fd <= 2) {
    return _close(fd) == 0 ? OFSN_OK
        : filesystemError(ErrorOperation::Close, ErrorCondition::Io);
  }
#endif
  uv_fs_t request{};
  const int result = uv_fs_close(nullptr, &request, fd, nullptr);
  uv_fs_req_cleanup(&request);
  return result < 0 ? mapLibuvError(result, ErrorOperation::Close) : OFSN_OK;
}

inline ofsn_status_t readLibuvFd(
    int fd, std::uint64_t offset, bool hasLength, std::uint64_t requestedLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* outputLength) noexcept {
  if (outputLength == nullptr || (output == nullptr && capacity != 0U)) {
    (void)closeLibuvFd(fd);
    return OFSN_ERR_NULL_PTR;
  }
  if (offset > kLibuvMaxOffset || (hasLength && requestedLength > kLibuvMaxOffset - offset)) {
    (void)closeLibuvFd(fd);
    return OFSN_ERR_INVALID_ARG;
  }

  const std::uint64_t targetLimit = hasLength
      ? (requestedLength < capacity ? requestedLength : capacity)
      : capacity;
  std::uint64_t totalRead = 0;
  std::uint64_t currentOffset = offset;
  ofsn_status_t ioStatus = OFSN_OK;
  bool hitEof = false;
  while (totalRead < targetLimit && currentOffset < kLibuvMaxOffset) {
    const auto remaining = targetLimit - totalRead;
    const auto maxByOffset = kLibuvMaxOffset - currentOffset;
    auto bounded = remaining < maxByOffset ? remaining : maxByOffset;
    if (bounded > kLibuvChunkBytes) bounded = kLibuvChunkBytes;
    const auto chunkLength = static_cast<unsigned int>(bounded);
    uv_buf_t buffer = uv_buf_init(
        reinterpret_cast<char*>(output + static_cast<std::size_t>(totalRead)), chunkLength);
    uv_fs_t request{};
    const int result = uv_fs_read(nullptr, &request, fd, &buffer, 1U,
        static_cast<std::int64_t>(currentOffset), nullptr);
    uv_fs_req_cleanup(&request);
    if (result == UV_EINTR) continue;
    if (result < 0) {
      ioStatus = mapLibuvError(result, ErrorOperation::Read);
      break;
    }
    if (result == 0) {
      hitEof = true;
      break;
    }
    totalRead += static_cast<std::uint64_t>(result);
    currentOffset += static_cast<std::uint64_t>(result);
  }

  const bool callerWantedMoreThanCapacity = !hasLength || requestedLength > capacity;
  if (ioStatus == OFSN_OK && callerWantedMoreThanCapacity && !hitEof
      && totalRead == capacity && currentOffset < kLibuvMaxOffset) {
    char probeByte = 0;
    uv_buf_t probeBuffer = uv_buf_init(&probeByte, 1U);
    uv_fs_t probeRequest{};
    int result = UV_EINTR;
    while (result == UV_EINTR) {
      result = uv_fs_read(nullptr, &probeRequest, fd, &probeBuffer, 1U,
          static_cast<std::int64_t>(currentOffset), nullptr);
      uv_fs_req_cleanup(&probeRequest);
    }
    if (result < 0) ioStatus = mapLibuvError(result, ErrorOperation::Read);
    else if (result > 0) {
      *outputLength = capacity < (std::numeric_limits<std::uint64_t>::max)()
          ? capacity + 1U : capacity;
      ioStatus = OFSN_ERR_BUFFER_TOO_SMALL;
    }
  }

  const auto closeStatus = closeLibuvFd(fd);
  if (ioStatus != OFSN_OK) return ioStatus;
  if (closeStatus != OFSN_OK) return closeStatus;
  *outputLength = totalRead;
  return OFSN_OK;
}

inline ofsn_status_t writeLibuvFd(
    int fd, std::uint64_t offset, const std::uint8_t* data,
    std::uint64_t dataLength, std::uint64_t* outputWritten) noexcept {
  if (outputWritten == nullptr || (data == nullptr && dataLength != 0U)) {
    (void)closeLibuvFd(fd);
    return OFSN_ERR_NULL_PTR;
  }
  if (offset > kLibuvMaxOffset || dataLength > kLibuvMaxOffset - offset) {
    (void)closeLibuvFd(fd);
    return OFSN_ERR_INVALID_ARG;
  }

  std::uint64_t totalWritten = 0;
  std::uint64_t currentOffset = offset;
  ofsn_status_t ioStatus = OFSN_OK;
  while (totalWritten < dataLength) {
    const auto remaining = dataLength - totalWritten;
    const auto chunkLength = static_cast<unsigned int>(
        remaining < kLibuvChunkBytes ? remaining : kLibuvChunkBytes);
    uv_buf_t buffer = uv_buf_init(
        const_cast<char*>(reinterpret_cast<const char*>(data + static_cast<std::size_t>(totalWritten))),
        chunkLength);
    uv_fs_t request{};
    const int result = uv_fs_write(nullptr, &request, fd, &buffer, 1U,
        static_cast<std::int64_t>(currentOffset), nullptr);
    uv_fs_req_cleanup(&request);
    if (result == UV_EINTR) continue;
    if (result < 0) {
      ioStatus = mapLibuvError(result, ErrorOperation::Write);
      break;
    }
    if (result == 0) {
      ioStatus = filesystemError(ErrorOperation::Write, ErrorCondition::Io);
      break;
    }
    totalWritten += static_cast<std::uint64_t>(result);
    currentOffset += static_cast<std::uint64_t>(result);
  }

  const auto closeStatus = closeLibuvFd(fd);
  if (ioStatus != OFSN_OK) return ioStatus;
  if (closeStatus != OFSN_OK) return closeStatus;
  *outputWritten = totalWritten;
  return OFSN_OK;
}

}  // namespace ofsl::pal::filesystem::detail

#endif
