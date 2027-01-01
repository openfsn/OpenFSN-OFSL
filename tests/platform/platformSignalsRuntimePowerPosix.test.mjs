// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-platform-signals
// Plan0010 P4.2：platform SignalWatch、OsRuntimeStats 与 Power.info Linux POSIX 实测。
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { repoRoot } from '../config/testSupport.mjs';
import { runCommandResult } from '../framework/run-command.mjs';

const tempBase = resolve(repoRoot, 'temp');

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

test('Linux Native：链接真实 libofsl_platform.so 验证 SignalWatch、OsRuntimeStats 与 Power.info', {
  skip: process.platform !== 'linux' ? '本实测仅在 Linux Native 宿主执行' : false,
  timeout: 180_000,
}, (context) => {
  const testSource = resolve(repoRoot, 'tests/platform/native/platform_signals_runtime_posix_test.cpp');
  assert.equal(existsSync(testSource), true, `缺少 Native 测试源码：${testSource}`);

  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'linux-x64' });
  const nativePlatformDir = resolve(layout.paths.libraries, 'native/platform');
  const nativeHardwareDir = resolve(layout.paths.libraries, 'native/hardware');
  const genSdkIncludeDir = resolve(layout.paths.generated, 'cpp_sdk/platform');
  const genHardwareSdkIncludeDir = resolve(layout.paths.generated, 'cpp_sdk/hardware');
  const platformSo = resolve(nativePlatformDir, 'libofsl_platform.so');
  const hardwareSo = resolve(nativeHardwareDir, 'libofsl_hardware.so');

  assert.equal(existsSync(platformSo), true, `缺少已构建 libofsl_platform.so：${platformSo}`);
  assert.equal(existsSync(hardwareSo), true, `缺少已构建 libofsl_hardware.so：${hardwareSo}`);
  assert.equal(existsSync(resolve(genSdkIncludeDir, 'Platform.hpp')), true, `缺少生成的 Platform.hpp：${genSdkIncludeDir}`);
  assert.equal(existsSync(resolve(genHardwareSdkIncludeDir, 'Hardware.hpp')), true, `缺少生成的 Hardware.hpp：${genHardwareSdkIncludeDir}`);

  mkdirSync(tempBase, { recursive: true });
  const workDir = mkdtempSync(join(tempBase, 'platform-signals-runtime-linux-'));
  writeText(join(workDir, 'README.md'), '归属：Plan0010 P4.2 platform SignalWatch/Runtime/Power Linux Native 实测临时目录，测试结束自动清理。\n');
  context.after(() => rmSync(workDir, { recursive: true, force: true }));

  copyFileSync(platformSo, join(workDir, 'libofsl_platform.so'));
  copyFileSync(hardwareSo, join(workDir, 'libofsl_hardware.so'));
  const exePath = join(workDir, 'platform_signals_runtime_test');

  const compileResult = runCommandResult(
    'g++',
    [
      '-std=c++20',
      '-O2',
      `-I${genSdkIncludeDir}`,
      `-I${genHardwareSdkIncludeDir}`,
      `-I${resolve(repoRoot, 'cpp/c_api')}`,
      `-I${resolve(repoRoot, 'cpp/runtime')}`,
      testSource,
      join(workDir, 'libofsl_platform.so'),
      join(workDir, 'libofsl_hardware.so'),
      '-Wl,-rpath,$ORIGIN',
      '-lpthread',
      '-o',
      exePath,
    ],
    { cwd: workDir, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
  );
  assert.equal(compileResult.error, undefined, compileResult.error?.message);
  assert.equal(compileResult.status, 0, `g++ 编译失败:\n${compileResult.stdout}\n${compileResult.stderr}`);

  const runResult = runCommandResult(exePath, [], { cwd: workDir, timeout: 30_000 });
  assert.equal(runResult.error, undefined, runResult.error?.message);
  assert.equal(runResult.status, 0, `Linux 实测运行失败：\n${runResult.stdout}\n${runResult.stderr}`);
  assert.match(runResult.stdout, /PLATFORM_SIGNALS_RUNTIME_POWER_POSIX_OK/u);
});
