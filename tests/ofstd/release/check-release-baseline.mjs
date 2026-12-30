#!/usr/bin/env node

import {
  BASELINE_AGAINST_VERSION,
  CANDIDATE_RECORD_PATH,
  createCandidateBaseline,
  createCurrentV2BaselineSnapshot,
  currentV2BaselinePaths,
  promoteCurrentV2Baseline,
  readbackCurrentV2Baseline,
  readbackBaseline,
} from '../../../scripts/release/lib/release-baseline.mjs';
import { isCurrentV2Release } from '../../../scripts/release/diff-baseline.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveReleaseOutputLayout } from '../../../scripts/release/lib/ofsl-release-layout.mjs';
import {
  gitCommit,
  gitWorktreeStatus,
  repoRoot,
} from '../../../scripts/release/lib/release-utils.mjs';

main();

function main() {
  const args = process.argv.slice(2);
  try {
    const parsed = parseArgs(args);
    const { mode, against, version, profile, recordPath, webOutputRoot, webCandidateId, initialReferenceRoot } = parsed;
    if (isCurrentV2Release(version)) {
      const expectedPath = currentV2BaselinePaths(version, profile).candidateRecord;
      if (recordPath !== expectedPath) throw new Error('当前 V2 必须显式绑定唯一 candidate recordPath');
      const layout = resolveReleaseOutputLayout({ sourceRoot: repoRoot, args });
      if (Boolean(webOutputRoot) !== Boolean(webCandidateId)) {
        throw new Error('必须同时显式提供 --web-output-root 和 --web-candidate-id');
      }
      const wasmLayout = webOutputRoot ? resolveOfslOutputLayout({
        sourceRoot: repoRoot, outputBaseRoot: webOutputRoot, mode: 'release', candidateId: webCandidateId, outputTarget: 'web',
      }) : undefined;
      const options = { version, profile, against, layout, wasmLayout, initialReferenceRoot, rootDir: repoRoot };
      const result = mode === 'candidate' ? createCurrentV2BaselineSnapshot(options)
        : mode === 'promote' ? promoteCurrentV2Baseline(options) : readbackCurrentV2Baseline(options);
      const ok = mode === 'candidate' ? result.status === 'SNAPSHOT'
        : mode === 'promote' ? result.status === 'PROMOTED' : result.status === 'GO';
      console.log(JSON.stringify({ ok, status: result.status, mode, against, record: result.recordPath ?? recordPath, reasons: result.reasons ?? [] }, null, 2));
      if (!ok) process.exitCode = 1;
      return;
    }
    if (version || profile || recordPath || parsed.hasLayoutArgs || mode === 'promote') throw new Error('历史 baseline 禁止使用当前 V2 版本/布局参数');
    if (against !== BASELINE_AGAINST_VERSION) throw new Error('baseline checker 只允许 --against=0.8.0');
    const worktreeStatus = gitWorktreeStatus();
    if (worktreeStatus === null) throw new Error('无法读取 git status，baseline checker fail-closed');
    if (worktreeStatus !== '') throw new Error(`当前 checkout 非 clean，baseline checker 不写入：${worktreeStatus}`);

    const result = mode === 'candidate'
      ? createCandidateBaseline({ against })
      : readbackBaseline({ expectedCommit: gitCommit(), liveWorktreeStatus: worktreeStatus });
    console.log(JSON.stringify({
      ok: result.status === 'GO',
      status: result.status,
      mode,
      against,
      record: result.recordPath ?? CANDIDATE_RECORD_PATH,
      reasons: result.reasons ?? [],
    }, null, 2));
    if (result.status !== 'GO') process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({
      ok: false,
      status: 'NO-GO',
      reasons: [error.message],
    }, null, 2));
    process.exitCode = 1;
  }
}
function resolveMode(args) {
  const hasCandidate = args.includes('--candidate');
  const hasReadback = args.includes('--readback');
  const hasPromote = args.includes('--promote');
  if ([hasCandidate, hasReadback, hasPromote].filter(Boolean).length > 1) throw new Error('--candidate、--readback 与 --promote 不能同时使用');
  return hasCandidate ? 'candidate' : hasPromote ? 'promote' : 'readback';
}

function parseArgs(args) {
  const forbidden = args.filter((arg) => /^--(?:quick|fast|skip(?:-|=|$)|no-|include-frozen)/i.test(arg));
  if (forbidden.length > 0) throw new Error(`baseline checker 禁止 bypass 参数：${forbidden.join(', ')}`);
  const values = {};
  const layoutKeys = ['output-root', 'output-target', 'mode', 'candidate-id', 'web-output-root', 'web-candidate-id', 'initial-reference-root'];
  const allowed = new Set(['against', 'version', 'profile', 'record-path', ...layoutKeys]);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--candidate' || arg === '--readback' || arg === '--promote') continue;
    const match = /^--([a-z-]+)(?:=(.*))?$/u.exec(arg);
    if (!match || !allowed.has(match[1])) throw new Error(`未知参数：${arg}`);
    if (Object.hasOwn(values, match[1])) throw new Error(`参数只能指定一次：--${match[1]}`);
    const value = match[2] ?? args[++index];
    if (!value || value.startsWith('--')) throw new Error(`--${match[1]} 需要值`);
    values[match[1]] = value;
  }
  return {
    mode: resolveMode(args), against: values.against ?? BASELINE_AGAINST_VERSION,
    version: values.version ?? null, profile: values.profile ?? null, recordPath: values['record-path'] ?? null,
    webOutputRoot: values['web-output-root'], webCandidateId: values['web-candidate-id'],
    initialReferenceRoot: values['initial-reference-root'], hasLayoutArgs: layoutKeys.some((key) => Object.hasOwn(values, key)),
  };
}
