// 两条 active callback 入口复用同一生命周期模型，避免登记与释放语义分叉。
export function buildWasmCallbackRegistrationBody({ fn, cAbi, context, callbackParam }) {
  const model = callbackParam.callbackModel;
  if (!model || model.params.length !== 3 || model.outputs.length !== 3) {
    throw new Error(`${fn.name}: generated WASM callback adapter requires the execution WorkCallback carrier shape`);
  }
  const resourceName = cAbi.returns.resourceName ?? cAbi.returns.publicTypes?.ts;
  const cName = cAbi.cName;
  return `    if (typeof ${callbackParam.name} !== 'function') throw new TypeError('${callbackParam.name} must be callable');
    let invokePointer = 0;
    let releasePointer = 0;
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      this.wasm.unregisterCallbackFunction(invokePointer);
      this.wasm.unregisterCallbackFunction(releasePointer);
    };
    const invoke = (_userData: number, kind: number, scalarPayload: bigint, bytesPointer: number,
                    bytesLength: bigint, outKind: number, outScalarPayload: number,
                    outBytesPayload: number, outBytesPayloadLength: number): number => {
      try {
        const result = ${callbackParam.name}(kind, scalarPayload, this.wasm.copyCallbackInput(bytesPointer, bytesLength));
        if (result === null || typeof result !== 'object'
            || !Number.isInteger(result.kind) || result.kind < -2147483648 || result.kind > 2147483647
            || typeof result.scalarPayload !== 'bigint' || result.scalarPayload < 0n
            || result.scalarPayload > 18446744073709551615n
            || !(result.bytesPayload instanceof Uint8Array)) return -2;
        const outputPointer = this.wasm.allocateCallbackOutput(result.bytesPayload);
        this.wasm.writeCallbackInt32(outKind, result.kind);
        this.wasm.writeCallbackUint64(outScalarPayload, result.scalarPayload);
        this.wasm.writeCallbackPointer(outBytesPayload, outputPointer);
        this.wasm.writeCallbackUint64(outBytesPayloadLength, BigInt(result.bytesPayload.byteLength));
        return 0;
      } catch (error) {
        return error instanceof OFSLError ? error.code : -999;
      }
    };
    invokePointer = this.wasm.registerCallbackFunction(invoke as (...args: unknown[]) => number, 'iiijijiiii');
    releasePointer = this.wasm.registerCallbackFunction(release as (...args: unknown[]) => void, 'vi');
    try {
      return this.wasm.call((mem) => {
        const outPtr = mem.alloc(this.wasm.ptrSize);
        const status = Number((this.wasm.exports['${cName}'] as (...args: any[]) => number)(
          this.liveHandle, invokePointer, releasePointer, 0, outPtr,
        ));
        if (status !== 0) throw this.wasm.toError('${context.moduleName}', status);
        return ${resourceName}.createFromOwner(OFSL_RESOURCE_FACTORY, mem.readPtr(outPtr), this, this.ownerToken);
      });
    } catch (error) {
      release();
      throw error;
    }`;
}

export function buildCppCallbackRegistrationBody(fn, cAbi, context, cppReturnType, cppParamList, callbackParam) {
  const resource = context.resourceModels.find((item) => item.name === cAbi.returns.resourceName);
  const model = callbackParam.callbackModel;
  if (!resource || !model || model.params.length !== 3 || model.outputs.length !== 3) {
    throw new Error(`${fn.name}: generated C++ callback adapter requires the execution WorkCallback carrier shape`);
  }
  const functionType = callbackParam.publicTypes?.cpp_sdk ?? 'void';
  const signature = `${cppReturnType} ${context.sdkSurface}::${fn.name}(${cppParamList})`;
  return `${signature} {
  if (handle_ == nullptr || owner_state_ == nullptr || !owner_state_->live) {
    throw OFSLError(OFSN_ERR_NOT_INITIALIZED);
  }
  struct CallbackCarrier final {
    explicit CallbackCarrier(${functionType} callback) : function(std::move(callback)) {}
    ${functionType} function;
    std::atomic<bool> released{false};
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
    if (raw == nullptr) return;
    auto* retained = static_cast<std::shared_ptr<CallbackCarrier>*>(raw);
    if (!(*retained)->released.exchange(true)) delete retained;
  };
  ${resource.cType}* out_handle = nullptr;
  const auto status = ${cAbi.cName}(handle_, invoke, release, user_data, &out_handle);
  if (status != OFSN_OK) {
    if (!carrier->released.exchange(true)) delete user_data;
    throw OFSLError(status);
  }
  return ${resource.name}(out_handle, handle_, owner_state_);
}`;
}
