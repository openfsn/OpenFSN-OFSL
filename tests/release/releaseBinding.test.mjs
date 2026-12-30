import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  createReleaseReceipt,
  createReleaseBinding,
  releaseBindingAtRoot,
  requiredArchivePaths as bindingRequiredArchivePaths,
  sourceDeclarationAnchorPath,
  releaseReceiptMatches,
  REQUIRED_OFSTD_RELEASE_GATE_NAMES,
  archiveReceiptPath,
  freshReceiptArchivePath,
  requiredArchiveDigestAtCommit,
  sdkReceiptArchivePath,
  treeDigestAtCommit,
  sourceTreeDigestAtCommit,
  verifyFinalReleaseBinding,
} from '../../scripts/release/lib/release-binding.mjs';
import { calculateReceiptDigest } from '../../scripts/release/lib/receipt-contract.mjs';
import { loadSchema, repoRoot, sha256OfCanonicalJson, validateAgainstSchema } from '../../scripts/release/lib/release-utils.mjs';
import { expectedArtifacts } from '../../scripts/release/lib/ofstd-artifacts.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { resolveBaselineExtractionRequest } from '../../scripts/release/extract-baseline.mjs';
import { parseReleaseVersion } from '../../scripts/sdk/sdk-packages.mjs';
import { resolveOfslOutputLayout, resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import { bindFormalGateReceipt, createFormalGateReceipt } from '../../scripts/release/lib/formal-gate-receipt.mjs';
import { V2_ARCHIVE_DOCUMENTS, V2_ARCHIVE_PLANS } from '../../scripts/release/lib/release-archive-layout.mjs';
import { ciNpmInvocation, ciStagesForLayout } from '../../scripts/ci/ofsl-ci.mjs';
import { createCiIdentityCapture } from '../../scripts/ci/ofsl-ci-identity.mjs';
import { normalizeCiStage } from '@openfsn/codegen-kit/ci';
import { candidateOfstdFormalReadbackStage } from '../../scripts/release/lib/candidate-release-gates.mjs';

const version = '1.0.0';
const tempRoot = resolve('temp/p42-formal-20261020/archive-fix/fixtures');
let fixtureIndex = 0;

function runGit(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr ?? ''}`);
  return String(result.stdout ?? '').trim();
}

function writeJson(root, relativePath, value) {
  const path = resolve(root, relativePath);
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function writeText(root, relativePath, text) {
  const path = resolve(root, relativePath);
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

function requiredArchivePaths() {
  return bindingRequiredArchivePaths(version);
}

function gitTreeEntries(root, commit) {
  const result = spawnSync('git', ['ls-tree', '-r', '-z', commit], { cwd: root, encoding: 'buffer', shell: false, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr?.toString() ?? 'git ls-tree failed');
  return {
    entries: result.stdout.toString('utf8').split('\0').filter(Boolean),
    byteLength: result.stdout.length,
  };
}

function sourceTreeDigest(root, commit, anchorPath) {
  const { entries } = gitTreeEntries(root, commit);
  return sha256OfCanonicalJson(entries.filter((entry) => entry.slice(entry.indexOf('\t') + 1) !== anchorPath));
}

function createArtifactFixtures(root, { version: releaseVersion = version, layout = null } = {}) {
  const consumerComposition = loadModulesRegistry({ rootDir: root }).sdkCompositions.ofstd;
  const consumerManifest = {
    modules: consumerComposition.contractUnits.map((id) => ({ id, sdkTargets: [...consumerComposition.sdkTargets] })),
    targets: consumerComposition.sdkTargets.map((id) => ({ id })),
  };
  const specs = expectedArtifacts(releaseVersion, { moduleName: 'ofstd', rootDir: root, ...(layout ? { outputRoot: layout.paths.outputBaseRoot, layout } : {}) });
  const physicalPath = (path) => layout ? resolveOfslLayoutPath(layout, path) : resolve(root, path);
  const consumerPath = layout ? 'dist/sdk/modules/ofstd/consumer/consumer-manifest.json' : 'dist/sdk/consumer/consumer-manifest.json';
  for (const spec of specs) {
    if (spec.path === consumerPath) continue;
    writeText(root, physicalPath(spec.path), `fixture artifact: ${spec.path}\n`);
  }
  writeJson(root, physicalPath(consumerPath), consumerManifest);
  return specs.map((spec) => {
    const bytes = readFileSync(physicalPath(spec.path));
    return {
      path: spec.path,
      kind: spec.kind,
      module: spec.module,
      platform: spec.platform,
      arch: spec.arch,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      sizeBytes: bytes.length,
    };
  });
}

function fixtureToolVersions() {
  const digest = 'a'.repeat(64);
  const record = (command = 'fixture --version') => ({ command, version: '1.0.0', sourceDigest: digest });
  return {
    compiler: record('fixture compiler --check'),
    generator: record('fixture generator --check'),
    runtime: record('fixture runtime --check'),
    emscripten: {
      ...record('fixture emcc --version'),
      path: 'fixture/emcc',
      root: 'fixture/emsdk',
      rootDigest: digest,
      emcc: { path: 'fixture/emcc', version: '1.0.0', sourceDigest: digest },
      emxx: { path: 'fixture/em++', version: '1.0.0', sourceDigest: digest },
      cmake: { path: 'fixture/Emscripten.cmake', sourceDigest: digest },
    },
    node: record('fixture node --version'),
    cmake: record('fixture cmake --version'),
  };
}

function createArchiveCiFixture(root, layout) {
  const sourceRoot = resolve('D:/original-source');
  const outputRoot = resolve(sourceRoot, 'temp/b');
  const definitions = ciStagesForLayout({ layout });
  const caseOwner = createCiIdentityCapture({ sourceRoot: root, profile: 'full', stages: definitions, environment: {}, layout });
  const stages = definitions.map((stage) => normalizeCiStage(stage, ciNpmInvocation()));
  const sha = (value) => createHash('sha256').update(value).digest('hex');
  const parent = 'temp/b/reports/ci/fixture';
  const stdout = 'fixture 原执行成功\n';
  writeText(root, `${parent}/stdout.raw`, stdout);
  writeText(root, `${parent}/stderr.raw`, '');
  const identity = { inputs: { complete: true, files: { 'src/source.mjs': sha(readFileSync(resolve(root, 'src/source.mjs'))) } },
    dependencies: { complete: true }, tools: { complete: true, files: { 'historical-node': 'b'.repeat(64) } }, config: { complete: true, files: {} },
    environment: { digest: 'c'.repeat(64) }, outputs: { complete: true, files: {} } };
  const stableIdentity = sha256OfCanonicalJson(Object.fromEntries(['inputs', 'dependencies', 'tools', 'config', 'environment'].map((key) => [key, identity[key]])));
  const records = stages.map((stage) => ({ name: stage.name, command: stage.command, args: stage.args, cwd: sourceRoot, kind: 'executed', state: 'passed', exitCode: 0, skipped: false,
    cases: caseOwner.requiredCasesForStage(stage).map((id) => ({ id, state: 'passed' })), identity,
    identityStability: { complete: true, before: stableIdentity, after: stableIdentity },
    raw: { stdout: { path: 'stdout.raw', bytes: Buffer.byteLength(stdout), sha256: sha(stdout) }, stderr: { path: 'stderr.raw', bytes: 0, sha256: sha('') } } }));
  const requiredStages = stages.map((stage) => stage.name);
  const executionBinding = { sourceRoot, outputRoot, candidateId: layout.paths.candidateId, mode: 'release' };
  const execution = { sourceRoot, cwd: sourceRoot, ok: true, requiredStages, notExecuted: [], stages: records,
    executedStages: requiredStages, verifiedReusedStages: [], executionBinding, executionMetadataComplete: true };
  writeJson(root, `${parent}/execution.json`, execution);
  const reference = { path: `${parent}/execution.json`, sha256: sha(readFileSync(resolve(root, `${parent}/execution.json`))) };
  return { sourceRoot, outputRoot, coverage: { reference, requiredStages, executedStages: requiredStages, verifiedReusedStages: [], cases: records.flatMap((stage) => stage.cases.map((item) => item.id)),
    notExecuted: [], optionalSkippedStages: [], executionBinding, executionMetadataComplete: true, executionComplete: true, executionIncompleteReasons: [], reuseMetadataComplete: true, reuseIncompleteStages: [], partial: false, partialOutputStages: [] } };
}

function createFixture({
  receiptCommit,
  receiptDigestMutation,
  failedGate = false,
  sourceRequiredPath,
  removeRequiredPath,
  forbiddenArchivePath,
  sourceInputChange,
  dirtyAfterArchive,
  gateNames = [...REQUIRED_OFSTD_RELEASE_GATE_NAMES],
  schemaInvalid = false,
  manifestSchemaMissing = false,
  manifestSbomMissing = false,
  anchorMissing = false,
  anchorTamper = false,
  anchorSessionMutation = false,
  sourceTreeMutation = false,
  buildReceiptSessionMutation = false,
  missingArtifact = false,
  tamperedArtifact = false,
  nonRegularRequiredPath = null,
  candidateLayout = false,
} = {}) {
  const version = candidateLayout ? '2.0.0' : '1.0.0';
  const root = resolve(tempRoot, `release-binding-${process.pid}-${++fixtureIndex}`);
  mkdirSync(root, { recursive: true });
  runGit(root, ['init', '-q']);
  runGit(root, ['config', 'user.email', 'codex@example.invalid']);
  runGit(root, ['config', 'user.name', 'Codex Test']);
  writeJson(root, 'ofsl/registry/modules.json', {
    sdkCompositions: {
      ofstd: {
        sdkSurface: 'foundation',
        contractUnits: ['foundation'],
        sdkTargets: ['ts', 'cpp_sdk'],
        matrix: { tier1: ['wasm', 'cpp'], tier2: [], vectorCoverage: 'full' },
      },
    },
  });
  writeJson(root, 'ofsl/registry/sdk-targets.json', {
    targets: [
      { id: 'ts', supportStatus: 'active', matrixAdapter: 'wasm' },
      { id: 'cpp_sdk', supportStatus: 'active', matrixAdapter: 'cpp' },
    ],
  });
  writeText(root, 'packages/codegen-kit/package.json', readFileSync(resolve(repoRoot, 'packages/codegen-kit/package.json'), 'utf8'));
  writeText(root, 'src/source.mjs', 'export const source = true;\n');
  let layout = null;
  if (candidateLayout) {
    writeText(root, 'openfsn.package.json', readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
    mkdirSync(resolve(root, 'ofsl/dsl'), { recursive: true });
    mkdirSync(resolve(root, 'cpp'), { recursive: true });
    mkdirSync(resolve(root, 'temp/b'), { recursive: true });
    layout = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: root, mode: 'release', candidateId: 'fixture-candidate' });
    writeText(root, '.gitignore', '/temp/\n/dist/\n');
  }
  const artifactEntries = createArtifactFixtures(root, { layout, version });
  if (candidateLayout) for (const path of V2_ARCHIVE_DOCUMENTS) writeText(root, path, 'source fixture document\n');
  if (sourceRequiredPath) writeText(root, sourceRequiredPath, '{}\n');
  runGit(root, ['add', '.']);
  runGit(root, ['commit', '-qm', 'source-base']);
  const sourceBaseCommit = runGit(root, ['rev-parse', 'HEAD']);
  const anchorPath = sourceDeclarationAnchorPath(version);
  const sourceTree = sourceTreeDigest(root, sourceBaseCommit, anchorPath);
  const anchor = {
    version,
    sourceTree,
    sessionId: 'release-session-fixture',
    requiredGates: [...REQUIRED_OFSTD_RELEASE_GATE_NAMES],
  };
  if (anchorMissing) writeText(root, 'src/source-anchor-missing-marker.mjs', 'export const marker = true;\n');
  if (!anchorMissing) writeJson(root, anchorPath, anchor);
  runGit(root, ['add', '.']);
  runGit(root, ['commit', '-qm', 'source']);
  const sourceCommit = runGit(root, ['rev-parse', 'HEAD']);

  if (anchorMissing) {
    anchor.sourceTree = sourceTreeDigest(root, sourceCommit, anchorPath);
    writeJson(root, anchorPath, anchor);
  }
  const releaseBinding = createReleaseBinding({ version, anchorPath, anchor });

  const manifest = {
    version,
    gitCommit: sourceCommit,
    module: 'ofstd',
    artifacts: artifactEntries,
    toolVersions: fixtureToolVersions(),
    sbom: [],
    releaseBinding,
  };
  const configuration = {
    module: 'ofstd',
    sdkSurface: 'foundation',
    contractUnits: ['foundation'],
    activeTargets: ['ts', 'cpp_sdk'],
    activeAdapters: ['wasm', 'cpp'],
    tier1: ['wasm', 'cpp'],
    tier2: [],
    vectorCoverage: 'full',
    frozenTargets: [],
  };
  const receipt = createReleaseReceipt({
    version,
    artifactManifest: manifest,
    configuration,
    commit: receiptCommit ?? sourceCommit,
    worktreeStatus: '',
    releaseBinding,
  });
  if (anchorSessionMutation) manifest.releaseBinding.sessionId = 'wrong-session';
  if (sourceTreeMutation) manifest.releaseBinding.sourceTree = 'f'.repeat(64);
  if (receiptDigestMutation) receipt.artifactManifestDigest = 'b'.repeat(64);
  const auditReport = {
    version,
    status: failedGate ? 'failed' : 'passed',
    blockingItems: failedGate ? [{ code: 'TEST_MATRIX_FAILED', severity: 'ERROR', message: 'fixture failure' }] : [],
    gates: gateNames.map((name) => ({ name, status: failedGate ? 'failed' : 'passed', receipt })),
    baselines: { againstVersion: '0.8.0', idl: 'diffed', abi: 'diffed' },
    artifacts: { manifest: `reports/release/${version}/artifact_manifest.json` },
  };
  if (candidateLayout) {
    const ci = createArchiveCiFixture(root, layout);
    auditReport.gates = gateNames.map((name) => {
      const stage = candidateOfstdFormalReadbackStage(name)?.stageName;
      const argv = stage ? ['candidate-stage-readback', stage, '--source-root', ci.sourceRoot, '--output-root', ci.outputRoot, '--candidate-id', layout.paths.candidateId,
        ...(stage === 'ci' ? ['--ci-evidence-boundary-root', ci.sourceRoot] : [])] : ['fixture', name];
      return { name, status: 'passed', receipt: bindFormalGateReceipt(createFormalGateReceipt({ gateName: name, commit: sourceCommit, command: { argv }, exitCode: 0,
        ...(stage === 'ci' ? { ciExecution: ci.coverage } : {}), sourceBinding: { commit: sourceCommit, worktreeStatus: '', releaseBinding } }), receipt) };
    });
  }
  writeJson(root, `reports/release/${version}/artifact_manifest.json`, manifest);
  writeJson(root, `reports/release/${version}/audit_report.json`, auditReport);
  writeJson(root, `reports/build/build-all-${version}.json`, {
    version,
    status: 'passed',
    releaseBinding: buildReceiptSessionMutation ? { ...releaseBinding, sessionId: 'wrong-session' } : releaseBinding,
    reports: {
      artifactManifest: `reports/release/${version}/artifact_manifest.json`,
      auditReport: `reports/release/${version}/audit_report.json`,
    },
  });
  if (!candidateLayout) writeText(root, 'docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md', 'fixture plan\n');
  writeText(root, 'docs/development/README.md', 'fixture development\n');
  writeText(root, 'docs/root/log/0000-index-log.md', 'fixture log\n');
  writeText(root, 'docs/root/progress/0000-index-progress.md', 'fixture progress\n');
  writeJson(root, `baseline/idl/${version}/foundation.json`, {});
  writeJson(root, `baseline/abi/${version}/foundation/c_api_symbols.json`, {});
  writeJson(root, `baseline/abi/${version}/foundation/wasm_exports.json`, {});
  if (anchorTamper) writeJson(root, anchorPath, { ...anchor, sessionId: 'tampered-session' });
  if (manifestSchemaMissing) {
    delete manifest.artifacts;
    writeJson(root, `reports/release/${version}/artifact_manifest.json`, manifest);
  }
  if (manifestSbomMissing) {
    delete manifest.sbom;
    writeJson(root, `reports/release/${version}/artifact_manifest.json`, manifest);
  }
  if (schemaInvalid) auditReport.extraField = true;
  writeJson(root, `reports/release/${version}/audit_report.json`, auditReport);
  if (removeRequiredPath) unlinkSync(resolve(root, removeRequiredPath));
  if (forbiddenArchivePath) writeText(root, forbiddenArchivePath, 'forbidden\n');
  if (sourceInputChange) writeText(root, 'scripts/release/input.mjs', 'changed\n');
  const artifactMutationPath = artifactEntries[0].path;
  if (missingArtifact) unlinkSync(resolve(root, artifactMutationPath));
  if (tamperedArtifact) writeText(root, artifactMutationPath, 'tampered artifact\n');
  const sdkReceipt = { receiptType: 'sdk-package-receipt', status: 'GO', version, sourceCommit, finalCommit: sourceCommit, sourceWorktreeStatus: '', finalWorktreeStatus: '' };
  sdkReceipt.receiptDigest = calculateReceiptDigest(sdkReceipt);
  const freshReceipt = { receiptType: 'fresh-offline-consumers-receipt', status: 'GO', laneStatus: 'FRESH_OFFLINE_CONSUMER_RECEIPT', version, commit: sourceCommit, finalCommit: sourceCommit, sourceWorktreeStatus: '', finalWorktreeStatus: '' };
  freshReceipt.receiptDigest = calculateReceiptDigest(freshReceipt);
  writeJson(root, sdkReceiptArchivePath(version), sdkReceipt);
  writeJson(root, freshReceiptArchivePath(version), freshReceipt);
  let candidateArchive;
  if (candidateLayout) {
    for (const plan of ['0042-v2-public-naming-freeze-optimization-plan.md', '0045-plan0042-batched-closure-goal-plan.md', '0046-openfsn-ecosystem-config-version-artifact-plan.md']) writeText(root, `docs/_tooling/plan/${plan}`, 'fixture plan\n');
    const prefix = `reports/release/${version}`;
    for (const gate of auditReport.gates) writeJson(root, `${prefix}/formal-gates/${gate.name}/receipt.json`, gate.receipt);
    const candidateId = layout.paths.candidateId;
    const manifestPath = `${prefix}/candidate-manifest.json`;
    const finalPath = `${prefix}/final-receipt.json`;
    const rawPath = `${prefix}/final-raw-receipt.json`;
    const freshPath = `${prefix}/ofstd-fresh-offline-consumers-receipt.json`;
    const cutoverDigest = 'a'.repeat(64);
    const grants = {};
    for (const [name, reference] of [['cutover-ready-receipt', 'cutoverReadyReceipt'], ['cutover-receipt', 'cutoverReceipt']]) {
      const grant = { releaseVersion: version, cutoverDigest, sourceCommit, status: name === 'cutover-receipt' ? 'cutover-applied' : 'cutover-ready' };
      grant.receiptDigest = calculateReceiptDigest(grant);
      writeJson(root, `${prefix}/${name}.json`, grant);
      grants[reference] = { receiptDigest: grant.receiptDigest };
    }
    const digestMap = Object.fromEntries(artifactEntries.map((item) => [item.path, item.sha256]));
    writeText(root, resolve(layout.paths.sdk, 'modules/crypto/probe.txt'), 'crypto fixture\n');
    digestMap['dist/sdk/modules/crypto/probe.txt'] = createHash('sha256').update('crypto fixture\n').digest('hex');
    const finalReceipt = { releaseVersion: version, sourceCommit, candidateId, status: 'final-green', cutoverDigest, sourceTreeDigest: sourceTree,
      artifacts: { digestMap, aggregateDigest: sha256OfCanonicalJson(digestMap) } };
    finalReceipt.receiptDigest = calculateReceiptDigest(finalReceipt);
    writeJson(root, finalPath, finalReceipt);
    const candidate = { version, releaseVersion: version, againstVersion: '0.8.0', sourceCommit, candidateId, status: 'final-green', cutoverDigest, sourceTreeDigest: sourceTree,
      candidateInputs: { candidateId, againstVersion: '0.8.0', cutoverDigest }, receipts: { ...grants, finalReceipt: { receiptDigest: finalReceipt.receiptDigest } } };
    candidate.manifestDigest = sha256OfCanonicalJson(candidate);
    writeJson(root, manifestPath, candidate);
    const rawDescriptor = (path) => ({ path, sha256: createHash('sha256').update(readFileSync(resolve(root, path))).digest('hex'), sizeBytes: readFileSync(resolve(root, path)).length });
    writeJson(root, rawPath, createFormalGateReceipt({ gateName: 'candidate-final-raw-readback', commit: sourceCommit, command: { argv: ['fixture', 'final-raw'] }, exitCode: 0, sourceBinding: { commit: sourceCommit, releaseVersion: version, candidateId, sourceTreeDigest: sourceTree, sourceRoot: 'D:/original-source', outputRoot: 'temp/b', deliveryRoot: `temp/b/dist/candidates/${version}/${candidateId}/sdk/modules/ofstd`, finalManifest: rawDescriptor(manifestPath), finalReceipt: rawDescriptor(finalPath) } }));
    freshReceipt.candidateBinding = { candidateId, sourceCommit, outputRoot: 'temp/b', deliveryRoot: `temp/b/dist/candidates/${version}/${candidateId}/sdk/modules/ofstd`, artifactRoot: `temp/b/dist/candidates/${version}/${candidateId}/_artifacts` };
    freshReceipt.packageArtifacts = artifactEntries.filter((item) => item.path.startsWith('dist/_artifacts/')).map((item) => ({ path: item.path.slice('dist/_artifacts/'.length), sha256: item.sha256, sizeBytes: item.sizeBytes }));
    freshReceipt.deliveryFiles = artifactEntries.filter((item) => item.path.startsWith('dist/sdk/modules/ofstd/')).map((item) => ({ path: item.path.slice('dist/sdk/modules/ofstd/'.length), sha256: item.sha256, bytes: item.sizeBytes }));
    freshReceipt.packageArtifacts.sort((left, right) => left.path.localeCompare(right.path));
    freshReceipt.deliveryFiles.sort((left, right) => left.path.localeCompare(right.path));
    freshReceipt.packageArtifactDigest = sha256OfCanonicalJson(freshReceipt.packageArtifacts);
    freshReceipt.deliveryArtifactDigest = sha256OfCanonicalJson(freshReceipt.deliveryFiles);
    freshReceipt.receiptDigest = calculateReceiptDigest(freshReceipt);
    writeJson(root, freshPath, freshReceipt);
    candidateArchive = { mode: 'release', candidateId, outputRoot: '.', sourceOutputRoot: 'temp/b', inputs: Object.fromEntries(Object.entries({ candidateManifest: manifestPath, finalReceipt: finalPath, finalRawReceipt: rawPath, sdkReceipt: `${prefix}/formal-gates/active-sdk/receipt.json`, freshReceipt: freshPath }).map(([key, path]) => { const { sizeBytes: _sizeBytes, ...descriptor } = rawDescriptor(path); return [key, descriptor]; })) };
    for (const [index, path] of V2_ARCHIVE_DOCUMENTS.entries()) {
      if (V2_ARCHIVE_PLANS.includes(path)) writeText(root, path, 'fixture plan\n');
      const beforeHash = `sha256:${createHash('sha256').update('source fixture document\n').digest('hex')}`;
      const afterHash = `sha256:${rawDescriptor(path).sha256}`;
      const opId = `docop_fixture_${index}`;
      writeJson(root, `.openfsn/aiaudit/doc-ops/${opId}.json`, { opId, operation: 'doc.update.apply', phase: 'apply', file: path, beforeHash, afterHash, previewHash: afterHash,
        sessionId: 'fixture-session', command: { sessionId: 'fixture-session', phase: 'apply' }, engineSnapshot: { engineVersion: 'fixture' } });
    }
  }
  runGit(root, ['add', '-A']);
  let nonRegularBlob = null;
  if (nonRegularRequiredPath) {
    // WHY：Windows 无 symlink 权限时仍用 Git 120000 mode 构造真实 F tree 负例。
    runGit(root, ['config', 'core.symlinks', 'false']);
    writeText(root, nonRegularRequiredPath, 'external-target.txt\n');
    nonRegularBlob = runGit(root, ['hash-object', '-w', nonRegularRequiredPath]);
    runGit(root, ['update-index', '--add', '--cacheinfo', `120000,${nonRegularBlob},${nonRegularRequiredPath}`]);
  }
  const indexTree = runGit(root, ['write-tree']);
  const archiveReceipt = {
    receiptType: 'archive-receipt',
    status: 'GO',
    version,
    sourceCommit,
    archiveTree: treeDigestAtCommit(root, indexTree, [archiveReceiptPath(version)]),
    releaseBinding,
    requiredArchiveDigest: requiredArchiveDigestAtCommit(root, indexTree, version),
    sdkReceiptDigest: candidateLayout ? calculateReceiptDigest(auditReport.gates.find((gate) => gate.name === 'active-sdk').receipt) : sdkReceipt.receiptDigest,
    freshReceiptDigest: freshReceipt.receiptDigest,
    ...(candidateArchive ? { candidateArchive } : {}),
  };
  archiveReceipt.receiptDigest = calculateReceiptDigest(archiveReceipt);
  writeJson(root, archiveReceiptPath(version), archiveReceipt);
  runGit(root, ['add', '-A']);
  if (nonRegularBlob) runGit(root, ['update-index', '--add', '--cacheinfo', `120000,${nonRegularBlob},${nonRegularRequiredPath}`]);
  runGit(root, ['commit', '-qm', 'archive']);
  const archiveCommit = runGit(root, ['rev-parse', 'HEAD']);
  if (dirtyAfterArchive) writeFileSync(resolve(root, 'docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md'), 'dirty\n', 'utf8');
  return {
    root,
    sourceCommit,
    archiveCommit,
    manifest,
    configuration,
    receipt,
    releaseBinding,
    anchorPath,
    layout,
    version,
    cleanup() {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

function verifyFixture(options = {}, callOptions = {}) {
  const fixture = createFixture(options);
  try {
    return { fixture, result: verifyFinalReleaseBinding({ version, rootDir: fixture.root, ...callOptions }) };
  } catch (error) {
    fixture.cleanup();
    throw error;
  }
}

test('真实 Git archive-only checkout 允许 GO', () => {
  const { fixture, result } = verifyFixture();
  try {
    assert.equal(result.status, 'GO', result.reasons.join('\n'));
    assert.deepEqual(result.reasons, []);
  } finally {
    fixture.cleanup();
  }
});

test('v2 归档沿原 verifier 使用 F 内 candidate 布局读取制品', () => {
  const fixture = createFixture({ candidateLayout: true });
  try {
    const result = verifyFinalReleaseBinding({ version: fixture.version, rootDir: fixture.root });
    assert.equal(result.status, 'GO', result.reasons.join('\n'));
  } finally {
    fixture.cleanup();
  }
});

test('v2 归档拒绝原件、其他 profile、CI raw、源字节和官方 doc-op 退化', () => {
  const cases = [
    ['sdk', /sdkReceipt 原始字节摘要/], ['fresh', /freshReceipt 原始字节摘要/],
    ['crypto', /FINAL artifact 原始字节不一致/], ['raw', /raw 字节被更改/],
    ['missing-raw', /ENOENT/], ['source', /与 source S 原字节不一致/],
    ['docop', /before\/after 链/], ['target', /官方 doc-op 目标/], ['tree', /sourceTreeDigest/],
  ];
  for (const [kind, expected] of cases) {
    const fixture = createFixture({ candidateLayout: true });
    try {
      const prefix = `reports/release/${fixture.version}`;
      const changeJson = (path, change) => { const value = JSON.parse(readFileSync(resolve(fixture.root, path), 'utf8')); change(value); writeJson(fixture.root, path, value); };
      if (kind === 'sdk' || kind === 'fresh') changeJson(`${prefix}/${kind === 'sdk' ? 'formal-gates/active-sdk/receipt.json' : 'ofstd-fresh-offline-consumers-receipt.json'}`, (value) => { value.status = 'NO-GO'; });
      if (kind === 'crypto') writeText(fixture.root, resolve(fixture.layout.paths.sdk, 'modules/crypto/probe.txt'), '篡改\n');
      if (kind === 'raw') writeText(fixture.root, 'temp/b/reports/ci/fixture/stdout.raw', '篡改\n');
      if (kind === 'missing-raw') unlinkSync(resolve(fixture.root, 'temp/b/reports/ci/fixture/stdout.raw'));
      if (kind === 'source') writeText(fixture.root, 'src/source.mjs', '篡改\n');
      if (kind === 'docop' || kind === 'target') changeJson('.openfsn/aiaudit/doc-ops/docop_fixture_0.json', (value) => { if (kind === 'docop') value.beforeHash = `sha256:${'0'.repeat(64)}`; else value.file = 'docs/other.md'; });
      if (kind === 'tree') {
        changeJson(`${prefix}/candidate-manifest.json`, (value) => { value.sourceTreeDigest = '0'.repeat(64); delete value.manifestDigest; value.manifestDigest = sha256OfCanonicalJson(value); });
        changeJson(archiveReceiptPath(fixture.version), (value) => {
          value.candidateArchive.inputs.candidateManifest.sha256 = createHash('sha256').update(readFileSync(resolve(fixture.root, `${prefix}/candidate-manifest.json`))).digest('hex');
          value.receiptDigest = calculateReceiptDigest(value);
        });
      }
      const result = verifyFinalReleaseBinding({ version: fixture.version, rootDir: fixture.root });
      assert.equal(result.status, 'NO-GO', kind);
      assert.match(result.reasons.join('\n'), expected, kind);
    } finally { fixture.cleanup(); }
  }
});

test('调用方伪造 source、HEAD、dirty、diff 参数不会绕过真实验证', () => {
  const { fixture, result } = verifyFixture({}, {
    sourceCommit: '3'.repeat(40),
    archiveCommit: '4'.repeat(40),
    worktreeStatus: '',
    archiveDiff: requiredArchivePaths(),
    sourceIsAncestor: true,
    archivePathPrefixes: [''],
    requiredArchivePaths: [],
  });
  try {
    assert.equal(result.status, 'GO', result.reasons.join('\n'));
    assert.equal(result.sourceCommit, fixture.sourceCommit);
    assert.equal(result.archiveCommit, fixture.archiveCommit);
  } finally {
    fixture.cleanup();
  }
});

test('archive diff 含源码或 release input 变更时必须 NO-GO', () => {
  for (const options of [
    { forbiddenArchivePath: 'scripts/release/build-manifest.mjs' },
    { sourceInputChange: true },
    { forbiddenArchivePath: `reports/release/0.8.0/old.json` },
    { forbiddenArchivePath: 'docs/root/unrelated.md' },
  ]) {
    const { fixture, result } = verifyFixture(options);
    try {
      assert.equal(result.status, 'NO-GO');
      assert.match(result.reasons.join('\n'), /白名单|源码|禁止状态|archive/i);
    } finally {
      fixture.cleanup();
    }
  }
});

test('archive diff 删除 required 文件时必须 NO-GO', () => {
  const deleted = `reports/release/${version}/audit_report.json`;
  const { fixture, result } = verifyFixture({ sourceRequiredPath: deleted, removeRequiredPath: deleted });
  try {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /D|删除|required|缺少/i);
  } finally {
    fixture.cleanup();
  }
});

test('archive diff 缺少明确 required index 时必须 NO-GO', () => {
  for (const path of [
    'docs/development/README.md',
    'docs/root/log/0000-index-log.md',
    'docs/root/progress/0000-index-progress.md',
  ]) {
    const { fixture, result } = verifyFixture({ removeRequiredPath: path });
    try {
      assert.equal(result.status, 'NO-GO');
      assert.match(result.reasons.join('\n'), /required archive|required|缺少/i);
    } finally {
      fixture.cleanup();
    }
  }
});

test('任一 gate receipt source commit 与 S 不同必须 NO-GO', () => {
  const { fixture, result } = verifyFixture({ receiptCommit: '3'.repeat(40) });
  try {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /receipt|source|commit|绑定/i);
  } finally {
    fixture.cleanup();
  }
});

test('receipt digest 与磁盘 manifest 不匹配必须 NO-GO', () => {
  const { fixture, result } = verifyFixture({ receiptDigestMutation: true });
  try {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /digest|摘要|manifest/i);
  } finally {
    fixture.cleanup();
  }
});

test('F checkout dirty 必须 NO-GO', () => {
  const { fixture, result } = verifyFixture({ dirtyAfterArchive: true });
  try {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /clean|dirty|未提交/i);
  } finally {
    fixture.cleanup();
  }
});

test('archive F required path 的 Git symlink mode 必须 NO-GO', () => {
  const { fixture, result } = verifyFixture({ nonRegularRequiredPath: 'docs/development/README.md' });
  try {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /symlink|junction|普通文件|mode|非普通/i);
  } finally {
    fixture.cleanup();
  }
});

test('audit failed 或存在 blockingItems 必须 NO-GO', () => {
  const { fixture, result } = verifyFixture({ failedGate: true });
  try {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /audit|blocking|gate|failed/i);
  } finally {
    fixture.cleanup();
  }
});

test('audit 缺失 required gate 必须 NO-GO', () => {
  const { fixture, result } = verifyFixture({ gateNames: REQUIRED_OFSTD_RELEASE_GATE_NAMES.slice(1) });
  try {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /required gate|集合|missing|缺失/i);
  } finally {
    fixture.cleanup();
  }
});

test('audit 重复 gate 必须 NO-GO', () => {
  const { fixture, result } = verifyFixture({ gateNames: [...REQUIRED_OFSTD_RELEASE_GATE_NAMES, 'schema'] });
  try {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /重复|duplicate|集合/i);
  } finally {
    fixture.cleanup();
  }
});

test('audit schema 非法必须 NO-GO', () => {
  const { fixture, result } = verifyFixture({ schemaInvalid: true });
  try {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /schema|无效|additional/i);
  } finally {
    fixture.cleanup();
  }
});

test('final verifier 严格校验 artifact manifest 必填 artifacts/sbom', () => {
  for (const options of [{ manifestSchemaMissing: true }, { manifestSbomMissing: true }]) {
    const { fixture, result } = verifyFixture(options);
    try {
      assert.equal(result.status, 'NO-GO');
      assert.match(result.reasons.join('\n'), /artifact manifest schema|schema|artifacts|sbom/i);
    } finally {
      fixture.cleanup();
    }
  }
});

test('final verifier 不得把 artifacts:[] 当作有效 release 证据', () => {
  const fixture = createFixture();
  try {
    const manifestPath = resolve(fixture.root, `reports/release/${version}/artifact_manifest.json`);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.artifacts = [];
    writeJson(fixture.root, `reports/release/${version}/artifact_manifest.json`, manifest);
    runGit(fixture.root, ['add', '.']);
    runGit(fixture.root, ['commit', '-qm', 'empty-artifacts']);
    const result = verifyFinalReleaseBinding({ version, rootDir: fixture.root });
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /artifact|产物|digest|摘要/i);
  } finally {
    fixture.cleanup();
  }
});

test('source declaration anchor 不存在于 S 必须 NO-GO', () => {
  const { fixture, result } = verifyFixture({ anchorMissing: true });
  try {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /anchor|source declaration|S|git show|source tree/i);
  } finally {
    fixture.cleanup();
  }
});

test('source declaration anchor 在 F 被篡改必须 NO-GO', () => {
  const { fixture, result } = verifyFixture({ anchorTamper: true });
  try {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /anchor|source declaration|digest|archive/i);
  } finally {
    fixture.cleanup();
  }
});

test('F 证据 session 与 S anchor 不一致必须 NO-GO', () => {
  for (const options of [{ anchorSessionMutation: true }, { buildReceiptSessionMutation: true }]) {
    const { fixture, result } = verifyFixture(options);
    try {
      assert.equal(result.status, 'NO-GO');
      assert.match(result.reasons.join('\n'), /session|anchor|binding|绑定/i);
    } finally {
      fixture.cleanup();
    }
  }
});

test('F manifest source tree 与 S anchor 不一致必须 NO-GO', () => {
  const { fixture, result } = verifyFixture({ sourceTreeMutation: true });
  try {
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /source tree|anchor|digest|绑定/i);
  } finally {
    fixture.cleanup();
  }
});

test('sourceTreeDigestAtCommit 的 git ls-tree 失败必须 fail-closed', () => {
  const fixture = createFixture();
  try {
    const manifestPath = resolve(fixture.root, `reports/release/${version}/artifact_manifest.json`);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.gitCommit = 'f'.repeat(40);
    writeJson(fixture.root, `reports/release/${version}/artifact_manifest.json`, manifest);
    runGit(fixture.root, ['add', '.']);
    runGit(fixture.root, ['commit', '-qm', 'invalid-source-tree']);
    const result = verifyFinalReleaseBinding({ version, rootDir: fixture.root });
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /ls-tree|sourceTree|source tree/i);
  } finally {
    fixture.cleanup();
  }
});

test('sourceTreeDigestAtCommit 完整读取超过 1 MiB 的 Git tree 输出', () => {
  const fixture = createFixture();
  try {
    const bulkDirectory = resolve(fixture.root, 'large-tree');
    mkdirSync(bulkDirectory, { recursive: true });
    for (let index = 0; index < 18_000; index += 1) {
      const name = `${String(index).padStart(5, '0')}.txt`;
      writeFileSync(resolve(bulkDirectory, name), 'x\n', 'utf8');
    }
    writeText(fixture.root, 'zz-source-tree-tail.marker', 'before\n');
    runGit(fixture.root, ['add', 'large-tree']);
    runGit(fixture.root, ['add', 'zz-source-tree-tail.marker']);
    runGit(fixture.root, ['commit', '-qm', '大源码树夹具']);
    const commit = runGit(fixture.root, ['rev-parse', 'HEAD']);
    const listing = gitTreeEntries(fixture.root, commit);
    assert.ok(listing.byteLength > 1024 * 1024, `Git tree 输出须超过 1 MiB，实际字节=${listing.byteLength}`);
    assert.match(listing.entries.at(-1), /\tzz-source-tree-tail\.marker$/);
    const expected = sourceTreeDigest(fixture.root, commit, fixture.anchorPath);
    assert.equal(
      sourceTreeDigestAtCommit(fixture.root, commit, fixture.anchorPath),
      expected,
      '完整 tree 尾部也必须参与摘要；anchor 的排除继续由既有小树用例覆盖',
    );
  } finally {
    fixture.cleanup();
  }
});

test('final verifier 复用 OFSTD artifact semantic owner 并拒绝缺失或篡改产物', () => {
  for (const options of [{ missingArtifact: true }, { tamperedArtifact: true }]) {
    const { fixture, result } = verifyFixture(options);
    try {
      assert.equal(result.status, 'NO-GO');
      assert.match(result.reasons.join('\n'), /artifact|产物|sha256|不存在|读取/i);
    } finally {
      fixture.cleanup();
    }
  }
});

test('version path helpers 严格拒绝路径穿越输入', () => {
  assert.throws(() => sourceDeclarationAnchorPath('../1.0.0'), /semver|版本/i);
  assert.throws(() => bindingRequiredArchivePaths('../1.0.0'), /semver|版本/i);
  assert.throws(() => resolveBaselineExtractionRequest(['../1.0.0']), /semver|版本/i);
  assert.throws(() => parseReleaseVersion(['--release-version', '../1.0.0']), /semver|版本/i);
  assert.equal(verifyFinalReleaseBinding({ version: '../1.0.0', rootDir: tempRoot }).status, 'NO-GO');
});

test('manifest 零 commit 必须 NO-GO', () => {
  const fixture = createFixture();
  try {
    const manifestPath = resolve(fixture.root, `reports/release/${version}/artifact_manifest.json`);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.gitCommit = '0'.repeat(40);
    writeJson(fixture.root, `reports/release/${version}/artifact_manifest.json`, manifest);
    runGit(fixture.root, ['add', '.']);
    runGit(fixture.root, ['commit', '-qm', 'invalid-source']);
    const result = verifyFinalReleaseBinding({ version, rootDir: fixture.root });
    assert.equal(result.status, 'NO-GO');
    assert.match(result.reasons.join('\n'), /commit|零|source/i);
  } finally {
    fixture.cleanup();
  }
});

test('serialized receipt 保持 audit schema 兼容且不新增 sourceCommit', () => {
  const fixture = createFixture();
  try {
    assert.equal(Object.hasOwn(fixture.receipt, 'sourceCommit'), false);
    const audit = JSON.parse(readFileSync(resolve(fixture.root, `reports/release/${version}/audit_report.json`), 'utf8'));
    const manifest = JSON.parse(readFileSync(resolve(fixture.root, `reports/release/${version}/artifact_manifest.json`), 'utf8'));
    assert.deepEqual(validateAgainstSchema(audit, loadSchema('ofsl/schema/audit-report.v1.schema.json')), []);
    assert.deepEqual(validateAgainstSchema(manifest, loadSchema('ofsl/schema/artifact-manifest.v1.schema.json')), []);
    assert.deepEqual(releaseBindingAtRoot(version, { rootDir: fixture.root, commit: fixture.sourceCommit }), fixture.releaseBinding);
    assert.equal(releaseReceiptMatches(fixture.receipt, fixture.receipt), true);
    assert.equal(releaseReceiptMatches({ ...fixture.receipt, sourceCommit: fixture.sourceCommit }, fixture.receipt), false);
  } finally {
    fixture.cleanup();
  }
});
