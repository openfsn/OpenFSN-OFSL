// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// observability Metrics Core 实现：独立 14 位代际句柄表、锁分离并发安全、O(1) 开放寻址基数表（<=1024）与脱敏规范导出。
#include "observability_core.h"
#include "observability_internal.hpp"

#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <atomic>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <utility>

namespace ofsl::observability {
namespace {

inline constexpr std::size_t kHandleSlotBits = 14U;
inline constexpr std::size_t kMaxNamespaceBytes = 64U;
inline constexpr std::size_t kMaxMetricNameBytes = 128U;
inline constexpr std::size_t kMaxLabelKeyBytes = 64U;
inline constexpr std::size_t kMaxLabelValueBytes = 256U;
inline constexpr std::size_t kMaxLabelsPerRecord = 32U;
inline constexpr std::size_t kHistogramBucketCount = 11U;
inline constexpr double kHistogramBounds[kHistogramBucketCount] = {
    0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0};

enum class MetricKind : std::uint8_t { Counter = 1U, Gauge = 2U, Histogram = 3U };

bool isValidMetricName(const char* const name, const std::size_t len) noexcept {
  if (name == nullptr || len == 0U || len > kMaxMetricNameBytes) return false;
  const char c0 = name[0];
  if (!((c0 >= 'A' && c0 <= 'Z') || (c0 >= 'a' && c0 <= 'z') || c0 == '_' || c0 == ':')) {
    return false;
  }
  for (std::size_t i = 1U; i < len; ++i) {
    const char c = name[i];
    if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
          || (c >= '0' && c <= '9') || c == '_' || c == ':')) {
      return false;
    }
  }
  return true;
}

bool isValidLabelKey(const char* const key, const std::size_t len) noexcept {
  if (key == nullptr || len == 0U || len > kMaxLabelKeyBytes) return false;
  // 拒绝 Prometheus/OpenMetrics 保留双下划线前缀 "__"。
  if (len >= 2U && key[0] == '_' && key[1] == '_') return false;
  const char c0 = key[0];
  if (!((c0 >= 'A' && c0 <= 'Z') || (c0 >= 'a' && c0 <= 'z') || c0 == '_')) return false;
  for (std::size_t i = 1U; i < len; ++i) {
    const char c = key[i];
    if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_')) {
      return false;
    }
  }
  return true;
}

bool isValidNamespaceId(const char* const ns, const std::size_t len) noexcept {
  if (ns == nullptr || len == 0U || len > kMaxNamespaceBytes) return false;
  return isValidLabelKey(ns, len);
}

struct ParsedRegistryOptions final {
  char namespaceId[kMaxNamespaceBytes + 1U]{};
  std::size_t namespaceIdLen = 0U;
  bool hasMaxLabelCardinality = false;
  std::uint32_t maxLabelCardinality = static_cast<std::uint32_t>(OFSN_LIMIT_METRICS_MAX_LABEL_CARDINALITY_DEFAULT);
  bool hasMaxSeries = false;
  std::uint32_t maxSeries = static_cast<std::uint32_t>(detail::kMaxSeriesHardLimit);
};

ofsn_status_t parseRegistryOptionsJson(
    const std::uint8_t* const input,
    const std::uint64_t inputLen,
    ParsedRegistryOptions* const out) noexcept {
  *out = ParsedRegistryOptions{};
  if (input == nullptr && inputLen == 0U) return OFSN_OK;
  if (inputLen == 0U) return OFSN_OK;
  if (input == nullptr || inputLen > detail::kMaxOptionsJsonBytes) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  }
  const std::size_t len = static_cast<std::size_t>(inputLen);
  if (!ofsl::runtime::is_valid_utf8(input, len)) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  }

  detail::StrictJsonCursor cur(input, len);
  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  if (ch == 'n') {
    if (!cur.consumeLiteral("null")) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
    cur.skipWs();
    return cur.atEnd() ? OFSN_OK : OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  }
  if (!cur.consume('{')) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  cur.skipWs();
  if (!cur.peek(&ch)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  if (ch == '}') {
    cur.consume('}');
    cur.skipWs();
    return cur.atEnd() ? OFSN_OK : OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  }

  std::uint32_t seenMask = 0U;
  while (true) {
    char key[32]{};
    std::size_t keyLen = 0U;
    if (!cur.parseString(key, sizeof(key), &keyLen) || !cur.consume(':')) {
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
    }
    if (std::strcmp(key, "namespaceId") == 0) {
      if ((seenMask & 1U) != 0U) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      seenMask |= 1U;
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      } else {
        if (!cur.parseString(out->namespaceId, sizeof(out->namespaceId), &out->namespaceIdLen)) {
          return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
        }
        if (!isValidNamespaceId(out->namespaceId, out->namespaceIdLen)) {
          return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
        }
      }
    } else if (std::strcmp(key, "maxLabelCardinality") == 0) {
      if ((seenMask & 2U) != 0U) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      seenMask |= 2U;
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      } else {
        if (!cur.parseUInt32(&out->maxLabelCardinality)) {
          return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
        }
        out->hasMaxLabelCardinality = true;
      }
    } else if (std::strcmp(key, "maxSeries") == 0) {
      if ((seenMask & 4U) != 0U) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      seenMask |= 4U;
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      } else {
        if (!cur.parseUInt32(&out->maxSeries)) {
          return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
        }
        out->hasMaxSeries = true;
      }
    } else {
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
    }

    cur.skipWs();
    if (!cur.peek(&ch)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
    if (ch == ',') { cur.consume(','); continue; }
    if (ch == '}') { cur.consume('}'); break; }
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  }
  cur.skipWs();
  return cur.atEnd() ? OFSN_OK : OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
}

struct ParsedLabelPair final {
  char key[kMaxLabelKeyBytes + 1U]{};
  std::size_t keyLen = 0U;
  char value[kMaxLabelValueBytes + 1U]{};
  std::size_t valueLen = 0U;
};

// 解析并规范化 MetricLabel[] | null：校验键名白名单（禁 __ 前缀与 Histogram 的 le 保留键）、
// 禁止重复键、过滤 CRLF/ANSI/C1/BiDi 并脱敏凭据、UTF-8 安全截断，最后按 key 字典序生成规范标签串。
ofsn_status_t parseAndCanonicalizeLabels(
    const std::uint8_t* const input,
    const std::uint64_t inputLen,
    const bool forbidLeKey,
    detail::TextBuffer& outCanonicalLabels) noexcept {
  outCanonicalLabels.clear();
  if (input == nullptr && inputLen == 0U) return OFSN_OK;
  if (inputLen == 0U) return OFSN_OK;
  if (input == nullptr || inputLen > detail::kMaxLabelsJsonBytes) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
  }
  const std::size_t len = static_cast<std::size_t>(inputLen);
  if (!ofsl::runtime::is_valid_utf8(input, len)) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
  }

  detail::StrictJsonCursor cur(input, len);
  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
  if (ch == 'n') {
    if (!cur.consumeLiteral("null")) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
    cur.skipWs();
    return cur.atEnd() ? OFSN_OK : OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
  }
  if (!cur.consume('[')) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
  cur.skipWs();
  if (!cur.peek(&ch)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
  if (ch == ']') {
    cur.consume(']');
    cur.skipWs();
    return cur.atEnd() ? OFSN_OK : OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
  }

  ParsedLabelPair pairs[kMaxLabelsPerRecord]{};
  std::size_t pairCount = 0U;
  detail::TextBuffer stripped;
  detail::TextBuffer redacted;

  while (true) {
    if (pairCount >= kMaxLabelsPerRecord) {
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
    }
    if (!cur.consume('{')) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
    std::uint32_t seenMask = 0U;
    char rawVal[kMaxLabelValueBytes + 1U]{};
    std::size_t rawValLen = 0U;
    ParsedLabelPair& dst = pairs[pairCount];

    while (true) {
      char field[16]{};
      std::size_t fieldLen = 0U;
      if (!cur.parseString(field, sizeof(field), &fieldLen) || !cur.consume(':')) {
        return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
      }
      if (std::strcmp(field, "key") == 0) {
        if ((seenMask & 1U) != 0U) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
        seenMask |= 1U;
        if (!cur.parseString(dst.key, sizeof(dst.key), &dst.keyLen)
            || !isValidLabelKey(dst.key, dst.keyLen)
            || (forbidLeKey && dst.keyLen == 2U && dst.key[0] == 'l' && dst.key[1] == 'e')) {
          return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
        }
      } else if (std::strcmp(field, "value") == 0) {
        if ((seenMask & 2U) != 0U) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
        seenMask |= 2U;
        if (!cur.parseString(rawVal, sizeof(rawVal), &rawValLen)) {
          return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
        }
      } else {
        return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
      }
      cur.skipWs();
      if (!cur.peek(&ch)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
      if (ch == ',') { cur.consume(','); continue; }
      if (ch == '}') { cur.consume('}'); break; }
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
    }
    if (seenMask != 3U) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;

    // 净化标签值：剔除 ANSI/CRLF/控制符并脱敏凭据；若标签键本身指示凭据则整值脱敏。
    if (!detail::stripAnsiAndControls(rawVal, rawValLen, stripped)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (detail::containsSensitiveKeyword(dst.key, dst.keyLen)) {
      static constexpr char kRedacted[] = "<redacted>";
      std::memcpy(dst.value, kRedacted, sizeof(kRedacted));
      dst.valueLen = sizeof(kRedacted) - 1U;
    } else {
      if (!detail::redactSecretsInText(stripped.data(), stripped.size(), redacted, nullptr)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      const std::size_t copyLen = detail::utf8SafeTruncateLength(
          redacted.data(), redacted.size(), kMaxLabelValueBytes);
      if (copyLen > 0U) std::memcpy(dst.value, redacted.data(), copyLen);
      dst.value[copyLen] = '\0';
      dst.valueLen = copyLen;
    }
    ++pairCount;

    cur.skipWs();
    if (!cur.peek(&ch)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
    if (ch == ',') { cur.consume(','); continue; }
    if (ch == ']') { cur.consume(']'); break; }
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
  }
  cur.skipWs();
  if (!cur.atEnd()) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;

  // 按 key 字典序插入排序并拦截重复标签键。
  for (std::size_t i = 1U; i < pairCount; ++i) {
    ParsedLabelPair tmp = pairs[i];
    std::size_t j = i;
    while (j > 0U && std::strcmp(pairs[j - 1U].key, tmp.key) > 0) {
      pairs[j] = pairs[j - 1U];
      --j;
    }
    pairs[j] = tmp;
  }
  for (std::size_t i = 1U; i < pairCount; ++i) {
    if (std::strcmp(pairs[i - 1U].key, pairs[i].key) == 0) {
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL;
    }
  }

  // 构造 Prometheus 风格规范标签串：k1="v1",k2="v2"（同时作为开放寻址哈希表唯一键成分）。
  for (std::size_t i = 0U; i < pairCount; ++i) {
    if (i > 0U && !outCanonicalLabels.appendChar(',')) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (!outCanonicalLabels.append(pairs[i].key, pairs[i].keyLen)
        || !outCanonicalLabels.appendLit("=\"")) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    for (std::size_t cIdx = 0U; cIdx < pairs[i].valueLen; ++cIdx) {
      const char vc = pairs[i].value[cIdx];
      if (vc == '\\' || vc == '"') {
        if (!outCanonicalLabels.appendChar('\\')) return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      if (!outCanonicalLabels.appendChar(vc)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (!outCanonicalLabels.appendChar('"')) return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return OFSN_OK;
}

struct MetricDescriptor final {
  char* name = nullptr;
  std::size_t nameLen = 0U;
  std::uint64_t hash = 0U;
  MetricKind kind = MetricKind::Counter;
  std::uint32_t labelCardinality = 0U;

  ~MetricDescriptor() noexcept { delete[] name; }
};

struct SeriesRecord final {
  char* metricName = nullptr;
  std::size_t metricNameLen = 0U;
  char* canonicalLabels = nullptr;
  std::size_t canonicalLabelsLen = 0U;
  std::uint64_t hash = 0U;
  MetricKind kind = MetricKind::Counter;
  double value = 0.0;
  std::uint64_t histCount = 0U;
  double histSum = 0.0;
  double histMin = 0.0;
  double histMax = 0.0;
  std::uint64_t histBuckets[kHistogramBucketCount + 1U]{};

  ~SeriesRecord() noexcept {
    delete[] metricName;
    delete[] canonicalLabels;
  }
};

// O(1) 开放寻址指标定义表（按指标名跟踪类型与唯一标签基数）。
class MetricDescTable final {
public:
  MetricDescTable() noexcept = default;
  ~MetricDescTable() noexcept {
    if (buckets_ != nullptr) {
      for (std::size_t i = 0U; i < cap_; ++i) delete buckets_[i];
      delete[] buckets_;
    }
  }
  MetricDescTable(const MetricDescTable&) = delete;
  MetricDescTable& operator=(const MetricDescTable&) = delete;

  MetricDescriptor* find(const char* const name, const std::size_t len, const std::uint64_t hash) const noexcept {
    if (buckets_ == nullptr || cap_ == 0U) return nullptr;
    const std::size_t mask = cap_ - 1U;
    std::size_t idx = static_cast<std::size_t>(hash) & mask;
    for (std::size_t p = 0U; p < cap_; ++p) {
      MetricDescriptor* const d = buckets_[idx];
      if (d == nullptr) return nullptr;
      if (d->hash == hash && d->nameLen == len && std::memcmp(d->name, name, len) == 0) return d;
      idx = (idx + 1U) & mask;
    }
    return nullptr;
  }

  MetricDescriptor* insert(const char* const name, const std::size_t len, const std::uint64_t hash, const MetricKind kind) noexcept {
    if (!ensureCap()) return nullptr;
    auto* const d = new (std::nothrow) MetricDescriptor();
    if (d == nullptr) return nullptr;
    d->name = new (std::nothrow) char[len + 1U];
    if (d->name == nullptr) { delete d; return nullptr; }
    std::memcpy(d->name, name, len);
    d->name[len] = '\0';
    d->nameLen = len;
    d->hash = hash;
    d->kind = kind;
    const std::size_t mask = cap_ - 1U;
    std::size_t idx = static_cast<std::size_t>(hash) & mask;
    while (buckets_[idx] != nullptr) idx = (idx + 1U) & mask;
    buckets_[idx] = d;
    ++count_;
    return d;
  }

private:
  bool ensureCap() noexcept {
    if (buckets_ == nullptr) return rehash(64U);
    if ((count_ + 1U) * 10U >= cap_ * 6U) return rehash(cap_ * 2U);
    return true;
  }

  bool rehash(const std::size_t nextCap) noexcept {
    auto** const next = new (std::nothrow) MetricDescriptor*[nextCap]{};
    if (next == nullptr) return false;
    const std::size_t mask = nextCap - 1U;
    for (std::size_t i = 0U; i < cap_; ++i) {
      MetricDescriptor* const d = buckets_[i];
      if (d == nullptr) continue;
      std::size_t idx = static_cast<std::size_t>(d->hash) & mask;
      while (next[idx] != nullptr) idx = (idx + 1U) & mask;
      next[idx] = d;
    }
    delete[] buckets_;
    buckets_ = next;
    cap_ = nextCap;
    return true;
  }

  MetricDescriptor** buckets_ = nullptr;
  std::size_t cap_ = 0U;
  std::size_t count_ = 0U;
};

// O(1) 开放寻址序列哈希表（按 metricName + canonicalLabels 唯一定位序列）。
class SeriesHashTable final {
public:
  SeriesHashTable() noexcept = default;
  ~SeriesHashTable() noexcept { clear(); }
  SeriesHashTable(const SeriesHashTable&) = delete;
  SeriesHashTable& operator=(const SeriesHashTable&) = delete;

  void clear() noexcept {
    if (buckets_ != nullptr) {
      for (std::size_t i = 0U; i < cap_; ++i) delete buckets_[i];
      delete[] buckets_;
      buckets_ = nullptr;
    }
    cap_ = 0U;
    count_ = 0U;
  }

  std::size_t count() const noexcept { return count_; }
  std::size_t bucketCap() const noexcept { return cap_; }
  SeriesRecord* bucketAt(const std::size_t idx) const noexcept { return buckets_[idx]; }

  static std::uint64_t computeHash(
      const char* const name, const std::size_t nameLen,
      const char* const labels, const std::size_t labelsLen) noexcept {
    std::uint64_t h = detail::fnv1aHash64(name, nameLen);
    h ^= UINT64_C(0x9E3779B97F4A7C15);
    for (std::size_t i = 0U; i < labelsLen; ++i) {
      h ^= static_cast<std::uint8_t>(labels[i]);
      h *= UINT64_C(1099511628211);
    }
    return h == 0U ? UINT64_C(1) : h;
  }

  SeriesRecord* find(
      const char* const name, const std::size_t nameLen,
      const char* const labels, const std::size_t labelsLen,
      const std::uint64_t hash) const noexcept {
    if (buckets_ == nullptr || cap_ == 0U) return nullptr;
    const std::size_t mask = cap_ - 1U;
    std::size_t idx = static_cast<std::size_t>(hash) & mask;
    for (std::size_t p = 0U; p < cap_; ++p) {
      SeriesRecord* const r = buckets_[idx];
      if (r == nullptr) return nullptr;
      if (r->hash == hash && r->metricNameLen == nameLen && r->canonicalLabelsLen == labelsLen
          && std::memcmp(r->metricName, name, nameLen) == 0
          && (labelsLen == 0U || std::memcmp(r->canonicalLabels, labels, labelsLen) == 0)) {
        return r;
      }
      idx = (idx + 1U) & mask;
    }
    return nullptr;
  }

  SeriesRecord* insert(
      const char* const name, const std::size_t nameLen,
      const char* const labels, const std::size_t labelsLen,
      const std::uint64_t hash, const MetricKind kind) noexcept {
    if (!ensureCap()) return nullptr;
    auto* const r = new (std::nothrow) SeriesRecord();
    if (r == nullptr) return nullptr;
    r->metricName = new (std::nothrow) char[nameLen + 1U];
    if (r->metricName == nullptr) { delete r; return nullptr; }
    std::memcpy(r->metricName, name, nameLen);
    r->metricName[nameLen] = '\0';
    r->metricNameLen = nameLen;
    if (labelsLen > 0U) {
      r->canonicalLabels = new (std::nothrow) char[labelsLen + 1U];
      if (r->canonicalLabels == nullptr) { delete r; return nullptr; }
      std::memcpy(r->canonicalLabels, labels, labelsLen);
      r->canonicalLabels[labelsLen] = '\0';
      r->canonicalLabelsLen = labelsLen;
    }
    r->hash = hash;
    r->kind = kind;
    const std::size_t mask = cap_ - 1U;
    std::size_t idx = static_cast<std::size_t>(hash) & mask;
    while (buckets_[idx] != nullptr) idx = (idx + 1U) & mask;
    buckets_[idx] = r;
    ++count_;
    return r;
  }

private:
  bool ensureCap() noexcept {
    if (buckets_ == nullptr) return rehash(64U);
    if ((count_ + 1U) * 10U >= cap_ * 6U) return rehash(cap_ * 2U);
    return true;
  }

  bool rehash(const std::size_t nextCap) noexcept {
    auto** const next = new (std::nothrow) SeriesRecord*[nextCap]{};
    if (next == nullptr) return false;
    const std::size_t mask = nextCap - 1U;
    for (std::size_t i = 0U; i < cap_; ++i) {
      SeriesRecord* const r = buckets_[i];
      if (r == nullptr) continue;
      std::size_t idx = static_cast<std::size_t>(r->hash) & mask;
      while (next[idx] != nullptr) idx = (idx + 1U) & mask;
      next[idx] = r;
    }
    delete[] buckets_;
    buckets_ = next;
    cap_ = nextCap;
    return true;
  }

  SeriesRecord** buckets_ = nullptr;
  std::size_t cap_ = 0U;
  std::size_t count_ = 0U;
};

struct MetricsRegistryInstance final {
  std::mutex opMutex;
  std::atomic<bool> destroyed{false};
  std::uint64_t handleId = 0U;
  char namespaceId[kMaxNamespaceBytes + 1U]{};
  std::size_t namespaceIdLen = 0U;
  std::uint32_t maxLabelCardinality = static_cast<std::uint32_t>(OFSN_LIMIT_METRICS_MAX_LABEL_CARDINALITY_DEFAULT);
  std::uint32_t maxSeries = static_cast<std::uint32_t>(detail::kMaxSeriesHardLimit);
  MetricDescTable metricDescs;
  SeriesHashTable seriesTable;

  void clearAndDestroyLocked() noexcept {
    destroyed.store(true, std::memory_order_release);
    seriesTable.clear();
  }
};

using RegistryHandleTable = ofsl::runtime::l0::GenerationalHandleTable<std::shared_ptr<MetricsRegistryInstance>, kHandleSlotBits>;

struct ObservabilityGlobalState final {
  std::mutex mutex;
  RegistryHandleTable handleTable{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::OsIoDefault),
      RegistryHandleTable::maxPlatformPointerGeneration()};
  std::uint64_t activeHandles[OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_DEFAULT]{};
  std::size_t activeHandleCount = 0U;
};

ObservabilityGlobalState& globalState() noexcept {
  static ObservabilityGlobalState* const inst = new ObservabilityGlobalState();
  return *inst;
}

ofsn_observability_metrics_registry_t* encodeHandle(const std::uint64_t id) noexcept {
  return reinterpret_cast<ofsn_observability_metrics_registry_t*>(static_cast<std::uintptr_t>(id));
}

std::uint64_t decodeHandle(const ofsn_observability_metrics_registry_t* const h) noexcept {
  if (h == nullptr) return 0U;
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(h));
}

void trackHandleLocked(ObservabilityGlobalState& st, const std::uint64_t h) noexcept {
  if (st.activeHandleCount < OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_DEFAULT) {
    st.activeHandles[st.activeHandleCount++] = h;
  }
}

void untrackHandleLocked(ObservabilityGlobalState& st, const std::uint64_t h) noexcept {
  for (std::size_t i = 0U; i < st.activeHandleCount; ++i) {
    if (st.activeHandles[i] == h) {
      st.activeHandles[i] = st.activeHandles[st.activeHandleCount - 1U];
      st.activeHandles[st.activeHandleCount - 1U] = 0U;
      --st.activeHandleCount;
      return;
    }
  }
}

std::shared_ptr<MetricsRegistryInstance> borrowRegistry(
    const ofsn_observability_metrics_registry_t* const h) noexcept {
  const std::uint64_t id = decodeHandle(h);
  if (id == 0U) return nullptr;
  ObservabilityGlobalState& st = globalState();
  std::lock_guard lock(st.mutex);
  auto* const slot = st.handleTable.borrow(id);
  return slot != nullptr ? *slot : nullptr;
}

ofsn_status_t recordMetricCommon(
    ofsn_observability_metrics_registry_t* const registry,
    const char* const name,
    const std::uint64_t nameLen,
    const MetricKind kind,
    const double sample,
    const std::uint8_t* const labels,
    const std::uint64_t labelsLen) noexcept {
  if (registry == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (name == nullptr && nameLen != 0U) return OFSN_ERR_NULL_PTR;
  // 先以 uint64_t 做上界校验再转 std::size_t，防止 WASM32 下 64 位长度截断绕过。
  if (name == nullptr || nameLen == 0U || nameLen > kMaxMetricNameBytes
      || !isValidMetricName(name, static_cast<std::size_t>(nameLen))) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_METRIC_NAME;
  }
  if (!std::isfinite(sample)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_VALUE;
  if (kind == MetricKind::Counter && sample < 0.0) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_VALUE;
  }

  detail::TextBuffer canonicalLabels;
  if (const ofsn_status_t lblSt = parseAndCanonicalizeLabels(
          labels, labelsLen, kind == MetricKind::Histogram, canonicalLabels);
      lblSt != OFSN_OK) {
    return lblSt;
  }

  const auto inst = borrowRegistry(registry);
  if (!inst) return OFSN_ERR_NOT_INITIALIZED;

  std::lock_guard opLock(inst->opMutex);
  if (inst->destroyed.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;

  // 拼接带 namespace 前缀的最终指标名。
  char fullName[kMaxNamespaceBytes + 1U + kMaxMetricNameBytes + 1U]{};
  std::size_t fullNameLen = 0U;
  if (inst->namespaceIdLen > 0U) {
    std::memcpy(fullName, inst->namespaceId, inst->namespaceIdLen);
    fullName[inst->namespaceIdLen] = '_';
    std::memcpy(fullName + inst->namespaceIdLen + 1U, name, static_cast<std::size_t>(nameLen));
    fullNameLen = inst->namespaceIdLen + 1U + static_cast<std::size_t>(nameLen);
  } else {
    std::memcpy(fullName, name, static_cast<std::size_t>(nameLen));
    fullNameLen = static_cast<std::size_t>(nameLen);
  }
  fullName[fullNameLen] = '\0';

  const std::uint64_t nameHash = detail::fnv1aHash64(fullName, fullNameLen);
  MetricDescriptor* desc = inst->metricDescs.find(fullName, fullNameLen, nameHash);
  if (desc != nullptr && desc->kind != kind) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_METRIC_NAME;
  }

  const char* const lblPtr = canonicalLabels.size() > 0U ? canonicalLabels.data() : "";
  const std::size_t lblLen = canonicalLabels.size();
  const std::uint64_t seriesHash = SeriesHashTable::computeHash(fullName, fullNameLen, lblPtr, lblLen);
  SeriesRecord* rec = inst->seriesTable.find(fullName, fullNameLen, lblPtr, lblLen, seriesHash);

  if (rec == nullptr) {
    // 严格执行标签基数硬顶（默认 <= 1024）与总序列硬顶（<= 4096），超限直接返 RESOURCE_EXHAUSTED。
    if (inst->seriesTable.count() >= inst->maxSeries) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (desc != nullptr && desc->labelCardinality >= inst->maxLabelCardinality) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (desc == nullptr) {
      desc = inst->metricDescs.insert(fullName, fullNameLen, nameHash, kind);
      if (desc == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    rec = inst->seriesTable.insert(fullName, fullNameLen, lblPtr, lblLen, seriesHash, kind);
    if (rec == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    ++desc->labelCardinality;
  }

  if (kind == MetricKind::Counter) {
    const double nextVal = rec->value + sample;
    if (!std::isfinite(nextVal)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_VALUE;
    rec->value = nextVal;
  } else if (kind == MetricKind::Gauge) {
    rec->value = sample;
  } else {
    if (rec->histCount == 0U) {
      rec->histMin = sample;
      rec->histMax = sample;
    } else {
      if (sample < rec->histMin) rec->histMin = sample;
      if (sample > rec->histMax) rec->histMax = sample;
    }
    const double nextSum = rec->histSum + sample;
    if (!std::isfinite(nextSum)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_VALUE;
    rec->histSum = nextSum;
    ++rec->histCount;
    for (std::size_t b = 0U; b < kHistogramBucketCount; ++b) {
      if (sample <= kHistogramBounds[b]) ++rec->histBuckets[b];
    }
    ++rec->histBuckets[kHistogramBucketCount];
  }
  return OFSN_OK;
}

int compareSeriesOrder(const SeriesRecord* const a, const SeriesRecord* const b) noexcept {
  const int nameCmp = std::strcmp(a->metricName, b->metricName);
  if (nameCmp != 0) return nameCmp;
  const char* const la = a->canonicalLabels != nullptr ? a->canonicalLabels : "";
  const char* const lb = b->canonicalLabels != nullptr ? b->canonicalLabels : "";
  return std::strcmp(la, lb);
}

const char* metricKindName(const MetricKind kind) noexcept {
  switch (kind) {
    case MetricKind::Counter: return "counter";
    case MetricKind::Gauge: return "gauge";
    case MetricKind::Histogram: return "histogram";
  }
  return "untyped";
}

}  // namespace

ofsn_status_t createRegistry(
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    ofsn_observability_metrics_registry_t** const out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;

  ParsedRegistryOptions parsed{};
  if (const ofsn_status_t optSt = parseRegistryOptionsJson(options, options_len, &parsed);
      optSt != OFSN_OK) {
    return optSt;
  }

  if (parsed.hasMaxLabelCardinality) {
    if (parsed.maxLabelCardinality == 0U) {
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
    }
    if (static_cast<std::uint64_t>(parsed.maxLabelCardinality) > OFSN_LIMIT_METRICS_MAX_LABEL_CARDINALITY_HARD_MAX) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }
  if (parsed.hasMaxSeries) {
    if (parsed.maxSeries == 0U) {
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
    }
    if (parsed.maxSeries > detail::kMaxSeriesHardLimit) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }

  std::shared_ptr<MetricsRegistryInstance> inst;
  const ofsn_status_t allocSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    inst = std::make_shared<MetricsRegistryInstance>();
  });
  if (allocSt != OFSN_OK || !inst) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (parsed.namespaceIdLen > 0U) {
    std::memcpy(inst->namespaceId, parsed.namespaceId, parsed.namespaceIdLen);
    inst->namespaceId[parsed.namespaceIdLen] = '\0';
    inst->namespaceIdLen = parsed.namespaceIdLen;
  }
  inst->maxLabelCardinality = parsed.hasMaxLabelCardinality
      ? parsed.maxLabelCardinality
      : static_cast<std::uint32_t>(OFSN_LIMIT_METRICS_MAX_LABEL_CARDINALITY_DEFAULT);
  inst->maxSeries = parsed.hasMaxSeries
      ? parsed.maxSeries
      : static_cast<std::uint32_t>(detail::kMaxSeriesHardLimit);

  std::uint64_t handleId = 0U;
  {
    ObservabilityGlobalState& st = globalState();
    std::lock_guard lock(st.mutex);
    handleId = st.handleTable.allocate(inst);
    if (handleId == 0U) return OFSN_ERR_RESOURCE_EXHAUSTED;
    inst->handleId = handleId;
    trackHandleLocked(st, handleId);
  }
  *out_handle = encodeHandle(handleId);
  return OFSN_OK;
}

ofsn_status_t recordCounter(
    ofsn_observability_metrics_registry_t* const registry,
    const char* const name,
    const std::uint64_t name_len,
    const double delta,
    const std::uint8_t* const labels,
    const std::uint64_t labels_len) noexcept {
  return recordMetricCommon(registry, name, name_len, MetricKind::Counter, delta, labels, labels_len);
}

ofsn_status_t recordGauge(
    ofsn_observability_metrics_registry_t* const registry,
    const char* const name,
    const std::uint64_t name_len,
    const double value,
    const std::uint8_t* const labels,
    const std::uint64_t labels_len) noexcept {
  return recordMetricCommon(registry, name, name_len, MetricKind::Gauge, value, labels, labels_len);
}

ofsn_status_t recordHistogram(
    ofsn_observability_metrics_registry_t* const registry,
    const char* const name,
    const std::uint64_t name_len,
    const double value,
    const std::uint8_t* const labels,
    const std::uint64_t labels_len) noexcept {
  return recordMetricCommon(registry, name, name_len, MetricKind::Histogram, value, labels, labels_len);
}

ofsn_status_t exportMetrics(
    ofsn_observability_metrics_registry_t* const registry,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (registry == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  const auto inst = borrowRegistry(registry);
  if (!inst) return OFSN_ERR_NOT_INITIALIZED;

  detail::TextBuffer out;
  {
    std::lock_guard opLock(inst->opMutex);
    if (inst->destroyed.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;

    const std::size_t n = inst->seriesTable.count();
    SeriesRecord** sorted = nullptr;
    if (n > 0U) {
      sorted = new (std::nothrow) SeriesRecord*[n]{};
      if (sorted == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
      std::size_t w = 0U;
      for (std::size_t i = 0U; i < inst->seriesTable.bucketCap(); ++i) {
        SeriesRecord* const r = inst->seriesTable.bucketAt(i);
        if (r != nullptr && w < n) sorted[w++] = r;
      }
      // 确定性按 (metricName, canonicalLabels) 字典序排列。
      for (std::size_t i = 1U; i < w; ++i) {
        SeriesRecord* const cur = sorted[i];
        std::size_t j = i;
        while (j > 0U && compareSeriesOrder(sorted[j - 1U], cur) > 0) {
          sorted[j] = sorted[j - 1U];
          --j;
        }
        sorted[j] = cur;
      }

      const char* lastMetric = nullptr;
      bool ok = true;
      for (std::size_t i = 0U; i < w && ok; ++i) {
        const SeriesRecord* const r = sorted[i];
        if (lastMetric == nullptr || std::strcmp(lastMetric, r->metricName) != 0) {
          ok = out.appendLit("# TYPE ")
              && out.append(r->metricName, r->metricNameLen)
              && out.appendChar(' ')
              && out.appendLit(metricKindName(r->kind))
              && out.appendChar('\n');
          lastMetric = r->metricName;
        }
        if (!ok) break;

        if (r->kind == MetricKind::Counter || r->kind == MetricKind::Gauge) {
          ok = out.append(r->metricName, r->metricNameLen);
          if (ok && r->canonicalLabelsLen > 0U) {
            ok = out.appendChar('{')
                && out.append(r->canonicalLabels, r->canonicalLabelsLen)
                && out.appendChar('}');
          }
          ok = ok && out.appendChar(' ') && out.appendDouble(r->value) && out.appendChar('\n');
        } else {
          for (std::size_t b = 0U; b <= kHistogramBucketCount && ok; ++b) {
            ok = out.append(r->metricName, r->metricNameLen) && out.appendLit("_bucket{");
            if (ok && r->canonicalLabelsLen > 0U) {
              ok = out.append(r->canonicalLabels, r->canonicalLabelsLen) && out.appendChar(',');
            }
            ok = ok && out.appendLit("le=\"");
            if (ok) {
              ok = (b < kHistogramBucketCount) ? out.appendDouble(kHistogramBounds[b]) : out.appendLit("+Inf");
            }
            ok = ok && out.appendLit("\"} ") && out.appendUInt64(r->histBuckets[b]) && out.appendChar('\n');
          }
          if (ok) {
            ok = out.append(r->metricName, r->metricNameLen) && out.appendLit("_sum");
            if (ok && r->canonicalLabelsLen > 0U) {
              ok = out.appendChar('{') && out.append(r->canonicalLabels, r->canonicalLabelsLen) && out.appendChar('}');
            }
            ok = ok && out.appendChar(' ') && out.appendDouble(r->histSum) && out.appendChar('\n');
          }
          if (ok) {
            ok = out.append(r->metricName, r->metricNameLen) && out.appendLit("_count");
            if (ok && r->canonicalLabelsLen > 0U) {
              ok = out.appendChar('{') && out.append(r->canonicalLabels, r->canonicalLabelsLen) && out.appendChar('}');
            }
            ok = ok && out.appendChar(' ') && out.appendUInt64(r->histCount) && out.appendChar('\n');
          }
        }
      }
      delete[] sorted;
      if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }
  return detail::writeBufferOutput(out, out_buf, out_cap, out_len);
}

ofsn_status_t destroyRegistry(ofsn_observability_metrics_registry_t* const registry) noexcept {
  if (registry == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  const std::uint64_t id = decodeHandle(registry);
  std::shared_ptr<MetricsRegistryInstance> removed;
  {
    ObservabilityGlobalState& st = globalState();
    std::lock_guard lock(st.mutex);
    if (!st.handleTable.release(id, &removed)) {
      return OFSN_OK;
    }
    untrackHandleLocked(st, id);
  }
  if (removed) {
    {
      std::lock_guard opLock(removed->opMutex);
      removed->clearAndDestroyLocked();
    }
    removed.reset();
  }
  return OFSN_OK;
}

ofsn_status_t ownerCleanup() noexcept {
  // 锁分离分批小数组回收（64 槽避免 WASM 栈压力）：内层作用域先解锁 opMutex，再 reset() 释放，彻底杜绝锁内析构 UAF。
  constexpr std::size_t kDrainBatchSize = 64U;
  while (true) {
    std::shared_ptr<MetricsRegistryInstance> drained[kDrainBatchSize]{};
    std::size_t drainedCount = 0U;
    {
      ObservabilityGlobalState& st = globalState();
      std::lock_guard lock(st.mutex);
      while (st.activeHandleCount > 0U && drainedCount < kDrainBatchSize) {
        const std::uint64_t h = st.activeHandles[st.activeHandleCount - 1U];
        st.activeHandles[st.activeHandleCount - 1U] = 0U;
        --st.activeHandleCount;
        std::shared_ptr<MetricsRegistryInstance> inst;
        if (h != 0U && st.handleTable.release(h, &inst) && inst) {
          drained[drainedCount++] = std::move(inst);
        }
      }
    }
    if (drainedCount == 0U) break;
    for (std::size_t i = 0U; i < drainedCount; ++i) {
      {
        std::lock_guard opLock(drained[i]->opMutex);
        drained[i]->clearAndDestroyLocked();
      }
      drained[i].reset();
    }
  }
  return OFSN_OK;
}

}  // namespace ofsl::observability
