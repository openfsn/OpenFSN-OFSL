import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import ts from 'typescript';
import {
  OFSLError,
  OfslContext,
  OfslWasmModule,
  loadOfslWasm,
  createBrowserNetworkHttpModuleFactory,
} from '@openfsn/ofsl-runtime';
import { getBrowserNetworkAdapter } from '@openfsn/ofsl-runtime/browserNetworkPermissions';

const runtimeTypes = readFileSync(new URL('../../packages/ofsl-runtime/dist/index.d.ts', import.meta.url), 'utf8');
const OFSN_OK = 0;

function assertContextTypeHidesRawHandle() {
  const fixturePath = fileURLToPath(new URL('./contextHandleTypeCheck.ts', import.meta.url));
  const cases = [
    { name: '合法资源返回值', declaration: 'type ResourceResult = { readonly handle: OfslHandle; readonly companion: Uint8Array }; class OfslContext {}' },
    { name: '私有属性', declaration: 'class OfslContext { private readonly handle: OfslHandle; }' },
    { name: '受保护属性', declaration: 'class OfslContext { protected readonly handle: OfslHandle; }' },
    { name: '只读公开属性', declaration: 'class OfslContext { readonly handle: OfslHandle; }', rejects: true },
    { name: '可写公开属性', declaration: 'class OfslContext { handle: OfslHandle; }', rejects: true },
    { name: '公开 getter', declaration: 'class OfslContext { get handle(): OfslHandle; }', rejects: true },
    { name: '字面量公开属性', declaration: "class OfslContext { readonly ['handle']: OfslHandle; }", rejects: true },
    { name: '继承公开属性', declaration: 'class Parent { readonly handle: OfslHandle; } class OfslContext extends Parent {}', rejects: true },
    { name: '公开索引签名', declaration: 'class OfslContext { [name: string]: OfslHandle; }', rejects: true },
  ];
  const lines = [
    "import type { OfslContext } from '@openfsn/ofsl-runtime';",
    'type AssertHidden<T extends true> = T;',
    "type RuntimeContextCheck = AssertHidden<'handle' extends keyof OfslContext ? false : true>;",
  ];
  const caseNames = new Map([[2, '真实 OfslContext']]);
  const expected = [];
  for (const [index, fixture] of cases.entries()) {
    lines.push(`declare namespace Fixture${index} { type OfslHandle = number | bigint; ${fixture.declaration} }`);
    caseNames.set(lines.length, fixture.name);
    lines.push(`type Fixture${index}Check = AssertHidden<'handle' extends keyof Fixture${index}.OfslContext ? false : true>;`);
    if (fixture.rejects) expected.push({ caseName: fixture.name, code: 2344 });
  }
  const options = {
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
  };
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreateNewSourceFile) =>
    resolve(fileName) === fixturePath
      ? ts.createSourceFile(fileName, lines.join('\n'), languageVersion, true)
      : getSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile);
  const program = ts.createProgram([fixturePath], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  const actual = diagnostics.map((diagnostic) => ({
    caseName: diagnostic.file && resolve(diagnostic.file.fileName) === fixturePath
      ? caseNames.get(diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line) ?? diagnostic.file.fileName
      : diagnostic.file?.fileName ?? '全局诊断',
    code: diagnostic.code,
  }));
  assert.deepEqual(actual, expected, `Context 公开类型必须隐藏 raw handle；${ts.formatDiagnosticsWithColorAndContext(diagnostics, host)}`);
}

export function registerContextLifecycleTests({ makeMockInstance }) {
  test('context 生命周期固定所属实例并拒绝销毁后复用或跨实例传递', async () => {
    const wasm = await loadOfslWasm('mock', { instance: makeMockInstance(), noCache: true });
    const other = await loadOfslWasm('mock', { instance: makeMockInstance(), noCache: true });
    const auth = await wasm.createContext(['mock.permission']);
    assert.equal(auth instanceof OfslContext, true);
    assert.equal('handle' in auth, false, 'OfslContext 不得向调用者公开 raw handle');
    assert.equal(Object.getOwnPropertyDescriptor(OfslContext.prototype, 'handle'), undefined);
    assertContextTypeHidesRawHandle();
    await assert.rejects(() => other.callNoHandle('ofsn_mock_protected_void', [auth]), /cannot cross WASM instances/);
    await wasm.callNoHandle('ofsn_mock_protected_void', [auth]);
    assert.equal(typeof wasm.callNoHandleWithAuth, 'undefined');
    assert.equal(Object.getOwnPropertyNames(OfslWasmModule.prototype).some((name) => /WithAuth$/u.test(name)), false);
    assert.doesNotMatch(runtimeTypes, /\bcall[A-Za-z0-9_]*WithAuth\s*\(/u);
    assert.equal(await wasm.callNoHandle('ofsn_mock_nohandle_void'), undefined);
    await wasm.destroyHandle('ofsn_mock_destroy', 0x4567);
    await auth.destroy();
    await auth.destroy();

    assert.throws(() => new OfslContext(wasm, 0xdead), TypeError, '调用者不得伪造 context descriptor');
    await assert.rejects(() => wasm.createContext([1]), TypeError);
    await assert.rejects(() => wasm.createContext({ scope: 'mock.permission' }), TypeError);
    await assert.rejects(() => wasm.callNoHandle('ofsn_mock_protected_void', [{}]), TypeError);
    await assert.rejects(() => wasm.callNoHandle('ofsn_mock_protected_void', [auth]), /already destroyed/);
  });

  test('context destroy 固定可信入口并拒绝公开导出与 getExport 篡改', async () => {
    const instance = makeMockInstance({ heapKind: 'memory' });
    const trustedHandles = [];
    let replacementCalls = 0;
    const trustedDestroy = instance.exports.ofsn_context_destroy;
    instance.exports.ofsn_context_destroy = (handle) => {
      trustedHandles.push(handle);
      return trustedDestroy(handle);
    };

    const wasm = await loadOfslWasm('mock', { instance, noCache: true });
    const first = await wasm.createContext(['mock.permission']);
    const replacementDestroy = () => {
      replacementCalls += 1;
      return OFSN_OK;
    };
    wasm.instance.exports.ofsn_context_destroy = replacementDestroy;
    assert.equal(instance.contextTestState.isActive(0x3456), true);

    await Promise.all([first.destroy(), first.destroy()]);
    await first.destroy();
    assert.equal(instance.contextTestState.isActive(0x3456), false, '可信入口必须真实移除 context');
    assert.equal(instance.contextTestState.releaseCount(0x3456), 1, '并发和后续 destroy 只释放一次');
    assert.equal(instance.contextTestState.destroyCalls, 1);
    assert.equal(replacementCalls, 0, '公开 exports 替换函数不得被调用');
    assert.deepEqual(trustedHandles, [0x3456], '可信销毁入口须收到正确 handle 且重复 destroy 只释放一次');

    const second = await wasm.createContext(['mock.permission']);
    const getExport = wasm.getExport;
    wasm.getExport = function (name) {
      if (name === 'ofsn_context_destroy') return replacementDestroy;
      return getExport.call(this, name);
    };
    assert.equal(instance.contextTestState.isActive(0x3456), true);

    await Promise.all([second.destroy(), second.destroy()]);
    await second.destroy();
    assert.equal(instance.contextTestState.isActive(0x3456), false, 'getExport 篡改不得伪造成功释放');
    assert.equal(instance.contextTestState.releaseCount(0x3456), 2);
    assert.equal(instance.contextTestState.destroyCalls, 2);
    assert.equal(replacementCalls, 0, '公开 getExport 替换函数不得被调用');
    assert.deepEqual(trustedHandles, [0x3456, 0x3456], '每个 context 只调用可信销毁入口一次');
  });

  test('context destroy 失败保留句柄并可通过同一可信入口重试释放', async () => {
    const instance = makeMockInstance({ heapKind: 'memory', contextDestroyFailures: 1 });
    const trustedHandles = [];
    const trustedDestroy = instance.exports.ofsn_context_destroy;
    instance.exports.ofsn_context_destroy = (handle) => {
      trustedHandles.push(handle);
      return trustedDestroy(handle);
    };
    const wasm = await loadOfslWasm('mock', { instance, noCache: true });
    const context = await wasm.createContext(['mock.permission']);

    await assert.rejects(
      () => context.destroy(),
      (error) => error instanceof OFSLError && error.code === 5,
      '首次 destroy 必须保留真实错误状态',
    );
    assert.equal(instance.contextTestState.isActive(0x3456), true, '失败后 context 仍活跃');
    assert.equal(instance.contextTestState.releaseCount(0x3456), 0, '失败不得记录释放');
    assert.deepEqual(trustedHandles, [0x3456]);

    await Promise.all([context.destroy(), context.destroy()]);
    await context.destroy();
    assert.equal(instance.contextTestState.isActive(0x3456), false, '重试成功后 context 已移除');
    assert.equal(instance.contextTestState.releaseCount(0x3456), 1, '重试并发及后续 destroy 只释放一次');
    assert.equal(instance.contextTestState.destroyCalls, 2);
    assert.deepEqual(trustedHandles, [0x3456, 0x3456], '失败和重试都走同一可信入口');
  });

  test('browser context destroy 通过私有 adapter registry 销毁', async () => {
    const adapterDestroyHandles = [];
    let createdHandle;
    let publicShimCalls = 0;
    let adapter;
    let originalAdapterDestroy;
    const factory = createBrowserNetworkHttpModuleFactory();
    const moduleFactory = (options) => {
      const instance = factory(options);
      adapter = getBrowserNetworkAdapter(instance);
      const originalCreate = adapter.createContext;
      adapter.createContext = function (...args) {
        createdHandle = originalCreate.apply(this, args);
        return createdHandle;
      };
      originalAdapterDestroy = adapter.destroyContext;
      adapter.destroyContext = function (handle) {
        adapterDestroyHandles.push(handle);
        return originalAdapterDestroy.call(this, handle);
      };
      instance.exports.ofsn_context_destroy = () => {
        publicShimCalls += 1;
        return OFSN_OK;
      };
      return instance;
    };
    const wasm = await loadOfslWasm('network_http', { moduleFactory, noCache: true });
    const context = await wasm.createContext(['network.http.execute']);

    await Promise.all([context.destroy(), context.destroy()]);
    await context.destroy();

    assert.equal(adapterDestroyHandles.length, 1, '私有 adapter destroyContext 必须实际调用一次');
    assert.equal(adapterDestroyHandles[0], createdHandle, 'adapter 收到创建时分配的 context handle');
    assert.equal(publicShimCalls, 0, '公开 WASM shim 不得承担 adapter context 销毁');
    assert.throws(
      () => originalAdapterDestroy.call(adapter, createdHandle),
      /权限上下文已释放/u,
      '私有 adapter 的真实上下文状态已删除',
    );
  });
}
