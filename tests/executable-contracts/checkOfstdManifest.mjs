import assert from 'node:assert/strict';

import { readJson, validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { listActiveModuleNames } from '../../scripts/generator/load-sdk-targets.mjs';
import { validateSdkCompositions } from '../../scripts/generator/lib/sdk-composition.mjs';

const registry = readJson('ofsl/registry/modules.json');
const schema = readJson('ofsl/schema/modules.v1.schema.json');
const errors = readJson('ofsl/registry/errors.json');
const sdkTargets = readJson('ofsl/registry/sdk-targets.json');
const activeTargets = ['ts', 'cpp_sdk'];
const tier1 = ['wasm', 'cpp'];
const build = {
  wasm: 'scripts/wasm/build-module-wasm.mjs',
  native: 'scripts/native/build-module-native.mjs',
};
const units = {
  numeric: { surface: 'Numeric', base: 9000, range: [-9000, -9999], coreBinding: 'generated_core_anchor' },
  math: { surface: 'Math', base: 10000, range: [-10000, -10999], coreBinding: 'generated_core_anchor' },
  binary: { surface: 'Binary', base: 11000, range: [-11000, -11999], coreBinding: 'generated_core_anchor' },
  memory_buffer: { surface: 'MemoryBuffer', base: 12000, range: [-12000, -12999], coreBinding: 'generated_core_anchor', binaryUnit: 'ofsl_memory_buffer' },
  text_codec: { surface: 'TextCodec', base: 42000, range: [-42000, -42999], coreBinding: 'generated_core_anchor', binaryUnit: 'ofsl_text_codec' },
  collections: { surface: 'Collections', base: 13000, range: [-13000, -13999], coreBinding: 'generated_core_anchor', binaryUnit: 'ofsl_collections' },
  time: { surface: 'Time', base: 14000, range: [-14000, -14999], coreBinding: 'generated_core_anchor' },
  deterministic_random: { surface: 'DeterministicRandom', suite: 'deterministic-random', base: 15000, range: [-15000, -15999], coreBinding: 'generated_core_anchor' },
  atomic: { surface: 'Atomic', base: 16000, range: [-16000, -16999], coreBinding: 'generated_core_anchor' },
  synchronization: { surface: 'Synchronization', base: 17000, range: [-17000, -17999], coreBinding: 'generated_core_anchor' },
  execution: { surface: 'Execution', base: 18000, range: [-18000, -18999], coreBinding: 'generated_core_anchor', binaryUnit: 'ofsl_execution' },
  debug: { surface: 'Debug', base: 23000, range: [-23000, -23999], coreBinding: 'generated_core_anchor' },
  text_utils: { surface: 'TextUtils', base: 50000, range: [-50000, -50999], coreBinding: 'generated_core_anchor', binaryUnit: 'ofsl_text_utils' },
};
const compositionUnits = [
  'foundation', 'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections', 'time',
  'deterministic_random', 'atomic', 'synchronization', 'execution', 'debug', 'text_utils',
];
const independentAnchorModules = [
  'crypto_primitives', 'crypto_symmetric', 'crypto_asymmetric', 'crypto_stream',
  'crypto_otp', 'crypto_jose',
  'crypto_gm', 'crypto_pqc', 'crypto_x509',
  'process',
  'filesystem_io', 'filesystem_meta', 'filesystem_watch', 'filesystem_lock', 'filesystem_acl',
  'filesystem_glob', 'filesystem_mmap',
  'logger', 'database', 'compression', 'compression_xz_bzip2', 'archive',
  'collections_concurrent', 'json', 'execution_channel', 'execution_timer',
  'uri', 'config', 'regexp', 'id_snowflake',
  'network_capability', 'network_dns', 'network_tcp', 'network_udp', 'network_cidr',
  'network_http', 'network_websocket', 'network_server', 'network_quic', 'network_tls',
  'storage',
  'platform', 'secret_store', 'device_biometrics', 'hardware_keystore',
  'app_shell', 'app_lifecycle', 'app_connectivity', 'app_permissions', 'app_deeplink',
  'hardware', 'hardware_attestation', 'hardware_peripherals', 'device_identity',
  'format_csv', 'format_xml', 'format_html', 'format_toml_ini', 'format_cbor', 'format_msgpack',
  'intl', 'language',
  'terminal', 'ipc',
  'cache', 'observability',
];
const genericTemplateGroups = [
  'foundation_core', 'foundation_ts', 'foundation_cpp',
  'core_c_api', 'core_runtime', 'core_cpp',
  'ts', 'cpp_sdk',
];
const targetTemplateGroups = {
  ts: 'ts', cpp_sdk: 'cpp_sdk',
};

const oracle = buildOracleCandidate();
assertOfstdManifest(oracle.registry, oracle.errors, oracle.sdkTargets);
assertMutationFailure((value) => value.errors.modules.math.range[0] = -10001, /math error range/);
assertMutationFailure((value) => value.registry.sdkCompositions.ofstd.contractUnits.reverse(), /contractUnits/);
assertMutationFailure((value) => delete value.registry.modules.numeric.coreBinding, /coreBinding/);
assertMutationFailure((value) => value.registry.activeProfiles.push('composite'), /activeProfiles/);
assertMutationFailure((value) => value.sdkTargets.templateGroups.numeric = [], /templateGroup/);

assertOfstdManifest({ ...registry, schema }, errors, sdkTargets);
console.log('[OFSTD manifest] v0.1-v0.7 unit registration 与 active TS/C++ composition 闭合');

function assertOfstdManifest(candidateRegistry, candidateErrors, candidateSdkTargets) {
  const candidateSchema = candidateRegistry.schema ?? schema;
  const cleanRegistry = structuredClone(candidateRegistry);
  delete cleanRegistry.schema;
  assert.deepEqual(validateJsonAgainstSchema(cleanRegistry, candidateSchema), []);
  assert.equal(cleanRegistry.modules.ofstd, undefined, 'OFSTD 聚合不得伪装普通 module');
  assert.equal(cleanRegistry.modules.foundation.contractKind, 'foundation');
  for (const [unit, expected] of Object.entries(units)) {
    assert.deepEqual(cleanRegistry.modules[unit], {
      contractKind: 'module',
      coreBinding: expected.coreBinding,
      ...(expected.binaryUnit ? { binaryUnit: expected.binaryUnit } : {}),
      idl: `ofsl/idl/${unit}/${unit}.json`,
      sdkSurface: expected.surface,
      sdkTargets: activeTargets,
      matrix: {
        tier1,
        tier2: [],
        suites: [expected.suite ?? unit],
        vectorCoverage: cleanRegistry.modules[unit].matrix.vectorCoverage,
      },
      build,
    }, `${unit} module profile/coreBinding 必须精确`);
    assert.deepEqual(candidateErrors.modules[unit], {
      base: expected.base,
      range: expected.range,
    }, `${unit} error range 必须精确`);
  }
  const directStatusModules = Object.entries(cleanRegistry.modules)
    .filter(([, profile]) => profile.coreBinding === 'direct_status')
    .map(([name]) => name).sort();
  assert.deepEqual(directStatusModules, [],
    'OFSTD semantic Core wave 的公开函数不得保留 direct_status shortcut');
  assert.deepEqual(cleanRegistry.activeProfiles, registry.activeProfiles,
    '测试候选必须保留 modules.json 的 SSOT activeProfiles');
  const activeModuleNames = listActiveModuleNames().sort();
  const expectedActiveModuleNames = [...compositionUnits, ...independentAnchorModules].sort();
  assert.deepEqual(activeModuleNames, expectedActiveModuleNames,
    'activeProfiles 必须精确匹配 OFSTD composition 与已晋升交付模块集合');
  const generatedCoreAnchorModules = activeModuleNames
    .filter((name) => cleanRegistry.modules[name]?.coreBinding === 'generated_core_anchor'
      && cleanRegistry.modules[name]?.stage !== 'staged');
  assert.deepEqual(generatedCoreAnchorModules, activeModuleNames,
    '所有默认交付 profile 模块必须由受管 registry 选择 generated_core_anchor');
  assert.deepEqual(cleanRegistry.sdkCompositions.ofstd, {
    sdkSurface: 'OFSTD',
    delivery: { optionalComponents: [] },
    contractUnits: compositionUnits,
    sdkTargets: activeTargets,
    matrix: { tier1, tier2: [], suites: ['foundation', 'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections', 'time', 'deterministic-random', 'atomic', 'synchronization', 'execution', 'debug', 'text_utils'], vectorCoverage: 'complete' },
  }, 'OFSTD contractUnits/suites 顺序必须精确');
  assert.deepEqual(validateSdkCompositions(cleanRegistry), []);
  assert.deepEqual(candidateSdkTargets.alwaysEmitTemplateGroups,
    ['core_c_api', 'core_runtime', 'core_cpp'], 'generic alwaysEmit 链不得漂移');
  assert.deepEqual(Object.keys(candidateSdkTargets.templateGroups ?? {}), genericTemplateGroups,
    'templateGroup 必须精确复用既有 generic registry 链');
  assert.deepEqual(Object.fromEntries(
    candidateSdkTargets.targets.map((target) => [target.id, target.templateGroup])),
  targetTemplateGroups, 'RFC-0029 首阶段两个 active target 必须精确复用 generic templateGroup');
  assert.deepEqual(Object.fromEntries(
    candidateSdkTargets.targets.map((target) => [target.id, target.supportStatus])), {
    ts: 'active', cpp_sdk: 'active',
  });
}

function buildOracleCandidate() {
  const candidateRegistry = structuredClone(registry);
  for (const [unit, expected] of Object.entries(units)) {
    candidateRegistry.modules[unit] = {
      contractKind: 'module', coreBinding: expected.coreBinding,
      ...(expected.binaryUnit ? { binaryUnit: expected.binaryUnit } : {}),
      idl: `ofsl/idl/${unit}/${unit}.json`, sdkSurface: expected.surface,
      sdkTargets: activeTargets,
      matrix: {
        tier1,
        tier2: [],
        suites: [expected.suite ?? unit],
        vectorCoverage: registry.modules[unit].matrix.vectorCoverage,
      },
      build,
    };
  }
  candidateRegistry.sdkCompositions.ofstd = {
    sdkSurface: 'OFSTD', contractUnits: compositionUnits,
    delivery: { optionalComponents: [] },
    sdkTargets: activeTargets,
    matrix: { tier1, tier2: [], suites: ['foundation', 'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections', 'time', 'deterministic-random', 'atomic', 'synchronization', 'execution', 'debug', 'text_utils'], vectorCoverage: 'complete' },
  };
  const candidateSchema = structuredClone(schema);
  candidateSchema.$defs.moduleEntry.properties.coreBinding = { enum: ['direct_status', 'generated_core_anchor'] };
  const candidateErrors = structuredClone(errors);
  for (const [unit, expected] of Object.entries(units)) {
    candidateErrors.modules[unit] = { base: expected.base, range: expected.range };
  }
  return { registry: { ...candidateRegistry, schema: candidateSchema }, errors: candidateErrors, sdkTargets: structuredClone(sdkTargets) };
}

function assertMutationFailure(action, pattern) {
  const candidate = structuredClone(oracle);
  action(candidate);
  assert.throws(
    () => assertOfstdManifest(candidate.registry, candidate.errors, candidate.sdkTargets),
    pattern,
  );
}
