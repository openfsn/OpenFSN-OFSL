import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';

function nativeNames(platform, unit) {
  if (platform === 'windows-x64') {
    return {
      cppSdkStatic: `ofsl_${unit}_cpp_sdk_static.lib`,
      cStatic: `ofsl_${unit}_static.lib`,
      cImport: `ofsl_${unit}.lib`,
      dynamic: `ofsl_${unit}.dll`,
    };
  }
  if (platform === 'linux-x64') {
    return {
      cppSdkStatic: `libofsl_${unit}_cpp_sdk_static.a`,
      cStatic: `libofsl_${unit}_static.a`,
      cImport: `libofsl_${unit}.so`,
      dynamic: `libofsl_${unit}.so`,
    };
  }
  if (platform === 'linux-aarch64') return nativeNames('linux-x64', unit);
  if (platform === 'macos-x86_64' || platform === 'macos-aarch64') {
    return {
      cppSdkStatic: `libofsl_${unit}_cpp_sdk_static.a`,
      cStatic: `libofsl_${unit}_static.a`,
      cImport: `libofsl_${unit}.dylib`,
      dynamic: `libofsl_${unit}.dylib`,
    };
  }
  throw new Error(`测试 fixture 不支持平台：${platform}`);
}

function writeNativeFixture(deliveryRoot, platform) {
  for (const unit of ['foundation', 'numeric']) {
    const names = nativeNames(platform, unit);
    for (const scope of ['cpp', 'c']) {
      const libRoot = resolve(deliveryRoot, 'modules', unit, scope, 'lib', platform);
      const binRoot = resolve(deliveryRoot, 'modules', unit, scope, 'bin', platform);
      mkdirSync(libRoot, { recursive: true });
      mkdirSync(binRoot, { recursive: true });
      for (const name of [names.cppSdkStatic, names.cStatic].filter(Boolean)) writeFileSync(resolve(libRoot, name), '', 'utf8');
      if (platform === 'windows-x64') writeFileSync(resolve(libRoot, names.cImport), '', 'utf8');
      else writeFileSync(resolve(binRoot, names.cImport), '', 'utf8');
      writeFileSync(resolve(binRoot, names.dynamic), '', 'utf8');
    }
  }
}

test('fresh C++ consumer 不得回落源码，普通模块必须链接已物化 C++ SDK 与公开 C ABI', async () => {
  const checker = await import('./check-fresh-offline-consumers.mjs');
  const platform = process.platform === 'win32'
    ? 'windows-x64'
    : process.platform === 'darwin'
      ? (process.arch === 'arm64' ? 'macos-aarch64' : 'macos-x86_64')
      : (process.arch === 'arm64' ? 'linux-aarch64' : 'linux-x64');
  const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', 'fresh-cpp-source-free-'));
  const deliveryRoot = resolve(fixtureRoot, 'delivery');
  const sandboxRoot = resolve(fixtureRoot, 'sandbox');
  writeNativeFixture(deliveryRoot, platform);
  try {
    const result = checker.runNativeSurfaceSmoke({
      deliveryRoot,
      configuration: { contractUnits: ['foundation', 'numeric'] },
      idls: Object.fromEntries(['foundation', 'numeric'].map((unit) => [
        unit, JSON.parse(readFileSync(resolve(repoRoot, 'ofsl', 'idl', unit, `${unit}.json`), 'utf8')),
      ])),
      surfaces: ['c', 'cpp'],
      sandboxRoot,
      spawn: (command, args, options) => {
        if (command === 'cmake' && args[0] === '--build') {
          const executableRoot = resolve(args[1], 'bin');
          mkdirSync(executableRoot, { recursive: true });
          const suffix = process.platform === 'win32' ? '.exe' : '';
          for (const unit of ['foundation', 'numeric']) {
            writeFileSync(resolve(executableRoot, `ofsl_cpp_consumer_${unit}${suffix}`), '', 'utf8');
            writeFileSync(resolve(executableRoot, `ofsl_c_consumer_${unit}${suffix}`), '', 'utf8');
          }
        }
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.deepEqual(result.failures, []);
    const cmake = readFileSync(resolve(sandboxRoot, 'native-consumer', 'CMakeLists.txt'), 'utf8');
    assert.doesNotMatch(cmake, /modules[\\/]numeric[\\/]cpp[\\/]src[\\/][^\n]*\.cpp/u);
    assert.doesNotMatch(cmake, /(?:^|[\\/])cpp[\\/](?:core|c_api|pal)(?:[\\/]|$)/iu);
    const foundationTarget = cmake.match(/add_executable\(ofsl_cpp_consumer_foundation[\s\S]*?(?=\n\nadd_executable\(ofsl_cpp_consumer_numeric)/u)?.[0] ?? '';
    const numericCppTarget = cmake.match(/add_executable\(ofsl_cpp_consumer_numeric[\s\S]*?(?=\n\nadd_executable\(ofsl_c_consumer_foundation)/u)?.[0] ?? '';
    assert.doesNotMatch(foundationTarget, /cpp_sdk_static/u);
    assert.match(numericCppTarget, /ofsl_numeric_cpp_sdk_static(?:\.lib|\.a)/u);
    if (process.platform === 'win32') {
      assert.match(numericCppTarget, /ofsl_numeric\.lib/u);
      assert.doesNotMatch(numericCppTarget, /ofsl_numeric_static\.lib/u);
    } else if (platform.startsWith('linux-')) {
      assert.match(numericCppTarget, /cpp[\\/]bin[\\/]linux-(?:x64|aarch64)[\\/]libofsl_numeric\.so/u);
      assert.doesNotMatch(numericCppTarget, /libofsl_numeric_static\.a/u);
    } else {
      assert.match(numericCppTarget, /cpp[\\/]bin[\\/]macos-(?:x86_64|aarch64)[\\/]libofsl_numeric\.dylib/u);
      assert.doesNotMatch(numericCppTarget, /libofsl_numeric_static\.a/u);
    }
    assert.match(cmake, /copy_if_different/u);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('native consumer plan 使用显式平台命名，普通 separate 模块的 C++ 链接不依赖源码', async () => {
  const checker = await import('./check-fresh-offline-consumers.mjs');
  const plans = checker.buildNativeConsumerUnitPlans({
    deliveryRoot: 'D:/fresh/delivery',
    units: ['filesystem_io'],
    platform: 'linux-aarch64',
  });
  assert.equal(plans.length, 1);
  assert.match(plans[0].cppSdkStaticLibrary, /modules[\\/]filesystem_io[\\/]cpp[\\/]lib[\\/]linux-aarch64[\\/]libofsl_filesystem_io_cpp_sdk_static\.a$/u);
  const cmake = checker.buildNativeConsumerCMake({ unitPlans: plans });
  assert.match(cmake, /libofsl_filesystem_io_cpp_sdk_static\.a/u);
  assert.match(cmake, /cpp[\\/]bin[\\/]linux-aarch64[\\/]libofsl_filesystem\.so/u);
  assert.doesNotMatch(cmake, /libofsl_filesystem_static\.a/u);
  assert.doesNotMatch(cmake, /modules[\\/]filesystem_io[\\/]cpp[\\/]src[\\/]/u);
});

test('native consumer 平台目录与动态 C ABI 链接输入复用 canonical artifact mapping', async () => {
  const checker = await import('./check-fresh-offline-consumers.mjs');
  assert.equal(checker.resolveNativeConsumerPlatform('win32', 'x64'), 'windows-x64');
  assert.equal(checker.resolveNativeConsumerPlatform('linux', 'x64'), 'linux-x64');
  assert.equal(checker.resolveNativeConsumerPlatform('linux', 'arm64'), 'linux-aarch64');
  assert.equal(checker.resolveNativeConsumerPlatform('darwin', 'x64'), 'macos-x86_64');
  assert.equal(checker.resolveNativeConsumerPlatform('darwin', 'arm64'), 'macos-aarch64');
  assert.equal(checker.resolveNativeConsumerPlatform('win32', 'arm64'), null);

  for (const [platform, expectedLibrary] of [
    ['linux-x64', 'libofsl_numeric.so'],
    ['linux-aarch64', 'libofsl_numeric.so'],
    ['macos-x86_64', 'libofsl_numeric.dylib'],
    ['macos-aarch64', 'libofsl_numeric.dylib'],
  ]) {
    const [plan] = checker.buildNativeConsumerUnitPlans({
      deliveryRoot: 'D:/fresh/delivery',
      units: ['numeric'],
      platform,
    });
    assert.equal(
      plan.cppCAbiLibrary.replaceAll('\\', '/').endsWith(`modules/numeric/cpp/bin/${platform}/${expectedLibrary}`),
      true,
    );
  }
});
