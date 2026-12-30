// 验证矩阵按显式IDL权限元数据投影上下文，并保留拒绝与可信授权边界。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { executeMatrixSequence } from './matrix-runner.mjs';
import { resolveAdapterPermissionRequirements } from './adapter-context.mjs';
import { resolveFilesystemPermissionPayload } from './filesystem-permission-context.mjs';
import { loadModuleIdl } from './load-idl.mjs';
import { invokeOwnerWithPermissionVector } from './adapters/wasm.mjs';

async function invokeSequence(methodInfo, { context, input = { args: { request: { mode: 'r' } } }, expectContext } = {}) {
  const step = { id: 'call', method: 'call', input, expect: { value: 7 } };
  if (context !== undefined) step.context = context;
  return executeMatrixSequence({ id: 'permission-routing', steps: [step] }, {
    moduleName: 'fixture',
    methodInfoFor: () => ({ params: ['request'], ...methodInfo }),
    invoke: async (_method, _args, effective) => {
      expectContext(effective);
      return 7;
    },
  });
}

test('IDL 权限投影保留 all、route 与模块权限定义', () => {
  const info = loadModuleIdl(process.cwd(), 'ofsl/idl/crypto_primitives/crypto_primitives.json');
  const [name, fn] = Object.entries(info.raw.services.CryptoPrimitives.functions)[0];
  const method = info.methods.get(name);
  assert.deepEqual(method.requires, fn.attributes.requires);
  assert.equal(method.authorizationRoute, fn.attributes.authorizationRoute);
  assert.deepEqual(method.permissionDefinitions, info.raw.permissionDefinitions);
});

test('空 all 的纯计算向量不创建权限上下文', async () => {
  await invokeSequence({ requires: { all: [] } }, {
    expectContext: (vector) => assert.equal(Object.hasOwn(vector, 'context'), false),
  });
});

test('非空 all 只机械投影权限数组', async () => {
  await invokeSequence({ requires: { all: ['fixture.call'] }, authorizationRoute: 'legacy_literal' }, {
    expectContext: (vector) => assert.deepEqual(vector.context.permissions, ['fixture.call']),
  });
});

test('显式权限负例不被默认上下文覆盖', async () => {
  for (const context of [{ permissions: [] }, { rawJson: '{invalid' }, { permissions: {} }]) {
    await invokeSequence({ requires: { all: ['fixture.call'] } }, {
      context,
      expectContext: (vector) => assert.equal(vector.context, context),
    });
  }
  assert.throws(() => resolveFilesystemPermissionPayload({ permissions: {} }), /must provide permissions or rawJson/);
});

test('managed route 和 verification condition 不自动签发普通权限', async () => {
  for (const metadata of [
    { authorizationRoute: 'managed_r1' },
    { permissionDefinitions: [{ id: 'fixture.call', kind: 'verification_condition' }] },
  ]) {
    await assert.rejects(() => invokeSequence({ requires: { all: ['fixture.call'] }, ...metadata }, {
      expectContext: () => assert.fail('不得进入 adapter'),
    }), /需要显式可信权限上下文/);
  }
});

test('selector 按解码参数只选精确分支，缺字段或未知值拒绝', () => {
  const requires = { all: ['filesystem.grant_valid'], select: {
    parameter: 'request', field: 'mode', cases: [
      { value: 'r', all: ['filesystem.read'] },
      { value: 'w', all: ['filesystem.write'] },
    ],
  } };
  for (const [mode, permission] of [['r', 'filesystem.read'], ['w', 'filesystem.write']]) {
    assert.deepEqual(resolveAdapterPermissionRequirements(requires, { request: { mode } }), ['filesystem.grant_valid', permission]);
  }
  for (const request of [undefined, {}, { mode: 'rw' }, { mode: new TextEncoder().encode('r') }]) {
    assert.throws(() => resolveAdapterPermissionRequirements(requires, { request }), /权限 selector 未匹配唯一分支/);
  }
});

test('WASM canonical 权限负例保留空指针，不创建授权', async () => {
  const request = { mode: 'r' };
  const dispatch = {
    descriptors: new Map([['call', { mode: 'static', fn: { params: [{ name: 'request' }], attributes: { requires: { all: ['fixture.read'] } } } }]]),
    invoke: async (method, values, options) => {
      assert.equal(method, 'call');
      assert.deepEqual(values, [request]);
      assert.deepEqual(options, { context: 0 });
      return 'denied';
    },
  };
  assert.equal(await invokeOwnerWithPermissionVector({ dispatch, method: 'call', args: [request], vector: {}, createAuth: async () => assert.fail('负例不得创建授权') }), 'denied');
});

test('WASM canonical all 与 select 注入原上下文并按实际参数匹配分支', async () => {
  for (const requires of [
    { all: ['fixture.call'] },
    { all: [], select: { parameter: 'request', field: 'mode', cases: [{ value: 'r', all: ['fixture.read'] }, { value: 'w', all: ['fixture.write'] }] } },
  ]) {
    const auth = { destroy: async () => {} };
    const request = { mode: 'r' };
    const dispatch = {
      descriptors: new Map([['call', { mode: 'static', fn: { params: [{ name: 'request' }], attributes: { requires } } }]]),
      invoke: async (method, values, options) => {
        assert.equal(method, 'call');
        assert.deepEqual(values, [request]);
        assert.deepEqual(options, { context: auth });
        assert.equal(options.context, auth);
        return 7;
      },
    };
    assert.equal(await invokeOwnerWithPermissionVector({ dispatch, method: 'call', args: [request], vector: { context: { permissions: ['fixture.read'] } }, createAuth: async () => auth }), 7);
    for (const mode of ['invalid', undefined]) {
      if (!requires.select) continue;
      await assert.rejects(() => invokeOwnerWithPermissionVector({ dispatch, method: 'call', args: [{ mode }], vector: {}, createAuth: async () => assert.fail('不得创建上下文') }), /权限 selector 未匹配唯一分支/);
    }
  }
});
