import { existsSync, lstatSync, readFileSync, realpathSync, readdirSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { runTestProcess } from './run-test-process.mjs';
import { fileURLToPath } from 'node:url';

const VERSION_TIMEOUT = 30_000;
export const DEFAULT_PNPM_INSTALL_TIMEOUT = 5 * 60 * 1000;
const OFSL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function resolvePnpmPackageManager(startDirectory) {
  return findPnpmWorkspace(startDirectory)?.packageManager ?? null;
}

export function buildPnpmOfflineInstallInvocation({ targetDirectory, startDirectory = process.cwd(), env = process.env } = {}) {
  if (typeof targetDirectory !== 'string' || !isAbsolute(targetDirectory)) {
    throw new Error('pnpm offline install 必须绑定绝对隔离 targetDirectory');
  }
  if (!existsSync(startDirectory) || !statSync(startDirectory).isDirectory()) {
    throw new Error(`pnpm 起始目录无效：${startDirectory}`);
  }
  const target = resolve(targetDirectory);
  assertIsolatedTargetDirectory(target);
  const targetManifestPath = resolve(target, 'package.json');
  if (!existsSync(targetManifestPath) || !lstatSync(targetManifestPath).isFile()) {
    throw new Error(`隔离 pnpm target 缺少普通 package.json：${targetManifestPath}`);
  }

  const workspace = findPnpmWorkspace(startDirectory);
  const targetManifest = readJson(targetManifestPath);
  if (workspace && targetManifest.packageManager !== workspace.packageManager) {
    throw new Error(`隔离 consumer packageManager 必须来自生态 workspace：${workspace.packageManager}`);
  }
  const packageManager = workspace?.packageManager
    ?? (typeof targetManifest.packageManager === 'string' && targetManifest.packageManager.startsWith('pnpm@')
      ? targetManifest.packageManager
      : null);
  const storeDirectory = resolve(target, '.pnpm-store');
  assertPathAbsent(resolve(target, 'node_modules'), 'pnpm consumer node_modules');
  assertPathAbsent(storeDirectory, 'pnpm offline store');
  const invocationEnv = {
    ...env,
    COREPACK_ENABLE_NETWORK: '0',
    COREPACK_DEFAULT_TO_LATEST: '0',
    COREPACK_ENABLE_AUTO_PIN: '0',
    npm_config_offline: 'true',
    npm_config_link_workspace_packages: 'false',
    npm_config_prefer_workspace_packages: 'false',
  };
  invocationEnv.COREPACK_ENABLE_PROJECT_SPEC = packageManager ? '1' : '0';

  const packageManagerScript = resolvePnpmEntryScript(invocationEnv);
  return {
    command: process.execPath,
    args: [packageManagerScript, '--dir', target, 'install', '--offline', '--ignore-workspace', '--ignore-scripts', '--no-optional', '--no-lockfile', '--store-dir', storeDirectory],
    cwd: target,
    env: invocationEnv,
    packageManager,
    expectedVersion: packageManager ? readPnpmVersion(packageManager) : null,
    storeDirectory,
    targetDirectory: target,
  };
}

export function runPnpmOfflineInstall({
  targetDirectory,
  startDirectory = process.cwd(),
  env = process.env,
  spawn = runTestProcess,
  timeout = DEFAULT_PNPM_INSTALL_TIMEOUT,
} = {}) {
  const invocation = buildPnpmOfflineInstallInvocation({ targetDirectory, startDirectory, env });
  const versionResult = spawn(invocation.command, [invocation.args[0], '--version'], {
    cwd: invocation.cwd,
    env: invocation.env,
    encoding: 'utf8',
    shell: false,
    timeout: VERSION_TIMEOUT,
    stdio: 'pipe',
    windowsHide: true,
  });
  const installedVersion = lastVersionLine(versionResult.stdout, versionResult.stderr);
  if (versionResult.error || versionResult.status !== 0 || !installedVersion) {
    throw new Error(`受控 pnpm 版本探测失败：${versionResult.error?.message ?? versionResult.status}\n${versionResult.stdout ?? ''}\n${versionResult.stderr ?? ''}`);
  }
  if (invocation.expectedVersion && installedVersion !== invocation.expectedVersion) {
    throw new Error(`Corepack pnpm 版本不符：工作区要求 ${invocation.packageManager}，实际 ${installedVersion}`);
  }
  const installResult = spawn(invocation.command, invocation.args, {
    cwd: invocation.cwd,
    env: invocation.env,
    encoding: 'utf8',
    shell: false,
    timeout,
    stdio: 'pipe',
    windowsHide: true,
  });
  if (!installResult.error && installResult.status === 0) assertPnpmOfflineStoreIsolated(invocation.targetDirectory);
  return installResult;
}

export function validatePnpmOfflineArchiveDependencies({ consumerRoot, manifest = null } = {}) {
  const root = resolve(consumerRoot);
  const packageJson = manifest ?? readJson(resolve(root, 'package.json'));
  for (const field of ['devDependencies', 'peerDependencies']) {
    if (Object.keys(packageJson[field] ?? {}).length > 0) throw new Error(`pnpm offline consumer ${field} 不允许增加安装依赖`);
  }
  const dependencies = Object.fromEntries(['dependencies', 'optionalDependencies']
    .flatMap((field) => Object.entries(packageJson[field] ?? {})));
  const overrides = packageJson.pnpm?.overrides;
  if (overrides !== undefined) {
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
      throw new Error('pnpm offline consumer overrides 必须是直接依赖的映射');
    }
    for (const [name, spec] of Object.entries(overrides)) {
      if (!Object.hasOwn(dependencies, name) || spec !== dependencies[name]) {
        throw new Error(`pnpm offline consumer override 必须精确复用同名 sandbox tgz 依赖：${name}=${spec}`);
      }
    }
  }
  const artifactRoot = resolve(root, 'artifacts');
  if (dependencies && Object.keys(dependencies).length > 0) assertOrdinaryDirectory(root, artifactRoot, 'pnpm consumer artifacts');
  for (const [name, spec] of Object.entries(dependencies)) {
    if (name === packageJson.name) throw new Error(`pnpm offline consumer 不得依赖自身 package：${name}`);
    if (typeof spec !== 'string' || !spec.startsWith('file:')) throw new Error(`pnpm offline consumer dependency 必须来自本地 tgz：${name}=${spec}`);
    const archiveRelativePath = spec.slice('file:'.length);
    const segments = archiveRelativePath.split(/[\\/]/u);
    if (!archiveRelativePath.startsWith('./artifacts/')
      || !archiveRelativePath.toLowerCase().endsWith('.tgz')
      || isAbsolute(archiveRelativePath)
      || segments.includes('..')
      || segments.some((segment) => ['node_modules', '.pnpm'].includes(segment.toLowerCase()))) {
      throw new Error(`pnpm offline consumer 只允许 artifacts 内的相对 tgz，拒绝项目/目录/向上/越界路径：${name}=${spec}`);
    }
    const archive = resolve(root, archiveRelativePath);
    assertInside(artifactRoot, archive, `${name} tgz`);
    assertNoSymlinkPath(artifactRoot, archive);
    const archiveStat = lstatSync(archive);
    if (!archiveStat.isFile() || archiveStat.isSymbolicLink()) throw new Error(`pnpm offline consumer dependency 必须是普通 tgz：${name}=${archive}`);
  }
  return { manifest: packageJson, dependencies };
}

export function assertPnpmNodeModulesIsolated(consumerRoot) {
  const nodeModules = resolve(consumerRoot, 'node_modules');
  const nodeModulesStat = lstatSync(nodeModules);
  if (!nodeModulesStat.isDirectory() || nodeModulesStat.isSymbolicLink()) {
    throw new Error(`pnpm node_modules 必须是 sandbox 内的普通目录：${nodeModules}`);
  }
  const rootReal = realpathSync(nodeModules);
  let linkCount = 0;
  const inspect = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isSymbolicLink()) {
        let targetReal;
        let parentReal;
        try {
          targetReal = realpathSync(path);
          parentReal = realpathSync(directory);
        } catch (error) {
          throw new Error(`pnpm installed package link 无法解析：${path}：${error.message}`);
        }
        assertInside(rootReal, targetReal, 'pnpm installed package link target');
        if (isSameOrAncestor(targetReal, parentReal)) {
          throw new Error(`pnpm installed package link 指向自身或祖先，拒绝循环解析：${path} -> ${targetReal}`);
        }
        linkCount += 1;
      } else if (entry.isDirectory()) {
        inspect(path);
      }
    }
  };
  inspect(nodeModules);
  return linkCount;
}

export function assertPnpmOfflineStoreIsolated(consumerRoot) {
  const target = resolve(consumerRoot);
  const store = resolve(target, '.pnpm-store');
  const storeStat = lstatSync(store);
  if (!storeStat.isDirectory() || storeStat.isSymbolicLink()) {
    throw new Error(`pnpm offline store 必须是 consumer 内的普通目录：${store}`);
  }
  assertInside(realpathSync(target), realpathSync(store), 'pnpm offline store');
  return store;
}

function findPnpmWorkspace(startDirectory) {
  let current = resolve(startDirectory);
  while (true) {
    const workspaceManifest = resolve(current, 'pnpm-workspace.yaml');
    const packageManifest = resolve(current, 'package.json');
    if (existsSync(workspaceManifest) && existsSync(packageManifest)) {
      const manifest = readJson(packageManifest);
      if (typeof manifest.packageManager === 'string' && manifest.packageManager.startsWith('pnpm@')) {
        return { root: current, packageManager: manifest.packageManager };
      }
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function readPnpmVersion(packageManager) {
  const match = /^pnpm@(\d+\.\d+\.\d+)(?:\+.*)?$/u.exec(packageManager);
  if (!match) throw new Error(`生态 workspace packageManager 必须精确固定 pnpm 版本：${packageManager}`);
  return match[1];
}

function resolvePnpmEntryScript(env) {
  const pathValue = env.PATH ?? env.Path ?? '';
  const pathEntries = pathValue.split(delimiter).filter(Boolean);
  const names = process.platform === 'win32' ? ['pnpm', 'pnpm.js', 'pnpm.cjs', 'pnpm.cmd', 'pnpm.ps1'] : ['pnpm', 'pnpm.js', 'pnpm.cjs'];
  for (const directory of pathEntries) {
    for (const name of names) {
      const candidate = resolve(directory, name);
      if (!existsSync(candidate) || !statSync(candidate).isFile()) continue;
      const source = readFileSync(candidate, 'utf8');
      const corepackScript = corepackScriptFromShim(source, candidate);
      if (corepackScript && existsSync(corepackScript) && statSync(corepackScript).isFile()) return realpathSync(corepackScript);
      if (/^#![^\r\n]*\bnode\b/u.test(source)) return realpathSync(candidate);
    }
  }
  throw new Error('PATH 中未找到可调用的 Node/Corepack pnpm 入口；禁止自动安装或下载');
}

function corepackScriptFromShim(source, shimPath) {
  const matches = [...source.matchAll(/["']([^"'\r\n]+(?:corepack|Corepack)[\\/]dist[\\/]pnpm\.js)["']/gu)];
  for (const [, rawPath] of matches) {
    const normalized = rawPath.replaceAll('\\', '/');
    if (isAbsolute(normalized) || /^[A-Za-z]:\//u.test(normalized)) return resolve(normalized);
    return resolve(dirname(shimPath), normalized.replace(/^%~dp0[\\/]/iu, ''));
  }
  return null;
}

function assertIsolatedTargetDirectory(targetDirectory) {
  const tempRoot = resolve(OFSL_ROOT, 'temp');
  if (!existsSync(tempRoot) || !lstatSync(tempRoot).isDirectory() || lstatSync(tempRoot).isSymbolicLink()) {
    throw new Error(`OFSL temp 必须是本仓普通目录：${tempRoot}`);
  }
  const relativeTarget = relative(tempRoot, targetDirectory);
  if (!relativeTarget || relativeTarget === '..' || relativeTarget.startsWith(`..${sep}`) || isAbsolute(relativeTarget)) {
    throw new Error(`pnpm 写操作 target 必须位于 OFSL temp：${targetDirectory}`);
  }
  if (!existsSync(targetDirectory) || !lstatSync(targetDirectory).isDirectory()) {
    throw new Error(`pnpm 写操作 target 必须是已存在的普通目录：${targetDirectory}`);
  }
  const rootReal = realpathSync(tempRoot);
  const targetReal = realpathSync(targetDirectory);
  const relativeReal = relative(rootReal, targetReal);
  if (!relativeReal || relativeReal === '..' || relativeReal.startsWith(`..${sep}`) || isAbsolute(relativeReal)) {
    throw new Error(`pnpm 写操作 target 解析越出 OFSL temp：${targetDirectory}`);
  }
  let current = tempRoot;
  for (const segment of relativeTarget.split(/[\\/]/u)) {
    current = resolve(current, segment);
    const currentStat = lstatSync(current);
    if (currentStat.isSymbolicLink() || !currentStat.isDirectory()) {
      throw new Error(`pnpm 写操作 target 路径必须由普通目录组成：${current}`);
    }
  }
}

function assertOrdinaryDirectory(root, directory, label) {
  const relativePath = relative(root, directory);
  if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    throw new Error(`${label} 必须位于 consumer 内：${directory}`);
  }
  let current = root;
  for (const segment of relativePath.split(/[\\/]/u)) {
    current = resolve(current, segment);
    if (!existsSync(current)) throw new Error(`${label} 缺失：${current}`);
    const metadata = lstatSync(current);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) throw new Error(`${label} 路径必须由普通目录组成：${current}`);
  }
}

function assertNoSymlinkPath(root, path) {
  const relativePath = relative(root, path);
  let current = root;
  for (const segment of relativePath.split(/[\\/]/u).filter(Boolean)) {
    current = resolve(current, segment);
    const metadata = lstatSync(current);
    if (metadata.isSymbolicLink()) throw new Error(`pnpm offline tgz 路径禁止 symlink/junction：${current}`);
    if (current !== path && !metadata.isDirectory()) throw new Error(`pnpm offline tgz 父路径必须是目录：${current}`);
  }
}

function assertPathAbsent(path, label) {
  const metadata = lstatSync(path, { throwIfNoEntry: false });
  if (metadata) throw new Error(`${label} 必须在本次 install 前不存在：${path}`);
}

function isSameOrAncestor(candidate, path) {
  const relativePath = relative(resolve(candidate), resolve(path));
  return relativePath === '' || (relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath));
}

function assertInside(root, path, label) {
  if (!isSameOrAncestor(root, path)) {
    throw new Error(`${label} 解析越界：${path}`);
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function lastVersionLine(stdout, stderr) {
  const lines = `${stdout ?? ''}\n${stderr ?? ''}`.trim().split(/\r?\n/u);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const match = /(?:^|\s)(\d+\.\d+\.\d+)(?:\s|$)/u.exec(lines[index]);
    if (match) return match[1];
  }
  return null;
}
