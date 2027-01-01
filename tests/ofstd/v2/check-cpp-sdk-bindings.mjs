import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadOfslPackagePlan } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { buildNativeLibraryConsumerPlan } from '../../../scripts/native/native-library-consumer-plan.mjs';
import { resolveNativeTools } from '../../../scripts/native/resolve-native-tools.mjs';
import { listCppSdkOwnerHeaderClosure } from '../../../scripts/sdk/materialize-delivery-inventory.mjs';
import { resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

export function createCppSdkBindingLinkPlan({
  root = repoRoot,
  outputLayout = resolveRunnerLayout({ sourceRoot: root }),
  platform = process.platform,
  arch = process.arch,
  exists = existsSync,
  packagePlan = loadOfslPackagePlan({ rootDir: root }),
  staticLinkClosures = {},
} = {}) {
  const registry = JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json'), 'utf8'));
  const units = registry.sdkCompositions.ofstd.contractUnits;
  assert.equal(units.length, 14, 'C++ SDK binding必须覆盖OFSTD 14 units');
  const consumers = units.filter((unit) => unit !== 'foundation').map((unit) =>
    buildNativeLibraryConsumerPlan({ unit, rootDir: root, packagePlan, platform, arch,
      nativeRoot: resolve(outputLayout.paths.libraries, 'native'),
      staticLinkClosure: staticLinkClosures[unit] }));
  const artifactPaths = (artifacts) => [...new Set(artifacts.filter(Boolean)
    .map((artifact) => resolveOfslLayoutPath(outputLayout, artifact.path)))];
  // v3 Header-Only C++ SDK 不再产出包装库；直接按正式 owner 投影链接 C ABI / Core 及静态依赖并去重。
  const libraries = artifactPaths([
    ...consumers.map((consumer) => consumer.linkArtifact),
    ...consumers.flatMap((consumer) => consumer.dependencyArtifacts),
  ]);
  const runtimeLibraries = artifactPaths(consumers.map((consumer) => consumer.runtimeArtifact));
  const systemLibraries = [...new Set(consumers.flatMap((consumer) => consumer.systemLibraries))];
  for (const path of [...libraries, ...runtimeLibraries]) assert.ok(exists(path), `C++ SDK binding 官方产物缺失：${path}`);
  return {
    root,
    outputLayout,
    units,
    driver: resolve(root, 'tests/ofstd/v2/native/ofstd_cpp_sdk_binding_test.cpp'),
    libraries,
    runtimeLibraries,
    systemLibraries,
    includes: [
      root,
      resolve(root, 'cpp/c_api'),
      resolve(root, 'cpp/runtime'),
      resolve(root, 'cpp/core/ofstd'),
      ...units.map((unit) => resolve(outputLayout.paths.generated, 'cpp_sdk', unit)),
    ],
  };
}

export function cppSdkBindingCompileArguments(plan, { executable, platform = process.platform }) {
  if (platform === 'win32') {
    return [
      '/nologo', '/MP4', '/std:c++20', '/EHsc', '/utf-8', '/W4',
      '/MT', '/O2', '/Ob2', '/DNDEBUG', '/Brepro', '/experimental:deterministic',
      `/pathmap:${plan.root}=.`, plan.driver,
      ...plan.includes.map((path) => `/I${path}`), `/Fe:${executable}`,
      '/link', '/Brepro', '/INCREMENTAL:NO', ...plan.libraries,
      ...plan.systemLibraries.map((library) => library.endsWith('.lib') ? library : `${library}.lib`),
    ];
  }
  return [
    '-std=c++20', '-Wall', '-Wextra', '-pthread', plan.driver,
    ...plan.includes.flatMap((path) => ['-I', path]),
    ...(platform === 'linux' ? ['-Wl,--start-group'] : []),
    ...plan.libraries,
    ...plan.systemLibraries.map((library) => `-l${library}`),
    ...(platform === 'linux' ? ['-Wl,--end-group'] : []),
    ...(plan.runtimeLibraries.length ? [platform === 'darwin' ? '-Wl,-rpath,@loader_path' : '-Wl,-rpath,$ORIGIN'] : []),
    '-o', executable,
  ];
}

export function assertCppSdkBindingSourceClosure(plan) {
  const { root, outputLayout, units, driver } = plan;
  const registry = JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json'), 'utf8'));
  const cppSdkHeaders = units.flatMap((unit) => {
    const surface = registry.modules[unit].sdkSurface;
    const unitDir = resolve(outputLayout.paths.generated, 'cpp_sdk', unit);
    const ownerHeaders = listCppSdkOwnerHeaderClosure(unit, surface, outputLayout.paths.generated, root);
    return [resolve(unitDir, `${surface}.hpp`), ...ownerHeaders.map((header) => resolve(unitDir, header))];
  });
  const sources = [
    resolve(root, 'cpp/runtime/ofsn_runtime.cpp'),
    resolve(root, 'cpp/runtime/ofsn_cpp_sdk_base.hpp'),
    resolve(root, 'cpp/runtime/ofsn_cpp_json.hpp'),
    ...units.filter((unit) => unit !== 'foundation').flatMap((unit) => [
      resolve(root, `cpp/core/${unit}/${unit}_core.cpp`),
      ...(unit === 'collections' ? [resolve(root, 'cpp/core/collections/collections_value_access.cpp')] : []),
      resolve(root, `cpp/core/${unit}/${unit}_generated_core_anchor.cpp`),
      resolveOfslLayoutPath(outputLayout, `dist/cpp/${unit}/${unit}_c_api.cpp`),
    ]),
    ...cppSdkHeaders,
  ];
  for (const path of [driver, ...sources]) {
    assert.equal(existsSync(path), true, `C++ SDK binding production source缺失：${path}`);
  }
}

function main() {
  const plan = createCppSdkBindingLinkPlan();
  assertCppSdkBindingSourceClosure(plan);
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'v2-bindings'], 'cpp-sdk-');
  try {
    console.log(runCppSdkBinding(plan, { tempDir }).stdout.trim());
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
}

export function runCppSdkBinding(plan, { tempDir }) {
  const executable = resolve(tempDir, process.platform === 'win32' ? 'ofstd_cpp_sdk_binding.exe' : 'ofstd_cpp_sdk_binding');
  const compilation = compile(plan, { tempDir, executable });
  assert.equal(compilation.status, 0, failure('OFSTD C++ SDK→C ABI编译/链接失败', compilation));
  for (const library of plan.runtimeLibraries) copyFileSync(library, resolve(tempDir, basename(library)));
  const run = spawnSync(executable, [], {
    cwd: tempDir, encoding: 'utf8', shell: false, timeout: 60_000, windowsHide: true,
  });
  assert.equal(run.status, 0, failure('OFSTD C++ SDK→C ABI→Core真实调用失败', run));
  const outputLines = run.stdout.trim().split(/\r?\n/u);
  assert.equal(outputLines.length, 2, 'C++ SDK binding应输出summary和Debug Console计时结果');
  assert.match(outputLines[0], /^OFSTD_CPP_SDK_BINDING units=14 typedCollections=3 checks=15 failures=0$/u);
  assert.match(outputLines[1], /^ofstd-sdk-debug: [1-9]\d*ns$/u);
  return run;
}

function compile(plan, { tempDir, executable }) {
  const args = cppSdkBindingCompileArguments(plan, { executable });
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `MSVC vcvars64.bat不可用：${tools.failures.join('; ')}`);
    const runner = resolve(tempDir, 'compile-ofstd-cpp-sdk-binding.cmd');
    writeFileSync(runner, [
      '@echo off',
      `call "${tools.vcvars}" >nul`,
      'if errorlevel 1 exit /b 91',
      `cl.exe ${args.map((argument) => `"${argument}"`).join(' ')}`,
      'exit /b %errorlevel%',
    ].join('\r\n'), 'utf8');
    return spawnSync('cmd.exe', ['/d', '/s', '/c', runner], {
      cwd: tempDir,
      encoding: 'utf8',
      shell: false,
      timeout: 240_000,
      windowsHide: true,
    });
  }
  for (const command of ['clang++', 'g++', 'c++']) {
    if (spawnSync(command, ['--version'], { encoding: 'utf8', shell: false }).status !== 0) continue;
    return spawnSync(command, args, { cwd: tempDir, encoding: 'utf8', shell: false, timeout: 240_000 });
  }
  assert.fail('未找到可用C++20编译器');
}

function failure(label, result) {
  return `${label}\nstatus=${result.status}\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`;
}
