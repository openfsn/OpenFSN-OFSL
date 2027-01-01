import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import {
  renderCppSdkHeaderPlans,
} from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { runNativeSyntaxCheck } from '../../scripts/native/run-with-vcvars.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runCommandResult } from '../framework/run-command.mjs';
import { buildMultiOwnerFixtureContext, findCompiler, runCompiler } from './deferredCallbackFixtures.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const tempRoot = resolve(repoRoot, 'temp/p42-cpp-output-include-fix-20261016');
const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));

for (const moduleName of ['composite', 'language']) {
  test(`${moduleName} 的 C++ SDK 单头与 source manifest 各编译单元必须独立可编译`, { timeout: 120_000 }, () => {
    mkdirSync(tempRoot, { recursive: true });
    writeFileSync(resolve(tempRoot, 'README.md'), '# C++ SDK 生成头依赖回归临时目录\n\n归属：Plan0042 C++ SDK 生成头依赖修复；仅存放本测试夹具与复核日志。\n', 'utf8');
    const workspace = mkdtempSync(resolve(tempRoot, `${moduleName}-`));
    try {
      const { sdkRoot, ownerHeaders } = generateFixture(moduleName, workspace);
      const units = [];
      for (const [index, header] of [`${registry.modules[moduleName].sdkSurface}.hpp`, ...ownerHeaders].entries()) {
        const unit = resolve(sdkRoot, `header-${index}.cpp`);
        writeFileSync(unit, `#include "${header}"\n`, 'utf8');
        units.push(unit);
      }
      const results = runNativeSyntaxCheck({
        cwd: workspace,
        sources: units,
        includeDirectories: fixtureIncludeDirectories(moduleName, workspace, sdkRoot),
        extraArguments: process.platform === 'win32' ? ['/EHs-c-', '/D_HAS_EXCEPTIONS=0'] : ['-fno-exceptions'],
      });
      assert.equal(results.length, units.length, '每个独立编译单元都必须返回真实编译结果');
      for (const result of results) {
        assert.equal(result.status, 0, `${result.source}\n${result.stdout ?? ''}\n${result.stderr ?? ''}`);
      }
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });
}

test('同 namespace 的多个 C++ deferred owner 分片须按任一 include 顺序编译并保护 CallbackScope', { timeout: 120_000 }, () => {
  mkdirSync(tempRoot, { recursive: true });
  writeFileSync(resolve(tempRoot, 'README.md'), '# C++ SDK 生成头依赖回归临时目录\n\n归属：Plan0042 C++ SDK 生成头依赖修复；仅存放本测试夹具与复核日志。\n', 'utf8');
  const workspace = mkdtempSync(resolve(tempRoot, 'callback-scope-multi-owner-'));
  try {
    const { context, failures } = buildMultiOwnerFixtureContext();
    assert.deepEqual(failures, []);
    assert.deepEqual(context.cppSdkDeclarationModels.map(({ owner, cppNamespace }) => [owner, cppNamespace]), [
      ['deferred_fixture.Alpha', 'deferred_fixture'],
      ['deferred_fixture.Beta', 'deferred_fixture'],
    ]);

    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: workspace, mode: 'development' });
    const sdkRoot = resolve(layout.paths.generated, 'cpp_sdk', context.moduleName);
    const headerPlans = renderCppSdkHeaderPlans({
      templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
      relativeOutputPath: `dist/cpp_sdk/${context.moduleName}/${context.sdkSurface}.hpp`,
      outputPath: resolve(sdkRoot, `${context.sdkSurface}.hpp`),
    }, context, failures);
    const capiHeader = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
    assert.deepEqual(failures, []);
    assert.deepEqual(headerPlans.slice(1).map(({ outputPath }) => outputPath.replaceAll('\\', '/').split('/').slice(-2).join('/')), [
      'owners/Alpha.hpp',
      'owners/Beta.hpp',
    ]);

    writeFileSync(resolve(workspace, `ofsn_${context.moduleName}.h`), capiHeader, 'utf8');
    for (const artifact of headerPlans) {
      mkdirSync(dirname(artifact.outputPath), { recursive: true });
      writeFileSync(artifact.outputPath, artifact.text, 'utf8');
    }

    const includeOrders = [
      ['owners/Alpha.hpp', 'owners/Beta.hpp'],
      ['owners/Beta.hpp', 'owners/Alpha.hpp'],
    ];
    const positiveSources = includeOrders.map((headers, index) => {
      const source = resolve(workspace, `include-order-${index}.cpp`);
      writeFileSync(source, `#include "${headers[0]}"
#include "${headers[1]}"
#include <type_traits>

using namespace openfsn::deferred_fixture;
using AlphaScopeResult = decltype(::std::declval<ResolveDeferredOperation&>().requestTake());
using BetaScopeResult = decltype(::std::declval<TranslateDeferredOperation&>().requestTake());
static_assert(::std::is_same_v<AlphaScopeResult, ::openfsn::Result<CallbackScope>>);
static_assert(::std::is_same_v<BetaScopeResult, ::openfsn::Result<CallbackScope>>);
static_assert(!::std::is_default_constructible_v<CallbackScope>);

void use_each_owner(ResolveDeferredOperation& alpha, TranslateDeferredOperation& beta) noexcept {
  const auto alphaScope = alpha.requestTake();
  const auto betaScope = beta.requestTake();
  if (alphaScope.ok()) (void)ResolveDeferredOperation::start(::openfsn::ByteSpan{}, alphaScope.value());
  if (betaScope.ok()) (void)TranslateDeferredOperation::start(::openfsn::ByteSpan{}, betaScope.value());
}
`, 'utf8');
      return source;
    });
    const illegalDefaultSource = resolve(workspace, 'reject-default-scope.cpp');
    writeFileSync(illegalDefaultSource, `#include "owners/Alpha.hpp"
#include "owners/Beta.hpp"

openfsn::deferred_fixture::CallbackScope forge_default_scope() {
  return openfsn::deferred_fixture::CallbackScope{};
}
`, 'utf8');
    const illegalTokenSource = resolve(workspace, 'reject-token-writes.cpp');
    writeFileSync(illegalTokenSource, `#include "owners/Alpha.hpp"
#include "owners/Beta.hpp"

void forge_scope(openfsn::deferred_fixture::CallbackScope& scope) {
  scope.owner_ = 1;
  scope.gen_ = 2;
  scope.req_ = 3;
  scope.causal_ = 4;
}
`, 'utf8');

    const units = [...positiveSources, illegalDefaultSource, illegalTokenSource];
    const results = runNativeSyntaxCheck({
      cwd: workspace,
      sources: units,
      includeDirectories: [workspace, resolve(repoRoot, 'cpp/runtime'), sdkRoot],
      extraArguments: process.platform === 'win32' ? ['/EHs-c-', '/D_HAS_EXCEPTIONS=0'] : ['-fno-exceptions'],
    });
    assert.equal(results.length, units.length, '两个 include 顺序和两个非法访问样例都必须返回真实编译结果');
    assert.equal(results[0].status, 0, `${results[0].source}\n${results[0].stdout ?? ''}\n${results[0].stderr ?? ''}`);
    assert.equal(results[1].status, 0, `${results[1].source}\n${results[1].stdout ?? ''}\n${results[1].stderr ?? ''}`);
    const defaultDiagnostic = `${results[2].stdout ?? ''}\n${results[2].stderr ?? ''}`;
    assert.notEqual(results[2].status, 0, '外部代码不得默认构造 CallbackScope');
    assert.match(defaultDiagnostic, /CallbackScope/u);
    assert.match(defaultDiagnostic, /private|inaccessible|C2248/iu);
    const tokenDiagnostic = `${results[3].stdout ?? ''}\n${results[3].stderr ?? ''}`;
    assert.notEqual(results[3].status, 0, '外部代码不得写入 CallbackScope 的四个 token');
    assert.match(tokenDiagnostic, /private|inaccessible|C2248/iu);
    for (const token of ['owner_', 'gen_', 'req_', 'causal_']) {
      assert.ok(tokenDiagnostic.includes(token), `编译器诊断必须指出外部写入的 ${token} 不可访问：\n${tokenDiagnostic}`);
    }
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('deferred start 必须传递 canonical resource 的真实 handle 并拒绝空或已失效资源', { timeout: 120_000 }, (t) => {
  const compiler = findCompiler();
  if (!compiler) return t.skip('本机无可用 C++ 编译器');
  mkdirSync(tempRoot, { recursive: true });
  const workspace = mkdtempSync(resolve(tempRoot, 'resource-runtime-'));
  try {
    const { sdkRoot } = generateFixture('language', workspace);
    const source = resolve(workspace, 'resource-runtime.cpp');
    writeFileSync(source, `#include "Language.hpp"
#include <stdlib.h>
struct ofsn_language { int value; };
struct ofsn_language_trans_operation_t { int value; };
static ofsn_language handle{7};
static ofsn_language_trans_operation_t operation{9};
static int starts = 0;
static int requestTakes = 0;
static int destroyed = 0;
extern "C" {
void* ofsn_alloc(uint64_t size) { return malloc(static_cast<size_t>(size ? size : 1U)); }
void* ofsn_realloc(void* ptr, uint64_t size) { return realloc(ptr, static_cast<size_t>(size ? size : 1U)); }
void ofsn_free(void* ptr) { free(ptr); }
const char* ofsn_status_name_get(ofsn_status_t) { return "OFSN_ERR_NOT_INITIALIZED"; }
const char* ofsn_status_message_get(ofsn_status_t) { return "not initialized"; }
ofsn_status_t ofsn_language_create(ofsn_language_t** output) { *output = &handle; return OFSN_OK; }
ofsn_status_t ofsn_language_configure(ofsn_language_t*, const uint8_t*, uint64_t) { return OFSN_OK; }
ofsn_status_t ofsn_language_trans(ofsn_language_t*, const uint8_t*, uint64_t, const uint8_t*, uint64_t, uint8_t*, uint64_t, uint64_t*) { return OFSN_ERR_INTERNAL; }
ofsn_status_t ofsn_language_destroy(ofsn_language_t*) { return OFSN_OK; }
ofsn_status_t ofsn_language_trans_operation_start(uint64_t owner, uint64_t generation, uint64_t request, uint64_t causal, ofsn_language_t* resource, const uint8_t* value, uint64_t length, const uint8_t* options, uint64_t optionsLength, ofsn_language_trans_operation_t** output) {
  if (resource != &handle || length != 1 || value[0] != 15 || optionsLength != 1 || options[0] != 16 || starts > 1) return OFSN_ERR_INVALID_ARG;
  if ((starts == 0 && (owner != 0 || generation != 0 || request != 0 || causal != 0))
      || (starts == 1 && (owner != 11 || generation != 12 || request != 13 || causal != 14))) return OFSN_ERR_INVALID_ARG;
  ++starts; *output = &operation; return OFSN_OK;
}
ofsn_status_t ofsn_language_trans_operation_request_take(ofsn_language_trans_operation_t* value, uint8_t* request, uint64_t capacity, uint64_t* length, uint64_t* owner, uint64_t* generation, uint64_t* requestToken, uint64_t* causal) {
  if (value != &operation || length == nullptr || owner == nullptr || generation == nullptr || requestToken == nullptr || causal == nullptr) return OFSN_ERR_INVALID_ARG;
  ++requestTakes; *length = 1; *owner = 11; *generation = 12; *requestToken = 13; *causal = 14;
  if (request == nullptr || capacity < 1) return OFSN_ERR_BUFFER_TOO_SMALL;
  request[0] = 17; return OFSN_OK;
}
ofsn_status_t ofsn_language_trans_operation_complete(ofsn_language_trans_operation_t*, uint64_t, uint64_t, uint64_t, uint64_t, const uint8_t*, uint64_t, ofsn_status_t) { return OFSN_OK; }
ofsn_status_t ofsn_language_trans_operation_poll(ofsn_language_trans_operation_t*, ofsn_language_trans_operation_t_state*) { return OFSN_ERR_INTERNAL; }
ofsn_status_t ofsn_language_trans_operation_take(ofsn_language_trans_operation_t*, uint8_t*, uint64_t, uint64_t*) { return OFSN_ERR_INTERNAL; }
ofsn_status_t ofsn_language_trans_operation_cancel(ofsn_language_trans_operation_t*) { return OFSN_OK; }
ofsn_status_t ofsn_language_trans_operation_destroy(ofsn_language_trans_operation_t*) { ++destroyed; return OFSN_OK; }
}
int main() {
  using namespace openfsn::language;
  const uint8_t inputRaw[] = {15};
  const uint8_t optionsRaw[] = {16};
  const ::openfsn::ByteSpan input(inputRaw);
  const ::openfsn::ByteSpan options(optionsRaw);
  Language empty;
  {
    auto pending = TransDeferredOperation::start(empty, input, options);
    if (pending.ok() || pending.error().code != OFSN_ERR_NOT_INITIALIZED || starts != 0) return 1;
  }
  auto liveRes = Language::create();
  if (!liveRes.ok()) return 2;
  Language live = ::openfsn::detail::mv(liveRes.value());
  {
    auto pendingRes = TransDeferredOperation::start(live, input, options);
    if (!pendingRes.ok() || starts != 1) return 3;
    auto scopeRes = pendingRes.value().requestTake();
    if (!scopeRes.ok() || scopeRes.value().requestBytes.size() != 1 || scopeRes.value().requestBytes[0] != 17 || requestTakes != 2) return 4;
    pendingRes.value().destroy();
    {
      auto scoped = TransDeferredOperation::start(live, input, options, scopeRes.value());
      if (!scoped.ok()) return 5;
    }
  }
  if (starts != 2 || destroyed != 2) return 6;
  live.dispose();
  {
    auto pending = TransDeferredOperation::start(live, input, options);
    if (pending.ok() || pending.error().code != OFSN_ERR_NOT_INITIALIZED || starts != 2 || destroyed != 2) return 7;
  }
  return 0;
}
`, 'utf8');
    const executable = resolve(workspace, process.platform === 'win32' ? 'resource-runtime.exe' : 'resource-runtime');
    const includes = fixtureIncludeDirectories('language', workspace, sdkRoot);
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHs-c-', '/D_HAS_EXCEPTIONS=0', '/W4', '/WX', '/utf-8',
        ...includes.map((dir) => `/I${dir}`), source, `/Fo:${resolve(workspace, 'resource-runtime.obj')}`, `/Fe:${executable}`]
      : ['-std=c++20', '-fno-exceptions', '-Wall', '-Wextra', '-Werror',
        ...includes.flatMap((dir) => ['-I', dir]), source, '-o', executable];
    const compiled = runCompiler(compiler, args, workspace);
    assert.equal(compiled.status, 0, `${compiled.stdout ?? ''}\n${compiled.stderr ?? ''}`);
    const executed = runCommandResult(executable, [], { cwd: workspace });
    assert.equal(executed.status, 0, `${executed.stdout ?? ''}\n${executed.stderr ?? ''}`);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

function generateFixture(moduleName, workspace) {
  const module = registry.modules[moduleName];
  const failures = [];
  const context = buildEmitContext({
    idl: JSON.parse(readFileSync(resolve(repoRoot, module.idl), 'utf8')),
    requestedModuleName: moduleName,
    sdkSurface: module.sdkSurface,
    sdkTargetIds: ['cpp_sdk'],
    coreBinding: module.coreBinding,
    deliveryProfile: 'test_fixture',
  }, failures);
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: workspace, mode: 'development' });
  const sdkRoot = resolve(layout.paths.generated, 'cpp_sdk', moduleName);
  const headerPlans = renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: `dist/cpp_sdk/${moduleName}/${module.sdkSurface}.hpp`,
    outputPath: resolve(sdkRoot, `${module.sdkSurface}.hpp`),
  }, context, failures);
  const capi = resolve(workspace, 'cpp/c_api', `ofsn_${moduleName}.h`);
  mkdirSync(dirname(capi), { recursive: true });
  writeFileSync(capi, renderTemplate('generator/templates/c_api/header.ejs', context, failures), 'utf8');
  for (const artifact of headerPlans) {
    mkdirSync(dirname(artifact.outputPath), { recursive: true });
    writeFileSync(artifact.outputPath, artifact.text, 'utf8');
  }
  assert.deepEqual(failures, []);
  return {
    sdkRoot,
    ownerHeaders: headerPlans
      .slice(1)
      .filter((artifact) => artifact.outputPath.endsWith('.hpp'))
      .map((artifact) => artifact.relativeOutputPath.split(`${moduleName}/`)[1]),
  };
}

function fixtureIncludeDirectories(moduleName, workspace, sdkRoot) {
  return [
    resolve(workspace, 'cpp/c_api'),
    resolve(repoRoot, 'cpp/runtime'),
    resolve(repoRoot, 'cpp/core', moduleName),
    resolve(repoRoot, 'cpp/core/ofstd'),
    sdkRoot,
  ];
}
