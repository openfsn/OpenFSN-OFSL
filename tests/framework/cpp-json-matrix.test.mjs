import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decodeInput } from './decode-input.mjs';
import { spawnSubprocessJsonInvoke, createPersistentSubprocessJsonInvoker } from './adapters/subprocess-json.mjs';
import { assertExpect } from './assert-expect.mjs';
import { normalizeJsonMatrixValue } from './json-matrix-value.mjs';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from './temp-root.mjs';

const jsonLineDriverSource = readFileSync(new URL('./native/json_line_driver.h', import.meta.url), 'utf8');
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const child = `
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  input += chunk;
  let boundary;
  while ((boundary = input.indexOf('\\n')) !== -1) {
    input = input.slice(boundary + 1);
    process.stdout.write(JSON.stringify({ ok: true, json: {
      count: { $ofslU64: '18446744073709551615' },
      offset: { $ofslI64: '-9223372036854775808' },
      bytes: { $ofslBytesHex: '00ff' }
    }}) + '\\n');
  }
});
`;
const options = {
  executable: process.execPath,
  args: ['-e', child],
  cwd: process.cwd(),
  moduleName: 'numeric',
  label: '真实子进程 JSON 整数边界',
};
const expected = {
  count: '18446744073709551615',
  offset: { $ofslI64: '-9223372036854775808' },
  bytes: { $ofslBytesHex: '00ff' },
};

function verifyResult(actual) {
  assert.equal(actual.count, 18446744073709551615n);
  assert.equal(actual.offset, -9223372036854775808n);
  assertExpect(normalizeJsonMatrixValue(actual, expected), { json: expected }, {
    vectorId: 'cpp-json-child', adapter: 'cpp-transport', method: 'read',
  });
  assertExpect(actual, { value: {
    ...expected, count: { $ofslU64: '18446744073709551615' },
  } }, { vectorId: 'cpp-value-child', adapter: 'cpp-transport', method: 'read' });
}

test('C++ matrix canonical bytes 使用 Base64URL 字母表并省略填充', () => {
  assert.equal(Buffer.from([0xfb]).toString('base64'), '+w==');
  assert.equal(Buffer.from([0xfb]).toString('base64url'), '-w');
  assert.equal(Buffer.from([0xfb, 0xff]).toString('base64'), '+/8=');
  assert.equal(Buffer.from([0xfb, 0xff]).toString('base64url'), '-_8');
  assert.match(
    jsonLineDriverSource,
    /case JsonValue::Kind::bytes:\s*\{\s*const ::ofsl::ofstd::ByteStorage canonicalBytes\([^\n]+\);\s*return .+::ofsl::ofstd::canonical_json_detail::encodeBase64Url\(canonicalBytes\).+;/,
  );
});

test('真实 C++ JSON-line 参数路径保留空 sources 并生成规范 bytes JSON', () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'cpp-json-matrix'], 'canonical-input');
  try {
    const source = resolve(tempDir, 'driver.cpp');
    const executable = resolve(tempDir, process.platform === 'win32' ? 'driver.exe' : 'driver');
    writeFileSync(source, `#include "tests/framework/native/json_line_driver.h"
#include <cstdlib>
#include <iostream>
#include <string>

extern "C" void* ofsn_alloc(std::uint64_t size) {
  return std::malloc(static_cast<std::size_t>(size));
}
extern "C" void ofsn_free(void* pointer) {
  std::free(pointer);
}

int main() {
  namespace jsonline = ofsl::test::jsonline;
  std::string line;
  if (std::getline(std::cin, line)) {
    const auto request = jsonline::parseRequest(line);
    const auto canonical = jsonline::toCanonicalJson(request.arg("request"));
    std::cout << "{\\\"ok\\\":true,\\\"value\\\":"
              << jsonline::toCanonicalJson(jsonline::JsonValue::string(canonical))
              << "}\\n";
    return 0;
  }
  std::cout << jsonline::toCanonicalJson(jsonline::tagCanonicalBytes(jsonline::JsonValue::string("-w"))) << '\\n';
  std::cout << jsonline::toCanonicalJson(jsonline::tagCanonicalBytes(jsonline::JsonValue::string("-_8"))) << '\\n';
  return 0;
}
`, 'utf8');

    const fixture = compileJsonLineDriverFixture(tempDir, source, executable);
    assert.equal(fixture.compile.status, 0,
      `json_line_driver canonical input fixture 编译失败\n${[fixture.compile.stdout, fixture.compile.stderr, fixture.compile.error?.message].filter(Boolean).join('\n')}`);
    assert.equal(fixture.run?.status, 0,
      `json_line_driver canonical input fixture 空输入运行失败\n${[fixture.run?.stdout, fixture.run?.stderr, fixture.run?.error?.message].filter(Boolean).join('\n')}`);
    assert.deepEqual(fixture.run.stdout.trim().split(/\r?\n/u), ['"-w"', '"-_8"']);
    const cases = [
      {
        inputBytes: decodeInput({ args: { request: { sources: [] } } }, { params: ['request'] }),
        expected: '{"sources":[]}',
      },
      {
        inputBytes: decodeInput({
          args: { request: { sources: [{ name: 'source', data: { hex: '7b7d' } }] } },
        }, { params: ['request'] }),
        expected: '{"sources":[{"data":"e30","name":"source"}]}',
      },
    ];
    for (const { inputBytes, expected } of cases) {
      const actual = spawnSubprocessJsonInvoke({
        executable,
        args: [],
        cwd: tempDir,
        moduleName: 'filesystem',
        label: 'json_line_driver canonical input fixture',
        method: 'replace',
        inputBytes,
        timeout: 30_000,
      });
      assert.equal(actual, expected);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('真实单次 child 的 typed JSON 响应在比较边界无损转换且 value 保持 BigInt', () => {
  verifyResult(spawnSubprocessJsonInvoke({ ...options, method: 'read', inputBytes: new Uint8Array() }));
});

test('真实持久 child 的 typed JSON 响应复用同一比较边界', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({ ...options, deadline: Date.now() + 5000 });
  try {
    verifyResult(await invoker.invoke('read', new Uint8Array()));
    verifyResult(await invoker.invoke('read', new Uint8Array()));
  } finally {
    await invoker.close();
  }
});

function compileJsonLineDriverFixture(tempDir, source, executable) {
  return runNativeFixture({
    cwd: tempDir,
    sources: [source],
    includeDirectories: [repoRoot, resolve(repoRoot, 'cpp/runtime'), resolve(repoRoot, 'cpp/core/ofstd')],
    output: executable,
    label: 'json_line_driver canonical input fixture',
    compileTimeout: 60_000,
    runTimeout: 30_000,
  });
}
