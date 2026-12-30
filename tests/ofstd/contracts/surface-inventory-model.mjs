import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';
import { assertSnapshotCurrent, repoRoot } from './prerequisite-model.mjs';

const SCHEMA_VERSION = '1.0.0';
const ACTIVE_TARGETS = ['ts', 'cpp_sdk'];
export const SURFACE_ARCHIVE_SCHEMA = 'surface-inventory-archive-v1';
export const SURFACE_ARCHIVE_DIRECTORY = 'tests/ofstd/contracts/surface-inventory';
export const MAX_ARCHIVE_PART_BYTES = 32 * 1024;
export const MAX_PERSISTED_FILE_BYTES = 40_000;
const UNIT_ARRAY_FIELDS = ['functions', 'types', 'errors', 'resources', 'capabilities', 'globalSymbols', 'runtimeFiles'];
const TOOLING_FILES = [
  'tests/ofstd/contracts/surface-inventory-model.mjs',
  'tests/ofstd/contracts/generate-surface-inventory.mjs',
  'tests/ofstd/contracts/check-surface-inventory.mjs',
  'tests/ofstd/contracts/surface-inventory-model.test.mjs',
];

export function encodeSurfaceInventoryArchive(inventory, maxPartBytes = MAX_ARCHIVE_PART_BYTES) {
  validateSurfaceInventory(inventory);
  assert.ok(Number.isInteger(maxPartBytes) && maxPartBytes > 0 && maxPartBytes < MAX_PERSISTED_FILE_BYTES,
    'archive part byte limit 无效');
  const records = archiveRecords(inventory);
  const contents = [];
  let current = '';
  for (const record of records) {
    const line = `${JSON.stringify(record)}\n`;
    const bytes = utf8ByteLength(line);
    assert.ok(bytes <= maxPartBytes, `archive 单条 record 超过 part 上限：${record.record}`);
    if (current && utf8ByteLength(current) + bytes > maxPartBytes) {
      contents.push(current);
      current = '';
    }
    current += line;
  }
  if (current) contents.push(current);
  assert.ok(contents.length > 0, 'archive 不得为空');
  const parts = contents.map((content, index) => {
    const path = archivePartPath(index);
    const byteLength = utf8ByteLength(content);
    assert.ok(byteLength <= maxPartBytes, `${path} 超过 archive part 上限`);
    return { path, content, sha256: hashText(content), byteLength };
  });
  const index = {
    schemaVersion: SCHEMA_VERSION,
    archiveSchema: SURFACE_ARCHIVE_SCHEMA,
    candidate: inventory.prerequisite.candidate,
    summary: inventory.summary,
    parts: parts.map(({ path, sha256, byteLength }) => ({ path, sha256, byteLength })),
  };
  assertPersistedSize('surface-inventory.json', JSON.stringify(index, null, 2));
  return { index, parts };
}

export function decodeSurfaceInventoryArchive(index, contents) {
  validateSurfaceArchiveIndex(index);
  assert.equal(contents?.length, index.parts.length, 'archive part 数量不一致');
  const records = contents.flatMap((content, indexPosition) => {
    assert.equal(typeof content, 'string', `archive part ${indexPosition} 不是 UTF-8 文本`);
    const entry = index.parts[indexPosition];
    assert.equal(utf8ByteLength(content), entry.byteLength, `${entry.path} 字节数漂移`);
    assert.equal(hashText(content), entry.sha256, `${entry.path} SHA-256 漂移`);
    return parseJsonlRecords(content, entry.path);
  });
  assert.ok(records.length > 0 && records[0].record === 'meta', 'archive 首条必须是 meta');
  const metadata = records[0].value;
  const units = new Map();
  for (const record of records.slice(1)) {
    if (record.record === 'unit-base') {
      assert.ok(Number.isInteger(record.order) && record.order >= 0, 'unit-base order 无效');
      assert.equal(units.has(record.order), false, `archive 重复 unit-base ${record.order}`);
      const unit = { ...record.value };
      for (const field of record.arrayFields ?? []) {
        assert.ok(UNIT_ARRAY_FIELDS.includes(field), `archive unit array field 无效：${field}`);
        unit[field] = [];
      }
      units.set(record.order, unit);
      continue;
    }
    assert.equal(record.record, 'unit-field-item', 'archive record 类型无效');
    assert.ok(UNIT_ARRAY_FIELDS.includes(record.field), `archive unit field 无效：${record.field}`);
    const unit = units.get(record.unitOrder);
    assert.ok(unit, `archive field 缺少 unit-base ${record.unitOrder}`);
    if (!Array.isArray(unit[record.field])) unit[record.field] = [];
    assert.equal(unit[record.field][record.order], undefined, `archive 重复 unit field item ${record.field}.${record.order}`);
    unit[record.field][record.order] = record.value;
  }
  const orderedUnits = [...units.entries()].sort(([left], [right]) => left - right);
  assert.deepEqual(orderedUnits.map(([order]) => order), orderedUnits.map((_, index) => index), 'archive unit 顺序不连续');
  for (const [, unit] of orderedUnits) {
    for (const field of UNIT_ARRAY_FIELDS) {
      if (!Array.isArray(unit[field])) continue;
      assert.equal(unit[field].length, unit[field].filter((item) => item !== undefined).length,
        `archive ${unit.name}.${field} 顺序不连续`);
    }
  }
  const inventory = { ...metadata, units: orderedUnits.map(([, unit]) => unit) };
  assert.deepEqual(index.candidate, inventory.prerequisite?.candidate, 'archive candidate 与 meta 不一致');
  assert.deepEqual(index.summary, inventory.summary, 'archive summary 与 meta 不一致');
  validateSurfaceInventory(inventory);
  return inventory;
}

export function loadSurfaceInventoryArchive(index, readPart = (path) => readText(path)) {
  validateSurfaceArchiveIndex(index);
  const contents = index.parts.map((entry) => readPart(entry.path));
  return decodeSurfaceInventoryArchive(index, contents);
}

export function validateSurfaceArchiveIndex(index) {
  assert.equal(index?.schemaVersion, SCHEMA_VERSION, 'surface archive schemaVersion 无效');
  assert.equal(index?.archiveSchema, SURFACE_ARCHIVE_SCHEMA, 'surface archive schema 无效');
  assert.match(index?.candidate?.commit ?? '', /^[0-9a-f]{40}$/, 'surface archive candidate 无效');
  assert.ok(index?.summary && typeof index.summary === 'object', 'surface archive summary 无效');
  assert.ok(Array.isArray(index?.parts) && index.parts.length > 0, 'surface archive parts 不能为空');
  assert.deepEqual(index.parts.map((part, indexPosition) => part.path),
    index.parts.map((_, indexPosition) => archivePartPath(indexPosition)), 'surface archive part 顺序或路径无效');
  for (const part of index.parts) {
    assert.match(part.sha256 ?? '', /^[0-9a-f]{64}$/, `${part.path} SHA-256 无效`);
    assert.ok(Number.isInteger(part.byteLength) && part.byteLength > 0 && part.byteLength <= MAX_ARCHIVE_PART_BYTES,
      `${part.path} 字节数无效`);
  }
  assertPersistedSize('surface-inventory.json', JSON.stringify(index, null, 2));
}

function archiveRecords(inventory) {
  const { units, ...meta } = inventory;
  const records = [{ record: 'meta', value: meta }];
  units.forEach((unit, unitOrder) => {
    const base = { ...unit };
    for (const field of UNIT_ARRAY_FIELDS) delete base[field];
    const arrayFields = UNIT_ARRAY_FIELDS.filter((field) => Array.isArray(unit[field]));
    records.push({ record: 'unit-base', order: unitOrder, value: base, arrayFields });
    for (const field of UNIT_ARRAY_FIELDS) {
      if (!Array.isArray(unit[field])) continue;
      unit[field].forEach((value, order) => records.push({
        record: 'unit-field-item', unitOrder, field, order, value,
      }));
    }
  });
  return records;
}

function parseJsonlRecords(content, path) {
  assert.ok(content.endsWith('\n'), `${path} 必须以换行结束`);
  return content.slice(0, -1).split('\n').map((line, index) => {
    assert.notEqual(line, '', `${path}:${index + 1} 不得为空行`);
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new Error(`${path}:${index + 1} JSON 无效：${error.message}`);
    }
  });
}

function archivePartPath(index) {
  return `${SURFACE_ARCHIVE_DIRECTORY}/part-${String(index + 1).padStart(4, '0')}.jsonl`;
}

function utf8ByteLength(value) {
  return Buffer.byteLength(value, 'utf8');
}

function assertPersistedSize(path, content) {
  assert.ok(utf8ByteLength(content) < MAX_PERSISTED_FILE_BYTES,
    `${path} 超过 ${MAX_PERSISTED_FILE_BYTES} bytes 上限`);
}

export function buildSurfaceInventory(snapshot) {
  assertSnapshotCurrent(snapshot);
  const registry = readJson('ofsl/registry/modules.json');
  const composition = registry.sdkCompositions?.ofstd;
  assert.ok(composition, 'modules.json 缺少 sdkCompositions.ofstd');
  assert.deepEqual(composition.sdkTargets, ACTIVE_TARGETS, 'OFSTD 只允许 active target ts/cpp_sdk');
  assert.deepEqual(composition.sdkTargets, snapshot.candidate.activeSdkTargets,
    'registry active target 与 prerequisite freeze 不一致');
  assert.deepEqual(composition.contractUnits, snapshot.candidate.contractUnits,
    'registry contractUnits 与 prerequisite freeze 不一致');

  const units = composition.contractUnits.map((unitName) => buildUnitInventory(unitName, registry, composition));
  const inventory = {
    schemaVersion: SCHEMA_VERSION,
    prerequisite: snapshot,
    activeSdkTargets: [...composition.sdkTargets],
    tooling: TOOLING_FILES.map((path) => fileRecord(path)),
    units,
    summary: summarize(units),
  };
  assertProductFilesAtCandidate(inventory);
  validateSurfaceInventory(inventory);
  return inventory;
}

export function assertSurfaceInventoryCurrent(inventory) {
  const expected = buildSurfaceInventory(inventory?.prerequisite);
  assertSurfaceInventoryMatchesExpected(inventory, expected);
}

export function assertSurfaceInventoryMatchesExpected(inventory, expected) {
  validateSurfaceInventory(inventory);
  assert.deepEqual(inventory, expected, '公开面清单已漂移；必须重新生成并重新验收');
}

export function validateSurfaceInventory(inventory) {
  assert.equal(inventory?.schemaVersion, SCHEMA_VERSION, 'surface inventory schemaVersion 无效');
  assert.deepEqual(inventory?.activeSdkTargets, ACTIVE_TARGETS, 'surface inventory 只能包含 active ts/cpp_sdk');
  assert.ok(Array.isArray(inventory?.tooling) && inventory.tooling.length === TOOLING_FILES.length,
    'surface inventory 缺少完整验证器工具哈希');
  assert.deepEqual(inventory.tooling.map((entry) => entry.path), TOOLING_FILES,
    'surface inventory 验证器工具列表漂移');
  for (const entry of inventory.tooling) assertFileRecord(entry);

  const units = inventory?.units;
  assert.ok(Array.isArray(units) && units.length > 0, 'surface inventory 缺少 contract unit');
  assertUnique(units.map((unit) => unit.name), 'unit key');
  assertUnique(units.flatMap((unit) => unit.functions ?? []).map((fn) => fn.key), 'function key');
  assertUnique(units.flatMap((unit) => [
    ...(unit.functions ?? []).map((fn) => fn.cSymbol),
    ...(unit.globalSymbols ?? []).map((symbol) => symbol.name),
  ]), 'canonical C symbol');
  assertUnique(units.flatMap((unit) => unit.types ?? []).map((type) => type.key), 'type key');
  assertUnique(units.flatMap((unit) => unit.types ?? []).flatMap((type) => type.constants ?? []).map((item) => item.key), 'enum constant key');
  assertUnique(units.flatMap((unit) => unit.types ?? []).flatMap((type) => type.constants ?? []).map((item) => item.cName), 'enum C constant');
  assertUnique(units.flatMap((unit) => unit.errors ?? []).map((error) => error.key), 'error key');
  assertUnique(units.flatMap((unit) => unit.errors ?? []).map((error) => error.code), 'error code');
  assertUnique(units.flatMap((unit) => unit.capabilities ?? []).map((capability) => capability.key), 'capability key');
  assertUnique(units.flatMap((unit) => unit.capabilities ?? []).map((capability) => capability.id), 'capability id');

  for (const unit of units) validateUnit(unit);
  assert.deepEqual(inventory.summary, summarize(units), 'surface inventory summary 漂移');
}

function buildUnitInventory(unitName, registry, composition) {
  const moduleConfig = registry.modules?.[unitName];
  const idlPath = moduleConfig?.idl;
  assert.equal(typeof idlPath, 'string', `${unitName} 缺少 registry IDL 路径`);
  const idl = readJson(idlPath);
  const failures = [];
  const emitOptions = {
    idl,
    requestedModuleName: unitName,
    sdkSurface: moduleConfig?.sdkSurface,
    sdkTargetIds: composition.sdkTargets,
    coreBinding: moduleConfig?.coreBinding,
  };
  if (typeof moduleConfig?.deliveryProfile === 'string') emitOptions.deliveryProfile = moduleConfig.deliveryProfile;
  const context = buildEmitContext(emitOptions, failures);
  assert.deepEqual(failures, [], `${unitName} buildEmitContext 失败：${failures.join('\n')}`);
  const sourceFiles = [
    fileRecord(`ofsl/dsl/modules/${unitName}/${unitName}.ofsl.ts`),
    fileRecord(`ofsl/ir/${unitName}/${unitName}.ir.json`),
    fileRecord(idlPath),
  ];
  if (context.isFoundation) return buildFoundationUnit(unitName, context, sourceFiles);

  const paths = unitPaths(unitName, context.className);
  const functions = context.functions.map((fn) => buildFunctionInventory(unitName, fn, paths, context));
  const types = Object.values(context.namedTypeModels)
    .map((type) => buildTypeInventory(unitName, type, context, paths));
  const errors = context.errors.map((error) => ({
    key: `${unitName}:error:${error.name}`,
    name: error.name,
    code: error.code,
    mapping: fileRecord(paths.cHeader, [`OFSN_${unitName.toUpperCase()}_ERR_${error.name}`]),
  }));
  return {
    name: unitName,
    kind: 'module',
    coreBinding: context.coreBinding,
    deliveryProfile: context.deliveryProfile,
    sourceFiles,
    service: context.serviceName,
    functions,
    types,
    errors,
    resources: context.resourceModels.map((resource) => buildResourceInventory(unitName, resource, context.functions)),
    capabilities: [],
  };
}

function buildFoundationUnit(unitName, context, sourceFiles) {
  const symbols = context.foundationSymbols.map((symbol) => ({
    key: `${unitName}:symbol:${symbol.name}`,
    name: symbol.name,
    header: symbol.header,
    mappings: {
      header: fileRecord(`cpp/runtime/ofsn_${symbol.header}.h`, [symbol.name]),
      runtime: fileRecord('cpp/runtime/ofsn_runtime.cpp', [symbol.name]),
      wasmExport: fileRecord('dist/wasm/foundation/exports.cmake', [`_${symbol.name}`]),
      cppSdk: fileRecord('dist/cpp_sdk/foundation/Foundation.hpp', [symbol.name]),
      ts: [
        fileRecord('dist/ts/foundation/Foundation.ts', [symbol.name]),
        fileRecord('dist/ts/foundation/Foundation.js', [symbol.name]),
        fileRecord('dist/ts/foundation/Foundation.d.ts', [symbol.name]),
      ],
    },
  }));
  const globalErrorsPath = 'cpp/runtime/ofsn_status_global_errors.inc';
  const capabilitiesPath = 'cpp/runtime/ofsn_capabilities.inc';
  const errors = context.foundationGlobalErrors.map((error) => ({
    key: `${unitName}:error:${error.name}`,
    name: error.name,
    code: error.code,
    mappings: {
      statusHeader: fileRecord('cpp/runtime/ofsn_status.h', ['ofsn_status_t']),
      statusInc: fileRecord(globalErrorsPath, [error.name]),
      cppSdk: fileRecord('dist/cpp_sdk/foundation/Foundation.hpp', ['OFSLError', 'statusName', 'statusMessage']),
      ts: [
        fileRecord('dist/ts/foundation/Foundation.ts', ['OFSLError', 'statusName', 'statusMessage']),
        fileRecord('dist/ts/foundation/Foundation.js', ['OFSLError', 'statusName', 'statusMessage']),
        fileRecord('dist/ts/foundation/Foundation.d.ts', ['OFSLError', 'statusName', 'statusMessage']),
      ],
    },
  }));
  const capabilities = context.foundationCapabilities.map((capability) => ({
    key: `${unitName}:capability:${capability.name}`,
    id: capability.id,
    name: capability.name,
    available: capability.available,
    mappings: {
      cAbi: fileRecord('cpp/runtime/ofsn_abi.h', [`OFSN_CAPABILITY_${capability.name}`]),
      runtime: fileRecord(capabilitiesPath, [capability.name]),
      cppSdk: fileRecord('dist/cpp_sdk/foundation/Foundation.hpp', ['capabilityVersion']),
      ts: [
        fileRecord('dist/ts/foundation/Foundation.ts', ['capabilityVersion']),
        fileRecord('dist/ts/foundation/Foundation.js', ['capabilityVersion']),
        fileRecord('dist/ts/foundation/Foundation.d.ts', ['capabilityVersion']),
      ],
    },
  }));
  return {
    name: unitName,
    kind: 'foundation',
    coreBinding: context.coreBinding,
    deliveryProfile: context.deliveryProfile,
    sourceFiles,
    service: context.serviceName,
    functions: [],
    types: [],
    errors,
    resources: [],
    capabilities,
    globalSymbols: symbols,
    runtimeFiles: [
      fileRecord('cpp/runtime/ofsn_alloc.h', ['ofsn_alloc', 'ofsn_free']),
      fileRecord('cpp/runtime/ofsn_status.h', ['ofsn_status_message', 'ofsn_status_name']),
      fileRecord('cpp/runtime/ofsn_random.h', ['ofsn_random_bytes']),
      fileRecord('cpp/runtime/ofsn_abi.h', ['ofsn_abi_get_version', 'ofsn_abi_get_capability_version']),
      fileRecord(globalErrorsPath),
      fileRecord(capabilitiesPath),
    ],
  };
}

function buildFunctionInventory(unitName, fn, paths, context) {
  const cSymbol = fn.cAbi?.cName;
  assert.equal(typeof cSymbol, 'string', `${unitName}.${fn.name} 缺少 canonical C symbol`);
  const core = coreMethodRecords(unitName, fn.name);
  return {
    key: `${unitName}:function:${fn.name}`,
    idlName: fn.name,
    cSymbol,
    attributes: {
      async: fn.attributes?.async === true,
      requires: [...(fn.attributes?.requires ?? [])],
      threadSafe: fn.attributes?.thread_safe === true,
    },
    resourceResult: fn.resource_result ?? null,
    resourceLifecycle: fn.cAbi?.resourceLifecycle ?? null,
    coreBinding: buildCoreBindingEvidence(fn, context),
    mappings: {
      cHeader: fileRecord(paths.cHeader, [cSymbol]),
      cApiBinding: fileRecord(paths.cApiBinding, [cSymbol, fn.name]),
      core,
      wasmExport: fileRecord(paths.wasmExport, [`_${cSymbol}`]),
      cppSdk: [
        fileRecord(paths.cppSdkHeader, [fn.name]),
        fileRecord(paths.cppSdkSource, [`${paths.className}::${fn.name}`]),
      ],
      ts: [
        fileRecord(paths.tsSource, [fn.name]),
        fileRecord(paths.jsSource, [fn.name]),
        fileRecord(paths.dtsSource, [fn.name]),
      ],
    },
  };
}

export function buildCoreBindingEvidence(fn, context) {
  const glueBody = fn.cAbi?.glueBody;
  assert.equal(typeof glueBody, 'string', `${fn.name} 缺少 C ABI glueBody`);
  return {
    mode: 'generated_core_anchor',
    branch: 'generated_core_anchor',
    coreCall: extractCall(glueBody, `${fn.generatedCoreAnchor}(`),
    glueBodySha256: hashText(glueBody),
  };
}

function extractCall(glueBody, prefix) {
  const start = glueBody.indexOf(prefix);
  assert.ok(start >= 0, `C ABI glueBody 缺少核心调用：${prefix}`);
  let depth = 0;
  for (let index = start; index < glueBody.length; index += 1) {
    if (glueBody[index] === '(') depth += 1;
    if (glueBody[index] === ')' && --depth === 0) return glueBody.slice(start, index + 1);
  }
  throw new Error(`C ABI glueBody 核心调用未闭合：${prefix}`);
}

function buildTypeInventory(unitName, type, context, paths) {
  const rawType = context.idl.types?.[type.name] ?? {};
  const base = {
    key: `${unitName}:type:${type.name}`,
    name: type.name,
    kind: type.kind,
    mappings: typeDefinitionMappings(paths, type.name, type.kind),
  };
  if (type.kind === 'enum') {
    const constants = type.cValues.map((value) => ({
      key: `${unitName}:constant:${type.name}.${value.name}`,
      name: value.name,
      value: value.value,
      cName: value.cName,
      mapping: fileRecord(paths.cHeader, [value.cName]),
    }));
    return {
      ...base,
      lowering: { abiKind: 'scalar', cType: type.cType },
      cAbi: { abiKind: 'scalar', cType: type.cType, mapping: fileRecord(paths.cHeader, [type.cType]) },
      constants,
    };
  }
  if (type.kind === 'resource') {
    const resource = context.resourceModels.find((item) => item.name === type.name);
    assert.ok(resource, `${unitName}.${type.name} 缺少 buildEmitContext resource model`);
    return {
      ...base,
      lowering: { abiKind: 'resource', cType: resource.cType },
      cAbi: { abiKind: 'resource', cType: resource.cType, mapping: fileRecord(paths.cHeader, [resource.cType]) },
      lifecycle: resource.lifecycle,
      constants: [],
    };
  }
  if (type.kind === 'struct') {
    return {
      ...base,
      lowering: { abiKind: 'utf8_json' },
      cAbi: { abiKind: 'utf8_json', carrier: 'utf8_json', mapping: fileRecord(paths.cHeader) },
      fields: type.fields.map((field) => ({
        name: field.name,
        logicalType: field.logicalType,
        publicTypes: field.publicTypes,
      })),
      constants: [],
    };
  }
  if (type.kind === 'callback') {
    const callback = context.callbackTypeModelList.find((item) => item.name === type.name);
    assert.ok(callback, `${unitName}.${type.name} 缺少 buildEmitContext callback model`);
    return {
      ...base,
      lowering: { abiKind: 'callback', throwsStatus: rawType.throws_status === true },
      cAbi: { abiKind: 'callback', fnType: callback.fnType, mapping: fileRecord(paths.cHeader, [callback.fnType]) },
      params: type.params,
      returns: type.returns,
      constants: [],
    };
  }
  throw new Error(`${unitName}.${type.name} 存在未知 named type kind ${type.kind}`);
}

function buildResourceInventory(unitName, resource, functions) {
  const relatedFunctions = functions
    .filter((fn) => functionUsesResource(fn, resource.name))
    .map((fn) => ({ name: fn.name, threadSafe: fn.attributes?.thread_safe === true }));
  const create = functions.find((fn) => fn.name === resource.lifecycle?.create);
  const destroy = functions.find((fn) => fn.name === resource.lifecycle?.destroy);
  assert.ok(create && destroy, `${unitName}.${resource.name} 生命周期函数未映射`);
  return {
    key: `${unitName}:resource:${resource.name}`,
    name: resource.name,
    lifecycle: resource.lifecycle,
    cType: resource.cType,
    createCName: create.cAbi.cName,
    destroyCName: destroy.cAbi.cName,
    concurrentAccess: {
      basis: 'IDL attributes.thread_safe only',
      functions: relatedFunctions,
    },
  };
}

function functionUsesResource(fn, resourceName) {
  return fn.cAbi?.returns?.resourceName === resourceName
    || fn.cAbi?.params?.some((param) => param.resourceName === resourceName)
    || fn.cAbi?.explicitOutParams?.some((param) => param.resourceName === resourceName);
}

function typeDefinitionMappings(paths, typeName, kind) {
  const isResource = kind === 'resource';
  const isCallback = kind === 'callback';
  return {
    cppSdk: fileRecord(isResource || isCallback ? paths.cppSdkHeader : paths.cppSdkTypes,
      isCallback ? ['std::function'] : [typeName]),
    ts: [
      fileRecord(isResource || isCallback ? paths.tsSource : paths.tsTypes, isCallback ? ['callback'] : [typeName]),
      fileRecord(isResource || isCallback ? paths.jsSource : paths.jsTypes, isResource || isCallback ? [isCallback ? 'callback' : typeName] : []),
      fileRecord(isResource || isCallback ? paths.dtsSource : paths.dtsTypes, isCallback ? ['callback'] : [typeName]),
    ],
  };
}

function coreMethodRecords(unitName, functionName) {
  const coreDir = resolve(repoRoot, 'cpp/core', unitName);
  const files = readdirSync(coreDir)
    .filter((entry) => /\.(h|hpp|cpp)$/.test(entry))
    .map((entry) => `cpp/core/${unitName}/${entry}`)
    .sort();
  const declaration = files.filter((path) => /\.(h|hpp)$/.test(path) && hasMethod(path, functionName));
  const implementation = files.filter((path) => path.endsWith('.cpp') && hasMethod(path, functionName));
  assert.ok(declaration.length > 0, `${unitName}.${functionName} 缺少手写 Core 声明`);
  assert.ok(implementation.length > 0, `${unitName}.${functionName} 缺少手写 Core 实现`);
  return {
    declaration: declaration.map((path) => fileRecord(path, [functionName])),
    implementation: implementation.map((path) => fileRecord(path, [functionName])),
  };
}

function hasMethod(path, functionName) {
  return new RegExp(`\\b${escapeRegex(functionName)}\\s*\\(`).test(readText(path));
}

function unitPaths(unitName, className) {
  const tsRoot = `dist/ts/${unitName}`;
  const cppSdkRoot = `dist/cpp_sdk/${unitName}`;
  return {
    className,
    cHeader: `cpp/c_api/ofsn_${unitName}.h`,
    cApiBinding: `dist/cpp/${unitName}/${unitName}_c_api.cpp`,
    wasmExport: `dist/wasm/${unitName}/exports.cmake`,
    cppSdkHeader: `${cppSdkRoot}/${className}.hpp`,
    cppSdkSource: `${cppSdkRoot}/${className}.cpp`,
    cppSdkTypes: `${cppSdkRoot}/${className}Types.hpp`,
    tsSource: `${tsRoot}/${className}.ts`,
    jsSource: `${tsRoot}/${className}.js`,
    dtsSource: `${tsRoot}/${className}.d.ts`,
    tsTypes: `${tsRoot}/${className}Types.ts`,
    jsTypes: `${tsRoot}/${className}Types.js`,
    dtsTypes: `${tsRoot}/${className}Types.d.ts`,
  };
}

function validateUnit(unit) {
  assert.equal(typeof unit?.name, 'string', 'unit name 无效');
  assert.ok(['foundation', 'module'].includes(unit.kind), `${unit.name} kind 无效`);
  assert.equal(unit.coreBinding, 'generated_core_anchor', `${unit.name} coreBinding 无效`);
  assert.ok(['module', 'test_fixture'].includes(unit.deliveryProfile), `${unit.name} deliveryProfile 无效`);
  assert.ok(Array.isArray(unit.sourceFiles) && unit.sourceFiles.length === 3, `${unit.name} 缺少 DSL/IR/IDL`);
  for (const entry of unit.sourceFiles) assertFileRecord(entry);
  for (const fn of unit.functions ?? []) validateFunction(unit.name, fn);
  for (const type of unit.types ?? []) validateType(unit.name, type);
  for (const error of unit.errors ?? []) validateError(error);
  for (const resource of unit.resources ?? []) validateResource(unit.name, resource);
  for (const capability of unit.capabilities ?? []) validateCapability(capability);
  if (unit.kind === 'foundation') {
    assert.equal((unit.globalSymbols ?? []).length, 7, 'Foundation globalSymbols 必须为 7');
    assert.equal((unit.globalSymbols ?? []).length + (unit.functions ?? []).length, 7,
      'Foundation 不得伪造 service functions');
    assert.equal((unit.capabilities ?? []).length, 12, 'Foundation capabilities 必须为 12');
    assert.equal((unit.errors ?? []).length, 11, 'Foundation globalErrors 必须为 11');
    for (const symbol of unit.globalSymbols) validateFoundationSymbol(symbol);
    for (const record of unit.runtimeFiles ?? []) assertFileRecord(record);
  }
}

function validateFunction(unitName, fn) {
  assert.equal(typeof fn?.idlName, 'string', `${unitName} function idlName 无效`);
  assert.match(fn.cSymbol ?? '', /^ofsn_[a-z0-9_]+$/, `${unitName}.${fn.idlName} C symbol 无效`);
  assert.equal(typeof fn.attributes?.async, 'boolean', `${unitName}.${fn.idlName} async 无效`);
  assert.ok(Array.isArray(fn.attributes?.requires), `${unitName}.${fn.idlName} requires 无效`);
  assert.equal(typeof fn.attributes?.threadSafe, 'boolean', `${unitName}.${fn.idlName} threadSafe 无效`);
  assert.equal(fn.coreBinding?.mode, 'generated_core_anchor', `${unitName}.${fn.idlName} coreBinding mode 无效`);
  assert.equal(fn.coreBinding?.branch, 'generated_core_anchor', `${unitName}.${fn.idlName} coreBinding branch 无效`);
  assert.equal(typeof fn.coreBinding?.coreCall, 'string', `${unitName}.${fn.idlName} 缺少核心调用证据`);
  assert.match(fn.coreBinding?.glueBodySha256 ?? '', /^[0-9a-f]{64}$/, `${unitName}.${fn.idlName} glueBody SHA-256 无效`);
  assertFileRecord(fn.mappings?.cHeader);
  assertFileRecord(fn.mappings?.cApiBinding);
  for (const record of fn.mappings?.core?.declaration ?? []) assertFileRecord(record);
  for (const record of fn.mappings?.core?.implementation ?? []) assertFileRecord(record);
  assertFileRecord(fn.mappings?.wasmExport);
  for (const record of fn.mappings?.cppSdk ?? []) assertFileRecord(record);
  assert.equal(fn.mappings?.ts?.length, 3, `${unitName}.${fn.idlName} 必须映射 TS/JS/d.ts`);
  for (const record of fn.mappings?.ts ?? []) assertFileRecord(record);
}

function validateType(unitName, type) {
  assert.ok(['enum', 'resource', 'struct', 'callback'].includes(type.kind), `${unitName}.${type.name} type kind 无效`);
  assertFileRecord(type.mappings?.cppSdk);
  assert.equal(type.mappings?.ts?.length, 3, `${unitName}.${type.name} 必须映射 TS/JS/d.ts types`);
  for (const record of type.mappings?.ts ?? []) assertFileRecord(record);
  if (type.kind === 'enum') {
    assert.equal(type.lowering?.abiKind, 'scalar', `${unitName}.${type.name} enum lowering 无效`);
    assert.equal(type.cAbi?.abiKind, 'scalar', `${unitName}.${type.name} enum C ABI 无效`);
    assert.match(type.cAbi?.cType ?? '', /^ofsn_[a-z0-9_]+_t$/, `${unitName}.${type.name} enum C type 无效`);
  }
  if (type.kind === 'resource') {
    assert.equal(type.lowering?.abiKind, 'resource', `${unitName}.${type.name} resource lowering 无效`);
    assert.equal(typeof type.lifecycle?.create, 'string', `${unitName}.${type.name} 缺少 resource create`);
    assert.equal(typeof type.lifecycle?.destroy, 'string', `${unitName}.${type.name} 缺少 resource destroy`);
    assert.equal(type.cAbi?.abiKind, 'resource', `${unitName}.${type.name} resource C ABI 无效`);
    assert.match(type.cAbi?.cType ?? '', /^ofsn_[a-z0-9_]+_t$/, `${unitName}.${type.name} resource C type 无效`);
  }
  if (type.kind === 'struct') {
    assert.equal(type.lowering?.abiKind, 'utf8_json', `${unitName}.${type.name} struct lowering 无效`);
    assert.deepEqual(type.cAbi, { abiKind: 'utf8_json', carrier: 'utf8_json', mapping: type.cAbi?.mapping }, `${unitName}.${type.name} struct C ABI 无效`);
  }
  if (type.kind === 'callback') {
    assert.equal(type.lowering?.abiKind, 'callback', `${unitName}.${type.name} callback lowering 无效`);
    assert.equal(type.cAbi?.abiKind, 'callback', `${unitName}.${type.name} callback C ABI 无效`);
    assert.match(type.cAbi?.fnType ?? '', /^ofsn_[a-z0-9_]+_fn$/, `${unitName}.${type.name} callback fn type 无效`);
  }
  assertFileRecord(type.cAbi?.mapping);
}

function validateFoundationSymbol(symbol) {
  assert.match(symbol?.name ?? '', /^ofsn_[a-z0-9_]+$/, 'Foundation global symbol 无效');
  assertFileRecord(symbol.mappings?.header);
  assertFileRecord(symbol.mappings?.runtime);
  assertFileRecord(symbol.mappings?.wasmExport);
  assertFileRecord(symbol.mappings?.cppSdk);
  assert.equal(symbol.mappings?.ts?.length, 3, `${symbol.name} 必须映射 Foundation TS/JS/d.ts`);
  for (const record of symbol.mappings?.ts ?? []) assertFileRecord(record);
}

function validateError(error) {
  if (error.mappings) {
    assertFileRecord(error.mappings.statusHeader);
    assertFileRecord(error.mappings.statusInc);
    assertFileRecord(error.mappings.cppSdk);
    assert.equal(error.mappings.ts?.length, 3, `${error.name} 必须映射 Foundation TS/JS/d.ts`);
    for (const record of error.mappings.ts ?? []) assertFileRecord(record);
    return;
  }
  assertFileRecord(error.mapping);
}

function validateCapability(capability) {
  assertFileRecord(capability.mappings?.cAbi);
  assertFileRecord(capability.mappings?.runtime);
  assertFileRecord(capability.mappings?.cppSdk);
  assert.equal(capability.mappings?.ts?.length, 3, `${capability.name} 必须映射 Foundation TS/JS/d.ts`);
  for (const record of capability.mappings?.ts ?? []) assertFileRecord(record);
}

function validateResource(unitName, resource) {
  assert.equal(typeof resource.lifecycle?.create, 'string', `${unitName}.${resource.name} 缺少 create`);
  assert.equal(typeof resource.lifecycle?.destroy, 'string', `${unitName}.${resource.name} 缺少 destroy`);
  assert.equal('lifecycleSemantics' in resource, false, `${unitName}.${resource.name} 不得保留第二套 lifecycle 语义`);
  assert.equal('lifecycleEvidence' in resource, false, `${unitName}.${resource.name} 不得保留 module-context lifecycle 证据`);
  assert.equal('destroyRaceMapping' in resource, false, `${unitName}.${resource.name} 不得保留旧 registry destroy 语义`);
  assert.equal(resource.concurrentAccess?.basis, 'IDL attributes.thread_safe only',
    `${unitName}.${resource.name} 不得从方法名推断并发语义`);
  assert.ok(Array.isArray(resource.concurrentAccess?.functions), `${unitName}.${resource.name} 缺少 threadSafe 映射`);
}

function summarize(units) {
  return {
    units: units.length,
    functions: units.reduce((sum, unit) => sum + (unit.functions?.length ?? 0), 0),
    globalSymbols: units.reduce((sum, unit) => sum + (unit.globalSymbols?.length ?? 0), 0),
    publicFunctions: units.reduce((sum, unit) => sum + (unit.functions?.length ?? 0) + (unit.globalSymbols?.length ?? 0), 0),
    types: units.reduce((sum, unit) => sum + (unit.types?.length ?? 0), 0),
    constants: units.reduce((sum, unit) => sum + (unit.types ?? []).reduce((total, type) => total + (type.constants?.length ?? 0), 0), 0),
    errors: units.reduce((sum, unit) => sum + (unit.errors?.length ?? 0), 0),
    resources: units.reduce((sum, unit) => sum + (unit.resources?.length ?? 0), 0),
    capabilities: units.reduce((sum, unit) => sum + (unit.capabilities?.length ?? 0), 0),
  };
}

function assertProductFilesAtCandidate(inventory) {
  const paths = [...new Set(collectFileRecords(inventory)
    .map((record) => record.path)
    .filter((path) => !path.startsWith('tests/ofstd/contracts/')))];
  const candidate = inventory.prerequisite?.candidate?.commit;
  const result = spawnSync('git', ['diff', '--quiet', candidate, '--', ...paths], {
    cwd: repoRoot,
    shell: false,
  });
  assert.equal(result.status, 0, `公开面映射相对候选 ${candidate} 已漂移：${result.error?.message ?? result.stderr ?? ''}`);
}

function collectFileRecords(value, records = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectFileRecords(item, records);
  } else if (value && typeof value === 'object') {
    if (typeof value.path === 'string' && typeof value.sha256 === 'string') records.push(value);
    for (const item of Object.values(value)) collectFileRecords(item, records);
  }
  return records;
}

function fileRecord(path, contains = []) {
  const normalized = repoPath(path);
  const source = readText(normalized);
  for (const needle of contains) assert.ok(source.includes(needle), `${normalized} 缺少映射 ${needle}`);
  return { path: normalized, sha256: hashText(source), contains };
}

function assertFileRecord(record) {
  assert.equal(typeof record?.path, 'string', '映射文件路径无效');
  assert.match(record.sha256 ?? '', /^[0-9a-f]{64}$/, `${record.path} SHA-256 无效`);
  const source = readText(record.path);
  assert.equal(hashText(source), record.sha256, `${record.path} SHA-256 漂移`);
  for (const needle of record.contains ?? []) assert.ok(source.includes(needle), `${record.path} 缺少映射 ${needle}`);
}

function assertUnique(values, label) {
  assert.equal(values.length, new Set(values).size, `surface inventory 存在重复 ${label}`);
}

function readJson(path) {
  return JSON.parse(readText(path));
}

function readText(path) {
  const absolute = resolve(repoRoot, path);
  assert.ok(existsSync(absolute), `映射文件不存在：${path}`);
  return readFileSync(absolute, 'utf8');
}

function hashText(value) {
  return createHash('sha256').update(value).digest('hex');
}

function repoPath(path) {
  return relative(repoRoot, resolve(repoRoot, path)).replaceAll('\\', '/');
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
