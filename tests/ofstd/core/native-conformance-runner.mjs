import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { resolveNativeTools } from '../../../scripts/native/resolve-native-tools.mjs';
import { resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';

export function createDeadline(totalMs) {
  assert.ok(Number.isInteger(totalMs) && totalMs > 0, '总 deadline 必须为正整数');
  return Date.now() + totalMs;
}

export function runChecked({ executable, args = [], cwd, deadline, label, env = process.env, logOutput = true }) {
  const remaining = deadline - Date.now();
  assert.ok(remaining > 0, `${label} 在总 deadline 前未开始`);
  const result = spawnSync(executable, args, {
    cwd,
    env,
    encoding: 'utf8',
    shell: false,
    timeout: remaining,
    windowsHide: true,
  });
  const timeoutCleanup = result.error?.code === 'ETIMEDOUT' ? terminateProcessTree(result.pid) : '';
  const output = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n').trim();
  if (result.status !== 0 || result.error) {
    const reason = result.error?.code === 'ETIMEDOUT' ? 'timeout，已清理子进程树' : `exit=${result.status}`;
    throw new Error(`${label} 失败：${reason}\n${[output, timeoutCleanup].filter(Boolean).join('\n')}`);
  }
  if (logOutput && output) process.stdout.write(`[${label}] ${output}\n`);
  return result;
}

function terminateProcessTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return '';
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      encoding: 'utf8',
      shell: false,
      timeout: 10_000,
      windowsHide: true,
    });
    return [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if (error?.code !== 'ESRCH') return `timeout cleanup failed: ${error.message}`;
  }
  return '';
}

export function runFoundationVectors(root, vectors, deadline, { generatedRoot } = {}) {
  const tempDir = mkRepoTempDir(root, ['tests', 'ofstd', 'foundation-runtime'], 'core-capi');
  const receipts = new Set();
  try {
    const layout = resolveRunnerLayout({ sourceRoot: root });
    const sdkRoot = generatedRoot ?? layout.paths.generated;
    const executable = executablePath(tempDir, 'foundation_runtime');
    compileCpp({
      root,
      tempDir,
      executable,
      sources: [
        'cpp/runtime/ofsn_runtime.cpp',
        'tests/ofstd/native/foundation_main.cpp',
      ],
      includePaths: ['cpp/runtime', 'cpp/c_api', resolve(sdkRoot, 'cpp_sdk/foundation')],
      linkArgs: process.platform === 'win32' ? ['bcrypt.lib'] : [],
      msvcArch: 'x86',
      deadline,
      label: 'Foundation C ABI vector harness 编译',
      logOutput: false,
    });
    for (const vector of vectors) {
      const run = runChecked({
        executable,
        cwd: tempDir,
        deadline,
        label: `Foundation C ABI vector ${vector.id}`,
        env: { ...process.env, OFSTD_VECTOR_ID: vector.id, OFSTD_VECTOR_JSON: JSON.stringify(vector) },
        logOutput: false,
      });
      for (const receipt of parseFoundationReceipts(run.stdout, vector)) receipts.add(receipt);
    }
  } finally {
    cleanupRepoTempDir(root, tempDir);
  }
  return receipts;
}

export function runExecutionCoreHarness(root, deadline) {
  const output = runFocusedCpp({
    root,
    deadline,
    label: 'Execution Core direct conformance',
    executableName: 'execution_core_conformance',
    sources: [
      'cpp/runtime/ofsn_runtime.cpp',
      'cpp/core/execution/execution_core.cpp',
      'dist/cpp_sdk/memory_buffer/MemoryBuffer.cpp',
      'dist/cpp/memory_buffer/memory_buffer_c_api.cpp',
      'cpp/core/memory_buffer/memory_buffer_core.cpp',
      'tests/ofstd/core/execution-core-conformance.cpp',
    ],
    includePaths: ['.', 'cpp/runtime', 'cpp/c_api', 'cpp/core/execution', 'dist/cpp_sdk/memory_buffer', 'dist/cpp/memory_buffer', 'cpp/core/memory_buffer'],
    linkArgs: process.platform === 'win32' ? ['bcrypt.lib'] : ['-pthread'],
    expected: /^EXECUTION_CORE_CONFORMANCE checks=\d+ failures=0$/m,
  });
  const expected = new Set(['execution-core:future-two-phase', 'execution-core:callback-exception']);
  const actual = new Set();
  for (const match of output.matchAll(/^OFSTD_RECEIPT id=(execution-core:[^\s]+) path=core-direct outcome=(success|specified-negative) status=(-?\d+) caseId=\1 ok=1$/gm)) {
    actual.add(match[1]);
  }
  assert.deepEqual([...actual].sort(), [...expected].sort(), 'Execution Core requirement receipt 不完整');
  return actual;
}

export function runExecutionCapiExceptionHarness(root, deadline) {
  const output = runFocusedCpp({
    root,
    deadline,
    label: 'Execution C ABI callback exception',
    executableName: 'execution_capi_callback_exception',
    sources: [
      'cpp/runtime/ofsn_runtime.cpp',
      'cpp/runtime/ofsn_context.cpp',
      'cpp/core/execution/execution_core.cpp',
      'dist/cpp_sdk/memory_buffer/MemoryBuffer.cpp',
      'dist/cpp/memory_buffer/memory_buffer_c_api.cpp',
      'cpp/core/memory_buffer/memory_buffer_core.cpp',
      'dist/cpp/execution/execution_c_api.cpp',
      'tests/ofstd/capi/execution-capi-exception-receipt.cpp',
    ],
    includePaths: ['.', 'cpp/runtime', 'cpp/c_api', 'cpp/core/execution', 'dist/cpp_sdk/memory_buffer', 'dist/cpp/memory_buffer', 'cpp/core/memory_buffer'],
    linkArgs: process.platform === 'win32' ? ['bcrypt.lib'] : ['-pthread'],
    expected: /^OFSTD_RECEIPT id=requirement:execution-capi:callback-exception path=direct-raw outcome=specified-negative status=-999 caseId=requirement:execution-capi:callback-exception ok=1$/m,
  });
  return parseRequirementReceipts(
    output,
    new Set(['requirement:execution-capi:callback-exception']),
    'Execution C ABI callback exception',
  );
}

export function runFoundationAllocatorHarness(root, deadline) {
  const output = runFocusedCpp({
    root,
    deadline,
    label: 'Foundation C ABI allocator failure',
    executableName: 'foundation_capi_allocator',
    sources: [
      'cpp/runtime/ofsn_runtime.cpp',
      'tests/ofstd/capi/foundation-allocator-failure.cpp',
    ],
    includePaths: ['cpp/runtime', 'cpp/c_api'],
    linkArgs: process.platform === 'win32' ? ['bcrypt.lib'] : [],
    expected: /^FOUNDATION_CAPI_ALLOCATOR checks=\d+ failures=0$/m,
  });
  const expected = new Set([
    'foundation-allocator:null-output',
    'foundation-allocator:null-random-length',
    'foundation-allocator:allocation-overflow',
  ]);
  const actual = new Set();
  for (const match of output.matchAll(/^OFSTD_RECEIPT id=([^\s]+) path=direct-raw outcome=specified-negative status=0 ok=1$/gm)) actual.add(match[1]);
  assert.deepEqual([...actual].sort(), [...expected].sort(), 'Foundation allocator receipt 不完整');
  return actual;
}

export function runMemoryInvalidUtf8Harness(root, deadline) {
  const output = runFocusedCpp({
    root,
    deadline,
    label: 'TextCodec malformed UTF-8 C ABI',
    executableName: 'memory_invalid_utf8',
    sources: [
      'cpp/runtime/ofsn_runtime.cpp',
      'cpp/runtime/ofsn_context.cpp',
      'cpp/core/text_codec/text_codec_utf8_core.cpp',
      'dist/cpp/text_codec/text_codec_c_api.cpp',
      'tests/ofstd/capi/memory-invalid-utf8-receipt.cpp',
    ],
    includePaths: ['.', 'cpp/runtime', 'cpp/c_api', 'cpp/core/text_codec'],
    linkArgs: process.platform === 'win32' ? ['bcrypt.lib'] : [],
    expected: /^OFSTD_RECEIPT id=requirement:memory-invalid-utf8:capi path=direct-raw outcome=specified-negative status=-2 caseId=requirement:memory-invalid-utf8:capi ok=1$/m,
  });
  return parseRequirementReceipts(
    output,
    new Set(['requirement:memory-invalid-utf8:capi']),
    'TextCodec malformed UTF-8 C ABI',
  );
}

export function runRawCapiFunctionReceipts(root, entries, deadline) {
  const receipts = new Set();
  const byUnit = new Map();
  for (const entry of entries) {
    if (entry.global) continue;
    const unitEntries = byUnit.get(entry.unit) ?? [];
    unitEntries.push(entry);
    byUnit.set(entry.unit, unitEntries);
  }
  assertCapiHeadersAreCCompatible(root, [...byUnit.keys()]);
  assertCapiGlueExceptionsAreCaught(root, [...byUnit.keys()]);
  for (const [unit, unitEntries] of byUnit) {
    const spec = RAW_CAPI_UNIT_SPECS[unit];
    assert.ok(spec, `缺少 direct raw C ABI receipt 编译清单：${unit}`);
    runCapiHeaderCompile(root, unit, deadline);
    const tempDir = mkRepoTempDir(root, ['tests', 'ofstd', 'raw-capi-receipts'], unit);
    try {
      const sourcePath = resolve(tempDir, `${unit}-raw-capi-receipts.cpp`);
      writeFileSync(sourcePath, rawCapiReceiptSource(unit, unitEntries), 'utf8');
      const executable = executablePath(tempDir, `${unit}_raw_capi_receipts`);
      compileCpp({
        root,
        tempDir,
        executable,
        sources: [...spec.sources, relative(root, sourcePath)],
        includePaths: ['.', 'cpp/c_api', 'cpp/runtime', ...spec.includePaths],
        linkArgs: process.platform === 'win32' ? ['bcrypt.lib'] : spec.linkArgs,
        deadline,
        label: `direct raw C ABI ${unit} receipt 编译`,
      });
      const run = runChecked({
        executable,
        cwd: tempDir,
        deadline,
        label: `direct raw C ABI ${unit} receipt 运行`,
      });
      for (const receipt of parseRawCapiReceipts(run.stdout, unitEntries)) receipts.add(receipt);
    } finally {
      cleanupRepoTempDir(root, tempDir);
    }
  }
  return receipts;
}

function assertCapiHeadersAreCCompatible(root, units) {
  for (const unit of units) {
      const path = resolve(root, `cpp/c_api/ofsn_${unit}.h`);
    const source = readFileSync(path, 'utf8');
    assert.doesNotMatch(source, /\b(?:std::|template\b|class\b|namespace\b|throw\b|catch\b|try\b|using\b)/,
      `C ABI header 暴露 C++ 语法：${path}`);
    assert.doesNotMatch(source, /#include\s*[<"](?:vector|string|thread|exception|type_traits|memory|utility|algorithm|functional|array|map|set|unordered_map|unordered_set|optional|variant|tuple|concepts|ranges)/,
      `C ABI header 引入 STL/异常头：${path}`);
  }
}

function assertCapiGlueExceptionsAreCaught(root, units) {
  const layout = resolveRunnerLayout({ sourceRoot: root });
  const paths = [
    'cpp/runtime/ofsn_runtime.cpp',
    ...units.map((unit) => `dist/cpp/${unit}/${unit}_c_api.cpp`),
  ];
  for (const path of paths) {
    const source = readFileSync(resolveRunnerPath(root, path, layout), 'utf8');
    for (const { signature, body } of capiFunctionBodies(source)) {
      assert.doesNotMatch(signature, /\b(?:std::|template\b|class\b|namespace\b|throw\b|catch\b|try\b)|[A-Za-z_]\s*&/,
        `C ABI glue exported signature 暴露 C++ 类型：${path}`);
      if (!/\bthrow\b/.test(body)) continue;
      assert.match(body, /catch\s*\([^)]*(?:\.\.\.|std::exception)/,
        `C ABI glue 的 C++ 异常未被 status 映射：${path}`);
    }
  }
}

function capiFunctionBodies(source) {
  const bodies = [];
  const sanitized = stripCxxComments(source);
  const definition = /(?:^|\n)[^{}]*\b(ofsn_[A-Za-z0-9_]+)\s*\([^{};]*\)\s*\{/gm;
  for (const match of sanitized.matchAll(definition)) {
    const open = match.index + match[0].lastIndexOf('{');
    let depth = 0;
    for (let index = open; index < sanitized.length; index += 1) {
      if (sanitized[index] === '{') depth += 1;
      if (sanitized[index] === '}') {
        depth -= 1;
        if (depth === 0) {
          bodies.push({
            signature: sanitized.slice(match.index, open),
            body: sanitized.slice(open, index + 1),
          });
          break;
        }
      }
    }
  }
  return bodies;
}

function stripCxxComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\r\n]/g, ' '))
    .replace(/\/\/[^\r\n]*/g, (comment) => comment.replace(/[^\r\n]/g, ' '));
}

function runCapiHeaderCompile(root, unit, deadline) {
  const tempDir = mkRepoTempDir(root, ['tests', 'ofstd', 'capi-header-compile'], unit);
  try {
    const sourcePath = resolve(tempDir, `ofsn_${unit}_header.c`);
    writeFileSync(sourcePath, [
      `#include "cpp/c_api/ofsn_${unit}.h"`,
      'int main(void) { return 0; }',
      '',
    ].join('\n'), 'utf8');
    compileC({
      root,
      tempDir,
      source: relative(root, sourcePath),
      object: resolve(tempDir, `ofsn_${unit}_header${process.platform === 'win32' ? '.obj' : '.o'}`),
      includePaths: ['.', 'cpp/runtime'],
      deadline,
      label: `C ABI ${unit} header C11 编译`,
    });
  } finally {
    cleanupRepoTempDir(root, tempDir);
  }
}

export function runDirectCoreAndCapiHarnesses(root, entries, deadline) {
  const receipts = new Set();
  const byUnit = new Map();
  for (const entry of entries) {
    if (entry.global) continue;
    const unitEntries = byUnit.get(entry.unit) ?? [];
    unitEntries.push(entry);
    byUnit.set(entry.unit, unitEntries);
  }
  for (const [unit, unitEntries] of byUnit) {
    const spec = DIRECT_CORE_CAPI_SPECS[unit];
    assert.ok(spec, `缺少 direct Core/C ABI 行为 harness：${unit}`);
    const tempDir = mkRepoTempDir(root, ['tests', 'ofstd', 'direct-core-capi'], unit);
    try {
      const executable = executablePath(tempDir, `${unit}_core_capi_receipts`);
      compileCpp({
        root,
        tempDir,
        executable,
        sources: spec.sources,
        includePaths: ['.', 'cpp/c_api', 'cpp/runtime', ...spec.includePaths],
        linkArgs: process.platform === 'win32' ? ['bcrypt.lib'] : spec.linkArgs,
        deadline,
        label: `direct Core/C ABI ${unit} receipt 编译`,
      });
      const run = runChecked({ executable, cwd: tempDir, deadline, label: `direct Core/C ABI ${unit} receipt 运行` });
      for (const receipt of parseDirectCoreCapiReceipts(run.stdout, unitEntries)) receipts.add(receipt);
    } finally {
      cleanupRepoTempDir(root, tempDir);
    }
  }
  return receipts;
}

export function runCapiOnlyHarness(root, unit, entries, deadline) {
  const spec = CAPI_ONLY_SPECS[unit];
  assert.ok(spec, `缺少 C ABI live 行为 harness：${unit}`);
  const tempDir = mkRepoTempDir(root, ['tests', 'ofstd', 'capi-live'], unit);
  try {
    const executable = executablePath(tempDir, `${unit}_capi_live_receipts`);
    compileCpp({
      root,
      tempDir,
      executable,
      sources: spec.sources,
      includePaths: ['.', 'cpp/c_api', 'cpp/runtime', ...spec.includePaths],
      linkArgs: process.platform === 'win32' ? ['bcrypt.lib'] : spec.linkArgs,
      deadline,
      label: `C ABI live ${unit} receipt 编译`,
    });
    const run = runChecked({ executable, cwd: tempDir, deadline, label: `C ABI live ${unit} receipt 运行` });
    return parseCapiOnlyReceipts(run.stdout, entries);
  } finally {
    cleanupRepoTempDir(root, tempDir);
  }
}

export function runCoreOnlyHarness(root, unit, entries, deadline) {
  const spec = CORE_ONLY_SPECS[unit];
  assert.ok(spec, `缺少 direct Core 行为 harness：${unit}`);
  const tempDir = mkRepoTempDir(root, ['tests', 'ofstd', 'core-direct'], unit);
  try {
    const executable = executablePath(tempDir, `${unit}_core_receipts`);
    compileCpp({
      root,
      tempDir,
      executable,
      sources: spec.sources,
      includePaths: ['.', 'cpp/runtime', ...spec.includePaths],
      linkArgs: process.platform === 'win32' ? [] : spec.linkArgs,
      deadline,
      label: `direct Core ${unit} receipt 编译`,
    });
    const run = runChecked({ executable, cwd: tempDir, deadline, label: `direct Core ${unit} receipt 运行` });
    return parseCoreOnlyReceipts(run.stdout, entries);
  } finally {
    cleanupRepoTempDir(root, tempDir);
  }
}

function runFocusedCpp({ root, deadline, label, executableName, sources, includePaths, linkArgs, expected }) {
  const tempDir = mkRepoTempDir(root, ['tests', 'ofstd', 'core-capi'], executableName);
  try {
    const executable = executablePath(tempDir, executableName);
    compileCpp({ root, tempDir, executable, sources, includePaths, linkArgs, deadline, label: `${label} 编译` });
    const run = runChecked({ executable, cwd: tempDir, deadline, label: `${label} 运行` });
    assert.match(run.stdout.trim(), expected, `${label} 输出无效`);
    return run.stdout;
  } finally {
    cleanupRepoTempDir(root, tempDir);
  }
}

function compileCpp({
  root,
  tempDir,
  executable,
  sources,
  includePaths,
  linkArgs,
  msvcArch = 'x64',
  deadline,
  label,
  logOutput = true,
}) {
  const layout = resolveRunnerLayout({ sourceRoot: root });
  const absoluteSources = sources.map((path) => requirePath(root, path, layout));
  const absoluteIncludes = includePaths.map((path) => resolveRunnerPath(root, path, layout));
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
    const vcvars = msvcArch === 'x86'
      ? tools.vcvars.replace(/vcvars64\.bat$/, 'vcvars32.bat')
      : tools.vcvars;
    assert.ok(existsSync(vcvars), `MSVC ${msvcArch} 初始化脚本不可用：${vcvars}`);
    const runner = resolve(tempDir, 'compile.cmd');
    writeFileSync(runner, [
      '@echo off',
      `call "${vcvars}" >nul`,
      'if errorlevel 1 exit /b 91',
      `cl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 /WX ${absoluteSources.map(quote).join(' ')} ${absoluteIncludes.map((path) => `/I${quote(path)}`).join(' ')} ${linkArgs.join(' ')} /Fe:${quote(executable)}`,
      'exit /b %errorlevel%',
    ].join('\r\n'), 'utf8');
    runChecked({ executable: 'cmd.exe', args: ['/d', '/s', '/c', runner], cwd: tempDir, deadline, label, logOutput });
    return;
  }
  const compiler = ['clang++', 'g++', 'c++'].find((command) => spawnSync(command, ['--version'], {
    encoding: 'utf8', shell: false, timeout: 10_000,
  }).status === 0);
  assert.ok(compiler, '未找到可用 C++20 编译器');
  runChecked({
    executable: compiler,
    args: ['-std=c++20', '-Wall', '-Wextra', '-Werror', ...absoluteSources,
      ...absoluteIncludes.flatMap((path) => ['-I', path]), ...linkArgs, '-o', executable],
    cwd: root,
    deadline,
    label,
    logOutput,
  });
}

function compileC({ root, tempDir, source, object, includePaths, deadline, label }) {
  const layout = resolveRunnerLayout({ sourceRoot: root });
  const absoluteSource = requirePath(root, source, layout);
  const absoluteIncludes = includePaths.map((path) => resolveRunnerPath(root, path, layout));
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
    const runner = resolve(tempDir, 'compile-c.cmd');
    writeFileSync(runner, [
      '@echo off',
      `call "${tools.vcvars}" >nul`,
      'if errorlevel 1 exit /b 91',
      `cl.exe /nologo /TC /utf-8 /W4 /WX /c ${quote(absoluteSource)} ${absoluteIncludes.map((path) => `/I${quote(path)}`).join(' ')} /Fo:${quote(object)}`,
      'exit /b %errorlevel%',
    ].join('\r\n'), 'utf8');
    runChecked({ executable: 'cmd.exe', args: ['/d', '/s', '/c', runner], cwd: tempDir, deadline, label });
    return;
  }
  const compiler = ['clang', 'gcc', 'cc'].find((command) => spawnSync(command, ['--version'], {
    encoding: 'utf8', shell: false, timeout: 10_000,
  }).status === 0);
  assert.ok(compiler, '未找到可用 C11 编译器');
  runChecked({
    executable: compiler,
    args: ['-std=c11', '-Wall', '-Wextra', '-Werror', '-pedantic', absoluteSource,
      ...absoluteIncludes.flatMap((path) => ['-I', path]), '-c', '-o', object],
    cwd: root,
    deadline,
    label,
  });
}

function requirePath(root, path, layout = resolveRunnerLayout({ sourceRoot: root })) {
  const absolute = resolveRunnerPath(root, path, layout);
  assert.ok(existsSync(absolute), `缺少 C++ conformance 源：${path}`);
  return absolute;
}

function resolveRunnerPath(root, path, layout) {
  if (path.startsWith('dist/') || path.startsWith('build/')) {
    return resolveOfslLayoutPath(layout, path);
  }
  return resolve(root, path);
}

function executablePath(tempDir, name) {
  return resolve(tempDir, process.platform === 'win32' ? `${name}.exe` : name);
}

function quote(path) {
  return `"${path}"`;
}

function rawCapiReceiptSource(unit, entries) {
  const calls = entries.map((entry) =>
    `  check("raw-null:${entry.key}", callNull(&${entry.cSymbol}));`).join('\n');
  return [
    '#include <cstdio>',
    '#include <type_traits>',
    `#include "cpp/c_api/ofsn_${unit}.h"`,
    '',
    'template <typename T>',
    'using Plain = std::remove_cv_t<std::remove_reference_t<T>>;',
    '',
    'template <typename T>',
    'Plain<T> zeroArgument() { return {}; }',
    '',
    'template <typename Return, typename Context, typename... Args>',
    'Return callNull(Return (*function)(Context, Args...)) {',
    '  return function(static_cast<Context>(nullptr), zeroArgument<Args>()...);',
    '}',
    '',
    'int main() {',
    '  int failures = 0;',
    '  int cases = 0;',
    '  const auto check = [&](const char* id, ofsn_status_t status) {',
    '    const bool ok = status == OFSN_ERR_NOT_INITIALIZED;',
    '    std::printf("OFSTD_RECEIPT id=%s path=direct-raw lane=raw-boundary status=%d ok=%d\\n",',
    '        id, static_cast<int>(status), ok ? 1 : 0);',
    '    cases += 1;',
    '    if (!ok) failures += 1;',
    '  };',
    calls,
    `  std::printf("RAW_CAPI_FUNCTION_RECEIPTS unit=${unit} cases=%d failures=%d\\n", cases, failures);`,
    '  return failures == 0 ? 0 : 1;',
    '}',
    '',
  ].join('\n');
}

function parseRawCapiReceipts(output, entries) {
  const expected = new Set(entries.map((entry) => `raw-null:${entry.key}`));
  const actual = new Set();
  for (const match of output.matchAll(/^OFSTD_RECEIPT id=([^\s]+) path=direct-raw lane=raw-boundary status=(-?\d+) ok=1$/gm)) {
    actual.add(match[1]);
  }
  assert.deepEqual([...actual].sort(), [...expected].sort(), 'direct raw C ABI receipt 不完整或断言失败');
  return actual;
}

export function parseFoundationReceipts(output, vector) {
  const expected = new Set([
    `foundation-vector:${vector.id}`,
    ...(FOUNDATION_RUNTIME_RECEIPTS[vector.id] ?? []),
  ]);
  const expectedStatus = Number(vector.expect?.status ?? 0);
  const expectedPathById = new Map([
    [`foundation-vector:${vector.id}`, 'direct-raw'],
    ...(FOUNDATION_RUNTIME_RECEIPTS[vector.id] ?? []).map((receiptId) => [receiptId, 'runtime-direct']),
  ]);
  const actual = new Set();
  const receiptLines = output.match(/^OFSTD_RECEIPT\b[^\r\n]*$/gm) ?? [];
  for (const line of receiptLines) {
    const idMatch = /^OFSTD_RECEIPT id=([^\s]+) /.exec(line);
    assert.ok(idMatch, 'Foundation receipt 不完整或断言失败：格式无效');
    const receiptId = idMatch[1];
    assert.ok(expected.has(receiptId), `Foundation receipt 不完整或断言失败：未知 receipt ${receiptId}`);
    assert.equal(actual.has(receiptId), false, `Foundation receipt 不完整或断言失败：重复 receipt ${receiptId}`);

    if (expectedStatus < 0) {
      const match = /^OFSTD_RECEIPT id=([^\s]+) path=(direct-raw|runtime-direct) outcome=specified-negative status=(-?\d+) caseId=([^\s]+) errorCode=(-?\d+) errorName=([^\s]+) errorMessage=(.*?) errorModule=([^\s]+) ok=1$/.exec(line);
      assert.ok(match, 'Foundation receipt 不完整或断言失败：格式无效');
      assert.equal(Number(match[3]), expectedStatus, 'Foundation receipt 不完整或断言失败：status 无效');
      assert.equal(match[1], match[4], 'Foundation receipt 不完整或断言失败：caseId 无效');
      assert.equal(Number(match[5]), expectedStatus, 'Foundation receipt 不完整或断言失败：errorCode 无效');
      assert.equal(match[6], vector.expect?.name, 'Foundation receipt 不完整或断言失败：errorName 无效');
      assert.equal(match[7], vector.expect?.message, 'Foundation receipt 不完整或断言失败：errorMessage 无效');
      assert.equal(match[8], vector.expect?.module, 'Foundation receipt 不完整或断言失败：errorModule 无效');
      assert.equal(match[2], expectedPathById.get(receiptId), 'Foundation receipt 不完整或断言失败：lane 与 receipt ID 不匹配');
    } else {
      const match = /^OFSTD_RECEIPT id=([^\s]+) path=(direct-raw|runtime-direct) outcome=success status=0 caseId=([^\s]+) ok=1$/.exec(line);
      assert.ok(match, 'Foundation receipt 不完整或断言失败：格式无效');
      assert.equal(match[1], match[3], 'Foundation receipt 不完整或断言失败：caseId 无效');
      assert.equal(match[2], expectedPathById.get(receiptId), 'Foundation receipt 不完整或断言失败：lane 与 receipt ID 不匹配');
    }
    actual.add(receiptId);
  }
  assert.deepEqual([...actual].sort(), [...expected].sort(), 'Foundation receipt 不完整或断言失败');
  return actual;
}

export function parseDirectCoreCapiReceipts(output, entries) {
  const expected = new Set(entries.flatMap((entry) => [
    `core:${entry.key}`,
    `capi-live:${entry.key}`,
  ]));
  const actual = parseBehaviorReceipts(output, expected, 'direct Core/C ABI 行为');
  collectLifecycleReceipts(output, actual, 'direct Core/C ABI 行为');
  for (const match of output.matchAll(/^OFSTD_RECEIPT id=(vector:binary\/write-uint16-big-endian-undersized\/cpp) path=direct-raw outcome=specified-negative status=-?\d+ ok=1$/gm)) {
    actual.add(match[1]);
  }
  collectRequirementReceipts(output, actual, 'direct Core/C ABI 行为');
  return actual;
}

function parseCapiOnlyReceipts(output, entries) {
  const expected = new Set(entries.map((entry) => `capi-live:${entry.key}`));
  const actual = parseBehaviorReceipts(output, expected, 'C ABI live');
  collectLifecycleReceipts(output, actual, 'C ABI live');
  collectRequirementReceipts(output, actual, 'C ABI live');
  return actual;
}

function parseCoreOnlyReceipts(output, entries) {
  const expected = new Set(entries.map((entry) => `core:${entry.key}`));
  return parseBehaviorReceipts(output, expected, 'direct Core');
}

function parseBehaviorReceipts(output, expected, label) {
  const actual = new Set();
  for (const line of output.match(/^OFSTD_RECEIPT id=(?:core|capi-live):[^\r\n]+$/gm) ?? []) {
    const match = /^OFSTD_RECEIPT id=(core|capi-live):([^\s]+) path=(core-direct|direct-raw) outcome=(success|specified-negative) status=(-?\d+) caseId=([^\s]+) ok=1$/.exec(line);
    assert.ok(match, `${label} receipt 不完整或断言失败：格式无效`);
    const id = `${match[1]}:${match[2]}`;
    const expectedPath = match[1] === 'core' ? 'core-direct' : 'direct-raw';
    assert.equal(match[3], expectedPath, `${label} receipt 不完整或断言失败：lane 无效`);
    assert.equal(match[6], id, `${label} receipt 不完整或断言失败：caseId 无效`);
    actual.add(id);
  }
  assert.deepEqual([...actual].sort(), [...expected].sort(), `${label} receipt 不完整或断言失败`);
  return actual;
}

export function parseRequirementReceipts(output, expected, label) {
  const actual = new Set();
  for (const line of output.match(/^OFSTD_RECEIPT id=(?:requirement|execution-capi):[^\r\n]+$/gm) ?? []) {
    const match = /^OFSTD_RECEIPT id=((?:requirement|execution-capi):[^\s]+) path=(core-direct|direct-raw) outcome=(success|specified-negative) status=(-?\d+) caseId=([^\s]+) ok=1$/.exec(line);
    assert.ok(match, `${label} requirement receipt 不完整或断言失败`);
    assert.equal(match[5], match[1], `${label} requirement receipt caseId 无效`);
    actual.add(match[1]);
  }
  assert.deepEqual([...actual].sort(), [...expected].sort(), `${label} requirement receipt 不完整或断言失败`);
  return actual;
}

function collectLifecycleReceipts(output, actual, label) {
  for (const line of output.match(/^OFSTD_RECEIPT id=lifecycle:[^\r\n]+$/gm) ?? []) {
    const match = /^OFSTD_RECEIPT id=(lifecycle:[^\s]+) path=direct-raw outcome=success status=0 caseId=([^\s]+) ok=1$/.exec(line);
    assert.ok(match, `${label} lifecycle receipt 不完整或断言失败`);
    assert.equal(match[2], match[1], `${label} lifecycle receipt caseId 无效`);
    actual.add(match[1]);
  }
}

function collectRequirementReceipts(output, actual, label) {
  for (const line of output.match(/^OFSTD_RECEIPT id=(?:requirement|execution-capi):[^\r\n]+$/gm) ?? []) {
    const match = /^OFSTD_RECEIPT id=((?:requirement|execution-capi):[^\s]+) path=(core-direct|direct-raw) outcome=(success|specified-negative) status=-?\d+ caseId=([^\s]+) ok=1$/.exec(line);
    assert.ok(match, `${label} requirement receipt 不完整或断言失败`);
    assert.equal(match[4], match[1], `${label} requirement receipt caseId 无效`);
    actual.add(match[1]);
  }
}

const MEMORY_SDK_INCLUDE_PATHS = ['cpp/c_api', 'dist/cpp_sdk/memory_buffer', 'dist/cpp/memory_buffer', 'cpp/core/memory_buffer'];
const MEMORY_SDK_SOURCES = ['dist/cpp_sdk/memory_buffer/MemoryBuffer.cpp', 'dist/cpp/memory_buffer/memory_buffer_c_api.cpp', 'cpp/core/memory_buffer/memory_buffer_core.cpp'];

const RAW_CAPI_UNIT_SPECS = {
  numeric: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/numeric/numeric_core.cpp', 'dist/cpp/numeric/numeric_c_api.cpp'], includePaths: ['cpp/core/numeric'], linkArgs: [] },
  math: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/math/math_core.cpp', 'dist/cpp/math/math_c_api.cpp'], includePaths: ['cpp/core/math'], linkArgs: [] },
  binary: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/binary/binary_core.cpp', 'dist/cpp/binary/binary_c_api.cpp'], includePaths: ['cpp/core/binary'], linkArgs: [] },
  memory_buffer: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/memory_buffer/memory_buffer_core.cpp', 'dist/cpp/memory_buffer/memory_buffer_c_api.cpp'], includePaths: ['cpp/core/memory_buffer'], linkArgs: [] },
  text_codec: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/text_codec/text_codec_utf8_core.cpp', 'dist/cpp/text_codec/text_codec_c_api.cpp'], includePaths: ['cpp/core/text_codec'], linkArgs: [] },
  collections: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/collections/collections_core.cpp', 'cpp/core/collections/collections_value_access.cpp', 'dist/cpp/collections/collections_c_api.cpp', ...MEMORY_SDK_SOURCES], includePaths: ['cpp/core/collections', ...MEMORY_SDK_INCLUDE_PATHS], linkArgs: [] },
  time: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/time/time_core.cpp', 'dist/cpp/time/time_c_api.cpp'], includePaths: ['cpp/core/time'], linkArgs: [] },
  deterministic_random: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/deterministic_random/deterministic_random_core.cpp', 'dist/cpp/deterministic_random/deterministic_random_c_api.cpp'], includePaths: ['cpp/core/deterministic_random'], linkArgs: [] },
  atomic: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/atomic/atomic_core.cpp', 'dist/cpp/atomic/atomic_c_api.cpp'], includePaths: ['cpp/core/atomic'], linkArgs: ['-pthread'] },
  synchronization: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/synchronization/synchronization_core.cpp', 'dist/cpp/synchronization/synchronization_c_api.cpp', ...MEMORY_SDK_SOURCES], includePaths: ['cpp/core/synchronization', ...MEMORY_SDK_INCLUDE_PATHS], linkArgs: ['-pthread'] },
  execution: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/execution/execution_core.cpp', 'dist/cpp/execution/execution_c_api.cpp', ...MEMORY_SDK_SOURCES], includePaths: ['cpp/core/execution', ...MEMORY_SDK_INCLUDE_PATHS], linkArgs: ['-pthread'] },
};

const DIRECT_CORE_CAPI_SPECS = {
  numeric: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/numeric/numeric_core.cpp', 'dist/cpp/numeric/numeric_c_api.cpp', 'tests/ofstd/core/numeric-core-capi-receipts.cpp'], includePaths: ['cpp/core/numeric', 'tests/ofstd/core'], linkArgs: [] },
  math: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/math/math_core.cpp', 'dist/cpp/math/math_c_api.cpp', 'tests/ofstd/core/math-core-capi-receipts.cpp'], includePaths: ['cpp/core/math', 'tests/ofstd/core'], linkArgs: [] },
  binary: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/binary/binary_core.cpp', 'dist/cpp/binary/binary_c_api.cpp', 'tests/ofstd/core/binary-core-capi-receipts.cpp'], includePaths: ['cpp/core/binary', 'tests/ofstd/core'], linkArgs: [] },
  deterministic_random: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/deterministic_random/deterministic_random_core.cpp', 'dist/cpp/deterministic_random/deterministic_random_c_api.cpp', 'tests/ofstd/core/deterministic-random-core-capi-receipts.cpp'], includePaths: ['cpp/core/deterministic_random', 'tests/ofstd/core'], linkArgs: [] },
  atomic: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/atomic/atomic_core.cpp', 'dist/cpp/atomic/atomic_c_api.cpp', 'tests/ofstd/core/atomic-core-capi-receipts.cpp'], includePaths: ['cpp/core/atomic', 'tests/ofstd/core'], linkArgs: ['-pthread'] },
  time: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/time/time_core.cpp', 'dist/cpp/time/time_c_api.cpp', 'tests/ofstd/core/time-core-capi-receipts.cpp'], includePaths: ['cpp/core/time', 'tests/ofstd/core'], linkArgs: [] },
  memory_buffer: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/memory_buffer/memory_buffer_core.cpp', 'cpp/core/text_codec/text_codec_utf8_core.cpp', 'dist/cpp/memory_buffer/memory_buffer_c_api.cpp', 'dist/cpp/text_codec/text_codec_c_api.cpp', 'tests/ofstd/core/memory-core-capi-receipts.cpp'], includePaths: ['cpp/core/memory_buffer', 'cpp/core/text_codec', 'tests/ofstd/core'], linkArgs: [] },
  collections: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/collections/collections_core.cpp', 'cpp/core/collections/collections_value_access.cpp', 'dist/cpp/collections/collections_c_api.cpp', 'tests/ofstd/core/collections-core-capi-receipts.cpp', ...MEMORY_SDK_SOURCES], includePaths: ['cpp/core/collections', 'tests/ofstd/core', ...MEMORY_SDK_INCLUDE_PATHS], linkArgs: [] },
};

const CAPI_ONLY_SPECS = {
  synchronization: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/synchronization/synchronization_core.cpp', 'dist/cpp/synchronization/synchronization_c_api.cpp', 'tests/ofstd/capi/synchronization-capi-receipts.cpp', ...MEMORY_SDK_SOURCES], includePaths: ['cpp/core/synchronization', 'tests/ofstd/core', ...MEMORY_SDK_INCLUDE_PATHS], linkArgs: ['-pthread'] },
  execution: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/execution/execution_core.cpp', 'dist/cpp/execution/execution_c_api.cpp', 'tests/ofstd/capi/execution-capi-receipts.cpp', ...MEMORY_SDK_SOURCES], includePaths: ['cpp/core/execution', 'tests/ofstd/core', ...MEMORY_SDK_INCLUDE_PATHS], linkArgs: ['-pthread'] },
};

const CORE_ONLY_SPECS = {
  synchronization: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/atomic/atomic_core.cpp', 'cpp/core/synchronization/synchronization_core.cpp', 'tests/ofstd/native/atomic_synchronization_core_test.cpp', ...MEMORY_SDK_SOURCES], includePaths: ['cpp/core/atomic', 'cpp/core/synchronization', ...MEMORY_SDK_INCLUDE_PATHS], linkArgs: ['-pthread'] },
  execution: { sources: ['cpp/runtime/ofsn_runtime.cpp', 'cpp/runtime/ofsn_context.cpp', 'cpp/core/execution/execution_core.cpp', 'tests/ofstd/core/execution-core-receipts.cpp', ...MEMORY_SDK_SOURCES], includePaths: ['cpp/core/execution', 'tests/ofstd/core', ...MEMORY_SDK_INCLUDE_PATHS], linkArgs: ['-pthread'] },
};

const FOUNDATION_RUNTIME_RECEIPTS = {
  'alloc-nonzero': ['foundation-core:ofsn_alloc'],
  'free-null': ['foundation-core:ofsn_free'],
  'status-known': ['foundation-core:ofsn_status_message_get', 'foundation-core:ofsn_status_name_get'],
  'random-nonzero': ['foundation-core:ofsn_random_fill'],
  'abi-version': ['foundation-core:ofsn_version_get'],
  'capability-known': ['foundation-core:ofsn_capability_query'],
};
