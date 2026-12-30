// @aiep ofsl-logger-plan-0002-diagnostic-and-log-kit#feature/logger0002-logger-v2-diagnostic
// logger 诊断快照导出模块：聚合 Layer 0 64 槽故障环与会话状态，严格输出 <= 10 KB DiagnosticBundle v1。
#include "logger_internal.hpp"

#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../runtime/ofsn_runtime_debug.h"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <utility>

namespace ofsl::logger {
namespace {

constexpr std::size_t kMaxBundleEvents = 32U;
constexpr std::size_t kMaxBundleSpans = 32U;
constexpr std::size_t kMaxBundleFaults = 16U;
constexpr std::size_t kMaxBundleMessageBytes = 384U;

struct ParsedFaultItem final {
  std::uint64_t seq = 0U;
  std::int64_t code = -1;
  std::uint64_t line = 0U;
  ofsl::ofstd::TextStorage summary;
  ofsl::ofstd::TextStorage file;
};

struct FaultRingSummary final {
  std::uint64_t count = 0U;
  std::uint64_t dropped = 0U;
  ofsl::ofstd::ValueStorage<ParsedFaultItem> items;
};

bool readNonNegativeU64(const ofsl::ofstd::CanonicalJsonValue* node, std::uint64_t& out) noexcept {
  if (node == nullptr) return false;
  if (node->kind == ofsl::ofstd::CanonicalJsonValue::Kind::unsigned_integer) {
    out = node->unsignedValue;
    return true;
  }
  if (node->kind == ofsl::ofstd::CanonicalJsonValue::Kind::signed_integer && node->signedValue >= 0) {
    out = static_cast<std::uint64_t>(node->signedValue);
    return true;
  }
  return false;
}

bool readSignedI64(const ofsl::ofstd::CanonicalJsonValue* node, std::int64_t& out) noexcept {
  if (node == nullptr) return false;
  if (node->kind == ofsl::ofstd::CanonicalJsonValue::Kind::signed_integer) {
    out = node->signedValue;
    return true;
  }
  if (node->kind == ofsl::ofstd::CanonicalJsonValue::Kind::unsigned_integer) {
    out = static_cast<std::int64_t>(node->unsignedValue);
    return true;
  }
  return false;
}

void copyStringMember(const ofsl::ofstd::CanonicalJsonValue* node, ofsl::ofstd::TextStorage& out) {
  if (node == nullptr || node->kind != ofsl::ofstd::CanonicalJsonValue::Kind::string) return;
  out.assign(node->stringValue.data(), node->stringValue.size());
}

FaultRingSummary readRuntimeFaultSummary() {
  FaultRingSummary summary;
  std::uint64_t needed = 0U;
  ofsn_status_t st = ofsn_debug_read_faults(nullptr, 0U, &needed);
  if ((st != OFSN_OK && st != OFSN_ERR_BUFFER_TOO_SMALL) || needed == 0U || needed > 262144U) {
    return summary;
  }
  ofsl::ofstd::ByteStorage buf(static_cast<std::size_t>(needed));
  st = ofsn_debug_read_faults(buf.data(), needed, &needed);
  if (st != OFSN_OK || needed == 0U) return summary;
  buf.resize(static_cast<std::size_t>(needed));

  ofsl::ofstd::CanonicalJsonValue root;
  if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(buf, root)) {
    return summary;
  }

  (void)readNonNegativeU64(root.findMember("count"), summary.count);
  (void)readNonNegativeU64(root.findMember("dropped"), summary.dropped);
  const auto* faultsNode = root.findMember("faults");
  if (faultsNode != nullptr && faultsNode->kind == ofsl::ofstd::CanonicalJsonValue::Kind::array) {
    for (const auto& entry : faultsNode->elements) {
      if (entry.kind != ofsl::ofstd::CanonicalJsonValue::Kind::object) continue;
      ParsedFaultItem item;
      (void)readNonNegativeU64(entry.findMember("sequence"), item.seq);
      (void)readSignedI64(entry.findMember("status"), item.code);
      (void)readNonNegativeU64(entry.findMember("line"), item.line);
      copyStringMember(entry.findMember("summary"), item.summary);
      copyStringMember(entry.findMember("file"), item.file);
      summary.items.push_back(std::move(item));
    }
  }

  if (summary.items.size() > kMaxBundleFaults) {
    const std::size_t startIdx = summary.items.size() - kMaxBundleFaults;
    ofsl::ofstd::ValueStorage<ParsedFaultItem> tail;
    tail.reserve(kMaxBundleFaults);
    for (std::size_t i = startIdx; i < summary.items.size(); ++i) {
      tail.push_back(std::move(summary.items[i]));
    }
    summary.items = std::move(tail);
  }
  return summary;
}

struct BundleEvent final {
  char timestamp[32]{};
  const char* level = "info";
  ofsl::ofstd::TextStorage message;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> spanId;
  ofsl::ofstd::Optional<LoggerContextMap> context;
};

struct BundleSpan final {
  char traceId[32]{};
  ofsl::ofstd::TextStorage spanId;
  ofsl::ofstd::TextStorage name;
  std::uint64_t startMs = 0U;
  std::uint64_t durationMs = 0U;
  bool ok = true;
};

bool renderDiagnosticBundleJson(
    const char* bundleId,
    const char* generatedAt,
    const ofsl::ofstd::TextStorage& instanceId,
    const bool truncated,
    const ofsl::ofstd::ValueStorage<BundleEvent>& events,
    const ofsl::ofstd::ValueStorage<ParsedFaultItem>& faults,
    const ofsl::ofstd::ValueStorage<BundleSpan>& spans,
    const bool includeMetadata,
    const ofsn_logger_session_t& session,
    const FaultRingSummary& faultSummary,
    ofsl::ofstd::TextStorage& out) {
#if defined(__EMSCRIPTEN__)
  static constexpr const char* kTargetName = "wasm";
#else
  static constexpr const char* kTargetName = "native";
#endif

  using Json = ofsl::ofstd::CanonicalJsonValue;
  auto root = Json::emptyObject();
  root.setMember("schemaVersion", Json::text("ofsl-diagnostic-bundle@1"));
  root.setMember("bundleId", Json::text(bundleId));
  root.setMember("generatedAt", Json::text(generatedAt));

  auto instanceObj = Json::emptyObject();
  instanceObj.setMember("instanceId", Json::text(instanceId.data(), instanceId.size()));
  instanceObj.setMember("module", Json::text("logger"));
  instanceObj.setMember("target", Json::text(kTargetName));
  root.setMember("instance", std::move(instanceObj));
  root.setMember("truncated", Json::boolean(truncated));

  auto eventsArr = Json::emptyArray();
  for (std::size_t i = 0U; i < events.size(); ++i) {
    const BundleEvent& ev = events[i];
    auto evObj = Json::emptyObject();
    evObj.setMember("timestamp", Json::text(ev.timestamp));
    evObj.setMember("level", Json::text(ev.level));
    evObj.setMember("module", Json::text("logger"));
    evObj.setMember("message", Json::text(ev.message.data(), ev.message.size()));
    if (ev.spanId.has_value() && !ev.spanId->empty()) {
      evObj.setMember("spanId", Json::text(ev.spanId->data(), ev.spanId->size()));
    }
    if (ev.context.has_value() && ev.context->size() > 0U) {
      auto ctxObj = Json::emptyObject();
      for (const auto& kv : *ev.context) {
        ctxObj.setMember(
            kv.first.data(),
            kv.first.size(),
            Json::text(kv.second.data(), kv.second.size()));
      }
      evObj.setMember("context", std::move(ctxObj));
    }
    eventsArr.pushElement(std::move(evObj));
  }
  root.setMember("events", std::move(eventsArr));

  auto faultsArr = Json::emptyArray();
  for (std::size_t i = 0U; i < faults.size(); ++i) {
    const ParsedFaultItem& ft = faults[i];
    auto ftObj = Json::emptyObject();
    ftObj.setMember("seq", Json::unsignedInteger(ft.seq));
    ftObj.setMember("timestamp", Json::text(generatedAt));
    ftObj.setMember("module", Json::text("logger"));
    ftObj.setMember("code", Json::signedInteger(ft.code));
    if (!ft.file.empty()) {
      char locBuf[256]{};
      std::snprintf(locBuf, sizeof(locBuf), "%s:%llu",
          ft.file.c_str(), static_cast<unsigned long long>(ft.line));
      ftObj.setMember("sourceLocation", Json::text(locBuf));
    }
    ftObj.setMember("message", Json::text(ft.summary.data(), ft.summary.size()));
    faultsArr.pushElement(std::move(ftObj));
  }
  root.setMember("faults", std::move(faultsArr));

  auto spansArr = Json::emptyArray();
  for (std::size_t i = 0U; i < spans.size(); ++i) {
    const BundleSpan& sp = spans[i];
    auto spObj = Json::emptyObject();
    spObj.setMember("traceId", Json::text(sp.traceId));
    spObj.setMember("spanId", Json::text(sp.spanId.data(), sp.spanId.size()));
    spObj.setMember("name", Json::text(sp.name.data(), sp.name.size()));
    spObj.setMember("module", Json::text("logger"));
    spObj.setMember("startMs", Json::unsignedInteger(sp.startMs));
    spObj.setMember("durationMs", Json::unsignedInteger(sp.durationMs));
    spObj.setMember("status", Json::text(sp.ok ? "ok" : "error"));
    spansArr.pushElement(std::move(spObj));
  }
  root.setMember("spans", std::move(spansArr));

  if (includeMetadata) {
    auto metaObj = Json::emptyObject();
    metaObj.setMember("serviceName", Json::text(session.serviceName.data(), session.serviceName.size()));
    metaObj.setMember("capacity", Json::unsignedInteger(session.capacity));
    metaObj.setMember("ringCount", Json::unsignedInteger(session.ringCount));
    metaObj.setMember("emittedCount", Json::unsignedInteger(session.emittedCount));
    metaObj.setMember("droppedCount", Json::unsignedInteger(session.droppedCount));
    metaObj.setMember("activeSpanCount", Json::unsignedInteger(session.activeSpanCount));
    metaObj.setMember("completedSpanCount", Json::unsignedInteger(session.completedSpanCount));
    metaObj.setMember("sinkKind", Json::text(detail::sinkKindName(session.sinkKind)));
    metaObj.setMember("sinkSlotId", Json::text(session.sinkSlotId.data(), session.sinkSlotId.size()));
    metaObj.setMember("faultRingCount", Json::unsignedInteger(faultSummary.count));
    metaObj.setMember("faultRingDropped", Json::unsignedInteger(faultSummary.dropped));
    root.setMember("metadata", std::move(metaObj));
  }

  return ofsl::ofstd::tryEncodeCanonicalJsonText(root, out) && !out.empty();
}

}  // namespace

ofsn_status_t LoggerCore::dumpDiagnostics(
    ofsn_logger_session_t* session,
    std::uint8_t* outBuf,
    const std::uint64_t outCap,
    std::uint64_t* outLen) {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0U) return OFSN_ERR_NULL_PTR;

  detail::SessionLease lease(session);
  if (lease.get() == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  FaultRingSummary faultSummary = readRuntimeFaultSummary();
  ofsl::ofstd::ValueStorage<BundleEvent> events;
  ofsl::ofstd::ValueStorage<BundleSpan> spans;
  ofsl::ofstd::TextStorage instanceId;
  char bundleId[24]{};
  char generatedAt[32]{};
  const std::uint64_t nowWallMs = detail::readWallMs();
  detail::formatIso8601Utc(nowWallMs, generatedAt, sizeof(generatedAt));

  ofsn_logger_session snapshotMeta;
  bool wasTruncated = false;

  {
    std::lock_guard<std::mutex> lock(lease.get()->mutex);
    auto& state = *lease.get();
    const std::uint64_t seq = state.bundleSeq;
    std::snprintf(bundleId, sizeof(bundleId), "bundle-%08llx", static_cast<unsigned long long>(seq));
    instanceId = state.serviceName.empty() ? "logger-session" : state.serviceName;

    snapshotMeta.serviceName = state.serviceName;
    snapshotMeta.capacity = state.capacity;
    snapshotMeta.ringCount = state.ringCount;
    snapshotMeta.emittedCount = state.emittedCount;
    snapshotMeta.droppedCount = state.droppedCount;
    snapshotMeta.activeSpanCount = state.activeSpanCount;
    snapshotMeta.completedSpanCount = state.completedSpanCount;
    snapshotMeta.sinkKind = state.sinkKind;
    snapshotMeta.sinkSlotId = state.sinkSlotId;
    wasTruncated = state.droppedCount > 0U;

    const std::size_t evTake = state.ringCount > kMaxBundleEvents ? kMaxBundleEvents : state.ringCount;
    const std::size_t evSkip = state.ringCount - evTake;
    events.reserve(evTake);
    for (std::size_t i = 0U; i < evTake; ++i) {
      const std::uint32_t idx = (state.ringHead + static_cast<std::uint32_t>(evSkip + i)) % state.capacity;
      const auto& slot = state.ring[idx];
      if (!slot.used) continue;
      BundleEvent ev;
      detail::formatIso8601Utc(slot.wallMs, ev.timestamp, sizeof(ev.timestamp));
      ev.level = detail::levelToBundleString(slot.level);
      bool msgTrunc = false;
      detail::truncateUtf8Bounded(slot.message.data(), slot.message.size(), kMaxBundleMessageBytes, ev.message, msgTrunc);
      if (slot.truncated || msgTrunc) wasTruncated = true;
      ev.spanId = slot.spanId;
      ev.context = slot.context;
      events.push_back(std::move(ev));
    }

    const std::size_t spTake = state.spans.size() > kMaxBundleSpans ? kMaxBundleSpans : state.spans.size();
    const std::size_t spSkip = state.spans.size() - spTake;
    spans.reserve(spTake);
    for (std::size_t i = 0U; i < spTake; ++i) {
      const auto& spSlot = state.spans[spSkip + i];
      if (!spSlot.used) continue;
      BundleSpan sp;
      std::snprintf(sp.traceId, sizeof(sp.traceId), "tr-%016llx", static_cast<unsigned long long>(spSlot.seq));
      sp.spanId = spSlot.spanId;
      sp.name = spSlot.name;
      sp.startMs = spSlot.startMs;
      sp.durationMs = spSlot.closed ? (spSlot.durationNs / 1000000ULL) : 0ULL;
      sp.ok = spSlot.ok;
      spans.push_back(std::move(sp));
    }
  }

  bool includeMetadata = true;
  ofsl::ofstd::TextStorage json;
  if (!renderDiagnosticBundleJson(
          bundleId, generatedAt, instanceId, wasTruncated,
          events, faultSummary.items, spans, includeMetadata, snapshotMeta, faultSummary, json)) {
    return OFSN_ERR_INTERNAL;
  }

  // 严格遵守 DiagnosticBundle <= 10 KB 硬预算，优先保留故障环与错误事件。
  while (json.size() > detail::kMaxDiagnosticBundleBytes) {
    wasTruncated = true;
    if (!events.empty()) {
      std::size_t dropIdx = 0U;
      bool foundNonError = false;
      for (std::size_t i = 0U; i < events.size(); ++i) {
        if (std::strcmp(events[i].level, "error") != 0) {
          dropIdx = i;
          foundNonError = true;
          break;
        }
      }
      if (!foundNonError) dropIdx = 0U;
      events.erase(events.begin() + static_cast<std::ptrdiff_t>(dropIdx));
    } else if (!spans.empty()) {
      std::size_t dropIdx = 0U;
      bool foundOk = false;
      for (std::size_t i = 0U; i < spans.size(); ++i) {
        if (spans[i].ok) {
          dropIdx = i;
          foundOk = true;
          break;
        }
      }
      if (!foundOk) dropIdx = 0U;
      spans.erase(spans.begin() + static_cast<std::ptrdiff_t>(dropIdx));
    } else if (!faultSummary.items.empty()) {
      faultSummary.items.erase(faultSummary.items.begin());
    } else if (includeMetadata) {
      includeMetadata = false;
    } else {
      break;
    }
    if (!renderDiagnosticBundleJson(
            bundleId, generatedAt, instanceId, wasTruncated,
            events, faultSummary.items, spans, includeMetadata, snapshotMeta, faultSummary, json)) {
      return OFSN_ERR_INTERNAL;
    }
  }

  *outLen = static_cast<std::uint64_t>(json.size());
  if (outBuf == nullptr) return OFSN_OK;
  if (outCap < static_cast<std::uint64_t>(json.size())) return OFSN_ERR_BUFFER_TOO_SMALL;

  {
    std::lock_guard<std::mutex> lock(lease.get()->mutex);
    ++lease.get()->bundleSeq;
  }

  if (!json.empty()) {
    std::memcpy(outBuf, json.data(), json.size());
  }
  return OFSN_OK;
}

}  // namespace ofsl::logger
