// @aiep ofsl-logger-plan-0002-diagnostic-and-log-kit#feature/logger0002-logger-v2-diagnostic
// logger 模块 Native PAL 实现：经 Layer 0 ofsn_async_executor 常驻单例 libuv loop 串行执行 STDOUT 与 ROTATING_SLOT 写入及冲刷。
#include "logger_pal.h"

#include "../../c_api/ofsn_logger.h"
#include "../../runtime/ofsn_async_executor.hpp"

#include <atomic>
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <new>

#if defined(_WIN32) && !defined(__EMSCRIPTEN__)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <io.h>
#include <windows.h>
#elif !defined(__EMSCRIPTEN__)
#include <unistd.h>
#endif

#if defined(OFSL_RUNTIME_USE_LIBUV) && OFSL_RUNTIME_USE_LIBUV && !defined(__EMSCRIPTEN__)
#include <uv.h>
#endif

namespace ofsl::pal::logger {
namespace {

constexpr std::size_t kSlotIdMaxLen = 64U;
constexpr std::size_t kPathMaxBytes = 768U;
constexpr std::uint32_t kDefaultMaxFileBytes = 65536U;
constexpr std::uint32_t kMaxAllowedFileBytes = 64U * 1024U * 1024U;
constexpr std::uint32_t kDefaultMaxFiles = 2U;
constexpr std::uint32_t kMaxAllowedFiles = 32U;

void copyTextBounded(char* dst, const std::size_t dstSize, const char* src, const std::size_t srcLen) noexcept {
  if (dst == nullptr || dstSize == 0U) return;
  if (src == nullptr || srcLen == 0U) {
    dst[0] = '\0';
    return;
  }
  const std::size_t limit = dstSize - 1U;
  const std::size_t count = srcLen < limit ? srcLen : limit;
  std::memcpy(dst, src, count);
  dst[count] = '\0';
}

bool appendPathPart(char* dst, const std::size_t dstSize, const char* part) noexcept {
  if (dst == nullptr || part == nullptr) return false;
  const std::size_t curLen = std::strlen(dst);
  const std::size_t partLen = std::strlen(part);
  if (partLen == 0U) return false;
  const bool needSep = (curLen > 0U && dst[curLen - 1U] != '/' && dst[curLen - 1U] != '\\');
  const std::size_t extra = (needSep ? 1U : 0U) + partLen;
  if (curLen + extra >= dstSize) return false;
  if (needSep) {
    dst[curLen] = '/';
    std::memcpy(dst + curLen + 1U, part, partLen);
    dst[curLen + 1U + partLen] = '\0';
  } else {
    std::memcpy(dst + curLen, part, partLen);
    dst[curLen + partLen] = '\0';
  }
  return true;
}

bool resolveSlotRootDir(char* outRoot, const std::size_t outSize) noexcept {
  if (outRoot == nullptr || outSize < 16U) return false;
  outRoot[0] = '\0';

#if defined(_WIN32)
  const DWORD envNeeded = GetEnvironmentVariableW(L"OFSL_LOGGER_SLOT_ROOT", nullptr, 0U);
  if (envNeeded > 1U && envNeeded < 1024U) {
    wchar_t wideBuf[1024]{};
    const DWORD written = GetEnvironmentVariableW(L"OFSL_LOGGER_SLOT_ROOT", wideBuf, 1024U);
    if (written > 0U && written < 1024U) {
      const int utf8Len = WideCharToMultiByte(
          CP_UTF8, WC_ERR_INVALID_CHARS, wideBuf, static_cast<int>(written),
          outRoot, static_cast<int>(outSize - 1U), nullptr, nullptr);
      if (utf8Len > 0 && static_cast<std::size_t>(utf8Len) < outSize) {
        outRoot[utf8Len] = '\0';
        return true;
      }
    }
  }
  wchar_t tempWide[512]{};
  const DWORD tempLen = GetTempPathW(512U, tempWide);
  if (tempLen > 0U && tempLen < 512U) {
    const int utf8Len = WideCharToMultiByte(
        CP_UTF8, WC_ERR_INVALID_CHARS, tempWide, static_cast<int>(tempLen),
        outRoot, static_cast<int>(outSize - 1U), nullptr, nullptr);
    if (utf8Len > 0 && static_cast<std::size_t>(utf8Len) < outSize) {
      outRoot[utf8Len] = '\0';
      return appendPathPart(outRoot, outSize, "ofsl-logger-slots");
    }
  }
  return false;
#else
  const char* envRoot = std::getenv("OFSL_LOGGER_SLOT_ROOT");
  if (envRoot != nullptr && envRoot[0] != '\0') {
    const std::size_t len = std::strlen(envRoot);
    if (len < outSize) {
      copyTextBounded(outRoot, outSize, envRoot, len);
      return true;
    }
  }
  const char* tmpDir = std::getenv("TMPDIR");
  if (tmpDir == nullptr || tmpDir[0] == '\0') tmpDir = "/tmp";
  const std::size_t tmpLen = std::strlen(tmpDir);
  if (tmpLen >= outSize) return false;
  copyTextBounded(outRoot, outSize, tmpDir, tmpLen);
  return appendPathPart(outRoot, outSize, "ofsl-logger-slots");
#endif
}

}  // namespace

#if defined(OFSL_RUNTIME_USE_LIBUV) && OFSL_RUNTIME_USE_LIBUV && !defined(__EMSCRIPTEN__)

namespace {

struct LoopSinkState final {
  PalSinkKind kind = PalSinkKind::kMemoryRing;
  char slotId[kSlotIdMaxLen + 1U]{};
  char slotDir[kPathMaxBytes]{};
  std::uint32_t maxFileBytes = kDefaultMaxFileBytes;
  std::uint32_t maxFiles = kDefaultMaxFiles;
  uv_file activeFd = -1;
  std::uint64_t currentFileBytes = 0U;
};

struct WriteTask final {
  LoopSinkState* state = nullptr;
  std::int32_t level = 2;
  std::size_t length = 0U;
  char* text = nullptr;
};

struct BindTaskArgs final {
  LoopSinkState* state = nullptr;
  PalSinkConfig config{};
  ofsn_status_t status = OFSN_OK;
};

struct FlushTaskArgs final {
  LoopSinkState* state = nullptr;
  ofsn_status_t status = OFSN_OK;
};

void closeActiveFileSync(uv_loop_t* loop, LoopSinkState& state) noexcept {
  if (state.activeFd < 0) return;
  if (loop != nullptr) {
    uv_fs_t syncReq{};
    (void)uv_fs_fsync(loop, &syncReq, state.activeFd, nullptr);
    uv_fs_req_cleanup(&syncReq);

    uv_fs_t closeReq{};
    (void)uv_fs_close(loop, &closeReq, state.activeFd, nullptr);
    uv_fs_req_cleanup(&closeReq);
  }
  state.activeFd = -1;
  state.currentFileBytes = 0U;
}

bool ensureDirectoryRecursive(uv_loop_t* loop, const char* dirPath) noexcept {
  if (loop == nullptr || dirPath == nullptr || dirPath[0] == '\0') return false;
  char scratch[kPathMaxBytes]{};
  const std::size_t len = std::strlen(dirPath);
  if (len == 0U || len >= sizeof(scratch)) return false;
  std::memcpy(scratch, dirPath, len + 1U);

  for (std::size_t i = 0U; i < len; ++i) {
    if (scratch[i] == '\\') scratch[i] = '/';
  }

  for (std::size_t i = 1U; i <= len; ++i) {
    if (scratch[i] != '/' && scratch[i] != '\0') continue;
    if (i == 2U && scratch[1] == ':') continue;  // 跳过 Windows 盘符根前缀（如 C:/）
    const char saved = scratch[i];
    scratch[i] = '\0';
    uv_fs_t req{};
    const int rc = uv_fs_mkdir(loop, &req, scratch, 0755, nullptr);
    uv_fs_req_cleanup(&req);
    scratch[i] = saved;
    if (rc != 0 && rc != UV_EEXIST) {
      return false;
    }
  }
  return true;
}

bool formatSlotFilePath(
    const char* slotDir,
    const std::uint32_t index,
    char* outPath,
    const std::size_t outSize) noexcept {
  if (slotDir == nullptr || outPath == nullptr || outSize == 0U) return false;
  const int written = std::snprintf(
      outPath, outSize, "%s/slot.%u.log", slotDir, static_cast<unsigned>(index));
  return written > 0 && static_cast<std::size_t>(written) < outSize;
}

bool openActiveSlotFileAt(
    uv_loop_t* loop,
    const char* slotDir,
    uv_file* outFd,
    std::uint64_t* outFileBytes) noexcept {
  if (loop == nullptr || slotDir == nullptr || slotDir[0] == '\0'
      || outFd == nullptr || outFileBytes == nullptr) {
    return false;
  }
  char activePath[kPathMaxBytes]{};
  if (!formatSlotFilePath(slotDir, 0U, activePath, sizeof(activePath))) {
    return false;
  }

  uv_fs_t openReq{};
  const int fd = uv_fs_open(
      loop, &openReq, activePath,
      UV_FS_O_WRONLY | UV_FS_O_CREAT | UV_FS_O_APPEND,
      0644, nullptr);
  uv_fs_req_cleanup(&openReq);
  if (fd < 0) return false;

  *outFd = fd;
  uv_fs_t statReq{};
  if (uv_fs_fstat(loop, &statReq, fd, nullptr) == 0) {
    *outFileBytes = static_cast<std::uint64_t>(statReq.statbuf.st_size);
  } else {
    *outFileBytes = 0U;
  }
  uv_fs_req_cleanup(&statReq);
  return true;
}

bool openActiveSlotFile(uv_loop_t* loop, LoopSinkState& state) noexcept {
  return openActiveSlotFileAt(loop, state.slotDir, &state.activeFd, &state.currentFileBytes);
}

bool rotateSlotIfNeeded(
    uv_loop_t* loop,
    LoopSinkState& state,
    const std::size_t incomingBytes) noexcept {
  if (state.activeFd < 0) {
    if (!openActiveSlotFile(loop, state)) return false;
  }
  if (state.currentFileBytes == 0U
      || state.currentFileBytes + static_cast<std::uint64_t>(incomingBytes) <= state.maxFileBytes) {
    return true;
  }

  closeActiveFileSync(loop, state);

  char pathA[kPathMaxBytes]{};
  char pathB[kPathMaxBytes]{};
  if (state.maxFiles <= 1U) {
    if (formatSlotFilePath(state.slotDir, 0U, pathA, sizeof(pathA))) {
      uv_fs_t unlinkReq{};
      (void)uv_fs_unlink(loop, &unlinkReq, pathA, nullptr);
      uv_fs_req_cleanup(&unlinkReq);
    }
  } else {
    if (formatSlotFilePath(state.slotDir, state.maxFiles - 1U, pathA, sizeof(pathA))) {
      uv_fs_t unlinkReq{};
      (void)uv_fs_unlink(loop, &unlinkReq, pathA, nullptr);
      uv_fs_req_cleanup(&unlinkReq);
    }
    for (std::uint32_t i = state.maxFiles - 1U; i > 0U; --i) {
      if (formatSlotFilePath(state.slotDir, i - 1U, pathA, sizeof(pathA))
          && formatSlotFilePath(state.slotDir, i, pathB, sizeof(pathB))) {
        uv_fs_t renameReq{};
        (void)uv_fs_rename(loop, &renameReq, pathA, pathB, nullptr);
        uv_fs_req_cleanup(&renameReq);
      }
    }
  }
  return openActiveSlotFile(loop, state);
}

void writeStdoutLine(const std::int32_t level, const char* text, const std::size_t length) noexcept {
  FILE* const stream = (level <= 1) ? stderr : stdout;
  if (length > 0U && text != nullptr) {
    std::fwrite(text, 1U, length, stream);
  }
  std::fputc('\n', stream);
}

void writeSlotLine(uv_loop_t* loop, LoopSinkState& state, const char* text, const std::size_t length) noexcept {
  const std::size_t lineBytes = length + 1U;
  if (!rotateSlotIfNeeded(loop, state, lineBytes) || state.activeFd < 0) return;

  // 合并单次写入载荷以减少 uv_fs_write 系统调用次数；超出栈缓冲时直接分段写入。
  char stackChunk[4224]{};
  if (lineBytes <= sizeof(stackChunk)) {
    if (length > 0U && text != nullptr) {
      std::memcpy(stackChunk, text, length);
    }
    stackChunk[length] = '\n';
    uv_buf_t buf = uv_buf_init(stackChunk, static_cast<unsigned int>(lineBytes));
    uv_fs_t writeReq{};
    const int rc = uv_fs_write(loop, &writeReq, state.activeFd, &buf, 1U, -1, nullptr);
    uv_fs_req_cleanup(&writeReq);
    if (rc > 0) state.currentFileBytes += static_cast<std::uint64_t>(rc);
    return;
  }

  if (length > 0U && text != nullptr) {
    std::size_t offset = 0U;
    while (offset < length) {
      const std::size_t chunk = (length - offset) > 65536U ? 65536U : (length - offset);
      uv_buf_t buf = uv_buf_init(const_cast<char*>(text + offset), static_cast<unsigned int>(chunk));
      uv_fs_t writeReq{};
      const int rc = uv_fs_write(loop, &writeReq, state.activeFd, &buf, 1U, -1, nullptr);
      uv_fs_req_cleanup(&writeReq);
      if (rc <= 0) return;
      state.currentFileBytes += static_cast<std::uint64_t>(rc);
      offset += static_cast<std::size_t>(rc);
    }
  }
  char nl = '\n';
  uv_buf_t nlBuf = uv_buf_init(&nl, 1U);
  uv_fs_t nlReq{};
  const int rc = uv_fs_write(loop, &nlReq, state.activeFd, &nlBuf, 1U, -1, nullptr);
  uv_fs_req_cleanup(&nlReq);
  if (rc > 0) state.currentFileBytes += static_cast<std::uint64_t>(rc);
}

void executeWriteOnLoop(void* opaqueLoop, void* userData) noexcept {
  auto* task = static_cast<WriteTask*>(userData);
  auto* loop = static_cast<uv_loop_t*>(opaqueLoop);
  if (task == nullptr) return;
  if (task->state != nullptr) {
    if (task->state->kind == PalSinkKind::kStdout) {
      writeStdoutLine(task->level, task->text, task->length);
    } else if (task->state->kind == PalSinkKind::kRotatingSlot) {
      writeSlotLine(loop, *task->state, task->text, task->length);
    }
  }
  delete[] task->text;
  delete task;
}

void executeBindOnLoop(void* opaqueLoop, void* userData) noexcept {
  auto* args = static_cast<BindTaskArgs*>(userData);
  auto* loop = static_cast<uv_loop_t*>(opaqueLoop);
  if (args == nullptr || args->state == nullptr) return;

  LoopSinkState& state = *args->state;

  char newSlotId[kSlotIdMaxLen + 1U]{};
  copyTextBounded(newSlotId, sizeof(newSlotId), args->config.slotId, args->config.slotIdLength);

  if (args->config.kind != PalSinkKind::kRotatingSlot) {
    closeActiveFileSync(loop, state);
    state.kind = args->config.kind;
    copyTextBounded(state.slotId, sizeof(state.slotId), newSlotId, std::strlen(newSlotId));
    state.slotDir[0] = '\0';
    args->status = OFSN_OK;
    return;
  }

  std::uint32_t newMaxBytes = args->config.maxFileBytes == 0U ? kDefaultMaxFileBytes : args->config.maxFileBytes;
  if (newMaxBytes > kMaxAllowedFileBytes) newMaxBytes = kMaxAllowedFileBytes;
  std::uint32_t newMaxFiles = args->config.maxFiles == 0U ? kDefaultMaxFiles : args->config.maxFiles;
  if (newMaxFiles > kMaxAllowedFiles) newMaxFiles = kMaxAllowedFiles;

  // 先在临时变量中完成目录与新槽位文件打开；失败时保留原有 sink 配置与句柄不变。
  char newSlotDir[kPathMaxBytes]{};
  if (!resolveSlotRootDir(newSlotDir, sizeof(newSlotDir))
      || !appendPathPart(newSlotDir, sizeof(newSlotDir), newSlotId)
      || !ensureDirectoryRecursive(loop, newSlotDir)) {
    args->status = OFSN_LOGGER_ERR_SINK_PROFILE_UNAVAILABLE;
    return;
  }

  uv_file newFd = -1;
  std::uint64_t newFileBytes = 0U;
  if (!openActiveSlotFileAt(loop, newSlotDir, &newFd, &newFileBytes)) {
    args->status = OFSN_LOGGER_ERR_SINK_PROFILE_UNAVAILABLE;
    return;
  }

  closeActiveFileSync(loop, state);
  state.kind = PalSinkKind::kRotatingSlot;
  copyTextBounded(state.slotId, sizeof(state.slotId), newSlotId, std::strlen(newSlotId));
  copyTextBounded(state.slotDir, sizeof(state.slotDir), newSlotDir, std::strlen(newSlotDir));
  state.maxFileBytes = newMaxBytes;
  state.maxFiles = newMaxFiles;
  state.activeFd = newFd;
  state.currentFileBytes = newFileBytes;
  args->status = OFSN_OK;
}

void executeFlushOnLoop(void* opaqueLoop, void* userData) noexcept {
  auto* args = static_cast<FlushTaskArgs*>(userData);
  auto* loop = static_cast<uv_loop_t*>(opaqueLoop);
  if (args == nullptr || args->state == nullptr) return;

  if (args->state->kind == PalSinkKind::kStdout) {
    std::fflush(stdout);
    std::fflush(stderr);
  } else if (args->state->kind == PalSinkKind::kRotatingSlot && args->state->activeFd >= 0 && loop != nullptr) {
    uv_fs_t syncReq{};
    const int rc = uv_fs_fsync(loop, &syncReq, args->state->activeFd, nullptr);
    uv_fs_req_cleanup(&syncReq);
    if (rc != 0) {
      args->status = OFSN_ERR_INTERNAL;
      return;
    }
  }
  args->status = OFSN_OK;
}

void executeDestroyOnLoop(void* opaqueLoop, void* userData) noexcept {
  auto* state = static_cast<LoopSinkState*>(userData);
  auto* loop = static_cast<uv_loop_t*>(opaqueLoop);
  if (state == nullptr) return;
  closeActiveFileSync(loop, *state);
  delete state;
}

}  // namespace

struct LoggerPalSink final {
  std::atomic<std::int32_t> activeKind{static_cast<std::int32_t>(PalSinkKind::kMemoryRing)};
  LoopSinkState* loopState = nullptr;
};

ofsn_status_t palCreateSink(LoggerPalSink** outSink) noexcept {
  if (outSink == nullptr) return OFSN_ERR_NULL_PTR;
  *outSink = nullptr;

  auto* loopState = new (std::nothrow) LoopSinkState{};
  if (loopState == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;

  auto* sink = new (std::nothrow) LoggerPalSink{};
  if (sink == nullptr) {
    delete loopState;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  sink->loopState = loopState;
  *outSink = sink;
  return OFSN_OK;
}

void palDestroySink(LoggerPalSink* sink) noexcept {
  if (sink == nullptr) return;
  sink->activeKind.store(static_cast<std::int32_t>(PalSinkKind::kMemoryRing), std::memory_order_release);
  LoopSinkState* const state = sink->loopState;
  sink->loopState = nullptr;
  if (state != nullptr) {
    // 通过常驻执行器 loop 串行等待所有此前投递的写任务完成后再关闭文件句柄与释放状态，杜绝 UAF。
    const ofsn_status_t status = ofsl::runtime::runOnAsyncExecutorLoop(&executeDestroyOnLoop, state);
    if (status != OFSN_OK) {
      // 执行器已停或不可用时，降级释放前必须主动关闭残留文件描述符，防止 fd 泄漏。
      if (state->activeFd >= 0) {
#if defined(_WIN32)
        (void)_close(static_cast<int>(state->activeFd));
#else
        (void)close(static_cast<int>(state->activeFd));
#endif
        state->activeFd = -1;
      }
      delete state;
    }
  }
  delete sink;
}

ofsn_status_t palBindSinkProfile(
    LoggerPalSink* sink,
    const PalSinkConfig& config) noexcept {
  if (sink == nullptr || sink->loopState == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  BindTaskArgs args{sink->loopState, config, OFSN_OK};
  const ofsn_status_t loopStatus = ofsl::runtime::runOnAsyncExecutorLoop(&executeBindOnLoop, &args);
  if (loopStatus != OFSN_OK) return loopStatus;
  if (args.status != OFSN_OK) return args.status;

  sink->activeKind.store(static_cast<std::int32_t>(config.kind), std::memory_order_release);
  return OFSN_OK;
}

ofsn_status_t palEmitLine(
    LoggerPalSink* sink,
    const std::int32_t level,
    const char* line,
    const std::size_t lineLength) noexcept {
  if (sink == nullptr || sink->loopState == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (line == nullptr && lineLength != 0U) return OFSN_ERR_NULL_PTR;

  const std::int32_t kind = sink->activeKind.load(std::memory_order_acquire);
  if (kind == static_cast<std::int32_t>(PalSinkKind::kMemoryRing)) {
    return OFSN_OK;
  }

  auto* task = new (std::nothrow) WriteTask{};
  if (task == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (lineLength > 0U) {
    task->text = new (std::nothrow) char[lineLength];
    if (task->text == nullptr) {
      delete task;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    std::memcpy(task->text, line, lineLength);
  }
  task->state = sink->loopState;
  task->level = level;
  task->length = lineLength;

  const ofsn_status_t dispatchStatus =
      ofsl::runtime::dispatchToAsyncExecutorLoop(&executeWriteOnLoop, task);
  if (dispatchStatus != OFSN_OK) {
    delete[] task->text;
    delete task;
    return dispatchStatus;
  }
  return OFSN_OK;
}

ofsn_status_t palFlushSink(LoggerPalSink* sink) noexcept {
  if (sink == nullptr || sink->loopState == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  const std::int32_t kind = sink->activeKind.load(std::memory_order_acquire);
  if (kind == static_cast<std::int32_t>(PalSinkKind::kMemoryRing)) {
    return OFSN_OK;
  }

  FlushTaskArgs args{sink->loopState, OFSN_OK};
  const ofsn_status_t loopStatus = ofsl::runtime::runOnAsyncExecutorLoop(&executeFlushOnLoop, &args);
  return loopStatus != OFSN_OK ? loopStatus : args.status;
}

#else

struct LoggerPalSink final {
  std::atomic<std::int32_t> activeKind{static_cast<std::int32_t>(PalSinkKind::kMemoryRing)};
};

ofsn_status_t palCreateSink(LoggerPalSink** outSink) noexcept {
  if (outSink == nullptr) return OFSN_ERR_NULL_PTR;
  *outSink = nullptr;
  auto* sink = new (std::nothrow) LoggerPalSink{};
  if (sink == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *outSink = sink;
  return OFSN_OK;
}

void palDestroySink(LoggerPalSink* sink) noexcept {
  delete sink;
}

ofsn_status_t palBindSinkProfile(
    LoggerPalSink* sink,
    const PalSinkConfig& config) noexcept {
  if (sink == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (config.kind == PalSinkKind::kRotatingSlot) return OFSN_ERR_NOT_SUPPORTED;
  sink->activeKind.store(static_cast<std::int32_t>(config.kind), std::memory_order_release);
  return OFSN_OK;
}

ofsn_status_t palEmitLine(
    LoggerPalSink* sink,
    const std::int32_t level,
    const char* line,
    const std::size_t lineLength) noexcept {
  if (sink == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (line == nullptr && lineLength != 0U) return OFSN_ERR_NULL_PTR;
  if (sink->activeKind.load(std::memory_order_acquire) == static_cast<std::int32_t>(PalSinkKind::kStdout)) {
    FILE* const stream = (level <= 1) ? stderr : stdout;
    if (lineLength > 0U && line != nullptr) std::fwrite(line, 1U, lineLength, stream);
    std::fputc('\n', stream);
  }
  return OFSN_OK;
}

ofsn_status_t palFlushSink(LoggerPalSink* sink) noexcept {
  if (sink == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (sink->activeKind.load(std::memory_order_acquire) == static_cast<std::int32_t>(PalSinkKind::kStdout)) {
    std::fflush(stdout);
    std::fflush(stderr);
  }
  return OFSN_OK;
}

#endif

}  // namespace ofsl::pal::logger
