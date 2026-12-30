import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { createSourceDeclaration } from '../../../scripts/release/create-source-declaration.mjs';
import { releaseBindingAtRoot, verifyFinalReleaseBinding } from '../../../scripts/release/lib/release-binding.mjs';
import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import { runPostPublishReadback } from './check-post-publish.mjs';
import { canonicalReceiptDigest, validatePostPublishEvidence } from '../../../scripts/release/lib/post-publish-binding.mjs';
import { createReleaseArchiveFixture, verifyReleaseArchiveFixture } from '../../release/fixtures/release-archive-fixture.mjs';

const version = '1.0.0';
let fixtureIndex = 0;

function runGit(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr ?? ''}`);
  return String(result.stdout ?? '').trim();
}

function createGitFixture() {
  const root = resolve(repoRoot, 'temp', `release-go-archive-${process.pid}-${++fixtureIndex}`);
  mkdirSync(root, { recursive: true });
  runGit(root, ['init', '-q']);
  runGit(root, ['config', 'user.email', 'codex@example.invalid']);
  runGit(root, ['config', 'user.name', 'Codex Test']);
  writeFileSync(resolve(root, 'source.txt'), 'source\n', 'utf8');
  runGit(root, ['add', '.']);
  runGit(root, ['commit', '-qm', 'source']);
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('source anchor creator clean write excludes anchor from sourceTree and binds after commit', () => {
  const fixture = createGitFixture();
  try {
    const created = createSourceDeclaration({ version, rootDir: fixture.root, sessionId: 'integration-session' });
    assert.equal(created.status, 'CREATED', created.reasons?.join('\n'));
    assert.equal(existsSync(resolve(fixture.root, created.anchorPath)), true);
    const preCommit = created.preSourceCommit;
    runGit(fixture.root, ['add', created.anchorPath]);
    runGit(fixture.root, ['commit', '-qm', 'source declaration']);
    const sourceCommit = runGit(fixture.root, ['rev-parse', 'HEAD']);
    assert.notEqual(sourceCommit, preCommit);
    assert.deepEqual(releaseBindingAtRoot(version, { rootDir: fixture.root, commit: sourceCommit }), {
      anchorPath: created.anchorPath,
      anchorDigest: created.anchorDigest,
      sessionId: created.sessionId,
      sourceTree: created.sourceTree,
    });
  } finally {
    fixture.cleanup();
  }
});

test('source anchor creator refuses existing anchor and dirty pre-S checkout', () => {
  const existing = createGitFixture();
  try {
    const created = createSourceDeclaration({ version, rootDir: existing.root, sessionId: 'existing-session' });
    runGit(existing.root, ['add', created.anchorPath]);
    runGit(existing.root, ['commit', '-qm', 'anchor']);
    const before = readFileSync(resolve(existing.root, created.anchorPath), 'utf8');
    const refused = createSourceDeclaration({ version, rootDir: existing.root, sessionId: 'replacement' });
    assert.equal(refused.status, 'NO-GO');
    assert.match(refused.reasons.join('\n'), /覆盖|存在|anchor/i);
    assert.equal(readFileSync(resolve(existing.root, created.anchorPath), 'utf8'), before);
  } finally {
    existing.cleanup();
  }
  const dirty = createGitFixture();
  try {
    writeFileSync(resolve(dirty.root, 'source.txt'), 'dirty\n', 'utf8');
    const refused = createSourceDeclaration({ version, rootDir: dirty.root, sessionId: 'dirty-session' });
    assert.equal(refused.status, 'NO-GO');
    assert.match(refused.reasons.join('\n'), /clean|dirty/i);
    assert.equal(existsSync(resolve(dirty.root, 'reports/release/1.0.0/source-declaration.json')), false);
  } finally {
    dirty.cleanup();
  }
});

test('final binding thin CLI is read-only and fail-closed on incomplete F', () => {
  const fixture = createGitFixture();
  try {
    const result = spawnSync(process.execPath, [
      'scripts/release/check-final-release-binding.mjs',
      '--version', version,
      '--root', fixture.root,
    ], { cwd: repoRoot, encoding: 'utf8', shell: false });
    assert.equal(result.status, 1);
    assert.match(`${result.stdout}\n${result.stderr}`, /NO-GO|缺少|required/i);
    assert.deepEqual(runGit(fixture.root, ['status', '--porcelain=v1']), '');
  } finally {
    fixture.cleanup();
  }
});

function postPublishFixture() {
  const fixture = createGitFixture();
  const sourceCommit = runGit(fixture.root, ['rev-parse', 'HEAD']);
  writeFileSync(resolve(fixture.root, 'archive.txt'), 'archive\n', 'utf8');
  runGit(fixture.root, ['add', '.']);
  runGit(fixture.root, ['commit', '-qm', 'archive']);
  const archiveCommit = runGit(fixture.root, ['rev-parse', 'HEAD']);
  return { ...fixture, sourceCommit, archiveCommit };
}

test('post-publish tag readback distinguishes absent, lightweight, wrong and valid annotated tags', () => {
  for (const mode of ['absent', 'lightweight', 'wrong', 'annotated']) {
    const fixture = postPublishFixture();
    try {
      if (mode === 'lightweight' || mode === 'annotated') runGit(fixture.root, mode === 'annotated' ? ['tag', '-a', 'v1.0.0', '-m', 'release'] : ['tag', 'v1.0.0']);
      if (mode === 'wrong') {
        runGit(fixture.root, ['reset', '--hard', '-q', fixture.sourceCommit]);
        runGit(fixture.root, ['tag', 'v1.0.0']);
        runGit(fixture.root, ['reset', '--hard', '-q', fixture.archiveCommit]);
      }
      const result = runPostPublishReadback({
        version,
        rootDir: fixture.root,
        finalVerifier: () => ({ status: 'GO', sourceCommit: fixture.sourceCommit, archiveCommit: fixture.archiveCommit, reasons: [] }),
      });
      assert.equal(result.status, 'NO-GO');
      if (mode === 'annotated') {
        assert.equal(result.tag.type, 'tag');
        assert.equal(result.tag.commit, fixture.archiveCommit);
      } else {
        assert.match(result.reasons.join('\n'), /annotated tag|tag|receipt/i);
      }
    } finally {
      fixture.cleanup();
    }
  }
});

test('post-publish remote adapter is never called by default and only called when --remote is explicit', () => {
  const fixture = postPublishFixture();
  try {
    runGit(fixture.root, ['tag', '-a', 'v1.0.0', '-m', 'release']);
    let calls = 0;
    const local = runPostPublishReadback({
      version,
      rootDir: fixture.root,
      finalVerifier: () => ({ status: 'GO', sourceCommit: fixture.sourceCommit, archiveCommit: fixture.archiveCommit, reasons: [] }),
      remoteAdapter: () => { calls += 1; return { status: 'GO' }; },
    });
    assert.equal(local.status, 'NO-GO');
    assert.equal(calls, 0);
    const remote = runPostPublishReadback({
      version,
      rootDir: fixture.root,
      remote: true,
      finalVerifier: () => ({ status: 'GO', sourceCommit: fixture.sourceCommit, archiveCommit: fixture.archiveCommit, reasons: [] }),
      remoteAdapter: (input) => { calls += 1; assert.equal(input.archiveCommit, fixture.archiveCommit); return { status: 'GO' }; },
    });
    assert.equal(remote.status, 'NO-GO');
    assert.equal(calls, 1);
  } finally {
    fixture.cleanup();
  }
});

test('post-publish archive receipt tamper is NO-GO and read-only', () => {
  const fixture = postPublishFixture();
  try {
    runGit(fixture.root, ['tag', '-a', 'v1.0.0', '-m', 'release']);
    const receiptPath = resolve(fixture.root, 'reports/release/1.0.0/archive_receipt.json');
    mkdirSync(resolve(receiptPath, '..'), { recursive: true });
    writeFileSync(receiptPath, `${JSON.stringify({
      receiptType: 'archive-receipt',
      status: 'GO',
      version,
      tag: 'v1.0.0',
      sourceCommit: fixture.sourceCommit,
      archiveCommit: fixture.archiveCommit,
      receiptDigest: 'f'.repeat(64),
    }, null, 2)}\n`, 'utf8');
    const before = readFileSync(receiptPath, 'utf8');
    const result = runPostPublishReadback({
      version,
      rootDir: fixture.root,
      finalVerifier: () => ({ status: 'GO', sourceCommit: fixture.sourceCommit, archiveCommit: fixture.archiveCommit, reasons: [] }),
    });
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /digest|archive receipt|package|SDK|fresh/i);
    assert.equal(readFileSync(receiptPath, 'utf8'), before);
  } finally {
    fixture.cleanup();
  }
});

test('真实 S/F fixture 使用 production final verifier，并完成 annotated F post-publish 正向绑定', () => {
  const fixture = createReleaseArchiveFixture();
  try {
    const final = verifyReleaseArchiveFixture(fixture);
    assert.equal(final.status, 'GO', final.reasons.join('\n'));
    runGit(fixture.root, ['tag', '-a', 'v1.0.0', '-m', 'release']);
    const sdk = { receiptType: 'sdk-package-receipt', status: 'GO', version, sourceCommit: fixture.sourceCommit, sourceWorktreeStatus: '', finalWorktreeStatus: '' };
    sdk.receiptDigest = canonicalReceiptDigest(sdk);
    const fresh = { receiptType: 'fresh-offline-consumers-receipt', status: 'GO', version, commit: fixture.sourceCommit, finalCommit: fixture.sourceCommit, sourceWorktreeStatus: '', finalWorktreeStatus: '' };
    fresh.receiptDigest = canonicalReceiptDigest(fresh);
    const packageEvidence = [{ path: 'dist/_artifacts/openfsn-ofstd-1.0.0.tgz', name: '@openfsn/ofstd', version, metadata: { name: '@openfsn/ofstd', version }, sha256: 'a'.repeat(64), sizeBytes: 1 }];
    const reasons = validatePostPublishEvidence({
      version,
      tag: { name: 'v1.0.0', type: 'tag', commit: fixture.archiveCommit },
      sourceCommit: fixture.sourceCommit,
      archiveCommit: fixture.archiveCommit,
      worktreeStatus: '',
      archiveReceipt: fixture.archiveReceipt,
      packageArtifacts: packageEvidence,
      expectedPackageArtifacts: packageEvidence,
      sdkReceipt: sdk,
      freshReceipt: fresh,
      sdkReceiptDigest: sdk.receiptDigest,
      freshReceiptDigest: fresh.receiptDigest,
      archiveTree: final.archiveTree,
      requiredArchiveDigest: final.requiredArchiveDigest,
      releaseBinding: fixture.releaseBinding,
    });
    assert.deepEqual(reasons, []);
  } finally {
    fixture.cleanup();
  }
});
