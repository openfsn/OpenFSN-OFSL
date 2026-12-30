// OFSTD formal gate profile：只编排既有权威入口，canonical gate 名称由 release-binding 统一拥有。
import { REQUIRED_OFSTD_RELEASE_GATE_NAMES } from './release-binding.mjs';
import { assertReleaseVersion, repoRoot } from './release-utils.mjs';
import { validateFormalGateReceipt } from './formal-gate-receipt.mjs';
import { readRepositoryVersion } from '../../lib/ofsl-contract-utils.mjs';
import { candidateOfstdFormalReadbackStage } from './candidate-release-gates.mjs';
import { assertReleaseOutputLayoutMode, resolveReleaseOutputLayout } from './ofsl-release-layout.mjs';
import { isCurrentV2Release } from '../diff-baseline.mjs';

const [
  SCHEMA,
  COMPILER,
  GENERATOR,
  REGISTRY,
  BASELINE,
  NATIVE,
  WASM,
  CROSSLANG,
  ACTIVE_SDK,
  COVERAGE,
  SANITIZER,
  STRESS,
  OFFLINE,
  USAGE_GATE,
  RELEASE_COMMIT_BINDING,
] = REQUIRED_OFSTD_RELEASE_GATE_NAMES;

const RECEIPT_REQUIRED = new Set([
  NATIVE,
  WASM,
  CROSSLANG,
  ACTIVE_SDK,
  COVERAGE,
  SANITIZER,
  STRESS,
  OFFLINE,
  USAGE_GATE,
]);

function step(path, args = [], options = {}) {
  return {
    path,
    args: [...args],
    ...(options.command ? { command: options.command } : {}),
  };
}

function gate(name, steps = [], options = {}) {
  return {
    name,
    steps,
    code: options.code ?? 'TEST_MATRIX_FAILED',
    requiresReceiptReadback: options.requiresReceiptReadback ?? RECEIPT_REQUIRED.has(name),
  };
}

export function buildOfstdFormalProfile(version = readRepositoryVersion(), {
  reuseValidatedBuild = false, deliveryRoot = null, against = null, layout = null, baselineInputs = {},
} = {}) {
  assertReleaseVersion(version);
  const currentV2 = isCurrentV2Release(version);
  const selectedDeliveryRoot = deliveryRoot ?? `temp/delivery-candidates/${version}/ofstd`;
  if (typeof selectedDeliveryRoot !== 'string' || selectedDeliveryRoot.length === 0) {
    throw new Error('OFSTD formal profile 必须显式指定 --delivery-root');
  }
  const deliveryArgs = ['--delivery-root', selectedDeliveryRoot];
  const paths = layout?.paths ?? layout;
  const currentLayoutArgs = currentV2 && paths?.mode === 'release'
    ? ['--mode', 'release', '--output-root', paths.outputBaseRoot, '--candidate-id', paths.candidateId] : [];
  const web = baselineInputs.wasmLayout?.paths ?? baselineInputs.wasmLayout;
  const baselineArgs = [
    ...currentLayoutArgs,
    ...(paths?.outputTarget ? ['--output-target', paths.outputTarget] : []),
    ...(web ? ['--web-output-root', web.outputBaseRoot, '--web-candidate-id', web.candidateId] : []),
    ...(baselineInputs.initialReferenceRoot ? ['--initial-reference-root', baselineInputs.initialReferenceRoot] : []),
  ];
  return [
    gate(SCHEMA, [step('scripts/schema/validate-ofsl-schemas.mjs', [
      'ofsl/schema/*.schema.json',
      'ofsl/registry/verify-ir-rules.json',
      'ofsl/registry/errors.json',
      'ofsl/registry/sdk-targets.json',
      'ofsl/registry/modules.json',
      'generator/src/idlc-schema-map.json',
      'ofsl/ir/**/*.json',
      'ofsl/idl/**/*.json',
    ],)], { code: 'SCHEMA_INVALID' }),
    gate(COMPILER, [step('scripts/compiler/compile-dsl.mjs', ['--check', '--profile', 'v2'])], {
      code: 'COMPILER_CHECK_FAILED',
    }),
    gate(GENERATOR, [
      // formal lane 禁止 --allow-partial-dist；缺任何 active 产物必须真实失败。
      step('scripts/generator/generate-from-idl.mjs', ['--check', '--all-modules']),
      step('scripts/generator/check-template-contracts.mjs'),
    ], { code: 'GENERATOR_CHECK_FAILED' }),
    gate(REGISTRY, [step('scripts/quality/check-sdk-target-registry.mjs')], {
      code: 'GENERATOR_CHECK_FAILED',
    }),
    gate(BASELINE, [step('tests/ofstd/release/check-release-baseline.mjs', currentV2
      ? ['--readback', '--version', version, '--profile', 'ofstd', `--against=${against ?? 'none'}`,
        '--record-path', `reports/release/${version}/baseline/ofstd/baseline-record.json`, ...baselineArgs]
      : ['--readback', '--against=0.8.0'])], { code: 'ABI_BREAKING_CHANGE' }),
    gate(NATIVE, [
      step('tests/ofstd/release/check-native-artifacts.mjs', [
        '--version', version, '--module', 'ofstd',
        ...(reuseValidatedBuild ? ['--reuse-validated-build'] : []),
      ]),
      step('tests/ofstd/release/check-native-artifacts.mjs', ['--version', version, '--module', 'ofstd', '--readback-required-platforms']),
    ]),
    gate(WASM, [step('tests/ofstd/release/check-wasm-artifacts.mjs', [
      '--version', version, '--module', 'ofstd',
      ...(reuseValidatedBuild ? ['--reuse-validated-build'] : []),
      ...deliveryArgs,
    ])]),
    // compatibility gate 必须在本次 source S 实跑完整回归，再由 wrapper readback 该次 receipt；禁止复用旧 receipt。
    gate(CROSSLANG, [step('tests/ofstd/release/check-compatibility-regression.mjs', ['--version', version, '--against=0.8.0'])]),
    gate(ACTIVE_SDK, [step('tests/ofstd/release/check-sdk-packages.mjs', ['--version', version, '--module', 'ofstd', ...deliveryArgs, ...currentLayoutArgs])]),
    gate(COVERAGE, [
      step('scripts/release/coverage-ts.mjs', ['--version', version]),
      step('scripts/release/coverage-cpp.mjs', ['--version', version]),
    ]),
    gate(SANITIZER, [step('tests/ofstd/sanitizer/check-sanitizers.mjs')]),
    gate(STRESS, [step('tests/ofstd/stress/check-stress.mjs', ['--version', version])]),
    gate(OFFLINE, [step('tests/ofstd/release/check-fresh-offline-consumers.mjs', ['--version', version, '--module', 'ofstd', ...deliveryArgs, ...currentLayoutArgs])]),
    gate(USAGE_GATE, [step('scripts/quality/check-ofstd-usage.mjs', ['--formal', '--version', version])]),
    gate(RELEASE_COMMIT_BINDING, [], { code: 'ARTIFACT_MISSING' }),
  ];
}

export function validateOfstdFormalGateResults(results, { quick = false, expectedCommit = null,
  candidateManifest = null, layout = null, rootDir = repoRoot, environment = process.env, evidenceBoundaryRoot } = {}) {
  const reasons = [];
  const blockedGateNames = quick ? [...REQUIRED_OFSTD_RELEASE_GATE_NAMES] : [];
  if (quick) {
    return {
      status: 'NO-GO',
      reasons: ['OFSTD formal --quick 仅允许诊断；所有 required gate 均明确 blocked。'],
      blockedGateNames,
    };
  }
  if (!Array.isArray(results)) {
    return { status: 'NO-GO', reasons: ['OFSTD formal gate 结果不是数组。'], blockedGateNames };
  }
  if (candidateManifest) {
    try {
      if (!candidateManifest.candidateId || candidateManifest.sourceCommit !== expectedCommit) {
        throw new Error('candidate manifest 未绑定当前 candidateId/source commit');
      }
      layout = resolveReleaseOutputLayout({ sourceRoot: rootDir, layout, environment });
      assertReleaseOutputLayoutMode(layout, { mode: 'release', candidateId: candidateManifest.candidateId });
    } catch (error) {
      return { status: 'NO-GO', reasons: [`OFSTD formal candidate 权威绑定无效：${error.message}`], blockedGateNames };
    }
  }

  const actualNames = results.map((result) => result?.name);
  const expectedNames = [...REQUIRED_OFSTD_RELEASE_GATE_NAMES];
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    const expectedSet = new Set(expectedNames);
    const actualSet = new Set(actualNames);
    const missing = expectedNames.filter((name) => !actualSet.has(name));
    const duplicates = actualNames.filter((name, index) => actualNames.indexOf(name) !== index);
    const unknown = actualNames.filter((name) => !expectedSet.has(name));
    reasons.push(`OFSTD formal gate 顺序/集合不匹配：missing=${missing.join(',') || 'none'} duplicates=${[...new Set(duplicates)].join(',') || 'none'} unknown=${unknown.join(',') || 'none'}`);
  }

  const profileByName = new Map(REQUIRED_OFSTD_RELEASE_GATE_NAMES.map((name) => [name, { requiresReceiptReadback: RECEIPT_REQUIRED.has(name) }]));
  for (const name of expectedNames) {
    const result = results.find((item) => item?.name === name);
    if (!result) continue;
    if (result.status !== 'passed') {
      reasons.push(`OFSTD formal gate ${name}=${result.status ?? 'not-run'}，required gate 必须 passed。`);
    }
    if (expectedCommit && (!result.receiptCommit || result.receiptCommit !== expectedCommit)) {
      reasons.push(`OFSTD formal gate ${name} receipt commit=${result.receiptCommit ?? 'missing'} 与 source commit=${expectedCommit} 不一致。`);
    }
    if (profileByName.get(name)?.requiresReceiptReadback && result.status === 'passed' && result.receiptReadback !== true) {
      reasons.push(`OFSTD formal gate ${name} 缺少真实 receipt readback，不能由脚本存在或退出码替代。`);
    }
    if (result.status === 'passed') {
      const expectedCandidateStage = candidateManifest ? candidateOfstdFormalReadbackStage(name)?.stageName : undefined;
      for (const reason of validateFormalGateReceipt(result.formalReceipt, { gateName: name, expectedCommit,
        rootDir, environment, evidenceBoundaryRoot, expectedCandidateStage, expectedCandidateLayout: candidateManifest ? layout : undefined })) {
        reasons.push(`OFSTD formal gate ${name} formal receipt：${reason}`);
      }
    }
  }
  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    blockedGateNames,
  };
}

export function ofstdFormalGateNames() {
  return [...REQUIRED_OFSTD_RELEASE_GATE_NAMES];
}
