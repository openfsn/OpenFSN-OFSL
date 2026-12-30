// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// cache 模块 Native 验收驱动：实机编译并执行容量硬顶、LRU/TTL/secure_zero、双路由租户隔离与 8 线程并发压测套件。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { loadIdl } from '../../scripts/generator/lib/load-idl.mjs';
import { buildPermissionCatalog } from '../../scripts/generator/lib/permission-catalog.mjs';
import { readJson } from '../../scripts/lib/ofsl-contract-utils.mjs';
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

function prepareCachePolicyCatalogWrapper(workDir) {
  const failures = [];
  const pkg = readJson('openfsn.package.json');
  const emitContext = buildEmitContext({
    idl: loadIdl('ofsl/idl/cache/cache.json', failures),
    requestedModuleName: 'cache',
    sdkSurface: 'Cache',
    coreBinding: 'generated_core_anchor',
    sdkTargetIds: [],
    packageLicense: pkg.license,
  }, failures);
  assert.deepEqual(failures, [], `cache 权限目录生成失败：${failures.join('; ')}`);

  const catalog = buildPermissionCatalog([emitContext]);
  const bytes = Buffer.from(`${JSON.stringify(catalog)}\n`, 'utf8');
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 16) {
    chunks.push(
      Array.from(bytes.subarray(i, i + 16), (b) => `static_cast<char>(0x${b.toString(16).padStart(2, '0')})`).join(','),
    );
  }
  const incPath = resolve(workDir, 'ofsl_cache_policy_catalog.inc');
  writeFileSync(incPath, `static constexpr char kOfsnCompiledPolicyCatalog[] = {\n${chunks.join(',\n')},\n0\n};\n`, 'utf8');
  const policyWrapper = resolve(workDir, 'ofsn_policy_with_cache_catalog.cpp');
  writeFileSync(
    policyWrapper,
    `#define OFSN_COMPILED_POLICY_CATALOG_INCLUDE ${JSON.stringify(incPath)}\n#include ${JSON.stringify(resolve(repoRoot, 'cpp/runtime/ofsn_policy.cpp'))}\n`,
    'utf8',
  );
  return { catalog, policyWrapper };
}

test('cache 租户隔离、SEC-17 硬限、LRU/TTL/secure_zero 与 8 线程 x 200 轮并发压测全绿', {
  skip: currentTarget() === null,
  timeout: 300_000,
}, () => {
  const target = currentTarget();
  const workDir = mkRepoTempDir(repoRoot, ['cache-acceptance'], 'native-suite');
  writeFileSync(
    join(workDir, 'README.md'),
    '# cache 模块 Native 验收与并发压测临时目录\n\n归属：cacheTenantIsolationAndConcurrency.test.mjs；结束自动清理。\n',
    'utf8',
  );

  try {
    const genOutRoot = join(workDir, 'gen-cache');
    const genRoot = join(genOutRoot, 'gen');
    const genRes = runGenerator({
      moduleName: 'cache',
      outputRoot: genOutRoot,
      generatedRoot: genRoot,
      outputTarget: target,
    });
    assert.deepEqual(genRes.failures, [], `cache C API 胶水生成失败：${genRes.failures.join('; ')}`);

    const cacheCapi = resolve(genRoot, 'cpp/cache/cache_c_api.cpp');
    assert.ok(existsSync(cacheCapi), `缺少生成的 cache C API 胶水：${cacheCapi}`);

    const { catalog, policyWrapper } = prepareCachePolicyCatalogWrapper(workDir);

    const sources = [
      cacheCapi,
      resolve(repoRoot, 'cpp/core/cache/cache_core.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_debug.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_context.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_authority.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_authority_tokens.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_authority_operations.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_policy_database.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_policy_json.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_policy_model.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_platform_policy.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_policy_host.cpp'),
      policyWrapper,
      resolve(repoRoot, 'cpp/pal/filesystem/filesystem_provider.cpp'),
      resolve(repoRoot, 'cpp/pal/filesystem/filesystem_provider_linux.cpp'),
      resolve(repoRoot, 'cpp/pal/filesystem/filesystem_provider_windows.cpp'),
      resolve(repoRoot, 'cpp/pal/filesystem/filesystem_provider_wasm.cpp'),
      resolve(repoRoot, 'tests/cache/native/cache_tenant_concurrency_suite.cpp'),
    ];
    const incDirs = [
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
      resolve(repoRoot, 'cpp/core/cache'),
      resolve(repoRoot, 'cpp/core/ofstd'),
      resolve(repoRoot, 'cpp/pal/filesystem'),
    ];

    if (process.platform === 'win32') {
      const tools = resolveNativeTools();
      const toolchain = resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot });
      const objDir = join(workDir, 'obj');
      mkdirSync(objDir, { recursive: true });
      const exePath = join(workDir, 'cache_tenant_concurrency_suite.exe');

      const compile = runTestProcess(
        toolchain.compiler,
        [
          '/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', '/DNOMINMAX',
          ...incDirs.map((d) => `/I${d}`),
          ...sources,
          `/Fo${objDir}\\`, `/Fe${exePath}`,
          '/link', 'advapi32.lib', 'bcrypt.lib', 'kernel32.lib',
        ],
        { cwd: repoRoot, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(compile.error, undefined, `编译 cache Native 套件异常：${compile.error?.message}`);
      assert.equal(compile.status, 0, `编译 cache Native 套件失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`);

      const run = runTestProcess(exePath, [], {
        cwd: workDir,
        env: { ...toolchain.executionEnvironment, OFSL_CACHE_CATALOG_COMPAT_ID: catalog.compatibilityId },
        encoding: 'utf8',
        timeout: 60_000,
      });
      assert.equal(run.error, undefined, `运行 cache Native 套件异常：${run.error?.message}`);
      assert.equal(run.status, 0, `运行 cache Native 套件失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
      assert.match(run.stdout ?? '', /CACHE_TENANT_CONCURRENCY_SUITE_OK/u);
    } else {
      const exePath = join(workDir, 'cache_tenant_concurrency_suite');
      const compile = runTestProcess(
        'c++',
        ['-std=c++20', '-O1', '-pipe', '-pthread', ...incDirs.map((d) => `-I${d}`), ...sources, '-o', exePath],
        { cwd: repoRoot, encoding: 'utf8', timeout: 240_000 },
      );
      assert.equal(compile.error, undefined, `Linux 编译 cache 套件异常：${compile.error?.message}`);
      assert.equal(compile.status, 0, `Linux 编译 cache 套件失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`);

      const run = runTestProcess(exePath, [], {
        cwd: workDir,
        env: { ...process.env, OFSL_CACHE_CATALOG_COMPAT_ID: catalog.compatibilityId },
        encoding: 'utf8',
        timeout: 60_000,
      });
      assert.equal(run.error, undefined, `Linux 运行 cache 套件异常：${run.error?.message}`);
      assert.equal(run.status, 0, `Linux 运行 cache 套件失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
      assert.match(run.stdout ?? '', /CACHE_TENANT_CONCURRENCY_SUITE_OK/u);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});
