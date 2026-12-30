import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { normalizePathEnvironment, readPathVariable } from '../lib/path-environment.mjs';

import {
  resolveEmscriptenToolchain as resolveCmakeEmscriptenToolchain,
} from '../cmake/resolve-cmake-tools.mjs';
import {
  createPreferredPlaywrightEnvironment,
} from '../examples/playwright-toolchain.mjs';
import {
  DEPENDENCY_FIRST_TYPESCRIPT_SELECTION,
  MANAGED_TOOLS_ROOT_ENV_KEY,
  SOURCE_REPO_ROOT_ENV_KEY,
  TYPESCRIPT_SOURCE_ENV_KEY,
  calculateTypeScriptTreeSha256,
  createPreferredTypeScriptEnvironment,
  TYPESCRIPT_EXTERNAL_ENV_KEYS,
} from '../sdk/build-sdk.mjs';
import {
  browserEnvironmentKeys,
  PLAYWRIGHT_BROWSERS,
  PLAYWRIGHT_ENV_KEYS,
} from '../examples/playwright-toolchain.mjs';
import { resolveEmscriptenToolchain } from '../release/lib/emsdk-toolchain.mjs';
import { probeVersionCandidates } from '../release/lib/tool-versions.mjs';
import { repoRoot } from '../release/lib/release-utils.mjs';

export const EMSCRIPTEN_SOURCE_ENV_KEY = 'OPENFSN_EMSCRIPTEN_SOURCE';
export const EMSCRIPTEN_IDENTITY_ENV_KEYS = Object.freeze([
  'OPENFSN_EMSCRIPTEN_VERSION',
  'OPENFSN_EMSCRIPTEN_ROOT_REALPATH',
  'OPENFSN_EMSCRIPTEN_DRIVER_SHA256',
  'OPENFSN_EMSCRIPTEN_EMCC',
  'OPENFSN_EMSCRIPTEN_EMXX',
  'OPENFSN_EMSCRIPTEN_CMAKE',
]);
export const EMSCRIPTEN_RAW_ENV_KEYS = Object.freeze(['EMSDK', 'EMCC', 'EMXX', 'EMSDK_NODE', 'EMSDK_PYTHON']);
export const OFSL_BUILD_TOOL_ENV_KEYS = Object.freeze([
  TYPESCRIPT_SOURCE_ENV_KEY,
  ...TYPESCRIPT_EXTERNAL_ENV_KEYS,
  SOURCE_REPO_ROOT_ENV_KEY,
  MANAGED_TOOLS_ROOT_ENV_KEY,
  EMSCRIPTEN_SOURCE_ENV_KEY,
  ...EMSCRIPTEN_IDENTITY_ENV_KEYS,
  ...EMSCRIPTEN_RAW_ENV_KEYS,
  ...PLAYWRIGHT_ENV_KEYS,
]);
export const DEFAULT_MANAGED_EMSCRIPTEN_VERSION = '6.0.1';

export function resolveOfslBuildToolEnvironment({
  root = repoRoot,
  sourceRepoRoot = null,
  environment = process.env,
  browser = 'chromium',
  browsers = null,
  requireBoundBrowsers = false,
  expectedEmscriptenVersion = null,
  typescriptSelectionMode = DEPENDENCY_FIRST_TYPESCRIPT_SELECTION,
} = {}) {
  const owner = resolveToolOwner(root, sourceRepoRoot, environment);
  const typescript = createPreferredTypeScriptEnvironment({
    root,
    sourceRepoRoot: owner.sourceRepoRoot,
    managedToolsRoot: owner.managedToolsRoot,
    managedRoot: resolve(owner.managedToolsRoot, 'typescript-5.9.3'),
    environment,
    selectionMode: typescriptSelectionMode,
  });
  const emscripten = createPreferredEmscriptenEnvironment({
    root,
    sourceRepoRoot: owner.sourceRepoRoot,
    managedToolsRoot: owner.managedToolsRoot,
    environment: typescript.env,
    expectedEmscriptenVersion,
  });
  const requestedBrowsers = browsers ?? (browser ? [browser] : []);
  if (!Array.isArray(requestedBrowsers)
    || requestedBrowsers.some((name) => !PLAYWRIGHT_BROWSERS.includes(name))
    || new Set(requestedBrowsers).size !== requestedBrowsers.length) {
    throw new Error('Playwright browser 选择必须是无重复的受管 engine 名称');
  }
  if (requireBoundBrowsers) {
    const missing = requestedBrowsers.flatMap(browserEnvironmentKeys)
      .filter((key) => !hasValue(environment[key]));
    if (missing.length > 0) throw new Error(`Playwright browser 身份字段缺失：${missing.join(', ')}`);
  }
  let playwrightEnvironment = emscripten.env;
  const browserResults = {};
  for (const browserName of requestedBrowsers) {
    const result = createPreferredPlaywrightEnvironment({
      environment: playwrightEnvironment,
      sourceRepoRoot: owner.sourceRepoRoot,
      browser: browserName,
      requireBoundBrowser: requireBoundBrowsers,
    });
    browserResults[browserName] = {
      executablePath: result.executablePath,
      executableSha256: result.executableSha256,
    };
    playwrightEnvironment = result.env;
  }
  const firstBrowser = requestedBrowsers[0] ? browserResults[requestedBrowsers[0]] : null;
  const playwright = requestedBrowsers.length > 0 ? {
    source: playwrightEnvironment.OPENFSN_PLAYWRIGHT_SOURCE,
    packageRoot: playwrightEnvironment.OPENFSN_PLAYWRIGHT_ROOT,
    version: playwrightEnvironment.OPENFSN_PLAYWRIGHT_VERSION,
    treeSha256: playwrightEnvironment.OPENFSN_PLAYWRIGHT_TREE_SHA256,
    cacheRoot: playwrightEnvironment.OPENFSN_PLAYWRIGHT_CACHE_ROOT,
    ...(requestedBrowsers.length === 1 ? { ...firstBrowser, browser: requestedBrowsers[0] } : {}),
    browsers: browserResults,
  } : null;
  return {
    env: playwrightEnvironment,
    sourceRepoRoot: owner.sourceRepoRoot,
    managedToolsRoot: owner.managedToolsRoot,
    typescript: typescript.toolchain,
    emscripten: emscripten.toolchain,
    playwright,
  };
}

export function resolveOfslTypeScriptParserIdentities({ sourceRoot = repoRoot, sdkToolchain = null } = {}) {
  return [
    resolveParserIdentity(sourceRoot, 'scripts/compiler/lib/parse-source.mjs', sdkToolchain),
    resolveParserIdentity(sourceRoot, 'packages/codegen-kit/src/restricted-ts/index.ts', sdkToolchain),
  ];
}

export function assertSelectedOfslBuildToolchainMatches(expected, selected, sourceRoot) {
  const [dslParser, codegenParser] = resolveOfslTypeScriptParserIdentities({
    sourceRoot,
    sdkToolchain: selected.typescript,
  });
  const actual = {
    emscripten: selected.emscripten.version,
    emscriptenSource: selected.emscripten.source,
    emscriptenRoot: selected.emscripten.root,
    emscriptenDriverSha256: selected.emscripten.driverSha256,
    emscriptenEmccPath: selected.emscripten.emccScript,
    emscriptenEmccSha256: selected.emscripten.emccSha256,
    emscriptenEmxxPath: selected.emscripten.emxxScript,
    emscriptenEmxxSha256: selected.emscripten.emxxSha256,
    emscriptenCmakePath: selected.emscripten.cmakePath,
    emscriptenCmakeSha256: selected.emscripten.cmakeSha256,
    typescript: selected.typescript.version,
    typescriptSdkSource: selected.typescript.source,
    typescriptSdkRoot: selected.typescript.root,
    typescriptSdkSourceRepoRoot: selected.typescript.sourceRepoRoot,
    typescriptSdkManagedToolsRoot: selected.typescript.managedToolsRoot,
    typescriptSdkCompilerPath: selected.typescript.compilerPath,
    typescriptSdkTreeSha256: selected.typescript.treeSha256,
    typescriptParserDslRoot: dslParser.packageRoot,
    typescriptParserDslEntryPath: dslParser.entryPath,
    typescriptParserDslVersion: dslParser.version,
    typescriptParserDslTreeSha256: dslParser.treeSha256,
    typescriptParserCodegenKitRoot: codegenParser.packageRoot,
    typescriptParserCodegenKitEntryPath: codegenParser.entryPath,
    typescriptParserCodegenKitVersion: codegenParser.version,
    typescriptParserCodegenKitTreeSha256: codegenParser.treeSha256,
    playwrightSource: selected.playwright.source,
    playwrightVersion: selected.playwright.version,
    playwrightRoot: selected.playwright.packageRoot,
    playwrightTreeSha256: selected.playwright.treeSha256,
    playwrightCacheRoot: selected.playwright.cacheRoot,
  };
  for (const browser of ['chromium', 'firefox', 'webkit']) {
    const suffix = `${browser[0].toUpperCase()}${browser.slice(1)}`;
    actual[`playwright${suffix}ExecutablePath`] = selected.playwright.browsers[browser].executablePath;
    actual[`playwright${suffix}ExecutableSha256`] = selected.playwright.browsers[browser].executableSha256;
  }
  for (const [key, value] of Object.entries(actual)) {
    if (expected[key] !== value) throw new Error(`candidate toolchain.${key} 与本次工具来源不一致`);
  }
}

export function createPreferredEmscriptenEnvironment({
  root = repoRoot,
  sourceRepoRoot = root,
  managedToolsRoot = resolve(sourceRepoRoot, 'temp/tools'),
  managedRoot = resolve(managedToolsRoot, `emsdk-${DEFAULT_MANAGED_EMSCRIPTEN_VERSION}`),
  environment = process.env,
  resolveCmakeToolchain = resolveCmakeEmscriptenToolchain,
  resolveCompilerToolchain = resolveEmscriptenToolchain,
  probeVersion = probeVersionCandidates,
  expectedEmscriptenVersion = null,
} = {}) {
  if (!isAbsolute(sourceRepoRoot) || !isAbsolute(managedToolsRoot)) {
    throw new Error('Emscripten Source owner 与 temp/tools 必须是绝对路径');
  }
  if (expectedEmscriptenVersion !== null
    && (typeof expectedEmscriptenVersion !== 'string' || expectedEmscriptenVersion.trim() === '')) {
    throw new Error('expectedEmscriptenVersion 必须是非空版本或 null');
  }
  const pinnedSource = environment[EMSCRIPTEN_SOURCE_ENV_KEY];
  const isBound = Boolean(pinnedSource) || EMSCRIPTEN_IDENTITY_ENV_KEYS.some((key) => hasValue(environment[key]));
  const missingIdentity = [EMSCRIPTEN_SOURCE_ENV_KEY, 'EMSDK', ...EMSCRIPTEN_IDENTITY_ENV_KEYS]
    .filter((key) => !hasValue(environment[key]));
  if (isBound && missingIdentity.length > 0) {
    throw new Error(`Emscripten 身份字段不完整：${missingIdentity.join(', ')}`);
  }
  const candidates = isBound
    ? [{ source: pinnedSource, root: environment.EMSDK }]
    : [
      ...resolveGlobalEmsdkRoots(environment)
        .filter((candidateRoot) => !isPathInside(managedToolsRoot, candidateRoot))
        .map((candidateRoot) => ({ source: 'GLOBAL', root: candidateRoot })),
      { source: 'SOURCE_TEMP', root: managedRoot },
    ];
  const failures = [];
  for (const candidate of candidates) {
    try {
      const toolchain = validateEmscriptenCandidate({
        candidate,
        root,
        sourceRepoRoot,
        managedToolsRoot,
        environment,
        resolveCmakeToolchain,
        resolveCompilerToolchain,
        probeVersion,
        expectedEmscriptenVersion,
      });
      if (isBound) {
        for (const key of ['EMSDK', 'EMCC', 'EMXX', 'EMSDK_NODE', 'EMSDK_PYTHON', ...EMSCRIPTEN_IDENTITY_ENV_KEYS]) {
          if (environment[key] !== toolchain.env[key]) throw new Error(`${key} 与当前 Emscripten 解析不一致`);
        }
      }
      return toolchain;
    } catch (error) {
      failures.push(`${candidate.source ?? 'unknown'} ${candidate.root ?? 'missing'}：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`没有可用的 Emscripten 工具链：${failures.join('；')}`);
}

function resolveGlobalEmsdkRoots(environment) {
  const roots = new Set();
  const addInstallDirectory = (directory) => {
    if (typeof directory !== 'string' || directory.trim() === '' || !isAbsolute(directory)) return;
    const resolvedDirectory = resolve(directory.replace(/^"|"$/gu, ''));
    const candidates = [resolvedDirectory, resolve(resolvedDirectory, '..'), resolve(resolvedDirectory, '..', '..')];
    for (const candidate of candidates) {
      const emscriptenRoot = resolve(candidate, 'upstream', 'emscripten');
      if (existsSync(resolve(emscriptenRoot, 'emcc.py')) && existsSync(resolve(emscriptenRoot, 'em++.py'))) {
        roots.add(resolve(candidate));
      }
    }
  };
  addInstallDirectory(environment.EMSDK);
  for (const launcher of [environment.EMCC, environment.EMXX]) {
    if (typeof launcher === 'string' && isAbsolute(launcher)) addInstallDirectory(dirname(launcher));
  }
  for (const directory of String(readPathVariable(environment) ?? '').split(delimiter)) addInstallDirectory(directory);
  return [...roots];
}

function hasValue(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function resolveParserIdentity(sourceRoot, importerRelativePath, sdkToolchain) {
  const importer = resolve(sourceRoot, importerRelativePath);
  if (!existsSync(importer)) throw new Error(`TypeScript parser importer 缺失：${importer}`);
  const requireFromImporter = createRequire(importer);
  const entryPath = realpathSync(requireFromImporter.resolve('typescript'));
  let packageRoot = dirname(entryPath);
  while (true) {
    const packagePath = resolve(packageRoot, 'package.json');
    if (existsSync(packagePath)) {
      const metadata = JSON.parse(readFileSync(packagePath, 'utf8'));
      if (metadata.name === 'typescript') {
        const parser = requireFromImporter('typescript');
        if (parser.version !== metadata.version) throw new Error(`TypeScript parser API 与 package.json 不一致：${importerRelativePath}`);
        const treeSha256 = sdkToolchain && samePath(packageRoot, sdkToolchain.root)
          ? sdkToolchain.treeSha256
          : calculateTypeScriptTreeSha256(packageRoot);
        return {
          importer: importerRelativePath,
          packageRoot: realpathSync(packageRoot),
          entryPath,
          version: metadata.version,
          treeSha256,
        };
      }
    }
    const parent = dirname(packageRoot);
    if (parent === packageRoot) throw new Error(`TypeScript parser package root 未找到：${entryPath}`);
    packageRoot = parent;
  }
}

function validateEmscriptenCandidate({
  candidate,
  root,
  sourceRepoRoot,
  managedToolsRoot,
  environment,
  resolveCmakeToolchain,
  resolveCompilerToolchain,
  probeVersion,
  expectedEmscriptenVersion,
}) {
  if (!['GLOBAL', 'SOURCE_TEMP'].includes(candidate.source)) throw new Error('Emscripten 来源字段无效');
  if (!candidate.root || !isAbsolute(candidate.root)) throw new Error('EMSDK 必须是绝对路径');
  const emsdkRoot = resolve(candidate.root);
  const rootStat = lstatSync(emsdkRoot);
  const rootRealpath = realpathSync(emsdkRoot);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || !samePath(rootRealpath, emsdkRoot)) {
    throw new Error('EMSDK root 必须是 regular directory，不接受 link/reparse');
  }
  if (candidate.source === 'SOURCE_TEMP') {
    if (!isPathInside(managedToolsRoot, rootRealpath) || basenameLower(rootRealpath) !== 'emsdk-6.0.1') {
      throw new Error('受管 EMSDK 必须位于 Source owner temp/tools/emsdk-6.0.1');
    }
  } else if (isPathInside(managedToolsRoot, rootRealpath)) {
    throw new Error('GLOBAL EMSDK 不得指向 Source temp/tools');
  }

  const candidateEnvironment = normalizePathEnvironment({ ...environment, EMSDK: rootRealpath });
  delete candidateEnvironment.EMCC;
  delete candidateEnvironment.EMXX;
  delete candidateEnvironment.EMSDK_NODE;
  delete candidateEnvironment.EMSDK_PYTHON;
  const cmakeTools = resolveCmakeToolchain({ repoRoot: root, env: candidateEnvironment });
  const compilerTools = resolveCompilerToolchain({ root, env: candidateEnvironment });
  if (!compilerTools.available) throw new Error(`emcc/em++ 探测失败：${compilerTools.missing.join(', ')}`);
  const emccScript = resolve(compilerTools.emscriptenRoot, 'emcc.py');
  const emxxScript = resolve(compilerTools.emscriptenRoot, 'em++.py');
  const cmakePath = resolve(cmakeTools.toolchainFile);
  const emccVersion = probeVersion([{
    command: `${compilerTools.emcc} ${[...compilerTools.emccPrefixArgs, '--version'].join(' ')}`,
    executable: compilerTools.emcc,
    args: [...compilerTools.emccPrefixArgs, '--version'],
    evidencePath: emccScript,
  }], { env: compilerTools.env, root }).version;
  const emxxVersion = probeVersion([{
    command: `${compilerTools.emxx} ${[...compilerTools.emxxPrefixArgs, '--version'].join(' ')}`,
    executable: compilerTools.emxx,
    args: [...compilerTools.emxxPrefixArgs, '--version'],
    evidencePath: emxxScript,
  }], { env: compilerTools.env, root }).version;
  if (!emccVersion || emxxVersion !== emccVersion) {
    throw new Error(`emcc/em++ 必须报告同一有效版本：${emccVersion}/${emxxVersion}`);
  }
  if (expectedEmscriptenVersion && emccVersion !== expectedEmscriptenVersion) {
    throw new Error(`emcc/em++ 版本必须均为 ${expectedEmscriptenVersion}：${emccVersion}/${emxxVersion}`);
  }
  const emccDigest = digestRegularFile(emccScript);
  const emxxDigest = digestRegularFile(emxxScript);
  const cmakeDigest = digestRegularFile(cmakePath);
  const driverDigest = createHash('sha256').update(JSON.stringify({
    emcc: { path: realpathSync(emccScript), sha256: emccDigest },
    emxx: { path: realpathSync(emxxScript), sha256: emxxDigest },
    cmake: { path: realpathSync(cmakePath), sha256: cmakeDigest },
  })).digest('hex');
  const env = {
    ...compilerTools.env,
    EMSDK: rootRealpath,
    EMCC: cmakeTools.emcc,
    EMXX: cmakeTools.emxx,
    OPENFSN_SOURCE_REPO_ROOT: resolve(sourceRepoRoot),
    OPENFSN_MANAGED_TOOLS_ROOT: resolve(managedToolsRoot),
    [EMSCRIPTEN_SOURCE_ENV_KEY]: candidate.source,
    OPENFSN_EMSCRIPTEN_VERSION: emccVersion,
    OPENFSN_EMSCRIPTEN_ROOT_REALPATH: rootRealpath,
    OPENFSN_EMSCRIPTEN_DRIVER_SHA256: driverDigest,
    OPENFSN_EMSCRIPTEN_EMCC: realpathSync(emccScript),
    OPENFSN_EMSCRIPTEN_EMXX: realpathSync(emxxScript),
    OPENFSN_EMSCRIPTEN_CMAKE: realpathSync(cmakePath),
  };
  return {
    env,
    toolchain: {
      source: candidate.source,
      root: rootRealpath,
      version: emccVersion,
      emcc: cmakeTools.emcc,
      emxx: cmakeTools.emxx,
      emccScript: realpathSync(emccScript),
      emxxScript: realpathSync(emxxScript),
      cmakePath: realpathSync(cmakePath),
      driverSha256: driverDigest,
      emccSha256: emccDigest,
      emxxSha256: emxxDigest,
      cmakeSha256: cmakeDigest,
    },
  };
}

function resolveToolOwner(root, requestedSourceRoot, environment) {
  const configuredToolsRoot = environment[MANAGED_TOOLS_ROOT_ENV_KEY];
  const sourceRepoRoot = requestedSourceRoot
    ?? environment[SOURCE_REPO_ROOT_ENV_KEY]
    ?? (configuredToolsRoot ? resolve(configuredToolsRoot, '..', '..') : root);
  if (!isAbsolute(sourceRepoRoot)) throw new Error('OPENFSN_SOURCE_REPO_ROOT 必须是绝对路径');
  const managedToolsRoot = configuredToolsRoot ? resolve(configuredToolsRoot) : resolve(sourceRepoRoot, 'temp/tools');
  if (!isAbsolute(managedToolsRoot) || basenameLower(managedToolsRoot) !== 'tools'
    || basenameLower(resolve(managedToolsRoot, '..')) !== 'temp'
    || !samePath(resolve(managedToolsRoot, '..', '..'), sourceRepoRoot)) {
    throw new Error('OPENFSN_MANAGED_TOOLS_ROOT 必须是同一 Source owner 的 temp/tools');
  }
  return { sourceRepoRoot: resolve(sourceRepoRoot), managedToolsRoot };
}

function digestRegularFile(path) {
  const filePath = resolve(path);
  const stat = lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink() || !samePath(realpathSync(filePath), filePath)) {
    throw new Error(`Emscripten 实现文件必须是 regular file：${filePath}`);
  }
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function basenameLower(path) {
  return resolve(path).split(/[\\/]/u).at(-1).toLowerCase();
}

function samePath(left, right) {
  return resolve(left).replaceAll('\\', '/').replace(/\/$/u, '').toLowerCase()
    === resolve(right).replaceAll('\\', '/').replace(/\/$/u, '').toLowerCase();
}

function isPathInside(parent, candidate) {
  const child = relative(resolve(parent), resolve(candidate));
  return child !== '' && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child);
}
