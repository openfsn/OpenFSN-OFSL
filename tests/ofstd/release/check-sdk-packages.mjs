#!/usr/bin/env node
// OFSTD SDK/package release checker：复用唯一 pack/materialize/version-sync 链，
// 只把本次交付复制到 temp/ofstd-release/<version>/sdk/** 后做 fail-closed 验收。
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { validateOfstdConsumerManifest } from '../../../scripts/release/build-manifest.mjs';
import { ofstdReleaseConfigurationAtRoot } from '../../../scripts/release/lib/release-binding.mjs';
import {
  buildOfstdSdkPackagePlan,
  buildSdkReceiptEvidence,
  isReleaseSemver,
  validateRootScope,
  validateSdkPackageStage,
  verifySdkReceiptReadback,
} from '../../../scripts/release/lib/sdk-package-artifacts.mjs';
import { calculateReceiptDigest, RECEIPT_STATUS_GO, RECEIPT_TYPES, receiptContractFailures } from '../../../scripts/release/lib/receipt-contract.mjs';
import { assertSafePathForWrite, repoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import { assertReleaseOutputLayoutMode, resolveReleaseOutputLayout } from '../../../scripts/release/lib/ofsl-release-layout.mjs';
import { validateMaterializationRoots } from '../../../scripts/fs/materialization-roots.mjs';
import { loadOfslPackagePlan } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { createOfslOutputLayoutEnvironment } from '../../../scripts/lib/ofsl-output-layout.mjs';

export const RELEASE_VERSION = '1.0.0';
export const RELEASE_MODULE = 'ofstd';
const COMMAND_TIMEOUT = 45 * 60 * 1000;

export function parseArgs(argv = []) {
  let version = null;
  let moduleName = null;
  let deliveryRoot = null;
  let artifactRoot = null;
  let outputRoot = null;
  let candidateId = null;
  let expectedCommit = null;
  let receiptOutput = null;
  let reuseCandidateArtifacts = false;
  let mode = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--version') version = argv[++index] ?? null;
    else if (arg.startsWith('--version=')) version = arg.slice('--version='.length);
    else if (arg === '--module') moduleName = argv[++index] ?? null;
    else if (arg.startsWith('--module=')) moduleName = arg.slice('--module='.length);
    else if (arg === '--delivery-root') deliveryRoot = argv[++index] ?? null;
    else if (arg.startsWith('--delivery-root=')) deliveryRoot = arg.slice('--delivery-root='.length);
    else if (arg === '--artifact-root') artifactRoot = argv[++index] ?? null;
    else if (arg.startsWith('--artifact-root=')) artifactRoot = arg.slice('--artifact-root='.length);
    else if (arg === '--output-root') outputRoot = argv[++index] ?? null;
    else if (arg.startsWith('--output-root=')) outputRoot = arg.slice('--output-root='.length);
    else if (arg === '--candidate-id') candidateId = argv[++index] ?? null;
    else if (arg.startsWith('--candidate-id=')) candidateId = arg.slice('--candidate-id='.length);
    else if (arg === '--expected-commit') expectedCommit = argv[++index] ?? null;
    else if (arg.startsWith('--expected-commit=')) expectedCommit = arg.slice('--expected-commit='.length);
    else if (arg === '--receipt-output') receiptOutput = argv[++index] ?? null;
    else if (arg.startsWith('--receipt-output=')) receiptOutput = arg.slice('--receipt-output='.length);
    else if (arg === '--reuse-candidate-artifacts') reuseCandidateArtifacts = true;
    else if (arg === '--mode') mode = argv[++index] ?? null;
    else if (arg.startsWith('--mode=')) mode = arg.slice('--mode='.length);
    else if (arg === '--help' || arg === '-h') return { help: true };
    else throw new Error(`未知参数：${arg}`);
  }
  if (!isReleaseSemver(version) || moduleName !== RELEASE_MODULE || !deliveryRoot || deliveryRoot.startsWith('--')) {
    throw new Error(`唯一正式入口要求 --version <semver> --module ${RELEASE_MODULE} --delivery-root <dir>`);
  }
  const parsed = { version, moduleName, deliveryRoot: resolve(repoRoot, deliveryRoot), help: false };
  if (reuseCandidateArtifacts) {
    if (!artifactRoot || !outputRoot || !candidateId || !expectedCommit || receiptOutput || mode) {
      throw new Error('candidate package readback 必须绑定 artifactRoot、outputRoot、candidateId 与 expectedCommit');
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(candidateId) || !/^[0-9a-f]{40}$/u.test(expectedCommit) || /^0{40}$/u.test(expectedCommit)) {
      throw new Error('candidate package readback candidateId/expectedCommit 格式无效');
    }
    Object.assign(parsed, {
      artifactRoot: resolve(repoRoot, artifactRoot),
      outputRoot: resolve(repoRoot, outputRoot),
      candidateId,
      expectedCommit,
      reuseCandidateArtifacts,
    });
  } else if (mode === 'release') {
    if (!outputRoot || !candidateId || artifactRoot || expectedCommit || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(candidateId)) {
      throw new Error('普通 release SDK 必须绑定 outputRoot、candidateId 和唯一 layout');
    }
    Object.assign(parsed, { formalRelease: true, outputRoot: resolve(repoRoot, outputRoot), candidateId,
      ...(receiptOutput ? { receiptOutput: resolve(repoRoot, receiptOutput) } : {}) });
  } else if (mode || artifactRoot || outputRoot || candidateId || expectedCommit || receiptOutput) {
    throw new Error('仅 candidate package readback 接受 artifactRoot/outputRoot/candidateId/expectedCommit');
  }
  return parsed;
}

export function buildPackageGateCommands(version = RELEASE_VERSION, deliveryRoot, {
  artifactRoot = null,
  reuseCandidateArtifacts = false,
  formalRelease = false,
} = {}) {
  if (!deliveryRoot) throw new Error('OFSTD package gate 必须显式指定 --delivery-root');
  if (formalRelease && reuseCandidateArtifacts) throw new Error('普通 release 与 candidate package 路径互斥');
  if (formalRelease) return [
    { id: 'formal-version-sync-readback', path: 'scripts/quality/check-version-sync.mjs', args: ['--version', version, '--module', RELEASE_MODULE, '--require-materialized', '--delivery-root', deliveryRoot] },
  ];
  if (reuseCandidateArtifacts) {
    if (!artifactRoot) throw new Error('candidate package readback 必须显式指定 --artifact-root');
    return [
      { id: 'candidate-version-sync-readback', path: 'scripts/quality/check-version-sync.mjs', args: ['--version', version, '--module', RELEASE_MODULE, '--require-materialized', '--delivery-root', deliveryRoot] },
    ];
  }
  return [
    { id: 'pack-ofstd', path: 'scripts/sdk/pack.mjs', args: ['--module', 'ofstd', '--release-version', version, '--validation-snapshot'] },
    { id: 'pack-codegen-kit', path: 'scripts/tooling/pack-codegen-kit.mjs', args: [] },
    { id: 'materialize-ofstd', path: 'scripts/sdk/materialize-delivery.mjs', args: ['--module', 'ofstd', '--skip-build', '--release-version', version, '--delivery-root', deliveryRoot] },
    { id: 'version-sync', path: 'scripts/quality/check-version-sync.mjs', args: ['--version', version, '--module', 'ofstd', '--require-materialized', '--delivery-root', deliveryRoot] },
  ];
}

export function validatePackageGateCommands(commands, version = RELEASE_VERSION, deliveryRoot, options = {}) {
  const failures = [];
  let expected;
  try {
    expected = buildPackageGateCommands(version, deliveryRoot, options);
  } catch (error) {
    return [error.message];
  }
  if (JSON.stringify(commands) !== JSON.stringify(expected)) failures.push('SDK package gate 命令未精确复用唯一 pack/materialize/version-sync 链');
  const forbidden = commands.flatMap((command) => command.args).filter((arg) => /^--(?:include-frozen|skip-clean|quick|fast|no-)/i.test(arg));
  if (forbidden.length > 0) failures.push(`SDK package gate 包含 bypass 参数：${forbidden.join(', ')}`);
  return failures;
}

export function validateSourceBinding(before, after) {
  const failures = [];
  if (!before || before.status !== '' || !after || after.status !== '') failures.push('SDK package 构建前后 source checkout 必须保持 clean');
  if (!before?.commit || before.commit !== after?.commit) failures.push('SDK package 构建前后 HEAD commit 不一致');
  return failures;
}

export function runPackageAcceptance({
  version = RELEASE_VERSION,
  moduleName = RELEASE_MODULE,
  deliveryRoot = null,
  root = repoRoot,
  spawn = spawnSync,
  writeStage = true,
  artifactRoot = null,
  outputRoot = null,
  candidateId = null,
  expectedCommit = null,
  reuseCandidateArtifacts = false,
  formalRelease = false,
  receiptOutput = null,
  layout: suppliedLayout = null,
  environment = process.env,
} = {}) {
  if (!deliveryRoot) return noGo(['OFSTD package gate 必须显式指定 --delivery-root；禁止回退到 dist/sdk']);
  const resolvedDeliveryRoot = resolve(root, deliveryRoot);
  assertTempDeliveryRoot(root, resolvedDeliveryRoot);
  const before = readGitState(root, spawn);
  if (before.status === null) return noGo(['无法读取 source checkout git 状态，禁止写 SDK package receipt']);
  if (before.status !== '') return noGo([`当前 source checkout 非 clean，禁止写 SDK package receipt：${before.status}`]);
  const rootFailures = validateRootScope({ rootDir: root, spawn });
  if (rootFailures.length > 0) return noGo(rootFailures);
  let configuration;
  try {
    const packagePlan = loadOfslPackagePlan({ rootDir: root });
    if (version !== packagePlan.suiteVersion) return noGo([`suite version 未绑定 source config：${version}，期望 ${packagePlan.suiteVersion}`]);
    configuration = ofstdReleaseConfigurationAtRoot(root);
  } catch (error) {
    return noGo([`root-scoped OFSTD configuration 无效：${error.message}`]);
  }
  let layout;
  try {
    layout = resolveReleaseOutputLayout({
      sourceRoot: root,
      outputRoot,
      layout: suppliedLayout,
      args: reuseCandidateArtifacts || formalRelease ? ['--mode', 'release', '--candidate-id', candidateId] : [],
      environment,
    });
  } catch (error) {
    return noGo([error.message]);
  }
  const resolvedOutputRoot = layout.paths.outputBaseRoot;
  const resolvedArtifactRoot = artifactRoot ? resolve(root, artifactRoot) : resolve(layout.paths.packages);
  if (reuseCandidateArtifacts) {
    try {
      validateCandidateReadbackRoots({ root, outputRoot: resolvedOutputRoot, artifactRoot: resolvedArtifactRoot, deliveryRoot: resolvedDeliveryRoot, candidateId, expectedCommit, layout });
    } catch (error) {
      return noGo([error.message]);
    }
    if (before.commit !== expectedCommit) return noGo(['candidate package readback source HEAD 与 expectedCommit 不一致']);
  } else if (formalRelease) {
    try {
      if (!writeStage) throw new Error('普通 release SDK 必须写入原 receipt');
      validateOrdinaryReleaseRoots({ root, outputRoot: resolvedOutputRoot, artifactRoot: resolvedArtifactRoot, deliveryRoot: resolvedDeliveryRoot, candidateId, version, layout });
    } catch (error) { return noGo([error.message]); }
  }
  const commandResults = [];
  for (const command of buildPackageGateCommands(version, resolvedDeliveryRoot, {
    artifactRoot: resolvedArtifactRoot,
    reuseCandidateArtifacts,
    formalRelease,
  })) {
    const result = runNodeCommand(command.path, command.args, root, spawn, createOfslOutputLayoutEnvironment(layout, environment));
    commandResults.push({ ...command, exitCode: result.exitCode, summary: result.summary });
    if (result.exitCode !== 0) return noGo([`${command.id} exit=${result.exitCode ?? 'spawn-failed'}${result.summary ? `：${result.summary}` : ''}`], commandResults);
  }

  const after = readGitState(root, spawn);
  const bindingFailures = validateSourceBinding(before, after);
  if (bindingFailures.length > 0) return noGo(bindingFailures, commandResults);

  const stageRoot = reuseCandidateArtifacts || formalRelease ? null : resolve(root, 'temp', 'ofstd-release', version, 'sdk', `run-${before.commit.slice(0, 12)}-${process.pid}`);
  if (writeStage && !reuseCandidateArtifacts && !formalRelease) {
    mkdirSync(stageRoot, { recursive: true });
    copyDirectory(resolvedArtifactRoot, resolve(stageRoot, 'artifacts'));
    copyDirectory(resolvedDeliveryRoot, resolve(stageRoot, 'delivery'));
  }
  const validatedArtifactRoot = stageRoot ? resolve(stageRoot, 'artifacts') : resolvedArtifactRoot;
  const validatedDeliveryRoot = stageRoot ? resolve(stageRoot, 'delivery') : resolvedDeliveryRoot;
  const readbackLayout = layout;
  const plan = buildOfstdSdkPackagePlan({ version, rootDir: root, configuration, artifactRoot: validatedArtifactRoot, layout: readbackLayout });
  if (plan.status !== 'GO') return noGo(plan.failures, commandResults, stageRoot);
  const result = validateSdkPackageStage({
    sourceRoot: root,
    artifactRoot: validatedArtifactRoot,
    deliveryRoot: validatedDeliveryRoot,
    expectedVersion: version,
    configuration,
    packageSpecs: plan.packageSpecs,
    consumerValidator: validateOfstdConsumerManifest,
    layout: readbackLayout,
  });
  const failures = [...result.failures];
  if (failures.length > 0) return noGo(failures, commandResults, stageRoot);
  const evidence = buildSdkReceiptEvidence({ packageSpecs: plan.packageSpecs, artifactRoot: validatedArtifactRoot, deliveryRoot: validatedDeliveryRoot });
  const receipt = {
    receiptType: RECEIPT_TYPES.sdk,
    status: RECEIPT_STATUS_GO,
    laneStatus: 'SDK_PACKAGE_RECEIPT',
    version,
    module: moduleName,
    sourceCommit: before.commit,
    finalCommit: after.commit,
    sourceWorktreeStatus: before.status,
    finalWorktreeStatus: after.status,
    configuration,
    activeTargets: plan.activeTargets,
    frozenTargetsNotStartedByDefault: configuration.frozenTargets,
    packageCount: plan.packageSpecs.length,
    ...evidence,
    commandResults,
    stageRoot,
    ...(formalRelease ? { sourceLayout: {
      candidateId, sourceCommit: before.commit, outputRoot: relative(root, resolvedOutputRoot).replaceAll(sep, '/'),
      artifactRoot: relative(root, resolvedArtifactRoot).replaceAll(sep, '/'), deliveryRoot: relative(root, resolvedDeliveryRoot).replaceAll(sep, '/'),
    } } : {}),
  };
  receipt.receiptDigest = calculateReceiptDigest(receipt);
  const readback = verifySdkReceiptReadback({ receipt, packageSpecs: plan.packageSpecs, artifactRoot: validatedArtifactRoot, deliveryRoot: validatedDeliveryRoot });
  if (readback.status !== 'GO') return noGo(readback.failures, commandResults, stageRoot);
  let receiptPath = null;
  if (formalRelease) {
    const allowedReceipts = ['sdk-package-receipt.json', 'fresh-sdk-package-receipt.json']
      .map((name) => resolve(resolvedOutputRoot, 'reports', 'release', version, name));
    receiptPath = receiptOutput ? resolve(root, receiptOutput) : allowedReceipts[0];
    if (!allowedReceipts.some((path) => relative(path, receiptPath) === '')) return noGo(['普通 release SDK receiptOutput 不在原 owner 的受管路径'], commandResults);
    assertSafePathForWrite(relative(resolvedOutputRoot, receiptPath), { rootDir: resolvedOutputRoot });
    mkdirSync(dirname(receiptPath), { recursive: true });
    writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    const stored = JSON.parse(readFileSync(receiptPath, 'utf8'));
    const storedCheck = verifySdkReceiptReadback({ receipt: stored, packageSpecs: plan.packageSpecs, artifactRoot: validatedArtifactRoot, deliveryRoot: validatedDeliveryRoot });
    if (storedCheck.status !== 'GO' || stored.receiptDigest !== receipt.receiptDigest) return noGo(storedCheck.failures.length ? storedCheck.failures : ['SDK receipt 落盘读回不一致'], commandResults);
  } else if (writeStage && !reuseCandidateArtifacts) {
    mkdirSync(stageRoot, { recursive: true });
    receiptPath = resolve(stageRoot, 'receipt.json');
    writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  }
  return { status: 'GO', receipt, receiptPath, stageRoot, commandResults, candidateReadback: reuseCandidateArtifacts };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const args = parseArgs(argv);
    if (args.help) {
      console.log('用法：node tests/ofstd/release/check-sdk-packages.mjs --version <semver> --module ofstd --delivery-root <dir>');
      return 0;
    }
    const result = runPackageAcceptance(args);
    if (result.status === 'GO') {
      console.log(JSON.stringify({
        ok: true,
        status: result.status,
        ...(result.receiptPath ? { receipt: result.receiptPath } : {}),
        candidateReadback: result.candidateReadback ?? false,
        packageCount: result.receipt.packageCount,
      }, null, 2));
      return 0;
    }
    console.error(JSON.stringify({ ok: false, status: 'NO-GO', failures: result.failures, commandResults: result.commandResults ?? [] }, null, 2));
    return 1;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, status: 'NO-GO', failures: [error.message] }, null, 2));
    return 1;
  }
}

export function validateCandidateReadbackRoots({ root, outputRoot, artifactRoot, deliveryRoot, candidateId, expectedCommit, layout }) {
  if (!candidateId || !/^[0-9a-f]{40}$/u.test(expectedCommit ?? '') || /^0{40}$/u.test(expectedCommit ?? '')) {
    throw new Error('candidate package readback candidateId/expectedCommit 无效');
  }
  const resolvedOutputRoot = resolve(root, outputRoot ?? '');
  assertReleaseOutputLayoutMode(layout, { mode: 'release', candidateId });
  resolveReleaseOutputLayout({ sourceRoot: root, outputRoot: resolvedOutputRoot, layout });
  const expectedArtifactRoot = resolve(layout.paths.packages);
  const expectedDeliveryRoot = resolve(layout.paths.sdk, 'modules', RELEASE_MODULE);
  validateMaterializationRoots(resolvedOutputRoot, root);
  if (relative(expectedArtifactRoot, artifactRoot) !== '') throw new Error('candidate package artifactRoot 必须绑定布局 packages 目录');
  if (relative(expectedDeliveryRoot, deliveryRoot) !== '') throw new Error('candidate package deliveryRoot 必须绑定布局 sdk/modules/ofstd 目录');
}

export function validateOrdinaryReleaseRoots({ root, outputRoot, artifactRoot, deliveryRoot, candidateId, version, layout }) {
  assertReleaseOutputLayoutMode(layout, { mode: 'release', candidateId });
  const selected = resolveReleaseOutputLayout({ sourceRoot: root, outputRoot, layout });
  if (selected.paths.version !== version) throw new Error('普通 release SDK version 与 layout 不一致');
  validateMaterializationRoots(outputRoot, root);
  if (relative(resolve(root), resolve(outputRoot)) === '') throw new Error('普通 release SDK 需要隔离 outputRoot');
  if (relative(resolve(selected.paths.packages), resolve(artifactRoot)) !== '') throw new Error('普通 release SDK artifactRoot 与 layout 不一致');
  if (relative(resolve(selected.paths.sdk, 'modules', RELEASE_MODULE), resolve(deliveryRoot)) !== '') throw new Error('普通 release SDK deliveryRoot 与 layout 不一致');
}

function readGitState(root, spawn) {
  const commitResult = spawn('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', shell: false, stdio: 'pipe' });
  const statusResult = spawn('git', ['status', '--porcelain=v1', '--untracked-files=all'], { cwd: root, encoding: 'utf8', shell: false, stdio: 'pipe' });
  if (commitResult.error || statusResult.error || commitResult.status !== 0 || statusResult.status !== 0) {
    return { commit: null, status: null };
  }
  return { commit: String(commitResult.stdout ?? '').trim(), status: String(statusResult.stdout ?? '').trim() };
}

function runNodeCommand(scriptPath, args, cwd, spawn, environment = process.env) {
  const result = spawn(process.execPath, [scriptPath, ...args], {
    cwd,
    encoding: 'utf8',
    shell: false,
    stdio: 'pipe',
    timeout: COMMAND_TIMEOUT,
    env: environment,
  });
  return {
    exitCode: result.error ? null : result.status,
    summary: `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim().split(/\r?\n/).slice(-4).join(' | ').slice(0, 1600),
  };
}

function copyDirectory(source, target) {
  if (!existsSync(source)) throw new Error(`缺少 SDK 交付源目录：${source}`);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(resolve(target, '..'), { recursive: true });
  cpSync(source, target, { recursive: true });
}

function assertTempDeliveryRoot(root, deliveryRoot) {
  const tempRoot = resolve(root, 'temp');
  const relativePath = relative(tempRoot, deliveryRoot);
  if (relativePath === '' || relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    throw new Error(`OFSTD package gate delivery root 必须位于仓库 temp/**：${deliveryRoot}`);
  }
}

function noGo(failures, commandResults = [], stageRoot = null) {
  return { status: 'NO-GO', failures: [...new Set(failures)], commandResults, stageRoot };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
