import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { VALUE_KIND_DESCRIPTORS } from '../../scripts/compiler/lib/type-registry.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { assertWave1Allocation, outputRootFromArgs } from './v2/assert-wave1-allocation.mjs';

const outputRoot = outputRootFromArgs(process.argv.slice(2));

const sourcePath = 'ofsl/dsl/modules/collections/collections.ofsl.ts';
const irPath = 'ofsl/ir/collections/collections.ir.json';
const idlPath = 'ofsl/idl/collections/collections.json';
const root = new URL('../../', import.meta.url);
const retainedFunctions = [
  'dequeCreate', 'valueCreate', 'valueClone', 'valueGetKind', 'valueGetScalar', 'valueCopyBytes',
  'dequeDestroy', 'dequeGetSize', 'dequeClear', 'dequePush', 'dequePeek', 'dequePop',
  'listSort', 'listBinarySearch', 'listReverse', 'listRotate', 'listEqual',
  'valueEncodeCanonicalJson', 'valueDecodeCanonicalJson', 'ownerCleanup',
];
const deletedFunctions = [];

test('Collections v2 DSL 必须由现有 Compiler 唯一重建 frozen IR/IDL', () => {
  const required = [sourcePath, irPath, idlPath];
  assert.deepEqual(required.filter((path) => !existsSync(new URL(path, root))), []);
  const source = readFileSync(new URL(sourcePath, root), 'utf8').replaceAll('\r\n', '\n');
  const failures = [];
  const parsed = parseSource(source, sourcePath, failures);
  const semantic = resolveTypes(buildSemanticModel(parsed, failures), failures, 'v2');
  const ir = canonicalizeIr(emitIr({
    ...semantic,
    _provenance: { _source: sourcePath, _dslHash: createHash('sha256').update(source).digest('hex') },
  }, 'v2'));
  verifyIr(ir, semantic, failures, 'v2');
  const idl = emitIdl(ir, failures, 'v2');
  assert.deepEqual(failures, []);
  assert.deepEqual(loadJson(irPath), ir);
  assert.deepEqual(loadJson(idlPath), idl);
  assert.equal(ir.irVersion, '2.1');
  assert.deepEqual(ir.permissionDefinitions, []);
  assert.equal(ir.since, '2.0.0');
  assert.equal(idl.idlVersion, '2.1.0');
  assert.deepEqual(idl.permissionDefinitions, []);
  for (const contract of [ir, idl]) {
    for (const fn of Object.values(contract.services.Collections.functions)) {
      assert.deepEqual(fn.attributes.requires, { all: [] });
      assert.equal(fn.attributes.authorizationRoute, 'legacy_literal');
    }
  }
});

test('Collections 必须只公开 Deque resource，并冻结 20 retain/0 delete', () => {
  const idl = loadJson(idlPath);
  const resources = Object.entries(idl.types).filter(([, type]) => type.kind === 'resource');
  assert.deepEqual(resources.map(([name]) => name), ['Deque']);
  assert.deepEqual(idl.types.Deque.lifecycle, { create: 'dequeCreate', destroy: 'dequeDestroy', ownerCleanup: 'ownerCleanup' });
  assert.deepEqual(idl.types.Value.fields, [
    { name: 'kind', type: { type: 'ValueKind' } },
    { name: 'scalarPayload', type: { type: 'uint64' } },
    { name: 'bytesPayload', type: { type: 'bytes' } },
  ]);
  assert.deepEqual(idl.types.List.fields, [
    { name: 'values', type: { type: 'array', items: { type: 'Value' } } },
  ]);
  assert.equal(idl.types.Map, undefined);
  assert.equal(idl.types.Set, undefined);
  const functions = idl.services.Collections.functions;
  assert.deepEqual(Object.keys(functions).filter((name) => functions[name].action !== 'delete'), retainedFunctions);
  assert.deepEqual(Object.keys(functions).filter((name) => functions[name].action === 'delete'), deletedFunctions);
  assert.equal(retainedFunctions.length, 20);
  assert.equal(deletedFunctions.length, 0);
  for (const name of retainedFunctions) {
    assert.equal(functions[name].generatedCoreAnchor, `ofsl::collections::${name}`);
  }
});

test('Collections ValueKind、canonical JSON 与 two-phase carrier 必须复用唯一 v2 投影', () => {
  const idl = loadJson(idlPath);
  const expectedKinds = VALUE_KIND_DESCRIPTORS.map(({ enumName: name, value }) => ({ name, value }));
  assert.deepEqual(idl.types.ValueKind.values, expectedKinds);
  assert.equal(idl.encoding.composite, 'utf8_json');
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'collections',
    sdkSurface: 'Collections',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  assert.deepEqual(failures, []);
  assert.deepEqual(context.resourceModels.map(({ name }) => name), ['Deque']);
  assert.deepEqual(context.functions.map(({ name }) => name), retainedFunctions);
  for (const name of ['valueCreate', 'valueClone', 'valueCopyBytes', 'listSort', 'listReverse', 'listRotate', 'valueEncodeCanonicalJson', 'valueDecodeCanonicalJson']) {
    assert.deepEqual(context.functions.find((fn) => fn.name === name).cAbi.returns.cDecls,
      ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len']);
  }
  assert.deepEqual(context.functions.find((fn) => fn.name === 'listBinarySearch').cAbi.returns.cDecls,
    ['uint64_t* out_value', 'int32_t* out_present']);
  assertWave1Allocation('collections', [
    'collections:type:List', 'collections:type:Map', 'collections:type:Set',
    'collections:type:SortOrder', 'collections:type:Value', 'collections:type:ValueKind',
    ...['valueCreate', 'valueClone', 'valueGetKind', 'valueGetScalar', 'valueCopyBytes',
      'listSort', 'listBinarySearch', 'listReverse', 'listRotate', 'listEqual',
      'valueEncodeCanonicalJson', 'valueDecodeCanonicalJson']
      .map((name) => `collections:method:Collections.${name}`),
  ], { root: outputRoot });
});

function loadJson(path) {
  return JSON.parse(readFileSync(new URL(path, root), 'utf8'));
}
