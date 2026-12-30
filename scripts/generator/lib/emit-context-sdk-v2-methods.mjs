// Generator v2 SDK 方法模型：集中维护 v2 C++ 与 WASM 的机械 ABI 适配。
import { buildInputMarshalModels } from './emit-context-sdk-input-marshal.mjs';
import { buildTypescriptScalarValidationStatement } from './emit-context-sdk-model.mjs';
import { qualifyV2TsTypeForContext } from './emit-context-v2-projection.mjs';
import { buildV2WasmModuleLoadStatement } from './ts-sdk-owner-parts.mjs';
import { cppV2Type } from './emit-context-sdk-v2-types.mjs';
import { cppResourceCloseStatusCheck, tsResourceCloseCall } from './resource-close-errors.mjs';
import { buildV2CppCallbackRegistrationBody, buildV2WasmCallbackRegistrationBody } from './emit-context-sdk-v2-callbacks.mjs';
import { nullableJsonCppSdkTake, nullableJsonTsSdkTake } from './operation-nullable-json.mjs';
import {
  buildV2CppDeferredOperationTake,
  buildV2TsDeferredInvocationProjection,
  buildV2TsDeferredResult,
  cppTakeOperationBuffer,
  resourceReturnCType,
} from './emit-context-sdk-v2-deferred-projection.mjs';

export { buildV2CppCanonicalSupport } from './emit-context-sdk-v2-canonical-support.mjs';

// v2 C++ SDK 只承担 public carrier 与 C ABI 之间的机械搬运；canonical JSON 的
// 解析/编码始终委托给 OFSTD 既有实现，不能在模板中再生成一套 parser。
export function buildV2CppSdkMethodBody(fn, cAbi, context) {
  const callbackParam = cAbi.params.find((param) => param.marshalKind === 'callback');
  if (callbackParam && cAbi.resourceLifecycle === 'create' && cAbi.returns.abiKind === 'resource') {
    return buildV2CppCallbackRegistrationBody(cAbi, context, callbackParam);
  }
  const types = context.namedTypeModels ?? {};
  const ownerType = Object.values(types).find((type) =>
    type?.kind === 'resource' && type.publicOwner === fn.publicOwner);
  const allParams = buildInputMarshalModels(cAbi.params);
  const selfIndex = ownerType
    ? allParams.findIndex((param) => param.abiKind === 'resource' && param.resourceName === ownerType.name)
    : -1;
  const contextArgument = cAbi.requiresAuth
    ? 'context.nativeHandle()'
    : null;
  const companionInput = cAbi.resourceCompanion?.resource === 'handle' ? cAbi.resourceCompanion : null;
  const hiddenInput = (param) => companionInput && [companionInput.ownerParameter, companionInput.companionParameter].includes(param.name);
  const params = allParams.filter((param, index) => index !== selfIndex && !hiddenInput(param));
  const resourceParams = params.filter((param) => param.abiKind === 'resource');
  const firstResourceParam = resourceParams[0];
  const ownerGuard = selfIndex === -1
    ? ''
    : `${cAbi.resourceLifecycle === 'destroy' && companionInput ? '  if (handle_ == nullptr) return;\n' : ''}  if (handle_ == nullptr || owner_token_ == nullptr || !owner_token_->live) {
    throw OFSLError(OFSN_ERR_NOT_INITIALIZED);
  }`;
  const inputOwnerToken = selfIndex !== -1 ? 'owner_token_' : firstResourceParam ? 'owner_token' : null;
  const staticResourceOwnerGuard = selfIndex === -1 && firstResourceParam
    ? `  const auto owner_token = ${firstResourceParam.name}.bindingOwnerToken();
  if (owner_token == nullptr || !owner_token->live) {
    throw OFSLError(OFSN_ERR_NOT_INITIALIZED);
  }`
    : '';
  const inputGuards = resourceParams.map((param) => `  if (!${param.name}.bindingIsLiveFor(${inputOwnerToken})) {
    throw OFSLError(OFSN_ERR_NOT_INITIALIZED);
  }`).join('\n');
  const guards = [ownerGuard, staticResourceOwnerGuard, inputGuards].filter(Boolean).join('\n');
  const encodeLines = params.map((param) => {
    if (param.abiKind === 'union') {
      return `  const auto ${param.cName}_wire = ::openfsn::${context.moduleName}::ofsl_v2::encode${param.unionModel?.className ?? param.unionModel?.name}Wire(${param.name});`;
    }
    if (param.abiKind !== 'utf8_json') return '';
    return `  const auto ${param.cName}_json = ::openfsn::${context.moduleName}::ofsl_v2::encode(${param.name});`;
  }).filter(Boolean).join('\n');
  const wireParams = params.filter((param) => ['string', 'buffer', 'utf8_json'].includes(param.marshalKind));
  const bufferDeclarations = wireParams.map((param) => `  const auto ${param.cName}_len = static_cast<std::uint64_t>(${param.marshalKind === 'string' ? `${param.name}.size()` : param.abiKind === 'utf8_json' ? `${param.cName}_json.size()` : `${param.name}.size()`});
  auto* ${param.cName}_buf = static_cast<std::uint8_t*>(nullptr);`).join('\n');
  const bufferAcquisitions = wireParams.map((param) => {
    const source = param.marshalKind === 'string' ? param.name : param.abiKind === 'utf8_json' ? `${param.cName}_json` : param.name;
    return `    ${param.cName}_buf = ${param.cName}_len == 0 ? nullptr : static_cast<std::uint8_t*>(ofsn_alloc(${param.cName}_len));
    if (${param.cName}_len > 0 && ${param.cName}_buf == nullptr) throw OFSLError(OFSN_ERR_RESOURCE_EXHAUSTED);
    if (${param.cName}_len > 0) std::memcpy(${param.cName}_buf, ${source}.data(), static_cast<std::size_t>(${param.cName}_len));`;
  }).join('\n');
  const bufferReleases = [...wireParams].reverse().map((param) => `    ofsn_free(${param.cName}_buf);
    ${param.cName}_buf = nullptr;`).join('\n');
  const callArguments = allParams.flatMap((param, index) => {
    if (index === selfIndex) return 'handle_';
    if (hiddenInput(param)) {
      const field = param.name === companionInput.ownerParameter ? 'resource_owner_' : 'resource_companion_';
      return [`${field}.data()`, `static_cast<std::uint64_t>(${field}.size())`];
    }
    if (param.abiKind === 'resource') return [`${param.name}.bindingNativeHandle()`];
    if (param.abiKind === 'union') {
      return [
        `${param.cName}_wire.infoJson.empty() ? nullptr : ${param.cName}_wire.infoJson.data()`,
        `static_cast<std::uint64_t>(${param.cName}_wire.infoJson.size())`,
        `${param.cName}_wire.payload.empty() ? nullptr : ${param.cName}_wire.payload.data()`,
        `static_cast<std::uint64_t>(${param.cName}_wire.payload.size())`,
      ];
    }
    if (param.abiKind === 'utf8_json' || param.marshalKind === 'string' || param.marshalKind === 'buffer') {
      const pointer = param.marshalKind === 'string'
        ? `reinterpret_cast<const char*>(${param.cName}_buf)`
        : param.cName + '_buf';
      return [pointer, `${param.cName}_len`];
    }
    if (param.enumModel) return [`static_cast<std::int32_t>(${param.name})`];
    return [param.name];
  });
  if (cAbi.requiresAuth) callArguments.splice(cAbi.contextDeclarationIndex, 0, contextArgument);
  const call = (...outputArguments) => `${cAbi.cName}(${[...callArguments, ...outputArguments].join(', ')})`;
  const signature = '__V2_RETURN_TYPE__ __V2_OWNER_CLASS__::__V2_METHOD__(__V2_PARAM_LIST__)';
  const destroyed = selfIndex !== -1 ? 'bindingMarkDestroyed();'
    : firstResourceParam ? `${firstResourceParam.name}.bindingMarkDestroyed();` : '';
  const statusCheck = cppResourceCloseStatusCheck(fn, cAbi, context, destroyed);

  if (fn.operationModel && fn.operationSdkProjection) {
    // WHY：C++ 公开面返回契约结果；operation 句柄只在 RAII 作用域内存在。
    const operationType = fn.operationModel.handleType;
    const operationResult = buildV2CppOperationTake(fn, cAbi, context);
    const pendingState = `OFSN_${context.moduleName.toUpperCase()}_OPERATION_PENDING`;
    const operationPollWait = fn.isDeferredOperation ? '' : `    ${fn.operationModel.stateType} op_state{};
    std::uint32_t wy = 0U, wb = 0U;
    for (;;) {
      const auto poll_status = ${fn.operationModel.pollSymbol}(guard.value, &op_state);
      if (poll_status != OFSN_OK) throw OFSLError(poll_status);
      if (op_state != ${pendingState}) break;
      if (wy < 4U) { ++wy; std::this_thread::yield(); }
      else { wb = wb ? (wb < 8000U ? wb * 2U : 8000U) : 50U; std::this_thread::sleep_for(std::chrono::microseconds(wb)); }
    }
`;
    const operationStart = fn.isDeferredOperation
      ? (...outputArguments) => {
        const contextArgument = cAbi.requiresAuth ? `${callArguments[0]}, ` : '';
        const logicalArguments = cAbi.requiresAuth ? callArguments.slice(1) : callArguments;
        return `${fn.operationModel.startSymbol}(${contextArgument}0, 0, 0, 0${logicalArguments.length ? `, ${logicalArguments.join(', ')}` : ''}${outputArguments.length ? `, ${outputArguments.join(', ')}` : ''})`;
      }
      : call;
    const routeDiagnostic = context.moduleName === 'network_server'
      && fn.publicOwner === 'network_server.Server' && fn.publicMethod === 'listen';
    const placements = types.NetworkServerPlacement?.values ?? [];
    const placementType = '::openfsn::network_server::NetworkServerPlacement';
    const autoPlacement = placements.find((value) => value.name === 'AUTO');
    const routeSnapshot = routeDiagnostic ? `  const auto requested_placement = [&]() -> std::optional<${placementType}> {
    if (!options.placement) return static_cast<${placementType}>(${autoPlacement.value});
    switch (*options.placement) {
${placements.map((value) => `      case static_cast<${placementType}>(${value.value}):`).join('\n')}
        return options.placement;
      default: return std::nullopt;
    }
  }();
  try {\n` : '';
    const routeCatch = routeDiagnostic ? `  } catch (const OFSLError& error) {
    throw OFSLError(error, NetworkServerRouteDiagnostic{
        requested_placement, std::nullopt, std::nullopt, std::nullopt});
  }
` : '';
    return `${signature} {
${routeSnapshot}${guards}
${encodeLines}${encodeLines ? '\n' : ''}${bufferDeclarations}${bufferDeclarations ? '\n' : ''}  try {
${bufferAcquisitions}${bufferAcquisitions ? '\n' : ''}    ${operationType}* operation = nullptr;
    const auto status = ${operationStart('&operation')};
${statusCheck}
${bufferReleases}${bufferReleases ? '\n' : ''}    if (operation == nullptr) throw OFSLError(OFSN_ERR_INTERNAL);
    struct OperationGuard final {
      ${operationType}* value;
      ~OperationGuard() noexcept { if (value != nullptr) (void)${fn.operationModel.destroySymbol}(value); }
    } guard{operation};
${operationPollWait}    ${operationResult}
  } catch (...) {
${bufferReleases}
    throw;
  }
${routeCatch}}`;
  }

  if (cAbi.resourceLifecycle === 'destroy' && selfIndex !== -1
      && fn.publicMethod === 'dispose' && !cAbi.requiresAuth) {
    const destroyArguments = ['handle_'];
    return `void __V2_OWNER_CLASS__::dispose() noexcept {
  if (handle_ == nullptr || owner_token_ == nullptr || !owner_token_->live) return;
  const auto status = ${cAbi.cName}(${destroyArguments.join(', ')});
  if (status == OFSN_OK) bindingMarkDestroyed();
}`;
  }

  if (cAbi.returns.abiKind === 'resource') {
    const resourceCType = resourceReturnCType(cAbi);
    const ownerToken = selfIndex !== -1
      ? 'owner_token_'
      : firstResourceParam ? 'owner_token' : `::openfsn::${context.moduleName}::moduleOwnerToken()`;
    const companion = cAbi.resourceCompanion?.resource === 'return' ? cAbi.resourceCompanion : null;
    const prepareCompanion = companion ? `  std::vector<std::uint8_t> resource_owner(${companion.ownerParameter}.begin(), ${companion.ownerParameter}.end());
  std::vector<std::uint8_t> resource_companion(${companion.byteLength});
  std::uint64_t companion_length = 0;\n` : '';
    const createCall = companion
      ? call('resource_companion.data()', `static_cast<std::uint64_t>(${companion.byteLength})`, '&companion_length', '&out_handle')
      : call('&out_handle');
    return `${signature} {
${guards}
  auto result_owner_token = ${ownerToken};
${prepareCompanion}
${encodeLines}${encodeLines ? '\n' : ''}${bufferDeclarations}${bufferDeclarations ? '\n' : ''}  try {
${bufferAcquisitions}${bufferAcquisitions ? '\n' : ''}    ${resourceCType}* out_handle = nullptr;
    const auto status = ${createCall};
${statusCheck}
${bufferReleases}${bufferReleases ? '\n' : ''}    if (out_handle == nullptr) throw OFSLError(OFSN_ERR_INTERNAL);
    return __V2_RETURN_TYPE__(out_handle, std::move(result_owner_token)${companion ? ', std::move(resource_owner), std::move(resource_companion)' : ''});
  } catch (...) {
${bufferReleases}
    throw;
  }
}`;
  }

  const explicitOuts = cAbi.explicitOutParams ?? [];
  if (explicitOuts.length > 0) {
    const declarations = explicitOuts.map((param) => `    ${cppOutType(param)} out_${param.name}{};`).join('\n');
    const values = explicitOuts.map((param) => cppOutValue(param, context)).join(', ');
    return `${signature} {
${guards}
${encodeLines}${encodeLines ? '\n' : ''}${bufferDeclarations}${bufferDeclarations ? '\n' : ''}  try {
${bufferAcquisitions}${bufferAcquisitions ? '\n' : ''}${declarations}
    const auto status = ${call(...explicitOuts.map((param) => `&out_${param.name}`))};
${statusCheck}
${bufferReleases}${bufferReleases ? '\n' : ''}    return __V2_RESULT_TYPE__{${values}};
  } catch (...) {
${bufferReleases}
    throw;
  }
}`;
  }

  if (cAbi.returns.abiKind === 'void') {
    const destroyCommit = cAbi.resourceLifecycle === 'destroy'
      ? selfIndex !== -1
        ? '    bindingMarkDestroyed();\n'
        : firstResourceParam ? `    ${firstResourceParam.name}.bindingMarkDestroyed();\n` : ''
      : '';
    return `${signature} {
${guards}
${encodeLines}${encodeLines ? '\n' : ''}${bufferDeclarations}${bufferDeclarations ? '\n' : ''}  try {
${bufferAcquisitions}${bufferAcquisitions ? '\n' : ''}    const auto status = ${call()};
${statusCheck}
${destroyCommit}${bufferReleases}
  } catch (...) {
${bufferReleases}
    throw;
  }
}`;
  }

  if (cAbi.returns.abiKind === 'scalar') {
    const outType = cAbi.returns.enumModel?.cType ?? cAbi.returns.scalarDescriptor?.cType ?? 'std::int32_t';
    const value = cAbi.returns.enumModel
      ? `static_cast<__V2_RETURN_TYPE__>(out_value)`
      : cAbi.returns.scalarDescriptor?.name === 'bool' ? '(out_value != 0)' : 'out_value';
    const optional = cAbi.returns.isOptionalReturn === true;
    return `${signature} {
${guards}
${encodeLines}${encodeLines ? '\n' : ''}${bufferDeclarations}${bufferDeclarations ? '\n' : ''}  try {
${bufferAcquisitions}${bufferAcquisitions ? '\n' : ''}    ${outType} out_value{};${optional ? '\n    std::int32_t out_present = 0;' : ''}
    const auto status = ${call('&out_value', ...(optional ? ['&out_present'] : []))};
${statusCheck}
${bufferReleases}${bufferReleases ? '\n' : ''}${optional ? '    if (out_present == 0) return std::nullopt;\n' : ''}    return ${value};
  } catch (...) {
${bufferReleases}
    throw;
  }
}`;
  }

  const decodeType = cAbi.returns.isOptionalReturn
    ? cppV2Type(cAbi.returns.logicalType?.item, context)
    : cppV2Type(cAbi.returns.logicalType, context);
  const isComposite = cAbi.returns.abiKind === 'utf8_json';
  const decode = `::openfsn::${context.moduleName}::ofsl_v2::decode<${decodeType}>(out)`;
  const rawReturn = cAbi.returns.abiKind === 'string' ? 'std::string out(reinterpret_cast<const char*>(out_buf), static_cast<std::size_t>(out_len));' : 'std::vector<std::uint8_t> out(out_buf, out_buf + out_len);';
  const decodeReturn = isComposite
    ? (cAbi.returns.isOptionalReturn ? `std::optional<${decodeType}>{${decode}}` : decode)
    : 'out';
  const optional = cAbi.returns.isOptionalReturn;
  const optionalBufferReleases = bufferReleases === '' ? '' : bufferReleases.replaceAll(/^/gm, '  ');
  const outputLengthCheck = 'if (out_len > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) throw OFSLError(OFSN_ERR_RESOURCE_EXHAUSTED);';
  const presentCheck = optional
    ? 'if (out_present != 0 && out_present != 1) throw OFSLError(OFSN_ERR_INTERNAL);'
    : '';
  const probeAbsentReturn = optional
    ? `    if (out_present == 0) {
${optionalBufferReleases}
      return std::nullopt;
    }`
    : '';
  const formalAbsentReturn = optional
    ? `    if (out_present == 0) {
      ofsn_free(out_buf);
      out_buf = nullptr;
${optionalBufferReleases}
      return std::nullopt;
    }`
    : '';
  const retryOutputBuffer = `    if (status == OFSN_ERR_BUFFER_TOO_SMALL) {
      ofsn_free(out_buf);
      out_buf = nullptr;
      ${outputLengthCheck}
      out_buf = static_cast<std::uint8_t*>(ofsn_alloc(out_len == 0 ? 1 : out_len));
      if (out_buf == nullptr) throw OFSLError(OFSN_ERR_RESOURCE_EXHAUSTED);
      status = ${call('out_buf', 'out_len', '&out_len', ...(optional ? ['&out_present'] : []))};
    }`;
  return `${signature} {
${guards}
${encodeLines}${encodeLines ? '\n' : ''}${bufferDeclarations}${bufferDeclarations ? '\n' : ''}  auto* out_buf = static_cast<std::uint8_t*>(nullptr);
  try {
${bufferAcquisitions}${bufferAcquisitions ? '\n' : ''}    std::uint64_t out_len = 0;${optional ? '\n    std::int32_t out_present = 0;' : ''}
    auto status = ${call('nullptr', '0', '&out_len', ...(optional ? ['&out_present'] : []))};
    if (status != OFSN_OK && status != OFSN_ERR_BUFFER_TOO_SMALL) throw OFSLError(status);
${presentCheck ? `    ${presentCheck}\n` : ''}${probeAbsentReturn}${probeAbsentReturn ? '\n' : ''}    ${outputLengthCheck}
    out_buf = static_cast<std::uint8_t*>(ofsn_alloc(out_len == 0 ? 1 : out_len));
    if (out_buf == nullptr) throw OFSLError(OFSN_ERR_RESOURCE_EXHAUSTED);
    status = ${call('out_buf', 'out_len', '&out_len', ...(optional ? ['&out_present'] : []))};
${retryOutputBuffer}
${statusCheck}
${presentCheck ? `    ${presentCheck}\n` : ''}${formalAbsentReturn}${formalAbsentReturn ? '\n' : ''}
    ${rawReturn}
    ofsn_free(out_buf);
    out_buf = nullptr;
${bufferReleases}
    return ${decodeReturn};
  } catch (...) {
    ofsn_free(out_buf);
${bufferReleases}
    throw;
  }
}`;
}

export function buildV2WasmSdkMethodBody(fn, cAbi, context, {
  scopeParameterName = null,
  deferredScopeHelperName = null,
  scopeInvokerMethodName = null,
} = {}) {
  const params = buildInputMarshalModels(cAbi.params);
  const types = context.namedTypeModels ?? {};
  const qualifyTsType = (value) => qualifyV2TsTypeForContext(value, types, context.tsV2PublicTypeBindings);
  const ownerType = Object.values(types).find((type) => (
    type?.kind === 'resource' && type.publicOwner === fn.publicOwner
  ));
  const selfIndex = ownerType
    ? params.findIndex((param) => param.logicalType?.type === ownerType.name)
    : -1;
  const resourceInputs = params.filter((param, index) => param.abiKind === 'resource' && index !== selfIndex);
  const isInstanceMethod = selfIndex !== -1;
  const companionInput = cAbi.resourceCompanion?.resource === 'handle' ? cAbi.resourceCompanion : null;
  const hiddenInput = (param) => companionInput && [companionInput.ownerParameter, companionInput.companionParameter].includes(param.name);
  const cName = cAbi.cName;
  const moduleLoad = buildV2WasmModuleLoadStatement({
    isInstanceMethod,
    resourceLifecycle: cAbi.resourceLifecycle,
    scopeParameterName,
    moduleName: context.moduleName,
    publicOwner: fn.publicOwner,
  });
  const ownerToken = cAbi.returns.abiKind === 'resource' || resourceInputs.length > 0 || isInstanceMethod
    // WHY：module facade 是实例身份，不能信任 resource 自报 owner。
    ? '    const ownerToken: OfslOwnerToken = wasm;\n'
    : '';
  const resourceGuards = resourceInputs
    .map((param) => `    ${param.name}.assertOwner(ownerToken);`)
    .join('\n');
  const inputPreparation = params
    .filter((param, index) => index !== selfIndex && !hiddenInput(param))
    .map((param) => buildV2TsInputPreparation(param, qualifyTsType))
    .filter(Boolean)
    .join('\n');
  if (cAbi.params.some((param) => param.marshalKind === 'callback')) {
    return buildV2WasmCallbackRegistrationBody(fn, cAbi, context, params, {
      moduleLoad,
      ownerToken,
      resourceGuards,
    });
  }

  const inputArgs = params.flatMap((param, index) => {
    if (index === selfIndex) return ['this.liveHandle'];
    if (hiddenInput(param)) return [param.name === companionInput.ownerParameter ? 'this.resourceOwner!' : 'this.resourceCompanion!'];
    if (param.abiKind === 'resource') return [`readBindingHandle(${param.name})`];
    if (param.abiKind === 'union') return [`${param.name}Wire.infoJson`, `${param.name}Wire.payload`];
    if (param.abiKind === 'utf8_json') return [`${param.name}Json`];
    if (param.marshalKind === 'string') return [`${param.name}Utf8`];
    if (param.marshalKind === 'buffer') return [param.name];
    if (param.enumModel) return [`Number(${param.name})`];
    return [param.name];
  });
  const contextArgumentIndex = params.slice(0, cAbi.contextParameterIndex ?? 0)
    .reduce((count, param) => count + (param.abiKind === 'union' ? 2 : 1), 0);
  const contextInputArgument = cAbi.requiresAuth
    ? 'context'
    : null;
  const canonicalInputArgs = [...inputArgs];
  if (cAbi.requiresAuth) canonicalInputArgs.splice(contextArgumentIndex, 0, contextInputArgument);
  const callNoHandle = (resultSpec = v2WasmResultSpec(cAbi)) =>
    `await wasm.callNoHandle('${cName}', [${canonicalInputArgs.join(', ')}], ${resultSpec})`;
  const call = callNoHandle();
  const prefix = `${moduleLoad}${ownerToken}${resourceGuards ? `${resourceGuards}\n` : ''}${inputPreparation ? `${inputPreparation}\n` : ''}`;
  if (fn.operationModel && fn.operationSdkProjection) {
    if (fn.isDeferredOperation) {
      const deferredResult = buildV2TsDeferredResult(cAbi, context);
      const deferredInvocation = buildV2TsDeferredInvocationProjection({
        fn,
        cAbi,
        context,
        canonicalInputArgs,
        contextArgumentIndex,
        scopeParameterName,
        deferredScopeHelperName,
        scopeInvokerMethodName,
        isInstanceMethod,
      });
      return `${prefix}${deferredInvocation.scopedDispatcherSetup}    const deferredResult = await wasm.runDeferred({
      startExportName: '${fn.operationModel.startSymbol}',
      // WHY：deferred 与普通 C ABI 调用共用已插入 context 的参数序列，避免授权句柄在桥接时丢失。
      inputs: [${deferredInvocation.deferredStartArgs.join(', ')}],
      ${deferredInvocation.dispatcherArgument}
    });
${deferredResult}`;
    }
    // WHY：公开 async 方法内部完整消费 operation，避免把 unit-local 句柄泄漏到 SDK 用户面。
    const operation = fn.operationModel;
    const pollResult = `await operation.callNoHandle('${operation.pollSymbol}', [rawOperation], { outputs: [{ name: 'state', kind: 'int32' }] })`;
    const take = buildV2TsOperationTake(fn, cAbi, context, 'operation');
    const destroy = `await operation.destroyHandle('${operation.destroySymbol}', rawOperation);`;
    const operationInputs = canonicalInputArgs.map((argument) => argument === 'this.liveHandle' ? 'ofslResourceHandle' : argument);
    return `${prefix}${isInstanceMethod ? '    const ofslResourceHandle = this.liveHandle;\n' : ''}
    return wasm.call(async function(this: OfslWasmModule) {
    const operation = this;
    const rawOperation = await operation.callNoHandle('${cName}', [${operationInputs.join(', ')}], { kind: 'resource' }) as OfslHandle;
    if (rawOperation === null || rawOperation === undefined || rawOperation === 0 || rawOperation === 0n) {
      throw new OFSLError('${context.moduleName}', -999, 'OFSN_ERR_INTERNAL', 'async operation start returned no handle');
    }
    try {
      let pendingPolls = 0;
      while (true) {
        const state = ${pollResult} as { state: number };
        if (Number(state.state) !== 0) break;
        pendingPolls += 1;
        if (pendingPolls === 1) {
          await Promise.resolve().then(() => undefined);
        } else {
          await new Promise<void>((resolve) => {
            const g = globalThis as { setImmediate?: (f: () => void) => unknown; MessageChannel?: new () => { port1: { onmessage: (() => void) | null; close(): void }; port2: { postMessage(v: unknown): void; close(): void } } };
            if (typeof g.setImmediate === 'function') { g.setImmediate(resolve); return; }
            if (typeof g.MessageChannel === 'function') {
              const c = new g.MessageChannel();
              c.port1.onmessage = () => { c.port1.close(); c.port2.close(); resolve(); };
              c.port2.postMessage(undefined);
              return;
            }
            Promise.resolve().then(resolve);
          });
        }
      }
      ${take}
    } finally {
      ${destroy}
    }
    });`;
  }
  if (cAbi.resourceLifecycle === 'destroy' && isInstanceMethod) {
    const destroy = cAbi.requiresAuth
      ? `await wasm.callNoHandle('${cName}', [${canonicalInputArgs.join(', ')}], 'void');`
      : `await wasm.destroyHandle('${cName}', this.liveHandle);`;
    const close = tsResourceCloseCall(fn, cAbi, context, destroy);
    return `${prefix}    if (this.isDestroyedFor(ownerToken)) return;\n    this.assertLive();\n    ${close}\n    this.markDestroyed();`;
  }
  if (cAbi.returns.abiKind === 'resource') {
    const resourceName = qualifyTsType(cAbi.returns.resourceName ?? cAbi.returns.publicTypes?.ts ?? 'Resource');
    const companion = cAbi.resourceCompanion;
    if (companion?.resource === 'return') {
      return `${prefix}    const resourceOwner = ${companion.ownerParameter}.slice();
    const result = ${callNoHandle(`{ kind: 'resource', companion: { name: '${companion.companionParameter}', byteLength: ${companion.byteLength} } }`)} as { handle: OfslHandle; companion: Uint8Array };
    return ${resourceName}.createFromOwner(ownerToken, wasm, result.handle, ownerToken, undefined, { owner: resourceOwner, companion: result.companion });`;
    }
    return `${prefix}    const raw = ${callNoHandle("{ kind: 'resource' }")};\n    if (raw === null || raw === undefined) throw new OFSLError('${context.moduleName}', -999, 'OFSN_ERR_INTERNAL', 'resource create returned no handle');\n    return ${resourceName}.createFromOwner(ownerToken, wasm, raw as OfslHandle, ownerToken);`;
  }
  if ((cAbi.explicitOutParams?.length ?? 0) > 0) {
    const fields = cAbi.explicitOutParams.map((param) =>
      `      ${param.name}: ${buildV2TsScalarRead(`result.${param.name}`, param, types, context.tsV2PublicTypeBindings)},`).join('\n');
    return `${prefix}    const result = ${callNoHandle()} as Record<string, boolean | number | bigint>;\n    return {\n${fields}\n    };`;
  }
  if (cAbi.returns.abiKind === 'utf8_json') {
    const cast = cAbi.returns.publicTypes?.ts && cAbi.returns.publicTypes.ts !== 'unknown'
      ? ` as ${qualifyV2TsTypeForContext(cAbi.returns.publicTypes.ts, context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings)}`
      : '';
    const optional = cAbi.returns.isOptionalReturn === true;
    const rawType = optional ? 'Uint8Array | null' : 'Uint8Array';
    const decode = optional
      ? `raw === null ? null : decodeOfslCanonicalJson(${JSON.stringify(cAbi.returns.logicalType)}, raw, { types: OFSL_CANONICAL_JSON_TYPES, profile: 'v2' })${cast}`
      : `decodeOfslCanonicalJson(${JSON.stringify(cAbi.returns.logicalType)}, raw, { types: OFSL_CANONICAL_JSON_TYPES, profile: 'v2' })${cast}`;
    return `${prefix}    const raw = ${callNoHandle()} as ${rawType};\n    return ${decode};`;
  }
  if (cAbi.returns.abiKind === 'scalar') {
    const scalar = cAbi.returns.scalarDescriptor?.name;
    const value = ['int64', 'uint64'].includes(scalar) ? 'result as bigint' : scalar === 'bool' ? 'result as boolean' : 'Number(result)';
    const enumCast = cAbi.returns.enumModel ? ` as ${qualifyTsType(cAbi.returns.enumModel.name)}` : '';
    const returnedValue = cAbi.returns.isOptionalReturn === true
      ? `result === null ? null : ${value}${enumCast}`
      : `${value}${enumCast}`;
    return `${prefix}    const result = ${callNoHandle()};\n    return ${returnedValue};`;
  }
  if (cAbi.returns.abiKind === 'bytes') {
    const returnType = cAbi.returns.isOptionalReturn === true ? 'Uint8Array | null' : 'Uint8Array';
    return `${prefix}    return ${callNoHandle()} as ${returnType};`;
  }
  if (cAbi.returns.abiKind === 'string') {
    const returnType = cAbi.returns.isOptionalReturn === true ? 'string | null' : 'string';
    return `${prefix}    return ${callNoHandle()} as ${returnType};`;
  }
  if (cAbi.resourceLifecycle === 'destroy') {
    const resourceName = resourceInputs[0]?.name ?? 'resource';
    return `${prefix}    ${callNoHandle("'void'")};\n    ${resourceName}.markDestroyed();`;
  }
  return `${prefix}    ${callNoHandle("'void'")};`;
}

function buildV2TsInputPreparation(param, qualifyTsType) {
  if (param.abiKind === 'union') {
    const logicalName = qualifyTsType(param.unionModel?.className ?? param.unionModel?.name);
    return `    const ${param.name}Wire = encode${logicalName}Transport(${param.name});`;
  }
  if (param.abiKind === 'utf8_json') {
    return `    const ${param.name}Json = OFSL_TEXT_ENCODER.encode(encodeOfslCanonicalJson(${JSON.stringify(param.logicalType)}, ${param.name}, { types: OFSL_CANONICAL_JSON_TYPES, profile: 'v2' }));`;
  }
  if (param.marshalKind === 'buffer') {
    return `    if (!(${param.name} instanceof Uint8Array)) throw new TypeError('${param.name} must be Uint8Array');`;
  }
  if (param.marshalKind === 'string') {
    return `    if (typeof ${param.name} !== 'string') throw new TypeError('${param.name} must be string');\n    const ${param.name}Utf8 = OFSL_TEXT_ENCODER.encode(${param.name});`;
  }
  if (param.abiKind === 'scalar' && !param.enumModel) {
    return buildTypescriptScalarValidationStatement(param);
  }
  return '';
}

function v2WasmResultSpec(cAbi) {
  if ((cAbi.explicitOutParams?.length ?? 0) > 0) {
    const outputs = cAbi.explicitOutParams.map((param) => {
      const kind = param.enumModel ? 'int32' : param.scalarDescriptor?.name ?? 'int32';
      const width = param.scalarDescriptor?.width;
      const signed = param.scalarDescriptor?.signed;
      return `{ name: '${param.name}', kind: '${kind}'${width ? `, width: ${width}` : ''}${signed === undefined ? '' : `, signed: ${signed}`}${param.scalarDescriptor?.float ? ', scalarWidth: ' + (width === 32 ? 4 : 8) : ''} }`;
    });
    return `{ outputs: [${outputs.join(', ')}] }`;
  }
  if (cAbi.returns.abiKind === 'scalar') {
    const kind = cAbi.returns.enumModel ? 'int32' : cAbi.returns.scalarDescriptor?.name ?? 'int32';
    return `{ kind: '${kind}', optional: ${cAbi.returns.isOptionalReturn === true} }`;
  }
  if (cAbi.returns.abiKind === 'utf8_json') {
    return `{ kind: 'utf8_json', optional: ${cAbi.returns.isOptionalReturn === true} }`;
  }
  if (cAbi.returns.abiKind === 'bytes' || cAbi.returns.abiKind === 'string') {
    const kind = cAbi.returns.abiKind;
    return cAbi.returns.isOptionalReturn === true
      ? `{ kind: '${kind}', optional: true }`
      : `'${kind}'`;
  }
  return `'${cAbi.returns.abiKind === 'resource' ? 'resource' : cAbi.returns.abiKind}'`;
}

function buildV2TsOperationTake(fn, cAbi, context, runtime = 'wasm') {
  const operation = fn.operationModel;
  if (operation.metadataPayload?.shape === 'struct') {
    const typeName = qualifyV2TsTypeForContext(operation.metadataPayload.typeName, context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings);
    const rawField = operation.metadataPayload.rawField.name;
    const rawAssignment = rawField === 'payload' ? 'payload' : `${rawField}: payload`;
    return `      const infoJson = await ${runtime}.callBytesVector('${operation.takeSymbol}', rawOperation, []);
      const payload = await ${runtime}.callBytesVector('${operation.payloadTakeSymbol}', rawOperation, []);
      const metadata = parseStrictJson(infoJson, { label: '${context.moduleName}.${operation.takeSymbol}' }) as Omit<${typeName}, '${rawField}'>;
      return { ...metadata, ${rawAssignment} } as ${typeName};`;
  }
  if (cAbi.returns.abiKind === 'union') {
    const className = cAbi.returns.unionModel?.className ?? cAbi.returns.unionModel?.name;
    const logicalName = qualifyV2TsTypeForContext(className, context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings);
    return `      const infoJson = await ${runtime}.callBytesVector('${operation.takeSymbol}', rawOperation, []);
      const payload = await ${runtime}.callBytesVector('${operation.payloadTakeSymbol}', rawOperation, []);
      return decode${logicalName}Transport(infoJson, payload);`;
  }
  if (cAbi.returns.abiKind === 'void' && (cAbi.explicitOutParams?.length ?? 0) === 0) {
    return `      await ${runtime}.callNoHandle('${operation.takeSymbol}', [rawOperation], 'void');
      return undefined;`;
  }
  if (cAbi.returns.abiKind === 'bytes' || cAbi.returns.abiKind === 'string' || cAbi.returns.abiKind === 'utf8_json') {
    if (cAbi.returns.abiKind === 'utf8_json' && cAbi.returns.isOptionalReturn === true) return nullableJsonTsSdkTake(operation, cAbi, context, runtime);
    const raw = `await ${runtime}.callBytesVector('${operation.takeSymbol}', rawOperation, [])`;
    if (cAbi.returns.abiKind === 'bytes') {
      return `      return ${raw} as Uint8Array;`;
    }
    if (cAbi.returns.abiKind === 'string') {
      return `      return new TextDecoder().decode(${raw});`;
    }
    const cast = cAbi.returns.publicTypes?.ts && cAbi.returns.publicTypes.ts !== 'unknown'
      ? ` as ${qualifyV2TsTypeForContext(cAbi.returns.publicTypes.ts, context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings)}`
      : '';
    const decode = `decodeOfslCanonicalJson(${JSON.stringify(cAbi.returns.logicalType)}, raw, { types: OFSL_CANONICAL_JSON_TYPES, profile: 'v2' })${cast}`;
    return `      const raw = await ${runtime}.callBytesVector('${operation.takeSymbol}', rawOperation, []);
      return ${decode};`;
  }
  if (cAbi.returns.abiKind === 'scalar') {
    const spec = v2WasmResultSpec(cAbi);
    const value = buildV2TsScalarRead('result', cAbi.returns, context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings);
    return `      const result = await ${runtime}.callNoHandle('${operation.takeSymbol}', [rawOperation], ${spec});
      return ${value};`;
  }
  if (cAbi.returns.abiKind === 'resource') {
    const resourceName = qualifyV2TsTypeForContext(cAbi.returns.resourceName ?? 'Resource', context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings);
    return `      const raw = await ${runtime}.callNoHandle('${operation.takeSymbol}', [rawOperation], { kind: 'resource' });
      if (raw === null || raw === undefined || raw === 0 || raw === 0n) throw new OFSLError('${context.moduleName}', -999, 'OFSN_ERR_INTERNAL', 'async resource take returned no handle');
      return ${resourceName}.createFromOwner(ownerToken, wasm, raw as OfslHandle, ownerToken);`;
  }
  if ((cAbi.explicitOutParams?.length ?? 0) === 1 && cAbi.explicitOutParams[0].abiKind === 'scalar') {
    const param = cAbi.explicitOutParams[0];
    const spec = v2WasmResultSpec(cAbi);
    const fields = `      ${param.name}: ${buildV2TsScalarRead(`result.${param.name}`, param, context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings)},`;
    return `      const result = await ${runtime}.callNoHandle('${operation.takeSymbol}', [rawOperation], ${spec}) as Record<string, boolean | number | bigint>;
      return {
${fields}
      };`;
  }
  throw new Error(`${cAbi.cName}: unsupported async operation result shape`);
}

function buildV2CppOperationTake(fn, cAbi, context) {
  const operation = fn.operationModel;
  if (fn.isDeferredOperation) return buildV2CppDeferredOperationTake(fn, cAbi, context);
  if (operation.metadataPayload?.shape === 'struct' || cAbi.returns.abiKind === 'union') {
    const className = operation.metadataPayload?.shape === 'struct'
      ? operation.metadataPayload.typeName
      : (cAbi.returns.unionModel?.className ?? cAbi.returns.unionModel?.name);
    return `${cppTakeOperationBuffer(operation.takeSymbol, 'info_json')}
    ${cppTakeOperationBuffer(operation.payloadTakeSymbol, 'payload')}
    return ::openfsn::${context.moduleName}::ofsl_v2::decode${className}Wire(info_json, payload);`;
  }
  if (cAbi.returns.abiKind === 'void' && (cAbi.explicitOutParams?.length ?? 0) === 0) {
    return `if (const auto take_status = ${operation.takeSymbol}(guard.value); take_status != OFSN_OK) throw OFSLError(take_status);
    return;`;
  }
  if (cAbi.returns.abiKind === 'bytes' || cAbi.returns.abiKind === 'string' || cAbi.returns.abiKind === 'utf8_json') {
    if (cAbi.returns.abiKind === 'utf8_json' && cAbi.returns.isOptionalReturn === true) return nullableJsonCppSdkTake(operation, cAbi, context);
    const result = `std::uint64_t output_length = 0;
    auto take_status = ${operation.takeSymbol}(guard.value, nullptr, 0, &output_length);
    if (take_status != OFSN_OK) throw OFSLError(take_status);
    std::vector<std::uint8_t> output(static_cast<std::size_t>(output_length));
    take_status = ${operation.takeSymbol}(guard.value, output.empty() ? nullptr : output.data(), output_length, &output_length);
    if (take_status != OFSN_OK) throw OFSLError(take_status);
    output.resize(static_cast<std::size_t>(output_length));`;
  if (cAbi.returns.abiKind === 'bytes') return `${result}\n    return output;`;
  if (cAbi.returns.abiKind === 'string') return `${result}\n    return std::string(output.begin(), output.end());`;
  return `${result}\n    return ::openfsn::${context.moduleName}::ofsl_v2::decode<__V2_RETURN_TYPE__>(output);`;
  }
  if (cAbi.returns.abiKind === 'scalar') {
    const outType = cAbi.returns.enumModel?.cType ?? cAbi.returns.scalarDescriptor?.cType ?? 'std::int32_t';
    const value = cAbi.returns.enumModel ? 'static_cast<__V2_RETURN_TYPE__>(out_value)'
      : cAbi.returns.scalarDescriptor?.name === 'bool' ? '(out_value != 0)' : 'out_value';
    return `${outType} out_value{};\n    if (const auto take_status = ${operation.takeSymbol}(guard.value, &out_value); take_status != OFSN_OK) throw OFSLError(take_status);\n    return ${value};`;
  }
  if (cAbi.returns.abiKind === 'resource') {
    const resourceCType = resourceReturnCType(cAbi);
    const ownerType = Object.values(context.namedTypeModels ?? {}).find((t) => t?.kind === 'resource' && t.publicOwner === fn.publicOwner);
    const allParams = buildInputMarshalModels(cAbi.params);
    const selfIndex = ownerType ? allParams.findIndex((p) => p.abiKind === 'resource' && p.resourceName === ownerType.name) : -1;
    const firstResourceParam = allParams.find((p, i) => p.abiKind === 'resource' && i !== selfIndex);
    const ownerToken = selfIndex !== -1 ? 'owner_token_' : firstResourceParam ? 'owner_token' : `::openfsn::${context.moduleName}::moduleOwnerToken()`;
    return `${resourceCType}* out_handle = nullptr;\n    if (const auto take_status = ${operation.takeSymbol}(guard.value, &out_handle); take_status != OFSN_OK) throw OFSLError(take_status);\n    if (out_handle == nullptr) throw OFSLError(OFSN_ERR_INTERNAL);\n    return __V2_RETURN_TYPE__(out_handle, ${ownerToken});`;
  }
  if ((cAbi.explicitOutParams?.length ?? 0) === 1 && cAbi.explicitOutParams[0].abiKind === 'scalar') {
    const p = cAbi.explicitOutParams[0];
    const outType = p.enumModel?.cType ?? p.scalarDescriptor?.cType ?? 'std::int32_t';
    const value = p.enumModel ? `static_cast<${cppV2Type(p.logicalType, context)}>(out_value)`
      : p.scalarDescriptor?.name === 'bool' ? '(out_value != 0)' : 'out_value';
    return `${outType} out_value{};\n    if (const auto take_status = ${operation.takeSymbol}(guard.value, &out_value); take_status != OFSN_OK) throw OFSLError(take_status);\n    return __V2_RESULT_TYPE__{${value}};`;
  }
  throw new Error(`${cAbi.cName}: unsupported async operation result shape`);
}

function buildV2TsScalarRead(expression, param, types = {}, bindings = {}) {
  const s = param.scalarDescriptor?.name;
  const v = s === 'bool' ? `${expression} as boolean` : ['int64', 'uint64'].includes(s) ? `${expression} as bigint` : `Number(${expression})`;
  return param.enumModel ? `${v} as ${qualifyV2TsTypeForContext(param.enumModel.name, types, bindings)}` : v;
}

function cppOutType(p) { return p.enumModel?.cType ?? p.scalarDescriptor?.cType ?? 'std::int32_t'; }
function cppOutValue(p, ctx) {
  if (p.enumModel) return `static_cast<${cppV2Type(p.logicalType, ctx)}>(out_${p.name})`;
  return p.scalarDescriptor?.name === 'bool' ? `(out_${p.name} != 0)` : `out_${p.name}`;
}
