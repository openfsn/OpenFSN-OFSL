// 统一单树构建与多 profile 打包去重单元测试：校验调用次数、隔离 OPFS 变体与 --modules 批量接口。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { listUnitsByBinaryUnit, loadModulesRegistry, resolveModuleBinaryUnit } from '../../scripts/generator/load-sdk-targets.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { resolveNativeArtifactTarget } from '../../scripts/native/native-artifact-specs.mjs';
import {
  compileTypeScriptSdkPackage,
  createPreferredTypeScriptEnvironment,
  createTypeScriptCompilationBatch,
  loadManagedTypeScript,
  resolveSdkBuildModuleNames,
} from '../../scripts/sdk/build-sdk.mjs';
import { buildUnifiedTrackForSelections, packComponentDelivery } from '../../scripts/sdk/component-delivery.mjs';
import { buildComponentPackages, resolveTrackGenerationUnits } from '../../scripts/sdk/component-package-build.mjs';
import { packOne as realPackOne } from '../../scripts/sdk/pack.mjs';
import { permissionCatalogEntries } from '../../scripts/sdk/permission-catalog-delivery.mjs';
import { tsPackage } from '../../scripts/sdk/sdk-packages.mjs';
import { writeWasmArtifactReceipt } from '../../scripts/wasm/wasm-artifact-freshness.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const registry = loadModulesRegistry({ rootDir: repoRoot });
const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot, modulesRegistry: registry });

test('build-sdk 支持 --modules 批量选择与组合展开，并拒绝互斥参数', () => {
  assert.deepEqual(resolveSdkBuildModuleNames(['--modules', 'config,uri']), ['config', 'uri']);
  assert.deepEqual(resolveSdkBuildModuleNames(['--modules=uri,network,uri']), [
    'uri', 'network_capability', 'network_dns', 'network_tcp', 'network_udp', 'network_cidr',
  ]);
  for (const conflict of [
    ['--module', 'config', '--modules', 'uri'],
    ['--all-modules', '--modules', 'uri'],
    ['--modules', 'config', '--modules=uri'],
  ]) {
    assert.throws(() => resolveSdkBuildModuleNames(conflict), /不能同时使用|只能指定一次/u);
  }
  assert.throws(() => resolveSdkBuildModuleNames(['--modules', 'missing_unit']), /unknown module/u);
});

test('Native 多 profile 统一单树预构建仅调用一次生成器，按 shared 主树与延迟静态库隔离', async (t) => {
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'unified-native-plan-'));
  writeFileSync(resolve(sandbox, 'README.md'), '统一单树 Native 预构建计数夹具，测试结束自动删除。\n');
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const nativeTarget = resolveNativeArtifactTarget().outputTarget;
  const layout = resolveOfslOutputLayout({
    sourceRoot: repoRoot, outputBaseRoot: sandbox, mode: 'development', outputTarget: nativeTarget,
  });
  const calls = [];
  const selections = [
    { moduleNames: ['config'], compositionName: null },
    { moduleNames: ['regexp'], compositionName: null },
    { moduleNames: ['uri'], compositionName: null },
    { moduleNames: ['network_dns'], compositionName: null },
    { moduleNames: ['network_capability'], compositionName: null },
  ];
  const result = await buildUnifiedTrackForSelections({
    layout,
    selections,
    registry,
    packagePlan,
    nativeLibraryPlanFactory: ({ moduleNames }) => ({
      libraries: moduleNames.map((unit) => ({
        id: unit,
        linkage: unit === 'uri' || unit === 'regexp' ? 'both' : 'shared',
        units: [unit],
        sourceOwners: [],
        sharedCore: [],
      })),
    }),
    runCommand: (script, args) => calls.push({ script, args }),
  });

  assert.equal(calls.length, 2, '多 profile Native 预构建只能调用 1 次 IDL 生成 + 1 次 shared 单树 Native 构建');
  assert.equal(calls[0].script, 'scripts/generator/generate-from-idl.mjs');
  const genModules = calls[0].args[calls[0].args.indexOf('--modules') + 1].split(',');
  for (const unit of ['config', 'regexp', 'uri', 'network_dns', 'network_capability']) {
    assert.ok(genModules.includes(unit), `生成器必须覆盖 ${unit}`);
  }
  assert.equal(calls[1].script, 'scripts/native/build-module-native.mjs');
  assert.ok(calls[1].args.includes('--delivery-only'));
  assert.ok(calls[1].args.includes('--skip-generate'));
  assert.ok(calls[1].args.includes('--enable-network-native-provider-migration'));
  const nativeModules = calls[1].args[calls[1].args.indexOf('--modules') + 1].split(',');
  assert.deepEqual([...new Set(nativeModules)].sort(), ['config', 'network_capability', 'network_dns']);
  assert.deepEqual([...result.staticPhysicalUnits].sort(), ['regexp', 'uri']);
});

test('Web 多 profile 统一单树预构建隔离默认主树与 OPFS 变体，且仅跑一次 build-sdk', async (t) => {
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'unified-web-plan-'));
  writeFileSync(resolve(sandbox, 'README.md'), '统一单树 Web 预构建计数夹具，测试结束自动删除。\n');
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const layout = resolveOfslOutputLayout({
    sourceRoot: repoRoot, outputBaseRoot: sandbox, mode: 'development', outputTarget: 'web',
  });

  const withoutFsCalls = [];
  await buildUnifiedTrackForSelections({
    layout,
    selections: [
      { moduleNames: ['config'], compositionName: null },
      { moduleNames: ['uri'], compositionName: null },
    ],
    registry,
    packagePlan,
    runCommand: (script, args) => withoutFsCalls.push({ script, args }),
  });
  assert.equal(withoutFsCalls.length, 3);
  assert.deepEqual(withoutFsCalls.map((item) => item.script), [
    'scripts/generator/generate-from-idl.mjs',
    'scripts/wasm/build-module-wasm.mjs',
    'scripts/sdk/build-sdk.mjs',
  ]);
  assert.ok(withoutFsCalls[1].args.includes('--skip-generate'));
  assert.equal(withoutFsCalls[1].args.includes('--filesystem-opfs'), false);
  assert.equal(withoutFsCalls[2].args[withoutFsCalls[2].args.indexOf('--modules') + 1], 'config,uri');

  const withFsCalls = [];
  const filesystemUnits = registry.sdkCompositions.filesystem.contractUnits;
  await buildUnifiedTrackForSelections({
    layout,
    selections: [
      { moduleNames: ['config'], compositionName: null },
      { moduleNames: ['uri'], compositionName: null },
      { moduleNames: filesystemUnits, compositionName: 'filesystem' },
    ],
    registry,
    packagePlan,
    runCommand: (script, args) => withFsCalls.push({ script, args }),
  });
  assert.equal(withFsCalls.length, 4, '含 filesystem 时应单独执行 1 次 --filesystem-opfs 隔离构建');
  assert.deepEqual(withFsCalls.map((item) => item.script), [
    'scripts/generator/generate-from-idl.mjs',
    'scripts/wasm/build-module-wasm.mjs',
    'scripts/wasm/build-module-wasm.mjs',
    'scripts/sdk/build-sdk.mjs',
  ]);
  assert.equal(withFsCalls[1].args.includes('--filesystem-opfs'), false);
  assert.ok(withFsCalls[1].args.includes('--skip-generate'));
  assert.ok(withFsCalls[2].args.includes('--filesystem-opfs'));
  assert.ok(withFsCalls[2].args.includes('--skip-generate'));
  assert.equal(withFsCalls[2].args[withFsCalls[2].args.indexOf('--module') + 1], 'filesystem_io');
  assert.ok(withFsCalls[3].args[withFsCalls[3].args.indexOf('--modules') + 1].split(',').includes('filesystem_io'));
});

test('packComponentDelivery 多 profile 仅触发一次统一预构建且不重复打包支持包', async (t) => {
  const tempRoot = resolve(repoRoot, 'temp');
  const existingSd = new Set(readdirSync(tempRoot).filter((name) => name.startsWith('sd-')));
  const sandbox = mkdtempSync(resolve(tempRoot, 'unified-delivery-e2e-'));
  writeFileSync(resolve(sandbox, 'README.md'), 'packComponentDelivery 统一单树端到端计数夹具，测试结束自动删除。\n');
  t.after(() => {
    rmSync(sandbox, { recursive: true, force: true });
    for (const entry of readdirSync(tempRoot)) {
      if (entry.startsWith('sd-') && !existingSd.has(entry)) {
        rmSync(resolve(tempRoot, entry), { recursive: true, force: true });
      }
    }
  });
  const layout = resolveOfslOutputLayout({
    sourceRoot: repoRoot, outputBaseRoot: sandbox, mode: 'development', outputTarget: 'web',
  });
  const commandCalls = [];
  const packedNames = [];
  const delivery = await packComponentDelivery({
    layout,
    selections: [
      { moduleNames: ['config'], compositionName: null },
      { moduleNames: ['uri'], compositionName: null },
    ],
    runCommand: (script, args) => {
      commandCalls.push({ script, args });
      if (script === 'scripts/generator/generate-from-idl.mjs') {
        const modules = args[args.indexOf('--modules') + 1].split(',');
        const gen = runGenerator({
          moduleNames: modules,
          outputRoot: layout.paths.outputBaseRoot,
          generatedRoot: layout.paths.generated,
          mode: layout.paths.mode,
          outputTarget: layout.paths.outputTarget,
          packageLicense: layout.config.license,
          apiPath: layout.config.api,
        });
        assert.deepEqual(gen.failures, []);
        return;
      }
      if (script === 'scripts/wasm/build-module-wasm.mjs') {
        const units = args[args.indexOf('--modules') + 1].split(',');
        const seen = new Set();
        for (const unit of units) {
          const binaryUnit = resolveModuleBinaryUnit(unit, { registry });
          if (seen.has(binaryUnit)) continue;
          seen.add(binaryUnit);
          const dir = resolve(layout.paths.generated, 'wasm', binaryUnit);
          mkdirSync(dir, { recursive: true });
          writeFileSync(resolve(dir, `${binaryUnit}.wasm`), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
          writeFileSync(resolve(dir, `${binaryUnit}.js`), 'export default function createWasm() {}\n', 'utf8');
          for (const member of listUnitsByBinaryUnit(binaryUnit, { rootDir: repoRoot })) {
            writeWasmArtifactReceipt(member, repoRoot, { generatedRoot: layout.paths.generated });
          }
        }
        return;
      }
      if (script === 'scripts/sdk/build-sdk.mjs') {
        const { toolchain } = createPreferredTypeScriptEnvironment({ root: repoRoot, environment: process.env });
        const typescriptApi = loadManagedTypeScript(toolchain.typescriptRoot);
        const compilationBatch = createTypeScriptCompilationBatch({ typescriptApi });
        for (const unit of args[args.indexOf('--modules') + 1].split(',')) {
          const pkg = tsPackage(unit, { rootDir: repoRoot, registryRoot: repoRoot, generatedRoot: layout.paths.generated });
          compileTypeScriptSdkPackage({
            sourceRoot: pkg.dir, outputRoot: pkg.dir, entryTsFile: pkg.tsEntry,
            root: repoRoot, generatedRoot: layout.paths.generated,
            toolchain, typescriptApi, compilationBatch, packagePlan, packageId: `unit:${unit}`,
          });
        }
      }
    },
    packOne: (pkg, kind, outputDir, options) => {
      packedNames.push(pkg.name);
      return realPackOne(pkg, kind, outputDir, options);
    },
  });

  assert.equal(commandCalls.length, 3, '2 个 profile 应仅调用 1 次生成器、1 次 WASM、1 次 SDK 编译');
  assert.deepEqual(packedNames.sort(), [
    '@openfsn/ofsl-config',
    '@openfsn/ofsl-consumer-kit',
    '@openfsn/ofsl-runtime',
    '@openfsn/ofsl-uri',
  ], 'Web 支持包在多 profile 下必须仅打包 1 次');
  assert.equal(delivery.receipt.packages.length, 4);
  assert.ok(readFileSync(resolve(delivery.destination, 'delivery-receipt.json'), 'utf8').includes('@openfsn/ofsl-uri'));
});

test('单树共享 ofsl_network_native_runtime 时 network_capability 仍保持自包含且零运行时链接', (t) => {
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'unified-cap-isolation-'));
  writeFileSync(resolve(sandbox, 'README.md'), 'network_capability 单树零运行时链接 CMake 回归夹具，结束自动清理。\n');
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const script = resolve(sandbox, 'probe.cmake');
  writeFileSync(script, [
    `set(OFSL_ROOT "${repoRoot.replaceAll('\\', '/')}")`,
    'set(OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION ON)',
    `include("${repoRoot.replaceAll('\\', '/')}/cmake/ofsl-module.cmake")`,
    'add_library(ofsl_network_native_runtime INTERFACE)',
    'ofsl_collect_module_family_sources(network_capability cap_sources)',
    'ofsl_collect_module_platform_libraries(network_capability cap_libs)',
    'ofsl_collect_module_family_sources(network_dns dns_sources)',
    'ofsl_collect_module_platform_libraries(network_dns dns_libs)',
    'message(STATUS "CAP_SOURCES=${cap_sources}")',
    'message(STATUS "CAP_LIBS=${cap_libs}")',
    'message(STATUS "DNS_SOURCES=${dns_sources}")',
    'message(STATUS "DNS_LIBS=${dns_libs}")',
  ].join('\n'), 'utf8');
  const cmakeDir = resolve(sandbox, 'src');
  mkdirSync(cmakeDir, { recursive: true });
  writeFileSync(resolve(cmakeDir, 'CMakeLists.txt'), `cmake_minimum_required(VERSION 3.24)\nproject(CapProbe LANGUAGES NONE)\ninclude("${script.replaceAll('\\', '/')}")\n`);
  const run = runReleaseProcess(resolveCmakeTools().cmake, ['-S', cmakeDir, '-B', resolve(sandbox, 'out')], {
    cwd: repoRoot,
  });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const out = `${run.stdout}\n${run.stderr}`;
  assert.match(out, /CAP_SOURCES=.*network_provider\.cpp/u);
  assert.match(out, /CAP_LIBS=\r?\n/u);
  assert.match(out, /DNS_SOURCES=\r?\n/u);
  assert.match(out, /DNS_LIBS=ofsl_network_native_runtime\r?\n/u);
});

test('resolveTrackGenerationUnits 与单/多 profile 为 collections 补齐 memory_buffer 且展开 Web 共享 binaryUnit', async (t) => {
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'unified-gen-closure-'));
  writeFileSync(resolve(sandbox, 'README.md'), '生成输入闭包（collections/memory_buffer 与 binaryUnit 展开）回归夹具，结束自动清理。\n');
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  const nativeTarget = resolveNativeArtifactTarget().outputTarget;
  const nativeLayout = resolveOfslOutputLayout({
    sourceRoot: repoRoot, outputBaseRoot: sandbox, mode: 'development', outputTarget: nativeTarget,
  });
  const webLayout = resolveOfslOutputLayout({
    sourceRoot: repoRoot, outputBaseRoot: sandbox, mode: 'development', outputTarget: 'web',
  });

  // 真实 Native libraryPlan 事实与 Web 展开都必须在仅选 collections 时纳入 memory_buffer。
  const nativeCollections = resolveTrackGenerationUnits({
    sourceRoot: repoRoot, config: nativeLayout.config, registry, packagePlan, moduleNames: ['collections'], isWeb: false,
  });
  assert.ok(nativeCollections.generationUnits.includes('memory_buffer'), 'Native collections 必须包含 memory_buffer');
  const webCollections = resolveTrackGenerationUnits({
    sourceRoot: repoRoot, config: webLayout.config, registry, packagePlan, moduleNames: ['collections'], isWeb: true,
  });
  assert.ok(webCollections.generationUnits.includes('memory_buffer'), 'Web collections 必须包含 memory_buffer');

  // Web 共享 binaryUnit 展开：仅传 filesystem_io 必须把同 ofsl_filesystem 全部成员纳入生成清单。
  const webFilesystem = resolveTrackGenerationUnits({
    sourceRoot: repoRoot, config: webLayout.config, registry, packagePlan, moduleNames: ['filesystem_io'], isWeb: true,
  });
  for (const member of listUnitsByBinaryUnit('ofsl_filesystem', { rootDir: repoRoot })) {
    assert.ok(webFilesystem.generationUnits.includes(member), `Web binaryUnit 展开缺少成员 ${member}`);
  }

  // 多 profile 与单 profile 调用 buildUnifiedTrackForSelections / buildComponentPackages 时生成器必含 memory_buffer。
  const nativeMultiCalls = [];
  await buildUnifiedTrackForSelections({
    layout: nativeLayout,
    selections: [{ moduleNames: ['collections'], compositionName: null }, { moduleNames: ['config'], compositionName: null }],
    registry,
    packagePlan,
    runCommand: (script, args) => nativeMultiCalls.push({ script, args }),
  });
  assert.ok(nativeMultiCalls[0].args[nativeMultiCalls[0].args.indexOf('--modules') + 1].split(',').includes('memory_buffer'));

  const staging = resolve(sandbox, 'single-collections-stage');
  mkdirSync(staging, { recursive: true });
  const singleCalls = [];
  await assert.rejects(() => buildComponentPackages({
    layout: webLayout,
    moduleNames: ['collections'],
    stagingRoot: staging,
    packOne: realPackOne,
    registry,
    packagePlan,
    runCommand: (script, args) => {
      singleCalls.push({ script, args });
      if (singleCalls.length >= 2) throw new Error('stop-after-wasm-check');
    },
  }), /stop-after-wasm-check/u);
  assert.equal(singleCalls[0].script, 'scripts/generator/generate-from-idl.mjs');
  assert.ok(singleCalls[0].args[singleCalls[0].args.indexOf('--modules') + 1].split(',').includes('memory_buffer'));
});

test('uri/regexp/process 静态库拥有精确单单元权限目录，且纯 shared 单树不生成 native-runtime.json', (t) => {
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'unified-static-catalog-'));
  writeFileSync(resolve(sandbox, 'README.md'), '静态库精确权限目录与零膨胀回归夹具，结束自动清理。\n');
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  for (const unit of ['uri', 'regexp', 'process']) {
    const nativeRoot = resolve(sandbox, 'lib', 'native');
    const unitDir = resolve(nativeRoot, unit);
    mkdirSync(unitDir, { recursive: true });
    writeFileSync(resolve(unitDir, `ofsl_${unit}_static.link.json`), JSON.stringify({
      format: 'ofsl.native-static-link.v1',
      library: unit,
      units: [unit],
      archives: [{ target: 'ofsl_runtime', path: 'dependencies/ofsl_runtime/ofsl_runtime.lib' }],
      systemLibraries: [],
      physicalRuntime: {
        target: 'ofsl_runtime',
        units: [unit],
        policyCatalog: `metadata/permission-catalog/${unit}.json`,
      },
    }), 'utf8');
    const entries = permissionCatalogEntries({
      rootDir: repoRoot, moduleNames: [unit], nativeRoot, packagePlan,
    });
    assert.deepEqual(entries, [
      { name: unit, units: [unit], path: `metadata/permission-catalog/${unit}.json` },
    ], `${unit} 静态权限目录不得膨胀或夹带 native-runtime`);
  }

  // 验证 CMakeLists.txt 的 OFSL_NATIVE_DELIVERY_SHARED_ONLY 护栏逻辑：纯 shared 允许且不挂载 runtime catalog，混入 static fail-closed。
  const probeRoot = resolve(sandbox, 'shared-only-guard');
  mkdirSync(resolve(probeRoot, 'src'), { recursive: true });
  writeFileSync(resolve(probeRoot, 'src', 'CMakeLists.txt'), [
    'cmake_minimum_required(VERSION 3.24)',
    'project(SharedOnlyGuard LANGUAGES NONE)',
    'option(OFSL_NATIVE_DELIVERY_SHARED_ONLY "" OFF)',
    'set(_attach TRUE)',
    'if(OFSL_NATIVE_DELIVERY_SHARED_ONLY AND OFSL_NATIVE_LIBRARY_IDS)',
    '  set(_attach FALSE)',
    '  foreach(_lib IN LISTS OFSL_NATIVE_LIBRARY_IDS)',
    '    if(NOT "${OFSL_NATIVE_${_lib}_LINKAGE}" STREQUAL "shared")',
    '      message(FATAL_ERROR "OFSL_NATIVE_DELIVERY_SHARED_ONLY 仅允许全部库为 shared：${_lib}")',
    '    endif()',
    '  endforeach()',
    'endif()',
    'message(STATUS "ATTACH_CATALOG=${_attach}")',
  ].join('\n'), 'utf8');
  const cmakeExe = resolveCmakeTools().cmake;
  const okRun = runReleaseProcess(cmakeExe, [
    '-S', resolve(probeRoot, 'src'), '-B', resolve(probeRoot, 'out-ok'),
    '-DOFSL_NATIVE_DELIVERY_SHARED_ONLY=ON', '-DOFSL_NATIVE_LIBRARY_IDS=config;network_dns',
    '-DOFSL_NATIVE_config_LINKAGE=shared', '-DOFSL_NATIVE_network_dns_LINKAGE=shared',
  ], { cwd: repoRoot });
  assert.equal(okRun.status, 0, `${okRun.stdout}\n${okRun.stderr}`);
  assert.match(`${okRun.stdout}\n${okRun.stderr}`, /ATTACH_CATALOG=FALSE/u);

  const failRun = runReleaseProcess(cmakeExe, [
    '-S', resolve(probeRoot, 'src'), '-B', resolve(probeRoot, 'out-fail'),
    '-DOFSL_NATIVE_DELIVERY_SHARED_ONLY=ON', '-DOFSL_NATIVE_LIBRARY_IDS=config;uri',
    '-DOFSL_NATIVE_config_LINKAGE=shared', '-DOFSL_NATIVE_uri_LINKAGE=both',
  ], { cwd: repoRoot });
  assert.notEqual(failRun.status, 0);
  assert.match(`${failRun.stdout}\n${failRun.stderr}`, /OFSL_NATIVE_DELIVERY_SHARED_ONLY 仅允许全部库为 shared：uri/u);
});

test('packComponentDelivery 对同名异形组件槽抛出冲突错误而非静默跳过', async (t) => {
  const tempRoot = resolve(repoRoot, 'temp');
  const existingSd = new Set(readdirSync(tempRoot).filter((name) => name.startsWith('sd-')));
  const sandbox = mkdtempSync(resolve(tempRoot, 'unified-slot-conflict-'));
  writeFileSync(resolve(sandbox, 'README.md'), '同槽组件签名冲突回归夹具，结束自动清理。\n');
  t.after(() => {
    rmSync(sandbox, { recursive: true, force: true });
    for (const entry of readdirSync(tempRoot)) {
      if (entry.startsWith('sd-') && !existingSd.has(entry)) {
        rmSync(resolve(tempRoot, entry), { recursive: true, force: true });
      }
    }
  });
  const layout = resolveOfslOutputLayout({
    sourceRoot: repoRoot, outputBaseRoot: sandbox, mode: 'development', outputTarget: 'web',
  });
  const stubRunCommand = (script, args) => {
    if (script === 'scripts/generator/generate-from-idl.mjs') {
      const modules = args[args.indexOf('--modules') + 1].split(',');
      const gen = runGenerator({
        moduleNames: modules, outputRoot: layout.paths.outputBaseRoot, generatedRoot: layout.paths.generated,
        mode: layout.paths.mode, outputTarget: layout.paths.outputTarget,
        packageLicense: layout.config.license, apiPath: layout.config.api,
      });
      assert.deepEqual(gen.failures, []);
      return;
    }
    if (script === 'scripts/wasm/build-module-wasm.mjs') {
      const units = args[args.indexOf('--modules') + 1].split(',');
      const seen = new Set();
      for (const unit of units) {
        const binaryUnit = resolveModuleBinaryUnit(unit, { registry });
        if (seen.has(binaryUnit)) continue;
        seen.add(binaryUnit);
        const dir = resolve(layout.paths.generated, 'wasm', binaryUnit);
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, `${binaryUnit}.wasm`), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
        writeFileSync(resolve(dir, `${binaryUnit}.js`), 'export default function createWasm() {}\n', 'utf8');
        for (const member of listUnitsByBinaryUnit(binaryUnit, { rootDir: repoRoot })) {
          writeWasmArtifactReceipt(member, repoRoot, { generatedRoot: layout.paths.generated });
        }
      }
      return;
    }
    if (script === 'scripts/sdk/build-sdk.mjs') {
      const { toolchain } = createPreferredTypeScriptEnvironment({ root: repoRoot, environment: process.env });
      const typescriptApi = loadManagedTypeScript(toolchain.typescriptRoot);
      const compilationBatch = createTypeScriptCompilationBatch({ typescriptApi });
      for (const unit of args[args.indexOf('--modules') + 1].split(',')) {
        const pkg = tsPackage(unit, { rootDir: repoRoot, registryRoot: repoRoot, generatedRoot: layout.paths.generated });
        compileTypeScriptSdkPackage({
          sourceRoot: pkg.dir, outputRoot: pkg.dir, entryTsFile: pkg.tsEntry,
          root: repoRoot, generatedRoot: layout.paths.generated,
          toolchain, typescriptApi, compilationBatch, packagePlan, packageId: `unit:${unit}`,
        });
      }
    }
  };
  await assert.rejects(() => packComponentDelivery({
    layout,
    selections: [
      { moduleNames: ['foundation'], compositionName: null },
      { moduleNames: registry.sdkCompositions.ofstd.contractUnits, compositionName: 'ofstd' },
    ],
    runCommand: stubRunCommand,
    packOne: realPackOne,
  }), /同槽组件身份冲突：@openfsn\/ofstd/u);
});

test('resolveWasmBuildCommandTimeout 保持单目标 400s 默认预算并按多目标单树弹性放大', async () => {
  const {
    WASM_BUILD_COMMAND_TIMEOUT_MS,
    UNIFIED_WASM_BUILD_MAX_TIMEOUT_MS,
    resolveWasmBuildCommandTimeout,
  } = await import('../../scripts/wasm/wasm-build-timeout.mjs');
  assert.equal(WASM_BUILD_COMMAND_TIMEOUT_MS, 400_000);
  assert.equal(resolveWasmBuildCommandTimeout({ targetCount: 1, environment: {} }), 400_000);
  assert.equal(resolveWasmBuildCommandTimeout({ targetCount: 20, environment: {} }), 600_000);
  assert.equal(resolveWasmBuildCommandTimeout({ targetCount: 80, environment: {} }), UNIFIED_WASM_BUILD_MAX_TIMEOUT_MS);
  assert.equal(resolveWasmBuildCommandTimeout({ targetCount: 1, environment: { OPENFSN_WASM_BUILD_TIMEOUT_MS: '900000' } }), 900_000);
  assert.throws(() => resolveWasmBuildCommandTimeout({ targetCount: 1, environment: { OPENFSN_WASM_BUILD_TIMEOUT_MS: '0' } }), /正整数毫秒值/u);
});
