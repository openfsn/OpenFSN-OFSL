import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { buildCAbiGlueBody } from '../../scripts/generator/lib/emit-context-c-abi-body.mjs';
import { buildOperationCHeader, buildOperationGlue, buildOperationModel } from '../../scripts/generator/lib/operation-model.mjs';

test('generatedCoreAnchor 必填输出指针必须先于权限检查和 Core 调用', () => {
  const body = buildCAbiGlueBody({
    fn: {
      generatedCoreAnchor: 'ofsl::guard_fixture::read',
    },
    cAbi: {
      signature: 'ofsn_status_t ofsn_guard_fixture_read(const ofsn_context_t* context, const uint8_t* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len)',
      requiresAuth: true,
      contextDeclarationIndex: 0,
      requires: ['guard.fixture.read'],
      params: [{
        name: 'query',
        cName: 'query',
        cDecls: ['const uint8_t* query', 'uint64_t query_len'],
        abiKind: 'utf8_json',
      }],
      explicitOutParams: [],
      returns: {
        abiKind: 'utf8_json',
        cDecls: ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len'],
      },
    },
    context: { coreBinding: 'generated_core_anchor' },
  });

  const outputLengthGuard = body.indexOf('if (out_len == nullptr) return OFSN_ERR_NULL_PTR;');
  const outputBufferGuard = body.indexOf('if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;');
  const permissionGuard = body.indexOf('if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;');
  const coreCall = body.indexOf('return ofsl::guard_fixture::read(');
  assert.ok(outputLengthGuard >= 0, '必须生成 out_len 必填指针检查');
  assert.ok(outputBufferGuard >= 0, '必须生成 out_buf/out_cap transport 检查');
  assert.ok(outputLengthGuard < permissionGuard, 'out_len 必填指针必须先于权限检查');
  assert.ok(outputBufferGuard < permissionGuard, 'out_buf transport 必须先于权限检查');
  assert.ok(permissionGuard < coreCall, '权限检查必须先于 Core 调用');
  assert.match(body, /ofsl::guard_fixture::read\(context, query,/u,
    'Core anchor 调用必须复用公开 context 参数');
});

test('generatedCoreAnchor scalar 与显式输出指针共享同一优先级规则', () => {
  for (const [label, explicitOutParams, returns, expectedGuard] of [
    [
      'scalar return',
      [],
      { abiKind: 'scalar', cDecls: ['uint64_t* out_value'] },
      'if (out_value == nullptr) return OFSN_ERR_NULL_PTR;',
    ],
    [
      'explicit output',
      [{ name: 'count', abiKind: 'scalar', cDecls: ['uint32_t* out_count'] }],
      { abiKind: 'void', cDecls: [] },
      'if (out_count == nullptr) return OFSN_ERR_NULL_PTR;',
    ],
  ]) {
    const body = buildCAbiGlueBody({
      fn: { generatedCoreAnchor: 'ofsl::guard_fixture::read' },
      cAbi: {
        signature: `ofsn_status_t fixture_${label.replaceAll(' ', '_')}(const ofsn_context_t* context)`,
        requiresAuth: true,
        contextDeclarationIndex: 0,
        requires: ['guard.fixture.read'],
        params: [],
        explicitOutParams,
        returns,
      },
      context: { coreBinding: 'generated_core_anchor' },
    });
    assert.ok(body.indexOf(expectedGuard) < body.indexOf('if (context == nullptr)'), `${label} 必须先检查输出指针`);
  }
});

test('resource handle 与指针必须先于 context 拒绝，敏感 close 保持 Core ordering', () => {
  const body = buildCAbiGlueBody({
    fn: { generatedCoreAnchor: 'ofsl::guard_fixture::close' },
    cAbi: {
      signature: 'ofsn_status_t ofsn_guard_fixture_close(const ofsn_context_t* context, ofsn_guard_fixture_handle_t* handle)',
      requiresAuth: true,
      contextDeclarationIndex: 0,
      requires: ['guard.fixture.close'],
      params: [{ name: 'handle', cName: 'handle', abiKind: 'resource', marshalKind: 'resource', cDecls: ['ofsn_guard_fixture_handle_t* handle'] }],
      explicitOutParams: [],
      returns: { abiKind: 'void', cDecls: [] },
    },
    context: { coreBinding: 'generated_core_anchor' },
  });
  const handleGuard = body.indexOf('if (handle == nullptr) return OFSN_ERR_NOT_INITIALIZED;');
  const authGuard = body.indexOf('if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;');
  assert.ok(handleGuard >= 0, 'resource handle 必须生成空指针检查');
  assert.ok(handleGuard < authGuard, 'resource handle 必须先于 context 校验');
  assert.match(body, /ofsl::guard_fixture::close\(context, handle\)/u,
    '敏感 close 必须将 context 传给唯一 Core anchor');

  const model = buildOperationModel({
    moduleName: 'guard_fixture',
    functionName: 'closeAsync',
    cSymbol: 'ofsn_guard_fixture_close_async',
    resultKind: 'void',
    publicOwner: 'GuardFixture',
    publicMethod: 'closeAsync',
    generatedCoreAnchor: 'ofsl::guard_fixture::closeAsync',
  });
  const operationCAbi = {
    cName: 'ofsn_guard_fixture_close_async',
    requiresAuth: true,
    requires: ['guard.fixture.close'],
    contextDeclarationIndex: 0,
    params: [{ name: 'handle', cName: 'handle', abiKind: 'resource', marshalKind: 'resource', cDecls: ['ofsn_guard_fixture_handle_t* handle'] }],
    explicitOutParams: [],
    returns: { abiKind: 'void', cDecls: [] },
  };
  const header = buildOperationCHeader({ model, cAbi: operationCAbi });
  const glue = buildOperationGlue({ model, cAbi: operationCAbi });
  assert.match(header, /ofsn_guard_fixture_close_async\(const ofsn_context_t\* context, ofsn_guard_fixture_handle_t\* handle,/u,
    'async public context 必须固定在绝对参数 0');
  const asyncHandleGuard = glue.indexOf('if (handle == nullptr) return OFSN_ERR_NOT_INITIALIZED;');
  const asyncAuthGuard = glue.indexOf('if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;');
  const asyncCoreCall = glue.indexOf('ofsl::guard_fixture::closeAsync(context, handle)');
  assert.ok(asyncHandleGuard >= 0 && asyncHandleGuard < asyncAuthGuard,
    'async resource handle 必须先于 context 校验');
  assert.ok(asyncAuthGuard < asyncCoreCall, 'async 权限校验必须先于 Core anchor 调用');
});

test('真实 C ABI 同步与 async 区分空资源、普通指针和权限失败，并保持失败输出', { timeout: 120_000 }, (t) => {
  const repoRoot = resolve(import.meta.dirname, '../..');
  const tempRoot = mkRepoTempDir(repoRoot, ['p42-null-resource-guard-fix-20261016'], 'guard');
  const fixtureRoot = resolve(tempRoot, 'fixture');
  mkdirSync(fixtureRoot);
  writeFileSync(resolve(tempRoot, 'README.md'),
    '# 空资源错误码回归\n\n本测试所有；fixture 为生成 C ABI 编译输入，结束清理；raw 保留实际编译与执行输出供批次复核。\n', 'utf8');
  t.after(() => cleanupRepoTempDir(repoRoot, fixtureRoot));
  const source = resolve(fixtureRoot, 'guard.cpp');
  const output = resolve(fixtureRoot, process.platform === 'win32' ? 'guard.exe' : 'guard');
  writeFileSync(source, runtimeGuardSource(), 'utf8');
  const sources = [source, resolve(repoRoot, 'cpp/runtime/ofsn_context.cpp')];
  const includeDirectories = [resolve(repoRoot, 'cpp/runtime')];
  const result = runNativeFixture({
    cwd: fixtureRoot, sources, includeDirectories, output,
    compileTimeout: 60_000, runTimeout: 30_000,
  });
  for (const [name, processResult] of Object.entries(result)) {
    if (!processResult) continue;
    writeFileSync(resolve(tempRoot, `${name}.stdout.raw`), processResult.stdout ?? '', 'utf8');
    writeFileSync(resolve(tempRoot, `${name}.stderr.raw`), processResult.stderr ?? '', 'utf8');
  }
  const diagnostic = (value) => [value?.error?.message, value?.stdout, value?.stderr].filter(Boolean).join('\n');
  assert.equal(result.compile.status, 0, diagnostic(result.compile));
  assert.equal(result.run?.status, 0, diagnostic(result.run));
});

function runtimeGuardSource() {
  const resource = { name: 'handle', cName: 'handle', abiKind: 'resource', marshalKind: 'resource', cDecls: ['ofsn_guard_fixture_handle_t* handle'] };
  const query = { name: 'query', cName: 'query', abiKind: 'bytes', marshalKind: 'buffer', cDecls: ['const uint8_t* query', 'uint64_t query_len'] };
  const returns = { abiKind: 'scalar', scalarDescriptor: { cType: 'uint64_t' }, cDecls: ['uint64_t* out_value'] };
  const readCAbi = {
    signature: 'ofsn_status_t fixture_read(const ofsn_context_t* context, ofsn_guard_fixture_handle_t* handle, const uint8_t* query, uint64_t query_len, uint64_t* out_value)',
    requiresAuth: true, requires: ['guard.fixture.read'], params: [resource, query], explicitOutParams: [], returns,
  };
  const body = (name, cAbi) => buildCAbiGlueBody({
    fn: { generatedCoreAnchor: `ofsl::guard_fixture::${name}` }, cAbi,
    context: { coreBinding: 'generated_core_anchor' },
  });
  const read = body('read', readCAbi);
  const close = body('close', {
    ...readCAbi, signature: 'ofsn_status_t fixture_close(const ofsn_context_t* context, ofsn_guard_fixture_handle_t* handle)',
    params: [resource], returns: { abiKind: 'void', cDecls: [] },
  });
  const optional = body('optional', {
    signature: 'ofsn_status_t fixture_optional(ofsn_guard_fixture_handle_t** out_handle, int32_t* out_present)',
    requiresAuth: false, requires: [], params: [], explicitOutParams: [],
    returns: { abiKind: 'resource', isOptionalReturn: true, cDecls: ['ofsn_guard_fixture_handle_t** out_handle', 'int32_t* out_present'] },
  });
  const model = buildOperationModel({
    moduleName: 'guard_fixture', functionName: 'readAsync', cSymbol: 'ofsn_guard_fixture_read_async',
    resultKind: 'scalar', publicOwner: 'GuardFixture', publicMethod: 'readAsync',
    generatedCoreAnchor: 'ofsl::guard_fixture::read',
  });
  const asyncCAbi = { ...readCAbi, cName: 'ofsn_guard_fixture_read_async' };
  return `#include <cassert>
#include <cstdint>
#include <cstring>
#include <limits>
#include <new>
#include <vector>
#include "ofsn_context.h"
struct ofsn_guard_fixture_handle_t {};
static int core_calls = 0;
namespace ofsl::guard_fixture {
ofsn_status_t read(const ofsn_context_t*, ofsn_guard_fixture_handle_t*, const uint8_t*, uint64_t length, uint64_t* output) {
  ++core_calls;
  if (length == 2) return OFSN_ERR_BUSY;
  *output = 73;
  return OFSN_OK;
}
ofsn_status_t close(const ofsn_context_t*, ofsn_guard_fixture_handle_t*) { ++core_calls; return OFSN_OK; }
ofsn_status_t optional(ofsn_guard_fixture_handle_t** output, int32_t* present) {
  ++core_calls; *output = nullptr; *present = 0; return OFSN_OK;
}
}
${read}
${close}
${optional}
${buildOperationCHeader({ model, cAbi: asyncCAbi })}
${buildOperationGlue({ model, cAbi: asyncCAbi })}
int main() {
  ofsn_guard_fixture_handle_t handle;
  uint8_t query[2]{1, 2};
  uint64_t output = 91;
  assert(fixture_read(nullptr, nullptr, query, 1, &output) == OFSN_ERR_NOT_INITIALIZED);
  assert(fixture_read(nullptr, nullptr, nullptr, 1, nullptr) == OFSN_ERR_NOT_INITIALIZED);
  assert(fixture_close(nullptr, nullptr) == OFSN_ERR_NOT_INITIALIZED);
  assert(core_calls == 0 && output == 91);
  assert(fixture_read(nullptr, &handle, nullptr, 1, &output) == OFSN_ERR_NULL_PTR);
  assert(fixture_read(nullptr, &handle, query, 1, nullptr) == OFSN_ERR_NULL_PTR);
  assert(fixture_read(nullptr, &handle, query, 1, &output) == OFSN_ERR_PERMISSION_DENIED);
  assert(core_calls == 0 && output == 91);
  const char permissions[] = "[\\"guard.fixture.read\\"]";
  ofsn_context_t* allowed = nullptr;
  ofsn_context_t* denied = nullptr;
  assert(ofsn_context_create_from_json(reinterpret_cast<const uint8_t*>(permissions), sizeof(permissions) - 1, &allowed) == OFSN_OK);
  assert(ofsn_context_create_from_json(reinterpret_cast<const uint8_t*>("[]"), 2, &denied) == OFSN_OK);
  assert(fixture_read(denied, &handle, query, 1, &output) == OFSN_ERR_PERMISSION_DENIED);
  assert(core_calls == 0 && output == 91);
  assert(fixture_read(allowed, &handle, query, 2, &output) == OFSN_ERR_BUSY);
  assert(core_calls == 1 && output == 91);
  assert(fixture_read(allowed, &handle, nullptr, 0, &output) == OFSN_OK);
  assert(core_calls == 2 && output == 73);
  assert(fixture_close(allowed, &handle) == OFSN_OK && core_calls == 3);
  ofsn_guard_fixture_handle_t* optional_handle = &handle;
  int32_t present = 91;
  assert(fixture_optional(nullptr, &present) == OFSN_ERR_NULL_PTR);
  assert(fixture_optional(&optional_handle, nullptr) == OFSN_ERR_NULL_PTR);
  assert(optional_handle == &handle && present == 91 && core_calls == 3);
  assert(fixture_optional(&optional_handle, &present) == OFSN_OK);
  assert(optional_handle == nullptr && present == 0 && core_calls == 4);
  ${model.handleType}* operation = nullptr;
  assert(ofsn_guard_fixture_read_async(nullptr, nullptr, query, 1, nullptr) == OFSN_ERR_NULL_PTR);
  assert(ofsn_guard_fixture_read_async(nullptr, nullptr, query, 1, &operation) == OFSN_ERR_NOT_INITIALIZED);
  assert(operation == nullptr && core_calls == 4);
  assert(ofsn_guard_fixture_read_async(nullptr, &handle, nullptr, 1, &operation) == OFSN_ERR_NULL_PTR);
  assert(ofsn_guard_fixture_read_async(nullptr, &handle, query, 1, &operation) == OFSN_ERR_PERMISSION_DENIED);
  assert(ofsn_guard_fixture_read_async(denied, &handle, query, 1, &operation) == OFSN_ERR_PERMISSION_DENIED);
  assert(operation == nullptr && core_calls == 4);
  output = 91;
  assert(ofsn_guard_fixture_read_async(allowed, &handle, query, 2, &operation) == OFSN_OK);
  assert(${model.takeSymbol}(operation, &output) == OFSN_ERR_BUSY);
  assert(output == 91 && core_calls == 5);
  assert(${model.destroySymbol}(operation) == OFSN_OK);
  assert(ofsn_guard_fixture_read_async(allowed, &handle, nullptr, 0, &operation) == OFSN_OK);
  assert(${model.takeSymbol}(operation, &output) == OFSN_OK);
  assert(output == 73 && core_calls == 6);
  assert(${model.destroySymbol}(operation) == OFSN_OK);
  assert(ofsn_context_destroy(denied) == OFSN_OK);
  assert(ofsn_context_destroy(allowed) == OFSN_OK);
}
`;
}
