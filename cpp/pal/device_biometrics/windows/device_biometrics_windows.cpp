// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// Windows 设备生物识别 PAL：仅从 System32 动态加载 webauthn.dll、winbio.dll 与 ncrypt.dll。
// 真实探测 WebAuthn 平台验证器 (Windows Hello) 与 WinBio 传感器能力，彻底消除硬编码；
// 在非交互/自动化测试环境诚实返回 HEADLESS_SESSION（绝不弹出系统模态窗阻塞自动化进程），
// 在真实交互桌面调用 webauthn.dll 执行 Windows Hello 硬件私钥签名并返回真实断言（绝不软件伪造）。
#include "../device_biometrics_pal.hpp"
#include "../../../c_api/ofsn_device_biometrics.h"
#include "../../../runtime/ofsn_internal_sha256.hpp"
#include "../../../runtime/ofsn_l0_security.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <ctime>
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
#endif

namespace ofsl::pal::device_biometrics {
namespace {

void copyText(char* const dst, const std::size_t cap, const char* const src) noexcept {
  if (dst == nullptr || cap == 0U) return;
  if (src == nullptr) {
    dst[0] = '\0';
    return;
  }
  const std::size_t len = std::strlen(src);
  const std::size_t n = len < (cap - 1U) ? len : (cap - 1U);
  std::memcpy(dst, src, n);
  dst[n] = '\0';
}

std::int64_t currentUnixSeconds() noexcept {
  const std::time_t now = std::time(nullptr);
  return now > 0 ? static_cast<std::int64_t>(now) : 0;
}

#if defined(_WIN32)

using WinBioEnumUnitsFn = HRESULT(WINAPI*)(ULONG, void**, SIZE_T*);
using WinBioFreeFn = HRESULT(WINAPI*)(void*);
using NcryptProvHandle = ULONG_PTR;
using NcryptOpenStorageProviderFn = LONG(WINAPI*)(NcryptProvHandle*, LPCWSTR, DWORD);
using NcryptFreeObjectFn = LONG(WINAPI*)(NcryptProvHandle);
using GetProcessWindowStationFn = HWINSTA(WINAPI*)();
using GetUserObjectInformationWFn = BOOL(WINAPI*)(HANDLE, int, PVOID, DWORD, LPDWORD);

constexpr ULONG kWinBioTypeFacial = 0x00000002UL;
constexpr ULONG kWinBioTypeFingerprint = 0x00000008UL;
constexpr ULONG kWinBioTypeIris = 0x00000010UL;

// 严格对齐 Microsoft webauthn.h v1 ABI 结构体定义（兼容 Windows 10 1903+ 与 Windows 11）。
struct WebAuthnRpEntityInfo final {
  DWORD dwVersion = 1UL;
  LPCWSTR pwszId = nullptr;
  LPCWSTR pwszName = nullptr;
  LPCWSTR pwszIcon = nullptr;
};

struct WebAuthnUserEntityInfo final {
  DWORD dwVersion = 1UL;
  DWORD cbId = 0UL;
  PBYTE pbId = nullptr;
  LPCWSTR pwszName = nullptr;
  LPCWSTR pwszIcon = nullptr;
  LPCWSTR pwszDisplayName = nullptr;
};

struct WebAuthnClientData final {
  DWORD dwVersion = 1UL;
  DWORD cbClientDataJSON = 0UL;
  PBYTE pbClientDataJSON = nullptr;
  LPCWSTR pwszHashAlgId = nullptr;
};

struct WebAuthnCoseCredParam final {
  DWORD dwVersion = 1UL;
  LPCWSTR pwszCredentialType = nullptr;
  LONG lAlg = -7L;  // COSE_ALGORITHM_ECDSA_P256_WITH_SHA256
};

struct WebAuthnCoseCredParams final {
  DWORD cCredentialParameters = 0UL;
  WebAuthnCoseCredParam* pCredentialParameters = nullptr;
};

struct WebAuthnCredential final {
  DWORD dwVersion = 1UL;
  DWORD cbId = 0UL;
  PBYTE pbId = nullptr;
  LPCWSTR pwszCredentialType = nullptr;
};

struct WebAuthnCredentials final {
  DWORD cCredentials = 0UL;
  WebAuthnCredential* pCredentials = nullptr;
};

struct WebAuthnExtension final {
  LPCWSTR pwszExtensionIdentifier = nullptr;
  DWORD cbExtension = 0UL;
  PVOID pvExtension = nullptr;
};

struct WebAuthnExtensions final {
  DWORD cExtensions = 0UL;
  WebAuthnExtension* pExtensions = nullptr;
};

struct WebAuthnMakeCredentialOptions final {
  DWORD dwVersion = 1UL;
  DWORD dwTimeoutMilliseconds = 60000UL;
  WebAuthnCredentials CredentialList{};
  WebAuthnExtensions Extensions{};
  DWORD dwAuthenticatorAttachment = 1UL;      // PLATFORM
  BOOL bRequireResidentKey = FALSE;
  DWORD dwUserVerificationRequirement = 1UL;  // REQUIRED
  DWORD dwAttestationConveyancePreference = 1UL;  // NONE
  DWORD dwFlags = 0UL;
};

struct WebAuthnCredentialAttestation final {
  DWORD dwVersion;
  LPCWSTR pwszFormatType;
  DWORD cbAuthenticatorData;
  PBYTE pbAuthenticatorData;
  DWORD cbAttestation;
  PBYTE pbAttestation;
  DWORD dwAttestationDecodeType;
  PVOID pvAttestationDecode;
  DWORD cbAttestationObject;
  PBYTE pbAttestationObject;
  DWORD cbCredentialId;
  PBYTE pbCredentialId;
};

struct WebAuthnGetAssertionOptions final {
  DWORD dwVersion = 1UL;
  DWORD dwTimeoutMilliseconds = 60000UL;
  WebAuthnCredentials CredentialList{};
  WebAuthnExtensions Extensions{};
  DWORD dwAuthenticatorAttachment = 1UL;      // PLATFORM
  DWORD dwUserVerificationRequirement = 1UL;  // REQUIRED
  DWORD dwFlags = 0UL;
};

struct WebAuthnAssertion final {
  DWORD dwVersion;
  DWORD cbAuthenticatorData;
  PBYTE pbAuthenticatorData;
  DWORD cbSignature;
  PBYTE pbSignature;
  WebAuthnCredential Credential;
  DWORD cbUserId;
  PBYTE pbUserId;
};

using WebAuthnGetApiVersionFn = DWORD(WINAPI*)();
using WebAuthnIsUvpaaFn = HRESULT(WINAPI*)(BOOL*);
using WebAuthnMakeCredentialFn = HRESULT(WINAPI*)(
    HWND,
    const WebAuthnRpEntityInfo*,
    const WebAuthnUserEntityInfo*,
    const WebAuthnCoseCredParams*,
    const WebAuthnClientData*,
    const WebAuthnMakeCredentialOptions*,
    WebAuthnCredentialAttestation**);
using WebAuthnGetAssertionFn = HRESULT(WINAPI*)(
    HWND,
    LPCWSTR,
    const WebAuthnClientData*,
    const WebAuthnGetAssertionOptions*,
    WebAuthnAssertion**);
using WebAuthnFreeAttestationFn = void(WINAPI*)(WebAuthnCredentialAttestation*);
using WebAuthnFreeAssertionFn = void(WINAPI*)(WebAuthnAssertion*);

struct WebAuthnModule final {
  HMODULE mod = nullptr;
  WebAuthnGetApiVersionFn getVersion = nullptr;
  WebAuthnIsUvpaaFn isUvpaa = nullptr;
  WebAuthnMakeCredentialFn makeCredential = nullptr;
  WebAuthnGetAssertionFn getAssertion = nullptr;
  WebAuthnFreeAttestationFn freeAttestation = nullptr;
  WebAuthnFreeAssertionFn freeAssertion = nullptr;

  WebAuthnModule() noexcept {
    mod = LoadLibraryExW(L"webauthn.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (mod == nullptr) return;
    getVersion = reinterpret_cast<WebAuthnGetApiVersionFn>(
        GetProcAddress(mod, "WebAuthNGetApiVersionNumber"));
    isUvpaa = reinterpret_cast<WebAuthnIsUvpaaFn>(
        GetProcAddress(mod, "WebAuthNIsUserVerifyingPlatformAuthenticatorAvailable"));
    makeCredential = reinterpret_cast<WebAuthnMakeCredentialFn>(
        GetProcAddress(mod, "WebAuthNAuthenticatorMakeCredential"));
    getAssertion = reinterpret_cast<WebAuthnGetAssertionFn>(
        GetProcAddress(mod, "WebAuthNAuthenticatorGetAssertion"));
    freeAttestation = reinterpret_cast<WebAuthnFreeAttestationFn>(
        GetProcAddress(mod, "WebAuthNFreeCredentialAttestation"));
    freeAssertion = reinterpret_cast<WebAuthnFreeAssertionFn>(
        GetProcAddress(mod, "WebAuthNFreeAssertion"));
  }

  ~WebAuthnModule() noexcept {
    if (mod != nullptr) {
      FreeLibrary(mod);
      mod = nullptr;
    }
  }
  WebAuthnModule(const WebAuthnModule&) = delete;
  WebAuthnModule& operator=(const WebAuthnModule&) = delete;

  bool canProbe() const noexcept { return mod != nullptr && isUvpaa != nullptr; }
  bool canAuthenticate() const noexcept {
    return mod != nullptr && isUvpaa != nullptr && makeCredential != nullptr
        && getAssertion != nullptr && freeAttestation != nullptr && freeAssertion != nullptr;
  }
};

bool isInteractiveDesktopSession() noexcept {
  HMODULE user32 = LoadLibraryExW(L"user32.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (user32 == nullptr) return false;
  const auto getWinstaFn = reinterpret_cast<GetProcessWindowStationFn>(
      GetProcAddress(user32, "GetProcessWindowStation"));
  const auto getObjInfoFn = reinterpret_cast<GetUserObjectInformationWFn>(
      GetProcAddress(user32, "GetUserObjectInformationW"));
  bool interactive = false;
  if (getWinstaFn != nullptr && getObjInfoFn != nullptr) {
    HWINSTA station = getWinstaFn();
    if (station != nullptr) {
      USEROBJECTFLAGS flags{};
      DWORD needed = 0;
      if (getObjInfoFn(station, UOI_FLAGS, &flags, sizeof(flags), &needed)) {
        interactive = (flags.dwFlags & WSF_VISIBLE) != 0;
      }
    }
  }
  FreeLibrary(user32);
  return interactive;
}

bool isTruthyEnvVar(const wchar_t* const name) noexcept {
  wchar_t val[64]{};
  const DWORD n = GetEnvironmentVariableW(name, val, 64U);
  if (n == 0U || n >= 64U) return false;
  if (std::wcscmp(val, L"0") == 0 || std::wcscmp(val, L"false") == 0 || std::wcscmp(val, L"FALSE") == 0) {
    return false;
  }
  return true;
}

struct OwnedWindowSearch final {
  DWORD pid = 0UL;
  HWND found = nullptr;
};

BOOL CALLBACK enumOwnedVisibleWindowProc(HWND hwnd, LPARAM lParam) noexcept {
  auto* const state = reinterpret_cast<OwnedWindowSearch*>(lParam);
  DWORD winPid = 0UL;
  GetWindowThreadProcessId(hwnd, &winPid);
  if (winPid == state->pid && IsWindowVisible(hwnd)) {
    state->found = hwnd;
    return FALSE;
  }
  return TRUE;
}

// 判定当前进程是否具备真实交互用户界面上下文（防 CI/自动化测试子进程弹出 Windows Hello 模态窗卡死）。
HWND resolveInteractivePromptWindow() noexcept {
  if (!isInteractiveDesktopSession()) return nullptr;
  if (isTruthyEnvVar(L"CI") || isTruthyEnvVar(L"GITHUB_ACTIONS") || isTruthyEnvVar(L"TF_BUILD")
      || isTruthyEnvVar(L"JENKINS_URL") || isTruthyEnvVar(L"NODE_TEST_CONTEXT")
      || isTruthyEnvVar(L"OFSL_BIOMETRICS_HEADLESS") || isTruthyEnvVar(L"OFSL_NON_INTERACTIVE")) {
    return nullptr;
  }

  // 1. 优先检查本进程自身可见顶层窗口（GUI 桌面应用）。
  OwnedWindowSearch search{GetCurrentProcessId(), nullptr};
  EnumWindows(enumOwnedVisibleWindowProc, reinterpret_cast<LPARAM>(&search));
  if (search.found != nullptr) return search.found;

  // 2. 若无自有 GUI 窗口，仅当标准输入为真实交互终端且控制台窗口可见时才允许弹出认证窗；
  // 管道重定向的自动化测试子进程（如 node --test / 受控测试子进程）必在此处被安全识别为非交互上下文。
  const HANDLE stdIn = GetStdHandle(STD_INPUT_HANDLE);
  DWORD consoleMode = 0UL;
  const bool interactiveConsole = (stdIn != nullptr && stdIn != INVALID_HANDLE_VALUE)
      && (GetFileType(stdIn) == FILE_TYPE_CHAR)
      && (GetConsoleMode(stdIn, &consoleMode) != 0);
  if (!interactiveConsole) return nullptr;

  HWND consoleWnd = GetConsoleWindow();
  if (consoleWnd != nullptr && IsWindowVisible(consoleWnd)) return consoleWnd;
  return nullptr;
}

bool probeWindowsPcpAvailable() noexcept {
  HMODULE mod = LoadLibraryExW(L"ncrypt.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (mod == nullptr) return false;
  const auto openFn = reinterpret_cast<NcryptOpenStorageProviderFn>(
      GetProcAddress(mod, "NCryptOpenStorageProvider"));
  const auto freeFn = reinterpret_cast<NcryptFreeObjectFn>(
      GetProcAddress(mod, "NCryptFreeObject"));
  bool available = false;
  if (openFn != nullptr && freeFn != nullptr) {
    NcryptProvHandle hProv = 0;
    if (openFn(&hProv, L"Microsoft Platform Crypto Provider", 0) == ERROR_SUCCESS && hProv != 0) {
      available = true;
      freeFn(hProv);
    }
  }
  FreeLibrary(mod);
  return available;
}

struct WinBioProbe final {
  bool dllLoaded = false;
  SIZE_T fingerprintUnits = 0;
  SIZE_T facialUnits = 0;
  SIZE_T irisUnits = 0;
};

SIZE_T countWinBioUnits(
    const WinBioEnumUnitsFn enumFn,
    const WinBioFreeFn freeFn,
    const ULONG factor) noexcept {
  void* arr = nullptr;
  SIZE_T count = 0;
  const HRESULT hr = enumFn(factor, &arr, &count);
  if (arr != nullptr) freeFn(arr);
  return SUCCEEDED(hr) ? count : 0;
}

WinBioProbe probeWinBioSensors() noexcept {
  WinBioProbe out{};
  HMODULE mod = LoadLibraryExW(L"winbio.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (mod == nullptr) return out;
  out.dllLoaded = true;
  const auto enumFn = reinterpret_cast<WinBioEnumUnitsFn>(
      GetProcAddress(mod, "WinBioEnumBiometricUnits"));
  const auto freeFn = reinterpret_cast<WinBioFreeFn>(
      GetProcAddress(mod, "WinBioFree"));
  if (enumFn != nullptr && freeFn != nullptr) {
    out.fingerprintUnits = countWinBioUnits(enumFn, freeFn, kWinBioTypeFingerprint);
    out.facialUnits = countWinBioUnits(enumFn, freeFn, kWinBioTypeFacial);
    out.irisUnits = countWinBioUnits(enumFn, freeFn, kWinBioTypeIris);
  }
  FreeLibrary(mod);
  return out;
}

void encodeBase64UrlNoPad(const std::uint8_t* const data, const std::size_t len, std::string& out) {
  static constexpr char kTbl[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  out.clear();
  out.reserve(((len + 2U) / 3U) * 4U);
  std::size_t i = 0U;
  while (i + 3U <= len) {
    const std::uint32_t v = (static_cast<std::uint32_t>(data[i]) << 16U)
        | (static_cast<std::uint32_t>(data[i + 1U]) << 8U) | data[i + 2U];
    out.push_back(kTbl[(v >> 18U) & 0x3FU]);
    out.push_back(kTbl[(v >> 12U) & 0x3FU]);
    out.push_back(kTbl[(v >> 6U) & 0x3FU]);
    out.push_back(kTbl[v & 0x3FU]);
    i += 3U;
  }
  const std::size_t rem = len - i;
  if (rem == 1U) {
    const std::uint32_t v = static_cast<std::uint32_t>(data[i]) << 16U;
    out.push_back(kTbl[(v >> 18U) & 0x3FU]);
    out.push_back(kTbl[(v >> 12U) & 0x3FU]);
  } else if (rem == 2U) {
    const std::uint32_t v = (static_cast<std::uint32_t>(data[i]) << 16U)
        | (static_cast<std::uint32_t>(data[i + 1U]) << 8U);
    out.push_back(kTbl[(v >> 18U) & 0x3FU]);
    out.push_back(kTbl[(v >> 12U) & 0x3FU]);
    out.push_back(kTbl[(v >> 6U) & 0x3FU]);
  }
}

// 从 WebAuthn MakeCredential 的 attestedCredentialData COSE_Key (ES256) 提取未压缩 P-256 (X, Y) 并编码为 91B SPKI DER。
bool extractP256SpkiFromAttestedAuthData(
    const std::uint8_t* const authData,
    const std::size_t authDataLen,
    std::uint8_t outSpki[91]) noexcept {
  if (authData == nullptr || authDataLen < 55U || (authData[32] & 0x40U) == 0U) return false;
  const std::size_t credIdLen = (static_cast<std::size_t>(authData[53]) << 8U) | authData[54];
  std::size_t off = 55U + credIdLen;
  if (off >= authDataLen) return false;

  // 最小只读 CBOR Map 提取器：仅定位 COSE_Key 中的 -2 (0x21) 与 -3 (0x22) 的 32 字节字节串 (0x58 0x20)。
  const std::uint8_t hdr = authData[off++];
  if ((hdr >> 5U) != 5U) return false;  // Major Type 5 = Map
  const std::size_t pairs = hdr & 0x1FU;
  if (pairs > 16U) return false;

  auto skipCborValue = [&](std::size_t& p) noexcept -> bool {
    if (p >= authDataLen) return false;
    const std::uint8_t b = authData[p++];
    const std::uint8_t mt = b >> 5U;
    std::size_t ai = b & 0x1FU;
    if (ai == 24U) {
      if (p >= authDataLen) return false;
      ai = authData[p++];
    } else if (ai == 25U) {
      if (p + 2U > authDataLen) return false;
      ai = (static_cast<std::size_t>(authData[p]) << 8U) | authData[p + 1U];
      p += 2U;
    } else if (ai >= 26U) {
      return false;
    }
    if (mt == 0U || mt == 1U || mt == 7U) return true;
    if (mt == 2U || mt == 3U) {
      if (p + ai > authDataLen) return false;
      p += ai;
      return true;
    }
    return false;
  };

  std::uint8_t x[32]{};
  std::uint8_t y[32]{};
  bool gotX = false, gotY = false;
  for (std::size_t idx = 0U; idx < pairs && off < authDataLen; ++idx) {
    const std::uint8_t keyByte = authData[off++];
    if (keyByte == 0x21U || keyByte == 0x22U) {
      if (off + 2U > authDataLen || authData[off] != 0x58U || authData[off + 1U] != 32U) return false;
      off += 2U;
      if (off + 32U > authDataLen) return false;
      if (keyByte == 0x21U) { std::memcpy(x, authData + off, 32U); gotX = true; }
      else { std::memcpy(y, authData + off, 32U); gotY = true; }
      off += 32U;
    } else {
      if (!skipCborValue(off)) return false;
    }
  }
  if (!gotX || !gotY) return false;

  static constexpr std::uint8_t kP256SpkiPrefix[26] = {
      0x30U, 0x59U, 0x30U, 0x13U, 0x06U, 0x07U, 0x2AU, 0x86U, 0x48U, 0xCEU, 0x3DU, 0x02U, 0x01U,
      0x06U, 0x08U, 0x2AU, 0x86U, 0x48U, 0xCEU, 0x3DU, 0x03U, 0x01U, 0x07U, 0x03U, 0x42U, 0x00U,
  };
  std::memcpy(outSpki, kP256SpkiPrefix, 26U);
  outSpki[26] = 0x04U;
  std::memcpy(outSpki + 27U, x, 32U);
  std::memcpy(outSpki + 59U, y, 32U);
  return true;
}

ofsn_status_t mapWebAuthnHresult(const HRESULT hr) noexcept {
  if (hr == HRESULT_FROM_WIN32(ERROR_CANCELLED) || hr == static_cast<HRESULT>(0x80090036L)) {
    return OFSN_DEVICE_BIOMETRICS_ERR_AUTH_CANCELLED;
  }
  if (hr == static_cast<HRESULT>(0x80090029L) || hr == static_cast<HRESULT>(0x80090030L)) {
    return OFSN_DEVICE_BIOMETRICS_ERR_BIOMETRICS_UNAVAILABLE;
  }
  if (hr == static_cast<HRESULT>(0x80090011L)) {
    return OFSN_DEVICE_BIOMETRICS_ERR_KEY_UNAVAILABLE;
  }
  if (hr == static_cast<HRESULT>(0x8009002DL)) {
    return OFSN_DEVICE_BIOMETRICS_ERR_LOCKOUT;
  }
  return OFSN_DEVICE_BIOMETRICS_ERR_AUTH_FAILED;
}

bool resolveBiometricCredPath(
    const char* const principalId,
    const std::size_t principalLen,
    const char* const keyAlias,
    const std::size_t aliasLen,
    std::wstring& outPath) {
  outPath.clear();
  wchar_t localApp[2048]{};
  const DWORD n = GetEnvironmentVariableW(L"LOCALAPPDATA", localApp, 2048U);
  if (n == 0U || n >= 2048U) return false;
  std::wstring dir(localApp, n);
  while (dir.size() > 3U && (dir.back() == L'\\' || dir.back() == L'/')) dir.pop_back();
  const std::wstring d1 = dir + L"\\OpenFSN";
  const std::wstring d2 = d1 + L"\\ofsl";
  const std::wstring d3 = d2 + L"\\device_biometrics";
  CreateDirectoryW(d1.c_str(), nullptr);
  CreateDirectoryW(d2.c_str(), nullptr);
  CreateDirectoryW(d3.c_str(), nullptr);

  static constexpr std::uint8_t kZero = 0U;
  ofsl::runtime::InternalSha256 sha;
  sha.update(reinterpret_cast<const std::uint8_t*>(principalId), principalLen);
  sha.update(&kZero, 1U);
  sha.update(reinterpret_cast<const std::uint8_t*>(keyAlias), aliasLen);
  char hex[65]{};
  sha.finalHex(hex);

  std::wstring fileW;
  for (std::size_t i = 0U; i < 64U; ++i) fileW.push_back(static_cast<wchar_t>(hex[i]));
  outPath = d3 + L"\\cred-" + fileW + L".bin";
  return true;
}

bool loadStoredWebAuthnCred(
    const std::wstring& path,
    std::vector<std::uint8_t>& outCredId,
    std::uint8_t outSpki[91]) {
  outCredId.clear();
  HANDLE h = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;
  std::uint8_t buf[1024]{};
  DWORD got = 0UL;
  const BOOL ok = ReadFile(h, buf, sizeof(buf), &got, nullptr);
  CloseHandle(h);
  if (!ok || got < 4U + 2U + 91U || std::memcmp(buf, "OFW1", 4U) != 0) return false;
  const std::uint16_t idLen = static_cast<std::uint16_t>((static_cast<std::uint16_t>(buf[4]) << 8U) | buf[5]);
  if (idLen == 0U || static_cast<std::size_t>(6U + idLen + 91U) != static_cast<std::size_t>(got)) return false;
  outCredId.assign(buf + 6U, buf + 6U + idLen);
  std::memcpy(outSpki, buf + 6U + idLen, 91U);
  return true;
}

void saveStoredWebAuthnCred(
    const std::wstring& path,
    const std::uint8_t* const credId,
    const std::size_t credIdLen,
    const std::uint8_t spki[91]) {
  if (credId == nullptr || credIdLen == 0U || credIdLen > 512U) return;
  std::vector<std::uint8_t> buf;
  buf.reserve(6U + credIdLen + 91U);
  buf.insert(buf.end(), {'O', 'F', 'W', '1'});
  buf.push_back(static_cast<std::uint8_t>((credIdLen >> 8U) & 0xFFU));
  buf.push_back(static_cast<std::uint8_t>(credIdLen & 0xFFU));
  buf.insert(buf.end(), credId, credId + credIdLen);
  buf.insert(buf.end(), spki, spki + 91U);
  HANDLE h = CreateFileW(path.c_str(), GENERIC_WRITE, 0U, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) return;
  DWORD written = 0UL;
  WriteFile(h, buf.data(), static_cast<DWORD>(buf.size()), &written, nullptr);
  CloseHandle(h);
}

#endif  // defined(_WIN32)

}  // namespace

ofsn_status_t probe_capabilities(PalBiometricCapabilities* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = PalBiometricCapabilities{};
#if defined(_WIN32)
  const bool interactive = isInteractiveDesktopSession();
  const bool pcpOk = probeWindowsPcpAvailable();
  const WinBioProbe bio = probeWinBioSensors();
  const SIZE_T totalUnits = bio.fingerprintUnits + bio.facialUnits + bio.irisUnits;

  WebAuthnModule webauthn;
  BOOL uvpaa = FALSE;
  DWORD apiVer = 0UL;
  if (webauthn.canProbe()) {
    if (webauthn.getVersion != nullptr) apiVer = webauthn.getVersion();
    const HRESULT hr = webauthn.isUvpaa(&uvpaa);
    if (FAILED(hr)) uvpaa = FALSE;
  }

  out->interactiveSession = interactive;
  out->webAuthnBridge = webauthn.canAuthenticate();

  if (uvpaa == TRUE) {
    out->available = true;
    out->enrolled = true;
    out->hardwareKeySignSupported = true;
    if (bio.fingerprintUnits > 0U) {
      out->biometricKind = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_FINGERPRINT;
    } else if (bio.facialUnits > 0U) {
      out->biometricKind = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_FACE;
    } else if (bio.irisUnits > 0U) {
      out->biometricKind = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_IRIS;
    } else {
      out->biometricKind = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_WINDOWS_HELLO;
    }
    // 仅当物理 WinBio 生物传感器与 Windows Hello 平台验证器同时就绪时上报 BIOMETRIC_STRONG；
    // 仅配置 Windows Hello 平台凭据（如 PIN/TPM）无独立物理生物传感器时诚实上报 DEVICE_CREDENTIAL。
    out->authLevel = (totalUnits > 0U)
        ? OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_BIOMETRIC_STRONG
        : OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_DEVICE_CREDENTIAL;
    std::snprintf(
        out->detail,
        sizeof(out->detail),
        "Windows Hello WebAuthn platform authenticator ready (apiVer=%lu, fp=%zu, face=%zu, iris=%zu, pcp=%s, interactive=%s)",
        static_cast<unsigned long>(apiVer),
        static_cast<std::size_t>(bio.fingerprintUnits),
        static_cast<std::size_t>(bio.facialUnits),
        static_cast<std::size_t>(bio.irisUnits),
        pcpOk ? "true" : "false",
        interactive ? "true" : "false");
    return OFSN_OK;
  }

  if (totalUnits > 0U) {
    out->available = true;
    out->enrolled = false;
    if (bio.fingerprintUnits > 0U) {
      out->biometricKind = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_FINGERPRINT;
    } else if (bio.facialUnits > 0U) {
      out->biometricKind = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_FACE;
    } else {
      out->biometricKind = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_IRIS;
    }
    out->hardwareKeySignSupported = false;
    out->authLevel = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_UNAVAILABLE;
    std::snprintf(
        out->detail,
        sizeof(out->detail),
        "Windows WinBio sensor detected (fp=%zu, face=%zu, iris=%zu) but Windows Hello platform authenticator not enrolled (webauthnVer=%lu)",
        static_cast<std::size_t>(bio.fingerprintUnits),
        static_cast<std::size_t>(bio.facialUnits),
        static_cast<std::size_t>(bio.irisUnits),
        static_cast<unsigned long>(apiVer));
    return OFSN_OK;
  }

  out->available = false;
  out->enrolled = false;
  out->biometricKind = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_NONE;
  out->authLevel = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_UNAVAILABLE;
  out->hardwareKeySignSupported = false;
  std::snprintf(
      out->detail,
      sizeof(out->detail),
      "UNAVAILABLE: Windows Hello platform authenticator and WinBio sensors unavailable (webauthnVer=%lu, pcp=%s, interactive=%s)",
      static_cast<unsigned long>(apiVer),
      pcpOk ? "true" : "false",
      interactive ? "true" : "false");
  return OFSN_OK;
#else
  out->available = false;
  out->enrolled = false;
  out->biometricKind = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_NONE;
  out->authLevel = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_UNAVAILABLE;
  copyText(out->detail, sizeof(out->detail), "UNAVAILABLE: non-Windows host");
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t execute_authenticate_and_sign(
    const PalBiometricAuthRequest& req,
    PalBiometricAuthResult* const out) noexcept {
  if (out == nullptr || req.bindingDigest == nullptr || req.bindingDigestLen != 32U) {
    return OFSN_ERR_INVALID_ARG;
  }
  *out = PalBiometricAuthResult{};
#if defined(_WIN32)
  // 防 CI / 无头子进程弹窗卡死：必须处于真实交互桌面并拥有前景交互窗口/终端。
  const HWND hWnd = resolveInteractivePromptWindow();
  if (hWnd == nullptr) {
    return OFSN_DEVICE_BIOMETRICS_ERR_HEADLESS_SESSION;
  }

  WebAuthnModule webauthn;
  BOOL uvpaa = FALSE;
  if (!webauthn.canAuthenticate() || FAILED(webauthn.isUvpaa(&uvpaa)) || uvpaa != TRUE) {
    return OFSN_DEVICE_BIOMETRICS_ERR_BIOMETRICS_UNAVAILABLE;
  }

  const WinBioProbe bio = probeWinBioSensors();
  const bool hasPhysicalSensor = (bio.fingerprintUnits + bio.facialUnits + bio.irisUnits) > 0U;
  if (!hasPhysicalSensor && !req.allowDevicePinFallback) {
    return OFSN_DEVICE_BIOMETRICS_ERR_BIOMETRICS_UNAVAILABLE;
  }

  // 安全包裹全部 STL 堆分配与容器操作，防止 noexcept 边界触发 std::terminate()。
  try {
    std::wstring credPath;
    if (!resolveBiometricCredPath(req.principalId, req.principalIdLen, req.keyAlias, req.keyAliasLen, credPath)) {
      return OFSN_DEVICE_BIOMETRICS_ERR_KEY_UNAVAILABLE;
    }

    std::string challengeB64Url;
    encodeBase64UrlNoPad(req.bindingDigest, 32U, challengeB64Url);

    std::vector<std::uint8_t> credId;
    std::uint8_t spkiDer[91]{};
    bool hasCred = loadStoredWebAuthnCred(credPath, credId, spkiDer);

    // 若该 (principalId, keyAlias) 尚未注册 Windows Hello 平台凭据，执行真实 MakeCredential 注册。
    if (!hasCred) {
      const std::string createClientJson =
          "{\"type\":\"webauthn.create\",\"challenge\":\"" + challengeB64Url
          + "\",\"origin\":\"https://ofsl.openfsn.local\",\"crossOrigin\":false}";
      std::uint8_t userIdHash[32]{};
      static constexpr std::uint8_t kSep = 0U;
      ofsl::runtime::InternalSha256 usha;
      usha.update(reinterpret_cast<const std::uint8_t*>(req.principalId), req.principalIdLen);
      usha.update(&kSep, 1U);
      usha.update(reinterpret_cast<const std::uint8_t*>(req.keyAlias), req.keyAliasLen);
      usha.final(userIdHash);

      WebAuthnRpEntityInfo rp{};
      rp.dwVersion = 1UL;
      rp.pwszId = L"ofsl.openfsn.local";
      rp.pwszName = L"OpenFSN OFSL Hardware Biometrics";

      WebAuthnUserEntityInfo user{};
      user.dwVersion = 1UL;
      user.cbId = sizeof(userIdHash);
      user.pbId = userIdHash;
      user.pwszName = L"ofsl-principal";
      user.pwszDisplayName = L"OpenFSN Principal";

      WebAuthnCoseCredParam es256{};
      es256.dwVersion = 1UL;
      es256.pwszCredentialType = L"public-key";
      es256.lAlg = -7L;
      WebAuthnCoseCredParams params{1UL, &es256};

      WebAuthnClientData clientData{};
      clientData.dwVersion = 1UL;
      clientData.cbClientDataJSON = static_cast<DWORD>(createClientJson.size());
      clientData.pbClientDataJSON = const_cast<PBYTE>(reinterpret_cast<const BYTE*>(createClientJson.data()));
      clientData.pwszHashAlgId = L"SHA-256";

      WebAuthnMakeCredentialOptions makeOpts{};
      makeOpts.dwVersion = 1UL;
      makeOpts.dwTimeoutMilliseconds = 60000UL;
      makeOpts.dwAuthenticatorAttachment = 1UL;     // PLATFORM
      makeOpts.bRequireResidentKey = FALSE;
      makeOpts.dwUserVerificationRequirement = 1UL; // REQUIRED
      makeOpts.dwAttestationConveyancePreference = 1UL;  // NONE

      WebAuthnCredentialAttestation* att = nullptr;
      const HRESULT mkHr = webauthn.makeCredential(hWnd, &rp, &user, &params, &clientData, &makeOpts, &att);
      if (FAILED(mkHr) || att == nullptr) {
        if (att != nullptr) webauthn.freeAttestation(att);
        return mapWebAuthnHresult(mkHr);
      }
      struct AttGuard final {
        WebAuthnModule& m;
        WebAuthnCredentialAttestation* p;
        ~AttGuard() noexcept { if (p != nullptr) m.freeAttestation(p); }
      } attGuard{webauthn, att};

      const bool spkiOk = (att->cbCredentialId > 0UL && att->pbCredentialId != nullptr
          && att->cbAuthenticatorData >= 55UL && att->pbAuthenticatorData != nullptr
          && extractP256SpkiFromAttestedAuthData(att->pbAuthenticatorData, att->cbAuthenticatorData, spkiDer));
      if (spkiOk) {
        credId.assign(att->pbCredentialId, att->pbCredentialId + att->cbCredentialId);
        saveStoredWebAuthnCred(credPath, credId.data(), credId.size(), spkiDer);
        hasCred = true;
      }
      if (!hasCred) return OFSN_DEVICE_BIOMETRICS_ERR_AUTH_FAILED;
    }

    // 执行真实 Windows Hello 硬件断言签名（WebAuthNAuthenticatorGetAssertion）。
    const std::string getClientJson =
        "{\"type\":\"webauthn.get\",\"challenge\":\"" + challengeB64Url
        + "\",\"origin\":\"https://ofsl.openfsn.local\",\"crossOrigin\":false}";
    if (getClientJson.size() >= sizeof(out->clientDataJson)) {
      return OFSN_DEVICE_BIOMETRICS_ERR_AUTH_FAILED;
    }

    WebAuthnCredential allowCred{};
    allowCred.dwVersion = 1UL;
    allowCred.cbId = static_cast<DWORD>(credId.size());
    allowCred.pbId = credId.data();
    allowCred.pwszCredentialType = L"public-key";

    WebAuthnClientData getClientData{};
    getClientData.dwVersion = 1UL;
    getClientData.cbClientDataJSON = static_cast<DWORD>(getClientJson.size());
    getClientData.pbClientDataJSON = const_cast<PBYTE>(reinterpret_cast<const BYTE*>(getClientJson.data()));
    getClientData.pwszHashAlgId = L"SHA-256";

    WebAuthnGetAssertionOptions getOpts{};
    getOpts.dwVersion = 1UL;
    getOpts.dwTimeoutMilliseconds = 60000UL;
    getOpts.CredentialList = WebAuthnCredentials{1UL, &allowCred};
    getOpts.dwAuthenticatorAttachment = 1UL;      // PLATFORM
    getOpts.dwUserVerificationRequirement = 1UL;  // REQUIRED

    WebAuthnAssertion* assertion = nullptr;
    const HRESULT getHr = webauthn.getAssertion(hWnd, L"ofsl.openfsn.local", &getClientData, &getOpts, &assertion);
    if (FAILED(getHr) || assertion == nullptr) {
      if (assertion != nullptr) webauthn.freeAssertion(assertion);
      return mapWebAuthnHresult(getHr);
    }
    struct AssertGuard final {
      WebAuthnModule& m;
      WebAuthnAssertion* p;
      ~AssertGuard() noexcept { if (p != nullptr) m.freeAssertion(p); }
    } assertGuard{webauthn, assertion};

    if (assertion->cbAuthenticatorData < 37UL
        || assertion->cbAuthenticatorData > sizeof(out->authenticatorData)
        || assertion->pbAuthenticatorData == nullptr
        || assertion->cbSignature == 0UL
        || assertion->cbSignature > sizeof(out->signature)
        || assertion->pbSignature == nullptr
        || (assertion->pbAuthenticatorData[32] & 0x05U) != 0x05U) {
      return OFSN_DEVICE_BIOMETRICS_ERR_AUTH_FAILED;
    }

    std::memcpy(out->signature, assertion->pbSignature, assertion->cbSignature);
    out->signatureLen = static_cast<std::size_t>(assertion->cbSignature);
    std::memcpy(out->publicKeySpkiDer, spkiDer, sizeof(spkiDer));
    out->publicKeySpkiDerLen = sizeof(spkiDer);
    copyText(out->algorithm, sizeof(out->algorithm), "ECDSA_P256_SHA256");
    out->authLevel = hasPhysicalSensor
        ? OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_BIOMETRIC_STRONG
        : OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_DEVICE_CREDENTIAL;
    const std::uint8_t* const ad = assertion->pbAuthenticatorData;
    out->signCounter = (static_cast<std::uint64_t>(ad[33]) << 24U)
        | (static_cast<std::uint64_t>(ad[34]) << 16U)
        | (static_cast<std::uint64_t>(ad[35]) << 8U)
        | static_cast<std::uint64_t>(ad[36]);
    out->authenticatedAtUnixSec = currentUnixSeconds();
    out->isWebAuthnAssertion = true;
    std::memcpy(out->authenticatorData, ad, assertion->cbAuthenticatorData);
    out->authenticatorDataLen = static_cast<std::size_t>(assertion->cbAuthenticatorData);
    std::memcpy(out->clientDataJson, getClientJson.data(), getClientJson.size());
    out->clientDataJson[getClientJson.size()] = '\0';
    out->clientDataJsonLen = getClientJson.size();
    copyText(out->webAuthnRpId, sizeof(out->webAuthnRpId), "ofsl.openfsn.local");
    copyText(out->webAuthnExpectedOrigin, sizeof(out->webAuthnExpectedOrigin), "https://ofsl.openfsn.local");
    return OFSN_OK;
  } catch (...) {
    ofsl::runtime::l0::secure_zero(out, sizeof(*out));
    *out = PalBiometricAuthResult{};
    return OFSN_ERR_INTERNAL;
  }
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_capabilities_json(
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  static_cast<void>(out_buf);
  static_cast<void>(out_cap);
  if (out_len != nullptr) *out_len = 0U;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t authenticate_and_sign_json(
    const std::uint8_t* const request_json,
    const std::uint64_t request_json_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  static_cast<void>(request_json);
  static_cast<void>(request_json_len);
  static_cast<void>(out_buf);
  static_cast<void>(out_cap);
  if (out_len != nullptr) *out_len = 0U;
  return OFSN_DEVICE_BIOMETRICS_ERR_BIOMETRICS_UNAVAILABLE;
}

}  // namespace ofsl::pal::device_biometrics
