// 验证当前 v1 C API 的 WASM 投影，并复用唯一 SDK 物化入口准备隔离 consumer。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { buildWasm } from '../../scripts/wasm/build-module-wasm.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { prepareWasmSdkDelivery } from '../framework/wasm-sdk-delivery.mjs';
import { runModuleMatrix } from '../framework/matrix-runner.mjs';
import { ACTIVE_PROFILES } from '../migration/v2/inventoryModel.mjs';
import { OLD_SURFACE_EXPECTED, summarizeOldSurfaceEvidence } from '../migration/v2/oldSurfaceNegativeModel.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../framework/ofslRunnerLayout.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const runOnly = process.argv.includes('--run-only') || process.env.OPENFSN_REUSE_VALIDATED_BUILD === '1';
const layout = resolveRunnerLayout({ sourceRoot: repoRoot, defaultOutputTarget: 'web' });
const layoutArgs = runnerLayoutArguments(layout.paths);
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'crypto-wasm'], 'sdk-consumer');
const WASM_BUILD_TIMEOUT_MS = 360_000;
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const ABC_SHA256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const WASM_INPUT_CHECK = "  timing.run('check', () => verifyGeneratedModuleInputs({ moduleNames, sdkDependencyModules, layout }, runNodeStep));\n";

after(() => cleanupRepoTempDir(repoRoot, tempDir));

// coverage 复用原矩阵全部正确性向量；只跑 WASM，源码由矩阵 owner 保留至 c8 报告完成。
if (process.env.OFSL_COVERAGE_TEMP_ROOT?.trim()) {
  await runModuleMatrix(resolve(repoRoot, 'tests/modules/crypto'), { argv: ['--adapter=wasm', ...layoutArgs] });
}

test('crypto_primitives 与 crypto_stream WASM 交付当前 C API，并调用 SHA256 与 HashStream 增量资源', async () => {
  if (!runOnly) {
    runNode(['scripts/wasm/build-module-wasm.mjs', '--modules', 'crypto_primitives,crypto_symmetric,crypto_asymmetric,crypto_stream', ...layoutArgs]);
    runNode(['scripts/sdk/build-sdk.mjs', '--module', 'crypto_primitives', ...layoutArgs]);
    runNode(['scripts/sdk/build-sdk.mjs', '--module', 'crypto_stream', ...layoutArgs]);
  }

  const cryptoWasmEntry = resolve(layout.paths.generated, 'wasm/ofsl_crypto/ofsl_crypto.js');
  const cryptoWasmBin = resolve(layout.paths.generated, 'wasm/ofsl_crypto/ofsl_crypto.wasm');
  assert.equal(existsSync(cryptoWasmEntry), true, `WASM entrypoint 缺失：${cryptoWasmEntry}`);
  assert.equal(existsSync(cryptoWasmBin), true, `WASM binary 缺失：${cryptoWasmBin}`);
  assertWasmCmakeIntegration();

  const primManifest = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/crypto_primitives/matrix.manifest.json'), 'utf8'));
  const streamManifest = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/crypto_stream/matrix.manifest.json'), 'utf8'));
  assert.equal('wasmSdkDelivery' in primManifest, false, 'crypto_primitives matrix 不得携带第二条 WASM SDK 路由');
  assert.equal('wasmSdkDelivery' in streamManifest, false, 'crypto_stream matrix 不得携带第二条 WASM SDK 路由');
  const primTempDir = resolve(tempDir, 'crypto_primitives');
  const streamTempDir = resolve(tempDir, 'crypto_stream');
  mkdirSync(primTempDir, { recursive: true });
  mkdirSync(streamTempDir, { recursive: true });
  const primDelivery = await prepareWasmSdkDelivery({ repoRoot, tempDir: primTempDir, moduleName: 'crypto_primitives', manifest: primManifest, outputLayout: layout });
  const streamDelivery = await prepareWasmSdkDelivery({ repoRoot, tempDir: streamTempDir, moduleName: 'crypto_stream', manifest: streamManifest, outputLayout: layout });
  assert.equal(primDelivery.lane, 'current-v1');
  assert.equal(streamDelivery.lane, 'current-v1');
  assertNoCheckoutLeak(primDelivery.sdkRoot);
  assertNoCheckoutLeak(streamDelivery.sdkRoot);

  const primSdk = await import(pathToFileURL(primDelivery.modulePath).href);
  const streamSdk = await import(pathToFileURL(streamDelivery.modulePath).href);
  assert.equal('Crypto' in primSdk, false, 'canonical owner barrel 不得回导出历史 facade');
  const owner = primSdk.SHA256;
  const runtimePath = resolve(primDelivery.sdkRoot, 'node_modules/@openfsn/ofsl-runtime/dist/index.js');
  const runtime = await import(pathToFileURL(runtimePath).href);
  const streamRuntimePath = resolve(streamDelivery.sdkRoot, 'node_modules/@openfsn/ofsl-runtime/dist/index.js');
  const streamRuntime = await import(pathToFileURL(streamRuntimePath).href);
  assert.equal(typeof owner?.digest, 'function');
  assert.equal(typeof streamSdk.HashStream?.create, 'function', 'fresh SDK 必须公开 HashStream 增量资源');
  const primModuleUrl = pathToFileURL(primDelivery.wasmEntrypoint);
  const streamModuleUrl = pathToFileURL(streamDelivery.wasmEntrypoint);
  runtime.configureOfslRuntime({ moduleUrls: { crypto_primitives: primModuleUrl } });
  streamRuntime.configureOfslRuntime({ moduleUrls: { crypto_stream: streamModuleUrl } });
  const primWasm = await runtime.loadOfslWasm('crypto_primitives', { binaryUnit: 'ofsl_crypto', moduleUrl: primModuleUrl });
  const streamWasm = await streamRuntime.loadOfslWasm('crypto_stream', { binaryUnit: 'ofsl_crypto', moduleUrl: streamModuleUrl });
  const auth = await primWasm.createContext(['crypto_primitives.sha256']);
  const streamAuth = await streamWasm.createContext(['crypto_stream.stream']);
  assert.equal(auth.wasm, primWasm, 'SHA256 context 必须属于 fresh package 加载的同一 WASM 实例');
  try {
    assert.equal(toHex(await owner.digest(auth, new Uint8Array())), EMPTY_SHA256, 'SHA-256 空输入向量');
    assert.equal(toHex(await owner.digest(auth, new TextEncoder().encode('abc'))), ABC_SHA256, 'SHA-256 abc 向量');
    await assertHashStreamSdk(streamSdk.HashStream, streamWasm, streamAuth);
    const abandoned = [];
    for (let index = 0; index < 1024; index += 1) abandoned.push(await streamSdk.HashStream.create(streamAuth, 'SHA-256', 0));
    await streamWasm.teardown();
    await assert.rejects(() => abandoned[0].update(streamAuth, new Uint8Array()), { code: -4 }, 'teardown 后旧 SDK wrapper 在本地失效');
    const reopened = await streamRuntime.loadOfslWasm('crypto_stream', { binaryUnit: 'ofsl_crypto', moduleUrl: streamModuleUrl });
    assert.notEqual(reopened, streamWasm, 'teardown 后加载必须取得新的 WASM 实例');
    const reopenedAuth = await reopened.createContext(['crypto_stream.stream']);
    try {
      const fresh = [];
      for (let index = 0; index < 1024; index += 1) fresh.push(await streamSdk.HashStream.create(reopenedAuth, 'SHA-256', 0));
      await assert.rejects(() => streamSdk.HashStream.create(reopenedAuth, 'SHA-256', 0), { code: -6 }, '新实例仍保持1024配额');
      await fresh[0].update(reopenedAuth, new TextEncoder().encode('abc'));
      assert.equal(toHex(await fresh[0].digest(reopenedAuth)), ABC_SHA256, '新实例继续复用真实 Core 标准向量');
    } finally {
      await reopenedAuth.destroy();
      await reopened.teardown();
    }
  } finally {
    await auth.destroy();
    await streamAuth.destroy().catch(() => {});
    primWasm.mem.releaseAll();
    streamWasm.mem.releaseAll();
  }

  await assertRuntimeExports(cryptoWasmEntry, runtime.sharedRuntimeSymbols ?? [
    'ofsn_alloc', 'ofsn_free', 'ofsn_status_message_get', 'ofsn_status_name_get',
    'ofsn_random_fill', 'ofsn_version_get', 'ofsn_capability_query',
  ]);
  assertCurrentCAbiProjection(layout.paths.generated);
  assertNoOldSurface();
});

async function assertHashStreamSdk(HashStream, wasm, auth) {
  const encoder = new TextEncoder();
  const binary = Uint8Array.from({ length: 256 }, (_, index) => index);
  const millionChunk = new Uint8Array(1000).fill(97);
  const vectors = [
    { name: '空输入', chunks: [new Uint8Array()], expected: EMPTY_SHA256 },
    { name: 'abc 分块和空块', chunks: [encoder.encode('a'), new Uint8Array(), encoder.encode('bc')], expected: ABC_SHA256 },
    {
      name: '含零字节的完整二进制范围',
      chunks: [binary.subarray(0, 17), binary.subarray(17)],
      expected: '40aff2e9d2d8922e47afd4648e6967497158785fbd1da870e7110266bf944880',
    },
    {
      name: '百万 a 标准向量',
      chunks: Array(1000).fill(millionChunk),
      expected: 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
    },
  ];
  const active = new Set();
  try {
    for (const vector of vectors) {
      const state = await HashStream.create(auth, 'SHA-256', 0);
      active.add(state);
      assert.equal(typeof state.destroy, 'undefined', '公开 SDK 不得增加 destroy 方法');
      assert.equal(typeof state.dispose, 'function', 'HashStream 必须公开 dispose 方法');
      for (const chunk of vector.chunks) await state.update(auth, chunk);
      const actual = toHex(await state.digest(auth));
      assert.equal(actual, vector.expected, `增量 SHA-256 ${vector.name}`);
      await assert.rejects(() => state.digest(auth), { code: -30004 }, `${vector.name} 摘要成功后拒绝再次 digest`);
      await assert.rejects(() => state.update(auth, new Uint8Array()), { code: -30004 }, `${vector.name} 终态拒绝空 update`);
      await assert.rejects(() => state.update(auth, encoder.encode('x')), { code: -30004 }, `${vector.name} 终态拒绝非空 update`);
      await state.dispose();
      active.delete(state);
    }

    const retryable = await HashStream.create(auth, 'SHA-256', 0);
    active.add(retryable);
    await retryable.update(auth, encoder.encode('a'));
    await assert.rejects(() => retryable.update(auth, null), TypeError, '非法传输参数必须在算法调用前拒绝');
    await retryable.update(auth, encoder.encode('bc'));
    const retryDigest = toHex(await retryable.digest(auth));
    await retryable.dispose();
    active.delete(retryable);
    assert.equal(retryDigest, ABC_SHA256, '传输预拒绝不得破坏既有增量状态');

    const full = [];
    for (let index = 0; index < 1024; index += 1) {
      const state = await HashStream.create(auth, 'SHA-256', 0);
      active.add(state);
      full.push(state);
    }
    await assert.rejects(() => HashStream.create(auth, 'SHA-256', 0), { code: -6 }, '第 1025 个活动资源必须拒绝');
    const finished = full.shift();
    await finished.dispose();
    active.delete(finished);
    const replacement = await HashStream.create(auth, 'SHA-256', 0);
    active.add(replacement);
    full.push(replacement);
    await assert.rejects(() => finished.update(auth, encoder.encode('x')), { code: -4 }, '槽位复用不得复活旧资源');
    await assert.rejects(() => HashStream.create(auth, 'SHA-256', 0), { code: -6 }, 'dispose 只释放当前资源占用的一个配额');
    for (const state of full) {
      const actual = toHex(await state.digest(auth));
      assert.equal(actual, EMPTY_SHA256, '所有活动资源均可独立完成摘要');
      await state.dispose();
      active.delete(state);
    }
  } finally {
    for (const state of active) await state.dispose().catch(() => {});
  }
}

test('WASM 构建布局必须校验当前 Generator 输入并绑定成功回执', () => {
  const script = readFileSync(new URL('../../scripts/wasm/build-module-wasm.mjs', import.meta.url), 'utf8');
  assertWasmBuilderContract(script);

  const regressions = [
    {
      name: '移除 Generator --check',
      script: script.replace(
        "'scripts/generator/generate-from-idl.mjs', '--check',",
        "'scripts/generator/generate-from-idl.mjs',",
      ),
      message: /必须保留严格 --check/u,
    },
    {
      name: '生成计划忽略 SDK 依赖 unit',
      script: script.replace(
        '[...new Set([...sdkDependencyModules, ...moduleNames])]',
        '[...new Set([...moduleNames])]',
      ),
      message: /SDK 依赖和请求 unit/u,
    },
    {
      name: '输入校验调用缺少当前 layout 参数',
      script: script.replace(
        'verifyGeneratedModuleInputs({ moduleNames, sdkDependencyModules, layout }, runNodeStep)',
        'verifyGeneratedModuleInputs({ moduleNames, sdkDependencyModules }, runNodeStep)',
      ),
      message: /请求 modules、SDK 依赖和当前 layout 一次传入/u,
    },
    {
      name: '移除当前输出根',
      script: script.replace("    '--out-dir', layout.paths.outputBaseRoot,\n", ''),
      message: /layout\.paths\.outputBaseRoot/u,
    },
    {
      name: '候选布局丢失 candidateId',
      script: script.replace(
        "    ...(layout.paths.candidateId ? ['--candidate-id', layout.paths.candidateId] : []),\n",
        '',
      ),
      message: /layout\.paths\.candidateId/u,
    },
    {
      name: '将输入校验移到 CMake 配置之后',
      script: moveWasmInputCheckAfterConfigure(script),
      message: /CMake 配置前/u,
    },
    {
      name: '保留后置配置仍不能掩盖校验前的 CMake 调用',
      script: duplicateWasmConfigurationBeforeInputCheck(script),
      message: /第一次 CMake 配置前/u,
    },
    {
      name: '成功回执指向错误的 generated root',
      script: script.replace(
        /(writeWasmArtifactReceipt\(binaryUnit, root, \{\s*generatedRoot:\s*)layout\.paths\.generated/u,
        (_, prefix) => `${prefix}layout.paths.outputBaseRoot`,
      ),
      message: /回执必须绑定 layout\.paths\.generated/u,
    },
    {
      name: 'main 注入执行器不再默认使用 runNode',
      script: script.replace('  runNodeStep = runNode,', '  runNodeStep = () => {},'),
      message: /main 的注入执行器必须默认使用既有 runNode/u,
    },
    {
      name: '输入校验执行器不再默认使用 runNode',
      script: script.replace(
        'function verifyGeneratedModuleInputs(options, runNodeStep = runNode)',
        'function verifyGeneratedModuleInputs(options, runNodeStep = () => {})',
      ),
      message: /批量校验已物化输入且执行器默认使用既有 runNode/u,
    },
    {
      name: '输入校验丢失注入执行器',
      script: script.replace(
        'verifyGeneratedModuleInputs({ moduleNames, sdkDependencyModules, layout }, runNodeStep)',
        'verifyGeneratedModuleInputs({ moduleNames, sdkDependencyModules, layout }, runNode)',
      ),
      message: /注入执行器必须传入同步 timing 校验闭包/u,
    },
    {
      name: '跳过严格 Generator 输入校验',
      script: script.replace(
        "  runNodeStep(planWasmGeneratorCheck(options), 'verify generated WASM inputs');\n",
        '',
      ),
      message: /通过注入执行器调用既有 planner 一次执行严格 Generator check/u,
    },
    {
      name: '重复执行严格 Generator 输入校验',
      script: script.replace(
        "  runNodeStep(planWasmGeneratorCheck(options), 'verify generated WASM inputs');\n",
        "  runNodeStep(planWasmGeneratorCheck(options), 'verify generated WASM inputs');\n".repeat(2),
      ),
      message: /注入执行器和 planner 各调用一次/u,
    },
    {
      name: 'timing 校验闭包不再同步调用输入校验',
      script: script.replace("timing.run('check', () => verifyGeneratedModuleInputs(",
        "timing.run('check', async () => verifyGeneratedModuleInputs("),
      message: /注入执行器必须传入同步 timing 校验闭包/u,
    },
  ];
  for (const regression of regressions) {
    assert.notEqual(regression.script, script, `${regression.name} 的文本替换必须命中目标源码`);
    assert.throws(() => assertWasmBuilderContract(regression.script), regression.message, regression.name);
  }
});

test('active14 C headers 只保留资源 handle，不公开模块 context handle', () => {
  const registry = loadModulesRegistry();
  const activeUnits = Object.values(ACTIVE_PROFILES).flat().sort((left, right) => left.localeCompare(right));
  const rows = [];
  for (const unit of activeUnits) {
    const profile = registry.modules?.[unit];
    assert.ok(profile, `active unit 缺少 modules registry：${unit}`);
    const idl = JSON.parse(readFileSync(insideRepo(profile.idl), 'utf8'));
    const failures = [];
    const context = buildEmitContext({
      idl,
      requestedModuleName: unit,
      sdkSurface: profile.sdkSurface,
      sdkTargetIds: profile.sdkTargets,
      deliveryProfile: 'test_fixture',
      coreBinding: profile.coreBinding ?? 'method_value',
    }, failures);
    assert.deepEqual(failures, [], `${unit} emit context 必须闭合`);
    if (profile.contractKind === 'foundation') {
      assert.equal(context.resourceModels.length, 0, 'Foundation 只提供共享 global ABI，不得伪造模块 handle');
      continue;
    }
    const header = readFileSync(insideRepo(`cpp/c_api/ofsn_${unit}.h`), 'utf8');
    const declaredResourceTypes = new Set(context.resourceModels.map((resource) => resource.cType));
    const declaredOperationTypes = new Set((context.operationModels ?? []).map((operation) => operation.handleType).filter(Boolean));
    const declaredHandleTypes = new Set([...declaredResourceTypes, ...declaredOperationTypes]);
    if (!declaredHandleTypes.has(`ofsn_${unit}_t`)) {
      assert.doesNotMatch(header, new RegExp(`\\bofsn_${unit}_t\\b`, 'u'),
        `${unit} header 不得公开模块 context handle`);
    }
    const headerHandleTypes = [...header.matchAll(/typedef\s+struct\s+\w+\s+(ofsn_\w+_t)\s*;/gu)].map((match) => match[1]);
    assert.deepEqual(
      [...headerHandleTypes].sort(),
      [...declaredHandleTypes].sort(),
      `${unit} header 只能公开 IDL 声明的资源/操作 handle，不得混入模块 context handle`,
    );
    for (const resource of context.resourceModels) {
      const declaration = `typedef struct ${resource.cTag} ${resource.cType};`;
      assert.equal(header.includes(declaration), true,
        `${unit}.${resource.name} 必须保留资源 handle：${resource.cType}`);
      rows.push({ unit, resource: resource.name, cType: resource.cType });
    }
  }
  assert.ok(rows.length > 0, 'active14 至少应有一个资源 handle');
  assert.equal(new Set(rows.map((row) => row.cType)).size, rows.length, 'active14 资源 handle 不得重复');
});

function runNode(args) {
  const result = spawnSync(process.execPath, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: WASM_BUILD_TIMEOUT_MS,
  });
  assert.equal(result.status, 0,
    [`node ${args.join(' ')}`, result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n'));
}

function insideRepo(path) {
  const resolved = resolve(repoRoot, path);
  assert.equal(resolved.startsWith(`${resolve(repoRoot)}\\`) || resolved.startsWith(`${resolve(repoRoot)}/`), true,
    `repo 相对路径越界：${path}`);
  return resolved;
}

async function assertRuntimeExports(wasmEntrypoint, symbols) {
  const factory = (await import(pathToFileURL(wasmEntrypoint).href)).default;
  assert.equal(typeof factory, 'function', 'WASM 必须提供 Emscripten module factory');
  const module = await factory();
  for (const symbol of symbols) assert.equal(typeof module[`_${symbol}`], 'function', `WASM 缺少 Runtime export：${symbol}`);
}

function assertCurrentCAbiProjection(generatedRoot) {
  const header = readFileSync(insideRepo('cpp/c_api/ofsn_crypto_primitives.h'), 'utf8');
  const exportsPath = resolve(generatedRoot, 'wasm/crypto_primitives/exports.cmake');
  const cppRoot = resolve(generatedRoot, 'cpp/crypto_primitives');
  const exportsList = readFileSync(insideRepo(exportsPath), 'utf8');
  const glue = readdirSync(insideRepo(cppRoot), { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^crypto_primitives_c_api(?:\.part-\d+)?\.cpp$/u.test(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => readFileSync(insideRepo(resolve(cppRoot, entry.name)), 'utf8'))
    .join('\n');
  for (const [label, text] of [['header', header], ['WASM exports', exportsList], ['C ABI glue', glue]]) {
    assert.match(text, /ofsn_sha256/u, `${label} 必须包含 canonical SHA-256 symbol`);
    assert.doesNotMatch(text, /ofsn_sha256_with_auth|ofsn_crypto_sha256/u, `${label} 不得保留旧 SHA symbol`);
  }
  assert.equal(exportsList.includes('_ofsn_sha256'), true, 'WASM exports 必须包含 canonical symbol');
  assert.doesNotMatch(glue, /OFSN_ERR_NOT_SUPPORTED/u, 'C ABI glue 不得保留 pending Core binding');
}

function assertNoOldSurface() {
  assert.equal(OLD_SURFACE_EXPECTED.length, 40, 'retired module surface 清单必须固定为 20 模块、40 路径');
  const evidence = summarizeOldSurfaceEvidence({ root: repoRoot });
  assert.equal(evidence.expectedCount, OLD_SURFACE_EXPECTED.length, 'retired module surface 清单计数漂移');
  assert.equal(evidence.count, 0, `active surface 仍包含 retired token：${evidence.paths.join(', ')}`);
  assert.deepEqual(evidence.paths, [], 'retired module surface 路径证据必须为空');
}

function assertNoCheckoutLeak(directory) {
  const checkout = resolve(repoRoot).replaceAll('\\', '/').toLowerCase();
  for (const path of collectDerivedSdkFiles(directory)) {
    const text = readFileSync(path, 'utf8').replaceAll('\\', '/').toLowerCase();
    assert.equal(text.includes(checkout), false, `fresh 临时 SDK 不得泄漏 checkout 路径：${path}`);
  }
}

function collectDerivedSdkFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...collectDerivedSdkFiles(path));
    else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.d.ts'))) files.push(path);
  }
  return files.sort();
}

function assertWasmCmakeIntegration() {
  const script = readFileSync(new URL('../../scripts/wasm/build-module-wasm.mjs', import.meta.url), 'utf8');
  const rootCmake = readFileSync(new URL('../../CMakeLists.txt', import.meta.url), 'utf8');
  const wasmModuleCmake = readFileSync(new URL('../../cmake/ofsl-wasm-module.cmake', import.meta.url), 'utf8');
  const cmake = readFileSync(new URL('../../cmake/wasm.cmake', import.meta.url), 'utf8');
  const exportsList = readFileSync(resolve(layout.paths.generated, 'wasm/crypto_primitives/exports.cmake'), 'utf8');

  for (const snippet of [
    "'-S', root", "'-B', wasmBuildDir", '`ofsl_${moduleName}_wasm`',
    '-DOFSL_TARGET_WASM=ON', 'WASM_BUILD_COMMAND_TIMEOUT_MS',
  ]) assert.equal(script.includes(snippet), true, `${snippet} 必须出现在 WASM build script`);
  assertWasmBuilderInvocation();
  assertWasmBuilderContract(script);
  for (const snippet of [
    'include("${OFSL_ROOT}/cmake/ofsl-module.cmake")',
    'ofsl_add_module("${OFSL_MODULE}" "${OFSL_SDK_SURFACE}")',
  ]) assert.equal(rootCmake.includes(snippet), true, `${snippet} 必须出现在根 CMakeLists.txt`);
  for (const snippet of [
    'include("${OFSL_GENERATED_OUTPUT_ROOT}/wasm/${_member}/exports.cmake")',
    'include("${OFSL_ROOT}/cmake/wasm.cmake")',
    'add_executable(${_wasm_target}',
  ]) assert.equal(wasmModuleCmake.includes(snippet), true, `${snippet} 必须出现在 WASM CMake module`);
  assert.match(wasmModuleCmake,
    /set\(_module_wasm_runtime_methods "HEAPU8,addFunction,removeFunction"\)[\s\S]*?ofsl_configure_wasm_target\(\s*\$\{_wasm_target\}\s+OFSL_\$\{_binary_unit_upper\}_WASM_EXPORTS\s+"\$\{_module_wasm_runtime_methods\}"\s*\)/u,
    'WASM 目标必须把基础 runtime methods 作为第三实参传入配置函数');
  assert.equal(exportsList.includes('set(OFSL_CRYPTO_PRIMITIVES_WASM_EXPORTS'), true, 'exports.cmake 必须定义 crypto_primitives exports');
  assert.match(cmake, /if\(ARGC GREATER 2\)\s+set\(runtime_methods "\$\{ARGV2\}"\)/u,
    'WASM 配置函数必须接收第三实参作为 runtime methods');
  for (const flag of [
    '-fexceptions', '-sDISABLE_EXCEPTION_CATCHING=0', '-sWASM_BIGINT', '-sMODULARIZE=1',
    '-sEXPORT_ES6=1', '-sEXPORTED_RUNTIME_METHODS=${runtime_methods}',
  ]) assert.equal(cmake.includes(flag), true, `${flag} 必须出现在 cmake/wasm.cmake`);
}

function assertWasmBuilderInvocation() {
  const buildDir = resolve(repoRoot, 'temp', 'wasm-build-contract');
  const env = { WASM_BUILD_ENV_SENTINEL: 'forwarded-env' };
  const nativeTools = { vcvars: 'forwarded-native-tools' };
  const calls = [];

  buildWasm({
    cmakeTools: { cmake: 'cmake' },
    emsdk: { env },
    nativeTools,
    generator: 'NMake Makefiles',
    wasmBuildDir: buildDir,
    moduleNames: ['ofsl_crypto'],
    force: false,
  }, (...args) => calls.push(args));

  assert.equal(calls[0]?.[2], env, 'WASM 构建必须透传原环境对象');
  assert.equal(calls[0]?.[3], nativeTools, 'WASM 构建必须透传原 nativeTools 对象');
  assert.deepEqual(calls, [[
    'cmake',
    ['--build', buildDir, '--target', 'ofsl_ofsl_crypto_wasm'],
    env,
    nativeTools,
    'NMake Makefiles',
    'build wasm CMake target',
  ]], 'WASM 构建必须通过注入执行器向 CMake 传入 build 目录和模块目标');
}

function assertWasmBuilderContract(script) {
  const generatorPlan = script.match(
    /export function planWasmGeneratorCheck\(\{ moduleNames, sdkDependencyModules = \[\], layout \}\) \{([\s\S]*?)\n\}/u,
  );
  assert.ok(generatorPlan, 'WASM 构建必须通过唯一 planner 形成 Generator 输入校验');
  assert.equal((script.match(/'scripts\/generator\/generate-from-idl\.mjs'/gu) ?? []).length, 1,
    'WASM 构建必须只有一条 Generator 校验入口');
  assert.match(generatorPlan[1],
    /const generatorModules = \[\.\.\.new Set\(\[\.\.\.sdkDependencyModules, \.\.\.moduleNames\]\)\]/u,
    'Generator 校验必须同时包含 SDK 依赖和请求 unit');
  assert.match(generatorPlan[1], /'scripts\/generator\/generate-from-idl\.mjs',\s*'--check'/u,
    'WASM Generator 校验必须保留严格 --check');
  assert.match(generatorPlan[1],
    /\.\.\.\(generatorModules\.length === 1\s*\?\s*\['--module',\s*generatorModules\[0\]\]\s*:\s*\['--modules',\s*generatorModules\.join\(','\)\]\)/u,
    'WASM Generator 校验必须按精确集合选择单模块或批量参数');
  assert.match(generatorPlan[1], /'--out-dir',\s*layout\.paths\.outputBaseRoot/u,
    'WASM 生成器校验必须使用当前 layout.paths.outputBaseRoot');
  assert.match(generatorPlan[1], /'--mode',\s*layout\.paths\.mode/u,
    'WASM 生成器校验必须使用当前 layout.paths.mode');
  assert.match(generatorPlan[1],
    /\.\.\.\(layout\.paths\.candidateId \? \['--candidate-id',\s*layout\.paths\.candidateId\] : \[\]\)/u,
    'WASM 生成器校验必须传递当前 layout.paths.candidateId');
  const mainOptions = script.match(/export function main\(\{([\s\S]*?)\n\} = \{\}\) \{/u);
  assert.ok(mainOptions, 'WASM 构建必须保留 main 的注入入口');
  assert.match(mainOptions[1], /\n  runNodeStep = runNode,\n/u,
    'WASM main 的注入执行器必须默认使用既有 runNode');
  const verifyInputs = script.match(/function verifyGeneratedModuleInputs\(options, runNodeStep = runNode\) \{([\s\S]*?)\n\}/u);
  assert.ok(verifyInputs, 'WASM 构建必须以 options 批量校验已物化输入且执行器默认使用既有 runNode');
  assert.match(verifyInputs[1],
    /runNodeStep\(planWasmGeneratorCheck\(options\), 'verify generated WASM inputs'\)/u,
    'WASM 输入校验必须通过注入执行器调用既有 planner 一次执行严格 Generator check');
  for (const name of ['runNodeStep', 'planWasmGeneratorCheck']) {
    assert.equal((verifyInputs[1].match(new RegExp(`\\b${name}\\s*\\(`, 'gu')) ?? []).length, 1,
      'WASM 输入校验必须使注入执行器和 planner 各调用一次');
  }
  assert.equal((script.match(/\bverifyGeneratedModuleInputs\s*\(/gu) ?? []).length, 2,
    'WASM 构建必须只有一个批量输入校验定义和一个调用点');
  const verifyCall = 'verifyGeneratedModuleInputs({ moduleNames, sdkDependencyModules, layout },';
  const verifyIndex = script.indexOf(verifyCall);
  assert.ok(verifyIndex >= 0,
    'WASM 必须将请求 modules、SDK 依赖和当前 layout 一次传入输入校验');
  assert.ok(script.includes(WASM_INPUT_CHECK),
    'WASM 注入执行器必须传入同步 timing 校验闭包以保持失败立即传播');
  const firstConfigureIndex = script.search(/^\s+configureWasm\(\{/mu);
  assert.ok(firstConfigureIndex >= 0 && verifyIndex < firstConfigureIndex,
    'WASM 必须在第一次 CMake 配置前完成输入校验');
  assert.match(script,
    /writeWasmArtifactReceipt\(binaryUnit, root, \{\s*generatedRoot:\s*layout\.paths\.generated\s*\}\)/u,
    'WASM 成功回执必须绑定 layout.paths.generated');
}

function moveWasmInputCheckAfterConfigure(script) {
  const verifyCall = WASM_INPUT_CHECK;
  const verifyIndex = script.indexOf(verifyCall);
  const configureIndex = script.indexOf("  timing.run('configure', () => {", verifyIndex);
  const buildIndex = script.indexOf("  timing.run('build', () => {", configureIndex);
  assert.ok(verifyIndex >= 0 && configureIndex > verifyIndex && buildIndex > configureIndex,
    '测试变异必须命中 builder 的原校验、配置和构建顺序');
  return `${script.slice(0, verifyIndex)}${script.slice(verifyIndex + verifyCall.length, buildIndex)}${verifyCall}${script.slice(buildIndex)}`;
}

function duplicateWasmConfigurationBeforeInputCheck(script) {
  const verifyCall = WASM_INPUT_CHECK;
  const verifyIndex = script.indexOf(verifyCall);
  const configureIndex = script.indexOf("  timing.run('configure', () => {", verifyIndex);
  const configureEndMarker = '\n  });';
  const configureEnd = script.indexOf(configureEndMarker, configureIndex);
  assert.ok(verifyIndex >= 0 && configureIndex > verifyIndex && configureEnd > configureIndex,
    '测试变异必须复制 builder 中带完整实参的原 CMake 配置调用');
  const configureCall = script.slice(configureIndex, configureEnd + configureEndMarker.length);
  return `${script.slice(0, verifyIndex)}${configureCall}\n${script.slice(verifyIndex)}`;
}

function toHex(bytes) {
  return Buffer.from(bytes).toString('hex');
}
