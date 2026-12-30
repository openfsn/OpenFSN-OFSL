// OFSTD artifact 期望集合与语义校验的唯一 owner；manifest 生成器和 final verifier 共同复用。
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import { loadModulesRegistry, loadSdkTargetsRegistry, resolveModuleBinaryUnit } from '../../generator/load-sdk-targets.mjs';
import { DEFAULT_RELEASE_MODULE, assertSupportedReleaseModule, ofstdReleaseUnits } from '../module-profiles.mjs';
import { expectedNativeArtifactSpecs, REQUIRED_NATIVE_RUNTIME_PLATFORMS } from './native-artifacts.mjs';
import { expectedWasmArtifactSpecs } from './wasm-artifacts.mjs';
import { assertReleaseVersion, assertRegularFilePath, repoRoot, validateToolVersions } from './release-utils.mjs';
import { logicalSdkArtifactPath, resolveReleaseArtifactPath } from './ofsl-release-layout.mjs';
import { validateMaterializationRoots } from '../../fs/materialization-roots.mjs';
import { permissionCatalogEntries, readPermissionCatalogBytes } from '../../sdk/permission-catalog-delivery.mjs';
import { npmArtifactFileName } from '../../sdk/sdk-packages.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../lib/ofsl-package-plan-loader.mjs';

export function expectedArtifacts(version, {
  moduleName = DEFAULT_RELEASE_MODULE,
  rootDir = repoRoot,
  outputRoot = rootDir,
  deliveryRoot = null,
  layout = null,
  packagePlan = null,
} = {}) {
  assertReleaseVersion(version);
  validateMaterializationRoots(outputRoot, rootDir);
  moduleName = assertSupportedReleaseModule(moduleName, { rootDir });
  packagePlan ??= loadOfslPackagePlan({ rootDir });
  if (packagePlan.suiteVersion !== version) throw new Error(`release version ${version} 与 Source 包计划版本 ${packagePlan.suiteVersion} 不一致`);
  if (layout && (relative(resolve(rootDir), resolve((layout.paths ?? layout).sourceRoot)) !== '' || (layout.paths ?? layout).version !== version)) {
    throw new Error('release layout 与 Source 或套件版本不一致');
  }
  const packagePath = (id) => {
    const descriptor = findOfslPackage(packagePlan, id);
    return `dist/_artifacts/${npmArtifactFileName(descriptor.name, descriptor.version)}`;
  };
  const codegenVersion = packageVersion('packages/codegen-kit/package.json', { rootDir });
  const selectedDeliveryRoot = deliveryRoot ?? (layout
    ? resolve(layout.paths?.sdk ?? layout.sdk, 'modules', moduleName === 'foundation' ? 'ofstd' : moduleName)
    : resolve(outputRoot, 'dist', 'sdk'));
  if (layout) {
    logicalSdkArtifactPath(layout, selectedDeliveryRoot);
    const profileRoot = resolve((layout.paths ?? layout).sdk, 'modules', moduleName === 'foundation' ? 'ofstd' : moduleName);
    if (relative(profileRoot, resolve(selectedDeliveryRoot)) !== '') throw new Error('SDK deliveryRoot 与布局 profile 不一致');
  }
  const sdkArtifactPath = (path) => (layout
    ? logicalSdkArtifactPath(layout, selectedDeliveryRoot, path)
    : relativeArtifactPath(outputRoot, selectedDeliveryRoot, path));
  const registry = loadModulesRegistry({ rootDir });
  const composition = moduleName === 'foundation'
    ? registry.sdkCompositions?.ofstd
    : (registry.sdkCompositions?.[moduleName] ?? null);
  const profileUnits = composition ? [...composition.contractUnits] : [moduleName];
  const compositionName = moduleName === 'foundation' ? 'ofstd' : (composition ? moduleName : null);
  const sharedArtifacts = [
    { path: `dist/_artifacts/openfsn-codegen-kit-${codegenVersion}.tgz`, kind: 'package', module: 'tooling', platform: 'any', arch: 'any' },
    { path: packagePath('support:consumer-kit'), kind: 'package', module: 'tooling', platform: 'any', arch: 'any' },
    { path: packagePath('support:runtime'), kind: 'package', module: moduleName, platform: 'any', arch: 'any' },
    { path: sdkArtifactPath('manifest.json'), kind: 'sdk', module: moduleName, platform: 'any', arch: 'any' },
    { path: sdkArtifactPath('consumer/consumer-manifest.json'), kind: 'sdk', module: moduleName, platform: 'any', arch: 'any' },
    { path: sdkArtifactPath('consumer/native-assets.json'), kind: 'sdk', module: moduleName, platform: 'native', arch: 'any' },
    ...permissionCatalogEntries({ rootDir,
      moduleNames: profileUnits,
      compositionName,
      nativeRoot: layout ? resolve((layout.paths ?? layout).libraries, 'native') : null,
      packagePlan,
    }).map(({ name, path }) => ({ path: `dist/${path}`, kind: 'sdk', module: name === 'native-runtime' ? 'runtime' : name, platform: 'any', arch: 'any' })),
    ...['ofsn_alloc.h', 'ofsn_authority.h', 'ofsn_context.h', 'ofsn_policy.h', 'ofsn_random.h', 'ofsn_runtime.h', 'ofsn_status.h'].map((name) => (
      { path: `cpp/runtime/${name}`, kind: 'header', module: moduleName, platform: 'any', arch: 'any' }
    )),
  ];
  if (moduleName === 'foundation') {
    const units = ofstdReleaseUnits({ rootDir });
    const capabilityUnits = units.slice(1);
    const nativeArtifacts = expectedNativeArtifactSpecs({
      units,
      rootDir,
      packagePlan,
      ...(layout ? { nativeRoot: resolve((layout.paths ?? layout).libraries, 'native') } : {}),
      requiredPlatforms: /^1\.0\.0(?:[-+].*)?$/.test(version) ? REQUIRED_NATIVE_RUNTIME_PLATFORMS : null,
    });
    return [
      ...sharedArtifacts,
      { path: packagePath('composition:ofstd'), kind: 'package', module: moduleName, platform: 'any', arch: 'any' },
      ...expectedWasmArtifactSpecs({ units }),
      ...capabilityUnits.flatMap((unit) => [
        { path: packagePath(`unit:${unit}`), kind: 'package', module: unit, platform: 'web', arch: 'wasm32' },
        { path: `cpp/c_api/ofsn_${unit}.h`, kind: 'header', module: unit, platform: 'any', arch: 'any' },
      ]),
      { path: 'cpp/runtime/ofsn_abi.h', kind: 'header', module: moduleName, platform: 'any', arch: 'any' },
      ...nativeArtifacts,
    ];
  }
  if (composition) {
    const binaryUnits = [...new Set(profileUnits.map((unit) => resolveModuleBinaryUnit(unit, { registry })))];
    return [
      ...sharedArtifacts,
      { path: packagePath(`composition:${moduleName}`), kind: 'package', module: moduleName, platform: 'any', arch: 'any' },
      ...binaryUnits.map((binaryUnit) => (
        { path: `dist/wasm/${binaryUnit}/${binaryUnit}.wasm`, kind: 'wasm', module: moduleName, platform: 'web', arch: 'wasm32' }
      )),
      ...profileUnits.map((unit) => (
        { path: `cpp/c_api/ofsn_${unit}.h`, kind: 'header', module: unit, platform: 'any', arch: 'any' }
      )),
    ];
  }
  return [
    ...sharedArtifacts,
    { path: packagePath(`unit:${moduleName}`), kind: 'package', module: moduleName, platform: 'web', arch: 'wasm32' },
    { path: `dist/wasm/${moduleName}/${moduleName}.wasm`, kind: 'wasm', module: moduleName, platform: 'web', arch: 'wasm32' },
    { path: `cpp/c_api/ofsn_${moduleName}.h`, kind: 'header', module: moduleName, platform: 'any', arch: 'any' },
  ];
}

function packageVersion(path, { rootDir }) {
  assertRegularFilePath(path, { rootDir });
  const packageJson = JSON.parse(readFileSync(resolve(rootDir, path), 'utf8'));
  return assertReleaseVersion(packageJson.version);
}

function relativeArtifactPath(rootDir, deliveryRoot, path) {
  const root = resolve(rootDir);
  const absolute = resolve(deliveryRoot, path);
  const relation = relative(root, absolute);
  if (relation === '' || relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
    throw new Error(`delivery artifact 必须位于 repo root 内：${absolute}`);
  }
  return relation.split(sep).join('/');
}

export function optionalArtifacts(moduleName, { rootDir = repoRoot } = {}) {
  if (moduleName === 'foundation') return [];
  const registry = loadModulesRegistry({ rootDir });
  const composition = registry.sdkCompositions?.[moduleName] ?? null;
  if (composition) {
    const binaryUnits = [...new Set(composition.contractUnits.map((unit) => resolveModuleBinaryUnit(unit, { registry })))];
    return binaryUnits.map((binaryUnit) => (
      { path: `dist/wasm/${binaryUnit}/${binaryUnit}.js`, kind: 'wasm', module: moduleName, platform: 'web', arch: 'wasm32' }
    ));
  }
  return [{ path: `dist/wasm/${moduleName}/${moduleName}.js`, kind: 'wasm', module: moduleName, platform: 'web', arch: 'wasm32' }];
}

function sameArray(actual, expected) {
  return Array.isArray(actual) && JSON.stringify(actual) === JSON.stringify(expected);
}

export function validateOfstdConsumerManifest(consumerManifest, { rootDir = repoRoot } = {}) {
  const failures = [];
  if (!consumerManifest || typeof consumerManifest !== 'object') return ['缺失或不是有效 JSON'];
  let registry;
  let sdkTargets;
  try {
    registry = loadModulesRegistry({ rootDir });
    sdkTargets = loadSdkTargetsRegistry({ rootDir });
  } catch (error) {
    return [`无法读取 OFSTD registry：${error.message}`];
  }
  const composition = registry.sdkCompositions?.ofstd;
  if (!composition) return ['唯一 modules registry 缺少 sdkCompositions.ofstd'];
  const expectedUnits = [...(composition.contractUnits ?? [])];
  const expectedActiveTargets = [...(composition.sdkTargets ?? [])];
  const frozenTargetIds = (sdkTargets.targets ?? [])
    .filter((target) => target.supportStatus === 'frozen')
    .map((target) => target.id);
  const modules = Array.isArray(consumerManifest.modules) ? consumerManifest.modules : [];
  const moduleIds = modules.map((module) => module?.id);
  if (!sameArray(moduleIds, expectedUnits)) failures.push(`modules 未精确绑定 OFSTD contractUnits（实际 ${JSON.stringify(moduleIds)}）`);
  for (const module of modules) {
    if (!sameArray(module?.sdkTargets, expectedActiveTargets)) failures.push(`module ${module?.id ?? 'missing'} 的 sdkTargets 未精确绑定 active targets`);
  }
  const targets = Array.isArray(consumerManifest.targets) ? consumerManifest.targets : [];
  const targetIds = targets.map((target) => typeof target === 'string' ? target : target?.id);
  if (!sameArray(targetIds, expectedActiveTargets)) failures.push(`targets 未精确绑定 active targets（实际 ${JSON.stringify(targetIds)}）`);
  const frozenPresent = [...new Set([
    ...targetIds.filter((targetId) => frozenTargetIds.includes(targetId)),
    ...modules.flatMap((module) => (module?.sdkTargets ?? []).filter((targetId) => frozenTargetIds.includes(targetId))),
  ])];
  if (frozenPresent.length > 0) failures.push(`consumer manifest 包含 frozen target：${frozenPresent.join(', ')}`);
  return failures;
}

function safeArtifactPath(rootDir, artifactPath) {
  if (typeof artifactPath !== 'string' || artifactPath.length === 0 || artifactPath.startsWith('/') || artifactPath.split('/').includes('..')) return null;
  const root = resolve(rootDir);
  const absolute = resolve(root, artifactPath);
  return absolute === root || absolute.startsWith(`${root}${sep}`) ? absolute : null;
}

export function validateOfstdArtifactManifest(manifest, {
  rootDir = repoRoot,
  outputRoot = rootDir,
  verifyFiles = false,
  deliveryRoot = null,
  layout = null,
  packagePlan = null,
} = {}) {
  const failures = [];
  const selectedDeliveryRoot = deliveryRoot ?? (layout
    ? resolve(layout.paths?.sdk ?? layout.sdk, 'modules', 'ofstd')
    : resolve(outputRoot, 'dist', 'sdk'));
  if (!manifest || typeof manifest !== 'object') return ['artifact manifest 缺失或不是有效 JSON'];
  if (typeof manifest.version !== 'string' || manifest.version.length === 0) failures.push('artifact manifest 缺少有效 version');
  if (!/^[0-9a-f]{40}$/.test(manifest.gitCommit ?? '') || /^0{40}$/.test(manifest.gitCommit ?? '')) failures.push('artifact manifest 缺少真实 gitCommit');
  if (/^1\.0\.0(?:[-+].*)?$/.test(manifest.version ?? '')) {
    if (!['ofstd', 'foundation'].includes(manifest.module)) failures.push('OFSTD artifact manifest 必须声明 module=ofstd 或 foundation');
    failures.push(...validateToolVersions(manifest.toolVersions));
  }
  let required = [];
  if (manifest.version) {
    try {
      required = expectedArtifacts(manifest.version, { moduleName: 'ofstd', rootDir, outputRoot, deliveryRoot: selectedDeliveryRoot, layout, packagePlan });
    } catch (error) {
      failures.push(`无法解析当前 OFSTD expected artifact owner：${error.message}`);
    }
  }
  const allowedPaths = new Set([...required.map((artifact) => artifact.path), ...optionalArtifacts('foundation').map((artifact) => artifact.path)]);
  const expectedByPath = new Map([...required, ...optionalArtifacts('foundation')].map((artifact) => [artifact.path, artifact]));
  const artifacts = Array.isArray(manifest.artifacts) ? manifest.artifacts : [];
  if (verifyFiles) {
    try {
      for (const entry of permissionCatalogEntries({ rootDir, moduleNames: ofstdReleaseUnits({ rootDir }), compositionName: 'ofstd',
        nativeRoot: layout ? resolve((layout.paths ?? layout).libraries, 'native') : null, packagePlan })) {
        readPermissionCatalogBytes({ rootDir, generatedRoot: layout?.paths?.generated ?? layout?.generated ?? resolve(rootDir, 'dist'), entry });
      }
    } catch (error) { failures.push(`权限目录内容核验失败：${error.message}`); }
  }
  const seen = new Set();
  for (const artifact of artifacts) {
    const path = artifact?.path;
    if (typeof path !== 'string' || path.length === 0) {
      failures.push('artifact 缺少有效 path');
      continue;
    }
    if (seen.has(path)) failures.push(`artifact path 重复：${path}`);
    seen.add(path);
    if (!allowedPaths.has(path)) failures.push(`artifact 未登记或不是当前 OFSTD 预期产物：${path}`);
    const expectedArtifact = expectedByPath.get(path);
    if (expectedArtifact && ['kind', 'module', 'platform', 'arch'].some((field) => artifact[field] !== expectedArtifact[field])) failures.push(`artifact 元数据与当前 OFSTD 预期不一致：${path}`);
    if (!/^[0-9a-f]{64}$/.test(artifact.sha256 ?? '')) failures.push(`artifact sha256 无效：${path}`);
    if (!Number.isInteger(artifact.sizeBytes) || artifact.sizeBytes < 0) failures.push(`artifact sizeBytes 无效：${path}`);
    if (verifyFiles) {
      const artifactRoot = artifactRootForPath(path, { rootDir, outputRoot, deliveryRoot: selectedDeliveryRoot, layout });
      const absolute = layout
        ? safePhysicalArtifactPath(rootDir, resolveReleaseArtifactPath(path, { sourceRoot: rootDir, layout }))
        : safeArtifactPath(artifactRoot, path);
      try {
        if (!absolute) throw new Error('非法路径');
        const checkedPath = layout ? relative(rootDir, absolute).split(sep).join('/') : path;
        assertRegularFilePath(checkedPath, { rootDir: layout ? rootDir : artifactRoot });
        const bytes = readFileSync(absolute);
        const actualHash = createHash('sha256').update(bytes).digest('hex');
        const actualSize = statSync(absolute).size;
        if (actualHash !== artifact.sha256) failures.push(`artifact sha256 与文件不一致：${path}`);
        if (actualSize !== artifact.sizeBytes) failures.push(`artifact sizeBytes 与文件不一致：${path}`);
      } catch {
        failures.push(`artifact required path 不存在或不可读取：${path}`);
      }
    }
  }
  for (const requiredArtifact of required) if (!seen.has(requiredArtifact.path)) failures.push(`artifact 缺失当前 OFSTD 预期产物：${requiredArtifact.path}`);
  return failures;
}

function artifactRootForPath(path, { rootDir, outputRoot, deliveryRoot, layout = null }) {
  if (layout) return rootDir;
  const deliveryPrefix = relative(outputRoot, deliveryRoot).split(sep).join('/');
  if (path.startsWith('dist/_artifacts/')
    || path === deliveryPrefix
    || path.startsWith(`${deliveryPrefix}/`)) return outputRoot;
  return rootDir;
}

function safePhysicalArtifactPath(rootDir, absolutePath) {
  const root = resolve(rootDir);
  const relation = relative(root, absolutePath);
  if (relation === '' || relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) return null;
  return absolutePath;
}
