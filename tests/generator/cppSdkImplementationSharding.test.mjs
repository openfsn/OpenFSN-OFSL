import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const outputRoot = resolve(repoRoot, 'temp', 'network-v2', 'cpp-sdk-implementation-sharding');
const compileRoot = resolve(outputRoot, 'compile');
const generateRoot = resolve(outputRoot, 'generate');
const sdkRoot = resolve(generateRoot, 'dist', 'cpp_sdk', 'network_server');
const surface = 'Server';

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

test('大型 v2 C++ SDK implementation 使用显式 manifest 通用分片且每文件小于40K', { timeout: 120_000 }, () => {
  const compile = spawnSync(process.execPath, [
    resolve(repoRoot, 'scripts', 'compiler', 'compile-dsl.mjs'),
    resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'network_server', 'network_server.ofsl.ts'),
    '--profile', 'v2',
    '--out-dir', compileRoot,
  ], { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  assert.equal(compile.status, 0, outputOf(compile));

  const generate = spawnSync(process.execPath, [
    resolve(repoRoot, 'scripts', 'generator', 'generate-from-idl.mjs'),
    resolve(compileRoot, 'ofsl', 'idl', 'network_server', 'network_server.json'),
    '--module', 'network_server',
    '--out-dir', generateRoot,
  ], { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  assert.equal(generate.status, 0, outputOf(generate));

  const manifestPath = resolve(sdkRoot, `${surface}.sources.json`);
  assert.equal(existsSync(manifestPath), true, '大型 C++ SDK 必须生成显式 source manifest');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.format, 'ofsl.cpp-sdk-sources.v1');
  assert.equal(manifest.module, 'network_server');
  assert.equal(manifest.surface, surface);
  assert.equal(manifest.sources[0], `${surface}.cpp`);
  assert.ok(manifest.sources.length > 1, 'Server 必须拆为 entry + implementation parts');
  assert.ok(manifest.privateSupport.length > 1, 'canonical support 必须由 umbrella + fragments 组成');
  assert.equal(new Set([...manifest.sources, ...manifest.privateSupport]).size,
    manifest.sources.length + manifest.privateSupport.length, 'manifest 不得重复列出 part');

  for (const relativePath of [...manifest.sources, ...manifest.privateSupport, `${surface}.sources.json`]) {
    assert.match(relativePath, /^[A-Za-z0-9_.-]+$/u, `manifest 路径必须是同目录 canonical 文件名：${relativePath}`);
    const absolutePath = resolve(sdkRoot, relativePath);
    assert.equal(existsSync(absolutePath), true, `manifest part 缺失：${relativePath}`);
    const text = readFileSync(absolutePath, 'utf8');
    assert.ok(Buffer.byteLength(text, 'utf8') < 40_000, `${relativePath} 必须严格小于40K`);
    assert.equal(text, `${text.trimEnd()}\n`, `${relativePath} 必须只保留一个文件末尾换行`);
  }

  const sourceNames = readdirSync(sdkRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && new RegExp(`^${surface}(?:\\.part-\\d{3})?\\.cpp$`, 'u').test(entry.name))
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(sourceNames, [...manifest.sources].sort(), '目录 source parts 必须与 manifest exact-set 一致');
  const supportNames = readdirSync(sdkRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && new RegExp(`^${surface}\\.support(?:\\.part-\\d{3}\\.inc|\\.hpp)$`, 'u').test(entry.name))
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(supportNames, [...manifest.privateSupport].sort(), '目录 private support 必须与 manifest exact-set 一致');

  const umbrella = readFileSync(resolve(sdkRoot, `${surface}.support.hpp`), 'utf8');
  for (const name of manifest.privateSupport.filter((entry) => entry.endsWith('.inc'))) {
    assert.match(umbrella, new RegExp(`#include "${name.replaceAll('.', '\\.') }"`, 'u'));
  }
  const implementationText = manifest.sources.slice(1)
    .map((name) => readFileSync(resolve(sdkRoot, name), 'utf8'))
    .join('\n');
  assert.match(implementationText, new RegExp(`#include "${surface}\\.support\\.hpp"`, 'u'));
  assert.doesNotMatch(implementationText, /CanonicalJsonTypeDescriptor/u, 'owner parts 不得复制完整 canonical codec');
  assert.equal(basename(manifestPath), `${surface}.sources.json`);

});
