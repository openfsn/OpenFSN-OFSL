#!/usr/bin/env node
// 离线 smoke 项目导出：把当前 OFSL 生成的 SDK、离线包和 demo 复制到干净消费项目。
// 单一职责：只导出可消费项目；导出目标默认为当前磁盘 + OpenFSN-OFSL-SmokeTest，可由参数/脚本配置覆盖。
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseModuleFilter, parseOutputLayout, repoRoot } from './sdk-packages.mjs';
import { runMaterialize } from './materialize-delivery.mjs';

const exportConfig = {
  defaultRoot: process.env.OFSL_SMOKE_ROOT || parse(repoRoot).root,
  defaultName: process.env.OFSL_SMOKE_NAME || 'OpenFSN-OFSL-SmokeTest',
};

const preservedTargetEntries = new Set(['.npm-cache', 'build', 'node_modules']);

export async function runExportOffline(argv = process.argv.slice(2), env = process.env) {
  const args = parseArgs(argv);
  const layout = parseOutputLayout(argv, { rootDir: repoRoot });
  const targetRoot = resolve(
    args.target ?? resolve(
      normalizeDriveRoot(args.smokeRoot || env.OFSL_SMOKE_ROOT || parse(repoRoot).root),
      smokeName(args, env),
    ),
  );
  const sdkRoot = layout.paths.sdk;
  const artifactRoot = layout.paths.packages;
  const demoRoot = args.moduleName === 'ofstd'
    ? resolve(repoRoot, 'examples', 'offline-smoke')
    : resolve(sdkRoot, 'demo');
  const moduleNames = args.moduleName ? parseModuleFilter(['--module', args.moduleName]) : undefined;
  assertSafeExportTarget(targetRoot, args.moduleName);

  return await runExport({
    targetRoot,
    sdkRoot,
    artifactRoot,
    demoRoot,
    moduleName: args.moduleName,
    moduleNames,
    skipBuild: args.skipBuild,
    layout,
  });
}

async function runExport({
  targetRoot,
  sdkRoot,
  artifactRoot,
  demoRoot,
  moduleName,
  moduleNames,
  skipBuild,
  layout,
}) {
  if (!skipBuild) {
    await runMaterialize({
      skipBuild: false,
      moduleNames,
      sourceRoot: repoRoot,
      outputRoot: layout.paths.outputBaseRoot,
      mode: layout.paths.mode,
      candidateId: layout.paths.candidateId,
      artifactRoot,
    });
  }
  assertConsumerDelivery(sdkRoot);

  assertInsideTarget(targetRoot, targetRoot);
  if (existsSync(targetRoot)) {
    for (const entry of readdirSync(targetRoot)) {
      if (preservedTargetEntries.has(entry.toLowerCase())) {
        continue;
      }
      rmInsideTarget(targetRoot, resolve(targetRoot, entry));
    }
  }
  mkdirSync(targetRoot, { recursive: true });

  if (moduleName === 'ofstd') {
    copyOfstdOfflineDemo(demoRoot, targetRoot);
  } else {
    copyRequiredDir(demoRoot, targetRoot);
  }
  copyRequiredDir(sdkRoot, resolve(targetRoot, 'sdk'));
  copyArtifacts(targetRoot, artifactRoot);
  writeOfflineManifest(targetRoot);

  console.log(`[OFSL smoke] 已导出离线 smoke 项目：${targetRoot}`);
  console.log('[OFSL smoke] 下一步请先在目标目录运行 npm install（离线参数按你的环境补齐），再运行 npm run acceptance');

  return targetRoot;
}

export function resolveOfflineArtifactNames(packageManifest) {
  const dependencies = packageManifest?.dependencies;
  if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)) {
    throw new Error('离线 smoke package.json 缺少 dependencies，无法解析制品清单');
  }

  const artifactNames = new Set();
  for (const specifier of Object.values(dependencies)) {
    if (typeof specifier !== 'string') {
      continue;
    }
    const match = /^file:\.\/artifacts\/([^/\\]+\.tgz)$/.exec(specifier);
    if (match) {
      artifactNames.add(match[1]);
    }
  }
  if (artifactNames.size === 0) {
    throw new Error('离线 smoke package.json dependencies 未声明 file:./artifacts/*.tgz 制品');
  }
  return [...artifactNames].sort();
}

function copyArtifacts(targetRoot, artifactRoot) {
  const targetArtifacts = resolve(targetRoot, 'artifacts');
  mkdirSync(targetArtifacts, { recursive: true });
  const packageManifest = JSON.parse(readFileSync(resolve(targetRoot, 'package.json'), 'utf8'));
  for (const fileName of resolveOfflineArtifactNames(packageManifest)) {
    copyRequired(resolve(artifactRoot, fileName), resolve(targetArtifacts, fileName));
  }
}

function writeOfflineManifest(targetRoot) {
  const files = [];
  for (const path of walk(targetRoot)) {
    const stat = statSync(path);
    if (!stat.isFile()) {
      continue;
    }
    files.push({
      path: relative(targetRoot, path).replaceAll('\\', '/'),
      bytes: stat.size,
      sha256: sha256(path),
    });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  writeFileSync(resolve(targetRoot, 'ofsl-offline-manifest.json'), `${JSON.stringify({
    format: 'ofsl-offline-smoke-manifest-v1',
    generatedAt: new Date().toISOString(),
    consumerManifest: 'sdk/consumer/consumer-manifest.json',
    nativeAssetsManifest: 'sdk/consumer/native-assets.json',
    files,
  }, null, 2)}\n`, 'utf8');
}

function assertConsumerDelivery(sdkRoot) {
  for (const rel of [
    'consumer/consumer-manifest.json',
    'consumer/native-assets.json',
    'consumer/README.md',
  ]) {
    const path = resolve(sdkRoot, rel);
    if (!existsSync(path)) {
      throw new Error(`缺少 consumer 交付输入：${path}`);
    }
  }
}

function copyRequired(source, target) {
  if (!existsSync(source)) {
    throw new Error(`缺少离线导出输入：${source}`);
  }
  ensureDir(dirname(target));
  copyPath(source, target);
}

function copyRequiredDir(source, target) {
  if (!existsSync(source)) {
    throw new Error(`缺少离线导出目录：${source}`);
  }
  ensureDir(dirname(target));
  copyPath(source, target);
}

function copyOfstdOfflineDemo(source, target) {
  for (const rel of [
    'README.txt',
    '.npmrc',
    'package.json',
    'scripts/verify-offline.mjs',
    'scripts/build-cpp-demo-windows.cmd',
    'demo/js/wasmRoundtrip.mjs',
    'demo/cpp/ofstd_roundtrip.cpp',
  ]) {
    copyRequired(resolve(source, rel), resolve(target, rel));
  }
}

function copyPath(source, target) {
  const stat = statSync(source);
  if (stat.isDirectory()) {
    ensureDir(target);
    for (const entry of readdirSync(source)) {
      copyPath(resolve(source, entry), resolve(target, entry));
    }
    return;
  }
  ensureDir(dirname(target));
  copyFileSync(source, target);
}

function rmInsideTarget(root, path) {
  assertInsideTarget(root, path);
  rmSync(path, { recursive: true, force: true });
}

async function main() {
  try {
    await runExportOffline();
  } catch (error) {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  }
}

function ensureDir(path) {
  if (existsSync(path)) {
    return;
  }
  mkdirSync(path, { recursive: true });
}

function assertInsideTarget(root, path) {
  const normalizedRoot = resolve(root);
  const normalizedPath = resolve(path);
  if (normalizedPath !== normalizedRoot && !normalizedPath.startsWith(`${normalizedRoot}\\`) && !normalizedPath.startsWith(`${normalizedRoot}/`)) {
    throw new Error(`拒绝操作目标目录外路径：${normalizedPath}`);
  }
  if (basename(normalizedRoot).toLowerCase().includes('..')) {
    throw new Error(`目标目录名不合法：${normalizedRoot}`);
  }
}

function assertSafeExportTarget(targetRoot, moduleName) {
  const normalizedTarget = resolve(targetRoot);
  const normalizedRepo = resolve(repoRoot);
  const normalizedTemp = resolve(repoRoot, 'temp');
  const targetInsideTemp = isDescendant(normalizedTemp, normalizedTarget);

  if (moduleName === 'ofstd' && !targetInsideTemp) {
    throw new Error(`OFSTD fresh consumer 目标必须位于 temp/**：${normalizedTarget}`);
  }
  if (isDescendantOrSelf(normalizedRepo, normalizedTarget) && !targetInsideTemp) {
    throw new Error(`拒绝把离线导出目标设为仓库或源码目录：${normalizedTarget}`);
  }

  const existing = nearestExistingPath(normalizedTarget);
  const realTarget = realpathSync.native(existing);
  if (moduleName === 'ofstd' && !isDescendant(normalizedTemp, realTarget)) {
    throw new Error(`拒绝指向 temp/** 之外的 reparse/Junction 目标：${realTarget}`);
  }
  if (isDescendantOrSelf(normalizedRepo, realTarget) && !isDescendant(normalizedTemp, realTarget)) {
    throw new Error(`拒绝指向仓库或源码目录的 reparse/Junction 目标：${realTarget}`);
  }
}

function nearestExistingPath(path) {
  let current = path;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) {
      throw new Error(`无法解析离线导出目标父目录：${path}`);
    }
    current = parent;
  }
  return current;
}

function isDescendantOrSelf(root, target) {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function isDescendant(root, target) {
  const rel = relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

function* walk(dir, base = dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const rel = relative(base, path).replaceAll('\\', '/');
    if (shouldSkipGeneratedEntry(rel)) {
      continue;
    }
    if (entry.isDirectory()) {
      yield* walk(path, base);
    } else {
      yield path;
    }
  }
}

function shouldSkipGeneratedEntry(rel) {
  const firstSegment = rel.split('/')[0]?.toLowerCase();
  return preservedTargetEntries.has(firstSegment);
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function parseArgs(argv) {
  const result = {
    skipBuild: false,
    target: null,
    moduleName: null,
    smokeRoot: null,
    smokeName: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--skip-build') {
      result.skipBuild = true;
    } else if (arg === '--target') {
      result.target = argv[++i];
    } else if (arg === '--module') {
      result.moduleName = argv[++i];
    } else if (arg === '--smoke-root') {
      result.smokeRoot = argv[++i];
    } else if (arg === '--smoke-name') {
      result.smokeName = argv[++i];
    } else if (['--output-root', '--mode', '--candidate-id'].includes(arg)) {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) {
        throw new Error(`${arg} 需要显式值`);
      }
      i += 1;
    } else if (['--output-root=', '--mode=', '--candidate-id='].some((prefix) => arg.startsWith(prefix))) {
      continue;
    } else if (!arg.startsWith('-') && result.target === null) {
      result.target = arg;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return result;
}

function smokeName(parsedArgs, env) {
  return parsedArgs.smokeName || env.OFSL_SMOKE_NAME || exportConfig.defaultName;
}

function normalizeDriveRoot(raw) {
  const normalized = raw?.trim() ?? '';
  if (!normalized) {
    return parse(repoRoot).root;
  }
  const trimmed = normalized.replace(/[\\/]+$/g, '');
  if (/^[A-Za-z]:$/.test(trimmed)) {
    return `${trimmed}\\`;
  }
  return trimmed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
