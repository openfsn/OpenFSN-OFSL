#!/usr/bin/env node
// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// 增量 clang-tidy 安全门禁：按统一 LLVM 工具链解析器定位 clang-tidy 仅扫描自有 cpp/{core,pal,runtime}/**/*.cpp；
// Linux/WSL 探测缺 clang-tidy 时按免新装原则输出 skipped JSON 并退出 0。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveNativeTools } from '../native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../native/run-with-vcvars.mjs';
import { resolveClangTidyBinary } from '../release/lib/llvm-toolchain.mjs';

const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OWN_CPP_PREFIXES = ['cpp/core/', 'cpp/pal/', 'cpp/runtime/'];
const EXCLUDED_PREFIXES = ['third_party/', 'dist/', 'build/', 'temp/'];
const DEFAULT_FALLBACK_FILES = Object.freeze([
  'cpp/runtime/ofsn_runtime.cpp',
  'cpp/core/json/json_core.cpp',
  'cpp/core/uri/uri_core.cpp',
]);
const OPTIONAL_THIRD_PARTY_INCLUDES = Object.freeze([
  'third_party/llhttp/include',
  'third_party/sqlite3',
  'third_party/zlib',
  'third_party/zstd/lib',
  'third_party/ngtcp2/lib/includes',
  'third_party/quickjs-ng',
]);

function isManagedOwnCppFile(relPath) {
  const norm = relPath.replaceAll('\\', '/');
  if (!norm.endsWith('.cpp')) return false;
  if (norm.endsWith('_generated_core_anchor.cpp')) return false;
  if (EXCLUDED_PREFIXES.some((prefix) => norm.startsWith(prefix))) return false;
  return OWN_CPP_PREFIXES.some((prefix) => norm.startsWith(prefix));
}

function filePriority(relPath) {
  if (relPath.startsWith('cpp/runtime/')) return 0;
  if (relPath.startsWith('cpp/core/json/') || relPath.startsWith('cpp/core/uri/')) return 1;
  if (relPath.startsWith('cpp/core/compression/')) return 2;
  return 3;
}

function collectIncrementalCppFiles(rootDir, maxFiles = 3) {
  const candidates = new Set();
  for (const gitArgs of [
    ['diff', '--name-only', 'HEAD'],
    ['diff', '--cached', '--name-only'],
    ['ls-files', '--others', '--exclude-standard', '--', 'cpp/core', 'cpp/pal', 'cpp/runtime'],
  ]) {
    const res = spawnSync('git', gitArgs, { cwd: rootDir, encoding: 'utf8', shell: false });
    if (res.status === 0 && res.stdout) {
      for (const line of res.stdout.split(/\r?\n/u)) {
        const trimmed = line.trim();
        if (trimmed && isManagedOwnCppFile(trimmed) && existsSync(resolve(rootDir, trimmed))) {
          candidates.add(trimmed.replaceAll('\\', '/'));
        }
      }
    }
  }
  if (candidates.size > 0) {
    const sorted = [...candidates].sort((a, b) => (filePriority(a) - filePriority(b)) || a.localeCompare(b));
    return Number.isFinite(maxFiles) ? sorted.slice(0, maxFiles) : sorted;
  }
  return DEFAULT_FALLBACK_FILES.filter((rel) => existsSync(resolve(rootDir, rel)));
}

function parseCliFiles(args, rootDir) {
  const filesArg = args.find((arg) => arg.startsWith('--files='));
  if (filesArg) {
    return filesArg
      .slice('--files='.length)
      .split(',')
      .map((item) => item.trim().replaceAll('\\', '/'))
      .filter((item) => isManagedOwnCppFile(item) && existsSync(resolve(rootDir, item)));
  }
  if (args.includes('--all')) {
    return collectIncrementalCppFiles(rootDir, Infinity);
  }
  const maxArg = args.find((arg) => arg.startsWith('--max-files='));
  const maxFiles = maxArg ? Number.parseInt(maxArg.slice('--max-files='.length), 10) : 3;
  return collectIncrementalCppFiles(rootDir, Number.isFinite(maxFiles) && maxFiles > 0 ? maxFiles : 3);
}

function buildIncludeArgs(filePath, rootDir) {
  const dir = dirname(resolve(rootDir, filePath));
  const extraIncludes = OPTIONAL_THIRD_PARTY_INCLUDES
    .map((rel) => resolve(rootDir, rel))
    .filter((abs) => existsSync(abs))
    .map((abs) => `-I${abs}`);
  return [
    '-std=c++20',
    `-I${dir}`,
    `-I${resolve(rootDir, 'cpp/runtime')}`,
    `-I${resolve(rootDir, 'cpp/c_api')}`,
    `-I${resolve(rootDir, 'cpp/core/ofstd')}`,
    ...extraIncludes,
  ];
}

export function runClangTidyCheck({
  rootDir = DEFAULT_REPO_ROOT,
  files = null,
  host = process.platform === 'win32' ? 'win' : 'linux',
} = {}) {
  const targetFiles = files ?? collectIncrementalCppFiles(rootDir);
  if (host !== 'win') {
    const probe = spawnSync('which', ['clang-tidy'], { encoding: 'utf8', shell: false });
    if (probe.status !== 0) {
      const skipped = { status: 'skipped', reason: 'clang-tidy not installed on WSL host (no-new-install policy)' };
      return skipped;
    }
  }

  const clangTidyExe = resolveClangTidyBinary();
  if (!clangTidyExe) {
    if (process.platform !== 'win32') {
      return { status: 'skipped', reason: 'clang-tidy not installed on WSL host (no-new-install policy)' };
    }
    throw new Error('找不到 clang-tidy 工具（已检查 CLANG_TIDY、OFSL_LLVM_BIN、PATH 及已知 LLVM 目录）');
  }
  const probeExe = spawnSync(clangTidyExe, ['--version'], { encoding: 'utf8', shell: false });
  if (probeExe.error || probeExe.status !== 0) {
    if (process.platform !== 'win32') {
      return { status: 'skipped', reason: 'clang-tidy not installed on WSL host (no-new-install policy)' };
    }
    throw new Error(`找不到 clang-tidy 工具：${clangTidyExe}`);
  }

  let env = process.env;
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    if (tools.vcvars) {
      env = captureVcvarsEnvironment({ vcvars: tools.vcvars, cwd: rootDir });
    }
  }

  const results = [];
  const failures = [];
  for (const relFile of targetFiles) {
    const absFile = resolve(rootDir, relFile);
    const args = [
      absFile,
      '--checks=-*,bugprone-*,clang-analyzer-security.insecureAPI.*,-bugprone-easily-swappable-parameters',
      '--',
      ...buildIncludeArgs(relFile, rootDir),
      ...(process.platform === 'win32' ? ['--target=x86_64-pc-windows-msvc', '-D_CRT_SECURE_NO_WARNINGS'] : []),
    ];
    const res = spawnSync(clangTidyExe, args, { cwd: rootDir, env, encoding: 'utf8', shell: false, timeout: 60_000 });
    const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
    const hasTidyError = /error:|clang-analyzer-security\./u.test(output);
    results.push({ file: relative(rootDir, absFile).replaceAll('\\', '/'), exitCode: res.status });
    if (res.status !== 0 && hasTidyError) {
      failures.push(`${relFile}: ${output.trim().split(/\r?\n/u).slice(-6).join(' | ')}`);
    }
  }

  if (failures.length > 0) {
    return { status: 'failed', checkedCount: results.length, failures };
  }
  return { status: 'passed', checkedCount: results.length, files: results.map((item) => item.file) };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const wslProbe = args.includes('--probe-wsl');
  if (wslProbe) {
    const probe = spawnSync('wsl.exe', ['-d', 'Ubuntu-24.04', '--', 'which', 'clang-tidy'], { encoding: 'utf8', shell: false });
    if (probe.status !== 0) {
      console.log(JSON.stringify({ status: 'skipped', reason: 'clang-tidy not installed on WSL host (no-new-install policy)' }));
      process.exit(0);
    }
  }
  const files = parseCliFiles(args, DEFAULT_REPO_ROOT);
  const result = runClangTidyCheck({ rootDir: DEFAULT_REPO_ROOT, files });
  console.log(JSON.stringify(result));
  if (result.status === 'failed') {
    process.exit(1);
  }
}
