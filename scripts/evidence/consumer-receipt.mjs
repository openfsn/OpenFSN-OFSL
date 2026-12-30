import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

import {
  assertManagedPath,
  assertReleaseVersion,
  runReleaseProcess,
  sha256OfCanonicalJson,
} from '../release/lib/release-utils.mjs';

export class ConsumerEnvironmentUnavailableError extends Error {}

export function classifyConsumerFailure(error) {
  return error instanceof ConsumerEnvironmentUnavailableError ? 'blocked' : 'fail';
}

export function createArtifactManifestBinding(files) {
  if (!Array.isArray(files)) throw new TypeError('artifact manifest files 必须是数组');
  const normalized = files.map((file) => {
    const path = String(file?.path ?? '').replaceAll('\\', '/');
    const sha256 = String(file?.sha256 ?? '').toLowerCase();
    const bytes = Number(file?.bytes);
    if (!path || path.startsWith('/') || path.split('/').includes('..')) {
      throw new Error(`artifact manifest path 无效：${path}`);
    }
    if (!/^[0-9a-f]{64}$/u.test(sha256)) throw new Error(`artifact manifest sha256 无效：${path}`);
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error(`artifact manifest bytes 无效：${path}`);
    return { path, sha256, bytes };
  }).sort((left, right) => compareCodeUnits(left.path, right.path));
  if (new Set(normalized.map(({ path }) => path)).size !== normalized.length) {
    throw new Error('artifact manifest 包含重复 path');
  }
  return { files: normalized, digest: sha256Json(normalized) };
}

export function loadCandidateArtifactManifestBinding({
  rootDir,
  manifestPath,
  moduleName,
  releaseVersion,
  sourceHead,
  expectedDigest = null,
} = {}) {
  const root = resolve(rootDir);
  const relativePath = normalizeCandidateManifestPath(manifestPath);
  const firstSegment = relativePath.split('/')[0]?.toLowerCase();
  if (firstSegment !== 'temp' && firstSegment !== 'reports') {
    throw new Error(`候选 artifact manifest 必须位于 repo temp/** 或 reports/**：${relativePath}`);
  }
  assertManagedPath(relativePath, { rootDir: root, kind: 'file' });
  const manifest = parseCandidateManifest(readFileSync(resolve(root, relativePath), 'utf8'), relativePath);
  if (manifest.module !== moduleName) {
    throw new Error(`候选 artifact manifest 模块不匹配：${manifest.module ?? 'missing'} != ${moduleName}`);
  }
  if (manifest.version !== releaseVersion) {
    throw new Error(`候选 artifact manifest 版本不匹配：${manifest.version ?? 'missing'} != ${releaseVersion}`);
  }
  if (sourceHead !== undefined && manifest.gitCommit !== sourceHead) {
    throw new Error(`候选 artifact manifest source head 不匹配：${manifest.gitCommit} != ${sourceHead}`);
  }
  const digest = sha256OfCanonicalJson(manifest);
  if (expectedDigest !== null && expectedDigest !== undefined) {
    if (!/^[0-9a-f]{64}$/u.test(String(expectedDigest))) {
      throw new Error(`候选 artifact manifest digest 无效：${String(expectedDigest)}`);
    }
    if (digest !== String(expectedDigest).toLowerCase()) {
      throw new Error(`候选 artifact manifest digest 不匹配：${digest} != ${String(expectedDigest).toLowerCase()}`);
    }
  }
  return {
    path: relativePath,
    module: manifest.module,
    version: manifest.version,
    gitCommit: manifest.gitCommit,
    files: manifest.artifacts.map((artifact) => ({
      path: artifact.path,
      sha256: artifact.sha256,
      bytes: artifact.sizeBytes,
    })),
    digest,
  };
}

export function createGitSourceTreeBinding(rootDir) {
  const root = resolve(rootDir);
  const head = runGit(root, ['rev-parse', 'HEAD']).trim();
  const headTree = runGit(root, ['rev-parse', 'HEAD^{tree}']).trim();
  if (!/^[0-9a-f]{40}$/u.test(head) || !/^[0-9a-f]{40}$/u.test(headTree)) {
    throw new Error('source tree Git HEAD 或 tree identity 无效');
  }
  const dirtyFiles = collectDirtyFileRecords(
    root,
    runGit(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']),
  );
  return {
    head,
    headTree,
    dirty: dirtyFiles.length > 0,
    dirtyFiles,
    digest: sha256Json({ headTree, dirtyFiles }),
  };
}

function collectDirtyFileRecords(root, status) {
  const entries = status.split('\0').filter(Boolean);
  const records = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const state = entry.slice(0, 2);
    const path = entry.slice(3);
    let previousPath = null;
    if (state.includes('R') || state.includes('C')) {
      previousPath = entries[index + 1] ?? null;
      index += 1;
    }
    const absolute = resolve(root, path);
    const isFile = existsSync(absolute) && lstatSync(absolute).isFile();
    records.push({
      path: relative(root, absolute).replaceAll('\\', '/'),
      state,
      ...(previousPath ? { previousPath: previousPath.replaceAll('\\', '/') } : {}),
      ...(isFile
        ? { sha256: sha256Bytes(readFileSync(absolute)), bytes: lstatSync(absolute).size }
        : { deleted: true }),
    });
  }
  return records.sort((left, right) => compareCodeUnits(left.path, right.path));
}

function runGit(root, args) {
  const result = runReleaseProcess('git', args, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.status !== 0 || result.error) {
    throw new Error(`source tree Git readback 失败：git ${args.join(' ')}`);
  }
  return String(result.stdout ?? '');
}

function sha256Json(value) {
  return sha256Bytes(Buffer.from(JSON.stringify(value), 'utf8'));
}

function normalizeCandidateManifestPath(manifestPath) {
  if (typeof manifestPath !== 'string' || !manifestPath.trim()) {
    throw new Error('候选 artifact manifest path 必须是非空相对路径');
  }
  const normalized = manifestPath.trim().replaceAll('\\', '/');
  if (isAbsolute(normalized) || /^[A-Za-z]:\//u.test(normalized) || normalized.split('/').includes('..')) {
    throw new Error(`候选 artifact manifest path 必须是 repo 内相对路径：${manifestPath}`);
  }
  if (!normalized.toLowerCase().endsWith('.json')) {
    throw new Error(`候选 artifact manifest 必须是 JSON：${manifestPath}`);
  }
  return normalized;
}

function parseCandidateManifest(text, manifestPath) {
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch (error) {
    throw new Error(`候选 artifact manifest JSON 无效：${manifestPath}：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error(`候选 artifact manifest 必须是 JSON object：${manifestPath}`);
  }
  if (typeof manifest.module !== 'string' || !/^[a-z][a-z0-9_-]*$/u.test(manifest.module)) {
    throw new Error(`候选 artifact manifest module 无效：${manifestPath}`);
  }
  assertReleaseVersion(manifest.version);
  if (!/^[0-9a-f]{40}$/u.test(manifest.gitCommit ?? '')) {
    throw new Error(`候选 artifact manifest gitCommit 无效：${manifestPath}`);
  }
  if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0) {
    throw new Error(`候选 artifact manifest artifacts 必须是非空数组：${manifestPath}`);
  }
  const artifactPaths = new Set();
  for (const artifact of manifest.artifacts) {
    const path = String(artifact?.path ?? '').replaceAll('\\', '/');
    if (!path || path.startsWith('/') || path.split('/').includes('..')) {
      throw new Error(`候选 artifact manifest artifact path 无效：${path}`);
    }
    if (artifactPaths.has(path)) throw new Error(`候选 artifact manifest artifact path 重复：${path}`);
    artifactPaths.add(path);
    if (!/^[0-9a-f]{64}$/u.test(artifact?.sha256 ?? '')) {
      throw new Error(`候选 artifact manifest artifact sha256 无效：${path}`);
    }
    if (!Number.isSafeInteger(artifact?.sizeBytes) || artifact.sizeBytes < 0) {
      throw new Error(`候选 artifact manifest artifact sizeBytes 无效：${path}`);
    }
  }
  if (!Array.isArray(manifest.sbom)) {
    throw new Error(`候选 artifact manifest sbom 必须是数组：${manifestPath}`);
  }
  return manifest;
}

function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function compareCodeUnits(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
