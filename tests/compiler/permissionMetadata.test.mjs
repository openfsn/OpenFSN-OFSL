import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compileSourceUnitsInMemory } from '../../scripts/compiler/compile-dsl.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { verifyPermissionMetadata } from '../../scripts/compiler/lib/verify-permission-metadata.mjs';

const sourcePath = 'ofsl/dsl/modules/crypto_primitives/crypto_primitives.ofsl.ts';
const compile = () => compileSourceUnitsInMemory([sourcePath])[0];

test('生产 v2 编译发射明确的 2.1 权限格式和显式 legacy route', () => {
  const { ir, idl } = compile();
  assert.equal(ir.irVersion, '2.1');
  assert.equal(idl.idlVersion, '2.1.0');
  assert.ok(ir.permissionDefinitions.length > 0);
  for (const service of Object.values(idl.services)) {
    for (const fn of Object.values(service.functions)) {
      assert.equal(fn.attributes.authorizationRoute, 'legacy_literal');
      assert.ok(Array.isArray(fn.attributes.requires.all));
    }
  }
});

test('Verify 拒绝未定义权限而不是只接受相同前缀', () => {
  const { ir } = compile();
  const fn = Object.values(Object.values(ir.services)[0].functions)[0];
  fn.attributes.requires = { all: ['crypto_primitives.not_defined'] };
  const failures = [];
  verifyIr(ir, null, failures, 'v2');
  assert.ok(failures.some((failure) => /未定义权限/.test(failure)), failures.join('\n'));
});

test('Verify 拒绝重复定义和非法分类', () => {
  const { ir } = compile();
  ir.permissionDefinitions = [
    { id: 'crypto_primitives.invalid', kind: 'grantable' },
    { id: 'crypto_primitives.invalid', kind: 'assignable_action' },
  ];
  const failures = [];
  verifyIr(ir, null, failures, 'v2');
  assert.ok(failures.some((failure) => /重复权限/.test(failure)));
  assert.ok(failures.some((failure) => /权限分类/.test(failure)));
});

test('全部 registry 契约保留显式 route 与文件头定义书写面', () => {
  const registry = JSON.parse(readFileSync(new URL('../../ofsl/registry/modules.json', import.meta.url)));
  const names = Object.keys(registry.modules);
  const units = compileSourceUnitsInMemory(names.map((name) => `ofsl/dsl/modules/${name}/${name}.ofsl.ts`));
  const compiledNames = units.map(({ module }) => module);
  assert.deepEqual([...compiledNames].sort(), [...names].sort());
  assert.equal(new Set(compiledNames).size, compiledNames.length);
  for (const { sourcePath, module, idl } of units) {
    assert.equal(sourcePath, `ofsl/dsl/modules/${module}/${module}.ofsl.ts`);
    assert.ok(Array.isArray(idl.permissionDefinitions));
  }
});

test('同一次 Verify context 闭合跨单元的重复权限身份', () => {
  const { ir } = compile();
  const successor = structuredClone(ir);
  successor.module = 'storage';
  const context = {};
  const failures = [];
  verifyPermissionMetadata(ir, failures, context);
  verifyPermissionMetadata(successor, failures, context);
  assert.ok(failures.some((failure) => /重复权限 ID/.test(failure)));
});

function managedFixture() {
  const ir = compileSourceUnitsInMemory(['ofsl/dsl/modules/filesystem_io/filesystem_io.ofsl.ts'])[0].ir;
  const fn = ir.services.FilesystemIo.functions.open;
  const request = structuredClone(ir.types.OpenFileRequest);
  request.fields.push({ name: 'mode', type: { type: 'string' } });
  ir.types.ManagedOpenRequest = request;
  fn.params[0].type = { type: 'ManagedOpenRequest' };
  fn.cSymbol = 'ofsn_managed_file_open';
  fn.attributes.authorizationRoute = 'managed_r1';
  fn.attributes.requires = { all: ['filesystem.grant_valid'], select: { parameter: 'request', field: 'mode', cases: [
    { value: 'r', all: ['filesystem.read'] }, { value: 'w', all: ['filesystem.write'] },
  ] } };
  return ir;
}

test('selector 只允许新 managed open 的直接必填 string mode', () => {
  const valid = managedFixture();
  const failures = [];
  verifyPermissionMetadata(valid, failures);
  assert.deepEqual(failures, []);
  const mutations = [
    (ir) => { ir.types.ManagedOpenRequest.fields.at(-1).type = { type: 'optional', item: { type: 'string' } }; },
    (ir) => { ir.services.FilesystemIo.functions.open.params[0].type = { type: 'optional', item: { type: 'ManagedOpenRequest' } }; },
    (ir) => { ir.types.ManagedOpenRequest.kind = 'alias'; },
    (ir) => { ir.services.FilesystemIo.functions.open.cSymbol = 'ofsn_file_open'; },
    (ir) => { ir.services.FilesystemIo.functions.open.attributes.requires.select.cases[1].value = 'r'; },
    (ir) => { ir.services.FilesystemIo.functions.open.attributes.authorizationRoute = 'legacy_literal'; },
  ];
  for (const mutate of mutations) {
    const ir = managedFixture();
    mutate(ir);
    const rejected = [];
    verifyPermissionMetadata(ir, rejected);
    assert.ok(rejected.some((failure) => /非法 selector/.test(failure)), rejected.join('\n'));
  }
});

test('普通异步 managed selector 在未实现选择投影时 fail-closed', () => {
  const ir = managedFixture();
  ir.services.FilesystemIo.functions.open.attributes.async = true;
  const failures = [];
  verifyPermissionMetadata(ir, failures);
  assert.ok(failures.some((failure) => /普通异步边界暂不支持 select/.test(failure)), failures.join('\n'));
});
