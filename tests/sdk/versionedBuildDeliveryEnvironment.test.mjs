import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { ciExecutionBinding, ciNpmInvocation, runOfslCiExecution } from '../../scripts/ci/ofsl-ci.mjs';
import { ciExecutionReference, readCiExecutionCoverage } from '../../scripts/ci/ofsl-ci-evidence.mjs';
import { createCiIdentityCapture, normalizeCiBehaviorEnvironment } from '../../scripts/ci/ofsl-ci-identity.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { inspectBuiltVersion } from '../../scripts/sdk/versioned-delivery-build.mjs';
import { jsonBytes, regularFiles, sha256 } from '../../scripts/sdk/versioned-delivery-candidate.mjs';
import { runTar } from '../../scripts/sdk/versioned-delivery.mjs';
import { historicalSourceConfig, writeDeliveryAssets } from './support/versionedBuildDeliveryFixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const parent = resolve(repo, 'temp/from-build-ci-binding-1103');

test('本机构建读回使用原布局绑定并保留严格 CI 环境身份', (t) => {
  mkdirSync(parent, { recursive: true });
  assert.equal(lstatSync(resolve(repo, 'temp')).isSymbolicLink(), false);
  assert.equal(lstatSync(parent).isSymbolicLink(), false);
  if (!existsSync(resolve(parent, 'README.md'))) {
    writeFileSync(resolve(parent, 'README.md'), '本机构建 CI 布局绑定回归的隔离夹具。\n', { flag: 'wx' });
  }
  const owner = mkdtempSync(resolve(parent, 'environment-'));
  t.after(() => rmSync(owner, { recursive: true }));
  const put = (path, value) => {
    const target = resolve(owner, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, typeof value === 'object' && !Buffer.isBuffer(value) ? jsonBytes(value) : value);
  };
  const config = historicalSourceConfig(JSON.parse(readFileSync(resolve(repo, 'openfsn.package.json'))));
  config.version = '2.8.0';
  config.extensions['openfsn.ofsl'].options.profiles = ['logger'];
  config.extensions['openfsn.ofsl'].options.packages = {
    'support:runtime': { version: '2.8.0' }, 'support:consumer-kit': { version: '2.8.0' },
  };
  config.extensions['openfsn.ofsl'].options.native = {
    ...config.extensions['openfsn.ofsl'].options.native, libraryGroups: [],
  };
  put('openfsn.package.json', config);
  const registry = JSON.parse(readFileSync(resolve(repo, 'ofsl/registry/modules.json')));
  registry.modules = { logger: registry.modules.logger };
  registry.sdkCompositions = {};
  registry.activeProfiles = ['logger'];
  registry.familyValueBindings = [];
  put('ofsl/registry/modules.json', registry);
  put('ofsl/registry/sdk-targets.json', readFileSync(resolve(repo, 'ofsl/registry/sdk-targets.json')));
  put('package.json', { scripts: { 'fixture-ci': 'node fixture-ci.mjs' } });
  put('fixture-ci.mjs', 'console.log("真实夹具阶段通过");\n');

  const outputBaseRoot = resolve(owner, 'output');
  const layout = resolveOfslOutputLayout({ sourceRoot: owner, outputBaseRoot, mode: 'development', outputTarget: 'windows-x64' });
  const runRoot = layout.paths.runRoot;
  const profileRoot = resolve(runRoot, 'sdk/modules/logger');
  const archiveRoot = resolve(runRoot, '_artifacts');
  const names = ['@openfsn/ofsl-logger', '@openfsn/ofsl-runtime', '@openfsn/ofsl-consumer-kit'];
  for (const name of names) {
    const short = name.split('/')[1];
    const pkg = { name, version: '2.8.0', type: 'module', exports: { '.': './entry.js' },
      ...(name === names[0] ? { dependencies: { '@openfsn/ofsl-runtime': '2.8.0' } } : {}) };
    if (name !== names[0]) put(`packages/${short}/package.json`, pkg);
    put(`staging/${short}/package/package.json`, pkg);
    put(`staging/${short}/package/entry.js`, 'export const value = 42;\n');
    mkdirSync(archiveRoot, { recursive: true });
    const packageRoot = resolve(owner, `staging/${short}/package`);
    runTar(['-czf', resolve(archiveRoot, `${name.slice(1).replace('/', '-')}-2.8.0.tgz`),
      '-C', dirname(packageRoot), ...regularFiles(packageRoot).map((path) => `package/${path}`)], owner);
  }
  put(resolve(profileRoot, 'modules/logger/ts/entry.js'), 'export const value = 42;\n');
  const assets = writeDeliveryAssets(put, profileRoot, 'logger');
  put(resolve(profileRoot, 'consumer/consumer-manifest.json'), {
    packages: names.map((name) => ({ name, version: '2.8.0' })), nativeAssets: assets,
  });
  put(resolve(profileRoot, 'manifest.json'), {
    releaseVersion: '2.8.0', files: regularFiles(profileRoot).map((path) => {
      const bytes = readFileSync(resolve(profileRoot, path));
      return { path, bytes: bytes.length, sha256: sha256(bytes) };
    }),
  });

  const rawEnvironment = { ...process.env, CODEX_THREAD_ID: 'fixture-thread',
    UNKNOWN_BEHAVIOR: 'original', NODE_NO_WARNINGS: '0' };
  delete rawEnvironment.OPENFSN_OFSL_OUTPUT_LAYOUT;
  const npmCli = ciNpmInvocation().defaultArgsPrefix[0];
  const normalize = (environment) => normalizeCiBehaviorEnvironment({ sourceRoot: owner, environment, npmCli }).environment;
  const initialEnvironment = normalize(createOfslOutputLayoutEnvironment(layout, rawEnvironment));
  const stage = { name: 'fixture-ci', command: process.execPath, args: ['fixture-ci.mjs'], cwd: owner };
  const factory = (environment) => createCiIdentityCapture({ sourceRoot: owner, profile: 'full',
    stages: [stage], environment, layout });
  const binding = ciExecutionBinding(layout);
  assert.deepEqual(binding, { sourceRoot: owner, outputRoot: outputBaseRoot, mode: 'development',
    candidateId: null, outputTarget: 'windows-x64' });
  const recorded = runOfslCiExecution({ profile: 'full', stages: [stage], cwd: owner,
    env: initialEnvironment, failFast: true }, { sourceRoot: owner, evidenceParent: resolve(owner, 'temp'),
    ...factory(initialEnvironment), executionBinding: binding, replayOutput: false });
  assert.equal(recorded.ok, true);
  const args = ['--from-build', runRoot, '--ci-execution', recorded.evidencePath];
  let passedEnvironment;
  const verifyCi = ({ sourceRoot, evidencePath, environment }) => {
    passedEnvironment = environment;
    const identity = factory(normalize(environment)).captureIdentity(stage, 'after');
    return readCiExecutionCoverage({ sourceRoot, reference: ciExecutionReference({ sourceRoot, evidencePath }),
      requiredStages: [stage.name], expectedBinding: binding, currentStages: [{ ...stage, identity }] });
  };
  const inspect = (environment) => inspectBuiltVersion(args, { rootDir: owner, environment, verifyCi, validateProfile() {} });
  const result = inspect(rawEnvironment);
  assert.equal(result.coverage.executionComplete, true);
  assert.deepEqual(JSON.parse(passedEnvironment.OPENFSN_OFSL_OUTPUT_LAYOUT), {
    sourceRoot: owner, outputBaseRoot, mode: 'development', candidateId: null, outputTarget: 'windows-x64',
  });
  assert.equal(passedEnvironment.CODEX_THREAD_ID, 'fixture-thread');
  assert.equal(passedEnvironment.UNKNOWN_BEHAVIOR, 'original');
  assert.equal(passedEnvironment.NODE_NO_WARNINGS, '0');
  const originalBinding = JSON.parse(passedEnvironment.OPENFSN_OFSL_OUTPUT_LAYOUT);
  assert.equal(inspect({ ...rawEnvironment, OPENFSN_OFSL_OUTPUT_LAYOUT: passedEnvironment.OPENFSN_OFSL_OUTPUT_LAYOUT })
    .coverage.executionComplete, true);
  for (const change of [{ CODEX_THREAD_ID: 'other-thread' }, { UNKNOWN_BEHAVIOR: 'changed' },
    { NODE_NO_WARNINGS: '1' }, { EXTRA_UNKNOWN: 'added' }]) {
    assert.throws(() => inspect({ ...rawEnvironment, ...change }), /environment 身份漂移/u);
  }
  assert.throws(() => inspect({ ...rawEnvironment, OPENFSN_OFSL_OUTPUT_LAYOUT: '{' }), /输出布局绑定/u);
  for (const change of [{ outputBaseRoot: resolve(owner, 'other') }, { sourceRoot: resolve(owner, 'other') },
    { mode: 'release', candidateId: 'other' }, { outputTarget: 'linux-x64' }]) {
    const conflicting = { ...originalBinding, ...change };
    assert.throws(() => inspect({ ...rawEnvironment, OPENFSN_OFSL_OUTPUT_LAYOUT: JSON.stringify(conflicting) }), /绑定不一致/u);
  }
  assert.equal(existsSync(resolve(layout.paths.outputRoot, 'windows-x64/releases')), false);
});
