// @aiep ofsl-zero-trust-permission-runtime-closure-plan#generator-glue
// @aiep ofsl-zero-trust-permission-runtime-closure-plan#feature/generator-glue
// @aiep ofsl-filesystem-implementation-closure-plan#sdk-bindings
// @aiep ofsl-filesystem-implementation-closure-plan#feature/sdk-bindings
// Generator SDK 方法模型：将 v2 C ABI 映射为 active SDK（TS/WASM 与零 STL Header-Only C++）公开方法体片段。

import { toPascalCase } from './emit-context-format.mjs';
import { buildInputMarshalModels } from './emit-context-sdk-input-marshal.mjs';
import {
  buildV2CppSdkMethodBody,
  buildV2WasmSdkMethodBody,
} from './emit-context-sdk-v2-methods.mjs';
import {
  cppParamTypeForSdk,
  cppTypeForAbiKind,
  sdkTypeForTarget,
} from './emit-context-sdk-model.mjs';
import {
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
    ? 'const ::openfsn::OfslContext& context'
    : '';
  const cppParamList = [cppContextParam, ...params.map((param) => param.abiKind === 'resource'
    ? `${cAbi.resourceLifecycle === 'destroy' ? '' : 'const '}${param.publicTypes?.cpp_sdk ?? 'void'}& ${param.name}`
    : param.cppDecl)].filter(Boolean).join(', ');
  const cppV2Body = buildV2CppSdkMethodBody(fn, cAbi, context);
  const cppV2DisposeBody = cAbi.resourceLifecycle === 'destroy'
    ? buildV2CppSdkMethodBody(fn, cAbi, context)
    : '';
  return {
    resultModel,
    cppReturnType,
    cppParamList,
    cppBody: cppV2Body,
    cppV2DisposeBody,
    cppV2SupportCode: '',
    v2WasmBody: buildV2WasmSdkMethodBody(fn, cAbi, context),
    ...buildTypescriptSdkSupportModel(context),
    cppHeaderSupportCode: '',
    cppSourceSupportCode: '',
    cppResourceSupportCode: '',
    cppOwnerLifecycleSupportCode: '',
    methodName: fn.name,
  };
}
