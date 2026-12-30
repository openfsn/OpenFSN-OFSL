// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/callback-runtime
// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/generator-sdk

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';

const root = new URL('../../', import.meta.url);
const repoRoot = fileURLToPath(root);
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const targets = ['ts', 'cpp_sdk'];

test('Execution 必须经唯一 DSL 主链登记 named callback 与状态资源', () => {
  for (const path of [
    'ofsl/dsl/modules/execution/execution.ofsl.ts',
    'ofsl/ir/execution/execution.ir.json',
    'ofsl/idl/execution/execution.json',
    'cpp/c_api/ofsn_execution.h',
  ]) assert.ok(existsSync(new URL(path, root)), `${path} 尚未实现`);

  const registry = json('ofsl/registry/modules.json');
  assert.deepEqual(registry.modules.execution.sdkTargets, targets);
  assert.equal(registry.modules.execution.coreBinding, 'generated_core_anchor');
  assert.ok(registry.sdkCompositions.ofstd.contractUnits.includes('execution'));

  const idl = json('ofsl/idl/execution/execution.json');
  assert.equal(idl.types.WorkCallback.kind, 'callback');
  assert.deepEqual(idl.types.WorkCallback.params.map(({ name }) => name), ['kind', 'scalarPayload', 'bytesPayload']);
  assert.deepEqual(idl.types.WorkCallback.returns, { type: 'WorkResult' });
  assert.deepEqual(
    Object.keys(idl.types).filter((name) => idl.types[name].kind === 'resource'),
    ['Callback', 'CancellationToken', 'Executor', 'Future', 'Task', 'Thread'],
  );
});

test('Execution capability 与 callback ABI 必须add-only且由Generator产出', () => {
  const foundation = json('ofsl/idl/foundation/foundation.json');
  assert.deepEqual(foundation.contract.capabilities.slice(-3), [
    { name: 'EXECUTION', id: 10, available: true },
    { name: 'HOST_CALLBACKS', id: 11, available: true },
    { name: 'PARALLEL_THREADS', id: 12, available: true },
  ]);
  const header = text('cpp/c_api/ofsn_execution.h');
  assert.match(header, /typedef\s+ofsn_status_t\s*\(\*ofsn_execution_work_callback_fn\)/);
  assert.match(header, /ofsn_callback_create/);
  assert.match(header, /ofsn_callback_destroy/);
  assert.match(header, /ofsn_task_submit/);
  assert.match(header, /ofsn_cancellation_token_wait/);
  assert.doesNotMatch(header, /ofstd_/);
  for (const [target, path] of [
    ['ts', resolve(outputLayout.paths.generated, 'ts/execution/Execution.ts')],
    ['cpp_sdk', resolve(outputLayout.paths.generated, 'cpp_sdk/execution/Execution.hpp')],
  ]) assert.match(text(path), /Callback|callback/, `${target} 缺callback adapter`);
});

test('Execution callback、worker 与 shared output 必须在唯一受管边界 fail-closed', () => {
  const coreHeader = text('cpp/core/execution/execution_core.h');
  const coreSource = text('cpp/core/execution/execution_core.cpp');
  const coreAnchor = text('cpp/core/execution/execution_generated_core_anchor.cpp');
  const generatedGlue = text(resolve(outputLayout.paths.generated, 'cpp/execution/execution_c_api.cpp'));
  const capabilities = text('cpp/runtime/ofsn_capabilities.inc');
  const capabilityTemplate = text('generator/templates/foundation/capabilities.inc.ejs');
  const workerProvider = text('cpp/runtime/ofsn_worker_provider.hpp');

  assert.match(coreHeader, /class CallbackInvoker/);
  assert.doesNotMatch(coreHeader, /using WorkCallback\s*=\s*std::function/);
  assert.match(coreSource, /WorkerProvider::create/);
  assert.doesNotMatch(coreSource, /callback->callback/);
  assert.match(coreAnchor, /CallbackOwner/);
  assert.match(generatedGlue, /ofsl::execution::callbackRegister/);
  assert.match(capabilities, /OFSN_CAPABILITY_PARALLEL_THREADS:[\s\S]*OFSL_CONCURRENCY_CAPABILITY_SUPPORTED/);
  assert.match(capabilityTemplate, /__EMSCRIPTEN__\) \|\| defined\(OFSL_EXECUTION_DISABLE_PARALLEL_THREADS\)/);
  assert.match(workerProvider, /#if defined\(__EMSCRIPTEN__\) \|\| defined\(OFSL_EXECUTION_DISABLE_PARALLEL_THREADS\)/);
  assert.match(workerProvider, /if \(!supported\(\)\) throw NotSupportedError\(\);/);
});

function json(path) {
  return JSON.parse(text(path));
}

function text(path) {
  const target = path.startsWith(repoRoot) ? path : new URL(path, root);
  assert.ok(existsSync(target), `${path} 尚未生成`);
  return readFileSync(target, 'utf8');
}
