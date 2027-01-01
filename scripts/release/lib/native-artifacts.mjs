import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { assertRegularFilePath, repoRoot } from './release-utils.mjs';
import { RECEIPT_TYPES, receiptContractFailures, resolveTargetContract } from './receipt-contract.mjs';
import { nativeBinaryArtifactSpecs, NATIVE_RELEASE_PLATFORMS } from '../../native/native-artifact-specs.mjs';
import { loadModulesRegistry } from '../../generator/load-sdk-targets.mjs';
import { loadOfslPackagePlan } from '../../lib/ofsl-package-plan-loader.mjs';
import { getOfslNativeLibraryPlan } from '../../lib/ofsl-package-plan.mjs';
import { resolveOfslOutputLayout } from '../../lib/ofsl-output-layout.mjs';
import { listCppSdkOwnerHeaderClosure } from '../../sdk/materialize-delivery-inventory.mjs';

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
export const REQUIRED_NATIVE_RUNTIME_PLATFORMS = NATIVE_RELEASE_PLATFORMS;

export function expectedNativeArtifactSpecs({
  units,
  platform = process.platform,
  arch = process.arch,
  requiredPlatforms = null,
  rootDir = repoRoot,
  packagePlan,
  nativeRoot,
  staticLinkClosures = {},
} = {}) {
  rootDir ??= repoRoot;
  if (!Array.isArray(units) || units.length === 0) {
    throw new Error('native artifact units 必须是非空数组');
  }
  const targets = Array.isArray(requiredPlatforms) && requiredPlatforms.length > 0
    ? requiredPlatforms
    : [{ platform, arch }];
  packagePlan ??= loadOfslPackagePlan({ rootDir: rootDir ?? repoRoot });
  const registry = loadModulesRegistry({ rootDir });
  const defaultGeneratedRoot = resolveOfslOutputLayout({ sourceRoot: rootDir, outputBaseRoot: rootDir }).paths.generated;
  const specs = targets.flatMap((target) => units.flatMap((unit) => [
    ...nativeBinaryArtifactSpecs({
      unit,
      platform: target.platform,
      arch: target.arch,
      releasePlatform: target.releasePlatform,
      library: getOfslNativeLibraryPlan(packagePlan, [`unit:${unit}`])[0],
      staticLinkClosure: staticLinkClosures[getOfslNativeLibraryPlan(packagePlan, [`unit:${unit}`])[0].id],
      nativeRoot: nativeRoot ?? (target.releasePlatform ? resolve(rootDir, 'dist/native', target.releasePlatform, 'build/native')
        : resolve(resolveOfslOutputLayout({ sourceRoot: rootDir, outputBaseRoot: rootDir }).paths.libraries, 'native')),
    }).map(({ deliveryKind: _deliveryKind, deliveryDirectory: _deliveryDirectory, ...spec }) => spec),
    ...cppSdkSpecs(unit, target.platform, target.arch, target.releasePlatform, {
      rootDir,
      registry,
      generatedRoot: target.releasePlatform ? resolve(rootDir, 'dist/native', target.releasePlatform, 'dist') : defaultGeneratedRoot,
    }),
  ]));
  return [...new Map(specs.map((spec) => [spec.path, spec])).values()];
}

export function inspectNativeArtifacts(specs, fileInfo) {
  const artifacts = [];
  const failures = [];
  for (const spec of specs) {
    const info = fileInfo(spec.path);
    if (!info?.exists) {
      failures.push(`artifact 缺失：${spec.path}`);
      continue;
    }
    if (info.isSymbolicLink || info.isJunction || info.isFile === false) {
      failures.push(`artifact 拒绝 symlink/junction/非普通文件：${spec.path}`);
      continue;
    }
    if (!Number.isInteger(info.sizeBytes) || info.sizeBytes <= 0) {
      failures.push(`artifact sizeBytes 无效：${spec.path}`);
      continue;
    }
    if (!SHA256_PATTERN.test(info.sha256 ?? '')) {
      failures.push(`artifact sha256 无效：${spec.path}`);
      continue;
    }
    artifacts.push({
      ...spec,
      sha256: info.sha256,
      sizeBytes: info.sizeBytes,
    });
  }
  return { artifacts, failures };
}

export function validateNativeReleaseReceipt(receipt, {
  version,
  commit,
  platform = process.platform,
  arch = process.arch,
  expectedArtifactPaths,
  rootDir = null,
  configuration = null,
} = {}) {
  const failures = [];
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    return ['native artifact receipt 缺失或不是对象'];
  }
  if (receipt.version !== version) failures.push('version 不匹配');
  failures.push(...receiptContractFailures(receipt, { type: RECEIPT_TYPES.native, commit }));
  if (!isRealCommit(receipt.commit) || receipt.commit !== commit) failures.push('commit 不匹配或无效');
  if (receipt.platform !== platform) failures.push('platform 不匹配');
  if (receipt.arch !== arch) failures.push('arch 不匹配');
  if (receipt.worktreeStatus !== undefined && receipt.worktreeStatus !== '') {
    failures.push('receipt 必须绑定 clean checkout');
  }
  const targetContract = resolveTargetContract({ rootDir: rootDir ?? repoRoot, configuration });
  if (!sameStringSet(receipt.activeTargets, targetContract.activeTargets)) {
    failures.push('active targets 未绑定 TS/C++');
  }
  if (!sameStringSet(receipt.frozenTargetsNotStartedByDefault, targetContract.frozenTargets)) {
    failures.push('frozen targets 未证明默认不启动');
  }

  const artifacts = Array.isArray(receipt.artifacts) ? receipt.artifacts : [];
  const seen = new Set();
  for (const artifact of artifacts) {
    if (typeof artifact?.path !== 'string' || artifact.path.length === 0) {
      failures.push('artifact 缺少 path');
      continue;
    }
    if (seen.has(artifact.path)) failures.push(`artifact 重复：${artifact.path}`);
    seen.add(artifact.path);
    if (!SHA256_PATTERN.test(artifact.sha256 ?? '')) failures.push(`artifact sha256 无效：${artifact.path}`);
    if (!Number.isInteger(artifact.sizeBytes) || artifact.sizeBytes <= 0) {
      failures.push(`artifact sizeBytes 无效：${artifact.path}`);
    }
    try {
      if (!rootDir) continue;
      assertRegularFilePath(artifact.path, { rootDir });
      const bytes = readFileSync(resolve(rootDir, artifact.path));
      const actualHash = createHash('sha256').update(bytes).digest('hex');
      const actualSize = lstatSync(resolve(rootDir, artifact.path)).size;
      if (artifact.sha256 !== actualHash) failures.push(`artifact sha256 与磁盘不一致：${artifact.path}`);
      if (artifact.sizeBytes !== actualSize) failures.push(`artifact sizeBytes 与磁盘不一致：${artifact.path}`);
    } catch (error) {
      failures.push(`artifact readback 不可接受：${artifact.path}（${error.message}）`);
    }
  }
  for (const path of expectedArtifactPaths ?? []) {
    if (!seen.has(path)) failures.push(`artifact 缺失：${path}`);
  }
  for (const path of seen) {
    if (Array.isArray(expectedArtifactPaths) && !expectedArtifactPaths.includes(path)) {
      failures.push(`artifact 非预期：${path}`);
    }
  }
  return failures;
}

export function nativeReceiptPath({ version, platform, arch }) {
  return `temp/ofstd-release/${version}/native/${platform}-${arch}/native-artifacts-receipt.json`;
}

export function validateRequiredNativeReleaseReceipts({
  receiptsByTarget,
  version,
  commit,
  units,
  requiredPlatforms = REQUIRED_NATIVE_RUNTIME_PLATFORMS,
  rootDir = repoRoot,
} = {}) {
  const failures = [];
  if (!Array.isArray(units) || units.length === 0) {
    return ['native readback units 必须是非空数组'];
  }
  const lookup = normalizeReceiptLookup(receiptsByTarget);
  for (const target of requiredPlatforms) {
    const receipt = lookup.get(target.releasePlatform)
      ?? lookup.get(`${target.platform}-${target.arch}`);
    if (!receipt) {
      failures.push(`required native receipt 缺失：${target.releasePlatform} (${nativeReceiptPath({
        version,
        platform: target.platform,
        arch: target.arch,
      })})`);
      continue;
    }
    const expectedArtifactPaths = expectedNativeArtifactSpecs({
      units,
      requiredPlatforms: [target],
      rootDir,
    }).map((spec) => spec.path);
    for (const failure of validateNativeReleaseReceipt(receipt, {
      version,
      commit,
      platform: target.platform,
      arch: target.arch,
      expectedArtifactPaths,
      rootDir,
    })) {
      failures.push(`${target.releasePlatform}: ${failure}`);
    }
  }
  return failures;
}

function normalizeReceiptLookup(receiptsByTarget) {
  if (receiptsByTarget instanceof Map) {
    return receiptsByTarget;
  }
  if (receiptsByTarget && typeof receiptsByTarget === 'object' && !Array.isArray(receiptsByTarget)) {
    return new Map(Object.entries(receiptsByTarget));
  }
  return new Map();
}

// v3 全量 Header-Only 零 STL C++ SDK 仅校验 .hpp/.inl 头文件闭包与纯 C ABI 库，不再存在任何 dist/cpp_sdk/*/*.cpp 产物。
function cppSdkSpecs(unit, platform, arch, releasePlatform = null, { rootDir = repoRoot, registry = null, generatedRoot = null } = {}) {
  const prefix = releasePlatform ? `dist/native/${releasePlatform}/` : '';
  const surface = registry?.modules?.[unit]?.sdkSurface ?? pascalCase(unit);
  const baseHeaders = unit === 'foundation'
    ? [`${surface}.hpp`, 'SecureRandom.hpp', 'Version.hpp', 'Capability.hpp', 'Status.hpp']
    : [`${surface}.hpp`, `${surface}Types.hpp`];
  const headerSet = new Set(baseHeaders);
  const resolvedGeneratedRoot = generatedRoot ?? resolve(rootDir, 'dist');
  if (existsSync(resolve(resolvedGeneratedRoot, 'cpp_sdk', unit, `${surface}.hpp`))) {
    for (const header of listCppSdkOwnerHeaderClosure(unit, surface, resolvedGeneratedRoot, rootDir)) {
      if (header !== 'OFSLError.hpp') headerSet.add(header);
    }
  }
  return [...headerSet].sort().map((file) => ({
    path: `${prefix}dist/cpp_sdk/${unit}/${file}`,
    kind: 'sdk',
    module: unit,
    platform,
    arch,
    role: 'cpp-sdk-header',
  }));
}

function pascalCase(value) {
  return String(value)
    .split('_')
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join('');
}

function isRealCommit(value) {
  return COMMIT_PATTERN.test(value ?? '') && !/^0{40}$/.test(value ?? '');
}

function sameStringSet(actual, expected) {
  return Array.isArray(actual)
    && Array.isArray(expected)
    && JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort());
}
