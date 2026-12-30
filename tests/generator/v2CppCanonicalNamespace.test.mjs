import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  buildV2CppCanonicalSupport,
  buildV2CppSdkMethodBody,
} from '../../scripts/generator/lib/emit-context-sdk-v2-methods.mjs';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { repoRoot } from '../migration/v2/inventoryModel.mjs';

const context = {
  moduleName: 'transport_module',
  namedTypeModels: {},
};

test('v2 C++ SDK canonical helper 必须限定到 module namespace，而非 public owner namespace', () => {
  const source = buildV2CppSdkMethodBody(
    { publicOwner: 'fixture.Owner' },
    {
      cName: 'ofsn_transport_apply',
      params: [{
        name: 'options',
        cName: 'options',
        marshalKind: 'buffer',
        abiKind: 'utf8_json',
      }],
      returns: { abiKind: 'void', logicalType: { type: 'void' } },
    },
    context,
  );

  assert.match(source, /::openfsn::transport_module::ofsl_v2::encode\(options\)/,
    'canonical encode 必须引用 module namespace 的唯一 support owner');
  assert.doesNotMatch(source, /(^|\s)ofsl_v2::encode\(options\)/,
    'canonical encode 不得依赖 public owner namespace 中的未限定别名');
});

test('v2 C++ SDK union wire 与 composite return 必须复用同一 module canonical namespace', () => {
  const inputSource = buildV2CppSdkMethodBody(
    { publicOwner: 'fixture.Owner' },
    {
      cName: 'ofsn_transport_apply',
      params: [{
        name: 'value',
        cName: 'value',
        marshalKind: 'union',
        abiKind: 'union',
        unionModel: { className: 'Envelope' },
      }],
      returns: { abiKind: 'void', logicalType: { type: 'void' } },
    },
    context,
  );
  assert.match(inputSource, /::openfsn::transport_module::ofsl_v2::encodeEnvelopeWire\(value\)/,
    'union wire encode 必须限定到 module namespace');

  const outputSource = buildV2CppSdkMethodBody(
    { publicOwner: 'fixture.Owner' },
    {
      cName: 'ofsn_transport_read',
      params: [],
      returns: {
        abiKind: 'utf8_json',
        logicalType: { type: 'string' },
        cDecls: ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len'],
      },
    },
    context,
  );
  assert.match(outputSource, /::openfsn::transport_module::ofsl_v2::decode<std::string>\(out\)/,
    'composite return decode 必须限定到 module namespace');
  assert.doesNotMatch(`${inputSource}\n${outputSource}`, /(^|\s)ofsl_v2::(?:encode|decode)/,
    'union 与 return 路径不得出现未限定 canonical helper');
});

test('v2 C++ SDK public owner namespace 与 module namespace 不同仍可真实编译', { timeout: 120_000 }, () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'v2-cpp-canonical-namespace'], 'compile');
  const source = resolve(tempDir, 'namespace_fixture.cpp');
  const executable = resolve(tempDir, process.platform === 'win32' ? 'namespace_fixture.exe' : 'namespace_fixture');
  const support = buildV2CppCanonicalSupport({
    moduleName: context.moduleName,
    serviceName: 'Transport',
    idl: { services: { Transport: { functions: {} } } },
    namedTypeModels: {
      Options: {
        name: 'Options',
        kind: 'struct',
        publicOwner: 'fixture.Options',
        fields: [{ name: 'value', logicalType: { type: 'int32' } }],
      },
    },
    operationModels: [],
  });
  const body = buildV2CppSdkMethodBody(
    { publicOwner: 'fixture.Owner' },
    {
      cName: 'ofsn_transport_apply',
      params: [{
        name: 'options',
        cName: 'options',
        marshalKind: 'buffer',
        abiKind: 'utf8_json',
      }],
      returns: { abiKind: 'void', logicalType: { type: 'void' } },
    },
    { ...context, namedTypeModels: { Options: { kind: 'struct', publicOwner: 'fixture.Options', fields: [] } } },
  )
    .replaceAll('__V2_RETURN_TYPE__', 'void')
    .replaceAll('__V2_OWNER_CLASS__', 'Owner')
    .replaceAll('__V2_METHOD__', 'apply')
    .replaceAll('__V2_PARAM_LIST__', 'const Options& options');
  writeFileSync(source, [
    '#include "cpp/runtime/ofsn_runtime.h"',
    '#include <cstdint>',
    '#include <map>',
    '#include <optional>',
    '#include <stdexcept>',
    '#include <string>',
    '#include <set>',
    '#include <vector>',
    '',
    'namespace openfsn::fixture {',
    'struct Options { std::int32_t value = 0; };',
    '}',
    '',
    'namespace openfsn::transport_module {',
    'class OFSLError final : public std::runtime_error {',
    'public:',
    '  explicit OFSLError(ofsn_status_t code) : std::runtime_error("fixture"), code(code) {}',
    '  ofsn_status_t code;',
    '};',
    '}',
    '',
    'namespace openfsn::fixture {',
    'using ::openfsn::transport_module::OFSLError;',
    'class Owner final {',
    'public:',
    '  static void apply(const Options& options);',
    '};',
    '}',
    '',
    'extern "C" ofsn_status_t ofsn_transport_apply(const std::uint8_t*, std::uint64_t) noexcept { return OFSN_OK; }',
    '',
    support,
    '',
    'namespace openfsn::fixture {',
    body,
    '}',
    '',
    'int main() { openfsn::fixture::Owner::apply({7}); return 0; }',
    '',
  ].join('\n'), 'utf8');

  try {
    const result = runNativeFixture({
      cwd: tempDir,
      sources: [source, resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp')],
      includeDirectories: [repoRoot, resolve(repoRoot, 'cpp/core/ofstd')],
      output: executable,
      label: 'v2 C++ canonical namespace fixture',
      compileTimeout: 60_000,
      runTimeout: 30_000,
    });
    assert.equal(result.compile.status, 0,
      `中性 public owner namespace fixture 编译失败：${result.compile.stderr ?? result.compile.stdout ?? ''}`);
    assert.equal(result.run?.status, 0,
      `中性 public owner namespace fixture 运行失败：${result.run?.stderr ?? result.run?.stdout ?? ''}`);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});
