#!/usr/bin/env node
// 模块 Native 主构建包装器（参数化）：`--module <m>` 驱动 CMake-first generate + configure/build。
// 单一职责：读 modules.json 校验模块、展开 target 名、调用根级 CMake；crypto 薄包装见 build-crypto-native.mjs。
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createBuildPhaseTiming } from '../build/build-phase-timing.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveCmakeTools } from '../cmake/resolve-cmake-tools.mjs';
import { createModuleSetBuildPlan } from '../cmake/module-set-build-plan.mjs';
import { createModuleThirdPartyBuildPlan, isNetworkNativeProviderUnit } from '../cmake/module-third-party-build-plan.mjs';
import { loadModulesRegistry, resolveModuleProfile, resolveModuleSdkDependencyUnits } from '../generator/load-sdk-targets.mjs';
import { resolveOfslNativeOutputRoots, resolveOfslOutputLayoutBinding } from '../lib/ofsl-output-layout.mjs';
import { assertOfslBuildPlatformSelection, currentOfslNativePlatform } from '../lib/ofslBuildPlatforms.mjs';
import { resolveNativeCmakeBuildTimeout } from './native-build-timeout.mjs';
import { validateMaterializationRoots } from '../fs/materialization-roots.mjs';
import { assertOwnedDirectoryTree } from '../fs/assert-owned-path.mjs';
import { assertCandidateWritable, ensureOrdinaryCandidateOwner } from '../build/candidate-dirty-state.mjs';
import {
  assertNativeCmakeConfigurationBinding,
  createNativeCmakeConfiguration,
  nativeBuildRequiresCleanFirst,
  resolveNativeCmakeToolchain,
  resolvePosixCmakeBuildIdentity,
} from './native-cmake-toolchain.mjs';
import { requiresSharedNetworkRuntime, resolveNativeArtifactTarget } from './native-artifact-specs.mjs';
import { resolveNativeTools } from './resolve-native-tools.mjs';
import { loadNativeLibraryPlan } from './native-library-plan.mjs';
import { nativeStaticLinkMetadataName, readNativeStaticLinkClosure } from './native-static-link-closure.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const NATIVE_CMAKE_BUILD_TIMEOUT_MS = resolveNativeCmakeBuildTimeout();
const runtimeDriverRequiredModules = new Set([
  'numeric', 'math', 'binary', 'memory_buffer', 'time', 'deterministic_random',
]);

if (isCliEntry()) {
  main();
}

export function main({
  args = process.argv.slice(2),
  timing = createBuildPhaseTiming({ lane: 'native' }),
  runNodeStep = runNode,
  runStep = runBuildStep,
} = {}) {
  let { moduleNames, deliveryOnly, skipGenerate } = parseBuildOptions(args);
  const layout = resolveOfslOutputLayoutBinding({
    sourceRoot: root,
    args,
    environment: process.env,
  });
  assertOfslBuildPlatformSelection(layout, { requiredTargets: [currentOfslNativePlatform()] });
  assertCandidateWritable(layout);
  const { outputBaseRoot, mode, candidateId } = layout.paths;
  const { cmakeTools, nativeTools, nativeCmakeToolchain, nativeEnvironment, nativeConfiguration } = timing.run('tools', () => {
    const cmakeTools = resolveCmakeTools({ absolutePaths: true, allowRelativeOverrides: true });
    const nativeTools = resolveNativeTools({ allowMissing: true });
    const nativeCmakeToolchain = process.platform === 'win32'
      ? resolveNativeCmakeToolchain({ vcvars: nativeTools.vcvars, cwd: root }) : null;
    const nativeEnvironment = nativeCmakeToolchain?.executionEnvironment ?? process.env;
    const nativeConfiguration = nativeCmakeToolchain
      ? createNativeCmakeConfiguration({ toolchain: nativeCmakeToolchain, cmakeTools, nativeTools }) : null;
    return { cmakeTools, nativeTools, nativeCmakeToolchain, nativeEnvironment, nativeConfiguration };
  });
  const { libraryPlan, profiles, force, enableNetworkNativeProviderMigration, sdkDependencyModules, nativeOutputRoots, buildPlan, nativeBuildDir, nativeCmakeCachePath } = timing.run('binding', () => {
    // 全部声明先预检；请求任一成员必须展开到完整物理库，之后才允许生成和配置。
    const libraryPlan = loadNativeLibraryPlan({ rootDir: root, moduleNames, cmakeTools,
      toolchain: nativeCmakeToolchain, configuration: nativeConfiguration });
    moduleNames = libraryPlan.moduleNames;
    const failures = [];
    const profiles = moduleNames.map((moduleName) => resolveModuleProfile(moduleName, failures));
    if (failures.length > 0) {
      throw new Error(failures.join('\n'));
    }
    for (const [index, profile] of profiles.entries()) {
      if (!profile?.build?.native) {
        throw new Error(`modules.${moduleNames[index]}.build.native is not configured`);
      }
    }

    const force = args.includes('--force');
    const enableNetworkNativeProviderMigration = args.includes('--enable-network-native-provider-migration');
    const networkModuleNames = moduleNames.filter((moduleName) => moduleName.startsWith('network_'));
    const includesNetworkModule = networkModuleNames.length > 0;
    for (const moduleName of networkModuleNames) {
      if (!isNetworkNativeProviderUnit(moduleName)) {
        throw new Error(`不支持的 Native Network Provider unit：${moduleName}`);
      }
    }
    if (includesNetworkModule && !enableNetworkNativeProviderMigration) {
      throw new Error('Native Network 构建必须显式传入 --enable-network-native-provider-migration');
    }
    if (!includesNetworkModule && enableNetworkNativeProviderMigration) {
      throw new Error('--enable-network-native-provider-migration 仅适用于 Network 模块');
    }
    const sdkDependencyModules = resolveModuleSdkDependencyUnits(moduleNames);
    const nativeOutputRoots = resolveOfslNativeOutputRoots(layout, { configurationKey: nativeConfiguration?.key ?? null });
    const generator = generatorCandidate(process.platform, cmakeTools.ninja, nativeTools);
    const buildPlan = createModuleSetBuildPlan({
      root,
      buildRoot: layout.paths.build,
      lane: 'native',
      modules: moduleNames,
      sdkSurfaces: profiles.map((profile) => profile.sdkSurface),
      sdkDependencyModules,
      toolchainKey: nativeCmakeToolchain?.key ?? null,
      configurationKey: nativeConfiguration?.key ?? null,
      generator,
      outputLayout: layout,
      actualTarget: resolveNativeArtifactTarget().outputTarget,
      toolchainIdentity: nativeConfiguration ?? resolvePosixCmakeBuildIdentity({ cmakeTools, generator, environment: nativeEnvironment }),
    });
    const nativeBuildDir = buildPlan.buildDir;
    assertNativeArtifactParents(resolve(nativeBuildDir, '.ofsl-boundary'), outputBaseRoot);
    assertNativeArtifactParents(resolve(nativeOutputRoots.build, '.ofsl-boundary'), outputBaseRoot);
    assertOwnedDirectoryTree({ baseRoot: outputBaseRoot, target: nativeBuildDir, label: 'Native CMake 工作目录' });
    for (const name of new Set(['runtime', 'dependencies', 'network-providers', 'network_authorization', ...moduleNames,
      ...libraryPlan.libraries.map((library) => library.id)])) {
      assertOwnedDirectoryTree({ baseRoot: outputBaseRoot, target: resolve(nativeOutputRoots.build, name),
        label: `Native ${name} 输出目录` });
    }
    const nativeCmakeCachePath = resolve(nativeBuildDir, 'CMakeCache.txt');
    if (nativeCmakeToolchain && existsSync(nativeCmakeCachePath)) {
      assertNativeCmakeConfigurationBinding({ cachePath: nativeCmakeCachePath, toolchain: nativeCmakeToolchain,
        configuration: nativeConfiguration, nativeOutputRoot: nativeOutputRoots.build });
      console.log(`[OFSL native build] Native CMake cache verified ${nativeCmakeToolchain.key} compiler=${nativeCmakeToolchain.compiler} linker=${nativeCmakeToolchain.linker}`);
    }
    return { libraryPlan, profiles, force, enableNetworkNativeProviderMigration, sdkDependencyModules, nativeOutputRoots, buildPlan, nativeBuildDir, nativeCmakeCachePath };
  });
  ensureOrdinaryCandidateOwner(layout);
  timing.run('generate', () => {
    for (const generatorArgs of planNativeGeneratorSteps({
      moduleNames,
      sdkDependencyModules,
      generatedInputModules: libraryPlan.generatedInputModules,
      outputBaseRoot,
      mode: layout.paths.mode,
      candidateId: layout.paths.candidateId,
      outputTarget: layout.paths.outputTarget,
      skipGenerate,
    })) {
      runNodeStep(generatorArgs);
    }
  });

  const { generator, rebuildSharedNativeOutputs } = timing.run('configure', () => {
    const generator = configureNative({
      cmakeTools,
      nativeTools,
      nativeBuildDir,
      moduleNames,
      sdkSurfaces: profiles.map((profile) => profile.sdkSurface),
      cmakeArguments: [...buildPlan.cmakeArguments, ...libraryPlan.cmakeArguments],
      enableNetworkNativeProviderMigration,
      deliveryOnly,
      libraries: libraryPlan.libraries,
      generatedRoot: layout.paths.generated,
      librariesRoot: nativeOutputRoots.build,
      nativeConfiguration,
      executionEnvironment: nativeEnvironment,
      outputBaseRoot,
      mode,
      candidateId,
      outputTarget: layout.paths.outputTarget,
    }, runStep);
    if (nativeCmakeToolchain) {
      assertNativeCmakeConfigurationBinding({
        cachePath: nativeCmakeCachePath, toolchain: nativeCmakeToolchain,
        configuration: nativeConfiguration, nativeOutputRoot: nativeOutputRoots.build,
      });
    }
    const rebuildSharedNativeOutputs = nativeBuildRequiresCleanFirst({
      platform: process.platform,
      toolchain: nativeCmakeToolchain,
      isolatedOutputsVerified: nativeConfiguration !== null && !sameNativePath(nativeOutputRoots.build, nativeOutputRoots.canonical),
    });
    if (nativeConfiguration) {
      const plannedArtifacts = readNativeCmakeArtifacts({
        libraries: libraryPlan.libraries,
        nativeBuildDir, nativeOutputRoot: nativeOutputRoots.build, sourceRoot: root,
        configuration: nativeConfiguration.configuration,
        requestedTargets: planNativeBuildTargets({
          moduleNames,
          libraries: libraryPlan.libraries,
          enableNetworkNativeProviderMigration,
          generatedRoot: layout.paths.generated,
          deliveryOnly,
        }),
      });
      for (const artifact of plannedArtifacts) {
        assertNativeArtifactParents(artifact.path, outputBaseRoot);
        if (existsSync(artifact.path) && lstatSync(artifact.path).isSymbolicLink()) {
          throw new Error(`Native 构建产物不能是链接：${artifact.path}`);
        }
      }
    }
    return { generator, rebuildSharedNativeOutputs };
  });
  timing.run('build', () => {
    buildNativeTargets({
      cmakeTools,
      force,
      generator,
      nativeTools,
      nativeBuildDir,
      moduleNames,
      libraries: libraryPlan.libraries,
      rebuildSharedNativeOutputs,
      environment: nativeEnvironment,
      executionEnvironment: nativeEnvironment,
      enableNetworkNativeProviderMigration,
      generatedRoot: layout.paths.generated,
      deliveryOnly,
    }, runStep);
  });
  timing.run('materialize', () => {
    if (nativeConfiguration) {
      const artifacts = readNativeCmakeArtifacts({
        libraries: libraryPlan.libraries,
        nativeBuildDir, sourceRoot: root, configuration: nativeConfiguration.configuration,
        nativeOutputRoot: nativeOutputRoots.build,
        requestedTargets: planNativeBuildTargets({
          moduleNames,
          libraries: libraryPlan.libraries,
          enableNetworkNativeProviderMigration,
          generatedRoot: layout.paths.generated,
          deliveryOnly,
        }),
      });
      materializeNativeCmakeArtifacts({ artifacts, nativeOutputRoots });
    }
  });

  for (const moduleName of moduleNames) {
    console.log(`[OFSL native build] ${moduleName} active artifacts ready under ${resolve(layout.paths.libraries, 'native', moduleName)}/`);
  }
}

export function planNativeGeneratorSteps({
  moduleNames,
  sdkDependencyModules = [],
  generatedInputModules = [],
  outputBaseRoot = null,
  mode = null,
  candidateId = null,
  outputTarget = null,
  skipGenerate = false,
}) {
  // 统一预构建已完成 IDL 生成与检查时跳过重复子进程，单模块默认路径保持不变。
  if (skipGenerate) return [];
  const generatorModules = [...new Set([...sdkDependencyModules, ...generatedInputModules, ...moduleNames])];
  const layoutArgs = outputBaseRoot === null ? [] : [
    '--out-dir', outputBaseRoot,
    ...(mode ? ['--mode', mode] : []),
    ...(candidateId ? ['--candidate-id', candidateId] : []),
    ...(outputTarget ? ['--output-target', outputTarget] : []),
  ];
  const selectionArgs = generatorModules.length === 1
    ? ['--module', generatorModules[0]]
    : ['--modules', generatorModules.join(',')];
  const baseArgs = (check) => [
    'scripts/generator/generate-from-idl.mjs',
    ...(check ? ['--check'] : []),
    ...selectionArgs,
    ...layoutArgs,
  ];
  const generation = [baseArgs(false)];
  if (moduleNames.length === 1) return generation;
  return [...generation, baseArgs(true)];
}

function parseBuildOptions(argv) {
  const valueOptions = new Set(['--module', '--modules', '--output-root', '--mode', '--candidate-id', '--output-target']);
  const flagOptions = new Set([
    '--force',
    '--enable-network-native-provider-migration',
    '--delivery-only',
    '--skip-generate',
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (flagOptions.has(argument)) continue;
    if (valueOptions.has(argument)) {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        throw new Error(`${argument} requires ${argument === '--module' ? 'a module name' : 'comma-separated module names'}`);
      }
      index += 1;
      continue;
    }
    throw new Error(`不支持的 Native build 参数：${argument}`);
  }
  const layoutOptions = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!['--output-root', '--mode', '--candidate-id', '--output-target'].includes(argument)) continue;
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`${argument} 需要值`);
    if (layoutOptions.has(argument)) throw new Error(`${argument} 只能指定一次`);
    layoutOptions.set(argument, value);
  }
  let moduleNames = null;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--module') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('--module requires a module name');
      }
      if (moduleNames !== null) throw new Error('--module 与 --modules 只能指定一次');
      moduleNames = [value];
      index += 1;
    } else if (argv[index] === '--modules') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error('--modules requires comma-separated module names');
      if (moduleNames !== null) throw new Error('--module 与 --modules 不能同时使用');
      moduleNames = value.split(',').filter(Boolean);
      index += 1;
    }
  }
  const outputBaseRoot = resolve(root, layoutOptions.get('--output-root') ?? '.');
  validateMaterializationRoots(outputBaseRoot, root);
  return {
    moduleNames: moduleNames ?? ['crypto'],
    outputBaseRoot,
    mode: layoutOptions.get('--mode'),
    candidateId: layoutOptions.get('--candidate-id'),
    deliveryOnly: argv.includes('--delivery-only'),
    skipGenerate: argv.includes('--skip-generate'),
  };
}

export function configureNative({
  cmakeTools,
  nativeTools,
  nativeBuildDir,
  moduleNames,
  sdkSurfaces,
  cmakeArguments,
  enableNetworkNativeProviderMigration,
  deliveryOnly = false,
  libraries = [],
  generatedRoot,
  librariesRoot,
  nativeConfiguration,
  executionEnvironment,
  outputBaseRoot,
  mode,
  candidateId,
  outputTarget,
}, runStep = runBuildStep) {
  const { cmake, ninja } = cmakeTools;
  const thirdPartyPlan = createModuleThirdPartyBuildPlan(moduleNames);
  const includesNetworkModule = moduleNames.some((moduleName) => moduleName.startsWith('network_'));
  const hasNetworkProviderPlan = Object.hasOwn(thirdPartyPlan, 'networkProvider');
  if (hasNetworkProviderPlan !== includesNetworkModule) {
    throw new Error('Native Network Provider 依赖计划与模块集合不一致');
  }
  if (hasNetworkProviderPlan !== enableNetworkNativeProviderMigration) {
    throw new Error('Native Network Provider 依赖计划与迁移开关不一致');
  }
  const existingGenerator = detectNativeCmakeGenerator(nativeBuildDir);
  const targetGenerator = generatorCandidate(process.platform, ninja, nativeTools);
  const generatorWasChanged = existingGenerator && existingGenerator !== targetGenerator;
  if (generatorWasChanged) {
    throw new Error('Native CMake cache 与 generator 身份不一致，拒绝覆盖');
  }

  const deliverySharedOnly = deliveryOnly && libraries.length > 0 && libraries.every((library) => library.linkage === 'shared');
  const rawArgs = [
    '-S', root,
    '-B', nativeBuildDir,
    `-DOFSL_MODULE=${moduleNames[0]}`,
    `-DOFSL_SDK_SURFACE=${sdkSurfaces[0]}`,
    ...cmakeArguments,
    '-DOFSL_TARGET_WASM=OFF',
    '-DOFSL_ENABLE_BOTAN=ON',
    `-DOFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION=${enableNetworkNativeProviderMigration ? 'ON' : 'OFF'}`,
    `-DOFSL_NATIVE_DELIVERY_SHARED_ONLY=${deliverySharedOnly ? 'ON' : 'OFF'}`,
    `-DOFSL_GENERATED_OUTPUT_ROOT=${generatedRoot}`,
    `-DOFSL_NATIVE_OUTPUT_ROOT=${librariesRoot}`,
    `-DOFSL_OUTPUT_BASE_ROOT=${outputBaseRoot}`,
    `-DOFSL_OUTPUT_MODE=${mode}`,
    `-DOFSL_CANDIDATE_ID=${candidateId ?? ''}`,
    `-DOFSL_OUTPUT_TARGET=${outputTarget}`,
    ...(nativeConfiguration ? [
      `-DOFSL_NATIVE_CONFIGURATION_KEY=${nativeConfiguration.key}`,
      `-DCMAKE_C_COMPILER=${nativeConfiguration.compiler}`,
      `-DCMAKE_CXX_COMPILER=${nativeConfiguration.compiler}`,
      `-DCMAKE_LINKER=${nativeConfiguration.linker}`,
      `-DCMAKE_MSVC_RUNTIME_LIBRARY=${nativeConfiguration.runtimeLibrary}`,
    ] : []),
  ];
  const moduleCacheKey = moduleNames.length > 1 ? moduleNames.join(';') : moduleNames[0];
  const moduleCacheName = moduleNames.length > 1 ? 'OFSL_MODULES' : 'OFSL_MODULE';
  const existingModule = readCmakeCacheValue(nativeBuildDir, moduleCacheName);
  if (existingModule !== null && existingModule !== moduleCacheKey) {
    throw new Error('Native CMake cache 与模块身份不一致，拒绝覆盖');
  }
  const args = compactNativeLibraryCacheArgs(rawArgs, nativeBuildDir);
  if (nativeConfiguration) {
    const queryDirectory = resolve(nativeBuildDir, '.cmake/api/v1/query');
    mkdirSync(queryDirectory, { recursive: true });
    writeFileSync(resolve(queryDirectory, 'codemodel-v2'), '', 'utf8');
  }

  let generator = targetGenerator;
  if (process.platform === 'win32') {
    if (ninja) {
      args.push('-G', 'Ninja', '-DCMAKE_MAKE_PROGRAM=' + ninja, '-DCMAKE_BUILD_TYPE=Release');
      runStep(cmake, args, nativeTools, 'Ninja', 'configure native CMake graph', executionEnvironment);
      return 'Ninja';
    }
    if (nativeTools?.vcvars) {
      generator = 'NMake Makefiles';
      args.push('-G', generator, '-DCMAKE_BUILD_TYPE=Release');
      runStep(cmake, args, nativeTools, generator, 'configure native CMake graph', executionEnvironment);
      return generator;
    }
    generator = 'Visual Studio 17 2022';
    args.push('-G', generator, '-A', 'x64');
  } else if (ninja) {
    args.push('-G', generator, `-DCMAKE_MAKE_PROGRAM=${ninja}`, '-DCMAKE_BUILD_TYPE=Release');
  } else {
    args.push('-G', generator, '-DCMAKE_BUILD_TYPE=Release');
  }

  runStep(cmake, args, nativeTools, generator, 'configure native CMake graph', executionEnvironment);
  return generator;
}

export function compactNativeLibraryCacheArgs(args, nativeBuildDir) {
  if (process.platform !== 'win32') return args;
  // Windows CreateProcess 命令行上限约 32 KiB；单树全量配置改由初始缓存注入库计划参数。
  if (args.reduce((sum, item) => sum + item.length + 3, 0) <= 24000) return args;
  const cacheLines = ['# OFSL Native 单树库计划初始缓存'];
  const compactArgs = [];
  for (const item of args) {
    const match = /^-D(OFSL_NATIVE_(?:LIBRARY_IDS|UNIT_|[a-z0-9_]+_(?:UNITS|LINKAGE|shared_TARGET|static_TARGET|CONSUMER_TARGETS|STATIC_CONSUMER_TARGETS))[A-Za-z0-9_]*)=(.*)$/u.exec(item);
    if (!match) {
      compactArgs.push(item);
      continue;
    }
    const escaped = match[2].replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('$', '\\$');
    cacheLines.push(`set(${match[1]} "${escaped}" CACHE STRING "OFSL Native library plan arg" FORCE)`);
  }
  if (cacheLines.length === 1) return args;
  const preloadPath = resolve(nativeBuildDir, 'ofsl-native-plan-cache.cmake');
  mkdirSync(nativeBuildDir, { recursive: true });
  writeFileSync(preloadPath, `${cacheLines.join('\n')}\n`, 'utf8');
  return [compactArgs[0], compactArgs[1], compactArgs[2], compactArgs[3], '-C', preloadPath, ...compactArgs.slice(4)];
}

function resolveNativeDemoMain(moduleName) {
  const moduleDemo = resolve(root, 'examples/offline-smoke/demo/cpp', `${moduleName}_roundtrip.cpp`);
  if (existsSync(moduleDemo)) {
    return moduleDemo;
  }
  const legacyDemo = resolve(root, 'examples/offline-smoke/demo/cpp/cpp_roundtrip.cpp');
  if (moduleName === 'crypto_primitives' && existsSync(legacyDemo)) {
    return legacyDemo;
  }
  return null;
}

export function resolveNativeCppTestMain(moduleName, generatedRoot = resolve(root, 'dist'), libraries) {
  const moduleTest = resolve(root, 'tests', moduleName, 'native', 'cpp_main.cpp');
  const generatedTest = resolve(generatedRoot, 'cpp_sdk', moduleName, 'MatrixMain.cpp');
  const library = libraries?.find((item) => item.units.includes(moduleName));
  if (moduleName === 'logger' && library?.linkage === 'shared') {
    if (!existsSync(generatedTest)) throw new Error('logger shared consumer 缺少生成 MatrixMain.cpp');
    return generatedTest;
  }
  if (existsSync(moduleTest)) return moduleTest;
  if (existsSync(generatedTest)) return generatedTest;
  if (runtimeDriverRequiredModules.has(moduleName)) {
    throw new Error(`runtime driver missing: tests/${moduleName}/native/cpp_main.cpp`);
  }
  return null;
}

function resolveNativeTypedTestMain(moduleName) {
  const moduleTest = resolve(root, 'tests', moduleName, 'native', 'typed_sdk_smoke.cpp');
  return existsSync(moduleTest) ? moduleTest : null;
}

export function buildNativeTargets({
  cmakeTools,
  force,
  generator,
  nativeTools,
  nativeBuildDir,
  moduleNames,
  libraries,
  rebuildSharedNativeOutputs,
  enableNetworkNativeProviderMigration = false,
  generatedRoot = resolve(root, 'dist'),
  deliveryOnly = false,
  environment = process.env,
  executionEnvironment,
}, runStep = runBuildStep) {
  const { cmake } = cmakeTools;
  const targets = planNativeBuildTargets({
    moduleNames,
    libraries,
    generatedRoot,
    enableNetworkNativeProviderMigration,
    deliveryOnly,
  });
  const args = [
    '--build', nativeBuildDir,
    '--target',
    ...targets,
  ];

  if (generator === 'Visual Studio 17 2022' || generator === 'Ninja') {
    args.push('--parallel');
    const parallelLevel = environment.CMAKE_BUILD_PARALLEL_LEVEL?.trim();
    if (parallelLevel) {
      const jobs = Number(parallelLevel);
      if (!/^\d+$/u.test(parallelLevel) || !Number.isSafeInteger(jobs) || jobs < 1) {
        throw new Error('CMAKE_BUILD_PARALLEL_LEVEL 必须是正整数');
      }
      // 无数字的 --parallel 会覆盖环境默认值，必须显式传入既有配置。
      args.push(String(jobs));
    }
  }
  if (process.platform === 'win32' && generator === 'Visual Studio 17 2022') args.push('--config', 'Release');
  if (force || rebuildSharedNativeOutputs) args.push('--clean-first');
  runStep(cmake, args, nativeTools, generator, 'build native CMake targets', executionEnvironment);
}

export function planNativeBuildTargets({
  moduleNames,
  libraries,
  generatedRoot = resolve(root, 'dist'),
  enableNetworkNativeProviderMigration = false,
  deliveryOnly = false,
}) {
  const targets = libraries ? libraries.flatMap((library) => Object.values(library.targets)) : moduleNames.map((unit) => `ofsl_${unit}_shared`);
  if (deliveryOnly) {
    // 交付仅构建库目标及按需共享 Network 运行时，剥离测试与示例可执行文件。
    if (enableNetworkNativeProviderMigration && moduleNames.some((unit) => requiresSharedNetworkRuntime(unit))) {
      targets.push('ofsl_network_native_runtime');
    }
    return [...new Set(targets)];
  }
  for (const moduleName of moduleNames) {
    if (resolveNativeCppTestMain(moduleName, generatedRoot, libraries) !== null) targets.push(`ofsl_${moduleName}_cpp_test`);
    if (resolveNativeTypedTestMain(moduleName) !== null) targets.push(`ofsl_${moduleName}_typed_test`);
    if (existsSync(resolve(root, 'tests', moduleName, 'native', 'resource_sdk_smoke.cpp'))) {
      targets.push(`ofsl_${moduleName}_resource_test`);
    }
    if (resolveNativeDemoMain(moduleName) !== null) targets.push(`ofsl_${moduleName}_demo`);
  }
  if (enableNetworkNativeProviderMigration
      && moduleNames.includes('network_http') && moduleNames.includes('network_server')) {
    targets.push('network_authorization_c_api');
  }
  const cryptoContractUnits = loadModulesRegistry({ rootDir: root }).sdkCompositions?.crypto?.contractUnits ?? [];
  if (cryptoContractUnits.length > 0
      && cryptoContractUnits.every((unit) => moduleNames.includes(unit))
      && existsSync(resolve(root, 'tests/crypto/native/cpp_main.cpp'))) {
    targets.push('ofsl_crypto_baseline_test');
  }
  return targets;
}

export function readNativeCmakeArtifacts({ nativeBuildDir, nativeOutputRoot, sourceRoot = root, configuration = 'Release', requestedTargets, libraries = [] }) {
  if (!isAbsolute(nativeOutputRoot ?? '')) throw new Error('CMake 产物读回需要当前隔离 Native 输出根');
  const replyRoot = resolve(nativeBuildDir, '.cmake/api/v1/reply');
  const readReply = (name) => {
    if (typeof name !== 'string' || basename(name) !== name) throw new Error('CMake File API reply 路径无效');
    return JSON.parse(readFileSync(resolve(replyRoot, name), 'utf8'));
  };
  const indexes = readdirSync(replyRoot).filter((name) => /^index-.*\.json$/u.test(name)).sort();
  const index = readReply(indexes.at(-1));
  const entry = index.reply?.['codemodel-v2'];
  if (entry?.kind !== 'codemodel' || entry.version?.major !== 2) throw new Error('CMake codemodel-v2 读回缺失');
  const model = readReply(entry.jsonFile);
  if (!sameNativePath(model.paths?.build, nativeBuildDir) || !sameNativePath(model.paths?.source, sourceRoot)) {
    throw new Error('CMake codemodel Source/binary 根与当前配置不一致');
  }
  const selected = model.configurations?.find((item) => item.name === configuration);
  if (!selected) throw new Error(`CMake codemodel 缺少当前配置：${configuration}`);
  const records = new Map(selected.targets.map((target) => [target.id, target]));
  const visited = new Map();
  const visit = (id) => {
    if (visited.has(id)) return;
    const reference = records.get(id);
    if (!reference) throw new Error(`CMake codemodel 依赖缺失：${id}`);
    const target = readReply(reference.jsonFile);
    if (target.id !== id || target.name !== reference.name) throw new Error('CMake target 身份读回不一致');
    visited.set(id, target);
    for (const dependency of target.dependencies ?? []) visit(dependency.id);
  };
  for (const name of requestedTargets) {
    const target = selected.targets.find((item) => item.name === name);
    if (!target) throw new Error(`CMake codemodel 缺少本次请求 target：${name}`);
    visit(target.id);
  }
  const artifacts = [...visited.values()].flatMap((target) => {
    if (!['EXECUTABLE', 'STATIC_LIBRARY', 'SHARED_LIBRARY', 'MODULE_LIBRARY'].includes(target.type)) return [];
    if (!target.nameOnDisk) throw new Error(`CMake target 缺少主产物名称：${target.name}`);
    const names = new Set([target.nameOnDisk]);
    // File API 也列出未必生成的 PDB；消费面只接受主库/可执行文件及 Windows DLL import library。
    if (target.type === 'SHARED_LIBRARY' && target.nameOnDisk.endsWith('.dll')) {
      names.add(`${target.nameOnDisk.slice(0, -4)}.lib`);
    }
    const selectedArtifacts = (target.artifacts ?? []).filter((artifact) => names.has(basename(artifact.path)));
    if (!selectedArtifacts.some((artifact) => basename(artifact.path) === target.nameOnDisk)) {
      throw new Error(`CMake target 缺少主产物路径：${target.name}`);
    }
    return selectedArtifacts.map((artifact) => {
      const path = resolve(nativeBuildDir, artifact.path);
      if (!isWithinNativePath(nativeOutputRoot, path) && !isWithinNativePath(nativeBuildDir, path)) {
        throw new Error(`CMake 产物路径不属于当前 Native 配置：${path}`);
      }
      return { target: target.name, type: target.type, path };
    });
  });
  for (const library of libraries.filter((item) => item.linkage !== 'shared')) {
    const closure = readNativeStaticLinkClosure({ nativeRoot: nativeOutputRoot, library, checkArchives: false });
    artifacts.push({ target: library.targets.static, type: 'STATIC_LINK_METADATA',
      path: resolve(nativeOutputRoot, library.id, nativeStaticLinkMetadataName(library)) });
    for (const archive of closure.archives) {
      const path = resolve(nativeOutputRoot, archive.path);
      if (!artifacts.some((item) => sameNativePath(item.path, path))) artifacts.push({ target: archive.target, type: 'STATIC_LIBRARY', path });
    }
  }
  // 原 Network POST_BUILD 会把共享 runtime 放到测试可执行文件旁；这里读回该精确副产物（含 Linux .so.1）。
  const runtime = artifacts.find((item) => item.target === 'ofsl_network_native_runtime' && /\.(?:dll|so(?:\.\d+)*|dylib)$/u.test(item.path));
  if (runtime) {
    for (const artifact of [...artifacts]) {
      if (artifact.type === 'EXECUTABLE' && (/^ofsl_network_.*_(cpp|resource|typed)_test$/u.test(artifact.target) || artifact.target === 'network_authorization_c_api')) {
        artifacts.push({ target: artifact.target, type: 'RUNTIME_DEPENDENCY', path: resolve(dirname(artifact.path), basename(runtime.path)) });
      }
    }
  }
  // 成员测试只携带其真实依赖闭包中的 DLL，不从整个库目录搬运陈旧产物。
  for (const executable of [...artifacts].filter((item) => item.type === 'EXECUTABLE'
    && (item.target === 'network_authorization_c_api' || /^ofsl_.*_(?:(?:cpp|resource|typed)_test|demo)$/u.test(item.target)))) {
    const target = [...visited.values()].find((item) => item.name === executable.target);
    const dependencyIds = new Set();
    const collect = (record) => {
      for (const dependency of record.dependencies ?? []) {
        if (dependencyIds.has(dependency.id)) continue;
        dependencyIds.add(dependency.id);
        collect(visited.get(dependency.id));
      }
    };
    collect(target);
    const dependencyNames = new Set([...dependencyIds].map((id) => visited.get(id).name));
    for (const library of [...artifacts].filter((item) => item.type === 'SHARED_LIBRARY'
      && dependencyNames.has(item.target) && item.path.endsWith('.dll'))) {
      const path = resolve(dirname(executable.path), basename(library.path));
      if (!artifacts.some((item) => sameNativePath(item.path, path))) {
        artifacts.push({ target: executable.target, type: 'RUNTIME_DEPENDENCY', path });
      }
    }
  }
  return artifacts;
}

export function materializeNativeCmakeArtifacts({ artifacts, nativeOutputRoots }) {
  const { build: buildRoot, canonical } = nativeOutputRoots;
  if (sameNativePath(buildRoot, canonical)) throw new Error('Native 物化必须从隔离配置根读取');
  const copies = new Map();
  for (const artifact of artifacts) {
    assertNativeArtifactFile(artifact.path);
    const path = relative(buildRoot, artifact.path);
    if (isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`)) continue;
    const destination = resolve(canonical, path);
    if (copies.has(destination)) continue;
    copies.set(destination, artifact.path);
  }
  if (copies.size === 0) throw new Error('Native 当前配置没有可物化产物');
  // 先检查整个集合，缺失或链接目标不得留下部分 canonical 写入。
  for (const [destination, source] of copies) {
    assertNativeArtifactFile(source, buildRoot);
    assertNativeArtifactParents(destination, canonical);
    try {
      const info = lstatSync(destination);
      if (info.isSymbolicLink() || !info.isFile()) throw new Error(`Native canonical 目标不是普通文件或包含链接：${destination}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  for (const [destination, source] of copies) {
    mkdirSync(dirname(destination), { recursive: true });
    const bytes = readFileSync(source);
    if (!existsSync(destination) || !bytes.equals(readFileSync(destination))) copyFileSync(source, destination);
    if (!bytes.equals(readFileSync(destination))) throw new Error(`Native canonical 产物读回不一致：${destination}`);
  }
  return [...copies.keys()];
}

function assertNativeArtifactFile(path, boundary = null) {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size === 0) throw new Error(`Native 产物缺失或不是非空普通文件：${path}`);
  if (boundary) {
    const resolved = relative(realpathSync(boundary), realpathSync(path));
    if (isAbsolute(resolved) || resolved === '..' || resolved.startsWith(`..${sep}`)) throw new Error(`Native 产物越过隔离配置根：${path}`);
  }
}

function assertNativeArtifactParents(path, boundary) {
  for (let parent = dirname(path); ; parent = dirname(parent)) {
    if (existsSync(parent) && lstatSync(parent).isSymbolicLink()) throw new Error(`Native 输出路径包含链接：${parent}`);
    if (sameNativePath(parent, boundary)) return;
    if (dirname(parent) === parent) throw new Error('Native canonical 目标越界');
  }
}

function sameNativePath(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const first = resolve(left).replaceAll('\\', '/');
  const second = resolve(right).replaceAll('\\', '/');
  return process.platform === 'win32' ? first.toLowerCase() === second.toLowerCase() : first === second;
}

function isWithinNativePath(boundary, path) {
  const relation = relative(boundary, path);
  return relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation);
}

function generatorCandidate(platform, ninja, nativeTools) {
  if (platform === 'win32') {
    if (ninja) {
      return 'Ninja';
    }
    if (nativeTools?.vcvars) {
      return 'NMake Makefiles';
    }
    return 'Visual Studio 17 2022';
  }
  if (ninja) {
    return 'Ninja';
  }
  return 'Unix Makefiles';
}

function detectNativeCmakeGenerator(nativeBuildDir) {
  const cachePath = resolve(nativeBuildDir, 'CMakeCache.txt');
  if (!existsSync(cachePath)) {
    return null;
  }
  const cache = readFileSync(cachePath, 'utf8');
  const match = cache.match(/^CMAKE_GENERATOR:INTERNAL=(.+)$/m);
  return match ? match[1].trim() : null;
}

function readCmakeCacheValue(nativeBuildDir, name, type = 'STRING') {
  const cachePath = resolve(nativeBuildDir, 'CMakeCache.txt');
  if (!existsSync(cachePath)) {
    return null;
  }
  const cache = readFileSync(cachePath, 'utf8');
  const match = cache.match(new RegExp(`^${name}:${type}=(.+)$`, 'm'));
  return match ? match[1] : null;
}

function runNode(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', shell: false });
  if (result.status !== 0) {
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`node ${args.join(' ')} failed${output ? `\n${output}` : ''}`);
  }
}

function runCommand(command, args, label, environment = process.env, timeout) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    shell: false,
    stdio: 'inherit',
    windowsHide: true,
    env: environment,
    timeout,
  });
  if (result.error) {
    throw new Error(`${label} failed to start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${label} failed (${command} ${args.join(' ')})`);
  }
}

export function runBuildStep(command, args, nativeTools, generator, label, environment) {
  if (process.platform === 'win32' && generator !== 'Visual Studio 17 2022' && nativeTools?.vcvars) {
    if (!environment || typeof environment !== 'object') throw new Error('Native 构建缺少本次工具链捕获环境');
    runCommand(command, args, label, environment, NATIVE_CMAKE_BUILD_TIMEOUT_MS);
    return;
  }
  runCommand(command, args, label, environment);
}

export function quoteNativeCmdArg(arg) {
  return /[\s<>&|^]/u.test(arg) ? `"${String(arg).replace(/"/g, '""')}"` : String(arg);
}

function isCliEntry() {
  return process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}
