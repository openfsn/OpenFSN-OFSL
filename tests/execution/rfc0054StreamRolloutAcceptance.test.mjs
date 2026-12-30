// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1c-unified-stream-rollout
// RFC-0054 7 单元统一流协议验收：背压 OFSN_ERR_BUSY、排空恢复、cancelId 实时中止、WASM 16 MiB 上限与 0 泄漏清理。
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function toCmakePath(p) {
  return p.replaceAll('\\', '/');
}

test('用例 1：静态核验 7 单元与 Web Runtime 的 WASM 16 MiB 硬顶与 ownerCleanup 幂等约束', () => {
  const checkedUnits = [
    ['cpp/core/filesystem_io/filesystem_io_stream_core.cpp', /16ULL\s*\*\s*1024ULL\s*\*\s*1024ULL/],
    ['cpp/core/network_http/network_http_phase3_core_helpers.inc', /16ULL\s*\*\s*1024ULL\s*\*\s*1024ULL/],
    ['cpp/core/compression/compression_internal.hpp', /16ULL\s*\*\s*1024ULL\s*\*\s*1024ULL/],
    ['cpp/core/compression_xz_bzip2/compression_xz_bzip2_stream_core.cpp', /16ULL\s*\*\s*1024ULL\s*\*\s*1024ULL/],
    ['cpp/core/archive/archive_stream_core.cpp', /16ULL\s*\*\s*1024ULL\s*\*\s*1024ULL/],
    ['cpp/core/crypto_stream/crypto_stream_core.cpp', /16ULL\s*\*\s*1024ULL\s*\*\s*1024ULL/],
    ['cpp/core/text_codec/text_codec_encoder_stream_core.cpp', /16ULL\s*\*\s*1024ULL\s*\*\s*1024ULL/],
    ['packages/ofsl-runtime/src/browser-network-http.ts', /MAX_WASM_BUFFERED_BYTES\s*=\s*16\s*\*\s*1024\s*\*\s*1024/],
  ];
  for (const [rel, pattern] of checkedUnits) {
    const src = readFileSync(resolve(repoRoot, rel), 'utf8');
    assert.match(src, pattern, `${rel} 必须显式限制 WASM 端 maxBufferedBytes <= 16 MiB`);
  }
});

test('用例 2：浏览器 network_http 适配器 maxBufferedBytes 16 MiB 上限、OFSN_ERR_BUSY 背压、cancelId 联动与 M3 零泄漏闭环', async () => {
  const workDir = mkRepoTempDir(repoRoot, ['rfc0054-browser-http'], 'web');
  writeFileSync(
    join(workDir, 'README.md'),
    '归属：rfc0054StreamRolloutAcceptance.test.mjs；用途：编译验证 browser-network-http.ts；结束自动清理。\n',
    'utf8',
  );
  try {
    const tscEntry = resolve(repoRoot, 'node_modules/typescript/bin/tsc');
    const outDir = join(workDir, 'out');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'package.json'), '{"type":"module"}\n', 'utf8');
    const compile = runTestProcess(
      process.execPath,
      [
        tscEntry,
        '--strict',
        '--module', 'NodeNext',
        '--moduleResolution', 'NodeNext',
        '--target', 'ES2022',
        '--skipLibCheck',
        '--outDir', outDir,
        resolve(repoRoot, 'packages/ofsl-runtime/src/browser-network-http.ts'),
      ],
      { cwd: repoRoot, encoding: 'utf8', timeout: 60_000 },
    );
    assert.equal(compile.status, 0, `编译 browser-network-http.ts 失败：\n${compile.stdout}\n${compile.stderr}`);

    const modUrl = pathToFileURL(join(outDir, 'browser-network-http.js')).href;
    const ctxUrl = pathToFileURL(join(outDir, 'contextInput.js')).href;
    const mod = await import(modUrl);
    const { createValidatedContextInput } = await import(ctxUrl);
    const enc = new TextEncoder();
    const jsonBytes = (obj) => enc.encode(JSON.stringify(obj));

    const unhandledRejections = [];
    const onUnhandled = (reason) => { unhandledRejections.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      let observedSignal = null;
      let bodyReader = null;
      let failNextFetch = false;
      const mockFetch = (_url, init) => {
        observedSignal = init.signal;
        if (failNextFetch) {
          failNextFetch = false;
          return Promise.reject(new Error('network down'));
        }
        if (init.body && typeof init.body.getReader === 'function') {
          bodyReader = init.body.getReader();
        }
        return new Promise((_resolve, reject) => {
          if (init.signal?.aborted) {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
            return;
          }
          init.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          }, { once: true });
        });
      };

      const provider = new mod.BrowserNetworkHttpProvider({ fetch: mockFetch });
      const rawCtx = provider.createContext([
        'network.http.open',
        'network.http.execute',
        'network.http.write',
        'network.http.read',
        'network.http.cancel',
        'network.scheme.https',
      ]);
      const ctx = createValidatedContextInput({ moduleName: 'network_http' }, rawCtx);

      // 1. 超过 16 MiB 硬顶必须立即报错 OFSN_ERR_INVALID_ARG (-2)。
      await assert.rejects(
        () => provider.callNoHandle('ofsn_http_open', [
          ctx,
          jsonBytes({ method: 'POST', url: 'https://example.test/upload', headers: null }),
          jsonBytes({ maxBufferedBytes: String(16 * 1024 * 1024 + 1) }),
        ]),
        (err) => err?.code === -2,
      );

      // 2. 低水位背压返回 OFSN_ERR_BUSY (-7)，排空后恢复写入。
      const openOp = await provider.callNoHandle('ofsn_http_open', [
        ctx,
        jsonBytes({ method: 'POST', url: 'https://example.test/upload', headers: null }),
        jsonBytes({ maxBufferedBytes: '16', cancelId: '777' }),
      ]);
      const ex = await provider.callNoHandle('ofsn_http_open_operation_take_exchange', [openOp]);
      const w1 = await provider.callNoHandle('ofsn_http_exchange_write', [
        ctx, ex, new Uint8Array(12), false, jsonBytes({}),
      ]);
      assert.equal(await provider.callNoHandle('ofsn_http_exchange_write_operation_take_scalar', [w1]), 12n);

      const w2 = await provider.callNoHandle('ofsn_http_exchange_write', [
        ctx, ex, new Uint8Array(12), false, jsonBytes({}),
      ]);
      await assert.rejects(
        () => provider.callNoHandle('ofsn_http_exchange_write_operation_take_scalar', [w2]),
        (err) => err?.code === -7,
        '超过 maxBufferedBytes 必须返回 OFSN_ERR_BUSY (-7)',
      );

      // 排空一帧后允许继续写入。
      if (bodyReader) {
        await bodyReader.read();
      }
      const w3 = await provider.callNoHandle('ofsn_http_exchange_write', [
        ctx, ex, new Uint8Array(8), false, jsonBytes({}),
      ]);
      assert.equal(await provider.callNoHandle('ofsn_http_exchange_write_operation_take_scalar', [w3]), 8n);

      // 3. 触发 cancelId 实时联动 AbortController 并中止后续写入。
      mod.triggerBrowserNetworkCancelId(777n);
      assert.equal(observedSignal?.aborted, true, 'cancelId 必须联动 AbortController.abort()');
      const w4 = await provider.callNoHandle('ofsn_http_exchange_write', [
        ctx, ex, new Uint8Array(4), false, jsonBytes({}),
      ]);
      await assert.rejects(
        () => provider.callNoHandle('ofsn_http_exchange_write_operation_take_scalar', [w4]),
        (err) => err?.code === -4,
        'cancelId 触发后必须中止写入',
      );
      mod.clearBrowserNetworkCancelId(777n);
      await provider.destroyHandle('ofsn_http_exchange_destroy', ex);

      // 4. M3 回归：非流式 _startOpen 失败时自动清理 #exchanges 与 cancelCtrls 且零 UnhandledPromiseRejection。
      failNextFetch = true;
      const badOpenOp = await provider.callNoHandle('ofsn_http_open', [
        ctx,
        jsonBytes({ method: 'GET', url: 'https://example.test/fail', headers: null }),
        jsonBytes({ cancelId: '888' }),
      ]);
      await new Promise((r) => setTimeout(r, 15));
      await assert.rejects(
        () => provider.callNoHandle('ofsn_http_open_operation_take_exchange', [badOpenOp]),
        (err) => err?.code === -5,
      );
      await provider.destroyHandle('ofsn_http_open_operation_destroy', badOpenOp);
      assert.equal(provider.getActiveCounts().exchanges, 0, '_startOpen 失败不得泄漏 #exchanges');
      assert.equal(provider.getActiveCounts().cancelBindings, 0, '_startOpen 失败不得泄漏 cancelCtrls');
      mod.clearBrowserNetworkCancelId(888n);

      // 5. M3 回归：_startExecute 与 _startMultipart 完整接入 cancelId 联动 AbortController。
      const execOp = await provider.callNoHandle('ofsn_http_execute', [
        ctx,
        jsonBytes({ method: 'GET', url: 'https://example.test/slow', headers: null, body: null }),
        new Uint8Array(0),
        jsonBytes({ cancelId: '991' }),
      ]);
      await new Promise((r) => setTimeout(r, 5));
      const execSignal = observedSignal;
      mod.triggerBrowserNetworkCancelId(991n);
      assert.equal(execSignal?.aborted, true, 'execute 必须通过 cancelId 联动 AbortController');
      await assert.rejects(
        () => provider.callNoHandle('ofsn_http_execute_operation_poll', [execOp]),
        (err) => err?.code === -4,
      );
      await provider.destroyHandle('ofsn_http_execute_operation_destroy', execOp);
      mod.clearBrowserNetworkCancelId(991n);

      const mpOp = await provider.callNoHandle('ofsn_http_multipart_execute', [
        ctx,
        jsonBytes({ method: 'POST', url: 'https://example.test/mp', headers: null, body: null }),
        jsonBytes([{ name: 'f', filename: null, contentType: null, data: Buffer.from('AB').toString('base64url') }]),
        jsonBytes({ cancelId: '992' }),
      ]);
      await new Promise((r) => setTimeout(r, 5));
      const mpSignal = observedSignal;
      mod.triggerBrowserNetworkCancelId(992n);
      assert.equal(mpSignal?.aborted, true, 'executeMultipart 必须通过 cancelId 联动 AbortController');
      await assert.rejects(
        () => provider.callNoHandle('ofsn_http_multipart_execute_operation_poll', [mpOp]),
        (err) => err?.code === -4,
      );
      await provider.destroyHandle('ofsn_http_multipart_execute_operation_destroy', mpOp);
      mod.clearBrowserNetworkCancelId(992n);

      // 6. M3 回归：上传 ReadableStream 触发 cancel() 后写入干净返回 OFSN_ERR_NOT_INITIALIZED (-4)，不抛裸 TypeError。
      bodyReader = null;
      const upOpenOp = await provider.callNoHandle('ofsn_http_open', [
        ctx,
        jsonBytes({ method: 'POST', url: 'https://example.test/upload-cancel', headers: null }),
        jsonBytes({ maxBufferedBytes: '64' }),
      ]);
      const upEx = await provider.callNoHandle('ofsn_http_open_operation_take_exchange', [upOpenOp]);
      await new Promise((r) => setTimeout(r, 5));
      assert.ok(bodyReader, '上传流应提供 ReadableStream reader');
      await bodyReader.cancel('downstream abort');
      const cancelledWriteOp = await provider.callNoHandle('ofsn_http_exchange_write', [
        ctx, upEx, new Uint8Array([1, 2, 3, 4]), false, jsonBytes({}),
      ]);
      await assert.rejects(
        () => provider.callNoHandle('ofsn_http_exchange_write_operation_take_scalar', [cancelledWriteOp]),
        (err) => err?.code === -4 && !(err instanceof TypeError),
        '上传流 cancel() 后写入必须返回受控 OFSN_ERR_NOT_INITIALIZED (-4) 而非裸 TypeError',
      );
      await provider.destroyHandle('ofsn_http_exchange_destroy', upEx);

      await new Promise((r) => setTimeout(r, 15));
      assert.equal(
        unhandledRejections.length,
        0,
        `不得产生任何 UnhandledPromiseRejection：${unhandledRejections.map(String).join('; ')}`,
      );
      assert.equal(provider.getActiveCounts().exchanges, 0, '收尾后 #exchanges 必须为 0');
      assert.equal(provider.getActiveCounts().cancelBindings, 0, '收尾后 cancelCtrls 必须为 0');
      provider.destroyContext(rawCtx);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});

test('用例 3：Native 实机验收 filesystem_io / compression / compression_xz_bzip2 / archive / text_codec 流协议背压、取消与清理', {
  skip: process.platform !== 'win32' && process.platform !== 'linux',
  timeout: 240_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['rfc0054-stream-core'], 'native');
  writeFileSync(
    join(workDir, 'README.md'),
    '归属：rfc0054StreamRolloutAcceptance.test.mjs；用途：RFC-0054 核心流协议 Native 编译实测；结束自动清理。\n',
    'utf8',
  );
  try {
    const driverPath = resolve(repoRoot, 'tests/execution/native/rfc0054_stream_rollout_driver.cpp');
    const cmakePath = join(workDir, 'CMakeLists.txt');
    const buildDir = join(workDir, 'build');
    mkdirSync(buildDir, { recursive: true });
    writeFileSync(cmakePath, [
      'cmake_minimum_required(VERSION 3.24)',
      'project(ofsl_rfc0054_stream_rollout LANGUAGES C CXX)',
      'set(CMAKE_CXX_STANDARD 20)',
      'set(CMAKE_CXX_STANDARD_REQUIRED ON)',
      `set(OFSL_ROOT "${toCmakePath(repoRoot)}")`,
      'include("${OFSL_ROOT}/cmake/ofsl-zlib.cmake")',
      'include("${OFSL_ROOT}/cmake/ofsl-bzip2.cmake")',
      'include("${OFSL_ROOT}/cmake/ofsl-lzma.cmake")',
      'include("${OFSL_ROOT}/cmake/ofsl-brotli.cmake")',
      'include("${OFSL_ROOT}/cmake/ofsl-zstd.cmake")',
      'include("${OFSL_ROOT}/cmake/ofsl-lexbor-encoding.cmake")',
      'ofsl_define_private_zlib()',
      'ofsl_define_private_bzip2()',
      'ofsl_define_private_lzma()',
      'ofsl_define_private_brotli()',
      'ofsl_define_private_zstd()',
      'ofsl_define_private_lexbor_encoding()',
      'add_executable(stream_rollout_driver',
      `  "${toCmakePath(driverPath)}"`,
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_runtime.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_debug.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_context.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_cancel_id_registry.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_authority.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_authority_database.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_authority_operations.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_authority_tokens.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_platform_policy.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_policy.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_policy_database.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_policy_host.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_policy_json.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_policy_model.cpp"',
      '  "${OFSL_ROOT}/cpp/pal/filesystem/filesystem_provider.cpp"',
      '  "${OFSL_ROOT}/cpp/pal/filesystem/filesystem_provider_windows.cpp"',
      '  "${OFSL_ROOT}/cpp/core/filesystem_io/filesystem_io_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/filesystem_io/filesystem_io_directory_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/filesystem_io/filesystem_io_async_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/filesystem_io/filesystem_io_sync_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/filesystem_io/filesystem_io_advanced_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/filesystem_io/filesystem_io_stream_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/compression/compression_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/compression/compression_stream_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/compression_xz_bzip2/compression_xz_bzip2_stream_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/archive/archive_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/archive/archive_stream_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/archive/archive_tar_codec.cpp"',
      '  "${OFSL_ROOT}/cpp/core/archive/archive_tar_compression.cpp"',
      '  "${OFSL_ROOT}/cpp/core/archive/archive_zip_codec.cpp"',
      '  "${OFSL_ROOT}/cpp/core/archive/archive_zip_writer.cpp"',
      '  "${OFSL_ROOT}/cpp/core/archive/archive_disk_windows.cpp"',
      '  "${OFSL_ROOT}/cpp/core/text_codec/text_codec_utf8_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/text_codec/text_codec_stream_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/text_codec/text_codec_encoder_stream_core.cpp"',
      ')',
      'if(NOT WIN32)',
      '  set_source_files_properties("${OFSL_ROOT}/cpp/core/archive/archive_disk_windows.cpp" PROPERTIES HEADER_FILE_ONLY TRUE)',
      '  set_source_files_properties("${OFSL_ROOT}/cpp/pal/filesystem/filesystem_provider_windows.cpp" PROPERTIES HEADER_FILE_ONLY TRUE)',
      '  target_sources(stream_rollout_driver PRIVATE',
      '    "${OFSL_ROOT}/cpp/core/archive/archive_disk_posix.cpp"',
      '    "${OFSL_ROOT}/cpp/pal/filesystem/filesystem_provider_linux.cpp"',
      '  )',
      'endif()',
      'target_include_directories(stream_rollout_driver PRIVATE',
      '  "${OFSL_ROOT}/cpp/core/filesystem_io"',
      '  "${OFSL_ROOT}/cpp/core/compression"',
      '  "${OFSL_ROOT}/cpp/core/compression_xz_bzip2"',
      '  "${OFSL_ROOT}/cpp/core/archive"',
      '  "${OFSL_ROOT}/cpp/core/text_codec"',
      '  "${OFSL_ROOT}/cpp/core/ofstd"',
      '  "${OFSL_ROOT}/cpp/c_api"',
      '  "${OFSL_ROOT}/cpp/runtime"',
      ')',
      'if(MSVC)',
      '  target_compile_options(stream_rollout_driver PRIVATE /utf-8 /EHsc /W4)',
      'endif()',
      'target_link_libraries(stream_rollout_driver PRIVATE ofsl_zlib ofsl_bzip2 ofsl_liblzma ofsl_brotli ofsl_zstd ofsl_lexbor_encoding)',
      '',
    ].join('\n'), 'utf8');

    const cmakeTools = resolveCmakeTools({ absolutePaths: true, allowRelativeOverrides: true });
    const tools = process.platform === 'win32' ? resolveNativeTools() : null;
    const toolchain = process.platform === 'win32'
      ? resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot })
      : null;
    const cmakeBin = cmakeTools.cmake;
    const env = toolchain ? toolchain.executionEnvironment : process.env;
    const configArgs = [
      '-S', workDir,
      '-B', buildDir,
      ...(cmakeTools.ninja ? ['-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${cmakeTools.ninja}`] : []),
      '-DCMAKE_BUILD_TYPE=Release',
      ...(toolchain ? [
        `-DCMAKE_C_COMPILER=${toolchain.compiler}`,
        `-DCMAKE_CXX_COMPILER=${toolchain.compiler}`,
      ] : []),
    ];
    const cfg = runTestProcess(cmakeBin, configArgs, { cwd: repoRoot, env, encoding: 'utf8', timeout: 120_000 });
    assert.equal(cfg.status, 0, `CMake 配置失败：\n${cfg.stdout}\n${cfg.stderr}`);

    const bld = runTestProcess(cmakeBin, ['--build', buildDir, '--target', 'stream_rollout_driver'], {
      cwd: repoRoot, env, encoding: 'utf8', timeout: 240_000,
    });
    assert.equal(bld.status, 0, `CMake 编译 stream_rollout_driver 失败：\n${bld.stdout}\n${bld.stderr}`);

    const exePath = join(buildDir, process.platform === 'win32' ? 'stream_rollout_driver.exe' : 'stream_rollout_driver');
    const run = runTestProcess(exePath, [], { cwd: workDir, env, encoding: 'utf8', timeout: 60_000 });
    assert.equal(run.status, 0, `运行 stream_rollout_driver 失败：\n${run.stdout}\n${run.stderr}`);
    assert.ok(`${run.stdout}${run.stderr}`.includes('RFC0054_STREAM_ROLLOUT_OK'), '缺少 RFC0054_STREAM_ROLLOUT_OK 标记');
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});
