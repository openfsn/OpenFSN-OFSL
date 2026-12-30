import assert from 'node:assert/strict';
import {
  existsSync,
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import {
  buildCandidateStagePlan,
  buildDeliveryRoot,
  buildModuleStagePlan,
  readCandidateManifest,
  releaseBindingOptionsForBuildReport,
  parseArgs,
} from '../../scripts/build/build-all.mjs';
import { listActiveModuleNames, loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { cleanGenerated } from '../../scripts/clean/clean-generated.mjs';
import { writeCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';
import { resolveReleaseGateRequest } from '../../scripts/release/release-gate.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { ciNpmInvocation, ciStagesForLayout } from '../../scripts/ci/ofsl-ci.mjs';
import { candidateVersion, finalCandidateFixture, signCandidate } from './buildAllFoundationFixtures.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const tempBase = resolve(repoRoot, 'temp');
const releaseVersion = '2.8.3';
const { equal, deepEqual, ok, throws } = assert;

test('build:all 参数解析必须要求 module 并 canonicalize ofstd', () => {
  throws(
    () => parseArgs(['--version', releaseVersion]),
    /必须显式提供 --module/,
  );
  deepEqual(
    parseArgs(['--version', releaseVersion, '--module', 'logger']),
    { version: releaseVersion, against: null, module: 'logger' },
  );
  deepEqual(
    parseArgs(['--version', releaseVersion, '--against=0.9.0', '--module=ofstd']),
    { version: releaseVersion, against: '0.9.0', module: 'foundation' },
  );
});

test('candidate 原 preflight 拒绝未冻结 Native 覆盖工具身份的旧映射', () => {
  const registry = loadModulesRegistry();
  const plan = planCandidateStage({
    version: candidateVersion,
    candidateManifest: finalCandidateFixture(registry),
    registry,
  });
  throws(() => plan.stages.find(({ name }) => name === 'candidate:preflight').run(),
    /candidate nativeCoverageDigest 缺失或无效/u);
});

test('build:all delivery root 唯一绑定 release version 与 SDK profile', () => {
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot });
  equal(buildDeliveryRoot(releaseVersion, 'ofstd', layout), resolve(layout.paths.sdk, 'modules/ofstd'));
  throws(() => buildDeliveryRoot('../unsafe', 'ofstd'), /invalid|无效|semver/i);
});

test('module 计划同时绑定指定 Source、候选布局和环境', () => {
  const sourceRoot = createCandidateSourceRoot();
  try {
    const candidateId = 'module-source-001';
    const outputTarget = resolveOfslOutputLayout({ sourceRoot, mode: 'release', candidateId }).paths.outputTarget;
    const binding = { sourceRoot, outputBaseRoot: sourceRoot, mode: 'release', candidateId, outputTarget };
    const options = { version: candidateVersion, module: 'crypto', sourceRoot, outputRoot: sourceRoot,
      mode: 'release', candidateId, environment: { OPENFSN_OFSL_OUTPUT_LAYOUT: JSON.stringify(binding) } };
    const plan = buildModuleStagePlan(options);
    const layout = plan.outputLayout.paths;
    equal(layout.sourceRoot, sourceRoot);
    equal(layout.outputBaseRoot, sourceRoot);
    equal(layout.mode, 'release');
    equal(layout.candidateId, candidateId);
    equal(layout.version, candidateVersion);
    equal(layout.outputTarget, outputTarget);
    equal(plan.deliveryRoot, resolve(layout.sdk, 'modules/crypto'));
    equal(argsOf(plan, 'artifact:install-smoke').at(-1), layout.packages);
    throws(() => buildModuleStagePlan({ ...options, environment: {
      OPENFSN_OFSL_OUTPUT_LAYOUT: JSON.stringify({ ...binding, sourceRoot: repoRoot }),
    } }), /SourceRoot 与输出布局绑定不一致/u);
  } finally {
    removeCandidateOutputRoot(sourceRoot);
  }
});

test('logger 计划必须使用自身 matrix、package、consumer 与 release gate', () => {
  const plan = buildModuleStagePlan({ version: releaseVersion, module: 'logger' });

  equal(plan.releaseModule, 'logger');
  equal(plan.sdkProfile, 'logger');
  deepEqual(plan.stages[0], stage(
    'test:matrix:logger',
    ['tests/framework/matrix-runner.mjs', 'logger', '--build'],
  ));
  deepEqual(argsOf(plan, 'pack:sdk'), [
    'scripts/sdk/pack.mjs', '--module', 'logger', '--release-version', releaseVersion, '--validation-snapshot',
  ]);
  deepEqual(argsOf(plan, 'materialize:sdk'), [
    'scripts/sdk/materialize-delivery.mjs', '--module', 'logger', '--release-version', releaseVersion,
    '--delivery-root', plan.deliveryRoot, '--artifact-root', plan.outputLayout.paths.packages,
  ]);
  deepEqual(argsOf(plan, 'artifact:install-smoke'), [
    'tests/build/check-independent-install.mjs', '--version', releaseVersion, '--module', 'logger', '--artifact-root', plan.outputLayout.paths.packages,
  ]);
  deepEqual(argsOf(plan, 'check:release'), [
    'scripts/release/release-gate.mjs', releaseVersion, '--module=logger', `--delivery-root=${plan.deliveryRoot}`, `--output-root=${repoRoot}`,
  ]);
  assertExcluded(plan, [
    'test:crypto-wasm', 'test:crypto-native', 'test:matrix:crypto', 'browser:chromium-wasm',
    'test:matrix:filesystem', 'test:ofstd-native', 'test:ofstd-wasm', 'test:ofstd-matrix',
  ]);
});

test('crypto 计划只运行 crypto 专属验证和 browser，并显式传递 crypto profile', () => {
  const plan = buildModuleStagePlan({
    version: releaseVersion,
    against: '0.9.0',
    module: 'crypto',
  });

  equal(plan.releaseModule, 'crypto');
  equal(plan.sdkProfile, 'crypto');
  deepEqual(plan.stages.slice(0, 3), [
    stage('test:crypto-wasm', ['tests/crypto/check-crypto-wasm.mjs']),
    stage('test:crypto-native', ['tests/crypto/check-crypto-native.mjs']),
    stage('test:matrix:crypto', ['tests/framework/matrix-runner.mjs', 'crypto']),
  ]);
  deepEqual(argsOf(plan, 'pack:sdk'), [
    'scripts/sdk/pack.mjs', '--module', 'crypto', '--release-version', releaseVersion, '--validation-snapshot',
  ]);
  deepEqual(argsOf(plan, 'materialize:sdk'), [
    'scripts/sdk/materialize-delivery.mjs', '--module', 'crypto', '--release-version', releaseVersion,
    '--delivery-root', plan.deliveryRoot, '--artifact-root', plan.outputLayout.paths.packages,
  ]);
  deepEqual(argsOf(plan, 'artifact:install-smoke'), [
    'tests/build/check-independent-install.mjs', '--version', releaseVersion, '--module', 'crypto', '--artifact-root', plan.outputLayout.paths.packages,
  ]);
  deepEqual(argsOf(plan, 'browser:chromium-wasm'), [
    'tests/browser/check-crypto-wasm-chromium.mjs', '--version', releaseVersion, '--artifact-root', plan.outputLayout.paths.packages,
  ]);
  deepEqual(argsOf(plan, 'check:release'), [
    'scripts/release/release-gate.mjs', releaseVersion, '--against=0.9.0', '--module=crypto',
    `--delivery-root=${plan.deliveryRoot}`, `--output-root=${repoRoot}`,
  ]);
  assertExcluded(plan, ['test:matrix:filesystem', 'test:ofstd-matrix', 'test:ofstd-native', 'test:ofstd-wasm', 'foundation:install-smoke']);
});

test('filesystem 计划只构建并运行 filesystem matrix，且不运行 crypto/browser', () => {
  const plan = buildModuleStagePlan({ version: releaseVersion, module: 'filesystem' });

  equal(plan.releaseModule, 'filesystem');
  equal(plan.sdkProfile, 'filesystem');
  deepEqual(plan.stages[0], stage(
    'test:matrix:filesystem',
    ['tests/framework/matrix-runner.mjs', 'filesystem', '--build'],
  ));
  deepEqual(argsOf(plan, 'artifact-version-consistency'), [
    'scripts/quality/check-version-sync.mjs', '--version', releaseVersion,
    '--require-materialized', '--module', 'filesystem',
    '--delivery-root', plan.deliveryRoot,
  ]);
  deepEqual(argsOf(plan, 'artifact:install-smoke'), [
    'tests/build/check-independent-install.mjs', '--version', releaseVersion, '--module', 'filesystem', '--artifact-root', plan.outputLayout.paths.packages,
  ]);
  deepEqual(argsOf(plan, 'check:release'), [
    'scripts/release/release-gate.mjs', releaseVersion, '--module=filesystem',
    `--delivery-root=${plan.deliveryRoot}`, `--output-root=${repoRoot}`,
  ]);
  assertExcluded(plan, [
    'test:crypto-wasm', 'test:crypto-native', 'test:matrix:crypto', 'browser:chromium-wasm',
    'test:ofstd-matrix', 'test:ofstd-native', 'test:ofstd-wasm', 'foundation:install-smoke',
  ]);
});

test('ofstd 计划使用 foundation release module 和 ofstd SDK profile', () => {
  const plan = buildModuleStagePlan({ version: releaseVersion, module: 'ofstd' });

  equal(plan.releaseModule, 'foundation');
  equal(plan.sdkProfile, 'ofstd');
  deepEqual(plan.stages.slice(0, 3), [
    stage('test:ofstd-native', ['tests/ofstd/native/check-native.mjs', '--build']),
    stage('test:ofstd-wasm', ['tests/ofstd/wasm/check-wasm.mjs', '--build']),
    stage('test:ofstd-matrix', ['tests/modules/ofstd/check-matrix.mjs']),
  ]);
  deepEqual(argsOf(plan, 'pack:sdk'), [
    'scripts/sdk/pack.mjs', '--module', 'ofstd', '--release-version', releaseVersion, '--validation-snapshot',
  ]);
  deepEqual(argsOf(plan, 'materialize:sdk'), [
    'scripts/sdk/materialize-delivery.mjs', '--module', 'ofstd', '--release-version', releaseVersion,
    '--delivery-root', plan.deliveryRoot, '--artifact-root', plan.outputLayout.paths.packages,
  ]);
  deepEqual(argsOf(plan, 'test:ofstd-consumer'), [
    'tests/ofstd/consumer/check-fresh-offline.mjs', '--release-version', releaseVersion,
    '--delivery-root', plan.deliveryRoot, '--artifact-root', plan.outputLayout.paths.packages,
  ]);
  deepEqual(argsOf(plan, 'foundation:install-smoke'), [
    'tests/build/check-foundation-consumer-install.mjs', '--version', releaseVersion, '--artifact-root', plan.outputLayout.paths.packages,
  ]);
  deepEqual(argsOf(plan, 'artifact:install-smoke'), [
    'tests/build/check-independent-install.mjs', '--version', releaseVersion, '--module', 'ofstd', '--artifact-root', plan.outputLayout.paths.packages,
  ]);
  deepEqual(argsOf(plan, 'artifact-version-consistency'), [
    'scripts/quality/check-version-sync.mjs', '--version', releaseVersion,
    '--require-materialized', '--module', 'ofstd',
    '--delivery-root', plan.deliveryRoot,
  ]);
  deepEqual(argsOf(plan, 'check:release'), [
    'scripts/release/release-gate.mjs', releaseVersion, '--module=foundation',
    `--delivery-root=${plan.deliveryRoot}`, `--output-root=${repoRoot}`,
  ]);
  assertExcluded(plan, ['test:crypto-wasm', 'test:crypto-native', 'test:matrix:crypto', 'browser:chromium-wasm', 'test:matrix:filesystem']);
});

test('foundation 与 ofstd 必须产生同一 canonical stage 计划', () => {
  deepEqual(
    buildModuleStagePlan({ version: releaseVersion, module: 'foundation' }),
    buildModuleStagePlan({ version: releaseVersion, module: 'ofstd' }),
  );
});

test('交付 stage 顺序必须保持 pack、tooling、materialize、version、install、release', () => {
  const names = buildModuleStagePlan({ version: releaseVersion, module: 'foundation' })
    .stages
    .map((entry) => entry.name);
  const ordered = [
    'pack:sdk', 'pack:codegen-kit', 'materialize:sdk', 'artifact-version-consistency',
    'foundation:install-smoke', 'artifact:install-smoke', 'check:release',
  ];
  for (let index = 1; index < ordered.length; index += 1) {
    ok(names.indexOf(ordered[index - 1]) < names.indexOf(ordered[index]));
  }
});

test('candidate-manifest mode 与 module mode 必须二选一且缺参 fail-closed', () => {
  const outputRoot = createCandidateOutputRoot();
  try {
    deepEqual(
      parseArgs(['--version', candidateVersion, '--candidate-manifest', 'reports/migrations/v2/final-candidate.json', '--output-root', outputRoot]),
      {
        version: candidateVersion,
        against: null,
        module: null,
        candidateManifest: 'reports/migrations/v2/final-candidate.json',
        outputRoot,
      },
    );
    const withBoundary = parseArgs(['--version', candidateVersion, '--candidate-manifest',
      'reports/migrations/v2/final-candidate.json', '--output-root', outputRoot,
      '--ci-evidence-boundary-root', outputRoot]);
    equal(withBoundary.ciEvidenceBoundaryRoot, outputRoot);
    throws(() => parseArgs(['--version', candidateVersion, '--candidate-manifest',
      'reports/migrations/v2/final-candidate.json', '--output-root', outputRoot,
      '--ci-evidence-boundary-root', outputRoot, '--ci-evidence-boundary-root', outputRoot]), /重复/u);
  } finally {
    removeCandidateOutputRoot(outputRoot);
  }
  throws(
    () => parseArgs(['--version', candidateVersion, '--module', 'crypto', '--candidate-manifest', 'candidate.json']),
    /二选一|不能同时|互斥/,
  );
  throws(
    () => parseArgs(['--version', candidateVersion, '--candidate-manifest']),
    /candidate-manifest.*路径|需要.*candidate-manifest/,
  );
  throws(() => parseArgs([]), /必须显式提供 --module 或 --candidate-manifest/);
});

test('candidate manifest 必须闭合 2.0.0、cutover、canonical digest 与 receipt chain', () => {
  const registry = loadModulesRegistry();
  const candidate = finalCandidateFixture(registry);
  const readback = readCandidateManifest(candidate, { registry, expectedVersion: candidateVersion });

  equal(readback.manifest.candidateId, candidate.candidateId);
  deepEqual(
    readback.requiredProfiles.map(({ profile }) => profile),
    ['crypto', 'filesystem', 'logger', 'ofstd'],
  );
  throws(
    () => readCandidateManifest(signCandidate({ ...candidate, aggregateSourceDigest: '0'.repeat(64) }), { registry }),
    /aggregateSourceDigest|source digest/,
  );
  throws(
    () => readCandidateManifest(signCandidate({ ...candidate, status: 'modules-green' }), { registry }),
    /status/,
  );
  throws(
    () => readCandidateManifest(signCandidate({
      ...candidate,
      candidateInputs: { ...candidate.candidateInputs, receiptCoverageDigestMap: {} },
    }), { registry }),
    /caseAllocation|receiptCoverage/,
  );
  const cutoverApplied = {
    ...candidate,
    status: 'cutover-applied',
    receiptCoverageDigestMap: { ...candidate.receiptCoverageDigestMap, final: null },
    receipts: { ...candidate.receipts, finalReceipt: null },
  };
  equal(readCandidateManifest(signCandidate(cutoverApplied), { registry }).manifest.status, 'cutover-applied');
});

test('candidate release 从 Source registry 核验独立 outputRoot 内的 manifest', () => {
  const registry = loadModulesRegistry();
  const candidate = finalCandidateFixture(registry);
  const outputRoot = createCandidateOutputRoot();
  const candidateManifestPath = 'reports/migrations/v2/candidate-manifest.json';
  try {
    writeCanonicalJson(candidateManifestPath, candidate, { rootDir: outputRoot });
    equal(existsSync(resolve(outputRoot, 'ofsl/registry/modules.json')), false);
    const layout = candidateOutputLayout(outputRoot, candidate.candidateId);
    for (const profile of candidate.requiredProfiles) {
      const against = profile.profile === 'crypto' ? '0.1.0' : profile.profile === 'ofstd' ? '0.8.0' : 'none';
      const deliveryRoot = resolve(layout.sdk, 'modules', profile.profile);
      const request = resolveReleaseGateRequest([
        candidateVersion,
        `--against=${against}`,
        `--module=${profile.profile}`,
        `--delivery-root=${deliveryRoot}`,
        '--reuse-validated-build',
        `--candidate-manifest=${candidateManifestPath}`,
        `--output-root=${outputRoot}`,
      ]);
      equal(request.outputRoot, outputRoot);
      equal(request.deliveryRoot, deliveryRoot);
      deepEqual(request.candidateManifest, candidate);
    }
  } finally {
    removeCandidateOutputRoot(outputRoot);
  }
});

test('candidate release 仍拒绝与 Source registry 不一致的 profile', () => {
  const registry = loadModulesRegistry();
  const candidate = finalCandidateFixture(registry);
  const outputRoot = createCandidateOutputRoot();
  const candidateManifestPath = 'reports/migrations/v2/candidate-manifest.json';
  try {
    const layout = candidateOutputLayout(outputRoot, candidate.candidateId);
    const requiredProfiles = candidate.requiredProfiles.map((profile) => profile.profile === 'crypto'
      ? { ...profile, contractUnits: ['missing-unit'] }
      : profile);
    writeCanonicalJson(candidateManifestPath, signCandidate({ ...candidate, requiredProfiles }), { rootDir: outputRoot });
    throws(() => resolveReleaseGateRequest([
      candidateVersion,
      '--against=0.1.0',
      '--module=crypto',
      `--delivery-root=${resolve(layout.sdk, 'modules/crypto')}`,
      '--reuse-validated-build',
      `--candidate-manifest=${candidateManifestPath}`,
      `--output-root=${outputRoot}`,
    ]), /candidate manifest profile crypto contractUnits 与 modules\.json readback 不一致/u);
  } finally {
    removeCandidateOutputRoot(outputRoot);
  }
});

test('candidate stage DAG 只生成一次、只运行一次 full CI，并按 manifest profile 各交付一次', () => {
  const registry = loadModulesRegistry();
  const candidate = finalCandidateFixture(registry);
  const plan = planCandidateStage({
    version: candidateVersion,
    candidateManifest: candidate,
    registry,
  });
  const names = plan.stages.map(({ name }) => name);
  const count = (name) => names.filter((value) => value === name).length;
  const outputRoot = plan.outputRoot;
  const layout = plan.outputLayout.paths;

  equal(plan.sourceCommit, candidate.sourceCommit);
  equal(releaseBindingOptionsForBuildReport(plan).commit, candidate.sourceCommit);
  equal('commit' in releaseBindingOptionsForBuildReport(buildModuleStagePlan({
    version: releaseVersion,
    against: '0.1.0',
    module: 'crypto',
  })), false);

  equal(count('candidate:preflight'), 1);
  equal(count('check:foundation-version'), 1);
  equal(count('ci'), 1);
  const ciStage = plan.stages.find(({ name }) => name === 'ci');
  const invocation = ciNpmInvocation();
  equal(ciStage.command, invocation.defaultCommand);
  equal(ciStage.shell, false);
  deepEqual(ciStage.commandArgs, [
    ...invocation.defaultArgsPrefix,
    'run', 'ci', '--',
    '--execution-evidence',
    '--evidence-parent', resolve(outputRoot, 'reports/ci'),
    '--execution-reference-output', resolve(outputRoot, 'reports/build/ci-execution-reference.json'),
    '--output-root', outputRoot,
    '--mode', 'release',
    '--candidate-id', candidate.candidateId,
    '--output-target', layout.outputTarget,
  ]);
  equal(count('profile:ofstd:fresh-offline-consumers'), 1);
  equal(count('aiaudit'), 1);
  const offlineStage = plan.stages.find(({ name }) => name === 'profile:ofstd:fresh-offline-consumers');
  deepEqual(offlineStage.nodeArgs, [
    'tests/ofstd/release/check-fresh-offline-consumers.mjs',
    '--version', candidateVersion,
    '--module', 'ofstd',
    '--delivery-root', resolve(layout.sdk, 'modules/ofstd'),
    '--candidate-id', candidate.candidateId,
    '--expected-commit', candidate.sourceCommit,
    '--output-root', outputRoot,
    '--artifact-root', layout.packages,
    '--receipt-output', resolve(outputRoot, 'reports/release', candidateVersion, 'ofstd-fresh-offline-consumers-receipt.json'),
  ]);
  ok(names.indexOf('profile:ofstd:materialize:sdk') < names.indexOf('profile:ofstd:fresh-offline-consumers'));
  ok(names.indexOf('profile:ofstd:fresh-offline-consumers') < names.indexOf('profile:ofstd:check:release'));
  deepEqual(plan.stages.at(-1), { name: 'aiaudit', command: 'aiaudit', commandArgs: ['audit'] });
  equal(names.filter((name) => name === 'emit:compiler').length, 1);
  equal(names.filter((name) => name === 'emit:generator').length, 1);
  equal(names.filter((name) => name === 'candidate:generator-observations').length, 1);
  const requiredUnits = [...new Set(plan.requiredProfiles.flatMap(({ contractUnits }) => contractUnits))]
    .sort((left, right) => Number(right === 'foundation') - Number(left === 'foundation')
      || (left < right ? -1 : left > right ? 1 : 0));
  const compilerArgs = argsOf(plan, 'emit:compiler');
  deepEqual(moduleArgs(compilerArgs), requiredUnits);
  equal(compilerArgs.includes('--all-modules'), false);
  deepEqual(compilerArgs.slice(-2), ['--profile', 'v2']);
  deepEqual(
    plan.stages.find(({ name }) => name === 'emit:generator').nodeArgs,
    [
      'scripts/generator/generate-from-idl.mjs',
      '--out-dir', outputRoot,
      '--mode', 'release',
      '--candidate-id', candidate.candidateId,
    ],
  );
  deepEqual(argsOf(plan, 'candidate:generator-observations'), [
    'scripts/generator/generate-from-idl.mjs', '--candidate-manifest', '--out-dir', outputRoot,
    '--mode', 'release', '--candidate-id', candidate.candidateId,
  ]);
  const cleanArgs = plan.stages.find(({ name }) => name === 'clean:generated').nodeArgs;
  equal(cleanArgs[cleanArgs.indexOf('--output-target') + 1], layout.outputTarget);
  equal(cleanArgs.includes('--all-modules'), false);
  deepEqual(moduleArgs(cleanArgs), requiredUnits);
  for (const frozenUnit of ['composite', 'language', 'storage']) {
    equal(cleanArgs.includes(frozenUnit), false, `${frozenUnit} 不得进入 active clean`);
  }
  const ciDefinitions = ciStagesForLayout({ layout: { paths: layout } });
  const producedProfiles = ciDefinitions.filter((entry) => entry.requiredBuildProfile).map((entry) => entry.requiredBuildProfile);
  for (const profile of ['ofstd', 'crypto', 'filesystem', 'logger']) {
    equal(count(`profile:${profile}:pack:sdk`), 1);
    const packStage = plan.stages.find(({ name }) => name === `profile:${profile}:pack:sdk`);
    equal(
      packStage.nodeArgs.includes('--reuse-validated-build'),
      !producedProfiles.includes(profile),
    );
    equal(names.indexOf(packStage.name) < names.indexOf('ci'), producedProfiles.includes(profile));
    if (producedProfiles.includes(profile)) equal(packStage.nodeArgs.includes('--skip-clean'), true);
    equal(count(`profile:${profile}:materialize:sdk`), 1);
    equal(count(`profile:${profile}:artifact:install-smoke`), 1);
    equal(count(`profile:${profile}:check:release`), 1);
    equal(
      plan.stages.find(({ name }) => name === `profile:${profile}:check:release`).nodeArgs.includes('--reuse-validated-build'),
      true,
    );
  }
  for (const duplicated of [
    'profile:crypto:test:crypto-wasm',
    'profile:crypto:test:crypto-native',
    'profile:crypto:test:matrix:crypto',
    'profile:ofstd:test:ofstd-native',
    'profile:ofstd:test:ofstd-wasm',
    'profile:ofstd:test:ofstd-matrix',
  ]) equal(count(duplicated), 0, `${duplicated} 已由 full CI 覆盖，不得重复`);
  const ciNames = ciDefinitions.map((entry) => typeof entry === 'string' ? entry : entry.name);
  for (const profile of ['filesystem', 'logger']) {
    equal(count(`profile:${profile}:test:matrix:${profile}`), 0);
    equal(ciNames.filter((name) => name === `test:matrix:${profile}`).length, 1);
  }
  equal(count('profile:ofstd:test:ofstd-consumer'), 1);
  ok(names.indexOf('profile:ofstd:materialize:sdk') < names.indexOf('profile:ofstd:test:ofstd-consumer'));
  deepEqual(
    plan.stages.find(({ name }) => name === 'profile:crypto:check:release').nodeArgs,
    ['scripts/release/release-gate.mjs', candidateVersion, '--against=0.1.0', '--module=crypto', `--delivery-root=${resolve(layout.sdk, 'modules/crypto')}`, '--reuse-validated-build', `--candidate-manifest=${resolve(outputRoot, 'reports/migrations/v2/candidate-manifest.json')}`, `--output-root=${outputRoot}`],
    'crypto 必须对比自身最新完整受管baseline',
  );
  for (const profile of ['filesystem', 'logger']) {
    deepEqual(
      plan.stages.find(({ name }) => name === `profile:${profile}:check:release`).nodeArgs,
      ['scripts/release/release-gate.mjs', candidateVersion, `--module=${profile}`, `--delivery-root=${resolve(layout.sdk, 'modules', profile)}`, '--reuse-validated-build', `--candidate-manifest=${resolve(outputRoot, 'reports/migrations/v2/candidate-manifest.json')}`, `--output-root=${outputRoot}`],
      `${profile} 是V2首发profile，不得借用其他profile baseline`,
    );
  }
  deepEqual(
    plan.stages.find(({ name }) => name === 'profile:ofstd:check:release').nodeArgs,
    ['scripts/release/release-gate.mjs', candidateVersion, '--against=0.8.0', '--module=foundation', `--delivery-root=${resolve(layout.sdk, 'modules/ofstd')}`, '--reuse-validated-build', `--candidate-manifest=${resolve(outputRoot, 'reports/migrations/v2/candidate-manifest.json')}`, `--output-root=${outputRoot}`],
  );
  equal(names.filter((name) => name === 'pack:codegen-kit').length, 1);
  equal(
    names.indexOf('candidate:preflight') < names.indexOf('emit:compiler')
      && names.indexOf('emit:compiler') < names.indexOf('emit:generator')
      && names.indexOf('emit:generator') < names.indexOf('candidate:generator-observations')
      && names.indexOf('candidate:generator-observations') < names.indexOf('check:foundation-version')
      && names.indexOf('check:foundation-version') < names.indexOf('ci'),
    true,
  );
  deepEqual(plan.requiredProfiles.map(({ profile }) => profile), ['crypto', 'filesystem', 'logger', 'ofstd']);
});

test('candidate DAG 将正式生成与交付写入绑定到独立 output-root', () => {
  const registry = loadModulesRegistry();
  const candidate = finalCandidateFixture(registry);
  const outputRoot = createCandidateSourceRoot();
  try {
    const parsed = parseArgs([
      '--version', candidateVersion,
      '--candidate-manifest', 'reports/migrations/v2/candidate-manifest.json',
      '--output-root', outputRoot,
    ]);
    equal(parsed.outputRoot, outputRoot);
    const plan = buildCandidateStagePlan({
      version: candidateVersion,
      candidateManifest: candidate,
      outputRoot,
      sourceRoot: outputRoot,
      ciEvidenceBoundaryRoot: outputRoot,
      registry,
    });
    equal(plan.outputRoot, outputRoot);
    const layout = plan.outputLayout.paths;
    deepEqual(argsOf(plan, 'emit:generator'), [
      'scripts/generator/generate-from-idl.mjs',
      '--out-dir', outputRoot,
      '--mode', 'release',
      '--candidate-id', candidate.candidateId,
    ]);
    deepEqual(argsOf(plan, 'candidate:generator-observations'), [
      'scripts/generator/generate-from-idl.mjs', '--candidate-manifest', '--out-dir', outputRoot,
      '--mode', 'release', '--candidate-id', candidate.candidateId,
    ]);
    const manifestPath = resolve(outputRoot, 'reports/migrations/v2/candidate-manifest.json');
    const ciStage = plan.stages.find((stage) => stage.name === 'ci');
    ok(ciStage.commandArgs.includes('--evidence-boundary-root'));
    equal(ciStage.commandArgs[ciStage.commandArgs.indexOf('--evidence-boundary-root') + 1], outputRoot);
    const releaseArgs = argsOf(plan, 'profile:crypto:check:release');
    ok(releaseArgs.includes(`--candidate-manifest=${manifestPath}`));
    ok(releaseArgs.includes(`--output-root=${outputRoot}`));
    ok(releaseArgs.includes(`--delivery-root=${resolve(layout.sdk, 'modules/crypto')}`));
    ok(argsOf(plan, 'profile:crypto:pack:sdk').includes('--output-root'));
    ok(argsOf(plan, 'profile:crypto:pack:sdk').includes(outputRoot));
    ok(argsOf(plan, 'profile:crypto:pack:sdk').includes('--mode'));
    ok(argsOf(plan, 'profile:crypto:pack:sdk').includes('release'));
    ok(argsOf(plan, 'profile:crypto:pack:sdk').includes('--candidate-id'));
    ok(argsOf(plan, 'profile:crypto:pack:sdk').includes(candidate.candidateId));
    deepEqual(argsOf(plan, 'pack:codegen-kit').slice(-2), ['--output-root', outputRoot]);
    ok(argsOf(plan, 'profile:crypto:materialize:sdk').includes(resolve(layout.sdk, 'modules/crypto')));
    for (const stageName of [
      ...candidate.requiredProfiles.map(({ profile }) => `profile:${profile}:materialize:sdk`),
      'profile:crypto:artifact:install-smoke',
      'profile:crypto:browser:chromium-wasm',
      'profile:ofstd:test:ofstd-consumer',
      'profile:ofstd:foundation:install-smoke',
    ]) {
      const args = argsOf(plan, stageName);
      const artifactRootIndex = args.indexOf('--artifact-root');
      ok(artifactRootIndex >= 0, `${stageName} 必须收到独立 artifact-root`);
      equal(args[artifactRootIndex + 1], layout.packages);
    }
  } finally {
    removeCandidateOutputRoot(outputRoot);
  }
});

test('candidate CLI 在输出根缺失或越界时拒绝创建计划', () => {
  throws(() => parseArgs([
    '--version', candidateVersion,
    '--candidate-manifest', 'reports/migrations/v2/candidate-manifest.json',
  ]), /output-root/iu);
  throws(() => parseArgs([
    '--version', candidateVersion,
    '--candidate-manifest', 'reports/migrations/v2/candidate-manifest.json',
    '--output-root', resolve(repoRoot, 'tests'),
  ]), /仓库 temp|root|仓库根/iu);
});

test('candidate Source 规划拒绝两个独立根和无效配置', () => {
  const sourceRoot = createCandidateSourceRoot();
  const otherRoot = createCandidateSourceRoot();
  const candidate = finalCandidateFixture(loadModulesRegistry());
  try {
    const plan = buildCandidateStagePlan({ version: candidateVersion, candidateManifest: candidate, sourceRoot, outputRoot: sourceRoot });
    equal(plan.outputLayout.paths.sourceRoot, sourceRoot);
    equal(plan.outputLayout.paths.version, candidateVersion);
    throws(() => buildCandidateStagePlan({ version: candidateVersion, candidateManifest: candidate,
      sourceRoot, outputRoot: otherRoot }), /sourceRoot.*唯一仓库|sourceRoot.*当前输出根/u);
    writeFileSync(resolve(sourceRoot, 'openfsn.package.json'), '{}\n', 'utf8');
    throws(() => buildCandidateStagePlan({ version: candidateVersion, candidateManifest: candidate,
      sourceRoot, outputRoot: sourceRoot }), /配置|schema|schemaVersion|name|version/u);
  } finally {
    removeCandidateOutputRoot(sourceRoot);
    removeCandidateOutputRoot(otherRoot);
  }
});

test('candidate clean 与 compile 使用注入 registry 的 active/required 并集并排除 staged units', () => {
  const registry = structuredClone(loadModulesRegistry());
  registry.activeProfiles = ['ofstd'];
  registry.sdkCompositions.ofstd.contractUnits = ['numeric', 'foundation'];
  const candidate = finalCandidateFixture(registry);
  const failures = [];
  const activeUnits = listActiveModuleNames(failures, { registry });
  const expectedUnits = ['foundation', 'numeric'];
  deepEqual(failures, []);
  deepEqual(activeUnits, expectedUnits);

  const plan = planCandidateStage({
    version: candidateVersion,
    candidateManifest: candidate,
    registry,
  });
  const requiredUnits = plan.requiredProfiles.flatMap(({ contractUnits }) => contractUnits);
  const stagedUnits = [...new Set(Object.values(registry.sdkCompositions)
    .filter((profile) => profile?.staged === true)
    .flatMap((profile) => profile.contractUnits ?? []))];
  const cleanArgs = argsOf(plan, 'clean:generated');
  const compileArgs = argsOf(plan, 'emit:compiler');

  ok(stagedUnits.length > 0, '测试 registry 必须包含可验证的 staged unit');
  deepEqual([...requiredUnits].sort(), [...expectedUnits].sort());
  deepEqual(moduleArgs(cleanArgs), expectedUnits);
  deepEqual(moduleArgs(compileArgs), expectedUnits);
  equal(compileArgs.includes('--all-modules'), false);
  deepEqual(compileArgs.slice(-2), ['--profile', 'v2']);
  equal(plan.stages.filter(({ name }) => name === 'emit:compiler').length, 1);
  for (const stagedUnit of stagedUnits) {
    equal(cleanArgs.includes(stagedUnit), false, stagedUnit + ' 不得进入 active clean');
    equal(compileArgs.includes(stagedUnit), false, stagedUnit + ' 不得进入 active compile');
  }
});

test('candidate clean 的生产清理器只删除计划选择的 active 输出', () => {
  const registry = structuredClone(loadModulesRegistry());
  registry.activeProfiles = ['ofstd'];
  registry.sdkCompositions.ofstd.contractUnits = ['numeric', 'foundation'];
  const candidate = finalCandidateFixture(registry);
  const plan = planCandidateStage({ version: candidateVersion, candidateManifest: candidate, registry });
  const selectedUnits = moduleArgs(argsOf(plan, 'clean:generated'));
  const stagedUnits = [...new Set(Object.values(registry.sdkCompositions)
    .filter((profile) => profile?.staged === true)
    .flatMap((profile) => profile.contractUnits ?? []))];
  const stagedUnit = stagedUnits[0];
  ok(stagedUnit, '测试 registry 必须提供可验证的 staged unit');

  if (!existsSync(tempBase)) mkdirSync(tempBase, { recursive: true });
  equal(lstatSync(repoRoot).isSymbolicLink(), false);
  equal(realpathSync(repoRoot).toLowerCase(), repoRoot.toLowerCase());
  equal(lstatSync(tempBase).isSymbolicLink(), false);
  equal(realpathSync(tempBase).toLowerCase(), tempBase.toLowerCase());
  const ownedTempRoot = mkdtempSync(resolve(tempBase, 'build-all-active-clean-'));
  try {
    assertOwnedTempRoot(ownedTempRoot);
    writeFileSync(resolve(ownedTempRoot, 'README.md'), '本目录由 buildAllFoundationStages.test.mjs 本轮创建，用于隔离清理输出测试。\n', 'utf8');
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: ownedTempRoot });
    for (const unit of selectedUnits) {
      const marker = resolve(layout.paths.generated, 'cpp', unit, 'marker.txt');
      mkdirSync(dirname(marker), { recursive: true });
      writeFileSync(marker, 'active\n', 'utf8');
    }
    const stagedMarker = resolve(layout.paths.generated, 'cpp', stagedUnit, 'marker.txt');
    mkdirSync(dirname(stagedMarker), { recursive: true });
    writeFileSync(stagedMarker, 'staged\n', 'utf8');

    assertOwnedTempRoot(ownedTempRoot);
    assertNoReparseTree(ownedTempRoot);
    const removed = cleanGenerated({ rootDir: ownedTempRoot, sourceRoot: repoRoot, moduleNames: selectedUnits, targets: ['c'] });

    deepEqual(removed.sort(), selectedUnits
      .map((unit) => relative(ownedTempRoot, resolve(layout.paths.generated, 'cpp', unit)).replaceAll('\\', '/'))
      .sort());
    for (const unit of selectedUnits) {
      equal(existsSync(resolve(layout.paths.generated, 'cpp', unit)), false, `${unit} active output 应清理`);
    }
    equal(existsSync(stagedMarker), true, `${stagedUnit} staged output 应保留`);
  } finally {
    assertOwnedTempRoot(ownedTempRoot);
    assertNoReparseTree(ownedTempRoot);
    rmSync(ownedTempRoot, { recursive: true });
  }
});

test('modules registry loader 使用显式自有 registry 对象', () => {
  const registry = structuredClone(loadModulesRegistry());
  registry.activeProfiles = ['ofstd'];

  equal(loadModulesRegistry({ registry }), registry);
});

test('modules registry loader 对无效显式 registry fail-closed', () => {
  for (const registry of [undefined, null, [], {}, { modules: {}, activeProfiles: [] }]) {
    throws(
      () => loadModulesRegistry({ registry }),
      /registry|activeProfiles/u,
    );
  }
});

test('candidate readback 拒绝空重复未知 active profile 及缺失 active unit', () => {
  const cases = [
    { name: '空 activeProfiles', update: (registry) => { registry.activeProfiles = []; } },
    { name: '重复 active profile', update: (registry) => { registry.activeProfiles = ['ofstd', 'ofstd']; } },
    { name: '未知 active profile', update: (registry) => { registry.activeProfiles = ['__unknown_profile__']; } },
    {
      name: '缺失 active unit',
      update: (registry) => { registry.sdkCompositions.ofstd.contractUnits = ['__missing_unit__']; },
    },
  ];

  for (const item of cases) {
    const registry = structuredClone(loadModulesRegistry());
    const candidate = finalCandidateFixture(registry);
    item.update(registry);
    throws(
      () => readCandidateManifest(candidate, { registry }),
      /activeProfiles|active profile|profile|contractUnit|contractUnits|module/u,
      item.name,
    );
  }
});

test('candidate stage plan 拒绝借用原型属性的 active unit', () => {
  const registry = structuredClone(loadModulesRegistry());
  registry.activeProfiles = ['ofstd'];
  registry.sdkCompositions.ofstd.contractUnits = ['foundation', 'constructor'];
  const candidate = finalCandidateFixture(registry);

  throws(
    () => planCandidateStage({
      version: candidateVersion,
      candidateManifest: candidate,
      registry,
    }),
    /未知 contractUnit/u,
  );
});

test('candidate stage plan 拒绝把 staged composition 提升为 active', () => {
  const registry = structuredClone(loadModulesRegistry());
  registry.activeProfiles = ['ofstd'];
  const candidate = finalCandidateFixture(registry);
  registry.sdkCompositions.ofstd.staged = true;

  throws(
    () => planCandidateStage({
      version: candidateVersion,
      candidateManifest: candidate,
      registry,
    }),
    /staged profile .* cannot be active|staged.*active/u,
  );
});

test('modules registry loader 拒绝同时提供 rootDir 与 registry', () => {
  throws(
    () => loadModulesRegistry({ rootDir: '.', registry: loadModulesRegistry() }),
    /rootDir.*registry|registry.*rootDir/u,
  );
});

function stage(name, nodeArgs) {
  return { name, nodeArgs };
}

function argsOf(plan, stageName) {
  const selected = plan.stages.find((entry) => entry.name === stageName);
  ok(selected, `missing stage: ${stageName}`);
  return selected.nodeArgs;
}

function moduleArgs(nodeArgs) {
  const names = [];
  for (let index = 0; index < nodeArgs.length; index += 1) {
    if (nodeArgs[index] === '--module') names.push(nodeArgs[index + 1]);
  }
  return names;
}

function assertOwnedTempRoot(path) {
  const resolved = resolve(path);
  const relativePath = relative(tempBase, resolved);
  equal(isAbsolute(relativePath), false);
  assert.notEqual(relativePath, '..');
  equal(relativePath.startsWith(`..${sep}`), false);
  equal(lstatSync(tempBase).isSymbolicLink(), false);
  equal(lstatSync(tempBase).isDirectory(), true);
  equal(lstatSync(resolved).isSymbolicLink(), false);
  equal(lstatSync(resolved).isDirectory(), true);
  equal(realpathSync(tempBase).toLowerCase(), tempBase.toLowerCase());
  equal(realpathSync(resolved).toLowerCase(), resolved.toLowerCase());
}

function assertNoReparseTree(path) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const childPath = resolve(path, entry.name);
    const stat = lstatSync(childPath);
    equal(stat.isSymbolicLink(), false, `${childPath} 不得是链接或重解析点`);
    equal(realpathSync(childPath).toLowerCase(), childPath.toLowerCase());
    if (stat.isDirectory()) assertNoReparseTree(childPath);
  }
}

function createCandidateOutputRoot() {
  if (!existsSync(tempBase)) mkdirSync(tempBase, { recursive: true });
  const root = mkdtempSync(resolve(tempBase, 'build-all-candidate-output-'));
  writeFileSync(resolve(root, 'README.md'), '中文说明：这是 build-all fresh output-root 路由测试夹具，测试结束后清理。\n', 'utf8');
  assertOwnedTempRoot(root);
  return root;
}

function createCandidateSourceRoot() {
  const root = createCandidateOutputRoot();
  const config = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  config.version = candidateVersion;
  writeFileSync(resolve(root, 'openfsn.package.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  assertNoReparseTree(resolve(repoRoot, 'baseline'));
  cpSync(resolve(repoRoot, 'baseline'), resolve(root, 'baseline'), { recursive: true, errorOnExist: true });
  mkdirSync(resolve(root, 'ofsl/registry'), { recursive: true });
  const registryPath = resolve(repoRoot, 'ofsl/registry/modules.json');
  equal(lstatSync(registryPath).isSymbolicLink(), false);
  writeFileSync(resolve(root, 'ofsl/registry/modules.json'), readFileSync(registryPath), { flag: 'wx' });
  return root;
}

function candidateOutputLayout(outputRoot, candidateId) {
  return resolveOfslOutputLayout({
    sourceRoot: repoRoot,
    outputBaseRoot: outputRoot,
    mode: 'release',
    candidateId,
  }).paths;
}

function planCandidateStage(options) {
  const outputRoot = createCandidateSourceRoot();
  try {
    return buildCandidateStagePlan({ ...options, outputRoot, sourceRoot: outputRoot });
  } finally {
    removeCandidateOutputRoot(outputRoot);
  }
}

function removeCandidateOutputRoot(root) {
  assertOwnedTempRoot(root);
  assertNoReparseTree(root);
  rmSync(root, { recursive: true, force: true });
}

function assertExcluded(plan, stageNames) {
  const actualNames = new Set(plan.stages.map((entry) => entry.name));
  for (const stageName of stageNames) {
    equal(actualNames.has(stageName), false, `unexpected stage: ${stageName}`);
  }
}
