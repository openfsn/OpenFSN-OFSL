#!/usr/bin/env node
// @aiep ofsl-zero-trust-permission-runtime-closure-plan#feature/generator-glue
// @aiep ofsl-zero-trust-permission-runtime-closure-plan#generator-glue
// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/generator-sdk
// 组装 Generator 渲染上下文：把输入 IDL 转为模板可直接消费的统一数据形态。
import { readJson, readRepositoryVersion } from '../../lib/ofsl-contract-utils.mjs';
import { permissionRequirements } from '../../compiler/lib/permission-metadata.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../lib/ofsl-package-plan-loader.mjs';
import { currentIdlSchemaFailure, isCurrentIdlSchema } from './load-idl.mjs';
import { toPascalCase, toSnakeCase } from './emit-context-format.mjs';
import { buildCallbackTypeModels } from './emit-context-callback-types.mjs';
import { buildSdkMethodModel } from './emit-context-sdk-methods.mjs';
import { buildV2CppCanonicalSupport } from './emit-context-sdk-v2-methods.mjs';
import {
  buildCanonicalJsonTypesLiteral,
  buildTypescriptInlinePreamble,
} from './emit-context-sdk-preamble.mjs';
import { buildCppMatrixMainModel } from './emit-context-cpp-matrix.mjs';
import { buildTsDtoTypeImportList, containsJsonValue } from './emit-context-ts-dto-imports.mjs';
import {
  buildLogicalType,
  buildNamedTypeModels,
  derivePublicTypes,
  resolvePrimitiveAliasType,
} from './logical-type-model.mjs';
import { generatorPrimitiveDescriptor } from './primitive-type-projection.mjs';
import { buildFoundationStatusErrors } from './foundation-status-errors.mjs';
import { buildFoundationSdkModels } from './foundation-sdk-model.mjs';
import {
  buildCAbiGlueBody,
} from './emit-context-c-abi-body.mjs';
import { buildResourceLifecycleModel } from './emit-context-resource-lifecycle.mjs';
import {
  buildGeneratedCoreAnchorBindings,
  deriveCppFunctionalInclude,
  deriveCppSpanInclude,
  requiresPendingV2LifecycleSkeleton,
} from './emit-context-v2-pending.mjs';
import {
  buildCppCanonicalSetCodec,
  buildPublicOwnerModels,
  buildTsSdkOwnerParts,
  buildV2Projection,
  createGeneratedCSymbolRegistry,
  isV2CAbiProjectionFunction,
  sortNamedTypeModelsForCpp,
  sortPublicOwnerModelsForCpp,
  usesSetType,
  validateV2CAbiSurface,
} from './emit-context-v2-projection.mjs';
import { buildNativeExportSurface } from './emit-context-native-exports.mjs';
import { buildCppCanonicalJsonAdapter } from './emit-context-cpp-canonical-json.mjs';
import {
  attachAsyncOperationProjection,
  attachDeferredOperationProjection,
  attachOperationSurfaces,
} from './emit-context-async-operations.mjs';
import {
  attachV2PublicTypeBindings,
  buildV2PublicTypeBindings,
} from './v2-public-type-bindings.mjs';
import {
  buildTsSdkPackageDependencies,
  formatCoreSourceEntries,
  listModuleCoreSourceFiles,
  resolveTsSdkTypeScriptVersion,
  resolveWasmAssetMetadata,
} from './emit-context-module-metadata.mjs';

export { toPascalCase, toSnakeCase } from './emit-context-format.mjs';
export {
  buildSdkMethodModel,
} from './emit-context-sdk-methods.mjs';
export {
  buildCanonicalJsonTypesLiteral,
  buildTypescriptInlinePreamble,
} from './emit-context-sdk-preamble.mjs';
export { buildCAbiGlueBody } from './emit-context-c-abi-body.mjs';
export {
  buildOperationCHeader,
  buildOperationGlue,
  buildOperationModel,
  buildOperationSdkProjection,
  buildOperationStateHeader,
} from './operation-model.mjs';

export function buildEmitContext({
  idl,
  requestedModuleName,
  sdkSurface,
  sdkTargetIds = [],
  deliveryProfile = 'module',
  coreBinding = null,
  generatedCSymbols = null,
  packageLicense,
  apiPath = 'docs/api/base.api.json',
  packagePlan = null,
  candidateModuleNames = [],
}, failures = []) {
  const moduleName = requestedModuleName ?? idl?.module;
  const isTestFixture = deliveryProfile === 'test_fixture';
  const normalizedCoreBinding = coreBinding;
  const isFoundation = idl?.contract?.kind === 'foundation';
  if (deliveryProfile !== 'module' && deliveryProfile !== 'test_fixture') {
    failures.push(`unsupported deliveryProfile ${deliveryProfile}`);
  }
  if (!moduleName) {
    failures.push('missing module name');
  }

  if (!idl || typeof idl !== 'object') {
    failures.push('idl must be an object');
    return null;
  }
  if (!isCurrentIdlSchema(idl)) {
    failures.push(currentIdlSchemaFailure(`module ${moduleName ?? '[missing]'}`, idl));
    return null;
  }
  if (normalizedCoreBinding !== 'generated_core_anchor') {
    failures.push(`unsupported coreBinding ${normalizedCoreBinding ?? '[missing]'}; current IDL generation requires generated_core_anchor`);
    return null;
  }
  const isV2 = true;

  if (idl.module && requestedModuleName && idl.module !== requestedModuleName) {
    failures.push(
      `idl module ${idl.module} does not match emit job ${requestedModuleName}`,
    );
  }

  const services = idl.services ?? {};
  const serviceName = Object.keys(services)[0];
  const service = serviceName ? services[serviceName] : null;
  const rawFunctions = Object.entries(service?.functions ?? {}).map(([name, fn]) => ({ name, ...fn }));
  const lifecycleFailureCount = failures.length;
  const resourceLifecycle = buildResourceLifecycleModel({
    idl,
    moduleName,
    service,
    failures,
  });
  if (failures.length > lifecycleFailureCount) return null;
  const { resourceModels } = resourceLifecycle;
  const modulesRegistry = readJson('ofsl/registry/modules.json');
  const v2PublicTypeBindings = isV2
    ? buildV2PublicTypeBindings(modulesRegistry, moduleName, failures)
    : { familyValueBindings: [], canonicalTypeBindings: [] };
  const errorRegistryOwner = modulesRegistry.modules?.[moduleName]?.family ?? moduleName;
  const moduleBase = readJson('ofsl/registry/errors.json').modules?.[errorRegistryOwner]?.base;
  const moduleErrors = Array.isArray(idl.errors?.values) ? idl.errors.values : [];
  const requiresModuleErrorBase = moduleErrors.length > 0;
  if (requiresModuleErrorBase && typeof moduleBase !== 'number') {
    if (!isTestFixture && !isFoundation) {
      failures.push(`errors.json modules.${errorRegistryOwner}.base: missing base for ${moduleName}`);
    }
  }

  if (typeof sdkSurface !== 'string' || sdkSurface.length === 0) {
    failures.push(`modules.${moduleName}.sdkSurface: missing`);
  }
  const packageApiPath = normalizePackageApiTemplatePath(apiPath, failures);
  const apiDirectory = packageApiPath.slice(0, Math.max(0, packageApiPath.lastIndexOf('/')));
  const packageApiFilesEntryJson = JSON.stringify(apiDirectory || packageApiPath);
  const packageApiExportTargetJson = JSON.stringify(`./${packageApiPath}`);

  const coreSourceFiles = (isTestFixture || isFoundation) ? [] : listModuleCoreSourceFiles(moduleName, failures);
  const repoVersion = readRepositoryVersion();
  const tsSdkTypeScriptVersion = sdkTargetIds.includes('ts')
    ? resolveTsSdkTypeScriptVersion(readJson('package.json'), failures)
    : undefined;
  const generatedPackageName = `@openfsn/ofsl-${moduleName}`;
  const sdkPackagePlan = sdkTargetIds.length > 0 ? (packagePlan ?? loadOfslPackagePlan()) : null;
  const fixtureOnly = isTestFixture && !modulesRegistry.modules?.[moduleName];
  const packageDescriptor = !sdkPackagePlan ? null : fixtureOnly
    ? { name: generatedPackageName, version: repoVersion, dependencies: { 'support:runtime': {
      kinds: ['runtime'], range: findOfslPackage(sdkPackagePlan, 'support:runtime').version,
    } } }
    : findOfslPackage(sdkPackagePlan, isFoundation ? 'composition:ofstd' : `unit:${moduleName}`);
  const packageVersion = packageDescriptor?.version;
  const runtimeVersion = sdkPackagePlan ? findOfslPackage(sdkPackagePlan, 'support:runtime').version : undefined;
  const tsSdkPackageDependencies = buildTsSdkPackageDependencies(
    v2PublicTypeBindings.familyValueBindings,
    generatedPackageName,
    sdkPackagePlan,
    packageDescriptor,
  );
  const tsSdkRuntimeDependencyRange = tsSdkPackageDependencies
    .find((dependency) => dependency.name === '@openfsn/ofsl-runtime')?.range;
  if (sdkTargetIds.includes('ts') && !tsSdkRuntimeDependencyRange) {
    failures.push(`${generatedPackageName}: 包计划缺少 @openfsn/ofsl-runtime 依赖范围`);
    return null;
  }
  const [repoVersionMajor, repoVersionMinor, repoVersionPatch] = parseSemver(
    repoVersion,
    failures,
  );
  const context = {
    idl,
    isFoundation,
    foundationSymbols: (idl.contract?.globalSymbols ?? []).map(buildFoundationSymbolModel),
    foundationSdkOwners: isFoundation ? buildFoundationSdkModels(idl.contract?.globalSymbols ?? [], failures, moduleName) : [],
    foundationAbiSymbols: (idl.contract?.globalSymbols ?? [])
      .filter((symbol) => symbol.name.startsWith('ofsn_abi_'))
      .map(buildFoundationSymbolModel),
    foundationCapabilities: (idl.contract?.capabilities ?? []).map((capability) => ({
      ...capability,
      supportedValue: ['ATOMIC', 'SYNCHRONIZATION', 'BLOCKING_WAIT', 'PARALLEL_THREADS'].includes(capability.name)
        ? 'OFSL_CONCURRENCY_CAPABILITY_SUPPORTED'
        : Number(capability.available),
    })),
    foundationGlobalErrors: idl.contract?.globalErrors ?? [],
    foundationHeaderSymbols: Object.fromEntries(
      ['alloc', 'status', 'random', 'abi'].map((header) => [
        header,
        (idl.contract?.globalSymbols ?? []).filter((symbol) => symbol.header === header).map(buildFoundationSymbolModel),
      ]),
    ),
    foundationStatusErrors: isFoundation
      ? buildFoundationStatusErrors(failures, { selectedCandidateModules: candidateModuleNames }) : [],
    repoVersionMajor,
    repoVersionMinor,
    repoVersionPatch,
    repoVersion,
    packageVersion,
    runtimeVersion,
    packageLicense,
    packageLicenseJson: typeof packageLicense === 'string' && packageLicense.trim().length > 0
      ? JSON.stringify(packageLicense)
      : undefined,
    apiPath,
    packageApiFilesEntryJson,
    packageApiExportTargetJson,
    tsSdkTypeScriptVersion,
    tsSdkPackageDependencies,
    tsSdkRuntimeDependencyRange,
    moduleName,
    ...resolveWasmAssetMetadata(moduleName, modulesRegistry),
    coreBinding: normalizedCoreBinding,
    serviceName,
    sdkSurface,
    sdkTargetIds,
    className: sdkSurface,
    cStructTag: `ofsn_${moduleName}`,
    cType: `ofsn_${moduleName}_t`,
    cPrefix: `ofsn_${moduleName}`,
    guard: `OFSN_${moduleName?.toUpperCase()}_H`,
    errors: moduleErrors,
    functions: [],
    ...resourceLifecycle,
    deliveryProfile,
    isV2,
    canonicalJsonProfile: isV2 ? 'v2' : 'v1',
    moduleBase: typeof moduleBase === 'number' ? moduleBase : 0,
    toPascalCase,
    toSnakeCase,
    coreSourceFiles,
    coreSourceEntries: formatCoreSourceEntries(coreSourceFiles, moduleName),
    namedTypeModels: buildNamedTypeModels(idl.types ?? {}, sdkTargetIds, failures, {
      cPrefix: `ofsn_${moduleName}`,
      constantPrefix: `OFSN_${moduleName?.toUpperCase()}`,
    }),
    exceptionAdapters: buildExceptionAdapters({
      allErrors: moduleErrors,
      functions: rawFunctions,
    }),
  };
  attachV2PublicTypeBindings(context, v2PublicTypeBindings);
  if (isV2) {
    context.cppV2PublicTypeBindings.json_value = '::openfsn::JsonValue';
    context.tsV2PublicTypeBindings.json_value = 'JsonValue';
    if (containsJsonValue([idl.types, rawFunctions])) {
      context.cppPublicTypeIncludes = [...context.cppPublicTypeIncludes,
        '"ofstd_canonical_json.h"'];
    }
  }
  context.callbackTypeModelList = buildCallbackTypeModels({
    types: idl.types ?? {},
    moduleName,
    cPrefix: context.cPrefix,
    failures,
  });
  context.callbackCHeaderTypedefs = context.callbackTypeModelList.length === 0
    ? ''
    : `\n${context.callbackTypeModelList.map((model) => model.typedefs).join('\n\n')}`;
  context.namedTypeModelList = sortNamedTypeModelsForCpp(context.namedTypeModels);
  context.enumTypeModelList = Object.values(context.namedTypeModels).filter((model) => model.kind === 'enum');
  context.unionTypeModelList = Object.values(context.namedTypeModels).filter((model) => model.kind === 'union');
  context.cppVariantInclude = context.unionTypeModelList.length > 0 ? '\n#include <variant>' : '';
  context.exceptionAdapterCode = buildExceptionAdapterCode({
    exceptionAdapters: context.exceptionAdapters,
    moduleName,
    context,
  });
  const plannedFunctions = isV2
    ? rawFunctions.filter(isV2CAbiProjectionFunction)
    : rawFunctions;
  context.functions = plannedFunctions.map((fn) => {
    fn.isAsyncOperation = fn.attributes?.async === true;
    fn.isDeferredOperation = fn.attributes?.async === true && fn.attributes?.deferred === true;
    fn.hasAsyncPublicProjection = typeof fn.asyncPublicMethod === 'string';
    attachCAbiModel(fn, context, failures);
    if (fn.isDeferredOperation) {
      attachDeferredOperationProjection({ fn, context, moduleName, failures });
    } else {
      attachAsyncOperationProjection({ fn, context, moduleName, failures });
    }
    return fn;
  });
  context.syncFunctions = context.functions.filter((fn) => (
    !fn.operationModel || typeof fn.asyncPublicMethod === 'string'
  ));
  context.cppCanonicalJsonAdapter = isV2
    ? buildCppCanonicalJsonAdapter({
      functions: context.syncFunctions,
      validationFunctions: context.functions,
      types: idl.types ?? {},
      failures,
    })
    : { active: false, aliases: '', descriptors: '' };
  attachOperationSurfaces(context);
  if (context.cppCanonicalJsonAdapter.active) {
    for (const fn of context.syncFunctions) {
      if (typeof fn.generatedCoreAnchor === 'string') {
        fn.cAbi.glueBody = buildCAbiGlueBody({ fn, cAbi: fn.cAbi, context });
      }
    }
  }
  context.generatedCoreAnchorBindings = buildGeneratedCoreAnchorBindings({
    moduleName, coreBinding: normalizedCoreBinding, functions: context.functions, failures,
  });
  context.hasGeneratedCoreAnchorBindings = context.generatedCoreAnchorBindings.length !== 0;
  context.cAbiGlueNeedsLimits = context.functions.some((fn) => fn.cAbi.glueBody.includes('std::numeric_limits'));
  context.cAbiGlueNeedsUtf8 = context.functions.some((fn) =>
    fn.cAbi.params.some((param) => param.marshalKind === 'string')
    || fn.cAbi.returns.abiKind === 'string');
  context.publicOwnerModels = isV2
    ? buildPublicOwnerModels(context.functions, context.namedTypeModels, { ...v2PublicTypeBindings, moduleName })
    : [];
  for (const owner of context.publicOwnerModels) {
    owner.resourceOperationFriends = context.functions
      .filter((fn) => fn.operationSdkProjection?.cppResourceOwners?.includes(owner.owner))
      .map((fn) => ({
        cppNamespace: fn.publicOwner.split('.').slice(0, -1).join('::'),
        className: fn.operationSdkProjection.className,
      }));
  }
  context.cppSdkDeclarationModels = isV2 ? sortPublicOwnerModelsForCpp(context.publicOwnerModels) : [];
  context.hasCppTargetDiagnostics = context.cppSdkDeclarationModels.some((owner) => owner.hasCppTargetDiagnostics === true);
  context.tsSdkOwnerParts = buildTsSdkOwnerParts(context.publicOwnerModels, {
    moduleName,
    wasmBinaryUnit: context.wasmBinaryUnit,
    wasmAssetName: context.wasmAssetName,
    canonicalJsonTypesLiteral: buildCanonicalJsonTypesLiteral(idl.types ?? {}),
  });
  context.cppSpanInclude = deriveCppSpanInclude(context.publicOwnerModels);
  context.cppFunctionalInclude = deriveCppFunctionalInclude(context.publicOwnerModels);
  context.v2Projection = isV2 ? buildV2Projection(context.functions) : null;
  context.usesSetValue = isV2 && usesSetType(idl.types ?? {}, context.functions);
  context.cppSetInclude = context.usesSetValue ? '\n#include <set>' : '';
  context.cppCanonicalSetCodec = isV2 && context.usesSetValue ? buildCppCanonicalSetCodec() : '';
  if (isV2) {
    validateV2CAbiSurface(context, failures, generatedCSymbols ?? createGeneratedCSymbolRegistry());
  }
  context.resultModelList = context.functions.map((fn) => fn.cAbi?.sdk?.resultModel).filter(Boolean);
  context.tsDtoTypeImportList = buildTsDtoTypeImportList(context, failures);
  const scalarModels = context.functions.flatMap((fn) => [
    ...(fn.cAbi?.params ?? []),
    ...(fn.cAbi?.explicitOutParams ?? []),
    fn.cAbi?.returns,
  ]).filter((model) => model?.abiKind === 'scalar');
  context.usesFloatScalar = scalarModels.some((model) => model.scalarDescriptor?.float);
  const scalarTypeNames = [
    ...context.enumTypeModelList.map((model) => model.name),
    ...context.resultModelList.map((model) => model.name),
  ];
  const enumRuntimeNames = context.enumTypeModelList.flatMap((model) => [model.name, `assert${model.name}`]);
  const resultTypeNames = context.resultModelList.map((model) => `type ${model.name}`);
  context.tsScalarTypeImport = scalarTypeNames.length > 0
    ? `\nimport { ${[...enumRuntimeNames, ...resultTypeNames].join(', ')} } from './${sdkSurface}Types';`
    : '';
  const cppTypeSidecarRequired = context.deliveryProfile !== 'test_fixture'
    && (scalarTypeNames.length > 0 || context.namedTypeModelList.length > 0);
  context.cppTypeSidecarInclude = cppTypeSidecarRequired ? `\n#include "${sdkSurface}Types.hpp"` : '';
  context.cppEnumSupportInclude = context.enumTypeModelList.length > 0 ? '\n#include <stdexcept>' : '';
  context.cppV2SupportCode = isV2 ? buildV2CppCanonicalSupport(context) : '';
  context.cppSdkPrivateSupportInclude = '';
  context.nativeExportSurface = buildNativeExportSurface({
    moduleName,
    isFoundation,
    functions: context.functions,
    foundationSymbols: context.foundationSymbols,
  });
  context.canonicalJsonTypesLiteral = buildCanonicalJsonTypesLiteral(idl.types ?? {});
  context.usesCanonicalJson = context.functions.some((fn) => functionUsesCanonicalJson(fn));
  context.tsSdkRuntimeImportNames = context.usesCanonicalJson
    ? 'loadOfslWasm, OFSLError, encodeOfslCanonicalJson, decodeOfslCanonicalJson'
    : 'loadOfslWasm, OFSLError';
  context.typescriptInlinePreamble = context.usesCanonicalJson
    ? buildTypescriptInlinePreamble(context.namedTypeModels, 'ts', context.canonicalJsonTypesLiteral, moduleName)
    : '';
  context.cppMatrixMain = buildCppMatrixMainModel(context);

  context.cFunctionPrototype = (fn) => cFunctionPrototype(fn, context);
  context.cFunctionSignature = (fn) => cFunctionSignature(fn, context);
  context.cErrorMacro = (error) => cErrorMacro(error, context);
  context.cErrorCode = (error) => `-${context.moduleBase + error.value}`;
  context.cErrorConstant = (errorName) => cErrorConstant(errorName, context);

  return context;
}

function buildFoundationSymbolModel(symbol) {
  const cName = symbol?.v2?.cSymbol ?? symbol.name;
  return {
    ...symbol,
    cName,
    cDeclaration: `${foundationCType(symbol.result)} ${cName}(${symbol.params.length === 0
      ? 'void'
      : symbol.params.map((param) => `${foundationCType(param)}${foundationPointerSuffix(param)} ${toSnakeCase(param.name)}`).join(', ')})`,
  };
}

function normalizePackageApiTemplatePath(apiPath, failures) {
  const normalizedPath = typeof apiPath === 'string' ? apiPath.replaceAll('\\', '/') : '';
  const segments = normalizedPath.split('/');
  if (/(?:\$[A-Za-z_][A-Za-z0-9_]*|\$\{[^}]+\}|%[A-Za-z_][A-Za-z0-9_]*%)/u.test(normalizedPath) || segments.some((segment) => (
    segment.length === 0 || segment === '.' || segment === '..'
    || /[. ]$/u.test(segment) || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/iu.test(segment)
    || /[\u0000-\u001f<>:"|?*]/u.test(segment)
  )) || normalizedPath.startsWith('/') || /^[A-Za-z]:/u.test(normalizedPath) || !normalizedPath.endsWith('.json')) {
    failures.push('openfsn.package.json api 必须是包内安全 .json 路径');
    return 'docs/api/base.api.json';
  }
  return normalizedPath;
}

function foundationCType(value) {
  if (value.type === 'pointer') {
    const pointee = value.pointee === 'uint8' ? 'uint8_t' : 'void';
    return `${pointee}*`;
  }
  const types = {
    void: 'void',
    status: 'ofsn_status_t',
    cstring: 'const char*',
    int32: 'int32_t',
    uint32: 'uint32_t',
    uint64: 'uint64_t',
    uint8: 'uint8_t',
    version: 'ofsn_version_t',
    capability: 'ofsn_capability_t',
  };
  return types[value.type] ?? 'void';
}

function foundationPointerSuffix(value) {
  if (value.type === 'pointer') return '';
  return value.ownership === 'borrow' ? '*' : '';
}

function functionUsesCanonicalJson(fn) {
  const cAbi = fn?.cAbi;
  return cAbi?.returns?.abiKind === 'utf8_json'
    || (cAbi?.params ?? []).some((param) => param.abiKind === 'utf8_json');
}

export function buildExceptionAdapterCode({
  exceptionAdapters = [],
  moduleName,
  context,
}) {
  if (!exceptionAdapters || exceptionAdapters.length === 0) {
    return '';
  }
  return exceptionAdapters
    .map((adapter) => `  } catch (const ofsl::${moduleName}::${adapter.className}&) {\r\n    return ${cErrorConstant(adapter.errorName, context)};`)
    .join('\r\n');
}

export function buildExceptionAdapters({ allErrors = [], functions = [] }) {
  const used = new Set();
  const adapters = [];
  const usedErrors = [];
  for (const fn of functions) {
    for (const errorName of fn.errors ?? []) {
      if (typeof errorName !== 'string') {
        continue;
      }
      if (!used.has(errorName)) {
        usedErrors.push(errorName);
        used.add(errorName);
      }
    }
  }

  if (usedErrors.length === 0) {
    return [];
  }

  for (const errorName of usedErrors) {
    const error = allErrors.find((item) => item.name === errorName);
    if (!error || typeof error.name !== 'string') continue;
    adapters.push({
      errorName: error.name,
      className: toPascalCase(error.name.toLowerCase()),
    });
  }

  // 按 errors.values 的声明顺序输出异常映射，保证与历史产物排序一致且可复现。
  const ordered = [];
  const seen = new Set();
  for (const declared of allErrors) {
    if (!declared || typeof declared.name !== 'string') {
      continue;
    }
    // NOT_INITIALIZED 由 Core requireInitialized() 抛出，须映射到模块本地码，即使未出现在 fn.errors。
    const alwaysMap = declared.name === 'NOT_INITIALIZED';
    if ((!used.has(declared.name) && !alwaysMap) || seen.has(declared.name)) {
      continue;
    }
    ordered.push(declared);
    seen.add(declared.name);
  }

  if (ordered.length > 0) {
    adapters.length = 0;
    for (const error of ordered) {
      adapters.push({
        errorName: error.name,
        className: toPascalCase(error.name.toLowerCase()),
      });
    }
  }

  return adapters;
}

export function attachCAbiModel(fn, ctx, failures = []) {
  const cName = fn?.cSymbol;
  const requirements = permissionRequirements(fn.attributes, ctx.idl.idlVersion);
  if (!Array.isArray(requirements)) failures.push(`${cName}: requires 与 IDL 显式格式不匹配`);
  const requires = Array.isArray(requirements) ? [...requirements] : [];
  const requiresAuth = requires.length > 0;
  const typeContext = {
    failures,
    fnName: fn.name ?? 'operate',
    sdkTargetIds: ctx.sdkTargetIds ?? [],
    types: ctx.idl?.types ?? {},
    callbackTypeModels: ctx.callbackTypeModelList ?? [],
    resourceModels: ctx.resourceModels ?? [],
    cPrefix: ctx.cPrefix,
    constantPrefix: `OFSN_${ctx.moduleName?.toUpperCase()}`,
  };
  const allParams = (fn.params ?? []).map((param) => buildCAbiParam(param, {
    ...typeContext,
    position: 'params',
    path: `services.${ctx.serviceName}.functions.${fn.name}.params.${param?.name ?? 'unknown'}`,
  }));
  if (requiresAuth && allParams.some((param) => param.name === 'context')) {
    failures.push(`services.${ctx.serviceName}.functions.${fn.name}: 参数名 context 与隐式权限上下文参数冲突`);
  }
  const returns = buildCAbiReturn(fn.returns, {
    ...typeContext,
    position: 'returns',
    path: `services.${ctx.serviceName}.functions.${fn.name}.returns`,
  });
  const params = allParams.filter((param) => param.direction !== 'out');
  const explicitOutParams = allParams.filter((param) => param.direction === 'out');
  // WHY：固定把权限载体放在首位，避免 owner 形态改变公开 ABI 的参数位置。
  const contextParameterIndex = requiresAuth ? 0 : null;
  const contextDeclarationIndex = requiresAuth ? 0 : null;
  const inputDeclarations = params.flatMap((param) => param.cDecls);
  const prototypeParams = [...inputDeclarations];
  if (requiresAuth) prototypeParams.splice(contextDeclarationIndex, 0, 'const ofsn_context_t* context');
  prototypeParams.push(...explicitOutParams.flatMap((param) => param.cDecls), ...returns.cDecls);
  const cAbi = {
    cName,
    requiresAuth,
    contextParameterIndex,
    contextDeclarationIndex,
    requires,
    resourceCompanion: fn.resourceCompanion ?? null,
    params,
    explicitOutParams,
    returns,
    inputParam: params[0] ?? buildCAbiParam({ name: 'payload', type: { type: 'bytes' } }, typeContext),
    outParams: [...explicitOutParams.flatMap((param) => param.cDecls), ...returns.cDecls],
  };
  const canonicalResourceCreate = ctx.resourceModels?.find((resource) => resource.lifecycle?.create === fn.name);
  const resourceDestroy = ctx.resourceModels?.find((resource) => resource.lifecycle?.destroy === fn.name);
  const resourceOwnerCleanup = ctx.resourceModels?.find((resource) => resource.lifecycle?.ownerCleanup === fn.name);
  const resourceCreate = canonicalResourceCreate ?? (!resourceDestroy && returns.abiKind === 'resource'
    ? ctx.resourceModels?.find((resource) => resource.name === returns.resourceName)
    : null);
  cAbi.resourceLifecycle = resourceCreate ? 'create' : resourceDestroy || (fn.resourceCompanion?.resource === 'handle' && fn.publicVerb === 'close') ? 'destroy' : resourceOwnerCleanup ? 'ownerCleanup' : null;
  if (resourceCreate || resourceDestroy) {
    const resource = resourceCreate ?? resourceDestroy;
    cAbi.resourceLifecycleResourceName = resource.name;
  }
  cAbi.prototypeParams = prototypeParams;
  cAbi.prototype = `ofsn_status_t ${cAbi.cName}(${cAbi.prototypeParams.join(', ') || (resourceOwnerCleanup ? 'void' : '')});`;
  cAbi.signature = cAbi.prototype.replace(/;$/, '');
  cAbi.legacySingleBytes =
    params.length === 1
    && params[0].abiKind === 'bytes'
    && returns.abiKind === 'bytes'
    && !returns.isOptionalReturn;
  cAbi.probeEmptyOutput = inferProbeEmptyOutput(fn, cAbi);
  const operationalCurrentGlue = ctx.coreBinding === 'generated_core_anchor'
    && typeof fn.generatedCoreAnchor === 'string';
  // WHY：只有当前 IDL 显式声明的 Core anchor 可生成可执行 C ABI 胶水。
  cAbi.glueBody = operationalCurrentGlue
    ? buildCAbiGlueBody({ fn, cAbi, context: ctx })
    : '';
  cAbi.sdk = buildSdkMethodModel(fn, cAbi, ctx);
  fn.cAbi = cAbi;
  return cAbi;
}

function inferProbeEmptyOutput(fn, cAbi) {
  if (!cAbi.legacySingleBytes || cAbi.returns.abiKind !== 'bytes') {
    return Boolean(fn?.attributes?.empty_output);
  }
  // 恒空 ack 型 API 必须由契约显式标记，避免探针重复执行副作用。
  if (fn?.attributes?.empty_output === true) {
    return true;
  }
  const emptyAckOutput = new Set(['secureSet', 'secureDelete']);
  return emptyAckOutput.has(fn.name ?? '');
}

export function buildCAbiParam(param, options = {}) {
  const name = param?.name ?? 'payload';
  const direction = param?.direction === 'out' ? 'out' : 'in';
  const baseCName = toSnakeCase(name);
  const cName = direction === 'out' ? `out_${baseCName}` : baseCName;
  const abiKind = resolveAbiKind(param?.type, options);
  const logicalType = buildLogicalType(param?.type, {
    failures: options.failures,
    path: options.path,
    scope: 'direct',
    types: options.types,
  });
  const publicTypes = derivePublicTypes(logicalType, options.types, options.sdkTargetIds);
  const primitiveDescriptor = generatorPrimitiveDescriptor(logicalType?.type);
  const enumDefinition = options.types?.[logicalType?.type];
  const enumModel = enumDefinition?.kind === 'enum'
    ? buildNamedTypeModels({ [logicalType.type]: enumDefinition }, options.sdkTargetIds, options.failures, {
      cPrefix: options.cPrefix ?? 'ofsn_module',
      constantPrefix: options.constantPrefix ?? String(options.cPrefix ?? 'ofsn_module').toUpperCase(),
    })[logicalType.type]
    : null;
  if (abiKind === 'void') {
    options.failures?.push(`${options.path ?? name}: void is not allowed as a function parameter`);
  }
  if (options.position === 'params' && !['bytes', 'string', 'utf8_json', 'scalar', 'resource', 'callback', 'union'].includes(abiKind)) {
    options.failures?.push(`${options.path ?? name}: ${describeUnsupportedAbiKind(abiKind)} parameter is not supported by the generated C ABI / SDK bridge yet`);
  }
  if (abiKind.startsWith('unsupported_')) {
    options.failures?.push(`${options.path ?? name}: ${describeUnsupportedAbiKind(abiKind)} is not supported by the generated C ABI / SDK bridge yet`);
  }
  if (abiKind === 'bytes' && direction === 'out') {
    return { name, cName, direction, abiKind, logicalType, publicTypes, marshalKind: 'buffer',
      cDecls: [`uint8_t* ${cName}_buf`, `uint64_t ${cName}_cap`, `uint64_t* ${cName}_len`] };
  }
  if (abiKind === 'scalar') {
    const cType = enumModel?.cType ?? primitiveDescriptor?.cType ?? 'int32_t';
    return {
      name, cName, direction, abiKind, logicalType, publicTypes, ownership: param?.type?.ownership ?? null,
      marshalKind: 'scalar',
      scalarDescriptor: primitiveDescriptor ?? { name: logicalType.type, cType, width: 32, signed: true, float: false, targets: publicTypes },
      enumModel,
      cppValueName: baseCName,
      isBufferInput: false,
      cDecls: [`${cType}${direction === 'out' ? '*' : ''} ${cName}`],
    };
  }
  if (abiKind === 'string') {
    return {
      name,
      cName,
      direction,
      abiKind,
      marshalKind: 'string',
      logicalType,
      publicTypes,
      ownership: param?.type?.ownership ?? null,
      cppValueName: `${cName}_input`,
      isBufferInput: true,
      cInputPointerType: 'char',
      cDecls: [`const char* ${cName}`, `uint64_t ${cName}_len`],
    };
  }
  if (abiKind === 'resource') {
    const resourceName = logicalType?.type ?? param?.type?.type;
    const resource = options.resourceModels?.find((item) => item.name === resourceName);
    if (!resource) {
      options.failures?.push(`${options.path ?? name}: resource ${resourceName} is not declared`);
    }
    return {
      name,
      cName,
      direction,
      abiKind,
      marshalKind: 'resource',
      resourceName,
      logicalType,
      publicTypes,
      ownership: param?.type?.ownership ?? null,
      cppValueName: cName,
      isBufferInput: false,
      cDecls: [`${resource?.cType ?? 'void'}* ${cName}`],
    };
  }
  if (abiKind === 'callback') {
    const callbackModel = options.callbackTypeModels?.find((item) => item.name === logicalType?.type);
    if (!callbackModel) options.failures?.push(`${options.path ?? name}: callback ${logicalType?.type} is not declared`);
    return {
      name,
      cName,
      direction,
      abiKind,
      marshalKind: 'callback',
      logicalType,
      publicTypes,
      ownership: param?.type?.ownership ?? null,
      cppValueName: `${cName}_input`,
      isBufferInput: false,
      callbackModel,
      callbackBridgeConstruction: callbackModel?.bridgeConstruction?.(cName, `${cName}_input`) ?? '',
      callbackEnvelopeInitialization: callbackModel?.envelopeInitialization?.(cName) ?? '',
      cDecls: [
        `${callbackModel?.fnType ?? 'void*'} ${cName}`,
        `${callbackModel?.releaseType ?? 'void*'} ${cName}_release`,
        `void* ${cName}_user_data`,
      ],
    };
  }
  if (abiKind === 'union') {
    const unionModel = buildNamedTypeModels(
      options.types,
      options.sdkTargetIds,
      options.failures,
      {
        cPrefix: options.cPrefix ?? 'ofsn_module',
        constantPrefix: options.constantPrefix ?? String(options.cPrefix ?? 'ofsn_module').toUpperCase(),
      },
    )[logicalType.type];
    return {
      name,
      cName,
      direction,
      abiKind,
      marshalKind: 'union',
      logicalType,
      publicTypes,
      unionModel,
      ownership: param?.type?.ownership ?? null,
      cppValueName: `${cName}_wire`,
      isBufferInput: true,
      infoCName: `${cName}_info_json`,
      payloadCName: 'payload',
      cDecls: [
        `const uint8_t* ${cName}_info_json`,
        `uint64_t ${cName}_info_json_len`,
        'const uint8_t* payload',
        'uint64_t payload_len',
      ],
    };
  }
  return {
    name,
    cName,
    direction,
    abiKind,
    marshalKind: 'buffer',
    logicalType,
    publicTypes,
    ownership: param?.type?.ownership ?? null,
    cppValueName: `${cName}_input`,
    isBufferInput: true,
    cInputPointerType: 'uint8_t',
    cDecls: [`const uint8_t* ${cName}`, `uint64_t ${cName}_len`],
  };
}

export function buildCAbiReturn(typeRef = { type: 'void' }, options = {}) {
  const logicalType = buildLogicalType(typeRef, {
    failures: options.failures,
    path: options.path,
    scope: 'direct',
    types: options.types,
  });
  const isOptionalReturn = logicalType?.type === 'optional';
  const transportTypeRef = isOptionalReturn ? logicalType.item : logicalType;
  const abiKind = resolveAbiKind(transportTypeRef, options);
  const publicTypes = derivePublicTypes(logicalType, options.types, options.sdkTargetIds);
  const primitiveDescriptor = generatorPrimitiveDescriptor(transportTypeRef?.type);
  const enumDefinition = options.types?.[transportTypeRef?.type];
  const enumModel = enumDefinition?.kind === 'enum'
    ? buildNamedTypeModels({ [transportTypeRef.type]: enumDefinition }, options.sdkTargetIds, options.failures, {
      cPrefix: options.cPrefix ?? 'ofsn_module',
      constantPrefix: options.constantPrefix ?? String(options.cPrefix ?? 'ofsn_module').toUpperCase(),
    })[transportTypeRef.type]
    : null;
  if (abiKind.startsWith('unsupported_')) {
    options.failures?.push(`${options.path ?? 'returns'}: ${describeUnsupportedAbiKind(abiKind)} is not supported by the generated C ABI / SDK bridge yet`);
  }
  const optionalDecls = isOptionalReturn ? ['int32_t* out_present'] : [];
  if (abiKind === 'void') {
    return {
      abiKind,
      logicalType,
      publicTypes,
      ownership: typeRef?.ownership ?? null,
      isOptionalReturn,
      cDecls: optionalDecls,
    };
  }
  if (abiKind === 'scalar') {
    const cType = enumModel?.cType ?? primitiveDescriptor?.cType ?? 'int32_t';
    return {
      abiKind,
      logicalType,
      publicTypes,
      ownership: typeRef?.ownership ?? null,
      isOptionalReturn,
      scalarDescriptor: primitiveDescriptor ?? { name: transportTypeRef.type, cType, width: 32, signed: true, float: false, targets: publicTypes },
      enumModel,
      cDecls: [`${cType}* out_value`, ...optionalDecls],
    };
  }
  if (abiKind === 'resource') {
    const resourceName = transportTypeRef?.type;
    const resource = options.resourceModels?.find((item) => item.name === resourceName);
    if (!resource) {
      options.failures?.push(`${options.path ?? 'returns'}: resource ${resourceName} is not declared`);
    }
    return {
      abiKind,
      logicalType,
      publicTypes,
      ownership: typeRef?.ownership ?? null,
      isOptionalReturn,
      resourceName,
      cDecls: [`${resource?.cType ?? 'void'}** out_handle`, ...optionalDecls],
    };
  }
  if (abiKind === 'union') {
    const unionModel = buildNamedTypeModels(
      options.types,
      options.sdkTargetIds,
      options.failures,
      {
        cPrefix: options.cPrefix ?? 'ofsn_module',
        constantPrefix: options.constantPrefix ?? String(options.cPrefix ?? 'ofsn_module').toUpperCase(),
      },
    )[transportTypeRef.type];
    return {
      abiKind,
      logicalType,
      publicTypes,
      ownership: typeRef?.ownership ?? null,
      isOptionalReturn,
      unionModel,
      cDecls: [
        'uint8_t* out_frame_info_json',
        'uint64_t out_frame_info_json_cap',
        'uint64_t* out_frame_info_json_len',
        'uint8_t* out_payload',
        'uint64_t out_payload_cap',
        'uint64_t* out_payload_len',
        ...optionalDecls,
      ],
    };
  }
  return {
    abiKind,
    logicalType,
    publicTypes,
    ownership: typeRef?.ownership ?? null,
    isOptionalReturn,
    cDecls: ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len', ...optionalDecls],
  };
}

export function resolveAbiKind(typeRef = {}, options = {}) {
  const type = resolvePrimitiveAliasType(typeRef, options.types)?.type ?? typeRef?.type;
  if (type === 'void') return 'void';
  if (generatorPrimitiveDescriptor(type)?.wireClass === 'scalar') return 'scalar';
  if (type === 'bytes') return 'bytes';
  if (type === 'string') return 'string';
  if (type === 'json_value') return 'utf8_json';
  if (type === 'array' || type === 'set' || type === 'map' || type === 'optional') return 'utf8_json';
  const namedType = options.types?.[type];
  if (namedType?.kind === 'struct') return 'utf8_json';
  if (namedType?.kind === 'enum') return 'scalar';
  if (namedType?.kind === 'resource') return 'resource';
  if (namedType?.kind === 'callback') return 'callback';
  if (namedType?.kind === 'union') return 'union';
  if (type === 'resource') return 'resource';
  if (typeof type !== 'string' || type.length === 0) return 'unsupported_missing';
  if (!namedType) return 'unsupported_unknown';
  return 'utf8_json';
}

function describeUnsupportedAbiKind(abiKind) {
  const labels = {
    utf8_json: 'UTF-8 JSON',
  };
  return labels[abiKind] ?? abiKind.replace(/^unsupported_/, '');
}

export function cFunctionPrototype(fn, ctx) {
  return (fn.cAbi ?? attachCAbiModel(fn, ctx)).prototype;
}

export function cFunctionSignature(fn, ctx) {
  return (fn.cAbi ?? attachCAbiModel(fn, ctx)).signature;
}

export function cErrorMacro(error, ctx) {
  return `OFSN_${ctx.moduleName.toUpperCase()}_ERR_${error.name}`;
}

export function cErrorConstant(errorName, ctx) {
  return `OFSN_${ctx.moduleName.toUpperCase()}_ERR_${errorName}`;
}

function parseSemver(value, failures) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(value ?? '');
  if (!match) {
    failures.push(`openfsn.package.json 中的产品版本不是有效 SemVer：${value ?? '[missing]'}`);
    return [0, 0, 0];
  }
  return match.slice(1, 4).map(Number);
}
