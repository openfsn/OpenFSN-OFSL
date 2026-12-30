// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// network_http RFC 7578 multipart 有界解析与构造核心（全 6 端纯计算）。

#include "network_http_mime_internal.hpp"

#include "../ofstd/ofstd_canonical_json.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

namespace ofsl::network_http {

ofsn_status_t generatedCanonicalDecodeMultipartBuildParts(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    ofsl::ofstd::ValueStorage<MultipartPartInfo>* output) noexcept;
ofsn_status_t generatedCanonicalEncodeMultipartParseResult(
    const ofsl::ofstd::ValueStorage<MultipartPartInfo>& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;
using namespace mime_detail;

constexpr std::uint32_t kDefaultMaxParts = 128U;
constexpr std::uint32_t kHardMaxParts = 1024U;
constexpr std::uint64_t kMaxPartHeaderBytes = 16384ULL;
constexpr std::size_t kMaxPartHeaders = 64U;

struct PartHeaderPair final {
  TextStorage name;
  TextStorage value;
};

[[nodiscard]] bool isValidBoundary(const char* boundary, std::size_t len) noexcept {
  if (boundary == nullptr || len == 0U || len > 70U) return false;
  if (boundary[len - 1U] == ' ') return false;
  for (std::size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(boundary[i]);
    const bool ok = (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
        || c == '\'' || c == '(' || c == ')' || c == '+' || c == '_' || c == ','
        || c == '-' || c == '.' || c == '/' || c == ':' || c == '=' || c == '?' || c == ' ';
    if (!ok) return false;
  }
  return true;
}

[[nodiscard]] bool sanitizeFilename(const TextStorage& raw, TextStorage* out) noexcept {
  if (out == nullptr) return false;
  out->clear();
  for (const char ch : raw) {
    const unsigned char c = static_cast<unsigned char>(ch);
    if (c < 0x20U || c == 0x7fU || ch == '"') return false;
  }
  std::size_t lastSep = TextStorage::npos;
  for (std::size_t i = 0; i < raw.size(); ++i) {
    if (raw[i] == '/' || raw[i] == '\\') lastSep = i;
  }
  const std::size_t start = (lastSep == TextStorage::npos) ? 0U : (lastSep + 1U);
  if (start >= raw.size()) return false;
  out->assign(raw.data() + start, raw.size() - start);
  if (*out == "." || *out == "..") {
    out->clear();
    return false;
  }
  return true;
}

[[nodiscard]] bool isValidFieldName(const TextStorage& name) noexcept {
  if (name.empty() || name.size() > 256U) return false;
  for (const char ch : name) {
    const unsigned char c = static_cast<unsigned char>(ch);
    if (c < 0x20U || c == 0x7fU || ch == '"' || ch == '\\') return false;
  }
  return true;
}

[[nodiscard]] TextStorage encodeBase64(const std::uint8_t* data, std::size_t len) {
  static constexpr char kAlphabet[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  TextStorage out;
  if (len == 0U) return out;
  out.reserve(((len + 2U) / 3U) * 4U);
  std::size_t i = 0U;
  while (i + 3U <= len) {
    const std::uint32_t v = (static_cast<std::uint32_t>(data[i]) << 16U)
        | (static_cast<std::uint32_t>(data[i + 1U]) << 8U)
        | static_cast<std::uint32_t>(data[i + 2U]);
    out.push_back(kAlphabet[(v >> 18U) & 0x3fU]);
    out.push_back(kAlphabet[(v >> 12U) & 0x3fU]);
    out.push_back(kAlphabet[(v >> 6U) & 0x3fU]);
    out.push_back(kAlphabet[v & 0x3fU]);
    i += 3U;
  }
  const std::size_t rem = len - i;
  if (rem == 1U) {
    const std::uint32_t v = static_cast<std::uint32_t>(data[i]) << 16U;
    out.push_back(kAlphabet[(v >> 18U) & 0x3fU]);
    out.push_back(kAlphabet[(v >> 12U) & 0x3fU]);
    out.push_back('=');
    out.push_back('=');
  } else if (rem == 2U) {
    const std::uint32_t v = (static_cast<std::uint32_t>(data[i]) << 16U)
        | (static_cast<std::uint32_t>(data[i + 1U]) << 8U);
    out.push_back(kAlphabet[(v >> 18U) & 0x3fU]);
    out.push_back(kAlphabet[(v >> 12U) & 0x3fU]);
    out.push_back(kAlphabet[(v >> 6U) & 0x3fU]);
    out.push_back('=');
  }
  return out;
}

[[nodiscard]] int base64Value(unsigned char c) noexcept {
  if (c >= 'A' && c <= 'Z') return static_cast<int>(c - 'A');
  if (c >= 'a' && c <= 'z') return static_cast<int>(c - 'a' + 26);
  if (c >= '0' && c <= '9') return static_cast<int>(c - '0' + 52);
  if (c == '+') return 62;
  if (c == '/') return 63;
  return -1;
}

[[nodiscard]] bool decodeBase64Strict(
    const TextStorage& input,
    std::uint64_t maxOutBytes,
    ByteStorage* out) {
  out->clear();
  if (input.empty()) return true;
  if ((input.size() % 4U) != 0U) return false;
  const std::size_t estimated = (input.size() / 4U) * 3U;
  if (estimated > maxOutBytes + 2U) return false;
  out->reserve(estimated);
  for (std::size_t i = 0; i < input.size(); i += 4U) {
    const unsigned char c0 = static_cast<unsigned char>(input[i]);
    const unsigned char c1 = static_cast<unsigned char>(input[i + 1U]);
    const unsigned char c2 = static_cast<unsigned char>(input[i + 2U]);
    const unsigned char c3 = static_cast<unsigned char>(input[i + 3U]);
    const int v0 = base64Value(c0);
    const int v1 = base64Value(c1);
    if (v0 < 0 || v1 < 0) return false;
    const bool pad2 = (c2 == '=');
    const bool pad3 = (c3 == '=');
    if ((pad2 || pad3) && (i + 4U != input.size())) return false;
    if (pad2 && !pad3) return false;
    const int v2 = pad2 ? 0 : base64Value(c2);
    const int v3 = pad3 ? 0 : base64Value(c3);
    if (v2 < 0 || v3 < 0) return false;
    if (pad2 && (v1 & 0x0f) != 0) return false;
    if (pad3 && !pad2 && (v2 & 0x03) != 0) return false;

    const std::uint32_t triple = (static_cast<std::uint32_t>(v0) << 18U)
        | (static_cast<std::uint32_t>(v1) << 12U)
        | (static_cast<std::uint32_t>(v2) << 6U)
        | static_cast<std::uint32_t>(v3);
    out->push_back(static_cast<std::uint8_t>((triple >> 16U) & 0xffU));
    if (!pad2) out->push_back(static_cast<std::uint8_t>((triple >> 8U) & 0xffU));
    if (!pad3) out->push_back(static_cast<std::uint8_t>(triple & 0xffU));
    if (out->size() > maxOutBytes) return false;
  }
  return true;
}

[[nodiscard]] TextStorage trimOws(const char* data, std::size_t len) {
  std::size_t start = 0U;
  while (start < len && isOws(data[start])) ++start;
  std::size_t end = len;
  while (end > start && isOws(data[end - 1U])) --end;
  return TextStorage(data + start, end - start);
}

[[nodiscard]] bool parseContentDisposition(
    const TextStorage& value,
    TextStorage* outName,
    ofsl::ofstd::Optional<TextStorage>* outFilename) {
  outName->clear();
  outFilename->reset();

  std::size_t pos = 0U;
  const std::size_t len = value.size();
  while (pos < len && isOws(value[pos])) ++pos;
  const std::size_t dispStart = pos;
  while (pos < len && value[pos] != ';' && !isOws(value[pos])) ++pos;
  TextStorage dispType;
  for (std::size_t i = dispStart; i < pos; ++i) dispType.push_back(toLowerAscii(value[i]));
  if (dispType != "form-data") return false;

  bool hasName = false;
  while (pos < len) {
    while (pos < len && isOws(value[pos])) ++pos;
    if (pos == len) break;
    if (value[pos] != ';') return false;
    ++pos;
    while (pos < len && isOws(value[pos])) ++pos;
    const std::size_t kStart = pos;
    while (pos < len && isRfc9110TokenChar(static_cast<unsigned char>(value[pos]))) ++pos;
    if (pos == kStart || pos >= len || value[pos] != '=') return false;
    TextStorage paramKey;
    for (std::size_t i = kStart; i < pos; ++i) paramKey.push_back(toLowerAscii(value[i]));
    ++pos;
    if (pos >= len) return false;

    TextStorage paramVal;
    if (value[pos] == '"') {
      ++pos;
      bool closed = false;
      while (pos < len) {
        if (value[pos] == '\\') {
          ++pos;
          if (pos >= len) return false;
          paramVal.push_back(value[pos++]);
          continue;
        }
        if (value[pos] == '"') {
          ++pos;
          closed = true;
          break;
        }
        paramVal.push_back(value[pos++]);
      }
      if (!closed) return false;
    } else {
      const std::size_t vStart = pos;
      while (pos < len && isRfc9110TokenChar(static_cast<unsigned char>(value[pos]))) ++pos;
      if (pos == vStart) return false;
      paramVal.assign(value.data() + vStart, pos - vStart);
    }

    if (paramKey == "name") {
      if (!isValidFieldName(paramVal)) return false;
      *outName = paramVal;
      hasName = true;
    } else if (paramKey == "filename") {
      TextStorage cleanName;
      if (!sanitizeFilename(paramVal, &cleanName)) return false;
      *outFilename = cleanName;
    }
  }
  return hasName;
}

[[nodiscard]] TextStorage encodeHeadersObjectJson(const ValueStorage<PartHeaderPair>& headers) {
  // 对头名排序并生成合法 JSON 对象字符串（无未授权 STL 依赖）。
  ValueStorage<PartHeaderPair> sorted = headers;
  std::sort(sorted.begin(), sorted.end(), [](const PartHeaderPair& a, const PartHeaderPair& b) {
    return a.name < b.name;
  });

  ValueStorage<std::pair<TextStorage, ofsl::ofstd::CanonicalJsonValue>> members;
  members.reserve(sorted.size());
  for (const auto& pair : sorted) {
    if (!members.empty() && members.back().first == pair.name) {
      members.back().second.stringValue.append(", ");
      members.back().second.stringValue.append(pair.value);
    } else {
      members.push_back({pair.name, ofsl::ofstd::CanonicalJsonValue::string(pair.value)});
    }
  }
  static constexpr ofsl::ofstd::CanonicalJsonTypeDescriptor kHeadersMapDesc{
      ofsl::ofstd::CanonicalJsonTypeKind::map,
      "MultipartHeaders",
      nullptr,
      &ofsl::ofstd::kCanonicalJsonStringDescriptor,
      &ofsl::ofstd::kCanonicalJsonStringDescriptor};
  const ByteStorage encoded = ofsl::ofstd::encodeCanonicalJsonValue(
      ofsl::ofstd::CanonicalJsonValue::object(std::move(members)),
      kHeadersMapDesc);
  return TextStorage(reinterpret_cast<const char*>(encoded.data()), encoded.size());
}

[[nodiscard]] std::size_t findSubbytes(
    const std::uint8_t* haystack,
    std::size_t haystackLen,
    std::size_t startPos,
    const char* needle,
    std::size_t needleLen) noexcept {
  if (needleLen == 0U || startPos > haystackLen || needleLen > haystackLen - startPos) {
    return static_cast<std::size_t>(-1);
  }
  const std::size_t limit = haystackLen - needleLen;
  for (std::size_t i = startPos; i <= limit; ++i) {
    if (std::memcmp(haystack + i, needle, needleLen) == 0) {
      return i;
    }
  }
  return static_cast<std::size_t>(-1);
}

void appendBytes(ByteStorage* dst, const char* data, std::size_t len) {
  if (len == 0U) return;
  const auto* ptr = reinterpret_cast<const std::uint8_t*>(data);
  dst->insert(dst->end(), ptr, ptr + len);
}

void appendLiteral(ByteStorage* dst, const char* literal) {
  appendBytes(dst, literal, std::strlen(literal));
}

}  // namespace

ofsn_status_t multipartParse(
    const std::uint8_t* body,
    std::uint64_t body_len,
    const char* boundary,
    std::uint64_t boundary_len,
    std::uint32_t max_parts,
    std::uint64_t max_part_bytes,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  if ((body == nullptr && body_len != 0U) || (boundary == nullptr && boundary_len != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (!isValidBoundary(boundary, static_cast<std::size_t>(boundary_len))) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (body_len > kHardMaxMultipartBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  const std::uint32_t effectiveMaxParts = (max_parts == 0U)
      ? kDefaultMaxParts
      : ((max_parts > kHardMaxParts) ? kHardMaxParts : max_parts);
  const std::uint64_t effectiveMaxPartBytes = (max_part_bytes == 0U)
      ? kHardMaxMultipartBytes
      : ((max_part_bytes > kHardMaxMultipartBytes) ? kHardMaxMultipartBytes : max_part_bytes);

  ofsn_status_t resultStatus = OFSN_ERR_INTERNAL;
  const ofsn_status_t excStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage marker("--");
    marker.append(boundary, static_cast<std::size_t>(boundary_len));
    TextStorage nextDelim("\r\n");
    nextDelim.append(marker);
    TextStorage lfDelim("\n");
    lfDelim.append(marker);

    const auto totalLen = static_cast<std::size_t>(body_len);
    std::size_t pos = findSubbytes(body, totalLen, 0U, marker.data(), marker.size());
    if (pos == static_cast<std::size_t>(-1)) {
      resultStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    pos += marker.size();

    ValueStorage<MultipartPartInfo> parsedParts;
    bool sawClosingBoundary = false;

    while (pos < totalLen) {
      if (pos + 2U <= totalLen && body[pos] == '-' && body[pos + 1U] == '-') {
        sawClosingBoundary = true;
        break;
      }
      if (pos + 2U <= totalLen && body[pos] == '\r' && body[pos + 1U] == '\n') {
        pos += 2U;
      } else if (body[pos] == '\n') {
        pos += 1U;
      } else {
        resultStatus = OFSN_ERR_INVALID_ARG;
        return;
      }

      if (parsedParts.size() >= effectiveMaxParts) {
        resultStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
        return;
      }

      // 定位 part 头部结束边界（CRLF CRLF 或 LF LF）。
      std::size_t headerEnd = findSubbytes(body, totalLen, pos, "\r\n\r\n", 4U);
      std::size_t headerSepLen = 4U;
      const std::size_t lfHeaderEnd = findSubbytes(body, totalLen, pos, "\n\n", 2U);
      if (lfHeaderEnd != static_cast<std::size_t>(-1)
          && (headerEnd == static_cast<std::size_t>(-1) || lfHeaderEnd < headerEnd)) {
        headerEnd = lfHeaderEnd;
        headerSepLen = 2U;
      }
      if (headerEnd == static_cast<std::size_t>(-1)) {
        resultStatus = OFSN_ERR_INVALID_ARG;
        return;
      }
      if (headerEnd - pos > kMaxPartHeaderBytes) {
        resultStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
        return;
      }

      // 逐行解析 part 头部。
      ValueStorage<PartHeaderPair> headerPairs;
      TextStorage fieldName;
      ofsl::ofstd::Optional<TextStorage> fieldFilename;
      ofsl::ofstd::Optional<TextStorage> fieldContentType;
      bool sawDisposition = false;

      std::size_t linePos = pos;
      while (linePos < headerEnd) {
        std::size_t lineEnd = linePos;
        while (lineEnd < headerEnd && body[lineEnd] != '\n') ++lineEnd;
        std::size_t contentEnd = lineEnd;
        if (contentEnd > linePos && body[contentEnd - 1U] == '\r') --contentEnd;

        const char* linePtr = reinterpret_cast<const char*>(body + linePos);
        const std::size_t lineLen = contentEnd - linePos;
        if (lineLen == 0U || headerPairs.size() >= kMaxPartHeaders) {
          resultStatus = (lineLen == 0U) ? OFSN_ERR_INVALID_ARG : OFSN_ERR_RESOURCE_EXHAUSTED;
          return;
        }
        std::size_t colon = static_cast<std::size_t>(-1);
        for (std::size_t i = 0; i < lineLen; ++i) {
          if (linePtr[i] == ':') {
            colon = i;
            break;
          }
        }
        if (colon == static_cast<std::size_t>(-1) || colon == 0U) {
          resultStatus = OFSN_ERR_INVALID_ARG;
          return;
        }
        TextStorage lowerName;
        lowerName.reserve(colon);
        for (std::size_t i = 0; i < colon; ++i) {
          const unsigned char ch = static_cast<unsigned char>(linePtr[i]);
          if (!isRfc9110TokenChar(ch)) {
            resultStatus = OFSN_ERR_INVALID_ARG;
            return;
          }
          lowerName.push_back(toLowerAscii(linePtr[i]));
        }
        const TextStorage headerVal = trimOws(linePtr + colon + 1U, lineLen - colon - 1U);
        if (hasDisallowedHeaderChars(headerVal.data(), headerVal.size())
            || !ofsl::runtime::is_valid_utf8(
                reinterpret_cast<const std::uint8_t*>(headerVal.data()), headerVal.size())) {
          resultStatus = OFSN_ERR_INVALID_ARG;
          return;
        }

        if (lowerName == "content-disposition") {
          if (!parseContentDisposition(headerVal, &fieldName, &fieldFilename)) {
            resultStatus = OFSN_ERR_INVALID_ARG;
            return;
          }
          sawDisposition = true;
        } else if (lowerName == "content-type") {
          if (!validateContentTypeSyntax(headerVal.data(), headerVal.size())) {
            resultStatus = OFSN_ERR_INVALID_ARG;
            return;
          }
          fieldContentType = headerVal;
        }
        headerPairs.push_back({std::move(lowerName), headerVal});
        linePos = (lineEnd < headerEnd) ? (lineEnd + 1U) : headerEnd;
      }

      if (!sawDisposition || fieldName.empty()) {
        resultStatus = OFSN_ERR_INVALID_ARG;
        return;
      }

      const std::size_t dataStart = headerEnd + headerSepLen;
      std::size_t boundaryPos = findSubbytes(body, totalLen, dataStart, nextDelim.data(), nextDelim.size());
      std::size_t delimLead = 2U;
      const std::size_t lfPos = findSubbytes(body, totalLen, dataStart, lfDelim.data(), lfDelim.size());
      if (lfPos != static_cast<std::size_t>(-1)
          && (boundaryPos == static_cast<std::size_t>(-1) || lfPos < boundaryPos)) {
        boundaryPos = lfPos;
        delimLead = 1U;
      }
      if (boundaryPos == static_cast<std::size_t>(-1)) {
        resultStatus = OFSN_ERR_INVALID_ARG;
        return;
      }

      const std::size_t partDataLen = boundaryPos - dataStart;
      if (partDataLen > effectiveMaxPartBytes) {
        resultStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
        return;
      }

      MultipartPartInfo info{};
      info.name = std::move(fieldName);
      info.filename = std::move(fieldFilename);
      info.contentType = std::move(fieldContentType);
      info.headersJson = encodeHeadersObjectJson(headerPairs);
      info.bodyBase64 = encodeBase64(body + dataStart, partDataLen);
      parsedParts.push_back(std::move(info));

      pos = boundaryPos + delimLead + marker.size();
    }

    if (!sawClosingBoundary) {
      resultStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    resultStatus = generatedCanonicalEncodeMultipartParseResult(parsedParts, out_buf, out_cap, out_len);
  });
  return excStatus == OFSN_OK ? resultStatus : excStatus;
}

ofsn_status_t multipartBuild(
    const std::uint8_t* parts,
    std::uint64_t parts_len,
    const char* boundary,
    std::uint64_t boundary_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  if ((parts == nullptr && parts_len != 0U) || (boundary == nullptr && boundary_len != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (!isValidBoundary(boundary, static_cast<std::size_t>(boundary_len))) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (parts_len == 0U) return OFSN_ERR_INVALID_ARG;
  if (parts_len > kHardMaxMultipartBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

  ValueStorage<MultipartPartInfo> decodedParts;
  const ofsn_status_t decodedStatus = generatedCanonicalDecodeMultipartBuildParts(
      parts, parts_len, &decodedParts);
  if (decodedStatus != OFSN_OK) return decodedStatus;
  if (decodedParts.size() > kHardMaxParts) return OFSN_ERR_RESOURCE_EXHAUSTED;

  ofsn_status_t resultStatus = OFSN_ERR_INTERNAL;
  const ofsn_status_t excStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ByteStorage encoded;
    ByteStorage decodedBody;
    for (const auto& part : decodedParts) {
      if (!isValidFieldName(part.name)) {
        resultStatus = OFSN_ERR_INVALID_ARG;
        return;
      }
      TextStorage cleanFilename;
      if (part.filename.has_value()) {
        if (!sanitizeFilename(*part.filename, &cleanFilename)) {
          resultStatus = OFSN_ERR_INVALID_ARG;
          return;
        }
      }
      if (part.contentType.has_value()) {
        if (!validateContentTypeSyntax(part.contentType->data(), part.contentType->size())) {
          resultStatus = OFSN_ERR_INVALID_ARG;
          return;
        }
      }
      if (!decodeBase64Strict(part.bodyBase64, kHardMaxMultipartBytes, &decodedBody)) {
        resultStatus = OFSN_ERR_INVALID_ARG;
        return;
      }

      // 校验并解析可选额外头 JSON（仅允许扁平 string->string 对象，严防 CRLF 注入）。
      ValueStorage<PartHeaderPair> extraHeaders;
      if (!part.headersJson.empty() && part.headersJson != "{}") {
        ByteStorage headerCarrier;
        appendBytes(&headerCarrier, part.headersJson.data(), part.headersJson.size());
        static constexpr ofsl::ofstd::CanonicalJsonTypeDescriptor kHeadersMapDesc{
            ofsl::ofstd::CanonicalJsonTypeKind::map,
            "MultipartHeaders",
            nullptr,
            &ofsl::ofstd::kCanonicalJsonStringDescriptor,
            &ofsl::ofstd::kCanonicalJsonStringDescriptor};
        const auto obj = ofsl::ofstd::decodeCanonicalJsonValue(
            headerCarrier, kHeadersMapDesc, ofsl::ofstd::JsonBudget{kMaxPartHeaderBytes, 4096U, 4U, 256U});
        if (obj.members.size() > kMaxPartHeaders) {
          resultStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
          return;
        }
        for (const auto& member : obj.members) {
          TextStorage lowerKey;
          lowerKey.reserve(member.first.size());
          for (const char ch : member.first) {
            if (!isRfc9110TokenChar(static_cast<unsigned char>(ch))) {
              resultStatus = OFSN_ERR_INVALID_ARG;
              return;
            }
            lowerKey.push_back(toLowerAscii(ch));
          }
          if (lowerKey.empty()
              || hasDisallowedHeaderChars(member.second.stringValue.data(), member.second.stringValue.size())) {
            resultStatus = OFSN_ERR_INVALID_ARG;
            return;
          }
          if (lowerKey == "content-disposition" || lowerKey == "content-type") {
            continue;
          }
          extraHeaders.push_back({std::move(lowerKey), member.second.stringValue});
        }
      }

      appendLiteral(&encoded, "--");
      appendBytes(&encoded, boundary, static_cast<std::size_t>(boundary_len));
      appendLiteral(&encoded, "\r\nContent-Disposition: form-data; name=\"");
      appendBytes(&encoded, part.name.data(), part.name.size());
      appendLiteral(&encoded, "\"");
      if (part.filename.has_value()) {
        appendLiteral(&encoded, "; filename=\"");
        appendBytes(&encoded, cleanFilename.data(), cleanFilename.size());
        appendLiteral(&encoded, "\"");
      }
      appendLiteral(&encoded, "\r\n");
      if (part.contentType.has_value()) {
        appendLiteral(&encoded, "Content-Type: ");
        appendBytes(&encoded, part.contentType->data(), part.contentType->size());
        appendLiteral(&encoded, "\r\n");
      }
      for (const auto& hdr : extraHeaders) {
        appendBytes(&encoded, hdr.name.data(), hdr.name.size());
        appendLiteral(&encoded, ": ");
        appendBytes(&encoded, hdr.value.data(), hdr.value.size());
        appendLiteral(&encoded, "\r\n");
      }
      appendLiteral(&encoded, "\r\n");
      if (encoded.size() + decodedBody.size() + 128U > kHardMaxMultipartBytes) {
        resultStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
        return;
      }
      encoded.insert(encoded.end(), decodedBody.begin(), decodedBody.end());
      appendLiteral(&encoded, "\r\n");
    }

    appendLiteral(&encoded, "--");
    appendBytes(&encoded, boundary, static_cast<std::size_t>(boundary_len));
    appendLiteral(&encoded, "--\r\n");
    if (encoded.size() > kHardMaxMultipartBytes) {
      resultStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    resultStatus = writeTwoPhaseOutput(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return excStatus == OFSN_OK ? resultStatus : excStatus;
}

}  // namespace ofsl::network_http
