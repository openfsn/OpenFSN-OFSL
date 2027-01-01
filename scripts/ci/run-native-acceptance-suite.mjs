#!/usr/bin/env node
// 按需增量准备预建 Native 库并依次执行多模块 Native 验收测试群（复用于 full CI）。
// 单一职责：检查目标平台的必需预建 Native 动态库与生成 C API 胶水，仅对缺失项调用既有 build-module-native.mjs 补齐，随后串行执行 5 项验收测试。
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createOfslOutputLayoutEnvironment,
  resolveOfslOutputLayout,
} from '../lib/ofsl-output-layout.mjs';
import { runReleaseProcess } from '../release/lib/release-utils.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** 依次执行的 5 项依赖预建 Native 库的跨平台验收测试。 */
export const NATIVE_ACCEPTANCE_TESTS = Object.freeze([
  'tests/hardware/hardwareNativeAcceptance.test.mjs',
  'tests/archive/archiveNativeAndStreamAcceptance.test.mjs',
  'tests/execution/asyncLoopAndCancelIdAcceptance.test.mjs',
  'tests/ipc/systemPrimitivesAndSandboxAcceptance.test.mjs',
  'tests/ofstd/ofstdCoreDeltaAndCryptoJose.test.mjs',
]);

/**
 * 5 项 Native 验收测试所需的全部预建 Native 模块清单：
 * - `libraryDir`：落盘于 `<libraries>/native/<libraryDir>/` 的物理库目录
 * - `libraryName`：纯 C ABI 动态库/导入库基底名（如 `ofsl_hardware`）
 * - `buildModule`：缺失时传给 `scripts/native/build-module-native.mjs --module` 的单元名
 * - `generatedCppHeader`：可选，需要核验的 Header-Only 生成头文件（相对 `layout.paths.generated`）
 * - `generatedCapi`：需要校验已生成的 C API 源文件路径（相对 `layout.paths.generated`）
 * - `networkMigration`：Network 单元须显式传入 `--enable-network-native-provider-migration`
 */
const HEADER_ONLY_RUNTIME_HEADERS = Object.freeze([
  'cpp/runtime/ofsn_cpp_sdk_base.hpp',
  'cpp/runtime/ofsn_cpp_json.hpp',
]);

export const REQUIRED_NATIVE_BUILDS = Object.freeze([
  Object.freeze({
    libraryDir: 'hardware',
    libraryName: 'ofsl_hardware',
    buildModule: 'hardware',
    generatedCppHeader: 'cpp_sdk/hardware/Hardware.hpp',
    generatedCapi: 'cpp/hardware/hardware_c_api.cpp',
    networkMigration: false,
  }),
  Object.freeze({
    libraryDir: 'device_identity',
    libraryName: 'ofsl_device_identity',
    buildModule: 'device_identity',
    generatedCppHeader: 'cpp_sdk/device_identity/DeviceIdentity.hpp',
    generatedCapi: 'cpp/device_identity/device_identity_c_api.cpp',
    networkMigration: false,
  }),
  Object.freeze({
    libraryDir: 'archive',
    libraryName: 'ofsl_archive',
    buildModule: 'archive',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: false,
  }),
  Object.freeze({
    libraryDir: 'execution',
    libraryName: 'ofsl_execution',
    buildModule: 'execution',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: false,
  }),
  Object.freeze({
    libraryDir: 'filesystem',
    libraryName: 'ofsl_filesystem',
    buildModule: 'filesystem_io',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: false,
  }),
  Object.freeze({
    libraryDir: 'network_http',
    libraryName: 'ofsl_network_http',
    buildModule: 'network_http',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: true,
  }),
  Object.freeze({
    libraryDir: 'network_tls',
    libraryName: 'ofsl_network_tls',
    buildModule: 'network_tls',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: true,
  }),
  Object.freeze({
    libraryDir: 'numeric',
    libraryName: 'ofsl_numeric',
    buildModule: 'numeric',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: false,
  }),
  Object.freeze({
    libraryDir: 'collections',
    libraryName: 'ofsl_collections',
    buildModule: 'collections',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: false,
  }),
  Object.freeze({
    libraryDir: 'text_utils',
    libraryName: 'ofsl_text_utils',
    buildModule: 'text_utils',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: false,
  }),
  Object.freeze({
    libraryDir: 'text_codec',
    libraryName: 'ofsl_text_codec',
    buildModule: 'text_codec',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: false,
  }),
  Object.freeze({
    libraryDir: 'binary',
    libraryName: 'ofsl_binary',
    buildModule: 'binary',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: false,
  }),
  Object.freeze({
    libraryDir: 'time',
    libraryName: 'ofsl_time',
    buildModule: 'time',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: false,
  }),
  Object.freeze({
    libraryDir: 'crypto_otp',
    libraryName: 'ofsl_crypto_otp',
    buildModule: 'crypto_otp',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: false,
  }),
  Object.freeze({
    libraryDir: 'crypto_jose',
    libraryName: 'ofsl_crypto_jose',
    buildModule: 'crypto_jose',
    generatedCppHeader: null,
    generatedCapi: null,
    networkMigration: false,
  }),
]);

/** 解析当前宿主对应的标准 Native 输出目标。 */
export function resolveCurrentNativeTarget(platform = process.platform) {
  if (platform === 'win32') return 'windows-x64';
  if (platform === 'linux') return 'linux-x64';
  return null;
}

/** 计算单个 Native 预建条目在当前宿主平台下必须存在的纯 C ABI 库与 Header-Only 头文件列表。 */
export function requiredFilesForNativeBuild(spec, { layout, platform = process.platform }) {
  const sourceRoot = layout.paths.sourceRoot ?? repoRoot;
  const nativeDir = resolve(layout.paths.libraries, 'native', spec.libraryDir);
  const files = [];
  if (platform === 'win32') {
    files.push(
      resolve(nativeDir, `${spec.libraryName}.dll`),
      resolve(nativeDir, `${spec.libraryName}.lib`),
    );
    if (spec.generatedCapi) {
      files.push(resolve(layout.paths.generated, spec.generatedCapi));
    }
  } else if (platform === 'linux') {
    files.push(resolve(nativeDir, `lib${spec.libraryName}.so`));
  }
  if (platform === 'win32' || platform === 'linux') {
    for (const header of HEADER_ONLY_RUNTIME_HEADERS) {
      files.push(resolve(sourceRoot, header));
    }
    if (spec.generatedCppHeader) {
      files.push(resolve(layout.paths.generated, spec.generatedCppHeader));
    }
  }
  return files;
}

/** 扫描并返回当前缺失任意必需产物的 Native 预建条目。 */
export function findMissingNativeBuilds({
  sourceRoot = repoRoot,
  platform = process.platform,
  layout = null,
} = {}) {
  const target = resolveCurrentNativeTarget(platform);
  if (!target) return [];
  const resolvedLayout = layout ?? resolveOfslOutputLayout({ sourceRoot, outputTarget: target });
  const missing = [];
  for (const spec of REQUIRED_NATIVE_BUILDS) {
    const requiredFiles = requiredFilesForNativeBuild(spec, { layout: resolvedLayout, platform });
    const absentFiles = requiredFiles.filter((filePath) => !existsSync(filePath));
    if (absentFiles.length > 0) {
      missing.push({ spec, absentFiles });
    }
  }
  return missing;
}

function buildMissingNativeModules(missingEntries, { target, layout }) {
  if (missingEntries.length === 0) {
    console.log(`[OFSL ci] Native 预建产物已齐全（${REQUIRED_NATIVE_BUILDS.length} 项命中缓存，跳过构建）`);
    return;
  }
  const buildScript = resolve(repoRoot, 'scripts/native/build-module-native.mjs');
  const childEnv = createOfslOutputLayoutEnvironment(layout, process.env);
  console.log(
    `[OFSL ci] 按需增量补齐 ${missingEntries.length} 项缺失 Native 预建产物：${missingEntries.map((item) => item.spec.buildModule).join(', ')}`,
  );
  for (const { spec } of missingEntries) {
    const args = [
      buildScript,
      '--module', spec.buildModule,
      '--output-target', target,
      '--output-root', layout.paths.outputBaseRoot,
      '--mode', layout.paths.mode,
    ];
    if (spec.networkMigration) {
      args.push('--enable-network-native-provider-migration');
    }
    const result = runReleaseProcess(process.execPath, args, {
      cwd: repoRoot,
      env: childEnv,
      stdio: 'inherit',
      windowsHide: true,
    });
    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      process.exit(result.status ?? 1);
    }
  }
}

function main() {
  const target = resolveCurrentNativeTarget();
  if (target) {
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
    const missing = findMissingNativeBuilds({ sourceRoot: repoRoot, platform: process.platform, layout });
    buildMissingNativeModules(missing, { target, layout });
  }

  const testResult = runReleaseProcess(
    process.execPath,
    ['--test', '--test-concurrency=1', ...NATIVE_ACCEPTANCE_TESTS],
    {
      cwd: repoRoot,
      env: process.env,
      stdio: 'inherit',
      windowsHide: true,
    },
  );
  if (testResult.error) {
    throw testResult.error;
  }
  process.exit(testResult.status ?? 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
