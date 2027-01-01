// WASM callback 注册辅助（v1 遗留 C++ 分支已随 v2 Header-Only 重构清理）。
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

export function buildCppCallbackRegistrationBody() {
  throw new Error('legacy v1 C++ callback registration has been removed; use v2 Header-Only C++ SDK');
}
