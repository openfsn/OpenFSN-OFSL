#!/usr/bin/env node
// OFSL 本地 CI 编排：profile/stage 仍由本仓定义，执行与 fail-fast 委托给 codegen-kit。
// fast：契约 / 质量 / 可执行契约（跳过 emcc / native 编译）。
// full：与 npm run ci 等价，只覆盖 active C++ Native 与 TS/WASM delivery。
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  PACKAGE_DAG_ORDER,
  buildSinglePackage,
  checkPackageDistFreshness,
} from '../tooling/build-packages.mjs';
import { FAST_STAGES, OFSL_FAST_STAGE_NAMES } from './ofsl-ci-stages.mjs';
export { OFSL_FAST_STAGE_NAMES };
import { resolveNodeBundledNpmCli } from '../lib/node-bundled-npm.mjs';
import { OFSTD_UNIFIED_GATE_BUDGET_MS } from '../../tests/ofstd/v2/ofstd-gate-performance.mjs';

// 冷启动引导：加载 @openfsn/* 前先通过纯 node:* + typescript 的 build-packages 检查 dist/ 新鲜度；
// 若已新鲜则零写盘跳过，仅对缺失或过期包按 DAG 拓扑顺序就地编译。
for (const packageName of PACKAGE_DAG_ORDER) {
  if (checkPackageDistFreshness(packageName) !== null) {
    buildSinglePackage(packageName);
  }
}

const { runCiProfile, checkGeneratedArtifacts, createArtifactPlan } = await import('@openfsn/codegen-kit');
const { normalizeCiStage } = await import('@openfsn/codegen-kit/ci');
const { expectedReleaseVersion } = await import('../release/module-profiles.mjs');
const { isValidSemVer } = await import('../lib/ofsl-contract-utils.mjs');
const { isV2CutoverVersionVariant } = await import('../release/lib/release-version-classification.mjs');
let localPerformanceWatchdogMs;
// localPerformanceAcceptance.mjs 经 release-binding 间接地引用本文件；延迟挂载避免顶层 await 循环死锁。
const localPerformanceWatchdogPromise = import('../../tests/migration/v2/localPerformanceAcceptance.mjs')
  .then((mod) => {
    localPerformanceWatchdogMs = mod.localPerformanceWatchdogMs;
  });
const { collectCiImpactFacts, collectCiModifiedPaths, selectCiImpact } = await import('./ofsl-ci-impact.mjs');
const {
  createCiExecutionRecorder,
  ciExecutionReference,
  readCiExecutionCoverage,
  safeCiEvidencePath,
} = await import('./ofsl-ci-evidence.mjs');
const { createCiIdentityCapture, normalizeCiBehaviorEnvironment } = await import('./ofsl-ci-identity.mjs');
const { assertCandidateReportWritable, ensureOrdinaryCandidateOwner } = await import('../build/candidate-dirty-state.mjs');
const {
  createOfslOutputLayoutEnvironment,
  resolveOfslOutputLayout,
  resolveOfslOutputLayoutBinding,
} = await import('../lib/ofsl-output-layout.mjs');

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// 多单元编排只汇总结果，超时由各模块、SDK、平台的实际执行入口负责。
const aggregateBuildStages = new Set(['build:sdk', 'test:runtime-authority', 'test:sdk-owner-parts',
  'test:ofstd-native', 'test:ofstd-wasm', 'test:ofstd-matrix',
  'check:package-metadata', 'check:generator-template-contracts', 'test:cpp-canonical-adapter',
  'test:executable-contracts', 'test:ofstd-evidence-blockers', 'test:wasm-path-prefix-map', 'test:matrix:crypto',
  'test:network-http2-e2e', 'test:v221-v225-native-selfcontained', 'test:v221-v225-native-acceptance',
  'test:v221-v225-wasm-parity', 'test:v224-browser-opfs']);
export const OFSTD_RELEASE_VERSION = expectedReleaseVersion('ofstd');

export function resolveCiChildEnvironment(args = [], environment = process.env) {
  const layout = resolveOfslOutputLayoutBinding({
    sourceRoot: repoRoot,
    args,
    environment,
  });
  return createOfslOutputLayoutEnvironment(layout, environment);
}

const TOOLING_STAGES = [
  ...FAST_STAGES,
  {
    name: 'test:codegen-kit',
    command: process.execPath,
    args: [
      '--test',
      'packages/codegen-kit/test/codegenKit.test.mjs',
      'packages/codegen-kit/test/restrictedTsCore.test.mjs',
    ],
  },
  {
    name: 'test:cpp-canonical-adapter',
    command: process.execPath,
    args: [
      '--test',
      'tests/generator/cppCanonicalNarrowInteger.test.mjs',
      'tests/generator/cppCanonicalNestedStructOrdering.test.mjs',
      'tests/generator/cppSdkHeaderSelfContainment.test.mjs',
      'tests/generator/deepCompositeProjection.test.mjs',
      'tests/generator/nestedNamedStructCoreAdapterCompile.test.mjs',
      'tests/generator/optionalUint64CanonicalJson.test.mjs',
      'tests/generator/v2CppCanonicalTypedAdapter.test.mjs',
    ],
  },
  'pack:codegen-kit',
];

export const OFSTD_CONSUMER_STAGE = Object.freeze({
  name: 'test:ofstd-consumer',
  command: process.execPath,
  args: ['tests/ofstd/consumer/check-fresh-offline.mjs', '--release-version', OFSTD_RELEASE_VERSION],
});

const PLATFORM_P005_FOCUSED_TESTS = [
  'tests/modules/platform/cpuListCore.test.mjs',
  'tests/platform/cpuListPalContract.test.mjs',
  'tests/platform/platformExamplesContract.test.mjs',
  'tests/examples/platformSourceFreeCpp.test.mjs',
];
if (process.platform === 'win32') {
  PLATFORM_P005_FOCUSED_TESTS.push(
    'tests/platform/cpuListWindowsSmoke.test.mjs',
    'tests/platform/cpuListAppleHelperSmoke.test.mjs',
  );
}
if (process.platform === 'linux') {
  PLATFORM_P005_FOCUSED_TESTS.push('tests/platform/cpuListLinuxSmoke.test.mjs');
}

export const PLATFORM_P005_FOCUSED_STAGE = Object.freeze({
  name: 'test:platform-p005-focused',
  command: process.execPath,
  args: Object.freeze(['--test', ...PLATFORM_P005_FOCUSED_TESTS]),
});

const FULL_STAGES = [
  ...FAST_STAGES,
  {
    name: 'test:runtime-authority',
    command: process.execPath,
    args: ['--test', '--test-concurrency=1', 'tests/runtime/authorityContractSuite.mjs'],
  },
  'check:botan-baseline-lock',
  'test:crypto-native',
  'test:v221-v225-native-selfcontained',
  {
    name: 'test:network-context-owner',
    command: process.execPath,
    args: ['--test', 'tests/modules/network/server.test.mjs'],
  },
  'test:network-http2-e2e',
  'test:v221-v225-native-acceptance',
  'build:sdk',
  PLATFORM_P005_FOCUSED_STAGE,
  'test:sdk-owner-parts',
  'test:crypto-wasm',
  {
    name: 'test:wasm-path-prefix-map',
    command: process.execPath,
    args: ['--test', 'tests/wasm/wasmPathPrefixMap.test.mjs'],
  },
  'test:crypto-wasm-browser',
  {
    name: 'test:matrix:crypto',
    command: process.execPath,
    args: ['tests/framework/matrix-runner.mjs', 'crypto'],
  },
  {
    name: 'test:ofstd-native',
    command: process.execPath,
    args: ['tests/ofstd/native/check-native.mjs', '--build'],
  },
  {
    name: 'test:ofstd-wasm',
    command: process.execPath,
    args: ['tests/ofstd/wasm/check-wasm.mjs', '--build'],
  },
  {
    name: 'test:ofstd-matrix',
    command: process.execPath,
    args: ['tests/modules/ofstd/check-matrix.mjs'],
  },
  {
    name: 'test:ofstd-executable-contracts',
    command: process.execPath,
    args: ['tests/ofstd/contracts/check-prerequisites.mjs'],
  },
  'test:v221-v225-wasm-parity',
  {
    name: 'test:platform-v215-security',
    command: process.execPath,
    args: [
      '--test',
      'tests/platform/platformAppCapabilitiesSecurity.test.mjs',
      'tests/platform/platformWebTargetAndBridge.test.mjs',
    ],
  },
  'test:v224-browser-opfs',
];

export const OFSL_FULL_STAGES = Object.freeze(FULL_STAGES);
export const OFSL_FULL_STAGE_NAMES = Object.freeze(FULL_STAGES.map((stage) => (
  typeof stage === 'string' ? stage : stage.name
)));

export function resolveToolingPackOutputRoot({ profile = 'full', sourceRoot = repoRoot, args = [] } = {}) {
  const requested = optionPath(args, '--tooling-pack-output-root');
  if (requested === undefined) return undefined;
  if (profile !== 'tooling' || args.includes('--affected')) {
    throw new Error('--tooling-pack-output-root 仅适用于完整 tooling profile');
  }
  const tempRoot = resolve(sourceRoot, 'temp');
  const outputRoot = resolve(sourceRoot, requested);
  const logical = relative(tempRoot, outputRoot);
  if (!logical || logical.startsWith('..') || isAbsolute(logical)) {
    throw new Error('tooling pack 输出根必须是本仓 temp 内的独立路径');
  }
  return safeCiEvidencePath(tempRoot, outputRoot);
}

export function ciStagesForLayout({ profile = 'full', layout, sourceRoot = repoRoot,
  environment = process.env, toolingPackOutputRoot } = {}) {
  const definition = PROFILES[profile];
  if (!definition) throw new Error(`未知 CI profile：${profile}`);
  if (toolingPackOutputRoot !== undefined) {
    if (typeof toolingPackOutputRoot !== 'string' || !isAbsolute(toolingPackOutputRoot)) {
      throw new Error('tooling pack 输出根必须是本仓 temp 内的独立绝对路径');
    }
    const outputRoot = resolveToolingPackOutputRoot({ profile, sourceRoot,
      args: ['--tooling-pack-output-root', toolingPackOutputRoot] });
    const stages = [...definition.stages];
    if (stages.at(-1) !== 'pack:codegen-kit'
      || stages.filter((stage) => stage === 'pack:codegen-kit').length !== 1) {
      throw new Error('tooling 必须且只能以原 pack:codegen-kit 阶段结束');
    }
    const packLayout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: outputRoot, mode: 'development', outputTarget: 'portable' });
    return [...stages.slice(0, -1), { name: 'pack:codegen-kit', command: process.execPath,
      args: ['scripts/tooling/pack-codegen-kit.mjs', '--output-root', outputRoot],
      env: createOfslOutputLayoutEnvironment(packLayout, environment) }];
  }
  const paths = layout?.paths ?? layout;
  if (profile !== 'full' || paths?.mode !== 'release' || !paths.candidateId) return [...definition.stages];
  if (!isValidSemVer(paths.version) || isV2CutoverVersionVariant(paths.version)) {
    throw new Error('release CI 必须绑定有效版本，2.0 cutover 仅接受精确 2.0.0');
  }
  const stages = [...definition.stages,
    ...['filesystem', 'logger', 'database'].map((module) => ({
      name: `test:matrix:${module}`, command: process.execPath, requiredBuildProfile: module,
      args: ['tests/framework/matrix-runner.mjs', module,
        ...(module === 'database' ? ['--adapter=cpp', '--adapter-deadline-ms=10000'] : [])],
    })),
    { name: 'test:browser-authorization-host', command: process.execPath, requiredBuildProfile: 'filesystem',
      // 两个文件都会启动真实浏览器并同步核对宿主进程，须串行避免查询争用。
      args: ['--test', '--test-concurrency=1', 'tests/runtime/browserAuthorizationHost.test.mjs',
        'tests/runtime/browserAuthorizationHostSupport.test.mjs'],
      env: { ...environment,
        OFSL_BROWSER_AUTHORIZATION_EVIDENCE_ROOT: resolve(paths.outputBaseRoot, 'temp', 'browser-authorization'),
        OFSL_BROWSER_AUTHORIZATION_WASM_ROOT: resolve(paths.generated, 'wasm', 'ofsl_filesystem'),
        OFSL_BROWSER_AUTHORIZATION_CATALOG: resolve(paths.generated, 'metadata', 'permission-catalog', 'filesystem.json') } },
  ];
  if (paths.version === '2.0.0') stages.push(
    { name: 'test:migration-ofstd-post-cutover', command: process.execPath,
      args: ['tests/ofstd/v2/run-ofstd-green.mjs', '--post-cutover-cases'], fresh: true, postCutoverScope: 'ofstd' },
    { name: 'test:migration-modules-post-cutover', command: process.execPath,
      args: ['tests/modules/v2/run-modules-green.mjs', '--post-cutover-cases'], fresh: true, postCutoverScope: 'modules' },
  );
  return stages;
}

export function recordValidatedCiBuildProfiles(coverage, environment = process.env) {
  const required = coverage?.requiredStages;
  const completed = new Set([...(coverage?.executedStages ?? []), ...(coverage?.verifiedReusedStages ?? [])]);
  if (coverage?.executionComplete !== true || !Array.isArray(required)
    || OFSL_FULL_STAGE_NAMES.some((name) => !required.includes(name))
    || required.some((name) => !completed.has(name))) {
    throw new Error('CI 完整执行验证通过前不得登记 build profile');
  }
  const profiles = new Set((environment.OPENFSN_VALIDATED_BUILD_PROFILES ?? '').split(',').filter(Boolean));
  profiles.add('crypto');
  profiles.add('ofstd');
  for (const profile of ['filesystem', 'logger', 'database']) {
    if (required.includes(`test:matrix:${profile}`)) profiles.add(profile);
  }
  environment.OPENFSN_VALIDATED_BUILD_PROFILES = [...profiles].sort().join(',');
}

export const OFSTD_FULL_STAGE_NAMES = Object.freeze([
  'check:compiler',
  'check:generator',
  'validate:schema',
  'check:sdk-target-registry',
  'test:ofstd-matrix',
  'test:ofstd-native',
  'test:ofstd-wasm',
  'test:ofstd-consumer',
  'test:ofstd-executable-contracts',
]);

const PROFILES = {
  fast: {
    description: '快速开发门禁：契约、质量、可执行契约；不跑 wasm/native 构建。',
    defaultStageBudgetSeconds: 90,
    stageBudgetSeconds: {
      'check:generator': 360,
      'test:permission-catalog': 180,
      'test:v2-evolution-contracts': 180,
      'test:v220-v225-contracts': 180,
    },
    stages: FAST_STAGES,
  },
  tooling: {
    description: '工具链开发门禁：fast + codegen-kit focused tests + tooling pack；跳过 wasm/native/release 制品链。',
    defaultStageBudgetSeconds: 90,
    stageBudgetSeconds: {
      'check:generator': 360,
      'test:permission-catalog': 180,
      'test:v2-evolution-contracts': 180,
      'test:v220-v225-contracts': 180,
      'test:codegen-kit': 90,
      'pack:codegen-kit': 90,
    },
    stages: TOOLING_STAGES,
  },
  full: {
    description: 'Full 本地等价门禁：只覆盖 active C++ Native 与 TS/WASM；不代表 release gate。',
    defaultStageBudgetSeconds: 180,
    stageBudgetSeconds: {
      'test:crypto-wasm': 360,
      'test:crypto-native': 1200,
      'test:network-context-owner': 1200,
      'test:platform-p005-focused': 360,
      'test:platform-v215-security': 360,
      'test:migration-ofstd-post-cutover': OFSTD_UNIFIED_GATE_BUDGET_MS / 1000,
    },
    stages: FULL_STAGES,
  },
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

export function planOfslCiImpact({ profile = 'full', sourceRoot = repoRoot, facts } = {}) {
  const definition = PROFILES[profile];
  if (!definition) throw new Error(`未知 CI profile：${profile}`);
  const modifiedPaths = collectCiModifiedPaths({ sourceRoot });
  facts ??= collectCiImpactFacts({ sourceRoot, stages: definition.stages });
  return { profile, ...selectCiImpact({ facts, modifiedPaths }), facts };
}

// 开发partial沿原build owner展开；其结果不满足full profile或正式receipt的required集合。
export function createAffectedCiPlan({ sourceRoot = repoRoot, stages, facts, modifiedPaths,
  buildLanes = ['native', 'wasm', 'sdk'], includeTests = true } = {}) {
  if (!Array.isArray(buildLanes) || buildLanes.length === 0 || new Set(buildLanes).size !== buildLanes.length
    || buildLanes.some((lane) => !['native', 'wasm', 'sdk'].includes(lane))) throw new Error('affected build lane 无效或重复');
  const impact = selectCiImpact({ facts, modifiedPaths });
  const selected = new Set(impact.stages);
  const names = stages.map((stage) => typeof stage === 'string' ? stage : stage.name);
  const unitBuilds = [];
  for (const lane of buildLanes) for (const unit of impact.units) {
    const entry = lane === 'sdk' ? 'scripts/sdk/build-sdk.mjs' : facts.units[unit]?.build?.[lane];
    if (!entry) continue;
    const file = resolve(sourceRoot, entry);
    if (!existsSync(file) || isAbsolute(entry) || relative(sourceRoot, file).startsWith('..')) {
      throw new Error(`affected 原build入口缺失或越界：${entry}`);
    }
    const args = [entry, '--module', unit];
    if (lane === 'native' && unit.startsWith('network_')) {
      args.push('--enable-network-native-provider-migration');
    }
    unitBuilds.push({ name: `build:${lane}:unit:${unit}`, command: process.execPath, args });
  }
  const chosen = stages.filter((stage) => {
    const name = typeof stage === 'string' ? stage : stage.name;
    return includeTests && selected.has(name) && name !== 'build:sdk'
      && !(typeof stage === 'object' && stage.args?.includes('--post-cutover-cases'));
  });
  return { stages: [...unitBuilds, ...chosen], impact, executionScope: {
    kind: 'affected-partial', fullRequiredStages: names, units: impact.units, modifiedPaths: impact.modifiedPaths,
    unprovenStages: impact.unprovenStages, omittedStages: names.filter((name) => !chosen.some((stage) => (
      (typeof stage === 'string' ? stage : stage.name) === name
    ))), buildLanes, includeTests,
  } };
}

export function verifyOfslCiExecution({ sourceRoot = repoRoot, profile = 'full', evidencePath, reference,
  environment = process.env, layout, evidenceBoundaryRoot, archiveRelocation = null, toolingPackOutputRoot } = {}) {
  if (archiveRelocation) {
    const definitions = ciStagesForLayout({ profile, layout, sourceRoot, environment, toolingPackOutputRoot });
    const caseOwner = createCiIdentityCapture({ sourceRoot: archiveRelocation.rootDir, profile, stages: definitions, environment: {}, layout });
    const stages = definitions.map((stage) => normalizeCiStage(stage, ciNpmInvocation()));
    const currentStages = stages.map((stage) => ({ ...stage, cwd: sourceRoot }));
    applyOptionalSkipPatterns(currentStages);
    return readCiExecutionCoverage({ sourceRoot, reference, evidenceBoundaryRoot, archiveRelocation,
      expectedBinding: { sourceRoot, outputRoot: resolve(sourceRoot, archiveRelocation.sourceOutputRoot), mode: 'release', candidateId: layout.paths.candidateId },
      requiredStages: stages.map((stage) => stage.name), requiredCases: stages.flatMap((stage) => caseOwner.requiredCasesForStage(stage)), currentStages });
  }
  evidenceBoundaryRoot = resolveCiEvidenceBoundaryRoot({ sourceRoot, environment, evidenceBoundaryRoot });
  reference ??= ciExecutionReference({ sourceRoot, evidencePath });
  const current = captureCurrentOfslCiExecution({ sourceRoot, profile, environment, layout, toolingPackOutputRoot });
  return readCiExecutionCoverage({ sourceRoot, reference, evidenceBoundaryRoot,
    expectedBinding: ciExecutionBinding(current.layout), requiredStages: current.requiredStages,
    requiredCases: current.requiredCases, currentStages: current.currentStages });
}

export function resolveCiEvidenceBoundaryRoot({ sourceRoot = repoRoot, environment = process.env, evidenceBoundaryRoot } = {}) {
  const path = evidenceBoundaryRoot ?? environment.OPENFSN_OFSL_CI_EVIDENCE_BOUNDARY_ROOT ?? sourceRoot;
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('CI 证据边界必须是绝对路径');
  return safeCiEvidencePath(resolve(path), resolve(path));
}

// 原CI消费者共用实际stage/包装环境/factory，不允许用缺省currentStages自报完整执行。
export function captureCurrentOfslCiExecution({ sourceRoot = repoRoot, profile = 'full', environment = process.env,
  layout, toolingPackOutputRoot } = {}) {
  const definition = PROFILES[profile];
  if (!definition) throw new Error(`未知 CI profile：${profile}`);
  layout ??= resolveOfslOutputLayoutBinding({ sourceRoot, environment });
  environment = normalizeCiBehaviorEnvironment({ sourceRoot, environment,
    npmCli: ciNpmInvocation().defaultArgsPrefix[0] }).environment;
  const definitions = ciStagesForLayout({ profile, layout, sourceRoot, environment, toolingPackOutputRoot });
  const actualCapture = createCiIdentityCapture({ sourceRoot, profile, stages: definitions, environment, layout });
  const stages = definitions.map((stage) => normalizeCiStage(stage, ciNpmInvocation()));
  const currentStages = stages.map((stage) => ({ ...stage, cwd: sourceRoot, identity: actualCapture.captureIdentity(stage, 'after') }));
  applyOptionalSkipPatterns(currentStages);
  return { layout, currentStages, requiredStages: stages.map((stage) => stage.name),
    requiredCases: stages.flatMap((stage) => actualCapture.requiredCasesForStage?.(stage) ?? []) };
}

export function applyOptionalSkipPatterns(currentStages) {
  for (const stage of currentStages) {
    if (stage.name === 'check:package-metadata') {
      stage.optionalSkipPatterns = [
        '^\\s*ok \\d+ - load 拒绝指向外部配置真源的文件 symlink #\\s*SKIP 当前环境不允许创建文件 symlink：EPERM\\s*$',
        '^\\s*ok \\d+ - staged TS package\\.json symlink 必须 NO-GO #\\s*SKIP 当前环境无法创建 staged TS package\\.json symlink：EPERM\\s*$',
        '^\\s*ok \\d+ - staged package\\.json symlink 必须 NO-GO #\\s*SKIP 当前环境无法创建 staged package\\.json symlink：EPERM\\s*$',
      ];
      if (process.platform === 'linux') {
        stage.optionalSkipPatterns.push(
          '^\\s*ok \\d+ - owned path 在 Windows 必须拒绝跨盘 target #\\s*SKIP\\s*$',
          '^\\s*ok \\d+ - Windows 全局 TypeScript 与 Playwright 可从 Path 大小写发现 npm 包 #\\s*SKIP 此解析规则只适用于 Windows 环境变量\\s*$',
          '^\\s*ok \\d+ - Windows Path/PATH 统一为唯一子进程键并保留原路径且不改父环境 #\\s*SKIP 此子进程环境规则只适用于 Windows\\s*$',
          '^\\s*ok \\d+ - vcvars 环境捕获完整保留父环境和多行值 #\\s*SKIP\\s*$',
          '^\\s*ok \\d+ - 捕获失败不泄漏 vcvars 输出且普通 runner 行为保持不变 #\\s*SKIP\\s*$',
          '^\\s*ok \\d+ - Native会话本轮fresh一次，capture及命令子进程复用且保留父环境 #\\s*SKIP\\s*$',
          '^\\s*ok \\d+ - Native会话拒绝伪绑定、工具路径、关键环境和原字节漂移 #\\s*SKIP\\s*$',
          '^\\s*ok \\d+ - Native会话显式preload经stdin传递，真实启动base环境不被改写 #\\s*SKIP\\s*$',
        );
      }
    }
    // 这些是原测试已声明的环境可选分支；没有匹配原因的skip仍不能成为完整执行。
    if (['check:generator-template-contracts', 'check:ofstd-usage', 'test:executable-contracts',
      'test:ofstd-evidence-blockers', 'test:sdk-owner-parts'].includes(stage.name)) {
      stage.optionalSkipPatterns = ['#\\s*SKIP.*(?:EPERM|EACCES|ENOSYS|无法创建真实 Junction|未发现 cl/gcc/clang|FoundationCXX|Windows MSVC consumer lane|当前宿主不是受管 Windows|当前宿主不在受管 Native consumer)'];
    }
    if (stage.name === 'check:generator-template-contracts') {
      stage.optionalSkipPatterns.push('^\\s*ok \\d+ - 生成 C\\+\\+ 头经真实编译器验证 named result 与 Foundation 四字段错误 #\\s*SKIP 未指定 OFSL_FOUNDATION_CXX；真实 Native 候选验收由主代理统一执行\\s*$');
    }
    if (process.platform === 'linux') {
      if (stage.name === 'check:generator-template-contracts') {
        stage.optionalSkipPatterns.push('^\\s*ok \\d+ - 生成C\\+\\+关闭原样抛出首错，声明错误永久失活且重复close不下穿 #\\s*SKIP 本夹具编译Windows生成方法，其他宿主另验\\s*$');
      }
      if (stage.name === 'test:ofstd-evidence-blockers') {
        stage.optionalSkipPatterns.push(
          '^\\s*ok \\d+ - 清树持续失败时预算夹具仍回收本次创建的根进程 #\\s*SKIP\\s*$',
          '^\\s*ok \\d+ - Windows首次清树status=1不能因根退出而降低残余未知 #\\s*SKIP\\s*$',
        );
      }
      if (stage.name === 'test:sdk-owner-parts') {
        stage.optionalSkipPatterns.push('^\\s*ok \\d+ - network C\\+\\+ composition 的 runtime copy helper 通过真实 CMake 构建复制 DLL #\\s*SKIP runtime DLL copy helper 只在 Windows 目标上执行真实复制验证\\s*$');
      }
    }
    if (stage.name === 'test:platform-p005-focused') {
      stage.optionalSkipPatterns = ['platform P001/P002/P005/P006/P025 source-free C\\+\\+ --ci-json.*#\\s*SKIP'];
    }
    if (stage.name === 'test:crypto-wasm-browser' || stage.name === 'test:v224-browser-opfs') {
      stage.optionalSkipPatterns = ['#\\s*SKIP.*(?:Playwright 未安装|browser runtime 未执行)'];
    }
  }
}

export function ciExecutionBinding(layout) {
  const paths = layout?.paths ?? layout;
  return { sourceRoot: paths.sourceRoot, outputRoot: paths.outputBaseRoot,
    candidateId: paths.candidateId ?? null, mode: paths.mode,
    ...(paths.historicalReadOnly ? {} : { outputTarget: paths.outputTarget }) };
}

export function ciNpmInvocation() {
  // 采用当前 Node 随附的同一 npm CLI；reader 不依赖调用壳是否注入 npm_execpath。
  const npmCli = resolveNodeBundledNpmCli();
  return { defaultCommand: process.execPath, defaultArgsPrefix: [npmCli] };
}

// 只装饰原 runner 的回调与 stdio；既有阶段、预算、fail-fast 仍由原入口负责。
export function runOfslCiExecution(options, { sourceRoot = repoRoot, evidenceParent,
  captureIdentity, captureCases, requiredCasesForStage, reuseEvidencePath, wrapperBinding, executionBinding,
  evidenceBoundaryRoot = sourceRoot, executionScope, replayOutput = true } = {}) {
  const requiredStages = options.stages.map((stage) => typeof stage === 'string' ? stage : stage.name);
  const recorder = createCiExecutionRecorder({ sourceRoot, profile: options.profile, requiredStages,
    cwd: options.cwd, environment: options.env, evidenceParent, captureIdentity, captureCases,
    requiredCasesForStage, reuseEvidencePath, wrapperBinding, executionBinding, evidenceBoundaryRoot, executionScope, replayOutput });
  try {
    const result = runCiProfile({ ...options, stdio: recorder.stdio,
      verifyStageReuse: (stage) => recorder.verifyStageReuse(stage),
      onStageStart(stage) { recorder.onStageStart(stage); options.onStageStart?.(stage); },
      onStageEnd(stage) { recorder.onStageEnd(stage); options.onStageEnd?.(stage); },
    });
    return recorder.finish(result);
  } catch (error) {
    let cleanupFailures;
    try { cleanupFailures = recorder.abort().failures; }
    catch (cleanupError) {
      cleanupFailures = [{ path: null, code: cleanupError?.code ?? null, message: cleanupError?.message ?? String(cleanupError) }];
    }
    if (cleanupFailures.length > 0 && error && (typeof error === 'object' || typeof error === 'function')) {
      try { Object.defineProperty(error, 'ciEvidenceAbortFailures', { value: cleanupFailures, configurable: true }); }
      catch {}
    }
    throw error;
  }
}

export function writeCiExecutionReference({ sourceRoot, referenceOutput, evidencePath, layout, environment = process.env }) {
  const path = safeCiEvidencePath(sourceRoot, referenceOutput);
  assertCandidateReportWritable(layout, { environment, writePaths: [path] });
  mkdirSync(dirname(path), { recursive: true });
  const reference = ciExecutionReference({ sourceRoot, evidencePath });
  assertCandidateReportWritable(layout, { environment, writePaths: [path] });
  writeFileSync(path, `${JSON.stringify(reference, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log([
      '用法: node scripts/ci/ofsl-ci.mjs [--profile <fast|tooling|full>] [options]',
      '',
      'Profiles:',
      ...Object.entries(PROFILES).map(([name, def]) => `  ${name.padEnd(8)} ${def.description}`),
    ].join('\n'));
    return;
  }
  await localPerformanceWatchdogPromise;
  const profile = parseProfile(args);
  const profileDefinition = PROFILES[profile];
  if (!profileDefinition) {
    console.error(`[OFSL ci] 未知 profile: ${profile}（可用：${Object.keys(PROFILES).join(', ')}）`);
    process.exit(2);
  }
  const toolingPackOutputRoot = resolveToolingPackOutputRoot({ profile, args });
  if (!args.includes('--affected') && (args.includes('--affected-build-only') || optionPath(args, '--affected-lanes'))) {
    throw new Error('affected 开发选项必须与 --affected 一起使用');
  }

  const invocation = ciNpmInvocation();
  const behavior = normalizeCiBehaviorEnvironment({ sourceRoot: repoRoot,
    environment: resolveCiChildEnvironment(args, process.env), npmCli: invocation.defaultArgsPrefix[0] });
  const childEnvironment = behavior.environment;
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot, args, environment: process.env });
  const evidenceBoundaryRoot = resolveCiEvidenceBoundaryRoot({ sourceRoot: repoRoot,
    evidenceBoundaryRoot: optionPath(args, '--evidence-boundary-root'), environment: childEnvironment });
  const verifyExecutionPath = optionPath(args, '--verify-execution');
  const verifyRecorded = args.includes('--verify-recorded-execution');
  if (verifyRecorded && verifyExecutionPath) throw new Error('完整CI引用与直接execution路径不能混用');
  if ((verifyExecutionPath || verifyRecorded) && args.includes('--affected')) throw new Error('affected partial 不能作为完整CI readback');
  if (verifyExecutionPath || verifyRecorded) {
    const reference = verifyRecorded ? readRecordedCiExecutionReference({ sourceRoot: repoRoot, environment: process.env }) : undefined;
    const coverage = verifyOfslCiExecution({ sourceRoot: repoRoot, profile, evidencePath: verifyExecutionPath,
      reference, environment: childEnvironment, layout, evidenceBoundaryRoot, toolingPackOutputRoot });
    if (verifyRecorded) assertRecordedCiExecutionComplete(coverage);
    console.log(JSON.stringify({ status: 'passed', profile, ...coverage }));
    return;
  }
  const referenceOutput = optionPath(args, '--execution-reference-output');
  const evidenceParent = optionPath(args, '--evidence-parent');
  const writePaths = [safeCiEvidencePath(repoRoot, evidenceParent ?? 'temp'),
    ...(referenceOutput ? [safeCiEvidencePath(repoRoot, referenceOutput)] : []),
    ...(toolingPackOutputRoot ? [safeCiEvidencePath(repoRoot, toolingPackOutputRoot)] : [])];
  assertCandidateReportWritable(layout, { environment: process.env, writePaths, allowUnclaimed: true });
  ensureOrdinaryCandidateOwner(layout);
  assertCandidateReportWritable(layout, { environment: process.env, writePaths });
  const stageDefinitions = ciStagesForLayout({ profile, layout, environment: childEnvironment, toolingPackOutputRoot });
  const affected = args.includes('--affected') ? createAffectedCiPlan({ sourceRoot: repoRoot,
    stages: profileDefinition.stages,
    facts: collectCiImpactFacts({ sourceRoot: repoRoot, stages: profileDefinition.stages, layout }),
    modifiedPaths: collectCiModifiedPaths({ sourceRoot: repoRoot }),
    includeTests: !args.includes('--affected-build-only'),
    buildLanes: optionPath(args, '--affected-lanes')?.split(',') ?? ['native', 'wasm', 'sdk'] }) : null;
  const executionStages = affected?.stages ?? stageDefinitions;
  if (toolingPackOutputRoot !== undefined) {
    const outputRoot = safeCiEvidencePath(repoRoot, toolingPackOutputRoot);
    const parent = safeCiEvidencePath(repoRoot, dirname(outputRoot));
    mkdirSync(parent, { recursive: true });
    safeCiEvidencePath(repoRoot, parent);
    mkdirSync(outputRoot);
    const written = checkGeneratedArtifacts({ mode: 'write', plan: createArtifactPlan({ outDir: outputRoot,
      artifacts: [{ relativeOutputPath: 'README.md', text: '本目录归原 OFSL tooling CI 本轮执行所有，保存独立 pack 输出；保留制品供正式 readback 核对，禁止覆盖既有制品。\n' }] }) });
    if (!written.ok) throw new Error(written.failures.join('\n'));
  }
  const identityCapture = createCiIdentityCapture({ sourceRoot: repoRoot, profile,
    stages: executionStages, environment: childEnvironment, layout });
  const reuseEvidencePath = optionPath(args, '--reuse-evidence');
  if (referenceOutput && existsSync(safeCiEvidencePath(repoRoot, referenceOutput))) throw new Error('CI reference 已存在，禁止覆盖');
  if (args.includes('--impact')) {
    const { facts, ...impact } = planOfslCiImpact({ profile });
    console.log(`[OFSL ci] 依赖影响=${JSON.stringify(impact)}`);
    console.log('[OFSL ci] 影响分析只作诊断；每 stage 按原成功文件与当前完整身份即时核验。');
  }
  const result = runOfslCiExecution({
    profile,
    ...invocation,
    stages: executionStages,
    cwd: repoRoot,
    stdio: 'inherit',
    failFast: true,
    env: childEnvironment,
    onProfileStart: ({ profile: profileName, stages: profileStages }) => {
      console.log(`[OFSL ci] profile=${profileName} stages=${profileStages.length}`);
      console.log(`[OFSL ci] ${profileDefinition.description}`);
    },
    onStageStart: (stage) => {
      const budgetSeconds = getStageBudgetSeconds(profileDefinition, stage.name);
      const budgetText = budgetSeconds ? ` budget=${budgetSeconds}s` : '';
      console.log(`[OFSL ci] ▶ ${stage.name}${budgetText}`);
    },
    onStageEnd: (stageResult) => {
      const elapsed = (stageResult.elapsedMs / 1000).toFixed(1);
      const budgetSeconds = getStageBudgetSeconds(profileDefinition, stageResult.name);
      if (stageResult.status !== 0) {
        const timeoutText = stageResult.status === 124 ? ' timeout' : '';
        console.error(`[OFSL ci] ✗ ${stageResult.name} failed${timeoutText} (${elapsed}s)`);
        if (stageResult.error) {
          console.error(`[OFSL ci] ${stageResult.error}`);
        }
      } else if (budgetSeconds && stageResult.elapsedMs > budgetSeconds * 1000) {
        console.warn(`[OFSL ci] ⚠ ${stageResult.name} passed but exceeded budget (${elapsed}s > ${budgetSeconds}s)`);
      } else {
        console.log(`[OFSL ci] ✓ ${stageResult.name} (${elapsed}s)`);
      }
    },
    stageTimeoutMs: (stage) => {
      return resolveCiStageTimeoutMs({ profileDefinition, stageName: stage.name ?? stage.command,
        sourceRoot: repoRoot, outputRoot: layout.paths.outputBaseRoot, environment: childEnvironment });
    },
  }, { sourceRoot: repoRoot, ...identityCapture, reuseEvidencePath, wrapperBinding: behavior.wrapperBinding,
    evidenceBoundaryRoot,
    executionBinding: ciExecutionBinding(layout),
    executionScope: affected?.executionScope,
    evidenceParent });

  if (referenceOutput) {
    writeCiExecutionReference({ sourceRoot: repoRoot, referenceOutput, evidencePath: result.evidencePath, layout });
  }

  if (result.evidencePath) console.log(`[OFSL ci] 执行证据=${result.evidencePath}（非正式 receipt）`);

  if (!result.ok) {
    const failed = result.results.find((item) => item.status !== 0);
    process.exit(failed?.status ?? 1);
  }

  const elapsed = (result.elapsedMs / 1000).toFixed(1);
  console.log(`[OFSL ci] ${affected ? 'PARTIAL' : 'PASSED'} profile=${profile} (${elapsed}s)`);
}

function optionPath(args, name) {
  const values = args.flatMap((arg, index) => arg === name ? [args[index + 1]]
    : arg.startsWith(`${name}=`) ? [arg.slice(name.length + 1)] : []);
  if (values.length > 1 || values.some((value) => !value || value.startsWith('--'))) throw new Error(`${name} 路径无效或重复`);
  return values[0];
}

export function resolveCiStageTimeoutMs({ profileDefinition, stageName, sourceRoot, outputRoot, environment = process.env }) {
  if (aggregateBuildStages.has(stageName)) return undefined;
  const acceptedWatchdog = localPerformanceWatchdogMs?.({ stageName, sourceRoot, outputRoot, environment });
  if (acceptedWatchdog !== undefined) return acceptedWatchdog;
  const budgetSeconds = getStageBudgetSeconds(profileDefinition, stageName);
  return budgetSeconds ? budgetSeconds * 1000 : undefined;
}

function getStageBudgetSeconds(profileDefinition, stageName) {
  if (aggregateBuildStages.has(stageName)) return undefined;
  return profileDefinition.stageBudgetSeconds?.[stageName] ?? profileDefinition.defaultStageBudgetSeconds;
}

export function readRecordedCiExecutionReference({ sourceRoot = repoRoot, environment = process.env } = {}) {
  const input = environment.OPENFSN_OFSL_CI_EXECUTION_REFERENCE;
  if (typeof input !== 'string' || !input.trim()) throw new Error('完整CI读回必须显式设置 OPENFSN_OFSL_CI_EXECUTION_REFERENCE');
  const path = safeCiEvidencePath(sourceRoot, resolve(sourceRoot, input));
  if (!lstatSync(path).isFile()) throw new Error('CI执行引用必须是本仓普通文件');
  const reference = JSON.parse(readFileSync(path, 'utf8'));
  if (!reference || typeof reference.path !== 'string' || !reference.path
      || !/^[a-f0-9]{64}$/u.test(reference.sha256 ?? '')
      || Object.keys(reference).sort().join(',') !== 'path,sha256') throw new Error('CI执行引用必须包含原始路径与SHA-256摘要');
  safeCiEvidencePath(sourceRoot, resolve(sourceRoot, reference.path));
  return reference;
}

export function assertRecordedCiExecutionComplete(coverage) {
  const required = coverage?.requiredStages, executed = coverage?.executedStages;
  if (coverage?.executionComplete !== true || !Array.isArray(required) || !required.length
      || new Set(required).size !== required.length || !Array.isArray(executed)
      || JSON.stringify([...required].sort()) !== JSON.stringify([...executed].sort())
      || !Array.isArray(coverage.verifiedReusedStages) || coverage.verifiedReusedStages.length
      || !Array.isArray(coverage.notExecuted) || coverage.notExecuted.length) {
    throw new Error('完整CI读回要求本次全部必需阶段真实执行且无复用；不能用摘要或部分执行收口');
  }
  // partial及复用元数据字段沿原owner明示，不提升为可复用或全平台证据。
}

function parseProfile(args) {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--profile') {
      return args[index + 1] ?? 'full';
    }
    if (arg.startsWith('--profile=')) {
      return arg.slice('--profile='.length) || 'full';
    }
  }
  return 'full';
}
