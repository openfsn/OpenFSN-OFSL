// Generator v2 SDK 方法模型：集中维护 v2 WASM 机械 ABI 适配，并转发 C++ Header-Only 方法体生成。
import { buildInputMarshalModels } from './emit-context-sdk-input-marshal.mjs';
import { buildTypescriptScalarValidationStatement } from './emit-context-sdk-model.mjs';
import { qualifyV2TsTypeForContext } from './emit-context-v2-projection.mjs';
import { buildV2WasmModuleLoadStatement } from './ts-sdk-owner-parts.mjs';
import { tsResourceCloseCall } from './resource-close-errors.mjs';
import { buildV2WasmCallbackRegistrationBody } from './emit-context-sdk-v2-callbacks.mjs';
import { nullableJsonTsSdkTake } from './operation-nullable-json.mjs';
import {
  buildV2TsDeferredInvocationProjection,
  buildV2TsDeferredResult,
} from './emit-context-sdk-v2-deferred-projection.mjs';

export { buildV2CppCanonicalSupport } from './emit-context-sdk-v2-canonical-support.mjs';
export { buildV2CppSdkMethodBody } from './emit-context-sdk-v2-cpp-methods.mjs';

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

function buildV2TsScalarRead(expression, param, types = {}, bindings = {}) {
  const s = param.scalarDescriptor?.name;
  const v = s === 'bool' ? `${expression} as boolean` : ['int64', 'uint64'].includes(s) ? `${expression} as bigint` : `Number(${expression})`;
  return param.enumModel ? `${v} as ${qualifyV2TsTypeForContext(param.enumModel.name, types, bindings)}` : v;
}
