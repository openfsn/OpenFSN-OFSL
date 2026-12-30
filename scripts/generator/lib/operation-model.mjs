// 通用 async declaration 的 unit-local operation ABI 投影。

import { resolveFamilyUnitCSymbolNamespace } from '../../compiler/lib/v2-public-surface-registry.mjs';
import { buildContextPermissionChecks } from './context-permission-checks.mjs';
import {
  nullableJsonAnchorCall,
  nullableJsonCppTakeBody,
  nullableJsonCppTakeType,
  nullableJsonStateField,
  nullableJsonTakeDefinition,
  nullableJsonTakePrototype,
  nullableJsonTsTakeBody,
  nullableJsonTsTakeType,
} from './operation-nullable-json.mjs';
import { buildScheduledOperation } from './operation-scheduling.mjs';
import { buildNativeAsyncOperation, NATIVE_ASYNC_GUARD } from './operation-native-async.mjs';

const IDENTIFIER = /^[a-z][a-z0-9_]*$/;
const C_TYPE = /^ofsn_[a-z][a-z0-9_]*_t$/;
const C_SYMBOL = /^ofsn_[a-z][a-z0-9_]*$/;

// WHY：未知长度 carrier 不能用 size probe 重放 I/O；operation 只允许一次 1 MiB 有界执行，超界稳定失败。
export const DEFAULT_OPERATION_OUTPUT_LIMIT_BYTES = 1024 * 1024;

export function operationResultKind(cAbi = {}, namedTypes = {}) {
  const returns = cAbi.returns ?? {};
  if (returns.abiKind === 'void') {
    const outputs = cAbi.explicitOutParams ?? [];
    if (outputs.length === 1 && outputs[0].abiKind === 'scalar') return 'scalar';
    if (outputs.length > 0) return 'unsupported';
    return 'void';
  }
  if (returns.abiKind === 'bytes') return 'bytes';
  if (returns.abiKind === 'string') return 'string';
  if (returns.abiKind === 'resource') return 'resource';
  if (returns.abiKind === 'utf8_json') {
    if (operationMetadataPayloadModel(cAbi, namedTypes)) return 'metadata_payload';
    return returns.isOptionalReturn === true ? 'nullable_json' : 'json';
  }
  if (returns.abiKind === 'union') return 'metadata_payload';
  if (returns.abiKind === 'scalar') return 'scalar';
  return 'unsupported';
}

export function operationMetadataPayloadModel(cAbi = {}, namedTypes = {}) {
  const returns = cAbi.returns ?? {};
  if (returns.abiKind === 'union') {
    return {
      shape: 'union',
      typeName: returns.unionModel?.name ?? returns.unionModel?.className ?? null,
      infoTakeSuffix: 'frame_info_json',
    };
  }
  if (returns.abiKind !== 'utf8_json') return null;
  const struct = resolveStructModel(returns.logicalType, namedTypes);
  if (!struct) return null;
  const rawFields = (struct.fields ?? []).filter((field) => resolvesToRawBytes(field.logicalType, namedTypes));
  if (rawFields.length !== 1) return null;
  const rawField = rawFields[0];
  return {
    shape: 'struct',
    typeName: struct.name,
    publicTypes: returns.publicTypes ?? {},
    rawField: {
      name: rawField.name,
      cppName: rawField.cppName ?? rawField.name,
      logicalType: rawField.logicalType,
    },
    metadataFields: (struct.fields ?? []).filter((field) => field !== rawField).map((field) => ({
      name: field.name,
      cppName: field.cppName ?? field.name,
      logicalType: field.logicalType,
    })),
    infoTakeSuffix: 'info_json',
    payloadTakeSuffix: 'payload_bytes',
  };
}

export function buildOperationModel({
  moduleName,
  functionName,
  cSymbol,
  resultKind = 'void',
  async = true,
  publicOwner = null,
  publicMethod = null,
  generatedCoreAnchor = null,
  captureEntryTime = false,
  resourceCType = null,
  resourceDestroySymbol = null,
  resourceName = null,
  metadataPayload = null,
  outputLimitBytes = DEFAULT_OPERATION_OUTPUT_LIMIT_BYTES,
  payloadLimitBytes = outputLimitBytes,
} = {}) {
  if (async !== true) return null;
  if (!IDENTIFIER.test(String(moduleName ?? ''))) throw new Error(`invalid operation module name: ${moduleName ?? '[missing]'}`);
  if (!/^[a-z][A-Za-z0-9_]*$/.test(String(functionName ?? ''))) throw new Error(`invalid operation function name: ${functionName ?? '[missing]'}`);
  if (!C_SYMBOL.test(String(cSymbol ?? ''))) throw new Error(`invalid operation C symbol: ${cSymbol ?? '[missing]'}`);
  const nullableJson = resultKind === 'nullable_json';
  if (!['void', 'bytes', 'string', 'json', 'nullable_json', 'scalar', 'resource', 'metadata_payload'].includes(resultKind)) {
    throw new Error(`unsupported async operation result kind: ${resultKind}`);
  }
  if (resultKind === 'resource') {
    if (!C_TYPE.test(String(resourceCType ?? ''))) throw new Error(`invalid async resource C type: ${resourceCType ?? '[missing]'}`);
    if (!C_SYMBOL.test(String(resourceDestroySymbol ?? ''))) throw new Error(`invalid async resource destroy symbol: ${resourceDestroySymbol ?? '[missing]'}`);
  }
  if (![outputLimitBytes, payloadLimitBytes].every((limit) => Number.isSafeInteger(limit) && limit > 0)) {
    throw new Error(`invalid async operation output limit: ${outputLimitBytes}/${payloadLimitBytes}`);
  }
  const stem = `${cSymbol}_operation`;
  const takeSuffix = resultKind === 'metadata_payload'
    ? (moduleName === 'network_http' && functionName === 'execute'
      ? 'head_json'
      : metadataPayload?.infoTakeSuffix ?? 'info_json')
    : takeSuffixFor(resultKind, { moduleName, resourceCType });
  const payloadTakeSuffix = resultKind === 'metadata_payload'
    ? (moduleName === 'network_http' && functionName === 'execute'
      ? 'body_bytes'
      : moduleName === 'network_http' && functionName === 'read'
        ? 'body_bytes'
        : metadataPayload?.payloadTakeSuffix ?? 'payload_bytes')
    : null;
  const symbols = {
    start: cSymbol,
    poll: `${stem}_poll`,
    take: `${stem}_take${takeSuffix ? `_${takeSuffix}` : ''}`,
    ...(payloadTakeSuffix ? { payloadTake: `${stem}_take_${payloadTakeSuffix}` } : {}),
    cancel: `${stem}_cancel`,
    destroy: `${stem}_destroy`,
  };
  const model = {
    // C ABI 的 start 仍使用契约声明的 cSymbol；其余符号限定在 unit-local operation 家族。
    handleType: `${stem}_t`,
    stateType: `ofsn_${moduleName}_operation_state_t`,
    symbols,
    pollSymbol: symbols.poll,
    takeSymbol: symbols.take,
    payloadTakeSymbol: symbols.payloadTake ?? null,
    cancelSymbol: symbols.cancel,
    destroySymbol: symbols.destroy,
  };
  Object.defineProperties(model, {
    moduleName: { value: moduleName },
    functionName: { value: functionName },
    cSymbol: { value: cSymbol },
    resultKind: { value: resultKind },
    nullableJson: { value: nullableJson },
    publicOwner: { value: publicOwner },
    publicMethod: { value: publicMethod ?? functionName },
    takeSuffix: { value: takeSuffix },
    startSymbol: { value: symbols.start },
    generatedCoreAnchor: { value: generatedCoreAnchor },
    captureEntryTime: { value: captureEntryTime },
    resourceCType: { value: resourceCType },
    resourceDestroySymbol: { value: resourceDestroySymbol },
    resourceName: { value: resourceName },
    outputLimitBytes: { value: outputLimitBytes },
    payloadLimitBytes: { value: payloadLimitBytes },
    metadataPayload: { value: metadataPayload },
  });
  return model;
}

function resolveStructModel(typeRef, namedTypes) {
  let current = typeRef;
  const visited = new Set();
  while (current && typeof current.type === 'string' && namedTypes[current.type]) {
    if (visited.has(current.type)) return null;
    visited.add(current.type);
    const model = namedTypes[current.type];
    if (model.kind === 'struct') return model;
    if (model.kind !== 'alias') return null;
    current = model.target;
  }
  return null;
}

function resolvesToRawBytes(typeRef, namedTypes) {
  let current = typeRef;
  const visited = new Set();
  while (current && typeof current.type === 'string') {
    if (current.type === 'bytes') return true;
    const model = namedTypes[current.type];
    if (!model || model.kind !== 'alias' || visited.has(current.type)) return false;
    visited.add(current.type);
    current = model.target;
  }
  return false;
}

export function buildOperationStateHeader({ model } = {}) {
  if (!model) return '';
  const stateValues = ['PENDING', 'READY', 'FAILED', 'CANCELLED', 'CONSUMED'];
  const statePrefix = `OFSN_${model.moduleName.toUpperCase()}_OPERATION`;
  return [
    `typedef enum ${model.stateType} {`,
    ...stateValues.map((value, index) => `  ${statePrefix}_${value} = ${index},`),
    `} ${model.stateType};`,
  ].join('\n');
}

export function buildOperationCHeader({ model, cAbi, includeState = true } = {}) {
  if (!model) return '';
  const start = buildOperationStartPrototype({ model, cAbi });
  const takeParameters = model.nullableJson
    ? nullableJsonTakePrototype(model)
    : model.resultKind === 'metadata_payload'
    ? [
      `ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);`,
      `ofsn_status_t ${model.payloadTakeSymbol}(${model.handleType}* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);`,
    ].join('\n')
    : model.resultKind === 'scalar'
    ? `ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation, ${scalarStorageType(cAbi)}* out_value);`
    : model.takeSuffix === ''
    ? `ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation);`
    : model.resultKind === 'resource'
      ? `ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation, ${model.resourceCType}** out_resource);`
      : `ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);`;
  return [
    `typedef struct ${model.handleType} ${model.handleType};`,
    includeState ? buildOperationStateHeader({ model }) : '',
    start,
    `ofsn_status_t ${model.pollSymbol}(${model.handleType}* operation, ${model.stateType}* out_state);`,
    takeParameters,
    `ofsn_status_t ${model.cancelSymbol}(${model.handleType}* operation);`,
    `ofsn_status_t ${model.destroySymbol}(${model.handleType}* operation);`,
  ].filter(Boolean).join('\n');
}

export function buildOperationGlue({ model, cAbi, generatedCoreAnchor = model?.generatedCoreAnchor, attributes, definitions } = {}) {
  if (!model || !cAbi) return '';
  const statePrefix = `OFSN_${model.moduleName.toUpperCase()}_OPERATION`;
  const start = buildOperationStartPrototype({ model, cAbi }).replace(/;$/, '');
  const startDeclarations = operationInputDeclarations(cAbi);
  const startNames = [...startDeclarations, `${model.handleType}** out_operation`].map(parameterName);
  const voidArgs = (names) => names.map((name) => `  (void)${name};`).join('\n');
  let operationStruct = `struct ${model.handleType} {
  ${model.stateType} state = ${statePrefix}_PENDING;
  ofsn_status_t status = OFSN_OK;
  bool destroyed = false;
  std::vector<std::uint8_t> output;
  std::uint64_t output_length = 0;
  ${model.nullableJson ? nullableJsonStateField() : ''}
  ${model.resultKind === 'metadata_payload' ? 'std::vector<std::uint8_t> payload_output;\n  std::uint64_t payload_output_length = 0;' : ''}
  ${scalarStorageType(cAbi)} scalar_value{};
  ${model.resultKind === 'resource' ? `${model.resourceCType}* resource_value = nullptr;` : ''}
};`;
  const inputChecks = buildInputChecks(cAbi);
  if (attributes?.authorizationRoute === 'managed_r1' && attributes?.requires?.select)
    throw new Error('普通异步 managed 入口暂不支持 select');
  if (attributes?.authorizationRoute === 'managed_r1' && (cAbi.params ?? []).some((param) => param.abiKind === 'utf8_json' && !param.cppCanonicalValidationDescriptor))
    throw new Error('普通异步 managed JSON 输入需要有界 canonical 投影');
  if (attributes?.authorizationRoute === 'managed_r1' && attributes?.permissionDenied === 'false')
    throw new Error('普通异步 managed 入口暂不支持 permissionDenied false');
  const permissionChecks = buildContextPermissionChecks(cAbi.requires, { attributes, definitions,
    requiresAuth: attributes?.authorizationRoute === 'managed_r1' && cAbi.requiresAuth });
  const canonicalInputNames = buildCanonicalInputNames(cAbi, startNames);
  const canonicalChecks = buildCanonicalInputChecks(cAbi, canonicalInputNames);
  const entryTimeName = model.captureEntryTime ? uniqueLocalName('entry_time', [...startNames, ...canonicalInputNames.values()]) : null;
  const anchorCall = buildAnchorCall({ model, cAbi, generatedCoreAnchor, canonicalInputNames, entryTimeName });
  const scheduled = buildScheduledOperation({ model, cAbi, canonicalInputNames, entryTimeName, anchorCall, statePrefix });
  const nativeAsync = buildNativeAsyncOperation({ model, cAbi, canonicalInputNames, entryTimeName, anchorCall, statePrefix });
  const extraFields = [scheduled?.fields, nativeAsync?.fields].filter(Boolean).join('\n');
  if (extraFields) operationStruct = operationStruct.replace('  bool destroyed = false;', `  bool destroyed = false;\n${extraFields}`);
  const complete = `  operation->status = operation_status;
  operation->state = operation_status == OFSN_OK ? ${statePrefix}_READY : ${statePrefix}_FAILED;
  *out_operation = operation;
  return OFSN_OK;`;
  const startBody = (signature, names) => `${signature} {
${entryTimeName ? `  const auto ${entryTimeName} = std::chrono::steady_clock::now();\n` : ''}${voidArgs(names)}
  if (out_operation == nullptr) return OFSN_ERR_NULL_PTR;
  *out_operation = nullptr;
${inputChecks ? `${inputChecks}\n` : ''}${permissionChecks ? `${permissionChecks}\n` : ''}${canonicalChecks ? `${canonicalChecks}\n` : ''}
  auto* operation = new (std::nothrow) ${model.handleType}();
  if (operation == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  ofsn_status_t operation_status = OFSN_ERR_INTERNAL;
  try {
${anchorCall}
  } catch (const std::bad_alloc&) {
    delete operation;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    operation_status = OFSN_ERR_INTERNAL;
  }
${complete}
}`;
  const normalStart = startBody(start, startNames);
  const allocationEnd = normalStart.indexOf('  ofsn_status_t operation_status = OFSN_ERR_INTERNAL;');
  if (allocationEnd < 0) throw new Error('无法定位 ordinary future start 分配结束点');
  const unsupportedStart = `${start} {
${voidArgs(startNames)}
  return OFSN_ERR_NOT_SUPPORTED;
}`;
  let validationPrefix = normalStart.slice(0, allocationEnd);
  if (scheduled && entryTimeName) {
    const original = `const auto ${entryTimeName} = std::chrono::steady_clock::now();`;
    if (!validationPrefix.includes(original)) throw new Error('无法定位受控 future 入场时钟');
    validationPrefix = validationPrefix.replace(original, `const auto ${entryTimeName} = ofsl_validation_consume_receipt(std::chrono::steady_clock::now());`);
  }
  const validationStart = scheduled ? `${validationPrefix}  try {
${scheduled.prepare}
  } catch (const std::bad_alloc&) { delete operation; return OFSN_ERR_RESOURCE_EXHAUSTED; }
    catch (...) { delete operation; return OFSN_ERR_INTERNAL; }
  if (!ofsl_validation_schedule(${scheduled.callbackName}, operation)) { delete operation; return OFSN_ERR_BUSY; }
  *out_operation = operation;
  return OFSN_OK;
}` : unsupportedStart;
  const nativePrefix = normalStart.slice(0, allocationEnd);
  const nativeAsyncStart = nativeAsync ? `${nativePrefix}  try {
${nativeAsync.prepare}
  } catch (const std::bad_alloc&) { delete operation; return OFSN_ERR_RESOURCE_EXHAUSTED; }
    catch (...) { delete operation; return OFSN_ERR_INTERNAL; }
  operation->state = ${statePrefix}_PENDING;
  operation->in_flight = true;
  const auto submit_status = ofsl::runtime::submitAsyncOperationWork(${nativeAsync.callbackName}, operation);
  if (submit_status != OFSN_OK) { delete operation; return submit_status; }
  *out_operation = operation;
  return OFSN_OK;
}` : normalStart;
  const generatedStart = `#if defined(OFSL_CANONICAL_FUTURE_ASYNCIFY_VALIDATION) && defined(__EMSCRIPTEN__)
${validationStart}
#elif ${NATIVE_ASYNC_GUARD}
${nativeAsyncStart}
#else
${normalStart}
#endif`;
  const nativeLock = nativeAsync ? `#if ${nativeAsync.guard}\n  std::lock_guard<std::mutex> lock(operation->mutex);\n#endif\n` : '';
  const poll = `ofsn_status_t ${model.pollSymbol}(${model.handleType}* operation, ${model.stateType}* out_state) {
  if (operation == nullptr || out_state == nullptr) return OFSN_ERR_NULL_PTR;
${nativeLock}  if (operation->destroyed) return OFSN_ERR_NOT_INITIALIZED;
${scheduled?.deadlineCandidate ? `#if ${scheduled.guard}\n  if (operation->state == ${statePrefix}_PENDING && operation->deadline_supported && std::chrono::steady_clock::now() >= operation->deadline) {\n    ${scheduled.terminalCandidate ? `if (operation->started && operation->terminal_supported) (void)${scheduled.selectName}(operation);\n    else ` : ''}{ operation->status = OFSN_ERR_TIMEOUT; operation->state = ${statePrefix}_FAILED; }\n  }\n#endif\n` : ''}  *out_state = operation->state;
  return OFSN_OK;
}`;
  const take = model.nullableJson
    ? nullableJsonTakeDefinition(model, statePrefix, nativeAsync ? nativeAsync.guard : null)
    : model.resultKind === 'metadata_payload'
    ? `${buildBufferTakeDefinition(model.takeSymbol, 'output', model, statePrefix, false, nativeLock)}\n\n${buildBufferTakeDefinition(model.payloadTakeSymbol, 'payload_output', model, statePrefix, true, nativeLock)}`
    : model.resultKind === 'scalar'
    ? `ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation, ${scalarStorageType(cAbi)}* out_value) {
  if (operation == nullptr || out_value == nullptr) return OFSN_ERR_NULL_PTR;
${nativeLock}  if (operation->destroyed) return OFSN_ERR_NOT_INITIALIZED;
  if (operation->state == ${statePrefix}_CONSUMED) return OFSN_ERR_BUSY;
  if (operation->state == ${statePrefix}_FAILED) return operation->status;
  if (operation->state != ${statePrefix}_READY) return OFSN_ERR_BUSY;
  *out_value = operation->scalar_value;
  operation->state = ${statePrefix}_CONSUMED;
  return OFSN_OK;
}`
    : model.takeSuffix === ''
    ? `ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation) {
  if (operation == nullptr) return OFSN_ERR_NULL_PTR;
${nativeLock}  if (operation->destroyed) return OFSN_ERR_NOT_INITIALIZED;
  if (operation->state == ${statePrefix}_CONSUMED) return OFSN_ERR_BUSY;
  if (operation->state == ${statePrefix}_FAILED) return operation->status;
  if (operation->state != ${statePrefix}_READY) return OFSN_ERR_BUSY;
  operation->state = ${statePrefix}_CONSUMED;
  return OFSN_OK;
}`
    : model.resultKind === 'resource'
      ? `ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation, ${model.resourceCType}** out_resource) {
  if (operation == nullptr || out_resource == nullptr) return OFSN_ERR_NULL_PTR;
${nativeLock}  if (operation->destroyed) return OFSN_ERR_NOT_INITIALIZED;
  if (operation->state == ${statePrefix}_CONSUMED) return OFSN_ERR_BUSY;
  if (operation->state == ${statePrefix}_FAILED) return operation->status;
  if (operation->state != ${statePrefix}_READY) return OFSN_ERR_BUSY;
  if (operation->resource_value == nullptr) return OFSN_ERR_INTERNAL;
  *out_resource = operation->resource_value;
  operation->resource_value = nullptr;
  operation->state = ${statePrefix}_CONSUMED;
  return OFSN_OK;
}`
      : `ofsn_status_t ${model.takeSymbol}(${model.handleType}* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length) {
  if (operation == nullptr || output_length == nullptr) return OFSN_ERR_NULL_PTR;
${nativeLock}  if (operation->destroyed) return OFSN_ERR_NOT_INITIALIZED;
  if (operation->state == ${statePrefix}_CONSUMED) return OFSN_ERR_BUSY;
  if (operation->state == ${statePrefix}_FAILED) return operation->status;
  if (operation->state != ${statePrefix}_READY) return OFSN_ERR_BUSY;
  *output_length = operation->output_length;
  if (output == nullptr && output_capacity == 0) return OFSN_OK;
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (output_capacity < operation->output_length) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (operation->output_length != 0) std::memcpy(output, operation->output.data(), static_cast<std::size_t>(operation->output_length));
  operation->state = ${statePrefix}_CONSUMED;
  return OFSN_OK;
}`;
  const cancel = `ofsn_status_t ${model.cancelSymbol}(${model.handleType}* operation) {
  if (operation == nullptr) return OFSN_ERR_NULL_PTR;
${nativeLock}  if (operation->destroyed) return OFSN_ERR_NOT_INITIALIZED;
${scheduled ? `#if ${scheduled.guard}\n  if (operation->queued && operation->started) ${scheduled.terminalCandidate ? `return ${scheduled.selectName}(operation);` : 'return OFSN_ERR_BUSY;'}\n#endif\n` : ''}  if (operation->state == ${statePrefix}_CONSUMED || operation->state == ${statePrefix}_READY) return OFSN_ERR_BUSY;
  if (operation->state == ${statePrefix}_CANCELLED) return OFSN_OK;
  if (operation->state == ${statePrefix}_FAILED) return operation->status;
${nativeAsync ? `#if ${nativeAsync.guard}\n  operation->cancel_requested = true;\n#endif\n` : ''}  operation->state = ${statePrefix}_CANCELLED;
  return OFSN_OK;
}`;
  const resourceCleanup = model.resultKind === 'resource'
    ? `  if (operation->resource_value != nullptr) {
    const ofsn_status_t resource_status = ${model.resourceDestroySymbol}(operation->resource_value);
    if (resource_status != OFSN_OK) {
${nativeAsync ? `#if ${nativeAsync.guard}\n      { std::lock_guard<std::mutex> retry_lock(operation->mutex); operation->destroyed = false; }\n#endif\n` : ''}      return resource_status;
    }
    operation->resource_value = nullptr;
  }\n`
    : '';
  const nativeDestroyPrefix = nativeAsync ? `#if ${nativeAsync.guard}
  {
    std::unique_lock<std::mutex> lock(operation->mutex);
    if (operation->destroyed) return OFSN_ERR_NOT_INITIALIZED;
    operation->destroyed = true;
    operation->cancel_requested = true;
    if (operation->state == ${statePrefix}_PENDING) operation->state = ${statePrefix}_CANCELLED;
    if (operation->in_flight) {
      ${nativeAsync.requiresSyncDestroy
        ? 'operation->cv.wait(lock, [&]() noexcept { return !operation->in_flight; });'
        : 'operation->detached = true;\n      return OFSN_OK;'}
    }
  }
#endif
` : '';
  const destroy = `ofsn_status_t ${model.destroySymbol}(${model.handleType}* operation) {
  if (operation == nullptr) return OFSN_ERR_NULL_PTR;
${scheduled ? `#if ${scheduled.guard}\n  if (operation->destroyed) return OFSN_ERR_NOT_INITIALIZED;\n  if (operation->queued) { ${scheduled.terminalCandidate ? `if (operation->state == ${statePrefix}_READY || operation->state == ${statePrefix}_CONSUMED || operation->state == ${statePrefix}_FAILED) { operation->destroyed = true; operation->detached = true; return OFSN_OK; } ` : scheduled.ownedCandidate ? `if (operation->state == ${statePrefix}_FAILED) { operation->destroyed = true; operation->detached = true; return OFSN_OK; } ` : ''}return OFSN_ERR_BUSY; }\n#endif\n` : ''}${nativeDestroyPrefix}${resourceCleanup}  operation->destroyed = true;
  delete operation;
  return OFSN_OK;
}`;
  const nativeForwardDecl = nativeAsync
    ? `#if ${nativeAsync.guard}\nstatic void ${nativeAsync.callbackName}(void* value) noexcept;\n#endif`
    : '';
  return [
    scheduled ? scheduled.includes : '',
    nativeAsync ? nativeAsync.includes : '',
    operationStruct,
    scheduled ? scheduled.callback : '',
    nativeForwardDecl,
    generatedStart,
    nativeAsync ? nativeAsync.callback : '',
    poll,
    take,
    cancel,
    destroy,
  ].filter(Boolean).join('\n\n');
}

export function buildOperationStartPrototype({ model, cAbi } = {}) {
  if (!model || !cAbi) return '';
  const params = [...operationInputDeclarations(cAbi), `${model.handleType}** out_operation`];
  return `ofsn_status_t ${cAbi.cName}(${params.join(', ')});`;
}

export function buildOperationSdkProjection({ model, moduleName, cAbi } = {}) {
  if (!model) return null;
  const className = `${toPascalCase(model.functionName)}Operation`;
  const friendOwner = operationFriendOwner(model.publicOwner);
  const handle = model.handleType;
  const state = model.stateType;
  const tsTakeType = tsOperationTakeType(model, cAbi);
  const cppTakeType = cppOperationTakeType(model, cAbi);
  const tsWrapperCode = `class ${className} {
  private destroyed = false;
  private constructor(private readonly wasm: OfslWasmModule, private readonly operation: OfslHandle) {}
  static createInternal(wasm: OfslWasmModule, operation: OfslHandle): ${className} {
    return new ${className}(wasm, operation);
  }
  private assertLive(): void {
    if (this.destroyed || this.operation === null) throw new OFSLError('${moduleName}', -4, 'OFSN_ERR_NOT_INITIALIZED', 'operation is already destroyed');
  }
  async poll(): Promise<number> {
    this.assertLive();
    const result = await this.wasm.callNoHandle('${model.pollSymbol}', [this.operation], { outputs: [{ name: 'state', kind: 'int32' }] });
    return Number((result as Record<string, number>).state);
  }
  async take(): Promise<${tsTakeType}> {
    this.assertLive();
    ${tsOperationTakeBody(model, cAbi)}
  }
  async cancel(): Promise<void> {
    this.assertLive();
    await this.wasm.callNoHandle('${model.cancelSymbol}', [this.operation], 'void');
  }
  async destroy(): Promise<void> {
    if (this.destroyed) return;
    await this.wasm.destroyHandle('${model.destroySymbol}', this.operation);
    this.destroyed = true;
  }
}
`;
  const cppHeaderCode = `class ${className} final {
public:
  ~${className}() noexcept { destroy(); }
  ${className}(const ${className}&) = delete;
  ${className}& operator=(const ${className}&) = delete;
  ${className}(${className}&& other) noexcept : operation_(other.operation_) { other.operation_ = nullptr; }
  ${className}& operator=(${className}&& other) noexcept { if (this != &other) { destroy(); if (operation_ != nullptr) return *this; operation_ = other.operation_; other.operation_ = nullptr; } return *this; }
  ${state} poll() const;
  ${cppTakeType} take() const;
  void cancel() const;
  void destroy() noexcept;
private:
${friendOwner ? `  friend class ${friendOwner};\n` : ''}  explicit ${className}(${handle}* operation) noexcept : operation_(operation) {}
  ${handle}* operation_ = nullptr;
};
`;
  const cppSourceCode = `${state} ${className}::poll() const {
  ${state} state{};
  const auto status = ${model.pollSymbol}(operation_, &state);
  if (status != OFSN_OK) throw OFSLError(status);
  return state;
}
${cppTakeType} ${className}::take() const {
  ${cppOperationTakeBody(model, cAbi)}
}
void ${className}::cancel() const {
  const auto status = ${model.cancelSymbol}(operation_);
  if (status != OFSN_OK) throw OFSLError(status);
}
void ${className}::destroy() noexcept {
  if (operation_ == nullptr) return;
  const auto status = ${model.destroySymbol}(operation_);
  if (status == OFSN_OK) operation_ = nullptr;
}
`;
  return { ...model, className, tsWrapperCode, cppHeaderCode, cppSourceCode };
}

function operationFriendOwner(publicOwner) {
  if (typeof publicOwner !== 'string') return null;
  const owner = publicOwner.split('.').at(-1);
  return /^[A-Z][A-Za-z0-9]*$/u.test(owner ?? '') ? owner : null;
}

function tsOperationTakeType(model, cAbi) {
  if (model.resultKind === 'void') return 'void';
  if (model.nullableJson) return nullableJsonTsTakeType();
  if (model.resultKind === 'resource') return 'OfslHandle';
  if (model.resultKind === 'scalar') {
    const scalar = scalarModel(cAbi);
    if (scalar?.scalarDescriptor?.name === 'bool') return 'boolean';
    if (['int64', 'uint64'].includes(scalar?.scalarDescriptor?.name)) return 'bigint';
    return 'number';
  }
  if (model.resultKind === 'metadata_payload') return '{ infoJson: Uint8Array; payload: Uint8Array }';
  return 'Uint8Array';
}

function tsOperationTakeBody(model, cAbi) {
  if (model.nullableJson) return nullableJsonTsTakeBody(model);
  if (model.resultKind === 'void') {
    return `await this.wasm.callNoHandle('${model.takeSymbol}', [this.operation], 'void');`;
  }
  if (model.resultKind === 'resource') {
    return `return this.wasm.callNoHandle('${model.takeSymbol}', [this.operation], { kind: 'resource' }) as Promise<OfslHandle>;`;
  }
  if (model.resultKind === 'scalar') {
    const scalar = scalarModel(cAbi);
    const kind = scalar?.enumModel ? 'int32' : scalar?.scalarDescriptor?.name ?? 'int32';
    return `return this.wasm.callNoHandle('${model.takeSymbol}', [this.operation], { kind: '${kind}' }) as Promise<${tsOperationTakeType(model, cAbi)}>;`;
  }
  if (model.resultKind === 'metadata_payload') {
    return `const infoJson = await this.wasm.callBytesVector('${model.takeSymbol}', this.operation, []);\n    const payload = await this.wasm.callBytesVector('${model.payloadTakeSymbol}', this.operation, []);\n    return { infoJson, payload };`;
  }
  return `return this.wasm.callBytesVector('${model.takeSymbol}', this.operation, []);`;
}

function cppOperationTakeType(model, cAbi) {
  if (model.resultKind === 'void') return 'void';
  if (model.nullableJson) return nullableJsonCppTakeType();
  if (model.resultKind === 'resource') return `${model.resourceCType}*`;
  if (model.resultKind === 'scalar') return scalarStorageType(cAbi);
  if (model.resultKind === 'metadata_payload') return 'std::pair<std::vector<std::uint8_t>, std::vector<std::uint8_t>>';
  return 'std::vector<std::uint8_t>';
}

function cppOperationTakeBody(model, cAbi) {
  if (model.nullableJson) return nullableJsonCppTakeBody(model);
  if (model.resultKind === 'void') {
    return `const auto status = ${model.takeSymbol}(operation_);\n  if (status != OFSN_OK) throw OFSLError(status);`;
  }
  if (model.resultKind === 'resource') {
    return `${model.resourceCType}* resource = nullptr;\n  const auto status = ${model.takeSymbol}(operation_, &resource);\n  if (status != OFSN_OK) throw OFSLError(status);\n  if (resource == nullptr) throw OFSLError(OFSN_ERR_INTERNAL);\n  return resource;`;
  }
  if (model.resultKind === 'scalar') {
    return `${scalarStorageType(cAbi)} value{};\n  const auto status = ${model.takeSymbol}(operation_, &value);\n  if (status != OFSN_OK) throw OFSLError(status);\n  return value;`;
  }
  if (model.resultKind === 'metadata_payload') {
    return `${cppTakeBuffer(model.takeSymbol, 'info_json')}\n  ${cppTakeBuffer(model.payloadTakeSymbol, 'payload')}\n  return {std::move(info_json), std::move(payload)};`;
  }
  return `std::uint64_t length = 0;\n  auto status = ${model.takeSymbol}(operation_, nullptr, 0, &length);\n  if (status != OFSN_OK) throw OFSLError(status);\n  std::vector<std::uint8_t> output(static_cast<std::size_t>(length));\n  status = ${model.takeSymbol}(operation_, output.empty() ? nullptr : output.data(), length, &length);\n  if (status != OFSN_OK) throw OFSLError(status);\n  output.resize(static_cast<std::size_t>(length));\n  return output;`;
}

function scalarModel(cAbi) {
  return cAbi?.returns?.abiKind === 'scalar'
    ? cAbi.returns
    : (cAbi?.explicitOutParams ?? []).find((param) => param.abiKind === 'scalar');
}

function takeSuffixFor(resultKind, { moduleName = null, resourceCType = null } = {}) {
  if (['void', 'none'].includes(resultKind)) return '';
  if (['bytes', 'raw_bytes'].includes(resultKind)) return 'bytes';
  if (resultKind === 'string') return 'json';
  if (resultKind === 'scalar') return 'scalar';
  if (resultKind === 'resource') return resourceTakeSuffix(resourceCType, moduleName);
  if (resultKind === 'metadata_payload') return 'frame_info_json';
  if (resultKind === 'info_json') return 'info_json';
  return 'json';
}

function resourceTakeSuffix(resourceCType, moduleName) {
  const stem = String(resourceCType).slice('ofsn_'.length, -'_t'.length);
  const namespaces = [String(moduleName ?? ''), resolveFamilyUnitCSymbolNamespace(moduleName)]
    .filter((value, index, values) => typeof value === 'string' && value.length > 0 && values.indexOf(value) === index);
  for (const namespace of namespaces) {
    if (stem.startsWith(`${namespace}_`)) return stem.slice(namespace.length + 1);
    if (stem === namespace) return namespace;
  }
  return stem;
}

function parameterName(declaration) {
  const match = /([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(String(declaration));
  return match?.[1] ?? 'unused_parameter';
}

function toPascalCase(value) {
  return String(value).split('_').map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`).join('');
}

function scalarStorageType(cAbi) {
  const scalar = cAbi.returns?.abiKind === 'scalar'
    ? cAbi.returns
    : (cAbi.explicitOutParams ?? []).find((param) => param.abiKind === 'scalar');
  return scalar?.enumModel?.cType ?? scalar?.scalarDescriptor?.cType ?? 'std::int64_t';
}

function uniqueLocalName(base, usedNames) {
  let name = base;
  for (let suffix = 2; usedNames.includes(name); suffix += 1) name = `${base}_${suffix}`;
  return name;
}

function buildCanonicalInputNames(cAbi, parameterNames) {
  const usedNames = new Set(parameterNames);
  const names = new Map();
  for (const param of cAbi.params ?? []) {
    if (!param.cppCanonicalValidationDescriptor) continue;
    const base = `${param.cName}_typed`;
    let name = base;
    for (let suffix = 2; usedNames.has(name); suffix += 1) name = `${base}_${suffix}`;
    usedNames.add(name);
    names.set(param, name);
  }
  return names;
}

function buildCanonicalInputChecks(cAbi, canonicalInputNames) {
  return (cAbi.params ?? []).filter((param) => param.cppCanonicalValidationDescriptor).map((param) => `  ofsl::ofstd::CanonicalJsonValue ${canonicalInputNames.get(param)};
  if (${param.cName}_len > ${param.cppCanonicalInputMaxBytes}ULL
      || ${param.cName}_len > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) return OFSN_ERR_RESOURCE_EXHAUSTED;
  {
    try {
      ${canonicalInputNames.get(param)} = ofsl::ofstd::decodeCanonicalJsonValue(
          ${param.cName}_len == 0 ? ofsl::ofstd::ByteStorage{}
              : ofsl::ofstd::ByteStorage(${param.cName}, ${param.cName} + static_cast<std::size_t>(${param.cName}_len)),
          ${param.cppCanonicalValidationDescriptor},
          ofsl::ofstd::JsonBudget{${param.cppCanonicalInputMaxBytes}ULL, ${param.cppCanonicalInputMaxBytes}ULL, 64, 65'536});
    } catch (const std::bad_alloc&) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (const std::invalid_argument&) {
      return OFSN_ERR_INVALID_ARG;
    } catch (...) {
      return OFSN_ERR_INTERNAL;
    }
  }`).join('\n');
}

function buildInputChecks(cAbi) {
  const lines = [];
  for (const param of cAbi.params ?? []) {
    if (param.abiKind === 'resource') {
      lines.push(`  if (${param.cName} == nullptr) return OFSN_ERR_NOT_INITIALIZED;`);
    }
    if (param.marshalKind === 'buffer' || param.marshalKind === 'string' || param.abiKind === 'utf8_json') {
      lines.push(`  if (${param.cName} == nullptr && ${param.cName}_len != 0) return OFSN_ERR_NULL_PTR;`);
    }
    if (param.marshalKind === 'string') {
      lines.push(`  if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(${param.cName}), ${param.cName}_len)) return OFSN_ERR_INVALID_ARG;`);
    }
  }
  return lines.join('\n');
}

function buildAnchorCall({ model, cAbi, generatedCoreAnchor, canonicalInputNames, entryTimeName }) {
  if (typeof generatedCoreAnchor !== 'string' || generatedCoreAnchor.length === 0) {
    return '    operation_status = OFSN_ERR_INVALID_ARG;';
  }
  const prefix = (cAbi.params ?? []).flatMap((param) => param.cppCanonicalValidationDescriptor
    ? [canonicalInputNames.get(param), `${param.cName}_len`]
    : (param.cDecls ?? []).map(parameterName));
  if (cAbi.requiresAuth) prefix.unshift('context');
  if (entryTimeName) prefix.unshift(entryTimeName);
  if (model.resultKind === 'scalar') {
    const outputDecl = cAbi.returns.abiKind === 'scalar'
      ? cAbi.returns.cDecls
      : (cAbi.explicitOutParams ?? []).flatMap((param) => param.cDecls ?? []);
    const outputName = outputDecl.map(parameterName).find((name) => name.startsWith('out_'));
    if (!outputName) return '    operation_status = OFSN_ERR_INVALID_ARG;';
    return `    operation_status = ${generatedCoreAnchor}(${[...prefix, '&operation->scalar_value'].join(', ')});`;
  }
  if (model.resultKind === 'void') {
    return `    operation_status = ${generatedCoreAnchor}(${prefix.join(', ')});`;
  }
  if (model.resultKind === 'resource') {
    return [
      `    operation_status = ${generatedCoreAnchor}(${[...prefix, '&operation->resource_value'].join(', ')});`,
      '    if (operation_status == OFSN_OK && operation->resource_value == nullptr) operation_status = OFSN_ERR_INTERNAL;',
    ].join('\n');
  }
  if (model.resultKind === 'metadata_payload') {
    const callArgs = [
      ...prefix,
      'operation->output.data()',
      'operation->output_length',
      '&operation->output_length',
      'operation->payload_output.data()',
      'operation->payload_output_length',
      '&operation->payload_output_length',
    ];
    return [
      `    operation->output.resize(static_cast<std::size_t>(${model.outputLimitBytes}ULL));`,
      `    operation->payload_output.resize(static_cast<std::size_t>(${model.payloadLimitBytes}ULL));`,
      `    operation->output_length = ${model.outputLimitBytes}ULL;`,
      `    operation->payload_output_length = ${model.payloadLimitBytes}ULL;`,
      `    operation_status = ${generatedCoreAnchor}(${callArgs.join(', ')});`,
      `    if (operation_status == OFSN_ERR_BUFFER_TOO_SMALL || operation->output_length > ${model.outputLimitBytes}ULL || operation->payload_output_length > ${model.payloadLimitBytes}ULL) {`,
      '      operation->output.clear();',
      '      operation->payload_output.clear();',
      '      operation->output_length = 0;',
      '      operation->payload_output_length = 0;',
      '      operation_status = OFSN_ERR_RESOURCE_EXHAUSTED;',
      '    } else if (operation_status == OFSN_OK) {',
      '      operation->output.resize(static_cast<std::size_t>(operation->output_length));',
      '      operation->payload_output.resize(static_cast<std::size_t>(operation->payload_output_length));',
      '    } else {',
      '      operation->output.clear();',
      '      operation->payload_output.clear();',
      '      operation->output_length = 0;',
      '      operation->payload_output_length = 0;',
      '    }',
    ].join('\n');
  }
  if (model.nullableJson) return nullableJsonAnchorCall({ model, generatedCoreAnchor, prefix });
  const callArgs = [...prefix, 'operation->output.data()', 'operation->output_length', '&operation->output_length'];
  return [
    `    operation->output.resize(static_cast<std::size_t>(${model.outputLimitBytes}ULL));`,
    `    operation->output_length = ${model.outputLimitBytes}ULL;`,
    `    operation_status = ${generatedCoreAnchor}(${callArgs.join(', ')});`,
    `    if (operation_status == OFSN_ERR_BUFFER_TOO_SMALL || operation->output_length > ${model.outputLimitBytes}ULL) {`,
    '      operation->output.clear();',
    '      operation->output_length = 0;',
    '      operation_status = OFSN_ERR_RESOURCE_EXHAUSTED;',
    '    } else if (operation_status == OFSN_OK) {',
    '      operation->output.resize(static_cast<std::size_t>(operation->output_length));',
    '    } else {',
    '      operation->output.clear();',
    '      operation->output_length = 0;',
    '    }',
  ].join('\n');
}

function operationInputDeclarations(cAbi = {}) {
  const declarations = (cAbi.params ?? []).flatMap((param) => param.cDecls ?? []);
  if (cAbi.requiresAuth) {
    declarations.splice(cAbi.contextDeclarationIndex ?? 0, 0, 'const ofsn_context_t* context');
  }
  return declarations;
}

function buildBufferTakeDefinition(symbol, field, model, statePrefix, consume, nativeLock = '') {
  return `ofsn_status_t ${symbol}(${model.handleType}* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length) {
  if (operation == nullptr || output_length == nullptr) return OFSN_ERR_NULL_PTR;
${nativeLock}  if (operation->destroyed) return OFSN_ERR_NOT_INITIALIZED;
  if (operation->state == ${statePrefix}_CONSUMED) return OFSN_ERR_BUSY;
  if (operation->state == ${statePrefix}_FAILED) return operation->status;
  if (operation->state != ${statePrefix}_READY) return OFSN_ERR_BUSY;
  *output_length = operation->${field}_length;
  if (output == nullptr && output_capacity == 0) return OFSN_OK;
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (output_capacity < operation->${field}_length) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (operation->${field}_length != 0) std::memcpy(output, operation->${field}.data(), static_cast<std::size_t>(operation->${field}_length));
  ${consume ? `operation->state = ${statePrefix}_CONSUMED;` : ''}
  return OFSN_OK;
}`;
}

function cppTakeBuffer(symbol, name) {
  return `std::uint64_t ${name}_length = 0;
  auto ${name}_status = ${symbol}(operation_, nullptr, 0, &${name}_length);
  if (${name}_status != OFSN_OK) throw OFSLError(${name}_status);
  std::vector<std::uint8_t> ${name}(static_cast<std::size_t>(${name}_length));
  ${name}_status = ${symbol}(operation_, ${name}.empty() ? nullptr : ${name}.data(), ${name}_length, &${name}_length);
  if (${name}_status != OFSN_OK) throw OFSLError(${name}_status);
  ${name}.resize(static_cast<std::size_t>(${name}_length));`;
}
