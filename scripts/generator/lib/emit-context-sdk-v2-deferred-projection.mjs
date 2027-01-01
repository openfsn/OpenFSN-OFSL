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

export function buildV2CppDeferredOperationTake(fn, cAbi, context, failFn = null) {
  const operation = fn.operationModel;
  const modLit = JSON.stringify(context.moduleName);
  const fail = failFn ?? ((code) => `return R_::failure(${modLit}, ${code});`);
  const takeBuffer = cppTakeOperationBuffer(operation.takeSymbol, 'ofsl_out_', context.moduleName, fail);
  const optional = cAbi.returns.isOptionalReturn === true;
  const sliceSetup = optional
    ? `  if (ofsl_out_.empty() || ofsl_out_[0] > 1U) ${fail('OFSN_ERR_INTERNAL')}
  if (ofsl_out_[0] == 0U) {
    if (ofsl_out_.size() != 1U) ${fail('OFSN_ERR_INTERNAL')}
    return R_::success(::openfsn::nullopt);
  }
  const ::openfsn::ByteSpan ofsl_slice_ = ofsl_out_.view().subspan(1U);`
    : '  const ::openfsn::ByteSpan ofsl_slice_ = ofsl_out_.view();';
  if (cAbi.returns.abiKind === 'bytes') {
    if (!optional) {
      return `${takeBuffer}\n  return R_::success(::openfsn::detail::mv(ofsl_out_));`;
    }
    return `${takeBuffer}\n${sliceSetup}\n  ::openfsn::Bytes ofsl_bytes_ = ::openfsn::Bytes::fromSpan(ofsl_slice_);\n  if (!ofsl_bytes_.valid()) ${fail('OFSN_ERR_RESOURCE_EXHAUSTED')}\n  return R_::success(::openfsn::Optional<::openfsn::Bytes>(::openfsn::detail::mv(ofsl_bytes_)));`;
  }
  if (cAbi.returns.abiKind === 'string') {
    const wrap = optional
      ? '::openfsn::Optional<::openfsn::String>(::openfsn::detail::mv(ofsl_str_))'
      : '::openfsn::detail::mv(ofsl_str_)';
    return `${takeBuffer}\n${sliceSetup}\n  ::openfsn::String ofsl_str_(::openfsn::detail::cp(ofsl_slice_.data()), ofsl_slice_.size());\n  if (!ofsl_str_.valid()) ${fail('OFSN_ERR_RESOURCE_EXHAUSTED')}\n  return R_::success(${wrap});`;
  }
  if (cAbi.returns.abiKind === 'utf8_json') {
    const itemType = optional ? '__V2_OPTIONAL_ITEM_TYPE__' : '__V2_VALUE_TYPE__';
    const wrap = optional
      ? `::openfsn::Optional<${itemType}>(::openfsn::detail::mv(ofsl_decoded_))`
      : '::openfsn::detail::mv(ofsl_decoded_)';
    return `${takeBuffer}\n${sliceSetup}\n  ${itemType} ofsl_decoded_{};\n  const ofsn_status_t ofsl_dec_status_ = ::openfsn::decodeCanonicalJson<${itemType}>(ofsl_slice_, ofsl_decoded_);\n  if (ofsl_dec_status_ != OFSN_OK) ${fail('ofsl_dec_status_')}\n  return R_::success(${wrap});`;
  }
  if (cAbi.returns.abiKind === 'scalar') {
    const outType = cAbi.returns.enumModel?.cType ?? cAbi.returns.scalarDescriptor?.cType ?? 'int32_t';
    const itemType = optional ? '__V2_OPTIONAL_ITEM_TYPE__' : '__V2_VALUE_TYPE__';
    const value = cAbi.returns.enumModel
      ? `static_cast<${itemType}>(ofsl_val_)`
      : cAbi.returns.scalarDescriptor?.name === 'bool' ? '(ofsl_val_ != 0)' : 'ofsl_val_';
    const wrap = optional ? `::openfsn::Optional<${itemType}>(${value})` : value;
    return `${takeBuffer}\n${sliceSetup}\n  if (ofsl_slice_.size() != sizeof(${outType})) ${fail('OFSN_ERR_INTERNAL')}\n  ${outType} ofsl_val_{};\n  ::openfsn::detail::cpy(&ofsl_val_, ofsl_slice_.data(), sizeof(ofsl_val_));\n  return R_::success(${wrap});`;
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
    const ownerTag = selfIndex !== -1
      ? 'owner_tag_'
      : resourceParams.length > 0 ? 'ofsl_owner_tag_' : `::openfsn::${context.moduleName}::moduleOwnerTag()`;
    const resType = optional ? '__V2_OPTIONAL_ITEM_TYPE__' : '__V2_VALUE_TYPE__';
    const returned = optional
      ? `::openfsn::Optional<${resType}>(${resType}(ofsl_res_handle_, ${ownerTag}))`
      : `${resType}(ofsl_res_handle_, ${ownerTag})`;
    return `${takeBuffer}\n${sliceSetup}\n  if (ofsl_slice_.size() != sizeof(${resourceCType}*)) ${fail('OFSN_ERR_INTERNAL')}\n  ${resourceCType}* ofsl_res_handle_ = nullptr;\n  ::openfsn::detail::cpy(&ofsl_res_handle_, ofsl_slice_.data(), sizeof(ofsl_res_handle_));\n  if (ofsl_res_handle_ == nullptr) ${fail('OFSN_ERR_INTERNAL')}\n  return R_::success(${returned});`;
  }
  if (cAbi.returns.abiKind === 'void') {
    if (optional) throw new Error(`${cAbi.cName}: optional void deferred result is unsupported`);
    return `${takeBuffer}\n  if (!ofsl_out_.empty()) ${fail('OFSN_ERR_INTERNAL')}\n  return ::openfsn::Status::success();`;
  }
  throw new Error(`${cAbi.cName}: unsupported deferred operation result shape`);
}

export function cppTakeOperationBuffer(takeSymbol, variableName, moduleName, failFn = null) {
  const modLit = JSON.stringify(moduleName);
  const fail = failFn ?? ((code) => `return R_::failure(${modLit}, ${code});`);
  return `auto ${variableName}res_ = ::openfsn::detail::callOperationTakeBuffer(${modLit}, &${takeSymbol}, ofsl_guard_.value);
  if (!${variableName}res_.ok()) ${fail(`${variableName}res_.code()`)}
  ::openfsn::Bytes ${variableName} = ::openfsn::detail::mv(${variableName}res_.value());`;
}

export function resourceReturnCType(cAbi) {
  const declaration = cAbi.returns?.cDecls?.find((item) => /\*\*\s+out_handle$/u.test(item));
  const match = /^(.+?)\*\*\s+out_handle$/u.exec(declaration ?? '');
  if (!match) throw new Error(`${cAbi.cName}: resource return is missing its typed out_handle declaration`);
  return match[1];
}
