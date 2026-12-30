// WASM OFSTD 门禁只运行 registry 声明的 active target，并验证资源清理。

import {
  assertActiveTargetBoundary,
  buildLane,
  runCollectionsLane,
  runExecutionLane,
  runFoundationLane,
  runVectorLane,
} from '../native/conformance-corpus.mjs';
import { checkFoundationBinaryExportSurface } from '../../generator/checkFoundationBinaryExportSurface.mjs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';

const build = process.argv.includes('--build');
const outputLayout = resolveRunnerLayout({ sourceRoot: resolve(import.meta.dirname, '../..', '..') });

if (isCliEntry()) {
  const result = await runWasmGate({ build, outputLayout });
  console.log(JSON.stringify(result, null, 2));
}

export async function runWasmGate({
  build = false,
  outputLayout = null,
  runner = {},
} = {}) {
  const activeLayout = outputLayout ?? resolveRunnerLayout({ sourceRoot: resolve(import.meta.dirname, '../..', '..') });
  const steps = {
    assertActiveTargetBoundary,
    buildLane,
    checkFoundationBinaryExportSurface,
    runCollectionsLane,
    runExecutionLane,
    runFoundationLane,
    runVectorLane,
    ...runner,
  };
  if (build) steps.buildLane('wasm', { outputLayout: activeLayout });
  const foundation = steps.runFoundationLane('wasm', { outputLayout: activeLayout });
  const foundationBinaryExportSurface = steps.checkFoundationBinaryExportSurface({
    generatedRoot: activeLayout.paths.generated,
  });
  const vectors = await steps.runVectorLane('wasm', { outputLayout: activeLayout });
  const collections = await steps.runCollectionsLane('wasm', { build: false, outputLayout: activeLayout });
  const executionOptions = { adapters: ['wasm'], outputLayout: activeLayout };
  if (build) executionOptions.skipWasmBuild = true;
  const execution = await steps.runExecutionLane(executionOptions);
  const targets = steps.assertActiveTargetBoundary();

  return {
    lane: 'wasm',
    foundation,
    foundationBinaryExportSurface,
    vectors: vectors.counts,
    skipped: vectors.skipped,
    collections,
    execution,
    activeTargets: targets.active,
    frozenTargetsNotStartedByDefault: targets.frozen,
  };
}

function isCliEntry() {
  return Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}
