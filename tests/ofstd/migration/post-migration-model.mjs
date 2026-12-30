import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import {
  collectToolVersions,
  gitCommit,
  gitWorktreeStatus,
  repoRoot,
  writeCanonicalJson,
} from '../../../scripts/release/lib/release-utils.mjs';
import {
  generatedOutputPaths,
  normalizeWorktreeStatus,
} from '../check-full-acceptance.mjs';

export const POST_MIGRATION_VERSION = '0.9.0';
export const POST_MIGRATION_REPORT_PATH = 'reports/release/0.9.0/ofstd_post_migration_report.json';

export const POST_MIGRATION_COMMANDS = Object.freeze([
  { id: 'v0-8-prerequisite', args: ['tests/ofstd/migration/check-v0-8-prerequisite.mjs'] },
  { id: 'inventory', args: ['tests/ofstd/migration/check-inventory.mjs'] },
  { id: 'harness', args: ['tests/ofstd/migration/check-harness.mjs', '--check'] },
  { id: 'vector-bytes', args: ['tests/ofstd/migration/check-vector-bytes.mjs'] },
  { id: 'vector-bytes-scope', args: ['tests/ofstd/migration/check-vector-bytes-scope.mjs'] },
  { id: 'string-text', args: ['tests/ofstd/migration/check-string-text.mjs'] },
  { id: 'audit', args: ['scripts/quality/run-pre-commit-audit.mjs', '--audit'] },
  { id: 'memory-generator-for-scope', args: ['scripts/generator/generate-from-idl.mjs', '--module', 'memory'] },
  { id: 'memory-sdk-for-scope', args: ['scripts/sdk/build-sdk.mjs', '--module', 'memory'] },
  { id: 'memory-wasm-for-regression', args: ['scripts/wasm/build-module-wasm.mjs', '--module', 'memory'] },
  { id: 'map-set', args: ['tests/ofstd/migration/check-map-set.mjs'] },
  { id: 'optional-value', args: ['tests/ofstd/migration/check-optional-value.mjs'] },
  { id: 'span-view', args: ['tests/ofstd/migration/check-span-view.mjs'] },
  { id: 'binary-helper', args: ['tests/ofstd/migration/check-binary-helpers.mjs'] },
  { id: 'exception-status', args: ['tests/ofstd/migration/check-exception-status.mjs'] },
  { id: 'usage-gate-fixtures', args: ['--test', 'tests/ofstd/migration/check-usage-gate.mjs'] },
  { id: 'usage-gate-live', args: ['scripts/quality/check-ofstd-usage.mjs'] },
  { id: 'foundation-generator-for-ci', args: ['scripts/generator/generate-from-idl.mjs', '--module', 'foundation'] },
  { id: 'foundation-wasm-for-ci', args: ['scripts/wasm/build-module-wasm.mjs', '--module', 'foundation'] },
  { id: 'foundation-sdk-for-ci', args: ['scripts/sdk/build-sdk.mjs', '--module', 'foundation'] },
  { id: 'numeric-generator-for-ci', args: ['scripts/generator/generate-from-idl.mjs', '--module', 'numeric'] },
  { id: 'numeric-wasm-for-ci', args: ['scripts/wasm/build-module-wasm.mjs', '--module', 'numeric'] },
  { id: 'numeric-sdk-for-ci', args: ['scripts/sdk/build-sdk.mjs', '--module', 'numeric'] },
  { id: 'math-generator-for-ci', args: ['scripts/generator/generate-from-idl.mjs', '--module', 'math'] },
  { id: 'math-wasm-for-ci', args: ['scripts/wasm/build-module-wasm.mjs', '--module', 'math'] },
  { id: 'math-sdk-for-ci', args: ['scripts/sdk/build-sdk.mjs', '--module', 'math'] },
  { id: 'binary-generator-for-ci', args: ['scripts/generator/generate-from-idl.mjs', '--module', 'binary'] },
  { id: 'binary-wasm-for-ci', args: ['scripts/wasm/build-module-wasm.mjs', '--module', 'binary'] },
  { id: 'binary-sdk-for-ci', args: ['scripts/sdk/build-sdk.mjs', '--module', 'binary'] },
  { id: 'collections-generator-for-regression', args: ['scripts/generator/generate-from-idl.mjs', '--module', 'collections'] },
  { id: 'collections-wasm-for-regression', args: ['scripts/wasm/build-module-wasm.mjs', '--module', 'collections'] },
  { id: 'collections-sdk-for-regression', args: ['scripts/sdk/build-sdk.mjs', '--module', 'collections'] },
  { id: 'time-generator-for-regression', args: ['scripts/generator/generate-from-idl.mjs', '--module', 'time'] },
  { id: 'time-wasm-for-regression', args: ['scripts/wasm/build-module-wasm.mjs', '--module', 'time'] },
  { id: 'time-sdk-for-regression', args: ['scripts/sdk/build-sdk.mjs', '--module', 'time'] },
  { id: 'deterministic-random-generator-for-regression', args: ['scripts/generator/generate-from-idl.mjs', '--module', 'deterministic_random'] },
  { id: 'deterministic-random-wasm-for-regression', args: ['scripts/wasm/build-module-wasm.mjs', '--module', 'deterministic_random'] },
  { id: 'deterministic-random-sdk-for-regression', args: ['scripts/sdk/build-sdk.mjs', '--module', 'deterministic_random'] },
  { id: 'atomic-generator-for-regression', args: ['scripts/generator/generate-from-idl.mjs', '--module', 'atomic'] },
  { id: 'atomic-wasm-for-regression', args: ['scripts/wasm/build-module-wasm.mjs', '--module', 'atomic'] },
  { id: 'atomic-sdk-for-regression', args: ['scripts/sdk/build-sdk.mjs', '--module', 'atomic'] },
  { id: 'synchronization-generator-for-regression', args: ['scripts/generator/generate-from-idl.mjs', '--module', 'synchronization'] },
  { id: 'synchronization-wasm-for-regression', args: ['scripts/wasm/build-module-wasm.mjs', '--module', 'synchronization'] },
  { id: 'synchronization-sdk-for-regression', args: ['scripts/sdk/build-sdk.mjs', '--module', 'synchronization'] },
  { id: 'execution-generator-for-regression', args: ['scripts/generator/generate-from-idl.mjs', '--module', 'execution'] },
  { id: 'execution-wasm-for-regression', args: ['scripts/wasm/build-module-wasm.mjs', '--module', 'execution'] },
  { id: 'execution-sdk-for-regression', args: ['scripts/sdk/build-sdk.mjs', '--module', 'execution'] },
  { id: 'ofstd-aggregate-matrix', args: ['tests/modules/ofstd/check-matrix.mjs', '--build'] },
  { id: 'ci-full', args: ['scripts/ci/ofsl-ci.mjs', '--profile', 'full'] },
  { id: 'ofstd-sanitizer', args: ['tests/ofstd/sanitizer/check-sanitizers.mjs'] },
  { id: 'ofstd-stress', args: ['tests/ofstd/stress/check-stress.mjs'] },
  { id: 'pack-ofstd', args: ['scripts/sdk/pack.mjs', '--module', 'ofstd', '--release-version', POST_MIGRATION_VERSION] },
  { id: 'materialize-ofstd', args: ['scripts/sdk/materialize-delivery.mjs', '--module', 'ofstd', '--release-version', POST_MIGRATION_VERSION, '--skip-build'] },
  { id: 'fresh-offline-consumer', args: ['tests/ofstd/consumer/check-fresh-offline.mjs', '--release-version', POST_MIGRATION_VERSION] },
  { id: 'independent-install-ofstd', args: ['tests/build/check-independent-install.mjs', '--version', POST_MIGRATION_VERSION, '--module', 'ofstd'] },
]);

const REQUIRED_IDS = POST_MIGRATION_COMMANDS.map((command) => command.id);
const OUTPUT_LIMIT = 4000;

export function commandLabel(command) {
  return `node ${command.args.join(' ')}`;
}

export function runPostMigrationCommands({
  executeProcess = spawnSync,
  commands = POST_MIGRATION_COMMANDS,
  readCommit = gitCommit,
  readWorktreeStatus = gitWorktreeStatus,
  candidateCommit = readCommit(),
  allowedPaths = () => generatedOutputPaths(POST_MIGRATION_VERSION),
} = {}) {
  const results = [];
  for (const command of commands) {
    const startedAt = new Date().toISOString();
    const started = Date.now();
    const result = executeProcess(process.execPath, command.args, {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    const exitCode = typeof result.status === 'number' ? result.status : null;
    const paths = typeof allowedPaths === 'function' ? allowedPaths(command) : allowedPaths;
    const item = {
      id: command.id,
      command: commandLabel(command),
      status: result.error || exitCode !== 0 ? 'failed' : 'passed',
      exitCode,
      candidateCommit,
      observedCommit: readCommit(),
      worktreeStatus: normalizeWorktreeStatus(readWorktreeStatus(), paths),
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      stdout: truncateOutput(result.stdout),
      stderr: truncateOutput(result.stderr ?? result.error?.message ?? ''),
    };
    results.push(item);
    if (item.status !== 'passed') break;
  }
  return results;
}

export function createPostMigrationReport({
  version = POST_MIGRATION_VERSION,
  candidateCommit = gitCommit(),
  currentCommit = gitCommit(),
  commands = [],
  worktreeStatus = normalizeWorktreeStatus(gitWorktreeStatus(), generatedOutputPaths(version)),
  toolVersions = collectToolVersions(),
} = {}) {
  const result = validatePostMigrationReport({
    schemaVersion: '1.0.0',
    module: 'ofstd',
    version,
    candidateCommit,
    worktreeStatus,
    toolVersions,
    commands,
  }, { currentCommit });
  return {
    schemaVersion: '1.0.0',
    module: 'ofstd',
    version,
    candidateCommit,
    worktreeStatus,
    toolVersions,
    commands,
    result,
  };
}

export function writePostMigrationReport(report) {
  return writeCanonicalJson(POST_MIGRATION_REPORT_PATH, report);
}

export function validatePostMigrationReport(report, {
  currentCommit = gitCommit(),
  isCandidateAncestor = gitIsAncestor,
  changedFilesSinceCandidate = gitChangedFilesBetween,
  liveWorktreeStatus = null,
} = {}) {
  const reasons = [];
  if (report?.schemaVersion !== '1.0.0') reasons.push('post-migration report schemaVersion 必须是 1.0.0');
  if (report?.module !== 'ofstd') reasons.push('post-migration report 必须绑定 module=ofstd');
  if (report?.version !== POST_MIGRATION_VERSION) reasons.push(`post-migration report version 必须是 ${POST_MIGRATION_VERSION}`);
  if (!/^[0-9a-f]{40}$/.test(report?.candidateCommit ?? '')) reasons.push('candidateCommit 必须是完整 40 位 commit');
  if (/^[0-9a-f]{40}$/.test(report?.candidateCommit ?? '') && report.candidateCommit !== currentCommit) {
    validateCloseoutBinding(report.candidateCommit, currentCommit, { isCandidateAncestor, changedFilesSinceCandidate }, reasons);
  }
  if (report?.worktreeStatus !== '') reasons.push(`report 记录的 worktreeStatus 非 clean：${report?.worktreeStatus ?? 'missing'}`);
  validateLiveWorktreeStatus(liveWorktreeStatus, reasons);
  if (!report?.toolVersions || Object.keys(report.toolVersions).length === 0) reasons.push('缺少 toolVersions');
  validateCommandSet(report?.commands, report?.candidateCommit, reasons);

  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    requiredCommands: [...REQUIRED_IDS],
    passedCommands: Array.isArray(report?.commands)
      ? report.commands.filter((item) => item.status === 'passed' && item.exitCode === 0).map((item) => item.id)
      : [],
    claimCeiling: reasons.length === 0
      ? '仅可声明 Plan0032 post-migration regression 通过；仍需 docs-v1-handoff 与独立 review 后才可判断 v0.9 GO。'
      : '仅可声明 Plan0032 post-migration regression NO-GO；不得解锁 Plan0033。',
  };
}

function validateLiveWorktreeStatus(liveWorktreeStatus, reasons) {
  if (liveWorktreeStatus === null) return;
  const illegal = String(liveWorktreeStatus ?? '')
    .split(/\r?\n/)
    .map((line) => normalizeWorktreeStatusPath(line))
    .filter(Boolean)
    .filter((path) => path !== POST_MIGRATION_REPORT_PATH);
  if (illegal.length > 0) reasons.push(`当前 worktree 存在非 report dirty：${illegal.join('; ')}`);
}

function normalizeWorktreeStatusPath(line) {
  return String(line ?? '')
    .trim()
    .replace(/^[A-Z?! ]{1,2}\s+/, '')
    .replaceAll('\\', '/');
}

function validateCloseoutBinding(candidateCommit, currentCommit, { isCandidateAncestor, changedFilesSinceCandidate }, reasons) {
  if (!isCandidateAncestor(candidateCommit, currentCommit)) {
    reasons.push(`当前 HEAD ${currentCommit} 不是 report candidate ${candidateCommit} 的后继`);
    return;
  }
  const changedFiles = changedFilesSinceCandidate(candidateCommit, currentCommit);
  if (!Array.isArray(changedFiles)) {
    reasons.push(`无法核验 report candidate ${candidateCommit} 到当前 HEAD ${currentCommit} 的 closeout diff`);
    return;
  }
  const illegal = changedFiles
    .map((file) => String(file).replaceAll('\\', '/'))
    .filter((file) => !isAllowedCloseoutFile(file));
  if (illegal.length > 0) reasons.push(`closeout commit 包含非治理文件：${illegal.join(',')}`);
}

function isAllowedCloseoutFile(file) {
  return file === 'docs/_tooling/plan/0032-ofstd-v0-9-0-module-migration-gates-plan.md'
    || file === 'docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md'
    || file === 'docs/development/README.md'
    || file === 'docs/root/log/0000-index-log.md'
    || file === 'docs/root/progress/0000-index-progress.md'
    || file === POST_MIGRATION_REPORT_PATH;
}

function gitIsAncestor(candidateCommit, currentCommit) {
  const result = spawnSync('git', ['merge-base', '--is-ancestor', candidateCommit, currentCommit], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  return result.status === 0;
}

function gitChangedFilesBetween(candidateCommit, currentCommit) {
  const result = spawnSync('git', ['diff', '--name-only', `${candidateCommit}..${currentCommit}`], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  if (result.error || result.status !== 0) return null;
  return result.stdout.split(/\r?\n/).filter(Boolean);
}

function validateCommandSet(commands, reportCandidateCommit, reasons) {
  if (!Array.isArray(commands)) {
    reasons.push('commands 必须是数组');
    return;
  }
  const expected = new Map(POST_MIGRATION_COMMANDS.map((command) => [command.id, command]));
  const seen = new Set();
  for (const [index, item] of commands.entries()) {
    const expectedId = REQUIRED_IDS[index];
    if (item?.id !== expectedId) reasons.push(`post-migration command 顺序漂移：index=${index} expected=${expectedId ?? 'none'} actual=${item?.id ?? 'missing'}`);
    const expectedCommand = expected.get(item?.id);
    if (!expectedCommand) {
      reasons.push(`未知 post-migration command：${item?.id ?? 'missing'}`);
      continue;
    }
    if (seen.has(item.id)) reasons.push(`post-migration command 重复：${item.id}`);
    seen.add(item.id);
    if (item.command !== commandLabel(expectedCommand)) reasons.push(`command 文本漂移：${item.id}`);
    if (item.status !== 'passed' || item.exitCode !== 0) {
      reasons.push(`required command 未通过：${item.id} exitCode=${item.exitCode ?? 'null'}`);
    }
    if (item.observedCommit !== item.candidateCommit) reasons.push(`command commit 漂移：${item.id}`);
    if (item.candidateCommit !== reportCandidateCommit) reasons.push(`command candidateCommit 未绑定 report candidate：${item.id}`);
    if (item.worktreeStatus !== '') reasons.push(`command worktreeStatus 非 clean：${item.id}`);
  }
  for (const id of REQUIRED_IDS) {
    if (!seen.has(id)) reasons.push(`缺少 post-migration command：${id}`);
  }
  assert.equal(new Set(REQUIRED_IDS).size, REQUIRED_IDS.length, 'POST_MIGRATION_COMMANDS id 不得重复');
}

function truncateOutput(value) {
  return String(value ?? '').trim().slice(-OUTPUT_LIMIT);
}
