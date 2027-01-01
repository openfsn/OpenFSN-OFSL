import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { materializeNativeCmakeArtifacts, readNativeCmakeArtifacts } from '../../scripts/native/build-module-native.mjs';
import { loadNativeLibraryFacts, loadNativeLibraryPlan } from '../../scripts/native/native-library-plan.mjs';

const root = resolve(import.meta.dirname, '../..');
const parent = resolve(root, 'temp/p42-resume-network-harness-objects-20261017');
const readJson = (path) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));

test('Network 内部对象 target 在物理库和 consumer 命名预检中被保留', () => {
  const config = readJson('openfsn.package.json');
  const modulesRegistry = readJson('ofsl/registry/modules.json');
  const supportPackages = Object.fromEntries(['runtime', 'consumer-kit'].map((name) => [name, readJson(`packages/ofsl-${name}/package.json`)]));
  const nativeFacts = loadNativeLibraryFacts({ rootDir: root, config, modulesRegistry, moduleNames: ['numeric'] });
  assert.ok(nativeFacts.reservedTargets.some((item) => item.target === 'ofsl_network_dns_native_objects'));
  config.extensions['openfsn.ofsl'].options.native = {
    defaultLinkage: 'shared', libraryGroups: [{ id: 'network_dns_native_objects', packages: ['unit:numeric'] }],
  };
  assert.throws(() => loadNativeLibraryPlan({ rootDir: root, config, modulesRegistry, supportPackages, nativeFacts, moduleNames: ['numeric'] }),
    /OFSL_NATIVE_TARGET_CONFLICT/u);
  config.extensions['openfsn.ofsl'].options.native.libraryGroups[0].id = 'safe_numbers';
  modulesRegistry.modules.numeric.identity = { ...modulesRegistry.modules.numeric.identity, sharedTarget: 'ofsl_network_dns_native_objects' };
  assert.throws(() => loadNativeLibraryPlan({ rootDir: root, config, modulesRegistry, supportPackages, nativeFacts, moduleNames: ['numeric'] }),
    /OFSL_NATIVE_TARGET_CONFLICT/u);
});

test('MSVC Network 私有 harness 与公开 DLL 复用一次编译的对象，canonical 仅携带真实 Provider DLL', { skip: process.platform !== 'win32' }, () => {
  mkdirSync(parent, { recursive: true });
  if (!existsSync(resolve(parent, 'README.md'))) {
    writeFileSync(resolve(parent, 'README.md'), 'Plan0042 Network 私有 harness 对象复用的真实最小 CMake/MSVC 证据；仅验证机制，不代替 Network7 行为验收。目录由本测试独占创建，交主代理审核后清理。\n', { flag: 'wx' });
  }
  const source = mkdtempSync(resolve(parent, 'cmake-'));
  const build = resolve(source, 'binary');
  const output = resolve(source, 'native');
  const canonical = resolve(source, 'canonical');
  const write = (path, content) => {
    mkdirSync(resolve(source, path, '..'), { recursive: true });
    writeFileSync(resolve(source, path), content);
  };
  write('README.md', '复用生产 Native library/module helper 的最小工程；只有合成 Core/SDK/Runtime，不证明真实 Network 行为。\n');
  write('probe.hpp', 'int private_core_probe();\nint private_runtime_probe();\ninline int private_sdk_probe() { return private_core_probe() + 1; }\n');
  write('core.cpp', '#include "probe.hpp"\n#ifndef OFSL_FIXTURE_PROVIDER\n#error Provider compile definition missing\n#endif\nextern "C" int provider_probe();\nint private_core_probe() { return private_runtime_probe() + provider_probe(); }\n');
  write('runtime.cpp', 'int private_runtime_probe() { return 10; }\n');
  for (const runtimeHeader of ['ofsn_l0_security.hpp', 'ofsn_internal_sha256.hpp', 'ofsn_security_limits.h', 'ofsn_cancel_id_registry.hpp']) {
    write(`cpp/runtime/${runtimeHeader}`, '#pragma once\n');
  }
  write('cmake/ofsl-libuv.cmake', 'function(ofsl_define_private_libuv)\n  if(NOT TARGET ofsl_libuv)\n    add_library(ofsl_libuv INTERFACE)\n  endif()\nendfunction()\n');
  write('context.cpp', 'int private_context_probe() { return 1; }\n');
  write('api.cpp', '#include "probe.hpp"\nextern "C" int ofsn_probe() { return private_core_probe(); }\n');
  write('provider.cpp', 'extern "C" __declspec(dllexport) int provider_probe() { return 3; }\n');
  write('exports.def', 'EXPORTS\n  ofsn_probe\n');
  write('tests/network_dns/native/cpp_main.cpp', '#include "probe.hpp"\n#ifdef OFSL_FIXTURE_PROVIDER\n#error Private Provider compile definition leaked to harness\n#endif\nint main() { return private_core_probe() == 13 && private_sdk_probe() == 14 && private_runtime_probe() == 10 ? 0 : 1; }\n');
  const path = (value) => value.replaceAll('\\', '/');
  write('CMakeLists.txt', [
    'cmake_minimum_required(VERSION 3.24)', 'project(NetworkObjectConsumption LANGUAGES CXX)',
    'set(CMAKE_BUILD_TYPE Release)', 'set(CMAKE_EXPORT_COMPILE_COMMANDS ON)',
    `set(OFSL_ROOT "${path(root)}")`, 'include("${OFSL_ROOT}/cmake/ofsl-module.cmake")',
    'include("${OFSL_ROOT}/cmake/ofsl-native-module.cmake")', `set(OFSL_ROOT "${path(source)}")`,
    `set(OFSL_NATIVE_OUTPUT_ROOT "${path(output)}")`, 'set(OFSL_GENERATED_OUTPUT_ROOT "${OFSL_ROOT}/generated")',
    'function(ofsl_collect_native_unit_sources unit out_sources out_runtime)',
    '  set(${out_sources} "${OFSL_ROOT}/api.cpp;${OFSL_ROOT}/core.cpp" PARENT_SCOPE)',
    '  set(${out_runtime} "${OFSL_ROOT}/runtime.cpp;${OFSL_ROOT}/context.cpp" PARENT_SCOPE)', 'endfunction()',
    'function(ofsl_resolve_module_family unit out)', '  set(${out} network PARENT_SCOPE)', 'endfunction()',
    'function(ofsl_resolve_module_sdk_surface unit out)', '  set(${out} network_dns PARENT_SCOPE)', 'endfunction()',
    'function(ofsl_module_crypto_backend out unit)', '  set(${out} "" PARENT_SCOPE)', 'endfunction()',
    'function(ofsl_collect_module_platform_libraries unit out)', '  set(${out} ofsl_network_native_runtime PARENT_SCOPE)', 'endfunction()',
    'function(ofsl_register_native_export_inputs unit out)', '  set(${out} "${OFSL_ROOT}/exports.def" PARENT_SCOPE)', 'endfunction()',
    'function(ofsl_apply_module_sdk_includes target unit)', '  target_include_directories(${target} PUBLIC "${OFSL_ROOT}")', 'endfunction()',
    'function(ofsl_apply_network_native_provider_compile_definitions target unit)', '  target_compile_definitions(${target} PRIVATE OFSL_FIXTURE_PROVIDER)', 'endfunction()',
    'function(ofsl_apply_network_capability_native_unit_compile_definition target unit)', 'endfunction()',
    'function(ofsl_apply_network_capability_harness_compile_definition target unit)', 'endfunction()',
    // 本夹具无 policy 源码，仅验证对象消费；目录嵌入由真实 Runtime 建图测试核对。
    'function(ofsl_attach_policy_catalog target mode)', 'endfunction()',
    'add_library(ofsl_botan INTERFACE)',
    'add_library(ofsl_network_native_runtime SHARED provider.cpp)',
    'ofsl_set_output_dirs(ofsl_network_native_runtime "${OFSL_NATIVE_OUTPUT_ROOT}/runtime")',
    'set(OFSL_NATIVE_network_dns_UNITS network_dns)', 'set(OFSL_NATIVE_network_dns_LINKAGE shared)',
    'set(OFSL_NATIVE_network_dns_shared_TARGET selected_dns_shared)', 'set(OFSL_NATIVE_UNIT_network_dns_TARGET selected_dns_shared)',
    'ofsl_add_native_library_group(network_dns)', 'ofsl_add_native_module(network_dns network_dns)', '',
  ].join('\n'));
  mkdirSync(resolve(build, '.cmake/api/v1/query'), { recursive: true });
  writeFileSync(resolve(build, '.cmake/api/v1/query/codemodel-v2'), '');
  const tools = resolveCmakeTools({ absolutePaths: true });
  const run = (label, commands) => {
    try {
      const result = runWithVcvars({ cwd: source, vcvars: resolveNativeTools().vcvars, temporaryDirectory: source,
        timeout: 60_000, label, commands });
      writeFileSync(resolve(source, `${label}.log`), `${result.stdout}\n${result.stderr}`);
      return result;
    } catch (error) {
      writeFileSync(resolve(source, `${label}.log`), error.message);
      throw error;
    }
  };
  const cmake = (args) => [tools.cmake, ...args].map((arg) => `"${arg}"`).join(' ');
  const args = ['-S', source, '-B', build, '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`];
  run('configure', [cmake(args)]);
  run('build', [cmake(['--build', build, '--target', 'selected_dns_shared', 'ofsl_network_dns_cpp_test', '--config', 'Release', '--verbose'])]);
  const commands = JSON.parse(readFileSync(resolve(build, 'compile_commands.json'), 'utf8'));
  writeFileSync(resolve(source, 'compile-commands.json'), `${JSON.stringify(commands, null, 2)}\n`);
  for (const file of ['core.cpp', 'runtime.cpp', 'context.cpp']) {
    assert.equal(commands.filter((item) => item.file.replaceAll('\\', '/') === `${path(source)}/${file}`).length, 1, `${file} 只能编译一次`);
  }
  const exports = run('exports', [`dumpbin /exports "${resolve(output, 'network_dns/ofsl_network_dns.dll')}"`]).stdout;
  const exportNames = [...exports.matchAll(/^\s+\d+\s+[\dA-F]+\s+[\dA-F]+\s+(\S+)\s*$/gmu)].map((item) => item[1]);
  assert.deepEqual(exportNames, ['ofsn_probe']);
  const imports = run('imports', [`dumpbin /imports "${resolve(output, 'network_dns/network_dns_cpp_test.exe')}"`]).stdout;
  assert.doesNotMatch(imports, /ofsl_network_dns\.dll/iu);
  assert.match(imports, /ofsl_network_native_runtime\.dll/iu);
  const artifacts = readNativeCmakeArtifacts({ nativeBuildDir: build, nativeOutputRoot: output,
    sourceRoot: source, requestedTargets: ['ofsl_network_dns_cpp_test'] });
  assert.ok(artifacts.some((item) => item.type === 'RUNTIME_DEPENDENCY' && item.path.endsWith('ofsl_network_native_runtime.dll')));
  assert.equal(artifacts.some((item) => item.target === 'selected_dns_shared'), false, '私有 harness 闭包不能虚假依赖公开 Core DLL');
  assert.equal(artifacts.some((item) => item.type === 'STATIC_LIBRARY'), false, '内部对象不得生成交付 static archive');
  materializeNativeCmakeArtifacts({ artifacts, nativeOutputRoots: { build: output, canonical } });
  const executable = resolve(canonical, 'network_dns/network_dns_cpp_test.exe');
  const result = spawnSync(executable, [], { cwd: canonical, encoding: 'utf8', timeout: 10_000 });
  assert.equal(result.status, 0, `${result.error ?? ''}\n${result.stdout}\n${result.stderr}`);
  writeFileSync(resolve(source, 'green-result.json'), `${JSON.stringify({ source, status: result.status, exportNames, artifacts }, null, 2)}\n`);
});
