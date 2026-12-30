// fresh/offline 的纯 I/O、扫描与路径安全辅助；业务计划与 receipt owner 保留在主 checker/model。
import assert from 'node:assert/strict';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';

import { repoRoot, sha256OfFile } from '../../../scripts/release/lib/release-utils.mjs';
import { OFSL_BUILD_TOOL_ENV_KEYS } from '../../../scripts/build/ofslBuildToolEnvironment.mjs';
import {
  assertPnpmNodeModulesIsolated,
  buildPnpmOfflineInstallInvocation,
  runPnpmOfflineInstall,
  validatePnpmOfflineArchiveDependencies,
} from '../../framework/pnpmOfficial.mjs';

const CHECK_TIMEOUT = 45 * 60 * 1000;
const PNPM_INSTALL_TIMEOUT = 5 * 60 * 1000;

export function copyPackageArtifacts(packageSpecs, artifactRoot, artifactStage) {
  for (const spec of packageSpecs) {
    if (!isPackageRelativePath(spec?.artifact?.path)) {
      throw new Error(`package artifact path 必须是 sandbox 内的相对路径：${spec?.name ?? '(unknown)'}`);
    }
    const source = resolve(artifactRoot, spec.artifact.path);
    if (!existsSync(source)) throw new Error(`缺少受管 package artifact：${spec.artifact.path}`);
    assertInside(artifactRoot, source, `package artifact source:${spec.name}`);
    const sourceStat = lstatSync(source);
    if (!sourceStat.isFile() || sourceStat.isSymbolicLink()) throw new Error(`package artifact 必须为普通文件：${spec.artifact.path}`);
    if (sha256OfFile(source) !== spec.artifact.sha256 || sourceStat.size !== spec.artifact.sizeBytes) throw new Error(`package artifact digest 不匹配：${spec.name}`);
    const staged = resolve(artifactStage, spec.artifact.path);
    mkdirSync(dirname(staged), { recursive: true });
    cpSync(source, staged);
    const stagedStat = lstatSync(staged);
    assertInside(artifactStage, staged, `package artifact staged:${spec.name}`);
    if (!stagedStat.isFile() || stagedStat.isSymbolicLink()
      || sha256OfFile(staged) !== spec.artifact.sha256 || stagedStat.size !== spec.artifact.sizeBytes) {
      throw new Error(`sandbox package artifact 闭包不匹配：${spec.name}`);
    }
  }
}

export function scanStagedPackageContents({ packageSpecs, artifactStage, sandboxRoot, rootDir, spawn }) {
  const unpackRoot = resolve(sandboxRoot, 'artifact-unpack');
  createEmptyDirectory(unpackRoot, 'artifact unpack staging');
  const scans = [];
  for (const [index, spec] of packageSpecs.entries()) {
    const archive = resolve(artifactStage, spec.artifact.path);
    const destination = resolve(unpackRoot, String(index));
    createEmptyDirectory(destination, `artifact unpack ${spec.name}`);
    const result = spawn('tar', ['-xzf', archive, '-C', destination], {
      cwd: sandboxRoot, encoding: 'utf8', shell: false, env: process.env, timeout: CHECK_TIMEOUT, stdio: 'pipe',
    });
    if (result.error || result.status !== 0) throw new Error(`staged tgz 解包失败：${spec.name}：${result.error?.message ?? result.status}`);
    scans.push(scanFreshTree(destination, `staged-tgz:${spec.name}`, rootDir));
  }
  return scans;
}

export function scanFreshTree(root, label, sourceRoot, { allowInternalSymlinksRoot = null } = {}) {
  const scan = { label, textFiles: 0, binarySkipped: [], metadataFiles: 0, violations: [] };
  for (const file of walkAllFiles(root, label, { allowInternalSymlinksRoot })) {
    const bytes = readFileSync(file);
    if (isBinaryBuffer(bytes, file)) {
      scan.binarySkipped.push({ path: relative(root, file).replaceAll(sep, '/'), bytes: bytes.length });
      continue;
    }
    const text = bytes.toString('utf8');
    scan.textFiles += 1;
    const extension = extname(file).toLowerCase();
    if (isMetadataFile(extension)) scan.metadataFiles += 1;
    const normalizedText = text.toLowerCase();
    const rootCandidates = [resolve(sourceRoot), resolve(sourceRoot).replaceAll('\\', '/'), resolve(repoRoot), resolve(repoRoot).replaceAll('\\', '/')]
      .map((candidate) => candidate.toLowerCase());
    if (rootCandidates.some((candidate) => normalizedText.includes(candidate))) scan.violations.push(`${label} workspace path：${relative(root, file)}`);
    if (hasAbsoluteDeveloperPath(text, file)) scan.violations.push(`${label} absolute path：${relative(root, file)}`);
    if (isMetadataFile(extension)) scanMetadataPaths(text, file, root, label, scan.violations);
  }
  if (scan.violations.length > 0) throw new Error(scan.violations.join('; '));
  return scan;
}

function scanMetadataPaths(text, file, scanRoot, label, violations) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return;
  }
  const visit = (current, key = '') => {
    if (typeof current === 'string') {
      if (/^(?:file|link|workspace):/i.test(current)) violations.push(`${label} path dependency：${relative(scanRoot, file)}=${current}`);
      if (/^(?:sourceRoot|sources|path|root|directory)$/i.test(key) && current.includes('..')) {
        const resolvedPath = resolve(dirname(file), current);
        if (!isInsidePath(scanRoot, resolvedPath)) violations.push(`${label} sibling source path：${relative(scanRoot, file)}=${current}`);
      }
      return;
    }
    if (Array.isArray(current)) current.forEach((item) => visit(item, key));
    else if (current && typeof current === 'object') Object.entries(current).forEach(([childKey, item]) => visit(item, childKey));
  };
  visit(value);
}

function isMetadataFile(extension) {
  return ['.json', '.map', '.yaml', '.yml', '.toml', '.lock', '.ini'].includes(extension);
}

function hasAbsoluteDeveloperPath(text, file) {
  const materializedGlue = /(?:^|\/)modules\/([^/]+)\/wasm\/\1\.js$/.test(file.replaceAll('\\', '/'));
  if (file.endsWith('.wasm.js') || materializedGlue) {
    // 只移除已知生成上下文中的虚拟 HOME；同文件其余路径仍按原规则拒绝。
    const environment = /(?:^|\n)\s*var getEnvStrings = \(\) => \{\s+if \(!getEnvStrings\.strings\) \{\s+\/\/ Default values\.\s+var lang = \(globalThis\.navigator\?\.language \?\? 'C'\)\.replace\('-', '_'\) \+ '\.UTF-8';\s+var env = \{\s+'USER': 'web_user',\s+'LOGNAME': 'web_user',\s+'PATH': '\/',\s+'PWD': '\/',\s+'HOME': '\/home\/web_user',\s+'LANG': lang,\s+'_': getExecutableName\(\)\s+\};/g;
    const directories = /(?:^|\n)\s*createDefaultDirectories\(\) \{\s+FS\.mkdir\('\/tmp'\);\s+FS\.mkdir\('\/home'\);\s+FS\.mkdir\('\/home\/web_user'\);\s+\}/g;
    for (const context of [environment, directories]) {
      text = text.replace(context, (generated) => generated.replace('/home/web_user', 'web_user'));
    }
  }
  return /(?:^|[\s"'=:(,])(?:[A-Za-z]:[\\/]|\\\\[A-Za-z0-9._$-]+[\\/]|\/(?:home|workspace|workspaces|Users|mnt|tmp|var|opt)\/)/m.test(text);
}

function isBinaryBuffer(bytes, file) {
  const extension = extname(file).toLowerCase();
  if (['.wasm', '.node', '.dll', '.lib', '.a', '.so', '.dylib', '.tgz', '.zip', '.png', '.jpg', '.jpeg', '.gif', '.ico'].includes(extension)) return true;
  if (bytes.includes(0)) return true;
  return bytes.toString('utf8').includes('\ufffd');
}

function* walkAllFiles(dir, label = 'scan', { allowInternalSymlinksRoot = null } = {}) {
  if (lstatSync(dir).isSymbolicLink()) throw new Error(`${label} 遇到 symlink/junction，拒绝扫描：${dir}`);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isSymbolicLink()) {
      if (!allowInternalSymlinksRoot) throw new Error(`${label} 遇到 symlink/junction，拒绝扫描：${path}`);
      assertInside(allowInternalSymlinksRoot, path, `${label} package-manager link`);
      continue;
    }
    if (entry.isDirectory()) yield* walkAllFiles(path, label, { allowInternalSymlinksRoot });
    else if (entry.isFile()) yield path;
  }
}

function isInsidePath(root, path) {
  const rootValue = resolve(root).toLowerCase();
  const pathValue = resolve(path).toLowerCase();
  return pathValue === rootValue || pathValue.startsWith(`${rootValue}${sep}`);
}

export function copyDirectory(source, target) {
  if (!existsSync(source)) throw new Error(`缺少 delivery source：${source}`);
  mkdirSync(dirname(target), { recursive: true });
  cpSync(source, target, { recursive: true });
}

export function buildPnpmInstallInvocation({ env, consumerRoot, startDirectory = repoRoot } = {}) {
  if (typeof consumerRoot !== 'string' || !isAbsolute(consumerRoot)) throw new Error('fresh consumer pnpm target 必须是绝对 sandbox 路径');
  return buildPnpmOfflineInstallInvocation({ startDirectory, targetDirectory: resolve(consumerRoot), env });
}

export function validateOfflineTgzDependencies(consumerRoot) {
  const root = resolve(consumerRoot);
  const manifestPath = resolve(root, 'package.json');
  if (!existsSync(manifestPath) || !lstatSync(manifestPath).isFile()) throw new Error(`fresh consumer package.json 缺失：${manifestPath}`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  return validatePnpmOfflineArchiveDependencies({ consumerRoot: root, manifest });
}

export function runPnpmInstall(cwd, spawn, env, { startDirectory = repoRoot } = {}) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) throw new Error('fresh consumer install cwd 必须是绝对 sandbox 路径');
  const emptyCache = env.npm_config_cache;
  assertExistingEmptyDirectory(emptyCache, 'fresh consumer npm cache');
  const nodeModules = resolve(cwd, 'node_modules');
  if (existsSync(nodeModules)) throw new Error(`fresh consumer node_modules 必须在 install 前不存在：${nodeModules}`);
  if (statSync(env.npm_config_userconfig).size !== 0) throw new Error(`fresh consumer npm userconfig 必须为空：${env.npm_config_userconfig}`);
  validateOfflineTgzDependencies(cwd);
  const result = runPnpmOfflineInstall({ startDirectory, targetDirectory: resolve(cwd), env, spawn, timeout: PNPM_INSTALL_TIMEOUT });
  if (result.error || result.status !== 0) throw new Error(`fresh consumer pnpm install offline 失败：${result.error?.message ?? result.status}\n${result.stdout ?? ''}\n${result.stderr ?? ''}`);
  if (!existsSync(nodeModules)) throw new Error('fresh consumer pnpm install 后缺少 node_modules');
  const nodeModulesStat = lstatSync(nodeModules);
  if (!nodeModulesStat.isDirectory() || nodeModulesStat.isSymbolicLink()) {
    throw new Error(`fresh consumer node_modules 必须是 sandbox 内的普通目录，拒绝 symlink/junction：${nodeModules}`);
  }
  assertInside(cwd, nodeModules, 'fresh consumer node_modules');
  assertPnpmNodeModulesLinksInside(cwd);
}

export function assertPnpmNodeModulesLinksInside(consumerRoot) {
  return assertPnpmNodeModulesIsolated(consumerRoot);
}

export function buildIsolatedEnvironment(baseEnv, runRoot, cacheDirectoryName) {
  const env = { ...baseEnv };
  for (const key of Object.keys(env)) {
    if (/^(?:npm_config_(?:cache|userconfig|offline|global)|node_path)$/i.test(key)) delete env[key];
  }
  const cache = resolve(runRoot, cacheDirectoryName);
  const userconfig = resolve(runRoot, `${cacheDirectoryName}-userconfig`);
  createEmptyDirectory(cache, `${cacheDirectoryName} cache`);
  if (existsSync(userconfig)) throw new Error(`fresh consumer npm userconfig 已存在：${userconfig}`);
  writeFileSync(userconfig, '', 'utf8');
  return {
    ...env,
    NODE_PATH: '',
    npm_config_global: 'false',
    npm_config_offline: 'true',
    npm_config_cache: cache,
    npm_config_userconfig: userconfig,
  };
}

export function stripBuilderToolchainEnvironment(baseEnv) {
  const env = { ...baseEnv };
  const builderKeys = new Set(OFSL_BUILD_TOOL_ENV_KEYS.map((key) => key.toUpperCase()));
  for (const key of Object.keys(env)) {
    if (builderKeys.has(key.toUpperCase())) delete env[key];
  }
  return env;
}

export function createEmptyDirectory(path, label) {
  if (existsSync(path)) throw new Error(`${label} 必须是本轮新建路径：${path}`);
  mkdirSync(path, { recursive: false });
  if (readdirSync(path).length !== 0) throw new Error(`${label} 新建后必须为空：${path}`);
}

function assertExistingEmptyDirectory(path, label) {
  if (!existsSync(path) || !lstatSync(path).isDirectory() || readdirSync(path).length !== 0) {
    throw new Error(`${label} 必须存在且为空：${path}`);
  }
}

export function runNodeCommand(script, args, cwd, spawn, env = process.env) {
  const result = spawn(process.execPath, [script, ...args], {
    cwd, encoding: 'utf8', shell: false, env, timeout: CHECK_TIMEOUT, stdio: 'pipe',
  });
  return {
    exitCode: result.error ? null : result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    summary: `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim().split(/\r?\n/).slice(-5).join(' | ').slice(0, 2000),
  };
}

export function parseSmokeReceipt(stdout) {
  const line = String(stdout).trim().split(/\r?\n/).at(-1);
  try {
    const receipt = JSON.parse(line);
    assert.equal(receipt?.capability?.status, 'passed');
    return receipt;
  } catch (error) {
    throw new Error(`fresh consumer smoke 未输出 canonical JSON evidence：${error.message}`);
  }
}

export function parseSmokeMissingResources(stdout) {
  const line = String(stdout).trim().split(/\r?\n/).at(-1);
  try {
    const receipt = JSON.parse(line);
    return Array.isArray(receipt?.resource?.missingResources) ? receipt.resource.missingResources : [];
  } catch {
    return [];
  }
}

export function collectExportPaths(exportsValue) {
  if (typeof exportsValue === 'string') return [exportsValue];
  if (!exportsValue || typeof exportsValue !== 'object') return [];
  return Object.values(exportsValue).flatMap((value) => collectExportPaths(value));
}

export function assertNoForbiddenPackageText(packageRoot, sandboxRoot) {
  for (const file of walk(packageRoot)) {
    const text = readFileSync(file, 'utf8');
    const lowerText = text.toLowerCase();
    if (lowerText.includes(resolve(repoRoot).toLowerCase()) || lowerText.includes(resolve(repoRoot).replaceAll('\\', '/').toLowerCase())) throw new Error(`安装包泄漏 workspace 路径：${file}`);
    if (/[A-Za-z]:[\\/]/.test(text)) throw new Error(`安装包包含绝对开发路径：${file}`);
  }
  assertInside(resolve(sandboxRoot, 'node_modules'), packageRoot, 'installed package');
}

export function assertNoExternalDependencyPaths(packageJson, packageName) {
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']) {
    for (const [dependency, version] of Object.entries(packageJson?.[field] ?? {})) {
      if (typeof version === 'string' && /^(?:file|link|workspace):/i.test(version)) {
        throw new Error(`${packageName} ${field} 禁止 workspace/sibling/path dependency：${dependency}=${version}`);
      }
    }
  }
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (/\.(?:c|cc|cpp|h|hpp|js|json|mjs|ts|d\.ts|wasm)$/.test(entry.name)) yield path;
  }
}

export function findFileByName(dir, name) {
  if (!existsSync(dir)) return null;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = findFileByName(path, name);
      if (nested) return nested;
    } else if (entry.name === name) {
      return path;
    }
  }
  return null;
}

export function assertInside(root, path, label) {
  const rootReal = realpathSync(root).toLowerCase();
  const pathReal = realpathSync(path).toLowerCase();
  if (pathReal !== rootReal && !pathReal.startsWith(`${rootReal}${sep}`)) throw new Error(`${label} 解析越界：${path}`);
}

export function isPackageRelativePath(value) {
  return typeof value === 'string' && !/^[A-Za-z]:[\\/]/.test(value) && !/^[/\\]/.test(value) && !value.split(/[\\/]/).includes('..');
}

export function assertTempPath(root, path) {
  const prefix = `${resolve(root, 'temp')}${sep}`.toLowerCase();
  if (!resolve(path).toLowerCase().startsWith(prefix)) throw new Error(`拒绝操作 temp 根之外的路径：${path}`);
}

export function createFreshRunRoot(root, version, commit) {
  const parent = resolve(root, 'temp', 'ofstd-release', version, 'consumer');
  mkdirSync(parent, { recursive: true });
  const runRoot = mkdtempSync(resolve(parent, `run-${String(commit).slice(0, 12)}-`));
  if (readdirSync(runRoot).length !== 0) throw new Error(`fresh consumer mkdtemp 非空：${runRoot}`);
  return runRoot;
}
