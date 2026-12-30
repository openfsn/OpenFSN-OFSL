import { buildSdkMethodModel } from './emit-context-sdk-methods.mjs';
import { buildV2WasmSdkMethodBody } from './emit-context-sdk-v2-methods.mjs';
import {
  buildDeferredOperationCHeader,
  buildDeferredOperationGlue,
  buildDeferredOperationModel,
  buildDeferredOperationSdkProjection,
} from './deferred-operation-model.mjs';
import {
  buildOperationCHeader,
  buildOperationGlue,
  buildOperationModel,
  buildOperationSdkProjection,
  operationMetadataPayloadModel,
  operationResultKind,
} from './operation-model.mjs';

export function attachDeferredOperationProjection({ fn, context, moduleName, failures }) {
  ensureDeferredCallbackScopeProjectionHelper(context);
  if (fn.attributes?.deferred !== true) return;
  if (fn.attributes?.async !== true) {
    failures.push(`services.${context.serviceName}.functions.${fn.name}: deferred operation requires async=true`);
    return;
  }
  try {
    fn.isDeferredOperation = true;
    fn.operationModel = buildDeferredOperationModel({
      moduleName,
      functionName: fn.name,
      cSymbol: fn.cAbi.cName,
      publicOwner: fn.publicOwner,
      publicMethod: fn.publicMethod,
      generatedCoreAnchor: fn.generatedCoreAnchor,
    });
    fn.operationSdkProjection = buildDeferredOperationSdkProjection({
      model: fn.operationModel,
      moduleName,
      cAbi: fn.cAbi,
      includeCallbackScope: false,
      context,
    });
    fn.cAbi.sdk = buildSdkMethodModel(fn, fn.cAbi, context);
    if (fn.isDeferredOperation === true) {
      const scopeParameterName = uniqueParameterName('__ofslCallbackScope', (fn.params ?? []).map((param) => param.name));
      const deferredScopeHelperName = uniqueDeferredScopeHelperName(fn, context);
      const scopeInvokerMethodName = fn.asyncPublicMethod ?? fn.publicMethod;
      fn.cAbi.sdk.deferredScopeParameterName = scopeParameterName;
      fn.cAbi.sdk.deferredScopeHelperName = deferredScopeHelperName;
      fn.cAbi.sdk.v2WasmScopedBody = buildV2WasmSdkMethodBody(fn, fn.cAbi, context, {
        scopeParameterName,
        deferredScopeHelperName,
        scopeInvokerMethodName,
      });
    }
    if (typeof fn.asyncPublicMethod === 'string') {
      fn.baseSdkProjection = buildSdkMethodModel({
        ...fn,
        attributes: { ...fn.attributes, async: false, deferred: false },
        isAsyncOperation: false,
        isDeferredOperation: false,
        operationModel: null,
        operationSdkProjection: null,
      }, fn.cAbi, context);
    }
  } catch (error) {
    failures.push(`services.${context.serviceName}.functions.${fn.name}: deferred operation projection failed: ${error.message}`);
  }
}

function uniqueParameterName(preferred, parameterNames = []) {
  const used = new Set(parameterNames);
  let candidate = preferred;
  let suffix = 2;
  while (used.has(candidate)) candidate = `${preferred}${suffix++}`;
  return candidate;
}

function uniqueDeferredScopeHelperName(fn, context) {
  const ownerMethodNames = new Set((context.functions ?? [])
    .filter((candidate) => candidate.publicOwner === fn.publicOwner)
    .flatMap((candidate) => [candidate.publicMethod, candidate.asyncPublicMethod].filter(Boolean)));
  const base = `__ofslDeferredScope_${String(fn.cAbi.cName).replace(/[^A-Za-z0-9_$]/gu, '_')}`;
  let candidate = base;
  let suffix = 2;
  while (ownerMethodNames.has(candidate)) candidate = `${base}_${suffix++}`;
  return candidate;
}

export function attachAsyncOperationProjection({ fn, context, moduleName, failures }) {
  ensureDeferredCallbackScopeProjectionHelper(context);
  if (fn.attributes?.async !== true) return;
  try {
    const metadataPayload = operationMetadataPayloadModel(fn.cAbi, context.namedTypeModels);
    const resultKind = operationResultKind(fn.cAbi, context.namedTypeModels);
    const declaredPayloadLimit = fn.attributes?.async_payload_max_bytes;
    fn.operationModel = buildOperationModel({
      moduleName,
      functionName: fn.name,
      cSymbol: fn.cAbi.cName,
      resultKind,
      publicOwner: fn.publicOwner,
      publicMethod: fn.publicMethod,
      generatedCoreAnchor: fn.generatedCoreAnchor,
      captureEntryTime: fn.attributes?.capture_entry_time === true,
      resourceCType: fn.cAbi.returns.resourceName
        ? context.resourceModels.find((resource) => resource.name === fn.cAbi.returns.resourceName)?.cType
        : null,
      resourceDestroySymbol: fn.cAbi.returns.resourceName
        ? context.resourceModels.find((resource) => resource.name === fn.cAbi.returns.resourceName)?.destroyCName
        : null,
      resourceName: fn.cAbi.returns.resourceName ?? null,
      metadataPayload,
      ...(resultKind === 'metadata_payload' && Number.isSafeInteger(declaredPayloadLimit) && declaredPayloadLimit > 0
        ? { payloadLimitBytes: declaredPayloadLimit }
        : {}),
    });
    fn.operationSdkProjection = buildOperationSdkProjection({
      model: fn.operationModel,
      moduleName,
      cAbi: fn.cAbi,
    });
    // WHY：async 在 C ABI 之后解析，SDK 必须基于 operation 模型重新投影。
    fn.cAbi.sdk = buildSdkMethodModel(fn, fn.cAbi, context);
  } catch (error) {
    failures.push(`services.${context.serviceName}.functions.${fn.name}: async operation projection failed: ${error.message}`);
  }
}

function ensureDeferredCallbackScopeProjectionHelper(context) {
  if (typeof context.deferredCallbackScopeProjectionForOwner === 'function') return;
  context.deferredCallbackScopeProjectionForOwner = (owner, renderedMethods = null) => {
    const ownerModel = (context.publicOwnerModels ?? []).find((candidate) => candidate.owner === owner);
    const buildMethodProjection = (candidate) => {
      const hasDeferredCallbackScope = candidate.operationSdkProjection?.callbackScope?.kind === 'scoped';
      const args = hasDeferredCallbackScope ? [
        ...(candidate.sdkSignatureModel.requiresAuth ? ['context'] : []),
        ...candidate.sdkSignatureModel.parameters.map((parameter) => parameter.name),
      ] : [];
      return {
        ...candidate,
        hasDeferredCallbackScope,
        deferredScopeCallArguments: args.length === 0 ? '' : `, ${args.join(', ')}`,
      };
    };
    const ownerMethods = ownerModel?.functions ?? [];
    const methods = (Array.isArray(renderedMethods) ? renderedMethods : ownerMethods).map(buildMethodProjection);
    const functions = ownerMethods.filter((candidate) => candidate.operationSdkProjection?.callbackScope?.kind === 'scoped')
      .map(buildMethodProjection);
    const callbackScopeTypeUnion = functions.map((fn) => `{
    readonly operation: ${JSON.stringify(fn.method)};
    readonly invoke: Readonly<{
      ${fn.method}(${fn.sdkSignatureModel.tsParamList}): Promise<${fn.sdkSignatureModel.tsReturnType}>;
    }>;
  }`).join('\n  | ');
    const staticMethodNames = new Set(ownerMethods
      .filter((candidate) => candidate.sdkSignatureModel.isStatic === true)
      .map((candidate) => candidate.method));
    const baseBinderMethodName = 'bindDeferredDispatcher';
    let generatedCallbackBinderMethodName = baseBinderMethodName;
    let suffix = 2;
    while (staticMethodNames.has(generatedCallbackBinderMethodName)) {
      generatedCallbackBinderMethodName = `${baseBinderMethodName}_${suffix++}`;
    }
    return {
      methods,
      functions,
      callbackScopeTypeUnion,
      hasDeferredCallbackScope: functions.length > 0,
      generatedCallbackBinderMethodName,
    };
  };
}

export function attachOperationSurfaces(context) {
  context.operationModels = context.functions
    .map((fn) => fn.operationModel)
    .filter((model, index) => Boolean(model) && context.functions[index]?.isDeferredOperation !== true);
  context.cAbiGlueNeedsChrono = context.operationModels.some((model) => model.captureEntryTime === true);
  context.deferredOperationModels = context.functions
    .filter((fn) => fn.isDeferredOperation === true)
    .map((fn) => fn.operationModel)
    .filter(Boolean);
  context.operationCHeaders = context.functions
    .filter((fn) => fn.operationModel && fn.isDeferredOperation !== true)
    .map((fn, index) => buildOperationCHeader({
      model: fn.operationModel,
      cAbi: fn.cAbi,
      includeState: index === 0,
    }));
  const deferredOperationFunctions = context.functions.filter((fn) => fn.isDeferredOperation === true);
  const deferredOperationStateType = deferredOperationFunctions[0]?.operationModel?.stateType ?? null;
  context.deferredOperationCHeaders = deferredOperationFunctions
    .map((fn, index) => buildDeferredOperationCHeader({
      model: fn.operationModel,
      cAbi: fn.cAbi,
      includeState: index === 0,
      stateTypeAlias: index === 0 ? null : deferredOperationStateType,
    }));
  context.operationGlueSections = context.operationModels
    .map((model) => {
      const fn = context.functions.find((candidate) => candidate.operationModel === model);
      return {
        name: fn?.name ?? model.functionName,
        text: buildOperationGlue({ model, cAbi: fn?.cAbi, generatedCoreAnchor: fn?.generatedCoreAnchor,
          attributes: fn?.attributes, definitions: context.idl?.permissionDefinitions }),
      };
    })
    .filter((section) => Boolean(section.text));
  context.operationGlue = context.operationGlueSections.map((section) => section.text).join('\n\n');
  context.deferredOperationGlueSections = context.deferredOperationModels
    .map((model) => {
      const fn = context.functions.find((candidate) => candidate.operationModel === model);
      return {
        name: fn?.name ?? model.functionName,
        text: buildDeferredOperationGlue({ model, cAbi: fn?.cAbi }),
      };
    })
    .filter((section) => Boolean(section.text));
  context.deferredOperationGlue = context.deferredOperationGlueSections.map((section) => section.text).join('\n\n');
}
