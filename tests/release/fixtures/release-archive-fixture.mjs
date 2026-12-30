// 统一构造真实 Git 提交图夹具，保证归档绑定测试使用同一证据布局。
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

import { expectedArtifacts } from '../../../scripts/release/lib/ofstd-artifacts.mjs';
import {
  archiveReceiptPath,
  createReleaseBinding,
  freshReceiptArchivePath,
  requiredArchiveDigestAtCommit,
  requiredArchivePaths,
  sdkReceiptArchivePath,
  sourceDeclarationAnchorPath,
  treeDigestAtCommit,
  REQUIRED_OFSTD_RELEASE_GATE_NAMES,
  verifyFinalReleaseBinding,
} from '../../../scripts/release/lib/release-binding.mjs';
import { calculateReceiptDigest } from '../../../scripts/release/lib/receipt-contract.mjs';
import { repoRoot, sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';

const VERSION = '1.0.0';

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false });
  if (result.status !== 0) throw new Error(`${args.join(' ')}: ${result.stderr ?? ''}`);
  return String(result.stdout ?? '').trim();
}

function writeJson(root, path, value) {
  const absolute = resolve(root, path);
  mkdirSync(resolve(absolute, '..'), { recursive: true });
  writeFileSync(absolute, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function writeText(root, path, value) {
  const absolute = resolve(root, path);
  mkdirSync(resolve(absolute, '..'), { recursive: true });
  writeFileSync(absolute, value, 'utf8');
}

function tools() {
  const digest = 'a'.repeat(64);
  const record = (command) => ({ command, version: VERSION, sourceDigest: digest });
  return {
    compiler: record('fixture compiler'), generator: record('fixture generator'), runtime: record('fixture runtime'),
    emscripten: { ...record('fixture emcc'), path: 'fixture/emcc', root: 'fixture/emsdk', rootDigest: digest, emcc: { path: 'fixture/emcc', version: VERSION, sourceDigest: digest }, emxx: { path: 'fixture/em++', version: VERSION, sourceDigest: digest }, cmake: { path: 'fixture/Emscripten.cmake', sourceDigest: digest } },
    node: record('fixture node'), cmake: record('fixture cmake'),
  };
}

function createArtifactFiles(root) {
  const entries = [];
  for (const spec of expectedArtifacts(VERSION, { moduleName: 'ofstd', rootDir: root })) {
    const bytes = Buffer.from(`fixture artifact: ${spec.path}\n`, 'utf8');
    const path = resolve(root, spec.path);
    mkdirSync(resolve(path, '..'), { recursive: true });
    writeFileSync(path, bytes);
    entries.push({ path: spec.path, kind: spec.kind, module: spec.module, platform: spec.platform, arch: spec.arch, sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length });
  }
  const composition = { contractUnits: ['foundation'], sdkTargets: ['ts', 'cpp_sdk'] };
  writeJson(root, 'dist/sdk/consumer/consumer-manifest.json', { modules: [{ id: 'foundation', sdkTargets: composition.sdkTargets }], targets: composition.sdkTargets.map((id) => ({ id })) });
  return entries.map((entry) => entry.path === 'dist/sdk/consumer/consumer-manifest.json'
    ? { ...entry, sha256: createHash('sha256').update(readFileSync(resolve(root, entry.path))).digest('hex'), sizeBytes: readFileSync(resolve(root, entry.path)).length }
    : entry);
}

export function createReleaseArchiveFixture({ root = resolve(repoRoot, 'temp', `release-archive-fixture-${process.pid}-${Date.now()}`) } = {}) {
  mkdirSync(root, { recursive: true });
  git(root, ['init', '-q']);
  git(root, ['config', 'user.email', 'codex@example.invalid']);
  git(root, ['config', 'user.name', 'Codex Test']);
  writeText(root, 'README.md', '本目录由 release archive integration 测试独占，测试结束后清理。\n');
  writeJson(root, 'ofsl/registry/modules.json', {
    modules: { foundation: { sdkSurface: 'Foundation', sdkTargets: ['ts', 'cpp_sdk'] } },
    sdkCompositions: { ofstd: { sdkSurface: 'foundation', contractUnits: ['foundation'], sdkTargets: ['ts', 'cpp_sdk'], matrix: { tier1: ['wasm', 'cpp'], tier2: [], vectorCoverage: 'full' } } },
  });
  writeJson(root, 'ofsl/registry/sdk-targets.json', { targets: [{ id: 'ts', supportStatus: 'active', matrixAdapter: 'wasm', distSegment: 'ts', pack: { kind: 'npm' } }, { id: 'cpp_sdk', supportStatus: 'active', matrixAdapter: 'cpp', distSegment: 'cpp_sdk', pack: { kind: 'none' } }] });
  writeText(root, 'packages/codegen-kit/package.json', readFileSync(resolve(repoRoot, 'packages/codegen-kit/package.json'), 'utf8'));
  writeText(root, 'src/source.mjs', 'export const source = true;\n');
  const artifacts = createArtifactFiles(root);
  git(root, ['add', '.']);
  git(root, ['commit', '-qm', 'source-base']);
  const sourceBase = git(root, ['rev-parse', 'HEAD']);
  const anchorPath = sourceDeclarationAnchorPath(VERSION);
  const anchor = { version: VERSION, sourceTree: treeDigestAtCommit(root, sourceBase, [anchorPath]), sessionId: 'fixture-session', requiredGates: [...REQUIRED_OFSTD_RELEASE_GATE_NAMES] };
  writeJson(root, anchorPath, anchor);
  git(root, ['add', '.']);
  git(root, ['commit', '-qm', 'source-anchor']);
  const sourceCommit = git(root, ['rev-parse', 'HEAD']);
  const releaseBinding = createReleaseBinding({ version: VERSION, anchorPath, anchor });
  const manifest = { version: VERSION, gitCommit: sourceCommit, module: 'ofstd', artifacts, toolVersions: tools(), sbom: [], releaseBinding };
  const configuration = { module: 'ofstd', sdkSurface: 'foundation', contractUnits: ['foundation'], activeTargets: ['ts', 'cpp_sdk'], activeAdapters: ['wasm', 'cpp'], tier1: ['wasm', 'cpp'], tier2: [], vectorCoverage: 'full', frozenTargets: [] };
  const receipt = { version: VERSION, commit: sourceCommit, worktreeStatus: '', artifactManifestDigest: sha256OfCanonicalJson(manifest), configurationDigest: sha256OfCanonicalJson(configuration), releaseBinding };
  const gates = [...REQUIRED_OFSTD_RELEASE_GATE_NAMES].map((name) => ({ name, status: 'passed', receipt }));
  writeJson(root, `reports/release/${VERSION}/artifact_manifest.json`, manifest);
  writeJson(root, `reports/release/${VERSION}/audit_report.json`, { version: VERSION, status: 'passed', blockingItems: [], gates, baselines: { againstVersion: '0.8.0', idl: 'diffed', abi: 'diffed' }, artifacts: { manifest: `reports/release/${VERSION}/artifact_manifest.json` } });
  writeJson(root, `reports/build/build-all-${VERSION}.json`, { version: VERSION, status: 'passed', releaseBinding, reports: { artifactManifest: `reports/release/${VERSION}/artifact_manifest.json`, auditReport: `reports/release/${VERSION}/audit_report.json` } });
  for (const path of [`docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md`, 'docs/development/README.md', 'docs/root/log/0000-index-log.md', 'docs/root/progress/0000-index-progress.md']) writeText(root, path, 'fixture\n');
  for (const path of [`baseline/idl/${VERSION}/foundation.json`, `baseline/abi/${VERSION}/foundation/c_api_symbols.json`, `baseline/abi/${VERSION}/foundation/wasm_exports.json`]) writeJson(root, path, {});
  const sdkReceipt = { receiptType: 'sdk-package-receipt', status: 'GO', version: VERSION, sourceCommit, finalCommit: sourceCommit, sourceWorktreeStatus: '', finalWorktreeStatus: '' };
  sdkReceipt.receiptDigest = calculateReceiptDigest(sdkReceipt);
  const freshReceipt = { receiptType: 'fresh-offline-consumers-receipt', status: 'GO', laneStatus: 'FRESH_OFFLINE_CONSUMER_RECEIPT', version: VERSION, commit: sourceCommit, finalCommit: sourceCommit, sourceWorktreeStatus: '', finalWorktreeStatus: '' };
  freshReceipt.receiptDigest = calculateReceiptDigest(freshReceipt);
  writeJson(root, sdkReceiptArchivePath(VERSION), sdkReceipt);
  writeJson(root, freshReceiptArchivePath(VERSION), freshReceipt);
  git(root, ['add', '.']);
  const indexTree = git(root, ['write-tree']);
  const archiveReceipt = { receiptType: 'archive-receipt', status: 'GO', version: VERSION, sourceCommit, archiveTree: treeDigestAtCommit(root, indexTree, [archiveReceiptPath(VERSION)]), releaseBinding, requiredArchiveDigest: requiredArchiveDigestAtCommit(root, indexTree, VERSION), sdkReceiptDigest: sdkReceipt.receiptDigest, freshReceiptDigest: freshReceipt.receiptDigest };
  archiveReceipt.receiptDigest = calculateReceiptDigest(archiveReceipt);
  writeJson(root, archiveReceiptPath(VERSION), archiveReceipt);
  git(root, ['add', '.']);
  git(root, ['commit', '-qm', 'archive']);
  const archiveCommit = git(root, ['rev-parse', 'HEAD']);
  return { root, sourceCommit, archiveCommit, archiveReceipt, manifest, releaseBinding, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

export function verifyReleaseArchiveFixture(fixture) {
  return verifyFinalReleaseBinding({ version: VERSION, rootDir: fixture.root });
}
