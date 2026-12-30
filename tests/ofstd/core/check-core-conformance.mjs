import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildConformancePlan, inspectConformancePlan, loadConformanceSources } from './core-capi-conformance-model.mjs';
import {
  createDeadline,
  runChecked,
  runCoreOnlyHarness,
  runDirectCoreAndCapiHarnesses,
  runExecutionCoreHarness,
  runFoundationVectors,
} from './native-conformance-runner.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const deadline = createDeadline(20 * 60 * 1000);
const sources = loadConformanceSources(root);
const plan = buildConformancePlan(sources);
assert.deepEqual(inspectConformancePlan(plan, root), [], 'Core/C ABI 证据计划不完整');
const receipts = new Set();

for (const route of plan.coreRoutes) {
  if (route.kind === 'foundation-runtime') {
    for (const receipt of runFoundationVectors(root, sources.foundationVectors, deadline)) receipts.add(receipt);
    continue;
  }
  if (route.kind === 'execution-core') {
    runExecutionCoreHarness(root, deadline);
    continue;
  }
  runChecked({
    executable: process.execPath,
    args: [route.command.path],
    cwd: root,
    deadline,
    label: `Core ${route.units.join('+')}`,
  });
}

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
for (const receipt of runCoreOnlyHarness(
  root,
  'execution',
  plan.functionCoverage.filter((entry) => entry.unit === 'execution'),
  deadline,
)) receipts.add(receipt);

const corePlan = {
  ...plan,
  functionCoverage: plan.functionCoverage.map((entry) => ({
    ...entry,
    rawCapiBoundaryCase: undefined,
    capiBehaviorCase: undefined,
  })),
  resourceCoverage: [],
  requirements: [],
};
const expectedCoreReceipts = corePlan.functionCoverage.map((entry) => entry.coreBehaviorCase.id);
assert.deepEqual(
  expectedCoreReceipts.filter((id) => !receipts.has(id)),
  [],
  'Core 直接运行 receipt 不完整',
);

console.log(`OFSTD_CORE_CONFORMANCE units=${plan.units.length} publicFunctions=${plan.publicFunctions} resources=${plan.resources} failures=0`);
