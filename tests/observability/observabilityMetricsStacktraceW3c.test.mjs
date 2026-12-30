// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// observability 模块验收驱动：实机验证 Metrics 1024 基数硬顶、Stacktrace 脱敏/ASLR 隐藏、W3C Trace Context、
// SEC-19 乘法溢出阻断，以及 debug 与 observability 绝对零耦合隔离静态核验。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function currentTarget() {
  if (process.platform === 'win32') return 'windows-x64';
  if (process.platform === 'linux') return 'linux-x64';
  return null;
}

function stripCppComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/\/\/[^\n]*/gu, '');
}

function collectCppFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectCppFiles(full));
    } else if (entry.isFile() && /\.(c|cc|cpp|h|hpp|inc)$/iu.test(entry.name)) {
      out.push(full);
    }
  }
  return out.sort();
}

test('用例 1：静态核验 cpp/core/ofstd/debug 与 cpp/core/debug 零引用 observability，且 DAG 零 debug 依赖边', () => {
  const debugDirs = [
    resolve(repoRoot, 'cpp/core/ofstd/debug'),
    resolve(repoRoot, 'cpp/core/debug'),
  ];
  for (const dir of debugDirs) {
    for (const file of collectCppFiles(dir)) {
      const codeOnly = stripCppComments(readFileSync(file, 'utf8'));
      assert.equal(
        /\bobservability\b/iu.test(codeOnly),
        false,
        `${file} 严禁引用 observability`,
      );
    }
  }

  const obsFiles = collectCppFiles(resolve(repoRoot, 'cpp/core/observability'));
  assert.ok(obsFiles.length >= 4, 'cpp/core/observability 必须包含完整拆分实现文件');
  for (const file of obsFiles) {
    const codeOnly = stripCppComments(readFileSync(file, 'utf8'));
    assert.equal(/#\s*include\s*["<][^">]*debug[^">]*[">]/iu.test(codeOnly), false, `${file} 严禁包含任何 debug 头`);
  }

  const dag = JSON.parse(readFileSync(resolve(repoRoot, 'config/module-dependency-dag.json'), 'utf8'));
  assert.equal(dag.layers['core/observability'], 2, 'DAG layers["core/observability"] 必须为 2');
  const badEdge = (dag.allowedModuleEdges ?? []).find(
    (edge) => (edge.from === 'core/observability' && String(edge.to).includes('debug'))
      || (String(edge.from).includes('debug') && edge.to === 'core/observability'),
  );
  assert.equal(badEdge, undefined, 'DAG 严禁登记 observability 与 debug 之间的任何依赖边');
});

test('用例 2：observability Metrics/Stacktrace/W3C Trace Context 与 SEC-19 Native 套件全绿', {
  skip: currentTarget() === null,
  timeout: 180_000,
}, () => {
  const target = currentTarget();
  const workDir = mkRepoTempDir(repoRoot, ['observability-acceptance'], 'native-suite');
  writeFileSync(
    join(workDir, 'README.md'),
    '# observability 模块 Native 验收临时目录\n\n归属：observabilityMetricsStacktraceW3c.test.mjs；结束自动清理。\n',
    'utf8',
  );

  try {
    const genOutRoot = join(workDir, 'gen-obs');
    const genRoot = join(genOutRoot, 'gen');
    const genRes = runGenerator({
      moduleName: 'observability',
      outputRoot: genOutRoot,
      generatedRoot: genRoot,
      outputTarget: target,
    });
    assert.deepEqual(genRes.failures, [], `observability C API 胶水生成失败：${genRes.failures.join('; ')}`);

    const obsCapi = resolve(genRoot, 'cpp/observability/observability_c_api.cpp');
    assert.ok(existsSync(obsCapi), `缺少生成的 observability C API 胶水：${obsCapi}`);

    const sources = [
      obsCapi,
      resolve(repoRoot, 'cpp/core/observability/observability_metrics_core.cpp'),
      resolve(repoRoot, 'cpp/core/observability/observability_stacktrace_trace_core.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_debug.cpp'),
      resolve(repoRoot, 'tests/observability/native/observability_native_suite.cpp'),
    ];
    const incDirs = [
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
      resolve(repoRoot, 'cpp/core/observability'),
      resolve(repoRoot, 'cpp/core/ofstd'),
    ];

    if (process.platform === 'win32') {
      const tools = resolveNativeTools();
      const toolchain = resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot });
      const objDir = join(workDir, 'obj');
      mkdirSync(objDir, { recursive: true });
      const exePath = join(workDir, 'observability_native_suite.exe');

      const compile = runTestProcess(
        toolchain.compiler,
        [
          '/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', '/DNOMINMAX',
          ...incDirs.map((d) => `/I${d}`),
          ...sources,
          `/Fo${objDir}\\`, `/Fe${exePath}`,
          '/link', 'bcrypt.lib', 'kernel32.lib',
        ],
        { cwd: repoRoot, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(compile.error, undefined, `编译 observability Native 套件异常：${compile.error?.message}`);
      assert.equal(compile.status, 0, `编译 observability Native 套件失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`);

      const run = runTestProcess(exePath, [], {
        cwd: workDir,
        env: toolchain.executionEnvironment,
        encoding: 'utf8',
        timeout: 60_000,
      });
      assert.equal(run.error, undefined, `运行 observability Native 套件异常：${run.error?.message}`);
      assert.equal(run.status, 0, `运行 observability Native 套件失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
      assert.match(run.stdout ?? '', /OBSERVABILITY_NATIVE_SUITE_OK/u);
    } else {
      const exePath = join(workDir, 'observability_native_suite');
      const compile = runTestProcess(
        'c++',
        ['-std=c++20', '-O2', '-pthread', ...incDirs.map((d) => `-I${d}`), ...sources, '-o', exePath],
        { cwd: repoRoot, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(compile.error, undefined, `Linux 编译 observability 套件异常：${compile.error?.message}`);
      assert.equal(compile.status, 0, `Linux 编译 observability 套件失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`);

      const run = runTestProcess(exePath, [], {
        cwd: workDir,
        encoding: 'utf8',
        timeout: 60_000,
      });
      assert.equal(run.error, undefined, `Linux 运行 observability 套件异常：${run.error?.message}`);
      assert.equal(run.status, 0, `Linux 运行 observability 套件失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
      assert.match(run.stdout ?? '', /OBSERVABILITY_NATIVE_SUITE_OK/u);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});
