#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { cleanupRepoTempDir, mkRepoTempDir } from '../../tests/framework/temp-root.mjs';
import { WASM_BUILD_COMMAND_TIMEOUT_MS } from '../wasm/wasm-build-timeout.mjs';
import { compileCppExecutable } from './lib/cpp-instrumented-build.mjs';
import { resolveEmscriptenToolchain } from './lib/emsdk-toolchain.mjs';
import { resolveReleaseArtifactPath, resolveReleaseOutputLayout } from './lib/ofsl-release-layout.mjs';
import { repoRoot, runReleaseProcess } from './lib/release-utils.mjs';

export const FUZZ_MANIFEST_PATH = resolve(repoRoot, 'tests/ofstd/fuzz/corpus/manifest.json');
export const FUZZ_DRIVER_SOURCE = 'tests/ofstd/fuzz/ofstd_fuzz_driver.cpp';
export const FUZZ_CPP_SOURCES = Object.freeze([
  'dist/cpp/binary/binary_c_api.cpp',
  'cpp/core/binary/binary_generated_core_anchor.cpp',
  'cpp/core/binary/binary_core.cpp',
  'dist/cpp/memory_buffer/memory_buffer_c_api.cpp',
  'cpp/core/memory_buffer/memory_buffer_generated_core_anchor.cpp',
  'cpp/core/memory_buffer/memory_buffer_core.cpp',
  'dist/cpp_sdk/memory_buffer/MemoryBuffer.cpp',
  'dist/cpp/text_codec/text_codec_c_api.cpp',
  'cpp/core/text_codec/text_codec_stream_core.cpp',
  'cpp/core/text_codec/text_codec_unicode_core.cpp',
  'cpp/core/text_codec/text_codec_utf8_core.cpp',
  'dist/cpp_sdk/text_codec/TextCodec.cpp',
  'third_party/lexbor-encoding/source/lexbor/core/memory.c',
  'third_party/lexbor-encoding/source/lexbor/core/shs.c',
  'third_party/lexbor-encoding/source/lexbor/core/str.c',
  'third_party/lexbor-encoding/source/lexbor/encoding/decode.c',
  'third_party/lexbor-encoding/source/lexbor/encoding/encode.c',
  'third_party/lexbor-encoding/source/lexbor/encoding/encoding.c',
  'third_party/lexbor-encoding/source/lexbor/encoding/multi_res.c',
  'third_party/lexbor-encoding/source/lexbor/encoding/range_res.c',
  'third_party/lexbor-encoding/source/lexbor/encoding/res.c',
  'third_party/lexbor-encoding/source/lexbor/encoding/single_res.c',
  'third_party/libregexp/libunicode.c',
  'dist/cpp/numeric/numeric_c_api.cpp',
  'cpp/core/numeric/numeric_generated_core_anchor.cpp',
  'cpp/core/numeric/numeric_core.cpp',
  'dist/cpp/collections/collections_c_api.cpp',
  'cpp/core/collections/collections_core.cpp',
  'cpp/core/collections/collections_value_access.cpp',
  'cpp/core/collections/collections_generated_core_anchor.cpp',
  'cpp/runtime/ofsn_context.cpp',
  'cpp/runtime/ofsn_runtime.cpp',
  FUZZ_DRIVER_SOURCE,
]);
const FUZZ_CPP_INCLUDE_ARGS = Object.freeze([
  '-Icpp/runtime', '-Icpp/c_api', '-Icpp/core/ofstd', '-Icpp/core/binary', '-Icpp/core/memory_buffer',
  '-Icpp/core/text_codec', '-Icpp/core/numeric', '-Icpp/core/collections',
  '-Ithird_party/lexbor-encoding/source', '-Ithird_party/libregexp',
  '-Idist/cpp_sdk/memory_buffer', '-Idist/cpp/memory_buffer', '-Idist/cpp_sdk/text_codec', '-Idist/cpp/text_codec',
]);

export function resolveFuzzCompileInputs(layout = null, environment = process.env) {
  const selectedLayout = layout ?? resolveReleaseOutputLayout({ sourceRoot: repoRoot, environment });
  const resolveInput = (path) => path.startsWith('dist/')
    ? resolveReleaseArtifactPath(path, { sourceRoot: repoRoot, layout: selectedLayout })
    : path;
  return {
    sources: FUZZ_CPP_SOURCES.map(resolveInput),
    includeArgs: FUZZ_CPP_INCLUDE_ARGS.map((argument) => argument.startsWith('-Idist/')
      ? `-I${resolveInput(argument.slice(2))}`
      : argument),
  };
}

export function loadFuzzManifest() {
  assert.ok(existsSync(FUZZ_MANIFEST_PATH), `缺少 fuzz manifest：${FUZZ_MANIFEST_PATH}`);
  return validateFuzzManifest(JSON.parse(readFileSync(FUZZ_MANIFEST_PATH, 'utf8')));
}

export function validateFuzzManifest(manifest) {
  assert.equal(manifest.version, 'ofstd.fuzz.corpus.v1');
  assert.match(manifest.seed, /^\d+$/);
  assert.ok(Number.isSafeInteger(manifest.iterationBudget) && manifest.iterationBudget > 0);
  assert.ok(Number.isSafeInteger(manifest.maxInputBytes) && manifest.maxInputBytes > 0);
  assert.ok(Number.isSafeInteger(manifest.globalDeadlineMs) && manifest.globalDeadlineMs > 0);
  assert.ok(Array.isArray(manifest.seeds) && manifest.seeds.length > 0);
  const ids = new Set();
  for (const item of manifest.seeds) {
    assert.match(item.id, /^[a-z0-9-]+$/);
    assert.equal(ids.has(item.id), false, `重复 seed id：${item.id}`);
    ids.add(item.id);
    assert.match(item.hex, /^[0-9a-fA-F]*$/);
    assert.equal(item.hex.length % 2, 0, `seed ${item.id} 不是完整字节序列`);
    assert.ok(item.hex.length / 2 <= manifest.maxInputBytes, `seed ${item.id} 超过 maxInputBytes`);
  }
  return manifest;
}

export async function runOfstdFuzz({ sanitizer = 'none', deadlineMs, toolchainOverride, timeoutProbe = false } = {}) {
  const manifest = loadFuzzManifest();
  const requestedDeadline = deadlineMs ?? manifest.globalDeadlineMs;
  if (!Number.isInteger(requestedDeadline) || requestedDeadline <= 0) return blocked('fuzz 全局 deadline 必须为正整数');
  const deadline = Date.now() + requestedDeadline;
  const toolchain = toolchainOverride ?? resolveEmscriptenToolchain();
  if (!toolchain.available) return blocked(`Emscripten 工具链不可用：${toolchain.missing.join(' / ') || 'em++ missing'}`);
  const workDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'fuzz'], `${sanitizer}-`);
  try {
    if (timeoutProbe) {
      const probe = runReleaseProcess(process.execPath, ['-e', 'setTimeout(() => {}, 1000)'], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: remaining(deadline),
        windowsHide: true,
      });
      if (probe.error?.code === 'ETIMEDOUT') return blocked('fuzz 真实子进程 timeout 已终止并进入 cleanup');
      return blocked(`fuzz timeout probe 未按预期终止子进程(exit ${probe.status})`);
    }
    if (deadline <= Date.now()) return blocked('fuzz 在启动前已超过全局 deadline');
    const layout = resolveReleaseOutputLayout({ sourceRoot: repoRoot });
    const { sources, includeArgs } = resolveFuzzCompileInputs(layout);
    const output = join(workDir, 'ofstd-fuzz.js');
    const compileFlags = [
      '-std=c++20', '-fexceptions', '-sDISABLE_EXCEPTION_CATCHING=0',
      ...(sanitizer === 'asan-ubsan' ? ['-fsanitize=address,undefined', '-fno-sanitize-recover=all'] : []),
      '-O1', '-g',
    ];
    const compile = await compileCppExecutable({
      compiler: toolchain.emxx,
      prefixArgs: toolchain.emxxPrefixArgs ?? [],
      compileFlags: [...compileFlags, ...includeArgs],
      linkFlags: [...compileFlags, '-sALLOW_MEMORY_GROWTH=0', '-sINITIAL_MEMORY=134217728', '-sEXIT_RUNTIME=1'],
      sources, outputPath: output, workDir, cwd: repoRoot, env: toolchain.env,
      deadline, compileTimeoutMs: WASM_BUILD_COMMAND_TIMEOUT_MS,
    });
    const compileDiagnostic = () => `stage=${compile.stage} code=${compile.code} elapsedMs=${compile.elapsedMs} requestedTimeoutMs=${compile.compileTimeoutMs} effectiveTimeoutMs=${compile.effectiveTimeoutMs} exit=${compile.exitCode}: ${tailText(compile.output ?? compile.message ?? '')}`;
    if (compile.code === 'ETIMEDOUT') return blocked(`fuzz 插桩编译超过全局 deadline：${compileDiagnostic()}`);
    if (!compile.ok) return failed(`fuzz 编译失败：${compileDiagnostic()}`);

    const run = runReleaseProcess(toolchain.node, [
      output,
      `--corpus-hex=${manifest.seeds.map((item) => item.hex).join('|')}`,
      `--seed=${manifest.seed}`,
      `--iterations=${manifest.iterationBudget}`,
      `--max-input-bytes=${manifest.maxInputBytes}`,
    ], {
      cwd: repoRoot,
      env: {
        ...toolchain.env,
        ...(sanitizer === 'asan-ubsan' ? { ASAN_OPTIONS: 'halt_on_error=1', UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1' } : {}),
      },
      encoding: 'utf8', timeout: remaining(deadline), windowsHide: true,
    });
    if (run.error?.code === 'ETIMEDOUT') return blocked('fuzz 运行超过全局 deadline，已终止子进程');
    const outputText = `${run.stdout ?? ''}${run.stderr ?? ''}`;
    const report = /(AddressSanitizer|UndefinedBehaviorSanitizer|runtime error:|LeakSanitizer)/i.test(outputText);
    const receipt = outputText.match(/OFSTD_FUZZ seed=(\d+) iterations=(\d+) corpus=(\d+) maxInputBytes=(\d+) digest=([0-9a-f]+) failures=0/);
    if (run.status !== 0 || report || receipt === null) return failed(`fuzz 运行失败(exit ${run.status}, report=${report}, receipt=${receipt !== null})：${tailText(outputText)}`);
    return { name: `ofstd-fuzz-${sanitizer}`, status: 'passed', summary: `${sanitizer} ${receipt[0]}`, blocking: null, receipt: receipt[0] };
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
}

function remaining(deadline) {
  const value = deadline - Date.now();
  return Math.max(1, value);
}

function blocked(summary) {
  return { name: 'ofstd-fuzz', status: 'blocked', summary, blocking: { code: 'ENVIRONMENT_BLOCKED', severity: 'ERROR', message: summary } };
}

function failed(summary) {
  return { name: 'ofstd-fuzz', status: 'failed', summary, blocking: { code: 'TEST_MATRIX_FAILED', severity: 'ERROR', message: summary } };
}

function tailText(value) {
  return value.trim().split(/\r?\n/).slice(-12).join(' | ').slice(0, 3000);
}
