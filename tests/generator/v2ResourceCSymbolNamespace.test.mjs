import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import { readJson, repoRoot } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { buildOperationCHeader, buildOperationModel } from '../../scripts/generator/lib/operation-model.mjs';
import { buildResourceLifecycleModel } from '../../scripts/generator/lib/emit-context-resource-lifecycle.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { isCanonicalResourceLifecycleDestroyCSymbol } from '../../scripts/compiler/lib/v2-public-surface-registry.mjs';
import { validateV2CAbiSurface } from '../../scripts/generator/lib/emit-context-v2-projection.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const types = {
  TCPSocketRef: {
    kind: 'resource',
    lifecycle: { create: 'connect', destroy: 'dispose' },
    publicOwner: 'network_tcp.TCPSocket',
  },
};

function functions() {
  return [
    {
      name: 'connect',
      publicOwner: 'network_tcp.TCP',
      publicSubject: 'tcp',
      publicVerb: 'connect',
      publicMethod: 'connect',
      params: [],
      returns: { type: 'TCPSocketRef' },
      cAbi: { cName: 'ofsn_tcp_connect', requiresAuth: false },
    },
    {
      name: 'read',
      publicOwner: 'network_tcp.TCPSocket',
      publicSubject: 'socket',
      publicVerb: 'read',
      publicMethod: 'read',
      params: [{ name: 'socket', type: { type: 'TCPSocketRef' } }],
      returns: { type: 'bytes' },
      cAbi: { cName: 'ofsn_tcp_socket_read', requiresAuth: false },
    },
    {
      name: 'dispose',
      publicOwner: 'network_tcp.TCPSocket',
      publicSubject: null,
      publicVerb: null,
      publicMethod: 'dispose',
      params: [{ name: 'socket', type: { type: 'TCPSocketRef' } }],
      returns: { type: 'void' },
      cAbi: { cName: 'ofsn_tcp_socket_destroy', requiresAuth: false },
    },
  ];
}

test('Generator 与 Compiler 使用同一 family unit resource C symbol 规则', () => {
  const context = {
    moduleName: 'network_tcp',
    serviceName: 'NetworkTcp',
    idl: { types },
    functions: functions(),
  };
  const failures = [];
  validateV2CAbiSurface(context, failures);
  assert.deepEqual(failures, []);

  context.functions[1].publicSubject = 'tcp_socket';
  const invalidFailures = [];
  validateV2CAbiSurface(context, invalidFailures);
  assert.ok(invalidFailures.some((failure) => failure.includes('publicSubject') && failure.includes('tcp_socket')));
});

test('真实 network_tcp resource lifecycle 从 canonical destroy cSymbol 推导 family stem并贯穿 async typed take', () => {
  const idl = readJson('ofsl/idl/network_tcp/network_tcp.json');
  const service = idl.services.NetworkTcp;
  const resource = idl.types.TCPSocketRef;
  const create = service.functions[resource.lifecycle.create];
  const destroy = service.functions[idl.types.TCPSocketRef.lifecycle.destroy];

  assert.equal(destroy.publicSubject, null);
  assert.equal(destroy.publicVerb, null);
  assert.equal(destroy.cSymbol, 'ofsn_tcp_socket_destroy');
  assert.equal(isCanonicalResourceLifecycleDestroyCSymbol(destroy.cSymbol, 'network_tcp'), true);

  const failures = [];
  const lifecycle = buildResourceLifecycleModel({ idl, moduleName: 'network_tcp', service, failures });
  assert.deepEqual(failures, []);
  assert.equal(lifecycle.resourceModels.length, 1);
  assert.equal(lifecycle.resourceModels[0].cType, 'ofsn_tcp_socket_t');
  assert.equal(lifecycle.resourceModels[0].cTag, 'ofsn_tcp_socket');

  const operation = buildOperationModel({
    moduleName: 'network_tcp',
    functionName: 'connect',
    cSymbol: create.cSymbol,
    resultKind: 'resource',
    generatedCoreAnchor: create.generatedCoreAnchor,
    resourceCType: lifecycle.resourceModels[0].cType,
    resourceDestroySymbol: destroy.cSymbol,
    resourceName: 'TCPSocket',
  });
  const header = buildOperationCHeader({
    model: operation,
    cAbi: { params: [], returns: { abiKind: 'resource' } },
  });
  assert.match(header, /ofsn_tcp_connect_operation_take_socket\([^;]*ofsn_tcp_socket_t\*\* out_resource\)/);
});

test('active resource C ABI header 使用真实换行并通过 C 语法编译', (t) => {
  const failures = [];
  const context = buildEmitContext({
    idl: readJson('ofsl/idl/atomic/atomic.json'),
    requestedModuleName: 'atomic',
    sdkSurface: 'Atomic',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'module',
    coreBinding: 'generated_core_anchor',
  }, failures);
  assert.ok(context, failures.join('\n'));
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);

  assert.deepEqual(failures, []);
  assert.match(header, /typedef struct ofsn_atomic_value ofsn_atomic_value_t;/u);
  assert.doesNotMatch(header, /\\ntypedef/u, 'C header 不得包含字面反斜杠+n 后跟 typedef');

  const compiler = findCCompiler();
  if (!compiler) return t.skip('本机无可用 C 编译器');
  const result = spawnSync(compiler, [
    '-std=c11', '-x', 'c', '-fsyntax-only', '-Wall', '-Wextra', '-Werror',
    '-I', `${repoRoot}/cpp/runtime`, '-',
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    input: header,
    shell: false,
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
  });
  assert.equal(result.status, 0, [result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n'));
});

function findCCompiler() {
  for (const command of ['clang', 'gcc', 'cc']) {
    const probe = spawnSync(command, ['--version'], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      timeout: 10_000,
      maxBuffer: 256 * 1024,
    });
    if (!probe.error && probe.status === 0) return command;
  }
  return null;
}
