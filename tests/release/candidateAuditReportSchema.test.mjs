import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import * as audit from '../../scripts/release/build-audit-report.mjs';
import { captureCurrentOfslCiExecution, recordValidatedCiBuildProfiles, verifyOfslCiExecution } from '../../scripts/ci/ofsl-ci.mjs';
import { ciExecutionReference, createCiExecutionRecorder } from '../../scripts/ci/ofsl-ci-evidence.mjs';
import { bindFormalGateReceipt, createFormalGateReceipt } from '../../scripts/release/lib/formal-gate-receipt.mjs';
import { captureCandidateCiEnvironmentArgs, parseCandidateCiEnvironmentArgs } from '../../scripts/release/lib/candidate-release-gates.mjs';
import { buildOfstdFormalProfile } from '../../scripts/release/lib/ofstd-formal-profile.mjs';
import { loadSchema, sha256OfCanonicalJson, validateAgainstSchema } from '../../scripts/release/lib/release-utils.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { caseIdsForFinalRerunScope } from '../migration/v2/caseAllocationModel.mjs';

const rootDir = resolve(import.meta.dirname, '../..');
const owner = resolve(rootDir, 'temp/p42-audit-receipt-schema-fix-20261019');
const schema = loadSchema('ofsl/schema/audit-report.v1.schema.json');
const commit = '1'.repeat(40);
const candidateId = 'audit-report-reader-model';
const binding = { version: '2.0.0', commit, worktreeStatus: '', artifactManifestDigest: 'a'.repeat(64), configurationDigest: 'b'.repeat(64) };
const profile = buildOfstdFormalProfile('2.0.0');

function report(receipt) {
  return { version: '2.0.0', status: 'passed', blockingItems: [],
    gates: [{ name: receipt.gateName, status: 'passed', receipt }],
    baselines: { againstVersion: 'none', idl: 'first-release', abi: 'first-release' }, artifacts: { manifest: 'artifact_manifest.json' } };
}

const coverage = { reference: { path: 'temp/model/execution.json', sha256: 'c'.repeat(64) },
  requiredStages: ['typecheck'], executedStages: ['typecheck'], verifiedReusedStages: [], cases: [], notExecuted: [],
  optionalSkippedStages: [], executionBinding: { sourceRoot: rootDir, outputRoot: owner, candidateId, mode: 'release' },
  executionMetadataComplete: true, executionComplete: true, executionIncompleteReasons: [], reuseMetadataComplete: true,
  reuseIncompleteStages: [], partial: false, partialOutputStages: [] };
const modelReceipt = bindFormalGateReceipt(createFormalGateReceipt({ gateName: 'schema', commit,
  command: { argv: ['candidate-stage-readback', 'ci'] }, exitCode: 0, ciExecution: coverage }), binding);

test('报告 Schema 接受生产 formal receipt 及 CI coverage 的完整形状', () => {
  assert.deepEqual(validateAgainstSchema(report(modelReceipt), schema), []);
});

test('报告 Schema 严格拒绝未知属性、错误类型和残缺 CI 引用', () => {
  for (const change of [
    (value) => { value.unknown = true; },
    (value) => { value.reference.unknown = true; },
    (value) => { delete value.reference.sha256; },
    (value) => { value.reference.sha256 = 'bad'; },
    (value) => { value.executionComplete = 'true'; },
    (value) => { delete value.requiredStages; },
    (value) => { value.executedStages = [1]; },
    (value) => { value.executionBinding.mode = 'unknown'; },
  ]) {
    const receipt = structuredClone(modelReceipt);
    change(receipt.ciExecution);
    assert.notDeepEqual(validateAgainstSchema(report(receipt), schema), []);
  }
});

test('报告汇总、嵌入 receipt 与磁盘读回保留原 CI 环境及 raw 严格核验', () => {
  mkdirSync(owner, { recursive: true });
  writeFileSync(resolve(owner, 'README.md'), '本目录归 audit report 合同回归所有；仅 reader 模型原件，不是 full CI 或正式候选运行证据。\n');
  const rootDir = mkdtempSync(resolve(owner, 'model-'));
  const outputRoot = resolve(rootDir, 'temp/output');
  try {
    writeFileSync(resolve(rootDir, 'package.json'), JSON.stringify({ type: 'module', scripts: { typecheck: 'node smoke.mjs' } }));
    writeFileSync(resolve(rootDir, 'smoke.mjs'), 'console.log("只供 reader 模型身份采集");\n');
    writeFileSync(resolve(rootDir, 'openfsn.package.json'), readFileSync(resolve(owner, '../../openfsn.package.json')));
    const layout = resolveOfslOutputLayout({ sourceRoot: rootDir, outputBaseRoot: outputRoot, mode: 'release', candidateId });
    const environment = { ...process.env, AUDIT_REPORT_ENVIRONMENT_MODEL: 'original' };
    delete environment.OPENFSN_VALIDATED_BUILD_PROFILES;
    const ciEnvironment = parseCandidateCiEnvironmentArgs(captureCandidateCiEnvironmentArgs(environment));
    const current = captureCurrentOfslCiExecution({ sourceRoot: rootDir, environment, layout });
    // 原生产 factory 与 recorder 构造 reader 模型；没有执行或宣称 full CI。
    const recorder = createCiExecutionRecorder({ sourceRoot: rootDir, profile: 'full', evidenceParent: outputRoot,
      requiredStages: current.requiredStages, replayOutput: false, executionBinding: coverage.executionBinding && {
        ...coverage.executionBinding, sourceRoot: rootDir, outputRoot },
      captureIdentity: (stage) => stage.identity,
      captureCases: (stage) => stage.name.startsWith('test:migration-')
        ? caseIdsForFinalRerunScope(stage.name.includes('-ofstd-') ? 'ofstd' : 'modules').map((id) => ({ id, state: 'passed' })) : [] });
    for (const stage of current.currentStages) {
      recorder.onStageStart(stage);
      writeFileSync(recorder.stdio[1], 'CI reader 模型原件\n');
      recorder.onStageEnd({ ...stage, status: 0, elapsedMs: 0 });
    }
    const execution = recorder.finish({ ok: true, elapsedMs: 0 });
    const reference = ciExecutionReference({ sourceRoot: rootDir, evidencePath: execution.evidencePath });
    const ciExecution = verifyOfslCiExecution({ sourceRoot: rootDir, environment, layout, reference });
    assert.equal(ciExecution.executionComplete, true);
    const argv = ['candidate-stage-readback', 'ci', '--source-root', rootDir, '--output-root', outputRoot,
      '--candidate-id', candidateId, '--ci-evidence-boundary-root', rootDir];
    const results = profile.map((gate) => {
      const isCi = gate.name === 'schema';
      return { name: gate.name, status: 'passed', receiptReadback: true, receiptCommit: commit,
        formalReceipt: createFormalGateReceipt({ gateName: gate.name, commit, exitCode: 0,
          command: { argv: isCi ? argv : ['actual-generic-command'] }, ...(isCi ? { ciExecution } : {}) }) };
    });
    recordValidatedCiBuildProfiles(ciExecution, environment);
    const options = { rootDir, expectedCommit: commit, environment, ciEnvironment };
    const validation = audit.validateOfstdAuditGateResults(results, options);
    assert.equal(validation.status, 'GO', JSON.stringify(validation.reasons));
    const document = report(bindFormalGateReceipt(results[0].formalReceipt, binding));
    document.gates = results.map((result) => ({ name: result.name, status: result.status,
      receipt: bindFormalGateReceipt(result.formalReceipt, binding) }));
    const path = resolve(outputRoot, 'audit_report.json');
    writeFileSync(path, `${JSON.stringify(document)}\n`);
    const readback = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual(validateAgainstSchema(readback, schema), []);
    const embedded = readback.gates.map((gate) => ({ name: gate.name, status: gate.status, receiptReadback: true,
      receiptCommit: gate.receipt.commit, formalReceipt: gate.receipt }));
    assert.equal(audit.validateOfstdAuditGateResults(embedded, options).status, 'GO');
    for (const changed of [
      { ...options, ciEnvironment: null },
      { ...options, ciEnvironment: { buildProfileEntries: [['OPENFSN_VALIDATED_BUILD_PROFILES', 'wrong']] } },
      { ...options, environment: { ...environment, AUDIT_REPORT_ENVIRONMENT_MODEL: 'drifted' } },
    ]) assert.match(audit.validateOfstdAuditGateResults(embedded, changed).reasons.join('\n'), /environment.*身份漂移/u);
    const forged = structuredClone(embedded[0].formalReceipt);
    forged.ciExecution.cases.push('forged-case');
    delete forged.evidenceDigest;
    forged.evidenceDigest = sha256OfCanonicalJson(forged);
    const forgedEmbedded = structuredClone(embedded);
    forgedEmbedded[0].formalReceipt = forged;
    assert.match(audit.validateOfstdAuditGateResults(forgedEmbedded, options).reasons.join('\n'), /覆盖摘要与原执行文件不一致/u);
    const original = JSON.parse(readFileSync(execution.evidencePath, 'utf8'));
    writeFileSync(resolve(execution.evidencePath, '..', original.stages[0].raw.stdout.path), '篡改 raw\n');
    assert.match(audit.validateOfstdAuditGateResults(embedded, options).reasons.join('\n'), /raw 字节被更改/u);
  } finally { rmSync(rootDir, { recursive: true }); }
});
