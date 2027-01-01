// 验证大型 v3 Header-Only C++ SDK 分片（.hpp + .part-NNN.inl）严格小于 40KB 且无遗留编译源文件。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const outputRoot = resolve(repoRoot, 'temp', 'network-v2', 'cpp-sdk-implementation-sharding');
const compileRoot = resolve(outputRoot, 'compile');
const generateRoot = resolve(outputRoot, 'generate');
const generateLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: generateRoot, mode: 'development' });
const sdkRoot = resolve(generateLayout.paths.generated, 'cpp_sdk', 'network_server');
const surface = 'Server';

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

function listFilesRecursive(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) results.push(...listFilesRecursive(full));
    else if (entry.isFile()) results.push(full);
  }
  return results;
}

test('大型 v3 Header-Only C++ SDK 使用 owner .hpp + .part-NNN.inl 分片且每文件小于40K', { timeout: 120_000 }, () => {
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
  ], { cwd: repoRoot, env: createOfslOutputLayoutEnvironment(generateLayout), encoding: 'utf8', windowsHide: true });
  assert.equal(generate.status, 0, outputOf(generate));

  assert.equal(existsSync(resolve(sdkRoot, `${surface}.hpp`)), true, '必须生成聚合头 Server.hpp');
  assert.equal(existsSync(resolve(sdkRoot, `${surface}Types.hpp`)), true, '必须生成类型入口 ServerTypes.hpp');
  for (const forbidden of [
    `${surface}.sources.json`,
    `${surface}.cpp`,
    `${surface}.support.hpp`,
  ]) {
    assert.equal(existsSync(resolve(sdkRoot, forbidden)), false, `Header-Only 模式不得生成已淘汰文件：${forbidden}`);
  }

  const allFiles = listFilesRecursive(sdkRoot);
  const headerAndInlineFiles = allFiles.filter((file) => /\.(?:hpp|inl)$/u.test(file));
  assert.ok(headerAndInlineFiles.length > 2, 'network_server 必须生成聚合头与多个 owner 头');
  for (const file of allFiles) {
    const rel = relative(sdkRoot, file).replaceAll('\\', '/');
    if (rel === 'MatrixMain.cpp' || /^MatrixMain\.part-\d{3}\.inc$/u.test(rel)) continue;
    assert.match(rel, /\.(?:hpp|inl)$/u, `SDK 目录不得包含非 Header-Only 产物：${rel}`);
    const text = readFileSync(file, 'utf8');
    assert.ok(Buffer.byteLength(text, 'utf8') < 40_000, `${rel} 必须严格小于40K`);
    assert.equal(text, `${text.trimEnd()}\n`, `${rel} 必须只保留一个文件末尾换行`);
    assert.doesNotMatch(text, /#include\s*<(?:vector|string|map|set|optional|variant|stdexcept|memory|span)>/u, `${rel} 不得引入 STL 容器或异常头`);
    assert.doesNotMatch(text, /\bOFSLError\b|\bthrow\b|ofstd_canonical_json\.h/u, `${rel} 不得包含旧异常或 ofstd_canonical_json.h`);
  }

  const inlFiles = allFiles.filter((file) => file.endsWith('.inl'));
  for (const inlFile of inlFiles) {
    const inlText = readFileSync(inlFile, 'utf8');
    assert.match(inlText, /#error\s+"请通过 .*\.hpp 包含此实现分片，禁止直接包含"/u);
    const parentHpp = resolve(dirname(inlFile), `${relative(dirname(inlFile), inlFile).replace(/\.part-\d{3}\.inl$/u, '.hpp')}`);
    assert.equal(existsSync(parentHpp), true, `实现分片缺少对应主头：${parentHpp}`);
    const parentText = readFileSync(parentHpp, 'utf8');
    assert.match(parentText, new RegExp(`#include "${relative(dirname(inlFile), inlFile).replaceAll('.', '\\.')}"`, 'u'));
  }
});
