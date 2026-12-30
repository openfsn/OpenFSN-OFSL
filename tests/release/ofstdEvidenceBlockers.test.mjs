import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import test from 'node:test';

import {
  checkArtifacts,
  checkCheckoutArtifacts,
  writeArtifacts,
} from '../../scripts/generator/lib/artifact-checker.mjs';
import { parseFoundationReceipts } from '../ofstd/core/native-conformance-runner.mjs';
import {
  resolveOfstdRuntimeUnits,
  resolveOfstdSuiteManifest,
} from '../modules/ofstd/check-matrix.mjs';
import {
  loadConformanceSchemas,
  loadConformanceSnapshot,
  validateOfstdConformanceSnapshot,
} from '../modules/ofstd/check-conformance-contract.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import {
  listActiveModuleNames,
  listCurrentIdlModuleNames,
  loadModulesRegistry,
} from '../../scripts/generator/load-sdk-targets.mjs';
import { resolveEmitJobs } from '../../scripts/generator/generate-from-idl.mjs';
import { validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { assertFoundationVersionCorpus } from '../ofstd/native/conformance-corpus.mjs';
import { foundationRuntimeVersions } from '../ofstd/foundation-vectors.mjs';
import { buildOfstdFormalProfile } from '../../scripts/release/lib/ofstd-formal-profile.mjs';
import { FAST_STAGES } from '../../scripts/ci/ofsl-ci-stages.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');

function listEntries(path) {
  return existsSync(path) ? readdirSync(path).sort() : [];
}

test('OFSTD WASM 门禁将当前交付根贯穿 formal step 和三个 browser child', async () => {
  const deliveryRoot = 'temp/browser-current-delivery/ofstd';
  const profile = buildOfstdFormalProfile('2.0.0', { reuseValidatedBuild: true, deliveryRoot });
  const wasmStep = profile.find(({ name }) => name === 'wasm').steps[0];
  assert.deepEqual(wasmStep.args, [
    '--version', '2.0.0', '--module', 'ofstd', '--reuse-validated-build',
    '--delivery-root', deliveryRoot,
  ]);
  const checker = await import('../ofstd/release/check-wasm-artifacts.mjs');
  const selectedRoot = checker.parseBrowserDeliveryRoot(wasmStep.args);
  const calls = [];
  const evidence = checker.collectBrowserEvidence({
    deliveryRoot: selectedRoot,
    spawn(command, args, options) {
      calls.push({ command, args, options });
      return { status: 0, stdout: JSON.stringify({ status: 'passed', coverageLevel: 'full-vector' }), stderr: '' };
    },
  });
  assert.deepEqual(calls.map(({ args }) => args), ['chromium', 'firefox', 'webkit'].map((engine) => [
    'tests/browser/check-ofstd-wasm-chromium.mjs', `--browser=${engine}`, '--delivery-root', deliveryRoot,
  ]));
  for (const call of calls) {
    assert.equal(call.command, process.execPath);
    assert.equal(call.options.shell, false);
    assert.equal(call.options.timeout, 30 * 60 * 1000);
  }
  assert.deepEqual(Object.keys(evidence), ['chromium', 'firefox', 'safari-equivalent']);
  assert.ok(Object.values(evidence).every(({ status, coverageLevel }) => status === 'passed' && coverageLevel === 'full-vector'));
  assert.equal(evidence['safari-equivalent'].equivalentFor, 'safari');
});

test('OFSTD WASM 门禁未指定交付根时保留 browser 默认参数', async () => {
  const checker = await import('../ofstd/release/check-wasm-artifacts.mjs');
  assert.equal(checker.parseBrowserDeliveryRoot(['--version=2.0.0', '--module=ofstd']), null);
  assert.equal(checker.parseBrowserDeliveryRoot(['--delivery-root=temp/current-ofstd']), 'temp/current-ofstd');
  const wasmStep = buildOfstdFormalProfile('2.0.0').find(({ name }) => name === 'wasm').steps[0];
  assert.equal(checker.parseBrowserDeliveryRoot(wasmStep.args), 'temp/delivery-candidates/2.0.0/ofstd');
  const calls = [];
  checker.collectBrowserEvidence({
    spawn(_command, args) {
      calls.push(args);
      return { status: 0, stdout: JSON.stringify({ status: 'passed' }), stderr: '' };
    },
  });
  assert.deepEqual(calls, ['chromium', 'firefox', 'webkit'].map((engine) => [
    'tests/browser/check-ofstd-wasm-chromium.mjs', `--browser=${engine}`,
  ]));
});

test('OFSTD WASM 门禁拒绝未知参数与缺失、重复交付根', async () => {
  const { parseBrowserDeliveryRoot } = await import('../ofstd/release/check-wasm-artifacts.mjs');
  for (const args of [
    ['--delivery-root'], ['--delivery-root='], ['--delivery-root', '--module=ofstd'],
    ['--delivery-root', 'temp/current', '--delivery-root=temp/other'],
    ['--delivery-rooot', 'temp/current'], ['--legacy-sdk-root=temp/other'],
  ]) {
    assert.throws(() => parseBrowserDeliveryRoot(args), /必须提供值|重复指定|不支持参数/);
  }
});

test('OFSTD WASM 门禁显式交付验证失败时不重试默认 root', async () => {
  const { collectBrowserEvidence } = await import('../ofstd/release/check-wasm-artifacts.mjs');
  const deliveryRoot = 'temp/invalid-current-ofstd';
  const calls = [];
  const evidence = collectBrowserEvidence({
    deliveryRoot,
    spawn(_command, args) {
      calls.push(args);
      return { status: 1, stdout: '', stderr: JSON.stringify({ status: 'NO-GO', error: '交付根校验失败' }) };
    },
  });
  assert.equal(calls.length, 3);
  assert.ok(calls.every((args) => args.at(-2) === '--delivery-root' && args.at(-1) === deliveryRoot));
  assert.ok(Object.values(evidence).every(({ status, exitCode }) => status === 'not-verified' && exitCode === 1));
});

test('partial dist 必须把未物化 generator 计划转入 temp，而不是要求普通模块进入 OFSTD dist', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'release', 'ofstd-evidence-blockers'], 'generator');
  const distRoot = resolve(fixtureRoot, 'dist');
  const existingPath = resolve(distRoot, 'ofstd-existing.txt');
  const missingPath = resolve(distRoot, 'ordinary-missing.txt');
  const failures = [];
  try {
    mkdirSync(distRoot, { recursive: true });
    writeFileSync(existingPath, 'existing\n', 'utf8');
    const verified = checkCheckoutArtifacts([
      { outputPath: existingPath, relativeOutputPath: 'dist/ofstd-existing.txt', text: 'existing\n' },
      { outputPath: missingPath, relativeOutputPath: 'dist/ordinary-missing.txt', text: 'ordinary\n' },
    ], {
      repoRoot: fixtureRoot,
      outputRoot: fixtureRoot,
      failures,
      allowPartialDist: true,
    });
    assert.deepEqual(failures, []);
    assert.equal(verified, 2);
    assert.equal(existsSync(missingPath), false, '普通模块 prerequisite 不得落到 checkout dist');
  } finally {
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});

test('materialized dist 必须拒绝 traversal 与 relativeOutputPath/outputPath 错配', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'release', 'ofstd-evidence-blockers'], 'generator-path');
  const distRoot = resolve(fixtureRoot, 'dist');
  const escapedPath = resolve(fixtureRoot, 'AGENTS.md');
  const failures = [];
  try {
    mkdirSync(distRoot, { recursive: true });
    writeFileSync(escapedPath, 'sensitive\n', 'utf8');
    const verified = checkCheckoutArtifacts([
      {
        outputPath: escapedPath,
        relativeOutputPath: 'dist/../AGENTS.md',
        text: 'sensitive\n',
      },
      {
        outputPath: escapedPath,
        relativeOutputPath: 'dist/generated.txt',
        text: 'sensitive\n',
      },
    ], { repoRoot: fixtureRoot, outputRoot: fixtureRoot, failures });

    assert.equal(verified, 0);
    assert.equal(failures.length, 2);
    assert.ok(failures.every((failure) => /生成产物路径不安全/.test(failure)));
  } finally {
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});

test('artifact plan 缺失 relativeOutputPath 必须 fail-closed', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'release', 'ofstd-evidence-blockers'], 'missing-relative');
  const failures = [];
  try {
    const verified = checkCheckoutArtifacts([
      { outputPath: resolve(fixtureRoot, 'AGENTS.md'), text: 'malformed\n' },
    ], { repoRoot: fixtureRoot, outputRoot: fixtureRoot, failures });
    assert.equal(verified, 0);
    assert.deepEqual(failures, ['生成产物计划字段无效：relativeOutputPath']);
  } finally {
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});

test('artifact plan 缺失 outputPath 必须 fail-closed', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'release', 'ofstd-evidence-blockers'], 'missing-output');
  const failures = [];
  try {
    const verified = checkCheckoutArtifacts([
      { relativeOutputPath: 'dist/missing.txt', text: 'malformed\n' },
    ], { repoRoot: fixtureRoot, outputRoot: fixtureRoot, failures });
    assert.equal(verified, 0);
    assert.deepEqual(failures, ['生成产物计划字段无效：outputPath']);
  } finally {
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});

test('artifact plan relativeOutputPath 与 outputPath 不一致必须 fail-closed', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'release', 'ofstd-evidence-blockers'], 'mismatch-fields');
  const failures = [];
  try {
    const verified = checkCheckoutArtifacts([
      {
        relativeOutputPath: 'dist/expected.txt',
        outputPath: resolve(fixtureRoot, 'dist/actual.txt'),
        text: 'malformed\n',
      },
    ], { repoRoot: fixtureRoot, outputRoot: fixtureRoot, failures });
    assert.equal(verified, 0);
    assert.deepEqual(failures, ['生成产物路径不安全：dist/expected.txt']);
  } finally {
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});

test('artifact plan absolute relativeOutputPath 必须 fail-closed', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'release', 'ofstd-evidence-blockers'], 'absolute-relative');
  const failures = [];
  try {
    const absoluteRelativePath = resolve(fixtureRoot, 'absolute.txt');
    const verified = checkCheckoutArtifacts([
      {
        relativeOutputPath: absoluteRelativePath,
        outputPath: absoluteRelativePath,
        text: 'malformed\n',
      },
    ], { repoRoot: fixtureRoot, outputRoot: fixtureRoot, failures });
    assert.equal(verified, 0);
    assert.deepEqual(failures, [`生成产物路径不安全：${absoluteRelativePath}`]);
  } finally {
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});

test('artifact plan outputPath 在允许根外必须 fail-closed', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'release', 'ofstd-evidence-blockers'], 'outside-root');
  const failures = [];
  try {
    const outsidePath = resolve(repoRoot, 'AGENTS.md');
    const verified = checkCheckoutArtifacts([
      {
        relativeOutputPath: 'dist/outside.txt',
        outputPath: outsidePath,
        text: 'malformed\n',
      },
    ], { repoRoot: fixtureRoot, outputRoot: fixtureRoot, failures });
    assert.equal(verified, 0);
    assert.deepEqual(failures, ['生成产物路径不安全：dist/outside.txt']);
  } finally {
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});

test('公开 checkArtifacts 必须对六类非法 artifact plan fail-closed', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'release', 'ofstd-evidence-blockers'], 'direct-check');
  const outsidePath = resolve(fixtureRoot, '..', 'ofstd-direct-check-outside.txt');
  const cases = [
    {
      name: '缺失 relativeOutputPath',
      plan: { outputPath: resolve(fixtureRoot, 'AGENTS.md'), text: 'malformed\n' },
      expected: '生成产物计划字段无效：relativeOutputPath',
    },
    {
      name: '缺失 outputPath',
      plan: { relativeOutputPath: 'dist/missing.txt', text: 'malformed\n' },
      expected: '生成产物计划字段无效：outputPath',
    },
    {
      name: 'absolute relativeOutputPath',
      plan: {
        relativeOutputPath: resolve(fixtureRoot, 'absolute.txt'),
        outputPath: resolve(fixtureRoot, 'absolute.txt'),
        text: 'malformed\n',
      },
      expected: `生成产物路径不安全：${resolve(fixtureRoot, 'absolute.txt')}`,
    },
    {
      name: 'traversal',
      plan: {
        relativeOutputPath: 'dist/../AGENTS.md',
        outputPath: resolve(fixtureRoot, 'AGENTS.md'),
        text: 'malformed\n',
      },
      expected: '生成产物路径不安全：dist/../AGENTS.md',
    },
    {
      name: 'outside root',
      plan: { relativeOutputPath: 'dist/outside.txt', outputPath: outsidePath, text: 'malformed\n' },
      expected: '生成产物路径不安全：dist/outside.txt',
    },
    {
      name: 'relative/output mismatch',
      plan: {
        relativeOutputPath: 'dist/expected.txt',
        outputPath: resolve(fixtureRoot, 'dist/actual.txt'),
        text: 'malformed\n',
      },
      expected: '生成产物路径不安全：dist/expected.txt',
    },
  ];

  try {
    for (const entry of cases) {
      const failures = [];
      const verified = checkArtifacts([entry.plan], failures, {
        repoRoot: fixtureRoot,
        outputRoot: fixtureRoot,
      });
      assert.equal(verified, 0, entry.name);
      assert.deepEqual(failures, [entry.expected], entry.name);
    }
  } finally {
    rmSync(outsidePath, { force: true });
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});

test('公开 writeArtifacts 必须拒绝六类非法 artifact plan 且不触碰根外文件', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'release', 'ofstd-evidence-blockers'], 'direct-write');
  const outsidePath = resolve(fixtureRoot, '..', 'ofstd-direct-write-outside.txt');
  const outsideBefore = 'outside-before\n';
  const cases = [
    {
      name: '缺失 relativeOutputPath',
      plan: { outputPath: resolve(fixtureRoot, 'AGENTS.md'), text: 'malformed\n' },
      expected: '生成产物计划字段无效：relativeOutputPath',
      target: resolve(fixtureRoot, 'AGENTS.md'),
    },
    {
      name: '缺失 outputPath',
      plan: { relativeOutputPath: 'dist/missing.txt', text: 'malformed\n' },
      expected: '生成产物计划字段无效：outputPath',
      target: resolve(fixtureRoot, 'dist/missing.txt'),
    },
    {
      name: 'absolute relativeOutputPath',
      plan: {
        relativeOutputPath: resolve(fixtureRoot, 'absolute.txt'),
        outputPath: resolve(fixtureRoot, 'absolute.txt'),
        text: 'malformed\n',
      },
      expected: `生成产物路径不安全：${resolve(fixtureRoot, 'absolute.txt')}`,
      target: resolve(fixtureRoot, 'absolute.txt'),
    },
    {
      name: 'traversal',
      plan: {
        relativeOutputPath: 'dist/../AGENTS.md',
        outputPath: resolve(fixtureRoot, 'AGENTS.md'),
        text: 'malformed\n',
      },
      expected: '生成产物路径不安全：dist/../AGENTS.md',
      target: resolve(fixtureRoot, 'AGENTS.md'),
    },
    {
      name: 'outside root',
      plan: { relativeOutputPath: 'dist/outside.txt', outputPath: outsidePath, text: 'malformed\n' },
      expected: '生成产物路径不安全：dist/outside.txt',
      target: outsidePath,
    },
    {
      name: 'relative/output mismatch',
      plan: {
        relativeOutputPath: 'dist/expected.txt',
        outputPath: resolve(fixtureRoot, 'dist/actual.txt'),
        text: 'malformed\n',
      },
      expected: '生成产物路径不安全：dist/expected.txt',
      target: resolve(fixtureRoot, 'dist/actual.txt'),
    },
  ];

  try {
    writeFileSync(outsidePath, outsideBefore, 'utf8');
    for (const entry of cases) {
      const before = existsSync(entry.target) ? readFileSync(entry.target, 'utf8') : null;
      const failures = [];
      const verified = writeArtifacts([entry.plan], {
        repoRoot: fixtureRoot,
        outputRoot: fixtureRoot,
        failures,
      });
      assert.equal(verified, 0, entry.name);
      assert.deepEqual(failures, [entry.expected], entry.name);
      assert.equal(existsSync(entry.target) ? readFileSync(entry.target, 'utf8') : null, before, entry.name);
    }
    assert.equal(readFileSync(outsidePath, 'utf8'), outsideBefore);
  } finally {
    rmSync(outsidePath, { force: true });
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});

test('checkout artifact 根与批量输入必须绝对路径、数组且 fail-closed', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'release', 'ofstd-evidence-blockers'], 'checkout-input');
  const distRoot = resolve(fixtureRoot, 'dist');
  const validPath = resolve(distRoot, 'valid.txt');
  const outsidePath = resolve(fixtureRoot, 'outside.txt');
  const relativeRoot = relative(repoRoot, fixtureRoot);
  const validPlan = {
    outputPath: validPath,
    relativeOutputPath: 'dist/valid.txt',
    text: 'valid\n',
  };
  const tempRoot = resolve(fixtureRoot, 'temp');
  try {
    mkdirSync(distRoot, { recursive: true });
    writeFileSync(validPath, validPlan.text, 'utf8');
    const invalidInputs = [
      {
        name: '相对根',
        plans: [validPlan],
        options: { repoRoot: relativeRoot, outputRoot: relativeRoot },
      },
      {
        name: '缺失 repoRoot',
        plans: [validPlan],
        options: { outputRoot: fixtureRoot },
      },
      {
        name: 'plans 为 null',
        plans: null,
        options: { repoRoot: fixtureRoot, outputRoot: fixtureRoot },
      },
    ];

    for (const entry of invalidInputs) {
      const failures = [];
      assert.doesNotThrow(() => {
        const verified = checkCheckoutArtifacts(entry.plans, { ...entry.options, failures });
        assert.equal(verified, 0, entry.name);
      }, entry.name);
      assert.ok(failures.length > 0, `${entry.name} 必须记录 fail-closed failure`);
    }

    const tempBefore = listEntries(tempRoot);
    const mixedFailures = [];
    const verified = checkCheckoutArtifacts([
      validPlan,
      {
        outputPath: outsidePath,
        relativeOutputPath: 'dist/../outside.txt',
        text: '不得写入\n',
      },
    ], {
      repoRoot: fixtureRoot,
      outputRoot: fixtureRoot,
      failures: mixedFailures,
    });
    assert.equal(verified, 0, '混合合法/非法 plan 必须整批拒绝');
    assert.equal(mixedFailures.length, 1);
    assert.equal(readFileSync(validPath, 'utf8'), validPlan.text, '整批拒绝时不得处理合法子集');
    assert.equal(existsSync(outsidePath), false, '整批拒绝时不得写入根外路径');
    assert.deepEqual(listEntries(tempRoot), tempBefore, '整批拒绝时不得写入 temp');
  } finally {
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});

test('OFSTD manifest 必须显式声明 sdkSurface 与 sequential，time vectors 不得被跳过', () => {
  const snapshot = loadConformanceSnapshot();
  snapshot.units.time.manifest.sdkSurface = 'WrongTimeSurface';
  let result = validateOfstdConformanceSnapshot(snapshot);
  let codes = result.failures.map((failure) => failure.code);
  assert.ok(codes.includes('manifest:time:sdk-surface'));

  const missingFieldsSnapshot = loadConformanceSnapshot();
  delete missingFieldsSnapshot.units.time.manifest.sdkSurface;
  delete missingFieldsSnapshot.units.time.manifest.sequential;
  missingFieldsSnapshot.units.time.vectors[0].method = 'unknownTimeMethod';

  result = validateOfstdConformanceSnapshot(missingFieldsSnapshot);
  codes = result.failures.map((failure) => failure.code);
  assert.ok(codes.includes('manifest:time:sdk-surface'));
  assert.ok(codes.includes('manifest:time:sequential'));
  assert.ok(codes.includes('vectors:time:unknown-method:unknownTimeMethod'));
});

test('OFSTD 真正 stateful unit 必须显式声明 stateful/sequential', () => {
  const snapshot = loadConformanceSnapshot();
  delete snapshot.units.collections.manifest.stateful;
  delete snapshot.units.collections.manifest.sequential;

  const result = validateOfstdConformanceSnapshot(snapshot);
  const codes = result.failures.map((failure) => failure.code);
  assert.ok(codes.includes('manifest:collections:stateful'));
  assert.ok(codes.includes('manifest:collections:sequential'));
});

test('OFSTD 当前 registry 的全部 unit 与 aggregate 必须通过唯一 matrix manifest schema', () => {
  const registry = loadModulesRegistry();
  const schema = loadConformanceSchemas().manifest;
  const units = registry.sdkCompositions.ofstd.contractUnits;
  const aggregatePath = resolve(repoRoot, 'tests', 'modules', 'ofstd', 'matrix.manifest.json');
  const aggregate = JSON.parse(readFileSync(aggregatePath, 'utf8'));
  const suites = units.map((unit) => registry.modules[unit].matrix.suites[0]);

    assert.deepEqual(aggregate.suites, suites);
    assert.deepEqual(validateJsonAgainstSchema(aggregate, schema), []);
    for (const unit of units) {
    const manifestFile = unit === 'foundation' ? 'matrix.manifest.json' : `${unit}.matrix.manifest.json`;
    const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'tests', 'modules', 'ofstd', manifestFile), 'utf8'));
    if (unit === 'foundation') {
      assert.deepEqual(manifest.suites, units.map((name) => registry.modules[name].matrix.suites[0]));
    } else {
      assert.equal(manifest.sdkSurface, registry.modules[unit].sdkSurface, unit);
      assert.deepEqual(manifest.suites, registry.modules[unit].matrix.suites, unit);
    }
    assert.deepEqual(validateJsonAgainstSchema(manifest, schema), [], unit);
  }
});

test('WASM adapter 缺失 sdkSurface 必须 fail-closed，不能推导下划线类名', async () => {
  const { resolveSdkSurface } = await import('../framework/adapters/wasm.mjs');
  assert.equal(resolveSdkSurface('deterministic_random', 'DeterministicRandom'), 'DeterministicRandom');
  assert.throws(
    () => resolveSdkSurface('deterministic_random', undefined),
    /sdkSurface.*显式|缺少.*sdkSurface/,
  );
});

test('Foundation 负例 receipt 必须验证完整 error 字段而不是只接受 success', () => {
  const id = 'capability-unknown';
  const receipt = [
    `OFSTD_RECEIPT id=foundation-vector:${id} path=direct-raw outcome=specified-negative status=-2 caseId=foundation-vector:${id} errorCode=-2 errorName=OFSN_ERR_INVALID_ARG errorMessage=invalid argument errorModule=foundation ok=1`,
  ].join('\n');
  assert.deepEqual(
    [...parseFoundationReceipts(receipt, {
      id,
      expect: { status: -2, name: 'OFSN_ERR_INVALID_ARG', message: 'invalid argument', module: 'foundation' },
    })],
    [`foundation-vector:${id}`],
  );
});

test('Foundation vector receipt 必须绑定 direct-raw lane', () => {
  const id = 'alloc-nonzero';
  const output = [
    `OFSTD_RECEIPT id=foundation-vector:${id} path=runtime-direct outcome=success status=0 caseId=foundation-vector:${id} ok=1`,
    'OFSTD_RECEIPT id=foundation-core:ofsn_alloc path=runtime-direct outcome=success status=0 caseId=foundation-core:ofsn_alloc ok=1',
  ].join('\n');
  assert.throws(
    () => parseFoundationReceipts(output, { id }),
    /Foundation receipt 不完整或断言失败/,
  );
});

test('Foundation core receipt 必须绑定 runtime-direct lane', () => {
  const id = 'alloc-nonzero';
  const output = [
    `OFSTD_RECEIPT id=foundation-vector:${id} path=direct-raw outcome=success status=0 caseId=foundation-vector:${id} ok=1`,
    'OFSTD_RECEIPT id=foundation-core:ofsn_alloc path=direct-raw outcome=success status=0 caseId=foundation-core:ofsn_alloc ok=1',
  ].join('\n');
  assert.throws(
    () => parseFoundationReceipts(output, { id }),
    /Foundation receipt 不完整或断言失败/,
  );
});

test('Foundation parser 必须拒绝重复、未知额外 receipt 与错误字段 mutation', () => {
  const id = 'capability-unknown';
  const validNegative = `OFSTD_RECEIPT id=foundation-vector:${id} path=direct-raw outcome=specified-negative status=-2 caseId=foundation-vector:${id} errorCode=-2 errorName=OFSN_ERR_INVALID_ARG errorMessage=invalid argument: "x y" = <bad> errorModule=foundation ok=1`;
  const vector = {
    id,
    expect: {
      status: -2,
      name: 'OFSN_ERR_INVALID_ARG',
      message: 'invalid argument: "x y" = <bad>',
      module: 'foundation',
    },
  };

  assert.deepEqual([...parseFoundationReceipts(validNegative, vector)], [`foundation-vector:${id}`]);
  assert.throws(
    () => parseFoundationReceipts(`${validNegative}\n${validNegative}`, vector),
    /重复|duplicate|不完整/,
  );
  assert.throws(
    () => parseFoundationReceipts(`${validNegative}\nOFSTD_RECEIPT id=other:unknown path=direct-raw outcome=success status=0 caseId=other:unknown ok=1`, vector),
    /未知|不完整/,
  );

  for (const mutation of [
    validNegative.replace('errorCode=-2', 'errorCode=-1'),
    validNegative.replace('errorName=OFSN_ERR_INVALID_ARG', 'errorName=OFSN_ERR_UNKNOWN'),
    validNegative.replace(' errorMessage=invalid argument: "x y" = <bad>', ''),
    validNegative.replace('errorModule=foundation', 'errorModule=other'),
    validNegative.replace('outcome=specified-negative', 'outcome=success'),
  ]) {
    assert.throws(() => parseFoundationReceipts(mutation, vector), /Foundation receipt 不完整或断言失败/);
  }
});

test('Foundation success receipt 不得携带 error 字段', () => {
  const id = 'alloc-nonzero';
  const receipt = `OFSTD_RECEIPT id=foundation-vector:${id} path=direct-raw outcome=success status=0 caseId=foundation-vector:${id} errorCode=0 errorName=OFSN_OK errorMessage=unexpected errorModule=foundation ok=1`;
  assert.throws(
    () => parseFoundationReceipts(receipt, { id }),
    /Foundation receipt 不完整或断言失败/,
  );
});

test('OFSTD suite manifest 必须复用 modules.json 的 underscore 到 suite 映射', () => {
  const manifest = resolveOfstdSuiteManifest('deterministic-random');
  assert.equal(manifest, 'deterministic_random.matrix.manifest.json');
  assert.equal(existsSync(resolve(repoRoot, 'tests', 'modules', 'ofstd', manifest)), true);
  const manifestJson = JSON.parse(readFileSync(resolve(repoRoot, 'tests', 'modules', 'ofstd', manifest), 'utf8'));
  assert.equal(manifestJson.module, 'deterministic_random');
  assert.equal(manifestJson.sdkSurface, 'DeterministicRandom');
});

test('Native/WASM conformance 必须复用已解析的 Foundation 版本向量', () => {
  assert.deepEqual(assertFoundationVersionCorpus(), {
    abiVersion: BigInt(foundationRuntimeVersions.abi.encoded).toString(),
    ofstdVersion: BigInt(foundationRuntimeVersions.ofstd.encoded).toString(),
  });
});

test('OFSTD suite closure 必须完整来自 modules.json contractUnits，且拒绝 aggregate override', () => {
  const registry = loadModulesRegistry();
  const units = registry.sdkCompositions.ofstd.contractUnits;
  const aggregate = JSON.parse(readFileSync(resolve(repoRoot, 'tests', 'modules', 'ofstd', 'matrix.manifest.json'), 'utf8'));
  const expectedSuites = units.map((unit) => registry.modules[unit].matrix.suites[0]);

  assert.ok(expectedSuites.includes('execution'));
  assert.deepEqual(aggregate.suites, expectedSuites);
  assert.deepEqual(
    resolveOfstdRuntimeUnits(registry, aggregate).map((entry) => entry.suite),
    expectedSuites,
  );
  assert.throws(
    () => resolveOfstdRuntimeUnits(registry, { ...aggregate, suites: ['ordinary-stale-suite'] }),
    /aggregate|derived|一致|suite/,
  );
  assert.throws(
    () => resolveOfstdRuntimeUnits(registry, { ...aggregate, suites: undefined }),
    /aggregate|derived|一致|suite/,
  );
  for (const unit of units) {
    const suite = registry.modules[unit].matrix.suites[0];
    const expectedManifest = unit === 'foundation' ? 'matrix.manifest.json' : `${unit}.matrix.manifest.json`;
    assert.equal(
      resolveOfstdSuiteManifest(suite),
      expectedManifest,
      `suite ${suite} 必须解析到 modules.json contract unit manifest`,
    );
    assert.notEqual(
      resolveOfstdSuiteManifest(suite, { suiteManifests: { [suite]: 'override.json' } }),
      'override.json',
      `suite ${suite} 不得接受 aggregate override`,
    );
  }
});

test('OFSTD evidence blockers 必须纳入现有 OFSL focused CI 门禁', () => {
  const stages = FAST_STAGES.filter((stage) => stage.name === 'test:ofstd-evidence-blockers');
  assert.equal(stages.length, 1, 'FAST_STAGES 必须唯一注册 OFSTD evidence blockers 门禁');
  assert.equal(stages[0].command, process.execPath);
  assert.deepEqual(stages[0].args.slice(0, 3), [
    '--test',
    '--test-concurrency=1',
    'tests/release/ofstdEvidenceBlockers.test.mjs',
  ]);
});

test('full CI 必须先整组构建 OFSTD 双轨，再让 matrix 复用产物', async () => {
  const { OFSL_FULL_STAGES } = await import('../../scripts/ci/ofsl-ci.mjs');
  const stages = OFSL_FULL_STAGES;
  const byName = (name) => stages.find((stage) => (typeof stage === 'string' ? stage : stage.name) === name);
  const names = stages.map((stage) => (typeof stage === 'string' ? stage : stage.name));
  assert.deepEqual(byName('test:ofstd-native').args.slice(-1), ['--build']);
  assert.deepEqual(byName('test:ofstd-wasm').args.slice(-1), ['--build']);
  assert.equal(byName('test:ofstd-matrix').args.includes('--build'), false);
  assert.ok(names.indexOf('test:ofstd-native') < names.indexOf('test:ofstd-wasm'));
  assert.ok(names.indexOf('test:ofstd-wasm') < names.indexOf('test:ofstd-matrix'));
});

test('package generator check 与 fast CI 默认覆盖 active，显式 all-modules 仅覆盖当前 IDL schema', () => {
  const packageJson = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'));
  assert.equal(packageJson.scripts['check:generator'], 'node scripts/generator/generate-from-idl.mjs --check');
  assert.doesNotMatch(packageJson.scripts['check:generator'], /--allow-partial-dist/);

  const failures = [];
  // 从 modules.json 派生集合，避免新增或清退模块时维护数量与 compatibility 魔数。
  const currentSchemaModules = listCurrentIdlModuleNames();
  const activeModules = listActiveModuleNames(failures);
  const defaultModules = resolveEmitJobs({}, failures).map((job) => job.moduleName);
  const allModules = resolveEmitJobs({ allModules: true }, failures).map((job) => job.moduleName);
  assert.deepEqual(failures, []);
  assert.deepEqual(defaultModules, activeModules);
  assert.equal(defaultModules.length, activeModules.length);
  assert.deepEqual(allModules, currentSchemaModules);
  const nonActiveModules = currentSchemaModules.filter((moduleName) => !activeModules.includes(moduleName));
  assert.deepEqual(
    allModules.filter((moduleName) => !defaultModules.includes(moduleName)),
    nonActiveModules,
  );

  const ciStagesSource = readFileSync(resolve(repoRoot, 'scripts', 'ci', 'ofsl-ci-stages.mjs'), 'utf8');
  const fastStages = ciStagesSource.match(/const FAST_STAGES = \[([\s\S]*?)\n\];/u)?.[1];
  assert.ok(fastStages, 'FAST_STAGES 必须存在');
  assert.match(fastStages, /\n\s*'check:generator',/u);
  assert.doesNotMatch(fastStages, /generate-from-idl\.mjs|--all-modules|--allow-partial-dist/u);
});
