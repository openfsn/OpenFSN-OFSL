import { cppV2Type } from './emit-context-sdk-v2-types.mjs';
import { qualifyV2TsTypeForContext } from './emit-context-v2-projection.mjs';

// Nullable JSON Future 的 C ABI presence 投影与 SDK 消费包装。

export function nullableJsonTakePrototype(model) {
  return `ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length, int32_t* out_present);`;
}

export function nullableJsonStateField() {
  return 'std::int32_t result_present = 0;';
}

export function nullableJsonTakeDefinition(model, statePrefix, nativeGuard = null) {
  const nativeLock = nativeGuard ? `#if ${nativeGuard}\n  std::lock_guard<std::mutex> lock(operation->mutex);\n#endif\n` : '';
  return `ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length, int32_t* out_present) {
  if (operation == nullptr || output_length == nullptr || out_present == nullptr) return OFSN_ERR_NULL_PTR;
${nativeLock}  if (operation->destroyed) return OFSN_ERR_NOT_INITIALIZED;
  if (operation->state == ${statePrefix}_CONSUMED) return OFSN_ERR_BUSY;
  if (operation->state == ${statePrefix}_FAILED) return operation->status;
  if (operation->state != ${statePrefix}_READY) return OFSN_ERR_BUSY;
  if (output == nullptr) {
    if (output_capacity != 0) return OFSN_ERR_NULL_PTR;
    *output_length = operation->output_length;
    *out_present = operation->result_present;
    return OFSN_OK;
  }
  *output_length = operation->output_length;
  *out_present = operation->result_present;
  if (output_capacity < operation->output_length) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (operation->output_length != 0) std::memcpy(output, operation->output.data(), static_cast<std::size_t>(operation->output_length));
  operation->state = ${statePrefix}_CONSUMED;
  return OFSN_OK;
}`;
}

export function nullableJsonAnchorCall({ model, generatedCoreAnchor, prefix }) {
  const callArgs = [
    ...prefix,
    'operation->output.data()',
    'operation->output_length',
    '&operation->output_length',
    '&operation->result_present',
  ];
  return [
    `    operation->output.resize(static_cast<std::size_t>(${model.outputLimitBytes}ULL));`,
    `    operation->output_length = ${model.outputLimitBytes}ULL;`,
    `    operation_status = ${generatedCoreAnchor}(${callArgs.join(', ')});`,
    `    if (operation_status == OFSN_ERR_BUFFER_TOO_SMALL || operation->output_length > ${model.outputLimitBytes}ULL) {`,
    '      operation->output.clear();',
    '      operation->output_length = 0;',
    '      operation->result_present = 0;',
    '      operation_status = OFSN_ERR_RESOURCE_EXHAUSTED;',
    '    } else if (operation_status == OFSN_OK && ((operation->result_present != 0 && operation->result_present != 1) || (operation->result_present == 0 && operation->output_length != 0))) {',
    '      operation->output.clear();',
    '      operation->output_length = 0;',
    '      operation->result_present = 0;',
    '      operation_status = OFSN_ERR_INTERNAL;',
    '    } else if (operation_status == OFSN_OK) {',
    '      operation->output.resize(static_cast<std::size_t>(operation->output_length));',
    '    } else {',
    '      operation->output.clear();',
    '      operation->output_length = 0;',
    '      operation->result_present = 0;',
    '    }',
  ].join('\n');
}

export function nullableJsonTsTakeType() {
  return 'Uint8Array | null';
}

export function nullableJsonTsTakeBody(model, {
  runtime = 'this.wasm',
  operationHandle = 'this.operation',
  returnValue = 'output',
  indent = '    ',
} = {}) {
  return `const output = await ${runtime}.callOptionalBytesVector('${model.takeSymbol}', ${operationHandle}, []);
${indent}if (output === null) return null;
${indent}return ${returnValue};`;
}

export function nullableJsonCppTakeType() {
  return '::openfsn::Result<::openfsn::Optional<::openfsn::Bytes>>';
}

export function nullableJsonCppTakeBody(model, {
  moduleName = model.moduleName ?? '',
  operationHandle = 'operation_',
  statusName = 'ofsl_status_',
  resultAlias = '::openfsn::Result<::openfsn::Optional<::openfsn::Bytes>>',
} = {}) {
  const modLit = JSON.stringify(moduleName);
  return `using R_ = ${resultAlias};
  uint64_t ofsl_len_ = 0U;
  int32_t ofsl_present_ = 0;
  ofsn_status_t ${statusName} = ${model.takeSymbol}(${operationHandle}, nullptr, 0U, &ofsl_len_, &ofsl_present_);
  if (${statusName} != OFSN_OK) return R_::failure(${modLit}, ${statusName});
  if (ofsl_present_ != 0 && ofsl_present_ != 1) return R_::failure(${modLit}, OFSN_ERR_INTERNAL);
  if (ofsl_present_ == 0) {
    if (ofsl_len_ != 0U) return R_::failure(${modLit}, OFSN_ERR_INTERNAL);
    uint8_t ofsl_empty_ = 0U;
    ${statusName} = ${model.takeSymbol}(${operationHandle}, &ofsl_empty_, 0U, &ofsl_len_, &ofsl_present_);
    if (${statusName} != OFSN_OK) return R_::failure(${modLit}, ${statusName});
    if (ofsl_len_ != 0U || ofsl_present_ != 0) return R_::failure(${modLit}, OFSN_ERR_INTERNAL);
    return R_::success(::openfsn::nullopt);
  }
  ::openfsn::detail::OfsnAllocGuard ofsl_buf_;
  uint64_t ofsl_cap_ = ofsl_len_;
  ${statusName} = ::openfsn::detail::allocExact(ofsl_cap_, ofsl_buf_);
  if (${statusName} != OFSN_OK) return R_::failure(${modLit}, ${statusName});
  uint8_t ofsl_empty_ = 0U;
  ${statusName} = ${model.takeSymbol}(${operationHandle}, ofsl_cap_ != 0U ? ofsl_buf_.as<uint8_t>() : &ofsl_empty_, ofsl_cap_, &ofsl_len_, &ofsl_present_);
  if (${statusName} != OFSN_OK) return R_::failure(${modLit}, ${statusName});
  if (ofsl_present_ != 1 || ofsl_len_ > ofsl_cap_) return R_::failure(${modLit}, OFSN_ERR_INTERNAL);
  return R_::success(::openfsn::Optional<::openfsn::Bytes>(::openfsn::detail::adoptGuard(ofsl_buf_, ofsl_len_, ofsl_cap_)));`;
}

export function nullableJsonCppSdkTake(model, cAbi, context, failFn = null) {
  const decodeType = cppV2Type(cAbi.returns.logicalType?.item, context);
  const modLit = JSON.stringify(context.moduleName);
  const fail = failFn ?? ((code) => `return R_::failure(${modLit}, ${code});`);
  return `uint64_t ofsl_len_ = 0U;
  int32_t ofsl_present_ = 0;
  ofsn_status_t ofsl_take_status_ = ${model.takeSymbol}(ofsl_guard_.value, nullptr, 0U, &ofsl_len_, &ofsl_present_);
  if (ofsl_take_status_ != OFSN_OK) ${fail('ofsl_take_status_')}
  if (ofsl_present_ != 0 && ofsl_present_ != 1) ${fail('OFSN_ERR_INTERNAL')}
  if (ofsl_present_ == 0) {
    if (ofsl_len_ != 0U) ${fail('OFSN_ERR_INTERNAL')}
    uint8_t ofsl_empty_ = 0U;
    ofsl_take_status_ = ${model.takeSymbol}(ofsl_guard_.value, &ofsl_empty_, 0U, &ofsl_len_, &ofsl_present_);
    if (ofsl_take_status_ != OFSN_OK) ${fail('ofsl_take_status_')}
    if (ofsl_len_ != 0U || ofsl_present_ != 0) ${fail('OFSN_ERR_INTERNAL')}
    return R_::success(::openfsn::nullopt);
  }
  ::openfsn::detail::OfsnAllocGuard ofsl_buf_;
  uint64_t ofsl_cap_ = ofsl_len_;
  ofsl_take_status_ = ::openfsn::detail::allocExact(ofsl_cap_, ofsl_buf_);
  if (ofsl_take_status_ != OFSN_OK) ${fail('ofsl_take_status_')}
  uint8_t ofsl_empty_ = 0U;
  ofsl_take_status_ = ${model.takeSymbol}(ofsl_guard_.value, ofsl_cap_ != 0U ? ofsl_buf_.as<uint8_t>() : &ofsl_empty_, ofsl_cap_, &ofsl_len_, &ofsl_present_);
  if (ofsl_take_status_ != OFSN_OK) ${fail('ofsl_take_status_')}
  if (ofsl_present_ != 1 || ofsl_len_ > ofsl_cap_) ${fail('OFSN_ERR_INTERNAL')}
  const ::openfsn::Bytes ofsl_raw_ = ::openfsn::detail::adoptGuard(ofsl_buf_, ofsl_len_, ofsl_cap_);
  ${decodeType} ofsl_decoded_{};
  const ofsn_status_t ofsl_dec_status_ = ::openfsn::decodeCanonicalJson<${decodeType}>(ofsl_raw_.view(), ofsl_decoded_);
  if (ofsl_dec_status_ != OFSN_OK) ${fail('ofsl_dec_status_')}
  return R_::success(::openfsn::Optional<${decodeType}>(::openfsn::detail::mv(ofsl_decoded_)));`;
}

export function nullableJsonTsSdkTake(model, cAbi, context, runtime) {
  const publicType = cAbi.returns.publicTypes?.ts;
  const cast = publicType && publicType !== 'unknown'
    ? ` as ${qualifyV2TsTypeForContext(publicType, context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings)}`
    : '';
  const decode = `decodeOfslCanonicalJson(${JSON.stringify(cAbi.returns.logicalType?.item)}, output, { types: OFSL_CANONICAL_JSON_TYPES, profile: 'v2' })${cast}`;
  return nullableJsonTsTakeBody(model, {
    runtime,
    operationHandle: 'rawOperation',
    returnValue: decode,
    indent: '      ',
  });
}
