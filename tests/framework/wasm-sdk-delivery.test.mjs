// Matrix WASM SDK phase 与临时 owner 交付的单一入口回归。
import assert from 'node:assert/strict';
import * as nodeCrypto from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, mock, test } from 'node:test';
import { spawnSync } from 'node:child_process';

import { cleanupRepoTempDir, mkRepoTempDir } from './temp-root.mjs';
import {
  prepareWasmSdkDelivery,
  resolveWasmSdkDeliveryProfile,
} from './wasm-sdk-delivery.mjs';
import { assertWasmSdkBuildSession, runWasmSdkBuildSession, stageBuiltWasmSdk } from './wasm-sdk-build-session.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveModuleBinaryUnit } from '../../scripts/generator/load-sdk-targets.mjs';
import { compileTypeScriptSdkPackage } from '../../scripts/sdk/build-sdk.mjs';
import { writeWasmArtifactReceipt } from '../../scripts/wasm/wasm-artifact-freshness.mjs';
import { writePackageApiCatalog } from '../../scripts/sdk/package-api-catalog.mjs';
import {
  createWasmSdkDeliveryHelpers,
  pathInside,
  readJson,
} from './wasmSdkDeliveryFixtures.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'matrix-sdk-delivery'], 'owner-artifacts');
const { sdkBuildFixture, assertNoCheckoutLeak } = createWasmSdkDeliveryHelpers({ repoRoot, tempDir });
let currentUnitLayout;

function currentUnitDeliveryLayout() {
  if (currentUnitLayout) return currentUnitLayout;
  const outputRoot = resolve(tempDir, 'current-unit-producer');
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode: 'development' });
  const moduleNames = ['crypto_primitives', 'crypto_symmetric', 'crypto_asymmetric', 'crypto_stream', 'numeric'];
  const generated = runGenerator({ moduleNames, outputRoot, generatedRoot: layout.paths.generated,
    mode: layout.paths.mode, packageLicense: layout.config.license, apiPath: layout.config.api });
  assert.deepEqual(generated.failures, [], 'delivery 夹具必须使用当前 IDL 的真实 Generator');
  const receiptedBinaryUnits = new Set();
  for (const moduleName of moduleNames) {
    const sourceRoot = resolve(layout.paths.generated, 'ts', moduleName);
    compileTypeScriptSdkPackage({ sourceRoot, outputRoot: sourceRoot, root: repoRoot,
      generatedRoot: layout.paths.generated });
    const binaryUnit = resolveModuleBinaryUnit(moduleName, { rootDir: repoRoot });
    if (!receiptedBinaryUnits.has(binaryUnit)) {
      receiptedBinaryUnits.add(binaryUnit);
      const wasmRoot = resolve(layout.paths.generated, 'wasm', binaryUnit);
      mkdirSync(wasmRoot, { recursive: true });
      // 此载体只验证准备资产和隔离路径，不执行或证明真实 C++ Core。
      writeFileSync(resolve(wasmRoot, `${binaryUnit}.wasm`), Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
      writeFileSync(resolve(wasmRoot, `${binaryUnit}.js`), 'export default () => { throw new Error("仅用于 SDK 准备资产测试"); };\n');
      writeWasmArtifactReceipt(binaryUnit, repoRoot, { generatedRoot: layout.paths.generated });
    }
  }
  currentUnitLayout = layout;
  return layout;
}

after(() => {
  cleanupRepoTempDir(repoRoot, tempDir);
});

if (process.env.OFSL_FRAMEWORK_MATRIX_SESSION_FIXTURE) {
  const matrixAdapter = process.env.OFSL_FRAMEWORK_MATRIX_SESSION_FIXTURE === 'cpp' ? 'cpp' : 'wasm';
  const buildRequested = process.env.OFSL_FRAMEWORK_MATRIX_SESSION_FIXTURE === 'wasm-build';
  const buildFailed = process.env.OFSL_FRAMEWORK_MATRIX_SESSION_FIXTURE === 'wasm-failed';
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot,
    outputBaseRoot: resolve(tempDir, 'matrix-output'), mode: 'development' });
  const fixture = sdkBuildFixture('matrix', ['filesystem_io'], layout);
  fixture.emit();
  writeFileSync(resolve(layout.paths.generated, 'ts/filesystem_io/tsconfig.json'), JSON.stringify({
    compilerOptions: { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, declaration: true },
  }));
  const compiler = await import('../../scripts/sdk/build-sdk.mjs');
  const deliveries = [];
  const builds = [];
  let compilations = 0;
  mock.module('node:child_process', { namedExports: { spawnSync(executable, args) {
    assert.equal(executable, process.execPath);
    assert.deepEqual(args.slice(1, 3), ['--module', 'filesystem_io']);
    if (args[0] !== resolve(repoRoot, 'scripts/sdk/build-sdk.mjs')) {
      assert.equal(buildRequested, true);
      assert.ok(['scripts/wasm/build-module-wasm.mjs', 'scripts/native/build-module-native.mjs']
        .some((script) => args[0] === resolve(repoRoot, script)));
      return { status: 0, stdout: '', stderr: '' };
    }
    builds.push(args);
    if (buildFailed) return { status: 3, stdout: 'producer 失败原件', stderr: 'fixture build failure' };
    fixture.emit();
    return { status: 0, stdout: '', stderr: '' };
  } } });
  mock.module(new URL('../../scripts/sdk/materialize-delivery.mjs', import.meta.url).href, {
    namedExports: { async runMaterialize(options) {
      fixture.materialize(options.moduleNames[0], resolve(options.deliveryRoot, 'modules', options.moduleNames[0], 'ts'));
    } },
  });
  const deliveryOwner = await import('./wasm-sdk-delivery.mjs?matrix-session-fixture');
  const registryUrl = new URL('./adapters/registry.mjs', import.meta.url).href;
  const registry = await import(registryUrl);
  const adapter = {
    async createAdapter(ctx) {
      const delivery = await deliveryOwner.prepareWasmSdkDelivery({ repoRoot, moduleName: ctx.module,
        manifest: ctx.manifest, outputLayout: ctx.outputLayout, tempDir: ctx.tempDir,
        wasmSdkBuildSession: ctx.wasmSdkBuildSession,
        compile(options) { compilations += 1; return compiler.compileTypeScriptSdkPackage(options); } });
      const runtime = await import(pathToFileURL(resolve(delivery.sdkRoot,
        'node_modules/@openfsn/ofsl-runtime/dist/index.js')).href);
      const binaryUnit = resolveModuleBinaryUnit(ctx.module, { rootDir: repoRoot });
      const wasm = await WebAssembly.instantiate(readFileSync(resolve(delivery.sdkRoot, `${binaryUnit}.wasm`)));
      const handle = { delivery, runtime, wasm: wasm.instance, invoke() { return true; } };
      deliveries.push(handle);
      return handle;
    },
    async destroyAdapter(handle) { handle.destroyed = true; },
  };
  mock.module(registryUrl, { namedExports: { ...registry,
    buildAdapterLoaders: () => ({ wasm: async () => adapter, cpp: async () => ({
      createAdapter(ctx) { assert.equal(ctx.wasmSdkBuildSession, undefined);
        const handle = { invoke() { return true; } }; deliveries.push(handle); return handle; },
      destroyAdapter: adapter.destroyAdapter,
    }) }),
  } });
  const moduleDir = resolve(tempDir, 'matrix-module');
  mkdirSync(resolve(moduleDir, 'vectors'), { recursive: true });
  const manifest = readJson(resolve(repoRoot, 'tests/modules/filesystem/matrix.manifest.json'));
  writeFileSync(resolve(moduleDir, 'matrix.manifest.json'), JSON.stringify({ ...manifest, suites: ['focused'] }));
  writeFileSync(resolve(moduleDir, 'vectors/focused.json'), JSON.stringify([
    { id: 'session-normal', method: 'remove', input: { args: { request: { uri: 'datafile://app/private/test' } } }, expect: { value: true } },
    { id: 'session-isolated-before', method: 'remove', input: { args: { request: { uri: 'datafile://app/private/test' } } },
      lifecycle: { destroyHandleBeforeCall: true }, expect: { value: true } },
    { id: 'session-isolated-after', method: 'remove', input: { args: { request: { uri: 'datafile://app/private/test' } } },
      lifecycle: { destroyHandleAfterSuccess: true }, expect: { value: true } },
  ]));
  const { runModuleMatrix } = await import('./matrix-runner.mjs?matrix-session-fixture');
  await runModuleMatrix(moduleDir, { argv: [`--adapter=${matrixAdapter}`, '--output-root', layout.paths.outputBaseRoot,
    '--mode', 'development', ...(buildRequested ? ['--build'] : [])] });
  test('matrix session 最终读回正式 producer 一次、零隔离重复编译及三个独立交付', () => {
    assert.equal(compilations, 0, '普通与隔离 adapter 不得再次编译 SDK');
    assert.equal(builds.length, matrixAdapter === 'wasm' ? 1 : 0, '仅 WASM matrix 使用一次正式 SDK producer');
    assert.equal(deliveries.length, buildFailed ? 0 : 3);
    if (buildFailed) return;
    assert.equal(new Set(deliveries).size, 3);
    if (matrixAdapter === 'wasm') {
      for (const key of ['delivery', 'runtime', 'wasm']) assert.equal(new Set(deliveries.map((entry) => entry[key])).size, 3);
      assert.equal(new Set(deliveries.map((entry) => entry.delivery.sdkRoot)).size, 3);
    }
    assert.equal(deliveries.slice(1).every((entry) => entry.destroyed), true);
  });
}

test('matrix 普通和隔离 adapter 通过真实 delivery 复用本次 SDK producer', () => {
  if (process.env.OFSL_FRAMEWORK_MATRIX_SESSION_FIXTURE) return;
  for (const mode of ['wasm', 'wasm-build', 'cpp', 'wasm-failed']) {
    const child = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--test',
      '--test-name-pattern=^(filesystem_io/session-|matrix session 最终读回)', fileURLToPath(import.meta.url)], {
      cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 180_000,
      env: { ...process.env, NODE_TEST_CONTEXT: undefined, OFSL_FRAMEWORK_MATRIX_SESSION_FIXTURE: mode },
    });
    assert.equal(child.error, undefined);
    assert.equal(child.status, mode === 'wasm-failed' ? 1 : 0, `${mode}\n${child.stdout}\n${child.stderr}`);
    assert.match(child.stdout, /matrix session 最终读回/u, '子运行必须执行 session 结果断言');
    assert.match(child.stdout, /# tests 4\b/u, '子运行必须真实执行普通、两个隔离及结果断言');
    if (mode === 'wasm-failed') {
      assert.match(child.stdout, /# fail 3\b/u, 'producer 失败须传播到每个原向量');
      assert.match(child.stdout, /producer 失败原件/u);
      assert.match(child.stdout, /fixture build failure/u);
    }
  }
});

test('Crypto matrix 始终从本轮 fresh materialize 选择当前 v1 C API', async () => {
  const manifest = readJson(resolve(repoRoot, 'tests/modules/crypto_primitives/matrix.manifest.json'));
  assert.equal('wasmSdkDelivery' in manifest, false, 'crypto matrix 不得选择旧 ABI 世代快照');
  const delivery = await prepareWasmSdkDelivery({
    repoRoot,
    tempDir,
    moduleName: 'crypto_primitives',
    manifest,
    outputLayout: currentUnitDeliveryLayout(),
  });

  const profile = resolveWasmSdkDeliveryProfile(repoRoot, manifest);
  assert.equal(profile.lane, 'current-v1');
  assert.equal(profile.profilePath, null);
  assert.equal(profile.profile, null);
  assert.equal(delivery.lane, 'current-v1');
  assert.equal(delivery.compatibility, null);
  assert.ok(delivery.artifactPlan?.ownerParts.length > 0, 'CryptoPrimitives 当前临时 SDK 必须具备 owner artifact plan');
  for (const part of delivery.artifactPlan.ownerParts) {
    for (const artifact of part.artifacts) {
      const path = resolve(delivery.sdkRoot, artifact);
      assert.equal(existsSync(path), true, `owner artifact 缺失: ${artifact}`);
      assert.equal(lstatSync(path).isSymbolicLink(), false, `owner artifact 不得是 link: ${artifact}`);
    }
  }
  assertNoCheckoutLeak(delivery.sdkRoot);
  assert.equal(pathInside(tempDir, resolve(tempDir, 'materialized', 'modules', 'crypto_primitives', 'ts')), true);
  assert.equal(pathInside(tempDir, delivery.sdkRoot), true, '当前临时 SDK 必须位于 matrix temp');
  assert.equal(pathInside(delivery.sdkRoot, delivery.modulePath), true, '当前 barrel 必须由 fresh package 派生');
  assert.equal(pathInside(delivery.sdkRoot, delivery.wasmEntrypoint), true, '当前 WASM loader 必须随临时 package 交付');
  assert.equal(existsSync(resolve(delivery.sdkRoot, 'ofsl_crypto.wasm.js')), true, '当前临时 SDK 缺少 WASM loader');
  assert.equal(existsSync(resolve(delivery.sdkRoot, 'ofsl_crypto.wasm')), true, '当前临时 SDK 缺少 WASM binary');
  const ownerSource = readFileSync(resolve(tempDir, 'materialized', 'modules', 'crypto_primitives', 'ts', 'src', 'owners', 'crypto', 'hash', 'SHA256.ts'), 'utf8');
  assert.match(ownerSource, /ofsn_sha256/u);
  assert.doesNotMatch(ownerSource, /ofsn_sha256_with_auth|ofsn_crypto_sha256/u);
});

test('OFSTD unit matrix delivery 保留 unit profile，不继承 composition argv', async () => {
  const originalArgv = process.argv;
  const unitTempDir = resolve(tempDir, 'numeric-unit-profile');
  process.argv = [...originalArgv, 'ofstd'];
  try {
    await assert.rejects(
      prepareWasmSdkDelivery({
        repoRoot,
        tempDir: unitTempDir,
        moduleName: 'numeric',
        manifest: {},
        outputLayout: currentUnitDeliveryLayout(),
        compile: () => {
          const materializedManifest = readJson(resolve(unitTempDir, 'materialized', 'manifest.json'));
          assert.deepEqual(materializedManifest.selection.modules, ['numeric']);
          assert.equal(materializedManifest.selection.profile, 'numeric');
          throw new Error('focused test reached SDK compile');
        },
      }),
      /focused test reached SDK compile/u,
    );
  } finally {
    process.argv = originalArgv;
  }
});

test('matrix delivery 拒绝附加 WASM SDK 路由', () => {
  assert.throws(
    () => resolveWasmSdkDeliveryProfile(repoRoot, { wasmSdkDelivery: { lane: 'extra' } }),
    /不支持额外 WASM SDK delivery 路由/u,
  );
});

test('WASM adapter 将本次 context 的编译闭包交给唯一 delivery 入口', () => {
  const script = `
    import assert from 'node:assert/strict';
    import { mock } from 'node:test';
    const compile = () => { throw new Error('本专项不执行编译'); };
    const stop = new Error('本专项仅核对 adapter 编译传递');
    const freshnessUrl = ${JSON.stringify(new URL('../../scripts/wasm/wasm-artifact-freshness.mjs', import.meta.url).href)};
    const freshness = await import(freshnessUrl);
    mock.module(freshnessUrl, {
      namedExports: { ...freshness, assertWasmArtifactFreshness() {} },
    });
    mock.module(${JSON.stringify(new URL('./wasm-sdk-delivery.mjs', import.meta.url).href)}, {
      namedExports: { async prepareWasmSdkDelivery(options) {
        assert.equal(options.compile, compile);
        assert.equal(options.moduleName, 'numeric');
        throw stop;
      } },
    });
    const { createAdapter } = await import(${JSON.stringify(new URL('./adapters/wasm.mjs', import.meta.url).href)});
    await assert.rejects(createAdapter({ module: 'numeric', manifest: {},
      tempDir: ${JSON.stringify(tempDir)}, compileTypeScriptSdkPackage: compile,
      outputLayout: { paths: { generated: 'unused' } },
    }), (error) => error === stop);

    const compilerUrl = ${JSON.stringify(new URL('../../scripts/sdk/build-sdk.mjs', import.meta.url).href)};
    const compiler = await import(compilerUrl);
    const batches = [];
    const calls = [];
    let selections = 0;
    let apiLoads = 0;
    mock.module(compilerUrl, { namedExports: {
      ...compiler,
      createPreferredTypeScriptEnvironment(options) {
        selections += 1;
        return compiler.createPreferredTypeScriptEnvironment(options);
      },
      loadManagedTypeScript(root) { apiLoads += 1; return compiler.loadManagedTypeScript(root); },
      createTypeScriptCompilationBatch(options) {
        const batch = compiler.createTypeScriptCompilationBatch(options);
        batches.push(batch);
        return batch;
      },
      compileTypeScriptSdkPackage(options) { calls.push(options); },
    } });
    const { runVectorLane } = await import(${JSON.stringify(new URL('../ofstd/native/conformance-corpus.mjs', import.meta.url).href)});
    const adapterModule = { createAdapter(ctx) {
      if (ctx.compileTypeScriptSdkPackage) {
        ctx.compileTypeScriptSdkPackage({ sourceRoot: 'numeric' });
        ctx.compileTypeScriptSdkPackage({ sourceRoot: 'math' });
      }
      throw stop;
    } };
    for (const lane of ['wasm', 'wasm', 'cpp']) {
      await assert.rejects(runVectorLane(lane, {
        adapterLoaders: { [lane]: async () => adapterModule },
      }), (error) => error === stop);
    }
    assert.equal(selections, 2);
    assert.equal(apiLoads, 2);
    assert.equal(batches.length, 2);
    assert.equal(calls.length, 4);
    assert.notEqual(batches[0], batches[1]);
    for (const [index, call] of calls.entries()) {
      assert.equal(call.compilationBatch, batches[Math.floor(index / 2)]);
      assert.equal(call.typescriptApi, calls[0].typescriptApi);
      assert.equal(call.toolchain, calls[index - index % 2].toolchain);
    }
  `;
  const result = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e', script], {
    cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 30_000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test('crypto 行为向量使用 Node 内置 crypto，而不从浏览器全局取得算法 API', () => {
  assert.equal(typeof nodeCrypto.createDecipheriv, 'function');
  assert.equal(typeof nodeCrypto.createCipheriv, 'function');
  assert.equal(typeof globalThis.crypto?.createDecipheriv, 'undefined');
});

test('本次 SDK producer 经正式 writer 刷新旧 Assets 身份并继续拒绝资产漂移', async () => {
  const outputLayout = currentUnitDeliveryLayout();
  const generated = outputLayout.paths.generated;
  const sourceRoot = resolve(generated, 'ts/numeric');
  const wasmRoot = resolve(generated, 'wasm/numeric');
  const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot });
  const resolverOptions = { packageRoot: sourceRoot,
    bindings: [{ id: 'wasm:numeric', moduleName: 'numeric', format: 'wasm', entry: 'numeric.wasm' }],
    wasmAssetSource: { sourceRoot: repoRoot, generatedRoot: generated, packagePlan } };
  for (const suffix of ['js', 'wasm']) cpSync(resolve(wasmRoot, `numeric.${suffix}`),
    resolve(sourceRoot, `numeric.${suffix === 'js' ? 'wasm.js' : suffix}`));
  writePackageApiCatalog({ ...resolverOptions, surfaceKind: 'package', wasmAssets: true,
    emitContexts: [{ moduleName: 'numeric', sdkSurface: 'Numeric', publicOwnerModels: [], foundationSymbols: [] }] });
  const assetsPath = resolve(sourceRoot, 'Assets.js');
  const assets = async (tag) => (await import(`${pathToFileURL(assetsPath).href}?${tag}`)).resolveWasmAsset('numeric');
  const oldIdentity = (await assets('old')).assetIdentity;
  const metadataPath = resolve(sourceRoot, 'package.json');
  const metadata = readJson(metadataPath);
  delete metadata.exports['./assets'];
  writeFileSync(metadataPath, `${JSON.stringify(metadata)}\n`);
  // 改变 receipt 输入，保留合成 WASM 字节。
  const exportsPath = resolve(wasmRoot, 'exports.cmake');
  writeFileSync(exportsPath, `${readFileSync(exportsPath, 'utf8')}\n# 本轮包身份回归输入\n`);
  const { receipt } = writeWasmArtifactReceipt('numeric', repoRoot, { generatedRoot: generated });
  assert.notEqual(receipt.inputDigest, oldIdentity.inputDigest);
  const request = { repoRoot, outputLayout, moduleName: 'numeric' };
  let producerMetadata;
  const produce = () => runWasmSdkBuildSession({ repoRoot, outputLayout, buildModule: 'numeric',
    moduleNames: ['numeric'], runCommand() {
      compileTypeScriptSdkPackage({ root: repoRoot, sourceRoot, outputRoot: sourceRoot, generatedRoot: generated });
      producerMetadata = readFileSync(metadataPath);
    } });
  const { session } = produce();
  const refreshed = (await assets('refreshed')).assetIdentity;
  assert.deepEqual(refreshed, { ...oldIdentity, inputDigest: receipt.inputDigest });
  assert.ok(readFileSync(metadataPath).equals(producerMetadata));
  const tempRoot = resolve(tempDir, 'refreshed-assets-delivery');
  const delivery = await prepareWasmSdkDelivery({ ...request, tempDir: tempRoot, manifest: {}, wasmSdkBuildSession: session });
  assert.deepEqual(readFileSync(resolve(delivery.sdkRoot, 'Assets.js')), readFileSync(assetsPath));
  const materializedTsRoot = resolve(tempRoot, 'materialized/modules/numeric/ts');
  writeFileSync(resolve(materializedTsRoot, 'dist/Assets.js'), 'export const tampered = true;\n');
  assert.throws(() => stageBuiltWasmSdk(session, { ...request, materializedTsRoot,
    outputRoot: resolve(tempDir, 'tampered-assets-output') }), /物化 SDK.*字节不一致/u);
  const wasmPath = resolve(wasmRoot, 'numeric.wasm');
  const wasmBytes = readFileSync(wasmPath);
  writeFileSync(wasmPath, Buffer.concat([wasmBytes, Buffer.from([0])]));
  assert.throws(produce, /WASM 产物陈旧/u, '真实 WASM 漂移不能靠重发 Assets 掩盖');
  assert.ok(readFileSync(metadataPath).equals(producerMetadata));
  writeWasmArtifactReceipt('numeric', repoRoot, { generatedRoot: generated });
  assert.throws(produce, /WASM 包复制字节与原 receipt 不一致/u, '镜像旧 WASM 仍须拒绝');
  assert.ok(readFileSync(metadataPath).equals(producerMetadata));
  writeFileSync(wasmPath, wasmBytes);
  writeWasmArtifactReceipt('numeric', repoRoot, { generatedRoot: generated });
  metadata.version = '0.0.0';
  writeFileSync(metadataPath, `${JSON.stringify(metadata)}\n`);
  assert.throws(produce, /WASM 包计划.*版本不一致/u);
  assert.ok(readFileSync(metadataPath).equals(producerMetadata));
});

test('本次 SDK producer 依正式组合 binding 保留完整包单元并拒绝集合缩减', async () => {
  const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot });
  const units = readJson(resolve(repoRoot, 'ofsl/registry/modules.json')).sdkCompositions.ofstd.contractUnits;
  const fixture = sdkBuildFixture('composition-assets', ['foundation']);
  fixture.emit();
  const generated = fixture.outputLayout.paths.generated;
  const packageRoot = resolve(generated, 'ts/foundation');
  const metadataPath = resolve(packageRoot, 'package.json');
  const metadata = readJson(metadataPath);
  const bindings = units.map((unit) => ({ id: `wasm:${unit}`, moduleName: unit, format: 'wasm',
    entry: unit === 'foundation' ? 'foundation.wasm' : `units/${unit}/${unit}.wasm` }));
  const write = (path, bytes) => { mkdirSync(resolve(path, '..'), { recursive: true }); writeFileSync(path, bytes); };
  for (const binding of bindings) {
    const binaryUnit = resolveModuleBinaryUnit(binding.moduleName, { rootDir: repoRoot });
    const unitWasmRoot = resolve(generated, 'wasm', binding.moduleName);
    const wasmRoot = resolve(generated, 'wasm', binaryUnit);
    // 仅验证包资产身份及 binding；空载体不证明真实 Core。
    write(resolve(wasmRoot, `${binaryUnit}.wasm`), Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
    write(resolve(wasmRoot, `${binaryUnit}.js`), 'export default () => {};\n');
    write(resolve(unitWasmRoot, 'exports.cmake'), '# 组合资产隔离夹具\n');
    writeWasmArtifactReceipt(binding.moduleName, repoRoot, { generatedRoot: generated });
    write(resolve(packageRoot, binding.entry), readFileSync(resolve(wasmRoot, `${binaryUnit}.wasm`)));
    write(resolve(packageRoot, `${binding.entry}.js`), readFileSync(resolve(wasmRoot, `${binaryUnit}.js`)));
  }
  metadata.name = '@openfsn/ofstd';
  metadata.version = findOfslPackage(packagePlan, metadata.name).version;
  metadata.exports['./api'] = './docs/api/base.api.json';
  metadata.files = [...bindings.flatMap((binding) => [binding.entry, `${binding.entry}.js`]), 'docs/api'];
  write(metadataPath, `${JSON.stringify(metadata)}\n`);
  writePackageApiCatalog({ packageRoot, surfaceKind: 'package', bindings,
    emitContexts: units.map((moduleName) => ({ moduleName, sdkSurface: fixture.surface(moduleName),
      publicOwnerModels: [], foundationSymbols: [] })), wasmAssets: true,
    wasmAssetSource: { sourceRoot: repoRoot, generatedRoot: generated, packagePlan } });
  const produce = () => runWasmSdkBuildSession({ repoRoot, outputLayout: fixture.outputLayout,
    buildModule: 'ofstd', moduleNames: ['foundation'], runCommand() { fixture.emit(); } });
  produce();
  const { resolveWasmAsset } = await import(pathToFileURL(resolve(packageRoot, 'Assets.js')).href);
  for (const binding of bindings) {
    const asset = resolveWasmAsset(binding.moduleName);
    assert.equal(asset.assetIdentity.unit, binding.moduleName);
    assert.equal(asset.assetIdentity.packageName, '@openfsn/ofstd');
    assert.equal(asset.wasmUrl.href, pathToFileURL(resolve(packageRoot, binding.entry)).href);
  }
  const apiPath = resolve(packageRoot, 'docs/api/base.api.json');
  const catalog = readJson(apiPath);
  catalog.bindings.pop();
  write(apiPath, `${JSON.stringify(catalog)}\n`);
  assert.throws(produce, /binding 与包计划单元集合不一致/u);
});

test('本次 SDK producer 成功来源消费物化 JS，保留公共 import 与独立 Runtime', async () => {
  const fixture = sdkBuildFixture('success');
  const calls = [];
  const { session } = runWasmSdkBuildSession({ repoRoot, outputLayout: fixture.outputLayout, buildModule: 'ofstd',
    moduleNames: fixture.moduleNames, runCommand(args) { calls.push(args); fixture.emit(); return 'built'; } });
  assert.deepEqual(calls[0].slice(0, 3), ['scripts/sdk/build-sdk.mjs', '--module', 'ofstd']);
  for (const moduleName of ['numeric', 'synchronization']) {
    const staged = fixture.materialize(moduleName);
    const result = stageBuiltWasmSdk(session, { repoRoot, outputLayout: fixture.outputLayout,
      moduleName, ...staged });
    assert.ok(result.artifactPlan.ownerParts.length > 0);
    const imported = await import(pathToFileURL(resolve(staged.outputRoot, `${fixture.surface(moduleName)}.js`)).href);
    assert.equal(typeof imported[`${fixture.surface(moduleName)}Owner`], 'function');
    const ownerPath = `owners/${fixture.surface(moduleName)}Owner.js`;
    assert.deepEqual(readFileSync(resolve(staged.outputRoot, ownerPath)),
      readFileSync(resolve(staged.materializedTsRoot, 'dist', ownerPath)));
    assert.equal(existsSync(resolve(staged.outputRoot, 'node_modules/@openfsn/ofsl-runtime/dist/moduleLoading.js')), true);
    assert.equal(existsSync(resolve(staged.outputRoot, `${moduleName}.wasm.js`)), true);
    assert.equal(existsSync(resolve(staged.outputRoot, `${moduleName}.wasm`)), true);
  }
});

test('本次 SDK producer 失败不签发来源，伪造来源与错误输出根均拒绝', () => {
  const fixture = sdkBuildFixture('failed');
  assert.throws(() => runWasmSdkBuildSession({ repoRoot, outputLayout: fixture.outputLayout, buildModule: 'ofstd',
    moduleNames: fixture.moduleNames, runCommand() { throw new Error('正式编译失败'); } }), /正式编译失败/u);
  const request = { repoRoot, outputLayout: fixture.outputLayout, moduleName: 'numeric' };
  assert.throws(() => assertWasmSdkBuildSession({}, request), /缺少本次正式 producer 成功来源/u);
  fixture.emit();
  const { session } = runWasmSdkBuildSession({ ...request, buildModule: 'ofstd', moduleNames: fixture.moduleNames, runCommand() {} });
  assert.equal(assertWasmSdkBuildSession(session, request), undefined, '来源校验不得暴露内部可变 snapshot');
  assert.equal(Object.isFrozen(session), true);
  assert.deepEqual(Object.getOwnPropertyNames(session), []);
  assert.throws(() => assertWasmSdkBuildSession(session, { ...request, moduleName: 'crypto_primitives' }), /未构建 unit/u);
  assert.throws(() => assertWasmSdkBuildSession(session, { ...request,
    outputLayout: { paths: { ...fixture.outputLayout.paths, candidateId: 'other' } } }), /输出绑定不一致/u);
});

test('本次 SDK producer 拒绝物化 WASM 字节冲突并保留既有隔离输出', () => {
  const fixture = sdkBuildFixture('wasm-overlap', ['filesystem_io']);
  const { session } = runWasmSdkBuildSession({ repoRoot, outputLayout: fixture.outputLayout,
    buildModule: 'filesystem_io', moduleNames: fixture.moduleNames, runCommand() { fixture.emit(); } });
  const staged = fixture.materialize('filesystem_io');
  const request = { repoRoot, outputLayout: fixture.outputLayout, moduleName: 'filesystem_io', ...staged };
  const binaryUnit = resolveModuleBinaryUnit('filesystem_io', { rootDir: repoRoot });
  const wasmPath = resolve(staged.materializedTsRoot, 'dist', `${binaryUnit}.wasm`);
  const original = readFileSync(wasmPath);
  writeFileSync(wasmPath, Buffer.concat([original, Buffer.from([0])]));
  assert.throws(() => stageBuiltWasmSdk(session, request), /物化 SDK.*字节不一致/u);
  assert.equal(existsSync(staged.outputRoot), false, '冲突必须在复制前拒绝');
  writeFileSync(wasmPath, original);
  mkdirSync(staged.outputRoot, { recursive: true });
  const existing = resolve(staged.outputRoot, `${binaryUnit}.wasm`);
  writeFileSync(existing, '既有隔离文件');
  const existingBytes = readFileSync(existing);
  assert.throws(() => stageBuiltWasmSdk(session, request), /拒绝覆盖既有非空/u);
  assert.deepEqual(readFileSync(existing), existingBytes, '拒绝后既有字节必须保持');
});

test('本次 SDK producer 按 registry 显式选择模块，拒绝缺失、未知及跨组合选择', () => {
  const fixture = sdkBuildFixture('explicit-module', ['filesystem_io']);
  const options = { repoRoot, outputLayout: fixture.outputLayout, moduleNames: fixture.moduleNames };
  let builds = 0;
  const runCommand = (args) => { builds += 1;
    assert.deepEqual(args.slice(0, 3), ['scripts/sdk/build-sdk.mjs', '--module', 'filesystem_io']); fixture.emit(); };
  for (const buildModule of [undefined, '', 'unknown', 'ofstd']) {
    assert.throws(() => runWasmSdkBuildSession({ ...options, buildModule, runCommand }),
      /显式选择|unknown module|未选择 unit/u);
  }
  assert.equal(builds, 0, '不合法选择不得启动 producer');
  const { session } = runWasmSdkBuildSession({ ...options, buildModule: 'filesystem_io', runCommand });
  assert.equal(builds, 1);
  assertWasmSdkBuildSession(session, { ...options, moduleName: 'filesystem_io' });
  assert.throws(() => assertWasmSdkBuildSession(session, { ...options, moduleName: 'numeric' }), /未构建 unit/u);
});

test('本次模块 SDK producer 继续拒绝 source、IDL、Runtime、WASM 漂移及缺失', () => {
  const sourceRoot = resolve(tempDir, 'isolated-source');
  for (const path of ['openfsn.package.json', 'package.json', 'ofsl/registry', 'ofsl/idl/filesystem_io',
    'packages/ofsl-runtime/package.json', 'packages/ofsl-runtime/dist']) {
    const target = resolve(sourceRoot, path);
    mkdirSync(resolve(target, '..'), { recursive: true });
    cpSync(resolve(repoRoot, path), target, { recursive: true, force: false, errorOnExist: true });
  }
  const fixture = sdkBuildFixture('module-drift', ['filesystem_io']);
  const { session } = runWasmSdkBuildSession({ repoRoot: sourceRoot, outputLayout: fixture.outputLayout,
    buildModule: 'filesystem_io', moduleNames: fixture.moduleNames, runCommand() { fixture.emit(); } });
  const request = { repoRoot: sourceRoot, outputLayout: fixture.outputLayout, moduleName: 'filesystem_io' };
  assert.throws(() => assertWasmSdkBuildSession(session, { ...request, repoRoot }), /sourceRoot 不一致/u);
  const binaryUnit = resolveModuleBinaryUnit('filesystem_io', { rootDir: sourceRoot });
  const wasm = resolve(fixture.outputLayout.paths.generated, 'wasm', binaryUnit, `${binaryUnit}.wasm`);
  for (const path of [resolve(sourceRoot, 'ofsl/idl/filesystem_io/filesystem_io.json'),
    resolve(sourceRoot, 'packages/ofsl-runtime/dist/index.js'), wasm]) {
    const bytes = readFileSync(path);
    try {
      writeFileSync(path, Buffer.concat([bytes, Buffer.from('\n')]));
      assert.throws(() => assertWasmSdkBuildSession(session, request), /字节漂移/u);
    } finally { writeFileSync(path, bytes); }
  }
  const bytes = readFileSync(wasm);
  try { rmSync(wasm); assert.throws(() => assertWasmSdkBuildSession(session, request), /ENOENT/u); }
  finally { writeFileSync(wasm, bytes); }
});

test('本次 SDK producer 交给唯一 delivery 时零重复 compile，无来源仍执行原 compile', async () => {
  if (typeof mock.module !== 'function') {
    const child = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--test',
      '--test-name-pattern=本次 SDK producer 交给唯一 delivery 时零重复 compile', fileURLToPath(import.meta.url)], {
      cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 30_000,
    });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    return;
  }
  const fixture = sdkBuildFixture('delivery');
  const { session } = runWasmSdkBuildSession({ repoRoot, outputLayout: fixture.outputLayout, buildModule: 'ofstd',
    moduleNames: fixture.moduleNames, runCommand() { fixture.emit(); } });
  const materializations = [];
  const materializer = mock.module(new URL('../../scripts/sdk/materialize-delivery.mjs', import.meta.url).href, {
    namedExports: { async runMaterialize(options) {
      materializations.push(options);
      assert.equal(options.deliverySurface, 'wasm-ts', '唯一 delivery 必须明确请求临时消费投影');
      assert.equal(options.skipBuild, true);
      assert.equal(options.releaseVersion, undefined);
      fixture.materialize(options.moduleNames[0], resolve(options.deliveryRoot, 'modules', options.moduleNames[0], 'ts'));
    } },
  });
  try {
    const delivery = await import(new URL('./wasm-sdk-delivery.mjs?build-session-delivery', import.meta.url).href);
    let compilations = 0;
    const stop = new Error('无来源须执行原完整编译');
    const options = { repoRoot, moduleName: 'numeric', manifest: {}, outputLayout: fixture.outputLayout,
      compile() { compilations += 1; throw stop; } };
    const prepared = await delivery.prepareWasmSdkDelivery({ ...options, wasmSdkBuildSession: session,
      tempDir: resolve(tempDir, 'session-delivery') });
    assert.equal(compilations, 0);
    const imported = await import(pathToFileURL(prepared.modulePath).href);
    assert.equal(typeof imported.NumericOwner, 'function');
    await assert.rejects(delivery.prepareWasmSdkDelivery({ ...options,
      tempDir: resolve(tempDir, 'unprepared-delivery') }), (error) => error === stop);
    assert.equal(compilations, 1);
    await delivery.prepareWasmSdkDelivery({ ...options, wasmSdkBuildSession: session,
      tempDir: resolve(tempDir, 'session-delivery-again') });
    assert.equal(materializations.length, 3, '每次 prepare 都必须 fresh 调用同一 materializer');
  } finally { materializer.restore(); }
});

test('本次 SDK producer 拒绝源码、配置、Runtime、JS 漂移和产物缺失', () => {
  const fixture = sdkBuildFixture('drift');
  const { session } = runWasmSdkBuildSession({ repoRoot, outputLayout: fixture.outputLayout, buildModule: 'ofstd',
    moduleNames: fixture.moduleNames, runCommand() { fixture.emit(); } });
  const request = { repoRoot, outputLayout: fixture.outputLayout, moduleName: 'synchronization' };
  for (const path of ['ts/synchronization/Synchronization.ts', 'ts/synchronization/tsconfig.json',
    'ts/synchronization/owners/SynchronizationOwner.js']) {
    const target = resolve(fixture.outputLayout.paths.generated, path);
    const original = readFileSync(target);
    try { writeFileSync(target, Buffer.concat([original, Buffer.from('\n')]));
      assert.throws(() => assertWasmSdkBuildSession(session, request), /字节漂移/u);
    } finally { writeFileSync(target, original); }
  }
  const unrelated = resolve(fixture.outputLayout.paths.generated, 'ts/memory_buffer/MemoryBuffer.ts');
  const unrelatedBytes = readFileSync(unrelated);
  try { writeFileSync(unrelated, Buffer.concat([unrelatedBytes, Buffer.from('\n')]));
    assert.doesNotThrow(() => assertWasmSdkBuildSession(session, request));
  } finally { writeFileSync(unrelated, unrelatedBytes); }
  const missing = resolve(fixture.outputLayout.paths.generated, 'ts/synchronization/Synchronization.d.ts');
  const original = readFileSync(missing);
  try { rmSync(missing); assert.throws(() => assertWasmSdkBuildSession(session, request), /集合漂移/u); }
  finally { writeFileSync(missing, original); }
  const staged = fixture.materialize('numeric');
  writeFileSync(resolve(staged.materializedTsRoot, 'dist/owners/NumericOwner.js'), 'export const fake = true;\n');
  assert.throws(() => stageBuiltWasmSdk(session, { ...request, moduleName: 'numeric', ...staged }), /物化 SDK.*字节不一致/u);
  const runtime = fixture.materialize('memory_buffer');
  writeFileSync(resolve(runtime.materializedTsRoot, 'runtime/dist/moduleLoading.js'), 'export const fake = true;\n');
  assert.throws(() => stageBuiltWasmSdk(session, { ...request, moduleName: 'memory_buffer', ...runtime }), /物化 Runtime.*字节不一致/u);
  const linked = fixture.materialize('synchronization');
  const ownerDirectory = resolve(linked.materializedTsRoot, 'dist/owners');
  rmSync(ownerDirectory, { recursive: true });
  symlinkSync(resolve(fixture.outputLayout.paths.generated, 'ts/synchronization/owners'), ownerDirectory,
    process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => stageBuiltWasmSdk(session, { ...request, ...linked }), /link\/reparse/u);
});
