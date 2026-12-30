import assert from 'node:assert/strict';
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test, { before } from 'node:test';

import { assertCandidateReportWritable, assertCandidateWritable, CANDIDATE_DIRTY_STATE_ENV,
  ensureOrdinaryCandidateOwner, initializeCandidateDirtyState } from '../../scripts/build/candidate-dirty-state.mjs';
import { writeBuildReport } from '../../scripts/build/build-all-report.mjs';
import { runActiveProfiles } from '../../scripts/build/build-active-profiles.mjs';
import { createOfslOutputLayoutEnvironment, OFSL_OUTPUT_LAYOUT_BINDING_ENV, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { buildManifest } from '../../scripts/release/build-manifest.mjs';
import { buildAuditReport } from '../../scripts/release/build-audit-report.mjs';
import { writeCiExecutionReference } from '../../scripts/ci/ofsl-ci.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { releaseGitEnvironment } from '../../scripts/release/lib/release-git-environment.mjs';
import { resolveNativeArtifactTarget } from '../../scripts/native/native-artifact-specs.mjs';
import { createCleanCandidateSource } from '../framework/cleanCandidateCliSource.mjs';

const sourceRoot = resolve(import.meta.dirname, '../..');

function fixture(t) {
  const root = mkdtempSync(resolve(sourceRoot, 'temp/candidate-report-owner-'));
  writeFileSync(resolve(root, 'README.md'), '本目录验证候选报告写入隔离。\n');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const base = resolve(root, 'candidate');
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: base, outputTarget: 'windows-x64' });
  const state = resolve(base, 'reports/build/candidate-dirty-state.json');
  mkdirSync(dirname(state), { recursive: true });
  writeFileSync(state, JSON.stringify({ sourceRoot, outputBaseRoot: base, outputTarget: 'windows-x64',
    candidateId: 'owned', sourceCommit: 'a'.repeat(40), paths: [], passedStages: [] }));
  return { root, base, layout, state };
}

function withCleanBinding(run) {
  const keys = [OFSL_OUTPUT_LAYOUT_BINDING_ENV, CANDIDATE_DIRTY_STATE_ENV];
  const previous = keys.map((key) => process.env[key]);
  for (const key of keys) delete process.env[key];
  try { return run(); } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
}

function cleanSourceFixture(t) {
  const root = mkdtempSync(resolve(sourceRoot, 'temp/ordinary-candidate-owner-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(resolve(root, 'README.md'), '独立 clean Source 和输出根，用于候选 owner 测试。\n');
  writeFileSync(resolve(root, '.gitignore'), '/temp/\n');
  writeFileSync(resolve(root, 'openfsn.package.json'), readFileSync(resolve(sourceRoot, 'openfsn.package.json')));
  mkdirSync(resolve(root, 'reports/migrations/v2'), { recursive: true });
  writeFileSync(resolve(root, 'reports/migrations/v2/candidate-manifest.json'), '{}\n');
  const git = (args) => {
    const result = runReleaseProcess('git', args, { cwd: root, env: releaseGitEnvironment() });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git(['init', '--quiet']);
  git(['add', '.']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=/dev/null',
    'commit', '--quiet', '-m', '候选 owner fixture']);
  const sourceCommit = git(['rev-parse', 'HEAD']);
  const outputRoot = resolve(root, 'temp/candidate');
  const layout = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: outputRoot,
    mode: 'release', candidateId: 'ordinary-fixture', outputTarget: resolveNativeArtifactTarget().outputTarget });
  return { root, outputRoot, layout, sourceCommit };
}

let cliSource;
let warmedCliFixture;
function cleanCliFixture() {
  if (warmedCliFixture) {
    const fixture = warmedCliFixture;
    warmedCliFixture = undefined;
    return fixture;
  }
  if (!cliSource) {
    const root = mkdtempSync(resolve(sourceRoot, 'temp/ordinary-candidate-cli-'));
    writeFileSync(resolve(root, 'README.md'), '本目录保留隔离 Source 和真实 CLI 测试结果。\n');
    cliSource = createCleanCandidateSource(resolve(root, 'source'), { cli: true });
  }
  const outputParent = resolve(cliSource.sourceRoot, 'temp');
  mkdirSync(outputParent, { recursive: true });
  const base = mkdtempSync(resolve(outputParent, 'candidate-'));
  const layout = resolveOfslOutputLayout({ sourceRoot: cliSource.sourceRoot, outputBaseRoot: base,
    mode: 'release', candidateId: 'owned', outputTarget: resolveNativeArtifactTarget().outputTarget });
  const state = ensureOrdinaryCandidateOwner(layout, { environment: {} });
  return { root: base, base, state, layout, source: cliSource.sourceRoot };
}

before(() => {
  const fixture = cleanCliFixture();
  const { layout, source, state } = fixture;
  const loaded = runReleaseProcess(process.execPath, ['--input-type=module', '--eval', [
    "import assert from 'node:assert/strict';",
    "import { buildManifest } from './scripts/release/build-manifest.mjs';",
    "assert.equal(typeof buildManifest, 'function');",
  ].join('\n')], {
    cwd: source,
    env: { ...process.env, ...createOfslOutputLayoutEnvironment(layout),
      OPENFSN_VALIDATED_BUILD_PROFILES: 'crypto', [CANDIDATE_DIRTY_STATE_ENV]: state },
    timeout: 90_000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  assert.ifError(loaded.error);
  assert.equal(loaded.status, 0,
    `clean Source 无法加载 build-manifest 入口：error=${loaded.error?.message ?? 'none'}; stderr=${loaded.stderr ?? ''}`);
  assert.equal(lstatSync(resolve(source, 'node_modules'), { throwIfNoEntry: false }), undefined,
    'clean Source 预检不得创建 node_modules 链接');
  warmedCliFixture = fixture;
});

function cliFailureDiagnostic(result) {
  return `error=${result.error?.code ?? 'none'}: ${result.error?.message ?? 'none'}; `
    + `signal=${result.signal ?? 'none'}; stderr=${result.stderr ?? ''}`;
}

test('普通 release 多 profile 在首次产出前登记 owner，并允许同候选后续独立步骤', (t) => {
  const { root, layout } = cleanSourceFixture(t);
  const state = resolve(layout.paths.outputBaseRoot, 'reports/build/candidate-dirty-state.json');
  const commands = [];
  const result = runActiveProfiles({ rootDir: root, layout, environment: {}, profiles: ['crypto', 'filesystem'],
    validateProfileImpl() {}, log() {}, spawnSyncImpl(_command, args, options) {
      commands.push(args);
      assert.ok(existsSync(state), '首个 pack 前必须登记候选 owner');
      assertCandidateWritable(layout, { environment: options.env });
      if (args.includes('--skip-build') && args.includes('crypto')) {
        const manifest = resolve(layout.paths.sdk, 'modules/crypto/manifest.json');
        mkdirSync(dirname(manifest), { recursive: true });
        writeFileSync(manifest, '{}\n');
      }
      return { status: 0 };
    } });
  assert.equal(result.exitCode, 0);
  assert.equal(commands.length, 4);
  assert.doesNotThrow(() => assertCandidateWritable(layout, { environment: {} }));
  assert.doesNotThrow(() => assertCandidateReportWritable(layout, { environment: {} }));
});

test('普通候选能只读重验 canonical owner，显式无效 env 和无 owner 已物化根均拒绝', (t) => {
  const { root, layout, sourceCommit } = cleanSourceFixture(t);
  const environment = {};
  initializeCandidateDirtyState({ rootDir: root, candidateId: layout.paths.candidateId, sourceCommit, layout, environment });
  const manifest = resolve(layout.paths.sdk, 'modules/crypto/manifest.json');
  mkdirSync(dirname(manifest), { recursive: true });
  writeFileSync(manifest, '原 manifest 字节\n');
  assert.doesNotThrow(() => assertCandidateReportWritable(layout, { environment: {} }));
  assert.throws(() => assertCandidateReportWritable(layout, { environment: { [CANDIDATE_DIRTY_STATE_ENV]: '' } }));
  const other = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: layout.paths.outputBaseRoot,
    mode: 'release', candidateId: 'other', outputTarget: layout.paths.outputTarget });
  assert.throws(() => assertCandidateReportWritable(other, { environment: {} }), /不一致/u);
  assert.equal(readFileSync(manifest, 'utf8'), '原 manifest 字节\n');
});

test('普通候选首次登记拒绝 dirty Source、无 owner 已物化根和无效显式 env', (t) => {
  for (const reason of ['dirty', 'legacy-allowed-dirty', 'materialized', 'invalid-env']) {
    const { root, layout } = cleanSourceFixture(t);
    const state = resolve(layout.paths.outputBaseRoot, 'reports/build/candidate-dirty-state.json');
    let manifest;
    if (reason === 'dirty') writeFileSync(resolve(root, 'README.md'), '源码发生变化\n');
    if (reason === 'legacy-allowed-dirty') writeFileSync(resolve(root, 'reports/migrations/v2/candidate-manifest.json'), '{"drift":true}\n');
    if (reason === 'materialized') {
      manifest = resolve(layout.paths.sdk, 'modules/crypto/manifest.json');
      mkdirSync(dirname(manifest), { recursive: true });
      writeFileSync(manifest, '已有原件\n');
    }
    const environment = reason === 'invalid-env' ? { [CANDIDATE_DIRTY_STATE_ENV]: '' } : {};
    assert.throws(() => runActiveProfiles({ rootDir: root, layout, environment, profiles: ['crypto'],
      spawnSyncImpl() { throw new Error('不应执行子进程'); } }), /非受管改动|已物化|不能为空/u);
    assert.equal(existsSync(state), false);
    if (manifest) assert.equal(readFileSync(manifest, 'utf8'), '已有原件\n');
  }
});

test('普通候选拒绝仓外输出，且同 HEAD 的未提交源码漂移不得续写', (t) => {
  const { root, layout, sourceCommit } = cleanSourceFixture(t);
  const outside = resolve(sourceRoot, '..', `outside-ordinary-${process.pid}-${Date.now()}`);
  const foreign = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: outside, mode: 'release',
    candidateId: 'ordinary-fixture', outputTarget: layout.paths.outputTarget });
  assert.throws(() => runActiveProfiles({ rootDir: root, layout: foreign, environment: {}, profiles: ['crypto'] }), /项目 temp/u);
  assert.equal(existsSync(outside), false);
  const environment = {};
  const state = initializeCandidateDirtyState({ rootDir: root, candidateId: layout.paths.candidateId, sourceCommit, layout, environment });
  const original = readFileSync(state);
  writeFileSync(resolve(root, 'README.md'), '同 HEAD 下源码已改变\n');
  assert.throws(() => assertCandidateWritable(layout, { environment: {} }), /Source.*(?:dirty|改动)/u);
  assert.throws(() => assertCandidateReportWritable(layout, { environment: {} }), /Source.*(?:dirty|改动)/u);
  assert.deepEqual(readFileSync(state), original);
});

test('普通 release CLI 使用现有 canonical owner，报告和 CI 到达各自真实校验', (t) => {
  const { root, base, state, layout, source } = cleanCliFixture();
  const delivery = resolve(layout.paths.sdk, 'modules/crypto');
  mkdirSync(delivery, { recursive: true });
  const common = ['--output-root', base, '--mode', 'release', '--candidate-id', 'owned', '--output-target', layout.paths.outputTarget];
  const environment = { ...process.env, OPENFSN_VALIDATED_BUILD_PROFILES: 'crypto' };
  environment.EMSDK = resolve(root, 'missing-emsdk');
  delete environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  delete environment[CANDIDATE_DIRTY_STATE_ENV];
  const invoke = (entry, args, env = environment) => runReleaseProcess(process.execPath, [entry, ...args],
    { cwd: source, env, timeout: 120_000, maxBuffer: 1024 * 1024, windowsHide: true });
  const manifest = invoke('scripts/release/build-manifest.mjs', [layout.paths.version, '--module', 'crypto',
    '--delivery-root', delivery, ...common]);
  assert.equal(manifest.status, 1, cliFailureDiagnostic(manifest));
  assert.match(manifest.stderr, /EMSDK root 缺失/u);
  const report = resolve(base, 'reports/release', layout.paths.version, 'artifact_manifest.json');
  assert.equal(existsSync(report), false);
  const original = readFileSync(state);
  const invalid = invoke('scripts/release/build-manifest.mjs', [layout.paths.version, '--module', 'crypto',
    '--delivery-root', delivery, ...common], { ...environment, [CANDIDATE_DIRTY_STATE_ENV]: '' });
  assert.equal(invalid.status, 1, cliFailureDiagnostic(invalid));
  assert.match(invalid.stderr, /不能为空/u);
  assert.deepEqual(readFileSync(state), original);
  const audit = invoke('scripts/release/build-audit-report.mjs', [layout.paths.version, '--module', 'crypto',
    '--reuse-validated-build', '--delivery-root', delivery, ...common]);
  assert.equal(audit.status, 1, cliFailureDiagnostic(audit));
  assert.match(audit.stderr, /pack 复用缺少已验证产物/u);
  const blocker = resolve(root, 'existing-ref.json');
  writeFileSync(blocker, '保留原引用\n');
  const ci = invoke('scripts/ci/ofsl-ci.mjs', ['--profile', 'fast', '--execution-reference-output', blocker, ...common]);
  assert.equal(ci.status, 1, cliFailureDiagnostic(ci));
  assert.match(ci.stderr, /CI reference 已存在/u);
  assert.equal(readFileSync(blocker, 'utf8'), '保留原引用\n');
});

test('Generator --check 与非法 pack/materialize 目标不创建候选 owner', (t) => {
  const { root } = fixture(t);
  const base = resolve(root, 'fresh');
  mkdirSync(base, { recursive: true });
  writeFileSync(resolve(base, 'README.md'), '独立输出根。\n');
  const legacy = resolve(root, 'legacy/dist/releases/2.8.3/sdk');
  mkdirSync(legacy, { recursive: true });
  writeFileSync(resolve(legacy, 'marker'), '旧原件\n');
  const otherSdk = resolve(root, 'other/dist/windows-x64/development/2.8.3/sdk/modules/crypto');
  mkdirSync(otherSdk, { recursive: true });
  writeFileSync(resolve(otherSdk, 'marker'), '其他 SDK 原件\n');
  const environment = { ...process.env };
  delete environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  delete environment[CANDIDATE_DIRTY_STATE_ENV];
  const common = ['--output-root', base, '--mode', 'release', '--candidate-id', 'fresh', '--output-target', 'windows-x64'];
  for (const [entry, args] of [
    ['scripts/generator/generate-from-idl.mjs', ['--check', '--module', 'foundation', ...common]],
    ['scripts/sdk/pack.mjs', ['--module', 'crypto', '--artifact-root', legacy, ...common]],
    ['scripts/sdk/materialize-delivery.mjs', ['--module', 'crypto', '--skip-build', '--delivery-root', legacy, ...common]],
    ['scripts/sdk/materialize-delivery.mjs', ['--module', 'crypto', '--skip-build', '--delivery-root', otherSdk, ...common]],
  ]) {
    const result = runReleaseProcess(process.execPath, [entry, ...args], { cwd: sourceRoot, env: environment,
      timeout: 120_000, maxBuffer: 1024 * 1024, windowsHide: true });
    assert.notEqual(result.status, 0, entry);
    assert.doesNotMatch(result.stderr, /未知参数|需要值/u, entry);
    if (entry.endsWith('/pack.mjs')) assert.match(result.stderr, /artifact.*根/u);
    if (entry.endsWith('/materialize-delivery.mjs')) {
      assert.match(result.stderr, args.includes(otherSdk) ? /当前布局.*SDK/u : /输出根.*产物/u);
    }
    assert.equal(existsSync(resolve(base, 'reports/build/candidate-dirty-state.json')), false, entry);
    assert.equal(readFileSync(resolve(legacy, 'marker'), 'utf8'), '旧原件\n');
    assert.equal(readFileSync(resolve(otherSdk, 'marker'), 'utf8'), '其他 SDK 原件\n');
  }
});

test('公开 build:sdk 在编译写入前拒绝同 HEAD 的 dirty Source', () => {
  const { base, state, layout, source } = cleanCliFixture();
  const readme = resolve(source, 'README.md');
  const original = readFileSync(readme);
  const stateBytes = readFileSync(state);
  const environment = { ...process.env };
  delete environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  delete environment[CANDIDATE_DIRTY_STATE_ENV];
  try {
    writeFileSync(readme, '测试未提交源码漂移\n');
    const result = runReleaseProcess(process.execPath, ['scripts/sdk/build-sdk.mjs', '--module', 'crypto',
      '--output-root', base, '--mode', 'release', '--candidate-id', 'owned', '--output-target', layout.paths.outputTarget],
    { cwd: source, env: environment, timeout: 120_000, maxBuffer: 1024 * 1024, windowsHide: true });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Source.*改动/u);
    assert.deepEqual(readFileSync(state), stateBytes);
  } finally {
    writeFileSync(readme, original);
  }
});

test('普通候选第二个 profile 真实 pack 不清理首个 profile，并继续到 Generator 安全预检', (t) => {
  const { base, layout, source } = cleanCliFixture();
  const first = resolve(layout.paths.sdk, 'modules/filesystem/manifest.json');
  mkdirSync(dirname(first), { recursive: true });
  writeFileSync(first, '首个 profile 原字节\n');
  const block = resolve(layout.paths.generated, 'cpp/crypto_primitives');
  mkdirSync(dirname(block), { recursive: true });
  writeFileSync(block, '非目录阻断文件\n');
  const environment = { ...process.env };
  delete environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  delete environment[CANDIDATE_DIRTY_STATE_ENV];
  const result = runReleaseProcess(process.execPath, ['scripts/sdk/pack.mjs', '--module', 'crypto',
    '--output-root', base, '--mode', 'release', '--candidate-id', 'owned', '--output-target', layout.paths.outputTarget],
  { cwd: source, env: environment, timeout: 120_000, maxBuffer: 1024 * 1024, windowsHide: true });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stderr, /candidate 输出根必须全新/u);
  assert.match(result.stderr, /Generator|非目录|ENOTDIR/u);
  assert.equal(readFileSync(first, 'utf8'), '首个 profile 原字节\n');
  assert.equal(readFileSync(block, 'utf8'), '非目录阻断文件\n');
});

test('development 报告写入口拒绝候选已占用根，已存在和未创建的文件均受保护', (t) => withCleanBinding(() => {
  const { root, base, layout, state } = fixture(t);
  const version = layout.paths.version;
  const report = resolve(base, 'reports/build', `build-all-${version}.json`);
  writeFileSync(report, '原报告字节\n');
  const original = readFileSync(report);
  const write = (selected) => writeBuildReport({ status: 'failed', args: { version }, stages: [],
    startedAt: new Date(0), repoRoot: sourceRoot, layout: selected });
  assert.throws(() => write(layout), /候选.*报告|报告.*候选/u);
  assert.deepEqual(readFileSync(report), original);
  const deliveryRoot = resolve(layout.paths.sdk, 'modules/crypto');
  mkdirSync(deliveryRoot, { recursive: true });
  for (const run of [
    () => buildManifest(version, { moduleName: 'crypto', outputRoot: base, deliveryRoot, layout }),
    () => buildAuditReport(version, { moduleName: 'crypto', outputRoot: base, deliveryRoot, layout, quick: true }),
  ]) assert.throws(run, /候选.*报告|报告.*候选/u);
  assert.equal(existsSync(resolve(base, 'reports/release', version, 'artifact_manifest.json')), false);
  assert.equal(existsSync(resolve(base, 'reports/release', version, 'audit_report.json')), false);
  const other = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: resolve(root, 'development'), outputTarget: 'windows-x64' });
  write(other);
  assert.ok(existsSync(resolve(other.paths.outputBaseRoot, 'reports/build', `build-all-${version}.json`)));
  assert.ok(existsSync(state));
}));

test('候选报告路径的 owner 检查同时覆盖已有和未创建的 CI 引用，旧冻结报告亦受保护', (t) => {
  const { root, base } = fixture(t);
  const development = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: resolve(root, 'development'), outputTarget: 'windows-x64' });
  const reference = resolve(base, 'reports/build/ci-execution-reference.json');
  for (const present of [false, true]) {
    if (present) writeFileSync(reference, '原引用字节\n');
    assert.throws(() => assertCandidateReportWritable(development, { environment: {}, writePaths: [reference] }), /候选.*报告|报告.*候选/u);
    if (present) assert.equal(readFileSync(reference, 'utf8'), '原引用字节\n');
    else assert.equal(existsSync(reference), false);
  }
  const legacyBase = resolve(root, 'legacy');
  const final = resolve(legacyBase, 'reports/migrations/v2/final-receipt.json');
  mkdirSync(dirname(final), { recursive: true });
  writeFileSync(final, '{}\n');
  assert.throws(() => assertCandidateReportWritable(development, { environment: {},
    writePaths: [resolve(legacyBase, 'reports/build/ci-execution-reference.json')] }), /候选.*报告|报告.*候选/u);
  assert.equal(readFileSync(final, 'utf8'), '{}\n');
});

test('无布局时可在独立根写报告，旧交付和旧报告仍只读', (t) => withCleanBinding(() => {
  const { root } = fixture(t);
  const old = resolve(root, 'legacy/dist/releases/2.0.0/sdk/manifest.json');
  mkdirSync(dirname(old), { recursive: true });
  writeFileSync(old, '旧交付原字节\n');
  const legacyReports = resolve(root, 'legacy/reports/migrations/v2/final-receipt.json');
  mkdirSync(dirname(legacyReports), { recursive: true });
  writeFileSync(legacyReports, '旧冻结原字节\n');
  const outputRoot = resolve(root, 'independent');
  assert.doesNotThrow(() => assertCandidateReportWritable(null, { sourceRoot, outputRoot }));
  writeBuildReport({ status: 'failed', args: { version: '2.0.0' }, stages: [], startedAt: new Date(0),
    repoRoot: sourceRoot, outputRoot, layout: null });
  assert.ok(existsSync(resolve(outputRoot, 'reports/build/build-all-2.0.0.json')));
  assert.throws(() => assertCandidateReportWritable(null, { sourceRoot, outputRoot: resolve(root, 'legacy') }), /候选.*报告/u);
  assert.equal(readFileSync(old, 'utf8'), '旧交付原字节\n');
  assert.equal(readFileSync(legacyReports, 'utf8'), '旧冻结原字节\n');
}));

test('CI CLI 在执行阶段前拒绝将 ref 或 evidence-parent 指向候选报告和固定产物', (t) => {
  const { root, base } = fixture(t);
  const existing = resolve(root, 'existing-ref.json');
  writeFileSync(existing, '原文件\n');
  const environment = { ...process.env };
  delete environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  delete environment[CANDIDATE_DIRTY_STATE_ENV];
  const ref = resolve(base, 'reports/build/ci-execution-reference.json');
  writeFileSync(ref, '候选引用\n');
  const fixed = resolve(root, 'dist/releases/1.0.0');
  mkdirSync(fixed, { recursive: true });
  const marker = resolve(fixed, 'marker');
  writeFileSync(marker, '固定产物\n');
  for (const args of [
    ['--execution-reference-output', ref],
    ['--evidence-parent', fixed, '--execution-reference-output', existing],
  ]) {
    const result = runReleaseProcess(process.execPath, ['scripts/ci/ofsl-ci.mjs', '--profile', 'fast',
      '--output-root', resolve(root, 'development'), ...args],
    { cwd: sourceRoot, env: environment, timeout: 30_000 });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /候选.*报告|报告.*候选|产物.*输出根|输出根.*产物/u);
  }
  assert.equal(readFileSync(ref, 'utf8'), '候选引用\n');
  assert.equal(readFileSync(existing, 'utf8'), '原文件\n');
  assert.equal(readFileSync(marker, 'utf8'), '固定产物\n');
});

test('CI 写引用前重验候选 owner，并以独占创建保留已有引用', (t) => {
  const { root, base, state } = fixture(t);
  const development = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: resolve(root, 'development'), outputTarget: 'windows-x64' });
  const referenceOutput = resolve(base, 'reports/build/ci-execution-reference.json');
  const stateBytes = readFileSync(state);
  rmSync(state);
  assert.doesNotThrow(() => assertCandidateReportWritable(development, { environment: {}, writePaths: [referenceOutput] }));
  writeFileSync(state, stateBytes);
  const evidencePath = resolve(root, 'execution.json');
  writeFileSync(evidencePath, '{}\n');
  assert.throws(() => writeCiExecutionReference({ sourceRoot, referenceOutput, evidencePath, layout: development, environment: {} }), /候选.*报告/u);
  assert.equal(existsSync(referenceOutput), false);
  const ordinaryReference = resolve(root, 'development/reference.json');
  const write = () => writeCiExecutionReference({ sourceRoot, referenceOutput: ordinaryReference, evidencePath,
    layout: development, environment: {} });
  write();
  const original = readFileSync(ordinaryReference);
  assert.throws(write, /EEXIST/u);
  assert.deepEqual(readFileSync(ordinaryReference), original);
});

test('SDK 复制 CLI 在冻结候选或链接目标写入前拒绝，并允许开发布局', (t) => {
  const { root, base } = fixture(t);
  const environment = { ...process.env };
  delete environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  delete environment[CANDIDATE_DIRTY_STATE_ENV];
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: base, mode: 'release',
    candidateId: 'copy-frozen', outputTarget: 'windows-x64' });
  const source = resolve(layout.paths.generated, 'wasm/foundation');
  const target = resolve(layout.paths.generated, 'ts/foundation');
  mkdirSync(source, { recursive: true });
  mkdirSync(target, { recursive: true });
  writeFileSync(resolve(source, 'foundation.wasm'), 'new wasm\n');
  writeFileSync(resolve(source, 'foundation.js'), 'new glue\n');
  writeFileSync(resolve(target, 'foundation.wasm'), 'frozen wasm\n');
  writeFileSync(resolve(target, 'foundation.wasm.js'), 'frozen glue\n');
  const receipt = resolve(base, 'reports/migrations/v2/final-receipt.json');
  mkdirSync(dirname(receipt), { recursive: true });
  writeFileSync(receipt, JSON.stringify({ sourceBinding: { sourceRoot, outputBaseRoot: base,
    outputTarget: 'windows-x64', candidateId: 'copy-frozen' } }));
  const run = (outputRoot, mode, candidateId = null) => runReleaseProcess(process.execPath,
    ['scripts/sdk/copy-native-sources.mjs', '--module', 'foundation', '--output-root', outputRoot,
      '--mode', mode, '--output-target', 'windows-x64', ...(candidateId ? ['--candidate-id', candidateId] : [])],
    { cwd: sourceRoot, env: environment, timeout: 30_000, windowsHide: true });
  const rejected = run(base, 'release', 'copy-frozen');
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /冻结候选禁止写入/u);
  assert.equal(readFileSync(resolve(target, 'foundation.wasm'), 'utf8'), 'frozen wasm\n');
  assert.equal(readFileSync(resolve(target, 'foundation.wasm.js'), 'utf8'), 'frozen glue\n');

  const devBase = resolve(root, 'development');
  const dev = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: devBase, mode: 'development', outputTarget: 'windows-x64' });
  const devSource = resolve(dev.paths.generated, 'wasm/foundation');
  const devTarget = resolve(dev.paths.generated, 'ts/foundation');
  mkdirSync(devSource, { recursive: true });
  mkdirSync(devTarget, { recursive: true });
  writeFileSync(resolve(devSource, 'foundation.wasm'), 'development wasm\n');
  writeFileSync(resolve(devSource, 'foundation.js'), 'development glue\n');
  writeFileSync(resolve(devTarget, 'foundation.wasm'), 'before\n');
  const linkTarget = resolve(root, 'link-target');
  mkdirSync(linkTarget, { recursive: true });
  symlinkSync(linkTarget, resolve(devTarget, 'foundation.wasm.js'), 'junction');
  const linked = run(devBase, 'development');
  assert.equal(linked.status, 1);
  assert.match(linked.stderr, /symlink|Junction/u);
  assert.equal(readFileSync(resolve(devTarget, 'foundation.wasm'), 'utf8'), 'before\n');
  rmSync(resolve(devTarget, 'foundation.wasm.js'));
  const allowed = run(devBase, 'development');
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(readFileSync(resolve(devTarget, 'foundation.wasm'), 'utf8'), 'development wasm\n');
  assert.equal(readFileSync(resolve(devTarget, 'foundation.wasm.js'), 'utf8'), 'development glue\n');
});

test('SDK 复制真实 CLI 安全替换目标硬链接，并允许读取硬链接来源', (t) => {
  const root = mkdtempSync(resolve(sourceRoot, 'temp/sdk-copy-hardlink-'));
  writeFileSync(resolve(root, 'README.md'), '本目录验证 SDK 复制 CLI 的硬链接行为。\n');
  if (!process.env.OFSL_KEEP_HARDLINK_FIXTURES) t.after(() => rmSync(root, { recursive: true, force: true }));
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: root, mode: 'development', outputTarget: 'windows-x64' });
  const source = resolve(layout.paths.generated, 'wasm/foundation');
  const target = resolve(layout.paths.generated, 'ts/foundation');
  mkdirSync(source, { recursive: true });
  mkdirSync(target, { recursive: true });
  const sourceBytes = resolve(root, 'source-bytes');
  writeFileSync(sourceBytes, 'source wasm\n');
  linkSync(sourceBytes, resolve(source, 'foundation.wasm'));
  writeFileSync(resolve(source, 'foundation.js'), 'source glue\n');
  const receipt = resolve(root, 'other-candidate/reports/migrations/v2/final-raw-receipt.json');
  mkdirSync(dirname(receipt), { recursive: true });
  writeFileSync(receipt, '冻结报告原字节\n');
  const linkedTarget = resolve(target, 'foundation.wasm.js');
  linkSync(receipt, linkedTarget);
  assert.equal(lstatSync(linkedTarget).nlink, 2);
  writeFileSync(resolve(target, 'foundation.wasm'), '旧目标\n');
  const environment = { ...process.env };
  delete environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  delete environment[CANDIDATE_DIRTY_STATE_ENV];
  const result = runReleaseProcess(process.execPath, ['scripts/sdk/copy-native-sources.mjs', '--module', 'foundation',
    '--output-root', root, '--mode', 'development', '--output-target', 'windows-x64'],
  { cwd: sourceRoot, env: environment, timeout: 30_000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(receipt, 'utf8'), '冻结报告原字节\n');
  assert.equal(readFileSync(linkedTarget, 'utf8'), 'source glue\n');
  assert.equal(lstatSync(linkedTarget).nlink, 1);
  assert.equal(readFileSync(resolve(target, 'foundation.wasm'), 'utf8'), 'source wasm\n');
  assert.equal(readFileSync(sourceBytes, 'utf8'), 'source wasm\n');
  assert.equal(lstatSync(sourceBytes).nlink, 2);
});

test('SDK 复制 CLI 必须确权普通候选，且先预检复制路径', () => {
  const { source, base, layout, state } = cleanCliFixture();
  const environment = { ...process.env };
  delete environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  delete environment[CANDIDATE_DIRTY_STATE_ENV];
  const run = (outputRoot) => runReleaseProcess(process.execPath,
    ['scripts/sdk/copy-native-sources.mjs', '--module', 'foundation', '--output-root', outputRoot,
      '--mode', 'release', '--output-target', layout.paths.outputTarget, '--candidate-id', 'owned'],
    { cwd: source, env: environment, timeout: 30_000, windowsHide: true });
  const seedCopies = (outputLayout) => {
    const wasm = resolve(outputLayout.paths.generated, 'wasm/foundation');
    const ts = resolve(outputLayout.paths.generated, 'ts/foundation');
    mkdirSync(wasm, { recursive: true });
    mkdirSync(ts, { recursive: true });
    writeFileSync(resolve(wasm, 'foundation.wasm'), 'wasm\n');
    writeFileSync(resolve(wasm, 'foundation.js'), 'glue\n');
    return ts;
  };
  const target = seedCopies(layout);
  assert.equal(run(base).status, 0);
  assert.equal(readFileSync(resolve(target, 'foundation.wasm'), 'utf8'), 'wasm\n');
  assert.equal(existsSync(state), true);

  const unownedRoot = mkdtempSync(resolve(source, 'temp/unowned-copy-'));
  const unowned = resolveOfslOutputLayout({ sourceRoot: source, outputBaseRoot: unownedRoot,
    mode: 'release', candidateId: 'owned', outputTarget: layout.paths.outputTarget });
  const unownedTarget = seedCopies(unowned);
  const rejected = run(unownedRoot);
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.match(rejected.stderr, /fresh 输出根/u);
  assert.equal(existsSync(resolve(unownedTarget, 'foundation.wasm')), false);
  assert.equal(existsSync(resolve(unownedRoot, 'reports/build/candidate-dirty-state.json')), false);

  const invalidRoot = mkdtempSync(resolve(source, 'temp/invalid-copy-'));
  const invalid = resolveOfslOutputLayout({ sourceRoot: source, outputBaseRoot: invalidRoot,
    mode: 'release', candidateId: 'owned', outputTarget: layout.paths.outputTarget });
  const invalidTarget = seedCopies(invalid);
  const linkTarget = resolve(invalidRoot, 'link-target');
  mkdirSync(linkTarget);
  symlinkSync(linkTarget, resolve(invalidTarget, 'foundation.wasm.js'), 'junction');
  const invalidResult = run(invalidRoot);
  assert.equal(invalidResult.status, 1);
  assert.match(invalidResult.stderr, /symlink|Junction/u);
  assert.equal(existsSync(resolve(invalidRoot, 'reports/build/candidate-dirty-state.json')), false);
  rmSync(resolve(invalidTarget, 'foundation.wasm.js'));
});
