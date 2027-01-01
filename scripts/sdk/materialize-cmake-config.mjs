// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/native-c-abi-packaging-closure
// 公开 CMake 配置只投影已有包计划与物化资产，不编译 Core。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { loadModulesRegistry } from '../generator/load-sdk-targets.mjs';
import { getOfslNativeLibraryPlan } from '../lib/ofsl-package-plan.mjs';
import {
  nativeBinaryArtifactSpecs,
  networkRuntimeArtifactSpecs,
  requiresSharedNetworkRuntime,
  resolveNativeArtifactTarget,
} from '../native/native-artifact-specs.mjs';
import { assertNativeClosureFile, readNativeStaticLinkClosure } from '../native/native-static-link-closure.mjs';
export const ofslCmakeConfigFiles = ['OFSLConfig.cmake', 'OFSLConfigVersion.cmake', 'OFSLRuntimeDependencies.cmake'];

export function materializeCompositionCmakeConfig({ deliveryRoot, compositionName, packagePlan } = {}) {
  const composition = packagePlan.packages[`composition:${compositionName}`];
  if (!composition?.units?.length) throw new Error(`OFSL CMake 组合身份缺失：${compositionName}`);
  const directory = resolve(deliveryRoot, 'compositions', compositionName, 'cpp/lib/cmake/OFSL');
  const lines = ['# OFSL 组合只引用同一交付树的正式单元配置，不复制 Core。',
    'get_filename_component(_ofsl_composition_delivery_root "${CMAKE_CURRENT_LIST_DIR}/../../../../../.." ABSOLUTE)',
    'set(_ofsl_composition_components "${OFSL_FIND_COMPONENTS}")', 'set(OFSL_FIND_COMPONENTS "")'];
  for (const unit of composition.units) lines.push(`include("\${_ofsl_composition_delivery_root}/modules/${unit}/cpp/lib/cmake/OFSL/OFSLConfig.cmake")`);
  lines.push('set(OFSL_FIND_COMPONENTS "${_ofsl_composition_components}")',
    `set(OFSL_PACKAGE_VERSION "${composition.version}")`, `set(OFSL_SUITE_VERSION "${packagePlan.suiteVersion}")`,
    `set(OFSL_AVAILABLE_COMPONENTS "${compositionName};${composition.units.join(';')}")`,
    `set(OFSL_${compositionName}_FOUND TRUE)`,
    'foreach(_ofsl_component IN LISTS OFSL_FIND_COMPONENTS)', '  if(NOT _ofsl_component IN_LIST OFSL_AVAILABLE_COMPONENTS)',
    '    set(OFSL_FOUND FALSE)', '    set(OFSL_NOT_FOUND_MESSAGE "OFSL 组合不包含请求的组件：${_ofsl_component}")', '    return()', '  endif()', 'endforeach()',
    `if(NOT TARGET OFSL::${compositionName})`, `  add_library(OFSL::${compositionName} INTERFACE IMPORTED)`,
    `  set_target_properties(OFSL::${compositionName} PROPERTIES INTERFACE_LINK_LIBRARIES "${composition.units.map((unit) => `OFSL::${unit}`).join(';')}")`, 'endif()',
    'unset(_ofsl_composition_delivery_root)', 'unset(_ofsl_composition_components)', '');
  mkdirSync(directory, { recursive: true });
  writeFileSync(resolve(directory, 'OFSLConfig.cmake'), lines.join('\n'), 'utf8');
  writeFileSync(resolve(directory, 'OFSLConfigVersion.cmake'), versionConfig(composition.version), 'utf8');
}

export function materializeUnitCmakeConfig({ scopeRoot, unit, packagePlan, registry = null, platform = process.platform, arch = process.arch,
  family = null, sourceRoot = null, libraryScopeRoot = scopeRoot, component = null } = {}) {
  const [library] = getOfslNativeLibraryPlan(packagePlan, [`unit:${unit}`]);
  const identity = packagePlan.packages[`unit:${unit}`];
  const target = resolveNativeArtifactTarget(platform, arch);
  const closure = library.linkage === 'shared' ? null : component?.closure ?? readNativeStaticLinkClosure({
      scopeRoot, deliveryDirectory: target.deliveryDirectory, library,
    });
  const usesSharedNetworkRuntime = requiresSharedNetworkRuntime(unit);
  const crossUnitHeaderOwners = resolveCrossUnitHeaderOwners({ unit, packagePlan, registry, sourceRoot });
  const specs = nativeBinaryArtifactSpecs({ unit, library, platform, arch, family,
    includeNetworkRuntime: false,
    ...(closure ? { staticLinkClosure: closure } : {}) });
  const assets = specs.map((spec) => ({ ...spec,
    relative: component ? `${component.directories[spec.deliveryKind]}/${spec.path.split('/').at(-1)}`
      : `${spec.deliveryKind}/${target.deliveryDirectory}/${spec.path.split('/').at(-1)}` }));
  for (const asset of assets) assertNativeClosureFile(scopeRoot, asset.relative);
  const directory = component ? scopeRoot : resolve(scopeRoot, 'lib/cmake/OFSL');
  const configName = component?.name ?? 'OFSL';
  if (!/^OFSL[A-Za-z0-9]*$/u.test(configName)) throw new Error('OFSL CMake 配置名称非法');
  const includeDirectory = component?.directories.include ?? 'include';
  const lines = [
    '# 由 OFSL 原包计划与物化资产生成；不引用源码或构建缓存。',
    `get_filename_component(_ofsl_prefix "\${CMAKE_CURRENT_LIST_DIR}/${component ? '.' : '../../..'}" ABSOLUTE)`,
    `get_filename_component(_ofsl_library_prefix "\${_ofsl_prefix}/${relative(scopeRoot, libraryScopeRoot).replaceAll('\\', '/') || '.'}" ABSOLUTE)`,
    `set(OFSL_PACKAGE_VERSION "${identity.version}")`,
    `set(OFSL_SUITE_VERSION "${packagePlan.suiteVersion}")`,
    `set(OFSL_AVAILABLE_COMPONENTS "${unit}")`,
    `set(OFSL_${unit}_FOUND TRUE)`,
    ...platformChecks(target),
    `foreach(_ofsl_component IN LISTS ${configName}_FIND_COMPONENTS)`,
    `  if(NOT _ofsl_component STREQUAL "${unit}")`,
    `    set(${configName}_FOUND FALSE)`,
    `    set(${configName}_NOT_FOUND_MESSAGE "OFSL 包不包含请求的组件：\${_ofsl_component}")`,
    '    return()',
    '  endif()',
    'endforeach()',
    'if(NOT DEFINED OFSL_LINKAGE)',
    '  message(FATAL_ERROR "OFSL 必须显式设置 OFSL_LINKAGE=shared 或 static")',
    'endif()',
    `if(NOT OFSL_LINKAGE MATCHES "^(${Object.keys(library.targets).join('|')})$")`,
    `  message(FATAL_ERROR "OFSL 包不支持请求的 linkage：\${OFSL_LINKAGE}；可用：${Object.keys(library.targets).join(',')}")`,
    'endif()',
  ];
  if (sourceRoot && existsSync(resolve(sourceRoot, 'cpp/runtime/ofsn_abi.h'))) {
    const header = readFileSync(resolve(sourceRoot, 'cpp/runtime/ofsn_abi.h'), 'utf8');
    const abi = ['MAJOR', 'MINOR', 'PATCH'].map((part) => header.match(new RegExp(`#define OFSN_ABI_VERSION_${part} (\\d+)`))?.[1]);
    if (abi.every(Boolean)) lines.push(`set(OFSL_C_ABI_VERSION "${abi.join('.')}")`,
      'if(DEFINED OFSL_REQUIRED_C_ABI_VERSION AND NOT OFSL_REQUIRED_C_ABI_VERSION STREQUAL OFSL_C_ABI_VERSION)',
      '  message(FATAL_ERROR "OFSL C ABI 版本不兼容：${OFSL_REQUIRED_C_ABI_VERSION} / ${OFSL_C_ABI_VERSION}")', 'endif()');
  }
  for (const asset of assets) lines.push(
    `if(NOT EXISTS "\${_ofsl_prefix}/${asset.relative}")`,
    `  message(FATAL_ERROR "OFSL Native 资产缺失：\${_ofsl_prefix}/${asset.relative}")`, 'endif()');
  const runtimeShared = assets.find((item) => item.role === 'runtime-shared-library');
  const runtimeImport = assets.find((item) => item.role === 'runtime-import-library');
  if (runtimeShared) {
    lines.push(...sharedNetworkRuntimeTarget(runtimeShared.relative, runtimeImport?.relative ?? null, identity.version));
  } else if (component && usesSharedNetworkRuntime) {
    const runtimeVersion = identity.dependencies['support:network-runtime']?.version
      ?? packagePlan.packages['support:network-runtime']?.version;
    if (!runtimeVersion) {
      throw new Error(`OFSL ${unit} 缺少 support:network-runtime 依赖版本`);
    }
    lines.push(
      'include(CMakeFindDependencyMacro)',
      `set(_ofsl_network_runtime_version "${runtimeVersion}")`,
      'if(TARGET ofsl_network_native_runtime)',
      '  get_target_property(_ofsl_existing_net_rt_version ofsl_network_native_runtime OFSL_PACKAGE_VERSION)',
      '  if(NOT _ofsl_existing_net_rt_version STREQUAL "${_ofsl_network_runtime_version}")',
      '    message(FATAL_ERROR "OFSL Network 共享运行库版本冲突：${_ofsl_existing_net_rt_version} / ${_ofsl_network_runtime_version}")',
      '  endif()',
      '  unset(_ofsl_existing_net_rt_version)',
      'endif()',
      'find_dependency(OFSLNetworkRuntime ${_ofsl_network_runtime_version} EXACT CONFIG',
      '  HINTS "${_ofsl_prefix}/../ofsl-network-runtime")',
      'if(EXISTS "${_ofsl_prefix}/../ofsl-network-runtime/OFSLNetworkRuntimeConfig.cmake")',
      '  get_filename_component(_ofsl_sibling_net_rt_dir "${_ofsl_prefix}/../ofsl-network-runtime" ABSOLUTE)',
      '  if(DEFINED OFSLNetworkRuntime_DIR AND NOT "${OFSLNetworkRuntime_DIR}" STREQUAL "${_ofsl_sibling_net_rt_dir}")',
      '    include("${_ofsl_sibling_net_rt_dir}/OFSLNetworkRuntimeConfig.cmake")',
      '  endif()',
      '  unset(_ofsl_sibling_net_rt_dir)',
      'endif()',
      `set(OFSL_PACKAGE_VERSION "${identity.version}")`,
      `set(OFSL_SUITE_VERSION "${packagePlan.suiteVersion}")`,
      'unset(_ofsl_network_runtime_version)',
    );
  }
  if (crossUnitHeaderOwners.length > 0) {
    // WHY：嵌套 find_dependency/include 会覆写并 unset 同名 _ofsl_prefix/_ofsl_library_prefix，必须按单元作用域保存恢复。
    const savedPrefix = `_ofsl_saved_${unit}_prefix`;
    const savedLibraryPrefix = `_ofsl_saved_${unit}_library_prefix`;
    lines.push(
      `set(${savedPrefix} "\${_ofsl_prefix}")`,
      `set(${savedLibraryPrefix} "\${_ofsl_library_prefix}")`,
    );
    if (component) lines.push('include(CMakeFindDependencyMacro)');
    for (const owner of crossUnitHeaderOwners) {
      if (component) {
        const versionVar = `_ofsl_${owner.unit}_version`;
        const siblingDirVar = `_ofsl_sibling_${owner.unit}_dir`;
        lines.push(
          `set(${versionVar} "${owner.version}")`,
          `find_dependency(${owner.configName} \${${versionVar}} EXACT CONFIG`,
          `  HINTS "\${_ofsl_prefix}/../${owner.packageDirName}")`,
          `set(_ofsl_prefix "\${${savedPrefix}}")`,
          `set(_ofsl_library_prefix "\${${savedLibraryPrefix}}")`,
          `if(EXISTS "\${_ofsl_prefix}/../${owner.packageDirName}/${owner.configName}Config.cmake")`,
          `  get_filename_component(${siblingDirVar} "\${_ofsl_prefix}/../${owner.packageDirName}" ABSOLUTE)`,
          `  if(DEFINED ${owner.configName}_DIR AND NOT "\${${owner.configName}_DIR}" STREQUAL "\${${siblingDirVar}}")`,
          `    include("\${${siblingDirVar}}/${owner.configName}Config.cmake")`,
          '  endif()',
          `  unset(${siblingDirVar})`,
          'endif()',
          `set(_ofsl_prefix "\${${savedPrefix}}")`,
          `set(_ofsl_library_prefix "\${${savedLibraryPrefix}}")`,
          `set(OFSL_PACKAGE_VERSION "${identity.version}")`,
          `set(OFSL_SUITE_VERSION "${packagePlan.suiteVersion}")`,
          `set(OFSL_AVAILABLE_COMPONENTS "${unit}")`,
          `unset(${versionVar})`,
        );
      } else {
        lines.push(
          `include("\${_ofsl_prefix}/../../${owner.unit}/cpp/lib/cmake/OFSL/OFSLConfig.cmake")`,
          `set(_ofsl_prefix "\${${savedPrefix}}")`,
          `set(_ofsl_library_prefix "\${${savedLibraryPrefix}}")`,
          `set(OFSL_PACKAGE_VERSION "${identity.version}")`,
          `set(OFSL_SUITE_VERSION "${packagePlan.suiteVersion}")`,
          `set(OFSL_AVAILABLE_COMPONENTS "${unit}")`,
        );
      }
    }
    lines.push(`unset(${savedPrefix})`, `unset(${savedLibraryPrefix})`);
  }
  for (const [kind, name] of Object.entries(library.targets)) {
    const asset = assets.find((item) => item.role === `${kind}-library`);
    const implib = kind === 'shared' ? assets.find((item) => item.role === 'import-library') : null;
    const links = [];
    if (kind === 'shared' && (runtimeShared || (Boolean(component) && usesSharedNetworkRuntime))) links.push('ofsl_network_native_runtime');
    if (kind === 'static') for (const dependency of assets.filter((item) => item.role === 'dependency-static-library')) {
      const dependencyTarget = `${name}_dependency_${links.length}`;
      lines.push(...importTarget(dependencyTarget, 'STATIC', dependency.relative, identity.version, { prefix: '_ofsl_library_prefix', includeDirectory }));
      links.push(dependencyTarget);
    }
    if (kind === 'static') links.push(...closure.systemLibraries);
    lines.push(...importTarget(name, kind.toUpperCase(), asset.relative, identity.version, { implib: implib?.relative, links, prefix: '_ofsl_library_prefix', includeDirectory }));
    for (const alias of (kind === 'shared' ? library.consumerTargets : library.staticConsumerTargets) ?? []) {
      lines.push(`if(NOT TARGET ${alias})`, `  add_library(${alias} ALIAS ${name})`, 'endif()');
    }
  }
  const backend = `ofsl_${unit}_selected_native`;
  lines.push(`if(NOT TARGET ${backend})`, `  add_library(${backend} INTERFACE IMPORTED)`,
    `  set_property(TARGET ${backend} PROPERTY INTERFACE_LINK_LIBRARIES "${Object.entries(library.targets).map(([kind, name]) => `$<$<STREQUAL:\${OFSL_LINKAGE},${kind}>:${name}>`).join(';')}")`, 'endif()');
  const publicLinks = [backend, ...crossUnitHeaderOwners.map((owner) => `OFSL::${owner.unit}`)];
  lines.push(`if(TARGET OFSL::${unit})`,
    `  get_target_property(_ofsl_existing_version OFSL::${unit} OFSL_PACKAGE_VERSION)`,
    `  get_target_property(_ofsl_existing_prefix OFSL::${unit} OFSL_PACKAGE_PREFIX)`,
    `  get_target_property(_ofsl_existing_linkage OFSL::${unit} OFSL_PACKAGE_LINKAGE)`,
    '  if(NOT _ofsl_existing_linkage STREQUAL OFSL_LINKAGE)',
    `    message(FATAL_ERROR "OFSL ${unit} linkage 冲突：\${_ofsl_existing_linkage} / \${OFSL_LINKAGE}")`, '  endif()',
    `  if(NOT _ofsl_existing_version STREQUAL "${identity.version}" OR NOT _ofsl_existing_prefix STREQUAL _ofsl_prefix)`,
    `    message(FATAL_ERROR "OFSL ${unit} target 包身份冲突")`, '  endif()', 'else()',
    `  add_library(OFSL::${unit} INTERFACE IMPORTED)`,
    `  set_target_properties(OFSL::${unit} PROPERTIES INTERFACE_LINK_LIBRARIES "${publicLinks.join(';')}"`,
    '    INTERFACE_COMPILE_OPTIONS "$<$<COMPILE_LANG_AND_ID:C,MSVC>:/utf-8>;$<$<COMPILE_LANG_AND_ID:CXX,MSVC>:/utf-8>"',
    `    INTERFACE_INCLUDE_DIRECTORIES "\${_ofsl_prefix}/${includeDirectory}" OFSL_PACKAGE_VERSION "${identity.version}" OFSL_PACKAGE_PREFIX "\${_ofsl_prefix}" OFSL_PACKAGE_LINKAGE "\${OFSL_LINKAGE}")`, 'endif()',
    ...runtimeCopyFunction(), 'unset(_ofsl_prefix)', 'unset(_ofsl_library_prefix)');
  mkdirSync(directory, { recursive: true });
  writeFileSync(resolve(directory, `${configName}Config.cmake`), `${lines.join('\n')}\n`, 'utf8');
  writeFileSync(resolve(directory, `${configName}ConfigVersion.cmake`), versionConfig(identity.version), 'utf8');
  writeFileSync(resolve(directory, 'OFSLRuntimeDependencies.cmake'), runtimeCopyScript(), 'utf8');
  return component ? [`${configName}Config.cmake`, `${configName}ConfigVersion.cmake`, 'OFSLRuntimeDependencies.cmake']
    : ofslCmakeConfigFiles.map((file) => `lib/cmake/OFSL/${file}`);
}

export function materializeNetworkRuntimeCmakeConfig({
  scopeRoot,
  packagePlan,
  platform = process.platform,
  arch = process.arch,
  directories = { bin: 'bin', lib: 'lib', include: 'include' },
} = {}) {
  const identity = packagePlan.packages['support:network-runtime'];
  if (!identity) throw new Error('OFSL CMake 缺少 support:network-runtime 包身份');
  const target = resolveNativeArtifactTarget(platform, arch);
  const specs = networkRuntimeArtifactSpecs({ platform, arch });
  const assets = specs.map((spec) => ({
    ...spec,
    relative: `${directories[spec.deliveryKind]}/${spec.path.split('/').at(-1)}`,
  }));
  for (const asset of assets) assertNativeClosureFile(scopeRoot, asset.relative);
  const runtimeShared = assets.find((item) => item.role === 'runtime-shared-library');
  const runtimeImport = assets.find((item) => item.role === 'runtime-import-library');
  if (!runtimeShared) throw new Error('OFSL Network runtime CMake 缺少共享运行库资产');
  const lines = [
    '# 由 OFSL 原包计划与物化资产生成；定义独立共享 Network runtime GLOBAL 目标与别名。',
    'get_filename_component(_ofsl_net_rt_prefix "${CMAKE_CURRENT_LIST_DIR}" ABSOLUTE)',
    `set(OFSL_PACKAGE_VERSION "${identity.version}")`,
    `set(OFSL_SUITE_VERSION "${packagePlan.suiteVersion}")`,
    'set(OFSLNetworkRuntime_FOUND TRUE)',
    ...platformChecks(target),
    ...assets.flatMap((asset) => [
      `if(NOT EXISTS "\${_ofsl_net_rt_prefix}/${asset.relative}")`,
      `  message(FATAL_ERROR "OFSL Native 资产缺失：\${_ofsl_net_rt_prefix}/${asset.relative}")`,
      'endif()',
    ]),
    ...sharedNetworkRuntimeTarget(runtimeShared.relative, runtimeImport?.relative ?? null, identity.version, runtimeShared.soname ?? null, '_ofsl_net_rt_prefix'),
    'if(NOT TARGET OFSL::network_runtime)',
    '  add_library(OFSL::network_runtime ALIAS ofsl_network_native_runtime)',
    'endif()',
    'unset(_ofsl_net_rt_prefix)',
  ];
  mkdirSync(scopeRoot, { recursive: true });
  writeFileSync(resolve(scopeRoot, 'OFSLNetworkRuntimeConfig.cmake'), `${lines.join('\n')}\n`, 'utf8');
  writeFileSync(resolve(scopeRoot, 'OFSLNetworkRuntimeConfigVersion.cmake'), versionConfig(identity.version), 'utf8');
  return ['OFSLNetworkRuntimeConfig.cmake', 'OFSLNetworkRuntimeConfigVersion.cmake'];
}

// 将组合名称（支持 snake_case，如 app_shell / secret_store）规范化为合法 CMake 配置名（OFSLAppShell）。
export function formatCompositionCmakeConfigName(compositionName) {
  const pascal = String(compositionName ?? '')
    .split(/[_-]+/u)
    .filter(Boolean)
    .map((part) => `${part[0].toUpperCase()}${part.slice(1)}`)
    .join('');
  return `OFSL${pascal}`;
}

export function materializeCompactCompositionCmakeConfig({ scopeRoot, compositionName, packagePlan, units, configNames }) {
  const identity = packagePlan.packages[`composition:${compositionName}`];
  if (!identity || JSON.stringify(identity.units) !== JSON.stringify(units) || configNames.length !== units.length) {
    throw new Error('OFSL 组件组合 CMake 身份或单元不一致');
  }
  const name = formatCompositionCmakeConfigName(compositionName);
  if (!/^OFSL[A-Za-z0-9]*$/u.test(name) || configNames.some((item) => !/^OFSL[A-Za-z0-9]*$/u.test(item))) {
    throw new Error('OFSL 组合 CMake 配置名称非法');
  }
  const otherUnits = units.filter((unit) => unit !== compositionName);
  const memberTargets = otherUnits.map((unit) => `OFSL::${unit}`);
  const lines = ['# 组合引用同包内的单元配置。',
    ...configNames.map((item) => `include("\${CMAKE_CURRENT_LIST_DIR}/${item}Config.cmake")`),
    `set(OFSL_PACKAGE_VERSION "${identity.version}")`,
    `set(OFSL_AVAILABLE_COMPONENTS "${[...new Set([compositionName, ...units])].join(';')}")`,
    `foreach(_ofsl_component IN LISTS ${name}_FIND_COMPONENTS)`,
    '  if(NOT _ofsl_component IN_LIST OFSL_AVAILABLE_COMPONENTS)',
    `    set(${name}_FOUND FALSE)`,
    `    set(${name}_NOT_FOUND_MESSAGE "OFSL 组合不包含请求的组件：\${_ofsl_component}")`,
    '    return()', '  endif()', 'endforeach()',
    `if(NOT TARGET OFSL::${compositionName})`, `  add_library(OFSL::${compositionName} INTERFACE IMPORTED)`,
    ...(memberTargets.length > 0
      ? [`  set_target_properties(OFSL::${compositionName} PROPERTIES INTERFACE_LINK_LIBRARIES "${memberTargets.join(';')}")`]
      : []),
    ...(memberTargets.length > 0 && units.includes(compositionName)
      ? [
        'else()',
        `  get_target_property(_ofsl_existing_links OFSL::${compositionName} INTERFACE_LINK_LIBRARIES)`,
        '  if(NOT _ofsl_existing_links)',
        '    set(_ofsl_existing_links "")',
        '  endif()',
        `  foreach(_ofsl_member IN ITEMS ${memberTargets.join(' ')})`,
        '    if(NOT _ofsl_member IN_LIST _ofsl_existing_links)',
        `      set_property(TARGET OFSL::${compositionName} APPEND PROPERTY INTERFACE_LINK_LIBRARIES "\${_ofsl_member}")`,
        '      list(APPEND _ofsl_existing_links "${_ofsl_member}")',
        '    endif()',
        '  endforeach()',
        '  unset(_ofsl_existing_links)',
      ]
      : []),
    'endif()', ''];
  writeFileSync(resolve(scopeRoot, `${name}Config.cmake`), lines.join('\n'), { encoding: 'utf8', flag: 'wx' });
  writeFileSync(resolve(scopeRoot, `${name}ConfigVersion.cmake`), versionConfig(identity.version), { encoding: 'utf8', flag: 'wx' });
  return `${name}Config.cmake`;
}

function resolveCrossUnitHeaderOwners({ unit, packagePlan, registry, sourceRoot }) {
  const resolvedRegistry = registry ?? loadModulesRegistry(sourceRoot ? { rootDir: sourceRoot } : {});
  const identity = packagePlan.packages[`unit:${unit}`];
  const ownerUnits = [...new Set((resolvedRegistry?.familyValueBindings ?? [])
    .filter((binding) => binding.consumerUnit === unit && binding.exposure === 'sdk_only' && binding.ownerUnit !== unit)
    .map((binding) => binding.ownerUnit))]
    .sort();
  return ownerUnits.map((ownerUnit) => {
    const ownerModule = resolvedRegistry?.modules?.[ownerUnit];
    const ownerSurface = ownerModule?.sdkSurface;
    if (typeof ownerSurface !== 'string' || !/^[A-Z][A-Za-z0-9]*$/u.test(ownerSurface)) {
      throw new Error(`OFSL CMake 跨单元头文件 owner 缺少合法 sdkSurface：${unit} -> ${ownerUnit}`);
    }
    const ownerIdentity = packagePlan.packages[`unit:${ownerUnit}`];
    if (!ownerIdentity?.name) {
      throw new Error(`OFSL CMake 跨单元头文件 owner 缺少发布包身份：${unit} -> ${ownerUnit}`);
    }
    const version = identity?.dependencies?.[`unit:${ownerUnit}`]?.version ?? ownerIdentity.version;
    if (!version) {
      throw new Error(`OFSL CMake 跨单元头文件 owner 缺少版本：${unit} -> ${ownerUnit}`);
    }
    const packageDirName = ownerIdentity.name.split('/').at(-1);
    const configName = `OFSL${ownerSurface}`;
    if (!/^OFSL[A-Za-z0-9]*$/u.test(configName)) {
      throw new Error(`OFSL CMake 跨单元头文件 owner 配置名非法：${configName}`);
    }
    return { unit: ownerUnit, configName, packageDirName, version };
  });
}

function platformChecks(target) {
  const system = { win32: 'Windows', linux: 'Linux', darwin: 'Darwin' }[target.platform];
  const processor = target.arch === 'x64' ? '^(AMD64|amd64|x86_64|x64)$' : '^(ARM64|arm64|aarch64)$';
  return [`if(NOT CMAKE_SYSTEM_NAME STREQUAL "${system}")`,
    `  message(FATAL_ERROR "OFSL 平台不兼容：\${CMAKE_SYSTEM_NAME} / ${system}")`, 'endif()',
    `if(NOT CMAKE_SYSTEM_PROCESSOR MATCHES "${processor}")`,
    `  message(FATAL_ERROR "OFSL 架构不兼容：\${CMAKE_SYSTEM_PROCESSOR} / ${target.arch}")`, 'endif()',
    'if(DEFINED CMAKE_SIZEOF_VOID_P AND NOT CMAKE_SIZEOF_VOID_P EQUAL 8)',
    '  message(FATAL_ERROR "OFSL 指针架构不兼容：需要 64 位")', 'endif()'];
}

function sharedNetworkRuntimeTarget(sharedPath, implibPath, version, soname = null, prefixVar = '_ofsl_library_prefix') {
  // WHY：多个消费方子目录可能分别触发 find_package，须声明为 GLOBAL 目标并按版本与动态库/导入库 SHA-256 严格一致复用。
  const implibChecks = implibPath ? [
    '  get_target_property(_ofsl_existing_net_rt_implib ofsl_network_native_runtime IMPORTED_IMPLIB)',
    '  if(NOT _ofsl_existing_net_rt_implib OR NOT EXISTS "${_ofsl_existing_net_rt_implib}")',
    '    message(FATAL_ERROR "OFSL Network 共享运行库导入库缺失：ofsl_network_native_runtime")',
    '  endif()',
    '  file(SHA256 "${_ofsl_existing_net_rt_implib}" _ofsl_existing_net_rt_implib_sha256)',
    `  file(SHA256 "\${${prefixVar}}/${implibPath}" _ofsl_current_net_rt_implib_sha256)`,
    '  if(NOT _ofsl_existing_net_rt_implib_sha256 STREQUAL _ofsl_current_net_rt_implib_sha256)',
    '    message(FATAL_ERROR "OFSL Network 共享运行库导入库内容不一致：ofsl_network_native_runtime")',
    '  endif()',
    '  unset(_ofsl_existing_net_rt_implib)',
    '  unset(_ofsl_existing_net_rt_implib_sha256)',
    '  unset(_ofsl_current_net_rt_implib_sha256)',
  ] : [];
  return [
    'if(TARGET ofsl_network_native_runtime)',
    '  get_target_property(_ofsl_existing_net_rt_version ofsl_network_native_runtime OFSL_PACKAGE_VERSION)',
    '  get_target_property(_ofsl_existing_net_rt_file ofsl_network_native_runtime IMPORTED_LOCATION)',
    `  if(NOT _ofsl_existing_net_rt_version STREQUAL "${version}")`,
    `    message(FATAL_ERROR "OFSL Network 共享运行库版本冲突：\${_ofsl_existing_net_rt_version} / ${version}")`,
    '  endif()',
    '  file(SHA256 "${_ofsl_existing_net_rt_file}" _ofsl_existing_net_rt_sha256)',
    `  file(SHA256 "\${${prefixVar}}/${sharedPath}" _ofsl_current_net_rt_sha256)`,
    '  if(NOT _ofsl_existing_net_rt_sha256 STREQUAL _ofsl_current_net_rt_sha256)',
    '    message(FATAL_ERROR "OFSL Network 共享运行库内容不一致：ofsl_network_native_runtime")',
    '  endif()',
    ...implibChecks,
    '  unset(_ofsl_existing_net_rt_version)',
    '  unset(_ofsl_existing_net_rt_file)',
    '  unset(_ofsl_existing_net_rt_sha256)',
    '  unset(_ofsl_current_net_rt_sha256)',
    'else()',
    '  add_library(ofsl_network_native_runtime SHARED IMPORTED GLOBAL)',
    '  set_target_properties(ofsl_network_native_runtime PROPERTIES',
    `    IMPORTED_LOCATION "\${${prefixVar}}/${sharedPath}"`,
    ...(implibPath ? [`    IMPORTED_IMPLIB "\${${prefixVar}}/${implibPath}"`] : []),
    ...(soname ? [`    IMPORTED_SONAME "${soname}"`] : []),
    `    OFSL_PACKAGE_VERSION "${version}"`,
    '  )',
    'endif()',
  ];
}

function importTarget(name, kind, path, version, { implib = null, links = [], prefix = '_ofsl_prefix', includeDirectory = 'include' } = {}) {
  return [`if(TARGET ${name})`, `  get_target_property(_ofsl_existing_file ${name} IMPORTED_LOCATION)`,
    `  if(NOT _ofsl_existing_file STREQUAL "\${${prefix}}/${path}")`,
    `    message(FATAL_ERROR "OFSL Native target 路径冲突：${name}")`, '  endif()', 'else()',
    `  add_library(${name} ${kind} IMPORTED)`, `  set_target_properties(${name} PROPERTIES`,
    `    IMPORTED_LOCATION "\${${prefix}}/${path}"`,
    ...(implib ? [`    IMPORTED_IMPLIB "\${${prefix}}/${implib}"`] : []),
    `    OFSL_PACKAGE_VERSION "${version}"`,
    `    INTERFACE_INCLUDE_DIRECTORIES "\${_ofsl_prefix}/${includeDirectory}"`,
    `    INTERFACE_LINK_LIBRARIES "${links.join(';')}"`, '  )', 'endif()'];
}

function runtimeCopyFunction() {
  return ['if(NOT COMMAND ofsl_copy_runtime_dependencies)', '  function(ofsl_copy_runtime_dependencies consumer_target)',
    '    if(NOT TARGET ${consumer_target})', '      message(FATAL_ERROR "OFSL 运行库复制目标不存在：${consumer_target}")', '    endif()',
    '    if(WIN32)',
    '      get_property(_ofsl_runtime_copy_registered TARGET ${consumer_target} PROPERTY OFSL_RUNTIME_COPY_REGISTERED)',
    '      if(_ofsl_runtime_copy_registered)', '        return()', '      endif()',
    '      set(_ofsl_runtime_list "${CMAKE_CURRENT_BINARY_DIR}/CMakeFiles/ofsl-runtime-${consumer_target}-$<CONFIG>.txt")',
    '      file(GENERATE OUTPUT "${_ofsl_runtime_list}"',
    '        CONTENT "$<JOIN:$<TARGET_RUNTIME_DLLS:${consumer_target}>,\\n>\\n" TARGET ${consumer_target})',
    '      add_custom_command(TARGET ${consumer_target} POST_BUILD',
    '        COMMAND ${CMAKE_COMMAND} "-DOFSL_RUNTIME_LIST=${_ofsl_runtime_list}"',
    '          "-DOFSL_RUNTIME_DEST=$<TARGET_FILE_DIR:${consumer_target}>" -P "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/OFSLRuntimeDependencies.cmake"',
    '        VERBATIM)',
    '      set_property(TARGET ${consumer_target} PROPERTY OFSL_RUNTIME_COPY_REGISTERED TRUE)',
    '    endif()', '  endfunction()', 'endif()'];
}

function runtimeCopyScript() {
  return ['# DLL 路径通过文件传递，避免多层命令解释器解析清单分隔符。',
    'file(STRINGS "${OFSL_RUNTIME_LIST}" _ofsl_runtime_files ENCODING UTF-8)',
    'foreach(_ofsl_runtime_file IN LISTS _ofsl_runtime_files)', '  get_filename_component(_ofsl_runtime_name "${_ofsl_runtime_file}" NAME)',
    '  file(COPY_FILE "${_ofsl_runtime_file}" "${OFSL_RUNTIME_DEST}/${_ofsl_runtime_name}" ONLY_IF_DIFFERENT)', 'endforeach()', ''].join('\n');
}

function versionConfig(version) {
  return [`set(PACKAGE_VERSION "${version}")`, 'set(PACKAGE_VERSION_COMPATIBLE FALSE)',
    'if(PACKAGE_FIND_VERSION STREQUAL PACKAGE_VERSION)', '  set(PACKAGE_VERSION_EXACT TRUE)',
    '  set(PACKAGE_VERSION_COMPATIBLE TRUE)', 'endif()', ''].join('\n');
}
