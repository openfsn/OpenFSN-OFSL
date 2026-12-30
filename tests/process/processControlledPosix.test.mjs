// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-process-module
// Process Linux/POSIX 实机验收：异步结构化 SpawnRequest、零信任环境隔离、特殊参数往返、killpg 进程树清理、FD_CLOEXEC 与 reaped_ 防误杀。
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runCommandResult } from '../framework/run-command.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const tempBase = resolve(repoRoot, 'temp');

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

let compiledHarness = null;

function ensurePosixTestHarness() {
  if (compiledHarness) return compiledHarness;
  const testSource = resolve(repoRoot, 'tests/process/native/process_controlled_posix_test.cpp');
  assert.equal(existsSync(testSource), true, `缺少 Linux Native 测试源码：${testSource}`);

  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'linux-x64' });
  const nativeProcessDir = resolve(layout.paths.libraries, 'native/process');
  const genSdkIncludeDir = resolve(layout.paths.generated, 'cpp_sdk/process');
  const processSo = resolve(nativeProcessDir, 'libofsl_process.so');
  const processSdkStaticLib = resolve(nativeProcessDir, 'libofsl_process_cpp_sdk_static.a');

  assert.equal(existsSync(processSo), true, `缺少已构建 libofsl_process.so：${processSo}`);
  assert.equal(existsSync(processSdkStaticLib), true, `缺少已构建 libofsl_process_cpp_sdk_static.a：${processSdkStaticLib}`);
  assert.equal(existsSync(resolve(genSdkIncludeDir, 'Process.hpp')), true, `缺少生成的 Process.hpp：${genSdkIncludeDir}`);

  mkdirSync(tempBase, { recursive: true });
  const workDir = mkdtempSync(join(tempBase, 'process-controlled-posix-'));
  writeText(join(workDir, 'README.md'), '归属：Plan0001 P3.1 process Linux POSIX 实测临时目录，测试结束自动清理。\n');
  copyFileSync(processSo, join(workDir, 'libofsl_process.so'));
  const exePath = join(workDir, 'process_controlled_posix_test');

  const compileRes = runCommandResult(
    'g++',
    [
      '-std=c++20',
      '-O2',
      `-I${genSdkIncludeDir}`,
      `-I${resolve(repoRoot, 'cpp/c_api')}`,
      `-I${resolve(repoRoot, 'cpp/runtime')}`,
      testSource,
      processSdkStaticLib,
      join(workDir, 'libofsl_process.so'),
      '-Wl,-rpath,$ORIGIN',
      '-lpthread',
      '-o',
      exePath,
    ],
    { cwd: workDir, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
  );
  assert.equal(compileRes.error, undefined, compileRes.error?.message);
  assert.equal(compileRes.status, 0, `g++ 编译失败:\n${compileRes.stdout}\n${compileRes.stderr}`);

  compiledHarness = { workDir, exePath };
  return compiledHarness;
}

function runPosixCase(caseName) {
  const { workDir, exePath } = ensurePosixTestHarness();
  const res = runCommandResult(
    exePath,
    [process.execPath, repoRoot, caseName],
    {
      cwd: workDir,
      timeout: 60_000,
      env: { ...process.env, OFSL_PARENT_SECRET: 'topsecret_parent_do_not_leak' },
    },
  );
  assert.equal(res.error, undefined, res.error?.message);
  assert.equal(res.status, 0, `case=${caseName} 失败:\nstdout=${res.stdout}\nstderr=${res.stderr}`);
  assert.match(res.stdout, new RegExp(`PROCESS_CONTROLLED_POSIX_OK:${caseName}`, 'u'));
}

test.after(() => {
  if (compiledHarness?.workDir) {
    rmSync(compiledHarness.workDir, { recursive: true, force: true });
  }
});

test('process POSIX：posix_spawn、显式环境与默认禁止继承父环境变量', { skip: process.platform !== 'linux' }, () => {
  runPosixCase('spawn_env_isolation');
});

test('process POSIX：参数含空格、引号、反斜杠、换行与环境变量原样往返', { skip: process.platform !== 'linux' }, () => {
  runPosixCase('special_args_roundtrip');
});

test('process POSIX：拒绝 shell/脚本宿主/非法路径/危险环境变量/NUL与控制字符/未授权调用', { skip: process.platform !== 'linux' }, () => {
  runPosixCase('reject_invalid_and_unauthorized');
});

test('process POSIX：拒绝 SpawnRequest 未知字段与超 canonical_input_max_bytes (524288) 上限', { skip: process.platform !== 'linux' }, () => {
  runPosixCase('reject_unknown_fields_and_budgets');
});

test('process POSIX：进程组 killpg 彻底清理子进程与孙子进程（stop/kill/dispose）', { skip: process.platform !== 'linux' }, () => {
  runPosixCase('pgid_tree_cleanup');
});

test('process POSIX：FD_CLOEXEC/closefrom 防句柄泄漏与 reaped_ 回收后不误杀', { skip: process.platform !== 'linux' }, () => {
  runPosixCase('fd_cloexec_and_reaped_safety');
});

test('process POSIX：输出上限截断、probe 不存在 PID 与 ownerCleanup 全量清理', { skip: process.platform !== 'linux' }, () => {
  runPosixCase('output_limit_probe_and_owner_cleanup');
});

test('process POSIX：并发 wait(5000) 与 ownerCleanup 竞态下无 UAF 且快速退出', { skip: process.platform !== 'linux' }, () => {
  runPosixCase('concurrent_wait_and_owner_cleanup');
});
