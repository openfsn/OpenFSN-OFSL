// Foundation release profile 回归：OFSTD active 聚合包、WASM 与 Runtime C 头必须走独立受管路径。
import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import test from 'node:test';

import { expectedArtifacts } from '../../scripts/release/build-manifest.mjs';
import {
  appendBlockingItems,
  buildAuditReport,
  moduleCommandGates,
  releaseInputWorktreeGate,
} from '../../scripts/release/build-audit-report.mjs';
import {
  candidateOfstdFormalReadbackStage,
  readCandidateFreshOfflineReceipt,
} from '../../scripts/release/lib/candidate-release-gates.mjs';
import {
  buildOfstdFormalProfile,
  validateOfstdFormalGateResults,
} from '../../scripts/release/lib/ofstd-formal-profile.mjs';
import { REQUIRED_OFSTD_RELEASE_GATE_NAMES } from '../../scripts/release/lib/release-binding.mjs';
import {
  createFormalGateReceipt,
  readFormalGateReceipt,
  resolveFormalReceiptPath,
  validateUnderlyingGateEvidence,
  validateFormalGateReceipt,
} from '../../scripts/release/lib/formal-gate-receipt.mjs';
import { assertManagedPath, normalizeWasmExportName, parseWasmExports, repoRoot, sha256OfCanonicalJson, sha256OfFile, writeCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';
import { collectCurrentAbi, collectCurrentIdl } from '../../scripts/release/extract-baseline.mjs';
import { ofstdReleaseUnits } from '../../scripts/release/module-profiles.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { createWasmFunctionExports } from './wasmFixtures.mjs';

mkdirSync(resolve(repoRoot, 'temp'), { recursive: true });
const formalPathSafetyRoot = mkdtempSync(resolve(repoRoot, 'temp', `formal-receipt-path-safety-${process.pid}-`));
writeFileSync(resolve(formalPathSafetyRoot, 'README.md'), '归属：release profile 测试独立夹具，测试结束后清理。\n', { flag: 'wx' });

test.after(() => rmSync(formalPathSafetyRoot, { recursive: true, force: true }));

function createFixtureSource(name, version, { native = null } = {}) {
  const root = resolve(formalPathSafetyRoot, name);
  mkdirSync(root);
  const config = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  config.version = version;
  config.extensions['openfsn.ofsl'].options.packages = {};
  config.extensions['openfsn.ofsl'].options.native = native
    ? { ...native, libraryGroups: native.libraryGroups ?? [] }
    : { libraryGroups: [] };
  writeFileSync(resolve(root, 'openfsn.package.json'), `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx' });
  for (const path of ['ofsl/registry/modules.json', 'ofsl/registry/sdk-targets.json', 'packages/codegen-kit/package.json']) {
    const target = resolve(root, path);
    mkdirSync(resolve(target, '..'), { recursive: true });
    writeFileSync(target, readFileSync(resolve(repoRoot, path)), { flag: 'wx' });
  }
  for (const key of ['runtime', 'consumer-kit']) {
    const path = `packages/ofsl-${key}/package.json`;
    const manifest = JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));
    manifest.version = version;
    const target = resolve(root, path);
    mkdirSync(resolve(target, '..'), { recursive: true });
    writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
  }
  return root;
}

test('candidate OFSTD formal gate 只对已覆盖的主线 stage 做 readback', () => {
  assert.equal(candidateOfstdFormalReadbackStage('native').stageName, 'ci');
  assert.equal(candidateOfstdFormalReadbackStage('crosslang').stageName, 'ci');
  assert.equal(candidateOfstdFormalReadbackStage('active-sdk').stageName, 'profile:ofstd:artifact:install-smoke');
  assert.equal(candidateOfstdFormalReadbackStage('coverage').stageName, 'ci');
  assert.equal(candidateOfstdFormalReadbackStage('offline').stageName, 'profile:ofstd:fresh-offline-consumers');
  assert.equal(candidateOfstdFormalReadbackStage('wasm'), null);
  assert.equal(candidateOfstdFormalReadbackStage('sanitizer'), null);
  assert.equal(candidateOfstdFormalReadbackStage('stress'), null);
});

for (const legacy of [false, true]) test(`candidate OFSTD offline readback 绑定${legacy ? '隔离 2.0' : '当前'} Source 与 candidate roots`, async () => {
  const receiptModel = await import('../ofstd/release/fresh-offline-consumers-receipt.mjs');
  const checker = await import('../ofstd/release/check-fresh-offline-consumers.mjs');
  const sourceRoot = legacy ? createFixtureSource('candidate-legacy', '2.0.0') : repoRoot;
  const outputRoot = legacy ? sourceRoot : resolve(formalPathSafetyRoot, 'candidate-current');
  mkdirSync(outputRoot, { recursive: true });
  const sourcePlan = loadOfslPackagePlan({ rootDir: sourceRoot });
  const version = sourcePlan.suiteVersion;
  const composition = findOfslPackage(sourcePlan, 'composition:ofstd');
  const packageIds = ['support:runtime', 'support:consumer-kit', composition.id,
    ...composition.units.map((unit) => sourcePlan.packages[`unit:${unit}`]).filter((descriptor) => descriptor.publish).map(({ id }) => id)];
  const packages = packageIds.map((id) => {
    const descriptor = findOfslPackage(sourcePlan, id);
    const dependencies = ofslNpmDependencies(sourcePlan, descriptor);
    return { name: descriptor.name, version: descriptor.version, dependencies, runtimeDependency: dependencies['@openfsn/ofsl-runtime'] ?? null };
  });
  if (legacy) {
    assert.equal(version, '2.0.0');
    assert.equal(packages.find(({ name }) => name === '@openfsn/ofsl-numeric').version, '2.0.0');
  }
  const candidateManifest = { candidateId: 'ofsl-v2-formal-fixture', sourceCommit: 'a'.repeat(40) };
  const layout = resolveOfslOutputLayout({
    sourceRoot,
    outputBaseRoot: outputRoot,
    mode: 'release',
    candidateId: candidateManifest.candidateId,
  });
  const artifactRoot = layout.paths.packages;
  const deliveryRoot = resolve(layout.paths.sdk, 'modules', 'ofstd');
  const receiptRelativePath = `reports/release/${version}/ofstd-fresh-offline-consumers-receipt.json`;
  const candidateBinding = {
    candidateId: candidateManifest.candidateId,
    sourceCommit: candidateManifest.sourceCommit,
    outputRoot: relative(sourceRoot, outputRoot).replaceAll('\\', '/'),
    artifactRoot: relative(sourceRoot, artifactRoot).replaceAll('\\', '/'),
    deliveryRoot: relative(sourceRoot, deliveryRoot).replaceAll('\\', '/'),
  };
  mkdirSync(artifactRoot, { recursive: true });
  mkdirSync(deliveryRoot, { recursive: true });
  const packageName = `openfsn-ofstd-${composition.version}.tgz`;
  const packagePath = resolve(artifactRoot, packageName);
  const deliveryPath = resolve(deliveryRoot, 'manifest.json');
  writeFileSync(packagePath, 'candidate-package-bytes', 'utf8');
  writeFileSync(deliveryPath, '{"candidate":true}\n', 'utf8');
  const absoluteCandidateBinding = { ...candidateBinding, outputRoot };
  const commandResults = checker.buildFreshOfflineCommands(version, deliveryRoot, {
    artifactRoot,
    candidateBinding: absoluteCandidateBinding,
  }).map((command) => ({ ...command, exitCode: 0, summary: 'candidate readback' }));
  const receipt = {
    receiptType: 'fresh-offline-consumers-receipt',
    status: 'GO',
    laneStatus: 'FRESH_OFFLINE_CONSUMER_RECEIPT',
    version,
    module: 'ofstd',
    commit: candidateManifest.sourceCommit,
    finalCommit: candidateManifest.sourceCommit,
    sourceWorktreeStatus: '',
    finalWorktreeStatus: '',
    candidateBinding,
    commandResults,
    packages,
    packageArtifacts: [{
      name: '@openfsn/ofstd',
      path: packageName,
      sha256: sha256OfFile(relative(repoRoot, packagePath).replaceAll('\\', '/')),
      sizeBytes: statSync(packagePath).size,
    }],
    deliveryFiles: [{
      path: 'manifest.json',
      sha256: sha256OfFile(relative(repoRoot, deliveryPath).replaceAll('\\', '/')),
      bytes: statSync(deliveryPath).size,
    }],
  };
  Object.assign(receipt, receiptModel.calculateFreshOfflineReceiptDigests(receipt));
  assert.throws(() => readCandidateFreshOfflineReceipt({ version, candidateManifest, root: sourceRoot, outputRoot, artifactRoot, deliveryRoot }), /receipt 缺失/u);
  writeCanonicalJson(receiptRelativePath, receipt, { rootDir: outputRoot, exclusive: true });
  const readback = readCandidateFreshOfflineReceipt({ version, candidateManifest, root: sourceRoot, outputRoot, artifactRoot, deliveryRoot });
  assert.equal(readback.receipt.receiptDigest, receipt.receiptDigest);
  assert.equal(readback.reference.path, relative(sourceRoot, resolve(outputRoot, receiptRelativePath)).replaceAll('\\', '/'));
  const invalidMetadata = structuredClone(receipt);
  invalidMetadata.packages.find(({ name }) => name === '@openfsn/ofsl-numeric').version = '9.9.9';
  Object.assign(invalidMetadata, receiptModel.calculateFreshOfflineReceiptDigests(invalidMetadata));
  assert.match(receiptModel.verifyFreshOfflineConsumerReceipt({ receipt: invalidMetadata, root: sourceRoot }).join('\n'), /package metadata version 未绑定受信 spec：@openfsn\/ofsl-numeric/u);
  const invalidSuite = { ...receipt, version: '9.9.9' };
  Object.assign(invalidSuite, receiptModel.calculateFreshOfflineReceiptDigests(invalidSuite));
  assert.match(receiptModel.verifyFreshOfflineConsumerReceipt({ receipt: invalidSuite, root: sourceRoot }).join('\n'), /suite version 未绑定 source config/u);
  assert.throws(() => readCandidateFreshOfflineReceipt({
    version,
    candidateManifest: { ...candidateManifest, sourceCommit: 'b'.repeat(40) },
    root: sourceRoot,
    outputRoot,
    artifactRoot,
    deliveryRoot,
  }), /candidate binding sourceCommit|expected clean commit/u);
  assert.throws(() => readCandidateFreshOfflineReceipt({
    version, candidateManifest, root: sourceRoot, outputRoot, artifactRoot,
    deliveryRoot: resolve(outputRoot, 'dist', 'sdk', 'modules', 'other'),
  }), /deliveryRoot/u);
});

test('OFSTD release manifest 覆盖 composition 的聚合包、双轨资产与 C 头', () => {
  const rootDir = createFixtureSource('manifest-source', '0.4.0', { native: { defaultLinkage: 'both' } });
  const packagePlan = loadOfslPackagePlan({ rootDir });
  const nativeRoot = resolve(resolveOfslOutputLayout({ sourceRoot: rootDir }).paths.libraries, 'native');
  const runtimeArchive = `dependencies/ofsl_runtime/${process.platform === 'win32' ? 'ofsl_runtime.lib' : 'libofsl_runtime.a'}`;
  mkdirSync(resolve(nativeRoot, 'dependencies/ofsl_runtime'), { recursive: true });
  writeFileSync(resolve(nativeRoot, runtimeArchive), 'fixture runtime archive\n', { flag: 'wx' });
  for (const unit of ofstdReleaseUnits({ rootDir })) {
    const directory = resolve(nativeRoot, unit);
    mkdirSync(directory, { recursive: true });
    const closure = { format: 'ofsl.native-static-link.v1', library: unit, units: [unit], systemLibraries: [],
      archives: unit === 'foundation' ? [] : [{ target: 'ofsl_runtime', path: runtimeArchive }] };
    writeFileSync(resolve(directory, `ofsl_${unit}_static.link.json`), `${JSON.stringify(closure)}\n`, { flag: 'wx' });
  }
  const artifacts = expectedArtifacts('0.4.0', { moduleName: 'foundation', rootDir, outputRoot: rootDir, packagePlan });
  const paths = new Set(artifacts.map((artifact) => artifact.path));
  assert.equal(paths.size, artifacts.length, 'Foundation expected artifacts must not contain duplicated paths');
  for (const path of [
    'dist/_artifacts/openfsn-ofstd-0.4.0.tgz',
    'dist/wasm/foundation/foundation.wasm',
    'cpp/runtime/ofsn_alloc.h',
    'cpp/runtime/ofsn_abi.h',
    'cpp/runtime/ofsn_random.h',
    'cpp/runtime/ofsn_status.h',
    'dist/_artifacts/openfsn-ofsl-numeric-0.4.0.tgz',
    'dist/_artifacts/openfsn-ofsl-math-0.4.0.tgz',
    'dist/_artifacts/openfsn-ofsl-memory_buffer-0.4.0.tgz',
    'dist/_artifacts/openfsn-ofsl-text_codec-0.4.0.tgz',
    'dist/_artifacts/openfsn-ofsl-collections-0.4.0.tgz',
    'dist/_artifacts/openfsn-ofsl-time-0.4.0.tgz',
    'dist/_artifacts/openfsn-ofsl-deterministic_random-0.4.0.tgz',
    'dist/_artifacts/openfsn-ofsl-atomic-0.4.0.tgz',
    'dist/_artifacts/openfsn-ofsl-synchronization-0.4.0.tgz',
    'dist/_artifacts/openfsn-ofsl-execution-0.4.0.tgz',
    'dist/_artifacts/openfsn-ofsl-debug-0.4.0.tgz',
    'dist/wasm/binary/binary.wasm',
    'dist/wasm/memory_buffer/memory_buffer.wasm',
    'dist/wasm/text_codec/text_codec.wasm',
    'dist/wasm/collections/collections.wasm',
    'dist/wasm/time/time.wasm',
    'dist/wasm/deterministic_random/deterministic_random.wasm',
    'dist/wasm/atomic/atomic.wasm',
    'dist/wasm/synchronization/synchronization.wasm',
    'dist/wasm/execution/execution.wasm',
    'dist/wasm/debug/debug.wasm',
    'cpp/c_api/ofsn_numeric.h',
    'cpp/c_api/ofsn_math.h',
    'cpp/c_api/ofsn_binary.h',
    'cpp/c_api/ofsn_memory_buffer.h',
    'cpp/c_api/ofsn_text_codec.h',
    'cpp/c_api/ofsn_collections.h',
    'cpp/c_api/ofsn_time.h',
    'cpp/c_api/ofsn_deterministic_random.h',
    'cpp/c_api/ofsn_atomic.h',
    'cpp/c_api/ofsn_synchronization.h',
    'cpp/c_api/ofsn_execution.h',
    'cpp/c_api/ofsn_debug.h',
    process.platform === 'win32'
      ? 'build/native/foundation/ofsl_foundation.dll'
      : `build/native/foundation/${process.platform === 'darwin' ? 'libofsl_foundation.dylib' : 'libofsl_foundation.so'}`,
    process.platform === 'win32'
      ? 'build/native/numeric/ofsl_numeric_static.lib'
      : 'build/native/numeric/libofsl_numeric_static.a',
    'dist/cpp_sdk/foundation/Foundation.hpp',
    'dist/cpp_sdk/numeric/Numeric.cpp',
    'dist/cpp_sdk/execution/ExecutionTypes.hpp',
  ]) {
    assert.equal(paths.has(path), true, `missing Foundation release artifact: ${path}`);
  }

  for (const path of paths) {
    assert.equal(path.includes('openfsn-ofsl-foundation'), false, `Foundation must not use a normal-module package: ${path}`);
    assert.equal(path.includes('ofsn_foundation.h'), false, `Foundation must not invent a unit C header: ${path}`);
  }
});

test('OFSTD formal release profile 只执行 canonical Foundation 交付门禁', () => {
  const gates = moduleCommandGates('foundation', '0.4.0');
  const names = gates.map((gate) => gate.name);
  assert.deepEqual(names, [
    'native',
    'wasm',
    'crosslang',
    'active-sdk',
    'coverage',
    'sanitizer',
    'stress',
    'offline',
    'usage-gate',
  ]);
  assert.equal(gates.flatMap((gate) => gate.steps).some((step) => step.path.includes('Filesystem')), false);
  assert.equal(gates.flatMap((gate) => gate.steps).some((step) => step.path.includes('filesystem')), false);
  const sdkSteps = gates.find((gate) => gate.name === 'active-sdk').steps;
  assert.deepEqual(sdkSteps[0], {
    path: 'tests/ofstd/release/check-sdk-packages.mjs',
    args: ['--version', '0.4.0', '--module', 'ofstd', '--delivery-root', 'temp/delivery-candidates/0.4.0/ofstd'],
  });
  assert.deepEqual(gates.find((gate) => gate.name === 'offline').steps[0].args, [
    '--version', '0.4.0', '--module', 'ofstd', '--delivery-root', 'temp/delivery-candidates/0.4.0/ofstd',
  ]);
  assert.deepEqual(gates.find((gate) => gate.name === 'crosslang').steps[0], {
    path: 'tests/ofstd/release/check-compatibility-regression.mjs',
    args: ['--version', '0.4.0', '--against=0.8.0'],
  });
  assert.doesNotMatch(JSON.stringify(gates.find((gate) => gate.name === 'crosslang')), /--readback/);
});

test('Foundation audit builder 装配完整 OFSTD formal profile 后才进入 quick diagnostic', () => {
  const outputRoot = resolve(formalPathSafetyRoot, 'foundation-audit-quick');
  mkdirSync(outputRoot, { recursive: true });
  const result = buildAuditReport('2.0.0', {
    moduleName: 'foundation',
    deliveryRoot: resolve(resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot }).paths.sdk, 'modules/foundation'),
    outputRoot,
    quick: true,
  });

  assert.equal(result.path, null);
  assert.equal(result.schemaFailures.length, 0);
  assert.deepEqual(result.report.gates.map((gate) => gate.name), REQUIRED_OFSTD_RELEASE_GATE_NAMES);
  assert.ok(result.report.gates.every((gate) => gate.status === 'blocked'));
});

test('OFSTD add-only 快照由 composition 聚合版本化能力契约与 ABI', () => {
  const expectedUnits = [
    'foundation',
    'numeric',
    'math',
    'binary',
    'memory_buffer',
    'text_codec',
    'collections',
    'time',
    'deterministic_random',
    'atomic',
    'synchronization',
    'execution',
    'debug',
  ];
  assert.deepEqual(ofstdReleaseUnits(), expectedUnits);

  const idl = collectCurrentIdl({ moduleName: 'foundation' });
  assert.deepEqual(Object.keys(idl.services), [
    'Foundation',
    'Numeric',
    'Math',
    'Binary',
    'MemoryBuffer',
    'TextCodec',
    'Collections',
    'Time',
    'DeterministicRandom',
    'Atomic',
    'Synchronization',
    'Execution',
    'Debug',
  ]);
  assert.equal('numeric.Type' in idl.types, true);
  assert.equal('math.Operation' in idl.types, true);
  assert.equal('binary.ByteOrder' in idl.types, true);
  assert.equal('memory_buffer.Buffer' in idl.types, true);
  assert.equal('text_codec.Encoding' in idl.types, true);
  assert.equal('collections.ValueKind' in idl.types, true);
  assert.equal('time.ClockKind' in idl.types, true);
  assert.equal('deterministic_random.DeterministicRandomAlgorithm' in idl.types, true);
  assert.equal('atomic.MemoryOrder' in idl.types, true);
  assert.equal('synchronization.Mutex' in idl.types, true);
  assert.equal('execution.Executor' in idl.types, true);
  assert.equal('debug.ConsoleLevel' in idl.types, true);

  const outputRoot = resolve(formalPathSafetyRoot, 'abi-output');
  mkdirSync(outputRoot);
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode: 'release', candidateId: 'foundation-abi-fixture' });
  const generated = runGenerator({ moduleNames: expectedUnits, outputRoot, generatedRoot: layout.paths.generated });
  assert.deepEqual(generated.failures, [], 'WASM 清单必须由当前 Generator 生成');
  for (const unit of expectedUnits) {
    const directory = resolve(layout.paths.generated, 'wasm', unit);
    const names = parseWasmExports(readFileSync(resolve(directory, 'exports.cmake'), 'utf8')).map(normalizeWasmExportName);
    assert.ok(names.length > 0, `${unit} WASM 清单不能为空`);
    writeFileSync(resolve(directory, `${unit}.wasm`), createWasmFunctionExports(names), { flag: 'wx' });
  }
  const abi = collectCurrentAbi({ moduleName: 'foundation', layout });
  const symbols = abi.capiSymbols.symbols.map((symbol) => symbol.name);
  const unitRepresentativeSymbols = {
    numeric: 'ofsn_numeric_convert',
    math: 'ofsn_math_unary_execute',
    binary: 'ofsn_binary_numeric_read',
    memory_buffer: 'ofsn_memory_buffer_create',
    text_codec: 'ofsn_memory_utf8_validate',
    collections: 'ofsn_collections_value_create',
    time: 'ofsn_clock_now',
    deterministic_random: 'ofsn_random_sequence_create',
    atomic: 'ofsn_atomic_value_create',
    synchronization: 'ofsn_mutex_create',
    execution: 'ofsn_executor_create',
    debug: 'ofsn_console_debug_write',
  };
  assert.deepEqual(Object.keys(unitRepresentativeSymbols), expectedUnits.slice(1));
  for (const symbol of Object.values(unitRepresentativeSymbols)) {
    assert.equal(symbols.includes(symbol), true, `C API 缺少 OFSTD unit 代表符号：${symbol}`);
    assert.equal(abi.wasmExports.exports.includes(symbol), true, `WASM 缺少 OFSTD unit 代表符号：${symbol}`);
  }
  const expectedTimeApiSymbols = [
    'ofsn_duration_normalize',
    'ofsn_duration_compare',
    'ofsn_duration_add',
    'ofsn_duration_subtract',
    'ofsn_duration_convert',
    'ofsn_instant_compare',
    'ofsn_instant_add',
    'ofsn_instant_subtract',
    'ofsn_instant_difference',
    'ofsn_instant_iso8601_format',
    'ofsn_instant_iso8601_parse',
    'ofsn_clock_now',
    'ofsn_clock_info',
  ].sort();
  assert.deepEqual(
    symbols.filter((name) => /^(ofsn_duration_|ofsn_instant_|ofsn_clock_)/.test(name)).sort(),
    expectedTimeApiSymbols,
  );
  assert.equal(symbols.some((name) => name.startsWith('ofsn_time_') && !name.startsWith('ofsn_time_zone_')), false);
  assert.deepEqual(
    abi.wasmExports.exports
      .filter((name) => /^(ofsn_duration_|ofsn_instant_|ofsn_clock_)/.test(name))
      .sort(),
    expectedTimeApiSymbols,
  );
  assert.equal(abi.wasmExports.exports.some((name) => name.startsWith('ofsn_time_') && !name.startsWith('ofsn_time_zone_')), false);
});

test('release 输入洁净性必须在生成制品前快照', () => {
  assert.equal(releaseInputWorktreeGate('').status, 'passed');
  assert.equal(releaseInputWorktreeGate('?? dist/sdk/').status, 'not_delivered');
});

test('baseline breaking blocking 数组必须展平，确保 ERROR status 不被 nested array 吞掉', () => {
  const blockingItems = [];
  appendBlockingItems(blockingItems, [
    { code: 'ABI_BREAKING_CHANGE', severity: 'ERROR', message: 'baseline breaking' },
  ]);
  assert.equal(blockingItems.some(Array.isArray), false);
  assert.equal(blockingItems.some((item) => item.severity === 'ERROR'), true);
});

test('OFSTD formal profile 只使用 release-binding owner 的 canonical 15 gates', () => {
  const profile = buildOfstdFormalProfile('1.0.0');
  assert.deepEqual(profile.map((gate) => gate.name), [...REQUIRED_OFSTD_RELEASE_GATE_NAMES]);
  assert.equal(new Set(profile.map((gate) => gate.name)).size, 15);
  assert.doesNotMatch(JSON.stringify(profile), /foundation-package|foundation-matrix|ofstd-sanitizer|allow-partial-dist/);
  assert.deepEqual(buildOfstdFormalProfile('2.0.0').find(({ name }) => name === 'stress').steps, [{
    path: 'tests/ofstd/stress/check-stress.mjs',
    args: ['--version', '2.0.0'],
  }]);
});

test('formal profile missing/duplicate/old gate names 必须 fail-closed', () => {
  const passing = buildOfstdFormalProfile('1.0.0').map((gate) => ({
    name: gate.name,
    status: 'passed',
    receiptReadback: true,
    formalReceipt: createFormalGateReceipt({
      gateName: gate.name,
      commit: 'a'.repeat(40),
      command: { argv: ['node', gate.name] },
      exitCode: 0,
      stdout: gate.name,
      structuredResult: { gate: gate.name },
    }),
  }));
  const cases = [
    passing.slice(1),
    [...passing, { name: 'schema', status: 'passed', receiptReadback: true }],
    passing.map((gate) => gate.name === 'foundation-package' ? gate : gate),
  ];
  cases[2][0] = { name: 'foundation-package', status: 'passed', receiptReadback: true };
  for (const gates of cases) {
    const result = validateOfstdFormalGateResults(gates, { expectedCommit: 'a'.repeat(40) });
    assert.equal(result.status, 'NO-GO');
    assert.ok(result.reasons.length > 0);
  }
});

test('formal quick/skip/failed receipt/commit mismatch 均必须明确阻断', () => {
  const profile = buildOfstdFormalProfile('1.0.0');
  const quick = validateOfstdFormalGateResults([], { quick: true, expectedCommit: 'a'.repeat(40) });
  assert.equal(quick.status, 'NO-GO');
  assert.equal(quick.blockedGateNames.length, profile.length);

  for (const mutation of [
    (gates) => gates.map((gate) => gate.name === 'coverage' ? { ...gate, receiptReadback: false } : gate),
    (gates) => gates.map((gate) => gate.name === 'stress' ? { ...gate, status: 'skipped' } : gate),
    (gates) => gates.map((gate) => gate.name === 'sanitizer' ? { ...gate, receiptCommit: 'b'.repeat(40) } : gate),
    (gates) => gates.map((gate) => gate.name === 'native' ? { ...gate, receiptCommit: undefined } : gate),
  ]) {
    const gates = mutation(profile.map((gate) => ({
      name: gate.name,
      status: 'passed',
      receiptReadback: true,
      receiptCommit: 'a'.repeat(40),
      formalReceipt: createFormalGateReceipt({
        gateName: gate.name,
        commit: 'a'.repeat(40),
        command: { argv: ['node', gate.name] },
        exitCode: 0,
        stdout: gate.name,
        structuredResult: { gate: gate.name },
      }),
    })));
    const result = validateOfstdFormalGateResults(gates, { expectedCommit: 'a'.repeat(40) });
    assert.equal(result.status, 'NO-GO');
    assert.ok(result.reasons.some((reason) => /coverage|stress|sanitizer|receipt|commit|skip/i.test(reason)));
  }
});

test('formal gate receipt 必须拒绝越界 absolute/relative path、缺失 commit 与 NO-GO receipt', () => {
  assert.throws(() => resolveFormalReceiptPath('reports/../scripts/not-a-receipt.json'), /temp\/reports|受管根/);
  assert.throws(() => resolveFormalReceiptPath('C:/outside/formal-receipt.json'), /temp\/reports|受管根/);
  const receipt = createFormalGateReceipt({
    gateName: 'coverage',
    commit: 'a'.repeat(40),
    command: { path: 'scripts/release/coverage-formal.mjs', argv: ['node', 'coverage-formal.mjs'] },
    exitCode: 0,
    stdout: 'coverage aggregate passed',
    structuredResult: { ts: 'GO', cpp: 'GO' },
  });
  assert.deepEqual(validateFormalGateReceipt(receipt, { gateName: 'coverage', expectedCommit: 'a'.repeat(40) }), []);
  assert.ok(validateFormalGateReceipt({ ...receipt, status: 'NO-GO' }, { gateName: 'coverage', expectedCommit: 'a'.repeat(40) }).length > 0);
  assert.ok(validateFormalGateReceipt({ ...receipt, commit: undefined }, { gateName: 'coverage', expectedCommit: 'a'.repeat(40) }).length > 0);
  assert.throws(() => readFormalGateReceipt('scripts/release/not-a-receipt.json'), /temp\/reports|受管根/);
});

test('formal gate receipt 创建与校验必须无条件绑定 sourceBinding.commit', () => {
  const commit = 'a'.repeat(40);
  assert.throws(() => createFormalGateReceipt({
    gateName: 'coverage',
    commit,
    command: { argv: ['node', 'coverage-formal.mjs'] },
    exitCode: 0,
    sourceBinding: { commit: 'b'.repeat(40), worktreeStatus: '' },
  }), /sourceBinding.*commit|commit.*sourceBinding/i);
  const receipt = createFormalGateReceipt({
    gateName: 'coverage',
    commit,
    command: { argv: ['node', 'coverage-formal.mjs'] },
    exitCode: 0,
    sourceBinding: { commit, worktreeStatus: '' },
  });
  const forged = {
    ...receipt,
    sourceBinding: { ...receipt.sourceBinding, commit: 'b'.repeat(40) },
  };
  forged.sourceBindingDigest = sha256OfCanonicalJson(forged.sourceBinding);
  const { evidenceDigest: _evidenceDigest, ...withoutDigest } = forged;
  forged.evidenceDigest = sha256OfCanonicalJson(withoutDigest);
  assert.ok(validateFormalGateReceipt(forged, { gateName: 'coverage' })
    .some((reason) => /sourceBinding|source binding|commit/i.test(reason)));
});

test('assertManagedPath 必须校验 root realpath，允许 Windows 大小写/分隔符差异并拒绝越界 seam', () => {
  const root = resolve(formalPathSafetyRoot, 'realpath-root');
  mkdirSync(root, { recursive: true });
  writeFileSync(resolve(root, 'receipt.json'), '{}\n', 'utf8');
  const equivalentRealRoot = process.platform === 'win32' ? root.toUpperCase().replaceAll('\\', '/') : root;
  assert.doesNotThrow(() => assertManagedPath('receipt.json', {
    rootDir: root,
    realpathFn: () => equivalentRealRoot,
  }));
  assert.throws(() => assertManagedPath('receipt.json', {
    rootDir: root,
    realpathFn: () => resolve(formalPathSafetyRoot, 'outside-root'),
  }), /realpath|symlink|junction|受管 root/i);
  const junctionParent = resolve(root, 'junction-parent');
  mkdirSync(junctionParent, { recursive: true });
  assert.throws(() => assertManagedPath('junction-parent/receipt.json', {
    rootDir: root,
    lstatFn: (candidate) => candidate === junctionParent
      ? { isSymbolicLink: () => true, isDirectory: () => true, isFile: () => false }
      : lstatSync(candidate),
  }), /symlink|junction/i);
});

test('assertManagedPath 默认 backend 接受真实中文 case 并拒绝 root 和祖先 Junction', async () => {
  const fs = await import('node:fs');
  const taskRoot = resolve(repoRoot, 'temp/p42-internal-path-backend-testing-20261014');
  mkdirSync(taskRoot, { recursive: true });
  const sandbox = fs.mkdtempSync(resolve(taskRoot, 'release-root-'));
  const root = resolve(sandbox, '中文Case', '内部Root');
  const rootLink = resolve(sandbox, 'root-link');
  const ancestorLink = resolve(sandbox, 'ancestor-link');
  try {
    writeFileSync(resolve(sandbox, 'README.md'), 'release 默认 backend 真实 root/Junction 夹具，结束后只清理本目录。\n');
    mkdirSync(resolve(root, '内层Dir'), { recursive: true });
    writeFileSync(resolve(root, '内层Dir', 'receipt.json'), '{}\n', 'utf8');
    for (const candidate of process.platform === 'win32' ? [root, root.toUpperCase(), root.toLowerCase()] : [root]) {
      const metadata = assertManagedPath('内层Dir/receipt.json', { rootDir: candidate });
      assert.equal(metadata.isFile(), true);
      assert.equal(metadata.size, 3);
    }
    symlinkSync(root, rootLink, process.platform === 'win32' ? 'junction' : 'dir');
    symlinkSync(resolve(root, '..'), ancestorLink, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => assertManagedPath('内层Dir/receipt.json', { rootDir: rootLink }), /受管 root 必须是普通目录/u);
    assert.throws(() => assertManagedPath('内层Dir/receipt.json', { rootDir: resolve(ancestorLink, '内部Root') }), /祖先链禁止 symlink\/junction/u);
    assert.equal(fs.readFileSync(resolve(root, '内层Dir', 'receipt.json'), 'utf8'), '{}\n');
  } finally {
    for (const link of [rootLink, ancestorLink]) {
      if (fs.existsSync(link)) fs.unlinkSync(link);
    }
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('formal gate receipt 最终 symlink 必须在写入/readback 前 fail-closed', () => {
  mkdirSync(formalPathSafetyRoot, { recursive: true });
  const outside = resolve(formalPathSafetyRoot, 'outside.json');
  const link = resolve(formalPathSafetyRoot, 'receipt.json');
  writeFileSync(outside, '{}\n', 'utf8');
  let lstatFn = lstatSync;
  try {
    symlinkSync(outside, link, 'file');
  } catch (error) {
    assert.equal(error.code, 'EPERM');
    lstatFn = (candidate) => candidate === link
      ? { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false }
      : lstatSync(candidate);
  }
  assert.throws(
    () => resolveFormalReceiptPath(link, { lstatFn }),
    /symlink|junction|普通文件/i,
  );
});

test('formal gate receipt 最终 junction 也必须 fail-closed', () => {
  const link = resolve(formalPathSafetyRoot, 'junction-receipt.json');
  const junctionLstat = (candidate) => candidate === link
    ? { isSymbolicLink: () => true, isDirectory: () => true, isFile: () => false }
    : lstatSync(candidate);
  assert.throws(
    () => resolveFormalReceiptPath(link, { lstatFn: junctionLstat }),
    /symlink|junction|普通文件/i,
  );
});

test('formal gate receipt 不允许所有 ordered gates 共享同一 gateName/evidenceDigest', () => {
  const receipt = createFormalGateReceipt({
    gateName: 'native',
    commit: 'a'.repeat(40),
    command: { argv: ['node', 'native-check.mjs'] },
    exitCode: 0,
    stdout: 'native passed',
    structuredResult: { platform: 'win32-x64' },
  });
  const shared = { ...receipt };
  assert.ok(validateFormalGateReceipt(shared, { gateName: 'wasm', expectedCommit: 'a'.repeat(40) }).some((reason) => /gateName/i.test(reason)));
  assert.notEqual(receipt.evidenceDigest, createFormalGateReceipt({
    gateName: 'wasm',
    commit: 'a'.repeat(40),
    command: { argv: ['node', 'wasm-check.mjs'] },
    exitCode: 0,
    stdout: 'wasm passed',
    structuredResult: { platform: 'win32-x64' },
  }).evidenceDigest);
});

test('malformed sourceBinding/command/digest 必须返回 failures 而不是 throw', () => {
  const circular = {};
  circular.self = circular;
  for (const malformed of [
    { sourceBinding: circular },
    { command: { argv: circular } },
    { evidenceDigest: circular },
  ]) {
    let reasons;
    assert.doesNotThrow(() => {
      reasons = validateFormalGateReceipt(malformed, {
        gateName: 'native',
        expectedCommit: 'a'.repeat(40),
        expectedSourceBinding: { commit: 'a'.repeat(40), worktreeStatus: '' },
      });
    });
    assert.ok(reasons.length > 0);
  }
});

test('underlying gate evidence 必须校验 gate-specific type/status/commit/digest', () => {
  const good = {
    receiptType: 'HOST_WASM_RECEIPT',
    status: 'HOST_WASM_RECEIPT',
    commit: 'a'.repeat(40),
    receiptDigest: 'b'.repeat(64),
  };
  assert.deepEqual(validateUnderlyingGateEvidence('wasm', good, {
    expectedCommit: 'a'.repeat(40),
    expectedDigest: 'b'.repeat(64),
    expectedType: 'HOST_WASM_RECEIPT',
  }), []);
  assert.ok(validateUnderlyingGateEvidence('wasm', { ...good, status: 'NO-GO' }, { expectedCommit: 'a'.repeat(40), expectedDigest: 'b'.repeat(64), expectedType: 'HOST_WASM_RECEIPT' }).length > 0);
  assert.ok(validateUnderlyingGateEvidence('wasm', { ...good, receiptType: 'wrong' }, { expectedCommit: 'a'.repeat(40), expectedDigest: 'b'.repeat(64), expectedType: 'HOST_WASM_RECEIPT' }).length > 0);
  assert.ok(validateUnderlyingGateEvidence('wasm', { ...good, receiptDigest: 'c'.repeat(64) }, { expectedCommit: 'a'.repeat(40), expectedDigest: 'b'.repeat(64), expectedType: 'HOST_WASM_RECEIPT' }).length > 0);
});
