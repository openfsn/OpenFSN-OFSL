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
  const modLit = JSON.stringify(context.moduleName);
  const cbOwner = context.namedTypeModels?.[callbackParam.logicalType?.type]?.publicOwner ?? `${context.moduleName}.${model.name}`;
  const cbQualified = `::openfsn::${cbOwner.split('.').join('::')}`;
  const cbReleaseQualified = `${cbQualified}Release`;
  const resultOwner = context.namedTypeModels?.[model.returnName]?.publicOwner ?? `${context.moduleName}.${model.returnName}`;
  const resultQualified = `::openfsn::${resultOwner.split('.').join('::')}`;
  const contextParamDecl = cAbi.requiresAuth ? 'const ::openfsn::OfslContext& context, ' : '';
  const callArgs = ['ofsl_invoke_', 'ofsl_release_', 'ofsl_mem_', '&ofsl_out_handle_'];
  if (cAbi.requiresAuth) callArgs.splice(cAbi.contextDeclarationIndex ?? 0, 0, 'context.nativeHandle()');
  return `inline __V2_RESULT_RETURN_TYPE__ __V2_OWNER_CLASS__::__V2_METHOD__(${contextParamDecl}${cbQualified} ${callbackParam.name}, void* user_data, ${cbReleaseQualified} release) noexcept {
  using R_ = __V2_RESULT_RETURN_TYPE__;
  if (${callbackParam.name} == nullptr) return R_::failure(${modLit}, OFSN_ERR_NULL_PTR);
  struct RawCarrier final {
    ${cbQualified} fn;
    ${cbReleaseQualified} rel;
    void* ud;
  };
  void* ofsl_mem_ = ofsn_alloc(static_cast<uint64_t>(sizeof(RawCarrier)));
  if (ofsl_mem_ == nullptr) return R_::failure(${modLit}, OFSN_ERR_RESOURCE_EXHAUSTED);
  ::new (ofsl_mem_) RawCarrier{${callbackParam.name}, release, user_data};
  const auto ofsl_invoke_ = +[](void* raw, int32_t kind, uint64_t scalar_payload,
      const uint8_t* bytes_payload, uint64_t bytes_payload_len,
      int32_t* out_kind, uint64_t* out_scalar_payload,
      uint8_t** out_bytes_payload, uint64_t* out_bytes_payload_len) noexcept -> ofsn_status_t {
    if (raw == nullptr || out_kind == nullptr || out_scalar_payload == nullptr
        || out_bytes_payload == nullptr || out_bytes_payload_len == nullptr
        || (bytes_payload == nullptr && bytes_payload_len != 0U)) return OFSN_ERR_NULL_PTR;
    *out_bytes_payload = nullptr;
    *out_bytes_payload_len = 0U;
    if (bytes_payload_len > static_cast<uint64_t>(SIZE_MAX)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    auto* c_ = static_cast<RawCarrier*>(raw);
    ${resultQualified} out_res_{};
    const ofsn_status_t cb_st_ = c_->fn(c_->ud, kind, scalar_payload,
        ::openfsn::ByteSpan(bytes_payload, static_cast<size_t>(bytes_payload_len)), &out_res_);
    if (cb_st_ != OFSN_OK) return cb_st_;
    if (!out_res_.bytesPayload.valid()) return OFSN_ERR_RESOURCE_EXHAUSTED;
    *out_kind = out_res_.kind;
    *out_scalar_payload = out_res_.scalarPayload;
    if (!out_res_.bytesPayload.empty()) {
      void* out_mem_ = ofsn_alloc(static_cast<uint64_t>(out_res_.bytesPayload.size()));
      if (out_mem_ == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
      ::openfsn::detail::cpy(out_mem_, out_res_.bytesPayload.data(), out_res_.bytesPayload.size());
      *out_bytes_payload = static_cast<uint8_t*>(out_mem_);
      *out_bytes_payload_len = static_cast<uint64_t>(out_res_.bytesPayload.size());
    }
    return OFSN_OK;
  };
  const auto ofsl_release_ = +[](void* raw) noexcept {
    if (raw == nullptr) return;
    auto* c_ = static_cast<RawCarrier*>(raw);
    if (c_->rel != nullptr) c_->rel(c_->ud);
    c_->~RawCarrier();
    ofsn_free(c_);
  };
  ${resource.cType}* ofsl_out_handle_ = nullptr;
  const ofsn_status_t ofsl_status_ = ${cAbi.cName}(${callArgs.join(', ')});
  if (ofsl_status_ != OFSN_OK) {
    static_cast<RawCarrier*>(ofsl_mem_)->~RawCarrier();
    ofsn_free(ofsl_mem_);
    return R_::failure(${modLit}, ofsl_status_);
  }
  if (ofsl_out_handle_ == nullptr) return R_::failure(${modLit}, OFSN_ERR_INTERNAL);
  return R_::success(__V2_VALUE_TYPE__(ofsl_out_handle_, ::openfsn::${context.moduleName}::moduleOwnerTag()));
}

template <typename Fn>
requires (!::openfsn::detail::kSame<::openfsn::detail::Dec<Fn>, ${cbQualified}>
    && !::openfsn::detail::kSame<::openfsn::detail::Dec<Fn>, decltype(nullptr)>)
inline __V2_RESULT_RETURN_TYPE__ __V2_OWNER_CLASS__::__V2_METHOD__(${contextParamDecl}Fn&& ${callbackParam.name}) noexcept {
  using R_ = __V2_RESULT_RETURN_TYPE__;
  using Callable_ = ::openfsn::detail::Dec<Fn>;
  static_assert(alignof(Callable_) <= alignof(max_align_t), "OFSL callback functor alignment exceeds max_align_t");
  void* ofsl_mem_ = ofsn_alloc(static_cast<uint64_t>(sizeof(Callable_)));
  if (ofsl_mem_ == nullptr) return R_::failure(${modLit}, OFSN_ERR_RESOURCE_EXHAUSTED);
  ::new (ofsl_mem_) Callable_(::openfsn::detail::fw<Fn>(${callbackParam.name}));
  const auto ofsl_invoke_ = +[](void* raw, int32_t kind, uint64_t scalar_payload,
      const uint8_t* bytes_payload, uint64_t bytes_payload_len,
      int32_t* out_kind, uint64_t* out_scalar_payload,
      uint8_t** out_bytes_payload, uint64_t* out_bytes_payload_len) noexcept -> ofsn_status_t {
    if (raw == nullptr || out_kind == nullptr || out_scalar_payload == nullptr
        || out_bytes_payload == nullptr || out_bytes_payload_len == nullptr
        || (bytes_payload == nullptr && bytes_payload_len != 0U)) return OFSN_ERR_NULL_PTR;
    *out_bytes_payload = nullptr;
    *out_bytes_payload_len = 0U;
    if (bytes_payload_len > static_cast<uint64_t>(SIZE_MAX)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    auto& fn_ = *static_cast<Callable_*>(raw);
    auto ofsl_emit_ = [&](const ${resultQualified}& out_res_) noexcept -> ofsn_status_t {
      if (!out_res_.bytesPayload.valid()) return OFSN_ERR_RESOURCE_EXHAUSTED;
      *out_kind = out_res_.kind;
      *out_scalar_payload = out_res_.scalarPayload;
      if (!out_res_.bytesPayload.empty()) {
        void* out_mem_ = ofsn_alloc(static_cast<uint64_t>(out_res_.bytesPayload.size()));
        if (out_mem_ == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
        ::openfsn::detail::cpy(out_mem_, out_res_.bytesPayload.data(), out_res_.bytesPayload.size());
        *out_bytes_payload = static_cast<uint8_t*>(out_mem_);
        *out_bytes_payload_len = static_cast<uint64_t>(out_res_.bytesPayload.size());
      }
      return OFSN_OK;
    };
    const ::openfsn::ByteSpan span_(bytes_payload, static_cast<size_t>(bytes_payload_len));
    if constexpr (requires { fn_(kind, scalar_payload, span_); }) {
      auto ret_ = fn_(kind, scalar_payload, span_);
      if constexpr (::openfsn::detail::kSame<decltype(ret_), ::openfsn::Result<${resultQualified}>>) {
        return ret_.ok() ? ofsl_emit_(ret_.value()) : ret_.code();
      } else {
        return ofsl_emit_(ret_);
      }
    } else {
      ::openfsn::Bytes owned_ = ::openfsn::Bytes::fromSpan(span_);
      if (!owned_.valid()) return OFSN_ERR_RESOURCE_EXHAUSTED;
      auto ret_ = fn_(kind, scalar_payload, ::openfsn::detail::mv(owned_));
      if constexpr (::openfsn::detail::kSame<decltype(ret_), ::openfsn::Result<${resultQualified}>>) {
        return ret_.ok() ? ofsl_emit_(ret_.value()) : ret_.code();
      } else {
        return ofsl_emit_(ret_);
      }
    }
  };
  const auto ofsl_release_ = +[](void* raw) noexcept {
    if (raw == nullptr) return;
    auto* box_ = static_cast<Callable_*>(raw);
    box_->~Callable_();
    ofsn_free(box_);
  };
  ${resource.cType}* ofsl_out_handle_ = nullptr;
  const ofsn_status_t ofsl_status_ = ${cAbi.cName}(${callArgs.join(', ')});
  if (ofsl_status_ != OFSN_OK) {
    ofsl_release_(ofsl_mem_);
    return R_::failure(${modLit}, ofsl_status_);
  }
  if (ofsl_out_handle_ == nullptr) return R_::failure(${modLit}, OFSN_ERR_INTERNAL);
  return R_::success(__V2_VALUE_TYPE__(ofsl_out_handle_, ::openfsn::${context.moduleName}::moduleOwnerTag()));
}`;
}
