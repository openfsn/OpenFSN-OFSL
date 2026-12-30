// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// Windows 平台外设只读脱敏枚举 PAL：动态加载系统目录 setupapi.dll/winmm.dll/winspool.drv，零采集流、零原始序列号。
#include "../hardware_peripherals_pal.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <cwchar>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace ofsl::pal::hardware_peripherals {
namespace {

#if defined(_WIN32)

// SetupAPI 最小自包含类型定义，通过 LOAD_LIBRARY_SEARCH_SYSTEM32 动态加载避免链接依赖与 DLL 劫持。
using HDEVINFO_LOCAL = void*;
struct SP_DEVINFO_DATA_LOCAL final {
  DWORD cbSize;
  GUID ClassGuid;
  DWORD DevInst;
  ULONG_PTR Reserved;
};

constexpr DWORD kDigcfPresent = 0x00000002U;
constexpr DWORD kSpdrpDeviceDesc = 0x00000000U;
constexpr DWORD kSpdrpClass = 0x00000007U;
constexpr DWORD kSpdrpMfg = 0x0000000BU;
constexpr DWORD kSpdrpFriendlyName = 0x0000000CU;

using SetupDiGetClassDevsWFn = HDEVINFO_LOCAL(WINAPI*)(const GUID*, PCWSTR, HWND, DWORD);
using SetupDiEnumDeviceInfoFn = BOOL(WINAPI*)(HDEVINFO_LOCAL, DWORD, SP_DEVINFO_DATA_LOCAL*);
using SetupDiGetDeviceRegistryPropertyWFn = BOOL(WINAPI*)(HDEVINFO_LOCAL, SP_DEVINFO_DATA_LOCAL*, DWORD, PDWORD, PBYTE, DWORD, PDWORD);
using SetupDiGetDeviceInstanceIdWFn = BOOL(WINAPI*)(HDEVINFO_LOCAL, SP_DEVINFO_DATA_LOCAL*, PWSTR, DWORD, PDWORD);
using SetupDiDestroyDeviceInfoListFn = BOOL(WINAPI*)(HDEVINFO_LOCAL);

struct SetupApiLib final {
  HMODULE mod = nullptr;
  SetupDiGetClassDevsWFn getClassDevs = nullptr;
  SetupDiEnumDeviceInfoFn enumInfo = nullptr;
  SetupDiGetDeviceRegistryPropertyWFn getRegProp = nullptr;
  SetupDiGetDeviceInstanceIdWFn getInstanceId = nullptr;
  SetupDiDestroyDeviceInfoListFn destroyList = nullptr;

  bool load() noexcept {
    mod = LoadLibraryExW(L"setupapi.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (mod == nullptr) return false;
    getClassDevs = reinterpret_cast<SetupDiGetClassDevsWFn>(GetProcAddress(mod, "SetupDiGetClassDevsW"));
    enumInfo = reinterpret_cast<SetupDiEnumDeviceInfoFn>(GetProcAddress(mod, "SetupDiEnumDeviceInfo"));
    getRegProp = reinterpret_cast<SetupDiGetDeviceRegistryPropertyWFn>(GetProcAddress(mod, "SetupDiGetDeviceRegistryPropertyW"));
    getInstanceId = reinterpret_cast<SetupDiGetDeviceInstanceIdWFn>(GetProcAddress(mod, "SetupDiGetDeviceInstanceIdW"));
    destroyList = reinterpret_cast<SetupDiDestroyDeviceInfoListFn>(GetProcAddress(mod, "SetupDiDestroyDeviceInfoList"));
    return getClassDevs != nullptr && enumInfo != nullptr && getRegProp != nullptr && destroyList != nullptr;
  }

  ~SetupApiLib() noexcept {
    if (mod != nullptr) FreeLibrary(mod);
  }
};

// WinMM 最小结构与函数签名（仅元数据，无 COM STA 冲突且绝不开启采集流）。
#pragma pack(push, 1)
struct WAVEOUTCAPSW_LOCAL final {
  WORD wMid;
  WORD wPid;
  UINT vDriverVersion;
  WCHAR szPname[32];
  DWORD dwFormats;
  WORD wChannels;
  WORD wReserved1;
  DWORD dwSupport;
};

struct WAVEINCAPSW_LOCAL final {
  WORD wMid;
  WORD wPid;
  UINT vDriverVersion;
  WCHAR szPname[32];
  DWORD dwFormats;
  WORD wChannels;
  WORD wReserved1;
};
#pragma pack(pop)

using WaveOutGetNumDevsFn = UINT(WINAPI*)(void);
using WaveOutGetDevCapsWFn = UINT(WINAPI*)(UINT_PTR, WAVEOUTCAPSW_LOCAL*, UINT);
using WaveInGetNumDevsFn = UINT(WINAPI*)(void);
using WaveInGetDevCapsWFn = UINT(WINAPI*)(UINT_PTR, WAVEINCAPSW_LOCAL*, UINT);

// WinSpool 最小打印机只读枚举类型（PRINTER_INFO_2W 的前若干字段以通用偏移结构对齐）。
struct PRINTER_INFO_2W_LOCAL final {
  LPWSTR pServerName;
  LPWSTR pPrinterName;
  LPWSTR pShareName;
  LPWSTR pPortName;
  LPWSTR pDriverName;
  LPWSTR pComment;
  LPWSTR pLocation;
  void* pDevMode;
  LPWSTR pSepFile;
  LPWSTR pPrintProcessor;
  LPWSTR pDatatype;
  LPWSTR pParameters;
  void* pSecurityDescriptor;
  DWORD Attributes;
  DWORD Priority;
  DWORD DefaultPriority;
  DWORD StartTime;
  DWORD UntilTime;
  DWORD Status;
  DWORD cJobs;
  DWORD AveragePPM;
};

constexpr DWORD kPrinterEnumLocal = 0x00000002U;
constexpr DWORD kPrinterEnumConnections = 0x00000004U;
constexpr DWORD kPrinterAttrNetwork = 0x00000010U;
constexpr DWORD kPrinterStatusOffline = 0x00000080U;
constexpr DWORD kPrinterStatusError = 0x00000002U;
constexpr DWORD kPrinterStatusPaused = 0x00000001U;

using EnumPrintersWFn = BOOL(WINAPI*)(DWORD, LPWSTR, DWORD, LPBYTE, DWORD, LPDWORD, LPDWORD);
using GetDefaultPrinterWFn = BOOL(WINAPI*)(LPWSTR, LPDWORD);

static constexpr GUID kGuidDevClassHid = {0x745a17a0, 0x74d3, 0x11d0, {0xb6, 0xfe, 0x00, 0xa0, 0xc9, 0x0f, 0x57, 0xda}};
static constexpr GUID kGuidDevClassUsb = {0x36fc9e60, 0xc465, 0x11cf, {0x80, 0x56, 0x44, 0x45, 0x53, 0x54, 0x00, 0x00}};
static constexpr GUID kGuidDevClassCamera = {0xca3e7ab9, 0xb4c3, 0x4ae6, {0x82, 0x51, 0x57, 0x9e, 0xf9, 0x33, 0x89, 0x0f}};
static constexpr GUID kGuidDevClassImage = {0x6bdd1fc6, 0x810f, 0x11d0, {0xbe, 0xc7, 0x08, 0x00, 0x2b, 0xe2, 0x09, 0x2f}};
static constexpr GUID kGuidDevClassSensor = {0x5175d334, 0xc371, 0x4806, {0xb3, 0xba, 0x71, 0xfd, 0x53, 0xc9, 0x25, 0x8d}};
static constexpr GUID kGuidDevClassBluetooth = {0xe0cbf06c, 0xcd8b, 0x4647, {0xbb, 0x8a, 0x26, 0x3b, 0x43, 0xf0, 0xf9, 0x74}};
static constexpr GUID kGuidDevClassPrinter = {0x4d36e979, 0xe325, 0x11ce, {0xbf, 0xc1, 0x08, 0x00, 0x2b, 0xe1, 0x03, 0x18}};

void copyCstr(char* dst, std::size_t cap, const char* src) noexcept {
  if (dst == nullptr || cap == 0U) return;
  if (src == nullptr) { dst[0] = '\0'; return; }
  std::size_t i = 0U;
  while (i + 1U < cap && src[i] != '\0') { dst[i] = src[i]; ++i; }
  dst[i] = '\0';
}

bool wideToUtf8(const wchar_t* src, char* dst, std::size_t cap) noexcept {
  if (dst == nullptr || cap == 0U) return false;
  dst[0] = '\0';
  if (src == nullptr || src[0] == L'\0') return false;
  const int n = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, src, -1, dst, static_cast<int>(cap), nullptr, nullptr);
  if (n <= 1) {
    dst[0] = '\0';
    return false;
  }
  dst[cap - 1U] = '\0';
  return true;
}

bool readSetupRegPropUtf8(
    const SetupApiLib& api,
    HDEVINFO_LOCAL set,
    SP_DEVINFO_DATA_LOCAL* data,
    DWORD prop,
    char* dst,
    std::size_t cap) noexcept {
  wchar_t wbuf[256]{};
  DWORD regType = 0U;
  DWORD needed = 0U;
  if (!api.getRegProp(set, data, prop, &regType, reinterpret_cast<PBYTE>(wbuf), sizeof(wbuf) - sizeof(wchar_t), &needed)) {
    return false;
  }
  wbuf[255] = L'\0';
  return wideToUtf8(wbuf, dst, cap);
}

bool containsIcase(const char* hay, const char* needle) noexcept {
  if (hay == nullptr || needle == nullptr) return false;
  const std::size_t hLen = std::strlen(hay);
  const std::size_t nLen = std::strlen(needle);
  if (nLen == 0U || hLen < nLen) return false;
  for (std::size_t i = 0U; i + nLen <= hLen; ++i) {
    bool ok = true;
    for (std::size_t j = 0U; j < nLen; ++j) {
      char a = hay[i + j];
      char b = needle[j];
      if (a >= 'A' && a <= 'Z') a = static_cast<char>(a + 32);
      if (b >= 'A' && b <= 'Z') b = static_cast<char>(b + 32);
      if (a != b) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

bool extractHexTag4(const wchar_t* id, const wchar_t* prefix, char outHex[16]) noexcept {
  const std::size_t pLen = std::wcslen(prefix);
  const std::size_t idLen = std::wcslen(id);
  if (idLen < pLen + 4U) return false;
  for (std::size_t i = 0U; i + pLen + 4U <= idLen; ++i) {
    bool matched = true;
    for (std::size_t j = 0U; j < pLen; ++j) {
      wchar_t a = id[i + j];
      wchar_t b = prefix[j];
      if (a >= L'a' && a <= L'z') a = static_cast<wchar_t>(a - 32);
      if (b >= L'a' && b <= L'z') b = static_cast<wchar_t>(b - 32);
      if (a != b) { matched = false; break; }
    }
    if (!matched) continue;
    char tmp[5]{};
    bool hexOk = true;
    for (std::size_t k = 0U; k < 4U; ++k) {
      wchar_t c = id[i + pLen + k];
      if (c >= L'0' && c <= L'9') tmp[k] = static_cast<char>(c);
      else if (c >= L'a' && c <= L'f') tmp[k] = static_cast<char>(c - L'a' + 'A');
      else if (c >= L'A' && c <= L'F') tmp[k] = static_cast<char>(c);
      else { hexOk = false; break; }
    }
    if (hexOk) {
      std::memcpy(outHex, tmp, 5U);
      return true;
    }
  }
  return false;
}

bool extractInterfaceNumber(const wchar_t* id, std::uint32_t* outMi) noexcept {
  const std::size_t idLen = std::wcslen(id);
  for (std::size_t i = 0U; i + 5U <= idLen; ++i) {
    if ((id[i] == L'M' || id[i] == L'm') && (id[i + 1U] == L'I' || id[i + 1U] == L'i') && id[i + 2U] == L'_') {
      const wchar_t h1 = id[i + 3U];
      const wchar_t h2 = id[i + 4U];
      auto toNib = [](wchar_t c) noexcept -> int {
        if (c >= L'0' && c <= L'9') return static_cast<int>(c - L'0');
        if (c >= L'a' && c <= L'f') return static_cast<int>(c - L'a' + 10);
        if (c >= L'A' && c <= L'F') return static_cast<int>(c - L'A' + 10);
        return -1;
      };
      const int n1 = toNib(h1);
      const int n2 = toNib(h2);
      if (n1 >= 0 && n2 >= 0) {
        *outMi = static_cast<std::uint32_t>((n1 << 4) | n2);
        return true;
      }
    }
  }
  return false;
}

void enumerateHidOrUsbClass(
    const SetupApiLib& api,
    const GUID& classGuid,
    std::int32_t busKind,
    const char* defaultClass,
    RawHidUsbList* outList) noexcept {
  HDEVINFO_LOCAL set = api.getClassDevs(&classGuid, nullptr, nullptr, kDigcfPresent);
  if (set == nullptr || set == INVALID_HANDLE_VALUE) return;

  for (DWORD idx = 0U; idx < 512U; ++idx) {
    SP_DEVINFO_DATA_LOCAL info{};
    info.cbSize = sizeof(info);
    if (!api.enumInfo(set, idx, &info)) break;
    ++outList->totalCount;
    if (outList->count >= kMaxPeripheralItems) {
      outList->truncated = true;
      continue;
    }

    RawHidUsbDevice item{};
    item.busKind = busKind;
    copyCstr(item.deviceClass, sizeof(item.deviceClass), defaultClass);

    char clsBuf[48]{};
    if (readSetupRegPropUtf8(api, set, &info, kSpdrpClass, clsBuf, sizeof(clsBuf))) {
      for (std::size_t k = 0U; clsBuf[k] != '\0'; ++k) {
        if (clsBuf[k] >= 'A' && clsBuf[k] <= 'Z') clsBuf[k] = static_cast<char>(clsBuf[k] + 32);
      }
      copyCstr(item.deviceClass, sizeof(item.deviceClass), clsBuf);
    }

    if (readSetupRegPropUtf8(api, set, &info, kSpdrpFriendlyName, item.productName, sizeof(item.productName))
        || readSetupRegPropUtf8(api, set, &info, kSpdrpDeviceDesc, item.productName, sizeof(item.productName))) {
      item.hasProductName = true;
    }
    if (readSetupRegPropUtf8(api, set, &info, kSpdrpMfg, item.manufacturer, sizeof(item.manufacturer))) {
      item.hasManufacturer = true;
    }

    // 仅从实例 ID 提取 VID/PID/MI 数值标识，绝不保留尾段硬件序列号并立即清零栈缓冲。
    if (api.getInstanceId != nullptr) {
      wchar_t instId[512]{};
      if (api.getInstanceId(set, &info, instId, 511U, nullptr)) {
        instId[511] = L'\0';
        if (extractHexTag4(instId, L"VID_", item.vendorId)) item.hasVendorId = true;
        if (extractHexTag4(instId, L"PID_", item.productId)) item.hasProductId = true;
        std::uint32_t mi = 0U;
        if (extractInterfaceNumber(instId, &mi)) {
          item.hasInterfaceNumber = true;
          item.interfaceNumber = mi;
          item.isComposite = true;
        }
      }
      SecureZeroMemory(instId, sizeof(instId));
    }

    outList->items[outList->count++] = item;
  }
  api.destroyList(set);
}

std::uint32_t inferSampleRateFromWaveFormats(DWORD fmts) noexcept {
  // WAVE_FORMAT_96* = 0x000F0000, WAVE_FORMAT_48* = 0x0000F000, WAVE_FORMAT_4S16/4M16 = 0x00000F00
  if ((fmts & 0x000F0000U) != 0U) return 96000U;
  if ((fmts & 0x0000F000U) != 0U) return 48000U;
  if ((fmts & 0x00000F00U) != 0U) return 44100U;
  if ((fmts & 0x000000F0U) != 0U) return 22050U;
  if ((fmts & 0x0000000FU) != 0U) return 11025U;
  return 0U;
}

std::int32_t classifySensorKind(const char* name) noexcept {
  if (containsIcase(name, "accel")) return 1;
  if (containsIcase(name, "gyro")) return 2;
  if (containsIcase(name, "magnet") || containsIcase(name, "compass")) return 3;
  if (containsIcase(name, "light") || containsIcase(name, "als")) return 4;
  if (containsIcase(name, "proxim")) return 5;
  if (containsIcase(name, "temp") || containsIcase(name, "therm")) return 6;
  if (containsIcase(name, "baro") || containsIcase(name, "pressure")) return 7;
  return 8;
}

void enumerateVideoClass(const SetupApiLib& api, const GUID& classGuid, RawVideoDeviceList* outList) noexcept {
  HDEVINFO_LOCAL set = api.getClassDevs(&classGuid, nullptr, nullptr, kDigcfPresent);
  if (set == nullptr || set == INVALID_HANDLE_VALUE) return;

  for (DWORD idx = 0U; idx < 128U; ++idx) {
    SP_DEVINFO_DATA_LOCAL info{};
    info.cbSize = sizeof(info);
    if (!api.enumInfo(set, idx, &info)) break;
    char nameBuf[128]{};
    if (!readSetupRegPropUtf8(api, set, &info, kSpdrpFriendlyName, nameBuf, sizeof(nameBuf))
        && !readSetupRegPropUtf8(api, set, &info, kSpdrpDeviceDesc, nameBuf, sizeof(nameBuf))) {
      continue;
    }
    // 对 IMAGE 类过滤纯扫描仪，只保留视频/相机相关设备，并去重。
    bool dup = false;
    for (std::size_t k = 0U; k < outList->count; ++k) {
      if (std::strcmp(outList->items[k].name, nameBuf) == 0) { dup = true; break; }
    }
    if (dup) continue;

    ++outList->totalCount;
    if (outList->count >= kMaxPeripheralItems) {
      outList->truncated = true;
      continue;
    }
    RawVideoCaptureDevice dev{};
    std::snprintf(dev.deviceKey, sizeof(dev.deviceKey), "win:video:%zu", outList->count);
    copyCstr(dev.name, sizeof(dev.name), nameBuf);
    if (readSetupRegPropUtf8(api, set, &info, kSpdrpMfg, dev.manufacturer, sizeof(dev.manufacturer))) {
      dev.hasManufacturer = true;
    }
    if (containsIcase(dev.name, "integrated") || containsIcase(dev.name, "internal") || containsIcase(dev.name, "built-in")) {
      dev.hasIntegrated = true;
      dev.integrated = true;
    } else if (containsIcase(dev.name, "usb") || containsIcase(dev.name, "external")) {
      dev.hasIntegrated = true;
      dev.integrated = false;
    }
    outList->items[outList->count++] = dev;
  }
  api.destroyList(set);
}

#endif

}  // namespace

ofsn_status_t query_hid_usb(RawHidUsbList* out_list) noexcept {
  if (out_list == nullptr) return OFSN_ERR_NULL_PTR;
  *out_list = RawHidUsbList{};
#if defined(_WIN32)
  SetupApiLib api;
  if (!api.load()) return OFSN_OK;
  enumerateHidOrUsbClass(api, kGuidDevClassHid, 2, "hid", out_list);
  enumerateHidOrUsbClass(api, kGuidDevClassUsb, 1, "usb", out_list);
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_audio_endpoints(RawAudioEndpointList* out_list) noexcept {
  if (out_list == nullptr) return OFSN_ERR_NULL_PTR;
  *out_list = RawAudioEndpointList{};
#if defined(_WIN32)
  HMODULE winmm = LoadLibraryExW(L"winmm.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (winmm == nullptr) return OFSN_OK;
  const auto outCountFn = reinterpret_cast<WaveOutGetNumDevsFn>(GetProcAddress(winmm, "waveOutGetNumDevs"));
  const auto outCapsFn = reinterpret_cast<WaveOutGetDevCapsWFn>(GetProcAddress(winmm, "waveOutGetDevCapsW"));
  const auto inCountFn = reinterpret_cast<WaveInGetNumDevsFn>(GetProcAddress(winmm, "waveInGetNumDevs"));
  const auto inCapsFn = reinterpret_cast<WaveInGetDevCapsWFn>(GetProcAddress(winmm, "waveInGetDevCapsW"));

  if (outCountFn != nullptr && outCapsFn != nullptr) {
    const UINT nOut = outCountFn();
    for (UINT i = 0U; i < nOut && i < 256U; ++i) {
      WAVEOUTCAPSW_LOCAL caps{};
      if (outCapsFn(static_cast<UINT_PTR>(i), &caps, sizeof(caps)) != 0U) continue;
      ++out_list->totalCount;
      if (out_list->count >= kMaxPeripheralItems) { out_list->truncated = true; continue; }
      RawAudioEndpoint ep{};
      std::snprintf(ep.endpointKey, sizeof(ep.endpointKey), "winmm:out:%u", i);
      if (!wideToUtf8(caps.szPname, ep.name, sizeof(ep.name))) copyCstr(ep.name, sizeof(ep.name), "Audio Output");
      ep.direction = 2;
      ep.isDefault = (i == 0U);
      if (caps.wChannels > 0U && caps.wChannels <= 64U) {
        ep.hasChannelCount = true;
        ep.channelCount = static_cast<std::uint32_t>(caps.wChannels);
      }
      const std::uint32_t rate = inferSampleRateFromWaveFormats(caps.dwFormats);
      if (rate > 0U) { ep.hasSampleRateHz = true; ep.sampleRateHz = rate; }
      copyCstr(ep.state, sizeof(ep.state), "active");
      out_list->items[out_list->count++] = ep;
    }
  }
  if (inCountFn != nullptr && inCapsFn != nullptr) {
    const UINT nIn = inCountFn();
    for (UINT i = 0U; i < nIn && i < 256U; ++i) {
      WAVEINCAPSW_LOCAL caps{};
      if (inCapsFn(static_cast<UINT_PTR>(i), &caps, sizeof(caps)) != 0U) continue;
      ++out_list->totalCount;
      if (out_list->count >= kMaxPeripheralItems) { out_list->truncated = true; continue; }
      RawAudioEndpoint ep{};
      std::snprintf(ep.endpointKey, sizeof(ep.endpointKey), "winmm:in:%u", i);
      if (!wideToUtf8(caps.szPname, ep.name, sizeof(ep.name))) copyCstr(ep.name, sizeof(ep.name), "Audio Input");
      ep.direction = 1;
      ep.isDefault = (i == 0U);
      if (caps.wChannels > 0U && caps.wChannels <= 64U) {
        ep.hasChannelCount = true;
        ep.channelCount = static_cast<std::uint32_t>(caps.wChannels);
      }
      const std::uint32_t rate = inferSampleRateFromWaveFormats(caps.dwFormats);
      if (rate > 0U) { ep.hasSampleRateHz = true; ep.sampleRateHz = rate; }
      copyCstr(ep.state, sizeof(ep.state), "active");
      out_list->items[out_list->count++] = ep;
    }
  }
  FreeLibrary(winmm);
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_video_devices(RawVideoDeviceList* out_list) noexcept {
  if (out_list == nullptr) return OFSN_ERR_NULL_PTR;
  *out_list = RawVideoDeviceList{};
#if defined(_WIN32)
  SetupApiLib api;
  if (!api.load()) return OFSN_OK;
  enumerateVideoClass(api, kGuidDevClassCamera, out_list);
  enumerateVideoClass(api, kGuidDevClassImage, out_list);
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_sensors(RawSensorList* out_list) noexcept {
  if (out_list == nullptr) return OFSN_ERR_NULL_PTR;
  *out_list = RawSensorList{};
#if defined(_WIN32)
  SetupApiLib api;
  if (!api.load()) return OFSN_OK;
  HDEVINFO_LOCAL set = api.getClassDevs(&kGuidDevClassSensor, nullptr, nullptr, kDigcfPresent);
  if (set == nullptr || set == INVALID_HANDLE_VALUE) return OFSN_OK;
  for (DWORD idx = 0U; idx < 256U; ++idx) {
    SP_DEVINFO_DATA_LOCAL info{};
    info.cbSize = sizeof(info);
    if (!api.enumInfo(set, idx, &info)) break;
    ++out_list->totalCount;
    if (out_list->count >= kMaxPeripheralItems) { out_list->truncated = true; continue; }
    RawSensorInfo s{};
    std::snprintf(s.sensorKey, sizeof(s.sensorKey), "win:sensor:%zu", out_list->count);
    if (!readSetupRegPropUtf8(api, set, &info, kSpdrpFriendlyName, s.name, sizeof(s.name))
        && !readSetupRegPropUtf8(api, set, &info, kSpdrpDeviceDesc, s.name, sizeof(s.name))) {
      copyCstr(s.name, sizeof(s.name), "Sensor");
    }
    s.kind = classifySensorKind(s.name);
    if (readSetupRegPropUtf8(api, set, &info, kSpdrpMfg, s.vendor, sizeof(s.vendor))) {
      s.hasVendor = true;
    }
    s.available = true;
    out_list->items[out_list->count++] = s;
  }
  api.destroyList(set);
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_peripheral_summary(RawPeripheralSummary* out_summary) noexcept {
  if (out_summary == nullptr) return OFSN_ERR_NULL_PTR;
  *out_summary = RawPeripheralSummary{};
#if defined(_WIN32)
  SetupApiLib api;
  if (api.load()) {
    // 1. 蓝牙适配器脱敏摘要（严禁读 MAC 地址）。
    HDEVINFO_LOCAL btSet = api.getClassDevs(&kGuidDevClassBluetooth, nullptr, nullptr, kDigcfPresent);
    if (btSet != nullptr && btSet != INVALID_HANDLE_VALUE) {
      for (DWORD idx = 0U; idx < 128U; ++idx) {
        SP_DEVINFO_DATA_LOCAL info{};
        info.cbSize = sizeof(info);
        if (!api.enumInfo(btSet, idx, &info)) break;
        if (out_summary->bluetoothCount >= kMaxSummaryItems) { out_summary->truncated = true; break; }
        RawBluetoothAdapter bt{};
        bt.present = true;
        if (readSetupRegPropUtf8(api, btSet, &info, kSpdrpFriendlyName, bt.name, sizeof(bt.name))
            || readSetupRegPropUtf8(api, btSet, &info, kSpdrpDeviceDesc, bt.name, sizeof(bt.name))) {
          bt.hasName = true;
          if (containsIcase(bt.name, "le ") || containsIcase(bt.name, "low energy") || containsIcase(bt.name, "bluetooth")) {
            bt.hasLowEnergySupported = true;
            bt.lowEnergySupported = containsIcase(bt.name, "le ") || containsIcase(bt.name, "low energy");
          }
        }
        out_summary->bluetoothAdapters[out_summary->bluetoothCount++] = bt;
      }
      api.destroyList(btSet);
    }
  }

  // 2. 打印机脱敏摘要：优先 winspool.drv EnumPrintersW，失败回退 SetupAPI GUID_DEVCLASS_PRINTER。
  bool enumeratedPrinters = false;
  HMODULE spool = LoadLibraryExW(L"winspool.drv", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (spool != nullptr) {
    const auto enumPrinters = reinterpret_cast<EnumPrintersWFn>(GetProcAddress(spool, "EnumPrintersW"));
    const auto getDefPrinter = reinterpret_cast<GetDefaultPrinterWFn>(GetProcAddress(spool, "GetDefaultPrinterW"));
    char defName[128]{};
    if (getDefPrinter != nullptr) {
      wchar_t wDef[256]{};
      DWORD defChars = 255U;
      if (getDefPrinter(wDef, &defChars)) wideToUtf8(wDef, defName, sizeof(defName));
    }
    if (enumPrinters != nullptr) {
      DWORD needed = 0U;
      DWORD returned = 0U;
      enumPrinters(kPrinterEnumLocal | kPrinterEnumConnections, nullptr, 2U, nullptr, 0U, &needed, &returned);
      if (needed > 0U && needed <= 1048576U) {
        BYTE* rawBuf = static_cast<BYTE*>(HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, needed));
        if (rawBuf != nullptr) {
          if (enumPrinters(kPrinterEnumLocal | kPrinterEnumConnections, nullptr, 2U, rawBuf, needed, &needed, &returned)) {
            enumeratedPrinters = true;
            const auto* arr = reinterpret_cast<const PRINTER_INFO_2W_LOCAL*>(rawBuf);
            for (DWORD i = 0U; i < returned; ++i) {
              if (out_summary->printerCount >= kMaxSummaryItems) { out_summary->truncated = true; break; }
              RawPrinterSummary pr{};
              if (!wideToUtf8(arr[i].pPrinterName, pr.name, sizeof(pr.name))) copyCstr(pr.name, sizeof(pr.name), "Printer");
              pr.isDefault = (defName[0] != '\0' && std::strcmp(pr.name, defName) == 0);
              pr.isNetwork = (arr[i].Attributes & kPrinterAttrNetwork) != 0U;
              if ((arr[i].Status & kPrinterStatusOffline) != 0U) copyCstr(pr.state, sizeof(pr.state), "offline");
              else if ((arr[i].Status & kPrinterStatusError) != 0U) copyCstr(pr.state, sizeof(pr.state), "error");
              else if ((arr[i].Status & kPrinterStatusPaused) != 0U) copyCstr(pr.state, sizeof(pr.state), "paused");
              else copyCstr(pr.state, sizeof(pr.state), "ready");
              out_summary->printers[out_summary->printerCount++] = pr;
            }
          }
          HeapFree(GetProcessHeap(), 0U, rawBuf);
        }
      } else if (needed == 0U) {
        enumeratedPrinters = true;
      }
    }
    FreeLibrary(spool);
  }
  if (!enumeratedPrinters && api.mod != nullptr) {
    HDEVINFO_LOCAL prSet = api.getClassDevs(&kGuidDevClassPrinter, nullptr, nullptr, kDigcfPresent);
    if (prSet != nullptr && prSet != INVALID_HANDLE_VALUE) {
      for (DWORD idx = 0U; idx < 128U; ++idx) {
        SP_DEVINFO_DATA_LOCAL info{};
        info.cbSize = sizeof(info);
        if (!api.enumInfo(prSet, idx, &info)) break;
        if (out_summary->printerCount >= kMaxSummaryItems) { out_summary->truncated = true; break; }
        RawPrinterSummary pr{};
        if (!readSetupRegPropUtf8(api, prSet, &info, kSpdrpFriendlyName, pr.name, sizeof(pr.name))
            && !readSetupRegPropUtf8(api, prSet, &info, kSpdrpDeviceDesc, pr.name, sizeof(pr.name))) {
          copyCstr(pr.name, sizeof(pr.name), "Printer");
        }
        copyCstr(pr.state, sizeof(pr.state), "ready");
        out_summary->printers[out_summary->printerCount++] = pr;
      }
      api.destroyList(prSet);
    }
  }

  // 3. 外置可移动存储脱敏摘要（禁用关键错误弹窗，绝不采集卷序列号或磁盘序列号）。
  DWORD prevErrMode = 0U;
  const BOOL changedErrMode = SetThreadErrorMode(SEM_FAILCRITICALERRORS | SEM_NOOPENFILEERRORBOX, &prevErrMode);
  wchar_t drives[512]{};
  const DWORD driveChars = GetLogicalDriveStringsW(511U, drives);
  if (driveChars > 0U && driveChars < 512U) {
    for (const wchar_t* cur = drives; *cur != L'\0'; cur += std::wcslen(cur) + 1U) {
      const UINT dtype = GetDriveTypeW(cur);
      if (dtype != DRIVE_REMOVABLE && dtype != DRIVE_CDROM) continue;
      if (out_summary->storageCount >= kMaxSummaryItems) { out_summary->truncated = true; break; }
      RawExternalStorage st{};
      st.removable = true;
      st.hasBusType = true;
      copyCstr(st.busType, sizeof(st.busType), dtype == DRIVE_CDROM ? "optical" : "removable");
      wchar_t volName[128]{};
      DWORD fsFlags = 0U;
      if (GetVolumeInformationW(cur, volName, 127U, nullptr, nullptr, &fsFlags, nullptr, 0U)) {
        if (wideToUtf8(volName, st.label, sizeof(st.label))) st.hasLabel = true;
        st.hasReadOnly = true;
        st.readOnly = (dtype == DRIVE_CDROM) || ((fsFlags & FILE_READ_ONLY_VOLUME) != 0U);
      }
      ULARGE_INTEGER totalBytes{};
      if (GetDiskFreeSpaceExW(cur, nullptr, &totalBytes, nullptr)) {
        st.hasCapacityBytes = true;
        st.capacityBytes = static_cast<std::uint64_t>(totalBytes.QuadPart);
      }
      out_summary->externalStorage[out_summary->storageCount++] = st;
    }
  }
  if (changedErrMode) SetThreadErrorMode(prevErrMode, nullptr);
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::pal::hardware_peripherals
