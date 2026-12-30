import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test, { before } from 'node:test';

import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { CANDIDATE_DIRTY_STATE_ENV } from '../../scripts/build/candidate-dirty-state.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { createCleanCandidateSource } from '../framework/cleanCandidateCliSource.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const fixtureRoot = resolve(repoRoot, 'temp', 'clean-candidate-audit', 'release-audit-layout');
const profiles = ['ofstd', 'crypto', 'filesystem', 'logger'];
let cleanSource;
let boundaryFixture;

function createFixture(profile) {
  mkdirSync(fixtureRoot, { recursive: true });
  const readmePath = resolve(fixtureRoot, 'README.md');
  if (!existsSync(readmePath)) {
    try {
      writeFileSync(readmePath, '本夹具复现 release audit 的 pack 复用布局传递；clean Source 不建立 node_modules 链接，CLI 由 Node 沿当前 OFSL workspace 自然解析依赖。\n', {
        encoding: 'utf8',
        flag: 'wx',
      });
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
  }

  if (!cleanSource) cleanSource = createCleanCandidateSource(
    resolve(fixtureRoot, `source-${process.pid}-${randomUUID()}`), { cli: true });
  const runId = `${profile}-${process.pid}-${randomUUID()}`;
  const runRoot = resolve(fixtureRoot, runId);
  const outputRoot = resolve(cleanSource.sourceRoot, 'temp', runId);
  mkdirSync(runRoot, { recursive: true });
  mkdirSync(outputRoot, { recursive: true });
  const candidateId = `ofsl-v2-${randomUUID()}`;
  const layout = resolveOfslOutputLayout({
    sourceRoot: cleanSource.sourceRoot,
    outputBaseRoot: outputRoot,
    mode: 'release',
    candidateId,
  });
  const statePath = resolve(outputRoot, 'reports/build/candidate-dirty-state.json');
  mkdirSync(resolve(statePath, '..'), { recursive: true });
  writeFileSync(statePath, `${JSON.stringify({ candidateId, sourceCommit: cleanSource.sourceCommit, sourceRoot: cleanSource.sourceRoot,
    outputBaseRoot: outputRoot, outputTarget: layout.paths.outputTarget, paths: [], passedStages: [] })}\n`);
  return { candidateId, layout, outputRoot, runRoot, statePath, sourceRoot: cleanSource.sourceRoot };
}

before(() => {
  // 副本必须使用自己的布局，不能继承 CI 主仓绑定。入口加载失败时整组报错，避免逐例重建源码。
  boundaryFixture = createFixture('node-modules-boundary');
  const { sourceRoot, layout, statePath } = boundaryFixture;
  const loaded = runReleaseProcess(process.execPath, ['--input-type=module', '--eval', [
    "import assert from 'node:assert/strict';",
    "import { buildAuditReport } from './scripts/release/build-audit-report.mjs';",
    "assert.equal(typeof buildAuditReport, 'function');",
  ].join('\n')], {
    cwd: sourceRoot,
    env: { ...createOfslOutputLayoutEnvironment(layout), [CANDIDATE_DIRTY_STATE_ENV]: statePath },
    timeout: 90_000,
    windowsHide: true,
  });
  assert.ifError(loaded.error);
  assert.equal(loaded.status, 0, `clean Source 无法加载审计入口：${loaded.stderr}`);
});

test('release audit clean Source 不创建 node_modules 或回指链接', () => {
  const fixture = boundaryFixture;
  const sourceNodeModules = resolve(fixture.sourceRoot, 'node_modules');
  const fixtureNodeModules = resolve(fixtureRoot, 'node_modules');
  assert.equal(lstatSync(sourceNodeModules, { throwIfNoEntry: false }), undefined, 'clean Source 不得创建 node_modules');
  assert.equal(lstatSync(fixtureNodeModules, { throwIfNoEntry: false }), undefined, '测试夹具根不得创建 node_modules');
  assert.equal(lstatSync(fixture.sourceRoot).isSymbolicLink(), false, 'clean Source 根不得链接到其他依赖目录');
});

function runAuditCli(profile, fixture, overrides = {}) {
  const { candidateId, layout, outputRoot, runRoot, statePath, sourceRoot } = fixture;
  const deliveryName = profile === 'ofstd' ? 'ofstd' : profile;
  const deliveryRoot = resolve(layout.paths.sdk, 'modules', deliveryName);
  const cliOutputRoot = overrides.outputRoot ?? outputRoot;
  const cliCandidateId = overrides.candidateId ?? candidateId;
  const env = createOfslOutputLayoutEnvironment(layout);
  env.OPENFSN_VALIDATED_BUILD_PROFILES = profile;
  const result = runReleaseProcess(process.execPath, [
    'scripts/release/build-audit-report.mjs',
    '2.0.0',
    '--module', profile,
    '--reuse-validated-build',
    '--delivery-root', deliveryRoot,
    '--output-root', cliOutputRoot,
    '--mode', 'release',
    '--candidate-id', cliCandidateId,
  ], {
    cwd: sourceRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      OPENFSN_OFSL_OUTPUT_LAYOUT: env.OPENFSN_OFSL_OUTPUT_LAYOUT,
      OPENFSN_VALIDATED_BUILD_PROFILES: env.OPENFSN_VALIDATED_BUILD_PROFILES,
      [CANDIDATE_DIRTY_STATE_ENV]: statePath,
    },
    maxBuffer: 1024 * 1024,
    timeout: 15000,
    windowsHide: true,
  });
  const logPath = resolve(runRoot, `${overrides.logSuffix ?? profile}.log`);
  writeFileSync(logPath, [
    `profile=${profile}`,
    `commandMetadata=${JSON.stringify({
      entry: 'scripts/release/build-audit-report.mjs',
      version: '2.0.0',
      module: profile,
      reuseValidatedBuild: true,
      deliveryRoot,
      outputRoot: cliOutputRoot,
      mode: 'release',
      candidateId: cliCandidateId,
    })}`,
    `status=${result.status}`,
    `signal=${result.signal ?? ''}`,
    `error=${result.error?.message ?? ''}`,
    'stdout:',
    result.stdout ?? '',
    'stderr:',
    result.stderr ?? '',
    '',
  ].join('\n'), { encoding: 'utf8', flag: 'wx' });
  return { logPath, result };
}

for (const profile of profiles) {
  test(`release audit 的 ${profile} pack 复用 guard 使用当前 candidate 输出布局`, () => {
    const fixture = createFixture(profile);
    assert.equal(fixture.layout.paths.sourceRoot, fixture.sourceRoot, '布局 SourceRoot 必须是本夹具的 clean Source');
    assert.equal(fixture.layout.paths.outputBaseRoot, fixture.outputRoot, '布局输出根必须是本夹具的显式非根目录');
    assert.notEqual(fixture.outputRoot, repoRoot, '布局输出根不得回落到 SourceRoot');

    const { logPath, result } = runAuditCli(profile, fixture);
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    const firstModule = profile === 'ofstd' ? 'foundation' : profile;
    const missingNativeRoot = resolve(fixture.layout.paths.libraries, 'native', firstModule);

    assert.equal(result.error, undefined, `CLI 子进程必须正常启动；日志：${logPath}`);
    assert.equal(result.status, 1, `CLI 应在 pack 输入 guard 失败；日志：${logPath}\n${output}`);
    assert.ok(
      output.includes(`pack 复用缺少已验证产物：${missingNativeRoot}`),
      `应由当前 candidate 的首个 Native 输入缺失触发 pack guard；日志：${logPath}\n${output}`,
    );
    assert.doesNotMatch(output, /outputBaseRoot.*(?:不一致|mismatch)/iu, `不得因布局绑定不一致提前失败；日志：${logPath}`);
  });
}

test('release audit 在 pack guard 前拒绝不匹配的 outputRoot', () => {
  const fixture = createFixture('wrong-output-root');
  const wrongOutputRoot = resolve(fixture.runRoot, 'wrong-output');
  const { logPath, result } = runAuditCli('crypto', fixture, {
    outputRoot: wrongOutputRoot,
    logSuffix: 'wrong-output-root',
  });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;

  assert.equal(result.error, undefined, `CLI 子进程必须正常启动；日志：${logPath}`);
  assert.equal(result.status, 1, `绑定的输出根不匹配时必须拒绝；日志：${logPath}\n${output}`);
  assert.match(output, /OFSL CLI outputBaseRoot 与输出布局绑定不一致/u, `应由官方布局 resolver 拒绝；日志：${logPath}`);
  assert.doesNotMatch(output, /pack 复用缺少已验证产物/u, `错误输出根不得进入 pack 输入 guard；日志：${logPath}`);
});

test('release audit 在 pack guard 前拒绝不匹配的 candidateId', () => {
  const fixture = createFixture('wrong-candidate-id');
  const { logPath, result } = runAuditCli('crypto', fixture, {
    candidateId: `ofsl-v2-${randomUUID()}`,
    logSuffix: 'wrong-candidate-id',
  });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;

  assert.equal(result.error, undefined, `CLI 子进程必须正常启动；日志：${logPath}`);
  assert.equal(result.status, 1, `绑定的 candidateId 不匹配时必须拒绝；日志：${logPath}\n${output}`);
  assert.match(output, /OFSL CLI candidateId 与输出布局绑定不一致/u, `应由官方布局 resolver 拒绝；日志：${logPath}`);
  assert.doesNotMatch(output, /pack 复用缺少已验证产物/u, `错误 candidateId 不得进入 pack 输入 guard；日志：${logPath}`);
});
