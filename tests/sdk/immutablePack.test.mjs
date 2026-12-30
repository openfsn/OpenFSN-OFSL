import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import * as pack from '../../scripts/sdk/pack.mjs';

const root = resolve(import.meta.dirname, '../..');
const task = resolve(root, 'temp/p42-resume-sdk-package-name-fix-20261017');
function fixture(t) {
  assert.equal(realpathSync(resolve(root, 'temp')), resolve(root, 'temp'));
  if (!existsSync(task)) {
    mkdirSync(task);
    writeFileSync(resolve(task, 'README.md'), '# Plan0042 I2 SDK 测试\n本任务独占夹具与 npm cache；测试只删除自身 mkdtemp 子目录。\n', { flag: 'wx' });
  }
  assert.ok(lstatSync(task).isDirectory() && !lstatSync(task).isSymbolicLink());
  assert.equal(realpathSync(task), task);
  const directory = mkdtempSync(resolve(task, 'pack-'));
  t.after(() => {
    assert.equal(realpathSync(task), task);
    assert.equal(realpathSync(directory), directory);
    rmSync(directory, { recursive: true });
  });
  return directory;
}

test('pack 重跑不得先删除同名同版本的既有 tgz', (t) => {
  const directory = fixture(t);
  const artifact = resolve(directory, 'openfsn-ofsl-crypto-4.0.0.tgz');
  writeFileSync(artifact, '已发布原件');
  const before = statSync(artifact).mtimeMs;
  pack.cleanOwnedPackageArtifacts([{ name: '@openfsn/ofsl-crypto' }], { rootDir: directory, releaseVersion: '4.0.0' });
  assert.equal(existsSync(artifact), true);
  assert.equal(readFileSync(artifact, 'utf8'), '已发布原件');
  assert.equal(statSync(artifact).mtimeMs, before);
});

test('真实 npm pack 同 bytes 复用并保持 mtime，异 bytes 拒绝且原件完整', (t) => {
  const directory = fixture(t);
  const packageRoot = resolve(directory, 'package');
  const artifacts = resolve(directory, 'artifacts');
  mkdirSync(packageRoot);
  mkdirSync(artifacts);
  writeFileSync(resolve(packageRoot, 'package.json'), JSON.stringify({ name: '@openfsn/ofsl-crypto', version: '4.0.0', files: ['entry.js'], type: 'module' }));
  writeFileSync(resolve(packageRoot, 'entry.js'), 'export const value = 1;\n');
  const pkg = { name: '@openfsn/ofsl-crypto', dir: packageRoot };
  const options = { stagingRoot: task };
  const artifact = pack.packOne(pkg, 'npm', artifacts, options);
  const original = readFileSync(artifact);
  const modified = statSync(artifact).mtimeMs;
  assert.equal(pack.packOne(pkg, 'npm', artifacts, options), artifact);
  assert.deepEqual(readFileSync(artifact), original);
  assert.equal(statSync(artifact).mtimeMs, modified);
  writeFileSync(resolve(packageRoot, 'entry.js'), 'export const value = 2;\n');
  assert.throws(() => pack.packOne(pkg, 'npm', artifacts, options), /拒绝覆盖/u);
  assert.deepEqual(readFileSync(artifact), original);
  assert.equal(statSync(artifact).mtimeMs, modified);
});

test('真实 npm pack 保留契约单元下划线包名与归档身份', (t) => {
  const directory = fixture(t);
  const packageRoot = resolve(directory, 'package');
  const artifacts = resolve(directory, 'artifacts');
  mkdirSync(packageRoot);
  mkdirSync(artifacts);
  const name = '@openfsn/ofsl-deterministic_random';
  writeFileSync(resolve(packageRoot, 'package.json'), JSON.stringify({ name, version: '4.0.0', files: ['entry.js'], type: 'module' }));
  writeFileSync(resolve(packageRoot, 'entry.js'), 'export const value = 1;\n');
  const artifact = pack.packOne({ name, dir: packageRoot }, 'npm', artifacts, { stagingRoot: task });
  assert.equal(artifact, resolve(artifacts, 'openfsn-ofsl-deterministic_random-4.0.0.tgz'));
  assert.ok(statSync(artifact).size > 0);
  assert.equal(JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8')).name, name);
  assert.deepEqual(readdirSync(artifacts), ['openfsn-ofsl-deterministic_random-4.0.0.tgz']);
});

for (const [name, metadataName] of [
  ['@openfsn/ofsl-deterministic_random', '@openfsn/ofsl-deterministic-random'],
  ['@elsewhere/ofsl-deterministic_random', '@elsewhere/ofsl-deterministic_random'],
  ['@openfsn/OFSL-deterministic_random', '@openfsn/OFSL-deterministic_random'],
  ['@openfsn/ofsl/../../escape', '@openfsn/ofsl/../../escape'],
]) test(`pack 在写归档前拒绝失配或非法包身份：${metadataName}`, (t) => {
  const directory = fixture(t);
  const packageRoot = resolve(directory, 'package');
  const artifacts = resolve(directory, 'artifacts');
  mkdirSync(packageRoot);
  mkdirSync(artifacts);
  const metadata = JSON.stringify({ name: metadataName, version: '4.0.0' });
  writeFileSync(resolve(packageRoot, 'package.json'), metadata);
  assert.throws(() => pack.packOne({ name, dir: packageRoot }, 'npm', artifacts, { stagingRoot: task }), /发布身份不一致/u);
  assert.deepEqual(readdirSync(artifacts), []);
  assert.equal(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'), metadata);
});

for (const identical of [true, false]) test(`目标在 create-if-absent 竞争出现时只接受相同 bytes（相同=${identical}）`, (t) => {
  const directory = fixture(t);
  const source = resolve(directory, 'source.tgz');
  const target = resolve(directory, 'target.tgz');
  writeFileSync(source, '任务生成字节');
  let targetMtime;
  const publish = () => pack.publishSdkArchive(source, target, {
    artifactRoot: directory, stagingRoot: directory,
    linkFile() {
      writeFileSync(target, identical ? '任务生成字节' : '并发发布者字节', { flag: 'wx' });
      targetMtime = statSync(target).mtimeMs;
      throw Object.assign(new Error('竞争创建'), { code: 'EEXIST' });
    },
  });
  if (identical) assert.equal(publish(), target); else assert.throws(publish, /拒绝覆盖/u);
  assert.equal(readFileSync(target, 'utf8'), identical ? '任务生成字节' : '并发发布者字节');
  assert.equal(statSync(target).mtimeMs, targetMtime);
});

test('非 EEXIST 的发布失败必须传播，不能降为复用', (t) => {
  const directory = fixture(t);
  const source = resolve(directory, 'source.tgz');
  const target = resolve(directory, 'target.tgz');
  writeFileSync(source, '任务生成字节');
  assert.throws(() => pack.publishSdkArchive(source, target, { artifactRoot: directory, stagingRoot: directory,
    linkFile() { throw Object.assign(new Error('磁盘拒绝'), { code: 'EACCES' }); },
  }), /磁盘拒绝/u);
  assert.equal(existsSync(target), false);
});
