import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildConformancePlan,
  inspectConformancePlan,
  inspectRuntimeReceipts,
  loadConformanceSources,
} from '../core/core-capi-conformance-model.mjs';
import {
  createDeadline,
  runCapiOnlyHarness,
  runChecked,
  runCoreOnlyHarness,
  runDirectCoreAndCapiHarnesses,
  runExecutionCapiExceptionHarness,
  runFoundationAllocatorHarness,
  runFoundationVectors,
  runExecutionCoreHarness,
  runMemoryInvalidUtf8Harness,
  runRawCapiFunctionReceipts,
} from '../core/native-conformance-runner.mjs';
import { resolveOfslLayoutPath, createOfslOutputLayoutEnvironment } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const outputLayout = resolveRunnerLayout({ sourceRoot: root });
const layoutEnvironment = createOfslOutputLayoutEnvironment(outputLayout);
const deadline = createDeadline(30 * 60 * 1000);
const sources = loadConformanceSources(root);
const plan = buildConformancePlan(sources);
assert.deepEqual(inspectConformancePlan(plan, root), [], 'Core/C ABI 证据计划不完整');
const receipts = new Set();

for (const route of plan.capiRoutes) {
  if (route.kind === 'foundation-runtime') {
    for (const receipt of runFoundationVectors(root, sources.foundationVectors, deadline)) {
      receipts.add(receipt);
    }
    continue;
  }
  if (route.kind === 'foundation-allocator-failure') {
    for (const receipt of runFoundationAllocatorHarness(root, deadline)) receipts.add(receipt);
    continue;
  }
  if (route.kind === 'matrix-cpp') {
    for (const manifest of route.manifests) {
      runOfslChecked({
        executable: process.execPath,
        args: ['tests/framework/matrix-runner.mjs', 'ofstd', `--manifest-file=${manifest}`, '--adapter=cpp', '--build'],
        cwd: root,
        deadline,
        label: `C ABI vector ${manifest}`,
      });
    }
    continue;
  }
  if (route.kind === 'collections-cpp-runtime') {
    runOfslChecked({
      executable: process.execPath,
      args: [route.command.path, '--adapter=cpp', '--build'],
      cwd: root,
      deadline,
      label: 'C ABI Collections C++ runtime',
    });
    continue;
  }
  if (route.kind === 'execution-cpp-runtime') {
    runOfslChecked({
      executable: process.execPath,
      args: ['scripts/native/build-module-native.mjs', '--module', 'execution'],
      cwd: root,
      deadline,
      label: 'C ABI Execution Native build',
    });
    runOfslChecked({
      executable: resolveOfslLayoutPath(outputLayout, `build/native/execution/${process.platform === 'win32' ? 'execution_cpp_test.exe' : 'execution_cpp_test'}`),
      cwd: root,
      deadline,
      label: 'C ABI Execution C++ runtime',
    });
    continue;
  }
  if (route.kind === 'execution-capi-exception') {
    for (const receipt of runExecutionCapiExceptionHarness(root, deadline)) receipts.add(receipt);
    continue;
  }
  runOfslChecked({
    executable: process.execPath,
    args: [route.command.path],
    cwd: root,
    deadline,
    label: `C ABI ${route.units.join('+')}`,
  });
}

for (const receipt of runRawCapiFunctionReceipts(root, plan.functionCoverage, deadline)) receipts.add(receipt);
const directUnits = new Set(['numeric', 'math', 'binary', 'memory', 'collections', 'time', 'deterministic_random', 'atomic']);
for (const receipt of runDirectCoreAndCapiHarnesses(
  root,
  plan.functionCoverage.filter((entry) => directUnits.has(entry.unit)),
  deadline,
)) receipts.add(receipt);
for (const receipt of runCoreOnlyHarness(
  root,
  'synchronization',
  plan.functionCoverage.filter((entry) => entry.unit === 'synchronization'),
  deadline,
)) receipts.add(receipt);
for (const receipt of runCapiOnlyHarness(
  root,
  'synchronization',
  plan.functionCoverage.filter((entry) => entry.unit === 'synchronization'),
  deadline,
)) receipts.add(receipt);
for (const receipt of runCoreOnlyHarness(
  root,
  'execution',
  plan.functionCoverage.filter((entry) => entry.unit === 'execution'),
  deadline,
)) receipts.add(receipt);
for (const receipt of runCapiOnlyHarness(
  root,
  'execution',
  plan.functionCoverage.filter((entry) => entry.unit === 'execution'),
  deadline,
)) receipts.add(receipt);
for (const receipt of runMemoryInvalidUtf8Harness(root, deadline)) receipts.add(receipt);
for (const receipt of runExecutionCoreHarness(root, deadline)) receipts.add(receipt);
assert.deepEqual(inspectRuntimeReceipts(plan, receipts), [], 'Core/C ABI 运行 receipt 不完整');

console.log(`OFSTD_CAPI_CONFORMANCE units=${plan.units.length} publicFunctions=${plan.publicFunctions} resources=${plan.resources} failures=0`);

function runOfslChecked(spec) {
  return runChecked({
    ...spec,
    env: { ...layoutEnvironment, ...(spec.env ?? {}) },
  });
}
