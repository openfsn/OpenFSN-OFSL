// v2 C ABI 公开面校验、canonical set 编解码片段与 O2 dispose 分派辅助。
import {
  PUBLIC_OWNER_PATTERN,
  PUBLIC_SUBJECT_PATTERN,
  SUBJECT_ONLY_PUBLIC_VERB,
  expectedPublicCSymbol,
  isCanonicalDirectResourcePublicSubject,
  isCanonicalResourceLifecycleDestroyCSymbol,
  isClosedPublicVerb,
  isRegisteredSubjectOnlyOneShotSubject,
  resolveFamilyUnitCSymbolNamespace,
} from '../../compiler/lib/v2-public-surface-registry.mjs';

// 按 O2 决策依据资源伴生清理与 destroy 方法返回值分派 dispose 协议（async / sync）。
export function resolveTsSdkDisposeKind({ resourceCompanion = null, functions = [] } = {}) {
  if (resourceCompanion !== null) return 'async';
  const destroyFunction = functions.find((fn) => fn.sdkSignatureModel?.isDestroy);
  if (destroyFunction) {
    return destroyFunction.sdkSignatureModel?.disposeKind === 'sync' ? 'sync' : 'async';
  }
  const disposeFunction = functions.find((fn) => (
    fn.method === 'dispose'
    && fn.sdkSignatureModel?.isStatic !== true
    && fn.sdkSignatureModel?.tsParamList === ''
    && fn.sdkSignatureModel?.tsReturnType === 'void'
  ));
  if (!disposeFunction) return null;
  return disposeFunction.sdkSignatureModel?.disposeKind === 'sync' ? 'sync' : 'async';
}

export function isV2CAbiProjectionFunction(fn = {}) {
  // 删除面和内部面不进入公开 C ABI 计划；其余已冻结 exposure 仍由同一 lowering 处理。
  return fn.action !== 'delete' && fn.exposure !== 'internal';
}

export function buildV2Projection(functions = []) {
  const exposures = Object.fromEntries(
    ['value_type', 'portable_api', 'native_runtime_abi', 'bridge', 'internal'].map((exposure) => [
      exposure,
      functions.filter((fn) => fn.exposure === exposure).map((fn) => fn.cAbi?.cName).filter(Boolean).sort(),
    ]),
  );
  return Object.freeze({ compositeTransport: 'utf8_json', valueCodec: 'cross_boundary_projection_only', exposures });
}

export function usesSetType(types, functions) {
  return Object.values(types).some((definition) => (
    (definition?.fields ?? []).some((field) => typeRefUsesSet(field?.type))
    || typeRefUsesSet(definition?.returns)
    || (definition?.params ?? []).some((param) => typeRefUsesSet(param?.type))
  )) || functions.some((fn) => (
    typeRefUsesSet(fn?.returns) || (fn?.params ?? []).some((param) => typeRefUsesSet(param?.type))
  ));
}

export function buildCppCanonicalSetCodec() {
  return `
template <typename T>
std::string encodeJson(const std::set<T>& value) {
  std::vector<std::string> encoded;
  encoded.reserve(value.size());
  for (const auto& item : value) encoded.push_back(encodeJson(item));
  std::sort(encoded.begin(), encoded.end());
  std::string out = "[";
  for (std::size_t index = 0; index < encoded.size(); ++index) {
    if (index != 0) out += ",";
    out += encoded[index];
  }
  return out + "]";
}

template <typename T>
struct JsonReader<std::set<T>> {
  static std::set<T> read(const std::string& raw) {
    const auto values = readJsonArray(raw);
    std::string previous;
    std::set<T> out;
    for (const auto& item : values) {
      if (!previous.empty() && previous >= item) {
        throw std::invalid_argument("OFSL canonical JSON set must be strictly sorted");
      }
      previous = item;
      if (!out.emplace(JsonReader<T>::read(item)).second) {
        throw std::invalid_argument("OFSL canonical JSON set contains duplicate value");
      }
    }
    return out;
  }
};
`;
}

export function validateV2CAbiSurface(context, failures, generatedCSymbols = null) {
  const seen = generatedCSymbols instanceof Map
    ? generatedCSymbols
    : createGeneratedCSymbolRegistry();
  const publicMethodsByOwner = new Map();
  for (const fn of context.functions) {
    const path = `services.${context.serviceName}.functions.${fn.name}`;
    const lifecycleDestroy = findLocalResourceLifecycleDestroy(context.idl.types ?? {}, fn.name);
    const familyUnit = resolveFamilyUnitCSymbolNamespace(context.moduleName);
    if (!PUBLIC_OWNER_PATTERN.test(fn.publicOwner ?? '')) failures.push(`${path}.publicOwner must be a logical owner path for v2 C ABI lowering`);
    if (typeof fn.publicMethod !== 'string' || !/^[a-z][A-Za-z0-9]{0,127}$/.test(fn.publicMethod)) failures.push(`${path}.publicMethod must be lowerCamel for v2 C ABI lowering`);
    if (fn.asyncPublicMethod !== undefined) {
      if (typeof fn.asyncPublicMethod !== 'string' || !/^[a-z][A-Za-z0-9]{0,127}$/.test(fn.asyncPublicMethod)) {
        failures.push(`${path}.asyncPublicMethod must be lowerCamel for v2 C ABI lowering`);
      }
      if (fn.asyncPublicMethod === fn.publicMethod) {
        failures.push(`${path}.asyncPublicMethod must differ from publicMethod`);
      }
      if (fn.attributes?.async !== true || fn.attributes?.deferred !== true) {
        failures.push(`${path}.asyncPublicMethod requires async=true and deferred=true`);
      }
    }
    if (typeof fn.publicOwner === 'string') {
      for (const method of [fn.publicMethod, fn.asyncPublicMethod]) {
        if (typeof method !== 'string' || !/^[a-z][A-Za-z0-9]{0,127}$/.test(method)) continue;
        const ownerMethod = `${fn.publicOwner}.${method}`;
        const previous = publicMethodsByOwner.get(ownerMethod);
        if (previous) {
          failures.push(`${path}.publicMethod projection ${ownerMethod} duplicates ${previous}`);
        } else {
          publicMethodsByOwner.set(ownerMethod, path);
        }
      }
    }
    if (lifecycleDestroy && familyUnit) {
      const requiresContext = fn.cAbi?.requiresAuth === true;
      if (requiresContext && fn.publicMethod === 'dispose') {
        failures.push(`${path} cleanup-only dispose must not require context`);
      }
      if (!requiresContext) {
        if (fn.publicSubject !== null || fn.publicVerb !== null) failures.push(`${path} local resource lifecycle destroy publicSubject/publicVerb must be null`);
        if (fn.publicMethod !== 'dispose') failures.push(`${path} local resource lifecycle destroy publicMethod must be dispose`);
        if (!isCanonicalResourceLifecycleDestroyCSymbol(fn.cAbi?.cName, context.moduleName)) {
          failures.push(`${path} local resource lifecycle destroy cSymbol must use ofsn_${familyUnit}_<resource>_destroy (or ofsn_${familyUnit}_destroy)`);
        }
        registerGeneratedCSymbol(fn.cAbi?.cName, `${path}.cSymbol`, seen, failures);
        continue;
      }
    }
    if (!PUBLIC_SUBJECT_PATTERN.test(fn.publicSubject ?? '')) failures.push(`${path}.publicSubject must be lower_snake for v2 C ABI lowering`);
    const directResourceBoundary = hasDirectResourceBoundary(fn, context.idl.types ?? {});
    if (directResourceBoundary && !isCanonicalDirectResourcePublicSubject(fn.publicSubject, context.moduleName)) {
      failures.push(`${path}.publicSubject ${fn.publicSubject ?? '[missing]'} must omit the ${context.moduleName.split('_').at(-1)}_ family unit prefix`);
    }
    if (fn.publicVerb === SUBJECT_ONLY_PUBLIC_VERB) {
      if (!isRegisteredSubjectOnlyOneShotSubject(fn.publicSubject)) failures.push(`${path}.publicVerb [] is not a registered one-shot subject`);
      if (directResourceBoundary) failures.push(`${path}.publicVerb [] must not expose a direct resource boundary`);
    } else if (!isClosedPublicVerb(fn.publicVerb)) {
      failures.push(`${path}.publicVerb ${fn.publicVerb ?? '[missing]'} is not in the closed registry`);
    }
    const expectedSymbol = expectedPublicCSymbol(fn.publicSubject, fn.publicVerb, {
      moduleName: context.moduleName,
      directResourceBoundary,
    });
    if (fn.cAbi?.cName !== expectedSymbol) failures.push(`${path}.cSymbol must equal ${expectedSymbol}`);
    registerGeneratedCSymbol(fn.cAbi?.cName, `${path}.cSymbol`, seen, failures);
  }
}

function findLocalResourceLifecycleDestroy(types, functionName) {
  return Object.entries(types).find(([, definition]) => (
    definition?.kind === 'resource' && definition.lifecycle?.destroy === functionName
  )) ?? null;
}

export function createGeneratedCSymbolRegistry() {
  return new Map();
}

function typeRefUsesSet(typeRef) {
  if (!typeRef || typeof typeRef !== 'object') return false;
  if (typeRef.type === 'set') return true;
  return typeRefUsesSet(typeRef.items) || typeRefUsesSet(typeRef.item) || typeRefUsesSet(typeRef.value);
}

function hasDirectResourceBoundary(fn, types) {
  return isDirectResourceType(fn?.returns, types)
    || (fn?.params ?? []).some((param) => isDirectResourceType(param?.type, types));
}

function isDirectResourceType(typeRef, types) {
  return typeof typeRef?.type === 'string' && types[typeRef.type]?.kind === 'resource';
}

function registerGeneratedCSymbol(symbol, origin, seen, failures) {
  if (typeof symbol !== 'string' || !/^ofsn_[a-z][a-z0-9_]*$/.test(symbol)) {
    failures.push(`${origin} must be a valid ofsn_<subject>[_<verb>] symbol`);
    return;
  }
  const previous = seen.get(symbol);
  if (previous) {
    failures.push(`${origin} ${symbol} duplicates ${previous}`);
    return;
  }
  seen.set(symbol, origin);
}
