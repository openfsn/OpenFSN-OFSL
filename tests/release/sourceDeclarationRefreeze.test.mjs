import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { createSourceDeclaration } from '../../scripts/release/create-source-declaration.mjs';
import { releaseBindingAtRoot, sourceDeclarationAnchorPath } from '../../scripts/release/lib/release-binding.mjs';
import { repoRoot } from '../../scripts/release/lib/release-utils.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';

const version = '2.0.0';
const scriptPath = resolve(repoRoot, 'scripts/release/create-source-declaration.mjs');
let fixtureIndex = 0;

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function runGit(root, args, { allowFailure = false, encoding = 'utf8' } = {}) {
  const result = runTestProcess('git', args, {
    cwd: root,
    encoding,
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (!allowFailure) assert.equal(result.status, 0, `${args.join(' ')}: ${String(result.stderr ?? '')}`);
  return encoding === 'buffer' ? result.stdout : String(result.stdout ?? '').trim();
}

function gitRunner(root, args) {
  const result = runTestProcess('git', args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
  });
  return {
    code: result.status,
    stdout: String(result.stdout ?? '').trim(),
    stderr: String(result.stderr ?? '').trim(),
    error: result.error?.message ?? null,
  };
}

function gitBlob(root, spec) {
  return runGit(root, ['cat-file', 'blob', spec], { encoding: 'buffer' });
}

function invokeCreator(root, extraArgs = []) {
  return runTestProcess(process.execPath, [
    scriptPath,
    '--version', version,
    '--root', root,
    ...extraArgs,
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 1024 * 1024,
  });
}

function outputJson(result) {
  const text = result.stdout || result.stderr;
  assert.ok(text, `creator 未输出 JSON：${result.error?.message ?? ''}`);
  return JSON.parse(text);
}

function anchorBytes(fixture) {
  return readFileSync(resolve(fixture.root, fixture.anchorPath));
}

function transactionFiles(fixture) {
  try {
    return readdirSync(resolve(fixture.root, 'temp')).filter((name) => name.startsWith('.source-declaration-'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function createFixture(name, { mutateAnchor } = {}) {
  const suffix = `${process.pid}-${Date.now()}-${++fixtureIndex}-${name}`;
  const root = resolve(repoRoot, 'temp', `source-refreeze-tests-${suffix}`);
  mkdirSync(root, { recursive: false });
  let ownsRoot = true;
  const cleanup = () => {
    if (!ownsRoot) return;
    rmSync(root, { recursive: true, force: true });
    ownsRoot = false;
  };

  try {
    writeFileSync(resolve(root, 'README.md'), '# Source 重新冻结测试临时夹具\n\n仅供本轮 focused 测试使用。\n', 'utf8');
    runGit(root, ['init', '-q']);
    runGit(root, ['config', 'user.email', 'codex@example.invalid']);
    runGit(root, ['config', 'user.name', 'Codex Test']);
    writeFileSync(resolve(root, 'source.txt'), 'source before Source\n', 'utf8');
    runGit(root, ['add', '.']);
    runGit(root, ['commit', '-qm', 'source base']);

    const created = invokeCreator(root, ['--session-id', `${name}-old-session`]);
    assert.equal(created.status, 0, `${created.stdout}\n${created.stderr}`);
    const initial = outputJson(created);
    const anchorPath = sourceDeclarationAnchorPath(version);
    if (mutateAnchor) {
      const anchor = JSON.parse(readFileSync(resolve(root, anchorPath), 'utf8'));
      mutateAnchor(anchor);
      writeFileSync(resolve(root, anchorPath), `${JSON.stringify(anchor, null, 2)}\n`, 'utf8');
    }
    runGit(root, ['add', anchorPath]);
    runGit(root, ['commit', '-qm', 'old source declaration']);
    const oldSourceCommit = runGit(root, ['rev-parse', '--verify', 'HEAD']);
    const oldAnchorBytes = gitBlob(root, `${oldSourceCommit}:${anchorPath}`);

    writeFileSync(resolve(root, 'source.txt'), 'source after old Source\n', 'utf8');
    runGit(root, ['add', 'source.txt']);
    runGit(root, ['commit', '-qm', 'pre-S source change']);
    const preSourceHead = runGit(root, ['rev-parse', '--verify', 'HEAD']);
    return {
      root,
      cleanup,
      anchorPath,
      oldSourceCommit,
      oldAnchorBytes,
      expectedAnchorSha256: sha256(oldAnchorBytes),
      oldSessionId: initial.sessionId,
      preSourceHead,
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

function refreezeArgs(fixture, { oldSourceCommit = fixture.oldSourceCommit, expectedAnchorSha256 = fixture.expectedAnchorSha256, sessionId = 'new-source-session' } = {}) {
  return [
    '--refreeze-from', oldSourceCommit,
    '--expected-anchor-sha256', expectedAnchorSha256.toUpperCase(),
    '--session-id', sessionId,
  ];
}

function assertNoGoUnchanged(fixture, args, reasonPattern) {
  const before = anchorBytes(fixture);
  const result = invokeCreator(fixture.root, args);
  const output = outputJson(result);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.equal(output.status, 'NO-GO');
  assert.match(output.reasons.join('\n'), reasonPattern);
  assert.deepEqual(anchorBytes(fixture), before);
  return output;
}

test('默认创建入口继续拒绝覆盖既有 Source anchor', () => {
  const fixture = createFixture('default-refusal');
  try {
    assertNoGoUnchanged(fixture, ['--session-id', 'replacement-session'], /覆盖|已存在|anchor/i);
  } finally {
    fixture.cleanup();
  }
});

test('显式重新冻结只替换 anchor，提交后新旧 Source 都通过严格 reader', () => {
  const fixture = createFixture('valid-refreeze');
  try {
    const oldBinding = releaseBindingAtRoot(version, { rootDir: fixture.root, commit: fixture.oldSourceCommit });
    const result = invokeCreator(fixture.root, refreezeArgs(fixture));
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const output = outputJson(result);
    assert.equal(output.status, 'REFROZEN');
    assert.equal(output.version, version);
    assert.equal(output.preSourceCommit, fixture.preSourceHead);
    assert.notEqual(output.sessionId, fixture.oldSessionId);
    assert.notEqual(output.sourceTree, oldBinding.sourceTree);
    assert.deepEqual(Object.keys(JSON.parse(anchorBytes(fixture).toString('utf8'))).sort(), [
      'requiredGates', 'sessionId', 'sourceTree', 'version',
    ]);

    const pending = runGit(fixture.root, ['status', '--porcelain=v1', '--untracked-files=all']);
    assert.deepEqual(pending.split(/\r?\n/), [`M ${fixture.anchorPath}`]);
    runGit(fixture.root, ['add', fixture.anchorPath]);
    runGit(fixture.root, ['commit', '-qm', 'refrozen source declaration']);
    const newSourceCommit = runGit(fixture.root, ['rev-parse', '--verify', 'HEAD']);
    assert.deepEqual(runGit(fixture.root, ['diff-tree', '--no-commit-id', '--name-only', '-r', newSourceCommit]).split(/\r?\n/), [fixture.anchorPath]);
    assert.deepEqual(gitBlob(fixture.root, `${fixture.oldSourceCommit}:${fixture.anchorPath}`), fixture.oldAnchorBytes);
    assert.deepEqual(releaseBindingAtRoot(version, { rootDir: fixture.root, commit: fixture.oldSourceCommit }), oldBinding);
    assert.deepEqual(releaseBindingAtRoot(version, { rootDir: fixture.root, commit: newSourceCommit }), {
      anchorPath: fixture.anchorPath,
      anchorDigest: output.anchorDigest,
      sessionId: output.sessionId,
      sourceTree: output.sourceTree,
    });
  } finally {
    fixture.cleanup();
  }
});

test('write:false 完成 refreeze guard 且不写入任何字节或临时文件', () => {
  const fixture = createFixture('write-false');
  try {
    const before = anchorBytes(fixture);
    const statusBefore = runGit(fixture.root, ['status', '--porcelain=v1', '--untracked-files=all']);
    const result = createSourceDeclaration({
      version,
      rootDir: fixture.root,
      refreezeFrom: fixture.oldSourceCommit,
      expectedAnchorSha256: fixture.expectedAnchorSha256,
      sessionId: 'write-false-session',
      write: false,
    });
    assert.equal(result.status, 'PREPARED');
    assert.deepEqual(anchorBytes(fixture), before);
    assert.equal(runGit(fixture.root, ['status', '--porcelain=v1', '--untracked-files=all']), statusBefore);
  } finally {
    fixture.cleanup();
  }
});

test('缺少配对参数、非法 SHA 和错误 anchor 摘要全部 NO-GO 且保留原字节', () => {
  const fixture = createFixture('invalid-arguments');
  try {
    const invalidCases = [
      { args: ['--refreeze-from', fixture.oldSourceCommit], reason: /expected-anchor-sha256|配对|同时|缺少/i },
      { args: ['--expected-anchor-sha256', fixture.expectedAnchorSha256], reason: /refreeze-from|配对|同时|缺少/i },
      { args: ['--refreeze-from'], reason: /refreeze-from|expected-anchor-sha256|参数|40|SHA/i },
      { args: ['--expected-anchor-sha256'], reason: /refreeze-from|expected-anchor-sha256|参数|64|SHA/i },
      { args: refreezeArgs(fixture, { oldSourceCommit: 'abc' }), reason: /40|SHA|commit|refreeze/i },
      { args: refreezeArgs(fixture, { oldSourceCommit: 'z'.repeat(40) }), reason: /40|SHA|commit|refreeze/i },
      { args: refreezeArgs(fixture, { expectedAnchorSha256: 'abc' }), reason: /64|SHA|digest|sha256/i },
      { args: refreezeArgs(fixture, { expectedAnchorSha256: 'z'.repeat(64) }), reason: /64|SHA|digest|sha256/i },
      { args: refreezeArgs(fixture, { oldSourceCommit: 'f'.repeat(40) }), reason: /commit|Source|anchor|Git|old/i },
      { args: refreezeArgs(fixture, { expectedAnchorSha256: sha256(Buffer.from('different raw bytes')) }), reason: /摘要|SHA|hash|anchor|bytes/i },
      { args: refreezeArgs(fixture, { sessionId: fixture.oldSessionId }), reason: /session/i },
    ];
    for (const invalidCase of invalidCases) assertNoGoUnchanged(fixture, invalidCase.args, invalidCase.reason);
  } finally {
    fixture.cleanup();
  }
});

test('非祖先的旧 Source 即使自身有效也不能作为重新冻结身份', () => {
  const fixture = createFixture('non-ancestor');
  try {
    runGit(fixture.root, ['checkout', '--orphan', 'independent-source']);
    runGit(fixture.root, ['rm', '-rf', '.']);
    writeFileSync(resolve(fixture.root, 'README.md'), '# 独立旧 Source\n', 'utf8');
    writeFileSync(resolve(fixture.root, 'source.txt'), 'independent source\n', 'utf8');
    runGit(fixture.root, ['add', '.']);
    runGit(fixture.root, ['commit', '-qm', 'independent source base']);
    const independentAnchor = invokeCreator(fixture.root, ['--session-id', 'independent-old-session']);
    assert.equal(independentAnchor.status, 0, `${independentAnchor.stdout}\n${independentAnchor.stderr}`);
    runGit(fixture.root, ['add', fixture.anchorPath]);
    runGit(fixture.root, ['commit', '-qm', 'independent old source declaration']);
    const nonAncestor = runGit(fixture.root, ['rev-parse', '--verify', 'HEAD']);
    assert.ok(releaseBindingAtRoot(version, { rootDir: fixture.root, commit: nonAncestor }));
    runGit(fixture.root, ['checkout', '--detach', fixture.preSourceHead]);
    assertNoGoUnchanged(fixture, refreezeArgs(fixture, { oldSourceCommit: nonAncestor }), /ancestor|祖先|Source|commit/i);
  } finally {
    fixture.cleanup();
  }
});

test('旧 Source anchor 的版本、session、sourceTree 和 canonical gates 都必须严格有效', () => {
  const mutations = [
    { name: 'wrong-version', change: (anchor) => { anchor.version = '1.0.0'; }, reason: /version|版本/i },
    { name: 'empty-session', change: (anchor) => { anchor.sessionId = ''; }, reason: /session/i },
    { name: 'wrong-tree', change: (anchor) => { anchor.sourceTree = '0'.repeat(64); }, reason: /sourceTree|tree|摘要/i },
    { name: 'wrong-gates', change: (anchor) => { anchor.requiredGates.pop(); }, reason: /gate|canonical|集合/i },
  ];
  for (const mutation of mutations) {
    const fixture = createFixture(`invalid-old-${mutation.name}`, { mutateAnchor: mutation.change });
    try {
      assertNoGoUnchanged(fixture, refreezeArgs(fixture), mutation.reason);
    } finally {
      fixture.cleanup();
    }
  }
});

test('磁盘 anchor 不同和 HEAD 中 anchor 不同均 NO-GO 且保留调用前字节', () => {
  const diskFixture = createFixture('disk-anchor-mismatch');
  try {
    const changed = Buffer.from(`${anchorBytes(diskFixture).toString('utf8')} `, 'utf8');
    writeFileSync(resolve(diskFixture.root, diskFixture.anchorPath), changed);
    assertNoGoUnchanged(diskFixture, refreezeArgs(diskFixture), /clean|dirty|工作区/i);
  } finally {
    diskFixture.cleanup();
  }

  const headFixture = createFixture('head-anchor-mismatch');
  try {
    const current = JSON.parse(anchorBytes(headFixture).toString('utf8'));
    current.sessionId = 'descendant-anchor-session';
    writeFileSync(resolve(headFixture.root, headFixture.anchorPath), `${JSON.stringify(current, null, 2)}\n`, 'utf8');
    runGit(headFixture.root, ['add', headFixture.anchorPath]);
    runGit(headFixture.root, ['commit', '-qm', 'change current anchor identity']);
    assertNoGoUnchanged(headFixture, refreezeArgs(headFixture), /anchor|bytes|摘要|匹配|identity/i);
  } finally {
    headFixture.cleanup();
  }
});

test('dirty pre-S checkout 拒绝重新冻结且不触碰活动 anchor', () => {
  const fixture = createFixture('dirty-checkout');
  try {
    writeFileSync(resolve(fixture.root, 'dirty.txt'), 'uncommitted\n', 'utf8');
    assertNoGoUnchanged(fixture, refreezeArgs(fixture), /clean|dirty|工作区/i);
  } finally {
    fixture.cleanup();
  }
});

test('检测到并发 HEAD 前进时拒绝替换并保留原 anchor', () => {
  const fixture = createFixture('concurrent-head');
  try {
    const before = anchorBytes(fixture);
    let advanced = false;
    const racingGitRunner = (root, args) => {
      const result = gitRunner(root, args);
      if (!advanced && args[0] === 'rev-parse' && args.at(-1) === 'HEAD') {
        advanced = true;
        writeFileSync(resolve(root, 'concurrent-change.txt'), 'concurrent commit\n', 'utf8');
        runGit(root, ['add', 'concurrent-change.txt']);
        runGit(root, ['commit', '-qm', 'concurrent pre-S change']);
      }
      return result;
    };
    const result = createSourceDeclaration({
      version,
      rootDir: fixture.root,
      refreezeFrom: fixture.oldSourceCommit,
      expectedAnchorSha256: fixture.expectedAnchorSha256,
      sessionId: 'concurrent-safe-session',
      gitRunner: racingGitRunner,
    });
    assert.equal(result.status, 'NO-GO', result.reasons?.join('\n'));
    assert.match(result.reasons.join('\n'), /HEAD|并发|身份|pre-S/i);
    assert.equal(advanced, true);
    assert.deepEqual(anchorBytes(fixture), before);
    assert.deepEqual(transactionFiles(fixture), []);
    assert.equal(runGit(fixture.root, ['status', '--porcelain=v1', '--untracked-files=all']), '');
  } finally {
    fixture.cleanup();
  }
});

test('最终 HEAD 确认期间并发改写 anchor 时拒绝替换并保留竞争者原始字节', () => {
  const fixture = createFixture('concurrent-anchor');
  try {
    const competingBytes = Buffer.from(`${anchorBytes(fixture).toString('utf8')}\n竞争者写入\n`, 'utf8');
    let headReads = 0;
    const temporaryStatus = [];
    const racingGitRunner = (root, args) => {
      const result = gitRunner(root, args);
      if (args[0] === 'status' && result.stdout.includes('.source-declaration-')) temporaryStatus.push(result.stdout);
      if (args[0] === 'rev-parse' && args.at(-1) === 'HEAD') {
        headReads += 1;
        if (headReads === 2) writeFileSync(resolve(root, fixture.anchorPath), competingBytes);
      }
      return result;
    };
    const result = createSourceDeclaration({
      version,
      rootDir: fixture.root,
      refreezeFrom: fixture.oldSourceCommit,
      expectedAnchorSha256: fixture.expectedAnchorSha256,
      sessionId: 'concurrent-anchor-session',
      gitRunner: racingGitRunner,
    });
    assert.equal(result.status, 'NO-GO', result.reasons?.join('\n'));
    assert.match(result.reasons.join('\n'), /anchor|身份|并发|变化|替换/i);
    assert.equal(headReads, 2);
    assert.deepEqual(anchorBytes(fixture), competingBytes);
    assert.ok(temporaryStatus.some((status) => /^\?\? temp\/\.source-declaration-/m.test(status)), temporaryStatus.join('\n'));
    assert.deepEqual(transactionFiles(fixture), []);
  } finally {
    fixture.cleanup();
  }
});

test('替换写入失败时旧 anchor 字节保持完整', { skip: process.platform !== 'win32' }, () => {
  const fixture = createFixture('write-failure');
  try {
    const before = anchorBytes(fixture);
    chmodSync(resolve(fixture.root, fixture.anchorPath), 0o444);
    let result;
    try {
      result = invokeCreator(fixture.root, refreezeArgs(fixture));
    } finally {
      chmodSync(resolve(fixture.root, fixture.anchorPath), 0o666);
    }
    const output = outputJson(result);
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
    assert.equal(output.status, 'NO-GO');
    assert.match(output.reasons.join('\n'), /写入|rename|EPERM|EACCES|替换/i);
    assert.deepEqual(anchorBytes(fixture), before);
    assert.deepEqual(transactionFiles(fixture), []);
    assert.equal(runGit(fixture.root, ['status', '--porcelain=v1', '--untracked-files=all']), '');
  } finally {
    fixture.cleanup();
  }
});
