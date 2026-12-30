import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { checkTemplateContracts, parseTemplateHeader } from '@openfsn/codegen-kit';
import { repoRoot } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { resolveOfslLayoutPath, resolveOfslOutputLayoutBinding } from '../../scripts/lib/ofsl-output-layout.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildDeferredOperationModel } from '../../scripts/generator/lib/deferred-operation-model.mjs';
import {
  buildNativeExportSurface,
  collectCHeaderSymbolsFromSource,
  parseNativeExportDefinition,
} from '../../scripts/generator/lib/emit-context-native-exports.mjs';
import { createGeneratedCSymbolRegistry } from '../../scripts/generator/lib/emit-context-v2-projection.mjs';
import { listActiveModuleNames, loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { OLD_SURFACE_EXPECTED } from '../migration/v2/inventoryModel.mjs';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';

const outputLayout = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });

test('RFC-0031 共享 authority 与 policy 从正式头进入导出且不进入 Foundation leaf', () => {
  const baseAuthoritySymbols = collectHeaderSymbols('cpp/runtime/ofsn_authority.h');
  const policySymbols = collectHeaderSymbols('cpp/runtime/ofsn_policy.h');
  assert.equal(baseAuthoritySymbols.length, 10, 'accepted R1 必须提供十个共享入口');
  assert.equal(policySymbols.length, 5, 'ofsn_policy.h 必须提供五个受管策略入口');
  const authoritySymbols = [...baseAuthoritySymbols, ...policySymbols];
  const surface = buildNativeExportSurface({ moduleName: 'authority_contract', isFoundation: false });
  assert.deepEqual(surface.authoritySymbols, authoritySymbols);
  for (const symbol of authoritySymbols) {
    assert.equal(surface.symbols.filter((entry) => entry === symbol).length, 1,
      `${symbol} 必须由共享公开头机械导出一次`);
  }
  const foundation = buildNativeExportSurface({ moduleName: 'foundation', isFoundation: true });
  assert.deepEqual(foundation.authoritySymbols, []);
  assert.equal(foundation.symbols.some((symbol) => authoritySymbols.includes(symbol)), false);
});

test('Native DEF parser 拒绝重复的空 EXPORTS 段', () => {
  assert.throws(
    () => parseNativeExportDefinition('EXPORTS\n\nEXPORTS\n', '重复空段 fixture'),
    /重复空段 fixture must contain exactly one EXPORTS section/u,
  );
});

test('async canonical C symbol 在 Native export surface 中恰好一次', () => {
  const cSymbol = 'ofsn_network_capability_info';
  const profile = loadModulesRegistry().modules.network_capability;
  const failures = [];
  const generatedCSymbols = createGeneratedCSymbolRegistry();
  let surface;
  try {
    const context = buildEmitContext({
      idl: readJson(profile.idl),
      requestedModuleName: 'network_capability',
      sdkSurface: profile.sdkSurface,
      sdkTargetIds: profile.sdkTargets,
      coreBinding: profile.coreBinding ?? 'method_value',
      generatedCSymbols,
    }, failures);
    assert.ok(context, failures.join('\n'));
    assert.deepEqual(failures, []);
    surface = context.nativeExportSurface;
  } finally {
    generatedCSymbols.clear();
  }

  assert.equal(surface.moduleSymbols.filter((symbol) => symbol === cSymbol).length, 1);
  assert.throws(() => buildNativeExportSurface({
    moduleName: 'network_capability',
    isFoundation: true,
    functions: [
      { cAbi: { cName: cSymbol } },
      { cAbi: { cName: cSymbol } },
    ],
  }), /C symbol is duplicated: ofsn_network_capability_info/,
  '不同逻辑操作的同名 canonical C symbol 必须继续 fail-fast');
});

test('Native export surface consumes generic and deferred operationModel.symbols', () => {
  const genericSymbols = {
    start: 'ofsn_udp_socket_read',
    poll: 'ofsn_udp_socket_read_operation_poll',
    take: 'ofsn_udp_socket_read_operation_take_info_json',
    payloadTake: 'ofsn_udp_socket_read_operation_take_payload_bytes',
    cancel: 'ofsn_udp_socket_read_operation_cancel',
    destroy: 'ofsn_udp_socket_read_operation_destroy',
  };
  const deferred = buildDeferredOperationModel({
    moduleName: 'language',
    functionName: 'trans',
    cSymbol: 'ofsn_language_trans',
  });
  const surface = buildNativeExportSurface({
    moduleName: 'operation_symbols',
    isFoundation: true,
    functions: [
      { cAbi: { cName: genericSymbols.start }, operationModel: { symbols: genericSymbols } },
      {
        isDeferredOperation: true,
        cAbi: { cName: 'ofsn_language_trans' },
        operationModel: { symbols: deferred.symbols },
      },
    ],
  });

  assert.deepEqual(surface.moduleSymbols, [
    'ofsn_udp_socket_read',
    'ofsn_udp_socket_read_operation_poll',
    'ofsn_udp_socket_read_operation_take_info_json',
    'ofsn_udp_socket_read_operation_take_payload_bytes',
    'ofsn_udp_socket_read_operation_cancel',
    'ofsn_udp_socket_read_operation_destroy',
    'ofsn_language_trans_operation_start',
    'ofsn_language_trans_operation_request_take',
    'ofsn_language_trans_operation_complete',
    'ofsn_language_trans_operation_poll',
    'ofsn_language_trans_operation_take',
    'ofsn_language_trans_operation_cancel',
    'ofsn_language_trans_operation_destroy',
  ]);
});

test('Windows Native DEF、C header 与 WASM 均由同一 canonical C ABI 投影约束', () => {
  const registry = loadModulesRegistry();
  const failures = [];
  const generatedCSymbols = createGeneratedCSymbolRegistry();
  const modules = listActiveModuleNames(failures);
  assert.deepEqual(failures, []);
  assert.equal(modules.length, 15, 'active15 范围漂移');

  try {
    for (const moduleName of modules) {
      const profile = registry.modules[moduleName];
      const context = buildEmitContext({
        idl: readJson(profile.idl),
        requestedModuleName: moduleName,
        sdkSurface: profile.sdkSurface,
        sdkTargetIds: profile.sdkTargets,
        coreBinding: profile.coreBinding ?? 'method_value',
        generatedCSymbols,
      }, failures);
      assert.ok(context, `${moduleName} emit context 缺失`);
      assert.deepEqual(failures, [], `${moduleName} 公开 C ABI 投影非法`);

      const surface = context.nativeExportSurface;
      const defSymbols = readDefSymbols(`dist/cpp/${moduleName}/ofsn_${moduleName}.def`);
      assert.deepEqual(defSymbols, surface.symbols, `${moduleName} DEF 必须精确来自唯一 native export surface`);

      const headerSymbols = moduleName === 'foundation'
        ? collectFoundationHeaderSymbols()
        : collectHeaderSymbols(`cpp/c_api/ofsn_${moduleName}.h`);
      const expectedHeaderSymbols = moduleName === 'foundation'
        ? surface.foundationSymbols
        : surface.moduleSymbols;
      assert.equal(new Set(headerSymbols).size, headerSymbols.length, `${moduleName} C header 不得重复声明符号`);
      assert.deepEqual([...headerSymbols].sort(), [...expectedHeaderSymbols].sort(), `${moduleName} C header/DEF C ABI 漂移`);

      const wasmSymbols = readWasmSymbols(`dist/wasm/${moduleName}/exports.cmake`);
      const expectedWasmSymbols = moduleName === 'foundation'
        ? surface.foundationSymbols
        : surface.symbols;
      assert.deepEqual(wasmSymbols, expectedWasmSymbols, `${moduleName} WASM export/DEF C ABI 漂移`);
      assert.equal(new Set(wasmSymbols).size, wasmSymbols.length, `${moduleName} WASM export 不得重复`);
      for (const symbol of surface.moduleSymbols) {
        assert.equal(wasmSymbols.filter((candidate) => candidate === symbol).length, 1,
          `${moduleName} 方法 export 必须恰好一次：${symbol}`);
      }
      for (const symbol of surface.foundationSymbols) {
        assert.equal(wasmSymbols.filter((candidate) => candidate === symbol).length, 1,
          `${moduleName} Runtime ABI export 必须恰好一次：${symbol}`);
      }
      const retired = OLD_SURFACE_EXPECTED.find((entry) => entry.path === `dist/wasm/${moduleName}/exports.cmake`);
      for (const token of retired?.legacyTokens ?? []) {
        assert.equal(wasmSymbols.includes(token.slice(1)), false,
          `${moduleName} WASM export 不得保留 retired token：${token}`);
      }
    }
  } finally {
    generatedCSymbols.clear();
  }
});

test('RFC-0029 首阶段 Generator 模板 exact-set 与唯一 schema map 字段契约闭合', async () => {
  const contract = readJson('generator/src/idlc-schema-map.json');
  const templateGroups = readJson('ofsl/registry/sdk-targets.json').templateGroups;
  const expectedTemplatePaths = new Set([
    ...Object.values(templateGroups).flat(),
    'generator/templates/ts_sdk/sdk-owner.ejs',
    'generator/templates/cpp_sdk/sdk-owner.hpp.ejs',
  ]);
  assert.deepEqual(
    [...new Set(contract.templates.map(({ path }) => path))].sort(),
    [...expectedTemplatePaths].sort(),
    'RFC-0029 首阶段 schema map 必须精确覆盖 registry 模板组与 TS/C++ owner 模板',
  );
  assert.equal(contract.templates.length, expectedTemplatePaths.size, 'template map 不得包含重复条目');
  const allTemplates = await checkTemplateContracts({
    root: repoRoot,
    templateSearchRoot: 'generator/templates',
    schemaMap: contract,
  });
  assert.equal(allTemplates.checked, contract.templates.length, 'template contract 检查范围漂移');
  assert.deepEqual(allTemplates.failures, [], '全量模板 header/schema map 闭合失败');
  const expectedWasmFields = [
    'module',
    'contract.globalSymbols',
    'services.*.lifecycle',
    'services.*.functions',
  ];
  const wasmEntry = contract.templates.find((entry) => entry.path === 'generator/templates/wasm/exports.cmake.ejs');
  assert.ok(wasmEntry, 'WASM exports template 必须登记在唯一 schema map');
  assert.ok(
    contract.templates.some((entry) => entry.path === 'generator/templates/cpp_sdk/MatrixMain.cpp.ejs'),
    '公共 C++ MatrixMain 必须登记在唯一 schema map',
  );
  const wasmHeader = parseTemplateHeader(resolve(repoRoot, wasmEntry.path), { label: wasmEntry.path });
  assert.deepEqual(wasmEntry.reads_fields, expectedWasmFields, 'WASM schema map 必须声明 schema 字段并集');
  assert.deepEqual(wasmHeader.readsFields, expectedWasmFields, 'WASM template header 必须声明 schema 字段并集');
});

test('active14 每个 multi-WASM 单元链接并导出同一 Foundation Runtime ABI', () => {
  const runtimeSymbols = collectFoundationHeaderSymbols();
  assert.deepEqual(runtimeSymbols, [
    'ofsn_alloc', 'ofsn_free', 'ofsn_status_message_get', 'ofsn_status_name_get',
    'ofsn_random_fill', 'ofsn_version_get', 'ofsn_capability_query',
  ], 'Foundation IDL/runtime header 必须冻结唯一 7 项跨实例 Runtime ABI');

  const runtime = readText('cpp/runtime/ofsn_runtime.cpp');
  for (const symbol of runtimeSymbols) {
    assert.match(runtime, new RegExp(`\\b${symbol}\\s*\\([^;{}]*\\)\\s*\\{`, 's'), `${symbol} 必须由唯一 Runtime 定义`);
  }
  const cmake = readModuleCmake();
  const wasmFunction = cmakeFunction(cmake, 'ofsl_add_wasm_module');
  assert.match(wasmFunction, /ofsl_collect_native_unit_sources\(\$\{module_name\} _unused_native_sources _runtime_sources\)/, '每个 WASM 实例必须收集模块 Runtime 源集');
  assert.match(wasmFunction, /target_sources\(ofsl_\$\{module_name\}_wasm PRIVATE \$\{_runtime_sources\}\)/, '每个 WASM 实例必须真正编译并链接 Foundation Runtime 源集');

  const registry = loadModulesRegistry();
  const failures = [];
  const generatedCSymbols = createGeneratedCSymbolRegistry();
  try {
    for (const moduleName of listActiveModuleNames(failures)) {
      const profile = registry.modules[moduleName];
      const context = buildEmitContext({
        idl: readJson(profile.idl), requestedModuleName: moduleName, sdkSurface: profile.sdkSurface,
        sdkTargetIds: profile.sdkTargets, coreBinding: profile.coreBinding ?? 'method_value', generatedCSymbols,
      }, failures);
      assert.ok(context, `${moduleName} emit context 缺失`);
      const wasmSymbols = readWasmSymbols(`dist/wasm/${moduleName}/exports.cmake`);
      const missing = runtimeSymbols.filter((symbol) => !wasmSymbols.includes(symbol));
      assert.deepEqual(missing, [], `${moduleName} requiredRuntimeExports 差集必须为 0`);
      assert.deepEqual(wasmSymbols, context.nativeExportSurface.symbols, `${moduleName} WASM/DEF 必须共享 export surface`);
    }
    assert.deepEqual(failures, []);
  } finally {
    generatedCSymbols.clear();
  }
});

test('Foundation C ABI、Emscripten token 与 exports.cmake 保持机械映射', () => {
  const nativeSymbols = buildFoundationNativeSurface();
  const expectedTokens = nativeSymbols.map((symbol) => `_${symbol}`);
  assert.deepEqual(nativeSymbols, [
    'ofsn_alloc', 'ofsn_free', 'ofsn_status_message_get', 'ofsn_status_name_get',
    'ofsn_random_fill', 'ofsn_version_get', 'ofsn_capability_query',
  ], 'Foundation Runtime ABI 必须保持裸 C symbol SSOT');
  assert.equal(nativeSymbols.some((symbol) => symbol.startsWith('_')), false,
    'nativeExportSurface 不得承载 Emscripten 下划线');
  assert.equal(new Set(expectedTokens).size, expectedTokens.length,
    'Emscripten token 不得重复');
  assert.equal(expectedTokens.some((symbol) => symbol.startsWith('__')), false,
    'Emscripten token 不得出现双下划线');

  const cmakeSource = readText('dist/wasm/foundation/exports.cmake');
  assert.deepEqual(readWasmSymbolsFromSource(cmakeSource), nativeSymbols,
    'exports.cmake 必须由裸 C symbol 机械补一个下划线');
  assert.doesNotMatch(cmakeSource, /"_free"/, 'Foundation 不得导出 Emscripten private free');
});

test('Windows Native export 配置不再消费历史手写 DEF，并保留 26 个旧面负例', () => {
  const cmake = readModuleCmake();
  const exportFunction = cmakeFunction(cmake, 'ofsl_attach_native_export_surface');
  const registration = cmakeFunction(cmake, 'ofsl_register_native_export_inputs');
  assert.match(registration, /set_property\(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS \$\{_export_inputs\}\)/u,
    '共享 owner 必须将全部导出输入注册为 CMake 重配依赖');
  assert.match(registration, /\$\{OFSL_GENERATED_OUTPUT_ROOT\}\/cpp\/\$\{module_name\}\/ofsn_\$\{module_name\}\.def/u,
    'Native target 必须消费当前输出布局的 Generator DEF');
  assert.match(exportFunction, /ofsl_register_native_export_inputs\(\$\{module_name\} _exports_def\)/u,
    '单 unit 必须复用共享输入注册 owner');
  assert.match(exportFunction, /target_sources\(\$\{target\} PRIVATE "\$\{_exports_def\}"\)/u,
    '单 unit 必须链接共享 owner 返回的 Generator DEF');
  const groupFunction = cmakeFunction(readText('cmake/ofsl-native-plan.cmake'), 'ofsl_add_native_library_group');
  assert.match(groupFunction, /foreach\(_unit IN LISTS _units\)[\s\S]*?ofsl_register_native_export_inputs\(\$\{_unit\} _unit_def\)\s*file\(STRINGS "\$\{_unit_def\}" _unit_exports\)/u,
    'library group 必须逐 unit 注册同一输入集合后才读取其 DEF');
  assert.match(groupFunction, /file\(CONFIGURE OUTPUT "\$\{_def\}"[\s\S]*?target_sources\(\$\{_target\} PRIVATE "\$\{_def\}"\)/u,
    'library group 必须链接由各 unit 当前 DEF 合并的导出表');
  assert.doesNotMatch(cmake, /tests\/\$\{module_name\}\/native\/exports\.def/, '不得再消费历史 tests DEF');
  assert.equal(existsSync(resolve(repoRoot, 'tests/crypto/native/exports.def')), false, '不得残留手写 crypto DEF');

  assert.equal(OLD_SURFACE_EXPECTED.length, 26, '旧面清单必须保持 13 模块×2 路径');
  for (const { path, legacyTokens } of OLD_SURFACE_EXPECTED) {
    const source = readText(path);
    for (const token of legacyTokens) {
      assert.doesNotMatch(source, new RegExp(`\\b${escapeRegExp(token)}\\b`), `${path} 不得导出旧面 ${token}`);
    }
  }

  const cryptoDef = readDefSymbols('dist/cpp/crypto/ofsn_crypto.def');
  for (const legacy of ['ofsn_crypto_encrypt', 'ofsn_crypto_decrypt', 'ofsn_crypto_random_bytes', 'ofsn_random_bytes', 'ofsn_status_message', 'ofsn_status_name']) {
    assert.equal(cryptoDef.includes(legacy), false, `crypto DEF 不得保留 ${legacy}`);
  }
  for (const current of ['ofsn_alloc', 'ofsn_free', 'ofsn_random_fill', 'ofsn_status_message_get', 'ofsn_status_name_get', 'ofsn_version_get', 'ofsn_capability_query']) {
    assert.equal(cryptoDef.includes(current), true, `crypto DEF 缺少受管 Runtime ABI ${current}`);
  }
});

test('共享 Native 导出输入完整注册，变更自动重配且缺失输入 fail-fast', (t) => {
  const tools = resolveCmakeTools();
  if (!tools.ninja) return t.skip('自动重配验证需要已有 Ninja');
  mkdirSync(resolve(repoRoot, 'temp'), { recursive: true });
  const fixture = mkdtempSync(resolve(repoRoot, 'temp/native-export-surface-'));
  t.after(() => {
    assert.equal(lstatSync(fixture).isSymbolicLink(), false, '只允许清理本测试创建的普通目录');
    rmSync(fixture, { recursive: true });
  });
  writeFileSync(resolve(fixture, 'README.md'), '本目录由 Native export surface 测试独占创建，保存无编译重配夹具，测试结束后仅清理本目录。\n');
  const generated = resolve(fixture, 'generated');
  const runtimeHeaders = ['alloc', 'abi', 'authority', 'context', 'policy', 'random', 'status']
    .map((name) => `cpp/runtime/ofsn_${name}.h`);
  const inputsFor = (moduleName) => [
    `ofsl/idl/${moduleName}/${moduleName}.json`,
    `generated/cpp/${moduleName}/ofsn_${moduleName}.def`,
    ...runtimeHeaders,
    ...(moduleName === 'foundation' ? [] : [`cpp/c_api/ofsn_${moduleName}.h`]),
  ].map((path) => resolve(fixture, path));
  const expected = [...inputsFor('crypto'), ...inputsFor('foundation')];
  const uniqueInputs = [...new Set(expected)];
  for (const path of uniqueInputs) {
    mkdirSync(resolve(path, '..'), { recursive: true });
    writeFileSync(path, path.endsWith('.def') ? 'EXPORTS\n  ofsn_alloc\n' : '\n');
  }
  const cmakePath = (path) => path.replaceAll('\\', '/');
  writeFileSync(resolve(fixture, 'CMakeLists.txt'), `cmake_minimum_required(VERSION 3.20)
project(native_export_inputs NONE)
set(OFSL_ROOT "${cmakePath(repoRoot)}")
include("${cmakePath(resolve(repoRoot, 'cmake/ofsl-native-module.cmake'))}")
set(OFSL_ROOT "${cmakePath(fixture)}")
set(OFSL_OUTPUT_BASE_ROOT "${cmakePath(fixture)}")
set(OFSL_GENERATED_OUTPUT_ROOT "${cmakePath(generated)}")
add_custom_target(export_probe)
add_custom_target(foundation_probe)
ofsl_attach_native_export_surface(export_probe crypto)
ofsl_attach_native_export_surface(foundation_probe foundation)
get_property(inputs DIRECTORY PROPERTY CMAKE_CONFIGURE_DEPENDS)
file(WRITE "${cmakePath(resolve(fixture, 'inputs.txt'))}" "\$\{inputs\}")
file(APPEND "${cmakePath(resolve(fixture, 'configures.txt'))}" "configured\\n")
`);
  const invoke = (args) => spawnSync(tools.cmake, args, {
    cwd: fixture, encoding: 'utf8', shell: false, windowsHide: true, timeout: 30_000,
  });
  const assertSuccess = (result) => assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const build = resolve(fixture, 'build');
  assertSuccess(invoke(['-S', fixture, '-B', build, '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`]));
  assert.deepEqual(readFileSync(resolve(fixture, 'inputs.txt'), 'utf8').split(';'), expected.map(cmakePath),
    '真实 CMake 注册必须精确包含 IDL、当前布局 DEF、全部 Runtime headers 与非 foundation 模块头');
  for (const [index, input] of uniqueInputs.entries()) {
    writeFileSync(input, `${readFileSync(input, 'utf8')}\n`);
    const rebuilt = invoke(['--build', build, '--target', 'export_probe']);
    assertSuccess(rebuilt);
    assert.match(rebuilt.stdout, /Re-running CMake/u, `${input} 变更必须真正触发重配`);
    assert.equal(readFileSync(resolve(fixture, 'configures.txt'), 'utf8').trim().split('\n').length, index + 2);
  }
  for (const input of uniqueInputs) {
    const content = readFileSync(input);
    rmSync(input);
    const missing = invoke(['-S', fixture, '-B', build]);
    assert.notEqual(missing.status, 0, `${input} 缺失必须拒绝配置`);
    assert.match(`${missing.stdout}\n${missing.stderr}`, /generated native export input is missing/u);
    assert.ok(`${missing.stdout}\n${missing.stderr}`.includes(cmakePath(input)), '拒绝信息必须定位真实缺失输入');
    writeFileSync(input, content);
  }
});

test('C header 导出提取只接受完整函数声明，不把类型或函数指针 typedef 写入 DEF', () => {
  const symbols = collectCHeaderSymbolsFromSource(`
typedef int32_t ofsn_status_t;
typedef enum ofsn_log_level { OFSN_LOG_INFO = 1 } ofsn_log_level_t;
typedef struct ofsn_context ofsn_context_t;
typedef ofsn_status_t (*ofsn_log_sink_t)(const char* record, uint64_t record_len);
ofsn_status_t ofsn_context_create(const uint8_t* json, uint64_t json_len, ofsn_context_t** out_context);
const char* ofsn_status_message_get(ofsn_status_t status);
`, 'strict-parser-fixture');
  assert.deepEqual(symbols, ['ofsn_context_create', 'ofsn_status_message_get']);
});

function collectFoundationHeaderSymbols() {
  const foundation = readJson('ofsl/idl/foundation/foundation.json');
  const headers = [...new Set((foundation.contract?.globalSymbols ?? []).map((symbol) => symbol.header))];
  return headers.flatMap((header) => collectHeaderSymbols(`cpp/runtime/ofsn_${header}.h`));
}

function buildFoundationNativeSurface() {
  const registry = loadModulesRegistry();
  const failures = [];
  const generatedCSymbols = createGeneratedCSymbolRegistry();
  try {
    const profile = registry.modules.foundation;
    const context = buildEmitContext({
      idl: readJson(profile.idl),
      requestedModuleName: 'foundation',
      sdkSurface: profile.sdkSurface,
      sdkTargetIds: profile.sdkTargets,
      coreBinding: profile.coreBinding ?? 'method_value',
      generatedCSymbols,
    }, failures);
    assert.ok(context, 'foundation emit context 缺失');
    assert.deepEqual(failures, [], 'foundation native export surface 非法');
    return context.nativeExportSurface.foundationSymbols;
  } finally {
    generatedCSymbols.clear();
  }
}

function collectHeaderSymbols(path) {
  return collectCHeaderSymbolsFromSource(readText(path), path);
}

function readDefSymbols(path) {
  return parseNativeExportDefinition(readText(path), path);
}

function readWasmSymbols(path) {
  return readWasmSymbolsFromSource(readText(path));
}

function readWasmSymbolsFromSource(source) {
  return [...source.matchAll(/"_(ofsn_[a-z][a-z0-9_]*)"/g)].map((match) => match[1]);
}

function cmakeFunction(source, name) {
  const start = source.indexOf(`function(${name}`);
  assert.notEqual(start, -1, `CMake 缺少 ${name}`);
  const end = source.indexOf('endfunction()', start);
  assert.notEqual(end, -1, `CMake ${name} 未闭合`);
  return source.slice(start, end + 'endfunction()'.length);
}

function readText(path) {
  return readFileSync(resolveOfslLayoutPath(outputLayout, path), 'utf8');
}

function readModuleCmake() {
  return [
    readText('cmake/ofsl-module.cmake'),
    readText('cmake/ofsl-native-module.cmake'),
  ].join('\n');
}

function readJson(path) {
  return JSON.parse(readText(path));
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
