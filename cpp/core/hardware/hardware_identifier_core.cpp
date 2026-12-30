// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave2-hardware-pkg-and-seal
// hardware 受控原始设备标识符 Core：实现 Identifier.list（P024，强制 maxAgeMs=0，黑名单占位过滤，元数据闭集对齐 platform/plan/0002）。

#include "hardware_core.h"
#include "hardware_json_common.h"

#include "../../pal/hardware/hardware_extended_pal.hpp"
#include "../../pal/hardware/hardware_identity_l0.hpp"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

namespace ofsl::hardware {
namespace {

using ext_detail::JsonWriter;

constexpr std::int32_t kVisPublic = 1;
constexpr std::int32_t kVisAuthorized = 2;
constexpr std::int32_t kVisUnavailable = 4;
constexpr std::int32_t kCovComplete = 1;
constexpr std::int32_t kCovPartial = 2;

const char* identifierKindName(std::int32_t kind) noexcept {
  switch (kind) {
    case 1: return "ANDROID_ID";
    case 2: return "APPLE_IDFV";
    case 3: return "OS_MACHINE_ID";
    case 4: return "SYSTEM_SERIAL";
    case 5: return "MAINBOARD_SERIAL";
    case 6: return "DISK_SERIAL";
    case 7: return "NETWORK_MAC";
    default: return "UNKNOWN";
  }
}

struct IdentifierMetaSpec final {
  std::int32_t subjectCategory = 13;  // OTHER
  std::int32_t scope = 4;
  std::int32_t stability = 5;
  std::int32_t resetConditions[4]{};
  std::size_t resetCount = 0u;
};

// 对齐 platform/plan/0002 标识元数据闭集与重置条件最少集。
IdentifierMetaSpec resolveIdentifierMeta(std::int32_t kind) noexcept {
  IdentifierMetaSpec spec{};
  switch (kind) {
    case 1:  // ANDROID_ID
      spec.subjectCategory = 13;  // OTHER
      spec.scope = 1;             // KEY_USER_DEVICE
      spec.stability = 1;         // APPLICATION_SCOPED
      spec.resetConditions[0] = 1;  // FACTORY_RESET
      spec.resetConditions[1] = 2;  // SIGNING_KEY_CHANGE
      spec.resetCount = 2u;
      break;
    case 2:  // APPLE_IDFV
      spec.subjectCategory = 13;  // OTHER
      spec.scope = 2;             // VENDOR_DEVICE
      spec.stability = 1;         // APPLICATION_SCOPED
      spec.resetConditions[0] = 3;  // VENDOR_APPS_REMOVED
      spec.resetCount = 1u;
      break;
    case 3:  // OS_MACHINE_ID
      spec.subjectCategory = 13;  // OTHER
      spec.scope = 3;             // OS_INSTALLATION
      spec.stability = 2;         // OS_INSTALLATION
      spec.resetConditions[0] = 4;  // OS_REINSTALL
      spec.resetConditions[1] = 5;  // OS_RECONFIGURED
      spec.resetCount = 2u;
      break;
    case 4:  // SYSTEM_SERIAL
      spec.subjectCategory = 13;  // OTHER
      spec.scope = 4;             // SYSTEM
      spec.stability = 3;         // HARDWARE_ASSIGNED
      spec.resetConditions[0] = 6;  // HARDWARE_REPLACED
      spec.resetConditions[1] = 7;  // FIRMWARE_CHANGED
      spec.resetCount = 2u;
      break;
    case 5:  // MAINBOARD_SERIAL
      spec.subjectCategory = 13;  // OTHER
      spec.scope = 5;             // MAINBOARD
      spec.stability = 3;         // HARDWARE_ASSIGNED
      spec.resetConditions[0] = 6;  // HARDWARE_REPLACED
      spec.resetConditions[1] = 7;  // FIRMWARE_CHANGED
      spec.resetCount = 2u;
      break;
    case 6:  // DISK_SERIAL
      spec.subjectCategory = 5;   // DISK
      spec.scope = 6;             // DISK
      spec.stability = 3;         // HARDWARE_ASSIGNED
      spec.resetConditions[0] = 6;  // HARDWARE_REPLACED
      spec.resetCount = 1u;
      break;
    case 7:  // NETWORK_MAC
      spec.subjectCategory = 6;   // NETWORK
      spec.scope = 7;             // NETWORK_INTERFACE
      spec.stability = 4;         // MUTABLE
      spec.resetConditions[0] = 8;  // ADDRESS_RANDOMIZED
      spec.resetConditions[1] = 9;  // ADMIN_CHANGED
      spec.resetConditions[2] = 6;  // HARDWARE_REPLACED
      spec.resetCount = 3u;
      break;
    default:
      spec.subjectCategory = 13;
      spec.scope = 4;
      spec.stability = 5;
      spec.resetConditions[0] = 10;
      spec.resetCount = 1u;
      break;
  }
  return spec;
}

// 顶层全失败优先级：-9 > -6 > -999 > -8 > -7 > -5（对齐 platform/plan/0002）。
int statusPriority(ofsn_status_t st) noexcept {
  switch (st) {
    case OFSN_ERR_PERMISSION_DENIED: return 6;
    case OFSN_ERR_RESOURCE_EXHAUSTED: return 5;
    case OFSN_ERR_INTERNAL: return 4;
    case OFSN_ERR_TIMEOUT: return 3;
    case OFSN_ERR_BUSY: return 2;
    case OFSN_ERR_NOT_SUPPORTED: return 1;
    default: return 0;
  }
}

ofsn_status_t findOutcomeForKind(const pal::RawIdentifierCollection& raw, std::int32_t kind) noexcept {
  for (std::size_t i = 0u; i < raw.outcomeCount; ++i) {
    if (raw.outcomes[i].kind == kind) return raw.outcomes[i].status;
  }
  return OFSN_ERR_NOT_SUPPORTED;
}

bool hasIssueForField(const pal::PalIssueList& issues, const char* field) noexcept {
  for (std::size_t i = 0u; i < issues.count; ++i) {
    if (std::strcmp(issues.items[i].field, field) == 0) return true;
  }
  return false;
}

}  // namespace

ofsn_status_t identifierList(
    const ofsn_context_t* auth,
    const std::uint8_t* kinds,
    std::uint64_t kinds_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0u;
  if (out_buf == nullptr && out_cap != 0u) return OFSN_ERR_NULL_PTR;

  pal::RawIdentifierRequest req{};
  const ofsn_status_t kindsSt = ext_detail::parseIdentifierKindsJson(
      kinds, kinds_len, req.kinds, &req.kindCount);
  if (kindsSt != OFSN_OK) return kindsSt;

  std::uint32_t maxAgeMs = 0u;
  std::uint32_t maxItems = ext_detail::kDefaultMaxItems;
  const ofsn_status_t optSt = ext_detail::parseOptionalListOptions(
      options, options_len, &maxAgeMs, &maxItems);
  if (optSt != OFSN_OK) return optSt;
  // P024 强约束：受控原始标识符禁止缓存，maxAgeMs 必须为 0。
  if (maxAgeMs != 0u) return OFSN_ERR_INVALID_ARG;

  char observedUtc[25]{};
  const ofsn_status_t clkSt = ext_detail::getObservedUtc(observedUtc);
  if (clkSt != OFSN_OK) return clkSt;

  pal::RawIdentifierCollection raw{};
  const ofsn_status_t palSt = pal::collectPlatformRawIdentifiers(req, &raw);
  if (palSt != OFSN_OK) return palSt;

  pal::PalIssueList issues = raw.issues;
  std::size_t supportedCount = 0u;
  ofsn_status_t topFailure = OFSN_ERR_NOT_SUPPORTED;
  int topFailurePrio = -1;

  // 按调用方输入顺序生成 selector:<ENUM> 缺失/缺权问题条目。
  for (std::size_t i = 0u; i < req.kindCount; ++i) {
    const std::int32_t kind = req.kinds[i];
    const ofsn_status_t st = findOutcomeForKind(raw, kind);
    if (st == OFSN_OK) {
      ++supportedCount;
      continue;
    }
    const int prio = statusPriority(st);
    if (prio > topFailurePrio) {
      topFailurePrio = prio;
      topFailure = st;
    }
    char selectorField[64]{};
    std::snprintf(selectorField, sizeof(selectorField), "selector:%s", identifierKindName(kind));
    if (!hasIssueForField(issues, selectorField)) {
      const std::int32_t reason = (st == OFSN_ERR_PERMISSION_DENIED)
          ? pal::kIssueReasonPermissionRequired
          : (st == OFSN_ERR_NOT_SUPPORTED ? pal::kIssueReasonUnsupported : pal::kIssueReasonOsError);
      const std::int32_t severity = (reason == pal::kIssueReasonOsError)
          ? pal::kIssueSeverityError : pal::kIssueSeverityWarning;
      issues.append(
          selectorField,
          st,
          reason,
          severity,
          st == OFSN_ERR_PERMISSION_DENIED ? "目标标识类别缺少宿主或系统权限" : "当前宿主不支持该标识类别");
    }
  }

  // 请求的全部标识类别均不可用/不支持时，按平台优先级返回顶层错误码。
  if (supportedCount == 0u) {
    return topFailure;
  }

  // 按 kind 枚举声明值升序稳定排列，同 kind 保留本次 Provider 枚举序（严禁按原始标识值排序）。
  std::size_t sortedIndices[pal::kMaxPalIdentifierItems]{};
  std::size_t sortedCount = 0u;
  for (std::int32_t kindVal = 1; kindVal <= 7; ++kindVal) {
    bool requestedAndOk = false;
    for (std::size_t k = 0u; k < req.kindCount; ++k) {
      if (req.kinds[k] == kindVal && findOutcomeForKind(raw, kindVal) == OFSN_OK) {
        requestedAndOk = true;
        break;
      }
    }
    if (!requestedAndOk) continue;
    for (std::size_t j = 0u; j < raw.itemCount && sortedCount < pal::kMaxPalIdentifierItems; ++j) {
      if (raw.items[j].kind == kindVal) {
        sortedIndices[sortedCount++] = j;
      }
    }
  }

  const bool truncated = sortedCount > static_cast<std::size_t>(maxItems);
  const std::size_t emitCount = truncated ? static_cast<std::size_t>(maxItems) : sortedCount;
  if (truncated) {
    issues.append(
        "items",
        OFSN_OK,
        pal::kIssueReasonPartial,
        pal::kIssueSeverityInfo,
        "设备标识列表已按 maxItems 截断");
  }

  // 逐项校验黑名单占位值：命中占位原值则置 value=null 并记 INVALID_SOURCE(-999)。
  bool valueValid[pal::kMaxPalIdentifierItems]{};
  bool anyValidValue = false;
  for (std::size_t i = 0u; i < emitCount; ++i) {
    const pal::RawIdentifierItem& item = raw.items[sortedIndices[i]];
    if (!item.hasValue || item.valueLen == 0u) {
      valueValid[i] = false;
      continue;
    }
    if (l0::isOemPlaceholder(item.value, item.valueLen)) {
      valueValid[i] = false;
      char fieldName[64]{};
      std::snprintf(fieldName, sizeof(fieldName), "selector:%s", identifierKindName(item.kind));
      issues.append(
          fieldName,
          OFSN_ERR_INTERNAL,
          pal::kIssueReasonInvalidSource,
          pal::kIssueSeverityError,
          "设备标识原始值命中 OEM 占位黑名单已置空");
    } else {
      valueValid[i] = true;
      anyValidValue = true;
    }
  }

  const std::int32_t visibility = anyValidValue
      ? kVisAuthorized
      : (emitCount > 0u ? kVisPublic : kVisUnavailable);
  const std::int32_t coverage = issues.count == 0u ? kCovComplete : kCovPartial;

  // 严格按 UTF-8 键字典序序列化 IdentifierListResult（items, meta, totalCount, truncated）。
  JsonWriter w;
  bool ok = w.appendLit("{\"items\":[");
  for (std::size_t i = 0u; i < emitCount; ++i) {
    if (i > 0u) ok = ok && w.appendChar(',');
    const pal::RawIdentifierItem& item = raw.items[sortedIndices[i]];
    const IdentifierMetaSpec spec = resolveIdentifierMeta(item.kind);
    char obsKey[24]{};
    std::snprintf(obsKey, sizeof(obsKey), "item-%u", static_cast<unsigned>(i + 1u));

    ok = ok && w.appendLit("{\"kind\":") && w.appendInt32(item.kind)
        && w.appendLit(",\"observationKey\":") && w.appendJsonCStr(obsKey)
        && w.appendLit(",\"resetConditions\":[");
    for (std::size_t r = 0u; r < spec.resetCount; ++r) {
      if (r > 0u) ok = ok && w.appendChar(',');
      ok = ok && w.appendInt32(spec.resetConditions[r]);
    }
    ok = ok && w.appendLit("],\"scope\":") && w.appendInt32(spec.scope)
        && w.appendLit(",\"source\":")
        && (item.source >= 1 && item.source <= 13 ? w.appendInt32(item.source) : w.appendLit("null"))
        && w.appendLit(",\"stability\":") && w.appendInt32(spec.stability)
        && w.appendLit(",\"subjectCategory\":") && w.appendInt32(spec.subjectCategory)
        && w.appendLit(",\"value\":")
        && (valueValid[i] ? w.appendJsonString(item.value, item.valueLen) : w.appendLit("null"))
        && w.appendChar('}');
  }
  ok = ok && w.appendLit("],\"meta\":")
      && ext_detail::appendPlatformQueryMeta(w, raw.source, visibility, observedUtc, coverage, issues)
      && w.appendLit(",\"totalCount\":") && w.appendUInt64(static_cast<std::uint64_t>(sortedCount))
      && w.appendLit(",\"truncated\":") && w.appendBool(truncated)
      && w.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return ext_detail::writeJsonOutput(w, out_buf, out_cap, out_len);
}

}  // namespace ofsl::hardware
