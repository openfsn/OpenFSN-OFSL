import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { materializeNativeCmakeArtifacts, readNativeCmakeArtifacts, quoteNativeCmdArg } from '../../scripts/native/build-module-native.mjs';
import { loadNativeLibraryFacts, loadNativeLibraryPlan } from '../../scripts/native/native-library-plan.mjs';

const root = resolve(import.meta.dirname, '../..');
const parent = resolve(root, 'temp/p42-resume-native-private-baselines-20261017');
const readJson = (path) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));

test('私有对象 target 在物理库及 consumer 名称预检中保留', () => {
  const config = readJson('openfsn.package.json');
  const modulesRegistry = readJson('ofsl/registry/modules.json');
  const supportPackages = Object.fromEntries(['runtime', 'consumer-kit'].map((name) => [name, readJson(`packages/ofsl-${name}/package.json`)]));
  const nativeFacts = loadNativeLibraryFacts({ rootDir: root, config, modulesRegistry, moduleNames: ['numeric'] });
  for (const unit of ['crypto_primitives', 'numeric', 'memory_buffer', 'network_tcp']) {
    assert.ok(nativeFacts.reservedTargets.some((item) => item.target === `ofsl_${unit}_native_objects`));
  }
  config.extensions['openfsn.ofsl'].options.native = {
    defaultLinkage: 'shared', libraryGroups: [{ id: 'crypto_primitives_native_objects', packages: ['unit:numeric'] }],
  };
  assert.throws(() => loadNativeLibraryPlan({ rootDir: root, config, modulesRegistry, supportPackages, nativeFacts, moduleNames: ['numeric'] }),
    /OFSL_NATIVE_TARGET_CONFLICT/u);
  for (const unit of ['numeric', 'memory_buffer']) {
    config.extensions['openfsn.ofsl'].options.native.libraryGroups[0].id = `${unit}_native_objects`;
    assert.throws(() => loadNativeLibraryPlan({ rootDir: root, config, modulesRegistry, supportPackages, nativeFacts, moduleNames: ['numeric'] }),
      /OFSL_NATIVE_TARGET_CONFLICT/u);
  }
  config.extensions['openfsn.ofsl'].options.native.libraryGroups[0].id = 'safe_numbers';
  modulesRegistry.modules.numeric.identity = { ...modulesRegistry.modules.numeric.identity, sharedTarget: 'ofsl_crypto_primitives_native_objects' };
  assert.throws(() => loadNativeLibraryPlan({ rootDir: root, config, modulesRegistry, supportPackages, nativeFacts, moduleNames: ['numeric'] }),
    /OFSL_NATIVE_TARGET_CONFLICT/u);
});

for (const { grouped, baseline } of [{ grouped: false, baseline: 'crypto_primitives' }, { grouped: true, baseline: 'crypto_primitives' }, { grouped: false, baseline: 'numeric' }, { grouped: true, baseline: 'memory_buffer' }]) {
test(`MSVC ${baseline} ${grouped ? '合组' : '单元'}私有 baseline 复用一次 Core 编译，公开 SDK archive 仍消费原 C ABI DLL`, { skip: process.platform !== 'win32' }, () => {
  mkdirSync(parent, { recursive: true });
  writeFileSync(resolve(parent, 'README.md'), 'Plan0042 Native 私有 baseline 的 OBJECT 复用、公开 SDK DLL 依赖闭包及定向运行证据；合成夹具不代替真实基线。原件保留供主代理审核。\n');
  const source = mkdtempSync(resolve(parent, 'cmake-'));
  const build = resolve(source, 'binary');
  const output = resolve(source, 'native');
  const libraryId = grouped ? `${baseline}_numbers` : baseline;
  const libraryName = `ofsl_${libraryId}.dll`;
  const write = (path, content) => {
    mkdirSync(resolve(source, path, '..'), { recursive: true });
    writeFileSync(resolve(source, path), content);
  };
  write('cmake/ofsl-libuv.cmake', 'function(ofsl_define_private_libuv)\n  if(NOT TARGET ofsl_libuv)\n    add_library(ofsl_libuv INTERFACE)\n  endif()\nendfunction()\n');
  write('cpp/runtime/ofsn_l0_security.hpp', '#pragma once\n');
  write('cpp/runtime/ofsn_internal_sha256.hpp', '#pragma once\n');
  write('cpp/runtime/ofsn_security_limits.h', '#pragma once\n');
  write('README.md', '复用生产 Native library/module helper 的最小工程，保留编译命令和闭包读回。\n');
  write('probe.hpp', 'int private_core_probe();\nint private_runtime_probe();\nint public_sdk_probe();\n');
  write('core.cpp', '#include "probe.hpp"\n#ifndef OFSL_FIXTURE_BACKEND\n#error Backend usage requirement missing\n#endif\nint backend_probe();\nint private_core_probe() { return private_runtime_probe() + backend_probe(); }\n');
  write('runtime.cpp', 'int private_runtime_probe() { return 10; }\n');
  write('context.cpp', 'int private_context_probe() { return 1; }\n');
  write('backend.cpp', 'int backend_probe() { return 3; }\n');
  write('api.cpp', '#include "probe.hpp"\nextern "C" int ofsn_probe() { return private_core_probe(); }\n');
  write('sdk.cpp', '#include "probe.hpp"\nextern "C" __declspec(dllimport) int ofsn_probe();\nint public_sdk_probe() { return ofsn_probe() + 1; }\n');
  write('exports.def', 'EXPORTS\n  ofsn_probe\n');
  if (grouped) {
    write('numeric.cpp', 'int numeric_core_probe() { return 20; }\n');
    write('numeric-api.cpp', 'int numeric_core_probe();\nextern "C" int ofsn_numeric_probe() { return numeric_core_probe(); }\n');
    write('numeric-sdk.cpp', 'extern "C" __declspec(dllimport) int ofsn_numeric_probe();\nint numeric_sdk_probe() { return ofsn_numeric_probe() + 1; }\n');
    write('numeric-exports.def', 'EXPORTS\n  ofsn_numeric_probe\n');
    write('tests/numeric/native/typed_sdk_smoke.cpp', 'int numeric_sdk_probe();\nint main() { return numeric_sdk_probe() == 21 ? 0 : 1; }\n');
    write('tests/numeric/native/cpp_main.cpp', 'int numeric_core_probe();\nint main() { return numeric_core_probe() == 20 ? 0 : 1; }\n');
    write('collections-sdk.cpp', 'extern "C" __declspec(dllimport) int ofsn_probe();\nint collections_sdk_probe() { return ofsn_probe() + 1; }\n');
    write('generated/cpp_sdk/collections/MatrixMain.cpp', 'int collections_sdk_probe();\nint main() { return collections_sdk_probe() == 14 ? 0 : 1; }\n');
  }
  const privateMain = '#include "probe.hpp"\nint main() { return private_core_probe() == 13 && private_runtime_probe() == 10 ? 0 : 1; }\n';
  write(`tests/${baseline}/native/cpp_main.cpp`, privateMain);
  if (baseline === 'memory_buffer') write('tests/memory_buffer/native/resource_sdk_smoke.cpp', privateMain);
  if (baseline === 'crypto_primitives') write('examples/offline-smoke/demo/cpp/cpp_roundtrip.cpp', privateMain);
  write(`tests/${baseline}/native/typed_sdk_smoke.cpp`, '#include "probe.hpp"\nint main() { return public_sdk_probe() == 14 ? 0 : 1; }\n');
  const path = (value) => value.replaceAll('\\', '/');
  write('CMakeLists.txt', [
    'cmake_minimum_required(VERSION 3.24)', 'project(CryptoPrivateHarnessConsumption LANGUAGES CXX)',
    'set(CMAKE_BUILD_TYPE Release)', 'set(CMAKE_EXPORT_COMPILE_COMMANDS ON)',
    `set(OFSL_ROOT "${path(root)}")`, 'include("${OFSL_ROOT}/cmake/ofsl-module.cmake")',
    'include("${OFSL_ROOT}/cmake/ofsl-native-module.cmake")', `set(OFSL_ROOT "${path(source)}")`,
    `set(OFSL_NATIVE_OUTPUT_ROOT "${path(output)}")`, 'set(OFSL_GENERATED_OUTPUT_ROOT "${OFSL_ROOT}/generated")',
    'function(ofsl_collect_native_unit_sources unit out_sources out_runtime)',
    `  if(unit STREQUAL "numeric" AND NOT unit STREQUAL "${baseline}")`,
    '    set(${out_sources} "${OFSL_ROOT}/numeric-api.cpp;${OFSL_ROOT}/numeric.cpp" PARENT_SCOPE)',
    '  else()', '    set(${out_sources} "${OFSL_ROOT}/api.cpp;${OFSL_ROOT}/core.cpp" PARENT_SCOPE)', '  endif()',
    '  set(${out_runtime} "${OFSL_ROOT}/runtime.cpp;${OFSL_ROOT}/context.cpp" PARENT_SCOPE)', 'endfunction()',
    'function(ofsl_resolve_module_family unit out)', '  set(${out} "${unit}" PARENT_SCOPE)', 'endfunction()',
    'function(ofsl_collect_cpp_sdk_manifest_sources unit surface out)',
    `  if(unit STREQUAL "numeric" AND NOT unit STREQUAL "${baseline}")`, '    set(${out} "${OFSL_ROOT}/numeric-sdk.cpp" PARENT_SCOPE)',
    '  elseif(unit STREQUAL "collections")', '    set(${out} "${OFSL_ROOT}/collections-sdk.cpp" PARENT_SCOPE)',
    '  else()', '    set(${out} "${OFSL_ROOT}/sdk.cpp" PARENT_SCOPE)', '  endif()', 'endfunction()',
    'function(ofsl_module_crypto_backend out unit)', '  set(${out} fixture_backend PARENT_SCOPE)', 'endfunction()',
    'function(ofsl_collect_module_platform_libraries unit out)', '  set(${out} "" PARENT_SCOPE)', 'endfunction()',
    'function(ofsl_register_native_export_inputs unit out)',
    `  if(unit STREQUAL "numeric" AND NOT unit STREQUAL "${baseline}")`, '    set(${out} "${OFSL_ROOT}/numeric-exports.def" PARENT_SCOPE)',
    '  else()', '    set(${out} "${OFSL_ROOT}/exports.def" PARENT_SCOPE)', '  endif()', 'endfunction()',
    'function(ofsl_apply_module_sdk_includes target unit)', '  target_include_directories(${target} PUBLIC "${OFSL_ROOT}")', 'endfunction()',
    'function(ofsl_apply_network_capability_harness_compile_definition target unit)', 'endfunction()',
    'function(ofsl_attach_policy_catalog target mode)', 'endfunction()',
    'add_library(fixture_backend STATIC backend.cpp)', 'target_compile_definitions(fixture_backend INTERFACE OFSL_FIXTURE_BACKEND)',
    'ofsl_set_output_dirs(fixture_backend "${OFSL_NATIVE_OUTPUT_ROOT}/dependencies")',
    `set(OFSL_NATIVE_${libraryId}_UNITS ${grouped ? `${baseline} numeric collections` : baseline})`, `set(OFSL_NATIVE_${libraryId}_LINKAGE shared)`,
    `set(OFSL_NATIVE_${libraryId}_shared_TARGET selected_crypto_shared)`, `set(OFSL_NATIVE_UNIT_${baseline}_TARGET selected_crypto_shared)`,
    `ofsl_add_native_library_group(${libraryId})`,
    'get_target_property(objects selected_crypto_shared OFSL_NATIVE_HARNESS_OBJECT_TARGET)',
    `if(NOT objects STREQUAL "ofsl_${baseline}_native_objects")`,
    '  message(FATAL_ERROR "私有对象 owner 必须使用稳定选择规则")', 'endif()',
    `ofsl_add_native_module(${baseline} ${baseline})`,
    ...(grouped ? ['set(OFSL_NATIVE_UNIT_numeric_TARGET selected_crypto_shared)', 'ofsl_add_native_module(numeric numeric)', 'set(OFSL_NATIVE_UNIT_collections_TARGET selected_crypto_shared)', 'ofsl_add_native_module(collections collections)'] : []), '',
  ].join('\n'));
  mkdirSync(resolve(build, '.cmake/api/v1/query'), { recursive: true });
  writeFileSync(resolve(build, '.cmake/api/v1/query/codemodel-v2'), '');
  const tools = resolveCmakeTools({ absolutePaths: true });
  const run = (label, commands) => {
    try {
      const result = runWithVcvars({ cwd: source, vcvars: resolveNativeTools().vcvars, temporaryDirectory: source,
        timeout: 180_000, label, commands });
      writeFileSync(resolve(source, `${label}.log`), `${result.stdout}\n${result.stderr}`);
      return result;
    } catch (error) {
      writeFileSync(resolve(source, `${label}.log`), error.message);
      throw error;
    }
  };
  const cmake = (args) => [tools.cmake, ...args].map(quoteNativeCmdArg).join(' ');
  run('configure', [cmake(['-S', source, '-B', build, '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`])]);
  if (grouped) {
    const project = resolve(source, 'CMakeLists.txt');
    writeFileSync(project, readFileSync(project, 'utf8').replace(`_UNITS ${baseline} numeric collections)`, `_UNITS collections numeric ${baseline})`));
    run('configure-reordered', [cmake(['-S', source, '-B', build, '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`])]);
  }
  const privateTargets = [`ofsl_${baseline}_cpp_test`, ...(baseline === 'crypto_primitives' ? ['ofsl_crypto_primitives_demo'] : []), ...(baseline === 'memory_buffer' ? ['ofsl_memory_buffer_resource_test'] : []), ...(grouped ? ['ofsl_numeric_cpp_test'] : [])];
  const publicTargets = [`ofsl_${baseline}_typed_test`, ...(grouped ? ['ofsl_numeric_typed_test', 'ofsl_collections_cpp_test'] : [])];
  const targets = ['selected_crypto_shared', ...privateTargets, ...publicTargets];
  if (grouped) targets.push('ofsl_numeric_typed_test', 'ofsl_numeric_cpp_test');
  run('build', [cmake(['--build', build, '--target', ...targets, '--config', 'Release', '--verbose'])]);
  const commands = JSON.parse(readFileSync(resolve(build, 'compile_commands.json'), 'utf8'));
  for (const file of ['core.cpp', 'api.cpp', 'runtime.cpp', 'context.cpp', 'backend.cpp', 'sdk.cpp',
    ...(grouped ? ['numeric.cpp', 'numeric-api.cpp', 'numeric-sdk.cpp', 'collections-sdk.cpp'] : [])]) {
    assert.equal(commands.filter((item) => item.file.replaceAll('\\', '/') === `${path(source)}/${file}`).length, 1, `${file} 只能编译一次`);
  }
  const exports = run('exports', [`dumpbin /exports "${resolve(output, libraryId, libraryName)}"`]).stdout;
  const exportNames = [...exports.matchAll(/^\s+\d+\s+[\dA-F]+\s+[\dA-F]+\s+(\S+)\s*$/gmu)].map((item) => item[1]);
  assert.deepEqual(exportNames, grouped ? ['ofsn_numeric_probe', 'ofsn_probe'] : ['ofsn_probe']);
  const readArtifacts = (requestedTargets) => readNativeCmakeArtifacts({ nativeBuildDir: build, nativeOutputRoot: output,
    sourceRoot: source, requestedTargets });
  const privateArtifacts = readArtifacts(privateTargets);
  assert.equal(privateArtifacts.some((item) => item.target === 'selected_crypto_shared' || item.target.endsWith('_cpp_sdk_static')), false,
    '私有 baseline 不能经 wrapper 虚假依赖公开 DLL');
  assert.ok(privateArtifacts.some((item) => item.target === 'fixture_backend'), '私有对象必须保留后端依赖');
  const publicArtifacts = readArtifacts(publicTargets);
  for (const target of ['selected_crypto_shared', `ofsl_${baseline}_cpp_sdk_static`, ...(grouped ? ['ofsl_numeric_cpp_sdk_static', 'ofsl_collections_cpp_sdk_static'] : [])]) {
    assert.ok(publicArtifacts.some((item) => item.target === target), `公开 consumer 必须保留 ${target}`);
  }
  assert.ok(publicArtifacts.some((item) => item.type === 'SHARED_LIBRARY'
    && item.path === resolve(output, libraryId, libraryName)), '公开 consumer 的真实闭包必须携带物理库 DLL');
  for (const [lane, artifacts, executables] of [
    ['private', privateArtifacts, privateTargets],
    ['public', publicArtifacts, publicTargets],
  ]) {
    const canonical = resolve(source, `canonical-${lane}`);
    materializeNativeCmakeArtifacts({ artifacts, nativeOutputRoots: { build: output, canonical } });
    for (const target of executables) {
      const artifact = artifacts.find((item) => item.target === target && item.type === 'EXECUTABLE');
      assert.ok(artifact, `${target} 必须存在真实可执行产物`);
      const executable = artifact.path.slice(output.length + 1);
      const imports = run(`imports-${target}`, [`dumpbin /imports "${resolve(canonical, executable)}"`]).stdout;
      const dllImport = new RegExp(libraryName.replace('.', '\\.'), 'iu');
      if (lane === 'private') assert.doesNotMatch(imports, dllImport);
      else assert.match(imports, dllImport);
      const result = spawnSync(resolve(canonical, executable), [], { cwd: canonical, encoding: 'utf8', timeout: 10_000 });
      assert.equal(result.status, 0, `${result.error ?? ''}\n${result.stdout}\n${result.stderr}`);
    }
  }
  writeFileSync(resolve(source, 'green-result.json'), `${JSON.stringify({ source, exportNames, privateArtifacts, publicArtifacts }, null, 2)}\n`);
});
}
