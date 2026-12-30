import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { relative, resolve } from 'node:path';
import { test } from 'node:test';

import { runModuleMatrix, repoRoot } from '../../framework/matrix-runner.mjs';
import { mkRepoTempDir } from '../../framework/temp-root.mjs';

const filesystemEntryPath = resolve(repoRoot, 'tests', 'modules', 'filesystem', 'check-matrix.mjs');
const frameworkPath = resolve(repoRoot, 'tests', 'framework');

test('filesystem 真实入口在无 --build 时立即执行产物 fail-closed', () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'filesystem'], 'matrix-entry-binding');

  try {
    const isolatedRepo = createIsolatedFilesystemEntry(tempDir, {
      idl: 'ofsl/idl/filesystem_io/filesystem_io.json',
      tier1: ['missing-adapter'],
    }, 'actual-entry');
    const result = runFilesystemEntry(isolatedRepo.entryPath);
    const output = readOutput(result);

    assert.notEqual(result.status, 0, output);
    assert.match(output, /filesystem matrix 需要真实实现产物后才能进入语义验证/);
    assert.match(output, /dsl:/);
    assert.doesNotMatch(output, /manifest 引用的 adapter 未在 sdk-targets 注册表或 localAdapters 中发现/);
    assert.equal(existsSync(isolatedRepo.buildTracePath), false, '未传 --build 时不得启动构建脚本。');

    const mutantRepo = createIsolatedFilesystemEntry(
      tempDir,
      {
        idl: 'ofsl/idl/filesystem_io/filesystem_io.json',
        tier1: ['missing-adapter'],
      },
      'without-artifact-binding',
      readFileSync(filesystemEntryPath, 'utf8').replace(
        'await runModuleMatrix(moduleDir, { assertArtifacts: assertRequiredArtifacts });',
        'await runModuleMatrix(moduleDir);',
      ),
    );
    const mutantResult = runFilesystemEntry(mutantRepo.entryPath);
    const mutantOutput = readOutput(mutantResult);
    assert.notEqual(mutantResult.status, 0, mutantOutput);
    assert.doesNotMatch(mutantOutput, /filesystem matrix 需要真实实现产物后才能进入语义验证/);
    assert.match(mutantOutput, /manifest 引用的 adapter 未在 sdk-targets 注册表或 localAdapters 中发现/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('matrix runner 先完成 build，再执行 filesystem 产物断言，且不进入 IDL', async () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'filesystem'], 'matrix-build-order');
  const moduleDir = resolve(tempDir, 'module');
  const buildTracePath = resolve(tempDir, 'build-trace.txt');
  const wasmBuildScript = resolve(tempDir, 'build-wasm.mjs');
  const nativeBuildScript = resolve(tempDir, 'build-native.mjs');

  try {
    mkdirSync(moduleDir, { recursive: true });
    writeFileSync(wasmBuildScript, buildScriptSource(buildTracePath, 'wasm'), 'utf8');
    writeFileSync(nativeBuildScript, buildScriptSource(buildTracePath, 'native'), 'utf8');
    writeManifest(moduleDir, {
      idl: 'ofsl/idl/filesystem_io/does-not-exist.json',
      build: {
        wasm: relative(repoRoot, wasmBuildScript).replaceAll('\\', '/'),
        native: relative(repoRoot, nativeBuildScript).replaceAll('\\', '/'),
      },
    });

    await assert.rejects(
      runModuleMatrix(moduleDir, {
        argv: ['--build'],
        buildSdk: false,
        assertArtifacts({ buildRequested }) {
          assert.equal(buildRequested, true);
          assert.equal(readFileSync(buildTracePath, 'utf8'), 'wasm\nnative\n');
          throw new Error('artifact-preflight-after-build');
        },
      }),
      /artifact-preflight-after-build/,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('matrix runner 无 --build 仍在 IDL 和 adapter 前执行产物断言', async () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'filesystem'], 'matrix-no-build-preflight');
  const moduleDir = resolve(tempDir, 'module');

  try {
    mkdirSync(moduleDir, { recursive: true });
    writeManifest(moduleDir, {
      idl: 'ofsl/idl/filesystem_io/filesystem_io.json',
      tier1: ['missing-adapter'],
    });

    await assert.rejects(
      runModuleMatrix(moduleDir, {
        argv: [],
        assertArtifacts({ buildRequested }) {
          assert.equal(buildRequested, false);
          throw new Error('artifact-preflight-without-build');
        },
      }),
      /artifact-preflight-without-build/,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

function createIsolatedFilesystemEntry(tempDir, manifest, repoName, entrySource) {
  const isolatedRepo = resolve(tempDir, repoName);
  const moduleDir = resolve(isolatedRepo, 'tests', 'modules', 'filesystem');
  const frameworkLink = resolve(isolatedRepo, 'tests', 'framework');
  const entryPath = resolve(moduleDir, 'check-matrix.mjs');
  const buildTracePath = resolve(isolatedRepo, 'build-trace.txt');

  mkdirSync(moduleDir, { recursive: true });
  symlinkSync(frameworkPath, frameworkLink, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(realpathSync(frameworkLink), realpathSync(frameworkPath), '隔离入口必须复用 live matrix framework。');
  assert.equal(resolve(moduleDir, '..', '..', '..'), isolatedRepo, '产物断言必须指向隔离 repo，而非 live dist。');

  writeFileSync(entryPath, entrySource ?? readFileSync(filesystemEntryPath, 'utf8'), 'utf8');
  writeManifest(moduleDir, manifest);
  return { entryPath, buildTracePath };
}

function writeManifest(moduleDir, overrides) {
  writeFileSync(
    resolve(moduleDir, 'matrix.manifest.json'),
    `${JSON.stringify({
      module: 'filesystem_io',
      idl: 'ofsl/idl/filesystem_io/filesystem_io.json',
      tier1: [],
      tier2: [],
      suites: [],
      ...overrides,
    })}\n`,
    'utf8',
  );
}

function buildScriptSource(buildTracePath, lane) {
  return [
    "import { appendFileSync } from 'node:fs';",
    `appendFileSync(${JSON.stringify(buildTracePath)}, ${JSON.stringify(`${lane}\n`)});`,
  ].join('\n');
}

function runFilesystemEntry(entryPath) {
  return spawnSync(process.execPath, [entryPath], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
}

function readOutput(result) {
  return [result.stdout, result.stderr].filter(Boolean).join('\n');
}
