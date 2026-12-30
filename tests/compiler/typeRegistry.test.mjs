import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  PRIMITIVE_TYPE_DESCRIPTORS,
  PRIMITIVE_TYPE_NAMES,
  isPrimitiveTypeName,
  resolveTypeProfileByIdlVersion,
  resolveUniformTypeProfileByIdlVersions,
} from '../../scripts/compiler/lib/type-registry.mjs';
const repoUrl = new URL('../../', import.meta.url);

test('primitive 描述符是 Compiler 与 Schema 的唯一闭集 owner', () => {
  assert.deepEqual(PRIMITIVE_TYPE_NAMES, [
    'void',
    'bool',
    'int8',
    'uint8',
    'int16',
    'uint16',
    'int32',
    'uint32',
    'int64',
    'uint64',
    'float32',
    'float64',
    'string',
    'bytes',
  ]);
  assert.equal(new Set(PRIMITIVE_TYPE_NAMES).size, PRIMITIVE_TYPE_NAMES.length);
  assert.equal(PRIMITIVE_TYPE_DESCRIPTORS.length, PRIMITIVE_TYPE_NAMES.length);

  for (const descriptor of PRIMITIVE_TYPE_DESCRIPTORS) {
    assert.equal(descriptor.id, descriptor.name);
    assert.equal(descriptor.qualifiedName, `ofsl.primitive.${descriptor.id}`);
    assert.equal(typeof descriptor.cCarrier, 'string');
    assert.match(descriptor.wireClass, /^(none|scalar|utf8|bytes)$/);
    assert.match(descriptor.futureValueClass, /^(none|boolean|integer|float|string|bytes)$/);
    assert.equal(isPrimitiveTypeName(descriptor.name), true);
  }
  assert.equal(isPrimitiveTypeName('array'), false);
  assert.equal(isPrimitiveTypeName('not-a-type'), false);

  const idlSchema = JSON.parse(readFileSync(new URL('ofsl/schema/idl.v1.schema.json', repoUrl), 'utf8'));
  assert.deepEqual(idlSchema.$defs.primitiveTypeName.enum, PRIMITIVE_TYPE_NAMES);

});

test('fixed numeric primitive 描述符固定宽度、符号与 C carrier', () => {
  const byName = Object.fromEntries(PRIMITIVE_TYPE_DESCRIPTORS.map((descriptor) => [descriptor.name, descriptor]));
  assert.deepEqual(
    Object.fromEntries(
      ['int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64', 'float32', 'float64']
        .map((name) => [name, {
          widthBits: byName[name]?.widthBits,
          signed: byName[name]?.signed,
          floatingPoint: byName[name]?.floatingPoint,
          cCarrier: byName[name]?.cCarrier,
        }]),
    ),
    {
      int8: { widthBits: 8, signed: true, floatingPoint: false, cCarrier: 'int8_t' },
      uint8: { widthBits: 8, signed: false, floatingPoint: false, cCarrier: 'uint8_t' },
      int16: { widthBits: 16, signed: true, floatingPoint: false, cCarrier: 'int16_t' },
      uint16: { widthBits: 16, signed: false, floatingPoint: false, cCarrier: 'uint16_t' },
      int32: { widthBits: 32, signed: true, floatingPoint: false, cCarrier: 'int32_t' },
      uint32: { widthBits: 32, signed: false, floatingPoint: false, cCarrier: 'uint32_t' },
      int64: { widthBits: 64, signed: true, floatingPoint: false, cCarrier: 'int64_t' },
      uint64: { widthBits: 64, signed: false, floatingPoint: false, cCarrier: 'uint64_t' },
      float32: { widthBits: 32, signed: null, floatingPoint: true, cCarrier: 'float' },
      float64: { widthBits: 64, signed: null, floatingPoint: true, cCarrier: 'double' },
    },
  );
});

test('IR 与 IDL schema 的 primitive enum 必须与唯一 owner 完全一致', () => {
  const idlSchema = JSON.parse(readFileSync(new URL('ofsl/schema/idl.v1.schema.json', repoUrl), 'utf8'));
  const irSchema = JSON.parse(readFileSync(new URL('ofsl/schema/ir.v1.schema.json', repoUrl), 'utf8'));

  assert.deepEqual(idlSchema.$defs.primitiveTypeName.enum, PRIMITIVE_TYPE_NAMES);
  assert.deepEqual(irSchema.$defs.primitiveTypeName.enum, PRIMITIVE_TYPE_NAMES);
});

test('canonical IDL version 必须路由到唯一 type profile', () => {
  assert.equal(resolveTypeProfileByIdlVersion('1.0.0').name, 'v1');
  assert.equal(resolveTypeProfileByIdlVersion('2.0.0').name, 'v2');
  assert.throws(() => resolveTypeProfileByIdlVersion('3.0.0'), /unknown OFSL IDL version/);
  assert.equal(resolveUniformTypeProfileByIdlVersions(['1.0.0', '1.0.0']).name, 'v1');
  assert.equal(resolveUniformTypeProfileByIdlVersions(['2.0.0', '2.0.0']).name, 'v2');
  assert.throws(
    () => resolveUniformTypeProfileByIdlVersions(['1.0.0', '2.0.0']),
    /canonical IDL artifacts must use one explicit type profile/,
  );
});

test('类型消费者不得维护第二份 primitive 闭集', () => {
  const compilerConsumerPaths = [
    'scripts/compiler/lib/resolve-types.mjs',
    'scripts/compiler/lib/verify-ir.mjs',
  ];

  for (const consumerPath of compilerConsumerPaths) {
    const source = readFileSync(new URL(consumerPath, repoUrl), 'utf8');
    assert.equal(
      /(?:const|let|var)\s+PRIMITIVE_TYPES\s*=/.test(source),
      false,
      `${consumerPath} 不得定义本地 PRIMITIVE_TYPES`,
    );
    assert.match(
      source,
      /type-registry\.mjs/,
      `${consumerPath} 必须消费唯一类型描述符 owner`,
    );
  }

  const generatorPath = 'scripts/generator/lib/logical-type-model.mjs';
  const generatorSource = readFileSync(new URL(generatorPath, repoUrl), 'utf8');
  assert.doesNotMatch(generatorSource, /compiler\/lib\/type-registry\.mjs/);
  assert.doesNotMatch(generatorSource, /(?:const|let|var)\s+PRIMITIVE_TYPES\s*=/);
});
