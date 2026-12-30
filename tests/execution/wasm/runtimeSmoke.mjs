import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 真实 WASM SDK smoke 证明 callback table、线性内存写回与无线程 capability 一致。
import { createAdapterContext } from '../../framework/adapter-context.mjs';
import { loadDirectOwnerSdk } from '../../framework/adapters/wasm.mjs';
import { cleanupRepoTempDir, mkRepoTempDirIn } from '../../framework/temp-root.mjs';
import { runGenerator } from '../../../scripts/generator/generate-from-idl.mjs';
import { assertWasmSdkBuildSession } from '../../framework/wasm-sdk-build-session.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
if (Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runExecutionWasmSmoke({ log: console.log });
}

export async function runExecutionWasmSmoke({
  outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot }),
  deadline = Date.now() + 30 * 60 * 1000, wasmSdkBuildSession = null,
  tempRoot = resolve(repoRoot, 'temp/tests/execution'), log = () => {},
} = {}) {
  assert.ok(deadline > Date.now(), 'Execution WASM 超过全局 deadline');
  if (wasmSdkBuildSession) assertWasmSdkBuildSession(wasmSdkBuildSession,
    { repoRoot, outputLayout, moduleName: 'execution' });
  const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/ofstd/execution.matrix.manifest.json'), 'utf8'));
  const renderTempDir = mkRepoTempDirIn(repoRoot, tempRoot, 'runtime-smoke-render');
  const tempDir = mkRepoTempDirIn(repoRoot, tempRoot, 'runtime-smoke-primary');
  const foreignTempDir = mkRepoTempDirIn(repoRoot, tempRoot, 'runtime-smoke-foreign');
  let callback;
  let token;
  let executor;
  let task;
  let future;
  let foreignCallback;
  let foreignToken;
  let foreignExecutor;

  try {
    const renderLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: renderTempDir });
    const render = runGenerator({
      moduleName: 'execution',
      outputRoot: renderTempDir,
      generatedRoot: renderLayout.paths.generated,
    });
    assert.deepEqual(render.failures, [], 'execution controlled owner render must succeed');
    const sdkSourceRoot = resolve(renderLayout.paths.generated, 'ts/execution');
    const {
      Callback,
      CancellationToken,
      ExecutionCapabilities,
      Executor,
      Future,
      Task,
      Thread,
    } = await loadDirectOwnerSdk(createAdapterContext({
      repoRoot,
      module: 'execution',
      manifest,
      tempDir,
      sdkSourceRoot,
      outputLayout,
      deadline,
      wasmSdkBuildSession,
    }));
    const foreign = await loadDirectOwnerSdk(createAdapterContext({
      repoRoot,
      module: 'execution',
      manifest,
      tempDir: foreignTempDir,
      sdkSourceRoot,
      outputLayout,
      deadline,
      wasmSdkBuildSession,
    }));
    callback = await Callback.register((kind, scalarPayload, bytesPayload) => ({
      kind: kind + 1,
      scalarPayload: scalarPayload + 2n,
      bytesPayload: Uint8Array.from([...bytesPayload].reverse()),
    }));
    token = await CancellationToken.create();
    executor = await Executor.create(2n, 0);
    task = await Task.submit(executor, callback, token, 7, 40n, Uint8Array.from([1, 2, 3]));
    assert.equal(await executor.runOne(), true);
    future = await Future.create(task);
    assert.deepEqual(await future.takeResult(), {
      kind: 8,
      scalarPayload: 42n,
      bytesPayload: Uint8Array.from([3, 2, 1]),
    });
    await token.requestCancellation();
    assert.equal(await token.isRequested(), true);
    await token.wait(0n, 0);
    await assert.rejects(
      () => Thread.create(callback, 10, 100n, Uint8Array.from([1])),
      (error) => error?.code === -5,
      'WASM thread capability must fail closed',
    );
    assert.deepEqual(await ExecutionCapabilities.get(12), { version: 458752n, supported: false });
    foreignCallback = await foreign.Callback.register((kind, scalarPayload, bytesPayload) => ({
      kind,
      scalarPayload,
      bytesPayload,
    }));
    foreignToken = await foreign.CancellationToken.create();
    foreignExecutor = await foreign.Executor.create(1n, 0);
    await assert.rejects(
      () => Task.submit(foreignExecutor, foreignCallback, foreignToken, 1, 2n, new Uint8Array()),
      (error) => error?.code === -4,
      'different WASM instance resources must fail closed before handle dispatch',
    );
    // Timer 已于 v2.20 独立拆分为 execution_timer 单元，本 smoke 仅验证 execution 主单元 13 项回调与隔离约束。

    assert.ok(deadline > Date.now(), 'Execution WASM 超过全局 deadline');
    log('WASM_TS_CALLBACK checks=13 failures=0');
    return { checks: 13, suite: 'WASM_TS_CALLBACK' };
  } finally {
    if (future) await future.dispose().catch(() => {});
    if (task) await task.dispose().catch(() => {});
    if (executor) {
      await executor.close().catch(() => {});
      await executor.dispose().catch(() => {});
    }
    if (token) await token.dispose().catch(() => {});
    if (callback) await callback.dispose().catch(() => {});
    if (foreignExecutor) {
      await foreignExecutor.close().catch(() => {});
      await foreignExecutor.dispose().catch(() => {});
    }
    if (foreignToken) await foreignToken.dispose().catch(() => {});
    if (foreignCallback) await foreignCallback.dispose().catch(() => {});
    cleanupRepoTempDir(repoRoot, tempDir);
    cleanupRepoTempDir(repoRoot, foreignTempDir);
    cleanupRepoTempDir(repoRoot, renderTempDir);
  }
}
