import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { posix, relative, resolve } from 'node:path';
import { repoRoot } from './sdk-packages.mjs';
import {
  listModuleNames,
  loadModulesRegistry,
  resolveModuleBinaryUnit,
  resolveModuleSdkTargetIds,
} from '../generator/load-sdk-targets.mjs';
import { readV2TsSdkRuntimeArtifactPlan } from '../generator/lib/tsSdkRuntimeArtifacts.mjs';
import { readCppSdkSourceManifest } from '../generator/lib/cpp-sdk-sharding.mjs';
import {
  materializedNativeArtifactPaths,
  resolveNativeCppSdkMode,
} from '../native/native-artifact-specs.mjs';
import { expectedOfstdPackageMaterializedPaths, listFoundationTypeScriptArtifacts } from './materialize-ofstd-package.mjs';
import { resolveOfslOutputLayout } from '../lib/ofsl-output-layout.mjs';
import {
  resolveMaterializeDeliverySurface,
  shouldMaterializeNetworkCppComposition,
} from './materialize-selection.mjs';
import { walkDeliveryTree as walk } from './materialize-delivery-scope.mjs';
import { loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { getOfslNativeLibraryPlan } from '../lib/ofsl-package-plan.mjs';
import { ofslCmakeConfigFiles } from './materialize-cmake-config.mjs';
import { permissionCatalogEntries } from './permission-catalog-delivery.mjs';

export function listModuleCppSupportHeaders(moduleName) {
  if (moduleName !== 'language') return [];
  return [
    ...[
      'ofstd_canonical_json.h',
      'ofstd_canonical_json_value.h',
      'ofstd_canonical_json_object_raise.h',
      'ofstd_storage.h',
      'ofstd_utf8.h',
    ].map((header) => ({
      source: `cpp/core/ofstd/${header}`,
      destination: `modules/${moduleName}/cpp/include/${header}`,
    })),
    { source: 'cpp/runtime/ofsn_alloc.h', destination: `modules/${moduleName}/runtime/ofsn_alloc.h` },
  ];
}

export function expectedMaterializedPaths({
  rootDir = repoRoot,
  moduleNames = listModuleNames({ rootDir }),
  compositionName = null,
  profileName = compositionName,
  sourceRoot = rootDir,
  generatedRoot = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: sourceRoot }).paths.generated,
  deliverySurface = 'full',
  deliveryRoot = null,
  packagePlan = null,
  nativeRoot = resolve(resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: sourceRoot }).paths.libraries, 'native'),
} = {}) {
  const resolvedDeliverySurface = resolveMaterializeDeliverySurface(deliverySurface);
  const registry = loadModulesRegistry({ rootDir });
  const ofstdUnits = registry.sdkCompositions?.ofstd?.contractUnits ?? [];
  const foundationProfile = profileName ?? (moduleNames.length === ofstdUnits.length
    && ofstdUnits.every((unit) => moduleNames.includes(unit)) ? 'ofstd' : null);
  packagePlan ??= loadOfslPackagePlan({ rootDir: sourceRoot });
  const paths = [];
  for (const moduleName of moduleNames) {
    const profile = registry.modules?.[moduleName];
    if (!profile?.sdkSurface) throw new Error(`modules.${moduleName}.sdkSurface 缺失`);
    const failures = [];
    const targets = new Set(resolveModuleSdkTargetIds(moduleName, failures, { rootDir }));
    if (failures.length > 0) throw new Error(failures.join('; '));
    const surface = profile.sdkSurface;
    const prefix = `modules/${moduleName}`;
    const catalogs = permissionCatalogEntries({ rootDir: sourceRoot, moduleNames: [moduleName],
      nativeRoot: resolvedDeliverySurface === 'wasm-ts' ? null : nativeRoot, packagePlan });
    for (const { path } of catalogs) {
      if (resolvedDeliverySurface !== 'wasm-ts') {
        paths.push(`${prefix}/c/${path}`);
        if (targets.has('cpp_sdk')) paths.push(`${prefix}/cpp/${path}`);
      }
      if (resolvedDeliverySurface !== 'native-cpp' && targets.has('ts')) paths.push(`${prefix}/ts/${path}`);
      if (resolvedDeliverySurface === 'full' && targets.has('ts')) paths.push(`${prefix}/js/${path}`);
    }
    if (resolvedDeliverySurface !== 'wasm-ts') {
      const cppSdkMode = resolveNativeCppSdkMode({ unit: moduleName, family: profile.family });
      const [library] = getOfslNativeLibraryPlan(packagePlan, [`unit:${moduleName}`]);
      if (moduleName === 'foundation') {
        for (const header of ['ofsn_alloc.h', 'ofsn_abi.h', 'ofsn_authority.h', 'ofsn_context.h', 'ofsn_runtime_debug.h', 'ofsn_policy.h', 'ofsn_runtime.h', 'ofsn_random.h', 'ofsn_security_limits.h', 'ofsn_status.h']) {
          paths.push(`${prefix}/c/include/${header}`);
        }
      } else {
        paths.push(`${prefix}/c/include/ofsn_${moduleName}.h`);
        for (const header of ['ofsn_alloc.h', 'ofsn_authority.h', 'ofsn_context.h', 'ofsn_runtime_debug.h', 'ofsn_policy.h', 'ofsn_random.h', 'ofsn_runtime.h', 'ofsn_security_limits.h', 'ofsn_status.h']) {
          paths.push(`${prefix}/c/include/${header}`);
        }
      }
      if (targets.has('cpp_sdk')) {
        if (moduleName === 'foundation') {
          paths.push(`${prefix}/cpp/include/${surface}.hpp`);
          for (const header of listCppSdkOwnerHeaderClosure(moduleName, surface, generatedRoot, rootDir)) {
            paths.push(`${prefix}/cpp/include/${header}`);
          }
          for (const header of ['ofsn_alloc.h', 'ofsn_abi.h', 'ofsn_authority.h', 'ofsn_context.h', 'ofsn_runtime_debug.h', 'ofsn_policy.h', 'ofsn_runtime.h', 'ofsn_random.h', 'ofsn_security_limits.h', 'ofsn_status.h']) {
            paths.push(`${prefix}/cpp/include/${header}`);
          }
        } else {
          const cppSourcePlan = requireCppSdkSourcePlan(moduleName, surface, sourceRoot, generatedRoot);
          paths.push(`${prefix}/cpp/include/${surface}.hpp`, `${prefix}/cpp/include/${surface}Types.hpp`, `${prefix}/cpp/include/ofsn_${moduleName}.h`);
          for (const ownerHeader of listCppSdkOwnerHeaderClosure(moduleName, surface, generatedRoot, rootDir)) {
            paths.push(`${prefix}/cpp/include/${ownerHeader}`);
          }
          for (const header of ['ofsn_authority.h', 'ofsn_context.h', 'ofsn_runtime_debug.h', 'ofsn_policy.h', 'ofsn_random.h', 'ofsn_runtime.h', 'ofsn_alloc.h', 'ofsn_security_limits.h', 'ofsn_status.h']) {
            paths.push(`${prefix}/cpp/include/${header}`);
          }
          for (const { destination } of listModuleCppSupportHeaders(moduleName)) {
            paths.push(destination);
          }
          for (const artifact of [...cppSourcePlan.sources, ...cppSourcePlan.privateSupport, `${surface}.sources.json`]) {
            paths.push(`${prefix}/cpp/src/${artifact}`);
          }
        }
        paths.push(...materializedNativeArtifactPaths({
          unit: moduleName,
          scope: `${prefix}/cpp`,
          platform: process.platform,
          arch: process.arch,
          cppSdkMode,
          library,
          nativeRoot,
        }));
        if (resolvedDeliverySurface === 'full' && profile.family !== 'network') {
          paths.push(...ofslCmakeConfigFiles.map((file) => `${prefix}/cpp/lib/cmake/OFSL/${file}`));
        }
      }
      paths.push(...materializedNativeArtifactPaths({
        unit: moduleName,
        scope: `${prefix}/c`,
        platform: process.platform,
        arch: process.arch,
        cppSdkMode: 'none',
        library,
        nativeRoot,
      }));
    }
    if (resolvedDeliverySurface === 'native-cpp') continue;
    if (targets.has('ts')) {
      const rootArtifacts = moduleName === 'foundation'
        ? listFoundationTypeScriptArtifacts(generatedRoot, { deliveryRoot, deliverySurface: resolvedDeliverySurface, compositionName: foundationProfile, sourceRoot, packagePlan })
        : [`${surface}.ts`, `${surface}.js`, `${surface}.d.ts`];
      for (const artifact of rootArtifacts) {
        if (isTypeScriptSourceArtifact(artifact)) paths.push(`${prefix}/ts/src/${artifact}`);
        else {
          paths.push(`${prefix}/ts/dist/${artifact}`);
          if (resolvedDeliverySurface === 'full' && !artifact.endsWith('.d.ts')) paths.push(`${prefix}/js/${artifact}`);
        }
      }
      const binaryUnit = resolveModuleBinaryUnit(moduleName, { registry });
      paths.push(
        `${prefix}/ts/package.json`,
        `${prefix}/ts/runtime/package.json`, `${prefix}/ts/dist/${binaryUnit}.wasm`, `${prefix}/ts/dist/${binaryUnit}.wasm.js`,
      );
      if (resolvedDeliverySurface === 'full') paths.push(
        `${prefix}/wasm/${binaryUnit}.wasm`, `${prefix}/wasm/${binaryUnit}.js`, `${prefix}/wasm/exports.cmake`,
        `${prefix}/js/package.json`,
        `${prefix}/js/${binaryUnit}.wasm`, `${prefix}/js/${binaryUnit}.wasm.js`,
      );
      const runtimeDistRoot = resolve(sourceRoot, 'packages', 'ofsl-runtime', 'dist');
      for (const runtimeArtifact of walk(runtimeDistRoot)) {
        paths.push(`${prefix}/ts/runtime/dist/${relative(runtimeDistRoot, runtimeArtifact).replaceAll('\\', '/')}`);
      }
      for (const extension of ['js', 'd.ts']) {
        const sidecar = `${surface}Types.${extension}`;
        if (existsSync(resolve(generatedRoot, 'ts', moduleName, sidecar))) {
          paths.push(`${prefix}/ts/dist/${sidecar}`);
          if (resolvedDeliverySurface === 'full' && extension !== 'd.ts') paths.push(`${prefix}/js/${sidecar}`);
        }
      }
      for (const ownerArtifact of listV2OwnerArtifacts(moduleName, sourceRoot, generatedRoot)) {
        if (isTypeScriptSourceArtifact(ownerArtifact)) {
          paths.push(`${prefix}/ts/src/${ownerArtifact}`);
        } else {
          paths.push(`${prefix}/ts/dist/${ownerArtifact}`);
          if (resolvedDeliverySurface === 'full' && !ownerArtifact.endsWith('.d.ts')) paths.push(`${prefix}/js/${ownerArtifact}`);
        }
      }
      if (deliveryRoot) for (const side of resolvedDeliverySurface === 'full' ? ['ts', 'js'] : ['ts']) {
        const manifestPath = resolve(deliveryRoot, `${prefix}/${side}/package.json`);
        if (!existsSync(manifestPath)) continue;
        const metadata = JSON.parse(readFileSync(manifestPath, 'utf8'));
        const resolver = metadata.exports?.['./assets'];
        if (resolver) {
          const targetsForSide = side === 'ts'
            ? [resolver.types, resolver.default].filter(Boolean)
            : [resolver.default].filter(Boolean);
          for (const target of targetsForSide) {
            const expected = `./${side === 'ts' && (metadata.name !== '@openfsn/ofstd' || resolvedDeliverySurface === 'wasm-ts' || (moduleName === 'foundation' && foundationProfile === 'foundation')) ? 'dist/' : ''}Assets.${target === resolver.types ? 'd.ts' : 'js'}`;
            if (target !== expected) throw new Error(`WASM resolver export 路径不符合物化布局：${moduleName}/${side}`);
            paths.push(`${prefix}/${side}/${target.slice(2)}`);
          }
        }
      }
    }
  }
  if (shouldMaterializeNetworkCppComposition(compositionName, rootDir)
      && resolvedDeliverySurface === 'full') {
    const composition = registry.sdkCompositions?.[compositionName];
    const expectedUnits = composition?.contractUnits;
    if (!Array.isArray(expectedUnits) || expectedUnits.length === 0) {
      throw new Error(`materialize composition 不存在或缺少 contractUnits：${compositionName}`);
    }
    const selected = new Set(moduleNames);
    if (selected.size !== expectedUnits.length || !expectedUnits.every((moduleName) => selected.has(moduleName))) {
      throw new Error(`materialize composition 与模块集合不一致：${compositionName}`);
    }
    paths.push(`compositions/${compositionName}/cpp/composition.json`);
  }
  paths.push(...expectedOfstdPackageMaterializedPaths({
    sourceRoot,
    generatedRoot,
    deliveryRoot,
    profileName: compositionName,
    moduleNames,
    deliverySurface: resolvedDeliverySurface,
  }));
  if (compositionName === 'ofstd' && resolvedDeliverySurface === 'full') {
    paths.push('compositions/ofstd/cpp/lib/cmake/OFSL/OFSLConfig.cmake', 'compositions/ofstd/cpp/lib/cmake/OFSL/OFSLConfigVersion.cmake');
  }
  return [...new Set(paths)].sort();
}

export function requireCppSdkSourcePlan(
  moduleName,
  sdkSurface,
  sourceRoot = repoRoot,
  generatedRoot = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: sourceRoot }).paths.generated,
) {
  const failures = [];
  const plan = readCppSdkSourceManifest(resolve(generatedRoot, 'cpp_sdk', moduleName), {
    moduleName,
    surface: sdkSurface,
    failures,
    checkExactSet: true,
  });
  if (!plan) throw new Error(failures.join('; '));
  return plan;
}

export function listV2OwnerArtifacts(
  moduleName,
  rootDir,
  generatedRoot = resolveOfslOutputLayout({ sourceRoot: rootDir, outputBaseRoot: rootDir }).paths.generated,
) {
  const directory = resolve(generatedRoot, 'ts', moduleName);
  const failures = [];
  const plan = readV2TsSdkRuntimeArtifactPlan(directory, failures);
  if (failures.length > 0) throw new Error(failures.join('\n'));
  return [...new Set(plan?.ownerParts.flatMap((part) => part.artifacts) ?? [])].sort();
}

export function listCppSdkOwnerHeaderClosure(
  moduleName,
  sdkSurface,
  generatedRoot = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: repoRoot }).paths.generated,
  sourceRoot = repoRoot,
) {
  const registry = loadModulesRegistry({ rootDir: sourceRoot });
  return listCppSdkModuleHeaderClosure(moduleName, sdkSurface, generatedRoot, registry, new Set());
}

function listCppSdkModuleHeaderClosure(
  moduleName, sdkSurface, generatedRoot, registry, visitedModules, requiredRootHeader = null,
) {
  if (!/^[a-z][a-z0-9_]*$/u.test(moduleName) || !/^[A-Z][A-Za-z0-9]*$/u.test(sdkSurface)) {
    throw new Error(`C++ SDK public owner 身份非法：${moduleName}/${sdkSurface}`);
  }
  const moduleRoot = resolve(generatedRoot, 'cpp_sdk', moduleName);
  const moduleStat = lstatSync(moduleRoot);
  if (!moduleStat.isDirectory() || moduleStat.isSymbolicLink()) {
    throw new Error(`C++ SDK header 模块目录必须是普通目录：${moduleRoot}`);
  }
  assertCppSdkOwnersDirectory(moduleRoot);
  if (requiredRootHeader !== null) {
    assertCppSdkRootHeader(moduleRoot, requiredRootHeader, moduleName, requiredRootHeader, requiredRootHeader);
  }
  const rootHeader = `${sdkSurface}.hpp`;
  assertCppSdkRootHeader(moduleRoot, rootHeader, moduleName, rootHeader, rootHeader);
  if (visitedModules.has(moduleName)) return [];
  visitedModules.add(moduleName);
  const publicOwners = new Map();
  for (const binding of registry.familyValueBindings ?? []) {
    if (binding.consumerUnit !== moduleName || binding.exposure !== 'sdk_only' || binding.ownerUnit === moduleName) continue;
    const owner = registry.modules?.[binding.ownerUnit];
    if (!owner?.sdkSurface || owner.family !== binding.family || registry.modules[moduleName]?.family !== binding.family) {
      throw new Error(`C++ SDK family public owner 声明无效：${moduleName} -> ${binding.ownerUnit}`);
    }
    const header = `${owner.sdkSurface}Types.hpp`;
    if (publicOwners.has(header) && publicOwners.get(header) !== binding.ownerUnit) {
      throw new Error(`C++ SDK family public owner 头名称冲突：${moduleName}/${header}`);
    }
    publicOwners.set(header, binding.ownerUnit);
  }
  const pending = [rootHeader];
  const visited = new Set();
  const ownerHeaders = new Set();
  while (pending.length > 0) {
    const current = pending.pop();
    if (visited.has(current)) continue;
    visited.add(current);
    const currentPath = resolve(moduleRoot, ...current.split('/'));
    const source = readFileSync(currentPath, 'utf8');
    for (const [, includePath] of source.matchAll(/^\s*#\s*include\s*"([^"]+)"/gmu)) {
      if (includePath.includes('\\') || includePath.includes('\0') || posix.isAbsolute(includePath)
          || /^[A-Za-z]:/u.test(includePath)) {
        throw new Error(`C++ SDK owner header 包含非法相对路径：${moduleName}/${current} -> ${includePath}`);
      }
      let target = posix.normalize(posix.join(posix.dirname(current), includePath));
      if (target === '..' || target.startsWith('../')) {
        throw new Error(`C++ SDK owner header include 越出模块目录：${moduleName}/${current} -> ${includePath}`);
      }
      const parts = target.split('/');
      if (parts.some((part) => part.toLowerCase() === 'owners' && part !== 'owners')) {
        throw new Error(`C++ SDK owners 路径大小写不规范：${moduleName}/${current} -> ${includePath}`);
      }
      if (!target.endsWith('.hpp')) continue;
      // family 公开值类型由注册表中的原 owner 提供，不归入 consumer 的本地头清单。
      if (!includePath.includes('/') && publicOwners.has(includePath)) {
        const ownerUnit = publicOwners.get(includePath);
        listCppSdkModuleHeaderClosure(ownerUnit, registry.modules[ownerUnit].sdkSurface,
          generatedRoot, registry, visitedModules, includePath);
        continue;
      }
      if (parts[0] === 'owners') {
        if (current.startsWith('owners/') && !includePath.includes('/')
            && !hasCppSdkHeader(moduleRoot, target, moduleName, current, includePath, true)) {
          target = includePath;
          assertCppSdkRootHeader(moduleRoot, target, moduleName, current, includePath);
        } else {
          assertCppSdkOwnerHeader(moduleRoot, target, moduleName, current, includePath);
        }
      } else {
        assertCppSdkRootHeader(moduleRoot, target, moduleName, current, includePath);
      }
      if (target !== rootHeader) ownerHeaders.add(target);
      if (!visited.has(target)) pending.push(target);
    }
  }
  return [...ownerHeaders].sort((left, right) => left.localeCompare(right));
}

function assertCppSdkOwnersDirectory(moduleRoot) {
  const ownersRoot = resolve(moduleRoot, 'owners');
  let stat;
  try {
    stat = lstatSync(ownersRoot);
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw error;
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`C++ SDK owners 目录必须是普通目录：${ownersRoot}`);
}

function assertCppSdkOwnerHeader(moduleRoot, ownerPath, moduleName, current, includePath) {
  const segments = ownerPath.split('/');
  if (segments.length < 2 || segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error(`C++ SDK owner header 路径非法：${moduleName}/${current} -> ${includePath}`);
  }
  let path = moduleRoot;
  for (let index = 0; index < segments.length; index += 1) {
    const names = readdirSync(path);
    if (!names.includes(segments[index]) && names.some((name) => name.toLowerCase() === segments[index].toLowerCase())) {
      throw new Error(`C++ SDK owner header 路径大小写不规范：${moduleName}/${ownerPath}`);
    }
    path = resolve(path, segments[index]);
    let stat;
    try {
      stat = lstatSync(path);
    } catch (error) {
      if (error?.code === 'ENOENT') throw new Error(`C++ SDK owner header 缺失：${moduleName}/${current} -> ${ownerPath}`);
      throw error;
    }
    if (stat.isSymbolicLink() || (index < segments.length - 1 && !stat.isDirectory())
        || (index === segments.length - 1 && !stat.isFile())) {
      throw new Error(`C++ SDK owner header 路径含链接或非普通文件：${moduleName}/${ownerPath}`);
    }
  }
  return path;
}

function assertCppSdkRootHeader(moduleRoot, headerPath, moduleName, current, includePath) {
  if (!hasCppSdkHeader(moduleRoot, headerPath, moduleName, current, includePath, false)) {
    throw new Error(`C++ SDK owner header 依赖缺失：${moduleName}/${current} -> ${headerPath}`);
  }
}

function hasCppSdkHeader(moduleRoot, headerPath, moduleName, current, includePath, ownerHeader) {
  const segments = headerPath.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error(`C++ SDK header 路径非法：${moduleName}/${current} -> ${includePath}`);
  }
  let path = moduleRoot;
  for (let index = 0; index < segments.length; index += 1) {
    const names = readdirSync(path);
    if (!names.includes(segments[index])) {
      const insensitiveMatch = names.some((name) => name.toLowerCase() === segments[index].toLowerCase());
      if (insensitiveMatch) throw new Error(`C++ SDK header 路径大小写不规范：${moduleName}/${headerPath}`);
      return false;
    }
    path = resolve(path, segments[index]);
    let stat;
    try {
      stat = lstatSync(path);
    } catch (error) {
      if (error?.code === 'ENOENT') return false;
      throw error;
    }
    if (stat.isSymbolicLink() || (index < segments.length - 1 && !stat.isDirectory())
        || (index === segments.length - 1 && !stat.isFile())) {
      const scope = ownerHeader ? 'owner header' : 'root header';
      throw new Error(`C++ SDK ${scope} 路径含链接或非普通文件：${moduleName}/${headerPath}`);
    }
  }
  return true;
}

export function isTypeScriptSourceArtifact(path) {
  return path.endsWith('.ts') && !path.endsWith('.d.ts');
}
