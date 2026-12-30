import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import { createManagedEmscriptenEnvironment, readLaneParserIdentities } from './check-reproducible-build.mjs';
import {
  BUILD_SDK_SOURCE,
  TYPESCRIPT_COMPILER_SOURCE,
  CHECKER_SOURCE,
  EMSCC,
  EMSDK_ROOT,
  EMSCRIPTEN_ROOT,
  EMSCRIPTEN_TOOLCHAIN,
  EMSXX,
  EXTERNAL_MANAGED_EMSDK_VERSION,
  EXTERNAL_MANAGED_TOOL_SOURCE,
  HASH_A,
  HASH_B,
  INDEPENDENT_INSTALL_SOURCE,
  MANAGED_COMPILER,
  MANAGED_ROOT,
  MANAGED_TOOLS_ROOT,
  MODEL_SOURCE,
  PREPARE_LANE_SOURCE,
  RELEASE_VERSION,
  buildNpmInvocation,
  buildSdk,
  compileTypeScriptProject,
  loadManagedTypeScript,
  resolveLocalTypeScriptCompiler,
  runReproducibleBuild,
  validateEmscriptenToolchain,
  validateReproducibleBuild,
  managedEmscriptenToolchain,
  managedLane,
  managedToolchain,
  validRequest,
} from './reproducible-build-test-fixtures.mjs';
import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import { validateTypeScriptToolchain } from './reproducible-build-model.mjs';
import { resolveOfslTypeScriptParserIdentities } from '../../../scripts/build/ofslBuildToolEnvironment.mjs';

function createTestRoot(prefix) {
  const root = mkdtempSync(resolve(repoRoot, 'temp', prefix));
  writeFileSync(resolve(root, 'README.md'), '本目录由 OFSL 共享 TypeScript 链接测试创建，测试结束后清理。\n', 'utf8');
  return root;
}

function gitCommonDir(root) {
  const result = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: root, encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const commonDir = result.stdout.trim();
  return realpathSync(isAbsolute(commonDir) ? commonDir : resolve(root, commonDir));
}

function initializeTestRepository(root) {
  mkdirSync(root, { recursive: true });
  const result = spawnSync('git', ['init', '--quiet', root], { cwd: repoRoot, encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return gitCommonDir(root);
}

function createTestTypeScriptPackage(root, metadata = { name: 'typescript', version: '5.9.3', bin: { tsc: './bin/tsc', tsserver: './bin/tsserver' } }) {
  mkdirSync(resolve(root, 'bin'), { recursive: true });
  writeFileSync(resolve(root, 'package.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
  writeFileSync(resolve(root, 'bin', 'tsc'), '#!/usr/bin/env node\n', 'utf8');
  writeFileSync(resolve(root, 'bin', 'tsserver'), '#!/usr/bin/env node\n', 'utf8');
}

function createCandidateWithTypeScriptLink({ fixtureRoot, name, commonDir, typescriptRoot, junctions, gitDirRoot = fixtureRoot }) {
  const candidateRoot = resolve(fixtureRoot, name);
  const gitDir = resolve(gitDirRoot, 'worktrees', name);
  const nodeModules = resolve(candidateRoot, 'node_modules');
  mkdirSync(gitDir, { recursive: true });
  mkdirSync(nodeModules, { recursive: true });
  writeFileSync(resolve(candidateRoot, '.git'), `gitdir: ${gitDir.replaceAll('\\', '/')}\n`, 'utf8');
  writeFileSync(resolve(gitDir, 'commondir'), `${relative(gitDir, commonDir).replaceAll('\\', '/')}\n`, 'utf8');
  const linkPath = resolve(nodeModules, 'typescript');
  symlinkSync(typescriptRoot, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
  junctions.push(linkPath);
  return candidateRoot;
}

function cleanupTestFixture(root, junctions) {
  for (const linkPath of junctions) {
    if (!existsSync(linkPath)) continue;
    assert.equal(lstatSync(linkPath).isSymbolicLink(), true, `只移除本测试创建的 Junction/link：${linkPath}`);
    rmSync(linkPath);
  }
  rmSync(root, { recursive: true, force: true });
}

test('Windows npm invocation 必须显式经 ComSpec 调用 npm.cmd，非 Windows 保持直接 npm', () => {
  const npmArgs = ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'];
  assert.deepEqual(buildNpmInvocation(npmArgs, {
    platform: 'win32',
    comSpec: 'C:/Windows/System32/cmd.exe',
  }), {
    command: 'C:/Windows/System32/cmd.exe',
    args: ['/d', '/s', '/c', 'npm.cmd', ...npmArgs],
  });
  assert.notEqual(buildNpmInvocation(npmArgs, { platform: 'win32' }).command, 'npm.cmd');
  assert.deepEqual(buildNpmInvocation(npmArgs, { platform: 'win32', comSpec: '' }), {
    command: 'cmd.exe',
    args: ['/d', '/s', '/c', 'npm.cmd', ...npmArgs],
  });
  assert.deepEqual(buildNpmInvocation(npmArgs, { platform: 'linux' }), {
    command: 'npm',
    args: npmArgs,
  });
});

test('formal lane 不得执行 root npm bootstrap，且必须显式关闭 registry 与 prefer fallback', () => {
  assert.doesNotMatch(PREPARE_LANE_SOURCE, /installInvocation|npm(?:\.cmd)?\s+install|离线依赖安装阻塞/);
  assert.match(CHECKER_SOURCE, /env\.NPM_CONFIG_REGISTRY\s*=\s*['"]http:\/\/127\.0\.0\.1:9\//);
  assert.match(CHECKER_SOURCE, /env\.NPM_CONFIG_PREFER_OFFLINE\s*=\s*['"]false['"]/);
  assert.match(CHECKER_SOURCE, /['"]NPM_CONFIG_USERCONFIG['"]/);
  assert.match(CHECKER_SOURCE, /blocked\.has\(key\.toUpperCase\(\)\)/);
  assert.match(CHECKER_SOURCE, /['"]NPM_CONFIG_GLOBALCONFIG['"]/);
});

test('build-sdk 必须使用受管 TypeScript Compiler API，不得启动子进程', () => {
  assert.doesNotMatch(BUILD_SDK_SOURCE, /node:child_process|spawnSync|shell:\s*false/);
  assert.doesNotMatch(TYPESCRIPT_COMPILER_SOURCE, /node:child_process|spawnSync|shell:\s*false/);
  assert.match(BUILD_SDK_SOURCE, /lib[\\/]typescript\.js/);
  assert.match(TYPESCRIPT_COMPILER_SOURCE, /readConfigFile/);
  assert.match(TYPESCRIPT_COMPILER_SOURCE, /parseJsonConfigFileContent/);
  assert.match(TYPESCRIPT_COMPILER_SOURCE, /createProgram/);
  assert.match(TYPESCRIPT_COMPILER_SOURCE, /getPreEmitDiagnostics/);
  assert.match(TYPESCRIPT_COMPILER_SOURCE, /emitSkipped/);
});

test('build-sdk 不得通过 fsutil.exe 子进程检查路径拓扑', () => {
  assert.doesNotMatch(BUILD_SDK_SOURCE, /fsutil\.exe|defaultWindowsFileAttributes/);
});

test('build-sdk 必须使用受控本地 TypeScript compiler，拒绝自动安装与 npx 下载', () => {
  assert.doesNotThrow(() => resolveLocalTypeScriptCompiler());
  const defaultCompiler = resolveLocalTypeScriptCompiler().replaceAll('\\', '/').toLowerCase();
  const checkoutRoot = process.cwd().replaceAll('\\', '/').toLowerCase();
  assert.ok(defaultCompiler.startsWith(`${checkoutRoot}/node_modules/`), defaultCompiler);
  assert.match(defaultCompiler, /typescript\/(?:bin\/tsc|\.bin\/tsc)$/);

  assert.throws(
    () => resolveLocalTypeScriptCompiler('D:/missing', () => false),
    /缺少受控本地 TypeScript compiler/,
  );
  assert.equal(
    resolveLocalTypeScriptCompiler(
      'D:/repo',
      (candidate) => candidate.replaceAll('\\', '/').endsWith('node_modules/typescript/bin/tsc'),
      (candidate) => candidate,
    )
      .replaceAll('\\', '/'),
    'D:/repo/node_modules/typescript/bin/tsc',
  );
  assert.throws(
    () => resolveLocalTypeScriptCompiler(
      'D:/repo',
      (candidate) => candidate.replaceAll('\\', '/').endsWith('node_modules/typescript/bin/tsc'),
      (candidate) => candidate.replaceAll('\\', '/') === 'D:/repo'
        ? 'D:/repo'
        : 'D:/outside/typescript/bin/tsc',
    ),
    /realpath|真实路径|越出|checkout|外部/,
  );
  assert.match(BUILD_SDK_SOURCE, /resolveLocalTypeScriptCompiler/);
  assert.match(BUILD_SDK_SOURCE, /缺少受控本地 TypeScript compiler/);
  assert.doesNotMatch(BUILD_SDK_SOURCE, /npx\s+--yes/);
  assert.doesNotMatch(BUILD_SDK_SOURCE, /runShell\(\s*['"]npm install/);
});

test('默认本 checkout 的 TypeScript package root 与 compiler 仍可解析', () => {
  const toolchain = buildSdk.resolveTypeScriptToolchain({ root: repoRoot, env: {} });
  const typescriptRoot = realpathSync(resolve(repoRoot, 'node_modules', 'typescript'));
  const compilerPath = realpathSync(resolve(typescriptRoot, 'bin', 'tsc'));
  assert.equal(toolchain.source, buildSdk.CHECKOUT_LOCAL_TYPESCRIPT_SOURCE);
  assert.equal(toolchain.typescriptRoot, typescriptRoot);
  assert.equal(toolchain.compilerPath, compilerPath);
});

test('显式同仓来源允许 candidate 链接精确复用 source 的 TypeScript root/compiler', () => {
  const fixtureRoot = createTestRoot('shared-typescript-positive-');
  const junctions = [];
  try {
    const sourceRepoRoot = repoRoot;
    const commonDir = gitCommonDir(sourceRepoRoot);
    const sourceTypeScriptRoot = realpathSync(resolve(sourceRepoRoot, 'node_modules', 'typescript'));
    const packageMetadata = JSON.parse(readFileSync(resolve(sourceTypeScriptRoot, 'package.json'), 'utf8'));
    const candidateRoot = createCandidateWithTypeScriptLink({ fixtureRoot, name: 'candidate', commonDir, typescriptRoot: resolve(sourceRepoRoot, 'node_modules', 'typescript'), junctions });
    const result = buildSdk.resolveTypeScriptToolchain({
      root: candidateRoot,
      env: { OPENFSN_SOURCE_REPO_ROOT: sourceRepoRoot },
    });
    const compilerPath = realpathSync(resolve(sourceTypeScriptRoot, packageMetadata.bin.tsc));
    assert.equal(result.typescriptRoot, sourceTypeScriptRoot);
    assert.equal(result.compilerPath, compilerPath);
    assert.equal(result.packageBinTsc, compilerPath);
    assert.equal(result.version, packageMetadata.version);
    assert.notEqual(result.source, EXTERNAL_MANAGED_TOOL_SOURCE);
  } finally {
    cleanupTestFixture(fixtureRoot, junctions);
  }
});

test('共享 TypeScript 拒绝未绑定来源、非 canonical source、跨 common-dir 与链接 root 漂移', () => {
  const fixtureRoot = createTestRoot('shared-typescript-boundaries-');
  const junctions = [];
  try {
    const sourceRepoRoot = resolve(fixtureRoot, 'source');
    const commonDir = initializeTestRepository(sourceRepoRoot);
    const sourceTypeScriptRoot = resolve(sourceRepoRoot, 'node_modules', 'typescript');
    createTestTypeScriptPackage(sourceTypeScriptRoot);
    const candidateRoot = createCandidateWithTypeScriptLink({ fixtureRoot, name: 'candidate', commonDir, typescriptRoot: sourceTypeScriptRoot, junctions, gitDirRoot: commonDir });
    const sourceEnv = { OPENFSN_SOURCE_REPO_ROOT: sourceRepoRoot };

    assert.throws(() => buildSdk.resolveTypeScriptToolchain({ root: candidateRoot, env: {} }));
    assert.throws(() => buildSdk.resolveTypeScriptToolchain({
      root: candidateRoot,
      env: { OPENFSN_SOURCE_REPO_ROOT: resolve(fixtureRoot, 'missing-source') },
    }));

    const sourceAlias = resolve(fixtureRoot, 'source-alias');
    symlinkSync(sourceRepoRoot, sourceAlias, process.platform === 'win32' ? 'junction' : 'dir');
    junctions.push(sourceAlias);
    assert.throws(() => buildSdk.resolveTypeScriptToolchain({
      root: candidateRoot,
      env: { OPENFSN_SOURCE_REPO_ROOT: sourceAlias },
    }));
    const traversedSourceRoot = `${candidateRoot}${sep}..${sep}source`;
    assert.equal(realpathSync(traversedSourceRoot), realpathSync(sourceRepoRoot));
    assert.throws(() => buildSdk.resolveTypeScriptToolchain({
      root: candidateRoot,
      env: { OPENFSN_SOURCE_REPO_ROOT: traversedSourceRoot },
    }));

    const crossRepoRoot = resolve(fixtureRoot, 'cross-repository');
    const crossCommonDir = initializeTestRepository(crossRepoRoot);
    const crossTypeScriptRoot = resolve(crossRepoRoot, 'node_modules', 'typescript');
    createTestTypeScriptPackage(crossTypeScriptRoot);
    const crossCandidateRoot = createCandidateWithTypeScriptLink({
      fixtureRoot,
      name: 'cross-common-candidate',
      commonDir,
      typescriptRoot: crossTypeScriptRoot,
      junctions,
    });
    assert.equal(realpathSync(resolve(crossCandidateRoot, 'node_modules', 'typescript')), realpathSync(crossTypeScriptRoot));
    assert.notEqual(commonDir, crossCommonDir);
    assert.throws(() => buildSdk.resolveTypeScriptToolchain({
      root: crossCandidateRoot,
      env: { OPENFSN_SOURCE_REPO_ROOT: crossRepoRoot },
    }));

    const escapedTypeScriptRoot = resolve(fixtureRoot, 'escaped-typescript');
    createTestTypeScriptPackage(escapedTypeScriptRoot);
    const escapedCandidateRoot = createCandidateWithTypeScriptLink({
      fixtureRoot,
      name: 'escaped-link-candidate',
      commonDir,
      typescriptRoot: escapedTypeScriptRoot,
      junctions,
    });
    assert.notEqual(realpathSync(resolve(escapedCandidateRoot, 'node_modules', 'typescript')), realpathSync(sourceTypeScriptRoot));
    assert.throws(() => buildSdk.resolveTypeScriptToolchain({ root: escapedCandidateRoot, env: sourceEnv }));
  } finally {
    cleanupTestFixture(fixtureRoot, junctions);
  }
});

test('共享 TypeScript 拒绝畸形 package、错误 name/version/bin 与非真实 tsc 入口', () => {
  const fixtureRoot = createTestRoot('shared-typescript-metadata-');
  const junctions = [];
  try {
    const sourceRepoRoot = resolve(fixtureRoot, 'source');
    const commonDir = initializeTestRepository(sourceRepoRoot);
    const sourceTypeScriptRoot = resolve(sourceRepoRoot, 'node_modules', 'typescript');
    const validMetadata = { name: 'typescript', version: '5.9.3', bin: { tsc: './bin/tsc', tsserver: './bin/tsserver' } };
    createTestTypeScriptPackage(sourceTypeScriptRoot, validMetadata);
    const candidateRoot = createCandidateWithTypeScriptLink({ fixtureRoot, name: 'candidate', commonDir, typescriptRoot: sourceTypeScriptRoot, junctions, gitDirRoot: commonDir });
    const env = { OPENFSN_SOURCE_REPO_ROOT: sourceRepoRoot };
    const result = buildSdk.resolveTypeScriptToolchain({ root: candidateRoot, env });
    const expectedCompiler = realpathSync(resolve(sourceTypeScriptRoot, validMetadata.bin.tsc));
    assert.equal(result.typescriptRoot, realpathSync(sourceTypeScriptRoot));
    assert.equal(result.compilerPath, expectedCompiler);
    assert.equal(result.packageBinTsc, expectedCompiler);

    const invalidMetadata = [
      '{"name":',
      JSON.stringify({ ...validMetadata, name: '@other/typescript' }),
      JSON.stringify({ ...validMetadata, version: 'not-a-version' }),
      JSON.stringify({ ...validMetadata, version: '01.2.3' }),
      JSON.stringify({ ...validMetadata, version: '1.2.3-01' }),
      JSON.stringify({ ...validMetadata, bin: { tsc: '../../outside/tsc' } }),
      JSON.stringify({ ...validMetadata, bin: { tsc: './bin/tsserver' } }),
      JSON.stringify({ ...validMetadata, bin: {} }),
    ];
    for (const metadata of invalidMetadata) {
      writeFileSync(resolve(sourceTypeScriptRoot, 'package.json'), `${metadata}\n`, 'utf8');
      assert.throws(() => buildSdk.resolveTypeScriptToolchain({ root: candidateRoot, env }));
    }

    const validPrerelease = { ...validMetadata, version: '1.2.3-rc.1+build.01' };
    writeFileSync(resolve(sourceTypeScriptRoot, 'package.json'), `${JSON.stringify(validPrerelease, null, 2)}\n`, 'utf8');
    const prereleaseResult = buildSdk.resolveTypeScriptToolchain({ root: candidateRoot, env });
    assert.equal(prereleaseResult.version, validPrerelease.version);
  } finally {
    cleanupTestFixture(fixtureRoot, junctions);
  }
});

test('dry-run 输出 clean lane 的 TypeScript 来源证据', () => {
  assert.match(CHECKER_SOURCE, /TYPESCRIPT_SOURCE/);
  assert.match(MODEL_SOURCE, /CHECKOUT_LOCAL_REQUIRED/);
  assert.match(BUILD_SDK_SOURCE, /OPENFSN_TYPESCRIPT_TSC/);
  assert.match(BUILD_SDK_SOURCE, /OPENFSN_TYPESCRIPT_TREE_SHA256/);
  assert.match(BUILD_SDK_SOURCE, /OPENFSN_SOURCE_REPO_ROOT/);
  assert.match(CHECKER_SOURCE, /toolchainReceipt=NOT-RECORDED/);
  assert.match(CHECKER_SOURCE, /sourceRepoRoot=/);
  assert.match(CHECKER_SOURCE, /managedToolsRoot=/);
  assert.match(CHECKER_SOURCE, /typescriptToolRoot=/);
  assert.equal(buildSdk.EXTERNAL_MANAGED_TOOL_SOURCE, EXTERNAL_MANAGED_TOOL_SOURCE);
});

test('formal lane 必须注入受管 EMSDK 并清除 stale 环境变量', () => {
  assert.match(CHECKER_SOURCE, /EMSDK_ENV_KEYS/);
  assert.match(CHECKER_SOURCE, /EMSDK_NODE/);
  assert.match(CHECKER_SOURCE, /EMSDK_PYTHON/);
  assert.match(CHECKER_SOURCE, /\.\.\.typescriptEnv, \.\.\.emscriptenEnv/);
  assert.match(CHECKER_SOURCE, /delete env\[key\]/);
});

test('GLOBAL 与 SOURCE_TEMP TypeScript 来源按工具身份绑定到两个 lane', () => {
  for (const toolchain of [
    managedToolchain({
      source: 'GLOBAL',
      root: 'C:/npm/node_modules/typescript',
      compilerPath: 'C:/npm/node_modules/typescript/bin/tsc',
      packageBinTsc: 'C:/npm/node_modules/typescript/bin/tsc',
      version: '5.8.3',
      sourceRepoRoot: 'D:/repo',
      managedToolsRoot: MANAGED_TOOLS_ROOT,
    }),
    managedToolchain({
      source: 'SOURCE_TEMP',
      sourceRepoRoot: 'D:/repo',
      managedToolsRoot: MANAGED_TOOLS_ROOT,
      packageBinTsc: MANAGED_COMPILER,
    }),
  ]) {
    const lanes = ['lane-a', 'lane-b'].map((id) => ({
      id,
      typescriptSource: toolchain.source,
      typescriptRoot: toolchain.root,
      typescriptCompilerPath: toolchain.compilerPath,
      typescriptVersion: toolchain.version,
      typescriptTreeSha256: HASH_A,
    }));
    const result = validateTypeScriptToolchain({
      typescriptToolchain: toolchain,
      lanes,
      requireManagedTypeScript: true,
      expectedTypeScriptRoot: toolchain.root,
      expectedTypeScriptVersion: toolchain.version,
      expectedTypeScriptTreeSha256: HASH_A,
    });
    assert.equal(result.status, 'GO', result.reasons.join('；'));

    const mismatchedSource = validateTypeScriptToolchain({
      typescriptToolchain: toolchain,
      lanes: [{ ...lanes[0], typescriptSource: 'EXTERNAL_MANAGED_TOOL' }, lanes[1]],
      requireManagedTypeScript: true,
      expectedTypeScriptRoot: toolchain.root,
      expectedTypeScriptVersion: toolchain.version,
      expectedTypeScriptTreeSha256: HASH_A,
    });
    assert.equal(mismatchedSource.status, 'NO-GO');
  }
});

test('GLOBAL 与 SOURCE_TEMP EMSDK 绑定版本、驱动摘要和两个 lane', () => {
  for (const toolchain of [
    managedEmscriptenToolchain({
      source: 'GLOBAL',
      root: 'C:/tools/emsdk',
      emscriptenRoot: 'C:/tools/emsdk/upstream/emscripten',
      emcc: 'C:/tools/emsdk/upstream/emscripten/emcc.exe',
      emxx: 'C:/tools/emsdk/upstream/emscripten/em++.exe',
      emcmakeToolchain: 'C:/tools/emsdk/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake',
      env: {
        EMSDK: 'C:/tools/emsdk',
        EMCC: 'C:/tools/emsdk/upstream/emscripten/emcc.exe',
        EMXX: 'C:/tools/emsdk/upstream/emscripten/em++.exe',
      },
      driverSha256: HASH_A,
      sourceRepoRoot: 'D:/repo',
      managedToolsRoot: MANAGED_TOOLS_ROOT,
    }),
    managedEmscriptenToolchain({
      source: 'SOURCE_TEMP',
      driverSha256: HASH_A,
      sourceRepoRoot: 'D:/repo',
      managedToolsRoot: MANAGED_TOOLS_ROOT,
    }),
  ]) {
    const lanes = ['lane-a', 'lane-b'].map((id) => ({
      id,
      emsdkSource: toolchain.source,
      emsdkRoot: toolchain.root,
      emsdkVersion: toolchain.version,
      emcc: toolchain.emcc,
      emxx: toolchain.emxx,
      emcmakeToolchain: toolchain.emcmakeToolchain,
      emsdkDriverSha256: toolchain.driverSha256,
    }));
    const result = validateEmscriptenToolchain({
      emscriptenToolchain: toolchain,
      lanes,
      requireManagedEmscripten: true,
      expectedEmsdkRoot: toolchain.root,
      expectedEmsdkVersion: toolchain.version,
    });
    assert.equal(result.status, 'GO', result.reasons.join('；'));

    const mismatchedDriver = validateEmscriptenToolchain({
      emscriptenToolchain: toolchain,
      lanes: [{ ...lanes[0], emsdkDriverSha256: HASH_B }, lanes[1]],
      requireManagedEmscripten: true,
      expectedEmsdkRoot: toolchain.root,
      expectedEmsdkVersion: toolchain.version,
    });
    assert.equal(mismatchedDriver.status, 'NO-GO');
  }
});

test('TypeScript parser 的两个实际 importer 分别读回真实 package root、entry、版本和树摘要', () => {
  const typescriptParsers = resolveOfslTypeScriptParserIdentities({ sourceRoot: repoRoot });
  const lanes = validRequest().lanes.map((lane) => ({ ...lane, typescriptParsers }));
  const accepted = validateReproducibleBuild(validRequest({
    repoRoot,
    requireTypeScriptParsers: true,
    typescriptParsers,
    expectedTypeScriptParsers: typescriptParsers,
    lanes,
  }));
  assert.equal(accepted.typescriptParsers.status, 'GO', accepted.typescriptParsers.reasons.join('；'));
  assert.deepEqual(accepted.typescriptParsers.identities, typescriptParsers);

  const mismatchedExpected = typescriptParsers.map((identity) => ({ ...identity, treeSha256: HASH_B }));
  const expectedDrift = validateReproducibleBuild(validRequest({
    repoRoot,
    requireTypeScriptParsers: true,
    typescriptParsers,
    expectedTypeScriptParsers: mismatchedExpected,
    lanes,
  }));
  assert.equal(expectedDrift.typescriptParsers.status, 'NO-GO');

  const spoofed = typescriptParsers.map((identity) => ({ ...identity, treeSha256: HASH_B }));
  const drifted = validateReproducibleBuild(validRequest({
    repoRoot,
    requireTypeScriptParsers: true,
    typescriptParsers: spoofed,
    expectedTypeScriptParsers: typescriptParsers,
    lanes: lanes.map((lane) => ({ ...lane, typescriptParsers: spoofed })),
  }));
  assert.equal(drifted.typescriptParsers.status, 'NO-GO');
  assert.ok(drifted.typescriptParsers.reasons.some((reason) => /摘要|hash|SHA|实际|读回/.test(reason)));

  const laneDrift = validateReproducibleBuild(validRequest({
    repoRoot,
    requireTypeScriptParsers: true,
    typescriptParsers,
    expectedTypeScriptParsers: typescriptParsers,
    lanes: [lanes[0], { ...lanes[1], typescriptParsers: spoofed }],
  }));
  assert.equal(laneDrift.typescriptParsers.status, 'NO-GO');

  const omitted = validateReproducibleBuild(validRequest({
    repoRoot,
    requireTypeScriptParsers: true,
    expectedTypeScriptParsers: typescriptParsers,
  }));
  assert.equal(omitted.typescriptParsers.status, 'NO-GO');
});

test('reproducible checker 使用共享 selector 与 parser identity helper', () => {
  assert.match(CHECKER_SOURCE, /resolveOfslBuildToolEnvironment/);
  assert.match(CHECKER_SOURCE, /resolveOfslTypeScriptParserIdentities/);
  assert.match(CHECKER_SOURCE, /expectedTypeScriptParsers/);
});

test('真实 lane importer 上溯到父仓 node_modules 时拒绝 workspace fallback', () => {
  const root = createTestRoot('repro-parser-fallback-');
  try {
    for (const file of ['scripts/compiler/lib/parse-source.mjs', 'packages/codegen-kit/src/restricted-ts/index.ts']) {
      const path = resolve(root, file);
      mkdirSync(resolve(path, '..'), { recursive: true });
      writeFileSync(path, 'export {};\n');
    }
    const global = buildSdk.createPreferredTypeScriptEnvironment({ root: repoRoot }).toolchain;
    const observed = resolveOfslTypeScriptParserIdentities({ sourceRoot: root });
    assert.ok(observed.every((identity) => identity.packageRoot.toLowerCase().startsWith(resolve(repoRoot, 'node_modules').toLowerCase())));
    assert.throws(() => readLaneParserIdentities(root, global), /workspace|sibling|fallback/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('dry-run evidence 必须返回 source repo、managed tools、TypeScript root、hash 与 receipt 状态', () => {
  const testToolchainFactory = ({ repoRoot: root }) => {
    const managedToolsRoot = resolve(root, 'temp', 'tools');
    const typescriptRoot = resolve(managedToolsRoot, 'typescript-5.9.3');
    const emsdkRoot = resolve(managedToolsRoot, `emsdk-${EXTERNAL_MANAGED_EMSDK_VERSION}`);
    const emscriptenRoot = resolve(emsdkRoot, 'upstream', 'emscripten');
    const emcc = resolve(emscriptenRoot, 'emcc.exe');
    const emxx = resolve(emscriptenRoot, 'em++.exe');
    const emcmakeToolchain = resolve(emscriptenRoot, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake');
    return {
      typescript: {
        toolchain: managedToolchain({
          root: typescriptRoot,
          compilerPath: resolve(typescriptRoot, 'bin', 'tsc'),
          treeSha256: HASH_A,
          managedToolsRoot,
          sourceRepoRoot: root,
        }),
      },
      emscripten: {
        toolchain: managedEmscriptenToolchain({
          root: emsdkRoot,
          emscriptenRoot,
          emcc,
          emxx,
          emcmakeToolchain,
          env: { EMSDK: emsdkRoot, EMCC: emcc, EMXX: emxx },
        }),
      },
    };
  };
  const result = runReproducibleBuild({
    repoRoot: process.cwd(),
    version: RELEASE_VERSION,
    moduleName: 'ofstd',
    mode: 'dry-run',
    allowNonAcceptanceZero: true,
    testToolchainFactory,
  });
  assert.equal(result.status, 'NO-GO');
  assert.equal(result.sourceRepoRoot, process.cwd());
  assert.equal(result.managedToolsRoot, `${process.cwd()}\\temp\\tools`);
  assert.match(result.typescriptToolRoot, /typescript-5\.9\.3$/);
  assert.match(result.typescriptTreeSha256, /^[0-9a-f]{64}$/);
  assert.equal(result.toolchainReceipt, 'NOT-RECORDED');
  assert.equal(result.emsdkVersion, EXTERNAL_MANAGED_EMSDK_VERSION);
  assert.match(result.emsdkRoot, /emsdk-6\.0\.1$/);
  assert.match(result.emcc, /upstream[\\/]emscripten[\\/]emcc\.exe$/);
  assert.match(result.emxx, /upstream[\\/]emscripten[\\/]em\+\+\.exe$/);
  assert.match(result.emcmakeToolchain, /Emscripten\.cmake$/);
  assert.equal(result.model.typescriptParsers.status, 'GO');
  assert.equal(result.model.typescriptParsers.identities.length, 2);
});

test('默认 checker 使用共享 selector，兼容 EMSDK 构造器固定受管 root，acceptance 拒绝测试 factory', () => {
  const root = resolve(repoRoot, 'temp', 'strict-emsdk-root-probe');
  const expectedRoot = resolve(root, 'temp', 'tools', `emsdk-${EXTERNAL_MANAGED_EMSDK_VERSION}`);
  const decoyRoot = resolve(repoRoot, 'temp', 'external-emsdk-decoy');
  assert.match(CHECKER_SOURCE, /typescriptSelectionMode:\s*FORMAL_GLOBAL_THEN_SOURCE_TEMP_TYPESCRIPT_SELECTION/u);
  const previousEmsdk = process.env.EMSDK;
  process.env.EMSDK = decoyRoot;
  try {
    assert.throws(
      () => createManagedEmscriptenEnvironment({ root, exists: () => false }),
      (error) => error.message.includes(expectedRoot) && !error.message.includes(decoyRoot),
    );
  } finally {
    if (previousEmsdk === undefined) delete process.env.EMSDK;
    else process.env.EMSDK = previousEmsdk;
  }
  let factoryCalled = false;
  const testToolchainFactory = () => { factoryCalled = true; return {}; };
  assert.throws(() => runReproducibleBuild({
    repoRoot,
    mode: 'unknown',
    testToolchainFactory,
  }), /构建模式无效/);
  assert.equal(factoryCalled, false);
  assert.throws(() => runReproducibleBuild({ repoRoot, mode: 'dry-run', testToolchainFactory: true }), /必须是函数/);
  assert.throws(() => runReproducibleBuild({ repoRoot, mode: 'acceptance', testToolchainFactory }), /正式 acceptance 禁止注入测试工具链/);
  assert.equal(factoryCalled, false);
});

test('formal lane EMSDK 缺失、stale 变量、不同源或 toolchain 缺失必须 NO-GO', () => {
  const cases = [
    { toolchain: null },
    { toolchain: managedEmscriptenToolchain({ env: { EMSDK: EMSDK_ROOT, EMCC: EMSCC } }) },
    {
      toolchain: managedEmscriptenToolchain({
        env: {
          EMSDK: EMSDK_ROOT,
          EMCC: EMSCC,
          EMXX: EMSXX,
          EMSDK_PYTHON: 'D:/repo/build/emsdk/python.exe',
        },
      }),
    },
    {
      toolchain: managedEmscriptenToolchain({
        emxx: 'D:/repo/temp/tools/emsdk-6.0.1-other/upstream/emscripten/em++.exe',
        env: {
          EMSDK: EMSDK_ROOT,
          EMCC: EMSCC,
          EMXX: 'D:/repo/temp/tools/emsdk-6.0.1-other/upstream/emscripten/em++.exe',
        },
      }),
    },
    { toolchain: managedEmscriptenToolchain({ emcmakeToolchain: 'D:/repo/missing/Emscripten.cmake' }) },
  ];
  for (const { toolchain } of cases) {
    const result = validateEmscriptenToolchain({
      emscriptenToolchain: toolchain,
      requireManagedEmscripten: true,
      expectedEmsdkRoot: EMSDK_ROOT,
      expectedEmsdkVersion: EXTERNAL_MANAGED_EMSDK_VERSION,
      lanes: [],
    });
    assert.equal(result.status, 'NO-GO');
  }
});

test('formal lane 正确 managed EMSDK env 与 toolchain 元数据通过', () => {
  const result = validateEmscriptenToolchain({
    emscriptenToolchain: managedEmscriptenToolchain(),
    requireManagedEmscripten: true,
    expectedEmsdkRoot: EMSDK_ROOT,
    expectedEmsdkVersion: EXTERNAL_MANAGED_EMSDK_VERSION,
    lanes: [
      { id: 'lane-a', emsdkRoot: EMSDK_ROOT, emsdkVersion: EXTERNAL_MANAGED_EMSDK_VERSION, emcc: EMSCC, emxx: EMSXX, emcmakeToolchain: EMSCRIPTEN_TOOLCHAIN },
      { id: 'lane-b', emsdkRoot: EMSDK_ROOT, emsdkVersion: EXTERNAL_MANAGED_EMSDK_VERSION, emcc: EMSCC, emxx: EMSXX, emcmakeToolchain: EMSCRIPTEN_TOOLCHAIN },
    ],
  });
  assert.equal(result.status, 'GO');
});

test('formal lane 缺少显式 managed TypeScript env 时必须 NO-GO', () => {
  const result = validateReproducibleBuild(validRequest({
    requireManagedTypeScript: true,
  }));
  assert.equal(result.status, 'NO-GO');
  assert.ok(result.reasons.some((reason) => /TypeScript|typescript|env|受管/.test(reason)));
});

test('managed TypeScript 正确 env 与两个 lane metadata 时通过', () => {
  const result = validateReproducibleBuild(validRequest({
    requireManagedTypeScript: true,
    expectedTypeScriptRoot: MANAGED_ROOT,
    expectedTypeScriptVersion: '5.9.3',
    expectedTypeScriptTreeSha256: HASH_A,
    typescriptToolchain: managedToolchain(),
    lanes: [managedLane('lane-a'), managedLane('lane-b')],
  }));
  assert.equal(result.status, 'GO');
});

test('managed TypeScript version/hash mismatch、外部 root 越界或 link/reparse 必须 NO-GO', () => {
  const cases = [
    { toolchain: managedToolchain({ version: '5.9.2' }), expectedTypeScriptVersion: '5.9.3' },
    { toolchain: managedToolchain({ treeSha256: HASH_B }), expectedTypeScriptTreeSha256: HASH_A },
    { toolchain: managedToolchain({ root: 'D:/outside/typescript-5.9.3', compilerPath: 'D:/outside/typescript-5.9.3/bin/tsc' }), expectedTypeScriptRoot: MANAGED_ROOT },
    { toolchain: managedToolchain({ hasLink: true }) },
    { toolchain: managedToolchain({ hasReparsePoint: true }) },
  ];
  for (const overrides of cases) {
    const result = validateReproducibleBuild(validRequest({
      requireManagedTypeScript: true,
      expectedTypeScriptRoot: MANAGED_ROOT,
      expectedTypeScriptVersion: '5.9.3',
      expectedTypeScriptTreeSha256: HASH_A,
      ...overrides,
      lanes: [managedLane('lane-a'), managedLane('lane-b')],
    }));
    assert.equal(result.status, 'NO-GO');
  }
});

test('两个 lane 的 managed TypeScript tree hash 不一致时必须 NO-GO', () => {
  const result = validateReproducibleBuild(validRequest({
    requireManagedTypeScript: true,
    expectedTypeScriptRoot: MANAGED_ROOT,
    expectedTypeScriptVersion: '5.9.3',
    expectedTypeScriptTreeSha256: HASH_A,
    typescriptToolchain: managedToolchain(),
    lanes: [managedLane('lane-a', HASH_A), managedLane('lane-b', HASH_B)],
  }));
  assert.equal(result.status, 'NO-GO');
  assert.ok(result.reasons.some((reason) => /hash|SHA|摘要|lane/.test(reason)));
});

test('build-sdk managed external resolver 缺 env、版本/hash、root 越界或 link/reparse 时 fail-closed', () => {
  const baseEnv = {
    OPENFSN_TYPESCRIPT_TSC: MANAGED_COMPILER,
    OPENFSN_TYPESCRIPT_ROOT: MANAGED_ROOT,
    OPENFSN_TYPESCRIPT_VERSION: '5.9.3',
    OPENFSN_TYPESCRIPT_TREE_SHA256: HASH_A,
    OPENFSN_MANAGED_TOOLS_ROOT: MANAGED_TOOLS_ROOT,
    OPENFSN_SOURCE_REPO_ROOT: 'D:/repo',
  };
  const options = {
    root: 'D:/repo',
    exists: () => true,
    realpath: (value) => value,
    lstat: (path) => ({
      isFile: () => /[\\/]bin[\\/]tsc$/.test(path),
      isDirectory: () => !/[\\/]bin[\\/]tsc$/.test(path),
      isSymbolicLink: () => false,
      isReparsePoint: () => false,
    }),
    readPackageMetadata: () => ({ version: '5.9.3', bin: { tsc: 'bin/tsc', tsserver: 'bin/tsserver' } }),
    calculateTreeSha256: () => HASH_A,
    inspectTree: () => [],
  };
  assert.equal(typeof buildSdk.resolveTypeScriptToolchain, 'function');
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({
      ...options,
      env: { OPENFSN_TYPESCRIPT_ROOT: baseEnv.OPENFSN_TYPESCRIPT_ROOT },
    }),
    /env|环境|同时提供|缺少/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({ ...options, env: { ...baseEnv, OPENFSN_TYPESCRIPT_VERSION: '5.9.2' } }),
    /version|版本/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({ ...options, env: { ...baseEnv, OPENFSN_TYPESCRIPT_TREE_SHA256: HASH_B } }),
    /hash|SHA|摘要/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({
      ...options,
      env: { ...baseEnv, OPENFSN_TYPESCRIPT_TSC: 'D:/outside/tsc' },
    }),
    /越出|root|真实路径|边界/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({
      ...options,
      env: { ...baseEnv, OPENFSN_TYPESCRIPT_ROOT: 'D:/repo/temp/other/typescript-5.9.3', OPENFSN_TYPESCRIPT_TSC: 'D:/repo/temp/other/typescript-5.9.3/bin/tsc' },
    }),
    /allowlist|白名单|temp[\\/]tools|越出|边界/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({
      ...options,
      env: { ...baseEnv, OPENFSN_TYPESCRIPT_ROOT: 'D:/repo/temp/tools/managed-5.9.3', OPENFSN_TYPESCRIPT_TSC: 'D:/repo/temp/tools/managed-5.9.3/bin/tsc' },
    }),
    /basename|目录名|typescript-|版本/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({
      ...options,
      env: { ...baseEnv, OPENFSN_MANAGED_TOOLS_ROOT: 'D:/outside/temp/tools' },
    }),
    /allowlist|白名单|source repo|temp[\\/]tools|边界/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({
      ...options,
      env: {
        ...baseEnv,
        OPENFSN_TYPESCRIPT_ROOT: 'D:/outside/temp/tools/typescript-5.9.3',
        OPENFSN_TYPESCRIPT_TSC: 'D:/outside/temp/tools/typescript-5.9.3/bin/tsc',
        OPENFSN_MANAGED_TOOLS_ROOT: 'D:/outside/temp/tools',
      },
    }),
    /source repo|allowlist|白名单|当前 checkout|temp[\\/]tools|边界/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({
      ...options,
      env: { ...baseEnv, OPENFSN_TYPESCRIPT_TSC: `${MANAGED_ROOT}/bin/tsserver` },
    }),
    /bin\.tsc|tsserver|compiler|绑定/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({
      ...options,
      env: baseEnv,
      readPackageMetadata: () => ({ version: '5.9.3', bin: { tsc: 'bin/other' } }),
    }),
    /bin\.tsc|package|compiler|绑定/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({
      ...options,
      env: baseEnv,
      lstat: () => ({
        isFile: () => false,
        isDirectory: () => true,
        isSymbolicLink: () => false,
      }),
    }),
    /regular|file|普通文件/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({
      ...options,
      env: baseEnv,
      lstat: (path) => ({
        isFile: () => /[\\/]bin[\\/]tsc$/.test(path),
        isDirectory: () => !/[\\/]bin[\\/]tsc$/.test(path),
        isSymbolicLink: () => path.replaceAll('\\', '/').toLowerCase() === MANAGED_ROOT.toLowerCase(),
      }),
    }),
    /symlink|链接|root|目录/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({
      ...options,
      env: baseEnv,
      lstat: (path) => ({
        isFile: () => /[\\/]bin[\\/]tsc$/.test(path),
        isDirectory: () => !/[\\/]bin[\\/]tsc$/.test(path),
        isSymbolicLink: () => path.replaceAll('\\', '/').toLowerCase() === MANAGED_COMPILER.toLowerCase(),
      }),
    }),
    /symlink|链接|compiler|regular|文件/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({
      ...options,
      env: baseEnv,
      lstat: (path) => ({
        isFile: () => /[\\/]bin[\\/]tsc$/.test(path),
        isDirectory: () => !/[\\/]bin[\\/]tsc$/.test(path),
        isSymbolicLink: () => false,
        isReparsePoint: () => path.replaceAll('\\', '/').toLowerCase() === MANAGED_ROOT.toLowerCase(),
      }),
    }),
    /reparse|链接|Junction|symlink/,
  );
  assert.throws(
    () => buildSdk.resolveTypeScriptToolchain({ ...options, env: baseEnv, inspectTree: () => ['root 包含 link/reparse'] }),
    /link|reparse|链接|Junction|symlink/,
  );
  const resolved = buildSdk.resolveTypeScriptToolchain({ ...options, env: baseEnv });
  assert.equal(resolved.source, EXTERNAL_MANAGED_TOOL_SOURCE);
  assert.equal(resolved.version, '5.9.3');
  assert.equal(resolved.treeSha256, HASH_A);
});

test('Compiler API 配置/诊断/emitSkipped 必须 fail-closed', () => {
  const fixture = 'D:/repo/temp/typescript-api-failure';
  const tsconfigPath = `${fixture}/tsconfig.json`;
  const fakeApi = {
    OperationCanceledException: class OperationCanceledException extends Error {},
    sys: { readFile: () => '{}' },
    readConfigFile: () => ({ config: {} }),
    parseJsonConfigFileContent: () => ({ fileNames: ['D:/repo/src/index.ts'], options: {} }),
    createProgram: () => ({
      emit: () => ({ emitSkipped: false, diagnostics: [] }),
    }),
    getPreEmitDiagnostics: () => [{ messageText: '语义错误' }],
    formatDiagnosticsWithColorAndContext: () => '语义错误',
  };
  assert.throws(
    () => compileTypeScriptProject({ tsconfigPath, typescriptApi: fakeApi }),
    /诊断|语义错误/,
  );

  const emitSkippedApi = {
    ...fakeApi,
    getPreEmitDiagnostics: () => [],
    createProgram: () => ({
      emit: () => ({ emitSkipped: true, diagnostics: [] }),
    }),
  };
  assert.throws(
    () => compileTypeScriptProject({ tsconfigPath, typescriptApi: emitSkippedApi }),
    /emitSkipped|emit|跳过/,
  );

  const missingEmitResultApi = {
    ...fakeApi,
    getPreEmitDiagnostics: () => [],
    createProgram: () => ({ emit: () => undefined }),
  };
  assert.throws(
    () => compileTypeScriptProject({ tsconfigPath, typescriptApi: missingEmitResultApi }),
    /emitSkipped|emit|跳过/,
  );
});

test('Compiler API loader 必须绑定受管 root 的绝对 lib/typescript.js', () => {
  assert.match(BUILD_SDK_SOURCE, /createRequire/);
  assert.doesNotMatch(BUILD_SDK_SOURCE, /from ['"]typescript['"]|import\(['"]typescript['"]\)/);
  const managedRoot = buildSdk.createPreferredTypeScriptEnvironment({ root: repoRoot }).toolchain.root;
  assert.equal(existsSync(resolve(managedRoot, 'lib', 'typescript.js')), true);
  const api = loadManagedTypeScript(managedRoot);
  assert.equal(typeof api.createProgram, 'function');
  assert.equal(typeof api.readConfigFile, 'function');
});

test('真实受管 TypeScript Compiler API 能从 tsconfig 生成 js 与 d.ts', () => {
  const managedRoot = buildSdk.createPreferredTypeScriptEnvironment({ root: repoRoot }).toolchain.root;
  assert.equal(existsSync(resolve(managedRoot, 'lib', 'typescript.js')), true);
  const fixtureRoot = mkdtempSync(resolve(process.cwd(), 'temp', 'typescript-api-success-'));
  try {
    const sourceRoot = resolve(fixtureRoot, 'src');
    const outputRoot = resolve(fixtureRoot, 'out');
    mkdirSync(sourceRoot, { recursive: true });
    writeFileSync(resolve(sourceRoot, 'index.ts'), 'export const answer: number = 42;\n', 'utf8');
    writeFileSync(resolve(fixtureRoot, 'tsconfig.json'), `${JSON.stringify({
      compilerOptions: {
        declaration: true,
        module: 'commonjs',
        outDir: outputRoot,
        rootDir: sourceRoot,
        target: 'es2022',
        types: [],
      },
      include: [resolve(sourceRoot, '*.ts')],
    }, null, 2)}\n`, 'utf8');
    compileTypeScriptProject({
      tsconfigPath: resolve(fixtureRoot, 'tsconfig.json'),
      typescriptRoot: managedRoot,
    });
    assert.equal(existsSync(resolve(outputRoot, 'index.js')), true);
    assert.equal(existsSync(resolve(outputRoot, 'index.d.ts')), true);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('independent-install 必须使用严格 offline，拒绝 prefer-offline 回退', () => {
  assert.match(INDEPENDENT_INSTALL_SOURCE, /['"]--offline['"]/);
  assert.doesNotMatch(INDEPENDENT_INSTALL_SOURCE, /--prefer-offline/);
});
