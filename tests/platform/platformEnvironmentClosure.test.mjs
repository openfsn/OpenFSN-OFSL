// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// platform P019 Environment.info（语言/地区/时区/24 小时制/换行符）与 P022/P023 Process.info 脱敏收口实测测试。
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { decodeOfslCanonicalJson } from '../../packages/ofsl-runtime/dist/index.js';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runMsvcCompile } from '../../scripts/native/run-with-vcvars.mjs';
import { compileTypeScriptProject, createTypeScriptCompilationBatch } from '../../scripts/sdk/typeScriptCompiler.mjs';
import { projectWebDeclarationTree } from '../../scripts/sdk/web-declaration-projection.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function compileAndRunCppHarness(workspace, { label, sources, driverCode, args = [], extraLibs = [] }) {
  const driverPath = join(workspace, `${label}.cpp`);
  const exePath = join(workspace, process.platform === 'win32' ? `${label}.exe` : label);
  writeText(driverPath, driverCode);

  const includeDirs = [
    repoRoot,
    resolve(repoRoot, 'cpp/c_api'),
    resolve(repoRoot, 'cpp/runtime'),
    resolve(repoRoot, 'cpp/core/platform'),
    resolve(repoRoot, 'cpp/core/ofstd'),
  ];

  if (process.platform === 'win32') {
    const tools = resolveNativeTools();
    const compileRes = runMsvcCompile({
      vcvars: tools.vcvars,
      cwd: workspace,
      sources: [...sources.map((s) => resolve(repoRoot, s)), driverPath],
      includeDirectories: includeDirs,
      output: exePath,
      linkLibraries: ['kernel32.lib', ...extraLibs],
      label: `platformEnvironmentClosure:${label}`,
      temporaryDirectory: workspace,
    });
    assert.equal(compileRes.status, 0, `${label} 编译失败：\n${compileRes.stderr || compileRes.stdout}`);
  } else {
    const compileArgs = [
      '-std=c++20',
      '-O1',
      ...includeDirs.map((dir) => `-I${dir}`),
      ...sources.map((s) => resolve(repoRoot, s)),
      driverPath,
      '-o',
      exePath,
    ];
    const compileRes = runTestProcess('c++', compileArgs, { cwd: workspace, encoding: 'utf8', timeout: 60_000 });
    assert.equal(compileRes.status, 0, `${label} 编译失败：\n${compileRes.stderr || compileRes.stdout}`);
  }

  const runRes = runTestProcess(exePath, args, { cwd: workspace, encoding: 'utf8', timeout: 30_000 });
  assert.equal(runRes.error, undefined, runRes.error?.message);
  assert.equal(runRes.status, 0, `${label} 运行失败 (exit=${runRes.status})：\n${runRes.stdout}\n${runRes.stderr}`);
  return runRes.stdout;
}

function extractMarkerJson(stdout, marker) {
  const prefix = `${marker}=`;
  const line = stdout.split(/\r?\n/u).find((item) => item.startsWith(prefix));
  assert.ok(line, `输出缺少标记 ${marker}：\n${stdout}`);
  return line.slice(prefix.length);
}

test('用例 1：宿主机 Native 实测 P019 Environment.info 规范摘要与 P022/P023 Process.info 严禁全量 argv 泄露', {
  skip: process.platform !== 'win32' && process.platform !== 'linux',
  timeout: 120_000,
}, () => {
  const workspace = mkRepoTempDir(repoRoot, ['platform-env-closure'], 'native');
  writeText(join(workspace, 'README.md'), '归属：platformEnvironmentClosure.test.mjs 原生实测目录，结束自动清理。\n');
  try {
    const hostPalDir = process.platform === 'win32' ? 'windows' : 'linux';
    const driverCode = `
#include "platform_core.h"
#include "ofsn_context.h"
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

static ofsn_context_t* makeCtx(const char* permsJson) {
  ofsn_context_t* ctx = nullptr;
  if (ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(permsJson), std::strlen(permsJson), &ctx) != OFSN_OK) {
    std::abort();
  }
  return ctx;
}

int main() {
  ofsn_context_t* emptyCtx = makeCtx("[]");
  ofsn_context_t* envCtx = makeCtx("[\\"platform.environment.info.read\\",\\"platform.process.read\\"]");

  const char* nullQuery = "null";
  const char* zeroQuery = "{\\"maxAgeMs\\":0}";
  const char* badQuery = "{\\"maxAgeMs\\":-1}";
  std::uint64_t len = 0;

  // 1. 权限拒止与非法 query 拒止校验
  if (ofsl::platform::environmentInfo(nullptr, reinterpret_cast<const std::uint8_t*>(nullQuery), 4, nullptr, 0, &len) != OFSN_ERR_PERMISSION_DENIED) return 10;
  if (ofsl::platform::environmentInfo(emptyCtx, reinterpret_cast<const std::uint8_t*>(nullQuery), 4, nullptr, 0, &len) != OFSN_ERR_PERMISSION_DENIED) return 11;
  if (ofsl::platform::environmentInfo(envCtx, reinterpret_cast<const std::uint8_t*>(badQuery), std::strlen(badQuery), nullptr, 0, &len) != OFSN_ERR_INVALID_ARG) return 12;

  // 2. P019 Environment.info 两阶段读取（null 与 {"maxAgeMs":0}）
  if (ofsl::platform::environmentInfo(envCtx, reinterpret_cast<const std::uint8_t*>(nullQuery), 4, nullptr, 0, &len) != OFSN_OK || len == 0) return 20;
  std::vector<std::uint8_t> envBuf(static_cast<std::size_t>(len));
  std::uint64_t envWritten = 0;
  if (ofsl::platform::environmentInfo(envCtx, reinterpret_cast<const std::uint8_t*>(nullQuery), 4, envBuf.data(), envBuf.size(), &envWritten) != OFSN_OK) return 21;
  std::printf("ENV_INFO=%.*s\\n", static_cast<int>(envWritten), reinterpret_cast<const char*>(envBuf.data()));

  std::uint64_t envZeroLen = 0;
  if (ofsl::platform::environmentInfo(envCtx, reinterpret_cast<const std::uint8_t*>(zeroQuery), std::strlen(zeroQuery), nullptr, 0, &envZeroLen) != OFSN_OK || envZeroLen == 0) return 22;

  // 3. P022/P023 Process.info 脱敏校验（禁止暴露全量 argv 与敏感参数）
  std::vector<std::uint8_t> procBuf(16384);
  std::uint64_t procLen = 0;
  const ofsn_status_t pSt = ofsl::platform::processInfo(
      envCtx, reinterpret_cast<const std::uint8_t*>(zeroQuery), std::strlen(zeroQuery), procBuf.data(), procBuf.size(), &procLen);
  if (pSt != OFSN_OK || procLen == 0) return 30;
  std::printf("PROC_INFO=%.*s\\n", static_cast<int>(procLen), reinterpret_cast<const char*>(procBuf.data()));

  ofsn_context_destroy(emptyCtx);
  ofsn_context_destroy(envCtx);
  std::printf("PLATFORM_ENV_CLOSURE_NATIVE_OK\\n");
  return 0;
}
`;

    const stdout = compileAndRunCppHarness(workspace, {
      label: 'platform_env_closure_native_test',
      sources: [
        'cpp/runtime/ofsn_runtime.cpp',
        'cpp/runtime/ofsn_context.cpp',
        'cpp/runtime/ofsn_debug.cpp',
        'cpp/core/platform/environment_info_core.cpp',
        `cpp/pal/platform/${hostPalDir}/environment_info_${hostPalDir}.cpp`,
        'cpp/core/platform/process_info_core.cpp',
        `cpp/pal/platform/${hostPalDir}/process_info_${hostPalDir}.cpp`,
      ],
      driverCode,
      args: [
        '--ofsl-app-mode=safe-test',
        '--secret-flag=TOPSECRET_LEAK_GUARD',
        '--ofsl-app-token=FORBIDDEN_TOKEN_VALUE',
        '--raw-user-arg=/etc/shadow',
      ],
      extraLibs: process.platform === 'win32' ? ['shell32.lib'] : [],
    });
    assert.match(stdout, /PLATFORM_ENV_CLOSURE_NATIVE_OK/u);

    const platformIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/platform/platform.json'), 'utf8'));
    const envRaw = extractMarkerJson(stdout, 'ENV_INFO');
    const envRes = decodeOfslCanonicalJson({ type: 'EnvironmentInfoResult' }, envRaw, { types: platformIdl.types, profile: 'v2' });

    assert.equal(Array.isArray(envRes.data.preferredLanguages), true);
    assert.ok(envRes.data.preferredLanguages.length >= 1, 'preferredLanguages 至少包含 1 个首选语言标签');
    assert.equal(envRes.data.lineEnding, process.platform === 'win32' ? '\r\n' : '\n', 'lineEnding 必须匹配宿主平台');
    assert.ok(envRes.data.timeZoneId === null || envRes.data.timeZoneId.length > 0);
    assert.equal(envRes.meta.source, process.platform === 'win32' ? 1 : 2);
    assert.match(envRes.meta.observedAtUtc, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u);

    const procRaw = extractMarkerJson(stdout, 'PROC_INFO');
    assert.equal(procRaw.includes('TOPSECRET_LEAK_GUARD'), false, 'Process.info 严禁暴露非白名单命令行参数');
    assert.equal(procRaw.includes('FORBIDDEN_TOKEN_VALUE'), false, 'Process.info 严禁暴露含 token 关键字的参数');
    assert.equal(procRaw.includes('/etc/shadow'), false, 'Process.info 严禁暴露任意原始 argv');

    const procRes = decodeOfslCanonicalJson({ type: 'ProcessInfoResult' }, procRaw, { types: platformIdl.types, profile: 'v2' });
    assert.ok(procRes.data.whitelistedArguments.includes('--ofsl-app-mode=safe-test'), 'Process.info 必须保留安全白名单参数');
    if (procRes.data.executableName !== null) {
      assert.equal(procRes.data.executableName.includes('/') || procRes.data.executableName.includes('\\'), false);
    }
    if (procRes.data.workingDirectoryName !== null) {
      assert.equal(procRes.data.workingDirectoryName.includes('/') || procRes.data.workingDirectoryName.includes('\\'), false);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workspace);
  }
});

test('用例 2：WASM Environment.info 诚实返回 Web 降级摘要，且 Web 类型槽 0 错误放行 Environment.info', {
  skip: process.platform !== 'win32' && process.platform !== 'linux',
  timeout: 120_000,
}, () => {
  const workspace = mkRepoTempDir(repoRoot, ['platform-env-closure'], 'wasm-web');
  writeText(join(workspace, 'README.md'), '归属：platformEnvironmentClosure.test.mjs WASM/Web 校验目录，结束自动清理。\n');
  try {
    const wasmDriver = `
#include "platform_core.h"
#include "ofsn_context.h"
#include <cstdint>
#include <cstdio>
#include <cstring>

int main() {
  const char perms[] = "[\\"platform.environment.info.read\\"]";
  ofsn_context_t* ctx = nullptr;
  if (ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(perms), sizeof(perms) - 1, &ctx) != OFSN_OK) return 1;
  std::uint8_t buf[2048]{};
  std::uint64_t len = 0;
  const char q[] = "null";
  if (ofsl::platform::environmentInfo(ctx, reinterpret_cast<const std::uint8_t*>(q), 4, buf, sizeof(buf), &len) != OFSN_OK) return 2;
  std::printf("WASM_ENV_INFO=%.*s\\n", static_cast<int>(len), reinterpret_cast<const char*>(buf));
  ofsn_context_destroy(ctx);
  return 0;
}
`;
    const stdout = compileAndRunCppHarness(workspace, {
      label: 'platform_env_wasm_pal_test',
      sources: [
        'cpp/runtime/ofsn_runtime.cpp',
        'cpp/runtime/ofsn_context.cpp',
        'cpp/runtime/ofsn_debug.cpp',
        'cpp/core/platform/environment_info_core.cpp',
        'cpp/pal/platform/wasm/environment_info_wasm.cpp',
      ],
      driverCode: wasmDriver,
    });
    const platformIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/platform/platform.json'), 'utf8'));
    const wasmRes = decodeOfslCanonicalJson(
      { type: 'EnvironmentInfoResult' },
      extractMarkerJson(stdout, 'WASM_ENV_INFO'),
      { types: platformIdl.types, profile: 'v2' },
    );
    assert.equal(wasmRes.meta.source, 6, 'WASM PAL source 必须为 WEB(6)');
    assert.equal(wasmRes.meta.coverage, 2, 'WASM PAL coverage 必须为 PARTIAL(2)');
    assert.equal(wasmRes.data.lineEnding, '\n');
    assert.deepEqual(wasmRes.data.preferredLanguages, ['en-US']);
    assert.equal(wasmRes.data.timeZoneId, 'UTC');

    // 验证 Web 类型槽对 Environment.info（degraded，非 unsupported）0 错误放行
    const genOutRoot = join(workspace, 'gen-platform');
    const genRoot = join(genOutRoot, 'gen');
    const genRes = runGenerator({ moduleName: 'platform', outputRoot: genOutRoot, generatedRoot: genRoot, outputTarget: 'web' });
    assert.deepEqual(genRes.failures, [], `platform Web IDL 生成失败：${genRes.failures.join('; ')}`);

    const dstRuntime = join(workspace, 'node_modules/@openfsn/ofsl-runtime');
    mkdirSync(dstRuntime, { recursive: true });
    cpSync(resolve(repoRoot, 'packages/ofsl-runtime/package.json'), join(dstRuntime, 'package.json'));
    cpSync(resolve(repoRoot, 'packages/ofsl-runtime/dist'), join(dstRuntime, 'dist'), { recursive: true });

    const pkgRoot = join(workspace, 'node_modules/@openfsn/ofsl-platform');
    const tsDir = join(pkgRoot, 'ts');
    const jsDir = join(pkgRoot, 'js');
    const defTypesDir = join(pkgRoot, 'types/default');
    const webTypesDir = join(pkgRoot, 'types/web');
    mkdirSync(tsDir, { recursive: true });
    mkdirSync(jsDir, { recursive: true });
    mkdirSync(defTypesDir, { recursive: true });
    cpSync(join(genRoot, 'ts/platform'), tsDir, { recursive: true });

    const batch = createTypeScriptCompilationBatch({ typescriptApi: ts });
    compileTypeScriptProject({
      tsconfigPath: join(tsDir, 'tsconfig.json'),
      typescriptApi: ts,
      compilationBatch: batch,
      compilerOptions: { rootDir: tsDir, outDir: jsDir, declarationDir: defTypesDir },
    });
    projectWebDeclarationTree({ defaultTypesDir: defTypesDir, webTypesDir, unitIdls: [platformIdl], rootUnit: 'platform' });

    const makeEntry = (stem) => ({
      'ofsl-web': { types: `./types/web/${stem}.d.ts`, default: `./js/${stem}.js` },
      browser: { types: `./types/web/${stem}.d.ts`, default: `./js/${stem}.js` },
      'openfsn-src': `./ts/${stem}.ts`,
      default: { types: `./types/default/${stem}.d.ts`, default: `./js/${stem}.js` },
    });
    writeText(
      join(pkgRoot, 'package.json'),
      `${JSON.stringify({
        name: '@openfsn/ofsl-platform',
        version: platformIdl.idlVersion ?? '2.2.0',
        type: 'module',
        peerDependencies: { typescript: '>=5.8.3' },
        exports: { '.': makeEntry('Platform'), './PlatformTypes': makeEntry('PlatformTypes'), './package.json': './package.json' },
      }, null, 2)}\n`,
    );
    writeText(join(workspace, 'package.json'), JSON.stringify({ name: 'platform-env-web-consumer', private: true, type: 'module' }));
    const consumer = join(workspace, 'consumer-env-web.ts');
    writeText(consumer, [
      'import type { OfslContext } from "@openfsn/ofsl-runtime";',
      'import { Environment } from "@openfsn/ofsl-platform";',
      'export async function checkEnv(ctx: OfslContext) {',
      '  return Environment.info(ctx, null);',
      '}',
      '',
    ].join('\n'));

    for (const conds of [[], ['openfsn-src'], ['ofsl-web'], ['browser']]) {
      const options = {
        target: ts.ScriptTarget.ES2022,
        lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts'],
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: [],
        customConditions: conds,
      };
      const program = ts.createProgram([consumer], options, ts.createCompilerHost(options));
      const diags = ts.getPreEmitDiagnostics(program);
      assert.equal(diags.length, 0, `${conds.length ? conds[0] : 'default'} 下 Environment.info 必须 0 错误通过`);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workspace);
  }
});
