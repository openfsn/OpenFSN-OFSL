// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// FIX-16 / SEC-32：Windows libmariadb.dll /DELAYLOAD 绝对路径通知钩子。
// 仅允许从当前模块同级目录加载 libmariadb.dll，加载失败时直接抛出 delayload 异常阻断 CWD/PATH 回退。

#if defined(_WIN32) && !defined(__EMSCRIPTEN__)

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif

#include <windows.h>
#include <delayimp.h>

#include <cstddef>

namespace {

constexpr std::size_t kInitialPathChars = 512U;
constexpr std::size_t kMaxPathChars = 32768U;
constexpr wchar_t kLibMariaDbName[] = L"libmariadb.dll";
constexpr std::size_t kLibMariaDbNameLen = (sizeof(kLibMariaDbName) / sizeof(wchar_t)) - 1U;
constexpr std::size_t kMaxWideAllocChars = kMaxPathChars + kLibMariaDbNameLen + 1U;

// 私有 Win32 堆宽字符缓冲区 RAII 包装，避免在底层 delayload 钩子引入 STL 容器。
class HeapWideBuffer {
 public:
  HeapWideBuffer() noexcept = default;
  HeapWideBuffer(const HeapWideBuffer&) = delete;
  HeapWideBuffer& operator=(const HeapWideBuffer&) = delete;
  HeapWideBuffer(HeapWideBuffer&&) = delete;
  HeapWideBuffer& operator=(HeapWideBuffer&&) = delete;

  ~HeapWideBuffer() noexcept { reset(); }

  void reset() noexcept {
    if (data_ != nullptr) {
      HANDLE heap = ::GetProcessHeap();
      if (heap != nullptr) {
        ::HeapFree(heap, 0U, data_);
      }
      data_ = nullptr;
      count_ = 0U;
    }
  }

  bool allocate(std::size_t charCount) noexcept {
    if (charCount == 0U || charCount > kMaxWideAllocChars) {
      return false;
    }
    HANDLE heap = ::GetProcessHeap();
    if (heap == nullptr) {
      return false;
    }
    const std::size_t byteSize = charCount * sizeof(wchar_t);
    auto* next = static_cast<wchar_t*>(::HeapAlloc(heap, HEAP_ZERO_MEMORY, byteSize));
    if (next == nullptr) {
      return false;
    }
    reset();
    data_ = next;
    count_ = charCount;
    return true;
  }

  wchar_t* data() noexcept { return data_; }
  const wchar_t* cStr() const noexcept { return data_; }
  std::size_t size() const noexcept { return count_; }

 private:
  wchar_t* data_ = nullptr;
  std::size_t count_ = 0U;
};

bool asciiEqualsIgnoreCase(const char* lhs, const char* rhs) noexcept {
  if (lhs == nullptr || rhs == nullptr) {
    return false;
  }
  while (*lhs != '\0' && *rhs != '\0') {
    unsigned char ca = static_cast<unsigned char>(*lhs);
    unsigned char cb = static_cast<unsigned char>(*rhs);
    if (ca >= 'A' && ca <= 'Z') ca = static_cast<unsigned char>(ca - 'A' + 'a');
    if (cb >= 'A' && cb <= 'Z') cb = static_cast<unsigned char>(cb - 'A' + 'a');
    if (ca != cb) {
      return false;
    }
    ++lhs;
    ++rhs;
  }
  return *lhs == '\0' && *rhs == '\0';
}

bool resolveSiblingLibMariaDbPath(void* addressInSelf, HeapWideBuffer& outPath) noexcept {
  HMODULE selfModule = nullptr;
  if (!::GetModuleHandleExW(
          GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
          reinterpret_cast<LPCWSTR>(addressInSelf),
          &selfModule) ||
      selfModule == nullptr) {
    return false;
  }

  HeapWideBuffer modulePath;
  std::size_t capacity = kInitialPathChars;
  DWORD length = 0U;
  for (;;) {
    if (!modulePath.allocate(capacity)) {
      return false;
    }
    length = ::GetModuleFileNameW(selfModule, modulePath.data(), static_cast<DWORD>(modulePath.size()));
    if (length == 0U) {
      return false;
    }
    if (static_cast<std::size_t>(length) < modulePath.size()) {
      break;
    }
    if (capacity >= kMaxPathChars) {
      return false;
    }
    capacity = (capacity <= (kMaxPathChars / 2U)) ? (capacity * 2U) : kMaxPathChars;
  }

  const wchar_t* selfData = modulePath.cStr();
  const std::size_t selfLen = static_cast<std::size_t>(length);
  bool foundSlash = false;
  std::size_t slashPos = 0U;
  for (std::size_t idx = selfLen; idx > 0U; --idx) {
    const wchar_t ch = selfData[idx - 1U];
    if (ch == L'\\' || ch == L'/') {
      slashPos = idx - 1U;
      foundSlash = true;
      break;
    }
  }
  if (!foundSlash) {
    return false;
  }

  const std::size_t dirLen = slashPos + 1U;
  if (dirLen > kMaxPathChars) {
    return false;
  }
  const std::size_t totalChars = dirLen + kLibMariaDbNameLen + 1U;
  if (!outPath.allocate(totalChars)) {
    return false;
  }

  wchar_t* dst = outPath.data();
  for (std::size_t i = 0U; i < dirLen; ++i) {
    dst[i] = selfData[i];
  }
  for (std::size_t i = 0U; i < kLibMariaDbNameLen; ++i) {
    dst[dirLen + i] = kLibMariaDbName[i];
  }
  dst[dirLen + kLibMariaDbNameLen] = L'\0';
  return true;
}

[[noreturn]] void failClosedDelayLoad(PDelayLoadInfo pdli, DWORD lastError) {
  const DWORD effectiveError = (lastError != ERROR_SUCCESS) ? lastError : ERROR_MOD_NOT_FOUND;
  if (pdli != nullptr) {
    pdli->dwLastError = effectiveError;
  }
  const ULONG_PTR exceptionArgs[1] = {reinterpret_cast<ULONG_PTR>(pdli)};
  ::RaiseException(
      VcppException(ERROR_SEVERITY_ERROR, ERROR_MOD_NOT_FOUND),
      0U,
      1U,
      exceptionArgs);
  // 不可达兜底：防止任何 SEH 续行回落到默认 LoadLibraryExA。
  ::TerminateProcess(::GetCurrentProcess(), ERROR_MOD_NOT_FOUND);
}

FARPROC WINAPI ofslMariadbDelayLoadHook(unsigned dliNotify, PDelayLoadInfo pdli) {
  if (dliNotify != dliNotePreLoadLibrary) {
    return nullptr;
  }
  if (pdli == nullptr || pdli->szDll == nullptr || !asciiEqualsIgnoreCase(pdli->szDll, "libmariadb.dll")) {
    return nullptr;
  }

  HeapWideBuffer siblingDllPath;
  if (!resolveSiblingLibMariaDbPath(reinterpret_cast<void*>(&ofslMariadbDelayLoadHook), siblingDllPath)) {
    const DWORD err = ::GetLastError();
    siblingDllPath.reset();
    failClosedDelayLoad(pdli, err);
  }

  HMODULE loaded = ::LoadLibraryExW(
      siblingDllPath.cStr(),
      nullptr,
      LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (loaded == nullptr) {
    /* 严禁返回 nullptr，否则 delayimp 会回退至 LoadLibraryExA("libmariadb.dll", NULL, 0) 触发 CWD/PATH 劫持。 */
    const DWORD err = ::GetLastError();
    siblingDllPath.reset();
    failClosedDelayLoad(pdli, err);
  }
  return reinterpret_cast<FARPROC>(loaded);
}

}  // namespace

extern "C" const PfnDliHook __pfnDliNotifyHook2 = &ofslMariadbDelayLoadHook;

#endif
