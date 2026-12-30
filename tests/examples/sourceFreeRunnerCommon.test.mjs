import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  ConsumerEnvironmentUnavailableError,
  classifyConsumerFailure,
  createArtifactManifestBinding,
  createGitSourceTreeBinding,
  loadCandidateArtifactManifestBinding,
} from '../../scripts/evidence/consumer-receipt.mjs';
import {
  SourceFreeCppConsumerError,
  assertSourceFreeCppToolchainAvailable,
  classifySourceFreeCppFailure,
  createSourceFreeCppConfig,
  runSourceFreeCppModule,
} from '../../scripts/examples/run-source-free-cpp-module.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { runSourceFreeTsWasmModule, verifyConsumerDependencies } from '../../scripts/examples/run-source-free-ts-wasm-module.mjs';
import { assertOwnedPath } from '../../scripts/fs/assert-owned-path.mjs';
import { packOne } from '../../scripts/sdk/pack.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

const expectedOfslDependencies = { '@openfsn/ofsl-runtime': '2.8.1' };
for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']) {
  for (const spec of ['npm:@openfsn/ofsl-unknown@2.8.1', 'NPM:@openfsn/ofstd@*',
    'npm:@openfsn/OFSL-unknown@2.8.1', 'npm:@openfsn/ofsl-unknown@npm:lodash@1',
    'npm:@openfsn/ofsl%2druntime@2.8.1', 'npm:npm:@openfsn/ofstd@1']) {
    test(`TS/WASM 拒绝 ${field} 中的 OFSL alias 或无法解析的 alias：${spec}`, () => {
      const manifest = { dependencies: { ...expectedOfslDependencies } };
      manifest[field] = { ...manifest[field], extra: spec };
      assert.throws(() => verifyConsumerDependencies(manifest, expectedOfslDependencies, '夹具'), /依赖/u);
    });
  }
}

test('TS/WASM 接受规范 OFSL 依赖和合法外部 npm alias', () => {
  assert.doesNotThrow(() => verifyConsumerDependencies({
    dependencies: { ...expectedOfslDependencies, extra: 'npm:lodash@^4.17.0' },
    optionalDependencies: { scoped: 'npm:@scope/pkg@latest' },
  }, expectedOfslDependencies, '夹具'));
});

test('TS/WASM 即使期望值相同也拒绝 OFSL 包名下的 alias', () => {
  const dependencies = { '@openfsn/ofsl-runtime': 'npm:@openfsn/ofsl-runtime@2.8.1' };
  assert.throws(() => verifyConsumerDependencies({ dependencies }, dependencies, '夹具'), /依赖/u);
});

test('source-free 只有明确的外部环境缺失可标 blocked', () => {
  assert.equal(classifyConsumerFailure(new ConsumerEnvironmentUnavailableError('缺少外部编译器')), 'blocked');
  assert.equal(classifyConsumerFailure(new Error('缺少 artifact manifest')), 'fail');
  assert.equal(classifySourceFreeCppFailure(new SourceFreeCppConsumerError('物化交付缺少文件')), 'fail');
});

test('CMake、Ninja、compiler command-not-found 明确 blocked，命令存在后的构建失败仍为 fail', () => {
  const available = new Set(['cmake', 'ninja', 'c++']);
  const probe = (command) => available.has(command);
  assert.doesNotThrow(() => assertSourceFreeCppToolchainAvailable({ platform: 'linux', commandExistsImpl: probe }));

  for (const missing of ['cmake', 'ninja', 'c++']) {
    available.delete(missing);
    let error;
    try {
      assertSourceFreeCppToolchainAvailable({
        platform: 'linux',
        environment: { CXX: 'c++' },
        commandExistsImpl: probe,
      });
      assert.fail(`缺少 ${missing} 必须抛错`);
    } catch (caught) {
      error = caught;
    }
    assert.equal(classifySourceFreeCppFailure(error), 'blocked');
    available.add(missing);
  }
  assert.equal(classifySourceFreeCppFailure(new SourceFreeCppConsumerError('CMake configure 未通过')), 'fail');
});

test('移动宿主必须显式进入通用 C++ receipt，当前机器不能伪装 Android/iOS pass', () => {
  const runRoot = mkdtempSync(resolve(repoRoot, 'temp', 'source-free-mobile-receipt-'));
  try {
    const config = createSourceFreeCppConfig({ host: 'android', runRoot });
    assert.equal(config.targetHost, 'android');
    const receipt = runSourceFreeCppModule({ host: 'android', runRoot });
    assert.equal(receipt.status, 'blocked');
    assert.equal(receipt.result.status, 'blocked');
    assert.equal(receipt.target.host, 'android');
    assert.equal(receipt.exitCode, 3);
    assert.equal(receipt.environment.requestedHost, 'android');
    assert.match(receipt.reason, /Android|android|移动宿主/u);
    assert.throws(() => createSourceFreeCppConfig({ host: 'solaris', runRoot }), /host/u);
  } finally {
    rmSync(runRoot, { recursive: true, force: true });
  }
});

test('artifact manifest binding 对顺序稳定且对 digest 漂移敏感', () => {
  const left = createArtifactManifestBinding([
    { path: '中.wasm', sha256: 'd'.repeat(64), bytes: 4 },
    { path: 'é.wasm', sha256: 'c'.repeat(64), bytes: 3 },
    { path: 'a.tgz', sha256: 'b'.repeat(64), bytes: 2 },
    { path: 'Z.tgz', sha256: 'a'.repeat(64), bytes: 1 },
  ]);
  const reordered = createArtifactManifestBinding([...left.files].reverse());
  const changed = createArtifactManifestBinding([
    ...left.files.slice(0, 1),
    { ...left.files[1], sha256: 'c'.repeat(64) },
  ]);
  assert.equal(left.digest, reordered.digest);
  assert.notEqual(left.digest, changed.digest);
  assert.deepEqual(left.files.map(({ path }) => path), ['Z.tgz', 'a.tgz', 'é.wasm', '中.wasm']);
});

test('冻结候选 manifest 只允许 temp/reports 普通 JSON，并校验模块、版本、source head 与 digest', () => {
  const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', 'candidate-manifest-'));
  const manifestPath = resolve(fixtureRoot, 'candidate.json');
  const source = createGitSourceTreeBinding(repoRoot);
  const manifest = {
    version: '2.1.0',
    module: 'platform',
    gitCommit: source.head,
    artifacts: [{
      path: 'dist/_artifacts/platform.tgz',
      sha256: 'a'.repeat(64),
      sizeBytes: 1,
      kind: 'npm',
    }],
    sbom: [],
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`, 'utf8');
  const relativeManifestPath = manifestPath.slice(repoRoot.length + 1).replaceAll('\\', '/');
  try {
    const binding = loadCandidateArtifactManifestBinding({
      rootDir: repoRoot,
      manifestPath: relativeManifestPath,
      moduleName: 'platform',
      releaseVersion: '2.1.0',
      sourceHead: source.head,
    });
    assert.match(binding.digest, /^[0-9a-f]{64}$/u);
    assert.equal(binding.module, 'platform');
    assert.equal(binding.version, '2.1.0');
    assert.equal(binding.gitCommit, source.head);
    assert.throws(() => loadCandidateArtifactManifestBinding({
      rootDir: repoRoot,
      manifestPath: relativeManifestPath,
      moduleName: 'platform',
      releaseVersion: '2.1.0',
      sourceHead: source.head,
      expectedDigest: 'f'.repeat(64),
    }), /digest/u);
    assert.throws(() => loadCandidateArtifactManifestBinding({
      rootDir: repoRoot,
      manifestPath: relativeManifestPath,
      moduleName: 'crypto',
      releaseVersion: '2.1.0',
      sourceHead: source.head,
    }), /模块/u);
    assert.throws(() => loadCandidateArtifactManifestBinding({
      rootDir: repoRoot,
      manifestPath: relativeManifestPath,
      moduleName: 'platform',
      releaseVersion: '9.9.9',
      sourceHead: source.head,
    }), /版本/u);
    assert.throws(() => loadCandidateArtifactManifestBinding({
      rootDir: repoRoot,
      manifestPath: relativeManifestPath,
      moduleName: 'platform',
      releaseVersion: '2.1.0',
      sourceHead: 'e'.repeat(40),
    }), /source head/u);
    assert.throws(() => loadCandidateArtifactManifestBinding({
      rootDir: repoRoot,
      manifestPath: 'package.json',
      moduleName: 'platform',
      releaseVersion: '2.1.0',
      sourceHead: source.head,
    }), /temp|reports/u);
    assert.throws(() => loadCandidateArtifactManifestBinding({
      rootDir: repoRoot,
      manifestPath: '../package.json',
      moduleName: 'platform',
      releaseVersion: '2.1.0',
      sourceHead: source.head,
    }), /相对|temp|reports|越出/u);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('C++ blocked receipt 也继承冻结候选 manifest，消费 artifacts 证据独立保留', () => {
  const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', 'candidate-cpp-receipt-'));
  const manifestPath = resolve(fixtureRoot, 'candidate.json');
  const source = createGitSourceTreeBinding(repoRoot);
  const manifest = {
    version: '2.1.0',
    module: 'platform',
    gitCommit: source.head,
    artifacts: [{ path: 'dist/platform.wasm', sha256: 'b'.repeat(64), sizeBytes: 2, kind: 'wasm' }],
    sbom: [],
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`, 'utf8');
  const relativeManifestPath = manifestPath.slice(repoRoot.length + 1).replaceAll('\\', '/');
  const runRoot = resolve(fixtureRoot, 'run');
  try {
    const candidate = loadCandidateArtifactManifestBinding({
      rootDir: repoRoot,
      manifestPath: relativeManifestPath,
      moduleName: 'platform',
      releaseVersion: '2.1.0',
      sourceHead: source.head,
    });
    const receipt = runSourceFreeCppModule({
      moduleName: 'platform',
      releaseVersion: '2.1.0',
      host: 'android',
      runRoot,
      artifactManifestPath: relativeManifestPath,
      artifactManifestDigest: candidate.digest,
    });
    assert.equal(receipt.status, 'blocked');
    assert.equal(receipt.exitCode, 3);
    assert.equal(receipt.artifactManifest.digest, candidate.digest);
    assert.equal(receipt.consumedArtifacts.digest, createArtifactManifestBinding([]).digest);
    assert.equal(receipt.candidate.artifactManifestDigest, candidate.digest);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('source tree rename 绑定新路径与新工作副本字节', () => {
  const gitRoot = mkdtempSync(resolve(repoRoot, 'temp', 'source-tree-rename-'));
  try {
    runGit(gitRoot, ['init']);
    writeFileSync(resolve(gitRoot, 'before.txt'), 'before\n', 'utf8');
    runGit(gitRoot, ['add', 'before.txt']);
    runGit(gitRoot, ['-c', 'user.name=OFSL Test', '-c', 'user.email=ofsl-test@example.invalid', 'commit', '-m', 'fixture']);
    renameSync(resolve(gitRoot, 'before.txt'), resolve(gitRoot, 'after.txt'));
    runGit(gitRoot, ['add', '-A']);
    writeFileSync(resolve(gitRoot, 'after.txt'), 'after\n', 'utf8');

    const binding = createGitSourceTreeBinding(gitRoot);
    assert.deepEqual(binding.dirtyFiles.map(({ path }) => path), ['after.txt']);
    const newPath = binding.dirtyFiles.find(({ path }) => path === 'after.txt');
    assert.equal(newPath.previousPath, 'before.txt');
    assert.equal(newPath.sha256, createHash('sha256').update('after\n').digest('hex'));
  } finally {
    rmSync(gitRoot, { recursive: true, force: true });
  }
});

test('TS/WASM 缺少正式 tgz 必须 finalize fail receipt，不能降级为 blocked', async () => {
  const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', 'source-free-ts-receipt-'));
  const exampleDir = resolve(fixtureRoot, 'example');
  const artifactDir = resolve(fixtureRoot, 'artifacts');
  mkdirSync(exampleDir);
  mkdirSync(artifactDir);
  let runRoot;
  try {
    const output = await runSourceFreeTsWasmModule({
      module: 'crypto',
      packageName: '@openfsn/ofsl-crypto',
      runtimePackageName: '@openfsn/ofsl-runtime',
      releaseVersion: '2.8.3',
      exampleDir,
      artifactDir,
      wasmFile: 'fixture.wasm',
      caseEntry: 'src/case.ts',
      caseExport: 'runCase',
    });
    runRoot = output.runRoot;
    assert.equal(output.receipt.status, 'fail');
    assert.equal(output.receipt.exitCode, 1);
    assert.equal(output.receipt.command.exitCode, 1);
    assert.equal(output.receipt.result.status, 'fail');
    assert.match(output.receipt.reason, /缺少正式 tgz/u);
    assert.match(output.receipt.source.checkout.digest, /^[0-9a-f]{64}$/u);
    assert.equal(output.receipt.candidate.artifactManifestDigest, output.receipt.artifactManifest.digest);
    assert.equal(
      JSON.parse(readFileSync(resolve(runRoot, 'consumer-receipt.json'), 'utf8')).exitCode,
      1,
    );
  } finally {
    if (runRoot) rmSync(runRoot, { recursive: true, force: true });
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('TS/WASM 离线安装混合版本并执行真实 WASM，拒绝安装版本及依赖篡改', async (t) => {
  const tempRoot = resolve(repoRoot, 'temp');
  assertOwnedPath({ baseRoot: repoRoot, target: tempRoot, label: 'TS/WASM 测试临时目录' });
  mkdirSync(tempRoot, { recursive: true });
  const fixtureRoot = mkdtempSync(resolve(tempRoot, 'source-free-ts-wasm-'));
  const runRoots = [];
  let completed = false;
  t.after(() => {
    if (!completed) return;
    assertOwnedPath({ baseRoot: repoRoot, target: fixtureRoot, label: 'TS/WASM 测试夹具清理' });
    for (const runRoot of runRoots) {
      assertOwnedPath({ baseRoot: repoRoot, target: runRoot, label: 'TS/WASM 测试运行目录清理' });
      assertOwnedPath({ baseRoot: resolve(tempRoot, 'examples/ts-wasm'), target: runRoot, label: 'TS/WASM 测试运行目录清理' });
    }
    for (const runRoot of runRoots) rmSync(runRoot, { recursive: true, force: true });
    rmSync(fixtureRoot, { recursive: true, force: true });
  });
  const exampleDir = resolve(fixtureRoot, 'example');
  mkdirSync(resolve(exampleDir, 'src'), { recursive: true });
  writeFileSync(resolve(exampleDir, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
    target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', outDir: 'build', strict: true,
  }, include: ['src'] }));
  writeFileSync(resolve(exampleDir, 'src/case.ts'),
    'export async function runCase(url: URL) { const m = await import(url.href); return { status: await m.run() === 42 ? "pass" : "fail" }; }\n');
  const pack = (artifactDir, name, version, dependencies = {}) => {
    const dir = resolve(fixtureRoot, `source-${randomBytes(8).toString('hex')}`);
    mkdirSync(dir);
    writeFileSync(resolve(dir, 'package.json'), JSON.stringify({ name, version, type: 'module', exports: { '.': './index.js' }, dependencies }));
    writeFileSync(resolve(dir, 'index.js'), 'export const entry = true;\n');
    if (name === '@openfsn/ofsl-crypto') {
      writeFileSync(resolve(dir, 'crypto.wasm'), Buffer.from('0061736d010000000105016000017f0302010007070103616e7300000a06010400412a0b', 'hex'));
      writeFileSync(resolve(dir, 'crypto.wasm.js'),
        'import { readFile } from "node:fs/promises"; export async function run() { const bytes = await readFile(new URL("./crypto.wasm", import.meta.url)); const wasm = await WebAssembly.instantiate(bytes); return wasm.instance.exports.ans(); }\n');
    }
    packOne({ dir, name }, 'test', artifactDir, { stagingRoot: resolve(fixtureRoot, 'pack-stage') });
  };
  for (const change of ['正常', '安装版本', '依赖']) {
    const artifacts = resolve(fixtureRoot, `artifacts-${change}`);
    mkdirSync(artifacts);
    pack(artifacts, '@openfsn/ofsl-runtime', '2.8.1');
    const actualVersion = change === '安装版本' ? '2.8.0' : '2.8.3';
    pack(artifacts, '@openfsn/ofsl-crypto', actualVersion, { '@openfsn/ofsl-runtime': change === '依赖' ? '^2.8.0' : '2.8.1' });
    if (actualVersion !== '2.8.3') renameSync(resolve(artifacts, 'openfsn-ofsl-crypto-2.8.0.tgz'), resolve(artifacts, 'openfsn-ofsl-crypto-2.8.3.tgz'));
    const output = await runSourceFreeTsWasmModule({ module: 'crypto', packageName: '@openfsn/ofsl-crypto',
      runtimePackageName: '@openfsn/ofsl-runtime', releaseVersion: '2.8.3', exampleDir, artifactDir: artifacts,
      wasmFile: 'crypto.wasm', caseEntry: 'src/case.ts', caseExport: 'runCase' });
    runRoots.push(output.runRoot);
    if (change === '正常') {
      assert.equal(output.receipt.status, 'pass', output.receipt.reason);
      assert.equal(output.result.status, 'pass');
      assert.match(output.receipt.packages.runtime.artifact, /ofsl-runtime-2\.8\.1\.tgz$/u);
      assert.equal(JSON.parse(readFileSync(resolve(output.runRoot, 'node_modules/@openfsn/ofsl-crypto/package.json'))).version, '2.8.3');
      assert.equal(JSON.parse(readFileSync(resolve(output.runRoot, 'node_modules/@openfsn/ofsl-runtime/package.json'))).version, '2.8.1');
    } else {
      assert.equal(output.receipt.status, 'fail');
      assert.match(output.receipt.reason, change === '依赖' ? /依赖.*不匹配/u : /版本不匹配/u);
    }
  }
  const wrongSuite = await runSourceFreeTsWasmModule({ module: 'crypto', packageName: '@openfsn/ofsl-crypto',
    runtimePackageName: '@openfsn/ofsl-runtime', releaseVersion: '2.8.1', exampleDir,
    artifactDir: resolve(fixtureRoot, 'artifacts-正常'), wasmFile: 'crypto.wasm', caseEntry: 'src/case.ts', caseExport: 'runCase' });
  runRoots.push(wrongSuite.runRoot);
  assert.equal(wrongSuite.receipt.status, 'fail');
  assert.match(wrongSuite.receipt.reason, /固定交付.*路径无效|receipt/u);
  completed = true;
});

function runGit(cwd, args) {
  const result = runTestProcess('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout ?? ''}${result.stderr ?? ''}`);
}
