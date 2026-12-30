// filesystem 模块矩阵测试薄入口；RFC accepted 前预期因真实契约缺失而 RED。
// @aiep ofsl-filesystem-implementation-closure-plan#matrix-delivery
// @aiep ofsl-filesystem-implementation-closure-plan#feature/matrix-delivery
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runModuleMatrix } from '../../framework/matrix-runner.mjs';

const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(moduleDir, '..', '..', '..');

const requiredArtifacts = {
  dsl: resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'filesystem_io', 'filesystem_io.ofsl.ts'),
  idl: resolve(repoRoot, 'ofsl', 'idl', 'filesystem_io', 'filesystem_io.json'),
  cApi: resolve(repoRoot, 'cpp', 'c_api', 'ofsn_filesystem_io.h'),
  core: resolve(repoRoot, 'cpp', 'core', 'filesystem_io'),
  tsSdk: resolve(repoRoot, 'dist', 'ts', 'filesystem_io', 'FilesystemIo.ts'),
  wasmJs: resolve(repoRoot, 'dist', 'wasm', 'filesystem_io', 'filesystem_io.js'),
  wasmBin: resolve(repoRoot, 'dist', 'wasm', 'filesystem_io', 'filesystem_io.wasm'),
  wasmPackage: resolve(repoRoot, 'dist', 'wasm', 'filesystem_io', 'package.json'),
  cpp: resolve(repoRoot, 'build', 'native', 'filesystem_io', 'filesystem_io_cpp_test.exe'),
};

function assertRequiredArtifacts() {
  const missingArtifacts = Object.entries(requiredArtifacts)
    .filter(([, path]) => !existsSync(path))
    .map(([lane, path]) => `${lane}: ${path}`);

  assert.equal(
    missingArtifacts.length,
    0,
    [
      'filesystem matrix 需要真实实现产物后才能进入语义验证；当前仍停留在 RED。',
      '不得用 test-only IDL、mock adapter、或半成品 dist 产物冒充真实实现。',
      ...missingArtifacts,
    ].join('\n'),
  );
}

await runModuleMatrix(moduleDir, { assertArtifacts: assertRequiredArtifacts });
