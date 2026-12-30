import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { createFormalGateReceipt, validateFormalGateReceipt } from '../../scripts/release/lib/formal-gate-receipt.mjs';
import { loadSchema, sha256OfCanonicalJson, validateAgainstSchema } from '../../scripts/release/lib/release-utils.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { buildOfstdFormalProfile, validateOfstdFormalGateResults } from '../../scripts/release/lib/ofstd-formal-profile.mjs';
import { readCiExecutionCoverage } from '../../scripts/ci/ofsl-ci-evidence.mjs';

const rootDir = resolve(import.meta.dirname, '../..');
const commit = '1'.repeat(40);
const candidateId = 'formal-reader-negative-fixture';
const canonicalArgv = ['candidate-stage-readback', 'ci', '--source-root', rootDir,
  '--output-root', resolve(rootDir, 'temp/p42-resume-formal-fix-20261017/output'),
  '--candidate-id', candidateId, '--ci-evidence-boundary-root', rootDir];
const options = { gateName: 'crosslang', expectedCommit: commit, rootDir, environment: {} };

function receipt({ argv = canonicalArgv, ciExecution } = {}) {
  return createFormalGateReceipt({ gateName: 'crosslang', commit, command: { argv }, exitCode: 0,
    ...(ciExecution === undefined ? {} : { ciExecution }) });
}

function changed(original, change) {
  const result = structuredClone(original);
  change(result);
  delete result.evidenceDigest;
  result.evidenceDigest = sha256OfCanonicalJson(result);
  return result;
}

test('CI 覆盖字段存在时，重算正常 digest 也不能以改命令标签绕开原件校验', () => {
  const original = receipt({ ciExecution: { reference: { path: 'missing.json' } } });
  for (const mutation of [
    (value) => { value.command.argv[0] = 'changed-entry'; },
    (value) => { value.command.argv[1] = 'changed-stage'; },
    (value) => { delete value.command; },
  ]) {
    const reasons = validateFormalGateReceipt(changed(original, mutation), options);
    assert.ok(reasons.some((reason) => reason.includes('formal CI')), JSON.stringify(reasons));
  }
});

test('权威 candidate CI 合同拒绝同时删除 ciExecution 和改标签', () => {
  const original = receipt({ ciExecution: { reference: { path: 'missing.json' } } });
  for (const mutation of [
    (value) => { delete value.ciExecution; },
    (value) => { delete value.ciExecution; value.command.argv[0] = 'changed-entry'; },
    (value) => { delete value.ciExecution; delete value.command; },
  ]) {
    const reasons = validateFormalGateReceipt(changed(original, mutation), { ...options, expectedCandidateStage: 'ci' });
    assert.ok(reasons.some((reason) => reason.includes('formal CI')), JSON.stringify(reasons));
  }
});

test('canonical CI 命令在缺少原始引用或 ciExecution 为 null 时拒绝', () => {
  for (const ciExecution of [undefined, null, {}, { reference: { path: 'missing.json' } }]) {
    const value = receipt({ ciExecution });
    if (ciExecution === null) value.ciExecution = null;
    const reasons = validateFormalGateReceipt(value, options);
    assert.ok(reasons.some((reason) => reason.includes('formal CI')), JSON.stringify(reasons));
  }
});

test('不含 CI 声明且没有 candidate 合同的合法 generic receipt 继续兼容', () => {
  assert.deepEqual(validateFormalGateReceipt(receipt({ argv: ['actual-generic-command'] }), options), []);
});

test('普通 V2 formal receipt 由原 writer 绑定 layout 与 baseline 原字节并拒绝篡改', async () => {
  const { writeFormalGateReceipt } = await import('../../scripts/release/lib/formal-gate-receipt.mjs');
  const root = resolve(import.meta.dirname, '../../temp/current-v2-baseline-1103', `formal-${randomUUID().slice(0, 8)}`);
  const outputRoot = resolve(root, 'temp/output');
  const inputPath = 'reports/release/9.9.9/baseline/ofstd/baseline-record.json';
  mkdirSync(resolve(outputRoot, 'reports/release/9.9.9/baseline/ofstd'), { recursive: true });
  writeFileSync(resolve(outputRoot, inputPath), '{"fixture":true}\n', 'utf8');
  const layout = { paths: { sourceRoot: root, outputBaseRoot: outputRoot, mode: 'release', candidateId: 'receipt-fixture' } };
  const commit = 'a'.repeat(40);
  const receiptPath = resolve(outputRoot, 'reports/release/9.9.9/formal-gates/baseline/receipt.json');
  const result = writeFormalGateReceipt({ receiptPath, gateName: 'baseline', commit,
    command: { argv: ['fixture-baseline'] }, exitCode: 0,
    ordinaryLayout: layout, underlyingReceiptPaths: [inputPath],
  }, { rootDir: root, exclusive: true });
  const originalBytes = readFileSync(resolve(outputRoot, inputPath));
  assert.deepEqual(result.receipt.underlyingReceiptReferences, [{
    path: inputPath, sha256: createHash('sha256').update(originalBytes).digest('hex'), sizeBytes: originalBytes.length,
  }]);
  assert.deepEqual(result.receipt.sourceLayout, { mode: 'release', candidateId: 'receipt-fixture', sourceOutputRoot: 'temp/output' });
  const options = { gateName: 'baseline', expectedCommit: commit, rootDir: root, expectedOrdinaryLayout: layout, expectedUnderlyingPaths: [inputPath] };
  assert.deepEqual(validateFormalGateReceipt(result.receipt, options), []);
  const schema = loadSchema('ofsl/schema/audit-report.v1.schema.json');
  const report = { version: '2.8.2', status: 'passed', blockingItems: [],
    gates: [{ name: 'baseline', status: 'passed', receipt: { ...result.receipt, version: '2.8.2', worktreeStatus: '',
      artifactManifestDigest: 'a'.repeat(64), configurationDigest: 'b'.repeat(64) } }],
    baselines: { againstVersion: 'none', idl: 'fixture', abi: 'fixture' }, artifacts: { manifest: 'artifact_manifest.json' } };
  assert.deepEqual(validateAgainstSchema(report, schema), []);
  for (const mutation of [
    (value) => { delete value.sourceLayout; },
    (value) => { delete value.underlyingReceiptReferences; },
    (value) => { value.sourceLayout.sourceOutputRoot = '../outside'; },
    (value) => { value.underlyingReceiptReferences[0].path = '../outside'; },
    (value) => { value.underlyingReceiptReferences[0].sizeBytes = -1; },
  ]) {
    const invalid = structuredClone(report);
    mutation(invalid.gates[0].receipt);
    assert.notDeepEqual(validateAgainstSchema(invalid, schema), []);
  }
  for (const mutation of [
    (value) => { value.sourceLayout.candidateId = 'other'; },
    (value) => { value.sourceLayout.sourceOutputRoot = '../outside'; },
    (value) => { value.underlyingReceiptReferences[0].path = 'other.json'; },
    (value) => { value.underlyingReceiptReferences[0].sha256 = '0'.repeat(64); },
    (value) => { delete value.underlyingReceiptReferences; },
  ]) {
    assert.notDeepEqual(validateFormalGateReceipt(changed(result.receipt, mutation), options), []);
  }
  assert.notDeepEqual(validateFormalGateReceipt(result.receipt, { ...options, expectedUnderlyingPaths: [] }), []);
  assert.notDeepEqual(validateFormalGateReceipt(result.receipt, { gateName: 'baseline', expectedCommit: commit, rootDir: root }), []);
  const receiptBytes = readFileSync(receiptPath);
  for (const paths of [['../outside.json'], [resolve(root, 'outside.json')], [inputPath, inputPath]]) {
    assert.throws(() => writeFormalGateReceipt({ receiptPath, gateName: 'baseline', commit,
      command: { argv: ['fixture-baseline'] }, exitCode: 0, ordinaryLayout: layout, underlyingReceiptPaths: paths,
    }, { rootDir: root }));
  }
  assert.throws(() => writeFormalGateReceipt({ receiptPath, gateName: 'baseline', commit,
    command: { argv: ['fixture-baseline'] }, exitCode: 0,
    ordinaryLayout: { paths: { ...layout.paths, outputBaseRoot: resolve(root, '..') } }, underlyingReceiptPaths: [],
  }, { rootDir: root }));
  assert.deepEqual(readFileSync(receiptPath), receiptBytes);
  writeFileSync(resolve(outputRoot, inputPath), '{"fixture":null}\n', 'utf8');
  assert.match(validateFormalGateReceipt(result.receipt, options).join('\n'), /原件|hash|size/u);
  const removed = changed(result.receipt, (value) => { delete value.underlyingReceiptReferences; });
  assert.match(validateFormalGateReceipt(removed, options).join('\n'), /reference|引用/u);
  const sameRootLayout = { paths: { ...layout.paths, outputBaseRoot: root } };
  const empty = writeFormalGateReceipt({ receiptPath: resolve(root, 'reports/release/9.9.9/empty.json'), gateName: 'schema', commit,
    command: { argv: ['fixture'] }, exitCode: 0, ordinaryLayout: sameRootLayout, underlyingReceiptPaths: [],
  }, { rootDir: root, exclusive: true }).receipt;
  assert.equal(empty.sourceLayout.sourceOutputRoot, '.');
  assert.deepEqual(empty.underlyingReceiptReferences, []);
  assert.deepEqual(validateFormalGateReceipt(empty, { gateName: 'schema', expectedCommit: commit, rootDir: root,
    expectedOrdinaryLayout: sameRootLayout, expectedUnderlyingPaths: [] }), []);
});

test('普通 formal receipt 拒绝经 Junction 或符号链接读取原件', async (t) => {
  const { writeFormalGateReceipt } = await import('../../scripts/release/lib/formal-gate-receipt.mjs');
  const root = resolve(rootDir, 'temp/current-v2-baseline-1103', `formal-link-${randomUUID().slice(0, 8)}`);
  const outputRoot = resolve(root, 'temp/output');
  mkdirSync(resolve(outputRoot, 'reports'), { recursive: true });
  writeFileSync(resolve(outputRoot, 'reports/original.json'), '{}\n');
  try {
    symlinkSync(resolve(outputRoot, 'reports'), resolve(outputRoot, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
    t.skip('当前宿主禁止创建测试链接');
    return;
  }
  const layout = { paths: { sourceRoot: root, outputBaseRoot: outputRoot, mode: 'release', candidateId: 'link-fixture' } };
  assert.throws(() => writeFormalGateReceipt({ receiptPath: resolve(outputRoot, 'reports/receipt.json'), gateName: 'baseline',
    commit, command: { argv: ['fixture'] }, exitCode: 0, ordinaryLayout: layout, underlyingReceiptPaths: ['linked/original.json'],
  }, { rootDir: root }), /symlink|junction/iu);
});

test('正式 gate 聚合层依据外部 candidate manifest/layout 拒绝删除 CI 声明和改标签', () => {
  const results = buildOfstdFormalProfile('2.0.0').map((gate) => ({ name: gate.name, status: 'passed',
    receiptReadback: true, receiptCommit: commit, formalReceipt: createFormalGateReceipt({ gateName: gate.name,
      commit, command: { argv: ['actual-generic-command'] }, exitCode: 0 }) }));
  assert.equal(validateOfstdFormalGateResults(results, { expectedCommit: commit }).status, 'GO',
    '原非 candidate aggregate 合同必须兼容');
  const layout = resolveOfslOutputLayout({ sourceRoot: rootDir,
    outputBaseRoot: resolve(rootDir, 'temp/p42-resume-formal-fix-20261017/output'), mode: 'release', candidateId });
  const candidateManifest = { candidateId, sourceCommit: commit };
  for (const argv of [['changed-entry', 'ci'], ['candidate-stage-readback', 'changed-stage'], []]) {
    const changedResults = structuredClone(results);
    const gate = changedResults.find((value) => value.name === 'crosslang');
    gate.formalReceipt = changed(gate.formalReceipt, (value) => { value.command.argv = argv; });
    const result = validateOfstdFormalGateResults(changedResults, {
      expectedCommit: commit, rootDir, candidateManifest, layout, environment: {},
    });
    assert.equal(result.status, 'NO-GO');
    for (const name of ['schema', 'compiler', 'generator', 'registry', 'native', 'crosslang', 'coverage']) {
      assert.ok(result.reasons.some((reason) => reason.includes(`gate ${name} `) && reason.includes('formal CI')),
        JSON.stringify(result.reasons));
    }
  }
});

test('权威 layout 拒绝改 Output 或 candidate 的 canonical CI 命令', () => {
  const layout = resolveOfslOutputLayout({ sourceRoot: rootDir,
    outputBaseRoot: resolve(rootDir, 'temp/p42-resume-formal-fix-20261017/output'), mode: 'release', candidateId });
  for (const name of ['--output-root', '--candidate-id']) {
    const value = changed(receipt(), (current) => {
      current.command.argv[current.command.argv.indexOf(name) + 1] = name === '--candidate-id'
        ? 'other-candidate' : resolve(rootDir, 'temp/p42-resume-formal-fix-20261017/other-output');
    });
    assert.ok(validateFormalGateReceipt(value, { ...options, expectedCandidateStage: 'ci',
      expectedCandidateLayout: layout }).some((reason) => reason.includes('权威 layout')));
  }
});

test('历史 CI 在独立 F 保留 CRLF raw 与原 partial 分类，并拒绝 raw、S 输入或当前模式替代', () => {
  const root = resolve(rootDir, `temp/p42-formal-20261020/archive-fix/ci-crlf-${process.pid}`);
  mkdirSync(root, { recursive: true });
  const git = (args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
  try {
    git(['init', '-q']); git(['config', 'user.name', 'Codex Test']); git(['config', 'user.email', 'codex@example.invalid']);
    git(['config', 'core.autocrlf', 'false']);
    writeFileSync(resolve(root, '.gitattributes'), '*.cmd text eol=crlf\n', 'utf8');
    writeFileSync(resolve(root, 'fixture.cmd'), '@echo fixture\n', 'utf8');
    git(['add', '.']); git(['commit', '-qm', 'source']);
    const sourceCommit = git(['rev-parse', 'HEAD']);
    unlinkSync(resolve(root, 'fixture.cmd'));
    git(['checkout-index', '--force', '--', 'fixture.cmd']);
    const checkoutBytes = readFileSync(resolve(root, 'fixture.cmd'));
    assert.equal(checkoutBytes.toString('utf8'), '@echo fixture\r\n');
    assert.equal(git(['show', `${sourceCommit}:fixture.cmd`]), '@echo fixture');
    const historicalRoot = resolve(root, 'unavailable-original');
    const identity = { inputs: { complete: true, files: { 'fixture.cmd': sha(checkoutBytes) } },
      config: { complete: true, files: {} }, dependencies: { complete: true }, tools: { complete: true, files: { node: 'a'.repeat(64) } },
      environment: { digest: 'b'.repeat(64) }, outputs: { complete: false, files: {} } };
    const stable = sha256OfCanonicalJson(Object.fromEntries(['inputs', 'dependencies', 'tools', 'config', 'environment'].map((key) => [key, identity[key]])));
    mkdirSync(resolve(root, 'evidence'), { recursive: true });
    writeFileSync(resolve(root, 'evidence/stdout.raw'), '原执行成功\n', 'utf8');
    writeFileSync(resolve(root, 'evidence/stderr.raw'), '', 'utf8');
    const raw = (name) => { const bytes = readFileSync(resolve(root, `evidence/${name}.raw`)); return { path: `${name}.raw`, bytes: bytes.length, sha256: sha(bytes) }; };
    const expectedBinding = { sourceRoot: historicalRoot, outputRoot: resolve(historicalRoot, 'temp/b'), candidateId: 'fixture', mode: 'release' };
    const execution = { sourceRoot: historicalRoot, cwd: historicalRoot, executionBinding: expectedBinding, ok: true, notExecuted: [], requiredStages: ['one'],
      executedStages: ['one'], verifiedReusedStages: [], executionMetadataComplete: true,
      stages: [{ name: 'one', command: 'fixture', args: [], cwd: historicalRoot, state: 'passed', kind: 'executed', exitCode: 0, skipped: false, cases: [], identity,
        identityStability: { complete: true, before: stable, after: stable }, raw: { stdout: raw('stdout'), stderr: raw('stderr') } }] };
    writeFileSync(resolve(root, 'evidence/execution.json'), `${JSON.stringify(execution)}\n`, 'utf8');
    const options = { sourceRoot: historicalRoot, reference: { path: 'evidence/execution.json', sha256: sha(readFileSync(resolve(root, 'evidence/execution.json'))) },
      requiredStages: ['one'], requiredCases: [], expectedBinding, currentStages: [{ name: 'one', command: 'fixture', args: [], cwd: historicalRoot }],
      archiveRelocation: { rootDir: root, sourceCommit } };
    const result = readCiExecutionCoverage(options);
    assert.equal(result.executionComplete, true);
    assert.deepEqual(result.partialOutputStages, ['one']);
    assert.equal(result.partial, true);
    assert.throws(() => readCiExecutionCoverage({ ...options, archiveRelocation: null }), /ENOENT/);
    writeFileSync(resolve(root, 'evidence/stdout.raw'), '篡改\n', 'utf8');
    assert.throws(() => readCiExecutionCoverage(options), /raw 字节被更改/);
    writeFileSync(resolve(root, 'evidence/stdout.raw'), '原执行成功\n', 'utf8');
    writeFileSync(resolve(root, 'fixture.cmd'), '@echo changed\r\n', 'utf8');
    assert.throws(() => readCiExecutionCoverage(options), /与 source S 原字节不一致/);
    writeFileSync(resolve(root, 'fixture.cmd'), checkoutBytes);
    git(['rm', '--cached', 'fixture.cmd']);
    assert.throws(() => readCiExecutionCoverage(options), /未保持 source S Git blob/);
  } finally {
    assert.ok(root.startsWith(resolve(rootDir, 'temp/p42-formal-20261020/archive-fix')));
    rmSync(root, { recursive: true, force: true });
  }
});
