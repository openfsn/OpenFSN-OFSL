// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// Linux OS 加密凭据保管库 PAL 实现：dlopen(libsecret-1.so.0)、Base64 编码与无头 D-Bus 会话守卫。

#include "../secret_store_provider.hpp"
#include "../../../c_api/ofsn_secret_store.h"

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <new>
#include <string>

#if defined(__linux__)
#include <dlfcn.h>
#endif

namespace ofsl::secret_store::pal {
namespace {

using std::size_t;
using std::uint32_t;
using std::uint8_t;

constexpr size_t kMaxSecretTargetBytes = 1024u;
constexpr size_t kMaxSecretAccountBytes = 512u;
constexpr size_t kMaxSecretValueBytes = 16u * 1024u;

#if defined(__linux__)

void secureZero(void* ptr, size_t len) noexcept {
  if (ptr == nullptr || len == 0) return;
  volatile unsigned char* p = static_cast<volatile unsigned char*>(ptr);
  for (size_t i = 0; i < len; ++i) p[i] = 0u;
#if defined(__GNUC__) || defined(__clang__)
  asm volatile("" : : "r"(ptr) : "memory");
#endif
}

template <typename Fn>
ofsn_status_t guardCall(Fn&& fn) noexcept {
  try { return fn(); }
  catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

class ZeroedBuffer final {
public:
  ZeroedBuffer() noexcept = default;
  ~ZeroedBuffer() noexcept { reset(); }
  ZeroedBuffer(const ZeroedBuffer&) = delete;
  ZeroedBuffer& operator=(const ZeroedBuffer&) = delete;
  bool allocate(size_t cap) noexcept {
    reset();
    if (cap == 0) return true;
    data_ = new (std::nothrow) uint8_t[cap];
    if (data_ == nullptr) return false;
    cap_ = cap;
    secureZero(data_, cap_);
    return true;
  }
  void reset() noexcept {
    if (data_ != nullptr) { secureZero(data_, cap_); delete[] data_; data_ = nullptr; cap_ = 0; }
  }
  uint8_t* data() noexcept { return data_; }
  char* charData() noexcept { return reinterpret_cast<char*>(data_); }
private:
  uint8_t* data_ = nullptr;
  size_t cap_ = 0;
};

bool hasEmbeddedNul(const char* p, size_t n) noexcept {
  return n > 0 && p != nullptr && std::memchr(p, '\0', n) != nullptr;
}

bool hasDbusSession() noexcept {
  const char* v = std::getenv("DBUS_SESSION_BUS_ADDRESS");
  return v != nullptr && v[0] != '\0';
}

template <typename FnPtr>
void loadSym(void* handle, const char* name, FnPtr& out) noexcept {
  out = reinterpret_cast<FnPtr>(::dlsym(handle, name));
}

struct OfslSecretAttr final { const char* name; int type; };
struct OfslSecretSchema final {
  const char* name; int flags; OfslSecretAttr attributes[32]; int reserved; void* reservedPtrs[7];
};

const OfslSecretSchema kOfslSecretSchema = {
    "org.openfsn.ofsl.platform.secret", 0, {{"target", 0}, {"account", 0}, {nullptr, 0}}, 0, {}};

struct LibSecretApi final {
  void* handle = nullptr;
  int (*storeSync)(const OfslSecretSchema*, const char*, const char*, const char*, void*, void**, ...) = nullptr;
  char* (*lookupSync)(const OfslSecretSchema*, void*, void**, ...) = nullptr;
  int (*clearSync)(const OfslSecretSchema*, void*, void**, ...) = nullptr;
  void (*passwordFree)(char*) = nullptr;
  void (*gErrorFree)(void*) = nullptr;
  bool ready = false;
};

const LibSecretApi& getLibSecretApi() noexcept {
  static LibSecretApi api = []() noexcept {
    LibSecretApi o;
    o.handle = ::dlopen("libsecret-1.so.0", RTLD_LAZY | RTLD_LOCAL);
    if (!o.handle) return o;
    loadSym(o.handle, "secret_password_store_sync", o.storeSync);
    loadSym(o.handle, "secret_password_lookup_sync", o.lookupSync);
    loadSym(o.handle, "secret_password_clear_sync", o.clearSync);
    loadSym(o.handle, "secret_password_free", o.passwordFree);
    loadSym(o.handle, "g_error_free", o.gErrorFree);
    o.ready = (o.storeSync && o.lookupSync && o.clearSync && o.passwordFree);
    return o;
  }();
  return api;
}

constexpr char kSecretB64Prefix[] = "ofsl:b64:";
constexpr size_t kSecretB64PrefixLen = 9u;

bool encodeSecretBase64(const uint8_t* secret, size_t secretLen, ZeroedBuffer& outBuf) noexcept {
  static constexpr char kAlpha[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const size_t b64Len = ((secretLen + 2u) / 3u) * 4u;
  if (!outBuf.allocate(kSecretB64PrefixLen + b64Len + 1u)) return false;
  char* dst = outBuf.charData();
  std::memcpy(dst, kSecretB64Prefix, kSecretB64PrefixLen);
  size_t pos = kSecretB64PrefixLen;
  for (size_t i = 0; i < secretLen; i += 3u) {
    const uint32_t b0 = secret[i];
    const uint32_t b1 = (i + 1u < secretLen) ? secret[i + 1u] : 0u;
    const uint32_t b2 = (i + 2u < secretLen) ? secret[i + 2u] : 0u;
    const uint32_t t = (b0 << 16u) | (b1 << 8u) | b2;
    dst[pos++] = kAlpha[(t >> 18u) & 0x3fu];
    dst[pos++] = kAlpha[(t >> 12u) & 0x3fu];
    dst[pos++] = (i + 1u < secretLen) ? kAlpha[(t >> 6u) & 0x3fu] : '=';
    dst[pos++] = (i + 2u < secretLen) ? kAlpha[t & 0x3fu] : '=';
  }
  dst[pos] = '\0';
  return true;
}

int decodeB64Char(unsigned char c) noexcept {
  if (c >= 'A' && c <= 'Z') return c - 'A';
  if (c >= 'a' && c <= 'z') return c - 'a' + 26;
  if (c >= '0' && c <= '9') return c - '0' + 52;
  return (c == '+') ? 62 : ((c == '/') ? 63 : -1);
}

bool decodeSecretBase64(const char* b64, size_t b64Len, ZeroedBuffer& outBuf, size_t* outLen) noexcept {
  *outLen = 0;
  if (b64Len == 0) return true;
  if ((b64Len % 4u) != 0) return false;
  const size_t pad = (b64[b64Len - 1u] == '=' ? 1u : 0u) + (b64[b64Len - 2u] == '=' ? 1u : 0u);
  const size_t maxOut = (b64Len / 4u) * 3u - pad;
  if (maxOut > kMaxSecretValueBytes || !outBuf.allocate(maxOut == 0 ? 1u : maxOut)) return false;
  uint8_t* dst = outBuf.data();
  size_t pos = 0;
  for (size_t i = 0; i < b64Len; i += 4u) {
    const bool last = (i + 4u == b64Len), p2 = last && (b64[i + 2u] == '='), p3 = last && (b64[i + 3u] == '=');
    const int v0 = decodeB64Char(static_cast<unsigned char>(b64[i]));
    const int v1 = decodeB64Char(static_cast<unsigned char>(b64[i + 1u]));
    const int v2 = p2 ? 0 : decodeB64Char(static_cast<unsigned char>(b64[i + 2u]));
    const int v3 = p3 ? 0 : decodeB64Char(static_cast<unsigned char>(b64[i + 3u]));
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0 || (p2 && !p3)) return false;
    const uint32_t t = (static_cast<uint32_t>(v0) << 18u) | (static_cast<uint32_t>(v1) << 12u)
        | (static_cast<uint32_t>(v2) << 6u) | static_cast<uint32_t>(v3);
    dst[pos++] = static_cast<uint8_t>((t >> 16u) & 0xffu);
    if (!p2) dst[pos++] = static_cast<uint8_t>((t >> 8u) & 0xffu);
    if (!p3) dst[pos++] = static_cast<uint8_t>(t & 0xffu);
  }
  *outLen = pos;
  return true;
}

ofsn_status_t prepareSecretApiCall(
    const char* target, size_t targetLen, const char* account, size_t accountLen,
    std::string& outTarget, std::string& outAccount, const LibSecretApi*& outLib) {
  if ((target == nullptr && targetLen != 0) || (account == nullptr && accountLen != 0)) return OFSN_ERR_NULL_PTR;
  if (targetLen == 0 || targetLen > kMaxSecretTargetBytes || accountLen == 0 || accountLen > kMaxSecretAccountBytes
      || hasEmbeddedNul(target, targetLen) || hasEmbeddedNul(account, accountLen)) return OFSN_ERR_INVALID_ARG;
  if (!hasDbusSession()) return OFSN_SECRET_STORE_ERR_HEADLESS_SESSION;
  outLib = &getLibSecretApi();
  if (!outLib->ready) return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;
  outTarget.assign(target, targetLen);
  outAccount.assign(account, accountLen);
  return OFSN_OK;
}

ofsn_status_t emitSecretBytes(
    const uint8_t* src, size_t len, bool* outFound, uint8_t* outBuf, size_t outCap, size_t* outLen) noexcept {
  if (len > kMaxSecretValueBytes) return OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE;
  *outFound = true;
  *outLen = len;
  if (len > 0) {
    if (outBuf == nullptr || outCap < len) return OFSN_ERR_BUFFER_TOO_SMALL;
    std::memcpy(outBuf, src, len);
  }
  return OFSN_OK;
}

#endif  // defined(__linux__)

}  // namespace

#if defined(__linux__)

ofsn_status_t setPlatformSecret(
    const char* scopedTarget, size_t targetLen, const char* account, size_t accountLen,
    const uint8_t* secret, size_t secretLen) noexcept {
  return guardCall([&]() -> ofsn_status_t {
    if (secret == nullptr && secretLen != 0) return OFSN_ERR_NULL_PTR;
    if (secretLen > kMaxSecretValueBytes) return OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE;
    std::string targetStr, accountStr;
    const LibSecretApi* lib = nullptr;
    const ofsn_status_t prep = prepareSecretApiCall(
        scopedTarget, targetLen, account, accountLen, targetStr, accountStr, lib);
    if (prep != OFSN_OK) return prep;

    ZeroedBuffer encodedBuf;
    if (!encodeSecretBase64(secret, secretLen, encodedBuf)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    const std::string label = "OpenFSN: " + targetStr + " (" + accountStr + ")";
    void* gerr = nullptr;
    const int stored = lib->storeSync(
        &kOfslSecretSchema, "default", label.c_str(), encodedBuf.charData(), nullptr, &gerr,
        "target", targetStr.c_str(), "account", accountStr.c_str(), static_cast<const char*>(nullptr));
    encodedBuf.reset();
    if (gerr != nullptr) { if (lib->gErrorFree) lib->gErrorFree(gerr); return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE; }
    return (stored != 0) ? OFSN_OK : OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;
  });
}

ofsn_status_t getPlatformSecret(
    const char* scopedTarget, size_t targetLen, const char* account, size_t accountLen,
    bool* outFound, uint8_t* outBuf, size_t outCap, size_t* outLen) noexcept {
  if (outFound == nullptr || outLen == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0) return OFSN_ERR_NULL_PTR;
  *outFound = false;
  *outLen = 0;
  return guardCall([&]() -> ofsn_status_t {
    std::string targetStr, accountStr;
    const LibSecretApi* lib = nullptr;
    const ofsn_status_t prep = prepareSecretApiCall(
        scopedTarget, targetLen, account, accountLen, targetStr, accountStr, lib);
    if (prep != OFSN_OK) return prep;

    struct SecretLookupGuard final {
      const LibSecretApi& api;
      char* ptr;
      SecretLookupGuard(const LibSecretApi& a, char* p) noexcept : api(a), ptr(p) {}
      ~SecretLookupGuard() noexcept { reset(); }
      SecretLookupGuard(const SecretLookupGuard&) = delete;
      SecretLookupGuard& operator=(const SecretLookupGuard&) = delete;
      void reset() noexcept {
        if (ptr != nullptr) { secureZero(ptr, std::strlen(ptr)); api.passwordFree(ptr); ptr = nullptr; }
      }
    };

    void* gerr = nullptr;
    SecretLookupGuard rawGuard{*lib, lib->lookupSync(
        &kOfslSecretSchema, nullptr, &gerr,
        "target", targetStr.c_str(), "account", accountStr.c_str(), static_cast<const char*>(nullptr))};
    if (gerr != nullptr) { if (lib->gErrorFree) lib->gErrorFree(gerr); return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE; }
    if (rawGuard.ptr == nullptr) return OFSN_OK;

    const size_t rawLen = std::strlen(rawGuard.ptr);
    if (rawLen >= kSecretB64PrefixLen && std::memcmp(rawGuard.ptr, kSecretB64Prefix, kSecretB64PrefixLen) == 0) {
      ZeroedBuffer decodedBuf;
      size_t decodedLen = 0;
      const bool ok = decodeSecretBase64(rawGuard.ptr + kSecretB64PrefixLen, rawLen - kSecretB64PrefixLen, decodedBuf, &decodedLen);
      rawGuard.reset();
      if (!ok) return OFSN_ERR_INTERNAL;
      return emitSecretBytes(decodedBuf.data(), decodedLen, outFound, outBuf, outCap, outLen);
    }
    return emitSecretBytes(reinterpret_cast<const uint8_t*>(rawGuard.ptr), rawLen, outFound, outBuf, outCap, outLen);
  });
}

ofsn_status_t deletePlatformSecret(
    const char* scopedTarget, size_t targetLen, const char* account, size_t accountLen, bool* outDeleted) noexcept {
  if (outDeleted == nullptr) return OFSN_ERR_NULL_PTR;
  *outDeleted = false;
  return guardCall([&]() -> ofsn_status_t {
    std::string targetStr, accountStr;
    const LibSecretApi* lib = nullptr;
    const ofsn_status_t prep = prepareSecretApiCall(
        scopedTarget, targetLen, account, accountLen, targetStr, accountStr, lib);
    if (prep != OFSN_OK) return prep;

    void* gerr = nullptr;
    const int removed = lib->clearSync(
        &kOfslSecretSchema, nullptr, &gerr,
        "target", targetStr.c_str(), "account", accountStr.c_str(), static_cast<const char*>(nullptr));
    if (gerr != nullptr) { if (lib->gErrorFree) lib->gErrorFree(gerr); return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE; }
    *outDeleted = (removed != 0);
    return OFSN_OK;
  });
}

#else

ofsn_status_t setPlatformSecret(const char*, size_t, const char*, size_t, const uint8_t*, size_t) noexcept {
  return OFSN_ERR_NOT_SUPPORTED;
}
ofsn_status_t getPlatformSecret(
    const char*, size_t, const char*, size_t, bool* outFound, uint8_t*, size_t, size_t* outLen) noexcept {
  if (outFound) *outFound = false;
  if (outLen) *outLen = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}
ofsn_status_t deletePlatformSecret(const char*, size_t, const char*, size_t, bool* outDeleted) noexcept {
  if (outDeleted) *outDeleted = false;
  return OFSN_ERR_NOT_SUPPORTED;
}

#endif  // defined(__linux__)

}  // namespace ofsl::secret_store::pal
