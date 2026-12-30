#!/usr/bin/env node
// 资源 ABI 对抗 fixture：从 synthetic IDL 生成 C ABI、Core skeleton 与 C++ SDK，随后真实编译、链接并执行。
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../../scripts/generator/lib/template-renderer.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const fixtureRoot = resolve(repoRoot, 'temp/filesystem-resource-abi-cpp-sdk');
const generatedCHeader = resolve(fixtureRoot, 'cpp/c_api/ofsn_resourceabi.h');
const generatedGlue = resolve(fixtureRoot, 'dist/cpp/resourceabi/resourceabi_c_api.cpp');
const generatedCoreSkeleton = resolve(fixtureRoot, 'dist/cpp/resourceabi/resourceabi_impl.cpp');
const generatedSdkHeader = resolve(fixtureRoot, 'dist/cpp_sdk/resourceabi/Filesystem.hpp');
const generatedSdkSource = resolve(fixtureRoot, 'dist/cpp_sdk/resourceabi/Filesystem.cpp');
const fixtureCoreHeader = resolve(fixtureRoot, 'cpp/core/resourceabi/resourceabi_core.h');
const fixtureCoreSource = resolve(fixtureRoot, 'cpp/core/resourceabi/resourceabi_core.cpp');
const fixtureMain = resolve(fixtureRoot, 'fixture_main.cpp');
const fixtureExecutable = resolve(fixtureRoot, 'resource_abi_cpp_sdk_fixture.exe');

const syntheticIdl = {
  encoding: { composite: 'utf8_json' },
  errors: { values: [] },
  idlVersion: '1.0.0',
  module: 'resourceabi',
  namespace: 'ofsl.resourceabi',
  types: {
    FileHandleRef: {
      kind: 'resource',
      lifecycle: { create: 'open', destroy: 'close' },
    },
    SecondHandle: {
      kind: 'resource',
      lifecycle: { create: 'openSecond', destroy: 'closeSecond' },
    },
  },
  services: {
    Filesystem: {
      lifecycle: { create: true, destroy: true },
      functions: {
        open: {
          attributes: { async: false },
          errors: [],
          params: [{ name: 'request', type: { type: 'bytes' } }],
          returns: { type: 'FileHandleRef' },
        },
        close: {
          attributes: { async: false, requires: ['fixture.close'] },
          errors: [],
          params: [{ name: 'handle', type: { type: 'FileHandleRef' } }],
          returns: { type: 'void' },
        },
        openSecond: {
          attributes: { async: false },
          errors: [],
          params: [{ name: 'request', type: { type: 'bytes' } }],
          returns: { type: 'SecondHandle' },
        },
        closeSecond: {
          attributes: { async: false },
          errors: [],
          params: [{ name: 'handle', type: { type: 'SecondHandle' } }],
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

const failures = [];
const context = buildEmitContext({
  idl: syntheticIdl,
  requestedModuleName: 'resourceabi',
  sdkSurface: 'Filesystem',
  sdkTargetIds: ['cpp_sdk'],
  deliveryProfile: 'test_fixture',
}, failures);
assert.deepEqual(failures, [], failures.join('\n'));
assert.equal(context.resourceModels.length, 2);
const authResourceModel = context.resourceModels.find((resource) => resource.name === 'FileHandleRef');
const plainResourceModel = context.resourceModels.find((resource) => resource.name === 'SecondHandle');
assert.equal(authResourceModel?.destroyRequiresAuth, true);
assert.equal(plainResourceModel?.destroyRequiresAuth, false);
assert.notEqual(
  authResourceModel?.destroyAuthorizedCName,
  plainResourceModel?.destroyCName,
);

const rendered = [
  [generatedCHeader, 'generator/templates/c_api/header.ejs'],
  [generatedGlue, 'generator/templates/cpp_core/c_api_glue.ejs'],
  [generatedCoreSkeleton, 'generator/templates/cpp_core/impl.skeleton.ejs'],
  [generatedSdkHeader, 'generator/templates/cpp_sdk/sdk.hpp.ejs'],
  [generatedSdkSource, 'generator/templates/cpp_sdk/sdk.cpp.ejs'],
];
for (const [outputPath, templatePath] of rendered) {
  const templateFailures = [];
  const output = renderTemplate(templatePath, context, templateFailures);
  assert.deepEqual(templateFailures, [], templateFailures.join('\n'));
  await writeFile(outputPath, `${output.trim()}\n`, 'utf8');
}

await writeFile(fixtureCoreHeader, `#ifndef OFSL_RESOURCEABI_FIXTURE_CORE_H
#define OFSL_RESOURCEABI_FIXTURE_CORE_H

#include <cstdint>
#include <set>
#include <stdexcept>
#include <vector>

namespace ofsl::resourceabi {

class ResourceabiCore final {
public:
  static inline std::uint32_t authCloseCalls = 0;
  static inline std::uint32_t plainCloseCalls = 0;

  std::uint64_t open(const std::vector<std::uint8_t>& request);
  void close(std::uint64_t handle);
  std::uint64_t openSecond(const std::vector<std::uint8_t>& request);
  void closeSecond(std::uint64_t handle);

private:
  std::uint64_t nextHandle_ = 1;
  std::set<std::uint64_t> openHandles_;
};

} // namespace ofsl::resourceabi

#endif
`, 'utf8');

await writeFile(fixtureCoreSource, `#include "resourceabi_core.h"

namespace ofsl::resourceabi {

std::uint64_t ResourceabiCore::open(const std::vector<std::uint8_t>& request) {
  if (request.empty()) throw std::invalid_argument("open request must not be empty");
  const auto handle = nextHandle_++;
  openHandles_.insert(handle);
  return handle;
}

void ResourceabiCore::close(const std::uint64_t handle) {
  if (openHandles_.erase(handle) != 1) throw std::invalid_argument("duplicate auth close");
  ++authCloseCalls;
}

std::uint64_t ResourceabiCore::openSecond(const std::vector<std::uint8_t>& request) {
  if (request.empty()) throw std::invalid_argument("second request must not be empty");
  const auto handle = nextHandle_++;
  openHandles_.insert(handle);
  return handle;
}

void ResourceabiCore::closeSecond(const std::uint64_t handle) {
  if (openHandles_.erase(handle) != 1) throw std::invalid_argument("duplicate plain close");
  ++plainCloseCalls;
}

} // namespace ofsl::resourceabi
`, 'utf8');

await writeFile(fixtureMain, `#include "Filesystem.hpp"
#include "resourceabi_core.h"

#include <array>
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

void assertResourceLifecycles(const ofsn_context_t* auth) {
  ofsl::resourceabi::Filesystem filesystem(auth);

  auto authResource = filesystem.open(std::array<std::uint8_t, 1>{1});
  filesystem.close(authResource);
  assert(ofsl::resourceabi::ResourceabiCore::authCloseCalls == 1);
  assert(authResource.destroy() == OFSN_OK);
  assert(ofsl::resourceabi::ResourceabiCore::authCloseCalls == 1);

  auto plainResource = filesystem.openSecond(std::array<std::uint8_t, 1>{2});
  filesystem.closeSecond(plainResource);
  assert(ofsl::resourceabi::ResourceabiCore::plainCloseCalls == 1);
  assert(plainResource.destroy() == OFSN_OK);
  assert(ofsl::resourceabi::ResourceabiCore::plainCloseCalls == 1);
}

void assertOwnerBeforeResource(const ofsn_context_t* auth) {
  ofsl::resourceabi::FileHandleRef authResource;
  ofsl::resourceabi::SecondHandle plainResource;
  {
    ofsl::resourceabi::Filesystem filesystem(auth);
    authResource = filesystem.open(std::array<std::uint8_t, 1>{3});
    plainResource = filesystem.openSecond(std::array<std::uint8_t, 1>{4});
  }

  // owner 先销毁后，Core 已统一回收；resource wrapper 重复 destroy 必须本地幂等且不再下穿。
  assert(ofsl::resourceabi::ResourceabiCore::authCloseCalls == 2);
  assert(ofsl::resourceabi::ResourceabiCore::plainCloseCalls == 2);
  assert(authResource.destroy() == OFSN_OK);
  assert(plainResource.destroy() == OFSN_OK);
  assert(authResource.destroy() == OFSN_OK);
  assert(plainResource.destroy() == OFSN_OK);
  assert(ofsl::resourceabi::ResourceabiCore::authCloseCalls == 2);
  assert(ofsl::resourceabi::ResourceabiCore::plainCloseCalls == 2);
}

} // namespace

int main() {
  auto* auth = createAuthContext();
  assertResourceLifecycles(auth);
  assertOwnerBeforeResource(auth);
  assert(ofsl::resourceabi::ResourceabiCore::authCloseCalls == 2);
  assert(ofsl::resourceabi::ResourceabiCore::plainCloseCalls == 2);
  assert(ofsn_context_destroy(auth) == OFSN_OK);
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
  generatedSdkSource,
  resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
  resolve(repoRoot, 'cpp/runtime/ofsn_context.cpp'),
  fixtureMain,
  '-o', fixtureExecutable,
];
const compile = spawnSync(compiler, compileArgs, {
  cwd: repoRoot,
  encoding: 'utf8',
  shell: false,
  stdio: 'pipe',
});
assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));

const run = spawnSync(fixtureExecutable, [], {
  cwd: repoRoot,
  encoding: 'utf8',
  shell: false,
  stdio: 'pipe',
});
assert.equal(run.status, 0, [run.stdout, run.stderr].filter(Boolean).join('\n'));

const generatedHeaderText = await readFile(generatedCHeader, 'utf8');
const generatedSdkText = await readFile(generatedSdkSource, 'utf8');
assert.match(generatedHeaderText, /ofsn_resourceabi_file_handle_ref_destroy_with_auth/);
assert.match(generatedHeaderText, /ofsn_resourceabi_second_handle_destroy\(/);
assert.match(generatedSdkText, /ofsn_resourceabi_file_handle_ref_destroy_with_auth\(owner_, state_->auth, handle_\)/);
assert.match(generatedSdkText, /ofsn_resourceabi_second_handle_destroy\(owner_, handle_\)/);

console.log('filesystem C++ SDK two-resource compile/link/run fixture: passed');
