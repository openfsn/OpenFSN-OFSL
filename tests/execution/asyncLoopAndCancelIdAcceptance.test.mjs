// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave2-security-p5-and-seal-222
// 统一单事件循环（uv_loop_t）、零 sleep_for/setTimeout(0) 轮询、纯值方法 thread_safe 审计与 CancelId / StreamBudget 实机验收。
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function walkFiles(dir, exts, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(abs, exts, out);
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(abs);
    }
  }
  return out;
}

function stripCppComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/[^\r\n]*/gu, '');
}

test('用例 1：静态核实单事件循环 uv_loop_t 唯一所有权、0 sleep_for 轮询、0 setTimeout(0) 与纯值方法全量 thread_safe', () => {
  // 1A. 全仓 cpp/ 下 uv_loop_t 实体字段/变量声明（排除指针/引用参数与注释）仅允许在 cpp/runtime/ofsn_async_executor.cpp 单处存在。
  const cppFiles = walkFiles(resolve(repoRoot, 'cpp'), ['.h', '.hpp', '.c', '.cpp', '.inc']);
  const loopOwners = [];
  for (const abs of cppFiles) {
    const code = stripCppComments(readFileSync(abs, 'utf8'));
    // 匹配值类型实体声明（如 `uv_loop_t loop_{};` 或 `uv_loop_t loop;`），排除指针 `uv_loop_t*` 与引用 `uv_loop_t&`。
    const matches = code.match(/\buv_loop_t\b(?!\s*[*&>])/gu);
    if (matches && matches.length > 0) {
      loopOwners.push({
        rel: abs.slice(repoRoot.length + 1).replaceAll('\\', '/'),
        count: matches.length,
      });
    }
  }
  assert.deepEqual(
    loopOwners,
    [{ rel: 'cpp/runtime/ofsn_async_executor.cpp', count: 1 }],
    `全仓仅允许 cpp/runtime/ofsn_async_executor.cpp 持有唯一 uv_loop_t 实例，实际：${JSON.stringify(loopOwners)}`,
  );

  // 1B. signals_runtime_pal.hpp（全平台）与 process_posix.cpp 严禁 sleep_for 轮询。
  const noSleepFiles = [
    ...walkFiles(resolve(repoRoot, 'cpp/pal/platform'), ['.hpp']).filter((p) => p.endsWith('signals_runtime_pal.hpp')),
    resolve(repoRoot, 'cpp/pal/process/posix/process_posix.cpp'),
  ];
  assert.ok(noSleepFiles.length >= 2, '必须定位到 signals_runtime_pal.hpp 与 process_posix.cpp');
  for (const abs of noSleepFiles) {
    assert.equal(existsSync(abs), true, `缺少文件：${abs}`);
    const code = stripCppComments(readFileSync(abs, 'utf8'));
    assert.equal(/\bsleep_for\b/u.test(code), false, `${abs} 严禁残留 sleep_for 轮询`);
  }

  // 1C. deferredRuntime.ts 与 emit-context-sdk-v2-methods.mjs 严禁 setTimeout(..., 0) / setTimeout(0)。
  for (const rel of [
    'packages/ofsl-runtime/src/deferredRuntime.ts',
    'scripts/generator/lib/emit-context-sdk-v2-methods.mjs',
  ]) {
    const code = stripCppComments(readFileSync(resolve(repoRoot, rel), 'utf8'));
    assert.equal(/setTimeout\s*\([^)]*,\s*0\s*\)|setTimeout\s*\(\s*0\s*\)/u.test(code), false, `${rel} 严禁残留 setTimeout(0)`);
  }

  // 1D. 全仓无资源句柄、无权限依赖的纯值 portable_api 方法（含升级后的 111+ 处）100% 标记 thread_safe=true。
  const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
  let pureCount = 0;
  const nonThreadSafe = [];
  for (const [modName, desc] of Object.entries(registry.modules)) {
    const idl = JSON.parse(readFileSync(resolve(repoRoot, desc.idl), 'utf8'));
    const resTypes = new Set(
      Object.entries(idl.types ?? {}).filter(([, t]) => t.kind === 'resource').map(([k]) => k),
    );
    for (const svc of Object.values(idl.services ?? {})) {
      for (const [fnName, fn] of Object.entries(svc.functions ?? {})) {
        if (fn.action === 'delete' || fn.exposure !== 'portable_api') continue;
        const usesResource = (fn.params ?? []).some((p) => resTypes.has(p.type?.type))
          || resTypes.has(fn.returns?.type);
        const reqs = fn.attributes?.requires?.all ?? [];
        if (!usesResource && reqs.length === 0 && !/ownerCleanup/iu.test(fnName)) {
          pureCount += 1;
          if (fn.attributes?.thread_safe !== true) {
            nonThreadSafe.push(`${modName}.${fnName}`);
          }
        }
      }
    }
  }
  assert.ok(pureCount >= 111, `全仓纯值方法数量应 >= 111，实际 ${pureCount}`);
  assert.deepEqual(nonThreadSafe, [], `以下纯值方法未标记 @ofsl.thread_safe true：${nonThreadSafe.join(', ')}`);
});

test('用例 2：调用 ofsl_execution 验证 cancelId 防 ABA、8192 满槽拒绝与 streamDefaultBudget 精确数值', {
  skip: process.platform !== 'win32' && process.platform !== 'linux',
  timeout: 180_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['execution-cancelid-acceptance'], 'native');
  writeFileSync(join(workDir, 'README.md'), '归属：asyncLoopAndCancelIdAcceptance.test.mjs；用途：CancelId 与 StreamBudget 实机测试；结束自动清理。\n', 'utf8');
  try {
    const driverCpp = join(workDir, 'cancel_id_budget_driver.cpp');
    writeFileSync(driverCpp, [
      '// 协作取消令牌 CancelId 与流式背压默认预算实机验证驱动。',
      '#include "ofsn_execution.h"',
      '#include <cstdint>',
      '#include <cstdio>',
      '#include <cstdlib>',
      '#include <string>',
      '#include <vector>',
      'namespace {',
      'void check(bool cond, const char* msg) {',
      '  if (!cond) { std::fprintf(stderr, "[FAIL] %s\\n", msg); std::exit(1); }',
      '}',
      '} // namespace',
      'int main() {',
      '  // 1. 基本生命周期 + 防 ABA 校验',
      '  std::uint64_t id1 = 0U;',
      '  check(ofsn_execution_cancel_id_create(&id1) == OFSN_OK && id1 != 0U, "create id1");',
      '  std::int32_t trig = -1;',
      '  check(ofsn_execution_cancel_id_query(id1, &trig) == OFSN_OK && trig == 0, "id1 初始未触发");',
      '  check(ofsn_execution_cancel_id_cancel(id1, &trig) == OFSN_OK && trig == 1, "触发 id1");',
      '  check(ofsn_execution_cancel_id_query(id1, &trig) == OFSN_OK && trig == 1, "id1 已触发");',
      '  check(ofsn_execution_cancel_id_destroy(id1) == OFSN_OK, "释放 id1");',
      '  std::uint64_t id2 = 0U;',
      '  check(ofsn_execution_cancel_id_create(&id2) == OFSN_OK && id2 != 0U && id2 != id1, "复用槽位代际必须递增防 ABA");',
      '  check((id2 & 0xFFFFULL) == (id1 & 0xFFFFULL), "应复用低 16 位槽号并递增高 48 位代际");',
      '  check(ofsn_execution_cancel_id_query(id1, &trig) != OFSN_OK, "旧代际 id1 查询必须拒绝");',
      '  check(ofsn_execution_cancel_id_cancel(id1, &trig) != OFSN_OK, "旧代际 id1 触发必须拒绝");',
      '  check(ofsn_execution_cancel_id_query(id2, &trig) == OFSN_OK && trig == 0, "新代际 id2 不得被旧 id1 误杀");',
      '  check(ofsn_execution_cancel_id_destroy(id2) == OFSN_OK, "释放 id2");',
      '',
      '  // 2. 8192 满槽分配与第 8193 槽精确拒绝',
      '  std::vector<std::uint64_t> ids(8192U, 0U);',
      '  for (std::size_t i = 0U; i < 8192U; ++i) {',
      '    check(ofsn_execution_cancel_id_create(&ids[i]) == OFSN_OK && ids[i] != 0U, "分配满 8192 槽");',
      '  }',
      '  std::uint64_t overflowId = 0U;',
      '  check(ofsn_execution_cancel_id_create(&overflowId) == OFSN_ERR_RESOURCE_EXHAUSTED, "第 8193 槽必须返回 OFSN_ERR_RESOURCE_EXHAUSTED");',
      '  for (std::uint64_t id : ids) {',
      '    check(ofsn_execution_cancel_id_destroy(id) == OFSN_OK, "回收全部 8192 槽");',
      '  }',
      '  std::uint64_t afterReclaim = 0U;',
      '  check(ofsn_execution_cancel_id_create(&afterReclaim) == OFSN_OK && afterReclaim != 0U, "回收后重新分配必须成功");',
      '  check(ofsn_execution_cancel_id_destroy(afterReclaim) == OFSN_OK, "销毁回收后测试令牌");',
      '',
      '  // 3. streamDefaultBudget(false/true) 精确数值核验',
      '  for (int isWasm = 0; isWasm <= 1; ++isWasm) {',
      '    std::uint8_t buf[512]{};',
      '    std::uint64_t outLen = 0U;',
      '    check(ofsn_execution_stream_budget_get(isWasm, buf, sizeof(buf), &outLen) == OFSN_OK, "读取 streamDefaultBudget");',
      '    const std::string json(reinterpret_cast<const char*>(buf), static_cast<std::size_t>(outLen));',
      '    check(json.find("\\"defaultChunkBytes\\":65536") != std::string::npos, "defaultChunkBytes 必须为 65536");',
      '    check(json.find("\\"recommendedMaxChunkBytes\\":1048576") != std::string::npos, "recommendedMaxChunkBytes 必须为 1048576");',
      '    check(json.find("\\"maxBufferedBytes\\":4194304") != std::string::npos, "maxBufferedBytes 必须为 4194304");',
      '    check(json.find("\\"wasmHardMaxBufferedBytes\\":16777216") != std::string::npos, "wasmHardMaxBufferedBytes 必须为 16777216");',
      '    check(json.find("\\"hardSingleChunkMaxBytes\\":67108864") != std::string::npos, "hardSingleChunkMaxBytes 必须为 67108864");',
      '  }',
      '  std::puts("EXECUTION_CANCEL_ID_AND_BUDGET_OK slots=8192");',
      '  return 0;',
      '}',
      '',
    ].join('\n'), 'utf8');

    const target = process.platform === 'win32' ? 'windows-x64' : 'linux-x64';
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
    const execLibDir = resolve(layout.paths.libraries, 'native/execution');
    const cApiInc = resolve(repoRoot, 'cpp/c_api');
    const runtimeInc = resolve(repoRoot, 'cpp/runtime');

    if (process.platform === 'win32') {
      const impLib = resolve(execLibDir, 'ofsl_execution.lib');
      const dllPath = resolve(execLibDir, 'ofsl_execution.dll');
      assert.ok(existsSync(impLib) && existsSync(dllPath), `缺少 ofsl_execution 动态库：${dllPath}`);
      copyFileSync(dllPath, join(workDir, 'ofsl_execution.dll'));
      const tools = resolveNativeTools();
      const toolchain = resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot });
      const exePath = join(workDir, 'cancel_id_budget_driver.exe');
      const comp = runTestProcess(
        toolchain.compiler,
        ['/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', `/I${cApiInc}`, `/I${runtimeInc}`, driverCpp, `/Fo${join(workDir, 'd.obj')}`, `/Fe${exePath}`, '/link', impLib],
        { cwd: repoRoot, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(comp.status, 0, `编译 execution 驱动失败：\n${comp.stdout ?? ''}\n${comp.stderr ?? ''}`);
      const run = runTestProcess(exePath, [], { cwd: workDir, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 60_000 });
      assert.equal(run.status, 0, `运行 execution 驱动失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
      assert.ok(`${run.stdout}${run.stderr}`.includes('EXECUTION_CANCEL_ID_AND_BUDGET_OK'), '缺少通过标记');
      return;
    }

    const soPath = resolve(execLibDir, 'libofsl_execution.so');
    const exePath = join(workDir, 'cancel_id_budget_driver');
    if (existsSync(soPath)) {
      const comp = runTestProcess(
        'g++',
        ['-pipe', '-std=c++20', '-O2', '-pthread', '-I', cApiInc, '-I', runtimeInc, driverCpp, soPath, `-Wl,-rpath,${execLibDir}`, '-o', exePath],
        { cwd: repoRoot, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(comp.status, 0, `编译 Linux execution 驱动失败：\n${comp.stdout ?? ''}\n${comp.stderr ?? ''}`);
      const run = runTestProcess(exePath, [], { cwd: workDir, encoding: 'utf8', timeout: 60_000 });
      assert.equal(run.status, 0, `运行 Linux execution 驱动失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
      assert.ok(`${run.stdout}${run.stderr}`.includes('EXECUTION_CANCEL_ID_AND_BUDGET_OK'), '缺少通过标记');
      return;
    }

    // Linux 无预建 .so 时通过 runNativeFixture 源码编译验证。
    const capiPath = resolve(layout.paths.generated, 'cpp/execution/execution_c_api.cpp');
    assert.ok(existsSync(capiPath), `缺少 execution_c_api.cpp：${capiPath}`);
    const res = runNativeFixture({
      cwd: workDir,
      sources: [
        resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
        resolve(repoRoot, 'cpp/runtime/ofsn_debug.cpp'),
        resolve(repoRoot, 'cpp/core/execution/execution_core.cpp'),
        resolve(repoRoot, 'cpp/core/execution/execution_generated_core_anchor.cpp'),
        capiPath,
        driverCpp,
      ],
      includeDirectories: [repoRoot, cApiInc, runtimeInc, resolve(repoRoot, 'cpp/core/ofstd'), resolve(repoRoot, 'cpp/core/execution')],
      output: exePath,
      label: 'execution cancelId & streamDefaultBudget',
      compileTimeout: 180_000,
      runTimeout: 60_000,
    });
    assert.equal(res.compile.status, 0, `源码编译 execution 失败：\n${res.compile.stdout}\n${res.compile.stderr}`);
    assert.equal(res.run?.status, 0, `源码运行 execution 失败：\n${res.run?.stdout}\n${res.run?.stderr}`);
    assert.ok(`${res.run?.stdout}${res.run?.stderr}`.includes('EXECUTION_CANCEL_ID_AND_BUDGET_OK'), '缺少通过标记');
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});
