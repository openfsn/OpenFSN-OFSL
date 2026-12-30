// 回执只消费受管 acceptance record；自由文本不能成为第二份测试真源。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { OFSL_FAST_STAGE_NAMES } from '../../../scripts/ci/ofsl-ci-stages.mjs';
import { compareCodeUnits, repoRoot } from './inventoryModel.mjs';
import { recordMigrationOwnerOperation } from './migrationCaseEvidence.mjs';
import { caseIdsForDevelopmentStage, validateCaseAllocationEvidence } from './caseAllocationModel.mjs';
import { indexSourceObservations, sourceObservationForTarget, validateTargetReadback } from './targetReadbackModel.mjs';
import { validateSourceTargetRows, validateSourceTargetResourceRelations } from './sourceTargetExpectation.mjs';
import { validateGeneratedOldSurfaceNegative } from './oldSurfaceNegativeModel.mjs';
import { createOfslOutputLayoutEnvironment } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';
import { historicalContractAuthorityAtRoot } from './historicalContractAuthority.mjs';

export function recordContractCaseReadback({ candidate, root, sourceRoot, target, current, readback,
  readbackRows, cases, caseRows, observations, sourceExpectation }) {
  const layout = resolveRunnerLayout({ sourceRoot, args: ['--output-root', root] });
  const corpusPaths = ['reports/migrations/v2/target-readback.json', 'reports/migrations/v2/case-allocation.json',
    'reports/migrations/v2/generator-observation.json', 'reports/migrations/v2/generator-artifacts.json',
    'tests/migration/v2/target-decisions.json', 'tests/migration/v2/current-inventory.json',
    ...[readback, cases, current].flatMap((index) => (index.parts ?? []).map((part) => part.path)),
    ...(target.index.parts ?? []).map((part) => `tests/migration/v2/${part.path}`),
    ...(observations.index.modules ?? []).flatMap((module) => module.parts.map((part) => part.path))];
  const knownInputPaths = [...new Set(corpusPaths)].map((path) => relative(sourceRoot, resolve(root, path)).replaceAll('\\', '/'));
  return recordMigrationOwnerOperation({ owner: 'contract', candidate, caseRows, sourceRoot, outputRoot: root,
    layout, environment: createOfslOutputLayoutEnvironment(layout), knownInputPaths,
    stage: { name: 'contract', command: process.execPath,
      args: [resolve(sourceRoot, 'tests/migration/v2/candidateMaterializer.mjs'), '--contract-receipt'], cwd: sourceRoot },
    operation: () => {
      validateTargetReadback(readback, target.rows, { root, observationRows: observations.rows, sourceExpectation });
      validateCaseAllocationEvidence({ index: cases, rows: caseRows });
      validateSourceTargetRows(readbackRows, sourceExpectation);
      validateSourceTargetResourceRelations(target.rows);
      const oldSurface = validateGeneratedOldSurfaceNegative({ root, sourceRoot, layout });
      const byId = new Map(target.rows.map((row) => [row.rowId, row]));
      const readbackById = new Map(readbackRows.map((row) => [row.rowId, row]));
      const indexedObservations = indexSourceObservations(observations.rows);
      const caseResults = caseIdsForDevelopmentStage('contract').map((caseId) => {
        const allocation = caseRows.find((row) => row.caseId === caseId);
        const expectedIds = target.rows.filter((row) => row.caseIds.includes(caseId)).map((row) => row.rowId).sort(compareCodeUnits);
        assert.deepEqual(allocation.targetRowIds, expectedIds, `${caseId} 当前target覆盖漂移`);
        const actual = allocation.targetRowIds.map((id) => {
          const targetRow = byId.get(id);
          const actualRow = readbackById.get(id);
          assert.ok(targetRow && actualRow, `${caseId} 缺少当前target/readback：${id}`);
          const observed = sourceObservationForTarget(targetRow, indexedObservations);
          if (caseId === 'v2-add-target-coverage') assert.equal(targetRow.action, 'add', `${id} 非新增行`);
          if (caseId === 'v2-dsl-metadata-presence') {
            for (const key of ['publicOwner', 'publicSubject', 'publicVerb', 'exposure'])
              assert.deepEqual(actualRow[key], targetRow[key], `${caseId} metadata漂移：${id}.${key}`);
          }
          if (caseId === 'v2-permission-variant') assert.deepEqual(actualRow.requires, targetRow.requires,
            `${caseId} requires漂移：${id}`);
          if (caseId === 'v2-resource-dependency') {
            for (const key of ['ownerUnit', 'ownerInstance', 'resourceResult', 'destroySemantics', 'lifecycle'])
              assert.deepEqual(actualRow[key], targetRow[key], `${caseId} resource漂移：${id}.${key}`);
          }
          if (caseId === 'v2-signature-determinism') {
            for (const key of ['inputs', 'output', 'carrier', 'cSignature'])
              assert.deepEqual(actualRow[key], targetRow[key], `${caseId} signature漂移：${id}.${key}`);
          }
          return { rowId: id, readbackDigest: sha256OfCanonicalJson(actualRow),
            sourceObservationDigest: sha256OfCanonicalJson(observed) };
        });
        return { caseId, finalPolicy: 'readback', state: 'passed', targetRowCount: actual.length,
          actualRowsDigest: sha256OfCanonicalJson(actual),
          ...(caseId === 'v2-old-surface-absence' ? { oldSurface } : {}) };
      });
      return { readbackDigest: readback.readbackDigest, caseAllocationDigest: cases.caseAllocationDigest,
        sourceExpectationDigest: sourceExpectation.expectationDigest, caseResults };
    } });
}

const PLAN_PATH = 'docs/_tooling/plan/0045-plan0042-batched-closure-goal-plan.md';
const HISTORICAL_PLAN_PATH = 'docs/_tooling/plan/0037-ofsl-v2-common-contract-foundation-plan.md';
const CI_PATH = PLAN_PATH;
const HISTORICAL_CI_PATH = 'docs/ci/OFSL-CI-MVP.md';
const FAST_STAGE_COUNT = OFSL_FAST_STAGE_NAMES.length;
const EXPECTED = Object.freeze([
  Object.freeze({ id: 'contractReceiptHandoff', count: 7, parts: 7, path: 'tests/migration/v2/contractReceiptHandoff.test.mjs' }),
  Object.freeze({ id: 'batchA', count: 351, parts: 20, path: 'tests/migration/v2/batchA.test.mjs' }),
  Object.freeze({ id: 'ciFast', count: FAST_STAGE_COUNT, parts: FAST_STAGE_COUNT, path: 'tests/migration/v2/batchFCandidateMaterialization.test.mjs' }),
  Object.freeze({ id: 'ofstdCaseGraph', count: 4, parts: 3, path: 'tests/migration/v2/ofstdCaseAllocation.test.mjs' }),
]);
const HISTORICAL_SNAPSHOT_EXPECTED = Object.freeze([
  Object.freeze({ id: 'contractReceiptHandoff', count: 23, parts: 23, path: 'tests/migration/v2/contractReceiptHandoff.test.mjs' }),
  Object.freeze({ id: 'batchA', count: 351, parts: 20, path: 'tests/migration/v2/batchA.test.mjs' }),
  Object.freeze({ id: 'ciFast', count: 16, parts: 16, path: 'tests/migration/v2/batchFCandidateMaterialization.test.mjs' }),
  Object.freeze({ id: 'ofstdCaseGraph', count: 4, parts: 3, path: 'tests/migration/v2/ofstdCaseAllocation.test.mjs' }),
]);
const SNAPSHOT_EXPECTATIONS = Object.freeze([
  Object.freeze({ planPath: PLAN_PATH, ciPath: CI_PATH, records: EXPECTED }),
  Object.freeze({ planPath: HISTORICAL_PLAN_PATH, ciPath: HISTORICAL_CI_PATH, records: HISTORICAL_SNAPSHOT_EXPECTED }),
]);

export function readCanonicalContractTestEvidence({ root = repoRoot } = {}) {
  const plan = readManagedAcceptanceRecord(root, PLAN_PATH, 'batch-f-materialization');
  const ci = readManagedAcceptanceRecord(root, CI_PATH, 'batch-f-focused-candidate');
  assert.deepEqual(plan.tests, EXPECTED.map((item) => item.path).sort(compareCodeUnits),
    'Plan contract acceptance tests 路径集合漂移');
  assert.deepEqual(ci.tests, EXPECTED.map((item) => item.path).sort(compareCodeUnits),
    'CI contract acceptance tests 路径集合漂移');
  const planEvidence = parseEvidenceSummary(plan.summary, PLAN_PATH);
  const ciEvidence = parseEvidenceSummary(ci.summary, CI_PATH);
  assert.deepEqual(ciEvidence, planEvidence, 'Plan/CI contract evidence 不同源');
  const records = EXPECTED.map((expected) => {
    const file = resolve(root, expected.path);
    assert.equal(existsSync(file), true, `contract receipt 测试文件缺失：${expected.path}`);
    const record = planEvidence.find((item) => item.id === expected.id);
    return {
      ...record,
      command: expected.id === 'ciFast'
        ? { argv: ['npm', 'run', 'ci:fast'] }
        : { argv: ['node', '--test', expected.path] },
      sourceDigest: sha256OfCanonicalJson({
        acceptanceRecordDigest: plan.digest,
        acceptanceRecordPath: PLAN_PATH,
        ciAcceptanceRecordDigest: ci.digest,
        ciAcceptanceRecordPath: CI_PATH,
        path: expected.path,
        fileDigest: sha256(readFileSync(file)),
      }),
      tests: [{ path: expected.path, sha256: sha256(readFileSync(file)) }],
      timestamp: expected.id === 'ciFast' ? ci.datetime : plan.datetime,
    };
  });
  const evidence = {
    schemaVersion: 'ofsl-v2-contract-test-evidence-2',
    records,
    planAcceptance: { path: PLAN_PATH, recordDigest: plan.digest, timestamp: plan.datetime },
    ciAcceptance: { path: CI_PATH, recordDigest: ci.digest, timestamp: ci.datetime },
    ciProof: readCurrentCiProof(root),
  };
  return withEvidenceDigest(evidence);
}

export function validateCanonicalContractTestEvidence(evidence, { root = repoRoot } = {}) {
  validateContractTestEvidenceSnapshot(evidence);
  validateCiProof(evidence.ciProof, { root });
  assert.deepEqual(evidence, readCanonicalContractTestEvidence({ root }),
    'contract test evidence 未从当前受管 acceptance record 重算');
}

// WHY：r2 的前序快照须可离线审计；仅受控回退可跳过“当前工作树”重算，正常签收仍必须走 canonical 校验。
export function validateContractTestEvidenceSnapshot(evidence, { sourceRoot = repoRoot } = {}) {
  if (resolve(sourceRoot) !== resolve(repoRoot)) {
    const authority = historicalContractAuthorityAtRoot(sourceRoot);
    assert.deepEqual(evidence, authority.testEvidence, '历史 contract test evidence 未绑定父 Source 受管记录与正式 proof');
    const fast = evidence.records.find(({ id }) => id === 'ciFast');
    assert.equal(fast.count, authority.fastStageNames.length, '历史 contract fast count 与原 CI 集合漂移');
    assert.equal(fast.parts, authority.fastStageNames.length, '历史 contract fast parts 与原 CI 集合漂移');
    return;
  }
  assert.equal(evidence?.schemaVersion, 'ofsl-v2-contract-test-evidence-2', 'contract test evidence schemaVersion 无效');
  assert.deepEqual(evidence?.records?.map((record) => record.id), EXPECTED.map((item) => item.id), 'contract test evidence record 顺序或集合无效');
  assert.equal(SNAPSHOT_EXPECTATIONS.some(({ planPath, ciPath, records: expectedSet }) => (
    evidence.planAcceptance?.path === planPath && evidence.ciAcceptance?.path === ciPath && expectedSet.every((expected) => {
      const record = evidence.records.find((item) => item.id === expected.id);
      return record?.count === expected.count && record?.parts === expected.parts;
    })
  )), true, 'contract test evidence 路径和 count/parts 不匹配当前或冻结 schema2 snapshot');
  assert.equal(evidence.recordDigest, sha256OfCanonicalJson(withoutField(evidence, 'recordDigest')), 'contract test evidence recordDigest 漂移');
  for (const expected of EXPECTED) {
    const record = evidence.records.find((item) => item.id === expected.id);
    assert.equal(record.status, 'pass', `contract test evidence ${expected.id} 未通过`);
    assert.equal(record.exitCode, 0, `contract test evidence ${expected.id} exit 非零`);
    assert.deepEqual(record.tests?.map((item) => item.path), [expected.path], `contract test evidence ${expected.id} tests 漂移`);
    assert.match(record.timestamp ?? '', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/, `contract test evidence ${expected.id} timestamp 无效`);
    assert.ok(Array.isArray(record.command?.argv) && record.command.argv.length > 0, `contract test evidence ${expected.id} command 缺失`);
    assert.match(record.sourceDigest ?? '', /^[0-9a-f]{64}$/, `contract test evidence ${expected.id} sourceDigest 无效`);
  }
  assert.match(evidence.planAcceptance?.recordDigest ?? '', /^[0-9a-f]{64}$/, 'contract test evidence Plan recordDigest 无效');
  assert.match(evidence.ciAcceptance?.recordDigest ?? '', /^[0-9a-f]{64}$/, 'contract test evidence CI recordDigest 无效');
  assert.match(evidence.planAcceptance?.timestamp ?? '', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/, 'contract test evidence Plan timestamp 无效');
  assert.match(evidence.ciAcceptance?.timestamp ?? '', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/, 'contract test evidence CI timestamp 无效');
  assert.equal(typeof evidence.ciProof?.path, 'string', 'contract test evidence CI proof path 无效');
  assert.match(evidence.ciProof?.afterHash ?? '', /^sha256:[0-9a-f]{64}$/, 'contract test evidence CI proof hash 无效');
  assert.match(evidence.ciProof?.opId ?? '', /^docop_[0-9]+_[0-9a-f]+(?:_[A-Za-z0-9-]+)*$/, 'contract test evidence CI proof opId 无效');
}

export function withEvidenceDigest(evidence) {
  return { ...evidence, recordDigest: sha256OfCanonicalJson(withoutField(evidence, 'recordDigest')) };
}

export function readManagedAcceptanceRecord(root, path, id) {
  const text = readFileSync(resolve(root, path), 'utf8');
  const prefix = `- test/${id}: `;
  const line = text.split(/\r?\n/).find((candidate) => candidate.startsWith(prefix));
  assert.ok(line, `受管 acceptance record 缺失：${path}#${id}`);
  const match = new RegExp(`^- test/${escapeRegex(id)}: (pass|fail|pending|blocked): (.+); tests=([^;]+); covers=([^;]+); reviewed=([^;]+); datetime=([^;]+)$`).exec(line);
  assert.ok(match, `受管 acceptance record 格式无效：${path}#${id}`);
  const [, status, summary, testsText, coversText, reviewed, datetime] = match;
  const tests = testsText.split(',').map((value) => value.trim()).filter(Boolean).sort(compareCodeUnits);
  const covers = coversText.split(',').map((value) => value.trim()).filter(Boolean).sort(compareCodeUnits);
  assert.equal(status, 'pass', `受管 acceptance record 未通过：${path}#${id}`);
  assert.ok(tests.length > 0 && covers.length > 0 && reviewed.length > 0, `受管 acceptance record 字段缺失：${path}#${id}`);
  assert.match(datetime, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/, `受管 acceptance record 时间无效：${path}#${id}`);
  return { path, id, status, summary, tests, covers, reviewed, datetime, digest: sha256(line) };
}

function parseEvidenceSummary(summary, path) {
  const itemById = new Map(EXPECTED.map((item) => [item.id, item]));
  const handoff = itemById.get('contractReceiptHandoff');
  const fast = itemById.get('ciFast');
  const values = [
    ['contractReceiptHandoff', new RegExp(`handoff${handoff.count}\\/${handoff.parts}(?:均(?:exit)?0)?`)],
    ['batchA', /BatchA351\/20/],
    ['ciFast', new RegExp(`fast${fast.count}\\/${fast.parts}(?:=0|均exit0)?`)],
    ['ofstdCaseGraph', /ofstdCaseGraph4\/3/],
  ];
  const normalized = summary.replaceAll(' ', '');
  for (const [, expression] of values) assert.match(normalized, expression, `受管 acceptance record 缺少当前证据：${path}`);
  assert.doesNotMatch(normalized, /(?:focused|handoff)206\/206/, `受管 acceptance record 不得回退到陈旧 focused206：${path}`);
  return EXPECTED.map((expected) => ({ id: expected.id, status: 'pass', exitCode: 0, count: expected.count, parts: expected.parts }));
}

function readCurrentCiProof(root) {
  const directory = resolve(root, '.openfsn/aiaudit/doc-ops');
  const expected = CI_PATH.replaceAll('/', '-').replaceAll('_', '').replace(/\./g, '-');
  const candidates = readdirSync(directory)
    .filter((name) => name.includes(expected) && name.endsWith('.json'))
    .sort(compareCodeUnits)
    .map((name) => JSON.parse(readFileSync(resolve(directory, name), 'utf8')))
    .filter((proof) => proof.operation === 'doc.proof.refresh' && proof.file === CI_PATH && proof.phase === 'refresh-proof');
  assert.ok(candidates.length > 0, 'contract receipt 缺少 CI refresh proof');
  const proof = candidates.at(-1);
  return { path: `.openfsn/aiaudit/doc-ops/${proof.opId}.json`, afterHash: proof.afterHash, opId: proof.opId };
}

function validateCiProof(proof, { root }) {
  assert.equal(typeof proof?.path, 'string', 'contract test evidence CI proof path 无效');
  assert.match(proof?.afterHash ?? '', /^sha256:[0-9a-f]{64}$/, 'contract test evidence CI proof hash 无效');
  const proofPath = resolve(root, proof.path);
  assert.equal(existsSync(proofPath), true, 'contract test evidence CI proof 文件缺失');
  const stored = JSON.parse(readFileSync(proofPath, 'utf8'));
  assert.equal(stored.operation, 'doc.proof.refresh', 'contract test evidence CI proof operation 无效');
  assert.equal(stored.file, CI_PATH, 'contract test evidence CI proof 文件漂移');
  assert.equal(stored.afterHash, proof.afterHash, 'contract test evidence CI proof 指针陈旧');
  assert.equal(proof.afterHash, `sha256:${sha256(normalizeLf(readFileSync(resolve(root, CI_PATH), 'utf8')))}`,
    'contract test evidence CI proof afterHash 已陈旧');
}

function normalizeLf(value) {
  return value.replace(/\r\n/g, '\n');
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function withoutField(value, field) {
  const { [field]: _removed, ...rest } = value;
  return rest;
}

function escapeRegex(value) {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
}
