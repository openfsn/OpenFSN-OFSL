import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { test } from 'node:test';

import {
  indexSourceObservations,
  readCanonicalTargetReadback,
  sourceObservationForTarget,
  summarizeGeneratedCoreAnchors,
  validateTargetReadback,
} from './targetReadbackModel.mjs';
import { materializeMigrationCandidate, validateCandidateDigestChain } from './candidateMaterializer.mjs';
import {
  CONTRACT_RECEIPT_PATH,
  createContractReceipt,
  transitionCandidateToContractGreen,
  validateContractReceipt,
  validateContractTransition,
} from './contractReceiptModel.mjs';
import { readCanonicalContractTestEvidence } from './contractReceiptEvidence.mjs';
import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';
import { resolveEmitJobs } from '../../../scripts/generator/generate-from-idl.mjs';
import { readGenerationObservationCorpus } from '../../../scripts/generator/lib/generation-observation.mjs';
import { readV2TsSdkRuntimeArtifactPlan } from '../../../scripts/generator/lib/ts-sdk-sharding.mjs';
import { resolveOfslLayoutPath, resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';
import {
  expectedTargetReadbackPublicMethod,
  repoRoot,
  validateTargetIndexDocument,
} from './inventoryModel.mjs';
import { OLD_SURFACE_EXPECTED, validateReportedOldSurfaceNegative } from './oldSurfaceNegativeModel.mjs';
import {
  ACTIVE_UNITS,
  RESOURCE_RESULT_NULL_MUTATION_ROW_ID,
  withCandidateMaterializationFixture,
} from './candidateMaterializationTestFixture.mjs';

const REPORT_ROOT = 'reports/migrations/v2';
const OUTPUT_LAYOUT = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
const ACTIVE_TEMPLATE_INPUT_GROUPS = Object.freeze([
  'generator/templates/cpp_core',
  'generator/templates/ts_sdk',
  'generator/templates/cpp_sdk',
]);

test('Batch F 唯一 Generator source observation 覆盖 active14，且不读取 target corpus', () => {
  const source = readFileSync(resolve(repoRoot, 'scripts/generator/lib/generation-observation.mjs'), 'utf8');
  assert.doesNotMatch(source, /target-decisions|tests\/migration\/v2\/target/);

  const observationCorpus = readGenerationObservationCorpus({ root: repoRoot });
  const observation = observationCorpus.index;
  assert.equal(observation.schemaVersion, 'ofsl-v2-generator-observation-index-2');
  assert.deepEqual(observation.modules.map((item) => item.module).sort(), ACTIVE_UNITS);
  assert.equal(observation.rowCount, 351);
  for (const item of observation.modules) {
    assert.equal(item.parts.length > 0, true, item.module);
    for (const part of item.parts) {
      assert.equal(statSync(resolve(repoRoot, part.path)).size, part.sizeBytes, part.path);
      assert.equal(part.sizeBytes < 40_000, true, part.path);
    }
  }
  assert.equal(observation.scope, 'source-idl-and-rendered-c-abi-only',
    'source observation 的 artifact 事实仍须限制在 C ABI 阶段');
  const artifacts = readJson(`${REPORT_ROOT}/generator-artifacts.json`);
  const historicalTemplateInputs = Object.keys(observation.templateDigestMap).sort();
  assert.deepEqual(
    historicalTemplateInputs.filter((path) => !Object.hasOwn(artifacts.templateDigestMap, path)),
    [],
    '历史 artifact index 必须保留同批 observation 已签的模板引用',
  );
  assert.equal(artifacts.schemaVersion, 'ofsl-v2-generator-artifact-index-1');
  assert.equal(artifacts.generationRunId, observation.generationRunId);
  assert.equal(artifacts.sourceObservationIndexDigest, observation.indexDigest);
  assert.deepEqual(artifacts.modules.map((item) => item.module).sort(), ACTIVE_UNITS);
  assert.equal(artifacts.oldSurfaceNegative.length, 26);
  assert.equal(Object.keys(artifacts.templateDigestMap).some((path) => /generator\/templates\/(?:cpp_sdk|ts_sdk|wasm)\//.test(path)), true,
    '完整生成 template digest 必须留在后续 artifact index，不能回灌 C ABI observation');
  assert.deepEqual(
    artifacts.oldSurfaceNegative.map((item) => item.path).sort(),
    OLD_SURFACE_EXPECTED.map((item) => item.path).sort(),
  );
  assert.deepEqual(validateReportedOldSurfaceNegative(), { count: 0, expectedCount: 26, paths: [] });
  withCandidateMaterializationFixture(({ root }) => {
    const currentArtifacts = readJsonAt(root, `${REPORT_ROOT}/generator-artifacts.json`);
    const currentTemplateInputs = listRepoFilesRecursively(ACTIVE_TEMPLATE_INPUT_GROUPS);
    assert.deepEqual(
      currentTemplateInputs.filter((path) => !Object.hasOwn(currentArtifacts.templateDigestMap, path)),
      [],
      'fresh artifact index 必须绑定当前 active 模板输入闭包',
    );
  });
});

test('Batch F current-r2 old26 只复核 canonical negative report，不依赖 ignored dist/wasm', () => {
  const tempRoot = resolve(repoRoot, 'temp', 'tests');
  mkdirSync(tempRoot, { recursive: true });
  const root = mkdtempSync(resolve(tempRoot, 'batch-f-old26-report-'));
  try {
    const reportDirectory = resolve(root, REPORT_ROOT);
    mkdirSync(reportDirectory, { recursive: true });
    copyFileSync(resolve(repoRoot, `${REPORT_ROOT}/generator-artifacts.json`), resolve(reportDirectory, 'generator-artifacts.json'));
    assert.equal(existsSync(resolve(root, 'dist')), false, 'report-level 复核不得要求 fresh checkout 含 dist');
    assert.deepEqual(validateReportedOldSurfaceNegative({ root }), { count: 0, expectedCount: 26, paths: [] });
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('Batch F active14 C++ SDK 必须满足 v3 Header-Only 零 STL 零异常契约', () => {
  const registry = readJson('ofsl/registry/modules.json');
  const forbidden = [
    /#include\s*<(?:span|vector|string|map|set|optional|stdexcept|memory|variant)>/u,
    /\bstd::(?:span|vector|string|map|set|optional|variant|shared_ptr|runtime_error)\b/u,
    /\bOFSLError\b/u,
  ];
  for (const unit of ACTIVE_UNITS) {
    const surface = registry.modules?.[unit]?.sdkSurface;
    assert.equal(typeof surface, 'string', `active unit 缺少 sdkSurface：${unit}`);
    const entryPath = resolveOfslLayoutPath(OUTPUT_LAYOUT, `dist/cpp_sdk/${unit}/${surface}.hpp`);
    const unitDir = resolve(entryPath, '..');
    const files = readdirSync(unitDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(?:hpp|inl)$/u.test(entry.name))
      .map((entry) => resolve(entry.parentPath, entry.name));
    assert.ok(files.length > 0, `${unit}: 缺少 C++ SDK Header-Only 产物`);
    const entrySource = readFileSync(entryPath, 'utf8');
    assert.match(entrySource, /#include "ofsn_cpp_sdk_base\.hpp"/u, `${unit}: 聚合入口头必须引入 ofsn_cpp_sdk_base.hpp`);
    for (const filePath of files) {
      const source = readFileSync(filePath, 'utf8');
      for (const pattern of forbidden) {
        assert.doesNotMatch(source, pattern, `${unit} (${filePath}) 不得暴露 STL 容器、异常头或 OFSLError`);
      }
    }
  }
});

test('Batch F target readback、case allocation 与 contract receipt 必须保持同一 digest 链', () => {
  withCandidateMaterializationFixture(({ root }) => {
  const materialized = materializeMigrationCandidate({ root, sourceRoot: repoRoot });
  const target = materialized.target.rows;
  const canonicalReadback = readCanonicalTargetReadback({ root });
  const readback = canonicalReadback.document;
  const artifacts = readJsonAt(root, `${REPORT_ROOT}/generator-artifacts.json`);
  const result = validateTargetReadback(readback, target, { root });
  assert.equal(result.rowCount, buildSourceTargetExpectation({ sourceRoot: repoRoot }).rowCount);
  assert.equal(readback.status, 'pending-core');
  assert.equal(readback.scope, 'generator-source-verified-target-readback');

  const cases = materialized.cases;
  const caseRows = readJsonlParts(cases, root);
  const expectedCaseIds = [...new Set(target.flatMap((row) => row.caseIds ?? []))].sort();
  assert.deepEqual(caseRows.map((row) => row.caseId), expectedCaseIds);
  assert.equal(new Set(caseRows.map((row) => row.caseId)).size, caseRows.length);
  assert.deepEqual(
    [...new Set(caseRows.flatMap((row) => row.targetRowIds))].sort(),
    target.map((row) => row.rowId).sort(),
  );
  assert.deepEqual(caseRows.find((row) => row.caseId === 'v2-random-get-kat'), {
    caseId: 'v2-random-get-kat',
    developmentOwnerStage: 'ofstd-wave1',
    finalPolicy: 'rerun',
    receiptScope: 'ofstd',
    targetRowIds: ['deterministic_random:method:Random.get'],
  });
  assert.equal(cases.caseRowCount, 15);
  assert.match(cases.caseAllocationGraphDigest, /^[0-9a-f]{64}$/);
  assert.equal(cases.aggregateDigest, cases.caseAllocationDigest);

  const pendingCandidate = materialized.candidate;
  assert.equal(pendingCandidate.status, 'contract-candidate-pending-core');
  const contractReceipt = createContractReceipt({
    candidate: pendingCandidate,
    artifactIndex: artifacts,
    observationIndex: readJsonAt(root, `${REPORT_ROOT}/generator-observation.json`),
    readback,
    readbackRows: canonicalReadback.rows,
    targetRows: target,
    cases,
    caseRows,
    root,
    sourceRoot: repoRoot,
    testEvidence: readCanonicalContractTestEvidence({ root: repoRoot }),
  });
  const candidate = transitionCandidateToContractGreen({ candidate: pendingCandidate, receipt: contractReceipt, sourceRoot: repoRoot });
  assert.equal(candidate.status, 'contract-green');
  assert.equal(candidate.candidateId, null);
  assert.equal(candidate.semanticCoreEvidence, null);
  assert.equal(candidate.manifestRevision, 2);
  assert.match(candidate.previousManifestDigest, /^[0-9a-f]{64}$/);
  assert.equal(candidate.sourceCommit, null);
  assert.equal(candidate.cutoverDigest, null);
  assert.equal(candidate.receipts.contractReceipt.path, CONTRACT_RECEIPT_PATH);
  assert.match(candidate.receipts.contractReceipt.receiptDigest, /^[0-9a-f]{64}$/);
  validateContractReceipt(contractReceipt, { candidate: contractReceipt.previousManifestSnapshot, root, sourceRoot: repoRoot });
  validateContractTransition({ candidate, receipt: contractReceipt, root, sourceRoot: repoRoot });
  assert.equal(contractReceipt.previousManifestDigest, candidate.previousManifestDigest);
  assert.deepEqual(contractReceipt.previousManifestSnapshot.status, 'contract-candidate-pending-core');
  assert.equal(candidate.receipts.contractReceipt.receiptDigest, contractReceipt.receiptDigest);
  assert.equal(candidate.receiptCoverageDigestMap.contract, contractReceipt.coverageDigest);
  assert.equal(candidate.receiptCoverageDigestMap.caseAllocation, cases.caseAllocationDigest);
  assert.deepEqual(candidate.activeTargets, ['cpp_sdk', 'ts']);
  assert.deepEqual(candidate.frozenTargets,
    readJsonAt(root, 'ofsl/registry/sdk-targets.json').targets
      .filter((target) => target.supportStatus === 'frozen')
      .map((target) => target.id)
      .sort());
  assert.equal(candidate.targetReadback.readbackDigest, readback.readbackDigest);
  assert.deepEqual(candidate.targetReadback.generatedCoreAnchor, readback.generatedCoreAnchor,
    'candidate 必须绑定 source-derived generatedCoreAnchor 汇总');
  assert.deepEqual(contractReceipt.coverage.generatedCoreAnchor, readback.generatedCoreAnchor,
    'contract receipt 必须绑定 source-derived generatedCoreAnchor 汇总');
  assert.equal(candidate.caseAllocation.caseAllocationDigest, cases.caseAllocationDigest);
  assert.equal(candidate.caseAllocation.caseRowCount, 15);
  assert.equal(candidate.caseAllocation.caseAllocationGraphDigest, cases.caseAllocationGraphDigest);
  assert.equal(candidate.caseAllocation.aggregateDigest, cases.aggregateDigest);
  assert.equal(candidate.generatorArtifacts.path, `${REPORT_ROOT}/generator-artifacts.json`);
  const readbackRows = canonicalReadback.rows;
  for (const targetRow of target) {
    const row = readbackRows.find((candidate) => candidate.rowId === targetRow.rowId);
    assert.ok(row, `${targetRow.rowId}: missing target readback row`);
    assert.equal(row.publicMethod, expectedTargetReadbackPublicMethod(targetRow),
      `${targetRow.rowId}: publicMethod must remain source-derived and target-validated`);
    if (targetRow.action === 'delete' || targetRow.exposure === 'internal') {
      assert.equal(row.publicMethod, null, `${targetRow.rowId}: delete/internal readback must have no public method`);
    }
  }
  const randomGet = readbackRows.find((row) => row.rowId === 'deterministic_random:method:Random.get');
  assert.deepEqual(randomGet && {
    publicMethod: randomGet.publicMethod,
    targetDeclarationId: randomGet.targetDeclarationId,
    sourceRowId: randomGet.sourceEvidence?.sourceRowId,
  }, {
    publicMethod: 'derive',
    targetDeclarationId: 'deterministic_random.Random.derive',
    sourceRowId: 'deterministic_random:method:DeterministicRandom.randomGet',
  });
  validateCandidateDigestChain({
    candidate,
    artifacts,
    readback,
    readbackRows,
    cases,
    caseRows,
    target: { index: readJsonAt(root, 'tests/migration/v2/target-decisions.json'), rows: target },
    current: readJsonAt(root, 'tests/migration/v2/current-inventory.json'),
  });
  const tamperedCandidate = {
    ...candidate,
    generatorArtifacts: { ...candidate.generatorArtifacts, indexDigest: '0'.repeat(64) },
  };
  tamperedCandidate.manifestDigest = sha256OfCanonicalJson(withoutField(tamperedCandidate, 'manifestDigest'));
  assert.throws(
    () => validateCandidateDigestChain({ candidate: tamperedCandidate, artifacts, readback, readbackRows, cases, caseRows }),
    /candidate generatorArtifacts\.indexDigest 漂移/,
  );
  assert.equal(Object.keys(candidate.templateDigestMap).some((path) => /generator\/templates\/(?:cpp_sdk|ts_sdk|wasm)\//.test(path)), true,
    'candidate 通过后续 artifact index 绑定完整模板集合');
  assert.deepEqual(listCandidateManifestPaths(root), [`${REPORT_ROOT}/candidate-manifest.json`]);
  }, { acceptNullMutation: true });
});

test('Batch F candidate materialization 拒绝 required resourceResult 对应的 null observation', () => {
  withCandidateMaterializationFixture(({ root, targetRows, observations }) => {
    const missing = targetRows.find((target) => target.rowId === RESOURCE_RESULT_NULL_MUTATION_ROW_ID);
    const observationIndex = indexSourceObservations(observations.rows);
    assert.ok(missing?.kind === 'method' && missing.resourceResult !== null,
      '固定测试行必须保持 required 非空 resourceResult');
    assert.equal(sourceObservationForTarget(missing, observationIndex).resourceResult, null,
      '隔离 observation writer 必须把固定测试行改为空值');

    assert.throws(
      () => materializeMigrationCandidate({ root, sourceRoot: repoRoot }),
      new RegExp(`source observation resourceResult 漂移：${escapeRegex(missing.rowId)}`),
    );
  }, { activeUnits: ACTIVE_UNITS, mutationRowId: RESOURCE_RESULT_NULL_MUTATION_ROW_ID });
});

test('Batch F candidate materialization 的隔离 fixture 接受 expected null 与 observed null', () => {
  withCandidateMaterializationFixture(({ root, targetRows, observations }) => {
    const target = targetRows.find((row) => row.rowId === 'atomic:method:Atomic.valueCompareExchange');
    const observed = sourceObservationForTarget(target, indexSourceObservations(observations.rows));
    assert.equal(target.resourceResult, null);
    assert.equal(observed.resourceResult, null);
    const materialized = materializeMigrationCandidate({ root, sourceRoot: repoRoot });
    const readback = readCanonicalTargetReadback({ root });
    assert.equal(materialized.candidate.status, 'contract-candidate-pending-core');
    const nullableRow = readback.rows.find((row) => row.rowId === 'atomic:method:Atomic.valueCompareExchange');
    assert.equal(nullableRow?.resourceResult, null, '明确 null 与 observation null 必须通过并保留为 null');
  }, { activeUnits: ACTIVE_UNITS, mutationRowId: RESOURCE_RESULT_NULL_MUTATION_ROW_ID, acceptNullMutation: true });
});

test('Batch F fresh candidate 从独立 sourceRoot 读取唯一 Source 与 registry', () => {
  withCandidateMaterializationFixture(({ root, targetRows }) => {
    const relation = relative(resolve(repoRoot, 'temp'), resolve(root));
    assert.ok(relation && !relation.startsWith('..') && !isAbsolute(relation));
    assert.equal(lstatSync(root).isSymbolicLink(), false);
    for (const row of targetRows) {
      assert.equal(existsSync(resolve(root, row.sourcePath)), false,
        '隔离候选不得复制 DSL Source，必须从唯一 sourceRoot 读取');
    }
    const fixtureInputs = ['ofsl/registry/modules.json',
      'ofsl/registry/sdk-targets.json', 'packages/ofsl-runtime/package.json'];
    for (const path of fixtureInputs) {
      const absolute = resolve(root, path);
      const child = relative(root, absolute);
      assert.ok(child && !child.startsWith('..') && !isAbsolute(child));
      assert.equal(lstatSync(absolute).isSymbolicLink(), false);
      rmSync(absolute, { force: true });
    }
    const materialized = materializeMigrationCandidate({ root, sourceRoot: repoRoot });
    const moduleRegistry = readJson('ofsl/registry/modules.json');
    const targetRegistry = readJson('ofsl/registry/sdk-targets.json');
    assert.equal(materialized.target.rows.length, buildSourceTargetExpectation({ sourceRoot: repoRoot }).rowCount);
    const atomicPath = targetRows.find((row) => row.contractUnit === 'atomic').sourcePath;
    const atomicDigest = createHash('sha256').update(readFileSync(resolve(repoRoot, atomicPath), 'utf8')).digest('hex');
    assert.equal(materialized.candidate.sourceDigestMap.atomic, sha256OfCanonicalJson({ [atomicPath]: atomicDigest }));
    assert.equal(materialized.candidate.releaseVersion, readJson('packages/ofsl-runtime/package.json').version);
    assert.deepEqual(materialized.candidate.requiredProfiles.find(({ profile }) => profile === 'crypto').contractUnits,
      moduleRegistry.sdkCompositions?.crypto?.contractUnits ?? (moduleRegistry.modules?.crypto ? ['crypto'] : null));
    assert.deepEqual(materialized.candidate.activeTargets,
      targetRegistry.targets.filter((target) => target.supportStatus === 'active').map((target) => target.id).sort());
    assert.deepEqual(materialized.target.rows.find((row) => row.rowId === 'deterministic_random:method:Random.get').caseIds,
      ['v2-add-target-coverage', 'v2-random-get-kat']);
    assert.equal(materialized.cases.caseRowCount, 15);
  }, { activeUnits: ACTIVE_UNITS, mutationRowId: RESOURCE_RESULT_NULL_MUTATION_ROW_ID, acceptNullMutation: true });
});

test('Batch F generatedCoreAnchor 必须从 active14 source observation 精确投影235个方法', () => {
  const expectedByUnit = {
    atomic: 7,
    binary: 5,
    collections: 19,
    deterministic_random: 6,
    execution: 36,
    math: 1,
    memory: 29,
    numeric: 7,
    synchronization: 37,
    time: 11,
  };
  const target = readTargetRows();
  const canonicalReadback = readCanonicalTargetReadback({ root: repoRoot });
  const readback = canonicalReadback.document;
  const readbackRows = canonicalReadback.rows;
  const observations = canonicalReadback.observations;
  const sourceObservations = indexSourceObservations(observations.rows);
  const byReadbackId = new Map(readbackRows.map((row) => [row.rowId, row]));
  const anchored = [];

  for (const targetRow of target) {
    const observed = sourceObservationForTarget(targetRow, sourceObservations);
    const row = byReadbackId.get(targetRow.rowId);
    assert.ok(row, `${targetRow.rowId}: target readback 缺失`);
    assert.equal(Object.hasOwn(observed, 'generatedCoreAnchor'), true,
      `${targetRow.rowId}: source observation 必须携带 generatedCoreAnchor`);
    assert.equal(row.generatedCoreAnchor, observed.generatedCoreAnchor,
      `${targetRow.rowId}: readback generatedCoreAnchor 必须直接来自 source observation`);
    assert.equal(row.sourceEvidence.generatedCoreAnchor, observed.generatedCoreAnchor,
      `${targetRow.rowId}: sourceEvidence generatedCoreAnchor 漂移`);
    if (typeof observed.generatedCoreAnchor === 'string') anchored.push({ targetRow, row, observed });
  }

  const expectedIndependentByUnit = { crypto: 65, filesystem: 11, logger: 1 };
  const actualByUnit = Object.fromEntries(Object.entries(expectedByUnit).map(([unit]) => [unit, 0]));
  const actualIndependentByUnit = Object.fromEntries(Object.entries(expectedIndependentByUnit).map(([unit]) => [unit, 0]));
  for (const { targetRow, row } of anchored) {
    assert.notEqual(targetRow.action, 'delete', `${targetRow.rowId}: delete 不得投影 generatedCoreAnchor`);
    assert.notEqual(targetRow.exposure, 'internal', `${targetRow.rowId}: internal 不得投影 generatedCoreAnchor`);
    assert.equal(targetRow.kind, 'method', `${targetRow.rowId}: 仅 method 可投影 generatedCoreAnchor`);
    if (targetRow.profile === 'ofstd') {
      assert.notEqual(targetRow.contractUnit, 'foundation', `${targetRow.rowId}: Foundation 不得投影 generatedCoreAnchor`);
      assert.equal(Object.hasOwn(actualByUnit, targetRow.contractUnit), true,
        `${targetRow.rowId}: 未登记 OFSTD generatedCoreAnchor unit`);
      actualByUnit[targetRow.contractUnit] += 1;
    } else {
      assert.equal(Object.hasOwn(actualIndependentByUnit, targetRow.contractUnit), true,
        `${targetRow.rowId}: 未登记独立 profile generatedCoreAnchor unit`);
      actualIndependentByUnit[targetRow.contractUnit] += 1;
    }
    assert.match(row.generatedCoreAnchor, /^ofsl::[a-z][a-z0-9_]*::[a-z][A-Za-z0-9]*$/,
      `${targetRow.rowId}: generatedCoreAnchor 格式无效`);
  }
  assert.deepEqual(actualByUnit, expectedByUnit, 'OFSTD generatedCoreAnchor unit 覆盖漂移');
  assert.deepEqual(actualIndependentByUnit, expectedIndependentByUnit, '独立 profile generatedCoreAnchor unit 覆盖漂移');
  assert.equal(anchored.length, 235, 'active14 generatedCoreAnchor 必须覆盖235个方法');
  assert.deepEqual(readback.generatedCoreAnchor, summarizeGeneratedCoreAnchors(readbackRows),
    'target readback generatedCoreAnchor 汇总漂移');

  const selected = anchored[0];
  const anchorMutation = structuredClone(readback);
  anchorMutation.rows = structuredClone(readbackRows);
  anchorMutation.rows.find((row) => row.rowId === selected.row.rowId).generatedCoreAnchor = 'ofsl::atomic::wrong';
  anchorMutation.readbackDigest = sha256OfCanonicalJson(anchorMutation.rows);
  assert.throws(() => validateTargetReadback(anchorMutation, target, { observationRows: observations.rows }),
    new RegExp(`generatedCoreAnchor 漂移：${escapeRegex(selected.row.rowId)}`),
    '锚定漂移必须在 source-derived readback validator fail-closed');

  const missingMutation = structuredClone(readback);
  missingMutation.rows = structuredClone(readbackRows);
  delete missingMutation.rows.find((row) => row.rowId === selected.row.rowId).generatedCoreAnchor;
  missingMutation.readbackDigest = sha256OfCanonicalJson(missingMutation.rows);
  assert.throws(() => validateTargetReadback(missingMutation, target, { observationRows: observations.rows }),
    new RegExp(`缺少 generatedCoreAnchor：${escapeRegex(selected.row.rowId)}`),
    '缺失锚定必须 fail-closed');

  const sourceMutation = structuredClone(observations.rows);
  sourceMutation.find((row) => row.sourceRowId === selected.observed.sourceRowId).generatedCoreAnchor = 'ofsl::atomic::wrong';
  assert.throws(() => validateTargetReadback(readback, target, { observationRows: sourceMutation }),
    new RegExp(`generatedCoreAnchor 漂移：${escapeRegex(selected.row.rowId)}`),
    'source observation 锚定漂移必须 fail-closed');
});

test('Batch F C ABI-first 产物保留 Time/Random 公共面并删除 module-prefix surface', () => {
  const randomHeader = readFileSync(resolve(repoRoot, 'cpp/runtime/ofsn_random.h'), 'utf8');
  const randomSequence = assertV2TsOwnerProjection('deterministic_random', 'deterministic_random.RandomSequence');
  const randomCpp = readFileSync(resolveOfslLayoutPath(OUTPUT_LAYOUT, 'dist/cpp_sdk/deterministic_random/DeterministicRandom.hpp'), 'utf8');
  const randomSequenceCpp = readFileSync(resolveOfslLayoutPath(OUTPUT_LAYOUT, 'dist/cpp_sdk/deterministic_random/owners/RandomSequence.hpp'), 'utf8');
  assert.match(randomHeader, /ofsn_random_fill\(uint8_t\* out, uint64_t out_len\)/);
  assert.doesNotMatch(randomHeader, /ofsn_random_bytes/);
  assert.doesNotMatch(`${randomSequence.barrel}\n${randomSequence.source}`, /(?:class|interface) Engine\b/);
  assert.match(randomCpp, /#include "owners\/RandomSequence\.hpp"/);
  assert.doesNotMatch(randomCpp, /class RandomSequence final/);
  assert.match(randomSequenceCpp, /class RandomSequence final/);
  assert.match(randomSequenceCpp, /~RandomSequence\(\) noexcept/);
  assert.doesNotMatch(randomCpp, /class Engine\b/);
  assertPendingV2TsPackage('deterministic_random');
  assertPendingV2TsPackage('foundation');

  const timeHeader = readFileSync(resolve(repoRoot, 'cpp/c_api/ofsn_time.h'), 'utf8');
  assert.match(timeHeader, /ofsn_duration_normalize/);
  assert.match(timeHeader, /ofsn_clock_now/);
  assert.deepEqual(extractCStatusFunctionSymbols(timeHeader), [
    'ofsn_clock_info', 'ofsn_clock_now',
    'ofsn_duration_add', 'ofsn_duration_compare', 'ofsn_duration_convert', 'ofsn_duration_normalize', 'ofsn_duration_subtract',
    'ofsn_instant_add', 'ofsn_instant_compare', 'ofsn_instant_difference', 'ofsn_instant_subtract',
  ]);
  assert.equal(extractCStatusFunctionSymbols(timeHeader).some((symbol) => symbol.startsWith('ofsn_time_')), false,
    '旧 module-prefix 只允许留在类型和 include guard，不能成为公开函数');
  assertV2TsOwnerProjection('time', 'time.Duration');
  assertV2TsOwnerProjection('time', 'time.Instant');
  assertV2TsOwnerProjection('time', 'time.Clock');

  for (const expected of OLD_SURFACE_EXPECTED) {
    const output = readFileSync(resolveOfslLayoutPath(OUTPUT_LAYOUT, expected.path), 'utf8');
    for (const token of expected.legacyTokens) {
      assert.doesNotMatch(output, new RegExp(`\\b${escapeRegex(token)}\\b`), `${expected.path}: ${token}`);
    }
  }
});

test('Batch F v2 TypeScript SDK owner 分片真实落盘、barrel 和 package 对 active14 同源', () => {
  for (const unit of ACTIVE_UNITS) {
    const context = v2EmitContext(unit);
    const surface = readJson('ofsl/registry/modules.json').modules[unit].sdkSurface;
    const moduleRoot = resolveOfslLayoutPath(OUTPUT_LAYOUT, `dist/ts/${unit}`);
    const barrelPath = resolve(moduleRoot, `${surface}.ts`);
    const barrel = readFileSync(barrelPath, 'utf8');
    assert.equal(statSync(barrelPath).size < 40_000, true, `${unit}: TypeScript barrel exceeds 40K`);
    if (context.tsSdkOwnerParts.length === 0) {
      assert.equal(unit, 'foundation', 'only Foundation uses the dedicated global TypeScript projection');
      assert.match(barrel, /export \{ SecureRandom \} from '\.\/SecureRandom\.js';/);
      const secureRandomPath = resolve(moduleRoot, 'SecureRandom.ts');
      assert.equal(existsSync(secureRandomPath), true, 'Foundation 必须物化同名 SecureRandom 源文件');
      assert.match(readFileSync(secureRandomPath, 'utf8'), /export class SecureRandom/);
      continue;
    }
    const ownerRoot = resolve(moduleRoot, 'owners');
    const planFailures = [];
    const artifactPlan = readV2TsSdkRuntimeArtifactPlan(moduleRoot, planFailures);
    assert.ok(artifactPlan, `${unit}: v2 owner delivery plan 缺失`);
    assert.deepEqual(planFailures, [], `${unit}: v2 owner delivery plan 非法`);
    const expectedPaths = artifactPlan.ownerParts.map(sourceOwnerArtifactPath);
    assert.deepEqual(expectedPaths.sort(), context.tsSdkOwnerParts.map((part) => part.relativePath).sort(),
      `${unit}: owner source plan 必须与 Generator owner plan 同源`);
    assert.deepEqual(listOwnerSourceFiles(ownerRoot).sort(), expectedPaths.map((path) => path.slice('owners/'.length)).sort(),
      `${unit}: owner part stale cleanup or materialization drift`);
    for (const part of context.tsSdkOwnerParts) {
      const path = resolve(moduleRoot, part.relativePath);
      assert.equal(statSync(path).size < 40_000, true, `${unit}.${part.owner}: owner part exceeds 40K`);
      assert.match(barrel, new RegExp(`export \\{ ${escapeRegex(part.className)}`), `${unit}.${part.owner}: barrel re-export missing`);
    }
    const packageJson = readGeneratedJson(`dist/ts/${unit}/package.json`);
    assert.equal(packageJson.files.includes('owners'), true, `${unit}: package must include owner parts`);
    assert.match(readFileSync(resolve(moduleRoot, 'tsconfig.json'), 'utf8'), /"\*\*\/\*\.ts"/);
  }
});

test('Batch F candidate 只观察 active v2 的 dist/ts owner 产物，不回读历史 release SDK', () => {
  const candidateSources = [
    'tests/migration/v2/candidateMaterializer.mjs',
    'tests/migration/v2/targetReadbackModel.mjs',
    'scripts/generator/lib/generation-observation.mjs',
  ];
  for (const path of candidateSources) {
    const source = readFileSync(resolve(repoRoot, path), 'utf8');
    assert.doesNotMatch(source, /dist[\\/]sdk[\\/]modules/, `${path}: candidate 链不得读取历史 release SDK`);
  }

  for (const unit of ACTIVE_UNITS) {
    const context = v2EmitContext(unit);
    if (context.tsSdkOwnerParts.length === 0) continue;
    for (const part of context.tsSdkOwnerParts) {
      assert.equal(existsSync(resolveOfslLayoutPath(OUTPUT_LAYOUT, `dist/ts/${unit}/${part.relativePath}`)), true,
        `${unit}.${part.owner}: candidate 只允许观察当前 active owner part`);
    }
  }
});

test('Batch F vector registry 预留 MT19937_64_V1 KAT 与跨语言同向量', () => {
  const vectors = readJson('tests/migration/v2/batch-f-vectors.json');
  assert.deepEqual(vectors.randomSequence, {
    algorithm: 'MT19937_64_V1',
    firstValue: '14514284786278117030',
    notCryptographic: true,
    seed: '5489',
  });
  assert.deepEqual(vectors.targets, ['c_abi', 'cpp_sdk', 'ts_wasm']);
  assert.equal(vectors.secureRandom.publicMethod, 'fill');
});

function readTargetRows() {
  const index = readJson('tests/migration/v2/target-decisions.json');
  const records = index.parts.map((part) => ({
    path: part.path,
    text: readFileSync(resolve(repoRoot, 'tests/migration/v2', part.path), 'utf8'),
  }));
  return validateTargetIndexDocument(index, records);
}

function readJsonlParts(index, root = repoRoot) {
  return index.parts.flatMap((part) => {
    const text = readFileSync(resolve(root, part.path), 'utf8');
    return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  });
}

function readJson(path) {
  const absolute = resolve(repoRoot, path);
  assert.equal(existsSync(absolute), true, `缺少 Batch F 物化输入：${path}`);
  return JSON.parse(readFileSync(absolute, 'utf8'));
}

function readJsonAt(root, path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}

function v2EmitContext(moduleName) {
  const failures = [];
  const [job] = resolveEmitJobs({ moduleName, allModules: false }, failures);
  assert.equal(job?.moduleName, moduleName, `${moduleName}: Generator job 解析失败`);
  const context = buildEmitContext({
    idl: readJson(job.idlPath),
    requestedModuleName: job.moduleName,
    sdkSurface: job.sdkSurface,
    sdkTargetIds: job.sdkTargetIds,
    deliveryProfile: 'module',
    coreBinding: job.coreBinding,
  }, failures);
  assert.deepEqual(failures, [], `${moduleName}: v2 emit context failures`);
  return context;
}

function readV2TsOwner(moduleName, owner) {
  const context = v2EmitContext(moduleName);
  const part = context.tsSdkOwnerParts.find((candidate) => candidate.owner === owner);
  assert.ok(part, `${moduleName}: missing ${owner} owner part`);
  return {
    part,
    source: readFileSync(resolveOfslLayoutPath(OUTPUT_LAYOUT, `dist/ts/${moduleName}/${part.relativePath}`), 'utf8'),
  };
}

function assertV2TsOwnerProjection(moduleName, owner) {
  const projection = readV2TsOwner(moduleName, owner);
  const surface = readJson('ofsl/registry/modules.json').modules[moduleName].sdkSurface;
  const barrel = readFileSync(resolveOfslLayoutPath(OUTPUT_LAYOUT, `dist/ts/${moduleName}/${surface}.ts`), 'utf8');
  assert.match(barrel,
    new RegExp(`export \\{ ${escapeRegex(projection.part.className)}(?:, type [A-Za-z0-9_]+)* \\} from '${escapeRegex(projection.part.moduleSpecifier)}';`),
    `${owner}: barrel re-export drift`);
  assert.doesNotMatch(barrel, new RegExp(`export class ${escapeRegex(projection.part.className)}\\b`),
    `${owner}: barrel 不得内联 owner class`);

  const declaration = projection.part.typeKind === 'enum'
    ? `export enum ${projection.part.className}`
    : `export class ${projection.part.className}`;
  assert.match(projection.source, new RegExp(escapeRegex(declaration)), `${owner}: owner part declaration drift`);
  for (const fn of projection.part.functions) {
    const signature = fn.sdkSignatureModel;
    const expected = signature.isDestroy
      ? 'async dispose(): Promise<void>'
      : `${signature.isStatic ? 'static ' : ''}async ${fn.method}(${signature.tsParamList}): Promise<${signature.tsReturnType}>`;
    assert.match(projection.source, new RegExp(escapeRegex(expected)), `${owner}.${fn.method}: owner part signature drift`);
  }
  return { ...projection, barrel };
}

function assertPendingV2TsPackage(moduleName) {
  const pkg = readGeneratedJson(`dist/ts/${moduleName}/package.json`);
  const surface = readJson('ofsl/registry/modules.json').modules[moduleName].sdkSurface;
  if (moduleName !== 'foundation') assert.equal(pkg.openfsn.sdkLayout, 'owner-parts');
  assert.equal(pkg.exports['.'].default, `./${surface}.js`);
  assert.equal(pkg.exports['.'].types, `./${surface}.d.ts`);
  assert.equal(pkg.files.includes(`${surface}.js`), true);
  assert.equal(pkg.files.includes(`${surface}.d.ts`), true);
  const context = v2EmitContext(moduleName);
  assert.equal(pkg.files.includes('owners'), context.tsSdkOwnerParts.length > 0);
  if (moduleName === 'foundation') {
    for (const extension of ['.ts', '.js', '.d.ts']) {
      assert.equal(pkg.files.includes(`SecureRandom${extension}`), true,
        `Foundation package 必须包含 SecureRandom${extension}`);
    }
    assert.equal(pkg.files.includes('foundation.wasm'), true);
    assert.equal(pkg.files.includes('foundation.wasm.js'), true);
  } else {
    assert.equal(pkg.files.includes(`${moduleName}.wasm`), true);
    assert.equal(pkg.files.includes(`${moduleName}.wasm.js`), true);
    assert.equal(pkg.files.filter((path) => path.endsWith('.wasm')).length, 1);
  }
}

function readGeneratedJson(logicalPath) {
  const path = resolveOfslLayoutPath(OUTPUT_LAYOUT, logicalPath);
  assert.equal(existsSync(path), true, `缺少配置布局中的 Generator 产物：${logicalPath}`);
  return JSON.parse(readFileSync(path, 'utf8'));
}

function escapeRegex(value) {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
}

function sourceOwnerArtifactPath(ownerPart) {
  const sourceArtifacts = ownerPart.artifacts.filter((path) => path.endsWith('.ts') && !path.endsWith('.d.ts'));
  assert.equal(sourceArtifacts.length, 1, `${ownerPart.importSpecifier}: owner source artifact 必须唯一`);
  return sourceArtifacts[0];
}

function listOwnerSourceFiles(root) {
  const paths = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      assert.equal(entry.isSymbolicLink(), false, `owner part 目录不得穿过符号链接或 Junction：${path}`);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        paths.push(relative(root, path).replaceAll('\\', '/'));
      }
    }
  };
  visit(root);
  return paths;
}

function withoutField(value, field) {
  const { [field]: _removed, ...rest } = value;
  return rest;
}

function extractCStatusFunctionSymbols(header) {
  return [...header.matchAll(/^\s*ofsn_status_t\s+(ofsn_[a-z0-9_]+)\s*\(/gm)]
    .map((match) => match[1])
    .sort();
}

function listCandidateManifestPaths(outputRoot = repoRoot) {
  const reportRoot = resolve(outputRoot, REPORT_ROOT);
  const paths = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name === 'candidate-manifest.json') paths.push(path);
    }
  };
  visit(reportRoot);
  return paths.map((path) => path.slice(resolve(outputRoot).length + 1).replaceAll('\\', '/')).sort();
}

function listRepoFilesRecursively(directories) {
  const paths = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) paths.push(path);
    }
  };
  for (const directory of directories) visit(resolve(repoRoot, directory));
  return paths.map((path) => path.slice(repoRoot.length + 1).replaceAll('\\', '/')).sort();
}
