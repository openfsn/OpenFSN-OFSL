// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
// 实现 Win32Path 纯值路径运算及 Win32 RFC 8089 file:// 双向转换；严禁读取 OS cwd。

#include "uri_path_common.hpp"

namespace ofsl::uri {
namespace {

using path_detail::ByteStorage;
using path_detail::ListStorage;
using path_detail::OptionalValue;
using path_detail::ParsedPathValue;
using path_detail::TextStorage;
using path_detail::TextView;

[[nodiscard]] bool isWin32Sep(char ch) noexcept {
  return ch == '/' || ch == '\\';
}

[[nodiscard]] bool isWindowsDriveLetter(char ch) noexcept {
  return detail::isAsciiAlpha(static_cast<unsigned char>(ch));
}

// 严格校验 UNC server/host（仅允许合法 reg-name ASCII 字符集或方括号 IPv6 字面量，严禁空白/控制/@/?/#/:/非 ASCII）。
[[nodiscard]] bool isValidUncHost(TextView host, bool allowPercent) noexcept {
  if (host.empty() || host == "?" || host == "." || host == "..") return false;
  if (host.front() == '[') {
    if (host.size() < 4U || host.back() != ']') return false;
    return detail::isValidIpv6Inner(host.substr(1U, host.size() - 2U));
  }
  for (std::size_t i = 0U; i < host.size(); ++i) {
    const auto byte = static_cast<unsigned char>(host[i]);
    if (detail::isUnreservedChar(byte) || detail::isSubDelimChar(byte)) continue;
    if (allowPercent && byte == '%') {
      if (i + 2U >= host.size()
          || detail::hexDigitValue(static_cast<unsigned char>(host[i + 1U])) < 0
          || detail::hexDigitValue(static_cast<unsigned char>(host[i + 2U])) < 0) {
        return false;
      }
      i += 2U;
      continue;
    }
    return false;
  }
  return true;
}

struct Win32RootInfo final {
  std::size_t rootEnd = 0U;
  bool isAbsolute = false;
  bool isUnc = false;
  bool hasDrive = false;
  bool invalidDrive = false;
  TextStorage canonicalDevice;  // 规范化后的根：C:\、C:、\\server\share\ 或单反斜杠
};

[[nodiscard]] Win32RootInfo inspectWin32Root(TextView path) {
  Win32RootInfo info;
  if (path.empty()) return info;
  const std::size_t len = path.size();

  if (isWin32Sep(path[0])) {
    info.isAbsolute = true;
    info.rootEnd = 1U;
    if (len > 1U && isWin32Sep(path[1])) {
      std::size_t j = 2U;
      while (j < len && !isWin32Sep(path[j])) ++j;
      if (j < len && j != 2U) {
        const TextView server = path.substr(2U, j - 2U);
        std::size_t last = j;
        while (j < len && isWin32Sep(path[j])) ++j;
        if (j < len && j != last) {
          last = j;
          while (j < len && !isWin32Sep(path[j])) ++j;
          const TextView share = path.substr(last, j - last);
          if (j == len) {
            info.rootEnd = len;
            info.isUnc = true;
            info.canonicalDevice = "\\\\";
            info.canonicalDevice.append(server);
            info.canonicalDevice.push_back('\\');
            info.canonicalDevice.append(share);
            info.canonicalDevice.push_back('\\');
            return info;
          }
          if (j != last) {
            info.rootEnd = j + 1U;
            info.isUnc = true;
            info.canonicalDevice = "\\\\";
            info.canonicalDevice.append(server);
            info.canonicalDevice.push_back('\\');
            info.canonicalDevice.append(share);
            info.canonicalDevice.push_back('\\');
            return info;
          }
        }
      }
    }
    info.canonicalDevice = "\\";
    return info;
  }

  if (len >= 2U && path[1] == ':') {
    if (!isWindowsDriveLetter(path[0])) {
      info.invalidDrive = true;
      return info;
    }
    info.hasDrive = true;
    if (len > 2U && isWin32Sep(path[2])) {
      info.isAbsolute = true;
      info.rootEnd = 3U;
      info.canonicalDevice.push_back(path[0]);
      info.canonicalDevice.append(":\\");
    } else {
      info.isAbsolute = false;
      info.rootEnd = 2U;
      info.canonicalDevice.push_back(path[0]);
      info.canonicalDevice.push_back(':');
    }
  }
  return info;
}

[[nodiscard]] bool win32IsAbsoluteImpl(TextView path) noexcept {
  if (path.empty()) return false;
  if (isWin32Sep(path[0])) return true;
  return path.size() > 2U && isWindowsDriveLetter(path[0]) && path[1] == ':' && isWin32Sep(path[2]);
}

[[nodiscard]] TextStorage win32NormalizeImpl(TextView path) {
  if (path.empty()) return ".";
  const Win32RootInfo root = inspectWin32Root(path);
  const bool trailingSeparator = isWin32Sep(path.back());
  const bool isAbsForSegments = root.isAbsolute;

  TextStorage tail = path_detail::normalizeSegments(
      path.substr(root.rootEnd),
      !isAbsForSegments,
      '\\',
      isWin32Sep);

  if (tail.empty()) {
    if (!isAbsForSegments) {
      if (root.canonicalDevice.empty()) {
        return trailingSeparator ? ".\\" : ".";
      }
      TextStorage out = root.canonicalDevice;
      out.push_back('.');
      return out;
    }
    return root.canonicalDevice;
  }

  if (trailingSeparator) tail.push_back('\\');
  if (root.canonicalDevice.empty()) return tail;
  TextStorage out = root.canonicalDevice;
  out.append(tail);
  return out;
}

[[nodiscard]] TextStorage win32JoinImpl(const ListStorage<TextStorage>& paths) {
  if (paths.empty()) return ".";
  TextStorage joined;
  TextView firstPart;
  for (const auto& item : paths) {
    if (!item.empty()) {
      if (joined.empty()) {
        joined = item;
        firstPart = TextView(item.data(), item.size());
      } else {
        joined.push_back('\\');
        joined.append(item);
      }
    }
  }
  if (joined.empty()) return ".";

  // 对齐 Node.js path.win32.join：防止非 UNC 首段拼接后意外产生 `\\host` 前缀。
  bool needsTrim = true;
  if (firstPart.size() >= 2U && isWin32Sep(firstPart[0]) && isWin32Sep(firstPart[1])) {
    if (firstPart.size() == 2U || !isWin32Sep(firstPart[2])) {
      needsTrim = false;
    }
  }
  if (needsTrim) {
    std::size_t slashCount = 0U;
    while (slashCount < joined.size() && isWin32Sep(joined[slashCount])) {
      ++slashCount;
    }
    if (slashCount >= 2U) {
      joined.erase(0U, slashCount - 1U);
    }
  }
  return win32NormalizeImpl(TextView(joined.data(), joined.size()));
}

[[nodiscard]] TextStorage win32DirnameImpl(TextView path) {
  if (path.empty()) return ".";
  const Win32RootInfo root = inspectWin32Root(path);
  if (root.rootEnd == 0U) {
    std::size_t end = TextView::npos;
    bool matchedSlash = true;
    for (std::size_t idx = path.size(); idx > 0U; --idx) {
      const std::size_t i = idx - 1U;
      if (isWin32Sep(path[i])) {
        if (!matchedSlash) {
          end = i;
          break;
        }
      } else {
        matchedSlash = false;
      }
    }
    return end == TextView::npos ? TextStorage(".") : TextStorage(path.substr(0U, end));
  }

  std::size_t end = TextView::npos;
  bool matchedSlash = true;
  for (std::size_t idx = path.size(); idx > root.rootEnd; --idx) {
    const std::size_t i = idx - 1U;
    if (isWin32Sep(path[i])) {
      if (!matchedSlash) {
        end = i;
        break;
      }
    } else {
      matchedSlash = false;
    }
  }
  if (end == TextView::npos) return TextStorage(path.substr(0U, root.rootEnd));
  return TextStorage(path.substr(0U, end));
}

[[nodiscard]] TextStorage win32BasenameImpl(
    TextView path,
    const OptionalValue<TextStorage>& suffix) {
  if (path.empty()) return {};
  std::size_t startBound = 0U;
  if (path.size() >= 2U && isWindowsDriveLetter(path[0]) && path[1] == ':') {
    startBound = 2U;
  }
  std::size_t end = TextView::npos;
  std::size_t start = startBound;
  bool matchedSlash = true;
  for (std::size_t idx = path.size(); idx > startBound; --idx) {
    const std::size_t i = idx - 1U;
    if (isWin32Sep(path[i])) {
      if (!matchedSlash) {
        start = i + 1U;
        break;
      }
    } else if (end == TextView::npos) {
      matchedSlash = false;
      end = i + 1U;
    }
  }
  if (end == TextView::npos) return {};
  const TextView base = path.substr(start, end - start);
  return path_detail::stripMatchingSuffix(path, base, suffix);
}

[[nodiscard]] TextStorage win32ExtnameImpl(TextView path) {
  const std::size_t startBound =
      (path.size() >= 2U && isWindowsDriveLetter(path[0]) && path[1] == ':') ? 2U : 0U;
  return path_detail::computeExtnameRange(path, startBound, isWin32Sep);
}

[[nodiscard]] ParsedPathValue win32ParseImpl(TextView path) {
  ParsedPathValue ret;
  if (path.empty()) return ret;
  const Win32RootInfo root = inspectWin32Root(path);
  ret.root.assign(path.substr(0U, root.rootEnd));

  std::size_t startDot = TextView::npos;
  std::size_t startPart = root.rootEnd;
  std::size_t end = TextView::npos;
  bool matchedSlash = true;
  int preDotState = 0;

  for (std::size_t idx = path.size(); idx > root.rootEnd; --idx) {
    const std::size_t i = idx - 1U;
    const char ch = path[i];
    if (isWin32Sep(ch)) {
      if (!matchedSlash) {
        startPart = i + 1U;
        break;
      }
      continue;
    }
    if (end == TextView::npos) {
      matchedSlash = false;
      end = i + 1U;
    }
    if (ch == '.') {
      if (startDot == TextView::npos) startDot = i;
      else if (preDotState != 1) preDotState = 1;
    } else if (startDot != TextView::npos) {
      preDotState = -1;
    }
  }

  if (end == TextView::npos) {
    ret.dir = ret.root;
    return ret;
  }

  if (startPart > root.rootEnd) {
    ret.dir.assign(path.substr(0U, startPart - 1U));
  } else {
    ret.dir = ret.root;
  }

  ret.base.assign(path.substr(startPart, end - startPart));
  if (startDot == TextView::npos
      || preDotState == 0
      || (preDotState == 1 && startDot == end - 1U && startDot == startPart + 1U)) {
    ret.name = ret.base;
  } else {
    ret.name.assign(path.substr(startPart, startDot - startPart));
    ret.ext.assign(path.substr(startDot, end - startDot));
  }
  return ret;
}

[[nodiscard]] ofsn_status_t win32RelativeImpl(
    TextView from,
    TextView to,
    TextStorage& outResult) {
  if (path_detail::containsNul(from) || path_detail::containsNul(to)) {
    return OFSN_URI_ERR_INVALID_PATH;
  }
  const Win32RootInfo fromRootRaw = inspectWin32Root(from);
  const Win32RootInfo toRootRaw = inspectWin32Root(to);
  if (fromRootRaw.invalidDrive || toRootRaw.invalidDrive) return OFSN_URI_ERR_INVALID_PATH;
  if (!win32IsAbsoluteImpl(from) || !win32IsAbsoluteImpl(to)) {
    return OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED;
  }
  const bool fromHasNamedRoot = fromRootRaw.hasDrive || fromRootRaw.isUnc;
  const bool toHasNamedRoot = toRootRaw.hasDrive || toRootRaw.isUnc;
  if (fromHasNamedRoot != toHasNamedRoot) {
    // 一方为无盘符根 `\foo` 时依赖 OS 宿主当前盘符，纯值计算禁止臆测。
    return OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED;
  }

  TextStorage fromNorm = win32NormalizeImpl(from);
  TextStorage toNorm = win32NormalizeImpl(to);
  const Win32RootInfo fromNormRoot = inspectWin32Root(TextView(fromNorm));
  const Win32RootInfo toNormRoot = inspectWin32Root(TextView(toNorm));

  if (fromNorm.size() > fromNormRoot.canonicalDevice.size() && fromNorm.back() == '\\') {
    fromNorm.pop_back();
  }
  if (toNorm.size() > toNormRoot.canonicalDevice.size() && toNorm.back() == '\\') {
    toNorm.pop_back();
  }

  if (!path_detail::asciiEqualsIgnoreCase(
          TextView(fromNormRoot.canonicalDevice),
          TextView(toNormRoot.canonicalDevice))) {
    outResult = toNorm;
    return OFSN_OK;
  }

  const TextView fromTail = TextView(fromNorm).substr(fromNormRoot.canonicalDevice.size());
  const TextView toTail = TextView(toNorm).substr(toNormRoot.canonicalDevice.size());
  const ListStorage<TextView> fromSegs = path_detail::splitPathSegments(fromTail, '\\');
  const ListStorage<TextView> toSegs = path_detail::splitPathSegments(toTail, '\\');

  std::size_t common = 0U;
  while (common < fromSegs.size()
      && common < toSegs.size()
      && path_detail::asciiEqualsIgnoreCase(fromSegs[common], toSegs[common])) {
    ++common;
  }

  if (common == fromSegs.size() && common == toSegs.size()) {
    outResult.clear();
    return OFSN_OK;
  }

  outResult.clear();
  for (std::size_t i = common; i < fromSegs.size(); ++i) {
    if (!outResult.empty()) outResult.push_back('\\');
    outResult.append("..");
  }
  for (std::size_t i = common; i < toSegs.size(); ++i) {
    if (!outResult.empty()) outResult.push_back('\\');
    outResult.append(toSegs[i]);
  }
  return OFSN_OK;
}

[[nodiscard]] ofsn_status_t win32ToFileUriImpl(TextView path, TextStorage& outUri) {
  if (path_detail::containsNul(path)) return OFSN_URI_ERR_INVALID_PATH;
  if (path.empty()) return OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED;

  // 检查 `1:\...` 等非法盘符前缀。
  if (path.size() >= 2U && path[1] == ':' && !isWindowsDriveLetter(path[0])) {
    return OFSN_URI_ERR_INVALID_PATH;
  }

  // UNC 路径：`\\server\share...`
  if (path.size() >= 2U && isWin32Sep(path[0]) && isWin32Sep(path[1])) {
    std::size_t pos = 2U;
    std::size_t serverEnd = pos;
    while (serverEnd < path.size() && !isWin32Sep(path[serverEnd])) ++serverEnd;
    if (serverEnd == pos || serverEnd >= path.size()) return OFSN_URI_ERR_INVALID_PATH;
    const TextView server = path.substr(pos, serverEnd - pos);
    if (!isValidUncHost(server, false)) {
      return OFSN_URI_ERR_INVALID_PATH;
    }

    pos = serverEnd;
    while (pos < path.size() && isWin32Sep(path[pos])) ++pos;
    if (pos >= path.size()) return OFSN_URI_ERR_INVALID_PATH;

    std::size_t shareEnd = pos;
    while (shareEnd < path.size() && !isWin32Sep(path[shareEnd])) ++shareEnd;
    if (shareEnd == pos) return OFSN_URI_ERR_INVALID_PATH;
    const TextView share = path.substr(pos, shareEnd - pos);

    const bool hasTailSlash = shareEnd < path.size() && isWin32Sep(path.back());
    const TextView tailRaw = shareEnd < path.size() ? path.substr(shareEnd) : TextView{};
    const TextStorage tailNorm = path_detail::normalizeSegments(tailRaw, false, '/', isWin32Sep);

    outUri = "file://";
    for (const char ch : server) {
      outUri.push_back(detail::toLowerAscii(static_cast<unsigned char>(ch)));
    }
    outUri.push_back('/');
    path_detail::appendPercentEncodedFileSegment(outUri, share);
    if (!tailNorm.empty()) {
      const ListStorage<TextView> segs = path_detail::splitPathSegments(TextView(tailNorm), '/');
      for (const TextView seg : segs) {
        outUri.push_back('/');
        path_detail::appendPercentEncodedFileSegment(outUri, seg);
      }
      if (hasTailSlash) outUri.push_back('/');
    } else if (shareEnd < path.size()) {
      outUri.push_back('/');
    }
    if (outUri.size() > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    return OFSN_OK;
  }

  // 盘符绝对路径：`C:\...` 或 `C:/...`
  if (path.size() >= 3U && isWindowsDriveLetter(path[0]) && path[1] == ':' && isWin32Sep(path[2])) {
    const TextStorage normalized = win32NormalizeImpl(path);
    const TextView normView(normalized);
    outUri = "file:///";
    outUri.push_back(normView[0]);
    outUri.append(":/");
    if (normView.size() > 3U) {
      const bool hasTrailingSlash = normView.back() == '\\';
      const ListStorage<TextView> segs = path_detail::splitPathSegments(normView.substr(3U), '\\');
      for (std::size_t i = 0U; i < segs.size(); ++i) {
        if (i > 0U) outUri.push_back('/');
        path_detail::appendPercentEncodedFileSegment(outUri, segs[i]);
      }
      if (hasTrailingSlash) outUri.push_back('/');
    }
    if (outUri.size() > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    return OFSN_OK;
  }

  // 相对路径、驱动器相对路径 `C:foo`、无盘符根 `\foo` 均不得臆测当前盘符或 cwd。
  return OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED;
}

[[nodiscard]] ofsn_status_t win32FromFileUriImpl(TextView uri, TextStorage& outPath) {
  TextView host;
  TextView rawPath;
  const ofsn_status_t splitStatus = path_detail::parseFileUriComponents(uri, host, rawPath);
  if (splitStatus != OFSN_OK) return splitStatus;

  if (host.empty() || path_detail::asciiEqualsIgnoreCase(host, "localhost")) {
    // 严格盘符形式：`/C:/...`
    if (rawPath.size() < 4U
        || rawPath[0] != '/'
        || !isWindowsDriveLetter(rawPath[1])
        || rawPath[2] != ':'
        || rawPath[3] != '/') {
      return OFSN_URI_ERR_INVALID_FILE_URI;
    }
    TextStorage decodedPath;
    const ofsn_status_t decodeStatus = path_detail::percentDecodeFilePath(rawPath, true, decodedPath);
    if (decodeStatus != OFSN_OK) return decodeStatus;
    outPath.clear();
    outPath.reserve(decodedPath.size() - 1U);
    for (std::size_t i = 1U; i < decodedPath.size(); ++i) {
      outPath.push_back(decodedPath[i] == '/' ? '\\' : decodedPath[i]);
    }
    if (outPath.size() > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    return OFSN_OK;
  }

  // UNC 形式：`file://server/share...`
  if (!isValidUncHost(host, true)) return OFSN_URI_ERR_INVALID_FILE_URI;
  TextStorage decodedHost;
  const ofsn_status_t hostStatus = path_detail::percentDecodeFilePath(host, true, decodedHost);
  if (hostStatus != OFSN_OK || !isValidUncHost(TextView(decodedHost), false)) {
    return OFSN_URI_ERR_INVALID_FILE_URI;
  }

  // UNC 必须带非空 share 段（拒绝 `file://server` 与 `file://server/`）。
  if (rawPath.size() < 2U || rawPath[0] != '/' || rawPath[1] == '/') {
    return OFSN_URI_ERR_INVALID_FILE_URI;
  }
  TextStorage decodedPath;
  const ofsn_status_t pathStatus = path_detail::percentDecodeFilePath(rawPath, true, decodedPath);
  if (pathStatus != OFSN_OK) return pathStatus;

  outPath = "\\\\";
  outPath.append(decodedHost);
  for (const char ch : decodedPath) {
    outPath.push_back(ch == '/' ? '\\' : ch);
  }
  if (outPath.size() > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return OFSN_OK;
}

}  // namespace

ofsn_status_t win32PathNormalize(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  return path_detail::runUnaryStringPathOp(
      path, pathLength, outBuffer, outCapacity, outLength,
      [](TextView view, TextStorage& out) -> ofsn_status_t {
        out = win32NormalizeImpl(view);
        return OFSN_OK;
      });
}

ofsn_status_t win32PathJoin(
    const std::uint8_t* paths, std::uint64_t pathsLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  const ofsn_status_t outStatus = path_detail::validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outStatus != OFSN_OK) return outStatus;
  const ofsn_status_t inStatus = path_detail::validateInputPointer(paths, pathsLength);
  if (inStatus != OFSN_OK) return inStatus;

  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ListStorage<TextStorage> items;
    innerStatus = path_detail::decodeStringArrayJson(paths, pathsLength, items);
    if (innerStatus != OFSN_OK) return;
    innerStatus = path_detail::writePathString(win32JoinImpl(items), outBuffer, outCapacity, outLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : innerStatus;
}

ofsn_status_t win32PathDirname(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  return path_detail::runUnaryStringPathOp(
      path, pathLength, outBuffer, outCapacity, outLength,
      [](TextView view, TextStorage& out) -> ofsn_status_t {
        out = win32DirnameImpl(view);
        return OFSN_OK;
      });
}

ofsn_status_t win32PathBasename(
    const char* path, std::uint64_t pathLength,
    const std::uint8_t* suffix, std::uint64_t suffixLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  const ofsn_status_t outStatus = path_detail::validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outStatus != OFSN_OK) return outStatus;
  const ofsn_status_t pathStatus = path_detail::validateInputPointer(path, pathLength);
  if (pathStatus != OFSN_OK) return pathStatus;
  const ofsn_status_t suffixStatus = path_detail::validateInputPointer(suffix, suffixLength);
  if (suffixStatus != OFSN_OK) return suffixStatus;
  if (pathLength > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const TextView pathView = path_detail::inputTextView(path, pathLength);
  if (!path_detail::isValidUtf8Text(pathView)) return OFSN_ERR_INVALID_ARG;

  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    OptionalValue<TextStorage> decodedSuffix;
    innerStatus = path_detail::decodeOptionalSuffixJson(suffix, suffixLength, decodedSuffix);
    if (innerStatus != OFSN_OK) return;
    innerStatus = path_detail::writePathString(
        win32BasenameImpl(pathView, decodedSuffix), outBuffer, outCapacity, outLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : innerStatus;
}

ofsn_status_t win32PathExtname(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  return path_detail::runUnaryStringPathOp(
      path, pathLength, outBuffer, outCapacity, outLength,
      [](TextView view, TextStorage& out) -> ofsn_status_t {
        out = win32ExtnameImpl(view);
        return OFSN_OK;
      });
}

ofsn_status_t win32PathIsAbsolute(
    const char* path, std::uint64_t pathLength,
    std::int32_t* outValue) noexcept {
  if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
  const ofsn_status_t inStatus = path_detail::validateInputPointer(path, pathLength);
  if (inStatus != OFSN_OK) return inStatus;
  if (pathLength > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const TextView view = path_detail::inputTextView(path, pathLength);
  if (!path_detail::isValidUtf8Text(view)) return OFSN_ERR_INVALID_ARG;

  return ofsl::runtime::invokeWithExceptionStatus([&] {
    *outValue = win32IsAbsoluteImpl(view) ? 1 : 0;
  });
}

ofsn_status_t win32PathRelative(
    const char* from, std::uint64_t fromLength,
    const char* to, std::uint64_t toLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  const ofsn_status_t outStatus = path_detail::validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outStatus != OFSN_OK) return outStatus;
  const ofsn_status_t fromStatus = path_detail::validateInputPointer(from, fromLength);
  if (fromStatus != OFSN_OK) return fromStatus;
  const ofsn_status_t toStatus = path_detail::validateInputPointer(to, toLength);
  if (toStatus != OFSN_OK) return toStatus;
  if (fromLength > detail::kMaxStringBytes || toLength > detail::kMaxStringBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  const TextView fromView = path_detail::inputTextView(from, fromLength);
  const TextView toView = path_detail::inputTextView(to, toLength);
  if (!path_detail::isValidUtf8Text(fromView) || !path_detail::isValidUtf8Text(toView)) {
    return OFSN_ERR_INVALID_ARG;
  }

  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage result;
    innerStatus = win32RelativeImpl(fromView, toView, result);
    if (innerStatus != OFSN_OK) return;
    innerStatus = path_detail::writePathString(result, outBuffer, outCapacity, outLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : innerStatus;
}

ofsn_status_t win32PathParse(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  const ofsn_status_t outStatus = path_detail::validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outStatus != OFSN_OK) return outStatus;
  const ofsn_status_t inStatus = path_detail::validateInputPointer(path, pathLength);
  if (inStatus != OFSN_OK) return inStatus;
  if (pathLength > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const TextView view = path_detail::inputTextView(path, pathLength);
  if (!path_detail::isValidUtf8Text(view)) return OFSN_ERR_INVALID_ARG;

  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    const ByteStorage encoded = path_detail::encodeParsedPathJson(win32ParseImpl(view));
    innerStatus = path_detail::writeBytes(
        encoded.data(), encoded.size(), outBuffer, outCapacity, outLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : innerStatus;
}

ofsn_status_t win32PathFormat(
    const std::uint8_t* parsed, std::uint64_t parsedLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  const ofsn_status_t outStatus = path_detail::validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outStatus != OFSN_OK) return outStatus;
  const ofsn_status_t inStatus = path_detail::validateInputPointer(parsed, parsedLength);
  if (inStatus != OFSN_OK) return inStatus;

  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ParsedPathValue value;
    innerStatus = path_detail::decodeParsedPathJson(parsed, parsedLength, value);
    if (innerStatus != OFSN_OK) return;
    innerStatus = path_detail::writePathString(
        path_detail::formatParsedPathImpl(value, '\\'), outBuffer, outCapacity, outLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : innerStatus;
}

ofsn_status_t win32PathToFileUri(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  return path_detail::runUnaryStringPathOp(
      path, pathLength, outBuffer, outCapacity, outLength,
      [](TextView view, TextStorage& out) -> ofsn_status_t {
        return win32ToFileUriImpl(view, out);
      });
}

ofsn_status_t win32PathFromFileUri(
    const char* uri, std::uint64_t uriLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  return path_detail::runUnaryStringPathOp(
      uri, uriLength, outBuffer, outCapacity, outLength,
      [](TextView view, TextStorage& out) -> ofsn_status_t {
        return win32FromFileUriImpl(view, out);
      });
}

}  // namespace ofsl::uri
