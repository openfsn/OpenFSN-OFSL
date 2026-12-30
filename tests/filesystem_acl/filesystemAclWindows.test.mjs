// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

test('Windows Native filesystem_acl Protected DACL 与 mkstemp 全链路实测', {
  timeout: 180_000,
  skip: process.platform !== 'win32' ? '本实测仅在 Windows Native 宿主执行' : false,
}, (t) => {
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'windows-x64' });
  const aclLibDir = resolve(layout.paths.libraries, 'native', 'filesystem_acl');
  const aclSdkInclude = resolve(layout.paths.generated, 'cpp_sdk', 'filesystem_acl');
  const cApiInclude = resolve(layout.paths.generated, 'cpp_sdk');
  const catalogPath = resolve(layout.paths.generated, 'metadata', 'permission-catalog', 'filesystem_acl.json');

  for (const required of [
    resolve(aclLibDir, 'ofsl_filesystem_acl.dll'),
    resolve(aclLibDir, 'ofsl_filesystem_acl.lib'),
    resolve(aclLibDir, 'ofsl_filesystem_acl_cpp_sdk_static.lib'),
    resolve(aclSdkInclude, 'FilesystemAcl.hpp'),
    catalogPath,
  ]) {
    assert.ok(existsSync(required), `缺少构建产物：${required}`);
  }

  const workDir = mkRepoTempDir(repoRoot, ['tests', 'filesystem_acl', 'acl-native'], 'run');
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  writeFileSync(resolve(workDir, 'README.md'), 'Windows Native filesystem_acl 实测临时目录，测试结束清理。\n', 'utf8');
  copyFileSync(resolve(aclLibDir, 'ofsl_filesystem_acl.dll'), resolve(workDir, 'ofsl_filesystem_acl.dll'));
  const dataRoot = resolve(workDir, 'sandbox-root');
  mkdirSync(dataRoot, { recursive: true });

  const result = runNativeFixture({
    cwd: workDir,
    sources: [resolve(repoRoot, 'tests/filesystem_acl/native/filesystem_acl_windows_suite.cpp')],
    includeDirectories: [
      aclSdkInclude,
      cApiInclude,
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
    ],
    output: resolve(workDir, 'filesystem_acl_windows_suite.exe'),
    linkLibraries: [
      resolve(aclLibDir, 'ofsl_filesystem_acl_cpp_sdk_static.lib'),
      resolve(aclLibDir, 'ofsl_filesystem_acl.lib'),
      'advapi32.lib',
    ],
    runArguments: [dataRoot, catalogPath],
    compileTimeout: 120_000,
    runTimeout: 60_000,
    label: 'Windows Native filesystem_acl 套件',
  });

  assert.equal(result.compile.status, 0, `${result.compile.stdout}\n${result.compile.stderr}`);
  assert.equal(result.run?.status, 0, `${result.run?.stdout}\n${result.run?.stderr}`);
  assert.match(result.run.stdout, /Windows Native filesystem_acl 全链路实测通过/u);
});
