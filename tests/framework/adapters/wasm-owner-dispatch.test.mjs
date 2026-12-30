import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createAdapterContext } from '../adapter-context.mjs';
import { assertExpect } from '../assert-expect.mjs';
import { runDeterministicRandomKat } from '../deterministic-random-kat.mjs';
import { runAtomicKat, runSynchronizationKat } from '../ofstd-stateful-kat.mjs';
import { executeMatrixSequence } from '../matrix-runner.mjs';
import * as wasmAdapter from './wasm.mjs';

const { createOwnerDispatch, createOwnerScenarioFacade } = wasmAdapter;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const param = (name, type) => ({ name, type: { type } });
const resource = (publicOwner) => ({ kind: 'resource', publicOwner });
const returns = (type) => ({ type });

function publicFunction(publicOwner, publicMethod, params, result = 'void', publicVerb = publicMethod) {
  return {
    action: 'move',
    params,
    publicOwner,
    publicMethod,
    publicVerb,
    returns: returns(result),
  };
}

test('owner dispatch 为 requires 方法注入同一 WASM 实例的权限上下文', async () => {
  const calls = [];
  class Logger {
    static write(auth, record) {
      calls.push(['write', auth?.token, record.message]);
    }
  }
  const fn = publicFunction('logger.Logger', 'write', [param('record', 'LogRecord')]);
  fn.attributes = { requires: ['logger.write'] };
  const dispatch = createOwnerDispatch({
    moduleName: 'logger',
    idl: fixtureIdl('logger', { logWrite: fn }, {}),
    moduleExports: { Logger },
  });
  const destroyed = [];
  const result = await wasmAdapter.invokeOwnerWithPermissionVector({
    dispatch,
    method: 'logWrite',
    args: { kind: 'ofsl.matrix.typedArgs.v1', values: [{ message: 'hello' }] },
    vector: { context: { permissions: ['logger.write'] } },
    createAuth: async (payload) => ({
      token: payload,
      destroy: async () => destroyed.push(payload),
    }),
  });
  assert.equal(result, null);
  assert.deepEqual(calls, [['write', ['logger.write'], 'hello']]);
  assert.deepEqual(destroyed, [['logger.write']]);
});

test('WASM 权限负例缺少上下文时传递空指针值', async () => {
  const contexts = [];
  class Metadata {
    static stat(context) {
      contexts.push(context);
      return context === 0 ? 'permission-denied' : 'invalid-context';
    }
  }
  const fn = publicFunction('filesystem.Metadata', 'stat', [param('request', 'PathRequest')], 'FileStat');
  fn.attributes = { requires: ['filesystem.stat'] };
  const dispatch = createOwnerDispatch({
    moduleName: 'filesystem',
    idl: fixtureIdl('filesystem', { stat: fn }, {
      PathRequest: { kind: 'struct', fields: [param('uri', 'string')] },
    }),
    moduleExports: { Metadata },
  });

  const result = await wasmAdapter.invokeOwnerWithPermissionVector({
    dispatch,
    method: 'stat',
    args: { kind: 'ofsl.matrix.typedArgs.v1', values: [{ uri: 'datafile://app/private/report.txt' }] },
    vector: {},
    createAuth: async () => assert.fail('缺少上下文的负例不得创建权限 context'),
  });

  assert.equal(result, 'permission-denied');
  assert.deepEqual(contexts, [0]);
});

for (const withContext of [true, false]) {
  test(`资源实例权限方法保留 receiver 与 bytes 参数，${withContext ? '注入原权限 context' : '缺少 context 传递 0'}`, async () => {
    const key = new Uint8Array([1, 2]);
    const value = new Uint8Array([3, 4]);
    const auth = { destroy: async () => { destroyed += 1; } };
    let destroyed = 0;
    let released = 0;
    let session;
    class Session {
      static acquire() { return new Session(); }

      mutate(context, receivedKey, receivedValue) {
        assert.equal(this, session);
        assert.equal(context, withContext ? auth : 0);
        assert.equal(receivedKey, key);
        assert.equal(receivedValue, value);
        if (context === 0) {
          throw Object.assign(new Error('权限被拒绝'), { code: -9 });
        }
        return receivedValue;
      }

      release(...args) {
        assert.equal(this, session);
        assert.deepEqual(args, []);
        released += 1;
      }
    }
    const update = publicFunction('fixture.Session', 'mutate', [
      param('session', 'SessionRef'), param('key', 'bytes'), param('value', 'bytes'),
    ], 'bytes');
    update.attributes = { requires: ['fixture.write'] };
    const dispatch = createOwnerDispatch({
      moduleName: 'resource_permission_fixture',
      idl: fixtureIdl('resource_permission_fixture', {
        openSession: publicFunction('fixture.Session', 'acquire', [], 'SessionRef'),
        updateSession: update,
        closeSession: publicFunction('fixture.Session', 'release', [param('session', 'SessionRef')]),
      }, {
        SessionRef: {
          ...resource('fixture.Session'),
          lifecycle: { create: 'openSession', destroy: 'closeSession' },
        },
      }),
      moduleExports: { Session },
    });
    session = await dispatch.invoke('openSession', []);
    const invoke = (method, values, vector) => wasmAdapter.invokeOwnerWithPermissionVector({
      dispatch, method,
      args: { kind: 'ofsl.matrix.typedArgs.v1', values },
      vector,
      createAuth: async () => {
        assert.ok(withContext, '缺少 context 时不得创建权限上下文');
        return auth;
      },
    });
    const call = () => invoke('updateSession', [session, key, value], withContext
      ? { context: { permissions: ['fixture.write'] } }
      : {});
    if (withContext) assert.equal(await call(), value);
    else await assert.rejects(call, { code: -9 });
    assert.equal(destroyed, withContext ? 1 : 0);
    assert.equal(await invoke('closeSession', [session], {}), null);
    await dispatch.destroy();
    assert.equal(released, 1);
  });
}

test('owner matrix adapter 保留 uint64 bigint，不得降级为字符串', async () => {
  const dispatch = createOwnerDispatch({
    moduleName: 'numeric',
    idl: fixtureIdl('numeric', {
      convert: publicFunction('numeric.NumericConversion', 'convert', [], 'NumericResult'),
    }, {}),
    moduleExports: {
      NumericConversion: class NumericConversion {
        static convert() {
          return { payload: 0n };
        }
      },
    },
  });

  const result = await wasmAdapter.invokeOwnerWithPermissionVector({
    dispatch,
    method: 'convert',
    args: [],
    vector: {},
    createAuth: async () => assert.fail('无权限声明时不得创建 context'),
  });

  assert.deepEqual(result, { payload: 0n });
});

test('owner matrix adapter 仅对 expect.json 使用 canonical uint64 字符串', async () => {
  const dispatch = createOwnerDispatch({
    moduleName: 'filesystem',
    idl: fixtureIdl('filesystem', {
      stat: publicFunction('filesystem.Filesystem', 'stat', [], 'FileInfo'),
    }, {}),
    moduleExports: {
      Filesystem: class Filesystem {
        static stat() {
          return { size: 7n };
        }
      },
    },
  });

  const result = await wasmAdapter.invokeOwnerWithPermissionVector({
    dispatch,
    method: 'stat',
    args: [],
    vector: { expect: { json: { size: '7' } } },
    createAuth: async () => assert.fail('无权限声明时不得创建 context'),
  });

  assert.deepEqual(result, { size: '7' });
});

function fixtureIdl(module, functions, types) {
  return { module, services: { Fixture: { functions } }, types };
}

test('legacy runtime matrix context 由统一 factory 补齐 IDL 与 error registry', () => {
  const manifest = JSON.parse(readFileSync(
    resolve(repoRoot, 'tests/modules/ofstd/collections.matrix.manifest.json'),
    'utf8',
  ));
  const legacyContext = {
    module: 'collections',
    manifest,
    tempDir: resolve(repoRoot, 'temp/tests/framework/context-contract'),
  };

  const context = createAdapterContext({ repoRoot, ...legacyContext });

  assert.equal(context.module, 'collections');
  assert.equal(context.manifest, manifest);
  assert.equal(context.idlInfo.moduleName, 'collections');
  assert.equal(context.idlInfo.raw.module, 'collections');
  assert.equal(context.errorRegistry.moduleBases.get('collections'), 13000);
  assert.equal(context.tempDir, legacyContext.tempDir);
  assert.throws(
    () => createAdapterContext({
      repoRoot,
      module: 'collections',
      manifest: { sdkSurface: 'Collections' },
      tempDir: legacyContext.tempDir,
    }),
    /manifest 必须且只能提供 idl 或 idlFixture/,
  );
});

test('delivered SDK 选择保持 legacy facade 兼容且 v2 缺 IDL fail-closed', () => {
  assert.equal(typeof wasmAdapter.resolveDeliveredSdkBinding, 'function');
  class Legacy {
    static create() {}
  }
  const legacy = wasmAdapter.resolveDeliveredSdkBinding({
    moduleName: 'legacy',
    sdkSurface: 'Legacy',
    moduleExports: { Legacy },
  });
  assert.equal(legacy.kind, 'legacy');
  assert.equal(legacy.SdkClass, Legacy);

  class Owner {
    static call() {}
  }
  assert.throws(
    () => wasmAdapter.resolveDeliveredSdkBinding({
      moduleName: 'fixture',
      sdkSurface: 'Fixture',
      moduleExports: { Owner },
    }),
    /v2 owner adapter context 缺少 idlInfo\.raw/,
  );

  const idl = fixtureIdl('fixture', {
    call: publicFunction('fixture.Owner', 'call', [], 'void'),
  }, {});
  const v2 = wasmAdapter.resolveDeliveredSdkBinding({
    moduleName: 'fixture',
    sdkSurface: 'Fixture',
    moduleExports: { Owner },
    idlInfo: { raw: idl },
  });
  assert.equal(v2.kind, 'owners');
  assert.equal(v2.dispatch.descriptors.has('call'), true);
});

test('V2 owner 即使合法提供 static create 也依据 IDL lifecycle 路由', async () => {
  const calls = [];
  class Session {
    static create(seed) {
      calls.push(['create', seed]);
      return new Session(seed);
    }

    read(step) {
      calls.push(['read', this.seed, step]);
      return this.seed + step;
    }

    dispose() {
      calls.push(['dispose', this.seed]);
    }

    constructor(seed) {
      this.seed = seed;
    }
  }
  const idl = {
    ...fixtureIdl('fixture', {
      open: publicFunction('fixture.Session', 'create', [param('seed', 'int32')], 'Handle', 'open'),
      read: publicFunction('fixture.Session', 'read', [param('handle', 'Handle'), param('step', 'int32')], 'int32', 'use'),
      close: publicFunction('fixture.Session', 'dispose', [param('handle', 'Handle')], 'void', 'close'),
    }, {
      Handle: {
        ...resource('fixture.Session'),
        lifecycle: { create: 'open', destroy: 'close' },
      },
    }),
    idlVersion: '2.0.0',
  };

  const binding = wasmAdapter.resolveDeliveredSdkBinding({
    moduleName: 'fixture',
    sdkSurface: 'Session',
    moduleExports: { Session },
    idlInfo: { raw: idl },
  });

  assert.equal(binding.kind, 'owners');
  assert.equal(binding.dispatch.descriptors.get('open').mode, 'static');
  assert.equal(binding.dispatch.descriptors.get('read').mode, 'instance');
  const session = await binding.dispatch.invoke('open', [7]);
  assert.equal(await binding.dispatch.invoke('read', [session, 5]), 12);
  await binding.dispatch.destroy();
  assert.deepEqual(calls, [['create', 7], ['read', 7, 5], ['dispose', 7]]);
});

test('owner matrix adapter 的资源 JSON 路径保持不透明实例与引用身份', async () => {
  class Ticket {
    static open() {
      const ticket = new Ticket();
      ticket.self = ticket;
      return ticket;
    }

    close() {}
  }
  const dispatch = createOwnerDispatch({
    moduleName: 'neutral_resource',
    idl: {
      ...fixtureIdl('neutral_resource', {
        open: publicFunction('fixture.Ticket', 'open', [], 'Ticket', 'open'),
        close: publicFunction('fixture.Ticket', 'close', [param('ticket', 'Ticket')], 'void', 'close'),
      }, {
        Ticket: {
          ...resource('fixture.Ticket'),
          lifecycle: { create: 'open', destroy: 'close' },
        },
      }),
      idlVersion: '2.0.0',
    },
    moduleExports: { Ticket },
  });

  const result = await wasmAdapter.invokeOwnerWithPermissionVector({
    dispatch,
    method: 'open',
    args: [],
    vector: { expect: { json: { '$type': 'object' } } },
    createAuth: async () => assert.fail('无权限声明时不得创建 context'),
  });
  assert.equal(result instanceof Ticket, true);
  assert.equal(result.self, result);
  assertExpect(result, { json: { '$type': 'object' } }, {
    vectorId: 'neutral-resource',
    adapter: 'wasm',
    method: 'open',
  });
  await dispatch.destroy();
});

test('owner matrix adapter 将 null resource 归一为稳定 NOT_INITIALIZED', async () => {
  class Reader {
    static open() {
      return new Reader();
    }

    read() {
      return 1;
    }

    close() {}
  }
  const dispatch = createOwnerDispatch({
    moduleName: 'neutral_reader',
    idl: {
      ...fixtureIdl('neutral_reader', {
        open: publicFunction('fixture.Reader', 'open', [], 'Reader', 'open'),
        read: publicFunction('fixture.Reader', 'read', [param('reader', 'Reader')], 'int32', 'read'),
        close: publicFunction('fixture.Reader', 'close', [param('reader', 'Reader')], 'void', 'close'),
      }, {
        Reader: {
          ...resource('fixture.Reader'),
          lifecycle: { create: 'open', destroy: 'close' },
        },
      }),
      idlVersion: '2.0.0',
    },
    moduleExports: { Reader },
  });

  await assert.rejects(
    () => wasmAdapter.invokeOwnerWithPermissionVector({
      dispatch,
      method: 'read',
      args: [null],
      vector: {},
      createAuth: async () => assert.fail('无权限声明时不得创建 context'),
    }),
    (error) => error?.code === -4 && error?.name === 'OFSN_ERR_NOT_INITIALIZED',
  );
  await dispatch.destroy();
});

test('owner dispatch 机械调用普通 static 与 resource instance/dispose', async () => {
  const calls = [];
  class Arithmetic {
    static add(left, right) {
      calls.push(['add', left, right]);
      return left + right;
    }
  }
  class Resource {
    constructor(seed) {
      this.seed = seed;
    }

    static create(seed) {
      calls.push(['create', seed]);
      return new Resource(seed);
    }

    use(value) {
      calls.push(['use', this.seed, value]);
      return this.seed + value;
    }

    dispose() {
      calls.push(['dispose', this.seed]);
    }
  }

  const dispatch = createOwnerDispatch({
    moduleName: 'fixture',
    idl: fixtureIdl('fixture', {
      add: publicFunction('fixture.Arithmetic', 'add', [param('left', 'int32'), param('right', 'int32')], 'int32'),
      resourceCreate: publicFunction('fixture.Resource', 'create', [param('seed', 'int32')], 'Resource', 'create'),
      resourceUse: publicFunction('fixture.Resource', 'use', [param('resource', 'Resource'), param('value', 'int32')], 'int32'),
      resourceDispose: publicFunction('fixture.Resource', 'dispose', [param('resource', 'Resource')], 'void', 'destroy'),
    }, { Resource: resource('fixture.Resource') }),
    moduleExports: { Arithmetic, Resource },
  });

  assert.equal(await dispatch.invoke('add', [2, 3]), 5);
  const instance = await dispatch.facade.resourceCreate(7);
  assert.equal(await dispatch.facade.resourceUse(instance, 4), 11);
  await dispatch.facade.resourceDispose(instance);
  await dispatch.destroy();
  assert.deepEqual(calls, [['add', 2, 3], ['create', 7], ['use', 7, 4], ['dispose', 7]]);
});

test('owner dispatch 不公开 native_runtime_abi resource destroy，仍拒绝缺失的 portable 方法', async () => {
  const calls = [];
  class SampleResource {
    static create() {
      return new SampleResource();
    }

    update(bytes) {
      calls.push(bytes);
    }

    digestHex() {
      return 'digest';
    }
  }
  const destroy = {
    ...publicFunction('sample.SampleResource', 'destroy', [param('state', 'SampleResource')]),
    exposure: 'native_runtime_abi',
  };
  const idl = fixtureIdl('sample', {
    sampleResourceCreate: publicFunction('sample.SampleResource', 'create', [], 'SampleResource'),
    sampleResourceUpdate: publicFunction('sample.SampleResource', 'update', [
      param('state', 'SampleResource'), param('data', 'bytes'),
    ]),
    sampleResourceDigestHex: publicFunction('sample.SampleResource', 'digestHex', [
      param('state', 'SampleResource'),
    ], 'string'),
    sampleResourceDestroy: destroy,
  }, {
    SampleResource: {
      ...resource('sample.SampleResource'),
      lifecycle: { create: 'sampleResourceCreate', destroy: 'sampleResourceDestroy' },
    },
  });
  const dispatch = createOwnerDispatch({ moduleName: 'sample', idl, moduleExports: { SampleResource } });
  assert.equal(dispatch.descriptors.has('sampleResourceDestroy'), false);
  assert.equal(Object.hasOwn(dispatch.facade, 'sampleResourceDestroy'), false);
  await assert.rejects(() => dispatch.invoke('sampleResourceDestroy', []), /未知 public function/);
  const state = await dispatch.invoke('sampleResourceCreate', []);
  const bytes = Uint8Array.from([1, 2]);
  assert.equal(await dispatch.invoke('sampleResourceUpdate', [state, bytes]), null);
  assert.equal(await dispatch.invoke('sampleResourceDigestHex', [state]), 'digest');
  assert.deepEqual(calls, [bytes]);
  await dispatch.destroy();

  destroy.exposure = 'portable_api';
  assert.throws(
    () => createOwnerDispatch({ moduleName: 'sample', idl, moduleExports: { SampleResource } }),
    /owner instance method 缺失: sample\.SampleResource\.destroy/,
  );
});

test('owner cleanup 仅按内部 lifecycle 绑定排除，公开方法仍须存在', async () => {
  class SampleResource {
    static create() {
      return new SampleResource();
    }

    digestHex() {
      return 'digest';
    }
  }
  const cleanup = {
    ...publicFunction('sample.SampleResource', 'ownerCleanup', []),
    exposure: 'native_runtime_abi',
  };
  const lifecycle = { create: 'sampleResourceCreate', ownerCleanup: 'releaseInstanceStates' };
  const idl = fixtureIdl('sample', {
    releaseInstanceStates: cleanup,
    sampleResourceCreate: publicFunction('sample.SampleResource', 'create', [], 'SampleResource'),
    sampleResourceDigestHex: publicFunction('sample.SampleResource', 'digestHex', [
      param('state', 'SampleResource'),
    ], 'string'),
  }, {
    SampleResource: { ...resource('sample.SampleResource'), lifecycle },
  });
  const makeDispatch = (owner = SampleResource) => createOwnerDispatch({
    moduleName: 'sample', idl, moduleExports: { SampleResource: owner },
  });
  const dispatch = makeDispatch();
  assert.equal(dispatch.descriptors.has('releaseInstanceStates'), false);
  assert.equal(Object.hasOwn(dispatch.facade, 'releaseInstanceStates'), false);
  await assert.rejects(() => dispatch.invoke('releaseInstanceStates', []), /未知 public function/);
  const state = await dispatch.invoke('sampleResourceCreate', []);
  assert.equal(await dispatch.invoke('sampleResourceDigestHex', [state]), 'digest');
  await dispatch.destroy();

  class MissingDigest {
    static create() {}
  }
  assert.throws(
    () => makeDispatch(MissingDigest),
    /owner instance method 缺失: sample\.SampleResource\.digestHex/,
  );
  cleanup.exposure = 'portable_api';
  assert.throws(makeDispatch, /owner method 缺失: sample\.SampleResource\.ownerCleanup/);
  cleanup.exposure = 'native_runtime_abi';
  delete lifecycle.ownerCleanup;
  assert.throws(makeDispatch, /owner method 缺失: sample\.SampleResource\.ownerCleanup/);
});

test('resource dependency factory 保持 static，不能误当 self instance', async () => {
  const calls = [];
  class Mutex {
    static create() {
      calls.push('mutex.create');
      return new Mutex();
    }

    dispose() {
      calls.push('mutex.dispose');
    }
  }
  class Condition {
    static create(mutex) {
      calls.push(['condition.create', mutex instanceof Mutex]);
      return new Condition();
    }

    wait(mutex, timeout) {
      calls.push(['condition.wait', mutex instanceof Mutex, timeout]);
    }

    dispose() {
      calls.push('condition.dispose');
    }
  }

  const dispatch = createOwnerDispatch({
    moduleName: 'synchronization',
    idl: fixtureIdl('synchronization', {
      mutexCreate: publicFunction('synchronization.Mutex', 'create', [], 'Mutex', 'create'),
      conditionCreate: publicFunction('synchronization.Condition', 'create', [param('mutex', 'Mutex')], 'Condition', 'create'),
      conditionWait: publicFunction('synchronization.Condition', 'wait', [param('condition', 'Condition'), param('mutex', 'Mutex'), param('timeout', 'int32')], 'void', 'wait'),
      conditionDispose: publicFunction('synchronization.Condition', 'dispose', [param('condition', 'Condition')], 'void', 'destroy'),
      mutexDispose: publicFunction('synchronization.Mutex', 'dispose', [param('mutex', 'Mutex')], 'void', 'destroy'),
    }, {
      Mutex: resource('synchronization.Mutex'),
      Condition: resource('synchronization.Condition'),
    }),
    moduleExports: { Mutex, Condition },
  });

  assert.equal(dispatch.descriptors.get('conditionCreate').mode, 'static');
  const mutex = await dispatch.facade.mutexCreate();
  const condition = await dispatch.facade.conditionCreate(mutex);
  await dispatch.facade.conditionWait(condition, mutex, 0);
  await dispatch.facade.conditionDispose(condition);
  await dispatch.facade.mutexDispose(mutex);
  await dispatch.destroy();
  assert.deepEqual(calls, [
    'mutex.create',
    ['condition.create', true],
    ['condition.wait', true, 0],
    'condition.dispose',
    'mutex.dispose',
  ]);
});

test('owner dispatch 依据 resource lifecycle 映射任意 publicMethod 的创建与销毁', async () => {
  const calls = [];
  class Session {
    static acquire(seed) {
      calls.push(['acquire', seed]);
      return new Session(seed);
    }

    constructor(seed) {
      this.seed = seed;
    }

    advance(step) {
      calls.push(['advance', this.seed, step]);
      return this.seed + step;
    }

    release() {
      calls.push(['release', this.seed]);
    }
  }

  const makeDispatch = () => createOwnerDispatch({
    moduleName: 'fixture',
    idl: fixtureIdl('fixture', {
      openSession: publicFunction('fixture.Session', 'acquire', [param('seed', 'int32')], 'Session', 'open'),
      useSession: publicFunction('fixture.Session', 'advance', [param('session', 'Session'), param('step', 'int32')], 'int32', 'use'),
      closeSession: publicFunction('fixture.Session', 'release', [param('session', 'Session')], 'void', 'close'),
    }, {
      Session: {
        ...resource('fixture.Session'),
        lifecycle: { create: 'openSession', destroy: 'closeSession' },
      },
    }),
    moduleExports: { Session },
  });

  const first = makeDispatch();
  const firstSession = await first.invoke('openSession', [7]);
  assert.equal(await first.invoke('useSession', [firstSession, 5]), 12);
  await first.destroy();
  assert.deepEqual(calls, [['acquire', 7], ['advance', 7, 5], ['release', 7]]);

  const second = makeDispatch();
  const secondSession = await second.invoke('openSession', [9]);
  await second.invoke('closeSession', [secondSession]);
  await second.destroy();
  assert.deepEqual(calls, [
    ['acquire', 7], ['advance', 7, 5], ['release', 7],
    ['acquire', 9], ['release', 9],
  ]);
});

test('owner matrix adapter 不得将 public close 名称误判为 filesystem 兼容夹具', async () => {
  const calls = [];
  class Session {
    static acquire(seed) {
      calls.push(['acquire', seed]);
      return new Session(seed);
    }

    constructor(seed) {
      this.seed = seed;
    }

    advance(step) {
      calls.push(['advance', this.seed, step]);
      return this.seed + step;
    }

    release() {
      calls.push(['release', this.seed]);
    }
  }

  const dispatch = createOwnerDispatch({
    moduleName: 'neutral_resource_fixture',
    idl: fixtureIdl('neutral_resource_fixture', {
      createSession: publicFunction('fixture.Session', 'acquire', [param('seed', 'int32')], 'Session', 'open'),
      useSession: publicFunction('fixture.Session', 'advance', [param('session', 'Session'), param('step', 'int32')], 'int32', 'use'),
      close: publicFunction('fixture.Session', 'release', [param('session', 'Session')], 'void', 'close'),
    }, {
      Session: {
        ...resource('fixture.Session'),
        lifecycle: { create: 'createSession', destroy: 'close' },
      },
    }),
    moduleExports: { Session },
  });

  const session = await dispatch.invoke('createSession', [7]);
  assert.equal(await dispatch.invoke('useSession', [session, 5]), 12);
  assert.equal(await wasmAdapter.invokeOwnerWithPermissionVector({
    dispatch,
    method: 'close',
    args: [session],
    vector: {},
    createAuth: async () => assert.fail('无权限声明时不得创建 context'),
  }), null);
  await dispatch.destroy();
  assert.deepEqual(calls, [['acquire', 7], ['advance', 7, 5], ['release', 7]]);
});

test('owner matrix adapter 仅按显式描述符启用 filesystem 风格静态 resource 夹具', async () => {
  const calls = [];
  class BlobStore {
    static seed(request) {
      calls.push(['seed', request.uri, new TextDecoder().decode(request.content)]);
    }

    static acquire(request) {
      calls.push(['acquire', request.uri]);
      return { uri: request.uri, closed: false };
    }

    static inspect(ticket, length) {
      calls.push(['inspect', ticket.uri, length]);
      return ticket.closed ? -1 : length;
    }

    static finish(ticket) {
      calls.push(['finish', ticket.uri]);
      ticket.closed = true;
    }
  }

  const dispatch = createOwnerDispatch({
    moduleName: 'static_resource_fixture',
    idl: fixtureIdl('static_resource_fixture', {
      seedBlob: publicFunction('fixture.BlobStore', 'seed', [param('request', 'SeedRequest')], 'void', 'write'),
      acquireTicket: publicFunction('fixture.BlobStore', 'acquire', [param('request', 'AcquireRequest')], 'Ticket', 'open'),
      inspectTicket: publicFunction('fixture.BlobStore', 'inspect', [param('ticket', 'Ticket'), param('length', 'int32')], 'int32', 'read'),
      finishTicket: publicFunction('fixture.BlobStore', 'finish', [param('ticket', 'Ticket')], 'void', 'close'),
    }, {
      SeedRequest: {
        kind: 'struct',
        fields: [param('uri', 'string'), param('content', 'bytes')],
      },
      AcquireRequest: {
        kind: 'struct',
        fields: [param('uri', 'string')],
      },
      Ticket: {
        ...resource('fixture.TicketHandle'),
        lifecycle: { create: 'acquireTicket', destroy: 'finishTicket' },
      },
    }),
    moduleExports: { BlobStore },
  });

  assert.equal(await wasmAdapter.invokeOwnerWithPermissionVector({
    dispatch,
    method: 'inspectTicket',
    args: [{ opaque: 'matrix-placeholder' }, 8],
    vector: { lifecycle: { openUri: 'datafile://fixture/report.txt' } },
    createAuth: async () => assert.fail('无权限声明时不得创建 context'),
  }), 8);
  await dispatch.destroy();
  assert.deepEqual(calls, [
    ['seed', 'datafile://fixture/report.txt', 'resource'],
    ['acquire', 'datafile://fixture/report.txt'],
    ['inspect', 'datafile://fixture/report.txt', 8],
    ['finish', 'datafile://fixture/report.txt'],
  ]);
});

test('matrix sequence 的 $ref 保留真实 resource 实例并按 IDL 生命周期销毁', async () => {
  class Session {
    static acquire(seed) {
      return new Session(seed);
    }

    constructor(seed) {
      this.seed = seed;
    }

    advance(step) {
      return this.seed + step;
    }

    release() {}
  }

  const idl = fixtureIdl('typed_sequence_fixture', {
    openSession: publicFunction('fixture.Session', 'acquire', [param('seed', 'int32')], 'Session', 'open'),
    useSession: publicFunction('fixture.Session', 'advance', [param('session', 'Session'), param('step', 'int32')], 'int32', 'use'),
    closeSession: publicFunction('fixture.Session', 'release', [param('session', 'Session')], 'void', 'close'),
  }, {
    Session: {
      ...resource('fixture.Session'),
      lifecycle: { create: 'openSession', destroy: 'closeSession' },
    },
  });
  const dispatch = createOwnerDispatch({
    moduleName: 'typed_sequence_fixture',
    idl,
    moduleExports: { Session },
  });
  const methodInfo = new Map([
    ['openSession', { params: ['seed'], paramTypes: [{ type: 'int32' }], namedTypes: idl.types }],
    ['useSession', { params: ['session', 'step'], paramTypes: [{ type: 'Session' }, { type: 'int32' }], namedTypes: idl.types }],
    ['closeSession', { params: ['session'], paramTypes: [{ type: 'Session' }], namedTypes: idl.types }],
  ]);

  await executeMatrixSequence({
    id: 'resource-ref-instance',
    steps: [
      {
        id: 'open',
        method: 'openSession',
        input: { args: { seed: 7 } },
        saveAs: 'session',
        expect: { json: { seed: 7 } },
      },
      {
        id: 'use',
        method: 'useSession',
        input: { args: { session: { $ref: 'session' }, step: 5 } },
        expect: { value: 12 },
      },
      {
        id: 'close',
        method: 'closeSession',
        input: { args: { session: { $ref: 'session' } } },
        expect: { null: true },
      },
    ],
  }, {
    moduleName: 'typed_sequence_fixture',
    methodInfoFor: (method) => methodInfo.get(method),
    invoke: (method, input) => dispatch.invoke(method, input),
  });
  await dispatch.destroy();
});

test('DeterministicRandom、Atomic、Synchronization KAT 继续使用 raw method 名', async () => {
  class RandomSequence {
    static create(seed, algorithm) {
      return new RandomSequence(seed, algorithm);
    }

    constructor(seed, algorithm) {
      this.seed = seed;
      this.algorithm = algorithm;
    }

    fillBytes(length) {
      return Uint8Array.from({ length: Number(length) }, (_, index) => index + 1);
    }

    get() {
      return 123n;
    }

    dispose() {}
  }

  class AtomicValue {
    static create(type, initial) {
      return new AtomicValue(type, initial);
    }

    constructor(type, value) {
      this.type = type;
      this.value = value;
    }

    fetch(operation, operand, order) {
      void operation;
      void order;
      const previous = this.value;
      this.value += operand;
      return previous;
    }

    compareExchange(expected, desired, successOrder, failureOrder) {
      void successOrder;
      void failureOrder;
      const observed = this.value;
      const exchanged = observed === expected;
      if (exchanged) this.value = desired;
      return { observed, exchanged };
    }

    get(order) {
      void order;
      return this.value;
    }

    dispose() {}
  }

  class BoundedQueue {
    static create(kind, capacity, maxPayloadBytes) {
      return new BoundedQueue(kind, capacity, maxPayloadBytes);
    }

    constructor(kind, capacity, maxPayloadBytes) {
      this.kind = kind;
      this.capacityValue = capacity;
      this.maxPayloadBytes = maxPayloadBytes;
      this.item = null;
    }

    push(scalar, bytes, timeoutSeconds, timeoutNanoseconds) {
      void timeoutSeconds;
      void timeoutNanoseconds;
      this.item = { scalarPayload: scalar, bytesPayload: bytes, present: true };
    }

    pop(timeoutSeconds, timeoutNanoseconds) {
      void timeoutSeconds;
      void timeoutNanoseconds;
      return this.item;
    }

    close() {}

    dispose() {}
  }

  const dispatch = createOwnerDispatch({
    moduleName: 'ofstd-fixture',
    idl: fixtureIdl('ofstd-fixture', {
      engineCreate: publicFunction('deterministic_random.RandomSequence', 'create', [param('seed', 'uint64'), param('algorithm', 'int32')], 'Engine', 'create'),
      engineFillBytes: publicFunction('deterministic_random.RandomSequence', 'fillBytes', [param('sequence', 'Engine'), param('length', 'uint64')], 'bytes', 'fill'),
      engineNextUint64: publicFunction('deterministic_random.RandomSequence', 'get', [param('sequence', 'Engine')], 'uint64', 'get'),
      engineDestroy: publicFunction('deterministic_random.RandomSequence', 'dispose', [param('sequence', 'Engine')], 'void', 'destroy'),
      valueCreate: publicFunction('atomic.AtomicValue', 'create', [param('type', 'int32'), param('initialValue', 'uint64')], 'Value', 'create'),
      valueFetchCalculate: publicFunction('atomic.AtomicValue', 'fetch', [param('value', 'Value'), param('operation', 'int32'), param('operand', 'uint64'), param('order', 'int32')], 'uint64', 'execute'),
      valueCompareExchange: publicFunction('atomic.AtomicValue', 'compareExchange', [param('value', 'Value'), param('expected', 'uint64'), param('desired', 'uint64'), param('successOrder', 'int32'), param('failureOrder', 'int32')], 'ValueCompareExchangeResult', 'execute'),
      valueLoad: publicFunction('atomic.AtomicValue', 'get', [param('value', 'Value'), param('order', 'int32')], 'uint64', 'get'),
      valueDestroy: publicFunction('atomic.AtomicValue', 'dispose', [param('value', 'Value')], 'void', 'destroy'),
      boundedQueueCreate: publicFunction('synchronization.BoundedQueue', 'create', [param('kind', 'int32'), param('capacity', 'uint64'), param('maxPayloadBytes', 'uint64')], 'BoundedQueue', 'create'),
      boundedQueuePut: publicFunction('synchronization.BoundedQueue', 'push', [param('queue', 'BoundedQueue'), param('scalarPayload', 'uint64'), param('bytesPayload', 'bytes'), param('timeoutSeconds', 'int64'), param('timeoutNanoseconds', 'int32')], 'void', 'push'),
      boundedQueueTake: publicFunction('synchronization.BoundedQueue', 'pop', [param('queue', 'BoundedQueue'), param('timeoutSeconds', 'int64'), param('timeoutNanoseconds', 'int32')], 'QueueTakeResult', 'pop'),
      boundedQueueClose: publicFunction('synchronization.BoundedQueue', 'close', [param('queue', 'BoundedQueue')], 'void', 'close'),
      boundedQueueDestroy: publicFunction('synchronization.BoundedQueue', 'dispose', [param('queue', 'BoundedQueue')], 'void', 'destroy'),
    }, {
      Engine: resource('deterministic_random.RandomSequence'),
      Value: resource('atomic.AtomicValue'),
      BoundedQueue: resource('synchronization.BoundedQueue'),
    }),
    moduleExports: { RandomSequence, AtomicValue, BoundedQueue },
  });
  const facade = createOwnerScenarioFacade(dispatch);

  assert.deepEqual(await runDeterministicRandomKat(facade), {
    bytes: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
    next: 123n,
  });
  assert.deepEqual(await runAtomicKat(facade), {
    previous: 1n,
    observed: 3n,
    exchanged: true,
    value: 5n,
  });
  assert.deepEqual(await runSynchronizationKat(facade), {
    scalar: 42n,
    bytes: Uint8Array.from([1, 2, 3]),
    present: true,
  });
  await dispatch.destroy();
});

test('owner export、method 与 ambiguous self resource 缺失时 fail-closed', () => {
  const base = fixtureIdl('fixture', {
    call: publicFunction('fixture.Missing', 'call', [], 'void'),
  }, {});
  assert.throws(
    () => createOwnerDispatch({ moduleName: 'fixture', idl: base, moduleExports: {} }),
    /owner export 缺失/,
  );

  class Owner {}
  assert.throws(
    () => createOwnerDispatch({
      moduleName: 'fixture',
      idl: fixtureIdl('fixture', {
        call: publicFunction('fixture.Owner', 'call', [], 'void'),
      }, {}),
      moduleExports: { Owner },
    }),
    /owner method 缺失/,
  );

  class ResourceOwner {
    use() {}
  }
  assert.throws(
    () => createOwnerDispatch({
      moduleName: 'fixture',
      idl: fixtureIdl('fixture', {
        bad: publicFunction('fixture.ResourceOwner', 'use', [param('left', 'Resource'), param('right', 'Resource')], 'void'),
      }, { Resource: resource('fixture.ResourceOwner') }),
      moduleExports: { ResourceOwner },
    }),
    /self resource 不唯一/,
  );
});

test('owner dispatch 只接受 IDL 声明的类链静态函数且方法检查不执行 getter', async () => {
  let receiver = null;
  class ClipboardPart000 {
    static async readBytes() {
      receiver = this;
      return 'read';
    }

    static internalOnly() {}
  }
  class ClipboardPart001 extends ClipboardPart000 {}
  class ClipboardPart002 extends ClipboardPart001 {}
  class Clipboard extends ClipboardPart002 {}
  const dispatch = createOwnerDispatch({
    moduleName: 'platform',
    idl: fixtureIdl('platform', {
      readBytes: publicFunction('platform.Clipboard', 'readBytes', []),
    }, {}),
    moduleExports: { Clipboard },
  });
  assert.equal(await dispatch.invoke('readBytes', []), 'read');
  assert.equal(receiver, Clipboard, '继承的 static 方法必须保留公开 owner 作为 this');
  await assert.rejects(() => dispatch.invoke('internalOnly', []), /未知 public function/u,
    'owner 原型链上的未声明方法不得进入 dispatch');

  class InstanceBuiltinOwner {}
  assert.throws(() => createOwnerDispatch({
    moduleName: 'fixture',
    idl: fixtureIdl('fixture', {
      construct: publicFunction('fixture.InstanceBuiltinOwner', 'constructor', [param('handle', 'Handle')]),
    }, { Handle: resource('fixture.InstanceBuiltinOwner') }),
    moduleExports: { InstanceBuiltinOwner },
  }), /owner instance method 缺失/u, 'prototype constructor 不得充当公开 owner instance API');

  class BuiltinOwner {}
  assert.throws(() => createOwnerDispatch({
    moduleName: 'fixture',
    idl: fixtureIdl('fixture', {
      call: publicFunction('fixture.BuiltinOwner', 'toString', []),
    }, {}),
    moduleExports: { BuiltinOwner },
  }), /owner method 缺失/u, 'Function.prototype 内建方法不得充当 SDK owner static API');

  let staticGetterCalls = 0;
  class StaticGetterBase {}
  Object.defineProperty(StaticGetterBase, 'readBytes', {
    get() {
      staticGetterCalls += 1;
      return () => 'getter';
    },
  });
  class StaticGetterOwner extends StaticGetterBase {}
  assert.throws(() => createOwnerDispatch({
    moduleName: 'fixture',
    idl: fixtureIdl('fixture', {
      call: publicFunction('fixture.StaticGetterOwner', 'readBytes', []),
    }, {}),
    moduleExports: { StaticGetterOwner },
  }), /owner method 缺失/u, 'static getter 不得充当 method');
  assert.equal(staticGetterCalls, 0, '静态 method 检查不得执行 getter');

  let instanceGetterCalls = 0;
  class InstanceGetterOwner {}
  Object.defineProperty(InstanceGetterOwner.prototype, 'read', {
    get() {
      instanceGetterCalls += 1;
      return () => 'getter';
    },
  });
  assert.throws(() => createOwnerDispatch({
    moduleName: 'fixture',
    idl: fixtureIdl('fixture', {
      read: publicFunction('fixture.InstanceGetterOwner', 'read', [param('handle', 'Handle')]),
    }, { Handle: resource('fixture.InstanceGetterOwner') }),
    moduleExports: { InstanceGetterOwner },
  }), /owner instance method 缺失/u, 'instance getter 不得充当 method');
  assert.equal(instanceGetterCalls, 0, 'instance method 检查不得执行 getter');
});
