#!/usr/bin/env node
// filesystem 专属 active TypeScript/WASM 覆盖率 workload。
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { repoRoot } from './lib/release-utils.mjs';

const LINE_THRESHOLD = 75;
const BRANCH_THRESHOLD = 65;
const WORKLOAD = ['tests/filesystem/checkFilesystemWasmCoverage.mjs'];

function c8Binary() {
  const require = createRequire(import.meta.url);
  return resolve(dirname(require.resolve('c8/package.json')), 'bin', 'c8.js');
}

export function runFilesystemTsCoverageGate({ reuseValidatedBuild = false } = {}) {
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const workDir = mkdtempSync(resolve(tempRoot, 'release-filesystem-coverage-ts-'));
  const reportDir = resolve(workDir, 'report');
  const coverageTempRoot = resolve(workDir, 'temp');
  mkdirSync(coverageTempRoot, { recursive: true });
  try {
    writeFileSync(resolve(workDir, 'README.md'), '# Filesystem 覆盖率临时工作根\n\n由 coverageFilesystemTs.mjs 唯一所有；c8 报告完成后在 finally 清理，不作为 release 证据。\n', 'utf8');
    const generatedSdkRoot = resolve(coverageTempRoot, 'ofsl-matrix-filesystem-*', 'current-sdk');
    const args = [
      c8Binary(), '--reporter=json-summary',
      `--include=${toCoverageGlob(relative(repoRoot, resolve(generatedSdkRoot, 'Filesystem.js')))}`,
      // 仅统计 Generator 发射的 TypeScript SDK wrapper；Emscripten glue 不属于该统计面。
      `--include=${toCoverageGlob(relative(repoRoot, resolve(generatedSdkRoot, 'owners', '**', '*.js')))}`,
      `--temp-directory=${resolve(workDir, 'raw')}`,
      `--report-dir=${reportDir}`,
      '--', process.execPath, ...WORKLOAD, ...(reuseValidatedBuild ? [] : ['--build']),
    ];
    const result = spawnSync(process.execPath, args, {
      cwd: repoRoot,
      env: buildWorkloadEnv(coverageTempRoot),
      encoding: 'utf8',
      shell: false,
    });
    if (result.status !== 0) return failed(`filesystem TypeScript/WASM workload 失败(exit ${result.status}): ${tail(result)}`);
    const summary = JSON.parse(readFileSync(resolve(reportDir, 'coverage-summary.json'), 'utf8'));
    const sdkFiles = Object.keys(summary).map(toCoverageGlob).filter((path) => path.startsWith(`${toCoverageGlob(coverageTempRoot)}/`));
    if (!sdkFiles.some((path) => path.endsWith('/current-sdk/Filesystem.js')) || !sdkFiles.some((path) => path.includes('/current-sdk/owners/'))) {
      return failed('coverage-summary.json 缺少 canonical Filesystem barrel 或 owner');
    }
    const lines = Number(summary.total?.lines?.pct);
    const branches = Number(summary.total?.branches?.pct);
    if (!Number.isFinite(lines) || !Number.isFinite(branches)) return failed('coverage-summary.json 缺少行/分支百分比');
    const measured = `行 ${lines}% (≥${LINE_THRESHOLD}) / 分支 ${branches}% (≥${BRANCH_THRESHOLD})`;
    if (lines < LINE_THRESHOLD || branches < BRANCH_THRESHOLD) {
      return { name: 'filesystem-coverage-ts', status: 'failed', lines, branches, summary: `filesystem TypeScript/WASM 覆盖率不足: ${measured}`, blocking: { code: 'COVERAGE_BELOW_THRESHOLD', severity: 'ERROR', message: `filesystem TypeScript/WASM 覆盖率低于门槛: ${measured}` } };
    }
    return { name: 'filesystem-coverage-ts', status: 'passed', lines, branches, summary: `filesystem TypeScript/WASM 覆盖率 ${measured}`, blocking: null };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function toCoverageGlob(path) {
  return path.replaceAll('\\', '/');
}

function buildWorkloadEnv(coverageTempRoot) {
  const env = { ...process.env, OFSL_COVERAGE_TEMP_ROOT: coverageTempRoot };
  for (const name of ['EMSDK', 'EMCC', 'EMXX', 'OPENFSN_TYPESCRIPT_ROOT', 'OPENFSN_TYPESCRIPT_TSC']) {
    const value = env[name]?.trim();
    if (value && !isAbsolute(value)) env[name] = resolve(repoRoot, value);
  }
  return env;
}

function failed(message) {
  return { name: 'filesystem-coverage-ts', status: 'failed', lines: null, branches: null, summary: message, blocking: { code: 'COVERAGE_BELOW_THRESHOLD', severity: 'ERROR', message } };
}

function tail(result) {
  return `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split(/\r?\n/).slice(-6).join(' | ').slice(0, 1600);
}

if (process.argv[1]?.endsWith('coverageFilesystemTs.mjs')) {
  const result = runFilesystemTsCoverageGate();
  console.log(`[coverage:filesystem:ts] ${result.status}: ${result.summary}`);
  if (result.status !== 'passed') process.exit(1);
}
