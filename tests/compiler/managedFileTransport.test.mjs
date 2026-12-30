import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileSourceUnitsInMemory } from '../../scripts/compiler/compile-dsl.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';

const compileIo = () => compileSourceUnitsInMemory(['ofsl/dsl/modules/filesystem_io/filesystem_io.ofsl.ts'])[0];
const compileMeta = () => compileSourceUnitsInMemory(['ofsl/dsl/modules/filesystem_meta/filesystem_meta.ofsl.ts'])[0];

test('R2 七入口由原 DSL 发射显式 managed route 和 resource companion', () => {
  const { ir, idl } = compileIo();
  const { idl: metaIdl } = compileMeta();
  const functions = idl.services.FilesystemIo.functions;
  const metaFunctions = metaIdl.services.FilesystemMeta.functions;
  assert.ok(functions.syncOpen, '新同步 open 契约必须由 DSL 发射');
  const expected = { ownerParameter: 'owner', resource: 'return', companionParameter: 'companion', byteLength: 32, cleanup: 'ofsn_resource_cleanup_v1' };
  assert.deepEqual(functions.syncOpen.resourceCompanion, expected);
  assert.equal(functions.syncOpen.params.at(-1).direction, 'out');
  assert.equal(functions.syncOpen.params.at(-1).type.type, 'bytes');
  assert.equal(functions.syncOpen.returns.type, 'FileHandleRef');
  assert.deepEqual(metaFunctions.syncExists.attributes.ownedRequest, { parameter: 'request' });
  assert.equal(metaFunctions.syncExists.attributes.permissionDenied, 'false');
  assert.deepEqual(metaFunctions.syncExists.attributes.requires.all, ['filesystem.grant_valid', 'filesystem.stat']);
  assert.equal(metaFunctions.syncExists.attributes.authorizationRoute, 'managed_r1');
  for (const name of ['syncRead', 'syncWrite', 'syncOpen', 'handleRead', 'handleWrite', 'handleClose']) {
    assert.equal(functions[name].attributes.authorizationRoute, 'managed_r1');
  }
  assert.deepEqual(ir.services.FilesystemIo.functions.syncOpen.resourceCompanion, expected);
  assert.equal(functions.open.attributes.authorizationRoute, 'legacy_literal');
  assert.equal(functions.open.resourceCompanion, undefined);
});

test('R2 descriptor 不解除无关联 bytes out、错 owner 或任意 return/out 组合', () => {
  for (const mutate of [
    (fn) => { delete fn.resourceCompanion; },
    (fn) => { fn.resourceCompanion.ownerParameter = 'request'; },
    (fn) => { fn.resourceCompanion.byteLength = 31; },
    (fn) => { fn.resourceCompanion.resource = 'request'; },
    (fn) => { fn.resourceCompanion.cleanup = 'ofsn_file_close'; },
    (fn) => { fn.returns = { type: 'bool' }; },
    (fn) => { fn.params.push({ name: 'other', direction: 'out', type: { type: 'uint64' } }); },
  ]) {
    const { ir } = compileIo();
    const fn = ir.services.FilesystemIo.functions.syncOpen;
    assert.ok(fn, '先具备受管 open 合同');
    mutate(fn);
    const failures = [];
    verifyIr(ir, null, failures, 'v2');
    assert.ok(failures.some((failure) => /companion|out parameter|out parameters/.test(failure)), failures.join('\n'));
  }
});

test('R2 permissionDenied 仅 bool managed，ownedRequest 必须为直接 struct input', () => {
  for (const mutate of [
    (fn) => { fn.attributes.permissionDenied = 'true'; },
    (fn) => { fn.attributes.authorizationRoute = 'legacy_literal'; },
    (fn) => { fn.attributes.ownedRequest.parameter = 'owner'; },
    (fn) => { fn.returns = { type: 'uint64' }; },
  ]) {
    const { ir } = compileMeta();
    const fn = ir.services.FilesystemMeta.functions.syncExists;
    assert.ok(fn);
    mutate(fn);
    const failures = [];
    verifyIr(ir, null, failures, 'v2');
    assert.ok(failures.some((failure) => /permissionDenied|ownedRequest/.test(failure)), failures.join('\n'));
  }
});
