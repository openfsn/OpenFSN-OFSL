import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderCAbiGluePlans } from '../../scripts/generator/lib/c-abi-glue-sharding.mjs';
import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { renderV2TsSdkOwnerPlans } from '../../scripts/generator/lib/ts-sdk-sharding.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { repoRoot } from './deferredCallbackFixtures.mjs';

function renderCppSdkAll(context, failures) {
  return renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: `dist/cpp_sdk/${context.moduleName}/${context.sdkSurface}.hpp`,
    outputPath: resolve(repoRoot, 'temp', 'deferred-cb-gen', context.moduleName, `${context.sdkSurface}.hpp`),
  }, context, failures).map((plan) => plan.text).join('\n');
}

test('Generator 必须生成通用 deferred request/complete 与 CallbackScope 双轨投影', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: deferredFixtureIdl(),
    requestedModuleName: 'deferred_fixture',
    sdkSurface: 'DeferredFixture',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  const tsOwner = renderTemplate(
    'generator/templates/ts_sdk/sdk-owner.ejs',
    { ...context, tsSdkOwnerPart: context.tsSdkOwnerParts[0] },
    failures,
  );
  const cppSdkText = renderCppSdkAll(context, failures);

  assert.deepEqual(failures, []);
  assert.equal(context.functions[0].isDeferredOperation, true);
  assert.equal(context.deferredOperationModels.length, 1);
  const owner = context.cppSdkDeclarationModels.find((entry) => entry.owner === 'deferred_fixture.DeferredFixture');
  assert.deepEqual(owner.functions.map((fn) => fn.method), ['resolve'],
    '未声明 asyncPublicMethod 的普通 deferred operation 不得增加 SDK 方法');
  const model = context.deferredOperationModels[0];
  assert.deepEqual(model.callbackScope, { kind: 'scoped', causalToken: true });
  assert.equal(model.symbols.start, 'ofsn_deferred_fixture_resolve_operation_start');
  assert.equal(model.symbols.requestTake, 'ofsn_deferred_fixture_resolve_operation_request_take');
  assert.equal(model.symbols.complete, 'ofsn_deferred_fixture_resolve_operation_complete');
  assert.match(header, /ofsn_status_t\s+ofsn_deferred_fixture_resolve_operation_request_take\s*\(/u);
  assert.match(header, /ofsn_status_t\s+ofsn_deferred_fixture_resolve_operation_complete\s*\(/u);
  assert.match(glue, /ofsn_deferred_fixture_resolve_operation_request_take/u);
  assert.match(glue, /ofsn_deferred_fixture_resolve_operation_complete/u);
  assert.match(tsOwner, /class CallbackScope/u);
  assert.match(tsOwner, /ofsn_deferred_fixture_resolve_operation_complete/u);
  assert.match(cppSdkText, /using ::openfsn::CallbackScope;/u);
  assert.match(cppSdkText, /ofsn_deferred_fixture_resolve_operation_complete/u);
});

test('显式 asyncPublicMethod 同时生成 canonical C ABI 与 deferred SDK 路由', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: deferredFixtureIdl({ asyncPublicMethod: 'resolveAsync' }),
    requestedModuleName: 'deferred_fixture',
    sdkSurface: 'DeferredFixture',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  const tsOwner = renderTemplate(
    'generator/templates/ts_sdk/sdk-owner.ejs',
    { ...context, tsSdkOwnerPart: context.tsSdkOwnerParts[0] },
    failures,
  );
  const cppHeader = renderCppSdkAll(context, failures);
  const fallbackContext = { ...context };
  delete fallbackContext.syncFunctions;
  const fallbackFailures = [];
  const fallbackHeader = renderTemplate('generator/templates/c_api/header.ejs', fallbackContext, fallbackFailures);
  const owner = context.cppSdkDeclarationModels.find((entry) => entry.owner === 'deferred_fixture.DeferredFixture');
  const syncProjection = owner.functions.find((fn) => fn.method === 'resolve');
  const asyncProjection = owner.functions.find((fn) => fn.method === 'resolveAsync');
  const operationModel = context.deferredOperationModels[0];
  const operationSymbols = Object.values(operationModel.symbols).sort();
  const headerOperationSymbols = [...header.matchAll(/\b(ofsn_deferred_fixture_resolve_operation_(?:start|request_take|complete|poll|take|cancel|destroy))\s*\(/gu)]
    .map((match) => match[1]);

  assert.deepEqual(failures, []);
  assert.deepEqual(fallbackFailures, []);
  assert.deepEqual(context.functions.map((fn) => fn.cAbi.cName), ['ofsn_deferred_fixture_resolve']);
  assert.equal(context.syncFunctions.length, 1);
  assert.equal((header.match(/ofsn_status_t\s+ofsn_deferred_fixture_resolve\s*\(/gu) ?? []).length, 1);
  assert.equal((fallbackHeader.match(/ofsn_status_t\s+ofsn_deferred_fixture_resolve\s*\(/gu) ?? []).length, 1,
    '模板默认 syncFunctions 必须保留 canonical base cSymbol');
  assert.deepEqual([...headerOperationSymbols].sort(), operationSymbols,
    '双投影必须保留恰好一套完整 deferred operation C ABI');
  for (const symbol of operationSymbols) {
    assert.equal(headerOperationSymbols.filter((entry) => entry === symbol).length, 1,
      `operation C ABI symbol ${symbol} 在 header 中必须恰好声明一次`);
  }
  assert.deepEqual(context.nativeExportSurface.moduleSymbols.slice().sort(), [
    'ofsn_deferred_fixture_resolve',
    ...operationSymbols,
  ].sort(), 'Native export exact-set 必须含唯一业务 cSymbol 与完整 operation symbols');
  assert.match(glue, /ofsn_status_t\s+ofsn_deferred_fixture_resolve\s*\(/u);
  assert.deepEqual(owner.functions.map((fn) => fn.method).sort(), ['resolve', 'resolveAsync']);
  assert.match(syncProjection.sdk.v2WasmBody, /callNoHandle\('ofsn_deferred_fixture_resolve'/u);
  assert.doesNotMatch(syncProjection.sdk.v2WasmBody, /runDeferred/u);
  assert.match(asyncProjection.sdk.v2WasmBody, /runDeferred/u);
  assert.match(asyncProjection.sdk.v2WasmBody, /ofsn_deferred_fixture_resolve_operation_start/u);
  assert.match(syncProjection.sdk.cppBody, /ofsn_deferred_fixture_resolve\(/u);
  assert.doesNotMatch(syncProjection.sdk.cppBody, /operation_start/u);
  assert.match(asyncProjection.sdk.cppBody, /ofsn_deferred_fixture_resolve_operation_start/u);
  assert.match(tsOwner, /async resolve\(/u);
  assert.match(tsOwner, /async resolveAsync\(/u);
  assert.match(tsOwner,
    /async resolveAsync\(value: string\): Promise<string> \{\s+return this\.__ofslDeferredScope_ofsn_deferred_fixture_resolve\(null, value\);/u,
    '普通 generated async 方法必须保留原签名并通过零 scope 进入共享内部实现');
  assert.match(tsOwner,
    /private static async __ofslDeferredScope_ofsn_deferred_fixture_resolve\(__ofslCallbackScope: \(OfslDeferredRequestTakeResult\['scope'\] & \{ readonly wasm: OfslWasmModule \}\) \| null, value: string\): Promise<string>/u,
    'scope-bearing helper 必须是 owner 内部生成入口，不进入普通公开方法签名');
  assert.match(tsOwner,
    /inputs:\s*\[__ofslCallbackScope\?\.ownerToken \?\? 0n,\s*__ofslCallbackScope\?\.generation \?\? 0n,\s*__ofslCallbackScope\?\.requestToken \?\? 0n,\s*__ofslCallbackScope\?\.causalToken \?\? 0n/u,
    'generated callback invoker must forward all four scope tokens through the shared SDK method body');
  assert.match(tsOwner,
    /invoke:\s*Object\.freeze\(\{\s*resolveAsync:\s*\(\.\.\.args: \[value: string\]\) => this\.__ofslDeferredScope_ofsn_deferred_fixture_resolve\(\{ \.\.\.requestScope, wasm \}, \.\.\.args\)/u,
    'generated dispatcher adapter must bind the scoped invoker to its originating WASM facade');
  assert.match(tsOwner, /const wasm = __ofslCallbackScope\?\.wasm \?\? await loadOfslWasm/u,
    '静态 scoped helper 必须使用来源实例，普通调用才解析当前加载配置');
  assert.match(tsOwner,
    /export function bindDeferredFixtureDeferredDispatcher\(handler: __OfslDeferredFixtureDeferredCallbackHandler\): OfslDeferredDispatcher/u,
    'owner module must provide a typed generic dispatcher adapter');
  assert.match(tsOwner,
    /static bindDeferredDispatcher\(handler: __OfslDeferredFixtureDeferredCallbackHandler\): OfslDeferredDispatcher/u,
    'generated owner class must expose the adapter through the package entry');
  assert.match(tsOwner,
    /export namespace DeferredFixture\s*\{\s+export type DeferredCallbackScope = __OfslDeferredFixtureDeferredCallbackScope;\s+export type DeferredDispatcherHandler = __OfslDeferredFixtureDeferredCallbackHandler;/u,
    'callback scope and handler types must be reachable through the package entry owner symbol');
  assert.doesNotMatch(tsOwner, /async resolveAsync\([^)]*scope\?/u,
    'ordinary async method signature must not accept CallbackScope');
  assert.doesNotMatch(tsOwner, /async resolve\([^)]*scope\?/u,
    'ordinary sync projection must not acquire CallbackScope');
  assert.match(cppHeader, /resolveAsync\(/u);

  const plan = {
    templatePath: 'generator/templates/cpp_core/c_api_glue.ejs',
    relativeOutputPath: 'dist/cpp/deferred_fixture/deferred_fixture_c_api.cpp',
    outputPath: 'C:/fixture/dist/cpp/deferred_fixture/deferred_fixture_c_api.cpp',
  };
  const operationSections = Array.from({ length: 4 }, (_, index) => ({
    name: `large${index}`,
    text: `// module-support-${index}\n${'x'.repeat(12_000)}`,
  }));
  const shardingFailures = [];
  const sharded = renderCAbiGluePlans(plan, {
    ...context,
    operationGlueSections: operationSections,
    operationGlue: operationSections.map((section) => section.text).join('\n\n'),
  }, shardingFailures);
  assert.deepEqual(shardingFailures, []);
  assert.ok(sharded.length > 1, '大型 module support 必须触发 C ABI glue 分片');
  assert.ok(sharded.some((part) => part.relativeOutputPath !== plan.relativeOutputPath
    && /ofsn_status_t\s+ofsn_deferred_fixture_resolve\s*\(/u.test(part.text)),
  '分片路径必须包含同一 canonical cSymbol 的 direct base glue');
});

test('多方法 deferred callback scope 按 operation 精确收窄 invoke', () => {
  const failures = [];
  const idl = deferredFixtureIdl({ asyncPublicMethod: 'resolveAsync' });
  idl.services.DeferredFixture.functions.translate = {
    ...idl.services.DeferredFixture.functions.resolve,
    publicVerb: 'convert',
    cSymbol: 'ofsn_deferred_fixture_convert',
    publicMethod: 'translate',
    asyncPublicMethod: 'translateAsync',
    generatedCoreAnchor: 'ofsl::deferred_fixture::translate',
  };
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'deferred_fixture',
    sdkSurface: 'DeferredFixture',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  const tsOwner = renderTemplate(
    'generator/templates/ts_sdk/sdk-owner.ejs',
    { ...context, tsSdkOwnerPart: context.tsSdkOwnerParts[0] },
    failures,
  );
  const scopeType = tsOwner.match(
    /export type __OfslDeferredFixtureDeferredCallbackScope = ([\s\S]*?);\r?\nexport type __OfslDeferredFixtureDeferredCallbackHandler/u,
  )?.[1];

  assert.deepEqual(failures, []);
  assert.ok(scopeType, 'generated dispatcher scope type must be exported');
  const operationArms = scopeType.split(/\r?\n\s*\|\s*/u);
  assert.equal(operationArms.length, 2, 'each generated deferred operation must have its own scope arm');
  for (const [method, unavailableMethod] of [
    ['resolveAsync', 'translateAsync'],
    ['translateAsync', 'resolveAsync'],
  ]) {
    const arm = operationArms.find((candidate) => candidate.includes(`readonly operation: "${method}";`));
    assert.ok(arm, `operation ${method} must have a discriminated callback scope`);
    assert.match(arm, new RegExp(`readonly invoke: Readonly<\\{\\s*${method}\\(`, 'u'));
    assert.doesNotMatch(arm, new RegExp(`${unavailableMethod}\\(`, 'u'));
  }
});

test('deferred dispatcher marker 在真实 owner 分片中共享并通过 TypeScript 编译', () => {
  const failures = [];
  const idl = deferredFixtureIdl({ asyncPublicMethod: 'resolveAsync' });
  idl.services.DeferredFixture.functions.translate = {
    ...idl.services.DeferredFixture.functions.resolve,
    publicVerb: 'convert',
    cSymbol: 'ofsn_deferred_fixture_convert',
    publicMethod: 'translate',
    asyncPublicMethod: 'translateAsync',
    generatedCoreAnchor: 'ofsl::deferred_fixture::translate',
  };
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'deferred_fixture',
    sdkSurface: 'DeferredFixture',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  const ownerPart = context.tsSdkOwnerParts[0];
  const outputRoot = resolve(repoRoot, 'temp', 'deferred-callback-owner-sharding');
  const ownerPlan = {
    templatePath: 'generator/templates/ts_sdk/sdk-owner.ejs',
    relativeOutputPath: 'owners/DeferredFixture.ts',
    outputPath: resolve(outputRoot, 'owners', 'DeferredFixture.ts'),
    moduleName: 'deferred_fixture',
    isV2: true,
    deliveryProfile: 'test_fixture',
    templateContext: {
      tsSdkOwnerPart: {
        ...ownerPart,
        canonicalJsonModuleSpecifier: './_internal/CanonicalJsonTypes.js',
        functions: ownerPart.functions.map((fn) => ({
          ...fn,
          sdk: {
            ...fn.sdk,
            v2WasmScopedBody: `${fn.sdk.v2WasmScopedBody}\n    // ${'x'.repeat(15_000)}`,
          },
        })),
      },
    },
  };
  const ownerPlans = renderV2TsSdkOwnerPlans(ownerPlan, context, failures);
  const barrel = ownerPlans.find((plan) => plan.relativeOutputPath === ownerPlan.relativeOutputPath);
  const parts = ownerPlans.filter((plan) => plan.templateContext?.tsSdkOwnerPart?.shardMode === 'part');
  const canonicalJsonTypes = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context,
    tsSdkOwnerPart: {
      shardMode: 'canonical',
      canonicalJsonTypesLiteral: context.canonicalJsonTypesLiteral,
    },
  }, failures);

  assert.deepEqual(failures, []);
  assert.ok(barrel, '分片 owner 必须生成公开 barrel');
  assert.ok(parts.length >= 2, '两个 deferred 方法必须分配到多个 owner part');
  assert.match(barrel.text, /bindDeferredFixtureDeferredDispatcher/u,
    '公开 barrel 必须把同一个生成 binder 连接到首个 part');
  assert.match(parts[0].text, /export const __ofslDeferredFixtureDeferredDispatchers = new WeakSet/u,
    '首个 part 必须创建共享 binder marker');
  assert.match(parts[1].text, /import \{ __ofslDeferredFixtureDeferredDispatchers \} from/u,
    '后续 part 必须导入首个 part 的同一 marker');
  assert.doesNotMatch(barrel.text, /__ofslIsDeferredFixtureDeferredDispatcher|__ofslDeferredFixtureDeferredDispatchers/u,
    'barrel 不得引用 part 私有的 marker 实现');

  const sourceFiles = [
    ...ownerPlans.map((plan) => ({ fileName: plan.outputPath, text: plan.text })),
    {
      fileName: resolve(outputRoot, 'owners', '_internal', 'CanonicalJsonTypes.ts'),
      text: canonicalJsonTypes,
    },
    {
      fileName: resolve(outputRoot, 'DeferredFixtureConsumer.ts'),
      text: `import { DeferredFixture } from './owners/DeferredFixture.js';
const handler: DeferredFixture.DeferredDispatcherHandler = async (_requestBytes, scope) => {
  if (scope.operation === 'resolveAsync') await scope.invoke.resolveAsync('resolve');
  else await scope.invoke.translateAsync('translate');
  return new Uint8Array();
};
DeferredFixture.bindDeferredDispatcher(handler);
`,
    },
  ];
  assert.deepEqual(compileGeneratedTypeScript(sourceFiles), [], '实际分片 owner、barrel 与 marker 必须通过 TypeScript 编译');
});

test('asyncPublicMethod 的非法形态、非 deferred 使用和 owner 重名必须 fail-fast', () => {
  for (const { idl, expected } of [
    {
      idl: deferredFixtureIdl({ asyncPublicMethod: 'resolve-async' }),
      expected: /asyncPublicMethod/u,
    },
    {
      idl: deferredFixtureIdl({ asyncPublicMethod: 'resolveAsync', deferred: false }),
      expected: /asyncPublicMethod requires async=true and deferred=true/u,
    },
    {
      idl: deferredFixtureIdl({ asyncPublicMethod: 'resolve' }),
      expected: /asyncPublicMethod must differ from publicMethod|duplicates/u,
    },
    {
      idl: duplicateOwnerMethodFixtureIdl(),
      expected: /publicMethod projection deferred_fixture\.DeferredFixture\.resolve duplicates services\.DeferredFixture\.functions\.resolve/u,
    },
  ]) {
    const failures = [];
    buildEmitContext({
      idl,
      requestedModuleName: 'deferred_fixture',
      sdkSurface: 'DeferredFixture',
      sdkTargetIds: ['ts', 'cpp_sdk'],
      deliveryProfile: 'test_fixture',
      coreBinding: 'generated_core_anchor',
    }, failures);
    assert.match(failures.join('\n'), expected);
  }
});

function deferredFixtureIdl({ asyncPublicMethod = null, deferred = true } = {}) {
  const fn = {
    params: [{ name: 'value', type: { type: 'string', ownership: 'borrow' } }],
    returns: { type: 'string', ownership: 'caller' },
    errors: [],
    action: 'add',
    exposure: 'portable_api',
    publicOwner: 'deferred_fixture.DeferredFixture',
    publicSubject: 'deferred_fixture',
    publicVerb: 'resolve',
    cSymbol: 'ofsn_deferred_fixture_resolve',
    publicMethod: 'resolve',
    attributes: { async: true, deferred, requires: [], thread_safe: true },
    generatedCoreAnchor: 'ofsl::deferred_fixture::resolve',
  };
  if (asyncPublicMethod !== null) fn.asyncPublicMethod = asyncPublicMethod;
  return {
    idlVersion: '2.0.0',
    module: 'deferred_fixture',
    namespace: 'ofsl.deferred_fixture',
    types: {},
    errors: { values: [] },
    services: {
      DeferredFixture: {
        lifecycle: { create: true, destroy: true },
        functions: { resolve: fn },
      },
    },
    encoding: { composite: 'utf8_json' },
  };
}

function duplicateOwnerMethodFixtureIdl() {
  const idl = deferredFixtureIdl();
  idl.services.DeferredFixture.functions.translate = {
    ...idl.services.DeferredFixture.functions.resolve,
    publicVerb: 'translate',
    cSymbol: 'ofsn_deferred_fixture_translate',
    generatedCoreAnchor: 'ofsl::deferred_fixture::translate',
  };
  return idl;
}

function compileGeneratedTypeScript(sourceFiles) {
  const generated = new Map(sourceFiles.map(({ fileName, text }) => [resolve(fileName).toLowerCase(), text]));
  const generatedDirectories = new Set();
  for (const fileName of generated.keys()) {
    let directory = resolve(fileName, '..');
    while (!generatedDirectories.has(directory.toLowerCase())) {
      generatedDirectories.add(directory.toLowerCase());
      const parent = resolve(directory, '..');
      if (parent === directory) break;
      directory = parent;
    }
  }
  const options = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    baseUrl: repoRoot,
    paths: { '@openfsn/ofsl-runtime': ['packages/ofsl-runtime/dist/index.d.ts'] },
  };
  const host = ts.createCompilerHost(options);
  const originalFileExists = host.fileExists.bind(host);
  const originalDirectoryExists = host.directoryExists.bind(host);
  const originalReadFile = host.readFile.bind(host);
  const originalGetSourceFile = host.getSourceFile.bind(host);
  const getGenerated = (fileName) => generated.get(resolve(fileName).toLowerCase());
  host.fileExists = (fileName) => getGenerated(fileName) !== undefined || originalFileExists(fileName);
  host.directoryExists = (directoryName) => generatedDirectories.has(resolve(directoryName).toLowerCase())
    || originalDirectoryExists(directoryName);
  host.readFile = (fileName) => getGenerated(fileName) ?? originalReadFile(fileName);
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreateNewSourceFile) => {
    const source = getGenerated(fileName);
    return source === undefined
      ? originalGetSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile)
      : ts.createSourceFile(fileName, source, languageVersion, true);
  };
  const program = ts.createProgram({ rootNames: [...sourceFiles.map(({ fileName }) => fileName)], options, host });
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    return diagnostic.file && diagnostic.start !== undefined
      ? `${diagnostic.file.fileName}:${diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1} ${message}`
      : message;
  });
}
