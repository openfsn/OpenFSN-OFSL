import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  buildV2CppOwnerJsonSupport,
} from '../../scripts/generator/lib/emit-context-sdk-v2-canonical-support.mjs';
import {
  buildV2CppSdkMethodBody,
} from '../../scripts/generator/lib/emit-context-sdk-v2-methods.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { repoRoot } from '../migration/v2/inventoryModel.mjs';

const context = {
  moduleName: 'transport_module',
  namedTypeModels: {},
};

test('v2 C++ SDK canonical helper 必须全限定到 ::openfsn，不依赖 public owner namespace', () => {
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

  assert.match(source, /::openfsn::encodeCanonicalJson\(options, ofsl_options_json_\)/,
    'canonical encode 必须全限定到共享零异常 ::openfsn::encodeCanonicalJson');
  assert.doesNotMatch(source, /(^|\s)ofsl_v2::encode\(/,
    'canonical encode 不得保留旧 ofsl_v2 命名空间');
});

test('v2 C++ SDK union wire 必须限定到 module detail namespace，composite return 复用 ::openfsn::decodeCanonicalJson', () => {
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
  assert.match(inputSource, /::openfsn::transport_module::detail::encodeEnvelopeWire\(value, ofsl_value_wire_\)/,
    'union wire encode 必须限定到 module detail namespace');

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
  assert.match(outputSource, /::openfsn::decodeCanonicalJson<::openfsn::String>\(/,
    'composite return decode 必须限定到共享 ::openfsn::decodeCanonicalJson');
  assert.doesNotMatch(`${inputSource}\n${outputSource}`, /(^|\s)ofsl_v2::(?:encode|decode)/,
    'union 与 return 路径不得出现旧 ofsl_v2 别名');
});

test('v2 C++ SDK public owner namespace 与 module namespace 不同仍可在零异常下真实编译运行', { timeout: 120_000 }, () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'v2-cpp-canonical-namespace'], 'compile');
  const source = resolve(tempDir, 'namespace_fixture.cpp');
  const executable = resolve(tempDir, process.platform === 'win32' ? 'namespace_fixture.exe' : 'namespace_fixture');
  const ownerPart = { owner: 'fixture.Options', cppNamespace: 'fixture', className: 'Options' };
  const support = buildV2CppOwnerJsonSupport(ownerPart, {
    moduleName: context.moduleName,
    serviceName: 'Transport',
    cppSdkNeedsJson: true,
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
    .replaceAll('__V2_RESULT_RETURN_TYPE__', '::openfsn::Status')
    .replaceAll('__V2_VALUE_TYPE__', 'void')
    .replaceAll('__V2_OWNER_CLASS__', 'Owner')
    .replaceAll('__V2_METHOD__', 'apply')
    .replaceAll('__V2_PARAM_LIST__', 'const Options& options');
  writeFileSync(source, [
    '#include "ofsn_cpp_json.hpp"',
    '#include <cstdlib>',
    '',
    'extern "C" {',
    'void* ofsn_alloc(uint64_t size) { return std::malloc(size == 0U ? 1U : static_cast<size_t>(size)); }',
    'void ofsn_free(void* ptr) { std::free(ptr); }',
    'void* ofsn_realloc(void* ptr, uint64_t size) { return std::realloc(ptr, size == 0U ? 1U : static_cast<size_t>(size)); }',
    'const char* ofsn_status_name_get(ofsn_status_t) { return "OFSN_OK"; }',
    'const char* ofsn_status_message_get(ofsn_status_t) { return "ok"; }',
    'ofsn_status_t ofsn_transport_apply(const uint8_t* data, uint64_t len) noexcept {',
    '  return (data != nullptr && len > 0U) ? OFSN_OK : OFSN_ERR_INVALID_ARG;',
    '}',
    '}',
    '',
    'namespace openfsn::fixture {',
    'struct Options { int32_t value{}; };',
    'class Owner final {',
    'public:',
    '  static ::openfsn::Status apply(const Options& options) noexcept;',
    '};',
    '}',
    '',
    support,
    '',
    'namespace openfsn::fixture {',
    body,
    '}',
    '',
    'int main() { return openfsn::fixture::Owner::apply({7}).ok() ? 0 : 1; }',
    '',
  ].join('\n'), 'utf8');

  try {
    const includes = [resolve(repoRoot, 'cpp/runtime')];
    const compiler = ['clang++', 'g++', 'c++'].find((cmd) => {
      const probe = runReleaseProcess(cmd, ['--version'], { windowsHide: true });
      return !probe.error && probe.status === 0;
    });
    let compile;
    if (compiler) {
      compile = runReleaseProcess(compiler, [
        '-std=c++20', '-fno-exceptions', '-Wall', '-Wextra', '-Werror',
        ...includes.flatMap((dir) => ['-I', dir]), source, '-o', executable,
      ], { cwd: tempDir, windowsHide: true, timeout: 60_000 });
    } else {
      const tools = resolveNativeTools({ allowMissing: true });
      assert.ok(tools.vcvars, '无可用 C++20 编译器');
      const quote = (value) => (/[\s&()^]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
      const args = ['/nologo', '/std:c++20', '/EHs-c-', '/D_HAS_EXCEPTIONS=0', '/utf-8', '/W4', '/WX',
        ...includes.map((dir) => `/I${dir}`), source, `/Fe:${executable}`];
      compile = runWithVcvars({ vcvars: tools.vcvars, cwd: tempDir, commands: [`cl.exe ${args.map(quote).join(' ')}`],
        label: 'v2 C++ canonical namespace fixture', timeout: 60_000, temporaryDirectory: tempDir });
    }
    assert.equal(compile.status, 0,
      `中性 public owner namespace fixture 编译失败：${compile.stderr ?? compile.stdout ?? ''}`);
    const run = runReleaseProcess(executable, [], { cwd: tempDir, windowsHide: true, timeout: 30_000 });
    assert.equal(run.status, 0,
      `中性 public owner namespace fixture 运行失败：${run.stderr ?? run.stdout ?? ''}`);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});
