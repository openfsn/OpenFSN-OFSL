import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runCiProfile } from '@openfsn/codegen-kit';
import { buildCppSdkOwnerHeaderParts } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import { cAbiFunctionBody } from './lib/cAbiFunctionBody.mjs';
import {
  APPROVED_BINARY_ADDITIONS,
  APPROVED_NUMERIC_ADDITIONS,
} from './lib/ofstdNumericArtifactSpecs.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';
import { buildSourceTargetExpectation } from '../migration/v2/sourceTargetExpectation.mjs';

const sourceRoot = fileURLToPath(new URL('../..', import.meta.url));
const outputLayout = resolveRunnerLayout({ sourceRoot });

const registry = readJson('ofsl/registry/modules.json');
const sdkTargets = readJson('ofsl/registry/sdk-targets.json');
const frozenTargetRows = readTargetRows();
const sourceTargetExpectation = buildSourceTargetExpectation();
const numericFrozenMethods = ['convert', 'parse', 'format', 'unary', 'binary', 'compare', 'clamp'];
const binaryFrozenMethods = [
  'readNumeric', 'writeNumeric', 'inspectLengthPrefixedBytes', 'readLengthPrefixedBytes', 'writeLengthPrefixedBytes',
];
const approvedNumericAdditions = APPROVED_NUMERIC_ADDITIONS;
const approvedBinaryAdditions = APPROVED_BINARY_ADDITIONS.map((spec) => {
  const row = sourceTargetExpectation.rows.find((candidate) => candidate.rowId === spec.rowId);
  assert.ok(row, `缺少 G0 current-source-approval Binary row: ${spec.rowId}`);
  assert.equal(row.contractUnit, 'binary', `${spec.method} Source row 必须属于 binary`);
  assert.equal(row.kind, 'method', `${spec.method} Source row 必须是 method`);
  assert.equal(row.declarationId, `Binary.${spec.method}`, `${spec.method} Source declaration 漂移`);
  assert.equal(row.action, 'add', `${spec.method} 必须保持批准的 add action`);
  assert.equal(row.exposure, 'portable_api', `${spec.method} 必须保持批准的 portable exposure`);
  assert.equal(row.targetDeclarationId, spec.targetDeclarationId, `${spec.method} Source target declaration 漂移`);
  assert.equal(row.publicOwner, spec.publicOwner, `${spec.method} 必须保持批准的公开 owner`);
  assert.equal(row.cSymbol, spec.cSymbol, `${spec.method} 必须保持批准的 C symbol`);
  assert.equal(row.cppClass, spec.owner, `${spec.method} C++ owner 投影漂移`);
  assert.equal(row.cppMethod, spec.publicMethod ?? spec.method, `${spec.method} C++ method 投影漂移`);
  assert.equal(row.tsExport, spec.owner, `${spec.method} TypeScript owner 投影漂移`);
  assert.equal(row.packageExport, `binary/${spec.owner}`, `${spec.method} package export 投影漂移`);
  assert.equal(row.generatedCoreAnchor, spec.generatedCoreAnchor, `${spec.method} Core-facing anchor 漂移`);
  assert.equal(row.wasmExport, row.cSymbol, `${spec.method} WASM export 必须复用获批 C symbol`);
  assert.equal(row.reviewProvenance.isHistorical, false, `${spec.method} 必须来自当前批准行`);
  assert.equal(row.reviewProvenance.currentAuthority.authorityBasis,
    'docs/root/decision/0001-plan0042-g0-post-cutover-readback-contract-decision.md#structuredRules/policy/current-source-approval',
    `${spec.method} 必须由 G0 current-source-approval 覆盖`);
  return { ...spec, row };
});
const approvedNumericAdditionsWithRows = approvedNumericAdditions.map((spec) => {
  const owner = spec.owner ?? 'BigInt';
  const row = sourceTargetExpectation.rows.find((candidate) => candidate.rowId === spec.rowId);
  assert.ok(row, `缺少 G0 current-source-approval Numeric row: ${spec.rowId}`);
  assert.equal(row.contractUnit, 'numeric', `${spec.method} Source row 必须属于 numeric`);
  assert.equal(row.kind, 'method', `${spec.method} Source row 必须是 method`);
  assert.equal(row.declarationId, `Numeric.${spec.method}`, `${spec.method} Source declaration 漂移`);
  assert.equal(row.action, 'add', `${spec.method} 必须保持批准的 add action`);
  assert.equal(row.exposure, 'portable_api', `${spec.method} 必须保持批准的 portable exposure`);
  assert.equal(row.targetDeclarationId, spec.targetDeclarationId, `${spec.method} target declaration 漂移`);
  assert.equal(row.publicOwner, `numeric.${owner}`, `${spec.method} 必须保持批准的 ${owner} owner`);
  assert.equal(row.publicSubject, spec.publicSubject, `${spec.method} public subject 漂移`);
  assert.equal(row.publicVerb, spec.publicVerb, `${spec.method} public verb 漂移`);
  assert.equal(row.cSymbol, spec.cSymbol, `${spec.method} 必须保持批准的 C symbol`);
  assert.equal(row.cppClass, owner, `${spec.method} C++ owner 投影漂移`);
  assert.equal(row.cppMethod, spec.publicMethod, `${spec.method} C++ method 投影漂移`);
  assert.equal(row.tsExport, owner, `${spec.method} TypeScript owner 投影漂移`);
  assert.equal(row.packageExport, `numeric/${owner}`, `${spec.method} package export 投影漂移`);
  assert.equal(row.generatedCoreAnchor, spec.generatedCoreAnchor, `${spec.method} Core-facing anchor 漂移`);
  assert.equal(row.wasmExport, row.cSymbol, `${spec.method} WASM export 必须复用获批 C symbol`);
  assert.equal(row.reviewProvenance.isHistorical, false, `${spec.method} 必须来自当前批准行`);
  assert.equal(row.reviewProvenance.currentAuthority.authorityBasis,
    'docs/root/decision/0001-plan0042-g0-post-cutover-readback-contract-decision.md#structuredRules/policy/current-source-approval',
    `${spec.method} 必须由 G0 current-source-approval 覆盖`);
  return { ...spec, owner, row };
});
assert.deepEqual(
  sourceTargetExpectation.rows
    .filter((row) => row.contractUnit === 'numeric' && row.kind === 'method' && row.action === 'add')
    .map((row) => row.rowId).sort(),
  approvedNumericAdditions.map(({ rowId }) => rowId).sort(),
  '所有当前获批 numeric BigInt method additions 都必须进入 generated-artifact contract',
);
assert.deepEqual(
  sourceTargetExpectation.rows
    .filter((row) => row.contractUnit === 'binary' && row.kind === 'method' && row.action === 'add')
    .map((row) => row.rowId).sort(),
  approvedBinaryAdditions.map(({ rowId }) => rowId).sort(),
  '所有当前获批 binary method additions 都必须进入 generated-artifact contract',
);
const units = {
  numeric: {
    service: 'Numeric',
    frozenMethods: numericFrozenMethods,
    frozenMethodOwners: {
      convert: 'NumericConversion',
      parse: 'NumericText',
      format: 'NumericText',
      unary: 'NumericArithmetic',
      binary: 'NumericArithmetic',
      compare: 'NumericComparison',
      clamp: 'NumericArithmetic',
    },
    approvedAdditions: approvedNumericAdditionsWithRows,
    sourceMethods: [...numericFrozenMethods, ...approvedNumericAdditions.map(({ method }) => method)],
    owners: {
      NumericArithmetic: ['binary', 'clamp', 'unary'],
      NumericComparison: ['compare'],
      NumericConversion: ['convert'],
      NumericText: ['format', 'parse'],
      BigInt: approvedNumericAdditionsWithRows.filter(({ owner }) => owner === 'BigInt').map(({ publicMethod }) => publicMethod),
      Decimal: approvedNumericAdditionsWithRows.filter(({ owner }) => owner === 'Decimal').map(({ publicMethod }) => publicMethod),
    },
    enums: ['DecimalRoundingMode', 'NumericNotation', 'NumericOperation', 'NumericType'],
    carriers: {
      convert: ['source_type', 'source_payload', 'target_type', 'out_payload'],
      parse: ['text', 'text_len', 'target_type', 'radix', 'out_payload'],
      format: ['type', 'payload', 'radix', 'notation', 'precision', 'out_buf', 'out_cap', 'out_len'],
      unary: ['operation', 'type', 'value_payload', 'out_payload'],
      binary: ['operation', 'left_type', 'left_payload', 'right_type', 'right_payload', 'out_type', 'out_payload'],
      compare: ['left_type', 'left_payload', 'right_type', 'right_payload', 'out_order'],
      clamp: ['type', 'value_payload', 'minimum_payload', 'maximum_payload', 'out_payload'],
      ...Object.fromEntries(approvedNumericAdditions.map(({ method, carriers }) => [method, carriers])),
    },
  },
  math: {
    service: 'Math',
    frozenMethods: ['unary'],
    approvedAdditions: [
      {
        rowId: 'math:method:Math.elementaryUnary',
        method: 'elementaryUnary',
        targetDeclarationId: 'math.Math.elementaryUnary',
        publicOwner: 'math.Math',
        publicMethod: 'elementaryUnary',
        cSymbol: 'ofsn_math_elementary_unary_execute',
        owner: 'Math',
        generatedCoreAnchor: 'ofsl::math::elementaryUnary',
        carriers: ['operation', 'type', 'value_payload', 'out_payload'],
      },
      {
        rowId: 'math:method:Math.elementaryBinary',
        method: 'elementaryBinary',
        targetDeclarationId: 'math.Math.elementaryBinary',
        publicOwner: 'math.Math',
        publicMethod: 'elementaryBinary',
        cSymbol: 'ofsn_math_elementary_binary_execute',
        owner: 'Math',
        generatedCoreAnchor: 'ofsl::math::elementaryBinary',
        carriers: ['operation', 'type', 'left_payload', 'right_payload', 'out_payload'],
      },
    ].map((spec) => {
      const row = sourceTargetExpectation.rows.find((candidate) => candidate.rowId === spec.rowId);
      assert.ok(row, `缺少 G0 current-source-approval Math row: ${spec.rowId}`);
      assert.equal(row.contractUnit, 'math', `${spec.method} Source row 必须属于 math`);
      assert.equal(row.cSymbol, spec.cSymbol, `${spec.method} 必须保持批准的 C symbol`);
      assert.equal(row.generatedCoreAnchor, spec.generatedCoreAnchor, `${spec.method} Core-facing anchor 漂移`);
      return { ...spec, row };
    }),
    sourceMethods: ['unary', 'elementaryUnary', 'elementaryBinary'],
    owners: { Math: ['elementaryBinary', 'elementaryUnary', 'unary'] },
    enums: ['MathElementaryBinaryOperation', 'MathElementaryUnaryOperation', 'MathOperation', 'MathType'],
    carriers: {
      unary: ['operation', 'type', 'value_payload', 'out_payload'],
      elementaryUnary: ['operation', 'type', 'value_payload', 'out_payload'],
      elementaryBinary: ['operation', 'type', 'left_payload', 'right_payload', 'out_payload'],
    },
  },
  binary: {
    service: 'Binary',
    frozenMethods: binaryFrozenMethods,
    approvedAdditions: approvedBinaryAdditions,
    sourceMethods: [...binaryFrozenMethods, ...approvedBinaryAdditions.map(({ method }) => method)],
    owners: {
      BinaryReader: ['inspectLengthPrefixedBytes', 'readLengthPrefixedBytes', 'readNumeric'],
      BinaryWriter: ['writeLengthPrefixedBytes', 'writeNumeric'],
      Compression: approvedBinaryAdditions.filter(({ owner }) => owner === 'Compression').map(({ publicMethod, method }) => publicMethod ?? method),
      Checksum: approvedBinaryAdditions.filter(({ owner }) => owner === 'Checksum').map(({ publicMethod, method }) => publicMethod ?? method),
      Varint: approvedBinaryAdditions.filter(({ owner }) => owner === 'Varint').map(({ publicMethod, method }) => publicMethod ?? method),
      BitReader: approvedBinaryAdditions.filter(({ owner }) => owner === 'BitReader').map(({ publicMethod, method }) => publicMethod ?? method),
      BitWriter: approvedBinaryAdditions.filter(({ owner }) => owner === 'BitWriter').map(({ publicMethod, method }) => publicMethod ?? method),
    },
    enums: ['BinaryType', 'ByteOrder'],
    carriers: {
      readNumeric: ['input', 'input_len', 'offset', 'type', 'byte_order', 'out_payload', 'out_next_offset'],
      writeNumeric: ['type', 'payload', 'byte_order', 'out_buf', 'out_cap', 'out_len'],
      inspectLengthPrefixedBytes: ['input', 'input_len', 'offset', 'length_type', 'byte_order', 'out_payload_offset', 'out_payload_length', 'out_next_offset'],
      readLengthPrefixedBytes: ['input', 'input_len', 'offset', 'length_type', 'byte_order', 'out_buf', 'out_cap', 'out_len'],
      writeLengthPrefixedBytes: ['input', 'input_len', 'length_type', 'byte_order', 'out_buf', 'out_cap', 'out_len'],
      ...Object.fromEntries(approvedBinaryAdditions.map(({ method, carriers }) => [method, carriers])),
    },
  },
};
const activeTargets = ['ts', 'cpp_sdk'];
const claimCeiling = 'generated-artifact-static-structure';

assertRegistrationPreconditions();
for (const [unit, expected] of Object.entries(units)) assertUnitArtifacts(unit, expected);

const generatorCheck = runCiProfile({
  profile: 'ofstd-numeric-artifacts',
  stages: ['check:generator'],
  cwd: new URL('../..', import.meta.url),
}).results[0];
assert.equal(generatorCheck.status, 0, [
  '公开 Generator active 范围门禁必须作为最后同源证据通过',
  generatorCheck.stdout, generatorCheck.stderr, generatorCheck.error,
].filter(Boolean).join('\n'));

assert.equal(claimCeiling, 'generated-artifact-static-structure');
console.log(`[OFSTD Numeric/Math/Binary artifacts] ${claimCeiling}; v2 owner projection and Plan0036 pending glue`);

function assertRegistrationPreconditions() {
  assert.deepEqual(registry.sdkCompositions.ofstd.contractUnits.slice(0, 9),
    ['foundation', 'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections', 'time', 'deterministic_random'], '必须保持唯一 composition registration');
  for (const unit of Object.keys(units)) {
    assert.equal(registry.modules[unit]?.contractKind, 'module', `${unit} 必须先注册普通 unit`);
    assert.equal(registry.modules[unit]?.coreBinding, 'generated_core_anchor', `${unit} 必须先注册 generated_core_anchor`);
    assert.deepEqual(registry.modules[unit]?.sdkTargets, activeTargets);
  }
  const privateGroups = Object.keys(sdkTargets.templateGroups ?? {})
    .filter((name) => /^(?:numeric|math|binary)(?:_|$)/.test(name));
  assert.deepEqual(privateGroups, [], '不得用私有 templateGroup 绕过共享 Generator');
}

function assertUnitArtifacts(unit, expected) {
  const idl = readJson(`ofsl/idl/${unit}/${unit}.json`);
  const context = buildV2EmitContext(unit, idl);
  const cppPlanFailures = [];
  const cppOwnerParts = buildCppSdkOwnerHeaderParts(context, cppPlanFailures);
  assert.deepEqual(cppPlanFailures, [], `${unit}: C++ owner header 计划必须有效`);
  const functions = idl.services?.[expected.service]?.functions;
  assert.ok(functions, `${unit} 缺少 ${expected.service} service`);
  assert.deepEqual(Object.keys(functions), expected.sourceMethods, `${unit} live DSL/IDL 方法顺序漂移`);
  const cSymbols = expected.sourceMethods.map((method) => functions[method].cSymbol);
  assert.equal(new Set(cSymbols).size, cSymbols.length, `${unit} v2 C symbol 发生碰撞`);

  const targetByDeclaration = new Map(frozenTargetRows
    .filter((row) => row.contractUnit === unit && row.kind === 'method')
    .map((row) => [row.declarationId, row]));
  for (const method of expected.frozenMethods ?? expected.sourceMethods) {
    const functionModel = functions[method];
    const target = targetByDeclaration.get(`${expected.service}.${method}`);
    assert.ok(target, `${unit}.${method} 缺少冻结 target row`);
    assert.equal(target.action, 'move', `${unit}.${method} 不得回退为 legacy action`);
    assert.equal(target.exposure, 'portable_api', `${unit}.${method} 必须保留 portable v2 exposure`);
    assert.equal(target.cSymbol, functionModel.cSymbol, `${unit}.${method} target/IDL C symbol 漂移`);
    assert.equal(target.publicOwner, functionModel.publicOwner, `${unit}.${method} target/IDL owner 漂移`);
    assert.equal(target.cppMethod, functionModel.publicMethod, `${unit}.${method} target/IDL public method 漂移`);
    const owner = expected.frozenMethodOwners?.[method] ?? findOwner(expected.owners, method);
    assert.equal(target.cppClass, owner, `${unit}.${method} C++ owner 投影漂移`);
    assert.equal(target.tsExport, owner, `${unit}.${method} TypeScript owner 投影漂移`);
    assert.match(functionModel.generatedCoreAnchor ?? '', new RegExp(`^ofsl::${unit}::[a-z][A-Za-z0-9]{0,127}$`),
      `${unit}.${method} 必须由 IDL 显式绑定本 unit 的 Core-facing anchor`);
  }
  for (const addition of expected.approvedAdditions ?? []) {
    const { method, row } = addition;
    const functionModel = functions[method];
    assert.ok(functionModel, `${unit}.${method} 缺少 live IDL method`);
    assert.equal(functionModel.action, row.action, `${unit}.${method} action 与当前批准 Source row 漂移`);
    assert.equal(functionModel.exposure, row.exposure, `${unit}.${method} exposure 与当前批准 Source row 漂移`);
    assert.equal(functionModel.cSymbol, row.cSymbol, `${unit}.${method} C symbol 与当前批准 Source row 漂移`);
    assert.equal(functionModel.publicOwner, row.publicOwner, `${unit}.${method} public owner 与当前批准 Source row 漂移`);
    assert.equal(functionModel.publicMethod, row.cppMethod, `${unit}.${method} public method 与当前批准 Source row 漂移`);
    const owner = addition.owner ?? findOwner(expected.owners, method);
    assert.equal(row.cppClass, owner, `${unit}.${method} C++ owner 与批准行漂移`);
    assert.equal(row.tsExport, owner, `${unit}.${method} TypeScript owner 与批准行漂移`);
    assert.equal(functionModel.generatedCoreAnchor, row.generatedCoreAnchor,
      `${unit}.${method} Core-facing anchor 与当前批准 Source row 漂移`);
    assert.match(functionModel.generatedCoreAnchor ?? '', new RegExp(`^ofsl::${unit}::[a-z][A-Za-z0-9]{0,127}$`),
      `${unit}.${method} 必须由 IDL 显式绑定本 unit 的 Core-facing anchor`);
    assert.deepEqual(
      functionModel.params.map(({ name, type, direction }) => (direction ? { direction, name, type } : { name, type })),
      row.inputs,
      `${unit}.${method} inputs 与当前批准 Source row 漂移`,
    );
    assert.deepEqual(functionModel.returns, row.output, `${unit}.${method} output 与当前批准 Source row 漂移`);
    assert.deepEqual(functionModel.errors ?? [], row.error, `${unit}.${method} errors 与当前批准 Source row 漂移`);
  }

  const paths = artifactPaths(unit, expected.service, context, cppOwnerParts);
  const sources = new Map(paths.map((path) => [path, assertArtifact(path)]));
  const header = sources.get(`cpp/c_api/ofsn_${unit}.h`);
  const exported = [...header.matchAll(/\bofsn_status_t\s+(ofsn_[a-z0-9_]+)\s*\(/g)].map((match) => match[1]);
  assert.deepEqual(exported, cSymbols, `${unit} C header 必须按 live IDL 顺序精确投影 v2 C symbols`);
  for (const [method, carriers] of Object.entries(expected.carriers)) assertCarrierOrder(header, functions[method].cSymbol, carriers);
  assertNoLegacyModuleSurface(unit, header, sources.get(`dist/wasm/${unit}/exports.cmake`));

  const wasmExports = [...sources.get(`dist/wasm/${unit}/exports.cmake`).matchAll(/"_(ofsn_[a-z0-9_]+)"/g)].map((match) => match[1]);
  assert.deepEqual(wasmExports, context.nativeExportSurface.symbols, `${unit} WASM export 必须与唯一 Native/Runtime surface 同序闭合`);

  const tsSource = sources.get(`dist/ts/${unit}/${expected.service}.ts`);
  const cppHeader = sources.get(`dist/cpp_sdk/${unit}/${expected.service}.hpp`);
  for (const [owner, methods] of Object.entries(expected.owners)) {
    const ownerPart = context.tsSdkOwnerParts.find((part) => part.className === owner);
    const cppOwnerPart = cppOwnerParts.find((part) => part.className === owner);
    assert.ok(ownerPart, `${unit}/ts 缺少 ${owner} owner plan`);
    assert.ok(cppOwnerPart, `${unit}/cpp_sdk 缺少 ${owner} owner plan`);
    const ownerSource = sources.get(`dist/ts/${unit}/${ownerPart.relativePath}`);
    const cppOwnerSource = sources.get(`dist/cpp_sdk/${unit}/${cppOwnerPart.relativePath}`);
    assert.match(tsSource, new RegExp(`export \\{ ${owner}\\b`), `${unit}/ts barrel 缺少 ${owner}`);
    assert.match(ownerSource, new RegExp(`export class ${owner}\\b`), `${unit}/ts owner 分片缺少 ${owner}`);
    assert.match(cppHeader, new RegExp(`^#include "${escapeRegExp(cppOwnerPart.relativePath)}"$`, 'm'), `${unit}/cpp_sdk barrel 缺少 ${owner} owner header`);
    assert.match(cppOwnerSource, new RegExp(`class ${owner} final`), `${unit}/cpp_sdk owner 头缺少 ${owner}`);
    for (const method of methods) {
      const signature = ownerPart.functions.find((fn) => fn.method === method)?.sdkSignatureModel;
      assert.ok(signature, `${unit}/ts 缺少 ${owner}.${method} signature model`);
      const prefix = signature.isStatic ? 'static ' : '';
      assert.ok(ownerSource.includes(`${prefix}async ${signature.isDestroy ? 'dispose' : method}(${signature.tsParamList})`),
        `${unit}/ts 缺少 ${owner}.${method}`);
      assert.ok(cppOwnerSource.includes(`${signature.isStatic ? 'static ' : ''}${signature.cppReturnType} ${method}(${signature.cppParamList})`),
        `${unit}/cpp_sdk 缺少 ${owner}.${method}`);
    }
  }
  for (const enumName of expected.enums) {
    const ownerPart = context.tsSdkOwnerParts.find((part) => part.className === enumName);
    const cppOwnerPart = cppOwnerParts.find((part) => part.className === enumName);
    assert.ok(ownerPart, `${unit}/ts 缺少 ${enumName} enum plan`);
    assert.ok(cppOwnerPart, `${unit}/cpp_sdk 缺少 ${enumName} enum plan`);
    assert.match(tsSource, new RegExp(`export \\{ ${enumName}\\b`), `${unit}/ts barrel 缺少 ${enumName}`);
    assert.match(sources.get(`dist/ts/${unit}/${ownerPart.relativePath}`), new RegExp(`export enum ${enumName}\\b`), `${unit}/ts 缺少 ${enumName}`);
    assert.match(cppHeader, new RegExp(`^#include "${escapeRegExp(cppOwnerPart.relativePath)}"$`, 'm'), `${unit}/cpp_sdk barrel 缺少 ${enumName} owner header`);
    assert.match(sources.get(`dist/cpp_sdk/${unit}/${cppOwnerPart.relativePath}`), new RegExp(`enum class ${enumName}\\b`), `${unit}/cpp_sdk owner 头缺少 ${enumName}`);
  }
  const cppSdkSourceDirectory = dirname(resolveOfslLayoutPath(
    outputLayout,
    `dist/cpp_sdk/${unit}/${expected.service}.hpp`,
  ));
  const cppSdkFiles = readdirSync(cppSdkSourceDirectory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => resolve(entry.parentPath, entry.name));
  assert.equal(cppSdkFiles.some((path) => path.endsWith('.sources.json')), false,
    `${unit}/cpp_sdk v3 Header-Only 不得包含 .sources.json`);
  assert.equal(cppSdkFiles.some((path) => new RegExp(`${escapeRegExp(expected.service)}(?:\\.part-\\d{3})?\\.cpp$`, 'u').test(path)), false,
    `${unit}/cpp_sdk v3 Header-Only 不得包含 ${expected.service}.cpp`);
  const cppImplementation = cppSdkFiles
    .filter((path) => path.endsWith('.hpp') || path.endsWith('.inl'))
    .map((sourcePath) => readFileSync(sourcePath, 'utf8'))
    .join('\n');
  const cppTypes = sources.get(`dist/cpp_sdk/${unit}/${expected.service}Types.hpp`);
  for (const result of collectV2ResultModels(context)) {
    const ownerPart = context.tsSdkOwnerParts.find((part) => part.owner === result.owner);
    const cppOwnerPart = cppOwnerParts.find((part) => part.owner === result.owner);
    assert.ok(ownerPart, `${unit}/${result.owner}: TypeScript result owner plan missing`);
    assert.ok(cppOwnerPart, `${unit}/${result.owner}: C++ result owner plan missing`);
    assertResultStructure(sources.get(`dist/ts/${unit}/${ownerPart.relativePath}`), 'ts', result.tsName, result.fields);
    assertResultStructure(sources.get(`dist/cpp_sdk/${unit}/${cppOwnerPart.relativePath}`), 'cpp_sdk', result.cppName, result.fields);
    assert.match(cppImplementation, new RegExp(escapeRegExp(result.cppSignature)), `${unit}/${result.owner}.${result.method} C++ source/header result signature 漂移`);
    assert.match(cppTypes, new RegExp(`#include "${expected.service}\\.hpp"`), `${unit}/cpp_sdk Types 入口必须复用公开头`);
    assert.doesNotMatch(cppTypes, new RegExp(`\\b(?:using|typedef)\\b[^;]*\\b${escapeRegExp(result.cppName)}\\b`),
      `${unit}/${result.cppName} 不得以 legacy DTO alias 伪造声明`);
  }

  const rawGlue = sources.get(`dist/cpp/${unit}/${unit}_c_api.cpp`);
  const glueParts = [...rawGlue.matchAll(/^#include\s+"([^"]+_c_api\.part-\d+\.cpp)"/gm)]
    .map((match) => assertArtifact(`dist/cpp/${unit}/${match[1]}`));
  const glue = [rawGlue, ...glueParts].join('\n');
  assert.doesNotMatch(glue, /ctx->core|copy_output|std::vector|std::string\s+[a-z_]+_value/, `${unit} v2 glue 不得混入 V1 Context/copy path`);
  for (const method of expected.sourceMethods) {
    assertGeneratedCoreAnchorGlue(glue, functions[method].cSymbol, functions[method].generatedCoreAnchor);
  }
}

function buildV2EmitContext(unit, idl) {
  const module = registry.modules[unit];
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: unit,
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
  }, failures);
  assert.deepEqual(failures, [], `${unit}: live IDL v2 projection 不能有 lowering failure`);
  return context;
}

function collectV2ResultModels(context) {
  const cppByOwnerMethod = new Map(context.cppSdkDeclarationModels.flatMap((owner) => owner.functions
    .filter((fn) => fn.resultModel)
    .map((fn) => [`${owner.owner}.${fn.method}`, { owner, fn }])));
  return context.publicOwnerModels.flatMap((owner) => owner.functions
    .filter((fn) => fn.resultModel)
    .map((fn) => {
      const cpp = cppByOwnerMethod.get(`${owner.owner}.${fn.method}`);
      assert.ok(cpp, `${owner.owner}.${fn.method}: C++ result projection 缺失`);
      return {
        owner: owner.owner,
        method: fn.method,
        tsName: fn.resultModel.name,
        cppName: cpp.fn.resultModel.cppName,
        fields: fn.resultModel.fields.map((field) => field.name),
        cppSignature: `inline ${cpp.fn.sdkSignatureModel.cppReturnType} ${cpp.owner.className}::${cpp.fn.method}(${cpp.fn.sdkSignatureModel.cppParamList}) noexcept`,
      };
    }));
}

function findOwner(owners, method) {
  const matches = Object.entries(owners).filter(([, methods]) => methods.includes(method)).map(([owner]) => owner);
  assert.equal(matches.length, 1, `方法 ${method} 必须仅归属一个公开 owner`);
  return matches[0];
}

function assertNoLegacyModuleSurface(unit, header, wasmSource) {
  for (const token of [`ofsn_${unit}_create`, `ofsn_${unit}_destroy`, `ofsn_${unit}_t`]) {
    assert.doesNotMatch(header, new RegExp(`\\b${token}\\b`), `${unit} C header 不得保留旧 module-prefix ${token}`);
  }
  for (const token of [`_ofsn_${unit}_create`, `_ofsn_${unit}_destroy`]) {
    assert.doesNotMatch(wasmSource, new RegExp(`\\b${token}\\b`), `${unit} WASM 不得保留旧 module-prefix ${token}`);
  }
}

function assertCarrierOrder(header, cName, carriers) {
  const match = header.match(new RegExp(`ofsn_status_t\\s+${cName}\\(([^;]+)\\);`));
  assert.ok(match, `缺少 ${cName} prototype`);
  const actual = match[1].split(',').map((param) => {
    const name = param.trim().match(/([a-z_][a-z0-9_]*)\s*$/)?.[1];
    assert.ok(name, `${cName} 无法解析 carrier: ${param}`);
    return name;
  });
  assert.deepEqual(actual, carriers, `${cName} carrier 顺序/完整性错误`);
}

function assertGeneratedCoreAnchorGlue(glue, cSymbol, anchor) {
  const body = cAbiFunctionBody(glue, cSymbol);
  assert.match(body, new RegExp(`${escapeRegExp(anchor)}\\(`),
    `${cSymbol} 必须调用其 IDL 明示的 Core-facing anchor`);
  assert.doesNotMatch(body, /OFSN_ERR_NOT_SUPPORTED|ctx->core/,
    `${cSymbol} 不得退回 pending 或模块 context facade`);
}

function assertResultStructure(source, target, resultName, fields) {
  const declarationPatterns = {
    ts: new RegExp(`^export interface ${resultName} \\{([\\s\\S]*?)^\\}`, 'm'),
    cpp_sdk: new RegExp(`^struct ${resultName} \\{([\\s\\S]*?)^\\};`, 'm'),
  };
  const declaration = source.match(declarationPatterns[target]);
  assert.ok(declaration, `${target}/${resultName} 缺少真实 DTO 声明边界`);
  const fieldPattern = target === 'ts'
    ? /^\s*(?:readonly\s+)?([A-Za-z_]\w*)\??\s*:/gm
    : /^\s{2}[^;\n]+?\s+([A-Za-z_]\w*)(?:\s*\{\})?\s*;\s*$/gm;
  const actualFields = [...declaration[1].matchAll(fieldPattern)].map((match) => match[1]);
  assert.deepEqual(actualFields, fields, `${target}/${resultName} 字段结构/顺序错误`);
}

function artifactPaths(unit, surface, context, cppOwnerParts) {
  return [
    `cpp/c_api/ofsn_${unit}.h`, `cpp/runtime/ofsn_status_${unit}_errors.inc`,
    `dist/cpp/${unit}/${unit}_c_api.cpp`, `dist/wasm/${unit}/exports.cmake`,
    `dist/ts/${unit}/${surface}.ts`, `dist/ts/${unit}/${surface}Types.ts`,
    ...context.tsSdkOwnerParts.map((part) => `dist/ts/${unit}/${part.relativePath}`),
    `dist/cpp_sdk/${unit}/${surface}.hpp`, `dist/cpp_sdk/${unit}/${surface}Types.hpp`,
    ...cppOwnerParts.map((part) => `dist/cpp_sdk/${unit}/${part.relativePath}`),
  ];
}

function assertArtifact(path) {
  const artifactPath = resolveOfslLayoutPath(outputLayout, path);
  assert.equal(existsSync(artifactPath), true, `missing generated artifact: ${path}`);
  const source = readFileSync(artifactPath, 'utf8');
  // WHY：允许复用唯一 ofstd_canonical_json owner，但禁止生成可调用的 ofstd_* 平行 C ABI。
  assert.doesNotMatch(source, /\bofstd_[A-Za-z0-9_]+\s*\(/u, `${path} 不得形成第二 C ABI`);
  return source;
}

function readTargetRows() {
  const index = readJson('tests/migration/v2/target-decisions.json');
  return index.parts.flatMap(({ path }) => readFileSync(new URL(`../../tests/migration/v2/${path}`, import.meta.url), 'utf8')
    .split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)));
}

function readJson(path) {
  return JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
