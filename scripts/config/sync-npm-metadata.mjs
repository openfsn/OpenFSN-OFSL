#!/usr/bin/env node
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadOfslPackageConfig } from '../lib/ofsl-package-config.mjs';
import { isValidSemVer } from '../lib/ofsl-contract-utils.mjs';

const sourcePackagePaths = [
  'package.json',
  'packages/ofsl-runtime/package.json',
  'packages/ofsl-consumer-kit/package.json',
];

function assertOwnedRegularFile(sourceRoot, relativePath) {
  let current = resolve(sourceRoot);
  const rootMetadata = lstatSync(current);
  if (rootMetadata.isSymbolicLink() || !rootMetadata.isDirectory()) {
    throw new Error('sourceRoot 必须是本仓库内的普通目录');
  }
  const parts = relativePath.split('/');
  for (const [index, part] of parts.entries()) {
    current = resolve(current, part);
    const metadata = lstatSync(current);
    const isLast = index === parts.length - 1;
    if (metadata.isSymbolicLink() || (isLast ? !metadata.isFile() : !metadata.isDirectory())) {
      throw new Error(`${relativePath} 必须是本仓库内的普通路径`);
    }
  }
  return current;
}

function readPackage(sourceRoot, relativePath) {
  const path = assertOwnedRegularFile(sourceRoot, relativePath);
  return { path, value: JSON.parse(readFileSync(path, 'utf8')) };
}

function syncedRootMetadata(packageJson, config) {
  return {
    ...packageJson,
    version: config.version,
    description: config.description,
    license: config.license,
    author: {
      name: config.author,
      email: config.authorEmail,
    },
    repository: { type: 'git', url: config.repositoryURL },
    homepage: config.homepageURL,
    bugs: { url: config.bugsURL },
    keywords: [...config.keywords],
  };
}

function serialized(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function changedMetadata(relativePath, current, next) {
  const keys = relativePath === 'package.json'
    ? ['version', 'description', 'license', 'author', 'repository', 'homepage', 'bugs', 'keywords']
    : ['version'];
  return keys.some((key) => JSON.stringify(current[key]) !== JSON.stringify(next[key]));
}

export function syncNpmMetadata(options = {}) {
  const { sourceRoot, checkOnly = false } = options;
  if (typeof sourceRoot !== 'string' || !isAbsolute(sourceRoot)) {
    throw new TypeError('npm metadata 同步必须提供绝对 sourceRoot');
  }
  const root = resolve(sourceRoot);
  const { config } = loadOfslPackageConfig({ sourceRoot: root });
  const updates = [];

  for (const relativePath of sourcePackagePaths) {
    const current = readPackage(root, relativePath);
    if (relativePath !== 'package.json' && !isValidSemVer(current.value.version)) {
      throw new Error(`${relativePath} version 必须是严格 SemVer`);
    }
    const next = relativePath === 'package.json'
      ? syncedRootMetadata(current.value, config)
      : current.value;
    const content = serialized(next);
    if (changedMetadata(relativePath, current.value, next)) {
      updates.push({ relativePath, path: current.path, content });
    }
  }

  if (checkOnly && updates.length > 0) {
    throw new Error(`npm metadata 尚未从 openfsn.package.json 同步：${updates.map(({ relativePath }) => relativePath).join(', ')}`);
  }
  if (!checkOnly) {
    for (const update of updates) {
      writeFileSync(update.path, update.content, { encoding: 'utf8' });
    }
  }
  return updates.map(({ relativePath }) => relativePath);
}

function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => arg !== '--check');
  if (unknown.length > 0) throw new Error(`不支持参数：${unknown.join(' ')}`);
  const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const changedPaths = syncNpmMetadata({ sourceRoot, checkOnly: args.includes('--check') });
  console.log(args.includes('--check')
    ? '[sync-npm-metadata] npm metadata 与 openfsn.package.json 一致'
    : `[sync-npm-metadata] 已同步 ${changedPaths.length} 个 package.json`);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`[sync-npm-metadata] ${error.message}`);
    process.exit(1);
  }
}
