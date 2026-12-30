import test from 'node:test';
import assert from 'node:assert/strict';
import { isAbsolute, relative, resolve } from 'node:path';
import { captureCurrentOfslCiExecution, ciNpmInvocation, ciStagesForLayout,
  OFSL_FAST_STAGE_NAMES, OFSL_FULL_STAGES, resolveToolingPackOutputRoot } from '../../scripts/ci/ofsl-ci.mjs';
import { normalizeCiStage } from '@openfsn/codegen-kit/ci';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout,
  resolveOfslOutputLayoutBinding } from '../../scripts/lib/ofsl-output-layout.mjs';
import { normalizeCiBehaviorEnvironment } from '../../scripts/ci/ofsl-ci-identity.mjs';

const sourceRoot = resolve(import.meta.dirname, '../..');
const invocation = ciNpmInvocation();
const normalize = (stages) => stages.map((stage) => normalizeCiStage(stage, invocation));
const toolingPackOutputRoot = resolve(sourceRoot, 'temp/p42-formal-20261020/tooling-pack-fix/contract-output');
const environment = createOfslOutputLayoutEnvironment(resolveOfslOutputLayout({ sourceRoot,
  mode: 'release', candidateId: 'contract-source' }), { PRESERVED_CI_OPTION: 'unchanged' });

test('tooling 仅为最后的 pack 阶段指定真实 CLI 和专用 development 环境', () => {
  const original = ciStagesForLayout({ profile: 'tooling' });
  const isolated = ciStagesForLayout({ profile: 'tooling', environment, toolingPackOutputRoot });
  assert.equal(original.length, OFSL_FAST_STAGE_NAMES.length + 3);
  assert.equal(isolated.length, original.length);
  assert.deepEqual(isolated.slice(0, -1), original.slice(0, -1));
  const pack = normalize(isolated).at(-1);
  assert.equal(pack.name, 'pack:codegen-kit');
  assert.equal(pack.command, process.execPath);
  assert.deepEqual(pack.args, ['scripts/tooling/pack-codegen-kit.mjs', '--output-root', toolingPackOutputRoot]);
  assert.deepEqual(pack.env, createOfslOutputLayoutEnvironment(resolveOfslOutputLayout({
    sourceRoot, outputBaseRoot: toolingPackOutputRoot, mode: 'development' }), environment));
  assert.equal(pack.env.PRESERVED_CI_OPTION, 'unchanged');
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot, args: pack.args, environment: pack.env });
  assert.equal(layout.paths.mode, 'development');
  assert.equal(layout.paths.outputBaseRoot, toolingPackOutputRoot);
  assert.equal(pack.cwd, undefined);
  assert.equal(pack.timeoutMs, undefined);
  assert.equal(environment.PRESERVED_CI_OPTION, 'unchanged');
  assert.equal(JSON.parse(environment.OPENFSN_OFSL_OUTPUT_LAYOUT).mode, 'release');
});

test('tooling 使用调用者选定的 temp 输出根且重复构造身份不漂移', () => {
  const first = ciStagesForLayout({ profile: 'tooling', environment, toolingPackOutputRoot });
  const second = ciStagesForLayout({ profile: 'tooling', environment, toolingPackOutputRoot });
  assert.deepEqual(first, second);
  assert.ok(isAbsolute(first.at(-1).args.at(-1)));
  assert.ok(!relative(resolve(sourceRoot, 'temp'), first.at(-1).args.at(-1)).startsWith('..'));
  for (const invalid of [resolve(sourceRoot, 'temp'), resolve(sourceRoot, 'dist'), resolve(sourceRoot, '../outside')]) {
    assert.throws(() => ciStagesForLayout({ profile: 'tooling', environment, toolingPackOutputRoot: invalid }), /temp/u);
  }
});

test('fast 与 full 保持原定义且拒绝 tooling 专用参数', () => {
  const releaseLayout = { paths: { mode: 'release', candidateId: 'contract-test' } };
  for (const profile of ['fast', 'full']) {
    for (const layout of [undefined, releaseLayout]) {
      const original = ciStagesForLayout({ profile, layout });
      if (profile === 'fast') {
        assert.deepEqual(original.map((stage) => typeof stage === 'string' ? stage : stage.name), OFSL_FAST_STAGE_NAMES);
      } else {
        assert.deepEqual(original.slice(0, OFSL_FULL_STAGES.length), OFSL_FULL_STAGES);
        assert.equal(original.length, OFSL_FULL_STAGES.length + (layout ? 4 : 0));
      }
      assert.throws(() => ciStagesForLayout({ profile, layout, toolingPackOutputRoot }), /tooling/u);
    }
  }
});

test('默认 tooling 保持原 pack 入口且不引入阶段专用环境', () => {
  const stages = ciStagesForLayout({ profile: 'tooling', environment });
  assert.equal(stages.at(-1), 'pack:codegen-kit');
});

test('CLI 解析拒绝空值、重复参数和非 tooling profile', () => {
  const option = '--tooling-pack-output-root';
  for (const args of [[option], [`${option}=`], [option, ''],
    [option, toolingPackOutputRoot, `${option}=${toolingPackOutputRoot}`],
    [`${option}=${toolingPackOutputRoot}`, `${option}=${toolingPackOutputRoot}`],
    [option, toolingPackOutputRoot, option, toolingPackOutputRoot]]) {
    assert.throws(() => resolveToolingPackOutputRoot({ profile: 'tooling', args }), /无效或重复/u);
  }
  assert.equal(resolveToolingPackOutputRoot({ profile: 'tooling', args: [] }), undefined);
  assert.equal(resolveToolingPackOutputRoot({ profile: 'tooling', args: [option, toolingPackOutputRoot] }), toolingPackOutputRoot);
  assert.equal(resolveToolingPackOutputRoot({ profile: 'tooling', args: [`${option}=${toolingPackOutputRoot}`] }), toolingPackOutputRoot);
  for (const profile of ['fast', 'full']) {
    assert.throws(() => resolveToolingPackOutputRoot({ profile, args: [option, toolingPackOutputRoot] }), /tooling/u);
    assert.throws(() => captureCurrentOfslCiExecution({ profile, environment: {}, toolingPackOutputRoot }), /tooling/u);
  }
  assert.throws(() => resolveToolingPackOutputRoot({ profile: 'tooling', args: [option, toolingPackOutputRoot, '--affected'] }), /完整 tooling/u);
});

test('真实 current reader 用同一显式输出根重建 pack 命令和阶段环境', () => {
  const childEnvironment = normalizeCiBehaviorEnvironment({ sourceRoot, environment,
    npmCli: invocation.defaultArgsPrefix[0] }).environment;
  const definitions = ciStagesForLayout({ profile: 'tooling', environment: childEnvironment, toolingPackOutputRoot });
  const current = captureCurrentOfslCiExecution({ sourceRoot, profile: 'tooling', environment, toolingPackOutputRoot });
  assert.equal(current.currentStages.length, OFSL_FAST_STAGE_NAMES.length + 3);
  assert.deepEqual(current.requiredStages, definitions.map((stage) => typeof stage === 'string' ? stage : stage.name));
  const expected = definitions.at(-1);
  const actual = current.currentStages.at(-1);
  assert.equal(actual.name, expected.name);
  assert.equal(actual.command, expected.command);
  assert.deepEqual(actual.args, expected.args);
  assert.deepEqual(actual.env, expected.env);
  assert.equal(actual.cwd, sourceRoot);
});
