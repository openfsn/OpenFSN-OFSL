// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// observability 模块公开契约结构体与 C ABI 锚点声明（受限基数 Metrics、脱敏 Stacktrace 与 W3C Trace Context）。
#ifndef OPENFSN_OFSL_CPP_CORE_OBSERVABILITY_OBSERVABILITY_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_OBSERVABILITY_OBSERVABILITY_CORE_H_

#include "../../c_api/ofsn_observability.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_status.h"

#include <cmath>
#include <cstdint>

namespace ofsl::observability {

// 指标注册表创建选项。
struct MetricsRegistryOptions final {
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> namespaceId;
  ofsl::ofstd::Optional<std::uint32_t> maxLabelCardinality;
  ofsl::ofstd::Optional<std::uint32_t> maxSeries;
};

// 单个指标标签键值对。
struct MetricLabel final {
  ofsl::ofstd::TextStorage key;
  ofsl::ofstd::TextStorage value;
};

// 堆栈脱敏与截断选项。
struct StacktraceSanitizeOptions final {
  ofsl::ofstd::Optional<std::uint32_t> maxFrames;
  ofsl::ofstd::Optional<bool> redactAddresses;
  ofsl::ofstd::Optional<bool> redactUserPaths;
  ofsl::ofstd::Optional<bool> redactSecrets;
};

// 脱敏与截断后的堆栈结果。
struct SanitizedStacktrace final {
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> frames;
  std::uint32_t totalFrames = 0U;
  std::uint32_t droppedFrames = 0U;
  bool truncated = false;
  std::uint32_t redactedAddressCount = 0U;
  std::uint32_t redactedPathCount = 0U;
  std::uint32_t redactedSecretCount = 0U;
};

// W3C Trace Context traceparent 解析结果。
struct TraceParentInfo final {
  ofsl::ofstd::TextStorage version;
  ofsl::ofstd::TextStorage traceId;
  ofsl::ofstd::TextStorage parentId;
  ofsl::ofstd::TextStorage traceFlags;
  bool sampled = false;
};

// W3C Trace Context tracestate 单个成员。
struct TraceStateEntry final {
  ofsl::ofstd::TextStorage key;
  ofsl::ofstd::TextStorage value;
};

// W3C Trace Context tracestate 校验与脱敏结果。
struct SanitizedTraceState final {
  ofsl::ofstd::TextStorage header;
  ofsl::ofstd::ValueStorage<TraceStateEntry> entries;
  std::uint32_t droppedCount = 0U;
};

ofsn_status_t createRegistry(
    const std::uint8_t* options,
    std::uint64_t options_len,
    ofsn_observability_metrics_registry_t** out_handle) noexcept;

ofsn_status_t recordCounter(
    ofsn_observability_metrics_registry_t* registry,
    const char* name,
    std::uint64_t name_len,
    double delta,
    const std::uint8_t* labels,
    std::uint64_t labels_len) noexcept;

ofsn_status_t recordGauge(
    ofsn_observability_metrics_registry_t* registry,
    const char* name,
    std::uint64_t name_len,
    double value,
    const std::uint8_t* labels,
    std::uint64_t labels_len) noexcept;

ofsn_status_t recordHistogram(
    ofsn_observability_metrics_registry_t* registry,
    const char* name,
    std::uint64_t name_len,
    double value,
    const std::uint8_t* labels,
    std::uint64_t labels_len) noexcept;

ofsn_status_t exportMetrics(
    ofsn_observability_metrics_registry_t* registry,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t destroyRegistry(
    ofsn_observability_metrics_registry_t* registry) noexcept;

ofsn_status_t sanitizeStacktrace(
    const char* raw_stacktrace,
    std::uint64_t raw_stacktrace_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t parseTraceParent(
    const char* header,
    std::uint64_t header_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t formatTraceParent(
    const char* trace_id,
    std::uint64_t trace_id_len,
    const char* parent_id,
    std::uint64_t parent_id_len,
    std::int32_t sampled,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t sanitizeTraceState(
    const char* header,
    std::uint64_t header_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t ownerCleanup() noexcept;

}  // namespace ofsl::observability

#endif  // OPENFSN_OFSL_CPP_CORE_OBSERVABILITY_OBSERVABILITY_CORE_H_
