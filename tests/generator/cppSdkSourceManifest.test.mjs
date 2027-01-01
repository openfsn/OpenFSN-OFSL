// 验证 v3 Header-Only C++ SDK 分片守卫、40KB 体积门禁、残留旧编译源文件清理与废弃 manifest 彻底移除。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import * as cppSdkSharding from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import {
  CPP_SDK_ARTIFACT_LIMIT_BYTES,
  isCppSdkImplementationPlan,
  reconcileCppSdkArtifacts,
  renderCppSdkImplementationPlans,
  validateCppSdkArtifactSizes,
} from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');

function write(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

function collectFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(abs, out);
    else out.push(abs);
  }
  return out;
}

test('v3 Header-Only C++ SDK 不再导出 readCppSdkSourceManifest，且生成产物无 .sources.json', (t) => {
  assert.equal(Object.hasOwn(cppSdkSharding, 'readCppSdkSourceManifest'), false);
  assert.equal('readCppSdkSourceManifest' in cppSdkSharding, false);
  assert.equal(isCppSdkImplementationPlan({ templatePath: 'generator/templates/cpp_sdk/sdk.cpp.ejs' }), false);
  assert.deepEqual(renderCppSdkImplementationPlans(), []);

  const renderDir = mkRepoTempDir(repoRoot, ['tests', 'cpp-sdk-header-only-manifest'], 'gen');
  t.after(() => cleanupRepoTempDir(repoRoot, renderDir));
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: renderDir });
  const result = runGenerator({
    moduleName: 'execution',
    outputRoot: renderDir,
    generatedRoot: layout.paths.generated,
  });
  assert.deepEqual(result.failures, [], `execution 生成失败：${result.failures.join('\n')}`);

  const sdkDir = resolve(layout.paths.generated, 'cpp_sdk', 'execution');
  const files = collectFiles(sdkDir).map((abs) => abs.replaceAll('\\', '/'));
  assert.ok(files.some((file) => file.endsWith('/Execution.hpp')), '缺少主入口 Execution.hpp');
  assert.ok(files.some((file) => file.includes('/owners/') && file.endsWith('.hpp')), '缺少 owner 头文件');
  assert.equal(files.some((file) => file.endsWith('.sources.json')), false, 'Header-Only 产物不得包含 .sources.json');
  assert.equal(
    files.some((file) => /\/Execution(?:\.part-\d{3})?\.cpp$/u.test(file) || /\/Execution\.support(?:\.part-\d{3})?\.(?:hpp|inc)$/u.test(file)),
    false,
    'Header-Only 产物不得包含已淘汰的 Execution.cpp / .support 源文件',
  );
});

test('reconcileCppSdkArtifacts 对残留旧 .cpp/.sources.json/.support.hpp 与过期 owner .hpp/.inl 严格 fail-closed 并支持清理', (t) => {
  const root = mkRepoTempDir(repoRoot, ['tests', 'cpp-sdk-header-only-reconcile'], 'case');
  t.after(() => cleanupRepoTempDir(repoRoot, root));
  const sdkDir = resolve(root, 'dist', 'cpp_sdk', 'fixture');
  const expectedHeader = resolve(sdkDir, 'Fixture.hpp');
  const expectedOwner = resolve(sdkDir, 'owners', 'Alpha.hpp');
  const expectedInl = resolve(sdkDir, 'owners', 'Alpha.part-000.inl');
  const staleOwner = resolve(sdkDir, 'owners', 'StaleOwner.hpp');
  const staleInl = resolve(sdkDir, 'owners', 'Alpha.part-999.inl');
  const legacyFiles = [
    resolve(sdkDir, 'Fixture.cpp'),
    resolve(sdkDir, 'Fixture.part-000.cpp'),
    resolve(sdkDir, 'Fixture.sources.json'),
    resolve(sdkDir, 'Fixture.support.hpp'),
    resolve(sdkDir, 'Fixture.support.part-000.inc'),
  ];

  write(expectedHeader, '#pragma once\n');
  write(expectedOwner, '#pragma once\n');
  write(expectedInl, '// inl\n');
  write(staleOwner, '// stale\n');
  write(staleInl, '// stale inl\n');
  for (const file of legacyFiles) write(file, '// legacy\n');

  const plans = [
    {
      templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
      relativeOutputPath: 'dist/cpp_sdk/fixture/Fixture.hpp',
      outputPath: expectedHeader,
      text: '#pragma once\n',
    },
    {
      templatePath: 'generator/templates/cpp_sdk/sdk-owner.hpp.ejs',
      relativeOutputPath: 'dist/cpp_sdk/fixture/owners/Alpha.hpp',
      outputPath: expectedOwner,
      text: '#pragma once\n',
    },
    {
      templatePath: 'generator/templates/cpp_sdk/sdk-owner.hpp.ejs',
      relativeOutputPath: 'dist/cpp_sdk/fixture/owners/Alpha.part-000.inl',
      outputPath: expectedInl,
      text: '// inl\n',
    },
  ];

  const checkFailures = [];
  reconcileCppSdkArtifacts(plans, { root, check: true, failures: checkFailures });
  assert.ok(checkFailures.some((item) => item.includes('过期 owner header/inl')), checkFailures.join('\n'));
  for (const name of ['Fixture.cpp', 'Fixture.part-000.cpp', 'Fixture.sources.json', 'Fixture.support.hpp', 'Fixture.support.part-000.inc']) {
    assert.ok(checkFailures.some((item) => item.includes(name)), `check 模式必须报告残留旧文件 ${name}`);
  }

  const cleanFailures = [];
  reconcileCppSdkArtifacts(plans, { root, check: false, failures: cleanFailures });
  assert.deepEqual(cleanFailures, []);
  assert.equal(existsSync(expectedHeader), true);
  assert.equal(existsSync(expectedOwner), true);
  assert.equal(existsSync(expectedInl), true);
  assert.equal(existsSync(staleOwner), false);
  assert.equal(existsSync(staleInl), false);
  for (const file of legacyFiles) assert.equal(existsSync(file), false);
});

test('validateCppSdkArtifactSizes 拒绝超过 40KB 的 Header-Only .hpp/.inl 产物', () => {
  const failures = [];
  validateCppSdkArtifactSizes([
    { relativeOutputPath: 'dist/cpp_sdk/fixture/owners/Small.hpp', text: 'x'.repeat(128) },
    { relativeOutputPath: 'dist/cpp_sdk/fixture/owners/TooLarge.part-000.inl', text: 'x'.repeat(CPP_SDK_ARTIFACT_LIMIT_BYTES) },
  ], failures);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /TooLarge\.part-000\.inl.*必须小于 40000/u);
});
