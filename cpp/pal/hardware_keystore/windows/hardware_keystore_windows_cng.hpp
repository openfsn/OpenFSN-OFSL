// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// Windows 不可导出硬件密钥库 PAL 内部辅助头：封装 System32 ncrypt.dll / crypt32.dll 动态加载、
// Win32 安全路径与原子文件 I/O、CNG PCP/KSP 密钥创建/签验/删除及 DPAPI Ed25519 加解密。
#ifndef OFSL_PAL_HARDWARE_KEYSTORE_WINDOWS_CNG_HPP
#define OFSL_PAL_HARDWARE_KEYSTORE_WINDOWS_CNG_HPP

#include "../hardware_keystore_pal.hpp"
#include "../hardware_keystore_meta_codec.hpp"
#include "../../../c_api/ofsn_hardware_keystore.h"
#include "../../../runtime/ofsn_exception_status.h"
#include "../../../runtime/ofsn_internal_sha256.hpp"
#include "../../../runtime/ofsn_l0_security.hpp"
#include "../../../runtime/ofsn_random.h"

#include <botan/base64.h>
#include <botan/chacha_rng.h>
#include <botan/data_src.h>
#include <botan/ed25519.h>
#include <botan/mem_ops.h>
#include <botan/pkcs8.h>
#include <botan/pubkey.h>
#include <botan/secmem.h>
#include <botan/x509_key.h>

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

namespace ofsl::pal::hardware_keystore::win_detail {

using NcryptHandle = ULONG_PTR;
using NcryptOpenStorageProviderFn = LONG(WINAPI*)(NcryptHandle*, LPCWSTR, DWORD);
using NcryptCreatePersistedKeyFn = LONG(WINAPI*)(NcryptHandle, NcryptHandle*, LPCWSTR, LPCWSTR, DWORD, DWORD);
using NcryptSetPropertyFn = LONG(WINAPI*)(NcryptHandle, LPCWSTR, PBYTE, DWORD, DWORD);
using NcryptFinalizeKeyFn = LONG(WINAPI*)(NcryptHandle, DWORD);
using NcryptOpenKeyFn = LONG(WINAPI*)(NcryptHandle, NcryptHandle*, LPCWSTR, DWORD, DWORD);
using NcryptExportKeyFn = LONG(WINAPI*)(NcryptHandle, NcryptHandle, LPCWSTR, void*, PBYTE, DWORD, DWORD*, DWORD);
using NcryptSignHashFn = LONG(WINAPI*)(NcryptHandle, void*, PBYTE, DWORD, PBYTE, DWORD, DWORD*, DWORD);
using NcryptDeleteKeyFn = LONG(WINAPI*)(NcryptHandle, DWORD);
using NcryptFreeObjectFn = LONG(WINAPI*)(NcryptHandle);

struct WinDataBlob final {
  DWORD cbData = 0UL;
  BYTE* pbData = nullptr;
};

using CryptProtectDataFn = BOOL(WINAPI*)(WinDataBlob*, LPCWSTR, WinDataBlob*, PVOID, PVOID, DWORD, WinDataBlob*);
using CryptUnprotectDataFn = BOOL(WINAPI*)(WinDataBlob*, LPWSTR*, WinDataBlob*, PVOID, PVOID, DWORD, WinDataBlob*);

inline constexpr DWORD kNcryptOverwriteKeyFlag = 0x00000080UL;
inline constexpr DWORD kNcryptAllowSigningFlag = 0x00000004UL;
inline constexpr DWORD kBcryptEcdsaPublicP256Magic = 0x31534345UL;
inline constexpr DWORD kCryptProtectUiForbidden = 0x00000001UL;
inline constexpr wchar_t kProviderPcp[] = L"Microsoft Platform Crypto Provider";
inline constexpr wchar_t kProviderKsp[] = L"Microsoft Software Key Storage Provider";

struct WinCryptoApis final {
  std::mutex initMutex;
  bool initialized = false;
  HMODULE ncryptMod = nullptr;
  HMODULE crypt32Mod = nullptr;
  NcryptOpenStorageProviderFn openProvider = nullptr;
  NcryptCreatePersistedKeyFn createPersistedKey = nullptr;
  NcryptSetPropertyFn setProperty = nullptr;
  NcryptFinalizeKeyFn finalizeKey = nullptr;
  NcryptOpenKeyFn openKey = nullptr;
  NcryptExportKeyFn exportKey = nullptr;
  NcryptSignHashFn signHash = nullptr;
  NcryptDeleteKeyFn deleteKey = nullptr;
  NcryptFreeObjectFn freeObject = nullptr;
  CryptProtectDataFn protectData = nullptr;
  CryptUnprotectDataFn unprotectData = nullptr;

  bool ncryptReady() const noexcept {
    return openProvider && createPersistedKey && setProperty && finalizeKey
        && openKey && exportKey && signHash && deleteKey && freeObject;
  }
  bool dpapiReady() const noexcept { return protectData && unprotectData; }

  void ensureLoaded() noexcept {
    std::lock_guard<std::mutex> lock(initMutex);
    if (initialized) return;
    initialized = true;
    ncryptMod = LoadLibraryExW(L"ncrypt.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (ncryptMod != nullptr) {
      openProvider = reinterpret_cast<NcryptOpenStorageProviderFn>(GetProcAddress(ncryptMod, "NCryptOpenStorageProvider"));
      createPersistedKey = reinterpret_cast<NcryptCreatePersistedKeyFn>(GetProcAddress(ncryptMod, "NCryptCreatePersistedKey"));
      setProperty = reinterpret_cast<NcryptSetPropertyFn>(GetProcAddress(ncryptMod, "NCryptSetProperty"));
      finalizeKey = reinterpret_cast<NcryptFinalizeKeyFn>(GetProcAddress(ncryptMod, "NCryptFinalizeKey"));
      openKey = reinterpret_cast<NcryptOpenKeyFn>(GetProcAddress(ncryptMod, "NCryptOpenKey"));
      exportKey = reinterpret_cast<NcryptExportKeyFn>(GetProcAddress(ncryptMod, "NCryptExportKey"));
      signHash = reinterpret_cast<NcryptSignHashFn>(GetProcAddress(ncryptMod, "NCryptSignHash"));
      deleteKey = reinterpret_cast<NcryptDeleteKeyFn>(GetProcAddress(ncryptMod, "NCryptDeleteKey"));
      freeObject = reinterpret_cast<NcryptFreeObjectFn>(GetProcAddress(ncryptMod, "NCryptFreeObject"));
    }
    crypt32Mod = LoadLibraryExW(L"crypt32.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (crypt32Mod != nullptr) {
      protectData = reinterpret_cast<CryptProtectDataFn>(GetProcAddress(crypt32Mod, "CryptProtectData"));
      unprotectData = reinterpret_cast<CryptUnprotectDataFn>(GetProcAddress(crypt32Mod, "CryptUnprotectData"));
    }
  }
};

inline WinCryptoApis& winApis() noexcept {
  static WinCryptoApis* const instance = new WinCryptoApis();
  instance->ensureLoaded();
  return *instance;
}

inline std::mutex& pcpHardwareMutex() noexcept {
  static std::mutex* const mu = new std::mutex();
  return *mu;
}

inline std::atomic<std::uint64_t>& tempFileSeq() noexcept {
  static std::atomic<std::uint64_t> seq{1U};
  return seq;
}

inline bool utf8ToWide(const char* const s, const std::size_t n, std::wstring& out) {
  out.clear();
  if (n == 0U) return true;
  if (s == nullptr || n > static_cast<std::size_t>((std::numeric_limits<int>::max)())) return false;
  const int req = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s, static_cast<int>(n), nullptr, 0);
  if (req <= 0) return false;
  out.resize(static_cast<std::size_t>(req));
  return MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s, static_cast<int>(n), out.data(), req) == req;
}

inline bool wideToUtf8(const wchar_t* const s, const std::size_t n, std::string& out) {
  out.clear();
  if (n == 0U) return true;
  if (s == nullptr || n > static_cast<std::size_t>((std::numeric_limits<int>::max)())) return false;
  const int req = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, s, static_cast<int>(n), nullptr, 0, nullptr, nullptr);
  if (req <= 0) return false;
  out.resize(static_cast<std::size_t>(req));
  return WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, s, static_cast<int>(n), out.data(), req, nullptr, nullptr) == req;
}

inline bool isSafeSingleFileName(const std::string& name) noexcept {
  if (name.empty() || name.size() > 240U || name == "." || name == "..") return false;
  for (const char c : name) {
    const unsigned char u = static_cast<unsigned char>(c);
    if (u < 0x20U || u == 0x7FU || c == '/' || c == '\\' || c == ':' || c == '*' || c == '?') return false;
  }
  return name.find("..") == std::string::npos;
}

inline std::string generateWinGenTag() {
  std::uint8_t rnd[8]{};
  if (ofsn_random_fill(rnd, sizeof(rnd)) != OFSN_OK) {
    const std::uint64_t fallback = (static_cast<std::uint64_t>(GetCurrentProcessId()) << 32U)
        ^ tempFileSeq().fetch_add(1U, std::memory_order_relaxed);
    std::memcpy(rnd, &fallback, sizeof(rnd));
  }
  static constexpr char kHex[] = "0123456789abcdef";
  std::string out(16U, '0');
  for (std::size_t i = 0U; i < 8U; ++i) {
    out[i * 2U] = kHex[(rnd[i] >> 4U) & 0x0FU];
    out[i * 2U + 1U] = kHex[rnd[i] & 0x0FU];
  }
  return out;
}

inline bool isSafeAbsoluteDirPath(const std::wstring& path) noexcept {
  if (path.size() < 3U) return false;
  const bool driveAbs = ((path[0] >= L'A' && path[0] <= L'Z') || (path[0] >= L'a' && path[0] <= L'z'))
      && path[1] == L':' && (path[2] == L'\\' || path[2] == L'/');
  if (!driveAbs) return false;
  std::size_t i = 3U;
  while (i <= path.size()) {
    std::size_t next = i;
    while (next < path.size() && path[next] != L'\\' && path[next] != L'/') {
      if (path[next] < 0x20U || path[next] == 0x7FU || path[next] == L'*' || path[next] == L'?') return false;
      ++next;
    }
    if ((next - i) == 2U && path[i] == L'.' && path[i + 1U] == L'.') return false;
    i = next + 1U;
  }
  return true;
}

inline bool ensureDirectoryRecursive(const std::wstring& dirPath) noexcept {
  std::wstring norm = dirPath;
  for (wchar_t& ch : norm) if (ch == L'/') ch = L'\\';
  while (norm.size() > 3U && norm.back() == L'\\') norm.pop_back();
  const DWORD existing = GetFileAttributesW(norm.c_str());
  if (existing != INVALID_FILE_ATTRIBUTES) {
    return (existing & FILE_ATTRIBUTE_REPARSE_POINT) == 0U && (existing & FILE_ATTRIBUTE_DIRECTORY) != 0U;
  }
  for (std::size_t pos = 3U; pos <= norm.size(); ++pos) {
    if (pos == norm.size() || norm[pos] == L'\\') {
      const std::wstring sub = norm.substr(0U, pos);
      const DWORD attr = GetFileAttributesW(sub.c_str());
      if (attr == INVALID_FILE_ATTRIBUTES) {
        if (!CreateDirectoryW(sub.c_str(), nullptr) && GetLastError() != ERROR_ALREADY_EXISTS) return false;
      } else if ((attr & FILE_ATTRIBUTE_DIRECTORY) == 0U || (attr & FILE_ATTRIBUTE_REPARSE_POINT) != 0U) {
        return false;
      }
    }
  }
  return true;
}

inline bool resolveStorageDirectory(std::wstring& outDir, bool* const outIsCustomDir) {
  outDir.clear();
  if (outIsCustomDir != nullptr) *outIsCustomDir = false;
  wchar_t envBuf[2048]{};
  const DWORD customLen = GetEnvironmentVariableW(L"OFSL_HARDWARE_KEYSTORE_DIR", envBuf, 2048U);
  if (customLen > 0U && customLen < 2048U) {
    std::wstring custom(envBuf, customLen);
    if (!isSafeAbsoluteDirPath(custom)) return false;
    for (wchar_t& ch : custom) if (ch == L'/') ch = L'\\';
    while (custom.size() > 3U && custom.back() == L'\\') custom.pop_back();
    if (!ensureDirectoryRecursive(custom)) return false;
    outDir = std::move(custom);
    if (outIsCustomDir != nullptr) *outIsCustomDir = true;
    return true;
  }
  const DWORD localLen = GetEnvironmentVariableW(L"LOCALAPPDATA", envBuf, 2048U);
  if (localLen == 0U || localLen >= 2048U) return false;
  std::wstring base(envBuf, localLen);
  if (!isSafeAbsoluteDirPath(base)) return false;
  while (base.size() > 3U && (base.back() == L'\\' || base.back() == L'/')) base.pop_back();
  base += L"\\OpenFSN\\ofsl\\hardware_keystore";
  if (!ensureDirectoryRecursive(base)) return false;
  outDir = std::move(base);
  return true;
}

inline std::string deriveCngKeyName(
    const std::wstring& storageDir,
    const bool isCustomDir,
    const std::string& storageKeyId,
    const char* const principalId,
    const std::size_t principalLen,
    const char* const alias,
    const std::size_t aliasLen,
    const std::string& genTag) {
  std::string baseName = storageKeyId;
  if (isCustomDir) {
    std::string dirUtf8;
    wideToUtf8(storageDir.data(), storageDir.size(), dirUtf8);
    for (char& c : dirUtf8) if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
    static constexpr std::uint8_t kZero = 0U;
    ofsl::runtime::InternalSha256 sha;
    sha.update(reinterpret_cast<const std::uint8_t*>(dirUtf8.data()), dirUtf8.size());
    sha.update(&kZero, 1U);
    sha.update(reinterpret_cast<const std::uint8_t*>(principalId), principalLen);
    sha.update(&kZero, 1U);
    sha.update(reinterpret_cast<const std::uint8_t*>(alias), aliasLen);
    char hex[65]{};
    sha.finalHex(hex);
    baseName = std::string("ofsl-hwks-v1-") + hex;
  }
  return genTag.empty() ? baseName : (baseName + "-" + genTag);
}

inline std::wstring buildEntryPath(
    const std::wstring& dir,
    const std::string& aliasTag16,
    const std::string& storageKeyId,
    const char* const ext) {
  const std::string name = "a-" + aliasTag16 + "-" + storageKeyId + ext;
  std::wstring nameW;
  utf8ToWide(name.c_str(), name.size(), nameW);
  return dir + L"\\" + nameW;
}

inline std::wstring resolveDpapiBlobPath(
    const std::wstring& dir,
    const std::string& aliasTag16,
    const std::string& storageKeyId,
    const std::string& providerKeyName) {
  if (isSafeSingleFileName(providerKeyName)) {
    std::wstring nameW;
    if (utf8ToWide(providerKeyName.c_str(), providerKeyName.size(), nameW)) {
      return dir + L"\\" + nameW;
    }
  }
  return buildEntryPath(dir, aliasTag16, storageKeyId, ".key.bin");
}

inline bool readFileAll(const std::wstring& path, std::vector<std::uint8_t>& out, const std::size_t maxBytes) {
  out.clear();
  HANDLE h = CreateFileW(
      path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;
  BY_HANDLE_FILE_INFORMATION info{};
  if (!GetFileInformationByHandle(h, &info)
      || (info.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) != 0U) {
    CloseHandle(h);
    return false;
  }
  const std::uint64_t sz = (static_cast<std::uint64_t>(info.nFileSizeHigh) << 32U) | info.nFileSizeLow;
  if (sz == 0U || sz > maxBytes) { CloseHandle(h); return false; }
  out.resize(static_cast<std::size_t>(sz));
  std::size_t off = 0U;
  while (off < out.size()) {
    DWORD got = 0UL;
    if (!ReadFile(h, out.data() + off, static_cast<DWORD>(out.size() - off), &got, nullptr) || got == 0UL) {
      CloseHandle(h);
      out.clear();
      return false;
    }
    off += static_cast<std::size_t>(got);
  }
  CloseHandle(h);
  return true;
}

inline bool writeFileAtomic(const std::wstring& targetPath, const std::uint8_t* const data, const std::size_t len) {
  const std::wstring tmpPath = targetPath + L".tmp." + std::to_wstring(GetCurrentProcessId())
      + L"." + std::to_wstring(GetCurrentThreadId()) + L"."
      + std::to_wstring(tempFileSeq().fetch_add(1U, std::memory_order_relaxed));
  HANDLE h = CreateFileW(tmpPath.c_str(), GENERIC_WRITE, 0U, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;
  std::size_t off = 0U;
  while (off < len) {
    DWORD written = 0UL;
    if (!WriteFile(h, data + off, static_cast<DWORD>(len - off), &written, nullptr) || written == 0UL) {
      CloseHandle(h);
      DeleteFileW(tmpPath.c_str());
      return false;
    }
    off += static_cast<std::size_t>(written);
  }
  FlushFileBuffers(h);
  CloseHandle(h);
  for (int attempt = 0; attempt < 5; ++attempt) {
    if (MoveFileExW(tmpPath.c_str(), targetPath.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) return true;
    const DWORD err = GetLastError();
    if (err != ERROR_ACCESS_DENIED && err != ERROR_SHARING_VIOLATION) break;
    Sleep(1U);
  }
  DeleteFileW(tmpPath.c_str());
  return false;
}

inline bool hasPersistedAliasConflict(
    const std::wstring& dir,
    const std::string& aliasTag16,
    const char* const alias,
    const std::size_t aliasLen,
    const char* const principalId,
    const std::size_t principalLen) {
  const std::string patUtf8 = "a-" + aliasTag16 + "-*.meta.json";
  std::wstring patW;
  utf8ToWide(patUtf8.c_str(), patUtf8.size(), patW);
  WIN32_FIND_DATAW fd{};
  HANDLE hFind = FindFirstFileW((dir + L"\\" + patW).c_str(), &fd);
  if (hFind == INVALID_HANDLE_VALUE) return false;
  bool conflict = false;
  do {
    if ((fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0U) continue;
    std::vector<std::uint8_t> raw;
    detail::PersistedMetaRecord pm{};
    if (!readFileAll(dir + L"\\" + fd.cFileName, raw, 16'384U) || !detail::parsePersistedMeta(raw, pm)) continue;
    const bool sameA = (std::strlen(pm.meta.alias) == aliasLen)
        && ofsl::runtime::l0::ct_equal(pm.meta.alias, alias, aliasLen);
    const bool sameP = (std::strlen(pm.meta.principalId) == principalLen)
        && ofsl::runtime::l0::ct_equal(pm.meta.principalId, principalId, principalLen);
    if (sameA && !sameP) { conflict = true; break; }
  } while (FindNextFileW(hFind, &fd));
  FindClose(hFind);
  return conflict;
}

inline void deleteCngKeyBestEffort(const wchar_t* const provName, const std::wstring& keyNameW) noexcept {
  WinCryptoApis& api = winApis();
  if (!api.ncryptReady() || provName == nullptr || keyNameW.empty()) return;
  std::unique_lock<std::mutex> pcpLock(pcpHardwareMutex(), std::defer_lock);
  if (std::wcscmp(provName, kProviderPcp) == 0) pcpLock.lock();
  NcryptHandle hProv = 0U;
  if (api.openProvider(&hProv, provName, 0UL) != ERROR_SUCCESS || hProv == 0U) return;
  NcryptHandle hKey = 0U;
  if (api.openKey(hProv, &hKey, keyNameW.c_str(), 0UL, 0UL) == ERROR_SUCCESS && hKey != 0U) {
    if (api.deleteKey(hKey, 0UL) != ERROR_SUCCESS) api.freeObject(hKey);
  }
  api.freeObject(hProv);
}

inline void cleanupPersistedArtifactBestEffort(
    const std::wstring& dir,
    const std::string& aliasTag16,
    const std::string& storageKeyId,
    const detail::PersistedMetaRecord& pm) noexcept {
  const auto pk = pm.meta.providerKind;
  if (pk == static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_CNG_PCP)
      || pk == static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_CNG_KSP)) {
    std::wstring oldKeyW;
    if (!pm.providerKeyName.empty() && utf8ToWide(pm.providerKeyName.c_str(), pm.providerKeyName.size(), oldKeyW)) {
      deleteCngKeyBestEffort(
          pk == static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_CNG_PCP) ? kProviderPcp : kProviderKsp,
          oldKeyW);
    }
  } else if (pk == static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_DPAPI_FILE)) {
    const std::wstring oldBlob = resolveDpapiBlobPath(dir, aliasTag16, storageKeyId, pm.providerKeyName);
    DeleteFileW(oldBlob.c_str());
  }
}

inline bool createCngPersistedEcdsaP256(
    const std::wstring& keyNameW,
    std::int32_t& outProviderKind,
    std::int32_t& outProtectionLevel,
    bool& outHardwareBacked,
    std::string& outSpkiB64) noexcept {
  WinCryptoApis& api = winApis();
  if (!api.ncryptReady()) return false;

  const auto tryProv = [&](const wchar_t* const provName, const bool isPcp) noexcept -> bool {
    std::unique_lock<std::mutex> pcpLock(pcpHardwareMutex(), std::defer_lock);
    if (isPcp) pcpLock.lock();
    NcryptHandle hProv = 0U, hKey = 0U;
    if (api.openProvider(&hProv, provName, 0UL) != ERROR_SUCCESS || hProv == 0U) return false;
    if (api.createPersistedKey(hProv, &hKey, L"ECDSA_P256", keyNameW.c_str(), 0UL, kNcryptOverwriteKeyFlag) != ERROR_SUCCESS || hKey == 0U) {
      api.freeObject(hProv);
      return false;
    }
    DWORD usage = kNcryptAllowSigningFlag, exportPol = 0UL;
    static_cast<void>(api.setProperty(hKey, L"Key Usage", reinterpret_cast<PBYTE>(&usage), sizeof(usage), 0UL));
    static_cast<void>(api.setProperty(hKey, L"Export Policy", reinterpret_cast<PBYTE>(&exportPol), sizeof(exportPol), 0UL));
    if (api.finalizeKey(hKey, 0UL) != ERROR_SUCCESS) { api.freeObject(hKey); api.freeObject(hProv); return false; }
    std::uint8_t blob[128]{};
    DWORD blobLen = 0UL;
    const LONG expSt = api.exportKey(hKey, 0U, L"ECCPUBLICBLOB", nullptr, blob, sizeof(blob), &blobLen, 0UL);
    api.freeObject(hKey);
    api.freeObject(hProv);
    std::uint32_t magic = 0U, cbKey = 0U;
    if (expSt != ERROR_SUCCESS || blobLen < 72UL) { deleteCngKeyBestEffort(provName, keyNameW); return false; }
    std::memcpy(&magic, blob, 4U);
    std::memcpy(&cbKey, blob + 4U, 4U);
    if (magic != kBcryptEcdsaPublicP256Magic || cbKey != 32U || !detail::encodeEccP256XyToSpkiBase64(blob + 8U, outSpkiB64)) {
      deleteCngKeyBestEffort(provName, keyNameW);
      return false;
    }
    return true;
  };

  if (tryProv(kProviderPcp, true)) {
    outProviderKind = static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_CNG_PCP);
    outProtectionLevel = OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_TPM_OR_TEE;
    outHardwareBacked = true;
    return true;
  }
  if (tryProv(kProviderKsp, false)) {
    outProviderKind = static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_CNG_KSP);
    outProtectionLevel = OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_OS_KEYSTORE;
    outHardwareBacked = false;
    return true;
  }
  return false;
}

inline void computeDpapiEntropy(const std::string& storageKeyId, std::uint8_t outEntropy[32]) noexcept {
  static constexpr char kDomain[] = "ofsl-hwks-dpapi-v1";
  ofsl::runtime::InternalSha256 sha;
  sha.update(reinterpret_cast<const std::uint8_t*>(kDomain), sizeof(kDomain));
  sha.update(reinterpret_cast<const std::uint8_t*>(storageKeyId.data()), storageKeyId.size());
  sha.final(outEntropy);
}

inline bool createDpapiPersistedEd25519(
    const std::wstring& blobPath,
    const std::string& storageKeyId,
    std::string& outSpkiB64) noexcept {
  WinCryptoApis& api = winApis();
  if (!api.dpapiReady()) return false;
  bool ok = false;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    Botan::secure_vector<std::uint8_t> seed(32U);
    if (ofsn_random_fill(seed.data(), 32ULL) != OFSN_OK) return;
    Botan::ChaCha_RNG rng(seed);
    Botan::secure_scrub_memory(seed.data(), seed.size());
    Botan::Ed25519_PrivateKey priv(rng);
    rng.clear();
    const auto spki = Botan::X509::BER_encode(*priv.public_key());
    outSpkiB64 = Botan::base64_encode(spki.data(), spki.size());

    Botan::secure_vector<std::uint8_t> pkcs8 = Botan::PKCS8::BER_encode(priv);
    std::uint8_t entropy[32]{};
    computeDpapiEntropy(storageKeyId, entropy);
    WinDataBlob inBlob{static_cast<DWORD>(pkcs8.size()), pkcs8.data()};
    WinDataBlob entBlob{sizeof(entropy), entropy};
    WinDataBlob outBlob{};
    const BOOL encOk = api.protectData(&inBlob, L"ofsl-hwks-ed25519-v1", &entBlob, nullptr, nullptr, kCryptProtectUiForbidden, &outBlob);
    Botan::secure_scrub_memory(pkcs8.data(), pkcs8.size());
    ofsl::runtime::l0::secure_zero(pkcs8.data(), pkcs8.size());
    ofsl::runtime::l0::secure_zero(entropy, sizeof(entropy));
    if (!encOk || outBlob.pbData == nullptr || outBlob.cbData == 0UL) {
      if (outBlob.pbData != nullptr) LocalFree(outBlob.pbData);
      return;
    }
    ok = writeFileAtomic(blobPath, outBlob.pbData, static_cast<std::size_t>(outBlob.cbData));
    ofsl::runtime::l0::secure_zero(outBlob.pbData, outBlob.cbData);
    LocalFree(outBlob.pbData);
  });
  return exSt == OFSN_OK && ok;
}

inline ofsn_status_t signWithCngEcdsaP256(
    const bool isPcp,
    const std::wstring& cngKeyNameW,
    const std::uint8_t* const payload,
    const std::size_t payloadLen,
    std::uint8_t* const outSig,
    const std::size_t outSigCap,
    std::size_t* const outSigLen) noexcept {
  WinCryptoApis& api = winApis();
  if (!api.ncryptReady()) return OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
  std::uint8_t digest[32]{};
  ofsl::runtime::InternalSha256 sha;
  if (payload != nullptr && payloadLen > 0U) sha.update(payload, payloadLen);
  sha.final(digest);

  std::uint8_t p1363[64]{};
  DWORD sigLen = 0UL;
  LONG signSt = ERROR_INVALID_FUNCTION;
  {
    std::unique_lock<std::mutex> pcpLock(pcpHardwareMutex(), std::defer_lock);
    if (isPcp) pcpLock.lock();
    NcryptHandle hProv = 0U, hKey = 0U;
    if (api.openProvider(&hProv, isPcp ? kProviderPcp : kProviderKsp, 0UL) == ERROR_SUCCESS && hProv != 0U) {
      if (api.openKey(hProv, &hKey, cngKeyNameW.c_str(), 0UL, 0UL) == ERROR_SUCCESS && hKey != 0U) {
        signSt = api.signHash(hKey, nullptr, digest, sizeof(digest), p1363, sizeof(p1363), &sigLen, 0UL);
        api.freeObject(hKey);
      }
      api.freeObject(hProv);
    }
  }
  ofsl::runtime::l0::secure_zero(digest, sizeof(digest));
  if (signSt != ERROR_SUCCESS || sigLen != 64UL) {
    ofsl::runtime::l0::secure_zero(p1363, sizeof(p1363));
    return OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
  }
  const bool derOk = detail::encodeP1363ToAsn1Der(p1363, outSig, outSigCap, outSigLen);
  ofsl::runtime::l0::secure_zero(p1363, sizeof(p1363));
  return derOk ? OFSN_OK : OFSN_ERR_BUFFER_TOO_SMALL;
}

inline ofsn_status_t signWithDpapiEd25519(
    const std::wstring& blobPath,
    const std::string& storageKeyId,
    const std::uint8_t* const payload,
    const std::size_t payloadLen,
    std::uint8_t* const outSig,
    const std::size_t outSigCap,
    std::size_t* const outSigLen) noexcept {
  WinCryptoApis& api = winApis();
  std::vector<std::uint8_t> cipher;
  if (!api.dpapiReady() || !readFileAll(blobPath, cipher, 65'536U)) {
    return OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
  }
  std::uint8_t entropy[32]{};
  computeDpapiEntropy(storageKeyId, entropy);
  WinDataBlob inBlob{static_cast<DWORD>(cipher.size()), cipher.data()};
  WinDataBlob entBlob{sizeof(entropy), entropy};
  WinDataBlob plainBlob{};
  const BOOL decOk = api.unprotectData(&inBlob, nullptr, &entBlob, nullptr, nullptr, kCryptProtectUiForbidden, &plainBlob);
  ofsl::runtime::l0::secure_zero(entropy, sizeof(entropy));
  if (!decOk || plainBlob.pbData == nullptr || plainBlob.cbData == 0UL) {
    if (plainBlob.pbData != nullptr) {
      ofsl::runtime::l0::secure_zero(plainBlob.pbData, plainBlob.cbData);
      LocalFree(plainBlob.pbData);
    }
    return OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
  }
  bool signedOk = false;
  const ofsn_status_t signEx = ofsl::runtime::invokeWithExceptionStatus([&]() {
    Botan::secure_vector<std::uint8_t> seed(32U);
    if (ofsn_random_fill(seed.data(), 32ULL) != OFSN_OK) return;
    Botan::ChaCha_RNG rng(seed);
    Botan::secure_scrub_memory(seed.data(), seed.size());
    Botan::DataSource_Memory ds(plainBlob.pbData, static_cast<std::size_t>(plainBlob.cbData));
    const std::unique_ptr<Botan::Private_Key> priv = Botan::PKCS8::load_key(ds);
    if (!priv) return;
    static constexpr std::uint8_t kEmpty = 0U;
    const std::uint8_t* const msgPtr = (payload != nullptr && payloadLen > 0U) ? payload : &kEmpty;
    Botan::PK_Signer signer(*priv, rng, "Pure", Botan::Signature_Format::Standard);
    const auto sig = signer.sign_message(msgPtr, payloadLen, rng);
    rng.clear();
    if (sig.size() != 64U || sig.size() > outSigCap) return;
    std::memcpy(outSig, sig.data(), sig.size());
    *outSigLen = sig.size();
    signedOk = true;
  });
  Botan::secure_scrub_memory(plainBlob.pbData, static_cast<std::size_t>(plainBlob.cbData));
  ofsl::runtime::l0::secure_zero(plainBlob.pbData, static_cast<std::size_t>(plainBlob.cbData));
  LocalFree(plainBlob.pbData);
  return (signEx == OFSN_OK && signedOk) ? OFSN_OK : OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
}

}  // namespace ofsl::pal::hardware_keystore::win_detail

#endif  // defined(_WIN32)
#endif  // OFSL_PAL_HARDWARE_KEYSTORE_WINDOWS_CNG_HPP
