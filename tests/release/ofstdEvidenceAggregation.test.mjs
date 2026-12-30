import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  OFSTD_EVIDENCE_COMMANDS,
  REQUIRED_EVIDENCE_LEVELS,
  aggregateAcceptanceEvidence,
} from '../../tests/ofstd/check-full-acceptance.mjs';
import { ofstdReleaseUnits, parseReleaseModule } from '../../scripts/release/module-profiles.mjs';
import { expectedArtifacts, validateOfstdArtifactManifest } from '../../scripts/release/build-manifest.mjs';
import {
  commandGatesForModule,
  moduleCommandGates,
  requiredReleaseGateNames,
} from '../../scripts/release/build-audit-report.mjs';
import { resolveReleaseGateRequest } from '../../scripts/release/release-gate.mjs';
import { findTargetById, loadModulesRegistry, loadSdkTargetsRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { createReleaseReceipt } from '../../scripts/release/lib/release-binding.mjs';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';

const sourceVersion = readRepositoryVersion();
const candidateCommit = 'a'.repeat(40);
const modulesRegistry = loadModulesRegistry();
const sdkTargetsRegistry = loadSdkTargetsRegistry();
const ofstdComposition = modulesRegistry.sdkCompositions.ofstd;
const expectedReleaseGateNames = requiredReleaseGateNames('ofstd', sourceVersion);

function passingArtifacts() {
  return expectedArtifacts(sourceVersion, { moduleName: 'ofstd' }).map((artifact) => ({
    path: artifact.path,
    kind: artifact.kind,
    module: artifact.module,
    platform: artifact.platform,
    arch: artifact.arch,
    sha256: 'a'.repeat(64),
    sizeBytes: 1,
  }));
}

function expectedConfiguration() {
  const activeTargets = [...ofstdComposition.sdkTargets];
  return {
    module: 'ofstd',
    sdkSurface: ofstdComposition.sdkSurface,
    contractUnits: ofstdReleaseUnits(),
    activeTargets,
    activeAdapters: activeTargets.map((targetId) => findTargetById(sdkTargetsRegistry, targetId)?.matrixAdapter),
    tier1: [...ofstdComposition.matrix.tier1],
    tier2: [...ofstdComposition.matrix.tier2],
    vectorCoverage: ofstdComposition.matrix.vectorCoverage,
    frozenTargets: sdkTargetsRegistry.targets
      .filter((target) => target.supportStatus === 'frozen')
      .map((target) => target.id),
  };
}

function passingEvidence(overrides = {}) {
  return OFSTD_EVIDENCE_COMMANDS.map((command) => ({
    level: command.level,
    command: `node ${command.path}${command.args.length > 0 ? ` ${command.args.join(' ')}` : ''}`,
    path: command.path,
    args: [...command.args],
    status: 'passed',
    exitCode: 0,
    commit: candidateCommit,
    observedCommit: candidateCommit,
    worktreeStatus: '',
    summary: `${command.level} passed`,
    ...overrides[command.level],
  }));
}

function passingInput(overrides = {}) {
  const consumerManifest = {
    modules: ofstdReleaseUnits().map((id) => ({ id, sdkTargets: ['ts', 'cpp_sdk'] })),
    targets: ['ts', 'cpp_sdk'].map((id) => ({ id })),
  };
  const evidence = Array.isArray(overrides.evidence)
    ? overrides.evidence
    : passingEvidence(overrides.evidence);
  const manifest = { version: sourceVersion, gitCommit: candidateCommit, artifacts: passingArtifacts(), toolVersions: { node: 'test' }, sbom: [], consumerManifest };
  const configuration = expectedConfiguration();
  const receipt = createReleaseReceipt({
    version: sourceVersion,
    artifactManifest: manifest,
    configuration,
    commit: candidateCommit,
    worktreeStatus: '',
  });
  return {
    candidateCommit,
    currentCommit: candidateCommit,
    worktreeStatus: '',
    evidence,
    version: sourceVersion,
    manifest,
    auditReport: {
      version: sourceVersion,
      status: 'passed',
      blockingItems: [],
      gates: expectedReleaseGateNames.map((name) => ({ name, status: 'passed', receipt })),
      artifacts: { manifest: `reports/release/${sourceVersion}/artifact_manifest.json` },
    },
    releaseGate: { status: 'passed', exitCode: 0, receipt },
    configuration,
    toolVersions: { node: 'test', npm: 'test' },
    evidence: evidence.map((item) => ({ ...item, receipt })),
    ...overrides,
  };
}

test('dirty checkout 必须 fail-closed 为 NO-GO', () => {
  const result = aggregateAcceptanceEvidence(passingInput({ worktreeStatus: ' M scripts/release/release-gate.mjs' }));
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /dirty|未提交|clean/i);
});

test('旧 manifest commit 必须 fail-closed 为 NO-GO', () => {
  const result = aggregateAcceptanceEvidence(passingInput({ manifest: { gitCommit: 'b'.repeat(40) } }));
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /manifest|commit|旧|不一致/i);
});

test('部分或缺字段 artifact manifest 必须 fail-closed 为 NO-GO', () => {
  const result = aggregateAcceptanceEvidence(passingInput({
    manifest: { version: sourceVersion, gitCommit: candidateCommit, artifacts: passingArtifacts(), consumerManifest: passingInput().manifest.consumerManifest },
  }));
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /artifact|产物|缺失|sha256/i);
});

test('manifest 和 audit report 必须绑定外层请求 version', () => {
  const result = aggregateAcceptanceEvidence(passingInput({
    version: '9.9.9',
  }));
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /version|版本/i);
});

test('required gate 缺失或 not-run 必须 fail-closed 为 NO-GO', () => {
  const evidence = passingEvidence({
    L3: { status: 'not-run', exitCode: null },
  }).filter((item) => item.level !== 'L5');
  const result = aggregateAcceptanceEvidence(passingInput({ evidence }));
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /L3|L5|缺失|not-run/i);
});

test('OFSTD evidence command 必须精确匹配 path、args、level 且不得重复或缺失', () => {
  const unknown = passingEvidence();
  unknown[0].path = 'tests/ofstd/unknown.mjs';
  const duplicate = [...passingEvidence(), passingEvidence()[0]];
  const missing = passingEvidence().slice(1);

  for (const evidence of [unknown, duplicate, missing]) {
    const result = aggregateAcceptanceEvidence(passingInput({ evidence }));
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /evidence|命令|重复|缺失|unknown/i);
  }
});

test('release audit 必须包含完整且唯一的 required gate 名集合', () => {
  const unknown = passingInput({
    auditReport: {
      status: 'passed',
      blockingItems: [],
      gates: [...expectedReleaseGateNames.slice(0, -1), { name: 'unknown-gate', status: 'passed' }],
    },
  });
  const duplicate = passingInput({
    auditReport: {
      status: 'passed',
      blockingItems: [],
      gates: [...expectedReleaseGateNames.map((name) => ({ name, status: 'passed' })), { name: 'schema', status: 'passed' }],
    },
  });

  for (const input of [unknown, duplicate]) {
    const result = aggregateAcceptanceEvidence(input);
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /audit|gate|缺失|未知|重复/i);
  }
});

test('OFSTD active target 必须来自 registry、supportStatus=active 且 adapter 精确匹配', () => {
  const frozen = aggregateAcceptanceEvidence(passingInput({
    configuration: {
      ...expectedConfiguration(),
      activeTargets: ['node'],
      activeAdapters: ['node'],
    },
  }));
  const wrongAdapter = aggregateAcceptanceEvidence(passingInput({
    configuration: {
      ...expectedConfiguration(),
      activeAdapters: ['wrong', 'cpp'],
    },
  }));

  for (const result of [frozen, wrongAdapter]) {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /target|active|frozen|adapter|registry/i);
  }
});

test('OFSTD composition sdkSurface/vectorCoverage 漂移必须 fail-closed', () => {
  const missingSurface = passingInput({
    configuration: { ...expectedConfiguration(), sdkSurface: undefined },
  });
  const wrongCoverage = passingInput({
    configuration: { ...expectedConfiguration(), vectorCoverage: 'partial' },
  });

  for (const input of [missingSurface, wrongCoverage]) {
    const result = aggregateAcceptanceEvidence(input);
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /sdkSurface|vectorCoverage|配置|registry/i);
  }
});

test('最终 consumer manifest 必须精确绑定 OFSTD active composition 且排除 frozen target', () => {
  const input = passingInput();
  input.manifest.consumerManifest.targets.push({ id: 'node' });
  const result = aggregateAcceptanceEvidence(input);
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /consumer|frozen|target|active/i);
});

test('candidate、current 与 manifest commit 禁止使用 40 个零占位', () => {
  const zeroCommit = '0'.repeat(40);
  const input = passingInput({ candidateCommit: zeroCommit, currentCommit: zeroCommit });
  input.manifest.gitCommit = zeroCommit;
  input.evidence = input.evidence.map((item) => ({ ...item, commit: zeroCommit, observedCommit: zeroCommit }));
  const result = aggregateAcceptanceEvidence(input);
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /zero|零|commit|占位/i);
});

test('release artifact manifest 禁止未登记额外产物', () => {
  const manifest = {
    version: sourceVersion,
    gitCommit: candidateCommit,
    artifacts: [...passingArtifacts(), {
      path: 'dist/_artifacts/openfsn-old-0.1.0.tgz',
      sha256: 'a'.repeat(64),
      sizeBytes: 1,
    }],
  };
  assert.match(validateOfstdArtifactManifest(manifest).join('\n'), /未登记|预期产物|old-0\.1\.0/i);
});

test('release artifact manifest 元数据必须精确匹配预期产物', () => {
  const manifest = {
    version: sourceVersion,
    gitCommit: candidateCommit,
    artifacts: passingArtifacts(),
  };
  manifest.artifacts.find((artifact) => artifact.path === 'dist/sdk/manifest.json').module = 'crypto';
  assert.match(validateOfstdArtifactManifest(manifest).join('\n'), /元数据|metadata|不一致/i);
});

test('release 生成的受管报告与 delivery 输出不算未知 dirty', async () => {
  const { normalizeWorktreeStatus } = await import('../../tests/ofstd/check-full-acceptance.mjs');
  const allowed = ['dist/sdk/consumer/consumer-manifest.json', `reports/release/${sourceVersion}/audit_report.json`];
  assert.equal(normalizeWorktreeStatus(`?? dist/sdk/consumer/consumer-manifest.json\n?? reports/release/${sourceVersion}/audit_report.json`, allowed), '');
  assert.equal(normalizeWorktreeStatus(` M reports/release/${sourceVersion}/audit_report.json\nM  dist/sdk/consumer/consumer-manifest.json`, allowed), '');
  assert.equal(normalizeWorktreeStatus(`M reports/release/${sourceVersion}/audit_report.json`, allowed), '');
  assert.match(normalizeWorktreeStatus(`?? dist/sdk/unexpected.txt\n?? reports/release/${sourceVersion}/unexpected.json`, allowed), /unexpected/);
  assert.match(normalizeWorktreeStatus('?? scripts/release/release-gate.mjs', allowed), /release-gate/);
});

test('generated output directory内的未知文件必须保持 dirty', async () => {
  const { normalizeWorktreeStatus } = await import('../../tests/ofstd/check-full-acceptance.mjs');
  const tempRelative = `temp/ofstd-allowlist-probe-${process.pid}`;
  const tempAbsolute = resolve(tempRelative);
  const sdkRelative = `${tempRelative}/dist/sdk`;
  try {
    mkdirSync(resolve(tempAbsolute, 'dist/sdk'), { recursive: true });
    writeFileSync(resolve(tempAbsolute, 'dist/sdk/known.txt'), 'known', 'utf8');
    writeFileSync(resolve(tempAbsolute, 'dist/sdk/unexpected.txt'), 'unexpected', 'utf8');
    const allowed = [`${sdkRelative}/known.txt`];
    assert.match(normalizeWorktreeStatus(`?? ${sdkRelative}/`, allowed), /ofstd-allowlist-probe/);
  } finally {
    rmSync(tempAbsolute, { recursive: true, force: true });
  }
});

test('每条 evidence 必须带同一 observedCommit 与 clean item.worktreeStatus', () => {
  const missingObservedCommit = passingEvidence().map((item, index) => {
    const copy = { ...item };
    if (index === 0) delete copy.observedCommit;
    return copy;
  });
  const dirtyItem = passingEvidence().map((item, index) => index === 0 ? { ...item, worktreeStatus: ' M scripts/release/release-gate.mjs' } : item);
  const differentObservedCommit = passingEvidence().map((item, index) => index === 0 ? { ...item, observedCommit: 'b'.repeat(40) } : item);

  for (const evidence of [missingObservedCommit, dirtyItem, differentObservedCommit]) {
    const result = aggregateAcceptanceEvidence(passingInput({ evidence }));
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /observedCommit|worktree|dirty|clean|commit/i);
  }
});

test('每条 L1-L7 receipt 必须绑定最终 artifact/config 快照', () => {
  const input = passingInput();
  delete input.evidence[0].receipt;
  const result = aggregateAcceptanceEvidence(input);
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /artifact|config|binding|receipt|绑定/i);
});

test('audit required gate 缺少完整 receipt 必须 fail-closed', () => {
  const input = passingInput();
  input.auditReport.gates[0] = { name: expectedReleaseGateNames[0], status: 'passed' };
  const result = aggregateAcceptanceEvidence(input);
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /audit|gate|receipt|binding|绑定/i);
});

test('任一 audit ERROR 必须 fail-closed 为 NO-GO', () => {
  const result = aggregateAcceptanceEvidence(passingInput({
    auditReport: {
      status: 'failed',
      blockingItems: [{ severity: 'ERROR', code: 'TEST_MATRIX_FAILED', message: 'required gate failed' }],
      gates: [{ name: 'l6', status: 'failed' }],
    },
  }));
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /ERROR|failed/i);
});

test('全部 L1-L7 与 release gate 绑定同一 clean commit 时才允许 GO', () => {
  const result = aggregateAcceptanceEvidence(passingInput());
  assert.equal(result.status, 'GO');
  assert.deepEqual(result.passedLevels, REQUIRED_EVIDENCE_LEVELS);
  assert.match(result.claimCeiling, new RegExp(`v${sourceVersion.replaceAll('.', '\\.')} GO`));
});

test('ofstd 参数复用 foundation release 实现并读取唯一 composition registry', () => {
  assert.equal(parseReleaseModule(['--module=ofstd']), 'foundation');
  assert.deepEqual(ofstdReleaseUnits(), [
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
  ]);
});

test('现有 release gate、manifest 与 audit profile 明确接受 --module=ofstd', () => {
  const request = resolveReleaseGateRequest([sourceVersion, `--against=${sourceVersion}`, '--module=ofstd', `--delivery-root=temp/delivery-candidates/${sourceVersion}/ofstd`]);
  assert.equal(request.moduleName, 'foundation');
  const paths = new Set(expectedArtifacts(sourceVersion, { moduleName: 'ofstd' }).map((artifact) => artifact.path));
  assert.equal(paths.has(`dist/_artifacts/openfsn-ofstd-${sourceVersion}.tgz`), true);
  assert.deepEqual(moduleCommandGates('ofstd', sourceVersion).map((gate) => gate.name), [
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
  assert.equal(expectedReleaseGateNames.includes('baseline'), true);
  const ofstdGeneratorStep = commandGatesForModule('ofstd')
    .find((gate) => gate.name === 'generator').steps[0];
  assert.deepEqual(ofstdGeneratorStep.args, ['--check', '--all-modules']);
  const defaultGeneratorStep = commandGatesForModule('crypto')
    .find((gate) => gate.name === 'generator').steps[0];
  assert.deepEqual(defaultGeneratorStep.args, ['--check']);
  assert.equal(
    moduleCommandGates('ofstd', sourceVersion).find((gate) => gate.name === 'crosslang').steps[0].path,
    'tests/ofstd/release/check-compatibility-regression.mjs',
  );
});

test('OFSTD 聚合命令清单不得启动 frozen target', () => {
  const commandText = JSON.stringify({
    commands: OFSTD_EVIDENCE_COMMANDS,
    gates: moduleCommandGates('ofstd', sourceVersion),
  });
  assert.doesNotMatch(commandText, /node|php|java|python/i);
});

test('L7 必须在最终 release materialize/manifest 完成后运行', () => {
  const source = readFileSync(new URL('../../tests/ofstd/check-full-acceptance.mjs', import.meta.url), 'utf8');
  const mainSource = source.slice(source.indexOf('function main()'));
  assert.ok(
    mainSource.indexOf('const releaseGate =') < mainSource.indexOf('const evidence ='),
    'release gate/materialize 必须先于 L1-L7 evidence，确保 L7 绑定最终 manifest',
  );
});

test('OFSTD Native 与 sanitizer/fuzz/stress 编译入口必须闭合 MemoryBuffer SDK 头文件依赖', () => {
  const nativeRunner = readFileSync(resolve('tests/ofstd/core/native-conformance-runner.mjs'), 'utf8');
  const numericCheck = readFileSync(resolve('tests/ofstd/check-numeric-core.mjs'), 'utf8');
  const collectionsCheck = readFileSync(resolve('tests/ofstd/check-collections-value-core.mjs'), 'utf8');
  const fuzzRunner = readFileSync(resolve('scripts/release/ofstd-fuzz.mjs'), 'utf8');
  const sanitizerRunner = readFileSync(resolve('scripts/release/sanitizerOfstdCpp.mjs'), 'utf8');
  const stressRunner = readFileSync(resolve('tests/ofstd/stress/native-stress-runner.mjs'), 'utf8');

  assert.match(nativeRunner, /dist\/cpp_sdk\/memory_buffer/);
  assert.match(nativeRunner, /const MEMORY_SDK_INCLUDE_PATHS = \['cpp[\\/]c_api',/);
  assert.match(nativeRunner, /const CORE_ONLY_SPECS = \{\s*synchronization: \{ sources: \['cpp[\\/]runtime[\\/]ofsn_runtime\.cpp', 'cpp[\\/]runtime[\\/]ofsn_context\.cpp'/);
  assert.match(nativeRunner, /execution: \{ sources: \['cpp[\\/]runtime[\\/]ofsn_runtime\.cpp', 'cpp[\\/]runtime[\\/]ofsn_context\.cpp'/);
  assert.match(numericCheck, /cpp[\\/]runtime/);
  assert.match(collectionsCheck, /resolveOfslLayoutPath\(layout, 'dist\/cpp\/collections\/collections_c_api\.cpp'\)/);
  assert.doesNotMatch(collectionsCheck, /Memory(?:Buffer)?\.cpp/);
  assert.match(collectionsCheck, /cpp[\\/]c_api/);
  assert.match(collectionsCheck, /cpp[\\/]runtime[\\/]ofsn_runtime\.cpp/);
  assert.match(fuzzRunner, /-Idist\/cpp_sdk\/memory_buffer/);
  assert.match(fuzzRunner, /-Idist\/cpp\/memory_buffer/);
  assert.match(fuzzRunner, /dist\/cpp_sdk\/memory_buffer\/MemoryBuffer\.cpp/);
  assert.match(sanitizerRunner, /-Idist\/cpp_sdk\/memory_buffer/);
  assert.match(sanitizerRunner, /-Idist\/cpp\/memory_buffer/);
  assert.match(sanitizerRunner, /dist\/cpp_sdk\/memory_buffer\/MemoryBuffer\.cpp/);
  assert.match(sanitizerRunner, /cpp\/runtime\/ofsn_runtime\.cpp/);
  assert.match(stressRunner, /id: 'execution'[\s\S]*cppSdkModules: \['memory_buffer', 'execution'\]/);
  assert.match(stressRunner, /requireCppSdkSourcePlan\(moduleName, sdkSurface, repoRoot, outputLayout\.paths\.generated\)/);
  assert.match(stressRunner, /id: 'resources'[\s\S]*dist\/cpp\/memory_buffer/);
});
