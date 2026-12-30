// Plan 0025 RED：资源生命周期必须完整投影所有允许的 create 入参形状。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import ts from 'typescript';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const targets = ['ts', 'cpp_sdk'];
const createShapes = [
  { name: 'empty', params: [], coreParams: [] },
  { name: 'string', params: [input('name', 'string')], coreParams: ['name_input'] },
  { name: 'bytes', params: [input('payload', 'bytes')], coreParams: ['payload_input'] },
  { name: 'scalar', params: [input('limit', 'uint32')], coreParams: ['limit'] },
  { name: 'resource', params: [input('parent', 'ParentSession')], coreParams: ['*parent->payload'] },
  {
    name: 'mixed',
    params: [input('name', 'string'), input('payload', 'bytes'), input('limit', 'uint32')],
    coreParams: ['name_input', 'payload_input', 'limit'],
  },
];

for (const shape of createShapes) {
  for (const authorized of [false, true]) {
    const label = `${shape.name}/${authorized ? 'requires' : 'ordinary'}`;
    test(`resource create ${label} 必须保留 C ABI 参数顺序，并将全部参数交给 Core`, () => {
      const { context, failures } = buildContext(createLifecycleMatrixIdl());
      assert.deepEqual(failures, []);
      const fn = findFunction(context, createFunctionName(shape.name, authorized));
      const destroy = findFunction(context, `destroy${resourceName(shape.name, authorized)}`);
      const resource = resourceName(shape.name, authorized);
      const expectedPrototype = [
        ...(authorized ? ['const ofsn_context_t* context'] : []),
        'ofsn_lifecyclefixture_t* ctx',
        ...shape.params.flatMap((param) => expectedCDecls(param)),
        `ofsn_lifecyclefixture_${snake(resource)}_t** out_handle`,
      ];
      assert.deepEqual(fn.cAbi.prototypeParams, expectedPrototype);
      assert.equal(fn.cAbi.requiresAuth, authorized);
      assert.equal(fn.cAbi.cName, `ofsn_lifecyclefixture_${snake(resource)}_create`);
      assert.match(fn.cAbi.prototype, new RegExp(`\\b${escapeRegex(fn.cAbi.cName)}\\(`));
      assert.doesNotMatch(fn.cAbi.prototype, /_with_auth\b/);
      assert.equal(destroy.cAbi.requiresAuth, false, '清理型 destroy 必须无条件执行且不接收 context');
      assert.equal(destroy.cAbi.prototypeParams.some((param) => param === 'const ofsn_context_t* context'), false);
      assert.doesNotMatch(destroy.cAbi.prototype, /_with_auth\b/);
      assert.match(
        fn.cAbi.glueBody,
        new RegExp(`ctx->core\\.${fn.name}\\(${shape.coreParams.map(escapeRegex).join('\\s*,\\s*')}\\)`),
        `${label} 的 Core 调用不得只保留首个 buffer 参数`,
      );
    });
  }
}

test('resource lifecycle C glue 与严格 Core stub 必须真实编译，以证明参数类型和顺序', (t) => {
  const compiler = findCompiler();
  if (!compiler) return t.skip('本机无可用 C++ 编译器');
  const { context, failures } = buildContext(createLifecycleMatrixIdl());
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  assert.deepEqual(failures, []);
  withTempDir('resource-lifecycle-glue-', (tempDir) => {
    const sourceDir = resolve(tempDir, 'dist/cpp/lifecyclefixture');
    const coreDir = resolve(tempDir, 'cpp/core/lifecyclefixture');
    mkdirSync(sourceDir, { recursive: true });
    mkdirSync(coreDir, { recursive: true });
    writeFileSync(resolve(sourceDir, 'ofsn_lifecyclefixture.h'), `${header.trim()}\n`, 'utf8');
    writeFileSync(resolve(sourceDir, 'lifecyclefixture_c_api.cpp'), `${glue.trim()}\n`, 'utf8');
    writeFileSync(resolve(coreDir, 'lifecyclefixture_core.h'), coreStubSource(), 'utf8');
    const result = spawnSync(compiler, [
      '-std=c++20', '-fsyntax-only', '-Wall', '-Wextra', '-Werror',
      '-I', sourceDir, '-I', resolve(repoRoot, 'cpp/c_api'), '-I', resolve(repoRoot, 'cpp/runtime'),
      resolve(sourceDir, 'lifecyclefixture_c_api.cpp'),
    ], { cwd: tempDir, encoding: 'utf8', shell: false });
    assert.equal(result.status, 0, commandFailure(result));
  });
});

test('resource lifecycle 辅助类型必须限制在当前翻译单元，避免跨模块同名 ODR 冲突', () => {
  const { context, failures } = buildContext(createLifecycleMatrixIdl());
  assert.deepEqual(failures, []);
  assert.match(
    context.resourceCppGlueStructs,
    /namespace \{\s*\/\/ 生命周期辅助类型仅在当前 C\+\+ 翻译单元内可见，避免不同模块的同名 helper 发生 ODR 冲突。\s*enum class resource_envelope_state/s,
  );
  assert.match(context.resourceCppGlueStructs, /resource_operation_guard[\s\S]*\n\};\s*\n\}/);
});

test('零参数 resource create 的 active targets 必须通过真实语法门禁', () => {
  const { context, failures } = buildContext(createLifecycleMatrixIdl());
  const source = (path) => renderTemplate(path, context, failures);
  const tsSdk = source('generator/templates/ts_sdk/sdk.ejs');
  const cppBody = findFunction(context, 'createEmptySession').cAbi.sdk.cppBody;
  assert.deepEqual(failures, []);

  for (const [target, text] of Object.entries({ ts: tsSdk, cpp_sdk: cppBody })) {
    assert.doesNotMatch(text, /not supported|NotImplemented|LogicException/i, `${target} 不得为零参数 create 生成 fallback`);
  }
  assert.equal(ts.transpileModule(tsSdk, { compilerOptions: { module: ts.ModuleKind.ES2022 } }).diagnostics?.length ?? 0, 0);
});

function buildContext(idl) {
  const failures = [];
  const context = buildEmitContext({
    idl, requestedModuleName: 'lifecyclefixture', sdkSurface: 'LifecycleFixture',
    sdkTargetIds: targets, coreBinding: 'generated_core_anchor', deliveryProfile: 'test_fixture',
  }, failures);
  return { context, failures };
}

function createLifecycleMatrixIdl() {
  const functions = {
    createParentSession: fn([], { type: 'ParentSession' }),
    destroyParentSession: fn([input('parent', 'ParentSession')]),
  };
  const types = {
    ParentSession: { kind: 'resource', lifecycle: { create: 'createParentSession', destroy: 'destroyParentSession' } },
  };
  for (const shape of createShapes) {
    for (const authorized of [false, true]) {
      const resource = resourceName(shape.name, authorized);
      const create = createFunctionName(shape.name, authorized);
      const destroy = `destroy${resource}`;
      functions[create] = fn(shape.params, { type: resource }, authorized ? ['lifecycle.create'] : []);
      functions[destroy] = fn([input('handle', resource)], { type: 'void' }, []);
      types[resource] = { kind: 'resource', lifecycle: { create, destroy } };
    }
  }
  return toV2LifecycleIdl({
    encoding: { composite: 'utf8_json' }, errors: { values: [] }, idlVersion: '2.0.0',
    module: 'lifecyclefixture', namespace: 'ofsl.lifecyclefixture', types,
    services: { LifecycleFixture: { lifecycle: { create: true, destroy: true }, functions } },
  });
}

function coreStubSource() {
  const declarations = ['  std::uint64_t createParentSession();', '  void destroyParentSession(std::uint64_t);'];
  for (const shape of createShapes) {
    for (const authorized of [false, true]) {
      const name = createFunctionName(shape.name, authorized);
      declarations.push(`  std::uint64_t ${name}(${coreSignature(shape)});`);
      declarations.push(`  void destroy${resourceName(shape.name, authorized)}(std::uint64_t);`);
    }
  }
  return `#pragma once
#include <cstdint>
#include <string>
#include <vector>

namespace ofsl::lifecyclefixture {
class LifecyclefixtureCore {
public:
${declarations.join('\n')}
};
} // namespace ofsl::lifecyclefixture
`;
}

function coreSignature(shape) {
  const typesByName = {
    empty: [],
    string: ['const std::string&'],
    bytes: ['const std::vector<std::uint8_t>&'],
    scalar: ['std::uint32_t'],
    resource: ['std::uint64_t'],
    mixed: ['const std::string&', 'const std::vector<std::uint8_t>&', 'std::uint32_t'],
  };
  return typesByName[shape.name].join(', ');
}

function expectedCDecls(param) {
  const name = param.name;
  if (param.type.type === 'string') return [`const char* ${name}`, `uint64_t ${name}_len`];
  if (param.type.type === 'bytes') return [`const uint8_t* ${name}`, `uint64_t ${name}_len`];
  if (param.type.type === 'uint32') return [`uint32_t ${name}`];
  return [`ofsn_lifecyclefixture_${snake(param.type.type)}_t* ${name}`];
}

function findFunction(context, name) {
  const fn = context.functions.find((item) => item.name === name);
  assert.ok(fn, `缺少 Generator function model: ${name}`);
  return fn;
}

function createFunctionName(shape, authorized) { return `create${resourceName(shape, authorized)}`; }
function resourceName(shape, authorized) { return `${pascal(shape)}Session${authorized ? 'Authorized' : ''}`; }
function fn(params, returns = { type: 'void' }, requires = []) {
  return { params, returns, errors: [], attributes: { async: false, requires } };
}
function input(name, type) { return { name, type: { type } }; }
function pascal(value) { return String(value).replace(/(^|_)([a-z0-9])/g, (_, _p, char) => char.toUpperCase()); }
function snake(value) { return String(value).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase(); }

function toV2LifecycleIdl(idl) {
  const moduleName = idl.module;
  const serviceName = Object.keys(idl.services)[0];
  const types = Object.fromEntries(Object.entries(idl.types).map(([name, definition]) => [name, {
    ...definition,
    action: 'move',
    exposure: 'portable_api',
    publicOwner: `${moduleName}.${name}`,
    resourceCapability: 'linearized',
    threadSafe: true,
  }]));
  const functions = Object.fromEntries(Object.entries(idl.services[serviceName].functions).map(([name, definition]) => {
    const [resourceName, resourceType] = Object.entries(types).find(([, type]) => (
      type.kind === 'resource' && (type.lifecycle?.create === name || type.lifecycle?.destroy === name)
    )) ?? [];
    const isCreate = resourceType?.lifecycle?.create === name;
    const isDestroy = resourceType?.lifecycle?.destroy === name;
    const returnedResource = Object.entries(types).find(([typeName, type]) => (
      type.kind === 'resource' && definition.returns?.type === typeName
    ));
    const [resultResourceName] = returnedResource ?? [];
    const resourceInputs = definition.params
      .filter((param) => types[param.type?.type]?.kind === 'resource')
      .map((param) => param.name);
    const subject = isCreate || isDestroy ? snake(resourceName) : snake(name);
    const verb = isCreate ? 'create' : isDestroy ? 'destroy' : 'execute';
    return [name, {
      ...definition,
      action: 'move', exposure: 'portable_api',
      publicOwner: resourceType?.publicOwner ?? returnedResource?.[1].publicOwner ?? `${moduleName}.${serviceName}`,
      publicSubject: subject,
      publicVerb: verb,
      publicMethod: isDestroy ? 'dispose' : name,
      cSymbol: `ofsn_${subject}_${verb}`,
      generatedCoreAnchor: `ofsl::${moduleName}::${name}`,
      ...(resultResourceName ? {
        resource_result: resourceInputs.length > 0
          ? { relation: 'dependent', dependencies: resourceInputs }
          : { relation: 'independent', dependencies: [] },
      } : {}),
    }];
  }));
  return {
    ...idl,
    idlVersion: '2.0.0',
    types,
    services: { ...idl.services, [serviceName]: { ...idl.services[serviceName], functions } },
  };
}
function escapeRegex(value) { return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function findCompiler() {
  for (const command of ['clang++', 'g++', 'c++']) {
    const probe = spawnSync(command, ['--version'], { encoding: 'utf8', shell: false });
    if (!probe.error && probe.status === 0) return command;
  }
  return null;
}

function writeSources(directory, sources) {
  mkdirSync(directory, { recursive: true });
  return Object.entries(sources).map(([name, text]) => {
    const path = resolve(directory, name);
    writeFileSync(path, `${text.trim()}\n`, 'utf8');
    return path;
  });
}

function withTempDir(prefix, action) {
  const parent = resolve(repoRoot, 'temp');
  mkdirSync(parent, { recursive: true });
  const tempDir = mkdtempSync(join(parent, prefix));
  try { action(tempDir); } finally { rmSync(tempDir, { recursive: true, force: true }); }
}

function commandFailure(result) {
  return [result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n');
}

test('RFC-0015 C ABI runtime 必须在 owner 存活期内执行依赖 BUSY、失败重试与跨类型逆序回收', (t) => {
  const compiler = findCompiler();
  if (!compiler) return t.skip('本机无可用 C++ 编译器');
  const { context, failures } = buildOwnerLifetimeContext();
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  assert.deepEqual(failures, []);

  withTempDir('resource-owner-lifetime-red-', (tempDir) => {
    const sourceDir = resolve(tempDir, 'dist/cpp/ownerlifetimefixture');
    const coreDir = resolve(tempDir, 'cpp/core/ownerlifetimefixture');
    mkdirSync(sourceDir, { recursive: true });
    mkdirSync(coreDir, { recursive: true });
    writeFileSync(resolve(sourceDir, 'ofsn_ownerlifetimefixture.h'), `${header.trim()}\n`, 'utf8');
    writeFileSync(resolve(sourceDir, 'ownerlifetimefixture_c_api.cpp'), `${glue.trim()}\n`, 'utf8');
    writeFileSync(resolve(coreDir, 'ownerlifetimefixture_core.h'), ownerLifetimeCoreStubSource(), 'utf8');
    const runnerPath = resolve(tempDir, 'owner_lifetime_runner.cpp');
    const executable = resolve(tempDir, process.platform === 'win32' ? 'owner_lifetime_runner.exe' : 'owner_lifetime_runner');
    writeFileSync(runnerPath, ownerLifetimeRunnerSource(), 'utf8');
    const compile = spawnSync(compiler, [
      '-std=c++20', '-Wall', '-Wextra', '-Werror',
      '-I', sourceDir, '-I', resolve(repoRoot, 'cpp/c_api'), '-I', resolve(repoRoot, 'cpp/runtime'),
      '-o', executable, runnerPath,
    ], { cwd: tempDir, encoding: 'utf8', shell: false });
    assert.equal(compile.status, 0, commandFailure(compile));
    const runtime = spawnSync(executable, [], { cwd: tempDir, encoding: 'utf8', shell: false });
    assert.equal(runtime.status, 0, commandFailure(runtime));
  });
});

test('RFC-0015 生成的 C++ glue 必须使用唯一跨类型 registry/envelope，禁止 active+tombstone 双链与 orphan wrapper', () => {
  const { context, failures } = buildOwnerLifetimeContext();
  assert.deepEqual(failures, []);
  const generated = [
    context.resourceCppGlueStructs,
    context.resourceCppGlueRegistryMembers,
    context.resourceDestroyCleanup,
  ].join('\n');

  assert.match(generated, /resource_(?:registry|envelope)/, 'context 必须显式持有唯一跨类型 registry/envelope');
  assert.doesNotMatch(generated, /(?:parent|child|leaf)_session_resource_head/, 'active resource 不得再按类型拆分 registry');
  assert.doesNotMatch(generated, /_resource_tombstone_head/, 'tombstone 必须是 envelope 状态，不得形成第二条 per-type 链');
  assert.doesNotMatch(generated, /orphan tombstone/i, 'owner destroy 不得保留 owner 外 orphan wrapper');
});

test('资源 owner destroy 必须在释放 ctx 前显式解锁 registry mutex', () => {
  const { context, failures } = buildOwnerLifetimeContext();
  assert.deepEqual(failures, []);
  assert.match(
    context.resourceDestroyCleanup,
    /resource_cleanup_lock\.unlock\(\);\s*$/,
    'delete ctx 前必须结束仍引用 ctx 内 mutex 的 unique_lock 生命周期',
  );
});

test('RFC-0015 transactional create 在首次后置分配失败且 rollback close 失败后必须由 owner 有界回收', (t) => {
  const compiler = findCompiler();
  if (!compiler) return t.skip('本机无可用 C++ 编译器');
  const { context, failures } = buildOwnerLifetimeContext();
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  assert.deepEqual(failures, []);

  withTempDir('resource-transactional-create-red-', (tempDir) => {
    const sourceDir = resolve(tempDir, 'dist/cpp/ownerlifetimefixture');
    const coreDir = resolve(tempDir, 'cpp/core/ownerlifetimefixture');
    mkdirSync(sourceDir, { recursive: true });
    mkdirSync(coreDir, { recursive: true });
    writeFileSync(resolve(sourceDir, 'ofsn_ownerlifetimefixture.h'), `${header.trim()}\n`, 'utf8');
    writeFileSync(resolve(sourceDir, 'ownerlifetimefixture_c_api.cpp'), `${glue.trim()}\n`, 'utf8');
    writeFileSync(resolve(coreDir, 'ownerlifetimefixture_core.h'), transactionalCreateCoreStubSource(), 'utf8');
    const runnerPath = resolve(tempDir, 'transactional_create_runner.cpp');
    const executable = resolve(tempDir, process.platform === 'win32' ? 'transactional_create_runner.exe' : 'transactional_create_runner');
    writeFileSync(runnerPath, transactionalCreateRunnerSource(), 'utf8');
    const compile = spawnSync(compiler, [
      '-std=c++20', '-Wall', '-Wextra', '-Werror',
      '-I', sourceDir, '-I', resolve(repoRoot, 'cpp/c_api'), '-I', resolve(repoRoot, 'cpp/runtime'),
      '-o', executable, runnerPath,
    ], { cwd: tempDir, encoding: 'utf8', shell: false });
    assert.equal(compile.status, 0, commandFailure(compile));
    const runtime = spawnSync(executable, [], { cwd: tempDir, encoding: 'utf8', shell: false });
    assert.equal(runtime.status, 0, commandFailure(runtime));
  });
});

function createOwnerLifetimeIdl() {
  const functions = {
    createParentSession: fn([], { type: 'ParentSession' }),
    destroyParentSession: fn([input('parent', 'ParentSession')]),
    createChildSession: fn([input('parent', 'ParentSession')], { type: 'ChildSession' }),
    destroyChildSession: fn([input('child', 'ChildSession')]),
    createLeafSession: fn([input('parent', 'ParentSession')], { type: 'LeafSession' }),
    destroyLeafSession: fn([input('leaf', 'LeafSession')]),
  };
  return toV2LifecycleIdl({
    encoding: { composite: 'utf8_json' }, errors: { values: [] }, idlVersion: '2.0.0',
    module: 'ownerlifetimefixture', namespace: 'ofsl.ownerlifetimefixture',
    types: {
      ParentSession: { kind: 'resource', lifecycle: { create: 'createParentSession', destroy: 'destroyParentSession' } },
      ChildSession: { kind: 'resource', lifecycle: { create: 'createChildSession', destroy: 'destroyChildSession' } },
      LeafSession: { kind: 'resource', lifecycle: { create: 'createLeafSession', destroy: 'destroyLeafSession' } },
    },
    services: { OwnerLifetimeFixture: { lifecycle: { create: true, destroy: true }, functions } },
  });
}

function buildOwnerLifetimeContext() {
  const failures = [];
  const context = buildEmitContext({
    idl: createOwnerLifetimeIdl(), requestedModuleName: 'ownerlifetimefixture', sdkSurface: 'OwnerLifetimeFixture',
    sdkTargetIds: targets, coreBinding: 'generated_core_anchor', deliveryProfile: 'test_fixture',
  }, failures);
  return { context, failures };
}

function ownerLifetimeCoreStubSource() {
  return `#pragma once
#include <array>
#include <cstddef>
#include <cstdint>
#include <stdexcept>

namespace ofsl::ownerlifetimefixture {
class OwnerlifetimefixtureCore {
public:
  inline static std::uint64_t next_token = 1;
  inline static char fail_target = '\\0';
  inline static std::array<char, 32> destroy_order{};
  inline static std::size_t destroy_count = 0;

  static void reset() {
    next_token = 1;
    fail_target = '\\0';
    destroy_order.fill('\\0');
    destroy_count = 0;
  }

  std::uint64_t createParentSession() { return next_token++; }
  std::uint64_t createChildSession(std::uint64_t) { return next_token++; }
  std::uint64_t createLeafSession(std::uint64_t) { return next_token++; }

  void destroyParentSession(std::uint64_t) { destroy('P'); }
  void destroyChildSession(std::uint64_t) { destroy('C'); }
  void destroyLeafSession(std::uint64_t) { destroy('L'); }

private:
  static void destroy(char target) {
    destroy_order.at(destroy_count++) = target;
    if (fail_target == target) throw std::runtime_error("injected close failure");
  }
};
} // namespace ofsl::ownerlifetimefixture
`;
}

function ownerLifetimeRunnerSource() {
  return `#include <cstddef>
#include <cstdio>
#include <cstdlib>
#include <new>

static std::size_t allocation_count = 0;
static std::size_t free_count = 0;

void* operator new(std::size_t size) {
  void* memory = std::malloc(size == 0 ? 1 : size);
  if (memory == nullptr) throw std::bad_alloc();
  ++allocation_count;
  return memory;
}

void operator delete(void* memory) noexcept {
  if (memory != nullptr) ++free_count;
  std::free(memory);
}

void operator delete(void* memory, std::size_t) noexcept { operator delete(memory); }

#include "dist/cpp/ownerlifetimefixture/ownerlifetimefixture_c_api.cpp"

using Core = ofsl::ownerlifetimefixture::OwnerlifetimefixtureCore;

#define CHECK(expression) do { \\
  if (!(expression)) { \\
    std::fprintf(stderr, "CHECK failed: %s\\n", #expression); \\
    return __LINE__; \\
  } \\
} while (false)

int main() {
  Core::reset();

  // 0 resource：context 必须可直接终止且无残留分配。
  const auto initial_live_allocations = allocation_count - free_count;
  ofsn_ownerlifetimefixture_t* empty = nullptr;
  CHECK(ofsn_ownerlifetimefixture_create(&empty) == OFSN_OK);
  CHECK(ofsn_ownerlifetimefixture_destroy(empty) == OFSN_OK);
  CHECK(allocation_count - free_count == initial_live_allocations);

  // 1 resource：wrong owner 与重复 resource-first close 统一返回 -4。
  ofsn_ownerlifetimefixture_t* owner = nullptr;
  ofsn_ownerlifetimefixture_t* other_owner = nullptr;
  ofsn_ownerlifetimefixture_parent_session_t* parent = nullptr;
  ofsn_ownerlifetimefixture_child_session_t* child = nullptr;
  CHECK(ofsn_ownerlifetimefixture_create(&owner) == OFSN_OK);
  CHECK(ofsn_ownerlifetimefixture_create(&other_owner) == OFSN_OK);
  CHECK(ofsn_ownerlifetimefixture_parent_session_create(owner, &parent) == OFSN_OK);
  CHECK(ofsn_ownerlifetimefixture_child_session_create(other_owner, parent, &child) == OFSN_ERR_NOT_INITIALIZED);
  CHECK(ofsn_ownerlifetimefixture_parent_session_destroy(other_owner, parent) == OFSN_ERR_NOT_INITIALIZED);
  CHECK(ofsn_ownerlifetimefixture_child_session_create(owner, parent, &child) == OFSN_OK);

  // 失败 close 必须保持 live，供同一 owner 重试；parent 有 live dependent 时必须 BUSY。
  Core::fail_target = 'C';
  CHECK(ofsn_ownerlifetimefixture_child_session_destroy(owner, child) == OFSN_ERR_INTERNAL);
  CHECK(ofsn_ownerlifetimefixture_parent_session_destroy(owner, parent) == OFSN_ERR_BUSY);
  Core::fail_target = '\\0';
  CHECK(ofsn_ownerlifetimefixture_child_session_destroy(owner, child) == OFSN_OK);
  CHECK(ofsn_ownerlifetimefixture_child_session_destroy(owner, child) == OFSN_ERR_NOT_INITIALIZED);
  CHECK(ofsn_ownerlifetimefixture_parent_session_destroy(owner, parent) == OFSN_OK);
  CHECK(ofsn_ownerlifetimefixture_parent_session_destroy(owner, parent) == OFSN_ERR_NOT_INITIALIZED);
  CHECK(ofsn_ownerlifetimefixture_child_session_create(owner, parent, &child) == OFSN_ERR_NOT_INITIALIZED);

  // 地址 churn：旧 wrapper 仍在同 owner tombstone 窗口，新对象不得被误判为旧对象。
  ofsn_ownerlifetimefixture_parent_session_t* replacement = nullptr;
  CHECK(ofsn_ownerlifetimefixture_parent_session_create(owner, &replacement) == OFSN_OK);
  CHECK(replacement != parent);
  CHECK(ofsn_ownerlifetimefixture_parent_session_destroy(owner, replacement) == OFSN_OK);
  CHECK(ofsn_ownerlifetimefixture_destroy(other_owner) == OFSN_OK);
  CHECK(ofsn_ownerlifetimefixture_destroy(owner) == OFSN_OK);

  // N resource：P→L→C 的跨类型成功创建序必须在 owner close 时按 C→L→P 清理。
  const auto before_cleanup_allocations = allocation_count - free_count;
  ofsn_ownerlifetimefixture_t* cleanup_owner = nullptr;
  ofsn_ownerlifetimefixture_parent_session_t* cleanup_parent = nullptr;
  ofsn_ownerlifetimefixture_leaf_session_t* cleanup_leaf = nullptr;
  ofsn_ownerlifetimefixture_child_session_t* cleanup_child = nullptr;
  Core::reset();
  CHECK(ofsn_ownerlifetimefixture_create(&cleanup_owner) == OFSN_OK);
  CHECK(ofsn_ownerlifetimefixture_parent_session_create(cleanup_owner, &cleanup_parent) == OFSN_OK);
  CHECK(ofsn_ownerlifetimefixture_leaf_session_create(cleanup_owner, cleanup_parent, &cleanup_leaf) == OFSN_OK);
  CHECK(ofsn_ownerlifetimefixture_child_session_create(cleanup_owner, cleanup_parent, &cleanup_child) == OFSN_OK);
  Core::fail_target = 'L';
  CHECK(ofsn_ownerlifetimefixture_destroy(cleanup_owner) == OFSN_ERR_INTERNAL);
  CHECK(Core::destroy_count == 3);
  CHECK(Core::destroy_order[0] == 'C' && Core::destroy_order[1] == 'L' && Core::destroy_order[2] == 'P');
  CHECK(allocation_count - free_count == before_cleanup_allocations);

  // RFC-0015 禁止 owner destroy 后再把 raw context/resource 传入 C ABI。
  return 0;
}
`;
}

function transactionalCreateCoreStubSource() {
  return `#pragma once
#include <cstdint>
#include <stdexcept>

namespace ofsl::ownerlifetimefixture {
void arm_first_post_create_allocation_failure() noexcept;

class OwnerlifetimefixtureCore {
public:
  inline static std::uint64_t next_token = 1;
  inline static std::size_t create_count = 0;
  inline static std::size_t close_attempts = 0;
  inline static std::size_t live_tokens = 0;
  inline static bool fail_next_parent_close = true;

  static void reset() {
    next_token = 1;
    create_count = 0;
    close_attempts = 0;
    live_tokens = 0;
    fail_next_parent_close = true;
  }

  std::uint64_t createParentSession() {
    ++create_count;
    ++live_tokens;
    arm_first_post_create_allocation_failure();
    return next_token++;
  }

  std::uint64_t createChildSession(std::uint64_t) { ++live_tokens; return next_token++; }
  std::uint64_t createLeafSession(std::uint64_t) { ++live_tokens; return next_token++; }

  void destroyParentSession(std::uint64_t) {
    ++close_attempts;
    if (fail_next_parent_close) {
      fail_next_parent_close = false;
      throw std::runtime_error("injected rollback close failure");
    }
    --live_tokens;
  }

  void destroyChildSession(std::uint64_t) { ++close_attempts; --live_tokens; }
  void destroyLeafSession(std::uint64_t) { ++close_attempts; --live_tokens; }
};
} // namespace ofsl::ownerlifetimefixture
`;
}

function transactionalCreateRunnerSource() {
  return `#include <cstddef>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <new>

static std::size_t allocation_attempts = 0;
static std::size_t successful_allocations = 0;
static std::size_t frees = 0;
static std::size_t failed_allocations = 0;
static std::size_t fail_at_attempt = std::numeric_limits<std::size_t>::max();

void* operator new(std::size_t size) {
  ++allocation_attempts;
  if (allocation_attempts == fail_at_attempt) {
    fail_at_attempt = std::numeric_limits<std::size_t>::max();
    ++failed_allocations;
    throw std::bad_alloc();
  }
  void* memory = std::malloc(size == 0 ? 1 : size);
  if (memory == nullptr) throw std::bad_alloc();
  ++successful_allocations;
  return memory;
}

void operator delete(void* memory) noexcept {
  if (memory != nullptr) ++frees;
  std::free(memory);
}

void operator delete(void* memory, std::size_t) noexcept { operator delete(memory); }

namespace ofsl::ownerlifetimefixture {
void arm_first_post_create_allocation_failure() noexcept {
  fail_at_attempt = allocation_attempts + 1;
}
} // namespace ofsl::ownerlifetimefixture

#include "dist/cpp/ownerlifetimefixture/ownerlifetimefixture_c_api.cpp"

using Core = ofsl::ownerlifetimefixture::OwnerlifetimefixtureCore;

#define CHECK(expression) do { \\
  if (!(expression)) { \\
    std::fprintf(stderr, "CHECK failed: %s\\n", #expression); \\
    return __LINE__; \\
  } \\
} while (false)

int main() {
  Core::reset();
  const auto initial_live_allocations = successful_allocations - frees;
  ofsn_ownerlifetimefixture_t* owner = nullptr;
  ofsn_ownerlifetimefixture_parent_session_t* parent = nullptr;
  CHECK(ofsn_ownerlifetimefixture_create(&owner) == OFSN_OK);

  // WHY：Core token 已创建后，首个 glue 分配失败；rollback close 再失败时 token 仍必须归 owner 管理。
  CHECK(ofsn_ownerlifetimefixture_parent_session_create(owner, &parent) == OFSN_ERR_RESOURCE_EXHAUSTED);
  CHECK(parent == nullptr);
  CHECK(failed_allocations == 1);
  CHECK(Core::create_count == 1);
  CHECK(Core::close_attempts == 1);
  CHECK(Core::live_tokens == 1);

  const auto owner_status = ofsn_ownerlifetimefixture_destroy(owner);
  CHECK(owner_status == OFSN_OK);
  CHECK(Core::close_attempts == 2);
  CHECK(Core::live_tokens == 0);
  CHECK(successful_allocations - frees == initial_live_allocations);

  // RFC-0015 禁止 owner destroy 后再把 raw owner/resource 传入 C ABI。
  return 0;
}
`;
}
