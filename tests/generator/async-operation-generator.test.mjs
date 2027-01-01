import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { DEFAULT_OPERATION_OUTPUT_LIMIT_BYTES } from '../../scripts/generator/lib/operation-model.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { OfslWasmModule } from '@openfsn/ofsl-runtime';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function renderCppSdkText(context, failures) {
  return renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: `dist/cpp_sdk/${context.moduleName}/${context.sdkSurface}.hpp`,
    outputPath: resolve(repoRoot, 'temp', 'async-op-gen', context.moduleName, `${context.sdkSurface}.hpp`),
  }, context, failures).map((plan) => plan.text).join('\n');
}

test('Generator projects a V2 deferred operation family with one canonical C symbol', () => {
  for (const functionName of ['resolve', 'execute']) {
    const failures = [];
    const context = buildEmitContext({
      idl: asyncSingleFixtureIdl(functionName),
      requestedModuleName: 'async_fixture',
      sdkSurface: 'AsyncFixture',
      sdkTargetIds: ['ts', 'cpp_sdk'],
      deliveryProfile: 'test_fixture',
      coreBinding: 'generated_core_anchor',
    }, failures);
    const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
    const prefix = `ofsn_async_fixture_${functionName}_operation`;

    assert.deepEqual(failures, []);
    assert.equal(context.deferredOperationModels.length, 1);
    for (const suffix of ['_start', '_request_take', '_complete', '_poll', '_take', '_cancel', '_destroy']) {
      assert.match(header, new RegExp(`\\b${prefix}${suffix}\\b`));
    }
    assert.doesNotMatch(header, /_with_auth/);
  }
});

test('nullable JSON Future projects presence through the shared C ABI, C++ and TS wrappers', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: asyncNullableJsonFixtureIdl(),
    requestedModuleName: 'async_fixture',
    sdkSurface: 'AsyncFixture',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  const tsOwner = renderTemplate(
    'generator/templates/ts_sdk/sdk-owner.ejs',
    { ...context, tsSdkOwnerPart: context.tsSdkOwnerParts[0] },
    failures,
  );
  const cppSource = renderCppSdkText(context, failures);

  assert.deepEqual(failures, []);
  assert.equal(context.operationModels[0].resultKind, 'nullable_json');
  assert.equal(context.operationModels[0].nullableJson, true);
  assert.match(header, /resolve_operation_take_json\([^;]*int32_t\* out_present\)/u);
  assert.match(glue, /\*out_present = operation->result_present;/u);
  assert.match(glue, /&operation->result_present/u);
  assert.match(glue, /operation->result_present != 0 && operation->result_present != 1/u);
  assert.match(glue, /output_capacity < operation->output_length/u);
  assert.match(glue, /output_capacity < operation->output_length\) return OFSN_ERR_BUFFER_TOO_SMALL;[\s\S]*operation->state = .*_CONSUMED;/u);
  assert.doesNotMatch(glue, /physical_output/u);
  assert.match(tsOwner, /Promise<Uint8Array \| null>/u);
  assert.match(tsOwner, /callOptionalBytesVector\('ofsn_async_fixture_resolve_operation_take_json'/u);
  assert.doesNotMatch(tsOwner, /operation\.exports/u);
  assert.match(cppSource, /::openfsn::Result<::openfsn::Optional<::openfsn::Bytes>>/u);
  assert.match(cppSource, /ofsl_cap_ != 0U \? ofsl_buf_\.as<uint8_t>\(\) : &ofsl_empty_/u);
  const sdkMethod = context.functions[0].cAbi.sdk;
  assert.match(sdkMethod.v2WasmBody, /callOptionalBytesVector/u);
  assert.match(sdkMethod.v2WasmBody, /return null/u);
  assert.match(sdkMethod.v2WasmBody, /decodeOfslCanonicalJson/u);
  assert.doesNotMatch(sdkMethod.v2WasmBody, /rawOperation, outputPointer/u);
  assert.doesNotMatch(sdkMethod.v2WasmBody, /operation\.toError/u);
  assert.match(sdkMethod.cppReturnType, /::openfsn::Optional<.*AsyncResult>/u);
  assert.match(sdkMethod.cppBody, /int32_t ofsl_present_ = 0;/u);
  assert.match(sdkMethod.cppBody, /return R_::success\(::openfsn::nullopt\);/u);
  assert.match(sdkMethod.cppBody, /resolve_operation_take_json\(ofsl_guard_\.value, nullptr, 0U, &ofsl_len_, &ofsl_present_\)/u);
  assert.match(sdkMethod.cppBody, /if \(ofsl_present_ == 0\)[\s\S]*resolve_operation_take_json\(ofsl_guard_\.value, &ofsl_empty_, 0U, &ofsl_len_, &ofsl_present_\)/u);
  assert.match(sdkMethod.cppBody, /if \(ofsl_take_status_ != OFSN_OK\) return R_::failure\("async_fixture", ofsl_take_status_\);/u);
  assert.match(sdkMethod.cppBody, /::openfsn::decodeCanonicalJson<[^>]*AsyncResult>\(ofsl_raw_\.view\(\), ofsl_decoded_\)/u);
});

test('V2 deferred TS operation must forward the context descriptor first in canonical C ABI argument order', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: deferredAuthFixtureIdl(),
    requestedModuleName: 'deferred_auth_fixture',
    sdkSurface: 'DeferredAuthFixture',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  const tsOwner = renderTemplate(
    'generator/templates/ts_sdk/sdk-owner.ejs',
    { ...context, tsSdkOwnerPart: context.tsSdkOwnerParts[0] },
    failures,
  );
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  const cppSource = renderCppSdkText(context, failures);

  assert.deepEqual(failures, []);
  assert.match(tsOwner, /static async execute\(context: OfslContext, payload: Uint8Array\): Promise<Uint8Array> \{\s*return this\.__ofslDeferredScope_ofsn_deferred_auth_fixture_execute\(null, context, payload\);\s*\}/u);
  assert.match(tsOwner, /private static async __ofslDeferredScope_ofsn_deferred_auth_fixture_execute\(__ofslCallbackScope: \(OfslDeferredRequestTakeResult\['scope'\] & \{ readonly wasm: OfslWasmModule \}\) \| null, context: OfslContext, payload: Uint8Array\): Promise<Uint8Array> \{[\s\S]*?inputs: \[context, __ofslCallbackScope\?\.ownerToken \?\? 0n, __ofslCallbackScope\?\.generation \?\? 0n, __ofslCallbackScope\?\.requestToken \?\? 0n, __ofslCallbackScope\?\.causalToken \?\? 0n, payload\]/u);
  assert.match(header, /execute_operation_start\(const ofsn_context_t\* context, uint64_t scope_owner_token/u);
  const startIndex = glue.indexOf('ofsn_deferred_auth_fixture_execute_operation_start(');
  const startBody = glue.slice(startIndex);
  const permissionIndex = startBody.indexOf('ofsn_context_has_permission');
  const insertionIndex = startBody.indexOf('beginWithRequest');
  const anchorIndex = startBody.indexOf('ofsl::deferred_auth_fixture::execute(&invocation)');
  assert.ok(startIndex >= 0 && permissionIndex >= 0 && insertionIndex > permissionIndex && anchorIndex > insertionIndex,
    'deferred start 必须先做 canonical context permission check，再建 operation 并调用唯一 Core anchor');
  assert.match(cppSource, /execute_operation_start\(context\.nativeHandle\(\), 0U, 0U, 0U, 0U, ofsl_payload_buf_, ofsl_payload_len_/u);
  assert.doesNotMatch(tsOwner, /auth\.handle/);
});

test('async raw composite carrier 不得生成不可达 typed canonical adapter', (t) => {
  const failures = [];
  const context = buildEmitContext({
    idl: asyncCompositeFixtureIdl(),
    requestedModuleName: 'async_fixture',
    sdkSurface: 'AsyncFixture',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);

  assert.deepEqual(failures, []);
  assert.doesNotMatch(glue, /lowerAsyncCompositeOptionsCanonicalValue|raiseAsyncCompositeResultCanonicalValue/);

  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，已完成 async raw composite carrier 渲染检查');
    return;
  }
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(resolve(tempParent, 'async-composite-carrier-'));
  const sourceDir = resolve(tempDir, 'dist', 'cpp', 'async_fixture');
  mkdirSync(sourceDir, { recursive: true });
  mkdirSync(resolve(tempDir, 'cpp', 'core', 'async_fixture'), { recursive: true });
  try {
    writeFileSync(resolve(sourceDir, 'ofsn_async_fixture.h'), `${header.trim()}\n`, 'utf8');
    writeFileSync(resolve(tempDir, 'cpp', 'core', 'async_fixture', 'async_fixture_core.h'), '#pragma once\n', 'utf8');
    const sourcePath = resolve(sourceDir, 'probe.cpp');
    const objectPath = resolve(tempDir, process.platform === 'win32' ? 'probe.obj' : 'probe.o');
    writeFileSync(sourcePath, `#include "ofsn_async_fixture.h"\n${glue}\n`, 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', '/c', `/I${sourceDir}`, `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${objectPath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-c', '-I', sourceDir, '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', objectPath];
    let result;
    if (compiler.kind === 'cl' && compiler.batchPath) {
      const compileScript = resolve(tempDir, 'compile.cmd');
      writeFileSync(compileScript, [
        '@echo off',
        `call "${compiler.batchPath}"`,
        'if errorlevel 1 exit /b 1',
        `"${compiler.command}" ${args.map((arg) => /[\s"]/.test(arg) && !arg.startsWith('/I') && !arg.startsWith('/Fo:') ? `"${arg}"` : arg).join(' ')}`,
        'exit /b %errorlevel%',
        '',
      ].join('\r\n'), 'utf8');
      result = spawnSync(compiler.shell, ['/d', '/c', compileScript], { cwd: repoRoot, encoding: 'utf8', shell: false });
    } else {
      result = spawnSync(compiler.command, args, { cwd: repoRoot, encoding: 'utf8', shell: false, env: compiler.env });
    }
    assert.equal(result.status, 0, [result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('真实 C API/glue/TS/C++ 模板 fixture 必须闭合 async operation surface', (t) => {
  const failures = [];
  const context = buildEmitContext({
    idl: asyncSingleFixtureIdl('execute'),
    requestedModuleName: 'async_fixture',
    sdkSurface: 'AsyncFixture',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  const owner = context.tsSdkOwnerParts[0];
  const tsOwner = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', { ...context, tsSdkOwnerPart: owner }, failures);
  const cppSdkText = renderCppSdkText(context, failures);

  assert.deepEqual(failures, []);
  assert.equal(DEFAULT_OPERATION_OUTPUT_LIMIT_BYTES, 1024 * 1024);
  assert.match(glue, /ofsn_async_fixture_execute_operation_destroy/);
  assert.match(tsOwner, /class ExecuteDeferredOperation/);
  assert.doesNotMatch(tsOwner, /export class ExecuteDeferredOperation/);
  assert.match(tsOwner, /private constructor\(private readonly wasm: OfslWasmModule/);
  assert.match(tsOwner, /static async execute\(context: OfslContext, payload: Uint8Array\): Promise<Uint8Array> \{\s*return this\.__ofslDeferredScope_ofsn_async_fixture_execute\(null, context, payload\);\s*\}/u);
  assert.match(tsOwner, /private static async __ofslDeferredScope_ofsn_async_fixture_execute\(__ofslCallbackScope: \(OfslDeferredRequestTakeResult\['scope'\] & \{ readonly wasm: OfslWasmModule \}\) \| null, context: OfslContext, payload: Uint8Array\): Promise<Uint8Array> \{[\s\S]*?inputs: \[context, __ofslCallbackScope\?\.ownerToken \?\? 0n, __ofslCallbackScope\?\.generation \?\? 0n, __ofslCallbackScope\?\.requestToken \?\? 0n, __ofslCallbackScope\?\.causalToken \?\? 0n, payload\]/u);
  assert.doesNotMatch(tsOwner, /auth\.handle/);
  assert.doesNotMatch(tsOwner, /_with_auth/);
  assert.match(cppSdkText, /class ExecuteDeferredOperation final/);
  assert.match(cppSdkText, /ExecuteDeferredOperation::destroy/);

  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，已完成真实 glue/header/template 渲染检查');
    return;
  }
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(resolve(tempParent, 'async-operation-'));
  const sourceDir = resolve(tempDir, 'dist', 'cpp', 'async_fixture');
  mkdirSync(sourceDir, { recursive: true });
  mkdirSync(resolve(tempDir, 'cpp', 'core', 'async_fixture'), { recursive: true });
  try {
    writeFileSync(resolve(sourceDir, 'ofsn_async_fixture.h'), `${header.trim()}\n`, 'utf8');
    writeFileSync(resolve(tempDir, 'cpp', 'core', 'async_fixture', 'async_fixture_core.h'), '#pragma once\n', 'utf8');
    writeFileSync(resolve(sourceDir, 'probe.cpp'), `#include "ofsn_async_fixture.h"\n${glue}\n`, 'utf8');
    const objectPath = resolve(tempDir, process.platform === 'win32' ? 'probe.obj' : 'probe.o');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', '/c', `/I${sourceDir}`, `/I${resolve(repoRoot, 'cpp/runtime')}`, resolve(sourceDir, 'probe.cpp'), `/Fo:${objectPath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-c', '-I', sourceDir, '-I', resolve(repoRoot, 'cpp/runtime'), resolve(sourceDir, 'probe.cpp'), '-o', objectPath];
    let result;
    if (compiler.kind === 'cl' && compiler.batchPath) {
      const compileScript = resolve(tempDir, 'compile.cmd');
      writeFileSync(compileScript, [
        '@echo off',
        `call "${compiler.batchPath}"`,
        'if errorlevel 1 exit /b 1',
        `"${compiler.command}" ${args.map((arg) => /[\s"]/.test(arg) && !arg.startsWith('/I') && !arg.startsWith('/Fo:')
          ? `"${arg}"`
          : arg).join(' ')}`,
        'exit /b %errorlevel%',
        '',
      ].join('\r\n'), 'utf8');
      result = spawnSync(compiler.shell, ['/d', '/c', compileScript], {
        cwd: repoRoot,
        encoding: 'utf8',
        shell: false,
      });
    } else {
      result = spawnSync(compiler.command, args, {
        cwd: repoRoot,
        encoding: 'utf8',
        shell: false,
        env: compiler.env,
      });
    }
    assert.equal(result.status, 0, [result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('V2 deferred operation keeps native start/poll/take/destroy lifecycle', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器，无法执行 V2 deferred operation runtime fixture');
    return;
  }
  const failures = [];
  const context = buildEmitContext({
    idl: asyncSingleFixtureIdl('resolve'),
    requestedModuleName: 'async_fixture',
    sdkSurface: 'AsyncFixture',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  assert.deepEqual(failures, []);
  assert.match(header, /ofsn_async_fixture_resolve_operation_start\(/);
  assert.doesNotMatch(header, /_with_auth/);
  assert.match(glue, /ofsn_async_fixture_resolve_operation_request_take/);

  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(resolve(tempParent, 'async-operation-runtime-'));
  const sourceDir = resolve(tempDir, 'dist', 'cpp', 'async_fixture');
  mkdirSync(sourceDir, { recursive: true });
  mkdirSync(resolve(tempDir, 'cpp', 'core', 'async_fixture'), { recursive: true });
  try {
    writeFileSync(resolve(sourceDir, 'ofsn_async_fixture.h'), `${header.trim()}\n`, 'utf8');
    writeFileSync(resolve(tempDir, 'cpp', 'core', 'async_fixture', 'async_fixture_core.h'), '#pragma once\n', 'utf8');
    const source = `#include "ofsn_async_fixture.h"
#include <cstdint>
#include <cstring>
#include <vector>

${glue}

namespace ofsl::async_fixture {
ofsn_status_t resolve(ofsl::runtime::DeferredCoreInvocation* invocation) noexcept {
  if (invocation == nullptr) return OFSN_ERR_NULL_PTR;
  if (invocation->phase == ofsl::runtime::DeferredCorePhase::complete) {
    invocation->result = invocation->response;
    return OFSN_OK;
  }
  if (invocation->inputs.empty()) return OFSN_ERR_INVALID_ARG;
  if (invocation->phase == ofsl::runtime::DeferredCorePhase::start) {
    invocation->request = invocation->inputs.front().value;
    invocation->continuation = {1};
    invocation->pending = true;
    return OFSN_OK;
  }
  invocation->result = invocation->inputs.front().value;
  return OFSN_OK;
}
}

int main() {
  const char request[] = "input";
  ofsn_async_fixture_resolve_operation_t* operation = nullptr;
  if (ofsn_async_fixture_resolve_operation_start(0, 0, 0, 0, request, 5, &operation) != OFSN_OK || operation == nullptr) return 10;
  ofsn_async_fixture_resolve_operation_t_state state{};
  if (ofsn_async_fixture_resolve_operation_poll(operation, &state) != OFSN_OK
      || state != OFSN_ASYNC_FIXTURE_DEFERRED_OPERATION_PENDING) return 11;

  std::uint64_t request_length = 0;
  std::uint64_t owner_token = 0;
  std::uint64_t generation = 0;
  std::uint64_t request_token = 0;
  std::uint64_t causal_token = 0;
  if (ofsn_async_fixture_resolve_operation_request_take(operation, nullptr, 0, &request_length,
      &owner_token, &generation, &request_token, &causal_token) != OFSN_OK || request_length == 0) return 12;
  std::vector<std::uint8_t> request_bytes(static_cast<std::size_t>(request_length));
  if (ofsn_async_fixture_resolve_operation_request_take(operation, request_bytes.data(), request_bytes.size(),
      &request_length, &owner_token, &generation, &request_token, &causal_token) != OFSN_OK) return 13;

  const std::uint8_t output[] = {111, 107};
  if (ofsn_async_fixture_resolve_operation_complete(operation, owner_token, generation, request_token,
      causal_token, output, sizeof(output), OFSN_OK) != OFSN_OK) return 14;
  if (ofsn_async_fixture_resolve_operation_poll(operation, &state) != OFSN_OK
      || state != OFSN_ASYNC_FIXTURE_DEFERRED_OPERATION_READY) return 15;
  std::uint8_t result[2]{};
  std::uint64_t result_length = 0;
  if (ofsn_async_fixture_resolve_operation_take(operation, result, sizeof(result), &result_length) != OFSN_OK
      || result_length != sizeof(output) || std::memcmp(result, output, sizeof(output)) != 0) return 16;
  if (ofsn_async_fixture_resolve_operation_destroy(operation) != OFSN_OK) return 17;
  return 0;
}
`;
    const sourcePath = resolve(sourceDir, 'probe.cpp');
    const executablePath = resolve(tempDir, process.platform === 'win32' ? 'async-operation-runtime.exe' : 'async-operation-runtime');
    writeFileSync(sourcePath, source, 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', `/I${sourceDir}`, `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${resolve(tempDir, 'probe.obj')}`, `/Fe:${executablePath}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-I', sourceDir, '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', executablePath];
    let result;
    if (compiler.kind === 'cl' && compiler.batchPath) {
      const compileScript = resolve(tempDir, 'build.cmd');
      writeFileSync(compileScript, [
        '@echo off',
        `call "${compiler.batchPath}"`,
        'if errorlevel 1 exit /b 1',
        `"${compiler.command}" ${args.map((arg) => /[\\s"]/.test(arg) && !arg.startsWith('/I') && !arg.startsWith('/Fe:') ? `"${arg}"` : arg).join(' ')}`,
        'exit /b %errorlevel%',
        '',
      ].join('\r\n'), 'utf8');
      result = spawnSync(compiler.shell, ['/d', '/c', compileScript], { cwd: repoRoot, encoding: 'utf8', shell: false });
    } else {
      result = spawnSync(compiler.command, args, { cwd: repoRoot, encoding: 'utf8', shell: false, env: compiler.env });
    }
    assert.equal(result.status, 0, [result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n'));
    const run = spawnSync(executablePath, [], { cwd: repoRoot, encoding: 'utf8', shell: false });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('WASM async operation surface 必须通过真实 JS mock exports 完成 start/poll/take/destroy', async () => {
  const heap = new Uint8Array(64 * 1024);
  const view = new DataView(heap.buffer);
  let nextPointer = 64;
  let destroyCalls = 0;
  const allocate = (size) => {
    const pointer = nextPointer;
    nextPointer += Math.max(Number(size), 1);
    return pointer;
  };
  const instance = {
    HEAPU8: heap,
    ofsn_alloc: allocate,
    ofsn_free: () => {},
    ofsn_async_fixture_resolve: (_input, _inputLength, outOperation) => {
      assert.deepEqual([...heap.slice(Number(_input), Number(_input) + Number(_inputLength))], [118, 97, 108, 117, 101]);
      view.setUint32(Number(outOperation), 0x100, true);
      return 0;
    },
    ofsn_async_fixture_resolve_operation_poll: (_operation, outState) => {
      view.setInt32(Number(outState), 1, true);
      return 0;
    },
    ofsn_async_fixture_resolve_operation_take_json: (_operation, output, capacity, outLength) => {
      view.setBigUint64(Number(outLength), 2n, true);
      if (Number(output) === 0 && Number(capacity) === 0) return 0;
      if (Number(capacity) < 2) return -3;
      heap.set([111, 107], Number(output));
      return 0;
    },
    ofsn_async_fixture_resolve_operation_destroy: () => {
      destroyCalls += 1;
      return 0;
    },
  };
  const wasm = new OfslWasmModule('async_fixture', instance);
  const operation = await wasm.callNoHandle(
    'ofsn_async_fixture_resolve',
    [new TextEncoder().encode('value')],
    { kind: 'resource' },
  );
  assert.equal(operation, 0x100);
  const state = await wasm.callNoHandle(
    'ofsn_async_fixture_resolve_operation_poll',
    [operation],
    { outputs: [{ name: 'state', kind: 'int32' }] },
  );
  assert.equal(state.state, 1);
  const output = await wasm.callBytesVector(
    'ofsn_async_fixture_resolve_operation_take_json',
    operation,
    [],
  );
  assert.deepEqual([...output], [111, 107]);
  await wasm.destroyHandle('ofsn_async_fixture_resolve_operation_destroy', operation);
  assert.equal(destroyCalls, 1);
});

function asyncFixtureIdl() {
  return {
    idlVersion: '2.0.0',
    module: 'async_fixture',
    namespace: 'ofsl.async_fixture',
    types: {},
    errors: { values: [] },
    services: {
      AsyncFixture: {
        lifecycle: { create: true, destroy: true },
        functions: {
          resolve: {
            params: [{ name: 'value', type: { type: 'string', ownership: 'borrow' } }],
            returns: { type: 'string', ownership: 'caller' },
            errors: [],
            action: 'add',
            exposure: 'portable_api',
            publicOwner: 'async_fixture.AsyncFixture',
            publicSubject: 'async_fixture',
            publicVerb: 'resolve',
            cSymbol: 'ofsn_async_fixture_resolve',
            publicMethod: 'resolve',
            attributes: { async: true, deferred: true, requires: [], thread_safe: true },
            generatedCoreAnchor: 'ofsl::async_fixture::resolve',
          },
          execute: {
            params: [{ name: 'payload', type: { type: 'bytes', ownership: 'borrow' } }],
            returns: { type: 'bytes', ownership: 'caller' },
            errors: [],
            action: 'add',
            exposure: 'portable_api',
            publicOwner: 'async_fixture.AsyncFixture',
            publicSubject: 'async_fixture',
            publicVerb: 'execute',
            cSymbol: 'ofsn_async_fixture_execute',
            publicMethod: 'execute',
            attributes: { async: true, deferred: true, requires: ['network.capability.read'], thread_safe: true },
            generatedCoreAnchor: 'ofsl::async_fixture::execute',
          },
        },
      },
    },
    encoding: { composite: 'utf8_json' },
  };
}

function asyncSingleFixtureIdl(functionName) {
  const idl = asyncFixtureIdl();
  const fn = idl.services.AsyncFixture.functions[functionName];
  idl.services.AsyncFixture.functions = { [functionName]: fn };
  return idl;
}

function asyncNullableJsonFixtureIdl() {
  const idl = asyncSingleFixtureIdl('resolve');
  idl.types = {
    AsyncResult: {
      kind: 'struct',
      fields: [{ name: 'id', type: { type: 'string' } }],
      exposure: 'value_type',
      action: 'add',
      publicOwner: 'async_fixture.AsyncResult',
    },
  };
  const fn = idl.services.AsyncFixture.functions.resolve;
  fn.attributes = { async: true, capture_entry_time: true, requires: [], thread_safe: true };
  fn.returns = { type: 'optional', item: { type: 'AsyncResult' } };
  return idl;
}

function deferredAuthFixtureIdl() {
  return {
    idlVersion: '2.0.0',
    module: 'deferred_auth_fixture',
    namespace: 'ofsl.deferred_auth_fixture',
    types: {},
    errors: { values: [] },
    services: {
      DeferredAuthFixture: {
        lifecycle: { create: true, destroy: true },
        functions: {
          execute: {
            params: [{ name: 'payload', type: { type: 'bytes', ownership: 'borrow' } }],
            returns: { type: 'bytes', ownership: 'caller' },
            errors: [],
            action: 'add',
            exposure: 'portable_api',
            publicOwner: 'deferred_auth_fixture.DeferredAuthFixture',
            publicSubject: 'deferred_auth_fixture',
            publicVerb: 'execute',
            cSymbol: 'ofsn_deferred_auth_fixture_execute',
            publicMethod: 'execute',
            attributes: { async: true, deferred: true, requires: ['network.capability.read'], thread_safe: true },
            generatedCoreAnchor: 'ofsl::deferred_auth_fixture::execute',
          },
        },
      },
    },
    encoding: { composite: 'utf8_json' },
  };
}

function asyncAnchorFixtureIdl() {
  const idl = asyncFixtureIdl();
  idl.services.AsyncFixture.functions.resolve.generatedCoreAnchor = 'ofsl::async_fixture::resolve';
  idl.services.AsyncFixture.functions.execute.generatedCoreAnchor = 'ofsl::async_fixture::execute';
  return idl;
}

function asyncCompositeFixtureIdl() {
  const idl = asyncFixtureIdl();
  idl.types = {
    AsyncCompositeOptions: {
      kind: 'struct',
      fields: [{ name: 'timeoutMs', type: { type: 'uint32' } }],
      exposure: 'value_type',
      action: 'add',
      publicOwner: 'async_fixture.AsyncCompositeOptions',
    },
    AsyncCompositeResult: {
      kind: 'struct',
      fields: [{ name: 'value', type: { type: 'string' } }],
      exposure: 'value_type',
      action: 'add',
      publicOwner: 'async_fixture.AsyncCompositeResult',
    },
  };
  idl.services.AsyncFixture.functions = {
    resolve: {
      ...idl.services.AsyncFixture.functions.resolve,
      params: [{ name: 'options', type: { type: 'AsyncCompositeOptions' } }],
      returns: { type: 'AsyncCompositeResult' },
      generatedCoreAnchor: 'ofsl::async_fixture::resolve',
    },
  };
  return idl;
}

function findCompiler() {
  const visualStudioCl = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC\\14.44.35207\\bin\\Hostx64\\x64\\cl.exe';
  if (existsSync(visualStudioCl)) {
    const visualStudioRoot = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools';
    const batchPath = [
      `${visualStudioRoot}\\VC\\Auxiliary\\Build\\vcvars64.bat`,
      `${visualStudioRoot}\\Common7\\Tools\\VsDevCmd.bat`,
    ].find((candidate) => existsSync(candidate));
    if (!batchPath) {
      throw new Error('发现 Visual Studio cl.exe，但未发现可加载的 x64 开发环境脚本');
    }
    return { command: visualStudioCl, kind: 'cl', batchPath, shell: process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe' };
  }
  const candidates = process.platform === 'win32'
    ? [
        { command: 'clang++', kind: 'clang++' },
        { command: 'g++', kind: 'g++' },
        { command: 'c++', kind: 'c++' },
        { command: 'cl', kind: 'cl' },
      ]
    : [
        { command: 'clang++', kind: 'clang++' },
        { command: 'g++', kind: 'g++' },
        { command: 'c++', kind: 'c++' },
      ];
  return candidates.find((candidate) => {
    const result = spawnSync(candidate.command, candidate.kind === 'cl' ? ['/nologo'] : ['--version'], {
      encoding: 'utf8',
      shell: false,
    });
    return result.error?.code !== 'ENOENT'
      ? { ...candidate, env: process.env }
      : false;
  }) ?? null;
}

test('受控 future 根据 ABI 元数据复制输入并经宿主持有资源', async () => {
  const { readFileSync } = await import('node:fs');
  const { buildScheduledOperation } = await import('../../scripts/generator/lib/operation-scheduling.mjs');
  const idl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/database/database.json'), 'utf8'));
  const failures = [];
  const context = buildEmitContext({ idl, requestedModuleName: 'database', sdkSurface: 'Database',
    sdkTargetIds: [], deliveryProfile: 'module', coreBinding: 'generated_core_anchor' }, failures);
  assert.deepEqual(failures, []);
  const fn = context.functions.find((value) => value.cAbi?.cName === 'ofsn_database_session_query');
  assert.ok(fn);
  const param = fn.cAbi.params.find((value) => value.cName === 'parameters');
  const plan = buildScheduledOperation({ model: fn.operationModel, cAbi: fn.cAbi,
    canonicalInputNames: new Map([[param, 'parameters_typed']]), entryTimeName: 'entry_time',
    anchorCall: '    operation_status = 0;', statePrefix: 'OFSN_DATABASE_OPERATION' });
  assert.ok(plan);
  assert.match(plan.prepare, /ofsl_validation_resource_acquire\("DatabaseSessionRef", session/u);
  assert.match(plan.prepare, /statement_id_copy\.assign\(statement_id,/u);
  assert.match(plan.prepare, /parameters_typed_held = std::move\(parameters_typed\)/u);
  assert.match(plan.callback, /ofsl_validation_resource_activate\(operation->session_lease, operation,/u);
  assert.match(plan.fields, /ofsl_validation_resource_release\(session_lease\)/u);
  assert.equal(buildScheduledOperation({ model: fn.operationModel, cAbi: { params: [
    { cName: 'unknown', cDecls: ['void* unknown'], abiKind: 'pointer' },
  ] }, canonicalInputNames: new Map(), entryTimeName: null, anchorCall: '', statePrefix: 'OFSN_TEST' }), null);
});
