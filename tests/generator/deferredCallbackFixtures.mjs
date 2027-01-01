import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runCommandResult } from '../framework/run-command.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const deferredCallbackCanonicalVector = Object.freeze({
  request: '{"q":1}',
  response: '{"text":"ok"}',
});

export function buildWasmProbeSource() {
  return `#include "ofsn_language.h"
#include "ofsn_alloc.h"
#include "ofsn_deferred_completion.hpp"
#include "language_core.h"

#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <vector>

struct ofsn_language {
  std::uint64_t test_token = 1;
};

namespace {
ofsn_language testLanguage{};
std::uint64_t scopeOwner = 0;
std::uint64_t scopeGeneration = 0;
std::uint64_t scopeRequest = 0;
std::uint64_t scopeCausal = 0;
std::int32_t reentryStatus = OFSN_ERR_INTERNAL;
std::int32_t reentryCount = 0;
std::vector<std::uint8_t> reentryRequest;
}

extern "C" void* ofsn_alloc(std::uint64_t size) {
  return std::malloc(static_cast<std::size_t>(size));
}

extern "C" void ofsn_free(void* pointer) {
  std::free(pointer);
}

extern "C" const char* ofsn_status_message_get(ofsn_status_t status) {
  switch (status) {
#define OFSN_STATUS_MESSAGE_CASES
#include "ofsn_status_global_errors.inc"
#undef OFSN_STATUS_MESSAGE_CASES
#define OFSN_STATUS_MESSAGE_CASES
#include "ofsn_status_all_errors.inc"
#undef OFSN_STATUS_MESSAGE_CASES
    default: return "unknown status";
  }
}

extern "C" const char* ofsn_status_name_get(ofsn_status_t status) {
  switch (status) {
#define OFSN_STATUS_NAME_CASES
#include "ofsn_status_global_errors.inc"
#undef OFSN_STATUS_NAME_CASES
#define OFSN_STATUS_NAME_CASES
#include "ofsn_status_all_errors.inc"
#undef OFSN_STATUS_NAME_CASES
    default: return "OFSN_ERR_UNKNOWN";
  }
}

extern "C" void ofsl_deferred_callback_probe_set_scope(
    std::uint64_t owner, std::uint64_t generation, std::uint64_t request, std::uint64_t causal,
    const std::uint8_t* input, std::uint64_t inputLength) {
  scopeOwner = owner;
  scopeGeneration = generation;
  scopeRequest = request;
  scopeCausal = causal;
  reentryRequest.clear();
  if (input != nullptr && inputLength != 0) reentryRequest.assign(input, input + inputLength);
}

extern "C" std::int32_t ofsl_deferred_callback_probe_reentry_status() {
  return reentryStatus;
}

extern "C" std::int32_t ofsl_deferred_callback_probe_reentry_count() {
  return reentryCount;
}

namespace ofsl::language {
ofsn_status_t create(ofsn_language_t** output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = &testLanguage;
  return OFSN_OK;
}

ofsn_status_t configure(ofsn_language_t* language, const std::uint8_t*, std::uint64_t) noexcept {
  return language == nullptr ? OFSN_ERR_NOT_INITIALIZED : OFSN_OK;
}

ofsn_status_t trans(ofsl::runtime::DeferredCoreInvocation* invocation) noexcept {
  if (invocation == nullptr) return OFSN_ERR_NULL_PTR;
  if (invocation->phase == ofsl::runtime::DeferredCorePhase::start) {
    if (invocation->inputs.size() < 2) return OFSN_ERR_INVALID_ARG;
    invocation->request = invocation->inputs[1].value;
    invocation->continuation = {'c'};
    invocation->pending = true;
    return OFSN_OK;
  }
  if (invocation->phase == ofsl::runtime::DeferredCorePhase::complete) {
    invocation->result = invocation->response;
    invocation->resultPresent = true;
    ++reentryCount;
    ofsn_language_trans_operation_t* nested = nullptr;
    reentryStatus = ofsn_language_trans_operation_start(
        scopeOwner, scopeGeneration, scopeRequest, scopeCausal, &testLanguage,
        reentryRequest.empty() ? nullptr : reentryRequest.data(),
        static_cast<std::uint64_t>(reentryRequest.size()), nullptr, 0, &nested);
    if (nested != nullptr) (void)ofsn_language_trans_operation_destroy(nested);
    return invocation->responseStatus;
  }
  invocation->result = invocation->inputs.size() < 2
      ? std::vector<std::uint8_t>{}
      : invocation->inputs[1].value;
  invocation->resultPresent = true;
  return OFSN_OK;
}

ofsn_status_t destroy(ofsn_language_t* language) noexcept {
  return language == &testLanguage ? OFSN_OK : OFSN_ERR_NOT_INITIALIZED;
}
}
`;
}

export function createWasmApi(wasm) {
  const encoder = new TextEncoder();
  const symbols = {
    languageCreate: wasm._ofsn_language_create,
    languageDestroy: wasm._ofsn_language_destroy,
    start: wasm._ofsn_language_trans_operation_start,
    requestTake: wasm._ofsn_language_trans_operation_request_take,
    complete: wasm._ofsn_language_trans_operation_complete,
    poll: wasm._ofsn_language_trans_operation_poll,
    take: wasm._ofsn_language_trans_operation_take,
    cancel: wasm._ofsn_language_trans_operation_cancel,
    destroy: wasm._ofsn_language_trans_operation_destroy,
    allocate: wasm._ofsn_alloc,
    free: wasm._ofsn_free,
  };
  for (const [name, value] of Object.entries(symbols)) assert.equal(typeof value, 'function', `missing real WASM export ${name}`);
  const probe = {
    setScope: wasm._ofsl_deferred_callback_probe_set_scope,
    reentryStatus: wasm._ofsl_deferred_callback_probe_reentry_status,
    reentryCount: wasm._ofsl_deferred_callback_probe_reentry_count,
  };
  for (const [name, value] of Object.entries(probe)) assert.equal(typeof value, 'function', `missing test-only WASM export ${name}`);

  const allocate = (size) => {
    const pointer = symbols.allocate(BigInt(size));
    assert.ok(Number.isInteger(pointer) && pointer > 0, `ofsn_alloc(${size}) returned an invalid pointer`);
    return pointer;
  };
  const free = (pointer) => symbols.free(pointer);
  const readU64 = (pointer) => new DataView(wasm.HEAPU8.buffer).getBigUint64(pointer, true);
  const writeBytes = (bytes) => {
    const pointer = allocate(bytes.length);
    wasm.HEAPU8.set(bytes, pointer);
    return pointer;
  };
  const statusPointer = () => allocate(8);

  function createLanguage() {
    const handlePointer = allocate(4);
    wasm.HEAPU8.fill(0, handlePointer, handlePointer + 4);
    const status = symbols.languageCreate(handlePointer);
    const language = new DataView(wasm.HEAPU8.buffer).getUint32(handlePointer, true);
    free(handlePointer);
    return { status, language };
  }

  function start(language, request, scope = null) {
    const requestBytes = encoder.encode(request);
    const requestPointer = writeBytes(requestBytes);
    const operationPointer = allocate(4);
    wasm.HEAPU8.fill(0, operationPointer, operationPointer + 4);
    const status = symbols.start(
      scope?.ownerToken ?? 0n,
      scope?.generation ?? 0n,
      scope?.requestToken ?? 0n,
      scope?.causalToken ?? 0n,
      language,
      requestPointer,
      BigInt(requestBytes.length),
      0,
      0n,
      operationPointer,
    );
    const operation = new DataView(wasm.HEAPU8.buffer).getUint32(operationPointer, true);
    free(requestPointer);
    free(operationPointer);
    return { status, operation };
  }

  function requestTake(operation) {
    const lengthPointer = statusPointer();
    const scopePointer = allocate(32);
    wasm.HEAPU8.fill(0, lengthPointer, lengthPointer + 8);
    wasm.HEAPU8.fill(0, scopePointer, scopePointer + 32);
    const readScope = () => ({
      ownerToken: readU64(scopePointer),
      generation: readU64(scopePointer + 8),
      requestToken: readU64(scopePointer + 16),
      causalToken: readU64(scopePointer + 24),
    });
    const queryStatus = symbols.requestTake(operation, 0, 0n, lengthPointer,
      scopePointer, scopePointer + 8, scopePointer + 16, scopePointer + 24);
    assert.equal(queryStatus, 0, 'request_take length/token query must succeed');
    const length = Number(readU64(lengthPointer));
    const requestPointer = allocate(length);
    const status = symbols.requestTake(operation, requestPointer, BigInt(length), lengthPointer,
      scopePointer, scopePointer + 8, scopePointer + 16, scopePointer + 24);
    assert.equal(status, 0, 'request_take byte copy must succeed');
    const bytes = wasm.HEAPU8.slice(requestPointer, requestPointer + length);
    const scope = readScope();
    free(requestPointer);
    free(scopePointer);
    free(lengthPointer);
    return { bytes, scope };
  }

  function complete(operation, scope, output) {
    const outputBytes = encoder.encode(output);
    const outputPointer = writeBytes(outputBytes);
    try {
      return symbols.complete(operation, scope.ownerToken, scope.generation, scope.requestToken,
        scope.causalToken, outputPointer, BigInt(outputBytes.length), 0);
    } finally {
      free(outputPointer);
    }
  }

  function poll(operation) {
    const outputPointer = allocate(4);
    wasm.HEAPU8.fill(0, outputPointer, outputPointer + 4);
    const status = symbols.poll(operation, outputPointer);
    assert.equal(status, 0, 'poll must succeed for a live operation');
    const state = new DataView(wasm.HEAPU8.buffer).getInt32(outputPointer, true);
    free(outputPointer);
    return state;
  }

  function take(operation) {
    const lengthPointer = statusPointer();
    wasm.HEAPU8.fill(0, lengthPointer, lengthPointer + 8);
    const queryStatus = symbols.take(operation, 0, 0n, lengthPointer);
    assert.equal(queryStatus, 0, 'take length query must succeed');
    const length = Number(readU64(lengthPointer));
    const outputPointer = allocate(length);
    const status = symbols.take(operation, outputPointer, BigInt(length), lengthPointer);
    assert.equal(status, 0, 'take byte copy must succeed');
    const output = wasm.HEAPU8.slice(outputPointer, outputPointer + length);
    free(outputPointer);
    free(lengthPointer);
    return output;
  }

  return {
    createLanguage,
    destroyLanguage: (language) => symbols.languageDestroy(language),
    start,
    requestTake,
    complete,
    poll,
    take,
    cancel: (operation) => symbols.cancel(operation),
    destroy: (operation) => symbols.destroy(operation),
    setScope: (scope, request) => {
      const requestBytes = encoder.encode(request);
      const requestPointer = writeBytes(requestBytes);
      try {
        probe.setScope(scope.ownerToken, scope.generation, scope.requestToken, scope.causalToken,
          requestPointer, BigInt(requestBytes.length));
      } finally {
        free(requestPointer);
      }
    },
    reentryStatus: () => probe.reentryStatus(),
    reentryCount: () => probe.reentryCount(),
  };
}

export function buildFixtureContext({ requires = [], returns = { type: 'bytes', ownership: 'caller' } } = {}) {
  const failures = [];
  const idl = deferredFixtureIdl();
  idl.services.DeferredFixture.functions.resolve.attributes.requires = requires;
  idl.services.DeferredFixture.functions.resolve.returns = returns;
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'deferred_fixture',
    sdkSurface: 'DeferredFixture',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  return { context, failures };
}

export function buildMultiOwnerFixtureContext() {
  const failures = [];
  const idl = deferredFixtureIdl();
  const resolve = idl.services.DeferredFixture.functions.resolve;
  resolve.publicOwner = 'deferred_fixture.Alpha';
  idl.services.DeferredFixture.functions.translate = {
    ...resolve,
    publicOwner: 'deferred_fixture.Beta',
    publicVerb: 'convert',
    cSymbol: 'ofsn_deferred_fixture_convert',
    publicMethod: 'translate',
    generatedCoreAnchor: 'ofsl::deferred_fixture::translate',
  };
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'deferred_fixture',
    sdkSurface: 'DeferredFixture',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  return { context, failures };
}

export function findCompiler() {
  const visualStudioCl = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC\\14.44.35207\\bin\\Hostx64\\x64\\cl.exe';
  if (existsSync(visualStudioCl)) {
    const visualStudioRoot = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools';
    const batchPath = [
      `${visualStudioRoot}\\VC\\Auxiliary\\Build\\vcvars64.bat`,
      `${visualStudioRoot}\\Common7\\Tools\\VsDevCmd.bat`,
    ].find((candidate) => existsSync(candidate));
    if (!batchPath) throw new Error('发现 Visual Studio cl.exe，但未发现可加载的 x64 开发环境脚本');
    return { command: visualStudioCl, kind: 'cl', batchPath, shell: process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe' };
  }
  const candidates = process.platform === 'win32'
    ? ['clang++', 'g++', 'c++', 'cl']
    : ['clang++', 'g++', 'c++'];
  return candidates.map((command) => ({ command, kind: command })).find((candidate) => {
    const result = runCommandResult(candidate.command, candidate.kind === 'cl' ? ['/nologo'] : ['--version']);
    return result.error?.code !== 'ENOENT';
  }) ?? null;
}

export function runCompiler(compiler, args, tempDir) {
  if (compiler.kind === 'cl' && compiler.batchPath) {
    const compileScript = resolve(tempDir, 'build.cmd');
    writeFileSync(compileScript, [
      '@echo off',
      `call "${compiler.batchPath}"`,
      'if errorlevel 1 exit /b 1',
      `"${compiler.command}" ${args.map((arg) => /[\\s"]/.test(arg) && !arg.startsWith('/I') && !arg.startsWith('/Fo:') && !arg.startsWith('/Fe:') ? `"${arg}"` : arg).join(' ')}`,
      'exit /b %errorlevel%',
      '',
    ].join('\r\n'), 'utf8');
    return runCommandResult(compiler.shell, ['/d', '/c', compileScript], { cwd: repoRoot });
  }
  return runCommandResult(compiler.command, args, { cwd: repoRoot, env: process.env });
}

function deferredFixtureIdl() {
  return {
    idlVersion: '2.0.0',
    module: 'deferred_fixture',
    namespace: 'ofsl.deferred_fixture',
    types: {},
    errors: { values: [] },
    services: {
      DeferredFixture: {
        lifecycle: { create: true, destroy: true },
        functions: {
          resolve: {
            params: [{ name: 'request', type: { type: 'bytes', ownership: 'borrow' } }],
            returns: { type: 'bytes', ownership: 'caller' },
            errors: [],
            action: 'add',
            exposure: 'portable_api',
            publicOwner: 'deferred_fixture.DeferredFixture',
            publicSubject: 'deferred_fixture',
            publicVerb: 'resolve',
            cSymbol: 'ofsn_deferred_fixture_resolve',
            publicMethod: 'resolve',
            attributes: { async: true, deferred: true, requires: [], thread_safe: true },
            generatedCoreAnchor: 'ofsl::deferred_fixture::resolve',
          },
        },
      },
    },
    encoding: { composite: 'utf8_json' },
  };
}
