import ts from 'typescript';
import { readResourceTransportMetadata } from './resource-companion.mjs';
import { parseTags } from './common.mjs';
import { readMetadata } from './read-metadata.mjs';
import { readAuthorizationMetadata, readPermissionDefinitions } from './permission-metadata.mjs';
import {
  isRegisteredFoundationCapability,
  isRegisteredFoundationGlobalSymbolName,
} from './foundation-symbol-catalog.mjs';
import { isPrimitiveTypeName } from './type-registry.mjs';
import { readJson } from '../../lib/ofsl-contract-utils.mjs';
import { getClassDocText, parseTargetSupportTags } from './target-support-tag.mjs';
import {
  getNodeDocText,
  normalizeTypeToken,
  parseBooleanTag,
  parseNamedTypes,
  parseParams,
  parsePublicMetadataTags,
} from './parse-named-types.mjs';
import { resolveTypeImports } from './resolve-type-imports.mjs';
export { getClassDocText };
const MODULE_REGISTRY = readJson('ofsl/registry/modules.json');

// 从 TypeScript AST 抽象为 semantic model：错误码、方法签名、权限 / 异常声明。语义未做类型归一，留给 resolveTypes。
export function buildSemanticModel(parsedSource, failures) {
  const { sourceText, sourcePath, sourceFile } = parsedSource;
  const metadata = readMetadata(sourcePath, parsedSource.tags, failures);
  const {
    module,
    namespace,
    since,
    contractKind,
    canonicalServiceName,
    generatedCoreAnchorNamespace,
  } = metadata;
  const abstractClassDecls = parsedSource.classDeclarations?.abstract ?? [];
  const defaultAbstractClassDecls = parsedSource.classDeclarations?.defaultAbstract ?? [];

  const serviceName = defaultAbstractClassDecls[0]?.name?.text ?? canonicalServiceName;
  if (defaultAbstractClassDecls.length !== 1) {
    failures.push(`${sourcePath}: expected exactly one export default abstract class`);
  }
  if (abstractClassDecls.length !== 1) {
    failures.push(`${sourcePath}: expected exactly one abstract class declaration`);
  }
  if (serviceName !== canonicalServiceName) {
    failures.push(`${sourcePath}: service class must be ${canonicalServiceName}`);
  }

  const errorNames = parsedSource.tags.get('ofsl.error')?.map((value) => parseErrorTag(value, sourcePath, failures)) ?? [];
  const serviceDocText = getClassDocText(defaultAbstractClassDecls[0], sourceFile);
  const serviceTags = parseTags(serviceDocText);
  const serviceTargetSupport = parseTargetSupportTags(
    serviceTags.get('ofsl.target_support') ?? [],
    sourcePath,
    serviceName,
    failures,
  );
  const localTypes = parseNamedTypes(sourceFile, defaultAbstractClassDecls[0], sourcePath, failures);
  const { mergedTypes: types, importedFiles } = resolveTypeImports({
    sourceFile,
    sourcePath,
    sourceAbs: parsedSource.sourceAbs,
    localTypes,
    failures,
  });
  const functions = parseMethods(sourceFile ?? sourceText, defaultAbstractClassDecls[0], module, errorNames, sourcePath, failures, {
    allowEmpty: contractKind === 'foundation',
    generatedCoreAnchorNamespace,
    serviceTargetSupport,
  });
  normalizeResourceLifecycleDestroyMetadata(types, functions);
  const globalSymbols = contractKind === 'foundation'
    ? parseFoundationSymbols(parsedSource.tags.get('ofsl.foundation.symbol') ?? [], sourcePath, failures)
    : [];
  const capabilities = contractKind === 'foundation'
    ? parseFoundationCapabilities(parsedSource.tags.get('ofsl.foundation.capability') ?? [], sourcePath, failures)
    : [];
  const globalErrors = contractKind === 'foundation'
    ? parseFoundationGlobalErrors(parsedSource.tags.get('ofsl.foundation.error') ?? [], sourcePath, failures)
    : [];

  return {
    module,
    namespace,
    since,
    serviceName,
    ...(serviceTargetSupport !== undefined ? { serviceTargetSupport } : {}),
    ...(importedFiles.length > 0 ? { _importedTypeFiles: importedFiles } : {}),
    permissionDefinitions: readPermissionDefinitions(parsedSource, sourcePath, failures),
    contract: contractKind === 'foundation' ? { kind: contractKind, globalSymbols, capabilities, globalErrors } : { kind: contractKind },
    types,
    errors: errorNames,
    functions,
  };
}

function parseErrorTag(value, sourcePath, failures) {
  const match = /^([A-Z][A-Z0-9_]{0,63})\s+([1-9][0-9]*)$/.exec(value);
  if (!match) {
    failures.push(`${sourcePath}: @ofsl.error must be NAME positiveInteger`);
    return { name: 'INVALID_ERROR_TAG', value: 1 };
  }
  return { name: match[1], value: Number(match[2]) };
}

function parseMethods(sourceFileOrText, serviceClass, module, errorNames, sourcePath, failures, options = {}) {
  if (!serviceClass) {
    return [];
  }

  const sourceFile = ts.isSourceFile(sourceFileOrText)
    ? sourceFileOrText
    : undefined;
  const functions = [];

  for (const member of serviceClass.members) {
    if (!ts.isMethodDeclaration(member)) {
      continue;
    }

    if (!hasAbstractModifier(member)) {
      failures.push(`${sourcePath}: ${getMemberName(member)} must be declared abstract`);
      continue;
    }

    if (!member.name || !ts.isIdentifier(member.name)) {
      failures.push(`${sourcePath}: unsupported method name`);
      continue;
    }

    const rawDoc = getMethodDocText(member, sourceFileOrText);
    const tags = parseTags(rawDoc);
    const requires = parseRequiresTags(tags.get('ofsl.requires') ?? [], sourcePath, member.name.text, failures);
    const authorization = readAuthorizationMetadata(tags, sourcePath, member.name.text, failures);
    const transport = readResourceTransportMetadata(tags, sourcePath, member.name.text, failures);
    const methodTargetSupport = parseTargetSupportTags(
      tags.get('ofsl.target_support') ?? [],
      sourcePath,
      member.name.text,
      failures,
    );
    const targetSupport = methodTargetSupport ?? options.serviceTargetSupport;
    const errors = (tags.get('ofsl.throws') ?? []).flatMap((value) => value.split(/\s*,\s*/)).filter(Boolean);
    const emptyOutput = tags.has('ofsl.empty_output');
    const async = parseBooleanTag(tags.get('ofsl.async') ?? [], 'ofsl.async', sourcePath, member.name.text, failures);
    const deferred = parseBooleanTag(tags.get('ofsl.deferred') ?? [], 'ofsl.deferred', sourcePath, member.name.text, failures);
    const captureEntryTime = parseBooleanTag(tags.get('ofsl.capture_entry_time') ?? [], 'ofsl.capture_entry_time', sourcePath, member.name.text, failures);
    const canonicalInputMaxBytes = parsePositiveIntegerTag(
      tags.get('ofsl.canonical_input_max_bytes') ?? [],
      'ofsl.canonical_input_max_bytes',
      sourcePath,
      member.name.text,
      failures,
    );
    const asyncPayloadMaxBytes = parsePositiveIntegerTag(
      tags.get('ofsl.async_payload_max_bytes') ?? [],
      'ofsl.async_payload_max_bytes',
      sourcePath,
      member.name.text,
      failures,
    );
    if (deferred === true && async !== true) {
      failures.push(`${sourcePath}: ${member.name.text} @ofsl.deferred true requires @ofsl.async true`);
    }
    const threadSafeValues = tags.get('ofsl.thread_safe') ?? [];
    const threadSafe = parseBooleanTag(threadSafeValues, 'ofsl.thread_safe', sourcePath, member.name.text, failures);
    const ownershipByParam = parseOwnershipTags(tags.get('ofsl.ownership') ?? [], sourcePath, member.name.text, failures);
    const holds = parseHoldsTags(tags.get('ofsl.holds') ?? []);
    const resourceResult = parseResourceResultTag(tags.get('ofsl.resource_result') ?? [], sourcePath, member.name.text, failures);
    const publicMetadata = parsePublicMetadataTags(tags, sourcePath, member.name.text, failures);
    const name = member.name.text;
    const declaredAnchor = options.generatedCoreAnchorNamespace
      ? `${options.generatedCoreAnchorNamespace}::${name}`
      : null;
    if (declaredAnchor !== null && publicMetadata.generatedCoreAnchor !== undefined
        && publicMetadata.generatedCoreAnchor !== declaredAnchor) {
      failures.push(`${sourcePath}: ${name} @ofsl.generated_core_anchor must match file namespace declaration`);
    }
    if (declaredAnchor !== null) {
      publicMetadata.generatedCoreAnchor = declaredAnchor;
    }
    const params = parseParams(member.parameters, sourceFile, sourcePath, name, failures);
    const returns = normalizeTypeToken(
      member.type ? (sourceFile ? member.type.getText(sourceFile) : 'void') : 'void',
    );
    validateMethodMetadataParams(params, ownershipByParam, holds, sourcePath, name, failures);
    const outParams = parseOutParams(
      tags.get('ofsl.out') ?? [],
      params,
      returns,
      ownershipByParam,
      holds,
      sourcePath,
      name,
      failures,
    );

    for (const error of errors) {
      if (!errorNames.map((entry) => entry.name).includes(error)) {
        failures.push(`${sourcePath}: ${name} references unknown @ofsl.throws ${error}`);
      }
    }
    const permissionPolicy = getPermissionPolicy(module, name, publicMetadata.publicVerb);
    if (requires.some((permission) => !isPermissionAllowed(permission, permissionPolicy))) {
      failures.push(`${sourcePath}: ${name} @ofsl.requires entries must use ${describePermissionPolicy(permissionPolicy)}`);
    }

    functions.push({
      name,
      params: params.map((param) => ({
        ...param,
        ...(ownershipByParam.has(param.name) ? { ownership: ownershipByParam.get(param.name) } : {}),
        ...(outParams.has(param.name) ? { direction: 'out' } : {}),
      })),
      returns,
      errors,
      holds: Array.from(holds).sort(),
      ...(resourceResult ? { resource_result: resourceResult } : {}),
      ...(transport.resourceCompanion ? { resourceCompanion: transport.resourceCompanion } : {}),
      ...publicMetadata,
      attributes: {
        async: async ?? false,
        ...(deferred !== undefined ? { deferred } : {}),
        ...(captureEntryTime !== undefined ? { capture_entry_time: captureEntryTime } : {}),
        ...(canonicalInputMaxBytes !== undefined ? { canonical_input_max_bytes: canonicalInputMaxBytes } : {}),
        ...(asyncPayloadMaxBytes !== undefined ? { async_payload_max_bytes: asyncPayloadMaxBytes } : {}),
        requires,
        ...authorization,
        ...transport.attributes,
        ...(threadSafe !== undefined ? { thread_safe: threadSafe } : {}),
        ...(emptyOutput ? { empty_output: true } : {}),
        ...(targetSupport !== undefined ? { targetSupport: structuredClone(targetSupport) } : {}),
      },
    });
  }

  if (functions.length === 0 && options.allowEmpty !== true) {
    failures.push(`${sourcePath}: expected at least one abstract method`);
  }
  return functions;
}

function normalizeResourceLifecycleDestroyMetadata(types, functions) {
  const byName = new Map(functions.map((fn) => [fn.name, fn]));
  for (const type of types) {
    if (type?.kind !== 'resource') continue;
    const destroy = byName.get(type.lifecycle?.destroy);
    if (!destroy) continue;
    if (!Object.hasOwn(destroy, 'publicSubject')) destroy.publicSubject = null;
    if (!Object.hasOwn(destroy, 'publicVerb')) destroy.publicVerb = null;
  }
}

function parseRequiresTags(values, sourcePath, fnName, failures) {
  if (values.length === 0) return [];
  if (values.length === 1 && values[0].trim() === '[]') return [];
  if (values.some((value) => value.includes('[]'))) {
    failures.push(`${sourcePath}: ${fnName} @ofsl.requires [] must be the only value when declared`);
    return [];
  }
  return values.flatMap((value) => value.split(/\s*,\s*/)).filter(Boolean);
}

function parsePositiveIntegerTag(values, tagName, sourcePath, fnName, failures) {
  if (values.length === 0) return undefined;
  const value = Number(values[0]);
  if (values.length !== 1 || !/^[1-9][0-9]*$/.test(values[0]) || !Number.isSafeInteger(value)) {
    failures.push(`${sourcePath}: ${fnName} @${tagName} must be exactly one safe positive integer`);
    return undefined;
  }
  return value;
}

function parseResourceResultTag(values, sourcePath, fnName, failures) {
  if (values.length === 0) return undefined;
  if (values.length !== 1) {
    failures.push(`${sourcePath}: ${fnName} must declare exactly one @ofsl.resource_result tag`);
  }
  const tokens = String(values[0] ?? '').split(/[,\s]+/).filter(Boolean);
  const relation = tokens.shift();
  if (relation !== 'independent' && relation !== 'dependent') {
    failures.push(`${sourcePath}: ${fnName} @ofsl.resource_result must start with independent or dependent`);
  }
  return {
    relation: relation ?? 'invalid',
    dependencies: tokens,
  };
}

function parseOutParams(values, params, returns, ownershipByParam, holds, sourcePath, fnName, failures) {
  const initialFailureCount = failures.length;
  if (values.length === 0) {
    return new Set();
  }
  if (values.length > 1) {
    failures.push(`${sourcePath}: ${fnName} must declare at most one @ofsl.out tag`);
    return new Set();
  }

  const tokens = values[0].split(/[,\s]+/).filter(Boolean);
  if (tokens.length === 0) {
    failures.push(`${sourcePath}: ${fnName} @ofsl.out must declare at least one parameter`);
    return new Set();
  }
  const names = new Set();
  const paramIndexes = new Map(params.map((param, index) => [param.name, index]));
  const resolvedIndexes = [];
  for (const token of tokens) {
    if (names.has(token)) {
      failures.push(`${sourcePath}: ${fnName} @ofsl.out must not repeat parameter ${token}`);
      continue;
    }
    names.add(token);
    if (!paramIndexes.has(token)) {
      failures.push(`${sourcePath}: ${fnName} @ofsl.out references unknown parameter ${token}`);
      continue;
    }
    resolvedIndexes.push(paramIndexes.get(token));
    if (ownershipByParam.has(token)) {
      failures.push(`${sourcePath}: ${fnName} out parameter ${token} must not declare ownership`);
    }
    if (holds.has(token)) {
      failures.push(`${sourcePath}: ${fnName} out parameter ${token} must not declare holds`);
    }
  }

  if (resolvedIndexes.some((index, position) => position > 0 && index <= resolvedIndexes[position - 1])) {
    failures.push(`${sourcePath}: ${fnName} @ofsl.out must follow parameter declaration order`);
  }
  const expectedTailStart = params.length - resolvedIndexes.length;
  if (resolvedIndexes.some((index, position) => index !== expectedTailStart + position)) {
    failures.push(`${sourcePath}: ${fnName} out parameters must form a contiguous tail`);
  }
  if (failures.length > initialFailureCount) {
    return new Set();
  }
  return new Set(tokens);
}

function parseOwnershipTags(values, sourcePath, fnName, failures) {
  const ownershipByParam = new Map();
  for (const value of values) {
    for (const token of value.split(/[,\s]+/).filter(Boolean)) {
      const match = /^([A-Za-z_][A-Za-z0-9_]*)=(borrow|transfer)$/.exec(token);
      if (!match) {
        failures.push(`${sourcePath}: ${fnName} @ofsl.ownership must be param=borrow|transfer`);
        continue;
      }
      ownershipByParam.set(match[1], match[2]);
    }
  }
  return ownershipByParam;
}

function parseHoldsTags(values) {
  return new Set(values.flatMap((value) => value.split(/[,\s]+/).filter(Boolean)));
}

function validateMethodMetadataParams(params, ownershipByParam, holds, sourcePath, fnName, failures) {
  const paramNames = new Set(params.map((param) => param.name));
  for (const paramName of ownershipByParam.keys()) {
    if (!paramNames.has(paramName)) {
      failures.push(`${sourcePath}: ${fnName} @ofsl.ownership references unknown parameter ${paramName}`);
    }
  }
  for (const paramName of holds) {
    if (!paramNames.has(paramName)) {
      failures.push(`${sourcePath}: ${fnName} @ofsl.holds references unknown parameter ${paramName}`);
    }
  }
}

function parseFoundationSymbols(values, sourcePath, failures) {
  const symbols = [];
  const names = new Set();
  for (const value of values) {
    let symbol;
    try {
      symbol = JSON.parse(value);
    } catch {
      failures.push(`${sourcePath}: @ofsl.foundation.symbol must be valid single-line JSON`);
      continue;
    }
    if (!symbol || typeof symbol !== 'object' || Array.isArray(symbol)) {
      failures.push(`${sourcePath}: @ofsl.foundation.symbol must be a JSON object`);
      continue;
    }
    if (!/^ofsn_[a-z][a-z0-9_]*$/.test(symbol.name ?? '')) {
      failures.push(`${sourcePath}: foundation symbol name must use ofsn_*`);
      continue;
    }
    if (!isRegisteredFoundationGlobalSymbolName(symbol.name)) {
      failures.push(`${sourcePath}: foundation symbol ${symbol.name} is not in the accepted global ABI allowlist`);
      continue;
    }
    if (names.has(symbol.name)) {
      failures.push(`${sourcePath}: duplicate foundation symbol ${symbol.name}`);
      continue;
    }
    names.add(symbol.name);
    symbols.push(symbol);
  }
  if (symbols.length === 0) {
    failures.push(`${sourcePath}: foundation must declare at least one @ofsl.foundation.symbol`);
  }
  return symbols;
}

function parseFoundationCapabilities(values, sourcePath, failures) {
  const capabilities = [];
  const names = new Set();
  const ids = new Set();
  for (const value of values) {
    let capability;
    try {
      capability = JSON.parse(value);
    } catch {
      failures.push(`${sourcePath}: @ofsl.foundation.capability must be valid single-line JSON`);
      continue;
    }
    if (!capability || typeof capability !== 'object' || Array.isArray(capability)) {
      failures.push(`${sourcePath}: @ofsl.foundation.capability must be a JSON object`);
      continue;
    }
    if (!/^[A-Z][A-Z0-9_]*$/.test(capability.name ?? '') || !Number.isInteger(capability.id) || capability.id <= 0 || typeof capability.available !== 'boolean') {
      failures.push(`${sourcePath}: foundation capability requires uppercase name, positive integer id and boolean available`);
      continue;
    }
    if (!isRegisteredFoundationCapability(capability)) {
      failures.push(`${sourcePath}: foundation capability must match the accepted Foundation catalog exactly`);
      continue;
    }
    if (names.has(capability.name) || ids.has(capability.id)) {
      failures.push(`${sourcePath}: duplicate foundation capability name or id`);
      continue;
    }
    names.add(capability.name);
    ids.add(capability.id);
    capabilities.push(capability);
  }
  if (capabilities.length === 0) failures.push(`${sourcePath}: foundation must declare capabilities`);
  return capabilities;
}

function parseFoundationGlobalErrors(values, sourcePath, failures) {
  const errors = [];
  const names = new Set();
  const codes = new Set();
  for (const value of values) {
    let error;
    try { error = JSON.parse(value); } catch { failures.push(`${sourcePath}: @ofsl.foundation.error must be valid single-line JSON`); continue; }
    if (!error || !/^OFSN_(?:OK|ERR_[A-Z0-9_]+)$/.test(error.name ?? '') || !Number.isInteger(error.code) || typeof error.message !== 'string' || /[\r\n]/.test(error.message)) {
      failures.push(`${sourcePath}: foundation error requires OFSN_* name, integer code and single-line message`);
      continue;
    }
    if (names.has(error.name) || codes.has(error.code)) { failures.push(`${sourcePath}: duplicate foundation error name or code`); continue; }
    names.add(error.name); codes.add(error.code); errors.push(error);
  }
  if (errors.length === 0) failures.push(`${sourcePath}: foundation must declare global errors`);
  return errors;
}

function hasAbstractModifier(node) {
  return node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AbstractKeyword) === true;
}

function getMethodDocText(node, sourceFileOrText) {
  return getNodeDocText(node, sourceFileOrText);
}

function getMemberName(node) {
  return ts.isIdentifier(node.name) ? node.name.text : '[method]';
}

const FILESYSTEM_DOMAIN_UNITS = new Set([
  'filesystem_io',
  'filesystem_meta',
  'filesystem_watch',
  'filesystem_lock',
  'filesystem_acl',
]);

const HARDWARE_DOMAIN_UNITS = new Set([
  'hardware',
  'hardware_attestation',
  'hardware_peripherals',
]);

const APP_DOMAIN_UNITS = new Set([
  'app_lifecycle',
  'app_connectivity',
  'app_permissions',
  'app_deeplink',
]);

const SECRET_DOMAIN_UNITS = new Set([
  'device_biometrics',
  'hardware_keystore',
]);

export function getPermissionPolicy(module, functionName, publicVerb) {
  if (FILESYSTEM_DOMAIN_UNITS.has(module)) {
    return { kind: 'prefix', values: ['filesystem'] };
  }
  if (HARDWARE_DOMAIN_UNITS.has(module)) {
    return { kind: 'prefix', values: ['hardware'] };
  }
  if (APP_DOMAIN_UNITS.has(module)) {
    return { kind: 'prefix', values: ['app'] };
  }
  if (SECRET_DOMAIN_UNITS.has(module)) {
    return { kind: 'prefix', values: ['secret'] };
  }
  const family = MODULE_REGISTRY.modules?.[module]?.family;
  if (typeof family !== 'string' || family.length === 0) {
    return { kind: 'prefix', values: [module] };
  }

  const familyUnitPrefix = `${family}_`;
  if (!module.startsWith(familyUnitPrefix) || module.length === familyUnitPrefix.length) {
    return { kind: 'exact', values: [] };
  }

  const unit = module.slice(familyUnitPrefix.length).replaceAll('_', '.');
  const operation = (publicVerb ?? functionName) === 'info' ? 'read' : (publicVerb ?? functionName);
  return { kind: 'exact', values: [`${family}.${unit}.${operation}`] };
}

export function isPermissionAllowed(permission, policy) {
  if (policy.kind === 'exact') {
    return policy.values.includes(permission);
  }
  return policy.values.some((prefix) => permission.startsWith(`${prefix}.`));
}

function describePermissionPolicy(policy) {
  if (policy.values.length === 0) {
    return 'no permissions until the registry family/module identity is canonical';
  }
  return policy.kind === 'exact'
    ? policy.values.join(' or ')
    : policy.values.map((prefix) => `${prefix}.*`).join(' or ');
}
