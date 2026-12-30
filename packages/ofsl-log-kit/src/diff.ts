// 诊断包基线与候选对比模块：识别新增错误码、故障增量与失败 span 回归。

import type { DiagnosticBundle, DiagnosticLevel } from './bundle.js';
import { summarizeDiagnostics, type DiagnosticSummarySpanItem } from './summary.js';

export interface ErrorCodeDelta {
  code: string;
  baselineCount: number;
  candidateCount: number;
  delta: number;
}

export interface DiagnosticDiffResult {
  baselineBundleId: string;
  candidateBundleId: string;
  eventDelta: number;
  faultDelta: number;
  spanDelta: number;
  levelDeltas: Record<DiagnosticLevel, number>;
  newErrorCodes: string[];
  resolvedErrorCodes: string[];
  errorCodeDeltas: ErrorCodeDelta[];
  newFaultModules: string[];
  newFailedSpans: DiagnosticSummarySpanItem[];
  hasRegression: boolean;
}

/**
 * 对比基线与候选 DiagnosticBundle，输出回归与收敛差异。
 */
export function diffDiagnostics(
  baseline: DiagnosticBundle,
  candidate: DiagnosticBundle,
): DiagnosticDiffResult {
  const baseSummary = summarizeDiagnostics(baseline);
  const candSummary = summarizeDiagnostics(candidate);

  const levels: DiagnosticLevel[] = ['debug', 'info', 'warn', 'error', 'fatal'];
  const levelDeltas = Object.fromEntries(
    levels.map((level) => [level, candSummary.levelCounts[level] - baseSummary.levelCounts[level]]),
  ) as Record<DiagnosticLevel, number>;

  const allCodes = new Set([
    ...Object.keys(baseSummary.errorCodeCounts),
    ...Object.keys(candSummary.errorCodeCounts),
  ]);
  const newErrorCodes: string[] = [];
  const resolvedErrorCodes: string[] = [];
  const errorCodeDeltas: ErrorCodeDelta[] = [];

  for (const code of [...allCodes].sort()) {
    const baselineCount = baseSummary.errorCodeCounts[code] ?? 0;
    const candidateCount = candSummary.errorCodeCounts[code] ?? 0;
    const delta = candidateCount - baselineCount;
    if (baselineCount === 0 && candidateCount > 0) newErrorCodes.push(code);
    if (baselineCount > 0 && candidateCount === 0) resolvedErrorCodes.push(code);
    if (delta !== 0) {
      errorCodeDeltas.push({ code, baselineCount, candidateCount, delta });
    }
  }

  const baseFaultModules = new Set(baseline.faults.map((f) => f.module));
  const newFaultModules = [...new Set(candidate.faults.map((f) => f.module))]
    .filter((mod) => !baseFaultModules.has(mod))
    .sort();

  const baseFailedKeys = new Set(baseSummary.failedSpans.map((s) => `${s.module}:${s.name}:${s.errorCode ?? ''}`));
  const newFailedSpans = candSummary.failedSpans.filter(
    (s) => !baseFailedKeys.has(`${s.module}:${s.name}:${s.errorCode ?? ''}`),
  );

  const hasRegression = newErrorCodes.length > 0
    || newFailedSpans.length > 0
    || levelDeltas.error > 0
    || levelDeltas.fatal > 0
    || candSummary.totalFaults > baseSummary.totalFaults;

  return {
    baselineBundleId: baseline.bundleId,
    candidateBundleId: candidate.bundleId,
    eventDelta: candSummary.totalEvents - baseSummary.totalEvents,
    faultDelta: candSummary.totalFaults - baseSummary.totalFaults,
    spanDelta: candSummary.totalSpans - baseSummary.totalSpans,
    levelDeltas,
    newErrorCodes,
    resolvedErrorCodes,
    errorCodeDeltas,
    newFaultModules,
    newFailedSpans,
    hasRegression,
  };
}
