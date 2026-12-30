import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { mkRepoTempDir } from '../framework/temp-root.mjs';
import {
  nativeRuntimeRpath,
  runProcessTreeTimeoutFixture,
  runtimeLoaderEnvironment,
} from './directStringRealRuntimeFixture.mjs';
import { jsRunnerSource } from './resourceLifecycleSixTargetRuntimeSources.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const moduleName = 'lifecycle_six_runtime';
const className = 'LifecycleSixRuntime';
const layers = Object.freeze({
  cpp: 'generated-cpp-sdk/native-exe',
  wasm: 'generated-ts-sdk/real-emscripten-wasm',
});

export const RESOURCE_LIFECYCLE_RUNTIME_TARGETS = Object.freeze(Object.keys(layers));

let fixturePromise = null;
let fixture = null;

export async function runResourceLifecycleRuntimeTarget(target) {
  assert.ok(RESOURCE_LIFECYCLE_RUNTIME_TARGETS.includes(target), `未知 lifecycle runtime target: ${target}`);
  const prepared = await prepareFixture();
  const spec = prepared.commands[target];
  const result = await runProcessTreeTimeoutFixture(spec.command, spec.args, {
    cwd: spec.cwd,
    deadline: prepared.deadline,
    env: spec.env,
  });
  assertProcessSuccess(`${target} generated lifecycle facade runtime`, result);
  const receipt = parseReceipt(result.stdout, target);
  assert.equal(receipt.target, target);
  assert.equal(receipt.facade, true);
  return { ...receipt, layer: layers[target], claimCeiling: 'generated-sdk-lifecycle-test-fixture-integration' };
}

export async function cleanupResourceLifecycleRuntimeFixture() {
  if (fixturePromise !== null) {
    try { await fixturePromise; } catch { /* 构建失败路径已自行清理。 */ }
  }
  if (fixture?.tempDir) removeFixtureDir(fixture.tempDir);
  fixture = null;
  fixturePromise = null;
}

async function prepareFixture() {
  if (fixturePromise === null) fixturePromise = buildFixture();
  return fixturePromise;
}

async function buildFixture() {
  const deadline = Date.now() + 300_000;
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'resource-lifecycle-active'], 'fixture');
  try {
    const nativeTools = resolveNativeTools({ allowMissing: true });
    assert.ok(nativeTools.node, 'Node.js 不可用');
    if (process.platform === 'win32') assert.ok(nativeTools.vcvars, 'MSVC vcvars64.bat 不可用');
    const emxx = resolveExecutable([
      process.env.EMXX,
      resolve(repoRoot, 'build', 'emsdk', 'upstream', 'emscripten', process.platform === 'win32' ? 'em++.exe' : 'em++'),
      'em++',
    ]);
    assert.ok(emxx, 'em++ 不可用');

    const context = buildLifecycleContext();
    writeFixtureFiles(tempDir, context);
    await buildNative(tempDir, nativeTools, deadline);
    await buildWasm(tempDir, emxx, deadline);
    fixture = { tempDir, deadline, commands: buildCommands(tempDir, nativeTools) };
    return fixture;
  } catch (error) {
    removeFixtureDir(tempDir);
    throw error;
  }
}

function buildLifecycleContext() {
  const fn = (params, returns = { type: 'void' }) => ({
    params,
    returns,
    errors: [],
    attributes: { async: false, requires: [] },
  });
  const input = (name, type) => ({ name, type: { type } });
  const failures = [];
  const context = buildEmitContext({
    idl: {
      encoding: { composite: 'utf8_json' },
      errors: { values: [] },
      idlVersion: '1.0.0',
      module: moduleName,
      namespace: `ofsl.${moduleName}`,
      types: {
        Session: { kind: 'resource', lifecycle: { create: 'createSession', destroy: 'destroySession' } },
      },
      services: {
        [className]: {
          lifecycle: { create: true, destroy: true },
          functions: {
            createSession: fn([input('mode', 'string')], { type: 'Session' }),
            destroySession: fn([input('session', 'Session')]),
            useSession: fn([input('session', 'Session')], { type: 'int32' }),
            metrics: fn([], { type: 'int32' }),
          },
        },
      },
    },
    requestedModuleName: moduleName,
    sdkSurface: className,
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
  }, failures);
  assert.deepEqual(failures, [], 'active lifecycle fixture 必须由真实 Generator 建立上下文');
  return context;
}

function render(context, template) {
  const failures = [];
  const source = renderTemplate(template, context, failures);
  assert.deepEqual(failures, [], `${template} 必须成功渲染`);
  return source;
}

function writeFixtureFiles(tempDir, context) {
  const includeDir = resolve(tempDir, 'dist', 'cpp', moduleName);
  const coreDir = resolve(tempDir, 'cpp', 'core', moduleName);
  const cppDir = resolve(tempDir, 'cpp-sdk');
  const wasmDir = resolve(tempDir, 'wasm-sdk');
  for (const dir of [includeDir, coreDir, cppDir, wasmDir]) {
    mkdirSync(dir, { recursive: true });
  }

  writeFileSync(resolve(includeDir, `ofsn_${moduleName}.h`), render(context, 'generator/templates/c_api/header.ejs'), 'utf8');
  writeFileSync(resolve(includeDir, `${moduleName}_c_api.cpp`), render(context, 'generator/templates/cpp_core/c_api_glue.ejs'), 'utf8');
  writeFileSync(resolve(coreDir, `${moduleName}_core.h`), coreSource(), 'utf8');
  writeFileSync(resolve(tempDir, 'stub.cpp'), stubSource(), 'utf8');

  writeFileSync(resolve(cppDir, `${className}.hpp`), render(context, 'generator/templates/cpp_sdk/sdk.hpp.ejs'), 'utf8');
  writeFileSync(resolve(cppDir, `${className}.cpp`), render(context, 'generator/templates/cpp_sdk/sdk.cpp.ejs'), 'utf8');
  writeFileSync(resolve(cppDir, `${className}Types.hpp`), render(context, 'generator/templates/cpp_sdk/dto.hpp.ejs'), 'utf8');
  writeFileSync(resolve(cppDir, 'main.cpp'), cppRunnerSource(), 'utf8');

  writeFileSync(resolve(wasmDir, 'package.json'), '{"type":"module"}\n', 'utf8');
  const wasmSdkSource = render(context, 'generator/templates/ts_sdk/sdk.ejs');
  assert.doesNotMatch(wasmSdkSource, /FinalizationRegistry/, 'TS/WASM 不得伪造自动 finalizer');
  writeTsAsJs(resolve(wasmDir, `${className}.js`), rewriteRuntimeImport(wasmSdkSource));
  writeFileSync(resolve(wasmDir, 'run.mjs'), jsRunnerSource(className, moduleName), 'utf8');

  writeFileSync(resolve(tempDir, 'CMakeLists.txt'), cmakeSource(tempDir), 'utf8');
}

function rewriteRuntimeImport(source) {
  const runtimeUrl = pathToFileURL(resolve(repoRoot, 'packages', 'ofsl-runtime', 'src', 'index.js')).href;
  return source.replaceAll("'@openfsn/ofsl-runtime'", JSON.stringify(runtimeUrl));
}

function writeTsAsJs(path, source) {
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
  });
  assert.equal(output.diagnostics?.length ?? 0, 0, 'generated TS lifecycle SDK 必须可转译');
  writeFileSync(path, output.outputText, 'utf8');
}

async function buildNative(tempDir, nativeTools, deadline) {
  const { cmake, ninja } = resolveCmakeTools();
  const buildDir = resolve(tempDir, 'build');
  const args = ['-S', tempDir, '-B', buildDir];
  if (process.platform === 'win32' && ninja) {
    const ninjaProgram = /[\\/]/.test(ninja) ? toCmakePath(ninja) : ninja;
    args.push('-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${ninjaProgram}`);
  }
  assertProcessSuccess('configure active lifecycle fixture', await runBuildStep(cmake, args, {
    tempDir, nativeTools, deadline, name: 'configure',
  }));
  assertProcessSuccess('build active lifecycle fixture', await runBuildStep(cmake, ['--build', buildDir, '--parallel'], {
    tempDir, nativeTools, deadline, name: 'build',
  }));
}

async function buildWasm(tempDir, emxx, deadline) {
  const output = resolve(tempDir, 'wasm-sdk', `${moduleName}.js`);
  const exports = [
    '_ofsn_alloc', '_ofsn_free', '_ofsn_status_name_get', '_ofsn_status_message_get',
    `_ofsn_${moduleName}_create`, `_ofsn_${moduleName}_destroy`,
    `_ofsn_${moduleName}_session_create`, `_ofsn_${moduleName}_session_destroy`,
    `_ofsn_${moduleName}_use_session`, `_ofsn_${moduleName}_metrics`, '_fixture_core_calls', '_malloc', '_free',
  ];
  const args = [
    resolve(tempDir, 'stub.cpp'),
    resolve(repoRoot, 'cpp', 'runtime', 'ofsn_runtime.cpp'),
    resolve(repoRoot, 'cpp', 'runtime', 'ofsn_context.cpp'),
    '-std=c++20', '-fexceptions',
    '-I', tempDir, '-I', resolve(tempDir, 'dist', 'cpp', moduleName), '-I', resolve(repoRoot, 'cpp', 'runtime'),
    '-sDISABLE_EXCEPTION_CATCHING=0', '-sWASM_BIGINT', '-sMODULARIZE=1', '-sEXPORT_ES6=1',
    '-sALLOW_MEMORY_GROWTH=1', '-sENVIRONMENT=node', '-sEXPORTED_RUNTIME_METHODS=["HEAPU8"]',
    `-sEXPORTED_FUNCTIONS=${JSON.stringify(exports)}`, '-o', output,
  ];
  assertProcessSuccess('build real lifecycle WASM fixture', await runProcessTreeTimeoutFixture(emxx, args, {
    cwd: tempDir, deadline, env: process.env,
  }));
}

function buildCommands(tempDir, nativeTools) {
  const runtime = resolve(tempDir, 'runtime');
  const env = {
    ...process.env,
    OFSL_NATIVE_ALLOWLIST_ROOT: runtime,
    ...runtimeLoaderEnvironment(runtime, process.env, process.platform),
  };
  return {
    cpp: { command: resolve(runtime, process.platform === 'win32' ? 'lifecycle_cpp.exe' : 'lifecycle_cpp'), args: [], cwd: runtime, env },
    wasm: { command: nativeTools.node, args: [resolve(tempDir, 'wasm-sdk', 'run.mjs')], cwd: resolve(tempDir, 'wasm-sdk'), env },
  };
}

function cmakeSource(tempDir) {
  const rpath = nativeRuntimeRpath(process.platform);
  const rpathProperties = rpath ? `BUILD_RPATH "${rpath}" INSTALL_RPATH "${rpath}"` : '';
  const cppRpath = rpathProperties ? `set_target_properties(lifecycle_cpp PROPERTIES ${rpathProperties})` : '';
  return `cmake_minimum_required(VERSION 3.24)
project(ofsl_lifecycle_six_target LANGUAGES CXX)
set(RUNTIME_DIR "${toCmakePath(resolve(tempDir, 'runtime'))}")

add_library(lifecycle_runtime SHARED
  stub.cpp
  "${toCmakePath(resolve(repoRoot, 'cpp', 'runtime', 'ofsn_runtime.cpp'))}"
  "${toCmakePath(resolve(repoRoot, 'cpp', 'runtime', 'ofsn_context.cpp'))}")
target_compile_features(lifecycle_runtime PRIVATE cxx_std_20)
target_include_directories(lifecycle_runtime PUBLIC
  "${toCmakePath(tempDir)}"
  "${toCmakePath(resolve(tempDir, 'dist', 'cpp', moduleName))}"
  "${toCmakePath(resolve(repoRoot, 'cpp', 'runtime'))}")
set_target_properties(lifecycle_runtime PROPERTIES OUTPUT_NAME "ofsl_${moduleName}" WINDOWS_EXPORT_ALL_SYMBOLS ON
  RUNTIME_OUTPUT_DIRECTORY "\${RUNTIME_DIR}" LIBRARY_OUTPUT_DIRECTORY "\${RUNTIME_DIR}" ARCHIVE_OUTPUT_DIRECTORY "\${RUNTIME_DIR}")

add_executable(lifecycle_cpp cpp-sdk/${className}.cpp cpp-sdk/main.cpp)
target_compile_features(lifecycle_cpp PRIVATE cxx_std_20)
target_include_directories(lifecycle_cpp PRIVATE cpp-sdk "${toCmakePath(resolve(tempDir, 'dist', 'cpp', moduleName))}")
target_link_libraries(lifecycle_cpp PRIVATE lifecycle_runtime)
set_target_properties(lifecycle_cpp PROPERTIES RUNTIME_OUTPUT_DIRECTORY "\${RUNTIME_DIR}")
${cppRpath}

if(MSVC)
  foreach(target lifecycle_runtime lifecycle_cpp)
    target_compile_options(\${target} PRIVATE /utf-8 /EHsc)
  endforeach()
endif()
`;
}

function coreSource() {
  const persistentCloseFailure = process.env.OFSL_LIFECYCLE_TEST_MUTATION === 'persistent-close-failure';
  return `#pragma once
#include <atomic>
#include <cstdint>
#include <string>
#include <unordered_map>
#include <stdexcept>

namespace ofsl::${moduleName} {
class ${className}Core {
public:
  inline static std::atomic<std::int32_t> calls{0};
  inline static std::atomic<std::uint64_t> next_token{1};
  std::unordered_map<std::uint64_t, std::int32_t> close_failures;

  std::uint64_t createSession(const std::string& mode) {
    ++calls;
    const auto token = next_token++;
    if (mode == "retry" || mode == "owner-error") close_failures[token] = 1;
    return token;
  }

  void destroySession(std::uint64_t token) {
    ++calls;
    auto failure = close_failures.find(token);
    if (failure != close_failures.end() && (${persistentCloseFailure ? 'true' : 'false'} || failure->second-- > 0)) {
      throw std::runtime_error("injected resource close failure");
    }
    close_failures.erase(token);
  }

  std::int32_t useSession(std::uint64_t) {
    ++calls;
    return 7;
  }

  std::int32_t metrics() const { return calls.load(); }
};
} // namespace ofsl::${moduleName}
`;
}

function stubSource() {
  return `#include "dist/cpp/${moduleName}/${moduleName}_c_api.cpp"
extern "C" std::int32_t fixture_core_calls() {
  return ofsl::${moduleName}::${className}Core::calls.load();
}
`;
}

function cppRunnerSource() {
  return String.raw`#include "${className}.hpp"
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

using ofsl::${moduleName}::${className};
using ofsl::${moduleName}::OFSLError;

void require(bool value, const char* message) {
  if (!value) throw std::runtime_error(message);
}

int main() {
  try {
    ${className} first;
    std::vector<std::string> done;

    auto closed = first.createSession("normal");
    first.destroySession(closed);
    first.destroySession(closed);
    done.emplace_back("resource-first-idempotent");

    auto retry = first.createSession("retry");
    const auto retry_before = first.metrics();
    bool retry_failed = false;
    try { first.destroySession(retry); }
    catch (const OFSLError& error) { retry_failed = error.code == OFSN_ERR_INTERNAL; }
    require(retry_failed, "failed close must expose first error");
    require(first.metrics() == retry_before + 1, "failed close must reach Core once");
    first.destroySession(retry);
    const auto retry_closed = first.metrics();
    first.destroySession(retry);
    require(first.metrics() == retry_closed, "successful retry must make later close local");
    done.emplace_back("resource-close-failure-retry");

    auto foreign = first.createSession("normal");
    ${className} second;
    const auto wrong_before = first.metrics();
    bool wrong_owner = false;
    try { (void)second.useSession(foreign); }
    catch (const OFSLError& error) { wrong_owner = error.code == OFSN_ERR_NOT_INITIALIZED; }
    require(wrong_owner, "wrong owner must map OFSLError(-4)");
    require(first.metrics() == wrong_before, "wrong owner must not call C ABI");
    first.destroySession(foreign);
    require(second.destroy() == OFSN_OK, "second owner destroy");
    done.emplace_back("wrong-owner-local-reject");

    auto orphan = first.createSession("normal");
    require(first.destroy() == OFSN_OK, "owner-first destroy");
    ${className} probe;
    const auto dead_before = probe.metrics();
    require(orphan.destroy() == OFSN_OK, "dead owner resource close must be local success");
    bool dead_owner = false;
    try { (void)first.metrics(); }
    catch (const OFSLError& error) { dead_owner = error.code == OFSN_ERR_NOT_INITIALIZED; }
    require(dead_owner, "dead owner must map OFSLError(-4)");
    require(probe.metrics() == dead_before, "dead owner calls must not reach C ABI");
    done.emplace_back("owner-first-dead-zero-downcall");
    require(probe.destroy() == OFSN_OK, "probe destroy");

    ${className} failing_owner;
    auto reclaimed = failing_owner.createSession("normal");
    auto failing = failing_owner.createSession("owner-error");
    const auto owner_error_before = failing_owner.metrics();
    require(failing_owner.destroy() == OFSN_ERR_INTERNAL, "owner destroy must return first close error");
    ${className} owner_error_probe;
    require(owner_error_probe.metrics() == owner_error_before + 2, "owner destroy must continue reverse cleanup after first error");
    const auto owner_dead_calls = owner_error_probe.metrics();
    require(failing_owner.destroy() == OFSN_OK, "dead owner repeat destroy must be local success");
    require(failing.destroy() == OFSN_OK && reclaimed.destroy() == OFSN_OK, "dead owner resources must close locally");
    require(owner_error_probe.metrics() == owner_dead_calls, "dead owner repeat calls must not reach C ABI");
    done.emplace_back("owner-close-first-error-dead");
    require(owner_error_probe.destroy() == OFSN_OK, "owner error probe destroy");

    ${className} finalizer_owner;
    const auto finalizer_before = finalizer_owner.metrics();
    { auto finalized = finalizer_owner.createSession("retry"); }
    require(finalizer_owner.metrics() == finalizer_before + 2, "C++ RAII destructor failure must stay silent");
    require(finalizer_owner.destroy() == OFSN_OK, "finalizer owner destroy");
    ${className} finalizer_probe;
    require(finalizer_probe.metrics() == finalizer_before + 3, "finalizer owner must retry and reclaim resource");
    require(finalizer_probe.destroy() == OFSN_OK, "finalizer probe destroy");
    done.emplace_back("finalizer-boundary");

    std::cout << "{\"target\":\"cpp\",\"facade\":true,\"scenarios\":[";
    for (std::size_t i = 0; i < done.size(); ++i) {
      if (i != 0) std::cout << ',';
      std::cout << '\"' << done[i] << '\"';
    }
    std::cout << "],\"finalizer\":\"raii-silent\"}\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
  }
}
`;
}

async function runBuildStep(command, args, { tempDir, nativeTools, deadline, name }) {
  if (process.platform !== 'win32') {
    return runProcessTreeTimeoutFixture(command, args, { cwd: tempDir, deadline, env: process.env });
  }
  const batch = resolve(tempDir, `${name}.cmd`);
  writeFileSync(batch, [
    '@echo off',
    'setlocal EnableExtensions',
    `call "${nativeTools.vcvars}" >nul`,
    'if errorlevel 1 exit /b %errorlevel%',
    `${quoteCmdArg(command)} ${args.map(quoteCmdArg).join(' ')}`,
    'exit /b %errorlevel%',
  ].join('\r\n'), 'utf8');
  return runProcessTreeTimeoutFixture('cmd.exe', ['/d', '/s', '/c', batch], {
    cwd: tempDir, deadline, env: process.env,
  });
}

function parseReceipt(stdout, target) {
  const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
  assert.ok(lines.length > 0, `${target} 未输出结构化 runtime receipt`);
  try {
    return JSON.parse(lines.at(-1));
  } catch (error) {
    throw new Error(`${target} receipt 不是有效 JSON: ${lines.at(-1)}`, { cause: error });
  }
}

function resolveExecutable(candidates) {
  for (const candidate of candidates.filter(Boolean)) {
    if (String(candidate).includes('/') || String(candidate).includes('\\')) {
      const normalized = resolve(candidate);
      if (existsSync(normalized)) return normalized;
      continue;
    }
    const result = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [candidate], {
      encoding: 'utf8', shell: false, windowsHide: true, timeout: 10_000,
    });
    const found = result.status === 0 ? result.stdout.trim().split(/\r?\n/).find(Boolean) : null;
    if (found && existsSync(found)) return found;
  }
  return null;
}

function removeFixtureDir(tempDir) {
  const target = resolve(tempDir);
  const root = resolve(repoRoot, 'temp', 'tests', 'resource-lifecycle-active');
  assert.ok(target.startsWith(`${root}\\`) || target.startsWith(`${root}/`), `拒绝清理越界目录: ${target}`);
  rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  assert.equal(existsSync(target), false, 'active lifecycle fixture 必须清理唯一 temp 目录');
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
