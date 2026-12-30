// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave2-security-p5-and-seal-222
// archive 跨平台（Windows / Linux）Native 实机、6 格式往返、安全负测、RFC-0054 背压、>=1200 并发流与 ASan+UBSan 验收测试。
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../../scripts/native/run-with-vcvars.mjs';
import { resolveClangClToolchain } from '../../scripts/release/lib/llvm-toolchain.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SANITIZER_MARKERS = [/runtime error:/i, /AddressSanitizer/i, /UndefinedBehaviorSanitizer/i, /LeakSanitizer/i];

const ZLIB_SOURCES = [
  'third_party/zlib/adler32.c', 'third_party/zlib/compress.c', 'third_party/zlib/crc32.c',
  'third_party/zlib/deflate.c', 'third_party/zlib/infback.c', 'third_party/zlib/inffast.c',
  'third_party/zlib/inflate.c', 'third_party/zlib/inftrees.c', 'third_party/zlib/trees.c',
  'third_party/zlib/uncompr.c', 'third_party/zlib/zutil.c',
];

const BZIP2_SOURCES = [
  'third_party/bzip2/blocksort.c', 'third_party/bzip2/huffman.c', 'third_party/bzip2/crctable.c',
  'third_party/bzip2/randtable.c', 'third_party/bzip2/compress.c', 'third_party/bzip2/decompress.c',
  'third_party/bzip2/bzlib.c', 'cpp/runtime/ofsl_bzip2_error_bridge.c',
];

const LZMA_SOURCES = [
  'third_party/xz/src/common/tuklib_physmem.c',
  'third_party/xz/src/liblzma/check/check.c', 'third_party/xz/src/liblzma/check/crc32_fast.c',
  'third_party/xz/src/liblzma/check/crc32_table.c', 'third_party/xz/src/liblzma/check/crc64_fast.c',
  'third_party/xz/src/liblzma/check/crc64_table.c', 'third_party/xz/src/liblzma/check/sha256.c',
  'third_party/xz/src/liblzma/common/alone_decoder.c', 'third_party/xz/src/liblzma/common/alone_encoder.c',
  'third_party/xz/src/liblzma/common/auto_decoder.c', 'third_party/xz/src/liblzma/common/block_buffer_decoder.c',
  'third_party/xz/src/liblzma/common/block_buffer_encoder.c', 'third_party/xz/src/liblzma/common/block_decoder.c',
  'third_party/xz/src/liblzma/common/block_encoder.c', 'third_party/xz/src/liblzma/common/block_header_decoder.c',
  'third_party/xz/src/liblzma/common/block_header_encoder.c', 'third_party/xz/src/liblzma/common/block_util.c',
  'third_party/xz/src/liblzma/common/common.c', 'third_party/xz/src/liblzma/common/easy_buffer_encoder.c',
  'third_party/xz/src/liblzma/common/easy_decoder_memusage.c', 'third_party/xz/src/liblzma/common/easy_encoder.c',
  'third_party/xz/src/liblzma/common/easy_encoder_memusage.c', 'third_party/xz/src/liblzma/common/easy_preset.c',
  'third_party/xz/src/liblzma/common/file_info.c', 'third_party/xz/src/liblzma/common/filter_buffer_decoder.c',
  'third_party/xz/src/liblzma/common/filter_buffer_encoder.c', 'third_party/xz/src/liblzma/common/filter_common.c',
  'third_party/xz/src/liblzma/common/filter_decoder.c', 'third_party/xz/src/liblzma/common/filter_encoder.c',
  'third_party/xz/src/liblzma/common/filter_flags_decoder.c', 'third_party/xz/src/liblzma/common/filter_flags_encoder.c',
  'third_party/xz/src/liblzma/common/hardware_physmem.c', 'third_party/xz/src/liblzma/common/index.c',
  'third_party/xz/src/liblzma/common/index_decoder.c', 'third_party/xz/src/liblzma/common/index_encoder.c',
  'third_party/xz/src/liblzma/common/index_hash.c', 'third_party/xz/src/liblzma/common/lzip_decoder.c',
  'third_party/xz/src/liblzma/common/microlzma_decoder.c', 'third_party/xz/src/liblzma/common/microlzma_encoder.c',
  'third_party/xz/src/liblzma/common/stream_buffer_decoder.c', 'third_party/xz/src/liblzma/common/stream_buffer_encoder.c',
  'third_party/xz/src/liblzma/common/stream_decoder.c', 'third_party/xz/src/liblzma/common/stream_encoder.c',
  'third_party/xz/src/liblzma/common/stream_flags_common.c', 'third_party/xz/src/liblzma/common/stream_flags_decoder.c',
  'third_party/xz/src/liblzma/common/stream_flags_encoder.c', 'third_party/xz/src/liblzma/common/string_conversion.c',
  'third_party/xz/src/liblzma/common/vli_decoder.c', 'third_party/xz/src/liblzma/common/vli_encoder.c',
  'third_party/xz/src/liblzma/common/vli_size.c', 'third_party/xz/src/liblzma/delta/delta_common.c',
  'third_party/xz/src/liblzma/delta/delta_decoder.c', 'third_party/xz/src/liblzma/delta/delta_encoder.c',
  'third_party/xz/src/liblzma/lz/lz_decoder.c', 'third_party/xz/src/liblzma/lz/lz_encoder.c',
  'third_party/xz/src/liblzma/lz/lz_encoder_mf.c', 'third_party/xz/src/liblzma/lzma/fastpos_table.c',
  'third_party/xz/src/liblzma/lzma/lzma_decoder.c', 'third_party/xz/src/liblzma/lzma/lzma_encoder.c',
  'third_party/xz/src/liblzma/lzma/lzma_encoder_optimum_fast.c', 'third_party/xz/src/liblzma/lzma/lzma_encoder_optimum_normal.c',
  'third_party/xz/src/liblzma/lzma/lzma_encoder_presets.c', 'third_party/xz/src/liblzma/lzma/lzma2_decoder.c',
  'third_party/xz/src/liblzma/lzma/lzma2_encoder.c', 'third_party/xz/src/liblzma/rangecoder/price_table.c',
  'third_party/xz/src/liblzma/simple/arm.c', 'third_party/xz/src/liblzma/simple/arm64.c',
  'third_party/xz/src/liblzma/simple/armthumb.c', 'third_party/xz/src/liblzma/simple/ia64.c',
  'third_party/xz/src/liblzma/simple/powerpc.c', 'third_party/xz/src/liblzma/simple/riscv.c',
  'third_party/xz/src/liblzma/simple/simple_coder.c', 'third_party/xz/src/liblzma/simple/simple_decoder.c',
  'third_party/xz/src/liblzma/simple/simple_encoder.c', 'third_party/xz/src/liblzma/simple/sparc.c',
  'third_party/xz/src/liblzma/simple/x86.c',
];

function collectZstdSources() {
  const out = [];
  for (const sub of ['common', 'compress', 'decompress']) {
    const dir = resolve(repoRoot, 'third_party/zstd/lib', sub);
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.c')).sort()) {
      out.push(`third_party/zstd/lib/${sub}/${file}`);
    }
  }
  return out;
}

function currentTarget() {
  if (process.platform === 'win32') return 'windows-x64';
  if (process.platform === 'linux') return 'linux-x64';
  return null;
}

function ensureArchiveCapi(workDir) {
  const target = currentTarget();
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
  const existing = resolve(layout.paths.generated, 'cpp/archive/archive_c_api.cpp');
  if (existsSync(existing)) return existing;
  const genOutRoot = join(workDir, 'gen-archive');
  const genRoot = join(genOutRoot, 'gen');
  const res = runGenerator({
    moduleName: 'archive',
    outputRoot: genOutRoot,
    generatedRoot: genRoot,
    outputTarget: target,
  });
  assert.deepEqual(res.failures, [], `archive C API 生成失败：${res.failures.join('; ')}`);
  return resolve(genRoot, 'cpp/archive/archive_c_api.cpp');
}

function prepareThirdPartyHeaders(genDir, isWindows) {
  const zlibDir = join(genDir, 'zlib');
  const lzmaDir = join(genDir, 'lzma');
  mkdirSync(zlibDir, { recursive: true });
  mkdirSync(lzmaDir, { recursive: true });
  const zconf = readFileSync(resolve(repoRoot, 'third_party/zlib/zconf.h.cmakein'), 'utf8')
    .replace(/#cmakedefine\s+Z_PREFIX[^\r\n]*/gu, '/* #undef Z_PREFIX */')
    .replace(/#cmakedefine\s+Z_HAVE_UNISTD_H[^\r\n]*/gu, isWindows ? '/* #undef Z_HAVE_UNISTD_H */' : '#define Z_HAVE_UNISTD_H 1');
  writeFileSync(join(zlibDir, 'zconf.h'), zconf, 'utf8');
  writeFileSync(join(lzmaDir, 'config.h'), [
    '#ifndef OFSL_LZMA_CONFIG_H',
    '#define OFSL_LZMA_CONFIG_H',
    '#define HAVE_INTTYPES_H 1', '#define HAVE_STDINT_H 1', '#define HAVE_STDBOOL_H 1', '#define HAVE_LIMITS_H 1',
    '#define HAVE_VISIBILITY 0', '#define ASSUME_RAM 128',
    '#define HAVE_CHECK_CRC32 1', '#define HAVE_CHECK_CRC64 1', '#define HAVE_CHECK_SHA256 1',
    '#define HAVE_ENCODERS 1', '#define HAVE_ENCODER_LZMA1 1', '#define HAVE_ENCODER_LZMA2 1',
    '#define HAVE_ENCODER_DELTA 1', '#define HAVE_ENCODER_X86 1', '#define HAVE_ENCODER_ARM 1',
    '#define HAVE_ENCODER_ARMTHUMB 1', '#define HAVE_ENCODER_ARM64 1', '#define HAVE_ENCODER_POWERPC 1',
    '#define HAVE_ENCODER_IA64 1', '#define HAVE_ENCODER_SPARC 1', '#define HAVE_ENCODER_RISCV 1',
    '#define HAVE_DECODERS 1', '#define HAVE_DECODER_LZMA1 1', '#define HAVE_DECODER_LZMA2 1',
    '#define HAVE_DECODER_DELTA 1', '#define HAVE_DECODER_X86 1', '#define HAVE_DECODER_ARM 1',
    '#define HAVE_DECODER_ARMTHUMB 1', '#define HAVE_DECODER_ARM64 1', '#define HAVE_DECODER_POWERPC 1',
    '#define HAVE_DECODER_IA64 1', '#define HAVE_DECODER_SPARC 1', '#define HAVE_DECODER_RISCV 1',
    '#define HAVE_MF_HC3 1', '#define HAVE_MF_HC4 1', '#define HAVE_MF_BT2 1', '#define HAVE_MF_BT3 1',
    '#define HAVE_MF_BT4 1', '#define HAVE_LZIP_DECODER 1',
    '#if defined(__GNUC__) || defined(__clang__)',
    '#define HAVE___BUILTIN_BSWAPXX 1', '#define HAVE___BUILTIN_ASSUME_ALIGNED 1',
    '#endif',
    '#if defined(__x86_64__) || defined(_M_X64) || defined(__aarch64__) || defined(_M_ARM64)',
    '#define TUKLIB_FAST_UNALIGNED_ACCESS 1',
    '#endif',
    '#if defined(__unix__) && !defined(_WIN32)',
    '#define TUKLIB_PHYSMEM_SYSCONF 1',
    '#endif',
    '#endif',
    '',
  ].join('\n'), 'utf8');
  return { zlibDir, lzmaDir };
}

function runChecked(cmd, args, opts, label) {
  const res = runTestProcess(cmd, args, { encoding: 'utf8', ...opts });
  assert.equal(res.error, undefined, `${label} 执行异常：${res.error?.message}`);
  assert.equal(res.status, 0, `${label} 失败 (exit=${res.status})：\n${res.stdout ?? ''}\n${res.stderr ?? ''}`);
  return res;
}

function runSuiteWithPrebuiltLib(workDir) {
  const target = currentTarget();
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
  const archiveDir = resolve(layout.paths.libraries, 'native/archive');
  const driverCpp = resolve(repoRoot, 'tests/archive/native/archive_stream_native_suite.cpp');
  const runDir = join(workDir, 'run-prebuilt');
  mkdirSync(runDir, { recursive: true });
  const corpusDir = resolve(repoRoot, 'tests/fuzz/archive/corpus');

  if (process.platform === 'win32') {
    const importLib = resolve(archiveDir, 'ofsl_archive.lib');
    const dllPath = resolve(archiveDir, 'ofsl_archive.dll');
    assert.ok(existsSync(importLib) && existsSync(dllPath), `缺少已构建的 Windows archive 制品：${dllPath}`);
    copyFileSync(dllPath, join(runDir, 'ofsl_archive.dll'));
    const tools = resolveNativeTools();
    const toolchain = resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot });
    const exePath = join(runDir, 'archive_stream_native_suite.exe');
    runChecked(
      toolchain.compiler,
      [
        '/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', '/DNOMINMAX',
        `/I${resolve(repoRoot, 'cpp/c_api')}`,
        `/I${resolve(repoRoot, 'cpp/runtime')}`,
        driverCpp,
        `/Fo${join(runDir, 'suite.obj')}`,
        `/Fe${exePath}`,
        '/link', importLib,
      ],
      { cwd: repoRoot, env: toolchain.executionEnvironment, timeout: 120_000 },
      '编译 archive Native 套件（链接 ofsl_archive.lib）',
    );
    const run = runChecked(exePath, [join(runDir, 'fs-work'), corpusDir], { cwd: runDir, env: toolchain.executionEnvironment, timeout: 120_000 }, '执行 archive Native 套件');
    assert.ok(`${run.stdout}${run.stderr}`.includes('ARCHIVE_STREAM_NATIVE_SUITE_OK'), '缺少 ARCHIVE_STREAM_NATIVE_SUITE_OK 标记');
    return;
  }

  const soPath = resolve(archiveDir, 'libofsl_archive.so');
  if (existsSync(soPath)) {
    const exePath = join(runDir, 'archive_stream_native_suite');
    runChecked(
      'g++',
      [
        '-pipe', '-std=c++20', '-O2', '-pthread',
        '-I', resolve(repoRoot, 'cpp/c_api'),
        '-I', resolve(repoRoot, 'cpp/runtime'),
        driverCpp,
        soPath,
        `-Wl,-rpath,${archiveDir}`,
        '-o', exePath,
      ],
      { cwd: repoRoot, timeout: 120_000 },
      '编译 Linux archive Native 套件（链接 libofsl_archive.so）',
    );
    const run = runChecked(exePath, [join(runDir, 'fs-work'), corpusDir], { cwd: runDir, timeout: 120_000 }, '执行 Linux archive Native 套件');
    assert.ok(`${run.stdout}${run.stderr}`.includes('ARCHIVE_STREAM_NATIVE_SUITE_OK'), '缺少 ARCHIVE_STREAM_NATIVE_SUITE_OK 标记');
    return;
  }

  // Linux 尚无预建 .so 时，直接走源码编译运行验证。
  runSourceBuildAndSanitizer(workDir, false);
}

function runSourceBuildAndSanitizer(workDir, enableSanitizer) {
  const isWin = process.platform === 'win32';
  const sub = join(workDir, enableSanitizer ? 'asan' : 'linux-src');
  mkdirSync(sub, { recursive: true });
  const { zlibDir, lzmaDir } = prepareThirdPartyHeaders(join(sub, 'inc'), isWin);
  const archiveCapi = ensureArchiveCapi(sub);
  const zstdSources = collectZstdSources();
  const cppSources = [
    resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
    resolve(repoRoot, 'cpp/runtime/ofsn_context.cpp'),
    resolve(repoRoot, 'cpp/runtime/ofsn_debug.cpp'),
    resolve(repoRoot, 'cpp/core/archive/archive_core.cpp'),
    resolve(repoRoot, 'cpp/core/archive/archive_zip_codec.cpp'),
    resolve(repoRoot, 'cpp/core/archive/archive_zip_writer.cpp'),
    resolve(repoRoot, 'cpp/core/archive/archive_tar_codec.cpp'),
    resolve(repoRoot, 'cpp/core/archive/archive_tar_compression.cpp'),
    resolve(repoRoot, 'cpp/core/archive/archive_stream_core.cpp'),
    resolve(repoRoot, isWin ? 'cpp/core/archive/archive_disk_windows.cpp' : 'cpp/core/archive/archive_disk_posix.cpp'),
    archiveCapi,
    resolve(repoRoot, 'tests/archive/native/archive_stream_native_suite.cpp'),
  ];
  const cppIncludes = [
    repoRoot, zlibDir,
    resolve(repoRoot, 'third_party/zlib'),
    resolve(repoRoot, 'third_party/bzip2'),
    resolve(repoRoot, 'third_party/zstd/lib'),
    resolve(repoRoot, 'third_party/xz/src/liblzma/api'),
    resolve(repoRoot, 'cpp/c_api'),
    resolve(repoRoot, 'cpp/runtime'),
    resolve(repoRoot, 'cpp/core/ofstd'),
    resolve(repoRoot, 'cpp/core/archive'),
  ];
  const lzmaIncludes = [
    lzmaDir,
    resolve(repoRoot, 'third_party/xz/src/common'),
    resolve(repoRoot, 'third_party/xz/src/liblzma/api'),
    resolve(repoRoot, 'third_party/xz/src/liblzma/common'),
    resolve(repoRoot, 'third_party/xz/src/liblzma/check'),
    resolve(repoRoot, 'third_party/xz/src/liblzma/lz'),
    resolve(repoRoot, 'third_party/xz/src/liblzma/rangecoder'),
    resolve(repoRoot, 'third_party/xz/src/liblzma/lzma'),
    resolve(repoRoot, 'third_party/xz/src/liblzma/delta'),
    resolve(repoRoot, 'third_party/xz/src/liblzma/simple'),
  ];
  const corpusDir = resolve(repoRoot, 'tests/fuzz/archive/corpus');

  if (isWin) {
    const llvm = resolveClangClToolchain();
    assert.equal(llvm.asanAvailable, true, `缺少 Windows LLVM ASan 工具链：${llvm.missing.join(' / ')}`);
    const tools = resolveNativeTools();
    const vcEnv = captureVcvarsEnvironment({ vcvars: tools.vcvars, cwd: repoRoot, temporaryDirectory: sub });
    copyFileSync(llvm.asanDll, join(sub, basename(llvm.asanDll)));
    const objDir = join(sub, 'obj');
    mkdirSync(objDir, { recursive: true });
    const objs = [];
    const compileC = (list, prefix, defs, incs) => {
      for (const [idx, rel] of list.entries()) {
        const obj = join(objDir, `${prefix}-${idx}.obj`);
        runChecked(
          llvm.clangCl,
          ['/nologo', '/c', '/TC', '/O1', '/MD', '/W0', ...defs, ...incs.map((d) => `/I${d}`), resolve(repoRoot, rel), `/Fo${obj}`],
          { cwd: repoRoot, env: vcEnv, timeout: 120_000 },
          `clang-cl ${rel}`,
        );
        objs.push(obj);
      }
    };
    compileC(ZLIB_SOURCES, 'z', ['/D_CRT_SECURE_NO_WARNINGS'], [zlibDir, resolve(repoRoot, 'third_party/zlib')]);
    compileC(BZIP2_SOURCES, 'bz', ['/DBZ_NO_STDIO=1', '/D_CRT_SECURE_NO_DEPRECATE'], [resolve(repoRoot, 'third_party/bzip2')]);
    compileC(
      zstdSources,
      'zs',
      ['/DZSTD_DISABLE_ASM=1', '/DXXH_NAMESPACE=ZSTD_', '/DZSTD_HEAPMODE=0', '/DZSTDLIB_VISIBLE=', '/DZSTDERRORLIB_VISIBLE=', '/DZDICTLIB_VISIBLE='],
      [resolve(repoRoot, 'third_party/zstd/lib'), resolve(repoRoot, 'third_party/zstd/lib/common')],
    );
    compileC(LZMA_SOURCES, 'xz', ['/DHAVE_CONFIG_H=1', '/DTUKLIB_SYMBOL_PREFIX=lzma_', '/DLZMA_API_STATIC=1', '/D_CRT_SECURE_NO_DEPRECATE'], lzmaIncludes);

    const exePath = join(sub, 'win_asan_archive_suite.exe');
    runChecked(
      llvm.clangCl,
      [
        '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/MD', '/O1', '/Zi', '/DNOMINMAX',
        '-fsanitize=address,undefined', '-fno-sanitize-recover=all', '/D_DISABLE_STL_ANNOTATION',
        '/DBZ_NO_STDIO=1', '/DLZMA_API_STATIC=1', '/DZSTDLIB_VISIBLE=', '/DZSTDERRORLIB_VISIBLE=', '/DZDICTLIB_VISIBLE=',
        ...cppIncludes.map((d) => `/I${d}`),
        ...cppSources,
        ...objs,
        `/Fo${objDir}\\`,
        `/Fd${join(sub, 'win_asan_archive.pdb')}`,
        `/Fe${exePath}`,
        '/link', `/wholearchive:${llvm.asanThunk}`, llvm.asanLib, 'advapi32.lib', 'bcrypt.lib', 'kernel32.lib',
      ],
      { cwd: repoRoot, env: vcEnv, timeout: 300_000 },
      'Windows clang-cl ASan+UBSan 编译 archive 套件',
    );
    const run = runChecked(
      exePath,
      [join(sub, 'fs-work'), corpusDir],
      {
        cwd: sub,
        env: { ...vcEnv, ASAN_OPTIONS: 'halt_on_error=1', UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1' },
        timeout: 180_000,
      },
      'Windows ASan+UBSan 运行 archive 套件',
    );
    const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
    for (const marker of SANITIZER_MARKERS) assert.equal(marker.test(out), false, `ASan+UBSan 检出问题：\n${out}`);
    assert.ok(out.includes('ARCHIVE_STREAM_NATIVE_SUITE_OK'), `缺少通过标记：\n${out}`);
    return;
  }

  const sanFlags = enableSanitizer ? ['-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-g'] : [];
  const objDir = join(sub, 'obj-linux');
  mkdirSync(objDir, { recursive: true });
  const objs = [];
  const compileLinuxC = (list, prefix, stdFlag, defs, incs) => {
    for (const [idx, rel] of list.entries()) {
      const obj = join(objDir, `${prefix}-${idx}.o`);
      runChecked(
        'gcc',
        ['-pipe', stdFlag, '-O1', '-w', ...defs, ...incs.flatMap((d) => ['-I', d]), '-c', resolve(repoRoot, rel), '-o', obj],
        { cwd: repoRoot, timeout: 120_000 },
        `gcc ${rel}`,
      );
      objs.push(obj);
    }
  };
  compileLinuxC(ZLIB_SOURCES, 'z', '-std=gnu11', [], [zlibDir, resolve(repoRoot, 'third_party/zlib')]);
  compileLinuxC(BZIP2_SOURCES, 'bz', '-std=gnu99', ['-DBZ_NO_STDIO=1'], [resolve(repoRoot, 'third_party/bzip2')]);
  compileLinuxC(
    zstdSources,
    'zs',
    '-std=gnu99',
    ['-DZSTD_DISABLE_ASM=1', '-DXXH_NAMESPACE=ZSTD_', '-DZSTDLIB_VISIBLE=', '-DZSTDERRORLIB_VISIBLE=', '-DZDICTLIB_VISIBLE='],
    [resolve(repoRoot, 'third_party/zstd/lib'), resolve(repoRoot, 'third_party/zstd/lib/common')],
  );
  compileLinuxC(LZMA_SOURCES, 'xz', '-std=gnu11', ['-DHAVE_CONFIG_H=1', '-DTUKLIB_SYMBOL_PREFIX=lzma_', '-DLZMA_API_STATIC=1'], lzmaIncludes);

  const exePath = join(sub, enableSanitizer ? 'linux_asan_archive_suite' : 'linux_archive_suite');
  runChecked(
    'g++',
    [
      '-pipe', '-std=c++20', '-fexceptions', '-pthread', '-O1', ...sanFlags,
      '-DBZ_NO_STDIO=1', '-DLZMA_API_STATIC=1', '-DZSTDLIB_VISIBLE=', '-DZSTDERRORLIB_VISIBLE=', '-DZDICTLIB_VISIBLE=',
      ...cppIncludes.flatMap((d) => ['-I', d]),
      ...cppSources,
      ...objs,
      '-o', exePath,
    ],
    { cwd: repoRoot, timeout: 600_000 },
    `Linux g++ 编译 archive 套件(san=${enableSanitizer})`,
  );
  const run = runChecked(
    exePath,
    [join(sub, 'fs-work'), corpusDir],
    {
      cwd: sub,
      env: enableSanitizer ? { ...process.env, ASAN_OPTIONS: 'halt_on_error=1', UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1' } : process.env,
      timeout: 180_000,
    },
    `Linux 运行 archive 套件(san=${enableSanitizer})`,
  );
  const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  if (enableSanitizer) {
    for (const marker of SANITIZER_MARKERS) assert.equal(marker.test(out), false, `Linux ASan+UBSan 检出问题：\n${out}`);
  }
  assert.ok(out.includes('ARCHIVE_STREAM_NATIVE_SUITE_OK'), `缺少通过标记：\n${out}`);
}

test('用例 1：archive 6 格式内存/落盘往返、安全负测、背压与 1200 并发流 Native 实机验收', {
  skip: currentTarget() === null,
  timeout: 360_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['archive-stream-acceptance'], 'native');
  writeFileSync(join(workDir, 'README.md'), '归属：archiveNativeAndStreamAcceptance.test.mjs；用途：归档实机测试；结束后自动清理。\n', 'utf8');
  try {
    runSuiteWithPrebuiltLib(workDir);
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});

test('用例 2：Windows(clang-cl) / Linux(g++ -pipe) ASan+UBSan 零报告验收 archive 与流式并发', {
  skip: currentTarget() === null,
  timeout: 900_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['archive-stream-acceptance'], 'asan-ubsan');
  writeFileSync(join(workDir, 'README.md'), '归属：archiveNativeAndStreamAcceptance.test.mjs；用途：ASan+UBSan 归档测试；结束后自动清理。\n', 'utf8');
  try {
    runSourceBuildAndSanitizer(workDir, true);
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});
