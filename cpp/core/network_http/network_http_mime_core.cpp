// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// network_http MIME 扩展名白名单查表、魔数嗅探与 Content-Type RFC 9110 语法校验核心（全 6 端纯计算）。

#include "network_http_mime_internal.hpp"

#include "../../runtime/ofsn_utf8.h"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::network_http {
namespace mime_detail {

namespace {

struct MimeMapping final {
  const char* ext;
  const char* mime;
};

constexpr MimeMapping kMimeWhitelist[] = {
    {"7z", "application/x-7z-compressed"},
    {"avif", "image/avif"},
    {"bin", "application/octet-stream"},
    {"bmp", "image/bmp"},
    {"bz2", "application/x-bzip2"},
    {"cjs", "text/javascript"},
    {"css", "text/css"},
    {"csv", "text/csv"},
    {"flac", "audio/flac"},
    {"gif", "image/gif"},
    {"gz", "application/gzip"},
    {"htm", "text/html"},
    {"html", "text/html"},
    {"ico", "image/x-icon"},
    {"jpeg", "image/jpeg"},
    {"jpg", "image/jpeg"},
    {"js", "text/javascript"},
    {"json", "application/json"},
    {"md", "text/markdown"},
    {"mjs", "text/javascript"},
    {"mp3", "audio/mpeg"},
    {"mp4", "video/mp4"},
    {"ogg", "audio/ogg"},
    {"otf", "font/otf"},
    {"pdf", "application/pdf"},
    {"png", "image/png"},
    {"svg", "image/svg+xml"},
    {"tar", "application/x-tar"},
    {"tgz", "application/gzip"},
    {"tif", "image/tiff"},
    {"tiff", "image/tiff"},
    {"toml", "application/toml"},
    {"ts", "text/typescript"},
    {"ttf", "font/ttf"},
    {"txt", "text/plain"},
    {"wasm", "application/wasm"},
    {"wav", "audio/wav"},
    {"webm", "video/webm"},
    {"webp", "image/webp"},
    {"woff", "font/woff"},
    {"woff2", "font/woff2"},
    {"xml", "application/xml"},
    {"xz", "application/x-xz"},
    {"yaml", "application/yaml"},
    {"yml", "application/yaml"},
    {"zip", "application/zip"},
    {"zst", "application/zstd"},
};

[[nodiscard]] bool matchesMagic(
    const std::uint8_t* bytes,
    std::size_t len,
    std::size_t offset,
    const std::uint8_t* magic,
    std::size_t magicLen) noexcept {
  if (offset > len || magicLen > len - offset) return false;
  return std::memcmp(bytes + offset, magic, magicLen) == 0;
}

[[nodiscard]] bool looksLikeSafeUtf8Text(const std::uint8_t* bytes, std::size_t len) noexcept {
  if (len == 0U) return false;
  const std::size_t inspectLen = (len > 4096U) ? 4096U : len;
  // 若截断在 UTF-8 多字节字符中间，回退最多 3 字节。
  std::size_t checkLen = inspectLen;
  if (inspectLen < len) {
    std::size_t trim = 0U;
    while (trim < 3U && checkLen > 0U && (bytes[checkLen - 1U] & 0xc0U) == 0x80U) {
      --checkLen;
      ++trim;
    }
    if (checkLen > 0U && (bytes[checkLen - 1U] & 0x80U) != 0U) {
      --checkLen;
    }
  }
  if (checkLen == 0U) return false;
  if (!ofsl::runtime::is_valid_utf8(bytes, checkLen)) return false;
  for (std::size_t i = 0; i < checkLen; ++i) {
    const std::uint8_t b = bytes[i];
    if (b == 0x00U || (b < 0x20U && b != '\t' && b != '\n' && b != '\r') || b == 0x7fU) {
      return false;
    }
  }
  return true;
}

}  // namespace

char toLowerAscii(char ch) noexcept {
  if (ch >= 'A' && ch <= 'Z') {
    return static_cast<char>(ch - 'A' + 'a');
  }
  return ch;
}

bool isRfc9110TokenChar(unsigned char ch) noexcept {
  if ((ch >= '0' && ch <= '9') || (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) {
    return true;
  }
  switch (ch) {
    case '!':
    case '#':
    case '$':
    case '%':
    case '&':
    case '\'':
    case '*':
    case '+':
    case '-':
    case '.':
    case '^':
    case '_':
    case '`':
    case '|':
    case '~':
      return true;
    default:
      return false;
  }
}

bool isOws(char ch) noexcept {
  return ch == ' ' || ch == '\t';
}

bool hasDisallowedHeaderChars(const char* data, std::size_t len) noexcept {
  for (std::size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(data[i]);
    if (c == '\r' || c == '\n' || c == '\0' || (c < 0x20U && c != '\t') || c == 0x7fU) {
      return true;
    }
  }
  return false;
}

ofsn_status_t writeTwoPhaseOutput(
    const std::uint8_t* data,
    std::size_t size,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0U) return OFSN_ERR_NULL_PTR;
  const auto required = static_cast<std::uint64_t>(size);
  *outLen = required;
  if (outBuf == nullptr && outCap == 0U) return OFSN_OK;
  if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
  if (outCap < required) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (size > 0U) {
    std::memcpy(outBuf, data, size);
  }
  return OFSN_OK;
}

ofsn_status_t writeTwoPhaseCString(
    const char* text,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  return writeTwoPhaseOutput(
      reinterpret_cast<const std::uint8_t*>(text),
      std::strlen(text),
      outBuf,
      outCap,
      outLen);
}

bool validateContentTypeSyntax(const char* data, std::size_t len) noexcept {
  if (data == nullptr || len == 0U || len > kMaxMimeInputBytes) return false;
  if (hasDisallowedHeaderChars(data, len)) return false;

  std::size_t pos = 0U;
  while (pos < len && isOws(data[pos])) ++pos;
  const std::size_t typeStart = pos;
  while (pos < len && isRfc9110TokenChar(static_cast<unsigned char>(data[pos]))) ++pos;
  if (pos == typeStart || pos >= len || data[pos] != '/') return false;
  ++pos;

  const std::size_t subStart = pos;
  while (pos < len && isRfc9110TokenChar(static_cast<unsigned char>(data[pos]))) ++pos;
  if (pos == subStart) return false;

  while (pos < len) {
    while (pos < len && isOws(data[pos])) ++pos;
    if (pos == len) break;
    if (data[pos] != ';') return false;
    ++pos;
    while (pos < len && isOws(data[pos])) ++pos;
    const std::size_t nameStart = pos;
    while (pos < len && isRfc9110TokenChar(static_cast<unsigned char>(data[pos]))) ++pos;
    if (pos == nameStart || pos >= len || data[pos] != '=') return false;
    ++pos;
    if (pos >= len) return false;

    if (data[pos] == '"') {
      ++pos;
      bool closed = false;
      while (pos < len) {
        const unsigned char c = static_cast<unsigned char>(data[pos]);
        if (c == '\\') {
          ++pos;
          if (pos >= len) return false;
          const unsigned char esc = static_cast<unsigned char>(data[pos]);
          if (esc < 0x20U && esc != '\t') return false;
          if (esc == 0x7fU) return false;
          ++pos;
          continue;
        }
        if (c == '"') {
          ++pos;
          closed = true;
          break;
        }
        if ((c < 0x20U && c != '\t') || c == 0x7fU) return false;
        ++pos;
      }
      if (!closed) return false;
    } else {
      const std::size_t valStart = pos;
      while (pos < len && isRfc9110TokenChar(static_cast<unsigned char>(data[pos]))) ++pos;
      if (pos == valStart) return false;
    }
  }
  return true;
}

}  // namespace mime_detail

ofsn_status_t mimeLookupByExtension(
    const char* extension_or_name,
    std::uint64_t extension_or_name_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  using namespace mime_detail;
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  if (extension_or_name == nullptr && extension_or_name_len != 0U) return OFSN_ERR_NULL_PTR;
  if (extension_or_name_len > kMaxMimeInputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

  const auto len = static_cast<std::size_t>(extension_or_name_len);
  if (len == 0U) {
    return writeTwoPhaseCString("application/octet-stream", out_buf, out_cap, out_len);
  }
  for (std::size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(extension_or_name[i]);
    if (c < 0x20U || c == 0x7fU) return OFSN_ERR_INVALID_ARG;
  }

  // 仅取最后一个路径分隔符之后的 basename，杜绝路径遍历前缀干扰扩展名解析。
  std::size_t baseStart = 0U;
  for (std::size_t i = 0; i < len; ++i) {
    if (extension_or_name[i] == '/' || extension_or_name[i] == '\\') {
      baseStart = i + 1U;
    }
  }
  if (baseStart >= len) {
    return writeTwoPhaseCString("application/octet-stream", out_buf, out_cap, out_len);
  }

  const char* base = extension_or_name + baseStart;
  const std::size_t baseLen = len - baseStart;
  if ((baseLen == 1U && base[0] == '.') || (baseLen == 2U && base[0] == '.' && base[1] == '.')) {
    return writeTwoPhaseCString("application/octet-stream", out_buf, out_cap, out_len);
  }

  std::size_t dotPos = static_cast<std::size_t>(-1);
  for (std::size_t i = 0; i < baseLen; ++i) {
    if (base[i] == '.') dotPos = i;
  }

  const char* extPtr = nullptr;
  std::size_t extLen = 0U;
  if (dotPos != static_cast<std::size_t>(-1)) {
    // 兼容单独扩展名如 ".json"；同时对点文件如 ".gitignore" 排除（仅当 baseStart == 0 且原输入就是 ".ext" 才识别）。
    if (dotPos == 0U && baseStart != 0U) {
      return writeTwoPhaseCString("application/octet-stream", out_buf, out_cap, out_len);
    }
    extPtr = base + dotPos + 1U;
    extLen = baseLen - dotPos - 1U;
  } else if (baseStart == 0U) {
    // 裸扩展名如 "json"、"PNG"。
    extPtr = base;
    extLen = baseLen;
  } else {
    return writeTwoPhaseCString("application/octet-stream", out_buf, out_cap, out_len);
  }

  if (extLen == 0U || extLen > 16U) {
    return writeTwoPhaseCString("application/octet-stream", out_buf, out_cap, out_len);
  }

  char lowerExt[20]{};
  for (std::size_t i = 0; i < extLen; ++i) {
    const unsigned char c = static_cast<unsigned char>(extPtr[i]);
    if (!((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'))) {
      return writeTwoPhaseCString("application/octet-stream", out_buf, out_cap, out_len);
    }
    lowerExt[i] = toLowerAscii(extPtr[i]);
  }
  lowerExt[extLen] = '\0';

  for (const auto& entry : kMimeWhitelist) {
    if (std::strcmp(entry.ext, lowerExt) == 0) {
      return writeTwoPhaseCString(entry.mime, out_buf, out_cap, out_len);
    }
  }
  return writeTwoPhaseCString("application/octet-stream", out_buf, out_cap, out_len);
}

ofsn_status_t mimeSniffBytes(
    const std::uint8_t* header_bytes,
    std::uint64_t header_bytes_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  using namespace mime_detail;
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  if (header_bytes == nullptr && header_bytes_len != 0U) return OFSN_ERR_NULL_PTR;
  if (header_bytes_len > kHardMaxMultipartBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

  const auto len = static_cast<std::size_t>(header_bytes_len);
  if (len == 0U) {
    return writeTwoPhaseCString("application/octet-stream", out_buf, out_cap, out_len);
  }

  static constexpr std::uint8_t kPng[] = {0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a};
  static constexpr std::uint8_t kJpeg[] = {0xff, 0xd8, 0xff};
  static constexpr std::uint8_t kGif87[] = {'G', 'I', 'F', '8', '7', 'a'};
  static constexpr std::uint8_t kGif89[] = {'G', 'I', 'F', '8', '9', 'a'};
  static constexpr std::uint8_t kRiff[] = {'R', 'I', 'F', 'F'};
  static constexpr std::uint8_t kWebp[] = {'W', 'E', 'B', 'P'};
  static constexpr std::uint8_t kWave[] = {'W', 'A', 'V', 'E'};
  static constexpr std::uint8_t kPdf[] = {'%', 'P', 'D', 'F', '-'};
  static constexpr std::uint8_t kWasm[] = {0x00, 0x61, 0x73, 0x6d};
  static constexpr std::uint8_t kZstd[] = {0x28, 0xb5, 0x2f, 0xfd};
  static constexpr std::uint8_t kGzip[] = {0x1f, 0x8b};
  static constexpr std::uint8_t kBzip2[] = {'B', 'Z', 'h'};
  static constexpr std::uint8_t kXz[] = {0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00};
  static constexpr std::uint8_t kZip1[] = {0x50, 0x4b, 0x03, 0x04};
  static constexpr std::uint8_t kZip2[] = {0x50, 0x4b, 0x05, 0x06};
  static constexpr std::uint8_t kZip3[] = {0x50, 0x4b, 0x07, 0x08};
  static constexpr std::uint8_t kSevenZ[] = {0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c};
  static constexpr std::uint8_t kTarUstar[] = {'u', 's', 't', 'a', 'r'};
  static constexpr std::uint8_t kOgg[] = {'O', 'g', 'g', 'S'};
  static constexpr std::uint8_t kFlac[] = {'f', 'L', 'a', 'C'};
  static constexpr std::uint8_t kId3[] = {'I', 'D', '3'};
  static constexpr std::uint8_t kFtyp[] = {'f', 't', 'y', 'p'};
  static constexpr std::uint8_t kWebm[] = {0x1a, 0x45, 0xdf, 0xa3};
  static constexpr std::uint8_t kBmp[] = {'B', 'M'};

  const char* detected = "application/octet-stream";
  if (matchesMagic(header_bytes, len, 0U, kPng, sizeof(kPng))) {
    detected = "image/png";
  } else if (matchesMagic(header_bytes, len, 0U, kJpeg, sizeof(kJpeg))) {
    detected = "image/jpeg";
  } else if (matchesMagic(header_bytes, len, 0U, kGif87, sizeof(kGif87))
      || matchesMagic(header_bytes, len, 0U, kGif89, sizeof(kGif89))) {
    detected = "image/gif";
  } else if (matchesMagic(header_bytes, len, 0U, kRiff, sizeof(kRiff))
      && matchesMagic(header_bytes, len, 8U, kWebp, sizeof(kWebp))) {
    detected = "image/webp";
  } else if (matchesMagic(header_bytes, len, 0U, kRiff, sizeof(kRiff))
      && matchesMagic(header_bytes, len, 8U, kWave, sizeof(kWave))) {
    detected = "audio/wav";
  } else if (matchesMagic(header_bytes, len, 0U, kPdf, sizeof(kPdf))) {
    detected = "application/pdf";
  } else if (matchesMagic(header_bytes, len, 0U, kWasm, sizeof(kWasm))) {
    detected = "application/wasm";
  } else if (matchesMagic(header_bytes, len, 0U, kZstd, sizeof(kZstd))) {
    detected = "application/zstd";
  } else if (matchesMagic(header_bytes, len, 0U, kGzip, sizeof(kGzip))) {
    detected = "application/gzip";
  } else if (matchesMagic(header_bytes, len, 0U, kBzip2, sizeof(kBzip2))) {
    detected = "application/x-bzip2";
  } else if (matchesMagic(header_bytes, len, 0U, kXz, sizeof(kXz))) {
    detected = "application/x-xz";
  } else if (matchesMagic(header_bytes, len, 0U, kZip1, sizeof(kZip1))
      || matchesMagic(header_bytes, len, 0U, kZip2, sizeof(kZip2))
      || matchesMagic(header_bytes, len, 0U, kZip3, sizeof(kZip3))) {
    detected = "application/zip";
  } else if (matchesMagic(header_bytes, len, 0U, kSevenZ, sizeof(kSevenZ))) {
    detected = "application/x-7z-compressed";
  } else if (matchesMagic(header_bytes, len, 257U, kTarUstar, sizeof(kTarUstar))) {
    detected = "application/x-tar";
  } else if (matchesMagic(header_bytes, len, 0U, kOgg, sizeof(kOgg))) {
    detected = "audio/ogg";
  } else if (matchesMagic(header_bytes, len, 0U, kFlac, sizeof(kFlac))) {
    detected = "audio/flac";
  } else if (matchesMagic(header_bytes, len, 0U, kId3, sizeof(kId3))
      || (len >= 2U && header_bytes[0] == 0xffU
          && (header_bytes[1] == 0xfbU || header_bytes[1] == 0xf3U || header_bytes[1] == 0xf2U))) {
    detected = "audio/mpeg";
  } else if (matchesMagic(header_bytes, len, 4U, kFtyp, sizeof(kFtyp))) {
    detected = "video/mp4";
  } else if (matchesMagic(header_bytes, len, 0U, kWebm, sizeof(kWebm))) {
    detected = "video/webm";
  } else if (matchesMagic(header_bytes, len, 0U, kBmp, sizeof(kBmp))) {
    detected = "image/bmp";
  } else if (looksLikeSafeUtf8Text(header_bytes, len)) {
    // 绝不将任何文本嗅探为 text/html，杜绝 MIME sniffing XSS。
    detected = "text/plain";
  }

  return writeTwoPhaseCString(detected, out_buf, out_cap, out_len);
}

ofsn_status_t mimeValidateContentType(
    const char* content_type,
    std::uint64_t content_type_len,
    std::int32_t* out_value) noexcept {
  using namespace mime_detail;
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  if (content_type == nullptr && content_type_len != 0U) return OFSN_ERR_NULL_PTR;
  const bool valid = (content_type_len <= kMaxMimeInputBytes)
      && validateContentTypeSyntax(content_type, static_cast<std::size_t>(content_type_len));
  *out_value = valid ? 1 : 0;
  return OFSN_OK;
}

}  // namespace ofsl::network_http
