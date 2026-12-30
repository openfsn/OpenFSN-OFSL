#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertBaselineSelection, listBaselineVersions } from '../release/diff-baseline.mjs';
import { collectNativeCoverageToolchain } from '../release/lib/llvm-toolchain.mjs';
import { assertReleaseVersion, sha256OfCanonicalJson } from '../release/lib/release-utils.mjs';
import { assertSupportedReleaseModule } from '../release/module-profiles.mjs';
import { captureCandidateCiEnvironmentArgs } from '../release/lib/candidate-release-gates.mjs';
import { readRepositoryVersion } from '../lib/ofsl-contract-utils.mjs';
import { listActiveModuleNames, loadModulesRegistry } from '../generator/load-sdk-targets.mjs';
import { buildProfileCommands, resolveProfiles } from './build-active-profiles.mjs';
import { ciNpmInvocation, ciStagesForLayout, recordValidatedCiBuildProfiles, verifyOfslCiExecution, resolveCiEvidenceBoundaryRoot } from '../ci/ofsl-ci.mjs';
import { ensureOrdinaryCandidateOwner, initializeCandidateDirtyState, recordCandidateDirtyState, recordCandidateStagePassed } from './candidate-dirty-state.mjs';
import { validateMaterializationRoots } from '../fs/materialization-roots.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayoutBinding } from '../lib/ofsl-output-layout.mjs';
import { assertOfslBuildPlatformSelection } from '../lib/ofslBuildPlatforms.mjs';
import { recordBuildFailure, writeBuildReport as writeBuildReportFile } from './build-all-report.mjs';
import { buildDeliveryRoot, consumeBuildLayoutOption, resolveCandidateManifestPath, resolveModuleBuildLayout } from './build-all-layout.mjs';
export { buildDeliveryRoot };
import { EXTERNAL_MANAGED_EMSDK_VERSION } from '../../tests/ofstd/release/reproducible-build-model.mjs';
import { assertSelectedOfslBuildToolchainMatches, resolveOfslBuildToolEnvironment } from './ofslBuildToolEnvironment.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
let args = null;
let stages = [];
let startedAt = null;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  args = parseArgs(process.argv.slice(2));
  stages = [];
  startedAt = new Date();
  main();
}

function main() {
  let modulePlan = null;
  try {
    assertReleaseVersion(args.version);
    if (!args.candidateManifest) {
      const plan = buildModuleStagePlan(args);
      if (existsSync(resolve(plan.outputLayout.paths.runRoot, 'delivery-receipt.json'))) {
        throw new Error('build:all 组合验收需要独立的 --output-root，禁止写入组件交付槽');
      }
      modulePlan = plan;
      Object.assign(process.env, createOfslOutputLayoutEnvironment(modulePlan.outputLayout));
    }
    const selectedTools = resolveOfslBuildToolEnvironment({
      browser: args.module === 'crypto' || args.module === 'database' || args.candidateManifest ? 'chromium' : null,
      expectedEmscriptenVersion: args.candidateManifest ? EXTERNAL_MANAGED_EMSDK_VERSION : null,
    });
    Object.assign(process.env, selectedTools.env);
    if (args.ciEvidenceBoundaryRoot) process.env.OPENFSN_OFSL_CI_EVIDENCE_BOUNDARY_ROOT = args.ciEvidenceBoundaryRoot;
    console.log(`[build:all] 工具链来源绑定：${JSON.stringify({
      typescript: { source: selectedTools.typescript.source, version: selectedTools.typescript.version, root: selectedTools.typescript.root, treeSha256: selectedTools.typescript.treeSha256 },
      emscripten: { source: selectedTools.emscripten.source, version: selectedTools.emscripten.version, root: selectedTools.emscripten.root, driverSha256: selectedTools.emscripten.driverSha256 },
      playwright: selectedTools.playwright ? { source: selectedTools.playwright.source, version: selectedTools.playwright.version, packageRoot: selectedTools.playwright.packageRoot, treeSha256: selectedTools.playwright.treeSha256, cacheRoot: selectedTools.playwright.cacheRoot } : null,
    })}`);
    if (args.candidateManifest) modulePlan = buildCandidateStagePlan({ version: args.version, against: args.against,
      candidateManifest: args.candidateManifest, outputRoot: args.outputRoot, ciReuseEvidencePath: args.ciReuseEvidencePath,
      ciEvidenceBoundaryRoot: args.ciEvidenceBoundaryRoot, outputTarget: args.outputTarget });
    assertBaselineSelection(modulePlan.againstVersion ?? args.against, { moduleName: modulePlan.releaseModule });
    if (args.candidateManifest) {
      const ciContext = { args: [] };
      for (const stage of modulePlan.stages) {
        runPlanStage(stage, modulePlan.outputLayout, ciContext);
      }
      writeBuildReport('passed', null, modulePlan);
      console.log(`[build:all] PASSED candidate=${modulePlan.candidateId} version=${args.version}`);
      return;
    }
    ensureOrdinaryCandidateOwner(modulePlan.outputLayout);

    runNodeStage('typecheck', ['scripts/quality/check-placeholder-gate.mjs', 'typecheck']);
    runNodeStage('lint', ['scripts/quality/check-placeholder-gate.mjs', 'lint']);
    runNodeStage('check:compiler', [
      'scripts/compiler/compile-dsl.mjs', '--check', '--all-modules', '--profile', 'v2',
    ]);
    runNodeStage('check:primitive-schema-projection', [
      'scripts/compiler/sync-primitive-schema-projection.mjs',
      '--check',
    ]);
    runNodeStage('check:generator', ['scripts/generator/generate-from-idl.mjs', '--check']);
    runNodeStage('validate:schema', [
      'scripts/schema/validate-ofsl-schemas.mjs',
      'ofsl/schema/*.schema.json',
      'ofsl/registry/verify-ir-rules.json',
      'ofsl/registry/errors.json',
      'ofsl/registry/sdk-targets.json',
      'ofsl/registry/modules.json',
      'generator/src/idlc-schema-map.json',
      'ofsl/ir/**/*.json',
      'ofsl/idl/**/*.json',
    ]);
    runFunctionStage('release-version', () => assertRepositoryVersion(args.version));
    runNodeStage('check:verify-ir-rules', ['scripts/quality/check-verify-ir-rules.mjs']);
    runNodeStage('check:error-registry', ['scripts/quality/check-error-registry.mjs']);
    runNodeStage('check:source-comments', ['scripts/quality/check-source-comments.mjs']);
    runNodeStage('check:generator-template-contracts', ['scripts/generator/check-template-contracts.mjs']);
    runNodeStage('check:sdk-target-registry', ['scripts/quality/check-sdk-target-registry.mjs']);
    runNodeStage('test:executable-contracts', ['tests/executable-contracts/check-executable-contracts.mjs']);
    runNodeStage('test:runtime', ['tests/runtime/check-ofsl-runtime.mjs']);
    for (const stage of modulePlan.stages) {
      runNodeStage(stage.name, stage.nodeArgs);
    }
    runFunctionStage('report-governance', assertReportsGoverned);
    writeBuildReport('passed', null, modulePlan);
    runToolStage('aiaudit', 'aiaudit', ['audit']);
    writeBuildReport('passed', null, modulePlan);
    console.log(`[build:all] PASSED version=${args.version}`);
  } catch (error) {
    recordBuildFailure(error, () => { if (modulePlan || args.candidateManifest) writeBuildReport('failed', error, modulePlan); });
    process.exit(1);
  }
}

export function parseArgs(rawArgs) {
  const parsed = { version: null, against: null, module: null };
  for (let index = 0; index < rawArgs.length; index += 1) {
    const arg = rawArgs[index];
    const layoutIndex = consumeBuildLayoutOption(rawArgs, index, parsed, repoRoot);
    if (layoutIndex !== null) { index = layoutIndex; continue; }
    if (arg === '--version') {
      parsed.version = rawArgs[index + 1] ?? null;
      index += 1;
    } else if (arg.startsWith('--version=')) {
      parsed.version = arg.slice('--version='.length);
    } else if (arg === '--') {
      continue;
    } else if (arg === '--against') {
      parsed.against = rawArgs[index + 1] ?? null;
      index += 1;
    } else if (arg.startsWith('--against=')) {
      parsed.against = arg.slice('--against='.length);
    } else if (arg === '--candidate-manifest') {
      const manifestPath = rawArgs[index + 1] ?? null;
      if (!manifestPath || manifestPath.startsWith('--')) {
        throw new Error('build:all --candidate-manifest 需要 manifest 路径');
      }
      parsed.candidateManifest = manifestPath;
      index += 1;
    } else if (arg.startsWith('--candidate-manifest=')) {
      parsed.candidateManifest = arg.slice('--candidate-manifest='.length);
      if (!parsed.candidateManifest) throw new Error('build:all --candidate-manifest 需要 manifest 路径');
    } else if (arg === '--ci-reuse-evidence' || arg.startsWith('--ci-reuse-evidence=')) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : rawArgs[++index];
      if (!value || value.startsWith('--') || parsed.ciReuseEvidencePath) throw new Error('CI 复用证据路径缺失或重复');
      parsed.ciReuseEvidencePath = resolve(repoRoot, value);
    } else if (arg === '--ci-evidence-boundary-root' || arg.startsWith('--ci-evidence-boundary-root=')) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : rawArgs[++index];
      if (!value || value.startsWith('--') || parsed.ciEvidenceBoundaryRoot) throw new Error('CI 证据边界路径缺失或重复');
      parsed.ciEvidenceBoundaryRoot = resolveCiEvidenceBoundaryRoot({ sourceRoot: repoRoot,
        evidenceBoundaryRoot: resolve(repoRoot, value) });
    } else if (arg === '--module') {
      const moduleName = rawArgs[index + 1] ?? null;
      if (!moduleName || moduleName.startsWith('--')) {
        throw new Error('build:all 必须显式提供 --module <registry profile>');
      }
      parsed.module = moduleName;
      index += 1;
    } else if (arg.startsWith('--module=')) {
      parsed.module = arg.slice('--module='.length);
    } else {
      throw new Error(`unknown build:all argument: ${arg}`);
    }
  }
  const hasModule = Boolean(parsed.module);
  const hasCandidateManifest = typeof parsed.candidateManifest === 'string' && parsed.candidateManifest.length > 0;
  if (hasModule && hasCandidateManifest) {
    throw new Error('build:all --module 与 --candidate-manifest 必须二选一');
  }
  if (!hasModule && !hasCandidateManifest) {
    throw new Error('build:all 必须显式提供 --module 或 --candidate-manifest');
  }
  if (hasCandidateManifest) {
    if (!parsed.outputRoot) throw new Error('build:all candidate mode 必须显式提供 --output-root');
    if (parsed.mode || parsed.candidateId) throw new Error('candidate mode 的布局身份由 candidate manifest 确定');
    validateMaterializationRoots(parsed.outputRoot, repoRoot);
    if (typeof parsed.candidateManifest === 'string') resolveCandidateManifestPath(parsed.candidateManifest, parsed.outputRoot, true);
    return parsed;
  }
  if (parsed.outputRoot) validateMaterializationRoots(parsed.outputRoot, repoRoot);
  if (parsed.ciEvidenceBoundaryRoot || parsed.ciReuseEvidencePath) throw new Error('CI 证据选项仅适用于 candidate mode');
  parsed.module = assertSupportedReleaseModule(parsed.module);
  return parsed;
}

export function readCandidateManifest(candidateManifest, {
  rootDir = repoRoot,
  registry = loadModulesRegistry({ rootDir }),
  expectedVersion = '2.0.0',
} = {}) {
  const manifest = typeof candidateManifest === 'string'
    ? readManifestFile(candidateManifest, rootDir)
    : candidateManifest;
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('candidate manifest 必须是 JSON object');
  }
  const version = manifest.releaseVersion ?? manifest.version;
  if (version !== expectedVersion) throw new Error(`candidate manifest version 必须为 ${expectedVersion}`);
  if (!['cutover-applied', 'final-candidate-ready'].includes(manifest.status)) {
    throw new Error(`candidate manifest status 无效：${manifest.status ?? '<missing>'}`);
  }
  if (manifest.againstVersion !== '0.8.0' || manifest.candidateInputs?.againstVersion !== manifest.againstVersion) {
    throw new Error('candidate manifest baseline 必须冻结为0.8.0');
  }
  if (!/^[0-9a-f]{64}$/u.test(manifest.manifestDigest ?? '')) {
    throw new Error('candidate manifest manifestDigest 缺失或无效');
  }
  const { manifestDigest: _manifestDigest, ...manifestWithoutDigest } = manifest;
  if (manifest.manifestDigest !== sha256OfCanonicalJson(manifestWithoutDigest)) {
    throw new Error('candidate manifest manifestDigest 漂移');
  }
  if (!/^[0-9a-f]{40}$/u.test(manifest.sourceCommit ?? '') || manifest.sourceCommit === '0'.repeat(40)) {
    throw new Error('candidate manifest sourceCommit 缺失或无效');
  }
  if (manifest.dirtyState?.boundToCommit !== true || manifest.dirtyState?.sourceCommit !== manifest.sourceCommit) {
    throw new Error('candidate manifest 未绑定 clean source commit');
  }
  assertNonEmpty(manifest.candidateId, 'candidateId');
  assertNonEmpty(manifest.cutoverDigest, 'cutoverDigest');
  assertNonEmpty(manifest.sourceTreeDigest, 'sourceTreeDigest');
  assertNonEmpty(manifest.generationRunId, 'generationRunId');
  assertDigestMap(manifest.sourceDigestMap, 'sourceDigestMap');
  assertDigestMap(manifest.idlDigestMap, 'idlDigestMap');
  if (JSON.stringify(Object.keys(manifest.sourceDigestMap).sort()) !== JSON.stringify(Object.keys(manifest.idlDigestMap).sort())) {
    throw new Error('candidate manifest source/IDL digest map unit 集合不一致');
  }
  if (manifest.aggregateSourceDigest !== sha256OfCanonicalJson(manifest.sourceDigestMap)) {
    throw new Error('candidate manifest aggregateSourceDigest 漂移');
  }
  if (manifest.aggregateIdlDigest !== sha256OfCanonicalJson(manifest.idlDigestMap)) {
    throw new Error('candidate manifest aggregateIdlDigest 漂移');
  }

  const activeRegistry = loadModulesRegistry({ registry });
  const registryProfiles = resolveProfiles(activeRegistry.activeProfiles, activeRegistry);
  const manifestProfiles = manifest.requiredProfiles;
  if (!Array.isArray(manifestProfiles) || manifestProfiles.length !== registryProfiles.length) {
    throw new Error('candidate manifest requiredProfiles 与 modules.json readback 不一致');
  }
  for (const expected of registryProfiles) {
    const actual = manifestProfiles.find((profile) => profile?.profile === expected.name);
    if (!actual || !Array.isArray(actual.contractUnits) || new Set(actual.contractUnits).size !== actual.contractUnits.length) {
      throw new Error(`candidate manifest requiredProfiles 缺少 ${expected.name} 或 contractUnits 无效`);
    }
    if (actual.contractUnits.some((unit) => typeof unit !== 'string' || unit.trim().length === 0)
        || JSON.stringify([...actual.contractUnits].sort()) !== JSON.stringify([...expected.moduleNames].sort())) {
      throw new Error(`candidate manifest profile ${expected.name} contractUnits 与 modules.json readback 不一致`);
    }
  }

  const coverage = manifest.receiptCoverageDigestMap;
  const coverageKeys = ['caseAllocation', 'contract', 'cutover', 'final', 'modules', 'ofstd'];
  if (!coverage || typeof coverage !== 'object') throw new Error('candidate manifest receiptCoverageDigestMap 缺失');
  for (const key of coverageKeys.filter((key) => key !== 'final')) {
    assertNonEmpty(coverage[key], `receiptCoverageDigestMap.${key}`);
  }
  if (manifest.status === 'cutover-applied' && coverage.final !== null) {
    throw new Error('cutover-applied candidate 不得提前写 final coverage');
  }
  const inputs = manifest.candidateInputs;
  if (!inputs || typeof inputs !== 'object') throw new Error('candidate manifest candidateInputs 缺失');
  for (const key of ['candidateId', 'postCutoverSourceTreeDigest', 'cutoverDigest', 'version', 'toolchain', 'requiredProfiles', 'receiptCoverageDigestMap']) {
    if (key === 'toolchain' || key === 'requiredProfiles' || key === 'receiptCoverageDigestMap') {
      if (!inputs[key] || typeof inputs[key] !== 'object') throw new Error(`candidateInputs.${key} 缺失`);
    } else assertNonEmpty(inputs[key], `candidateInputs.${key}`);
  }
  if (inputs.candidateId !== manifest.candidateId || inputs.cutoverDigest !== manifest.cutoverDigest
      || inputs.postCutoverSourceTreeDigest !== manifest.sourceTreeDigest || inputs.version !== expectedVersion) {
    throw new Error('candidateInputs 与 candidate manifest 身份或 digest 不一致');
  }
  const inputProfiles = inputs.requiredProfiles;
  if (!Array.isArray(inputProfiles) || inputProfiles.length !== manifestProfiles.length) {
    throw new Error('candidateInputs.requiredProfiles 缺失或与 candidate manifest 不一致');
  }
  for (const profile of manifestProfiles) {
    const inputProfile = inputProfiles.find((item) => item?.profile === profile.profile);
    if (!inputProfile || JSON.stringify([...(inputProfile.contractUnits ?? [])].sort()) !== JSON.stringify([...profile.contractUnits].sort())) {
      throw new Error(`candidateInputs.requiredProfiles.${profile.profile} 与 candidate manifest 不一致`);
    }
  }
  if (inputs.receiptCoverageDigestMap.caseAllocation !== coverage.caseAllocation) {
    throw new Error('candidateInputs.receiptCoverageDigestMap.caseAllocation 漂移');
  }
  const receiptByCoverage = { contract: 'contractReceipt', cutover: 'cutoverReceipt', modules: 'moduleReceipt', ofstd: 'ofstdReceipt' };
  if (!manifest.receipts || typeof manifest.receipts !== 'object') throw new Error('candidate manifest receipts 缺失');
  for (const [coverageKey, receiptKey] of Object.entries(receiptByCoverage)) {
    const receipt = manifest.receipts[receiptKey];
    if (!receipt || typeof receipt !== 'object') throw new Error(`candidate manifest receipts.${receiptKey} 缺失`);
    assertNonEmpty(receipt.path, `receipts.${receiptKey}.path`);
    assertNonEmpty(receipt.receiptDigest, `receipts.${receiptKey}.receiptDigest`);
    if (receipt.coverageDigest !== undefined && receipt.coverageDigest !== coverage[coverageKey]) {
      throw new Error(`receipts.${receiptKey}.coverageDigest 与 coverage chain 不一致`);
    }
  }
  const cutoverReadyReceipt = manifest.receipts.cutoverReadyReceipt;
  if (!cutoverReadyReceipt?.path || !cutoverReadyReceipt?.receiptDigest) {
    throw new Error('candidate manifest receipts.cutoverReadyReceipt 缺失');
  }
  if (manifest.status === 'cutover-applied' && manifest.receipts.finalReceipt !== null) {
    throw new Error('cutover-applied candidate 不得提前写 finalReceipt');
  }
  const caseReceipt = manifest.receipts.caseAllocationReceipt;
  if (caseReceipt !== undefined && (!caseReceipt.path || !caseReceipt.receiptDigest)) {
    throw new Error('candidate manifest caseAllocation receipt 无效');
  }
  return {
    manifest,
    registry,
    requiredProfiles: manifestProfiles.map(({ profile, contractUnits }) => ({
      profile,
      contractUnits: [...contractUnits],
    })),
  };
}

export function buildCandidateStagePlan({ version, against = null, candidateManifest, outputRoot, ciReuseEvidencePath,
  ciEvidenceBoundaryRoot, outputTarget, sourceRoot = repoRoot, registry = loadModulesRegistry({ rootDir: sourceRoot }) }) {
  if (version !== '2.0.0') throw new Error('candidate-manifest mode 只接受 --version 2.0.0');
  if (typeof outputRoot !== 'string' || !outputRoot) {
    throw new Error('candidate stage plan 必须显式绑定 fresh --output-root');
  }
  outputRoot = resolve(outputRoot);
  sourceRoot = resolve(sourceRoot);
  validateMaterializationRoots(outputRoot, sourceRoot);
  const candidatePath = resolveCandidateManifestPath(candidateManifest, outputRoot, true);
  const readback = readCandidateManifest(candidatePath, { registry, rootDir: outputRoot, expectedVersion: '2.0.0' });
  const { manifest } = readback;
  const outputLayout = resolveOfslOutputLayoutBinding({
    sourceRoot,
    args: ['--output-root', outputRoot, '--mode', 'release', '--candidate-id', manifest.candidateId, ...(outputTarget ? ['--output-target', outputTarget] : [])],
  });
  assertOfslBuildPlatformSelection(outputLayout, { completeDelivery: true });
  const layout = outputLayout.paths;
  const layoutArgs = ['--output-root', outputRoot, '--mode', 'release', '--candidate-id', manifest.candidateId, '--output-target', layout.outputTarget];
  const ciDefinitions = ciStagesForLayout({ layout: outputLayout, sourceRoot });
  const producedProfiles = [...new Set(ciDefinitions.map((stage) => stage.requiredBuildProfile).filter(Boolean))];
  const ciStageNames = new Set(ciDefinitions.map((stage) => typeof stage === 'string' ? stage : stage.name));
  const effectiveAgainst = against ?? manifest.againstVersion;
  if (effectiveAgainst !== manifest.againstVersion) {
    throw new Error(`candidate --against=${effectiveAgainst} 与 manifest baseline=${manifest.againstVersion} 不一致`);
  }
  const activeFailures = [];
  const activeUnits = listActiveModuleNames(activeFailures, { registry });
  if (activeFailures.length > 0) {
    throw new Error(`candidate active modules registry 无效：${activeFailures.join('；')}`);
  }
  const candidateUnits = [...new Set([
    ...activeUnits,
    ...readback.requiredProfiles.flatMap(({ contractUnits }) => contractUnits),
  ])].sort((left, right) => (
    Number(right === 'foundation') - Number(left === 'foundation')
      || (left < right ? -1 : left > right ? 1 : 0)
  ));
  const stages = [
    functionStage('candidate:preflight', () => {
      const nativeCoverage = bindCandidateNativeCoverageToolchain(manifest);
      console.log(`[build:all] Native 覆盖工具绑定：${JSON.stringify(nativeCoverage)}`);
      bindCandidateToolOwnerRoot(process.env, { expectedToolchain: manifest.toolchain, root: sourceRoot });
      Object.assign(process.env, createOfslOutputLayoutEnvironment(outputLayout));
      const current = readCandidateManifest(manifest, { registry, rootDir: sourceRoot, expectedVersion: '2.0.0' });
      initializeCandidateDirtyState({
        rootDir: sourceRoot,
        candidateId: current.manifest.candidateId,
        sourceCommit: current.manifest.sourceCommit,
        layout: outputLayout,
      });
      return current;
    }),
    nodeStage('clean:generated', [
      'scripts/clean/clean-generated.mjs',
      ...layoutArgs,
      ...candidateUnits.flatMap((unit) => ['--module', unit]),
    ]),
    nodeStage('emit:compiler', [
      'scripts/compiler/compile-dsl.mjs',
      ...candidateUnits.flatMap((unit) => ['--module', unit]),
      '--profile', 'v2',
    ]),
    nodeStage('emit:generator', [
      'scripts/generator/generate-from-idl.mjs',
      '--out-dir', outputRoot,
      '--mode', 'release',
      '--candidate-id', manifest.candidateId,
    ]),
    nodeStage('candidate:generator-observations', [
      'scripts/generator/generate-from-idl.mjs', '--candidate-manifest',
      '--out-dir', outputRoot,
      '--mode', 'release',
      '--candidate-id', manifest.candidateId,
    ]),
    nodeStage('check:foundation-version', ['tests/ofstd/check-abi-capability.mjs', `--expected-version=${version}`]),
    ...producedProfiles.map((profile) => nodeStage(`profile:${profile}:pack:sdk`,
      [...buildProfileCommands(profile, version, sourceRoot, process.env, outputLayout)[0].args, '--skip-clean'])),
    npmStage('ci', [
      'run', 'ci', '--',
      '--execution-evidence',
      '--evidence-parent', resolve(outputRoot, 'reports/ci'),
      '--execution-reference-output', resolve(outputRoot, 'reports/build/ci-execution-reference.json'),
      ...(ciReuseEvidencePath ? ['--reuse-evidence', ciReuseEvidencePath] : []),
      ...(ciEvidenceBoundaryRoot ? ['--evidence-boundary-root', ciEvidenceBoundaryRoot] : []),
      ...layoutArgs,
    ]),
    nodeStage('pack:codegen-kit', ['scripts/tooling/pack-codegen-kit.mjs', '--output-root', outputRoot]),
  ];
  const baselineOptions = {
    fileExistsFn: (path) => existsSync(resolve(sourceRoot, path)),
    readDirectoryFn: (path, opts) => readdirSync(resolve(sourceRoot, relative(repoRoot, path)), opts),
  };
  for (const profile of readback.requiredProfiles) {
    const profileAgainst = profile.profile === 'ofstd'
      ? effectiveAgainst
      : listBaselineVersions(profile.profile, baselineOptions).at(-1) ?? null;
    const deliveryRoot = resolve(layout.sdk, 'modules', profile.profile);
    const modulePlan = buildModuleStagePlan({ version, against: profileAgainst, module: profile.profile, deliveryRoot, sourceRoot });
    for (const stage of modulePlan.stages) {
      if (stage.name === 'pack:codegen-kit') continue;
      if (ciStageNames.has(stage.name) || stage.name === 'pack:sdk' && producedProfiles.includes(profile.profile)) continue;
      const nodeArgs = [...stage.nodeArgs];
      if (
        ['test:crypto-wasm', 'test:crypto-native', 'test:ofstd-native', 'test:ofstd-wasm'].includes(stage.name)
        || stage.name.startsWith('test:matrix:')
      ) {
        nodeArgs.push(
          `--output-root=${outputRoot}`,
          '--mode=release',
          `--candidate-id=${manifest.candidateId}`,
        );
      }
      if (['pack:sdk', 'check:release'].includes(stage.name) && !nodeArgs.includes('--reuse-validated-build')) {
        nodeArgs.push('--reuse-validated-build');
      }
      if (stage.name === 'pack:sdk') nodeArgs.push(...layoutArgs);
      if (stage.name === 'check:release' && !nodeArgs.some((arg) => arg.startsWith('--candidate-manifest='))) {
        nodeArgs.push(`--candidate-manifest=${resolve(outputRoot, 'reports/migrations/v2/candidate-manifest.json')}`);
      }
      if (stage.name === 'check:release') nodeArgs.push(`--output-root=${outputRoot}`);
      if (['artifact:install-smoke', 'browser:chromium-wasm', 'test:ofstd-consumer', 'foundation:install-smoke'].includes(stage.name)) {
        nodeArgs.push('--artifact-root', layout.packages);
      }
      if (stage.name === 'materialize:sdk') {
        if (!nodeArgs.includes('--skip-build')) nodeArgs.push('--skip-build');
        nodeArgs.push('--artifact-root', layout.packages);
        nodeArgs.push('--output-root', outputRoot);
        nodeArgs.push('--mode', 'release', '--candidate-id', manifest.candidateId);
      }
      if (profile.profile === 'ofstd' && stage.name === 'check:release') {
        stages.push(nodeStage('profile:ofstd:fresh-offline-consumers', [
          'tests/ofstd/release/check-fresh-offline-consumers.mjs',
          '--version', version,
          '--module', 'ofstd',
          '--delivery-root', resolve(layout.sdk, 'modules/ofstd'),
          '--candidate-id', manifest.candidateId,
          '--expected-commit', manifest.sourceCommit,
          '--output-root', outputRoot,
          '--artifact-root', layout.packages,
          '--receipt-output', resolve(outputRoot, 'reports/release', version, 'ofstd-fresh-offline-consumers-receipt.json'),
        ]));
      }
      stages.push({ ...stage, name: `profile:${profile.profile}:${stage.name}`, nodeArgs, profile: profile.profile, reuseGenerated: true });
    }
  }
  stages.push({ name: 'aiaudit', command: 'aiaudit', commandArgs: ['audit'] });
  return {
    mode: 'candidate-manifest',
    candidateId: manifest.candidateId,
    sourceCommit: manifest.sourceCommit,
    releaseModule: 'foundation',
    sdkProfile: 'ofstd',
    requiredProfiles: readback.requiredProfiles,
    againstVersion: effectiveAgainst,
    outputRoot,
    outputLayout,
    stages,
  };
}

export function bindCandidateNativeCoverageToolchain(manifest, options = {}) {
  const frozenDigest = manifest?.toolchainVersions?.nativeCoverageDigest;
  if (!/^[0-9a-f]{64}$/u.test(frozenDigest ?? '')) {
    throw new Error('candidate nativeCoverageDigest 缺失或无效');
  }
  const actual = collectNativeCoverageToolchain(options);
  if (actual.digest !== frozenDigest) {
    throw new Error('candidate nativeCoverageDigest 与实际 Native 覆盖工具不一致');
  }
  return actual;
}

export function bindCandidateToolOwnerRoot(environment = process.env, {
  verifyPaths = true,
  expectedToolchain = null,
  root = repoRoot,
} = {}) {
  if (verifyPaths) {
    const candidateBinding = Boolean(expectedToolchain);
    const selected = resolveOfslBuildToolEnvironment({
      root,
      environment,
      browser: 'chromium',
      browsers: candidateBinding ? ['chromium', 'firefox', 'webkit'] : null,
      expectedEmscriptenVersion: candidateBinding ? EXTERNAL_MANAGED_EMSDK_VERSION : null,
    });
    Object.assign(environment, selected.env);
    if (expectedToolchain) assertSelectedOfslBuildToolchainMatches(expectedToolchain, selected, root);
    return { managedToolsRoot: selected.managedToolsRoot, sourceRepoRoot: selected.sourceRepoRoot };
  }
  const managedToolsRoot = environment.OPENFSN_MANAGED_TOOLS_ROOT;
  if (!managedToolsRoot || !isAbsolute(managedToolsRoot)) {
    throw new Error('candidate 必须显式提供 absolute OPENFSN_MANAGED_TOOLS_ROOT');
  }
  const normalizedToolsRoot = resolve(managedToolsRoot);
  const tempRoot = dirname(normalizedToolsRoot);
  if (basename(normalizedToolsRoot).toLowerCase() !== 'tools' || basename(tempRoot).toLowerCase() !== 'temp') {
    throw new Error(`candidate managed tools 必须位于受管 temp/tools：${normalizedToolsRoot}`);
  }
  const ownerRoot = dirname(tempRoot);
  const required = [
    'EMSDK', 'EMCC', 'EMXX',
    'OPENFSN_TYPESCRIPT_ROOT', 'OPENFSN_TYPESCRIPT_TSC',
    'OPENFSN_TYPESCRIPT_TREE_SHA256', 'OPENFSN_TYPESCRIPT_VERSION',
  ];
  const missing = required.filter((name) => !environment[name]);
  if (missing.length > 0) throw new Error(`candidate managed tool env 缺失：${missing.join(', ')}`);
  assertManagedToolPath(environment.EMSDK, normalizedToolsRoot, 'EMSDK', verifyPaths, 'directory');
  assertManagedToolPath(environment.EMCC, environment.EMSDK, 'EMCC', verifyPaths, 'file');
  assertManagedToolPath(environment.EMXX, environment.EMSDK, 'EMXX', verifyPaths, 'file');
  assertManagedToolPath(environment.OPENFSN_TYPESCRIPT_ROOT, normalizedToolsRoot,
    'OPENFSN_TYPESCRIPT_ROOT', verifyPaths, 'directory');
  assertManagedToolPath(environment.OPENFSN_TYPESCRIPT_TSC, environment.OPENFSN_TYPESCRIPT_ROOT,
    'OPENFSN_TYPESCRIPT_TSC', verifyPaths, 'file');
  if (!/^[0-9a-f]{64}$/u.test(environment.OPENFSN_TYPESCRIPT_TREE_SHA256)) {
    throw new Error('OPENFSN_TYPESCRIPT_TREE_SHA256 必须为 64 位小写 sha256');
  }
  if (!/^\d+\.\d+\.\d+$/u.test(environment.OPENFSN_TYPESCRIPT_VERSION)) {
    throw new Error('OPENFSN_TYPESCRIPT_VERSION 必须为 semver');
  }
  if (basename(resolve(environment.OPENFSN_TYPESCRIPT_ROOT)) !== `typescript-${environment.OPENFSN_TYPESCRIPT_VERSION}`) {
    throw new Error('OPENFSN_TYPESCRIPT_ROOT 目录版本与 OPENFSN_TYPESCRIPT_VERSION 不一致');
  }
  environment.OPENFSN_MANAGED_TOOLS_ROOT = normalizedToolsRoot;
  environment.OPENFSN_SOURCE_REPO_ROOT = ownerRoot;
  return { managedToolsRoot: normalizedToolsRoot, sourceRepoRoot: ownerRoot };
}

function assertManagedToolPath(path, parent, label, verifyPaths, expectedType) {
  if (!isAbsolute(path)) throw new Error(`${label} 必须为绝对路径`);
  const normalized = resolve(path);
  const normalizedParent = resolve(parent);
  if (!normalized.startsWith(`${normalizedParent}${sep}`)) throw new Error(`${label} 必须位于 ${normalizedParent} 下`);
  if (!verifyPaths) return;
  if (!existsSync(normalized)) throw new Error(`${label} 路径不存在：${normalized}`);
  const stats = statSync(normalized);
  if (expectedType === 'file' ? !stats.isFile() : !stats.isDirectory()) {
    throw new Error(`${label} 路径类型错误：${normalized}`);
  }
}

function readManifestFile(manifestPath, rootDir) {
  const absolutePath = resolve(rootDir, manifestPath);
  if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) throw new Error(`candidate manifest 文件不存在或不是普通文件：${manifestPath}`);
  try { return JSON.parse(readFileSync(absolutePath, 'utf8')); } catch (error) { throw new Error(`candidate manifest JSON 无效：${error.message}`); }
}

function assertNonEmpty(value, label) {
  if ((typeof value !== 'string' && typeof value !== 'object') || value === null || (typeof value === 'string' && value.trim().length === 0)) {
    throw new Error(`candidate manifest ${label} 缺失或为空`);
  }
}

function assertDigestMap(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length === 0) throw new Error(`candidate manifest ${label} 缺失或为空`);
  for (const [key, digest] of Object.entries(value)) {
    if (!key || typeof digest !== 'string' || !/^[0-9a-f]{64}$/u.test(digest)) {
      throw new Error(`candidate manifest ${label}.${key} 无效`);
    }
  }
}

export function buildModuleStagePlan({version,against=null,module:moduleName,deliveryRoot:requestedDeliveryRoot=null,outputRoot,mode,candidateId,outputTarget,environment,sourceRoot=repoRoot}) {
  const releaseModule = assertSupportedReleaseModule(moduleName, { rootDir: sourceRoot });
  const sdkProfile = releaseModule === 'foundation' ? 'ofstd' : releaseModule;
  const outputLayout = requestedDeliveryRoot ? null : resolveModuleBuildLayout({ version, outputRoot, mode, candidateId, outputTarget, sourceRoot, environment });
  const deliveryRoot = requestedDeliveryRoot ?? buildDeliveryRoot(version, sdkProfile, outputLayout);
  const artifactArgs = outputLayout ? ['--artifact-root', outputLayout.paths.packages] : [];
  const moduleStages = releaseModule === 'crypto'
    ? [
      nodeStage('test:crypto-wasm', ['tests/crypto/check-crypto-wasm.mjs']),
      nodeStage('test:crypto-native', ['tests/crypto/check-crypto-native.mjs']),
      nodeStage('test:matrix:crypto', ['tests/framework/matrix-runner.mjs', 'crypto']),
    ]
    : releaseModule === 'filesystem'
      ? [nodeStage('test:matrix:filesystem', ['tests/framework/matrix-runner.mjs', 'filesystem', '--build'])]
      : releaseModule === 'logger'
        ? [nodeStage('test:matrix:logger', ['tests/framework/matrix-runner.mjs', 'logger', '--build'])]
        : releaseModule === 'database'
          ? [nodeStage('test:matrix:database', ['tests/framework/matrix-runner.mjs', 'database', '--adapter=cpp', '--adapter-deadline-ms=10000', '--build'])]
          : releaseModule === 'foundation'
            ? [
              nodeStage('test:ofstd-native', ['tests/ofstd/native/check-native.mjs', '--build']),
              nodeStage('test:ofstd-wasm', ['tests/ofstd/wasm/check-wasm.mjs', '--build']),
              nodeStage('test:ofstd-matrix', ['tests/modules/ofstd/check-matrix.mjs']),
            ]
            : (() => { throw new Error(`build:all release plan is not defined for module: ${releaseModule}`); })();
  const stagesForDelivery = [
    nodeStage('pack:sdk', ['scripts/sdk/pack.mjs', '--module', sdkProfile, '--release-version', version, '--validation-snapshot']),
    nodeStage('pack:codegen-kit', ['scripts/tooling/pack-codegen-kit.mjs']),
    nodeStage('materialize:sdk', ['scripts/sdk/materialize-delivery.mjs', '--module', sdkProfile, '--release-version', version, '--delivery-root', deliveryRoot, ...artifactArgs]),
    ...(releaseModule === 'foundation'
      ? [nodeStage('test:ofstd-consumer', ['tests/ofstd/consumer/check-fresh-offline.mjs', '--release-version', version, '--delivery-root', deliveryRoot, ...artifactArgs])]
      : []),
    nodeStage('artifact-version-consistency', ['scripts/quality/check-version-sync.mjs', '--version', version, '--require-materialized', '--module', sdkProfile, '--delivery-root', deliveryRoot]),
    ...(releaseModule === 'foundation'
      ? [nodeStage('foundation:install-smoke', ['tests/build/check-foundation-consumer-install.mjs', '--version', version, ...artifactArgs])]
      : []),
    nodeStage('artifact:install-smoke', ['tests/build/check-independent-install.mjs', '--version', version, '--module', sdkProfile, ...artifactArgs]),
    ...(releaseModule === 'crypto'
      ? [nodeStage('browser:chromium-wasm', ['tests/browser/check-crypto-wasm-chromium.mjs', '--version', version, ...artifactArgs])]
      : releaseModule === 'database'
        ? [nodeStage('browser:database-opfs', ['tests/database/wasm/checkDatabaseWebOpfs.mjs', '--delivery-root', deliveryRoot])]
        : []),
    nodeStage('check:release', [
      'scripts/release/release-gate.mjs',
      version,
      ...(against ? [`--against=${against}`] : []),
      `--module=${releaseModule}`,
      `--delivery-root=${deliveryRoot}`,
      ...(outputLayout ? [`--output-root=${outputLayout.paths.outputBaseRoot}`] : []),
    ]),
  ];
  return { releaseModule, sdkProfile, deliveryRoot, ...(outputLayout ? { outputLayout } : {}), stages: [...moduleStages, ...stagesForDelivery] };
}

function nodeStage(name, nodeArgs) {
  return { name, nodeArgs };
}

function npmStage(name, commandArgs) {
  const invocation = ciNpmInvocation();
  return { name, command: invocation.defaultCommand, commandArgs: [...invocation.defaultArgsPrefix, ...commandArgs], shell: false };
}

function functionStage(name, fn) {
  return { name, run: fn };
}

function runPlanStage(stage, layout, ciContext) {
  let ciExecution;
  if (typeof stage.run === 'function') {
    runFunctionStage(stage.name, stage.run);
  } else if (stage.command) {
    runStage(stage.name, () => {
      runCommand(stage.command, stage.commandArgs, { shell: stage.shell ?? process.platform === 'win32' });
      if (stage.name === 'ci') {
        const reference = JSON.parse(readFileSync(resolve(layout.paths.outputBaseRoot, 'reports/build/ci-execution-reference.json'), 'utf8'));
        ciExecution = verifyOfslCiExecution({ sourceRoot: repoRoot, reference, layout });
        if (!ciExecution.executionComplete) throw new Error(`CI 执行证据不完整：${ciExecution.executionIncompleteReasons.join('；')}`);
        ciContext.args = captureCandidateCiEnvironmentArgs();
        return { ciExecution };
      }
      return null;
    });
  } else {
    runNodeStage(stage.name, [...stage.nodeArgs, ...(stage.name.endsWith(':check:release') ? ciContext.args : [])]);
  }
  recordCandidateDirtyState({ rootDir: repoRoot, layout });
  recordCandidateStagePassed({ rootDir: repoRoot, layout, stageName: stage.name });
  if (stage.name === 'ci') recordValidatedCiBuildProfiles(ciExecution);
}

function runNodeStage(name, nodeArgs) {
  runStage(name, () => runCommand(process.execPath, nodeArgs, { shell: false }));
}

function runToolStage(name, command, commandArgs) {
  runStage(name, () => runCommand(command, commandArgs, { shell: process.platform === 'win32' }));
}

function runFunctionStage(name, fn) {
  runStage(name, fn);
}

function runStage(name, fn) {
  const stage = { name, status: 'running', startedAt: new Date().toISOString() };
  stages.push(stage);
  const started = Date.now();
  console.log(`[build:all] ${name}`);
  try {
    Object.assign(stage, fn());
    stage.status = 'passed';
  } catch (error) {
    stage.status = 'failed';
    stage.error = error.message;
    throw error;
  } finally {
    stage.durationMs = Date.now() - started;
    stage.finishedAt = new Date().toISOString();
  }
}

function runCommand(command, commandArgs, options) {
  const result = spawnSync(command, commandArgs, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: options.shell,
    stdio: 'inherit',
  });
  if (result.error) {
    throw new Error(`command failed to start: ${command} ${commandArgs.join(' ')}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`command exited ${result.status}: ${command} ${commandArgs.join(' ')}`);
  }
}

function assertRepositoryVersion(version) {
  const repositoryVersion = readRepositoryVersion();
  if (repositoryVersion !== version) {
    throw new Error(`openfsn.package.json 中的产品版本 ${repositoryVersion} 与 --version ${version} 不一致`);
  }
}

function assertReportsGoverned() {
  const result = spawnSync('git', ['status', '--short', '--', 'reports'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  if (result.error) {
    throw new Error(`git status reports failed: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`git status reports exited ${result.status}: ${(result.stderr ?? '').trim()}`);
  }
  const status = (result.stdout ?? '').trim();
  if (status.length > 0) {
    throw new Error(`reports/ is not governed before AIAudit:\n${status}`);
  }
}

export function releaseBindingOptionsForBuildReport(modulePlan = null) {
  const options = { rootDir: repoRoot };
  if (modulePlan?.mode === 'candidate-manifest') {
    options.commit = modulePlan.sourceCommit;
  }
  return options;
}

function writeBuildReport(status, error = null, modulePlan = null) {
  return writeBuildReportFile({
    status,
    error,
    args,
    stages,
    startedAt,
    repoRoot,
    layout: modulePlan?.outputLayout,
    releaseBindingOptions: releaseBindingOptionsForBuildReport(modulePlan),
  });
}

function toRepoPath(path) {
  return path.slice(repoRoot.length + 1).replaceAll('\\', '/');
}
