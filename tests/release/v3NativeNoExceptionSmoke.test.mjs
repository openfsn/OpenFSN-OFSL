// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/version-3-0-0-and-test-migration
// OFSL v3.0.0 全量 59 原生包无异常/纯 C11/跨 CRT 验收测试套件（node:test 包装入口）。

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  EXPECTED_FUNCTIONAL_PACKAGE_COUNT,
  EXPECTED_NATIVE_PACKAGE_COUNT,
  NETWORK_RUNTIME_PACKAGE,
  SEVEN_NETWORK_CONSUMER_PACKAGES,
  parseCliArgs,
  readRepoVersion,
  repoRoot,
  resolveDefaultDistRoot,
  runGate1StaticAndMetadata,
  stripCommentsOnly,
  verifyV3NativePackages,
} from '../../scripts/quality/verify-v3-native-packages.mjs';

function writeText(absPath, content) {
  mkdirSync(resolve(absPath, '..'), { recursive: true });
  writeFileSync(absPath, content, 'utf8');
}

function resolveConfiguredDistRoot() {
  const explicit = process.env.OPENFSN_V3_NATIVE_DIST_ROOT?.trim();
  if (explicit) {
    return { distRoot: resolve(explicit), explicit: true };
  }
  return {
    distRoot: resolveDefaultDistRoot({
      root: repoRoot,
      version: readRepoVersion(repoRoot),
      platform: process.platform,
      arch: process.arch,
    }),
    explicit: false,
  };
}

test('CLI 参数解析与默认原生交付目录定位严格符合契约', () => {
  const version = readRepoVersion(repoRoot);
  const defaults = parseCliArgs([]);
  assert.equal(defaults.version, version);
  assert.equal(defaults.platform, process.platform);
  assert.equal(defaults.skipCrtMatrix, false);
  assert.equal(defaults.json, false);
  assert.equal(defaults.distRoot, resolveDefaultDistRoot({ root: repoRoot, version, platform: process.platform }));

  const custom = parseCliArgs([
    '--dist-root', 'temp/custom-dist',
    '--version', '3.0.0',
    '--platform', 'linux',
    '--skip-crt-matrix',
    '--json',
    '--concurrency', '4',
  ]);
  assert.equal(custom.distRoot, resolve('temp/custom-dist'));
  assert.equal(custom.version, '3.0.0');
  assert.equal(custom.platform, 'linux');
  assert.equal(custom.skipCrtMatrix, true);
  assert.equal(custom.json, true);
  assert.equal(custom.concurrency, 4);

  assert.throws(() => parseCliArgs(['--unknown-flag']), /不支持的命令行参数/u);
  assert.throws(() => parseCliArgs(['--platform', 'darwin']), /仅支持 win32 或 linux/u);
  assert.throws(() => parseCliArgs(['--dist-root']), /缺少取值/u);
});

test('stripCommentsOnly 仅移除注释并保留字符串与精确行号', () => {
  const sample = [
    '// 行注释含 std::string 与 "https://example.com"',
    '#include "ofsn_demo.h" /* 块注释',
    '   含 OFSLError */',
    'const char* url = "https://example.com//not-a-comment";',
  ].join('\n');
  const stripped = stripCommentsOnly(sample);
  assert.equal(stripped.split('\n').length, sample.split('\n').length);
  assert.doesNotMatch(stripped, /std::string|OFSLError/u);
  assert.match(stripped, /#include "ofsn_demo\.h"/u);
  assert.match(stripped, /"https:\/\/example\.com\/\/not-a-comment"/u);
});

test('门禁 1 静态扫描精准拦截残留静态库、禁止 STL/异常符号、悬空头文件与网络闭包缺口', (t) => {
  const tempBase = resolve(repoRoot, 'temp', 'v3-native-smoke');
  mkdirSync(tempBase, { recursive: true });
  const fixtureDir = mkdtempSync(resolve(tempBase, 'unit-gate1-'));
  t.after(() => {
    rmSync(fixtureDir, { recursive: true, force: true });
    try {
      if (readdirSync(tempBase).every((name) => name === 'README.md')) {
        rmSync(tempBase, { recursive: true, force: true });
      }
    } catch { /* 忽略清理竞争 */ }
  });

  // 构造微型负向夹具：触发包数量、静态库、OFSLError.hpp、.sources.json、STL/异常/ofstd_canonical_json.h、悬空 include 与网络闭包失败。
  const badPkgDir = resolve(fixtureDir, 'ofsl-network-http');
  writeText(resolve(badPkgDir, 'openfsn.package.json'), JSON.stringify({
    schemaVersion: 1,
    kind: 'component-package',
    name: '@openfsn/ofsl-network-http',
    version: '3.0.0',
    profile: 'network_http',
    dependencies: { '@openfsn/ofsl-network-runtime': '3.0.0' },
    sdks: {
      c: { headers: ['include/ofsn_network_http.h'] },
      cpp: { headers: ['include/HTTP.hpp'] },
      cmake: { config: 'OFSLHTTPConfig.cmake', targets: ['OFSL::network_http'] },
      native: { assets: [] },
    },
  }, null, 2));
  writeText(resolve(badPkgDir, 'OFSLHTTPConfig.cmake'), '# 故意遗漏 find_dependency 并包含 ofsl_http_cpp_sdk_static\n');
  writeText(resolve(badPkgDir, 'lib/ofsl_network_http_cpp_sdk_static.lib'), 'stub');
  writeText(resolve(badPkgDir, 'include/OFSLError.hpp'), '#pragma once\n');
  writeText(resolve(badPkgDir, 'include/http.sources.json'), '{}\n');
  writeText(resolve(badPkgDir, 'include/HTTP.hpp'), [
    '// 注释里的 std::vector 不应误报',
    '#include "ofstd_canonical_json.h"',
    '#include "missing_dangling_header.hpp"',
    'void bad_fn() { try { std::string s; throw 1; } catch (...) {} }',
    '',
  ].join('\n'));

  const result = runGate1StaticAndMetadata({ distRoot: fixtureDir, version: '3.0.0' });
  assert.equal(result.passed, false);
  const joined = result.failures.join('\n');
  assert.match(joined, /期望恰好 59 个原生包/u);
  assert.match(joined, /缺少共享运行时包 ofsl-network-runtime/u);
  assert.match(joined, /禁止的静态包装库/u);
  assert.match(joined, /OFSLError\.hpp/u);
  assert.match(joined, /\.sources\.json/u);
  assert.match(joined, /cpp_sdk_static/u);
  assert.match(joined, /ofstd_canonical_json\.h/u);
  assert.match(joined, /禁止标识符 std::string/u);
  assert.match(joined, /禁止标识符 try/u);
  assert.match(joined, /禁止标识符 catch/u);
  assert.match(joined, /禁止标识符 throw/u);
  assert.match(joined, /悬空缺失本地包含 "missing_dangling_header\.hpp"/u);
  assert.match(joined, /dependencies 缺少 @openfsn\/ofsl-network_capability/u);
  assert.match(joined, /缺少 find_dependency\(OFSLNetwork/u);
  assert.match(joined, /缺少 docs\/api\/base\.api\.json/u);
});

test('全量 59 原生包纯 C11、C++20 禁用异常与 Windows 四 CRT 冒烟验收', { timeout: 15 * 60_000 }, async (t) => {
  const { distRoot, explicit } = resolveConfiguredDistRoot();
  const version = readRepoVersion(repoRoot);

  if (!existsSync(distRoot)) {
    if (explicit || process.env.OPENFSN_V3_NATIVE_REQUIRE_DIST === '1') {
      assert.fail(`指定的 v3 原生交付目录不存在：${distRoot}`);
    }
    t.skip(`当前平台尚未构建 ${version} 原生交付目录（${distRoot}）；构建完成后自动执行，或通过 OPENFSN_V3_NATIVE_DIST_ROOT 指定目录`);
    return;
  }

  const report = await verifyV3NativePackages({
    distRoot,
    version,
    platform: process.platform,
    skipCrtMatrix: process.platform !== 'win32',
  });

  assert.equal(
    report.passed,
    true,
    `v3 原生包全量验收失败（${report.failureCount} 项）：\n${report.failures.slice(0, 20).join('\n')}`,
  );
  assert.equal(report.gates.gate1.metrics.packageCount, EXPECTED_NATIVE_PACKAGE_COUNT);
  assert.equal(report.gates.gate1.metrics.functionalPackageCount, EXPECTED_FUNCTIONAL_PACKAGE_COUNT);
  assert.equal(report.gates.gate1.metrics.staticWrapperLibCount, 0);
  assert.equal(report.gates.gate1.metrics.ofslErrorHeaderCount, 0);
  assert.equal(report.gates.gate1.metrics.sourcesJsonCount, 0);
  assert.equal(report.gates.gate1.metrics.forbiddenTokenHits, 0);
  assert.equal(report.gates.gate1.metrics.danglingIncludeHits, 0);
  assert.equal(report.gates.gate1.metrics.verifiedNetworkConsumers, SEVEN_NETWORK_CONSUMER_PACKAGES.length);
  assert.equal(report.gates.gate2.metrics.passedPackages, EXPECTED_NATIVE_PACKAGE_COUNT);
  assert.equal(report.gates.gate3.metrics.passedPackages, EXPECTED_FUNCTIONAL_PACKAGE_COUNT);
  assert.ok(existsSync(resolve(distRoot, NETWORK_RUNTIME_PACKAGE, 'openfsn.package.json')));
  if (process.platform === 'win32') {
    assert.equal(report.gates.gate4.status, 'passed');
    assert.equal(report.gates.gate4.variants.length, 4);
    assert.ok(report.gates.gate4.variants.every((variant) => variant.passed));
  } else {
    assert.equal(report.gates.gate4.status, 'skipped');
  }
});
