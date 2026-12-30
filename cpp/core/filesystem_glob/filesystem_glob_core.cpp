// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// filesystem_glob 核心：多项式有界 DP + 线性单段状态机（免疫 SEC-15 指数回溯 DoS）与不跟随符号链接有界目录扫描。

#include "filesystem_glob_core.h"

#include "../filesystem_io/filesystem_io_core.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_security_limits.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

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
#include <dirent.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif
#endif

namespace ofsl::filesystem_glob {

ofsn_status_t generatedCanonicalDecodeGlobFilterCandidates(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>* output) noexcept;

ofsn_status_t generatedCanonicalEncodeGlobFilterResult(
    const ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t generatedCanonicalEncodeGlobScanResult(
    const ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

namespace {

using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

constexpr std::uint32_t kDefaultMaxEntries = 10000U;
constexpr std::uint32_t kHardMaxEntries = 100000U;
constexpr std::uint32_t kHardMaxVisitedNodes = 200000U;

struct SegmentSlice final {
  std::size_t offset = 0U;
  std::size_t length = 0U;
  bool isDoubleStar = false;
};

[[nodiscard]] unsigned char foldCase(unsigned char ch, bool caseSensitive) noexcept {
  if (!caseSensitive && ch >= 'A' && ch <= 'Z') {
    return static_cast<unsigned char>(ch - 'A' + 'a');
  }
  return ch;
}

[[nodiscard]] ofsn_status_t validateAndNormalizePattern(
    const char* raw,
    std::uint64_t rawLen,
    TextStorage* outNorm,
    ValueStorage<SegmentSlice>* outSegments) {
  if (rawLen > OFSN_LIMIT_GLOB_PATTERN_MAX_BYTES_HARD_MAX) {
    return OFSN_FILESYSTEM_GLOB_ERR_LIMIT_EXCEEDED;
  }
  const auto len = static_cast<std::size_t>(rawLen);
  outNorm->clear();
  outNorm->reserve(len);

  // 第一遍校验 NUL 与字符类括号配对，同时把 '\\' 规范化为 '/'。
  std::size_t i = 0U;
  while (i < len) {
    const char ch = raw[i];
    if (ch == '\0') return OFSN_FILESYSTEM_GLOB_ERR_INVALID_PATTERN;
    if (ch == '[') {
      outNorm->push_back('[');
      ++i;
      if (i < len && (raw[i] == '!' || raw[i] == '^')) {
        outNorm->push_back(raw[i++]);
      }
      std::size_t classContent = 0U;
      bool closed = false;
      while (i < len) {
        const char c = raw[i++];
        if (c == '\0' || c == '/' || c == '\\') return OFSN_FILESYSTEM_GLOB_ERR_INVALID_PATTERN;
        if (c == ']' && classContent > 0U) {
          outNorm->push_back(']');
          closed = true;
          break;
        }
        outNorm->push_back(c);
        ++classContent;
      }
      if (!closed || classContent == 0U) return OFSN_FILESYSTEM_GLOB_ERR_INVALID_PATTERN;
      continue;
    }
    outNorm->push_back(ch == '\\' ? '/' : ch);
    ++i;
  }

  // 按 '/' 切分模式段并折叠连续重复的 "**" 段（防 **/**/**/x 膨胀）。
  outSegments->clear();
  std::size_t pos = 0U;
  while (pos < outNorm->size()) {
    while (pos < outNorm->size() && (*outNorm)[pos] == '/') ++pos;
    if (pos >= outNorm->size()) break;
    const std::size_t start = pos;
    while (pos < outNorm->size() && (*outNorm)[pos] != '/') ++pos;
    const std::size_t segLen = pos - start;
    const bool isDStar = (segLen == 2U && (*outNorm)[start] == '*' && (*outNorm)[start + 1U] == '*');
    if (isDStar && !outSegments->empty() && outSegments->back().isDoubleStar) {
      continue;
    }
    outSegments->push_back(SegmentSlice{start, segLen, isDStar});
  }
  return OFSN_OK;
}

// 匹配字符类 "[...]"，要求语法已通过 validateAndNormalizePattern 预检。
[[nodiscard]] bool matchCharClass(
    const char* pat,
    std::size_t patLen,
    std::size_t bracketStart,
    unsigned char target,
    bool caseSensitive,
    std::size_t* outAfterBracket) noexcept {
  std::size_t p = bracketStart + 1U;
  bool negated = false;
  if (p < patLen && (pat[p] == '!' || pat[p] == '^')) {
    negated = true;
    ++p;
  }
  const unsigned char foldedTarget = foldCase(target, caseSensitive);
  bool matched = false;
  bool first = true;
  while (p < patLen) {
    if (!first && pat[p] == ']') {
      *outAfterBracket = p + 1U;
      return negated ? !matched : matched;
    }
    first = false;
    const unsigned char startCh = foldCase(static_cast<unsigned char>(pat[p]), caseSensitive);
    if (p + 2U < patLen && pat[p + 1U] == '-' && pat[p + 2U] != ']') {
      const unsigned char endCh = foldCase(static_cast<unsigned char>(pat[p + 2U]), caseSensitive);
      if (startCh <= endCh && foldedTarget >= startCh && foldedTarget <= endCh) {
        matched = true;
      }
      p += 3U;
    } else {
      if (foldedTarget == startCh) matched = true;
      ++p;
    }
  }
  *outAfterBracket = patLen;
  return false;
}

// 严格线性 O(|pat| + |str|) 单段匹配状态机（无指数回溯），支持 *、?、[a-z]、[!a-z]。
[[nodiscard]] bool matchSegmentLinear(
    const char* pat,
    std::size_t patLen,
    const char* str,
    std::size_t strLen,
    bool caseSensitive) noexcept {
  std::size_t p = 0U;
  std::size_t s = 0U;
  std::size_t starPat = static_cast<std::size_t>(-1);
  std::size_t starStr = 0U;

  while (s < strLen) {
    if (p < patLen && pat[p] == '*') {
      // 合并段内连续多个 '*'
      while (p < patLen && pat[p] == '*') ++p;
      starPat = p;
      starStr = s;
    } else if (p < patLen && pat[p] == '?') {
      ++p;
      ++s;
    } else if (p < patLen && pat[p] == '[') {
      std::size_t afterBracket = p;
      if (matchCharClass(pat, patLen, p, static_cast<unsigned char>(str[s]), caseSensitive, &afterBracket)) {
        p = afterBracket;
        ++s;
      } else if (starPat != static_cast<std::size_t>(-1)) {
        ++starStr;
        s = starStr;
        p = starPat;
      } else {
        return false;
      }
    } else if (p < patLen
        && foldCase(static_cast<unsigned char>(pat[p]), caseSensitive)
            == foldCase(static_cast<unsigned char>(str[s]), caseSensitive)) {
      ++p;
      ++s;
    } else if (starPat != static_cast<std::size_t>(-1)) {
      ++starStr;
      s = starStr;
      p = starPat;
    } else {
      return false;
    }
  }

  while (p < patLen && pat[p] == '*') ++p;
  return p == patLen;
}

// 多项式有界一维 DP 跨段匹配：O(M * N * avgSeg)，彻底免疫 **/**/**/x 灾难性回溯。
[[nodiscard]] bool matchPathWithCompiledPattern(
    const TextStorage& normPat,
    const ValueStorage<SegmentSlice>& patSegs,
    const char* pathRaw,
    std::size_t pathLen,
    bool caseSensitive) {
  TextStorage normPath;
  normPath.reserve(pathLen);
  for (std::size_t i = 0; i < pathLen; ++i) {
    if (pathRaw[i] == '\0') return false;
    normPath.push_back(pathRaw[i] == '\\' ? '/' : pathRaw[i]);
  }

  ValueStorage<SegmentSlice> pathSegs;
  std::size_t pos = 0U;
  while (pos < normPath.size()) {
    while (pos < normPath.size() && normPath[pos] == '/') ++pos;
    if (pos >= normPath.size()) break;
    const std::size_t start = pos;
    while (pos < normPath.size() && normPath[pos] != '/') ++pos;
    pathSegs.push_back(SegmentSlice{start, pos - start, false});
  }

  const std::size_t m = patSegs.size();
  const std::size_t n = pathSegs.size();
  if (m == 0U) return n == 0U;

  ValueStorage<std::uint8_t> cur(m + 1U, 0U);
  ValueStorage<std::uint8_t> next(m + 1U, 0U);
  cur[0] = 1U;
  for (std::size_t i = 0; i < m; ++i) {
    if (cur[i] != 0U && patSegs[i].isDoubleStar) {
      cur[i + 1U] = 1U;
    }
  }

  for (std::size_t j = 0; j < n; ++j) {
    std::fill(next.begin(), next.end(), static_cast<std::uint8_t>(0U));
    const SegmentSlice& sSeg = pathSegs[j];
    for (std::size_t i = 0; i < m; ++i) {
      if (cur[i] == 0U) continue;
      const SegmentSlice& pSeg = patSegs[i];
      if (pSeg.isDoubleStar) {
        next[i] = 1U;
        next[i + 1U] = 1U;
      } else if (matchSegmentLinear(
          normPat.data() + pSeg.offset,
          pSeg.length,
          normPath.data() + sSeg.offset,
          sSeg.length,
          caseSensitive)) {
        next[i + 1U] = 1U;
      }
    }
    // 处理 0 段吸收转移（"**" 可跳过空段）。
    for (std::size_t i = 0; i < m; ++i) {
      if (next[i] != 0U && patSegs[i].isDoubleStar) {
        next[i + 1U] = 1U;
      }
    }
    cur.swap(next);
  }
  return cur[m] != 0U;
}

struct ScanFrame final {
  TextStorage osPath;
  TextStorage relPrefix;
  std::uint32_t depth = 0U;
};

[[nodiscard]] TextStorage joinRel(const TextStorage& prefix, const TextStorage& name) {
  if (prefix.empty()) return name;
  TextStorage out = prefix;
  out.push_back('/');
  out.append(name);
  return out;
}

#if defined(_WIN32) && !defined(__EMSCRIPTEN__)

[[nodiscard]] bool utf8ToWide(const TextStorage& input, ValueStorage<wchar_t>* out) {
  out->clear();
  if (input.empty()) {
    out->push_back(L'\0');
    return true;
  }
  const int needed = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, input.data(), static_cast<int>(input.size()), nullptr, 0);
  if (needed <= 0) return false;
  out->resize(static_cast<std::size_t>(needed) + 1U, L'\0');
  const int written = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, input.data(), static_cast<int>(input.size()), out->data(), needed);
  if (written != needed) return false;
  (*out)[static_cast<std::size_t>(needed)] = L'\0';
  return true;
}

[[nodiscard]] bool wideToUtf8(const wchar_t* input, TextStorage* out) {
  out->clear();
  if (input == nullptr || input[0] == L'\0') return true;
  const int needed = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, input, -1, nullptr, 0, nullptr, nullptr);
  if (needed <= 1) return false;
  out->resize(static_cast<std::size_t>(needed - 1));
  const int written = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, input, -1, out->data(), needed, nullptr, nullptr);
  return written == needed;
}

[[nodiscard]] ofsn_status_t scanDirectoryWindows(
    const TextStorage& baseDir,
    const TextStorage& normPat,
    const ValueStorage<SegmentSlice>& patSegs,
    std::uint32_t maxDepth,
    std::uint32_t maxEntries,
    ValueStorage<TextStorage>* matched) {
  ValueStorage<wchar_t> wRoot;
  if (!utf8ToWide(baseDir, &wRoot)) return OFSN_FILESYSTEM_GLOB_ERR_IO_ERROR;
  const DWORD rootAttrs = GetFileAttributesW(wRoot.data());
  if (rootAttrs == INVALID_FILE_ATTRIBUTES
      || (rootAttrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0U
      || (rootAttrs & FILE_ATTRIBUTE_DIRECTORY) == 0U) {
    return OFSN_FILESYSTEM_GLOB_ERR_IO_ERROR;
  }

  ValueStorage<ScanFrame> stack;
  stack.push_back(ScanFrame{baseDir, TextStorage(), 0U});
  std::uint32_t visited = 0U;

  while (!stack.empty() && matched->size() < maxEntries && visited < kHardMaxVisitedNodes) {
    const ScanFrame frame = stack.back();
    stack.pop_back();

    TextStorage searchPath = frame.osPath;
    if (!searchPath.empty() && searchPath.back() != '\\' && searchPath.back() != '/') {
      searchPath.push_back('\\');
    }
    searchPath.push_back('*');
    ValueStorage<wchar_t> wSearch;
    if (!utf8ToWide(searchPath, &wSearch)) continue;

    WIN32_FIND_DATAW fd{};
    HANDLE handle = FindFirstFileExW(
        wSearch.data(), FindExInfoBasic, &fd, FindExSearchNameMatch, nullptr, FIND_FIRST_EX_LARGE_FETCH);
    if (handle == INVALID_HANDLE_VALUE) continue;

    ValueStorage<ScanFrame> subDirs;
    do {
      if (std::wcscmp(fd.cFileName, L".") == 0 || std::wcscmp(fd.cFileName, L"..") == 0) continue;
      if (++visited >= kHardMaxVisitedNodes) break;

      TextStorage nameUtf8;
      if (!wideToUtf8(fd.cFileName, &nameUtf8)) continue;
      const TextStorage relPath = joinRel(frame.relPrefix, nameUtf8);

      const bool isReparse = (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0U;
      const bool isDir = (!isReparse) && ((fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0U);

      if (matchPathWithCompiledPattern(normPat, patSegs, relPath.data(), relPath.size(), true)) {
        matched->push_back(relPath);
        if (matched->size() >= maxEntries) break;
      }
      if (isDir && frame.depth < maxDepth) {
        TextStorage childOs = frame.osPath;
        if (!childOs.empty() && childOs.back() != '\\' && childOs.back() != '/') {
          childOs.push_back('\\');
        }
        childOs.append(nameUtf8);
        subDirs.push_back(ScanFrame{childOs, relPath, frame.depth + 1U});
      }
    } while (FindNextFileW(handle, &fd) != 0);

    FindClose(handle);
    for (std::size_t i = subDirs.size(); i > 0U; --i) {
      stack.push_back(std::move(subDirs[i - 1U]));
    }
  }
  return OFSN_OK;
}

#elif !defined(__EMSCRIPTEN__)

struct PosixScanFrame final {
  DIR* dir = nullptr;
  TextStorage relPrefix;
  std::uint32_t depth = 0U;

  PosixScanFrame(DIR* d, TextStorage rel, std::uint32_t dep) noexcept
      : dir(d), relPrefix(std::move(rel)), depth(dep) {}
  PosixScanFrame(const PosixScanFrame&) = delete;
  PosixScanFrame& operator=(const PosixScanFrame&) = delete;
  PosixScanFrame(PosixScanFrame&& other) noexcept
      : dir(other.dir), relPrefix(std::move(other.relPrefix)), depth(other.depth) {
    other.dir = nullptr;
  }
  PosixScanFrame& operator=(PosixScanFrame&& other) noexcept {
    if (this != &other) {
      if (dir != nullptr) ::closedir(dir);
      dir = other.dir;
      other.dir = nullptr;
      relPrefix = std::move(other.relPrefix);
      depth = other.depth;
    }
    return *this;
  }
  ~PosixScanFrame() noexcept {
    if (dir != nullptr) {
      ::closedir(dir);
      dir = nullptr;
    }
  }
};

[[nodiscard]] ofsn_status_t scanDirectoryPosix(
    const TextStorage& baseDir,
    const TextStorage& normPat,
    const ValueStorage<SegmentSlice>& patSegs,
    std::uint32_t maxDepth,
    std::uint32_t maxEntries,
    ValueStorage<TextStorage>* matched) {
  const int rootFd = ::open(baseDir.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (rootFd < 0) return OFSN_FILESYSTEM_GLOB_ERR_IO_ERROR;
  DIR* rootStream = ::fdopendir(rootFd);
  if (rootStream == nullptr) {
    ::close(rootFd);
    return OFSN_FILESYSTEM_GLOB_ERR_IO_ERROR;
  }

  // 遍历栈持有已打开 DIR*，子目录一律经 openat(parentDirFd, ...) 逐级下钻，防中间目录 symlink TOCTOU。
  ValueStorage<PosixScanFrame> stack;
  stack.push_back(PosixScanFrame(rootStream, TextStorage(), 0U));
  std::uint32_t visited = 0U;

  while (!stack.empty() && matched->size() < maxEntries && visited < kHardMaxVisitedNodes) {
    PosixScanFrame& frame = stack.back();
    const int parentDirFd = ::dirfd(frame.dir);
    struct dirent* ent = ::readdir(frame.dir);
    if (ent == nullptr) {
      stack.pop_back();
      continue;
    }
    if (std::strcmp(ent->d_name, ".") == 0 || std::strcmp(ent->d_name, "..") == 0) continue;
    if (++visited >= kHardMaxVisitedNodes) break;

    struct stat st{};
    if (::fstatat(parentDirFd, ent->d_name, &st, AT_SYMLINK_NOFOLLOW) != 0) continue;

    TextStorage nameUtf8(ent->d_name);
    const TextStorage relPath = joinRel(frame.relPrefix, nameUtf8);
    const std::uint32_t curDepth = frame.depth;
    if (matchPathWithCompiledPattern(normPat, patSegs, relPath.data(), relPath.size(), true)) {
      matched->push_back(relPath);
      if (matched->size() >= maxEntries) break;
    }
    if (!S_ISLNK(st.st_mode) && S_ISDIR(st.st_mode) && curDepth < maxDepth) {
      const int childFd = ::openat(
          parentDirFd, ent->d_name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
      if (childFd >= 0) {
        DIR* childStream = ::fdopendir(childFd);
        if (childStream == nullptr) {
          ::close(childFd);
        } else {
          stack.push_back(PosixScanFrame(childStream, relPath, curDepth + 1U));
        }
      }
    }
  }
  return OFSN_OK;
}

#endif

[[nodiscard]] ofsn_status_t scanMemoryCore(
    const TextStorage& baseUri,
    const TextStorage& normPat,
    const ValueStorage<SegmentSlice>& patSegs,
    std::uint32_t maxDepth,
    std::uint32_t maxEntries,
    ValueStorage<TextStorage>* matched) {
  std::lock_guard<std::mutex> lock(ofsl::filesystem_io::sharedLegacyCoreMutex());
  auto& core = ofsl::filesystem_io::sharedLegacyCore();
  if (!ofsl::filesystem_io::hasMemoryDirectory(&core, baseUri.data(), baseUri.size())
      && !core.hasAnyFileUnder(baseUri.data(), baseUri.size())) {
    return OFSN_FILESYSTEM_GLOB_ERR_IO_ERROR;
  }

  ValueStorage<ScanFrame> stack;
  stack.push_back(ScanFrame{baseUri, TextStorage(), 0U});
  std::uint32_t visited = 0U;

  while (!stack.empty() && matched->size() < maxEntries && visited < kHardMaxVisitedNodes) {
    const ScanFrame frame = stack.back();
    stack.pop_back();
    const ofsl::filesystem_io::PathRequest req{frame.osPath};
    const auto listed = core.listDirectory(req);
    ValueStorage<ScanFrame> subDirs;
    for (const auto& entry : listed) {
      if (++visited >= kHardMaxVisitedNodes) break;
      const TextStorage relPath = joinRel(frame.relPrefix, entry.name);
      if (matchPathWithCompiledPattern(normPat, patSegs, relPath.data(), relPath.size(), true)) {
        matched->push_back(relPath);
        if (matched->size() >= maxEntries) break;
      }
      if (entry.kind == "directory" && frame.depth < maxDepth) {
        subDirs.push_back(ScanFrame{entry.uri, relPath, frame.depth + 1U});
      }
    }
    for (std::size_t i = subDirs.size(); i > 0U; --i) {
      stack.push_back(std::move(subDirs[i - 1U]));
    }
  }
  return OFSN_OK;
}

}  // namespace

ofsn_status_t globMatch(
    const char* pattern,
    std::uint64_t pattern_len,
    const char* path_text,
    std::uint64_t path_text_len,
    std::int32_t case_sensitive,
    std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  if ((pattern == nullptr && pattern_len != 0U) || (path_text == nullptr && path_text_len != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (path_text_len > OFSN_LIMIT_MANAGED_URI_MAX_BYTES_HARD_MAX) {
    return OFSN_FILESYSTEM_GLOB_ERR_LIMIT_EXCEEDED;
  }

  ofsn_status_t status = OFSN_ERR_INTERNAL;
  const ofsn_status_t excStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage normPat;
    ValueStorage<SegmentSlice> patSegs;
    status = validateAndNormalizePattern(pattern, pattern_len, &normPat, &patSegs);
    if (status != OFSN_OK) return;
    const bool matched = matchPathWithCompiledPattern(
        normPat,
        patSegs,
        path_text == nullptr ? "" : path_text,
        static_cast<std::size_t>(path_text_len),
        case_sensitive != 0);
    *out_value = matched ? 1 : 0;
    status = OFSN_OK;
  });
  return excStatus == OFSN_OK ? status : excStatus;
}

ofsn_status_t globFilter(
    const char* pattern,
    std::uint64_t pattern_len,
    const std::uint8_t* candidates,
    std::uint64_t candidates_len,
    std::int32_t case_sensitive,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  if ((pattern == nullptr && pattern_len != 0U) || (candidates == nullptr && candidates_len != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }

  ofsn_status_t status = OFSN_ERR_INTERNAL;
  const ofsn_status_t excStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage normPat;
    ValueStorage<SegmentSlice> patSegs;
    status = validateAndNormalizePattern(pattern, pattern_len, &normPat, &patSegs);
    if (status != OFSN_OK) return;

    ValueStorage<TextStorage> inputList;
    status = generatedCanonicalDecodeGlobFilterCandidates(candidates, candidates_len, &inputList);
    if (status != OFSN_OK) return;
    if (inputList.size() > kHardMaxEntries) {
      status = OFSN_FILESYSTEM_GLOB_ERR_LIMIT_EXCEEDED;
      return;
    }

    ValueStorage<TextStorage> matched;
    matched.reserve(inputList.size());
    for (const auto& candidate : inputList) {
      if (matchPathWithCompiledPattern(
              normPat, patSegs, candidate.data(), candidate.size(), case_sensitive != 0)) {
        matched.push_back(candidate);
      }
    }
    std::sort(matched.begin(), matched.end());
    status = generatedCanonicalEncodeGlobFilterResult(matched, out_buf, out_cap, out_len);
  });
  return excStatus == OFSN_OK ? status : excStatus;
}

ofsn_status_t globScan(
    const ofsn_context_t* context,
    const char* base_dir,
    std::uint64_t base_dir_len,
    const char* pattern,
    std::uint64_t pattern_len,
    std::uint32_t max_depth,
    std::uint32_t max_entries,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  if ((base_dir == nullptr && base_dir_len != 0U) || (pattern == nullptr && pattern_len != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (base_dir_len == 0U || base_dir_len > OFSN_LIMIT_MANAGED_URI_MAX_BYTES_HARD_MAX) {
    return OFSN_FILESYSTEM_GLOB_ERR_IO_ERROR;
  }
  for (std::uint64_t i = 0; i < base_dir_len; ++i) {
    if (base_dir[i] == '\0') return OFSN_FILESYSTEM_GLOB_ERR_IO_ERROR;
  }

  constexpr auto kHardDepth = static_cast<std::uint32_t>(OFSN_LIMIT_PATH_DEPTH_MAX_HARD_MAX);
  const std::uint32_t effectiveMaxDepth = (max_depth > kHardDepth) ? kHardDepth : max_depth;
  const std::uint32_t effectiveMaxEntries = (max_entries == 0U)
      ? kDefaultMaxEntries
      : ((max_entries > kHardMaxEntries) ? kHardMaxEntries : max_entries);

  ofsn_status_t status = OFSN_ERR_INTERNAL;
  const ofsn_status_t excStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage normPat;
    ValueStorage<SegmentSlice> patSegs;
    status = validateAndNormalizePattern(pattern, pattern_len, &normPat, &patSegs);
    if (status != OFSN_OK) return;

    TextStorage basePath(base_dir, static_cast<std::size_t>(base_dir_len));
    ValueStorage<TextStorage> matched;
    const bool isMemoryUri = basePath.size() >= 9U && std::memcmp(basePath.data(), "memory://", 9U) == 0;

#if defined(__EMSCRIPTEN__)
    if (isMemoryUri) {
      status = scanMemoryCore(basePath, normPat, patSegs, effectiveMaxDepth, effectiveMaxEntries, &matched);
    } else {
      status = OFSN_ERR_NOT_SUPPORTED;
    }
#elif defined(_WIN32)
    if (isMemoryUri) {
      status = scanMemoryCore(basePath, normPat, patSegs, effectiveMaxDepth, effectiveMaxEntries, &matched);
    } else {
      status = scanDirectoryWindows(basePath, normPat, patSegs, effectiveMaxDepth, effectiveMaxEntries, &matched);
    }
#else
    if (isMemoryUri) {
      status = scanMemoryCore(basePath, normPat, patSegs, effectiveMaxDepth, effectiveMaxEntries, &matched);
    } else {
      status = scanDirectoryPosix(basePath, normPat, patSegs, effectiveMaxDepth, effectiveMaxEntries, &matched);
    }
#endif
    if (status != OFSN_OK) return;
    std::sort(matched.begin(), matched.end());
    status = generatedCanonicalEncodeGlobScanResult(matched, out_buf, out_cap, out_len);
  });
  return excStatus == OFSN_OK ? status : excStatus;
}

}  // namespace ofsl::filesystem_glob
