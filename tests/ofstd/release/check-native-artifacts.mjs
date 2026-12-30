#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { ofstdReleaseUnits, parseReleaseModule } from '../../../scripts/release/module-profiles.mjs';
import {
  collectToolVersions,
  fileExists,
  gitCommit,
  gitWorktreeStatus,
  readText,
  repoRoot,
  sha256OfFile,
  sizeOfFile,
  writeCanonicalJson,
} from '../../../scripts/release/lib/release-utils.mjs';
import {
  REQUIRED_NATIVE_RUNTIME_PLATFORMS,
  expectedNativeArtifactSpecs,
  inspectNativeArtifacts,
  nativeReceiptPath,
  validateRequiredNativeReleaseReceipts,
  validateNativeReleaseReceipt,
} from '../../../scripts/release/lib/native-artifacts.mjs';
import { RECEIPT_STATUS_GO, RECEIPT_STATUS_NO_GO, RECEIPT_TYPES } from '../../../scripts/release/lib/receipt-contract.mjs';
import { assertValidatedBuildReuse } from '../../../scripts/sdk/pack.mjs';

const DEFAULT_VERSION = '1.0.0';

main();

function main() {
  const args = process.argv.slice(2);
  assertNoBypassFlags(args);
  const version = parseVersion(args);
  const reuseValidatedBuild = args.includes('--reuse-validated-build');
  const moduleName = parseModule(args);
  if (moduleName !== 'foundation') {
    fail([`OFSTD native artifacts checker 仅支持 --module ofstd/foundation，实际 ${moduleName}`]);
  }

  const worktreeStatus = gitWorktreeStatus();
  if (worktreeStatus === null) fail(['无法读取 git status，禁止生成 native release receipt']);
  if (args.includes('--readback-required-platforms')) {
    assertRequiredNativeReadbackPreconditions(worktreeStatus);
    validateRequiredNativeReadback({ version, worktreeStatus });
    return;
  }
  if (worktreeStatus !== '') fail([`当前 checkout 非 clean，禁止绑定 native release receipt：${worktreeStatus}`]);

  const units = ofstdReleaseUnits();
  if (reuseValidatedBuild) {
    assertValidatedBuildReuse({ moduleNames: units, compositionName: 'ofstd' });
  } else {
    for (const unit of units) {
      runNode(['scripts/native/build-module-native.mjs', '--module', unit], `native build ${unit}`);
    }
  }
  const nativeCheck = runNode([
    'tests/ofstd/native/check-native.mjs',
    '--build',
  ], 'native conformance');
  const nativeCheckJson = parseNativeCheck(nativeCheck.stdout);
  const commit = gitCommit();
  const platform = process.platform;
  const arch = process.arch;
  const target = REQUIRED_NATIVE_RUNTIME_PLATFORMS.find((item) => item.platform === platform && item.arch === arch);
  if (!target) fail([`当前 host 无 canonical native releasePlatform：${platform}-${arch}`]);
  const specs = expectedNativeArtifactSpecs({ units, platform, arch });
  const stagedSpecs = expectedNativeArtifactSpecs({ units, requiredPlatforms: [target] });
  const stagingFailures = stageNativeArtifacts(specs, stagedSpecs);
  const inspected = inspectNativeArtifacts(stagedSpecs, nativeArtifactFileInfo);
  const receipt = {
    version,
    module: 'ofstd',
    canonicalModule: 'foundation',
    receiptType: RECEIPT_TYPES.native,
    status: stagingFailures.length === 0 && inspected.failures.length === 0 ? RECEIPT_STATUS_GO : RECEIPT_STATUS_NO_GO,
    laneStatus: stagingFailures.length === 0 && inspected.failures.length === 0 ? 'HOST_NATIVE_RECEIPT' : 'HOST_NATIVE_FAILED',
    commit,
    worktreeStatus,
    platform,
    arch,
    units,
    activeTargets: nativeCheckJson.activeTargets,
    frozenTargetsNotStartedByDefault: nativeCheckJson.frozenTargetsNotStartedByDefault,
    nativeCheck: nativeCheckJson,
    toolVersions: collectToolVersions(),
    artifacts: inspected.artifacts,
    failures: [...stagingFailures, ...inspected.failures],
  };
  const validationFailures = validateNativeReleaseReceipt(receipt, {
    version,
    commit,
    platform,
    arch,
    expectedArtifactPaths: stagedSpecs.map((spec) => spec.path),
  });
  const failures = [...stagingFailures, ...inspected.failures, ...validationFailures];
  receipt.status = failures.length === 0 ? RECEIPT_STATUS_GO : RECEIPT_STATUS_NO_GO;
  receipt.laneStatus = failures.length === 0 ? 'HOST_NATIVE_RECEIPT' : 'HOST_NATIVE_FAILED';
  receipt.failures = failures;

  const receiptPath = writeCanonicalJson(
    `temp/ofstd-release/${version}/native/${platform}-${arch}/native-artifacts-receipt.json`,
    receipt,
  );
  if (failures.length > 0) {
    fail(failures, receiptPath);
  }
  console.log(JSON.stringify({
    ok: true,
    status: receipt.status,
    receipt: receiptPath,
    commit,
    platform,
    arch,
    units: units.length,
    artifacts: receipt.artifacts.length,
    activeTargets: receipt.activeTargets,
    frozenTargetsNotStartedByDefault: receipt.frozenTargetsNotStartedByDefault,
  }, null, 2));
}

function stageNativeArtifacts(sourceSpecs, stagedSpecs) {
  const failures = [];
  if (sourceSpecs.length !== stagedSpecs.length) return ['native staging spec 数量不一致'];
  for (let index = 0; index < sourceSpecs.length; index += 1) {
    const source = sourceSpecs[index].path;
    const target = stagedSpecs[index].path;
    try {
      mkdirSync(dirname(resolve(repoRoot, target)), { recursive: true });
      copyFileSync(resolve(repoRoot, source), resolve(repoRoot, target));
    } catch (error) {
      failures.push(`native staging 失败：${source} -> ${target}（${error.message}）`);
    }
  }
  return failures;
}

function validateRequiredNativeReadback({ version, worktreeStatus }) {
  const commit = gitCommit();
  const units = ofstdReleaseUnits();
  const receiptPaths = [];
  const readFailures = [];
  const receiptsByTarget = new Map();
  for (const target of REQUIRED_NATIVE_RUNTIME_PLATFORMS) {
    const path = nativeReceiptPath({ version, platform: target.platform, arch: target.arch });
    receiptPaths.push({ ...target, path });
    if (!fileExists(path)) continue;
    try {
      receiptsByTarget.set(target.releasePlatform, JSON.parse(readText(path)));
    } catch (error) {
      readFailures.push(`required native receipt JSON 无效：${target.releasePlatform} (${path}) ${error.message}`);
    }
  }
  const failures = [
    ...(worktreeStatus === '' ? [] : [`当前 checkout 非 clean，禁止绑定 required native readback：${worktreeStatus}`]),
    ...readFailures,
    ...validateRequiredNativeReleaseReceipts({
      receiptsByTarget,
      version,
      commit,
      units,
    }),
  ];
  const summary = {
    version,
    module: 'ofstd',
    canonicalModule: 'foundation',
    status: failures.length === 0 ? 'NATIVE_REQUIRED_READBACK' : 'NO-GO',
    commit,
    worktreeStatus,
    requiredPlatforms: REQUIRED_NATIVE_RUNTIME_PLATFORMS,
    receiptPaths,
    failures,
  };
  const summaryPath = writeCanonicalJson(
    `temp/ofstd-release/${version}/native/native-required-readback.json`,
    summary,
  );
  if (failures.length > 0) fail(failures, summaryPath);
  console.log(JSON.stringify({
    ok: true,
    status: summary.status,
    receipt: summaryPath,
    commit,
    requiredPlatforms: summary.requiredPlatforms.map((target) => target.releasePlatform),
  }, null, 2));
}

function assertRequiredNativeReadbackPreconditions(worktreeStatus) {
  if (worktreeStatus !== '') {
    fail([`当前 checkout 非 clean，禁止写 required native readback receipt：${worktreeStatus}`]);
  }
  const commit = gitCommit();
  if (!/^[0-9a-f]{40}$/.test(commit) || /^0{40}$/.test(commit)) {
    fail(['无法读取真实 source commit，禁止写 required native readback receipt']);
  }
  try {
    const units = ofstdReleaseUnits();
    if (!Array.isArray(units) || units.length === 0) fail(['OFSTD release units 缺失，禁止写 required native readback receipt']);
  } catch (error) {
    fail([`OFSTD release units 无法读取，禁止写 required native readback receipt：${error.message}`]);
  }
}

function parseVersion(args) {
  const versionArg = args.find((arg) => arg.startsWith('--version='));
  if (versionArg) return versionArg.slice('--version='.length);
  const index = args.indexOf('--version');
  if (index !== -1) {
    const value = args[index + 1];
    if (!value || value.startsWith('--')) throw new Error('--version requires a value');
    return value;
  }
  const positional = args.find((arg, index) => !arg.startsWith('--') && args[index - 1] !== '--module');
  return positional ?? DEFAULT_VERSION;
}

function parseModule(args) {
  return parseReleaseModule(args.some((arg) => arg === '--module' || arg.startsWith('--module='))
    ? args
    : ['--module', 'ofstd']);
}

function assertNoBypassFlags(args) {
  const forbidden = args.filter((arg) => /^--(?:include-frozen|quick|fast|skip(?:-|=|$)|no-)/i.test(arg));
  if (forbidden.length > 0) {
    throw new Error(`native artifact checker 禁止 bypass 参数：${forbidden.join(', ')}`);
  }
}

function nativeArtifactFileInfo(path) {
  if (!fileExists(path)) return { exists: false };
  return {
    exists: true,
    sizeBytes: sizeOfFile(path),
    sha256: sha256OfFile(path),
  };
}

function runNode(args, label) {
  const result = spawnSync(process.execPath, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    env: process.env,
    timeout: 30 * 60 * 1000,
  });
  if (result.error) {
    throw new Error(`${label} 启动失败：${result.error.message}`);
  }
  if (result.status !== 0) {
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`${label} exit=${result.status}${output ? `\n${output}` : ''}`);
  }
  return { stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function parseNativeCheck(stdout) {
  try {
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`native conformance 未输出 JSON receipt：${error.message}`);
  }
}

function fail(failures, receiptPath = null) {
  console.error(JSON.stringify({
    ok: false,
    status: 'NO-GO',
    receipt: receiptPath,
    failures,
  }, null, 2));
  process.exit(1);
}
