import { spawnSync } from 'node:child_process';

import {
  OFSTD_EVIDENCE_COMMANDS,
  aggregateAcceptanceEvidence,
  generatedOutputPaths,
  normalizeWorktreeStatus,
} from '../check-full-acceptance.mjs';
import {
  POST_MIGRATION_COMMANDS,
  POST_MIGRATION_VERSION,
  validatePostMigrationReport,
} from '../migration/post-migration-model.mjs';
import {
  OFSTD_V08_RECOVERY_CANDIDATE,
} from '../migration/prerequisite-model.mjs';
import {
  collectToolVersions,
  gitCommit,
  gitWorktreeStatus,
  repoRoot,
  sha256OfCanonicalJson,
  writeCanonicalJson,
} from '../../../scripts/release/lib/release-utils.mjs';
import { RECEIPT_STATUS_GO, RECEIPT_TYPES, receiptContractFailures } from '../../../scripts/release/lib/receipt-contract.mjs';
import { loadSdkTargetsRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';

export const COMPATIBILITY_REGRESSION_SCHEMA_VERSION = '1.0.0';
export const COMPATIBILITY_REGRESSION_VERSION = '1.0.0';
export const COMPATIBILITY_RECEIPT_PATH = 'temp/ofstd-release/1.0.0/evidence/compat/compatibility-regression-receipt.json';
export const HISTORICAL_V08_VERSION = '0.8.0';
export const HISTORICAL_V08_CANDIDATE = OFSTD_V08_RECOVERY_CANDIDATE;

// 只组合既有正式入口；兼容 checker 不复制 v0.8/v0.9 的内部命令集合。
export const COMPATIBILITY_COMMANDS = Object.freeze([
  {
    id: 'v0-8-full-acceptance',
    args: ['tests/ofstd/check-full-acceptance.mjs', HISTORICAL_V08_VERSION, '--against=0.8.0'],
    reportPath: 'reports/release/0.8.0/ofstd_acceptance_report.json',
  },
  {
    id: 'v0-8-independent-install',
    args: ['tests/build/check-independent-install.mjs', '--version', HISTORICAL_V08_VERSION, '--module', 'ofstd'],
    reportPath: null,
  },
  {
    id: 'v0-9-post-migration',
    args: ['tests/ofstd/migration/check-post-migration.mjs', '--run'],
    reportPath: 'reports/release/0.9.0/ofstd_post_migration_report.json',
  },
]);

const CROSS_LANGUAGE_PATHS = Object.freeze([
  'tests/ofstd/native/check-native.mjs',
  'tests/ofstd/wasm/check-wasm.mjs',
  'tests/ofstd/wasm/check-parity.mjs',
  'tests/ofstd/capi/check-capi-conformance.mjs',
  'tests/ofstd/sdk/check-sdk-runtime-matrix.mjs',
  'tests/modules/ofstd/check-matrix.mjs',
]);
const REQUIRED_POST_MIGRATION_IDS = Object.freeze(POST_MIGRATION_COMMANDS.map(({ id }) => id));
const REQUIRED_FOCUS_IDS = Object.freeze([
  'ofstd-aggregate-matrix',
  'ci-full',
  'ofstd-sanitizer',
  'ofstd-stress',
  'fresh-offline-consumer',
  'independent-install-ofstd',
  'usage-gate-live',
]);
const REQUIRED_V08_PATHS = new Set(OFSTD_EVIDENCE_COMMANDS.map(({ path }) => path));

export function commandLabel(command) {
  return `node ${command.args.join(' ')}`;
}

export function allowedOutputPathsForCommand(command) {
  const version = command.id === 'v0-9-post-migration' ? POST_MIGRATION_VERSION : HISTORICAL_V08_VERSION;
  return [
    ...generatedOutputPaths(version),
    `reports/release/${POST_MIGRATION_VERSION}/ofstd_post_migration_report.json`,
  ];
}

export function runCompatibilityCommands({
  candidateCommit = gitCommit(),
  executeProcess = spawnSync,
  readCommit = gitCommit,
  readWorktreeStatus = gitWorktreeStatus,
  blockedLaneIds = new Set(),
  blockedLaneReason = 'lane historical evidence missing',
} = {}) {
  const lanes = [];
  let halted = false;
  for (const command of COMPATIBILITY_COMMANDS) {
    if (halted) {
      const rawWorktreeStatus = readWorktreeStatus();
      lanes.push({
        id: command.id,
        command: commandLabel(command),
        status: 'not-run',
        exitCode: null,
        candidateCommit,
        observedCommit: readCommit(),
        rawWorktreeStatus,
        worktreeStatus: normalizeWorktreeStatus(rawWorktreeStatus, allowedOutputPathsForCommand(command)),
        stdout: '',
        stderr: '',
      });
      continue;
    }

    if (blockedLaneIds.has(command.id)) {
      const rawWorktreeStatus = readWorktreeStatus();
      lanes.push({
        id: command.id,
        command: commandLabel(command),
        status: 'blocked',
        exitCode: null,
        candidateCommit,
        observedCommit: readCommit(),
        rawWorktreeStatus,
        worktreeStatus: normalizeWorktreeStatus(rawWorktreeStatus, allowedOutputPathsForCommand(command)),
        stdout: '',
        stderr: blockedLaneReason,
      });
      halted = true;
      continue;
    }

    const startedAt = new Date().toISOString();
    const result = executeProcess(process.execPath, command.args, {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    const exitCode = typeof result?.status === 'number' ? result.status : null;
    const rawWorktreeStatus = readWorktreeStatus();
    const worktreeStatus = normalizeWorktreeStatus(rawWorktreeStatus, allowedOutputPathsForCommand(command));
    const status = result?.error || exitCode === null
      ? 'blocked'
      : exitCode === 0 && worktreeStatus === '' ? 'passed' : 'failed';
    const lane = {
      id: command.id,
      command: commandLabel(command),
      status,
      exitCode,
      candidateCommit,
      observedCommit: readCommit(),
      rawWorktreeStatus,
      worktreeStatus,
      startedAt,
      finishedAt: new Date().toISOString(),
      stdout: truncate(result?.stdout),
      stderr: truncate(result?.stderr ?? result?.error?.message),
    };
    lanes.push(lane);
    halted = status !== 'passed';
  }
  return lanes;
}

export function validateCompatibilityObservation(input = {}, {
  validateV08Formal = validateV08FormalAcceptance,
} = {}) {
  const reasons = [];
  const candidateCommit = input.candidateCommit;
  const currentCommit = input.currentCommit;
  const initialWorktreeStatus = input.initialWorktreeStatus;
  const worktreeStatus = input.worktreeStatus;

  if (!isRealCommit(candidateCommit)) reasons.push('compatibility candidate commit 不是完整 40 位 commit。');
  if (!isRealCommit(currentCommit)) reasons.push('compatibility current commit 不是完整 40 位 commit。');
  if (candidateCommit !== currentCommit) reasons.push(`compatibility source commit 不一致：candidate=${candidateCommit ?? 'missing'} current=${currentCommit ?? 'missing'}。`);
  if (initialWorktreeStatus !== '') reasons.push(`兼容回归初始 checkout 非 clean：${initialWorktreeStatus ?? 'unknown'}。`);
  if (worktreeStatus !== '') reasons.push(`兼容回归 checkout 非 clean：${worktreeStatus ?? 'unknown'}。`);

  validateLaneSet(input.lanes, candidateCommit, reasons);
  validateHistorical(input.historical, reasons);

  const v08 = input.reports?.v08Acceptance;
  const v09 = input.reports?.v09Migration;
  const v08Paths = validateV08Report(v08, input, candidateCommit, validateV08Formal, reasons);
  const v09Ids = validateV09Report(v09, candidateCommit, worktreeStatus, reasons);

  const missing = [];
  const v08FullAcceptance = Boolean(v08
    && v08.version === HISTORICAL_V08_VERSION
    && v08.module === 'ofstd'
    && v08.result?.status === 'GO'
    && v08.releaseGate?.status === 'passed'
    && v08.releaseGate?.exitCode === 0);
  if (!v08FullAcceptance) missing.push('v0.8 full acceptance');
  for (const path of CROSS_LANGUAGE_PATHS) {
    if (!v08Paths.has(path)) missing.push(`cross-language/${path}`);
  }
  if (!v08Paths.has('tests/ofstd/fuzz/check-fuzz.mjs')) missing.push('fuzz');
  if (!v08Paths.has('tests/ofstd/sanitizer/check-sanitizers.mjs')) missing.push('sanitizer');
  if (!v08Paths.has('tests/ofstd/stress/check-stress.mjs')) missing.push('stress');
  if (!REQUIRED_FOCUS_IDS.every((id) => v09Ids.has(id))) missing.push('v0.9 post-migration required focus');
  if (!Array.isArray(v08?.environment?.configuration?.activeTargets)
    || !v08.environment.configuration.activeTargets.includes('ts')
    || !v08.environment.configuration.activeTargets.includes('cpp_sdk')) {
    missing.push('active TS/C++ SDK targets');
  }
  if (!Array.isArray(v08?.environment?.configuration?.activeAdapters)
    || !v08.environment.configuration.activeAdapters.includes('wasm')
    || !v08.environment.configuration.activeAdapters.includes('cpp')) {
    missing.push('active WASM/C++ adapters');
  }
  if (!Array.isArray(v08?.environment?.configuration?.frozenTargets)
    || v08.environment.configuration.frozenTargets.length === 0) {
    missing.push('frozen target registry boundary');
  }
  validateFrozenTargets(v08, v09, missing);
  for (const item of missing) reasons.push(`required compatibility coverage 缺失：${item}。`);

  const coverage = {
    historicalBaseline: Boolean(input.historical?.v08Acceptance
      && input.historical.v08Acceptance.candidateCommit === HISTORICAL_V08_CANDIDATE
      && input.historical?.artifactManifest?.gitCommit === HISTORICAL_V08_CANDIDATE
      && input.historical?.consumerManifest),
    v08FullAcceptance,
    v08EvidenceCount: v08?.evidence?.length ?? 0,
    v09Migration: Boolean(v09 && v09Ids.size === REQUIRED_POST_MIGRATION_IDS.length),
    v09CommandCount: v09?.commands?.length ?? 0,
    activeTsWasmCpp: missing.includes('active TS/C++ SDK targets') === false
      && missing.includes('active WASM/C++ adapters') === false,
    fuzz: v08Paths.has('tests/ofstd/fuzz/check-fuzz.mjs'),
    sanitizer: v08Paths.has('tests/ofstd/sanitizer/check-sanitizers.mjs') && v09Ids.has('ofstd-sanitizer'),
    stress: v08Paths.has('tests/ofstd/stress/check-stress.mjs') && v09Ids.has('ofstd-stress'),
    fullCi: v09Ids.has('ci-full'),
    frozenTargetsNotStarted: missing.includes('frozen target registry boundary') === false
      && missing.includes('frozen target default-start negative evidence') === false,
    crossLanguage: CROSS_LANGUAGE_PATHS.every((path) => v08Paths.has(path)),
    missing,
  };
  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    candidateCommit,
    currentCommit,
    worktreeStatus,
    coverage,
    claimCeiling: reasons.length === 0
      ? '仅可声明 compatibility-regression formal evidence 在同一 clean source commit 通过；不得由此单独声明 Plan0033/V1 technical GO。'
      : '仅可声明 compatibility-regression NO-GO；不得把 focused model GREEN、历史 receipt 或脚本存在升级为正式回归通过。',
  };
}

export function validateCompatibilityEvidence(input = {}, options = {}) {
  return validateCompatibilityObservation(input, options);
}

export function createCompatibilityReceipt(input = {}) {
  const result = input.result ?? validateCompatibilityObservation(input);
  const observation = {
    candidateCommit: input.candidateCommit,
    currentCommit: input.currentCommit,
    initialWorktreeStatus: input.initialWorktreeStatus,
    worktreeStatus: input.worktreeStatus,
    lanes: input.lanes,
    historical: input.historical,
    reports: input.reports,
  };
  const payload = {
    receiptType: RECEIPT_TYPES.compatibility,
    status: result.status === 'GO' ? RECEIPT_STATUS_GO : 'NO-GO',
    laneStatus: 'COMPATIBILITY_REGRESSION_RECEIPT',
    schemaVersion: COMPATIBILITY_REGRESSION_SCHEMA_VERSION,
    module: 'ofstd',
    version: COMPATIBILITY_REGRESSION_VERSION,
    candidateCommit: input.candidateCommit,
    currentCommit: input.currentCommit,
    initialWorktreeStatus: input.initialWorktreeStatus,
    worktreeStatus: input.worktreeStatus,
    historical: historicalReceiptSummary(input.historical),
    observation,
    coverage: result.coverage,
    result,
    toolVersions: input.toolVersions ?? collectToolVersions(),
  };
  return {
    ...payload,
    receiptDigest: sha256OfCanonicalJson(payload),
  };
}

export function validateCompatibilityReceipt(receipt, {
  currentCommit = gitCommit(),
  liveWorktreeStatus = gitWorktreeStatus(),
  observation = receipt?.observation,
  validateV08Formal = validateV08FormalAcceptance,
} = {}) {
  const reasons = [];
  reasons.push(...receiptContractFailures(receipt, { type: RECEIPT_TYPES.compatibility, commit: currentCommit }));
  if (!receipt) reasons.push(`compatibility receipt 缺失：${COMPATIBILITY_RECEIPT_PATH}。`);
  if (receipt?.schemaVersion !== COMPATIBILITY_REGRESSION_SCHEMA_VERSION) reasons.push('compatibility receipt schemaVersion 无效。');
  if (receipt?.module !== 'ofstd') reasons.push('compatibility receipt 未绑定 module=ofstd。');
  if (receipt?.version !== COMPATIBILITY_REGRESSION_VERSION) reasons.push('compatibility receipt version 无效。');
  const { receiptDigest, ...payload } = receipt ?? {};
  if (!receiptDigest || receiptDigest !== sha256OfCanonicalJson(payload)) reasons.push('compatibility receipt digest 摘要校验失败。');
  if (!isRealCommit(receipt?.candidateCommit)) reasons.push('compatibility receipt candidateCommit 无效。');
  if (receipt?.candidateCommit !== currentCommit) reasons.push(`compatibility receipt commit 与当前 source 不一致：${receipt?.candidateCommit ?? 'missing'} != ${currentCommit ?? 'missing'}。`);
  if (liveWorktreeStatus !== '') reasons.push(`readback checkout 非 clean：${liveWorktreeStatus ?? 'unknown'}。`);
  if (receipt?.worktreeStatus !== '') reasons.push(`receipt 记录的 worktreeStatus 非 clean：${receipt?.worktreeStatus ?? 'missing'}。`);
  if (Object.hasOwn(receipt ?? {}, 'lanes')
    && JSON.stringify(receipt.lanes) !== JSON.stringify(observation?.lanes)) {
    reasons.push('compatibility receipt 顶层 lanes 与 observation.lanes 不一致。');
  }
  if (!['GO', 'NO-GO'].includes(receipt?.result?.status)) reasons.push('compatibility receipt result.status 无效。');
  if (receipt?.result?.status !== 'GO') reasons.push(...(receipt?.result?.reasons ?? ['compatibility receipt 记录 NO-GO。']));
  if (!observation) {
    reasons.push('compatibility receipt observation 缺失，不能重新执行完整 validator。');
  } else {
    const expectedHistorical = historicalReceiptSummary(observation.historical);
    if (JSON.stringify(receipt?.historical) !== JSON.stringify(expectedHistorical)) reasons.push('compatibility receipt historical summary 与 observation 重算值不一致。');
    const revalidated = validateCompatibilityObservation({
      ...observation,
      currentCommit,
      worktreeStatus: liveWorktreeStatus,
    }, { validateV08Formal });
    if (revalidated.status !== 'GO') reasons.push(...revalidated.reasons);
    if (receipt?.result && JSON.stringify(receipt.result) !== JSON.stringify(revalidated)) reasons.push('compatibility receipt result 与重新计算 observation 不一致。');
  }
  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    candidateCommit: receipt?.candidateCommit,
    currentCommit,
    worktreeStatus: liveWorktreeStatus,
    coverage: receipt?.coverage ?? null,
    claimCeiling: 'readback 只证明 receipt 可离线复核；不扩展为 V1 technical GO。',
  };
}

function historicalReceiptSummary(historical = {}) {
  return {
    v08CandidateCommit: historical.v08Acceptance?.candidateCommit ?? null,
    v08ArtifactCommit: historical.artifactManifest?.gitCommit ?? null,
    v08ArchiveCommit: historical.source?.archiveCommit ?? null,
    v08ConsumerManifest: Boolean(historical.consumerManifest),
    v08ConsumerManifestPath: historical.source?.consumerManifestPath ?? null,
    v08ArtifactManifestPath: historical.source?.artifactManifestPath ?? null,
    v08ArtifactManifestDigest: historical.artifactManifest ? sha256OfCanonicalJson(historical.artifactManifest) : null,
    v08ConsumerManifestDigest: historical.consumerManifest ? sha256OfCanonicalJson(historical.consumerManifest) : null,
    consumerArtifactDigests: historical.consumerEvidence?.artifacts ?? [],
  };
}

export function writeCompatibilityReceipt(receipt, writeJson = writeCanonicalJson) {
  return writeJson(COMPATIBILITY_RECEIPT_PATH, receipt);
}

function validateLaneSet(lanes, candidateCommit, reasons) {
  if (!Array.isArray(lanes)) {
    reasons.push('compatibility lane 集合缺失。');
    return;
  }
  const seen = new Set();
  for (const [index, lane] of lanes.entries()) {
    const expected = COMPATIBILITY_COMMANDS[index];
    if (!expected || lane?.id !== expected.id) {
      reasons.push(`compatibility lane 顺序或 lane 缺失：index=${index} expected=${expected?.id ?? 'none'} actual=${lane?.id ?? 'missing'}。`);
      continue;
    }
    if (seen.has(lane.id)) reasons.push(`compatibility lane 重复：${lane.id}。`);
    seen.add(lane.id);
    if (lane.command !== commandLabel(expected)) reasons.push(`compatibility lane command 漂移：${lane.id}。`);
    if (lane.status !== 'passed' || lane.exitCode !== 0) reasons.push(`required compatibility lane 未通过：${lane.id} status=${lane.status ?? 'missing'} exitCode=${lane.exitCode ?? 'null'}。`);
    if (lane.candidateCommit !== candidateCommit || lane.observedCommit !== candidateCommit) reasons.push(`compatibility lane commit 漂移：${lane.id}。`);
    if (lane.worktreeStatus !== '') reasons.push(`compatibility lane 存在非受控 dirty：${lane.id} ${lane.worktreeStatus}。`);
  }
  for (const expected of COMPATIBILITY_COMMANDS) {
    if (!seen.has(expected.id)) reasons.push(`compatibility lane 缺失：${expected.id}。`);
  }
}

function validateHistorical(historical, reasons) {
  if (historical?.source?.candidateCommit !== HISTORICAL_V08_CANDIDATE) reasons.push('历史 v0.8 evidence source 未绑定 source candidate commit。');
  if (!isRealCommit(historical?.source?.archiveCommit)) reasons.push('历史 v0.8 evidence 未绑定明确 archive tree commit。');
  if (historical?.source?.acceptancePath !== 'reports/release/0.8.0/ofstd_acceptance_report.json') reasons.push('历史 v0.8 acceptance path 未绑定 archive-tree version-scoped path。');
  if (historical?.source?.artifactManifestPath !== 'reports/release/0.8.0/artifact_manifest.json') reasons.push('历史 v0.8 artifact manifest path 未绑定 archive-tree version-scoped path。');
  if (!historical?.source?.consumerManifestPath) reasons.push('历史 v0.8 consumer manifest 未从 archive tree 归档读取。');
  const acceptance = historical?.v08Acceptance;
  if (acceptance?.version !== HISTORICAL_V08_VERSION || acceptance?.module !== 'ofstd') reasons.push('历史 v0.8 acceptance receipt 版本或 module 无效。');
  if (acceptance?.candidateCommit !== HISTORICAL_V08_CANDIDATE) reasons.push(`历史 v0.8 合法候选不匹配：${acceptance?.candidateCommit ?? 'missing'}。`);
  if (acceptance?.result?.status !== 'GO' || acceptance?.releaseGate?.status !== 'passed' || acceptance?.releaseGate?.exitCode !== 0) reasons.push('历史 v0.8 receipt 不是 GO 或 release gate 未通过。');
  const manifest = historical?.artifactManifest;
  if (manifest?.version !== HISTORICAL_V08_VERSION || manifest?.gitCommit !== HISTORICAL_V08_CANDIDATE || !Array.isArray(manifest?.artifacts) || manifest.artifacts.length === 0) reasons.push('历史 v0.8 artifact manifest 缺失、旧或未绑定合法候选。');
  validateHistoricalArtifactBytes(manifest, historical?.artifactEvidence, historical?.source, reasons);
  if (historical?.consumerManifest?.schemaVersion !== 'ofsl-consumer-manifest@1' || !Array.isArray(historical?.consumerManifest?.modules) || historical.consumerManifest.modules.length === 0) reasons.push('历史 v0.8 consumer manifest 缺失或无 modules。');
  if (historical?.consumerEvidence?.command !== 'node tests/build/check-independent-install.mjs --version 0.8.0 --module ofstd') reasons.push('历史 v0.8 consumer smoke command 未绑定唯一 independent-install authority。');
  if (historical?.consumerEvidence?.commit !== historical?.source?.archiveCommit) reasons.push('历史 v0.8 consumer smoke 未绑定 archive tree commit。');
  if (historical?.consumerEvidence?.sourceCandidateCommit !== HISTORICAL_V08_CANDIDATE) reasons.push('历史 v0.8 consumer smoke 未声明 source candidate commit。');
  if (!Array.isArray(historical?.consumerEvidence?.artifacts) || historical.consumerEvidence.artifacts.length === 0) reasons.push('历史 v0.8 consumer materialized package artifact digest 缺失。');
  if (historical?.consumerEvidence?.status !== 'ready') reasons.push('历史 v0.8 consumer materialized package 不可用，archive/independent-install 将被阻塞。');
  if (!historical?.consumerManifest?.packages?.every((pkg) => pkg?.version === HISTORICAL_V08_VERSION && pkg?.artifact?.path?.includes(`-${HISTORICAL_V08_VERSION}.tgz`))) reasons.push('历史 v0.8 consumer manifest 未精确绑定 v0.8.0 materialized package。');
  validateHistoricalConsumerArtifacts(manifest, historical?.consumerManifest, historical?.consumerEvidence, reasons);
}

function validateHistoricalArtifactBytes(manifest, evidence, source, reasons) {
  const byPath = new Map((evidence ?? []).map((item) => [item?.path, item]));
  for (const artifact of manifest?.artifacts ?? []) {
    const observed = byPath.get(artifact?.path);
    if (!observed?.exists) {
      reasons.push(`历史 v0.8 archive artifact 缺失：${artifact?.path ?? 'missing'}。`);
      continue;
    }
    if (observed.source !== 'archive-tree'
      || observed.sourceCandidateCommit !== HISTORICAL_V08_CANDIDATE
      || observed.archiveCommit !== source?.archiveCommit) {
      reasons.push(`历史 v0.8 artifact 未来自明确 archive tree：${artifact?.path ?? 'missing'}。`);
    }
    if (observed.sha256 !== artifact.sha256 || observed.sizeBytes !== artifact.sizeBytes) {
      reasons.push(`历史 v0.8 archive artifact digest/size 不匹配：${artifact?.path ?? 'missing'}。`);
    }
  }
}

function validateHistoricalConsumerArtifacts(manifest, consumerManifest, consumerEvidence, reasons) {
  const manifestByPath = new Map((manifest?.artifacts ?? []).map((item) => [item?.path, item]));
  const observedByPath = new Map((consumerEvidence?.artifacts ?? []).map((item) => [item?.path, item]));
  for (const pkg of consumerManifest?.packages ?? []) {
    const path = pkg?.artifact?.path;
    const observed = observedByPath.get(path);
    const manifestArtifact = manifestByPath.get(path);
    if (!path || !manifestArtifact || !observed?.exists) {
      reasons.push(`历史 v0.8 consumer package artifact 未在 archive artifact manifest/bytes 中闭合：${path ?? 'missing'}。`);
      continue;
    }
    if (observed.source !== 'archive-tree' || observed.sourceCandidateCommit !== HISTORICAL_V08_CANDIDATE || observed.archiveCommit !== consumerEvidence?.commit) {
      reasons.push(`历史 v0.8 consumer package 未来自声明的 archive tree：${path}。`);
    }
    if ((pkg.artifact.sha256 !== undefined && observed.sha256 !== pkg.artifact.sha256)
      || (pkg.artifact.sizeBytes !== undefined && observed.sizeBytes !== pkg.artifact.sizeBytes)) {
      reasons.push(`历史 v0.8 consumer package 声明与 archive bytes 不匹配：${path}。`);
    }
    if (manifestArtifact.sha256 !== observed.sha256 || manifestArtifact.sizeBytes !== observed.sizeBytes) {
      reasons.push(`历史 v0.8 consumer package 与 archive artifact manifest digest/size 不匹配：${path}。`);
    }
  }
}

function validateV08Report(report, input, candidateCommit, validateV08Formal, reasons) {
  const paths = new Set();
  if (!report || report.version !== HISTORICAL_V08_VERSION || report.module !== 'ofstd') {
    reasons.push('当前 v0.8 full acceptance report 缺失或版本/module 无效。');
    return paths;
  }
  if (report.baseline !== HISTORICAL_V08_VERSION) reasons.push('当前 v0.8 full acceptance 未绑定上一合法 baseline。');
  if (report.candidateCommit !== candidateCommit || report.environment?.worktreeStatus !== '' || report.manifest?.gitCommit !== candidateCommit) reasons.push('当前 v0.8 full acceptance report 未绑定 clean source commit。');
  if (report.result?.status !== 'GO' || report.releaseGate?.status !== 'passed' || report.releaseGate?.exitCode !== 0) reasons.push('当前 v0.8 full acceptance 未通过或未实跑 release gate。');
  const formalResult = validateV08Formal({ report, input, candidateCommit });
  if (formalResult?.status !== 'GO') reasons.push(`当前 v0.8 完整 formal validator=${formalResult?.status ?? 'not-run'}：${(formalResult?.reasons ?? []).join(' | ')}`);
  for (const item of report.evidence ?? []) {
    paths.add(item?.path);
  }
  for (const expected of OFSTD_EVIDENCE_COMMANDS) {
    if (!paths.has(expected.path)) reasons.push(`当前 v0.8 evidence 缺失：${expected.path}。`);
  }
  return paths;
}

function validateV09Report(report, candidateCommit, worktreeStatus, reasons) {
  const ids = new Set();
  if (!report || report.version !== POST_MIGRATION_VERSION || report.module !== 'ofstd') {
    reasons.push('当前 v0.9 post-migration report 缺失或版本/module 无效。');
    return ids;
  }
  const postResult = validatePostMigrationReport(report, { currentCommit: candidateCommit, liveWorktreeStatus: worktreeStatus });
  if (postResult.status !== 'GO') reasons.push(`当前 v0.9 完整 post-migration validator=${postResult.status}：${postResult.reasons.join(' | ')}`);
  for (const item of report.commands ?? []) ids.add(item?.id);
  for (const id of REQUIRED_POST_MIGRATION_IDS) if (!ids.has(id)) reasons.push(`当前 v0.9 command 缺失：${id}。`);
  return ids;
}

function validateV08FormalAcceptance({ report, input, candidateCommit }) {
  const artifactManifest = input.reports?.v08ArtifactManifest;
  const auditReport = input.reports?.v08AuditReport;
  const consumerManifest = input.reports?.v08ConsumerManifest;
  if (!artifactManifest || !auditReport || !consumerManifest) return { status: 'NO-GO', reasons: ['v0.8 artifact/audit/consumer inputs missing'] };
  return aggregateAcceptanceEvidence({
    version: HISTORICAL_V08_VERSION,
    candidateCommit,
    currentCommit: input.currentCommit,
    worktreeStatus: input.worktreeStatus,
    evidence: report.evidence,
    manifest: { ...artifactManifest, consumerManifest },
    auditReport,
    releaseGate: report.releaseGate,
    configuration: report.environment?.configuration,
    toolVersions: report.environment?.toolVersions ?? {},
  });
}

function validateFrozenTargets(v08, v09, missing) {
  let expected;
  try {
    expected = loadSdkTargetsRegistry().targets.filter((target) => target.supportStatus === 'frozen').map((target) => target.id);
  } catch {
    missing.push('frozen target registry boundary');
    return;
  }
  const actual = v08?.environment?.configuration?.frozenTargets;
  if (!Array.isArray(actual) || JSON.stringify(actual) !== JSON.stringify(expected)) missing.push('frozen target registry boundary');
  const evidence = `${(v08?.evidence ?? []).map((item) => `${item?.summary ?? ''}${item?.stdout ?? ''}${item?.stderr ?? ''}`).join('\n')}\n${(v09?.commands ?? []).map((item) => `${item?.stdout ?? ''}${item?.stderr ?? ''}`).join('\n')}`;
  if (!/defaultStarted=none/.test(evidence) || !expected.every((target) => new RegExp(`frozenTargets=[^\\n]*\\b${target}\\b`).test(evidence))) missing.push('frozen target default-start negative evidence');
}

function isRealCommit(value) {
  return /^[0-9a-f]{40}$/.test(value ?? '') && !/^0{40}$/.test(value);
}

function truncate(value) {
  return String(value ?? '').trim().slice(-4000);
}
