import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { formatDirectorySlot } from '@openfsn/package-config/directory-roots';
import { pathsOverlap } from '@openfsn/package-config/internal';
import { resolveOfslOutputLayout } from '../lib/ofsl-output-layout.mjs';
import { NATIVE_OUTPUT_TARGETS } from '../native/native-artifact-specs.mjs';

const MODULE_NAME = /^[a-z][a-z0-9_]*$/;
const SDK_SURFACE = /^[A-Za-z][A-Za-z0-9_]*$/;

export function resolveModuleSetCacheLayout(layout, actualTarget) {
  const paths = layout.paths ?? layout;
  if (!paths.modules) {
    return { directory: resolve(paths.build, actualTarget, paths.version), keyLength: 24, slot: (key) => key };
  }
  const build = actualTarget === paths.outputTarget ? paths.build : resolveOfslOutputLayout({
    sourceRoot: paths.sourceRoot,
    outputBaseRoot: paths.outputBaseRoot,
    mode: paths.mode,
    candidateId: paths.candidateId,
    outputTarget: actualTarget,
  }).paths.build;
  assert.ok(!pathsOverlap(build, paths.outputRoot), '实际构建目录不得与交付产物根目录重叠');
  const template = layout.config.directories.build.slot;
  return {
    directory: resolve(build, actualTarget),
    keyLength: 16,
    slot: (key) => formatDirectorySlot(template, { version: paths.version, key }),
  };
}

export function createModuleSetBuildPlan({
  root,
  buildRoot = resolve(root, 'build'),
  lane,
  modules,
  binaryUnits = null,
  sdkSurfaces,
  sdkDependencyModules = [],
  platform = process.platform,
  generator = null,
  toolchainKey = null,
  configurationKey = null,
  outputLayout = null,
  actualTarget = null,
  toolchainIdentity = null,
}) {
  assert.ok(lane === 'native' || lane === 'wasm', `构建 lane 无效：${lane}`);
  assert.ok(Array.isArray(modules) && modules.length > 0, 'module-set 不得为空');
  assert.ok(Array.isArray(sdkSurfaces) && modules.length === sdkSurfaces.length,
    'module-set 与 SDK surface 数量必须一致');
  for (const moduleName of modules) {
    assert.match(moduleName, MODULE_NAME, `模块名无效：${moduleName}`);
  }
  const hasExplicitBinaryUnits = Array.isArray(binaryUnits)
    && binaryUnits.length === modules.length
    && binaryUnits.some((unit, index) => unit !== modules[index]);
  if (binaryUnits !== null) {
    assert.ok(Array.isArray(binaryUnits) && binaryUnits.length === modules.length,
      'module-set 与 binaryUnit 数量必须一致');
    for (const unit of binaryUnits) {
      assert.match(unit, MODULE_NAME, `binaryUnit 无效：${unit}`);
    }
  }
  for (const moduleName of sdkDependencyModules) {
    assert.match(moduleName, MODULE_NAME, `SDK 依赖模块名无效：${moduleName}`);
  }
  for (const sdkSurface of sdkSurfaces) {
    assert.match(sdkSurface, SDK_SURFACE, `SDK surface 无效：${sdkSurface}`);
  }
  assert.equal(new Set(modules).size, modules.length, 'module-set 存在重复模块');
  assert.equal(new Set(sdkDependencyModules).size, sdkDependencyModules.length, 'SDK 依赖模块存在重复项');
  if (toolchainKey !== null) {
    assert.match(toolchainKey, /^[a-z0-9][a-z0-9._-]*$/u, 'toolchainKey 无效');
  }
  if (configurationKey !== null) {
    assert.ok(lane === 'native' && toolchainKey !== null, 'configurationKey 需要 Native toolchainKey');
    assert.match(configurationKey, /^[a-z0-9][a-z0-9._-]*$/u, 'configurationKey 无效');
  }

  const dependencyArguments = [
    ...(sdkDependencyModules.length === 0 ? [] : [`-DOFSL_SDK_DEPENDENCY_MODULES=${sdkDependencyModules.join(';')}`]),
    ...(hasExplicitBinaryUnits ? [
      modules.length === 1
        ? `-DOFSL_BINARY_UNIT=${binaryUnits[0]}`
        : `-DOFSL_BINARY_UNITS=${binaryUnits.join(';')}`,
    ] : []),
  ];

  if (outputLayout !== null) {
    const paths = outputLayout.paths ?? outputLayout;
    assert.ok(paths && !paths.historicalReadOnly && typeof paths.outputTarget === 'string', '构建必须绑定当前目标布局');
    assert.ok(typeof paths.build === 'string' && typeof paths.version === 'string', '构建布局缺少版本或目录');
    assert.ok(lane === 'wasm' ? actualTarget === 'web' : NATIVE_OUTPUT_TARGETS.includes(actualTarget),
      '实际构建目标与 lane 不一致');
    if (lane === 'native') assert.equal(paths.outputTarget, actualTarget, 'Native 交付目标与实际构建目标不一致');
    assert.notEqual(paths.outputTarget, 'portable', 'portable 不得包含平台构建');
    const identity = {
      sourceRoot: resolve(paths.sourceRoot), mode: paths.mode, candidateId: paths.candidateId,
      outputTarget: paths.outputTarget, actualTarget, lane, generator, toolchainKey,
      configurationKey, toolchainIdentity, modules, sdkSurfaces, sdkDependencyModules,
      ...(hasExplicitBinaryUnits ? { binaryUnits } : {}),
      cacheFormat: 'botan-headers-copy-v1',
    };
    const cache = resolveModuleSetCacheLayout(outputLayout, actualTarget);
    const digest = createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, cache.keyLength);
    const buildKey = `${lane}-${digest}`;
    return Object.freeze({
      modules: Object.freeze([...modules]),
      sdkSurfaces: Object.freeze([...sdkSurfaces]),
      buildDir: resolve(cache.directory, cache.slot(buildKey)),
      buildKey,
      cmakeArguments: Object.freeze(modules.length === 1 ? dependencyArguments : [
        `-DOFSL_MODULES=${modules.join(';')}`,
        `-DOFSL_SDK_SURFACES=${sdkSurfaces.join(';')}`,
        ...dependencyArguments,
      ]),
    });
  }

  const buildBase = resolveBuildBase({ lane, platform, generator, toolchainKey });
  const base = configurationKey === null ? buildBase : `${buildBase}-${configurationKey}`;
  // MSVC compiler-test 的 manifest 路径不受 CMake SHORT object 策略保护。
  const compactDirectory = lane === 'native' && platform === 'win32' && configurationKey !== null
    ? `native-${createHash('sha256')
      .update(JSON.stringify({ toolchainKey, configurationKey, generator, modules, sdkSurfaces, sdkDependencyModules }))
      .digest('hex').slice(0, 16)}`
    : null;
  if (modules.length === 1) {
    return Object.freeze({
      modules: Object.freeze([...modules]),
      sdkSurfaces: Object.freeze([...sdkSurfaces]),
      buildDir: resolve(buildRoot, 'cmake', compactDirectory ?? `${base}-${modules[0]}`),
      cmakeArguments: Object.freeze(dependencyArguments),
    });
  }

  const setDigest = createHash('sha256')
    .update(JSON.stringify({ modules, sdkSurfaces, sdkDependencyModules }))
    .digest('hex')
    .slice(0, 12);
  return Object.freeze({
    modules: Object.freeze([...modules]),
    sdkSurfaces: Object.freeze([...sdkSurfaces]),
    buildDir: resolve(buildRoot, 'cmake', compactDirectory ?? `${base}-set-${setDigest}`),
    cmakeArguments: Object.freeze([
      `-DOFSL_MODULES=${modules.join(';')}`,
      `-DOFSL_SDK_SURFACES=${sdkSurfaces.join(';')}`,
      ...dependencyArguments,
    ]),
  });
}

function resolveBuildBase({ lane, platform, generator, toolchainKey }) {
  if (lane === 'native') {
    const base = platform === 'win32' ? 'native' : `native-${platform}`;
    return toolchainKey === null ? base : `${base}-${toolchainKey}`;
  }
  const base = generator === 'NMake Makefiles' ? 'wasm-nmake' : 'wasm';
  return platform === 'win32' ? base : `${base}-${platform}`;
}
