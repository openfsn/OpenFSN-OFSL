import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import test from 'node:test';

import { materializeGenerationObservations, readGenerationObservationCorpus } from '../../../scripts/generator/lib/generation-observation.mjs';
import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { materializeContractReceipt, materializeMigrationCandidate, materializeRows } from './candidateMaterializer.mjs';
import { readCanonicalContractTestEvidence, withEvidenceDigest } from './contractReceiptEvidence.mjs';
import {
  createContractReceipt,
  validateCandidateManifest,
  validateContractReceipt,
  validateContractTransition,
} from './contractReceiptModel.mjs';
import { inspectCandidateMaterializationStart, inspectContractTransition, prepareProtectedInputCandidateRestart } from './contractReceiptTransition.mjs';
import { createOfstdReceipt, transitionCandidateToOfstdGreen } from './ofstdReceiptModel.mjs';
import { repoRoot, validateTargetIndexDocument } from './inventoryModel.mjs';
import {
  TARGET_READBACK_SCHEMA,
  readCanonicalTargetReadback,
  summarizeGeneratedCoreAnchors,
} from './targetReadbackModel.mjs';
import {
  ACTIVE_UNITS,
  RESOURCE_RESULT_NULL_MUTATION_ROW_ID,
  withCandidateMaterializationFixture,
} from './candidateMaterializationTestFixture.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';

const TEMP_ROOT = resolve(process.env.OFSL_MIGRATION_TEST_DIRECTORY ?? resolve(repoRoot, 'temp', 'tests'));
assert.ok(!isAbsolute(relative(resolve(repoRoot, 'temp'), TEMP_ROOT)) && !relative(resolve(repoRoot, 'temp'), TEMP_ROOT).startsWith('..'));

test('CONTRACT_GREEN handoff 必须只接受完整且同源的 projection evidence', () => {
  withCurrentReceiptRoot((root) => {
    const receipt = readJsonFrom(root, 'reports/migrations/v2/contract-receipt.json');
    const candidate = receipt.previousManifestSnapshot;
    const transitioned = readJsonFrom(root, 'reports/migrations/v2/candidate-manifest.json');
    validateContractReceipt(receipt, { candidate, root, sourceRoot: repoRoot });
    validateContractReceipt(receipt, { candidate, root, sourceRoot: repoRoot, allowHistoricalEvidence: true });
    assert.equal(receipt.coverage.targetRowCount, buildSourceTargetExpectation().rowCount);
    for (const mutate of [
      (value) => { value.coverage.targetRowCount = 358; },
      (value) => { value.previousManifestSnapshot.currentInventory.rowCount = 356; },
      (value) => {
        value.coverage.targetRowCount = 358;
        value.previousManifestSnapshot.targetDecisions.rowCount = 358;
        value.previousManifestSnapshot.currentInventory.rowCount = 358;
      },
      (value) => { value.previousManifestSnapshot.targetDecisions.aggregateDigest = '0'.repeat(64); },
      (value) => { value.coverage.targetDecisionIndexDigest = '0'.repeat(64); },
    ]) {
      const changed = structuredClone(receipt);
      mutate(changed);
      rehashContractReceipt(changed);
      assert.throws(() => validateContractReceipt(changed, { root, sourceRoot: repoRoot }), /target (?:rowCount|rows|index)/u,
        '重算snapshot/coverage/receipt摘要不得放行非Source exact-set');
    }
    validateCandidateManifest(transitioned);
    validateContractTransition({ candidate: transitioned, receipt, root, sourceRoot: repoRoot });
    assert.equal(transitioned.status, 'contract-green');
    assert.equal(transitioned.semanticCoreEvidence, null);
    assert.equal(transitioned.receiptCoverageDigestMap.contract, receipt.coverageDigest);
    assert.deepEqual(receipt.previousManifestSnapshot, candidate);
  });
});

test('CONTRACT_GREEN 历史351行只按原canonical集合读取且拒绝重签未知目标集合', () => {
  const historical = readJson('reports/migrations/v2/contract-receipt.json');
  assert.equal(historical.coverage.targetRowCount, 351);
  assert.doesNotThrow(() => validateContractReceipt(historical, { sourceRoot: repoRoot, allowHistoricalEvidence: true }));
  assert.throws(() => validateContractReceipt(historical, { sourceRoot: repoRoot }), /target rowCount/u,
    '未显式启用历史模式时不得继承历史351行集合');
  for (const mutate of [
    (value) => {
      value.coverage.targetRowCount = 358;
      value.previousManifestSnapshot.targetDecisions.rowCount = 358;
      value.previousManifestSnapshot.currentInventory.rowCount = 358;
    },
    (value) => { value.previousManifestSnapshot.targetDecisions.aggregateDigest = '0'.repeat(64); },
    (value) => {
      value.previousManifestSnapshot.targetDecisions.indexDigest = '0'.repeat(64);
      value.coverage.targetDecisionIndexDigest = '0'.repeat(64);
    },
  ]) {
    const changed = structuredClone(historical);
    mutate(changed);
    rehashContractReceipt(changed);
    assert.throws(() => validateContractReceipt(changed, { sourceRoot: repoRoot, allowHistoricalEvidence: true }),
      /target (?:rowCount|rows|index)/u);
  }
});

function rehashContractReceipt(receipt) {
  const snapshot = receipt.previousManifestSnapshot;
  snapshot.manifestDigest = sha256OfCanonicalJson(withoutField(snapshot, 'manifestDigest'));
  receipt.previousManifestDigest = snapshot.manifestDigest;
  receipt.candidateManifest.manifestDigest = snapshot.manifestDigest;
  receipt.coverageDigest = sha256OfCanonicalJson(receipt.coverage);
  receipt.receiptDigest = sha256OfCanonicalJson(withoutField(receipt, 'receiptDigest'));
}

test('CONTRACT_GREEN handoff 对缺失、陈旧、篡改或越阶段 evidence fail-closed', () => {
  withCurrentReceiptRoot((root) => {
  const candidate = pendingCandidate(root);
  const inputs = currentInputs(root);
  const receipt = createContractReceipt({ candidate, ...inputs, testEvidence: readCanonicalContractTestEvidence(), sourceRoot: repoRoot });
  const semanticMutation = structuredClone(inputs.readback);
  semanticMutation.rows = structuredClone(inputs.readbackRows);
  const reviewedMethod = inputs.targetRows.find((target) => target.status === 'decision-reviewed'
    && target.kind === 'method'
    && semanticMutation.rows.some((row) => row.rowId === target.rowId && row.publicMethod !== null));
  assert.ok(reviewedMethod, '当前351行中必须存在已决策且公开的 method readback');
  const reviewedReadback = semanticMutation.rows.find((row) => row.rowId === reviewedMethod.rowId);
  assert.ok(reviewedReadback, `缺少已决策 method 的 readback：${reviewedMethod.rowId}`);
  const originalPublicMethod = reviewedReadback.publicMethod;
  reviewedReadback.publicMethod = 'wrongMethod';
  assert.equal(reviewedReadback.publicMethod, 'wrongMethod', '负例必须实际篡改 publicMethod');
  const mutatedReadback = materializeMutatedReadback(semanticMutation.rows, { sourceRoot: root });
  const stale206 = structuredClone(readCanonicalContractTestEvidence());
  stale206.records[0].count = 206;
  const nonzeroEvidence = structuredClone(readCanonicalContractTestEvidence());
  nonzeroEvidence.records[2].exitCode = 1;
  const staleCiProof = structuredClone(readCanonicalContractTestEvidence());
  staleCiProof.ciProof.afterHash = `sha256:${'0'.repeat(64)}`;
  const tamperedPredecessor = structuredClone(receipt);
  tamperedPredecessor.previousManifestSnapshot.sourceTreeDigest = '0'.repeat(64);
  tamperedPredecessor.previousManifestSnapshot.manifestDigest = sha256OfCanonicalJson(withoutField(
    tamperedPredecessor.previousManifestSnapshot,
    'manifestDigest',
  ));
  tamperedPredecessor.receiptDigest = sha256OfCanonicalJson(withoutField(tamperedPredecessor, 'receiptDigest'));
  const cases = [
    {
      id: 'missing-artifact-digest',
      call: () => createContractReceipt({
        candidate: { ...candidate, generatorArtifacts: { ...candidate.generatorArtifacts, indexDigest: null } },
        ...inputs,
        testEvidence: readCanonicalContractTestEvidence(),
        sourceRoot: repoRoot,
      }),
    },
    {
      id: 'stale206-current22-mismatch',
      call: () => createContractReceipt({ candidate, ...inputs, testEvidence: withEvidenceDigest(stale206) }),
    },
    {
      id: 'current-ci-fast-nonzero',
      call: () => createContractReceipt({ candidate, ...inputs, testEvidence: withEvidenceDigest(nonzeroEvidence) }),
    },
    {
      id: 'missing-canonical-evidence',
      call: () => createContractReceipt({ candidate, ...inputs, testEvidence: null }),
    },
    {
      id: 'ci-proof-stale-pointer',
      call: () => createContractReceipt({ candidate, ...inputs, testEvidence: withEvidenceDigest(staleCiProof) }),
    },
    {
      id: 'case-row-count-or-graph-mutation',
      call: () => createContractReceipt({
        candidate,
        ...inputs,
        cases: { ...inputs.cases, caseRowCount: inputs.cases.caseRowCount - 1 },
        testEvidence: readCanonicalContractTestEvidence(),
      }),
    },
    {
      id: 'semantic-readback-mutation',
      call: () => createContractReceipt({
        candidate,
        ...inputs,
        readback: mutatedReadback.index,
        root: mutatedReadback.root,
        testEvidence: readCanonicalContractTestEvidence(),
      }),
      assertError: (error) => {
        assert.equal(error?.code, 'ERR_ASSERTION', 'readback 语义突变必须保留断言错误码');
        assert.match(error.message,
          new RegExp(`^target readback publicMethod 漂移：${escapeRegExp(reviewedMethod.rowId)}`),
          'readback 语义突变必须以 publicMethod 字段和 rowId 开头');
        assert.equal(error.actual, 'wrongMethod', 'readback 语义突变必须保留错误实际值');
        assert.equal(error.expected, originalPublicMethod, 'readback 语义突变必须保留机械选中的原值');
        return true;
      },
    },
    {
      id: 'tampered-predecessor-snapshot',
      call: () => validateContractReceipt(tamperedPredecessor, { candidate, root, sourceRoot: repoRoot }),
    },
    {
      id: 'semantic-core-evidence-too-early',
      call: () => createContractReceipt({
        candidate: { ...candidate, semanticCoreEvidence: { status: 'pass' } },
        ...inputs,
        testEvidence: readCanonicalContractTestEvidence(),
        sourceRoot: repoRoot,
      }),
    },
  ];
  try {
    for (const item of cases) assert.throws(item.call, item.assertError ?? Error, item.id);
  } finally {
    removeTemporaryRoot(mutatedReadback.root);
  }
  });
});

test('完整 r2 receipt 仅同证据只读幂等，变化输入与 legacy flag 均拒绝', () => {
  withCurrentReceiptRoot((root) => {
    const manifestPath = resolve(root, 'reports/migrations/v2/candidate-manifest.json');
    const receiptPath = resolve(root, 'reports/migrations/v2/contract-receipt.json');
    const before = {
      manifest: readFileSync(manifestPath, 'utf8'),
      manifestMtime: statSync(manifestPath).mtimeMs,
      receipt: readFileSync(receiptPath, 'utf8'),
      receiptMtime: statSync(receiptPath).mtimeMs,
    };
    const materialized = materializeContractReceipt({ root, sourceRoot: repoRoot });
    assert.equal(materialized.alreadyCurrent, true, '同证据 r2 必须只读返回 alreadyCurrent');
    assert.equal(readFileSync(manifestPath, 'utf8'), before.manifest, '同证据 r2 不得重写 manifest');
    assert.equal(statSync(manifestPath).mtimeMs, before.manifestMtime, '同证据 r2 不得改变 manifest mtime');
    assert.equal(readFileSync(receiptPath, 'utf8'), before.receipt, '同证据 r2 不得重写 receipt');
    assert.equal(statSync(receiptPath).mtimeMs, before.receiptMtime, '同证据 r2 不得改变 receipt mtime');

    const currentManifest = JSON.parse(before.manifest);
    const existingReceipt = JSON.parse(before.receipt);
    const staleReceipt = structuredClone(existingReceipt);
    staleReceipt.testEvidence.recordDigest = '0'.repeat(64);
    assert.throws(() => inspectContractTransition({
      root,
      sourceRoot: repoRoot,
      currentManifest,
      pendingCandidate: existingReceipt.previousManifestSnapshot,
      replacementReceipt: staleReceipt,
    }), /evidence\/digest\/source 已变化/, '已完整 r2 的陈旧 evidence 必须 fail-closed');
    assert.throws(() => inspectContractTransition({
      root,
      sourceRoot: repoRoot,
      currentManifest,
      pendingCandidate: existingReceipt.previousManifestSnapshot,
      replacementReceipt: existingReceipt,
      repairLegacy: true,
    }), /完整 r2 receipt 不接受 legacy repair 参数/, '完整 r2 不得接受 legacy repair flag');
  }, { omitDist: true });
});

test('protected-input change 只能显式使完整 r2 回到新 r1 链', () => {
  withCurrentReceiptRoot((root) => {
    assert.throws(() => inspectCandidateMaterializationStart({ root, sourceRoot: repoRoot,
      currentGenerationRunId: '1'.repeat(64), restartReason: null,
      failedParentRoot: resolve(root, 'missing-failed-parent') }), /failed|父候选|ENOENT/u,
    'failed 父输入不得静默降级成现有 protected-input restart');
    const currentManifest = readJsonFrom(root, 'reports/migrations/v2/candidate-manifest.json');
    const currentReceipt = readJsonFrom(root, 'reports/migrations/v2/contract-receipt.json');
    assert.throws(() => prepareProtectedInputCandidateRestart({
      root,
      sourceRoot: repoRoot,
      currentManifest,
      currentGenerationRunId: '1'.repeat(64),
      restartReason: null,
    }), /必须显式声明 protected-input-change/);
    const transition = prepareProtectedInputCandidateRestart({
      root,
      sourceRoot: repoRoot,
      currentManifest,
      currentGenerationRunId: '1'.repeat(64),
      restartReason: 'protected-input-change',
    });
    assert.equal(transition.kind, 'protected-input-restart');
    assert.equal(transition.parentManifestDigest, currentManifest.manifestDigest);
    assert.match(transition.supersededReceiptPath, new RegExp(`${escapeRegExp(currentManifest.manifestDigest)}$`));
    const changedEvidenceDigest = `${currentReceipt.testEvidence.recordDigest.startsWith('0') ? '1' : '0'}${currentReceipt.testEvidence.recordDigest.slice(1)}`;
    const evidenceTransition = prepareProtectedInputCandidateRestart({
      root,
      sourceRoot: repoRoot,
      currentManifest,
      currentGenerationRunId: currentManifest.generationRunId,
      currentContractTestEvidenceDigest: changedEvidenceDigest,
      restartReason: 'protected-input-change',
    });
    assert.equal(evidenceTransition.kind, 'protected-input-restart',
      '受管 acceptance/test evidence 漂移必须独立触发新 r1');
    assert.throws(() => prepareProtectedInputCandidateRestart({
      root,
      sourceRoot: repoRoot,
      currentManifest,
      currentGenerationRunId: currentManifest.generationRunId,
      currentContractTestEvidenceDigest: currentReceipt.testEvidence.recordDigest,
      restartReason: 'protected-input-change',
    }), /新的 Generator run 或 canonical test evidence digest/, '无受保护输入变化不得重启');
  });
});

test('protected-input change 必须允许完整 OFSTD r3 归档整条收据链并回到新 r1', () => {
  withCurrentReceiptRoot((root) => {
    const historical = readJson('reports/migrations/v2/ofstd-receipt.json');
    const contractReceipt = readJsonFrom(root, 'reports/migrations/v2/contract-receipt.json');
    const contractCandidate = readJsonFrom(root, 'reports/migrations/v2/candidate-manifest.json');
    // 仅模型归档测试使用合成摘要与性能，不代表新R3执行证据。
    const modelDigest = (stage) => sha256OfCanonicalJson({ receiptModelOnly: true, stage });
    const ofstdReceipt = createOfstdReceipt({
      root,
      sourceRoot: repoRoot,
      candidate: contractCandidate,
      contractReceipt,
      evidence: {
        schemaVersion: 'ofsl-ofstd-green-evidence-v1',
        migrationRunId: contractCandidate.migrationRunId,
        sourceCoverage: historical.coverage.sourceCoverage,
        wave1: { ...historical.subReceipts.wave1, resultDigest: modelDigest('wave1') },
        wave2: { ...historical.subReceipts.wave2, resultDigest: modelDigest('wave2') },
        aggregate: { ...historical.aggregateEvidence, resultDigest: modelDigest('aggregate') },
        bindings: { ...historical.bindingEvidence, resultDigest: modelDigest('bindings') },
        performance: {
          totalDurationMs: 1,
          stageDurationsMs: { wave1: 1, wave2: 0, aggregate: 0, bindings: 0 },
          stageModes: { wave1: 'executed', wave2: 'executed', aggregate: 'executed', bindings: 'executed' },
        },
      },
    });
    const currentManifest = transitionCandidateToOfstdGreen({
      candidate: contractCandidate,
      receipt: ofstdReceipt,
    });
    writeJson(root, 'reports/migrations/v2/candidate-manifest.json', currentManifest);
    writeJson(root, 'reports/migrations/v2/contract-receipt.json', contractReceipt);
    writeJson(root, 'reports/migrations/v2/ofstd-receipt.json', ofstdReceipt);
    const observations = readJsonFrom(root, 'reports/migrations/v2/generator-observation.json');
    const changedGenerationRunId = `${observations.generationRunId.startsWith('0') ? '1' : '0'}${observations.generationRunId.slice(1)}`;
    const transition = prepareProtectedInputCandidateRestart({
      root,
      sourceRoot: repoRoot,
      currentManifest,
      currentGenerationRunId: changedGenerationRunId,
      restartReason: 'protected-input-change',
    });
    assert.equal(transition.kind, 'protected-input-restart');
    assert.equal(transition.parentManifestDigest, currentManifest.manifestDigest);
    assert.match(transition.supersededReceiptPath, new RegExp(`${escapeRegExp(currentManifest.manifestDigest)}$`));
    assert.match(transition.supersededOfstdReceiptPath, new RegExp(`${escapeRegExp(currentManifest.manifestDigest)}$`));
  });
});

test('current-r2 只读复核 case 全集，evidence/source 漂移在任何写盘前 fail-closed', () => {
  const mutations = [
    {
      id: 'artifact-digest-drift',
      apply(root) {
        const indexPath = 'reports/migrations/v2/generator-artifacts.json';
        const index = readJsonFrom(root, indexPath);
        index.generationRunId = '0'.repeat(64);
        writeJson(root, indexPath, index);
      },
    },
    {
      id: 'source-observation-drift',
      apply(root) {
        restoreSourceObservation(root, RESOURCE_RESULT_NULL_MUTATION_ROW_ID);
      },
    },
  ];
  for (const mutation of mutations) withCurrentReceiptRoot((root) => {
    assert.equal(existsSync(resolve(root, 'dist')), false, 'fresh current-r2 report 验证不得依赖 ignored dist');
    const before = snapshotContractFiles(root);
    mutation.apply(root);
    assert.throws(() => materializeContractReceipt({ root, sourceRoot: repoRoot }), Error, `${mutation.id} 必须 fail-closed`);
    assertContractFilesUnchanged(root, before, mutation.id);
  }, { omitDist: true });
  withCurrentReceiptRoot((root) => {
    const before = snapshotContractFiles(root);
    const materialized = materializeContractReceipt({ root, sourceRoot: repoRoot });
    assert.equal(materialized.alreadyCurrent, true, 'fresh current-r2 必须只读返回 alreadyCurrent');
    assertContractFilesUnchanged(root, before, 'same-evidence');
  }, { omitDist: true });
});

test('legacy r2 仅显式一次 repair，缺省与二次 flag 均拒绝', () => {
  withCurrentReceiptRoot((root) => {
    const completeReceipt = readJsonFrom(root, 'reports/migrations/v2/contract-receipt.json');
    const pendingCandidate = completeReceipt.previousManifestSnapshot;
    const currentManifest = readJsonFrom(root, 'reports/migrations/v2/candidate-manifest.json');
    writeJson(root, 'reports/migrations/v2/contract-receipt.json', { schemaVersion: 'ofsl-v2-contract-receipt-1' });
    assert.throws(() => inspectContractTransition({
      root,
      sourceRoot: repoRoot,
      currentManifest,
      pendingCandidate,
      replacementReceipt: completeReceipt,
    }), /仅允许显式 --repair-legacy-contract-receipt/, 'legacy r2 缺省不得写入');
    assert.equal(inspectContractTransition({
      root,
      sourceRoot: repoRoot,
      currentManifest,
      pendingCandidate,
      replacementReceipt: completeReceipt,
      repairLegacy: true,
    }).kind, 'repair-legacy', 'legacy r2 必须只允许一次显式 repair');
    writeJson(root, 'reports/migrations/v2/contract-receipt.json', completeReceipt);
    assert.throws(() => inspectContractTransition({
      root,
      sourceRoot: repoRoot,
      currentManifest,
      pendingCandidate,
      replacementReceipt: completeReceipt,
      repairLegacy: true,
    }), /完整 r2 receipt 不接受 legacy repair 参数/, 'repair 完成后不得二次使用 flag');
    writeJson(root, 'reports/migrations/v2/contract-receipt.json', {
      schemaVersion: 'ofsl-v2-contract-receipt-2',
    });
    assert.throws(() => inspectContractTransition({
      root,
      sourceRoot: repoRoot,
      currentManifest,
      pendingCandidate,
      replacementReceipt: completeReceipt,
      repairLegacy: true,
    }), /schema2 receipt 缺少 predecessor snapshot/, 'schema2 malformed 不得伪装 legacy repair');
  });
});

function currentInputs(root = repoRoot) {
  const canonicalReadback = readCanonicalTargetReadback({ root });
  const readback = canonicalReadback.document;
  const cases = readJsonFrom(root, 'reports/migrations/v2/case-allocation.json');
  return {
    artifactIndex: readJsonFrom(root, 'reports/migrations/v2/generator-artifacts.json'),
    observationIndex: readJsonFrom(root, 'reports/migrations/v2/generator-observation.json'),
    readback,
    readbackRows: canonicalReadback.rows,
    targetRows: targetRows(root),
    cases,
    caseRows: readJsonlParts(cases, root),
    root,
    sourceRoot: repoRoot,
  };
}

function restoreSourceObservation(root, sourceRowId) {
  const current = readGenerationObservationCorpus({ root });
  const source = readGenerationObservationCorpus({ root: repoRoot });
  const sourceRow = source.rows.find((row) => row.sourceRowId === sourceRowId);
  assert.ok(sourceRow, `唯一 Source observation 缺少固定行：${sourceRowId}`);
  const modules = current.index.modules.map((module) => {
    const rows = current.rows.filter((row) => row.sourceRowId.startsWith(module.module + ':'));
    const templateDigestMap = module.templateDigestMap ?? Object.fromEntries(module.templateDigestMapPaths.map((path) => [
      path, current.index.templateDigestMap[path],
    ]));
    const body = {
      schemaVersion: 'ofsl-v2-generator-observation-1',
      scope: 'source-idl-and-rendered-c-abi-only',
      module: module.module,
      idlPath: 'ofsl/idl/' + module.module + '/' + module.module + '.json',
      idlDigest: module.idlDigest,
      cAbiArtifactDigest: module.cAbiArtifactDigest,
      generatorDigestMap: current.index.generatorDigestMap,
      templateDigestMap,
      rows,
    };
    const changedRows = rows.map((row) => row.sourceRowId === sourceRowId ? sourceRow : row);
    if (changedRows.every((row, index) => row === rows[index])) {
      return { ...body, observationDigest: module.observationDigest };
    }
    return { ...body, rows: changedRows, observationDigest: sha256OfCanonicalJson({ ...body, rows: changedRows }) };
  });
  materializeGenerationObservations(modules, { root });
}

function pendingCandidate(root = repoRoot) {
  const candidate = readJsonFrom(root, 'reports/migrations/v2/candidate-manifest.json');
  if (candidate.status === 'contract-candidate-pending-core') return candidate;
  const receipt = readJsonFrom(root, 'reports/migrations/v2/contract-receipt.json');
  return receipt.previousManifestSnapshot;
}

function targetRows(root = repoRoot) {
  const index = readJsonFrom(root, 'tests/migration/v2/target-decisions.json');
  const records = index.parts.map((part) => ({
    path: part.path,
    text: readFileSync(resolve(root, 'tests/migration/v2', part.path), 'utf8'),
  }));
  return validateTargetIndexDocument(index, records);
}

function readJsonlParts(index, root = repoRoot) {
  return index.parts.flatMap((part) => readFileSync(resolve(root, part.path), 'utf8')
    .split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)));
}

function readJson(path) {
  return JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));
}

function withoutField(value, field) {
  const { [field]: _removed, ...rest } = value;
  return rest;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function materializeMutatedReadback(rows, { sourceRoot = repoRoot } = {}) {
  mkdirSync(TEMP_ROOT, { recursive: true });
  const root = mkdtempSync(resolve(TEMP_ROOT, 'contract-receipt-readback-'));
  try {
    copyGeneratorObservationCorpus(root, sourceRoot);
    const index = materializeRows(rows, {
      root,
      indexPath: 'reports/migrations/v2/target-readback.json',
      shardDirectory: 'reports/migrations/v2/target-readback',
      schemaVersion: TARGET_READBACK_SCHEMA,
      indexFields: {
        scope: 'generator-source-verified-target-readback',
        status: 'pending-core',
        generatedCoreAnchor: summarizeGeneratedCoreAnchors(rows),
      },
      digestField: 'readbackDigest',
    });
    return { index, root };
  } catch (error) {
    removeTemporaryRoot(root);
    throw error;
  }
}

function copyGeneratorObservationCorpus(root, sourceRoot) {
  const index = readJsonFrom(sourceRoot, 'reports/migrations/v2/generator-observation.json');
  const indexPath = resolve(root, 'reports/migrations/v2/generator-observation.json');
  mkdirSync(dirname(indexPath), { recursive: true });
  copyFileSync(resolve(sourceRoot, 'reports/migrations/v2/generator-observation.json'), indexPath);
  for (const module of index.modules ?? []) {
    for (const part of module.parts ?? []) {
      const destination = resolve(root, part.path);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(resolve(sourceRoot, part.path), destination);
    }
  }
}

function removeTemporaryRoot(root) {
  const relation = relative(TEMP_ROOT, root);
  assert.ok(relation && !relation.startsWith('..') && !isAbsolute(relation), `临时 readback 路径越界：${root}`);
  rmSync(root, { force: true, recursive: true });
}

function withCurrentReceiptRoot(callback, { omitDist = false } = {}) {
  withCandidateMaterializationFixture(({ root }) => {
    const materialized = materializeMigrationCandidate({ root, sourceRoot: repoRoot });
    assert.equal(materialized.candidate.status, 'contract-candidate-pending-core');
    const receipt = materializeContractReceipt({ root, sourceRoot: repoRoot });
    assert.equal(receipt.candidate.status, 'contract-green');
    if (omitDist) rmSync(resolve(root, 'dist'), { force: true, recursive: true });
    callback(root);
  }, {
    activeUnits: ACTIVE_UNITS,
    mutationRowId: RESOURCE_RESULT_NULL_MUTATION_ROW_ID,
    acceptNullMutation: true,
  });
}

function snapshotContractFiles(root) {
  const caseIndex = readJsonFrom(root, 'reports/migrations/v2/case-allocation.json');
  const paths = [
    'reports/migrations/v2/candidate-manifest.json',
    'reports/migrations/v2/contract-receipt.json',
    'reports/migrations/v2/case-allocation.json',
    ...caseIndex.parts.map((part) => part.path),
  ].sort();
  return new Map(paths.map((path) => [path, {
    bytes: readFileSync(resolve(root, path)),
    mtimeMs: statSync(resolve(root, path)).mtimeMs,
  }]));
}

function assertContractFilesUnchanged(root, before, label) {
  const after = snapshotContractFiles(root);
  assert.deepEqual([...after.keys()], [...before.keys()], `${label}: current-r2 文件集合不得变化`);
  for (const [path, snapshot] of before) {
    assert.deepEqual(after.get(path)?.bytes, snapshot.bytes, `${label}: 不得改写 ${path}`);
    assert.equal(after.get(path)?.mtimeMs, snapshot.mtimeMs, `${label}: 不得改变 ${path} mtime`);
  }
}

function readJsonFrom(root, path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}

function readTargetRowsFrom(root) {
  const index = readJsonFrom(root, 'tests/migration/v2/target-decisions.json');
  const records = index.parts.map((part) => ({
    path: part.path,
    text: readFileSync(resolve(root, 'tests/migration/v2', part.path), 'utf8'),
  }));
  return validateTargetIndexDocument(index, records);
}

function writeJson(root, path, value) {
  const output = resolve(root, path);
  mkdirSync(resolve(output, '..'), { recursive: true });
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}
