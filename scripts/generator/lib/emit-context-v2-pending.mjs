// WHY：Core anchor 必须由 IDL 明示，避免 Generator 从模块名或 C symbol 猜测手填语义入口。

import { managedCoreParameters } from './managed-route.mjs';

const GENERATED_CORE_ANCHOR = /^(?<namespace>ofsl::[a-z][a-z0-9_]{0,63})::(?<symbol>[a-z][A-Za-z0-9]{0,127})$/;

export function buildGeneratedCoreAnchorBindings({ moduleName, coreBinding, functions = [], failures = [] }) {
  const anchored = functions.filter((fn) => Object.hasOwn(fn, 'generatedCoreAnchor'));
  if (coreBinding !== 'generated_core_anchor') {
    for (const fn of anchored) {
      failures.push(`generatedCoreAnchor ${fn.name} requires generated_core_anchor coreBinding`);
    }
    return [];
  }

  const seenAnchors = new Set();
  const bindings = [];
  for (const fn of functions) {
    const anchor = fn.generatedCoreAnchor;
    if (typeof anchor !== 'string' || anchor.length === 0) {
      failures.push(`generated_core_anchor ${fn.name}: missing generatedCoreAnchor`);
      continue;
    }
    const match = GENERATED_CORE_ANCHOR.exec(anchor);
    if (!match?.groups || seenAnchors.has(anchor)) {
      failures.push(`generated_core_anchor ${fn.name}: invalid or duplicate generatedCoreAnchor ${anchor}`);
      continue;
    }
    if (match.groups.namespace !== `ofsl::${moduleName}`) {
      failures.push(`generated_core_anchor ${fn.name}: generatedCoreAnchor must remain in ofsl::${moduleName}`);
      continue;
    }
    seenAnchors.add(anchor);
    const operationOutputParams = fn.operationModel?.resultKind === 'metadata_payload'
      ? [
        'uint8_t* out_info',
        'uint64_t out_info_capacity',
        'uint64_t* out_info_length',
        'uint8_t* out_payload',
        'uint64_t out_payload_capacity',
        'uint64_t* out_payload_length',
      ]
      : fn.cAbi.returns.cDecls;
    bindings.push({
      name: fn.name,
      anchor,
      namespace: match.groups.namespace,
      symbol: match.groups.symbol,
      params: fn.isDeferredOperation === true
        ? ['ofsl::runtime::DeferredCoreInvocation* invocation']
        : [
          ...(fn.operationModel?.captureEntryTime === true ? ['std::chrono::steady_clock::time_point'] : []),
          ...(fn.cAbi.requiresAuth ? ['const ofsn_context_t* context'] : []),
          ...(fn.attributes?.authorizationRoute === 'managed_r1'
            ? managedCoreParameters(fn, moduleName) : fn.cAbi.params.flatMap((param) => param.cppCanonicalValidationDescriptor
              ? ['const ofsl::ofstd::CanonicalJsonValue&', 'uint64_t']
              : param.cDecls)),
          ...fn.cAbi.explicitOutParams.flatMap((param) => param.cDecls),
          ...operationOutputParams,
        ],
    });
  }
  return bindings;
}

export function deriveCppSpanInclude(publicOwnerModels = []) {
  const usesSpan = publicOwnerModels.some(({ functions = [] }) => functions.some((fn) => (
    fn.sdkSignatureModel?.cppParamList.includes('std::span<')
    || fn.sdkSignatureModel?.cppReturnType.includes('std::span<')
    || fn.operationSdkProjection?.cppHeaderCode?.includes('std::span<')
  )));
  return usesSpan ? '\n#include <span>' : '';
}

export function deriveCppFunctionalInclude(publicOwnerModels = []) {
  const usesFunction = publicOwnerModels.some(({ functions = [] }) => functions.some((fn) => (
    fn.sdkSignatureModel?.cppParamList.includes('std::function<') || fn.sdkSignatureModel?.cppReturnType.includes('std::function<')
  )));
  return usesFunction ? '#include <functional>\n' : '';
}

export function requiresPendingV2LifecycleSkeleton({ fn, cAbi, context }) {
  return context.moduleName === 'deterministic_random'
    && cAbi.resourceLifecycleResourceName === 'Engine'
    && fn.publicOwner === 'deterministic_random.RandomSequence';
}
