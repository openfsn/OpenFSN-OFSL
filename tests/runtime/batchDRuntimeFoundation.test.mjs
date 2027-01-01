import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { prepareRuntimeLogRecord } from '@openfsn/ofsl-runtime/logRecord';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const runtimeSourcePath = resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp');
const contextSourcePath = resolve(repoRoot, 'cpp/runtime/ofsn_context.cpp');
const debugSourcePath = resolve(repoRoot, 'cpp/runtime/ofsn_debug.cpp');
const asyncExecutorSourcePath = resolve(repoRoot, 'cpp/runtime/ofsn_async_executor.cpp');
const runtimeDriverPath = resolve(repoRoot, 'tests/runtime/native/batch_d_runtime_foundation.cpp');
const nativeRunnerPath = resolve(repoRoot, 'scripts/native/run-with-vcvars.mjs');
const LOG_REDACTION_PLACEHOLDER = 'fixture-redaction-sample';
const CPP_HEAP_EXPRESSION_PATTERNS = Object.freeze([
  /\bnew\s*(?:\(|\[|[A-Za-z_])/u,
  /\bdelete\s*(?:\[\s*\])?\s*(?:\(|[A-Za-z_])/u,
]);

function withoutCppPreprocessor(source) {
  return source.replace(/^\s*#.*$/gmu, '');
}

function hasCppHeapExpression(source) {
  const body = withoutCppPreprocessor(source);
  return CPP_HEAP_EXPRESSION_PATTERNS.some((pattern) => pattern.test(body));
}

test('Batch D v2 Runtime fixture 只经唯一 Runtime 提供 allocator、POD 诊断总线与 sink', () => {
  const runtimeSource = readFileSync(runtimeSourcePath, 'utf8');
  const debugHeader = readFileSync(resolve(repoRoot, 'cpp/runtime/ofsn_runtime_debug.h'), 'utf8');
  const debugInternalHeader = readFileSync(resolve(repoRoot, 'cpp/runtime/ofsn_debug_internal.hpp'), 'utf8');
  const debugSource = readFileSync(debugSourcePath, 'utf8');
  const exceptionStatus = readFileSync(resolve(repoRoot, 'cpp/runtime/ofsn_exception_status.h'), 'utf8');
  const v1AllocHeader = readFileSync(resolve(repoRoot, 'cpp/runtime/ofsn_alloc.h'), 'utf8');
  const runtimeHeader = readFileSync(resolve(repoRoot, 'cpp/runtime/ofsn_runtime.h'), 'utf8');
  const internalRuntime = readFileSync(resolve(repoRoot, 'packages/ofsl-runtime/src/index.ts'), 'utf8');
  const internalMemoryArena = readFileSync(resolve(repoRoot, 'packages/ofsl-runtime/src/memoryArena.ts'), 'utf8');
  const internalLogBridge = readFileSync(resolve(repoRoot, 'packages/ofsl-runtime/src/logRecord.ts'), 'utf8');
  const packageManifest = JSON.parse(readFileSync(resolve(repoRoot, 'packages/ofsl-runtime/package.json'), 'utf8'));
  const cmake = readFileSync(resolve(repoRoot, 'CMakeLists.txt'), 'utf8');
  const moduleCmake = readFileSync(resolve(repoRoot, 'cmake/ofsl-native-module.cmake'), 'utf8');
  const wasmModuleCmake = readFileSync(resolve(repoRoot, 'cmake/ofsl-wasm-module.cmake'), 'utf8');
  const driver = readFileSync(runtimeDriverPath, 'utf8');
  const nativeRunner = readFileSync(nativeRunnerPath, 'utf8');

  for (const symbol of ['ofsn_malloc', 'ofsn_calloc', 'ofsn_realloc', 'ofsn_free', 'ofsn_log_set_sink', 'ofsn_log_emit']) {
    assert.match(runtimeSource, new RegExp(`extern "C" [^{;]+${symbol}\\(`));
  }
  for (const symbol of ['ofsn_debug_configure', 'ofsn_debug_get_config', 'ofsn_debug_set_sink', 'ofsn_debug_emit', 'ofsn_debug_read_faults', 'ofsn_debug_console_write', 'ofsn_debug_record_fault', 'ofsn_debug_assert']) {
    assert.match(debugSource, new RegExp(`extern "C" [^{;]+${symbol}\\(`));
  }
  assert.match(debugInternalHeader, /constinit RuntimeDiagnosticBus g_diagnostic_bus/);
  assert.match(debugInternalHeader, /std::atomic_flag lock/);
  assert.match(debugHeader, /OFSN_DEBUG_MODE_PROD_SILENT = 0/);
  assert.match(runtimeSource, /Slot\*\s+slots_\s*=\s*nullptr;/);
  assert.match(runtimeSource, /SlotState::Tombstone/);
  assert.match(runtimeSource, /if \(resized == nullptr\) return nullptr;/);
  assert.match(runtimeSource, /OFSN_LIMIT_ALLOC_SINGLE_MAX_BYTES_HARD_MAX/);
  assert.doesNotMatch(runtimeSource, /\bstd::(?:map|unordered_map|set|unordered_set)\b/);
  assert.doesNotMatch(runtimeSource, /\b(?:try|catch|throw)\b/);
  assert.doesNotMatch(debugSource, /\b(?:try|catch|throw)\b/);
  assert.match(exceptionStatus, /invokeWithExceptionStatus/);
  assert.match(exceptionStatus, /invokeWithBadAllocStatus/);
  assert.match(exceptionStatus, /statusFromException/);
  assert.match(runtimeSource, /ofsl::runtime::invokeWithExceptionStatus/);
  assert.match(runtimeSource, /thread_local bool g_runtime_bus_emitting/);
  assert.match(runtimeSource, /sink\(level, message == nullptr \? "" : message, messageLength, userdata\)/);
  for (const symbol of ['ofsn_alloc', 'ofsn_malloc', 'ofsn_calloc', 'ofsn_realloc', 'ofsn_free']) {
    assert.match(v1AllocHeader, new RegExp(`\\b${symbol}\\(`));
  }
  assert.match(runtimeHeader, /#include "ofsn_alloc\.h"/);
  assert.match(runtimeHeader, /#include "ofsn_runtime_debug\.h"/);
  assert.match(internalMemoryArena, /export class MemoryArena/);
  assert.doesNotMatch(internalRuntime, /ofsn_malloc|ofsn_calloc|ofsn_realloc|prepareRuntimeLogRecord/);
  assert.equal(packageManifest.private, true);
  assert.equal(packageManifest.openfsn?.visibility, 'internal');
  assert.equal(Object.hasOwn(packageManifest.exports, './logRecord'), false);
  assert.match(internalLogBridge, /encodeOfslCanonicalJson/);
  assert.doesNotMatch(internalLogBridge, /ofsn_(?:malloc|calloc|realloc|free|log_)/);
  assert.match(cmake, /cpp\/runtime\/ofsn_runtime\.cpp/);
  assert.match(wasmModuleCmake, /ofsl_collect_native_unit_sources\(\$\{module_name\} _unused_native_sources _runtime_sources\)/);
  assert.match(wasmModuleCmake, /ofsl_reuse_module_runtime_objects\(\$\{_wasm_target\}/);
  assert.doesNotMatch(moduleCmake, /_cpp_sdk_static_target/);
  assert.match(moduleCmake, /set\(_module_\$\{_kind\}_link_target \$\{_module_core_target\}\)/);
  assert.doesNotMatch(driver, /ofsn_alloc\s*\(/);
  assert.doesNotMatch(driver, /\b(?:malloc|calloc|realloc|free)\s*\(/);
  assert.equal(hasCppHeapExpression(driver), false);
  for (const source of ['new Widget;', 'new (storage) Widget;', 'delete pointer;', 'delete[] values;']) {
    assert.equal(hasCppHeapExpression(source), true, source);
  }
  for (const source of ['#include <new>', 'std::bad_alloc error;']) {
    assert.equal(hasCppHeapExpression(source), false, source);
  }
  assert.match(driver, /ofsn_pal_clock_get_time\(1,/);
  assert.match(driver, /invokeWithExceptionStatus/);
  assert.match(nativeRunner, /timeout: normalizedTimeout/);
  assert.match(nativeRunner, /temporaryDirectory: job\.cwd/);
  assert.match(nativeRunner, /mkdtempSync\(join\(tempParent, 'ofsl-vcvars-'\)\)/);
  assert.match(nativeRunner, /`\/Fo:\$\{objectDirectory\}\\\\`/);
  assert.doesNotMatch(nativeRunner, /node:os|tmpdir/);
});

test('Batch D Logger.write fixture 严格校验、脱敏并以完整 canonical LogRecord bridge', () => {
  const record = prepareRuntimeLogRecord({
    level: 2,
    message: 'connected',
    context: new Map([
      ['trace', '42'],
      ['api_token', LOG_REDACTION_PLACEHOLDER],
    ]),
  });
  assert.equal(record.level, 2);
  assert.equal(record.json, '{"context":{"api_token":"[REDACTED]","trace":"42"},"level":2,"message":"connected"}');
  assert.equal(new TextDecoder().decode(record.utf8), record.json);
  assert.equal(record.json.includes(LOG_REDACTION_PLACEHOLDER), false);

  const reordered = prepareRuntimeLogRecord({
    context: { api_token: LOG_REDACTION_PLACEHOLDER, trace: '42' },
    level: 2,
    message: 'connected',
  });
  assert.equal(reordered.json, record.json);

  const invalidRows = [
    [null, /LogRecord must be an object/],
    [{ level: 4, message: 'invalid' }, /0\.\.3/],
    [{ level: 2 }, /message must be a string/],
    [{ level: 2, message: 'invalid', context: ['not-a-map'] }, /map<string,string>/],
    [{ level: 2, message: 'invalid', context: { trace: 1 } }, /map<string,string>/],
  ];
  for (const [value, message] of invalidRows) {
    assert.throws(() => prepareRuntimeLogRecord(value), message);
  }
});

test('Batch D allocator/ownership/log-sink Native fixture 覆盖 zero、overflow、rollback、并发与重入', () => {
  const record = prepareRuntimeLogRecord({
    level: 2,
    message: 'runtime bridge',
    context: { secret: LOG_REDACTION_PLACEHOLDER, trace: 'batch-d' },
  });
  assert.match(record.json, /"secret":"\[REDACTED\]"/);
  assert.equal(record.json.includes(LOG_REDACTION_PLACEHOLDER), false);
  const tempDir = mkRepoTempDir(repoRoot, ['tests'], 'batch-d-runtime-foundation');
  try {
    const executable = resolve(tempDir, process.platform === 'win32'
      ? 'batch_d_runtime_foundation.exe'
      : 'batch_d_runtime_foundation');
    const result = runNativeFixture({
      cwd: tempDir,
      sources: [runtimeDriverPath, runtimeSourcePath, contextSourcePath, debugSourcePath, asyncExecutorSourcePath],
      includeDirectories: [
        repoRoot,
        resolve(repoRoot, 'cpp/runtime'),
        resolve(repoRoot, 'cpp/c_api'),
      ],
      output: executable,
      linkLibraries: process.platform === 'win32' ? ['bcrypt.lib'] : [],
      runArguments: [record.json],
      label: 'Batch D Runtime fixture',
    });
    assert.equal(result.compile.status, 0, failure('Batch D Runtime fixture 编译失败', result.compile));
    assert.ok(result.run, 'Batch D Runtime fixture 编译成功后必须执行产物');
    assert.equal(result.run.status, 0, failure('Batch D Runtime fixture 行为失败', result.run));
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

function failure(label, result) {
  return `${label}\nstatus=${result.status}\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`;
}
