// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// Windows 多物理电池只读脱敏 PAL：动态加载系统目录 setupapi.dll 枚举 GUID_DEVCLASS_BATTERY，绝不读取电池序列号。
#include "../battery_list_pal.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <winioctl.h>
#endif

namespace ofsl::hardware::pal {
namespace {

#if defined(_WIN32)

using HDEVINFO_LOCAL = void*;

// 严格对齐 Windows SDK SetupAPI.h（x64 8 字节对齐、x86 1 字节紧缩对齐），确保 cbSize 与系统 ABI 一致。
#if defined(_WIN64)
#pragma pack(push, 8)
#else
#pragma pack(push, 1)
#endif
struct SP_DEVICE_INTERFACE_DATA_LOCAL final {
  DWORD cbSize;
  GUID InterfaceClassGuid;
  DWORD Flags;
  ULONG_PTR Reserved;
};

struct SP_DEVICE_INTERFACE_DETAIL_DATA_W_LOCAL final {
  DWORD cbSize;
  WCHAR DevicePath[1];
};
#pragma pack(pop)
#if defined(_WIN64)
static_assert(sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W_LOCAL) == 8U, "x64 SetupAPI detail cbSize mismatch");
#else
static_assert(sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W_LOCAL) == 6U, "x86 SetupAPI detail cbSize mismatch");
#endif

constexpr DWORD kDigcfPresent = 0x00000002U;
constexpr DWORD kDigcfDeviceInterface = 0x00000010U;

using SetupDiGetClassDevsWFn = HDEVINFO_LOCAL(WINAPI*)(const GUID*, PCWSTR, HWND, DWORD);
using SetupDiEnumDeviceInterfacesFn = BOOL(WINAPI*)(HDEVINFO_LOCAL, void*, const GUID*, DWORD, SP_DEVICE_INTERFACE_DATA_LOCAL*);
using SetupDiGetDeviceInterfaceDetailWFn = BOOL(WINAPI*)(HDEVINFO_LOCAL, SP_DEVICE_INTERFACE_DATA_LOCAL*, SP_DEVICE_INTERFACE_DETAIL_DATA_W_LOCAL*, DWORD, PDWORD, void*);
using SetupDiDestroyDeviceInfoListFn = BOOL(WINAPI*)(HDEVINFO_LOCAL);

static constexpr GUID kGuidDevClassBattery = {0x72631e54, 0x78a4, 0x11d0, {0xbc, 0xf7, 0x00, 0xaa, 0x00, 0xb7, 0xb3, 0x2a}};

// 标准 Windows Battery IOCTL 常量与最小只读结构体（仅查 BatteryInformation 与 Status，严禁查 BatterySerialNumber）。
constexpr DWORD kIoctlBatteryQueryTag = CTL_CODE(FILE_DEVICE_BATTERY, 0x10, METHOD_BUFFERED, FILE_READ_ACCESS);
constexpr DWORD kIoctlBatteryQueryInfo = CTL_CODE(FILE_DEVICE_BATTERY, 0x11, METHOD_BUFFERED, FILE_READ_ACCESS);
constexpr DWORD kIoctlBatteryQueryStatus = CTL_CODE(FILE_DEVICE_BATTERY, 0x13, METHOD_BUFFERED, FILE_READ_ACCESS);
constexpr ULONG kBatteryUnknownCapacity = 0xFFFFFFFFUL;
constexpr ULONG kBatteryChargingBit = 0x00000004UL;

struct BATTERY_QUERY_INFORMATION_LOCAL final {
  ULONG BatteryTag;
  ULONG InformationLevel;  // 0 = BatteryInformation
  ULONG AtRate;
};

struct BATTERY_INFORMATION_LOCAL final {
  ULONG Capabilities;
  UCHAR Technology;
  UCHAR Reserved[3];
  UCHAR Chemistry[4];
  ULONG DesignedCapacity;
  ULONG FullChargedCapacity;
  ULONG DefaultAlert1;
  ULONG DefaultAlert2;
  ULONG CriticalBias;
  ULONG CycleCount;
};

struct BATTERY_WAIT_STATUS_LOCAL final {
  ULONG BatteryTag;
  ULONG Timeout;
  ULONG PowerState;
  ULONG LowCapacity;
  ULONG HighCapacity;
};

struct BATTERY_STATUS_LOCAL final {
  ULONG PowerState;
  ULONG Capacity;
  ULONG Voltage;
  LONG Rate;
};

bool querySingleBatteryDevice(const wchar_t* devicePath, std::size_t slotIndex, RawBatterySlot* outSlot) noexcept {
  HANDLE hBat = CreateFileW(
      devicePath, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
      nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (hBat == INVALID_HANDLE_VALUE) return false;

  ULONG waitMs = 0UL;
  ULONG tag = 0UL;
  DWORD bytesRet = 0UL;
  if (!DeviceIoControl(hBat, kIoctlBatteryQueryTag, &waitMs, sizeof(waitMs), &tag, sizeof(tag), &bytesRet, nullptr)
      || tag == 0UL) {
    CloseHandle(hBat);
    return false;
  }

  *outSlot = RawBatterySlot{};
  std::snprintf(outSlot->id, sizeof(outSlot->id), "battery-%zu", slotIndex);
  outSlot->present = true;

  BATTERY_QUERY_INFORMATION_LOCAL bqi{};
  bqi.BatteryTag = tag;
  bqi.InformationLevel = 0UL;  // BatteryInformation（不含序列号）
  BATTERY_INFORMATION_LOCAL bi{};
  if (DeviceIoControl(hBat, kIoctlBatteryQueryInfo, &bqi, sizeof(bqi), &bi, sizeof(bi), &bytesRet, nullptr)) {
    if (bi.DesignedCapacity != 0UL && bi.DesignedCapacity != kBatteryUnknownCapacity) {
      outSlot->hasDesignCapacityMwh = true;
      outSlot->designCapacityMwh = static_cast<std::uint32_t>(bi.DesignedCapacity);
    }
    if (bi.FullChargedCapacity != 0UL && bi.FullChargedCapacity != kBatteryUnknownCapacity) {
      outSlot->hasFullChargeCapacityMwh = true;
      outSlot->fullChargeCapacityMwh = static_cast<std::uint32_t>(bi.FullChargedCapacity);
    }
    if (bi.CycleCount > 0UL && bi.CycleCount != kBatteryUnknownCapacity) {
      outSlot->hasCycleCount = true;
      outSlot->cycleCount = static_cast<std::uint32_t>(bi.CycleCount);
    }
    if (outSlot->hasDesignCapacityMwh && outSlot->hasFullChargeCapacityMwh && outSlot->designCapacityMwh > 0U) {
      const std::uint64_t pct = (static_cast<std::uint64_t>(outSlot->fullChargeCapacityMwh) * 100ULL
          + outSlot->designCapacityMwh / 2U) / outSlot->designCapacityMwh;
      outSlot->hasHealthPercent = true;
      outSlot->healthPercent = pct <= 100ULL ? static_cast<std::uint32_t>(pct) : 100U;
    }
  }

  BATTERY_WAIT_STATUS_LOCAL bws{};
  bws.BatteryTag = tag;
  BATTERY_STATUS_LOCAL bs{};
  if (DeviceIoControl(hBat, kIoctlBatteryQueryStatus, &bws, sizeof(bws), &bs, sizeof(bs), &bytesRet, nullptr)) {
    outSlot->charging = (bs.PowerState & kBatteryChargingBit) != 0UL;
    if (bs.Capacity != kBatteryUnknownCapacity && outSlot->hasFullChargeCapacityMwh && outSlot->fullChargeCapacityMwh > 0U) {
      const std::uint64_t lvl = (static_cast<std::uint64_t>(bs.Capacity) * 100ULL
          + outSlot->fullChargeCapacityMwh / 2U) / outSlot->fullChargeCapacityMwh;
      outSlot->hasLevelPercent = true;
      outSlot->levelPercent = lvl <= 100ULL ? static_cast<std::uint32_t>(lvl) : 100U;
    }
  }

  CloseHandle(hBat);
  return true;
}

#endif

}  // namespace

ofsn_status_t queryPlatformBatteryList(RawBatteryList* outList) noexcept {
  if (outList == nullptr) return OFSN_ERR_NULL_PTR;
  *outList = RawBatteryList{};
#if defined(_WIN32)
  SYSTEM_POWER_STATUS sps{};
  const BOOL hasSps = GetSystemPowerStatus(&sps);

  HMODULE setupapi = LoadLibraryExW(L"setupapi.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (setupapi != nullptr) {
    const auto getClassDevs = reinterpret_cast<SetupDiGetClassDevsWFn>(GetProcAddress(setupapi, "SetupDiGetClassDevsW"));
    const auto enumIf = reinterpret_cast<SetupDiEnumDeviceInterfacesFn>(GetProcAddress(setupapi, "SetupDiEnumDeviceInterfaces"));
    const auto getDetail = reinterpret_cast<SetupDiGetDeviceInterfaceDetailWFn>(GetProcAddress(setupapi, "SetupDiGetDeviceInterfaceDetailW"));
    const auto destroyList = reinterpret_cast<SetupDiDestroyDeviceInfoListFn>(GetProcAddress(setupapi, "SetupDiDestroyDeviceInfoList"));

    if (getClassDevs != nullptr && enumIf != nullptr && getDetail != nullptr && destroyList != nullptr) {
      HDEVINFO_LOCAL hdev = getClassDevs(&kGuidDevClassBattery, nullptr, nullptr, kDigcfPresent | kDigcfDeviceInterface);
      if (hdev != nullptr && hdev != INVALID_HANDLE_VALUE) {
        for (DWORD idx = 0U; idx < 32U && outList->count < kMaxBatterySlots; ++idx) {
          SP_DEVICE_INTERFACE_DATA_LOCAL ifData{};
          ifData.cbSize = sizeof(ifData);
          if (!enumIf(hdev, nullptr, &kGuidDevClassBattery, idx, &ifData)) break;

          DWORD reqSize = 0U;
          getDetail(hdev, &ifData, nullptr, 0U, &reqSize, nullptr);
          if (reqSize == 0U || reqSize > 4096U) continue;
          alignas(8) unsigned char detailBuf[4096]{};
          auto* detail = reinterpret_cast<SP_DEVICE_INTERFACE_DETAIL_DATA_W_LOCAL*>(detailBuf);
          detail->cbSize = sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W_LOCAL);
          if (getDetail(hdev, &ifData, detail, reqSize, &reqSize, nullptr)) {
            RawBatterySlot slot{};
            if (querySingleBatteryDevice(detail->DevicePath, outList->count, &slot)) {
              if (!slot.hasLevelPercent && hasSps && sps.BatteryLifePercent <= 100U && outList->count == 0U) {
                slot.hasLevelPercent = true;
                slot.levelPercent = static_cast<std::uint32_t>(sps.BatteryLifePercent);
              }
              outList->items[outList->count++] = slot;
            }
          }
          SecureZeroMemory(detailBuf, sizeof(detailBuf));
        }
        destroyList(hdev);
      }
    }
    FreeLibrary(setupapi);
  }

  // 若 SetupAPI 接口枚举为空但 GetSystemPowerStatus 报告存在物理电池，则回退生成主电池只读摘要；台式机无电池则返回空数组。
  if (outList->count == 0U && hasSps) {
    const bool noBatteryFlag = (sps.BatteryFlag & 128U) != 0U;
    const bool unknownBattery = (sps.BatteryFlag == 255U && sps.BatteryLifePercent == 255U);
    if (!noBatteryFlag && !unknownBattery) {
      RawBatterySlot slot{};
      std::snprintf(slot.id, sizeof(slot.id), "battery-0");
      slot.present = true;
      slot.charging = (sps.BatteryFlag & 8U) != 0U;
      if (sps.BatteryLifePercent <= 100U) {
        slot.hasLevelPercent = true;
        slot.levelPercent = static_cast<std::uint32_t>(sps.BatteryLifePercent);
      }
      outList->items[outList->count++] = slot;
    }
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::hardware::pal
