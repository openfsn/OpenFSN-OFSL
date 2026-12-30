import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveTypeProfile, resolveTypeProfileByIdlVersion, resolveUniformTypeProfileByIdlVersions } from '../../scripts/compiler/lib/type-registry.mjs';
import { parsePermissionJson, permissionRequirements } from '../../scripts/compiler/lib/permission-metadata.mjs';
import { isCurrentIdlSchema } from '../../scripts/generator/lib/load-idl.mjs';

test('新旧格式精确分派，生产 profile 仅发射新格式', () => {
  assert.equal(resolveTypeProfile('v2').idlVersion, '2.1.0');
  assert.equal(resolveTypeProfileByIdlVersion('2.0.0').irVersion, '2.0');
  assert.equal(resolveTypeProfileByIdlVersion('2.1.0').irVersion, '2.1');
  assert.throws(() => resolveTypeProfileByIdlVersion('2.2.0'), /unknown OFSL/);
  assert.throws(() => resolveUniformTypeProfileByIdlVersions(['2.0.0', '2.1.0']), /one explicit/);
  assert.equal(isCurrentIdlSchema({ idlVersion: '2.12.0' }), false);
  assert.deepEqual(permissionRequirements({ requires: ['logger.write'] }, '2.0.0'), ['logger.write']);
  assert.deepEqual(permissionRequirements({ requires: { all: ['logger.write'] } }, '2.1.0'), ['logger.write']);
});

test('标签 JSON 拒绝重复 key 与孤立 surrogate，保留合法 Unicode 原字节语义', () => {
  assert.throws(() => parsePermissionJson('{"all":[],"all":[]}'), /重复 JSON key/);
  assert.throws(() => parsePermissionJson('{"id":"\\ud800"}'), /surrogate/);
  assert.deepEqual(parsePermissionJson('{"id":"é"}'), { id: 'é' });
});
