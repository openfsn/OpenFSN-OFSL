// fresh/offline Native consumer 的平台、预编译库和 CMake 计划；不包含运行或 receipt 编排。
import { resolve } from 'node:path';

import { resolveModuleSdkSurface } from '../../../scripts/generator/load-sdk-targets.mjs';
import { NATIVE_RELEASE_PLATFORMS, resolveNativeArtifactTarget } from '../../../scripts/native/native-artifact-specs.mjs';
import { loadOfslPackagePlan } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { buildNativeLibraryConsumerPlan, nativeConsumerArtifactPath, buildNativeConsumerTargetCMake } from '../../../scripts/native/native-library-consumer-plan.mjs';
import { NATIVE_CONSUMER_MSVC_RUNTIME_LIBRARY } from './native-consumer-toolchain.mjs';

export function buildNativeConsumerUnitPlans({ deliveryRoot, units = [], platform, rootDir, packagePlan,
  staticLinkClosures = {}, native = nativePlatformSpec(platform) } = {}) {
  if (!native) throw new Error(`不支持的 native consumer 平台：${platform}`);
  packagePlan ??= loadOfslPackagePlan({ rootDir });
  return units.map((unit) => {
    const surface = resolveModuleSdkSurface(unit, [], { rootDir });
    const cppBase = `modules/${unit}/cpp`;
    const consumer = buildNativeLibraryConsumerPlan({ unit, packagePlan, platform: native.platform, arch: native.arch,
      scopeRoot: resolve(deliveryRoot, cppBase), staticLinkClosure: staticLinkClosures[unit] });
    // WHY：Foundation 的 C++ surface 只有 header，沿用 cpp scope 的公开 C ABI 资产；普通模块分别消费 c/cpp scope。
    const cBase = unit === 'foundation' ? cppBase : `modules/${unit}/c`;
    const cppPath = (spec) => spec ? nativeConsumerArtifactPath(resolve(deliveryRoot, cppBase), spec) : null;
    const cPath = (spec) => spec ? nativeConsumerArtifactPath(resolve(deliveryRoot, cBase), spec) : null;
    const cppCAbiLibrary = cppPath(consumer.linkArtifact);
    const cAbiLibrary = cPath(consumer.linkArtifact);
    const cppSdkStaticLibrary = cppPath(consumer.wrapperArtifact);
    const cppDynamic = cppPath(consumer.runtimeArtifact);
    const cDynamic = cPath(consumer.runtimeArtifact);
    const cppDependencies = [...consumer.dependencyArtifacts.map(cppPath), ...consumer.systemLibraries];
    const cDependencies = [...consumer.dependencyArtifacts.map(cPath), ...consumer.systemLibraries];
    const requiredArtifacts = [
      ...consumer.artifacts.map((spec) => ({ label: `cpp_sdk ${spec.role}`, path: cppPath(spec) })),
      ...consumer.artifacts.filter((spec) => spec.role !== 'cpp-sdk-static-library')
        .map((spec) => ({ label: `C ABI ${spec.role}`, path: cPath(spec) })),
    ];
    return {
      unit,
      surface,
      cppIncludeDirs: [resolve(deliveryRoot, cppBase, 'include'), resolve(deliveryRoot, cBase, 'include')],
      cIncludeDirs: [resolve(deliveryRoot, cBase, 'include')],
      cppCAbiLibrary,
      cAbiLibrary,
      cppSdkStaticLibrary,
      cppDynamic,
      cDynamic,
      cppDependencies,
      cDependencies,
      library: consumer.library,
      requiredArtifacts,
    };
  });
}

export function buildNativeConsumerCMake({ unitPlans = [] } = {}) {
  const cppTargets = unitPlans.map((item) => buildNativeConsumerTargetCMake({
    target: `ofsl_cpp_consumer_${item.unit}`,
    source: item.cppSource ?? `native-consumer/${item.unit}.cpp`,
    includeDirs: item.cppIncludeDirs,
    linkLibraries: [item.cppSdkStaticLibrary, item.cppCAbiLibrary, ...(item.cppDependencies ?? [])],
    dynamic: item.cppDynamic,
  }));
  const cTargets = unitPlans.map((item) => buildNativeConsumerTargetCMake({
    target: `ofsl_c_consumer_${item.unit}`,
    source: item.cSource ?? `native-consumer/${item.unit}.c`,
    includeDirs: item.cIncludeDirs,
    linkLibraries: [item.cAbiLibrary, ...(item.cDependencies ?? [])],
    dynamic: item.cDynamic,
    linkerLanguage: item.library?.linkage === 'static' ? 'CXX' : null,
  }));
  return [
    'cmake_minimum_required(VERSION 3.20)',
    'project(ofsl_fresh_native_consumer LANGUAGES C CXX)',
    'if(MSVC)',
    `  set(CMAKE_MSVC_RUNTIME_LIBRARY "${NATIVE_CONSUMER_MSVC_RUNTIME_LIBRARY}")`,
    '  add_compile_options(/utf-8)',
    'endif()',
    'set(CMAKE_CXX_STANDARD 20)',
    'set(CMAKE_CXX_STANDARD_REQUIRED ON)',
    'set(CMAKE_RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin")',
    ...cppTargets,
    ...cTargets,
  ].join('\n\n') + '\n';
}

export function nativePlatformSpec(platform) {
  const host = NATIVE_RELEASE_PLATFORMS.find((item) => resolveNativeArtifactTarget(item.platform, item.arch).deliveryDirectory === platform);
  return host ? { ...host } : null;
}

export function resolveNativeConsumerPlatform(platform = process.platform, arch = process.arch) {
  try {
    return resolveNativeArtifactTarget(platform, arch).deliveryDirectory;
  } catch {
    return null;
  }
}
