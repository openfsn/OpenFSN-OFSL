// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/package-api-v2
// Foundation 公开方法（含精确 C ABI 与空权限）及 11 个全局错误码的 API catalog v2 符号构建器。
import { buildErrorBindingReferences, formatLogicalTypeName } from './package-api-target-support.mjs';

const FOUNDATION_C_TYPES = {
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

function toSnakeCase(value) {
  return String(value ?? '').replace(/([a-z0-9])([A-Z])/gu, '$1_$2').toLowerCase();
}

function foundationParamCType(param) {
  if (param.type === 'pointer') {
    const pointee = param.pointee === 'uint8' ? 'uint8_t' : 'void';
    return `${pointee}*`;
  }
  const base = FOUNDATION_C_TYPES[param.type] ?? 'void';
  return param.ownership === 'borrow' ? `${base}*` : base;
}

function buildFoundationCAbi(source, cSymbol, references, bindings) {
  const cHeaderBindings = bindings.filter((binding) => (
    binding.language === 'c'
    && binding.format === 'header'
    && references.some((reference) => reference.id === binding.id)
  ));
  const exactHeaderSuffix = typeof source?.header === 'string' && source.header.length > 0
    ? `/ofsn_${source.header}.h`
    : null;
  const exactHeaderFile = exactHeaderSuffix ? exactHeaderSuffix.slice(1) : null;
  const cHeaderBinding = (exactHeaderSuffix
    ? cHeaderBindings.find((binding) => binding.entry === exactHeaderFile || binding.entry.endsWith(exactHeaderSuffix))
    : undefined)
    ?? cHeaderBindings[0];
  const parameters = (source.params ?? []).map((param) => {
    const cName = toSnakeCase(param.name);
    const isPointer = param.type === 'pointer';
    const direction = param.direction === 'out' || (isPointer && param.ownership === 'borrow') ? 'out' : 'in';
    const cDecl = `${foundationParamCType(param)} ${cName}`;
    const logicalType = formatLogicalTypeName(param);
    return {
      name: param.name,
      cName,
      direction,
      cDecls: [cDecl],
      abiKind: isPointer ? 'pointer' : 'scalar',
      marshalKind: isPointer ? 'pointer' : 'scalar',
      ...(logicalType ? { logicalType } : {}),
    };
  });
  const resultType = source.result?.type ?? 'void';
  const returns = resultType === 'cstring'
    ? { abiKind: 'string', cDecls: ['const char*'] }
    : { abiKind: 'void', cDecls: [] };
  const prototype = typeof source.cDeclaration === 'string' && source.cDeclaration.trim().length > 0
    ? `${source.cDeclaration.trim().replace(/;$/u, '')};`
    : `${FOUNDATION_C_TYPES[resultType] ?? 'ofsn_status_t'} ${cSymbol}(${parameters.map((p) => p.cDecls[0]).join(', ') || 'void'});`;
  return {
    cSymbol,
    ...(cHeaderBinding ? { header: cHeaderBinding.entry } : {}),
    prototype,
    contextParameterIndex: null,
    parameters,
    returns,
    asyncKind: 'sync',
  };
}

export function buildFoundationSymbols(context, bindings, wasmExports, headerSources, scriptBindings, {
  matchingBindings, headerHasCFunction, headerHasCppMember, isCppLanguage,
  requireScriptClassMember, buildReference, buildResultTypeSymbol, qualifyCppOwner,
}) {
  const serviceTargetSupport = context.idl?.services?.[context.serviceName ?? 'Foundation']?.attributes?.targetSupport
    ?? { web: 'supported' };
  const owners = new Map();
  for (const source of context.foundationSymbols ?? []) {
    const projection = source?.v2;
    if (projection?.action === 'delete' || projection?.exposure !== 'portable_api' || !projection.publicOwner) continue;
    const sources = owners.get(projection.publicOwner) ?? [];
    sources.push(source);
    owners.set(projection.publicOwner, sources);
  }

  const symbols = [];
  for (const [owner, sources] of owners) {
    const parts = owner.split('.');
    const ownerModel = {
      owner, className: parts.at(-1), cppNamespace: parts.slice(0, -1).join('::'),
    };
    const ownerReferences = new Map();
    for (const source of sources) {
      const cSymbol = source.v2.cSymbol;
      if (typeof cSymbol !== 'string' || cSymbol.length === 0) {
        throw new TypeError(`Foundation 公开符号缺少 canonical v2.cSymbol：${source.name}`);
      }
      if (Object.hasOwn(source, 'cName') && source.cName !== cSymbol) {
        throw new TypeError(`Foundation 机械 cName 与 canonical v2.cSymbol 不一致：${source.name}`);
      }
      const method = source.v2.publicMethod;
      if (typeof method !== 'string' || method.length === 0) {
        throw new TypeError(`Foundation 公开符号缺少 publicMethod：${source.name}`);
      }
      const references = [];
      for (const binding of matchingBindings(context, bindings, 'sdk')) {
        let bindingName = null;
        if (binding.format === 'wasm') {
          if (wasmExports.get(binding.id)?.get(cSymbol) === 'function') bindingName = cSymbol;
        } else if (binding.language === 'c') {
          if (headerHasCFunction(headerSources.get(binding.id), cSymbol)) bindingName = cSymbol;
        } else if (isCppLanguage(binding.language)) {
          const cppOwner = qualifyCppOwner(ownerModel);
          if (headerHasCppMember(headerSources.get(binding.id), ownerModel.className, method)) {
            bindingName = `${cppOwner}::${method}`;
            ownerReferences.set(binding.id, buildReference(binding, cppOwner));
          }
        } else if (binding.language === 'typescript' || binding.language === 'javascript') {
          requireScriptClassMember(scriptBindings, binding, ownerModel.className, method);
          bindingName = `${ownerModel.className}.${method}`;
          ownerReferences.set(binding.id, buildReference(binding, ownerModel.className));
        }
        if (bindingName) references.push(buildReference(binding, bindingName));
      }
      if (references.length > 0) symbols.push({
        id: `ofsl:${context.moduleName}:method:${owner}:${method}:${cSymbol}`,
        kind: 'method',
        name: method,
        owner,
        targetSupport: structuredClone(serviceTargetSupport),
        cAbi: buildFoundationCAbi(source, cSymbol, references, bindings),
        permissions: { requires: { all: [] } },
        bindings: references,
      });
    }
    if (ownerReferences.size > 0) symbols.push({
      id: `ofsl:${context.moduleName}:type:${owner}`,
      kind: 'class',
      name: ownerModel.className,
      owner,
      targetSupport: structuredClone(serviceTargetSupport),
      bindings: [...ownerReferences.values()],
    });

    const sdkOwner = context.foundationSdkOwners?.find((model) => model.owner === owner);
    for (const fn of sdkOwner?.functions ?? []) {
      if (!fn.resultName) continue;
      const result = { name: fn.resultName, cppName: fn.cppResultStructName ?? fn.cppResultType };
      const resultSymbol = buildResultTypeSymbol(context, ownerModel, result, bindings, headerSources, scriptBindings);
      if (resultSymbol) symbols.push(resultSymbol);
    }
  }

  for (const err of context.foundationGlobalErrors ?? []) {
    if (!err || typeof err.name !== 'string' || !Number.isInteger(err.code)) continue;
    const references = buildErrorBindingReferences(context, err.name, bindings, headerSources, {
      matchingBindings,
      buildReference,
    });
    if (references.length === 0) continue;
    const summary = typeof err.message === 'string' && err.message.trim().length > 0 ? err.message.trim() : undefined;
    symbols.push({
      id: `ofsl:${context.moduleName}:error:${err.name}`,
      kind: 'error',
      name: err.name,
      owner: `${context.moduleName}.errors`,
      ...(summary ? { summary } : {}),
      targetSupport: structuredClone(serviceTargetSupport),
      error: {
        module: context.moduleName,
        cMacro: err.name,
        code: err.code,
      },
      bindings: references,
    });
  }
  return symbols;
}
