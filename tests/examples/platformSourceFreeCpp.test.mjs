import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';

import { runCommandResult } from '../framework/run-command.mjs';

import {
  createSourceFreeCppConfig,
  resolveVisualStudioGeneratorInstance,
  runSourceFreeCppModule,
} from '../../scripts/examples/run-source-free-cpp-module.mjs';

const root = resolve(import.meta.dirname, '..', '..');
const exampleRoot = resolve(root, 'examples', 'platform-v2', 'cpp');

test('platform source-free C++ runner 固定 native-cpp 物化参数并使用 temp 交付根', () => {
  const runRoot = resolve(root, 'temp', 'platform-source-free-cpp-test');
  const config = createSourceFreeCppConfig({
    moduleName: 'platform',
    releaseVersion: '2.1.0',
    rootDir: root,
    runRoot,
  });

  const { packagePlan, ...materializeOptions } = config.materializeOptions;
  assert.equal(packagePlan.valid, true);
  assert.deepEqual(materializeOptions, {
    deliverySurface: 'native-cpp',
    deliveryRoot: resolve(runRoot, 'delivery'),
    skipBuild: true,
    moduleNames: ['platform'],
    releaseVersion: '2.1.0',
    sourceRoot: root,
  });
  assert.equal(config.projectRoot, exampleRoot);
  assert.equal(config.sourceFiles.length, 1);
  assert.equal(config.sourceFiles[0], resolve(exampleRoot, 'main.cpp'));
  assert.equal(config.executableName, 'OFSL.CPP.platform.Example');
});

test('Windows source-free C++ runner 复用 Native 工具解析器选择 Visual Studio 实例', () => {
  if (process.platform !== 'win32') return;
  const instance = resolveVisualStudioGeneratorInstance().replaceAll('\\', '/');
  assert.match(instance, /Microsoft Visual Studio\/2022\/(?:BuildTools|Professional)$/u);
});

test('source-free C++ runner 实际调用物化入口，缺少物化文件时 fail-closed 并写 receipt', () => {
  const runRoot = mkdtempSync(resolve(root, 'temp', 'platform-source-free-cpp-red-'));
  let materializeOptions;
  try {
    const result = runSourceFreeCppModule({
      moduleName: 'platform',
      releaseVersion: '2.1.0',
      rootDir: root,
      runRoot,
    }, {
      runMaterialize: (options) => { materializeOptions = options; },
    });
    const { packagePlan, ...actualOptions } = materializeOptions;
    assert.equal(packagePlan.valid, true);
    assert.deepEqual(actualOptions, {
      deliverySurface: 'native-cpp',
      deliveryRoot: resolve(runRoot, 'delivery'),
      skipBuild: true,
      moduleNames: ['platform'],
      releaseVersion: '2.1.0',
      sourceRoot: root,
    });
    assert.equal(result.status, 'fail');
    assert.equal(existsSync(result.receiptPath), true);
    const receipt = JSON.parse(readFileSync(result.receiptPath, 'utf8'));
    assert.equal(receipt.status, 'fail');
    assert.equal(receipt.exitCode, 1);
    assert.equal(receipt.source?.checkout?.digest?.length, 64);
    assert.equal(receipt.candidate?.sourceTreeDigest, receipt.source.checkout.digest);
    assert.equal(receipt.candidate?.artifactManifestDigest, receipt.artifactManifest.digest);
  } finally {
    rmSync(runRoot, { recursive: true, force: true });
  }
});

test('platform P001/P002/P025 source-free C++ --ci-json 输出必须是完整 JSON 对象', { skip: !process.env.OFSL_SOURCE_FREE_CPP_EXE }, () => {
  const executable = resolve(process.env.OFSL_SOURCE_FREE_CPP_EXE);
  const result = runCommandResult(executable, ['--ci-json'], {
    cwd: dirname(executable),
    windowsHide: true,
    timeout: 30_000,
    maxBuffer: 128 * 1024,
  });
  assert.equal(result.status, 0, `${result.stdout ?? ''}${result.stderr ?? ''}`);
  const jsonLine = result.stdout.trim().split(/\r?\n/u).filter(Boolean).at(-1);
  assert.ok(jsonLine, 'source-free C++ 示例必须输出 JSON 行');
  const payload = JSON.parse(jsonLine);
  assert.deepEqual(Object.keys(payload).sort(), [
    'authorized',
    'caseId',
    'module',
    'schemaVersion',
    'status',
    'unauthorizedStatus',
  ]);
  assert.equal(payload.module, 'platform');
  assert.equal(payload.status, 'pass');
  assert.match(payload.caseId, /P001-P002-P025/u);
  assert.deepEqual(Object.keys(payload.authorized).sort(), ['capability', 'runtime', 'system']);
  assert.equal(payload.authorized.capability.ageMs, 0);
  assert.equal(payload.authorized.capability.itemCount, 25);
  assert.equal(payload.authorized.capability.totalCount, 25);
});

test('platform P001/P002/P025 source-free CMake/EXE 只依赖物化 SDK 且不泄漏仓库源码', () => {
  const cmakePath = resolve(exampleRoot, 'CMakeLists.txt');
  const cppPath = resolve(exampleRoot, 'main.cpp');
  assert.equal(existsSync(cmakePath), true, '缺少 platform CMake consumer');
  assert.equal(existsSync(cppPath), true, '缺少 platform C++ consumer');
  const cmake = readFileSync(cmakePath, 'utf8');
  const cpp = readFileSync(cppPath, 'utf8');

  assert.match(cmake, /add_executable\([^\)]*main\.cpp/u);
  assert.match(cmake, /ofsl_platform_cpp_sdk_static\.lib/u);
  assert.match(cmake, /ofsl_platform\.lib/u);
  assert.match(cmake, /ofsl_platform\.dll/u);
  assert.match(cmake, /macos-(?:x86_64|aarch64)/u);
  assert.match(cmake, /linux-(?:x64|aarch64)/u);
  assert.match(cmake, /libofsl_platform\.(?:so|dylib)/u);
  assert.doesNotMatch(cmake, /add_subdirectory|FetchContent|OFSL_ROOT|cpp[\\/]core|cpp[\\/]c_api|dist[\\/](?:cpp|cpp_sdk)/iu);
  assert.doesNotMatch(cpp, /cpp[\\/]core|cpp[\\/]c_api|dist[\\/](?:cpp|cpp_sdk)|build[\\/]native/iu);
  assert.match(cpp, /ofsn_context_create_from_json/u);
  assert.match(cpp, /System::info/u);
  assert.match(cpp, /Runtime::info/u);
  assert.match(cpp, /platform\.system\.read/u);
  assert.match(cpp, /OFSN_ERR_PERMISSION_DENIED/u);
  assert.match(cpp, /SystemInfo/u);
  assert.match(cpp, /buildNumber/u);
  assert.match(cpp, /kernelName/u);
  assert.match(cpp, /kernelVersion/u);
  assert.match(cpp, /Coverage::(?:COMPLETE|PARTIAL)/u);
  assert.match(cpp, /Source::(?:WINDOWS|LINUX|MACOS|ANDROID|IOS|WEB)/u);
  assert.match(cpp, /processArchitecture/u);
});
