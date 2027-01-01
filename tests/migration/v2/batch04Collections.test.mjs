import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { extractCurrentInventory, validateReviewedProjectionUniqueness } from './inventoryModel.mjs';
import { isClosedPublicVerb, PUBLIC_OWNER_PATTERN } from '../../../scripts/compiler/lib/v2-public-surface-registry.mjs';
import { resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';

const OUTPUT_LAYOUT = resolveRunnerLayout({ sourceRoot: fileURLToPath(new URL('../../..', import.meta.url)) });

function targetRows() {
  return readdirSync(new URL('./target-decisions/', import.meta.url))
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
    .flatMap((name) => readFileSync(new URL(`./target-decisions/${name}`, import.meta.url), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
}

const COLLECTION_RETAINED_METHODS = new Set([
  'Collections.valueCreate',
  'Collections.valueClone',
  'Collections.valueGetKind',
  'Collections.valueGetScalar',
  'Collections.valueCopyBytes',
  'Collections.valueEncodeCanonicalJson',
  'Collections.valueDecodeCanonicalJson',
  'Collections.listSort',
  'Collections.listBinarySearch',
  'Collections.listReverse',
  'Collections.listRotate',
  'Collections.listEqual',
  'Collections.dequeCreate',
  'Collections.dequeDestroy',
  'Collections.dequeGetSize',
  'Collections.dequeClear',
  'Collections.dequePush',
  'Collections.dequePeek',
  'Collections.dequePop',
]);

const BATCH_04_COLLECTION_EXPECTATIONS = Object.freeze([
  ['Collections.valueCreate', 'Value', 'create', 'collections_value', 'create', 'ofsn_collections_value_create', 'create', 'resource_handle', false, 'create'],
  ['Collections.valueClone', 'Value', 'clone', 'collections_value', 'copy', 'ofsn_collections_value_copy', 'clone', 'resource_handle_independent_copy', true, 'independent'],
  ['Collections.valueDestroy', 'Value', 'dispose', 'collections_value', 'destroy', 'ofsn_collections_value_destroy', '~Value', 'resource_handle_destroy', false, 'dependent'],
  ['Collections.valueGetKind', 'Value', 'kind', 'collections_value_kind', 'get', 'ofsn_collections_value_kind_get', 'kind', 'resource_handle_scalar_out', true, 'dependent'],
  ['Collections.valueGetScalar', 'Value', 'scalar', 'collections_value_scalar', 'get', 'ofsn_collections_value_scalar_get', 'scalar', 'resource_handle_scalar_out', true, 'dependent'],
  ['Collections.valueCopyBytes', 'Value', 'copyBytes', 'collections_value_bytes', 'copy', 'ofsn_collections_value_bytes_copy', 'copyBytes', 'resource_handle_caller_owned_bytes', true, 'dependent'],
  ['Collections.valueEncodeCanonicalJson', 'Value', 'toCanonicalJson', 'collections_value_canonical_json', 'encode', 'ofsn_collections_value_canonical_json_encode', 'toCanonicalJson', 'resource_handle_caller_owned_bytes', true, 'dependent'],
  ['Collections.valueDecodeCanonicalJson', 'Value', 'fromCanonicalJson', 'collections_value_canonical_json', 'decode', 'ofsn_collections_value_canonical_json_decode', 'fromCanonicalJson', 'borrowed_bytes_resource_handle', true, 'independent'],
  ['Collections.listCreate', 'List', 'create', 'collections_list', 'create', 'ofsn_collections_list_create', 'create', 'value_kind_limits_resource_handle', false, 'create'],
  ['Collections.listDestroy', 'List', 'dispose', 'collections_list', 'destroy', 'ofsn_collections_list_destroy', '~List', 'resource_handle_destroy', false, 'dependent'],
  ['Collections.listGetSize', 'List', 'size', 'collections_list_size', 'get', 'ofsn_collections_list_size_get', 'size', 'resource_handle_scalar_out', true, 'dependent'],
  ['Collections.listClear', 'List', 'clear', 'collections_list', 'clear', 'ofsn_collections_list_clear', 'clear', 'resource_handle', false, 'dependent'],
  ['Collections.listGet', 'List', 'get', 'collections_list', 'get', 'ofsn_collections_list_get', 'get', 'resource_handle_index_independent_copy', false, 'independent'],
  ['Collections.listSet', 'List', 'set', 'collections_list', 'set', 'ofsn_collections_list_set', 'set', 'resource_handle_index_value_copy', false, 'dependent'],
  ['Collections.listAppend', 'List', 'append', 'collections_list', 'append', 'ofsn_collections_list_append', 'append', 'resource_handle_value_copy', false, 'dependent'],
  ['Collections.listInsert', 'List', 'insert', 'collections_list', 'insert', 'ofsn_collections_list_insert', 'insert', 'resource_handle_index_value_copy', false, 'dependent'],
  ['Collections.listRemove', 'List', 'remove', 'collections_list', 'remove', 'ofsn_collections_list_remove', 'remove', 'resource_handle_index_independent_copy', false, 'independent'],
  ['Collections.listSort', 'List', 'sort', 'collections_list', 'sort', 'ofsn_collections_list_sort', 'sort', 'resource_handle_order_range', false, 'dependent'],
  ['Collections.listBinarySearch', 'List', 'binarySearch', 'collections_list_binary_search', 'find', 'ofsn_collections_list_binary_search_find', 'binarySearch', 'resource_handle_value_order_range_optional_index', true, 'dependent'],
  ['Collections.listReverse', 'List', 'reverse', 'collections_list', 'reverse', 'ofsn_collections_list_reverse', 'reverse', 'resource_handle_range', false, 'dependent'],
  ['Collections.listRotate', 'List', 'rotate', 'collections_list_rotation', 'move', 'ofsn_collections_list_rotation_move', 'rotate', 'resource_handle_range_distance', true, 'dependent'],
  ['Collections.listEqual', 'List', 'equals', 'collections_list_equality', 'compare', 'ofsn_collections_list_equality_compare', 'equals', 'resource_handle_pair_scalar_out', true, 'dependent'],
  ['Collections.dequeCreate', 'Deque', 'create', 'collections_deque', 'create', 'ofsn_collections_deque_create', 'create', 'value_kind_limits_resource_handle', false, 'create'],
  ['Collections.dequeDestroy', 'Deque', 'dispose', 'collections_deque', 'destroy', 'ofsn_collections_deque_destroy', '~Deque', 'resource_handle_destroy', false, 'dependent'],
  ['Collections.dequeGetSize', 'Deque', 'size', 'collections_deque_size', 'get', 'ofsn_collections_deque_size_get', 'size', 'resource_handle_scalar_out', true, 'dependent'],
  ['Collections.dequeClear', 'Deque', 'clear', 'collections_deque', 'clear', 'ofsn_collections_deque_clear', 'clear', 'resource_handle', false, 'dependent'],
  ['Collections.dequePush', 'Deque', 'push', 'collections_deque', 'push', 'ofsn_collections_deque_push', 'push', 'resource_handle_end_value_copy', false, 'dependent'],
  ['Collections.dequePeek', 'Deque', 'peek', 'collections_deque', 'peek', 'ofsn_collections_deque_peek', 'peek', 'resource_handle_end_optional_independent_copy', false, 'independent'],
  ['Collections.dequePop', 'Deque', 'pop', 'collections_deque', 'pop', 'ofsn_collections_deque_pop', 'pop', 'resource_handle_end_optional_independent_copy', false, 'independent'],
  ['Collections.mapCreate', 'Map', 'create', 'collections_map', 'create', 'ofsn_collections_map_create', 'create', 'value_kind_limits_resource_handle', false, 'create'],
  ['Collections.mapDestroy', 'Map', 'dispose', 'collections_map', 'destroy', 'ofsn_collections_map_destroy', '~Map', 'resource_handle_destroy', false, 'dependent'],
  ['Collections.mapGetSize', 'Map', 'size', 'collections_map_size', 'get', 'ofsn_collections_map_size_get', 'size', 'resource_handle_scalar_out', true, 'dependent'],
  ['Collections.mapClear', 'Map', 'clear', 'collections_map', 'clear', 'ofsn_collections_map_clear', 'clear', 'resource_handle', false, 'dependent'],
  ['Collections.mapPut', 'Map', 'set', 'collections_map', 'set', 'ofsn_collections_map_set', 'set', 'resource_handle_key_value_copy_scalar_out', true, 'dependent'],
  ['Collections.mapGet', 'Map', 'get', 'collections_map', 'get', 'ofsn_collections_map_get', 'get', 'resource_handle_key_optional_independent_copy', false, 'independent'],
  ['Collections.mapRemove', 'Map', 'remove', 'collections_map', 'remove', 'ofsn_collections_map_remove', 'remove', 'resource_handle_key_optional_independent_copy', false, 'independent'],
  ['Collections.setCreate', 'Set', 'create', 'collections_set', 'create', 'ofsn_collections_set_create', 'create', 'value_kind_limits_resource_handle', false, 'create'],
  ['Collections.setDestroy', 'Set', 'dispose', 'collections_set', 'destroy', 'ofsn_collections_set_destroy', '~Set', 'resource_handle_destroy', false, 'dependent'],
  ['Collections.setGetSize', 'Set', 'size', 'collections_set_size', 'get', 'ofsn_collections_set_size_get', 'size', 'resource_handle_scalar_out', true, 'dependent'],
  ['Collections.setClear', 'Set', 'clear', 'collections_set', 'clear', 'ofsn_collections_set_clear', 'clear', 'resource_handle', false, 'dependent'],
  ['Collections.setAdd', 'Set', 'add', 'collections_set', 'add', 'ofsn_collections_set_add', 'add', 'resource_handle_value_copy_scalar_out', false, 'dependent'],
  ['Collections.setContains', 'Set', 'contains', 'collections_set', 'exists', 'ofsn_collections_set_exists', 'contains', 'resource_handle_value_copy_scalar_out', true, 'dependent'],
  ['Collections.setRemove', 'Set', 'remove', 'collections_set', 'remove', 'ofsn_collections_set_remove', 'remove', 'resource_handle_value_copy_scalar_out', false, 'dependent'],
].map(([declarationId, owner, method, publicSubject, publicVerb, cSymbol, cppMethod, carrier, renameRequired, resource]) => ({
  rowId: `collections:method:${declarationId}`,
  declarationId,
  owner,
  method,
  publicSubject,
  publicVerb,
  cSymbol,
  cppMethod,
  carrier,
  renameRequired,
  resource,
  retained: COLLECTION_RETAINED_METHODS.has(declarationId),
})));

const BATCH_04_TYPE_EXPECTATIONS = Object.freeze([
  {
    owner: 'Value',
    resource: false,
    carrier: 'canonical_json',
    targetFields: { bytesPayload: 'bytes', kind: 'ValueKind', scalarPayload: 'uint64' },
  },
  {
    owner: 'List',
    resource: false,
    carrier: 'canonical_json',
    targetFields: { values: 'Value[]' },
  },
  { owner: 'Deque', resource: true, carrier: null, targetFields: null },
  {
    owner: 'Map',
    resource: false,
    carrier: 'canonical_json',
    targetFields: { keys: 'Value[]', values: 'Value[]' },
  },
  {
    owner: 'Set',
    resource: false,
    carrier: 'canonical_json',
    targetFields: { values: 'Value[]' },
  },
].map((expected) => ({ ...expected, rowId: `collections:type:${expected.owner}` })));

const LIST_ALGORITHM_OUTPUTS = new Set([
  'Collections.listSort',
  'Collections.listReverse',
  'Collections.listRotate',
]);
const BATCH_04_CURRENT_PUBLIC_RENAMES = Object.freeze({
  'Collections.listRotate': Object.freeze(['collections_list', 'rotate', 'ofsn_collections_list_rotate']),
  'Collections.listEqual': Object.freeze(['collections_list', 'equal', 'ofsn_collections_list_equal']),
});
const BATCH_04_CURRENT_C_SYMBOLS = Object.freeze({
  'collections:method:Collections.listRotate': 'ofsn_collections_list_rotate',
  'collections:method:Collections.listEqual': 'ofsn_collections_list_equal',
});

const TARGET_READBACK_PATH = new URL('../../../reports/migrations/v2/target-readback.json', import.meta.url);
const COLLECTIONS_DSL_PATH = new URL('../../../ofsl/dsl/modules/collections/collections.ofsl.ts', import.meta.url);
const COLLECTIONS_IR_PATH = new URL('../../../ofsl/ir/collections/collections.ir.json', import.meta.url);
const COLLECTIONS_IDL_PATH = new URL('../../../ofsl/idl/collections/collections.json', import.meta.url);
const COLLECTIONS_C_HEADER_PATH = new URL('../../../cpp/c_api/ofsn_collections.h', import.meta.url);
const COLLECTIONS_TS_TYPES_PATH = resolveOfslLayoutPath(OUTPUT_LAYOUT, 'dist/ts/collections/CollectionsTypes.ts');
const COLLECTIONS_TS_VALUE_PATH = resolveOfslLayoutPath(OUTPUT_LAYOUT, 'dist/ts/collections/owners/Value.ts');
const COLLECTIONS_TS_LIST_PATH = resolveOfslLayoutPath(OUTPUT_LAYOUT, 'dist/ts/collections/owners/List.ts');
const COLLECTIONS_TS_MAP_PATH = resolveOfslLayoutPath(OUTPUT_LAYOUT, 'dist/ts/collections/owners/Map.ts');
const COLLECTIONS_TS_SET_PATH = resolveOfslLayoutPath(OUTPUT_LAYOUT, 'dist/ts/collections/owners/Set.ts');
const COLLECTIONS_CPP_SDK_PATH = resolveOfslLayoutPath(OUTPUT_LAYOUT, 'dist/cpp_sdk/collections/Collections.hpp');
const COLLECTIONS_CPP_VALUE_PATH = resolveOfslLayoutPath(OUTPUT_LAYOUT, 'dist/cpp_sdk/collections/owners/Value.hpp');
const COLLECTIONS_CPP_LIST_PATH = resolveOfslLayoutPath(OUTPUT_LAYOUT, 'dist/cpp_sdk/collections/owners/List.hpp');
const COLLECTIONS_CPP_MAP_PATH = resolveOfslLayoutPath(OUTPUT_LAYOUT, 'dist/cpp_sdk/collections/owners/Map.hpp');
const COLLECTIONS_CPP_SET_PATH = resolveOfslLayoutPath(OUTPUT_LAYOUT, 'dist/cpp_sdk/collections/owners/Set.hpp');

const COLLECTIONS_SCHEMA_TYPES = Object.freeze({
  Value: {
    action: 'move',
    exposure: 'value_type',
    fields: [
      { name: 'kind', type: { type: 'ValueKind' } },
      { name: 'scalarPayload', type: { type: 'uint64' } },
      { name: 'bytesPayload', type: { type: 'bytes' } },
    ],
    kind: 'struct',
    publicOwner: 'collections.Value',
  },
  List: {
    action: 'move',
    exposure: 'value_type',
    fields: [{ name: 'values', type: { items: { type: 'Value' }, type: 'array' } }],
    kind: 'struct',
    publicOwner: 'collections.List',
  },
  Deque: {
    action: 'move',
    exposure: 'portable_api',
    kind: 'resource',
    lifecycle: { create: 'dequeCreate', destroy: 'dequeDestroy' },
    publicOwner: 'collections.Deque',
    resourceCapability: 'linearized',
    threadSafe: false,
  },
  Map: {
    action: 'move',
    exposure: 'value_type',
    fields: [
      { name: 'keys', type: { items: { type: 'Value' }, type: 'array' } },
      { name: 'values', type: { items: { type: 'Value' }, type: 'array' } },
    ],
    kind: 'struct',
    publicOwner: 'collections.Map',
  },
  Set: {
    action: 'move',
    exposure: 'value_type',
    fields: [{ name: 'values', type: { items: { type: 'Value' }, type: 'array' } }],
    kind: 'struct',
    publicOwner: 'collections.Set',
  },
});

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function assertCollectionsGeneratedProjections(selected) {
  const dsl = readFileSync(COLLECTIONS_DSL_PATH, 'utf8');
  assert.match(dsl, /interface Value \{[\s\S]*kind: ValueKind;[\s\S]*scalarPayload: uint64;[\s\S]*bytesPayload: bytes;[\s\S]*\}/);
  assert.match(dsl, /interface List \{[\s\S]*values: Value\[\];[\s\S]*\}/);
  assert.match(dsl, /interface Map \{[\s\S]*keys: Value\[\];[\s\S]*values: Value\[\];[\s\S]*\}/);
  assert.match(dsl, /interface Set \{[\s\S]*values: Value\[\];[\s\S]*\}/);
  for (const method of ['listSort', 'listReverse', 'listRotate']) {
    assert.match(dsl, new RegExp(`abstract ${method}\\([^)]+\\): List;`), `DSL ${method} 必须返回 List`);
  }

  for (const path of [COLLECTIONS_IR_PATH, COLLECTIONS_IDL_PATH]) {
    const schema = readJson(path);
    for (const [name, expected] of Object.entries(COLLECTIONS_SCHEMA_TYPES)) {
      assert.deepEqual(schema.types?.[name], expected, `${path.pathname} 类型投影漂移：${name}`);
    }
    for (const method of LIST_ALGORITHM_OUTPUTS) {
      const functionName = method.slice('Collections.'.length);
      const fn = schema.services?.Collections?.functions?.[functionName];
      assert.deepEqual(fn?.returns, { type: 'List' }, `${path.pathname} ${functionName} 必须返回 List`);
      assert.equal(fn?.generatedCoreAnchor, `ofsl::collections::${functionName}`, `${path.pathname} ${functionName} anchor 漂移`);
    }
  }

  const cHeader = readFileSync(COLLECTIONS_C_HEADER_PATH, 'utf8');
  for (const row of selected.filter((candidate) => candidate.action === 'move')) {
    const currentSymbol = BATCH_04_CURRENT_C_SYMBOLS[row.rowId] ?? row.cSymbol;
    assert.match(cHeader, new RegExp(`\\b${escapeRegex(currentSymbol)}\\s*\\(`), `C ABI 缺少 Collections symbol：${currentSymbol}`);
  }
  for (const symbol of ['ofsn_collections_value_create', 'ofsn_collections_list_sort', 'ofsn_collections_list_reverse', 'ofsn_collections_list_rotate']) {
    const declaration = cHeader.match(new RegExp(`\\b${escapeRegex(symbol)}\\s*\\(([^;]+)`))?.[1] ?? '';
    assert.match(declaration, /out_buf/);
    assert.match(declaration, /out_cap/);
    assert.match(declaration, /out_len/);
  }

  const tsTypes = readFileSync(COLLECTIONS_TS_TYPES_PATH, 'utf8');
  const tsValue = readFileSync(COLLECTIONS_TS_VALUE_PATH, 'utf8');
  const tsList = readFileSync(COLLECTIONS_TS_LIST_PATH, 'utf8');
  const tsMap = readFileSync(COLLECTIONS_TS_MAP_PATH, 'utf8');
  const tsSet = readFileSync(COLLECTIONS_TS_SET_PATH, 'utf8');
  assert.match(tsTypes, /kind: ValueKind;[\s\S]*scalarPayload: bigint;[\s\S]*bytesPayload: Uint8Array;/);
  assert.match(tsTypes, /interface List \{[\s\S]*values: Array<Value>;[\s\S]*\}/);
  assert.match(tsTypes, /interface Map \{[\s\S]*keys: Array<Value>;[\s\S]*values: Array<Value>;[\s\S]*\}/);
  assert.match(tsTypes, /interface Set \{[\s\S]*values: Array<Value>;[\s\S]*\}/);
  assert.match(tsValue, /static async create\(kind: ValueKind, scalarPayload: bigint, bytesPayload: Uint8Array\): Promise<Value>/);
  assert.match(tsList, /static async sort\([^)]*\): Promise<List>/);
  assert.match(tsList, /static async reverse\([^)]*\): Promise<List>/);
  assert.match(tsList, /static async rotate\([^)]*\): Promise<List>/);
  assert.match(tsMap, /readonly keys!: Array<Value>;[\s\S]*readonly values!: Array<Value>;/);
  assert.match(tsSet, /readonly values!: Array<Value>;/);

  const cpp = readFileSync(COLLECTIONS_CPP_SDK_PATH, 'utf8');
  const cppValue = readFileSync(COLLECTIONS_CPP_VALUE_PATH, 'utf8');
  const cppList = readFileSync(COLLECTIONS_CPP_LIST_PATH, 'utf8');
  const cppMap = readFileSync(COLLECTIONS_CPP_MAP_PATH, 'utf8');
  const cppSet = readFileSync(COLLECTIONS_CPP_SET_PATH, 'utf8');
  for (const owner of ['Value', 'List', 'Map', 'Set']) {
    assert.match(cpp, new RegExp(`#include \\"owners/${owner}\\.hpp\\"`), `Collections.hpp 缺少 ${owner} owner include`);
  }
  assert.match(cppValue, /struct Value \{[\s\S]*ValueKind kindValue\{\};[\s\S]*uint64_t scalarPayload\{\};[\s\S]*::openfsn::Bytes bytesPayload\{\};/);
  assert.match(cppList, /struct List \{[\s\S]*::openfsn::Array<::openfsn::collections::Value> values\{\};[\s\S]*static ::openfsn::Result<::openfsn::collections::List> sort\(/);
  assert.match(cppList, /static ::openfsn::Result<::openfsn::collections::List> reverse\(/);
  assert.match(cppList, /static ::openfsn::Result<::openfsn::collections::List> rotate\(/);
  assert.match(cppMap, /struct Map \{[\s\S]*::openfsn::Array<::openfsn::collections::Value> keys\{\};[\s\S]*::openfsn::Array<::openfsn::collections::Value> values\{\};/);
  assert.match(cppSet, /struct Set \{[\s\S]*::openfsn::Array<::openfsn::collections::Value> values\{\};/);
}

function lifecycle(owner) {
  return { create: 'create', destroy: 'destroy', kind: 'linearized', ownerInstance: owner, ownerUnit: 'collections' };
}

function hasReviewedTypeSemantics(row, expected) {
  const resourceLifecycle = expected.resource ? lifecycle(expected.owner) : null;
  return row.status === 'decision-reviewed'
    && row.action === 'move'
    && row.exposure === (expected.resource ? 'portable_api' : 'value_type')
    && row.carrier === expected.carrier
    && JSON.stringify(row.targetFields) === JSON.stringify(expected.targetFields)
    && row.publicOwner === `collections.${expected.owner}`
    && row.resourceCapability === (expected.resource ? 'linearized' : null)
    && row.semanticRetention === true
    && row.ownerUnit === 'collections'
    && row.ownerInstance === (expected.resource ? expected.owner : null)
    && row.oldSurfaceAction === 'delete'
    && row.encodingDecision === 'canonical_json'
    && row.readbackDigest === null
    && JSON.stringify(row.lifecycle) === JSON.stringify(resourceLifecycle)
    && JSON.stringify(row.destroySemantics) === JSON.stringify(resourceLifecycle);
}

test('Batch0.4 Collections 19 个保留方法与 24 个删除方法必须整批闭合', () => {
  const rows = targetRows();
  assert.equal(BATCH_04_COLLECTION_EXPECTATIONS.every((expected) => isClosedPublicVerb(expected.publicVerb)), true);
  const currentInventory = extractCurrentInventory();
  const current = new Map(currentInventory.rows.map((row) => [row.rowId, row]));
  const selected = BATCH_04_COLLECTION_EXPECTATIONS.map((expected) => rows.find((row) => row.rowId === expected.rowId));
  const types = BATCH_04_TYPE_EXPECTATIONS.map((expected) => rows.find((row) => row.rowId === expected.rowId));
  assert.deepEqual(
    {
      currentRows: currentInventory.rows.length,
      targetRows: rows.length,
      missingMethods: selected.filter((row) => !row).length,
      blockedMethods: selected.filter((row) => row?.status === 'blocked').length,
      retainedMethods: selected.filter((row, index) => row?.action === 'move' && BATCH_04_COLLECTION_EXPECTATIONS[index].retained).length,
      deletedMethods: selected.filter((row, index) => row?.action === 'delete' && !BATCH_04_COLLECTION_EXPECTATIONS[index].retained).length,
      dequeRetainedMethods: selected.filter((row, index) => row?.action === 'move'
        && BATCH_04_COLLECTION_EXPECTATIONS[index].owner === 'Deque').length,
      missingTypes: types.filter((row) => !row).length,
      typeSemanticMismatches: types.filter((row, index) => !hasReviewedTypeSemantics(row, BATCH_04_TYPE_EXPECTATIONS[index])).length,
    },
    {
      currentRows: 351,
      targetRows: 351,
      missingMethods: 0,
      blockedMethods: 0,
      retainedMethods: 19,
      deletedMethods: 24,
      dequeRetainedMethods: 7,
      missingTypes: 0,
      typeSemanticMismatches: 0,
    },
    'Batch0.4 必须保持 351/351 行，并以 19 个 retain 与 24 个 delete 一次性闭合',
  );
  assert.equal([...selected, ...types].filter((row) => row.publicOwner !== null).every((row) => PUBLIC_OWNER_PATTERN.test(row.publicOwner)), true, 'Batch0.4 owner 必须符合唯一 grammar');
  assert.deepEqual(
    selected.filter((row, index) => BATCH_04_COLLECTION_EXPECTATIONS[index].retained && row.renameRequired).map((row) => row.rowId).sort(),
    BATCH_04_COLLECTION_EXPECTATIONS.filter((expected) => expected.retained && expected.renameRequired).map((expected) => expected.rowId).sort(),
  );

  for (const expected of BATCH_04_COLLECTION_EXPECTATIONS) {
    const row = rows.find((candidate) => candidate.rowId === expected.rowId);
    const currentRow = current.get(expected.rowId);
    assert.ok(row, `缺少 Batch0.4 target row：${expected.rowId}`);
    const currentRename = BATCH_04_CURRENT_PUBLIC_RENAMES[expected.declarationId];
    if (currentRename) assert.deepEqual([currentRow.publicSubject, currentRow.publicVerb, currentRow.cSymbol], currentRename, `${expected.rowId} 当前命名`);

    if (!expected.retained) {
      assert.deepEqual(
        {
          action: row.action,
          targetDeclarationId: row.targetDeclarationId,
          exposure: row.exposure,
          publicOwner: row.publicOwner,
          publicSubject: row.publicSubject,
          publicVerb: row.publicVerb,
          cHeader: row.cHeader,
          cSymbol: row.cSymbol,
          cppNamespace: row.cppNamespace,
          cppClass: row.cppClass,
          cppMethod: row.cppMethod,
          tsExport: row.tsExport,
          wasmExport: row.wasmExport,
          packageExport: row.packageExport,
          semanticRetention: row.semanticRetention,
          resourceCapability: row.resourceCapability,
          ownerInstance: row.ownerInstance,
          lifecycle: row.lifecycle,
          destroySemantics: row.destroySemantics,
          resourceResult: row.resourceResult,
        },
        {
          action: 'delete',
          targetDeclarationId: null,
          exposure: 'portable_api',
          publicOwner: null,
          publicSubject: null,
          publicVerb: null,
          cHeader: null,
          cSymbol: null,
          cppNamespace: null,
          cppClass: null,
          cppMethod: null,
          tsExport: null,
          wasmExport: null,
          packageExport: null,
          semanticRetention: false,
          resourceCapability: null,
          ownerInstance: null,
          lifecycle: null,
          destroySemantics: null,
          resourceResult: { dependencies: [], relation: null },
        },
        `Batch0.4 delete projection 漂移：${expected.rowId}`,
      );
      assert.equal(row.status, 'decision-reviewed');
      assert.equal(row.verbDecisionStatus, 'accepted');
      assert.equal(row.renameRequired, false);
      assert.equal(row.oldSurfaceAction, 'delete');
      assert.equal(row.readbackDigest, null);
      assert.deepEqual(row.requires, []);
      assert.equal(row.ownerUnit, 'collections');
      continue;
    }

    const resourceLifecycle = expected.owner === 'Deque' ? lifecycle(expected.owner) : null;
    assert.deepEqual(
      {
        targetDeclarationId: row.targetDeclarationId,
        publicOwner: row.publicOwner,
        publicSubject: row.publicSubject,
        publicVerb: row.publicVerb,
        cHeader: row.cHeader,
        cSymbol: row.cSymbol,
        cppNamespace: row.cppNamespace,
        cppClass: row.cppClass,
        cppMethod: row.cppMethod,
        tsExport: row.tsExport,
        wasmExport: row.wasmExport,
        packageExport: row.packageExport,
      },
      {
        targetDeclarationId: `collections.${expected.owner}.${expected.method}`,
        publicOwner: `collections.${expected.owner}`,
        publicSubject: expected.publicSubject,
        publicVerb: expected.publicVerb,
        cHeader: 'ofsn_collections.h',
        cSymbol: expected.cSymbol,
        cppNamespace: 'openfsn::collections',
        cppClass: expected.owner,
        cppMethod: expected.cppMethod,
        tsExport: expected.owner,
        wasmExport: expected.cSymbol,
        packageExport: `collections/${expected.owner}`,
      },
      `Batch0.4 projection 漂移：${expected.rowId}`,
    );
    assert.equal(row.action, 'move');
    assert.equal(row.status, 'decision-reviewed');
    assert.equal(row.verbDecisionStatus, 'accepted');
    assert.equal(row.semanticRetention, true);
    assert.equal(row.renameRequired, expected.renameRequired);
    assert.equal(row.oldSurfaceAction, 'delete');
    assert.equal(row.oldSurfaceNegative, null);
    assert.equal(row.readbackDigest, null);
    assert.deepEqual(row.requires, []);
    assert.deepEqual(row.permissionVariants, []);
    assert.equal(row.threadSafe, false);
    assert.equal(row.resourceCapability, expected.owner === 'Deque' ? 'linearized' : null);
    assert.equal(row.ownerInstance, expected.owner === 'Deque' ? expected.owner : null);
    assert.deepEqual(row.lifecycle, resourceLifecycle);
    assert.deepEqual(row.destroySemantics, resourceLifecycle);
    assert.equal(row.ownerUnit, 'collections');
    assert.deepEqual(
      row.resourceResult,
      expected.owner !== 'Deque'
        ? { dependencies: [], relation: 'independent' }
        : expected.resource === 'create' || expected.resource === 'independent'
        ? { dependencies: [], relation: 'independent' }
        : { dependencies: [`collections.${expected.owner}.create`], relation: 'dependent' },
    );
    assert.equal(expected.owner === 'Deque' || !String(row.carrier).startsWith('resource_handle'), true,
      `Batch0.4 host-owned method 不得携带 resource_handle：${expected.rowId}`);
    assert.deepEqual(row.inputs, currentRow.inputs);
    const expectedOutput = LIST_ALGORITHM_OUTPUTS.has(expected.declarationId) ? { type: 'List' } : currentRow.output;
    assert.deepEqual(row.output, expectedOutput);
    assert.deepEqual(row.cSignature, { parameters: currentRow.inputs, result: expectedOutput, return: 'ofsn_status_t' });
    if (LIST_ALGORITHM_OUTPUTS.has(expected.declarationId)) {
      assert.equal(row.carrier, 'canonical_json', `List 算法必须使用 canonical_json 两阶段输出：${expected.rowId}`);
    }
    assert.match(row.authorityBasis, new RegExp(`#collections-benchmark/row/${expected.rowId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  }

  for (const expected of BATCH_04_TYPE_EXPECTATIONS) {
    const row = rows.find((candidate) => candidate.rowId === expected.rowId);
    assert.ok(row, `缺少 Batch0.4 type row：${expected.rowId}`);
    assert.equal(hasReviewedTypeSemantics(row, expected), true, `Batch0.4 type 资源/值语义漂移：${expected.rowId}`);
    assert.match(row.authorityBasis, new RegExp(`#collections-benchmark/type/${expected.rowId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  }

  assertCollectionsGeneratedProjections(selected);
  const targetReadback = JSON.parse(readFileSync(TARGET_READBACK_PATH, 'utf8'));
  assert.equal(targetReadback.generatedCoreAnchor?.count, 235, 'active14 generatedCoreAnchor 必须覆盖235个方法');

  const collision = structuredClone(rows);
  collision.find((row) => row.rowId === 'collections:method:Collections.valueClone').cSymbol = 'ofsn_collections_value_create';
  assert.throws(() => validateReviewedProjectionUniqueness(collision), /projection collision/);
  for (const rowId of [
    'collections:method:Collections.mapPut',
    'collections:method:Collections.setContains',
  ]) {
    const row = rows.find((candidate) => candidate.rowId === rowId);
    assert.equal(row.action, 'delete', `${rowId} 必须保持 delete`);
    const projectionKeys = [
      'targetDeclarationId', 'publicOwner', 'publicSubject', 'publicVerb',
      'cHeader', 'cSymbol', 'cSignature', 'cppNamespace', 'cppClass', 'cppMethod',
      'tsExport', 'wasmExport', 'packageExport', 'generatedCoreAnchor',
    ];
    assert.deepEqual(
      projectionKeys.map((key) => row[key]),
      Array(projectionKeys.length).fill(null),
      `${rowId} delete projection 必须全部清空`,
    );
  }
});
