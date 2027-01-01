// 异步 Operation 的 TS/WASM 与零 STL Header-Only C++ SDK 投影生成器。
import {
  nullableJsonCppTakeBody,
  nullableJsonCppTakeType,
  nullableJsonTsTakeBody,
  nullableJsonTsTakeType,
} from './operation-nullable-json.mjs';

export function buildOperationSdkProjection({ model, moduleName, cAbi } = {}) {
  if (!model) return null;
  const className = `${toPascalCase(model.functionName)}Operation`;
  const friendOwner = operationFriendOwner(model.publicOwner);
  const handle = model.handleType;
  const state = model.stateType;
  const tsTakeType = tsOperationTakeType(model, cAbi);
  const cppTakeType = cppOperationTakeType(model, cAbi, className);
  const cppTakeMemberType = model.resultKind === 'metadata_payload' ? '::openfsn::Result<TakeOutput>' : cppTakeType;
  const cppTakeOutputStruct = model.resultKind === 'metadata_payload'
    ? '  struct TakeOutput final { ::openfsn::Bytes infoJson; ::openfsn::Bytes payload; };\n'
    : '';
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
${cppTakeOutputStruct}  ~${className}() noexcept { destroy(); }
  ${className}(const ${className}&) = delete;
  ${className}& operator=(const ${className}&) = delete;
  ${className}(${className}&& other) noexcept : operation_(::openfsn::detail::xchg(other.operation_, nullptr)) {}
  ${className}& operator=(${className}&& other) noexcept { if (this != &other) { destroy(); if (operation_ != nullptr) return *this; operation_ = ::openfsn::detail::xchg(other.operation_, nullptr); } return *this; }
  ::openfsn::Result<${state}> poll() const noexcept;
  ${cppTakeMemberType} take() const noexcept;
  ::openfsn::Status cancel() const noexcept;
  void destroy() noexcept;
private:
${friendOwner ? `  friend class ${friendOwner};\n` : ''}  explicit ${className}(${handle}* operation) noexcept : operation_(operation) {}
  ${handle}* operation_ = nullptr;
};
`;
  const modLit = JSON.stringify(moduleName);
  const cppSourceCode = `inline ::openfsn::Result<${state}> ${className}::poll() const noexcept {
  ${state} ofsl_state_{};
  const ofsn_status_t ofsl_status_ = ${model.pollSymbol}(operation_, &ofsl_state_);
  if (ofsl_status_ != OFSN_OK) return ::openfsn::Result<${state}>::failure(${modLit}, ofsl_status_);
  return ::openfsn::Result<${state}>::success(ofsl_state_);
}
inline ${cppTakeType} ${className}::take() const noexcept {
  ${cppOperationTakeBody(model, cAbi, moduleName, className)}
}
inline ::openfsn::Status ${className}::cancel() const noexcept {
  const ofsn_status_t ofsl_status_ = ${model.cancelSymbol}(operation_);
  if (ofsl_status_ != OFSN_OK) return ::openfsn::Status::failure(${modLit}, ofsl_status_);
  return ::openfsn::Status::success();
}
inline void ${className}::destroy() noexcept {
  if (operation_ == nullptr) return;
  const ofsn_status_t ofsl_status_ = ${model.destroySymbol}(operation_);
  if (ofsl_status_ == OFSN_OK) operation_ = nullptr;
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

function cppOperationTakeType(model, cAbi, className) {
  if (model.resultKind === 'void') return '::openfsn::Status';
  if (model.nullableJson) return nullableJsonCppTakeType();
  if (model.resultKind === 'resource') return `::openfsn::Result<${model.resourceCType}*>`;
  if (model.resultKind === 'scalar') return `::openfsn::Result<${scalarStorageType(cAbi)}>`;
  if (model.resultKind === 'metadata_payload') return `::openfsn::Result<${className}::TakeOutput>`;
  return '::openfsn::Result<::openfsn::Bytes>';
}

function cppOperationTakeBody(model, cAbi, moduleName, className) {
  const modLit = JSON.stringify(moduleName);
  if (model.nullableJson) return nullableJsonCppTakeBody(model, { moduleName });
  if (model.resultKind === 'void') {
    return `const ofsn_status_t ofsl_status_ = ${model.takeSymbol}(operation_);\n  if (ofsl_status_ != OFSN_OK) return ::openfsn::Status::failure(${modLit}, ofsl_status_);\n  return ::openfsn::Status::success();`;
  }
  if (model.resultKind === 'resource') {
    const ret = `::openfsn::Result<${model.resourceCType}*>`;
    return `${model.resourceCType}* ofsl_res_ = nullptr;\n  const ofsn_status_t ofsl_status_ = ${model.takeSymbol}(operation_, &ofsl_res_);\n  if (ofsl_status_ != OFSN_OK) return ${ret}::failure(${modLit}, ofsl_status_);\n  if (ofsl_res_ == nullptr) return ${ret}::failure(${modLit}, OFSN_ERR_INTERNAL);\n  return ${ret}::success(ofsl_res_);`;
  }
  if (model.resultKind === 'scalar') {
    const storage = scalarStorageType(cAbi);
    const ret = `::openfsn::Result<${storage}>`;
    return `${storage} ofsl_val_{};\n  const ofsn_status_t ofsl_status_ = ${model.takeSymbol}(operation_, &ofsl_val_);\n  if (ofsl_status_ != OFSN_OK) return ${ret}::failure(${modLit}, ofsl_status_);\n  return ${ret}::success(ofsl_val_);`;
  }
  if (model.resultKind === 'metadata_payload') {
    const ret = `::openfsn::Result<${className}::TakeOutput>`;
    return `auto ofsl_info_ = ::openfsn::detail::callOperationTakeBuffer(${modLit}, &${model.takeSymbol}, operation_);\n  if (!ofsl_info_.ok()) return ${ret}::failure(ofsl_info_.error());\n  auto ofsl_payload_ = ::openfsn::detail::callOperationTakeBuffer(${modLit}, &${model.payloadTakeSymbol}, operation_);\n  if (!ofsl_payload_.ok()) return ${ret}::failure(ofsl_payload_.error());\n  return ${ret}::success(${className}::TakeOutput{::openfsn::detail::mv(ofsl_info_.value()), ::openfsn::detail::mv(ofsl_payload_.value())});`;
  }
  return `return ::openfsn::detail::callOperationTakeBuffer(${modLit}, &${model.takeSymbol}, operation_);`;
}

function scalarModel(cAbi) {
  return cAbi?.returns?.abiKind === 'scalar'
    ? cAbi.returns
    : (cAbi?.explicitOutParams ?? []).find((param) => param.abiKind === 'scalar');
}

function scalarStorageType(cAbi) {
  const scalar = scalarModel(cAbi);
  return scalar?.enumModel?.cType ?? scalar?.scalarDescriptor?.cType ?? 'int64_t';
}

function toPascalCase(value) {
  return String(value).split('_').map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`).join('');
}
