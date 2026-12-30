#!/usr/bin/env node
// filesystem 专属 C++ Core 覆盖率 workload：插桩编译 filesystem Core 与真实路径驱动。
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { repoRoot } from './lib/release-utils.mjs';
import { resolveLlvmToolchain } from './lib/llvm-toolchain.mjs';
import { buildModuleInstrumentedBinary, cppCoreSources } from './lib/cpp-instrumented-build.mjs';

const LINE_THRESHOLD = 80;
const BRANCH_THRESHOLD = 70;
const DRIVER = 'tests/coverage/filesystem/cpp_main.cpp';

export function runFilesystemCppCoverageGate() {
  const toolchain = resolveLlvmToolchain();
  if (!toolchain.coverageAvailable) return failed(`C++ 覆盖率工具链不可用（缺 ${toolchain.missing.join(' / ') || '未知'}）`,'skipped');
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const workDir = mkdtempSync(join(tempRoot, 'release-filesystem-coverage-cpp-'));
  try {
    const build = buildModuleInstrumentedBinary({
      moduleName: 'filesystem',
      driverSource: DRIVER,
      toolchain,
      workDir,
      compileFlags: ['-fprofile-instr-generate', '-fcoverage-mapping', '-O0'],
      windowsLibs: toolchain.isWindows ? ['/nodefaultlib:clang_rt.profile.lib', `"${toolchain.profileLib.replaceAll('%', '%%')}"`] : [],
      posixLinkFlags: ['-fprofile-instr-generate', '-fcoverage-mapping'],
    });
    if (!build.ok) return failed(build.error);
    const raw = join(workDir, 'filesystem.profraw');
    const data = join(workDir, 'filesystem.profdata');
    const run = spawnSync(build.exePath, [], { cwd: repoRoot, env: { ...process.env, LLVM_PROFILE_FILE: raw }, encoding: 'utf8', shell: false });
    if (run.status !== 0) return failed(`filesystem C++ workload 失败(exit ${run.status}): ${tail(run)}`);
    const merge = spawnSync(toolchain.llvmProfdata, ['merge', '-sparse', raw, '-o', data], { cwd: repoRoot, encoding: 'utf8', shell: false });
    if (merge.status !== 0) return failed(`llvm-profdata merge 失败: ${tail(merge)}`);
    const sources = cppCoreSources('filesystem').map((source) => resolve(repoRoot, source));
    const exported = spawnSync(toolchain.llvmCov, ['export', build.exePath, `-instr-profile=${data}`, '-summary-only', ...sources], { cwd: repoRoot, encoding: 'utf8', shell: false });
    if (exported.status !== 0) return failed(`llvm-cov export 失败: ${tail(exported)}`);
    const totals = JSON.parse(exported.stdout).data?.[0]?.totals;
    const lines = Number(totals?.lines?.percent);
    const branches = Number(totals?.branches?.percent);
    if (!Number.isFinite(lines) || !Number.isFinite(branches)) return failed('llvm-cov 输出缺少行/分支百分比');
    const measured = `行 ${lines.toFixed(2)}% (≥${LINE_THRESHOLD}) / 分支 ${branches.toFixed(2)}% (≥${BRANCH_THRESHOLD})`;
    if (lines < LINE_THRESHOLD || branches < BRANCH_THRESHOLD) return { name: 'filesystem-coverage-cpp', status: 'failed', lines, branches, summary: `filesystem C++ 覆盖率不足: ${measured}`, blocking: { code: 'COVERAGE_BELOW_THRESHOLD', severity: 'ERROR', message: `filesystem C++ 覆盖率低于门槛: ${measured}` } };
    return { name: 'filesystem-coverage-cpp', status: 'passed', lines, branches, summary: `filesystem C++ Core 覆盖率 ${measured}`, blocking: null };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function failed(message, status = 'failed') { return { name: 'filesystem-coverage-cpp', status, lines: null, branches: null, summary: message, blocking: { code: 'COVERAGE_BELOW_THRESHOLD', severity: 'ERROR', message } }; }
function tail(result) { return `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split(/\r?\n/).slice(-8).join(' | ').slice(0, 1600); }

if (process.argv[1]?.endsWith('coverageFilesystemCpp.mjs')) {
  const result = runFilesystemCppCoverageGate();
  console.log(`[coverage:filesystem:cpp] ${result.status}: ${result.summary}`);
  if (result.status !== 'passed') process.exit(1);
}
