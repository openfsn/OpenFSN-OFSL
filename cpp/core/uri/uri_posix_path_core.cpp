// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
// 实现 PosixPath 纯值路径运算及 POSIX RFC 8089 file:// 双向转换；严禁读取 OS cwd。

#include "uri_path_common.hpp"

namespace ofsl::uri {
namespace {

using path_detail::ByteStorage;
using path_detail::ListStorage;
using path_detail::OptionalValue;
using path_detail::ParsedPathValue;
using path_detail::TextStorage;
using path_detail::TextView;

[[nodiscard]] bool isPosixSep(char ch) noexcept {
  return ch == '/';
}

[[nodiscard]] bool posixIsAbsoluteImpl(TextView path) noexcept {
  return !path.empty() && isPosixSep(path.front());
}

[[nodiscard]] TextStorage posixNormalizeImpl(TextView path) {
  if (path.empty()) return ".";
  const bool isAbsolute = isPosixSep(path.front());
  const bool trailingSeparator = isPosixSep(path.back());
  TextStorage normalized = path_detail::normalizeSegments(path, !isAbsolute, '/', isPosixSep);
  if (normalized.empty()) {
    if (isAbsolute) return "/";
    return trailingSeparator ? "./" : ".";
  }
  if (trailingSeparator) normalized.push_back('/');
  if (isAbsolute) {
    TextStorage out("/");
    out.append(normalized);
    return out;
  }
  return normalized;
}

[[nodiscard]] TextStorage posixJoinImpl(const ListStorage<TextStorage>& paths) {
  if (paths.empty()) return ".";
  TextStorage joined;
  for (const auto& item : paths) {
    if (!item.empty()) {
      if (joined.empty()) {
        joined = item;
      } else {
        joined.push_back('/');
        joined.append(item);
      }
    }
  }
  if (joined.empty()) return ".";
  return posixNormalizeImpl(TextView(joined.data(), joined.size()));
}

[[nodiscard]] TextStorage posixDirnameImpl(TextView path) {
  if (path.empty()) return ".";
  const bool hasRoot = isPosixSep(path.front());
  std::size_t end = TextView::npos;
  bool matchedSlash = true;
  for (std::size_t idx = path.size(); idx > 1U; --idx) {
    const std::size_t i = idx - 1U;
    if (isPosixSep(path[i])) {
      if (!matchedSlash) {
        end = i;
        break;
      }
    } else {
      matchedSlash = false;
    }
  }
  if (end == TextView::npos) return hasRoot ? "/" : ".";
  if (hasRoot && end == 1U) return "//";
  return TextStorage(path.substr(0U, end));
}

[[nodiscard]] TextStorage posixBasenameImpl(
    TextView path,
    const OptionalValue<TextStorage>& suffix) {
  if (path.empty()) return {};
  std::size_t end = TextView::npos;
  std::size_t start = 0U;
  bool matchedSlash = true;
  for (std::size_t idx = path.size(); idx > 0U; --idx) {
    const std::size_t i = idx - 1U;
    if (isPosixSep(path[i])) {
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

[[nodiscard]] TextStorage posixExtnameImpl(TextView path) {
  return path_detail::computeExtnameRange(path, 0U, isPosixSep);
}

[[nodiscard]] ParsedPathValue posixParseImpl(TextView path) {
  ParsedPathValue ret;
  if (path.empty()) return ret;
  const bool isAbsolute = isPosixSep(path.front());
  if (isAbsolute) ret.root = "/";

  std::size_t startDot = TextView::npos;
  std::size_t startPart = 0U;
  std::size_t end = TextView::npos;
  bool matchedSlash = true;
  int preDotState = 0;

  for (std::size_t idx = path.size(); idx > 0U; --idx) {
    const std::size_t i = idx - 1U;
    const char ch = path[i];
    if (isPosixSep(ch)) {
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

  const std::size_t dirEnd = startPart > 0U ? startPart - 1U : 0U;
  if (startPart == 0U) {
    ret.dir = "";
  } else if (dirEnd == 0U) {
    ret.dir = isAbsolute ? "/" : "";
  } else {
    ret.dir.assign(path.substr(0U, dirEnd));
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

[[nodiscard]] ofsn_status_t posixRelativeImpl(
    TextView from,
    TextView to,
    TextStorage& outResult) {
  if (path_detail::containsNul(from) || path_detail::containsNul(to)) {
    return OFSN_URI_ERR_INVALID_PATH;
  }
  if (!posixIsAbsoluteImpl(from) || !posixIsAbsoluteImpl(to)) {
    return OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED;
  }

  TextStorage fromNorm = posixNormalizeImpl(from);
  TextStorage toNorm = posixNormalizeImpl(to);
  if (fromNorm.size() > 1U && fromNorm.back() == '/') fromNorm.pop_back();
  if (toNorm.size() > 1U && toNorm.back() == '/') toNorm.pop_back();
  if (fromNorm == toNorm) {
    outResult.clear();
    return OFSN_OK;
  }

  const ListStorage<TextView> fromSegs =
      path_detail::splitPathSegments(TextView(fromNorm).substr(1U), '/');
  const ListStorage<TextView> toSegs =
      path_detail::splitPathSegments(TextView(toNorm).substr(1U), '/');
  std::size_t common = 0U;
  while (common < fromSegs.size() && common < toSegs.size() && fromSegs[common] == toSegs[common]) {
    ++common;
  }

  outResult.clear();
  for (std::size_t i = common; i < fromSegs.size(); ++i) {
    if (!outResult.empty()) outResult.push_back('/');
    outResult.append("..");
  }
  for (std::size_t i = common; i < toSegs.size(); ++i) {
    if (!outResult.empty()) outResult.push_back('/');
    outResult.append(toSegs[i]);
  }
  return OFSN_OK;
}

[[nodiscard]] ofsn_status_t posixToFileUriImpl(TextView path, TextStorage& outUri) {
  if (path_detail::containsNul(path)) return OFSN_URI_ERR_INVALID_PATH;
  if (!posixIsAbsoluteImpl(path)) return OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED;

  const TextStorage normalized = posixNormalizeImpl(path);
  outUri = "file://";
  if (normalized == "/") {
    outUri.push_back('/');
    return OFSN_OK;
  }
  const TextView normView(normalized);
  const bool hasTrailingSlash = normView.size() > 1U && normView.back() == '/';
  const ListStorage<TextView> segs = path_detail::splitPathSegments(normView.substr(1U), '/');
  for (const TextView seg : segs) {
    outUri.push_back('/');
    path_detail::appendPercentEncodedFileSegment(outUri, seg);
  }
  if (hasTrailingSlash) outUri.push_back('/');
  if (outUri.size() > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return OFSN_OK;
}

[[nodiscard]] ofsn_status_t posixFromFileUriImpl(TextView uri, TextStorage& outPath) {
  TextView host;
  TextView rawPath;
  const ofsn_status_t splitStatus = path_detail::parseFileUriComponents(uri, host, rawPath);
  if (splitStatus != OFSN_OK) return splitStatus;

  if (!host.empty() && !path_detail::asciiEqualsIgnoreCase(host, "localhost")) {
    return OFSN_URI_ERR_INVALID_FILE_URI;
  }
  if (rawPath.empty() || rawPath.front() != '/') {
    return OFSN_URI_ERR_INVALID_FILE_URI;
  }

  const ofsn_status_t decodeStatus = path_detail::percentDecodeFilePath(rawPath, false, outPath);
  if (decodeStatus != OFSN_OK) return decodeStatus;
  if (outPath.size() > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return OFSN_OK;
}

}  // namespace

ofsn_status_t posixPathNormalize(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  return path_detail::runUnaryStringPathOp(
      path, pathLength, outBuffer, outCapacity, outLength,
      [](TextView view, TextStorage& out) -> ofsn_status_t {
        out = posixNormalizeImpl(view);
        return OFSN_OK;
      });
}

ofsn_status_t posixPathJoin(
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
    innerStatus = path_detail::writePathString(posixJoinImpl(items), outBuffer, outCapacity, outLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : innerStatus;
}

ofsn_status_t posixPathDirname(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  return path_detail::runUnaryStringPathOp(
      path, pathLength, outBuffer, outCapacity, outLength,
      [](TextView view, TextStorage& out) -> ofsn_status_t {
        out = posixDirnameImpl(view);
        return OFSN_OK;
      });
}

ofsn_status_t posixPathBasename(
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
        posixBasenameImpl(pathView, decodedSuffix), outBuffer, outCapacity, outLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : innerStatus;
}

ofsn_status_t posixPathExtname(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  return path_detail::runUnaryStringPathOp(
      path, pathLength, outBuffer, outCapacity, outLength,
      [](TextView view, TextStorage& out) -> ofsn_status_t {
        out = posixExtnameImpl(view);
        return OFSN_OK;
      });
}

ofsn_status_t posixPathIsAbsolute(
    const char* path, std::uint64_t pathLength,
    std::int32_t* outValue) noexcept {
  if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
  const ofsn_status_t inStatus = path_detail::validateInputPointer(path, pathLength);
  if (inStatus != OFSN_OK) return inStatus;
  if (pathLength > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const TextView view = path_detail::inputTextView(path, pathLength);
  if (!path_detail::isValidUtf8Text(view)) return OFSN_ERR_INVALID_ARG;

  return ofsl::runtime::invokeWithExceptionStatus([&] {
    *outValue = posixIsAbsoluteImpl(view) ? 1 : 0;
  });
}

ofsn_status_t posixPathRelative(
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
    innerStatus = posixRelativeImpl(fromView, toView, result);
    if (innerStatus != OFSN_OK) return;
    innerStatus = path_detail::writePathString(result, outBuffer, outCapacity, outLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : innerStatus;
}

ofsn_status_t posixPathParse(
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
    const ByteStorage encoded = path_detail::encodeParsedPathJson(posixParseImpl(view));
    innerStatus = path_detail::writeBytes(
        encoded.data(), encoded.size(), outBuffer, outCapacity, outLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : innerStatus;
}

ofsn_status_t posixPathFormat(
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
        path_detail::formatParsedPathImpl(value, '/'), outBuffer, outCapacity, outLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : innerStatus;
}

ofsn_status_t posixPathToFileUri(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  return path_detail::runUnaryStringPathOp(
      path, pathLength, outBuffer, outCapacity, outLength,
      [](TextView view, TextStorage& out) -> ofsn_status_t {
        return posixToFileUriImpl(view, out);
      });
}

ofsn_status_t posixPathFromFileUri(
    const char* uri, std::uint64_t uriLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept {
  return path_detail::runUnaryStringPathOp(
      uri, uriLength, outBuffer, outCapacity, outLength,
      [](TextView view, TextStorage& out) -> ofsn_status_t {
        return posixFromFileUriImpl(view, out);
      });
}

}  // namespace ofsl::uri
