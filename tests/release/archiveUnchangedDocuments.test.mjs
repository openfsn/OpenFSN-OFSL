import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import test from 'node:test';

import * as binding from '../../scripts/release/lib/release-binding.mjs';
import { createArchiveReceipt } from '../../scripts/release/create-archive-receipt.mjs';
import { createSourceDeclaration } from '../../scripts/release/create-source-declaration.mjs';
import { releaseGitEnvironment } from '../../scripts/release/lib/release-git-environment.mjs';
import { V2_ARCHIVE_DOCUMENTS, verifyArchiveDocOperationChains } from '../../scripts/release/lib/release-archive-layout.mjs';

const version = '2.0.0';
const tempRoot = resolve('temp/p42-formal-20261020/unchanged-docs-fix');
mkdirSync(tempRoot, { recursive: true });
writeFileSync(resolve(tempRoot, 'README.md'), '本目录属于归档未变文档修复测试，仅保存本轮真实 Git 隔离夹具；测试结束只清理自身 fixture 子目录。\n', 'utf8');

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, env: releaseGitEnvironment(), encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, `${args.join(' ')}：${result.stderr}`);
  return result.stdout.trim();
}

function write(root, path, value) {
  mkdirSync(dirname(resolve(root, path)), { recursive: true });
  writeFileSync(resolve(root, path), value, 'utf8');
}

function fixture(t) {
  const root = mkdtempSync(resolve(tempRoot, 'fixture-'));
  t.after(() => {
    assert.ok(root.startsWith(`${tempRoot}${sep}fixture-`));
    rmSync(root, { recursive: true, force: true });
  });
  git(root, ['init', '-q']);
  for (const [key, value] of Object.entries({ 'user.name': '归档测试', 'user.email': 'archive-test@example.invalid', 'core.autocrlf': 'false', 'core.hooksPath': '.git/no-hooks' })) {
    git(root, ['config', key, value]);
  }
  for (const path of V2_ARCHIVE_DOCUMENTS) write(root, path, `源文档：${path}\n`);
  git(root, ['add', '.']);
  git(root, ['commit', '-qm', '源夹具']);
  return { root, sourceCommit: git(root, ['rev-parse', 'HEAD']) };
}

function archive(root) {
  write(root, 'reports/release/2.0.0/probe.json', '{}\n');
  git(root, ['add', '.']);
  git(root, ['commit', '-qm', '归档夹具']);
  return git(root, ['rev-parse', 'HEAD']);
}

function operation(root, target, id, before, after) {
  const digest = (text) => `sha256:${createHash('sha256').update(text).digest('hex')}`;
  const opId = `docop_fixture_${id}`;
  const path = `.openfsn/aiaudit/doc-ops/${opId}.json`;
  const afterHash = digest(after);
  write(root, path, `${JSON.stringify({ opId, operation: 'doc.update.apply', phase: 'apply', file: target,
    beforeHash: digest(before), afterHash, previewHash: afterHash, sessionId: 'fixture-session',
    command: { phase: 'apply', sessionId: 'fixture-session' }, engineSnapshot: { engineVersion: 'fixture' } })}\n`);
  return path;
}

function verify(f, archiveCommit, paths = []) {
  return verifyArchiveDocOperationChains({ ...f, rootDir: f.root, archiveCommit, paths });
}

test('六份文档保持 S 原字节且无 doc-op 时接受真实 S→F', (t) => {
  const f = fixture(t);
  assert.doesNotThrow(() => verify(f, archive(f.root)));
});

test('六份文档逐一改变但无官方操作链时拒绝', (t) => {
  const f = fixture(t);
  for (const target of V2_ARCHIVE_DOCUMENTS) {
    const before = readFileSync(resolve(f.root, target), 'utf8');
    write(f.root, target, `${before}变更\n`);
    git(f.root, ['add', target]);
    const tree = git(f.root, ['write-tree']);
    assert.throws(() => verify(f, tree), /未覆盖 S→F 原始字节/);
    write(f.root, target, before);
    git(f.root, ['add', target]);
  }
});

test('有效的多步官方 before/after 链接受，其余未变文档无需操作', (t) => {
  const f = fixture(t);
  const target = V2_ARCHIVE_DOCUMENTS[0];
  const before = readFileSync(resolve(f.root, target), 'utf8');
  const middle = `${before}中间\n`;
  const after = `${middle}完成\n`;
  const paths = [operation(f.root, target, 'one', before, middle), operation(f.root, target, 'two', middle, after)];
  write(f.root, target, after);
  assert.doesNotThrow(() => verify(f, archive(f.root), paths));
});

test('原字节未变但附带 doc-op 时仍须验证全链且拒绝分叉', (t) => {
  const f = fixture(t);
  const target = V2_ARCHIVE_DOCUMENTS[0];
  const before = readFileSync(resolve(f.root, target), 'utf8');
  const middle = `${before}中间\n`;
  const paths = [operation(f.root, target, 'one', before, middle), operation(f.root, target, 'two', middle, before)];
  assert.doesNotThrow(() => verify(f, archive(f.root), paths));
  paths.push(operation(f.root, target, 'fork', before, middle));
  git(f.root, ['add', '.']);
  assert.throws(() => verify(f, git(f.root, ['write-tree']), paths), /唯一连续的 before\/after 链/);
});

test('v2 仅从 required diff 排除六文档，v1 required diff 保持完整', (t) => {
  const f = fixture(t);
  assert.equal(typeof binding.requiredArchiveDiffPaths, 'function');
  const archiveCommit = archive(f.root);
  const diff = git(f.root, ['diff', '--name-only', f.sourceCommit, archiveCommit]).split('\n');
  for (const currentVersion of [version, '1.0.0']) {
    const required = binding.requiredArchivePaths(currentVersion);
    const expected = required.filter((path) => path !== binding.sourceDeclarationAnchorPath(currentVersion)
      && (currentVersion !== version || !V2_ARCHIVE_DOCUMENTS.includes(path)));
    assert.deepEqual(binding.requiredArchiveDiffPaths(currentVersion), expected);
    if (currentVersion === version) assert.ok(diff.every((path) => !V2_ARCHIVE_DOCUMENTS.includes(path)));
    else assert.ok(binding.requiredArchiveDiffPaths(currentVersion).includes('docs/development/README.md') && !diff.includes('docs/development/README.md'));
    for (const path of V2_ARCHIVE_DOCUMENTS) assert.ok(binding.requiredArchivePaths(version).includes(path));
  }
});

test('requiredArchiveDigest 继续包含六份文档原始 Git 字节', (t) => {
  const f = fixture(t);
  const original = binding.requiredArchiveDigestAtCommit(f.root, f.sourceCommit, version);
  for (const target of V2_ARCHIVE_DOCUMENTS) {
    const before = readFileSync(resolve(f.root, target), 'utf8');
    write(f.root, target, `${before}变更\n`);
    git(f.root, ['add', target]);
    assert.notEqual(binding.requiredArchiveDigestAtCommit(f.root, git(f.root, ['write-tree']), version), original);
    write(f.root, target, before);
    git(f.root, ['add', target]);
  }
});

test('creator 允许未变文档不 staged，其他 required 仍强制 staged，改文档无链先拒绝', (t) => {
  const f = fixture(t);
  const required = binding.requiredArchivePaths(version).filter((path) => path !== binding.archiveReceiptPath(version)
    && path !== binding.sourceDeclarationAnchorPath(version) && !V2_ARCHIVE_DOCUMENTS.includes(path));
  for (const path of required) write(f.root, path, '{}\n');
  write(f.root, `reports/release/${version}/artifact_manifest.json`, `${JSON.stringify({ gitCommit: f.sourceCommit })}\n`);
  const withheld = required.at(-1);
  git(f.root, ['add', '--', ...required.filter((path) => path !== withheld)]);
  assert.throws(() => createArchiveReceipt({ version, rootDir: f.root }), new RegExp(`未 staged：${withheld}`));
  git(f.root, ['add', '--', withheld]);
  assert.throws(() => createArchiveReceipt({ version, rootDir: f.root }), /无法从 source S 读取 releaseBinding/);
  const target = V2_ARCHIVE_DOCUMENTS[0];
  const before = readFileSync(resolve(f.root, target), 'utf8');
  write(f.root, target, `${before}变更\n`);
  git(f.root, ['add', target]);
  assert.throws(() => createArchiveReceipt({ version, rootDir: f.root }), /未覆盖 S→F 原始字节/);
  const path = operation(f.root, target, 'creator', before, `${before}变更\n`);
  git(f.root, ['add', path]);
  assert.throws(() => createArchiveReceipt({ version, rootDir: f.root }), /无法从 source S 读取 releaseBinding/);
});

test('Source Git tree 校验不受调用方 Git 目录或索引环境重定向', (t) => {
  const source = fixture(t);
  const other = fixture(t);
  write(source.root, 'unique-source.txt', '只属于真实 Source\n');
  git(source.root, ['add', 'unique-source.txt']);
  git(source.root, ['commit', '-qm', '真实 Source']);
  const commit = git(source.root, ['rev-parse', 'HEAD']);
  const path = binding.sourceDeclarationAnchorPath('2.8.3');
  const expected = binding.sourceTreeDigestAtCommit(source.root, commit, path);
  assert.match(expected, /^[0-9a-f]{64}$/u);
  const previous = process.env.GIT_DIR;
  try {
    process.env.GIT_DIR = resolve(other.root, '.git');
    assert.equal(binding.sourceTreeDigestAtCommit(source.root, commit, path), expected);
  } finally {
    if (previous === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = previous;
  }
});

test('Git 子进程环境仅剔除 Git 控制项并保留未知身份和 Node 环境', () => {
  const input = { Path: process.env.Path ?? process.env.PATH, CODEX_THREAD_ID: 'thread-fixture',
    UNKNOWN_FUTURE_KEY: '保留', NODE_OPTIONS: '--fixture', OPENFSN_CUSTOM: '保留',
    Git_Dir: 'external', GIT_INDEX_FILE: 'external-index', GIT_REPLACE_REF_BASE: 'refs/fake/', GIT_NO_REPLACE_OBJECTS: '0' };
  const env = releaseGitEnvironment(input);
  assert.deepEqual(env, { Path: input.Path, CODEX_THREAD_ID: 'thread-fixture', UNKNOWN_FUTURE_KEY: '保留',
    NODE_OPTIONS: '--fixture', OPENFSN_CUSTOM: '保留', GIT_NO_REPLACE_OBJECTS: '1' });
  assert.equal(input.GIT_NO_REPLACE_OBJECTS, '0');
});

test('Source declaration 使用真实索引并保留真实和外部索引原字节', (t) => {
  const source = fixture(t);
  const other = fixture(t);
  const index = resolve(source.root, '.git/index');
  const foreignIndex = resolve(other.root, '.git/foreign-index');
  writeFileSync(foreignIndex, readFileSync(index));
  const target = V2_ARCHIVE_DOCUMENTS[0];
  const original = readFileSync(resolve(source.root, target));
  write(source.root, target, '仅暂存的修改\n');
  git(source.root, ['add', '--', target]);
  writeFileSync(resolve(source.root, target), original);
  assert.match(git(source.root, ['status', '--porcelain=v1']), /MM /u);
  const foreignStatus = spawnSync('git', ['status', '--porcelain=v1'], { cwd: source.root, encoding: 'utf8',
    env: { ...releaseGitEnvironment(), GIT_INDEX_FILE: foreignIndex }, shell: false });
  assert.equal(foreignStatus.status, 0, foreignStatus.stderr);
  assert.equal(foreignStatus.stdout.trim(), '');
  const sourceBefore = readFileSync(index);
  const foreignBefore = readFileSync(foreignIndex);
  const previous = process.env.GIT_INDEX_FILE;
  try {
    process.env.GIT_INDEX_FILE = foreignIndex;
    const result = createSourceDeclaration({ version: '2.8.3', rootDir: source.root, write: false });
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join(' '), /pre-S checkout 必须 clean/u);
  } finally {
    if (previous === undefined) delete process.env.GIT_INDEX_FILE;
    else process.env.GIT_INDEX_FILE = previous;
  }
  assert.deepEqual(readFileSync(index), sourceBefore);
  assert.deepEqual(readFileSync(foreignIndex), foreignBefore);
});

test('Source Git tree 不使用仓库 replace 对象', (t) => {
  const source = fixture(t);
  write(source.root, 'unique-source.txt', '真实对象\n');
  git(source.root, ['add', 'unique-source.txt']);
  git(source.root, ['commit', '-qm', '真实 Source']);
  const commit = git(source.root, ['rev-parse', 'HEAD']);
  const path = binding.sourceDeclarationAnchorPath('2.8.3');
  const expected = binding.sourceTreeDigestAtCommit(source.root, commit, path);
  const originalTree = git(source.root, ['rev-parse', `${source.sourceCommit}^{tree}`]);
  const replacement = git(source.root, ['commit-tree', originalTree, '-m', '替代对象']);
  git(source.root, ['replace', commit, replacement]);
  const environment = releaseGitEnvironment();
  delete environment.GIT_NO_REPLACE_OBJECTS;
  const replaced = spawnSync('git', ['rev-parse', commit + '^{tree}'], {
    cwd: source.root, env: environment, encoding: 'utf8', shell: false,
  });
  assert.equal(replaced.status, 0, replaced.stderr);
  assert.equal(replaced.stdout.trim(), originalTree);
  assert.equal(binding.sourceTreeDigestAtCommit(source.root, commit, path), expected);
});
