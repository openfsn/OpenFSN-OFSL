import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';

import { runExecutionBuildSteps } from './checkRuntime.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const root = resolve(import.meta.dirname, '../..');
const outputLayout = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: resolve(root, 'temp'), mode: 'development' });
const layoutArgs = ['--output-root', outputLayout.paths.outputBaseRoot, '--mode', 'development',
  '--output-target', outputLayout.paths.outputTarget];

test('复用 composition WASM 时仍构建 Native 与 SDK，并校验 WASM freshness', () => {
  const calls = [];

  runExecutionBuildSteps({
    skipWasmBuild: true,
    runNative: true,
    runWasm: true,
    runCommand(args) {
      calls.push(['build', args]);
    },
    checkWasmFreshness(moduleName) {
      calls.push(['freshness', moduleName]);
    },
  });

  assert.deepEqual(calls, [
    ['build', ['scripts/native/build-module-native.mjs', '--module', 'execution']],
    ['freshness', 'execution'],
    ['build', ['scripts/sdk/build-sdk.mjs', '--module', 'execution']],
  ]);
});

test('未复用 composition WASM 时维持 Native、WASM、freshness、SDK 顺序', () => {
  const calls = [];

  runExecutionBuildSteps({
    runNative: true,
    runWasm: true,
    runCommand(args) {
      calls.push(['build', args]);
    },
    checkWasmFreshness(moduleName) {
      calls.push(['freshness', moduleName]);
    },
  });

  assert.deepEqual(calls, [
    ['build', ['scripts/native/build-module-native.mjs', '--module', 'execution']],
    ['build', ['scripts/wasm/build-module-wasm.mjs', '--module', 'execution']],
    ['freshness', 'execution'],
    ['build', ['scripts/sdk/build-sdk.mjs', '--module', 'execution']],
  ]);
});

test('--skip-build 仍跳过所有构建并检查 WASM freshness', () => {
  const calls = [];

  runExecutionBuildSteps({
    skipBuild: true,
    skipWasmBuild: true,
    skipNativeBuild: true,
    runNative: true,
    runWasm: true,
    runCommand(args) {
      calls.push(['build', args]);
    },
    checkWasmFreshness(moduleName) {
      calls.push(['freshness', moduleName]);
    },
  });

  assert.deepEqual(calls, [['freshness', 'execution']]);
});

test('复用 composition Native 时仍构建 WASM 与 SDK，并先校验 WASM freshness', () => {
  const calls = [];
  runExecutionBuildSteps({
    skipNativeBuild: true,
    runNative: true,
    runWasm: true,
    outputLayout,
    runCommand(args) { calls.push(['build', args]); },
    checkWasmFreshness(moduleName) { calls.push(['freshness', moduleName]); },
  });
  assert.deepEqual(calls, [
    ['build', ['scripts/wasm/build-module-wasm.mjs', '--module', 'execution', ...layoutArgs]],
    ['freshness', 'execution'],
    ['build', ['scripts/sdk/build-sdk.mjs', '--module', 'execution', ...layoutArgs]],
  ]);
});

test('Native 与 WASM 独立复用时仍校验 freshness 并构建 SDK', () => {
  const calls = [];
  runExecutionBuildSteps({
    skipNativeBuild: true,
    skipWasmBuild: true,
    runNative: true,
    runWasm: true,
    outputLayout,
    runCommand(args) { calls.push(['build', args]); },
    checkWasmFreshness(moduleName) { calls.push(['freshness', moduleName]); },
  });
  assert.deepEqual(calls, [
    ['freshness', 'execution'],
    ['build', ['scripts/sdk/build-sdk.mjs', '--module', 'execution', ...layoutArgs]],
  ]);
});

test('复用 Native 仍拒绝过期 WASM，且不在 freshness 失败后构建 SDK', () => {
  const calls = [];
  const failure = new Error('WASM freshness 失败');
  assert.throws(() => runExecutionBuildSteps({
    skipNativeBuild: true,
    runNative: true,
    runWasm: true,
    runCommand(args) { calls.push(['build', args]); },
    checkWasmFreshness(moduleName) {
      calls.push(['freshness', moduleName]);
      throw failure;
    },
  }), (error) => error === failure);
  assert.deepEqual(calls, [
    ['build', ['scripts/wasm/build-module-wasm.mjs', '--module', 'execution']],
    ['freshness', 'execution'],
  ]);
});
