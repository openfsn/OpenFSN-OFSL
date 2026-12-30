import assert from 'node:assert/strict';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import test from 'node:test';
import * as ci from '../../scripts/ci/ofsl-ci.mjs';
import { buildCandidateStagePlan, buildModuleStagePlan } from '../../scripts/build/build-all.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { listReleaseEligibleModules } from '../../scripts/release/module-profiles.mjs';
import { buildProfileCommands, resolveProfiles } from '../../scripts/build/build-active-profiles.mjs';
import { sha256OfCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';
import { nativeBuildArgumentsFor } from '../../scripts/sdk/pack.mjs';
import { planNativeBuildTargets } from '../../scripts/native/build-module-native.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { getOfslNativeLibraryPlan } from '../../scripts/lib/ofsl-package-plan.mjs';
import { cleanGenerated } from '../../scripts/clean/clean-generated.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const nameOf = (stage) => typeof stage === 'string' ? stage : stage.name;
const layout = resolveOfslOutputLayout({ sourceRoot: process.cwd(), mode: 'release', candidateId: 'order-regression' }).paths;
const candidateStages = () => ci.ciStagesForLayout({ profile: 'full', layout: { ...layout, version: '2.0.0' } });
const parent = resolve('temp/p42-ci-reuse-environment-fix-20261019');
if (!existsSync(parent)) {
  mkdirSync(parent, { recursive: true });
  writeFileSync(resolve(parent, 'README.md'), '本目录保存 Plan0042 候选 CI 顺序回归的独占临时夹具；子目录在测试后清理。\n');
}
assert.equal(lstatSync(parent).isSymbolicLink(), false);

test('候选A/B浏览器授权证据各自绑定候选输出根且覆盖共享Source环境', () => {
  const sourceRoot = process.cwd();
  const sharedEvidenceRoot = resolve(sourceRoot, 'temp/shared-browser-authorization');
  const candidateRoots = [resolve(parent, 'browser-candidate-a'), resolve(parent, 'browser-candidate-b')];
  const evidenceRoots = candidateRoots.map((outputBaseRoot, index) => {
    const candidateLayout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, mode: 'release', candidateId: `browser-${index}` });
    const stages = ci.ciStagesForLayout({ profile: 'full', layout: candidateLayout, sourceRoot,
      environment: { OFSL_BROWSER_AUTHORIZATION_EVIDENCE_ROOT: sharedEvidenceRoot } });
    const browserStages = stages.filter((stage) => nameOf(stage) === 'test:browser-authorization-host');
    assert.equal(browserStages.length, 1);
    const evidenceRoot = browserStages[0].env.OFSL_BROWSER_AUTHORIZATION_EVIDENCE_ROOT;
    assert.equal(typeof evidenceRoot, 'string');
    assert.equal(relative(outputBaseRoot, evidenceRoot).split(sep).join('/'), 'temp/browser-authorization');
    assert.notEqual(evidenceRoot, sharedEvidenceRoot);
    return evidenceRoot;
  });
  assert.notEqual(evidenceRoots[0], evidenceRoots[1]);
});

test('候选full矩阵只测试现有产物且保持原180秒预算', () => {
  const stages = candidateStages();
  const names = stages.map(nameOf);
  for (const profile of ['filesystem', 'logger', 'database']) {
    const matches = stages.filter((stage) => nameOf(stage) === `test:matrix:${profile}`);
    assert.equal(matches.length, 1, `${profile}必须恰好测试一次`);
    assert.equal(matches[0].command, process.execPath);
    assert.equal(matches[0].requiredBuildProfile, profile);
    const expectedArgs = profile === 'database'
      ? ['tests/framework/matrix-runner.mjs', profile, '--adapter=cpp', '--adapter-deadline-ms=10000']
      : ['tests/framework/matrix-runner.mjs', profile];
    assert.deepEqual(matches[0].args, expectedArgs);
    assert.ok(names.indexOf(matches[0].name) < names.indexOf('test:migration-modules-post-cutover'));
    assert.deepEqual(buildModuleStagePlan({ version: layout.version, module: profile }).stages[0].nodeArgs,
      [...expectedArgs, '--build']);
  }
  const source = readFileSync(new URL('../../scripts/ci/ofsl-ci.mjs', import.meta.url), 'utf8');
  const full = source.slice(source.indexOf('\n  full: {'), source.indexOf('\nif (process.argv[1]'));
  assert.match(full, /defaultStageBudgetSeconds: 180,/u);
  assert.doesNotMatch(full, /'test:matrix:(?:filesystem|logger)':/u);
});

test('前置pack沿原矩阵构建入口生成private驱动及WASM输入receipt', () => {
  const root = mkdtempSync(resolve(parent, 'owners-'));
  try {
    const packagePlan = loadOfslPackagePlan();
    const packSource = readFileSync(new URL('../../scripts/sdk/pack.mjs', import.meta.url), 'utf8');
    const wasmSource = readFileSync(new URL('../../scripts/wasm/build-module-wasm.mjs', import.meta.url), 'utf8');
    const registry = loadModulesRegistry();
    for (const profile of ['filesystem', 'logger']) {
      const manifest = JSON.parse(readFileSync(new URL(`../modules/${profile}/matrix.manifest.json`, import.meta.url), 'utf8'));
      const composition = registry.sdkCompositions?.[profile];
      const units = composition ? [...composition.contractUnits] : [profile];
      const packageId = composition ? `composition:${profile}` : `unit:${profile}`;
      if (!composition) {
        assert.deepEqual(manifest.build, { wasm: 'scripts/wasm/build-module-wasm.mjs', native: 'scripts/native/build-module-native.mjs' });
      }
      assert.ok(packSource.includes('node scripts/wasm/build-module-wasm.mjs --module ${moduleName} ${layoutArgsText}'));
      assert.ok(packSource.includes('node scripts/native/build-module-native.mjs ${formatArguments([...nativeBuildArgumentsFor(library.units), ...layoutArgs])}'));
      assert.deepEqual(nativeBuildArgumentsFor([profile]), ['--module', profile]);
      for (const unit of units) {
        const generated = resolve(root, 'cpp_sdk', unit);
        mkdirSync(generated, { recursive: true });
        writeFileSync(resolve(generated, 'MatrixMain.cpp'), '// 本轮仅验证原构建target，不编译。\n');
      }
      const libraries = getOfslNativeLibraryPlan(packagePlan, [packageId]);
      const plannedTargets = planNativeBuildTargets({ moduleNames: units, libraries, generatedRoot: root });
      for (const unit of units) {
        assert.ok(plannedTargets.includes(`ofsl_${unit}_cpp_test`), `缺少目标 ofsl_${unit}_cpp_test`);
      }
    }
    assert.match(wasmSource, /writeWasmArtifactReceipt\((?:moduleName|binaryUnit), root, \{ generatedRoot: layout\.paths\.generated \}\)/u);
    assert.ok(packSource.indexOf('scripts/wasm/build-module-wasm.mjs') < packSource.indexOf('scripts/native/build-module-native.mjs'));
    assert.ok(packSource.indexOf('scripts/native/build-module-native.mjs') < packSource.indexOf('scripts/sdk/build-sdk.mjs'));
  } finally { rmSync(root, { recursive: true }); }
});

test('普通full及fast/tooling集合保持原状，post-cutover仍fresh且不承担build', () => {
  assert.deepEqual(ci.ciStagesForLayout({ profile: 'full', layout: { mode: 'development' } }), ci.OFSL_FULL_STAGES);
  assert.deepEqual(ci.ciStagesForLayout({ profile: 'full', layout: { mode: 'release' } }), ci.OFSL_FULL_STAGES);
  for (const profile of ['fast', 'tooling']) {
    assert.deepEqual(ci.ciStagesForLayout({ profile, layout }), ci.ciStagesForLayout({ profile, layout: { mode: 'development' } }));
  }
  const consumers = candidateStages().filter((stage) => stage.postCutoverScope);
  assert.deepEqual(consumers.map((stage) => stage.postCutoverScope), ['ofstd', 'modules']);
  for (const stage of consumers) {
    assert.equal(stage.fresh, true);
    assert.ok(stage.args.includes('--post-cutover-cases'));
    assert.equal(stage.args.includes('--build'), false);
  }
  const source = readFileSync(new URL('../modules/v2/run-modules-green.mjs', import.meta.url), 'utf8');
  assert.match(source, /const MAX_DURATION_MS = 120_000;/u);
});

test('候选先由原profile owner生产打包一次，再运行CI并保留各自交付与release校验', () => {
  const root = mkdtempSync(resolve(parent, 'plan-'));
  try {
    const eligibleProfiles = listReleaseEligibleModules().map((name) => (name === 'foundation' ? 'ofstd' : name));
    const config = JSON.parse(readFileSync(resolve('openfsn.package.json'), 'utf8'));
    config.version = '2.0.0';
    if (config?.extensions?.['openfsn.ofsl']?.options) {
      config.extensions['openfsn.ofsl'].options.profiles = eligibleProfiles;
    }
    writeFileSync(resolve(root, 'openfsn.package.json'), `${JSON.stringify(config)}\n`, { flag: 'wx' });
    cpSync(resolve('baseline'), resolve(root, 'baseline'), { recursive: true, filter: (path) => {
      assert.equal(lstatSync(path).isSymbolicLink(), false); return true;
    } });
    mkdirSync(resolve(root, 'ofsl/registry'), { recursive: true });
    const registry = { ...loadModulesRegistry(), activeProfiles: eligibleProfiles };
    writeFileSync(resolve(root, 'ofsl/registry/modules.json'), `${JSON.stringify(registry, null, 2)}\n`, { flag: 'wx' });
    const requiredProfiles = resolveProfiles(registry.activeProfiles, registry)
      .map(({ name, moduleNames }) => ({ profile: name, contractUnits: moduleNames }));
    const digest = 'a'.repeat(64);
    const sourceCommit = 'b'.repeat(40);
    const receiptCoverageDigestMap = { caseAllocation: digest, contract: digest, cutover: digest, modules: digest, ofstd: digest, final: null };
    const receipts = Object.fromEntries(['contractReceipt', 'cutoverReceipt', 'moduleReceipt', 'ofstdReceipt', 'cutoverReadyReceipt']
      .map((name) => [name, { path: `reports/migrations/v2/${name}.json`, receiptDigest: digest }]));
    const body = {
      version: '2.0.0', againstVersion: '0.8.0', status: 'cutover-applied', candidateId: layout.candidateId,
      sourceCommit, sourceTreeDigest: digest, cutoverDigest: digest, generationRunId: '依赖顺序单测',
      sourceDigestMap: { foundation: digest }, idlDigestMap: { foundation: digest },
      aggregateSourceDigest: sha256OfCanonicalJson({ foundation: digest }), aggregateIdlDigest: sha256OfCanonicalJson({ foundation: digest }),
      dirtyState: { boundToCommit: true, sourceCommit }, requiredProfiles, receiptCoverageDigestMap,
      receipts: { ...receipts, finalReceipt: null }, candidateInputs: { candidateId: layout.candidateId,
        postCutoverSourceTreeDigest: digest, cutoverDigest: digest, version: '2.0.0', againstVersion: '0.8.0',
        toolchain: {}, requiredProfiles, receiptCoverageDigestMap },
    };
    const candidateManifest = { ...body, manifestDigest: sha256OfCanonicalJson(body) };
    const plan = buildCandidateStagePlan({ version: '2.0.0', candidateManifest, outputRoot: root, sourceRoot: root, registry });
    const generatedFile = resolve(plan.outputLayout.paths.generated, 'generator-output.txt');
    const generatedBytes = Buffer.from('本轮模拟 emit:generator 的既有输出。\n');
    mkdirSync(plan.outputLayout.paths.generated, { recursive: true });
    writeFileSync(generatedFile, generatedBytes);
    assert.throws(() => cleanGenerated({ rootDir: root, sourceRoot: root, mode: 'release', candidateId: layout.candidateId }),
      /candidate 输出根必须全新且未消费；拒绝覆盖/u);
    assert.deepEqual(readFileSync(generatedFile), generatedBytes);
    assert.equal(plan.stages.filter((stage) => stage.name === 'ci').length, 1);
    const order = ['candidate:preflight', 'clean:generated', 'emit:compiler', 'emit:generator',
      'candidate:generator-observations', 'check:foundation-version', 'profile:filesystem:pack:sdk',
      'profile:logger:pack:sdk', 'profile:database:pack:sdk', 'ci', 'pack:codegen-kit'];
    assert.deepEqual(plan.stages.slice(0, order.length).map(nameOf), order);
    const ciNames = new Set(candidateStages().map(nameOf));
    for (const profile of ['filesystem', 'logger', 'database']) {
      assert.equal(plan.stages.some((stage) => stage.name === `profile:${profile}:test:matrix:${profile}`), false);
      const packs = plan.stages.filter((stage) => stage.name === `profile:${profile}:pack:sdk`);
      assert.equal(packs.length, 1, `${profile}必须恰好生产打包一次`);
      assert.ok(plan.stages.indexOf(packs[0]) < plan.stages.findIndex((stage) => stage.name === 'ci'));
      const [producer] = buildProfileCommands(profile, '2.0.0', root, {}, plan.outputLayout);
      assert.deepEqual(packs[0].nodeArgs, [...producer.args, '--skip-clean']);
      assert.equal(producer.args.includes('--skip-clean'), false);
      assert.equal(packs[0].nodeArgs.includes('--reuse-validated-build'), false);
    }
    for (const profile of requiredProfiles.map((item) => item.profile)) {
      assert.equal(plan.stages.some((stage) => stage.profile === profile && ciNames.has(stage.name.replace(`profile:${profile}:`, ''))), false);
      for (const name of ['pack:sdk', 'check:release']) {
        const stages = plan.stages.filter((item) => item.name === `profile:${profile}:${name}`);
        assert.equal(stages.length, 1);
        if (name === 'pack:sdk' && ['filesystem', 'logger', 'database'].includes(profile)) continue;
        assert.ok(stages[0].nodeArgs.includes('--reuse-validated-build'));
      }
      const materialize = plan.stages.filter((stage) => stage.name === `profile:${profile}:materialize:sdk`);
      assert.equal(materialize.length, 1);
      assert.ok(materialize[0].nodeArgs.includes('--skip-build'));
      const deliveryRoot = resolve(plan.outputLayout.paths.sdk, 'modules', profile);
      assert.equal(materialize[0].nodeArgs[materialize[0].nodeArgs.indexOf('--delivery-root') + 1], deliveryRoot);
      const release = plan.stages.find((stage) => stage.name === `profile:${profile}:check:release`);
      assert.ok(plan.stages.indexOf(materialize[0]) > plan.stages.findIndex((stage) => stage.name === 'ci'));
      assert.ok(plan.stages.indexOf(release) > plan.stages.indexOf(materialize[0]));
      assert.ok(release.nodeArgs.includes(`--delivery-root=${deliveryRoot}`));
    }
  } finally { rmSync(root, { recursive: true }); }
});

test('仅完整且已执行或严格复用的full coverage可传递实际验证profile', () => {
  assert.equal(typeof ci.recordValidatedCiBuildProfiles, 'function');
  const requiredStages = candidateStages().map(nameOf);
  const complete = { executionComplete: true, requiredStages, executedStages: requiredStages, verifiedReusedStages: [] };
  const environment = {};
  ci.recordValidatedCiBuildProfiles(complete, environment);
  assert.equal(environment.OPENFSN_VALIDATED_BUILD_PROFILES, 'crypto,database,filesystem,logger,ofstd');
  const reused = {};
  ci.recordValidatedCiBuildProfiles({ ...complete, executedStages: [], verifiedReusedStages: requiredStages }, reused);
  assert.deepEqual(reused, environment);
  const ordinary = {};
  const names = ci.OFSL_FULL_STAGES.map(nameOf);
  ci.recordValidatedCiBuildProfiles({ executionComplete: true, requiredStages: names, executedStages: names, verifiedReusedStages: [] }, ordinary);
  assert.equal(ordinary.OPENFSN_VALIDATED_BUILD_PROFILES, 'crypto,ofstd');
});

test('计划、partial、缺生产执行与失败coverage均不能提前写验证标记', () => {
  assert.equal(typeof ci.recordValidatedCiBuildProfiles, 'function');
  const names = candidateStages().map(nameOf);
  for (const coverage of [undefined, { executionComplete: false },
    { executionComplete: true, requiredStages: names, executedStages: [], verifiedReusedStages: [] },
    { executionComplete: true, requiredStages: ['test:matrix:filesystem'], executedStages: ['test:matrix:filesystem'], verifiedReusedStages: [] },
    { executionComplete: true, requiredStages: names, executedStages: names.filter((name) => name !== 'test:matrix:logger'), verifiedReusedStages: [] }]) {
    const environment = { OPENFSN_VALIDATED_BUILD_PROFILES: 'existing' };
    assert.throws(() => ci.recordValidatedCiBuildProfiles(coverage, environment), /CI/u);
    assert.deepEqual(environment, { OPENFSN_VALIDATED_BUILD_PROFILES: 'existing' });
  }
  const source = readFileSync(new URL('../../scripts/build/build-all.mjs', import.meta.url), 'utf8');
  const runner = source.slice(source.indexOf('\nfunction runPlanStage('), source.indexOf('\nfunction runNodeStage('));
  assert.ok(runner.indexOf('verifyOfslCiExecution(') < runner.indexOf('if (!ciExecution.executionComplete)'));
  assert.ok(runner.indexOf('if (!ciExecution.executionComplete)') < runner.indexOf('recordValidatedCiBuildProfiles(ciExecution)'));
});
