import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import {
  validateCaseAllocationEvidence,
} from '../../../tests/migration/v2/caseAllocationModel.mjs';
import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import {
  assertWave2DriverCoverage,
  groupWave2RowsByUnit,
  loadWave2Allocation,
} from './assert-wave2-allocation.mjs';
import {
  aggregateAllocationSummary,
  loadAggregateAllocation,
} from './assert-aggregate-allocation.mjs';
import { createOfslOutputLayoutEnvironment } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { createCiIdentityCapture } from '../../../scripts/ci/ofsl-ci-identity.mjs';
import { ciExecutionReference, createCiExecutionRecorder } from '../../../scripts/ci/ofsl-ci-evidence.mjs';
import { migrationCaseBinding } from '../../migration/v2/migrationCaseEvidence.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../../framework/ofslRunnerLayout.mjs';
import { createNativeVcvarsSessionTransfer, initializeNativeVcvarsSession } from '../../../scripts/native/run-with-vcvars.mjs';
import { resolveNativeTools } from '../../../scripts/native/resolve-native-tools.mjs';

// @aiep WHY：Wave runner 只能消费 canonical case-allocation，避免按测试文件或目录顺序再造执行图。
const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const childTimeoutMs = 180_000;
const childMaxBuffer = 512 * 1024;
const execFileAsync = promisify(execFile);
const childConcurrency = 3;
let stage;
let outputRoot = repoRoot;
let outputLayout;
let nativeSessionEnvironment;
let failureStep = 'allocation-validation';
const expectedWave1CaseIds = Object.freeze([
  'v2-ofstd-wave1-semantic',
  'v2-random-get-kat',
]);
const semanticCommands = Object.freeze([
  ['numeric-contract', 'tests/ofstd/check-numeric-contract.mjs', ['--test']],
  ['numeric-core', 'tests/ofstd/check-numeric-core.mjs', []],
  ['math-contract', 'tests/ofstd/check-math-contract.mjs', ['--test']],
  ['math-core', 'tests/ofstd/check-math-core.mjs', []],
  ['binary-contract', 'tests/ofstd/check-binary-contract.mjs', ['--test']],
  ['binary-core', 'tests/ofstd/check-binary-core.mjs', []],
  ['memory-pure-core', 'tests/ofstd/check-memory-core.mjs', []],
  ['collections-value-contract', 'tests/ofstd/check-collections-contract.mjs', ['--test']],
  ['collections-value-core', 'tests/ofstd/check-collections-value-core.mjs', []],
  ['time-contract', 'tests/ofstd/check-time-random-contract.mjs', ['--test']],
  ['time-core', 'tests/ofstd/check-time-random-core.mjs', []],
]);
const wave2Handlers = new Map([
  ['atomic', Object.freeze({
    step: 'atomic-resource',
    script: 'tests/ofstd/v2/check-wave2-native.mjs',
    args: ['--unit=atomic'],
    driverPaths: ['tests/ofstd/v2/native/atomic_wave2_test.cpp'],
  })],
  ['collections', Object.freeze({
    step: 'collections-deque',
    script: 'tests/ofstd/check-collections-value-core.mjs',
    args: [],
    driverPaths: ['tests/ofstd/native/collections_value_core_test.cpp'],
  })],
  ['deterministic_random', Object.freeze({
    step: 'deterministic-random-engine',
    script: 'tests/ofstd/v2/check-wave2-native.mjs',
    args: ['--unit=deterministic_random'],
    driverPaths: ['tests/ofstd/v2/native/deterministic_random_wave2_test.cpp'],
  })],
  ['execution', Object.freeze({
    step: 'execution-resources',
    script: 'tests/ofstd/v2/check-wave2-native.mjs',
    args: ['--unit=execution'],
    driverPaths: ['tests/ofstd/v2/native/execution_wave2_test.cpp'],
  })],
  ['memory_buffer', Object.freeze({
    step: 'memory-buffer',
    script: 'tests/ofstd/v2/check-wave2-native.mjs',
    args: ['--unit=memory_buffer'],
    driverPaths: ['tests/ofstd/v2/native/memory_wave2_test.cpp'],
  })],
  ['synchronization', Object.freeze({
    step: 'synchronization-resources',
    script: 'tests/ofstd/v2/check-wave2-native.mjs',
    args: ['--unit=synchronization'],
    driverPaths: ['tests/ofstd/v2/native/synchronization_wave2_test.cpp'],
  })],
]);

// 输入投影直接来自本 runner 的执行定义；不另建 case 或命令注册表。
export function ofstdWaveOwnerPlan(stage, activeUnits) {
  if (stage === 'wave1' || stage === 'ofstd-wave1') return {
    units: [...new Set([...semanticCommands.map(([name]) => name.split('-')[0]), 'deterministic_random'])].sort(),
    scripts: [...semanticCommands.map(([, script]) => script), 'tests/ofstd/v2/check-random-get-kat.mjs'],
  };
  if (stage === 'wave2' || stage === 'ofstd-wave2') return {
    units: [...wave2Handlers.keys()].sort(),
    scripts: [...new Set([...wave2Handlers.values()].map((handler) => handler.script))],
  };
  assert.ok(['aggregate', 'ofstd-aggregate', 'bindings'].includes(stage), '未知 OFSTD owner stage');
  return { units: [...activeUnits].sort(), scripts: stage === 'bindings'
    ? ['tests/ofstd/v2/run-ofstd-bindings.mjs']
    : ['tests/ofstd/v2/check-aggregate-deletions.mjs', 'tests/ofstd/v2/check-aggregate-native.mjs'] };
}

if (isMain(import.meta.url)) await main(process.argv.slice(2));

async function main(args) {
  let options;
  try {
    options = parseOfstdWaveArgs(args);
    outputLayout = options.outputLayout;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }
  stage = options.stage;
  outputRoot = options.outputRoot;
  const result = await runWave();
  console.log(JSON.stringify(result.summary, null, 2));
  if (!result.ok) {
    const receiptPath = writeFailureReceipt(result.summary, outputRoot);
    console.error(`${stage} RED failure receipt: ${receiptPath}`);
    process.exitCode = 1;
  }
}

async function runWave() {
  try {
    const rows = readCanonicalRows(outputRoot);
    const assignedRows = rows.filter((row) => row.developmentOwnerStage === stage);
    const assignedCaseIds = assignedRows.map((row) => row.caseId).sort(compareCodeUnits);
    if (stage === 'ofstd-wave1') {
      assert.deepEqual(assignedCaseIds, [...expectedWave1CaseIds].sort(compareCodeUnits),
        'Wave1 必须只接受 canonical allocation 中的两个 case');
      assert.equal(assignedRows.find((row) => row.caseId === 'v2-ofstd-wave1-semantic')?.targetRowIds.length, 69,
        'Wave1 semantic target 行数漂移');
      assert.equal(assignedRows.find((row) => row.caseId === 'v2-random-get-kat')?.targetRowIds.length, 1,
        'Random.get KAT target 行数漂移');
    } else if (stage === 'ofstd-wave2') {
      assert.deepEqual(assignedCaseIds, ['v2-ofstd-wave2-semantic'],
        'Wave2 必须只接受 canonical allocation 中的 semantic case');
    } else {
      assert.deepEqual(assignedCaseIds, ['v2-ofstd-aggregate-semantic'],
        'Aggregate 必须只接受 canonical allocation 中的 semantic case');
      assert.equal(assignedRows[0].targetRowIds.length, 42,
        'Aggregate semantic target 行数漂移');
    }

    if (process.platform === 'win32') {
      failureStep = 'native-session-initialization';
      const tools = resolveNativeTools();
      nativeSessionEnvironment = initializeNativeVcvarsSession({ vcvars: tools.vcvars, cwd: repoRoot,
        temporaryDirectory: resolve(outputRoot, 'temp/ofstd/v2-wave') });
    }
    failureStep = 'dispatch';
    const handlers = [];
    for (const row of assignedRows) handlers.push(await dispatch(row));
    const firstFailure = handlers.flatMap((handler) => handler.failures)[0] ?? null;
    return {
      ok: firstFailure === null,
      summary: {
        schemaVersion: 'ofsl-ofstd-wave-receipt-v1',
        stage,
        allocation: {
          caseIds: assignedCaseIds,
          caseRowCount: assignedRows.length,
          targetRowCounts: Object.fromEntries(assignedRows.map((row) => [row.caseId, row.targetRowIds.length])),
          targetRowIdDigests: Object.fromEntries(assignedRows.map((row) => [row.caseId, sha256OfCanonicalJson(row.targetRowIds)])),
          unitTargetRowCounts: stage === 'ofstd-wave2' ? wave2UnitCounts() : undefined,
          methodAnchorCounts: stage === 'ofstd-wave2' ? wave2MethodAnchorCounts() : undefined,
          aggregate: stage === 'ofstd-aggregate'
            ? aggregateAllocationSummary(loadAggregateAllocation({ root: outputRoot }).rows)
            : undefined,
        },
        handlers,
        firstFailure,
        deferredOfstdGreenBlockers: stage === 'ofstd-aggregate'
          ? ['wasm-shared-vectors', 'cpp-sdk-binding', 'ts-sdk-binding', 'native-wasm-parity']
          : undefined,
        successReceiptReserved: true,
        successReceiptWritten: false,
      },
    };
  } catch (error) {
    const failure = {
      caseId: null,
      handler: 'dispatcher',
      step: failureStep,
      kind: failureStep === 'native-session-initialization' ? 'environment' : 'validation',
      message: error instanceof Error ? error.message : String(error),
    };
    return {
      ok: false,
      summary: {
        schemaVersion: 'ofsl-ofstd-wave-receipt-v1',
        stage,
        allocation: null,
        handlers: [],
        firstFailure: failure,
        successReceiptReserved: true,
        successReceiptWritten: false,
      },
    };
  }
}

async function dispatch(row) {
  switch (row.caseId) {
    case 'v2-ofstd-wave1-semantic':
      return runSemanticHandler(row);
    case 'v2-ofstd-wave2-semantic':
      return runWave2SemanticHandler(row);
    case 'v2-ofstd-aggregate-semantic':
      return runAggregateSemanticHandler(row);
    case 'v2-random-get-kat':
      return runRandomGetKatHandler(row);
    default:
      throw new Error(`${stage} fail-closed：未注册 case handler：${row.caseId}`);
  }
}

async function runSemanticHandler(row) {
  const steps = await runBounded(semanticCommands, childConcurrency, async ([step, script, args]) => {
    const child = await runNodeScript(script, args);
    return { step, status: child.status, passed: child.status === 0, durationMs: child.durationMs, output: child.output,
      executionReference: child.executionReference };
  });
  const failures = steps.filter((step) => !step.passed).map((step) => ({
    caseId: row.caseId,
    handler: 'semantic',
    step: step.step,
    kind: classifyFailure(step.output, step.step),
    message: step.output || `子进程退出码 ${step.status}`,
  }));
  return {
    caseId: row.caseId,
    handler: 'semantic',
    targetRowCount: row.targetRowIds.length,
    passedSteps: steps.filter((step) => step.passed).map((step) => step.step),
    firstFailure: failures[0] ?? null,
    failures,
    steps,
  };
}

async function runRandomGetKatHandler(row) {
  const script = 'tests/ofstd/v2/check-random-get-kat.mjs';
  const child = await runNodeScript(script, []);
  const failure = child.status === 0 ? null : {
    caseId: row.caseId,
    handler: 'random-get-kat',
    step: 'real-c-api-kat',
    kind: classifyFailure(child.output, 'real-c-api-kat'),
    message: child.output || `子进程退出码 ${child.status}`,
  };
  return {
    caseId: row.caseId,
    handler: 'random-get-kat',
    targetRowCount: row.targetRowIds.length,
    passedSteps: child.status === 0 ? ['real-c-api-kat'] : [],
    firstFailure: failure,
    failures: failure ? [failure] : [],
    steps: [{ step: 'real-c-api-kat', status: child.status, passed: child.status === 0, durationMs: child.durationMs,
      output: child.output, executionReference: child.executionReference }],
  };
}

async function runWave2SemanticHandler(row) {
  const { allocation, rows } = loadWave2Allocation({ root: outputRoot });
  assert.deepEqual(allocation.targetRowIds, row.targetRowIds,
    'Wave2 runner 必须与 canonical case allocation 使用同一 target rows');
  const groups = groupWave2RowsByUnit(rows);
  assertWave2DriverCoverage(groups, wave2Handlers);
  const steps = await runBounded([...groups], childConcurrency, async ([unit, group]) => {
    const handler = wave2Handlers.get(unit);
    const child = await runNodeScript(handler.script, handler.args);
    return {
      step: handler.step,
      unit,
      targetRowCount: group.length,
      methodRowCount: group.filter((candidate) => candidate.kind === 'method').length,
      typeRowCount: group.filter((candidate) => candidate.kind === 'type').length,
      status: child.status,
      passed: child.status === 0,
      durationMs: child.durationMs,
      output: child.output,
      executionReference: child.executionReference,
    };
  });
  const failures = steps.filter((step) => !step.passed).map((step) => ({
    caseId: row.caseId,
    handler: 'wave2-semantic',
    step: step.step,
    unit: step.unit,
    kind: classifyFailure(step.output, step.step),
    message: step.output || `子进程退出码 ${step.status}`,
  }));
  return {
    caseId: row.caseId,
    handler: 'wave2-semantic',
    targetRowCount: row.targetRowIds.length,
    passedSteps: steps.filter((step) => step.passed).map((step) => step.step),
    firstFailure: failures[0] ?? null,
    failures,
    steps,
  };
}

async function runAggregateSemanticHandler(row) {
  const { allocation, rows } = loadAggregateAllocation({ root: outputRoot });
  assert.deepEqual(allocation.targetRowIds, row.targetRowIds,
    'Aggregate runner 必须与 canonical case allocation 使用同一 target rows');
  const commands = [
    ['deleted-surface-absence', 'tests/ofstd/v2/check-aggregate-deletions.mjs'],
    ['native-composition', 'tests/ofstd/v2/check-aggregate-native.mjs'],
  ];
  const steps = await runBounded(commands, childConcurrency, async ([step, script]) => {
    const child = await runNodeScript(script, []);
    return { step, status: child.status, passed: child.status === 0, durationMs: child.durationMs, output: child.output,
      executionReference: child.executionReference };
  });
  const failures = steps.filter((step) => !step.passed).map((step) => ({
    caseId: row.caseId,
    handler: 'aggregate-semantic',
    step: step.step,
    kind: classifyFailure(step.output, step.step),
    message: step.output || `子进程退出码 ${step.status}`,
  }));
  return {
    caseId: row.caseId,
    handler: 'aggregate-semantic',
    targetRowCount: rows.length,
    actionCounts: aggregateAllocationSummary(rows).actionCounts,
    passedSteps: steps.filter((step) => step.passed).map((step) => step.step),
    firstFailure: failures[0] ?? null,
    failures,
    steps,
  };
}

function wave2UnitCounts() {
  if (stage !== 'ofstd-wave2') return undefined;
  const groups = groupWave2RowsByUnit(loadWave2Allocation({ root: outputRoot }).rows);
  return Object.fromEntries([...groups].map(([unit, rows]) => [unit, rows.length]));
}

function wave2MethodAnchorCounts() {
  if (stage !== 'ofstd-wave2') return undefined;
  const groups = groupWave2RowsByUnit(loadWave2Allocation({ root: outputRoot }).rows);
  const methodCounts = Object.fromEntries(
    [...groups].map(([unit, rows]) => [unit, rows.filter((row) => row.kind === 'method').length]),
  );
  const existingUnitCounts = {
    collections: methodCounts.collections,
    deterministic_random: methodCounts.deterministic_random,
  };
  const total = Object.values(methodCounts).reduce((sum, count) => sum + count, 0);
  const existing = Object.values(existingUnitCounts).reduce((sum, count) => sum + count, 0);
  const newlyImplemented = total - existing;
  assert.deepEqual(existingUnitCounts, { collections: 7, deterministic_random: 5 },
    'Wave2 既有 Deque/Engine method anchor 计数漂移');
  assert.equal(total, 106, 'Wave2 method anchor 总数必须为106');
  assert.equal(existing, 12, 'Wave2 既有 method anchor 总数必须为12');
  assert.equal(newlyImplemented, 94, 'Wave2 新增 method anchor 总数必须为94');
  return {
    total,
    existing: { total: existing, unitCounts: existingUnitCounts },
    newlyImplemented,
  };
}

async function runNodeScript(script, args) {
  const startedAt = Date.now();
  const environment = createOfslOutputLayoutEnvironment(outputLayout);
  const preload = nativeSessionEnvironment ? ['--import', './scripts/native/run-with-vcvars.mjs'] : [];
  const argumentsList = [...preload, resolve(repoRoot, script), ...args, ...runnerLayoutArguments(outputLayout.paths)];
  const definition = { name: script, command: process.execPath,
    args: argumentsList, cwd: repoRoot };
  const capture = createCiIdentityCapture({ sourceRoot: repoRoot, profile: stage, stages: [definition], environment,
    layout: outputLayout });
  const recorder = createCiExecutionRecorder({ sourceRoot: repoRoot, profile: stage, requiredStages: [script], environment,
    executionBinding: migrationCaseBinding({ candidate: JSON.parse(readFileSync(resolve(outputRoot,
      'reports/migrations/v2/candidate-manifest.json'), 'utf8')), sourceRoot: repoRoot, outputRoot }),
    evidenceParent: resolve(outputRoot, 'temp/ofstd/v2-wave'), ...capture, replayOutput: false });
  recorder.onStageStart(definition);
  const finish = (status, stdout, stderr, error = null) => {
    writeSync(recorder.stdio[1], stdout ?? '');
    writeSync(recorder.stdio[2], stderr ?? '');
    recorder.onStageEnd({ name: script, status, command: definition.command, args: definition.args,
      elapsedMs: Date.now() - startedAt, timeoutMs: childTimeoutMs, error });
    return recorder.finish({ ok: status === 0, elapsedMs: Date.now() - startedAt });
  };
  try {
    const payload = nativeSessionEnvironment ? JSON.stringify(createNativeVcvarsSessionTransfer({
      environment: nativeSessionEnvironment, baseEnvironment: process.env,
    })) : undefined;
    const pending = execFileAsync(process.execPath, argumentsList, {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: childTimeoutMs,
      maxBuffer: childMaxBuffer,
      windowsHide: true,
      env: environment,
    });
    let transferError = null;
    pending.child.stdin.on('error', (error) => { transferError = error; });
    pending.child.stdin.end(payload);
    const child = await pending;
    if (transferError) throw new Error('Native vcvars 会话传输失败：子进程stdin不可写');
    const evidence = finish(0, child.stdout, child.stderr);
    return {
      status: 0,
      output: clip([child.stdout, child.stderr].filter(Boolean).join('\n')),
      durationMs: Date.now() - startedAt,
      executionEvidence: relative(outputRoot, evidence.evidencePath).replaceAll('\\', '/'),
      executionReference: ciExecutionReference({ sourceRoot: repoRoot, evidencePath: evidence.evidencePath }),
    };
  } catch (error) {
    const status = Number.isInteger(error?.code) ? error.code : 1;
    const evidence = finish(status, error?.stdout, error?.stderr, error?.message);
    return {
      status,
      output: clip([error?.stdout, error?.stderr, error?.message].filter(Boolean).join('\n')),
      durationMs: Date.now() - startedAt,
      executionEvidence: relative(outputRoot, evidence.evidencePath).replaceAll('\\', '/'),
      executionReference: ciExecutionReference({ sourceRoot: repoRoot, evidencePath: evidence.evidencePath }),
    };
  }
}

async function runBounded(items, concurrency, worker) {
  // WHY：每个focused命令拥有独立temp目录；有界并发缩短墙钟时间，同时避免编译器进程无上限争用。
  const results = new Array(items.length);
  let cursor = 0;
  async function consume() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, consume));
  return results;
}

function readCanonicalRows(root) {
  const indexPath = resolve(root, 'reports/migrations/v2/case-allocation.json');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const rows = [];
  for (const part of index.parts ?? []) {
    const path = resolve(root, part.path);
    const normalized = relative(root, path).replaceAll('\\', '/');
    assert.equal(normalized, part.path, `case allocation shard 越界：${part.path}`);
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/u)) {
      if (line.trim()) rows.push(JSON.parse(line));
    }
  }
  validateCaseAllocationEvidence({ index, rows });
  return rows;
}

function writeFailureReceipt(summary, root) {
  const receiptDir = resolve(root, 'temp/ofstd/v2-wave');
  mkdirSync(receiptDir, { recursive: true });
  const receiptPath = resolve(receiptDir, `${stage}-failure.json`);
  writeFileSync(receiptPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  return receiptPath;
}

export function parseOfstdWaveArgs(args) {
  let stageValue = null;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    const stageMatch = /^--stage=(ofstd-wave1|ofstd-wave2|ofstd-aggregate)$/.exec(argument);
    if (stageMatch) {
      assert.equal(stageValue, null, 'Wave 入口只能指定一个 --stage');
      stageValue = stageMatch[1];
      continue;
    }
    if (['--output-root', '--mode', '--candidate-id'].includes(argument)) {
      assert.ok(args[index + 1] && !args[index + 1].startsWith('--'), `${argument} 必须带值`);
      index += 1;
      continue;
    }
    if (['--output-root=', '--mode=', '--candidate-id='].some((prefix) => argument.startsWith(prefix))) {
      assert.ok(argument.slice(argument.indexOf('=') + 1), `${argument.slice(0, argument.indexOf('='))} 必须带值`);
      continue;
    }
    assert.fail(`Wave 参数无效：${argument}`);
  }
  assert.ok(stageValue, '唯一 Wave 入口必须显式指定 --stage');
  const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot, args });
  return { stage: stageValue, outputRoot: outputLayout.paths.outputBaseRoot, outputLayout };
}

function classifyFailure(output, step) {
  if (/cl\.exe|g\+\+|clang\+\+|link|LNK\d+|undefined reference|error C\d+/i.test(output)) return 'compile';
  if (/assert|expected|actual|FAIL|test failed|失败/i.test(output)) return 'semantic';
  return 'runner';
}

function clip(output) {
  const limit = 16 * 1024;
  return output.length > limit ? `${output.slice(0, limit)}\n...[output truncated]` : output;
}

function compareCodeUnits(left, right) {
  return left < right ? -1 : (left > right ? 1 : 0);
}

function isMain(moduleUrl) {
  return process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(moduleUrl);
}
