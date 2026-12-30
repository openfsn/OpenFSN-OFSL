import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveModuleSdkDependencyUnits } from '../../scripts/generator/load-sdk-targets.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

const MODULE_CMAKE_FILES = [
  'ofsl-module.cmake',
  'ofsl-network-native-targets.cmake',
  'ofsl-native-module.cmake',
  'ofsl-native-plan.cmake',
  'ofsl-native-plan-facts.cmake',
  'ofsl-runtime-objects.cmake',
  'ofsl-unit-dependencies.cmake',
  'ofsl-wasm-module.cmake',
];

function readModuleCmake() {
  return [
    readFileSync(resolve(repoRoot, 'cmake', 'ofsl-module.cmake'), 'utf8'),
    readFileSync(resolve(repoRoot, 'cmake', 'ofsl-network-native-targets.cmake'), 'utf8'),
    readFileSync(resolve(repoRoot, 'cmake', 'ofsl-native-module.cmake'), 'utf8'),
    readFileSync(resolve(repoRoot, 'cmake', 'ofsl-wasm-module.cmake'), 'utf8'),
    readFileSync(resolve(repoRoot, 'cmake', 'ofsl-native-plan.cmake'), 'utf8'),
  ].join('\n');
}

function copyModuleCmakeFixtures(tempRoot) {
  mkdirSync(resolve(tempRoot, 'cmake'), { recursive: true });
  for (const name of MODULE_CMAKE_FILES) {
    writeFileSync(resolve(tempRoot, 'cmake', name), readFileSync(resolve(repoRoot, 'cmake', name)), 'utf8');
  }
}

test('Native Network fail-closed 检查位于 project 前，避免测试先探测 Visual Studio', () => {
  const rootCmake = readFileSync(resolve(repoRoot, 'CMakeLists.txt'), 'utf8');
  const migrationGuard = rootCmake.indexOf('legacy socket fallback is disabled');
  const project = rootCmake.indexOf('project(OpenFSN_OFSL LANGUAGES C CXX)');
  assert.notEqual(migrationGuard, -1, '根 CMake 必须保留 Native Network migration fail-closed 检查');
  assert.notEqual(project, -1, '根 CMake 必须声明项目语言');
  assert.ok(migrationGuard < project, 'fail-closed 检查必须早于 project() 的编译器探测');
});

test('WASM runtime 编译目标绑定候选状态错误表', () => {
  const cmake = readModuleCmake();
  const wasmModule = cmake.match(/function\(ofsl_add_wasm_module[\s\S]*?endfunction\(\)/u)?.[0];
  const wasmFoundation = cmake.match(/function\(ofsl_add_wasm_foundation[\s\S]*?endfunction\(\)/u)?.[0];
  const statusTableBinding = cmake.match(/function\(ofsl_use_generated_status_error_table[\s\S]*?endfunction\(\)/u)?.[0];
  assert.ok(wasmModule, '必须能定位 module WASM 构建函数');
  assert.ok(wasmFoundation, '必须能定位 Foundation WASM 构建函数');
  assert.ok(statusTableBinding, '必须能定位候选状态表公共绑定函数');
  assert.match(statusTableBinding,
    /target_include_directories\("\$\{target\}" BEFORE PRIVATE "\$\{_status_include_dir\}"\)/u,
    '候选 runtime 目录必须优先于源码 runtime 目录');
  assert.match(statusTableBinding,
    /target_compile_definitions\("\$\{target\}" PRIVATE OFSN_USE_GENERATED_STATUS_ERRORS=1\)/u,
    'runtime 必须启用生成状态表的尖括号 include');
  assert.match(wasmModule,
    /set\(_wasm_target "ofsl_\$\{_binary_unit\}_wasm"\)[\s\S]*?ofsl_reuse_module_runtime_objects\(\$\{_wasm_target\}[\s\S]*?ofsl_use_generated_status_error_table\(ofsl_runtime_common_objects\)[\s\S]*?ofsl_use_generated_status_error_table\(ofsl_runtime_math_objects\)/u,
    '共享 Runtime 对象必须在复用目标建立后绑定候选状态表');
  assert.match(wasmModule,
    /ofsl_use_generated_status_error_table\(\$\{_wasm_target\}\)/u,
    '未复用 Runtime 对象的 Network WASM 目标必须绑定候选状态表');
  assert.match(wasmFoundation,
    /target_include_directories\(ofsl_foundation_wasm PRIVATE[\s\S]*?ofsl_use_generated_status_error_table\(ofsl_foundation_wasm\)/u,
    'Foundation WASM 的独立 Runtime 目标必须绑定候选状态表');
});

test('受管 Network Provider 归档使用稳定输出名，MSVC 为相关目标启用 UTF-8', () => {
  const moduleCmake = readModuleCmake();
  assert.match(moduleCmake,
    /set_target_properties\(uv_a PROPERTIES OUTPUT_NAME "ofsl_network_libuv"\)[\s\S]*ofsl_set_output_dirs\(uv_a "\$\{OFSL_NATIVE_OUTPUT_ROOT\}\/network-providers"\)/u);
  assert.match(moduleCmake,
    /set_target_properties\(libcurl_static PROPERTIES OUTPUT_NAME "ofsl_network_libcurl"\)[\s\S]*ofsl_set_output_dirs\(libcurl_static "\$\{OFSL_NATIVE_OUTPUT_ROOT\}\/network-providers"\)/u);
  assert.match(moduleCmake,
    /if\(WIN32\)\s+set_target_properties\(libcurl_static PROPERTIES PREFIX ""\)\s+else\(\)\s+set_target_properties\(libcurl_static PROPERTIES PREFIX "lib"\)\s+endif\(\)/u,
    'libcurl 上游会覆盖静态库前缀，OFSL 必须按平台显式归一化');
  assert.match(moduleCmake,
    /ofsl_add_network_wrapper_alias\(ofsl_network_awslc ofsl_awslc\)/u);
  assert.match(moduleCmake,
    /ofsl_add_network_wrapper_alias\(ofsl_network_llhttp ofsl_llhttp\)/u);
  assert.match(moduleCmake,
    /ofsl_add_network_wrapper_alias\(ofsl_network_nghttp2 ofsl_nghttp2\)/u);
  assert.match(moduleCmake,
    /ofsl_add_network_wrapper_alias\(ofsl_network_nghttp3 ofsl_nghttp3\)/u);
  assert.match(moduleCmake,
    /ofsl_add_network_wrapper_alias\(ofsl_network_ngtcp2 ofsl_ngtcp2_crypto_boringssl ofsl_ngtcp2\)/u);
  assert.match(moduleCmake,
    /function\(ofsl_apply_network_provider_msvc_encoding target\)[\s\S]*if\(NOT MSVC\)[\s\S]*target_compile_options\(\$\{target\} PRIVATE \/utf-8\)/u);
  assert.match(moduleCmake,
    /ofsl_apply_network_provider_msvc_encoding\(libcurl_object\)[\s\S]*ofsl_apply_network_provider_msvc_encoding\(libcurl_static\)/u,
    'libcurl Provider target 必须复用统一 MSVC UTF-8 编码 helper');
});

test('registry family source plan 只纳入当前 network family 的共享 Provider 与 unit Provider', () => {
  const { plans } = collectFamilyPlans('native');
  const expectedUnits = [
    'network_capability', 'network_dns', 'network_tcp', 'network_udp',
    'network_http', 'network_websocket', 'network_server', 'network_quic',
  ];
  assert.deepEqual(Object.keys(plans).sort(), [...expectedUnits].sort());
  for (const [unit, sources] of Object.entries(plans)) {
    assert.ok(sources.length > 0, `${unit} 必须至少有一个 family source`);
    assert.ok(sources.every((source) => source.replaceAll('\\', '/').includes('/cpp/pal/network/')),
      `${unit} 不得把其他 family 的 Provider 编入 network target`);
    const names = fileNames(sources);
    const legacyImplementationArtifacts = [
      'network_server_provider.cpp',
      'network_civetweb_server_provider.cpp',
      'network_civetweb_server_provider_http.cpp',
      'network_mbedtls_threading.cpp',
      'network_tls_socket.cpp',
      'network_http_posix_support.hpp',
      'network_websocket_handshake.inc',
    ];
    assert.ok(names.includes('network_provider.cpp'), `${unit} 必须通过共享 Provider seam 接入宿主能力`);
    const foreignProviders = expectedUnits
      .filter((candidate) => candidate !== unit && candidate !== 'network_capability')
      .map((candidate) => `${candidate}_provider.cpp`);
    assert.ok(foreignProviders.every((name) => !names.includes(name)),
      `${unit} 不得编入其他 contract unit 的 Provider source`);
    assert.ok(legacyImplementationArtifacts.every((name) => !names.includes(name)),
      `${unit} 的 CMake source collector 不得登记 legacy server/CivetWeb/mbedTLS 实现`);
    if (unit === 'network_server') {
      assert.ok(names.includes('network_unified_server_provider.cpp'),
        'Native Server 必须编入统一单事件循环服务端 Provider');
    }
    if (unit === 'network_quic') {
      assert.ok(names.includes('network_quic_provider.cpp'),
        'Native QUIC 必须编入 network_quic_provider.cpp');
    }
  }
});

test('显式无 Provider 的逻辑 family 在 Native/WASM 均返回空 source set', () => {
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempRoot = mkdtempSync(resolve(tempParent, 'logical-family-no-provider-'));
  try {
    copyModuleCmakeFixtures(tempRoot);
    mkdirSync(resolve(tempRoot, 'ofsl', 'registry'), { recursive: true });
    writeFileSync(
      resolve(tempRoot, 'ofsl', 'registry', 'modules.json'),
      '{"modules":{"logic_unit":{"family":"logic","build":{"familyProvider":"none"}}}}\n',
      'utf8',
    );
    const scriptPath = resolve(tempRoot, 'probe.cmake');
    writeFileSync(scriptPath, `
set(OFSL_ROOT "${tempRoot.replaceAll('\\', '/')}")
include("${tempRoot.replaceAll('\\', '/')}/cmake/ofsl-module.cmake")
ofsl_collect_module_family_sources(logic_unit native_sources)
ofsl_collect_module_wasm_family_sources(logic_unit wasm_sources)
message(STATUS "NATIVE_SOURCES=\${native_sources}")
message(STATUS "WASM_SOURCES=\${wasm_sources}")
`, 'utf8');
    const run = spawnSync(resolveCmakeTools().cmake, ['-P', scriptPath], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    const output = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
    assert.equal(run.status, 0, output);
    assert.match(output, /NATIVE_SOURCES=\r?\n/u, output);
    assert.match(output, /WASM_SOURCES=\r?\n/u, output);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Network module-set 同时构建 owner 时仍传播公开 SDK include 依赖', () => {
  const units = [
    'network_capability', 'network_dns', 'network_tcp', 'network_udp',
    'network_http', 'network_websocket', 'network_server', 'network_quic',
  ];
  assert.deepEqual(resolveModuleSdkDependencyUnits(units), ['network_capability']);
});

test('libcurl/libuv bridge 的 noexcept lambda 保持 C++20 语法', () => {
  const bridge = readFileSync(resolve(repoRoot, 'cpp', 'pal', 'network', 'libcurl_uv_multi.hpp'), 'utf8');
  assert.doesNotMatch(bridge, /\[[^\]]*\]\s+noexcept\s*\{/u);
});

test('Network Native/WASM 使用显式分离 source set，WASM 不得编入 Native Provider 或第三方符号', () => {
  const { plans: nativePlans } = collectFamilyPlans('native');
  const { plans: wasmPlans } = collectFamilyPlans('wasm');
  for (const unit of Object.keys(nativePlans)) {
    const nativeSources = nativePlans[unit];
    const wasmSources = wasmPlans[unit];
    assert.notDeepEqual(wasmSources, nativeSources, `${unit} 的 Native/WASM source set 必须显式分离`);
    for (const sourcePath of wasmSources) {
      const normalized = sourcePath.replaceAll('\\', '/');
      assert.doesNotMatch(normalized, /network_(?:dns|tcp|udp|http|websocket|server|quic)_provider\.cpp$/,
        `${unit} 的 WASM target 不得编入 Native unit Provider：${normalized}`);
      const source = readFileSync(sourcePath, 'utf8');
      assert.doesNotMatch(source, /\buv_[A-Za-z0-9_]*\b|\bCURL[A-Za-z0-9_]*\b|\bmg_[A-Za-z0-9_]*\b/,
        `${unit} 的 WASM source 不得暴露 libuv/libcurl/CivetWeb 符号：${normalized}`);
    }
    assert.deepEqual(fileNames(wasmSources), ['network_provider.cpp', 'network_standard_web_provider.cpp'],
      `${unit} 的 WASM source set 必须只包含 Standard Web bridge`);
  }
  const rootCmake = readFileSync(resolve(repoRoot, 'CMakeLists.txt'), 'utf8');
  assert.doesNotMatch(rootCmake, /OFSL_ENABLE_THIRD_PARTY_MBEDTLS|\bmbedtls\b/iu,
    '根 CMakeLists.txt 不得再保留已退役的 mbedTLS 选项或引用');
  assert.match(rootCmake, /OFSL_TARGET_WASM[\s\S]*OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION[\s\S]*Native-only/,
    'WASM 配置必须拒绝 Native Provider migration');
});

test('Native Provider migration 启用后缺少受管 vendor 依赖必须在 CMake 配置期 fail-closed', () => {
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(resolve(tempParent, 'network-provider-missing-vendor-'));
  try {
    const scriptPath = resolve(tempDir, 'probe.cmake');
    const vendorRoot = resolve(tempDir, 'missing-vendor').replaceAll('\\', '/');
    writeFileSync(scriptPath, `
set(OFSL_ROOT "${repoRoot.replaceAll('\\', '/')}")
set(OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION ON)
set(OFSL_NETWORK_PROVIDER_VENDOR_ROOT "${vendorRoot}")
include("${repoRoot.replaceAll('\\', '/')}/cmake/ofsl-module.cmake")
ofsl_require_network_provider_dependency(libuv)
`, 'utf8');
    const run = spawnSync(resolveCmakeTools().cmake, ['-P', scriptPath], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    const output = `${run.stdout}\n${run.stderr}`;
    assert.notEqual(run.status, 0, `缺 vendor 时 CMake 不得继续配置：${output}`);
    assert.match(output, /libuv/i, `失败诊断必须说明缺失依赖：${output}`);
    assert.match(output, /source|sha-?256|license|marker|target/i,
      `失败诊断必须指向 source/hash/license/marker/target 之一：${output}`);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Native Provider patch provenance 同时接受 null 与严格校验已声明补丁', () => {
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(resolve(tempParent, 'network-provider-patch-provenance-'));
  try {
    const scriptPath = resolve(tempDir, 'probe.cmake');
    writeFileSync(scriptPath, `
set(OFSL_ROOT "${repoRoot.replaceAll('\\', '/')}")
include("${repoRoot.replaceAll('\\', '/')}/cmake/ofsl-module.cmake")
ofsl_validate_network_provider_dependency(libuv)
ofsl_validate_network_provider_dependency(libcurl)
ofsl_validate_network_provider_dependency(aws-lc)
ofsl_validate_network_provider_dependency(llhttp)
ofsl_validate_network_provider_dependency(nghttp2)
ofsl_validate_network_provider_dependency(nghttp3)
ofsl_validate_network_provider_dependency(ngtcp2)
message(STATUS "PATCH_PROVENANCE_VALID")
`, 'utf8');
    const run = spawnSync(resolveCmakeTools().cmake, ['-P', scriptPath], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    const output = `${run.stdout}\n${run.stderr}`;
    assert.equal(run.status, 0, `null 与 libcurl 已声明 patch 必须通过同一 provenance 校验：${output}`);
    assert.match(output, /PATCH_PROVENANCE_VALID/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Native Network 根 CMake 入口在 migration flag 关闭时拒绝 legacy socket fallback', () => {
  const run = configureRootCmake('network-provider-migration-off-', [
    '-DOFSL_MODULE=network_dns',
    '-DOFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION=OFF',
  ]);
  assert.notEqual(run.status, 0, `关闭 migration flag 时 CMake 不得继续：${run.output}`);
  assert.match(normalizeCmakeDiagnostics(run.output), /network_dns[\s\S]*OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION=ON[\s\S]*legacy socket fallback is disabled/i);
});

test('Native Network 根 CMake 入口对未知 unit 在编译器探测前 fail-closed', () => {
  const rootCmake = readFileSync(resolve(repoRoot, 'CMakeLists.txt'), 'utf8');
  const planFailure = rootCmake.indexOf('Native 库完整预检失败');
  const project = rootCmake.indexOf('project(OpenFSN_OFSL LANGUAGES C CXX)');
  assert.notEqual(planFailure, -1, '根 CMake 必须保留 Native 库完整预检拒绝入口');
  assert.notEqual(project, -1, '根 CMake 必须声明项目语言');
  assert.ok(planFailure < project, 'Native 库完整预检失败必须早于 project() 的编译器探测');
  for (const migration of ['ON', 'OFF']) {
    const run = configureRootCmake(`network-provider-unknown-unit-${migration.toLowerCase()}-`, [
      '-DOFSL_MODULE=network_unknown',
      `-DOFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION=${migration}`,
    ]);
    const diagnostics = normalizeCmakeDiagnostics(run.output);
    assert.notEqual(run.status, 0, `未知 Network unit 不得继续 CMake 配置：${run.output}`);
    assert.match(diagnostics, /Native 事实采集包含未知 unit：\s*network_unknown/u);
    assert.doesNotMatch(diagnostics,
      /(?:The (?:C|CXX) compiler identification|Detecting (?:C|CXX) compiler ABI info|Check for working (?:C|CXX) compiler)/u,
      '未知 unit 必须在 C/CXX 编译器识别、ABI 与可用性探测前拒绝');
    assert.doesNotMatch(diagnostics, /requires.*OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION/i,
      '未知 unit 不得因 migration flag 取值改变 fail-closed 文案或顺序');
  }
});

test('network_capability 专用宏只规划给 Native static/shared 与直接 harness，不传播到 DNS', () => {
  const moduleCmake = readModuleCmake();
  const capabilityCore = readFileSync(resolve(repoRoot, 'cpp', 'core', 'network_capability', 'network_capability_core.cpp'), 'utf8');
  const capabilityHarness = readFileSync(resolve(repoRoot, 'tests', 'network_capability', 'native', 'cpp_main.cpp'), 'utf8');
  const unitDefinition = functionBody(moduleCmake, 'function(ofsl_apply_network_capability_native_unit_compile_definition');
  const harnessDefinition = functionBody(moduleCmake, 'function(ofsl_apply_network_capability_harness_compile_definition');
  assert.match(unitDefinition,
    /if\(OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION AND "\$\{module_name\}" STREQUAL "network_capability"\)[\s\S]*target_compile_definitions\(\$\{target\} PRIVATE OFSL_NETWORK_NATIVE_PROVIDER_UNIT_CAPABILITY=1\)/u,
    'capability Native static/shared 必须私有定义其唯一 provider unit 宏');
  assert.match(harnessDefinition,
    /if\(OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION AND "\$\{module_name\}" STREQUAL "network_capability"\)[\s\S]*target_compile_definitions\(\$\{target\} PRIVATE OFSL_NETWORK_NATIVE_PROVIDER_UNIT_CAPABILITY=1\)/u,
    'capability 直接 C++ harness 必须私有定义其唯一 provider unit 宏');
  const unitTargets = [...moduleCmake.matchAll(/ofsl_apply_network_capability_native_unit_compile_definition\(([^)]+)\)/g)]
    .map((match) => match[1])
    .filter((target) => !target.startsWith('target '))
    .sort();
  assert.deepEqual(unitTargets, [
    '${_compile_target} ${_unit}',
  ], 'capability 专用宏只能注入 Native static/shared 或其唯一内部对象编译目标，不得向其他 Network unit target 传播');
  const harnessTargets = [...moduleCmake.matchAll(/ofsl_apply_network_capability_harness_compile_definition\(([^)]+)\)/g)]
    .map((match) => match[1])
    .filter((target) => !target.startsWith('target '));
  assert.deepEqual(harnessTargets.sort(), [
    '${_module_cpp_test_target} ${module_name}',
    '${_module_resource_test_target} ${module_name}',
    '${_module_typed_test_target} ${module_name}',
  ],
    'capability 专用宏只允许注入直接 C++ harness，不得进入 demo target');
  const libraryGroup = functionBody(moduleCmake, 'function(ofsl_add_native_library_group');
  assert.match(libraryGroup,
    /foreach\(_kind IN ITEMS shared static\)[\s\S]*set\(_target "\$\{OFSL_NATIVE_\$\{id\}_\$\{_kind\}_TARGET\}"\)[\s\S]*set\(_compile_target \$\{_target\}\)[\s\S]*add_library\(\$\{_target\} \$\{_type\} \$\{_target_sources\}\)[\s\S]*foreach\(_unit IN LISTS _units\)[\s\S]*ofsl_apply_network_capability_native_unit_compile_definition\(\$\{_compile_target\} \$\{_unit\}\)/u,
    'Native static/shared 保留真实 group 编译目标默认值，内部对象分支仍逐 unit 接收 capability 私有宏');
  assert.match(capabilityCore, /#elif defined\(OFSL_NETWORK_NATIVE_PROVIDER_UNIT_CAPABILITY\)/,
    'Capability Core 只能用 unit 专用宏声明 Native provider 可用');
  assert.doesNotMatch(capabilityCore, /#elif defined\(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION\)/,
    '通用 migration 宏不足以区分 capability 与 DNS 等其它 Network unit');
  assert.match(capabilityHarness,
    /#if defined\(OFSL_NETWORK_NATIVE_PROVIDER_UNIT_CAPABILITY\)[\s\S]*NetworkProviderResolver capabilityResolver\(\{\{pal::NetworkProviderMode::Native, true\}\}\)/u,
    'capability harness 必须只在专用宏下为 capability 请求声明 Native provider 可用');
  assert.match(capabilityHarness,
    /#if defined\(OFSL_NETWORK_NATIVE_PROVIDER_UNIT_CAPABILITY\)[\s\S]*NetworkProviderResolver forgedResolver\(\{\{pal::NetworkProviderMode::Native, true\}\}\)/u,
    'denied context 负例必须先选择 capability Provider，才能验证 Factory 的权限拒绝路径');
  assert.match(capabilityHarness,
    /unavailableDns = defaultResolver\.resolve\(/u,
    'DNS 负例必须继续使用无 availability 的 resolver，避免 capability 声明泄漏到 DNS');
  assert.doesNotMatch(capabilityHarness,
    /NetworkProviderResolver defaultResolver\(\{\{pal::NetworkProviderMode::Native, true\}\}\)/u,
    '默认 resolver 不得全局声称所有 Native provider 可用');
});

test('Native Network 根 CMake 入口在 migration flag 开启但 vendor 缺失时 fail-closed', () => {
  const run = configureRootCmake('network-provider-migration-missing-vendor-', [
    '-DOFSL_MODULE=network_dns',
    '-DOFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION=ON',
    `-DOFSL_NETWORK_PROVIDER_VENDOR_ROOT=${resolve(repoRoot, 'temp', 'missing-network-provider-vendor').replaceAll('\\', '/')}`,
  ]);
  assert.notEqual(run.status, 0, `缺 vendor 时 CMake 不得继续：${run.output}`);
  assert.match(run.output, /libuv/i, `失败诊断必须说明缺失依赖：${run.output}`);
  assert.match(run.output, /source|sha-?256|license|marker|target/i,
    `失败诊断必须指向 source/hash/license/marker/target 之一：${run.output}`);
});

test('Native Network capability 在 migration 开启时保留零 Provider 依赖', () => {
  const run = configureRootCmake('network-provider-capability-', [
    '-DOFSL_MODULE=network_capability',
    '-DOFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION=ON',
    `-DOFSL_NETWORK_PROVIDER_VENDOR_ROOT=${resolve(repoRoot, 'temp', 'missing-network-provider-vendor').replaceAll('\\', '/')}`,
  ]);
  assert.equal(run.status, 0, `network_capability 不得要求 Native Provider vendor：${run.output}`);
  assert.doesNotMatch(run.output, /Crypto\.sources\.json/i,
    `network_capability 必须按注册表解析 Network SDK surface：${run.output}`);
  assert.doesNotMatch(run.output, /libuv|libcurl|civetweb|mbedtls/i,
    `network_capability 配置不得探测零依赖以外的 Provider：${run.output}`);
});

test('共享 unit source collector 在 WASM target 上选用 Platform WASM PAL', () => {
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempRoot = mkdtempSync(resolve(tempParent, 'platform-wasm-unit-source-'));
  try {
    for (const [lane, host] of [['native', 'windows'], ['wasm', 'wasm']]) {
      const result = executeLocalPalProbe(tempRoot, `${lane}.cmake`, `
set(OFSL_ROOT "${repoRoot.replaceAll('\\', '/')}")
set(OFSL_GENERATED_OUTPUT_ROOT "${repoRoot.replaceAll('\\', '/')}/generated")
set(OFSL_NATIVE_FACTS_MODE ON)
set(OFSL_TARGET_WASM ${lane === 'wasm' ? 'ON' : 'OFF'})
set(OFSL_MODULE_PAL_HOST ${host})
include("${repoRoot.replaceAll('\\', '/')}/cmake/ofsl-module.cmake")
ofsl_collect_native_unit_sources(platform selected_sources runtime_sources)
ofsl_collect_module_platform_libraries(platform platform_libraries)
message(STATUS "SELECTED_SOURCES=\${selected_sources}")
message(STATUS "RUNTIME_SOURCES=\${runtime_sources}")
message(STATUS "PLATFORM_LIBRARIES=\${platform_libraries}")
`);
      assert.equal(result.status, 0, result.output);
      const palSources = readLocalPalList(result.output, 'SELECTED_SOURCES')
        .filter((sourcePath) => sourcePath.replaceAll('\\', '/').includes('/cpp/pal/platform/'));
      assert.deepEqual(fileNames(palSources), [
        `app_directory_${host}.cpp`, `capability_list_${host}.cpp`,
        `environment_info_${host}.cpp`, `environment_${host}.cpp`, `process_info_${host}.cpp`,
        `runtime_info_${host}.cpp`, `system_info_${host}.cpp`,
      ]);
      assert.ok(palSources.every((sourcePath) => sourcePath.replaceAll('\\', '/')
        .includes(`/cpp/pal/platform/${host}/`)), result.output);
      assert.ok(readLocalPalFileNames(result.output, 'RUNTIME_SOURCES').includes('ofsn_runtime.cpp'));
      assert.deepEqual(readLocalPalList(result.output, 'PLATFORM_LIBRARIES'),
        lane === 'wasm' ? [] : ['advapi32', 'kernel32', 'ole32', 'shell32', 'user32']);
    }
    const splitUnits = [
      ['hardware', ['advapi32', 'iphlpapi', 'kernel32', 'psapi', 'setupapi']],
      ['secret_store', ['advapi32', 'kernel32']],
      ['app_shell', ['kernel32', 'shell32', 'user32']],
    ];
    for (const [unit, windowsLibraries] of splitUnits) {
      for (const [lane, host] of [['native', 'windows'], ['wasm', 'wasm']]) {
        const result = executeLocalPalProbe(tempRoot, `${unit}-${lane}.cmake`, `
set(OFSL_ROOT "${repoRoot.replaceAll('\\', '/')}")
set(OFSL_TARGET_WASM ${lane === 'wasm' ? 'ON' : 'OFF'})
set(OFSL_MODULE_PAL_HOST ${host})
include("${repoRoot.replaceAll('\\', '/')}/cmake/ofsl-module.cmake")
ofsl_collect_module_platform_libraries(${unit} platform_libraries)
message(STATUS "PLATFORM_LIBRARIES=\${platform_libraries}")
`);
        assert.equal(result.status, 0, result.output);
        assert.deepEqual(readLocalPalList(result.output, 'PLATFORM_LIBRARIES'),
          lane === 'wasm' ? [] : windowsLibraries);
      }
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('模块局部 PAL 声明按宿主与 Native/WASM 隔离并对旧模块保持空集', () => {
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempRoot = mkdtempSync(resolve(tempParent, 'module-pal-declaration-'));
  try {
    copyModuleCmakeFixtures(tempRoot);
    mkdirSync(resolve(tempRoot, 'ofsl', 'registry'), { recursive: true });
    writeFileSync(resolve(tempRoot, 'ofsl', 'registry', 'modules.json'),
      '{"modules":{"example_unit":{"family":"example"}}}\n', 'utf8');

    const windowsSource = writeLocalPalSource(tempRoot, 'isolatedunit', 'windows_provider.cpp');
    const linuxSource = writeLocalPalSource(tempRoot, 'isolatedunit', 'linux_provider.cpp');
    const wasmSource = writeLocalPalSource(tempRoot, 'isolatedunit', 'wasm_provider.cpp');
    writeLocalPalDeclaration(tempRoot, 'isolatedunit', {
      hosts: ['windows', 'linux', 'wasm'],
      nativeSources: { windows: [windowsSource], linux: [linuxSource] },
      nativeLibraries: { windows: ['synthetic_windows_system'], linux: ['synthetic_linux_system'] },
      wasmSources: [wasmSource],
      wasmLibraries: [],
    });
    const explicitEmptyWindowsSource = writeLocalPalSource(tempRoot, 'explicit_empty', 'windows_provider.cpp');
    const explicitEmptyWasmSource = writeLocalPalSource(tempRoot, 'explicit_empty', 'wasm_provider.cpp');
    writeLocalPalDeclaration(tempRoot, 'explicit_empty', {
      hosts: ['windows', 'wasm'],
      nativeSources: { windows: [explicitEmptyWindowsSource] },
      nativeLibraries: { windows: [] },
      wasmSources: [explicitEmptyWasmSource],
      wasmLibraries: [],
      emptySystemLibraries: 'bare',
    });
    writeLocalPalDeclaration(tempRoot, 'example_unit', {
      hosts: ['windows', 'wasm'],
      nativeSources: { windows: [writeLocalPalSource(tempRoot, 'example_unit', 'windows_provider.cpp')] },
      nativeLibraries: { windows: ['synthetic_windows_system'] },
      wasmSources: [writeLocalPalSource(tempRoot, 'example_unit', 'wasm_provider.cpp')],
      wasmLibraries: [],
    });
    writeLocalPalDeclaration(tempRoot, 'missingdecl', {
      hosts: ['windows'], nativeSources: { windows: undefined }, nativeLibraries: { windows: undefined },
    });
    writeLocalPalDeclaration(tempRoot, 'unknownhost', {
      hosts: ['windows'],
      nativeSources: { windows: [writeLocalPalSource(tempRoot, 'unknownhost', 'windows_provider.cpp')] },
      nativeLibraries: { windows: [] },
    });
    writeLocalPalDeclaration(tempRoot, 'missing_source', {
      hosts: ['windows'], nativeSources: { windows: ['missing_provider.cpp'] }, nativeLibraries: { windows: [] },
    });
    writeLocalPalDeclaration(tempRoot, 'wasm_system_library', {
      hosts: ['wasm'],
      wasmSources: [writeLocalPalSource(tempRoot, 'wasm_system_library', 'wasm_provider.cpp')],
      wasmLibraries: ['desktop_system'],
    });
    const outsideSource = resolve(tempRoot, 'outside_provider.cpp');
    writeFileSync(outsideSource, 'void ofsl_outside_fixture_source() {}\n', 'utf8');
    writeLocalPalDeclaration(tempRoot, 'outside_source', {
      hosts: ['windows'], nativeSources: { windows: [outsideSource] }, nativeLibraries: { windows: [] },
    });

    const legacy = runLocalPalProbe(tempRoot, 'legacyunit', 'native', 'windows');
    assert.equal(legacy.status, 0, legacy.output);
    assert.deepEqual(readLocalPalList(legacy.output, 'SELECTED_SOURCES'), []);
    assert.deepEqual(readLocalPalList(legacy.output, 'DECLARED_LIBRARIES'), []);
    assert.deepEqual(readLocalPalList(legacy.output, 'PLATFORM_LIBRARIES'), []);

    const expected = [
      ['windows', 'windows_provider.cpp', 'synthetic_windows_system'],
      ['linux', 'linux_provider.cpp', 'synthetic_linux_system'],
    ];
    for (const [host, source, library] of expected) {
      const result = runLocalPalProbe(tempRoot, 'isolatedunit', 'native', host);
      assert.equal(result.status, 0, result.output);
      assert.deepEqual(readLocalPalFileNames(result.output, 'SELECTED_SOURCES'), [source]);
      assert.deepEqual(readLocalPalList(result.output, 'DECLARED_LIBRARIES'), [library]);
      assert.deepEqual(readLocalPalList(result.output, 'PLATFORM_LIBRARIES'), [library]);
    }
    const wasm = runLocalPalProbe(tempRoot, 'isolatedunit', 'wasm', 'wasm');
    assert.equal(wasm.status, 0, wasm.output);
    assert.deepEqual(readLocalPalFileNames(wasm.output, 'SELECTED_SOURCES'), ['wasm_provider.cpp']);
    assert.deepEqual(readLocalPalList(wasm.output, 'PLATFORM_LIBRARIES'), []);

    for (const [lane, host, source] of [
      ['native', 'windows', 'windows_provider.cpp'],
      ['wasm', 'wasm', 'wasm_provider.cpp'],
    ]) {
      const result = runLocalPalProbe(tempRoot, 'explicit_empty', lane, host);
      assert.equal(result.status, 0, result.output);
      assert.deepEqual(readLocalPalFileNames(result.output, 'SELECTED_SOURCES'), [source]);
      assert.deepEqual(readLocalPalList(result.output, 'DECLARED_LIBRARIES'), []);
      assert.deepEqual(readLocalPalList(result.output, 'PLATFORM_LIBRARIES'), []);
    }

    const failures = [
      ['missingdecl', 'native', 'windows', /PAL declaration.*missing native windows|missing native windows.*PAL declaration/iu],
      ['missing_source', 'native', 'windows', /PAL native windows source is missing/iu],
      ['wasm_system_library', 'wasm', 'wasm', /WASM PAL declaration must not link system\s+libraries/iu],
      ['outside_source', 'native', 'windows', /source must stay within\s+module PAL root/iu],
      ['unknownhost', 'native', 'unknown_host', /unknown host|unsupported host/u],
      ['example_unit', 'native', 'windows', /registry family[\s\S]*module-local PAL|module-local PAL[\s\S]*registry family/iu],
      ['example_unit', 'wasm', 'wasm', /registry family[\s\S]*module-local PAL|module-local PAL[\s\S]*registry family/iu],
    ];
    for (const [moduleName, lane, host, pattern] of failures) {
      const result = runLocalPalProbe(tempRoot, moduleName, lane, host);
      assert.notEqual(result.status, 0, result.output);
      assert.match(result.output, pattern);
    }
    const familyLibraries = runLocalPalLibraryProbe(tempRoot, 'example_unit', 'native', 'windows');
    assert.notEqual(familyLibraries.status, 0, familyLibraries.output);
    assert.match(familyLibraries.output, /registry family[\s\S]*module-local PAL|module-local PAL[\s\S]*registry family/iu);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

function writeLocalPalSource(tempRoot, moduleName, fileName) {
  const moduleDir = resolve(tempRoot, 'cpp', 'pal', moduleName);
  mkdirSync(moduleDir, { recursive: true });
  const sourcePath = resolve(moduleDir, fileName);
  writeFileSync(sourcePath, 'void ofsl_test_fixture_source() {}\n', 'utf8');
  return sourcePath;
}

function writeLocalPalDeclaration(tempRoot, moduleName, declaration) {
  const moduleDir = resolve(tempRoot, 'cpp', 'pal', moduleName);
  mkdirSync(moduleDir, { recursive: true });
  const lines = [`set(OFSL_MODULE_PAL_HOSTS ${(declaration.hosts ?? []).join(' ')})`];
  const emptySystemLibraries = declaration.emptySystemLibraries ?? 'quoted';
  for (const host of (declaration.hosts ?? []).filter((candidate) => candidate !== 'wasm')) {
    const hostName = host.toUpperCase();
    appendLocalPalList(lines, `OFSL_MODULE_PAL_NATIVE_${hostName}_SOURCES`, declaration.nativeSources?.[host]);
    appendLocalPalList(lines, `OFSL_MODULE_PAL_NATIVE_${hostName}_SYSTEM_LIBRARIES`, declaration.nativeLibraries?.[host], emptySystemLibraries);
  }
  appendLocalPalList(lines, 'OFSL_MODULE_PAL_WASM_SOURCES', declaration.wasmSources);
  appendLocalPalList(lines, 'OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES', declaration.wasmLibraries, emptySystemLibraries);
  writeFileSync(resolve(moduleDir, 'CMakeLists.txt'), `${lines.join('\n')}\n`, 'utf8');
}

function appendLocalPalList(lines, name, values, emptySyntax = 'quoted') {
  if (values === undefined) return;
  if (values.length === 0) {
    lines.push(emptySyntax === 'bare' ? `set(${name})` : `set(${name} "")`);
    return;
  }
  lines.push(`set(${name}`);
  for (const value of values) lines.push(`  "${value.replaceAll('\\', '/')}"`);
  lines.push(')');
}

function runLocalPalProbe(tempRoot, moduleName, lane, host) {
  const script = `
set(OFSL_ROOT "${tempRoot.replaceAll('\\', '/')}")
set(OFSL_TARGET_WASM ${lane === 'wasm' ? 'ON' : 'OFF'})
set(OFSL_MODULE_PAL_HOST ${host})
include("${tempRoot.replaceAll('\\', '/')}/cmake/ofsl-module.cmake")
include("${tempRoot.replaceAll('\\', '/')}/cmake/ofsl-native-module.cmake")
if("${lane}" STREQUAL "native")
  ofsl_collect_module_family_sources(${moduleName} selected_sources)
  ofsl_collect_module_pal_declaration(${moduleName} native declared_sources declared_libraries ${host})
else()
  ofsl_collect_module_wasm_family_sources(${moduleName} selected_sources)
  ofsl_collect_module_pal_declaration(${moduleName} wasm declared_sources declared_libraries ${host})
endif()
ofsl_collect_module_platform_libraries(${moduleName} platform_libraries)
message(STATUS "SELECTED_SOURCES=\${selected_sources}")
message(STATUS "DECLARED_LIBRARIES=\${declared_libraries}")
message(STATUS "PLATFORM_LIBRARIES=\${platform_libraries}")
`;
  return executeLocalPalProbe(tempRoot, `${moduleName}-${lane}-${host}.cmake`, script);
}

function runLocalPalLibraryProbe(tempRoot, moduleName, lane, host) {
  const script = `
set(OFSL_ROOT "${tempRoot.replaceAll('\\', '/')}")
set(OFSL_TARGET_WASM ${lane === 'wasm' ? 'ON' : 'OFF'})
set(OFSL_MODULE_PAL_HOST ${host})
include("${tempRoot.replaceAll('\\', '/')}/cmake/ofsl-module.cmake")
include("${tempRoot.replaceAll('\\', '/')}/cmake/ofsl-native-module.cmake")
ofsl_collect_module_platform_libraries(${moduleName} platform_libraries)
`;
  return executeLocalPalProbe(tempRoot, `${moduleName}-platform-${lane}-${host}.cmake`, script);
}

function executeLocalPalProbe(tempRoot, fileName, script) {
  const scriptPath = resolve(tempRoot, fileName);
  writeFileSync(scriptPath, script, 'utf8');
  const run = spawnSync(resolveCmakeTools().cmake, ['-P', scriptPath], {
    cwd: repoRoot, encoding: 'utf8', shell: false,
  });
  return { ...run, output: `${run.stdout ?? ''}\n${run.stderr ?? ''}` };
}

function readLocalPalList(output, name) {
  const match = output.match(new RegExp(`${name}=([^\\r\\n]*)`, 'u'));
  assert.ok(match, `缺少 ${name} 输出：${output}`);
  return match[1].split(';').filter(Boolean);
}

function readLocalPalFileNames(output, name) {
  return readLocalPalList(output, name).map((sourcePath) => sourcePath.split(/[\\/]/u).at(-1));
}

function collectFamilyPlans(lane) {
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(resolve(tempParent, 'module-family-source-plan-'));
  try {
    const scriptPath = resolve(tempDir, 'probe.cmake');
    const collector = lane === 'wasm'
      ? 'ofsl_collect_module_wasm_family_sources'
      : 'ofsl_collect_module_family_sources';
    const migrationOption = lane === 'native'
      ? 'set(OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION ON)'
      : '';
    writeFileSync(scriptPath, `
set(OFSL_ROOT "${repoRoot.replaceAll('\\', '/')}")
${migrationOption}
include("${repoRoot.replaceAll('\\', '/')}/cmake/ofsl-module.cmake")
foreach(module IN ITEMS network_capability network_dns network_tcp network_udp network_http network_websocket network_server network_quic)
  ${collector}(\${module} sources)
  message(STATUS "PLAN_\${module}=\${sources}")
endforeach()
`, 'utf8');
    const run = spawnSync(resolveCmakeTools().cmake, ['-P', scriptPath], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    const plans = parsePlans(`${run.stdout}\n${run.stderr}`);
    return { plans };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function configureRootCmake(prefix, cmakeArguments) {
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(resolve(tempParent, prefix));
  const buildDir = resolve(tempDir, 'build');
  try {
    const run = spawnSync(resolveCmakeTools().cmake, [
      '-S', repoRoot,
      '-B', buildDir,
      ...cmakeArguments,
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    return { ...run, output: `${run.stdout}\n${run.stderr}` };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function parsePlans(output) {
  return parseEntries(output, 'PLAN');
}

function normalizeCmakeDiagnostics(output) {
  return String(output).replace(/\r\n?|\n/gu, ' ').replace(/\s+/gu, ' ').trim();
}

function functionBody(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `缺少 CMake 函数：${signature}`);
  const end = source.indexOf('\nendfunction()', start);
  assert.notEqual(end, -1, `无法定位 CMake 函数结束：${signature}`);
  return source.slice(start, end + '\nendfunction()'.length);
}

function parseEntries(output, prefix) {
  return Object.fromEntries([...output.matchAll(new RegExp(`${prefix}_([a-z0-9_]+)=([^\\r\\n]*)`, 'g'))]
    .map((match) => [match[1], match[2].split(';').filter(Boolean)]));
}

function fileNames(paths) {
  return paths.map((path) => path.split(/[\\/]/).at(-1)).sort();
}
