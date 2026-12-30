#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import {
  COMPATIBILITY_RECEIPT_PATH,
  HISTORICAL_V08_CANDIDATE,
  allowedOutputPathsForCommand,
  createCompatibilityReceipt,
  runCompatibilityCommands,
  validateCompatibilityEvidence,
  validateCompatibilityReceipt,
  writeCompatibilityReceipt,
} from './compatibility-regression-model.mjs';
import {
  assertReleaseVersion,
  gitCommit,
  gitWorktreeStatus,
  repoRoot,
  runReleaseProcess,
} from '../../../scripts/release/lib/release-utils.mjs';
import { normalizeWorktreeStatus } from '../check-full-acceptance.mjs';

const V08_ACCEPTANCE_PATH = 'reports/release/0.8.0/ofstd_acceptance_report.json';
const V08_MANIFEST_PATH = 'reports/release/0.8.0/artifact_manifest.json';
const V08_CONSUMER_MANIFEST_PATH = 'dist/sdk/consumer/consumer-manifest.json';
const HISTORICAL_CONSUMER_MANIFEST_PATHS = Object.freeze([
  'reports/release/0.8.0/consumer-manifest.json',
  'reports/release/0.8.0/consumer/consumer-manifest.json',
  V08_CONSUMER_MANIFEST_PATH,
]);
const V09_MIGRATION_PATH = 'reports/release/0.9.0/ofstd_post_migration_report.json';

export function runCompatibilityRegression({
  readCommit = gitCommit,
  readWorktreeStatus = gitWorktreeStatus,
  executeProcess = runReleaseProcess,
  readJson = readJsonIfExists,
  readGitTreeJson = readGitTreeJsonDefault,
  readGitTreeBytes = readGitTreeBytesDefault,
  listHistoricalArchiveCommits = listHistoricalArchiveCommitsDefault,
  toolVersions = null,
  writeReceipt = (receipt) => writeCompatibilityReceipt(receipt),
} = {}) {
  const candidateCommit = readCommit();
  const initialRawWorktreeStatus = readWorktreeStatus();
  const initialWorktreeStatus = normalizeWorktreeStatus(initialRawWorktreeStatus, allControlledOutputPaths());
  const historical = readHistorical({ readGitTreeJson, readGitTreeBytes, listHistoricalArchiveCommits });

  // dirty source 不能代表可绑定候选；先停在这里也避免正式 lane 改写报告或制品。
  if (initialWorktreeStatus !== '' || !isRealCommit(candidateCommit)) {
    const result = validateCompatibilityEvidence({
      candidateCommit,
      currentCommit: readCommit(),
      initialWorktreeStatus,
      worktreeStatus: initialWorktreeStatus,
      historical,
      reports: { v08Acceptance: null, v09Migration: null },
      lanes: [],
    });
    return {
      result,
      candidateCommit,
      currentCommit: readCommit(),
      initialWorktreeStatus,
      worktreeStatus: initialWorktreeStatus,
      lanes: [],
      receipt: null,
      receiptPath: null,
      wroteReceipt: false,
    };
  }

  const lanes = runCompatibilityCommands({
    candidateCommit,
    executeProcess,
    readCommit,
    readWorktreeStatus,
    blockedLaneIds: historical.consumerEvidence?.status === 'ready'
      ? new Set()
      : new Set(['v0-8-independent-install']),
    blockedLaneReason: 'missing historical archive-tree consumer/package bytes; current 1.0 manifest/artifacts are forbidden',
  });
  const currentCommit = readCommit();
  const rawWorktreeStatus = readWorktreeStatus();
  const worktreeStatus = normalizeWorktreeStatus(rawWorktreeStatus, allControlledOutputPaths());
  const reports = {
    v08Acceptance: readJson(V08_ACCEPTANCE_PATH),
    v09Migration: readJson(V09_MIGRATION_PATH),
    v08ArtifactManifest: readJson(V08_MANIFEST_PATH),
    v08AuditReport: readJson('reports/release/0.8.0/audit_report.json'),
    v08ConsumerManifest: readJson(V08_CONSUMER_MANIFEST_PATH),
  };
  const result = validateCompatibilityEvidence({
    candidateCommit,
    currentCommit,
    initialWorktreeStatus,
    worktreeStatus,
    historical,
    reports,
    lanes,
  });

  if (worktreeStatus !== '' || currentCommit !== candidateCommit) {
    return {
      result,
      candidateCommit,
      currentCommit,
      initialWorktreeStatus,
      worktreeStatus,
      lanes,
      receipt: null,
      receiptPath: null,
      wroteReceipt: false,
    };
  }

  const receipt = createCompatibilityReceipt({
    candidateCommit,
    currentCommit,
    initialWorktreeStatus,
    worktreeStatus,
    historical,
    reports,
    lanes,
    result,
    toolVersions: toolVersions ?? undefined,
  });
  try {
    const receiptPath = writeReceipt(receipt);
    return {
      result,
      candidateCommit,
      currentCommit,
      initialWorktreeStatus,
      worktreeStatus,
      lanes,
      receipt,
      receiptPath,
      wroteReceipt: true,
    };
  } catch (error) {
    result.status = 'NO-GO';
    result.reasons.push(`compatibility receipt 写入阻塞：${error.message}`);
    return {
      result,
      candidateCommit,
      currentCommit,
      initialWorktreeStatus,
      worktreeStatus,
      lanes,
      receipt: null,
      receiptPath: null,
      wroteReceipt: false,
    };
  }
}

export function readbackCompatibilityRegression({
  readCommit = gitCommit,
  readWorktreeStatus = gitWorktreeStatus,
  readJson = readJsonIfExists,
} = {}) {
  const receipt = readJson(COMPATIBILITY_RECEIPT_PATH);
  const currentCommit = readCommit();
  const rawWorktreeStatus = readWorktreeStatus();
  const worktreeStatus = normalizeWorktreeStatus(rawWorktreeStatus, allControlledOutputPaths());
  const observation = receipt?.observation
    ? {
      ...receipt.observation,
      currentCommit,
      worktreeStatus,
      reports: {
        ...receipt.observation.reports,
        v08Acceptance: readJson(V08_ACCEPTANCE_PATH),
        v09Migration: readJson(V09_MIGRATION_PATH),
        v08ArtifactManifest: readJson(V08_MANIFEST_PATH),
        v08AuditReport: readJson('reports/release/0.8.0/audit_report.json'),
        v08ConsumerManifest: readJson(V08_CONSUMER_MANIFEST_PATH),
      },
    }
    : null;
  const result = validateCompatibilityReceipt(receipt, {
    currentCommit,
    liveWorktreeStatus: worktreeStatus,
    observation,
  });
  return {
    result,
    receipt,
    receiptPath: receipt ? COMPATIBILITY_RECEIPT_PATH : null,
    wroteReceipt: false,
  };
}

export function readHistorical({
  readGitTreeJson = readGitTreeJsonDefault,
  readGitTreeBytes = readGitTreeBytesDefault,
  listHistoricalArchiveCommits = listHistoricalArchiveCommitsDefault,
  archiveCommit = null,
  historicalArchiveCommits = null,
} = {}) {
  const candidateCommit = HISTORICAL_V08_CANDIDATE;
  const archiveCommits = (archiveCommit ? [archiveCommit] : (historicalArchiveCommits ?? listHistoricalArchiveCommits()))
    .filter((commit) => /^[0-9a-f]{40}$/.test(commit ?? ''));
  let fallback = null;
  for (const archiveCommit of archiveCommits) {
    const historical = readHistoricalArchiveTree({
      candidateCommit,
      archiveCommit,
      readGitTreeJson,
      readGitTreeBytes,
    });
    if (!historical) continue;
    fallback ??= historical;
    if (historical.consumerEvidence.status === 'ready'
      && historical.artifactEvidence.length > 0
      && historical.artifactEvidence.every((artifact) => artifact.exists)) {
      return historical;
    }
  }
  if (fallback) return fallback;
  return {
    source: {
      candidateCommit,
      archiveCommit: null,
      acceptancePath: V08_ACCEPTANCE_PATH,
      artifactManifestPath: V08_MANIFEST_PATH,
      consumerManifestPath: null,
    },
    v08Acceptance: null,
    artifactManifest: null,
    consumerManifest: null,
    artifactEvidence: [],
    consumerEvidence: {
      command: 'node tests/build/check-independent-install.mjs --version 0.8.0 --module ofstd',
      commit: null,
      status: 'blocked',
      artifacts: [],
    },
  };
}

function readHistoricalArchiveTree({ candidateCommit, archiveCommit, readGitTreeJson, readGitTreeBytes }) {
  const acceptance = readGitTreeJson(archiveCommit, V08_ACCEPTANCE_PATH);
  const artifactManifest = readGitTreeJson(archiveCommit, V08_MANIFEST_PATH);
  if (acceptance?.candidateCommit !== candidateCommit || artifactManifest?.gitCommit !== candidateCommit) return null;
  const consumerManifestEntry = HISTORICAL_CONSUMER_MANIFEST_PATHS
    .map((path) => ({ path, value: readGitTreeJson(archiveCommit, path) }))
    .find((entry) => entry.value);
  const consumerManifest = consumerManifestEntry?.value ?? null;
  return {
    source: {
      candidateCommit,
      archiveCommit,
      acceptancePath: V08_ACCEPTANCE_PATH,
      artifactManifestPath: V08_MANIFEST_PATH,
      consumerManifestPath: consumerManifestEntry?.path ?? null,
    },
    v08Acceptance: acceptance,
    artifactManifest,
    consumerManifest,
    artifactEvidence: collectHistoricalArtifactEvidence(artifactManifest, archiveCommit, candidateCommit, readGitTreeBytes),
    consumerEvidence: collectHistoricalConsumerEvidence(consumerManifest, archiveCommit, candidateCommit, readGitTreeBytes),
  };
}

function collectHistoricalArtifactEvidence(artifactManifest, archiveCommit, candidateCommit, readGitTreeBytes) {
  return (artifactManifest?.artifacts ?? []).map((artifact) => {
    const bytes = readGitTreeBytes(archiveCommit, artifact?.path);
    return bytes
      ? { path: artifact.path, source: 'archive-tree', archiveCommit, sourceCandidateCommit: candidateCommit, exists: true, sha256: sha256Bytes(bytes), sizeBytes: bytes.length }
      : { path: artifact?.path ?? null, source: 'archive-tree', archiveCommit, sourceCandidateCommit: candidateCommit, exists: false, sha256: null, sizeBytes: null };
  });
}

function collectHistoricalConsumerEvidence(consumerManifest, archiveCommit, candidateCommit, readGitTreeBytes) {
  const artifacts = (consumerManifest?.packages ?? [])
    .map((pkg) => pkg?.artifact?.path)
    .filter((path) => typeof path === 'string')
    .map((path) => {
      const bytes = readGitTreeBytes(archiveCommit, path);
      return bytes
        ? { path, source: 'archive-tree', archiveCommit, sourceCandidateCommit: candidateCommit, exists: true, sha256: sha256Bytes(bytes), sizeBytes: bytes.length }
        : { path, source: 'archive-tree', archiveCommit, sourceCandidateCommit: candidateCommit, exists: false, sha256: null, sizeBytes: null };
    });
  return {
    command: 'node tests/build/check-independent-install.mjs --version 0.8.0 --module ofstd',
    commit: archiveCommit,
    sourceCandidateCommit: candidateCommit,
    status: artifacts.length > 0 && artifacts.every((artifact) => artifact.exists) ? 'ready' : 'blocked',
    artifacts,
  };
}

function listHistoricalArchiveCommitsDefault() {
  const result = spawnSync('git', ['log', '--all', '--format=%H', '--', V08_ACCEPTANCE_PATH, V08_MANIFEST_PATH], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
  });
  if (result.status !== 0) return [];
  return String(result.stdout ?? '').split(/\r?\n/).filter(Boolean);
}

function readGitTreeJsonDefault(commit, path) {
  const bytes = readGitTreeBytesDefault(commit, path);
  if (!bytes) return null;
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  }
}

function readGitTreeBytesDefault(commit, path) {
  if (!/^[0-9a-f]{40}$/.test(commit ?? '') || !path || path.includes('..')) return null;
  const result = spawnSync('git', ['show', `${commit}:${path}`], {
    cwd: repoRoot,
    shell: false,
    windowsHide: true,
  });
  return result.status === 0 && Buffer.isBuffer(result.stdout) ? result.stdout : null;
}

function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function allControlledOutputPaths() {
  return [
    ...allowedOutputPathsForCommand({ id: 'v0-8-full-acceptance', args: [] }),
    ...allowedOutputPathsForCommand({ id: 'v0-9-post-migration', args: [] }),
  ];
}

function readJsonIfExists(relativePath) {
  const absolutePath = resolve(repoRoot, relativePath);
  if (!existsSync(absolutePath)) return null;
  try {
    return JSON.parse(readFileSync(absolutePath, 'utf8'));
  } catch {
    return null;
  }
}

function isRealCommit(value) {
  return /^[0-9a-f]{40}$/.test(value ?? '') && !/^0{40}$/.test(value);
}

export function parseCompatibilityArgs(args = []) {
  let readback = false;
  let version = null;
  let against = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--readback') readback = true;
    else if (arg === '--version') version = args[++index] ?? null;
    else if (arg.startsWith('--version=')) version = arg.slice('--version='.length);
    else if (arg === '--against') against = args[++index] ?? null;
    else if (arg.startsWith('--against=')) against = arg.slice('--against='.length);
    else return { error: `未知参数：${arg}` };
  }
  if (version !== null) {
    try {
      assertReleaseVersion(version);
    } catch {
      return { error: `compatibility regression 只接受严格 SemVer，实际 ${version}` };
    }
  }
  if (against !== null && against !== '0.8.0') return { error: `compatibility regression 只接受 --against 0.8.0，实际 ${against}` };
  return { readback, version: version ?? '1.0.0', against: against ?? '0.8.0', error: null };
}

function main(args = process.argv.slice(2)) {
  const parsed = parseCompatibilityArgs(args);
  if (parsed.error) {
    console.error(`[OFSTD compatibility regression] usage: node tests/ofstd/release/check-compatibility-regression.mjs --version <semver> --against=0.8.0 [--readback]（${parsed.error}）`);
    process.exitCode = 1;
    return;
  }
  const output = parsed.readback
    ? readbackCompatibilityRegression()
    : runCompatibilityRegression();
  console.log(`[OFSTD compatibility regression] ${output.result.status} receipt=${output.receiptPath ?? 'not-written'} candidate=${output.result.candidateCommit ?? 'missing'}`);
  for (const reason of output.result.reasons ?? []) {
    console.error(`[OFSTD compatibility regression] ${reason}`);
  }
  process.exitCode = output.result.status === 'GO' ? 0 : 1;
}

if (process.argv[1]?.endsWith('check-compatibility-regression.mjs')) {
  main();
}
