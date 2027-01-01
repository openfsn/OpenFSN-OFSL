// Generator v2 C++ SDK 零异常、零 STL Header-Only 方法体生成器。
import { buildInputMarshalModels } from './emit-context-sdk-input-marshal.mjs';
import { cppV2Type } from './emit-context-sdk-v2-types.mjs';
import { cppResourceCloseStatusCheck } from './resource-close-errors.mjs';
import { buildV2CppCallbackRegistrationBody } from './emit-context-sdk-v2-callbacks.mjs';
import { nullableJsonCppSdkTake } from './operation-nullable-json.mjs';
import {
  buildV2CppDeferredOperationTake,
  cppTakeOperationBuffer,
  resourceReturnCType,
} from './emit-context-sdk-v2-deferred-projection.mjs';

export function buildV2CppSdkMethodBody(fn, cAbi, context) {
  const callbackParam = cAbi.params.find((param) => param.marshalKind === 'callback');
  if (callbackParam && cAbi.resourceLifecycle === 'create' && cAbi.returns.abiKind === 'resource') {
    return buildV2CppCallbackRegistrationBody(cAbi, context, callbackParam);
  }
  const modLit = JSON.stringify(context.moduleName);
  const types = context.namedTypeModels ?? {};
  const ownerType = Object.values(types).find((type) =>
    type?.kind === 'resource' && type.publicOwner === fn.publicOwner);
  const allParams = buildInputMarshalModels(cAbi.params);
  const selfIndex = ownerType
    ? allParams.findIndex((param) => param.abiKind === 'resource' && param.resourceName === ownerType.name)
    : -1;
  const contextArgument = cAbi.requiresAuth ? 'context.nativeHandle()' : null;
  const companionInput = cAbi.resourceCompanion?.resource === 'handle' ? cAbi.resourceCompanion : null;
  const hiddenInput = (param) => companionInput && [companionInput.ownerParameter, companionInput.companionParameter].includes(param.name);
  const params = allParams.filter((param, index) => index !== selfIndex && !hiddenInput(param));
  const resourceParams = params.filter((param) => param.abiKind === 'resource');
  const firstResourceParam = resourceParams[0];
  const signature = 'inline __V2_RESULT_RETURN_TYPE__ __V2_OWNER_CLASS__::__V2_METHOD__(__V2_PARAM_LIST__) noexcept';

  if (cAbi.resourceLifecycle === 'destroy' && selfIndex !== -1
      && fn.publicMethod === 'dispose' && !cAbi.requiresAuth) {
    return `inline void __V2_OWNER_CLASS__::dispose() noexcept {
  if (handle_ == nullptr || owner_tag_ == nullptr) return;
  const ofsn_status_t ofsl_status_ = ${cAbi.cName}(handle_);
  if (ofsl_status_ == OFSN_OK) bindingMarkDestroyed();
}`;
  }

  const routeDiagnostic = context.moduleName === 'network_server'
    && fn.publicOwner === 'network_server.Server' && fn.publicMethod === 'listen';
  const fail = (codeExpr) => routeDiagnostic
    ? `return ofsl_fail_(${codeExpr});`
    : `return R_::failure(${modLit}, ${codeExpr});`;
  const routePrelude = buildNetworkServerRoutePrelude(routeDiagnostic, types, modLit);

  const ownerGuard = selfIndex === -1
    ? ''
    : `${cAbi.resourceLifecycle === 'destroy' && companionInput ? '  if (handle_ == nullptr) return ::openfsn::Status::success();\n' : ''}  if (handle_ == nullptr || owner_tag_ == nullptr) ${fail('OFSN_ERR_NOT_INITIALIZED')}`;
  const inputOwnerTag = selfIndex !== -1 ? 'owner_tag_' : firstResourceParam ? 'ofsl_owner_tag_' : null;
  const staticResourceOwnerGuard = selfIndex === -1 && firstResourceParam
    ? `  const void* ofsl_owner_tag_ = ${firstResourceParam.name}.bindingOwnerTag();
  if (ofsl_owner_tag_ == nullptr) ${fail('OFSN_ERR_NOT_INITIALIZED')}`
    : '';
  const inputGuards = resourceParams.map((param) => (
    `  if (!${param.name}.bindingIsLiveFor(${inputOwnerTag})) ${fail('OFSN_ERR_NOT_INITIALIZED')}`
  )).join('\n');
  const guards = [routePrelude, ownerGuard, staticResourceOwnerGuard, inputGuards].filter(Boolean).join('\n');

  const inputMarshalLines = buildCppInputMarshalLines(params, context, fail);
  const callArguments = buildCppCallArguments(allParams, { selfIndex, hiddenInput, companionInput });
  if (cAbi.requiresAuth) callArguments.splice(cAbi.contextDeclarationIndex, 0, contextArgument);
  const call = (...outputArguments) => `${cAbi.cName}(${[...callArguments, ...outputArguments].join(', ')})`;
  const destroyed = selfIndex !== -1 ? 'bindingMarkDestroyed();'
    : firstResourceParam ? `${firstResourceParam.name}.bindingMarkDestroyed();` : '';
  const statusCheck = cppResourceCloseStatusCheck(fn, cAbi, context, destroyed, fail('ofsl_status_'));

  if (fn.operationModel && fn.operationSdkProjection) {
    return buildCppOperationMethodBody({ fn, cAbi, context, signature, guards, inputMarshalLines, callArguments, call, statusCheck, fail });
  }
  if (cAbi.returns.abiKind === 'resource') {
    const resourceCType = resourceReturnCType(cAbi);
    const optional = cAbi.returns.isOptionalReturn === true;
    const ownerTag = selfIndex !== -1
      ? 'owner_tag_'
      : firstResourceParam ? 'ofsl_owner_tag_' : `::openfsn::${context.moduleName}::moduleOwnerTag()`;
    const companion = cAbi.resourceCompanion?.resource === 'return' ? cAbi.resourceCompanion : null;
    const prepareCompanion = companion ? `  ::openfsn::Bytes ofsl_res_owner_ = ::openfsn::Bytes::fromSpan(${companion.ownerParameter});
  if (!ofsl_res_owner_.valid()) ${fail('OFSN_ERR_RESOURCE_EXHAUSTED')}
  uint8_t ofsl_res_comp_[${companion.byteLength}]{};
  uint64_t ofsl_comp_len_ = 0U;\n` : '';
    const handleArgs = companion
      ? ['ofsl_res_comp_', `static_cast<uint64_t>(${companion.byteLength})`, '&ofsl_comp_len_', '&ofsl_out_handle_']
      : ['&ofsl_out_handle_'];
    if (optional) handleArgs.push('&ofsl_out_present_');
    const createCall = call(...handleArgs);
    const resourceValueCtor = `${optional ? '__V2_OPTIONAL_ITEM_TYPE__' : '__V2_VALUE_TYPE__'}(ofsl_out_handle_, ${ownerTag}${companion ? ', ::openfsn::detail::mv(ofsl_res_owner_), ofsl_res_comp_, true' : ''})`;
    return `${signature} {
  using R_ = __V2_RESULT_RETURN_TYPE__;
${guards}${guards ? '\n' : ''}${prepareCompanion}${inputMarshalLines}${inputMarshalLines ? '\n' : ''}  ${resourceCType}* ofsl_out_handle_ = nullptr;${optional ? '\n  int32_t ofsl_out_present_ = 0;' : ''}
  const ofsn_status_t ofsl_status_ = ${createCall};
${statusCheck}
${optional ? `  if (ofsl_out_present_ != 0 && ofsl_out_present_ != 1) ${fail('OFSN_ERR_INTERNAL')}\n  if (ofsl_out_present_ == 0) return R_::success(::openfsn::nullopt);\n` : ''}  if (ofsl_out_handle_ == nullptr) ${fail('OFSN_ERR_INTERNAL')}
  return R_::success(${optional ? `::openfsn::Optional<__V2_OPTIONAL_ITEM_TYPE__>(${resourceValueCtor})` : resourceValueCtor});
}`;
  }

  const explicitOuts = cAbi.explicitOutParams ?? [];
  if (explicitOuts.length > 0) {
    const declarations = explicitOuts.map((param) => `  ${cppOutType(param)} ofsl_out_${param.name}_{};`).join('\n');
    const values = explicitOuts.map((param) => cppOutValue(param, context)).join(', ');
    return `${signature} {
  using R_ = __V2_RESULT_RETURN_TYPE__;
${guards}${guards ? '\n' : ''}${inputMarshalLines}${inputMarshalLines ? '\n' : ''}${declarations}
  const ofsn_status_t ofsl_status_ = ${call(...explicitOuts.map((param) => `&ofsl_out_${param.name}_`))};
${statusCheck}
  return R_::success(__V2_VALUE_TYPE__{${values}});
}`;
  }

  if (cAbi.returns.abiKind === 'void') {
    const destroyCommit = cAbi.resourceLifecycle === 'destroy'
      ? selfIndex !== -1
        ? '  bindingMarkDestroyed();\n'
        : firstResourceParam ? `  ${firstResourceParam.name}.bindingMarkDestroyed();\n` : ''
      : '';
    return `${signature} {
  using R_ = __V2_RESULT_RETURN_TYPE__;
${guards}${guards ? '\n' : ''}${inputMarshalLines}${inputMarshalLines ? '\n' : ''}  const ofsn_status_t ofsl_status_ = ${call()};
${statusCheck}
${destroyCommit}  return R_::success();
}`;
  }

  if (cAbi.returns.abiKind === 'scalar') {
    const outType = cAbi.returns.enumModel?.cType ?? cAbi.returns.scalarDescriptor?.cType ?? 'int32_t';
    const optional = cAbi.returns.isOptionalReturn === true;
    const itemType = optional ? '__V2_OPTIONAL_ITEM_TYPE__' : '__V2_VALUE_TYPE__';
    const value = cAbi.returns.enumModel
      ? `static_cast<${itemType}>(ofsl_out_val_)`
      : cAbi.returns.scalarDescriptor?.name === 'bool' ? '(ofsl_out_val_ != 0)' : 'ofsl_out_val_';
    return `${signature} {
  using R_ = __V2_RESULT_RETURN_TYPE__;
${guards}${guards ? '\n' : ''}${inputMarshalLines}${inputMarshalLines ? '\n' : ''}  ${outType} ofsl_out_val_{};${optional ? '\n  int32_t ofsl_out_present_ = 0;' : ''}
  const ofsn_status_t ofsl_status_ = ${call('&ofsl_out_val_', ...(optional ? ['&ofsl_out_present_'] : []))};
${statusCheck}
${optional ? `  if (ofsl_out_present_ != 0 && ofsl_out_present_ != 1) ${fail('OFSN_ERR_INTERNAL')}\n  if (ofsl_out_present_ == 0) return R_::success(::openfsn::nullopt);\n  return R_::success(::openfsn::Optional<${itemType}>(${value}));` : `  return R_::success(${value});`}
}`;
  }

  return buildCppBufferReturnBody({ cAbi, context, modLit, signature, guards, inputMarshalLines, call });
}

function buildNetworkServerRoutePrelude(routeDiagnostic, types, modLit) {
  if (!routeDiagnostic) return '';
  const placements = types.NetworkServerPlacement?.values ?? [];
  const placementType = '::openfsn::network_server::NetworkServerPlacement';
  const autoPlacement = placements.find((value) => value.name === 'AUTO');
  return `  const ::openfsn::Optional<${placementType}> ofsl_req_placement_ = [&]() noexcept -> ::openfsn::Optional<${placementType}> {
    if (!options.placement) return static_cast<${placementType}>(${autoPlacement.value});
    switch (*options.placement) {
${placements.map((value) => `      case static_cast<${placementType}>(${value.value}):`).join('\n')}
        return options.placement;
      default: return ::openfsn::nullopt;
    }
  }();
  auto ofsl_fail_ = [&](ofsn_status_t c_) noexcept -> R_ {
    return R_::failure(${modLit}, c_, NetworkServerRouteDiagnostic{
        ofsl_req_placement_, ::openfsn::nullopt, ::openfsn::nullopt, ::openfsn::nullopt});
  };`;
}

function buildCppInputMarshalLines(params, context, fail) {
  return params.map((param) => {
    if (param.abiKind === 'union') {
      const codec = resolveUnionWireCodec(param.unionModel, context);
      return `  ${codec.ns}::${codec.logicalName}WireChannels ofsl_${param.cName}_wire_;
  if (const ofsn_status_t ofsl_enc_st_ = ${codec.ns}::encode${codec.logicalName}Wire(${param.name}, ofsl_${param.cName}_wire_); ofsl_enc_st_ != OFSN_OK) ${fail('ofsl_enc_st_')}`;
    }
    if (param.abiKind === 'utf8_json') {
      return `  ::openfsn::Bytes ofsl_${param.cName}_json_;
  if (const ofsn_status_t ofsl_enc_st_ = ::openfsn::encodeCanonicalJson(${param.name}, ofsl_${param.cName}_json_); ofsl_enc_st_ != OFSN_OK) ${fail('ofsl_enc_st_')}`;
    }
    if (param.marshalKind === 'string') {
      return `  char* ofsl_${param.cName}_buf_ = nullptr;
  uint64_t ofsl_${param.cName}_len_ = 0U;
  if (const ofsn_status_t ofsl_cp_st_ = ::openfsn::detail::copyInString(${param.name}, &ofsl_${param.cName}_buf_, &ofsl_${param.cName}_len_); ofsl_cp_st_ != OFSN_OK) ${fail('ofsl_cp_st_')}
  ::openfsn::detail::OfsnAllocGuard ofsl_${param.cName}_guard_(ofsl_${param.cName}_buf_);`;
    }
    if (param.marshalKind === 'buffer') {
      return `  uint8_t* ofsl_${param.cName}_buf_ = nullptr;
  uint64_t ofsl_${param.cName}_len_ = 0U;
  if (const ofsn_status_t ofsl_cp_st_ = ::openfsn::detail::copyInBytes(${param.name}, &ofsl_${param.cName}_buf_, &ofsl_${param.cName}_len_); ofsl_cp_st_ != OFSN_OK) ${fail('ofsl_cp_st_')}
  ::openfsn::detail::OfsnAllocGuard ofsl_${param.cName}_guard_(ofsl_${param.cName}_buf_);`;
    }
    return '';
  }).filter(Boolean).join('\n');
}

function buildCppCallArguments(allParams, { selfIndex, hiddenInput, companionInput }) {
  return allParams.flatMap((param, index) => {
    if (index === selfIndex) return 'handle_';
    if (hiddenInput(param)) {
      if (param.name === companionInput.ownerParameter) {
        return ['resource_owner_.data()', 'static_cast<uint64_t>(resource_owner_.size())'];
      }
      return [
        'has_resource_companion_ ? resource_companion_ : nullptr',
        'has_resource_companion_ ? static_cast<uint64_t>(sizeof(resource_companion_)) : 0U',
      ];
    }
    if (param.abiKind === 'resource') return [`${param.name}.bindingNativeHandle()`];
    if (param.abiKind === 'union') {
      return [
        `ofsl_${param.cName}_wire_.infoJson.empty() ? nullptr : ofsl_${param.cName}_wire_.infoJson.data()`,
        `static_cast<uint64_t>(ofsl_${param.cName}_wire_.infoJson.size())`,
        `ofsl_${param.cName}_wire_.payload.empty() ? nullptr : ofsl_${param.cName}_wire_.payload.data()`,
        `static_cast<uint64_t>(ofsl_${param.cName}_wire_.payload.size())`,
      ];
    }
    if (param.abiKind === 'utf8_json') {
      return [
        `ofsl_${param.cName}_json_.empty() ? nullptr : ofsl_${param.cName}_json_.data()`,
        `static_cast<uint64_t>(ofsl_${param.cName}_json_.size())`,
      ];
    }
    if (param.marshalKind === 'string' || param.marshalKind === 'buffer') {
      return [`ofsl_${param.cName}_buf_`, `ofsl_${param.cName}_len_`];
    }
    if (param.enumModel) return [`static_cast<int32_t>(${param.name})`];
    if (param.scalarDescriptor?.name === 'bool') return [`static_cast<int32_t>(${param.name} ? 1 : 0)`];
    return [param.name];
  });
}

function buildCppOperationMethodBody({ fn, cAbi, context, signature, guards, inputMarshalLines, callArguments, call, statusCheck, fail }) {
  const operationType = fn.operationModel.handleType;
  const operationResult = buildV2CppOperationTake(fn, cAbi, context, fail);
  const pendingState = `OFSN_${context.moduleName.toUpperCase()}_OPERATION_PENDING`;
  const operationPollWait = fn.isDeferredOperation ? '' : `  ${fn.operationModel.stateType} ofsl_op_state_{};
  uint32_t ofsl_wy_ = 0U, ofsl_wb_ = 0U;
  for (;;) {
    const ofsn_status_t ofsl_poll_st_ = ${fn.operationModel.pollSymbol}(ofsl_guard_.value, &ofsl_op_state_);
    if (ofsl_poll_st_ != OFSN_OK) ${fail('ofsl_poll_st_')}
    if (ofsl_op_state_ != ${pendingState}) break;
    if (ofsl_wy_ < 4U) { ++ofsl_wy_; ::openfsn::detail::pollYield(0U); }
    else { ofsl_wb_ = ofsl_wb_ ? (ofsl_wb_ < 8000U ? ofsl_wb_ * 2U : 8000U) : 50U; ::openfsn::detail::pollYield(ofsl_wb_); }
  }`;
  const operationStart = fn.isDeferredOperation
    ? (...outputArguments) => {
      const ctxArg = cAbi.requiresAuth ? `${callArguments[0]}, ` : '';
      const logicalArgs = cAbi.requiresAuth ? callArguments.slice(1) : callArguments;
      return `${fn.operationModel.startSymbol}(${ctxArg}0U, 0U, 0U, 0U${logicalArgs.length ? `, ${logicalArgs.join(', ')}` : ''}${outputArguments.length ? `, ${outputArguments.join(', ')}` : ''})`;
    }
    : call;
  return `${signature} {
  using R_ = __V2_RESULT_RETURN_TYPE__;
${guards}${guards ? '\n' : ''}${inputMarshalLines}${inputMarshalLines ? '\n' : ''}  ${operationType}* ofsl_op_ = nullptr;
  const ofsn_status_t ofsl_status_ = ${operationStart('&ofsl_op_')};
${statusCheck}
  if (ofsl_op_ == nullptr) ${fail('OFSN_ERR_INTERNAL')}
  struct OperationGuard final {
    ${operationType}* value;
    ~OperationGuard() noexcept { if (value != nullptr) (void)${fn.operationModel.destroySymbol}(value); }
  } ofsl_guard_{ofsl_op_};
${operationPollWait}${operationPollWait ? '\n' : ''}  ${operationResult}
}`;
}

function buildCppBufferReturnBody({ cAbi, context, modLit, signature, guards, inputMarshalLines, call }) {
  const optional = cAbi.returns.isOptionalReturn === true;
  const needsResultAlias = Boolean(guards || inputMarshalLines);
  const resultAliasLine = needsResultAlias ? '  using R_ = __V2_RESULT_RETURN_TYPE__;\n' : '';
  if (cAbi.returns.abiKind === 'bytes') {
    const helper = optional
      ? `return ::openfsn::detail::callOptionalBytesOutput(${modLit}, [&](int32_t* p_, uint8_t* b_, uint64_t c_, uint64_t* l_) noexcept { return ${call('b_', 'c_', 'l_', 'p_')}; });`
      : `return ::openfsn::detail::callBytesOutput(${modLit}, [&](uint8_t* b_, uint64_t c_, uint64_t* l_) noexcept { return ${call('b_', 'c_', 'l_')}; });`;
    return `${signature} {
${resultAliasLine}${guards}${guards ? '\n' : ''}${inputMarshalLines}${inputMarshalLines ? '\n' : ''}  ${helper}
}`;
  }
  if (cAbi.returns.abiKind === 'string') {
    if (!optional) {
      return `${signature} {
${resultAliasLine}${guards}${guards ? '\n' : ''}${inputMarshalLines}${inputMarshalLines ? '\n' : ''}  return ::openfsn::detail::callStringOutput(${modLit}, [&](uint8_t* b_, uint64_t c_, uint64_t* l_) noexcept { return ${call('b_', 'c_', 'l_')}; });
}`;
    }
    return `${signature} {
  using R_ = __V2_RESULT_RETURN_TYPE__;
${guards}${guards ? '\n' : ''}${inputMarshalLines}${inputMarshalLines ? '\n' : ''}  auto ofsl_raw_ = ::openfsn::detail::callOptionalBytesOutput(${modLit}, [&](int32_t* p_, uint8_t* b_, uint64_t c_, uint64_t* l_) noexcept { return ${call('b_', 'c_', 'l_', 'p_')}; });
  if (!ofsl_raw_.ok()) return R_::failure(ofsl_raw_.error());
  if (!ofsl_raw_->has_value()) return R_::success(::openfsn::nullopt);
  ::openfsn::String ofsl_str_(::openfsn::detail::cp((*ofsl_raw_)->data()), (*ofsl_raw_)->size());
  if (!ofsl_str_.valid()) return R_::failure(${modLit}, OFSN_ERR_RESOURCE_EXHAUSTED);
  return R_::success(::openfsn::Optional<::openfsn::String>(::openfsn::detail::mv(ofsl_str_)));
}`;
  }
  const decodeType = optional
    ? cppV2Type(cAbi.returns.logicalType?.item, context)
    : cppV2Type(cAbi.returns.logicalType, context);
  if (!optional) {
    return `${signature} {
  using R_ = __V2_RESULT_RETURN_TYPE__;
${guards}${guards ? '\n' : ''}${inputMarshalLines}${inputMarshalLines ? '\n' : ''}  auto ofsl_raw_ = ::openfsn::detail::callBytesOutput(${modLit}, [&](uint8_t* b_, uint64_t c_, uint64_t* l_) noexcept { return ${call('b_', 'c_', 'l_')}; });
  if (!ofsl_raw_.ok()) return R_::failure(ofsl_raw_.error());
  ${decodeType} ofsl_decoded_{};
  const ofsn_status_t ofsl_dec_st_ = ::openfsn::decodeCanonicalJson<${decodeType}>(ofsl_raw_->view(), ofsl_decoded_);
  if (ofsl_dec_st_ != OFSN_OK) return R_::failure(${modLit}, ofsl_dec_st_);
  return R_::success(::openfsn::detail::mv(ofsl_decoded_));
}`;
  }
  return `${signature} {
  using R_ = __V2_RESULT_RETURN_TYPE__;
${guards}${guards ? '\n' : ''}${inputMarshalLines}${inputMarshalLines ? '\n' : ''}  auto ofsl_raw_ = ::openfsn::detail::callOptionalBytesOutput(${modLit}, [&](int32_t* p_, uint8_t* b_, uint64_t c_, uint64_t* l_) noexcept { return ${call('b_', 'c_', 'l_', 'p_')}; });
  if (!ofsl_raw_.ok()) return R_::failure(ofsl_raw_.error());
  if (!ofsl_raw_->has_value()) return R_::success(::openfsn::nullopt);
  ${decodeType} ofsl_decoded_{};
  const ofsn_status_t ofsl_dec_st_ = ::openfsn::decodeCanonicalJson<${decodeType}>((*ofsl_raw_)->view(), ofsl_decoded_);
  if (ofsl_dec_st_ != OFSN_OK) return R_::failure(${modLit}, ofsl_dec_st_);
  return R_::success(::openfsn::Optional<${decodeType}>(::openfsn::detail::mv(ofsl_decoded_)));
}`;
}

function buildV2CppOperationTake(fn, cAbi, context, failFn = null) {
  const operation = fn.operationModel;
  const modLit = JSON.stringify(context.moduleName);
  const fail = failFn ?? ((code) => `return R_::failure(${modLit}, ${code});`);
  if (fn.isDeferredOperation) return buildV2CppDeferredOperationTake(fn, cAbi, context, fail);
  if (operation.metadataPayload?.shape === 'struct') {
    const className = operation.metadataPayload.typeName;
    return `${cppTakeOperationBuffer(operation.takeSymbol, 'ofsl_info_', context.moduleName, fail)}
  ${cppTakeOperationBuffer(operation.payloadTakeSymbol, 'ofsl_payload_', context.moduleName, fail)}
  __V2_VALUE_TYPE__ ofsl_decoded_{};
  const ofsn_status_t ofsl_dec_st_ = ::openfsn::${context.moduleName}::detail::decode${className}Wire(ofsl_info_.view(), ::openfsn::detail::mv(ofsl_payload_), ofsl_decoded_);
  if (ofsl_dec_st_ != OFSN_OK) ${fail('ofsl_dec_st_')}
  return R_::success(::openfsn::detail::mv(ofsl_decoded_));`;
  }
  if (cAbi.returns.abiKind === 'union') {
    const codec = resolveUnionWireCodec(cAbi.returns.unionModel, context);
    return `${cppTakeOperationBuffer(operation.takeSymbol, 'ofsl_info_', context.moduleName, fail)}
  ${cppTakeOperationBuffer(operation.payloadTakeSymbol, 'ofsl_payload_', context.moduleName, fail)}
  __V2_VALUE_TYPE__ ofsl_decoded_{};
  const ofsn_status_t ofsl_dec_st_ = ${codec.ns}::decode${codec.logicalName}Wire(ofsl_info_.view(), ::openfsn::detail::mv(ofsl_payload_), ofsl_decoded_);
  if (ofsl_dec_st_ != OFSN_OK) ${fail('ofsl_dec_st_')}
  return R_::success(::openfsn::detail::mv(ofsl_decoded_));`;
  }
  if (cAbi.returns.abiKind === 'void' && (cAbi.explicitOutParams?.length ?? 0) === 0) {
    return `const ofsn_status_t ofsl_take_st_ = ${operation.takeSymbol}(ofsl_guard_.value);
  if (ofsl_take_st_ != OFSN_OK) ${fail('ofsl_take_st_')}
  return ::openfsn::Status::success();`;
  }
  if (cAbi.returns.abiKind === 'bytes' || cAbi.returns.abiKind === 'string' || cAbi.returns.abiKind === 'utf8_json') {
    if (cAbi.returns.abiKind === 'utf8_json' && cAbi.returns.isOptionalReturn === true) {
      return nullableJsonCppSdkTake(operation, cAbi, context, fail);
    }
    const take = cppTakeOperationBuffer(operation.takeSymbol, 'ofsl_out_', context.moduleName, fail);
    if (cAbi.returns.abiKind === 'bytes') return `${take}\n  return R_::success(::openfsn::detail::mv(ofsl_out_));`;
    if (cAbi.returns.abiKind === 'string') {
      return `${take}\n  ::openfsn::String ofsl_str_(::openfsn::detail::cp(ofsl_out_.data()), ofsl_out_.size());\n  if (!ofsl_str_.valid()) ${fail('OFSN_ERR_RESOURCE_EXHAUSTED')}\n  return R_::success(::openfsn::detail::mv(ofsl_str_));`;
    }
    return `${take}\n  __V2_VALUE_TYPE__ ofsl_decoded_{};\n  const ofsn_status_t ofsl_dec_st_ = ::openfsn::decodeCanonicalJson<__V2_VALUE_TYPE__>(ofsl_out_.view(), ofsl_decoded_);\n  if (ofsl_dec_st_ != OFSN_OK) ${fail('ofsl_dec_st_')}\n  return R_::success(::openfsn::detail::mv(ofsl_decoded_));`;
  }
  if (cAbi.returns.abiKind === 'scalar') {
    const outType = cAbi.returns.enumModel?.cType ?? cAbi.returns.scalarDescriptor?.cType ?? 'int32_t';
    const value = cAbi.returns.enumModel ? 'static_cast<__V2_VALUE_TYPE__>(ofsl_out_val_)'
      : cAbi.returns.scalarDescriptor?.name === 'bool' ? '(ofsl_out_val_ != 0)' : 'ofsl_out_val_';
    return `${outType} ofsl_out_val_{};\n  const ofsn_status_t ofsl_take_st_ = ${operation.takeSymbol}(ofsl_guard_.value, &ofsl_out_val_);\n  if (ofsl_take_st_ != OFSN_OK) ${fail('ofsl_take_st_')}\n  return R_::success(${value});`;
  }
  if (cAbi.returns.abiKind === 'resource') {
    const resourceCType = resourceReturnCType(cAbi);
    const ownerType = Object.values(context.namedTypeModels ?? {}).find((t) => t?.kind === 'resource' && t.publicOwner === fn.publicOwner);
    const allParams = buildInputMarshalModels(cAbi.params);
    const selfIndex = ownerType ? allParams.findIndex((p) => p.abiKind === 'resource' && p.resourceName === ownerType.name) : -1;
    const firstResourceParam = allParams.find((p, i) => p.abiKind === 'resource' && i !== selfIndex);
    const ownerTag = selfIndex !== -1 ? 'owner_tag_' : firstResourceParam ? 'ofsl_owner_tag_' : `::openfsn::${context.moduleName}::moduleOwnerTag()`;
    return `${resourceCType}* ofsl_out_handle_ = nullptr;\n  const ofsn_status_t ofsl_take_st_ = ${operation.takeSymbol}(ofsl_guard_.value, &ofsl_out_handle_);\n  if (ofsl_take_st_ != OFSN_OK) ${fail('ofsl_take_st_')}\n  if (ofsl_out_handle_ == nullptr) ${fail('OFSN_ERR_INTERNAL')}\n  return R_::success(__V2_VALUE_TYPE__(ofsl_out_handle_, ${ownerTag}));`;
  }
  if ((cAbi.explicitOutParams?.length ?? 0) === 1 && cAbi.explicitOutParams[0].abiKind === 'scalar') {
    const p = cAbi.explicitOutParams[0];
    const outType = p.enumModel?.cType ?? p.scalarDescriptor?.cType ?? 'int32_t';
    const value = p.enumModel ? `static_cast<${cppV2Type(p.logicalType, context)}>(ofsl_out_val_)`
      : p.scalarDescriptor?.name === 'bool' ? '(ofsl_out_val_ != 0)' : 'ofsl_out_val_';
    return `${outType} ofsl_out_val_{};\n  const ofsn_status_t ofsl_take_st_ = ${operation.takeSymbol}(ofsl_guard_.value, &ofsl_out_val_);\n  if (ofsl_take_st_ != OFSN_OK) ${fail('ofsl_take_st_')}\n  return R_::success(__V2_VALUE_TYPE__{${value}});`;
  }
  throw new Error(`${cAbi.cName}: unsupported async operation result shape`);
}

function resolveUnionWireCodec(unionModel, context) {
  const wireName = unionModel?.name ?? unionModel?.className ?? '';
  const bound = context.cppV2PublicTypeBindings?.[wireName];
  if (bound) {
    const match = /^::openfsn::([a-z][a-z0-9_]*)::([A-Za-z_][A-Za-z0-9_]*)$/u.exec(bound);
    if (match) return { ns: `::openfsn::${match[1]}::detail`, logicalName: match[2] };
  }
  const logicalName = unionModel?.className ?? unionModel?.name ?? 'Union';
  return { ns: `::openfsn::${context.moduleName}::detail`, logicalName };
}

function cppOutType(p) { return p.enumModel?.cType ?? p.scalarDescriptor?.cType ?? 'int32_t'; }
function cppOutValue(p, ctx) {
  if (p.enumModel) return `static_cast<${cppV2Type(p.logicalType, ctx)}>(ofsl_out_${p.name}_)`;
  return p.scalarDescriptor?.name === 'bool' ? `(ofsl_out_${p.name}_ != 0)` : `ofsl_out_${p.name}_`;
}
