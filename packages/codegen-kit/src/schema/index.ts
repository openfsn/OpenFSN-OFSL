// 通用 JSON Schema 子集校验器（零外部依赖）。

import { loadJsonFile } from '../json.js';

export interface JsonSchemaNode {
  $ref?: string;
  oneOf?: JsonSchemaNode[];
  anyOf?: JsonSchemaNode[];
  const?: unknown;
  enum?: unknown[];
  type?: string | string[];
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  not?: JsonSchemaNode;
  if?: JsonSchemaNode;
  then?: JsonSchemaNode;
  else?: JsonSchemaNode;
  minProperties?: number;
  maxProperties?: number;
  propertyNames?: JsonSchemaNode;
  required?: string[];
  properties?: Record<string, JsonSchemaNode>;
  additionalProperties?: boolean | JsonSchemaNode;
  contains?: JsonSchemaNode;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  prefixItems?: JsonSchemaNode[];
  items?: boolean | JsonSchemaNode;
  [key: string]: unknown;
}

export interface ValidateJsonBySchemaOptions {
  schemaPath?: string;
  schema?: JsonSchemaNode;
  dataPath?: string;
  data?: unknown;
  label?: string;
}

export interface ValidateJsonBySchemaResult {
  ok: boolean;
  errors: string[];
  label: string;
}

export function validateJsonBySchema(options: ValidateJsonBySchemaOptions): ValidateJsonBySchemaResult {
  const schema = (options.schemaPath ? loadJsonFile<JsonSchemaNode>(options.schemaPath) : options.schema) ?? {};
  const data = options.dataPath ? loadJsonFile(options.dataPath) : options.data;
  const label = options.label ?? options.dataPath ?? 'data';
  const errors: string[] = [];
  validateNode(data, schema, '$', schema, errors);
  return {
    ok: errors.length === 0,
    errors,
    label,
  };
}

export function assertValidJsonBySchema(options: ValidateJsonBySchemaOptions): ValidateJsonBySchemaResult {
  const result = validateJsonBySchema(options);
  if (!result.ok) {
    throw new Error(`${result.label}: schema validation failed\n${result.errors.join('\n')}`);
  }
  return result;
}

function validateNode(
  value: unknown,
  schema: JsonSchemaNode | undefined,
  path: string,
  rootSchema: JsonSchemaNode,
  errors: string[],
): void {
  if (!schema || typeof schema !== 'object') {
    return;
  }
  if (schema.$ref) {
    validateNode(value, resolveLocalRef(rootSchema, schema.$ref), path, rootSchema, errors);
    return;
  }
  if (schema.oneOf) {
    const matches = schema.oneOf.filter((branch) => {
      const branchErrors: string[] = [];
      validateNode(value, branch, path, rootSchema, branchErrors);
      return branchErrors.length === 0;
    });
    if (matches.length !== 1) {
      errors.push(`${path}: expected exactly one schema branch to match, got ${matches.length}`);
    }
    return;
  }
  if (schema.anyOf) {
    const matches = schema.anyOf.filter((branch) => {
      const branchErrors: string[] = [];
      validateNode(value, branch, path, rootSchema, branchErrors);
      return branchErrors.length === 0;
    });
    if (matches.length < 1) {
      errors.push(`${path}: expected at least one schema branch to match`);
    }
    return;
  }
  if ('const' in schema && !deepEqual(value, schema.const)) {
    errors.push(`${path}: expected const ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`);
  }
  if (schema.enum && !schema.enum.some((item) => deepEqual(item, value))) {
    errors.push(`${path}: expected one of ${schema.enum.map((item) => JSON.stringify(item)).join(', ')}, got ${JSON.stringify(value)}`);
  }
  if (schema.type && !matchesType(schema.type, value)) {
    errors.push(`${path}: expected type ${String(schema.type)}, got ${Array.isArray(value) ? 'array' : typeof value}`);
    return;
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: string length must be >= ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${path}: string length must be <= ${schema.maxLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: string does not match pattern ${schema.pattern}`);
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: number must be >= ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${path}: number must be <= ${schema.maximum}`);
    }
  }
  if (schema.not) {
    const notErrors: string[] = [];
    validateNode(value, schema.not, path, rootSchema, notErrors);
    if (notErrors.length === 0) {
      errors.push(`${path}: value must not match not schema`);
    }
  }
  if (schema.if) {
    const ifErrors: string[] = [];
    validateNode(value, schema.if, path, rootSchema, ifErrors);
    if (ifErrors.length === 0) {
      if (schema.then) {
        validateNode(value, schema.then, path, rootSchema, errors);
      }
    } else if (schema.else) {
      validateNode(value, schema.else, path, rootSchema, errors);
    }
  }
  if (Array.isArray(value)) {
    validateArray(value, schema, path, rootSchema, errors);
  }
  if (isPlainObject(value)) {
    validateObject(value, schema, path, rootSchema, errors);
  }
}

function validateObject(
  value: Record<string, unknown>,
  schema: JsonSchemaNode,
  path: string,
  rootSchema: JsonSchemaNode,
  errors: string[],
): void {
  if (schema.minProperties !== undefined && Object.keys(value).length < schema.minProperties) {
    errors.push(`${path}: object properties count must be >= ${schema.minProperties}`);
  }
  if (schema.maxProperties !== undefined && Object.keys(value).length > schema.maxProperties) {
    errors.push(`${path}: object properties count must be <= ${schema.maxProperties}`);
  }
  if (schema.propertyNames && typeof schema.propertyNames === 'object') {
    for (const key of Object.keys(value)) {
      validateNode(key, schema.propertyNames, `${path}.${key}`, rootSchema, errors);
    }
  }
  for (const key of schema.required ?? []) {
    if (!(key in value)) {
      errors.push(`${path}.${key}: required property missing`);
    }
  }
  for (const [key, childSchema] of Object.entries(schema.properties ?? {})) {
    if (Object.hasOwn(value, key)) {
      validateNode(value[key], childSchema, `${path}.${key}`, rootSchema, errors);
    }
  }
  const propertyKeys = new Set(Object.keys(schema.properties ?? {}));
  for (const key of Object.keys(value)) {
    if (propertyKeys.has(key) || key === '$schema') {
      continue;
    }
    if (schema.additionalProperties === false) {
      errors.push(`${path}.${key}: additional property is not allowed`);
    } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
      validateNode(value[key], schema.additionalProperties, `${path}.${key}`, rootSchema, errors);
    }
  }
}

function validateArray(
  value: unknown[],
  schema: JsonSchemaNode,
  path: string,
  rootSchema: JsonSchemaNode,
  errors: string[],
): void {
  if (schema.contains) {
    let passed = false;
    for (const item of value) {
      const itemErrors: string[] = [];
      validateNode(item, schema.contains, path, rootSchema, itemErrors);
      if (itemErrors.length === 0) {
        passed = true;
        break;
      }
    }
    if (!passed) {
      errors.push(`${path}: array must contain at least one item matching contains schema`);
    }
  }
  if (schema.minItems !== undefined && Number.isInteger(schema.minItems) && value.length < schema.minItems) {
    errors.push(`${path}: expected at least ${schema.minItems} item(s)`);
  }
  if (schema.maxItems !== undefined && Number.isInteger(schema.maxItems) && value.length > schema.maxItems) {
    errors.push(`${path}: expected at most ${schema.maxItems} item(s)`);
  }
  if (schema.uniqueItems && new Set(value.map((item) => JSON.stringify(item))).size !== value.length) {
    errors.push(`${path}: array items must be unique`);
  }
  if (schema.prefixItems) {
    schema.prefixItems.forEach((itemSchema, index) => {
      if (index < value.length) {
        validateNode(value[index], itemSchema, `${path}[${index}]`, rootSchema, errors);
      }
    });
  }
  if (schema.items === false && value.length > (schema.prefixItems?.length ?? 0)) {
    errors.push(`${path}: additional array items are not allowed`);
  } else if (schema.items && typeof schema.items === 'object') {
    const start = schema.prefixItems ? schema.prefixItems.length : 0;
    for (let index = start; index < value.length; index += 1) {
      validateNode(value[index], schema.items, `${path}[${index}]`, rootSchema, errors);
    }
  }
}

function matchesType(type: string | string[], value: unknown): boolean {
  if (Array.isArray(type)) {
    return type.some((item) => matchesType(item, value));
  }
  if (type === 'array') {
    return Array.isArray(value);
  }
  if (type === 'object') {
    return isPlainObject(value);
  }
  if (type === 'integer') {
    return Number.isInteger(value);
  }
  if (type === 'number') {
    return typeof value === 'number' && Number.isFinite(value);
  }
  if (type === 'null') {
    return value === null;
  }
  return typeof value === type;
}

function resolveLocalRef(rootSchema: JsonSchemaNode, ref: string): JsonSchemaNode | undefined {
  if (!ref.startsWith('#/')) {
    throw new Error(`Only local JSON Schema refs are supported: ${ref}`);
  }
  return ref
    .slice(2)
    .split('/')
    .reduce<unknown>((node, segment) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[segment] : undefined), rootSchema) as JsonSchemaNode | undefined;
}

function deepEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
