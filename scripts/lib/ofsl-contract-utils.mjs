// @aiep ofsl-tooling-main-pipeline-implementation-hardening-plan#schema-validator-coverage
// @aiep ofsl-tooling-main-pipeline-implementation-hardening-plan#feature/schema-validator-coverage
// OFSL 契约检查公共工具库：被 scripts/ 下各门禁脚本共享。
// 职责：统一仓库根定位、路径归一、JSON 读取、Pass/Fail 输出约定、目录遍历、
// glob 展开与一个最小化的 JSON Schema（Draft 2020-12 子集）校验器。
// 各门禁脚本只表达「校验什么」，「怎么遍历 / 怎么报错 / 怎么校验 Schema」统一收敛在此，避免重复实现。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadOfslPackageConfig } from './ofsl-package-config.mjs';

// 仓库根目录：以本文件位置（scripts/lib/）回退两级推定，供全部路径解析作基准。
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function isValidSemVer(value) {
  return typeof value === 'string' && SEMVER_PATTERN.test(value);
}

export function toRepoPath(path) {
  return normalize(relative(repoRoot, resolve(repoRoot, path))).replaceAll(sep, '/');
}

export function readJson(path) {
  const absolutePath = resolve(repoRoot, path);
  try {
    return JSON.parse(readFileSync(absolutePath, 'utf8'));
  } catch (error) {
    throw new Error(`${toRepoPath(absolutePath)} is not valid JSON: ${error.message}`);
  }
}

export function readRepositoryVersion(options = {}) {
  if (options.sourceRoot && options.rootDir
      && resolve(options.sourceRoot) !== resolve(options.rootDir)) {
    throw new Error('sourceRoot 与兼容参数 rootDir 不得指向不同目录');
  }
  const sourceRoot = resolve(options.sourceRoot ?? options.rootDir ?? repoRoot);
  const { config } = loadOfslPackageConfig({ sourceRoot });
  if (!isValidSemVer(config.version)) {
    throw new Error(`openfsn.package.json version 不是有效 SemVer：${sourceRoot}`);
  }
  return config.version;
}

export function resolveProductReleaseVersion(requestedVersion, options = {}) {
  return requestedVersion ?? readRepositoryVersion(options);
}

export function fail(messages) {
  const list = Array.isArray(messages) ? messages : [messages];
  for (const message of list) {
    console.error(`[OFSL contract check] ${message}`);
  }
  process.exit(1);
}

export function pass(message) {
  console.log(`[OFSL contract check] ${message}`);
}

export function assertNoFailures(failures, successMessage) {
  if (failures.length > 0) {
    fail(failures);
  }
  pass(successMessage);
}

export function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function uniqueValues(values) {
  return new Set(values).size === values.length;
}

export function listFiles(root, predicate = () => true) {
  const absoluteRoot = resolve(repoRoot, root);
  const results = [];

  function walk(path) {
    for (const entry of readdirSync(path)) {
      const child = join(path, entry);
      const stats = statSync(child);
      if (stats.isDirectory()) {
        walk(child);
      } else if (predicate(child)) {
        results.push(toRepoPath(child));
      }
    }
  }

  walk(absoluteRoot);
  return results.sort();
}

export function expandPathArgs(args) {
  const expanded = [];
  for (const arg of args) {
    if (!arg.includes('*')) {
      expanded.push(toRepoPath(arg));
      continue;
    }
    expanded.push(...expandGlob(arg));
  }
  return [...new Set(expanded)].sort();
}

function expandGlob(pattern) {
  const normalizedPattern = pattern.replaceAll('\\', '/');
  const prefix = normalizedPattern.split('*')[0].replace(/\/[^/]*$/, '');
  const searchRoot = prefix.length > 0 ? prefix : '.';
  const matcher = globToRegExp(normalizedPattern);
  return listFiles(searchRoot, (path) => matcher.test(toRepoPath(path)));
}

export function globToRegExp(pattern) {
  const normalizedPattern = pattern.replaceAll('\\', '/');
  let source = '^';
  for (let i = 0; i < normalizedPattern.length; i += 1) {
    const char = normalizedPattern[i];
    const next = normalizedPattern[i + 1];
    if (char === '*' && next === '*') {
      source += '.*';
      i += 1;
    } else if (char === '*') {
      source += '[^/]*';
    } else {
      source += escapeRegExp(char);
    }
  }
  source += '$';
  return new RegExp(source);
}

function escapeRegExp(value) {
  return value.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
}

export function validateJsonAgainstSchema(instance, schema) {
  const failures = [];
  validateNode(instance, schema, '$', schema, failures);
  return failures;
}

function validateNode(value, schema, path, rootSchema, failures) {
  if (!schema || typeof schema !== 'object') {
    return;
  }
  if (schema.$ref) {
    validateNode(value, resolveLocalRef(rootSchema, schema.$ref), path, rootSchema, failures);
    return;
  }
  if (schema.oneOf) {
    const matches = schema.oneOf.filter((branch) => {
      const branchFailures = [];
      validateNode(value, branch, path, rootSchema, branchFailures);
      return branchFailures.length === 0;
    });
    if (matches.length !== 1) {
      failures.push(`${path}: expected exactly one schema branch to match, got ${matches.length}`);
    }
    return;
  }
  if (schema.anyOf) {
    const matches = schema.anyOf.filter((branch) => {
      const branchFailures = [];
      validateNode(value, branch, path, rootSchema, branchFailures);
      return branchFailures.length === 0;
    });
    if (matches.length < 1) {
      failures.push(`${path}: expected at least one schema branch to match`);
    }
    return;
  }
  if (schema.allOf) {
    for (const branch of schema.allOf) {
      validateNode(value, branch, path, rootSchema, failures);
    }
  }
  if ('const' in schema && !deepEqual(value, schema.const)) {
    failures.push(`${path}: expected const ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`);
  }
  if (schema.enum && !schema.enum.some((item) => deepEqual(item, value))) {
    failures.push(`${path}: expected one of ${schema.enum.join(', ')}, got ${JSON.stringify(value)}`);
  }
  if (schema.type && !matchesType(value, schema.type)) {
    failures.push(`${path}: expected type ${schema.type}, got ${Array.isArray(value) ? 'array' : typeof value}`);
    return;
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      failures.push(`${path}: string length must be >= ${schema.minLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      failures.push(`${path}: value does not match pattern ${schema.pattern}`);
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      failures.push(`${path}: number must be >= ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      failures.push(`${path}: number must be <= ${schema.maximum}`);
    }
  }
  if (schema.not) {
    const notFailures = [];
    validateNode(value, schema.not, path, rootSchema, notFailures);
    if (notFailures.length === 0) {
      failures.push(`${path}: value must not match not schema`);
    }
  }
  if (schema.if) {
    const ifFailures = [];
    validateNode(value, schema.if, path, rootSchema, ifFailures);
    if (ifFailures.length === 0) {
      if (schema.then) {
        validateNode(value, schema.then, path, rootSchema, failures);
      }
    } else if (schema.else) {
      validateNode(value, schema.else, path, rootSchema, failures);
    }
  }
  if (Array.isArray(value)) {
    validateArray(value, schema, path, rootSchema, failures);
  }
  if (isPlainObject(value)) {
    validateObject(value, schema, path, rootSchema, failures);
  }
}

function validateArray(value, schema, path, rootSchema, failures) {
  if (schema.contains) {
    let passed = false;
    for (const item of value) {
      const itemFailures = [];
      validateNode(item, schema.contains, path, rootSchema, itemFailures);
      if (itemFailures.length === 0) {
        passed = true;
        break;
      }
    }
    if (!passed) {
      failures.push(`${path}: array must contain at least one item matching contains schema`);
    }
  }
  if (schema.minItems !== undefined && value.length < schema.minItems) {
    failures.push(`${path}: array length must be >= ${schema.minItems}`);
  }
  if (schema.maxItems !== undefined && value.length > schema.maxItems) {
    failures.push(`${path}: array length must be <= ${schema.maxItems}`);
  }
  if (schema.uniqueItems && !uniqueValues(value.map((item) => JSON.stringify(item)))) {
    failures.push(`${path}: array items must be unique`);
  }
  if (schema.prefixItems) {
    schema.prefixItems.forEach((itemSchema, index) => {
      if (index < value.length) {
        validateNode(value[index], itemSchema, `${path}[${index}]`, rootSchema, failures);
      }
    });
  }
  if (schema.items === false && value.length > (schema.prefixItems?.length ?? 0)) {
    failures.push(`${path}: additional array items are not allowed`);
  } else if (schema.items && schema.items !== false) {
    const start = schema.prefixItems ? schema.prefixItems.length : 0;
    for (let index = start; index < value.length; index += 1) {
      validateNode(value[index], schema.items, `${path}[${index}]`, rootSchema, failures);
    }
  }
}

function validateObject(value, schema, path, rootSchema, failures) {
  if (schema.minProperties !== undefined && Object.keys(value).length < schema.minProperties) {
    failures.push(`${path}: object properties count must be >= ${schema.minProperties}`);
  }
  if (schema.maxProperties !== undefined && Object.keys(value).length > schema.maxProperties) {
    failures.push(`${path}: object properties count must be <= ${schema.maxProperties}`);
  }
  if (schema.propertyNames && typeof schema.propertyNames === 'object') {
    for (const key of Object.keys(value)) {
      validateNode(key, schema.propertyNames, `${path}.${key}`, rootSchema, failures);
    }
  }
  for (const key of schema.required ?? []) {
    if (!(key in value)) {
      failures.push(`${path}: missing required property ${key}`);
    }
  }

  const properties = schema.properties ?? {};
  for (const [key, propertySchema] of Object.entries(properties)) {
    if (key in value) {
      validateNode(value[key], propertySchema, `${path}.${key}`, rootSchema, failures);
    }
  }

  for (const key of Object.keys(value)) {
    if (key in properties || key === '$schema') {
      continue;
    }
    if (schema.additionalProperties === false) {
      failures.push(`${path}: additional property ${key} is not allowed`);
    } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
      validateNode(value[key], schema.additionalProperties, `${path}.${key}`, rootSchema, failures);
    }
  }
}

function resolveLocalRef(rootSchema, ref) {
  if (!ref.startsWith('#/')) {
    throw new Error(`Only local JSON Schema refs are supported: ${ref}`);
  }
  return ref
    .slice(2)
    .split('/')
    .reduce((node, segment) => node?.[segment], rootSchema);
}

function matchesType(value, type) {
  if (Array.isArray(type)) {
    return type.some((item) => matchesType(value, item));
  }
  switch (type) {
    case 'array':
      return Array.isArray(value);
    case 'integer':
      return Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'object':
      return isPlainObject(value);
    case 'string':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    default:
      return true;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
