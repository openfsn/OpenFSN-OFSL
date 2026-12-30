// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

test('Windows Native filesystem_io / meta / lock 高级能力全链路实测', {
  timeout: 180_000,
  skip: process.platform !== 'win32' ? '本实测仅在 Windows Native 宿主执行' : false,
}, (t) => {
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'windows-x64' });
  const fsLibDir = resolve(layout.paths.libraries, 'native', 'filesystem');
  const ioLibDir = resolve(layout.paths.libraries, 'native', 'filesystem_io');
  const metaLibDir = resolve(layout.paths.libraries, 'native', 'filesystem_meta');
  const lockLibDir = resolve(layout.paths.libraries, 'native', 'filesystem_lock');
  const ioSdkInclude = resolve(layout.paths.generated, 'cpp_sdk', 'filesystem_io');
  const metaSdkInclude = resolve(layout.paths.generated, 'cpp_sdk', 'filesystem_meta');
  const lockSdkInclude = resolve(layout.paths.generated, 'cpp_sdk', 'filesystem_lock');
  const cApiInclude = resolve(layout.paths.generated, 'cpp_sdk');
  const catalogPath = resolve(layout.paths.generated, 'metadata', 'permission-catalog', 'filesystem.json');

  for (const required of [
    resolve(fsLibDir, 'ofsl_filesystem.dll'),
    resolve(fsLibDir, 'ofsl_filesystem.lib'),
    resolve(ioLibDir, 'ofsl_filesystem_io_cpp_sdk_static.lib'),
    resolve(metaLibDir, 'ofsl_filesystem_meta_cpp_sdk_static.lib'),
    resolve(lockLibDir, 'ofsl_filesystem_lock_cpp_sdk_static.lib'),
    resolve(ioSdkInclude, 'FilesystemIo.hpp'),
    resolve(metaSdkInclude, 'FilesystemMeta.hpp'),
    resolve(lockSdkInclude, 'FilesystemLock.hpp'),
    catalogPath,
  ]) {
    assert.ok(existsSync(required), `缺少构建产物：${required}`);
  }

  const workDir = mkRepoTempDir(repoRoot, ['tests', 'filesystem_io', 'io-native'], 'run');
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  writeFileSync(resolve(workDir, 'README.md'), 'Windows Native filesystem_io 实测临时目录，测试结束清理。\n', 'utf8');
  copyFileSync(resolve(fsLibDir, 'ofsl_filesystem.dll'), resolve(workDir, 'ofsl_filesystem.dll'));
  const dataRoot = resolve(workDir, 'sandbox-root');
  mkdirSync(dataRoot, { recursive: true });

  const result = runNativeFixture({
    cwd: workDir,
    sources: [resolve(repoRoot, 'tests/filesystem_io/native/filesystem_io_windows_suite.cpp')],
    includeDirectories: [
      ioSdkInclude,
      metaSdkInclude,
      lockSdkInclude,
      cApiInclude,
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
    ],
    output: resolve(workDir, 'filesystem_io_windows_suite.exe'),
    linkLibraries: [
      resolve(ioLibDir, 'ofsl_filesystem_io_cpp_sdk_static.lib'),
      resolve(metaLibDir, 'ofsl_filesystem_meta_cpp_sdk_static.lib'),
      resolve(lockLibDir, 'ofsl_filesystem_lock_cpp_sdk_static.lib'),
      resolve(fsLibDir, 'ofsl_filesystem.lib'),
      'advapi32.lib',
    ],
    runArguments: [dataRoot, catalogPath],
    compileTimeout: 120_000,
    runTimeout: 60_000,
    label: 'Windows Native filesystem_io 套件',
  });

  assert.equal(result.compile.status, 0, `${result.compile.stdout}\n${result.compile.stderr}`);
  assert.equal(result.run?.status, 0, `${result.run?.stdout}\n${result.run?.stderr}`);
  assert.match(result.run.stdout, /Windows Native filesystem_io 拆分全链路实测通过/u);
});

test('Windows Native filesystem_io syncOpen(wx) 排他新建与重复拒绝实测', {
  timeout: 180_000,
  skip: process.platform !== 'win32' ? '本实测仅在 Windows Native 宿主执行' : false,
}, (t) => {
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'windows-x64' });
  const fsLibDir = resolve(layout.paths.libraries, 'native', 'filesystem');
  const catalogPath = resolve(layout.paths.generated, 'metadata', 'permission-catalog', 'filesystem.json');

  for (const required of [
    resolve(fsLibDir, 'ofsl_filesystem.dll'),
    resolve(fsLibDir, 'ofsl_filesystem.lib'),
    catalogPath,
  ]) {
    assert.ok(existsSync(required), `缺少构建产物：${required}`);
  }

  const workDir = mkRepoTempDir(repoRoot, ['tests', 'filesystem_io', 'wx-native'], 'run');
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  writeFileSync(resolve(workDir, 'README.md'), 'Windows Native filesystem_io syncOpen(wx) 实测临时目录，测试结束清理。\n', 'utf8');
  copyFileSync(resolve(fsLibDir, 'ofsl_filesystem.dll'), resolve(workDir, 'ofsl_filesystem.dll'));
  const dataRoot = resolve(workDir, 'sandbox-root');
  mkdirSync(dataRoot, { recursive: true });

  const result = runNativeFixture({
    cwd: workDir,
    sources: [resolve(repoRoot, 'tests/filesystem_io/native/filesystem_wx_suite.cpp')],
    includeDirectories: [
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
    ],
    output: resolve(workDir, 'filesystem_wx_suite.exe'),
    linkLibraries: [resolve(fsLibDir, 'ofsl_filesystem.lib')],
    runArguments: [dataRoot, catalogPath],
    compileTimeout: 120_000,
    runTimeout: 60_000,
    label: 'Windows Native filesystem_io wx 套件',
  });

  assert.equal(result.compile.status, 0, `${result.compile.stdout}\n${result.compile.stderr}`);
  assert.equal(result.run?.status, 0, `${result.run?.stdout}\n${result.run?.stderr}`);
  assert.match(result.run.stdout, /Windows Native filesystem_io syncOpen\(wx\) 排他新建实测通过/u);
});
