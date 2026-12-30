import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

import { assertCandidateStagePassed } from '../../build/candidate-dirty-state.mjs';
import { readFormalGateReceipt, resolveFormalReceiptPath, writeFormalGateReceipt } from './formal-gate-receipt.mjs';
import { assertRegularFilePath, assertSafePathForWrite, repoRoot, sha256OfCanonicalJson, sha256OfFile } from './release-utils.mjs';
import { verifyFreshOfflineConsumerReceipt } from '../../../tests/ofstd/release/fresh-offline-consumers-receipt.mjs';
import { validateMaterializationRoots } from '../../fs/materialization-roots.mjs';
import { assertReleaseOutputLayoutMode, resolveReleaseOutputLayout } from './ofsl-release-layout.mjs';
import { verifyOfslCiExecution, resolveCiEvidenceBoundaryRoot } from '../../ci/ofsl-ci.mjs';

export const FINAL_CANDIDATE_RAW_GATE_NAME = 'candidate-final-raw-readback';
export const FINAL_CANDIDATE_RAW_RECEIPT_PATH = 'reports/migrations/v2/final-raw-receipt.json';
const FINAL_MANIFEST_PATH = 'reports/migrations/v2/candidate-manifest.json';
const FINAL_RECEIPT_PATH = 'reports/migrations/v2/final-receipt.json';
const CI_BUILD_PROFILES_ARGUMENT = '--candidate-ci-build-profiles';
const CI_BUILD_PROFILES_MARKER = 'OPENFSN_VALIDATED_BUILD_PROFILES';
const isBuildProfilesMarker = (name) => name.toUpperCase() === CI_BUILD_PROFILES_MARKER;

function assertCandidateCiEnvironment(context) {
  const entries = context?.buildProfileEntries;
  if (!context || Object.keys(context).length !== 1 || !Array.isArray(entries)
    || entries.some((entry) => !Array.isArray(entry) || entry.length !== 2
      || typeof entry[0] !== 'string' || !isBuildProfilesMarker(entry[0]) || typeof entry[1] !== 'string')
    || new Set(entries.map(([name]) => name)).size !== entries.length) {
    throw new Error('candidate CI 只允许恢复原 build profile 单键环境');
  }
}

export function captureCandidateCiEnvironmentArgs(environment = process.env) {
  const buildProfileEntries = Object.entries(environment).filter(([name]) => isBuildProfilesMarker(name));
  assertCandidateCiEnvironment({ buildProfileEntries });
  return [`${CI_BUILD_PROFILES_ARGUMENT}=${Buffer.from(JSON.stringify(buildProfileEntries)).toString('base64url')}`];
}

export function parseCandidateCiEnvironmentArgs(args) {
  const values = args.filter((arg) => arg === CI_BUILD_PROFILES_ARGUMENT || arg.startsWith(`${CI_BUILD_PROFILES_ARGUMENT}=`));
  if (values.length === 0) return null;
  if (values.length !== 1) throw new Error('candidate CI 原 build profile 环境只能指定一次');
  const encoded = values[0].slice(CI_BUILD_PROFILES_ARGUMENT.length + 1);
  try {
    if (!encoded || Buffer.from(encoded, 'base64url').toString('base64url') !== encoded) throw new Error();
    const context = { buildProfileEntries: JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) };
    assertCandidateCiEnvironment(context);
    return context;
  } catch { throw new Error('candidate CI 原 build profile 环境参数无效'); }
}

export function restoreCandidateCiEnvironment(context, environment = process.env) {
  if (context == null) return environment;
  assertCandidateCiEnvironment(context);
  const original = { ...environment };
  // 原严格 reader 仍核验恢复结果；真实 reuse 授权保留在调用进程的环境中。
  for (const name of Object.keys(original)) if (isBuildProfilesMarker(name)) delete original[name];
  for (const [name, value] of context.buildProfileEntries) original[name] = value;
  return original;
}

export function assertFinalCandidateRawReceiptAvailable({ rootDir = repoRoot, outputRoot }) {
  validateMaterializationRoots(outputRoot, rootDir);
  const receiptPath = resolveFormalReceiptPath(resolve(outputRoot, FINAL_CANDIDATE_RAW_RECEIPT_PATH), { rootDir });
  if (existsSync(receiptPath)) throw new Error(`final raw receipt 已存在，禁止覆盖：${receiptPath}`);
  if (existsSync(resolve(outputRoot, FINAL_RECEIPT_PATH))) {
    throw new Error('final receipt 已存在，禁止覆盖');
  }
  for (const path of [FINAL_MANIFEST_PATH, FINAL_RECEIPT_PATH]) {
    assertSafePathForWrite(path, { rootDir: outputRoot });
    assertSafePathForWrite(`${path}.pending`, { rootDir: outputRoot });
    if (existsSync(resolve(outputRoot, `${path}.pending`))) throw new Error(`final pending 文件已存在，禁止覆盖：${path}`);
  }
  return receiptPath;
}

export function createFinalCandidateRawBinding({
  rootDir = repoRoot, outputRoot, layout, expectedCommit, version,
}) {
  validateMaterializationRoots(outputRoot, rootDir);
  const selected = resolveReleaseOutputLayout({ sourceRoot: rootDir, outputRoot, layout });
  assertReleaseOutputLayoutMode(selected, { mode: 'release' });
  const paths = selected.paths;
  const deliveryRoot = resolve(paths.sdk, 'modules/ofstd');
  assertSafePathForWrite(relative(outputRoot, resolve(deliveryRoot, 'package.json')), { rootDir: outputRoot });
  const manifestFile = readFinalRawFile(FINAL_MANIFEST_PATH, outputRoot);
  const receiptFile = readFinalRawFile(FINAL_RECEIPT_PATH, outputRoot);
  const manifest = manifestFile.value;
  const receipt = receiptFile.value;
  assert.equal(manifest.status, 'final-green', 'final raw readback 必须读取 final-green manifest');
  assert.equal(manifest.releaseVersion, version, 'final raw manifest releaseVersion 不一致');
  assert.equal(manifest.version, version, 'final raw manifest version 不一致');
  assert.equal(manifest.candidateId, paths.candidateId, 'final raw candidateId 与当前 layout 不一致');
  assert.match(expectedCommit ?? '', /^(?!0{40}$)[0-9a-f]{40}$/u, 'final raw source commit 无效');
  assert.equal(manifest.sourceCommit, expectedCommit, 'final raw sourceCommit 与当前 source 不一致');
  assert.equal(manifest.dirtyState?.boundToCommit, true, 'final raw candidate 未绑定 clean source');
  assert.equal(manifest.dirtyState?.sourceCommit, expectedCommit, 'final raw dirtyState sourceCommit 不一致');
  assert.equal(manifest.manifestDigest, digestWithout(manifest, 'manifestDigest'), 'final manifest canonical digest 漂移');
  assert.equal(receipt.receiptName, 'FINAL_GREEN', 'final receipt 名称无效');
  assert.equal(receipt.status, 'final-green', 'final receipt status 无效');
  assert.equal(receipt.releaseVersion, version, 'final receipt releaseVersion 不一致');
  for (const field of ['candidateId', 'migrationRunId', 'sourceCommit', 'sourceTreeDigest', 'cutoverDigest']) {
    if (field.endsWith('Digest') || field === 'migrationRunId') {
      assert.match(manifest[field] ?? '', /^[0-9a-f]{64}$/u, `final raw ${field} 无效`);
    }
    assert.equal(receipt[field], manifest[field], `final receipt ${field} 漂移`);
    assert.equal(receipt.coverage?.[field], manifest[field], `final receipt coverage ${field} 漂移`);
  }
  assert.ok(Number.isInteger(manifest.manifestRevision) && manifest.manifestRevision > 1, 'final manifest revision 无效');
  assert.equal(receipt.candidateManifest?.path, FINAL_MANIFEST_PATH, 'final receipt predecessor path 漂移');
  assert.equal(receipt.candidateManifest?.manifestDigest, manifest.previousManifestDigest, 'final receipt predecessor digest 漂移');
  assert.equal(receipt.candidateManifest?.manifestRevision, manifest.manifestRevision - 1, 'final receipt predecessor revision 漂移');
  assert.equal(receipt.receiptDigest, digestWithout(receipt, 'receiptDigest'), 'final receipt canonical digest 漂移');
  assert.equal(receipt.coverageDigest, sha256OfCanonicalJson(receipt.coverage), 'final coverage digest 漂移');
  assert.equal(manifest.receipts?.finalReceipt?.path, FINAL_RECEIPT_PATH, 'final manifest receipt path 漂移');
  assert.equal(manifest.receipts?.finalReceipt?.receiptDigest, receipt.receiptDigest, 'final manifest 未绑定完整 final receipt digest');
  assert.equal(manifest.receipts?.finalReceipt?.coverageDigest, receipt.coverageDigest, 'final manifest receipt coverage 漂移');
  assert.equal(manifest.receiptCoverageDigestMap?.final, receipt.coverageDigest, 'final manifest coverage digest 漂移');
  return {
    commit: expectedCommit,
    releaseVersion: version,
    candidateId: manifest.candidateId,
    migrationRunId: manifest.migrationRunId,
    sourceTreeDigest: manifest.sourceTreeDigest,
    cutoverDigest: manifest.cutoverDigest,
    sourceRoot: resolve(rootDir).replaceAll(sep, '/'),
    outputRoot: relative(rootDir, resolve(outputRoot)).replaceAll(sep, '/') || '.',
    deliveryRoot: relative(rootDir, deliveryRoot).replaceAll(sep, '/'),
    finalManifest: { ...manifestFile.reference, manifestDigest: manifest.manifestDigest, manifestRevision: manifest.manifestRevision },
    finalReceipt: { ...receiptFile.reference, receiptDigest: receipt.receiptDigest },
  };
}

export function readFinalCandidateRawReceipt(context) {
  try {
    const sourceBinding = createFinalCandidateRawBinding(context);
    const result = readFormalGateReceipt(resolve(context.outputRoot, FINAL_CANDIDATE_RAW_RECEIPT_PATH), {
      rootDir: context.rootDir ?? repoRoot,
      gateName: FINAL_CANDIDATE_RAW_GATE_NAME,
      expectedCommit: context.expectedCommit,
      expectedSourceBinding: sourceBinding,
    });
    const failures = [...result.reasons];
    if (result.receipt?.sourceBindingDigest !== sha256OfCanonicalJson(sourceBinding)) {
      failures.push('final raw sourceBindingDigest 与当前文件原字节绑定不一致');
    }
    return { ...result, sourceBinding, status: failures.length === 0 ? 'GO' : 'NO-GO', failures };
  } catch (error) {
    return { status: 'NO-GO', failures: [`final raw readback：${error.message}`] };
  }
}

function readFinalRawFile(path, rootDir) {
  assertRegularFilePath(path, { rootDir });
  const bytes = readFileSync(resolve(rootDir, path));
  return { value: JSON.parse(bytes.toString('utf8')), reference: {
    path, sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length,
  } };
}

function digestWithout(value, field) {
  const { [field]: _removed, ...body } = value;
  return sha256OfCanonicalJson(body);
}

export function resolveBaselineGateResult(diff, { version, candidateManifest = null } = {}) {
  if (diff.findings.length === 0) {
    return {
      name: 'baseline',
      status: 'passed',
      summary: diff.firstRelease ? '首发，无可比 baseline' : `对 ${diff.againstVersion} add-only`,
      blocking: [],
      approvedBreakingCutover: false,
    };
  }
  const currentMajor = Number.parseInt(String(version).split('.')[0], 10);
  const baselineMajor = Number.parseInt(String(diff.againstVersion).split('.')[0], 10);
  const cutoverBound = candidateManifest?.status === 'cutover-applied'
    && candidateManifest.releaseVersion === version
    && typeof candidateManifest.cutoverDigest === 'string'
    && candidateManifest.receipts?.cutoverReceipt?.receiptDigest;
  if (cutoverBound && currentMajor > baselineMajor) {
    return {
      name: 'baseline',
      status: 'passed',
      summary: `对 ${diff.againstVersion} 的 ${diff.findings.length} 项 breaking 已由 candidate cutover receipt 授权`,
      blocking: [],
      approvedBreakingCutover: true,
    };
  }
  return {
    name: 'baseline',
    status: 'failed',
    summary: `对 ${diff.againstVersion} 检出 ${diff.findings.length} 项 breaking`,
    blocking: diff.findings.map((finding) => ({ code: finding.code, severity: 'ERROR', message: finding.message })),
    approvedBreakingCutover: false,
  };
}

export function candidateStageGate(name, stageName, { rootDir = repoRoot, ...context } = {}) {
  const readback = assertCandidateStagePassed({ rootDir, stageName, ...context });
  return {
    name,
    status: 'passed',
    summary: `同一 candidate DAG stage ${stageName} readback（candidate=${readback.candidateId}）`,
    blocking: null,
  };
}

export function candidateFormalStageGate(gate, {
  version,
  expectedCommit,
  sourceBinding,
  stageName,
  detail = null,
  expectedCandidateId = null,
  rootDir = repoRoot,
  outputRoot = null,
  layout: suppliedLayout = null,
  environment = process.env,
  ciEnvironment = null,
  underlyingReceipts = [],
  underlyingReceiptReferences = [],
  evidenceBoundaryRoot,
}) {
  const layout = resolveReleaseOutputLayout({ sourceRoot: rootDir, outputRoot, layout: suppliedLayout, environment });
  assertReleaseOutputLayoutMode(layout, { mode: 'release', ...(expectedCandidateId ? { candidateId: expectedCandidateId } : {}) });
  const readback = assertCandidateStagePassed({ rootDir, stageName, layout, environment });
  if (readback.sourceCommit !== expectedCommit) throw new Error(`candidate stage ${stageName} sourceCommit 与 formal gate commit 不一致`);
  if (expectedCandidateId && readback.candidateId !== expectedCandidateId) throw new Error(`candidate stage ${stageName} candidateId 与 manifest 不一致`);
  const summary = detail ?? `同一 candidate DAG stage ${stageName} readback`;
  evidenceBoundaryRoot = resolveCiEvidenceBoundaryRoot({ sourceRoot: rootDir, environment, evidenceBoundaryRoot });
  const ciExecution = stageName === 'ci' ? verifyOfslCiExecution({ sourceRoot: rootDir,
    reference: JSON.parse(readFileSync(resolve(layout.paths.outputBaseRoot, 'reports/build/ci-execution-reference.json'), 'utf8')),
    layout, environment: restoreCandidateCiEnvironment(ciEnvironment, environment), evidenceBoundaryRoot }) : null;
  if (ciExecution && !ciExecution.executionComplete) throw new Error(`formal CI 原执行不完整：${ciExecution.executionIncompleteReasons.join('；')}`);
  const structuredResult = {
    candidateId: readback.candidateId,
    sourceCommit: readback.sourceCommit,
    sourceRoot: readback.sourceRoot,
    outputBaseRoot: readback.outputBaseRoot,
    stageName,
    summary,
    underlyingReceiptReferences,
    ...(ciExecution ? { ciExecution } : {}),
  };
  const command = {
    argv: [
      'candidate-stage-readback',
      stageName,
      '--source-root', readback.sourceRoot,
      '--output-root', readback.outputBaseRoot,
      '--candidate-id', readback.candidateId,
      ...(stageName === 'ci' ? ['--ci-evidence-boundary-root', evidenceBoundaryRoot] : []),
      ...underlyingReceiptReferences.flatMap(({ path, sha256, receiptDigest }) => [path, sha256, receiptDigest]),
    ],
  };
  const receiptPath = resolve(layout.paths.outputBaseRoot, 'reports', 'release', version, 'formal-gates', gate.name, 'receipt.json');
  if (existsSync(receiptPath)) throw new Error(`candidate formal gate receipt 已存在，禁止覆盖：${receiptPath}`);
  const formalReceipt = writeFormalGateReceipt({
    receiptPath,
    gateName: gate.name,
    commit: expectedCommit,
    command,
    exitCode: 0,
    stdout: `${summary}; candidate=${readback.candidateId}`,
    structuredResult,
    sourceBinding,
    ...(ciExecution ? { ciExecution } : {}),
  }, { rootDir }).receipt;
  return {
    name: gate.name,
    status: 'passed',
    summary,
    blocking: null,
    receiptReadback: true,
    receiptCommit: formalReceipt.commit,
    formalReceipt,
    underlyingReceipts,
    underlyingReceiptReferences,
  };
}

export function readCandidateFreshOfflineReceipt({
  version,
  candidateManifest,
  outputRoot,
  artifactRoot = null,
  deliveryRoot = null,
  layout: suppliedLayout = null,
  root = repoRoot,
} = {}) {
  if (typeof candidateManifest?.candidateId !== 'string' || candidateManifest.candidateId.length === 0) {
    throw new Error('candidate fresh/offline receipt 缺少 manifest candidateId/sourceCommit');
  }
  const resolvedOutputRoot = resolve(outputRoot);
  const layout = resolveReleaseOutputLayout({
    sourceRoot: root,
    outputRoot: resolvedOutputRoot,
    layout: suppliedLayout,
    args: ['--mode', 'release', '--candidate-id', candidateManifest?.candidateId],
  });
  assertReleaseOutputLayoutMode(layout, { mode: 'release', candidateId: candidateManifest?.candidateId });
  const expectedArtifactRoot = resolve(layout.paths.packages);
  const expectedDeliveryRoot = resolve(layout.paths.sdk, 'modules', 'ofstd');
  artifactRoot ??= expectedArtifactRoot;
  deliveryRoot ??= expectedDeliveryRoot;
  validateMaterializationRoots(resolvedOutputRoot, root);
  if (relative(expectedArtifactRoot, resolve(artifactRoot)) !== '') {
    throw new Error('candidate fresh/offline artifactRoot 未绑定布局 packages 根');
  }
  if (relative(expectedDeliveryRoot, resolve(deliveryRoot)) !== '') {
    throw new Error('candidate fresh/offline deliveryRoot 未绑定布局 sdk/modules/ofstd 根');
  }
  if (!candidateManifest?.sourceCommit) {
    throw new Error('candidate fresh/offline receipt 缺少 manifest candidateId/sourceCommit');
  }
  const receiptRelativePath = `reports/release/${version}/ofstd-fresh-offline-consumers-receipt.json`;
  const receiptPath = resolve(resolvedOutputRoot, receiptRelativePath);
  if (!existsSync(receiptPath) || !lstatSync(receiptPath).isFile()) {
    throw new Error(`candidate fresh/offline receipt 缺失或不是普通文件：${receiptRelativePath}`);
  }
  assertRegularFilePath(receiptRelativePath, { rootDir: resolvedOutputRoot });
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  const expectedCandidateBinding = {
    candidateId: candidateManifest.candidateId,
    sourceCommit: candidateManifest.sourceCommit,
    outputRoot: relative(root, resolvedOutputRoot).replaceAll(sep, '/'),
    artifactRoot: relative(root, expectedArtifactRoot).replaceAll(sep, '/'),
    deliveryRoot: relative(root, expectedDeliveryRoot).replaceAll(sep, '/'),
  };
  const failures = verifyFreshOfflineConsumerReceipt({
    receipt,
    expectedVersion: version,
    expectedModule: 'ofstd',
    expectedCommit: candidateManifest.sourceCommit,
    expectedCandidateBinding,
    root,
    artifactRoot: expectedArtifactRoot,
    deliveryRoot: expectedDeliveryRoot,
  });
  if (failures.length > 0) throw new Error(`candidate fresh/offline receipt 未通过 readback：${failures.join('；')}`);
  return {
    receipt,
    reference: {
      path: relative(root, receiptPath).replaceAll(sep, '/'),
      sha256: sha256OfFile(relative(root, receiptPath).replaceAll(sep, '/'), { rootDir: root }),
      receiptDigest: receipt.receiptDigest,
    },
    candidateBinding: expectedCandidateBinding,
  };
}

export function candidateOfstdFormalReadbackStage(gateName) {
  if (['schema', 'compiler', 'generator', 'registry'].includes(gateName)) {
    return { stageName: 'ci', detail: '同一 candidate DAG 的 npm run ci readback 覆盖工具链证据' };
  }
  if (gateName === 'native') {
    return {
      stageName: 'ci',
      detail: '同一 candidate DAG 的 npm run ci readback 覆盖 test:ofstd-native 证据',
    };
  }
  if (gateName === 'crosslang') {
    return {
      stageName: 'ci',
      detail: '同一 candidate DAG 的 npm run ci readback 覆盖 test:ofstd-matrix 证据',
    };
  }
  if (gateName === 'active-sdk') {
    return {
      stageName: 'profile:ofstd:artifact:install-smoke',
      detail: '同一 candidate DAG 的 OFSTD pack/materialize/version/install-smoke readback 覆盖 active SDK 证据',
    };
  }
  if (gateName === 'coverage') {
    return {
      stageName: 'ci',
      detail: '同一 candidate DAG 的 npm run ci readback 覆盖 OFSTD finalPolicy=readback 证据',
    };
  }
  if (gateName === 'offline') {
    return {
      stageName: 'profile:ofstd:fresh-offline-consumers',
      detail: '同一 candidate DAG 的正式 fresh/offline consumer receipt 与 candidate roots readback',
    };
  }
  return null;
}
