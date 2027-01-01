// 验证 v3 Header-Only C++ SDK 资源 owner 零堆分配标签、零异常错误返回与 RAII 销毁安全。
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { runCommandResult } from '../framework/run-command.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { findCompiler, runCompiler } from './deferredCallbackFixtures.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

test('v3 C++ 资源创建采用零堆分配 moduleOwnerTag，并在关闭异常下闭合错误返回与 RAII 销毁', { timeout: 60_000 }, (t) => {
  const compiler = findCompiler();
  if (!compiler) return t.skip('本机无可用 C++ 编译器');
  const context = buildContext();
  const failures = [];
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'v2-resource-owner-exception'], 'fixture');
  try {
    writeFileSync(resolve(tempDir, 'README.md'), '本轮 v3 Header-Only C++ 资源 owner 零异常与 RAII 临时夹具；测试结束仅清理本目录。\n', 'utf8');
    const sdkRoot = resolve(tempDir, 'sdk');
    const headerPlans = renderCppSdkHeaderPlans({
      templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
      relativeOutputPath: 'dist/cpp_sdk/deterministic_random/DeterministicRandom.hpp',
      outputPath: resolve(sdkRoot, 'DeterministicRandom.hpp'),
    }, context, failures);
    const capiHeader = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
    assert.deepEqual(failures, []);
    const ownerHeader = headerPlans.find((plan) => plan.relativeOutputPath.endsWith('owners/RandomSequence.hpp'));
    assert.ok(ownerHeader, '必须生成 RandomSequence.hpp 独立头');
    assert.match(ownerHeader.text, /inline const void\* moduleOwnerTag\(\) noexcept \{ return &kOwnerTag; \}/u);
    assert.doesNotMatch(ownerHeader.text, /std::shared_ptr|std::make_shared|OFSLError|\bthrow\b/u);

    writeFileSync(resolve(tempDir, 'ofsn_deterministic_random.h'), capiHeader, 'utf8');
    for (const plan of headerPlans) {
      mkdirSync(dirname(plan.outputPath), { recursive: true });
      writeFileSync(plan.outputPath, plan.text, 'utf8');
    }

    const sourcePath = resolve(tempDir, 'probe.cpp');
    const executable = resolve(tempDir, process.platform === 'win32' ? 'probe.exe' : 'probe');
    writeFileSync(sourcePath, zeroExceptionOwnerSafetySource(), 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHs-c-', '/D_HAS_EXCEPTIONS=0', '/W4', '/WX', '/utf-8',
        `/I${sdkRoot}`, `/I${tempDir}`, `/I${resolve(repoRoot, 'cpp/runtime')}`,
        sourcePath, `/Fo:${resolve(tempDir, 'probe.obj')}`, `/Fe:${executable}`]
      : ['-std=c++20', '-fno-exceptions', '-Wall', '-Wextra', '-Werror',
        '-I', sdkRoot, '-I', tempDir, '-I', resolve(repoRoot, 'cpp/runtime'),
        sourcePath, '-o', executable];
    const build = runCompiler(compiler, args, tempDir);
    assert.equal(build.status, 0, [build.error?.message, build.stdout, build.stderr].filter(Boolean).join('\n'));
    const run = runCommandResult(executable, [], { cwd: tempDir, timeout: 10_000 });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
    assert.match(run.stdout, /ZERO_EXCEPTION_OWNER_RAII=passed/);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

function buildContext() {
  const idl = JSON.parse(readFileSync(new URL('../../ofsl/idl/deterministic_random/deterministic_random.json', import.meta.url), 'utf8'));
  const registry = JSON.parse(readFileSync(new URL('../../ofsl/registry/modules.json', import.meta.url), 'utf8'));
  const module = registry.modules.deterministic_random;
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'deterministic_random',
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
  }, failures);
  assert.deepEqual(failures, []);
  return context;
}

function zeroExceptionOwnerSafetySource() {
  return `#include "owners/RandomSequence.hpp"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// 严禁 C++ SDK 路径触碰全局 operator new。
void* operator new(size_t) { abort(); }
void operator delete(void*) noexcept { abort(); }
void operator delete(void*, size_t) noexcept { abort(); }

struct ofsn_random_sequence {};
static ofsn_random_sequence g_native_resource{};
static int g_create_count = 0;
static int g_destroy_count = 0;
static ofsn_status_t g_next_create_status = OFSN_OK;
static bool g_return_null_handle = false;

extern "C" {
void* ofsn_alloc(uint64_t size) { return malloc(static_cast<size_t>(size ? size : 1U)); }
void* ofsn_realloc(void* ptr, uint64_t size) { return realloc(ptr, static_cast<size_t>(size ? size : 1U)); }
void ofsn_free(void* ptr) { free(ptr); }
const char* ofsn_status_name_get(ofsn_status_t code) {
  return code == OFSN_ERR_RESOURCE_EXHAUSTED ? "OFSN_ERR_RESOURCE_EXHAUSTED" : "OFSN_ERR_OTHER";
}
const char* ofsn_status_message_get(ofsn_status_t code) {
  return code == OFSN_ERR_RESOURCE_EXHAUSTED ? "resource exhausted" : "other";
}
ofsn_status_t ofsn_random_sequence_create(uint64_t, ofsn_deterministic_random_deterministic_random_algorithm_t, ofsn_random_sequence_t** out) {
  if (g_next_create_status != OFSN_OK) {
    const ofsn_status_t st = g_next_create_status;
    g_next_create_status = OFSN_OK;
    return st;
  }
  ++g_create_count;
  *out = g_return_null_handle ? nullptr : &g_native_resource;
  return OFSN_OK;
}
ofsn_status_t ofsn_random_sequence_destroy(ofsn_random_sequence_t* handle) {
  if (handle != &g_native_resource) return OFSN_ERR_INVALID_ARG;
  ++g_destroy_count;
  return OFSN_OK;
}
ofsn_status_t ofsn_random_sequence_next(ofsn_random_sequence_t*, uint64_t* out) {
  *out = 42U;
  return OFSN_OK;
}
ofsn_status_t ofsn_random_sequence_fill(ofsn_random_sequence_t*, uint64_t, uint8_t*, uint64_t, uint64_t* out_len) {
  *out_len = 0U;
  return OFSN_OK;
}
ofsn_status_t ofsn_random_sequence_algorithm_get(ofsn_random_sequence_t*, ofsn_deterministic_random_deterministic_random_algorithm_t* out) {
  *out = OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1;
  return OFSN_OK;
}
ofsn_status_t ofsn_random_sequence_uniform_int_derive(ofsn_random_sequence_t*, int64_t, int64_t, int64_t* out) {
  *out = 0;
  return OFSN_OK;
}
ofsn_status_t ofsn_random_sequence_uniform_float_derive(ofsn_random_sequence_t*, double, double, double* out) {
  *out = 0.0;
  return OFSN_OK;
}
ofsn_status_t ofsn_random_sequence_uuid_derive(ofsn_random_sequence_t*, uint8_t*, uint64_t, uint64_t* out_len) {
  *out_len = 0U;
  return OFSN_OK;
}
}

int main() {
  using namespace openfsn::deterministic_random;
  if (moduleOwnerTag() == nullptr) return 1;

  g_next_create_status = OFSN_ERR_RESOURCE_EXHAUSTED;
  auto failed = RandomSequence::create(1U, static_cast<DeterministicRandomAlgorithm>(0));
  if (failed.ok() || failed.error().code != OFSN_ERR_RESOURCE_EXHAUSTED || g_create_count != 0 || g_destroy_count != 0) return 2;

  g_return_null_handle = true;
  auto nullHandle = RandomSequence::create(1U, static_cast<DeterministicRandomAlgorithm>(0));
  g_return_null_handle = false;
  if (nullHandle.ok() || nullHandle.error().code != OFSN_ERR_INTERNAL || g_destroy_count != 0) return 3;

  {
    auto created = RandomSequence::create(7U, static_cast<DeterministicRandomAlgorithm>(0));
    if (!created.ok()) return 4;
    RandomSequence moved = ::openfsn::detail::mv(created.value());
    const auto val = moved.next();
    if (!val.ok() || val.value() != 42U) return 5;
    moved.dispose();
    moved.dispose();
    const auto afterDispose = moved.next();
    if (afterDispose.ok() || afterDispose.error().code != OFSN_ERR_NOT_INITIALIZED) return 6;
  }
  if (g_destroy_count != 1) return 7;

  {
    auto raii = RandomSequence::create(9U, static_cast<DeterministicRandomAlgorithm>(0));
    if (!raii.ok()) return 8;
  }
  if (g_destroy_count != 2) return 9;

  puts("ZERO_EXCEPTION_OWNER_RAII=passed");
  return 0;
}
`;
}
