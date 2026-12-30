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
  return 'std::optional<std::vector<std::uint8_t>>';
}

export function nullableJsonCppTakeBody(model, {
  operationHandle = 'operation_',
  statusName = 'status',
  returnValue = 'output',
} = {}) {
  return `std::uint64_t length = 0;
  std::int32_t present = 0;
  auto ${statusName} = ${model.takeSymbol}(${operationHandle}, nullptr, 0, &length, &present);
  if (${statusName} != OFSN_OK) throw OFSLError(${statusName});
  if (present != 0 && present != 1) throw OFSLError(OFSN_ERR_INTERNAL);
  if (present == 0) {
    if (length != 0) throw OFSLError(OFSN_ERR_INTERNAL);
    std::uint8_t emptyOutput{};
    ${statusName} = ${model.takeSymbol}(${operationHandle}, &emptyOutput, 0, &length, &present);
    if (${statusName} != OFSN_OK) throw OFSLError(${statusName});
    if (length != 0 || present != 0) throw OFSLError(OFSN_ERR_INTERNAL);
    return std::nullopt;
  }
  std::vector<std::uint8_t> output(static_cast<std::size_t>(length));
  std::uint8_t emptyOutput{};
  ${statusName} = ${model.takeSymbol}(${operationHandle}, output.empty() ? &emptyOutput : output.data(), length, &length, &present);
  if (${statusName} != OFSN_OK) throw OFSLError(${statusName});
  if (present != 1) throw OFSLError(OFSN_ERR_INTERNAL);
  output.resize(static_cast<std::size_t>(length));
  return ${returnValue};`;
}

export function nullableJsonCppSdkTake(model, cAbi, context) {
  const decodeType = cppV2Type(cAbi.returns.logicalType?.item, context);
  const decode = `::openfsn::${context.moduleName}::ofsl_v2::decode<${decodeType}>(output)`;
  return nullableJsonCppTakeBody(model, {
    operationHandle: 'guard.value',
    statusName: 'take_status',
    returnValue: `__V2_RETURN_TYPE__{${decode}}`,
  });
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
