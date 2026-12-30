// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// Linux POSIX filesystem_io / filesystem_meta / filesystem_lock 实机验收：writeAtomic(0600)、statfs 子路径非 EBADF、LockHandle。
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runCommandResult } from '../framework/run-command.mjs';
import { mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

test('Linux POSIX filesystem_io / meta / lock 与 statfs 子路径实测', {
  timeout: 180_000,
  skip: process.platform !== 'linux' ? '本实测仅在 Linux Native 宿主执行' : false,
}, (t) => {
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'linux-x64' });
  const fsLibDir = resolve(layout.paths.libraries, 'native', 'filesystem');
  const ioSdkInclude = resolve(layout.paths.generated, 'cpp_sdk', 'filesystem_io');
  const metaSdkInclude = resolve(layout.paths.generated, 'cpp_sdk', 'filesystem_meta');
  const lockSdkInclude = resolve(layout.paths.generated, 'cpp_sdk', 'filesystem_lock');
  const cApiInclude = resolve(layout.paths.generated, 'cpp_sdk');
  const catalogPath = resolve(layout.paths.generated, 'metadata', 'permission-catalog', 'filesystem_io.json');

  const fsSo = resolve(fsLibDir, 'libofsl_filesystem.so');
  const ioSdkStatic = resolve(fsLibDir, 'libofsl_filesystem_io_cpp_sdk_static.a');
  const metaSdkStatic = resolve(fsLibDir, 'libofsl_filesystem_meta_cpp_sdk_static.a');
  const lockSdkStatic = resolve(fsLibDir, 'libofsl_filesystem_lock_cpp_sdk_static.a');
  for (const required of [
    fsSo,
    ioSdkStatic,
    metaSdkStatic,
    lockSdkStatic,
    resolve(ioSdkInclude, 'FilesystemIo.hpp'),
    resolve(metaSdkInclude, 'FilesystemMeta.hpp'),
    resolve(lockSdkInclude, 'FilesystemLock.hpp'),
    catalogPath,
  ]) {
    assert.ok(existsSync(required), `缺少构建产物：${required}`);
  }

  const workDir = mkRepoTempDir(repoRoot, ['tests', 'filesystem_io', 'io-posix'], 'run');
  // linux-native-file-v1 仅准入 ext4/tmpfs；WSL 下仓目录处于 9p，因此测试沙箱数据根申请在 /tmp 下并独立清理。
  const dataRoot = mkdtempSync(join(tmpdir(), 'ofsl-fs-io-posix-'));
  t.after(() => {
    rmSync(workDir, { recursive: true, force: true });
    rmSync(dataRoot, { recursive: true, force: true });
  });
  writeFileSync(resolve(workDir, 'README.md'), 'Linux POSIX filesystem_io 实测编译临时目录，测试结束清理。\n', 'utf8');
  copyFileSync(fsSo, resolve(workDir, 'libofsl_filesystem.so'));

  const exePath = resolve(workDir, 'filesystem_io_posix_suite');
  const compileRes = runCommandResult(
    'g++',
    [
      '-std=c++20',
      '-O2',
      `-I${ioSdkInclude}`,
      `-I${metaSdkInclude}`,
      `-I${lockSdkInclude}`,
      `-I${cApiInclude}`,
      `-I${resolve(repoRoot, 'cpp/c_api')}`,
      `-I${resolve(repoRoot, 'cpp/runtime')}`,
      resolve(repoRoot, 'tests/filesystem_io/native/filesystem_io_posix_suite.cpp'),
      ioSdkStatic,
      metaSdkStatic,
      lockSdkStatic,
      resolve(workDir, 'libofsl_filesystem.so'),
      '-Wl,-rpath,$ORIGIN',
      '-lpthread',
      '-o',
      exePath,
    ],
    { cwd: workDir, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
  );
  assert.equal(compileRes.error, undefined, compileRes.error?.message);
  assert.equal(compileRes.status, 0, `g++ 编译失败:\n${compileRes.stdout}\n${compileRes.stderr}`);

  const runRes = runCommandResult(exePath, [dataRoot, catalogPath], {
    cwd: workDir,
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(runRes.error, undefined, runRes.error?.message);
  assert.equal(runRes.status, 0, `filesystem_io_posix_suite 执行失败:\n${runRes.stdout}\n${runRes.stderr}`);
  assert.match(runRes.stdout, /LINUX_POSIX_FILESYSTEM_IO_OK/u);
});
