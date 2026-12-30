// 对接 RFC-0046 `@openfsn/ofsl-log-kit` 的 <= 8 KB 结构化诊断摘要构造器。
import {
  DIAGNOSTIC_BUNDLE_MAX_BYTES,
  DIAGNOSTIC_SUMMARY_MAX_BYTES,
  createDiagnosticBundle,
  formatDiagnosticSummaryJson,
  summarizeDiagnostics,
  type DiagnosticEvent,
  type DiagnosticFaultEntry,
} from '@openfsn/ofsl-log-kit';
import type { LogKitDiagnosticSummary, MatrixCaseResult } from './types.js';

const MAX_FAILURE_MESSAGE_CHARS = 180;

export interface FormatMatrixSummaryOptions {
  module: string;
  generatedAt?: string;
  maxBytes?: number;
}

/**
 * 将一组矩阵用例执行结果委托 `@openfsn/ofsl-log-kit` 聚合并裁剪为严格 <= maxBytes（默认 8 KB）的机器摘要。
 */
export function formatMatrixSummaryForLogKit(
  results: readonly MatrixCaseResult[],
  options: FormatMatrixSummaryOptions,
): LogKitDiagnosticSummary {
  const maxBytes = options.maxBytes ?? DIAGNOSTIC_SUMMARY_MAX_BYTES;
  const generatedAt = options.generatedAt ?? new Date().toISOString();

  let passed = 0;
  let failed = 0;
  let blocked = 0;
  let skipped = 0;
  const allFailures: LogKitDiagnosticSummary['failures'] = [];
  const events: Partial<DiagnosticEvent>[] = [];
  const faults: Partial<DiagnosticFaultEntry>[] = [];

  for (let index = 0; index < results.length; index += 1) {
    const item = results[index];
    if (item.status === 'pass') {
      passed += 1;
    } else if (item.status === 'fail') {
      failed += 1;
      const message = truncateMessage(item.errorMessage ?? 'matrix case failed');
      allFailures.push({
        vectorId: item.vectorId,
        adapter: item.adapter,
        ...(item.method ? { method: item.method } : {}),
        ...(typeof item.errorCode === 'number' ? { errorCode: item.errorCode } : {}),
        ...(item.errorName ? { errorName: item.errorName } : {}),
        message,
      });
      events.push({
        timestamp: generatedAt,
        level: 'error',
        module: options.module,
        ...(typeof item.errorCode === 'number' ? { code: item.errorCode } : {}),
        message: `[${item.adapter}] ${item.vectorId}: ${message}`,
      });
      faults.push({
        seq: index + 1,
        timestamp: generatedAt,
        module: options.module,
        code: typeof item.errorCode === 'number' ? item.errorCode : -1,
        sourceLocation: `${item.adapter}:${item.vectorId}${item.method ? `.${item.method}` : ''}`,
        message,
      });
    } else if (item.status === 'blocked') {
      blocked += 1;
      events.push({
        timestamp: generatedAt,
        level: 'warn',
        module: options.module,
        message: `[${item.adapter}] ${item.vectorId}: blocked`,
      });
    } else {
      skipped += 1;
    }
  }

  // 直接复用 @openfsn/ofsl-log-kit 的 DiagnosticBundle 聚合、摘要裁剪与预算校验能力。
  const bundle = createDiagnosticBundle(
    {
      bundleId: `matrix-${options.module}`,
      generatedAt,
      instance: {
        instanceId: `matrix-${options.module}`,
        module: options.module,
        target: 'ci',
      },
      events,
      faults,
    },
    { maxBytes: Math.max(maxBytes, DIAGNOSTIC_BUNDLE_MAX_BYTES) },
  );
  const logSummary = summarizeDiagnostics(bundle, { maxBytes, generatedAt });
  formatDiagnosticSummaryJson(logSummary, maxBytes);

  const status: LogKitDiagnosticSummary['status'] = failed > 0
    ? 'fail'
    : blocked > 0
      ? 'blocked'
      : 'pass';

  const summary: LogKitDiagnosticSummary = {
    schemaVersion: logSummary.schemaVersion,
    source: 'ofsl-matrix-kit',
    module: options.module,
    generatedAt: logSummary.generatedAt,
    status,
    counts: {
      total: results.length,
      passed,
      failed,
      blocked,
      skipped,
    },
    failures: [...allFailures],
    truncated: logSummary.truncated,
    byteLength: 0,
  };

  while (measureBytes(summary) > maxBytes && summary.failures.length > 0) {
    summary.failures.pop();
    summary.truncated = true;
  }

  summary.byteLength = measureBytes(summary);
  return summary;
}

function truncateMessage(message: string): string {
  if (message.length <= MAX_FAILURE_MESSAGE_CHARS) return message;
  return `${message.slice(0, MAX_FAILURE_MESSAGE_CHARS - 3)}...`;
}

function measureBytes(summary: LogKitDiagnosticSummary): number {
  const clone = { ...summary, byteLength: 9999 };
  return Buffer.byteLength(JSON.stringify(clone), 'utf8');
}
