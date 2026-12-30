// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// filesystem_mmap 只读内存映射核心：常规文件强校验、256 MiB 硬顶、SEH/SIGBUS 截断故障防护与线性化句柄表。

#include "filesystem_mmap_core.h"

#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_security_limits.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <memory>
#include <mutex>

#if !defined(__EMSCRIPTEN__)
#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <cerrno>
#include <csignal>
#include <csetjmp>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#endif
#endif

namespace ofsl::filesystem_mmap {
namespace {

using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

constexpr std::uint64_t kHardMmapMaxBytes = OFSN_LIMIT_MMAP_MAX_BYTES_HARD_MAX;
constexpr std::uint64_t kHardSliceReadBytes = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
constexpr std::size_t kMaxMappings = static_cast<std::size_t>(OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_DEFAULT);

#if !defined(__EMSCRIPTEN__)

#if defined(_WIN32)

[[nodiscard]] bool utf8ToWide(const char* data, std::size_t len, ValueStorage<wchar_t>* out) {
  out->clear();
  if (len == 0U) return false;
  const int needed = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, data, static_cast<int>(len), nullptr, 0);
  if (needed <= 0) return false;
  out->resize(static_cast<std::size_t>(needed) + 1U, L'\0');
  const int written = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, data, static_cast<int>(len), out->data(), needed);
  if (written != needed) return false;
  (*out)[static_cast<std::size_t>(needed)] = L'\0';
  return true;
}

// 隔离 Windows SEH 页错保护：仅含标量参数，捕获截断导致的 EXCEPTION_IN_PAGE_ERROR 转为 SIGBUS_FAULT。
[[nodiscard]] bool copyMappedBytesProtected(
    std::uint8_t* dst,
    const std::uint8_t* src,
    std::size_t len) noexcept {
  __try {
    std::memcpy(dst, src, len);
    return true;
  } __except (
      GetExceptionCode() == EXCEPTION_IN_PAGE_ERROR
          ? EXCEPTION_EXECUTE_HANDLER
          : EXCEPTION_CONTINUE_SEARCH) {
    return false;
  }
}

struct MappingRecord final {
  std::mutex ioMutex;
  HANDLE fileHandle = INVALID_HANDLE_VALUE;
  HANDLE mapHandle = nullptr;
  const std::uint8_t* viewPtr = nullptr;
  std::uint64_t byteLength = 0U;
  bool closed = false;

  void releaseResources() noexcept {
    if (closed) return;
    closed = true;
    if (viewPtr != nullptr) {
      UnmapViewOfFile(viewPtr);
      viewPtr = nullptr;
    }
    if (mapHandle != nullptr) {
      CloseHandle(mapHandle);
      mapHandle = nullptr;
    }
    if (fileHandle != INVALID_HANDLE_VALUE) {
      CloseHandle(fileHandle);
      fileHandle = INVALID_HANDLE_VALUE;
    }
    byteLength = 0U;
  }

  ~MappingRecord() noexcept { releaseResources(); }
};

#else  // POSIX

thread_local sigjmp_buf gMmapSigbusJumpBuf;
thread_local volatile sig_atomic_t gMmapSigbusArmed = 0;

struct sigaction gPrevSigbusAction{};

void mmapSigbusHandler(int sig, siginfo_t* info, void* ucontext) {
  std::atomic_signal_fence(std::memory_order_seq_cst);
  if (gMmapSigbusArmed != 0) {
    gMmapSigbusArmed = 0;
    std::atomic_signal_fence(std::memory_order_seq_cst);
    siglongjmp(gMmapSigbusJumpBuf, 1);
  }
  // 未命中本线程 mmap 拷贝保护时链式转发前任处理器；严禁调用 signal(SIGBUS, SIG_DFL) 破坏其他并发线程保护。
  if ((gPrevSigbusAction.sa_flags & SA_SIGINFO) != 0 && gPrevSigbusAction.sa_sigaction != nullptr) {
    gPrevSigbusAction.sa_sigaction(sig, info, ucontext);
    return;
  }
  if (gPrevSigbusAction.sa_handler == SIG_IGN) {
    return;
  }
  if (gPrevSigbusAction.sa_handler != nullptr && gPrevSigbusAction.sa_handler != SIG_DFL) {
    gPrevSigbusAction.sa_handler(sig);
    return;
  }
  ::_exit(128 + SIGBUS);
}

void ensureSigbusHandlerInstalled() noexcept {
  static std::once_flag once;
  std::call_once(once, [] {
    struct sigaction sa{};
    sa.sa_sigaction = &mmapSigbusHandler;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = SA_SIGINFO | SA_NODEFER;
    (void)sigaction(SIGBUS, &sa, &gPrevSigbusAction);
  });
}

[[nodiscard]] bool copyMappedBytesProtected(
    std::uint8_t* dst,
    const std::uint8_t* src,
    std::size_t len) noexcept {
  ensureSigbusHandlerInstalled();
  if (sigsetjmp(gMmapSigbusJumpBuf, 1) != 0) {
    gMmapSigbusArmed = 0;
    std::atomic_signal_fence(std::memory_order_seq_cst);
    return false;
  }
  gMmapSigbusArmed = 1;
  std::atomic_signal_fence(std::memory_order_seq_cst);
  std::memcpy(dst, src, len);
  std::atomic_signal_fence(std::memory_order_seq_cst);
  gMmapSigbusArmed = 0;
  std::atomic_signal_fence(std::memory_order_seq_cst);
  return true;
}

struct MappingRecord final {
  std::mutex ioMutex;
  int fd = -1;
  const std::uint8_t* viewPtr = nullptr;
  std::uint64_t byteLength = 0U;
  bool shrinkSealed = false;
  bool closed = false;

  void releaseResources() noexcept {
    if (closed) return;
    closed = true;
    if (viewPtr != nullptr && byteLength > 0U) {
      munmap(const_cast<std::uint8_t*>(viewPtr), static_cast<std::size_t>(byteLength));
      viewPtr = nullptr;
    }
    if (fd >= 0) {
      close(fd);
      fd = -1;
    }
    byteLength = 0U;
  }

  ~MappingRecord() noexcept { releaseResources(); }
};

#endif

struct MappingSlot final {
  std::uint32_t generation = 1U;
  std::shared_ptr<MappingRecord> record;
};

struct MappingTable final {
  std::mutex mutex;
  ValueStorage<MappingSlot> slots;
};

MappingTable& mappingTable() {
  static MappingTable table;
  return table;
}

constexpr std::uint32_t kMaxGeneration = (sizeof(std::uintptr_t) >= 8U) ? 0xffffffffU : 0xffffU;

[[nodiscard]] ofsn_filesystem_mmap_t* encodeHandle(std::uint32_t slotIndex, std::uint32_t generation) noexcept {
  if constexpr (sizeof(std::uintptr_t) >= 8U) {
    const std::uintptr_t raw = (static_cast<std::uintptr_t>(generation) << 32U)
        | static_cast<std::uintptr_t>(slotIndex + 1U);
    return reinterpret_cast<ofsn_filesystem_mmap_t*>(raw);
  } else {
    const std::uintptr_t raw = (static_cast<std::uintptr_t>(generation & 0xffffU) << 16U)
        | static_cast<std::uintptr_t>((slotIndex + 1U) & 0xffffU);
    return reinterpret_cast<ofsn_filesystem_mmap_t*>(raw);
  }
}

[[nodiscard]] bool decodeHandle(
    ofsn_filesystem_mmap_t* handle,
    std::uint32_t* slotIndex,
    std::uint32_t* generation) noexcept {
  const auto raw = reinterpret_cast<std::uintptr_t>(handle);
  if (raw == 0U) return false;
  std::uint32_t low = 0U;
  std::uint32_t high = 0U;
  if constexpr (sizeof(std::uintptr_t) >= 8U) {
    low = static_cast<std::uint32_t>(raw & 0xffffffffULL);
    high = static_cast<std::uint32_t>((raw >> 32U) & 0xffffffffULL);
  } else {
    low = static_cast<std::uint32_t>(raw & 0xffffU);
    high = static_cast<std::uint32_t>((raw >> 16U) & 0xffffU);
  }
  if (low == 0U || high == 0U) return false;
  *slotIndex = low - 1U;
  *generation = high;
  return true;
}

[[nodiscard]] std::shared_ptr<MappingRecord> lookupMapping(ofsn_filesystem_mmap_t* handle) noexcept {
  std::uint32_t idx = 0U;
  std::uint32_t gen = 0U;
  if (!decodeHandle(handle, &idx, &gen)) return {};
  auto& table = mappingTable();
  std::lock_guard<std::mutex> lock(table.mutex);
  if (idx >= table.slots.size()) return {};
  if (table.slots[idx].generation != gen || !table.slots[idx].record) return {};
  return table.slots[idx].record;
}

[[nodiscard]] ofsn_status_t insertMapping(
    std::shared_ptr<MappingRecord> rec,
    ofsn_filesystem_mmap_t** outHandle) {
  auto& table = mappingTable();
  std::lock_guard<std::mutex> lock(table.mutex);
  for (std::size_t i = 0; i < table.slots.size(); ++i) {
    if (!table.slots[i].record) {
      table.slots[i].record = std::move(rec);
      *outHandle = encodeHandle(static_cast<std::uint32_t>(i), table.slots[i].generation);
      return OFSN_OK;
    }
  }
  if (table.slots.size() >= kMaxMappings) {
    return OFSN_FILESYSTEM_MMAP_ERR_LIMIT_EXCEEDED;
  }
  MappingSlot slot{};
  slot.generation = 1U;
  slot.record = std::move(rec);
  const auto idx = static_cast<std::uint32_t>(table.slots.size());
  table.slots.push_back(std::move(slot));
  *outHandle = encodeHandle(idx, 1U);
  return OFSN_OK;
}

#endif  // !defined(__EMSCRIPTEN__)

}  // namespace

ofsn_status_t mmapOpenReadOnly(
    const ofsn_context_t* context,
    const char* path,
    std::uint64_t path_len,
    std::uint64_t max_bytes,
    ofsn_filesystem_mmap_t** out_handle) noexcept {
  (void)context;
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
#if defined(__EMSCRIPTEN__)
  (void)path;
  (void)path_len;
  (void)max_bytes;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (path == nullptr && path_len != 0U) return OFSN_ERR_NULL_PTR;
  if (path_len == 0U || path_len > OFSN_LIMIT_MANAGED_URI_MAX_BYTES_HARD_MAX) {
    return OFSN_ERR_INVALID_ARG;
  }
  for (std::uint64_t i = 0; i < path_len; ++i) {
    if (path[i] == '\0') return OFSN_ERR_INVALID_ARG;
  }

  const std::uint64_t effectiveMaxBytes = (max_bytes == 0U)
      ? kHardMmapMaxBytes
      : ((max_bytes > kHardMmapMaxBytes) ? kHardMmapMaxBytes : max_bytes);

  ofsn_status_t status = OFSN_FILESYSTEM_MMAP_ERR_IO_ERROR;
  const ofsn_status_t exc = ofsl::runtime::invokeWithExceptionStatus([&] {
#if defined(_WIN32)
    ValueStorage<wchar_t> wPath;
    if (!utf8ToWide(path, static_cast<std::size_t>(path_len), &wPath)) {
      status = OFSN_ERR_INVALID_ARG;
      return;
    }
    HANDLE hFile = CreateFileW(
        wPath.data(),
        GENERIC_READ,
        FILE_SHARE_READ,
        nullptr,
        OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT,
        nullptr);
    if (hFile == INVALID_HANDLE_VALUE) {
      const DWORD attrs = GetFileAttributesW(wPath.data());
      if (attrs != INVALID_FILE_ATTRIBUTES
          && ((attrs & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) != 0U)) {
        status = OFSN_FILESYSTEM_MMAP_ERR_NOT_REGULAR_FILE;
      } else {
        status = OFSN_FILESYSTEM_MMAP_ERR_IO_ERROR;
      }
      return;
    }

    if (GetFileType(hFile) != FILE_TYPE_DISK) {
      CloseHandle(hFile);
      status = OFSN_FILESYSTEM_MMAP_ERR_NOT_REGULAR_FILE;
      return;
    }
    BY_HANDLE_FILE_INFORMATION fileInfo{};
    if (GetFileInformationByHandle(hFile, &fileInfo) == 0) {
      CloseHandle(hFile);
      status = OFSN_FILESYSTEM_MMAP_ERR_IO_ERROR;
      return;
    }
    if ((fileInfo.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DEVICE)) != 0U) {
      CloseHandle(hFile);
      status = OFSN_FILESYSTEM_MMAP_ERR_NOT_REGULAR_FILE;
      return;
    }

    const std::uint64_t fileSize = (static_cast<std::uint64_t>(fileInfo.nFileSizeHigh) << 32U)
        | static_cast<std::uint64_t>(fileInfo.nFileSizeLow);
    if (fileSize > effectiveMaxBytes) {
      CloseHandle(hFile);
      status = OFSN_FILESYSTEM_MMAP_ERR_LIMIT_EXCEEDED;
      return;
    }

    auto rec = std::make_shared<MappingRecord>();
    rec->fileHandle = hFile;
    rec->byteLength = fileSize;
    if (fileSize > 0U) {
      HANDLE hMap = CreateFileMappingW(hFile, nullptr, PAGE_READONLY, 0U, 0U, nullptr);
      if (hMap == nullptr) {
        rec->releaseResources();
        status = OFSN_FILESYSTEM_MMAP_ERR_IO_ERROR;
        return;
      }
      rec->mapHandle = hMap;
      void* view = MapViewOfFile(hMap, FILE_MAP_READ, 0U, 0U, static_cast<SIZE_T>(fileSize));
      if (view == nullptr) {
        rec->releaseResources();
        status = OFSN_FILESYSTEM_MMAP_ERR_IO_ERROR;
        return;
      }
      rec->viewPtr = static_cast<const std::uint8_t*>(view);
    }
    status = insertMapping(std::move(rec), out_handle);
#else
    TextStorage pathStr(path, static_cast<std::size_t>(path_len));
    // 加 O_NONBLOCK 防止打开命名管道 FIFO 时在内核永久阻塞，待 fstat 确认常规文件后再清除非阻塞位。
    const int fd = ::open(pathStr.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK);
    if (fd < 0) {
      if (errno == ELOOP || errno == EISDIR || errno == ENXIO) {
        status = OFSN_FILESYSTEM_MMAP_ERR_NOT_REGULAR_FILE;
      } else {
        status = OFSN_FILESYSTEM_MMAP_ERR_IO_ERROR;
      }
      return;
    }
    struct stat st{};
    if (::fstat(fd, &st) != 0) {
      ::close(fd);
      status = OFSN_FILESYSTEM_MMAP_ERR_IO_ERROR;
      return;
    }
    if (!S_ISREG(st.st_mode)) {
      ::close(fd);
      status = OFSN_FILESYSTEM_MMAP_ERR_NOT_REGULAR_FILE;
      return;
    }
    const int curFlags = ::fcntl(fd, F_GETFL, 0);
    if (curFlags >= 0 && (curFlags & O_NONBLOCK) != 0) {
      (void)::fcntl(fd, F_SETFL, curFlags & ~O_NONBLOCK);
    }
    if (st.st_size < 0) {
      close(fd);
      status = OFSN_FILESYSTEM_MMAP_ERR_IO_ERROR;
      return;
    }
    const auto fileSize = static_cast<std::uint64_t>(st.st_size);
    if (fileSize > effectiveMaxBytes) {
      close(fd);
      status = OFSN_FILESYSTEM_MMAP_ERR_LIMIT_EXCEEDED;
      return;
    }

    auto rec = std::make_shared<MappingRecord>();
    rec->fd = fd;
    rec->byteLength = fileSize;
#if defined(__linux__) && defined(F_GET_SEALS) && defined(F_SEAL_SHRINK)
    const int seals = fcntl(fd, F_GET_SEALS);
    if (seals > 0 && (seals & F_SEAL_SHRINK) != 0) {
      rec->shrinkSealed = true;
    }
#endif
    if (fileSize > 0U) {
      void* mapped = mmap(nullptr, static_cast<std::size_t>(fileSize), PROT_READ, MAP_PRIVATE, fd, 0);
      if (mapped == MAP_FAILED) {
        rec->releaseResources();
        status = OFSN_FILESYSTEM_MMAP_ERR_IO_ERROR;
        return;
      }
      rec->viewPtr = static_cast<const std::uint8_t*>(mapped);
    }
    status = insertMapping(std::move(rec), out_handle);
#endif
  });
  return exc == OFSN_OK ? status : exc;
#endif
}

ofsn_status_t mmapByteLength(
    const ofsn_context_t* context,
    ofsn_filesystem_mmap_t* mapping,
    std::uint64_t* out_value) noexcept {
  (void)context;
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  *out_value = 0U;
#if defined(__EMSCRIPTEN__)
  (void)mapping;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  auto rec = lookupMapping(mapping);
  if (!rec) return OFSN_ERR_NOT_INITIALIZED;
  std::lock_guard<std::mutex> ioLock(rec->ioMutex);
  if (rec->closed) return OFSN_ERR_NOT_INITIALIZED;
  *out_value = rec->byteLength;
  return OFSN_OK;
#endif
}

ofsn_status_t mmapReadSlice(
    const ofsn_context_t* context,
    ofsn_filesystem_mmap_t* mapping,
    std::uint64_t offset,
    std::uint64_t length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
#if defined(__EMSCRIPTEN__)
  (void)mapping;
  (void)offset;
  (void)length;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (length > kHardSliceReadBytes) return OFSN_FILESYSTEM_MMAP_ERR_LIMIT_EXCEEDED;
  auto rec = lookupMapping(mapping);
  if (!rec) return OFSN_ERR_NOT_INITIALIZED;
  std::lock_guard<std::mutex> ioLock(rec->ioMutex);
  if (rec->closed) return OFSN_ERR_NOT_INITIALIZED;

  if (offset > rec->byteLength || length > rec->byteLength - offset) {
    return OFSN_FILESYSTEM_MMAP_ERR_INVALID_OFFSET;
  }
  *out_len = length;
  if (out_buf == nullptr && out_cap == 0U) return OFSN_OK;
  if (out_buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_cap < length) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (length == 0U) return OFSN_OK;
  if (rec->viewPtr == nullptr) return OFSN_FILESYSTEM_MMAP_ERR_IO_ERROR;

  if (!copyMappedBytesProtected(out_buf, rec->viewPtr + offset, static_cast<std::size_t>(length))) {
    return OFSN_FILESYSTEM_MMAP_ERR_SIGBUS_FAULT;
  }
  return OFSN_OK;
#endif
}

ofsn_status_t mmapClose(ofsn_filesystem_mmap_t* mapping) noexcept {
#if defined(__EMSCRIPTEN__)
  (void)mapping;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  std::uint32_t idx = 0U;
  std::uint32_t gen = 0U;
  if (!decodeHandle(mapping, &idx, &gen)) return OFSN_OK;

  std::shared_ptr<MappingRecord> target;
  {
    auto& table = mappingTable();
    std::lock_guard<std::mutex> lock(table.mutex);
    if (idx < table.slots.size() && table.slots[idx].generation == gen && table.slots[idx].record) {
      target = std::move(table.slots[idx].record);
      table.slots[idx].generation = (table.slots[idx].generation >= kMaxGeneration) ? 1U : (table.slots[idx].generation + 1U);
    }
  }
  if (target) {
    std::lock_guard<std::mutex> ioLock(target->ioMutex);
    target->releaseResources();
  }
  return OFSN_OK;
#endif
}

ofsn_status_t mmapOwnerCleanup() noexcept {
#if defined(__EMSCRIPTEN__)
  // WASM 实例 teardown 清理空句柄表必须幂等成功，避免 runtime 卸载模块时误报 -5。
  return OFSN_OK;
#else
  // 零堆分配逐槽摘除关闭，彻底免疫 noexcept OOM。
  for (;;) {
    std::shared_ptr<MappingRecord> target;
    {
      auto& table = mappingTable();
      std::lock_guard<std::mutex> lock(table.mutex);
      for (auto& slot : table.slots) {
        if (slot.record) {
          target = std::move(slot.record);
          slot.generation = (slot.generation >= kMaxGeneration) ? 1U : (slot.generation + 1U);
          break;
        }
      }
    }
    if (!target) break;
    std::lock_guard<std::mutex> ioLock(target->ioMutex);
    target->releaseResources();
  }
  return OFSN_OK;
#endif
}

}  // namespace ofsl::filesystem_mmap
