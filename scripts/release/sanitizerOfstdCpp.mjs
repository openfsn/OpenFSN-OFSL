#!/usr/bin/env node
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/conformance
import { spawnSync } from 'node:child_process';
import { WASM_BUILD_COMMAND_TIMEOUT_MS } from '../wasm/wasm-build-timeout.mjs';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { buildCppIncludeDirs, buildCppSources, compileCppExecutable } from './lib/cpp-instrumented-build.mjs';
import { resolveEmscriptenToolchain } from './lib/emsdk-toolchain.mjs';
import { resolveReleaseArtifactPath, resolveReleaseOutputLayout } from './lib/ofsl-release-layout.mjs';
import { repoRoot } from './lib/release-utils.mjs';

export const sanitizerModules = Object.freeze([
  'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'time', 'deterministic_random', 'atomic', 'synchronization', 'execution',
]);
const concurrencyModules = new Set(['atomic', 'synchronization']);
const sanitizerMarkers = [/runtime error:/i, /AddressSanitizer/i, /UndefinedBehaviorSanitizer/i, /LeakSanitizer/i];
const OFSTD_WSL_SOURCES = Object.freeze([
  'tests/ofstd/native/atomic_synchronization_core_test.cpp',
  'cpp/runtime/ofsn_context.cpp',
  'cpp/runtime/ofsn_runtime.cpp',
  'cpp/core/atomic/atomic_core.cpp',
  'cpp/core/synchronization/synchronization_core.cpp',
  'dist/cpp_sdk/memory_buffer/MemoryBuffer.cpp',
  'dist/cpp/memory_buffer/memory_buffer_c_api.cpp',
  'cpp/core/memory_buffer/memory_buffer_generated_core_anchor.cpp',
  'cpp/core/memory_buffer/memory_buffer_core.cpp',
]);
const OFSTD_WSL_INCLUDE_ARGS = Object.freeze([
  '-I.', '-Icpp/runtime', '-Icpp/c_api', '-Icpp/core/ofstd', '-Icpp/core/atomic', '-Icpp/core/synchronization',
  '-Idist/cpp_sdk/memory_buffer', '-Idist/cpp/memory_buffer', '-Icpp/core/memory_buffer',
]);

export function resolveOfstdWslSanitizerInputs(layout = null, environment = process.env) {
  const selectedLayout = layout ?? resolveReleaseOutputLayout({ sourceRoot: repoRoot, environment });
  const resolveInput = (path) => path.startsWith('dist/')
    ? resolveReleaseArtifactPath(path, { sourceRoot: repoRoot, layout: selectedLayout })
    : path;
  return {
    sources: OFSTD_WSL_SOURCES.map(resolveInput),
    includeArgs: OFSTD_WSL_INCLUDE_ARGS.map((argument) => argument.startsWith('-Idist/')
      ? `-I${resolveInput(argument.slice(2))}`
      : argument),
  };
}

export async function runOfstdSanitizerGate({ toolchainOverride, deadlineMs = 30 * 60 * 1000 } = {}) {
  if (!Number.isInteger(deadlineMs) || deadlineMs <= 0) return blocked('sanitizer 全局 deadline 必须为正整数');
  const toolchain = toolchainOverride ?? resolveEmscriptenToolchain();
  if (!toolchain.available) {
    return blocked(`Emscripten 工具链不可用：${toolchain.missing.join(' / ') || 'em++ missing'}`);
  }

  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const deadline = Date.now() + deadlineMs;
  const workDir = mkdtempSync(join(tempRoot, 'release-ofstd-sanitizer-'));
  try {
    writeFileSync(join(workDir, 'README.md'), [
      '# OFSTD sanitizer 临时工作目录',
      '',
      '此目录仅承载本次 sanitizer gate 的独立编译与运行产物。gate 退出时会清理本目录。',
      '',
    ].join('\n'), 'utf8');
    for (const moduleName of sanitizerModules.filter((name) => !concurrencyModules.has(name))) {
      const asan = await runEmscriptenLane(toolchain, workDir, moduleName, {
        name: 'ASAN',
        flags: ['-fsanitize=address'],
        env: { ASAN_OPTIONS: 'halt_on_error=1' },
        deadline,
      });
      if (asan.status !== 'passed') return asan;

      const ubsan = await runEmscriptenLane(toolchain, workDir, moduleName, {
        name: 'UBSAN',
        flags: ['-fsanitize=undefined', '-fno-sanitize-recover=all'],
        env: { UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1' },
        deadline,
      });
      if (ubsan.status !== 'passed') return ubsan;
    }

    const layout = resolveReleaseOutputLayout({ sourceRoot: repoRoot });
    const concurrency = await runWslConcurrencySanitizers(workDir, deadline, layout);
    if (concurrency.status !== 'passed') return concurrency;

    const tsan = await runWslTsan(workDir, deadline, layout);
    if (tsan.status !== 'passed') return tsan;

    const lsan = await runWslLsan(workDir, deadline);
    if (lsan.status !== 'passed') return lsan;
    return {
      name: 'ofstd-sanitizer',
      status: 'passed',
      summary: `${sanitizerModules.join('/')} ASAN+UBSAN(Emscripten/WSL), TSan(WSL) and LSan(WSL) completed without reports`,
      blocking: null,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function runWslConcurrencySanitizers(workDir, deadline, layout) {
  const probe = spawnSync('wsl.exe', ['--', 'g++', '--version'], { encoding: 'utf8', shell: false, timeout: remaining(deadline) });
  if (probe.status !== 0) return blocked(`并发 ASAN/UBSAN 环境阻塞：WSL g++ 不可用(exit ${probe.status}): ${tail(probe)}`);
  const wslRoot = windowsPathToWsl(repoRoot);
  const { sources, includeArgs } = resolveOfstdWslSanitizerInputs(layout);
  const lanes = [
    { name: 'ASAN', flags: ['-fsanitize=address'], env: 'ASAN_OPTIONS=halt_on_error=1' },
    { name: 'UBSAN', flags: ['-fsanitize=undefined', '-fno-sanitize-recover=all'], env: 'UBSAN_OPTIONS=print_stacktrace=1:halt_on_error=1' },
  ];
  for (const lane of lanes) {
    const output = `${relative(repoRoot, workDir).replaceAll('\\', '/')}/atomic-synchronization-${lane.name.toLowerCase()}`;
    const compileFlags = [
      '-std=c++20', '-fexceptions', '-pthread',
      ...lane.flags, '-fno-omit-frame-pointer', '-O1', '-g',
      ...includeArgs,
    ];
    const compile = await compileCppExecutable({
      compiler: 'g++',
      compileFlags,
      linkFlags: compileFlags,
      sources,
      outputPath: join(repoRoot, output),
      workDir,
      cwd: repoRoot,
      deadline,
      wsl: { root: wslRoot },
    });
    if (compile.code === 'ETIMEDOUT') return blocked(`Atomic/Synchronization ${lane.name} 编译超过全局 deadline`);
    if (!compile.ok) {
      return blocked(`Atomic/Synchronization ${lane.name} 编译环境阻塞(exit ${compile.exitCode}): ${tailText(compile.output ?? '')}`);
    }
    const run = spawnSync('wsl.exe', [
      '--cd', wslRoot, '--', 'env', lane.env, `./${output}`,
    ], { encoding: 'utf8', shell: false, timeout: remaining(deadline) });
    if (run.error?.code === 'ETIMEDOUT') return blocked(`Atomic/Synchronization ${lane.name} 运行超过全局 deadline`);
    const text = `${run.stdout ?? ''}${run.stderr ?? ''}`;
    const report = sanitizerMarkers.some((marker) => marker.test(text));
    const receipt = /ATOMIC_SYNCHRONIZATION_CORE checks=\d+ failures=0/.test(text);
    if (run.status !== 0 || report || !receipt) {
      return failed(`Atomic/Synchronization ${lane.name} 失败(exit ${run.status}, report=${report}, receipt=${receipt}): ${tailText(text)}`);
    }
  }
  return passed('Atomic/Synchronization ASAN+UBSAN(WSL)');
}

async function runWslTsan(workDir, deadline, layout) {
  const probe = spawnSync('wsl.exe', ['--', 'g++', '--version'], { encoding: 'utf8', shell: false, timeout: remaining(deadline) });
  if (probe.status !== 0 || probe.error) return blocked(`TSan 环境阻塞：WSL g++ 不可用(exit ${probe.status}): ${tail(probe)}`);
  const wslRoot = windowsPathToWsl(repoRoot);
  const output = `${relative(repoRoot, workDir).replaceAll('\\', '/')}/atomic-synchronization-tsan`;
  const { sources, includeArgs } = resolveOfstdWslSanitizerInputs(layout);
  const compileFlags = [
    '-std=c++20', '-fexceptions', '-pthread',
    '-fsanitize=thread', '-fno-omit-frame-pointer', '-O1', '-g',
    ...includeArgs,
  ];
  const compile = await compileCppExecutable({
    compiler: 'g++',
    compileFlags,
    linkFlags: compileFlags,
    sources,
    outputPath: join(repoRoot, output),
    workDir,
    cwd: repoRoot,
    deadline,
    wsl: { root: wslRoot },
  });
  if (compile.code === 'ETIMEDOUT') return blocked('TSan 编译超过全局 deadline');
  if (!compile.ok) return blocked(`TSan 编译环境阻塞(exit ${compile.exitCode}): ${tailText(compile.output ?? '')}`);
  const run = spawnSync('wsl.exe', [
    '--cd', wslRoot, '--', 'env', 'TSAN_OPTIONS=halt_on_error=1:exitcode=66', `./${output}`,
  ], { encoding: 'utf8', shell: false, timeout: remaining(deadline) });
  if (run.error?.code === 'ETIMEDOUT') return blocked('TSan 运行超过全局 deadline');
  const text = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const report = /(ThreadSanitizer|data race|WARNING: ThreadSanitizer)/i.test(text);
  const receipt = /ATOMIC_SYNCHRONIZATION_CORE checks=\d+ failures=0/.test(text);
  if (report) return failed(`Atomic/Synchronization TSan 检出报告(exit ${run.status}): ${tailText(text)}`);
  if (run.status !== 0 || !receipt) return blocked(`Atomic/Synchronization TSan 无法完成(exit ${run.status}, receipt=${receipt}): ${tailText(text)}`);
  return passed('Atomic/Synchronization TSan');
}

async function runEmscriptenLane(toolchain, workDir, moduleName, lane) {
  const output = join(workDir, `${moduleName}-${lane.name.toLowerCase()}.js`);
  const includeArgs = buildCppIncludeDirs(moduleName).map((path) => `-I${path}`);
  const compileFlags = [
    '-std=c++20', '-fexceptions', '-sDISABLE_EXCEPTION_CATCHING=0',
    ...lane.flags, ...mathStrictFlags(moduleName), '-O1', '-g',
    ...includeArgs,
  ];
  const linkFlags = [
    '-std=c++20', '-fexceptions', '-sDISABLE_EXCEPTION_CATCHING=0',
    ...lane.flags, ...mathStrictFlags(moduleName), '-O1', '-g',
    '-sALLOW_MEMORY_GROWTH=0', '-sINITIAL_MEMORY=134217728', '-sEXIT_RUNTIME=1',
  ];
  const compile = await compileCppExecutable({
    compiler: toolchain.emxx,
    prefixArgs: toolchain.emxxPrefixArgs ?? [],
    compileFlags,
    linkFlags,
    sources: buildCppSources(moduleName, `tests/${moduleName}/native/cpp_main.cpp`),
    outputPath: output,
    workDir,
    cwd: repoRoot,
    env: toolchain.env,
    deadline: lane.deadline,
    compileTimeoutMs: WASM_BUILD_COMMAND_TIMEOUT_MS,
  });
  if (compile.code === 'ETIMEDOUT') return blocked(`${moduleName} ${lane.name} 编译超过全局 deadline`);
  if (!compile.ok) {
    return failed(`${moduleName} ${lane.name} 编译失败(exit ${compile.exitCode}): ${tailText(compile.output ?? '')}`);
  }

  const request = smokeRequest(moduleName);
  const run = spawnSync(toolchain.node, [output, '--matrix'], {
    cwd: repoRoot,
    env: { ...toolchain.env, ...lane.env },
    input: request === null ? undefined : `${request}\n`,
    encoding: 'utf8',
    shell: false,
    timeout: remaining(lane.deadline),
  });
  if (run.error?.code === 'ETIMEDOUT') return blocked(`${moduleName} ${lane.name} 运行超过全局 deadline`);
  const text = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const report = sanitizerMarkers.some((marker) => marker.test(text));
  const receipt = request === null ? run.status === 0 : /"ok"\s*:\s*true/.test(text);
  if (run.status !== 0 || report || !receipt) {
    return failed(`${moduleName} ${lane.name} 失败(exit ${run.status}, report=${report}, receipt=${receipt}): ${tailText(text)}`);
  }
  return passed(`${moduleName} ${lane.name}`);
}

async function runWslLsan(workDir, deadline) {
  const probe = spawnSync('wsl.exe', ['--', 'g++', '--version'], { encoding: 'utf8', shell: false, timeout: remaining(deadline) });
  if (probe.status !== 0) return blocked(`LSan 环境阻塞：WSL g++ 不可用(exit ${probe.status}): ${tail(probe)}`);

  const wslRoot = windowsPathToWsl(repoRoot);
  for (const moduleName of sanitizerModules) {
    const output = `${relative(repoRoot, workDir).replaceAll('\\', '/')}/${moduleName}-lsan`;
    const includeArgs = buildCppIncludeDirs(moduleName).map((path) => `-I${path.replaceAll('\\', '/')}`);
    const sources = buildCppSources(moduleName, `tests/${moduleName}/native/cpp_main.cpp`)
      .map((path) => path.replaceAll('\\', '/'));
    const compileFlags = [
      '-std=c++20', '-fexceptions',
      '-fsanitize=leak', '-fno-omit-frame-pointer', ...mathStrictFlags(moduleName), '-O1', '-g',
      ...includeArgs,
    ];
    const compile = await compileCppExecutable({
      compiler: 'g++',
      compileFlags,
      linkFlags: compileFlags,
      sources,
      outputPath: join(repoRoot, output),
      workDir,
      cwd: repoRoot,
      deadline,
      wsl: { root: wslRoot },
    });
    if (compile.code === 'ETIMEDOUT') return blocked(`${moduleName} LSan 编译超过全局 deadline`);
    if (!compile.ok) {
      return blocked(`${moduleName} LSan 编译/链接环境阻塞(exit ${compile.exitCode}): ${tailText(compile.output ?? '')}`);
    }

    const request = smokeRequest(moduleName);
    const run = spawnSync('wsl.exe', [
      '--cd', wslRoot, '--', 'env', 'LSAN_OPTIONS=exitcode=23:report_objects=1',
      `./${output}`, '--matrix',
    ], {
      input: request === null ? undefined : `${request}\n`,
      encoding: 'utf8',
      shell: false,
      timeout: remaining(deadline),
    });
    if (run.error?.code === 'ETIMEDOUT') return blocked(`${moduleName} LSan 运行超过全局 deadline`);
    const text = `${run.stdout ?? ''}${run.stderr ?? ''}`;
    const report = /LeakSanitizer/i.test(text);
    const receipt = request === null ? run.status === 0 : /"ok"\s*:\s*true/.test(text);
    if (run.status !== 0 || report || !receipt) {
      return failed(`${moduleName} LSan 失败(exit ${run.status}, report=${report}, receipt=${receipt}): ${tailText(text)}`);
    }
  }
  return passed(`${sanitizerModules.join('/')} LSan`);
}

function smokeRequest(moduleName) {
  const requests = {
    numeric: {
      method: 'convert',
      inputKind: 'ofsl.matrix.typedArgs.v1',
      argNames: ['sourceType', 'sourcePayload', 'targetType'],
      args: [5, { $ofslU64: '0' }, 8],
    },
    math: {
      method: 'unary',
      inputKind: 'ofsl.matrix.typedArgs.v1',
      argNames: ['operation', 'type', 'valuePayload'],
      args: [1, 2, { $ofslU64: '0' }],
    },
    binary: {
      method: 'writeNumeric',
      inputKind: 'ofsl.matrix.typedArgs.v1',
      argNames: ['type', 'payload', 'byteOrder'],
      args: [2, { $ofslU64: '1' }, 1],
    },
    text_codec: {
      method: 'encodingEncode',
      inputKind: 'ofsl.matrix.typedArgs.v1',
      argNames: ['encoding', 'input'],
      args: [3, { $ofslBytesHex: '66' }],
    },
    time: {
      method: 'durationNormalize',
      inputKind: 'ofsl.matrix.typedArgs.v1',
      argNames: ['value'],
      args: [{ seconds: { $ofslI64: '1' }, nanoseconds: -1 }],
    },
    deterministic_random: {
      method: '__ofslDeterministicRandomKat',
      inputKind: 'ofsl.matrix.typedArgs.v1',
      argNames: [],
      args: [],
    },
    atomic: {
      method: '__ofslAtomicKat',
      inputKind: 'ofsl.matrix.typedArgs.v1',
      argNames: [],
      args: [],
    },
    synchronization: {
      method: '__ofslSynchronizationKat',
      inputKind: 'ofsl.matrix.typedArgs.v1',
      argNames: [],
      args: [],
    },
  };
  return requests[moduleName] === undefined ? null : JSON.stringify(requests[moduleName]);
}

function mathStrictFlags(moduleName) {
  return moduleName === 'math' ? ['-frounding-math', '-ffp-contract=off'] : [];
}

function windowsPathToWsl(value) {
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(value);
  if (!match) return value.replaceAll('\\', '/');
  return `/mnt/${match[1].toLowerCase()}/${match[2].replaceAll('\\', '/')}`;
}

function passed(summary) {
  return { name: 'ofstd-sanitizer', status: 'passed', summary, blocking: null };
}

function failed(summary) {
  return {
    name: 'ofstd-sanitizer',
    status: 'failed',
    summary,
    blocking: { code: 'TEST_MATRIX_FAILED', severity: 'ERROR', message: summary },
  };
}

function blocked(summary) {
  return {
    name: 'ofstd-sanitizer',
    status: 'blocked',
    summary,
    blocking: { code: 'ENVIRONMENT_BLOCKED', severity: 'ERROR', message: summary },
  };
}

function tail(result) {
  return tailText(`${result.stdout ?? ''}${result.stderr ?? ''}`);
}

function tailText(text) {
  return text.trim().split(/\r?\n/).slice(-20).join(' | ').slice(0, 4000);
}

function remaining(deadline) {
  return Math.max(1, deadline - Date.now());
}

if (process.argv[1]?.endsWith('sanitizerOfstdCpp.mjs')) {
  const result = await runOfstdSanitizerGate();
  console.log(`[sanitizer:ofstd:cpp] ${result.status}: ${result.summary}`);
  if (result.status !== 'passed') process.exit(1);
}
