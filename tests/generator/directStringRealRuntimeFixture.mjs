import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { expandV2TsSdkOwnerPlans, renderV2TsSdkOwnerPlans } from '../../scripts/generator/lib/ts-sdk-sharding.mjs';
import { mkRepoTempDir } from '../framework/temp-root.mjs';
import { createDirectStringMatrix, renderMatrixTemplate } from './directStringFixture.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const moduleName = 'direct_string_matrix';
const className = 'DirectStringMatrix';
const scenarioNames = Object.freeze([
  'direct-string-empty',
  'direct-string-unicode-nul',
  'bytes-b2s-retry',
  'json-unicode',
  'optional-probe-absent',
  'optional-final-absent',
]);
const layers = Object.freeze({
  cpp: 'generated-cpp-sdk/native-exe',
  wasm: 'generated-ts-sdk/real-emscripten-wasm',
});
const expectedCallCount = 12;

export const DIRECT_STRING_RUNTIME_TARGETS = Object.freeze(Object.keys(layers));

export function runtimeLibraryFileName(base, platform) {
  if (platform === 'win32') return `${base}.dll`;
  if (platform === 'darwin') return `lib${base}.dylib`;
  return `lib${base}.so`;
}

export function runtimeLoaderEnvironment(runtime, env, platform) {
  const key = platform === 'win32'
    ? 'PATH'
    : platform === 'darwin'
      ? 'DYLD_LIBRARY_PATH'
      : 'LD_LIBRARY_PATH';
  const separator = platform === 'win32' ? ';' : ':';
  return { [key]: env[key] ? `${runtime}${separator}${env[key]}` : runtime };
}

export function nativeRuntimeRpath(platform) {
  if (platform === 'win32') return '';
  return platform === 'darwin' ? '@loader_path' : '$ORIGIN';
}

export function spawnProcessOptions(platform, cwd, env) {
  return { cwd, env, shell: false, windowsHide: true, detached: platform !== 'win32' };
}

export function processGroupKillTarget(pid, platform, currentPid = process.pid) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid === currentPid) {
    throw new Error(`unsafe process id: ${pid}`);
  }
  return platform === 'win32' ? pid : -pid;
}

export function runProcessTreeTimeoutFixture(command, args, options) {
  return runProcess(command, args, options);
}

export function normalizeRuntimeReceipt(target, layer, receipt) {
  assert.equal(receipt.target, target, `${target} child receipt target 不匹配`);
  assert.equal(receipt.facade, true, `${target} child receipt 必须证明 generated facade`);
  assert.deepEqual(receipt.scenarios, scenarioNames, `${target} scenario receipt 不完整`);
  assert.equal(receipt.calls, expectedCallCount, `${target} exact C ABI call count 不匹配`);
  assert.equal(receipt.outstandingAllocations, 0, `${target} child receipt 分配未归零`);
  return {
    ...receipt,
    layer,
    claimCeiling: 'generated-sdk-test-fixture-integration',
  };
}

let fixturePromise = null;
let fixture = null;

export async function runDirectStringRuntimeTarget(target) {
  assert.ok(DIRECT_STRING_RUNTIME_TARGETS.includes(target), `未知 direct-string runtime target: ${target}`);
  const prepared = await prepareFixture();
  const spec = prepared.commands[target];
  const result = await runProcess(spec.command, spec.args, {
    cwd: spec.cwd,
    deadline: prepared.deadline,
    env: spec.env,
  });
  assertProcessSuccess(`${target} generated facade runtime`, result);
  const receipt = parseReceipt(result.stdout, target);
  return normalizeRuntimeReceipt(target, layers[target], receipt);
}

export async function cleanupDirectStringRuntimeFixture() {
  if (fixturePromise !== null) {
    try { await fixturePromise; } catch { /* prepare 自己已清理失败目录。 */ }
  }
  if (fixture?.tempDir) {
    const target = resolve(fixture.tempDir);
    const allowedRoot = resolve(repoRoot, 'temp', 'tests', 'direct-string-six-target');
    assert.ok(target.startsWith(`${allowedRoot}\\`) || target.startsWith(`${allowedRoot}/`), `拒绝清理越界目录: ${target}`);
    rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    assert.equal(existsSync(target), false, 'runtime fixture 正常路径必须清理唯一 temp 目录');
  }
  fixture = null;
  fixturePromise = null;
}

async function prepareFixture() {
  if (fixturePromise === null) fixturePromise = buildFixture();
  return fixturePromise;
}

async function buildFixture() {
  const deadline = Date.now() + 300_000;
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'direct-string-six-target'], 'fixture');
  try {
    const nativeTools = resolveNativeTools({ allowMissing: true });
    assert.ok(nativeTools.node, 'Node.js 不可用');
    if (process.platform === 'win32') assert.ok(nativeTools.vcvars, 'MSVC vcvars64.bat 不可用');
    const emxx = resolveExecutable([process.env.EMXX, resolve(repoRoot, 'build', 'emsdk', 'upstream', 'emscripten', process.platform === 'win32' ? 'em++.exe' : 'em++'), 'em++']);
    assert.ok(emxx, 'em++ 不可用');

    const context = createDirectStringMatrix({
      cases: [
        ['scalar', { type: 'int32' }],
        ['string', { type: 'string' }],
        ['optionalString', { type: 'optional', item: { type: 'string' } }],
        ['bytes', { type: 'bytes' }],
        ['json', { type: 'Profile' }],
      ],
      includeAuthorized: false,
    });
    writeFixtureFiles(tempDir, context);
    await buildNative(tempDir, nativeTools, deadline);
    await buildWasm(tempDir, emxx, deadline);
    fixture = { tempDir, deadline, commands: buildCommands(tempDir, nativeTools) };
    return fixture;
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    assert.equal(existsSync(tempDir), false, 'runtime fixture 失败路径必须清理唯一 temp 目录');
    throw error;
  }
}

function writeFixtureFiles(tempDir, context) {
  const includeDir = resolve(tempDir, 'include');
  const cppDir = resolve(tempDir, 'cpp');
  const tsDir = resolve(tempDir, 'wasm-sdk');
  for (const dir of [includeDir, cppDir, tsDir]) mkdirSync(dir, { recursive: true });

  writeFileSync(resolve(includeDir, `ofsn_${moduleName}.h`), renderMatrixTemplate(context, 'generator/templates/c_api/header.ejs'), 'utf8');
  copyFileSync(resolve(import.meta.dirname, 'fixtures', 'direct-string-runtime', 'stub.cpp'), resolve(tempDir, 'stub.cpp'));

  const failures = [];
  const cppPlans = renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: `dist/cpp_sdk/${moduleName}/${className}.hpp`,
    outputPath: resolve(cppDir, `${className}.hpp`),
  }, context, failures);
  assert.deepEqual(failures, [], 'C++ Header-Only SDK 必须渲染成功');
  for (const plan of cppPlans) {
    mkdirSync(dirname(plan.outputPath), { recursive: true });
    writeFileSync(plan.outputPath, plan.text, 'utf8');
  }
  writeFileSync(resolve(cppDir, `${className}Types.hpp`), renderMatrixTemplate(context, 'generator/templates/cpp_sdk/dto.hpp.ejs'), 'utf8');
  writeFileSync(resolve(cppDir, 'main.cpp'), cppRunnerSource(), 'utf8');

  writeFileSync(resolve(tsDir, 'package.json'), '{"type":"module"}\n', 'utf8');
  const tsBasePlan = {
    templatePath: 'generator/templates/ts_sdk/sdk.ejs',
    relativeOutputPath: `dist/ts/${moduleName}/${className}.ts`,
    outputPath: resolve(tsDir, `${className}.ts`),
    moduleName,
    isV2: true,
    deliveryProfile: 'test_fixture',
  };
  const tsPlans = expandV2TsSdkOwnerPlans([tsBasePlan], context, tsDir, failures, { generatedRoot: tsDir });
  for (const plan of tsPlans) {
    const artifacts = plan.templatePath === 'generator/templates/ts_sdk/sdk-owner.ejs'
      ? renderV2TsSdkOwnerPlans(plan, context, failures, { generatedRoot: tsDir })
      : [{ outputPath: plan.outputPath, text: renderTemplate(plan.templatePath, context, failures) }];
    for (const artifact of artifacts) {
      const outPath = artifact.outputPath.replace(/\.ts$/u, '.js');
      mkdirSync(dirname(outPath), { recursive: true });
      writeTsAsJs(outPath, rewriteRuntimeImport(artifact.text));
    }
  }
  assert.deepEqual(failures, [], 'TS owner SDK 必须渲染成功');
  writeFileSync(resolve(tsDir, 'run.mjs'), jsRunnerSource(), 'utf8');

  writeFileSync(resolve(tempDir, 'CMakeLists.txt'), cmakeSource(tempDir), 'utf8');
}

function rewriteRuntimeImport(source) {
  const runtimeUrl = pathToFileURL(resolve(repoRoot, 'packages', 'ofsl-runtime', 'dist', 'index.js')).href;
  return source
    .replaceAll("'@openfsn/ofsl-runtime'", JSON.stringify(runtimeUrl))
    .replace(/from '(\.[^']+)'/gu, (_, specifier) => (specifier.endsWith('.js') ? `from '${specifier}'` : `from '${specifier}.js'`));
}

function writeTsAsJs(path, source) {
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  writeFileSync(path, output, 'utf8');
}

async function buildNative(tempDir, nativeTools, deadline) {
  const { cmake, ninja } = resolveCmakeTools();
  const buildDir = resolve(tempDir, 'build');
  const args = ['-S', tempDir, '-B', buildDir];
  if (process.platform === 'win32' && ninja) {
    const ninjaProgram = /[\\/]/.test(ninja) ? toCmakePath(ninja) : ninja;
    args.push('-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${ninjaProgram}`);
  }
  assertProcessSuccess('configure native runtime fixture', await runBuildStep(cmake, args, { tempDir, nativeTools, deadline, name: 'configure' }));
  assertProcessSuccess('build native runtime fixture', await runBuildStep(cmake, ['--build', buildDir, '--parallel'], { tempDir, nativeTools, deadline, name: 'build' }));
  const runtime = resolve(tempDir, 'runtime');
}

async function buildWasm(tempDir, emxx, deadline) {
  const output = resolve(tempDir, 'wasm-sdk', `${moduleName}.wasm.js`);
  const exported = [
    '_ofsn_alloc', '_ofsn_realloc', '_ofsn_free', '_ofsn_status_name_get', '_ofsn_status_message_get',
    '_ofsn_context_create_from_json', '_ofsn_context_destroy', '_ofsn_context_has_permission',
    '_ofsn_direct_string_scalar_read', '_ofsn_direct_string_string_read',
    '_ofsn_direct_string_optional_string_read', '_ofsn_direct_string_bytes_read',
    '_ofsn_direct_string_json_read', '_malloc', '_free',
  ];
  const args = [
    resolve(tempDir, 'stub.cpp'), '-std=c++20', '-fexceptions',
    '-I', resolve(tempDir, 'include'), '-I', resolve(repoRoot, 'cpp', 'runtime'),
    '-sDISABLE_EXCEPTION_CATCHING=0', '-sWASM_BIGINT', '-sMODULARIZE=1', '-sEXPORT_ES6=1',
    '-sALLOW_MEMORY_GROWTH=1', '-sENVIRONMENT=node', '-sEXPORTED_RUNTIME_METHODS=["HEAPU8"]',
    `-sEXPORTED_FUNCTIONS=${JSON.stringify(exported)}`, '-o', output,
  ];
  const result = await runProcess(emxx, args, { cwd: tempDir, deadline });
  assertProcessSuccess('build real em++ WASM fixture', result);
}

function buildCommands(tempDir, nativeTools) {
  const runtime = resolve(tempDir, 'runtime');
  const baseEnv = {
    ...process.env,
    OFSL_NATIVE_ALLOWLIST_ROOT: runtime,
    ...runtimeLoaderEnvironment(runtime, process.env, process.platform),
  };
  return {
    cpp: { command: resolve(runtime, process.platform === 'win32' ? 'direct_string_cpp.exe' : 'direct_string_cpp'), args: [], cwd: runtime, env: baseEnv },
    wasm: { command: nativeTools.node, args: [resolve(tempDir, 'wasm-sdk', 'run.mjs')], cwd: resolve(tempDir, 'wasm-sdk'), env: baseEnv },
  };
}

function cmakeSource(tempDir) {
  const rpath = nativeRuntimeRpath(process.platform);
  const rpathProperties = rpath ? `BUILD_RPATH "${rpath}" INSTALL_RPATH "${rpath}"` : '';
  const cppRpathCommand = rpathProperties ? `set_target_properties(direct_string_cpp PROPERTIES ${rpathProperties})` : '';
  return `cmake_minimum_required(VERSION 3.24)
project(ofsl_direct_string_six_target LANGUAGES CXX)

set(RUNTIME_DIR "${toCmakePath(resolve(tempDir, 'runtime'))}")
add_library(direct_string_runtime SHARED stub.cpp)
target_compile_features(direct_string_runtime PRIVATE cxx_std_20)
target_include_directories(direct_string_runtime PUBLIC
  "${toCmakePath(resolve(tempDir, 'include'))}"
  "${toCmakePath(resolve(repoRoot, 'cpp', 'runtime'))}")
set_target_properties(direct_string_runtime PROPERTIES
  OUTPUT_NAME "ofsl_${moduleName}"
  WINDOWS_EXPORT_ALL_SYMBOLS ON
  RUNTIME_OUTPUT_DIRECTORY "\${RUNTIME_DIR}"
  LIBRARY_OUTPUT_DIRECTORY "\${RUNTIME_DIR}"
  ARCHIVE_OUTPUT_DIRECTORY "\${RUNTIME_DIR}")

add_executable(direct_string_cpp cpp/main.cpp)
target_compile_features(direct_string_cpp PRIVATE cxx_std_20)
target_include_directories(direct_string_cpp PRIVATE cpp)
target_link_libraries(direct_string_cpp PRIVATE direct_string_runtime)
set_target_properties(direct_string_cpp PROPERTIES RUNTIME_OUTPUT_DIRECTORY "\${RUNTIME_DIR}")
${cppRpathCommand}

if(MSVC)
  target_compile_options(direct_string_runtime PRIVATE /utf-8 /EHsc)
  target_compile_options(direct_string_cpp PRIVATE /utf-8 /EHs-c- /D_HAS_EXCEPTIONS=0)
else()
  target_compile_options(direct_string_cpp PRIVATE -fno-exceptions)
endif()
`;
}

function cppRunnerSource() {
  return String.raw`#include "DirectStringMatrix.hpp"

#include <stdio.h>
#include <stdlib.h>

using openfsn::direct_string_matrix::DirectStringMatrix;

static int fail(const char* message) noexcept {
  fprintf(stderr, "%s\n", message);
  return 1;
}

int main() {
  const char* scenarios[6]{};
  size_t scenarioCount = 0U;

  {
    const auto emptyRes = DirectStringMatrix::string(::openfsn::StringView(""));
    if (!emptyRes.ok() || !emptyRes.value().empty()) return fail("empty direct string");
    scenarios[scenarioCount++] = "direct-string-empty";

    const char embeddedRaw[] = {'\xe6', '\xb1', '\x89', '\0', 'A'};
    const ::openfsn::StringView embedded(embeddedRaw, sizeof(embeddedRaw));
    const auto embRes = DirectStringMatrix::string(embedded);
    if (!embRes.ok() || !(embRes.value().view() == embedded)) return fail("UTF-8/NUL direct string");
    scenarios[scenarioCount++] = "direct-string-unicode-nul";

    const uint8_t expectedBytesRaw[] = {0x00, 0xff, 0x41, 0x00};
    const auto bytesRes = DirectStringMatrix::bytes(::openfsn::StringView("retry"));
    if (!bytesRes.ok() || !(bytesRes.value().view() == ::openfsn::ByteSpan(expectedBytesRaw))) return fail("B2S retry");
    scenarios[scenarioCount++] = "bytes-b2s-retry";

    const auto jsonRes = DirectStringMatrix::json(::openfsn::StringView("汉字"));
    if (!jsonRes.ok() || !(jsonRes.value().displayName == "汉字")) return fail("UTF-8 JSON");
    scenarios[scenarioCount++] = "json-unicode";

    const auto optProbeRes = DirectStringMatrix::optionalString(::openfsn::StringView("absent"));
    if (!optProbeRes.ok() || optProbeRes.value().has_value()) return fail("optional probe absent");
    scenarios[scenarioCount++] = "optional-probe-absent";

    const auto optFinalRes = DirectStringMatrix::optionalString(::openfsn::StringView("final-absent"));
    if (!optFinalRes.ok() || optFinalRes.value().has_value()) return fail("optional final absent");
    scenarios[scenarioCount++] = "optional-final-absent";
  }

  const auto callsRes = DirectStringMatrix::scalar(::openfsn::StringView("metrics:calls"));
  const auto allocsRes = DirectStringMatrix::scalar(::openfsn::StringView("metrics:allocations"));
  if (!callsRes.ok() || !allocsRes.ok()) return fail("metrics scalar");

  printf("{\"target\":\"cpp\",\"facade\":true,\"scenarios\":[");
  for (size_t i = 0U; i < scenarioCount; ++i) {
    if (i != 0U) putchar(',');
    printf("\"%s\"", scenarios[i]);
  }
  printf("],\"calls\":%d,\"outstandingAllocations\":%d}\n", callsRes.value(), allocsRes.value());
  return 0;
}
`;
}

function jsRunnerSource() {
  return `import assert from 'node:assert/strict';
import { ${className} } from './${className}.js';

const scenarios = [];
assert.equal(await ${className}.string(''), '');
scenarios.push('direct-string-empty');
const embedded = '汉\\u0000A'.replace('\\\\u0000', '\\u0000');
assert.equal(await ${className}.string(embedded), embedded);
scenarios.push('direct-string-unicode-nul');
assert.deepEqual([...await ${className}.bytes('retry')], [0, 255, 65, 0]);
scenarios.push('bytes-b2s-retry');
assert.equal((await ${className}.json('汉字')).displayName, '汉字');
scenarios.push('json-unicode');
assert.equal(await ${className}.optionalString('absent'), null);
scenarios.push('optional-probe-absent');
assert.equal(await ${className}.optionalString('final-absent'), null);
scenarios.push('optional-final-absent');
const calls = await ${className}.scalar('metrics:calls');
const outstandingAllocations = await ${className}.scalar('metrics:allocations');
console.log(JSON.stringify({ target: 'wasm', facade: true, scenarios, calls, outstandingAllocations }));
`;
}

async function runBuildStep(command, args, { tempDir, nativeTools, deadline, name }) {
  if (process.platform !== 'win32') return runProcess(command, args, { cwd: tempDir, deadline });
  const batch = resolve(tempDir, `${name}.cmd`);
  writeFileSync(batch, [
    '@echo off',
    'setlocal EnableExtensions',
    `call "${nativeTools.vcvars}" >nul`,
    'if errorlevel 1 exit /b %errorlevel%',
    `${quoteCmdArg(command)} ${args.map(quoteCmdArg).join(' ')}`,
    'exit /b %errorlevel%',
  ].join('\r\n'), 'utf8');
  return runProcess('cmd.exe', ['/d', '/s', '/c', batch], { cwd: tempDir, deadline });
}

function runProcess(command, args, { cwd, deadline, env = process.env }) {
  const timeout = deadline - Date.now();
  assert.ok(timeout > 0, `全局 deadline 已耗尽，未启动: ${command}`);
  return new Promise((resolvePromise) => {
    const isWindowsCommandScript = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(command);
    const launchCommand = isWindowsCommandScript ? 'cmd.exe' : command;
    const launchArgs = isWindowsCommandScript
      ? ['/d', '/s', '/c', [quoteCmdArg(command), ...args.map(quoteCmdArg)].join(' ')]
      : args;
    const child = spawn(launchCommand, launchArgs, spawnProcessOptions(process.platform, cwd, env));
    let stdout = '';
    let stderr = '';
    let processError = null;
    let timedOut = false;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout = appendBounded(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = appendBounded(stderr, chunk); });
    child.on('error', (error) => { processError = error; });
    const timer = setTimeout(() => {
      timedOut = true;
      terminateProcessTree(child);
    }, timeout);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolvePromise({ code, signal, stdout, stderr, error: processError, timedOut });
    });
  });
}

function parseReceipt(stdout, target) {
  const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
  assert.ok(lines.length > 0, `${target} 未输出结构化 receipt`);
  let receipt;
  try { receipt = JSON.parse(lines.at(-1)); } catch (error) {
    throw new Error(`${target} receipt 不是有效 JSON: ${lines.at(-1)}`, { cause: error });
  }
  assert.equal(Number.isInteger(receipt.calls), true, `${target} calls 必须是整数`);
  assert.equal(Number.isInteger(receipt.outstandingAllocations), true, `${target} outstandingAllocations 必须是整数`);
  return receipt;
}

function resolveExecutable(candidates) {
  for (const candidate of candidates.filter(Boolean)) {
    if (String(candidate).includes('/') || String(candidate).includes('\\')) {
      const normalized = resolve(candidate);
      if (existsSync(normalized)) return normalized;
      continue;
    }
    const result = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [candidate], {
      encoding: 'utf8', shell: false, windowsHide: true,
    });
    const found = result.status === 0 ? result.stdout.trim().split(/\r?\n/).find(Boolean) : null;
    if (found && existsSync(found)) return found;
  }
  return null;
}

function terminateProcessTree(child) {
  if (!child.pid) return;
  const target = processGroupKillTarget(child.pid, process.platform);
  if (process.platform === 'win32') {
    spawnSync('taskkill.exe', ['/pid', String(target), '/t', '/f'], {
      encoding: 'utf8', shell: false, windowsHide: true,
    });
  } else {
    try {
      process.kill(target, 'SIGKILL');
    } catch (error) {
      if (error?.code !== 'ESRCH') throw error;
    }
  }
}

function appendBounded(current, chunk) {
  const next = current + chunk;
  return next.length <= 2_000_000 ? next : next.slice(-2_000_000);
}

function assertProcessSuccess(label, result) {
  assert.equal(result.timedOut, false, `${label} 超过全局 deadline\n${processFailure(result)}`);
  assert.equal(result.error, null, `${label} 无法启动\n${processFailure(result)}`);
  assert.equal(result.code, 0, `${label} 失败（exit=${result.code}, signal=${result.signal ?? 'none'}）\n${processFailure(result)}`);
}

function processFailure(result) {
  return [result.error?.stack, result.stdout, result.stderr].filter(Boolean).join('\n');
}

function quoteCmdArg(value) {
  const text = String(value);
  return /[\s&()^]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function toCmakePath(path) {
  return resolve(path).replaceAll('\\', '/');
}
