// v2 公开面投影：复用中立 public-surface registry，Generator 只机械 lower，不解释 DSL 或实现 Runtime/Core 语义。
import { buildTsUnionWireCodec, derivePublicTypes, resolvePrimitiveAliasType } from './logical-type-model.mjs';
import { generatorPrimitiveDescriptor } from './primitive-type-projection.mjs';
import { resolveTsSdkDisposeKind } from './emit-context-v2-cabi-surface.mjs';
export { buildTsSdkOwnerParts } from './ts-sdk-owner-parts.mjs';
export {
  buildCppCanonicalSetCodec,
  buildV2Projection,
  createGeneratedCSymbolRegistry,
  isV2CAbiProjectionFunction,
  resolveTsSdkDisposeKind,
  usesSetType,
  validateV2CAbiSurface,
} from './emit-context-v2-cabi-surface.mjs';

const CPP_DIAGNOSTIC_PLATFORMS = [
  ['windows', 'OFSL_PLATFORM_WINDOWS'],
  ['linux', 'OFSL_PLATFORM_LINUX'],
  ['macos', 'OFSL_PLATFORM_MACOS'],
  ['web', 'OFSL_PLATFORM_WEB'],
  ['android', 'OFSL_PLATFORM_ANDROID'],
  ['ios', 'OFSL_PLATFORM_IOS'],
];

// 跨多个独立契约单元共享的 C++ 公开命名空间，禁止向其注入单单元 OFSLError 别名。
const SHARED_MULTI_UNIT_CPP_NAMESPACES = new Set([
  'crypto',
  'crypto::key',
  'platform',
]);

function buildCppTargetDiagnostic(fn) {
  const support = fn?.attributes?.targetSupport;
  if (!support || typeof support !== 'object') return null;
  const unsupportedTargets = [];
  for (const [platform, macro] of CPP_DIAGNOSTIC_PLATFORMS) {
    if (support[platform] !== 'unsupported') continue;
    const rawReason = support[`${platform}Reason`];
    const reason = typeof rawReason === 'string' && rawReason.trim().length > 0
      ? rawReason.trim()
      : 'unsupported on target';
    const message = `unsupported on ${platform}: ${reason}`;
    unsupportedTargets.push({
      platform,
      macro,
      reason,
      messageLiteral: JSON.stringify(message),
    });
  }
  return unsupportedTargets.length > 0 ? { unsupportedTargets } : null;
}

export function buildPublicOwnerModels(functions = [], types = {}, options = {}) {
  const byOwner = new Map();
  const publicTypeBindings = buildV2PublicTypeBindingMap(types, options);
  const cppNamedTypeNames = buildV2CppNamedTypeNames(types, publicTypeBindings);
  const tsNamedTypeNames = buildV2TsNamedTypeNames(types, publicTypeBindings);
  const cppFieldStorageNames = buildV2CppFieldStorageNames(types, functions);
  for (const fn of functions) {
    if (fn.exposure === 'native_runtime_abi' && ['destroy', 'ownerCleanup'].includes(fn.cAbi?.resourceLifecycle)) continue;
    const owner = typeof fn.publicOwner === 'string' && fn.publicOwner.length > 0 ? fn.publicOwner : null;
    if (!owner) continue;
    const entry = byOwner.get(owner) ?? { functions: [], typeModel: null };
    const sdkSignatureModel = buildSdkSignatureModel(fn, types, cppNamedTypeNames, tsNamedTypeNames, publicTypeBindings, options);
    const cppTargetDiagnostic = buildCppTargetDiagnostic(fn);
    const projections = fn.hasAsyncPublicProjection === true
      ? [
        {
          method: fn.publicMethod,
          sdk: fn.baseSdkProjection,
          isAsyncOperation: false,
          operationModel: null,
          operationSdkProjection: null,
        },
        {
          method: fn.asyncPublicMethod,
          sdk: fn.cAbi?.sdk,
          isAsyncOperation: true,
          operationModel: fn.operationModel,
          operationSdkProjection: fn.operationSdkProjection,
        },
      ]
      : [{
        method: fn.publicMethod,
        sdk: fn.cAbi?.sdk,
        isAsyncOperation: fn.isAsyncOperation === true,
        operationModel: fn.operationModel ?? null,
        operationSdkProjection: fn.operationSdkProjection ?? null,
      }];
    for (const projection of projections) {
      entry.functions.push({
        name: fn.name,
        method: projection.method,
        subject: fn.publicSubject,
        verb: fn.publicVerb,
        cSymbol: fn.cAbi?.cName,
        cAbi: fn.cAbi,
        exposure: fn.exposure,
        sdkSignatureModel,
        cppTargetDiagnostic,
        logicalParamTypes: (fn.params ?? []).map((param) => param.type),
        logicalReturnType: fn.returns ?? { type: 'void' },
        resultModel: sdkSignatureModel.resultModel,
        sdk: projection.sdk ?? null,
        requiresAuth: fn.cAbi?.requiresAuth === true,
        resourceLifecycle: fn.cAbi?.resourceLifecycle ?? null,
        isAsyncOperation: projection.isAsyncOperation,
        isDeferredOperation: projection.isAsyncOperation === true && fn.isDeferredOperation === true,
        operationModel: projection.operationModel ?? null,
        operationSdkProjection: projection.operationSdkProjection ?? null,
      });
    }
    byOwner.set(owner, entry);
  }
  for (const type of Object.values(types)) {
    if (type?.exposure === 'internal') continue;
    const owner = typeof type?.publicOwner === 'string' && type.publicOwner.length > 0 ? type.publicOwner : null;
    if (!owner) continue;
    const entry = byOwner.get(owner) ?? { functions: [], typeModel: null };
    if (entry.typeModel && entry.typeModel.name !== type.name) {
      throw new Error(`v2 public owner maps multiple types: ${owner}`);
    }
    entry.typeModel = {
      ...type,
      fields: (type.fields ?? []).map((field) => ({
        ...field,
        cppName: cppFieldStorageNames.get(`${type.name}.${field.name}`) ?? field.cppName ?? field.name,
        publicTypes: deriveQualifiedPublicTypes(field.logicalType, types, ['ts'], {
          publicTypeBindings, cppNamedTypeNames, tsNamedTypeNames,
        }),
        cppType: qualifyV2CppType(derivePublicTypes(field.logicalType, types, ['cpp_sdk'], {
          compositeWire: true,
          publicTypeBindings,
        }).cpp_sdk ?? 'void', cppNamedTypeNames),
      })),
      variants: (type.variants ?? []).map((variant) => ({
        ...variant,
        fields: (variant.fields ?? []).map((field) => ({
          ...field,
          publicTypes: deriveQualifiedPublicTypes(field.logicalType, types, ['ts'], {
            publicTypeBindings, cppNamedTypeNames, tsNamedTypeNames,
          }),
          cppType: qualifyV2CppType(derivePublicTypes(field.logicalType, types, ['cpp_sdk'], {
            compositeWire: true,
            publicTypeBindings,
          }).cpp_sdk ?? 'void', cppNamedTypeNames),
        })),
      })),
    };
    byOwner.set(owner, entry);
  }
  const entries = [...byOwner.entries()]
    // WHY：公开 owner 的顺序属于可观察投影，必须与输入声明顺序无关。
    .sort(([left], [right]) => compareOrdinal(left, right));
  const cppNamesByNamespace = buildCppNamesByNamespace(types);
  const allFunctions = functions;
  return entries.map(([owner, entry]) => {
      const parts = owner.split('.');
      const typeModel = entry.typeModel;
      const resultProjection = buildOwnerResultModels(owner, typeModel, entry.functions, cppNamesByNamespace);
      const functions = entry.functions
        .map((fn) => {
          const sdkSignatureModel = finalizeSdkSignatureModel(
            fn.sdkSignatureModel,
            resultProjection.byFunction.get(fn.name) ?? null,
          );
          return {
            ...fn,
            cppMethod: projectV2CppIdentifier(fn.method),
            sdkSignatureModel,
            resultModel: fn.operationSdkProjection ? null : resultProjection.byFunction.get(fn.name) ?? null,
          };
        })
        .sort((left, right) => compareOrdinal(String(left.cSymbol), String(right.cSymbol)));
      const resource = typeModel?.kind === 'resource';
      const resourceCompanion = resource ? allFunctions.find((fn) =>
        fn.cAbi?.resourceCompanion?.resource === 'return' && fn.cAbi.returns.resourceName === typeModel.name)?.cAbi.resourceCompanion ?? null : null;
      const usesResourceBinding = resource || functions.some((fn) => (
        fn.cAbi?.returns?.abiKind === 'resource'
        || fn.cAbi?.params?.some((param) => param.abiKind === 'resource')
      ));
      const resourceDestroyFunction = resource
        ? allFunctions.find((fn) => (
          fn.cAbi?.resourceLifecycle === 'destroy'
          && fn.cAbi?.params?.some((param) => param.resourceName === typeModel.name)
        )) ?? null
        : null;
      const resourceFriendClasses = resource
        ? entries
          .filter(([candidateOwner, candidate]) => candidateOwner !== owner && candidate.functions.some((fn) => (
            (fn.sdkSignatureModel.parameters ?? []).some((param) => param.publicOwner === owner)
            || fn.cAbi?.returns?.resourceName === typeModel.name
          )))
          .map(([candidateOwner]) => candidateOwner.split('.').at(-1))
        : [];
      const disposeKind = resolveTsSdkDisposeKind({ resourceCompanion, functions });
      const className = parts.at(-1);
      const cppNamespace = parts.slice(0, -1).join('::');
      const hasStaticStructMethods = typeModel?.kind === 'struct' && functions.length > 0;
      const cppTypeDefinitionGuard = (typeModel?.kind === 'enum'
        || (typeModel?.kind === 'struct' && !hasStaticStructMethods))
        ? `OPENFSN_OFSL_TYPE_${cppNamespace}_${className}_HPP`.replace(/[^A-Za-z0-9_]/gu, '_').toUpperCase()
        : null;
      const cppCallbackTypedef = typeModel?.kind === 'callback'
        ? buildCppCallbackTypedef(typeModel, types, cppNamedTypeNames, publicTypeBindings)
        : null;
      const usesCallbackScope = functions.some((fn) => fn.isDeferredOperation === true);
      const isNetworkServerListenOwner = options.moduleName === 'network_server' && owner === 'network_server.Server';
      return {
        owner,
        className,
        cppNamespace,
        cppTypeDefinitionGuard,
        usesCallbackScope,
        isNetworkServerListenOwner,
        cppCallbackTypedef,
        packageExport: parts.join('/'),
        resource,
        resourceCompanion,
        usesResourceBinding,
        resourceDestroyFunction,
        resourceDestroyCName: resourceDestroyFunction?.cAbi?.cName ?? null,
        hasResourceDestructor: resource && (disposeKind !== null
          || (resourceDestroyFunction !== null && resourceDestroyFunction.cAbi?.requiresAuth !== true)),
        usesExternalResourceDestructor: resource && disposeKind === null
          && resourceDestroyFunction !== null && resourceDestroyFunction.cAbi?.requiresAuth !== true,
        resourceFriendClasses,
        resourceCType: resource ? inferResourceCType(allFunctions, typeModel) : null,
        typeKind: typeModel?.kind ?? null,
        aliasPublicTypes: typeModel?.kind === 'alias'
          ? deriveQualifiedPublicTypes(typeModel.target, types, ['cpp_sdk', 'ts'], {
            publicTypeBindings, cppNamedTypeNames, tsNamedTypeNames,
          })
          : null,
        fields: typeModel?.fields ?? [],
        discriminator: typeModel?.discriminator ?? null,
        variants: typeModel?.variants ?? [],
        cppUnionVariantList: (typeModel?.variants ?? [])
          .map((variant) => `${typeModel.name}${variant.pascalTag}`)
          .join(', '),
        tsUnionWireCodec: buildTsUnionWireCodec(typeModel),
        values: typeModel?.values ?? [],
        hasDispose: disposeKind !== null,
        disposeKind,
        resultModels: resultProjection.models,
        functions,
        hasCppTargetDiagnostics: functions.some((fn) => Boolean(fn.cppTargetDiagnostic)),
        cppTypeDependencies: collectOwnerTypeDependencies(entry, types, owner, publicTypeBindings),
        tsTypeDependencies: collectTsOwnerTypeDependencies(entry, types, owner, publicTypeBindings),
        tsPublicTypeImports: collectTsPublicTypeImports(entry, publicTypeBindings),
      };
    });
}

const CPP_RESERVED_IDENTIFIERS = new Set([
  'alignas', 'alignof', 'and', 'and_eq', 'asm', 'auto', 'bitand', 'bitor', 'bool', 'break',
  'case', 'catch', 'char', 'char8_t', 'char16_t', 'char32_t', 'class', 'compl', 'concept',
  'const', 'consteval', 'constexpr', 'constinit', 'const_cast', 'continue', 'co_await',
  'co_return', 'co_yield', 'decltype', 'default', 'delete', 'do', 'double', 'dynamic_cast',
  'else', 'enum', 'explicit', 'export', 'extern', 'false', 'float', 'for', 'friend', 'goto',
  'if', 'inline', 'int', 'int8_t', 'int16_t', 'int32_t', 'int64_t', 'long', 'mutable',
  'namespace', 'new', 'noexcept', 'not', 'not_eq', 'nullptr', 'operator', 'or', 'or_eq',
  'private', 'protected', 'public', 'reflexpr', 'register', 'reinterpret_cast', 'requires',
  'return', 'short', 'signed', 'sizeof', 'static', 'static_assert', 'static_cast', 'struct',
  'switch', 'synchronized', 'template', 'this', 'thread_local', 'throw', 'true', 'try',
  'typedef', 'typeid', 'typename', 'union', 'unsigned', 'using', 'virtual', 'void', 'volatile',
  'wchar_t', 'while', 'xor', 'xor_eq',
]);

export function projectV2CppIdentifier(value) {
  const identifier = String(value ?? 'value');
  return CPP_RESERVED_IDENTIFIERS.has(identifier) ? `${identifier}_` : identifier;
}

// C++ 成员和静态方法共享同一标识符空间；DSL/TS 保持原名，C++ 仅投影存储名。
export function buildV2CppFieldStorageNames(types = {}, functions = []) {
  const methodsByOwner = new Map();
  for (const fn of functions) {
    if (!fn || fn.action === 'delete' || typeof fn.publicOwner !== 'string' || typeof fn.publicMethod !== 'string') continue;
    const methods = methodsByOwner.get(fn.publicOwner) ?? new Set();
    for (const method of [fn.publicMethod, fn.asyncPublicMethod]) {
      if (typeof method === 'string') methods.add(projectV2CppIdentifier(method));
    }
    methodsByOwner.set(fn.publicOwner, methods);
  }
  const names = new Map();
  for (const [typeName, type] of Object.entries(types)) {
    if (type?.kind !== 'struct') continue;
    const used = new Set(methodsByOwner.get(type.publicOwner) ?? []);
    for (const field of type.fields ?? []) {
      const base = projectV2CppIdentifier(field.cppName ?? field.name);
      let projected = base;
      if (used.has(projected)) projected = `${base}Value`;
      let ordinal = 2;
      while (used.has(projected)) {
        projected = `${base}Value${ordinal}`;
        ordinal += 1;
      }
      used.add(projected);
      names.set(`${typeName}.${field.name}`, projected);
    }
  }
  return names;
}

function inferResourceCType(functions, typeModel) {
  const resourceName = typeModel?.name;
  for (const fn of functions) {
    const returnType = fn.cAbi?.returns?.resourceName;
    if (returnType === resourceName) {
      const declaration = fn.cAbi.returns.cDecls?.find((item) => item.includes('out_handle'));
      const match = /^(.+?)\*\*\s+out_handle$/.exec(declaration ?? '');
      if (match) return match[1];
    }
    const param = fn.cAbi?.params?.find((item) => item.abiKind === 'resource' && item.resourceName === resourceName);
    const match = /^(.+?)\*\s+/.exec(param?.cDecls?.[0] ?? '');
    if (match) return match[1];
  }
  return `ofsn_${String(resourceName ?? 'resource').toLowerCase()}_t`;
}

function buildSdkSignatureModel(fn, types, cppNamedTypeNames, tsNamedTypeNames, publicTypeBindings, options = {}) {
  const ownerType = Object.values(types).find((type) => type?.publicOwner === fn.publicOwner && type?.kind === 'resource') ?? null;
  const inputParameters = (fn.params ?? []).filter((param) => param.direction !== 'out');
  const selfIndex = ownerType
    ? inputParameters.findIndex((param) => param.type?.type === ownerType.name)
    : -1;
  const parameters = inputParameters
    .filter((param, index) => index !== selfIndex && !(fn.resourceCompanion?.resource === 'handle'
      && [fn.resourceCompanion.ownerParameter, fn.resourceCompanion.companionParameter].includes(param.name)))
    .map((param) => buildSdkParameterModel(param, types, cppNamedTypeNames, tsNamedTypeNames, publicTypeBindings, {
      mutableResource: fn.cAbi?.resourceLifecycle === 'destroy',
    }));
  const requiresAuth = fn.cAbi?.requiresAuth === true;
  const moduleName = typeof options?.moduleName === 'string' && options.moduleName.length > 0
    ? options.moduleName
    : String(fn.publicOwner ?? '').split('.')[0];
  const cppContextDeclaration = requiresAuth
    ? 'const ::openfsn::OfslContext& context'
    : null;
  const tsContextDeclaration = requiresAuth ? 'context: OfslContext' : null;
  const resultModel = buildSdkResultModel(fn, types, cppNamedTypeNames, tsNamedTypeNames, publicTypeBindings);
  const directReturn = resultModel
    ? { cpp: resultModel.name, ts: resultModel.name }
    : buildSdkTypeModel(fn.returns ?? { type: 'void' }, types, cppNamedTypeNames, tsNamedTypeNames, { publicTypeBindings });
  const isDestroy = fn.cAbi?.resourceLifecycle === 'destroy'
    && fn.publicMethod === 'dispose'
    && fn.cAbi?.requiresAuth !== true;
  const isNetworkServerListen = moduleName === 'network_server'
    && fn.publicOwner === 'network_server.Server' && fn.publicMethod === 'listen';
  const cppOptionalItemType = !resultModel && fn.returns?.type === 'optional'
    ? buildSdkTypeModel(fn.returns.item, types, cppNamedTypeNames, tsNamedTypeNames, { publicTypeBindings }).cpp
    : directReturn.cpp;
  const cppReturnType = formatCppSdkReturnType(directReturn.cpp, { isDestroy, isNetworkServerListen });
  const callbackParam = parameters.find((param) => types[param.logicalType?.type]?.kind === 'callback') ?? null;
  const isCallbackRegistration = callbackParam !== null
    && fn.cAbi?.resourceLifecycle === 'create'
    && fn.cAbi?.returns?.abiKind === 'resource';
  const cppCallbackDecl = isCallbackRegistration
    ? {
      contextPrefix: cppContextDeclaration ? `${cppContextDeclaration}, ` : '',
      callbackType: callbackParam.cppType,
      releaseType: `${callbackParam.cppType}Release`,
      paramName: callbackParam.name,
    }
    : null;
  const returnsOwner = ownerType !== null && fn.returns?.type === ownerType.name;
  const cppTargetDiagnostic = buildCppTargetDiagnostic(fn);
  return {
    parameters,
    cppParamList: [cppContextDeclaration, ...parameters.map((param) => param.cppDeclaration)].filter(Boolean).join(', '),
    tsParamList: [tsContextDeclaration, ...parameters.map((param) => param.tsDeclaration)].filter(Boolean).join(', '),
    cppReturnType,
    cppValueType: directReturn.cpp,
    cppOptionalItemType,
    isNetworkServerListen,
    isCallbackRegistration,
    cppCallbackDecl,
    tsReturnType: directReturn.ts,
    resultModel,
    cppTargetDiagnostic,
    ownerType: ownerType?.name ?? null,
    publicOwner: ownerType?.publicOwner ?? null,
    strippedPhysicalSelf: selfIndex !== -1,
    requiresAuth,
    isDestroy,
    isStatic: ownerType === null || selfIndex === -1,
    isResourceFactory: ownerType !== null && selfIndex === -1 && returnsOwner,
  };
}

function formatCppSdkReturnType(valueType, { isDestroy = false, isNetworkServerListen = false } = {}) {
  if (isDestroy) return 'void';
  if (isNetworkServerListen) return 'NetworkServerListenResult';
  if (valueType === 'void') return '::openfsn::Status';
  return `::openfsn::Result<${valueType}>`;
}

function finalizeSdkSignatureModel(signature, projectedResult) {
  if (!projectedResult) return signature;
  return {
    ...signature,
    cppValueType: projectedResult.cppName,
    cppOptionalItemType: projectedResult.cppName,
    cppReturnType: formatCppSdkReturnType(projectedResult.cppName, {
      isDestroy: signature.isDestroy,
      isNetworkServerListen: signature.isNetworkServerListen,
    }),
    tsReturnType: projectedResult.name,
    resultModel: projectedResult,
  };
}

function buildSdkParameterModel(param, types, cppNamedTypeNames, tsNamedTypeNames, publicTypeBindings, { mutableResource = false } = {}) {
  const logicalType = param.type ?? { type: 'invalid' };
  const type = buildSdkTypeModel(logicalType, types, cppNamedTypeNames, tsNamedTypeNames, { input: true, publicTypeBindings });
  const resource = types[logicalType.type]?.kind === 'resource';
  const passByValue = isCppPassByValueInput(logicalType, types);
  const cppDeclaration = resource
    ? `${mutableResource ? '' : 'const '}${type.cpp}& ${param.name}`
    : passByValue
      ? `${type.cpp} ${param.name}`
      : `const ${type.cpp}& ${param.name}`;
  return {
    name: param.name,
    logicalType,
    physicalType: logicalType.type,
    publicOwner: resource ? types[logicalType.type]?.publicOwner ?? null : null,
    cppType: type.cpp,
    cppDeclaration,
    tsDeclaration: `${param.name}: ${type.ts}`,
  };
}

function isCppPassByValueInput(typeRef, types) {
  const resolved = resolvePrimitiveAliasType(typeRef, types)?.type ?? typeRef?.type;
  if (['bool', 'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64', 'float32', 'float64', 'string', 'bytes'].includes(resolved)) {
    return true;
  }
  const kind = types[resolved]?.kind;
  return kind === 'enum' || kind === 'callback';
}

function buildCppCallbackTypedef(typeModel, types, cppNamedTypeNames, publicTypeBindings) {
  const paramList = (typeModel.params ?? []).map((param) => {
    const resolved = resolvePrimitiveAliasType(param.type, types)?.type ?? param.type?.type;
    if (resolved === 'bytes') return `::openfsn::ByteSpan ${param.name}`;
    if (resolved === 'string') return `::openfsn::StringView ${param.name}`;
    const projected = buildSdkTypeModel(param.type, types, cppNamedTypeNames, new Map(), { input: true, publicTypeBindings });
    return `${projected.cpp} ${param.name}`;
  });
  const returnProjected = buildSdkTypeModel(typeModel.returns, types, cppNamedTypeNames, new Map(), { publicTypeBindings });
  return {
    fnParams: ['void* user_data', ...paramList, `${returnProjected.cpp}* out_result`].join(', '),
  };
}

function buildSdkResultModel(fn, types, cppNamedTypeNames, tsNamedTypeNames, publicTypeBindings) {
  if (fn.resourceCompanion?.resource === 'return') return null;
  const outputs = (fn.params ?? []).filter((param) => param.direction === 'out');
  if (outputs.length === 0) return null;
  return {
    name: `${toPascalIdentifier(fn.name)}Result`,
    fields: outputs.map((param) => {
      const type = buildSdkTypeModel(param.type, types, cppNamedTypeNames, tsNamedTypeNames, { publicTypeBindings });
      return {
        name: param.name,
        logicalType: param.type,
        publicTypes: { ts: type.ts, cpp_sdk: type.cpp },
        cppType: type.cpp,
      };
    }),
  };
}

function buildSdkTypeModel(typeRef, types, cppNamedTypeNames, tsNamedTypeNames, { input = false, publicTypeBindings = new Map() } = {}) {
  const type = typeRef?.type;
  const resolvedPrimitive = resolvePrimitiveAliasType(typeRef, types)?.type ?? type;
  if (input && resolvedPrimitive === 'bytes') {
    const publicTs = publicTypeBindings.get(type)?.targets?.ts ?? 'Uint8Array';
    return { cpp: '::openfsn::ByteSpan', ts: publicTs };
  }
  if (input && resolvedPrimitive === 'string') {
    const publicTs = publicTypeBindings.get(type)?.targets?.ts ?? 'string';
    return { cpp: '::openfsn::StringView', ts: publicTs };
  }
  const publicTypes = derivePublicTypes(typeRef, types, ['cpp_sdk', 'ts'], {
    compositeWire: true,
    publicTypeBindings,
  });
  if (publicTypes.cpp_sdk === 'invalid' || publicTypes.ts === 'invalid') {
    throw new Error(`v2 SDK signature has no public type mapping: ${type ?? '[missing]'}`);
  }
  return {
    cpp: qualifyV2CppType(publicTypes.cpp_sdk, cppNamedTypeNames),
    ts: qualifyV2TsType(publicTypes.ts, tsNamedTypeNames),
  };
}

export function buildCppCallbackScopeFriendsByNamespace(models = []) {
  const byNamespace = new Map();
  for (const owner of models) {
    const cppNamespace = owner.cppNamespace ?? '';
    for (const fn of owner.functions ?? []) {
      const className = fn.operationSdkProjection?.className;
      if (fn.isAsyncOperation !== true || typeof className !== 'string' || className.length === 0) continue;
      const friends = byNamespace.get(cppNamespace) ?? new Map();
      friends.set(className, { className });
      byNamespace.set(cppNamespace, friends);
    }
  }
  return new Map([...byNamespace].map(([cppNamespace, friends]) => [
    cppNamespace,
    [...friends.values()].sort((left, right) => compareOrdinal(left.className, right.className)),
  ]));
}

export function sortPublicOwnerModelsForCpp(models = []) {
  const ordered = topologicallySortModels(
    models,
    (model) => model.owner,
    (model) => model.cppTypeDependencies ?? [],
    'v2 C++ public type dependency',
  );
  const callbackScopeFriendsByNamespace = buildCppCallbackScopeFriendsByNamespace(ordered);
  const callbackScopeNamespaces = new Set();
  return ordered.map((model) => {
    const declaresCallbackScope = !callbackScopeNamespaces.has(model.cppNamespace);
    callbackScopeNamespaces.add(model.cppNamespace);
    return {
      ...model,
      declaresCallbackScope,
      callbackScopeFriends: callbackScopeFriendsByNamespace.get(model.cppNamespace) ?? [],
    };
  });
}

export function sortNamedTypeModelsForCpp(namedTypeModels = {}) {
  const models = Object.values(namedTypeModels).filter(isStructNamedTypeModel);
  const byName = new Map(models.map((model) => [model.name, model]));
  return topologicallySortModels(
    models,
    (model) => model.name,
    (model) => collectNamedTypeDependencies(model, byName),
    'v2 C++ named type dependency',
  );
}

function buildV2PublicTypeBindingMap(types = {}, options = {}) {
  const bindings = new Map();
  for (const binding of [...(options.canonicalTypeBindings ?? []), ...(options.familyValueBindings ?? [])]) {
    if (!types[binding.wireType]) continue;
    bindings.set(binding.wireType, {
      ...binding,
      logicalKind: types[binding.wireType]?.kind ?? null,
      targets: {
        cpp_sdk: `::openfsn::${binding.ownerUnit}::${binding.logicalType}`,
        ts: binding.logicalType,
      },
    });
  }
  return bindings;
}

function buildV2CppNamedTypeNames(types = {}, publicTypeBindings = new Map()) {
  return new Map(Object.entries(types)
    .filter(([, type]) => typeof type?.publicOwner === 'string' && type.publicOwner.length > 0)
    .map(([name, type]) => [name, publicTypeBindings.get(name)?.targets.cpp_sdk
      ?? `::openfsn::${type.publicOwner.split('.').join('::')}`]));
}

function buildV2TsNamedTypeNames(types = {}, publicTypeBindings = new Map()) {
  return new Map(Object.entries(types)
    .filter(([, type]) => typeof type?.publicOwner === 'string' && type.publicOwner.length > 0)
    .map(([name, type]) => [name, publicTypeBindings.get(name)?.targets.ts
      ?? type.publicOwner.split('.').at(-1)]));
}

function deriveQualifiedPublicTypes(typeRef, types, targets, options) {
  const publicTypes = derivePublicTypes(typeRef, types, targets, {
    compositeWire: true,
    publicTypeBindings: options.publicTypeBindings,
  });
  return {
    ...publicTypes,
    ...(publicTypes.cpp_sdk ? { cpp_sdk: qualifyV2CppType(publicTypes.cpp_sdk, options.cppNamedTypeNames) } : {}),
    ...(publicTypes.ts ? { ts: qualifyV2TsType(publicTypes.ts, options.tsNamedTypeNames) } : {}),
  };
}

export function qualifyV2TsTypeForContext(value, types = {}, publicTypeBindings = {}) {
  const bindings = new Map(Object.entries(publicTypeBindings).map(([wireType, logicalType]) => [
    wireType,
    { targets: { ts: logicalType } },
  ]));
  return qualifyV2TsType(value, buildV2TsNamedTypeNames(types, bindings));
}

function buildCppNamesByNamespace(types = {}) {
  const namesByNamespace = new Map();
  for (const type of Object.values(types)) {
    if (typeof type?.publicOwner !== 'string' || type.publicOwner.length === 0) continue;
    const parts = type.publicOwner.split('.');
    const namespace = parts.slice(0, -1).join('::');
    const names = namesByNamespace.get(namespace) ?? new Set();
    names.add(parts.at(-1));
    namesByNamespace.set(namespace, names);
  }
  return namesByNamespace;
}

function qualifyV2CppType(value, namedTypes) {
  let qualified = String(value);
  for (const [name, publicType] of [...namedTypes.entries()].sort(([left], [right]) => right.length - left.length || compareOrdinal(left, right))) {
    qualified = qualified.replace(new RegExp(`\\b${escapeRegExp(name)}\\b`, 'g'), publicType);
  }
  return qualified;
}

function qualifyV2TsType(value, namedTypes = new Map()) {
  let qualified = String(value);
  const names = [...namedTypes.entries()]
    .sort(([left], [right]) => right.length - left.length || compareOrdinal(left, right));
  for (const [name, publicType] of names) {
    qualified = qualified.replace(new RegExp(`\\b${escapeRegExp(name)}\\b`, 'g'), publicType);
  }
  return qualified;
}

function buildOwnerResultModels(owner, typeModel, functions = [], namesByNamespace = new Map()) {
  const models = [];
  const byFunction = new Map();
  const parts = owner.split('.');
  const namespace = parts.slice(0, -1).join('::');
  const names = namesByNamespace.get(namespace) ?? new Set();
  namesByNamespace.set(namespace, names);
  if (typeModel) names.add(parts.at(-1));
  const sorted = [...functions].sort((left, right) => compareOrdinal(String(left.cSymbol), String(right.cSymbol)));
  for (const fn of sorted) {
    if (!fn.resultModel) continue;
    const signature = canonicalResultModelSignature(fn.resultModel);
    const existing = models.find((model) => model.sourceName === fn.resultModel.name && model.signature === signature);
    if (existing) {
      byFunction.set(fn.name, existing);
      continue;
    }
    const baseName = fn.resultModel.name;
    const preferredName = names.has(baseName)
      ? `${owner.split('.').at(-1)}${toPascalIdentifier(fn.method)}${baseName}`
      : baseName;
    const cppName = uniqueCppResultModelName(preferredName, names, owner, fn.method);
    const model = {
      ...fn.resultModel,
      cppName,
      sourceName: baseName,
      signature,
      owner,
      method: fn.method,
    };
    names.add(cppName);
    models.push(model);
    byFunction.set(fn.name, model);
  }
  return {
    byFunction,
    models: models.sort((left, right) => compareOrdinal(left.cppName, right.cppName)),
  };
}

function collectOwnerTypeDependencies(entry, types, owner, publicTypeBindings = new Map()) {
  const dependencies = new Set();
  const visitedNamedTypes = new Set();
  const collect = (typeRef) => collectTypeReferenceOwners(
    typeRef, types, dependencies, visitedNamedTypes, publicTypeBindings,
  );
  collect(entry.typeModel?.target);
  for (const field of entry.typeModel?.fields ?? []) collect(field.logicalType);
  for (const variant of entry.typeModel?.variants ?? []) {
    for (const field of variant.fields ?? []) collect(field.logicalType);
  }
  for (const parameter of entry.typeModel?.params ?? []) collect(parameter.type);
  collect(entry.typeModel?.returns);
  for (const fn of entry.functions) {
    for (const typeRef of fn.logicalParamTypes ?? []) collect(typeRef);
    collect(fn.logicalReturnType);
    for (const field of fn.resultModel?.fields ?? []) collect(field.logicalType);
  }
  dependencies.delete(owner);
  return [...dependencies].sort(compareOrdinal);
}

function collectTsOwnerTypeDependencies(entry, types, owner, publicTypeBindings = new Map()) {
  const dependencies = new Set();
  const visitedNamedTypes = new Set();
  const visit = (typeRef) => collectTsTypeReferenceOwners(
    typeRef, types, dependencies, visitedNamedTypes, publicTypeBindings,
  );
  visit(entry.typeModel?.target);
  for (const field of entry.typeModel?.fields ?? []) visit(field.logicalType);
  for (const variant of entry.typeModel?.variants ?? []) {
    for (const field of variant.fields ?? []) visit(field.logicalType);
  }
  for (const fn of entry.functions) {
    for (const typeRef of fn.logicalParamTypes ?? []) visit(typeRef);
    visit(fn.logicalReturnType);
    for (const field of fn.resultModel?.fields ?? []) visit(field.logicalType);
  }
  dependencies.delete(owner);
  return [...dependencies].sort(compareOrdinal);
}

function collectTypeReferenceOwners(typeRef, types, out, visitedNamedTypes = new Set(), publicTypeBindings = new Map()) {
  if (!typeRef || typeof typeRef !== 'object') return;
  const typeName = typeRef.type;
  if (publicTypeBindings.has(typeName)) return;
  const definition = typeof typeName === 'string' ? types[typeName] : null;
  if (definition?.publicOwner) {
    out.add(definition.publicOwner);
    if (definition.kind === 'callback' && !visitedNamedTypes.has(typeName)) {
      visitedNamedTypes.add(typeName);
      for (const parameter of definition.params ?? []) {
        collectTypeReferenceOwners(parameter.type, types, out, visitedNamedTypes, publicTypeBindings);
      }
      collectTypeReferenceOwners(definition.returns, types, out, visitedNamedTypes, publicTypeBindings);
    }
  }
  collectTypeReferenceOwners(typeRef.items, types, out, visitedNamedTypes, publicTypeBindings);
  collectTypeReferenceOwners(typeRef.item, types, out, visitedNamedTypes, publicTypeBindings);
  collectTypeReferenceOwners(typeRef.value, types, out, visitedNamedTypes, publicTypeBindings);
}

function collectNamedTypeDependencies(model, byName) {
  const dependencies = new Set();
  const visit = (typeRef) => {
    if (!typeRef || typeof typeRef !== 'object') return;
    const dependency = byName.get(typeRef.type);
    if (dependency && dependency.name !== model.name) dependencies.add(dependency.name);
    visit(typeRef.items);
    visit(typeRef.item);
    visit(typeRef.value);
  };
  for (const field of model.fields ?? []) visit(field.logicalType ?? field.type);
  for (const variant of model.variants ?? []) {
    for (const field of variant.fields ?? []) visit(field.logicalType ?? field.type);
  }
  return [...dependencies];
}

function topologicallySortModels(models, keyOf, dependenciesOf, label) {
  const byKey = new Map(models.map((model) => [keyOf(model), model]));
  const ordered = [];
  const visiting = [];
  const visited = new Set();

  function visit(key) {
    if (visited.has(key)) return;
    const cycleIndex = visiting.indexOf(key);
    if (cycleIndex !== -1) {
      throw new Error(`${label} cycle: ${[...visiting.slice(cycleIndex), key].join(' -> ')}`);
    }
    const model = byKey.get(key);
    if (!model) return;
    visiting.push(key);
    for (const dependency of [...new Set(dependenciesOf(model))].sort(compareOrdinal)) visit(dependency);
    visiting.pop();
    visited.add(key);
    ordered.push(model);
  }

  for (const key of [...byKey.keys()].sort(compareOrdinal)) visit(key);
  return ordered;
}

function isStructNamedTypeModel(model) {
  return model?.kind === 'struct' && Array.isArray(model.fields);
}

function collectTsTypeReferenceOwners(typeRef, types, out, visitedNamedTypes, publicTypeBindings = new Map()) {
  if (!typeRef || typeof typeRef !== 'object') return;
  const typeName = typeRef.type;
  if (publicTypeBindings.has(typeName)) return;
  if (typeName === 'array' || typeName === 'set') {
    collectTsTypeReferenceOwners(typeRef.items, types, out, visitedNamedTypes, publicTypeBindings);
    return;
  }
  if (typeName === 'optional') {
    collectTsTypeReferenceOwners(typeRef.item, types, out, visitedNamedTypes, publicTypeBindings);
    return;
  }
  if (typeName === 'map') {
    collectTsTypeReferenceOwners(typeRef.value, types, out, visitedNamedTypes, publicTypeBindings);
    return;
  }
  if (typeof typeName !== 'string' || generatorPrimitiveDescriptor(typeName) || typeName === 'json_value') return;
  const definition = types[typeName];
  if (!definition) {
    throw new Error(`v2 TypeScript SDK references unknown logical type: ${typeName}`);
  }
  const dependencyOwner = definition.publicOwner;
  if (typeof dependencyOwner !== 'string' || dependencyOwner.length === 0) {
    throw new Error(`v2 TypeScript SDK type ${typeName} has no public owner`);
  }
  if (definition.kind !== 'callback') {
    out.add(dependencyOwner);
    return;
  }
  if (visitedNamedTypes.has(typeName)) return;
  visitedNamedTypes.add(typeName);
  for (const parameter of definition.params ?? []) {
    collectTsTypeReferenceOwners(parameter.type, types, out, visitedNamedTypes, publicTypeBindings);
  }
  collectTsTypeReferenceOwners(definition.returns, types, out, visitedNamedTypes, publicTypeBindings);
}

function collectTsPublicTypeImports(entry, publicTypeBindings = new Map()) {
  const imports = new Map();
  const visit = (typeRef) => {
    if (!typeRef || typeof typeRef !== 'object') return;
    const binding = publicTypeBindings.get(typeRef.type);
    if (binding) {
      if (binding.tsModuleSpecifier) {
        const names = imports.get(binding.tsModuleSpecifier) ?? { types: new Set(), values: new Set() };
        names.types.add(binding.logicalType);
        if (binding.logicalKind === 'union') {
          names.values.add(`encode${binding.logicalType}Transport`);
          names.values.add(`decode${binding.logicalType}Transport`);
        }
        imports.set(binding.tsModuleSpecifier, names);
      }
      return;
    }
    visit(typeRef.items);
    visit(typeRef.item);
    visit(typeRef.value);
  };
  for (const field of entry.typeModel?.fields ?? []) visit(field.logicalType);
  for (const variant of entry.typeModel?.variants ?? []) {
    for (const field of variant.fields ?? []) visit(field.logicalType);
  }
  for (const fn of entry.functions) {
    for (const typeRef of fn.logicalParamTypes ?? []) visit(typeRef);
    visit(fn.logicalReturnType);
    for (const field of fn.resultModel?.fields ?? []) visit(field.logicalType);
  }
  return [...imports.entries()]
    .sort(([left], [right]) => compareOrdinal(left, right))
    .map(([moduleSpecifier, names]) => ({
      moduleSpecifier,
      names: [...names.types].sort(compareOrdinal),
      namesList: [...names.types].sort(compareOrdinal).join(', '),
      hasValueNames: names.values.size > 0,
      valueNamesList: [...names.values].sort(compareOrdinal).join(', '),
    }));
}

function canonicalResultModelSignature(model) {
  return JSON.stringify((model.fields ?? []).map((field) => [
    field.name,
    field.logicalType ?? field.publicTypes ?? null,
  ]));
}

function uniqueCppResultModelName(preferredName, names, owner, method) {
  if (!names.has(preferredName)) return preferredName;
  const prefix = `${owner.split('.').at(-1)}${toPascalIdentifier(method)}`;
  let candidate = `${prefix}${preferredName}`;
  let suffix = 2;
  while (names.has(candidate)) candidate = `${prefix}${preferredName}${suffix++}`;
  return candidate;
}

function toPascalIdentifier(value) {
  return String(value ?? '').replace(/(^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, __, letter) => letter.toUpperCase()) || 'Result';
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compareOrdinal(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
