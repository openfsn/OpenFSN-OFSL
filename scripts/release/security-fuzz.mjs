#!/usr/bin/env node
// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave2-six-platform-acceptance
// 通用双轨（Native + WASM）安全语料 Fuzz Runner：覆盖 v2.20 8 项 + v2.21 smbios/edid/tpm
// + v2.22 archive/fmt + v2.23 xml/html/toml/cbor/msgpack/intl + v2.24 clipboard_html/deeplink 共 21 个解析器。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGenerator } from '../generator/generate-from-idl.mjs';
import { resolveOfslOutputLayout } from '../lib/ofsl-output-layout.mjs';
import { resolveNativeTools } from '../native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../native/run-with-vcvars.mjs';
import { WASM_BUILD_COMMAND_TIMEOUT_MS } from '../wasm/wasm-build-timeout.mjs';
import { resolveEmscriptenToolchain } from './lib/emsdk-toolchain.mjs';
import { resolveClangClToolchain } from './lib/llvm-toolchain.mjs';
import { repoRoot } from './lib/release-utils.mjs';

const MIB = 1024 * 1024;

export const SECURITY_FUZZ_PARSERS = Object.freeze([
  'json',
  'uri',
  'regexp',
  'compression',
  'http',
  'quic',
  'x509',
  'sql',
  'smbios',
  'edid',
  'tpm',
  'archive',
  'fmt',
  'xml',
  'html',
  'toml',
  'cbor',
  'msgpack',
  'intl',
  'clipboard_html',
  'deeplink',
]);

// 按 Spec0004 §4.0 分档定义单次输入最小字节预算（clipboard_html >= 4 MiB，deeplink >= 64 KiB）。
export const SECURITY_FUZZ_MIN_BYTES_BY_PARSER = Object.freeze({
  json: 16 * MIB,
  uri: 16 * MIB,
  regexp: 16 * MIB,
  compression: 20 * MIB,
  http: 16 * MIB,
  quic: 16 * MIB,
  x509: 16 * MIB,
  sql: 16 * MIB,
  smbios: 1 * MIB,
  edid: 1 * MIB,
  tpm: 4096,
  archive: 16 * MIB,
  fmt: 65536,
  xml: 16 * MIB,
  html: 16 * MIB,
  toml: 16 * MIB,
  cbor: 16 * MIB,
  msgpack: 16 * MIB,
  intl: 16 * MIB,
  clipboard_html: 4 * MIB,
  deeplink: 65536,
});

const FUZZ_DRIVER_CPP = 'tests/fuzz/security_fuzz_driver.cpp';

const C_SOURCES = Object.freeze([
  'third_party/libregexp/libunicode.c',
  'third_party/libregexp/libregexp.c',
  'third_party/zlib/adler32.c',
  'third_party/zlib/compress.c',
  'third_party/zlib/crc32.c',
  'third_party/zlib/deflate.c',
  'third_party/zlib/infback.c',
  'third_party/zlib/inffast.c',
  'third_party/zlib/inflate.c',
  'third_party/zlib/inftrees.c',
  'third_party/zlib/trees.c',
  'third_party/zlib/uncompr.c',
  'third_party/zlib/zutil.c',
  'third_party/llhttp/src/llhttp.c',
  'third_party/llhttp/src/api.c',
  'third_party/llhttp/src/http.c',
  'third_party/ngtcp2/lib/ngtcp2_pkt.c',
  'third_party/ngtcp2/lib/ngtcp2_conv.c',
  'third_party/ngtcp2/lib/ngtcp2_str.c',
  'third_party/ngtcp2/lib/ngtcp2_buf.c',
  'third_party/ngtcp2/lib/ngtcp2_err.c',
  'third_party/ngtcp2/lib/ngtcp2_mem.c',
  'third_party/ngtcp2/lib/ngtcp2_vec.c',
  'third_party/ngtcp2/lib/ngtcp2_range.c',
  'third_party/ngtcp2/lib/ngtcp2_cid.c',
  'third_party/ngtcp2/lib/ngtcp2_version.c',
  'third_party/ngtcp2/lib/ngtcp2_path.c',
  'third_party/ngtcp2/lib/ngtcp2_addr.c',
  'third_party/ngtcp2/lib/ngtcp2_unreachable.c',
  'third_party/sqlite3/sqlite3.c',
]);

const BZIP2_C_SOURCES = Object.freeze([
  'third_party/bzip2/blocksort.c',
  'third_party/bzip2/huffman.c',
  'third_party/bzip2/crctable.c',
  'third_party/bzip2/randtable.c',
  'third_party/bzip2/compress.c',
  'third_party/bzip2/decompress.c',
  'third_party/bzip2/bzlib.c',
  'cpp/runtime/ofsl_bzip2_error_bridge.c',
]);

const LZMA_C_SOURCES = Object.freeze([
  'third_party/xz/src/common/tuklib_physmem.c',
  'third_party/xz/src/liblzma/check/check.c',
  'third_party/xz/src/liblzma/check/crc32_fast.c',
  'third_party/xz/src/liblzma/check/crc32_table.c',
  'third_party/xz/src/liblzma/check/crc64_fast.c',
  'third_party/xz/src/liblzma/check/crc64_table.c',
  'third_party/xz/src/liblzma/check/sha256.c',
  'third_party/xz/src/liblzma/common/alone_decoder.c',
  'third_party/xz/src/liblzma/common/alone_encoder.c',
  'third_party/xz/src/liblzma/common/auto_decoder.c',
  'third_party/xz/src/liblzma/common/block_buffer_decoder.c',
  'third_party/xz/src/liblzma/common/block_buffer_encoder.c',
  'third_party/xz/src/liblzma/common/block_decoder.c',
  'third_party/xz/src/liblzma/common/block_encoder.c',
  'third_party/xz/src/liblzma/common/block_header_decoder.c',
  'third_party/xz/src/liblzma/common/block_header_encoder.c',
  'third_party/xz/src/liblzma/common/block_util.c',
  'third_party/xz/src/liblzma/common/common.c',
  'third_party/xz/src/liblzma/common/easy_buffer_encoder.c',
  'third_party/xz/src/liblzma/common/easy_decoder_memusage.c',
  'third_party/xz/src/liblzma/common/easy_encoder.c',
  'third_party/xz/src/liblzma/common/easy_encoder_memusage.c',
  'third_party/xz/src/liblzma/common/easy_preset.c',
  'third_party/xz/src/liblzma/common/file_info.c',
  'third_party/xz/src/liblzma/common/filter_buffer_decoder.c',
  'third_party/xz/src/liblzma/common/filter_buffer_encoder.c',
  'third_party/xz/src/liblzma/common/filter_common.c',
  'third_party/xz/src/liblzma/common/filter_decoder.c',
  'third_party/xz/src/liblzma/common/filter_encoder.c',
  'third_party/xz/src/liblzma/common/filter_flags_decoder.c',
  'third_party/xz/src/liblzma/common/filter_flags_encoder.c',
  'third_party/xz/src/liblzma/common/hardware_physmem.c',
  'third_party/xz/src/liblzma/common/index.c',
  'third_party/xz/src/liblzma/common/index_decoder.c',
  'third_party/xz/src/liblzma/common/index_encoder.c',
  'third_party/xz/src/liblzma/common/index_hash.c',
  'third_party/xz/src/liblzma/common/lzip_decoder.c',
  'third_party/xz/src/liblzma/common/microlzma_decoder.c',
  'third_party/xz/src/liblzma/common/microlzma_encoder.c',
  'third_party/xz/src/liblzma/common/stream_buffer_decoder.c',
  'third_party/xz/src/liblzma/common/stream_buffer_encoder.c',
  'third_party/xz/src/liblzma/common/stream_decoder.c',
  'third_party/xz/src/liblzma/common/stream_encoder.c',
  'third_party/xz/src/liblzma/common/stream_flags_common.c',
  'third_party/xz/src/liblzma/common/stream_flags_decoder.c',
  'third_party/xz/src/liblzma/common/stream_flags_encoder.c',
  'third_party/xz/src/liblzma/common/string_conversion.c',
  'third_party/xz/src/liblzma/common/vli_decoder.c',
  'third_party/xz/src/liblzma/common/vli_encoder.c',
  'third_party/xz/src/liblzma/common/vli_size.c',
  'third_party/xz/src/liblzma/delta/delta_common.c',
  'third_party/xz/src/liblzma/delta/delta_decoder.c',
  'third_party/xz/src/liblzma/delta/delta_encoder.c',
  'third_party/xz/src/liblzma/lz/lz_decoder.c',
  'third_party/xz/src/liblzma/lz/lz_encoder.c',
  'third_party/xz/src/liblzma/lz/lz_encoder_mf.c',
  'third_party/xz/src/liblzma/lzma/fastpos_table.c',
  'third_party/xz/src/liblzma/lzma/lzma_decoder.c',
  'third_party/xz/src/liblzma/lzma/lzma_encoder.c',
  'third_party/xz/src/liblzma/lzma/lzma_encoder_optimum_fast.c',
  'third_party/xz/src/liblzma/lzma/lzma_encoder_optimum_normal.c',
  'third_party/xz/src/liblzma/lzma/lzma_encoder_presets.c',
  'third_party/xz/src/liblzma/lzma/lzma2_decoder.c',
  'third_party/xz/src/liblzma/lzma/lzma2_encoder.c',
  'third_party/xz/src/liblzma/rangecoder/price_table.c',
  'third_party/xz/src/liblzma/simple/arm.c',
  'third_party/xz/src/liblzma/simple/arm64.c',
  'third_party/xz/src/liblzma/simple/armthumb.c',
  'third_party/xz/src/liblzma/simple/ia64.c',
  'third_party/xz/src/liblzma/simple/powerpc.c',
  'third_party/xz/src/liblzma/simple/riscv.c',
  'third_party/xz/src/liblzma/simple/simple_coder.c',
  'third_party/xz/src/liblzma/simple/simple_decoder.c',
  'third_party/xz/src/liblzma/simple/simple_encoder.c',
  'third_party/xz/src/liblzma/simple/sparc.c',
  'third_party/xz/src/liblzma/simple/x86.c',
]);

function collectZstdCSources() {
  const dirs = ['common', 'compress', 'decompress'];
  const out = [];
  for (const sub of dirs) {
    const absDir = resolve(repoRoot, 'third_party/zstd/lib', sub);
    const files = readdirSync(absDir).filter((name) => name.endsWith('.c')).sort();
    for (const file of files) {
      out.push(`third_party/zstd/lib/${sub}/${file}`);
    }
  }
  return out;
}

const CCTZ_CPP_SOURCES = Object.freeze([
  'third_party/cctz/src/civil_time_detail.cc',
  'third_party/cctz/src/time_zone_fixed.cc',
  'third_party/cctz/src/time_zone_format.cc',
  'third_party/cctz/src/time_zone_if.cc',
  'third_party/cctz/src/time_zone_impl.cc',
  'third_party/cctz/src/time_zone_info.cc',
  'third_party/cctz/src/time_zone_libc.cc',
  'third_party/cctz/src/time_zone_lookup.cc',
  'third_party/cctz/src/time_zone_posix.cc',
  'third_party/iana-tzdata/ofsl_embedded_tzdata.cpp',
]);

// 动态收集格式解析器全家桶、Layer 0 共享净化器与 Intl 全部 C++ Core 源文件（与 CMake ofsl_collect_module_core_sources 保持同源）。
const FORMAT_AND_INTL_CORE_DIRS = Object.freeze([
  'cpp/core/html_sanitizer',
  'cpp/core/format_xml',
  'cpp/core/format_html',
  'cpp/core/format_toml_ini',
  'cpp/core/format_cbor',
  'cpp/core/format_msgpack',
  'cpp/core/intl',
]);

function collectFormatAndIntlCppSources() {
  const out = [];
  for (const relDir of FORMAT_AND_INTL_CORE_DIRS) {
    const absDir = resolve(repoRoot, relDir);
    if (!existsSync(absDir)) continue;
    const files = readdirSync(absDir)
      .filter((name) => name.endsWith('.cpp') && !name.endsWith('_generated_core_anchor.cpp'))
      .sort();
    for (const file of files) {
      out.push(`${relDir}/${file}`);
    }
  }
  return out;
}

const CPP_SOURCES = Object.freeze([
  'cpp/runtime/ofsn_runtime.cpp',
  'cpp/runtime/ofsn_context.cpp',
  'cpp/runtime/ofsn_debug.cpp',
  'cpp/runtime/ofsn_cancel_id_registry.cpp',
  'cpp/core/json/json_core.cpp',
  'cpp/core/uri/uri_core.cpp',
  'cpp/core/compression/compression_core.cpp',
  'cpp/core/archive/archive_core.cpp',
  'cpp/core/archive/archive_zip_codec.cpp',
  'cpp/core/archive/archive_zip_writer.cpp',
  'cpp/core/archive/archive_tar_codec.cpp',
  'cpp/core/archive/archive_tar_compression.cpp',
  'cpp/core/text_utils/text_utils_format_core.cpp',
  'cpp/core/text_utils/text_utils_diff_semver_args_core.cpp',
  'cpp/core/text_utils/text_utils_args_core.cpp',
  'cpp/core/text_utils/text_utils_generated_core_anchor.cpp',
  'cpp/core/app_deeplink/app_deeplink_core.cpp',
  'cpp/pal/app_deeplink/wasm/app_deeplink_wasm.cpp',
  'cpp/pal/hardware/hardware_identity_l0.cpp',
  'cpp/pal/hardware/hardware_smbios_edid_tpm.cpp',
  ...CCTZ_CPP_SOURCES,
  FUZZ_DRIVER_CPP,
]);

function ensureTextUtilsCapiSource(workDir, outputTarget) {
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget });
  const existing = resolve(layout.paths.generated, 'cpp/text_utils/text_utils_c_api.cpp');
  if (existsSync(existing)) return existing;
  const genOutRoot = join(workDir, `gen-tu-${outputTarget}`);
  const genRoot = join(genOutRoot, 'gen');
  const res = runGenerator({
    moduleName: 'text_utils',
    outputRoot: genOutRoot,
    generatedRoot: genRoot,
    outputTarget,
  });
  assert.deepEqual(res.failures, [], `text_utils C API 胶水生成失败：${res.failures.join('; ')}`);
  return resolve(genRoot, 'cpp/text_utils/text_utils_c_api.cpp');
}

export function loadSecurityFuzzManifest(parser, root = repoRoot) {
  if (!SECURITY_FUZZ_PARSERS.includes(parser)) {
    throw new Error(`未知安全 fuzz parser：${parser}`);
  }
  const manifestPath = resolve(root, 'tests/fuzz', parser, 'manifest.json');
  assert.ok(existsSync(manifestPath), `缺少 fuzz manifest：${manifestPath}`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const minInputBytes = SECURITY_FUZZ_MIN_BYTES_BY_PARSER[parser];
  const minSyntheticBytes = parser === 'compression' ? 16 * MIB : minInputBytes;
  assert.equal(manifest.version, 'ofsl.security.fuzz.v1', `${parser}: manifest.version 必须为 ofsl.security.fuzz.v1`);
  assert.equal(manifest.parser, parser, `${parser}: manifest.parser 不匹配`);
  assert.ok(
    Number.isSafeInteger(manifest.maxInputBytes) && manifest.maxInputBytes >= minInputBytes,
    `${parser}: maxInputBytes 必须 >= ${minInputBytes} B`,
  );
  assert.ok(
    Number.isSafeInteger(manifest.syntheticOversizeBytes) && manifest.syntheticOversizeBytes >= minSyntheticBytes,
    `${parser}: syntheticOversizeBytes 必须 >= ${minSyntheticBytes} B`,
  );
  assert.match(String(manifest.seed), /^\d+$/u, `${parser}: seed 必须是数字`);
  assert.ok(Number.isSafeInteger(manifest.iterationBudget) && manifest.iterationBudget > 0, `${parser}: iterationBudget 必须为正整数`);
  assert.ok(Array.isArray(manifest.corpus) && manifest.corpus.length > 0, `${parser}: corpus 必须非空`);
  for (const rel of manifest.corpus) {
    const abs = resolve(root, 'tests/fuzz', parser, rel);
    assert.ok(existsSync(abs), `${parser}: 缺少语料文件 ${rel}`);
  }
  return manifest;
}

function generateHeaderAdapters(genDir, isWindows) {
  const zlibDir = join(genDir, 'zlib');
  const ngtcp2Root = join(genDir, 'ngtcp2');
  const ngtcp2Inc = join(ngtcp2Root, 'ngtcp2');
  const lzmaDir = join(genDir, 'lzma');
  mkdirSync(zlibDir, { recursive: true });
  mkdirSync(ngtcp2Inc, { recursive: true });
  mkdirSync(lzmaDir, { recursive: true });

  const zconfIn = readFileSync(resolve(repoRoot, 'third_party/zlib/zconf.h.cmakein'), 'utf8')
    .replace(/#cmakedefine\s+Z_PREFIX[^\r\n]*/gu, '/* #undef Z_PREFIX */')
    .replace(/#cmakedefine\s+Z_HAVE_UNISTD_H[^\r\n]*/gu, isWindows ? '/* #undef Z_HAVE_UNISTD_H */' : '#define Z_HAVE_UNISTD_H 1');
  writeFileSync(join(zlibDir, 'zconf.h'), zconfIn, 'utf8');

  const verIn = readFileSync(resolve(repoRoot, 'third_party/ngtcp2/lib/includes/ngtcp2/version.h.in'), 'utf8')
    .replaceAll('@PACKAGE_VERSION@', '1.9.1')
    .replaceAll('@PACKAGE_VERSION_NUM@', '0x010901');
  writeFileSync(join(ngtcp2Inc, 'version.h'), verIn, 'utf8');

  const ngConfig = isWindows
    ? [
      '#include <stddef.h>',
      'typedef ptrdiff_t ssize_t;',
      '#define HAVE_DECL_BE64TOH 0',
      '#define HAVE_DECL_BSWAP_64 0',
      '',
    ].join('\n')
    : [
      '#define HAVE_ARPA_INET_H 1',
      '#define HAVE_NETINET_IN_H 1',
      '#define HAVE_UNISTD_H 1',
      '#define HAVE_ENDIAN_H 1',
      '#define HAVE_DECL_BE64TOH 1',
      '#define HAVE_DECL_BSWAP_64 0',
      '',
    ].join('\n');
  writeFileSync(join(ngtcp2Root, 'config.h'), ngConfig, 'utf8');

  const lzmaConfig = [
    '#ifndef OFSL_LZMA_CONFIG_H',
    '#define OFSL_LZMA_CONFIG_H',
    '#define HAVE_INTTYPES_H 1',
    '#define HAVE_STDINT_H 1',
    '#define HAVE_STDBOOL_H 1',
    '#define HAVE_LIMITS_H 1',
    '#define HAVE_VISIBILITY 0',
    '#define ASSUME_RAM 128',
    '#define HAVE_CHECK_CRC32 1',
    '#define HAVE_CHECK_CRC64 1',
    '#define HAVE_CHECK_SHA256 1',
    '#define HAVE_ENCODERS 1',
    '#define HAVE_ENCODER_LZMA1 1',
    '#define HAVE_ENCODER_LZMA2 1',
    '#define HAVE_ENCODER_DELTA 1',
    '#define HAVE_ENCODER_X86 1',
    '#define HAVE_ENCODER_ARM 1',
    '#define HAVE_ENCODER_ARMTHUMB 1',
    '#define HAVE_ENCODER_ARM64 1',
    '#define HAVE_ENCODER_POWERPC 1',
    '#define HAVE_ENCODER_IA64 1',
    '#define HAVE_ENCODER_SPARC 1',
    '#define HAVE_ENCODER_RISCV 1',
    '#define HAVE_DECODERS 1',
    '#define HAVE_DECODER_LZMA1 1',
    '#define HAVE_DECODER_LZMA2 1',
    '#define HAVE_DECODER_DELTA 1',
    '#define HAVE_DECODER_X86 1',
    '#define HAVE_DECODER_ARM 1',
    '#define HAVE_DECODER_ARMTHUMB 1',
    '#define HAVE_DECODER_ARM64 1',
    '#define HAVE_DECODER_POWERPC 1',
    '#define HAVE_DECODER_IA64 1',
    '#define HAVE_DECODER_SPARC 1',
    '#define HAVE_DECODER_RISCV 1',
    '#define HAVE_MF_HC3 1',
    '#define HAVE_MF_HC4 1',
    '#define HAVE_MF_BT2 1',
    '#define HAVE_MF_BT3 1',
    '#define HAVE_MF_BT4 1',
    '#define HAVE_LZIP_DECODER 1',
    '#if defined(__GNUC__) || defined(__clang__)',
    '#  define HAVE___BUILTIN_BSWAPXX 1',
    '#  define HAVE___BUILTIN_ASSUME_ALIGNED 1',
    '#endif',
    '#if defined(__x86_64__) || defined(_M_X64) || defined(__i386__) || defined(_M_IX86) || defined(__aarch64__) || defined(_M_ARM64)',
    '#  define TUKLIB_FAST_UNALIGNED_ACCESS 1',
    '#endif',
    '#if defined(__unix__) && !defined(_WIN32) && !defined(__EMSCRIPTEN__)',
    '#  define TUKLIB_PHYSMEM_SYSCONF 1',
    '#endif',
    '#endif',
    '',
  ].join('\n');
  writeFileSync(join(lzmaDir, 'config.h'), lzmaConfig, 'utf8');

  return {
    commonIncludes: [
      zlibDir,
      'third_party/zlib',
      'third_party/bzip2',
      'third_party/zstd/lib',
      'third_party/xz/src/liblzma/api',
      'third_party/libregexp',
      'third_party/llhttp/include',
      ngtcp2Root,
      ngtcp2Inc,
      'third_party/ngtcp2/lib',
      'third_party/ngtcp2/lib/includes',
      'third_party/sqlite3',
      'third_party/soci/3rdparty/fmt/include',
      'third_party/cctz/include',
      'third_party/cctz/src',
      'third_party/iana-tzdata',
      'cpp/runtime',
      'cpp/c_api',
      'cpp/core/ofstd',
      'cpp/core/json',
      'cpp/core/uri',
      'cpp/core/compression',
      'cpp/core/archive',
      'cpp/core/text_utils',
      'cpp/core/html_sanitizer',
      'cpp/core/format_xml',
      'cpp/core/format_html',
      'cpp/core/format_toml_ini',
      'cpp/core/format_cbor',
      'cpp/core/format_msgpack',
      'cpp/core/intl',
      'cpp/core/app_deeplink',
      'cpp/pal/app_deeplink',
      'cpp/pal/hardware',
    ],
    zstdIncludes: ['third_party/zstd/lib', 'third_party/zstd/lib/common'],
    bzip2Includes: ['third_party/bzip2'],
    lzmaIncludes: [
      lzmaDir,
      'third_party/xz/src/common',
      'third_party/xz/src/liblzma/api',
      'third_party/xz/src/liblzma/common',
      'third_party/xz/src/liblzma/check',
      'third_party/xz/src/liblzma/lz',
      'third_party/xz/src/liblzma/rangecoder',
      'third_party/xz/src/liblzma/lzma',
      'third_party/xz/src/liblzma/delta',
      'third_party/xz/src/liblzma/simple',
    ],
  };
}

function runSubprocessChecked(command, args, options, label) {
  const res = spawnSync(command, args, { ...options, encoding: 'utf8', shell: false });
  if (res.error || res.status !== 0) {
    const tail = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim().split(/\r?\n/u).slice(-12).join(' | ');
    throw new Error(`${label} 失败 (exit=${res.status}, err=${res.error?.message ?? 'none'}): ${tail}`);
  }
  return res;
}

function buildNativeFuzzBinary(workDir, adapterIncludes, textUtilsCapiPath) {
  mkdirSync(workDir, { recursive: true });
  const zstdSources = collectZstdCSources();
  const cppSources = [...CPP_SOURCES, ...collectFormatAndIntlCppSources(), textUtilsCapiPath];
  if (process.platform !== 'win32') {
    const exePath = join(workDir, 'security_fuzz_native');
    const objPaths = [];
    const incArgs = adapterIncludes.commonIncludes.map((dir) => `-I${resolve(repoRoot, dir)}`);
    const bzipInc = adapterIncludes.bzip2Includes.map((dir) => `-I${resolve(repoRoot, dir)}`);
    const zstdInc = adapterIncludes.zstdIncludes.map((dir) => `-I${resolve(repoRoot, dir)}`);
    const lzmaInc = adapterIncludes.lzmaIncludes.map((dir) => `-I${resolve(repoRoot, dir)}`);
    for (const [idx, src] of C_SOURCES.entries()) {
      const obj = join(workDir, `c-${idx}.o`);
      runSubprocessChecked('cc', ['-std=gnu11', '-D_GNU_SOURCE', '-O1', '-w', '-DNGTCP2_STATICLIB', '-DHAVE_CONFIG_H', '-DSQLITE_THREADSAFE=0', '-DSQLITE_OMIT_LOAD_EXTENSION=1', ...incArgs, '-c', resolve(repoRoot, src), '-o', obj], { cwd: repoRoot }, `cc ${src}`);
      objPaths.push(obj);
    }
    for (const [idx, src] of BZIP2_C_SOURCES.entries()) {
      const obj = join(workDir, `bz-${idx}.o`);
      runSubprocessChecked('cc', ['-std=gnu99', '-O1', '-w', '-DBZ_NO_STDIO=1', ...bzipInc, '-c', resolve(repoRoot, src), '-o', obj], { cwd: repoRoot }, `cc ${src}`);
      objPaths.push(obj);
    }
    for (const [idx, src] of zstdSources.entries()) {
      const obj = join(workDir, `zstd-${idx}.o`);
      runSubprocessChecked('cc', ['-std=gnu99', '-O1', '-w', '-DZSTD_DISABLE_ASM=1', '-DXXH_NAMESPACE=ZSTD_', '-DZSTDLIB_VISIBLE=', '-DZSTDERRORLIB_VISIBLE=', '-DZDICTLIB_VISIBLE=', ...zstdInc, '-c', resolve(repoRoot, src), '-o', obj], { cwd: repoRoot }, `cc ${src}`);
      objPaths.push(obj);
    }
    for (const [idx, src] of LZMA_C_SOURCES.entries()) {
      const obj = join(workDir, `lzma-${idx}.o`);
      runSubprocessChecked('cc', ['-std=gnu11', '-O1', '-w', '-DHAVE_CONFIG_H=1', '-DTUKLIB_SYMBOL_PREFIX=lzma_', '-DLZMA_API_STATIC=1', ...lzmaInc, '-c', resolve(repoRoot, src), '-o', obj], { cwd: repoRoot }, `cc ${src}`);
      objPaths.push(obj);
    }
    for (const [idx, src] of cppSources.entries()) {
      const obj = join(workDir, `cpp-${idx}.o`);
      runSubprocessChecked('c++', ['-std=c++20', '-O1', '-fexceptions', '-DFMT_HEADER_ONLY=1', '-DBZ_NO_STDIO=1', '-DLZMA_API_STATIC=1', '-DZSTDLIB_VISIBLE=', '-DZSTDERRORLIB_VISIBLE=', '-DZDICTLIB_VISIBLE=', ...incArgs, '-c', resolve(repoRoot, src), '-o', obj], { cwd: repoRoot }, `c++ ${src}`);
      objPaths.push(obj);
    }
    runSubprocessChecked('c++', [...objPaths, '-o', exePath], { cwd: repoRoot }, 'link native fuzz');
    return { exePath, env: process.env };
  }

  const llvm = resolveClangClToolchain();
  if (!llvm.clangCl || !llvm.lldLink) {
    throw new Error(`Windows Native Fuzz 缺少 LLVM 工具链（${llvm.missing.join(' / ')}）`);
  }
  const { clangCl, lldLink } = llvm;
  const tools = resolveNativeTools();
  const vcEnv = captureVcvarsEnvironment({ vcvars: tools.vcvars, cwd: repoRoot });
  const incArgs = adapterIncludes.commonIncludes.map((dir) => `/I${resolve(repoRoot, dir)}`);
  const bzipInc = adapterIncludes.bzip2Includes.map((dir) => `/I${resolve(repoRoot, dir)}`);
  const zstdInc = adapterIncludes.zstdIncludes.map((dir) => `/I${resolve(repoRoot, dir)}`);
  const lzmaInc = adapterIncludes.lzmaIncludes.map((dir) => `/I${resolve(repoRoot, dir)}`);
  const objPaths = [];
  for (const [idx, src] of C_SOURCES.entries()) {
    const obj = join(workDir, `c-${idx}.obj`);
    runSubprocessChecked(clangCl, [
      '/nologo', '/c', '/TC', '/O1', '/MT', '/W0',
      '/DNGTCP2_STATICLIB', '/DHAVE_CONFIG_H', '/DSQLITE_THREADSAFE=0', '/DSQLITE_OMIT_LOAD_EXTENSION=1',
      '/D_CRT_SECURE_NO_WARNINGS', '/D_CRT_NONSTDC_NO_DEPRECATE',
      ...incArgs, resolve(repoRoot, src), `/Fo${obj}`,
    ], { cwd: repoRoot, env: vcEnv }, `clang-cl C ${src}`);
    objPaths.push(obj);
  }
  for (const [idx, src] of BZIP2_C_SOURCES.entries()) {
    const obj = join(workDir, `bz-${idx}.obj`);
    runSubprocessChecked(clangCl, [
      '/nologo', '/c', '/TC', '/O1', '/MT', '/W0',
      '/DBZ_NO_STDIO=1', '/D_CRT_SECURE_NO_DEPRECATE', '/D_CRT_NONSTDC_NO_DEPRECATE',
      ...bzipInc, resolve(repoRoot, src), `/Fo${obj}`,
    ], { cwd: repoRoot, env: vcEnv }, `clang-cl bzip2 ${src}`);
    objPaths.push(obj);
  }
  for (const [idx, src] of zstdSources.entries()) {
    const obj = join(workDir, `zstd-${idx}.obj`);
    runSubprocessChecked(clangCl, [
      '/nologo', '/c', '/TC', '/O1', '/MT', '/W0',
      '/DZSTD_DISABLE_ASM=1', '/DXXH_NAMESPACE=ZSTD_', '/DZSTD_HEAPMODE=0',
      '/DZSTDLIB_VISIBLE=', '/DZSTDERRORLIB_VISIBLE=', '/DZDICTLIB_VISIBLE=',
      '/D_CRT_SECURE_NO_WARNINGS', '/D_CRT_NONSTDC_NO_DEPRECATE',
      ...zstdInc, resolve(repoRoot, src), `/Fo${obj}`,
    ], { cwd: repoRoot, env: vcEnv }, `clang-cl zstd ${src}`);
    objPaths.push(obj);
  }
  for (const [idx, src] of LZMA_C_SOURCES.entries()) {
    const obj = join(workDir, `lzma-${idx}.obj`);
    runSubprocessChecked(clangCl, [
      '/nologo', '/c', '/TC', '/O1', '/MT', '/W0',
      '/DHAVE_CONFIG_H=1', '/DTUKLIB_SYMBOL_PREFIX=lzma_', '/DLZMA_API_STATIC=1',
      '/D_CRT_SECURE_NO_DEPRECATE', '/D_CRT_NONSTDC_NO_DEPRECATE',
      ...lzmaInc, resolve(repoRoot, src), `/Fo${obj}`,
    ], { cwd: repoRoot, env: vcEnv }, `clang-cl lzma ${src}`);
    objPaths.push(obj);
  }
  for (const [idx, src] of cppSources.entries()) {
    const obj = join(workDir, `cpp-${idx}.obj`);
    runSubprocessChecked(clangCl, [
      '/nologo', '/c', '/TP', '/std:c++20', '/EHsc', '/O1', '/MT', '/utf-8', '/DNOMINMAX',
      '/DNGTCP2_STATICLIB', '/DFMT_HEADER_ONLY=1', '/DBZ_NO_STDIO=1', '/DLZMA_API_STATIC=1',
      '/DZSTDLIB_VISIBLE=', '/DZSTDERRORLIB_VISIBLE=', '/DZDICTLIB_VISIBLE=',
      ...incArgs, resolve(repoRoot, src), `/Fo${obj}`,
    ], { cwd: repoRoot, env: vcEnv }, `clang-cl C++ ${src}`);
    objPaths.push(obj);
  }
  const exePath = join(workDir, 'security_fuzz_native.exe');
  runSubprocessChecked(lldLink, [
    '/nologo', `/OUT:${exePath}`, ...objPaths, 'bcrypt.lib', 'kernel32.lib',
  ], { cwd: repoRoot, env: vcEnv }, 'lld-link native fuzz');
  return { exePath, env: vcEnv };
}

function buildWasmFuzzBinary(workDir, adapterIncludes, textUtilsCapiPath, tc) {
  mkdirSync(workDir, { recursive: true });
  const zstdSources = collectZstdCSources();
  const cppSources = [...CPP_SOURCES, ...collectFormatAndIntlCppSources(), textUtilsCapiPath];
  const incArgs = adapterIncludes.commonIncludes.map((dir) => `-I${resolve(repoRoot, dir)}`);
  const bzipInc = adapterIncludes.bzip2Includes.map((dir) => `-I${resolve(repoRoot, dir)}`);
  const zstdInc = adapterIncludes.zstdIncludes.map((dir) => `-I${resolve(repoRoot, dir)}`);
  const lzmaInc = adapterIncludes.lzmaIncludes.map((dir) => `-I${resolve(repoRoot, dir)}`);
  const emcc = tc.emxx.replace(/em\+\+(\.bat|\.cmd)?$/iu, 'emcc$1');
  const emccPrefix = (tc.emxxPrefixArgs ?? []).map((arg) => arg.replace(/em\+\+\.py$/u, 'emcc.py'));
  const objPaths = [];

  for (const [idx, src] of C_SOURCES.entries()) {
    const obj = join(workDir, `wasm-c-${idx}.o`);
    runSubprocessChecked(emcc, [
      ...emccPrefix, '-std=gnu11', '-D_GNU_SOURCE', '-O1', '-w',
      '-DNGTCP2_STATICLIB', '-DHAVE_CONFIG_H', '-DSQLITE_THREADSAFE=0', '-DSQLITE_OMIT_LOAD_EXTENSION=1',
      ...incArgs, '-c', resolve(repoRoot, src), '-o', obj,
    ], { cwd: repoRoot, env: tc.env, timeout: WASM_BUILD_COMMAND_TIMEOUT_MS }, `emcc ${src}`);
    objPaths.push(obj);
  }
  for (const [idx, src] of BZIP2_C_SOURCES.entries()) {
    const obj = join(workDir, `wasm-bz-${idx}.o`);
    runSubprocessChecked(emcc, [
      ...emccPrefix, '-std=gnu99', '-O1', '-w', '-DBZ_NO_STDIO=1',
      ...bzipInc, '-c', resolve(repoRoot, src), '-o', obj,
    ], { cwd: repoRoot, env: tc.env, timeout: WASM_BUILD_COMMAND_TIMEOUT_MS }, `emcc bzip2 ${src}`);
    objPaths.push(obj);
  }
  for (const [idx, src] of zstdSources.entries()) {
    const obj = join(workDir, `wasm-zstd-${idx}.o`);
    runSubprocessChecked(emcc, [
      ...emccPrefix, '-std=gnu99', '-O1', '-w',
      '-DZSTD_DISABLE_ASM=1', '-DXXH_NAMESPACE=ZSTD_',
      '-DZSTDLIB_VISIBLE=', '-DZSTDERRORLIB_VISIBLE=', '-DZDICTLIB_VISIBLE=',
      ...zstdInc, '-c', resolve(repoRoot, src), '-o', obj,
    ], { cwd: repoRoot, env: tc.env, timeout: WASM_BUILD_COMMAND_TIMEOUT_MS }, `emcc zstd ${src}`);
    objPaths.push(obj);
  }
  for (const [idx, src] of LZMA_C_SOURCES.entries()) {
    const obj = join(workDir, `wasm-lzma-${idx}.o`);
    runSubprocessChecked(emcc, [
      ...emccPrefix, '-std=gnu11', '-O1', '-w',
      '-DHAVE_CONFIG_H=1', '-DTUKLIB_SYMBOL_PREFIX=lzma_', '-DLZMA_API_STATIC=1',
      ...lzmaInc, '-c', resolve(repoRoot, src), '-o', obj,
    ], { cwd: repoRoot, env: tc.env, timeout: WASM_BUILD_COMMAND_TIMEOUT_MS }, `emcc lzma ${src}`);
    objPaths.push(obj);
  }
  for (const [idx, src] of cppSources.entries()) {
    const obj = join(workDir, `wasm-cpp-${idx}.o`);
    runSubprocessChecked(tc.emxx, [
      ...(tc.emxxPrefixArgs ?? []), '-std=c++20', '-O1', '-fexceptions', '-sDISABLE_EXCEPTION_CATCHING=0',
      '-DNGTCP2_STATICLIB', '-DFMT_HEADER_ONLY=1', '-DBZ_NO_STDIO=1', '-DLZMA_API_STATIC=1',
      '-DZSTDLIB_VISIBLE=', '-DZSTDERRORLIB_VISIBLE=', '-DZDICTLIB_VISIBLE=',
      ...incArgs, '-c', resolve(repoRoot, src), '-o', obj,
    ], { cwd: repoRoot, env: tc.env, timeout: WASM_BUILD_COMMAND_TIMEOUT_MS }, `em++ ${src}`);
    objPaths.push(obj);
  }

  const outJs = join(workDir, 'security_fuzz_wasm.js');
  runSubprocessChecked(tc.emxx, [
    ...(tc.emxxPrefixArgs ?? []),
    '-std=c++20', '-O1', '-fexceptions', '-sDISABLE_EXCEPTION_CATCHING=0',
    '-sALLOW_MEMORY_GROWTH=1', '-sMAXIMUM_MEMORY=536870912',
    '-sNODERAWFS=1', '-sEXIT_RUNTIME=1',
    ...objPaths, '-o', outJs,
  ], { cwd: repoRoot, env: tc.env, timeout: WASM_BUILD_COMMAND_TIMEOUT_MS }, 'em++ link wasm fuzz');
  return outJs;
}

function executeParserCases(runnerCmd, baseArgs, env, manifests) {
  const results = [];
  for (const manifest of manifests) {
    const corpusArgs = manifest.corpus.map((rel) => `--corpus=${resolve(repoRoot, 'tests/fuzz', manifest.parser, rel)}`);
    const args = [
      ...baseArgs,
      `--parser=${manifest.parser}`,
      `--seed=${manifest.seed}`,
      `--iterations=${manifest.iterationBudget}`,
      `--max-input-bytes=${manifest.maxInputBytes}`,
      `--synthetic-oversize-bytes=${manifest.syntheticOversizeBytes}`,
      ...corpusArgs,
    ];
    const res = runSubprocessChecked(runnerCmd, args, { cwd: repoRoot, env, timeout: 120_000 }, `fuzz ${manifest.parser}`);
    const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    const receiptMatch = /SECURITY_FUZZ parser=([a-z0-9_]+) corpus=(\d+) iterations=(\d+) oversizeBytes=(\d+) digest=([0-9a-f]+) failures=0/u.exec(out);
    if (!receiptMatch || receiptMatch[1] !== manifest.parser) {
      throw new Error(`fuzz ${manifest.parser} 缺少合法零失败回执：${out.trim()}`);
    }
    results.push({ parser: manifest.parser, receipt: receiptMatch[0] });
  }
  return results;
}

export async function runSecurityFuzz({ lane = 'all', parsers = SECURITY_FUZZ_PARSERS } = {}) {
  if (!['all', 'native', 'wasm'].includes(lane)) {
    throw new Error(`无效 --lane 参数：${lane}（允许 all|native|wasm）`);
  }
  const manifests = parsers.map((parser) => loadSecurityFuzzManifest(parser));
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const workDir = mkdtempSync(join(tempRoot, 'security-fuzz-'));
  writeFileSync(join(workDir, 'README.md'), '归属：v2.20 G2 通用双轨安全语料 fuzz 临时编译目录，运行结束自动清理。\n', 'utf8');

  try {
    const report = { lane, parsers: parsers.length, native: null, wasm: null };
    if (lane === 'all' || lane === 'native') {
      const nativeTarget = process.platform === 'win32' ? 'windows-x64' : 'linux-x64';
      const textUtilsCapi = ensureTextUtilsCapiSource(workDir, nativeTarget);
      const nativeInc = generateHeaderAdapters(join(workDir, 'inc-native'), process.platform === 'win32');
      const { exePath, env } = buildNativeFuzzBinary(join(workDir, 'obj-native'), nativeInc, textUtilsCapi);
      report.native = executeParserCases(exePath, [], env, manifests);
    }
    if (lane === 'all' || lane === 'wasm') {
      const tc = resolveEmscriptenToolchain();
      if (!tc.available) {
        throw new Error(`WASM Emscripten 工具链不可用：${tc.missing.join(' / ')}`);
      }
      const textUtilsCapi = ensureTextUtilsCapiSource(workDir, 'web');
      const wasmInc = generateHeaderAdapters(join(workDir, 'inc-wasm'), false);
      const outJs = buildWasmFuzzBinary(join(workDir, 'obj-wasm'), wasmInc, textUtilsCapi, tc);
      report.wasm = executeParserCases(tc.node, [outJs], tc.env, manifests);
    }
    return report;
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const laneArg = process.argv.find((arg) => arg.startsWith('--lane='));
  const lane = laneArg ? laneArg.slice('--lane='.length) : 'all';
  const result = await runSecurityFuzz({ lane });
  console.log(`[security:fuzz] passed lane=${result.lane} parsers=${result.parsers}`);
}
