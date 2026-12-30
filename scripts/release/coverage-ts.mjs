#!/usr/bin/env node
// TypeScript SDK 覆盖率 gate：用 c8（META-Acceptance §15 指定）测量 WASM 路径运行时与
// Generator 产出的 active TypeScript SDK wrapper 在 tier-1 SDK 测试下的
// 行 / 分支覆盖率，并与 §15 第一阶段门槛（行 ≥75% / 分支 ≥65%）比较。
// 达不到门槛或工作负载执行失败均如实判 failed 并入 COVERAGE_BELOW_THRESHOLD 阻断项，禁止伪造 passed。
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { gitCommit, gitWorktreeStatus, repoRoot } from './lib/release-utils.mjs';
import { writeFormalGateReceipt } from './lib/formal-gate-receipt.mjs';
import { readRepositoryVersion } from '../lib/ofsl-contract-utils.mjs';

// §15 第一阶段门槛（现值，按 §15 实现门禁不触发 coverage_threshold RFC；只升不降）。
const LINE_THRESHOLD = 75;
const BRANCH_THRESHOLD = 65;
const WORKLOAD_TIMEOUT_MS = 180_000;

// 覆盖对象：运行时源码 + 测试过程中由 Generator 产物剥类型得到的 TS / Node SDK wrapper。
const RUNTIME_COVERAGE_INCLUDE = 'packages/ofsl-runtime/dist/**';
// 工作负载：合法 Runtime 公开面与既有 crypto WASM 正确性向量。
export const WASM_COVERAGE_TESTS = [
  'tests/runtime/check-ofsl-runtime.mjs',
  'tests/crypto/check-crypto-wasm.mjs',
  'tests/runtime/browser-network-http.test.mjs',
  'tests/runtime/browser-network-server.test.mjs',
  'tests/runtime/browser-network-websocket.test.mjs',
  'tests/runtime/canonicalJson.test.mjs',
  'tests/runtime/batchFCanonicalJsonV2.test.mjs',
  'tests/runtime/bufferProbeRetry.test.mjs',
  'tests/runtime/deferredGeneratedBridge.test.mjs',
  'tests/runtime/coverageRegression.test.mjs',
];

export function tsCoverageIncludes(coverageTempRoot) {
  // c8 按 cwd 相对路径匹配；矩阵在报告完成前保留唯一物化入口及 owner 源码。
  const sdkRoot = relative(repoRoot, join(coverageTempRoot, 'ofsl-matrix-crypto-*/current-sdk'));
  return [RUNTIME_COVERAGE_INCLUDE, ...['Crypto*.js', 'owners/**/*.js', 'js/Crypto*.js', 'js/owners/**/*.js'].map((pattern) => toCoverageGlob(join(sdkRoot, pattern)))];
}

function resolveC8Bin() {
  const require = createRequire(import.meta.url);
  return resolve(dirname(require.resolve('c8/package.json')), 'bin', 'c8.js');
}

// 跑 c8 测量覆盖率并解析 coverage-summary.json，返回结构化判定（含实测数值）。
export function runTsCoverageGate({ reuseValidatedBuild = false } = {}) {
  const c8Bin = resolveC8Bin();
  const tempRoot = join(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const workDir = mkdtempSync(join(tempRoot, 'ofsl-coverage-ts-'));
  const reportDir = join(workDir, 'report');
  const coverageTempRoot = join(workDir, 'sdk-temp');
  mkdirSync(coverageTempRoot, { recursive: true });
  const includes = tsCoverageIncludes(coverageTempRoot);
  try {
    writeFileSync(join(workDir, 'README.md'), '# TS 覆盖率临时工作根\n\n由 coverage-ts.mjs 唯一所有；c8 报告完成后在 finally 清理，不作为 release 证据。\n', 'utf8');
    const commonC8Args = [
      c8Bin,
      '--reporter=json-summary',
      ...includes.map((pattern) => `--include=${pattern}`),
      `--temp-directory=${join(workDir, 'tmp')}`,
      `--report-dir=${reportDir}`,
    ];
    const env = {
      ...process.env,
      OFSL_COVERAGE_TEMP_ROOT: coverageTempRoot,
      ...(reuseValidatedBuild ? {
        OPENFSN_CRYPTO_WASM_ACTIVE_ONLY: '1',
        OPENFSN_REUSE_VALIDATED_BUILD: '1',
      } : {}),
    };

    const wasmResult = runC8(commonC8Args, ['--test', ...WASM_COVERAGE_TESTS], env);
    if (wasmResult.status !== 0) return failure(`WASM/Runtime 覆盖率工作负载失败(exit ${wasmResult.status}): ${tailOf(wasmResult)}`);

    const summary = JSON.parse(readFileSync(join(reportDir, 'coverage-summary.json'), 'utf8'));
    const sdkFiles = Object.keys(summary).map(toCoverageGlob).filter((path) => path.startsWith(`${toCoverageGlob(coverageTempRoot)}/`));
    if (!sdkFiles.some((path) => path.endsWith('/current-sdk/Crypto.js')) || !sdkFiles.some((path) => path.includes('/current-sdk/owners/'))) {
      return failure('coverage-summary.json 缺少 canonical Crypto barrel 或 owner，不能仅凭 Runtime 百分比通过');
    }
    const lines = Number(summary.total?.lines?.pct);
    const branches = Number(summary.total?.branches?.pct);
    if (!Number.isFinite(lines) || !Number.isFinite(branches)) {
      return failure('coverage-summary.json 缺少 total.lines/branches 百分比');
    }

    const passed = lines >= LINE_THRESHOLD && branches >= BRANCH_THRESHOLD;
    const measured = `行 ${lines}% (≥${LINE_THRESHOLD}) / 分支 ${branches}% (≥${BRANCH_THRESHOLD})`;
    if (passed) {
      return {
        name: 'coverage',
        status: 'passed',
        lines,
        branches,
        summary: `TypeScript SDK 覆盖率 ${measured}（runtime + generated TS/WASM wrapper）`,
        blocking: null,
      };
    }
    return {
      name: 'coverage',
      status: 'failed',
      lines,
      branches,
      summary: `TypeScript SDK 覆盖率不足: ${measured}`,
      blocking: {
        code: 'COVERAGE_BELOW_THRESHOLD',
        severity: 'ERROR',
        message: `TypeScript SDK 覆盖率低于 META-Acceptance §15 门槛: ${measured}`,
      },
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function runC8(commonArgs, workloadArgs, env) {
  return spawnSync(process.execPath, [...commonArgs, '--', process.execPath, ...workloadArgs], {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
    shell: false,
    timeout: WORKLOAD_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  });
}

function toCoverageGlob(path) {
  return path.replace(/\\/g, '/');
}

function failure(message) {
  return {
    name: 'coverage',
    status: 'failed',
    lines: null,
    branches: null,
    summary: message,
    blocking: { code: 'COVERAGE_BELOW_THRESHOLD', severity: 'ERROR', message: `TypeScript SDK ${message}` },
  };
}

function tailOf(result) {
  const lines = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split(/\r?\n/);
  const failureIndex = lines.findIndex((line) => /^not ok\b/.test(line.trim()));
  const selected = failureIndex >= 0 ? lines.slice(failureIndex, failureIndex + 16) : lines.slice(-12);
  const timeout = result.error?.code === 'ETIMEDOUT' ? `超时 ${WORKLOAD_TIMEOUT_MS}ms | ` : '';
  return `${timeout}${selected.join(' | ')}`.slice(0, 2000);
}

function main() {
  const gate = runTsCoverageGate();
  let receiptPath = null;
  if (gate.status === 'passed' && gitWorktreeStatus() === '') {
    receiptPath = writeFormalGateReceipt({
      receiptPath: `temp/ofstd-release/${parseVersionArg()}/formal-gates/coverage-ts/receipt.json`,
      gateName: 'coverage-ts',
      commit: gitCommit(),
      command: { argv: process.argv.slice(1) },
      exitCode: 0,
      stdout: gate.summary,
      structuredResult: gate,
      sourceBinding: { commit: gitCommit(), worktreeStatus: '' },
    }).path;
  }
  console.log(`[coverage:ts] ${gate.status}: ${gate.summary}${receiptPath ? ` receipt=${receiptPath}` : ''}`);
  if (gate.status !== 'passed') {
    process.exit(1);
  }
}

function parseVersionArg() {
  const index = process.argv.indexOf('--version');
  return index >= 0 ? process.argv[index + 1] : readRepositoryVersion();
}

if (process.argv[1]?.endsWith('coverage-ts.mjs')) {
  main();
}
