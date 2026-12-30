// WHY：真实编译并运行完整形状矩阵，防止 Generator 只在某个业务模块碰巧通过。
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { repoRoot } from '../migration/v2/inventoryModel.mjs';

test('v2 C++ canonical adapter 必须闭合 direct/nested/anonymous、容器、enum、alias 与预算', () => {
  const failures = [];
  const context = buildEmitContext({
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
    idl: nestedStructFixture(),
    requestedModuleName: 'nested_core_fixture',
    sdkSurface: 'NestedCoreFixture',
    sdkTargetIds: [],
  }, failures);
  assert.deepEqual(failures, []);

  const adapter = context.cppCanonicalJsonAdapter;
  const repeatFailures = [];
  const repeatContext = buildEmitContext({
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
    idl: nestedStructFixture(),
    requestedModuleName: 'nested_core_fixture',
    sdkSurface: 'NestedCoreFixture',
    sdkTargetIds: [],
  }, repeatFailures);
  assert.deepEqual(repeatFailures, []);
  assert.deepEqual(repeatContext.cppCanonicalJsonAdapter, adapter,
    '相同 IDL 的复杂 canonical adapter 必须两次生成字节稳定');
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'nested-named-struct-core-adapter'], 'compile');
  const generatedDir = resolve(tempDir, 'dist/cpp/nested_core_fixture');
  const coreDir = resolve(tempDir, 'cpp/core/nested_core_fixture');
  const ofstdDir = resolve(tempDir, 'cpp/core/ofstd');
  const cApiDir = resolve(tempDir, 'cpp/c_api');
  mkdirSync(generatedDir, { recursive: true });
  mkdirSync(coreDir, { recursive: true });
  mkdirSync(ofstdDir, { recursive: true });
  mkdirSync(cApiDir, { recursive: true });
  const renderedFailures = [];
  writeFileSync(resolve(generatedDir, 'nested_core_fixture_c_api.cpp'),
    renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, renderedFailures), 'utf8');
  writeFileSync(resolve(generatedDir, 'nested_core_fixture_canonical_adapter.cpp'),
    renderTemplate('generator/templates/cpp_core/canonical_adapter.cpp.ejs', context, renderedFailures), 'utf8');
  writeFileSync(resolve(cApiDir, 'ofsn_nested_core_fixture.h'),
    renderTemplate('generator/templates/c_api/header.ejs', context, renderedFailures), 'utf8');
  assert.deepEqual(renderedFailures, []);
  writeFileSync(resolve(ofstdDir, 'ofstd_canonical_json.h'),
    `#include "${resolve(repoRoot, 'cpp/core/ofstd/ofstd_canonical_json.h').replaceAll('\\', '/')}"\n`, 'utf8');
  writeFileSync(resolve(coreDir, 'nested_core_fixture_core.h'), `
#pragma once
#include <cstdint>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace ofsl::nested_core_fixture {
enum class RuntimeMode : std::int32_t { first = 1, second = 2 };
struct RuntimeLeaf final { std::optional<std::uint64_t> size; };
struct Report final {
  std::int8_t narrow;
  std::uint64_t count;
  RuntimeMode mode;
  RuntimeLeaf nested;
  std::optional<std::vector<RuntimeLeaf>> items;
  std::set<std::uint16_t> codes;
  std::map<std::string, std::optional<RuntimeLeaf>> lookup;
};
using Leaf = RuntimeLeaf;
}
`, 'utf8');
  const source = resolve(tempDir, 'nested_named_struct.cpp');
  const executable = resolve(tempDir, process.platform === 'win32'
    ? 'nested_named_struct.exe'
    : 'nested_named_struct');
  writeFileSync(source, `
#include "nested_core_fixture_core.h"
#include "cpp/runtime/ofsn_status.h"
#include "cpp/core/ofstd/ofstd_canonical_json.h"

namespace ofsl::nested_core_fixture {
ofsn_status_t generatedCanonicalDecodeReport(
    const std::uint8_t*, std::uint64_t, Report*, const ofsl::ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalDecodeReport(const std::uint8_t*, std::uint64_t, Report*) noexcept;
ofsn_status_t generatedCanonicalEncodeReport(
    const Report&, std::uint8_t*, std::uint64_t, std::uint64_t*, const ofsl::ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalEncodeReport(
    const Report&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalDecodeEntriesResult(
    const std::uint8_t*, std::uint64_t, std::vector<Leaf>*, const ofsl::ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalEncodeEntriesResult(
    const std::vector<Leaf>&, std::uint8_t*, std::uint64_t, std::uint64_t*,
    const ofsl::ofstd::JsonBudget&) noexcept;
}

int main() {
  using namespace ofsl::nested_core_fixture;
  Report input{
      -8,
      9'007'199'254'740'993ULL,
      RuntimeMode::second,
      RuntimeLeaf{7},
      std::vector<RuntimeLeaf>{RuntimeLeaf{9'007'199'254'740'993ULL}},
      std::set<std::uint16_t>{2, 9},
      std::map<std::string, std::optional<RuntimeLeaf>>{{"known", RuntimeLeaf{11}}, {"none", std::nullopt}}};
  std::uint64_t length = 0;
  const ofsl::ofstd::JsonBudget sufficient{65'536, 8'192, 8, 4'096};
  const ofsl::ofstd::JsonBudget tooShallow{65'536, 8'192, 2, 4'096};
  if (generatedCanonicalEncodeReport(input, nullptr, 0, &length, tooShallow) != OFSN_ERR_INVALID_ARG) return 1;
  if (generatedCanonicalEncodeReport(input, nullptr, 0, &length, sufficient) != OFSN_OK) return 2;
  std::vector<std::uint8_t> bytes(static_cast<std::size_t>(length));
  if (generatedCanonicalEncodeReport(input, bytes.data(), length, &length, sufficient) != OFSN_OK) return 3;
  Report output{};
  if (generatedCanonicalDecodeReport(bytes.data(), length, &output, tooShallow) != OFSN_ERR_INVALID_ARG) return 4;
  if (generatedCanonicalDecodeReport(bytes.data(), length, &output, sufficient) != OFSN_OK) return 5;
  if (output.narrow != input.narrow || output.count != input.count || output.mode != input.mode
      || output.nested.size != input.nested.size || output.codes != input.codes
      || output.lookup.size() != 2 || output.lookup.at("none").has_value()
      || !output.items.has_value() || output.items->size() != 1
      || (*output.items)[0].size != (*input.items)[0].size) return 6;
  std::uint64_t legacyLength = 0;
  if (generatedCanonicalEncodeReport(input, nullptr, 0, &legacyLength) != OFSN_OK || legacyLength != length) return 7;
  Report legacyOutput{};
  if (generatedCanonicalDecodeReport(bytes.data(), length, &legacyOutput) != OFSN_OK
      || legacyOutput.count != input.count) return 8;
  std::vector<Leaf> anonymousInput{RuntimeLeaf{13}};
  std::uint64_t anonymousLength = 0;
  if (generatedCanonicalEncodeEntriesResult(anonymousInput, nullptr, 0, &anonymousLength, sufficient) != OFSN_OK) return 9;
  std::vector<std::uint8_t> anonymousBytes(static_cast<std::size_t>(anonymousLength));
  if (generatedCanonicalEncodeEntriesResult(
          anonymousInput, anonymousBytes.data(), anonymousLength, &anonymousLength, sufficient) != OFSN_OK) return 10;
  std::vector<Leaf> anonymousOutput;
  if (generatedCanonicalDecodeEntriesResult(
          anonymousBytes.data(), anonymousLength, &anonymousOutput, sufficient) != OFSN_OK
      || anonymousOutput.size() != 1 || anonymousOutput[0].size != anonymousInput[0].size) return 11;
  return 0;
}
  `, 'utf8');

  try {
    const result = runNativeFixture({
      cwd: tempDir,
      sources: [
        source,
        resolve(generatedDir, 'nested_core_fixture_canonical_adapter.cpp'),
        resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
      ],
      includeDirectories: [repoRoot, coreDir, cApiDir, resolve(repoRoot, 'cpp/runtime')],
      output: executable,
      label: '嵌套 named struct canonical adapter',
      compileTimeout: 60_000,
      runTimeout: 30_000,
    });
    assert.equal(result.compile.status, 0, subprocessFailure('fixture 编译失败', result.compile));
    assert.ok(result.run, 'fixture 编译成功后必须真实运行');
    assert.equal(result.run.status, 0, subprocessFailure('fixture 运行失败', result.run));
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('canonical-only 稳定入口必须可链接既有 filesystem_io generated bridge', () => {
  const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
  const idl = JSON.parse(readFileSync(resolve(repoRoot, registry.modules.filesystem_io.idl), 'utf8'));
  const failures = [];
  const context = buildEmitContext({
    coreBinding: registry.modules.filesystem_io.coreBinding,
    deliveryProfile: 'test_fixture',
    idl,
    requestedModuleName: 'filesystem_io',
    sdkSurface: registry.modules.filesystem_io.sdkSurface,
    sdkTargetIds: [],
  }, failures);
  assert.deepEqual(failures, []);

  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'canonical-adapter-stable-entry'], 'filesystem_io');
  const generatedDir = resolve(tempDir, 'dist/cpp/filesystem_io');
  const coreDir = resolve(tempDir, 'cpp/core/filesystem_io');
  const ofstdDir = resolve(tempDir, 'cpp/core/ofstd');
  const cApiDir = resolve(tempDir, 'cpp/c_api');
  for (const directory of [generatedDir, coreDir, ofstdDir, cApiDir]) {
    mkdirSync(directory, { recursive: true });
  }
  const renderedFailures = [];
  writeFileSync(resolve(generatedDir, 'filesystem_io_c_api.cpp'),
    renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, renderedFailures), 'utf8');
  writeFileSync(resolve(generatedDir, 'filesystem_io_canonical_adapter.cpp'),
    renderTemplate('generator/templates/cpp_core/canonical_adapter.cpp.ejs', context, renderedFailures), 'utf8');
  writeFileSync(resolve(cApiDir, 'ofsn_filesystem_io.h'),
    renderTemplate('generator/templates/c_api/header.ejs', context, renderedFailures), 'utf8');
  assert.deepEqual(renderedFailures, []);
  writeFileSync(resolve(ofstdDir, 'ofstd_canonical_json.h'),
    `#include "${resolve(repoRoot, 'cpp/core/ofstd/ofstd_canonical_json.h').replaceAll('\\', '/')}"\n`, 'utf8');
  writeFileSync(resolve(coreDir, 'filesystem_io_core.h'),
    `#include "${resolve(repoRoot, 'cpp/core/filesystem_io/filesystem_io_core.h').replaceAll('\\', '/')}"\n`, 'utf8');
  const source = resolve(tempDir, 'filesystem_bridge.cpp');
  const executable = resolve(tempDir, process.platform === 'win32' ? 'filesystem_bridge.exe' : 'filesystem_bridge');
  writeFileSync(source, `
#include "cpp/core/filesystem_io/filesystem_io_core.h"
#include "cpp/runtime/ofsn_status.h"

#include <cstdint>
#include <cstring>

namespace ofsl::filesystem_io {
ofsn_status_t generatedCanonicalDecodePathRequest(
    const std::uint8_t*, std::uint64_t, PathRequest*) noexcept;
}

int main() {
  constexpr char input[] = "{\\\"uri\\\":\\\"datafile://fixture\\\"}";
  ofsl::filesystem_io::PathRequest output{};
  const auto status = ofsl::filesystem_io::generatedCanonicalDecodePathRequest(
      reinterpret_cast<const std::uint8_t*>(input), std::strlen(input), &output);
  return status == OFSN_OK && output.uri == "datafile://fixture" ? 0 : 1;
}
`, 'utf8');

  try {
    const result = runNativeFixture({
      cwd: tempDir,
      sources: [
        source,
        resolve(generatedDir, 'filesystem_io_canonical_adapter.cpp'),
        resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
      ],
      includeDirectories: [repoRoot, cApiDir, resolve(repoRoot, 'cpp/runtime')],
      output: executable,
      label: 'filesystem canonical-only stable entry',
      compileTimeout: 60_000,
      runTimeout: 30_000,
    });
    assert.equal(result.compile.status, 0, subprocessFailure('filesystem stable entry 编译失败', result.compile));
    assert.ok(result.run, 'filesystem stable entry 编译后必须真实运行');
    assert.equal(result.run.status, 0, subprocessFailure('filesystem stable entry运行失败', result.run));
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

function nestedStructFixture() {
  return {
    encoding: { composite: 'utf8_json' },
    errors: { values: [] },
    idlVersion: '2.0.0',
    module: 'nested_core_fixture',
    namespace: 'ofsl.nested_core_fixture',
    types: {
      Leaf: {
        action: 'add',
        exposure: 'value_type',
        fields: [{ name: 'size', type: { item: { type: 'uint64' }, type: 'optional' } }],
        kind: 'struct',
        publicOwner: 'nested_core_fixture.Leaf',
      },
      Report: {
        action: 'add',
        exposure: 'value_type',
        fields: [
          { name: 'narrow', type: { type: 'int8' } },
          { name: 'count', type: { type: 'uint64' } },
          { name: 'mode', type: { type: 'Mode' } },
          { name: 'nested', type: { type: 'Leaf' } },
          { name: 'items', type: { item: { items: { type: 'Leaf' }, type: 'array' }, type: 'optional' } },
          { name: 'codes', type: { items: { type: 'SmallCode' }, type: 'set' } },
          {
            name: 'lookup',
            type: {
              key: { type: 'string' },
              type: 'map',
              value: { item: { type: 'Leaf' }, type: 'optional' },
            },
          },
        ],
        kind: 'struct',
        publicOwner: 'nested_core_fixture.Report',
      },
      Mode: {
        action: 'add',
        exposure: 'value_type',
        kind: 'enum',
        publicOwner: 'nested_core_fixture.Mode',
        values: [{ name: 'FIRST', value: 1 }, { name: 'SECOND', value: 2 }],
      },
      SmallCode: {
        action: 'add',
        carrier: { type: 'uint16' },
        exposure: 'private_type',
        kind: 'alias',
        target: { type: 'uint16' },
      },
    },
    services: {
      Inspector: {
        functions: {
          report: {
            action: 'add',
            attributes: { async: false, requires: [], thread_safe: true },
            cSymbol: 'ofsn_nested_info',
            errors: [],
            exposure: 'portable_api',
            generatedCoreAnchor: 'ofsl::nested_core_fixture::report',
            params: [{ name: 'input', type: { type: 'Report' } }],
            publicMethod: 'report',
            publicOwner: 'nested_core_fixture.Inspector',
            publicSubject: 'nested',
            publicVerb: 'info',
            returns: { type: 'Report' },
          },
          entries: {
            action: 'add',
            attributes: { async: false, requires: [], thread_safe: true },
            cSymbol: 'ofsn_nested_list',
            errors: [],
            exposure: 'portable_api',
            generatedCoreAnchor: 'ofsl::nested_core_fixture::entries',
            params: [],
            publicMethod: 'entries',
            publicOwner: 'nested_core_fixture.Inspector',
            publicSubject: 'nested',
            publicVerb: 'list',
            returns: { items: { type: 'Leaf' }, type: 'array' },
          },
        },
      },
    },
  };
}

function subprocessFailure(label, result) {
  return [label, result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n');
}
