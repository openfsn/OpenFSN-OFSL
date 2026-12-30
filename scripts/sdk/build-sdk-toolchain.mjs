import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { readPathVariable } from '../lib/path-environment.mjs';
import { isTsSdkTypeScriptVersionCompatible } from '../generator/lib/emit-context-module-metadata.mjs';
import { parseOutputLayout, repoRoot } from './sdk-packages.mjs';
import { resolveSharedRepositoryTypeScript } from './typescript-source.mjs';
import { compileTypeScriptProject as compileTypeScriptProjectImplementation } from './typeScriptCompiler.mjs';

export const CHECKOUT_LOCAL_TYPESCRIPT_SOURCE = 'CHECKOUT_LOCAL_REQUIRED';
export const SAME_REPOSITORY_SHARED_TYPESCRIPT_SOURCE = 'SAME_REPOSITORY_SHARED_TYPESCRIPT';
export const EXTERNAL_MANAGED_TOOL_SOURCE = 'EXTERNAL_MANAGED_TOOL';
export const PROJECT_DEPENDENCY_TYPESCRIPT_SOURCE = 'PROJECT_DEPENDENCY';
export const PNPM_WORKSPACE_TYPESCRIPT_SOURCE = 'PNPM_WORKSPACE';
export const DEPENDENCY_FIRST_TYPESCRIPT_SELECTION = 'dependency-first';
export const FORMAL_GLOBAL_THEN_SOURCE_TEMP_TYPESCRIPT_SELECTION = 'formal-global-then-source-temp';
export const MANAGED_TOOLS_ROOT_ENV_KEY = 'OPENFSN_MANAGED_TOOLS_ROOT';
export const SOURCE_REPO_ROOT_ENV_KEY = 'OPENFSN_SOURCE_REPO_ROOT';
export const TYPESCRIPT_SOURCE_ENV_KEY = 'OPENFSN_TYPESCRIPT_SOURCE';
export const GLOBAL_TYPESCRIPT_SOURCE = 'GLOBAL';
export const SOURCE_TEMP_TYPESCRIPT_SOURCE = 'SOURCE_TEMP';
export const TYPESCRIPT_EXTERNAL_ENV_KEYS = Object.freeze([
  'OPENFSN_TYPESCRIPT_TSC',
  'OPENFSN_TYPESCRIPT_ROOT',
  'OPENFSN_TYPESCRIPT_VERSION',
  'OPENFSN_TYPESCRIPT_TREE_SHA256',
]);

export function samePath(left, right) {
  return resolve(left).replaceAll('\\', '/').replace(/\/$/, '').toLowerCase()
    === resolve(right).replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
}

export function isPathInside(parent, candidate) {
  const child = relative(parent, candidate);
  return child !== ''
    && child !== '..'
    && !child.startsWith(`..${sep}`)
    && !isAbsolute(child);
}

export function assertAbsolutePath(path, label) {
  if (typeof path !== 'string' || !isAbsolute(path)) {
    throw new Error(`${label} 必须是 absolute path：${path ?? 'missing'}`);
  }
}

function defaultReadPackageMetadata(root) {
  const packagePath = resolve(root, 'package.json');
  let packageJson;
  try {
    packageJson = JSON.parse(readFileSync(packagePath, 'utf8'));
  } catch (error) {
    throw new Error(`无法读取受管 TypeScript package.json：${packagePath}：${error.message}`);
  }
  if (packageJson?.name !== 'typescript') {
    throw new Error(`受管 TypeScript package.json name 必须为 typescript：${packageJson?.name ?? 'missing'}`);
  }
  if (typeof packageJson?.version !== 'string' || packageJson.version.trim() === '') {
    throw new Error('受管 TypeScript package.json 缺少 version');
  }
  if (!packageJson.bin || typeof packageJson.bin.tsc !== 'string' || packageJson.bin.tsc.trim() === '') {
    throw new Error('受管 TypeScript package.json 缺少 bin.tsc');
  }
  return {
    name: packageJson.name,
    version: packageJson.version,
    bin: packageJson.bin,
  };
}

function defaultReadPackageVersion(root) {
  return defaultReadPackageMetadata(root).version;
}

function assertNoWindowsReparse(path, label, lstat, realpath) {
  let stat;
  try {
    stat = lstat(path);
  } catch (error) {
    throw new Error(`${label} 无法核验路径拓扑：${error.message}`);
  }
  if (!stat || stat.isSymbolicLink?.() || stat.isReparsePoint?.()) {
    throw new Error(`${label} 不得是 symlink/reparse point：${path}`);
  }
  let actualPath;
  try {
    actualPath = realpath(path);
  } catch (error) {
    throw new Error(`${label} 无法解析真实路径：${error.message}`);
  }
  if (!samePath(actualPath, path)) {
    throw new Error(`${label} 真实路径漂移：${path} -> ${actualPath}`);
  }
}

function resolveManagedToolsRoot({ root, configuredRoot, sourceRepoRoot, exists, lstat, realpath }) {
  const sourceRoot = resolve(sourceRepoRoot || root);
  if (!exists(sourceRoot)) throw new Error(`source repo root 不存在：${sourceRoot}`);
  let sourceRootStat;
  try {
    sourceRootStat = lstat(sourceRoot);
  } catch (error) {
    throw new Error(`无法核验 source repo root：${error.message}`);
  }
  if (!sourceRootStat?.isDirectory?.() || sourceRootStat.isSymbolicLink?.()) {
    throw new Error(`source repo root 必须是 regular directory：${sourceRoot}`);
  }
  assertNoWindowsReparse(sourceRoot, 'source repo root', lstat, realpath);
  let sourceRootRealpath;
  try {
    sourceRootRealpath = realpath(sourceRoot);
  } catch (error) {
    throw new Error(`无法解析 source repo root 真实路径：${error.message}`);
  }
  if (!samePath(sourceRootRealpath, sourceRoot)) {
    throw new Error(`source repo root 不得是 link/reparse：${sourceRoot} -> ${sourceRootRealpath}`);
  }
  const expectedCandidate = resolve(sourceRootRealpath, 'temp', 'tools');
  const candidate = resolve(configuredRoot || expectedCandidate);
  const parent = resolve(candidate, '..');
  if (basename(candidate).toLowerCase() !== 'tools' || basename(parent).toLowerCase() !== 'temp') {
    throw new Error(`OPENFSN_MANAGED_TOOLS_ROOT 必须指向 source repo 的 temp/tools：${candidate}`);
  }
  let expectedRealpath;
  let candidateRealpath;
  try {
    expectedRealpath = realpath(expectedCandidate);
    candidateRealpath = realpath(candidate);
  } catch (error) {
    throw new Error(`无法解析 managed tools allowlist 真实路径：${error.message}`);
  }
  if (!samePath(candidateRealpath, candidate)) {
    throw new Error(`managed tools allowlist 不得是 link/reparse：${candidate} -> ${candidateRealpath}`);
  }
  if (!samePath(candidateRealpath, expectedRealpath)) {
    throw new Error(`managed tools allowlist 必须精确绑定 source repo temp/tools：expected=${expectedRealpath} actual=${candidateRealpath}`);
  }
  return {
    sourceRepoRoot: sourceRootRealpath,
    managedToolsRoot: candidateRealpath,
  };
}

function resolveTypeScriptToolOwner(env) {
  const sourceRoot = env?.[SOURCE_REPO_ROOT_ENV_KEY];
  const toolsRoot = env?.[MANAGED_TOOLS_ROOT_ENV_KEY];
  assertAbsolutePath(sourceRoot, SOURCE_REPO_ROOT_ENV_KEY);
  assertAbsolutePath(toolsRoot, MANAGED_TOOLS_ROOT_ENV_KEY);
  const normalizedSourceRoot = resolve(sourceRoot);
  const normalizedToolsRoot = resolve(toolsRoot);
  if (!samePath(normalizedToolsRoot, resolve(normalizedSourceRoot, 'temp', 'tools'))) {
    throw new Error(`${MANAGED_TOOLS_ROOT_ENV_KEY} 必须绑定同一 Source 的 temp/tools`);
  }
  return { sourceRepoRoot: normalizedSourceRoot, managedToolsRoot: normalizedToolsRoot };
}

export function inspectTypeScriptTree(root, {
  lstat = lstatSync,
  readdir = readdirSync,
  realpath = realpathSync,
} = {}) {
  const reasons = [];
  const visit = (currentPath) => {
    let stat;
    try {
      stat = lstat(currentPath);
    } catch (error) {
      reasons.push(`无法核验 TypeScript tree：${currentPath}：${error.message}`);
      return;
    }
    if (stat.isSymbolicLink?.()) reasons.push(`TypeScript tree 不得包含 symlink：${currentPath}`);
    try {
      const actualPath = realpath(currentPath);
      if (!samePath(actualPath, currentPath)) {
        reasons.push(`TypeScript tree 不得包含 link/reparse：${currentPath} -> ${actualPath}`);
      }
    } catch (error) {
      reasons.push(`无法解析 TypeScript tree 真实路径：${currentPath}：${error.message}`);
    }
    if (!stat.isDirectory()) return;
    let names;
    try {
      names = readdir(currentPath);
    } catch (error) {
      reasons.push(`无法读取 TypeScript tree 目录：${currentPath}：${error.message}`);
      return;
    }
    for (const name of names) visit(resolve(currentPath, name));
  };
  visit(resolve(root));
  return [...new Set(reasons)];
}

export function calculateTypeScriptTreeSha256(root, {
  lstat = lstatSync,
  readdir = readdirSync,
  readFile = readFileSync,
} = {}) {
  const rootPath = resolve(root);
  const entries = [];
  const visit = (currentPath) => {
    const stat = lstat(currentPath);
    const relativePath = relative(rootPath, currentPath).replaceAll('\\', '/');
    if (stat.isDirectory()) {
      if (relativePath) entries.push(`dir\0${relativePath}`);
      for (const name of readdir(currentPath)) visit(resolve(currentPath, name));
      return;
    }
    if (!stat.isFile()) throw new Error(`TypeScript tree 只允许 regular file/directory：${currentPath}`);
    const contentHash = createHash('sha256').update(readFile(currentPath)).digest('hex');
    entries.push(`file\0${relativePath}\0${contentHash}`);
  };
  visit(rootPath);
  return createHash('sha256').update(`${entries.sort().join('\n')}\n`).digest('hex');
}

export function resolveTypeScriptToolchain({
  root = repoRoot,
  env = process.env,
  globalRoots,
  exists = existsSync,
  lstat = lstatSync,
  realpath = realpathSync,
  readFile = readFileSync,
  readPackageMetadata = defaultReadPackageMetadata,
  calculateTreeSha256 = (path) => calculateTypeScriptTreeSha256(path),
  inspectTree = (path) => inspectTypeScriptTree(path),
  createRequireImpl = createRequire,
} = {}) {
  const values = Object.fromEntries(TYPESCRIPT_EXTERNAL_ENV_KEYS.map((key) => [key, env?.[key]]));
  const requestedSource = env?.[TYPESCRIPT_SOURCE_ENV_KEY];
  const provided = TYPESCRIPT_EXTERNAL_ENV_KEYS.some((key) => typeof values[key] === 'string' && values[key].trim() !== '')
    || (typeof requestedSource === 'string' && requestedSource.trim() !== '');
  if (!provided) {
    const sourceRepoRoot = env?.[SOURCE_REPO_ROOT_ENV_KEY];
    if (sourceRepoRoot !== undefined) {
      if (typeof sourceRepoRoot !== 'string' || sourceRepoRoot.trim() === '') {
        throw new Error(`${SOURCE_REPO_ROOT_ENV_KEY} 必须是非空 canonical source checkout 路径`);
      }
      return {
        source: SAME_REPOSITORY_SHARED_TYPESCRIPT_SOURCE,
        ...resolveSharedRepositoryTypeScript({
          root,
          sourceRepoRoot,
          exists,
          lstat,
          realpath,
          readFile,
          readPackageMetadata,
          samePath,
          isPathInside,
        }),
      };
    }
    const typescriptRoot = resolveLocalTypeScriptRoot(root, exists, realpath);
    return {
      source: CHECKOUT_LOCAL_TYPESCRIPT_SOURCE,
      compilerPath: resolveLocalTypeScriptCompiler(root, exists, realpath),
      root: resolve(root),
      typescriptRoot,
    };
  }
  const missing = TYPESCRIPT_EXTERNAL_ENV_KEYS.filter((key) => typeof values[key] !== 'string' || values[key].trim() === '');
  if (missing.length > 0) throw new Error(`managed external TypeScript env 必须同时提供：${missing.join(', ')}`);
  assertAbsolutePath(values.OPENFSN_TYPESCRIPT_ROOT, 'OPENFSN_TYPESCRIPT_ROOT');
  assertAbsolutePath(values.OPENFSN_TYPESCRIPT_TSC, 'OPENFSN_TYPESCRIPT_TSC');
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(values.OPENFSN_TYPESCRIPT_VERSION)) {
    throw new Error(`OPENFSN_TYPESCRIPT_VERSION 不是合法版本：${values.OPENFSN_TYPESCRIPT_VERSION}`);
  }
  if (!/^[0-9a-f]{64}$/.test(values.OPENFSN_TYPESCRIPT_TREE_SHA256)) {
    throw new Error('OPENFSN_TYPESCRIPT_TREE_SHA256 必须是 64 位小写 SHA-256');
  }
  const externalRoot = resolve(values.OPENFSN_TYPESCRIPT_ROOT);
  const compilerPath = resolve(values.OPENFSN_TYPESCRIPT_TSC);
  const selectedSource = requestedSource ?? EXTERNAL_MANAGED_TOOL_SOURCE;
  const isProjectDependency = selectedSource === PROJECT_DEPENDENCY_TYPESCRIPT_SOURCE;
  const isPnpmWorkspace = selectedSource === PNPM_WORKSPACE_TYPESCRIPT_SOURCE;
  const isDependencySource = isProjectDependency || isPnpmWorkspace;
  const isManagedSource = selectedSource === SOURCE_TEMP_TYPESCRIPT_SOURCE
    || selectedSource === EXTERNAL_MANAGED_TOOL_SOURCE;
  if (![GLOBAL_TYPESCRIPT_SOURCE, SOURCE_TEMP_TYPESCRIPT_SOURCE, EXTERNAL_MANAGED_TOOL_SOURCE,
    PROJECT_DEPENDENCY_TYPESCRIPT_SOURCE, PNPM_WORKSPACE_TYPESCRIPT_SOURCE].includes(selectedSource)) {
    throw new Error(`${TYPESCRIPT_SOURCE_ENV_KEY} 来源无效：${selectedSource}`);
  }
  const managedTools = selectedSource === GLOBAL_TYPESCRIPT_SOURCE || isDependencySource
    ? null
    : resolveManagedToolsRoot({
      root,
      configuredRoot: env?.[MANAGED_TOOLS_ROOT_ENV_KEY],
      sourceRepoRoot: env?.[SOURCE_REPO_ROOT_ENV_KEY],
      exists,
      lstat,
      realpath,
    });
  const toolOwner = selectedSource === GLOBAL_TYPESCRIPT_SOURCE || isDependencySource
    ? resolveTypeScriptToolOwner(env)
    : null;
  const dependencyRoot = toolOwner?.sourceRepoRoot ?? root;
  if (!exists(externalRoot)) throw new Error(`managed external TypeScript root 不存在：${externalRoot}`);
  if (!exists(compilerPath)) throw new Error(`managed external TypeScript tsc 不存在：${compilerPath}`);
  let rootStat;
  let compilerInputStat;
  try {
    rootStat = lstat(externalRoot);
    compilerInputStat = lstat(compilerPath);
  } catch (error) {
    throw new Error(`无法核验 managed external TypeScript root/compiler：${error.message}`);
  }
  if (!rootStat?.isDirectory?.() || rootStat.isSymbolicLink?.()) {
    throw new Error(`managed external TypeScript root 必须是 regular directory：${externalRoot}`);
  }
  assertNoWindowsReparse(externalRoot, 'managed external TypeScript root', lstat, realpath);
  assertNoWindowsReparse(compilerPath, 'managed external TypeScript compiler', lstat, realpath);
  let rootRealpath;
  let compilerRealpath;
  try {
    rootRealpath = realpath(externalRoot);
    compilerRealpath = realpath(compilerPath);
  } catch (error) {
    throw new Error(`无法解析 managed external TypeScript 真实路径：${error.message}`);
  }
  if (!samePath(rootRealpath, externalRoot)) {
    throw new Error(`managed external TypeScript root 不得是 link/reparse：${externalRoot} -> ${rootRealpath}`);
  }
  const knownGlobalRoots = globalRoots ?? resolveGlobalTypeScriptRoots(env);
  if (selectedSource === GLOBAL_TYPESCRIPT_SOURCE
    && !knownGlobalRoots.some((candidate) => samePath(realpath(resolve(candidate)), rootRealpath))) {
    throw new Error(`全局 TypeScript root 未由全局 npm package 路径发现：${rootRealpath}`);
  }
  if (isProjectDependency) {
    const projectTypeScriptRoot = resolveLocalTypeScriptRoot(dependencyRoot, exists, realpath);
    if (!samePath(projectTypeScriptRoot, rootRealpath)) {
      throw new Error(`PROJECT_DEPENDENCY TypeScript root 必须精确对应项目 node_modules：expected=${projectTypeScriptRoot} actual=${rootRealpath}`);
    }
  } else if (isPnpmWorkspace) {
    const workspaceTypeScriptRoot = resolvePnpmWorkspaceTypeScriptRoot(dependencyRoot, { createRequireImpl, exists, realpath, readFile });
    if (!workspaceTypeScriptRoot || !samePath(workspaceTypeScriptRoot, rootRealpath)) {
      throw new Error(`PNPM_WORKSPACE TypeScript root 必须精确对应 Node workspace 解析结果：expected=${workspaceTypeScriptRoot ?? 'missing'} actual=${rootRealpath}`);
    }
  }
  if (isManagedSource && !isPathInside(managedTools.managedToolsRoot, rootRealpath)) {
    throw new Error(`managed external TypeScript root 越出 temp/tools allowlist：${rootRealpath}`);
  }
  const packageMetadata = readPackageMetadata(rootRealpath);
  const packageVersion = packageMetadata?.version;
  if (packageVersion !== values.OPENFSN_TYPESCRIPT_VERSION) {
    throw new Error(`managed external TypeScript version mismatch：env=${values.OPENFSN_TYPESCRIPT_VERSION} package=${packageVersion}`);
  }
  const expectedRootName = `typescript-${values.OPENFSN_TYPESCRIPT_VERSION}`;
  if (isManagedSource && basename(rootRealpath).toLowerCase() !== expectedRootName.toLowerCase()) {
    throw new Error(`managed external TypeScript root basename 必须为 ${expectedRootName}：${rootRealpath}`);
  }
  if (!isPathInside(rootRealpath, compilerRealpath)) {
    throw new Error(`managed external TypeScript compiler realpath 越出 root：${compilerRealpath}`);
  }
  if (!compilerInputStat?.isFile?.() || compilerInputStat.isSymbolicLink?.()) {
    throw new Error(`OPENFSN_TYPESCRIPT_TSC 必须是 regular file：${compilerPath}`);
  }
  assertNoWindowsReparse(rootRealpath, 'managed external TypeScript root', lstat, realpath);
  assertNoWindowsReparse(compilerRealpath, 'managed external TypeScript compiler', lstat, realpath);
  const topologyReasons = inspectTree(rootRealpath);
  if (topologyReasons.length > 0) throw new Error(topologyReasons.join('；'));
  const packageBinTsc = packageMetadata?.bin?.tsc;
  if (typeof packageBinTsc !== 'string' || packageBinTsc.trim() === '' || isAbsolute(packageBinTsc)) {
    throw new Error('受管 TypeScript package.json bin.tsc 必须是 root 内相对路径');
  }
  const packageCompilerPath = resolve(rootRealpath, packageBinTsc);
  if (!isPathInside(rootRealpath, packageCompilerPath)) {
    throw new Error(`受管 TypeScript package.json bin.tsc 越出 root：${packageBinTsc}`);
  }
  let packageCompilerRealpath;
  try {
    packageCompilerRealpath = realpath(packageCompilerPath);
  } catch (error) {
    throw new Error(`无法解析 package.json bin.tsc 真实路径：${error.message}`);
  }
  if (!samePath(packageCompilerRealpath, compilerRealpath)) {
    throw new Error(`OPENFSN_TYPESCRIPT_TSC 必须精确对应 package.json bin.tsc：env=${compilerRealpath} package=${packageCompilerRealpath}`);
  }
  let compilerStat;
  try {
    compilerStat = lstat(compilerRealpath);
  } catch (error) {
    throw new Error(`无法核验 TypeScript compiler regular file：${error.message}`);
  }
  if (!compilerStat?.isFile?.() || compilerStat.isSymbolicLink?.()) {
    throw new Error(`TypeScript compiler 必须是 regular file：${compilerRealpath}`);
  }
  const treeSha256 = calculateTreeSha256(rootRealpath);
  if (treeSha256 !== values.OPENFSN_TYPESCRIPT_TREE_SHA256) {
    throw new Error(`managed external TypeScript tree SHA-256 mismatch：env=${values.OPENFSN_TYPESCRIPT_TREE_SHA256} actual=${treeSha256}`);
  }
  return {
    source: selectedSource,
    compilerPath: compilerRealpath,
    root: rootRealpath,
    typescriptRoot: rootRealpath,
    sourceRepoRoot: managedTools?.sourceRepoRoot ?? toolOwner?.sourceRepoRoot ?? null,
    managedToolsRoot: managedTools?.managedToolsRoot ?? toolOwner?.managedToolsRoot ?? null,
    packageBinTsc: packageCompilerRealpath,
    version: packageVersion,
    treeSha256,
  };
}

export function createPreferredTypeScriptEnvironment({
  root = repoRoot,
  sourceRepoRoot = process.env[SOURCE_REPO_ROOT_ENV_KEY] ?? root,
  managedToolsRoot = resolve(sourceRepoRoot, 'temp', 'tools'),
  managedRoot = resolve(managedToolsRoot, 'typescript-5.9.3'),
  environment = process.env,
  globalRoots = resolveGlobalTypeScriptRoots(environment),
  selectionMode = DEPENDENCY_FIRST_TYPESCRIPT_SELECTION,
  createRequireImpl = createRequire,
} = {}) {
  const sourceMarker = environment[TYPESCRIPT_SOURCE_ENV_KEY];
  const packageVersionRange = isTsSdkTypeScriptVersionCompatible;
  const hasExternalBinding = TYPESCRIPT_EXTERNAL_ENV_KEYS.some((key) => (
    typeof environment[key] === 'string' && environment[key].trim() !== ''
  ));
  if ((typeof sourceMarker === 'string' && sourceMarker !== '') || hasExternalBinding) {
    const pinnedSource = sourceMarker ?? SOURCE_TEMP_TYPESCRIPT_SOURCE;
    const pinnedEnvironment = { ...environment, [TYPESCRIPT_SOURCE_ENV_KEY]: pinnedSource };
    const toolchain = resolveTypeScriptToolchain({ root, env: pinnedEnvironment, globalRoots });
    const compatibilityRoot = [PROJECT_DEPENDENCY_TYPESCRIPT_SOURCE, PNPM_WORKSPACE_TYPESCRIPT_SOURCE].includes(toolchain.source)
      ? sourceRepoRoot
      : root;
    if (!packageVersionRange(toolchain.version, compatibilityRoot)) {
      throw new Error(`已绑定 TypeScript 版本不满足当前 Source package.json 范围：${toolchain.version}`);
    }
    const api = loadManagedTypeScript(toolchain.root);
    if (api.version !== toolchain.version) throw new Error(`Compiler API 版本与 package.json 不一致：${api.version}`);
    return { env: pinnedEnvironment, toolchain };
  }
  const failures = [];
  let candidates;
  if (selectionMode === FORMAL_GLOBAL_THEN_SOURCE_TEMP_TYPESCRIPT_SELECTION) {
    candidates = [
      ...globalRoots.map((candidateRoot) => ({ source: GLOBAL_TYPESCRIPT_SOURCE, root: resolve(candidateRoot) })),
      { source: SOURCE_TEMP_TYPESCRIPT_SOURCE, root: resolve(managedRoot) },
    ];
  } else if (selectionMode === DEPENDENCY_FIRST_TYPESCRIPT_SELECTION) {
    candidates = [];
    const dependencyRoot = resolve(sourceRepoRoot);
    const projectTypeScriptRoot = resolve(dependencyRoot, 'node_modules', 'typescript');
    if (existsSync(resolve(projectTypeScriptRoot, 'package.json'))) {
      candidates.push({ source: PROJECT_DEPENDENCY_TYPESCRIPT_SOURCE, root: projectTypeScriptRoot });
    }
    try {
      const workspaceTypeScriptRoot = resolvePnpmWorkspaceTypeScriptRoot(dependencyRoot, { createRequireImpl });
      const projectRootRealpath = realpathSync(dependencyRoot);
      const projectTypeScriptRealpath = existsSync(projectTypeScriptRoot) ? realpathSync(projectTypeScriptRoot) : null;
      if (workspaceTypeScriptRoot
        && (!projectTypeScriptRealpath
          || !samePath(projectTypeScriptRealpath, workspaceTypeScriptRoot)
          || !isPathInside(projectRootRealpath, workspaceTypeScriptRealpath))) {
        candidates.push({ source: PNPM_WORKSPACE_TYPESCRIPT_SOURCE, root: workspaceTypeScriptRoot });
      }
    } catch (error) {
      failures.push(`PNPM_WORKSPACE: ${error instanceof Error ? error.message : String(error)}`);
    }
    candidates.push(...globalRoots.map((candidateRoot) => ({ source: GLOBAL_TYPESCRIPT_SOURCE, root: resolve(candidateRoot) })));
  } else {
    throw new Error(`TypeScript selection mode 无效：${selectionMode}`);
  }
  for (const candidate of candidates) {
    try {
      const packageRoot = [PROJECT_DEPENDENCY_TYPESCRIPT_SOURCE, PNPM_WORKSPACE_TYPESCRIPT_SOURCE].includes(candidate.source)
        ? realpathSync(candidate.root)
        : resolve(candidate.root);
      const metadata = defaultReadPackageMetadata(packageRoot);
      if (metadata?.name !== 'typescript') throw new Error('package name 必须为 typescript');
      const compatibilityRoot = selectionMode === DEPENDENCY_FIRST_TYPESCRIPT_SELECTION ? sourceRepoRoot : root;
      if (!packageVersionRange(metadata.version, compatibilityRoot)) {
        throw new Error(`TypeScript 版本不满足当前 Source package.json 范围：${metadata.version ?? 'missing'}`);
      }
      const compilerRelative = metadata.bin?.tsc;
      if (typeof compilerRelative !== 'string' || compilerRelative.trim() === '' || isAbsolute(compilerRelative)) {
        throw new Error('package.json bin.tsc 必须是 package root 内相对路径');
      }
      const compilerPath = resolve(packageRoot, compilerRelative);
      const treeSha256 = calculateTypeScriptTreeSha256(packageRoot);
      const selectedEnvironment = {
        ...environment,
        [SOURCE_REPO_ROOT_ENV_KEY]: resolve(sourceRepoRoot),
        [MANAGED_TOOLS_ROOT_ENV_KEY]: resolve(managedToolsRoot),
        [TYPESCRIPT_SOURCE_ENV_KEY]: candidate.source,
        OPENFSN_TYPESCRIPT_ROOT: packageRoot,
        OPENFSN_TYPESCRIPT_TSC: compilerPath,
        OPENFSN_TYPESCRIPT_TREE_SHA256: treeSha256,
        OPENFSN_TYPESCRIPT_VERSION: metadata.version,
      };
      const toolchain = resolveTypeScriptToolchain({ root, env: selectedEnvironment, globalRoots, createRequireImpl });
      const api = loadManagedTypeScript(toolchain.root);
      if (api.version !== toolchain.version) throw new Error(`Compiler API 版本与 package.json 不一致：${api.version}`);
      return { env: selectedEnvironment, toolchain };
    } catch (error) {
      failures.push(`${candidate.source} ${candidate.root}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`没有可用的 TypeScript 工具：${failures.join('；')}`);
}

export function resolveGlobalTypeScriptRoots(environment = process.env) {
  const candidates = [];
  if (environment.APPDATA) candidates.push(resolve(environment.APPDATA, 'npm', 'node_modules', 'typescript'));
  const prefix = environment.npm_config_prefix ?? environment.NPM_CONFIG_PREFIX;
  if (prefix) {
    candidates.push(resolve(prefix, 'node_modules', 'typescript'));
    candidates.push(resolve(prefix, 'lib', 'node_modules', 'typescript'));
  }
  for (const directory of String(readPathVariable(environment) ?? '').split(delimiter)) {
    if (!directory) continue;
    const wrapperNames = process.platform === 'win32' ? ['tsc.cmd', 'tsc.ps1', 'tsc.exe'] : ['tsc'];
    if (!wrapperNames.some((name) => existsSync(resolve(directory, name)))) continue;
    candidates.push(resolve(directory, 'node_modules', 'typescript'));
    candidates.push(resolve(directory, '..', 'lib', 'node_modules', 'typescript'));
  }
  return [...new Set(candidates.map((candidate) => resolve(candidate)))].filter((candidate) => existsSync(resolve(candidate, 'package.json')));
}

export function createManagedTypeScriptEnvironment({
  root = repoRoot,
  managedRoot = resolve(root, 'temp', 'tools', 'typescript-5.9.3'),
} = {}) {
  const externalRoot = resolve(managedRoot);
  const compilerPath = resolve(externalRoot, 'bin', 'tsc');
  const version = defaultReadPackageVersion(externalRoot);
  const treeSha256 = calculateTypeScriptTreeSha256(externalRoot);
  const env = {
    OPENFSN_TYPESCRIPT_TSC: compilerPath,
    OPENFSN_TYPESCRIPT_ROOT: externalRoot,
    OPENFSN_TYPESCRIPT_VERSION: version,
    OPENFSN_TYPESCRIPT_TREE_SHA256: treeSha256,
    [MANAGED_TOOLS_ROOT_ENV_KEY]: resolve(root, 'temp', 'tools'),
    [SOURCE_REPO_ROOT_ENV_KEY]: resolve(root),
  };
  return {
    env,
    toolchain: resolveTypeScriptToolchain({ root, env }),
  };
}

export function resolveLocalTypeScriptCompiler(root = repoRoot, exists = existsSync, realpath = realpathSync) {
  const candidates = [
    resolve(root, 'node_modules', 'typescript', 'bin', 'tsc'),
    resolve(root, 'node_modules', '.bin', 'tsc'),
  ];
  const compilerPath = candidates.find((candidate) => exists(candidate));
  if (!compilerPath) {
    throw new Error(`缺少受控本地 TypeScript compiler；仅允许使用仓库内已存在的 compiler：${candidates.join('、')}`);
  }
  let checkoutRealpath;
  let compilerRealpath;
  try {
    checkoutRealpath = realpath(root);
    compilerRealpath = realpath(compilerPath);
  } catch (error) {
    throw new Error(`无法解析受控本地 TypeScript compiler 的真实路径：${error.message}`);
  }
  const relation = relative(checkoutRealpath, compilerRealpath);
  const isContained = relation !== ''
    && relation !== '..'
    && !relation.startsWith(`..${sep}`)
    && !isAbsolute(relation);
  if (!isContained) {
    throw new Error(`TypeScript compiler realpath 越出当前 checkout root：${compilerRealpath}`);
  }
  return compilerRealpath;
}

export function resolveLocalTypeScriptRoot(root = repoRoot, exists = existsSync, realpath = realpathSync) {
  const packageRoot = resolve(root, 'node_modules', 'typescript');
  if (!exists(packageRoot)) {
    throw new Error(`缺少受控本地 TypeScript package：${packageRoot}`);
  }
  let packageRealpath;
  let checkoutRealpath;
  try {
    packageRealpath = realpath(packageRoot);
    checkoutRealpath = realpath(root);
  } catch (error) {
    throw new Error(`无法解析受控本地 TypeScript package 的真实路径：${error.message}`);
  }
  if (!isPathInside(checkoutRealpath, packageRealpath)) {
    throw new Error(`TypeScript package realpath 越出当前 checkout root：${packageRealpath}`);
  }
  return packageRealpath;
}

export function resolvePnpmWorkspaceTypeScriptRoot(root = repoRoot, {
  createRequireImpl = createRequire,
  exists = existsSync,
  realpath = realpathSync,
  readFile = readFileSync,
} = {}) {
  const workspaceRoot = findPnpmWorkspaceRoot(root, { exists, realpath, readFile });
  if (!workspaceRoot) return null;
  const sourceRoot = realpath(root);
  if (!isPathInside(workspaceRoot, sourceRoot)) return null;

  let packageJsonPath;
  try {
    packageJsonPath = createRequireImpl(resolve(workspaceRoot, 'package.json')).resolve('typescript/package.json');
  } catch (error) {
    if (error?.code === 'MODULE_NOT_FOUND' || error?.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED') return null;
    throw new Error(`无法经 Node workspace 解析 TypeScript package.json：${error.message}`);
  }
  let packageRoot;
  try {
    packageRoot = dirname(realpath(packageJsonPath));
  } catch (error) {
    throw new Error(`无法解析 Node workspace TypeScript package realpath：${error.message}`);
  }
  if (!isPathInside(resolve(workspaceRoot, 'node_modules'), packageRoot)) return null;
  return packageRoot;
}

function findPnpmWorkspaceRoot(root, { exists, realpath, readFile }) {
  let current = resolve(root);
  while (true) {
    if (exists(resolve(current, 'pnpm-workspace.yaml'))) {
      const packageJsonPath = resolve(current, 'package.json');
      if (!exists(packageJsonPath)) return null;
      let packageJson;
      try {
        packageJson = JSON.parse(readFile(packageJsonPath, 'utf8'));
      } catch (error) {
        throw new Error(`无法读取 pnpm workspace package.json：${packageJsonPath}：${error.message}`);
      }
      if (typeof packageJson.packageManager === 'string' && packageJson.packageManager.startsWith('pnpm@')) {
        return realpath(current);
      }
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function loadManagedTypeScript(typescriptRoot, {
  exists = existsSync,
  lstat = lstatSync,
  realpath = realpathSync,
  createRequireImpl = createRequire,
} = {}) {
  assertAbsolutePath(typescriptRoot, 'TypeScript root');
  const root = resolve(typescriptRoot);
  const modulePath = resolve(root, 'lib', 'typescript.js');
  if (!exists(modulePath)) {
    throw new Error(`受管 TypeScript 缺少 lib/typescript.js：${modulePath}`);
  }
  assertNoWindowsReparse(root, '受管 TypeScript root', lstat, realpath);
  assertNoWindowsReparse(modulePath, '受管 TypeScript API', lstat, realpath);
  let rootRealpath;
  let moduleRealpath;
  try {
    rootRealpath = realpath(root);
    moduleRealpath = realpath(modulePath);
  } catch (error) {
    throw new Error(`无法解析受管 TypeScript API 真实路径：${error.message}`);
  }
  if (!isPathInside(rootRealpath, moduleRealpath)) {
    throw new Error(`受管 TypeScript API 越出 root：${moduleRealpath}`);
  }
  try {
    const requireManaged = createRequireImpl(moduleRealpath);
    const typescriptApi = requireManaged(moduleRealpath);
    if (typeof typescriptApi?.readConfigFile !== 'function'
      || typeof typescriptApi?.parseJsonConfigFileContent !== 'function'
      || typeof typescriptApi?.createProgram !== 'function'
      || typeof typescriptApi?.getPreEmitDiagnostics !== 'function') {
      throw new Error('受管 TypeScript API 缺少必要 Compiler API');
    }
    return typescriptApi;
  } catch (error) {
    throw new Error(`加载受管 TypeScript Compiler API 失败：${error.message}`);
  }
}

export function compileTypeScriptProject({ typescriptRoot, typescriptApi, ...options } = {}) {
  return compileTypeScriptProjectImplementation({
    ...options,
    typescriptApi: typescriptApi ?? loadManagedTypeScript(typescriptRoot),
  });
}
