import { validResourceCompanion, isResourceCompanionOutput, verifyResourceTransport } from './resource-companion.mjs';
import { validateResourceLifecycles } from './verify-resource-lifecycle.mjs';
import { verifyPermissionMetadata } from './verify-permission-metadata.mjs';
import { validateFunctionAttributes, validateTargetSupport } from './verify-target-support.mjs';
import { readJson, validateJsonAgainstSchema } from '../../lib/ofsl-contract-utils.mjs';
import { toPascalCase } from './common.mjs';
import {
  isPrimitiveTypeName,
  PRIMITIVE_TYPE_DESCRIPTORS,
  resolveTypeProfile,
} from './type-registry.mjs';
import {
  isRegisteredFoundationCapability,
} from './foundation-symbol-catalog.mjs';
import { verifyCanonicalInputBudget } from './verify-canonical-input-budget.mjs';
import {
  directResourceName,
  validateBinaryUnitHandleBoundary,
  validateV2PublicMetadata,
} from './verify-v2-public-metadata.mjs';

const NAMED_TYPE_KINDS = new Set(['struct', 'enum', 'resource', 'callback', 'alias', 'union']);
const OWNERSHIP_VALUES = new Set(['caller', 'transfer', 'borrow']);
const STRUCT_FIELD_KEYS = new Set(['name', 'type']);
const OUT_PRIMITIVE_TYPES = new Set(
  PRIMITIVE_TYPE_DESCRIPTORS
    .filter((descriptor) => descriptor.wireClass === 'scalar')
    .map((descriptor) => descriptor.name),
);
const MAX_ENUM_VALUE = 2147483647;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function addFailure(failures, ruleId, message) {
  failures.push(`[${ruleId}] ${message}`);
}

function collectTypeCatalog(ir, failures) {
  const catalog = new Map();
  for (const [typeName, typeDef] of Object.entries(ir?.types ?? {})) {
    if (!isPlainObject(typeDef)) {
      addFailure(failures, 'VIR-004', `types.${typeName} must be an object`);
      continue;
    }
    if (!NAMED_TYPE_KINDS.has(typeDef.kind)) {
      addFailure(failures, 'VIR-004', `types.${typeName}.kind must be struct/enum/resource/callback/alias/union`);
      continue;
    }
    catalog.set(typeName, typeDef);
  }
  return catalog;
}

function validateMapKey(ref, path, failures) {
  const key = ref?.key;
  if (!isPlainObject(key)) {
    addFailure(failures, 'VIR-005', `${path}.key must be exactly { type: "string" }`);
    return;
  }
  if (Object.keys(key).length !== 1 || key.type !== 'string') {
    addFailure(failures, 'VIR-005', `${path}.key must be exactly { type: "string" }`);
  }
}

function validateOwnership(ref, context, failures) {
  if (!Object.hasOwn(ref, 'ownership')) {
    return;
  }

  if (!OWNERSHIP_VALUES.has(ref.ownership)) {
    addFailure(failures, 'VIR-017', `${context.path}.ownership must be caller/transfer/borrow`);
    return;
  }

  if (context.scope === 'return' && ref.ownership === 'borrow') {
    addFailure(failures, 'VIR-011', `${context.path}.ownership borrow is not allowed on returns`);
  }

  const isTopLevelBoundary = context.scope === 'param' || context.scope === 'return';
  const isTopLevelPrimitive = ref.type === 'string' || ref.type === 'bytes';
  if (!isTopLevelBoundary || !isTopLevelPrimitive) {
    addFailure(failures, 'VIR-017', `${context.path}.ownership is only allowed on top-level string/bytes params or returns`);
  }
}

function validateTypeRef(ref, context, catalog, failures) {
  if (!isPlainObject(ref) || typeof ref.type !== 'string') {
    addFailure(failures, 'VIR-004', `${context.path} must be a type ref object`);
    return;
  }

  if (isPrimitiveTypeName(ref.type)) {
    validateOwnership(ref, context, failures);
    return;
  }

  if (ref.type === 'json_value') {
    if (!context.typeProfile.typeRefKinds.includes('json_value')) {
      addFailure(failures, 'VIR-004', `${context.path}.type json_value requires the explicit v2 profile`);
      return;
    }
    validateOwnership(ref, context, failures);
    return;
  }

  if (ref.type === 'array') {
    validateOwnership(ref, context, failures);
    validateTypeRef(ref.items, {
      ...context,
      path: `${context.path}.items`,
      scope: 'nested',
    }, catalog, failures);
    return;
  }

  if (ref.type === 'set') {
    if (!context.typeProfile.typeRefKinds.includes('set')) {
      addFailure(failures, 'VIR-004', `${context.path}.type set requires the explicit v2 profile`);
      return;
    }
    validateOwnership(ref, context, failures);
    validateTypeRef(ref.items, {
      ...context,
      path: `${context.path}.items`,
      scope: 'nested',
    }, catalog, failures);
    return;
  }

  if (ref.type === 'map') {
    validateOwnership(ref, context, failures);
    validateMapKey(ref, context.path, failures);
    validateTypeRef(ref.value, {
      ...context,
      path: `${context.path}.value`,
      scope: 'nested',
    }, catalog, failures);
    return;
  }

  if (ref.type === 'optional') {
    validateOwnership(ref, context, failures);
    validateTypeRef(ref.item, {
      ...context,
      path: `${context.path}.item`,
      scope: context.scope === 'return' ? 'direct-optional' : 'nested',
    }, catalog, failures);
    return;
  }

  if (ref.type.includes('.')) {
    addFailure(failures, 'VIR-008', `${context.path}.type resource references must stay in local module types: ${ref.type}`);
    return;
  }

  const namedType = catalog.get(ref.type);
  if (!namedType) {
    addFailure(failures, 'VIR-004', `${context.path}.type references unknown type ${ref.type}`);
    return;
  }

  if (namedType.kind === 'resource' && context.scope === 'nested') {
    addFailure(failures, 'VIR-006', `${context.path}.type cannot place resource ${ref.type} inside composite or struct field`);
  }

  if (namedType.kind === 'resource' && Object.hasOwn(ref, 'ownership')) {
    addFailure(failures, 'VIR-007', `${context.path}.type resource ${ref.type} must not carry ownership`);
    return;
  }

  if (namedType.kind === 'callback' && context.scope !== 'param') {
    addFailure(failures, 'VIR-006', `${context.path}.type callback ${ref.type} is only allowed as a direct service input`);
  }

  validateOwnership(ref, context, failures);
}

function validateNamedTypes(ir, catalog, failures, typeProfile) {
  for (const [typeName, typeDef] of catalog.entries()) {
    if (Object.hasOwn(typeDef, 'rejectUnknownFields')
        && (typeProfile.irVersion !== '2.1' || typeDef.kind !== 'struct' || typeof typeDef.rejectUnknownFields !== 'boolean')) {
      addFailure(failures, 'VIR-004', `types.${typeName}.rejectUnknownFields must be boolean on a v2.1 struct`);
    }
    if (typeDef.kind === 'enum') {
      validateEnumType(ir, typeName, typeDef, failures, typeProfile);
      continue;
    }
    if (typeDef.kind === 'callback') {
      validateCallbackType(typeName, typeDef, catalog, failures, typeProfile);
      continue;
    }
    if (typeDef.kind === 'alias') {
      validateAliasType(typeName, typeDef, catalog, failures, typeProfile);
      continue;
    }
    if (typeDef.kind === 'union') {
      validateDiscriminatedUnionType(typeName, typeDef, catalog, failures, typeProfile);
      continue;
    }
    if (typeDef.kind !== 'struct') {
      continue;
    }
    for (const [index, field] of (typeDef.fields ?? []).entries()) {
      validateStructField(typeName, field, index, failures);
      validateTypeRef(field?.type, {
        path: `types.${typeName}.fields[${index}].type`,
        scope: 'nested',
        typeProfile,
      }, catalog, failures);
    }
  }
}

function validateDiscriminatedUnionType(typeName, typeDef, catalog, failures, typeProfile) {
  if (typeDef.discriminator !== 'kind' || !Array.isArray(typeDef.variants) || typeDef.variants.length < 2) {
    addFailure(failures, 'VIR-004', `types.${typeName} union requires discriminator kind and at least two variants`);
    return;
  }
  const tags = new Set();
  for (const [variantIndex, variant] of typeDef.variants.entries()) {
    const path = `types.${typeName}.variants[${variantIndex}]`;
    if (!isPlainObject(variant) || !/^[a-z][a-z0-9_]{0,63}$/.test(variant.tag ?? '') || tags.has(variant.tag)) {
      addFailure(failures, 'VIR-004', `${path}.tag must be a unique lower_snake_case discriminator`);
      continue;
    }
    tags.add(variant.tag);
    if (!Array.isArray(variant.fields) || variant.fields.length === 0) {
      addFailure(failures, 'VIR-004', `${path}.fields must contain at least one payload field`);
      continue;
    }
    for (const [fieldIndex, field] of variant.fields.entries()) {
      validateStructField(`${typeName}.${variant.tag}`, field, fieldIndex, failures);
      validateTypeRef(field?.type, {
        path: `${path}.fields[${fieldIndex}].type`,
        scope: 'nested',
        typeProfile,
      }, catalog, failures);
    }
  }
}

function validateAliasType(typeName, typeDef, catalog, failures, typeProfile) {
  for (const field of ['target', 'carrier']) {
    const ref = typeDef[field];
    if (!isPlainObject(ref) || Object.hasOwn(ref, 'ownership')
        || (!isPrimitiveTypeName(ref.type) && ref.type !== 'map')) {
      addFailure(failures, 'VIR-004', `types.${typeName}.${field} 必须是不含 ownership 的直接基础类型引用或键类型为 string 的 map 类型引用`);
      continue;
    }
    validateTypeRef(ref, {
      path: `types.${typeName}.${field}`,
      scope: 'direct',
      typeProfile,
    }, catalog, failures);
  }
  if (!sameTypeRef(typeDef.target, typeDef.carrier)) {
    addFailure(failures, 'VIR-004', `types.${typeName}.target 与 carrier 必须具有相同类型`);
  }
}

function sameTypeRef(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => sameTypeRef(value, right[index]));
  }
  if (!isPlainObject(left) || !isPlainObject(right)) return false;
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) => key === rightKeys[index] && sameTypeRef(left[key], right[key]));
}

function validateCallbackType(typeName, typeDef, catalog, failures, typeProfile) {
  if (!Array.isArray(typeDef.params) || !isPlainObject(typeDef.returns) || typeDef.throws_status !== true) {
    addFailure(failures, 'VIR-004', `types.${typeName} callback requires params, returns and throws_status=true`);
    return;
  }
  const names = new Set();
  for (const [index, param] of typeDef.params.entries()) {
    if (!isPlainObject(param) || typeof param.name !== 'string' || names.has(param.name)) {
      addFailure(failures, 'VIR-004', `types.${typeName}.params[${index}] must have a unique name`);
      continue;
    }
    names.add(param.name);
    validateCallbackCarrier(param.type, `types.${typeName}.params[${index}].type`, catalog, failures, typeProfile);
  }
  validateCallbackCarrier(typeDef.returns, `types.${typeName}.returns`, catalog, failures, typeProfile);
}

function validateCallbackCarrier(ref, path, catalog, failures, typeProfile) {
  validateTypeRef(ref, { path, scope: 'callback-carrier', typeProfile }, catalog, failures);
  const named = catalog.get(ref?.type);
  if (named?.kind === 'resource' || named?.kind === 'callback' || ref?.type === 'optional') {
    addFailure(failures, 'VIR-006', `${path} callback carrier cannot contain resource, callback or optional`);
  }
}

function validateEnumType(ir, typeName, typeDef, failures, typeProfile) {
  const values = typeDef?.values;
  if (!Array.isArray(values) || values.length === 0) {
    addFailure(failures, 'VIR-004', `types.${typeName}.values must contain at least one enum value`);
    return;
  }
  const names = new Set();
  const enumBase = typeProfile.name === 'v2' && ir?.module === 'logger' && typeName === 'LogLevel' ? 0 : 1;
  for (const [index, item] of values.entries()) {
    const path = `types.${typeName}.values[${index}]`;
    if (!isPlainObject(item) || typeof item.name !== 'string' || !Number.isInteger(item.value)) {
      addFailure(failures, 'VIR-004', `${path} must contain an enum name and integer value`);
      continue;
    }
    if (names.has(item.name)) {
      addFailure(failures, 'VIR-004', `${path}.name must be unique`);
    }
    names.add(item.name);
    if (item.value > MAX_ENUM_VALUE) {
      addFailure(failures, 'VIR-004', `types.${typeName}.values must not exceed ${MAX_ENUM_VALUE}`);
    }
    if (index === 0 && item.value !== enumBase) {
      addFailure(failures, 'VIR-004', `types.${typeName}.values must start at ${enumBase}`);
    } else if (item.value !== index + enumBase) {
      addFailure(failures, 'VIR-004', `types.${typeName}.values must use contiguous values from ${enumBase}`);
    }
  }
}

function validateStructField(typeName, field, index, failures) {
  const path = `types.${typeName}.fields[${index}]`;
  if (!isPlainObject(field)) {
    addFailure(failures, 'VIR-004', `${path} must be an object`);
    return;
  }
  if (typeof field.name !== 'string') {
    addFailure(failures, 'VIR-004', `${path}.name must be a string`);
  }
  if (field?.type?.type !== 'optional') {
    return;
  }
  for (const key of Object.keys(field)) {
    if (!STRUCT_FIELD_KEYS.has(key)) {
      addFailure(failures, 'VIR-010', `${path} optional field must preserve key; ${key} is not allowed to model missing-key semantics`);
    }
  }
}


function resourceResultName(typeRef, catalog) {
  const typeName = typeRef?.type === 'optional' ? typeRef?.item?.type : typeRef?.type;
  return catalog.get(typeName)?.kind === 'resource' ? typeName : null;
}

function validateThreadSafeResourceDeferral(ir, catalog, failures) {
  const functions = resolveCanonicalServiceFunctions(ir);
  if (!functions) return;
  const linearizedResources = collectLinearizedResources(catalog, functions);
  for (const [functionName, fn] of functions.entries()) {
    if (fn?.attributes?.thread_safe !== true) continue;
    const functionPath = `services.${toPascalCase(ir.module)}.functions.${functionName}`;
    const lifecycleResources = resourceLifecycleNamesForFunction(functionName, catalog);
    if (lifecycleResources.some((resourceName) => !linearizedResources.has(resourceName))) {
      addFailure(
        failures,
        'VIR-021',
        `${functionPath}: attributes.thread_safe true is forbidden before resource-lifecycle-linearization because it is a resource lifecycle function`,
      );
      continue;
    }
    for (const [index, param] of (fn.params ?? []).entries()) {
      const resourceName = directResourceName(param?.type, catalog);
      if (resourceName && !linearizedResources.has(resourceName)) {
        addFailure(
          failures,
          'VIR-021',
          `${functionPath}.params[${index}].type: attributes.thread_safe true is forbidden before resource-lifecycle-linearization for direct resource ${resourceName}`,
        );
      }
    }
    const resourceName = directResourceName(fn?.returns, catalog);
    if (resourceName && !linearizedResources.has(resourceName)) {
      addFailure(
        failures,
        'VIR-021',
        `${functionPath}.returns: attributes.thread_safe true is forbidden before resource-lifecycle-linearization for direct resource ${resourceName}`,
      );
    }
  }
}

function collectLinearizedResources(catalog, functions) {
  const linearized = new Set();
  for (const [resourceName, typeDef] of catalog.entries()) {
    if (typeDef.kind !== 'resource') continue;
    const closure = new Set(Object.values(typeDef.lifecycle ?? {}));
    for (const [functionName, fn] of functions.entries()) {
      if (hasDirectResourceBoundary(fn, resourceName, catalog)) {
        closure.add(functionName);
      }
    }
    // 旧 DSL 没有资源级标记；只有整个直接边界闭包均声明安全才可证明线性化。
    if (closure.size > 0 && [...closure].every((functionName) => functions.get(functionName)?.attributes?.thread_safe === true)) {
      linearized.add(resourceName);
    }
  }
  return linearized;
}

function resourceLifecycleNamesForFunction(functionName, catalog) {
  return Array.from(catalog.entries())
    .filter(([, typeDef]) => typeDef.kind === 'resource'
      && Object.values(typeDef.lifecycle ?? {}).includes(functionName))
    .map(([resourceName]) => resourceName);
}

function hasDirectResourceBoundary(fn, resourceName, catalog) {
  return directResourceName(fn?.returns, catalog) === resourceName
    || (fn?.params ?? []).some((param) => directResourceName(param?.type, catalog) === resourceName);
}

function resolveCanonicalServiceFunctions(ir) {
  const services = ir?.services;
  const moduleName = typeof ir?.module === 'string' ? ir.module : null;
  const canonicalServiceName = moduleName ? toPascalCase(moduleName) : null;
  if (!isPlainObject(services)
    || Object.keys(services).length !== 1
    || !canonicalServiceName
    || !Object.hasOwn(services, canonicalServiceName)) {
    return null;
  }
  return new Map(Object.entries(services[canonicalServiceName]?.functions ?? {}));
}


function validateFunctionErrors(ir, failures) {
  const errorRegistry = readJson('ofsl/registry/errors.json');
  const globalErrors = new Set([
    ...(errorRegistry.global ?? []).map((item) => item.name),
    ...(errorRegistry.reserved ?? []).map((item) => item.name),
  ]);
  const serviceEntries = Object.entries(ir?.services ?? {});
  for (const [serviceName, service] of serviceEntries) {
    for (const [fnName, fn] of Object.entries(service?.functions ?? {})) {
      for (const errorName of fn?.errors ?? []) {
        if (globalErrors.has(errorName)) {
          addFailure(failures, 'VIR-014', `services.${serviceName}.functions.${fnName}.errors must not list global error ${errorName}`);
        }
      }
    }
  }
}

function validateFunctionTypes(ir, catalog, failures, typeProfile) {
  const serviceEntries = Object.entries(ir?.services ?? {});
  for (const [serviceName, service] of serviceEntries) {
    for (const [fnName, fn] of Object.entries(service?.functions ?? {})) {
      for (const [index, param] of (fn?.params ?? []).entries()) {
        validateTypeRef(param?.type, {
          path: `services.${serviceName}.functions.${fnName}.params[${index}].type`,
          scope: 'param',
          typeProfile,
        }, catalog, failures);
      }
      validateFunctionOutParams(serviceName, fnName, fn, catalog, failures);
      validateTypeRef(fn?.returns, {
        path: `services.${serviceName}.functions.${fnName}.returns`,
        scope: 'return',
        typeProfile,
      }, catalog, failures);
    }
  }
}

function validateResourceResultOwnership(ir, catalog, failures) {
  for (const [serviceName, service] of Object.entries(ir?.services ?? {})) {
    for (const [fnName, fn] of Object.entries(service?.functions ?? {})) {
      const path = `services.${serviceName}.functions.${fnName}.resource_result`;
      const resourceName = resourceResultName(fn?.returns, catalog);
      const resourceResult = fn?.resource_result;
      if (!resourceName) {
        if (Object.hasOwn(fn ?? {}, 'resource_result')) {
          addFailure(failures, 'VIR-022', `${path} is only allowed for resource returns`);
        }
        continue;
      }
      if (!isPlainObject(resourceResult)) {
        addFailure(failures, 'VIR-022', `${path} must exist for resource return ${resourceName}`);
        continue;
      }
      const dependencies = resourceResult.dependencies;
      if (!Array.isArray(dependencies)) {
        addFailure(failures, 'VIR-022', `${path}.dependencies must be an array`);
        continue;
      }
      if (resourceResult.relation === 'independent' && dependencies.length !== 0) {
        addFailure(failures, 'VIR-022', `${path}.dependencies must be empty for independent result`);
      } else if (resourceResult.relation === 'dependent' && dependencies.length === 0) {
        addFailure(failures, 'VIR-022', `${path}.dependencies must contain at least one direct resource parameter for dependent result`);
      } else if (resourceResult.relation !== 'independent' && resourceResult.relation !== 'dependent') {
        addFailure(failures, 'VIR-022', `${path}.relation must be independent or dependent`);
      }
      const seen = new Set();
      for (const dependency of dependencies) {
        if (seen.has(dependency)) {
          addFailure(failures, 'VIR-022', `${path}.dependencies must not contain duplicate ${dependency}`);
          continue;
        }
        seen.add(dependency);
        const param = (fn.params ?? []).find((candidate) => candidate?.name === dependency && !Object.hasOwn(candidate, 'direction'));
        if (!param || !directResourceName(param.type, catalog)) {
          addFailure(failures, 'VIR-022', `${path}.dependencies ${dependency} must name a direct input resource parameter`);
        }
      }
    }
  }
}

function collectSemanticFunctions(semanticModel) {
  return new Map(
    (semanticModel?.functions ?? []).map((fn) => [fn.name, fn]),
  );
}

function validateTransferHolds(ir, semanticModel, failures) {
  const semanticFunctions = collectSemanticFunctions(semanticModel);
  const serviceEntries = Object.entries(ir?.services ?? {});
  for (const [serviceName, service] of serviceEntries) {
    for (const [fnName, fn] of Object.entries(service?.functions ?? {})) {
      const holds = new Set(semanticFunctions.get(fnName)?.holds ?? []);
      for (const [index, param] of (fn?.params ?? []).entries()) {
        if (param?.type?.ownership !== 'transfer') {
          continue;
        }
        if (!holds.has(param.name)) {
          addFailure(failures, 'VIR-012', `services.${serviceName}.functions.${fnName}.params[${index}].type ownership transfer requires @ofsl.holds ${param.name}`);
        }
      }
    }
  }
}

// VerifyIRPass：唯一语义校验点；默认 v1，profile 只选择已声明的 schema/type rule。
export function verifyIr(ir, semanticModel, failures, profile = 'v1', verificationContext) {
  const typeProfile = resolveTypeProfile(profile);
  const services = ir?.services ?? {};
  if (Object.keys(services).length !== 1) {
    failures.push('IR services must contain exactly one service');
  }
  if (!services[toPascalCase(ir?.module)]) {
    failures.push(`IR service key must be ${toPascalCase(ir.module)}`);
  }
  if (ir?.contract?.kind === 'foundation') {
    if (ir.module !== 'foundation') {
      addFailure(failures, 'VIR-004', 'reserved foundation contract kind is only allowed for module foundation');
    }
    const lifecycle = services.Foundation?.lifecycle;
    if (lifecycle?.create !== false || lifecycle?.destroy !== false) {
      addFailure(failures, 'VIR-004', 'foundation service lifecycle must disable create/destroy');
    }
    const expectedFoundationSymbols = canonicalizeForComparison(projectFoundationSymbols(semanticModel?.contract?.globalSymbols ?? [], typeProfile));
    if (JSON.stringify(ir.contract.globalSymbols) !== JSON.stringify(expectedFoundationSymbols)) {
      addFailure(failures, 'VIR-004', 'foundation globalSymbols must match the DSL descriptor exactly');
    }
    const expectedFoundationCapabilities = canonicalizeForComparison(semanticModel?.contract?.capabilities ?? []);
    if (JSON.stringify(ir.contract.capabilities) !== JSON.stringify(expectedFoundationCapabilities)) {
      addFailure(failures, 'VIR-004', 'foundation capabilities must match the DSL descriptor exactly');
    }
    for (const capability of ir.contract.capabilities ?? []) {
      if (!isRegisteredFoundationCapability(capability)) {
        addFailure(failures, 'VIR-023', `contract.capabilities.${capability?.name ?? '[unknown]'} must match the accepted Foundation catalog exactly`);
      }
    }
  }

  const catalog = collectTypeCatalog(ir, failures);
  validateNamedTypes(ir, catalog, failures, typeProfile);
  verifyResourceTransport(ir, failures);
  validateResourceLifecycles(ir, catalog, failures, { addFailure, isPlainObject, resolveCanonicalServiceFunctions });
  validateFunctionTypes(ir, catalog, failures, typeProfile);
  validateResourceResultOwnership(ir, catalog, failures);
  validateFunctionErrors(ir, failures);
  validateFunctionAttributes(ir, failures, typeProfile, { addFailure, isPlainObject });
  validateTargetSupport(ir, failures, typeProfile, { addFailure, isPlainObject });
  verifyCanonicalInputBudget(ir, catalog, failures, typeProfile);
  if (typeProfile.irVersion === '2.1') verifyPermissionMetadata(ir, failures, verificationContext);
  validateThreadSafeResourceDeferral(ir, catalog, failures);
  validateV2PublicMetadata(ir, catalog, failures, typeProfile, verificationContext);
  validateBinaryUnitHandleBoundary(ir, catalog, failures, verificationContext);
  validateTransferHolds(ir, semanticModel, failures);

  const irSchema = readJson(typeProfile.irSchemaPath.replace(/^(\.\.\/)+/, ''));
  failures.push(...validateJsonAgainstSchema(ir, irSchema).map((item) => `IR ${item}`));
}

function validateFunctionOutParams(serviceName, fnName, fn, catalog, failures) {
  const params = fn?.params ?? [];
  let firstOutIndex = -1;
  for (const [index, param] of params.entries()) {
    const path = `services.${serviceName}.functions.${fnName}.params[${index}]`;
    if (!Object.hasOwn(param ?? {}, 'direction')) {
      if (firstOutIndex >= 0) {
        addFailure(failures, 'VIR-004', `${path}: out parameters must form a contiguous tail`);
      }
      continue;
    }
    if (param.direction !== 'out') {
      addFailure(failures, 'VIR-004', `${path}.direction must be out when present`);
      continue;
    }
    if (firstOutIndex < 0) {
      firstOutIndex = index;
    }
    const typeName = param?.type?.type;
    const namedType = catalog.get(typeName);
    if (!OUT_PRIMITIVE_TYPES.has(typeName) && namedType?.kind !== 'enum'
        && !(validResourceCompanion(fn) && isResourceCompanionOutput(fn, param))) {
      addFailure(failures, 'VIR-004', `${path}: out parameter ${param?.name ?? '[missing]'} type ${typeName ?? '[missing]'} is not allowed`);
    }
    if (Object.hasOwn(param?.type ?? {}, 'ownership')
        && !(validResourceCompanion(fn) && isResourceCompanionOutput(fn, param) && param.type.ownership === 'borrow')) {
      addFailure(failures, 'VIR-004', `${path}: out parameter ${param?.name ?? '[missing]'} must not declare ownership`);
    }
  }
  if (firstOutIndex >= 0 && fn?.returns?.type !== 'void' && !validResourceCompanion(fn)) {
    addFailure(failures, 'VIR-004', `services.${serviceName}.functions.${fnName}: functions with out parameters must return void`);
  }
}

function projectFoundationSymbols(symbols, typeProfile) {
  if (typeProfile.name === 'v2') return symbols;
  return symbols.map(({ v2, ...symbol }) => symbol);
}

function canonicalizeForComparison(value) {
  if (Array.isArray(value)) return value.map(canonicalizeForComparison);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, canonicalizeForComparison(value[key])]),
  );
}
