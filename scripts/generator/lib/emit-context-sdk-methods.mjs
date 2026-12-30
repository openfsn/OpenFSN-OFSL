// @aiep ofsl-zero-trust-permission-runtime-closure-plan#generator-glue
// @aiep ofsl-zero-trust-permission-runtime-closure-plan#feature/generator-glue
// @aiep ofsl-filesystem-implementation-closure-plan#sdk-bindings
// @aiep ofsl-filesystem-implementation-closure-plan#feature/sdk-bindings
// Generator SDK 方法模型：把 C ABI 模型映射为 active SDK 的公开签名和方法体片段。

import { toPascalCase, toSnakeCase } from './emit-context-format.mjs';
import { buildInputMarshalModels } from './emit-context-sdk-input-marshal.mjs';
import {
  buildV2CppCanonicalSupport,
  buildV2CppSdkMethodBody,
  buildV2WasmSdkMethodBody,
} from './emit-context-sdk-v2-methods.mjs';
import {
  buildCppCallbackRegistrationBody,
} from './emit-context-sdk-callback-methods.mjs';
import {
  buildCppJsonEncodeStatement,
  cppParamTypeForSdk,
  cppTypeForAbiKind,
  namedStructTypeName,
  sdkTypeForTarget,
} from './emit-context-sdk-model.mjs';
import {
  buildCppHeaderSupportCode,
  buildCppOwnerLifecycleSupportCode,
  buildCppResourceSupportCode,
  buildCppSourceSupportCode,
  buildTypescriptSdkSupportModel,
} from './emit-context-sdk-support-code.mjs';

export function buildSdkMethodModel(fn, cAbi, context = {}) {
  const params = buildInputMarshalModels(cAbi.params).map((param) => ({
    ...param,
    name: param.name,
    cName: param.cName,
    abiKind: param.abiKind,
    marshalKind: param.marshalKind,
    publicTypes: param.publicTypes,
    logicalType: param.logicalType,
    cDecls: param.cDecls,
    scalarDescriptor: param.scalarDescriptor,
    enumModel: param.enumModel,
    cppDecl: `${cppParamTypeForSdk(param)} ${param.name}`,
    cppWireName: param.abiKind === 'utf8_json'
      ? `${toSnakeCase(param.name)}_json`
      : param.enumModel ? `toCValue(${param.name})` : param.name,
    cppEncodeStatement: buildCppJsonEncodeStatement(param),
  }));
  const resultModel = cAbi.explicitOutParams?.length > 0 ? {
    name: `${toPascalCase(fn.name)}Result`,
    fields: cAbi.explicitOutParams.map((param) => ({
      name: param.name,
      logicalType: param.logicalType,
      publicTypes: param.publicTypes,
    })),
  } : null;
  const cppReturnType = resultModel?.name ?? sdkTypeForTarget(cAbi.returns, 'cpp_sdk', cppTypeForAbiKind);
  const cppContextParam = cAbi.requires?.length > 0
    ? `const ofsl::${context.moduleName}::OfslContext& context`
    : '';
  const cppParamList = [cppContextParam, ...params.map((param) => param.abiKind === 'resource'
    ? `${cAbi.resourceLifecycle === 'destroy' ? '' : 'const '}${param.publicTypes?.cpp_sdk ?? 'void'}& ${param.name}`
    : param.cppDecl)].filter(Boolean).join(', ');
  const cppBody = buildCppSdkMethodBody(fn, cAbi, context, cppReturnType, cppParamList, params);
  const cppV2Body = context.isV2 === true
    ? buildV2CppSdkMethodBody(fn, cAbi, context)
    : cppBody;
  const cppV2DisposeBody = context.isV2 === true && cAbi.resourceLifecycle === 'destroy'
    ? buildV2CppSdkMethodBody(fn, cAbi, context)
    : '';
  return {
    resultModel,
    cppReturnType,
    cppParamList,
    cppBody: cppV2Body,
    cppV2DisposeBody,
    cppV2SupportCode: context.isV2 === true ? buildV2CppCanonicalSupport(context) : '',
    v2WasmBody: context.isV2 === true
      ? buildV2WasmSdkMethodBody(fn, cAbi, context)
      : '',
    ...buildTypescriptSdkSupportModel(context),
    cppHeaderSupportCode: buildCppHeaderSupportCode(context),
    cppSourceSupportCode: buildCppSourceSupportCode(context),
    cppResourceSupportCode: buildCppResourceSupportCode(context),
    cppOwnerLifecycleSupportCode: buildCppOwnerLifecycleSupportCode(context),
    methodName: fn.name,
  };
}
function buildCppSdkMethodBody(fn, cAbi, context, cppReturnType, cppParamList, params = cAbi.params) {
  const callbackParam = params.find((param) => param.marshalKind === 'callback');
  if (callbackParam && cAbi.resourceLifecycle === 'create' && cAbi.returns.abiKind === 'resource') {
    return buildCppCallbackRegistrationBody(fn, cAbi, context, cppReturnType, cppParamList, callbackParam);
  }
  const encodedStatements = params
    .map((param) => param.cppEncodeStatement)
    .filter(Boolean)
    .join('\n');
  const encodedPrefix = encodedStatements ? `${encodedStatements}\n` : '';
  const scalarValidation = params
    .filter((param) => param.scalarDescriptor?.float)
    .map((param) => `  if (!std::isfinite(${param.name})) {
    throw std::invalid_argument("${param.name} must be finite");
  }`)
    .join('\n');
  const scalarValidationPrefix = scalarValidation ? `${scalarValidation}\n` : '';
  const bufferParams = params.filter((param) => param.marshalKind === 'buffer' || param.marshalKind === 'string');
  const allocations = bufferParams
    .map((param) => `  const auto ${param.cName}_len = static_cast<std::uint64_t>(${param.cppWireName}.size());
  auto* ${param.cName}_buf = static_cast<std::uint8_t*>(nullptr);`)
    .join('\n');
  const acquisitions = bufferParams
    .map((param) => `    ${param.cName}_buf = ${param.cName}_len == 0 ? nullptr : static_cast<std::uint8_t*>(ofsn_alloc(${param.cName}_len));
    if (${param.cName}_len > 0 && ${param.cName}_buf == nullptr) {
      throw OFSLError(OFSN_ERR_RESOURCE_EXHAUSTED);
    }
    if (${param.cName}_len > 0) {
      std::memcpy(${param.cName}_buf, ${param.cppWireName}.data(), static_cast<std::size_t>(${param.cName}_len));
    }`)
    .join('\n');
  const releaseLines = [...bufferParams].reverse()
    .map((param) => `    ofsn_free(${param.cName}_buf);
    ${param.cName}_buf = nullptr;`)
    .join('\n');
  const catchReleaseLines = [...bufferParams].reverse()
    .map((param) => `    ofsn_free(${param.cName}_buf);
    ${param.cName}_buf = nullptr;`)
    .join('\n');
  const ownerGuard = `  if (handle_ == nullptr || owner_state_ == nullptr || !owner_state_->live) {
    throw OFSLError(OFSN_ERR_NOT_INITIALIZED);
  }`;
  const resourceGuards = [ownerGuard, ...params
    .filter((param) => param.abiKind === 'resource')
    .map((param) => `    if (!${param.name}.isLiveFor(owner_state_)) {
      throw OFSLError(OFSN_ERR_NOT_INITIALIZED);
    }`)]
    .join('\n');
  const callArgs = params
    .map((param) => param.marshalKind === 'buffer' || param.marshalKind === 'string'
      ? `${param.marshalKind === 'string' ? `reinterpret_cast<const char*>(${param.cName}_buf)` : `${param.cName}_buf`}, ${param.cName}_len`
      : param.marshalKind === 'resource' ? `${param.name}.nativeHandle()` : param.cppWireName)
    .join(', ');
  const prefixArgs = [cAbi.requires?.length > 0 ? 'context.nativeHandle()' : '', 'handle_', callArgs].filter(Boolean).join(', ');
  const callPrefix = `${cAbi.cName}(${prefixArgs}`;
  const signature = `${cppReturnType} ${context.sdkSurface}::${fn.name}(${cppParamList})`;

  if (cAbi.returns.abiKind === 'resource') {
    const resource = context.resourceModels.find((item) => item.name === cAbi.returns.resourceName);
    const optional = cAbi.returns.isOptionalReturn === true;
    return `${signature} {
${resourceGuards}
${scalarValidationPrefix}${encodedPrefix}${allocations}
  try {
${acquisitions}
    ${resource.cType}* out_handle = nullptr;
${optional ? '    std::int32_t out_present = 0;\n' : ''}    const auto status = ${callPrefix}, &out_handle${optional ? ', &out_present' : ''});
    if (status != OFSN_OK) {
      throw OFSLError(status);
    }
${releaseLines}
${optional ? `    if (out_present != 0 && out_present != 1) throw OFSLError(OFSN_ERR_INTERNAL);
    if (out_present == 0) return std::nullopt;
` : ''}    return ${resource.name}(out_handle, handle_, owner_state_);
  } catch (...) {
${catchReleaseLines}
    throw;
  }
}`;
  }

  if ((cAbi.explicitOutParams?.length ?? 0) > 0) {
    const declarations = cAbi.explicitOutParams
      .map((param) => `    ${param.enumModel?.cType ?? param.scalarDescriptor?.cType ?? 'int32_t'} out_${param.name} = 0;`)
      .join('\n');
    const outArgs = cAbi.explicitOutParams.map((param) => `&out_${param.name}`).join(', ');
    const values = cAbi.explicitOutParams.map((param) => param.enumModel
      ? `static_cast<${param.publicTypes?.cpp_sdk}>(out_${param.name})`
      : param.scalarDescriptor?.name === 'bool' ? `out_${param.name} != 0` : `out_${param.name}`).join(', ');
    return `${signature} {
${resourceGuards}
${scalarValidationPrefix}${encodedPrefix}${allocations}
  try {
${acquisitions}
${declarations}
    const auto status = ${callPrefix}, ${outArgs});
    if (status != OFSN_OK) throw OFSLError(status);
${releaseLines}
    return ${cppReturnType}{${values}};
  } catch (...) {
${catchReleaseLines}
    throw;
  }
}`;
  }

  if (cAbi.returns.abiKind === 'void') {
    if (cAbi.resourceLifecycle === 'destroy' && !cAbi.requiresAuth) {
      const resourceName = params.find((param) => param.abiKind === 'resource')?.name ?? 'handle';
      return `${signature} {
  if (${resourceName}.isDestroyedFor(owner_state_)) return;
${resourceGuards}
    const auto status = ${resourceName}.destroy();
    if (status != OFSN_OK) {
      throw OFSLError(status);
    }
}`;
    }
    return `${signature} {
${resourceGuards}
${scalarValidationPrefix}${encodedPrefix}${allocations}
  try {
${acquisitions}
    const auto status = ${callPrefix});
    if (status != OFSN_OK) {
      throw OFSLError(status);
    }
${cAbi.resourceLifecycle === 'destroy' ? `    ${params.find((param) => param.abiKind === 'resource')?.name ?? 'resource'}.markDestroyed();\n` : ''}
${releaseLines}
  } catch (...) {
${catchReleaseLines}
    throw;
  }
}`;
  }

  if (cAbi.returns.abiKind === 'scalar') {
    const outType = cAbi.returns.enumModel?.cType ?? cAbi.returns.scalarDescriptor?.cType ?? 'int32_t';
    const returnValue = cAbi.returns.enumModel
      ? `static_cast<${cppReturnType}>(out_value)`
      : cAbi.returns.scalarDescriptor?.name === 'bool' ? 'out_value != 0' : 'out_value';
    const optional = cAbi.returns.isOptionalReturn;
    return `${signature} {
${resourceGuards}
${scalarValidationPrefix}${encodedPrefix}${allocations}
  try {
${acquisitions}
    ${outType} out_value = 0;
${optional ? '    std::int32_t out_present = 0;\n' : ''}    const auto status = ${callPrefix}, &out_value${optional ? ', &out_present' : ''});
    if (status != OFSN_OK) {
      throw OFSLError(status);
    }
${optional ? `    if (out_present != 0 && out_present != 1) throw OFSLError(OFSN_ERR_INTERNAL);
    if (out_present == 0) {
${releaseLines}
      return std::nullopt;
    }
` : ''}${releaseLines}
    return ${optional ? `${cppReturnType}{${returnValue}}` : returnValue};
  } catch (...) {
${catchReleaseLines}
    throw;
  }
}`;
  }

  const namedReturnType = namedStructTypeName(cAbi.returns.logicalType, context);
  const decodeReturn = cAbi.returns.abiKind === 'utf8_json' && namedReturnType
    ? `decode${namedReturnType}(out)`
    : cAbi.returns.abiKind === 'utf8_json'
      ? `readJsonValue<${cppReturnType}>(out)`
    : 'out';
  const returnValue = cAbi.returns.abiKind === 'string' || cAbi.returns.abiKind === 'utf8_json'
    ? `std::string out;
    if (out_len > 0) {
      out.assign(reinterpret_cast<const char*>(out_buf), static_cast<std::size_t>(out_len));
    }`
    : `std::vector<std::uint8_t> out;
    if (out_len > 0) {
      out.assign(out_buf, out_buf + out_len);
    }`;
  const allocateOutputBuffer = `    if (out_len > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
      throw OFSLError(OFSN_ERR_RESOURCE_EXHAUSTED);
    }
    out_buf = static_cast<std::uint8_t*>(ofsn_alloc(out_len == 0 ? 1 : out_len));
    if (out_buf == nullptr) {
      throw OFSLError(OFSN_ERR_RESOURCE_EXHAUSTED);
    }`;
  const retryOutputBuffer = (outPresentArg = '') => `    if (status == OFSN_ERR_BUFFER_TOO_SMALL) {
      ofsn_free(out_buf);
      out_buf = nullptr;
${allocateOutputBuffer}
      status = ${callPrefix}, out_buf, out_len, &out_len${outPresentArg});
    }`;
  if (['string', 'bytes', 'utf8_json'].includes(cAbi.returns.abiKind) && cAbi.returns.isOptionalReturn) {
    return `${signature} {
${resourceGuards}
${scalarValidationPrefix}${encodedPrefix}${allocations}
  auto* out_buf = static_cast<std::uint8_t*>(nullptr);
  try {
${acquisitions}
    std::uint64_t out_len = 0;
    std::int32_t out_present = 0;
    auto status = ${callPrefix}, nullptr, 0, &out_len, &out_present);
    if (status != OFSN_OK) {
      throw OFSLError(status);
    }
    if (out_present != 0 && out_present != 1) {
      throw OFSLError(OFSN_ERR_INTERNAL);
    }
    if (out_present == 0) {
${releaseLines}
      return std::nullopt;
    }

${allocateOutputBuffer}

    status = ${callPrefix}, out_buf, out_len, &out_len, &out_present);
${retryOutputBuffer(', &out_present')}
    if (status != OFSN_OK) {
      throw OFSLError(status);
    }
    if (out_present != 0 && out_present != 1) {
      throw OFSLError(OFSN_ERR_INTERNAL);
    }
    if (out_present == 0) {
      ofsn_free(out_buf);
      out_buf = nullptr;
${releaseLines}
      return std::nullopt;
    }

    ${returnValue}
    ofsn_free(out_buf);
    out_buf = nullptr;
${releaseLines}
    return ${decodeReturn};
  } catch (...) {
    ofsn_free(out_buf);
    out_buf = nullptr;
${catchReleaseLines}
    throw;
  }
}`;
  }
  return `${signature} {
${resourceGuards}
${scalarValidationPrefix}${encodedPrefix}${allocations}
  auto* out_buf = static_cast<std::uint8_t*>(nullptr);
  try {
${acquisitions}
    std::uint64_t out_len = 0;
    auto status = ${callPrefix}, nullptr, 0, &out_len);
    if (status != OFSN_OK) {
      throw OFSLError(status);
    }

${allocateOutputBuffer}

    status = ${callPrefix}, out_buf, out_len, &out_len);
${retryOutputBuffer()}
    if (status != OFSN_OK) {
      throw OFSLError(status);
    }

    ${returnValue}
    ofsn_free(out_buf);
    out_buf = nullptr;
${releaseLines}
    return ${decodeReturn};
  } catch (...) {
    ofsn_free(out_buf);
    out_buf = nullptr;
${catchReleaseLines}
    throw;
  }
}`;
}
