// crypto active Native 自动化测试：只构建并运行 C ABI/C++ SDK 产物。
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import '../native/botanConfigureCache.test.mjs';

import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import {
  nativeRunnerTimeouts,
  parseNativeRunnerArgs,
  resolveCryptoNativeArtifacts,
  runNativeCommand,
  runNativePlan,
} from './nativeRunnerSupport.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../framework/ofslRunnerLayout.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const flags = parseNativeRunnerArgs(process.argv.slice(2));
const layout = resolveRunnerLayout({ sourceRoot: root });
const isWindows = process.platform === 'win32';
const exeSuffix = isWindows ? '.exe' : '';
const nativeStreamDir = resolve(layout.paths.libraries, 'native/crypto_stream');
const resourceArtifact = resolve(nativeStreamDir, `crypto_stream_resource_test${exeSuffix}`);

test('active Native toolchain 可发现', () => {
  const tools = resolveNativeTools({ allowMissing: true, activeOnly: true });
  if (isWindows) assert.ok(tools.vcvars, 'MSVC vcvars64.bat');
  assert.ok(resolveCmakeTools().cmake, 'CMake');
});

test('crypto active C++ Native 产物可构建并执行', () => {
  const { baseline, demo, resource } = runNativePlan({
    flags,
    artifacts: () => resolveCryptoNativeArtifacts({
      layout,
      packagePlan: loadOfslPackagePlan({ rootDir: root, config: layout.config }),
    }),
    resourceArtifact,
    build(force) {
      runNode([
        'scripts/native/build-crypto-native.mjs',
        ...(force ? ['--force'] : []),
        ...runnerLayoutArguments(layout.paths),
      ], 'build');
    },
    exists: existsSync,
    runProcess(command, args, phase) {
      return runNativeCommand(command, args, phase, {
        cwd: root,
        timeoutMs: nativeRunnerTimeouts[phase],
      });
    },
  });
  assert.match(baseline, /CRYPTO_CORE_BASELINE=passed/);
  assert.match(baseline, /CRYPTO_V2_SDK_PENDING_COMPILE=passed/);
  assert.match(demo, /CORE_BASELINE=passed/);
  assert.match(demo, /V2_SDK_PENDING_COMPILE=passed/);
  assert.match(resource, /HASH_STREAM_SDK=passed/);
});

test('crypto Native 驱动不以旧 SDK alias 代替 v2 pending skeleton', () => {
  const cppMain = readFileSync(resolve(root, 'tests/crypto/native/cpp_main.cpp'), 'utf8');
  const demo = readFileSync(resolve(root, 'examples/offline-smoke/demo/cpp/cpp_roundtrip.cpp'), 'utf8');
  const coreSuite = readFileSync(resolve(root, 'tests/crypto/native/cpp_core_suite.cpp'), 'utf8');
  const rootCmake = readFileSync(resolve(root, 'CMakeLists.txt'), 'utf8');
  const moduleCmake = readFileSync(resolve(root, 'cmake/ofsl-module.cmake'), 'utf8');
  const nativeCmake = readFileSync(resolve(root, 'cmake/ofsl-native-module.cmake'), 'utf8');
  const nativePlan = readFileSync(resolve(root, 'cmake/ofsl-native-plan.cmake'), 'utf8');
  const nativeFunction = extractFunction(nativeCmake, 'ofsl_add_native_module module_name sdk_surface');
  const collectFunction = extractFunction(nativePlan, 'ofsl_collect_native_unit_sources module_name out_sources out_runtime');
  const groupFunction = extractFunction(nativePlan, 'ofsl_add_native_library_group id');
  const moduleFunction = extractFunction(moduleCmake, 'ofsl_add_module module_name');
  for (const [label, source] of [['cpp_main', cppMain], ['demo', demo], ['core suite', coreSuite]]) {
    assert.doesNotMatch(source, /ofsl::crypto::Crypto\b/);
    assert.doesNotMatch(source, /ofsl::crypto::OFSLError\b/);
    assert.match(source, /ofsl::crypto_primitives::CryptoPrimitivesCore/);
  }
  assert.match(cppMain, /openfsn::crypto::hash::SHA256/);
  assert.match(demo, /openfsn::crypto::hash::SHA256/);
  assert.match(rootCmake, /include\("\$\{OFSL_ROOT\}\/cmake\/ofsl-module\.cmake"\)/u,
    '根 CMake 必须接入公共模块调度入口');
  assert.match(rootCmake, /ofsl_add_module\("\$\{OFSL_MODULE\}"\s+"\$\{OFSL_SDK_SURFACE\}"\)/u,
    'crypto 必须通过根 CMake 的公共模块调度入口接入');
  assert.match(moduleCmake, /include\("\$\{OFSL_ROOT\}\/cmake\/ofsl-native-module\.cmake"\)/u,
    '模块调度层必须委托公共 Native 实现');
  assert.match(moduleFunction, /if\("\$\{module_name\}" STREQUAL "foundation"\)[\s\S]*elseif\(OFSL_TARGET_WASM\)[\s\S]*ofsl_add_wasm_module\(\$\{module_name\}\)[\s\S]*else\(\)[\s\S]*ofsl_add_native_module\(\$\{module_name\}\s+\$\{_resolved_sdk_surface\}\)/u,
    '模块调度函数必须按 lane 委托 Native/WASM 公共函数');
  assert.doesNotMatch(moduleFunction, /\b(?:add_library|add_executable)\s*\(/u,
    '模块调度层不得重新声明 Native target');
  assert.match(nativeFunction, /ofsl_collect_cpp_sdk_manifest_sources\(\$\{module_name\}\s+\$\{sdk_surface\}\s+_sdk_cpp_sources\)/u,
    '公共 Native 函数必须从 C++ SDK manifest 取得 source set');
  for (const requiredCall of [
    'ofsl_collect_module_core_sources(${module_name} _core)',
    'ofsl_collect_module_family_sources(${module_name} _family)',
  ]) {
    assert.equal(collectFunction.includes(requiredCall), true,
      `公共 Native source collector 缺少 ${requiredCall}`);
  }
  assert.match(rootCmake, /foreach\(_library IN LISTS OFSL_NATIVE_LIBRARY_IDS\)\s+ofsl_add_native_library_group\(\$\{_library\}\)/u,
    '根 CMake 必须按预检计划建立真实物理库');
  assert.match(collectFunction,
    /set\(_sources "\$\{OFSL_GENERATED_OUTPUT_ROOT\}\/cpp\/\$\{module_name\}\/\$\{module_name\}_c_api\.cpp" \$\{_core\} \$\{_family\}\)/u,
    '公共 source collector 必须组合 C ABI、Core 与 PAL/family source set');
  const runtimeSources = collectFunction.match(/set\(_runtime\s+([\s\S]*?)\)/u)?.[1];
  assert.ok(runtimeSources, '公共 source collector 必须保留 Runtime owner');
  for (const source of ['ofsn_context.cpp', 'ofsn_runtime.cpp', 'ofsn_authority.cpp',
    'ofsn_authority_tokens.cpp', 'ofsn_authority_operations.cpp', 'ofsn_policy.cpp',
    'ofsn_policy_json.cpp', 'ofsn_policy_model.cpp']) {
    assert.ok(runtimeSources.includes(`"\${OFSL_ROOT}/cpp/runtime/${source}"`),
      `公共 Runtime owner 缺少必需实现：${source}`);
  }
  for (const requiredCall of [
    'ofsl_collect_native_unit_sources(${_unit} _unit_sources _runtime ${_units})',
    'ofsl_module_crypto_backend(_crypto ${_unit})',
    'ofsl_collect_module_platform_libraries(${_unit} _platform)',
    'list(APPEND _dependencies ${_crypto} ${_platform})',
    'target_link_libraries(${_target} PUBLIC ${_dependencies})',
    'target_link_libraries(${_compile_target} PUBLIC ${_dependencies})',
    'target_link_libraries(${_target} PUBLIC ofsl_runtime)',
  ]) {
    assert.ok(groupFunction.includes(requiredCall), `公共 Native group 缺少 ${requiredCall}`);
  }
  assert.match(groupFunction, /foreach\(_kind IN ITEMS shared static\)[\s\S]*OFSL_NATIVE_\$\{id\}_\$\{_kind\}_TARGET/u,
    '物理库类型及目标名必须来自预检计划');
  assert.match(nativeFunction, /set\(_module_core_target "\$\{OFSL_NATIVE_UNIT_\$\{module_name\}_TARGET\}"\)/u,
    '模块必须消费预检计划指定的物理库');
  assert.match(nativeFunction,
    /add_library\(\$\{_module_cpp_sdk_static_target\} STATIC\s+\$\{_sdk_cpp_sources\}[\s\S]*target_link_libraries\(\$\{_module_cpp_sdk_static_target\} PUBLIC \$\{_module_core_target\}\)[\s\S]*set\(_module_sdk_target \$\{_module_cpp_sdk_static_target\}\)/u,
    '公共 Native 函数必须以 manifest source 建立 C++ SDK 预编译库');
  assert.match(nativeFunction, /get_target_property\(_module_harness_objects \$\{_module_core_target\} OFSL_NATIVE_HARNESS_OBJECT_TARGET\)[\s\S]*ofsl_native_harness_uses_private_objects\(\$\{module_name\} \$\{_kind\} _private\)[\s\S]*if\(_module_harness_objects AND _private\)[\s\S]*set\(_module_\$\{_kind\}_link_target \$\{_module_harness_objects\}\)/u,
    '每个私有 baseline 角色必须复用物理库 producer 的对象');
  assert.match(nativeFunction,
    /add_executable\(\$\{_module_cpp_test_target\}[\s\S]*target_link_libraries\(\$\{_module_cpp_test_target\} PRIVATE \$\{_module_cpp_test_link_target\}\)/u,
    '矩阵私有 baseline 必须链接其精确 harness target');
  assert.match(nativeFunction,
    /add_executable\(\$\{_module_demo_target\}[\s\S]*target_link_libraries\(\$\{_module_demo_target\} PRIVATE \$\{_module_demo_link_target\}\)/u,
    'Core baseline demo 必须链接其精确 harness target');
  assert.doesNotMatch(nativeFunction,
    /add_executable\(\$\{_module_(?:cpp_test|demo)_target\}[\s\S]*\$\{_sdk_cpp\}/u,
    'harness/demo 不得回退到已移除的旧 _sdk_cpp source alias');
});

function extractFunction(source, signature) {
  const marker = `function(${signature})`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `缺少公共 CMake 函数: ${signature}`);
  const endMarker = '\nendfunction()';
  const end = source.indexOf(endMarker, start);
  assert.notEqual(end, -1, `公共 CMake 函数缺少结束标记: ${signature}`);
  return source.slice(start, end + endMarker.length);
}

function runNode(args, phase) {
  return runNativeCommand(process.execPath, args, phase, {
    cwd: root,
    timeoutMs: nativeRunnerTimeouts[phase],
  });
}
