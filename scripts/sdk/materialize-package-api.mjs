import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { preparePackageApiEmitContexts } from '../generator/generate-from-idl.mjs';
import { writePackageApiCatalog } from './package-api-catalog.mjs';
import { extractScriptConditionPaths } from './package-api-script-exports.mjs';

export function writeAssembledOfstdPackageApiCatalog({ generatedRoot, moduleNames, layout, packagePlan } = {}) {
  const paths = layout?.paths;
  const config = layout?.config;
  if (typeof generatedRoot !== 'string' || generatedRoot.length === 0
      || typeof paths?.generated !== 'string' || resolve(generatedRoot) !== resolve(paths.generated)
      || typeof paths.outputBaseRoot !== 'string' || typeof paths.mode !== 'string'
      || !Object.hasOwn(paths, 'candidateId')
      || typeof config?.license !== 'string' || config.license.length === 0
      || typeof config.api !== 'string' || config.api.length === 0) {
    throw new TypeError('OFSTD 临时 API catalog 必须绑定当前输出布局与产品配置');
  }
  if (!Array.isArray(moduleNames) || moduleNames.length === 0 || !moduleNames.includes('foundation')) {
    throw new TypeError('OFSTD 临时 API catalog 必须使用完整组合模块列表');
  }

  const packageRoot = resolve(generatedRoot, 'ts', 'foundation');
  const packageJson = readPackageMetadata(packageRoot);
  if (packageJson?.name !== '@openfsn/ofstd') {
    throw new Error('OFSTD 临时 API catalog 的 package 身份无效');
  }
  const emitContexts = preparePackageApiEmitContexts(moduleNames, {
    outputRoot: paths.outputBaseRoot,
    mode: paths.mode,
    candidateId: paths.candidateId,
    outputTarget: paths.outputTarget,
    packageLicense: config.license,
    apiPath: config.api,
    packagePlan,
  });
  return writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    emitContexts,
    bindings: compositionPackageBindings(packageJson, emitContexts),
    apiPath: config.api,
    wasmAssets: true,
    wasmAssetSource: { sourceRoot: paths.sourceRoot, generatedRoot, packagePlan },
  });
}

export function writeMaterializedPackageApiCatalogs({
  sourceRoot,
  generatedRoot,
  deliveryRoot,
  deliverySurface = 'full',
  moduleNames,
  profileName,
  outputBaseRoot,
  mode,
  candidateId,
  outputTarget,
  packageLicense,
  apiPath,
  allowMissingPackageApiForTests = false,
  packagePlan,
} = {}) {
  if (deliverySurface !== 'full' && deliverySurface !== 'wasm-ts') return;
  const unitProjection = deliverySurface === 'wasm-ts';
  if (allowMissingPackageApiForTests && !process.env.NODE_TEST_CONTEXT) {
    throw new Error('allowMissingPackageApiForTests 仅允许 Node 测试 fixture 使用');
  }
  if (!Array.isArray(moduleNames) || moduleNames.length === 0) {
    throw new TypeError('materialize API catalog 必须使用非空模块列表');
  }
  if (typeof apiPath !== 'string' || apiPath.length === 0) {
    throw new TypeError('materialize API catalog 必须绑定产品配置 api');
  }

  const packagePairs = moduleNames.map((moduleName) => {
    const moduleRoot = resolve(deliveryRoot, 'modules', moduleName);
    const tsRoot = resolve(moduleRoot, 'ts');
    const jsRoot = resolve(moduleRoot, 'js');
    const tsPackage = readPackageMetadata(tsRoot);
    const jsPackage = unitProjection ? tsPackage : readPackageMetadata(jsRoot);
    return { moduleName, moduleRoot, tsRoot, jsRoot, tsPackage, jsPackage };
  });
  const missingApi = packagePairs.filter(({ tsPackage, jsPackage }) => (
    tsPackage?.exports?.['./api'] === undefined
    && jsPackage?.exports?.['./api'] === undefined
  ));
  if (missingApi.length > 0) {
    if (allowMissingPackageApiForTests && missingApi.length === packagePairs.length) return;
    throw new Error(
      `materialize ${missingApi.map(({ moduleName }) => moduleName).join(', ')} 的 TS/JS package API export 缺失或未同时绑定配置路径 ${apiPath}`,
    );
  }
  for (const { moduleName, tsPackage, jsPackage } of packagePairs) {
    if (!hasConfiguredApiExport(tsPackage, apiPath) || !hasConfiguredApiExport(jsPackage, apiPath)) {
      throw new Error(`materialize ${moduleName} 的 TS/JS package API export 未同时绑定配置路径 ${apiPath}`);
    }
  }
  const emitContexts = preparePackageApiEmitContexts(moduleNames, {
    outputRoot: outputBaseRoot,
    mode,
    candidateId,
    outputTarget,
    packageLicense,
    apiPath,
    packagePlan,
  });
  const contextsByModule = new Map(emitContexts.map((context) => [context.moduleName, context]));
  for (const { moduleName, moduleRoot, tsRoot, jsRoot, tsPackage, jsPackage } of packagePairs) {

    const isOfstdComposition = profileName === 'ofstd'
      && moduleName === 'foundation'
      && tsPackage.name === '@openfsn/ofstd';
    const contexts = isOfstdComposition
      ? emitContexts
      : [requireContext(contextsByModule, moduleName)];
    const packageBindings = isOfstdComposition
      ? compositionPackageBindings(tsPackage, contexts)
      : singlePackageBindings(tsPackage, moduleName, contexts[0].sdkSurface, contexts[0].wasmBinaryUnit ?? moduleName);

    writePackageApiCatalog({
      packageRoot: tsRoot,
      surfaceKind: 'package',
      emitContexts: contexts,
      bindings: packageBindings,
      apiPath,
      wasmAssets: true,
      wasmAssetSource: { sourceRoot, generatedRoot, packagePlan },
    });
    if (!unitProjection) {
      // js/ staged 包绝不保留 .d.ts，仅绑定纯净 JS + WASM 入口与 Assets.js。
      const jsPackageBindings = (isOfstdComposition
        ? compositionPackageBindings(jsPackage, contexts, { includeDeclarations: false })
        : singlePackageBindings(jsPackage, moduleName, contexts[0].sdkSurface, contexts[0].wasmBinaryUnit ?? moduleName, { includeDeclarations: false }));
      writePackageApiCatalog({
        packageRoot: jsRoot,
        surfaceKind: 'package',
        emitContexts: contexts,
        bindings: jsPackageBindings,
        apiPath,
        wasmAssets: true,
        wasmAssetSource: { sourceRoot, generatedRoot, packagePlan },
        wasmAssetPaths: { js: 'Assets.js', declarations: null },
      });
    }

    const deliveryBindings = unitProjection
      ? singlePackageBindings(tsPackage, moduleName, contexts[0].sdkSurface, contexts[0].wasmBinaryUnit ?? moduleName).map((binding) => ({
        ...binding, id: binding.format === 'wasm' ? binding.id : `delivery:${binding.id}`,
        entry: `ts/${binding.entry}`,
        ...(binding.declaration ? { declaration: `ts/${binding.declaration}` } : {}),
      }))
      : isOfstdComposition
      ? compositionDeliveryBindings(tsPackage, jsPackage, contexts)
      : singleDeliveryBindings(moduleName, contexts[0].sdkSurface, tsPackage, jsPackage, contexts[0].wasmBinaryUnit ?? moduleName);
    if (!unitProjection) deliveryBindings.push(...nativeDeliveryBindings(moduleName, contexts));
    writePackageApiCatalog({
      packageRoot: moduleRoot,
      surfaceKind: 'module-delivery',
      packageIdentity: { name: tsPackage.name, version: tsPackage.version },
      emitContexts: contexts,
      bindings: deliveryBindings,
      apiPath,
    });
  }
}

function hasConfiguredApiExport(metadata, apiPath) {
  return metadata?.exports?.['./api'] === `./${apiPath}`;
}

function readPackageMetadata(packageRoot) {
  const packagePath = resolve(packageRoot, 'package.json');
  if (!existsSync(packagePath)) return null;
  const metadata = JSON.parse(readFileSync(packagePath, 'utf8'));
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : null;
}

function requireContext(contextsByModule, moduleName) {
  const context = contextsByModule.get(moduleName);
  if (!context) throw new Error(`materialize API catalog 缺少真实 Generator context：${moduleName}`);
  return context;
}

function singlePackageBindings(packageJson, moduleName, sdkSurface, wasmAssetName = moduleName, { includeDeclarations = true } = {}) {
  return [
    ...exportedSdkBindings(packageJson, moduleName, sdkSurface, '.', 'sdk', { includeDeclarations }),
    ...(packageJson.exports?.[`./${sdkSurface}Types`]
      ? exportedSdkBindings(packageJson, moduleName, sdkSurface, `./${sdkSurface}Types`, 'types', { includeDeclarations })
      : []),
    {
      id: `wasm:${moduleName}`,
      format: 'wasm',
      entry: findPackageFile(packageJson, `${wasmAssetName || moduleName}.wasm`),
      moduleName,
    },
  ];
}

function compositionPackageBindings(packageJson, contexts, { includeDeclarations = true } = {}) {
  const bindings = exportedSdkBindings(packageJson, 'foundation', 'Foundation', '.', 'sdk', { includeDeclarations });
  bindings.push({
    id: 'wasm:foundation',
    format: 'wasm',
    entry: 'foundation.wasm',
    moduleName: 'foundation',
  });
  for (const context of contexts) {
    if (context.moduleName === 'foundation') continue;
    const moduleName = context.moduleName;
    const mainSubpath = `./${moduleName}`;
    const typesSubpath = `${mainSubpath}/types`;
    bindings.push(...exportedSdkBindings(packageJson, moduleName, context.sdkSurface, mainSubpath, 'sdk', { includeDeclarations }));
    bindings.push(...exportedSdkBindings(packageJson, moduleName, context.sdkSurface, typesSubpath, 'types', { includeDeclarations }));
    bindings.push({
      id: `wasm:${moduleName}`,
      format: 'wasm',
      entry: `units/${moduleName}/${context.wasmBinaryUnit ?? moduleName}.wasm`,
      moduleName,
    });
  }
  return bindings;
}

function exportedSdkBindings(packageJson, moduleName, sdkSurface, subpath, projection, { includeDeclarations = true } = {}) {
  const exportValue = packageJson.exports?.[subpath];
  if (!exportValue || typeof exportValue !== 'object' || Array.isArray(exportValue)) {
    throw new Error(`SDK package exports 缺少实际入口：${subpath}`);
  }
  const { defaultTypes, jsEntries } = extractScriptConditionPaths(exportValue);
  const declaration = defaultTypes[0] ?? resolveExportTarget(exportValue, ['types']);
  const javascriptEntry = jsEntries[0] ?? resolveExportTarget(exportValue, ['default', 'import']);
  if (!javascriptEntry || (includeDeclarations && !declaration)) {
    throw new Error(`SDK package exports 缺少 TS/JS target：${subpath}`);
  }
  const bindings = [];
  if (includeDeclarations) {
    bindings.push({
      id: `${projection === 'types' ? 'ts:types' : 'ts'}:${moduleName}`,
      language: 'typescript',
      format: 'declarations',
      entry: declaration.slice(2),
      declaration: declaration.slice(2),
      projection,
      moduleName,
    });
  }
  bindings.push({
    id: `${projection === 'types' ? 'js:types' : 'js'}:${moduleName}`,
    language: 'javascript',
    format: 'esm',
    entry: javascriptEntry.slice(2),
    ...(includeDeclarations ? { declaration: declaration.slice(2) } : {}),
    projection,
    moduleName,
  });
  return bindings;
}

function resolveExportTarget(exportValue, conditions) {
  if (typeof exportValue === 'string') return exportValue;
  for (const condition of conditions) {
    const target = exportValue[condition];
    if (typeof target === 'string') return target;
  }
  return null;
}

function findPackageFile(packageJson, filename) {
  const matches = (packageJson.files ?? [])
    .filter((entry) => typeof entry === 'string')
    .map((entry) => entry.replace(/^\.\//u, '').replace(/\/$/u, ''))
    .filter((entry) => entry === filename || entry.endsWith(`/${filename}`));
  if (matches.length !== 1) throw new Error(`SDK package files 必须唯一登记实际 WASM 文件：${filename}`);
  return matches[0];
}

function singleDeliveryBindings(moduleName, sdkSurface, tsPackage, jsPackage, wasmBinaryUnit = moduleName) {
  return [
    ...exportedSdkBindings(tsPackage, moduleName, sdkSurface, '.', 'sdk')
      .filter((binding) => binding.language === 'typescript')
      .map((binding) => ({ ...binding, id: `delivery:${binding.id}`, entry: `ts/${binding.entry}`, declaration: `ts/${binding.declaration}` })),
    ...exportedSdkBindings(jsPackage, moduleName, sdkSurface, '.', 'sdk', { includeDeclarations: false })
      .filter((binding) => binding.language === 'javascript')
      .map((binding) => ({ ...binding, id: `delivery:${binding.id}`, entry: `js/${binding.entry}` })),
    ...(tsPackage.exports?.[`./${sdkSurface}Types`]
      ? exportedSdkBindings(tsPackage, moduleName, sdkSurface, `./${sdkSurface}Types`, 'types')
        .filter((binding) => binding.language === 'typescript')
        .map((binding) => ({ ...binding, id: `delivery:${binding.id}`, entry: `ts/${binding.entry}`, declaration: `ts/${binding.declaration}` }))
      : []),
    ...(jsPackage.exports?.[`./${sdkSurface}Types`]
      ? exportedSdkBindings(jsPackage, moduleName, sdkSurface, `./${sdkSurface}Types`, 'types', { includeDeclarations: false })
        .filter((binding) => binding.language === 'javascript')
        .map((binding) => ({ ...binding, id: `delivery:${binding.id}`, entry: `js/${binding.entry}` }))
      : []),
    { id: `wasm:${moduleName}`, format: 'wasm', entry: `wasm/${wasmBinaryUnit}.wasm`, moduleName },
  ];
}

function compositionDeliveryBindings(tsPackage, jsPackage, contexts) {
  const packageBindings = compositionPackageBindings(tsPackage, contexts)
    .filter((binding) => binding.format !== 'wasm')
    .filter((binding) => binding.language === 'typescript')
    .map((binding) => ({ ...binding, id: `delivery:${binding.id}`, entry: `ts/${binding.entry}`, declaration: `ts/${binding.declaration}` }));
  const jsBindings = compositionPackageBindings(jsPackage, contexts, { includeDeclarations: false })
    .filter((binding) => binding.format !== 'wasm' && binding.language === 'javascript')
    .map((binding) => ({ ...binding, id: `delivery:${binding.id}`, entry: `js/${binding.entry}` }));
  const wasmBindings = contexts.map((context) => ({
    id: `wasm:${context.moduleName}`,
    format: 'wasm',
    entry: context.moduleName === 'foundation'
      ? 'wasm/foundation.wasm'
      : `ts/units/${context.moduleName}/${context.wasmBinaryUnit ?? context.moduleName}.wasm`,
    moduleName: context.moduleName,
  }));
  return [...packageBindings, ...jsBindings, ...wasmBindings];
}

function nativeDeliveryBindings(moduleName, contexts) {
  const context = contexts.find((entry) => entry.moduleName === moduleName);
  if (!context?.sdkSurface) throw new Error(`materialize ${moduleName} 缺少真实 SDK surface context`);
  const bindings = [];
  const cHeaders = moduleName === 'foundation'
    ? ['ofsn_abi.h', 'ofsn_alloc.h', 'ofsn_random.h', 'ofsn_status.h']
    : [`ofsn_${moduleName}.h`];
  for (const header of cHeaders) {
    bindings.push({
      id: `c:${moduleName}:${header}`,
      language: 'c',
      format: 'header',
      entry: `c/include/${header}`,
      moduleName,
    });
  }
  const cppHeaders = moduleName === 'foundation'
    ? ['Foundation.hpp', 'SecureRandom.hpp']
    : [`${context.sdkSurface}.hpp`, `${context.sdkSurface}Types.hpp`];
  for (const header of cppHeaders) {
    bindings.push({
      id: `cpp:${moduleName}:${header}`,
      language: 'cpp',
      format: 'header',
      entry: `cpp/include/${header}`,
      moduleName,
    });
  }
  return bindings;
}
