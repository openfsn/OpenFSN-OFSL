// 仅做 runtime delivery 静态 preflight；真实 Native/WASM/sanitizer receipt 必须由后续命令产生。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import {
  OFSTD_UNITS,
  readOfstdIdl,
  readOfstdMatrixManifest,
  readOfstdVectors,
} from './fixtures/runtime-delivery/ofstd-paths.mjs';
import { validateOfstdConformanceSnapshot } from '../modules/ofstd/check-conformance-contract.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const modules = OFSTD_UNITS;
const driverUnits = [
  'numeric', 'math', 'binary', 'memory', 'time',
  'deterministic_random', 'atomic', 'synchronization', 'execution',
];
const claimCeiling = 'static-preflight';
const requiredLiveReceipts = Object.freeze([
  'native-c-abi-json-line-runtime',
  'wasm-two-independent-instances-runtime',
  'asan-ubsan-lsan-runtime',
]);

runCheckerSelfProof();

const findings = [];
const helperRel = 'tests/framework/native/json_line_driver.h';
const helperPaths = findFiles(resolve(repoRoot, 'tests'), 'json_line_driver.h')
  .map((path) => slash(relative(repoRoot, path)));
const helperSource = readOptional(helperRel);
const driverSources = Object.fromEntries(driverUnits.map((moduleName) => [
  moduleName,
  readOptional(`tests/${moduleName}/native/cpp_main.cpp`),
]));

findings.push(...inspectDriverOwnership({ helperPaths, helperRel, helperSource, driverSources }));
findings.push(...inspectJsonLineV2({
  helperSource,
  subprocessSource: readOptional('tests/framework/adapters/subprocess-json.mjs'),
}));
findings.push(...inspectStrictFloatingPoint(readOptional('cmake/ofsl-module.cmake')));
findings.push(...inspectStatelessWasmInstances(readOptional('tests/framework/matrix-runner.mjs')));
findings.push(...inspectTier2SkipPolicy(readOptional('tests/framework/matrix-runner.mjs')));
findings.push(...inspectRuntimeDriverGate(readOptional('scripts/native/build-module-native.mjs')));
findings.push(...inspectOfstdSanitizer(loadReleaseScripts()));
findings.push(...inspectRuntimeVectors());

assert.deepEqual(findings, [], `OFSTD runtime delivery contract 未闭合：\n- ${findings.join('\n- ')}`);
assert.equal(claimCeiling, 'static-preflight');
assert.deepEqual(requiredLiveReceipts, [
  'native-c-abi-json-line-runtime',
  'wasm-two-independent-instances-runtime',
  'asan-ubsan-lsan-runtime',
]);
console.log('[OFSTD runtime delivery static preflight] assertions complete; runtime/sanitizer receipts are not produced by this check');

function runCheckerSelfProof() {
  const validHelper = String.raw`
    constexpr auto protocol = "ofsl.matrix.jsonLine.v2";
    constexpr auto u64 = "$ofslU64";
    constexpr auto i64 = "$ofslI64";
    constexpr auto bytes = "$ofslBytesHex";
    JsonValue decodeTaggedValue(const JsonValue& value) {
      if (value.is_array()) return decodeTaggedValue(value.array());
      if (value.is_object()) return decodeTaggedValue(value.object());
      return value;
    }
  `;
  const validDrivers = Object.fromEntries(modules.map((moduleName) => [moduleName, String.raw`
    #include "../../framework/native/json_line_driver.h"
    #include "../../../cpp/core/${moduleName}/${moduleName}_core.h"
    int main(int argc, char**) {
      if (argc > 1 && std::string_view(argv[1]) == "--matrix") {
        return dispatch([] { return 0; });
      }
      return 2;
    }
  `]));
  assert.deepEqual(inspectDriverOwnership({
    helperPaths: ['tests/framework/native/json_line_driver.h'],
    helperRel: 'tests/framework/native/json_line_driver.h',
    helperSource: validHelper,
    driverSources: validDrivers,
  }), [], 'self: 合规 driver ownership 样本必须通过');

  const copiedAlgorithm = { ...validDrivers, math: `${validDrivers.math}\nauto x = std::pow(2.0, 8.0);` };
  assertHasCode(inspectDriverOwnership({
    helperPaths: ['tests/framework/native/json_line_driver.h'],
    helperRel: 'tests/framework/native/json_line_driver.h',
    helperSource: validHelper,
    driverSources: copiedAlgorithm,
  }), 'driver-algorithm', 'mutation: driver 复制算法必须失败');
  const commentOnlyDrivers = Object.fromEntries(modules.map((moduleName) => [moduleName, `
    // #include "../../framework/native/json_line_driver.h"
    // #include "../../../cpp/core/${moduleName}/${moduleName}_core.h"
    // --matrix direct Core
    int main() { return 0; }
  `]));
  assertHasCode(inspectDriverOwnership({
    helperPaths: ['tests/framework/native/json_line_driver.h'],
    helperRel: 'tests/framework/native/json_line_driver.h',
    helperSource: validHelper,
    driverSources: commentOnlyDrivers,
  }), 'driver-helper', 'mutation: 纯注释 marker 不得满足 driver preflight');

  const validSubprocess = String.raw`
    const protocol = 'ofsl.matrix.jsonLine.v2';
    function encodeTagged(value) {
      if (typeof value === 'bigint') return value < 0n ? { $ofslI64: String(value) } : { $ofslU64: String(value) };
      if (value instanceof Uint8Array) return { $ofslBytesHex: bytesToHex(value) };
      if (Array.isArray(value)) return value.map(encodeTagged);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeTagged(item)]));
      return value;
    }
    JSON.stringify(encodeTagged(request));
  `;
  assert.deepEqual(inspectJsonLineV2({ helperSource: validHelper, subprocessSource: validSubprocess }), [],
    'self: 合规 tagged JSON-line v2 样本必须通过');
  assertHasCode(inspectJsonLineV2({
    helperSource: validHelper,
    subprocessSource: validSubprocess.replace('JSON.stringify(encodeTagged(request))', 'JSON.stringify(request)'),
  }), 'unsafe-stringify', 'mutation: BigInt request 直接 stringify 必须失败');

  const validCmake = `if("\${module_name}" STREQUAL "math")\n if(MSVC)\n target_compile_options(t PRIVATE /fp:strict)\n else()\n target_compile_options(t PRIVATE -frounding-math -ffp-contract=off)\n endif()\nendif()`;
  assert.deepEqual(inspectStrictFloatingPoint(validCmake), [], 'self: 合规 strict FP 样本必须通过');
  assertHasCode(inspectStrictFloatingPoint(validCmake.replace('/fp:strict', '/fp:precise')), 'math-msvc-strict-fp',
    'mutation: 缺少 MSVC strict FP 必须失败');
  assertHasCode(inspectStrictFloatingPoint('# math /fp:strict -frounding-math -ffp-contract=off'), 'math-target-scope',
    'mutation: CMake 纯注释 marker 不得满足 strict FP preflight');

  const validRunner = `
    async function createIsolatedAdapter(name) {}
    if (adapterName === 'wasm' && vector.stateless) {
      const first = await createIsolatedAdapter(adapterName);
      const second = await createIsolatedAdapter(adapterName);
      await first.handle.invoke(method, input);
      await second.handle.invoke(method, input);
      await first.destroyAdapter(first.handle);
      await second.destroyAdapter(second.handle);
    }
    if (tier === 2 && isTier2EnvironmentUnavailable(error)) console.warn('[tier-2 skip]');
  `;
  assert.deepEqual(inspectStatelessWasmInstances(validRunner), [], 'self: 合规 WASM 双实例样本必须通过');
  assertHasCode(inspectStatelessWasmInstances(validRunner.replace('stateless', 'filesystemLifecycle')),
    'wasm-stateless-two-instance', 'mutation: filesystem 特例不得冒充通用无状态双实例');
  assertHasCode(inspectStatelessWasmInstances(`
    async function createIsolatedAdapter(name) {}
    // stateless adapterName === 'wasm'
    // createIsolatedAdapter(adapterName); createIsolatedAdapter(adapterName);
  `), 'wasm-stateless-two-instance', 'mutation: runner 纯注释 marker 不得满足双实例 preflight');
  assert.deepEqual(inspectTier2SkipPolicy(validRunner), [], 'self: 合规 tier-2 环境 skip 样本必须通过');
  assertHasCode(inspectTier2SkipPolicy(validRunner.replace('isTier2EnvironmentUnavailable(error)', '!(error instanceof assert.AssertionError)')),
    'tier2-broad-skip', 'mutation: tier-2 广泛吞错必须失败');

  const validGate = `const driver = resolve(repoRoot, \`tests/\${moduleName}/native/cpp_main.cpp\`); if (!existsSync(driver)) throw new Error('runtime driver missing');`;
  assert.deepEqual(inspectRuntimeDriverGate(validGate), [], 'self: 合规 runtime driver fail-closed 样本必须通过');
  assertHasCode(inspectRuntimeDriverGate(validGate.replace("throw new Error('runtime driver missing')", 'return null')),
    'driver-gate-fail-open', 'mutation: driver 缺失静默跳过必须失败');

  const validSanitizer = `
    export const sanitizerModules = ['numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'time', 'deterministic_random', 'atomic', 'synchronization'];
    export function runOfstdSanitizerGate() {
      for (const moduleName of sanitizerModules) spawnSync('compiler', [\`tests/\${moduleName}/native/cpp_main.cpp\`]);
      run('ASAN'); run('UBSAN'); run('LSan');
      if (!toolchain.available) return { status: 'blocked' };
      if (result.status !== 'passed') process.exit(1);
    }
  `;
  assert.deepEqual(inspectOfstdSanitizer({ 'sanitizer-ofstd.mjs': validSanitizer }), [],
    'self: 合规参数化 sanitizer 样本必须通过');
  assertHasCode(inspectOfstdSanitizer({
    'sanitizer-ofstd.mjs': validSanitizer.replace("return { status: 'blocked' }", "return { status: 'passed' }"),
  }), 'sanitizer-blocked-is-pass', 'mutation: 环境 blocked 计为通过必须失败');
  assertHasCode(inspectOfstdSanitizer({
    'sanitizer-ofstd.mjs': '// numeric math binary memory ASAN UBSAN LSan status: blocked status !== passed',
  }), 'sanitizer-entry', 'mutation: sanitizer 纯注释 marker 不得满足 static preflight');
}

function inspectDriverOwnership({ helperPaths, helperRel, helperSource, driverSources }) {
  const issues = [];
  if (helperPaths.length !== 1 || helperPaths[0] !== helperRel) {
    issues.push(code('helper-owner', `JSON-line C++ helper 必须且只能位于 ${helperRel}，实际为 ${helperPaths.join(', ') || '缺失'}`));
  }
  if (!helperSource) issues.push(code('helper-missing', `缺少共享 helper：${helperRel}`));
  for (const moduleName of Object.keys(driverSources)) {
    const source = stripCStyleComments(driverSources[moduleName] ?? '');
    if (!source) {
      issues.push(code('driver-missing', `缺少 tests/${moduleName}/native/cpp_main.cpp`));
      continue;
    }
    if (!/json_line_driver\.h/.test(source)) {
      issues.push(code('driver-helper', `${moduleName} driver 未复用唯一 JSON-line helper`));
    }
    const hasCoreInclude = moduleName === 'memory'
      ? /cpp\/core\/memory_buffer\/memory_buffer_core\.h/.test(slash(source))
        && /cpp\/core\/text_codec\/text_codec_core\.h/.test(slash(source))
      : new RegExp(`cpp/core/${moduleName}/${moduleName}_core\\.h`).test(slash(source));
    if (!hasCoreInclude) {
      issues.push(code('driver-core', `${moduleName} driver 未包含唯一 Core 入口`));
    }
    if (!/--matrix/.test(source)) issues.push(code('driver-matrix-mode', `${moduleName} driver 未提供 --matrix JSON-line 模式`));
    if (new RegExp(`#include\\s+["<]ofsn_${moduleName}\\.h[">]`).test(source)
        || new RegExp(`\\bofsn_${moduleName}_(?:create|destroy|t)\\b`).test(source)) {
      issues.push(code('driver-legacy-lifecycle', `${moduleName} driver 仍依赖旧 module lifecycle`));
    }
    if (/#include[^\n]*(?:dist\/(?:cpp_sdk|sdk)|(?:Atomic|Collections|DeterministicRandom|Execution|Synchronization)\.hpp)/.test(slash(source))) {
      issues.push(code('driver-sdk', `${moduleName} driver 不得由 generated C++ SDK 承载语义向量`));
    }
    if (/std::(?:pow|sqrt|cbrt|exp|log|sin|cos|tan|fma)\s*\(/i.test(source)) {
      issues.push(code('driver-algorithm', `${moduleName} driver 不得复制 Core 算法`));
    }
  }
  return issues;
}

function inspectJsonLineV2({ helperSource, subprocessSource }) {
  const issues = [];
  helperSource = stripCStyleComments(helperSource);
  subprocessSource = stripCStyleComments(subprocessSource);
  const combined = `${helperSource}\n${subprocessSource}`;
  for (const tag of ['$ofslU64', '$ofslI64', '$ofslBytesHex']) {
    if (!combined.includes(tag)) issues.push(code('transport-tag', `JSON-line v2 缺少递归 tag ${tag}`));
  }
  for (const [label, source] of [['C++ helper', helperSource], ['subprocess', subprocessSource]]) {
    if (!/ofsl\.matrix\.(?:jsonline|jsonLine|transport)\.v2/i.test(source)) {
      issues.push(code('transport-version', `${label} 未声明 tagged JSON-line v2`));
    }
  }
  if (!hasRecursiveCodec(subprocessSource)) {
    issues.push(code('transport-recursion', 'subprocess codec 必须递归处理 array/object 内的 i64/u64/bytes'));
  }
  if (/JSON\.stringify\(\s*(?:request|payload)\s*\)/.test(subprocessSource)
      || !/(?:JSON\.stringify\(\s*\w*(?:encode|normalize|tag|transport)\w*\s*\(|JSON\.stringify\([^,\n]+,\s*\w*(?:replacer|encode|tag)\w*)/i.test(subprocessSource)) {
    issues.push(code('unsafe-stringify', 'subprocess request 不得把可能含 BigInt 的对象直接 JSON.stringify'));
  }
  if (/Number\s*\([^)]*(?:\$ofslU64|\$ofslI64|BigInt)/.test(subprocessSource)) {
    issues.push(code('integer-number-loss', 'i64/u64 transport 不得经 Number 造成精度损失'));
  }
  return issues;
}

function inspectStrictFloatingPoint(source) {
  const issues = [];
  source = stripCmakeComments(source);
  if (!/(?:module_name|OFSL_MODULE)[\s\S]{0,160}math|math[\s\S]{0,160}(?:module_name|OFSL_MODULE)/i.test(source)) {
    issues.push(code('math-target-scope', 'strict FP 选项必须限定到 Math 模块 target'));
  }
  if (!/\/fp:strict/i.test(source)) issues.push(code('math-msvc-strict-fp', 'Math MSVC target 缺少 /fp:strict'));
  if (!/-frounding-math/.test(source)) issues.push(code('math-gcc-fenv', 'Math GCC/Clang target 缺少 -frounding-math'));
  if (!/-ffp-contract=off/.test(source)) issues.push(code('math-no-fp-contract', 'Math GCC/Clang target 缺少 -ffp-contract=off'));
  return issues;
}

function inspectStatelessWasmInstances(source) {
  const issues = [];
  source = stripCStyleComments(source);
  if (!/stateless/i.test(source)
      || !/adapterName\s*===\s*['"]wasm['"]|['"]wasm['"]\s*===\s*adapterName/.test(source)
      || count(source, 'createIsolatedAdapter(') < 3) {
    issues.push(code('wasm-stateless-two-instance', 'matrix-runner 缺少通用 stateless WASM 两个独立实例执行路径'));
  }
  if (count(source, '.destroyAdapter(') < 2 && count(source, 'destroyAdapter(') < 3) {
    issues.push(code('wasm-two-instance-cleanup', '两个独立 WASM adapter 必须分别清理'));
  }
  return issues;
}

function inspectTier2SkipPolicy(source) {
  const issues = [];
  source = stripCStyleComments(source);
  if (/tier\s*===\s*2\s*&&\s*!\s*\(error instanceof assert\.AssertionError\)/.test(source)) {
    issues.push(code('tier2-broad-skip', 'tier-2 不得把所有非 AssertionError 都当环境 skip'));
  }
  if (!/(?:is|classify|assert)\w*(?:Environment|Unavailable|Toolchain|Capability)\w*\s*\(\s*error/i.test(source)) {
    issues.push(code('tier2-environment-only', 'tier-2 skip 必须由显式环境不可用分类器决定'));
  }
  return issues;
}

function inspectRuntimeDriverGate(source) {
  source = stripCStyleComments(source);
  if (/cpp_main\.cpp[\s\S]{0,1200}if\s*\(\s*!\s*existsSync\([^)]*\)\s*\)[\s\S]{0,240}(?:throw new Error|assert\.ok)/.test(source)) {
    return [];
  }
  return [code('driver-gate-fail-open', 'Native 构建必须在 runtime driver 缺失时 fail closed，不得静默跳过 cpp test target')];
}

function inspectOfstdSanitizer(sources) {
  const sanitizerUnits = [...modules, 'time', 'deterministic_random', 'atomic', 'synchronization'];
  const candidates = Object.entries(sources)
    .map(([name, source]) => [name, stripCStyleComments(source)])
    .filter(([, source]) => sanitizerUnits.every((moduleName) => source.includes(`'${moduleName}'`) || source.includes(`"${moduleName}"`))
      && /export\s+(?:async\s+)?function\s+\w*(?:Ofstd|OFSTD)\w*(?:Sanitizer|Gate)/.test(source));
  if (candidates.length === 0) return [code('sanitizer-entry', '缺少覆盖 numeric/math/binary/memory/time/deterministic_random/atomic/synchronization 的参数化 OFSTD sanitizer 入口')];
  const issues = [];
  const source = candidates.map(([, value]) => value).join('\n');
  for (const marker of ['ASAN', 'UBSAN', 'LSan']) {
    if (!new RegExp(marker, 'i').test(source)) issues.push(code('sanitizer-lane', `OFSTD sanitizer 缺少 ${marker} lane`));
  }
  if (!/(?:for\s*\(|\.map\s*\()[\s\S]{0,300}(?:moduleName|module)/.test(source)) {
    issues.push(code('sanitizer-parameterized', 'OFSTD sanitizer 必须按模块参数化，不能复制三套脚本'));
  }
  if (!/spawnSync\s*\(|execFileSync\s*\(/.test(source)) {
    issues.push(code('sanitizer-real-call', 'OFSTD sanitizer static preflight 必须定位真实无 shell 子进程调用结构'));
  }
  if (!/status\s*:\s*['"]blocked['"]/.test(source)) issues.push(code('sanitizer-blocked', 'sanitizer 工具链不可用必须记录 blocked'));
  if (/!\w+\.available[\s\S]{0,120}status\s*:\s*['"]passed['"]/.test(source)
      || !/status\s*!==\s*['"]passed['"]/.test(source)) {
    issues.push(code('sanitizer-blocked-is-pass', 'ASAN/UBSAN/LSan 环境 blocked 不得计为 pass'));
  }
  return issues;
}

function inspectRuntimeVectors() {
  const issues = [];
  for (const moduleName of modules) {
    try {
      const manifestRecord = readOfstdMatrixManifest(repoRoot, moduleName);
      const vectorsRecord = readOfstdVectors(repoRoot, moduleName);
      const idlRecord = readOfstdIdl(repoRoot, moduleName, manifestRecord.value);
      const result = validateOfstdConformanceSnapshot({
        repoRoot,
        unit: moduleName,
        manifest: manifestRecord.value,
        vectors: vectorsRecord.value,
        idl: idlRecord.value,
      });
      if (!result || !Array.isArray(result.failures)) {
        issues.push(code('ofstd-validator-shape', `${moduleName} conformance validator 未返回 failures 数组`));
        continue;
      }
      for (const failure of result.failures) {
        issues.push(code(`ofstd-conformance:${failure?.code ?? 'unknown'}`, `${moduleName} canonical snapshot 不合规`));
      }
    } catch (error) {
      issues.push(code('ofstd-validator-error', `${moduleName} canonical snapshot 无法验证：${error.message}`));
    }
  }
  return issues;
}

function hasRecursiveCodec(source) {
  if (!/Array\.isArray/.test(source) || !/Object\.(?:entries|fromEntries)/.test(source)) return false;
  const names = [...source.matchAll(/(?:function\s+|const\s+)([A-Za-z_$][\w$]*(?:encode|decode|normalize|tag|transport)[\w$]*|(?:encode|decode|normalize|tag|transport)[A-Za-z_$][\w$]*)/gi)]
    .map((match) => match[1]);
  return names.some((name) => countWord(source, name) >= 3);
}

function loadReleaseScripts() {
  const root = resolve(repoRoot, 'scripts', 'release');
  return Object.fromEntries(readdirSync(root)
    .filter((name) => name.endsWith('.mjs'))
    .map((name) => [name, readFileSync(resolve(root, name), 'utf8')]));
}

function findFiles(root, basename) {
  if (!existsSync(root)) return [];
  const out = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) out.push(...findFiles(path, basename));
    else if (entry.isFile() && entry.name === basename) out.push(path);
  }
  return out;
}

function readOptional(relPath) {
  const path = resolve(repoRoot, relPath);
  return existsSync(path) && statSync(path).isFile() ? readFileSync(path, 'utf8') : '';
}

function assertHasCode(issues, expected, message) {
  assert.ok(issues.some((issue) => issue.startsWith(`[${expected}]`)), message);
}

function code(name, message) {
  return `[${name}] ${message}`;
}

function count(source, literal) {
  return source.split(literal).length - 1;
}

function countWord(source, word) {
  return [...source.matchAll(new RegExp(`\\b${word}\\b`, 'g'))].length;
}

function slash(value) {
  return value.replaceAll('\\', '/');
}

function stripCStyleComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
}

function stripCmakeComments(source) {
  return source.replace(/(^|\s)#.*$/gm, '$1');
}
