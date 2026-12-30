import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { compileFunction } from 'node:vm';
import { pathToFileURL } from 'node:url';
import test, { after } from 'node:test';
import { bindCandidateToolOwnerRoot } from '../../scripts/build/build-all.mjs';
import { commandGatesForModule } from '../../scripts/release/build-audit-report.mjs';
import { gitCommit } from '../../scripts/release/lib/release-utils.mjs';

import { CANDIDATE_DIRTY_STATE_ENV, recordCandidateStagePassed } from '../../scripts/build/candidate-dirty-state.mjs';
import { createOfslOutputLayoutEnvironment, OFSL_OUTPUT_LAYOUT_BINDING_ENV, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const tempRoot = resolve(repoRoot, 'temp');
mkdirSync(tempRoot, { recursive: true });
const owner = mkdtempSync(resolve(tempRoot, 'release-ci-stage-binding-'));
after(() => {
  const relation = relative(tempRoot, owner);
  assert.equal(isAbsolute(relation) || relation === '..' || relation.startsWith(`..${sep}`), false);
  rmSync(owner, { recursive: true, force: true });
});
const sourcePath = resolve(repoRoot, 'scripts/release/build-audit-report.mjs');
const source = readFileSync(sourcePath, 'utf8');
const imports = {};
for (const [, names, specifier] of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*'([^']+)'/gu)) {
  const namespace = await import(specifier.startsWith('node:') ? specifier : pathToFileURL(resolve(sourcePath, '..', specifier)).href);
  for (const entry of names.split(',').map((name) => name.trim()).filter(Boolean)) {
    const [original, local = original] = entry.split(/\s+as\s+/u);
    imports[local] = namespace[original];
  }
}
const functionBody = source.slice(source.indexOf('export function buildAuditReport('), source.indexOf('\nfunction main()'))
  .replace(/^export /u, '');
const coverageHelpers = source.slice(source.indexOf('function runCoverageGate('), source.indexOf('function runCommandGate('));
const artifactBoundary = new Error('已越过真实 candidate stage，停止于未运行的 artifact 层');
const parameters = { ...imports, commandGatesForModule,
  diffAgainst: () => ({ findings: [], firstRelease: true, againstVersion: 'none' }),
  buildManifest: () => { throw artifactBoundary; },
};
// 保留函数正文与真实 stage/dirty-state 边界，仅隔离本回归不验收的 baseline 和产物层。
const buildAuditReport = compileFunction(`${coverageHelpers}\nreturn (${functionBody});`, Object.keys(parameters))
  (...Object.values(parameters));

function withFixture(run) {
  mkdirSync(owner, { recursive: true });
  writeFileSync(resolve(owner, 'README.md'), '本目录仅为 release CI stage 衔接测试夹具与局部 RED/GREEN 日志；不构成正式 candidate、receipt 或 GO。\n');
  const outputRoot = mkdtempSync(resolve(owner, 'fixture-'));
  const previous = process.env[CANDIDATE_DIRTY_STATE_ENV];
  const previousLayout = process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  try {
    const candidateId = 'synthetic-ci-stage-binding';
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode: 'release', candidateId });
    const sourceCommit = gitCommit();
    assert.match(sourceCommit, /^[0-9a-f]{40}$/u);
    assert.notEqual(sourceCommit, '0'.repeat(40));
    const statePath = resolve(outputRoot, 'reports/build/candidate-dirty-state.json');
    mkdirSync(resolve(statePath, '..'), { recursive: true });
    const initial = { candidateId, sourceCommit, sourceRoot: repoRoot,
      outputBaseRoot: outputRoot, paths: [], passedStages: [] };
    const writeState = (value) => writeFileSync(statePath, `${JSON.stringify(value)}\n`);
    writeState(initial);
    process.env[CANDIDATE_DIRTY_STATE_ENV] = statePath;
    process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV] = createOfslOutputLayoutEnvironment(layout, {})[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
    const invoke = (moduleName, changes = {}) => buildAuditReport('2.0.0', {
      moduleName, quick: true, outputRoot, layout,
      deliveryRoot: resolve(layout.paths.sdk, 'modules', moduleName), candidateManifest: { candidateId }, ...changes,
    });
    run({ invoke, layout, initial, writeState, statePath });
  } finally {
    if (previous === undefined) delete process.env[CANDIDATE_DIRTY_STATE_ENV];
    else process.env[CANDIDATE_DIRTY_STATE_ENV] = previous;
    if (previousLayout === undefined) delete process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
    else process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV] = previousLayout;
    const relation = relative(owner, outputRoot);
    assert.equal(isAbsolute(relation) || relation === '..' || relation.startsWith(`..${sep}`), false);
    rmSync(outputRoot, { recursive: true, force: true });
  }
}

for (const moduleName of ['crypto', 'filesystem', 'logger']) {
  test(`${moduleName} release 只登记 full CI 后越过真实语义门禁`, () => withFixture(({ invoke, layout, statePath }) => {
    recordCandidateStagePassed({ rootDir: repoRoot, layout, stageName: 'ci' });
    assert.deepEqual(JSON.parse(readFileSync(statePath, 'utf8')).passedStages, ['ci']);
    assert.throws(() => invoke(moduleName), (error) => error === artifactBoundary);
  }));
}

test('缺失或失败 CI、错误 candidate 与 Source/Output 绑定仍由原边界拒绝', () => withFixture(({ invoke, layout, initial, writeState, statePath }) => {
  for (const passedStages of [[], ['ci:failed'], ['profile:filesystem:test:matrix:filesystem']]) {
    writeState({ ...initial, passedStages });
    assert.throws(() => invoke('filesystem'), /candidate stage 尚未通过：ci/u);
  }
  writeState(initial);
  recordCandidateStagePassed({ rootDir: repoRoot, layout, stageName: 'ci' });
  const before = readFileSync(statePath);
  assert.throws(() => invoke('filesystem', { candidateManifest: { candidateId: 'wrong-candidate' } }), /candidateId 与 manifest 不一致/u);
  assert.deepEqual(readFileSync(statePath), before);
  for (const key of ['sourceRoot', 'outputBaseRoot']) {
    writeState({ ...initial, passedStages: ['ci'], [key]: resolve(owner, 'wrong-root') });
    const invalidBefore = readFileSync(statePath);
    assert.throws(() => invoke('filesystem'), /sourceRoot\/outputBaseRoot\/candidateId/u);
    assert.deepEqual(readFileSync(statePath), invalidBefore);
  }
}));

test('candidate 必须从受管 temp/tools 绑定工具所有者根，不能误指向隔离 worktree', () => {
  const environment = {
    EMSDK: 'D:\\workspace\\OpenFSN-OFSL\\temp\\tools\\emsdk-6.0.1',
    EMCC: 'D:\\workspace\\OpenFSN-OFSL\\temp\\tools\\emsdk-6.0.1\\emcc-relocated.cmd',
    EMXX: 'D:\\workspace\\OpenFSN-OFSL\\temp\\tools\\emsdk-6.0.1\\emxx-relocated.cmd',
    OPENFSN_MANAGED_TOOLS_ROOT: 'D:\\workspace\\OpenFSN-OFSL\\temp\\tools',
    OPENFSN_SOURCE_REPO_ROOT: 'D:\\workspace\\OpenFSN-OFSL\\temp\\v2-final-candidates\\candidate',
    OPENFSN_TYPESCRIPT_ROOT: 'D:\\workspace\\OpenFSN-OFSL\\temp\\tools\\typescript-5.9.3',
    OPENFSN_TYPESCRIPT_TSC: 'D:\\workspace\\OpenFSN-OFSL\\temp\\tools\\typescript-5.9.3\\bin\\tsc',
    OPENFSN_TYPESCRIPT_TREE_SHA256: 'a'.repeat(64),
    OPENFSN_TYPESCRIPT_VERSION: '5.9.3',
  };
  assert.deepEqual(bindCandidateToolOwnerRoot(environment, { verifyPaths: false }), {
    managedToolsRoot: 'D:\\workspace\\OpenFSN-OFSL\\temp\\tools',
    sourceRepoRoot: 'D:\\workspace\\OpenFSN-OFSL',
  });
  assert.equal(environment.OPENFSN_SOURCE_REPO_ROOT, 'D:\\workspace\\OpenFSN-OFSL');
  assert.throws(
    () => bindCandidateToolOwnerRoot({ OPENFSN_MANAGED_TOOLS_ROOT: 'relative/temp/tools' }, { verifyPaths: false }),
    /absolute OPENFSN_MANAGED_TOOLS_ROOT/,
  );
  assert.throws(
    () => bindCandidateToolOwnerRoot({
      ...environment,
      OPENFSN_TYPESCRIPT_TSC: '',
    }, { verifyPaths: false }),
    /candidate managed tool env 缺失：OPENFSN_TYPESCRIPT_TSC/,
  );
});
