import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { resolve } from 'node:path';

import {
  createModuleSetBuildPlan,
} from '../../scripts/cmake/module-set-build-plan.mjs';
import { planNativeGeneratorSteps } from '../../scripts/native/build-module-native.mjs';

const root = resolve(import.meta.dirname, '..', '..');
const modules = ['foundation', 'numeric', 'collections', 'execution'];
const sdkSurfaces = ['Foundation', 'Numeric', 'Collections', 'Execution'];

test('OFSTD module-set 每个 lane 只使用一个确定性 composition build tree', () => {
  const native = createModuleSetBuildPlan({
    root,
    lane: 'native',
    modules,
    sdkSurfaces,
    platform: 'win32',
  });
  const wasm = createModuleSetBuildPlan({
    root,
    lane: 'wasm',
    modules,
    sdkSurfaces,
    platform: 'win32',
    generator: 'Ninja',
  });

  assert.deepEqual(native.modules, modules);
  assert.deepEqual(native.sdkSurfaces, sdkSurfaces);
  assert.match(native.buildDir, /build[\\/]cmake[\\/]native-set-[0-9a-f]{12}$/);
  assert.match(wasm.buildDir, /build[\\/]cmake[\\/]wasm-set-[0-9a-f]{12}$/);
  assert.deepEqual(native.cmakeArguments, [
    `-DOFSL_MODULES=${modules.join(';')}`,
    `-DOFSL_SDK_SURFACES=${sdkSurfaces.join(';')}`,
  ]);
});

test('单模块构建使用模块隔离 build tree，module-set 输入必须安全且一一对应', () => {
  const single = createModuleSetBuildPlan({
    root,
    lane: 'native',
    modules: ['crypto'],
    sdkSurfaces: ['Crypto'],
    platform: 'win32',
  });
  assert.equal(single.buildDir, resolve(root, 'build/cmake/native-crypto'));
  assert.deepEqual(single.cmakeArguments, []);

  const wasmCrypto = createModuleSetBuildPlan({
    root,
    lane: 'wasm',
    modules: ['crypto'],
    sdkSurfaces: ['Crypto'],
    platform: 'win32',
    generator: 'Ninja',
  });
  const wasmExecution = createModuleSetBuildPlan({
    root,
    lane: 'wasm',
    modules: ['execution'],
    sdkSurfaces: ['Execution'],
    platform: 'win32',
    generator: 'Ninja',
  });
  assert.equal(wasmCrypto.buildDir, resolve(root, 'build/cmake/wasm-crypto'));
  assert.equal(wasmExecution.buildDir, resolve(root, 'build/cmake/wasm-execution'));
  assert.notEqual(wasmCrypto.buildDir, wasmExecution.buildDir);

  assert.throws(() => createModuleSetBuildPlan({
    root,
    lane: 'native',
    modules: ['numeric', 'numeric'],
    sdkSurfaces: ['Numeric', 'Numeric'],
    platform: 'win32',
  }), /重复模块/);
  assert.throws(() => createModuleSetBuildPlan({
    root,
    lane: 'wasm',
    modules: ['..\\outside'],
    sdkSurfaces: ['Outside'],
    platform: 'win32',
    generator: 'Ninja',
  }), /模块名无效/);
  assert.throws(() => createModuleSetBuildPlan({
    root,
    lane: 'native',
    modules,
    sdkSurfaces: ['Foundation'],
    platform: 'win32',
  }), /数量必须一致/);
});

test('Windows Native build tree 以受管 toolchain 身份隔离旧编译器 cache', () => {
  const crypto = createModuleSetBuildPlan({
    root,
    lane: 'native',
    modules: ['crypto'],
    sdkSurfaces: ['Crypto'],
    platform: 'win32',
    toolchainKey: 'msvc-14.44.35207',
  });
  const plan = createModuleSetBuildPlan({
    root,
    lane: 'native',
    modules: ['network_tcp'],
    sdkSurfaces: ['TCP'],
    platform: 'win32',
    toolchainKey: 'msvc-14.36.32532',
  });
  assert.equal(crypto.buildDir, resolve(root, 'build/cmake/native-msvc-14.44.35207-crypto'));
  assert.equal(plan.buildDir, resolve(root, 'build/cmake/native-msvc-14.36.32532-network_tcp'));
  assert.throws(() => createModuleSetBuildPlan({
    root,
    lane: 'native',
    modules: ['network_tcp'],
    sdkSurfaces: ['TCP'],
    platform: 'win32',
    toolchainKey: '../outside',
  }), /toolchain|工具链/i);
});

test('跨 unit SDK 公开类型依赖通过同一 module-set CMake 参数传递', () => {
  const plan = createModuleSetBuildPlan({
    root,
    lane: 'native',
    modules: ['network_tcp'],
    sdkSurfaces: ['TCP'],
    sdkDependencyModules: ['network_capability'],
    platform: 'linux',
  });
  assert.deepEqual(plan.cmakeArguments, [
    '-DOFSL_SDK_DEPENDENCY_MODULES=network_capability',
  ]);
});

test('OFSTD parity 只发起每lane一次composition build并复用Collections与Execution产物', () => {
  const corpus = readFileSync(resolve(root, 'tests/ofstd/native/conformance-corpus.mjs'), 'utf8');
  const parity = readFileSync(resolve(root, 'tests/ofstd/wasm/check-parity.mjs'), 'utf8');
  const execution = readFileSync(resolve(root, 'tests/execution/checkRuntime.mjs'), 'utf8');
  const nativeBuilder = readFileSync(resolve(root, 'scripts/native/build-module-native.mjs'), 'utf8');
  const waveRunner = readFileSync(resolve(root, 'tests/ofstd/v2/run-ofstd-wave.mjs'), 'utf8');
  const bindingsRunner = readFileSync(resolve(root, 'tests/ofstd/v2/run-ofstd-bindings.mjs'), 'utf8');
  const greenRunner = readFileSync(resolve(root, 'tests/ofstd/v2/run-ofstd-green.mjs'), 'utf8');
  const cmake = readFileSync(resolve(root, 'CMakeLists.txt'), 'utf8');

  assert.match(corpus, /--modules/);
  assert.doesNotMatch(corpus.match(/export function buildLane[\s\S]*?\n}/)?.[0] ?? '', /for \(const unit/);
  assert.equal((parity.match(/buildLane\('cpp'/g) ?? []).length, 1);
  assert.equal((parity.match(/buildLane\('wasm'/g) ?? []).length, 1);
  assert.match(parity, /export async function runParity\(\{[^}]*\bdeadline = Date\.now\(\) \+ 30 \* 60 \* 1000/);
  assert.match(parity, /buildLane\('cpp', \{ deadline, outputLayout \}\)/);
  assert.match(parity, /let wasmSdkBuildSession = null;/);
  assert.match(parity, /buildLane\('wasm', \{ deadline, outputLayout,\s+onWasmSdkBuilt: \(session\) => \{ wasmSdkBuildSession = session; \} \}\)/);
  assert.match(parity, /runVectorLane\('wasm', \{ capture: true, deadline, outputLayout, wasmSdkBuildSession \}\)/);
  assert.match(parity, /runCollectionsLane\('cpp', \{ build: false, deadline, outputLayout \}\)/);
  assert.match(parity, /await steps\.runCollectionsLane\('wasm', \{ build: false, deadline, outputLayout, wasmSdkBuildSession \}\)/);
  assert.match(parity, /await steps\.runExecutionLane\(\{ build: build \|\| reuseValidatedBuild, deadline, outputLayout, wasmSdkBuildSession \}\)/);
  assert.match(execution, /--skip-build/);
  assert.match(nativeBuilder, /planNativeGeneratorSteps/);
  const generatorSteps = planNativeGeneratorSteps({ moduleNames: modules });
  assert.deepEqual(generatorSteps.map((args) => args.includes('--check')), [false, true]);
  for (const args of generatorSteps) {
    assert.equal(args[args.indexOf('--modules') + 1], modules.join(','));
  }
  assert.match(waveRunner, /const childConcurrency = 3/);
  assert.match(waveRunner, /runBounded\(semanticCommands, childConcurrency/);
  assert.match(waveRunner, /for \(const row of assignedRows\) handlers\.push\(await dispatch\(row\)\)/);
  assert.match(bindingsRunner, /const results = await runOfstdBindingSteps\(\(step\) => runStep\(step, outputLayout\)\)/);
  assert.match(bindingsRunner, /for \(const step of steps\) results\.push\(await stepRunner\(step\)\)/);
  assert.match(bindingsRunner, /steps: results/);
  assert.match(greenRunner, /assertOfstdUnifiedGateBudget\(totalDurationMs\)/);
  assert.match(cmake, /foreach\(_ofsl_module_index RANGE/);
});
