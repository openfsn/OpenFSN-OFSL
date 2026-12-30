import { resolveModuleIdlPath, resolveModuleSdkSurface, resolveModuleSdkTargetIds } from '../../../scripts/generator/load-sdk-targets.mjs';
import { loadIdl } from '../../../scripts/generator/lib/load-idl.mjs';
import { buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';

// WHY：合成 fixture 只构造 active TS/C++ 与 always-emit 契约，防止旧 SDK target 被测试向量复活。
export const SYNTHETIC_FIXTURE_LANES = Object.freeze([
  ['adapter-c-abi', (failures) => buildSyntheticBinaryContext(failures)],
  ['core-anchor-glue', (failures) => buildV2SyntheticContext(failures)],
  ['active-ts-sdk', (failures) => buildSyntheticBinaryContext(failures)],
  ['active-cpp-sdk', (failures) => buildSyntheticBinaryContext(failures)],
  ['int64-carrier', (failures) => buildSyntheticBinaryContext(failures, { name: 'get', returnType: 'int64' })],
  ['uint64-carrier', (failures) => buildSyntheticBinaryContext(failures, { name: 'get', returnType: 'uint64' })],
  ['json-carrier', (failures) => buildSyntheticBinaryContext(failures, { name: 'format', returnType: 'Summary' })],
  ['string-carrier', (failures) => buildSyntheticBinaryContext(failures, { name: 'get', returnType: 'string' })],
]);

export function buildSyntheticBinaryContext(failures, { name = 'compare', returnType = 'bool' } = {}) {
  const idl = loadIdl(resolveModuleIdlPath('crypto_primitives', failures), failures);
  const synthetic = structuredClone(idl);
  synthetic.types = {};
  const compareSurface = synthetic.services.CryptoPrimitives.functions.constantTimeEqual;
  if (returnType === 'Summary') {
    synthetic.types.Summary = { kind: 'struct', fields: [{ name: 'label', type: { type: 'string' } }] };
  }
  synthetic.services.CryptoPrimitives.functions = {
    [name]: {
      params: [{ name: 'left', type: { ownership: 'borrow', type: 'bytes' } }, { name: 'right', type: { ownership: 'borrow', type: 'bytes' } }],
      returns: { type: returnType }, errors: [], attributes: {},
      publicOwner: compareSurface.publicOwner,
      publicSubject: compareSurface.publicSubject,
      publicVerb: compareSurface.publicVerb,
      publicMethod: name,
      cSymbol: compareSurface.cSymbol,
    },
  };
  return buildCurrentCryptoSyntheticContext(synthetic, failures);
}

export function buildSyntheticCompareContext(failures) {
  return buildSyntheticBinaryContext(failures);
}

export function buildV2SyntheticContext(failures, { name = 'compare', returnType = 'bool' } = {}) {
  const idl = loadIdl(resolveModuleIdlPath('crypto_primitives', failures), failures);
  const synthetic = structuredClone(idl);
  synthetic.types = {};
  synthetic.services.CryptoPrimitives.functions = {
    [name]: {
      params: [{ name: 'left', type: { ownership: 'borrow', type: 'bytes' } }, { name: 'right', type: { ownership: 'borrow', type: 'bytes' } }],
      returns: { type: returnType }, errors: [], attributes: {},
    },
  };
  return buildV2CryptoSyntheticContext(synthetic, failures);
}

export function buildV2CryptoSyntheticContext(idl, failures) {
  normalizeSyntheticV2PublicMetadata(idl);
  return buildEmitContext({
    idl, requestedModuleName: 'crypto_primitives', sdkSurface: resolveModuleSdkSurface('crypto_primitives', failures),
    sdkTargetIds: resolveModuleSdkTargetIds('crypto_primitives', failures), deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
}

export function buildCurrentCryptoSyntheticContext(idl, failures) {
  normalizeSyntheticV2PublicMetadata(idl);
  return buildEmitContext({
    idl, requestedModuleName: 'crypto_primitives',
    sdkSurface: resolveModuleSdkSurface('crypto_primitives', failures),
    sdkTargetIds: resolveModuleSdkTargetIds('crypto_primitives', failures), deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
}

function normalizeSyntheticV2PublicMetadata(idl) {
  const lifecycleNames = new Map();
  for (const [typeName, type] of Object.entries(idl.types ?? {})) {
    if (type.kind !== 'resource') continue;
    type.action ??= 'move'; type.exposure ??= 'value_type'; type.publicOwner ??= `crypto_primitives.${typeName}`;
    type.resourceCapability ??= 'linearized'; type.threadSafe ??= false;
    if (type.lifecycle?.create) lifecycleNames.set(type.lifecycle.create, { typeName, verb: 'create' });
    if (type.lifecycle?.destroy) lifecycleNames.set(type.lifecycle.destroy, { typeName, verb: 'destroy' });
  }
  for (const [typeName, type] of Object.entries(idl.types ?? {})) {
    if (type.kind === 'resource') continue;
    type.action ??= 'move'; type.exposure ??= 'value_type'; type.publicOwner ??= `crypto_primitives.${typeName}`;
  }
  const service = Object.values(idl.services ?? {})[0] ?? { functions: {} };
  for (const [name, fn] of Object.entries(service.functions ?? {})) {
    fn.attributes = { async: false, requires: { all: [] }, authorizationRoute: 'legacy_literal', thread_safe: false, ...(fn.attributes ?? {}) };
    if (fn.action === 'delete' || fn.exposure === 'internal') continue;
    fn.action ??= 'move'; fn.exposure ??= 'portable_api';
    const lifecycle = lifecycleNames.get(name);
    fn.publicOwner ??= lifecycle ? `crypto_primitives.${lifecycle.typeName}` : 'crypto_primitives.CryptoPrimitives';
    fn.publicMethod ??= name;
    fn.publicSubject ??= lifecycle ? `crypto_${toSnakeCase(lifecycle.typeName)}` : 'crypto';
    fn.publicVerb ??= lifecycle?.verb ?? toSnakeCase(name);
    fn.cSymbol ??= lifecycle ? `ofsn_crypto_${toSnakeCase(lifecycle.typeName)}_${lifecycle.verb}` : `ofsn_crypto_${toSnakeCase(name)}`;
    fn.generatedCoreAnchor ??= `ofsl::crypto_primitives::generatedCoreAnchor${name[0].toUpperCase()}${name.slice(1)}`;
  }
}

function toSnakeCase(value) {
  return String(value).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}
