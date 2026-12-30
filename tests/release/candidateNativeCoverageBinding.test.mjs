import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import * as buildAll from '../../scripts/build/build-all.mjs';
import {
  resolveOfslBuildToolEnvironment,
  resolveOfslTypeScriptParserIdentities,
} from '../../scripts/build/ofslBuildToolEnvironment.mjs';
import * as nativeTools from '../../scripts/release/lib/llvm-toolchain.mjs';
import { EXTERNAL_MANAGED_EMSDK_VERSION } from '../ofstd/release/reproducible-build-model.mjs';
import { readToolchain } from '../migration/v2/runFinalCandidate.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');

test('候选 toolchain 必须冻结实际 Native 覆盖工具摘要', () => {
  withNativeFixture((options) => {
    const sourceRoot = createParserSourceFixture();
    try {
      const selected = resolveOfslBuildToolEnvironment({
        root: repoRoot,
        environment: options.env,
        browsers: ['chromium', 'firefox', 'webkit'],
        expectedEmscriptenVersion: EXTERNAL_MANAGED_EMSDK_VERSION,
      });
      const toolchain = {
        ...readToolchain({ ...options.env, ...selected.env }, options),
        ...parserToolchainFields(resolveOfslTypeScriptParserIdentities({
          sourceRoot,
          sdkToolchain: selected.typescript,
        })),
      };
      assert.match(toolchain.nativeCoverageDigest ?? '', /^[0-9a-f]{64}$/u);
      assert.equal(toolchain.nativeCoverageDigest,
        nativeTools.collectNativeCoverageToolchain(options).digest);
      assert.equal(toolchain.platform, process.platform);
      assert.equal(toolchain.arch, process.arch);
      assert.equal(toolchain.typescript, selected.typescript.version);
      assert.equal(toolchain.typescriptSdkTreeSha256, selected.typescript.treeSha256);
      assert.equal(toolchain.typescriptSdkSourceRepoRoot, repoRoot);
      assert.equal(toolchain.typescriptSdkManagedToolsRoot, resolve(repoRoot, 'temp/tools'));
      assert.equal(toolchain.emscriptenDriverSha256, selected.emscripten.driverSha256);
      assert.equal(toolchain.playwrightTreeSha256, selected.playwright.treeSha256);
      assert.match(toolchain.typescriptParserDslTreeSha256, /^[0-9a-f]{64}$/u);
      assert.match(toolchain.typescriptParserCodegenKitTreeSha256, /^[0-9a-f]{64}$/u);
      const boundEnvironment = {
        ...selected.env,
        OPENFSN_SOURCE_REPO_ROOT: repoRoot,
        OPENFSN_MANAGED_TOOLS_ROOT: resolve(repoRoot, 'temp/tools'),
      };
      assert.doesNotThrow(() => buildAll.bindCandidateToolOwnerRoot(boundEnvironment, {
        expectedToolchain: toolchain,
        root: sourceRoot,
      }));
      assert.throws(() => buildAll.bindCandidateToolOwnerRoot({ ...boundEnvironment }, {
        expectedToolchain: { ...toolchain, playwrightFirefoxExecutableSha256: '0'.repeat(64) },
        root: sourceRoot,
      }), /candidate toolchain\.playwrightFirefoxExecutableSha256/u);
    } finally {
      const ownedPath = relative(resolve(repoRoot, 'temp'), sourceRoot);
      assert.ok(ownedPath && ownedPath !== '..' && !ownedPath.startsWith(`..${sep}`) && !isAbsolute(ownedPath));
      rmSync(sourceRoot, { recursive: true, force: true });
    }
  });
});

test('candidate preflight 核对冻结摘要并返回实际四物证据', () => {
  withNativeFixture((options) => {
    const actual = nativeTools.collectNativeCoverageToolchain(options);
    const manifest = { toolchainVersions: { nativeCoverageDigest: actual.digest } };
    const readback = buildAll.bindCandidateNativeCoverageToolchain(manifest, options);
    assert.deepEqual(readback, actual);
    assert.deepEqual(Object.keys(readback.inputs).sort(), ['clangxx', 'llvmCov', 'llvmProfdata', 'profileLib']);
  });
});

test('candidate preflight 拒绝缺失或无效的冻结 Native 摘要', () => {
  for (const digest of [undefined, '', 'legacy-native', 'A'.repeat(64)]) {
    assert.throws(() => buildAll.bindCandidateNativeCoverageToolchain({
      toolchainVersions: { nativeCoverageDigest: digest },
    }), /nativeCoverageDigest 缺失或无效/u);
  }
});

test('candidate preflight 拒绝 profile 库原字节漂移', () => {
  withNativeFixture((options) => {
    const actual = nativeTools.collectNativeCoverageToolchain(options);
    writeFileSync(options.profileLib, '变更后的插桩库\n');
    assert.throws(() => buildAll.bindCandidateNativeCoverageToolchain({
      toolchainVersions: { nativeCoverageDigest: actual.digest },
    }, options), /nativeCoverageDigest 与实际 Native 覆盖工具不一致/u);
  });
});

test('candidate preflight 拒绝 LLVM 可执行原字节漂移', () => {
  withNativeFixture((options) => {
    const actual = nativeTools.collectNativeCoverageToolchain(options);
    writeFileSync(options.env.LLVM_COV, '变更后的覆盖工具\n');
    assert.throws(() => buildAll.bindCandidateNativeCoverageToolchain({
      toolchainVersions: { nativeCoverageDigest: actual.digest },
    }, options), /nativeCoverageDigest 与实际 Native 覆盖工具不一致/u);
  });
});

test('candidate preflight 拒绝已冻结后缺失的 profile 库', () => {
  withNativeFixture((options) => {
    const actual = nativeTools.collectNativeCoverageToolchain(options);
    rmSync(options.profileLib);
    assert.throws(() => buildAll.bindCandidateNativeCoverageToolchain({
      toolchainVersions: { nativeCoverageDigest: actual.digest },
    }, options), /profile|覆盖工具链/u);
  });
});

test('Linux 候选绑定同一实际 archive 摘要并拒绝漂移', () => {
  withNativeFixture((options) => {
    const actual = nativeTools.collectNativeCoverageToolchain(options);
    const manifest = { toolchainVersions: { nativeCoverageDigest: actual.digest } };
    assert.deepEqual(buildAll.bindCandidateNativeCoverageToolchain(manifest, options), actual);
    assert.equal(actual.inputs.profileLib.path, options.profileLib);
    writeFileSync(options.profileLib, '变更后的 Linux 插桩库\n');
    assert.throws(() => buildAll.bindCandidateNativeCoverageToolchain(manifest, options),
      /nativeCoverageDigest 与实际 Native 覆盖工具不一致/u);
  }, { platform: 'linux' });
});

function withNativeFixture(run, { platform = 'win32' } = {}) {
  const root = mkdtempSync(resolve(repoRoot, 'temp', 'candidate-native-binding-'));
  writeFileSync(resolve(root, 'README.md'), '本目录由 Native 候选工具绑定测试独占；仅含短工具夹具，测试结束删除。\n');
  const bin = resolve(root, 'bin');
  const resourceDir = resolve(root, 'lib', 'clang', '22');
  const profileLib = platform === 'win32'
    ? resolve(resourceDir, 'lib', 'windows', 'clang_rt.profile-x86_64.lib')
    : resolve(resourceDir, 'lib', 'linux', 'libclang_rt.profile-x86_64.a');
  const vcvars = resolve(root, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
  mkdirSync(bin, { recursive: true });
  mkdirSync(resolve(profileLib, '..'), { recursive: true });
  mkdirSync(resolve(vcvars, '..'), { recursive: true });
  writeFileSync(profileLib, '原始插桩库\n');
  writeFileSync(vcvars, '受管环境夹具\n');
  const env = {
    ...process.env,
    CLANG: resolve(bin, 'clang++.exe'),
    CLANGXX: resolve(bin, 'clang++.exe'),
    LLVM_COV: resolve(bin, 'llvm-cov.exe'),
    LLVM_PROFDATA: resolve(bin, 'llvm-profdata.exe'),
    OFSL_LLVM_BIN: bin,
    OFSL_VCVARS: vcvars,
  };
  for (const path of new Set([env.CLANG, env.LLVM_COV, env.LLVM_PROFDATA])) {
    writeFileSync(path, `工具夹具 ${path}\n`);
  }
  const spawn = (command, args) => {
    if (command === env.CLANG && args.includes('--print-resource-dir')) {
      return { status: 0, stdout: `${resourceDir}\n`, stderr: '' };
    }
    if (command === env.CLANG && args.includes('-dumpmachine')) {
      return { status: 0, stdout: 'x86_64-unknown-linux-gnu\n', stderr: '' };
    }
    if (command === env.CLANG && args.includes('--print-file-name=libclang_rt.profile-x86_64.a')) {
      return { status: 0, stdout: `${profileLib}\n`, stderr: '' };
    }
    if (args.includes('--version') && [env.CLANG, env.LLVM_COV, env.LLVM_PROFDATA].includes(command)) {
      assert.ok(readFileSync(command).length > 0);
      return { status: 0, stdout: 'LLVM version 22.1.8\n', stderr: '' };
    }
    return { status: 1, stdout: '', stderr: '短夹具未提供此探测\n' };
  };
  try {
    run({ env, spawn, platform, profileLib });
  } finally {
    const ownedPath = relative(resolve(repoRoot, 'temp'), root);
    assert.ok(ownedPath && ownedPath !== '..' && !ownedPath.startsWith(`..${sep}`) && !isAbsolute(ownedPath));
    rmSync(root, { recursive: true });
  }
}

function createParserSourceFixture() {
  const root = mkdtempSync(resolve(repoRoot, 'temp', 'candidate-parser-source-'));
  writeFileSync(resolve(root, 'README.md'), '本目录仅用于验证候选 Source 与工具 owner 分离；测试结束删除。\n');
  writeFileSync(resolve(root, 'package.json'), `${JSON.stringify({
    name: 'candidate-parser-source-fixture',
    version: '1.0.0',
    devDependencies: { typescript: '^5.8.3' },
  }, null, 2)}\n`);
  for (const path of [
    'scripts/compiler/lib/parse-source.mjs',
    'packages/codegen-kit/src/restricted-ts/index.ts',
  ]) {
    const target = resolve(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, 'export {};\n');
  }
  const typescriptRoot = resolve(root, 'node_modules/typescript');
  mkdirSync(typescriptRoot, { recursive: true });
  writeFileSync(resolve(typescriptRoot, 'package.json'), `${JSON.stringify({
    name: 'typescript', version: '5.8.3', main: 'index.js',
  })}\n`);
  writeFileSync(resolve(typescriptRoot, 'index.js'), "module.exports = { version: '5.8.3' };\n");
  return root;
}

function parserToolchainFields([dsl, codegenKit]) {
  return {
    typescriptParserDslRoot: dsl.packageRoot,
    typescriptParserDslEntryPath: dsl.entryPath,
    typescriptParserDslVersion: dsl.version,
    typescriptParserDslTreeSha256: dsl.treeSha256,
    typescriptParserCodegenKitRoot: codegenKit.packageRoot,
    typescriptParserCodegenKitEntryPath: codegenKit.entryPath,
    typescriptParserCodegenKitVersion: codegenKit.version,
    typescriptParserCodegenKitTreeSha256: codegenKit.treeSha256,
  };
}
