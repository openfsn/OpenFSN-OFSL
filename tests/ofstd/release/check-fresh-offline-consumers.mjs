#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadSdkTargetsRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';
import { ofstdReleaseConfigurationAtRoot } from '../../../scripts/release/lib/release-binding.mjs';
import {
  buildOfstdSdkPackagePlan,
  validateDeliveryManifest,
} from '../../../scripts/release/lib/sdk-package-artifacts.mjs';
import { resolveReleaseOutputLayout } from '../../../scripts/release/lib/ofsl-release-layout.mjs';
import { createOfslOutputLayoutEnvironment } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { loadOfslPackagePlan } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import {
  repoRoot,
  sha256OfCanonicalJson,
  writeCanonicalJson,
} from '../../../scripts/release/lib/release-utils.mjs';
import {
  buildFreshOfflineConsumerPlan,
  validateFreshOfflineObservation,
} from './fresh-offline-consumers-model.mjs';
import {
  buildFreshOfflineCandidateBinding,
  buildFreshOfflineFormalBinding,
  buildFreshOfflineCommands,
  calculateFreshOfflineReceiptDigests,
  calculateExternalReceiptEvidence,
  parseFreshOfflineArgs,
  verifyFreshOfflineConsumerReceipt,
  writeCandidateFreshOfflineReceipt,
  writeFormalFreshOfflineReceipt,
} from './fresh-offline-consumers-receipt.mjs';
export { buildFreshOfflineCommands } from './fresh-offline-consumers-receipt.mjs';
import {
  inspectInstalledPackages,
  validateDeliverySurfaces,
} from './fresh-offline-consumers-inspection.mjs';
import {
  buildNativeSmokeSource,
  buildSmokeSource,
} from './fresh-offline-consumers-smoke-source.mjs';
import { buildCNativeSmokeSource } from './fresh-offline-consumers-c-smoke-source.mjs';
import { resolvePnpmPackageManager } from '../../framework/pnpmOfficial.mjs';
import {
  assertInside,
  assertNoExternalDependencyPaths,
  assertTempPath,
  buildIsolatedEnvironment,
  buildPnpmInstallInvocation,
  collectExportPaths,
  copyDirectory,
  copyPackageArtifacts,
  createEmptyDirectory,
  createFreshRunRoot,
  findFileByName,
  isPackageRelativePath,
  parseSmokeMissingResources,
  parseSmokeReceipt,
  runNodeCommand,
  runPnpmInstall,
  scanFreshTree,
  scanStagedPackageContents,
  stripBuilderToolchainEnvironment,
  validateOfflineTgzDependencies,
  assertPnpmNodeModulesLinksInside,
} from './fresh-offline-consumers-io.mjs';
import { RECEIPT_STATUS_GO, RECEIPT_TYPES } from '../../../scripts/release/lib/receipt-contract.mjs';
import {
  buildNativeConsumerCMake,
  buildNativeConsumerUnitPlans,
  nativePlatformSpec,
  resolveNativeConsumerPlatform,
} from './native-consumer-plan.mjs';
import {
  resolveNativeConsumerToolchain,
  stripNativeConsumerExecutionEnvironment,
  stripNativeConsumerToolchainEnvironment,
} from './native-consumer-toolchain.mjs';

export {
  buildNativeConsumerCMake,
  buildNativeConsumerUnitPlans,
  nativePlatformSpec,
  resolveNativeConsumerPlatform,
} from './native-consumer-plan.mjs';

// WHY：正式 lane 由受控 pnpm helper 执行 offline tgz 安装；target 固定在 sandbox，workspace linking 与 install scripts 禁用。
export {
  assertInside,
  assertNoExternalDependencyPaths,
  assertTempPath,
  buildIsolatedEnvironment,
  buildPnpmInstallInvocation,
  collectExportPaths,
  copyDirectory,
  copyPackageArtifacts,
  createEmptyDirectory,
  createFreshRunRoot,
  findFileByName,
  isPackageRelativePath,
  parseSmokeMissingResources,
  parseSmokeReceipt,
  runNodeCommand,
  runPnpmInstall,
  scanFreshTree,
  scanStagedPackageContents,
  stripBuilderToolchainEnvironment,
  validateOfflineTgzDependencies,
  assertPnpmNodeModulesLinksInside,
};

const DEFAULT_VERSION = '1.0.0';
const MODULE_NAME = 'ofstd';
const CHECK_TIMEOUT = 45 * 60 * 1000;

export function runFreshOfflineAcceptance({
  version = DEFAULT_VERSION,
  moduleName = MODULE_NAME,
  deliveryRoot = null,
  root = repoRoot,
  spawn = spawnSync,
  readGit = readGitState,
  writeReceipt = writeCanonicalJson,
  makeRunRoot = createFreshRunRoot,
  artifactRoot = null,
  candidateBinding = null,
  formalBinding = null,
  receiptOutput = null,
} = {}) {
  const before = readGit(root, spawn);
  if (moduleName !== MODULE_NAME) return noGo(['唯一 fresh/offline consumer lane 只接受 module=ofstd']);
  if (candidateBinding && formalBinding) return noGo(['普通 release 与 candidate fresh 路径互斥']);
  if (typeof deliveryRoot !== 'string' || deliveryRoot.length === 0) return noGo(['fresh/offline formal lane 必须显式指定 --delivery-root；禁止回退到 dist/sdk']);
  const resolvedDeliveryRoot = resolve(root, deliveryRoot);
  assertTempDeliveryRoot(root, resolvedDeliveryRoot);
  let expectedCandidateBinding = null;
  let layout;
  try {
    layout = resolveReleaseOutputLayout({
      sourceRoot: root,
      outputRoot: candidateBinding || formalBinding ? resolve((candidateBinding ?? formalBinding).outputRoot ?? '') : root,
      args: candidateBinding || formalBinding ? ['--mode', 'release', '--candidate-id', (candidateBinding ?? formalBinding).candidateId] : [],
      environment: process.env,
    });
  } catch (error) {
    return noGo([error.message]);
  }
  const resolvedArtifactRoot = artifactRoot ? resolve(root, artifactRoot) : resolve(layout.paths.packages);
  let expectedSourceLayout = null;
  let formalReceiptOutput = null;
  if (candidateBinding) {
    try {
      expectedCandidateBinding = buildFreshOfflineCandidateBinding({
        root,
        version,
        candidateBinding,
        artifactRoot: resolvedArtifactRoot,
        deliveryRoot: resolvedDeliveryRoot,
        receiptOutput,
        layout,
      });
    } catch (error) {
      return noGo([error.message]);
    }
    if (before?.commit !== candidateBinding.sourceCommit) return noGo(['candidate fresh/offline source HEAD 与 manifest sourceCommit 不一致']);
    if (existsSync(receiptOutput)) return noGo([`candidate fresh/offline receipt 已存在，拒绝覆盖：${receiptOutput}`]);
  } else if (formalBinding) {
    try {
      if (artifactRoot || receiptOutput) throw new Error('普通 release fresh 的 artifact/receipt 路径只由唯一 layout 派生');
      expectedSourceLayout = buildFreshOfflineFormalBinding({ root, version, formalBinding, sourceCommit: before?.commit,
        artifactRoot: resolvedArtifactRoot, deliveryRoot: resolvedDeliveryRoot, layout });
      formalReceiptOutput = resolve(formalBinding.outputRoot, 'reports', 'release', version, 'ofstd-fresh-offline-consumers-receipt.json');
      if (existsSync(formalReceiptOutput)) throw new Error('普通 release fresh receipt 已存在，禁止覆盖');
    } catch (error) { return noGo([error.message]); }
  } else if (receiptOutput) {
    return noGo(['非 candidate fresh/offline lane 不接受 --receipt-output']);
  }
  if (!before?.commit || before.status === null) return noGo(['无法读取 source checkout git 状态，禁止写 fresh/offline receipt']);
  if (before.status !== '') return noGo([`source checkout 必须 clean，当前 dirty：${before.status}`]);

  const runRoot = makeRunRoot(root, version, before.commit);
  assertTempPath(root, runRoot);
  if (!existsSync(runRoot) || readdirSync(runRoot).length !== 0) return noGo([`fresh consumer runRoot 必须是本轮新建且为空：${runRoot}`]);
  try {
    const commandResults = [];
    const producerEnv = formalBinding ? createOfslOutputLayoutEnvironment(layout, process.env) : process.env;
    const isolatedProducerEnv = buildIsolatedEnvironment(producerEnv, runRoot, 'command-npm-cache');
    const isolatedConsumerEnv = stripBuilderToolchainEnvironment(isolatedProducerEnv);
    for (const command of buildFreshOfflineCommands(version, resolvedDeliveryRoot, {
      artifactRoot: resolvedArtifactRoot,
      candidateBinding,
      formalBinding,
    })) {
      const commandEnv = command.id === 'sdk-package-materialization' ? isolatedProducerEnv : isolatedConsumerEnv;
      const result = runNodeCommand(command.script, command.args, root, spawn, commandEnv);
      commandResults.push({ ...command, exitCode: result.exitCode, summary: result.summary });
      if (result.exitCode !== 0) return noGo([`${command.id} exit=${result.exitCode ?? 'spawn-failed'}${result.summary ? `：${result.summary}` : ''}`], commandResults, runRoot);
    }

    const configuration = ofstdReleaseConfigurationAtRoot(root);
    const readbackLayout = layout;
    const receiptLayout = candidateBinding || formalBinding ? layout : null;
    const plan = buildOfstdSdkPackagePlan({ version, rootDir: root, artifactRoot: resolvedArtifactRoot, layout: readbackLayout });
    if (plan.status !== 'GO') return noGo(plan.failures, commandResults, runRoot);
    const sandboxRoot = resolve(runRoot, 'sandbox');
    const artifactStage = resolve(sandboxRoot, 'artifacts');
    const deliveryStage = resolve(sandboxRoot, 'delivery');
    createEmptyDirectory(sandboxRoot, 'sandbox');
    createEmptyDirectory(artifactStage, 'artifact staging');
    createEmptyDirectory(deliveryStage, 'delivery staging');
    copyPackageArtifacts(plan.packageSpecs, resolvedArtifactRoot, artifactStage);
    copyDirectory(resolvedDeliveryRoot, deliveryStage);

    const deliveryFailures = validateDeliveryManifest({
      deliveryRoot: deliveryStage,
      configuration,
      rootDir: root,
      generatedRoot: readbackLayout?.paths.generated,
    });
    if (deliveryFailures.length > 0) return noGo(deliveryFailures, commandResults, runRoot);
    const deliveryManifest = readJson(resolve(deliveryStage, 'manifest.json'));
    const surfaceEvidence = validateDeliverySurfaces({
      deliveryRoot: deliveryStage,
      configuration,
      rootDir: root,
      generatedRoot: readbackLayout?.paths.generated,
    });
    if (surfaceEvidence.failures.length > 0) return noGo(surfaceEvidence.failures, commandResults, runRoot);
    const stagedScan = scanStagedPackageContents({ packageSpecs: plan.packageSpecs, artifactStage, sandboxRoot, rootDir: root, spawn });
    const deliveryScan = scanFreshTree(deliveryStage, 'delivery-surface', root);
    const idls = Object.fromEntries(configuration.contractUnits.map((unit) => [unit, readJson(resolve(root, 'ofsl', 'idl', unit, `${unit}.json`))]));
    const errorRegistry = readJson(resolve(root, 'ofsl', 'registry', 'errors.json'));
    const requirements = buildFreshOfflineConsumerPlan({
      configuration,
      packageSpecs: plan.packageSpecs,
      idls,
      surfaces: surfaceEvidence.surfaces,
      errorRegistry,
      vectors: {
        foundation: readJson(resolve(root, 'tests', 'modules', 'ofstd', 'vectors', 'foundation.json')),
        atomic: readJson(resolve(root, 'tests', 'modules', 'ofstd', 'vectors', 'atomic.json')),
        synchronization: readJson(resolve(root, 'tests', 'modules', 'ofstd', 'vectors', 'synchronization.json')),
      },
      targetThreadSupport: deriveTargetThreadSupport(root, configuration, errorRegistry),
    });
    const nativeThreadCheck = requirements.requirements.thread.checks.find((check) => check.target === 'cpp_sdk') ?? null;
    const nativeSmoke = runNativeSurfaceSmoke({ deliveryRoot: deliveryStage, rootDir: root, configuration, packagePlan: loadOfslPackagePlan({ rootDir: root, config: layout.config }), surfaces: surfaceEvidence.surfaces, sandboxRoot, spawn, env: isolatedConsumerEnv, threadCheck: nativeThreadCheck, idls });
    if (nativeSmoke.failures.length > 0) return noGo(nativeSmoke.failures, commandResults, runRoot);

    const packageJson = buildConsumerPackageJson(plan.packageSpecs, version, root);
    writeFileSync(resolve(sandboxRoot, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`, 'utf8');
    const isolatedSandboxEnv = stripBuilderToolchainEnvironment(buildIsolatedEnvironment(process.env, runRoot, 'sandbox-pnpm-cache'));
    runPnpmInstall(sandboxRoot, spawn, isolatedSandboxEnv, { startDirectory: root });
    const packageEvidence = inspectInstalledPackages({ sandboxRoot, packageSpecs: plan.packageSpecs, version, rootDir: root });
    const smokeScript = resolve(sandboxRoot, 'consumer-smoke.mjs');
    writeFileSync(smokeScript, buildSmokeSource(plan.packageSpecs, surfaceEvidence.surfaces, requirements, idls), 'utf8');
    const smokeResult = runNodeCommand('consumer-smoke.mjs', [], sandboxRoot, spawn, isolatedSandboxEnv);
    if (smokeResult.exitCode !== 0) {
      const missingResources = parseSmokeMissingResources(smokeResult.stdout);
      return noGo([
        `fresh/offline consumer smoke exit=${smokeResult.exitCode ?? 'spawn-failed'}${smokeResult.summary ? `：${smokeResult.summary}` : ''}`,
        ...missingResources.map((resource) => `missing resource executable：${resource.unit}/${resource.type}/${resource.create}/${resource.destroy}`),
      ], commandResults, runRoot);
    }
    const smoke = parseSmokeReceipt(smokeResult.stdout);
    smoke.thread.observations.push(...(nativeSmoke.evidence.threadObservations ?? []));
    const surfaceStatuses = Object.fromEntries(surfaceEvidence.surfaces.map((surface) => [
      surface,
      nativeSmoke.surfaceStatuses[surface] ?? smoke.surfaces?.[surface] ?? null,
    ]));
    const observation = {
      activeTargets: [...configuration.activeTargets],
      surfaces: Object.fromEntries(Object.entries(surfaceStatuses).map(([surface, status]) => [surface, { status }])),
      packages: packageEvidence.packages,
      paths: [...packageEvidence.paths, ...surfaceEvidence.paths],
      targets: Object.fromEntries(configuration.activeTargets.map((target) => [
        target,
        { status: packageEvidence.targets[target] ?? nativeSmoke.targetStatuses?.[target] ?? null },
      ])),
      smoke,
    };
    const observationFailures = validateFreshOfflineObservation(observation, requirements);
    if (observationFailures.length > 0) return noGo(observationFailures, commandResults, runRoot);

    const after = readGit(root, spawn);
    if (!after?.commit || after.status !== '' || after.commit !== before.commit) {
      return noGo(['consumer smoke 前后 source checkout 必须保持同一 clean commit，禁止写 receipt'], commandResults, runRoot);
    }
    const packageArtifacts = plan.packageSpecs.map((spec) => ({
      name: spec.name,
      module: spec.module,
      target: spec.target ?? 'support',
      path: spec.artifact.path,
      sha256: spec.artifact.sha256,
      sizeBytes: spec.artifact.sizeBytes,
    })).sort((a, b) => a.name.localeCompare(b.name));
    const receiptSurfaces = surfaceEvidence.surfaces.map((surface) => ({ id: surface, status: surfaceStatuses[surface] }));
    const evidence = {
      targets: observation.targets,
      surfaces: receiptSurfaces,
      nativeSurfaceSmoke: nativeSmoke.evidence,
      packages: packageEvidence.packages,
      smoke,
      scans: { staged: stagedScan, installed: packageEvidence.scan, delivery: deliveryScan },
    };
    const deliveryFiles = [...(deliveryManifest.files ?? [])].sort((left, right) => String(left.path).localeCompare(String(right.path)));
    const receipt = {
      receiptType: RECEIPT_TYPES.fresh,
      status: RECEIPT_STATUS_GO,
      laneStatus: 'FRESH_OFFLINE_CONSUMER_RECEIPT',
      version,
      module: MODULE_NAME,
      commit: before.commit,
      finalCommit: after.commit,
      sourceWorktreeStatus: before.status,
      finalWorktreeStatus: after.status,
      activeTargets: [...configuration.activeTargets],
      targets: observation.targets,
      paths: observation.paths,
      frozenTargetsNotStartedByDefault: [...configuration.frozenTargets],
      surfaces: receiptSurfaces,
      nativeSurfaceSmoke: nativeSmoke.evidence,
      packages: packageEvidence.packages,
      scans: { staged: stagedScan, installed: packageEvidence.scan, delivery: deliveryScan },
      smoke,
      packageArtifacts,
      deliveryFiles,
      commandResults,
      stageRoot: relative(root, runRoot).replaceAll(sep, '/'),
      ...(expectedCandidateBinding ? { candidateBinding: expectedCandidateBinding } : {}),
      ...(expectedSourceLayout ? { sourceLayout: expectedSourceLayout } : {}),
    };
    const externalEvidence = calculateExternalReceiptEvidence({
      root,
      receipt,
      artifactRoot: resolvedArtifactRoot,
      deliveryRoot: resolvedDeliveryRoot,
      layout: receiptLayout,
    });
    if (externalEvidence.failures.length > 0) return noGo(externalEvidence.failures, commandResults, runRoot);
    Object.assign(receipt, calculateFreshOfflineReceiptDigests(receipt));
    const receiptPath = resolve(runRoot, 'receipt.json');
    writeReceipt(receiptPath, receipt);
    const readBack = readJson(receiptPath);
    const receiptFailures = verifyFreshOfflineConsumerReceipt({
      receipt: readBack,
      expectedVersion: version,
      expectedModule: MODULE_NAME,
      expectedCommit: after.commit,
      readGit: () => readGit(root, spawn),
      requirements,
      expectedObservation: observation,
      expectedCommandResults: commandResults,
      root,
      artifactRoot: resolvedArtifactRoot,
      deliveryRoot: resolvedDeliveryRoot,
      layout: receiptLayout,
      expectedCandidateBinding,
      expectedSourceLayout,
      expectedExternalDigests: externalEvidence,
    });
    if (receiptFailures.length > 0) return noGo(receiptFailures, commandResults, runRoot);
    if (expectedCandidateBinding) {
      const candidateReadback = writeCandidateFreshOfflineReceipt({
        root,
        receiptOutput,
        receipt: readBack,
        writeReceipt,
        expectedVersion: version,
        expectedCommit: before.commit,
        expectedCandidateBinding,
        artifactRoot: resolvedArtifactRoot,
        deliveryRoot: resolvedDeliveryRoot,
        layout: receiptLayout,
      });
      if (candidateReadback.failures.length > 0) return noGo(candidateReadback.failures, commandResults, runRoot);
      return { status: 'GO', receipt: candidateReadback.receipt, receiptPath: resolve(receiptOutput), commandResults, stageRoot: runRoot };
    }
    if (expectedSourceLayout) {
      const formalReadback = writeFormalFreshOfflineReceipt({ root, receiptOutput: formalReceiptOutput, receipt: readBack, writeReceipt,
        expectedVersion: version, expectedCommit: before.commit, expectedSourceLayout, artifactRoot: resolvedArtifactRoot,
        deliveryRoot: resolvedDeliveryRoot, layout: receiptLayout });
      if (formalReadback.failures.length > 0) return noGo(formalReadback.failures, commandResults, runRoot);
      return { status: 'GO', receipt: formalReadback.receipt, receiptPath: formalReceiptOutput, commandResults, stageRoot: runRoot };
    }
    return { status: 'GO', receipt: readBack, receiptPath, commandResults, stageRoot: runRoot };
  } catch (error) {
    return noGo([error instanceof Error ? error.message : String(error)], [], runRoot);
  } finally {
    // WHY：receipt 与 canonical digest 必须留在 temp staging，只有显式诊断清理才删除本轮目录。
    if (process.env.OFSL_CLEAN_FRESH_OFFLINE === '1' && process.env.OFSL_KEEP_FRESH_OFFLINE !== '1' && existsSync(runRoot)) rmSync(runRoot, { recursive: true, force: true });
  }
}

export function main(argv = process.argv.slice(2)) {
  try {
    const args = parseArgs(argv);
    if (args.help) {
      console.log('用法：node tests/ofstd/release/check-fresh-offline-consumers.mjs --version <semver> --module ofstd --delivery-root <dir>');
      return 0;
    }
    const result = runFreshOfflineAcceptance(args);
    console.log(JSON.stringify(result.status === 'GO'
      ? { ok: true, status: result.status, receipt: result.receiptPath, commit: result.receipt.commit, packageCount: result.receipt.packageArtifacts.length }
      : { ok: false, status: result.status, failures: result.failures, commandResults: result.commandResults ?? [] }, null, 2));
    return result.status === 'GO' ? 0 : 1;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, status: 'NO-GO', failures: [error.message] }, null, 2));
    return 1;
  }
}

export function parseArgs(argv = []) {
  return parseFreshOfflineArgs(argv, repoRoot);
}

function assertTempDeliveryRoot(root, deliveryRoot) {
  const tempRoot = resolve(root, 'temp');
  const relation = relative(tempRoot, deliveryRoot);
  if (relation === '' || relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
    throw new Error(`fresh/offline delivery root 必须位于仓库 temp/**：${deliveryRoot}`);
  }
}

function buildConsumerPackageJson(packageSpecs, version, root) {
  const packageManager = resolvePnpmPackageManager(root);
  const dependencies = Object.fromEntries(packageSpecs.map((spec) => [spec.name, `file:./artifacts/${spec.artifact.path}`]));
  return {
    name: 'ofsl-fresh-offline-consumer',
    private: true,
    type: 'module',
    version,
    ...(packageManager ? { packageManager } : {}),
    dependencies,
    pnpm: { overrides: { ...dependencies } },
  };
}

export function runNativeSurfaceSmoke({ deliveryRoot, rootDir, configuration, packagePlan, surfaces, sandboxRoot, spawn, env = process.env, threadCheck = null, idls = {}, resolveToolchain = resolveNativeConsumerToolchain }) {
  const failures = [];
  const isolatedEnv = stripNativeConsumerToolchainEnvironment(stripBuilderToolchainEnvironment(env));
  const platform = resolveNativeConsumerPlatform();
  const native = platform ? nativePlatformSpec(platform) : null;
  if (!native) return { failures: ['当前宿主平台不在受管 native consumer smoke 范围内'], surfaceStatuses: {}, evidence: { status: 'blocked', reason: 'unsupported-host' } };
  const sourceRoot = resolve(sandboxRoot, 'native-consumer');
  // 深 binary 路径会使 MSBuild try-compile 的 tlog 枚举失败，缩短同一 sandbox 内的子目录。
  const buildRoot = resolve(sandboxRoot, 'nb');
  mkdirSync(sourceRoot, { recursive: true });
  const unitPlans = buildNativeConsumerUnitPlans({ deliveryRoot, units: configuration.contractUnits, platform, native, packagePlan, rootDir });
  for (const item of unitPlans) {
    for (const artifact of item.requiredArtifacts) {
      if (!existsSync(artifact.path)) failures.push(`${artifact.label} 缺失：${relative(deliveryRoot, artifact.path).replaceAll(sep, '/')}`);
    }
  }
  if (failures.length > 0) return { failures, surfaceStatuses: {}, evidence: { status: 'blocked', reason: 'native-artifact-missing', platform } };
  let nativeToolchain = null;
  try {
    nativeToolchain = resolveToolchain({ platform, cwd: sandboxRoot, env: isolatedEnv });
  } catch (error) {
    failures.push(`cpp_sdk consumer 工具链解析失败：${error instanceof Error ? error.message : String(error)}`);
    return { failures, surfaceStatuses: {}, evidence: { status: 'blocked', reason: 'native-toolchain', platform } };
  }
  const compilerEnv = nativeToolchain?.environment ?? isolatedEnv;
  const executionEnv = stripNativeConsumerExecutionEnvironment(isolatedEnv);
  for (const item of unitPlans) {
    const source = resolve(sourceRoot, `${item.unit}.cpp`);
    const cSource = resolve(sourceRoot, `${item.unit}.c`);
    writeFileSync(source, buildNativeSmokeSource(item, threadCheck, idls), 'utf8');
    writeFileSync(cSource, buildCNativeSmokeSource(item.unit, idls[item.unit]), 'utf8');
    item.cppSource = source;
    item.cSource = cSource;
  }
  writeFileSync(resolve(sourceRoot, 'CMakeLists.txt'), buildNativeConsumerCMake({ unitPlans }), 'utf8');
  const configure = spawn('cmake', ['-S', sourceRoot, '-B', buildRoot, ...(nativeToolchain?.configureArguments ?? [])], {
    cwd: sandboxRoot, encoding: 'utf8', shell: false, env: compilerEnv, timeout: CHECK_TIMEOUT, stdio: 'pipe',
  });
  if (configure.error || configure.status !== 0) return { failures: [formatNativeConsumerFailure('configure', configure)], surfaceStatuses: {}, evidence: { status: 'blocked', reason: 'cmake-configure', platform } };
  const build = spawn('cmake', ['--build', buildRoot, '--config', 'Release'], {
    cwd: sandboxRoot, encoding: 'utf8', shell: false, env: compilerEnv, timeout: CHECK_TIMEOUT, stdio: 'pipe',
  });
  if (build.error || build.status !== 0) return { failures: [formatNativeConsumerFailure('build', build)], surfaceStatuses: {}, evidence: { status: 'blocked', reason: 'cmake-build', platform } };
  const runResults = [];
  const cppRuns = [];
  const cRuns = [];
  for (const item of unitPlans) {
    const executableName = process.platform === 'win32' ? `ofsl_cpp_consumer_${item.unit}.exe` : `ofsl_cpp_consumer_${item.unit}`;
    const executable = findFileByName(resolve(buildRoot, 'bin'), executableName);
    if (!executable) {
      failures.push(`cpp_sdk consumer executable 缺失：${relative(sandboxRoot, resolve(buildRoot, 'bin', executableName)).replaceAll(sep, '/')}`);
      continue;
    }
    const result = spawn(executable, [], { cwd: dirname(executable), encoding: 'utf8', shell: false, env: executionEnv, timeout: CHECK_TIMEOUT, stdio: 'pipe' });
    cppRuns.push({ unit: item.unit, exitCode: result.error ? null : result.status });
    if (result.error || result.status !== 0) failures.push(`cpp_sdk consumer smoke ${item.unit} exit=${result.error?.message ?? result.status}`);
    const cExecutableName = process.platform === 'win32' ? `ofsl_c_consumer_${item.unit}.exe` : `ofsl_c_consumer_${item.unit}`;
    const cExecutable = findFileByName(resolve(buildRoot, 'bin'), cExecutableName);
    if (!cExecutable) {
      failures.push(`C consumer executable 缺失：${relative(sandboxRoot, resolve(buildRoot, 'bin', cExecutableName)).replaceAll(sep, '/')}`);
      continue;
    }
    const cResult = spawn(cExecutable, [], { cwd: dirname(cExecutable), encoding: 'utf8', shell: false, env: executionEnv, timeout: CHECK_TIMEOUT, stdio: 'pipe' });
    cRuns.push({ unit: item.unit, exitCode: cResult.error ? null : cResult.status });
    if (cResult.error || cResult.status !== 0) failures.push(`C consumer smoke ${item.unit} exit=${cResult.error?.message ?? cResult.status}`);
  }
  return {
    failures,
    targetStatuses: failures.length === 0 ? { cpp_sdk: 'passed' } : {},
    surfaceStatuses: failures.length === 0
      ? Object.fromEntries(surfaces.filter((surface) => surface === 'c' || surface === 'cpp').map((surface) => [surface, 'passed']))
      : {},
    evidence: {
      status: failures.length === 0 ? 'passed' : 'failed',
      platform,
      units: unitPlans.map(({ unit }) => unit),
      cppRuns,
      cRuns,
      threadObservations: unitPlans.some(({ unit }) => unit === 'execution') && failures.length === 0
        ? [{ target: 'cpp_sdk', method: threadCheck?.method ?? null, join: threadCheck?.join ?? null, unsupportedCode: null, status: 'supported' }]
        : [],
    },
  };
}

function formatNativeConsumerFailure(phase, result) {
  return [
    `cpp_sdk consumer CMake ${phase} blocked/failed：${result.error?.message ?? result.status}`,
    result.stdout,
    result.stderr,
  ].filter((text) => typeof text === 'string' && text.length > 0).join('\n');
}

function deriveTargetThreadSupport(root, configuration, errorRegistry) {
  const unsupportedCode = errorRegistry?.global?.find((item) => item.name === 'OFSN_ERR_NOT_SUPPORTED')?.code;
  if (!Number.isInteger(unsupportedCode)) throw new Error('registry 缺少 OFSN_ERR_NOT_SUPPORTED');
  const registry = loadSdkTargetsRegistry({ rootDir: root });
  const targets = new Map((registry.targets ?? []).map((target) => [target.id, target]));
  const support = {};
  for (const targetId of configuration.activeTargets ?? []) {
    const target = targets.get(targetId);
    if (!target) throw new Error(`active target registry 缺失：${targetId}`);
    if (target.matrixAdapter === 'wasm') {
      const source = readFileSync(resolve(root, 'tests', 'execution', 'wasm', 'runtimeSmoke.mjs'), 'utf8');
      if (!source.includes('Thread.create(') || !source.includes(`error?.code === ${unsupportedCode}`)) throw new Error(`WASM Thread.create unsupported evidence 缺失：${targetId}`);
      support[targetId] = 'unsupported';
    } else if (target.matrixAdapter === 'cpp') {
      const source = readFileSync(resolve(root, 'tests', 'execution', 'native', 'cpp_main.cpp'), 'utf8');
      if (!source.includes('threadCreate') || !source.includes('threadJoin')) throw new Error(`C++ thread supported evidence 缺失：${targetId}`);
      support[targetId] = 'supported';
    } else {
      throw new Error(`thread target support 缺少 executable evidence：${targetId}`);
    }
  }
  return support;
}

function readGitState(root, spawn) {
  const commit = spawn('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', shell: false, stdio: 'pipe' });
  const status = spawn('git', ['status', '--porcelain=v1', '--untracked-files=all'], { cwd: root, encoding: 'utf8', shell: false, stdio: 'pipe' });
  if (commit.error || status.error || commit.status !== 0 || status.status !== 0) return { commit: null, status: null };
  return { commit: String(commit.stdout ?? '').trim(), status: String(status.stdout ?? '').trim() };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function noGo(failures, commandResults = [], stageRoot = null) {
  return { status: 'NO-GO', failures: [...new Set(failures)], commandResults, stageRoot };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
