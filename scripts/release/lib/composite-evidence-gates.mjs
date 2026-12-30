// Composite 交付证据与真实运行门禁。
import { readFileSync } from 'node:fs';
import { loadModulesRegistry } from '../../generator/load-sdk-targets.mjs';
import { fileExists, repoRoot, runNodeGate } from './release-utils.mjs';

const COMPOSITE_MATRIX_MANIFEST = 'tests/modules/composite/matrix.manifest.json';
const COMPOSITE_ACTIVE_TARGETS = ['ts', 'cpp_sdk'];
const COMPOSITE_ACTIVE_RUNTIME_ADAPTERS = ['wasm', 'cpp'];
const COMPOSITE_ACTIVE_ARTIFACTS = [
  'dist/ts/composite/Composite.ts',
  'dist/cpp_sdk/composite/Composite.hpp',
  'dist/cpp_sdk/composite/Composite.cpp',
  'dist/wasm/composite/composite.wasm',
];

export function summarizeCompositeEvidence({
  enabledTargets = [],
  tier1 = [],
  tier2 = [],
  activeArtifactsReady = false,
  activeRuntimeRoundtripReady = false,
  activeRuntimeRoundtripSummary = '',
}) {
  const enabled = [...new Set(enabledTargets)];
  const adapters = [...new Set([...tier1, ...tier2])];
  const missingTargets = COMPOSITE_ACTIVE_TARGETS.filter((target) => !enabled.includes(target));
  const missingAdapters = COMPOSITE_ACTIVE_RUNTIME_ADAPTERS.filter((adapter) => !adapters.includes(adapter));
  const targetClosure = missingTargets.length === 0 && activeArtifactsReady;
  const runtimeClosure = targetClosure && missingAdapters.length === 0 && activeRuntimeRoundtripReady;

  return [
    gateWithBlocking({
      name: 'composite-active-product-artifacts',
      status: targetClosure ? 'passed' : 'not_delivered',
      summary: targetClosure
        ? 'composite active TS/C++ 与 WASM 产物已由正式 Generator/构建链物化。'
        : `composite active 产物未闭合；missingTargets=${missingTargets.join(',') || 'none'} artifactsReady=${activeArtifactsReady}`,
      code: 'ARTIFACT_MISSING',
    }),
    gateWithBlocking({
      name: 'composite-active-runtime',
      status: runtimeClosure ? 'passed' : (targetClosure && missingAdapters.length === 0 ? 'skipped' : 'not_delivered'),
      summary: runtimeClosure
        ? `composite active C++ Native 与 TS/WASM runtime 已实跑；${activeRuntimeRoundtripSummary}`
        : `composite active runtime 未闭合；missingAdapters=${missingAdapters.join(',') || 'none'} ${activeRuntimeRoundtripSummary}`,
      code: 'TEST_MATRIX_FAILED',
    }),
  ];
}

function gateWithBlocking({ name, status, summary, code }) {
  return {
    name,
    status,
    summary,
    blocking: status === 'passed'
      ? null
      : { code, severity: 'ERROR', message: `${name}: ${summary}` },
  };
}

function runCompositeProductRuntimeRoundtripGate(quick) {
  if (quick) {
    return {
      ok: false,
      summary: '--quick 诊断模式跳过；不能作为 composite runtime roundtrip 通过依据',
    };
  }
  const runtime = runNodeGate('tests/framework/matrix-runner.mjs', ['composite', '--build']);
  if (!runtime.ok) {
    return {
      ok: false,
      summary: `composite product runtime roundtrip 失败(${runtime.code}): ${runtime.summary}`,
    };
  }
  return {
    ok: true,
    summary: 'node tests/framework/matrix-runner.mjs composite --build exit 0',
  };
}

export function collectCompositeEvidenceGates({ quick = false } = {}) {
  const compositeProfile = loadModulesRegistry().modules?.composite ?? {};
  let matrixManifest = {};
  try {
    matrixManifest = JSON.parse(readFileSync(`${repoRoot}/${COMPOSITE_MATRIX_MANIFEST}`, 'utf8'));
  } catch {
    matrixManifest = {};
  }
  const productRuntime = runCompositeProductRuntimeRoundtripGate(quick);
  return summarizeCompositeEvidence({
    enabledTargets: compositeProfile.sdkTargets ?? [],
    tier1: matrixManifest.tier1 ?? compositeProfile.matrix?.tier1 ?? [],
    tier2: matrixManifest.tier2 ?? compositeProfile.matrix?.tier2 ?? [],
    activeArtifactsReady: COMPOSITE_ACTIVE_ARTIFACTS.every((artifact) => fileExists(artifact)),
    activeRuntimeRoundtripReady: productRuntime.ok,
    activeRuntimeRoundtripSummary: productRuntime.summary,
  });
}
