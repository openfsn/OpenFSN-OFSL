import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import test from 'node:test';
import { createCiIdentityCapture } from '../../scripts/ci/ofsl-ci-identity.mjs';
import { ciExecutionReference, readCiExecutionCoverage } from '../../scripts/ci/ofsl-ci-evidence.mjs';
import { ciStagesForLayout, recordValidatedCiBuildProfiles, runOfslCiExecution } from '../../scripts/ci/ofsl-ci.mjs';
import * as gates from '../../scripts/release/lib/candidate-release-gates.mjs';
import { resolveReleaseGateRequest } from '../../scripts/release/release-gate.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const marker = 'OPENFSN_VALIDATED_BUILD_PROFILES';
const parent = resolve('temp/p42-ci-reuse-environment-fix-20261019');
if (!existsSync(parent)) {
  mkdirSync(parent, { recursive: true });
  writeFileSync(resolve(parent, 'README.md'), '本目录归 Plan0042 CI 环境回归所有，夹具子目录在测试结束清理。\n');
}
assert.equal(lstatSync(parent).isSymbolicLink(), false);
const layout = resolveOfslOutputLayout({ sourceRoot: process.cwd(), mode: 'release', candidateId: 'environment-regression' });
const requiredStages = ciStagesForLayout({ profile: 'full', layout })
  .map((stage) => typeof stage === 'string' ? stage : stage.name);
const coverage = { executionComplete: true, requiredStages, executedStages: requiredStages, verifiedReusedStages: [] };

function fixture(previous, run, extra = {}) {
  const root = mkdtempSync(resolve(parent, 'strict-'));
  try {
    writeFileSync(resolve(root, 'package.json'), '{"type":"module","scripts":{}}\n');
    writeFileSync(resolve(root, 'smoke.mjs'), 'console.log("CI 环境夹具实际执行成功");\n');
    const environment = { ...process.env, CI_ENVIRONMENT_REGRESSION: 'original' };
    for (const name of Object.keys(environment)) if (name.toUpperCase() === marker) delete environment[name];
    if (previous !== null) environment[marker] = previous;
    const stage = { name: 'environment-smoke', command: process.execPath, args: ['smoke.mjs'], cwd: root };
    const layout = { paths: { sourceRoot: root, outputBaseRoot: root, mode: 'development', candidateId: null } };
    const executionBinding = { sourceRoot: root, outputRoot: root, mode: 'development', candidateId: null };
    const capture = (env) => createCiIdentityCapture({ sourceRoot: root, profile: 'focused', stages: [stage], environment: env, layout });
    const result = runOfslCiExecution({ profile: 'focused', stages: [stage], cwd: root, env: environment, failFast: true }, {
      sourceRoot: root, evidenceParent: root, replayOutput: false, executionBinding, ...capture(environment), ...extra,
    });
    assert.equal(result.ok, true);
    const reference = ciExecutionReference({ sourceRoot: root, evidencePath: result.evidencePath });
    const read = (env) => readCiExecutionCoverage({ sourceRoot: root, reference, expectedBinding: executionBinding,
      requiredStages: [stage.name], currentStages: [{ ...stage, identity: capture(env).captureIdentity(stage, 'after') }] });
    if (!extra.executionScope) assert.equal(read(environment).executionComplete, true, '原 CI 环境必须通过原严格身份读取');
    run({ environment, read });
  } finally { rmSync(root, { recursive: true }); }
}

test('CI 登记 marker 后，未接回原上下文的严格读取真实拒绝', () => fixture(null, ({ environment, read }) => {
  recordValidatedCiBuildProfiles(coverage, environment);
  assert.equal(environment[marker], 'crypto,filesystem,logger,ofstd');
  assert.throws(() => read(environment), /environment.*身份漂移/u);
}));

test('候选编排必须在登记前捕获 CI 原环境，并只给 release 传递', () => {
  const source = readFileSync(new URL('../../scripts/build/build-all.mjs', import.meta.url), 'utf8');
  const runner = source.slice(source.indexOf('\nfunction runPlanStage('), source.indexOf('\nfunction runNodeStage('));
  assert.match(runner, /captureCandidateCiEnvironmentArgs\(/u);
  assert.ok(runner.indexOf('verifyOfslCiExecution(') < runner.indexOf('captureCandidateCiEnvironmentArgs('));
  assert.ok(runner.indexOf('captureCandidateCiEnvironmentArgs(') < runner.indexOf('recordValidatedCiBuildProfiles(ciExecution)'));
  assert.match(runner, /endsWith\(':check:release'\)/u);
});

for (const previous of [null, '', 'prior-profile']) {
  test(`CI 原 marker ${JSON.stringify(previous)} 精确恢复后通过原严格 reader，实际 reuse 授权仍保留`, () => fixture(previous, ({ environment, read }) => {
    const original = { ...environment };
    const args = gates.captureCandidateCiEnvironmentArgs(environment);
    const context = gates.parseCandidateCiEnvironmentArgs(args);
    recordValidatedCiBuildProfiles(coverage, environment);
    const registered = { ...environment };
    assert.throws(() => read(environment), /environment.*身份漂移/u);
    const restored = gates.restoreCandidateCiEnvironment(context, environment);
    assert.notEqual(restored, environment);
    assert.deepEqual(restored, original);
    assert.equal(read(restored).executionComplete, true);
    assert.deepEqual(environment, registered, '只恢复副本，不撤销 pack/release 实际 reuse 授权');
    const wrong = gates.parseCandidateCiEnvironmentArgs(gates.captureCandidateCiEnvironmentArgs({ [marker]: 'wrong-prior' }));
    assert.throws(() => read(gates.restoreCandidateCiEnvironment(wrong, environment)), /environment.*身份漂移/u);
    const drifted = { ...environment, CI_ENVIRONMENT_REGRESSION: 'changed' };
    assert.throws(() => read(gates.restoreCandidateCiEnvironment(context, drifted)), /environment.*身份漂移/u);
  }));
}

test('partial 原执行即使环境恢复正确仍由原正式 reader 拒绝', () => fixture(null, ({ environment, read }) => {
  const context = gates.parseCandidateCiEnvironmentArgs(gates.captureCandidateCiEnvironmentArgs(environment));
  recordValidatedCiBuildProfiles(coverage, environment);
  assert.throws(() => read(gates.restoreCandidateCiEnvironment(context, environment)), /partial/u);
}, { executionScope: { kind: 'affected-partial', fullRequiredStages: ['environment-smoke', 'other'] } }));

test('CLI 仅接受单个 marker 上下文，非 candidate 明确拒绝', () => {
  const argument = (value) => `--candidate-ci-build-profiles=${Buffer.from(JSON.stringify(value)).toString('base64url')}`;
  assert.equal(gates.parseCandidateCiEnvironmentArgs([]), null);
  for (const args of [
    ['--candidate-ci-build-profiles'], ['--candidate-ci-build-profiles=%%%'],
    [argument([]), argument([])], [argument(null)], [argument({ arbitrary: 'value' })],
    [argument([['PATH', 'unauthorized']])], [argument([[marker, 1]])],
    [argument([[marker, 'a'], [marker, 'b']])],
  ]) assert.throws(() => gates.parseCandidateCiEnvironmentArgs(args), /candidate CI/u);
  const args = gates.captureCandidateCiEnvironmentArgs({});
  assert.throws(() => resolveReleaseGateRequest(['2.0.0', '--module=crypto', '--delivery-root=temp/candidate-unused', ...args]), /只允许用于 candidate release/u);
  assert.throws(() => gates.restoreCandidateCiEnvironment({ buildProfileEntries: [], PATH: 'unauthorized' }, {}), /只允许恢复/u);
  const environment = { [marker]: 'registered', OpenFsn_Validated_Build_Profiles: 'mixed-current', unaffected: 'same' };
  const context = gates.parseCandidateCiEnvironmentArgs(gates.captureCandidateCiEnvironmentArgs({ OpenFsn_Validated_Build_Profiles: '' }));
  assert.deepEqual(gates.restoreCandidateCiEnvironment(context, environment), { OpenFsn_Validated_Build_Profiles: '', unaffected: 'same' });
  const before = { ...environment };
  assert.throws(() => recordValidatedCiBuildProfiles({ ...coverage, executionComplete: false }, environment), /CI/u);
  assert.deepEqual(environment, before, 'partial coverage 不得改变实际授权环境');
});

test('Windows 实际 process.env 保留混合大小写原键、空值及缺失状态', { skip: process.platform !== 'win32' }, () => {
  for (const previous of [null, '', 'prior-profile']) {
    const previousArgument = JSON.stringify(previous);
    const result = runReleaseProcess(process.execPath, ['tests/release/fixtures/candidate-ci-process-environment.mjs', previousArgument], {
      shell: false, encoding: 'utf8', windowsHide: true, timeout: 10000,
    });
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.deepEqual(output.entries, previous === null ? [] : [['OpenFsn_Validated_Build_Profiles', previous]]);
    assert.match(output.registered, /crypto/u);
  }
});
