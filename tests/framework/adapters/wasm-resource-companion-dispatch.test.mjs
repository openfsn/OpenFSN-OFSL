import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { createOwnerDispatch, invokeOwnerWithPermissionVector, resolveDeliveredSdkBinding } from './wasm.mjs';

const sourceIdl = JSON.parse(readFileSync(new URL('../../../ofsl/idl/filesystem_io/filesystem_io.json', import.meta.url)));
const selectedNames = ['open', 'close', 'syncOpen', 'handleRead', 'handleWrite', 'handleClose'];

function fixture(change = () => {}) {
  const idl = structuredClone(sourceIdl);
  for (const service of Object.values(idl.services)) {
    service.functions = Object.fromEntries(Object.entries(service.functions).filter(([name]) => selectedNames.includes(name)));
  }
  const functions = Object.assign({}, ...Object.values(idl.services).map((service) => service.functions));
  change(functions, idl);
  const calls = [];
  class FileHandle {
    readSync(...args) { calls.push(['read', this, ...args]); return Uint8Array.of(8, 9); }
    writeSync(...args) { calls.push(['write', this, ...args]); return 2n; }
    close(...args) { calls.push(['close', this, ...args]); }
    dispose(...args) { calls.push(['dispose', this, ...args]); }
  }
  class File {
    static open(...args) { calls.push(['legacy-open', ...args]); return new FileHandle(); }
    static close(...args) { calls.push(['legacy-close', ...args]); }
    static openSync(...args) { calls.push(['open', ...args]); return new FileHandle(); }
  }
  return { idl, calls, FileHandle, moduleExports: { File, FileHandle } };
}

function dispatchFor(value) {
  return createOwnerDispatch({ moduleName: 'filesystem_io', idl: value.idl, moduleExports: value.moduleExports });
}

test('真实 filesystem IDL 的 companion 输入按公开实例签名投影，保持权限 context 和 bytes', async () => {
  const value = fixture();
  const dispatch = dispatchFor(value);
  const owner = Uint8Array.of(1);
  const companion = Uint8Array.of(2);
  const data = Uint8Array.of(3, 4);
  const contexts = [];
  const invoke = (method, args, context = true) => invokeOwnerWithPermissionVector({
    dispatch, method, args,
    vector: context ? { context: { permissions: ['filesystem.read', 'filesystem.write'] } } : {},
    createAuth: async () => {
      const auth = { destroy: async () => contexts.push(auth) };
      return auth;
    },
  });
  const request = { uri: 'datafile://app/private/test', mode: 'r' };
  const handle = await invoke('syncOpen', [owner, request]);
  assert.ok(handle instanceof value.FileHandle);
  assert.deepEqual(value.calls[0], ['open', contexts[0], owner, request]);
  assert.deepEqual(await invoke('handleRead', [owner, handle, companion, 0n, 2n, 2n, null]), Uint8Array.of(8, 9));
  assert.deepEqual(value.calls[1], ['read', handle, contexts[1], 0n, 2n, 2n, null]);
  assert.equal(await invoke('handleWrite', [owner, handle, companion, data, 0n, 2n, 2n, null], false), 2n);
  assert.deepEqual(value.calls[2], ['write', handle, 0, data, 0n, 2n, 2n, null]);
  assert.equal(await invoke('handleClose', [owner, handle, companion]), null);
  assert.deepEqual(value.calls[3], ['close', handle, contexts[2]]);
  await dispatch.destroy();
  assert.equal(value.calls.length, 4, '已 close 的资源不得再次 cleanup');
});

test('companion 返回资源登记到纯 cleanup，未 close 或 close 失败均须 dispose', async () => {
  for (const closeFails of [false, true]) {
    const value = fixture();
    const dispatch = dispatchFor(value);
    const handle = await dispatch.invoke('syncOpen', [Uint8Array.of(1), { mode: 'r' }]);
    if (closeFails) {
      handle.close = () => { throw Object.assign(new Error('权限被拒绝'), { code: -9 }); };
      await assert.rejects(() => dispatch.invoke('handleClose', [Uint8Array.of(1), handle, Uint8Array.of(2)]), { code: -9 });
    }
    await dispatch.destroy();
    await dispatch.destroy();
    assert.deepEqual(value.calls.at(-1), ['dispose', handle]);
    assert.equal(value.calls.filter(([method]) => method === 'dispose').length, 1);
  }
});

test('同一 resource type 的旧资源与 companion 资源各自保持原 cleanup 路径', async () => {
  const value = fixture();
  const dispatch = dispatchFor(value);
  const legacy = await dispatch.invoke('open', [{ uri: 'datafile://app/private/legacy' }]);
  const companion = await dispatch.invoke('syncOpen', [Uint8Array.of(1), { mode: 'r' }]);
  await dispatch.destroy();
  assert.deepEqual(value.calls.slice(-2), [['dispose', companion], ['close', legacy]]);
});

test('companion 元数据不完整、错参、多 self 与错误 owner 仍 fail-closed', () => {
  const mutations = [
    (fn) => { delete fn.handleRead.resourceCompanion; },
    (fn) => { delete fn.handleRead.resourceCompanion.cleanup; },
    (fn) => { fn.handleRead.resourceCompanion.ownerParameter = 'offset'; },
    (fn) => { fn.handleRead.resourceCompanion.companionParameter = 'data'; },
    (fn) => { fn.handleRead.resourceCompanion.resource = 'return'; },
    (fn) => { fn.handleRead.params.push({ name: 'other', type: { type: 'FileHandleRef' } }); },
    (fn) => { fn.handleRead.publicOwner = 'filesystem_io.File'; },
    (fn) => { fn.syncOpen.resourceCompanion.byteLength = 0; },
  ];
  for (const mutation of mutations) {
    assert.throws(() => dispatchFor(fixture(mutation)), /self resource|resourceCompanion|owner method/);
  }
});

test('缺少 companion 元数据的非首位 self 不能使用投影例外', () => {
  const value = fixture((functions) => {
    for (const name of selectedNames) delete functions[name].resourceCompanion;
  });
  assert.throws(() => dispatchFor(value), /self resource 不唯一或不在首参数/);
});

test('真实 2.1.0 storage 的 canonical create owner 不得误识别为 legacy facade', () => {
  const idl = JSON.parse(readFileSync(new URL('../../../ofsl/idl/storage/storage.json', import.meta.url)));
  assert.equal(idl.idlVersion, '2.1.0');
  const moduleExports = {};
  for (const service of Object.values(idl.services)) {
    for (const fn of Object.values(service.functions)) {
      if (fn.action === 'delete') continue;
      const name = fn.publicOwner.split('.').at(-1);
      const owner = moduleExports[name] ??= class {};
      owner[fn.publicMethod] = () => {};
      owner.prototype[fn.publicMethod] = () => {};
    }
  }
  assert.equal(typeof moduleExports.Storage.create, 'function');
  for (const version of ['2.0.0', '2.1.0']) {
    const binding = resolveDeliveredSdkBinding({
      moduleName: 'storage', sdkSurface: 'Storage', moduleExports,
      idlInfo: { raw: { ...idl, idlVersion: version } },
    });
    assert.equal(binding.kind, 'owners');
  }
  class Legacy { static create() {} }
  assert.equal(resolveDeliveredSdkBinding({
    moduleName: 'storage', sdkSurface: 'Legacy', moduleExports: { Legacy }, idlInfo: { raw: idl },
  }).kind, 'legacy');
});
