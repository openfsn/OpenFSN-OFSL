// Native 建图与交付共用原包计划；事实采集仅解析源码、IDL 与真实工具链，禁止生成产物。
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { buildEmitContext } from '../generator/lib/emit-context.mjs';
import { getOfslNativeLibraryPlan } from '../lib/ofsl-package-plan.mjs';
import { loadOfslPackagePlan, ofslPackagePlanInputs } from '../lib/ofsl-package-plan-loader.mjs';
import { resolveModuleBinaryUnit } from '../generator/load-sdk-targets.mjs';
import { currentOfslNativePlatform } from '../lib/ofslBuildPlatforms.mjs';
import { resolveCmakeTools } from '../cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from './resolve-native-tools.mjs';
import { createNativeCmakeConfiguration, resolveNativeCmakeToolchain } from './native-cmake-toolchain.mjs';

export function loadNativeLibraryFacts({ rootDir, config, modulesRegistry, moduleNames = [], cmakeTools,
  toolchain, configuration, enableNetworkNativeProviderMigration = true } = {}) {
  const root = resolve(rootDir);
  const groups = config.extensions['openfsn.ofsl'].options.native?.libraryGroups ?? [];
  const units = new Set(moduleNames);
  for (const group of groups) for (const id of group.packages ?? []) {
    if (id.startsWith('unit:')) units.add(id.slice(5));
    if (id.startsWith('composition:')) for (const unit of modulesRegistry.sdkCompositions[id.slice(12)]?.contractUnits ?? []) units.add(unit);
  }
  if (units.size === 0) return { units: {} };
  for (const unit of units) if (!Object.hasOwn(modulesRegistry.modules, unit)) throw new Error(`Native 事实采集包含未知 unit：${unit}`);
  const tools = cmakeTools ?? resolveCmakeTools();
  if (process.platform === 'win32' && !configuration) {
    const nativeTools = resolveNativeTools({ allowMissing: true });
    toolchain ??= resolveNativeCmakeToolchain({ vcvars: nativeTools.vcvars, cwd: root });
    configuration = createNativeCmakeConfiguration({ toolchain, cmakeTools: tools, nativeTools });
  }
  if (process.platform !== 'win32' && !configuration) configuration = readPosixNativeConfiguration();
  if (!configuration?.compiler || !configuration?.runtimeLibrary || !configuration?.configuration) {
    throw new Error('Native 事实采集必须提供真实 compiler/CRT/configuration；禁止填入猜测值');
  }
  const generated = resolve(root, '__ofsl_generated_facts__');
  const result = spawnSync(tools.cmake, [
    `-DOFSL_ROOT=${root}`, `-DOFSL_GENERATED_OUTPUT_ROOT=${generated}`, '-DOFSL_NATIVE_FACTS_MODE=ON',
    `-DOFSL_NATIVE_FACT_UNITS=${[...units].join(';')}`,
    `-DOFSL_NATIVE_REGISTRY_UNITS=${Object.keys(modulesRegistry.modules).join(';')}`,
    `-DOFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION=${enableNetworkNativeProviderMigration ? 'ON' : 'OFF'}`,
    `-DOFSL_MODULE_PAL_HOST=${currentOfslNativePlatform()}`,
    '-P', resolve(root, 'cmake/ofsl-native-plan.cmake'),
  ], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Native CMake 源事实读取失败：${result.error?.message ?? result.stderr}`);
  const output = `${result.stdout}\n${result.stderr}`;
  const facts = { units: {}, reservedTargets: output.split(/\r?\n/u)
    .filter((line) => line.startsWith('OFSL_RESERVED|')).map((line) => {
      const [, owner, target] = line.split('|');
      return { target, owner };
    }) };
  for (const unit of units) {
    const descriptor = modulesRegistry.modules[unit];
    const failures = [];
    const context = buildEmitContext({ idl: JSON.parse(readFileSync(resolve(root, descriptor.idl), 'utf8')),
      requestedModuleName: unit, sdkSurface: descriptor.sdkSurface, sdkTargetIds: [],
      coreBinding: descriptor.coreBinding, packageLicense: config.license }, failures);
    if (failures.length) throw new Error(`Native ${unit} 导出事实不完整：${failures.join('; ')}`);
    const surface = context.nativeExportSurface;
    const moduleSymbols = new Set(surface.moduleSymbols);
    const records = output.split(/\r?\n/u).filter((line) => line.startsWith(`OFSL_SOURCE|${unit}|`)).map((line) => {
      const [, , owner, source] = line.split('|');
      return { source: source.replaceAll('\\', '/').replace(generated.replaceAll('\\', '/'), 'generated'), owner };
    });
    const libraries = output.split(/\r?\n/u).filter((line) => line.startsWith(`OFSL_LINK|${unit}|`)).map((line) => line.split('|')[2]);
    if (records.length === 0) throw new Error(`Native ${unit} 缺少真实编译源事实`);
    const sharedCore = records.filter((record) => record.owner !== unit);
    const dependencies = [...new Set(sharedCore.map((record) => record.owner))]
      .filter((owner) => Object.hasOwn(modulesRegistry.modules, owner))
      .map((owner) => ({ id: `unit:${owner}`, kinds: ['static', 'build'] }));
    facts.units[unit] = {
      exports: surface.symbols.map((symbol) => ({ symbol, owner: moduleSymbols.has(symbol) ? unit : 'runtime' })),
      sourceOwners: records.filter((record) => record.owner === unit), sharedCore,
      runtime: 'ofsl-runtime', platform: process.platform, arch: configuration.architecture ?? process.arch,
      compiler: configuration.compiler, crt: configuration.runtimeLibrary, configuration: configuration.configuration,
      linkage: 'both', dependencies, externalLibraries: libraries,
    };
    // foundation 的所有实现属于 Runtime owner，仍须保留非空实际源集合。
    if (facts.units[unit].sourceOwners.length === 0) facts.units[unit].sourceOwners = records;
  }
  return facts;
}

export function readPosixNativeConfiguration({ requestedCompiler, buildType, toolchainFile, environment = process.env,
  spawn = spawnSync, realpath = realpathSync, architecture = process.arch } = {}) {
  if (toolchainFile) throw new Error(`Native POSIX 预检尚不能核实 CMAKE_TOOLCHAIN_FILE 的实际 compiler/CRT：${toolchainFile}`);
  const requested = requestedCompiler || environment.CXX || 'c++';
  let resolvedCompiler = requested;
  if (!isAbsolute(requested)) {
    const lookup = spawn('which', [requested], { encoding: 'utf8', timeout: 10_000 });
    if (lookup.error || lookup.status !== 0 || !lookup.stdout?.trim()) throw new Error(`Native compiler 解析失败：${requested}`);
    resolvedCompiler = lookup.stdout.trim().split('\n')[0];
  }
  const compiler = realpath(resolvedCompiler);
  // -### 只打印驱动的真实链接参数，不编译、不创建探测产物。
  const driver = spawn(compiler, ['-###', '-x', 'c++', '-'], { input: '', encoding: 'utf8', timeout: 10_000 });
  if (driver.error || driver.status !== 0 || !driver.stderr?.trim()) throw new Error(`Native CRT 驱动事实读取失败：${compiler}`);
  return { compiler, runtimeLibrary: driver.stderr.trim(), architecture, configuration: buildType || 'default' };
}

export function loadNativeLibraryPlan({ rootDir, moduleNames, ...options } = {}) {
  const packagePlan = loadOfslPackagePlan({ rootDir, ...options,
    nativeFactsFactory: (input) => (options.nativeFactsFactory ?? loadNativeLibraryFacts)({ ...input, ...options, rootDir,
      moduleNames: [...new Set([...(input.moduleNames ?? []), ...moduleNames])] }) });
  const libraries = getOfslNativeLibraryPlan(packagePlan, moduleNames.map((unit) => `unit:${unit}`));
  const expanded = [...new Set(libraries.flatMap((library) => library.units))];
  const cmakeArguments = nativeLibraryCmakeArguments(libraries);
  const generatedInputModules = resolveNativeGeneratedInputModules(libraries, packagePlan.packages);
  return { packagePlan, libraries, moduleNames: expanded, generatedInputModules, cmakeArguments };
}

export function resolveNativeGeneratedInputModules(libraries, packages) {
  const requested = new Set(libraries.flatMap((library) => library.units));
  const generated = new Set();
  // 只补齐真实生成路径对应的契约单元；Core-only 依赖不增加 SDK 生成或构建 target。
  for (const library of libraries) {
    for (const record of [...library.sourceOwners, ...library.sharedCore]) {
      const unit = record.source.match(/^generated\/(?:cpp|cpp_sdk)\/([^/]+)\//u)?.[1];
      if (!unit) continue;
      if (!Object.hasOwn(packages, `unit:${unit}`)) throw new Error(`Native 生成输入包含未知契约单元：${unit}`);
      if (!requested.has(unit)) generated.add(unit);
    }
  }
  return [...generated];
}

export function nativeLibraryCmakeArguments(libraries) {
  const args = [`-DOFSL_NATIVE_LIBRARY_IDS=${libraries.map((library) => library.id).join(';')}`];
  for (const library of libraries) {
    args.push(`-DOFSL_NATIVE_${library.id}_UNITS=${library.units.join(';')}`, `-DOFSL_NATIVE_${library.id}_LINKAGE=${library.linkage}`);
    for (const [kind, target] of Object.entries(library.targets)) args.push(`-DOFSL_NATIVE_${library.id}_${kind}_TARGET=${target}`);
    args.push(`-DOFSL_NATIVE_${library.id}_CONSUMER_TARGETS=${(library.consumerTargets ?? []).join(';')}`);
    args.push(`-DOFSL_NATIVE_${library.id}_STATIC_CONSUMER_TARGETS=${(library.staticConsumerTargets ?? []).join(';')}`);
    for (const unit of library.units) {
      args.push(`-DOFSL_NATIVE_UNIT_${unit}_TARGET=${library.targets.static ?? library.targets.shared}`);
      const binaryUnit = resolveModuleBinaryUnit(unit);
      if (binaryUnit !== unit) {
        args.push(`-DOFSL_NATIVE_UNIT_${unit}_BINARY_UNIT=${binaryUnit}`);
      }
    }
  }
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const modules = process.argv[2]?.split(',').filter(Boolean) ?? [];
  const sourceRoot = resolve(process.argv[3] || resolve(import.meta.dirname, '../..'));
  const generator = process.argv[4] || null;
  const instance = process.argv[5] || null;
  const requestedCompiler = process.argv[6] || null;
  const buildType = process.argv[7] || (process.platform === 'win32' ? 'Release' : '');
  const toolchainFile = process.argv[8] || null;
  let configuration;
  let toolchain;
  let nativeTools;
  const cmakeTools = resolveCmakeTools();
  if (process.platform === 'win32') {
    nativeTools = resolveNativeTools({ allowMissing: true });
    if (instance) nativeTools = { ...nativeTools, vcvars: resolve(instance, 'VC/Auxiliary/Build/vcvars64.bat') };
    else if (requestedCompiler) {
      const normalized = requestedCompiler.replaceAll('\\', '/');
      const marker = normalized.toLowerCase().indexOf('/vc/tools/msvc/');
      if (marker >= 0) nativeTools = { ...nativeTools, vcvars: resolve(normalized.slice(0, marker), 'VC/Auxiliary/Build/vcvars64.bat') };
    }
    toolchain = resolveNativeCmakeToolchain({ vcvars: nativeTools.vcvars, cwd: sourceRoot });
    configuration = createNativeCmakeConfiguration({ toolchain, cmakeTools, nativeTools, configuration: buildType });
  } else {
    configuration = readPosixNativeConfiguration({ requestedCompiler, buildType, toolchainFile });
  }
  const result = loadNativeLibraryPlan({ rootDir: sourceRoot, moduleNames: modules, cmakeTools, toolchain, configuration });
  const factUnits = [...new Set(result.packagePlan.nativeLibraries.filter((library) => library.verification === 'facts-checked')
    .flatMap((library) => library.units))];
  const planInputs = ofslPackagePlanInputs({ rootDir: sourceRoot, moduleNames: factUnits });
  process.stdout.write(`set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${planInputs.map((input) => `"${input.replaceAll('\\', '/')}"`).join(' ')})\n`);
  for (const argument of result.cmakeArguments) {
    const [key, ...values] = argument.slice(2).split('=');
    process.stdout.write(`if(DEFINED ${key} AND NOT "\${${key}}" STREQUAL "${values.join('=')}")\n  message(FATAL_ERROR "Native 库派生参数不一致：${key}")\nendif()\n`);
    process.stdout.write(`set(${key} "${values.join('=')}")\n`);
  }
  if (configuration) {
    const compilerSettings = process.platform === 'win32'
      ? [['CMAKE_C_COMPILER', configuration.compiler], ['CMAKE_CXX_COMPILER', configuration.compiler],
        ['CMAKE_LINKER', configuration.linker], ['CMAKE_MSVC_RUNTIME_LIBRARY', configuration.runtimeLibrary]]
      : [['CMAKE_CXX_COMPILER', configuration.compiler]];
    for (const [key, value] of compilerSettings) {
      if (process.platform !== 'win32') {
        // 该 canonical 路径已由同一 CMake 请求解析并实际 probe，允许用户传入等价 symlink。
        process.stdout.write(`set(${key} "${value}")\n`);
        continue;
      }
      process.stdout.write(`if(DEFINED ${key} AND NOT "\${${key}}" STREQUAL "${value}")\n  string(TOLOWER "\${${key}}" _ofsl_actual)\n  string(TOLOWER "${value}" _ofsl_expected)\n  if(NOT _ofsl_actual STREQUAL _ofsl_expected)\n    message(FATAL_ERROR "Native 实际工具链参数不一致：${key}")\n  endif()\nendif()\nset(${key} "${value}")\n`);
    }
    if (generator?.startsWith('Visual Studio') && !instance) {
      const compiler = toolchain.compiler.replaceAll('\\', '/');
      const actualInstance = compiler.slice(0, compiler.toLowerCase().indexOf('/vc/tools/msvc/'));
      process.stdout.write(`set(CMAKE_GENERATOR_INSTANCE "${actualInstance}" CACHE INTERNAL "真实 Native compiler 所属实例")\n`);
    }
  }
  process.stdout.write(`set(OFSL_MODULES "${result.moduleNames.join(';')}")\n`);
}
