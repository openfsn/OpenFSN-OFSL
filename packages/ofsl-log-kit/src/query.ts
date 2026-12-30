// 诊断包事件过滤查询（query）与分布式调用链追踪时间线构建（trace）。

import type {
  DiagnosticBundle,
  DiagnosticEvent,
  DiagnosticFaultEntry,
  DiagnosticLevel,
  DiagnosticSpan,
} from './bundle.js';

export interface DiagnosticQueryFilter {
  level?: DiagnosticLevel | readonly DiagnosticLevel[];
  module?: string;
  code?: number;
  traceId?: string;
  spanId?: string;
  since?: string;
  until?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface DiagnosticQueryResult {
  totalMatchedEvents: number;
  totalMatchedFaults: number;
  totalMatchedSpans: number;
  events: DiagnosticEvent[];
  faults: DiagnosticFaultEntry[];
  spans: DiagnosticSpan[];
}

export interface TraceTimeline {
  traceId: string;
  startMs: number;
  endMs: number;
  totalDurationMs: number;
  hasErrors: boolean;
  spans: DiagnosticSpan[];
  events: DiagnosticEvent[];
}

export interface TraceDiagnosticsOptions {
  traceId?: string;
}

/**
 * 按级别、模块、错误码、traceId、时间范围与关键字过滤 DiagnosticBundle。
 */
export function queryDiagnostics(
  bundle: DiagnosticBundle,
  filter: DiagnosticQueryFilter = {},
): DiagnosticQueryResult {
  const levelSet = filter.level
    ? new Set(Array.isArray(filter.level) ? filter.level : [filter.level])
    : null;
  const searchLower = filter.search?.toLowerCase();

  const matchedEvents = bundle.events.filter((event) => {
    if (levelSet && !levelSet.has(event.level)) return false;
    if (filter.module && event.module !== filter.module) return false;
    if (filter.code !== undefined && event.code !== filter.code) return false;
    if (filter.traceId && event.traceId !== filter.traceId) return false;
    if (filter.spanId && event.spanId !== filter.spanId) return false;
    if (filter.since && event.timestamp < filter.since) return false;
    if (filter.until && event.timestamp > filter.until) return false;
    if (searchLower) {
      const hay = `${event.module} ${event.message} ${JSON.stringify(event.context ?? {})}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  const matchedFaults = bundle.faults.filter((fault) => {
    if (filter.module && fault.module !== filter.module) return false;
    if (filter.code !== undefined && fault.code !== filter.code) return false;
    if (filter.since && fault.timestamp < filter.since) return false;
    if (filter.until && fault.timestamp > filter.until) return false;
    if (searchLower) {
      const hay = `${fault.module} ${fault.message} ${fault.sourceLocation ?? ''}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  const matchedSpans = bundle.spans.filter((span) => {
    if (filter.module && span.module !== filter.module) return false;
    if (filter.code !== undefined && span.errorCode !== filter.code) return false;
    if (filter.traceId && span.traceId !== filter.traceId) return false;
    if (filter.spanId && span.spanId !== filter.spanId) return false;
    if (searchLower) {
      const hay = `${span.module} ${span.name} ${span.traceId}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  const offset = Math.max(0, filter.offset ?? 0);
  const limit = filter.limit !== undefined && filter.limit >= 0 ? filter.limit : undefined;
  const sliceRange = <T>(items: T[]): T[] => (limit === undefined ? items.slice(offset) : items.slice(offset, offset + limit));

  return {
    totalMatchedEvents: matchedEvents.length,
    totalMatchedFaults: matchedFaults.length,
    totalMatchedSpans: matchedSpans.length,
    events: sliceRange(matchedEvents),
    faults: sliceRange(matchedFaults),
    spans: sliceRange(matchedSpans),
  };
}

/**
 * 按 traceId 重建跨 span 与事件的时间线视图。
 */
export function traceDiagnostics(
  bundle: DiagnosticBundle,
  options: TraceDiagnosticsOptions = {},
): TraceTimeline[] {
  const traceIds = new Set<string>();
  for (const span of bundle.spans) traceIds.add(span.traceId);
  for (const event of bundle.events) {
    if (event.traceId) traceIds.add(event.traceId);
  }
  if (options.traceId) {
    if (!traceIds.has(options.traceId)) return [];
    traceIds.clear();
    traceIds.add(options.traceId);
  }

  const timelines: TraceTimeline[] = [];
  for (const traceId of [...traceIds].sort()) {
    const spans = bundle.spans
      .filter((item) => item.traceId === traceId)
      .slice()
      .sort((a, b) => a.startMs - b.startMs);
    const events = bundle.events
      .filter((item) => item.traceId === traceId)
      .slice()
      .sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));

    const startMs = spans.length > 0 ? Math.min(...spans.map((s) => s.startMs)) : 0;
    const endMs = spans.length > 0 ? Math.max(...spans.map((s) => s.startMs + s.durationMs)) : 0;
    const hasErrors = spans.some((s) => s.status === 'error')
      || events.some((e) => e.level === 'error' || e.level === 'fatal');

    timelines.push({
      traceId,
      startMs,
      endMs,
      totalDurationMs: Math.max(0, endMs - startMs),
      hasErrors,
      spans,
      events,
    });
  }

  return timelines;
}
