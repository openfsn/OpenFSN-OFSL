import assert from 'node:assert/strict';
import { test } from 'node:test';

import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';

const THREAD_SAFE_RESOURCE_RULE = 'VIR-021';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function functionShape({ params = [], returns = { type: 'void' }, threadSafe } = {}) {
  const attributes = { async: false, requires: [] };
  if (threadSafe !== undefined) {
    attributes.thread_safe = threadSafe;
  }
  return {
    params, returns, errors: [], attributes,
    ...(/^[A-Z]/.test(returns.type ?? '') ? { resource_result: { relation: 'independent', dependencies: [] } } : {}),
  };
}

function resourceBase(module, extraFunctions = {}, extraTypes = {}) {
  const serviceName = module[0].toUpperCase() + module.slice(1);
  return {
    irVersion: '1.0',
    module,
    namespace: `ofsl.${module}`,
    since: '1.0.0',
    types: {
      Session: {
        kind: 'resource',
        lifecycle: { create: 'createSession', destroy: 'destroySession' },
      },
      ...extraTypes,
    },
    errors: { values: [] },
    services: {
      [serviceName]: {
        lifecycle: { create: true, destroy: true },
        functions: {
          createSession: functionShape({ returns: { type: 'Session' } }),
          destroySession: functionShape({
            params: [{ name: 'session', type: { type: 'Session' } }],
          }),
          ...extraFunctions,
        },
      },
    },
    encoding: { composite: 'utf8_json' },
    _canonicalized: true,
  };
}

function verify(ir) {
  const failures = [];
  verifyIr(clone(ir), { functions: [] }, failures);
  return failures;
}

function assertNoThreadSafeResourceFailure(ir, expectedExistingRule) {
  const failures = verify(ir);
  assert.deepEqual(
    failures.filter((failure) => failure.startsWith(`[${THREAD_SAFE_RESOURCE_RULE}] `)),
    [],
    `thread_safe resource 必须由声明本身而非 module 名决定；全部诊断：${failures.join(' | ') || '[无]'}`,
  );
  if (expectedExistingRule) {
    assert.equal(
      failures.some((failure) => failure.startsWith(`[${expectedExistingRule}] `)),
      true,
      `fixture 必须由既有 ${expectedExistingRule} 拒绝，而不是依赖 ${THREAD_SAFE_RESOURCE_RULE}`,
    );
  } else {
    assert.deepEqual(failures, []);
  }
}

test('B2 thread_safe resource 不再按 module 名豁免', () => {
  for (const module of ['crypto', 'atomic', 'synchronization', 'execution']) {
    const ir = resourceBase(module, {
      createSession: functionShape({ returns: { type: 'Session' }, threadSafe: true }),
      destroySession: functionShape({
        params: [{ name: 'session', type: { type: 'Session' } }],
        threadSafe: true,
      }),
      useSession: functionShape({
        params: [{ name: 'session', type: { type: 'Session' } }],
        threadSafe: true,
      }),
    });
    assertNoThreadSafeResourceFailure(ir);
  }
});

test('B2 未完成的 thread_safe resource 闭包对所有 module 一致拒绝', () => {
  for (const module of ['crypto', 'atomic', 'synchronization', 'execution']) {
    const ir = resourceBase(module, {
      createSession: functionShape({ returns: { type: 'Session' }, threadSafe: true }),
    });
    const failures = verify(ir);
    assert.deepEqual(
      failures.filter((failure) => failure.startsWith(`[${THREAD_SAFE_RESOURCE_RULE}] `)),
      [`[VIR-021] services.${module[0].toUpperCase() + module.slice(1)}.functions.createSession: attributes.thread_safe true is forbidden before resource-lifecycle-linearization because it is a resource lifecycle function`],
      `${module}: ${failures.join(' | ') || '[无]'}`,
    );
  }
});

test('B2 未完成的 resource 闭包拒绝直接参数与返回', () => {
  const ir = resourceBase('crypto', {
    useSession: functionShape({
      params: [{ name: 'session', type: { type: 'Session' } }],
      threadSafe: true,
    }),
    cloneSession: functionShape({ returns: { type: 'Session' }, threadSafe: true }),
  });
  const failures = verify(ir).filter((failure) => failure.startsWith(`[${THREAD_SAFE_RESOURCE_RULE}] `));
  assert.deepEqual(failures, [
    '[VIR-021] services.Crypto.functions.useSession.params[0].type: attributes.thread_safe true is forbidden before resource-lifecycle-linearization for direct resource Session',
    '[VIR-021] services.Crypto.functions.cloneSession.returns: attributes.thread_safe true is forbidden before resource-lifecycle-linearization for direct resource Session',
  ]);
});

test('thread_safe 规则不扩大到 optional、复合和 struct 内 resource', () => {
  const cases = [
    functionShape({
      params: [{ name: 'session', type: { type: 'optional', item: { type: 'Session' } } }],
      threadSafe: true,
    }),
    functionShape({
      params: [{ name: 'sessions', type: { type: 'array', items: { type: 'Session' } } }],
      threadSafe: true,
    }),
    functionShape({
      params: [{ name: 'envelope', type: { type: 'Envelope' } }],
      threadSafe: true,
    }),
  ];
  const struct = {
    Envelope: {
      kind: 'struct',
      fields: [{ name: 'session', type: { type: 'Session' } }],
    },
  };

  for (const [index, fn] of cases.entries()) {
    assertNoThreadSafeResourceFailure(resourceBase('crypto', { [`composite${index}`]: fn }, struct), 'VIR-006');
  }
});

test('thread_safe false、缺省和纯值函数保持允许', () => {
  const ir = resourceBase('crypto', {
    useSession: functionShape({
      params: [{ name: 'session', type: { type: 'Session' } }],
      threadSafe: false,
    }),
    cloneSession: functionShape({ returns: { type: 'Session' } }),
    count: functionShape({
      params: [{ name: 'value', type: { type: 'uint32' } }],
      returns: { type: 'uint32' },
      threadSafe: true,
    }),
  });

  assertNoThreadSafeResourceFailure(ir);
});
