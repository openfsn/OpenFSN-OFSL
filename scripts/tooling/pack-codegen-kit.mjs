#!/usr/bin/env node
// 打包通用 codegen 工具包到 tooling 产物目录，避免混入 SDK 交付面。
import { constants, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadJsonFile } from '@openfsn/codegen-kit';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { satisfiesTsSdkTypeScriptRange } from '../generator/lib/emit-context-module-metadata.mjs';
import { assertReleaseVersion } from '../release/lib/release-utils.mjs';
import { validateMaterializationRoots } from '../fs/materialization-roots.mjs';
import { createPreferredTypeScriptEnvironment } from '../sdk/build-sdk.mjs';
import {
  parseReleaseVersion,
  resolveProjectNpmCacheEnvironment,
} from '../sdk/sdk-packages.mjs';
import { resolveOfslOutputLayoutBinding } from '../lib/ofsl-output-layout.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const packageDir = resolve(repoRoot, 'packages/codegen-kit');
const defaultArtifactDir = resolveCodegenKitLayout({ environment: {} }).paths.packages;
const tempRoot = resolve(repoRoot, 'temp');
const releaseReportRoot = resolve(repoRoot, 'reports/release');
const packageJson = loadJsonFile(resolve(packageDir, 'package.json'));

export function packCodegenKit(options = {}) {
  const args = options.args ?? [];
  const layout = resolveCodegenKitLayout({ args, environment: options.environment ?? process.env });
  validateMaterializationRoots(layout.paths.outputBaseRoot, repoRoot);
  const requestedVersion = options.releaseVersion ?? parseReleaseVersion(args);
  const version = packageJson.version;
  if (requestedVersion !== null && requestedVersion !== undefined) {
    const releaseVersion = assertReleaseVersion(requestedVersion);
    if (releaseVersion !== version) {
      throw new Error(`codegen 工具包版本 ${releaseVersion} 必须保持自身 package.json 版本 ${version}`);
    }
  }
  assertOwnedPath({ baseRoot: repoRoot, target: tempRoot, label: 'codegen 打包临时根目录' });
  mkdirSync(tempRoot, { recursive: true });
  assertOwnedPath({ baseRoot: repoRoot, target: tempRoot, label: 'codegen 打包临时根目录' });
  const expectedName = `openfsn-codegen-kit-${version}.tgz`;
  const hasOutputRoot = args.some((arg) => arg === '--output-root' || arg.startsWith('--output-root='));
  const fixtureArtifactDir = !hasOutputRoot && process.env.NODE_TEST_CONTEXT
    ? process.env.OPENFSN_CODEGEN_KIT_ARTIFACT_DIR
    : undefined;
  const requestedArtifactDir = options.artifactDir ?? fixtureArtifactDir ?? layout.paths.packages;
  const targetArtifactDir = resolveArtifactDirectory(requestedArtifactDir, layout.paths.packages);
  const expectedPath = resolve(targetArtifactDir, expectedName);
  assertCodegenArtifactTarget(expectedPath, layout.paths.packages);

  assertOwnedPath({ baseRoot: repoRoot, target: targetArtifactDir, label: 'codegen 制品目录' });
  mkdirSync(targetArtifactDir, { recursive: true });
  assertOwnedPath({ baseRoot: repoRoot, target: targetArtifactDir, label: 'codegen 制品目录' });

  const stagingDir = mkdtempSync(resolve(tempRoot, 'codegen-kit-pack-'));
  try {
    assertOwnedPath({ baseRoot: tempRoot, target: stagingDir, label: 'codegen 打包暂存目录' });
    writeFileSync(resolve(stagingDir, 'README.md'), '本目录由 pack-codegen-kit 本次运行创建，仅存放 staging 制品和临时 npm cache，可安全清理。\n', 'utf8');
    const toolchain = createPreferredTypeScriptEnvironment({
      root: repoRoot,
      environment: options.environment ?? process.env,
    }).toolchain;
    const dependencyRange = packageJson.dependencies?.typescript;
    if (!satisfiesTsSdkTypeScriptRange(toolchain.version, dependencyRange)) {
      throw new Error(`已解析 TypeScript ${toolchain.version} 不满足 codegen-kit 声明范围 ${dependencyRange ?? 'missing'}`);
    }
    const typeScriptPackage = loadJsonFile(resolve(toolchain.typescriptRoot, 'package.json'));
    if (typeScriptPackage.name !== 'typescript') {
      throw new Error(`已解析 TypeScript root package name 无效：${typeScriptPackage.name ?? 'missing'}`);
    }
    if (Object.keys(typeScriptPackage.dependencies ?? {}).length > 0) {
      throw new Error(`已解析 TypeScript 存在未绑定的 production dependencies：${Object.keys(typeScriptPackage.dependencies).sort().join(', ')}`);
    }
    const packageStagingDir = stageCodegenKitPackage(stagingDir, toolchain.typescriptRoot);
    const npmInvocation = resolveNpmInvocation(['pack', '.', '--pack-destination', stagingDir]);

    const result = spawnSync(npmInvocation.command, npmInvocation.args, {
      cwd: packageStagingDir,
      env: resolveProjectNpmCacheEnvironment(process.env, stagingDir),
      stdio: 'inherit',
      shell: false,
    });

    if (result.error) {
      throw new Error(`codegen kit npm pack 启动失败：${result.error.message}`);
    }

    if (result.status !== 0) {
      throw new Error(`codegen kit npm pack 失败，退出码 ${result.status ?? 1}`);
    }

    const stagedPath = resolve(stagingDir, expectedName);
    if (!existsSync(stagedPath)) {
      throw new Error(`缺少预期 codegen kit staging artifact：${stagedPath}`);
    }

    publishCodegenKitArchive(stagedPath, expectedPath, { canonicalArtifactDir: layout.paths.packages });
    console.log(`[pack:codegen-kit] 已发布 ${expectedPath}`);
    return expectedPath;
  } finally {
    assertOwnedPath({ baseRoot: tempRoot, target: stagingDir, label: 'codegen 打包暂存清理' });
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

export function resolveCodegenKitLayout({ args = [], environment = process.env } = {}) {
  return resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot, args, environment, defaultOutputTarget: 'portable' });
}

function stageCodegenKitPackage(stagingDir, typeScriptRoot) {
  const packageStagingDir = resolve(stagingDir, 'package');
  mkdirSync(packageStagingDir);
  assertOwnedPath({ baseRoot: stagingDir, target: packageStagingDir, label: 'codegen package 暂存目录' });

  assertOwnedPath({ baseRoot: repoRoot, target: packageDir, label: 'codegen package 源目录' });
  assertOrdinaryDirectory(packageDir, 'codegen package 源目录');
  copyOrdinaryTree(packageDir, resolve(packageDir, 'package.json'), resolve(packageStagingDir, 'package.json'), stagingDir, 'codegen package 清单');

  if (!Array.isArray(packageJson.files) || packageJson.files.length === 0) {
    throw new Error('codegen package files 必须是非空文件路径白名单');
  }
  for (const entry of packageJson.files) {
    if (typeof entry !== 'string' || entry.trim() === '' || isAbsolute(entry)
      || /[*?\[\]]/u.test(entry) || entry.split(/[\\/]+/u).some((part) => part === '..' || part.toLowerCase() === 'node_modules')) {
      throw new Error(`codegen package files 包含不支持或越界的路径：${entry}`);
    }
    const sourcePath = resolve(packageDir, entry);
    const relativePath = relative(packageDir, sourcePath);
    if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
      throw new Error(`codegen package files 路径越出 package root：${entry}`);
    }
    copyOrdinaryTree(
      packageDir,
      sourcePath,
      resolve(packageStagingDir, relativePath),
      stagingDir,
      `codegen package 文件 ${entry}`,
    );
  }

  const nodeModulesDir = resolve(packageStagingDir, 'node_modules');
  mkdirSync(nodeModulesDir);
  assertOwnedPath({ baseRoot: packageStagingDir, target: nodeModulesDir, label: 'codegen bundled dependencies 暂存目录' });
  copyOrdinaryTree(
    typeScriptRoot,
    typeScriptRoot,
    resolve(nodeModulesDir, 'typescript'),
    stagingDir,
    '已解析 TypeScript package',
    { skipNestedNodeModules: true },
  );
  return packageStagingDir;
}

function copyOrdinaryTree(sourceRoot, sourcePath, targetPath, stagingDir, label, { skipNestedNodeModules = false } = {}) {
  const root = resolve(sourceRoot);
  const source = resolve(sourcePath);
  const target = resolve(targetPath);
  const sourceRelative = relative(root, source);
  const targetRelative = relative(stagingDir, target);
  if ((sourceRelative && (sourceRelative === '..' || sourceRelative.startsWith(`..${sep}`) || isAbsolute(sourceRelative)))
    || !targetRelative || targetRelative === '..' || targetRelative.startsWith(`..${sep}`) || isAbsolute(targetRelative)) {
    throw new Error(`${label} 路径超出源目录或暂存目录`);
  }
  if (existsSync(target)) throw new Error(`${label} 暂存目标已存在：${target}`);

  assertOrdinaryPath(root, source, label);
  const metadata = lstatSync(source);
  if (metadata.isDirectory()) {
    mkdirSync(target);
    assertOwnedPath({ baseRoot: stagingDir, target, label: `${label} 暂存目录` });
    for (const name of readdirSync(source)) {
      if (name.toLowerCase() === 'node_modules') {
        if (skipNestedNodeModules) continue;
        throw new Error(`${label} 不得遍历源树内 node_modules：${resolve(source, name)}`);
      }
      copyOrdinaryTree(root, resolve(source, name), resolve(target, name), stagingDir, label, { skipNestedNodeModules });
    }
    return;
  }
  if (!metadata.isFile()) throw new Error(`${label} 必须是普通文件或目录：${source}`);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target, constants.COPYFILE_EXCL);
  assertOwnedPath({ baseRoot: stagingDir, target, label: `${label} 暂存文件` });
}

function assertOrdinaryDirectory(path, label) {
  const absolute = resolve(path);
  const metadata = lstatSync(absolute);
  assertOrdinaryPath(absolute, absolute, label);
  if (!metadata.isDirectory()) throw new Error(`${label} 必须是普通目录：${absolute}`);
}

function assertOrdinaryPath(root, path, label) {
  const absoluteRoot = resolve(root);
  const absolutePath = resolve(path);
  const metadata = lstatSync(absolutePath);
  const realPath = realpathSync(absolutePath);
  if (metadata.isSymbolicLink() || !samePath(realPath, absolutePath)) {
    throw new Error(`${label} 不得经过链接或 reparse point：${absolutePath}`);
  }
  const relativePath = relative(absoluteRoot, absolutePath);
  if (relativePath && (relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath))) {
    throw new Error(`${label} 真实路径越出源目录：${absolutePath}`);
  }
}

export function publishCodegenKitArchive(stagedPath, targetPath, { canonicalArtifactDir = defaultArtifactDir } = {}) {
  const source = resolve(stagedPath);
  const target = resolve(targetPath);
  assertOwnedPath({ baseRoot: tempRoot, target: source, label: 'codegen 暂存归档' });
  assertCodegenArtifactTarget(target, canonicalArtifactDir);
  if (!statSync(source).isFile()) {
    throw new Error(`codegen staging artifact 不是普通文件：${source}`);
  }

  if (existsSync(target)) {
    if (!statSync(target).isFile()) {
      throw new Error(`拒绝覆盖已有非文件 codegen artifact：${target}`);
    }
    if (readFileSync(source).equals(readFileSync(target))) return target;
    throw new Error(`拒绝覆盖已有字节不同的 codegen artifact：${target}`);
  }

  try {
    linkSync(source, target);
  } catch (error) {
    if (error.code !== 'EEXIST' || !existsSync(target) || !statSync(target).isFile()) throw error;
    if (readFileSync(source).equals(readFileSync(target))) return target;
    throw new Error(`拒绝覆盖已有字节不同的 codegen artifact：${target}`);
  }
  unlinkSync(source);
  return target;
}

export function cleanCodegenKitArtifacts(targetDir) {
  if (!targetDir) throw new Error('清理 codegen artifact 必须显式提供 temp 隔离目录');
  const isolatedDir = resolve(targetDir);
  assertOwnedPath({ baseRoot: tempRoot, target: isolatedDir, label: '隔离 codegen 制品清理' });
  if (!existsSync(isolatedDir)) return [];
  const removed = [];
  for (const name of readdirSync(isolatedDir)) {
    if (!name.startsWith('openfsn-codegen-kit-') || !name.endsWith('.tgz')) continue;
    const archivePath = resolve(isolatedDir, name);
    assertOwnedPath({ baseRoot: tempRoot, target: archivePath, label: '隔离 codegen 制品清理项' });
    rmSync(archivePath, { force: true });
    removed.push(name);
    console.log(`[pack:codegen-kit] 清理旧 codegen artifact：${name}`);
  }
  return removed;
}

function resolveArtifactDirectory(requestedDir, canonicalArtifactDir = defaultArtifactDir) {
  const requested = resolve(repoRoot, requestedDir);
  if (samePath(requested, canonicalArtifactDir)) {
    assertOwnedPath({ baseRoot: repoRoot, target: requested, label: '布局 codegen 制品目录' });
    return requested;
  }
  const relativeToTemp = relative(tempRoot, requested);
  if (!relativeToTemp || relativeToTemp === '..' || relativeToTemp.startsWith(`..${sep}`)) {
    throw new Error('测试 codegen artifactDir 必须位于仓库 temp 隔离目录内');
  }
  assertOwnedPath({ baseRoot: tempRoot, target: requested, label: '隔离 codegen 制品目录' });
  return requested;
}

function assertCodegenArtifactTarget(target, canonicalArtifactDir = defaultArtifactDir) {
  const match = basename(target).match(/^openfsn-codegen-kit-(.+)\.tgz$/u);
  if (!match) throw new Error(`拒绝写入非 codegen 归档路径：${target}`);
  assertReleaseVersion(match[1]);

  const targetDirectory = dirname(target);
  const relativeToTemp = relative(tempRoot, targetDirectory);
  const inTemp = relativeToTemp && relativeToTemp !== '..' && !relativeToTemp.startsWith(`..${sep}`);
  if (!inTemp) {
    const manifestPath = findReleaseArtifactManifest(target);
    if (manifestPath) throw new Error(`拒绝重建已由历史 release manifest 绑定的 codegen artifact：${manifestPath}`);
  }
  if (samePath(targetDirectory, canonicalArtifactDir)) {
    assertOwnedPath({ baseRoot: repoRoot, target, label: '正式 codegen 发布归档' });
    return;
  }

  if (!inTemp) {
    throw new Error(`拒绝在 canonical artifactDir 与仓库 temp 之外发布 codegen artifact：${target}`);
  }
  assertOwnedPath({ baseRoot: tempRoot, target, label: '隔离 codegen 发布归档' });
}

function samePath(left, right) {
  const first = resolve(left).replaceAll('\\', '/').replace(/\/$/u, '');
  const second = resolve(right).replaceAll('\\', '/').replace(/\/$/u, '');
  return process.platform === 'win32'
    ? first.toLowerCase() === second.toLowerCase()
    : first === second;
}

function findReleaseArtifactManifest(target) {
  if (!existsSync(releaseReportRoot)) return null;
  assertOwnedPath({ baseRoot: repoRoot, target: releaseReportRoot, label: 'release manifest 搜索根目录' });
  const targetRelativePath = relative(repoRoot, target).replaceAll('\\', '/').toLowerCase();

  for (const entry of readdirSync(releaseReportRoot, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) {
      throw new Error(`拒绝通过链接检查历史 release manifest：${resolve(releaseReportRoot, entry.name)}`);
    }
    if (!entry.isDirectory()) continue;
    const manifestPath = resolve(releaseReportRoot, entry.name, 'artifact_manifest.json');
    if (!existsSync(manifestPath)) continue;
    assertOwnedPath({ baseRoot: repoRoot, target: manifestPath, label: 'release 制品 manifest' });

    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch (error) {
      throw new Error(`无法验证历史 release manifest ${manifestPath}：${error.message}`);
    }
    if (!Array.isArray(manifest.artifacts)) {
      throw new Error(`历史 release manifest 缺少 artifacts 数组：${manifestPath}`);
    }

    for (const artifact of manifest.artifacts) {
      if (typeof artifact?.path !== 'string') continue;
      const artifactPath = relative(repoRoot, resolve(repoRoot, artifact.path)).replaceAll('\\', '/').toLowerCase();
      if (artifactPath === targetRelativePath) return manifestPath;
    }
  }
  return null;
}

function main() {
  try {
    const args = process.argv.slice(2);
    for (const arg of args) {
      if (arg.startsWith('--') && !['--release-version', '--output-root', '--output-target'].some((value) => arg === value || arg.startsWith(`${value}=`))) {
        throw new Error(`不支持的参数：${arg}`);
      }
    }
    packCodegenKit({ args });
  } catch (error) {
    console.error(`[pack:codegen-kit] ${error.message}`);
    process.exit(1);
  }
}

function resolveNpmInvocation(args) {
  if (process.env.npm_execpath) {
    return {
      command: process.execPath,
      args: [process.env.npm_execpath, ...args],
    };
  }
  if (process.platform === 'win32') {
    return {
      command: process.env.ComSpec ?? 'cmd.exe',
      args: ['/d', '/s', '/c', 'npm.cmd', ...args],
    };
  }
  return {
    command: 'npm',
    args,
  };
}

if (process.argv[1]?.endsWith('pack-codegen-kit.mjs')) {
  main();
}
