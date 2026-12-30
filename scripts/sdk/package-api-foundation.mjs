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
      const result = { name: fn.resultName, cppName: fn.cppResultType };
      const resultSymbol = buildResultTypeSymbol(context, ownerModel, result, bindings, headerSources, scriptBindings);
      if (resultSymbol) symbols.push(resultSymbol);
    }
  }
  return symbols;
}
