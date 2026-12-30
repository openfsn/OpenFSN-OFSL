import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { createCiExecutionRecorder, ciExecutionReference } from '../../../scripts/ci/ofsl-ci-evidence.mjs';
import { CASE_ALLOCATION_GRAPH, caseIdsForDevelopmentStage, caseIdsForFinalRerunScope } from './caseAllocationModel.mjs';
import { assertPostCutoverCaseContext, readMigrationOwnerExecution, readModulesAggregateExecutions,
  migrationBehaviorContext, migrationCaseBinding, recordMigrationOwnerOperation } from './migrationCaseEvidence.mjs';
import { createCiIdentityCapture } from '../../../scripts/ci/ofsl-ci-identity.mjs';
import { createOfslOutputLayoutEnvironment, OFSL_OUTPUT_LAYOUT_BINDING_ENV } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNodeBundledNpmCli } from '../../../scripts/lib/node-bundled-npm.mjs';
import { CANDIDATE_DIRTY_STATE_ENV, initializeCandidateDirtyState,
  recordCandidateStagePassed } from '../../../scripts/build/candidate-dirty-state.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';
import { createModulesAggregateResult, MODULES_AGGREGATE_GROUPS, parseModulesAggregateTap } from './modulesReceiptModel.mjs';
import { parseOfstdGreenArgs } from '../../ofstd/v2/run-ofstd-green.mjs';
import { parseModulesGreenArgs } from '../../modules/v2/run-modules-green.mjs';

const sourceRoot = resolve(import.meta.dirname, '../../..');
const parent = resolve(sourceRoot, 'temp/p42-resume-cases-20261017');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const candidate = { migrationRunId: 'a'.repeat(64), sourceTreeDigest: 'b'.repeat(64),
  receiptCoverageDigestMap: { caseAllocation: 'c'.repeat(64) } };

for (const mode of ['eval-short', 'eval-long', 'script', 'script-flags', 'npm', 'modules-eval']) {
  test(`同进程owner真实${mode}入口保留完整Node命令并经原reader验真`, (t) => {
    const diagnosticParent = resolve(sourceRoot, 'temp/p42-env-chain-20261019/command-fix');
    mkdirSync(diagnosticParent, { recursive: true });
    const root = mkdtempSync(resolve(diagnosticParent, 'invocation-'));
    writeFileSync(resolve(root, 'README.md'), '仅本轮完整Node命令身份的真实进程夹具，非候选验收。\n');
    writeFileSync(resolve(root, 'package.json'), `${JSON.stringify({ name: 'migration-command-fixture',
      private: true, scripts: { 'command-fixture': 'node --no-warnings command-fixture.mjs diagnostic-argument' } })}\n`);
    writeFileSync(resolve(root, 'openfsn.package.json'), readFileSync(resolve(sourceRoot, 'openfsn.package.json')));
    mkdirSync(resolve(root, 'tests/migration/v2'), { recursive: true });
    writeFileSync(resolve(root, 'tests/migration/v2/candidateMaterializer.mjs'), '// 仅操作owner的输入身份夹具。\n');
    mkdirSync(resolve(root, 'tests/modules/v2'), { recursive: true });
    writeFileSync(resolve(root, 'tests/modules/v2/run-modules-green.mjs'), '// 仅模块owner的输入身份夹具。\n');
    const owner = mode === 'modules-eval' ? 'modules-crypto' : 'contract';
    const ownerPath = owner === 'contract' ? 'tests/migration/v2/candidateMaterializer.mjs' : 'tests/modules/v2/run-modules-green.mjs';
    const moduleUrl = (path) => pathToFileURL(resolve(sourceRoot, path)).href;
    const script = `import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { recordMigrationOwnerOperation, readMigrationOwnerExecution } from ${JSON.stringify(moduleUrl('tests/migration/v2/migrationCaseEvidence.mjs'))};
import { caseIdsForDevelopmentStage } from ${JSON.stringify(moduleUrl('tests/migration/v2/caseAllocationModel.mjs'))};
import { resolveRunnerLayout } from ${JSON.stringify(moduleUrl('tests/framework/ofslRunnerLayout.mjs'))};
import { createOfslOutputLayoutEnvironment } from ${JSON.stringify(moduleUrl('scripts/lib/ofsl-output-layout.mjs'))};
import { ciExecutionReference } from ${JSON.stringify(moduleUrl('scripts/ci/ofsl-ci-evidence.mjs'))};
const root = process.cwd();
const layout = resolveRunnerLayout({ sourceRoot: root, args: ['--output-root', root] });
const environment = createOfslOutputLayoutEnvironment(layout);
const candidate = ${JSON.stringify(candidate)};
const owner = ${JSON.stringify(owner)};
const recorded = recordMigrationOwnerOperation({ owner, candidate, sourceRoot: root, outputRoot: root,
  layout, environment, caseRows: caseIdsForDevelopmentStage(owner).map((caseId) => ({ caseId,
    developmentOwnerStage: owner, targetRowIds: [caseId + '-row'] })), operation: () => ({ status: '真实同进程操作' }) });
const options = { owner, candidate, sourceRoot: root, outputRoot: root, environment,
  reference: recorded.evidence.reference, operationSource: recorded.evidence.operationSource,
  operationLayout: recorded.evidence.operationLayout, knownInputPaths: [${JSON.stringify(ownerPath)}] };
assert.equal(readMigrationOwnerExecution(options).executionComplete, true);
const path = resolve(root, recorded.evidence.reference.path);
const execution = JSON.parse(readFileSync(path, 'utf8'));
const stage = execution.stages[0];
assert.deepEqual(stage.args, [...process.execArgv, ...process.argv.slice(1)]);
assert.throws(() => readMigrationOwnerExecution({ ...options, owner: 'unknown-owner' }), /未知 migration owner/u);
assert.throws(() => readMigrationOwnerExecution({ ...options, owner: owner === 'contract' ? 'modules-crypto' : 'contract' }), /owner不匹配/u);
assert.throws(() => readMigrationOwnerExecution({ ...options,
  operationSource: { ...options.operationSource, module: 'wrong-entry.mjs' } }), /操作身份不符/u);
const executionBytes = readFileSync(path);
for (const args of [['wrong-entry.mjs'], [...stage.args.slice(0, -1), '被替换的入口或eval代码'],
  ['--trace-warnings', ...stage.args.slice(1)]]) {
  writeFileSync(path, JSON.stringify({ ...execution, stages: [{ ...stage, args }] }));
  const reference = ciExecutionReference({ sourceRoot: root, evidencePath: path });
  assert.throws(() => readMigrationOwnerExecution({ ...options, reference }), /实际Node调用|真实process/u);
}
writeFileSync(path, executionBytes);
const rawPath = resolve(path, '..', stage.raw.stdout.path);
const rawBytes = readFileSync(rawPath);
writeFileSync(rawPath, Buffer.concat([rawBytes, Buffer.from('篡改eval或script原件\\n')]));
assert.throws(() => readMigrationOwnerExecution(options), /raw|字节/u);
writeFileSync(rawPath, rawBytes);
const metadata = process.platform === 'win32' ? spawnSync('powershell.exe', ['-NoProfile', '-Command',
  '$p=Get-CimInstance Win32_Process -Filter "ProcessId=' + process.pid + '"; [pscustomobject]@{pid=$p.ProcessId;parentPid=$p.ParentProcessId;creationUtc=$p.CreationDate.ToUniversalTime().ToString("o");name=$p.Name}|ConvertTo-Json -Compress'],
  { encoding: 'utf8', windowsHide: true, shell: false }) : null;
if (metadata) assert.equal(metadata.status, 0, metadata.stderr);
console.log(JSON.stringify({ mode: ${JSON.stringify(mode)}, args: stage.args,
  argv: process.argv, execArgv: process.execArgv, reference: recorded.evidence.reference,
  process: metadata ? JSON.parse(metadata.stdout) : { pid: process.pid, parentPid: process.ppid }, executionComplete: true }));
`;
    const scriptPath = resolve(root, 'command-fixture.mjs');
    writeFileSync(scriptPath, script);
    const npmCli = resolveNodeBundledNpmCli();
    const args = mode.includes('eval') ? ['--input-type=module', mode === 'eval-short' ? '-e' : '--eval', script]
      : mode === 'script' ? [scriptPath, 'diagnostic-argument']
        : mode === 'script-flags' ? ['--no-warnings', scriptPath, 'diagnostic-argument']
        : [npmCli, '--silent', 'run', 'command-fixture'];
    const fixtureEnvironment = { ...process.env };
    delete fixtureEnvironment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
    delete fixtureEnvironment[CANDIDATE_DIRTY_STATE_ENV];
    try {
      const result = spawnSync(process.execPath, args, { cwd: root, env: fixtureEnvironment,
        encoding: 'utf8', windowsHide: true, shell: false, timeout: 30000, maxBuffer: 1024 * 1024 });
      assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
      const value = JSON.parse(result.stdout.trim());
      t.diagnostic(JSON.stringify({ mode, process: value.process }));
      assert.equal(value.executionComplete, true);
      assert.deepEqual(value.args, [...value.execArgv, ...value.argv.slice(1)]);
      assert.ok(Number.isInteger(value.process.pid));
      assert.ok(Number.isInteger(value.process.parentPid));
      if (process.platform === 'win32') {
        assert.equal(value.process.name.toLowerCase(), 'node.exe');
        assert.ok(Number.isFinite(Date.parse(value.process.creationUtc)));
      }
    } finally { rmSync(root, { recursive: true }); }
  });
}

function contractEnvironmentFixture(fn) {
  const diagnosticParent = resolve(sourceRoot, 'temp/p42-env-chain-20261019/command-fix');
  mkdirSync(diagnosticParent, { recursive: true });
  const root = mkdtempSync(resolve(diagnosticParent, 'contract-'));
  const previousCwd = process.cwd();
  const previousEnvironment = process.env;
  process.env = { ...previousEnvironment };
  delete process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  delete process.env[CANDIDATE_DIRTY_STATE_ENV];
  writeFileSync(resolve(root, 'README.md'), '仅迁移环境回归隔离夹具；不是产品验收或冻结候选。\n');
  writeFileSync(resolve(root, '.gitignore'), '/reports/\n/temp/\n');
  writeFileSync(resolve(root, 'package.json'), '{"name":"migration-environment-fixture","private":true}\n');
  writeFileSync(resolve(root, 'openfsn.package.json'), readFileSync(resolve(sourceRoot, 'openfsn.package.json')));
  mkdirSync(resolve(root, 'tests/migration/v2'), { recursive: true });
  writeFileSync(resolve(root, 'tests/migration/v2/candidateMaterializer.mjs'), '// 仅同进程操作身份夹具。\n');
  mkdirSync(resolve(root, 'tests/modules/v2'), { recursive: true });
  writeFileSync(resolve(root, 'tests/modules/v2/run-modules-green.mjs'), '// 仅同进程操作身份夹具。\n');
  const git = (args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false, windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    git(['init', '--quiet']);
    git(['add', '--', '.']);
    git(['-c', 'user.name=OFSL测试', '-c', 'user.email=ofsl-test@example.invalid',
      'commit', '--quiet', '-m', 'test: 创建环境隔离夹具']);
    process.chdir(root);
    const earlyCandidate = { ...candidate, sourceCommit: git(['rev-parse', 'HEAD']) };
    const developmentLayout = resolveRunnerLayout({ sourceRoot: root, args: ['--output-root', root] });
    const environment = { ...process.env };
    delete environment[CANDIDATE_DIRTY_STATE_ENV];
    const recorded = recordMigrationOwnerOperation({ owner: 'contract', candidate: earlyCandidate,
      caseRows: caseIdsForDevelopmentStage('contract').map((caseId) => ({ caseId,
        developmentOwnerStage: 'contract', targetRowIds: [`${caseId}-row`] })),
      sourceRoot: root, outputRoot: root, layout: developmentLayout,
      environment: createOfslOutputLayoutEnvironment(developmentLayout, environment),
      operation: () => ({ result: '真实同进程操作' }) });
    const manifest = { ...earlyCandidate, status: 'cutover-applied', candidateId: 'ofsl-v2-environment-fixture' };
    const releaseLayout = resolveRunnerLayout({ sourceRoot: root, args: ['--output-root', root,
      '--mode', 'release', '--candidate-id', manifest.candidateId] });
    const releaseEnvironment = createOfslOutputLayoutEnvironment(releaseLayout, environment);
    const statePath = initializeCandidateDirtyState({ rootDir: root, candidateId: manifest.candidateId,
      sourceCommit: manifest.sourceCommit, layout: releaseLayout, environment: releaseEnvironment });
    recordCandidateStagePassed({ rootDir: root, stageName: 'ci', layout: releaseLayout, environment: releaseEnvironment });
    const read = (overrides = {}) => readMigrationOwnerExecution({ owner: 'contract', candidate: earlyCandidate,
      reference: recorded.evidence.reference, sourceRoot: root, outputRoot: root,
      operationSource: recorded.evidence.operationSource, operationLayout: recorded.evidence.operationLayout,
      knownInputPaths: ['tests/migration/v2/candidateMaterializer.mjs'],
      readbackManifest: manifest, environment: releaseEnvironment, ...overrides });
    process.env = { ...releaseEnvironment };
    fn({ root, read, manifest, earlyCandidate, developmentLayout, releaseLayout, releaseEnvironment, environment, statePath,
      reference: recorded.evidence.reference });
  } finally { process.env = previousEnvironment; process.chdir(previousCwd); rmSync(root, { recursive: true }); }
}

test('contract早期development原件在release读回时只移除原owner验证过的派生dirty marker', () => {
  contractEnvironmentFixture(({ read, releaseEnvironment }) => {
    const before = { ...releaseEnvironment };
    const coverage = read();
    assert.equal(coverage.executionComplete, true);
    assert.equal(coverage.mode, 'readback');
    assert.deepEqual(coverage.cases, caseIdsForDevelopmentStage('contract'));
    assert.deepEqual(releaseEnvironment, before, '读回不得改写调用者或CI环境');
  });
});

test('contract早期development原件只带新增dirty marker也必须恢复原readback环境', () => {
  contractEnvironmentFixture(({ read, releaseEnvironment }) => {
    delete process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
    const markerOnly = { ...releaseEnvironment };
    delete markerOnly[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
    assert.equal(read({ environment: markerOnly }).executionComplete, true);
  });
});

test('contract读回拒绝未知环境与dirty-state错路径、候选、Source及commit', () => {
  contractEnvironmentFixture(({ read, manifest, releaseEnvironment, statePath }) => {
    assert.throws(() => read({ environment: { ...releaseEnvironment, OFSL_MIGRATION_UNKNOWN: '变更' } }),
      /当前 environment 身份漂移/u);
    assert.throws(() => read({ environment: { ...releaseEnvironment,
      [CANDIDATE_DIRTY_STATE_ENV]: resolve(statePath, '..', 'wrong-state.json') } }), /路径与当前 Output layout/u);
    assert.throws(() => read({ readbackManifest: { ...manifest, candidateId: 'ofsl-v2-other' } }), /candidateId/u);
    assert.throws(() => read({ readbackManifest: { ...manifest, sourceCommit: 'f'.repeat(40) } }), /source commit漂移/u);
    const bytes = readFileSync(statePath);
    const state = JSON.parse(bytes);
    for (const patch of [{ candidateId: 'ofsl-v2-other' }, { sourceRoot: resolve(state.sourceRoot, 'wrong') },
      { outputBaseRoot: resolve(state.outputBaseRoot, 'wrong') }, { sourceCommit: 'f'.repeat(40) }, { passedStages: [] }]) {
      writeFileSync(statePath, `${JSON.stringify({ ...state, ...patch })}\n`);
      try { assert.throws(() => read(), /当前 layout不一致|当前 layout 不一致|HEAD 漂移|尚未通过/u); }
      finally { writeFileSync(statePath, bytes); }
    }
  });
});

test('development普通读回无需dirty marker，release rerun保留原marker严格身份', () => {
  contractEnvironmentFixture(({ root, read, manifest, developmentLayout, releaseLayout, releaseEnvironment, environment }) => {
    assert.equal(read({ readbackManifest: undefined,
      environment: createOfslOutputLayoutEnvironment(developmentLayout, environment) }).executionComplete, true);
    const owner = 'modules-crypto';
    const recorded = recordMigrationOwnerOperation({ owner, candidate: manifest,
      caseRows: caseIdsForDevelopmentStage(owner).map((caseId) => ({ caseId,
        developmentOwnerStage: owner, targetRowIds: [`${caseId}-row`] })),
      sourceRoot: root, outputRoot: root, layout: releaseLayout, environment: releaseEnvironment,
      operation: () => ({ result: '真实release同进程操作' }) });
    const options = { owner, candidate: manifest, reference: recorded.evidence.reference, sourceRoot: root,
      outputRoot: root, knownInputPaths: ['tests/modules/v2/run-modules-green.mjs'],
      operationSource: recorded.evidence.operationSource, operationLayout: recorded.evidence.operationLayout,
      environment: releaseEnvironment };
    assert.equal(readMigrationOwnerExecution(options).executionComplete, true);
    const removed = { ...releaseEnvironment };
    delete removed[CANDIDATE_DIRTY_STATE_ENV];
    assert.throws(() => readMigrationOwnerExecution({ ...options, environment: removed }), /当前 environment 身份漂移/u);
    assert.throws(() => readMigrationOwnerExecution({ ...options, readbackManifest: manifest }), /只有contract/u);
  });
});

test('post-cutover入口沿原两owner，8rerun从allocation派生且不能混入partial或回退receipt', () => {
  const args = ['--post-cutover-cases', '--output-root', parent, '--mode', 'release', '--candidate-id', 'ofsl-v2-fixture'];
  assert.equal(parseOfstdGreenArgs(args).postCutoverCases, true);
  assert.equal(parseModulesGreenArgs(args).postCutoverCases, true);
  assert.throws(() => parseOfstdGreenArgs([...args, '--prepare-precommit-rebuild']), /互斥/u);
  assert.throws(() => parseModulesGreenArgs([...args, '--profiles=crypto']), /互斥/u);
  assert.equal(caseIdsForFinalRerunScope('ofstd').length, 4);
  assert.equal(caseIdsForFinalRerunScope('modules').length, 4);
  assert.equal(caseIdsForFinalRerunScope('contract').length, 0);
  assert.throws(() => assertPostCutoverCaseContext({ candidate: { status: 'ofstd-green' },
    layout: parseOfstdGreenArgs(args).outputLayout, sourceRoot, outputRoot: parent }), /cutover-applied/u);
});

function fixture(fn, { owner = 'ofstd-wave1', skipped = false, partial = false, cases } = {}) {
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(resolve(parent, 'owner-'));
  writeFileSync(resolve(root, 'README.md'), 'migration owner 原件 reader 隔离夹具，结束后清理。\n');
  const stage = { name: owner, command: process.execPath, args: ['--eval', '真实原件reader夹具'], cwd: sourceRoot };
  const identity = { inputs: { complete: !partial, files: {} }, dependencies: { complete: true, units: [] },
    tools: { complete: true, files: { [process.execPath]: sha(readFileSync(process.execPath)) } },
    config: { complete: true, files: {} }, environment: { digest: 'd'.repeat(64) },
    outputs: { complete: true, root, files: {} } };
  const ids = cases ?? caseIdsForDevelopmentStage(owner);
  const recorder = createCiExecutionRecorder({ sourceRoot, profile: owner, requiredStages: [owner],
    evidenceParent: root, executionBinding: migrationCaseBinding({ candidate, sourceRoot, outputRoot: root }),
    captureIdentity: () => identity, captureCases: () => ids.map((id) => ({ id, state: 'passed' })), replayOutput: false });
  recorder.onStageStart(stage);
  // 原 recorder 的真实 raw 文件，不能只测试内存 summary。
  writeFileSync(recorder.stdio[1], skipped ? '# skipped 1\n' : 'migration case 验证成功\n');
  recorder.onStageEnd({ ...stage, status: 0, elapsedMs: 1, timeoutMs: 1000 });
  const completed = recorder.finish({ ok: true, elapsedMs: 1 });
  const reference = ciExecutionReference({ sourceRoot, evidencePath: completed.evidencePath });
  try { fn({ root, reference, current: { ...stage, identity }, path: completed.evidencePath }); }
  finally { rmSync(root, { recursive: true }); }
}

test('migration owner 只接受本owner完整case集合、原raw与当前身份', () => {
  fixture(({ root, reference, current }) => {
    const result = readMigrationOwnerExecution({ owner: 'ofstd-wave1', reference, candidate,
      sourceRoot, outputRoot: root, currentStages: [current] });
    assert.deepEqual(result.cases, caseIdsForDevelopmentStage('ofstd-wave1'));
    assert.equal(result.executionComplete, true);
    assert.equal(result.mode, 'executed');
    assert.throws(() => readMigrationOwnerExecution({ owner: 'ofstd-wave2', reference, candidate,
      sourceRoot, outputRoot: root, currentStages: [current] }), /覆盖|exact-set|owner/u);
    assert.throws(() => readMigrationOwnerExecution({ owner: 'ofstd-wave1', reference,
      candidate: { ...candidate, migrationRunId: 'f'.repeat(64) }, sourceRoot, outputRoot: root,
      currentStages: [current] }), /绑定/u);
  });
});

test('migration owner 缺case、额外case与skip均不能作为完整receipt', () => {
  for (const options of [{ cases: ['v2-ofstd-wave1-semantic'] },
    { cases: [...caseIdsForDevelopmentStage('ofstd-wave1'), 'v2-ofstd-wave2-semantic'] },
    { skipped: true }]) {
    fixture(({ root, reference, current }) => assert.throws(() => readMigrationOwnerExecution({
      owner: 'ofstd-wave1', reference, candidate, sourceRoot, outputRoot: root, currentStages: [current],
    }), /覆盖|exact-set|完整|partial|跳过|通过/u), options);
  }
  assert.equal(Object.keys(CASE_ALLOCATION_GRAPH).length, 15);
});

test('fresh原件闭包未知保留false，并与partial执行分开', () => {
  fixture(({ root, reference, current }) => {
    const result = readMigrationOwnerExecution({ owner: 'ofstd-wave1', reference, candidate,
      sourceRoot, outputRoot: root, currentStages: [current] });
    assert.equal(result.executionComplete, true);
    assert.equal(result.reuseMetadataComplete, false);
    assert.equal(result.partial, true);
  }, { partial: true });
});

test('migration owner raw篡改、原件丢失和工具身份漂移即拒绝', () => {
  fixture(({ root, reference, current, path }) => {
    const execution = JSON.parse(readFileSync(path, 'utf8'));
    const rawPath = resolve(path, '..', execution.stages[0].raw.stdout.path);
    const raw = readFileSync(rawPath);
    writeFileSync(rawPath, Buffer.concat([raw, Buffer.from('伪造\n')]));
    assert.throws(() => readMigrationOwnerExecution({ owner: 'ofstd-wave1', reference, candidate,
      sourceRoot, outputRoot: root, currentStages: [current] }), /raw|字节/u);
    writeFileSync(rawPath, raw);
    const wrong = structuredClone(current);
    wrong.identity.tools.files[process.execPath] = 'f'.repeat(64);
    assert.throws(() => readMigrationOwnerExecution({ owner: 'ofstd-wave1', reference, candidate,
      sourceRoot, outputRoot: root, currentStages: [wrong] }), /tools|身份/u);
    rmSync(path);
    assert.throws(() => readMigrationOwnerExecution({ owner: 'ofstd-wave1', reference, candidate,
      sourceRoot, outputRoot: root, currentStages: [current] }));
  });
});

test('aggregate reader 绑定三组完整原件及实际计数，拒绝旧摘要、漏组、重复、过滤与换Source', () => {
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(resolve(parent, 'aggregate-reader-'));
  writeFileSync(resolve(root, 'README.md'), '仅aggregate reader合成模型原件，非产品suite执行证明。\n');
  const layout = resolveRunnerLayout({ sourceRoot, args: ['--output-root', root] });
  const environment = migrationBehaviorContext({ sourceRoot,
    environment: createOfslOutputLayoutEnvironment(layout) }).environment;
  const summaries = {};
  const record = (group, args = [...group.args]) => {
    const stage = { name: `modules-${group.label}`, command: process.execPath, args, cwd: sourceRoot };
    const capture = createCiIdentityCapture({ sourceRoot, profile: 'modules-green', stages: [stage], environment, layout });
    const recorder = createCiExecutionRecorder({ sourceRoot, profile: 'modules-green', requiredStages: [stage.name],
      evidenceParent: root, ...capture, replayOutput: false,
      executionBinding: migrationCaseBinding({ candidate, sourceRoot, outputRoot: root }) });
    const names = Array.from({ length: group.label === 'owner-adapter' ? 19 : 2 }, (_, index) => `合成case${index}`);
    const tap = `TAP version 13\n${names.map((name, index) => `ok ${index + 1} - ${name}`).join('\n')}\n1..${names.length}\n`
      + `# tests ${names.length}\n# suites 0\n# pass ${names.length}\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n`;
    summaries[group.label] = parseModulesAggregateTap(tap);
    recorder.onStageStart(stage);
    writeFileSync(recorder.stdio[1], tap);
    recorder.onStageEnd({ ...stage, status: 0, elapsedMs: 0 });
    const completed = recorder.finish({ ok: true, elapsedMs: 0 });
    return ciExecutionReference({ sourceRoot, evidencePath: completed.evidencePath });
  };
  try {
    const references = MODULES_AGGREGATE_GROUPS.map((group) => record(group));
    const result = createModulesAggregateResult(summaries);
    const inputs = { references, result, candidate, sourceRoot, outputRoot: root };
    assert.deepEqual(readModulesAggregateExecutions(inputs), result);
    assert.throws(() => readModulesAggregateExecutions({ ...inputs, references: references.slice(1) }), /exact-set/u);
    assert.throws(() => readModulesAggregateExecutions({ ...inputs,
      references: [references[0], references[0], references[2]] }), /重复/u);
    const staleSummaries = structuredClone(summaries);
    staleSummaries['owner-adapter'] = { ...staleSummaries['owner-adapter'], tests: 17, pass: 17, topLevelTests: 17 };
    assert.throws(() => readModulesAggregateExecutions({ ...inputs,
      result: createModulesAggregateResult(staleSummaries) }), /完整原 TAP/u);
    assert.throws(() => readModulesAggregateExecutions({ ...inputs,
      candidate: { ...candidate, migrationRunId: 'e'.repeat(64) } }), /绑定/u);
    for (const args of [MODULES_AGGREGATE_GROUPS[0].args.slice(0, -1),
      [...MODULES_AGGREGATE_GROUPS[0].args, '--test-name-pattern=模型']]) {
      const altered = record(MODULES_AGGREGATE_GROUPS[0], args);
      assert.throws(() => readModulesAggregateExecutions({ ...inputs,
        references: [altered, ...references.slice(1)] }), /完整文件参数/u);
    }
  } finally { rmSync(root, { recursive: true }); }
});
