import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { assertExpect } from './assert-expect.mjs';
import { bytesToHex, decodeInput, isTypedArgsInput } from './decode-input.mjs';
import { invokeSdkMethod } from './invoke-sdk-method.mjs';
import {
  buildManifestAdapterLoaders,
  normalizeInvokeResult,
  repoRoot,
  runModuleMatrix,
  executeMatrixSequence,
} from './matrix-runner.mjs';
import { loadModuleIdlFromManifest } from './load-idl.mjs';
import { runCommandResult } from './run-command.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from './temp-root.mjs';
import { validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';

test('decodeInput 仅保持顶层 bytes 旧协议并将 args 解码为 typed 参数组', () => {
  const topLevel = decodeInput({ utf8: 'abc' }, { params: ['data'] });
  assert.ok(topLevel instanceof Uint8Array);
  assert.equal(bytesToHex(topLevel), '616263');

  const singleArg = decodeInput({ args: { data: { hex: '00ff' } } }, { params: ['data'] });
  assert.ok(isTypedArgsInput(singleArg));
  assert.deepEqual(singleArg.names, ['data']);
  assert.equal(bytesToHex(singleArg.values[0]), '00ff');
});

test('decodeInput 将多参数 args 解码为保序 typed 参数组', () => {
  const decoded = decodeInput(
    {
      args: {
        payload: { hex: '0001' },
        label: 'openfsn',
        count: 3,
        enabled: true,
        empty: null,
        profile: {
          name: 'alice',
          scores: [1, 2],
          metadata: { active: true },
        },
      },
    },
    { params: ['payload', 'label', 'count', 'enabled', 'empty', 'profile'] },
  );

  assert.ok(isTypedArgsInput(decoded));
  assert.deepEqual(decoded.names, ['payload', 'label', 'count', 'enabled', 'empty', 'profile']);
  assert.equal(bytesToHex(decoded.values[0]), '0001');
  assert.deepEqual(decoded.values.slice(1), [
    'openfsn',
    3,
    true,
    null,
    { name: 'alice', scores: [1, 2], metadata: { active: true } },
  ]);
  assert.equal(decoded.named.label, 'openfsn');
  assert.deepEqual(decoded.named.profile.scores, [1, 2]);
});

test('decodeInput 对 typed args 缺失或多余参数 fail-fast', () => {
  assert.throws(
    () => decodeInput({ args: { left: 1 } }, { params: ['left', 'right'] }),
    /input\.args 缺少参数: right/,
  );
  assert.throws(
    () => decodeInput({ args: { left: 1, right: 2, extra: 3 } }, { params: ['left', 'right'] }),
    /input\.args 包含未知参数: extra/,
  );
});

test('assertExpect 支持 bytes、error、json、value 与 null', () => {
  assertExpect(new Uint8Array([0xba, 0xad]), { bytes: { hex: 'baad' } }, testContext('bytes'));
  assertExpect(
    new TextEncoder().encode('{"ok":true,"items":[1,2]}'),
    { json: { ok: true, items: [1, 2] } },
    testContext('json-bytes'),
  );
  assertExpect({ ok: true, nested: { value: null } }, { json: { ok: true, nested: { value: null } } }, testContext('json-object'));
  assertExpect(null, { value: null }, testContext('value-null'));
  assertExpect(null, { null: true }, testContext('null'));
  assertExpect(
    { error: { code: -1, name: 'OFSN_ERR_INVALID_ARGUMENT', module: 'crypto' } },
    { error: { code: -1, name: 'OFSN_ERR_INVALID_ARGUMENT' } },
    testContext('error'),
  );
});

test('assertExpect 支持结构化 JSON 字段匹配器并显式允许未声明字段', () => {
  assertExpect(
    {
      data: { category: 'runtime', quantity: 64, extraData: 'adapter-specific' },
      meta: {
        source: 1,
        visibility: 1,
        observedAtUtc: '2026-09-08T09:10:11.123Z',
        ageMs: 0,
        coverage: 1,
        issues: [],
      },
      hostOnlyField: 'adapter-specific',
    },
    {
      json: {
        data: { category: 'runtime', quantity: 64 },
        meta: {
          source: 1,
          observedAtUtc: {
            $type: 'string',
            $regex: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$',
          },
        },
      },
      jsonOptions: { unknownFields: 'allow' },
    },
    testContext('structured-json-match'),
  );
});

test('assertExpect 默认拒绝 JSON 对象中的未声明字段', () => {
  assert.throws(
    () => assertExpect(
      { stable: true, hostOnlyField: 'adapter-specific' },
      { json: { stable: true } },
      testContext('structured-json-unknown'),
    ),
    /未声明字段/,
  );
});

test('assertExpect 结构化 JSON 匹配器拒绝类型或正则不匹配', () => {
  const expected = {
    json: {
      meta: {
        observedAtUtc: {
          $type: 'string',
          $regex: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$',
        },
      },
    },
    jsonOptions: { unknownFields: 'allow' },
  };

  assert.throws(
    () => assertExpect({ meta: { observedAtUtc: 123 } }, expected, testContext('structured-json-type')),
    /类型/,
  );
  assert.throws(
    () => assertExpect({ meta: { observedAtUtc: 'not-a-timestamp' } }, expected, testContext('structured-json-regex')),
    /正则/,
  );
});

test('assertExpect 结构化 JSON 类型匹配器将整数视为 number', () => {
  assertExpect(
    { count: 3 },
    { json: { count: { $type: 'number' } } },
    testContext('structured-json-number-type'),
  );
  assertExpect(
    { count: 3 },
    { json: { count: { $type: 'integer' } } },
    testContext('structured-json-integer-type'),
  );
});

test('assertExpect 对类型不匹配给出上下文诊断', () => {
  assert.throws(
    () => assertExpect({ ok: true }, { bytes: { hex: '00' } }, testContext('diag')),
    /\[diag\/unit\] echo: 期望 bytes/,
  );
});

test('normalizeInvokeResult 只规范二进制结果，不吞掉对象或 null', () => {
  const buffer = new Uint8Array([1, 2, 3]).buffer;
  assert.equal(bytesToHex(normalizeInvokeResult(buffer)), '010203');
  const value = { ok: true };
  assert.equal(normalizeInvokeResult(value), value);
  assert.equal(normalizeInvokeResult(null), null);
});

test('invokeSdkMethod 将 typed args 按参数顺序展开到 SDK 方法', async () => {
  const calls = [];
  const sdk = {
    async projectProfile(profile, tags, note) {
      calls.push([profile, tags, note]);
      return { ok: true };
    },
  };

  const result = await invokeSdkMethod(
    sdk,
    'projectProfile',
    decodeInput(
      {
        args: {
          profile: { name: 'alice', labels: { a: ['x'] } },
          tags: ['blue', 'green'],
          note: null,
        },
      },
      { params: ['profile', 'tags', 'note'] },
    ),
  );

  assert.deepEqual(calls, [
    [
      { name: 'alice', labels: { a: ['x'] } },
      ['blue', 'green'],
      null,
    ],
  ]);
  assert.deepEqual(result, { ok: true });
});

test('loadModuleIdlFromManifest 支持 test-only DSL fixture', () => {
  const idlInfo = loadModuleIdlFromManifest(repoRoot, {
    module: 'composite',
    idlFixture: {
      dsl: 'tests/fixtures/composite/composite.ofsl.ts',
      virtualSourcePath: 'ofsl/dsl/modules/composite/composite.ofsl.ts',
    },
  });
  assert.equal(idlInfo.moduleName, 'composite');
  assert.deepEqual([...idlInfo.methods.keys()].sort(), ['maybeProfile', 'projectProfile']);
});

test('buildManifestAdapterLoaders 支持 manifest.localAdapters，并对缺失文件 fail-fast', async () => {
  const loaders = buildManifestAdapterLoaders({
    localAdapters: {
      'test-wasm': 'tests/framework/adapters/test-wasm.mjs',
    },
  });
  assert.equal(typeof loaders['test-wasm'], 'function');
  const loaded = await loaders['test-wasm']();
  assert.equal(typeof loaded.createAdapter, 'function');

  assert.throws(
    () => buildManifestAdapterLoaders({ localAdapters: { broken: 'tests/framework/adapters/not-found.mjs' } }),
    /manifest\.localAdapters 指向的 adapter 不存在/,
  );
});

test('decodeInput 解码 u64、i64 与 bytes typed tag', () => {
  const decoded = decodeInput(
    {
      args: {
        unsigned: { $ofslU64: '18446744073709551615' },
        signed: { $ofslI64: '-9223372036854775808' },
        payload: { $ofslBytesHex: '00ff' },
      },
    },
    { params: ['unsigned', 'signed', 'payload'] },
  );

  assert.equal(decoded.named.unsigned, 18446744073709551615n);
  assert.equal(decoded.named.signed, -9223372036854775808n);
  assert.equal(bytesToHex(decoded.named.payload), '00ff');
});

test('assertExpect 比较 typed value envelope', () => {
  assertExpect(
    { payload: 18446744073709551615n, offset: -1n, bytes: new Uint8Array([0x00, 0xff]) },
    {
      value: {
        payload: { $ofslU64: '18446744073709551615' },
        offset: { $ofslI64: '-1' },
        bytes: { $ofslBytesHex: '00ff' },
      },
    },
    testContext('typed-value-envelope'),
  );
});

test('runModuleMatrix 对零匹配过滤 fail-closed', async () => {
  await assert.rejects(
    () => runModuleMatrix(resolve(repoRoot, 'tests/modules/ofstd'), {
      manifestFile: 'numeric.matrix.manifest.json',
      argv: ['--adapter=wasm', '--id=not-a-real-vector'],
    }),
    /过滤后没有匹配的 matrix vector/,
  );
});

test('matrix vector schema 接受 typed sequence 的 steps/saveAs/$ref 结构', () => {
  const schema = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/schema/matrix-vector-suite.v1.schema.json'), 'utf8'));
  const vector = {
    id: 'typed-sequence',
    tags: ['typed', 'resource'],
    steps: [
      {
        id: 'open',
        method: 'openSession',
        input: { args: { seed: { $ofslU64: '18446744073709551615' } } },
        saveAs: 'session',
        expect: { value: { $ofslResource: 'opaque-1' } },
      },
      {
        id: 'snapshot',
        method: 'snapshotSession',
        input: { args: { session: { $ref: 'session' } } },
        expect: { json: { counter: { $ofslU64: '18446744073709551615' } } },
      },
      {
        id: 'close',
        method: 'closeSession',
        input: { args: { session: { $ref: 'session' } } },
        context: { permissions: ['session.close'] },
        expect: { null: true },
      },
    ],
  };
  assert.deepEqual(validateJsonAgainstSchema([vector], schema), []);
});

test('matrix vector schema 接受通用与模块级错误名并拒绝非法名称', () => {
  const schema = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/schema/matrix-vector-suite.v1.schema.json'), 'utf8'));
  const vectorFor = (name) => ({
    id: 'error-name',
    tags: ['permission'],
    method: 'get',
    input: { args: {} },
    expect: { error: { code: -1, name } },
  });

  assert.deepEqual(validateJsonAgainstSchema([
    vectorFor('OFSN_ERR_INVALID_ARG'),
    vectorFor('OFSN_STORAGE_ERR_NOT_FOUND'),
  ], schema), []);
  for (const name of ['not-an-error', 'OFSN_STORAGE-ERR-NOT_FOUND', 'OFSN_9STORAGE_ERR_NOT_FOUND', 'OFSN_STORAGE_ERR_']) {
    assert.notDeepEqual(validateJsonAgainstSchema([vectorFor(name)], schema), [], `${name} 必须被拒绝`);
  }
});

test('matrix schema 与 runner 都对缺少 step.id 的输入 fail-closed', async () => {
  const schema = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/schema/matrix-vector-suite.v1.schema.json'), 'utf8'));
  const vector = {
    id: 'missing-step-id',
    tags: ['typed'],
    steps: [{
      method: 'readValue',
      input: { args: { value: 7 } },
      expect: { value: 7 },
    }],
  };
  assert.notDeepEqual(validateJsonAgainstSchema([vector], schema), []);
  await assert.rejects(
    () => executeMatrixSequence(vector, {
      moduleName: 'typed_sequence_fixture',
      methodInfoFor: () => ({ params: ['value'], paramTypes: [{ type: 'int32' }], namedTypes: {} }),
      invoke: async (_method, input) => input.named.value,
    }),
    /matrix sequence step\[0\]\.id 必须是非空字符串/,
  );
});

test('matrix vector schema 接受 adapter 选择、生命周期和受限权限上下文', () => {
  const schema = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/schema/matrix-vector-suite.v1.schema.json'), 'utf8'));
  const call = {
    method: 'maybeProfile',
    input: { args: { profile: {} } },
    expect: { null: true },
  };
  const vectors = [
    {
      id: 'single-lane', tags: ['fixture'], ...call,
      adapters: ['test-a'],
      context: { permissions: ['fixture.call'], owner: 'other' },
      lifecycle: { destroyHandleBeforeCall: true },
    },
    {
      id: 'sequence-lanes', tags: ['fixture'], adapters: ['test-a', 'test-b'],
      context: { rawJson: '[]' },
      lifecycle: { rebindContextBeforeCall: { permissions: ['fixture.call'] } },
      steps: [{
        id: 'call', ...call, lifecycle: { destroyContextBeforeCall: true },
        context: { permissions: ['fixture.call'], rawJson: '[]', owner: 'other' },
      }],
    },
  ];

  assert.deepEqual(validateJsonAgainstSchema(vectors, schema), []);
});

test('matrix vector schema 拒绝非法 selector、context、生命周期形状及未知字段', () => {
  const schema = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/schema/matrix-vector-suite.v1.schema.json'), 'utf8'));
  const call = { method: 'maybeProfile', input: { args: { profile: {} } }, expect: { null: true } };
  const single = { id: 'single', tags: ['fixture'], ...call };
  const sequence = { id: 'sequence', tags: ['fixture'], steps: [{ id: 'call', ...call }] };

  for (const adapters of [null, 'test-a', [], [''], ['test-a', 'test-a'], ['test-a', 1]]) {
    assert.notDeepEqual(validateJsonAgainstSchema([{ ...single, adapters }], schema), [], `非法 adapters: ${JSON.stringify(adapters)}`);
  }
  for (const lifecycle of [null, false, 1, 'invalid', []]) {
    assert.notDeepEqual(validateJsonAgainstSchema([{ ...single, lifecycle }], schema), [], `非法向量 lifecycle: ${JSON.stringify(lifecycle)}`);
    assert.notDeepEqual(validateJsonAgainstSchema([{
      ...sequence, steps: [{ ...sequence.steps[0], lifecycle }],
    }], schema), [], `非法步骤 lifecycle: ${JSON.stringify(lifecycle)}`);
  }
  for (const context of [null, {}, { owner: 'other' }, { permissions: 'fixture.call' }, { permissions: [], unexpected: true },
    { permissions: ['fixture.call'], owner: 'unknown' }]) {
    assert.notDeepEqual(validateJsonAgainstSchema([{ ...single, context }], schema), [], `非法 context: ${JSON.stringify(context)}`);
    assert.notDeepEqual(validateJsonAgainstSchema([{
      ...sequence, steps: [{ ...sequence.steps[0], context }],
    }], schema), [], `非法步骤 context: ${JSON.stringify(context)}`);
  }
  assert.notDeepEqual(validateJsonAgainstSchema([{ ...single, unexpected: true }], schema), []);
  assert.notDeepEqual(validateJsonAgainstSchema([{
    ...sequence, steps: [{ ...sequence.steps[0], unexpected: true }],
  }], schema), []);
});

test('matrix runner 按向量选择 adapter 并排除 skipAdapters', () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'matrix'], 'selection');
  try {
    const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/composite/matrix.fixture.manifest.json'), 'utf8'));
    manifest.tier1 = ['test-a', 'test-b'];
    manifest.localAdapters = Object.fromEntries(manifest.tier1.map((name) => [name, resolve(tempDir, `${name}.mjs`)]));
    manifest.suites = ['selection'];
    mkdirSync(resolve(tempDir, 'vectors'), { recursive: true });
    writeFileSync(resolve(tempDir, 'matrix.manifest.json'), JSON.stringify(manifest));
    for (const [name, adapterPath] of Object.entries(manifest.localAdapters)) {
      writeFileSync(adapterPath, `export async function createAdapter() {
  return { async invoke(_method, input, vector) {
    globalThis.__ofslMatrixSelectionCalls.push([vector.id, ${JSON.stringify(name)}, input.named.profile]);
    return null;
  } };
}\n`);
    }
    const call = {
      tags: ['fixture'], method: 'maybeProfile', input: { args: { profile: {} } },
      context: { permissions: ['composite.maybe_profile'] }, expect: { null: true },
    };
    writeFileSync(resolve(tempDir, 'vectors/selection.json'), JSON.stringify([
      { id: 'only-a', ...call, adapters: ['test-a'] },
      { id: 'only-b', ...call, adapters: ['test-a', 'test-b'], skipAdapters: ['test-a'] },
    ]));
    const childScript = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runModuleMatrix } from ${JSON.stringify(new URL('./matrix-runner.mjs', import.meta.url).href)};
globalThis.__ofslMatrixSelectionCalls = [];
const result = await runModuleMatrix(${JSON.stringify(tempDir)}, { argv: [] });
test('核对实际调用及已选择的 adapter', () => {
  assert.equal(result.vectorCount, 2);
  assert.equal(result.scheduledTestCount, 2);
  assert.deepEqual(globalThis.__ofslMatrixSelectionCalls, [['only-a', 'test-a', {}], ['only-b', 'test-b', {}]]);
  assert.deepEqual([...result.adapterCache.keys()].sort(), ['test-a', 'test-b']);
});
`;
    const child = runCommandResult(process.execPath, ['--input-type=module', '-e', childScript], {
      cwd: repoRoot, timeout: 30000, maxBuffer: 1024 * 1024,
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    assert.match(child.stdout, /核对实际调用及已选择的 adapter/u);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('matrix materializeInput 在统一解码前物化一次并让所有 adapter 共用输入', () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'matrix'], 'materialize-input');
  try {
    const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/composite/matrix.fixture.manifest.json'), 'utf8'));
    manifest.tier1 = ['test-a', 'test-b'];
    manifest.localAdapters = Object.fromEntries(manifest.tier1.map((name) => [name, resolve(tempDir, `${name}.mjs`)]));
    manifest.suites = ['materialize-input'];
    mkdirSync(resolve(tempDir, 'vectors'), { recursive: true });
    writeFileSync(resolve(tempDir, 'matrix.manifest.json'), JSON.stringify(manifest));
    for (const [name, adapterPath] of Object.entries(manifest.localAdapters)) {
      writeFileSync(adapterPath, `export async function createAdapter() {
  return { async invoke(_method, input, vector) {
    globalThis.__ofslMaterializedInputs.push([
      vector.id,
      ${JSON.stringify(name)},
      input.named.profile.name,
      Array.from(input.named.profile.blob),
      input.named.profile.tags,
    ]);
    return null;
  } };
}
`);
    }
    writeFileSync(resolve(tempDir, 'vectors/materialize-input.json'), JSON.stringify([{
      id: 'profile-factory',
      tags: ['fixture'],
      method: 'maybeProfile',
      input: { args: { profile: '$testFactory:profile-v1' } },
      context: { permissions: ['composite.maybe_profile'] },
      expect: { null: true },
    }]));
    const childScript = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runModuleMatrix } from ${JSON.stringify(new URL('./matrix-runner.mjs', import.meta.url).href)};
globalThis.__ofslMaterializeInputCalls = [];
globalThis.__ofslMaterializedInputs = [];
const result = await runModuleMatrix(${JSON.stringify(tempDir)}, {
  argv: [],
  materializeInput({ moduleName, vector, step, method, methodInfo, rawInput }) {
    globalThis.__ofslMaterializeInputCalls.push({ moduleName, vectorId: vector.id, step, method, hasMethodInfo: Boolean(methodInfo), rawInput });
    if (rawInput.args.profile !== '$testFactory:profile-v1') return rawInput;
    return {
      ...rawInput,
      args: {
        ...rawInput.args,
        profile: {
          name: 'factory-profile',
          blob: { $ofslBytesHex: '00ff' },
          scores: {},
          tags: ['factory'],
          note: null,
          labels: {},
          ratio: 1.5,
        },
      },
    };
  },
});
test('materializer 输入为原始向量且所有 adapter 使用同一物化结果', () => {
  assert.equal(result.vectorCount, 1);
  assert.equal(result.scheduledTestCount, 2);
  assert.equal(globalThis.__ofslMaterializeInputCalls.length, 1);
  assert.deepEqual(globalThis.__ofslMaterializeInputCalls[0], {
    moduleName: 'composite',
    vectorId: 'profile-factory',
    step: undefined,
    method: 'maybeProfile',
    hasMethodInfo: true,
    rawInput: { args: { profile: '$testFactory:profile-v1' } },
  });
  assert.deepEqual(globalThis.__ofslMaterializedInputs.sort((left, right) => left[1].localeCompare(right[1])), [
    ['profile-factory', 'test-a', 'factory-profile', [0, 255], ['factory']],
    ['profile-factory', 'test-b', 'factory-profile', [0, 255], ['factory']],
  ]);
});
`;
    const child = runCommandResult(process.execPath, ['--input-type=module', '-e', childScript], {
      cwd: repoRoot, timeout: 30000, maxBuffer: 1024 * 1024,
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    assert.match(child.stdout, /materializer 输入为原始向量且所有 adapter 使用同一物化结果/u);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('标准 matrix CLI 从 manifest 加载物化器、逐 sequence step 调用并传播失败', () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'matrix'], 'matrix_cli_materializer');
  try {
    const moduleName = 'materialize_test';
    const moduleDir = resolve(tempDir, moduleName);
    mkdirSync(resolve(moduleDir, 'vectors'), { recursive: true });
    const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/composite/matrix.fixture.manifest.json'), 'utf8'));
    manifest.tier1 = ['test-a', 'test-b'];
    manifest.localAdapters = Object.fromEntries(manifest.tier1.map((name) => [name, resolve(moduleDir, `${name}.mjs`)]));
    manifest.suites = ['materialize-input'];
    manifest.inputMaterializer = 'matrix-fixtures.mjs';
    writeFileSync(resolve(moduleDir, 'matrix.manifest.json'), JSON.stringify(manifest));
    writeFileSync(resolve(moduleDir, 'matrix-fixtures.mjs'), `
export function materializeInput({ moduleName, vector, step, method, methodInfo, rawInput }) {
  globalThis.__ofslCliMaterializerCalls.push({
    moduleName, vectorId: vector.id, stepId: step?.id, method,
    hasMethodInfo: Boolean(methodInfo), rawProfile: rawInput.args.profile,
  });
  if (vector.id === 'materializer-failure') throw new Error('fixture materializer rejection');
  if (rawInput.args.profile !== '$testFactory:profile-v1') return rawInput;
  return {
    ...rawInput,
    args: { ...rawInput.args, profile: {
      name: 'factory-' + step.id,
      blob: { $ofslBytesHex: '00ff' },
      scores: {}, tags: ['factory'], note: null, labels: {}, ratio: 1.5,
    } },
  };
}
`);
    for (const [name, adapterPath] of Object.entries(manifest.localAdapters)) {
      writeFileSync(adapterPath, `export async function createAdapter() {
  return { async invoke(_method, input, vector) {
    globalThis.__ofslCliMaterializedInputs.push([
      vector.id, ${JSON.stringify(name)}, input.named.profile.name,
      Array.from(input.named.profile.blob), input.named.profile.tags,
    ]);
    return null;
  } };
}
`);
    }
    const sequence = {
      id: 'profile-sequence',
      tags: ['fixture'],
      context: { permissions: ['composite.maybe_profile'] },
      steps: ['first', 'second'].map((id) => ({
        id,
        method: 'maybeProfile',
        input: { args: { profile: '$testFactory:profile-v1' } },
        expect: { null: true },
      })),
    };
    const vectorPath = resolve(moduleDir, 'vectors/materialize-input.json');
    writeFileSync(vectorPath, JSON.stringify([sequence]));
    const childScript = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeFileSync } from 'node:fs';
import { runMatrixCli } from ${JSON.stringify(new URL('./matrix-runner.mjs', import.meta.url).href)};
globalThis.__ofslCliMaterializerCalls = [];
globalThis.__ofslCliMaterializedInputs = [];
const modulesRoot = ${JSON.stringify(tempDir)};
const moduleName = ${JSON.stringify(moduleName)};
const result = await runMatrixCli([moduleName], { modulesRoot });
assert.equal(result.exitCode, 0);
assert.equal(result.result.vectorCount, 1);
assert.equal(result.result.scheduledTestCount, 2);
writeFileSync(${JSON.stringify(vectorPath)}, JSON.stringify([{
  id: 'materializer-failure', tags: ['fixture'], method: 'maybeProfile',
  input: { args: { profile: '$testFactory:profile-v1' } }, expect: { null: true },
}]));
await assert.rejects(() => runMatrixCli([moduleName], { modulesRoot }), /fixture materializer rejection/u);
test('manifest 输入物化由 CLI 执行一次每步且 adapters 共享解码结果值', () => {
  assert.deepEqual(globalThis.__ofslCliMaterializerCalls, [
    { moduleName: 'composite', vectorId: 'profile-sequence', stepId: 'first', method: 'maybeProfile', hasMethodInfo: true, rawProfile: '$testFactory:profile-v1' },
    { moduleName: 'composite', vectorId: 'profile-sequence', stepId: 'second', method: 'maybeProfile', hasMethodInfo: true, rawProfile: '$testFactory:profile-v1' },
    { moduleName: 'composite', vectorId: 'materializer-failure', stepId: undefined, method: 'maybeProfile', hasMethodInfo: true, rawProfile: '$testFactory:profile-v1' },
  ]);
  assert.deepEqual(globalThis.__ofslCliMaterializedInputs.sort((left, right) => left[1].localeCompare(right[1]) || left[0].localeCompare(right[0])), [
    ['profile-sequence/first', 'test-a', 'factory-first', [0, 255], ['factory']],
    ['profile-sequence/second', 'test-a', 'factory-second', [0, 255], ['factory']],
    ['profile-sequence/first', 'test-b', 'factory-first', [0, 255], ['factory']],
    ['profile-sequence/second', 'test-b', 'factory-second', [0, 255], ['factory']],
  ]);
});
`;
    const child = runCommandResult(process.execPath, ['--input-type=module', '-e', childScript], {
      cwd: repoRoot, timeout: 30000, maxBuffer: 1024 * 1024,
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    assert.match(child.stdout, /manifest 输入物化由 CLI 执行一次每步且 adapters 共享解码结果值/u);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('matrix sequence 按步骤保存 typed resource、复用 struct canonical JSON，并在关闭后由 runner fail-closed', async () => {
  const resource = Object.freeze({ $ofslResource: 'opaque-1' });
  const vectorLifecycle = { rebindContextBeforeCall: { permissions: ['fixture.call'] } };
  const stepLifecycle = { destroyContextBeforeCall: true };
  const methods = new Map([
    ['openSession', { params: ['seed'], paramTypes: [{ type: 'uint64' }], namedTypes: {} }],
    ['snapshotSession', { params: ['session'], paramTypes: [{ type: 'Session' }], namedTypes: { Session: { kind: 'resource', lifecycle: { destroy: 'closeSession' } } } }],
    ['closeSession', { params: ['session'], paramTypes: [{ type: 'Session' }], namedTypes: { Session: { kind: 'resource', lifecycle: { destroy: 'closeSession' } } } }],
  ]);
  const calls = [];
  const vector = {
    id: 'typed-sequence',
    tags: ['typed', 'resource'],
    lifecycle: vectorLifecycle,
    steps: [
      {
        id: 'open',
        method: 'openSession',
        input: { args: { seed: { $ofslU64: '18446744073709551615' } } },
        saveAs: 'session',
        expect: { value: resource },
        lifecycle: stepLifecycle,
      },
      {
        id: 'snapshot',
        method: 'snapshotSession',
        input: { args: { session: { $ref: 'session' } } },
        expect: { json: { counter: { $ofslU64: '18446744073709551615' } } },
      },
      {
        id: 'close',
        method: 'closeSession',
        input: { args: { session: { $ref: 'session' } } },
        expect: { null: true },
      },
      {
        id: 'use-after-close',
        method: 'snapshotSession',
        input: { args: { session: { $ref: 'session' } } },
        expect: { value: { shouldNotReachAdapter: true } },
      },
    ],
  };

  await assert.rejects(
    () => executeMatrixSequence(vector, {
      moduleName: 'typed_sequence_fixture',
      methodInfoFor: (method) => methods.get(method),
      invoke: async (method, input, step) => {
        calls.push([method, input, step.lifecycle]);
        if (method === 'openSession') return resource;
        if (method === 'closeSession') {
          assert.equal(input.named.session, resource);
          return null;
        }
        assert.equal(input.named.session, resource);
        return { counter: 18446744073709551615n };
      },
    }),
    /matrix sequence 引用 session 已失效/,
  );

  assert.deepEqual(calls.map(([method]) => method), ['openSession', 'snapshotSession', 'closeSession']);
  assert.deepEqual(calls.map(([, , lifecycle]) => lifecycle), [stepLifecycle, vectorLifecycle, vectorLifecycle]);
  assert.equal(calls[0][1].named.seed, 18446744073709551615n);
  assert.equal(calls[1][1].named.session, resource);
});

test('matrix sequence 引用遍历保留 materialized Uint8Array bytes', async () => {
  const config = Object.freeze({ $ofslResource: 'config-1' });
  const bytes = Uint8Array.of(0x7b, 0x7d);
  const methods = new Map([
    ['create', { params: [], paramTypes: [], namedTypes: {} }],
    ['replace', {
      params: ['config', 'request'],
      paramTypes: [{ type: 'Config' }, { type: 'ConfigSourcesRequest' }],
      namedTypes: { Config: { kind: 'resource', lifecycle: { destroy: 'dispose' } } },
    }],
  ]);
  const vector = {
    id: 'binary-sequence',
    steps: [
      { id: 'create', method: 'create', input: { args: {} }, saveAs: 'config', expect: { value: config } },
      {
        id: 'replace',
        method: 'replace',
        input: { args: { config: { $ref: 'config' }, request: { sources: [{ name: 'source', data: bytes }] } } },
        expect: { null: true },
      },
    ],
  };

  await executeMatrixSequence(vector, {
    moduleName: 'typed_sequence_fixture',
    methodInfoFor: (method) => methods.get(method),
    invoke: async (method, input) => {
      if (method === 'create') return config;
      assert.ok(isTypedArgsInput(input));
      assert.equal(input.named.config, config);
      assert.equal(input.named.request.sources[0].data, bytes);
      assert.ok(input.named.request.sources[0].data instanceof Uint8Array);
      return null;
    },
  });
});

test('matrix sequence 将未知引用视为 runner 配置错误，不伪装成 OFSL 错误结果', async () => {
  const vector = {
    id: 'unknown-reference',
    steps: [{
      id: 'use',
      method: 'snapshotSession',
      input: { args: { session: { $ref: 'missing' } } },
      expect: { error: { code: -2, name: 'OFSN_ERR_INVALID_ARG' } },
    }],
  };
  const methodInfo = {
    params: ['session'],
    paramTypes: [{ type: 'Session' }],
    namedTypes: { Session: { kind: 'resource', lifecycle: { destroy: 'closeSession' } } },
  };
  await assert.rejects(
    () => executeMatrixSequence(vector, {
      moduleName: 'typed_sequence_fixture',
      methodInfoFor: () => methodInfo,
      invoke: async () => {
        throw new Error('adapter 不应被调用');
      },
    }),
    /未知 matrix sequence 引用 missing/,
  );
});

test('matrix sequence 仅将 adapter 调用抛出的结构化错误归一化为 OFSL 错误', async () => {
  const vector = {
    id: 'adapter-error',
    steps: [{
      id: 'call',
      method: 'readSession',
      input: { args: { value: { $ofslU64: '7' } } },
      expect: { error: { code: -4, name: 'OFSN_ERR_INVALID_ARG' } },
    }],
  };
  const methodInfo = {
    params: ['value'],
    paramTypes: [{ type: 'uint64' }],
    namedTypes: {},
  };
  await executeMatrixSequence(vector, {
    moduleName: 'typed_sequence_fixture',
    methodInfoFor: () => methodInfo,
    invoke: async () => {
      const error = new Error('adapter rejected value');
      error.code = -4;
      error.name = 'OFSN_ERR_INVALID_ARG';
      throw error;
    },
  });
});

function testContext(vectorId) {
  return { vectorId, adapter: 'unit', method: 'echo' };
}
