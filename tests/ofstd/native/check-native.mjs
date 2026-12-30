// Native OFSTD 门禁只运行 registry 声明的 active target，并保留失败证据。

import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertActiveTargetBoundary,
  buildLane,
  runCollectionsLane,
  runExecutionLane,
  runFoundationLane,
  runVectorLane,
  repoRoot,
} from './conformance-corpus.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';

const build = process.argv.includes('--build');
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });

if (isCliEntry()) {
  const result = await runNativeGate({ build, outputLayout });
  console.log(JSON.stringify(result, null, 2));
}

export async function runNativeGate({
  build = false,
  outputLayout = null,
  runner = {},
} = {}) {
  // 复用旧二进制会把当前向量误判为 Core 回归，因此门禁必须先重建目标。
  assert.ok(build, 'Native OFSTD 门禁必须传入 --build，拒绝复用可能过期的可执行文件');
  const activeLayout = outputLayout ?? resolveRunnerLayout({ sourceRoot: repoRoot });
  const steps = {
    assertActiveTargetBoundary,
    buildLane,
    runCollectionsLane,
    runExecutionLane,
    runFoundationLane,
    runVectorLane,
    ...runner,
  };
  steps.buildLane('cpp', { outputLayout: activeLayout });
  const foundation = steps.runFoundationLane('cpp', { outputLayout: activeLayout });
  const vectors = await steps.runVectorLane('cpp', { outputLayout: activeLayout });
  const collections = await steps.runCollectionsLane('cpp', { build: false, outputLayout: activeLayout });
  const execution = await steps.runExecutionLane({ adapters: ['cpp'], outputLayout: activeLayout, skipNativeBuild: true });
  const targets = steps.assertActiveTargetBoundary();

  return {
    lane: 'native',
    foundation,
    vectors: vectors.counts,
    collections,
    execution,
    activeTargets: targets.active,
    frozenTargetsNotStartedByDefault: targets.frozen,
  };
}

function isCliEntry() {
  return Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}
