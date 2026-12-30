// @aiep ofsl-platform-plan-0004-v2-15-app-capabilities#feature/plan0004-auth-and-negative-tsc
// Plan0004 P3.1：platform v2.15.0 安全边界与 Native 回归测试驱动（覆盖 Windows MSVC 与 Linux g++/clang++）。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { loadIdl } from '../../scripts/generator/lib/load-idl.mjs';
import { buildPermissionCatalog } from '../../scripts/generator/lib/permission-catalog.mjs';
import { readJson } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const tempBase = resolve(repoRoot, 'temp');

function collectCppFiles(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.cpp'))
    .map((entry) => resolve(dir, entry.name))
    .sort();
}

function buildRuntimeSources(policySourcePath) {
  return [
    'ofsn_runtime.cpp',
    'ofsn_debug.cpp',
    'ofsn_context.cpp',
    'ofsn_authority.cpp',
    'ofsn_authority_tokens.cpp',
    'ofsn_authority_operations.cpp',
    'ofsn_policy_database.cpp',
    'ofsn_policy_json.cpp',
    'ofsn_policy_model.cpp',
    'ofsn_platform_policy.cpp',
    'ofsn_policy_host.cpp',
  ].map((name) => resolve(repoRoot, 'cpp/runtime', name)).concat([policySourcePath]);
}

// 按正式 Generator 同源口径生成 platform / secret_store / app_shell 权限目录并转为编译期 .inc 数组。
function preparePlatformCatalogPolicySource(workDir) {
  const failures = [];
  const pkg = readJson('openfsn.package.json');
  const modules = [
    { moduleName: 'platform', sdkSurface: 'Platform', idlPath: 'ofsl/idl/platform/platform.json' },
    { moduleName: 'secret_store', sdkSurface: 'SecretStore', idlPath: 'ofsl/idl/secret_store/secret_store.json' },
    { moduleName: 'app_shell', sdkSurface: 'AppShell', idlPath: 'ofsl/idl/app_shell/app_shell.json' },
  ];
  const emitContexts = modules.map((entry) => buildEmitContext({
    idl: loadIdl(entry.idlPath, failures),
    requestedModuleName: entry.moduleName,
    sdkSurface: entry.sdkSurface,
    coreBinding: 'generated_core_anchor',
    sdkTargetIds: [],
    packageLicense: pkg.license,
  }, failures));
  assert.deepEqual(failures, [], `platform/secret_store/app_shell 权限目录生成失败：\n${failures.join('\n')}`);
  const catalog = buildPermissionCatalog(emitContexts);
  const bytes = Buffer.from(`${JSON.stringify(catalog)}\n`, 'utf8');
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 16) {
    chunks.push(Array.from(bytes.subarray(i, i + 16), (b) => `static_cast<char>(0x${b.toString(16).padStart(2, '0')})`).join(','));
  }
  const incPath = resolve(workDir, 'ofsl_platform_policy_catalog.inc');
  writeFileSync(incPath, `static constexpr char kOfsnCompiledPolicyCatalog[] = {\n${chunks.join(',\n')},\n0\n};\n`, 'utf8');
  const policyWrapper = resolve(workDir, 'ofsn_policy_with_catalog.cpp');
  writeFileSync(
    policyWrapper,
    `#define OFSN_COMPILED_POLICY_CATALOG_INCLUDE ${JSON.stringify(incPath)}\n#include ${JSON.stringify(resolve(repoRoot, 'cpp/runtime/ofsn_policy.cpp'))}\n`,
    'utf8',
  );
  return { catalog, policyWrapper };
}

function buildFilesystemPalSources() {
  return [
    'filesystem_provider.cpp',
    'filesystem_provider_linux.cpp',
    'filesystem_provider_windows.cpp',
    'filesystem_provider_wasm.cpp',
  ].map((name) => resolve(repoRoot, 'cpp/pal/filesystem', name));
}

function buildPlatformPalSources() {
  const hostDir = process.platform === 'win32' ? 'windows' : 'linux';
  return [
    ...collectCppFiles(resolve(repoRoot, 'cpp/pal/platform', hostDir)),
    ...collectCppFiles(resolve(repoRoot, 'cpp/pal/secret_store', hostDir)),
    ...collectCppFiles(resolve(repoRoot, 'cpp/pal/app_shell', hostDir)),
  ];
}

function resolvePlatformSystemLibraries() {
  if (process.platform === 'win32') {
    return [
      'advapi32.lib',
      'bcrypt.lib',
      'crypt32.lib',
      'kernel32.lib',
      'ole32.lib',
      'psapi.lib',
      'shell32.lib',
      'user32.lib',
      'ws2_32.lib',
    ];
  }
  return ['-ldl'];
}

test('Plan0004 P3.1 platform v2.15.0 安全边界与 Native 功能回归', { timeout: 420_000 }, (context) => {
  mkdirSync(tempBase, { recursive: true });
  const workDir = mkdtempSync(resolve(tempBase, 'platform-app-cap-sec-'));
  writeFileSync(resolve(workDir, 'README.md'), '归属：Plan0004 P3.1 platform 安全回归临时构建目录，测试结束自动清理。\n', 'utf8');
  context.after(() => rmSync(workDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }));

  const generatedRoot = resolve(workDir, 'gen');
  const gen = runGenerator({
    outputRoot: workDir,
    generatedRoot,
    deliveryProfile: 'test_fixture',
    jobs: [
      {
        moduleName: 'platform',
        idlPath: 'ofsl/idl/platform/platform.json',
        sdkSurface: 'Platform',
        sdkTargetIds: ['cpp_sdk'],
        coreBinding: 'generated_core_anchor',
      },
      {
        moduleName: 'secret_store',
        idlPath: 'ofsl/idl/secret_store/secret_store.json',
        sdkSurface: 'SecretStore',
        sdkTargetIds: ['cpp_sdk'],
        coreBinding: 'generated_core_anchor',
      },
      {
        moduleName: 'app_shell',
        idlPath: 'ofsl/idl/app_shell/app_shell.json',
        sdkSurface: 'AppShell',
        sdkTargetIds: ['cpp_sdk'],
        coreBinding: 'generated_core_anchor',
      },
    ],
  });
  assert.deepEqual(gen.failures, [], `platform/secret_store/app_shell C API 生成失败：\n${gen.failures.join('\n')}`);

  const cApiSources = ['platform', 'secret_store', 'app_shell'].map((mod) => {
    const generatedCApi = resolve(generatedRoot, `cpp/${mod}/${mod}_c_api.cpp`);
    assert.equal(existsSync(generatedCApi), true, `缺少生成的 ${mod}_c_api.cpp：${generatedCApi}`);
    if (process.platform === 'win32') return generatedCApi;
    const wrapperPath = resolve(workDir, `${mod}_c_api_posix_wrapper.cpp`);
    writeFileSync(
      wrapperPath,
      [
        '#if defined(__GNUC__) && !defined(__clang__)',
        '#pragma GCC diagnostic push',
        '#pragma GCC diagnostic ignored "-Wmissing-field-initializers"',
        '#endif',
        `#include ${JSON.stringify(generatedCApi)}`,
        '#if defined(__GNUC__) && !defined(__clang__)',
        '#pragma GCC diagnostic pop',
        '#endif',
        '',
      ].join('\n'),
      'utf8',
    );
    return wrapperPath;
  });

  const { catalog, policyWrapper } = preparePlatformCatalogPolicySource(workDir);

  const testSource = resolve(repoRoot, 'tests/platform/native/platform_app_capabilities_security_test.cpp');
  assert.equal(existsSync(testSource), true, `缺少 C++ 测试源：${testSource}`);

  const sources = [
    testSource,
    ...cApiSources,
    ...collectCppFiles(resolve(repoRoot, 'cpp/core/platform')),
    ...collectCppFiles(resolve(repoRoot, 'cpp/core/secret_store')),
    ...collectCppFiles(resolve(repoRoot, 'cpp/core/app_shell')),
    ...collectCppFiles(resolve(repoRoot, 'cpp/core/html_sanitizer')),
    ...buildPlatformPalSources(),
    ...buildRuntimeSources(policyWrapper),
    ...buildFilesystemPalSources(),
  ];

  const includeDirectories = [
    repoRoot,
    workDir,
    resolve(repoRoot, 'cpp/c_api'),
    resolve(repoRoot, 'cpp/runtime'),
    resolve(repoRoot, 'cpp/core/platform'),
    resolve(repoRoot, 'cpp/core/secret_store'),
    resolve(repoRoot, 'cpp/core/app_shell'),
    resolve(repoRoot, 'cpp/core/html_sanitizer'),
    resolve(repoRoot, 'cpp/core/ofstd'),
  ];

  const output = resolve(
    workDir,
    process.platform === 'win32'
      ? 'platform_app_capabilities_security_test.exe'
      : 'platform_app_capabilities_security_test',
  );

  const result = runNativeFixture({
    cwd: workDir,
    sources,
    includeDirectories,
    output,
    linkLibraries: resolvePlatformSystemLibraries(),
    runArguments: [
      '--secret-token=LEAK_ME',
      '--ofsl-app-mode=test',
      '--ofsl-app-api-token=NO_LEAK',
      '--app-region=cn',
    ],
    env: {
      ...process.env,
      OFSL_APP_DEMO: 'v215-demo-val',
      OFSL_APP_SEC_TEST: 'v215-sec-capi-ok',
      APP_SECRET: 'should-never-read-secret',
      OFSL_APP_TOKEN: 'should-never-read-token',
      OFSL_PLATFORM_CATALOG_COMPAT_ID: catalog.compatibilityId,
    },
    label: 'Plan0004 P3.1 platform 安全回归 Native',
    compileTimeout: 360_000,
    runTimeout: 30_000,
  });

  assert.equal(result.compile.status, 0, `编译失败：\n${result.compile.stdout}\n${result.compile.stderr}`);
  assert.ok(result.run, 'Native 测试未运行');
  assert.equal(result.run.status, 0, `运行失败：\n${result.run.stdout}\n${result.run.stderr}`);
  assert.match(result.run.stdout, /PLATFORM_APP_CAPABILITIES_SECURITY_OK/u);

  const processInfoLine = result.run.stdout
    .split(/\r?\n/u)
    .find((line) => line.startsWith('PROCESS_INFO_JSON='));
  assert.ok(processInfoLine, '缺少 PROCESS_INFO_JSON 输出行');
  const processJsonText = processInfoLine.slice('PROCESS_INFO_JSON='.length);
  assert.equal(processJsonText.includes('LEAK_ME'), false, 'ProcessInfo 不得包含 LEAK_ME');
  assert.equal(processJsonText.includes('NO_LEAK'), false, 'ProcessInfo 不得包含 NO_LEAK');

  const processPayload = JSON.parse(processJsonText);
  const expectedSource = process.platform === 'win32' ? 1 : 2;
  assert.equal(processPayload.meta.source, expectedSource);
  assert.match(processPayload.data.processId, /^[1-9][0-9]*$/u);
  assert.doesNotMatch(processPayload.data.executableName, /[/\\]/u);
  assert.doesNotMatch(processPayload.data.workingDirectoryName, /[/\\:]/u);
  assert.equal(processPayload.data.whitelistedArguments.includes('--ofsl-app-mode=test'), true);
  assert.equal(processPayload.data.whitelistedArguments.includes('--app-region=cn'), true);
  assert.equal(
    processPayload.data.whitelistedArguments.some((arg) => /secret|token|password|key/iu.test(arg)),
    false,
    'whitelistedArguments 不得包含敏感词',
  );
});
