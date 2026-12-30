// OFSTD release receipt 的唯一绑定实现：版本、source commit、dirty、artifact manifest 与 profile config 必须同一快照。
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';

import { assertRegularFilePath, assertReleaseVersion, loadSchema, repoRoot, sha256OfCanonicalJson, validateAgainstSchema } from './release-utils.mjs';
import { validateOfstdArtifactManifest, validateOfstdConsumerManifest } from './ofstd-artifacts.mjs';
import { bindFormalGateReceipt, validateFormalGateReceipt } from './formal-gate-receipt.mjs';
import { candidateArchiveInputPaths, isAllowedArchiveDocOperation, isSafeSourceOutputRoot, readCandidateArchiveLayout, verifyArchiveDocOperationChains, V2_ARCHIVE_DOCUMENTS, V2_ARCHIVE_PLANS } from './release-archive-layout.mjs';
import { candidateOfstdFormalReadbackStage } from './candidate-release-gates.mjs';
import { releaseGitEnvironment } from './release-git-environment.mjs';

const AUDIT_SCHEMA = 'ofsl/schema/audit-report.v1.schema.json';
const MANIFEST_SCHEMA = 'ofsl/schema/artifact-manifest.v1.schema.json';
const ARCHIVE_RECEIPT_SCHEMA = 'ofsl/schema/release-archive-receipt.v1.schema.json';
const SOURCE_DECLARATION_FILE = 'source-declaration.json';
export const REQUIRED_OFSTD_RELEASE_GATE_NAMES = Object.freeze([
  'schema',
  'compiler',
  'generator',
  'registry',
  'baseline',
  'native',
  'wasm',
  'crosslang',
  'active-sdk',
  'coverage',
  'sanitizer',
  'stress',
  'offline',
  'usage-gate',
  'release-commit-binding',
]);

function readJsonAtRoot(rootDir, relativePath) {
  try {
    assertRegularFilePath(relativePath, { rootDir });
    return JSON.parse(readFileSync(resolve(rootDir, relativePath), 'utf8'));
  } catch {
    return null;
  }
}

function loadOfstdConfigurationAtRoot(rootDir) {
  const registry = readJsonAtRoot(rootDir, 'ofsl/registry/modules.json');
  const sdkTargets = readJsonAtRoot(rootDir, 'ofsl/registry/sdk-targets.json');
  const composition = registry?.sdkCompositions?.ofstd;
  if (!composition || !Array.isArray(composition.contractUnits) || composition.contractUnits.length === 0) {
    throw new Error('ofsl/registry/modules.json 缺少有效 sdkCompositions.ofstd.contractUnits');
  }
  const activeTargets = [...(composition.sdkTargets ?? [])];
  const targetById = new Map((sdkTargets?.targets ?? []).map((target) => [target.id, target]));
  const activeAdapters = activeTargets.map((targetId) => {
    const target = targetById.get(targetId);
    if (!target || target.supportStatus !== 'active' || !target.matrixAdapter) {
      throw new Error(`OFSTD active target ${targetId} 未在唯一 SDK target registry 中闭合`);
    }
    return target.matrixAdapter;
  });
  return {
    module: 'ofstd',
    sdkSurface: composition.sdkSurface,
    contractUnits: [...composition.contractUnits],
    activeTargets,
    activeAdapters,
    tier1: [...(composition.matrix?.tier1 ?? [])],
    tier2: [...(composition.matrix?.tier2 ?? [])],
    vectorCoverage: composition.matrix?.vectorCoverage,
    frozenTargets: (sdkTargets?.targets ?? [])
      .filter((target) => target.supportStatus === 'frozen')
      .map((target) => target.id),
  };
}

export function ofstdReleaseConfiguration() {
  return ofstdReleaseConfigurationAtRoot(repoRoot);
}

// root-scoped 读取用于独立 release staging；registry 仍由统一 loader 负责，禁止复制 profile。
export function ofstdReleaseConfigurationAtRoot(rootDir) {
  return loadOfstdConfigurationAtRoot(rootDir);
}

export function artifactManifestSnapshot(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return manifest;
  const { consumerManifest: _consumerManifest, ...artifactManifest } = manifest;
  return artifactManifest;
}

export function sourceDeclarationAnchorPath(version) {
  assertReleaseVersion(version);
  return `reports/release/${version}/${SOURCE_DECLARATION_FILE}`;
}

export function archiveReceiptPath(version) {
  assertReleaseVersion(version);
  return `reports/release/${version}/archive_receipt.json`;
}

export function sdkReceiptArchivePath(version) {
  assertReleaseVersion(version);
  return `reports/release/${version}/sdk_receipt.json`;
}

export function freshReceiptArchivePath(version) {
  assertReleaseVersion(version);
  return `reports/release/${version}/fresh_receipt.json`;
}

export function validateArchiveReceiptBinding(receipt, {
  version,
  sourceCommit,
  archiveTree,
  requiredArchiveDigest,
  releaseBinding,
} = {}) {
  const failures = [];
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return ['archive receipt 缺失或不是对象'];
  try {
    failures.push(...validateAgainstSchema(receipt, loadSchema(ARCHIVE_RECEIPT_SCHEMA)).map((failure) => `archive receipt schema 无效：${failure}`));
  } catch (error) {
    failures.push(`archive receipt schema 无法校验：${error.message}`);
  }
  if (receipt.receiptType !== 'archive-receipt') failures.push('archive receipt receiptType 必须为 archive-receipt');
  if (receipt.status !== 'GO') failures.push('archive receipt status 必须为 GO');
  if (receipt.version !== version) failures.push('archive receipt version 不一致');
  if (receipt.sourceCommit !== sourceCommit) failures.push('archive receipt sourceCommit 未绑定 S');
  const currentV2 = Number(String(version).split('.')[0]) >= 2 && version !== '2.0.0';
  if (receipt.candidateArchive && receipt.sourceArchive) failures.push('candidateArchive 与 sourceArchive 必须互斥');
  if (version === '2.0.0' && receipt.sourceArchive) failures.push('2.0.0 迁移候选不得使用 sourceArchive');
  if (currentV2 && (!receipt.sourceArchive || receipt.candidateArchive)) failures.push('当前 V2 必须使用普通 sourceArchive，禁止 candidateArchive');
  if (receipt.sourceArchive && !isSafeSourceOutputRoot(receipt.sourceArchive.sourceOutputRoot)) failures.push('sourceArchive sourceOutputRoot 必须是安全相对路径');
  if (archiveTree && receipt.archiveTree !== archiveTree) failures.push('archive receipt archiveTree 未绑定 F tree');
  if (requiredArchiveDigest && receipt.requiredArchiveDigest !== requiredArchiveDigest) failures.push('archive receipt requiredArchiveDigest 未绑定 F required paths');
  if (releaseBinding && sha256OfCanonicalJson(receipt.releaseBinding) !== sha256OfCanonicalJson(releaseBinding)) failures.push('archive receipt releaseBinding 未绑定 source S');
  if (!/^[0-9a-f]{64}$/.test(receipt.receiptDigest ?? '')) failures.push('archive receipt 缺少 receiptDigest');
  else {
    const { receiptDigest: _receiptDigest, ...payload } = receipt;
    if (receipt.receiptDigest !== sha256OfCanonicalJson(payload)) failures.push('archive receipt receiptDigest 不是 canonical payload 摘要');
  }
  return [...new Set(failures)];
}

export function releaseBindingAtRoot(version, { rootDir = repoRoot, commit } = {}) {
  const root = resolve(rootDir);
  const sourceCommit = commit ?? runGit(root, ['rev-parse', '--verify', 'HEAD']).stdout;
  if (!isRealCommit(sourceCommit)) return null;
  const anchorPath = sourceDeclarationAnchorPath(version);
  const result = runGit(root, ['show', `${sourceCommit}:${anchorPath}`]);
  if (result.code !== 0 || result.stdout.length === 0) return null;
  let anchor;
  try {
    anchor = JSON.parse(result.stdout);
  } catch {
    throw new Error(`source declaration anchor 不是有效 JSON：${anchorPath}`);
  }
  const expectedSourceTree = sourceTreeDigestAtCommit(root, sourceCommit, anchorPath);
  const reasons = [];
  const validAnchor = validateSourceDeclarationAnchor(anchor, version, expectedSourceTree, reasons);
  if (!validAnchor || reasons.length > 0) throw new Error(reasons.join('；'));
  return createReleaseBinding({ version, anchorPath, anchor });
}

export function createReleaseBinding({ version, anchorPath = sourceDeclarationAnchorPath(version), anchor }) {
  if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)) {
    throw new Error('source declaration anchor 缺失。');
  }
  if (anchor.version !== version) throw new Error('source declaration anchor version 不一致。');
  if (typeof anchor.sourceTree !== 'string' || !isDigest(anchor.sourceTree)) {
    throw new Error('source declaration anchor sourceTree 必须是 64 位 SHA-256。');
  }
  if (typeof anchor.sessionId !== 'string' || anchor.sessionId.length === 0) {
    throw new Error('source declaration anchor sessionId 缺失。');
  }
  return {
    anchorPath,
    anchorDigest: sha256OfCanonicalJson(anchor),
    sessionId: anchor.sessionId,
    sourceTree: anchor.sourceTree,
  };
}

export function createReleaseReceipt({ version, artifactManifest, configuration, commit, worktreeStatus, releaseBinding }) {
  // WHY：commit 是既有 schema 字段，继续承载 source commit，避免 serialized receipt 产生第二绑定字段。
  const receipt = {
    version,
    commit: commit ?? artifactManifest?.gitCommit,
    worktreeStatus,
    artifactManifestDigest: sha256OfCanonicalJson(artifactManifestSnapshot(artifactManifest)),
    configurationDigest: sha256OfCanonicalJson(configuration),
  };
  if (releaseBinding) receipt.releaseBinding = releaseBinding;
  return receipt;
}

export function releaseReceiptMatches(receipt, expected) {
  return receipt && expected
    && !Object.hasOwn(receipt, 'sourceCommit')
    && receipt.version === expected.version
    && receipt.commit === expected.commit
    && receipt.worktreeStatus === expected.worktreeStatus
    && receipt.artifactManifestDigest === expected.artifactManifestDigest
    && receipt.configurationDigest === expected.configurationDigest
    && sha256OfCanonicalJson(receipt.releaseBinding ?? null) === sha256OfCanonicalJson(expected.releaseBinding ?? null);
}

const REAL_COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const REAL_DIGEST_PATTERN = /^[0-9a-f]{64}$/;

function isRealCommit(value) {
  return REAL_COMMIT_PATTERN.test(value ?? '') && !/^0{40}$/.test(value);
}

function isDigest(value) {
  return REAL_DIGEST_PATTERN.test(value ?? '');
}

function addReason(reasons, message) {
  if (!reasons.includes(message)) reasons.push(message);
}

function runGit(rootDir, args) {
  const result = spawnSync('git', args, {
    cwd: rootDir,
    env: releaseGitEnvironment(),
    encoding: 'utf8',
    shell: false,
  });
  return {
    code: result.status,
    error: result.error?.message ?? null,
    stdout: String(result.stdout ?? '').trim(),
    stderr: String(result.stderr ?? '').trim(),
  };
}

function readRequiredJson(rootDir, relativePath, reasons) {
  const value = readJsonAtRoot(rootDir, relativePath);
  if (value === null) addReason(reasons, `缺少或无法读取受管 JSON：${relativePath}`);
  return value;
}

function readRequiredFile(rootDir, relativePath, reasons) {
  try {
    assertRegularFilePath(relativePath, { rootDir });
    if (readFileSync(resolve(rootDir, relativePath), 'utf8').trim().length === 0) {
      addReason(reasons, `受管文件为空：${relativePath}`);
    }
  } catch {
    addReason(reasons, `缺少或无法读取受管文件：${relativePath}`);
  }
}

export function resolveVerificationRoot(rootDir) {
  const root = resolve(rootDir);
  const tempPrefix = `${resolve(repoRoot, 'temp')}${sep}`;
  if (root !== resolve(repoRoot) && !root.startsWith(tempPrefix)) {
    throw new Error('验证 root 只能是 repoRoot 或其 temp 子目录。');
  }
  const rootStat = lstatSync(root);
  if (rootStat.isSymbolicLink()) throw new Error('验证 root 不得为 symlink/junction。');
  const realRoot = realpathSync.native(root);
  const top = runGit(root, ['rev-parse', '--show-toplevel']);
  if (top.code !== 0 || realpathSync.native(resolve(top.stdout)) !== realRoot) throw new Error('验证 root 必须精确等于 Git checkout 根目录。');
  return realRoot;
}

const LEGACY_ARCHIVE_PLAN = 'docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md';
const V220_MASTER_ROADMAP_PLAN = 'docs/_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md';

function isV220OrLater(version) {
  const match = /^(\d+)\.(\d+)\.\d+/.exec(String(version ?? ''));
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 2 || (major === 2 && minor >= 20);
}

function defaultArchivePlanPath(version) {
  return isV220OrLater(version) ? V220_MASTER_ROADMAP_PLAN : LEGACY_ARCHIVE_PLAN;
}

export function requiredArchivePaths(version) {
  assertReleaseVersion(version);
  if (version === '2.0.0') return [
    sourceDeclarationAnchorPath(version), archiveReceiptPath(version),
    `reports/build/build-all-${version}.json`,
    `reports/release/${version}/artifact_manifest.json`, `reports/release/${version}/audit_report.json`,
    ...Object.values(candidateArchiveInputPaths(version)),
    `reports/release/${version}/cutover-ready-receipt.json`, `reports/release/${version}/cutover-receipt.json`,
    ...REQUIRED_OFSTD_RELEASE_GATE_NAMES.filter((name) => name !== 'active-sdk').map((name) => `reports/release/${version}/formal-gates/${name}/receipt.json`),
    ...V2_ARCHIVE_PLANS,
    'docs/development/README.md', 'docs/root/log/0000-index-log.md', 'docs/root/progress/0000-index-progress.md',
  ];
  return [
    `baseline/idl/${version}/foundation.json`,
    `baseline/abi/${version}/foundation/c_api_symbols.json`,
    `baseline/abi/${version}/foundation/wasm_exports.json`,
    sourceDeclarationAnchorPath(version),
    archiveReceiptPath(version),
    sdkReceiptArchivePath(version),
    freshReceiptArchivePath(version),
    defaultArchivePlanPath(version),
    `reports/build/build-all-${version}.json`,
    `reports/release/${version}/artifact_manifest.json`,
    `reports/release/${version}/audit_report.json`,
    'docs/development/README.md',
    'docs/root/log/0000-index-log.md',
    'docs/root/progress/0000-index-progress.md',
  ];
}

export function requiredArchiveDiffPaths(version) {
  return requiredArchivePaths(version).filter((path) => path !== sourceDeclarationAnchorPath(version)
    && (version !== '2.0.0' || !V2_ARCHIVE_DOCUMENTS.includes(path)));
}

function parseNameStatusDiff(text) {
  return text.split(/\r?\n/).filter(Boolean).map((line) => {
    const fields = line.split('\t');
    return { status: fields[0] ?? '', path: fields.at(-1) ?? '' };
  });
}

function isAllowedArchivePath(path, version, rootDir) {
  if (!path || path.startsWith('/') || /^[A-Za-z]:\//.test(path) || path.split('/').includes('..')) return false;
  const versionedPrefixes = [
    `baseline/idl/${version}/`,
    `baseline/abi/${version}/`,
    `baseline/release/${version}/`,
    `reports/release/${version}/`,
  ];
  const archivePlan = defaultArchivePlanPath(version);
  const exactPaths = [
    `reports/build/build-all-${version}.json`,
    archivePlan,
    'docs/development/README.md',
    'docs/root/log/0000-index-log.md',
    'docs/root/progress/0000-index-progress.md',
  ];
  if (version === '2.0.0') {
    exactPaths.splice(exactPaths.indexOf(archivePlan), 1);
    exactPaths.push(...V2_ARCHIVE_PLANS);
    if (path.startsWith('.openfsn/')) return isAllowedArchiveDocOperation(rootDir, path);
  }
  return versionedPrefixes.some((prefix) => path.startsWith(prefix)) || exactPaths.includes(path);
}

// source declaration creator 与 final verifier 共用同一排除 anchor 的 tree 算法。
export function sourceTreeDigestAtCommit(rootDir, commit, anchorPath) {
  return treeDigestAtCommit(rootDir, commit, [anchorPath]);
}

export function treeDigestAtCommit(rootDir, commit, excludedPaths = []) {
  const entries = treeEntriesAtCommit(rootDir, commit);
  if (!entries) return null;
  const excluded = new Set(excludedPaths);
  return sha256OfCanonicalJson(entries.filter((entry) => !excluded.has(entry.slice(entry.indexOf('\t') + 1))));
}

export function requiredArchiveDigestAtCommit(rootDir, commit, version) {
  const required = new Set(requiredArchivePaths(version).filter((path) => path !== sourceDeclarationAnchorPath(version) && path !== archiveReceiptPath(version)));
  const entries = treeEntriesAtCommit(rootDir, commit);
  if (!entries) return null;
  return sha256OfCanonicalJson(entries.filter((entry) => required.has(entry.slice(entry.indexOf('\t') + 1))));
}

function treeEntriesAtCommit(rootDir, commit) {
  try {
    // WHY：完整 Git tree 可超过 Node 默认缓冲上限，避免把 ENOBUFS 折成校验失败。
    const result = spawnSync('git', ['ls-tree', '-r', '-z', commit], { cwd: rootDir, env: releaseGitEnvironment(), encoding: 'buffer', shell: false, maxBuffer: 16 * 1024 * 1024 });
    if (result.error || result.status !== 0 || !Buffer.isBuffer(result.stdout)) return null;
    return result.stdout.toString('utf8').split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

function verifyRequiredArchiveFileTypes(rootDir, archiveCommit, version, reasons) {
  const entries = treeEntriesAtCommit(rootDir, archiveCommit);
  if (!entries) {
    addReason(reasons, '无法读取 archive F Git tree mode，禁止验证 required 文件类型。');
    return;
  }
  const modeByPath = new Map(entries.map((entry) => [entry.slice(entry.indexOf('\t') + 1), entry.slice(0, entry.indexOf(' '))]));
  for (const path of requiredArchivePaths(version)) {
    try {
      assertRegularFilePath(path, { rootDir });
    } catch (error) {
      addReason(reasons, `archive required path 非普通文件或越出 root：${path}：${error.message}`);
    }
    const mode = modeByPath.get(path);
    if (!mode) addReason(reasons, `archive commit F 缺少 required Git tree entry：${path}`);
    else if (!['100644', '100755'].includes(mode)) addReason(reasons, `archive required path 必须是普通文件：${path} mode=${mode}`);
  }
}

function readSourceDeclarationAtCommit(rootDir, commit, anchorPath, reasons) {
  const result = runGit(rootDir, ['show', `${commit}:${anchorPath}`]);
  if (result.code !== 0 || result.stdout.length === 0) {
    addReason(reasons, `source declaration anchor 不存在于 source tree S：${anchorPath}`);
    return null;
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    addReason(reasons, `source declaration anchor 不是有效 JSON：${anchorPath}`);
    return null;
  }
}

function validateSourceDeclarationAnchor(anchor, version, expectedSourceTree, reasons) {
  if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)) {
    addReason(reasons, 'source declaration anchor 缺失或不是对象。');
    return null;
  }
  if (anchor.version !== version) addReason(reasons, 'source declaration anchor version 与 release version 不一致。');
  const anchorKeys = Object.keys(anchor).sort();
  const expectedAnchorKeys = ['requiredGates', 'sessionId', 'sourceTree', 'version'];
  if (JSON.stringify(anchorKeys) !== JSON.stringify(expectedAnchorKeys)) {
    addReason(reasons, 'source declaration anchor 字段集合不精确。');
  }
  if (!isDigest(anchor.sourceTree)) addReason(reasons, 'source declaration anchor sourceTree 不是有效 SHA-256。');
  if (!expectedSourceTree) {
    addReason(reasons, '无法从 source commit S 计算 sourceTree digest（git ls-tree 失败）。');
  } else if (anchor.sourceTree !== expectedSourceTree) {
    addReason(reasons, 'source declaration anchor sourceTree 与 source commit S 的 tree 不一致。');
  }
  if (typeof anchor.sessionId !== 'string' || anchor.sessionId.length === 0) {
    addReason(reasons, 'source declaration anchor 缺少 sessionId。');
  }
  const expectedGates = [...REQUIRED_OFSTD_RELEASE_GATE_NAMES];
  if (!Array.isArray(anchor.requiredGates)
    || JSON.stringify(anchor.requiredGates) !== JSON.stringify(expectedGates)) {
    addReason(reasons, 'source declaration anchor requiredGates 未精确绑定 canonical required gate 集合。');
  }
  if (!isDigest(anchor.sourceTree) || typeof anchor.sessionId !== 'string' || anchor.sessionId.length === 0) return null;
  return anchor;
}

function sameReleaseBinding(actual, expected) {
  return actual && expected
    && JSON.stringify(Object.keys(actual).sort()) === JSON.stringify(['anchorDigest', 'anchorPath', 'sessionId', 'sourceTree'])
    && actual.anchorPath === expected.anchorPath
    && actual.anchorDigest === expected.anchorDigest
    && actual.sessionId === expected.sessionId
    && actual.sourceTree === expected.sourceTree;
}

function verifyEvidenceBinding(actual, expected, label, reasons) {
  if (!sameReleaseBinding(actual, expected)) {
    addReason(reasons, `${label} 未绑定同一 source declaration anchor digest/session/tree。`);
  }
}

function verifyArchiveDiff(rootDir, sourceCommit, archiveCommit, version, reasons) {
  const mergeBase = runGit(rootDir, ['merge-base', '--is-ancestor', sourceCommit, archiveCommit]);
  if (mergeBase.code !== 0) addReason(reasons, '无法证明 source commit S 是 archive commit F 的祖先。');
  const diff = runGit(rootDir, ['diff', '--name-status', sourceCommit, archiveCommit, '--']);
  if (diff.code !== 0 || diff.stdout.length === 0) {
    addReason(reasons, '缺少 S 到 F 的真实 archive diff。');
    return;
  }
  const entries = parseNameStatusDiff(diff.stdout);
  for (const entry of entries) {
    if (entry.status === 'D' || !['A', 'M'].includes(entry.status)) {
      addReason(reasons, `archive diff 含禁止状态 ${entry.status}：${entry.path}`);
    }
    if (!isAllowedArchivePath(entry.path, version, rootDir)) addReason(reasons, `archive diff 包含白名单外路径：${entry.path}`);
  }
  if (version === '2.0.0') verifyArchiveDocOperationChains({ rootDir, sourceCommit, archiveCommit, paths: entries.map((entry) => entry.path) });
  const anchorPath = sourceDeclarationAnchorPath(version);
  if (entries.some((entry) => entry.path === anchorPath)) {
    addReason(reasons, 'source declaration anchor 必须预先存在于 S，archive F 不得篡改。');
  }
  for (const path of requiredArchiveDiffPaths(version)) {
    if (!entries.some((entry) => entry.path === path)) addReason(reasons, `archive diff 缺少 required archive 路径：${path}`);
  }
  for (const path of requiredArchivePaths(version)) {
    if (!existsSync(resolve(rootDir, path))) addReason(reasons, `archive commit F 缺少 required 文件：${path}`);
  }
}

function verifyFinalReleaseBindingModel({ version, rootDir, sourceCommit, archiveCommit, worktreeStatus, manifest, auditReport, buildReport, configuration, anchor, anchorPath, reasons, archiveContext }) {
  if (!isRealCommit(sourceCommit)) addReason(reasons, 'manifest.gitCommit 缺失、格式无效或为零 source commit。');
  if (!isRealCommit(archiveCommit)) addReason(reasons, 'archive HEAD 缺失、格式无效或为零 commit。');
  if (isRealCommit(sourceCommit) && sourceCommit === archiveCommit) addReason(reasons, 'source commit S 与 archive commit F 必须是不同提交。');
  if (worktreeStatus !== '') addReason(reasons, 'archive commit F 的 checkout 必须 clean。');
  if (!manifest || manifest.version !== version || manifest.gitCommit !== sourceCommit) {
    addReason(reasons, 'artifact manifest version/gitCommit 未绑定 release source S。');
  }
  try {
    const schemaFailures = validateAgainstSchema(manifest, loadSchema(MANIFEST_SCHEMA));
    schemaFailures.forEach((failure) => addReason(reasons, `artifact manifest schema 无效：${failure}`));
  } catch (error) {
    addReason(reasons, `artifact manifest schema 无法校验：${error.message}`);
  }
  for (const failure of validateOfstdArtifactManifest(manifest, { rootDir, verifyFiles: true, ...(archiveContext ? { outputRoot: archiveContext.outputRoot, deliveryRoot: archiveContext.deliveryRoot, layout: archiveContext.layout } : {}) })) {
    addReason(reasons, `artifact manifest 语义无效：${failure}`);
  }
  const consumerManifest = readJsonAtRoot(rootDir, archiveContext?.consumerPath ?? 'dist/sdk/consumer/consumer-manifest.json');
  for (const failure of validateOfstdConsumerManifest(consumerManifest, { rootDir })) {
    addReason(reasons, `consumer manifest 语义无效：${failure}`);
  }
  if (!auditReport || auditReport.version !== version || auditReport.status !== 'passed') {
    addReason(reasons, 'audit report 缺失、版本不一致或未达到 passed。');
  }
  try {
    const schemaFailures = validateAgainstSchema(auditReport, loadSchema(AUDIT_SCHEMA));
    schemaFailures.forEach((failure) => addReason(reasons, `audit report schema 无效：${failure}`));
  } catch (error) {
    addReason(reasons, `audit report schema 无法校验：${error.message}`);
  }
  if (auditReport?.blockingItems?.length > 0) addReason(reasons, 'audit report 存在 blockingItems。');
  if (auditReport?.artifacts?.manifest !== `reports/release/${version}/artifact_manifest.json`) {
    addReason(reasons, 'audit report 未指向当前 release artifact manifest。');
  }
  if (!buildReport || buildReport.version !== version || buildReport.status !== 'passed') {
    addReason(reasons, 'build-all report 缺失、版本不一致或未达到 passed。');
  }
  if (buildReport?.reports?.artifactManifest !== `reports/release/${version}/artifact_manifest.json`
    || buildReport?.reports?.auditReport !== `reports/release/${version}/audit_report.json`) {
    addReason(reasons, 'build-all report 未指向当前 release manifest/audit。');
  }
  const expectedReleaseBinding = anchor ? createReleaseBinding({ version, anchorPath, anchor }) : null;
  verifyEvidenceBinding(manifest?.releaseBinding, expectedReleaseBinding, 'artifact manifest', reasons);
  verifyEvidenceBinding(buildReport?.releaseBinding, expectedReleaseBinding, 'build-all report', reasons);
  if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration)) {
    addReason(reasons, 'release configuration 缺失，无法验证 configuration digest。');
  }
  const expectedManifestDigest = manifest ? sha256OfCanonicalJson(artifactManifestSnapshot(manifest)) : null;
  const expectedConfigurationDigest = configuration ? sha256OfCanonicalJson(configuration) : null;
  const gates = Array.isArray(auditReport?.gates) ? auditReport.gates : [];
  const gateNames = gates.map((gate) => gate?.name);
  const expectedGateNames = [...REQUIRED_OFSTD_RELEASE_GATE_NAMES].sort();
  const actualGateNames = [...gateNames].sort();
  if (JSON.stringify(actualGateNames) !== JSON.stringify(expectedGateNames)) {
    const missing = expectedGateNames.filter((name) => !gateNames.includes(name));
    const duplicates = gateNames.filter((name, index) => gateNames.indexOf(name) !== index);
    addReason(reasons, `audit required gate 集合不完整或重复：missing=${missing.join(',') || 'none'} duplicates=${[...new Set(duplicates)].join(',') || 'none'}`);
  }
  if (gates.length === 0) addReason(reasons, 'audit report 缺少 required gate receipts。');
  const formalReceiptMode = gates.some((gate) => gate?.receipt?.receiptType === 'formal-gate-receipt');
  for (const gate of gates) {
    if (version === '2.0.0') {
      const originalReceipt = readJsonAtRoot(rootDir, `reports/release/${version}/formal-gates/${gate.name}/receipt.json`);
      const commonBinding = createReleaseReceipt({ version, artifactManifest: manifest, configuration, commit: sourceCommit, worktreeStatus: '', releaseBinding: expectedReleaseBinding });
      if (!originalReceipt || sha256OfCanonicalJson(bindFormalGateReceipt(originalReceipt, commonBinding)) !== sha256OfCanonicalJson(gate.receipt)) addReason(reasons, `gate ${gate.name} archive receipt 与 audit 原件不一致`);
    }
    if (gate.status !== 'passed') addReason(reasons, `gate ${gate.name ?? 'unknown'} 未达到 passed。`);
    const receipt = gate.receipt;
    if (!receipt || !isRealCommit(receipt.commit) || receipt.commit !== sourceCommit) {
      addReason(reasons, `gate ${gate.name ?? 'unknown'} receipt 未绑定同一 source commit S。`);
    }
    if (receipt?.version !== version || receipt?.worktreeStatus !== '') {
      addReason(reasons, `gate ${gate.name ?? 'unknown'} receipt 未绑定同一 clean release source。`);
    }
    verifyEvidenceBinding(receipt?.releaseBinding, expectedReleaseBinding, `gate ${gate.name ?? 'unknown'} receipt`, reasons);
    if (!isDigest(receipt?.artifactManifestDigest) || receipt.artifactManifestDigest !== expectedManifestDigest) {
      addReason(reasons, `gate ${gate.name ?? 'unknown'} receipt manifest digest 与磁盘 manifest 不一致。`);
    }
    if (!isDigest(receipt?.configurationDigest) || receipt.configurationDigest !== expectedConfigurationDigest) {
      addReason(reasons, `gate ${gate.name ?? 'unknown'} receipt configuration digest 与磁盘 configuration 不一致。`);
    }
    if (formalReceiptMode) {
      for (const reason of validateFormalGateReceipt(receipt, {
        gateName: gate.name,
        expectedCommit: sourceCommit,
        expectedSourceBinding: {
          commit: sourceCommit,
          worktreeStatus: '',
          releaseBinding: expectedReleaseBinding,
        },
        ...(archiveContext ? { rootDir, environment: {}, archiveRelocation: archiveContext.archiveRelocation,
          expectedCandidateStage: candidateOfstdFormalReadbackStage(gate.name)?.stageName } : {}),
      })) addReason(reasons, `gate ${gate.name ?? 'unknown'} formal receipt：${reason}`);
    }
  }
}

// WHY：只从 F 的真实 Git tree 与受管文件读取输入，避免调用方伪造 topology、diff 或 required 路径。
export function verifyFinalReleaseBinding({ version, rootDir = repoRoot } = {}) {
  let root;
  try {
    root = resolveVerificationRoot(rootDir);
  } catch (error) {
    return { status: 'NO-GO', reasons: [error.message] };
  }
  const reasons = [];
  try {
    assertReleaseVersion(version);
  } catch (error) {
    return { status: 'NO-GO', reasons: [error.message] };
  }
  const headResult = runGit(root, ['rev-parse', '--verify', 'HEAD']);
  const archiveCommit = headResult.code === 0 ? headResult.stdout : '';
  const statusResult = runGit(root, ['status', '--porcelain=v1']);
  const worktreeStatus = statusResult.code === 0 ? statusResult.stdout : null;
  if (!isRealCommit(archiveCommit)) addReason(reasons, '无法从 Git 读取真实 archive HEAD。');
  if (worktreeStatus === null) addReason(reasons, '无法读取 archive checkout 状态。');
  else if (worktreeStatus !== '') addReason(reasons, 'archive commit F 的 checkout 必须 clean。');
  if (isRealCommit(archiveCommit)) verifyRequiredArchiveFileTypes(root, archiveCommit, version, reasons);
  const manifestPath = `reports/release/${version}/artifact_manifest.json`;
  const auditPath = `reports/release/${version}/audit_report.json`;
  const buildPath = `reports/build/build-all-${version}.json`;
  const manifest = readRequiredJson(root, manifestPath, reasons);
  const auditReport = readRequiredJson(root, auditPath, reasons);
  const buildReport = readRequiredJson(root, buildPath, reasons);
  for (const path of requiredArchivePaths(version)) {
    if (path.endsWith('.json')) readRequiredJson(root, path, reasons);
    else readRequiredFile(root, path, reasons);
  }
  let configuration = null;
  try {
    configuration = loadOfstdConfigurationAtRoot(root);
  } catch (error) {
    addReason(reasons, `无法读取 release configuration：${error.message}`);
  }
  const sourceCommit = manifest?.gitCommit;
  const archiveReceipt = readJsonAtRoot(root, archiveReceiptPath(version));
  const anchorPath = sourceDeclarationAnchorPath(version);
  const expectedSourceTree = isRealCommit(sourceCommit)
    ? sourceTreeDigestAtCommit(root, sourceCommit, anchorPath)
    : null;
  let archiveContext = null;
  try {
    archiveContext = readCandidateArchiveLayout({ rootDir: root, version, sourceCommit, expectedSourceTree, archiveBinding: archiveReceipt?.candidateArchive, auditReport });
    if (archiveContext && (archiveReceipt.sdkReceiptDigest !== archiveContext.sdkReceiptDigest || archiveReceipt.freshReceiptDigest !== archiveContext.freshReceiptDigest)) addReason(reasons, 'archive SDK/fresh receipt digest 与归档原件不一致');
  } catch (error) {
    addReason(reasons, `candidate archive 布局或原件无效：${error.message}`);
  }
  const archiveTree = isRealCommit(archiveCommit) ? treeDigestAtCommit(root, archiveCommit, [archiveReceiptPath(version)]) : null;
  const requiredArchiveDigest = isRealCommit(archiveCommit) ? requiredArchiveDigestAtCommit(root, archiveCommit, version) : null;
  if (archiveReceipt) {
    for (const failure of validateArchiveReceiptBinding(archiveReceipt, { version, sourceCommit, archiveTree, requiredArchiveDigest })) {
      addReason(reasons, failure);
    }
  }
  const anchor = isRealCommit(sourceCommit)
    ? validateSourceDeclarationAnchor(
      readSourceDeclarationAtCommit(root, sourceCommit, anchorPath, reasons),
      version,
      expectedSourceTree,
      reasons,
    )
    : null;
  if (anchor && !existsSync(resolve(root, anchorPath))) {
    addReason(reasons, `archive commit F 缺少 source declaration anchor：${anchorPath}`);
  }
  if (anchor) {
    const archiveAnchor = readJsonAtRoot(root, anchorPath);
    if (sha256OfCanonicalJson(archiveAnchor) !== sha256OfCanonicalJson(anchor)) {
      addReason(reasons, 'archive F 的 source declaration anchor 与 S 中 anchor 不一致。');
    }
    if (archiveReceipt) {
      const expectedBinding = createReleaseBinding({ version, anchorPath, anchor });
      for (const failure of validateArchiveReceiptBinding(archiveReceipt, {
        version,
        sourceCommit,
        archiveTree,
        requiredArchiveDigest,
        releaseBinding: expectedBinding,
      })) addReason(reasons, failure);
    }
  }
  try {
    verifyFinalReleaseBindingModel({
      version,
      rootDir: root,
      sourceCommit,
      archiveCommit,
      worktreeStatus,
      manifest,
      auditReport,
      buildReport,
      configuration,
      anchor,
      anchorPath,
      reasons,
      archiveContext,
    });
  } catch (error) {
    addReason(reasons, `final release binding malformed evidence：${error.message}`);
  }
  if (isRealCommit(sourceCommit) && isRealCommit(archiveCommit)) {
    try {
      verifyArchiveDiff(root, sourceCommit, archiveCommit, version, reasons);
    } catch (error) {
      addReason(reasons, `archive diff malformed evidence：${error.message}`);
    }
  }
  return { status: reasons.length === 0 ? 'GO' : 'NO-GO', reasons, sourceCommit, archiveCommit, archiveTree, requiredArchiveDigest, releaseBinding: manifest?.releaseBinding ?? null,
    ...(archiveContext ? { evidenceScope: 'historical-source-archive', currentEnvironmentExecuted: false } : {}) };
}
