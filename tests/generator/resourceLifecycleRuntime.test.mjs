// Plan 0025 RED：真实 Emscripten WASM 双实例必须经生成 TS facade 验证资源 owner 生命周期。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import ts from 'typescript';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const moduleName = 'lifecycle_wasm_fixture';
const sdkSurface = 'LifecycleWasmFixture';
const targets = ['ts', 'cpp_sdk', 'node', 'php', 'java', 'python'];

test('RFC-0015 真实 WASM 双实例必须对 generated TS resource facade fail-closed，并在 owner dead 后零 C downcall', {
  timeout: 180_000,
}, async (t) => {
  const emxx = findEmxx();
  if (!emxx) return t.skip('本机无 em++，真实 WASM lifecycle 运行时被环境阻塞');

  const deadline = Date.now() + 160_000;
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'resource-lifecycle-wasm'], 'fixture');
  try {
    const context = buildContext();
    writeFixture(tempDir, context);
    buildWasm(tempDir, emxx, deadline);

    const sdkModule = await import(`${pathToFileURL(resolve(tempDir, 'sdk', `${sdkSurface}.js`)).href}?fixture=${Date.now()}`);
    const wasmModule = await import(`${pathToFileURL(resolve(tempDir, 'sdk', `${moduleName}.wasm.js`)).href}?fixture=${Date.now()}`);
    const factory = wasmModule.default ?? wasmModule.createModule;
    assert.equal(typeof factory, 'function', 'Emscripten glue 必须导出 module factory');

    const instances = [];
    const moduleFactory = async (options) => {
      const instance = await factory(options);
      instances.push(instance);
      return instance;
    };
    const createSdk = () => sdkModule[sdkSurface].create({ moduleFactory, noCache: true });

    const first = await createSdk();
    const second = await createSdk();
    assert.equal(instances.length, 2, '两个 SDK 必须创建两个独立 WASM 实例');
    assert.notEqual(instances[0], instances[1], 'multi-wasm 不得复用同一 Emscripten 实例');

    const firstParent = await first.createParentSession();
    const secondBeforeForeign = fixtureCoreCalls(instances[1]);
    await assert.rejects(
      second.createChildSession(firstParent),
      (error) => isOfsnError(error, -4),
      '跨实例 resource 必须在 SDK 层 fail-closed',
    );
    assert.equal(fixtureCoreCalls(instances[1]), secondBeforeForeign, '跨实例拒绝不得触发目标实例 C ABI/Core 调用');

    const retryParent = await first.createParentSession();
    const retryChild = await first.createChildSession(retryParent);
    await assert.rejects(
      retryParent.close(),
      (error) => isOfsnError(error, -7),
      '有 live dependent 时 parent close 必须映射 OFSN_ERR_BUSY',
    );
    await first.armChildCloseFailure();
    const beforeFailedClose = fixtureCoreCalls(instances[0]);
    await assert.rejects(
      retryChild.close(),
      (error) => isOfsnError(error, -999),
      'resource close 失败必须保留 live，供同一 owner 重试',
    );
    assert.equal(fixtureCoreCalls(instances[0]), beforeFailedClose + 1, '失败 close 必须恰好到达一次 Core');
    await retryChild.close();
    await retryChild.close();
    await retryParent.close();

    const ownerParent = await first.createParentSession();
    const ownerChild = await first.createChildSession(ownerParent);
    const beforeOwnerClose = fixtureCoreCalls(instances[0]);
    await first.destroy();
    const afterOwnerClose = fixtureCoreCalls(instances[0]);
    assert.equal(afterOwnerClose, beforeOwnerClose + 3, 'owner close 必须以逆创建序关闭此前仍存活的 parent、child 与 parent');
    await ownerChild.close();
    await ownerParent.close();
    assert.equal(fixtureCoreCalls(instances[0]), afterOwnerClose, 'owner dead 后 resource close 不得继续 C downcall');
    await assert.rejects(
      first.createParentSession(),
      (error) => isOfsnError(error, -4),
      'owner dead 后普通 SDK 调用必须本地映射 OFSLError(-4)',
    );
    assert.equal(fixtureCoreCalls(instances[0]), afterOwnerClose, 'owner dead 后普通 SDK 调用不得继续 C downcall');

    await second.destroy();
  } finally {
    removeTempDir(tempDir);
  }
});

function buildContext() {
  const failures = [];
  const context = buildEmitContext({
    idl: {
      encoding: { composite: 'utf8_json' },
      errors: { values: [] },
      idlVersion: '1.0.0',
      module: moduleName,
      namespace: `ofsl.${moduleName}`,
      types: {
        ParentSession: { kind: 'resource', lifecycle: { create: 'createParentSession', destroy: 'destroyParentSession' } },
        ChildSession: { kind: 'resource', lifecycle: { create: 'createChildSession', destroy: 'destroyChildSession' } },
      },
      services: {
        [sdkSurface]: {
          lifecycle: { create: true, destroy: true },
          functions: {
            createParentSession: fixtureFunction([], { type: 'ParentSession' }),
            destroyParentSession: fixtureFunction([input('parent', 'ParentSession')]),
            createChildSession: fixtureFunction([input('parent', 'ParentSession')], { type: 'ChildSession' }),
            destroyChildSession: fixtureFunction([input('child', 'ChildSession')]),
            armChildCloseFailure: fixtureFunction([]),
          },
        },
      },
    },
    requestedModuleName: moduleName,
    sdkSurface,
    sdkTargetIds: targets,
    deliveryProfile: 'test_fixture',
  }, failures);
  assert.deepEqual(failures, [], 'lifecycle WASM fixture 必须可建立生成上下文');
  return context;
}

function fixtureFunction(params, returns = { type: 'void' }) {
  return { params, returns, errors: [], attributes: { async: false, requires: [] } };
}

function input(name, type) {
  return { name, type: { type } };
}

function writeFixture(tempDir, context) {
  const includeDir = resolve(tempDir, 'dist', 'cpp', moduleName);
  const coreDir = resolve(tempDir, 'cpp', 'core', moduleName);
  const sdkDir = resolve(tempDir, 'sdk');
  mkdirSync(includeDir, { recursive: true });
  mkdirSync(coreDir, { recursive: true });
  mkdirSync(sdkDir, { recursive: true });

  const failures = [];
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  const sdk = renderTemplate('generator/templates/ts_sdk/sdk.ejs', context, failures);
  assert.deepEqual(failures, [], 'lifecycle WASM fixture 模板必须可渲染');

  writeFileSync(resolve(includeDir, `ofsn_${moduleName}.h`), `${header.trim()}\n`, 'utf8');
  writeFileSync(resolve(includeDir, `${moduleName}_c_api.cpp`), `${glue.trim()}\n`, 'utf8');
  writeFileSync(resolve(coreDir, `${moduleName}_core.h`), coreStubSource(), 'utf8');
  writeFileSync(resolve(tempDir, 'stub.cpp'), wasmStubSource(), 'utf8');
  writeFileSync(resolve(sdkDir, 'package.json'), '{"type":"module"}\n', 'utf8');
  writeFileSync(resolve(sdkDir, `${sdkSurface}.js`), transpileSdk(rewriteRuntimeImport(sdk)), 'utf8');
}

function buildWasm(tempDir, emxx, deadline) {
  const output = resolve(tempDir, 'sdk', `${moduleName}.wasm.js`);
  const exported = [
    '_ofsn_alloc', '_ofsn_free', '_ofsn_status_name_get', '_ofsn_status_message_get',
    `_ofsn_${moduleName}_create`, `_ofsn_${moduleName}_destroy`,
    `_ofsn_${moduleName}_parent_session_create`, `_ofsn_${moduleName}_parent_session_destroy`,
    `_ofsn_${moduleName}_child_session_create`, `_ofsn_${moduleName}_child_session_destroy`,
    `_ofsn_${moduleName}_arm_child_close_failure`, '_fixture_core_calls',
  ];
  const timeout = deadline - Date.now();
  assert.ok(timeout > 0, '真实 WASM lifecycle fixture 的全局 deadline 已耗尽');
  const result = spawnSync(emxx, [
    resolve(tempDir, 'stub.cpp'), resolve(repoRoot, 'cpp', 'runtime', 'ofsn_runtime.cpp'),
    '-std=c++20', '-fexceptions',
    '-I', resolve(tempDir, 'dist', 'cpp', moduleName), '-I', resolve(repoRoot, 'cpp', 'runtime'),
    '-sDISABLE_EXCEPTION_CATCHING=0', '-sWASM_BIGINT', '-sMODULARIZE=1', '-sEXPORT_ES6=1',
    '-sALLOW_MEMORY_GROWTH=1', '-sENVIRONMENT=node', '-sEXPORTED_RUNTIME_METHODS=["HEAPU8"]',
    `-sEXPORTED_FUNCTIONS=${JSON.stringify(exported)}`, '-o', output,
  ], {
    cwd: tempDir,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    timeout,
  });
  assert.equal(result.error?.code === 'ETIMEDOUT', false, `em++ 超过全局 deadline\n${commandFailure(result)}`);
  assert.equal(result.status, 0, `em++ 真实 lifecycle WASM fixture 构建失败\n${commandFailure(result)}`);
}

function rewriteRuntimeImport(source) {
  const runtimeUrl = pathToFileURL(resolve(repoRoot, 'packages', 'ofsl-runtime', 'src', 'index.js')).href;
  return source.replaceAll("'@openfsn/ofsl-runtime'", JSON.stringify(runtimeUrl));
}

function transpileSdk(source) {
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
  });
  assert.equal(output.diagnostics?.length ?? 0, 0, 'generated TS lifecycle SDK 必须可转译');
  return output.outputText;
}

function fixtureCoreCalls(instance) {
  const read = instance._fixture_core_calls ?? instance.fixture_core_calls;
  assert.equal(typeof read, 'function', 'fixture 必须导出只读 Core 调用计数器');
  return Number(read());
}

function isOfsnError(error, code) {
  return error?.code === code && error?.name?.startsWith('OFSN_');
}

function findEmxx() {
  const candidates = [
    process.env.EMXX,
    resolve(repoRoot, 'build', 'emsdk', 'upstream', 'emscripten', process.platform === 'win32' ? 'em++.exe' : 'em++'),
    'em++',
  ].filter(Boolean);
  return candidates.find((candidate) => {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8', shell: false, windowsHide: true, timeout: 10_000 });
    return !probe.error && probe.status === 0;
  }) ?? null;
}

function removeTempDir(tempDir) {
  const target = resolve(tempDir);
  const allowedRoot = resolve(repoRoot, 'temp', 'tests', 'resource-lifecycle-wasm');
  assert.ok(target.startsWith(`${allowedRoot}\\`) || target.startsWith(`${allowedRoot}/`), `拒绝清理越界目录: ${target}`);
  rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  assert.equal(existsSync(target), false, '真实 WASM lifecycle fixture 必须在 finally 清理临时目录');
}

function commandFailure(result) {
  return [result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n');
}

function coreStubSource() {
  return `#pragma once
#include <cstdint>
#include <stdexcept>

namespace ofsl::${moduleName} {
class LifecycleWasmFixtureCore {
public:
  inline static std::uint64_t next_token = 1;
  inline static std::uint32_t calls = 0;
  inline static bool fail_child_close = false;

  std::uint64_t createParentSession() { ++calls; return next_token++; }
  std::uint64_t createChildSession(std::uint64_t) { ++calls; return next_token++; }
  void destroyParentSession(std::uint64_t) { ++calls; }
  void destroyChildSession(std::uint64_t) {
    ++calls;
    if (fail_child_close) {
      fail_child_close = false;
      throw std::runtime_error("injected child close failure");
    }
  }
  void armChildCloseFailure() { fail_child_close = true; }
};
} // namespace ofsl::${moduleName}
`;
}

function wasmStubSource() {
  return `#include "dist/cpp/${moduleName}/${moduleName}_c_api.cpp"

extern "C" std::uint32_t fixture_core_calls() {
  return ofsl::${moduleName}::LifecycleWasmFixtureCore::calls;
}
`;
}
