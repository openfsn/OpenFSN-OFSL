import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, resolve, relative, sep, isAbsolute } from 'node:path';
import test from 'node:test';

import {
  createPreferredEmscriptenEnvironment,
  DEFAULT_MANAGED_EMSCRIPTEN_VERSION,
  resolveOfslTypeScriptParserIdentities,
} from '../../scripts/build/ofslBuildToolEnvironment.mjs';
import {
  createPreferredPlaywrightEnvironment,
  resolveGlobalPlaywrightRoots,
} from '../../scripts/examples/playwright-toolchain.mjs';
import { resolveGlobalTypeScriptRoots } from '../../scripts/sdk/build-sdk.mjs';
import {
  normalizePathEnvironment,
  readPathVariable,
} from '../../scripts/lib/path-environment.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

test('DSL 与 codegen-kit TypeScript parser 分别记录真实 importer 与 package 摘要', () => {
  const identities = resolveOfslTypeScriptParserIdentities({ sourceRoot: repoRoot });
  assert.deepEqual(identities.map(({ importer }) => importer), [
    'scripts/compiler/lib/parse-source.mjs',
    'packages/codegen-kit/src/restricted-ts/index.ts',
  ]);
  for (const identity of identities) {
    assert.ok(isAbsolute(identity.packageRoot));
    assert.ok(isAbsolute(identity.entryPath));
    assert.match(identity.version, /^\d+\.\d+\.\d+/u);
    assert.match(identity.treeSha256, /^[0-9a-f]{64}$/u);
  }
});

test('完整全局 Emscripten 优先并绑定实际 driver 与 CMake 摘要', () => {
  withFixture((fixture) => {
    const global = makeEmsdk(fixture.globalRoot, '6.0.1');
    makeEmsdk(fixture.managedRoot, '6.0.1');
    const selected = selectEmsdk(global.root, fixture);

    assert.equal(selected.toolchain.source, 'GLOBAL');
    assert.equal(selected.toolchain.version, DEFAULT_MANAGED_EMSCRIPTEN_VERSION);
    assert.equal(selected.env.EMSDK, global.root);
    assert.equal(selected.env.OPENFSN_EMSCRIPTEN_SOURCE, 'GLOBAL');
    assert.equal(selected.env.OPENFSN_EMSCRIPTEN_ROOT_REALPATH, global.root);
    assert.match(selected.env.OPENFSN_EMSCRIPTEN_DRIVER_SHA256, /^[0-9a-f]{64}$/u);
    assert.equal(selected.toolchain.emccScript, resolve(global.root, 'upstream/emscripten/emcc.py'));
    assert.equal(selected.toolchain.emxxScript, resolve(global.root, 'upstream/emscripten/em++.py'));
    assert.equal(selected.toolchain.cmakePath, resolve(global.root, 'upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake'));

    const readback = selectEmsdk(selected.env.EMSDK, fixture, selected.env);
    assert.equal(readback.toolchain.source, 'GLOBAL');
    assert.equal(readback.toolchain.driverSha256, selected.toolchain.driverSha256);
  });
});

test('EMSDK 未设置时从 PATH 中的真实安装根发现全局 Emscripten', () => {
  withFixture((fixture) => {
    const global = makeEmsdk(fixture.globalRoot, '6.0.1');
    const ownerRoot = resolve(fixture.root, 'separate-owner');
    mkdirSync(ownerRoot);
    const selected = selectEmsdk(undefined, fixture, { PATH: global.root }, {
      sourceRepoRoot: ownerRoot,
      toolsRoot: resolve(ownerRoot, 'temp/tools'),
      managedRoot: resolve(ownerRoot, 'temp/tools/emsdk-6.0.1'),
    });

    assert.equal(selected.toolchain.source, 'GLOBAL');
    assert.equal(selected.toolchain.root, global.root);
    assert.equal(selected.env.EMSDK, global.root);
    assert.equal(existsSync(resolve(ownerRoot, 'temp/tools')), false);
  });
});

test('Windows Path/PATH 合并后只保留唯一键且不改父环境', () => {
  const parentEnvironment = { Path: 'C:\\node;C:\\cmake', PATH: 'D:\\tools', OTHER: 'keep' };
  const parentSnapshot = { ...parentEnvironment };
  assert.equal(readPathVariable(parentEnvironment, 'win32'), 'C:\\node;C:\\cmake;D:\\tools');
  assert.deepEqual(normalizePathEnvironment(parentEnvironment, 'win32'), {
    PATH: 'C:\\node;C:\\cmake;D:\\tools',
    OTHER: 'keep',
  });
  assert.deepEqual(parentEnvironment, parentSnapshot);
});

test('Windows 全局 TypeScript 与 Playwright 可从 Path 大小写发现 npm 包', (t) => {
  if (process.platform !== 'win32') return t.skip('此解析规则只适用于 Windows 环境变量');
  withFixture((fixture) => {
    const npmBin = resolve(fixture.root, 'npm-bin');
    const typescriptRoot = resolve(npmBin, 'node_modules/typescript');
    const playwrightRoot = resolve(npmBin, 'node_modules/playwright');
    mkdirSync(typescriptRoot, { recursive: true });
    mkdirSync(playwrightRoot, { recursive: true });
    writeFileSync(resolve(npmBin, 'tsc.cmd'), '@echo off\r\n', 'utf8');
    writeFileSync(resolve(typescriptRoot, 'package.json'), '{"name":"typescript","version":"5.8.3"}\n', 'utf8');
    writeFileSync(resolve(playwrightRoot, 'package.json'), '{"name":"playwright","version":"1.62.1"}\n', 'utf8');

    assert.ok(resolveGlobalTypeScriptRoots({ Path: npmBin }).includes(typescriptRoot));
    assert.ok(resolveGlobalPlaywrightRoots({ Path: npmBin }).includes(playwrightRoot));
  });
});

test('Windows Path/PATH 统一为唯一子进程键并保留原路径且不改父环境', (t) => {
  if (process.platform !== 'win32') return t.skip('此子进程环境规则只适用于 Windows');
  withFixture((fixture) => {
    const global = makeEmsdk(fixture.globalRoot, '6.0.1');
    const alternateRoot = resolve(fixture.root, 'alternate-global-emsdk');
    makeEmsdk(alternateRoot, '6.0.1');
    const inheritedEntries = [
      global.root,
      resolve(fixture.root, 'nodejs'),
      resolve(fixture.root, 'cmake', 'bin'),
      alternateRoot,
    ];

    for (const pathKey of ['Path', 'PATH']) {
      const parentEnvironment = { [pathKey]: inheritedEntries.join(delimiter) };
      const parentSnapshot = { ...parentEnvironment };
      const selected = selectEmsdk(undefined, fixture, parentEnvironment);
      const childPathKeys = Object.keys(selected.env).filter((key) => key.toUpperCase() === 'PATH');

      assert.deepEqual(childPathKeys, ['PATH']);
      const childEntries = selected.env.PATH.split(delimiter);
      for (const entry of inheritedEntries) assert.ok(childEntries.includes(entry), `子进程 PATH 丢失 ${entry}`);
      assert.equal(selected.env.EMCC, resolve(global.root, 'upstream/emscripten/emcc.bat'));
      assert.equal(selected.env.EMXX, resolve(global.root, 'upstream/emscripten/em++.bat'));
      assert.deepEqual(parentEnvironment, parentSnapshot);
    }
  });
});

test('既有 EMSDK 指向 Emscripten 命名安装根时仍优先识别全局工具', () => {
  withFixture((fixture) => {
    const globalRoot = resolve(fixture.root, 'Emscripten');
    const global = makeEmsdk(globalRoot, '6.0.1');
    const selected = selectEmsdk(global.root, fixture);

    assert.equal(selected.toolchain.source, 'GLOBAL');
    assert.equal(selected.toolchain.root, global.root);
  });
});

test('切换 EMSDK 候选时丢弃父环境中其他安装的 Node 与 Python hint', () => {
  withFixture((fixture) => {
    const global = makeEmsdk(fixture.globalRoot, '6.0.1');
    const otherRoot = resolve(fixture.root, 'other-emsdk');
    mkdirSync(otherRoot);
    const nodeHint = resolve(otherRoot, 'node.exe');
    const pythonHint = resolve(otherRoot, 'python.exe');
    writeFileSync(nodeHint, 'other node\n', 'utf8');
    writeFileSync(pythonHint, 'other python\n', 'utf8');
    const selected = selectEmsdk(global.root, fixture, {
      EMSDK: global.root,
      EMSDK_NODE: nodeHint,
      EMSDK_PYTHON: pythonHint,
      PATH: '',
    });

    assert.equal(selected.toolchain.root, global.root);
    assert.equal(selected.env.EMSDK_NODE, undefined);
    assert.equal(selected.env.EMSDK_PYTHON, undefined);
    assert.throws(() => selectEmsdk(undefined, fixture, {
      ...selected.env,
      EMSDK_NODE: nodeHint,
    }), /EMSDK_NODE 与当前 Emscripten 解析不一致/u);
  });
});

test('任一 Emscripten 身份标记存在后，缺失字段必须拒绝重选', () => {
  withFixture((fixture) => {
    const global = makeEmsdk(fixture.globalRoot, '6.0.1');
    makeEmsdk(fixture.managedRoot, '6.0.1');
    assert.throws(() => selectEmsdk(global.root, fixture, {
      EMSDK: global.root,
      PATH: '',
      OPENFSN_EMSCRIPTEN_SOURCE: 'GLOBAL',
    }), /身份字段.*不完整/u);
  });
});

test('通用工具选择保留实读的全局 Emscripten 版本', () => {
  withFixture((fixture) => {
    const global = makeEmsdk(fixture.globalRoot, '5.8.0');
    const selected = selectEmsdk(global.root, fixture);

    assert.equal(selected.toolchain.source, 'GLOBAL');
    assert.equal(selected.toolchain.version, '5.8.0');
    assert.equal(selected.env.OPENFSN_EMSCRIPTEN_VERSION, '5.8.0');
  });
});

test('正式要求版本不符的全局 Emscripten 回退到 Source temp/tools', () => {
  withFixture((fixture) => {
    const global = makeEmsdk(fixture.globalRoot, '5.9.0');
    const managed = makeEmsdk(fixture.managedRoot, '6.0.1');
    const selected = selectEmsdk(global.root, fixture, undefined, {
      expectedEmscriptenVersion: DEFAULT_MANAGED_EMSCRIPTEN_VERSION,
    });

    assert.equal(selected.toolchain.source, 'SOURCE_TEMP');
    assert.equal(selected.toolchain.root, managed.root);
    assert.equal(selected.env.EMSDK, managed.root);
    assert.equal(selected.env.OPENFSN_EMSCRIPTEN_VERSION, '6.0.1');
  });
});

test('Playwright 全局版本不符时使用受管包并分开绑定浏览器缓存', () => {
  withFixture((fixture) => {
    const globalRoot = makePlaywright(fixture.globalRoot, '1.61.0');
    const managedRoot = makePlaywright(fixture.managedRoot, '1.62.1');
    const cacheRoot = resolve(fixture.root, 'browser-cache');
    mkdirSync(cacheRoot, { recursive: true });
    const browserExecutable = resolve(cacheRoot, 'chrome.exe');
    writeFileSync(browserExecutable, 'browser-fixture\n', 'utf8');
    const selected = createPreferredPlaywrightEnvironment({
      environment: { PLAYWRIGHT_BROWSERS_PATH: cacheRoot, PATH: '' },
      sourceRepoRoot: fixture.root,
      globalRoots: [globalRoot],
      fallbackRoot: managedRoot,
      requirePackage: () => ({ chromium: { executablePath: () => browserExecutable } }),
    });

    assert.equal(selected.source, 'SOURCE_TEMP');
    assert.equal(selected.packageRoot, managedRoot);
    assert.equal(selected.cacheRoot, cacheRoot);
    assert.equal(selected.executablePath, browserExecutable);
    assert.match(selected.treeSha256, /^[0-9a-f]{64}$/u);
    assert.equal(selected.env.OPENFSN_PLAYWRIGHT_ROOT, managedRoot);
    assert.equal(selected.env.OPENFSN_PLAYWRIGHT_CACHE_ROOT, cacheRoot);
    assert.equal(selected.env.OPENFSN_PLAYWRIGHT_CHROMIUM_EXECUTABLE, browserExecutable);
    assert.match(selected.env.OPENFSN_PLAYWRIGHT_CHROMIUM_SHA256, /^[0-9a-f]{64}$/u);
  });
});

test('任一 Playwright 身份标记存在后，缺失来源字段必须拒绝重选', () => {
  withFixture((fixture) => {
    const globalRoot = makePlaywright(fixture.globalRoot, '1.62.1');
    const cacheRoot = resolve(fixture.root, 'browser-cache');
    mkdirSync(cacheRoot, { recursive: true });
    const browserExecutable = resolve(cacheRoot, 'chrome.exe');
    writeFileSync(browserExecutable, 'browser-fixture\n', 'utf8');
    assert.throws(() => createPreferredPlaywrightEnvironment({
      environment: {
        PATH: '',
        PLAYWRIGHT_BROWSERS_PATH: cacheRoot,
        OPENFSN_PLAYWRIGHT_ROOT: globalRoot,
      },
      sourceRepoRoot: fixture.root,
      globalRoots: [globalRoot],
      fallbackRoot: resolve(fixture.managedRoot, 'node_modules/playwright'),
      requirePackage: () => ({ chromium: { executablePath: () => browserExecutable } }),
    }), /身份字段.*不完整/u);
  });
});

test('Playwright 在同一包与缓存下连续解析三引擎，独立绑定路径和摘要且不改父环境', () => {
  withFixture((fixture) => {
    const packageRoot = makePlaywright(fixture.globalRoot, '1.62.1');
    const cacheRoot = resolve(fixture.root, 'browser-cache');
    mkdirSync(cacheRoot, { recursive: true });
    const executables = Object.fromEntries(['chromium', 'firefox', 'webkit'].map((browser) => {
      const path = resolve(cacheRoot, `${browser}.exe`);
      writeFileSync(path, `${browser}\n`, 'utf8');
      return [browser, path];
    }));
    const parentEnvironment = { PATH: '', PLAYWRIGHT_BROWSERS_PATH: cacheRoot };
    const parentSnapshot = { ...parentEnvironment };
    const processCacheBefore = process.env.PLAYWRIGHT_BROWSERS_PATH;
    let environment = parentEnvironment;
    const results = {};
    for (const browser of Object.keys(executables)) {
      results[browser] = createPreferredPlaywrightEnvironment({
        environment,
        sourceRepoRoot: fixture.root,
        browser,
        globalRoots: [packageRoot],
        fallbackRoot: resolve(fixture.managedRoot, 'node_modules/playwright'),
        requirePackage: () => ({ [browser]: { executablePath: () => executables[browser] } }),
      });
      environment = results[browser].env;
    }

    assert.deepEqual(parentEnvironment, parentSnapshot);
    assert.equal(process.env.PLAYWRIGHT_BROWSERS_PATH, processCacheBefore);
    for (const browser of Object.keys(executables)) {
      assert.equal(results[browser].packageRoot, packageRoot);
      assert.equal(results[browser].cacheRoot, cacheRoot);
      assert.equal(results[browser].executablePath, executables[browser]);
      assert.match(results[browser].executableSha256, /^[0-9a-f]{64}$/u);
      assert.equal(environment[`OPENFSN_PLAYWRIGHT_${browser.toUpperCase()}_EXECUTABLE`], executables[browser]);
      assert.equal(environment[`OPENFSN_PLAYWRIGHT_${browser.toUpperCase()}_SHA256`], results[browser].executableSha256);
    }
    assert.equal(results.chromium.executableSha256 === results.firefox.executableSha256, false);
    assert.throws(() => createPreferredPlaywrightEnvironment({
      environment: { ...environment, OPENFSN_PLAYWRIGHT_FIREFOX_SHA256: '0'.repeat(64) },
      sourceRepoRoot: fixture.root,
      browser: 'firefox',
      globalRoots: [packageRoot],
      requirePackage: () => ({ firefox: { executablePath: () => executables.firefox } }),
    }), /路径或摘要漂移/u);
  });
});

function selectEmsdk(globalRoot, fixture, environment = { ...(globalRoot ? { EMSDK: globalRoot } : {}), PATH: '' }, owner = {}) {
  return createPreferredEmscriptenEnvironment({
    root: fixture.root,
    sourceRepoRoot: owner.sourceRepoRoot ?? fixture.root,
    managedToolsRoot: owner.toolsRoot ?? fixture.toolsRoot,
    managedRoot: owner.managedRoot ?? fixture.managedRoot,
    environment,
    resolveCmakeToolchain: ({ env }) => ({
      emcc: resolve(env.EMSDK, 'upstream/emscripten/emcc.bat'),
      emxx: resolve(env.EMSDK, 'upstream/emscripten/em++.bat'),
      toolchainFile: resolve(env.EMSDK, 'upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake'),
    }),
    resolveCompilerToolchain: ({ env }) => ({
      available: true,
      emcc: 'python.exe',
      emccPrefixArgs: ['-E', resolve(env.EMSDK, 'upstream/emscripten/emcc.py')],
      emxx: 'python.exe',
      emxxPrefixArgs: ['-E', resolve(env.EMSDK, 'upstream/emscripten/em++.py')],
      emscriptenRoot: resolve(env.EMSDK, 'upstream/emscripten'),
      env: {
        ...env,
        PATH: [
          resolve(env.EMSDK),
          resolve(env.EMSDK, 'upstream/emscripten'),
          env.PATH,
        ].filter(Boolean).join(delimiter),
      },
      missing: [],
    }),
    probeVersion: (candidates) => ({ version: readVersion(candidates[0].evidencePath) }),
    expectedEmscriptenVersion: owner.expectedEmscriptenVersion ?? null,
  });
}

function makeEmsdk(root, version) {
  const emscripten = resolve(root, 'upstream/emscripten');
  const cmake = resolve(emscripten, 'cmake/Modules/Platform/Emscripten.cmake');
  mkdirSync(resolve(emscripten, 'cmake/Modules/Platform'), { recursive: true });
  writeFileSync(resolve(emscripten, 'emcc.py'), `${version}\n`, 'utf8');
  writeFileSync(resolve(emscripten, 'em++.py'), `${version}\n`, 'utf8');
  writeFileSync(cmake, 'set(CMAKE_SYSTEM_NAME Emscripten)\n', 'utf8');
  writeFileSync(resolve(emscripten, 'emcc.bat'), 'echo fixture\n', 'utf8');
  writeFileSync(resolve(emscripten, 'em++.bat'), 'echo fixture\n', 'utf8');
  return { root };
}

function makePlaywright(parent, version) {
  const root = resolve(parent, 'node_modules/playwright');
  mkdirSync(root, { recursive: true });
  writeFileSync(resolve(root, 'package.json'), `${JSON.stringify({ name: 'playwright', version })}\n`, 'utf8');
  return root;
}

function readVersion(path) {
  return readFileSync(path, 'utf8').trim();
}

function withFixture(run) {
  const testTempRoot = resolve(repoRoot, 'temp/tests');
  mkdirSync(testTempRoot, { recursive: true });
  const root = mkdtempSync(resolve(testTempRoot, 'toolchain-selection-'));
  const toolsRoot = resolve(root, 'temp/tools');
  const managedRoot = resolve(toolsRoot, 'emsdk-6.0.1');
  const globalRoot = resolve(root, 'global-emsdk');
  mkdirSync(toolsRoot, { recursive: true });
  try {
    run({ root, toolsRoot, managedRoot, globalRoot });
  } finally {
    const child = relative(resolve(repoRoot, 'temp'), root);
    assert.ok(child && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child));
    rmSync(root, { recursive: true, force: true });
  }
}
