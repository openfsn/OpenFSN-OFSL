import { spawnSync } from 'node:child_process';

import {
  fileExists,
  gitCommit,
  gitWorktreeStatus,
  readText,
  repoRoot,
  sortKeysDeep,
  writeCanonicalJson,
} from '../../../scripts/release/lib/release-utils.mjs';

export const RELEASE_FREEZE_VERSION = '1.0.0';
export const RELEASE_FREEZE_RECORD_PATH = 'reports/release/1.0.0/ofstd_release_freeze.json';
export const POST_MIGRATION_REPORT_PATH = 'reports/release/0.9.0/ofstd_post_migration_report.json';
export const SDK_TARGET_REGISTRY_PATH = 'ofsl/registry/sdk-targets.json';
export const FOUNDATION_IDL_PATH = 'ofsl/idl/foundation/foundation.json';
export const REQUIRED_POST_MIGRATION_COMMAND_COUNT = 55;
export const PLAN0032_V09_GO_CLOSEOUT_BASELINE = '5cd5572117ca5586ed681c3818bd06766437c8ad';
export const PLAN0033_REFRESH_PROOF_PATH_PATTERN = '.openfsn/aiaudit/doc-ops/docop_*_docs-tooling-plan-0033-ofstd-v1-0-0-release-plan-md_refresh-proof.json';
export const PRE_FREEZE_DIST_SDK_PATH_PATTERN = 'dist/sdk/**';

export const PRE_FREEZE_PREPARATION_WRITE_SET = Object.freeze([
  PLAN0033_REFRESH_PROOF_PATH_PATTERN,
  '.gitattributes',
  'cpp/runtime/ofsn_abi.h',
  'docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md',
  'docs/development/README.md',
  'docs/root/log/0000-index-log.md',
  'docs/root/progress/0000-index-progress.md',
  PRE_FREEZE_DIST_SDK_PATH_PATTERN,
  'packages/codegen-kit/package.json',
  'packages/ofsl-consumer-kit/package.json',
  'packages/ofsl-runtime/package.json',
  RELEASE_FREEZE_RECORD_PATH,
  'scripts/build/build-all.mjs',
  'scripts/cmake/resolve-cmake-tools.mjs',
  'scripts/quality/check-version-sync.mjs',
  'tests/cmake/ResolveCmakeTools.test.mjs',
  'tests/ofstd/release/check-prerequisite-freeze.mjs',
  'tests/ofstd/release/release-prerequisite-freeze-model.mjs',
  'tests/ofstd/release/release-prerequisite-freeze-model.test.mjs',
  'tests/release/buildAllFoundationStages.test.mjs',
  'tests/release/versionSync.test.mjs',
].sort());

export const ALLOWED_METADATA_WRITE_SET = Object.freeze([
  PLAN0033_REFRESH_PROOF_PATH_PATTERN,
  'docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md',
  'docs/development/README.md',
  'docs/root/log/0000-index-log.md',
  'docs/root/progress/0000-index-progress.md',
  RELEASE_FREEZE_RECORD_PATH,
].sort());

function readJson(path) {
  return JSON.parse(readText(path));
}

function isFullCommit(value) {
  return /^[0-9a-f]{40}$/.test(value ?? '');
}

function sameArray(left, right) {
  return Array.isArray(left)
    && Array.isArray(right)
    && left.length === right.length
    && left.every((value, index) => value === right[index]);
}

function sameJson(left, right) {
  return JSON.stringify(sortKeysDeep(left)) === JSON.stringify(sortKeysDeep(right));
}

function normalizePath(path) {
  return String(path ?? '').replaceAll('\\', '/');
}

function gitResult(args) {
  return spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', shell: false });
}

function defaultIsAncestor(candidateCommit, currentCommit) {
  const result = gitResult(['merge-base', '--is-ancestor', candidateCommit, currentCommit]);
  return result.status === 0;
}

function defaultChangedFilesSince(candidateCommit, currentCommit) {
  const result = gitResult(['diff', '--name-only', `${candidateCommit}..${currentCommit}`]);
  if (result.status !== 0) return null;
  return String(result.stdout ?? '').split(/\r?\n/).map(normalizePath).filter(Boolean);
}

function isAllowedWritePath(path, allowedWriteSet) {
  return allowedWriteSet.some((allowedPath) => {
    if (allowedPath === PLAN0033_REFRESH_PROOF_PATH_PATTERN) {
      return /^\.openfsn\/aiaudit\/doc-ops\/docop_[^/]+_docs-tooling-plan-0033-ofstd-v1-0-0-release-plan-md_refresh-proof\.json$/.test(path);
    }
    if (allowedPath === PRE_FREEZE_DIST_SDK_PATH_PATTERN) {
      return /^dist\/sdk\/.+$/.test(path);
    }
    return allowedPath === path;
  });
}

function metadataDiffReasons(changedFiles, label, allowedWriteSet = ALLOWED_METADATA_WRITE_SET) {
  if (!Array.isArray(changedFiles)) return [`无法核验 ${label} 的提交差异`];
  const illegal = changedFiles
    .map(normalizePath)
    .filter((path) => !isAllowedWritePath(path, allowedWriteSet));
  return illegal.length > 0
    ? [`${label} 包含 metadata write set 之外的文件：${illegal.join(',')}`]
    : [];
}

function validatePlanStatus(text, pattern, label) {
  return pattern.test(text) ? [] : [`${label} 状态不满足 release prerequisite freeze`];
}

function validateReport(report) {
  const reasons = [];
  if (report?.schemaVersion !== '1.0.0') reasons.push('v0.9 report schemaVersion 必须是 1.0.0');
  if (report?.module !== 'ofstd') reasons.push('v0.9 report 必须绑定 module=ofstd');
  if (report?.version !== '0.9.0') reasons.push('v0.9 report 必须绑定 version=0.9.0');
  if (!isFullCommit(report?.candidateCommit)) reasons.push('v0.9 report candidateCommit 必须是完整 40 位 commit');
  if (report?.result?.status !== 'GO') reasons.push('v0.9 report result.status 必须是 GO');
  if (report?.worktreeStatus !== '') reasons.push('v0.9 report worktreeStatus 必须是 clean');
  if (!Array.isArray(report?.commands) || report.commands.length !== REQUIRED_POST_MIGRATION_COMMAND_COUNT) {
    reasons.push(`v0.9 report 必须包含 ${REQUIRED_POST_MIGRATION_COMMAND_COUNT} 条 commands`);
  }
  if (!Array.isArray(report?.result?.passedCommands)
      || report.result.passedCommands.length !== REQUIRED_POST_MIGRATION_COMMAND_COUNT) {
    reasons.push(`v0.9 report result.passedCommands 必须是 ${REQUIRED_POST_MIGRATION_COMMAND_COUNT} 条`);
  }
  if (!report?.toolVersions || Object.keys(report.toolVersions).length === 0) {
    reasons.push('v0.9 report 必须包含 toolVersions');
  }
  const commands = Array.isArray(report?.commands) ? report.commands : [];
  const ids = commands.map((command) => command?.id);
  if (new Set(ids).size !== ids.length) reasons.push('v0.9 report command id 不得重复');
  for (const command of commands) {
    if (command?.status !== 'passed' || command?.exitCode !== 0) {
      reasons.push(`v0.9 report command 未通过：${command?.id ?? 'unknown'}`);
    }
    if (command?.candidateCommit !== report?.candidateCommit
        || command?.observedCommit !== report?.candidateCommit) {
      reasons.push(`v0.9 report candidate/observed clean binding 失败：${command?.id ?? 'unknown'}`);
    }
    if (command?.worktreeStatus !== '') {
      reasons.push(`v0.9 report command worktreeStatus 非 clean：${command?.id ?? 'unknown'}`);
    }
  }
  return reasons;
}

export function readTargetSupportLists(registry = readJson(SDK_TARGET_REGISTRY_PATH)) {
  const targets = Array.isArray(registry?.targets) ? registry.targets : [];
  return {
    activeTargets: targets.filter((target) => target.supportStatus === 'active').map((target) => target.id),
    frozenTargets: targets.filter((target) => target.supportStatus === 'frozen').map((target) => target.id),
  };
}

export function readCapabilities(foundationIdl = readJson(FOUNDATION_IDL_PATH)) {
  return (foundationIdl?.contract?.capabilities ?? [])
    .map((capability) => ({
      id: capability.id,
      name: capability.name,
      available: capability.available,
    }))
    .sort((left, right) => left.id - right.id);
}

export function loadLivePrerequisiteInputs() {
  return {
    plan32Text: readText('docs/_tooling/plan/0032-ofstd-v0-9-0-module-migration-gates-plan.md'),
    plan33Text: readText('docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md'),
    report: readJson(POST_MIGRATION_REPORT_PATH),
    record: fileExists(RELEASE_FREEZE_RECORD_PATH) ? readJson(RELEASE_FREEZE_RECORD_PATH) : null,
    currentCommit: gitCommit(),
    liveWorktreeStatus: gitWorktreeStatus(),
    ...readTargetSupportLists(),
    capabilities: readCapabilities(),
  };
}

export function validatePrerequisiteInputs({
  plan32Text,
  plan33Text,
  report,
  currentCommit,
  liveWorktreeStatus,
  activeTargets,
  frozenTargets,
  capabilities,
  changedFilesSinceV09Closeout,
  isAncestor = defaultIsAncestor,
} = {}) {
  const reasons = [];
  if (liveWorktreeStatus !== '') reasons.push(`当前 checkout 非 clean：${liveWorktreeStatus ?? 'unknown'}`);
  reasons.push(...validatePlanStatus(plan32Text ?? '', /^status:\s*closed\s*$/m, 'Plan0032'));
  reasons.push(...validatePlanStatus(plan32Text ?? '', /^- test\/v0-9-go:\s+pass:/m, 'Plan0032 test/v0-9-go'));
  reasons.push(...validatePlanStatus(plan33Text ?? '', /^status:\s*active\s*$/m, 'Plan0033'));
  reasons.push(...validateReport(report));
  if (!isFullCommit(currentCommit)) reasons.push('当前 HEAD 必须是完整 40 位 commit');
  if (isFullCommit(report?.candidateCommit)
      && !isAncestor(report.candidateCommit, PLAN0032_V09_GO_CLOSEOUT_BASELINE)) {
    reasons.push('v0.9 report candidateCommit 必须是 v0.9 closeout baseline 的祖先');
  }
  if (isFullCommit(currentCommit)
      && !isAncestor(PLAN0032_V09_GO_CLOSEOUT_BASELINE, currentCommit)) {
    reasons.push('当前 HEAD 不是 v0.9 closeout baseline 的后继');
  } else if (isFullCommit(currentCommit)) {
    const changedFiles = changedFilesSinceV09Closeout
      ?? defaultChangedFilesSince(PLAN0032_V09_GO_CLOSEOUT_BASELINE, currentCommit);
    if (Array.isArray(changedFiles)
        && changedFiles.map(normalizePath).includes(POST_MIGRATION_REPORT_PATH)) {
      reasons.push('v0.9 report 在 v0.9 closeout baseline 之后不得变化');
    }
    reasons.push(...metadataDiffReasons(
      changedFiles,
      'v0.9 closeout baseline 到当前 HEAD 的 preparation diff',
      PRE_FREEZE_PREPARATION_WRITE_SET,
    ));
  }
  if (!Array.isArray(activeTargets) || activeTargets.length === 0) reasons.push('active targets 不能为空');
  if (!Array.isArray(frozenTargets) || frozenTargets.length === 0) reasons.push('frozen targets 不能为空');
  if (sameArray(activeTargets, frozenTargets)) reasons.push('active/frozen targets 不得重叠');
  if (!Array.isArray(capabilities) || capabilities.length === 0) reasons.push('capabilities 不能为空');
  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    activeTargets,
    frozenTargets,
    reportCandidateCommit: report?.candidateCommit,
    reportToolVersions: report?.toolVersions,
  };
}

export function createFreezeRecord({
  currentCommit,
  report,
  activeTargets,
  frozenTargets,
  capabilities,
  toolVersions,
  frozenAt = new Date().toISOString(),
} = {}) {
  return {
    schemaVersion: '1.0.0',
    module: 'ofstd',
    releaseVersion: RELEASE_FREEZE_VERSION,
    feature: 'feature/release-prerequisite-freeze',
    status: 'frozen',
    sourceCommit: currentCommit,
    parentReportPath: POST_MIGRATION_REPORT_PATH,
    parentReportCandidateCommit: report?.candidateCommit,
    parentReportStatus: report?.result?.status,
    parentReportCommandsPassed: report?.result?.passedCommands?.length ?? 0,
    parentReportWorktreeStatus: report?.worktreeStatus,
    activeTargets: [...activeTargets],
    frozenTargets: [...frozenTargets],
    capabilities: capabilities.map((capability) => ({ ...capability })),
    toolVersions: { ...toolVersions },
    allowedMetadataWriteSet: [...ALLOWED_METADATA_WRITE_SET],
    worktreeStatus: '',
    frozenAt,
  };
}

export function prepareFreezeRecord({ context = {}, mode = 'write' } = {}) {
  if (mode !== 'write' && mode !== 'refresh') {
    return {
      status: 'NO-GO',
      reasons: [`不支持的 freeze record 操作模式：${mode}`],
      recordPath: RELEASE_FREEZE_RECORD_PATH,
    };
  }

  const prerequisite = validatePrerequisiteInputs(context);
  const reasons = [...prerequisite.reasons];
  const existingRecord = context.record;

  if (mode === 'write' && existingRecord) {
    reasons.push(`freeze record 已存在：${RELEASE_FREEZE_RECORD_PATH}`);
  }

  if (mode === 'refresh') {
    if (!existingRecord) {
      reasons.push(`freeze record 不存在：${RELEASE_FREEZE_RECORD_PATH}`);
    } else {
      const existingRecordValidation = validateReleaseFreezeRecord({
        ...context,
        currentCommit: existingRecord.sourceCommit,
        liveWorktreeStatus: '',
        changedFilesSinceV09Closeout: context.changedFilesSinceV09CloseoutAtSource,
        changedFilesSinceFreeze: [],
      });
      reasons.push(...existingRecordValidation.reasons.map((reason) => `既有 freeze record 非法：${reason}`));
      if (isFullCommit(existingRecord.sourceCommit)
          && isFullCommit(context.currentCommit)
          && !(context.isAncestor ?? defaultIsAncestor)(existingRecord.sourceCommit, context.currentCommit)) {
        reasons.push('既有 freeze record sourceCommit 不是当前 HEAD 的祖先');
      }
    }
  }

  if (reasons.length > 0) {
    return {
      status: 'NO-GO',
      reasons,
      recordPath: RELEASE_FREEZE_RECORD_PATH,
    };
  }

  const record = createFreezeRecord({
    currentCommit: context.currentCommit,
    report: context.report,
    activeTargets: context.activeTargets,
    frozenTargets: context.frozenTargets,
    capabilities: context.capabilities,
    toolVersions: context.report?.toolVersions ?? context.toolVersions,
  });
  return {
    status: 'GO',
    reasons: [],
    record,
    recordPath: RELEASE_FREEZE_RECORD_PATH,
  };
}

export function validateReleaseFreezeRecord({
  record,
  ...context
} = {}) {
  const sourceCommit = record?.sourceCommit;
  const changedFilesSinceV09CloseoutAtSource = context.changedFilesSinceV09CloseoutAtSource
    ?? (sourceCommit === context.currentCommit
      ? context.changedFilesSinceV09Closeout
      : defaultChangedFilesSince(PLAN0032_V09_GO_CLOSEOUT_BASELINE, sourceCommit));
  const prerequisite = validatePrerequisiteInputs({
    ...context,
    currentCommit: sourceCommit,
    changedFilesSinceV09Closeout: changedFilesSinceV09CloseoutAtSource,
  });
  const reasons = [...prerequisite.reasons];
  const currentCommit = context.currentCommit;
  const liveWorktreeStatus = context.liveWorktreeStatus;
  const changedFilesSinceFreeze = context.changedFilesSinceFreeze
    ?? defaultChangedFilesSince(record?.sourceCommit, currentCommit);
  const isAncestor = context.isAncestor ?? defaultIsAncestor;

  if (record?.schemaVersion !== '1.0.0') reasons.push('freeze record schemaVersion 必须是 1.0.0');
  if (record?.module !== 'ofstd') reasons.push('freeze record 必须绑定 module=ofstd');
  if (record?.releaseVersion !== RELEASE_FREEZE_VERSION) reasons.push('freeze record releaseVersion 必须是 1.0.0');
  if (record?.feature !== 'feature/release-prerequisite-freeze') reasons.push('freeze record feature 不正确');
  if (record?.status !== 'frozen') reasons.push('freeze record status 必须是 frozen');
  if (!isFullCommit(record?.sourceCommit)) reasons.push('freeze record sourceCommit 必须是完整 40 位 commit');
  if (isFullCommit(context.report?.candidateCommit)
      && isFullCommit(record?.sourceCommit)
      && !isAncestor(context.report.candidateCommit, record.sourceCommit)) {
    reasons.push('v0.9 report candidateCommit 必须是 freeze record sourceCommit 的祖先');
  }
  if (record?.parentReportPath !== POST_MIGRATION_REPORT_PATH) reasons.push('freeze record parentReportPath 漂移');
  if (record?.parentReportCandidateCommit !== context.report?.candidateCommit) reasons.push('freeze record 未绑定 v0.9 report candidate');
  if (record?.parentReportStatus !== 'GO') reasons.push('freeze record parentReportStatus 必须是 GO');
  if (record?.parentReportCommandsPassed !== REQUIRED_POST_MIGRATION_COMMAND_COUNT) reasons.push('freeze record 未绑定 55 条通过命令');
  if (record?.parentReportWorktreeStatus !== '') reasons.push('freeze record parent report worktreeStatus 必须 clean');
  if (!sameArray(record?.activeTargets, context.activeTargets)) reasons.push('freeze record active targets 与 registry 不一致');
  if (!sameArray(record?.frozenTargets, context.frozenTargets)) reasons.push('freeze record frozen targets 与 registry 不一致');
  if (!sameJson(record?.capabilities, context.capabilities)) reasons.push('freeze record capabilities 与 foundation IDL 不一致');
  if (!sameJson(record?.toolVersions, context.report?.toolVersions)) reasons.push('freeze record toolVersions 未绑定 v0.9 report');
  if (!sameArray(record?.allowedMetadataWriteSet, ALLOWED_METADATA_WRITE_SET)) reasons.push('freeze record metadata write set 不完整或漂移');
  if (record?.worktreeStatus !== '') reasons.push('freeze record worktreeStatus 必须是 clean');
  if (record?.sourceCommit === currentCommit) {
    if (changedFilesSinceFreeze?.length > 0) reasons.push('freeze record sourceCommit 相同但存在未预期 diff');
  } else if (isFullCommit(record?.sourceCommit) && isFullCommit(currentCommit)) {
    if (!isAncestor(record.sourceCommit, currentCommit)) {
      reasons.push('当前 HEAD 不是 freeze record sourceCommit 的后继');
    } else {
      reasons.push(...metadataDiffReasons(changedFilesSinceFreeze, 'freeze record 到当前 HEAD 的 diff'));
    }
  }
  if (liveWorktreeStatus !== '') reasons.push(`当前 checkout 非 clean：${liveWorktreeStatus ?? 'unknown'}`);

  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    sourceCommit: record?.sourceCommit,
    currentCommit,
    activeTargets: context.activeTargets,
    frozenTargets: context.frozenTargets,
  };
}

export function writeFreezeRecord(record) {
  return writeCanonicalJson(RELEASE_FREEZE_RECORD_PATH, record);
}
