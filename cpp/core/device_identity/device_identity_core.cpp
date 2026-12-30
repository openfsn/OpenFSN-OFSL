// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1a-device-identity-pure
// device_identity 纯计算 Core 实现：RFC-0057 权威权重重算、最低熵状态机与常时间摘要比对
// （零 OS PAL、零未授权 STL、零异常，六端 P5 同向量零偏差）。
#include "device_identity_core.h"
#include "device_identity_json_codec.hpp"

#include "../../runtime/ofsn_l0_security.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::device_identity {
namespace {

struct EvaluatedMetrics final {
  bool valid = false;
  std::int32_t confidence = 1;  // 1=LOW, 2=MEDIUM, 3=HIGH
  bool insufficientEntropy = true;
  std::uint32_t uniqueSignalCount = 0U;
  std::uint32_t totalWeight = 0U;
  std::uint32_t validComponentCount = 0U;
  bool tpmPresent = false;
  bool anyDegraded = false;
  bool schemaSupported = false;
};

struct ReasonCollector final {
  static constexpr std::size_t kMaxReasons = 16U;
  const char* items[kMaxReasons]{};
  std::size_t count = 0U;

  void add(const char* const reason) noexcept {
    if (reason == nullptr || count >= kMaxReasons) return;
    for (std::size_t i = 0U; i < count; ++i) {
      if (std::strcmp(items[i], reason) == 0) return;
    }
    items[count++] = reason;
  }
};

// 执行 RFC-0057 最低熵门槛与置信度状态机评估。
EvaluatedMetrics evaluateNormalized(const detail::NormalizedSnapshot& snap) noexcept {
  EvaluatedMetrics m{};
  m.schemaSupported = (std::strcmp(snap.schemaVersion, detail::kSupportedSchemaVersion) == 0);

  bool hasNonDegradedTpm = false;
  for (std::size_t idx = detail::kKindMin; idx <= detail::kKindMax; ++idx) {
    if (!snap.hasSlot[idx]) continue;
    const detail::ParsedComponentSlot& slot = snap.slots[idx];
    ++m.validComponentCount;
    m.totalWeight += slot.weight;
    if (slot.uniqueSignal) {
      ++m.uniqueSignalCount;
    }
    if (slot.degraded) {
      m.anyDegraded = true;
    }
    if (idx == 1U) {  // TPM_EK_DIGEST
      m.tpmPresent = true;
      if (!slot.degraded) {
        hasNonDegradedTpm = true;
      }
    }
  }

  if (m.uniqueSignalCount == 0U) {
    m.insufficientEntropy = true;
    m.confidence = 1;  // LOW
  } else {
    m.insufficientEntropy = false;
    if ((hasNonDegradedTpm && m.totalWeight >= 35U)
        || (m.uniqueSignalCount >= 2U && m.totalWeight >= 40U)) {
      m.confidence = 3;  // HIGH
    } else {
      m.confidence = 2;  // MEDIUM
    }
  }

  m.valid = m.schemaSupported && !m.insufficientEntropy;
  return m;
}

}  // namespace

ofsn_status_t evaluate(
    const std::uint8_t* const snapshot,
    const std::uint64_t snapshot_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (snapshot == nullptr && snapshot_len != 0U) return OFSN_ERR_NULL_PTR;

  detail::NormalizedSnapshot snap{};
  const ofsn_status_t parseSt = detail::parseAndNormalizeSnapshot(snapshot, snapshot_len, &snap);
  if (parseSt != OFSN_OK) return parseSt;

  const EvaluatedMetrics metrics = evaluateNormalized(snap);
  ReasonCollector reasons;
  if (!metrics.schemaSupported) reasons.add("unsupported_schema_version");
  if (metrics.validComponentCount == 0U) reasons.add("no_valid_components");
  if (metrics.insufficientEntropy) reasons.add("insufficient_unique_entropy");
  if (snap.tpmRateLimited) reasons.add("tpm_rate_limited_degraded");
  if (metrics.anyDegraded) reasons.add("degraded_signals_present");

  // 键严格按 UTF-8 字典序排列：
  // confidence, insufficientEntropy, reasons, totalWeight, tpmPresent, uniqueSignalCount, valid, validComponentCount
  detail::CanonicalBuffer json;
  const bool ok = json.appendLit("{\"confidence\":") && json.appendInt32(metrics.confidence)
      && json.appendLit(",\"insufficientEntropy\":") && json.appendBool(metrics.insufficientEntropy)
      && json.appendLit(",\"reasons\":") && json.appendReasonArray(reasons.items, reasons.count)
      && json.appendLit(",\"totalWeight\":") && json.appendUInt32(metrics.totalWeight)
      && json.appendLit(",\"tpmPresent\":") && json.appendBool(metrics.tpmPresent)
      && json.appendLit(",\"uniqueSignalCount\":") && json.appendUInt32(metrics.uniqueSignalCount)
      && json.appendLit(",\"valid\":") && json.appendBool(metrics.valid)
      && json.appendLit(",\"validComponentCount\":") && json.appendUInt32(metrics.validComponentCount)
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return detail::writeJsonOutput(json, out_buf, out_cap, out_len);
}

ofsn_status_t compare(
    const std::uint8_t* const stored,
    const std::uint64_t stored_len,
    const std::uint8_t* const current,
    const std::uint64_t current_len,
    const std::uint8_t* const policy,
    const std::uint64_t policy_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (stored == nullptr && stored_len != 0U) return OFSN_ERR_NULL_PTR;
  if (current == nullptr && current_len != 0U) return OFSN_ERR_NULL_PTR;
  if (policy == nullptr && policy_len != 0U) return OFSN_ERR_NULL_PTR;

  detail::NormalizedSnapshot storedSnap{};
  const ofsn_status_t stA = detail::parseAndNormalizeSnapshot(stored, stored_len, &storedSnap);
  if (stA != OFSN_OK) return stA;

  detail::NormalizedSnapshot currentSnap{};
  const ofsn_status_t stB = detail::parseAndNormalizeSnapshot(current, current_len, &currentSnap);
  if (stB != OFSN_OK) return stB;

  detail::ParsedComparePolicy pol{};
  const ofsn_status_t stP = detail::parseComparePolicy(policy, policy_len, &pol);
  if (stP != OFSN_OK) return stP;

  const EvaluatedMetrics evalA = evaluateNormalized(storedSnap);
  const EvaluatedMetrics evalB = evaluateNormalized(currentSnap);

  const bool insufficientEntropy = evalA.insufficientEntropy || evalB.insufficientEntropy;
  const std::int32_t confidence = insufficientEntropy
      ? 1
      : (evalA.confidence < evalB.confidence ? evalA.confidence : evalB.confidence);

  std::int32_t matchedKinds[detail::kKindMax]{};
  std::size_t matchedKindsCount = 0U;
  std::int32_t changedKinds[detail::kKindMax]{};
  std::size_t changedKindsCount = 0U;
  std::int32_t missingInCurrentKinds[detail::kKindMax]{};
  std::size_t missingCount = 0U;
  std::int32_t addedInCurrentKinds[detail::kKindMax]{};
  std::size_t addedCount = 0U;

  std::uint32_t comparableWeight = 0U;
  std::uint32_t matchedWeight = 0U;
  std::uint32_t matchedUniqueSignals = 0U;
  bool hasTpmMatched = false;
  bool tpmMatchedVal = false;

  for (std::size_t idx = detail::kKindMin; idx <= detail::kKindMax; ++idx) {
    const bool activeA = storedSnap.hasSlot[idx]
        && (pol.allowDegradedFallback || !storedSnap.slots[idx].degraded);
    const bool activeB = currentSnap.hasSlot[idx]
        && (pol.allowDegradedFallback || !currentSnap.slots[idx].degraded);

    const std::int32_t kindVal = static_cast<std::int32_t>(idx);
    if (activeA && activeB) {
      const std::uint32_t w = detail::authoritativeWeight(kindVal);
      comparableWeight += w;
      // 常时间字节比对 64 位脱敏摘要，杜绝时序侧信道。
      const bool equal = ofsl::runtime::l0::ct_equal(
          storedSnap.slots[idx].digestHex,
          currentSnap.slots[idx].digestHex,
          64U);
      if (equal) {
        matchedKinds[matchedKindsCount++] = kindVal;
        matchedWeight += w;
        if (detail::authoritativeUnique(kindVal)) {
          ++matchedUniqueSignals;
        }
      } else {
        changedKinds[changedKindsCount++] = kindVal;
      }
      if (idx == 1U) {
        hasTpmMatched = true;
        tpmMatchedVal = equal;
      }
    } else if (activeA && !activeB) {
      missingInCurrentKinds[missingCount++] = kindVal;
    } else if (!activeA && activeB) {
      addedInCurrentKinds[addedCount++] = kindVal;
    }
  }

  // 纯整数向下取整千分比评分，保证 C++ Core 与 TS/WASM 六端同向量零舍入偏差（P5）。
  const std::uint32_t matchScorePermille = (comparableWeight > 0U)
      ? static_cast<std::uint32_t>(
            (static_cast<std::uint64_t>(matchedWeight) * 1000ULL)
            / static_cast<std::uint64_t>(comparableWeight))
      : 0U;

  ReasonCollector reasons;
  bool matched = true;
  if (!evalA.schemaSupported || !evalB.schemaSupported) {
    matched = false;
    reasons.add("unsupported_schema_version");
  }
  if (std::strcmp(storedSnap.schemaVersion, currentSnap.schemaVersion) != 0) {
    matched = false;
    reasons.add("schema_version_mismatch");
  }
  if (insufficientEntropy && !pol.allowDegradedFallback) {
    matched = false;
    reasons.add("insufficient_entropy");
  }
  if (pol.requireTpmMatchIfPresent && hasTpmMatched && !tpmMatchedVal) {
    matched = false;
    reasons.add("tpm_mismatch");
  }
  if (comparableWeight == 0U) {
    matched = false;
    reasons.add("no_comparable_components");
  } else if (matchScorePermille < pol.minMatchScorePermille) {
    matched = false;
    reasons.add("score_below_threshold");
  }
  if (matchedUniqueSignals < pol.minMatchedUniqueSignals) {
    matched = false;
    reasons.add("insufficient_matched_unique_signals");
  }
  if (pol.hasMaxChangedComponents && changedKindsCount > pol.maxChangedComponents) {
    matched = false;
    reasons.add("too_many_changed_components");
  }
  if (std::strcmp(storedSnap.blacklistVersion, currentSnap.blacklistVersion) != 0) {
    reasons.add("blacklist_version_mismatch");
  }
  if (storedSnap.tpmRateLimited || currentSnap.tpmRateLimited) {
    reasons.add("tpm_rate_limited_degraded");
  }

  // 键严格按 UTF-8 字典序排列（共 13 字段）：
  // addedInCurrentKinds, changedKinds, comparableWeight, confidence, insufficientEntropy,
  // matchScorePermille, matched, matchedKinds, matchedUniqueSignals, matchedWeight,
  // missingInCurrentKinds, reasons, tpmMatched
  detail::CanonicalBuffer json;
  const bool ok = json.appendLit("{\"addedInCurrentKinds\":")
      && json.appendKindArray(addedInCurrentKinds, addedCount)
      && json.appendLit(",\"changedKinds\":")
      && json.appendKindArray(changedKinds, changedKindsCount)
      && json.appendLit(",\"comparableWeight\":") && json.appendUInt32(comparableWeight)
      && json.appendLit(",\"confidence\":") && json.appendInt32(confidence)
      && json.appendLit(",\"insufficientEntropy\":") && json.appendBool(insufficientEntropy)
      && json.appendLit(",\"matchScorePermille\":") && json.appendUInt32(matchScorePermille)
      && json.appendLit(",\"matched\":") && json.appendBool(matched)
      && json.appendLit(",\"matchedKinds\":")
      && json.appendKindArray(matchedKinds, matchedKindsCount)
      && json.appendLit(",\"matchedUniqueSignals\":") && json.appendUInt32(matchedUniqueSignals)
      && json.appendLit(",\"matchedWeight\":") && json.appendUInt32(matchedWeight)
      && json.appendLit(",\"missingInCurrentKinds\":")
      && json.appendKindArray(missingInCurrentKinds, missingCount)
      && json.appendLit(",\"reasons\":") && json.appendReasonArray(reasons.items, reasons.count)
      && json.appendLit(",\"tpmMatched\":")
      && (hasTpmMatched ? json.appendBool(tpmMatchedVal) : json.appendLit("null"))
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return detail::writeJsonOutput(json, out_buf, out_cap, out_len);
}

}  // namespace ofsl::device_identity
