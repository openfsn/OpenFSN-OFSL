import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from 'node:fs';
import { delimiter, isAbsolute, relative, resolve, sep } from 'node:path';
import { readPathVariable } from '../lib/path-environment.mjs';

export const PLAYWRIGHT_VERSION = '1.62.1';
export const PLAYWRIGHT_BROWSERS = Object.freeze(['chromium', 'firefox', 'webkit']);
export const PLAYWRIGHT_SOURCE_ENV_KEY = 'OPENFSN_PLAYWRIGHT_SOURCE';
export const PLAYWRIGHT_PACKAGE_ENV_KEYS = Object.freeze([
  'OPENFSN_PLAYWRIGHT_ROOT',
  'OPENFSN_PLAYWRIGHT_VERSION',
  'OPENFSN_PLAYWRIGHT_TREE_SHA256',
  'OPENFSN_PLAYWRIGHT_CACHE_ROOT',
]);
export const PLAYWRIGHT_ENV_KEYS = Object.freeze([
  PLAYWRIGHT_SOURCE_ENV_KEY,
  ...PLAYWRIGHT_PACKAGE_ENV_KEYS,
  'PLAYWRIGHT_BROWSERS_PATH',
  ...PLAYWRIGHT_BROWSERS.flatMap((browser) => browserEnvironmentKeys(browser)),
]);

export function browserEnvironmentKeys(browser) {
  if (!PLAYWRIGHT_BROWSERS.includes(browser)) throw new Error(`Playwright browser 无效：${browser}`);
  const prefix = `OPENFSN_PLAYWRIGHT_${browser.toUpperCase()}`;
  return [`${prefix}_EXECUTABLE`, `${prefix}_SHA256`];
}

export function resolveGlobalPlaywrightRoots(environment = process.env) {
  const candidates = [];
  if (environment.APPDATA) candidates.push(resolve(environment.APPDATA, 'npm', 'node_modules', 'playwright'));
  const prefix = environment.npm_config_prefix ?? environment.NPM_CONFIG_PREFIX;
  if (prefix) {
    candidates.push(resolve(prefix, 'node_modules', 'playwright'));
    candidates.push(resolve(prefix, 'lib', 'node_modules', 'playwright'));
  }
  for (const directory of String(readPathVariable(environment) ?? '').split(delimiter)) {
    if (!directory) continue;
    candidates.push(resolve(directory, 'node_modules', 'playwright'));
    candidates.push(resolve(directory, '..', 'node_modules', 'playwright'));
  }
  // 复用 Windows 主机已校验的 Codex 运行时 Playwright 实例，避免重复安装。
  if (process.platform === 'win32' && environment.USERPROFILE) {
    candidates.push(resolve(environment.USERPROFILE, '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'node_modules', 'playwright'));
  }
  return [...new Set(candidates.map((candidate) => resolve(candidate)))].filter((candidate) => (
    existsSync(resolve(candidate, 'package.json'))
  ));
}

export function createPreferredPlaywrightEnvironment({
  environment = process.env,
  sourceRepoRoot,
  browser = 'chromium',
  requireBoundBrowser = false,
  globalRoots = resolveGlobalPlaywrightRoots(environment),
  fallbackRoot = resolve(sourceRepoRoot, 'temp/tools/playwright-1.62.1/node_modules/playwright'),
  requirePackage = (packageRoot) => createRequire(resolve(packageRoot, 'package.json'))(packageRoot),
  hashTree = calculatePackageTreeSha256,
} = {}) {
  if (!sourceRepoRoot || !isAbsolute(sourceRepoRoot)) throw new Error('Playwright Source owner 必须是绝对路径');
  const pinnedSource = environment[PLAYWRIGHT_SOURCE_ENV_KEY];
  const isBound = Boolean(pinnedSource)
    || PLAYWRIGHT_PACKAGE_ENV_KEYS.some((key) => hasValue(environment[key]))
    || PLAYWRIGHT_BROWSERS.some((name) => browserEnvironmentKeys(name).some((key) => hasValue(environment[key])));
  const missingIdentity = [PLAYWRIGHT_SOURCE_ENV_KEY, ...PLAYWRIGHT_PACKAGE_ENV_KEYS]
    .filter((key) => !hasValue(environment[key]));
  if (isBound && missingIdentity.length > 0) {
    throw new Error(`Playwright 身份字段不完整：${missingIdentity.join(', ')}`);
  }
  const browserKeys = browserEnvironmentKeys(browser);
  const missingBrowserKeys = browserKeys.filter((key) => !hasValue(environment[key]));
  if (isBound && requireBoundBrowser && missingBrowserKeys.length > 0) {
    throw new Error(`Playwright ${browser} executable 身份字段不完整：${missingBrowserKeys.join(', ')}`);
  }
  const candidates = isBound
    ? [{ source: pinnedSource, root: environment.OPENFSN_PLAYWRIGHT_ROOT }]
    : [
      ...globalRoots.map((root) => ({ source: 'GLOBAL', root })),
      { source: 'SOURCE_TEMP', root: fallbackRoot },
    ];
  const failures = [];
  for (const candidate of candidates) {
    try {
      if (!['GLOBAL', 'SOURCE_TEMP'].includes(candidate.source)) throw new Error('Playwright 来源字段无效');
      if (typeof candidate.root !== 'string' || !isAbsolute(candidate.root)) throw new Error('Playwright 包根必须是绝对路径');
      const packageRoot = resolve(candidate.root);
      const packagePath = resolve(packageRoot, 'package.json');
      const packageInfo = JSON.parse(readFileSync(packagePath, 'utf8'));
      if (packageInfo.name !== 'playwright') throw new Error('包名必须是 playwright');
      if (packageInfo.version !== PLAYWRIGHT_VERSION) throw new Error(`版本必须是 ${PLAYWRIGHT_VERSION}，实际为 ${packageInfo.version}`);
      const rootRealpath = realpathSync(packageRoot);
      if (!samePath(rootRealpath, packageRoot)) throw new Error('Playwright 包根不得是 link/reparse');
      if (candidate.source === 'GLOBAL'
        && !globalRoots.some((root) => samePath(realpathSync(root), rootRealpath))) {
        throw new Error('Playwright 包根不是全局 npm package 实现目录');
      }
      if (candidate.source === 'SOURCE_TEMP'
        && !isInside(resolve(sourceRepoRoot, 'temp/tools'), rootRealpath)) {
        throw new Error('Playwright 回退包必须位于 Source temp/tools');
      }
      const treeSha256 = hashTree(rootRealpath);
      if (pinnedSource && (environment.OPENFSN_PLAYWRIGHT_VERSION !== packageInfo.version
        || environment.OPENFSN_PLAYWRIGHT_TREE_SHA256 !== treeSha256)) {
        throw new Error('Playwright 版本或完整 package tree 摘要漂移');
      }
      const cacheInput = isBound
        ? environment.OPENFSN_PLAYWRIGHT_CACHE_ROOT
        : environment.PLAYWRIGHT_BROWSERS_PATH;
      if (!cacheInput || !isAbsolute(cacheInput)) throw new Error('PLAYWRIGHT_BROWSERS_PATH 必须指向已有共享浏览器缓存');
      const cacheRoot = resolve(cacheInput);
      const cacheRealpath = realpathSync(cacheRoot);
      if (!samePath(cacheRealpath, cacheRoot) || !lstatSync(cacheRoot).isDirectory()) {
        throw new Error('浏览器缓存根必须是 regular directory');
      }
      const previousCacheRoot = process.env.PLAYWRIGHT_BROWSERS_PATH;
      let playwright;
      let executablePath;
      try {
        process.env.PLAYWRIGHT_BROWSERS_PATH = cacheRealpath;
        playwright = requirePackage(rootRealpath);
        const engine = playwright?.[browser];
        if (typeof engine?.executablePath !== 'function') throw new Error(`Playwright 未提供 ${browser} executablePath`);
        executablePath = engine.executablePath();
      } finally {
        if (previousCacheRoot === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
        else process.env.PLAYWRIGHT_BROWSERS_PATH = previousCacheRoot;
      }
      if (!executablePath || !existsSync(executablePath)) throw new Error(`${browser} 浏览器缓存可执行文件不存在：${executablePath ?? ''}`);
      const executableRealpath = realpathSync(executablePath);
      if (!isInside(cacheRealpath, executableRealpath)) throw new Error(`${browser} 浏览器 executable 越出缓存根：${executableRealpath}`);
      const executableSha256 = hashRegularFile(executableRealpath);
      const hasBrowserBinding = browserKeys.some((key) => hasValue(environment[key]));
      if (hasBrowserBinding && browserKeys.some((key) => !hasValue(environment[key]))) {
        throw new Error(`Playwright ${browser} executable 身份字段不完整`);
      }
      const engineIdentity = Object.fromEntries(browserKeys.map((key, index) => [
        key,
        index === 0 ? executableRealpath : executableSha256,
      ]));
      if (hasBrowserBinding && browserKeys.some((key) => environment[key] !== engineIdentity[key])) {
        throw new Error(`Playwright ${browser} executable 路径或摘要漂移`);
      }
      const selectedEnvironment = {
        ...environment,
        PLAYWRIGHT_BROWSERS_PATH: cacheRealpath,
        [PLAYWRIGHT_SOURCE_ENV_KEY]: candidate.source,
        OPENFSN_PLAYWRIGHT_ROOT: rootRealpath,
        OPENFSN_PLAYWRIGHT_VERSION: packageInfo.version,
        OPENFSN_PLAYWRIGHT_TREE_SHA256: treeSha256,
        OPENFSN_PLAYWRIGHT_CACHE_ROOT: cacheRealpath,
        ...engineIdentity,
      };
      if (isBound) {
        for (const key of [PLAYWRIGHT_SOURCE_ENV_KEY, ...PLAYWRIGHT_PACKAGE_ENV_KEYS, 'PLAYWRIGHT_BROWSERS_PATH']) {
          if (environment[key] !== selectedEnvironment[key]) throw new Error(`${key} 与当前 Playwright 解析不一致`);
        }
      }
      return {
        env: selectedEnvironment,
        source: candidate.source,
        packageRoot: rootRealpath,
        version: packageInfo.version,
        treeSha256,
        cacheRoot: cacheRealpath,
        browser,
        executablePath: executableRealpath,
        executableSha256,
      };
    } catch (error) {
      failures.push(`${candidate.source ?? 'unknown'} ${candidate.root ?? 'missing'}：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`没有可用的 Playwright 环境：${failures.join('；')}`);
}

function hasValue(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function hashRegularFile(path) {
  const filePath = resolve(path);
  const stat = lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink() || !samePath(realpathSync(filePath), filePath)) {
    throw new Error(`浏览器 executable 必须是 regular file：${filePath}`);
  }
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function calculatePackageTreeSha256(root) {
  const packageRoot = resolve(root);
  const entries = [];
  const visit = (path) => {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error(`Playwright package tree 不得含 link/reparse：${path}`);
    const relativePath = relative(packageRoot, path).replaceAll('\\', '/');
    if (stat.isDirectory()) {
      if (relativePath) entries.push(`dir\0${relativePath}`);
      for (const name of readdirSync(path).sort()) visit(resolve(path, name));
      return;
    }
    if (!stat.isFile()) throw new Error(`Playwright package tree 含非普通文件：${path}`);
    entries.push(`file\0${relativePath}\0${createHash('sha256').update(readFileSync(path)).digest('hex')}`);
  };
  visit(packageRoot);
  return createHash('sha256').update(`${entries.join('\n')}\n`).digest('hex');
}

function samePath(left, right) {
  return resolve(left).replaceAll('\\', '/').replace(/\/$/u, '').toLowerCase()
    === resolve(right).replaceAll('\\', '/').replace(/\/$/u, '').toLowerCase();
}

function isInside(parent, candidate) {
  const child = relative(parent, candidate);
  return child !== '' && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child);
}
