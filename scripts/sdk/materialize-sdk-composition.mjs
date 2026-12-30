#!/usr/bin/env node
// SDK composition 仅汇集公开头、既有静态库与唯一受管 Network shared runtime，不重新编译各契约单元 Core。
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadModulesRegistry } from '../generator/load-sdk-targets.mjs';
import { readCppSdkSourceManifest } from '../generator/lib/cpp-sdk-sharding.mjs';
import { loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { getOfslNativeLibraryPlan } from '../lib/ofsl-package-plan.mjs';
import { nativeBinaryArtifactSpecs, resolveNativeCppSdkMode } from '../native/native-artifact-specs.mjs';
import { listCppSdkOwnerHeaderClosure } from './materialize-delivery-inventory.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const runtimeHeaders = [
  'ofsn_alloc.h',
  'ofsn_authority.h',
  'ofsn_context.h',
  'ofsn_runtime_debug.h',
  'ofsn_policy.h',
  'ofsn_random.h',
  'ofsn_runtime.h',
  'ofsn_status.h',
];

export function resolveSdkCompositionCppDeliveryPlan(options = {}) {
  const rootDir = resolve(options.rootDir ?? repoRoot);
  const generatedRoot = resolve(options.generatedRoot ?? resolve(rootDir, 'dist'));
  const nativeRoot = resolve(options.nativeRoot ?? resolve(rootDir, 'build', 'native'));
  const compositionName = requireSafeName(options.compositionName);
  const registry = loadModulesRegistry({ rootDir });
  const packagePlan = options.packagePlan ?? loadOfslPackagePlan({ rootDir });
  const composition = registry.sdkCompositions?.[compositionName];
  if (!composition || !Array.isArray(composition.contractUnits) || composition.contractUnits.length === 0) {
    throw new Error(`未知 SDK composition：${compositionName}`);
  }
  const packageName = composition.identity?.packageName ?? composition.packageName;
  if (typeof packageName !== 'string' || !/^@openfsn\/[a-z0-9-]+$/u.test(packageName)) {
    throw new Error(`SDK composition ${compositionName} 缺少 canonical packageName`);
  }
  const platform = resolveNativeStaticLibraryPlatform(options.platform ?? process.platform, options.arch ?? process.arch);
  const includeRoot = 'include/OpenFSN/OFSL';
  const entries = runtimeHeaders.map((name) => ({
    from: `cpp/runtime/${name}`,
    to: `${includeRoot}/${name}`,
    kind: 'runtime_header',
  }));
  const libraries = getOfslNativeLibraryPlan(packagePlan, [`composition:${compositionName}`]);
  const needsStaticRuntime = libraries.some((library) => library.linkage !== 'shared' && !library.units.includes('foundation'));
  const isNetworkComposition = composition.family === 'network' || composition.identity?.family === 'network';
  const networkNativeRuntime = isNetworkComposition ? resolveNetworkNativeRuntime(nativeRoot, platform) : null;
  if (networkNativeRuntime) entries.push(...networkNativeRuntime.entries);
  const contractUnitSet = new Set(composition.contractUnits);
  const publicOwnerUnits = [...new Set((registry.familyValueBindings ?? [])
    .filter((binding) => contractUnitSet.has(binding.consumerUnit) && binding.exposure === 'sdk_only')
    .map((binding) => binding.ownerUnit)
    .filter((ownerUnit) => !contractUnitSet.has(ownerUnit)))]
    .sort();
  for (const ownerUnit of publicOwnerUnits) {
    requireSafeName(ownerUnit);
    const ownerSurface = registry.modules?.[ownerUnit]?.sdkSurface;
    if (typeof ownerSurface !== 'string' || !/^[A-Z][A-Za-z0-9]*$/u.test(ownerSurface)) {
      throw new Error(`SDK composition public owner ${ownerUnit} 缺少 sdkSurface`);
    }
    entries.push(
      {
        from: `dist/cpp_sdk/${ownerUnit}/${ownerSurface}.hpp`,
        to: `${includeRoot}/${ownerSurface}.hpp`,
        kind: 'public_owner_cpp_header',
      },
      {
        from: `dist/cpp_sdk/${ownerUnit}/${ownerSurface}Types.hpp`,
        to: `${includeRoot}/${ownerSurface}Types.hpp`,
        kind: 'public_owner_cpp_header',
      },
      {
        from: `cpp/c_api/ofsn_${ownerUnit}.h`,
        to: `${includeRoot}/ofsn_${ownerUnit}.h`,
        kind: 'public_owner_c_header',
      },
    );
    appendCppSdkHeaderClosure(entries, { rootDir, generatedRoot, moduleName: ownerUnit, sdkSurface: ownerSurface, includeRoot });
  }
  const units = composition.contractUnits.map((moduleName) => {
    requireSafeName(moduleName);
    const sdkSurface = registry.modules?.[moduleName]?.sdkSurface;
    if (typeof sdkSurface !== 'string' || !/^[A-Z][A-Za-z0-9]*$/u.test(sdkSurface)) {
      throw new Error(`SDK composition unit ${moduleName} 缺少 sdkSurface`);
    }
    const sourceFailures = [];
    const sourcePlan = readCppSdkSourceManifest(resolve(generatedRoot, 'cpp_sdk', moduleName), {
      moduleName,
      surface: sdkSurface,
      failures: sourceFailures,
      checkExactSet: true,
    });
    if (!sourcePlan) throw new Error(sourceFailures.join('; '));
    entries.push(
      {
        from: `dist/cpp_sdk/${moduleName}/${sdkSurface}.hpp`,
        to: `${includeRoot}/${sdkSurface}.hpp`,
        kind: 'cpp_header',
      },
      {
        from: `dist/cpp_sdk/${moduleName}/${sdkSurface}Types.hpp`,
        to: `${includeRoot}/${sdkSurface}Types.hpp`,
        kind: 'cpp_header',
      },
      {
        from: `cpp/c_api/ofsn_${moduleName}.h`,
        to: `${includeRoot}/ofsn_${moduleName}.h`,
        kind: 'c_header',
      },
      {
        from: `dist/cpp_sdk/${moduleName}/${sdkSurface}.sources.json`,
        to: `share/OpenFSN/OFSL/manifests/${moduleName}/${sdkSurface}.sources.json`,
        kind: 'cpp_sdk_source_manifest',
      },
    );
    appendCppSdkHeaderClosure(entries, { rootDir, generatedRoot, moduleName, sdkSurface, includeRoot });
    return {
      moduleName,
      sdkSurface,
      sources: [...sourcePlan.sources],
      privateSupport: [...sourcePlan.privateSupport],
    };
  });
  const nativeEntries = [];
  for (const library of libraries) {
    for (const spec of nativeBinaryArtifactSpecs({ unit: library.units[0], library, nativeRoot,
      platform: options.platform ?? process.platform, arch: options.arch ?? process.arch, cppSdkMode: 'none' })) {
      const to = `${spec.deliveryKind}/${platform.directory}/${spec.path.split('/').at(-1)}`;
      const previous = nativeEntries.find((item) => item.to === to);
      if (previous && previous.from !== spec.path) throw new Error(`Native composition 依赖产物名称冲突：${to}`);
      if (!previous) nativeEntries.push({ from: spec.path, to, kind: spec.role });
    }
  }
  for (const unit of units) {
    if (resolveNativeCppSdkMode({ unit: unit.moduleName, family: registry.modules[unit.moduleName].family }) !== 'separate') continue;
    const [library] = getOfslNativeLibraryPlan(packagePlan, [`unit:${unit.moduleName}`]);
    const wrapper = nativeBinaryArtifactSpecs({ unit: unit.moduleName, library, nativeRoot,
      platform: options.platform ?? process.platform, arch: options.arch ?? process.arch, cppSdkMode: 'separate' }).find((item) => item.role === 'cpp-sdk-static-library');
    nativeEntries.push({ from: wrapper.path, to: `lib/${platform.directory}/${wrapper.path.split('/').at(-1)}`, kind: wrapper.role });
  }
  entries.push(...nativeEntries);
  const destinations = new Map();
  for (const entry of entries) {
    const destination = entry.to.toLowerCase();
    const previous = destinations.get(destination);
    if (previous && (previous.from !== entry.from || previous.to !== entry.to)) {
      throw new Error(`SDK composition 公开头或产物目标冲突：${previous.from} / ${entry.from} -> ${entry.to}`);
    }
    if (!previous) destinations.set(destination, entry);
  }
  return {
    compositionName,
    packageName,
    destinationDir: resolve(
      options.deliveryRoot ?? resolve(rootDir, 'dist', 'sdk'),
      'compositions',
      compositionName,
      'cpp',
    ),
    platform: platform.directory,
    publicOwnerUnits,
    units,
    libraries,
    nativeEntries,
    packagePlan,
    needsStaticRuntime,
    networkNativeRuntime,
    entries: [...destinations.values()],
    generatedRoot,
    nativeRoot,
  };
}

function appendCppSdkHeaderClosure(entries, { rootDir, generatedRoot, moduleName, sdkSurface, includeRoot }) {
  for (const header of listCppSdkOwnerHeaderClosure(moduleName, sdkSurface, generatedRoot, rootDir)) {
    entries.push({ from: `dist/cpp_sdk/${moduleName}/${header}`,
      to: `${includeRoot}/${header}`, kind: 'cpp_owner_header' });
  }
}

export function materializeSdkCompositionCpp(options = {}) {
  const rootDir = resolve(options.rootDir ?? repoRoot);
  const plan = resolveSdkCompositionCppDeliveryPlan({ ...options, rootDir });
  validatePlanInputs(rootDir, plan);
  const tempRoot = resolve(rootDir, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const transactionRoot = mkdtempSync(resolve(tempRoot, `${plan.compositionName}-cpp-materialize-`));
  const stagedRoot = resolve(transactionRoot, 'staged');
  const backupRoot = resolve(transactionRoot, 'previous');
  try {
    for (const entry of plan.entries) {
      const source = resolveCompositionInput(rootDir, plan, entry.from);
      const target = resolve(stagedRoot, entry.to);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(source, target);
    }
    writeCmakePackageConfig(stagedRoot, plan);
    writeFileSync(
      resolve(stagedRoot, 'composition.json'),
      `${JSON.stringify({
        name: plan.compositionName,
        packageName: plan.packageName,
        platform: plan.platform,
        contractUnits: plan.units.map((unit) => unit.moduleName),
        publicOwnerUnits: plan.publicOwnerUnits,
        ...(plan.networkNativeRuntime ? {
          sharedNetworkRuntime: {
            target: plan.networkNativeRuntime.target,
            library: plan.networkNativeRuntime.library,
            importLibrary: plan.networkNativeRuntime.importLibrary,
            sha256: plan.networkNativeRuntime.sha256,
            importLibrarySha256: plan.networkNativeRuntime.importLibrarySha256,
          },
        } : {}),
        cppSdkSources: Object.fromEntries(plan.units.map((unit) => [unit.moduleName, {
          manifest: `${unit.sdkSurface}.sources.json`,
          sources: unit.sources,
          privateSupport: unit.privateSupport,
        }])),
      }, null, 2)}\n`,
      'utf8',
    );
    replaceDeliveryRoot(plan.destinationDir, stagedRoot, backupRoot);
  } finally {
    rmSync(transactionRoot, { recursive: true, force: true });
  }
  return plan;
}

function writeCmakePackageConfig(stagedRoot, plan) {
  const packageDirectory = resolve(stagedRoot, 'lib', 'cmake', 'OpenFSNOFSLNetwork');
  mkdirSync(packageDirectory, { recursive: true });

  const networkNativeRuntime = plan.networkNativeRuntime;
  const networkRuntimeTarget = networkNativeRuntime?.target ?? null;
  const networkRuntimeLibrary = networkNativeRuntime?.library ?? null;
  const networkRuntimeImportLibrary = networkNativeRuntime?.importLibrary ?? null;
  const networkRuntimeHash = networkNativeRuntime?.sha256 ?? '';
  const networkRuntimeImportHash = networkNativeRuntime?.importLibrarySha256 ?? '';
  const importValidationLines = networkRuntimeImportLibrary === null ? [] : [
    `set(_ofsl_network_native_runtime_import_file "\${_ofsl_network_root}/lib/${plan.platform}/${networkRuntimeImportLibrary}")`,
    'if(NOT EXISTS "${_ofsl_network_native_runtime_import_file}")',
    '  message(FATAL_ERROR "OFSL Network 共享运行时导入库缺少文件：${_ofsl_network_native_runtime_import_file}")',
    'endif()',
    'file(SHA256 "${_ofsl_network_native_runtime_import_file}" _ofsl_network_native_runtime_actual_import_sha256)',
    'if(NOT _ofsl_network_native_runtime_actual_import_sha256 STREQUAL _ofsl_network_native_runtime_import_sha256)',
    '  message(FATAL_ERROR "OFSL Network 共享运行时导入库 SHA-256 不匹配：${_ofsl_network_native_runtime_import_file}")',
    'endif()',
  ];
  const importTargetPropertyLines = networkRuntimeImportLibrary === null ? [] : [
    `    IMPORTED_IMPLIB "\${_ofsl_network_root}/lib/${plan.platform}/${networkRuntimeImportLibrary}"`,
  ];
  const networkRuntimeLines = networkNativeRuntime === null ? [] : [
    `set(_ofsl_network_native_runtime_file "\${_ofsl_network_root}/lib/${plan.platform}/${networkRuntimeLibrary}")`,
    `set(_ofsl_network_native_runtime_sha256 "${networkRuntimeHash}")`,
    'if(NOT EXISTS "${_ofsl_network_native_runtime_file}")',
    '  message(FATAL_ERROR "OFSL Network 共享运行时缺少文件：${_ofsl_network_native_runtime_file}")',
    'endif()',
    'file(SHA256 "${_ofsl_network_native_runtime_file}" _ofsl_network_native_runtime_actual_sha256)',
    'if(NOT _ofsl_network_native_runtime_actual_sha256 STREQUAL _ofsl_network_native_runtime_sha256)',
    '  message(FATAL_ERROR "OFSL Network 共享运行时 SHA-256 不匹配：${_ofsl_network_native_runtime_file}")',
    'endif()',
    `set(_ofsl_network_native_runtime_import_sha256 "${networkRuntimeImportHash}")`,
    ...importValidationLines,
    `if(TARGET ${networkRuntimeTarget})`,
    `  get_target_property(_ofsl_existing_network_native_runtime_sha256 ${networkRuntimeTarget} OFSL_NETWORK_NATIVE_RUNTIME_SHA256)`,
    `  get_target_property(_ofsl_existing_network_native_runtime_import_sha256 ${networkRuntimeTarget} OFSL_NETWORK_NATIVE_RUNTIME_IMPORT_SHA256)`,
    '  if(NOT _ofsl_existing_network_native_runtime_sha256 STREQUAL _ofsl_network_native_runtime_sha256)',
    `    message(FATAL_ERROR "OFSL Network 共享运行时 target ${networkRuntimeTarget} 动态库 SHA-256 冲突")`,
    '  endif()',
    '  if(NOT _ofsl_existing_network_native_runtime_import_sha256 STREQUAL _ofsl_network_native_runtime_import_sha256)',
    `    message(FATAL_ERROR "OFSL Network 共享运行时 target ${networkRuntimeTarget} 导入库 SHA-256 冲突")`,
    '  endif()',
    'else()',
    `  add_library(${networkRuntimeTarget} SHARED IMPORTED GLOBAL)`,
    `  set_target_properties(${networkRuntimeTarget} PROPERTIES`,
    '    IMPORTED_LOCATION "${_ofsl_network_native_runtime_file}"',
    ...importTargetPropertyLines,
    `    OFSL_NETWORK_NATIVE_RUNTIME_SHA256 "${networkRuntimeHash}"`,
    `    OFSL_NETWORK_NATIVE_RUNTIME_IMPORT_SHA256 "${networkRuntimeImportHash}"`,
    '  )',
    'endif()',
  ];
  const lines = [
    '# 由 OFSL materialize:sdk 生成；组合引用包计划中的真实实现库集合。',
    'get_filename_component(_ofsl_network_root "${CMAKE_CURRENT_LIST_DIR}/../../.." ABSOLUTE)',
    ...networkRuntimeLines,
  ];
  if (plan.needsStaticRuntime) lines.push(
    'if(NOT TARGET ofsl_runtime_static)', '  add_library(ofsl_runtime_static STATIC IMPORTED)',
    '  set_target_properties(ofsl_runtime_static PROPERTIES',
    `    IMPORTED_LOCATION "\${_ofsl_network_root}/lib/${plan.platform}/${plan.platform.startsWith('windows-') ? 'ofsl_runtime.lib' : 'libofsl_runtime.a'}"`,
    '    INTERFACE_LINK_LIBRARIES "$<$<PLATFORM_ID:Windows>:bcrypt>"', '  )', 'endif()');
  const runtimeLinks = networkRuntimeTarget ?? '';
  const unitTargets = [];
  const wrapperLinks = [];
  for (const library of plan.libraries) {
    for (const [kind, target] of Object.entries(library.targets)) {
      const role = kind === 'shared' ? 'shared-library' : 'static-library';
      const asset = plan.nativeEntries.find((item) => item.kind === role && item.from.startsWith('build/native/' + library.id + '/'));
      if (!asset) throw new Error('Native composition 缺少库计划资产：' + target);
      lines.push('if(NOT TARGET ' + target + ')', '  add_library(' + target + ' ' + kind.toUpperCase() + ' IMPORTED)',
        '  set_target_properties(' + target + ' PROPERTIES',
        '    IMPORTED_LOCATION "${_ofsl_network_root}/' + asset.to + '"',
        '    INTERFACE_INCLUDE_DIRECTORIES "${_ofsl_network_root}/include' +
          (plan.platform.startsWith('linux-') && kind === 'shared' && networkNativeRuntime !== null
            ? ';${_ofsl_network_root}/include/OpenFSN/OFSL' : '') + '"',
        '    INTERFACE_LINK_LIBRARIES "' + [kind === 'static' && !library.units.includes('foundation') ? 'ofsl_runtime_static' : null, runtimeLinks].filter(Boolean).join(';') + '"');
      const implib = plan.nativeEntries.find((item) => item.kind === 'import-library' && item.from.startsWith('build/native/' + library.id + '/'));
      if (kind === 'shared' && implib) lines.push('    IMPORTED_IMPLIB "${_ofsl_network_root}/' + implib.to + '"');
      lines.push('  )', 'endif()');
      const consumerTargets = kind === 'shared' ? library.consumerTargets : library.staticConsumerTargets;
      for (const consumerTarget of consumerTargets ?? []) lines.push(
        'if(NOT TARGET ' + consumerTarget + ')', '  add_library(' + consumerTarget + ' ALIAS ' + target + ')', 'endif()');
    }
    unitTargets.push(library.targets.shared ?? library.targets.static);
  }
  for (const unit of plan.units) {
    const wrapper = plan.nativeEntries.find((item) => item.kind === 'cpp-sdk-static-library' && item.from.startsWith('build/native/' + unit.moduleName + '/'));
    if (!wrapper) continue;
    const target = 'ofsl_' + unit.moduleName + '_cpp_sdk_static';
    const library = plan.libraries.find((item) => item.units.includes(unit.moduleName));
    lines.push('if(NOT TARGET ' + target + ')', '  add_library(' + target + ' STATIC IMPORTED)',
      '  set_target_properties(' + target + ' PROPERTIES',
      '    IMPORTED_LOCATION "${_ofsl_network_root}/' + wrapper.to + '"',
      '    INTERFACE_INCLUDE_DIRECTORIES "${_ofsl_network_root}/include"',
      '    INTERFACE_LINK_LIBRARIES "' + (library.targets.shared ?? library.targets.static) + '"', '  )', 'endif()');
    wrapperLinks.push('$<TARGET_FILE:' + target + '>');
  }
  const kinds = ['shared', 'static'].filter((kind) => plan.libraries.every((item) => item.targets[kind]));
  if (kinds.length === 0) kinds.push('native');
  for (const kind of kinds) {
    const members = kind === 'native' ? unitTargets : plan.libraries.map((item) => item.targets[kind]);
    const aggregateTarget = 'ofsl_' + plan.compositionName + '_' + kind;
    if (members.includes(aggregateTarget)) continue;
    lines.push('if(NOT TARGET ' + aggregateTarget + ')', '  add_library(' + aggregateTarget + ' INTERFACE IMPORTED)',
      '  set_target_properties(' + aggregateTarget + ' PROPERTIES INTERFACE_LINK_LIBRARIES "' + [...wrapperLinks, ...members].join(';') + '")', 'endif()');
  }
  const runtimeCopyTargets = [...(networkRuntimeTarget ? [networkRuntimeTarget] : []), ...plan.libraries.map((item) => item.targets.shared).filter(Boolean)];
  if (runtimeCopyTargets.length > 0) {
    const copyFunction = networkRuntimeTarget ? 'ofsl_network_copy_runtime_dll' : `ofsl_${plan.compositionName}_copy_runtime_dll`;
    lines.push(
      `function(${copyFunction} consumer_target)`,
      '  if(NOT TARGET \${consumer_target})',
      '    message(FATAL_ERROR "OFSL Network 共享运行时复制目标不存在：\${consumer_target}")',
      '  endif()',
      '  if(WIN32)',
      '    add_custom_command(TARGET \${consumer_target} POST_BUILD',
      ...runtimeCopyTargets.map((target) => `      COMMAND \${CMAKE_COMMAND} -E copy_if_different "$<TARGET_FILE:${target}>" "$<TARGET_FILE_DIR:\${consumer_target}>"`),
      '      VERBATIM',
      '    )',
      '  endif()',
      'endfunction()',
    );
  }
  lines.push('unset(_ofsl_network_root)');
  lines.push('unset(_ofsl_network_native_runtime_file)');
  lines.push('unset(_ofsl_network_native_runtime_sha256)');
  lines.push('unset(_ofsl_network_native_runtime_actual_sha256)');
  lines.push('unset(_ofsl_network_native_runtime_import_file)');
  lines.push('unset(_ofsl_network_native_runtime_import_sha256)');
  lines.push('unset(_ofsl_network_native_runtime_actual_import_sha256)');
  const configText = `${lines.join('\n')}`.trimEnd();
  writeFileSync(resolve(packageDirectory, 'OpenFSNOFSLNetworkConfig.cmake'), `${configText}\n`, 'utf8');
}

function validatePlanInputs(rootDir, plan) {
  assertPathNotLink(plan.destinationDir, 'composition C++ delivery target', true);
  for (const entry of plan.entries) {
    const source = resolveCompositionInput(rootDir, plan, entry.from);
    if (!existsSync(source)) throw new Error(`composition C++ delivery source missing: ${entry.from}`);
    const stat = lstatSync(source);
    if (stat.isSymbolicLink()) throw new Error(`composition C++ delivery 禁止 Junction/symlink/link：${entry.from}`);
    if (!stat.isFile()) throw new Error(`composition C++ delivery source 必须是普通文件：${entry.from}`);
  }
}

function resolveNetworkNativeRuntime(nativeRoot, platform) {
  const sharedPath = `build/native/network-providers/${platform.networkRuntime.library}`;
  const sharedAbsolutePath = resolve(nativeRoot, 'network-providers', platform.networkRuntime.library);
  if (!existsSync(sharedAbsolutePath)) {
    throw new Error(`Network shared runtime source missing: ${sharedPath}`);
  }
  const importPath = platform.networkRuntime.importLibrary === null
    ? null
    : `build/native/network-providers/${platform.networkRuntime.importLibrary}`;
  const importAbsolutePath = importPath === null ? null : resolve(nativeRoot, 'network-providers', platform.networkRuntime.importLibrary);
  if (importAbsolutePath !== null && !existsSync(importAbsolutePath)) {
    throw new Error(`Network shared runtime importlib source missing: ${importPath}`);
  }
  const entries = [{
    from: sharedPath,
    to: `lib/${platform.directory}/${platform.networkRuntime.library}`,
    kind: 'network_native_runtime_shared_library',
  }];
  if (platform.networkRuntime.importLibrary !== null) {
    entries.push({
      from: `build/native/network-providers/${platform.networkRuntime.importLibrary}`,
      to: `lib/${platform.directory}/${platform.networkRuntime.importLibrary}`,
      kind: 'network_native_runtime_import_library',
    });
  }
  return {
    target: 'ofsl_network_native_runtime',
    library: platform.networkRuntime.library,
    importLibrary: platform.networkRuntime.importLibrary,
    sha256: createHash('sha256').update(readFileSync(sharedAbsolutePath)).digest('hex'),
    importLibrarySha256: importAbsolutePath === null
      ? null
      : createHash('sha256').update(readFileSync(importAbsolutePath)).digest('hex'),
    entries,
  };
}

function resolveCompositionInput(rootDir, plan, relativePath) {
  if (relativePath.startsWith('dist/')) return resolve(plan.generatedRoot, relativePath.slice('dist/'.length));
  if (relativePath.startsWith('build/native/')) return resolve(plan.nativeRoot, relativePath.slice('build/native/'.length));
  return resolve(rootDir, relativePath);
}

function replaceDeliveryRoot(destination, stagedRoot, backupRoot) {
  const hadDestination = existsSync(destination);
  if (hadDestination) renameSync(destination, backupRoot);
  try {
    mkdirSync(dirname(destination), { recursive: true });
    renameSync(stagedRoot, destination);
  } catch (error) {
    rmSync(destination, { recursive: true, force: true });
    if (hadDestination && existsSync(backupRoot)) renameSync(backupRoot, destination);
    throw error;
  }
}

function assertPathNotLink(path, label, allowMissing = false) {
  if (!existsSync(path)) {
    if (allowMissing) return;
    throw new Error(`${label} missing`);
  }
  if (lstatSync(path).isSymbolicLink()) {
    throw new Error(`${label} 禁止 Junction/symlink/link`);
  }
}

function resolveNativeStaticLibraryPlatform(platform, arch) {
  const architecture = arch === 'arm64' ? 'aarch64' : 'x64';
  if (platform === 'win32') {
    return {
      directory: `windows-${architecture}`,
      runtimeLibrary: 'ofsl_runtime.lib',
      networkRuntime: {
        library: 'ofsl_network_native_runtime_v1.dll',
        importLibrary: 'ofsl_network_native_runtime_v1.lib',
      },
      libraryName(moduleName) { return `ofsl_${moduleName}_static.lib`; },
    };
  }
  if (platform === 'linux' || platform === 'darwin') {
    return {
      directory: `${platform === 'darwin' ? 'macos' : 'linux'}-${architecture}`,
      runtimeLibrary: 'libofsl_runtime.a',
      networkRuntime: {
        library: `libofsl_network_native_runtime_v1.${platform === 'darwin' ? 'dylib' : 'so.1'}`,
        importLibrary: null,
      },
      libraryName(moduleName) { return `libofsl_${moduleName}_static.a`; },
    };
  }
  throw new Error(`不支持的 composition C++ materialize 平台：${platform}/${arch}`);
}

function requireSafeName(value) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_]*$/u.test(value)) {
    throw new Error(`非法 SDK composition/module name：${value ?? 'missing'}`);
  }
  return value;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const index = process.argv.findIndex((value) => value === '--composition');
  materializeSdkCompositionCpp({ compositionName: process.argv[index + 1] });
}
