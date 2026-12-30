import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export function assertStressContract(config) {
  assert.equal(config.seed, 31031, 'stress seed 必须固定');
  assert.equal(config.workerCount, 4, 'stress 并发度必须固定');
  assert.equal(config.operationBudget, 64, 'stress 操作预算必须固定');
  assert.ok(config.durationBudgetMs > 0, 'stress 时长预算必须为正');
  assert.ok(config.callTimeoutMs > 0, 'stress 单调用 timeout 必须为正');
  assert.ok(config.timeoutCleanupGraceMs > 0, 'timeout cleanup grace 必须为正');
  assert.ok(config.progressGapBudgetMs > 0, 'progress gap budget 必须为正');
  assert.ok(config.progressGapBudgetMs <= config.durationBudgetMs, 'progress gap budget 不得超过 duration budget');
  assert.ok(config.laneTimeoutMs > config.callTimeoutMs, 'lane timeout 必须覆盖单调用 timeout');
  assert.ok(config.globalDeadlineMs > config.laneTimeoutMs, 'global deadline 必须覆盖 lane timeout');
  for (const value of Object.values(config.resourceLimits)) {
    assert.ok(Number.isInteger(value) && value > 0, '资源上限必须是正整数');
  }
}

export function blockedError(summary) {
  const error = new Error(`STRESS_BLOCKED ${summary}`);
  error.code = 'STRESS_BLOCKED';
  return error;
}

export function assertWasmArtifacts(repoRoot, wasmSdks, foundationWasm) {
  const missing = [];
  for (const spec of wasmSdks) {
    for (const relativePath of [spec.source, spec.wasm]) {
      if (!existsSync(resolve(repoRoot, relativePath))) missing.push(relativePath);
    }
  }
  for (const relativePath of [foundationWasm.source, foundationWasm.wasm]) {
    if (!existsSync(resolve(repoRoot, relativePath))) missing.push(relativePath);
  }
  if (!existsSync(resolve(repoRoot, 'packages/ofsl-runtime'))) missing.push('packages/ofsl-runtime');
  if (missing.length > 0) throw new Error(`STRESS_BLOCKED WASM/SDK 运行产物缺失: ${missing.join(', ')}`);
}
