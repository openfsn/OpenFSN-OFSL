import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { runCommandResult } from '../framework/run-command.mjs';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

test('Native URI-only CMake facts 保留 Runtime ABI 与 Filesystem PAL，并裁去 async executor/libuv', (t) => {
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempRoot = mkdtempSync(resolve(tempParent, 'uri-native-runtime-facts-'));
  t.after(() => rmSync(tempRoot, { recursive: true, force: true }));
  writeFileSync(resolve(tempRoot, 'README.md'), 'URI Native Runtime source-plan configure fixture；测试完成后可重建并清理。\n');
  writeFileSync(resolve(tempRoot, 'CMakeLists.txt'), `
cmake_minimum_required(VERSION 3.24)
project(OFSLUriNativeRuntimeFacts NONE)
set(OFSL_ROOT "${repoRoot.replaceAll('\\', '/')}")
set(OFSL_GENERATED_OUTPUT_ROOT "${resolve(repoRoot, 'generated').replaceAll('\\', '/')}")
set(OFSL_NATIVE_FACTS_MODE ON)
set(OFSL_NATIVE_REGISTRY_UNITS uri)
set(OFSL_NATIVE_FACT_UNITS uri)
set(OFSL_MODULE_PAL_HOST linux)
if(TEST_OFSL_WASM)
  set(OFSL_TARGET_WASM ON)
else()
  set(OFSL_TARGET_WASM OFF)
endif()
include("${repoRoot.replaceAll('\\', '/')}/cmake/ofsl-native-plan.cmake")
ofsl_native_runtime_requires_libuv(uri_requires_libuv uri)
ofsl_native_runtime_requires_libuv(mixed_requires_libuv uri database)
message(STATUS "URI_REQUIRES_LIBUV=\${uri_requires_libuv}")
message(STATUS "MIXED_REQUIRES_LIBUV=\${mixed_requires_libuv}")
`);

  const cmake = resolveCmakeTools().cmake;
  const configure = (name, wasm) => runCommandResult(cmake, [
    '-S', tempRoot,
    '-B', resolve(tempRoot, name),
    `-DTEST_OFSL_WASM=${wasm ? 'ON' : 'OFF'}`,
  ], { cwd: repoRoot, timeout: 60_000, windowsHide: true });
  const native = configure('native', false);
  const nativeOutput = `${native.stdout}\n${native.stderr}`;
  assert.equal(native.status, 0, `Native CMake source-facts configure 失败：${nativeOutput}`);
  assert.match(nativeOutput, /URI_REQUIRES_LIBUV=FALSE/u);
  assert.match(nativeOutput, /MIXED_REQUIRES_LIBUV=TRUE/u);
  assert.doesNotMatch(nativeOutput, /OFSL_LINK\|uri\|ofsl_libuv/u);
  const uriSources = nativeOutput.split(/\r?\n/u)
    .filter((line) => line.startsWith('OFSL_SOURCE|uri|'))
    .map((line) => line.slice('OFSL_SOURCE|uri|'.length).split('|').at(-1));
  const runtimeSources = uriSources.filter((source) => source.includes('/cpp/runtime/'));
  assert.ok(runtimeSources.length > 0, `URI facts 必须包含 Runtime 源：${nativeOutput}`);
  for (const source of ['/ofsn_authority.cpp', '/ofsn_context.cpp', '/ofsn_runtime.cpp']) {
    assert.ok(runtimeSources.some((path) => path.endsWith(source)), `必须保留 Runtime 源 ${source}`);
  }
  for (const source of ['/filesystem_provider.cpp', '/filesystem_provider_linux.cpp',
    '/filesystem_provider_windows.cpp', '/filesystem_provider_wasm.cpp']) {
    assert.ok(uriSources.some((path) => path.endsWith(source)), `必须保留 Runtime ABI 所需 Filesystem PAL ${source}`);
  }
  assert.ok(!runtimeSources.some((source) => source.endsWith('/ofsn_async_executor.cpp')));

  const wasm = configure('wasm', true);
  const wasmOutput = `${wasm.stdout}\n${wasm.stderr}`;
  assert.equal(wasm.status, 0, `WASM CMake source-facts configure 失败：${wasmOutput}`);
  assert.match(wasmOutput, /URI_REQUIRES_LIBUV=TRUE/u);
  assert.ok(wasmOutput.split(/\r?\n/u).some((line) =>
    line.startsWith('OFSL_SOURCE|uri|runtime|') && line.endsWith('/ofsn_async_executor.cpp')),
  `WASM Runtime source plan 必须保持原样：${wasmOutput}`);
});
