import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const root = resolve(import.meta.dirname, '..', '..');
const registry = readJson('ofsl/registry/modules.json');
const units = registry.sdkCompositions?.ofstd?.contractUnits;
const coreVectorUnits = new Set(['numeric', 'math', 'binary']);
const expectedDriverSources = new Map([
  ['numeric', ['cpp_main.cpp']],
  ['math', ['cpp_main.cpp']],
  ['binary', ['cpp_main.cpp']],
  ['memory_buffer', []],
  ['text_codec', []],
  ['collections', ['typed_sdk_smoke.cpp']],
  ['time', ['cpp_main.cpp']],
  ['deterministic_random', ['cpp_main.cpp']],
  ['atomic', ['cpp_main.cpp']],
  ['synchronization', ['cpp_main.cpp']],
  ['execution', ['cpp_main.cpp']],
  ['debug', []],
]);
const cmakeSource = readText('cmake/ofsl-native-module.cmake');
const cmakeNativeSourceSet = inspectCmakeNativeSourceSet(cmakeSource);
const executionCoreHeader = readText('cpp/core/execution/execution_core.h');
const executionCapiAnchor = readText('cpp/core/execution/execution_generated_core_anchor.cpp');

assert.deepEqual(units, [
  'foundation', 'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections', 'time',
  'deterministic_random', 'atomic', 'synchronization', 'execution', 'debug',
], 'OFSTD active unit 顺序必须来自唯一 modules registry');
assert.deepEqual([...expectedDriverSources.keys()], units.slice(1),
  'OFSTD active Native driver policy 必须精确覆盖 12 个非 Foundation unit');
assert.deepEqual(cmakeNativeSourceSet.duplicatePaths, [],
  'CMake Native target 不得重复定义同一相对 source 路径');
assert.deepEqual(cmakeNativeSourceSet.uniquePaths, ['cpp_main.cpp', 'resource_sdk_smoke.cpp', 'typed_sdk_smoke.cpp'],
  'CMake Native ancillary source 集合漂移');

assertMatrixBuildOwners(units);
assertNativeTargetFactories();
assert.deepEqual(inspectExecutionCoreContract(executionCoreHeader, executionCapiAnchor), [],
  'Execution Core/C API prepare-commit 合同漂移');

for (const unit of units.filter((name) => name !== 'foundation')) {
  const idl = readJson(`ofsl/idl/${unit}/${unit}.json`);
  const files = findNativeCppFiles(unit);
  assert.deepEqual(
    files,
    expectedDriverSources.get(unit).map((name) => `tests/${unit}/native/${name}`),
    `${unit} active Native driver/source 集合漂移`,
  );
  for (const file of files) {
    const name = file.split('/').at(-1);
    assert.ok(cmakeNativeSourceSet.pathSet.has(name), `${file} 未由 CMake Native target 受管编译`);
    const source = readText(file);
    if (name === 'typed_sdk_smoke.cpp') {
      assert.deepEqual([
        ...inspectTypedSdkSource({ unit, source }),
        ...inspectDeletedMethodReferences({ idl, source }),
      ], [],
        `${file} typed SDK Native surface 不闭合`);
      continue;
    }
    const issues = inspectNativeSource({ unit, idl, source, matrix: name === 'cpp_main.cpp' });
    if (unit === 'execution' && name === 'cpp_main.cpp') {
      issues.push(...inspectExecutionDriver(source));
    }
    if (name === 'cpp_main.cpp' && coreVectorUnits.has(unit)) {
      issues.push(...inspectIdlCoreDispatch({ unit, idl, source }));
    }
    assert.deepEqual(issues, [],
      `${file} Native v2 surface 不闭合`);
  }
}

assertCollectionsArtifactClosure();
assertPortableRuntimeArtifacts();

assert.deepEqual(inspectSharedDriver(readText('tests/framework/native/json_line_driver.h')), [],
  'shared Native driver 不得回退 Foundation 旧全局面');
assertSelfProof();
const driverCount = [...expectedDriverSources.values()].reduce((count, files) => count + files.length, 0);
console.log(`[OFSTD active Native drivers] units=${units.length} drivers=${driverCount} nativeTargets=${units.length * 2 + driverCount} legacyCollectionsCrud=0`);
if (process.argv.includes('--compile')) compileActiveNativeTargets(units);

function assertMatrixBuildOwners(activeUnits) {
  const aggregate = readJson('tests/modules/ofstd/matrix.manifest.json');
  assert.deepEqual(aggregate.suites, activeUnits.map((unit) => unit.replace('deterministic_random', 'deterministic-random')),
    'OFSTD aggregate matrix suites 必须由 active 13 units 派生');
  for (const unit of activeUnits) {
    const manifest = readJson(unit === 'foundation'
      ? 'tests/modules/ofstd/matrix.manifest.json'
      : `tests/modules/ofstd/${unit}.matrix.manifest.json`);
    assert.deepEqual(manifest.tier1, ['wasm', 'cpp'], `${unit} active matrix adapters 漂移`);
    assert.deepEqual(manifest.tier2, [], `${unit} frozen adapters 不得进入默认 matrix`);
    assert.deepEqual(manifest.build, {
      wasm: 'scripts/wasm/build-module-wasm.mjs',
      native: 'scripts/native/build-module-native.mjs',
    }, `${unit} matrix build owner 漂移`);
  }
}

function assertNativeTargetFactories() {
  const nativeBuild = readText('scripts/native/build-module-native.mjs');
  const factories = [
    ['cpp_main.cpp', 'cpp_test'],
    ['resource_sdk_smoke.cpp', 'resource_test'],
    ['typed_sdk_smoke.cpp', 'typed_test'],
  ];
  for (const [sourceName, targetSuffix] of factories) {
    assert.ok(cmakeNativeSourceSet.pathSet.has(sourceName),
      `CMake Native factory 缺少 ${sourceName}`);
    assert.match(cmakeSource, new RegExp(`foreach\\(_kind\\s+IN\\s+ITEMS[^\\n]*\\b${targetSuffix}\\b[\\s\\S]*?ofsl_native_unit_auxiliary_target\\(\\$\\{module_name\\}\\s+\\$\\{_kind\\}\\s+_module_\\$\\{_kind\\}_target\\)`),
      `CMake Native factory 缺少 ${targetSuffix}`);
    assert.match(cmakeSource, new RegExp(`add_executable\\(\\$\\{_module_${targetSuffix}_target\\}`),
      `CMake Native target 缺少 ${targetSuffix}`);
    assert.match(nativeBuild, new RegExp(escapeRegExp(sourceName)),
      `Native build selector 缺少 ${sourceName}`);
    assert.match(nativeBuild, new RegExp(`ofsl_\\$\\{moduleName\\}_${targetSuffix}`),
      `Native build selector 缺少 ${targetSuffix}`);
  }
}

function assertCollectionsArtifactClosure() {
  const idl = readJson('ofsl/idl/collections/collections.json');
  const types = Object.fromEntries(['Value', 'List', 'Deque'].map((name) => [name, idl.types[name]?.kind]));
  assert.deepEqual(types, { Value: 'struct', List: 'struct', Deque: 'resource' },
    'Collections artifact owner 必须消费 frozen typed/Deque contract');
  assert.equal(idl.types.Map, undefined, 'Collections 不得保留已拆出的 Map');
  assert.equal(idl.types.Set, undefined, 'Collections 不得保留已拆出的 Set');
  const functions = idl.services.Collections.functions;
  const deleted = Object.entries(functions).filter(([, fn]) => fn.action === 'delete').map(([name]) => name);
  assert.deepEqual(deleted, [], 'Collections 已淘汰旧 public resource lifecycle/CRUD tombstone');

  const nativeBuild = readText('scripts/native/build-module-native.mjs');
  const runtimeMatrix = readText('tests/collections/checkRuntimeMatrix.mjs');
  const negativeCapability = readText('tests/ofstd/negative/check-negative-capability.mjs');
  const parity = readText('tests/ofstd/wasm/check-parity.mjs');
  assert.match(cmakeSource, /tests\/\$\{module_name\}\/native\/typed_sdk_smoke\.cpp/,
    'CMake 必须从唯一 module test source 约定生成 typed SDK target');
  assert.match(cmakeSource, /OUTPUT_NAME "\$\{module_name\}_typed_test"/,
    'CMake typed SDK artifact 名必须唯一');
  assert.match(nativeBuild, /typed_sdk_smoke\.cpp/,
    'Native build wrapper 必须机械发现 typed SDK source');
  assert.match(nativeBuild, /ofsl_\$\{moduleName\}_typed_test/,
    'Native build wrapper 必须显式构建 typed SDK target');
  assert.ok(existsSync(resolve(root, 'tests/collections/native/typed_sdk_smoke.cpp')),
    'Collections typed SDK Native driver 必须存在');
  assert.ok(!existsSync(resolve(root, 'tests/collections/native/cpp_main.cpp')),
    'Collections 旧 Core/resource cpp driver 必须退出 active target 集合');
  assert.ok(!existsSync(resolve(root, 'tests/collections/native/resource_sdk_smoke.cpp')),
    'Collections 旧 public-resource driver 必须由 typed/Deque driver 替代');
  assert.match(runtimeMatrix, /collections_typed_test/,
    'Collections runtime matrix 必须执行 typed SDK artifact');
  assert.doesNotMatch(runtimeMatrix, /collections_resource_test/,
    'Collections runtime matrix 不得保留旧 public-resource artifact');
  assert.match(negativeCapability, /collections_typed_test/,
    'Collections C++ negative lane 必须复用唯一 typed SDK artifact');
  assert.match(negativeCapability, /COLLECTIONS_TYPED_NEGATIVE/,
    'Collections C++ negative lane 必须绑定 typed Deque negative receipt');
  assert.doesNotMatch(negativeCapability, /collections_cpp_test|COLLECTIONS_CPP_NEGATIVE/,
    'Collections negative lane 不得保留旧 Core/resource artifact');
  assert.match(parity, /COLLECTIONS_TYPED_SDK/,
    'OFSTD parity 必须绑定 typed Collections Native receipt');
  assert.doesNotMatch(parity, /COLLECTIONS_RESOURCE_SDK/,
    'OFSTD parity 不得保留旧 public-resource receipt');
}

function assertPortableRuntimeArtifacts() {
  const collectionsRuntime = readText('tests/collections/checkRuntimeMatrix.mjs');
  const executionRuntime = readText('tests/execution/checkRuntime.mjs');
  for (const [name, source] of [['collections', collectionsRuntime], ['execution', executionRuntime]]) {
    assert.match(source, /nativeExecutableName\(/, `${name} runtime 必须按 host 解析 executable 后缀`);
    assert.match(source, /nativeLibraryName\(/, `${name} runtime 必须按 host 解析 shared library 后缀`);
    assert.doesNotMatch(source, /(?:collections|execution)_(?:typed|cpp|resource)_test\.exe|ofsl_(?:collections|execution)\.dll/,
      `${name} runtime 不得硬编码 Windows artifact 后缀`);
  }
}

function compileActiveNativeTargets(activeUnits) {
  const { cmake, ninja } = resolveCmakeTools();
  const nativeTools = resolveNativeTools({ allowMissing: true, activeOnly: true });
  const tempDir = mkRepoTempDir(root, ['tests', 'ofstd', 'active-native-targets'], 'cmake-');
  const results = [];
  try {
    for (const unit of activeUnits) {
      const buildDir = resolve(tempDir, unit);
      const targets = activeNativeTargets(unit);
      const configureArgs = [
        '-S', root,
        '-B', buildDir,
        `-DOFSL_MODULE=${unit}`,
        `-DOFSL_SDK_SURFACE=${registry.modules[unit].sdkSurface}`,
        '-DOFSL_TARGET_WASM=OFF',
        '-DOFSL_ENABLE_BOTAN=ON',
      ];
      const generator = nativeGenerator({ ninja, nativeTools });
      configureArgs.push(...generator.configureArgs);
      runNativeCommand({
        cmake,
        args: configureArgs,
        nativeTools,
        useVcvars: generator.useVcvars,
        label: `${unit} CMake configure`,
        tempDir,
      });
      const buildArgs = ['--build', buildDir, '--target', ...targets, '--parallel'];
      if (generator.multiConfig) buildArgs.push('--config', 'Release');
      runNativeCommand({
        cmake,
        args: buildArgs,
        nativeTools,
        useVcvars: generator.useVcvars,
        label: `${unit} active Native targets`,
        tempDir,
      });
      results.push({ unit, targets });
      console.log(`[OFSTD active Native compile] unit=${unit} targets=${targets.length}`);
    }

    const executionBinary = resolve(
      root, 'build/native/execution', process.platform === 'win32' ? 'execution_cpp_test.exe' : 'execution_cpp_test');
    assert.equal(existsSync(executionBinary), true, `Execution runtime 缺少：${executionBinary}`);
    const runtime = spawnSync(executionBinary, [], {
      cwd: resolve(root, 'build/native/execution'),
      encoding: 'utf8',
      shell: false,
      timeout: 30_000,
      windowsHide: true,
    });
    assert.equal(runtime.status, 0, nativeFailure('Execution runtime', runtime));
    assert.match(runtime.stdout.trim(), /^EXECUTION_CPP checks=\d+ failures=0$/,
      'Execution runtime 必须闭合 prepare/commit、消费、race/lifecycle 断言');
    const targetCount = results.reduce((count, result) => count + result.targets.length, 0);
    assert.equal(targetCount, 33, 'OFSTD active Native target 数量漂移');
    console.log(`[OFSTD active Native compile] units=${results.length} targets=${targetCount} runtime=${runtime.stdout.trim()}`);
  } finally {
    cleanupRepoTempDir(root, tempDir);
  }
}

function activeNativeTargets(unit) {
  const targets = [`ofsl_${unit}_shared`, `ofsl_${unit}_static`];
  for (const source of expectedDriverSources.get(unit) ?? []) {
    const suffix = new Map([
      ['cpp_main.cpp', 'cpp_test'],
      ['resource_sdk_smoke.cpp', 'resource_test'],
      ['typed_sdk_smoke.cpp', 'typed_test'],
    ]).get(source);
    assert.ok(suffix, `未知 active Native driver：${unit}/${source}`);
    targets.push(`ofsl_${unit}_${suffix}`);
  }
  return targets;
}

function nativeGenerator({ ninja, nativeTools }) {
  if (ninja) {
    return {
      configureArgs: ['-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${ninja}`, '-DCMAKE_BUILD_TYPE=Release'],
      multiConfig: false,
      useVcvars: process.platform === 'win32' && Boolean(nativeTools.vcvars),
    };
  }
  if (process.platform === 'win32' && nativeTools.vcvars) {
    return {
      configureArgs: ['-G', 'NMake Makefiles', '-DCMAKE_BUILD_TYPE=Release'],
      multiConfig: false,
      useVcvars: true,
    };
  }
  if (process.platform === 'win32') {
    return {
      configureArgs: ['-G', 'Visual Studio 17 2022', '-A', 'x64'],
      multiConfig: true,
      useVcvars: false,
    };
  }
  return { configureArgs: ['-DCMAKE_BUILD_TYPE=Release'], multiConfig: false, useVcvars: false };
}

function runNativeCommand({ cmake, args, nativeTools, useVcvars, label, tempDir }) {
  if (useVcvars) {
    const command = [quoteCommandArgument(cmake), ...args.map(quoteCommandArgument)].join(' ');
    return runWithVcvars({
      vcvars: nativeTools.vcvars,
      cwd: root,
      commands: [command],
      label,
      timeout: 300_000,
      temporaryDirectory: tempDir,
    });
  }
  const result = spawnSync(cmake, args, {
    cwd: root,
    encoding: 'utf8',
    shell: false,
    timeout: 300_000,
    windowsHide: true,
  });
  assert.equal(result.status, 0, nativeFailure(label, result));
  return result;
}

function nativeFailure(label, result) {
  return `${label} 失败\nstatus=${result.status}\n${[
    result.stdout, result.stderr, result.error?.message,
  ].filter(Boolean).join('\n')}`;
}

function quoteCommandArgument(value) {
  const text = String(value);
  if (!/[\s&()^%!]/.test(text)) return text;
  return `"${text.replaceAll('"', '""')}"`;
}

function inspectNativeSource({ unit, idl, source, matrix }) {
  const issues = inspectDeletedMethodReferences({ idl, source });
  const legacy = [`ofsn_${unit}_t`, `ofsn_${unit}_create`, `ofsn_${unit}_destroy`];
  const methods = Object.values(idl.services ?? {}).flatMap((service) => Object.values(service.functions ?? {}));
  assert.ok(methods.length > 0, `${unit} active IDL 必须至少有一个方法`);
  for (const functionModel of methods) {
    assert.notEqual(functionModel.cSymbol, `ofsn_${unit}_create`, `${unit} IDL 不得回退 module create`);
    assert.notEqual(functionModel.cSymbol, `ofsn_${unit}_destroy`, `${unit} IDL 不得回退 module destroy`);
  }
  for (const token of legacy) {
    if (new RegExp(`\\b${escapeRegExp(token)}\\b`).test(source)) issues.push(`legacy lifecycle token: ${token}`);
  }
  if (new RegExp(`#include\\s+["<]ofsn_${escapeRegExp(unit)}\\.h[">]`).test(source)) {
    issues.push(`legacy C ABI include: ofsn_${unit}.h`);
  }
  if (!new RegExp(`cpp/core/${escapeRegExp(unit)}/${escapeRegExp(unit)}_core\\.h`).test(slash(source))) {
    issues.push(`missing direct Core include: ${unit}_core.h`);
  }
  if (/dist\/(?:cpp_sdk|sdk)|#include\s+"(?:Atomic|Collections|DeterministicRandom|Execution|Synchronization)\.hpp"/.test(slash(source))) {
    issues.push('generated C++ SDK 不得承载 Native 语义向量');
  }
  if (matrix && !/--matrix/.test(source)) issues.push('matrix driver missing --matrix mode');
  return issues;
}

function inspectDeletedMethodReferences({ idl, source }) {
  const issues = [];
  const deletedMethods = Object.values(idl.services ?? {})
    .flatMap((service) => Object.entries(service.functions ?? {}))
    .filter(([, functionModel]) => functionModel.action === 'delete')
    .map(([method]) => method);
  for (const method of deletedMethods) {
    if (new RegExp(`(?:\\.|->|::)${escapeRegExp(method)}\\s*\\(`).test(source)) {
      issues.push(`deleted method reference: ${method}`);
    }
  }
  return issues;
}

function inspectTypedSdkSource({ unit, source }) {
  const issues = [];
  const surface = unit.split('_').map((part) => `${part[0].toUpperCase()}${part.slice(1)}`).join('');
  if (!new RegExp(`#include\\s+["<]${escapeRegExp(surface)}\\.hpp[">]`).test(source)) {
    issues.push(`missing generated SDK include: ${surface}.hpp`);
  }
  if (new RegExp(`cpp/core/${escapeRegExp(unit)}|${escapeRegExp(unit)}_core\\.h`).test(slash(source))) {
    issues.push('typed SDK smoke 不得绕过 SDK 直连 Core');
  }
  return issues;
}

function inspectExecutionCoreContract(header, anchor) {
  const issues = [];
  const normalizedHeader = compactWhitespace(header);
  const signatures = [
    'std::int32_t futureTakeResult(ExecutionCore*, std::uint64_t, WorkResult*, std::uint64_t*) noexcept;',
    'std::int32_t futureTakeResultCommit(ExecutionCore*, std::uint64_t, std::uint64_t) noexcept;',
    'std::int32_t threadJoin(ExecutionCore*, std::uint64_t, WorkResult*, std::uint64_t*) noexcept;',
    'std::int32_t threadJoinCommit(ExecutionCore*, std::uint64_t, std::uint64_t) noexcept;',
  ];
  for (const signature of signatures) {
    if (!normalizedHeader.includes(signature)) issues.push(`missing current Core signature: ${signature}`);
  }

  const normalizedAnchor = compactWhitespace(anchor);
  const routes = [
    ['futureTakeResult', 'WorkResult', 'futureTakeResultCommit'],
    ['threadJoin', 'WorkResult', 'threadJoinCommit'],
  ];
  for (const [prepare, resultType, commit] of routes) {
    if (!normalizedAnchor.includes(`${resultType} result{}`)) {
      issues.push(`missing C API typed carrier: ${prepare}/${resultType}`);
    }
    if (!normalizedAnchor.includes(`ofsl::execution::${prepare}(`)) {
      issues.push(`missing C API prepare route: ${prepare}`);
    }
    if (!normalizedAnchor.includes(`return ${commit}(lease.core(), lease.id(), token);`)) {
      issues.push(`missing C API commit route: ${commit}`);
    }
  }
  const probe = normalizedAnchor.indexOf('if (output == nullptr && capacity == 0)');
  const tooSmall = normalizedAnchor.indexOf('if (capacity < encodedLength)');
  const commit = normalizedAnchor.indexOf('const auto committed = commit(token);');
  if (!(probe >= 0 && tooSmall > probe && commit > tooSmall)) {
    issues.push('C API takeEncoded 必须在 probe/B2S 返回之后才 commit');
  }
  return issues;
}

function inspectExecutionDriver(source) {
  const issues = [];
  const methods = [
    ['futureTakeResult', 3, 'futureTakeResultCommit', 'WorkResult'],
    ['threadJoin', 3, 'threadJoinCommit', 'WorkResult'],
  ];
  for (const [prepare, expectedCommas, commit, resultType] of methods) {
    const calls = [...source.matchAll(new RegExp(`\\b${prepare}\\s*\\(([^()]*)\\)`, 'g'))]
      .map((match) => match[1])
      .filter((argumentsText) => /(?:^|,)\s*&core\s*(?:,|$)/.test(argumentsText));
    if (calls.length < 2) issues.push(`${prepare} 必须重复 prepare 证明未 commit 前不消费`);
    for (const argumentsText of calls) {
      const commas = [...argumentsText.matchAll(/,/g)].length;
      if (commas !== expectedCommas) {
        issues.push(`legacy raw composite Core call: ${prepare}(${argumentsText.trim()})`);
      }
    }
    if (!new RegExp(`\\b${commit}\\s*\\(\\s*&core\\s*,`).test(source)) {
      issues.push(`missing driver commit: ${commit}`);
    }
    if (!new RegExp(`\\b${resultType}\\s+[A-Za-z_]\\w*`).test(source)) {
      issues.push(`missing typed driver result: ${resultType}`);
    }
  }
  return issues;
}

function inspectSharedDriver(source) {
  const issues = [];
  for (const token of ['ofsn_status_message(', 'ofsn_status_name(', 'ofsn_random_bytes', 'ofsn_abi_get_version', 'ofsn_capability_version']) {
    if (source.includes(token)) issues.push(`legacy Foundation global: ${token}`);
  }
  for (const token of ['ofsn_status_message_get', 'ofsn_status_name_get']) {
    assert.match(source, new RegExp(`\\b${token}\\s*\\(`), `shared driver 缺少冻结 Foundation global: ${token}`);
  }
  return issues;
}

function inspectIdlCoreDispatch({ unit, idl, source }) {
  const issues = [];
  const functions = Object.values(idl.services ?? {}).flatMap((service) => Object.entries(service.functions ?? {}));
  for (const [method, functionModel] of functions) {
    if (functionModel.action !== 'move') continue;
    if (!source.includes(`"${method}"`)) issues.push(`missing matrix dispatch: ${method}`);
    if (!new RegExp(`\\bofsl::${escapeRegExp(unit)}::${escapeRegExp(method)}\\s*\\(\\s*&core\\b`).test(source)) {
      issues.push(`missing direct Core route: ${method}`);
    }
  }
  return issues;
}

function assertSelfProof() {
  const idl = { services: { Numeric: { functions: { convert: { cSymbol: 'ofsn_numeric_convert' } } } } };
  assert.deepEqual(inspectNativeSource({ unit: 'numeric', idl, source: '#include "../../../cpp/core/numeric/numeric_core.h"', matrix: false }), [],
    'self: direct Core driver 必须通过');
  assert.match(inspectNativeSource({ unit: 'numeric', idl, source: [
    '#include "../../../cpp/core/numeric/numeric_core.h"', 'ofsn_numeric_create();',
  ].join('\n'), matrix: false }).join('\n'), /legacy lifecycle token/, 'mutation: old lifecycle 必须失败');
  assert.match(inspectNativeSource({ unit: 'numeric', idl, source: '#include "ofsn_numeric.h"', matrix: false }).join('\n'), /missing direct Core include/,
    'mutation: 缺少 Core 入口必须失败');
  const numericMethods = {
    services: { Numeric: { functions: {
      convert: { action: 'move' }, unary: { action: 'move' },
    } } },
  };
  const numericCoreSource = [
    'if (request.method == "convert") return ofsl::numeric::convert(&core);',
    'if (request.method == "unary") return ofsl::numeric::unary(&core);',
  ].join('\n');
  assert.deepEqual(inspectIdlCoreDispatch({ unit: 'numeric', idl: numericMethods, source: numericCoreSource }), [],
    'self: matrix method 必须按 live IDL 直接路由 Core');
  assert.match(inspectIdlCoreDispatch({ unit: 'numeric', idl: numericMethods, source: numericCoreSource.replaceAll('unary', 'binary') }).join('\n'),
    /unary/, 'mutation: 任一 IDL 方法缺少 dispatch/Core route 必须失败');
  const deletedMethodIdl = {
    services: { Collections: { functions: {
      listCreate: { action: 'delete' }, listSort: { action: 'move' },
    } } },
  };
  assert.deepEqual(inspectDeletedMethodReferences({ idl: deletedMethodIdl, source: 'owner.listSort();' }), [],
    'self: current method reference 必须通过');
  assert.match(inspectDeletedMethodReferences({ idl: deletedMethodIdl, source: 'owner.listCreate();' }).join('\n'),
    /listCreate/, 'mutation: deleted method reference 必须失败');
  const currentExecutionDriver = [
    'WorkResult futureResult{};',
    'futureTakeResult(&core, future, &futureResult, &futureToken);',
    'futureTakeResult(&core, future, &futureResult, &futureToken);',
    'futureTakeResultCommit(&core, future, futureToken);',
    'WorkResult threadResult{};',
    'threadJoin(&core, thread, &threadResult, &threadToken);',
    'threadJoin(&core, thread, &threadResult, &threadToken);',
    'threadJoinCommit(&core, thread, threadToken);',
  ].join('\n');
  assert.deepEqual(inspectExecutionDriver(currentExecutionDriver), [],
    'self: Execution typed prepare/commit driver 必须通过');
  const legacyExecutionDriver = currentExecutionDriver.replace(
    'futureTakeResult(&core, future, &futureResult, &futureToken);',
    'futureTakeResult(&core, future, output, capacity, &length);');
  assert.match(inspectExecutionDriver(legacyExecutionDriver).join('\n'), /legacy raw composite Core call/,
    'mutation: Execution 旧 raw composite Core 调用必须失败');
  assert.match(inspectExecutionDriver(currentExecutionDriver.replaceAll('threadJoinCommit', 'removedCommit')).join('\n'),
    /threadJoinCommit/, 'mutation: Execution 缺少 commit 必须失败');
  const sourceSet = inspectCmakeNativeSourceSet([
    '            "${OFSL_ROOT}/tests/${module_name}/native/cpp_main.cpp"',
    '            "${OFSL_ROOT}/tests/${module_name}/native/cpp_main.cpp"',
    '            "${OFSL_ROOT}/tests/${module_name}/native/resource_sdk_smoke.cpp"',
  ].join('\n'));
  assert.deepEqual(sourceSet.uniquePaths, ['cpp_main.cpp', 'resource_sdk_smoke.cpp'],
    'self: CMake source set 必须按规范化相对路径去重');
  assert.deepEqual(sourceSet.duplicatePaths, ['cpp_main.cpp'],
    'mutation: CMake 重复 source 定义必须单独可判定');
}

function inspectCmakeNativeSourceSet(source) {
  const declaredPaths = [...source.matchAll(/^(?:\s+|\s*set\(_legacy_matrix_main\s+)"\$\{OFSL_ROOT\}\/tests\/\$\{module_name\}\/native\/([a-z_]+\.cpp)"\)?\s*$/gm)]
    .map((match) => normalizeNativeRelativePath(match[1]));
  const counts = new Map();
  for (const path of declaredPaths) counts.set(path, (counts.get(path) ?? 0) + 1);
  const uniquePaths = [...counts.keys()].sort();
  return {
    declaredPaths,
    uniquePaths,
    pathSet: new Set(uniquePaths),
    duplicatePaths: uniquePaths.filter((path) => counts.get(path) > 1),
  };
}

function normalizeNativeRelativePath(path) {
  const normalized = slash(String(path)).replace(/^\.\//, '');
  if (!/^[a-z_]+\.cpp$/.test(normalized)) {
    throw new Error(`CMake Native source 相对路径非法: ${path}`);
  }
  return normalized;
}

function findNativeCppFiles(unit) {
  const directory = resolve(root, 'tests', unit, 'native');
  if (!existsSync(directory)) return [];
  const files = [];
  const visit = (path) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const child = resolve(path, entry.name);
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile() && entry.name.endsWith('.cpp')) files.push(relative(root, child).replaceAll('\\', '/'));
    }
  };
  visit(directory);
  return files.sort();
}

function readText(path) {
  return readFileSync(resolve(root, path), 'utf8');
}

function readJson(path) {
  return JSON.parse(readText(path));
}

function slash(value) {
  return value.replaceAll('\\', '/');
}

function compactWhitespace(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
