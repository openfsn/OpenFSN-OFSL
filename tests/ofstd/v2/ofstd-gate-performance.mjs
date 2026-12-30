import assert from 'node:assert/strict';

export const OFSTD_UNIFIED_GATE_BUDGET_MS = 9 * 60 * 1000;

export function assertOfstdUnifiedGateBudget(totalDurationMs) {
  assert.ok(Number.isFinite(totalDurationMs) && totalDurationMs >= 0,
    'OFSTD统一门禁耗时必须是非负有限数值');
  assert.ok(
    totalDurationMs <= OFSTD_UNIFIED_GATE_BUDGET_MS,
    `OFSTD统一门禁超过性能预算：${totalDurationMs}ms > ${OFSTD_UNIFIED_GATE_BUDGET_MS}ms`,
  );
}
