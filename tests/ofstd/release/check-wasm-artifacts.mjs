#!/usr/bin/env node
// OFSTD WASM release checker：从同一 clean candidate 构建全部 units，
// 复用既有 WASM/parity/browser 入口并生成唯一 wasm staging receipt。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { ofstdReleaseConfiguration } from '../../../scripts/release/lib/release-binding.mjs';
import {
  ofstdReleaseUnits,
  parseReleaseModule,
} from '../../../scripts/release/module-profiles.mjs';
import {
  assertRegularFilePath,
  collectToolVersions,
  fileExists,
  gitCommit,
  gitWorktreeStatus,
  parseWasmBinaryExports,
  parseWasmExports,
  readBinary,
  readText,
  repoRoot,
  sha256OfFile,
  sizeOfFile,
  writeCanonicalJson,
} from '../../../scripts/release/lib/release-utils.mjs';
import {
  REQUIRED_WASM_BROWSERS,
  BROWSER_FULL_VECTOR_LEVEL,
  expectedWasmArtifactSpecs,
  inspectWasmArtifacts,
  validateWasmExports,
  validateWasmReleaseReceipt,
  wasmArtifactLocation,
  wasmReceiptPath,
} from '../../../scripts/release/lib/wasm-artifacts.mjs';
import { RECEIPT_STATUS_GO, RECEIPT_STATUS_NO_GO, RECEIPT_TYPES } from '../../../scripts/release/lib/receipt-contract.mjs';
import { resolveReleaseOutputLayout } from '../../../scripts/release/lib/ofsl-release-layout.mjs';
import { assertValidatedBuildReuse } from '../../../scripts/sdk/pack.mjs';

const DEFAULT_VERSION = '1.0.0';
const CHECK_TIMEOUT = 30 * 60 * 1000;
const GLUE_TIMEOUT = 120000;

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();

async function main() {
  const state = { version: null, commit: null, worktreeStatus: null, configuration: null, canWriteReceipt: false };
  try {
    const args = process.argv.slice(2);
    assertNoBypassFlags(args);
    const layout = resolveReleaseOutputLayout({
      sourceRoot: repoRoot,
      args,
      environment: process.env,
      legacyRootLayout: true,
    });
    const deliveryRoot = parseBrowserDeliveryRoot(args);
    const version = parseVersion(args);
    const reuseValidatedBuild = args.includes('--reuse-validated-build');
    state.version = version;
    wasmReceiptPath({ version });
    const moduleName = parseModule(args);
    if (moduleName !== 'foundation') {
      fail([`OFSTD WASM artifacts checker 仅支持 --module ofstd/foundation，实际 ${moduleName}`]);
    }

    const worktreeStatus = gitWorktreeStatus();
    if (worktreeStatus === null) fail(['无法读取 git status，禁止生成 WASM release receipt']);
    if (worktreeStatus !== '') {
      fail([`当前 checkout 非 clean，禁止绑定 WASM release receipt：${worktreeStatus}`]);
    }
    state.commit = gitCommit();
    state.worktreeStatus = worktreeStatus;
    state.configuration = ofstdReleaseConfiguration();
    state.canWriteReceipt = true;

    const units = ofstdReleaseUnits();
    if (reuseValidatedBuild) {
      assertWasmBuildReuse({
        units,
        layout,
        outputRoot: layout?.paths?.outputBaseRoot ?? repoRoot,
      });
    } else {
      for (const unit of units) {
        runNode(['scripts/wasm/build-module-wasm.mjs', '--module', unit, '--force'], `WASM build ${unit}`);
      }
    }

    const wasmCheck = parseCheckerJson(
      runNode(['tests/ofstd/wasm/check-wasm.mjs'], 'WASM conformance').stdout,
      'WASM conformance',
    );
    const parityCheck = parseCheckerJson(
      runNode(['tests/ofstd/wasm/check-parity.mjs',
        ...(reuseValidatedBuild ? ['--reuse-validated-build'] : [])], 'Native/WASM parity').stdout,
      'Native/WASM parity',
    );
    const glue = await loadWasmGlue(units, { layout });
    const exportEvidence = collectExportEvidence(units, { layout });
    const specs = expectedWasmArtifactSpecs({ units });
    const inspected = inspectWasmArtifacts(specs, (path) => wasmArtifactFileInfo(path, { layout }));
    const browser = collectBrowserEvidence({ deliveryRoot });
    const browserFullCapabilityStatus = REQUIRED_WASM_BROWSERS.every((name) => browser[name]?.status === 'passed')
      ? 'passed'
      : 'blocked';
    const commit = gitCommit();
    const receipt = {
      version,
      module: 'ofstd',
      canonicalModule: 'foundation',
      receiptType: RECEIPT_TYPES.wasm,
      status: RECEIPT_STATUS_GO,
      laneStatus: 'HOST_WASM_RECEIPT',
      commit,
      worktreeStatus,
      units,
      activeTargets: wasmCheck.activeTargets,
      frozenTargetsNotStartedByDefault: wasmCheck.frozenTargetsNotStartedByDefault,
      wasmCheck,
      parityCheck,
      glue,
      browser,
      browserCoverageLevel: BROWSER_FULL_VECTOR_LEVEL,
      browserCoverage: browser.chromium?.coverage ?? null,
      browserFullCapabilityStatus,
      exports: exportEvidence.entries,
      toolVersions: collectToolVersions(),
      artifacts: inspected.artifacts.map(stripSpecMetadata),
      failures: [...inspected.failures, ...exportEvidence.failures],
    };
    const failures = [...receipt.failures];
    const finalCommit = gitCommit();
    const finalWorktreeStatus = gitWorktreeStatus();
    if (finalCommit !== state.commit) failures.push('构建前后 HEAD commit 发生变化');
    if (finalWorktreeStatus !== '') failures.push(`最终 checkout 非 clean：${finalWorktreeStatus}`);
    receipt.finalCommit = finalCommit;
    receipt.finalWorktreeStatus = finalWorktreeStatus;
    const validationFailures = validateWasmReleaseReceipt(receipt, {
      version, commit: state.commit, expectedUnits: units, configuration: state.configuration,
      expectedArtifactPaths: specs.map((spec) => spec.path),
      rootDir: repoRoot,
      layout,
    });
    failures.push(...validationFailures);
    receipt.status = failures.length === 0 ? RECEIPT_STATUS_GO : RECEIPT_STATUS_NO_GO;
    receipt.laneStatus = failures.length === 0 ? 'HOST_WASM_RECEIPT' : 'HOST_WASM_FAILED';
    receipt.failures = failures;
    const receiptPath = writeCanonicalJson(wasmReceiptPath({ version }), receipt);
    if (failures.length > 0) fail(failures, receiptPath);
    console.log(JSON.stringify({
      ok: true,
      status: receipt.status,
      receipt: receiptPath,
      commit,
      units: units.length,
      artifacts: receipt.artifacts.length,
      browser: receipt.browser,
      activeTargets: receipt.activeTargets,
      frozenTargetsNotStartedByDefault: receipt.frozenTargetsNotStartedByDefault,
    }, null, 2));
  } catch (error) {
    const failure = error instanceof Error ? error.message : String(error);
    if (state.canWriteReceipt) {
      const path = wasmReceiptPath({ version: state.version });
      writeCanonicalJson(path, {
        version: state.version,
        module: 'ofstd',
        canonicalModule: 'foundation',
        receiptType: RECEIPT_TYPES.wasm,
        status: RECEIPT_STATUS_NO_GO,
        laneStatus: 'HOST_WASM_FAILED',
        commit: state.commit,
        worktreeStatus: state.worktreeStatus,
        finalCommit: gitCommit(),
        finalWorktreeStatus: gitWorktreeStatus(),
        failures: [failure],
      });
      fail([failure], path);
    }
    fail([failure]);
  }
}

export function collectExportEvidence(units, { layout = null } = {}) {
  const entries = [];
  const failures = [];
  for (const unit of units) {
    const cmakePath = `dist/wasm/${unit}/exports.cmake`;
    const binaryPath = `dist/wasm/${unit}/${unit}.wasm`;
    const cmakeLocation = wasmArtifactLocation(cmakePath, { layout });
    const binaryLocation = wasmArtifactLocation(binaryPath, { layout });
    const cmake = parseWasmExports(readText(cmakeLocation.path, { rootDir: cmakeLocation.rootDir }));
    const binary = parseWasmBinaryExports(readBinary(binaryLocation.path, { rootDir: binaryLocation.rootDir }));
    const unitFailures = validateWasmExports({ unit, cmakeExports: cmake, binaryExports: binary });
    failures.push(...unitFailures);
    entries.push({ unit, cmake, binary, failures: unitFailures });
  }
  return { entries, failures };
}

export async function loadWasmGlue(units, { layout = null } = {}) {
  const loaded = [];
  for (const unit of units) {
    const glueLocation = wasmArtifactLocation(`dist/wasm/${unit}/${unit}.js`, { layout });
    assertRegularFilePath(glueLocation.path, { rootDir: glueLocation.rootDir });
    const module = await withTimeout(
      import(`${pathToFileURL(glueLocation.absolutePath).href}?release=${Date.now()}`),
      GLUE_TIMEOUT,
      `${unit} JS glue import 超时`,
    );
    assert.equal(typeof module.default, 'function', `${unit} JS glue 未导出 Emscripten factory`);
    const instance = await withTimeout(module.default(), GLUE_TIMEOUT, `${unit} JS glue 初始化超时`);
    try {
      assert.equal(typeof instance._ofsn_alloc, 'function', `${unit} JS glue 缺少 _ofsn_alloc`);
      assert.equal(typeof instance._ofsn_free, 'function', `${unit} JS glue 缺少 _ofsn_free`);
      assert.ok(instance.HEAPU8?.buffer instanceof ArrayBuffer, `${unit} JS glue 缺少线性内存`);
      loaded.push({ unit, factory: 'default', linearMemoryBytes: instance.HEAPU8.buffer.byteLength });
    } finally {
      if (typeof instance.destroy === 'function') instance.destroy();
    }
  }
  return loaded;
}

function withTimeout(promise, timeoutMs, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Chromium 使用 OFSTD 专属入口；Firefox/Safari 必须有真实/外部 CI receipt，否则保持 NO-GO。
export function collectBrowserEvidence({ deliveryRoot = null, spawn = spawnSync } = {}) {
  const options = { deliveryRoot, spawn };
  const browser = {
    chromium: runBrowserGate('chromium', null, options),
    firefox: runBrowserGate('firefox', null, options),
    'safari-equivalent': runBrowserGate('webkit', 'safari', options),
  };
  return browser;
}

function runBrowserGate(engine, equivalentFor, { deliveryRoot, spawn }) {
  const runner = 'tests/browser/check-ofstd-wasm-chromium.mjs';
  const result = spawn(process.execPath, [runner, `--browser=${engine}`,
    ...(deliveryRoot === null ? [] : ['--delivery-root', deliveryRoot]),
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    env: process.env,
    timeout: CHECK_TIMEOUT,
  });
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  let parsed = null;
  try { parsed = JSON.parse(output); } catch { /* 失败输出由 summary 保留 */ }
  return {
    status: result.status === 0 && parsed?.status === 'passed' ? 'passed' : 'not-verified',
    engine,
    ...(equivalentFor ? { equivalentFor } : {}),
    runner,
    exitCode: result.status,
    playwright: parsed?.playwright,
    coverageLevel: parsed?.coverageLevel,
    coverage: parsed?.coverage,
    reason: result.status === 0 ? undefined : `${engine} OFSTD browser 入口未通过或环境缺失。`,
    summary: output.slice(-600),
  };
}

export function wasmArtifactFileInfo(path, { layout = null } = {}) {
  const location = wasmArtifactLocation(path, { layout });
  if (!fileExists(location.path, { rootDir: location.rootDir })) return { exists: false };
  return {
    exists: true,
    sizeBytes: sizeOfFile(location.path, { rootDir: location.rootDir }),
    sha256: sha256OfFile(location.path, { rootDir: location.rootDir }),
  };
}

export function assertWasmBuildReuse({
  units,
  layout = null,
  outputRoot = layout?.paths?.outputBaseRoot ?? repoRoot,
  environment = process.env,
} = {}) {
  if (layout) resolveReleaseOutputLayout({ sourceRoot: repoRoot, outputRoot, layout });
  return assertValidatedBuildReuse({
    moduleNames: units,
    compositionName: 'ofstd',
    environment,
    outputBaseRoot: outputRoot,
    layout,
  });
}

function stripSpecMetadata(artifact) {
  const { role: _role, ...manifestArtifact } = artifact;
  return manifestArtifact;
}

function parseCheckerJson(stdout, label) {
  try {
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${label} 未输出 JSON receipt：${error.message}`);
  }
}

function runNode(args, label) {
  const result = spawnSync(process.execPath, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    env: process.env,
    timeout: CHECK_TIMEOUT,
  });
  if (result.error) throw new Error(`${label} 启动失败：${result.error.message}`);
  if (result.status !== 0) {
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`${label} exit=${result.status}${output ? `\n${output}` : ''}`);
  }
  return { stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

export function parseBrowserDeliveryRoot(args) {
  let deliveryRoot = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--reuse-validated-build') continue;
    if (/^--(?:version|module)(?:=|$)/u.test(arg)) {
      if (!arg.includes('=')) {
        const value = args[++index];
        if (!value || value.startsWith('--')) throw new Error(`${arg} 必须提供值`);
      }
      continue;
    }
    if (arg !== '--delivery-root' && !arg.startsWith('--delivery-root=')) {
      throw new Error(`OFSTD WASM 门禁不支持参数：${arg}`);
    }
    if (deliveryRoot !== null) throw new Error('--delivery-root 重复指定');
    const value = arg === '--delivery-root' ? args[++index] : arg.slice('--delivery-root='.length);
    if (!value || value.startsWith('--')) throw new Error('--delivery-root 必须提供值');
    deliveryRoot = value;
  }
  return deliveryRoot;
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
  return DEFAULT_VERSION;
}

function parseModule(args) {
  return parseReleaseModule(args.some((arg) => arg === '--module' || arg.startsWith('--module='))
    ? args
    : ['--module', 'ofstd']);
}

function assertNoBypassFlags(args) {
  const forbidden = args.filter((arg) => /^--(?:include-frozen|quick|fast|skip(?:-|=|$)|no-)/i.test(arg));
  if (forbidden.length > 0) {
    throw new Error(`WASM artifact checker 禁止 bypass 参数：${forbidden.join(', ')}`);
  }
}

function fail(failures, receiptPath = null) {
  console.error(JSON.stringify({ ok: false, status: 'NO-GO', receipt: receiptPath, failures }, null, 2));
  process.exit(1);
}
