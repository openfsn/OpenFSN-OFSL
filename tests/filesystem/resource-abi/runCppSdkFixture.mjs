#!/usr/bin/env node
// 资源 ABI 对抗 fixture：从 synthetic v2.1 IDL 生成 C ABI、Core skeleton 与 v3 Header-Only C++ SDK，随后真实编译、链接并执行。
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runReleaseProcess } from '../../../scripts/release/lib/release-utils.mjs';

import { renderCppSdkHeaderPlans } from '../../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../../scripts/generator/lib/template-renderer.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const fixtureRoot = resolve(repoRoot, 'temp/filesystem-resource-abi-cpp-sdk');
const generatedCHeader = resolve(fixtureRoot, 'cpp/c_api/ofsn_resourceabi.h');
const generatedGlue = resolve(fixtureRoot, 'dist/cpp/resourceabi/resourceabi_c_api.cpp');
const generatedCoreSkeleton = resolve(fixtureRoot, 'dist/cpp/resourceabi/resourceabi_impl.cpp');
const generatedSdkHeader = resolve(fixtureRoot, 'dist/cpp_sdk/resourceabi/Filesystem.hpp');
const fixtureCoreHeader = resolve(fixtureRoot, 'cpp/core/resourceabi/resourceabi_core.h');
const fixtureCoreSource = resolve(fixtureRoot, 'cpp/core/resourceabi/resourceabi_core.cpp');
const fixtureMain = resolve(fixtureRoot, 'fixture_main.cpp');
const fixtureExecutable = resolve(fixtureRoot, process.platform === 'win32'
  ? 'resource_abi_cpp_sdk_fixture.exe'
  : 'resource_abi_cpp_sdk_fixture');

const syntheticIdl = {
  $schema: '../../../ofsl/schema/idl.v2.1.schema.json',
  encoding: { composite: 'utf8_json' },
  errors: { values: [] },
  idlVersion: '2.1.0',
  module: 'resourceabi',
  namespace: 'ofsl.resourceabi',
  permissionDefinitions: [
    { id: 'fixture.close', kind: 'assignable_action' },
  ],
  types: {
    FileHandleRef: {
      action: 'add',
      exposure: 'portable_api',
      kind: 'resource',
      lifecycle: { create: 'open', destroy: 'close', ownerCleanup: 'ownerCleanup' },
      publicOwner: 'resourceabi.FileHandleRef',
      resourceCapability: 'linearized',
      threadSafe: false,
    },
    SecondHandle: {
      action: 'add',
      exposure: 'portable_api',
      kind: 'resource',
      lifecycle: { create: 'openSecond', destroy: 'closeSecond', ownerCleanup: 'ownerCleanup' },
      publicOwner: 'resourceabi.SecondHandle',
      resourceCapability: 'linearized',
      threadSafe: false,
    },
  },
  services: {
    Filesystem: {
      lifecycle: { create: true, destroy: true },
      functions: {
        ownerCleanup: {
          action: 'add',
          attributes: { async: false, authorizationRoute: 'legacy_literal', requires: { all: [] }, thread_safe: false },
          cSymbol: 'ofsn_resourceabi_owner_cleanup',
          errors: [],
          exposure: 'native_runtime_abi',
          generatedCoreAnchor: 'ofsl::resourceabi::ownerCleanup',
          params: [],
          publicMethod: 'ownerCleanup',
          publicOwner: 'resourceabi.FileHandleRef',
          publicSubject: 'resourceabi_owner',
          publicVerb: 'cleanup',
          returns: { type: 'void' },
        },
        open: {
          action: 'add',
          attributes: { async: false, authorizationRoute: 'legacy_literal', requires: { all: [] }, thread_safe: false },
          cSymbol: 'ofsn_resourceabi_file_handle_ref_create',
          errors: [],
          exposure: 'portable_api',
          generatedCoreAnchor: 'ofsl::resourceabi::open',
          params: [{ name: 'request', type: { ownership: 'borrow', type: 'bytes' } }],
          publicMethod: 'open',
          publicOwner: 'resourceabi.FileHandleRef',
          publicSubject: 'resourceabi_file_handle_ref',
          publicVerb: 'create',
          resource_result: { dependencies: [], relation: 'independent' },
          returns: { type: 'FileHandleRef' },
        },
        close: {
          action: 'add',
          attributes: { async: false, authorizationRoute: 'legacy_literal', requires: { all: ['fixture.close'] }, thread_safe: false },
          cSymbol: 'ofsn_resourceabi_file_handle_ref_destroy_with_auth',
          errors: [],
          exposure: 'portable_api',
          generatedCoreAnchor: 'ofsl::resourceabi::close',
          params: [{ name: 'handle', type: { type: 'FileHandleRef' } }],
          publicMethod: 'close',
          publicOwner: 'resourceabi.FileHandleRef',
          publicSubject: 'resourceabi_file_handle_ref',
          publicVerb: 'destroy',
          returns: { type: 'void' },
        },
        openSecond: {
          action: 'add',
          attributes: { async: false, authorizationRoute: 'legacy_literal', requires: { all: [] }, thread_safe: false },
          cSymbol: 'ofsn_resourceabi_second_handle_create',
          errors: [],
          exposure: 'portable_api',
          generatedCoreAnchor: 'ofsl::resourceabi::openSecond',
          params: [{ name: 'request', type: { ownership: 'borrow', type: 'bytes' } }],
          publicMethod: 'openSecond',
          publicOwner: 'resourceabi.SecondHandle',
          publicSubject: 'resourceabi_second_handle',
          publicVerb: 'create',
          resource_result: { dependencies: [], relation: 'independent' },
          returns: { type: 'SecondHandle' },
        },
        closeSecond: {
          action: 'add',
          attributes: { async: false, authorizationRoute: 'legacy_literal', requires: { all: [] }, thread_safe: false },
          cSymbol: 'ofsn_resourceabi_second_handle_destroy',
          errors: [],
          exposure: 'portable_api',
          generatedCoreAnchor: 'ofsl::resourceabi::closeSecond',
          params: [{ name: 'handle', type: { type: 'SecondHandle' } }],
          publicMethod: 'dispose',
          publicOwner: 'resourceabi.SecondHandle',
          publicSubject: 'resourceabi_second_handle',
          publicVerb: 'destroy',
          returns: { type: 'void' },
        },
      },
    },
  },
};

await rm(fixtureRoot, { recursive: true, force: true });
await mkdir(resolve(fixtureRoot, 'cpp/c_api'), { recursive: true });
await mkdir(resolve(fixtureRoot, 'cpp/core/resourceabi'), { recursive: true });
await mkdir(resolve(fixtureRoot, 'dist/cpp/resourceabi'), { recursive: true });
await mkdir(resolve(fixtureRoot, 'dist/cpp_sdk/resourceabi'), { recursive: true });

try {
  await writeFile(resolve(fixtureRoot, 'README.md'), '归属：filesystem resource-abi v3 Header-Only C++ SDK 对抗夹具临时目录，测试结束自动清理。\n', 'utf8');

  const failures = [];
  const context = buildEmitContext({
    idl: syntheticIdl,
    requestedModuleName: 'resourceabi',
    sdkSurface: 'Filesystem',
    sdkTargetIds: ['cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  assert.deepEqual(failures, [], failures.join('\n'));
  assert.equal(context.resourceModels.length, 2);
  const authResourceModel = context.resourceModels.find((resource) => resource.name === 'FileHandleRef');
  const plainResourceModel = context.resourceModels.find((resource) => resource.name === 'SecondHandle');
  assert.equal(authResourceModel?.destroyRequiresAuth, true);
  assert.equal(plainResourceModel?.destroyRequiresAuth, false);
  assert.notEqual(
    authResourceModel?.destroyCName,
    plainResourceModel?.destroyCName,
  );

  const rendered = [
    [generatedCHeader, 'generator/templates/c_api/header.ejs'],
    [generatedGlue, 'generator/templates/cpp_core/c_api_glue.ejs'],
    [generatedCoreSkeleton, 'generator/templates/cpp_core/impl.skeleton.ejs'],
  ];
  for (const [outputPath, templatePath] of rendered) {
    const templateFailures = [];
    const output = renderTemplate(templatePath, context, templateFailures);
    assert.deepEqual(templateFailures, [], templateFailures.join('\n'));
    await writeFile(outputPath, `${output.trim()}\n`, 'utf8');
  }

  const headerFailures = [];
  const headerPlans = renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: 'dist/cpp_sdk/resourceabi/Filesystem.hpp',
    outputPath: generatedSdkHeader,
  }, context, headerFailures);
  assert.deepEqual(headerFailures, [], headerFailures.join('\n'));
  assert.ok(headerPlans.length >= 3, '必须生成聚合入口头与两个资源 owner 头');
  for (const plan of headerPlans) {
    await mkdir(dirname(plan.outputPath), { recursive: true });
    await writeFile(plan.outputPath, `${plan.text.trim()}\n`, 'utf8');
  }

  await writeFile(fixtureCoreHeader, `#ifndef OFSL_RESOURCEABI_FIXTURE_CORE_H
#define OFSL_RESOURCEABI_FIXTURE_CORE_H

#include "ofsn_runtime.h"

#include <cstdint>

namespace ofsl::resourceabi {

inline std::uint32_t gAuthCloseCalls = 0;
inline std::uint32_t gPlainCloseCalls = 0;

ofsn_status_t ownerCleanup();
ofsn_status_t open(const std::uint8_t* request, std::uint64_t requestLen, std::uint64_t* outHandle);
ofsn_status_t close(std::uint64_t handle);
ofsn_status_t openSecond(const std::uint8_t* request, std::uint64_t requestLen, std::uint64_t* outHandle);
ofsn_status_t closeSecond(std::uint64_t handle);

} // namespace ofsl::resourceabi

#endif
`, 'utf8');

  await writeFile(fixtureCoreSource, `#include "resourceabi_core.h"

#include <set>

namespace ofsl::resourceabi {
namespace {

std::uint64_t gNextHandle = 1;
std::set<std::uint64_t> gOpenAuthHandles;
std::set<std::uint64_t> gOpenPlainHandles;

} // namespace

ofsn_status_t ownerCleanup() {
  gAuthCloseCalls += static_cast<std::uint32_t>(gOpenAuthHandles.size());
  gPlainCloseCalls += static_cast<std::uint32_t>(gOpenPlainHandles.size());
  gOpenAuthHandles.clear();
  gOpenPlainHandles.clear();
  return OFSN_OK;
}

ofsn_status_t open(const std::uint8_t* request, std::uint64_t requestLen, std::uint64_t* outHandle) {
  if (request == nullptr || requestLen == 0 || outHandle == nullptr) return OFSN_ERR_INVALID_ARG;
  const auto handle = gNextHandle++;
  gOpenAuthHandles.insert(handle);
  *outHandle = handle;
  return OFSN_OK;
}

ofsn_status_t close(std::uint64_t handle) {
  if (gOpenAuthHandles.erase(handle) != 1) return OFSN_ERR_INVALID_ARG;
  ++gAuthCloseCalls;
  return OFSN_OK;
}

ofsn_status_t openSecond(const std::uint8_t* request, std::uint64_t requestLen, std::uint64_t* outHandle) {
  if (request == nullptr || requestLen == 0 || outHandle == nullptr) return OFSN_ERR_INVALID_ARG;
  const auto handle = gNextHandle++;
  gOpenPlainHandles.insert(handle);
  *outHandle = handle;
  return OFSN_OK;
}

ofsn_status_t closeSecond(std::uint64_t handle) {
  if (gOpenPlainHandles.erase(handle) != 1) return OFSN_ERR_INVALID_ARG;
  ++gPlainCloseCalls;
  return OFSN_OK;
}

} // namespace ofsl::resourceabi
`, 'utf8');

  await writeFile(fixtureMain, `#include "Filesystem.hpp"
#include "ofsn_context.h"
#include "resourceabi_core.h"

#include <cassert>
#include <cstdint>

namespace {

ofsn_context_t* createAuthContext() {
  constexpr char permissions[] = "[\\"fixture.close\\"]";
  ofsn_context_t* context = nullptr;
  const auto status = ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permissions),
      sizeof(permissions) - 1,
      &context);
  assert(status == OFSN_OK);
  assert(context != nullptr);
  return context;
}

void assertResourceLifecycles(const openfsn::OfslContext& auth) {
  const std::uint8_t req1[1] = {1};
  auto authRes = openfsn::resourceabi::FileHandleRef::open(openfsn::ByteSpan(req1, 1));
  assert(authRes.ok());
  auto authResource = openfsn::detail::mv(authRes.value());
  assert(authResource.close(auth).ok());
  assert(ofsl::resourceabi::gAuthCloseCalls == 1);
  assert(authResource.close(auth).ok());
  assert(ofsl::resourceabi::gAuthCloseCalls == 1);

  const std::uint8_t req2[1] = {2};
  auto plainRes = openfsn::resourceabi::SecondHandle::openSecond(openfsn::ByteSpan(req2, 1));
  assert(plainRes.ok());
  auto plainResource = openfsn::detail::mv(plainRes.value());
  plainResource.dispose();
  assert(ofsl::resourceabi::gPlainCloseCalls == 1);
  plainResource.dispose();
  assert(ofsl::resourceabi::gPlainCloseCalls == 1);
}

} // namespace

int main() {
  auto* authRaw = createAuthContext();
  const openfsn::OfslContext auth(authRaw);
  assertResourceLifecycles(auth);
  assert(ofsn_resourceabi_owner_cleanup() == OFSN_OK);
  assert(ofsl::resourceabi::gAuthCloseCalls == 1);
  assert(ofsl::resourceabi::gPlainCloseCalls == 1);
  assert(ofsn_context_destroy(authRaw) == OFSN_OK);
  return 0;
}
`, 'utf8');

  const compiler = process.env.CXX ?? (process.platform === 'win32' ? 'clang++' : 'g++');
  const compileArgs = [
    '-std=c++20',
    '-Wall',
    '-Wextra',
    '-Werror',
    '-Wno-unused-parameter',
    '-Wno-unused-function',
    '-Wno-unneeded-internal-declaration',
    '-pthread',
    '-I', resolve(fixtureRoot, 'cpp/c_api'),
    '-I', resolve(repoRoot, 'cpp/runtime'),
    '-I', resolve(fixtureRoot, 'cpp/core/resourceabi'),
    '-I', resolve(fixtureRoot, 'dist/cpp_sdk/resourceabi'),
    generatedGlue,
    generatedCoreSkeleton,
    fixtureCoreSource,
    resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
    resolve(repoRoot, 'cpp/runtime/ofsn_context.cpp'),
    fixtureMain,
    '-o', fixtureExecutable,
  ];
  const compile = runReleaseProcess(compiler, compileArgs, {
    cwd: repoRoot,
    stdio: 'pipe',
  });
  assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));

  const run = runReleaseProcess(fixtureExecutable, [], {
    cwd: repoRoot,
    stdio: 'pipe',
  });
  assert.equal(run.status, 0, [run.stdout, run.stderr].filter(Boolean).join('\n'));

  const generatedHeaderText = await readFile(generatedCHeader, 'utf8');
  const authOwnerHeaderText = headerPlans
    .find((plan) => plan.relativeOutputPath.endsWith('owners/FileHandleRef.hpp'))?.text ?? '';
  const plainOwnerHeaderText = headerPlans
    .find((plan) => plan.relativeOutputPath.endsWith('owners/SecondHandle.hpp'))?.text ?? '';
  assert.match(generatedHeaderText, /ofsn_resourceabi_file_handle_ref_destroy_with_auth/);
  assert.match(generatedHeaderText, /ofsn_resourceabi_second_handle_destroy\(/);
  assert.match(authOwnerHeaderText, /ofsn_resourceabi_file_handle_ref_destroy_with_auth\(/);
  assert.match(plainOwnerHeaderText, /ofsn_resourceabi_second_handle_destroy\(/);

  console.log('filesystem C++ SDK two-resource Header-Only compile/link/run fixture: passed');
} finally {
  await rm(fixtureRoot, { recursive: true, force: true });
}
