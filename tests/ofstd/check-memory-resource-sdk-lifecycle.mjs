import assert from 'node:assert/strict';
// 统一验证 active TS/WASM 与 C++ Native Buffer 生命周期。
// @aiep ofsl-ofstd-v0-3-0-memory-buffer-text-encoding-plan#feature/memory-text-conformance
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createOfslOutputLayoutEnvironment, resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const layoutEnvironment = createOfslOutputLayoutEnvironment(outputLayout);
const nativeDir = resolveOfslLayoutPath(outputLayout, 'build/native/memory_buffer');

if (process.argv.includes('--build')) {
  run(process.execPath, ['scripts/wasm/build-module-wasm.mjs', '--module', 'memory_buffer'], repoRoot, 'memory_buffer WASM build');
  run(process.execPath, ['scripts/native/build-module-native.mjs', '--module', 'memory_buffer'], repoRoot, 'memory_buffer Native build');
  run(process.execPath, ['scripts/sdk/copy-native-sources.mjs', '--module', 'memory_buffer'], repoRoot, 'memory_buffer SDK source mirror');
  run(process.execPath, ['scripts/sdk/build-sdk.mjs', '--module', 'memory_buffer'], repoRoot, 'memory_buffer SDK build');
}

run(process.execPath, ['tests/memory/wasm/resourceOwnerSmoke.mjs'], repoRoot, 'active TS/WASM canonical owner smoke');
run(resolve(nativeDir, process.platform === 'win32' ? 'memory_buffer_resource_test.exe' : 'memory_buffer_resource_test'), [], repoRoot, 'C++ SDK resource smoke');

const nativeLibrary = resolve(nativeDir, process.platform === 'win32' ? 'ofsl_memory_buffer.dll' : process.platform === 'darwin' ? 'libofsl_memory_buffer.dylib' : 'libofsl_memory_buffer.so');
assert.ok(existsSync(nativeLibrary), `MemoryBuffer Native 库不存在: ${nativeLibrary}`);

console.log('[memory-resource] C++/TS/WASM lifecycle passed');

function run(executable, args, cwd, label, env = layoutEnvironment) {
  const result = spawnSync(executable, args, { cwd, env: { ...layoutEnvironment, ...env }, encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, [label, result.stdout?.trim(), result.stderr?.trim()].filter(Boolean).join('\n'));
  if (result.stdout?.trim()) process.stdout.write(`${result.stdout.trim()}\n`);
}
