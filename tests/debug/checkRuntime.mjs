import assert from 'node:assert/strict';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { decodeInput, encodeTypedValue, isTypedArgsInput, TYPED_ARGS_KIND } from '../framework/decode-input.mjs';
import { assertExpect, normalizeError } from '../framework/assert-expect.mjs';
import { normalizeJsonMatrixValue } from '../framework/json-matrix-value.mjs';
import { parseSubprocessJsonResponse } from '../framework/adapters/subprocess-json.mjs';
import { assertMethodExists, loadErrorRegistry, loadModuleIdl, validateExpectError } from '../framework/load-idl.mjs';
import { parseMatrixCli } from '../framework/matrix-runner.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../framework/ofslRunnerLayout.mjs';
import { resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const moduleDir = resolve(repoRoot, 'tests/modules/ofstd');
const manifest = JSON.parse(readFileSync(resolve(moduleDir, 'debug.matrix.manifest.json'), 'utf8'));
const vectors = JSON.parse(readFileSync(resolve(moduleDir, 'vectors/debug.json'), 'utf8'));
const idlInfo = loadModuleIdl(repoRoot, manifest.idl);
const errorRegistry = loadErrorRegistry(repoRoot);
const maxBuffer = 16 * 1024 * 1024;
const timeoutMs = 30 * 60 * 1000;

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function parseArgs() {
  const argv = process.argv.slice(2);
  const { flags } = parseMatrixCli(argv);
  if (flags.adapter !== undefined && flags.adapter !== 'cpp') {
    throw new Error(`Debug 专属输出 runner 只接收 cpp adapter，实际 ${flags.adapter}`);
  }
  if (flags.suite !== undefined && !String(flags.suite).split(',').includes('debug')) {
    throw new Error(`Debug runtime runner 只接受 suite=debug，实际 ${flags.suite}`);
  }
  return { argv, flags };
}

function vectorMatches(vector, flags) {
  return (!flags.id || vector.id === String(flags.id))
    && (!flags.tag || vector.tags?.includes(String(flags.tag)));
}

function addOperation(operations, vector, step) {
  const methodInfo = idlInfo.methods.get(step.method);
  assertMethodExists(idlInfo, step.method);
  if (step.expect?.error) validateExpectError('debug', step.expect.error, idlInfo, errorRegistry);
  const input = decodeInput(step.input, methodInfo);
  assert.ok(isTypedArgsInput(input), `${vector.id}/${step.id ?? vector.id}: Debug C++ vectors require typed arguments`);
  const args = Object.fromEntries(input.names.map((name, index) => [name, input.values[index]]));
  const request = {
    method: step.method,
    inputKind: TYPED_ARGS_KIND,
    argNames: input.names,
    args: input.values.map(encodeTypedValue),
  };
  if (vector.context) request.context = vector.context;
  if (step.lifecycle ?? vector.lifecycle) request.lifecycle = step.lifecycle ?? vector.lifecycle;
  operations.push({
    method: step.method,
    vectorId: step.id ? `${vector.id}/${step.id}` : vector.id,
    expected: step.expect,
    args,
    request,
    consoleOutput: expectedConsoleOutput(step.method, args, step.expect),
  });
}

function expectedConsoleOutput(method, args, expected) {
  // 精确文本与计时表达式只定义本测试夹具的附加协议校验，不作为产品 / RFC 的输出格式合同。
  if (expected?.error) return null;
  if (['consoleDebug', 'consoleLog', 'consoleInfo'].includes(method)) {
    return { stream: 'stdout', exact: String(args.message ?? '') };
  }
  if (['consoleWarn', 'consoleError'].includes(method)) {
    return { stream: 'stderr', exact: String(args.message ?? '') };
  }
  if (method === 'consoleTimeLog') {
    return {
      stream: 'stdout',
      pattern: new RegExp(`^${escapeRegExp(args.label)}: (?:0|[1-9][0-9]*)ns - ${escapeRegExp(args.message)}$`, 'u'),
    };
  }
  if (method === 'consoleTimeEnd') {
    return {
      stream: 'stdout',
      pattern: new RegExp(`^${escapeRegExp(args.label)}: (?:0|[1-9][0-9]*)ns$`, 'u'),
    };
  }
  return null;
}

function decodeLines(buffer, label) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer ?? Buffer.alloc(0));
  } catch {
    throw new Error(`${label} 包含非法 UTF-8`);
  }
  if (text.length === 0) return [];
  assert.ok(text.endsWith('\n'), `${label} 最后一条输出缺少换行`);
  const lines = text.split(/\r?\n/u);
  lines.pop();
  return lines;
}

function assertConsoleLine(lines, cursor, expected, vectorId) {
  assert.ok(cursor.index < lines.length, `${vectorId}: 缺少 ${expected.stream} Console 输出`);
  const actual = lines[cursor.index++];
  if (Object.hasOwn(expected, 'exact')) {
    assert.equal(actual, expected.exact, `${vectorId}: ${expected.stream} Console 文本不一致`);
  } else {
    assert.match(actual, expected.pattern, `${vectorId}: ${expected.stream} Console 格式不一致`);
  }
}

function runBuildIfRequested(argv, layout) {
  const { flags } = parseMatrixCli(argv);
  if (!flags.build) return;
  const result = runTestProcess(process.execPath, [
    resolve(repoRoot, 'scripts/native/build-module-native.mjs'),
    '--module', 'debug',
    ...runnerLayoutArguments(layout.paths),
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: timeoutMs,
    maxBuffer,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, [
    'Debug native build failed',
    result.stdout?.trim(),
    result.stderr?.trim(),
  ].filter(Boolean).join('\n'));
}

function runDebugRuntime(argv, flags, layout) {
  assert.equal(manifest.module, 'debug');
  assert.ok(manifest.tier1?.includes('cpp'), 'Debug manifest must include the active C++ adapter');
  const suiteFilter = flags.suite ? String(flags.suite).split(',') : manifest.suites;
  assert.deepEqual(suiteFilter, ['debug'], 'Debug runtime runner only supports its declared debug suite');
  const selectedVectors = vectors.filter((vector) => vectorMatches(vector, flags));
  assert.ok(selectedVectors.length > 0, 'Debug runtime matrix filters removed every vector');

  const operations = [];
  for (const vector of selectedVectors) {
    if (Array.isArray(vector.steps)) {
      assert.ok(vector.steps.length > 0, `${vector.id}: sequence must contain steps`);
      for (const step of vector.steps) addOperation(operations, vector, step);
    } else {
      addOperation(operations, vector, vector);
    }
  }

  const executable = resolveOfslLayoutPath(layout, `build/native/debug/debug_cpp_test${process.platform === 'win32' ? '.exe' : ''}`);
  const input = `${operations.map((operation) => JSON.stringify(operation.request)).join('\n')}\n`;
  const result = runTestProcess(executable, ['--matrix'], {
    cwd: repoRoot,
    input,
    encoding: null,
    shell: false,
    timeout: timeoutMs,
    maxBuffer,
    windowsHide: true,
    env: process.env,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, [
    `Debug C++ matrix child exit=${result.status ?? 'unknown'}`,
    result.stdout?.toString('utf8'),
    result.stderr?.toString('utf8'),
  ].filter(Boolean).join('\n'));

  const stdoutLines = decodeLines(result.stdout, 'Debug C++ stdout');
  const stderrLines = decodeLines(result.stderr, 'Debug C++ stderr');
  const expectedConsoleOperations = operations.filter((operation) => operation.consoleOutput);
  const responseLines = removeExpectedConsoleLines(stdoutLines, expectedConsoleOperations, 'stdout');
  const unexpectedStderr = removeExpectedConsoleLines(stderrLines, expectedConsoleOperations, 'stderr');
  assert.equal(responseLines.length, operations.length,
    `Debug C++ stdout 去除本夹具声明的 Console 行后必须恰有一条 operation JSON-line；实际 ${responseLines.length}/${operations.length}`);
  assert.deepEqual(unexpectedStderr, [],
    `Debug C++ stderr 存在未声明的额外输出: ${unexpectedStderr.join(' | ')}`);

  for (const [index, operation] of operations.entries()) {
    const responseLine = responseLines[index];
    let actual;
    try {
      actual = parseSubprocessJsonResponse({
        stdout: responseLine,
        stderr: '',
        status: 0,
        moduleName: 'debug',
        label: `debug/${operation.vectorId}/cpp`,
      });
    } catch (error) {
      if (!Number.isInteger(error?.code) || typeof error.name !== 'string') throw error;
      actual = normalizeError(error, 'debug');
    }
    if (operation.expected && Object.hasOwn(operation.expected, 'json')) {
      actual = normalizeJsonMatrixValue(actual, operation.expected.json);
    }
    assertExpect(actual, operation.expected, {
      vectorId: operation.vectorId,
      adapter: 'cpp',
      method: operation.method,
    });
  }
  console.log(`DEBUG_CPP vectors=${selectedVectors.length} operations=${operations.length} consoleOutputs=${expectedConsoleOperations.length} consoleOrder=unspecified strictJson=verified extraOutput=rejected cleanup=not-applicable`);
}

function removeExpectedConsoleLines(lines, operations, stream) {
  // CRT flush order can place a JSON response before its Console write; ordering is not product behavior.
  // Match only declared Console payloads on their expected streams, then parse every remaining stdout line as JSON.
  const remaining = [...lines];
  for (const operation of operations) {
    const expected = operation.consoleOutput;
    if (expected.stream !== stream) continue;
    const index = remaining.findIndex((line) => matchesConsoleLine(line, expected));
    assert.ok(index >= 0,
      `${operation.vectorId}: 缺少匹配的 ${stream} Console 行; actual=${JSON.stringify(lines)}`);
    remaining.splice(index, 1);
  }
  return remaining;
}

function matchesConsoleLine(actual, expected) {
  if (Object.hasOwn(expected, 'exact')) return actual === expected.exact;
  return expected.pattern.test(actual);
}

const { argv, flags } = parseArgs();
const layout = resolveRunnerLayout({ sourceRoot: repoRoot, args: argv });
runBuildIfRequested(argv, layout);
runDebugRuntime(argv, flags, layout);
