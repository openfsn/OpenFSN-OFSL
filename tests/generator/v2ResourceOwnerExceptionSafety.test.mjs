import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { runCommandResult } from '../framework/run-command.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { findCompiler, runCompiler } from './deferredCallbackFixtures.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

test('C++ 资源创建前的 owner token 分配失败不得先创建 C 资源', { timeout: 60_000 }, (t) => {
  const compiler = findCompiler();
  if (!compiler) return t.skip('本机无可用 C++ 编译器');
  const context = buildContext();
  const failures = [];
  const header = renderTemplate('generator/templates/cpp_sdk/sdk.hpp.ejs', context, failures);
  assert.deepEqual(failures, []);
  const ownerSupport = header.match(/struct OwnerToken \{[^\n]+\};\ninline std::shared_ptr<OwnerToken> moduleOwnerToken\(\) \{[\s\S]*?\n\}/u)?.[0];
  assert.ok(ownerSupport, '必须运行真实模板生成的 owner token 初始化');
  const create = context.publicOwnerModels
    .find((owner) => owner.owner === 'deterministic_random.RandomSequence')
    .functions.find((fn) => fn.name === 'engineCreate');
  const body = create.sdk.cppBody
    .replaceAll('__V2_RETURN_TYPE__', create.sdkSignatureModel.cppReturnType)
    .replaceAll('__V2_OWNER_CLASS__', 'RandomSequence')
    .replaceAll('__V2_METHOD__', 'create')
    .replaceAll('__V2_PARAM_LIST__', create.sdkSignatureModel.cppParamList);
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'v2-resource-owner-exception'], 'fixture');
  try {
    writeFileSync(resolve(tempDir, 'README.md'), '本轮 C++ 资源 owner 分配故障注入临时夹具；测试结束仅清理本目录。\n', 'utf8');
    const sourcePath = resolve(tempDir, 'probe.cpp');
    const executable = resolve(tempDir, process.platform === 'win32' ? 'probe.exe' : 'probe');
    writeFileSync(sourcePath, faultInjectionSource(ownerSupport, body), 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', sourcePath, `/Fo:${resolve(tempDir, 'probe.obj')}`, `/Fe:${executable}`]
      : ['-std=c++20', '-Wall', '-Wextra', '-Werror', sourcePath, '-o', executable];
    const build = runCompiler(compiler, args, tempDir);
    assert.equal(build.status, 0, [build.error?.message, build.stdout, build.stderr].filter(Boolean).join('\n'));
    const run = runCommandResult(executable, [], { cwd: tempDir, timeout: 10_000 });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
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

function faultInjectionSource(ownerSupport, body) {
  return `#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <new>
#include <utility>

bool fail_next_allocation = false;
void* operator new(std::size_t size) {
  if (fail_next_allocation) {
    fail_next_allocation = false;
    throw std::bad_alloc();
  }
  if (auto* value = std::malloc(size == 0 ? 1 : size)) return value;
  throw std::bad_alloc();
}
void operator delete(void* value) noexcept { std::free(value); }
void operator delete(void* value, std::size_t) noexcept { std::free(value); }

constexpr int OFSN_OK = 0;
constexpr int OFSN_ERR_INTERNAL = -999;
struct ofsn_random_sequence_t {};
ofsn_random_sequence_t native_resource;
int create_count = 0;
int ofsn_random_sequence_create(std::uint64_t, std::int32_t, ofsn_random_sequence_t** out) noexcept {
  ++create_count;
  *out = &native_resource;
  return OFSN_OK;
}

namespace openfsn::deterministic_random {
${ownerSupport}
enum class DeterministicRandomAlgorithm : std::int32_t { Default = 0 };
class OFSLError { public: explicit OFSLError(int) noexcept {} };
class RandomSequence final {
public:
  static RandomSequence create(std::uint64_t seed, DeterministicRandomAlgorithm algorithm);
  RandomSequence(ofsn_random_sequence_t*, std::shared_ptr<OwnerToken>) noexcept {}
};
${body}
}

int main() {
  using namespace openfsn::deterministic_random;
  fail_next_allocation = true;
  try {
    (void)RandomSequence::create(1, DeterministicRandomAlgorithm::Default);
    std::puts("失败：未触发首次 owner 分配异常");
    return 1;
  } catch (const std::bad_alloc&) {
    if (create_count != 0) {
      std::printf("失败：owner 分配失败前已创建 %d 个 C 资源\\n", create_count);
      return 2;
    }
  }
  (void)RandomSequence::create(1, DeterministicRandomAlgorithm::Default);
  if (create_count != 1) return 3;
  std::puts("OWNER_ALLOCATION_BEFORE_CREATE=passed");
  return 0;
}
`;
}
