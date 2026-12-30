// OFSTD SDK/package 交付模型：只消费现有 registry、pack descriptor 与 materialize 输出。
// 这里不生成 SDK，也不复制 pack 逻辑；职责是把 package、交付面和摘要校验收敛为一个可测试模型。
import { createHash } from 'node:crypto';
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';

import {
  consumerKitPackage,
  collectModulePackDescriptors,
  repoRoot,
  runtimePackage,
} from '../../sdk/sdk-packages.mjs';
import { expectedMaterializedPaths } from '../../sdk/materialize-delivery.mjs';
import { isNativeDeliveryAsset, nativeDeliveryTargetForPath } from '../../sdk/build-consumer-manifest.mjs';
import { ofslCmakeConfigFiles } from '../../sdk/materialize-cmake-config.mjs';
import { ofstdReleaseConfigurationAtRoot } from './release-binding.mjs';
import { loadModulesRegistry, loadSdkTargetsRegistry } from '../../generator/load-sdk-targets.mjs';
import { isValidSemVer } from '../../lib/ofsl-contract-utils.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../lib/ofsl-package-plan-loader.mjs';
import { assertManagedPath, assertRegularFilePath, sha256OfCanonicalJson } from './release-utils.mjs';
import { RECEIPT_TYPES, receiptContractFailures, receiptDigestFailures } from './receipt-contract.mjs';
import { readNpmPackageMetadata } from './npm-package-metadata.mjs';

const NPM_PACKAGE_KIND = 'npm';
const RUNTIME_PACKAGE_NAME = '@openfsn/ofsl-runtime';

export function validateRootScope({ rootDir = repoRoot, spawn = spawnSync } = {}) {
  const failures = [];
  const root = resolve(rootDir);
  const git = spawn('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8', shell: false, stdio: 'pipe' });
  if (git.error || git.status !== 0 || resolve(String(git.stdout ?? '').trim()) !== root) {
    failures.push(`rootDir 不是当前 Git checkout：${root}`);
  }
  for (const path of ['package.json', 'ofsl/registry/modules.json', 'ofsl/registry/sdk-targets.json']) {
    if (!existsSync(resolve(root, path))) failures.push(`rootDir 缺少受管输入：${path}`);
  }
  return failures;
}

export function isReleaseSemver(value) {
  return isValidSemVer(value);
}

export function validatePathSafety(value) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0') || value.includes('\\')) {
    return false;
  }
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  return value.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

export function packageArtifactFileName(packageName, version) {
  if (typeof packageName !== 'string' || packageName.length === 0) throw new Error('package name 不能为空');
  if (!isReleaseSemver(version)) throw new Error(`无效 release version：${version}`);
  return `${packageName.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
}

export function createSdkPackagePlan({
  version,
  configuration,
  packageDescriptors = [],
  rootDir = repoRoot,
  artifactRoot = resolve(rootDir, 'dist', '_artifacts'),
} = {}) {
  const failures = [];
  if (!isReleaseSemver(version)) failures.push(`无效 release version：${version}`);
  let packagePlan;
  try {
    packagePlan = loadOfslPackagePlan({ rootDir });
    if (packagePlan.suiteVersion !== version) failures.push(`suite version 未绑定 source config：${version}，期望 ${packagePlan.suiteVersion}`);
  } catch (error) {
    return { status: 'NO-GO', failures: [error.message], packageSpecs: [], activeTargets: [] };
  }
  const identity = (name) => {
    const descriptor = findOfslPackage(packagePlan, name);
    return { version: descriptor.version, dependencies: ofslNpmDependencies(packagePlan, descriptor) };
  };
  if (!configuration || configuration.module !== 'ofstd') failures.push('SDK package plan 只接受 module=ofstd');
  const units = [...(configuration?.contractUnits ?? [])];
  if (units.length === 0 || new Set(units).size !== units.length) failures.push('OFSTD contractUnits 缺失或重复');
  const activeTargets = [...(configuration?.activeTargets ?? [])];
  const modulesRegistry = loadModulesRegistry({ rootDir });
  const registryCompositionTargets = [...(modulesRegistry.sdkCompositions?.ofstd?.sdkTargets ?? [])];
  if (JSON.stringify(activeTargets) !== JSON.stringify(registryCompositionTargets)) {
    failures.push(`active targets 未精确绑定 root modules.json：实际 ${JSON.stringify(activeTargets)}，期望 ${JSON.stringify(registryCompositionTargets)}`);
  }
  const targetRegistry = loadSdkTargetsRegistry({ rootDir });
  const targetById = new Map((targetRegistry.targets ?? []).map((target) => [target.id, target]));
  for (const target of activeTargets) {
    if (targetById.get(target)?.supportStatus !== 'active') failures.push(`active target 未由 root registry 标记 active：${target}`);
  }
  const packageSpecs = [
    packageSpecFromPackage({ ...runtimePackage, dir: resolve(rootDir, 'packages', 'ofsl-runtime') }, {
      name: RUNTIME_PACKAGE_NAME,
      source: 'runtimePackage',
      target: null,
      module: null,
      requiresRuntime: false,
      ...identity(RUNTIME_PACKAGE_NAME),
    }, rootDir, artifactRoot, failures),
    packageSpecFromPackage({ ...consumerKitPackage, dir: resolve(rootDir, 'packages', 'ofsl-consumer-kit') }, {
      name: '@openfsn/ofsl-consumer-kit',
      source: 'consumerKitPackage',
      target: 'consumer-kit',
      module: null,
      requiresRuntime: false,
      ...identity('@openfsn/ofsl-consumer-kit'),
    }, rootDir, artifactRoot, failures),
  ];
  for (const descriptor of packageDescriptors) {
    if (descriptor?.kind !== NPM_PACKAGE_KIND || !descriptor.pkg?.name || !descriptor.pkg?.dir) {
      failures.push('pack descriptor 缺少 npm kind/name/dir');
      continue;
    }
    const moduleName = descriptor.moduleName ?? null;
    const target = descriptor.target ?? 'ts';
    if (!activeTargets.includes(target)) {
      failures.push(`pack descriptor target 未在 active registry 中：${target}`);
    }
    const sourcePath = relative(rootDir, resolve(descriptor.pkg.dir)).replaceAll(sep, '/');
    if (!validatePathSafety(sourcePath)) {
      failures.push(`package source path 不安全：${sourcePath}`);
      continue;
    }
    let packageIdentity;
    try {
      packageIdentity = identity(descriptor.pkg.name);
    } catch (error) {
      failures.push(error.message);
      continue;
    }
    packageSpecs.push({
      name: descriptor.pkg.name,
      source: 'collectModulePackDescriptors',
      target,
      module: moduleName,
      sourcePath,
      ...packageIdentity,
      artifactPath: packageArtifactFileName(descriptor.pkg.name, packageIdentity.version),
      requiresRuntime: target === 'ts',
    });
    const artifactAbsolute = resolve(artifactRoot, packageSpecs.at(-1).artifactPath);
    packageSpecs.at(-1).artifact = artifactEvidence(artifactAbsolute, packageSpecs.at(-1).artifactPath, failures, descriptor.pkg.name, artifactRoot);
  }

  const seen = new Set();
  for (const spec of packageSpecs) {
    if (seen.has(spec.name)) failures.push(`package name 重复：${spec.name}`);
    seen.add(spec.name);
  }
  const tsPackages = packageSpecs.filter((spec) => spec.target === 'ts');
  const expectedTsModules = new Set(units);
  const actualTsModules = new Set(tsPackages.map((spec) => spec.module).filter(Boolean));
  for (const unit of expectedTsModules) {
    if (!actualTsModules.has(unit)) failures.push(`active ts package 缺失 unit：${unit}`);
  }
  for (const moduleName of actualTsModules) {
    if (!expectedTsModules.has(moduleName)) failures.push(`package 包含未登记 unit：${moduleName}`);
  }
  return { status: failures.length === 0 ? 'GO' : 'NO-GO', failures, packageSpecs, activeTargets };
}

export function buildOfstdSdkPackagePlan({
  version,
  rootDir = repoRoot,
  configuration = ofstdReleaseConfigurationAtRoot(rootDir),
  units = configuration.contractUnits,
  artifactRoot = null,
  generatedRoot = null,
  layout = null,
} = {}) {
  const paths = layout?.paths ?? layout;
  const selectedGeneratedRoot = generatedRoot ?? paths?.generated;
  const selectedArtifactRoot = artifactRoot ?? paths?.packages ?? resolve(rootDir, 'dist', '_artifacts');
  const packageOptions = { rootDir, ...(selectedGeneratedRoot ? { generatedRoot: selectedGeneratedRoot } : {}) };
  const packageDescriptors = units.flatMap((moduleName) => collectModulePackDescriptors(moduleName, packageOptions)
    .map((descriptor) => ({ ...descriptor, moduleName })));
  return createSdkPackagePlan({ version, configuration, packageDescriptors, rootDir, artifactRoot: selectedArtifactRoot });
}

export function validatePackageMetadata({
  packageRoot,
  artifactRoot,
  spec,
  expectedVersion,
  sourceRoot = null,
  lstatFn,
} = {}) {
  // 独立模型可显式提供 spec；正式校验必须传 sourceRoot 重读权威配置。
  const failures = [];
  if (!isReleaseSemver(expectedVersion)) failures.push(`无效 release version：${expectedVersion}`);
  let packageVersion = spec?.version ?? expectedVersion;
  let dependencies = spec?.dependencies ?? (spec?.requiresRuntime ? { [RUNTIME_PACKAGE_NAME]: expectedVersion } : {});
  if (sourceRoot) {
    try {
      const plan = loadOfslPackagePlan({ rootDir: sourceRoot });
      const descriptor = findOfslPackage(plan, spec?.name);
      packageVersion = descriptor.version;
      dependencies = ofslNpmDependencies(plan, descriptor);
      if (plan.suiteVersion !== expectedVersion) failures.push(`suite version 未绑定 source config：${expectedVersion}，期望 ${plan.suiteVersion}`);
      if (spec.version != null && spec.version !== packageVersion) failures.push(`${spec.name} spec version 未绑定 source config`);
      if (spec.dependencies != null && !sameDependencies(spec.dependencies, dependencies)) failures.push(`${spec.name} spec dependency 未绑定 source config`);
    } catch (error) {
      failures.push(error.message);
    }
  }
  const canonicalArtifactPath = spec?.name && isReleaseSemver(packageVersion) ? packageArtifactFileName(spec.name, packageVersion) : '';
  const artifactPathValue = spec?.artifactPath ?? (spec?.name && isReleaseSemver(packageVersion)
    ? canonicalArtifactPath
    : '');
  if (!spec?.name || !validatePathSafety(artifactPathValue)) failures.push(`package artifact path 不安全：${artifactPathValue}`);
  if (artifactPathValue !== canonicalArtifactPath) failures.push(`${spec?.name} artifact path 未绑定 package version`);
  const artifactPath = resolve(artifactRoot ?? '', artifactPathValue);
  const artifactFailures = [];
  if (!spec?.artifact || typeof spec.artifact !== 'object') {
    artifactFailures.push(`${spec?.name ?? 'package'} 缺少 canonical artifact digest/size`);
  } else if (!validatePathSafety(artifactPathValue) || !isRegularFile(artifactRoot, artifactPathValue, lstatFn)) {
    artifactFailures.push(`${spec.name} package artifact 缺失：${artifactPathValue}`);
  } else {
    const stat = statSync(artifactPath);
    const digest = sha256(artifactPath);
    if (!/^[0-9a-f]{64}$/.test(spec.artifact.sha256 ?? '') || spec.artifact.sha256 !== digest) artifactFailures.push(`${spec.name} artifact sha256 不匹配`);
    if (!Number.isInteger(spec.artifact.sizeBytes) || spec.artifact.sizeBytes !== stat.size) artifactFailures.push(`${spec.name} artifact size 不匹配`);
    if (spec.artifact.path !== artifactPathValue) artifactFailures.push(`${spec.name} artifact path 未绑定 version`);
  }
  failures.push(...artifactFailures);
  let archive = null;
  if ([RUNTIME_PACKAGE_NAME, '@openfsn/ofsl-consumer-kit'].includes(spec?.name)) {
    if (artifactFailures.length > 0 || artifactPathValue !== canonicalArtifactPath) return failures;
    try {
      archive = readNpmPackageMetadata(artifactPath);
    } catch (error) {
      failures.push(`${spec.name} artifact metadata 无效：${error.message}`);
      return failures;
    }
  }
  const packageJson = archive ? archive.manifest : readJson(resolve(packageRoot ?? '', 'package.json'), failures, `${spec?.name ?? 'package'} metadata`);
  if (!packageJson) return failures;
  const entryIsFile = (path) => archive ? archive.isFile(path) : isFile(resolve(packageRoot, path));
  const readEntry = (path) => {
    try {
      return archive ? archive.readFile(path) : readFileSync(resolve(packageRoot, path));
    } catch (error) {
      failures.push(`${spec.name} 入口读取失败：${path}（${error.message}）`);
      return Buffer.alloc(0);
    }
  };
  const entryExists = (path) => archive ? archive.exists(path) : existsSync(resolve(packageRoot, path));
  if (packageJson.name !== spec.name) failures.push(`package name 不匹配：期望 ${spec.name}，实际 ${packageJson.name}`);
  if (packageJson.version !== packageVersion) failures.push(`${spec.name} version 不匹配：${packageJson.version}，期望 ${packageVersion}`);
  if (packageJson.type !== 'module') failures.push(`${spec.name} 必须声明 type=module`);
  if (!packageJson.exports || typeof packageJson.exports !== 'object') failures.push(`${spec.name} 缺少 exports`);
  const exportPaths = collectStringLeaves(packageJson.exports);
  for (const exportPath of exportPaths) {
    if (!validatePackageRelativePath(exportPath)) {
      failures.push(`${spec.name} exports 路径不安全：${exportPath}`);
      continue;
    }
    if (!entryIsFile(exportPath)) failures.push(`${spec.name} exports 入口缺失：${exportPath}`);
    if (exportPath.endsWith('.d.ts') && (!entryIsFile(exportPath) || readEntry(exportPath).length === 0)) {
      failures.push(`${spec.name} 类型声明缺失或为空：${exportPath}`);
    }
    if (exportPath.endsWith('.js') && entryIsFile(exportPath) && !/\bexport\b|module\.exports/.test(readEntry(exportPath).toString('utf8'))) {
      failures.push(`${spec.name} JS 入口没有可加载导出：${exportPath}`);
    }
  }
  for (const field of ['main', 'types']) {
    if (typeof packageJson[field] !== 'string') continue;
    if (!validatePackageRelativePath(packageJson[field])) failures.push(`${spec.name} ${field} 路径不安全`);
    else if (!entryIsFile(packageJson[field])) failures.push(`${spec.name} ${field} 入口缺失`);
  }
  for (const entry of packageJson.files ?? []) {
    const relativePath = String(entry).replace(/\/$/, '');
    if (!validatePathSafety(relativePath)) failures.push(`${spec.name} files 路径不安全：${entry}`);
    else if (!entryExists(relativePath)) failures.push(`${spec.name} files 项缺失：${entry}`);
  }
  for (const [name, range] of Object.entries(dependencies)) {
    if (packageJson.dependencies?.[name] !== range) failures.push(`${spec.name} dependency 不匹配：${name}@${range}`);
  }
  for (const name of Object.keys(packageJson.dependencies ?? {})) {
    if ((name.startsWith('@openfsn/ofsl-') || name === '@openfsn/ofstd') && !Object.hasOwn(dependencies, name)) failures.push(`${spec.name} 包含计划外 OFSL dependency：${name}`);
  }
  return failures;
}

export function buildSdkReceiptEvidence({ packageSpecs = [], artifactRoot, deliveryRoot } = {}) {
  const closureFailures = validateSdkImportClosure(deliveryRoot);
  if (closureFailures.length > 0) throw new Error(closureFailures.join('；'));
  const deliveryManifest = readJsonOrThrow(resolve(deliveryRoot ?? '', 'manifest.json'), 'SDK delivery manifest');
  const consumerManifest = readJsonOrThrow(resolve(deliveryRoot ?? '', 'consumer', 'consumer-manifest.json'), 'consumer manifest');
  const packageArtifacts = canonicalPackageArtifacts(packageSpecs, artifactRoot);
  const manifestPaths = [...(deliveryManifest.files ?? [])].map((file) => file.path).sort();
  const actualPaths = [...walkFiles(deliveryRoot)]
    .map((path) => relative(deliveryRoot, path).replaceAll(sep, '/'))
    .filter((path) => path !== 'manifest.json')
    .sort();
  if (JSON.stringify(manifestPaths) !== JSON.stringify(actualPaths)) {
    const manifestSet = new Set(manifestPaths);
    const actualSet = new Set(actualPaths);
    const unregistered = actualPaths.filter((path) => !manifestSet.has(path));
    const missing = manifestPaths.filter((path) => !actualSet.has(path));
    throw new Error(`delivery file-set 不匹配：未登记=${unregistered.join(',') || '无'}；磁盘缺失=${missing.join(',') || '无'}`);
  }
  const deliveryFileSet = actualPaths
    .map((relativePath) => {
      const path = resolve(deliveryRoot ?? '', relativePath);
      return { path: relativePath, bytes: statSync(path).size, sha256: sha256(path) };
    });
  return {
    packageArtifacts,
    packageArtifactDigest: sha256OfCanonicalJson(packageArtifacts),
    deliveryManifestDigest: sha256OfCanonicalJson(deliveryManifest),
    consumerManifestDigest: sha256OfCanonicalJson(consumerManifest),
    acceptedDeliveryFiles: deliveryFileSet,
    deliveryFileSetDigest: sha256OfCanonicalJson(deliveryFileSet),
  };
}

export function verifySdkReceiptReadback({ receipt, packageSpecs = [], artifactRoot, deliveryRoot } = {}) {
  const failures = [];
  if (!receipt || typeof receipt !== 'object') return { status: 'NO-GO', failures: ['缺失 SDK package receipt'] };
  failures.push(...receiptContractFailures(receipt, { type: RECEIPT_TYPES.sdk, commit: receipt.sourceCommit ?? receipt.commit }));
  failures.push(...receiptDigestFailures(receipt, { label: 'SDK receipt' }));
  failures.push(...validateSdkImportClosure(deliveryRoot));
  let expected;
  try {
    expected = buildSdkReceiptEvidence({ packageSpecs, artifactRoot, deliveryRoot });
  } catch (error) {
    return { status: 'NO-GO', failures: [error.message] };
  }
  for (const field of ['packageArtifactDigest', 'deliveryManifestDigest', 'consumerManifestDigest', 'deliveryFileSetDigest']) {
    if (receipt[field] !== expected[field]) failures.push(`receipt ${field} 不匹配`);
  }
  for (const field of ['packageArtifacts', 'acceptedDeliveryFiles']) {
    if (JSON.stringify(receipt[field] ?? null) !== JSON.stringify(expected[field])) failures.push(`receipt ${field} 不匹配`);
  }
  return { status: failures.length === 0 ? 'GO' : 'NO-GO', failures };
}

export function validateSdkImportClosure(deliveryRoot, { lstatFn } = {}) {
  const failures = [];
  const root = resolve(deliveryRoot ?? '');
  if (!deliveryRoot || !existsSync(root)) return ['SDK delivery root 缺失，无法验证 import closure'];
  try {
    assertManagedPath('.', { rootDir: root, kind: 'directory', ...(lstatFn ? { lstatFn } : {}) });
    for (const file of walkFiles(root, lstatFn)) {
      const relativePath = relative(root, file).replaceAll(sep, '/');
      if (!/^(?:modules\/[^/]+\/(?:ts\/dist|ts\/runtime\/dist|ts\/types\/(?:default|web)|types\/(?:default|web)|js)|ts\/runtime\/dist)\/.*\.(?:js|mjs|ts|d\.ts)$/.test(relativePath)) continue;
      const source = readFileSync(file, 'utf8');
      const sourceDir = resolve(file, '..');
      const imports = [...source.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)].map((match) => match[1]);
      for (const importPath of imports) {
        const target = resolve(sourceDir, importPath);
        const targetRelation = relative(root, target);
        if (targetRelation !== '' && (targetRelation === '..' || targetRelation.startsWith(`..${sep}`) || isAbsolute(targetRelation))) {
          failures.push(`SDK internal import closure 越出 delivery root：${relativePath} -> ${importPath}`);
          continue;
        }
        const candidates = [target, `${target}.js`, `${target}.d.ts`, resolve(target, 'index.js')];
        if (!candidates.some((candidate) => existsSync(candidate))) {
          failures.push(`SDK internal import closure 缺失：${relativePath} -> ${importPath}`);
        }
      }
    }
  } catch (error) {
    failures.push(`SDK internal import closure 路径不可接受：${error.message}`);
  }
  return [...new Set(failures)];
}

export function validateDeliveryManifest({ deliveryRoot, configuration, rootDir = repoRoot, generatedRoot = null, layout = null } = {}) {
  const failures = [];
  const manifestPath = resolve(deliveryRoot ?? '', 'manifest.json');
  const manifest = readJson(manifestPath, failures, 'SDK delivery manifest');
  if (!manifest) return failures;
  if (manifest.module !== 'ofstd') failures.push(`SDK delivery manifest module 必须为 ofstd，实际 ${manifest.module}`);
  assertExactArray(manifest.modules, configuration?.contractUnits ?? [], failures, 'SDK delivery modules');
  if (!Array.isArray(manifest.files)) {
    failures.push('SDK delivery manifest 缺少 files[]');
    return failures;
  }
  const seen = new Set();
  for (const file of manifest.files) {
    const path = file?.path;
    if (!validatePathSafety(path)) {
      failures.push(`delivery file path 不安全：${path}`);
      continue;
    }
    if (seen.has(path)) failures.push(`delivery file path 重复：${path}`);
    seen.add(path);
    if (/^modules\/[^/]+\/(?:c|cpp)\/(?:bin|lib)\//.test(path)) {
      const cmake = /^modules\/([^/]+)\/cpp\/lib\/cmake\/OFSL\/([^/]+)$/u.exec(path);
      const isCmakeMetadata = cmake && (configuration?.contractUnits ?? []).includes(cmake[1]) && ofslCmakeConfigFiles.includes(cmake[2]);
      if (!isCmakeMetadata && !isNativeDeliveryAsset(path, configuration?.contractUnits ?? [])) {
        failures.push(`delivery native 文件扩展未登记：${path}`);
      }
    }
    const absolutePath = resolve(deliveryRoot, path);
    if (!isFile(absolutePath)) {
      failures.push(`delivery file 缺失：${path}`);
      continue;
    }
    const stat = statSync(absolutePath);
    if (!Number.isInteger(file.bytes) || file.bytes !== stat.size) failures.push(`delivery file bytes 不匹配：${path}`);
    if (!/^[0-9a-f]{64}$/.test(file.sha256 ?? '') || file.sha256 !== sha256(absolutePath)) failures.push(`delivery file sha256 不匹配：${path}`);
  }
  let requiredPaths = [];
  try {
    const selectedGeneratedRoot = generatedRoot ?? (layout?.paths ?? layout)?.generated;
    requiredPaths = expectedMaterializedPaths({
      deliveryRoot,
      moduleNames: configuration?.contractUnits ?? [],
      rootDir,
      ...(selectedGeneratedRoot ? { generatedRoot: selectedGeneratedRoot } : {}),
      ...((layout?.paths ?? layout)?.libraries ? { nativeRoot: resolve((layout.paths ?? layout).libraries, 'native') } : {}),
    });
  } catch (error) {
    failures.push(`SDK delivery surface 无法从 registry 推导：${error.message}`);
  }
  for (const requiredPath of requiredPaths) if (!seen.has(requiredPath)) failures.push(`active SDK delivery 缺少 required 文件：${requiredPath}`);
  let diskFiles = [];
  try {
    diskFiles = [...walkFiles(deliveryRoot)]
      .map((path) => relative(deliveryRoot, path).replaceAll(sep, '/'))
      .filter((path) => path !== 'manifest.json');
  } catch (error) {
    failures.push(`delivery 磁盘扫描路径不可接受：${error.message}`);
  }
  for (const path of diskFiles) if (!seen.has(path)) failures.push(`delivery 磁盘文件未登记：${path}`);
  for (const path of seen) if (!diskFiles.includes(path)) failures.push(`delivery manifest 文件不在磁盘：${path}`);
  return failures;
}

export function validateNativeAllowlist({ deliveryRoot, consumerManifest, configuration } = {}) {
  const failures = [];
  const units = new Set(configuration?.contractUnits ?? []);
  const nativeAssets = consumerManifest?.nativeAssets ?? [];
  const assetPaths = new Set(nativeAssets.map((asset) => asset?.path));
  const deliveryManifest = readJson(resolve(deliveryRoot ?? '', 'manifest.json'), failures, 'SDK delivery manifest');
  const expectedPaths = new Set((deliveryManifest?.files ?? [])
    .map((file) => file?.path)
    .filter((path) => isNativeDeliveryAsset(path, [...units])));
  for (const path of expectedPaths) if (!assetPaths.has(path)) failures.push(`consumer nativeAssets 缺少 owner 文件：${path}`);
  for (const path of assetPaths) {
    if (!expectedPaths.has(path)) failures.push(`consumer nativeAssets 包含未由 delivery owner 生成的文件：${path}`);
  }
  for (const asset of nativeAssets) {
    const path = asset?.path;
    if (!validatePathSafety(path)) {
      failures.push(`native asset path 不安全：${path}`);
      continue;
    }
    const match = /^modules\/([^/]+)\/(c|cpp)\//.exec(path);
    if (!isNativeDeliveryAsset(path, [...units])) {
      failures.push(`native asset 扩展未登记：${path}`);
      continue;
    }
    const ownerTarget = nativeDeliveryTargetForPath(path);
    if (ownerTarget !== asset?.target) {
      failures.push(`native asset target 未精确绑定 owner：${path}`);
    }
    if (ownerTarget === 'ts') {
      if (!isFile(resolve(deliveryRoot ?? '', path))) failures.push(`native asset 文件缺失：${path}`);
      continue;
    }
    if (!match || !units.has(match[1]) || ownerTarget !== asset?.target) {
      failures.push(`native asset 超出 active C/C++ owner allowlist：${path}`);
    }
    if (!['core_c_api', 'cpp_sdk', 'ts'].includes(asset?.target)) failures.push(`native asset target 未登记：${path}`);
    if (!isFile(resolve(deliveryRoot ?? '', path))) failures.push(`native asset 文件缺失：${path}`);
  }
  return failures;
}

export function validateActiveConsumerManifest({ consumerManifest, configuration, consumerValidator } = {}) {
  const failures = [];
  if (!consumerManifest || typeof consumerManifest !== 'object') return ['缺失 consumer manifest'];
  if (typeof consumerValidator === 'function') failures.push(...consumerValidator(consumerManifest));
  const targetIds = (consumerManifest.targets ?? []).map((target) => typeof target === 'string' ? target : target?.id);
  assertExactArray(targetIds, configuration?.activeTargets ?? [], failures, 'consumer manifest active targets');
  return failures;
}

export function validateSdkPackageStage({
  sourceRoot = repoRoot,
  artifactRoot = resolve(sourceRoot, 'dist', '_artifacts'),
  deliveryRoot = resolve(sourceRoot, 'dist', 'sdk'),
  expectedVersion,
  configuration,
  packageSpecs = [],
  consumerManifest,
  consumerValidator,
  generatedRoot = null,
  layout = null,
} = {}) {
  const failures = [];
  const contractUnits = new Set(configuration?.contractUnits ?? []);
  for (const spec of packageSpecs) {
    let packageRoot = resolve(sourceRoot, spec.sourcePath);
    if (spec.target === 'ts') {
      if (typeof spec.module !== 'string'
        || spec.module.includes('/')
        || spec.module.includes('\\')
        || !contractUnits.has(spec.module)) {
        failures.push(`TS package module 未登记在 OFSTD contractUnits：${JSON.stringify(spec.module)}`);
        continue;
      }
      packageRoot = resolve(deliveryRoot, 'modules', spec.module, 'ts');
    }
    failures.push(...validatePackageMetadata({
      packageRoot,
      artifactRoot,
      spec,
      expectedVersion,
      sourceRoot,
    }));
  }
  failures.push(...validateDeliveryManifest({ deliveryRoot, configuration, rootDir: sourceRoot, generatedRoot, layout }));
  const manifest = consumerManifest ?? readJson(resolve(deliveryRoot, 'consumer', 'consumer-manifest.json'), failures, 'consumer manifest');
  failures.push(...validateActiveConsumerManifest({ consumerManifest: manifest, configuration, consumerValidator }));
  failures.push(...validateNativeAllowlist({ deliveryRoot, consumerManifest: manifest, configuration }));
  return {
    status: failures.length === 0 ? 'GO' : 'NO-GO',
    failures: [...new Set(failures)],
    packageCount: packageSpecs.length,
    activeTargets: [...(configuration?.activeTargets ?? [])],
  };
}

function packageSpecFromPackage(pkg, fields, rootDir = repoRoot, artifactRoot = resolve(rootDir, 'dist', '_artifacts'), failures = []) {
  const sourcePath = relative(rootDir, resolve(pkg.dir)).replaceAll(sep, '/');
  const artifactPath = packageArtifactFileName(fields.name, fields.version);
  const spec = {
    ...fields,
    sourcePath,
    artifactPath,
  };
  spec.artifact = artifactEvidence(resolve(artifactRoot, artifactPath), artifactPath, failures, fields.name, artifactRoot);
  return spec;
}

function sameDependencies(actual, expected) {
  const entries = (value) => Object.entries(value).sort(([left], [right]) => left.localeCompare(right));
  return JSON.stringify(entries(actual)) === JSON.stringify(entries(expected));
}

function validatePackageRelativePath(value) {
  return typeof value === 'string' && value.startsWith('./') && validatePathSafety(value.slice(2));
}

function collectStringLeaves(value, result = []) {
  if (typeof value === 'string') result.push(value);
  else if (Array.isArray(value)) for (const child of value) collectStringLeaves(child, result);
  else if (value && typeof value === 'object') for (const child of Object.values(value)) collectStringLeaves(child, result);
  return result;
}

function assertExactArray(actual, expected, failures, label) {
  if (JSON.stringify(actual ?? null) !== JSON.stringify(expected ?? [])) {
    failures.push(`${label} 未精确绑定 registry：实际 ${JSON.stringify(actual)}，期望 ${JSON.stringify(expected)}`);
  }
}

function readJson(path, failures, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    failures.push(`${label} 缺失或 JSON 无效：${path}（${error.message}）`);
    return null;
  }
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function artifactEvidence(path, relativePath, failures, name, rootDir) {
  if (!isRegularFile(rootDir, relativePath)) {
    failures.push(`${name} package artifact 缺失：${relativePath}`);
    return { path: relativePath };
  }
  return { path: relativePath, sha256: sha256(path), sizeBytes: statSync(path).size };
}

function canonicalPackageArtifacts(packageSpecs, artifactRoot) {
  return packageSpecs.map((spec) => {
    if (!spec?.artifact || !/^[0-9a-f]{64}$/.test(spec.artifact.sha256 ?? '') || !Number.isInteger(spec.artifact.sizeBytes)) {
      throw new Error(`package ${spec?.name ?? '[unknown]'} 缺少可复用 artifact digest/size`);
    }
    const actualPath = resolve(artifactRoot ?? '', spec.artifact.path);
    assertRegularFilePath(spec.artifact.path, { rootDir: artifactRoot });
    const actualStat = statSync(actualPath);
    const actualSha256 = sha256(actualPath);
    return {
      name: spec.name,
      module: spec.module,
      target: spec.target,
      path: spec.artifact.path,
      sha256: actualSha256,
      sizeBytes: actualStat.size,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function readJsonOrThrow(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`${label} 缺失或 JSON 无效：${path}（${error.message}）`);
  }
}

function* walkFiles(dir, lstatFn) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    const metadata = assertManagedPath(entry.name, { rootDir: dir, kind: 'any', ...(lstatFn ? { lstatFn } : {}) });
    if (metadata.isDirectory()) yield* walkFiles(path, lstatFn);
    else if (entry.isFile()) yield path;
    else throw new Error(`delivery 路径必须是普通文件或目录：${path}`);
  }
}

function isRegularFile(rootDir, relativePath, lstatFn) {
  try {
    assertRegularFilePath(relativePath, { rootDir, ...(lstatFn ? { lstatFn } : {}) });
    return true;
  } catch {
    return false;
  }
}
