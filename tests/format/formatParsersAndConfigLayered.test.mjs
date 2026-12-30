// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// 格式解析器全家桶（CSV/XML/HTML/TOML/INI/CBOR/MsgPack）、Layer 0 html_sanitizer 与 Config 多源原子快照集成测试。
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const CORE_SOURCES = [
  'cpp/core/html_sanitizer/html_sanitizer.cpp',
  'cpp/core/format_html/format_html_core.cpp',
  'cpp/core/format_csv/format_csv_core.cpp',
  'cpp/core/format_xml/format_xml_core.cpp',
  'cpp/core/format_toml_ini/format_toml_ini_core.cpp',
  'cpp/core/format_toml_ini/format_toml_parser.cpp',
  'cpp/core/format_toml_ini/format_toml_json_codec.cpp',
  'cpp/core/format_toml_ini/format_ini_parser.cpp',
  'cpp/core/format_cbor/format_cbor_core.cpp',
  'cpp/core/format_cbor/format_cbor_codec.cpp',
  'cpp/core/format_msgpack/format_msgpack_core.cpp',
  'cpp/core/format_msgpack/format_msgpack_encoder.cpp',
  'cpp/core/config/config_core.cpp',
  'cpp/core/config/config_layered_core.cpp',
];

const FUZZ_PARSERS = ['xml', 'html', 'toml', 'cbor', 'msgpack'];

test('5 个高危解析器 Fuzz 语料目录完整且每组不少于 6 份有效与对抗样本', () => {
  for (const parser of FUZZ_PARSERS) {
    const dir = resolve(repoRoot, 'tests/fuzz', parser, 'corpus');
    assert.equal(existsSync(dir), true, `缺少 ${parser} Fuzz 语料目录`);
    const entries = readdirSync(dir);
    assert.ok(entries.length >= 6, `${parser} Fuzz 语料数量不足：${entries.length}`);
    for (const name of entries) {
      assert.equal(name.endsWith('.pem') || name.endsWith('.key'), false, `语料禁止使用 .pem/.key 后缀：${name}`);
    }
  }
});

test('格式解析器全家桶、html_sanitizer 幂等性、Config 多源原子快照与 5 组语料变异回归全部通过', () => {
  const driver = resolve(repoRoot, 'tests/format/formatParsersAndConfigLayeredDriver.cpp');
  const sources = CORE_SOURCES.map((rel) => resolve(repoRoot, rel));
  for (const file of [driver, ...sources]) {
    assert.equal(existsSync(file), true, `缺少源码文件：${file}`);
  }

  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'format-wave1a'], 'focused');
  const exe = resolve(tempDir, process.platform === 'win32' ? 'format_wave1a_test.exe' : 'format_wave1a_test');

  try {
    let compileRes;
    if (process.platform === 'win32') {
      const tools = resolveNativeTools({ allowMissing: true });
      assert.ok(tools.vcvars, `MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
      const includes = [
        repoRoot,
        resolve(repoRoot, 'cpp/runtime'),
        resolve(repoRoot, 'cpp/c_api'),
        resolve(repoRoot, 'cpp/core/html_sanitizer'),
        resolve(repoRoot, 'cpp/core/config'),
        resolve(repoRoot, 'cpp/core/json'),
      ]
        .map((dir) => `/I"${dir}"`)
        .join(' ');
      const allSrc = [driver, ...sources].map((s) => `"${s}"`).join(' ');
      compileRes = runWithVcvars({
        vcvars: tools.vcvars,
        temporaryDirectory: tempDir,
        commands: [
          `cl.exe /nologo /MP4 /std:c++20 /EHsc /utf-8 /W4 /WX ${includes} ${allSrc} /Fe:"${exe}"`,
        ],
        cwd: tempDir,
        encoding: 'utf8',
        shell: false,
        timeout: 120_000,
        windowsHide: true,
      });
    } else {
      const args = [
        '-std=c++20', '-pipe', '-Wall', '-Wextra', '-Werror', '-pthread',
        '-I', repoRoot,
        '-I', resolve(repoRoot, 'cpp/runtime'),
        '-I', resolve(repoRoot, 'cpp/c_api'),
        '-I', resolve(repoRoot, 'cpp/core/html_sanitizer'),
        '-I', resolve(repoRoot, 'cpp/core/config'),
        '-I', resolve(repoRoot, 'cpp/core/json'),
        driver, ...sources, '-o', exe,
      ];
      compileRes = runTestProcess('g++', args, { cwd: repoRoot, encoding: 'utf8', timeout: 120_000 });
      if (compileRes.error?.code === 'ENOENT') {
        compileRes = runTestProcess('clang++', args, { cwd: repoRoot, encoding: 'utf8', timeout: 120_000 });
      }
    }

    assert.equal(
      compileRes.status,
      0,
      `C++ 编译失败（/W4 /WX）：\n${compileRes.stdout ?? ''}\n${compileRes.stderr ?? ''}`,
    );

    const runRes = runTestProcess(exe, [resolve(repoRoot, 'tests/fuzz')], {
      cwd: tempDir,
      encoding: 'utf8',
      timeout: 60_000,
    });
    assert.equal(
      runRes.status,
      0,
      `格式解析器与 Config 多源压测失败：\n${runRes.stdout ?? ''}\n${runRes.stderr ?? ''}`,
    );
    assert.match(runRes.stdout.trim(), /^FORMAT_WAVE1A_CORE checks=\d+ failures=0$/);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});
