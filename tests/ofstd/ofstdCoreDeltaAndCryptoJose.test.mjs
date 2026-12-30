// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave2-security-p5-and-seal-222
// OFSTD 核心增量（Decimal/Collections/TextUtils/TextCodec/Binary/Time）与 crypto_otp/crypto_jose 跨平台 Native + ASan+UBSan 验收。
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

const PREBUILT_UNITS = [
  'numeric', 'collections', 'text_utils', 'text_codec', 'binary', 'time', 'crypto_otp', 'crypto_jose',
];

const OFSTD_ASAN_UNITS = ['numeric', 'collections', 'text_utils', 'text_codec', 'binary', 'time'];

function currentTarget() {
  if (process.platform === 'win32') return 'windows-x64';
  if (process.platform === 'linux') return 'linux-x64';
  return null;
}

function runChecked(cmd, args, opts, label) {
  const res = runTestProcess(cmd, args, { encoding: 'utf8', ...opts });
  assert.equal(res.error, undefined, `${label} 执行异常：${res.error?.message}`);
  assert.equal(res.status, 0, `${label} 失败 (exit=${res.status})：\n${res.stdout ?? ''}\n${res.stderr ?? ''}`);
  return res;
}

// 运行期在隔离临时目录生成一次性 RSA-2048 / P-256 / Ed25519 DER 密钥对，仓库零硬编码私钥。
function generateEphemeralTestKeys(keyDir) {
  mkdirSync(keyDir, { recursive: true });
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const ed = generateKeyPairSync('ed25519');
  writeFileSync(join(keyDir, 'rsa_priv.der'), rsa.privateKey.export({ type: 'pkcs8', format: 'der' }));
  writeFileSync(join(keyDir, 'rsa_pub.der'), rsa.publicKey.export({ type: 'spki', format: 'der' }));
  writeFileSync(join(keyDir, 'ec_priv.der'), ec.privateKey.export({ type: 'pkcs8', format: 'der' }));
  writeFileSync(join(keyDir, 'ec_pub.der'), ec.publicKey.export({ type: 'spki', format: 'der' }));
  writeFileSync(join(keyDir, 'ed_priv.der'), ed.privateKey.export({ type: 'pkcs8', format: 'der' }));
  writeFileSync(join(keyDir, 'ed_pub.der'), ed.publicKey.export({ type: 'spki', format: 'der' }));
}

function ensureGeneratedCapiSources(workDir, unitNames) {
  const target = currentTarget();
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
  const result = {};
  for (const unit of unitNames) {
    const existing = resolve(layout.paths.generated, `cpp/${unit}/${unit}_c_api.cpp`);
    if (existsSync(existing)) {
      result[unit] = existing;
      continue;
    }
    const genOutRoot = join(workDir, `gen-${unit}`);
    const genRoot = join(genOutRoot, 'gen');
    const gen = runGenerator({ moduleName: unit, outputRoot: genOutRoot, generatedRoot: genRoot, outputTarget: target });
    assert.deepEqual(gen.failures, [], `${unit} C API 生成失败：${gen.failures.join('; ')}`);
    result[unit] = resolve(genRoot, `cpp/${unit}/${unit}_c_api.cpp`);
  }
  return result;
}

test('用例 1：OFSTD 增量 + crypto_otp (RFC4226/6238) + crypto_jose (HS/RS/PS/ES/EdDSA 与全安全红线) Native 实机验收', {
  skip: currentTarget() === null,
  timeout: 240_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['ofstd-jose-acceptance'], 'native');
  writeFileSync(join(workDir, 'README.md'), '归属：ofstdCoreDeltaAndCryptoJose.test.mjs；用途：OFSTD 与 OTP/JOSE 实机测试；结束自动清理。\n', 'utf8');
  try {
    const keyDir = join(workDir, 'ephemeral-keys');
    generateEphemeralTestKeys(keyDir);

    const target = currentTarget();
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
    const nativeRoot = resolve(layout.paths.libraries, 'native');
    const driverCpp = resolve(repoRoot, 'tests/ofstd/native/ofstd_crypto_jose_native_suite.cpp');
    const cApiInc = resolve(repoRoot, 'cpp/c_api');
    const runtimeInc = resolve(repoRoot, 'cpp/runtime');

    if (process.platform === 'win32') {
      const impLibs = [];
      for (const unit of PREBUILT_UNITS) {
        const modDir = resolve(nativeRoot, unit);
        const impLib = resolve(modDir, `ofsl_${unit}.lib`);
        const dllPath = resolve(modDir, `ofsl_${unit}.dll`);
        assert.ok(existsSync(impLib) && existsSync(dllPath), `缺少已构建 Windows 产物：${dllPath}`);
        impLibs.push(impLib);
        copyFileSync(dllPath, join(workDir, `ofsl_${unit}.dll`));
      }
      const tools = resolveNativeTools();
      const toolchain = resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot });
      const exePath = join(workDir, 'ofstd_crypto_jose_native_suite.exe');
      runChecked(
        toolchain.compiler,
        [
          '/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', '/DNOMINMAX',
          `/I${cApiInc}`, `/I${runtimeInc}`,
          driverCpp, `/Fo${join(workDir, 'suite.obj')}`, `/Fe${exePath}`,
          '/link', ...impLibs,
        ],
        { cwd: repoRoot, env: toolchain.executionEnvironment, timeout: 120_000 },
        '编译 OFSTD+OTP+JOSE Native 套件',
      );
      const run = runChecked(exePath, [keyDir], { cwd: workDir, env: toolchain.executionEnvironment, timeout: 120_000 }, '运行 OFSTD+OTP+JOSE Native 套件');
      assert.ok(`${run.stdout}${run.stderr}`.includes('OFSTD_AND_CRYPTO_JOSE_NATIVE_SUITE_OK mode=full'), '缺少 full 通过标记');
      return;
    }

    const soPaths = PREBUILT_UNITS.map((unit) => resolve(nativeRoot, unit, `libofsl_${unit}.so`));
    const allBuilt = soPaths.every((p) => existsSync(p));
    assert.ok(allBuilt, `Linux 缺少已构建动态库（请先编译对应 profiles）：${soPaths.filter((p) => !existsSync(p)).join(', ')}`);
    const rpathList = PREBUILT_UNITS.map((unit) => resolve(nativeRoot, unit)).join(':');
    const exePath = join(workDir, 'ofstd_crypto_jose_native_suite');
    runChecked(
      'g++',
      [
        '-pipe', '-std=c++20', '-O2', '-pthread',
        '-I', cApiInc, '-I', runtimeInc,
        driverCpp, ...soPaths, `-Wl,-rpath,${rpathList}`, '-o', exePath,
      ],
      { cwd: repoRoot, timeout: 120_000 },
      '编译 Linux OFSTD+OTP+JOSE Native 套件',
    );
    const run = runChecked(exePath, [keyDir], { cwd: workDir, timeout: 120_000 }, '运行 Linux OFSTD+OTP+JOSE Native 套件');
    assert.ok(`${run.stdout}${run.stderr}`.includes('OFSTD_AND_CRYPTO_JOSE_NATIVE_SUITE_OK mode=full'), '缺少 full 通过标记');
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});

test('用例 2：Windows(clang-cl) / Linux(g++ -pipe) ASan+UBSan 源码插桩验收 OFSTD 增量 Core', {
  skip: currentTarget() === null,
  timeout: 600_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['ofstd-jose-acceptance'], 'asan-ubsan');
  writeFileSync(join(workDir, 'README.md'), '归属：ofstdCoreDeltaAndCryptoJose.test.mjs；用途：ASan+UBSan 源码插桩测试；结束自动清理。\n', 'utf8');
  try {
    const capis = ensureGeneratedCapiSources(workDir, OFSTD_ASAN_UNITS);
    const zlibDir = join(workDir, 'inc-zlib');
    mkdirSync(zlibDir, { recursive: true });
    const zconf = readFileSync(resolve(repoRoot, 'third_party/zlib/zconf.h.cmakein'), 'utf8')
      .replace(/#cmakedefine\s+Z_PREFIX[^\r\n]*/gu, '/* #undef Z_PREFIX */')
      .replace(/#cmakedefine\s+Z_HAVE_UNISTD_H[^\r\n]*/gu, process.platform === 'win32' ? '/* #undef Z_HAVE_UNISTD_H */' : '#define Z_HAVE_UNISTD_H 1');
    writeFileSync(join(zlibDir, 'zconf.h'), zconf, 'utf8');

    const zlibSources = [
      'third_party/zlib/adler32.c', 'third_party/zlib/compress.c', 'third_party/zlib/crc32.c',
      'third_party/zlib/deflate.c', 'third_party/zlib/infback.c', 'third_party/zlib/inffast.c',
      'third_party/zlib/inflate.c', 'third_party/zlib/inftrees.c', 'third_party/zlib/trees.c',
      'third_party/zlib/uncompr.c', 'third_party/zlib/zutil.c',
    ].map((rel) => resolve(repoRoot, rel));

    // 生成仅含公开头文件的受控包含目录，复用 Layer 0 libunicode / lexbor-encoding / cctz，隔离私有头。
    const libunicodeIncDir = join(workDir, 'inc-libunicode');
    mkdirSync(libunicodeIncDir, { recursive: true });
    copyFileSync(resolve(repoRoot, 'third_party/libregexp/libunicode.h'), join(libunicodeIncDir, 'libunicode.h'));
    const libunicodeSrc = resolve(repoRoot, 'third_party/libregexp/libunicode.c');

    const lexborSourceRoot = resolve(repoRoot, 'third_party/lexbor-encoding/source');
    const lexborIncDir = join(workDir, 'inc-lexbor');
    mkdirSync(join(lexborIncDir, 'lexbor/core'), { recursive: true });
    mkdirSync(join(lexborIncDir, 'lexbor/encoding'), { recursive: true });
    for (const relHeader of [
      'lexbor/core/base.h', 'lexbor/core/def.h', 'lexbor/core/lexbor.h', 'lexbor/core/shs.h', 'lexbor/core/types.h',
      'lexbor/encoding/base.h', 'lexbor/encoding/const.h', 'lexbor/encoding/decode.h',
      'lexbor/encoding/encode.h', 'lexbor/encoding/encoding.h', 'lexbor/encoding/res.h',
    ]) {
      copyFileSync(resolve(lexborSourceRoot, relHeader), join(lexborIncDir, relHeader));
    }
    const lexborSources = [
      'lexbor/core/memory.c', 'lexbor/core/shs.c', 'lexbor/core/str.c',
      'lexbor/encoding/decode.c', 'lexbor/encoding/encode.c', 'lexbor/encoding/encoding.c',
      'lexbor/encoding/multi_res.c', 'lexbor/encoding/range_res.c', 'lexbor/encoding/res.c',
      'lexbor/encoding/single_res.c',
    ].map((rel) => resolve(lexborSourceRoot, rel));

    const cctzSources = [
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
    ].map((rel) => resolve(repoRoot, rel));

    const cppSources = [
      'cpp/runtime/ofsn_runtime.cpp',
      'cpp/runtime/ofsn_debug.cpp',
      'cpp/runtime/ofsn_cancel_id_registry.cpp',
      'cpp/core/numeric/numeric_core.cpp',
      'cpp/core/numeric/numeric_bigint_core.cpp',
      'cpp/core/numeric/numeric_decimal_core.cpp',
      'cpp/core/numeric/numeric_generated_core_anchor.cpp',
      'cpp/core/collections/collections_core.cpp',
      'cpp/core/collections/collections_value_access.cpp',
      'cpp/core/collections/collections_bitset_core.cpp',
      'cpp/core/collections/collections_ordered_core.cpp',
      'cpp/core/collections/collections_generated_core_anchor.cpp',
      'cpp/core/text_utils/text_utils_format_core.cpp',
      'cpp/core/text_utils/text_utils_diff_semver_args_core.cpp',
      'cpp/core/text_utils/text_utils_args_core.cpp',
      'cpp/core/text_utils/text_utils_generated_core_anchor.cpp',
      'cpp/core/text_codec/text_codec_utf8_core.cpp',
      'cpp/core/text_codec/text_codec_unicode_core.cpp',
      'cpp/core/text_codec/text_codec_stream_core.cpp',
      'cpp/core/text_codec/text_codec_encoder_stream_core.cpp',
      'cpp/core/text_codec/text_codec_base32_percent_core.cpp',
      'cpp/core/binary/binary_core.cpp',
      'cpp/core/binary/binary_compression.cpp',
      'cpp/core/binary/binary_checksum_core.cpp',
      'cpp/core/binary/binary_varint_bits_core.cpp',
      'cpp/core/binary/binary_generated_core_anchor.cpp',
      'cpp/core/time/time_core.cpp',
      'cpp/core/time/time_calendar_core.cpp',
      'cpp/core/time/time_duration_calendar_core.cpp',
      'cpp/core/time/time_generated_core_anchor.cpp',
      'tests/ofstd/native/ofstd_crypto_jose_native_suite.cpp',
    ].map((rel) => resolve(repoRoot, rel)).concat(OFSTD_ASAN_UNITS.map((u) => capis[u]));

    const includes = [
      repoRoot,
      zlibDir,
      libunicodeIncDir,
      lexborIncDir,
      resolve(repoRoot, 'third_party/zlib'),
      resolve(repoRoot, 'third_party/cctz/include'),
      resolve(repoRoot, 'third_party/iana-tzdata'),
      resolve(repoRoot, 'third_party/soci/3rdparty/fmt/include'),
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
      resolve(repoRoot, 'cpp/core/ofstd'),
      resolve(repoRoot, 'cpp/core/numeric'),
      resolve(repoRoot, 'cpp/core/collections'),
      resolve(repoRoot, 'cpp/core/text_utils'),
      resolve(repoRoot, 'cpp/core/text_codec'),
      resolve(repoRoot, 'cpp/core/binary'),
      resolve(repoRoot, 'cpp/core/time'),
    ];

    if (process.platform === 'win32') {
      const llvm = resolveClangClToolchain();
      assert.equal(llvm.asanAvailable, true, `缺少 Windows LLVM ASan 工具链：${llvm.missing.join(' / ')}`);
      const tools = resolveNativeTools();
      const vcEnv = captureVcvarsEnvironment({ vcvars: tools.vcvars, cwd: repoRoot, temporaryDirectory: workDir });
      copyFileSync(llvm.asanDll, join(workDir, basename(llvm.asanDll)));
      const objDir = join(workDir, 'obj');
      mkdirSync(objDir, { recursive: true });
      const vendorObjs = [];
      for (const [idx, src] of zlibSources.entries()) {
        const obj = join(objDir, `z-${idx}.obj`);
        runChecked(
          llvm.clangCl,
          ['/nologo', '/c', '/TC', '/O1', '/MD', '/W0', '/D_CRT_SECURE_NO_WARNINGS', `/I${zlibDir}`, `/I${resolve(repoRoot, 'third_party/zlib')}`, src, `/Fo${obj}`],
          { cwd: repoRoot, env: vcEnv, timeout: 120_000 },
          `clang-cl zlib ${idx}`,
        );
        vendorObjs.push(obj);
      }
      const unicodeObj = join(objDir, 'libunicode.obj');
      runChecked(
        llvm.clangCl,
        ['/nologo', '/c', '/TC', '/std:c11', '/O1', '/MD', '/W0', '/utf-8', '/D_CRT_SECURE_NO_DEPRECATE', '/D_CRT_NONSTDC_NO_DEPRECATE', `/I${resolve(repoRoot, 'third_party/libregexp')}`, libunicodeSrc, `/Fo${unicodeObj}`],
        { cwd: repoRoot, env: vcEnv, timeout: 120_000 },
        'clang-cl libunicode',
      );
      vendorObjs.push(unicodeObj);
      for (const [idx, src] of lexborSources.entries()) {
        const obj = join(objDir, `lxb-${idx}.obj`);
        runChecked(
          llvm.clangCl,
          ['/nologo', '/c', '/TC', '/O1', '/MD', '/W0', '/utf-8', '/DLEXBOR_STATIC', `/I${lexborSourceRoot}`, src, `/Fo${obj}`],
          { cwd: repoRoot, env: vcEnv, timeout: 120_000 },
          `clang-cl lexbor ${idx}`,
        );
        vendorObjs.push(obj);
      }
      for (const [idx, src] of cctzSources.entries()) {
        const obj = join(objDir, `cctz-${idx}.obj`);
        runChecked(
          llvm.clangCl,
          [
            '/nologo', '/c', '/std:c++20', '/EHsc', '/utf-8', '/MD', '/O1', '/W0', '/DNOMINMAX', '/D_DISABLE_STL_ANNOTATION',
            `/I${resolve(repoRoot, 'third_party/cctz/include')}`, `/I${resolve(repoRoot, 'third_party/cctz/src')}`,
            `/I${resolve(repoRoot, 'third_party/iana-tzdata')}`, `/I${zlibDir}`, `/I${resolve(repoRoot, 'third_party/zlib')}`,
            src, `/Fo${obj}`,
          ],
          { cwd: repoRoot, env: vcEnv, timeout: 120_000 },
          `clang-cl cctz ${idx}`,
        );
        vendorObjs.push(obj);
      }
      const exePath = join(workDir, 'win_asan_ofstd_suite.exe');
      runChecked(
        llvm.clangCl,
        [
          '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/MD', '/O1', '/Zi', '/DNOMINMAX',
          '-fsanitize=address,undefined', '-fno-sanitize-recover=all', '/D_DISABLE_STL_ANNOTATION',
          '/DFMT_HEADER_ONLY=1', '/DLEXBOR_STATIC', '/DOFSL_SKIP_CRYPTO_SUITE=1',
          ...includes.map((d) => `/I${d}`),
          ...cppSources,
          ...vendorObjs,
          `/Fo${objDir}\\`,
          `/Fd${join(workDir, 'win_asan_ofstd.pdb')}`,
          `/Fe${exePath}`,
          '/link', `/wholearchive:${llvm.asanThunk}`, llvm.asanLib, 'bcrypt.lib', 'kernel32.lib',
        ],
        { cwd: repoRoot, env: vcEnv, timeout: 300_000 },
        'Windows clang-cl ASan+UBSan 编译 OFSTD 增量套件',
      );
      const run = runChecked(
        exePath,
        [],
        {
          cwd: workDir,
          env: { ...vcEnv, ASAN_OPTIONS: 'halt_on_error=1', UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1' },
          timeout: 120_000,
        },
        'Windows ASan+UBSan 运行 OFSTD 增量套件',
      );
      const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
      for (const marker of SANITIZER_MARKERS) assert.equal(marker.test(out), false, `ASan+UBSan 检出问题：\n${out}`);
      assert.ok(out.includes('OFSTD_AND_CRYPTO_JOSE_NATIVE_SUITE_OK mode=ofstd_asan'), `缺少通过标记：\n${out}`);
      return;
    }

    const objDir = join(workDir, 'obj-linux');
    mkdirSync(objDir, { recursive: true });
    const vendorObjs = [];
    for (const [idx, src] of zlibSources.entries()) {
      const obj = join(objDir, `z-${idx}.o`);
      runChecked(
        'gcc',
        ['-pipe', '-std=gnu11', '-O1', '-w', '-I', zlibDir, '-I', resolve(repoRoot, 'third_party/zlib'), '-c', src, '-o', obj],
        { cwd: repoRoot, timeout: 120_000 },
        `gcc zlib ${idx}`,
      );
      vendorObjs.push(obj);
    }
    const unicodeObj = join(objDir, 'libunicode.o');
    runChecked(
      'gcc',
      ['-pipe', '-std=gnu11', '-O1', '-w', '-I', resolve(repoRoot, 'third_party/libregexp'), '-c', libunicodeSrc, '-o', unicodeObj],
      { cwd: repoRoot, timeout: 120_000 },
      'gcc libunicode',
    );
    vendorObjs.push(unicodeObj);
    for (const [idx, src] of lexborSources.entries()) {
      const obj = join(objDir, `lxb-${idx}.o`);
      runChecked(
        'gcc',
        ['-pipe', '-std=gnu99', '-O1', '-w', '-DLEXBOR_STATIC', '-I', lexborSourceRoot, '-c', src, '-o', obj],
        { cwd: repoRoot, timeout: 120_000 },
        `gcc lexbor ${idx}`,
      );
      vendorObjs.push(obj);
    }
    for (const [idx, src] of cctzSources.entries()) {
      const obj = join(objDir, `cctz-${idx}.o`);
      runChecked(
        'g++',
        [
          '-pipe', '-std=c++20', '-fexceptions', '-pthread', '-O1', '-w',
          '-I', resolve(repoRoot, 'third_party/cctz/include'), '-I', resolve(repoRoot, 'third_party/cctz/src'),
          '-I', resolve(repoRoot, 'third_party/iana-tzdata'), '-I', zlibDir, '-I', resolve(repoRoot, 'third_party/zlib'),
          '-c', src, '-o', obj,
        ],
        { cwd: repoRoot, timeout: 120_000 },
        `g++ cctz ${idx}`,
      );
      vendorObjs.push(obj);
    }
    const exePath = join(workDir, 'linux_asan_ofstd_suite');
    runChecked(
      'g++',
      [
        '-pipe', '-std=c++20', '-fexceptions', '-pthread', '-O1', '-g',
        '-fsanitize=address,undefined', '-fno-sanitize-recover=all',
        '-DFMT_HEADER_ONLY=1', '-DLEXBOR_STATIC', '-DOFSL_SKIP_CRYPTO_SUITE=1',
        ...includes.flatMap((d) => ['-I', d]),
        ...cppSources,
        ...vendorObjs,
        '-o', exePath,
      ],
      { cwd: repoRoot, timeout: 600_000 },
      'Linux g++ ASan+UBSan 编译 OFSTD 增量套件',
    );
    const run = runChecked(
      exePath,
      [],
      {
        cwd: workDir,
        env: { ...process.env, ASAN_OPTIONS: 'halt_on_error=1', UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1' },
        timeout: 120_000,
      },
      'Linux g++ ASan+UBSan 运行 OFSTD 增量套件',
    );
    const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
    for (const marker of SANITIZER_MARKERS) assert.equal(marker.test(out), false, `Linux ASan+UBSan 检出问题：\n${out}`);
    assert.ok(out.includes('OFSTD_AND_CRYPTO_JOSE_NATIVE_SUITE_OK mode=ofstd_asan'), `缺少通过标记：\n${out}`);
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});
