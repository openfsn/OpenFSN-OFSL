import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { materializeContractReceipt, materializeMigrationCandidate } from './candidateMaterializer.mjs';
import { withCandidateMaterializationFixture } from './candidateMaterializationTestFixture.mjs';
import { repoRoot } from './inventoryModel.mjs';
import { createOfstdReceipt, transitionCandidateToOfstdGreen } from './ofstdReceiptModel.mjs';
import { createModulesReceipt, createModulesAggregateResult, MODULES_AGGREGATE_GROUPS,
  parseModulesAggregateTap, MODULES_PROFILE_EXPECTATIONS,
  transitionCandidateToModulesGreen } from './modulesReceiptModel.mjs';
import { buildModuleDeletionAllowlist } from './moduleDeletionAllowlist.mjs';
import { buildProfileClosureEvidence } from './profileClosure.mjs';

let currentOfstdInputs;

export function currentOfstdReceiptModelInputs() {
  if (currentOfstdInputs) return structuredClone(currentOfstdInputs);
  // 仅构造当前receipt模型；冻结回执和模型计数不代表新OFSTD语义执行。
  withCandidateMaterializationFixture(({ root }) => {
    materializeMigrationCandidate({ root, sourceRoot: repoRoot });
    const contract = materializeContractReceipt({ root, sourceRoot: repoRoot });
    const historical = JSON.parse(readFileSync(resolve(repoRoot, 'reports/migrations/v2/ofstd-receipt.json'), 'utf8'));
    const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
    const activeUnits = [...registry.sdkCompositions.ofstd.contractUnits];
    const publicMethodCount = activeUnits.reduce((count, unit) => {
      const idl = JSON.parse(readFileSync(resolve(repoRoot, registry.modules[unit].idl), 'utf8'));
      return count + Object.values(idl.services?.[registry.modules[unit].sdkSurface]?.functions ?? {})
        .filter((fn) => fn.action !== 'delete').length;
    }, 0);
    const modelDigest = (stage) => sha256OfCanonicalJson({ receiptModelOnly: true, stage });
    const bindingEvidence = {
      ...historical.bindingEvidence,
      activeUnits,
      coverage: { ...historical.bindingEvidence.coverage, publicMethods: publicMethodCount },
      steps: historical.bindingEvidence.steps.map((step) => step.step === 'typed-public-surface'
        ? { ...step, stdout: step.stdout.replace(/OFSTD_BINDING_SURFACE units=\d+ methods=\d+/u,
          `OFSTD_BINDING_SURFACE units=${activeUnits.length} methods=${publicMethodCount}`) }
        : step),
    };
    const evidence = {
      schemaVersion: 'ofsl-ofstd-green-evidence-v1', migrationRunId: contract.candidate.migrationRunId,
      sourceCoverage: { pathCount: Object.keys(contract.candidate.sourceDigestMap).length,
        digest: sha256OfCanonicalJson(contract.candidate.sourceDigestMap) },
      wave1: { ...historical.subReceipts.wave1, resultDigest: modelDigest('wave1') },
      wave2: { ...historical.subReceipts.wave2, resultDigest: modelDigest('wave2') },
      aggregate: { ...historical.aggregateEvidence, resultDigest: modelDigest('aggregate') },
      // 历史回执只提供字段形状；当前模型计数来自 live registry/IDL，绝不改写历史回执或声称重新执行。
      bindings: { ...bindingEvidence, resultDigest: modelDigest('bindings') },
      performance: { totalDurationMs: 1, stageDurationsMs: { wave1: 1, wave2: 0, aggregate: 0, bindings: 0 },
        stageModes: { wave1: 'executed', wave2: 'executed', aggregate: 'executed', bindings: 'executed' } },
    };
    const ofstdReceipt = createOfstdReceipt({ candidate: contract.candidate, contractReceipt: contract.receipt,
      evidence, root, sourceRoot: repoRoot });
    currentOfstdInputs = { candidate: transitionCandidateToOfstdGreen({ candidate: contract.candidate, receipt: ofstdReceipt }),
      ofstdReceipt, contractReceipt: contract.receipt, sourceRoot: repoRoot,
      oldSurfaceNegative: JSON.parse(readFileSync(resolve(root, 'reports/migrations/v2/generator-artifacts.json'), 'utf8')).oldSurfaceNegative };
  }, { acceptNullMutation: true });
  return structuredClone(currentOfstdInputs);
}

export function modulesReceiptModelEvidence(migrationRunId, deletionAllowlist) {
  const profiles = Object.entries(MODULES_PROFILE_EXPECTATIONS).map(([profile, expected]) => {
    const body = { profile, ...expected, skippedVectorCount: 0 };
    return { ...body, resultDigest: sha256OfCanonicalJson(body) };
  });
  const aggregate = modulesAggregateModelFixture();
  return { schemaVersion: 'ofsl-modules-green-evidence-v1', migrationRunId, profiles,
    aggregate: { ...aggregate, resultDigest: sha256OfCanonicalJson(aggregate) },
    sourceCoverage: { pathCount: 1, digest: sha256OfCanonicalJson({ fixture: true }) },
    profileClosure: buildProfileClosureEvidence(), deletionAllowlistDigest: deletionAllowlist.allowlistDigest,
    deletionAllowlistEntryCount: deletionAllowlist.summary.declarationCount,
    performance: { totalDurationMs: 1, budgetMs: 120_000 } };
}

export function modulesAggregateModelFixture() {
  // 单个合成case只验证模型，不冒充当前真实suite的执行数量。
  const tap = 'TAP version 13\nok 1 - 合成模型case\n1..1\n# tests 1\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';
  return createModulesAggregateResult(Object.fromEntries(MODULES_AGGREGATE_GROUPS.map((group) =>
    [group.label, parseModulesAggregateTap(tap)])));
}

export function currentModulesReceiptModelInputs() {
  const inputs = currentOfstdReceiptModelInputs();
  const deletionAllowlist = buildModuleDeletionAllowlist();
  const evidence = modulesReceiptModelEvidence(inputs.candidate.migrationRunId, deletionAllowlist);
  const modulesReceipt = createModulesReceipt({ ...inputs, evidence, deletionAllowlist });
  return { ...inputs, candidate: transitionCandidateToModulesGreen({ candidate: inputs.candidate, receipt: modulesReceipt }),
    modulesReceipt, deletionAllowlist, profileClosure: modulesReceipt.profileClosure,
    targetDecisions: inputs.candidate.targetDecisions, toolchain: { node: process.version } };
}
