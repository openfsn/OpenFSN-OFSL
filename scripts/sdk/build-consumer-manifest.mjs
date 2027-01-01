#!/usr/bin/env node
// Consumer manifest 生成：只从 registry、SDK pack 描述和配置 SDK 根中的 manifest.json 推导消费合同。
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  consumerKitPackage,
  collectModulePackDescriptors,
  parseArtifactRoot,
  repoRoot,
  runtimePackage,
  sdkCompositionTsPackage,
} from './sdk-packages.mjs';
import { validateMaterializationRoots } from '../fs/materialization-roots.mjs';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { assertOfslMutableEvidencePath, resolveOfslOutputLayout, resolveOfslOutputLayoutBinding } from '../lib/ofsl-output-layout.mjs';
import {
  findTargetById,
  loadModulesRegistry,
  loadSdkTargetsRegistry,
} from '../generator/load-sdk-targets.mjs';
import { assertReleaseVersion } from '../release/lib/release-utils.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { assertCandidateReportWritable } from '../build/candidate-dirty-state.mjs';

export const consumerManifestSchemaVersion = 'ofsl-consumer-manifest@1';
export const nativeAssetsSchemaVersion = 'ofsl-native-assets@1';

const assetExtensions = new Set(['.a', '.dll', '.dylib', '.lib', '.so', '.wasm', '.exe']);
const consumerLayoutContextKey = Symbol('consumerLayoutContext');

function resolveConsumerLayoutContext(options = {}) {
  if (options[consumerLayoutContextKey]) return options[consumerLayoutContextKey];
  const selectedLayout = options.outputLayout?.paths ?? options.outputLayout ?? null;
  const layoutSourceRoot = selectedLayout?.sourceRoot;
  const requestedSourceRoot = options.sourceRoot ?? layoutSourceRoot ?? repoRoot;
  if (!isAbsolute(requestedSourceRoot)) throw new TypeError('consumer manifest sourceRoot 必须为绝对路径');
  const sourceRoot = resolve(requestedSourceRoot);
  if (options.sourceRoot && layoutSourceRoot && !samePath(sourceRoot, layoutSourceRoot)) {
    throw new Error('consumer manifest sourceRoot 与 outputLayout 来源不一致');
  }
  if (options.outputLayout && (!layoutSourceRoot || !selectedLayout.outputBaseRoot)) {
    throw new TypeError('consumer manifest outputLayout 缺少 sourceRoot/outputBaseRoot');
  }
  const layout = options.outputLayout
    ? resolveOfslOutputLayout({
      sourceRoot,
      outputBaseRoot: selectedLayout.outputBaseRoot,
      mode: selectedLayout.mode,
      candidateId: selectedLayout.candidateId,
      outputTarget: selectedLayout.outputTarget,
    })
    : resolveOfslOutputLayoutBinding({
      sourceRoot,
      args: options.outputLayoutArgs ?? [],
      environment: options.environment ?? process.env,
    });
  validateMaterializationRoots(layout.paths.outputBaseRoot, sourceRoot);
  const { paths } = layout;
  return {
    sourceRoot,
    layout,
    defaults: {
      sdkManifestPath: resolve(paths.sdk, 'manifest.json'),
      consumerDir: resolve(paths.sdk, 'consumer'),
      artifactRoot: paths.packages,
    },
    packageOptions: {
      rootDir: sourceRoot,
      registryRoot: sourceRoot,
      sourceRoot,
      outputBaseRoot: paths.outputBaseRoot,
      generatedRoot: paths.generated,
      mode: paths.mode,
      candidateId: paths.candidateId ?? undefined,
      outputTarget: paths.outputTarget,
    },
  };
}

// nativeAssets 必须覆盖 materialize owner 生成的 Windows demo 与 Linux 无扩展 demo。
export function isNativeDeliveryAsset(path, moduleNames = []) {
  const normalized = String(path ?? '').replaceAll('\\', '/');
  if (assetExtensions.has(extname(normalized).toLowerCase()) || /\.so(?:\.\d+)+$/iu.test(normalized)) return true;
  return moduleNames.some((moduleName) => [
    `modules/${moduleName}/c/bin/linux-x64/ofsl_${moduleName}_demo`,
    `modules/${moduleName}/cpp/bin/linux-x64/ofsl_${moduleName}_demo`,
  ].includes(normalized));
}

export function nativeDeliveryTargetForPath(path) {
  const normalized = String(path ?? '').replaceAll('\\', '/');
  if (/^modules\/[^/]+\/c\//.test(normalized)) return 'core_c_api';
  if (/^modules\/[^/]+\/cpp\//.test(normalized)) return 'cpp_sdk';
  if (/^modules\/[^/]+\/(?:wasm|ts|js|types)\//.test(normalized)) return 'ts';
  return null;
}

export function buildConsumerManifest(options = {}) {
  return buildConsumerManifestWithContext(options, resolveConsumerLayoutContext(options));
}

function buildConsumerManifestWithContext(options, context) {
  const { sourceRoot, defaults, packageOptions } = context;
  const packagePlan = options.packagePlan ?? loadOfslPackagePlan({ rootDir: sourceRoot, config: context.layout.config });
  const sdkManifestPath = resolve(options.sdkManifestPath ?? defaults.sdkManifestPath);
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const modulesRegistry = loadModulesRegistry({ rootDir: sourceRoot });
  const sdkTargetsRegistry = loadSdkTargetsRegistry({ rootDir: sourceRoot });
  const sdkManifest = readJsonFile(sdkManifestPath, 'SDK 交付 manifest');
  const releaseVersion = options.releaseVersion ?? null;
  const artifactRoot = options.artifactRoot == null
    ? defaults.artifactRoot
    : parseArtifactRoot(['--artifact-root', options.artifactRoot], { rootDir: sourceRoot });
  const artifactPathRoot = resolveManifestArtifactRoot(sdkManifest, sdkManifestPath, defaults.artifactRoot, sourceRoot);
  if (releaseVersion !== null) assertReleaseVersion(releaseVersion);
  if (releaseVersion !== null && releaseVersion !== packagePlan.suiteVersion) {
    throw new Error(`consumer 套件版本 ${releaseVersion} 与 Source 包计划版本 ${packagePlan.suiteVersion} 不一致`);
  }

  const moduleNames = options.moduleNames ?? Object.keys(modulesRegistry.modules ?? {}).sort();
  const compositionName = options.compositionName ?? null;
  const selectionName = Object.hasOwn(options, 'selectionName')
    ? options.selectionName
    : (sdkManifest.selection?.profile ?? compositionName);
  if (compositionName !== null) {
    assertCompositionSelection(modulesRegistry, compositionName, moduleNames);
  }
  assertSdkManifestSelection(sdkManifest, moduleNames, selectionName, sdkManifestPath);
  const modules = buildModules(modulesRegistry, moduleNames);
  const targets = buildTargets(sdkTargetsRegistry, modules);
  const packages = buildPackages(moduleNames, sdkTargetsRegistry, releaseVersion, compositionName, artifactRoot, artifactPathRoot, { ...packageOptions, packagePlan });
  const files = normalizeSdkManifestFiles(sdkManifest, sdkManifestPath, moduleNames);
  const assets = files.map((file) => buildAsset(file, moduleNames, targets, packages));
  const nativeAssets = assets.filter((asset) => isNativeDeliveryAsset(asset.path, moduleNames));
  const routes = buildRoutes({ packages, nativeAssets });

  return {
    schemaVersion: consumerManifestSchemaVersion,
    generatedAt,
    assetRoot: '..',
    source: {
      modulesRegistry: 'ofsl/registry/modules.json',
      sdkTargetsRegistry: 'ofsl/registry/sdk-targets.json',
      packDescriptor: 'scripts/sdk/sdk-packages.mjs',
      sdkManifest: toRepo(sdkManifestPath),
    },
    modules,
    targets,
    packages,
    routes,
    assets,
    nativeAssets,
  };
}

function buildRoutes({ packages, nativeAssets }) {
  const routes = [];
  for (const pkg of packages) {
    if (!pkg.target || pkg.target === 'consumer-kit') {
      continue;
    }
    routes.push({
      source: pkg.source,
      target: pkg.target,
      kind: routeKindForTarget(pkg.target),
      status: pkg.artifact?.exists === false && pkg.kind === 'npm' ? 'blocked' : 'available',
      packageName: pkg.name,
      entry: pkg.entry,
      artifact: pkg.artifact,
      reason: pkg.artifact?.exists === false && pkg.kind === 'npm' ? `缺少打包制品：${pkg.artifact.path}` : null,
    });
  }

  const assetsByTarget = new Map();
  for (const asset of nativeAssets) {
    const target = normalizeAssetRouteTarget(asset.target);
    if (!target) {
      continue;
    }
    if (!assetsByTarget.has(target)) {
      assetsByTarget.set(target, []);
    }
    assetsByTarget.get(target).push(asset.path);
  }
  for (const [target, assetPaths] of assetsByTarget) {
    routes.push({
      source: 'nativeAssets',
      target,
      kind: routeKindForTarget(target),
      status: 'available',
      assets: assetPaths.sort(),
    });
  }

  return routes;
}

export function buildNativeAssetsManifest(consumerManifest, options = {}) {
  return {
    schemaVersion: nativeAssetsSchemaVersion,
    generatedAt: options.generatedAt ?? consumerManifest.generatedAt ?? new Date().toISOString(),
    sourceConsumerManifest: options.sourceConsumerManifest ?? 'consumer-manifest.json',
    assets: consumerManifest.nativeAssets ?? [],
  };
}

export function writeConsumerManifest(options = {}) {
  const context = resolveConsumerLayoutContext(options);
  const manifest = buildConsumerManifestWithContext(options, context);
  const outFile = resolve(options.outFile ?? resolve(context.defaults.consumerDir, 'consumer-manifest.json'));
  writeJson(outFile, manifest);
  return manifest;
}

export function writeConsumerDelivery(options = {}) {
  const context = resolveConsumerLayoutContext(options);
  const consumerDir = resolve(options.consumerDir ?? context.defaults.consumerDir);
  const manifest = buildConsumerManifestWithContext(options, context);
  const nativeAssets = buildNativeAssetsManifest(manifest, {
    generatedAt: manifest.generatedAt,
    sourceConsumerManifest: 'consumer-manifest.json',
  });

  writeJson(resolve(consumerDir, 'consumer-manifest.json'), manifest);
  writeJson(resolve(consumerDir, 'native-assets.json'), nativeAssets);
  writeText(resolve(consumerDir, 'README.md'), renderConsumerReadme(manifest));

  return { manifest, nativeAssets };
}

export function renderConsumerReadme(manifest) {
  const moduleList = manifest.modules.map((module) => `\`${module.id}\``).join('、') || '无';
  return `# OFSL Consumer Delivery

本目录由 \`npm run materialize:sdk\` 生成，供 OFSL 消费方读取 manifest、校验资产和选择 SDK route。

| 文件 | 用途 |
|---|---|
| \`consumer-manifest.json\` | 从 registry、SDK pack 描述和配置 SDK 根的 \`manifest.json\` 推导的消费合同。 |
| \`native-assets.json\` | \`.dll\`、\`.lib\`、\`.so\`、\`.wasm\` 等可校验资产的相对路径与 sha256。 |
| \`README.md\` | 本说明文件。 |

当前模块：${moduleList}。

消费方只能依赖 NPM package、配置 SDK 根中的交付文件和本目录 manifest；不得 import 或执行 OFSL 仓库内的 \`scripts/sdk/**\` 作为公共 API。
`;
}

function buildModules(modulesRegistry, moduleNames) {
  return moduleNames.map((moduleName) => {
    const profile = modulesRegistry.modules?.[moduleName] ?? {};
    return {
      id: moduleName,
      idl: profile.idl ?? null,
      sdkSurface: profile.sdkSurface ?? null,
      sdkTargets: [...(profile.sdkTargets ?? [])],
      matrix: profile.matrix ?? null,
    };
  });
}

function buildTargets(sdkTargetsRegistry, modules) {
  const enabled = new Set(modules.flatMap((module) => module.sdkTargets));
  return (sdkTargetsRegistry.targets ?? [])
    .filter((target) => enabled.has(target.id))
    .map((target) => ({
      id: target.id,
      distSegment: target.distSegment,
      backend: target.backend,
      templateGroup: target.templateGroup,
      matrixAdapter: target.matrixAdapter,
      matrixTierDefault: target.matrixTierDefault,
      matrixInvoke: target.matrixInvoke,
      packKind: target.pack?.kind ?? 'none',
      buildRequires: [...(target.buildRequires ?? [])],
    }));
}

function buildPackages(moduleNames, sdkTargetsRegistry, releaseVersion = null, compositionName = null, artifactRoot, artifactPathRoot, packageOptions = {}) {
  const packages = [
    normalizePackage({
      source: 'runtimePackage',
      kind: 'npm',
      moduleName: null,
      targetId: null,
      pkg: packageFromSourceRoot(runtimePackage, packageOptions.rootDir ?? repoRoot),
      releaseVersion,
      artifactRoot,
      artifactPathRoot,
      packagePlan: packageOptions.packagePlan,
    }),
    normalizePackage({
      source: 'consumerKitPackage',
      kind: 'npm',
      moduleName: null,
      targetId: 'consumer-kit',
      pkg: packageFromSourceRoot(consumerKitPackage, packageOptions.rootDir ?? repoRoot),
      releaseVersion,
      artifactRoot,
      artifactPathRoot,
      packagePlan: packageOptions.packagePlan,
    }),
  ];

  if (compositionName !== null) {
    packages.push(normalizePackage({
      source: 'sdkCompositionTsPackage',
      kind: 'npm',
      moduleName: compositionName,
      targetId: 'ts',
      pkg: sdkCompositionTsPackage(compositionName, packageOptions),
      releaseVersion,
      artifactRoot,
      artifactPathRoot,
      packagePlan: packageOptions.packagePlan,
    }));
    return packages;
  }

  for (const moduleName of moduleNames) {
    for (const descriptor of collectModulePackDescriptors(moduleName, packageOptions)) {
      const targetId = inferPackageTargetId(descriptor, sdkTargetsRegistry, moduleName);
      packages.push(normalizePackage({
        source: 'collectModulePackDescriptors',
        kind: descriptor.kind,
        moduleName,
        targetId,
        pkg: descriptor.pkg,
        releaseVersion,
        artifactRoot,
        artifactPathRoot,
        packagePlan: packageOptions.packagePlan,
      }));
    }
  }

  return packages;
}

function assertCompositionSelection(registry, compositionName, moduleNames) {
  const expected = registry.sdkCompositions?.[compositionName]?.contractUnits;
  if (!Array.isArray(expected) || expected.length === 0) {
    throw new Error(`consumer manifest 包含未知 composition：${compositionName}`);
  }
  const selected = new Set(moduleNames);
  if (selected.size !== expected.length || !expected.every((name) => selected.has(name))) {
    throw new Error(`consumer manifest composition 与模块集合不一致：${compositionName}`);
  }
}

function assertSdkManifestSelection(sdkManifest, moduleNames, compositionName, sdkManifestPath) {
  if (sdkManifest.deliverySurface !== undefined && sdkManifest.deliverySurface !== 'full') {
    throw new Error(`consumer manifest 只接受 full SDK 交付面：${sdkManifest.deliverySurface}`);
  }
  if (!Array.isArray(sdkManifest.modules)) {
    throw new Error(`SDK 交付 manifest 缺少 modules[]：${toRepo(sdkManifestPath)}`);
  }
  const selectedModules = sdkManifest.selection?.modules ?? sdkManifest.modules;
  if (!Array.isArray(selectedModules)) {
    throw new Error(`SDK 交付 manifest 缺少 selection.modules[]：${toRepo(sdkManifestPath)}`);
  }
  if (sdkManifest.selection && (sdkManifest.selection.profile ?? null) !== compositionName) {
    throw new Error(`SDK 交付 manifest selection.profile 与当前 profile 不一致：${String(sdkManifest.selection.profile)}`);
  }
  const declaredModules = new Set();
  for (const moduleName of selectedModules) {
    if (typeof moduleName !== 'string' || !moduleName) {
      throw new Error(`SDK 交付 manifest modules[] 包含无效模块：${JSON.stringify(moduleName)}`);
    }
    declaredModules.add(moduleName);
  }
  const requestedModules = new Set(moduleNames);
  const missingModules = moduleNames.filter((moduleName) => !declaredModules.has(moduleName));
  const extraModules = [...declaredModules].filter((moduleName) => !requestedModules.has(moduleName));
  if (missingModules.length > 0 || extraModules.length > 0 || declaredModules.size !== moduleNames.length) {
    throw new Error(`SDK 交付 manifest selection.modules 与所选模块不一致：缺少 ${missingModules.join(', ') || '-'}；多余 ${extraModules.join(', ') || '-'}`);
  }
}

function packageFromSourceRoot(pkg, sourceRoot) {
  return { ...pkg, dir: resolve(sourceRoot, relative(repoRoot, pkg.dir)) };
}

function normalizePackage({ source, kind, moduleName, targetId, pkg, packagePlan, artifactRoot, artifactPathRoot }) {
  const metadata = readPackageMetadata(pkg, kind);
  const version = findOfslPackage(packagePlan, pkg.packageId ?? pkg.name).version;
  return {
    source,
    kind,
    module: moduleName,
    target: targetId,
    name: pkg.name,
    version,
    directory: toRepo(pkg.dir),
    metadataPath: metadata.path,
    entry: pkg.tsEntry ?? metadata.entry,
    artifact: buildArtifact(pkg.name, version, kind, artifactRoot, artifactPathRoot),
  };
}

function buildAsset(file, moduleNames, targets, packages) {
  const targetId = inferAssetTargetId(file.path, targets);
  const moduleName = inferModuleName(file.path, moduleNames);
  const packageName = inferAssetPackageName({ moduleName, targetId, path: file.path, packages });
  const assetKind = classifyAssetKind(file.path);
  return {
    module: moduleName,
    target: targetId,
    package: packageName,
    path: file.path,
    bytes: file.bytes,
    sha256: file.sha256,
    kind: assetKind,
    platform: inferPlatform(file.path, assetKind),
    arch: inferArch(file.path, assetKind),
  };
}

function normalizeSdkManifestFiles(sdkManifest, sdkManifestPath, moduleNames) {
  if (!Array.isArray(sdkManifest.files)) {
    throw new Error(`SDK 交付 manifest 缺少 files[]：${toRepo(sdkManifestPath)}`);
  }
  return sdkManifest.files
    .filter((file) => !String(file.path ?? '').startsWith('consumer/'))
    .filter((file) => !isRetiredRootSurfacePath(file.path))
    .filter((file) => {
      const match = String(file.path ?? '').replaceAll('\\', '/').match(/^modules\/([^/]+)\//u);
      return !match || moduleNames.includes(match[1]);
    })
    .map((file) => {
      if (!file.path || !file.sha256) {
        throw new Error(`SDK 交付 manifest 文件项缺少 path/sha256：${JSON.stringify(file)}`);
      }
      return {
        path: String(file.path).replaceAll('\\', '/'),
        bytes: Number(file.bytes ?? 0),
        sha256: String(file.sha256),
      };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

function inferPackageTargetId(descriptor, sdkTargetsRegistry, moduleName) {
  const candidates = sdkTargetsRegistry.targets ?? [];
  const byKind = candidates.filter((target) => target.pack?.kind === descriptor.kind);
  if (descriptor.kind === 'npm') {
    if (descriptor.pkg.name === `@openfsn/ofsl-${moduleName}`) return 'ts';
  }
  return byKind.length === 1 ? byKind[0].id : null;
}

function inferAssetTargetId(path, targets) {
  const segments = path.split('/');
  const firstSegment = segments[0];
  const known = new Map(targets.map((target) => [target.id, target.id]));
  const byDistSegment = new Map(targets.map((target) => [target.distSegment, target.id]));
  if (firstSegment === 'modules') {
    const moduleSurface = segments[2];
    if (moduleSurface === 'c') return 'core_c_api';
    if (moduleSurface === 'cpp') return 'cpp_sdk';
    if (moduleSurface === 'wasm' || moduleSurface === 'ts' || moduleSurface === 'js' || moduleSurface === 'types') return 'ts';
  }
  if (byDistSegment.has(firstSegment)) return byDistSegment.get(firstSegment);
  if (firstSegment === 'cpp' && known.has('cpp_sdk')) return 'cpp_sdk';
  if ((firstSegment === 'ts' || firstSegment === 'js' || firstSegment === 'wasm' || firstSegment === 'types') && known.has('ts')) return 'ts';
  if (firstSegment === 'c') return 'core_c_api';
  if (firstSegment === 'demo') return 'consumer_demo';
  return null;
}

function inferAssetPackageName({ moduleName, targetId, path, packages }) {
  if (targetId === 'ts' || path.startsWith('js/') || path.startsWith('wasm/')) {
    return packages.find((pkg) => pkg.module === moduleName && pkg.target === 'ts')?.name ?? null;
  }
  return null;
}

function normalizeAssetRouteTarget(target) {
  if (target === 'core_c_api') return 'c';
  if (target === 'cpp_sdk') return 'cpp';
  if (target === 'ts') return 'wasm';
  return target;
}

function routeKindForTarget(target) {
  if (target === 'ts' || target === 'wasm') return 'wasm';
  if (target === 'c' || target === 'cpp' || target === 'cpp_sdk') {
    return 'native';
  }
  return target ?? null;
}

function inferModuleName(path, moduleNames) {
  const normalized = path.toLowerCase();
  const modulePathMatch = normalized.match(/^modules\/([^/]+)\//u);
  if (modulePathMatch) {
    return moduleNames.find((moduleName) => moduleName.toLowerCase() === modulePathMatch[1]) ?? null;
  }
  for (const moduleName of moduleNames) {
    const lower = moduleName.toLowerCase();
    if (
      normalized.includes(`/${lower}/`) ||
      normalized.includes(`${lower}.`) ||
      normalized.includes(`_${lower}`) ||
      normalized.includes(`-${lower}`)
    ) {
      return moduleName;
    }
  }
  return null;
}

function isRetiredRootSurfacePath(path) {
  const normalized = String(path ?? '').replaceAll('\\', '/');
  return /^(?:c|cpp|wasm|ts|js)\//u.test(normalized);
}

function classifyAssetKind(path) {
  const lower = path.toLowerCase();
  const ext = extname(lower);
  if (ext === '.wasm') return 'wasm_module';
  if (ext === '.dll' || ext === '.so' || ext === '.dylib' || /\.so(?:\.\d+)+$/u.test(lower)) return 'native_dynamic_library';
  if (ext === '.lib' || ext === '.a') return 'native_static_or_import_library';
  if (ext === '.exe') return 'native_demo_executable';
  if (ext === '.h' || ext === '.hpp' || ext === '.inl') return 'header';
  if (ext === '.js' || ext === '.ts' || ext === '.d.ts') return 'sdk_source';
  if (ext === '.json') return 'metadata';
  return 'file';
}

function inferPlatform(path, kind) {
  const lower = path.toLowerCase();
  if (kind === 'wasm_module') return 'wasm32';
  if (lower.includes('windows-x64') || lower.includes('win32-x64')) return 'windows';
  if (lower.includes('linux-x64') || lower.includes('linux-aarch64')) return 'linux';
  if (lower.includes('darwin-x64') || lower.includes('darwin-arm64') || lower.includes('macos-x86_64') || lower.includes('macos-aarch64')) return 'darwin';
  return null;
}

function inferArch(path, kind) {
  const lower = path.toLowerCase();
  if (kind === 'wasm_module') return 'wasm32';
  if (lower.includes('x64') || lower.includes('x86_64')) return 'x64';
  if (lower.includes('arm64') || lower.includes('aarch64')) return 'arm64';
  return null;
}

function readPackageMetadata(pkg, kind) {
  const packageJsonPath = resolve(pkg.dir, 'package.json');
  if (existsSync(packageJsonPath)) {
    const json = readJsonFile(packageJsonPath, `${pkg.name} package.json`);
    return {
      path: toRepo(packageJsonPath),
      version: json.version ?? null,
      entry: resolveJsExportEntry(json.exports?.['.']),
    };
  }

  return { path: null, version: null, entry: null, kind };
}

function resolveJsExportEntry(branch) {
  if (typeof branch === 'string') return branch;
  if (!branch || typeof branch !== 'object' || Array.isArray(branch)) return null;
  for (const key of ['ofsl-web', 'browser', 'import', 'default']) {
    if (!Object.hasOwn(branch, key)) continue;
    const resolved = resolveJsExportEntry(branch[key]);
    if (typeof resolved === 'string' && !resolved.endsWith('.d.ts') && !resolved.endsWith('.ts')) return resolved;
  }
  return null;
}

function buildArtifact(packageName, version, kind, artifactRoot, artifactPathRoot) {
  if (!version) {
    return null;
  }
  if (kind === 'npm') {
    const fileName = `${packageName.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
    // 消费合同保留规范相对路径，存在性只读取本次受管制品根。
    return {
      path: toRepo(resolve(artifactPathRoot, fileName)),
      exists: existsSync(resolve(artifactRoot, fileName)),
    };
  }
  return null;
}

function resolveManifestArtifactRoot(sdkManifest, sdkManifestPath, fallbackRoot, sourceRoot = repoRoot) {
  const artifactPath = sdkManifest.artifactsDir;
  if (artifactPath === undefined) return fallbackRoot;
  if (typeof artifactPath !== 'string' || artifactPath.length === 0
      || isAbsolute(artifactPath) || /^[A-Za-z]:/u.test(artifactPath)) {
    throw new Error(`SDK 交付 manifest artifactsDir 必须是仓库内相对路径：${String(artifactPath)}`);
  }
  const artifactRoot = resolve(dirname(sdkManifestPath), artifactPath);
  const relativePath = relative(sourceRoot, artifactRoot);
  if (relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    throw new Error(`SDK 交付 manifest artifactsDir 不得指向仓库外：${artifactPath}`);
  }
  return artifactRoot;
}

function readJsonFile(path, label) {
  if (!existsSync(path)) {
    throw new Error(`缺少 ${label}：${toRepo(path)}`);
  }
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function writeText(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value, 'utf8');
}

function toRepo(path) {
  const rel = relative(repoRoot, path).replaceAll('\\', '/');
  return rel.startsWith('..') ? path.replaceAll('\\', '/') : rel;
}

function samePath(first, second) {
  const left = resolve(first);
  const right = resolve(second);
  return process.platform === 'win32'
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

function parseArgs(argv, options = {}) {
  const context = resolveConsumerLayoutContext({ ...options, outputLayoutArgs: argv });
  const defaults = context.defaults;
  const result = {
    sdkManifestPath: defaults.sdkManifestPath,
    outFile: null,
    nativeAssetsOutFile: null,
    consumerDir: null,
    releaseVersion: null,
    artifactRoot: null,
    outputLayoutArgs: argv,
    help: false,
    [consumerLayoutContextKey]: context,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      result.help = true;
    } else if (arg === '--sdk-manifest') {
      result.sdkManifestPath = argv[++index];
    } else if (arg === '--out') {
      result.outFile = argv[++index];
    } else if (arg === '--native-assets-out') {
      result.nativeAssetsOutFile = argv[++index];
    } else if (arg === '--consumer-dir') {
      result.consumerDir = argv[++index];
    } else if (arg === '--release-version') {
      result.releaseVersion = argv[++index];
    } else if (arg.startsWith('--release-version=')) {
      result.releaseVersion = arg.slice('--release-version='.length);
    } else if (arg === '--artifact-root') {
      result.artifactRoot = parseArtifactRoot(argv, { rootDir: context.sourceRoot });
      index += 1;
    } else if (arg.startsWith('--artifact-root=')) {
      result.artifactRoot = parseArtifactRoot(argv, { rootDir: context.sourceRoot });
    } else if (['--output-root', '--out-dir', '--mode', '--candidate-id', '--output-target'].includes(arg)) {
      index += 1;
    } else if (['--output-root=', '--out-dir=', '--mode=', '--candidate-id=', '--output-target=']
      .some((option) => arg.startsWith(option))) {
      continue;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  if (!result.consumerDir && !result.outFile && !result.nativeAssetsOutFile && !result.help) {
    result.consumerDir = defaults.consumerDir;
  }
  return result;
}

function printHelp() {
  console.log(`用法：
  node scripts/sdk/build-consumer-manifest.mjs [--output-root <dir>] [--mode <mode>] [--candidate-id <id>]
  node scripts/sdk/build-consumer-manifest.mjs [--sdk-manifest <path>] [--out <path>]

选项：
  --output-root <dir>       指定输出基目录；也接受 --out-dir
  --mode <mode>             指定 development 或 release 输出布局
  --candidate-id <id>       指定 release 候选 ID
  --sdk-manifest <path>     指定已物化的 SDK manifest；缺省使用配置 SDK 根中的 manifest.json
  --out <path>              单独写入 consumer-manifest.json；无单文件选项时写入默认 consumer 目录
  --native-assets-out <path> 同时写入 native-assets.json
  --consumer-dir <dir>      写入 consumer-manifest.json、native-assets.json、README.md；缺省使用配置 SDK 根下的 consumer
  --release-version <v>     用 release version 覆盖 package artifact 引用，不修改 package.json
  --artifact-root <dir>     指定本次受管 NPM 制品目录，缺省使用配置输出布局的制品目录
  --help                   显示帮助
`);
}

function assertCliWriteTargets(args, environment) {
  const context = args[consumerLayoutContextKey];
  const targets = args.consumerDir
    ? ['consumer-manifest.json', 'native-assets.json', 'README.md'].map((file) => resolve(args.consumerDir, file))
    : [args.outFile, args.nativeAssetsOutFile].filter(Boolean).map((path) => resolve(path));
  for (const target of targets) {
    assertOfslMutableEvidencePath({ sourceRoot: context.sourceRoot, path: target, layout: context.layout });
    assertOwnedPath({ baseRoot: repoRoot, target, label: 'consumer CLI 写入' });
    const segments = relative(repoRoot, target).split(sep).filter(Boolean);
    let current = repoRoot;
    for (const [index, segment] of segments.entries()) {
      current = resolve(current, segment);
      let stat;
      try { stat = lstatSync(current); } catch (error) {
        if (error.code === 'ENOENT') break;
        throw error;
      }
      if (stat.isSymbolicLink()) throw new Error(`consumer CLI 写入不得经过 symlink/Junction：${current}`);
      if (index === segments.length - 1 ? !stat.isFile() : !stat.isDirectory()) {
        throw new Error(`consumer CLI 写入路径类型非法：${current}`);
      }
      if (index === segments.length - 1 && stat.nlink > 1) {
        throw new Error(`consumer CLI 写入不得覆盖硬链接：${current}`);
      }
    }
  }
  assertCandidateReportWritable(context.layout, { sourceRoot: context.sourceRoot, writePaths: targets, environment });
}

export function runBuildConsumerManifestCli(argv = process.argv.slice(2), options = {}) {
  const args = parseArgs(argv, options);
  if (args.help) {
    printHelp();
    return { args, help: true };
  }
  assertCliWriteTargets(args, options.environment ?? process.env);
  if (args.consumerDir) {
    const delivery = writeConsumerDelivery(args);
    console.log(`[OFSL sdk] consumer 交付文件已生成：${toRepo(resolve(args.consumerDir))}`);
    return { args, ...delivery };
  }
  const manifest = buildConsumerManifest(args);
  if (args.outFile) {
    writeJson(resolve(args.outFile), manifest);
    console.log(`[OFSL sdk] consumer manifest 已生成：${toRepo(resolve(args.outFile))}`);
  } else {
    console.log(JSON.stringify(manifest, null, 2));
  }
  if (args.nativeAssetsOutFile) {
    const nativeAssets = buildNativeAssetsManifest(manifest);
    writeJson(resolve(args.nativeAssetsOutFile), nativeAssets);
    console.log(`[OFSL sdk] native assets manifest 已生成：${toRepo(resolve(args.nativeAssetsOutFile))}`);
    return { args, manifest, nativeAssets };
  }
  return { args, manifest };
}

function main() {
  try {
    runBuildConsumerManifestCli();
  } catch (error) {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
