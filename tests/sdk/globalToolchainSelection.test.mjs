import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import test, { after } from 'node:test';
import { satisfiesTsSdkTypeScriptRange } from '../../scripts/generator/lib/emit-context-module-metadata.mjs';

import {
  DEPENDENCY_FIRST_TYPESCRIPT_SELECTION,
  FORMAL_GLOBAL_THEN_SOURCE_TEMP_TYPESCRIPT_SELECTION,
  PNPM_WORKSPACE_TYPESCRIPT_SOURCE,
  PROJECT_DEPENDENCY_TYPESCRIPT_SOURCE,
  TYPESCRIPT_EXTERNAL_ENV_KEYS,
  createPreferredTypeScriptEnvironment,
  createManagedTypeScriptEnvironment,
  loadManagedTypeScript,
  resolveTypeScriptToolchain,
} from '../../scripts/sdk/build-sdk.mjs';

const sourceRoot = resolve(import.meta.dirname, '../..');
const testTempRoot = resolve(sourceRoot, 'temp/tests');
const FORMAL_MANAGED_TYPESCRIPT_VERSION = '5.9.3';

function createTestTempDirectory(prefix) {
  mkdirSync(testTempRoot, { recursive: true });
  return mkdtempSync(resolve(testTempRoot, prefix));
}

function resolveInstalledTypeScriptRoot() {
  let packageRoot = dirname(createRequire(import.meta.url).resolve('typescript'));
  while (true) {
    const packagePath = resolve(packageRoot, 'package.json');
    if (existsSync(packagePath) && JSON.parse(readFileSync(packagePath, 'utf8')).name === 'typescript') {
      return packageRoot;
    }
    const parent = dirname(packageRoot);
    if (parent === packageRoot) throw new Error('当前仓库无法解析已安装 TypeScript 包根');
    packageRoot = parent;
  }
}

const installedTypeScriptRoot = resolveInstalledTypeScriptRoot();
const installedTypeScriptMetadata = JSON.parse(readFileSync(resolve(installedTypeScriptRoot, 'package.json'), 'utf8'));
const installedTypeScriptStat = lstatSync(installedTypeScriptRoot);
assert.ok(installedTypeScriptStat.isDirectory() && !installedTypeScriptStat.isSymbolicLink(), '已安装 TypeScript 必须是普通目录');
assert.equal(realpathSync(installedTypeScriptRoot), resolve(installedTypeScriptRoot));
function writeTypeScriptPackage(packageRoot, version, { completeApi = true } = {}) {
  mkdirSync(resolve(packageRoot, 'bin'), { recursive: true });
  mkdirSync(resolve(packageRoot, 'lib'), { recursive: true });
  writeFileSync(resolve(packageRoot, 'package.json'), `${JSON.stringify({
    name: 'typescript',
    version,
    bin: { tsc: './bin/tsc' },
  }, null, 2)}\n`, 'utf8');
  writeFileSync(resolve(packageRoot, 'bin/tsc'), `#!/usr/bin/env node\nprocess.stdout.write('Version ${version}\\n');\n`, 'utf8');
  const api = completeApi
    ? `module.exports = { version: '${version}', readConfigFile() {}, parseJsonConfigFileContent() {}, createProgram() {}, getPreEmitDiagnostics() {} };\n`
    : `module.exports = { version: '${version}' };\n`;
  writeFileSync(resolve(packageRoot, 'lib/typescript.js'), api, 'utf8');
}

function createManagedTypeScriptOwnerFixture(version = FORMAL_MANAGED_TYPESCRIPT_VERSION) {
  const fixtureRoot = createTestTempDirectory('managed-typescript-owner-');
  const managedToolsRoot = resolve(fixtureRoot, 'temp/tools');
  const managedTypeScriptRoot = resolve(managedToolsRoot, `typescript-${version}`);
  mkdirSync(managedToolsRoot, { recursive: true });
  writeTypeScriptPackage(managedTypeScriptRoot, version);
  return { fixtureRoot, ownerRoot: fixtureRoot, managedToolsRoot, managedTypeScriptRoot };
}

const managedOwnerFixture = createManagedTypeScriptOwnerFixture();
const formalTypeScriptOwnerRoot = managedOwnerFixture.ownerRoot;
const formalManagedToolsRoot = managedOwnerFixture.managedToolsRoot;
const formalManagedTypeScriptRoot = managedOwnerFixture.managedTypeScriptRoot;
after(() => {
  assert.ok(managedOwnerFixture.fixtureRoot.startsWith(testTempRoot));
  rmSync(managedOwnerFixture.fixtureRoot, { recursive: true, force: true });
});

test('TypeScript 范围只接受当前 package.json 使用的 SemVer exact、caret 与 tilde 语法', () => {
  const cases = [
    ['5.8.3', '^5.8.3', true],
    ['5.99.0', '^5.8.3', true],
    ['6.0.0', '^5.8.3', false],
    ['5.9.0-alpha.1', '^5.8.3', false],
    ['0.2.9', '^0.2.3', true],
    ['0.3.0', '^0.2.3', false],
    ['0.0.3', '^0.0.3', true],
    ['0.0.4', '^0.0.3', false],
    ['0.2.9', '~0.2.3', true],
    ['0.3.0', '~0.2.3', false],
    ['5.8.3+vendor.1', '5.8.3', true],
    ['5.8.3-beta.2', '^5.8.3-beta.1', true],
    ['5.8.4-beta.1', '^5.8.3-beta.1', false],
    ['5.8.4', '^5.8.3', true],
  ];
  for (const [version, range, expected] of cases) {
    assert.equal(satisfiesTsSdkTypeScriptRange(version, range), expected, `${version} ${range}`);
  }
  assert.equal(satisfiesTsSdkTypeScriptRange('5.8.3', '>=5.8.3'), false);
});

function createTypeScriptFixture(version, { completeApi = true } = {}) {
  const fixtureRoot = createTestTempDirectory('global-typescript-');
  const packageRoot = resolve(fixtureRoot, 'node_modules/typescript');
  writeTypeScriptPackage(packageRoot, version, { completeApi });
  return { fixtureRoot, packageRoot };
}

function createEnvironment(globalRoots) {
  return createPreferredTypeScriptEnvironment({
    root: sourceRoot,
    sourceRepoRoot: formalTypeScriptOwnerRoot,
    managedToolsRoot: formalManagedToolsRoot,
    managedRoot: formalManagedTypeScriptRoot,
    environment: { PATH: process.env.PATH ?? '' },
    globalRoots,
    selectionMode: FORMAL_GLOBAL_THEN_SOURCE_TEMP_TYPESCRIPT_SELECTION,
  });
}

function createProjectFixture(prefix) {
  const root = createTestTempDirectory(prefix);
  writeFileSync(resolve(root, 'package.json'), `${JSON.stringify({
    name: 'typescript-selection-fixture',
    version: '1.0.0',
    devDependencies: { typescript: '^5.8.3' },
  }, null, 2)}\n`, 'utf8');
  return root;
}

test('默认选择优先复用项目正式 TypeScript 依赖，保留版本和树摘要且不探测 temp/tools', () => {
  const fixture = createTypeScriptFixture('5.9.4');
  const unusedManagedRoot = resolve(testTempRoot, 'must-not-create-typescript-tools', `typescript-${FORMAL_MANAGED_TYPESCRIPT_VERSION}`);
  try {
    const selected = createPreferredTypeScriptEnvironment({
      root: sourceRoot,
      sourceRepoRoot: sourceRoot,
      managedToolsRoot: resolve(sourceRoot, 'temp/tools'),
      managedRoot: unusedManagedRoot,
      environment: { PATH: process.env.PATH ?? '' },
      globalRoots: [fixture.packageRoot],
      selectionMode: DEPENDENCY_FIRST_TYPESCRIPT_SELECTION,
    });
    assert.equal(selected.toolchain.source, PROJECT_DEPENDENCY_TYPESCRIPT_SOURCE);
    assert.equal(selected.toolchain.root, installedTypeScriptRoot);
    assert.equal(selected.toolchain.sourceRepoRoot, sourceRoot);
    assert.equal(selected.toolchain.managedToolsRoot, resolve(sourceRoot, 'temp/tools'));
    assert.equal(selected.toolchain.version, installedTypeScriptMetadata.version);
    assert.match(selected.toolchain.treeSha256, /^[0-9a-f]{64}$/u);
    assert.equal(selected.env.OPENFSN_TYPESCRIPT_SOURCE, PROJECT_DEPENDENCY_TYPESCRIPT_SOURCE);
    assert.equal(selected.env.OPENFSN_TYPESCRIPT_ROOT, installedTypeScriptRoot);
    assert.equal(selected.env.OPENFSN_TYPESCRIPT_TSC, selected.toolchain.packageBinTsc);
    const readback = resolveTypeScriptToolchain({ root: sourceRoot, env: selected.env, globalRoots: [fixture.packageRoot] });
    assert.equal(readback.source, PROJECT_DEPENDENCY_TYPESCRIPT_SOURCE);
    assert.equal(readback.root, selected.toolchain.root);
    assert.equal(readback.sourceRepoRoot, sourceRoot);
    assert.equal(readback.managedToolsRoot, resolve(sourceRoot, 'temp/tools'));
    assert.equal(readback.treeSha256, selected.toolchain.treeSha256);
    assert.equal(existsSync(unusedManagedRoot), false);
  } finally {
    assert.ok(fixture.fixtureRoot.startsWith(resolve(sourceRoot, 'temp')));
    rmSync(fixture.fixtureRoot, { recursive: true, force: true });
  }
});

test('默认选择使用 Node 解析到的兼容 pnpm workspace 依赖，再次核验真实包根和 hash', () => {
  const root = createProjectFixture('pnpm-typescript-consumer-');
  const workspaceTypeScriptRoot = resolve(sourceRoot, '..', 'node_modules/typescript');
  const workspaceRoot = resolve(sourceRoot, '..');
  const globalFixture = createTypeScriptFixture('5.9.4');
  writeTypeScriptPackage(resolve(root, 'node_modules/typescript'), '5.7.3');
  const createRequireImpl = (issuerPath) => ({
    resolve(specifier) {
      assert.equal(resolve(issuerPath), resolve(workspaceRoot, 'package.json'));
      assert.equal(specifier, 'typescript/package.json');
      return resolve(workspaceTypeScriptRoot, 'package.json');
    },
  });
  try {
    const selected = createPreferredTypeScriptEnvironment({
      root,
      sourceRepoRoot: root,
      managedToolsRoot: resolve(root, 'temp/tools'),
      managedRoot: resolve(root, 'temp/tools', `typescript-${FORMAL_MANAGED_TYPESCRIPT_VERSION}`),
      environment: { PATH: process.env.PATH ?? '' },
      globalRoots: [globalFixture.packageRoot],
      createRequireImpl,
    });
    assert.equal(selected.toolchain.source, PNPM_WORKSPACE_TYPESCRIPT_SOURCE);
    assert.equal(selected.toolchain.root, realpathSync(workspaceTypeScriptRoot));
    assert.equal(selected.toolchain.sourceRepoRoot, root);
    assert.equal(selected.toolchain.managedToolsRoot, resolve(root, 'temp/tools'));
    assert.equal(selected.toolchain.version, '5.9.2');
    assert.match(selected.toolchain.treeSha256, /^[0-9a-f]{64}$/u);
    assert.equal(selected.env.OPENFSN_TYPESCRIPT_ROOT, realpathSync(workspaceTypeScriptRoot));
    const readback = resolveTypeScriptToolchain({ root, env: selected.env, globalRoots: [globalFixture.packageRoot], createRequireImpl });
    assert.equal(readback.source, PNPM_WORKSPACE_TYPESCRIPT_SOURCE);
    assert.equal(readback.root, selected.toolchain.root);
    assert.equal(readback.sourceRepoRoot, root);
    assert.equal(readback.managedToolsRoot, resolve(root, 'temp/tools'));
    assert.equal(readback.version, selected.toolchain.version);
    assert.equal(readback.treeSha256, selected.toolchain.treeSha256);
    assert.equal(existsSync(resolve(root, 'temp/tools', `typescript-${FORMAL_MANAGED_TYPESCRIPT_VERSION}`)), false);
  } finally {
    assert.ok(root.startsWith(resolve(sourceRoot, 'temp')));
    assert.ok(globalFixture.fixtureRoot.startsWith(resolve(sourceRoot, 'temp')));
    rmSync(root, { recursive: true, force: true });
    rmSync(globalFixture.fixtureRoot, { recursive: true, force: true });
  }
});

test('默认选择仅在项目和 pnpm workspace 来源不可用时使用全局探测，并拒绝隐式 temp/tools 回退', () => {
  const root = createProjectFixture('global-typescript-fallback-');
  const globalFixture = createTypeScriptFixture('5.9.4');
  const unavailableRequire = () => ({
    resolve() {
      const error = new Error('Cannot find module typescript/package.json');
      error.code = 'MODULE_NOT_FOUND';
      throw error;
    },
  });
  const unusedManagedRoot = resolve(root, 'temp/tools', `typescript-${FORMAL_MANAGED_TYPESCRIPT_VERSION}`);
  try {
    const selected = createPreferredTypeScriptEnvironment({
      root,
      sourceRepoRoot: root,
      managedToolsRoot: resolve(root, 'temp/tools'),
      managedRoot: unusedManagedRoot,
      environment: { PATH: process.env.PATH ?? '' },
      globalRoots: [globalFixture.packageRoot],
      createRequireImpl: unavailableRequire,
    });
    assert.equal(selected.toolchain.source, 'GLOBAL');
    assert.equal(selected.toolchain.root, globalFixture.packageRoot);
    assert.equal(existsSync(unusedManagedRoot), false);
  } finally {
    assert.ok(root.startsWith(resolve(sourceRoot, 'temp')));
    assert.ok(globalFixture.fixtureRoot.startsWith(resolve(sourceRoot, 'temp')));
    rmSync(root, { recursive: true, force: true });
    rmSync(globalFixture.fixtureRoot, { recursive: true, force: true });
  }

  const emptyRoot = createProjectFixture('no-typescript-source-');
  try {
    assert.throws(() => createPreferredTypeScriptEnvironment({
      root: emptyRoot,
      sourceRepoRoot: emptyRoot,
      managedToolsRoot: resolve(emptyRoot, 'temp/tools'),
      managedRoot: unusedManagedRoot,
      environment: { PATH: process.env.PATH ?? '' },
      globalRoots: [],
      createRequireImpl: unavailableRequire,
    }), /没有可用的 TypeScript 工具/u);
    assert.equal(existsSync(unusedManagedRoot), false);
  } finally {
    assert.ok(emptyRoot.startsWith(resolve(sourceRoot, 'temp')));
    rmSync(emptyRoot, { recursive: true, force: true });
  }
});

test('满足声明范围且可用的全局 TypeScript 包优先，并记录真实入口与全树摘要', () => {
  const fixture = createTypeScriptFixture('5.9.4');
  try {
    const selected = createEnvironment([fixture.packageRoot]);
    assert.equal(selected.toolchain.source, 'GLOBAL');
    assert.equal(selected.toolchain.root, fixture.packageRoot);
    assert.equal(selected.toolchain.compilerPath, resolve(fixture.packageRoot, 'bin/tsc'));
    assert.equal(selected.toolchain.version, '5.9.4');
    assert.equal(selected.toolchain.sourceRepoRoot, formalTypeScriptOwnerRoot);
    assert.equal(selected.toolchain.managedToolsRoot, formalManagedToolsRoot);
    assert.match(selected.toolchain.treeSha256, /^[0-9a-f]{64}$/u);
    assert.equal(selected.env.OPENFSN_TYPESCRIPT_SOURCE, 'GLOBAL');
    assert.equal(selected.env.OPENFSN_TYPESCRIPT_ROOT, fixture.packageRoot);
    assert.equal(selected.env.OPENFSN_TYPESCRIPT_TSC, selected.toolchain.compilerPath);
    assert.equal(selected.env.OPENFSN_TYPESCRIPT_TREE_SHA256, selected.toolchain.treeSha256);

    const readback = resolveTypeScriptToolchain({
      root: sourceRoot,
      env: selected.env,
      globalRoots: [fixture.packageRoot],
    });
    assert.equal(readback.source, 'GLOBAL');
    assert.equal(readback.root, selected.toolchain.root);
    assert.equal(readback.version, selected.toolchain.version);
    assert.equal(readback.treeSha256, selected.toolchain.treeSha256);
    assert.equal(readback.sourceRepoRoot, formalTypeScriptOwnerRoot);
    assert.equal(readback.managedToolsRoot, formalManagedToolsRoot);
    assert.equal(typeof loadManagedTypeScript(readback.root).createProgram, 'function');
  } finally {
    assert.ok(fixture.fixtureRoot.startsWith(resolve(sourceRoot, 'temp')));
    rmSync(fixture.fixtureRoot, { recursive: true, force: true });
  }
});

test('满足根 package.json 范围且 Compiler API 可用的全局 TypeScript 优先', () => {
  const fixture = createTypeScriptFixture('5.8.3');
  try {
    const selected = createEnvironment([fixture.packageRoot]);
    assert.equal(selected.toolchain.source, 'GLOBAL');
    assert.equal(selected.toolchain.version, '5.8.3');
    assert.equal(selected.toolchain.root, fixture.packageRoot);
    assert.equal(selected.toolchain.sourceRepoRoot, formalTypeScriptOwnerRoot);
    assert.equal(selected.toolchain.managedToolsRoot, formalManagedToolsRoot);
  } finally {
    assert.ok(fixture.fixtureRoot.startsWith(resolve(sourceRoot, 'temp')));
    rmSync(fixture.fixtureRoot, { recursive: true, force: true });
  }
});

test('全局 TypeScript 完整可用时不要求 Source temp/tools 回退目录存在', () => {
  const fixture = createTypeScriptFixture('5.8.3');
  const ownerRoot = createTestTempDirectory('tool-owner-');
  const managedRoot = resolve(ownerRoot, 'temp/tools', `typescript-${FORMAL_MANAGED_TYPESCRIPT_VERSION}`);
  try {
    const selected = createPreferredTypeScriptEnvironment({
      root: sourceRoot,
      sourceRepoRoot: ownerRoot,
      managedToolsRoot: resolve(ownerRoot, 'temp/tools'),
      managedRoot,
      environment: { PATH: process.env.PATH ?? '' },
      globalRoots: [fixture.packageRoot],
      selectionMode: FORMAL_GLOBAL_THEN_SOURCE_TEMP_TYPESCRIPT_SELECTION,
    });
    assert.equal(selected.toolchain.source, 'GLOBAL');
    assert.equal(selected.toolchain.version, '5.8.3');
    assert.equal(selected.toolchain.sourceRepoRoot, ownerRoot);
    assert.equal(selected.toolchain.managedToolsRoot, resolve(ownerRoot, 'temp/tools'));
    assert.equal(existsSync(managedRoot), false);
    assert.equal(existsSync(resolve(ownerRoot, 'temp/tools')), false);
  } finally {
    assert.ok(fixture.fixtureRoot.startsWith(resolve(sourceRoot, 'temp')));
    assert.ok(ownerRoot.startsWith(resolve(sourceRoot, 'temp')));
    rmSync(fixture.fixtureRoot, { recursive: true, force: true });
    rmSync(ownerRoot, { recursive: true, force: true });
  }
});

test('过旧或缺少 Compiler API 的全局 TypeScript 回退到 Source temp/tools', () => {
  assert.ok(existsSync(formalManagedTypeScriptRoot), '隔离的 formal lane fixture 应存在');
  for (const fixture of [
    createTypeScriptFixture('5.8.2'),
    createTypeScriptFixture('6.0.0'),
    createTypeScriptFixture('5.9.4', { completeApi: false }),
  ]) {
    try {
      const selected = createEnvironment([fixture.packageRoot]);
      assert.equal(selected.toolchain.source, 'SOURCE_TEMP');
      assert.equal(selected.toolchain.root, formalManagedTypeScriptRoot);
      assert.equal(selected.toolchain.version, FORMAL_MANAGED_TYPESCRIPT_VERSION);
      assert.equal(selected.env.OPENFSN_TYPESCRIPT_SOURCE, 'SOURCE_TEMP');
      assert.equal(selected.env.OPENFSN_TYPESCRIPT_ROOT, formalManagedTypeScriptRoot);
    } finally {
      assert.ok(fixture.fixtureRoot.startsWith(resolve(sourceRoot, 'temp')));
      rmSync(fixture.fixtureRoot, { recursive: true, force: true });
    }
  }
});

test('旧四字段锁定环境严格读回，不被新发现的全局 TypeScript 重选', () => {
  const globalFixture = createTypeScriptFixture('5.9.4');
  try {
    const legacy = createManagedTypeScriptEnvironment({ root: formalTypeScriptOwnerRoot, managedRoot: formalManagedTypeScriptRoot });
    assert.equal(legacy.env.OPENFSN_TYPESCRIPT_SOURCE, undefined);
    const selected = createPreferredTypeScriptEnvironment({
      root: sourceRoot,
      sourceRepoRoot: formalTypeScriptOwnerRoot,
      managedToolsRoot: formalManagedToolsRoot,
      managedRoot: formalManagedTypeScriptRoot,
      environment: legacy.env,
      globalRoots: [globalFixture.packageRoot],
    });
    assert.equal(selected.toolchain.root, legacy.toolchain.root);
    assert.equal(selected.toolchain.version, legacy.toolchain.version);
    assert.equal(selected.toolchain.treeSha256, legacy.toolchain.treeSha256);
    assert.equal(selected.env.OPENFSN_TYPESCRIPT_SOURCE, 'SOURCE_TEMP');
  } finally {
    assert.ok(globalFixture.fixtureRoot.startsWith(resolve(sourceRoot, 'temp')));
    rmSync(globalFixture.fixtureRoot, { recursive: true, force: true });
  }
});

test('任一 TypeScript 锁定字段出现后，部分或漂移环境均 fail-fast', () => {
  const baseline = createManagedTypeScriptEnvironment({ root: formalTypeScriptOwnerRoot, managedRoot: formalManagedTypeScriptRoot }).env;
  const globalFixture = createTypeScriptFixture('5.9.4');
  try {
    for (const key of TYPESCRIPT_EXTERNAL_ENV_KEYS) {
      const partial = { PATH: process.env.PATH ?? '', [key]: baseline[key] };
      assert.throws(
        () => createPreferredTypeScriptEnvironment({
          root: sourceRoot,
          sourceRepoRoot: sourceRoot,
          managedToolsRoot: formalManagedToolsRoot,
          managedRoot: formalManagedTypeScriptRoot,
          environment: partial,
          globalRoots: [globalFixture.packageRoot],
        }),
        /必须同时提供/u,
        `${key} 不能触发静默重新选择`,
      );
    }

    const driftCases = [
      [{ OPENFSN_TYPESCRIPT_TSC: resolve(globalFixture.packageRoot, 'bin/tsc') }, /越出 root|allowlist/u],
      [{ OPENFSN_TYPESCRIPT_VERSION: baseline.OPENFSN_TYPESCRIPT_VERSION === '5.8.3' ? '5.8.4' : '5.8.3' }, /version mismatch/u],
      [{ OPENFSN_TYPESCRIPT_TREE_SHA256: '0'.repeat(64) }, /tree SHA-256 mismatch/u],
    ];
    for (const [change, expected] of driftCases) {
      assert.throws(
        () => createPreferredTypeScriptEnvironment({
          root: sourceRoot,
          sourceRepoRoot: sourceRoot,
          managedToolsRoot: formalManagedToolsRoot,
          managedRoot: formalManagedTypeScriptRoot,
          environment: { ...baseline, ...change },
          globalRoots: [globalFixture.packageRoot],
        }),
        expected,
      );
    }
    assert.equal(baseline.OPENFSN_TYPESCRIPT_ROOT, formalManagedTypeScriptRoot);
  } finally {
    assert.ok(globalFixture.fixtureRoot.startsWith(resolve(sourceRoot, 'temp')));
    rmSync(globalFixture.fixtureRoot, { recursive: true, force: true });
  }
});
