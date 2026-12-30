import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const PLAN_SPECS = [
  ['0.1.0', '0024-ofstd-v0-1-0-foundation-ssot-plan.md', 'version-acceptance', 'acceptance-command'],
  ['0.2.0', '0025-ofstd-v0-2-0-numeric-math-binary-plan.md', 'version-acceptance', 'acceptance-command'],
  ['0.3.0', '0026-ofstd-v0-3-0-memory-buffer-text-encoding-plan.md', 'version-acceptance', 'release-receipt'],
  ['0.4.0', '0027-ofstd-v0-4-0-value-collections-json-plan.md', 'version-closeout', 'release-receipt'],
  ['0.5.0', '0028-ofstd-v0-5-0-time-random-plan.md', 'version-closeout', 'release-receipt'],
  ['0.6.0', '0029-ofstd-v0-6-0-atomic-synchronization-plan.md', 'version-closeout', 'release-receipt'],
  ['0.7.0', '0030-ofstd-v0-7-0-task-thread-plan.md', 'version-acceptance', 'release-receipt'],
];

const RFC_NAMES = [
  'RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md',
  'RFC-0014-ofstd-v0-2-numeric-math-binary-contract.md',
  'RFC-0015-resource-handle-owner-lifetime.md',
  'RFC-0016-ofstd-v0-4-value-collections-resource-contract.md',
  'RFC-0017-ofstd-v0-5-time-random-clock-provider.md',
  'RFC-0018-ofstd-v0-7-execution-callback-worker.md',
  'RFC-0019-freeze-node-php-java-python-sdk-targets.md',
];

export function buildPrerequisiteSnapshot(candidateCommit) {
  assert.match(candidateCommit, /^[0-9a-f]{40}$/, 'candidateCommit 必须为完整 Git commit');
  assertGitCommit(candidateCommit);
  const modulesRegistry = readJson('ofsl/registry/modules.json');
  const composition = modulesRegistry.sdkCompositions?.ofstd;
  assert.ok(composition, 'modules.json 缺少 sdkCompositions.ofstd');
  const units = composition.contractUnits ?? [];
  assert.ok(units.length > 0, 'OFSTD contractUnits 不能为空');

  const prerequisites = PLAN_SPECS.map(([version, fileName, acceptanceRecord, evidenceMode]) => (
    collectPlanPrerequisite(version, fileName, acceptanceRecord, evidenceMode, candidateCommit)
  ));
  const acceptedRfcs = RFC_NAMES.map((fileName) => collectAcceptedRfc(fileName, candidateCommit));
  const frozenInputGroups = buildFrozenInputGroups(units, modulesRegistry);
  const frozenPaths = Object.entries(frozenInputGroups)
    .filter(([name]) => name !== 'verificationHarness')
    .flatMap(([, entries]) => entries.map((entry) => entry.path));
  const evidencePaths = [
    ...PLAN_SPECS.map(([, fileName]) => `docs/_tooling/plan/${fileName}`),
    ...RFC_NAMES.map((fileName) => `docs/rfc/${fileName}`),
    ...prerequisites.flatMap((item) => item.commandEvidence?.files.map((file) => file.path) ?? []),
    ...prerequisites.flatMap((item) => item.releaseReceipt
      ? [item.releaseReceipt.auditPath, item.releaseReceipt.manifestPath]
      : []),
  ];
  assertNoCandidateDrift(candidateCommit, [...evidencePaths, ...frozenPaths]);

  return {
    schemaVersion: '1.0.0',
    candidate: {
      commit: candidateCommit,
      branch: 'main',
      contractUnits: units,
      activeSdkTargets: composition.sdkTargets ?? [],
      activeMatrix: {
        tier1: composition.matrix?.tier1 ?? [],
        tier2: composition.matrix?.tier2 ?? [],
        suites: composition.matrix?.suites ?? [],
      },
    },
    prerequisites,
    acceptedRfcs,
    frozenInputGroups,
  };
}

export function assertSnapshotCurrent(snapshot) {
  assert.equal(snapshot?.schemaVersion, '1.0.0');
  assertGitCommit(snapshot?.candidate?.commit);
  const archived = readArchivedSnapshot();
  assert.deepEqual(snapshot, archived, '前置状态或冻结输入已漂移；必须废弃旧证据并重新冻结候选');
}

function collectPlanPrerequisite(version, fileName, acceptanceRecord, evidenceMode, candidateCommit) {
  const path = `docs/_tooling/plan/${fileName}`;
  const source = readText(path);
  const { featureStates, stage, acceptance } = inspectPlanTerminalSource(source, path, acceptanceRecord);

  const planEvidenceCommit = gitOutput([
    'log', '-1', '--format=%H', '-S', `test/${acceptanceRecord}: pass:`, '--', path,
  ]);
  assertEvidenceCommit(planEvidenceCommit, candidateCommit, `${path} ${acceptanceRecord}`);

  const result = {
    version,
    path,
    sha256: hashFile(path),
    featureCount: featureStates.length,
    stage,
    acceptanceRecord,
    acceptanceSummary: acceptance.summary,
    planEvidenceCommit,
  };

  const reportRoot = `reports/release/${version}`;
  if (evidenceMode === 'release-receipt') {
    const auditPath = `${reportRoot}/audit_report.json`;
    const manifestPath = `${reportRoot}/artifact_manifest.json`;
    assert.ok(existsSync(resolve(repoRoot, auditPath)), `${version} 缺少强制 release audit receipt`);
    assert.ok(existsSync(resolve(repoRoot, manifestPath)), `${version} 缺少强制 release artifact manifest`);
    const audit = readJson(auditPath);
    const manifest = readJson(manifestPath);
    assert.equal(audit.status, 'passed', `${auditPath} 未通过`);
    assert.deepEqual(audit.blockingItems, [], `${auditPath} 存在 blockingItems`);
    assert.equal(manifest.version, version, `${manifestPath} 版本漂移`);
    assert.match(manifest.gitCommit, /^[0-9a-f]{40}$/, `${manifestPath} 缺少 commit binding`);
    assert.equal(
      audit.gates?.some((gate) => gate.name === 'release-commit-binding' && gate.status === 'passed'),
      true,
      `${auditPath} 缺少 release-commit-binding pass`,
    );
    result.releaseReceipt = {
      auditPath,
      auditSha256: hashFile(auditPath),
      manifestPath,
      manifestSha256: hashFile(manifestPath),
      gitCommit: manifest.gitCommit,
      artifactCount: manifest.artifacts?.length ?? 0,
    };
  } else {
    assert.equal(evidenceMode, 'acceptance-command', `${version} evidenceMode 无效`);
    assert.ok(acceptance.tests.length > 0, `${path} ${acceptanceRecord} 缺少真实命令入口`);
    result.commandEvidence = {
      source: 'terminal-acceptance-record',
      files: acceptance.tests.map((testPath) => ({ path: testPath, sha256: hashFile(testPath) })),
    };
  }
  return result;
}

export function inspectPlanTerminalSource(source, path, acceptanceRecord) {
  const featureStates = [...source.matchAll(/^- feature\/[^:]+:\s*([^:]+):/gm)].map((match) => match[1].trim());
  assert.ok(featureStates.length > 0, `${path} 缺少 feature`);
  assert.equal(featureStates.every((state) => state === 'done'), true, `${path} 仍有非 done feature`);
  const stage = readStage(source);
  assert.match(stage, /^(completed|closed)；/, `${path} 未处于 completed/closed`);
  const acceptance = readAcceptance(source, acceptanceRecord);
  assert.equal(acceptance.status, 'pass', `${path} ${acceptanceRecord} 未通过`);
  return { featureStates, stage, acceptance };
}

function collectAcceptedRfc(fileName, candidateCommit) {
  const path = `docs/rfc/${fileName}`;
  const source = readText(path);
  inspectAcceptedRfcSource(source, path);
  const acceptanceCommit = gitOutput([
    'log', '-1', '--format=%H', '-S', 'status: accepted', '--', path,
  ]);
  assertEvidenceCommit(acceptanceCommit, candidateCommit, `${path} accepted`);
  return { path, sha256: hashFile(path), status: 'accepted', acceptanceCommit };
}

export function inspectAcceptedRfcSource(source, path) {
  assert.match(source, /^status:\s*accepted\s*$/m, `${path} 未 accepted`);
}

function buildFrozenInputGroups(units, modulesRegistry) {
  const groups = {
    registry: ['ofsl/registry/modules.json', 'ofsl/registry/sdk-targets.json', 'ofsl/registry/errors.json'],
    dsl: units.map((unit) => `ofsl/dsl/modules/${unit}/${unit}.ofsl.ts`),
    ir: units.map((unit) => `ofsl/ir/${unit}/${unit}.ir.json`),
    idl: units.map((unit) => modulesRegistry.modules?.[unit]?.idl),
    cAbi: units.filter((unit) => unit !== 'foundation').map((unit) => `cpp/c_api/ofsn_${unit}.h`),
    capability: [
      'cpp/runtime/ofsn_abi.h',
      'cpp/runtime/ofsn_alloc.h',
      'cpp/runtime/ofsn_random.h',
      'cpp/runtime/ofsn_status.h',
      'cpp/runtime/ofsn_capabilities.inc',
      'cpp/runtime/ofsn_status_global_errors.inc',
    ],
    testConfig: discoverTestConfig(),
    verificationHarness: [
      'tests/ofstd/contracts/prerequisite-model.mjs',
      'tests/ofstd/contracts/freeze-prerequisites.mjs',
      'tests/ofstd/contracts/check-prerequisites.mjs',
      'tests/ofstd/contracts/prerequisite-model.test.mjs',
    ],
  };
  return Object.fromEntries(Object.entries(groups).map(([name, paths]) => [
    name,
    [...new Set(paths)].sort().map((path) => {
      assert.equal(typeof path, 'string', `${name} 包含无效路径`);
      return { path, sha256: hashFile(path) };
    }),
  ]));
}

function discoverTestConfig() {
  const root = resolve(repoRoot, 'tests/modules/ofstd');
  const entries = readdirSync(root, { withFileTypes: true });
  const manifests = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.matrix.manifest.json'))
    .map((entry) => `tests/modules/ofstd/${entry.name}`);
  const vectorsRoot = resolve(root, 'vectors');
  const vectors = readdirSync(vectorsRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => `tests/modules/ofstd/vectors/${entry.name}`);
  return [...manifests, ...vectors].sort();
}

function readStage(source) {
  const currentStatus = source.slice(source.indexOf('## currentStatus'));
  const stageSection = currentStatus.slice(currentStatus.indexOf('### stage'));
  return stageSection.split(/\r?\n/).find((line) => line.trim() && !line.startsWith('#') && !line.startsWith('>'))?.trim() ?? '';
}

function readAcceptance(source, recordId) {
  const matches = [...source.matchAll(
    new RegExp(`^- test/${escapeRegex(recordId)}:\\s*([^:]+):\\s*(.+)$`, 'gm'),
  )];
  assert.equal(matches.length, 1, `test/${recordId} 必须且只能出现一次`);
  const raw = matches[0][2].trim();
  const testsMatch = raw.match(/;\s*tests=([^;]+)(?:;|$)/);
  return {
    status: matches[0][1].trim(),
    summary: raw.split(/;\s*[a-zA-Z][a-zA-Z0-9_-]*=/, 1)[0].trim(),
    tests: testsMatch ? testsMatch[1].split(',').map((value) => value.trim()).filter(Boolean) : [],
  };
}

function hashFile(path) {
  const absolute = resolve(repoRoot, path);
  assert.ok(existsSync(absolute), `冻结输入不存在：${path}`);
  return createHash('sha256').update(readFileSync(absolute)).digest('hex');
}

let archivedSnapshotCache = null;

function readArchivedSnapshot() {
  if (archivedSnapshotCache) return archivedSnapshotCache;
  const path = 'tests/ofstd/contracts/prerequisite-freeze.json';
  const archiveCommit = gitOutput(['log', '-1', '--format=%H', '--', path]);
  assertGitCommit(archiveCommit);
  const result = spawnSync('git', ['show', `${archiveCommit}:${path}`], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
    shell: false,
  });
  assert.equal(result.status, 0, '无法读取已提交的前置冻结归档');
  archivedSnapshotCache = JSON.parse(result.stdout);
  return archivedSnapshotCache;
}

function readJson(path) {
  return JSON.parse(readText(path));
}

function readText(path) {
  return readFileSync(resolve(repoRoot, path), 'utf8');
}

function assertGitCommit(commit) {
  gitOutput(['rev-parse', '--verify', `${commit}^{commit}`]);
  const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', commit, 'HEAD'], { cwd: repoRoot, shell: false });
  assert.equal(ancestor.status, 0, `${commit} 不是当前 HEAD 的祖先`);
}

function assertNoCandidateDrift(commit, paths) {
  const result = spawnSync('git', ['diff', '--quiet', commit, '--', ...paths], { cwd: repoRoot, shell: false });
  assert.equal(result.status, 0, `冻结输入相对候选 commit ${commit} 已漂移`);
}

function assertEvidenceCommit(evidenceCommit, candidateCommit, label) {
  assert.match(evidenceCommit, /^[0-9a-f]{40}$/, `${label} 缺少 commit binding`);
  const result = spawnSync('git', ['merge-base', '--is-ancestor', evidenceCommit, candidateCommit], {
    cwd: repoRoot,
    shell: false,
  });
  assert.equal(result.status, 0, `${label} 的证据 commit 晚于候选 ${candidateCommit}`);
}

function gitOutput(args) {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, [result.stdout, result.stderr].filter(Boolean).join('\n'));
  return result.stdout.trim();
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function repoPath(path) {
  return relative(repoRoot, resolve(repoRoot, path)).replaceAll('\\', '/');
}
