import assert from 'node:assert/strict';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { releaseGitEnvironment } from '../../scripts/release/lib/release-git-environment.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

// 复制仓库 tracked 源码原字节到测试专属 Source；不遍历 packages/docs 或其他外部链接。
export function createCleanCandidateSource(sourceRoot, { cli = false } = {}) {
  const root = resolve(sourceRoot);
  const relation = relative(resolve(repoRoot, 'temp'), root);
  assert.ok(relation && !isAbsolute(relation) && relation !== '..' && !relation.startsWith(`..${sep}`));
  assert.equal(existsSync(root), false);
  mkdirSync(root, { recursive: true });
  const listed = cli ? runReleaseProcess('git', ['ls-files', '-z', '-c', '-o', '--exclude-standard', '--', 'scripts', 'packages', 'ofsl', 'tests', 'generator', 'cpp', 'cmake',
    'package.json', 'openfsn.package.json', 'CMakeLists.txt', 'tsconfig.packages.base.json'], { cwd: repoRoot, env: releaseGitEnvironment() }) : null;
  if (listed) assert.equal(listed.status, 0, listed.stderr);
  const paths = new Set(listed
    ? listed.stdout.split('\0').filter((path) => path && path !== 'packages/docs' && !path.startsWith('packages/docs/'))
    : ['openfsn.package.json']);
  if (cli) for (const path of ['scripts/cmake/current-build-cache.mjs', 'scripts/cmake/resolve-output-layout.mjs']) {
    if (existsSync(resolve(repoRoot, path))) paths.add(path);
  }
  for (const path of paths) {
    const input = resolve(repoRoot, path);
    if (!existsSync(input)) continue;
    const info = lstatSync(input);
    assert.ok(info.isFile() && !info.isSymbolicLink(), `夹具源必须为本仓普通文件：${path}`);
    const output = resolve(root, path);
    mkdirSync(dirname(output), { recursive: true });
    copyFileSync(input, output);
  }
  writeFileSync(resolve(root, '.gitignore'), '/temp/\n/node_modules/\n/packages/*/dist/\n');
  writeFileSync(resolve(root, 'README.md'), '本目录是测试独占的 clean Source 快照，不是正式候选。\n');
  const sourceNodeModules = resolve(root, 'node_modules');
  if (cli) {
    assert.equal(lstatSync(sourceNodeModules, { throwIfNoEntry: false }), undefined,
      'clean Source 不创建 node_modules 链接；CLI 走 Node 的自然 workspace 解析');
    process.once('exit', (code) => {
      if (code !== 0) return;
      assert.ok(lstatSync(root).isDirectory() && !lstatSync(root).isSymbolicLink());
      assert.match(readFileSync(resolve(root, 'README.md'), 'utf8'), /测试独占的 clean Source 快照/u);
      assert.equal(lstatSync(sourceNodeModules, { throwIfNoEntry: false }), undefined, 'clean Source 验证期间不得生成 node_modules');
      rmSync(root, { recursive: true });
    });
  }
  const git = (args) => {
    const result = runReleaseProcess('git', args, { cwd: root, env: releaseGitEnvironment() });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git(['init', '--quiet']);
  git(['add', '.']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=/dev/null',
    'commit', '--quiet', '-m', 'clean Source fixture']);
  assert.equal(git(['status', '--porcelain=v1', '--untracked-files=all']), '');
  return { sourceRoot: root, sourceCommit: git(['rev-parse', 'HEAD']) };
}
