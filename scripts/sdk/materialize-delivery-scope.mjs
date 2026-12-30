import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { isNativeDeliveryAsset } from './build-consumer-manifest.mjs';
import { listModuleNames } from '../generator/load-sdk-targets.mjs';
import { repoRoot } from './sdk-packages.mjs';
import { isOrdinaryV2ReleaseVersion } from '../release/lib/release-version-classification.mjs';

const legacyModuleNames = new Set(['crypto', 'crypto_primitives']);
const deliveryRoot = resolve(repoRoot, 'dist', 'sdk');

export function createAfterWriteHook(callback) {
  if (callback === undefined || callback === null) return () => {};
  if (typeof callback !== 'function') throw new TypeError('afterWrite 必须是回调函数');
  return (phase) => callback(phase);
}

export function assertSafeDeliveryRoot(targetRoot, { deliverySurface = 'full', configuredRoot = deliveryRoot } = {}) {
  const relativePath = relative(repoRoot, targetRoot).replaceAll('\\', '/');
  const configuredRelative = relative(configuredRoot, targetRoot);
  const isConfiguredPath = configuredRelative === ''
    || (configuredRelative !== '..' && !configuredRelative.startsWith(`..${sep}`) && !isAbsolute(configuredRelative));
  const isTempPath = relativePath === 'temp' || relativePath.startsWith('temp/');
  if (deliverySurface === 'native-cpp' && !isTempPath) {
    throw new Error(`native-cpp 交付面只允许写入 temp/**：${relativePath || '.'}`);
  }
  if (deliverySurface === 'wasm-ts' && (!relativePath.startsWith('temp/')
      || (existsSync(targetRoot) && !lstatSync(targetRoot).isDirectory()))) {
    throw new Error(`wasm-ts 投影只允许写入 temp/** 普通子目录：${relativePath || '.'}`);
  }
  if (!isConfiguredPath && !isTempPath) {
    throw new Error(`自定义 delivery root 必须位于配置 SDK 根或 temp/**：${relativePath || '.'}`);
  }
  assertOwnedPath({ baseRoot: repoRoot, target: targetRoot, label: relativePath });
}

export function assertOrdinaryCandidateDeliveryRoot(layout, targetRoot, profileName, deliverySurface) {
  const paths = layout?.paths ?? layout;
  if (paths?.mode !== 'release' || deliverySurface !== 'full' || !isOrdinaryV2ReleaseVersion(paths.version)) return;
  const matches = [paths.sdk, resolve(paths.sdk, 'modules', profileName)]
    .some((candidate) => relative(resolve(candidate), resolve(targetRoot)) === '');
  if (!matches) throw new Error('普通候选完整 SDK 必须写入当前布局的 SDK 或对应 profile 根');
}

export function clearSelectedMaterializedSurfaces({
  deliveryRoot: targetRoot,
  moduleNames,
  compositionName = null,
  deliverySurface = 'full',
}) {
  for (const path of selectedDeliverySurfacePaths({ moduleNames, compositionName, deliverySurface })) {
    removeOwnedDeliveryPath(targetRoot, path);
  }
}

export function preserveSelectedDeliverySurfaces({
  repoRoot: root = repoRoot,
  deliveryRoot: targetRoot,
  moduleNames,
  compositionName = null,
  deliverySurface = 'full',
}) {
  const tempRoot = resolve(root, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const snapshotRoot = mkdtempSync(resolve(tempRoot, 'materialize-scoped-rollback-'));
  const paths = selectedDeliverySurfacePaths({
    includeMetadata: true,
    moduleNames,
    compositionName,
    deliverySurface,
  });
  try {
    for (const relativePath of paths) {
      const source = resolve(targetRoot, relativePath);
      if (!existsSync(source)) continue;
      assertOwnedPath({ baseRoot: targetRoot, target: source, label: relativePath });
      const target = resolve(snapshotRoot, relativePath);
      mkdirSync(dirname(target), { recursive: true });
      cpSync(source, target, { recursive: true });
    }
  } catch (error) {
    rmSync(snapshotRoot, { recursive: true, force: true });
    throw error;
  }
  let closed = false;
  return {
    commit() {
      if (closed) return;
      closed = true;
      rmSync(snapshotRoot, { recursive: true, force: true });
    },
    restore() {
      if (closed) return;
      closed = true;
      for (const path of paths) removeOwnedDeliveryPath(targetRoot, path);
      for (const relativePath of paths) {
        const source = resolve(snapshotRoot, relativePath);
        if (!existsSync(source)) continue;
        const target = resolve(targetRoot, relativePath);
        mkdirSync(dirname(target), { recursive: true });
        cpSync(source, target, { recursive: true });
      }
      rmSync(snapshotRoot, { recursive: true, force: true });
    },
  };
}

export function captureMaterializedNativeAssets(root, moduleNames = listModuleNames()) {
  const assets = new Map();
  if (!existsSync(root)) return assets;
  for (const path of walkDeliveryTree(root)) {
    const relativePath = relative(root, path).replaceAll('\\', '/');
    if (!isPreservableNativeDeliveryAsset(relativePath, moduleNames) || !statSync(path).isFile()) continue;
    assets.set(relativePath, readFileSync(path));
  }
  return assets;
}

export function restoreMissingMaterializedNativeAssets(root, assets, moduleNames = listModuleNames()) {
  for (const [relativePath, bytes] of assets) {
    if (!isPreservableNativeDeliveryAsset(relativePath, moduleNames)) continue;
    const target = resolve(root, relativePath);
    assertOwnedPath({ baseRoot: root, target, label: relativePath });
    if (existsSync(target)) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
}

export function* walkDeliveryTree(root, displayRoot = root) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`SDK 交付目录禁止 symlink/Junction：${relative(displayRoot, path).replaceAll('\\', '/')}`);
    }
    if (entry.isDirectory()) yield* walkDeliveryTree(path, displayRoot);
    else yield path;
  }
}

function selectedDeliverySurfacePaths({
  includeMetadata = false,
  moduleNames,
  compositionName = null,
}) {
  const paths = [];
  for (const moduleName of moduleNames) paths.push(`modules/${moduleName}`);
  if (moduleNames.some((name) => legacyModuleNames.has(name))) {
    // 旧顶层镜像只保留在清理/回滚所有权中；新交付仅写入 modules/<unit>。
    paths.push('c', 'cpp', 'wasm', 'ts', 'js');
  }
  if (moduleNames.includes('foundation') || moduleNames.some((name) => legacyModuleNames.has(name))) paths.push('demo');
  if (compositionName) paths.push(`compositions/${compositionName}`);
  paths.push('consumer');
  if (includeMetadata) paths.push('README.md', 'manifest.json');
  return [...new Set(paths)];
}

function removeOwnedDeliveryPath(root, relativePath) {
  const target = resolve(root, relativePath);
  assertOwnedPath({ baseRoot: root, target, label: relativePath });
  rmSync(target, { recursive: true, force: true });
}

function isPreservableNativeDeliveryAsset(path, moduleNames) {
  return /^modules\/[^/]+\/(?:c|cpp)\/(?:bin|lib)\/(?:windows-x64|linux-(?:x64|aarch64)|macos-(?:x86_64|aarch64))\//.test(path)
    && isNativeDeliveryAsset(path, moduleNames);
}
