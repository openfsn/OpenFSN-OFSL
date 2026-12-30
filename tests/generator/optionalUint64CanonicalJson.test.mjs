import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { expandV2TsSdkOwnerPlans, renderV2TsSdkOwnerPlans } from '../../scripts/generator/lib/ts-sdk-sharding.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const U64_ABOVE_SAFE_INTEGER = 9007199254740993n;
const repoRoot = resolve(import.meta.dirname, '..', '..');

test('v2 generated TS/WASM facade 保真解析 optional uint64 超过 2^53 与 null', async () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'optional-uint64'], 'fixture');
  try {
    const { context, memoryInfoOwnerPlan, memoryOwnerPlan, canonicalTypesPlan } = buildFixtureContext(tempDir);
    const failures = [];
    const renderPlan = (plan) => renderV2TsSdkOwnerPlans(plan, context, failures, { generatedRoot: tempDir });
    const memoryOwnerArtifacts = renderPlan(memoryOwnerPlan);
    const memoryInfoOwnerArtifacts = renderPlan(memoryInfoOwnerPlan);
    const canonicalTypesArtifacts = renderPlan(canonicalTypesPlan);
    assert.deepEqual(failures, [], '通用 optional uint64 fixture 必须经正式 owner plan 可渲染');
    assert.equal(memoryOwnerArtifacts.length, 1, 'Memory fixture 必须保持单个真实 owner artifact');
    assert.equal(memoryInfoOwnerArtifacts.length, 1, 'MemoryInfo fixture 必须保持单个真实 owner artifact');
    assert.equal(canonicalTypesArtifacts.length, 1, 'fixture 必须渲染唯一内部 canonical JSON 类型表');
    const source = memoryOwnerArtifacts[0].text;
    const typeSource = memoryInfoOwnerArtifacts[0].text;
    const canonicalTypesSource = canonicalTypesArtifacts[0].text;
    const canonicalJsonModuleSpecifier = memoryOwnerPlan.templateContext.tsSdkOwnerPart.canonicalJsonModuleSpecifier;
    assert.equal(canonicalTypesPlan.relativeOutputPath,
      'dist/ts/u64_optional_fixture/owners/_internal/CanonicalJsonTypes.ts',
      'fixture 必须使用正式内部 canonical JSON 类型表路径');
    assert.equal(typeof canonicalJsonModuleSpecifier, 'string', 'owner plan 必须生成 canonical JSON module specifier');
    assert.ok(canonicalJsonModuleSpecifier.length > 0, 'canonical JSON module specifier 不得为空');
    assert.ok(source.includes(`from '${canonicalJsonModuleSpecifier}'`),
      'Memory owner 必须使用正式 plan 生成的 canonical JSON module specifier');
    assert.match(canonicalTypesSource, /MemoryInfo/u, 'canonical JSON 类型表必须包含 fixture 的 MemoryInfo 描述');
    assert.match(typeSource, /readonly sizeBytes!: bigint \| null;/u,
      '生成的 TS public field 必须保留 bigint|null');
    assert.match(source, /decodeOfslCanonicalJson\(\{"type":"MemoryInfo"\}/u,
      '生成的 WASM facade 必须将返回 bytes 委托给 canonical JSON decoder');

    const calls = [];
    const responses = [
      new TextEncoder().encode('{"sizeBytes":"9007199254740993"}'),
      new TextEncoder().encode('{"sizeBytes":null}'),
    ];
    globalThis.__ofslOptionalUint64Wasm = {
      async callNoHandle(symbol, args, resultSpec) {
        calls.push({ symbol, args, resultSpec });
        return responses.shift();
      },
    };
    const generated = await importGeneratedOwner(source, canonicalJsonModuleSpecifier, canonicalTypesSource, tempDir);
    const first = await generated.Memory.info();
    const second = await generated.Memory.info();

    assert.equal(first.sizeBytes, U64_ABOVE_SAFE_INTEGER,
      'WASM canonical JSON 的大 uint64 必须以 bigint 保留完整值');
    assert.equal(typeof first.sizeBytes, 'bigint');
    assert.equal(second.sizeBytes, null, 'optional uint64 的 JSON null 必须保持 null');
    assert.deepEqual(calls, [
      {
        symbol: 'ofsn_memory_info',
        args: [],
        resultSpec: { kind: 'utf8_json', optional: false },
      },
      {
        symbol: 'ofsn_memory_info',
        args: [],
        resultSpec: { kind: 'utf8_json', optional: false },
      },
    ], '生成 facade 必须通过既有通用 WASM JSON 调用入口');
  } finally {
    delete globalThis.__ofslOptionalUint64Wasm;
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

function buildFixtureContext(outputRoot) {
  const idl = {
    encoding: { composite: 'utf8_json' },
    errors: { values: [] },
    idlVersion: '2.0.0',
    module: 'u64_optional_fixture',
    namespace: 'ofsl.u64_optional_fixture',
    types: {
      MemoryInfo: {
        action: 'add',
        exposure: 'value_type',
        fields: [{
          name: 'sizeBytes',
          type: { item: { type: 'uint64' }, type: 'optional' },
        }],
        kind: 'struct',
        publicOwner: 'u64_optional_fixture.MemoryInfo',
      },
    },
    services: {
      Memory: {
        functions: {
          info: {
            action: 'add',
            attributes: { async: false, requires: [], thread_safe: true },
            cSymbol: 'ofsn_memory_info',
            errors: [],
            exposure: 'portable_api',
            generatedCoreAnchor: 'ofsl::u64_optional_fixture::info',
            params: [],
            publicMethod: 'info',
            publicOwner: 'u64_optional_fixture.Memory',
            publicSubject: 'memory',
            publicVerb: 'info',
            returns: { type: 'MemoryInfo' },
          },
        },
      },
    },
  };
  const failures = [];
  const context = buildEmitContext({
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
    idl,
    requestedModuleName: 'u64_optional_fixture',
    sdkSurface: 'U64OptionalFixture',
    sdkTargetIds: ['ts'],
  }, failures);
  assert.deepEqual(failures, [], '通用 optional uint64 fixture 上下文必须可构造');
  const memoryOwner = context.tsSdkOwnerParts.find((part) => part.owner === 'u64_optional_fixture.Memory');
  const memoryInfoOwner = context.tsSdkOwnerParts.find((part) => part.owner === 'u64_optional_fixture.MemoryInfo');
  assert.ok(memoryOwner, 'fixture 必须生成 Memory owner 分片');
  assert.ok(memoryInfoOwner, 'fixture 必须生成 MemoryInfo owner 分片');
  const basePlan = {
    templatePath: 'generator/templates/ts_sdk/sdk.ejs',
    relativeOutputPath: 'dist/ts/u64_optional_fixture/sdk.ts',
    outputPath: resolve(outputRoot, 'dist/ts/u64_optional_fixture/sdk.ts'),
    moduleName: 'u64_optional_fixture',
    isV2: true,
    deliveryProfile: 'test_fixture',
  };
  const plans = expandV2TsSdkOwnerPlans([basePlan], context, outputRoot, failures, { generatedRoot: outputRoot });
  const memoryOwnerPlan = plans.find((plan) => plan.templateContext?.tsSdkOwnerPart?.owner === 'u64_optional_fixture.Memory');
  const memoryInfoOwnerPlan = plans.find((plan) => plan.templateContext?.tsSdkOwnerPart?.owner === 'u64_optional_fixture.MemoryInfo');
  const canonicalTypesPlan = plans.find((plan) => plan.templateContext?.tsSdkOwnerPart?.shardMode === 'canonical');
  assert.ok(memoryOwnerPlan, '正式 owner plan 必须保留 Memory owner 分片');
  assert.ok(memoryInfoOwnerPlan, '正式 owner plan 必须保留 MemoryInfo owner 分片');
  assert.ok(canonicalTypesPlan, '正式 owner plan 必须包含内部 canonical JSON 类型表');
  return { context, memoryInfoOwnerPlan, memoryOwnerPlan, canonicalTypesPlan };
}

async function importGeneratedOwner(source, canonicalJsonModuleSpecifier, canonicalTypesSource, tempDir) {
  const runtimeStub = `
export { decodeOfslCanonicalJson, encodeOfslCanonicalJson } from ${JSON.stringify(
    import.meta.resolve('@openfsn/ofsl-runtime/canonicalJson'),
  )};
export class OFSLError extends Error {}
export async function loadOfslWasm() {
  return globalThis.__ofslOptionalUint64Wasm;
}
`;
  const runtimePath = resolve(tempDir, 'runtime-stub.mjs');
  const generatedPath = resolve(tempDir, 'Memory.mjs');
  const canonicalTypesPath = resolve(tempDir, 'CanonicalJsonTypes.mjs');
  writeFileSync(runtimePath, runtimeStub, 'utf8');
  const compilerOptions = { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 };
  const canonicalTypesOutput = ts.transpileModule(canonicalTypesSource, { compilerOptions });
  assert.deepEqual(canonicalTypesOutput.diagnostics, [], '生成的 canonical JSON 类型表必须可转译');
  writeFileSync(canonicalTypesPath, canonicalTypesOutput.outputText, 'utf8');
  const canonicalImport = `'${canonicalJsonModuleSpecifier}'`;
  assert.ok(source.includes(canonicalImport), '生成的 Memory owner 必须引用正式 canonical JSON 类型表');
  const rewritten = source
    .replaceAll("'@openfsn/ofsl-runtime'", JSON.stringify(pathToFileURL(runtimePath).href))
    .replaceAll(canonicalImport, JSON.stringify(pathToFileURL(canonicalTypesPath).href));
  const output = ts.transpileModule(rewritten, {
    compilerOptions,
  });
  assert.deepEqual(output.diagnostics, [], '生成的 TS owner 必须可转译');
  writeFileSync(generatedPath, output.outputText, 'utf8');
  return import(`${pathToFileURL(generatedPath).href}?fixture=${Date.now()}`);
}
