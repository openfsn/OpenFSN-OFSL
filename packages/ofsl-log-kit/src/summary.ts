// 诊断摘要聚合器：产出严格 <= 8 KB 的 diagnostic-summary.json，供 CI 失败快速定位。

import {
  DIAGNOSTIC_SUMMARY_MAX_BYTES,
  type DiagnosticBundle,
  type DiagnosticFaultEntry,
  type DiagnosticLevel,
} from './bundle.js';

export const DIAGNOSTIC_SUMMARY_SCHEMA_VERSION = 'ofsl-diagnostic-summary@1' as const;

export interface DiagnosticSummaryErrorItem {
  timestamp: string;
  module: string;
  code?: number;
  message: string;
}

export interface DiagnosticSummarySpanItem {
  traceId: string;
  spanId: string;
  name: string;
  module: string;
  durationMs: number;
  errorCode?: number;
}

export interface DiagnosticSummary {
  schemaVersion: typeof DIAGNOSTIC_SUMMARY_SCHEMA_VERSION;
  generatedAt: string;
  bundleCount: number;
  truncated: boolean;
  totalEvents: number;
  totalFaults: number;
  totalSpans: number;
  levelCounts: Record<DiagnosticLevel, number>;
  moduleCounts: Record<string, number>;
  errorCodeCounts: Record<string, number>;
  topFaults: DiagnosticFaultEntry[];
  failedSpans: DiagnosticSummarySpanItem[];
  recentErrors: DiagnosticSummaryErrorItem[];
}

export interface SummarizeDiagnosticsOptions {
  maxBytes?: number;
  generatedAt?: string;
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 3))}...`;
}

/**
 * 将一个或多个 DiagnosticBundle 聚合为严格 <= maxBytes（默认 8 KB）的机器诊断摘要。
 */
export function summarizeDiagnostics(
  input: DiagnosticBundle | readonly DiagnosticBundle[],
  options: SummarizeDiagnosticsOptions = {},
): DiagnosticSummary {
  const maxBytes = options.maxBytes ?? DIAGNOSTIC_SUMMARY_MAX_BYTES;
  const bundles: readonly DiagnosticBundle[] = Array.isArray(input) ? input : [input as DiagnosticBundle];

  const levelCounts: Record<DiagnosticLevel, number> = {
    debug: 0,
    info: 0,
    warn: 0,
    error: 0,
    fatal: 0,
  };
  const moduleCounts: Record<string, number> = {};
  const errorCodeCounts: Record<string, number> = {};
  const allFaults: DiagnosticFaultEntry[] = [];
  const failedSpans: DiagnosticSummarySpanItem[] = [];
  const recentErrors: DiagnosticSummaryErrorItem[] = [];

  let totalEvents = 0;
  let totalFaults = 0;
  let totalSpans = 0;
  let sourceTruncated = false;

  for (const bundle of bundles) {
    if (bundle.truncated) sourceTruncated = true;
    totalEvents += bundle.events.length;
    totalFaults += bundle.faults.length;
    totalSpans += bundle.spans.length;

    for (const event of bundle.events) {
      levelCounts[event.level] = (levelCounts[event.level] ?? 0) + 1;
      moduleCounts[event.module] = (moduleCounts[event.module] ?? 0) + 1;
      if (event.code !== undefined) {
        const key = String(event.code);
        errorCodeCounts[key] = (errorCodeCounts[key] ?? 0) + 1;
      }
      if (event.level === 'error' || event.level === 'fatal') {
        recentErrors.push({
          timestamp: event.timestamp,
          module: event.module,
          ...(event.code !== undefined ? { code: event.code } : {}),
          message: truncateText(event.message, 200),
        });
      }
    }

    for (const fault of bundle.faults) {
      moduleCounts[fault.module] = (moduleCounts[fault.module] ?? 0) + 1;
      const key = String(fault.code);
      errorCodeCounts[key] = (errorCodeCounts[key] ?? 0) + 1;
      allFaults.push({
        ...fault,
        message: truncateText(fault.message, 200),
      });
    }

    for (const span of bundle.spans) {
      moduleCounts[span.module] = (moduleCounts[span.module] ?? 0) + 1;
      if (span.status === 'error') {
        if (span.errorCode !== undefined) {
          const key = String(span.errorCode);
          errorCodeCounts[key] = (errorCodeCounts[key] ?? 0) + 1;
        }
        failedSpans.push({
          traceId: span.traceId,
          spanId: span.spanId,
          name: span.name,
          module: span.module,
          durationMs: span.durationMs,
          ...(span.errorCode !== undefined ? { errorCode: span.errorCode } : {}),
        });
      }
    }
  }

  // 按时间/序号倒序保留最关键的近期故障与错误。
  allFaults.sort((a, b) => b.seq - a.seq);
  recentErrors.sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));

  const summary: DiagnosticSummary = {
    schemaVersion: DIAGNOSTIC_SUMMARY_SCHEMA_VERSION,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    bundleCount: bundles.length,
    truncated: sourceTruncated,
    totalEvents,
    totalFaults,
    totalSpans,
    levelCounts,
    moduleCounts: sortRecord(moduleCounts),
    errorCodeCounts: sortRecord(errorCodeCounts),
    topFaults: allFaults.slice(0, 20),
    failedSpans: failedSpans.slice(0, 20),
    recentErrors: recentErrors.slice(0, 20),
  };

  // 为末尾换行符预留 1 字节，保证格式化落盘后严格不超过 maxBytes。
  return fitSummaryToBudget(summary, Math.max(0, maxBytes - 1));
}

function fitSummaryToBudget(summary: DiagnosticSummary, maxBytes: number): DiagnosticSummary {
  while (Buffer.byteLength(JSON.stringify(summary), 'utf8') > maxBytes) {
    summary.truncated = true;
    if (summary.recentErrors.length > 0) {
      summary.recentErrors.pop();
      continue;
    }
    if (summary.failedSpans.length > 0) {
      summary.failedSpans.pop();
      continue;
    }
    if (summary.topFaults.length > 0) {
      summary.topFaults.pop();
      continue;
    }
    const moduleKeys = Object.keys(summary.moduleCounts);
    if (moduleKeys.length > 5) {
      delete summary.moduleCounts[moduleKeys[moduleKeys.length - 1]];
      continue;
    }
    const codeKeys = Object.keys(summary.errorCodeCounts);
    if (codeKeys.length > 5) {
      delete summary.errorCodeCounts[codeKeys[codeKeys.length - 1]];
      continue;
    }
    break;
  }
  return summary;
}

function sortRecord(record: Record<string, number>): Record<string, number> {
  const sorted: Record<string, number> = {};
  for (const key of Object.keys(record).sort()) {
    sorted[key] = record[key];
  }
  return sorted;
}

/**
 * 确定性序列化诊断摘要并确保 UTF-8 字节数不超过预算上限。
 */
export function formatDiagnosticSummaryJson(
  summary: DiagnosticSummary,
  maxBytes: number = DIAGNOSTIC_SUMMARY_MAX_BYTES,
): string {
  // 预留 1 字节给末尾 '\n'，防止恰好等于 maxBytes 的 JSON 在追加换行后误触发 RangeError。
  const jsonBudget = Math.max(0, maxBytes - 1);
  const bounded = fitSummaryToBudget({
    ...summary,
    moduleCounts: { ...summary.moduleCounts },
    errorCodeCounts: { ...summary.errorCodeCounts },
    topFaults: [...summary.topFaults],
    failedSpans: [...summary.failedSpans],
    recentErrors: [...summary.recentErrors],
  }, jsonBudget);
  const compact = `${JSON.stringify(bounded)}\n`;
  if (Buffer.byteLength(compact, 'utf8') > maxBytes) {
    throw new RangeError(`diagnostic summary 无法收敛至 ${maxBytes} 字节以内`);
  }
  return compact;
}
