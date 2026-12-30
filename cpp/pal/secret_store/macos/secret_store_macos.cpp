// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// macOS OS 加密凭据保管库 PAL 实现：dlopen(CoreFoundation/Security.framework) Keychain 与 memset_s 清零。

#define __STDC_WANT_LIB_EXT1__ 1
#include "../secret_store_provider.hpp"
#include "../../../c_api/ofsn_secret_store.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <new>

#if defined(__APPLE__) && defined(__MACH__)
#include <dlfcn.h>
#endif

namespace ofsl::secret_store::pal {
namespace {

constexpr std::size_t kMaxSecretTargetBytes = 1024u;
constexpr std::size_t kMaxSecretAccountBytes = 512u;
constexpr std::size_t kMaxSecretValueBytes = 16u * 1024u;

#if defined(__APPLE__) && defined(__MACH__)

void secureZero(void* ptr, std::size_t len) noexcept {
  if (ptr == nullptr || len == 0) return;
#if defined(__STDC_LIB_EXT1__)
  (void)::memset_s(ptr, len, 0, len);
#else
  volatile unsigned char* p = static_cast<volatile unsigned char*>(ptr);
  for (std::size_t i = 0; i < len; ++i) p[i] = 0u;
#if defined(__GNUC__) || defined(__clang__)
  asm volatile("" : : "r"(ptr) : "memory");
#endif
#endif
}

bool hasEmbeddedNul(const char* ptr, std::size_t len) noexcept {
  return len > 0 && ptr != nullptr && std::memchr(ptr, '\0', len) != nullptr;
}

struct MacKeychainApi final {
  using CFTypeRef = const void*;
  using CFMutableDictRef = void*;
  using CFIndex = long;
  using OSStatus = std::int32_t;

  void* cfHandle = nullptr;
  void* secHandle = nullptr;
  CFTypeRef (*cfStrBytes)(CFTypeRef, const std::uint8_t*, CFIndex, std::uint32_t, unsigned char) = nullptr;
  CFTypeRef (*cfDataCreate)(CFTypeRef, const std::uint8_t*, CFIndex) = nullptr;
  CFTypeRef (*cfDataCreateMutable)(CFTypeRef, CFIndex) = nullptr;
  void (*cfDataAppendBytes)(CFTypeRef, const std::uint8_t*, CFIndex) = nullptr;
  std::uint8_t* (*cfDataGetMutablePtr)(CFTypeRef) = nullptr;
  CFIndex (*cfDataLen)(CFTypeRef) = nullptr;
  const std::uint8_t* (*cfDataPtr)(CFTypeRef) = nullptr;
  CFMutableDictRef (*cfDictNew)(CFTypeRef, CFIndex, const void*, const void*) = nullptr;
  void (*cfDictSet)(CFMutableDictRef, const void*, const void*) = nullptr;
  void (*cfRelease)(CFTypeRef) = nullptr;
  const void* kKeyCbs = nullptr;
  const void* kValCbs = nullptr;
  CFTypeRef kCFTrue = nullptr;
  OSStatus (*secAdd)(CFTypeRef, CFTypeRef*) = nullptr;
  OSStatus (*secUpdate)(CFTypeRef, CFTypeRef) = nullptr;
  OSStatus (*secCopy)(CFTypeRef, CFTypeRef*) = nullptr;
  OSStatus (*secDelete)(CFTypeRef) = nullptr;
  CFTypeRef kClass = nullptr;
  CFTypeRef kClassGenPwd = nullptr;
  CFTypeRef kAttrService = nullptr;
  CFTypeRef kAttrAccount = nullptr;
  CFTypeRef kValueData = nullptr;
  CFTypeRef kReturnData = nullptr;
  CFTypeRef kMatchLimit = nullptr;
  CFTypeRef kMatchLimitOne = nullptr;
  bool ready = false;
};

MacKeychainApi::CFTypeRef loadCfConst(void* h, const char* sym) noexcept {
  const auto* p = reinterpret_cast<const MacKeychainApi::CFTypeRef*>(::dlsym(h, sym));
  return p != nullptr ? *p : nullptr;
}

const MacKeychainApi& getMacKeychainApi() noexcept {
  static MacKeychainApi api = []() noexcept {
    MacKeychainApi o;
    o.cfHandle = ::dlopen("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation", RTLD_LAZY | RTLD_LOCAL);
    o.secHandle = ::dlopen("/System/Library/Frameworks/Security.framework/Security", RTLD_LAZY | RTLD_LOCAL);
    if (o.cfHandle == nullptr || o.secHandle == nullptr) return o;
    o.cfStrBytes = reinterpret_cast<MacKeychainApi::CFTypeRef (*)(
        MacKeychainApi::CFTypeRef, const std::uint8_t*, MacKeychainApi::CFIndex, std::uint32_t, unsigned char)>(
        ::dlsym(o.cfHandle, "CFStringCreateWithBytes"));
    o.cfDataCreate = reinterpret_cast<MacKeychainApi::CFTypeRef (*)(
        MacKeychainApi::CFTypeRef, const std::uint8_t*, MacKeychainApi::CFIndex)>(::dlsym(o.cfHandle, "CFDataCreate"));
    o.cfDataCreateMutable = reinterpret_cast<MacKeychainApi::CFTypeRef (*)(
        MacKeychainApi::CFTypeRef, MacKeychainApi::CFIndex)>(::dlsym(o.cfHandle, "CFDataCreateMutable"));
    o.cfDataAppendBytes = reinterpret_cast<void (*)(
        MacKeychainApi::CFTypeRef, const std::uint8_t*, MacKeychainApi::CFIndex)>(
        ::dlsym(o.cfHandle, "CFDataAppendBytes"));
    o.cfDataGetMutablePtr = reinterpret_cast<std::uint8_t* (*)(MacKeychainApi::CFTypeRef)>(
        ::dlsym(o.cfHandle, "CFDataGetMutableBytePtr"));
    o.cfDataLen = reinterpret_cast<MacKeychainApi::CFIndex (*)(MacKeychainApi::CFTypeRef)>(::dlsym(o.cfHandle, "CFDataGetLength"));
    o.cfDataPtr = reinterpret_cast<const std::uint8_t* (*)(MacKeychainApi::CFTypeRef)>(::dlsym(o.cfHandle, "CFDataGetBytePtr"));
    o.cfDictNew = reinterpret_cast<MacKeychainApi::CFMutableDictRef (*)(
        MacKeychainApi::CFTypeRef, MacKeychainApi::CFIndex, const void*, const void*)>(
        ::dlsym(o.cfHandle, "CFDictionaryCreateMutable"));
    o.cfDictSet = reinterpret_cast<void (*)(MacKeychainApi::CFMutableDictRef, const void*, const void*)>(
        ::dlsym(o.cfHandle, "CFDictionarySetValue"));
    o.cfRelease = reinterpret_cast<void (*)(MacKeychainApi::CFTypeRef)>(::dlsym(o.cfHandle, "CFRelease"));
    o.kKeyCbs = ::dlsym(o.cfHandle, "kCFTypeDictionaryKeyCallBacks");
    o.kValCbs = ::dlsym(o.cfHandle, "kCFTypeDictionaryValueCallBacks");
    o.kCFTrue = loadCfConst(o.cfHandle, "kCFBooleanTrue");
    o.secAdd = reinterpret_cast<MacKeychainApi::OSStatus (*)(MacKeychainApi::CFTypeRef, MacKeychainApi::CFTypeRef*)>(
        ::dlsym(o.secHandle, "SecItemAdd"));
    o.secUpdate = reinterpret_cast<MacKeychainApi::OSStatus (*)(MacKeychainApi::CFTypeRef, MacKeychainApi::CFTypeRef)>(
        ::dlsym(o.secHandle, "SecItemUpdate"));
    o.secCopy = reinterpret_cast<MacKeychainApi::OSStatus (*)(MacKeychainApi::CFTypeRef, MacKeychainApi::CFTypeRef*)>(
        ::dlsym(o.secHandle, "SecItemCopyMatching"));
    o.secDelete = reinterpret_cast<MacKeychainApi::OSStatus (*)(MacKeychainApi::CFTypeRef)>(
        ::dlsym(o.secHandle, "SecItemDelete"));
    o.kClass = loadCfConst(o.secHandle, "kSecClass");
    o.kClassGenPwd = loadCfConst(o.secHandle, "kSecClassGenericPassword");
    o.kAttrService = loadCfConst(o.secHandle, "kSecAttrService");
    o.kAttrAccount = loadCfConst(o.secHandle, "kSecAttrAccount");
    o.kValueData = loadCfConst(o.secHandle, "kSecValueData");
    o.kReturnData = loadCfConst(o.secHandle, "kSecReturnData");
    o.kMatchLimit = loadCfConst(o.secHandle, "kSecMatchLimit");
    o.kMatchLimitOne = loadCfConst(o.secHandle, "kSecMatchLimitOne");
    o.ready = (o.cfStrBytes && o.cfDataCreate && o.cfDataLen && o.cfDataPtr && o.cfDictNew
        && o.cfDictSet && o.cfRelease && o.kKeyCbs && o.kValCbs && o.kCFTrue
        && o.secAdd && o.secUpdate && o.secCopy && o.secDelete
        && o.kClass && o.kClassGenPwd && o.kAttrService && o.kAttrAccount
        && o.kValueData && o.kReturnData && o.kMatchLimit && o.kMatchLimitOne);
    return o;
  }();
  return api;
}

class CFScopedRef final {
public:
  CFScopedRef(const MacKeychainApi& api, MacKeychainApi::CFTypeRef ref = nullptr) noexcept
      : api_(api), ref_(ref) {}
  ~CFScopedRef() noexcept { if (ref_ != nullptr && api_.cfRelease != nullptr) api_.cfRelease(ref_); }
  CFScopedRef(const CFScopedRef&) = delete;
  CFScopedRef& operator=(const CFScopedRef&) = delete;
  MacKeychainApi::CFTypeRef get() const noexcept { return ref_; }
  MacKeychainApi::CFTypeRef* outPtr() noexcept { return &ref_; }

private:
  const MacKeychainApi& api_;
  MacKeychainApi::CFTypeRef ref_ = nullptr;
};

constexpr MacKeychainApi::OSStatus kErrSecSuccess = 0;
constexpr MacKeychainApi::OSStatus kErrSecDuplicateItem = -25299;
constexpr MacKeychainApi::OSStatus kErrSecItemNotFound = -25300;
constexpr std::uint32_t kCfStringEncodingUtf8 = 0x08000100u;

bool validateSecretKeyArgs(
    const char* target, std::size_t targetLen, const char* account, std::size_t accountLen,
    ofsn_status_t* outErr) noexcept {
  if ((target == nullptr && targetLen != 0) || (account == nullptr && accountLen != 0)) {
    *outErr = OFSN_ERR_NULL_PTR;
    return false;
  }
  if (targetLen == 0 || targetLen > kMaxSecretTargetBytes
      || accountLen == 0 || accountLen > kMaxSecretAccountBytes
      || hasEmbeddedNul(target, targetLen) || hasEmbeddedNul(account, accountLen)) {
    *outErr = OFSN_ERR_INVALID_ARG;
    return false;
  }
  return true;
}

#endif  // defined(__APPLE__) && defined(__MACH__)

}  // namespace

ofsn_status_t setPlatformSecret(
    const char* scopedTarget, std::size_t targetLen, const char* account, std::size_t accountLen,
    const std::uint8_t* secret, std::size_t secretLen) noexcept {
#if defined(__APPLE__) && defined(__MACH__)
  try {
    if (secret == nullptr && secretLen != 0) return OFSN_ERR_NULL_PTR;
    ofsn_status_t keyErr = OFSN_OK;
    if (!validateSecretKeyArgs(scopedTarget, targetLen, account, accountLen, &keyErr)) return keyErr;
    if (secretLen > kMaxSecretValueBytes) return OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE;
    const MacKeychainApi& api = getMacKeychainApi();
    if (!api.ready) return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;

    CFScopedRef targetCf(api, api.cfStrBytes(nullptr, reinterpret_cast<const std::uint8_t*>(scopedTarget),
        static_cast<MacKeychainApi::CFIndex>(targetLen), kCfStringEncodingUtf8, 0));
    CFScopedRef accountCf(api, api.cfStrBytes(nullptr, reinterpret_cast<const std::uint8_t*>(account),
        static_cast<MacKeychainApi::CFIndex>(accountLen), kCfStringEncodingUtf8, 0));
    const bool useMutable = api.cfDataCreateMutable && api.cfDataAppendBytes && api.cfDataGetMutablePtr;
    static const std::uint8_t kEmpty = 0u;
    CFScopedRef valueCf(api, useMutable
        ? api.cfDataCreateMutable(nullptr, static_cast<MacKeychainApi::CFIndex>(secretLen))
        : api.cfDataCreate(nullptr, secretLen > 0 ? secret : &kEmpty,
            static_cast<MacKeychainApi::CFIndex>(secretLen)));
    if (targetCf.get() == nullptr || accountCf.get() == nullptr || valueCf.get() == nullptr) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (useMutable && secretLen > 0) {
      api.cfDataAppendBytes(valueCf.get(), secret, static_cast<MacKeychainApi::CFIndex>(secretLen));
      if (static_cast<std::size_t>(api.cfDataLen(valueCf.get())) != secretLen) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }
    struct CFMutableZeroGuard final {
      const MacKeychainApi& api;
      MacKeychainApi::CFTypeRef ref;
      bool active;
      ~CFMutableZeroGuard() noexcept {
        if (!active || ref == nullptr || api.cfDataGetMutablePtr == nullptr) return;
        const MacKeychainApi::CFIndex len = api.cfDataLen(ref);
        std::uint8_t* ptr = (len > 0) ? api.cfDataGetMutablePtr(ref) : nullptr;
        if (ptr != nullptr && len > 0) secureZero(ptr, static_cast<std::size_t>(len));
      }
    } valueZeroGuard{api, valueCf.get(), useMutable};

    MacKeychainApi::CFMutableDictRef attrsRaw = api.cfDictNew(nullptr, 4, api.kKeyCbs, api.kValCbs);
    CFScopedRef attrs(api, attrsRaw);
    if (attrsRaw == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    api.cfDictSet(attrsRaw, api.kClass, api.kClassGenPwd);
    api.cfDictSet(attrsRaw, api.kAttrService, targetCf.get());
    api.cfDictSet(attrsRaw, api.kAttrAccount, accountCf.get());
    api.cfDictSet(attrsRaw, api.kValueData, valueCf.get());

    MacKeychainApi::OSStatus st = api.secAdd(attrs.get(), nullptr);
    if (st == kErrSecDuplicateItem) {
      MacKeychainApi::CFMutableDictRef qRaw = api.cfDictNew(nullptr, 3, api.kKeyCbs, api.kValCbs);
      MacKeychainApi::CFMutableDictRef uRaw = api.cfDictNew(nullptr, 1, api.kKeyCbs, api.kValCbs);
      CFScopedRef q(api, qRaw);
      CFScopedRef u(api, uRaw);
      if (qRaw == nullptr || uRaw == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
      api.cfDictSet(qRaw, api.kClass, api.kClassGenPwd);
      api.cfDictSet(qRaw, api.kAttrService, targetCf.get());
      api.cfDictSet(qRaw, api.kAttrAccount, accountCf.get());
      api.cfDictSet(uRaw, api.kValueData, valueCf.get());
      st = api.secUpdate(q.get(), u.get());
    }
    return (st == kErrSecSuccess) ? OFSN_OK : OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
#else
  static_cast<void>(scopedTarget); static_cast<void>(targetLen);
  static_cast<void>(account); static_cast<void>(accountLen);
  static_cast<void>(secret); static_cast<void>(secretLen);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t getPlatformSecret(
    const char* scopedTarget, std::size_t targetLen, const char* account, std::size_t accountLen,
    bool* outFound, std::uint8_t* outBuf, std::size_t outCap, std::size_t* outLen) noexcept {
  if (outFound == nullptr || outLen == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0) return OFSN_ERR_NULL_PTR;
  *outFound = false;
  *outLen = 0;
#if defined(__APPLE__) && defined(__MACH__)
  try {
    ofsn_status_t keyErr = OFSN_OK;
    if (!validateSecretKeyArgs(scopedTarget, targetLen, account, accountLen, &keyErr)) return keyErr;
    const MacKeychainApi& api = getMacKeychainApi();
    if (!api.ready) return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;

    CFScopedRef targetCf(api, api.cfStrBytes(nullptr, reinterpret_cast<const std::uint8_t*>(scopedTarget),
        static_cast<MacKeychainApi::CFIndex>(targetLen), kCfStringEncodingUtf8, 0));
    CFScopedRef accountCf(api, api.cfStrBytes(nullptr, reinterpret_cast<const std::uint8_t*>(account),
        static_cast<MacKeychainApi::CFIndex>(accountLen), kCfStringEncodingUtf8, 0));
    MacKeychainApi::CFMutableDictRef qRaw = api.cfDictNew(nullptr, 5, api.kKeyCbs, api.kValCbs);
    CFScopedRef q(api, qRaw);
    if (targetCf.get() == nullptr || accountCf.get() == nullptr || qRaw == nullptr) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    api.cfDictSet(qRaw, api.kClass, api.kClassGenPwd);
    api.cfDictSet(qRaw, api.kAttrService, targetCf.get());
    api.cfDictSet(qRaw, api.kAttrAccount, accountCf.get());
    api.cfDictSet(qRaw, api.kReturnData, api.kCFTrue);
    api.cfDictSet(qRaw, api.kMatchLimit, api.kMatchLimitOne);

    CFScopedRef resData(api);
    const MacKeychainApi::OSStatus st = api.secCopy(q.get(), resData.outPtr());
    if (st == kErrSecItemNotFound) return OFSN_OK;
    if (st != kErrSecSuccess || resData.get() == nullptr) return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;

    const MacKeychainApi::CFIndex cfLen = api.cfDataLen(resData.get());
    if (cfLen < 0) return OFSN_ERR_INTERNAL;
    const auto dataLen = static_cast<std::size_t>(cfLen);
    if (dataLen > kMaxSecretValueBytes) return OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE;
    *outFound = true;
    *outLen = dataLen;
    if (dataLen > 0) {
      if (outBuf == nullptr || outCap < dataLen) return OFSN_ERR_BUFFER_TOO_SMALL;
      const std::uint8_t* ptr = api.cfDataPtr(resData.get());
      if (ptr == nullptr) return OFSN_ERR_INTERNAL;
      std::memcpy(outBuf, ptr, dataLen);
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
#else
  static_cast<void>(scopedTarget); static_cast<void>(targetLen);
  static_cast<void>(account); static_cast<void>(accountLen);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t deletePlatformSecret(
    const char* scopedTarget, std::size_t targetLen, const char* account, std::size_t accountLen,
    bool* outDeleted) noexcept {
  if (outDeleted == nullptr) return OFSN_ERR_NULL_PTR;
  *outDeleted = false;
#if defined(__APPLE__) && defined(__MACH__)
  try {
    ofsn_status_t keyErr = OFSN_OK;
    if (!validateSecretKeyArgs(scopedTarget, targetLen, account, accountLen, &keyErr)) return keyErr;
    const MacKeychainApi& api = getMacKeychainApi();
    if (!api.ready) return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;

    CFScopedRef targetCf(api, api.cfStrBytes(nullptr, reinterpret_cast<const std::uint8_t*>(scopedTarget),
        static_cast<MacKeychainApi::CFIndex>(targetLen), kCfStringEncodingUtf8, 0));
    CFScopedRef accountCf(api, api.cfStrBytes(nullptr, reinterpret_cast<const std::uint8_t*>(account),
        static_cast<MacKeychainApi::CFIndex>(accountLen), kCfStringEncodingUtf8, 0));
    MacKeychainApi::CFMutableDictRef qRaw = api.cfDictNew(nullptr, 3, api.kKeyCbs, api.kValCbs);
    CFScopedRef q(api, qRaw);
    if (targetCf.get() == nullptr || accountCf.get() == nullptr || qRaw == nullptr) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    api.cfDictSet(qRaw, api.kClass, api.kClassGenPwd);
    api.cfDictSet(qRaw, api.kAttrService, targetCf.get());
    api.cfDictSet(qRaw, api.kAttrAccount, accountCf.get());

    const MacKeychainApi::OSStatus st = api.secDelete(q.get());
    if (st == kErrSecSuccess) { *outDeleted = true; return OFSN_OK; }
    if (st == kErrSecItemNotFound) return OFSN_OK;
    return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
#else
  static_cast<void>(scopedTarget); static_cast<void>(targetLen);
  static_cast<void>(account); static_cast<void>(accountLen);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::secret_store::pal
