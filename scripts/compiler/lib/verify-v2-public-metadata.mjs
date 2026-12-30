// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics
// v2 公开表面元数据与 Foundation 全局符号 VerifyIR 校验模块：从 verify-ir.mjs 拆分以控制单文件体积。
import {
  expectedPublicCSymbol,
  isCanonicalDirectResourcePublicSubject,
  isCanonicalResourceLifecycleDestroyCSymbol,
  isClosedPublicVerb,
  isRegisteredSubjectOnlyOneShotSubject,
  PUBLIC_OWNER_PATTERN,
  PUBLIC_SUBJECT_PATTERN,
  resolveFamilyUnitCSymbolNamespace,
  SUBJECT_ONLY_PUBLIC_VERB,
} from './v2-public-surface-registry.mjs';
import { isRegisteredFoundationGlobalSymbolName } from './foundation-symbol-catalog.mjs';
import { resolveModuleBinaryUnit } from '../../generator/load-sdk-targets.mjs';

const V2_EXPOSURES = new Set(['value_type', 'portable_api', 'native_runtime_abi', 'bridge', 'internal']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function addFailure(failures, ruleId, message) {
  failures.push(`[${ruleId}] ${message}`);
}

export function directResourceName(typeRef, catalog) {
  const typeName = typeRef?.type;
  return catalog.get(typeName)?.kind === 'resource' ? typeName : null;
}

export function validateV2PublicMetadata(ir, catalog, failures, typeProfile, verificationContext) {
  if (typeProfile.name !== 'v2') return;
  const cSymbols = verificationContext?.cSymbols instanceof Map
    ? verificationContext.cSymbols
    : new Map();
  registerFoundationSymbols(ir, catalog, cSymbols, failures);
  validateV2NamedTypeMetadata(catalog, failures);
  const publicMethodsByOwner = new Map();
  for (const [serviceName, service] of Object.entries(ir?.services ?? {})) {
    for (const [functionName, fn] of Object.entries(service?.functions ?? {})) {
      const path = `services.${serviceName}.functions.${functionName}`;
      validatePublicFunctionMetadata(fn, path, cSymbols, failures, `${ir.module}.${serviceName}.${functionName}`, catalog, {
        moduleName: ir.module,
        lifecycleDestroy: findLocalResourceLifecycleDestroy(catalog, functionName),
      });
      if (fn?.action !== 'delete' && typeof fn?.publicOwner === 'string') {
        for (const method of [fn.publicMethod, fn.asyncPublicMethod]) {
          if (typeof method !== 'string' || !/^[a-z][A-Za-z0-9]{0,127}$/.test(method)) continue;
          const ownerMethod = `${fn.publicOwner}.${method}`;
          const previous = publicMethodsByOwner.get(ownerMethod);
          if (previous) {
            addFailure(failures, 'VIR-023', `${path}.publicMethod projection ${ownerMethod} duplicates ${previous}`);
          } else {
            publicMethodsByOwner.set(ownerMethod, path);
          }
        }
      }
      validateGeneratedCoreAnchor(fn, path, ir.module, failures);
    }
  }
}

function validateGeneratedCoreAnchor(fn, path, moduleName, failures) {
  if (!Object.hasOwn(fn ?? {}, 'generatedCoreAnchor')) return;
  const anchor = fn.generatedCoreAnchor;
  if (typeof anchor !== 'string' || !/^ofsl::[a-z][a-z0-9_]{0,63}::[a-z][A-Za-z0-9]{0,127}$/.test(anchor)) {
    addFailure(failures, 'VIR-023', `${path}.generatedCoreAnchor must be an explicit OFSL Core-facing anchor`);
  } else if (!anchor.startsWith(`ofsl::${moduleName}::`)) {
    addFailure(failures, 'VIR-023', `${path}.generatedCoreAnchor must remain in ofsl::${moduleName}`);
  }
}

function registerFoundationSymbols(ir, catalog, cSymbols, failures) {
  for (const symbol of ir?.contract?.globalSymbols ?? []) {
    const path = `contract.globalSymbols.${symbol?.name ?? '[unknown]'}.v2`;
    if (!isRegisteredFoundationGlobalSymbolName(symbol?.name)) {
      addFailure(failures, 'VIR-023', `${path} is not an accepted foundation global symbol`);
      continue;
    }
    const metadata = symbol?.v2;
    validateFoundationOutParams(symbol, path, failures);
    if (!isPlainObject(metadata)) {
      addFailure(failures, 'VIR-023', `${path} must declare the v2 public surface`);
      continue;
    }
    if (!['add', 'move', 'rename', 'keep'].includes(metadata.action)) {
      addFailure(failures, 'VIR-023', `${path}.action must be an accepted migration action`);
    }
    if (!V2_EXPOSURES.has(metadata.exposure)) {
      addFailure(failures, 'VIR-023', `${path}.exposure must be a declared v2 exposure`);
    }
    if (!PUBLIC_OWNER_PATTERN.test(metadata.publicOwner ?? '')) {
      addFailure(failures, 'VIR-023', `${path}.publicOwner must be a logical owner path`);
    }
    const isPortable = metadata.exposure === 'portable_api' || metadata.exposure === 'bridge';
    if (!isPortable) {
      if (metadata.publicSubject !== null || metadata.publicVerb !== null || metadata.cSymbol !== null) {
        addFailure(failures, 'VIR-023', `${path} non-portable metadata must not declare a public C surface`);
      }
      continue;
    }
    validatePublicFunctionMetadata(metadata, path, cSymbols, failures, `foundation.${symbol?.name}`, catalog, { requirePublicMethod: true });
  }
}

function validateFoundationOutParams(symbol, path, failures) {
  let foundOut = false;
  for (const param of symbol.params ?? []) {
    const paramPath = `${path}.params.${param.name}`;
    if (Object.hasOwn(param, 'direction') && param.direction !== 'out') {
      addFailure(failures, 'VIR-004', `${paramPath}.direction 出现时必须为 out`);
    }
    if (param.direction === 'out') {
      foundOut = true;
      if (!['version', 'capability', 'status', 'int32', 'uint32', 'uint64'].includes(param.type)
          || param.ownership !== 'borrow' || symbol.result?.type !== 'status') {
        addFailure(failures, 'VIR-004', `${paramPath}: out 参数必须是 status 函数的借用标量`);
      }
    } else if (foundOut) {
      addFailure(failures, 'VIR-004', `${paramPath}: out 参数必须连续位于末尾`);
    } else if (param.ownership === 'borrow' && param.type !== 'pointer') {
      addFailure(failures, 'VIR-004', `${paramPath}: 借用标量 out 参数必须显式声明 direction`);
    }
  }
}

function validateV2NamedTypeMetadata(catalog, failures) {
  for (const [typeName, typeDef] of catalog.entries()) {
    const path = `types.${typeName}`;
    if (!['add', 'move'].includes(typeDef.action)) {
      addFailure(failures, 'VIR-023', `${path}.action must be add or move`);
    }
    if (!V2_EXPOSURES.has(typeDef.exposure)) {
      addFailure(failures, 'VIR-023', `${path}.exposure must be a declared v2 exposure`);
    }
    if (!PUBLIC_OWNER_PATTERN.test(typeDef.publicOwner ?? '')) {
      addFailure(failures, 'VIR-023', `${path}.publicOwner must be a logical owner path`);
    }
    if (typeDef.kind === 'resource') {
      if (typeDef.resourceCapability !== 'linearized') {
        addFailure(failures, 'VIR-023', `${path}.resourceCapability must be linearized`);
      }
      if (typeof typeDef.threadSafe !== 'boolean') {
        addFailure(failures, 'VIR-023', `${path}.threadSafe must be boolean`);
      }
    } else if (Object.hasOwn(typeDef, 'resourceCapability') || Object.hasOwn(typeDef, 'threadSafe')) {
      addFailure(failures, 'VIR-023', `${path} only resource types may declare resource capability or thread safety`);
    }
  }
}

function validatePublicFunctionMetadata(fn, path, cSymbols, failures, origin, catalog, {
  requirePublicMethod = true,
  moduleName = null,
  lifecycleDestroy = null,
} = {}) {
  if (fn?.action === 'delete') {
    if ([fn.publicOwner, fn.publicSubject, fn.publicVerb, fn.cSymbol, fn.publicMethod, fn.asyncPublicMethod].some((value) => value !== null && value !== undefined)) {
      addFailure(failures, 'VIR-023', `${path} deleted surface must not retain public owner, subject, verb, C symbol or public method`);
    }
    return;
  }
  if (!['add', 'move'].includes(fn?.action)) {
    addFailure(failures, 'VIR-023', `${path}.action must be add, move or delete`);
  }
  if (!V2_EXPOSURES.has(fn?.exposure)) {
    addFailure(failures, 'VIR-023', `${path}.exposure must be a declared v2 exposure`);
  }
  if (!PUBLIC_OWNER_PATTERN.test(fn?.publicOwner ?? '')) {
    addFailure(failures, 'VIR-023', `${path}.publicOwner must be a logical owner path`);
  }
  if (requirePublicMethod && (typeof fn?.publicMethod !== 'string' || !/^[a-z][A-Za-z0-9]{0,127}$/.test(fn.publicMethod))) {
    addFailure(failures, 'VIR-023', `${path}.publicMethod must be lowerCamel`);
  }
  if (Object.hasOwn(fn ?? {}, 'asyncPublicMethod')) {
    if (typeof fn.asyncPublicMethod !== 'string' || !/^[a-z][A-Za-z0-9]{0,127}$/.test(fn.asyncPublicMethod)) {
      addFailure(failures, 'VIR-023', `${path}.asyncPublicMethod must be lowerCamel`);
    }
    if (fn.asyncPublicMethod === fn.publicMethod) {
      addFailure(failures, 'VIR-023', `${path}.asyncPublicMethod must differ from publicMethod`);
    }
    if (fn.attributes?.async !== true || fn.attributes?.deferred !== true) {
      addFailure(failures, 'VIR-023', `${path}.asyncPublicMethod requires async=true and deferred=true`);
    }
  }
  const familyUnit = resolveFamilyUnitCSymbolNamespace(moduleName);
  if (lifecycleDestroy && familyUnit) {
    if (fn?.publicSubject !== null || fn?.publicVerb !== null) {
      addFailure(failures, 'VIR-023', `${path} local resource lifecycle destroy publicSubject/publicVerb must be null`);
    }
    if (fn?.publicMethod !== 'dispose') {
      addFailure(failures, 'VIR-023', `${path} local resource lifecycle destroy publicMethod must be dispose`);
    }
    if (!isCanonicalResourceLifecycleDestroyCSymbol(fn?.cSymbol, moduleName)) {
      addFailure(failures, 'VIR-023', `${path} local resource lifecycle destroy cSymbol must use ofsn_${familyUnit}_<resource>_destroy (or ofsn_${familyUnit}_destroy when the resource subject equals ${familyUnit})`);
      return;
    }
    registerCSymbol(fn.cSymbol, origin, cSymbols, failures, `${path}.cSymbol`);
    return;
  }
  if (!PUBLIC_SUBJECT_PATTERN.test(fn?.publicSubject ?? '')) {
    addFailure(failures, 'VIR-023', `${path}.publicSubject must exist`);
  }
  const directResourceBoundary = hasAnyDirectResourceBoundary(fn, catalog);
  if (directResourceBoundary && !isCanonicalDirectResourcePublicSubject(fn?.publicSubject, moduleName)) {
    addFailure(failures, 'VIR-023', `${path}.publicSubject ${fn?.publicSubject ?? '[missing]'} must omit the ${moduleName.split('_').at(-1)}_ family unit prefix`);
  }
  if (fn?.publicVerb === SUBJECT_ONLY_PUBLIC_VERB) {
    if (!isRegisteredSubjectOnlyOneShotSubject(fn?.publicSubject)) {
      addFailure(failures, 'VIR-023', `${path}.publicVerb [] is only allowed for a registered one-shot subject`);
    }
    if (directResourceBoundary) {
      addFailure(failures, 'VIR-023', `${path}.publicVerb [] must not expose a direct resource boundary`);
    }
  } else if (!isClosedPublicVerb(fn?.publicVerb)) {
    addFailure(failures, 'VIR-023', `${path}.publicVerb ${fn?.publicVerb ?? '[missing]'} is not in the closed registry`);
  }

  const expected = typeof fn?.publicSubject === 'string' && typeof fn?.publicVerb === 'string'
    ? expectedPublicCSymbol(fn.publicSubject, fn.publicVerb, { moduleName, directResourceBoundary })
    : null;
  if (fn?.cSymbol !== expected) {
    addFailure(failures, 'VIR-023', `${path}.cSymbol must equal ${expected ?? 'ofsn_<subject>_<verb>'}`);
    return;
  }
  registerCSymbol(fn.cSymbol, origin, cSymbols, failures, `${path}.cSymbol`);
}

function findLocalResourceLifecycleDestroy(catalog, functionName) {
  for (const [resourceName, definition] of catalog.entries()) {
    if (definition?.kind === 'resource' && definition.lifecycle?.destroy === functionName) {
      return { resourceName, definition };
    }
  }
  return null;
}

function hasAnyDirectResourceBoundary(fn, catalog) {
  return Boolean(directResourceName(fn?.returns, catalog)
    || (fn?.params ?? []).some((param) => directResourceName(param?.type, catalog)));
}

function registerCSymbol(symbol, origin, cSymbols, failures, path) {
  if (!/^ofsn_[a-z][a-z0-9_]*$/.test(symbol ?? '')) return;
  const previous = cSymbols.get(symbol);
  if (previous && previous !== origin) {
    addFailure(failures, 'VIR-023', `${path} ${symbol} duplicates ${previous}`);
    return;
  }
  cSymbols.set(symbol, origin);
}

export function validateBinaryUnitHandleBoundary(ir, catalog, failures, verificationContext) {
  const moduleName = ir?.module;
  if (typeof moduleName !== 'string' || moduleName.length === 0) return;
  const registryOptions = verificationContext?.modulesRegistry ? { registry: verificationContext.modulesRegistry } : {};
  const binaryUnit = resolveModuleBinaryUnit(moduleName, registryOptions);
  if (typeof verificationContext?.validateBinaryUnitHandleBoundary === 'function') {
    verificationContext.validateBinaryUnitHandleBoundary({
      ir,
      catalog,
      failures,
      addFailure,
      binaryUnit,
    });
  }
  for (const [typeName, typeDef] of catalog.entries()) {
    if (typeDef?.kind !== 'resource') continue;
    const originUnit = typeDef._originUnit;
    if (typeof originUnit === 'string' && originUnit.length > 0 && originUnit !== moduleName) {
      const originBinaryUnit = resolveModuleBinaryUnit(originUnit, registryOptions);
      if (originBinaryUnit !== binaryUnit) {
        addFailure(
          failures,
          'VIR-008',
          `types.${typeName}: resource handle cannot cross binaryUnit boundary (${originBinaryUnit} -> ${binaryUnit})`,
        );
      }
    }
  }
}
