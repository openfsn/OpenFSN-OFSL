// @aiep ofsl-cross-module-plan-0006-canonical-context-c-abi-cutover#feature/automated-red
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildNativeExportSurface, parseNativeExportDefinition } from '../../scripts/generator/lib/emit-context-native-exports.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const registry = readJson('ofsl/registry/modules.json');
const stagedSdkModulesRoot = resolveOptionalStagedSdkModulesRoot();
const runtimeSymbols = new Set(buildNativeExportSurface({ moduleName: 'runtime_filter', isFoundation: false }).symbols);

const CANONICAL_CONTEXT_CONTRACTS = Object.freeze({
  storage: Object.freeze({
    service: 'Storage',
    functions: Object.freeze({
      create: Object.freeze({ cSymbol: 'ofsn_storage_create', requires: ['storage.init'] }),
      set: Object.freeze({ cSymbol: 'ofsn_storage_set', requires: ['storage.secure_set'] }),
      get: Object.freeze({ cSymbol: 'ofsn_storage_get', requires: ['storage.secure_get'] }),
      remove: Object.freeze({ cSymbol: 'ofsn_storage_remove', requires: ['storage.secure_remove'] }),
      clear: Object.freeze({ cSymbol: 'ofsn_storage_clear', requires: ['storage.secure_clear'] }),
      dispose: Object.freeze({ cSymbol: 'ofsn_storage_destroy', requires: [] }),
    }),
  }),
  language: Object.freeze({
    service: 'Language',
    functions: Object.freeze({
      create: Object.freeze({ cSymbol: 'ofsn_language_create', requires: [] }),
      configure: Object.freeze({ cSymbol: 'ofsn_language_configure', requires: [] }),
      trans: Object.freeze({ cSymbol: 'ofsn_language_trans', requires: [] }),
      destroy: Object.freeze({ cSymbol: 'ofsn_language_destroy', requires: [] }),
    }),
  }),
});

const v2Contracts = Object.entries(registry.modules).flatMap(([moduleName, metadata]) => {
  if (!metadata.idl) return [];
  const idl = readJson(metadata.idl);
  if (!String(idl.idlVersion ?? '').startsWith('2.')) return [];
  const functions = Object.entries(idl.services ?? {}).flatMap(([serviceName, service]) =>
    Object.entries(service.functions ?? {}).map(([name, definition]) => ({
      moduleName,
      serviceName,
      name,
      ...definition,
      idl,
    })));
  const publicFunctions = functions.filter((fn) => fn.action !== 'delete' && typeof fn.cSymbol === 'string' && fn.cSymbol.length > 0);
  if (publicFunctions.length === 0) return [];
  return [{ moduleName, metadata, idl, functions, publicFunctions }];
});

const scanModuleNames = [...new Set(v2Contracts.map((contract) => contract.moduleName))];
const emitContexts = new Map();

test('RFC-0024 单个 canonical trans C symbol 必须投影同步与异步两个 SDK 入口', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: languageDeferredTransFixtureIdl(),
    requestedModuleName: 'language',
    sdkSurface: 'Language',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  const owner = context.publicOwnerModels.find((entry) => entry.owner === 'language.Language');

  assert.deepEqual(failures, []);
  assert.equal(context.deferredOperationModels.length, 1);
  assert.deepEqual(context.functions.map((fn) => fn.cAbi.cName), ['ofsn_language_trans']);
  assert.deepEqual(owner.functions.map((fn) => fn.method).sort(), ['trans', 'transAsync']);
});

test('live registry 与正式 IDL 覆盖 canonical lowering 等价类', () => {
  const allFunctions = v2Contracts.flatMap((contract) => contract.functions
    .filter((fn) => fn.action !== 'delete' && fn.cSymbol));
  const pureFunction = allFunctions.find((fn) => requires(fn).length === 0 && !hasResourceParam(fn));
  const staticAuthFunction = allFunctions.find((fn) => requires(fn).length > 0 && !hasResourceParam(fn));
  assert.ok(pureFunction, 'V2 合同必须覆盖 requires 为空的无 context 函数');
  assert.ok(staticAuthFunction, 'V2 合同必须覆盖 requires 非空的静态 auth 函数');

  const resourceTriples = findResourceTriples(v2Contracts);
  assert.ok(resourceTriples.length > 0,
    'V2 合同必须覆盖同一资源的 create、operation、destroy 生命周期');

  const bufferFunction = allFunctions.find((fn) => isBytesType(fn.returns) && fn.attributes?.async !== true);
  assert.ok(bufferFunction, 'V2 合同必须覆盖同步 bytes 输出的 buffer probe/retry 函数');

  const asyncFunction = allFunctions.find((fn) => fn.attributes?.async === true);
  assert.ok(asyncFunction, 'V2 合同必须覆盖 async operation');
});

test('Storage V2 与 Language RFC-0024 在 DSL、IR、IDL 中只有 canonical 合同', () => {
  for (const [moduleName, contract] of Object.entries(CANONICAL_CONTEXT_CONTRACTS)) {
    const metadata = registry.modules[moduleName];
    assert.ok(metadata?.idl, `${moduleName} 必须由 live registry 指向正式 IDL`);
    const artifacts = [
      ['DSL', parseDslContract(readText(`ofsl/dsl/modules/${moduleName}/${moduleName}.ofsl.ts`), contract.service)],
      ['IR', readJson(`ofsl/ir/${moduleName}/${moduleName}.ir.json`).services?.[contract.service]?.functions],
      ['IDL', readJson(metadata.idl).services?.[contract.service]?.functions],
    ];
    const expectedNames = Object.keys(contract.functions).sort();

    for (const [artifactName, functions] of artifacts) {
      assert.ok(functions && typeof functions === 'object', `${moduleName} ${artifactName} 必须包含正式 ${contract.service} 合同`);
      const actualNames = artifactName === 'DSL'
        ? functions.map((fn) => fn.name).sort()
        : Object.keys(functions).sort();
      assert.deepEqual(actualNames, expectedNames,
        `${moduleName} ${artifactName} 操作集合必须精确匹配已授权 V2 合同，不得保留旧 init/secure* 操作`);

      for (const [name, expected] of Object.entries(contract.functions)) {
        const definition = artifactName === 'DSL'
          ? functions.find((fn) => fn.name === name)
          : functions[name];
        assert.equal(definition.cSymbol, expected.cSymbol,
          `${moduleName}.${name} 必须只有 IDL 指定的 canonical cSymbol`);
        assert.deepEqual(requires(definition), expected.requires,
          `${moduleName}.${name} requires 必须与已授权合同一致`);
      }

      const symbols = Object.values(contract.functions).map((entry) => entry.cSymbol);
      assert.equal(new Set(symbols).size, symbols.length,
        `${moduleName} 每个逻辑操作必须有唯一 canonical cSymbol`);
    }
  }
});

function languageDeferredTransFixtureIdl({
  functionName = 'trans',
  publicMethod = 'trans',
  asyncPublicMethod = 'transAsync',
  publicVerb = 'trans',
  cSymbol = 'ofsn_language_trans',
  deferred = true,
} = {}) {
  return {
    idlVersion: '2.0.0',
    module: 'language',
    namespace: 'ofsl.language',
    types: {},
    errors: { values: [] },
    services: {
      Language: {
        lifecycle: { create: false, destroy: false },
        functions: {
          [functionName]: {
            params: [{ name: 'payload', type: { type: 'bytes', ownership: 'borrow' } }],
            returns: { type: 'bytes', ownership: 'caller' },
            errors: [],
            action: 'add',
            exposure: 'portable_api',
            publicOwner: 'language.Language',
            publicSubject: 'language',
            publicVerb,
            cSymbol,
            publicMethod,
            asyncPublicMethod,
            attributes: { async: true, deferred, requires: [], thread_safe: true },
            generatedCoreAnchor: `ofsl::language::${functionName}`,
          },
        },
      },
    },
    encoding: { composite: 'utf8_json' },
  };
}

test('canonical C header 签名由同一 cSymbol 与 attributes.requires 决定', () => {
  for (const contract of v2Contracts) {
    const symbols = contract.publicFunctions.map((fn) => fn.cSymbol);
    assert.equal(new Set(symbols).size, symbols.length,
      `${contract.moduleName} V2 IDL 的公开 cSymbol 必须唯一`);

    const headerPath = `cpp/c_api/ofsn_${contract.moduleName}.h`;
    const header = readText(headerPath);
    const declarations = parseHeaderDeclarations(header);
    for (const fn of contract.publicFunctions) {
      const matches = declarations.filter((declaration) => declaration.symbol === fn.cSymbol);
      assert.equal(matches.length, 1,
        `${contract.moduleName}.${fn.name} 必须恰有一个 ${fn.cSymbol} 声明`);
      const params = splitParameters(matches[0].params);
      const contextIndex = 0;
      if (requires(fn).length > 0) {
        assert.match(params[contextIndex] ?? '', /^const\s+ofsn_context_t\s*\*\s*context$/u,
          `${contract.moduleName}.${fn.name} 的 context 必须位于绝对参数 0`);
      } else {
        assert.equal(params.some((param) => /ofsn_context_t/u.test(param)), false,
          `${contract.moduleName}.${fn.name} 的空 requires 签名不得接收 context`);
      }
    }
  }
});

test('C ABI headers 与 IDL canonical cSymbol 和 deferred mechanical family exact-set 一致', () => {
  for (const contract of v2Contracts) {
    const { moduleName } = contract;
    const expectedSymbols = expectedNativeModuleSymbols(contract);
    const headerPaths = [
      `cpp/c_api/ofsn_${moduleName}.h`,
      stagedSdkPath(moduleName, 'c', 'include', `ofsn_${moduleName}.h`),
      stagedSdkPath(moduleName, 'cpp', 'include', `ofsn_${moduleName}.h`),
    ].filter(existsSync);
    assert.ok(headerPaths.length > 0, `${moduleName} 必须有受管 C header`);
    for (const headerPath of headerPaths) {
      const actual = parseHeaderDeclarations(readText(headerPath)).map((declaration) => declaration.symbol).sort();
      assert.deepEqual(actual, expectedSymbols,
        `${headerPath} 的声明集合必须精确等于 IDL canonical cSymbol 与 RFC-0024 deferred mechanical family`);
    }
  }
});

test('C ABI definitions 与 IDL canonical cSymbol 和 deferred mechanical family exact-set 一致', () => {
  for (const contract of v2Contracts) {
    const { moduleName } = contract;
    const expectedSymbols = expectedNativeModuleSymbols(contract);
    const moduleFiles = textFiles(`dist/cpp/${moduleName}`);
    const definitions = moduleFiles.flatMap(({ text }) => parseCDefinitions(text)).sort();
    assert.deepEqual(definitions, expectedSymbols,
      `dist/cpp/${moduleName} 的 C ABI 实现必须精确等于 IDL canonical cSymbol 与 RFC-0024 deferred mechanical family`);
  }
});

test('Native exports 与 IDL canonical cSymbol 和 deferred mechanical family exact-set 一致', () => {
  for (const contract of v2Contracts) {
    const { moduleName } = contract;
    const expectedSymbols = expectedNativeModuleSymbols(contract);
    const defPath = `dist/cpp/${moduleName}/ofsn_${moduleName}.def`;
    assert.deepEqual(moduleSymbols(parseNativeExportDefinition(readText(defPath), defPath)).sort(), expectedSymbols,
      `${defPath} 的 Native exports 必须精确等于 IDL canonical cSymbol 与 RFC-0024 deferred mechanical family`);
  }
});

test('WASM exports 与 IDL canonical cSymbol 和 deferred mechanical family exact-set 一致', () => {
  for (const contract of v2Contracts) {
    const { moduleName } = contract;
    const expectedSymbols = expectedNativeModuleSymbols(contract);
    const wasmExportsPaths = [
      resolveOfslLayoutPath(outputLayout, `dist/wasm/${moduleName}/exports.cmake`),
      stagedSdkPath(moduleName, 'wasm', 'exports.cmake'),
    ].filter((path) => path && existsSync(path));
    assert.ok(wasmExportsPaths.length > 0,
      `${moduleName} 必须有 current dist/wasm exports`);
    for (const wasmExportsPath of wasmExportsPaths) {
      assert.deepEqual(moduleSymbols(parseWasmExports(readFileSync(wasmExportsPath, 'utf8'))), expectedSymbols,
        `${wasmExportsPath} 的 WASM exports 必须精确等于 IDL canonical cSymbol 与 RFC-0024 deferred mechanical family`);
    }
  }
});

test('canonical adapter 委托实现精确匹配 IDL canonical cSymbol 与 deferred mechanical family', () => {
  for (const contract of v2Contracts) {
    const { moduleName } = contract;
    const expectedSymbols = expectedNativeModuleSymbols(contract);
    const adapterPath = `dist/cpp/${moduleName}/${moduleName}_canonical_adapter.cpp`;
    const adapter = readText(adapterPath);
    const apiIncludes = [...adapter.matchAll(/^\s*#include\s+"([^"]+_c_api\.cpp)"\s*$/gmu)]
      .map((match) => match[1]);
    assert.deepEqual(apiIncludes, [`${moduleName}_c_api.cpp`],
      `${adapterPath} 必须只委托给唯一 C API 实现单元`);
    const adapterDefinitions = parseCAbiDefinitionsWithParts(moduleName);
    assert.deepEqual(adapterDefinitions, expectedSymbols,
      `${adapterPath} 委托后的 ABI 实现必须精确等于 IDL canonical cSymbol 与 RFC-0024 deferred mechanical family`);
  }
});

test('C++ SDK call target 与 IDL canonical cSymbol 和 deferred mechanical family exact-set 一致', () => {
  for (const contract of v2Contracts) {
    const { moduleName } = contract;
    const sdkExpected = expectedPublicSdkSymbols(contract);
    const cppFiles = [
      ...textFiles(`dist/cpp_sdk/${moduleName}`),
      ...textFilesAt(stagedSdkPath(moduleName, 'cpp', 'include')),
    ].filter((entry) => entry.path.endsWith('.hpp') || entry.path.endsWith('.inl'));
    assert.ok(cppFiles.length > 0, `${moduleName} 必须有 C++ SDK Header-Only 头文件`);
    assert.deepEqual(cppSdkTargets(cppFiles).sort(), sdkExpected,
      `${moduleName} C++ SDK call target 必须精确等于公开 canonical cSymbol 与其 deferred mechanical family`);
  }
});

test('deferred Language C++ 同步入口调用 canonical symbol，异步入口调用 operation family', () => {
  const contract = v2Contracts.find((candidate) => candidate.moduleName === 'language');
  assert.ok(contract, 'live registry 必须包含 Language V2 合同');
  const owner = emitContextFor(contract).publicOwnerModels.find((candidate) => candidate.owner === 'language.Language');
  const syncProjection = owner?.functions.find((fn) => fn.method === 'trans');
  const asyncProjection = owner?.functions.find((fn) => fn.method === 'transAsync');
  assert.ok(syncProjection?.cSymbol, 'Language.trans 必须投影到 canonical cSymbol');
  assert.ok(asyncProjection?.operationModel?.startSymbol, 'Language.transAsync 必须投影到 deferred operation family');

  const failures = [];
  const renderedPlans = renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: 'dist/cpp_sdk/language/Language.hpp',
    outputPath: resolve(repoRoot, 'dist/cpp_sdk/language/Language.hpp'),
  }, emitContextFor(contract), failures);
  assert.deepEqual(failures, [], 'Language C++ SDK Header-Only 模板必须能够从 live IDL 投影');
  const cppFiles = renderedPlans.map((item) => ({ path: item.relativeOutputPath, text: item.text }));
  const syncBody = cppSdkMethodBody(cppFiles, owner.className, syncProjection.cppMethod);
  const asyncBody = cppSdkMethodBody(cppFiles, owner.className, asyncProjection.cppMethod);
  const canonicalCall = new RegExp(`\\b${escapeRegExp(syncProjection.cSymbol)}\\s*\\(`, 'u');
  const operationStartCall = new RegExp(`\\b${escapeRegExp(asyncProjection.operationModel.startSymbol)}\\s*\\(`, 'u');

  assert.match(syncBody, canonicalCall, 'Language.trans 必须直接调用唯一 canonical C symbol');
  assert.doesNotMatch(syncBody, operationStartCall, 'Language.trans 不得被降成 deferred operation family');
  assert.match(asyncBody, operationStartCall, 'Language.transAsync 必须调用 deferred operation start');
  assert.doesNotMatch(asyncBody, canonicalCall, 'Language.transAsync 不得回退到同步 canonical 调用');
});

test('TS SDK call target 与 IDL canonical cSymbol 和 deferred mechanical family exact-set 一致', () => {
  for (const contract of v2Contracts) {
    const { moduleName } = contract;
    const sdkExpected = expectedPublicSdkSymbols(contract);
    const tsSourceFiles = textFiles(`dist/ts/${moduleName}`).filter((entry) => entry.path.endsWith('.ts')
      && !entry.path.endsWith('.d.ts'));
    assert.ok(tsSourceFiles.length > 0, `${moduleName} 必须有 current dist/ts source`);
    assert.deepEqual(tsSdkTargets(tsSourceFiles).sort(), sdkExpected,
      `${moduleName} current TS source call target 必须精确等于公开 canonical cSymbol 与其 deferred mechanical family`);

    const stagedTsFiles = textFilesAt(stagedSdkPath(moduleName, 'ts', 'dist')).filter((entry) => entry.path.endsWith('.js')
      && !entry.path.endsWith('.wasm.js'));
    if (stagedTsFiles.length > 0) {
      assert.deepEqual(tsSdkTargets(stagedTsFiles).sort(), sdkExpected,
        `${moduleName} staged TS SDK call target 必须精确等于公开 canonical cSymbol 与其 deferred mechanical family`);
    }
  }
});

test('正式 V2 public surface 不得保留 _with_auth、wrapper 或双 export', () => {
  for (const moduleName of scanModuleNames) {
    const paths = [
      `cpp/c_api/ofsn_${moduleName}.h`,
      ...textFiles(`dist/cpp/${moduleName}`).map((entry) => entry.path),
      ...textFiles(`dist/cpp_sdk/${moduleName}`).map((entry) => entry.path),
      ...textFiles(`dist/ts/${moduleName}`).map((entry) => entry.path),
      ...textFiles(`dist/wasm/${moduleName}`).map((entry) => entry.path),
      ...textFilesAt(stagedSdkPath(moduleName)).map((entry) => entry.path),
    ];
    for (const path of new Set(paths)) {
      if (!existsSync(resolve(repoRoot, path))) continue;
      const source = readText(path);
      const hits = [...source.matchAll(/.{0,72}_with_auth.{0,72}/gu)]
        .map((match) => match[0].replace(/\s+/gu, ' '))
        .slice(0, 3);
      assert.deepEqual(hits, [], `${path} 不得包含旧 auth 符号、wrapper 或 export`);
    }
  }
});

test('bytes 输出的 buffer probe/retry 经共享底座重复调用同一 canonical cSymbol', () => {
  const fn = v2Contracts.flatMap((contract) => contract.publicFunctions)
    .find((candidate) => isBytesType(candidate.returns) && candidate.attributes?.async !== true);
  assert.ok(fn, '需要从正式 V2 IDL 找到同步 bytes 输出代表');
  const moduleName = fn.moduleName;
  const files = [
    ...textFiles(`dist/cpp_sdk/${moduleName}`),
    ...textFilesAt(stagedSdkPath(moduleName, 'cpp', 'include')),
  ].filter((entry) => entry.path.endsWith('.hpp') || entry.path.endsWith('.inl'));
  const target = escapeRegExp(fn.cSymbol);
  const callPattern = new RegExp(`call(?:Optional)?BytesOutput\\([^;]*\\b${target}\\s*\\(`, 'su');
  assert.ok(files.some((entry) => callPattern.test(entry.text)),
    `${moduleName}.${fn.name} 必须经共享 callBytesOutput/callOptionalBytesOutput 调用 ${fn.cSymbol}`);
  const baseHeader = readText('cpp/runtime/ofsn_cpp_sdk_base.hpp');
  const helperSection = baseHeader.slice(baseHeader.indexOf('callBytesOutput('));
  assert.match(helperSection, /OFSN_ERR_BUFFER_TOO_SMALL/,
    '共享底座 callBytesOutput 必须包含 BUFFER_TOO_SMALL 有界重试');
});

function findResourceTriples(contracts) {
  return contracts.flatMap((contract) => {
    const byName = new Map(contract.functions.map((fn) => [fn.name, fn]));
    return Object.entries(contract.idl.types ?? {}).flatMap(([typeName, definition]) => {
      if (definition?.kind !== 'resource' || !definition.lifecycle?.create || !definition.lifecycle?.destroy) return [];
      const create = byName.get(definition.lifecycle.create);
      const destroy = byName.get(definition.lifecycle.destroy);
      const operation = contract.functions.find((fn) => fn.name !== create?.name
        && fn.name !== destroy?.name
        && (fn.params ?? []).some((param) => referencesType(param.type, typeName)));
      return create?.cSymbol && destroy?.cSymbol && operation?.cSymbol ? [{ contract, typeName, create, operation, destroy }] : [];
    });
  });
}

function expectedNativeModuleSymbols(contract) {
  return [...emitContextFor(contract).nativeExportSurface.moduleSymbols].sort();
}

function expectedPublicSdkSymbols(contract) {
  const publicFunctions = emitContextFor(contract).publicOwnerModels.flatMap((owner) => owner.functions ?? []);
  return [...new Set(publicFunctions.flatMap((fn) => [
    fn.cSymbol,
    ...Object.values(fn.operationModel?.symbols ?? {}),
  ].filter((symbol) => typeof symbol === 'string' && symbol.length > 0)))].sort();
}

function emitContextFor(contract) {
  const cached = emitContexts.get(contract.moduleName);
  if (cached) return cached;

  const failures = [];
  const context = buildEmitContext({
    idl: contract.idl,
    requestedModuleName: contract.moduleName,
    sdkSurface: contract.metadata.sdkSurface,
    sdkTargetIds: contract.metadata.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: contract.metadata.coreBinding ?? 'method_value',
  }, failures);
  assert.ok(context, `${contract.moduleName} 的 buildEmitContext 必须成功：${failures.join('\n')}`);
  assert.deepEqual(failures, [], `${contract.moduleName} 的 canonical export surface 不得有投影失败`);
  emitContexts.set(contract.moduleName, context);
  return context;
}

function hasResourceParam(fn) {
  const types = fn.idl?.types ?? {};
  return (fn.params ?? []).some((param) => Object.entries(types)
    .some(([typeName, definition]) => definition?.kind === 'resource' && referencesType(param.type, typeName)));
}

function referencesType(typeRef, typeName) {
  if (Array.isArray(typeRef)) return typeRef.some((item) => referencesType(item, typeName));
  if (!typeRef || typeof typeRef !== 'object') return false;
  if (typeRef.type === typeName) return true;
  return Object.values(typeRef).some((value) => referencesType(value, typeName));
}

function isBytesType(typeRef) {
  if (Array.isArray(typeRef)) return typeRef.some(isBytesType);
  if (!typeRef || typeof typeRef !== 'object') return false;
  if (typeRef.type === 'bytes') return true;
  return Object.values(typeRef).some((value) => typeof value === 'object' && isBytesType(value));
}

function parseDslContract(source, service) {
  const classStart = source.indexOf(`abstract class ${service}`);
  assert.notEqual(classStart, -1, `DSL 必须声明 ${service} 合同`);
  const classSource = source.slice(classStart);
  return [...classSource.matchAll(/\/\*\*([\s\S]*?)\*\/\s*abstract\s+([A-Za-z_$][\w$]*)\s*\(/gu)]
    .map((match) => {
      const annotations = match[1];
      const cSymbol = annotations.match(/@ofsl\.c_symbol\s+([^\s*]+)/u)?.[1];
      const requiredSymbols = annotations.match(/@ofsl\.requires\s+([^\r\n*]+)/u)?.[1]?.trim();
      assert.ok(cSymbol, `${service}.${match[2]} 必须显式声明 cSymbol`);
      assert.ok(requiredSymbols, `${service}.${match[2]} 必须显式声明 requires`);
      return {
        name: match[2],
        cSymbol,
        attributes: {
          requires: requiredSymbols === '[]'
            ? []
            : requiredSymbols.split(',').map((symbol) => symbol.trim()),
        },
      };
    });
}

function requires(fn) {
  return fn.attributes?.requires ?? [];
}

function identity(value) {
  return [value.module ?? value.moduleName, value.service ?? value.serviceName, value.function ?? value.name].join('.');
}

function readJson(relativePath) {
  return JSON.parse(readText(relativePath));
}

function readText(relativePath) {
  return readFileSync(resolveOfslLayoutPath(outputLayout, relativePath), 'utf8');
}

function textFiles(relativePath) {
  return textFilesAt(resolveOfslLayoutPath(outputLayout, relativePath));
}

function textFilesAt(absoluteRoot) {
  if (!absoluteRoot) return [];
  if (!existsSync(absoluteRoot)) return [];
  const allowedExtensions = new Set(['.c', '.cmake', '.cpp', '.def', '.h', '.hpp', '.inl', '.js', '.mjs', '.ts']);
  const walk = (absolutePath) => readdirSync(absolutePath, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(absolutePath, entry.name);
    if (entry.isDirectory()) {
      // node_modules 是消费依赖（如 Runtime），不是当前生成的 SDK 调用面。
      return entry.name === 'node_modules' ? [] : walk(path);
    }
    const extension = entry.name.slice(entry.name.lastIndexOf('.'));
    if (!allowedExtensions.has(extension)) return [];
    const repoPath = relative(repoRoot, path).split(sep).join('/');
    return [{ path: repoPath, text: readFileSync(path, 'utf8') }];
  });
  return walk(absoluteRoot);
}

function stagedSdkPath(moduleName, ...segments) {
  return stagedSdkModulesRoot ? resolve(stagedSdkModulesRoot, moduleName, ...segments) : null;
}

function resolveOptionalStagedSdkModulesRoot() {
  const configuredPath = process.env.OFSL_PLAN0006_STAGED_SDK_MODULES_ROOT;
  if (configuredPath === undefined) return null;

  const tempRoot = resolve(repoRoot, 'temp');
  const candidate = resolve(repoRoot, configuredPath);
  assert.ok(existsSync(tempRoot), '启用 staged SDK 扫描时 repo temp/ 必须存在');
  assert.ok(isStrictChildPath(tempRoot, candidate),
    'OFSL_PLAN0006_STAGED_SDK_MODULES_ROOT 必须位于仓库 temp/** 内');
  assert.ok(existsSync(candidate),
    'OFSL_PLAN0006_STAGED_SDK_MODULES_ROOT 已显式设置，但目标不存在');
  assert.ok(statSync(candidate).isDirectory(),
    'OFSL_PLAN0006_STAGED_SDK_MODULES_ROOT 必须指向包含模块目录的目录');

  const realRepoRoot = realpathSync(repoRoot);
  const realTempRoot = realpathSync(tempRoot);
  assert.ok(isSamePath(realTempRoot, resolve(realRepoRoot, 'temp')),
    '仓库 temp/ 本身不得通过 Junction/symlink 指向仓库外');
  const realCandidate = realpathSync(candidate);
  assert.ok(isStrictChildPath(realTempRoot, realCandidate),
    'staged SDK 真实路径必须仍位于仓库 temp/** 内，不接受 Junction/symlink 越界');
  assert.ok(readdirSync(realCandidate, { withFileTypes: true }).some((entry) => entry.isDirectory()),
    'OFSL_PLAN0006_STAGED_SDK_MODULES_ROOT 必须包含 staged module 目录');
  return realCandidate;
}

function isSamePath(left, right) {
  return relative(left, right) === '' && relative(right, left) === '';
}

function isStrictChildPath(parent, candidate) {
  const relativePath = relative(parent, candidate);
  return relativePath !== ''
    && relativePath !== '..'
    && !relativePath.startsWith(`..${sep}`)
    && !isAbsolute(relativePath);
}

function parseHeaderDeclarations(source) {
  return [...source.matchAll(/^\s*ofsn_status_t\s+(ofsn_[a-z][a-z0-9_]*)\s*\(([^;]*?)\)\s*;/gmu)]
    .map((match) => ({ symbol: match[1], params: match[2] }));
}

function parseCDefinitions(source) {
  return [...source.matchAll(/\bofsn_status_t\s+(ofsn_[a-z][a-z0-9_]*)\s*\(([^{};]*?)\)\s*\{/gsu)]
    .map((match) => match[1]);
}

function parseCAbiDefinitionsWithParts(moduleName) {
  const moduleRoot = `dist/cpp/${moduleName}/`;
  const rootName = `${moduleName}_c_api.cpp`;
  const partName = new RegExp(`^${escapeRegExp(moduleName)}_c_api\\.part-\\d{3}\\.cpp$`, 'u');
  const visited = new Set();
  const definitions = [];

  const collect = (fileName) => {
    assert.ok(fileName === rootName || partName.test(fileName),
      `${moduleName} C API 分片 include 越界：${fileName}`);
    assert.equal(visited.has(fileName), false,
      `${moduleName} C API 分片不得重复 include：${fileName}`);
    visited.add(fileName);

    const source = readText(`${moduleRoot}${fileName}`);
    definitions.push(...parseCDefinitions(source));
    const includes = [...source.matchAll(/^\s*#include\s+(?:"([^"]+)"|<([^>]+)>)\s*$/gmu)];
    for (const include of includes) {
      const includeName = include[1] ?? include[2];
      if (!includeName.includes('_c_api')) continue;
      assert.ok(include[1], `${moduleName} C API 分片必须使用受管的 quoted include：${includeName}`);
      assert.notEqual(includeName, rootName, `${moduleName} C API 分片不得重复 include 根入口`);
      assert.match(includeName, partName, `${moduleName} C API 分片 include 越界：${includeName}`);
      collect(includeName);
    }
  };

  collect(rootName);
  return definitions.sort();
}

function parseWasmExports(source) {
  return [...source.matchAll(/"_(ofsn_[a-z][a-z0-9_]*)"/gu)]
    .map((match) => match[1])
    .sort();
}

function moduleSymbols(symbols) {
  return symbols.filter((symbol) => !isRuntimeSymbol(symbol));
}

function splitParameters(source) {
  const value = source.trim();
  return value ? value.split(',').map((param) => param.trim()) : [];
}

function cppSdkTargets(files) {
  const symbols = files.flatMap((entry) => [...entry.text.matchAll(/\b(ofsn_[a-z][a-z0-9_]*)\s*\(/gu)]
    .map((match) => match[1]));
  return [...new Set(symbols.filter((symbol) => !isRuntimeSymbol(symbol) && !symbol.endsWith('_t')))].sort();
}

function tsSdkTargets(files) {
  const symbols = files.flatMap((entry) => [...entry.text.matchAll(/["'](ofsn_[a-z][a-z0-9_]*)["']/gu)]
    .map((match) => match[1]));
  return [...new Set(symbols.filter((symbol) => !isRuntimeSymbol(symbol)))].sort();
}

function cppSdkMethodBody(files, className, methodName) {
  const matches = files.flatMap(({ path, text }) => {
    const pattern = new RegExp(`^[^\\n]*\\b${escapeRegExp(className)}::${escapeRegExp(methodName)}\\s*\\([^\\n]*\\)\\s*(?:noexcept\\s*)?\\{([\\s\\S]*?)^\\}`, 'gmu');
    return [...text.matchAll(pattern)].map((match) => ({ path, body: match[1] }));
  });
  assert.equal(matches.length, 1, `${className}::${methodName} 必须在 current C++ SDK source 中唯一生成`);
  return matches[0].body;
}

function isRuntimeSymbol(symbol) {
  return runtimeSymbols.has(symbol);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
