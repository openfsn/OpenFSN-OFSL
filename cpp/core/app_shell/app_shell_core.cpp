// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// v2.20.0 app_shell Clipboard 与 Notification 共享 Core（零 STL findings、零异常）。

#include "app_shell_core.h"

#include "../../c_api/ofsn_app_shell.h"
#include "../../pal/app_shell/app_shell_provider.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <new>

namespace ofsl::app_shell {
namespace {

using ofsl::runtime::DeferredCoreCarrierKind;
using ofsl::runtime::DeferredCoreInvocation;
using ofsl::runtime::DeferredCorePhase;
using ofsl::runtime::invokeWithExceptionStatus;
using ofsl::runtime::is_valid_utf8;

constexpr std::size_t kMaxJsonOut = 65'536u, kMaxClip = 4u * 1024u * 1024u;
constexpr std::size_t kMaxTitle = 256u, kMaxBody = 4096u, kMaxOpts = 2048u;
constexpr std::size_t kMaxSub = 256u, kMaxTag = 128u;

class ByteBuffer final {
public:
  ByteBuffer() noexcept = default;
  ~ByteBuffer() noexcept { delete[] data_; }
  ByteBuffer(const ByteBuffer&) = delete;
  ByteBuffer& operator=(const ByteBuffer&) = delete;

  bool append(const char* src, std::size_t len) noexcept {
    if (len == 0) return true;
    if (len > kMaxJsonOut || size_ > kMaxJsonOut - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = capacity_ == 0 ? 512u : capacity_;
      while (nextCap < needed) nextCap = (nextCap <= kMaxJsonOut / 2u) ? (nextCap * 2u) : kMaxJsonOut;
      char* next = new (std::nothrow) char[nextCap];
      if (next == nullptr) return false;
      if (size_ > 0) std::memcpy(next, data_, size_);
      delete[] data_;
      data_ = next;
      capacity_ = nextCap;
    }
    std::memcpy(data_ + size_, src, len);
    size_ += len;
    return true;
  }

  bool appendLit(const char* lit) noexcept { return append(lit, std::strlen(lit)); }
  bool appendChar(char c) noexcept { return append(&c, 1); }

  bool appendInt32(std::int32_t value) noexcept {
    char buf[32]{};
    const int n = std::snprintf(buf, sizeof(buf), "%d", value);
    return n > 0 && static_cast<std::size_t>(n) < sizeof(buf) && append(buf, static_cast<std::size_t>(n));
  }

  bool appendJsonString(const char* src, std::size_t len) noexcept {
    if (!appendChar('"')) return false;
    static constexpr char kHex[] = "0123456789abcdef";
    for (std::size_t i = 0; i < len; ++i) {
      const unsigned char c = static_cast<unsigned char>(src[i]);
      const char* esc = c == '"' ? "\\\"" : c == '\\' ? "\\\\" : c == '\b' ? "\\b"
          : c == '\f' ? "\\f" : c == '\n' ? "\\n" : c == '\r' ? "\\r" : c == '\t' ? "\\t" : nullptr;
      if (esc != nullptr) { if (!appendLit(esc)) return false; }
      else if (c < 0x20u) {
        char u[6] = {'\\', 'u', '0', '0', kHex[(c >> 4u) & 0x0Fu], kHex[c & 0x0Fu]};
        if (!append(u, 6)) return false;
      } else if (!appendChar(static_cast<char>(c))) return false;
    }
    return appendChar('"');
  }

  const char* data() const noexcept { return data_; }
  std::size_t size() const noexcept { return size_; }

private:
  char* data_ = nullptr;
  std::size_t size_ = 0;
  std::size_t capacity_ = 0;
};

void skipWs(const char* p, std::size_t n, std::size_t* i) noexcept {
  while (*i < n && (p[*i] == ' ' || p[*i] == '\t' || p[*i] == '\r' || p[*i] == '\n')) ++(*i);
}

bool consumeLit(const char* p, std::size_t n, std::size_t* i, const char* s, std::size_t len) noexcept {
  if (*i + len > n || std::memcmp(p + *i, s, len) != 0) return false;
  *i += len;
  return true;
}

bool hasControlChar(const char* data, std::size_t len) noexcept {
  for (std::size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(data[i]);
    if (c < 0x20u || c == 0x7fu) return true;
  }
  return false;
}

struct ParsedNotificationOptions final {
  char subtitle[kMaxSub + 1]{};
  std::size_t subtitleLen = 0;
  char tag[kMaxTag + 1]{};
  std::size_t tagLen = 0;
  bool silent = false;
};

bool parseHex4(const char* p, std::uint32_t* out) noexcept {
  std::uint32_t v = 0;
  for (int i = 0; i < 4; ++i) {
    const char c = p[i];
    const unsigned int d = (c >= '0' && c <= '9') ? static_cast<unsigned int>(c - '0')
        : (c >= 'a' && c <= 'f') ? static_cast<unsigned int>(c - 'a' + 10)
        : (c >= 'A' && c <= 'F') ? static_cast<unsigned int>(c - 'A' + 10) : 16u;
    if (d >= 16u) return false;
    v = (v << 4u) | d;
  }
  *out = v;
  return true;
}

ofsn_status_t parseJsonStringToken(
    const char* p, std::size_t n, std::size_t* idx, char* out, std::size_t maxOut, std::size_t* outLen) noexcept {
  if (*idx >= n || p[*idx] != '"') return OFSN_ERR_INVALID_ARG;
  ++(*idx);
  std::size_t w = 0;
  bool over = false;
  const auto emit = [&](char ch) noexcept { if (w < maxOut) out[w++] = ch; else over = true; };
  while (*idx < n) {
    const unsigned char b = static_cast<unsigned char>(p[(*idx)++]);
    if (b == '"') { if (over) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE; *outLen = w; return OFSN_OK; }
    if (b < 0x20u || b == 0x7fu) return OFSN_ERR_INVALID_ARG;
    if (b != '\\') { emit(static_cast<char>(b)); continue; }
    if (*idx >= n) return OFSN_ERR_INVALID_ARG;
    const char esc = p[(*idx)++];
    if (esc == '"' || esc == '\\' || esc == '/') { emit(esc); continue; }
    if (esc != 'u') return OFSN_ERR_INVALID_ARG;
    std::uint32_t cp = 0;
    if (*idx + 4 > n || !parseHex4(p + *idx, &cp)) return OFSN_ERR_INVALID_ARG;
    *idx += 4;
    if (cp >= 0xD800u && cp <= 0xDBFFu) {
      std::uint32_t lo = 0;
      if (*idx + 6 > n || p[*idx] != '\\' || p[*idx + 1] != 'u' || !parseHex4(p + *idx + 2, &lo)) return OFSN_ERR_INVALID_ARG;
      *idx += 6;
      if (lo < 0xDC00u || lo > 0xDFFFu) return OFSN_ERR_INVALID_ARG;
      cp = 0x10000u + (((cp - 0xD800u) << 10u) | (lo - 0xDC00u));
    } else if (cp >= 0xDC00u && cp <= 0xDFFFu) return OFSN_ERR_INVALID_ARG;
    if (cp < 0x20u || cp == 0x7fu || cp > 0x10FFFFu) return OFSN_ERR_INVALID_ARG;
    if (cp <= 0x7Fu) emit(static_cast<char>(cp));
    else if (cp <= 0x7FFu) { emit(static_cast<char>(0xC0u | (cp >> 6u))); emit(static_cast<char>(0x80u | (cp & 0x3Fu))); }
    else if (cp <= 0xFFFFu) {
      emit(static_cast<char>(0xE0u | (cp >> 12u))); emit(static_cast<char>(0x80u | ((cp >> 6u) & 0x3Fu)));
      emit(static_cast<char>(0x80u | (cp & 0x3Fu)));
    } else {
      emit(static_cast<char>(0xF0u | (cp >> 18u))); emit(static_cast<char>(0x80u | ((cp >> 12u) & 0x3Fu)));
      emit(static_cast<char>(0x80u | ((cp >> 6u) & 0x3Fu))); emit(static_cast<char>(0x80u | (cp & 0x3Fu)));
    }
  }
  return OFSN_ERR_INVALID_ARG;
}

ofsn_status_t parseOptStr(
    const char* p, std::size_t n, std::size_t* i, char* out, std::size_t maxB, std::size_t* outLen) noexcept {
  if (consumeLit(p, n, i, "null", 4)) { *outLen = 0; return OFSN_OK; }
  const ofsn_status_t st = parseJsonStringToken(p, n, i, out, maxB, outLen);
  return st != OFSN_OK ? st : (hasControlChar(out, *outLen) ? OFSN_ERR_INVALID_ARG : OFSN_OK);
}

ofsn_status_t parseNotificationOptionsJson(
    const std::uint8_t* raw, std::size_t len, ParsedNotificationOptions* out) noexcept {
  *out = ParsedNotificationOptions{};
  if (len == 0) return OFSN_ERR_INVALID_ARG;
  if (len > kMaxOpts) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  if (raw == nullptr) return OFSN_ERR_NULL_PTR;
  if (!is_valid_utf8(raw, len)) return OFSN_ERR_INVALID_ARG;

  const char* p = reinterpret_cast<const char*>(raw);
  std::size_t i = 0;
  skipWs(p, len, &i);
  if (consumeLit(p, len, &i, "null", 4)) { skipWs(p, len, &i); return i == len ? OFSN_OK : OFSN_ERR_INVALID_ARG; }
  if (i >= len || p[i++] != '{') return OFSN_ERR_INVALID_ARG;
  skipWs(p, len, &i);
  if (i < len && p[i] == '}') { ++i; skipWs(p, len, &i); return i == len ? OFSN_OK : OFSN_ERR_INVALID_ARG; }

  bool seenSub = false, seenTag = false, seenSil = false;
  for (;;) {
    skipWs(p, len, &i);
    char key[32]{};
    std::size_t kLen = 0;
    const ofsn_status_t kSt = parseJsonStringToken(p, len, &i, key, sizeof(key) - 1, &kLen);
    if (kSt != OFSN_OK) return kSt == OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE ? OFSN_ERR_INVALID_ARG : kSt;
    key[kLen] = '\0';
    skipWs(p, len, &i);
    if (i >= len || p[i++] != ':') return OFSN_ERR_INVALID_ARG;
    skipWs(p, len, &i);

    if (std::strcmp(key, "subtitle") == 0 && !seenSub) {
      seenSub = true;
      const ofsn_status_t st = parseOptStr(p, len, &i, out->subtitle, kMaxSub, &out->subtitleLen);
      if (st != OFSN_OK) return st;
    } else if (std::strcmp(key, "tag") == 0 && !seenTag) {
      seenTag = true;
      const ofsn_status_t st = parseOptStr(p, len, &i, out->tag, kMaxTag, &out->tagLen);
      if (st != OFSN_OK) return st;
    } else if (std::strcmp(key, "silent") == 0 && !seenSil) {
      seenSil = true;
      if (consumeLit(p, len, &i, "null", 4) || consumeLit(p, len, &i, "false", 5)) out->silent = false;
      else if (consumeLit(p, len, &i, "true", 4)) out->silent = true;
      else return OFSN_ERR_INVALID_ARG;
    } else return OFSN_ERR_INVALID_ARG;

    skipWs(p, len, &i);
    if (i >= len) return OFSN_ERR_INVALID_ARG;
    if (p[i] == ',') { ++i; continue; }
    if (p[i] == '}') { ++i; break; }
    return OFSN_ERR_INVALID_ARG;
  }
  skipWs(p, len, &i);
  return i == len ? OFSN_OK : OFSN_ERR_INVALID_ARG;
}

ofsn_status_t handleClipboardReadDeferred(DeferredCoreInvocation* inv, bool isText) noexcept {
  if (inv == nullptr) return OFSN_ERR_NULL_PTR;
#if defined(__EMSCRIPTEN__)
  if (inv->phase == DeferredCorePhase::synchronous) return OFSN_ERR_NOT_SUPPORTED;
  if (inv->phase == DeferredCorePhase::start) {
    const char* req = isText ? "{\"op\":\"clipboard.readText\"}" : "{\"op\":\"clipboard.readBytes\"}";
    const std::size_t reqLen = std::strlen(req);
    return invokeWithExceptionStatus([&]() {
      const auto* raw = reinterpret_cast<const std::uint8_t*>(req);
      inv->request.assign(raw, raw + reqLen);
      inv->pending = true; inv->result.clear(); inv->resultPresent = false;
    });
  }
  if (inv->phase == DeferredCorePhase::complete) {
    if (inv->responseStatus != OFSN_OK) return inv->responseStatus;
    if (inv->response.size() > kMaxClip) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
    if (isText && !inv->response.empty()
        && !is_valid_utf8(inv->response.data(), inv->response.size())) {
      return OFSN_ERR_INVALID_ARG;
    }
    return invokeWithExceptionStatus([&]() {
      inv->result.assign(inv->response.begin(), inv->response.end());
      inv->resultPresent = true; inv->pending = false;
    });
  }
  return OFSN_ERR_INVALID_ARG;
#else
  if (inv->phase != DeferredCorePhase::synchronous && inv->phase != DeferredCorePhase::start) return OFSN_ERR_INVALID_ARG;
  bool hasData = false;
  std::size_t needed = 0;
  ofsn_status_t palStatus = isText
      ? pal::readPlatformClipboardText(&hasData, nullptr, 0, &needed)
      : pal::readPlatformClipboardBytes(&hasData, nullptr, 0, &needed);
  if (palStatus == OFSN_OK) {
    inv->pending = false; inv->resultPresent = hasData;
    return invokeWithExceptionStatus([&]() { inv->result.clear(); });
  }
  if (palStatus != OFSN_ERR_BUFFER_TOO_SMALL) return palStatus;
  if (needed > kMaxClip) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;

  for (int attempt = 0; attempt < 3; ++attempt) {
    const ofsn_status_t allocExc = invokeWithExceptionStatus([&]() { inv->result.resize(needed); });
    if (allocExc != OFSN_OK) return allocExc;
    std::size_t actual = 0;
    palStatus = isText
        ? pal::readPlatformClipboardText(&hasData, reinterpret_cast<char*>(inv->result.data()), inv->result.size(), &actual)
        : pal::readPlatformClipboardBytes(&hasData, inv->result.data(), inv->result.size(), &actual);
    if (palStatus == OFSN_ERR_BUFFER_TOO_SMALL) {
      if (actual > kMaxClip) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
      needed = actual; continue;
    }
    if (palStatus != OFSN_OK) return palStatus;
    if (!hasData) {
      const ofsn_status_t clrExc = invokeWithExceptionStatus([&]() { inv->result.clear(); });
      if (clrExc != OFSN_OK) return clrExc;
      inv->resultPresent = false; inv->pending = false;
      return OFSN_OK;
    }
    if (actual > kMaxClip) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
    const ofsn_status_t trimExc = invokeWithExceptionStatus([&]() { inv->result.resize(actual); });
    if (trimExc != OFSN_OK) return trimExc;
    if (isText && actual > 0 && !is_valid_utf8(inv->result.data(), actual)) return OFSN_ERR_INTERNAL;
    inv->resultPresent = true; inv->pending = false;
    return OFSN_OK;
  }
  return OFSN_ERR_BUSY;
#endif
}

ofsn_status_t handleClipboardWriteDeferred(DeferredCoreInvocation* inv, bool isText) noexcept {
  if (inv == nullptr) return OFSN_ERR_NULL_PTR;
#if defined(__EMSCRIPTEN__)
  if (inv->phase == DeferredCorePhase::synchronous) return OFSN_ERR_NOT_SUPPORTED;
  if (inv->phase == DeferredCorePhase::complete) {
    if (inv->responseStatus != OFSN_OK) return inv->responseStatus;
    return invokeWithExceptionStatus([&]() {
      inv->result.clear(); inv->resultPresent = true; inv->pending = false;
    });
  }
  if (inv->phase != DeferredCorePhase::start) return OFSN_ERR_INVALID_ARG;
#else
  if (inv->phase != DeferredCorePhase::synchronous && inv->phase != DeferredCorePhase::start) return OFSN_ERR_INVALID_ARG;
#endif
  if (inv->inputs.size() != 1 || inv->inputs[0].kind != DeferredCoreCarrierKind::bytes) return OFSN_ERR_INVALID_ARG;
  const auto& inBytes = inv->inputs[0].value;
  if (inBytes.size() > kMaxClip) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  if (isText && !inBytes.empty() && !is_valid_utf8(inBytes.data(), inBytes.size())) return OFSN_ERR_INVALID_ARG;
#if defined(__EMSCRIPTEN__)
  return invokeWithExceptionStatus([&]() {
    inv->request.clear();
    if (isText) {
      const char* prefix = "{\"op\":\"clipboard.writeText\",\"text\":\"";
      const std::size_t pLen = std::strlen(prefix);
      inv->request.reserve(pLen + inBytes.size() + 16u);
      inv->request.insert(inv->request.end(), prefix, prefix + pLen);
      static constexpr char kHex[] = "0123456789abcdef";
      for (std::size_t i = 0; i < inBytes.size(); ++i) {
        const unsigned char c = inBytes[i];
        const char* esc = c == '"' ? "\\\"" : c == '\\' ? "\\\\" : c == '\b' ? "\\b"
            : c == '\f' ? "\\f" : c == '\n' ? "\\n" : c == '\r' ? "\\r" : c == '\t' ? "\\t" : nullptr;
        if (esc != nullptr) { inv->request.push_back(esc[0]); inv->request.push_back(esc[1]); }
        else if (c < 0x20u) {
          const char u[6] = {'\\', 'u', '0', '0', kHex[(c >> 4u) & 0x0Fu], kHex[c & 0x0Fu]};
          inv->request.insert(inv->request.end(), u, u + 6);
        } else inv->request.push_back(c);
      }
      inv->request.push_back('"'); inv->request.push_back('}');
    } else {
      static constexpr std::uint8_t kMagic[4] = {'O', 'F', 'C', 'B'};
      inv->request.reserve(4u + inBytes.size());
      inv->request.insert(inv->request.end(), kMagic, kMagic + 4u);
      if (!inBytes.empty()) inv->request.insert(inv->request.end(), inBytes.begin(), inBytes.end());
    }
    inv->pending = true; inv->result.clear(); inv->resultPresent = true;
  });
#else
  const ofsn_status_t palStatus = isText
      ? pal::writePlatformClipboardText(reinterpret_cast<const char*>(inBytes.data()), inBytes.size())
      : pal::writePlatformClipboardBytes(inBytes.data(), inBytes.size());
  if (palStatus != OFSN_OK) return palStatus;
  return invokeWithExceptionStatus([&]() {
    inv->result.clear(); inv->resultPresent = true; inv->pending = false;
  });
#endif
}

}  // namespace

ofsn_status_t clipboardReadText(ofsl::runtime::DeferredCoreInvocation* inv) noexcept { return handleClipboardReadDeferred(inv, true); }
ofsn_status_t clipboardWriteText(ofsl::runtime::DeferredCoreInvocation* inv) noexcept { return handleClipboardWriteDeferred(inv, true); }
ofsn_status_t clipboardReadBytes(ofsl::runtime::DeferredCoreInvocation* inv) noexcept { return handleClipboardReadDeferred(inv, false); }
ofsn_status_t clipboardWriteBytes(ofsl::runtime::DeferredCoreInvocation* inv) noexcept { return handleClipboardWriteDeferred(inv, false); }

ofsn_status_t notificationSend(ofsl::runtime::DeferredCoreInvocation* inv) noexcept {
  if (inv == nullptr) return OFSN_ERR_NULL_PTR;
#if defined(__EMSCRIPTEN__)
  if (inv->phase == DeferredCorePhase::synchronous) return OFSN_ERR_NOT_SUPPORTED;
  if (inv->phase == DeferredCorePhase::complete) {
    if (inv->responseStatus != OFSN_OK) return inv->responseStatus;
    if (inv->response.size() > kMaxBody) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
    if (inv->response.empty() || !is_valid_utf8(inv->response.data(), inv->response.size())) {
      return OFSN_ERR_INVALID_ARG;
    }
    return invokeWithExceptionStatus([&]() {
      inv->result.assign(inv->response.begin(), inv->response.end());
      inv->resultPresent = true; inv->pending = false;
    });
  }
  if (inv->phase != DeferredCorePhase::start) return OFSN_ERR_INVALID_ARG;
#else
  if (inv->phase != DeferredCorePhase::synchronous && inv->phase != DeferredCorePhase::start) return OFSN_ERR_INVALID_ARG;
#endif

  if (inv->inputs.size() != 3 || inv->inputs[0].kind != DeferredCoreCarrierKind::bytes
      || inv->inputs[1].kind != DeferredCoreCarrierKind::bytes
      || inv->inputs[2].kind != DeferredCoreCarrierKind::bytes) return OFSN_ERR_INVALID_ARG;
  const auto& tB = inv->inputs[0].value, & bB = inv->inputs[1].value, & oB = inv->inputs[2].value;
  if (tB.size() > kMaxTitle || bB.size() > kMaxBody || oB.size() > kMaxOpts) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  const char* tPtr = reinterpret_cast<const char*>(tB.data()), * bPtr = reinterpret_cast<const char*>(bB.data());
  if (tB.empty() || hasControlChar(tPtr, tB.size()) || !is_valid_utf8(tB.data(), tB.size())) {
    return OFSN_ERR_INVALID_ARG;
  }
  for (std::size_t i = 0; i < bB.size(); ++i) if (bPtr[i] == '\0') return OFSN_ERR_INVALID_ARG;
  if (!bB.empty() && !is_valid_utf8(bB.data(), bB.size())) return OFSN_ERR_INVALID_ARG;

  ParsedNotificationOptions opts{};
  const ofsn_status_t optSt = parseNotificationOptionsJson(oB.data(), oB.size(), &opts);
  if (optSt != OFSN_OK) return optSt;

#if defined(__EMSCRIPTEN__)
  ByteBuffer req;
  const bool built = req.appendLit("{\"op\":\"notification.send\",\"title\":")
      && req.appendJsonString(tPtr, tB.size()) && req.appendLit(",\"body\":")
      && req.appendJsonString(bPtr, bB.size()) && req.appendLit(",\"subtitle\":")
      && (opts.subtitleLen > 0 ? req.appendJsonString(opts.subtitle, opts.subtitleLen) : req.appendLit("null"))
      && req.appendLit(",\"tag\":")
      && (opts.tagLen > 0 ? req.appendJsonString(opts.tag, opts.tagLen) : req.appendLit("null"))
      && req.appendLit(",\"silent\":")
      && req.appendLit(opts.silent ? "true" : "false")
      && req.appendLit(",\"options\":")
      && req.append(reinterpret_cast<const char*>(oB.data()), oB.size()) && req.appendChar('}');
  if (!built) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return invokeWithExceptionStatus([&]() {
    const auto* raw = reinterpret_cast<const std::uint8_t*>(req.data());
    inv->request.assign(raw, raw + req.size());
    inv->pending = true; inv->result.clear(); inv->resultPresent = false;
  });
#else
  std::int32_t source = static_cast<std::int32_t>(Source::UNKNOWN);
  bool delivered = false;
  char idBuf[128]{};
  std::size_t idLen = 0;
  const ofsn_status_t palStatus = pal::sendPlatformNotification(
      tPtr, tB.size(), bPtr, bB.size(),
      opts.subtitleLen > 0 ? opts.subtitle : nullptr, opts.subtitleLen,
      opts.tagLen > 0 ? opts.tag : nullptr, opts.tagLen,
      opts.silent, &source, &delivered, idBuf, sizeof(idBuf), &idLen);
  if (palStatus != OFSN_OK) return palStatus;

  ByteBuffer json;
  const bool ok = json.appendLit("{\"delivered\":") && json.appendLit(delivered ? "true" : "false")
      && json.appendLit(",\"notificationId\":")
      && ((idLen > 0 && idLen <= sizeof(idBuf)) ? json.appendJsonString(idBuf, idLen) : json.appendLit("null"))
      && json.appendLit(",\"source\":") && json.appendInt32(source) && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return invokeWithExceptionStatus([&]() {
    const auto* raw = reinterpret_cast<const std::uint8_t*>(json.data());
    inv->result.assign(raw, raw + json.size());
    inv->resultPresent = true; inv->pending = false;
  });
#endif
}

}  // namespace ofsl::app_shell
