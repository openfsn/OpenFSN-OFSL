import { buildInputMarshalModels } from './emit-context-sdk-input-marshal.mjs';
import { qualifyV2TsTypeForContext } from './emit-context-v2-projection.mjs';

export function buildV2TsDeferredInvocationProjection({
  fn,
  cAbi,
  context,
  canonicalInputArgs,
  contextArgumentIndex,
  scopeParameterName,
  deferredScopeHelperName,
  scopeInvokerMethodName,
}) {
  const scopeStartArgs = scopeParameterName === null
    ? ['0n', '0n', '0n', '0n']
    : [
      `${scopeParameterName}?.ownerToken ?? 0n`,
      `${scopeParameterName}?.generation ?? 0n`,
      `${scopeParameterName}?.requestToken ?? 0n`,
      `${scopeParameterName}?.causalToken ?? 0n`,
    ];
  const deferredStartArgs = [
    ...(cAbi.requiresAuth ? [canonicalInputArgs[0]] : []),
    ...scopeStartArgs,
    ...(cAbi.requiresAuth ? canonicalInputArgs.slice(1) : canonicalInputArgs),
  ];
  const scopedDispatcherSetup = scopeParameterName === null
    ? ''
    : '    const registeredDispatcher = wasm.deferredDispatcher;\n';
  const ownerClassName = fn.publicOwner.split('.').at(-1);
  const inputParams = buildInputMarshalModels(cAbi.params);
  const ownerType = Object.values(context.namedTypeModels ?? {}).find((type) => (
    type?.kind === 'resource' && type.publicOwner === fn.publicOwner
  ));
  const selfIndex = ownerType
    ? inputParams.findIndex((param) => param.logicalType?.type === ownerType.name)
    : -1;
  const companionInput = cAbi.resourceCompanion?.resource === 'handle' ? cAbi.resourceCompanion : null;
  const hiddenInput = (param) => companionInput && [companionInput.ownerParameter, companionInput.companionParameter].includes(param.name);
  const scopeInvokerParametersType = `[${[
    ...(cAbi.requiresAuth ? ['context: OfslContext'] : []),
    ...inputParams
      .filter((param, index) => index !== selfIndex && !hiddenInput(param))
      .map((param) => `${param.name}: ${qualifyV2TsTypeForContext(param.publicTypes?.ts ?? 'unknown', context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings)}`),
  ].join(', ')}]`;
  const isGeneratedDispatcherName = `__ofslIs${ownerClassName}DeferredDispatcher`;
  const dispatcherArgument = scopeParameterName === null
    ? 'dispatcher: wasm.deferredDispatcher,'
    : `dispatcher: registeredDispatcher === null ? null : ${isGeneratedDispatcherName}(registeredDispatcher)
        ? (requestBytes, requestScope) => {
        const scopedCallbackScope = Object.freeze({
          ...requestScope,
          operation: ${JSON.stringify(scopeInvokerMethodName)},
          invoke: Object.freeze({
            ${scopeInvokerMethodName}: (...args: ${scopeInvokerParametersType}) => this.${deferredScopeHelperName}({ ...requestScope, wasm }, ...args),
          }),
        }) as __Ofsl${ownerClassName}DeferredCallbackScope & OfslDeferredRequestTakeResult['scope'];
        return registeredDispatcher(requestBytes, scopedCallbackScope);
      }
        : registeredDispatcher,`;
  return { deferredStartArgs, scopedDispatcherSetup, dispatcherArgument };
}

// WHY：同步与 deferred 必须复用同一 canonical carrier 规则，避免各 SDK 再造 ABI 解释。
export function buildV2TsDeferredResult(cAbi, context) {
  const optional = cAbi.returns.isOptionalReturn === true;
  const prefix = optional
    ? `    if (deferredResult.byteLength < 1 || deferredResult[0] > 1) throw new OFSLError('${context.moduleName}', -999, 'OFSN_ERR_INTERNAL', 'invalid deferred optional result carrier');\n    if (deferredResult[0] === 0) {\n      if (deferredResult.byteLength !== 1) throw new OFSLError('${context.moduleName}', -999, 'OFSN_ERR_INTERNAL', 'invalid absent deferred result carrier');\n      return null;\n    }\n    const resultOffset = 1;\n`
    : '    const resultOffset = 0;\n';
  if (cAbi.returns.abiKind === 'bytes') {
    return optional
      ? `${prefix}    return deferredResult.subarray(resultOffset);`
      : '    return deferredResult as Uint8Array;';
  }
  if (cAbi.returns.abiKind === 'string') {
    return `${prefix}    return new TextDecoder().decode(deferredResult.subarray(resultOffset));`;
  }
  if (cAbi.returns.abiKind === 'utf8_json') {
    const cast = cAbi.returns.publicTypes?.ts && cAbi.returns.publicTypes.ts !== 'unknown'
      ? ` as ${qualifyV2TsTypeForContext(cAbi.returns.publicTypes.ts, context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings)}`
      : '';
    return `${prefix}    return decodeOfslCanonicalJson(${JSON.stringify(cAbi.returns.logicalType)}, deferredResult.subarray(resultOffset), { types: OFSL_CANONICAL_JSON_TYPES, profile: 'v2' })${cast};`;
  }
  if (cAbi.returns.abiKind === 'scalar') {
    const descriptor = cAbi.returns.scalarDescriptor ?? {};
    const width = descriptor.width ?? 32;
    const bytes = width / 8;
    const kind = descriptor.name ?? 'int32';
    const getter = kind === 'bool' ? 'getUint8'
      : kind === 'float32' ? 'getFloat32'
        : kind === 'float64' ? 'getFloat64'
          : `${descriptor.signed === false || kind.startsWith('uint') ? 'getUint' : 'getInt'}${width}`;
    const read = kind === 'bool'
      ? 'view.getUint8(resultOffset) !== 0'
      : ['int64', 'uint64'].includes(kind)
        ? `view.${getter}(resultOffset, true)`
        : `view.${getter}(resultOffset${width > 8 ? ', true' : ''})`;
    const enumCast = cAbi.returns.enumModel
      ? ` as ${qualifyV2TsTypeForContext(cAbi.returns.enumModel.name, context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings)}`
      : '';
    const exactLength = optional ? `resultOffset + ${bytes}` : `${bytes}`;
    const statements = `    if (deferredResult.byteLength !== ${exactLength}) throw new OFSLError('${context.moduleName}', -999, 'OFSN_ERR_INTERNAL', 'invalid deferred scalar result carrier');\n    const view = new DataView(deferredResult.buffer, deferredResult.byteOffset, deferredResult.byteLength);\n    const result = ${read};\n    return result${enumCast};`;
    return `${prefix}${statements}`;
  }
  if (cAbi.returns.abiKind === 'resource') {
    const resourceName = qualifyV2TsTypeForContext(cAbi.returns.resourceName ?? cAbi.returns.publicTypes?.ts ?? 'Resource', context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings);
    const expectedLength = optional ? 'resultOffset + wasm.ptrSize' : 'wasm.ptrSize';
    return `${prefix}    if (deferredResult.byteLength !== ${expectedLength}) throw new OFSLError('${context.moduleName}', -999, 'OFSN_ERR_INTERNAL', 'invalid deferred resource result carrier');\n    const view = new DataView(deferredResult.buffer, deferredResult.byteOffset, deferredResult.byteLength);\n    const raw = wasm.ptrSize === 8 ? view.getBigUint64(resultOffset, true) : view.getUint32(resultOffset, true);\n    if (raw === 0 || raw === 0n) throw new OFSLError('${context.moduleName}', -999, 'OFSN_ERR_INTERNAL', 'deferred resource result is null');\n    return ${resourceName}.createFromOwner(ownerToken, wasm, raw as OfslHandle, ownerToken);`;
  }
  if (cAbi.returns.abiKind === 'void') {
    return optional
      ? `${prefix}    if (deferredResult.byteLength !== resultOffset) throw new OFSLError('${context.moduleName}', -999, 'OFSN_ERR_INTERNAL', 'invalid deferred void result carrier');\n    return undefined;`
      : `    if (deferredResult.byteLength !== 0) throw new OFSLError('${context.moduleName}', -999, 'OFSN_ERR_INTERNAL', 'invalid deferred void result carrier');\n    return undefined;`;
  }
  throw new Error(`${cAbi.cName}: unsupported deferred result carrier ${cAbi.returns.abiKind}`);
}

export function buildV2CppDeferredOperationTake(fn, cAbi, context) {
  const operation = fn.operationModel;
  const takeBuffer = cppTakeOperationBuffer(operation.takeSymbol, 'output');
  const optional = cAbi.returns.isOptionalReturn === true;
  const optionalPrelude = optional
    ? `    if (output.empty() || output[0] > 1) throw OFSLError(OFSN_ERR_INTERNAL);\n    if (output[0] == 0) { if (output.size() != 1) throw OFSLError(OFSN_ERR_INTERNAL); return std::nullopt; }\n    output.erase(output.begin());\n`
    : '';
  const wrap = (expression) => optional ? `__V2_RETURN_TYPE__{${expression}}` : expression;
  if (cAbi.returns.abiKind === 'bytes') {
    return `${takeBuffer}\n${optionalPrelude}    return ${wrap('std::move(output)')};`;
  }
  if (cAbi.returns.abiKind === 'string') {
    return `${takeBuffer}\n${optionalPrelude}    return ${wrap('std::string(output.begin(), output.end())')};`;
  }
  if (cAbi.returns.abiKind === 'utf8_json') {
    return `${takeBuffer}\n${optionalPrelude}    return ::openfsn::${context.moduleName}::ofsl_v2::decode<__V2_RETURN_TYPE__>(output);`;
  }
  if (cAbi.returns.abiKind === 'scalar') {
    const outType = cAbi.returns.enumModel?.cType ?? cAbi.returns.scalarDescriptor?.cType ?? 'std::int32_t';
    const value = cAbi.returns.enumModel
      ? 'static_cast<__V2_RETURN_TYPE__>(out_value)'
      : cAbi.returns.scalarDescriptor?.name === 'bool' ? '(out_value != 0)' : 'out_value';
    return `${takeBuffer}\n${optionalPrelude}    if (output.size() != sizeof(${outType})) throw OFSLError(OFSN_ERR_INTERNAL);\n    ${outType} out_value{};\n    std::memcpy(&out_value, output.data(), sizeof(out_value));\n    return ${wrap(value)};`;
  }
  if (cAbi.returns.abiKind === 'resource') {
    const resourceCType = resourceReturnCType(cAbi);
    const ownerType = Object.values(context.namedTypeModels ?? {}).find((type) => (
      type?.kind === 'resource' && type.publicOwner === fn.publicOwner
    ));
    const allParams = buildInputMarshalModels(cAbi.params);
    const selfIndex = ownerType
      ? allParams.findIndex((param) => param.abiKind === 'resource' && param.resourceName === ownerType.name)
      : -1;
    const resourceParams = allParams.filter((param, index) => param.abiKind === 'resource' && index !== selfIndex);
    const ownerToken = selfIndex !== -1
      ? 'owner_token_'
      : resourceParams.length > 0 ? 'owner_token' : `::openfsn::${context.moduleName}::moduleOwnerToken()`;
    const returned = optional
      ? '__V2_RETURN_TYPE__{std::in_place, out_handle, OWNER_TOKEN}'
      : '__V2_RETURN_TYPE__(out_handle, OWNER_TOKEN)';
    return `${takeBuffer}\n${optionalPrelude}    if (output.size() != sizeof(${resourceCType}*)) throw OFSLError(OFSN_ERR_INTERNAL);\n    ${resourceCType}* out_handle = nullptr;\n    std::memcpy(&out_handle, output.data(), sizeof(out_handle));\n    if (out_handle == nullptr) throw OFSLError(OFSN_ERR_INTERNAL);\n    return ${returned.replace('OWNER_TOKEN', ownerToken)};`;
  }
  if (cAbi.returns.abiKind === 'void') {
    if (optional) throw new Error(`${cAbi.cName}: optional void deferred result is unsupported`);
    return `${takeBuffer}\n    if (!output.empty()) throw OFSLError(OFSN_ERR_INTERNAL);\n    return;`;
  }
  throw new Error(`${cAbi.cName}: unsupported deferred operation result shape`);
}

export function cppTakeOperationBuffer(takeSymbol, variableName) {
  return `std::uint64_t ${variableName}_length = 0;
    auto ${variableName}_status = ${takeSymbol}(guard.value, nullptr, 0, &${variableName}_length);
    if (${variableName}_status != OFSN_OK) throw OFSLError(${variableName}_status);
    std::vector<std::uint8_t> ${variableName}(static_cast<std::size_t>(${variableName}_length));
    ${variableName}_status = ${takeSymbol}(guard.value, ${variableName}.empty() ? nullptr : ${variableName}.data(), ${variableName}_length, &${variableName}_length);
    if (${variableName}_status != OFSN_OK) throw OFSLError(${variableName}_status);
    ${variableName}.resize(static_cast<std::size_t>(${variableName}_length));`;
}

export function resourceReturnCType(cAbi) {
  const declaration = cAbi.returns?.cDecls?.find((item) => /\*\*\s+out_handle$/u.test(item));
  const match = /^(.+?)\*\*\s+out_handle$/u.exec(declaration ?? '');
  if (!match) throw new Error(`${cAbi.cName}: resource return is missing its typed out_handle declaration`);
  return match[1];
}
