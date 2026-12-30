#!/usr/bin/env node
// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#numeric-conformance-delivery
// 汇总并校验 release 报告。
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { buildManifest } from './build-manifest.mjs';
import { diffAgainst, isCurrentV2Release } from './diff-baseline.mjs';
import { readbackCurrentV2Baseline } from './lib/current-v2-baseline.mjs';
import { runTsCoverageGate } from './coverage-ts.mjs';
import { runCppCoverageGate } from './coverage-cpp.mjs';
import { runCppSanitizerGate } from './sanitizer-cpp.mjs';
import { runFilesystemTsCoverageGate } from './coverageFilesystemTs.mjs';
import { runFilesystemCppCoverageGate } from './coverageFilesystemCpp.mjs';
import { runFilesystemCppSanitizerGate } from './sanitizerFilesystemCpp.mjs';
import { assertReleaseVersion, gitCommit, gitWorktreeStatus, loadSchema, repoRoot, runNodeGate, runReleaseProcess, sha256OfCanonicalJson, validateAgainstSchema, writeCanonicalJson } from './lib/release-utils.mjs';
import { createReleaseReceipt, ofstdReleaseConfiguration, releaseBindingAtRoot, REQUIRED_OFSTD_RELEASE_GATE_NAMES } from './lib/release-binding.mjs';
import { buildOfstdFormalProfile, validateOfstdFormalGateResults } from './lib/ofstd-formal-profile.mjs';
import { bindFormalGateReceipt, readFormalGateReceipt, validateFormalGateReceipt, validateUnderlyingGateEvidence, writeFormalGateReceipt } from './lib/formal-gate-receipt.mjs';
import { expectedNativeArtifactSpecs, validateNativeReleaseReceipt, validateRequiredNativeReleaseReceipts } from './lib/native-artifacts.mjs';
import { expectedWasmArtifactSpecs, validateWasmReleaseReceipt } from './lib/wasm-artifacts.mjs';
import { buildOfstdSdkPackagePlan, verifySdkReceiptReadback } from './lib/sdk-package-artifacts.mjs';
import { buildFreshOfflineFormalBinding, verifyFreshOfflineConsumerReceipt } from '../../tests/ofstd/release/fresh-offline-consumers-receipt.mjs';
import { validateCompatibilityReceipt } from '../../tests/ofstd/release/compatibility-regression-model.mjs';
import { loadModulesRegistry, loadSdkTargetsRegistry } from '../generator/load-sdk-targets.mjs';
import { DEFAULT_RELEASE_MODULE, assertSupportedReleaseModule, ofstdReleaseUnits, parseReleaseModule } from './module-profiles.mjs';
import { assertValidatedBuildReuse } from '../sdk/pack.mjs';
import { assertCandidateReportWritable, assertCandidateStagePassed, ensureOrdinaryCandidateOwner } from '../build/candidate-dirty-state.mjs';
import { validateMaterializationRoots } from '../fs/materialization-roots.mjs';
import { readRepositoryVersion } from '../lib/ofsl-contract-utils.mjs';
import { resolveReleaseOutputLayout } from './lib/ofsl-release-layout.mjs';
import { createOfslOutputLayoutEnvironment } from '../lib/ofsl-output-layout.mjs';
import {
  candidateFormalStageGate,
  candidateOfstdFormalReadbackStage,
  readCandidateFreshOfflineReceipt,
  candidateStageGate,
  resolveBaselineGateResult,
  restoreCandidateCiEnvironment,
} from './lib/candidate-release-gates.mjs';
import { COMMAND_GATES, RELEASE_ELIGIBLE_MODULES, commandGatesForModule as planCommandGatesForModule, moduleCommandGates } from './lib/commandGates.mjs';

import { collectCompositeEvidenceGates } from './lib/composite-evidence-gates.mjs';
export { summarizeCompositeEvidence, collectCompositeEvidenceGates } from './lib/composite-evidence-gates.mjs';

export { moduleCommandGates };

export function commandGatesForModule(moduleName, version = readRepositoryVersion(), options = {}) {
  return planCommandGatesForModule(moduleName, version, options);
}

export { resolveBaselineGateResult } from './lib/candidate-release-gates.mjs';

const AUDIT_SCHEMA = 'ofsl/schema/audit-report.v1.schema.json';
const PRE_BASELINE_FORMAL_GATE_NAMES = Object.freeze(new Set(['schema', 'compiler', 'generator', 'registry']));

function resolvePackagesArtifactRoot(layout, rootDir) {
  if (layout?.paths?.packages) return layout.paths.packages;
  const resolved = resolveReleaseOutputLayout({ sourceRoot: rootDir });
  return resolved?.paths?.packages ?? resolve(rootDir, 'dist', '_artifacts');
}

function releaseConfigurationForModule(canonicalModuleName) {
  if (canonicalModuleName === 'foundation') return ofstdReleaseConfiguration();
  const registry = loadModulesRegistry();
  const sdkTargets = loadSdkTargetsRegistry();
  const profile = registry.modules?.[canonicalModuleName] ?? {};
  const activeTargets = [...(profile.sdkTargets ?? [])];
  const targetById = new Map((sdkTargets.targets ?? []).map((target) => [target.id, target]));
  return {
    module: canonicalModuleName, contractUnits: [canonicalModuleName], activeTargets,
    activeAdapters: activeTargets.map((targetId) => targetById.get(targetId)?.matrixAdapter ?? null),
    tier1: [...(profile.matrix?.tier1 ?? [])], tier2: [...(profile.matrix?.tier2 ?? [])],
    frozenTargets: (sdkTargets.targets ?? []).filter((target) => target.supportStatus === 'frozen').map((target) => target.id),
  };
}

// 注意：tests/release/repositoryVersionDefaults.test.mjs 锁定默认 0.8.0；传空时回退 readRepositoryVersion()。
export function requiredReleaseGateNames(moduleName = 'foundation', version = '0.8.0') {
  const canonicalModuleName = assertSupportedReleaseModule(moduleName);
  if (canonicalModuleName === 'foundation') return [...REQUIRED_OFSTD_RELEASE_GATE_NAMES];
  const resolvedVersion = version || readRepositoryVersion();
  return [
    ...COMMAND_GATES.map((gate) => gate.name), 'baseline',
    ...moduleCommandGates(canonicalModuleName, resolvedVersion).map((gate) => gate.name), 'release-commit-binding',
  ];
}

function unavailableRequiredGate(name, code, summary) {
  return { name, status: 'not_delivered', summary, blocking: { code, severity: 'ERROR', message: `${name}: ${summary}` } };
}

function runFilesystemCoverageGate({ reuseValidatedBuild = false } = {}) {
  const ts = runFilesystemTsCoverageGate({ reuseValidatedBuild });
  const cpp = runFilesystemCppCoverageGate();
  const blocking = [ts.blocking, cpp.blocking].filter(Boolean);
  const status = ts.status === 'passed' && cpp.status === 'passed' ? 'passed' : 'failed';
  return {
    gate: { name: 'filesystem-coverage', status, summary: `${ts.summary}；${cpp.summary}` },
    blocking,
  };
}

function runFilesystemSanitizerGate() {
  const sanitizer = runFilesystemCppSanitizerGate();
  return {
    gate: { name: 'filesystem-sanitizer', status: sanitizer.status, summary: sanitizer.summary },
    blocking: sanitizer.blocking ? [sanitizer.blocking] : [],
  };
}

export function releaseInputWorktreeGate(worktreeStatus) {
  if (worktreeStatus === null) {
    return unavailableRequiredGate(
      'release-commit-binding',
      'ARTIFACT_MISSING',
      '无法读取 git worktree 状态；禁止在无法证明 checkout 状态时绑定 release manifest。',
    );
  }
  if (worktreeStatus !== '') {
    return unavailableRequiredGate(
      'release-commit-binding',
      'ARTIFACT_MISSING',
      '当前 checkout 存在未提交改动；必须在干净 checkout 中绑定 release manifest。',
    );
  }
  return { name: 'release-commit-binding', status: 'passed', summary: 'release 输入 checkout 为干净 HEAD', blocking: null };
}

function commitIsReal(value) {
  return /^[0-9a-f]{40}$/.test(value ?? '') && !/^0{40}$/.test(value);
}

function commitBindingGate(manifest, inputWorktreeStatus) {
  const inputGate = releaseInputWorktreeGate(inputWorktreeStatus);
  if (inputGate.blocking) return inputGate;
  const current = gitCommit();
  const recorded = manifest?.gitCommit ?? '';
  if (commitIsReal(current) && commitIsReal(recorded) && recorded === current) {
    return {
      name: 'release-commit-binding',
      status: 'passed',
      summary: `artifact_manifest.gitCommit 已绑定当前 checkout ${current}`,
      blocking: null,
    };
  }
  return unavailableRequiredGate(
    'release-commit-binding',
    'ARTIFACT_MISSING',
    `artifact_manifest.gitCommit=${recorded || 'missing'} 与当前 checkout ${current} 不一致；禁止使用父提交或旧报告。`,
  );
}

function runCoverageGate(quick, { reuseValidatedBuild = false } = {}) {
  if (quick) {
    return {
      gate: { name: 'coverage', status: 'skipped', summary: '--quick 诊断模式跳过；release gate 不允许跳过 coverage' },
      blocking: [{ code: 'COVERAGE_BELOW_THRESHOLD', severity: 'ERROR', message: 'coverage gate 被 --quick 跳过，不能作为 release 通过依据' }],
    };
  }
  const ts = runTsCoverageGate({ reuseValidatedBuild });
  const cpp = runCppCoverageGate({ reuseValidatedBuild });
  const blocking = [ts.blocking, cpp.blocking].filter(Boolean);
  let status;
  if (ts.status === 'passed' && cpp.status === 'passed') {
    status = 'passed';
  } else if (cpp.status === 'skipped' && ts.status === 'passed') {
    status = 'skipped';
  } else {
    status = 'failed';
  }
  return {
    gate: { name: 'coverage', status, summary: `${ts.summary}；${cpp.summary}` },
    blocking,
  };
}

function runSanitizerGate(quick, { reuseValidatedBuild = false } = {}) {
  if (quick) {
    return {
      gate: { name: 'sanitizer', status: 'skipped', summary: '--quick 诊断模式跳过；release gate 不允许跳过 sanitizer' },
      blocking: [{ code: 'TEST_MATRIX_FAILED', severity: 'ERROR', message: 'sanitizer gate 被 --quick 跳过，不能作为 release 通过依据' }],
    };
  }
  const san = runCppSanitizerGate({ reuseValidatedBuild });
  return {
    gate: { name: 'sanitizer', status: san.status, summary: san.summary },
    blocking: san.blocking ? [san.blocking] : [],
  };
}

function runCommandGate(gate, quick) {
  if (quick) {
    return {
      name: gate.name,
      status: 'skipped',
      summary: '--quick 诊断模式跳过',
      blocking: { code: gate.code, severity: 'ERROR', message: `gate ${gate.name} 被 --quick 跳过，不能作为 release 通过依据` },
    };
  }
  for (const step of gate.steps) {
    const result = runNodeGate(step.path, step.args);
    if (!result.ok) {
      return {
        name: gate.name,
        status: 'failed',
        summary: `${step.path} 失败(${result.code}): ${result.summary}`,
        blocking: { code: gate.code, severity: 'ERROR', message: `gate ${gate.name}: ${step.path} 失败` },
      };
    }
  }
  return { name: gate.name, status: 'passed', summary: gate.steps.map((step) => step.path).join(' + '), blocking: null };
}

function readFormalReceipt(output) {
  const match = /["']?receipt(?:Path)?["']?\s*[:=]\s*["']?([^"'\s,}]+)/i.exec(output);
  if (!match) return null;
  const path = match[1].replaceAll('\\', '/');
  try {
    const receipt = readFormalGateReceipt(path).receipt ?? JSON.parse(readFileSync(path, 'utf8'));
    return { path, receipt };
  } catch {
    return null;
  }
}

export function runFormalCommandGate(gate, { version, expectedCommit, sourceBinding, artifactManifest = null, deliveryRoot, layout = null } = {}) {
  const paths = layout?.paths;
  const rootDir = paths?.sourceRoot ?? repoRoot;
  const candidateBinding = paths?.mode === 'release'
    ? { sourceRoot: rootDir, outputBaseRoot: paths.outputBaseRoot, candidateId: paths.candidateId } : null;
  const outputs = [];
  const commandArgv = [];
  for (const command of gate.steps) {
    const executable = command.command === 'npm' && process.platform === 'win32' ? 'npm.cmd' : (command.command ?? process.execPath);
    const args = command.command ? [...command.args] : [command.path, ...command.args];
    commandArgv.push(executable, ...args);
    const result = runReleaseProcess(executable, args, {
      cwd: rootDir,
      encoding: 'utf8',
      shell: false,
      ...(layout ? { env: createOfslOutputLayoutEnvironment(layout, process.env) } : {}),
    });
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
    outputs.push(output);
    if (result.error || result.status !== 0) {
      process.stderr.write(`[正式门禁失败] ${gate.name}: ${command.path}\n`);
      process.stderr.write(`[子进程标准输出]\n${result.stdout ?? ''}\n`);
      process.stderr.write(`[子进程标准错误]\n${result.stderr ?? ''}\n`);
      if (result.error) process.stderr.write(`[启动错误]\n${result.error.stack ?? result.error.message ?? String(result.error)}\n`);
      return {
        name: gate.name,
        status: 'failed',
        summary: `${command.path} 失败(${result.error ? 'spawn' : result.status}): ${output.slice(-480)}`,
        blocking: { code: gate.code, severity: 'ERROR', message: `formal gate ${gate.name} 未通过：${command.path}` },
        receiptReadback: false,
      };
    }
  }
  const readbacks = outputs.map(readFormalReceipt).filter(Boolean);
  if (gate.name === 'baseline' && readbacks.length === 0) {
    try {
      const baselineResult = JSON.parse(outputs.at(-1));
      if (baselineResult.status === 'GO' && baselineResult.record) {
        const record = JSON.parse(readFileSync(resolve(isCurrentV2Release(version) ? paths.outputBaseRoot : rootDir, baselineResult.record), 'utf8'));
        readbacks.push({ path: baselineResult.record, receipt: record });
      }
    } catch {
      // 下方统一以缺失/无效 underlying evidence 阻断。
    }
  }
  const readback = readbacks[0] ?? null;
  if (gate.requiresReceiptReadback && readbacks.length === 0) {
    return {
      name: gate.name,
      status: 'blocked',
      summary: `${gate.name} 命令退出 0，但缺少可读回的 structured receipt。`,
      blocking: { code: 'ARTIFACT_MISSING', severity: 'ERROR', message: `formal gate ${gate.name} 缺少真实 receipt readback。` },
      receiptReadback: false,
    };
  }
  const artifactManifestDigest = artifactManifest ? sha256OfCanonicalJson(artifactManifest) : null;
  const authorityContext = { rootDir, version, expectedCommit, deliveryRoot, layout, artifactManifest, artifactManifestDigest };
  const underlyingReasons = readbacks.flatMap(({ receipt }) => validateUnderlyingGateEvidence(gate.name, receipt, {
    expectedCommit,
    expectedType: underlyingTypeFor(gate.name, receipt),
    // Native/WASM/SDK/fresh/compat authority receipts have their own canonical
    // artifact/package digest contracts; formal receipts carry the gate digest.
    requireDigest: underlyingTypeFor(gate.name, receipt) === 'formal-gate-receipt',
    expectedGateName: ['coverage', 'sanitizer', 'stress', 'usage-gate'].includes(gate.name) ? receipt.gateName : null,
    authorityValidator: (underlying, context) => validateFormalUnderlyingAuthority(gate.name, underlying, { ...authorityContext, ...context }),
    authorityContext,
  }));
  if (underlyingReasons.length > 0) {
    return {
      name: gate.name,
      status: 'blocked',
      summary: `${gate.name} underlying receipt validator 阻断：${underlyingReasons.join('；')}`,
      blocking: { code: 'ARTIFACT_MISSING', severity: 'ERROR', message: `formal gate ${gate.name} underlying authority receipt 未达到 GO。` },
      receiptReadback: false,
    };
  }
  let formalReceipt;
  try {
    const receiptPath = candidateBinding
      ? resolve(candidateBinding.outputBaseRoot, `reports/release/${version}/formal-gates/${gate.name}/receipt.json`)
      : `temp/ofstd-release/${version}/formal-gates/${gate.name}/receipt.json`;
    if (candidateBinding && existsSync(receiptPath)) throw new Error('candidate formal gate receipt 已存在，禁止覆盖');
    formalReceipt = writeFormalGateReceipt({
      receiptPath,
      gateName: gate.name,
      commit: expectedCommit,
      command: { argv: commandArgv.length > 0 ? commandArgv : ['formal-gate', gate.name] },
      exitCode: 0,
      stdout: outputs.join('\n'),
      structuredResult: { outputs: outputs.map((output) => output.slice(-4000)), underlyingReceipt: readback?.receipt ?? null, ...(candidateBinding ? { candidateBinding } : {}) },
      sourceBinding,
    }, { rootDir }).receipt;
  } catch (error) {
    return {
      name: gate.name,
      status: 'blocked',
      summary: `${gate.name} formal receipt 写入失败：${error.message}`,
      blocking: { code: 'ARTIFACT_MISSING', severity: 'ERROR', message: `formal gate ${gate.name} 缺少 gate-specific receipt。` },
      receiptReadback: false,
    };
  }
  return {
    name: gate.name,
    status: 'passed',
    summary: gate.steps.map((command) => command.path).join(' + '),
    blocking: null,
    receiptReadback: true,
    receiptCommit: formalReceipt.commit,
    formalReceipt,
    underlyingReceipts: readbacks.map(({ receipt }) => receipt),
  };
}

function underlyingTypeFor(gateName, receipt) {
  if (gateName === 'native') return receipt.status === 'NATIVE_REQUIRED_READBACK' ? null : 'native-artifacts-receipt';
  if (gateName === 'coverage' || gateName === 'sanitizer' || gateName === 'stress' || gateName === 'usage-gate') return 'formal-gate-receipt';
  if (gateName === 'crosslang') return null;
  if (gateName === 'wasm') return 'wasm-artifacts-receipt';
  if (gateName === 'active-sdk') return 'sdk-package-receipt';
  if (gateName === 'offline') return 'fresh-offline-consumers-receipt';
  if (gateName === 'baseline') return null;
  return undefined;
}

export function validateFormalUnderlyingAuthority(gateName, receipt, {
  rootDir,
  version,
  expectedCommit,
  deliveryRoot,
  layout = null,
  artifactManifest,
  artifactManifestDigest,
} = {}) {
  const units = ofstdReleaseUnits({ rootDir });
  if (artifactManifest && artifactManifest.gitCommit !== expectedCommit) {
    return [`artifact manifest gitCommit 未绑定 source S：${artifactManifest.gitCommit ?? 'missing'}`];
  }
  if (gateName === 'native') {
    if (receipt?.status === 'NATIVE_REQUIRED_READBACK') {
      const receiptsByTarget = {};
      for (const entry of receipt.receiptPaths ?? []) {
        if (!entry?.releasePlatform || typeof entry.path !== 'string') continue;
        try {
          receiptsByTarget[entry.releasePlatform] = JSON.parse(readFileSync(resolve(rootDir, entry.path), 'utf8'));
        } catch (error) {
          return [`native required readback receipt 无法读取：${entry.path}（${error.message}）`];
        }
      }
      return validateRequiredNativeReleaseReceipts({ receiptsByTarget, version, commit: expectedCommit, units, rootDir });
    }
    return validateNativeReleaseReceipt(receipt, {
      version,
      commit: expectedCommit,
      platform: receipt?.platform,
      arch: receipt?.arch,
      expectedArtifactPaths: expectedNativeArtifactSpecs({ units, platform: receipt?.platform, arch: receipt?.arch }).map((item) => item.path),
      rootDir,
    });
  }
  if (gateName === 'wasm') {
    return validateWasmReleaseReceipt(receipt, {
      version,
      commit: expectedCommit,
      expectedUnits: units,
      expectedArtifactPaths: expectedWasmArtifactSpecs({ units }).map((item) => item.path),
      rootDir,
      layout,
    });
  }
  const bindFormalLayout = (artifactRoot, targetDelivery) => buildFreshOfflineFormalBinding({
    root: rootDir, version,
    formalBinding: { candidateId: layout?.paths?.candidateId, outputRoot: layout?.paths?.outputBaseRoot },
    sourceCommit: expectedCommit, artifactRoot, deliveryRoot: targetDelivery, layout,
  });
  if (gateName === 'active-sdk') {
    const stageRoot = receipt?.stageRoot ? resolve(receipt.stageRoot) : null;
    const artifactRoot = stageRoot ? resolve(stageRoot, 'artifacts') : resolvePackagesArtifactRoot(layout, rootDir);
    const validatedDeliveryRoot = stageRoot
      ? resolve(stageRoot, 'delivery')
      : layout ? resolve(layout.paths.sdk, 'modules', 'ofstd') : resolve(rootDir, deliveryRoot);
    const plan = buildOfstdSdkPackagePlan({ version, rootDir, configuration: receipt?.configuration, artifactRoot,
      ...(isCurrentV2Release(version) ? { layout } : {}) });
    if (plan.status !== 'GO') return plan.failures;
    const failures = verifySdkReceiptReadback({ receipt, packageSpecs: plan.packageSpecs, artifactRoot, deliveryRoot: validatedDeliveryRoot }).failures;
    if (isCurrentV2Release(version)) {
      const expected = bindFormalLayout(artifactRoot, validatedDeliveryRoot);
      for (const [key, value] of Object.entries(expected)) if (receipt?.sourceLayout?.[key] !== value) failures.push(`SDK receipt sourceLayout ${key} 不一致`);
    }
    return failures;
  }
  if (gateName === 'offline') {
    const artifactRoot = resolvePackagesArtifactRoot(layout, rootDir);
    const freshDeliveryRoot = layout ? resolve(layout.paths.sdk, 'modules', 'ofstd') : resolve(rootDir, deliveryRoot);
    const expectedSourceLayout = isCurrentV2Release(version) ? bindFormalLayout(artifactRoot, freshDeliveryRoot) : null;
    return verifyFreshOfflineConsumerReceipt({
      receipt, expectedCommit, root: rootDir, artifactRoot, deliveryRoot: freshDeliveryRoot,
      ...(isCurrentV2Release(version) ? { layout } : {}), expectedSourceLayout,
    });
  }
  if (gateName === 'crosslang') {
    return validateCompatibilityReceipt(receipt, { currentCommit: expectedCommit, liveWorktreeStatus: '' }).reasons;
  }
  if (['coverage', 'sanitizer', 'stress', 'usage-gate'].includes(gateName)) {
    const allowedNames = gateName === 'coverage' ? ['coverage-ts', 'coverage-cpp'] : [gateName];
    if (!allowedNames.includes(receipt?.gateName)) return [`formal underlying receipt gateName=${receipt?.gateName ?? 'missing'} 不匹配 ${allowedNames.join('/')}`];
    return validateFormalGateReceipt(receipt, { gateName: receipt.gateName, expectedCommit });
  }
  return [];
}

function formalDiagnosticReport(version, profile, reason) {
  return {
    report: {
      version,
      status: 'failed',
      blockingItems: profile.map((gate) => ({ code: gate.code, severity: 'ERROR', message: `formal gate ${gate.name}: ${reason}` })),
      gates: profile.map((gate) => ({ name: gate.name, status: 'blocked', summary: reason })),
      baselines: { againstVersion: 'not-run', idl: 'not-run', abi: 'not-run' },
      artifacts: { manifest: `reports/release/${version}/artifact_manifest.json` },
    },
    path: null,
    schemaFailures: [],
  };
}

export function appendBlockingItems(target, blocking) {
  for (const item of Array.isArray(blocking) ? blocking : [blocking]) {
    if (item) target.push(item);
  }
}

function buildOfstdAuditReport(version, {
  against = 'none', quick = false, reuseValidatedBuild = false, deliveryRoot, outputRoot = repoRoot,
  candidateManifest = null, ciEnvironment = null, layout = null, baselineInputs,
} = {}) {
  if (reuseValidatedBuild) {
    assertValidatedBuildReuse({ moduleNames: ofstdReleaseUnits(), compositionName: 'ofstd', outputBaseRoot: outputRoot, layout });
  }
  const profile = buildOfstdFormalProfile(version, { reuseValidatedBuild, deliveryRoot, against, layout, baselineInputs });
  const inputWorktreeStatus = gitWorktreeStatus();
  if (inputWorktreeStatus === null) return formalDiagnosticReport(version, profile, '无法读取 source checkout 状态，禁止进入 formal gate。');
  if (inputWorktreeStatus !== '') return formalDiagnosticReport(version, profile, `source checkout dirty，formal gate 未运行：${inputWorktreeStatus}`);
  if (quick) return formalDiagnosticReport(version, profile, '--quick 仅允许诊断；required gate 明确 blocked。');
  const sourceCommit = gitCommit();
  let releaseBinding;
  try {
    releaseBinding = releaseBindingAtRoot(version, { commit: sourceCommit });
  } catch (error) {
    return formalDiagnosticReport(version, profile, `source declaration anchor/release binding 无效：${error.message}`);
  }
  if (!releaseBinding) return formalDiagnosticReport(version, profile, 'source declaration anchor 缺失，formal report/manifest 不写盘。');
  const sourceBinding = { commit: sourceCommit, worktreeStatus: '', releaseBinding };
  const candidateContext = { version, expectedCommit: sourceCommit, sourceBinding, layout, outputRoot, expectedCandidateId: candidateManifest?.candidateId, ciEnvironment };
  if (candidateManifest) assertCandidateStagePassed({ rootDir: repoRoot, stageName: 'ci', ...candidateContext });

  const blockingItems = [];
  const rawResults = [];
  const ordered = [];
  const append = (result) => {
    rawResults.push(result);
    ordered.push({ name: result.name, status: result.status, summary: result.summary, formalReceipt: result.formalReceipt });
    appendBlockingItems(blockingItems, result.blocking);
  };

  const preBaselineGates = profile.filter((gate) => PRE_BASELINE_FORMAL_GATE_NAMES.has(gate.name));
  const baselineGate = profile.find((gate) => gate.name === 'baseline');
  const commitBindingGateSpec = profile.find((gate) => gate.name === 'release-commit-binding');
  const moduleFormalGates = profile.filter((gate) => !PRE_BASELINE_FORMAL_GATE_NAMES.has(gate.name)
    && gate.name !== 'baseline'
    && gate.name !== 'release-commit-binding');

  for (const gate of preBaselineGates) {
    append(candidateManifest
      ? candidateFormalStageGate(gate, { stageName: 'ci', ...candidateContext })
      : runFormalCommandGate(gate, { version, expectedCommit: sourceCommit, sourceBinding, deliveryRoot, layout }));
  }
  const diff = releaseBaselineDiff({ version, against, moduleName: 'foundation', layout, baselineInputs });
  const baseline = resolveBaselineGateResult(diff, { version, candidateManifest: isCurrentV2Release(version) ? null : candidateManifest });
  if (baseline.status !== 'passed') append({ ...baseline, receiptReadback: false });
  else if (baseline.approvedBreakingCutover) append(candidateFormalStageGate(baselineGate, { stageName: 'candidate:preflight', ...candidateContext, detail: baseline.summary }));
  else append(runFormalCommandGate(baselineGate, { version, expectedCommit: sourceCommit, sourceBinding, deliveryRoot, layout }));
  for (const gate of moduleFormalGates) {
    const candidateReadback = candidateManifest ? candidateOfstdFormalReadbackStage(gate.name) : null;
    if (candidateReadback) {
      let offlineReadback = null;
      if (candidateManifest && gate.name === 'offline') {
        try {
          offlineReadback = readCandidateFreshOfflineReceipt({ version, candidateManifest, outputRoot, deliveryRoot, layout });
        } catch (error) {
          append({
            name: gate.name, status: 'blocked', summary: error.message, receiptReadback: false,
            blocking: { code: 'ARTIFACT_MISSING', severity: 'ERROR', message: `formal gate ${gate.name} candidate receipt readback 失败。` },
          });
          continue;
        }
      }
      append(candidateFormalStageGate(gate, {
        stageName: candidateReadback.stageName, ...candidateContext, detail: candidateReadback.detail,
        underlyingReceipts: offlineReadback ? [offlineReadback.receipt] : [],
        underlyingReceiptReferences: offlineReadback ? [offlineReadback.reference] : [],
      }));
      continue;
    }
    append(runFormalCommandGate(gate, { version, expectedCommit: sourceCommit, sourceBinding, deliveryRoot, layout }));
  }

  let manifestResult;
  try {
    manifestResult = buildManifest(version, { moduleName: 'foundation', deliveryRoot, outputRoot, requireReleaseBinding: true, releaseBinding, candidateManifest, layout });
  } catch (error) {
    blockingItems.push({ code: 'ARTIFACT_MISSING', severity: 'ERROR', message: `manifest/release binding 写入阻塞：${error.message}` });
    manifestResult = { manifest: null, path: null, missing: [], schemaFailures: [], deliveryFailures: [] };
  }
  if (manifestResult.missing.length > 0) blockingItems.push({ code: 'ARTIFACT_MISSING', severity: 'ERROR', message: `manifest 缺失期望产物: ${manifestResult.missing.join(', ')}` });
  if (manifestResult.schemaFailures.length > 0) blockingItems.push({ code: 'SCHEMA_INVALID', severity: 'ERROR', message: `artifact_manifest schema 校验失败: ${manifestResult.schemaFailures.length} 项` });
  if (manifestResult.deliveryFailures.length > 0) blockingItems.push({ code: 'ARTIFACT_MISSING', severity: 'ERROR', message: `consumer/artifact manifest 校验失败: ${manifestResult.deliveryFailures.join('；')}` });

  append(runFormalCommandGate(commitBindingGateSpec, { version, expectedCommit: sourceCommit, sourceBinding, deliveryRoot, layout }));
  const validation = validateOfstdAuditGateResults(rawResults, { expectedCommit: sourceCommit, candidateManifest, layout, ciEnvironment });
  for (const reason of validation.reasons) blockingItems.push({ code: 'TEST_MATRIX_FAILED', severity: 'ERROR', message: reason });

  const commonReceipt = createReleaseReceipt({
    version, artifactManifest: manifestResult.manifest, configuration: ofstdReleaseConfiguration(),
    commit: manifestResult.manifest?.gitCommit ?? gitCommit(), worktreeStatus: inputWorktreeStatus, releaseBinding: manifestResult.manifest?.releaseBinding,
  });
  const boundGates = ordered.map((gate) => {
    const common = {
      version, commit: commonReceipt.commit, worktreeStatus: commonReceipt.worktreeStatus,
      artifactManifestDigest: commonReceipt.artifactManifestDigest, configurationDigest: commonReceipt.configurationDigest, releaseBinding: commonReceipt.releaseBinding,
    };
    return {
      name: gate.name, status: gate.status, summary: gate.summary,
      receipt: gate.formalReceipt ? bindFormalGateReceipt(gate.formalReceipt, common) : common,
    };
  });
  const report = {
    version,
    status: blockingItems.some((item) => item.severity === 'ERROR') ? 'failed' : 'passed',
    blockingItems,
    gates: boundGates,
    baselines: {
      againstVersion: diff.againstVersion,
      idl: diff.firstRelease ? 'first-release' : `diffed against ${diff.againstVersion}`,
      abi: diff.firstRelease ? 'first-release' : `diffed against ${diff.againstVersion}`,
    },
    artifacts: { manifest: manifestResult.path ?? `reports/release/${version}/artifact_manifest.json` },
  };
  const schemaFailures = validateAgainstSchema(report, loadSchema(AUDIT_SCHEMA));
  assertCandidateReportWritable(layout, { sourceRoot: repoRoot, outputRoot,
    writePaths: [resolve(outputRoot, 'reports/release', version, 'audit_report.json')] });
  const path = writeCanonicalJson(`reports/release/${version}/audit_report.json`, report, { rootDir: outputRoot });
  return { report, path, schemaFailures };
}

export function validateOfstdAuditGateResults(results, { ciEnvironment, ...options }) {
  options.environment = restoreCandidateCiEnvironment(ciEnvironment, options.environment);
  return validateOfstdFormalGateResults(results, options);
}

export function releaseBaselineDiff({ version, against, moduleName, layout, baselineInputs } = {}) {
  if (!isCurrentV2Release(version)) return diffAgainst(against, { moduleName, layout });
  const profile = moduleName === 'foundation' ? 'ofstd' : moduleName;
  const result = readbackCurrentV2Baseline({ ...baselineInputs, version, profile, against, layout, rootDir: repoRoot });
  return {
    againstVersion: against, firstRelease: false,
    findings: result.status === 'GO' ? result.findings : result.reasons.map((message) => ({ code: 'ABI_BREAKING_CHANGE', message })),
  };
}

export function buildAuditReport(version, options = {}) {
  assertReleaseVersion(version);
  validateMaterializationRoots(options.outputRoot ?? repoRoot, repoRoot);
  const {
    against = 'none',
    quick = false,
    moduleName = DEFAULT_RELEASE_MODULE,
    reuseValidatedBuild = false,
    deliveryRoot = null,
    outputRoot = repoRoot,
    candidateManifest = null,
    ciEnvironment = null,
    layout: suppliedLayout = null,
    baselineInputs,
  } = options;
  if (ciEnvironment && !candidateManifest) throw new Error('CI 原环境仅用于 candidate release');
  if (typeof deliveryRoot !== 'string' || deliveryRoot.length === 0) {
    throw new Error('release audit 必须显式指定 --delivery-root；禁止读取 dist/sdk 默认路径');
  }
  const resolvedOutputRoot = resolve(repoRoot, outputRoot);
  const layout = resolveReleaseOutputLayout({ sourceRoot: repoRoot, outputRoot: resolvedOutputRoot, layout: suppliedLayout });
  if (layout && !isAbsolute(deliveryRoot)) throw new Error('绑定 OFSL 输出布局时 release --delivery-root 必须是绝对物理路径');
  const selectedDeliveryRoot = resolve(repoRoot, deliveryRoot);
  const canonicalModuleName = assertSupportedReleaseModule(moduleName);
  if (layout?.paths?.mode === 'release' && relative(resolve(layout.paths.sdk, 'modules',
    canonicalModuleName === 'foundation' ? 'ofstd' : canonicalModuleName), selectedDeliveryRoot) !== '') {
    throw new Error('SDK deliveryRoot 与布局 profile 不一致');
  }
  const reportOptions = { sourceRoot: repoRoot, outputRoot: resolvedOutputRoot, allowUnclaimed: true,
    writePaths: [resolve(resolvedOutputRoot, 'reports/release', version, 'audit_report.json')] };
  assertCandidateReportWritable(layout, reportOptions);
  ensureOrdinaryCandidateOwner(layout);
  assertCandidateReportWritable(layout, { ...reportOptions, allowUnclaimed: false });
  if (canonicalModuleName === 'foundation') {
    return buildOfstdAuditReport(version, { against, quick, reuseValidatedBuild, deliveryRoot: selectedDeliveryRoot, outputRoot: resolvedOutputRoot, candidateManifest, layout, ciEnvironment, baselineInputs });
  }
  if (reuseValidatedBuild) {
    assertValidatedBuildReuse({
      moduleNames: [canonicalModuleName],
      outputBaseRoot: resolvedOutputRoot,
      layout,
    });
  }
  const blockingItems = [];
  const inputWorktreeStatus = gitWorktreeStatus();
  const ordered = [];
  const commandGates = commandGatesForModule(canonicalModuleName, version, { deliveryRoot: selectedDeliveryRoot });
  const pushGate = (result) => {
    ordered.push({ name: result.name, status: result.status, summary: result.summary });
    if (result.blocking) {
      blockingItems.push(result.blocking);
    }
  };

  const candidateContext = { layout, expectedCandidateId: candidateManifest?.candidateId };
  if (candidateManifest) assertCandidateStagePassed({ rootDir: repoRoot, stageName: 'ci', ...candidateContext });
  for (const gate of commandGates) {
    pushGate(candidateManifest ? candidateStageGate(gate.name, 'ci', candidateContext) : runCommandGate(gate, quick));
  }

  const diff = releaseBaselineDiff({ version, against, moduleName: canonicalModuleName, layout, baselineInputs });
  const baseline = resolveBaselineGateResult(diff, { version, candidateManifest: isCurrentV2Release(version) ? null : candidateManifest });
  ordered.push({ name: baseline.name, status: baseline.status, summary: baseline.summary });
  blockingItems.push(...baseline.blocking);

  for (const gate of moduleCommandGates(canonicalModuleName, version, { reuseValidatedBuild, deliveryRoot: selectedDeliveryRoot })) {
    pushGate(candidateManifest ? candidateStageGate(gate.name, 'ci', candidateContext) : runCommandGate(gate, quick));
  }

  if (canonicalModuleName === 'crypto') {
    if (!candidateManifest) {
      for (const gate of collectCompositeEvidenceGates({ quick })) pushGate(gate);
    }

    const coverage = runCoverageGate(quick, { reuseValidatedBuild });
    ordered.push(coverage.gate);
    blockingItems.push(...coverage.blocking);

    const sanitizer = runSanitizerGate(quick, { reuseValidatedBuild });
    ordered.push(sanitizer.gate);
    blockingItems.push(...sanitizer.blocking);
  } else if (canonicalModuleName === 'filesystem') {
    if (quick) {
      pushGate({ name: 'filesystem-coverage', status: 'skipped', summary: '--quick 诊断模式跳过；filesystem coverage release gate 仍为必需证据', blocking: { code: 'COVERAGE_BELOW_THRESHOLD', severity: 'ERROR', message: 'filesystem coverage 被 --quick 跳过，不能作为 release 通过依据' } });
      pushGate({ name: 'filesystem-sanitizer', status: 'skipped', summary: '--quick 诊断模式跳过；filesystem sanitizer release gate 仍为必需证据', blocking: { code: 'TEST_MATRIX_FAILED', severity: 'ERROR', message: 'filesystem sanitizer 被 --quick 跳过，不能作为 release 通过依据' } });
    } else {
      const coverage = runFilesystemCoverageGate({ reuseValidatedBuild });
      pushGate(coverage.gate);
      coverage.blocking.forEach((item) => blockingItems.push(item));
      const sanitizer = runFilesystemSanitizerGate();
      pushGate(sanitizer.gate);
      sanitizer.blocking.forEach((item) => blockingItems.push(item));
    }
  }

  const manifestResult = buildManifest(version, { moduleName: canonicalModuleName, deliveryRoot: selectedDeliveryRoot, outputRoot: resolvedOutputRoot, layout });
  if (manifestResult.missing.length > 0) {
    blockingItems.push({
      code: 'ARTIFACT_MISSING',
      severity: 'ERROR',
      message: `manifest 缺失期望产物: ${manifestResult.missing.join(', ')}`,
    });
  }
  if (manifestResult.schemaFailures.length > 0) {
    blockingItems.push({
      code: 'SCHEMA_INVALID',
      severity: 'ERROR',
      message: `artifact_manifest schema 校验失败: ${manifestResult.schemaFailures.length} 项`,
    });
  }
  if (manifestResult.deliveryFailures.length > 0) {
    blockingItems.push({
      code: 'ARTIFACT_MISSING',
      severity: 'ERROR',
      message: `consumer/artifact manifest 校验失败: ${manifestResult.deliveryFailures.join('；')}`,
    });
  }
  pushGate(commitBindingGate(manifestResult.manifest, inputWorktreeStatus));

  const receipt = createReleaseReceipt({
    version,
    artifactManifest: manifestResult.manifest,
    configuration: releaseConfigurationForModule(canonicalModuleName),
    commit: manifestResult.manifest?.gitCommit ?? gitCommit(),
    worktreeStatus: inputWorktreeStatus,
    releaseBinding: manifestResult.manifest?.releaseBinding,
  });
  const boundGates = ordered.map((gate) => ({ ...gate, receipt }));

  const status = blockingItems.some((item) => item.severity === 'ERROR') ? 'failed' : 'passed';
  const report = {
    version,
    status,
    blockingItems,
    gates: boundGates,
    baselines: {
      againstVersion: diff.againstVersion,
      idl: diff.firstRelease ? 'first-release' : `diffed against ${diff.againstVersion}`,
      abi: diff.firstRelease ? 'first-release' : `diffed against ${diff.againstVersion}`,
    },
    artifacts: { manifest: manifestResult.path },
  };

  const schemaFailures = validateAgainstSchema(report, loadSchema(AUDIT_SCHEMA));
  assertCandidateReportWritable(layout, { sourceRoot: repoRoot, outputRoot: resolvedOutputRoot,
    writePaths: [resolve(resolvedOutputRoot, 'reports/release', version, 'audit_report.json')] });
  const path = writeCanonicalJson(`reports/release/${version}/audit_report.json`, report, { rootDir: resolvedOutputRoot });
  return { report, path, schemaFailures };
}

function readCliOption(args, name) {
  const prefix = `${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline !== undefined) return inline.slice(prefix.length);
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

function main() {
  const args = process.argv.slice(2);
  const version = args.find((arg) => !arg.startsWith('--'));
  const quick = args.includes('--quick');
  const reuseValidatedBuild = args.includes('--reuse-validated-build');
  const against = readCliOption(args, '--against') ?? 'none';
  const moduleName = parseReleaseModule(args);
  const deliveryRoot = readCliOption(args, '--delivery-root');
  const rawOutputRoot = readCliOption(args, '--output-root') ?? readCliOption(args, '--out-dir') ?? repoRoot;
  const outputRoot = resolve(repoRoot, rawOutputRoot);
  const layout = resolveReleaseOutputLayout({ sourceRoot: repoRoot, outputRoot, args, environment: process.env });
  if (!version) {
    const allowedModules = [...RELEASE_ELIGIBLE_MODULES, 'ofstd'].join('|');
    console.error(`usage: node scripts/release/build-audit-report.mjs <semver> --delivery-root <dir> [--against=<v>] [--quick] [--module=${allowedModules}]`);
    process.exit(1);
  }
  if (!deliveryRoot || deliveryRoot.startsWith('--')) {
    console.error('[build:release-audit] 必须显式指定 --delivery-root；禁止回退到 dist/sdk');
    process.exit(1);
  }
  const { report, path, schemaFailures } = buildAuditReport(version, {
    against, quick, moduleName, reuseValidatedBuild, deliveryRoot, outputRoot, layout,
  });
  console.log(`[build:release-audit] ${path ? `wrote ${path}` : 'formal report not written'}（status=${report.status}, gates=${report.gates.length}, blocking=${report.blockingItems.length}）`);
  if (schemaFailures.length > 0) {
    for (const failure of schemaFailures) console.error(`[build:release-audit] schema 校验失败: ${failure}`);
    process.exit(1);
  }
}

if (process.argv[1]?.endsWith('build-audit-report.mjs')) {
  main();
}
