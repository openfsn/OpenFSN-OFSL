import { qualifyV2TsTypeForContext } from './emit-context-v2-projection.mjs';

// WHY：回调注册同时约束 WASM 与 C++ 的释放语义，集中生成可避免两条 SDK 路径发生生命周期漂移。

export function buildV2WasmCallbackRegistrationBody(fn, cAbi, context, params, parts) {
  const callbackParam = params.find((param) => param.marshalKind === 'callback');
  const resourceName = qualifyV2TsTypeForContext(cAbi.returns.resourceName ?? 'Resource', context.namedTypeModels ?? {}, context.tsV2PublicTypeBindings);
  const cName = cAbi.cName;
  const registrationInputs = ['invokePointer', 'releasePointer', '0'];
  if (cAbi.requiresAuth) {
    registrationInputs.splice(cAbi.contextParameterIndex ?? 0, 0, 'context');
  }
  const invokeRegistration = `await wasm.callNoHandle('${cName}', [${registrationInputs.join(', ')}], { kind: 'resource' })`;
  return `${parts.moduleLoad}${parts.ownerToken}${parts.resourceGuards ? `${parts.resourceGuards}\n` : ''}    if (typeof ${callbackParam.name} !== 'function') throw new TypeError('${callbackParam.name} must be callable');
    let invokePointer = 0;
    let releasePointer = 0;
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      wasm.unregisterCallbackFunction(invokePointer);
      wasm.unregisterCallbackFunction(releasePointer);
    };
    const invoke = (_userData: number, kind: number, scalarPayload: bigint, bytesPointer: number,
                    bytesLength: bigint, outKind: number, outScalarPayload: number,
                    outBytesPayload: number, outBytesPayloadLength: number): number => {
      try {
        const result = ${callbackParam.name}(kind, scalarPayload, wasm.copyCallbackInput(bytesPointer, bytesLength));
        if (result === null || typeof result !== 'object' || !Number.isInteger(result.kind)
            || typeof result.scalarPayload !== 'bigint' || result.scalarPayload < 0n
            || result.scalarPayload > 18446744073709551615n || !(result.bytesPayload instanceof Uint8Array)) return -2;
        const outputPointer = wasm.allocateCallbackOutput(result.bytesPayload);
        wasm.writeCallbackInt32(outKind, result.kind);
        wasm.writeCallbackUint64(outScalarPayload, result.scalarPayload);
        wasm.writeCallbackPointer(outBytesPayload, outputPointer);
        wasm.writeCallbackUint64(outBytesPayloadLength, BigInt(result.bytesPayload.byteLength));
        return 0;
      } catch (error) {
        return error instanceof OFSLError ? error.code : -999;
      }
    };
    invokePointer = wasm.registerCallbackFunction(invoke as (...args: unknown[]) => number, 'iiijijiiii');
    releasePointer = wasm.registerCallbackFunction(release as (...args: unknown[]) => void, 'vi');
    try {
      const raw = ${invokeRegistration};
      if (raw === null || raw === undefined) throw new OFSLError('${context.moduleName}', -999, 'OFSN_ERR_INTERNAL', 'resource create returned no handle');
      return ${resourceName}.createFromOwner(ownerToken, wasm, raw as OfslHandle, ownerToken, release);
    } catch (error) {
      release();
      throw error;
    }`;
}

export function buildV2CppCallbackRegistrationBody(cAbi, context, callbackParam) {
  const resource = context.resourceModels.find((item) => item.name === cAbi.returns.resourceName);
  const model = callbackParam.callbackModel;
  if (!resource || !model || model.params.length !== 3 || model.outputs.length !== 3) {
    throw new Error(`${cAbi.cName}: generated C++ callback adapter requires the execution WorkCallback carrier shape`);
  }
  const functionType = callbackParam.publicTypes?.cpp_sdk ?? 'void';
  const callArguments = ['invoke', 'release', 'user_data', '&out_handle'];
  if (cAbi.requiresAuth) callArguments.splice(cAbi.contextDeclarationIndex ?? 0, 0, 'context.nativeHandle()');
  return `__V2_RETURN_TYPE__ __V2_OWNER_CLASS__::__V2_METHOD__(__V2_PARAM_LIST__) {
  struct CallbackCarrier final {
    explicit CallbackCarrier(${functionType} callback) : function(std::move(callback)) {}
    ${functionType} function;
  };
  auto carrier = std::make_shared<CallbackCarrier>(std::move(${callbackParam.name}));
  auto* user_data = new std::shared_ptr<CallbackCarrier>(carrier);
  const auto invoke = +[](void* raw, std::int32_t kind, std::uint64_t scalar_payload,
                          const std::uint8_t* bytes_payload, std::uint64_t bytes_payload_len,
                          std::int32_t* out_kind, std::uint64_t* out_scalar_payload,
                          std::uint8_t** out_bytes_payload, std::uint64_t* out_bytes_payload_len) noexcept -> ofsn_status_t {
    if (raw == nullptr || out_kind == nullptr || out_scalar_payload == nullptr
        || out_bytes_payload == nullptr || out_bytes_payload_len == nullptr
        || (bytes_payload == nullptr && bytes_payload_len != 0)) return OFSN_ERR_NULL_PTR;
    *out_bytes_payload = nullptr;
    *out_bytes_payload_len = 0;
    try {
      auto& callback = (*static_cast<std::shared_ptr<CallbackCarrier>*>(raw))->function;
      std::vector<std::uint8_t> input;
      if (bytes_payload_len > 0) input.assign(bytes_payload, bytes_payload + bytes_payload_len);
      const auto result = callback(kind, scalar_payload, std::move(input));
      *out_kind = result.kind;
      *out_scalar_payload = result.scalarPayload;
      if (!result.bytesPayload.empty()) {
        auto* output = static_cast<std::uint8_t*>(ofsn_alloc(static_cast<std::uint64_t>(result.bytesPayload.size())));
        if (output == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
        std::memcpy(output, result.bytesPayload.data(), result.bytesPayload.size());
        *out_bytes_payload = output;
        *out_bytes_payload_len = static_cast<std::uint64_t>(result.bytesPayload.size());
      }
      return OFSN_OK;
    } catch (const std::bad_alloc&) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      return OFSN_ERR_INTERNAL;
    }
  };
  const auto release = +[](void* raw) noexcept {
    delete static_cast<std::shared_ptr<CallbackCarrier>*>(raw);
  };
  ${resource.cType}* out_handle = nullptr;
  const auto status = ${cAbi.cName}(${callArguments.join(', ')});
  if (status != OFSN_OK) {
    delete user_data;
    throw OFSLError(status);
  }
  if (out_handle == nullptr) throw OFSLError(OFSN_ERR_INTERNAL);
  return __V2_RETURN_TYPE__(out_handle, ::openfsn::${context.moduleName}::moduleOwnerToken());
}`;
}
