import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  decodeOfslCanonicalJson,
  encodeOfslCanonicalJson,
} from '@openfsn/ofsl-runtime/canonicalJson';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildCanonicalJsonTypesLiteral } from '../../scripts/generator/lib/emit-context-sdk-preamble.mjs';

test('canonical JSON 类型表保留并解析嵌套 named alias', () => {
  const types = JSON.parse(buildCanonicalJsonTypesLiteral({
    Record: {kind: 'alias', target: {type: 'map', key: {type: 'string'}, value: {type: 'Count'}}},
    Count: {kind: 'alias', target: {type: 'uint64'}},
  }));
  const value = {large: 9007199254740995n};
  const options = {types, profile: 'v2'};
  const encoded = encodeOfslCanonicalJson({type: 'Record'}, value, options);
  assert.equal(encoded, '{"large":"9007199254740995"}');
  const decoded = decodeOfslCanonicalJson({type: 'Record'}, encoded, options);
  assert.equal(Object.getPrototypeOf(decoded), null, 'map 解码继续使用无原型对象');
  assert.deepEqual({...decoded}, value);
});

test('Collections v2 typed List facade 复用同一 canonical JSON profile 与 enum table', () => {
  const idl = JSON.parse(readFileSync(
    new URL('../../ofsl/idl/collections/collections.json', import.meta.url),
    'utf8',
  ));
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'collections',
    sdkSurface: 'Collections',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'module',
    coreBinding: 'generated_core_anchor',
  }, failures);

  assert.deepEqual(failures, []);
  assert.equal(context.canonicalJsonProfile, 'v2');
  const methods = Object.fromEntries(context.functions.map((fn) => [fn.name, fn]));
  const listReverseOwnerModel = context.tsSdkOwnerParts
    .flatMap((part) => part.functions)
    .find((fn) => fn.name === 'listReverse');
  assert.ok(listReverseOwnerModel, 'V2 List owner shard 必须包含 listReverse 投影');
  assert.equal(listReverseOwnerModel.sdkSignatureModel.tsParamList, 'list: List, offset: bigint, count: bigint');
  assert.equal(listReverseOwnerModel.sdkSignatureModel.tsReturnType, 'List');
  assert.doesNotMatch(listReverseOwnerModel.sdkSignatureModel.tsParamList, /Uint8Array|string/);
  assert.match(context.typescriptInlinePreamble, /export interface List \{\r?\n  values: Array<Value>;/);
  assert.match(context.typescriptInlinePreamble, /export interface Map \{\r?\n  keys: Array<Value>;\r?\n  values: Array<Value>;/);
  assert.match(context.typescriptInlinePreamble, /export interface Set \{\r?\n  values: Array<Value>;/);

  for (const name of ['valueClone', 'dequePeek', 'listReverse']) {
    const body = methods[name].cAbi.sdk.v2WasmBody;
    if (body.includes('encodeOfslCanonicalJson')) {
      assert.match(body, /encodeOfslCanonicalJson\([^;]+profile: 'v2'/, `${name} encode profile`);
    }
    if (body.includes('decodeOfslCanonicalJson')) {
      assert.match(body, /decodeOfslCanonicalJson\([^;]+profile: 'v2'/, `${name} decode profile`);
    }
  }

  const types = JSON.parse(context.canonicalJsonTypesLiteral);
  const value = {
    values: [{
      kind: 15,
      scalarPayload: 0n,
      bytesPayload: new Uint8Array([0, 255]),
    }],
  };
  const options = { types, profile: context.canonicalJsonProfile };
  const encoded = encodeOfslCanonicalJson({ type: 'List' }, value, options);
  assert.equal(encoded, '{"values":[{"bytesPayload":"AP8","kind":15,"scalarPayload":"0"}]}');
  assert.deepEqual(decodeOfslCanonicalJson({ type: 'List' }, encoded, options), value);
  assert.throws(
    () => encodeOfslCanonicalJson({ type: 'Value' }, { ...value.values[0], kind: 999 }, options),
    /unknown enum value 999/,
  );
});
