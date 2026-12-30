#!/usr/bin/env node
// filesystem 专属 ASAN+UBSAN driver：编译同源 Core、C API、C++ SDK 与边界/错误 workload，
// 在 Emscripten wasm 运行时中要求零 sanitizer 报告；不得借用 crypto suite。
import { spawnSync } from 'node:child_process';
import { WASM_BUILD_COMMAND_TIMEOUT_MS } from '../wasm/wasm-build-timeout.mjs';
import { DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS } from '../native/native-build-timeout.mjs';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { repoRoot } from './lib/release-utils.mjs';
import { resolveEmscriptenToolchain } from './lib/emsdk-toolchain.mjs';
import { buildCppIncludeDirs, buildCppSources } from './lib/cpp-instrumented-build.mjs';

const DRIVER = 'tests/coverage/filesystem/cpp_main.cpp';
const MARKERS = [/runtime error:/i, /AddressSanitizer/i, /UndefinedBehaviorSanitizer/i, /LeakSanitizer/i];
const LIFECYCLE_MARKER = '[filesystem-lifecycle-v2] c-abi=null/1/N sdk-close-repeat=not-initialized sdk-explicit-close=ok';

export function runFilesystemCppSanitizerGate() {
  const toolchain = resolveEmscriptenToolchain();
  if (!toolchain.available) return failed(`Emscripten 工具链不可用（缺 ${toolchain.missing.join(' / ') || '未知'}）`, 'skipped');
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const workDir = mkdtempSync(join(tempRoot, 'release-filesystem-sanitizer-cpp-'));
  try {
    const asan = runEmscriptenSanitizer(toolchain, workDir, {
      name: 'ASAN',
      flags: ['-fsanitize=address'],
      env: { ASAN_OPTIONS: 'halt_on_error=1' },
    });
    if (!asan.passed) return failed(asan.summary);

    const ubsan = runEmscriptenSanitizer(toolchain, workDir, {
      name: 'UBSAN',
      flags: ['-fsanitize=undefined', '-fno-sanitize-recover=all'],
      env: { UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1' },
    });
    if (!ubsan.passed) return failed(ubsan.summary);

    const lsan = runWslLeakSanitizer(workDir);
    if (!lsan.passed) return failed(lsan.summary, lsan.status);

    return {
      name: 'filesystem-sanitizer',
      status: 'passed',
      summary: `${asan.summary}; ${ubsan.summary}; ${lsan.summary}`,
      blocking: null,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function runEmscriptenSanitizer(toolchain, workDir, sanitizer) {
  const output = join(workDir, `filesystem-${sanitizer.name.toLowerCase()}.js`);
  const includes = buildCppIncludeDirs('filesystem').map((dir) => `-I${dir}`);
  const compile = spawnSync(toolchain.emxx, [
    ...(toolchain.emxxPrefixArgs ?? []),
    '-std=c++20', '-fexceptions', '-sDISABLE_EXCEPTION_CATCHING=0',
    ...sanitizer.flags, '-DOFSL_SANITIZER_WASM', '-DOFSL_INTEGRATION_LIFECYCLE',
    '-O1', '-g', '-sALLOW_MEMORY_GROWTH=0', '-sINITIAL_MEMORY=134217728', '-sEXIT_RUNTIME=1',
    ...includes, ...buildCppSources('filesystem', DRIVER, { includeIntegration: true }), '-o', output,
  ], { cwd: repoRoot, env: toolchain.env, encoding: 'utf8', shell: false, timeout: WASM_BUILD_COMMAND_TIMEOUT_MS });
  if (compile.status !== 0) {
    return { passed: false, summary: `filesystem ${sanitizer.name} 编译失败(exit ${compile.status}): ${tail(compile)}` };
  }
  const run = spawnSync(toolchain.node, [output], {
    cwd: repoRoot,
    env: { ...toolchain.env, ...sanitizer.env },
    encoding: 'utf8', shell: false,
  });
  const text = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const report = MARKERS.some((marker) => marker.test(text));
  const marker = text.includes(LIFECYCLE_MARKER);
  if (run.status !== 0 || report || !marker) {
    return { passed: false, summary: `filesystem ${sanitizer.name} 失败(exit ${run.status}, report=${report}, marker=${marker}): ${tailText(text)}` };
  }
  return { passed: true, summary: `${sanitizer.name}(Emscripten exit=0, report=false, marker=true)` };
}

function runWslLeakSanitizer(workDir) {
  const compilerProbe = spawnSync('wsl.exe', ['--', 'g++', '--version'], { encoding: 'utf8', shell: false });
  if (compilerProbe.status !== 0) {
    return {
      passed: false,
      status: 'blocked',
      summary: `LSan 环境阻塞：WSL g++ 不可用(exit ${compilerProbe.status}): ${tail(compilerProbe)}`,
    };
  }

  const wslRepoRoot = windowsPathToWsl(repoRoot);
  const output = `${relative(repoRoot, workDir).replaceAll('\\', '/')}/filesystem-lsan`;
  const includes = buildCppIncludeDirs('filesystem').map((dir) => `-I${windowsPathToWsl(dir)}`);
  const sources = buildCppSources('filesystem', DRIVER, { includeIntegration: true }).map(windowsPathToWsl);
  const compile = spawnSync('wsl.exe', [
    '--cd', wslRepoRoot, '--', 'g++', '-std=c++20', '-fexceptions',
    '-fsanitize=leak', '-fno-omit-frame-pointer', '-DOFSL_INTEGRATION_LIFECYCLE', '-O1', '-g',
    ...includes, ...sources, '-o', output,
  ], { encoding: 'utf8', shell: false, timeout: DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS });
  if (compile.status !== 0) {
    return {
      passed: false,
      status: 'blocked',
      summary: `LSan 环境阻塞：WSL g++ 编译/链接不可用(exit ${compile.status}): ${tail(compile)}`,
    };
  }

  const run = spawnSync('wsl.exe', [
    '--cd', wslRepoRoot, '--', 'env', 'LSAN_OPTIONS=exitcode=23:report_objects=1', `./${output}`,
  ], { encoding: 'utf8', shell: false });
  const text = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const report = /LeakSanitizer/i.test(text);
  const marker = text.includes(LIFECYCLE_MARKER);
  if (run.status !== 0 || report || !marker) {
    return { passed: false, status: 'failed', summary: `filesystem LSan 失败(exit ${run.status}, report=${report}, marker=${marker}): ${tailText(text)}` };
  }
  return { passed: true, status: 'passed', summary: 'LSan(WSL g++ exit=0, report=false, marker=true)' };
}

function windowsPathToWsl(value) {
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(value);
  if (!match) return value.replaceAll('\\', '/');
  return `/mnt/${match[1].toLowerCase()}/${match[2].replaceAll('\\', '/')}`;
}

function failed(message, status = 'failed') { return { name: 'filesystem-sanitizer', status, summary: message, blocking: { code: 'TEST_MATRIX_FAILED', severity: 'ERROR', message } }; }
function tail(result) { return tailText(`${result.stdout ?? ''}${result.stderr ?? ''}`); }
function tailText(text) { return text.trim().split(/\r?\n/).slice(-20).join(' | ').slice(0, 4000); }

if (process.argv[1]?.endsWith('sanitizerFilesystemCpp.mjs')) {
  const result = runFilesystemCppSanitizerGate();
  console.log(`[sanitizer:filesystem:cpp] ${result.status}: ${result.summary}`);
  if (result.status !== 'passed') process.exit(1);
}
