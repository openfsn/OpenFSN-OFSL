// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave2-hardware-pkg-and-seal
// hardware 脱敏设备指纹 Core：实现 Hardware.fingerprint（强校验 scopeSalt 与 maxAgeMs=0，原始信号经 Layer 0/1 脱敏并立即清零）。

#include "hardware_core.h"
#include "hardware_json_common.h"

#include "../../pal/hardware/hardware_extended_pal.hpp"
#include "../../pal/hardware/hardware_identity_l0.hpp"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::hardware {
namespace {

using ext_detail::JsonWriter;

constexpr std::int32_t kVisPublic = 1;
constexpr std::int32_t kVisUnavailable = 4;
constexpr std::int32_t kCovComplete = 1;
constexpr std::int32_t kCovPartial = 2;

bool hasTpmRateLimitIssue(const pal::PalIssueList& issues) noexcept {
  for (std::size_t i = 0u; i < issues.count; ++i) {
    if (issues.items[i].code == OFSN_ERR_BUSY) return true;
  }
  return false;
}

}  // namespace

ofsn_status_t fingerprint(
    const ofsn_context_t* auth,
    const std::uint8_t* scope_salt,
    std::uint64_t scope_salt_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0u;
  if (out_buf == nullptr && out_cap != 0u) return OFSN_ERR_NULL_PTR;
  if (scope_salt == nullptr && scope_salt_len != 0u) return OFSN_ERR_NULL_PTR;

  // 强校验 scopeSalt：必须非空、>= 16 字节且通过非全零/香农熵检查，严禁回退库内默认盐。
  if (scope_salt == nullptr
      || scope_salt_len < static_cast<std::uint64_t>(l0::kMinScopeSaltBytes)
      || scope_salt_len > 65'536u
      || !l0::isValidScopeSalt(scope_salt, static_cast<std::size_t>(scope_salt_len))) {
    return OFSN_ERR_INVALID_ARG;
  }

  // 解析选项并强约束 maxAgeMs == 0（设备指纹禁止缓存复用）。
  std::uint32_t maxAgeMs = 0u;
  bool includeTpm = true;
  bool includeDeepSignals = false;
  const ofsn_status_t optSt = ext_detail::parseOptionalFingerprintOptions(
      options, options_len, &maxAgeMs, &includeTpm, &includeDeepSignals);
  if (optSt != OFSN_OK) return optSt;
  if (maxAgeMs != 0u) return OFSN_ERR_INVALID_ARG;

  char observedUtc[25]{};
  const ofsn_status_t clkSt = ext_detail::getObservedUtc(observedUtc);
  if (clkSt != OFSN_OK) return clkSt;

  std::uint64_t nowMs = 0u;
  const ofsn_status_t monoSt = ext_detail::currentMonotonicMs(&nowMs);
  if (monoSt != OFSN_OK) return monoSt;

  pal::RawFingerprintRequest req{};
  req.includeTpm = includeTpm;
  req.includeDeepSignals = includeDeepSignals;
  req.allowAndroidMediaDrmAfterDisclosure = false;
  req.nowMs = nowMs;

  pal::RawFingerprintCollection raw{};
  const ofsn_status_t palSt = pal::collectPlatformFingerprintSignals(req, &raw);
  if (palSt != OFSN_OK) {
    ofsl::runtime::l0::secure_zero(raw.entries, sizeof(raw.entries));
    return palSt;
  }

  l0::RawSignalInput inputs[l0::kMaxFingerprintComponents]{};
  const std::size_t inputCount = raw.entryCount < l0::kMaxFingerprintComponents
      ? raw.entryCount : l0::kMaxFingerprintComponents;
  for (std::size_t i = 0u; i < inputCount; ++i) {
    const pal::RawFingerprintSignalEntry& e = raw.entries[i];
    inputs[i].kind = static_cast<l0::ComponentKind>(e.kind);
    inputs[i].value = e.value;
    inputs[i].valueLen = e.valueLen;
    inputs[i].sourceTag = e.sourceTag;
    inputs[i].degraded = e.degraded;
    inputs[i].isVirtualOrRandom = e.isVirtualOrRandom;
  }

  l0::FingerprintBuildOutput fpOut{};
  const ofsn_status_t buildSt = l0::buildSanitizedFingerprint(
      scope_salt,
      static_cast<std::size_t>(scope_salt_len),
      inputs,
      inputCount,
      &fpOut);

  // 脱敏派生完成后立即擦除全部原始硬件信号与输入引用表，防止敏感明文滞留内存。
  ofsl::runtime::l0::secure_zero(raw.entries, sizeof(raw.entries));
  ofsl::runtime::l0::secure_zero(inputs, sizeof(inputs));

  if (buildSt != OFSN_OK) return buildSt;

  if (raw.tpmRateLimited && !hasTpmRateLimitIssue(raw.issues)) {
    raw.issues.append(
        "tpm",
        OFSN_ERR_BUSY,
        pal::kIssueReasonOsError,
        pal::kIssueSeverityWarning,
        "TPM 2.0 采样触发每分钟限流已降级，其余硬件信号照常输出");
  }

  bool hasTpmDigest = false;
  for (std::size_t i = 0u; i < fpOut.componentCount; ++i) {
    if (fpOut.components[i].kind == l0::ComponentKind::TPM_EK_DIGEST) {
      hasTpmDigest = true;
      break;
    }
  }
  const bool tpmAvailable = raw.tpmAvailable || hasTpmDigest;
  const std::int32_t visibility = fpOut.componentCount > 0u ? kVisPublic : kVisUnavailable;
  const std::int32_t coverage =
      (raw.issues.count == 0u && !fpOut.insufficientEntropy) ? kCovComplete : kCovPartial;

  // 严格按 UTF-8 键字典序序列化 HardwareFingerprintResult（data, meta）与 HardwareFingerprintSnapshot。
  JsonWriter w;
  bool ok = w.appendLit("{\"data\":{\"blacklistVersion\":")
      && w.appendJsonCStr(l0::kBlacklistVersion)
      && w.appendLit(",\"componentDigests\":[");
  for (std::size_t i = 0u; i < fpOut.componentCount; ++i) {
    if (i > 0u) ok = ok && w.appendChar(',');
    const l0::SanitizedDigest& d = fpOut.components[i];
    ok = ok && w.appendLit("{\"degraded\":") && w.appendBool(d.degraded)
        && w.appendLit(",\"digestHex\":") && w.appendJsonCStr(d.digestHex)
        && w.appendLit(",\"kind\":") && w.appendInt32(static_cast<std::int32_t>(d.kind))
        && w.appendLit(",\"sourceTag\":") && w.appendJsonCStr(d.sourceTag)
        && w.appendLit(",\"uniqueSignal\":") && w.appendBool(d.uniqueSignal)
        && w.appendLit(",\"weight\":") && w.appendUInt32(d.weight)
        && w.appendChar('}');
  }
  ok = ok && w.appendLit("],\"confidence\":") && w.appendInt32(fpOut.confidence)
      && w.appendLit(",\"insufficientEntropy\":") && w.appendBool(fpOut.insufficientEntropy)
      && w.appendLit(",\"schemaVersion\":") && w.appendJsonCStr(l0::kFingerprintSchemaVersion)
      && w.appendLit(",\"totalWeight\":") && w.appendUInt32(fpOut.totalWeight)
      && w.appendLit(",\"tpmAvailable\":") && w.appendBool(tpmAvailable)
      && w.appendLit(",\"tpmRateLimited\":") && w.appendBool(raw.tpmRateLimited)
      && w.appendLit(",\"uniqueSignalCount\":") && w.appendUInt32(fpOut.uniqueSignalCount)
      && w.appendLit("},\"meta\":")
      && ext_detail::appendPlatformQueryMeta(w, raw.source, visibility, observedUtc, coverage, raw.issues)
      && w.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return ext_detail::writeJsonOutput(w, out_buf, out_cap, out_len);
}

}  // namespace ofsl::hardware
