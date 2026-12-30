// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
// PosixPath 与 Win32Path 共用的纯值路径校验、Canonical JSON 编解码与公共分段算法头。
#ifndef OPENFSN_OFSL_CPP_CORE_URI_URI_PATH_COMMON_HPP_
#define OPENFSN_OFSL_CPP_CORE_URI_URI_PATH_COMMON_HPP_

#include "uri_core.h"

#include "../../c_api/ofsn_uri.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"
#include "../ofstd/ofstd_canonical_json.h"
#include "../ofstd/ofstd_storage.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <new>

namespace ofsl::uri::path_detail {

using ByteStorage = ofsl::ofstd::ByteStorage;
using CanonicalJsonFieldDescriptor = ofsl::ofstd::CanonicalJsonFieldDescriptor;
using CanonicalJsonTypeDescriptor = ofsl::ofstd::CanonicalJsonTypeDescriptor;
using CanonicalJsonTypeKind = ofsl::ofstd::CanonicalJsonTypeKind;
using CanonicalJsonValue = ofsl::ofstd::CanonicalJsonValue;
using TextStorage = ofsl::ofstd::TextStorage;
using TextView = std::basic_string_view<char>;
template <typename T>
using ListStorage = ofsl::ofstd::ValueStorage<T>;
template <typename T>
using OptionalValue = ofsl::ofstd::Optional<T>;

struct ParsedPathValue final {
  TextStorage root;
  TextStorage dir;
  TextStorage base;
  TextStorage ext;
  TextStorage name;
};

inline constexpr CanonicalJsonTypeDescriptor kOptionalSuffixDescriptor{
    CanonicalJsonTypeKind::optional,
    "PathBasenameSuffix",
    &ofsl::ofstd::kCanonicalJsonStringDescriptor};

inline constexpr CanonicalJsonTypeDescriptor kPathArrayDescriptor{
    CanonicalJsonTypeKind::array,
    "PathJoinPaths",
    &ofsl::ofstd::kCanonicalJsonStringDescriptor};

inline constexpr CanonicalJsonFieldDescriptor kParsedPathFields[] = {
    {"base", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"dir", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"ext", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"root", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kParsedPathDescriptor{
    CanonicalJsonTypeKind::structure, "ParsedPath", nullptr, nullptr,
    nullptr, kParsedPathFields, 5, nullptr, 0};

[[nodiscard]] inline ofsn_status_t validateOutputPointers(
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (outLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuffer == nullptr && outCapacity != 0U) return OFSN_ERR_NULL_PTR;
  return OFSN_OK;
}

[[nodiscard]] inline ofsn_status_t validateInputPointer(
    const char* input,
    std::uint64_t length) noexcept {
  return input == nullptr && length != 0U ? OFSN_ERR_NULL_PTR : OFSN_OK;
}

[[nodiscard]] inline ofsn_status_t validateInputPointer(
    const std::uint8_t* input,
    std::uint64_t length) noexcept {
  return input == nullptr && length != 0U ? OFSN_ERR_NULL_PTR : OFSN_OK;
}

[[nodiscard]] inline TextView inputTextView(const char* input, std::uint64_t length) noexcept {
  return {input == nullptr ? "" : input, static_cast<std::size_t>(length)};
}

[[nodiscard]] inline bool isValidUtf8Text(TextView text) noexcept {
  if (text.empty()) return true;
  return ofsl::runtime::is_valid_utf8(
      reinterpret_cast<const std::uint8_t*>(text.data()),
      static_cast<std::uint64_t>(text.size()));
}

[[nodiscard]] inline bool containsNul(TextView text) noexcept {
  return text.find('\0') != TextView::npos;
}

[[nodiscard]] inline bool asciiEqualsIgnoreCase(TextView lhs, TextView rhs) noexcept {
  if (lhs.size() != rhs.size()) return false;
  for (std::size_t i = 0U; i < lhs.size(); ++i) {
    if (detail::toLowerAscii(static_cast<unsigned char>(lhs[i]))
        != detail::toLowerAscii(static_cast<unsigned char>(rhs[i]))) {
      return false;
    }
  }
  return true;
}

[[nodiscard]] inline bool endsWithText(TextView text, TextView suffix) noexcept {
  return text.size() >= suffix.size()
      && text.substr(text.size() - suffix.size()) == suffix;
}

[[nodiscard]] inline ofsn_status_t writeBytes(
    const std::uint8_t* data,
    std::size_t size,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  const auto required = static_cast<std::uint64_t>(size);
  *outLength = required;
  if (size > detail::kMaxOutputCarrierBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (outBuffer == nullptr) return OFSN_OK;
  if (outCapacity < required) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (required > 0U) std::memcpy(outBuffer, data, size);
  return OFSN_OK;
}

[[nodiscard]] inline ofsn_status_t writePathString(
    const TextStorage& value,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (value.size() > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeBytes(
      reinterpret_cast<const std::uint8_t*>(value.data()),
      value.size(), outBuffer, outCapacity, outLength);
}

[[nodiscard]] inline ofsn_status_t copyCarrierChecked(
    const std::uint8_t* data,
    std::uint64_t length,
    ByteStorage& outCarrier) {
  if (length > detail::kMaxStructuredInputBytes
      || length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  outCarrier.clear();
  if (length > 0U) {
    outCarrier.assign(data, data + static_cast<std::size_t>(length));
  }
  return OFSN_OK;
}

[[nodiscard]] inline ofsn_status_t decodeStringArrayJson(
    const std::uint8_t* data,
    std::uint64_t length,
    ListStorage<TextStorage>& outItems) {
  if (length == 0U) return OFSN_ERR_INVALID_ARG;
  ByteStorage carrier;
  const ofsn_status_t copyStatus = copyCarrierChecked(data, length, carrier);
  if (copyStatus != OFSN_OK) return copyStatus;
  const CanonicalJsonValue decoded =
      ofsl::ofstd::decodeCanonicalJsonValue(carrier, kPathArrayDescriptor);
  outItems.clear();
  outItems.reserve(decoded.elements.size());
  for (const auto& elem : decoded.elements) {
    if (elem.stringValue.size() > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    outItems.emplace_back(elem.stringValue.data(), elem.stringValue.size());
  }
  return OFSN_OK;
}

[[nodiscard]] inline ofsn_status_t decodeOptionalSuffixJson(
    const std::uint8_t* data,
    std::uint64_t length,
    OptionalValue<TextStorage>& outSuffix) {
  outSuffix.reset();
  if (length == 0U) return OFSN_OK;
  ByteStorage carrier;
  const ofsn_status_t copyStatus = copyCarrierChecked(data, length, carrier);
  if (copyStatus != OFSN_OK) return copyStatus;
  const CanonicalJsonValue decoded =
      ofsl::ofstd::decodeCanonicalJsonValue(carrier, kOptionalSuffixDescriptor);
  if (decoded.kind != CanonicalJsonValue::Kind::null_value) {
    if (decoded.stringValue.size() > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    outSuffix.emplace(decoded.stringValue.data(), decoded.stringValue.size());
  }
  return OFSN_OK;
}

[[nodiscard]] inline ofsn_status_t decodeParsedPathJson(
    const std::uint8_t* data,
    std::uint64_t length,
    ParsedPathValue& outParsed) {
  if (length == 0U) return OFSN_ERR_INVALID_ARG;
  ByteStorage carrier;
  const ofsn_status_t copyStatus = copyCarrierChecked(data, length, carrier);
  if (copyStatus != OFSN_OK) return copyStatus;
  const CanonicalJsonValue decoded =
      ofsl::ofstd::decodeCanonicalJsonValue(carrier, kParsedPathDescriptor);
  const auto& root = ofsl::ofstd::canonicalJsonMember(decoded, "root").stringValue;
  const auto& dir = ofsl::ofstd::canonicalJsonMember(decoded, "dir").stringValue;
  const auto& base = ofsl::ofstd::canonicalJsonMember(decoded, "base").stringValue;
  const auto& ext = ofsl::ofstd::canonicalJsonMember(decoded, "ext").stringValue;
  const auto& name = ofsl::ofstd::canonicalJsonMember(decoded, "name").stringValue;
  if (root.size() > detail::kMaxStringBytes || dir.size() > detail::kMaxStringBytes
      || base.size() > detail::kMaxStringBytes || ext.size() > detail::kMaxStringBytes
      || name.size() > detail::kMaxStringBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  outParsed.root.assign(root.data(), root.size());
  outParsed.dir.assign(dir.data(), dir.size());
  outParsed.base.assign(base.data(), base.size());
  outParsed.ext.assign(ext.data(), ext.size());
  outParsed.name.assign(name.data(), name.size());
  return OFSN_OK;
}

[[nodiscard]] inline ByteStorage encodeParsedPathJson(const ParsedPathValue& parsed) {
  return ofsl::ofstd::encodeCanonicalJsonValue(
      CanonicalJsonValue::object({
          {"base", CanonicalJsonValue::string(parsed.base)},
          {"dir", CanonicalJsonValue::string(parsed.dir)},
          {"ext", CanonicalJsonValue::string(parsed.ext)},
          {"name", CanonicalJsonValue::string(parsed.name)},
          {"root", CanonicalJsonValue::string(parsed.root)},
      }),
      kParsedPathDescriptor);
}

// 公共片段规范化：对齐 Node.js path.js 的 normalizeString(path, allowAboveRoot, separator, isPathSeparator)。
template <typename IsSepFn>
[[nodiscard]] inline TextStorage normalizeSegments(
    TextView input,
    bool allowAboveRoot,
    char separator,
    IsSepFn isSep) {
  ListStorage<TextView> segments;
  std::size_t pos = 0U;
  while (pos < input.size()) {
    while (pos < input.size() && isSep(input[pos])) ++pos;
    if (pos >= input.size()) break;
    std::size_t end = pos;
    while (end < input.size() && !isSep(input[end])) ++end;
    const TextView seg = input.substr(pos, end - pos);
    if (seg == ".") {
      // 忽略单点段
    } else if (seg == "..") {
      if (!segments.empty() && segments.back() != "..") {
        segments.pop_back();
      } else if (allowAboveRoot) {
        segments.push_back("..");
      }
    } else {
      segments.push_back(seg);
    }
    pos = end;
  }

  TextStorage out;
  out.reserve(input.size());
  for (std::size_t i = 0U; i < segments.size(); ++i) {
    if (i > 0U) out.push_back(separator);
    out.append(segments[i]);
  }
  return out;
}

[[nodiscard]] inline TextStorage stripMatchingSuffix(
    TextView fullPath,
    TextView baseSegment,
    const OptionalValue<TextStorage>& suffix) {
  if (!suffix.has_value() || suffix->empty()) {
    return TextStorage(baseSegment);
  }
  const TextView suf(suffix->data(), suffix->size());
  if (fullPath == suf) return {};
  if (suf.size() < baseSegment.size() && endsWithText(baseSegment, suf)) {
    return TextStorage(baseSegment.substr(0U, baseSegment.size() - suf.size()));
  }
  return TextStorage(baseSegment);
}

template <typename IsSepFn>
[[nodiscard]] inline TextStorage computeExtnameRange(
    TextView path,
    std::size_t startBound,
    IsSepFn isSep) {
  if (path.size() <= startBound) return {};
  std::size_t startDot = TextView::npos;
  std::size_t startPart = startBound;
  std::size_t end = TextView::npos;
  bool matchedSlash = true;
  int preDotState = 0;

  for (std::size_t idx = path.size(); idx > startBound; --idx) {
    const std::size_t i = idx - 1U;
    const char ch = path[i];
    if (isSep(ch)) {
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

  if (startDot == TextView::npos
      || end == TextView::npos
      || preDotState == 0
      || (preDotState == 1 && startDot == end - 1U && startDot == startPart + 1U)) {
    return {};
  }
  return TextStorage(path.substr(startDot, end - startDot));
}

[[nodiscard]] inline TextStorage formatParsedPathImpl(const ParsedPathValue& parsed, char sep) {
  const TextView dir = !parsed.dir.empty() ? TextView(parsed.dir) : TextView(parsed.root);
  TextStorage baseStorage;
  TextView base;
  if (!parsed.base.empty()) {
    base = TextView(parsed.base);
  } else {
    baseStorage = parsed.name;
    baseStorage.append(parsed.ext);
    base = TextView(baseStorage);
  }
  if (dir.empty()) return TextStorage(base);
  TextStorage out(dir);
  if (dir != TextView(parsed.root)) {
    out.push_back(sep);
  }
  out.append(base);
  return out;
}

[[nodiscard]] inline ListStorage<TextView> splitPathSegments(TextView tail, char sep) {
  ListStorage<TextView> out;
  std::size_t pos = 0U;
  while (pos < tail.size()) {
    while (pos < tail.size() && tail[pos] == sep) ++pos;
    if (pos >= tail.size()) break;
    std::size_t end = pos;
    while (end < tail.size() && tail[end] != sep) ++end;
    out.push_back(tail.substr(pos, end - pos));
    pos = end;
  }
  return out;
}

[[nodiscard]] inline bool isSafeFileUriSegmentChar(unsigned char byte) noexcept {
  return detail::isUnreservedChar(byte)
      || detail::isSubDelimChar(byte)
      || byte == ':'
      || byte == '@';
}

inline void appendPercentEncodedFileSegment(TextStorage& out, TextView segment) {
  static constexpr char kHex[] = "0123456789ABCDEF";
  for (const char ch : segment) {
    const auto byte = static_cast<unsigned char>(ch);
    if (isSafeFileUriSegmentChar(byte)) {
      out.push_back(ch);
    } else {
      out.push_back('%');
      out.push_back(kHex[(byte >> 4U) & 0x0FU]);
      out.push_back(kHex[byte & 0x0FU]);
    }
  }
}

[[nodiscard]] inline bool isValidFileUriChar(unsigned char byte) noexcept {
  return byte > 0x20U && byte < 0x7FU && byte != '\\' && byte != '?' && byte != '#';
}

[[nodiscard]] inline ofsn_status_t parseFileUriComponents(
    TextView uri,
    TextView& outHost,
    TextView& outRawPath) noexcept {
  if (uri.size() < 6U || containsNul(uri)) return OFSN_URI_ERR_INVALID_FILE_URI;
  for (const char ch : uri) {
    if (!isValidFileUriChar(static_cast<unsigned char>(ch))) {
      return OFSN_URI_ERR_INVALID_FILE_URI;
    }
  }
  if (!asciiEqualsIgnoreCase(uri.substr(0U, 5U), "file:")) {
    return OFSN_URI_ERR_INVALID_FILE_URI;
  }
  const TextView rest = uri.substr(5U);
  if (rest.size() >= 2U && rest[0] == '/' && rest[1] == '/') {
    const TextView afterSlashes = rest.substr(2U);
    const std::size_t pathStart = afterSlashes.find('/');
    if (pathStart == TextView::npos) return OFSN_URI_ERR_INVALID_FILE_URI;
    outHost = afterSlashes.substr(0U, pathStart);
    outRawPath = afterSlashes.substr(pathStart);
    return OFSN_OK;
  }
  if (!rest.empty() && rest[0] == '/') {
    outHost = TextView{};
    outRawPath = rest;
    return OFSN_OK;
  }
  return OFSN_URI_ERR_INVALID_FILE_URI;
}

[[nodiscard]] inline ofsn_status_t percentDecodeFilePath(
    TextView encoded,
    bool rejectEncodedBackslash,
    TextStorage& outDecoded) {
  outDecoded.clear();
  outDecoded.reserve(encoded.size());
  for (std::size_t i = 0U; i < encoded.size(); ++i) {
    const char ch = encoded[i];
    if (ch != '%') {
      outDecoded.push_back(ch);
      continue;
    }
    if (i + 2U >= encoded.size()) return OFSN_URI_ERR_INVALID_FILE_URI;
    const int high = detail::hexDigitValue(static_cast<unsigned char>(encoded[i + 1U]));
    const int low = detail::hexDigitValue(static_cast<unsigned char>(encoded[i + 2U]));
    if (high < 0 || low < 0) return OFSN_URI_ERR_INVALID_FILE_URI;
    const unsigned int byte = static_cast<unsigned int>((high << 4) | low);
    if (byte == 0x00U || byte == '/') return OFSN_URI_ERR_INVALID_FILE_URI;
    if (rejectEncodedBackslash && byte == '\\') return OFSN_URI_ERR_INVALID_FILE_URI;
    outDecoded.push_back(static_cast<char>(byte));
    i += 2U;
  }
  if (!isValidUtf8Text(TextView(outDecoded))) return OFSN_URI_ERR_INVALID_FILE_URI;
  return OFSN_OK;
}

template <typename Fn>
[[nodiscard]] inline ofsn_status_t runUnaryStringPathOp(
    const char* path,
    std::uint64_t pathLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength,
    Fn&& fn) noexcept {
  const ofsn_status_t outStatus = validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outStatus != OFSN_OK) return outStatus;
  const ofsn_status_t inStatus = validateInputPointer(path, pathLength);
  if (inStatus != OFSN_OK) return inStatus;
  if (pathLength > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const TextView view = inputTextView(path, pathLength);
  if (!isValidUtf8Text(view)) return OFSN_ERR_INVALID_ARG;

  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage result;
    innerStatus = fn(view, result);
    if (innerStatus != OFSN_OK) return;
    innerStatus = writePathString(result, outBuffer, outCapacity, outLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : innerStatus;
}

}  // namespace ofsl::uri::path_detail

#endif
