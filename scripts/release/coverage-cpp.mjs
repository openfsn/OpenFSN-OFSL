#!/usr/bin/env node
// C++ Core 覆盖率 gate：按 META-Acceptance §15（C++ 用 llvm-cov）以 clang
// `-fprofile-instr-generate -fcoverage-mapping` 插桩编译 C++ Core + C API glue + C++ SDK 驱动，
// 运行后经 llvm-profdata merge + llvm-cov export 导出 cpp/core/crypto/*.cpp 的行 / 分支覆盖率，
// 与 §15 第一阶段门槛（行 ≥80% / 分支 ≥70%）真实比较。工具链缺失才如实判 skipped 并入 COVERAGE_BELOW_THRESHOLD，绝不伪造 passed。
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { gitCommit, gitWorktreeStatus, repoRoot } from './lib/release-utils.mjs';
import { resolveLlvmToolchain } from './lib/llvm-toolchain.mjs';
import { buildInstrumentedBinary, regenerateArtifacts, CPP_CORE_SOURCES } from './lib/cpp-instrumented-build.mjs';
import { writeFormalGateReceipt } from './lib/formal-gate-receipt.mjs';
import { readRepositoryVersion } from '../lib/ofsl-contract-utils.mjs';

// §15 第一阶段 C++ Core 门槛（现值，只升不降；按现值实现不触发 coverage_threshold RFC）。
const LINE_THRESHOLD = 80;
const BRANCH_THRESHOLD = 70;

const round2 = (value) => Math.round(value * 100) / 100;

// 测量 C++ Core 覆盖率，返回结构化判定。工具链缺失即诚实 skipped + 阻断，不伪造。
export function runCppCoverageGate({ reuseValidatedBuild = false } = {}) {
  const tc = resolveLlvmToolchain();
  if (!tc.coverageAvailable) {
    const detail = tc.missing.join(' / ') || '未知';
    return {
      name: 'coverage-cpp',
      status: 'skipped',
      lines: null,
      branches: null,
      summary: `C++ Core 覆盖率工具链不可用（缺 ${detail}）；无法验证 §15 行≥${LINE_THRESHOLD}/分支≥${BRANCH_THRESHOLD}`,
      blocking: {
        code: 'COVERAGE_BELOW_THRESHOLD',
        severity: 'ERROR',
        message: `C++ Core 覆盖率工具链不可用（缺 ${detail}）；CI 须提供可链接的 LLVM 覆盖率运行时方可验证 §15 门槛`,
      },
    };
  }

  const workDir = createCoverageWorkDirectory();
  try {
    const gen = regenerateArtifacts({ reuseValidatedBuild });
    if (!gen.ok) return measureFailure(gen.error);

    // 抑制 clang 默认库名，显式链接定位器已绑定的实际 profile 库。
    const profileLib = tc.isWindows
      ? ['/nodefaultlib:clang_rt.profile.lib', `"${tc.profileLib.replaceAll('%', '%%')}"`]
      : [];
    const build = buildInstrumentedBinary({
      toolchain: tc,
      workDir,
      compileFlags: ['-fprofile-instr-generate', '-fcoverage-mapping', '-O0'],
      windowsLibs: profileLib,
      posixLinkFlags: ['-fprofile-instr-generate', '-fcoverage-mapping'],
    });
    if (!build.ok) return measureFailure(build.error);

    const profRaw = join(workDir, 'crypto.profraw');
    const profData = join(workDir, 'crypto.profdata');
    const runExe = spawnSync(build.exePath, [], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      env: { ...process.env, LLVM_PROFILE_FILE: profRaw },
    });
    if (runExe.status !== 0) {
      return measureFailure(`覆盖率驱动运行失败(exit ${runExe.status}): ${tailOf(runExe)}`);
    }

    const merge = spawnSync(tc.llvmProfdata, ['merge', '-sparse', profRaw, '-o', profData], {
      cwd: repoRoot, encoding: 'utf8', shell: false,
    });
    if (merge.status !== 0) {
      return measureFailure(`llvm-profdata merge 失败: ${tailOf(merge)}`);
    }

    const exportResult = spawnSync(
      tc.llvmCov,
      ['export', build.exePath, `-instr-profile=${profData}`, '-summary-only', ...CPP_CORE_SOURCES.map((source) => resolve(repoRoot, source))],
      { cwd: repoRoot, encoding: 'utf8', shell: false },
    );
    if (exportResult.status !== 0) {
      return measureFailure(`llvm-cov export 失败: ${tailOf(exportResult)}`);
    }

    const coverageReport = JSON.parse(exportResult.stdout).data?.[0];
    const totals = coverageReport?.totals;
    const lines = Number(totals?.lines?.percent);
    const branches = Number(totals?.branches?.percent);
    if (!Number.isFinite(lines) || !Number.isFinite(branches)) {
      return measureFailure('llvm-cov export 输出缺少 totals.lines/branches.percent');
    }

    const files = (coverageReport?.files ?? []).map((file) => ({
      path: file.filename.replaceAll('\\', '/').replace(`${repoRoot.replaceAll('\\', '/')}/`, ''),
      lines: round2(Number(file.summary?.lines?.percent)),
      branches: round2(Number(file.summary?.branches?.percent)),
    }));
    const weakest = [...files]
      .sort((left, right) => left.lines - right.lines || left.branches - right.branches)
      .slice(0, 4)
      .map((file) => `${file.path} 行${file.lines}%/分支${file.branches}%`)
      .join('；');
    const measured = `行 ${round2(lines)}% (≥${LINE_THRESHOLD}) / 分支 ${round2(branches)}% (≥${BRANCH_THRESHOLD})`;
    const passed = lines >= LINE_THRESHOLD && branches >= BRANCH_THRESHOLD;
    if (passed) {
      return {
        name: 'coverage-cpp',
        status: 'passed',
        lines: round2(lines),
        branches: round2(branches),
        files,
        summary: `C++ Core 覆盖率 ${measured}（${CPP_CORE_SOURCES.length} 个 core 源文件）`,
        blocking: null,
      };
    }
    return {
      name: 'coverage-cpp',
      status: 'failed',
      lines: round2(lines),
      branches: round2(branches),
      files,
      summary: `C++ Core 覆盖率不足: ${measured}；最低文件：${weakest}`,
      blocking: {
        code: 'COVERAGE_BELOW_THRESHOLD',
        severity: 'ERROR',
        message: `C++ Core 覆盖率低于 META-Acceptance §15 门槛: ${measured}`,
      },
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export function createCoverageWorkDirectory(parent = resolve(repoRoot, 'temp')) {
  const repoTempRoot = resolve(repoRoot, 'temp');
  const requestedParent = resolve(parent);
  const requestedRelative = relative(repoTempRoot, requestedParent);
  if (requestedRelative === '..' || requestedRelative.startsWith(`..${sep}`) || isAbsolute(requestedRelative)) {
    throw new Error(`C++ coverage 临时目录必须位于本仓 temp 内：${requestedParent}`);
  }

  let tempRootInfo;
  try {
    tempRootInfo = lstatSync(repoTempRoot);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    try {
      mkdirSync(repoTempRoot);
    } catch (createError) {
      if (createError.code !== 'EEXIST') throw createError;
    }
    tempRootInfo = lstatSync(repoTempRoot);
  }
  if (!tempRootInfo.isDirectory() || tempRootInfo.isSymbolicLink()) {
    throw new Error(`C++ coverage 临时根必须是本仓 temp 下的普通目录：${repoTempRoot}`);
  }

  let requestedInfo;
  try {
    requestedInfo = lstatSync(requestedParent);
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(`C++ coverage 临时根必须是已存在的普通目录：${requestedParent}`);
    }
    throw error;
  }
  if (!requestedInfo.isDirectory() || requestedInfo.isSymbolicLink()) {
    throw new Error(`C++ coverage 临时根必须是本仓 temp 下的普通目录：${requestedParent}`);
  }
  const realTempRoot = realpathSync(repoTempRoot);
  const realParent = realpathSync(requestedParent);
  const realRelative = relative(realTempRoot, realParent);
  if (realRelative === '..' || realRelative.startsWith(`..${sep}`) || isAbsolute(realRelative)) {
    throw new Error(`C++ coverage 临时目录不得解析到本仓 temp 之外：${requestedParent}`);
  }

  const workDir = mkdtempSync(join(realParent, 'ofsl-coverage-cpp-'));
  try {
    writeFileSync(join(workDir, 'README.md'), [
      '# C++ 覆盖率临时目录',
      '',
      '此目录由 OFSL C++ coverage gate 为本次运行独立创建，保存插桩对象、覆盖率数据和临时报告。',
      'gate 的 finally 仅清理本次创建的目录；不要复用其中的产物。',
      '',
    ].join('\n'), { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    rmSync(workDir, { recursive: true, force: true });
    throw error;
  }
  return workDir;
}

function measureFailure(message) {
  return {
    name: 'coverage-cpp',
    status: 'failed',
    lines: null,
    branches: null,
    summary: `C++ Core ${message}`,
    blocking: { code: 'COVERAGE_BELOW_THRESHOLD', severity: 'ERROR', message: `C++ Core ${message}` },
  };
}

function tailOf(result) {
  return `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split(/\r?\n/).slice(-8).join(' | ').slice(0, 1600);
}

function main() {
  const gate = runCppCoverageGate();
  let receiptPath = null;
  if (gate.status === 'passed' && gitWorktreeStatus() === '') {
    receiptPath = writeFormalGateReceipt({
      receiptPath: `temp/ofstd-release/${parseVersionArg()}/formal-gates/coverage-cpp/receipt.json`,
      gateName: 'coverage-cpp',
      commit: gitCommit(),
      command: { argv: process.argv.slice(1) },
      exitCode: 0,
      stdout: gate.summary,
      structuredResult: gate,
      sourceBinding: { commit: gitCommit(), worktreeStatus: '' },
    }).path;
  }
  console.log(`[coverage:cpp] ${gate.status}: ${gate.summary}${receiptPath ? ` receipt=${receiptPath}` : ''}`);
  if (gate.status !== 'passed') {
    process.exit(1);
  }
}

function parseVersionArg() {
  const index = process.argv.indexOf('--version');
  return index >= 0 ? process.argv[index + 1] : readRepositoryVersion();
}

if (process.argv[1]?.endsWith('coverage-cpp.mjs')) {
  main();
}
