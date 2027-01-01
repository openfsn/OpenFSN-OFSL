// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/package-api-v2
// OpenFSN 包公开 API catalog v2 扩展元数据（cAbi、permissions、resource、error）类型与严格校验。

import type { PackageConfigDiagnostic } from './errors.js';
import { isPlainObject } from './internal.js';

export type PackageApiCAbiParameterDirection = 'in' | 'out';
export type PackageApiCAbiParameterKind =
  | 'string'
  | 'scalar'
  | 'bytes'
  | 'resource'
  | 'utf8_json'
  | 'callback'
  | 'union'
  | 'pointer';
export type PackageApiCAbiMarshalKind =
  | 'string'
  | 'scalar'
  | 'buffer'
  | 'resource'
  | 'callback'
  | 'union'
  | 'pointer';
export type PackageApiCAbiReturnKind =
  | 'void'
  | 'scalar'
  | 'string'
  | 'bytes'
  | 'utf8_json'
  | 'resource'
  | 'union';
export type PackageApiCAbiAsyncKind = 'sync' | 'async' | 'deferred';
export type PackageApiCAbiOperationResultKind =
  | 'void'
  | 'bytes'
  | 'string'
  | 'json'
  | 'nullable_json'
  | 'scalar'
  | 'resource'
  | 'metadata_payload';
export type PackageApiResourceLifecycleRole = 'create' | 'destroy' | 'use';

export interface PackageApiCAbiParameter {
  name: string;
  cName: string;
  direction: PackageApiCAbiParameterDirection;
  cDecls: string[];
  abiKind: PackageApiCAbiParameterKind;
  marshalKind?: PackageApiCAbiMarshalKind;
  logicalType?: string;
}

export interface PackageApiCAbiReturns {
  abiKind: PackageApiCAbiReturnKind;
  cDecls: string[];
  isOptional?: boolean;
  probeEmptyOutput?: boolean;
}

export interface PackageApiCAbiOperationSymbols {
  handleType: string;
  stateType: string;
  poll: string;
  take: string;
  payloadTake?: string;
  cancel: string;
  destroy: string;
  resultKind: PackageApiCAbiOperationResultKind;
  nullableJson?: boolean;
}

export interface PackageApiCAbiDeferredSymbols {
  start: string;
  requestTake: string;
  complete: string;
  poll: string;
  take: string;
  cancel: string;
  destroy: string;
}

export interface PackageApiCAbiResourceLifecycle {
  role: PackageApiResourceLifecycleRole;
  resource: string;
  cType: string;
  destroyCSymbol?: string;
  ownerCleanupCSymbol?: string;
}

export interface PackageApiCAbi {
  cSymbol: string;
  header?: string;
  prototype?: string;
  contextParameterIndex: number | null;
  parameters: PackageApiCAbiParameter[];
  returns: PackageApiCAbiReturns;
  asyncKind: PackageApiCAbiAsyncKind;
  operationSymbols?: PackageApiCAbiOperationSymbols;
  deferredSymbols?: PackageApiCAbiDeferredSymbols;
  resourceLifecycle?: PackageApiCAbiResourceLifecycle;
}

export interface PackageApiPermissionSelectCase {
  value: string;
  all: string[];
}

export interface PackageApiPermissionSelect {
  parameter: string;
  field: string;
  cases: PackageApiPermissionSelectCase[];
}

export interface PackageApiPermissionRequires {
  all: string[];
  select?: PackageApiPermissionSelect;
}

export interface PackageApiPermissions {
  authorizationRoute?: string;
  requires: PackageApiPermissionRequires;
}

export interface PackageApiResourceMetadata {
  cType: string;
  cTag?: string;
  createCSymbols: string[];
  destroyCSymbol?: string;
  ownerCleanupCSymbol?: string;
}

export interface PackageApiErrorMetadata {
  module: string;
  cMacro: string;
  code: number;
}

const CABI_FIELDS = new Set([
  'cSymbol',
  'header',
  'prototype',
  'contextParameterIndex',
  'parameters',
  'returns',
  'asyncKind',
  'operationSymbols',
  'deferredSymbols',
  'resourceLifecycle',
]);
const CABI_PARAM_FIELDS = new Set([
  'name',
  'cName',
  'direction',
  'cDecls',
  'abiKind',
  'marshalKind',
  'logicalType',
]);
const CABI_RETURNS_FIELDS = new Set(['abiKind', 'cDecls', 'isOptional', 'probeEmptyOutput']);
const CABI_OPERATION_FIELDS = new Set([
  'handleType',
  'stateType',
  'poll',
  'take',
  'payloadTake',
  'cancel',
  'destroy',
  'resultKind',
  'nullableJson',
]);
const CABI_DEFERRED_FIELDS = new Set(['start', 'requestTake', 'complete', 'poll', 'take', 'cancel', 'destroy']);
const CABI_LIFECYCLE_FIELDS = new Set(['role', 'resource', 'cType', 'destroyCSymbol', 'ownerCleanupCSymbol']);
const PERMISSIONS_FIELDS = new Set(['authorizationRoute', 'requires']);
const REQUIRES_FIELDS = new Set(['all', 'select']);
const SELECT_FIELDS = new Set(['parameter', 'field', 'cases']);
const SELECT_CASE_FIELDS = new Set(['value', 'all']);
const RESOURCE_FIELDS = new Set(['cType', 'cTag', 'createCSymbols', 'destroyCSymbol', 'ownerCleanupCSymbol']);
const ERROR_FIELDS = new Set(['module', 'cMacro', 'code']);

const DIRECTION_VALUES = new Set(['in', 'out']);
const PARAM_ABI_KINDS = new Set(['string', 'scalar', 'bytes', 'resource', 'utf8_json', 'callback', 'union', 'pointer']);
const MARSHAL_KINDS = new Set(['string', 'scalar', 'buffer', 'resource', 'callback', 'union', 'pointer']);
const RETURN_ABI_KINDS = new Set(['void', 'scalar', 'string', 'bytes', 'utf8_json', 'resource', 'union']);
const ASYNC_KINDS = new Set(['sync', 'async', 'deferred']);
const OPERATION_RESULT_KINDS = new Set([
  'void',
  'bytes',
  'string',
  'json',
  'nullable_json',
  'scalar',
  'resource',
  'metadata_payload',
]);
const LIFECYCLE_ROLES = new Set(['create', 'destroy', 'use']);
const CALLABLE_KINDS = new Set(['method', 'function']);

export interface V2ValidationHelpers {
  addError: (errors: PackageConfigDiagnostic[], code: string, path: string, message: string) => void;
  hasOnlyFields: (
    value: Record<string, unknown>,
    fields: Set<string>,
    path: string,
    errors: PackageConfigDiagnostic[],
  ) => void;
  requireFields: (
    value: Record<string, unknown>,
    fields: readonly string[],
    path: string,
    errors: PackageConfigDiagnostic[],
  ) => void;
  validText: (value: unknown) => value is string;
  safeCatalogPath: (value: unknown) => value is string;
  validateTextFields: (
    value: Record<string, unknown>,
    fields: readonly string[],
    path: string,
    errors: PackageConfigDiagnostic[],
  ) => void;
}

function validateNonBlankStringArray(
  value: unknown,
  path: string,
  minItems: number,
  errors: PackageConfigDiagnostic[],
  helpers: V2ValidationHelpers,
): void {
  if (!Array.isArray(value) || value.length < minItems) {
    helpers.addError(
      errors,
      'API_VALUE_INVALID',
      path,
      minItems > 0 ? `字段必须包含至少 ${minItems} 个非空字符串` : '字段必须是非空字符串数组',
    );
    return;
  }
  value.forEach((item, index) => {
    if (!helpers.validText(item)) {
      helpers.addError(errors, 'API_VALUE_INVALID', `${path}.${index}`, '数组元素必须是非空字符串');
    }
  });
}

function validateCAbi(
  cAbi: unknown,
  path: string,
  requiresHeader: boolean,
  errors: PackageConfigDiagnostic[],
  helpers: V2ValidationHelpers,
): void {
  if (!isPlainObject(cAbi)) {
    helpers.addError(errors, 'API_VALUE_INVALID', path, 'cAbi 必须是对象');
    return;
  }
  helpers.hasOnlyFields(cAbi, CABI_FIELDS, path, errors);
  helpers.requireFields(cAbi, ['cSymbol', 'contextParameterIndex', 'parameters', 'returns', 'asyncKind'], path, errors);
  helpers.validateTextFields(cAbi, ['cSymbol', 'prototype'], path, errors);

  if (Object.hasOwn(cAbi, 'header')) {
    if (!helpers.safeCatalogPath(cAbi.header)) {
      helpers.addError(errors, 'API_PATH_INVALID', `${path}.header`, 'cAbi.header 必须是包内安全相对路径');
    }
  } else if (requiresHeader) {
    helpers.addError(errors, 'API_FIELD_REQUIRED', `${path}.header`, '包含 C header binding 的符号必须声明 cAbi.header');
  }

  if (Object.hasOwn(cAbi, 'contextParameterIndex')) {
    const idx = cAbi.contextParameterIndex;
    const validIndex = idx === null || (typeof idx === 'number' && Number.isInteger(idx) && idx >= 0);
    if (!validIndex) {
      helpers.addError(errors, 'API_VALUE_INVALID', `${path}.contextParameterIndex`, 'contextParameterIndex 必须是非负整数或 null');
    }
  }

  if (Object.hasOwn(cAbi, 'parameters')) {
    if (!Array.isArray(cAbi.parameters)) {
      helpers.addError(errors, 'API_VALUE_INVALID', `${path}.parameters`, 'cAbi.parameters 必须是数组');
    } else {
      cAbi.parameters.forEach((param, index) => {
        const paramPath = `${path}.parameters.${index}`;
        if (!isPlainObject(param)) {
          helpers.addError(errors, 'API_VALUE_INVALID', paramPath, 'cAbi parameter 必须是对象');
          return;
        }
        helpers.hasOnlyFields(param, CABI_PARAM_FIELDS, paramPath, errors);
        helpers.requireFields(param, ['name', 'cName', 'direction', 'cDecls', 'abiKind'], paramPath, errors);
        helpers.validateTextFields(param, ['name', 'cName', 'logicalType'], paramPath, errors);
        if (Object.hasOwn(param, 'direction') && (typeof param.direction !== 'string' || !DIRECTION_VALUES.has(param.direction))) {
          helpers.addError(errors, 'API_VALUE_INVALID', `${paramPath}.direction`, 'direction 必须是 in 或 out');
        }
        if (Object.hasOwn(param, 'cDecls')) {
          validateNonBlankStringArray(param.cDecls, `${paramPath}.cDecls`, 1, errors, helpers);
        }
        if (Object.hasOwn(param, 'abiKind') && (typeof param.abiKind !== 'string' || !PARAM_ABI_KINDS.has(param.abiKind))) {
          helpers.addError(errors, 'API_VALUE_INVALID', `${paramPath}.abiKind`, 'parameter abiKind 枚举值无效');
        }
        if (Object.hasOwn(param, 'marshalKind') && (typeof param.marshalKind !== 'string' || !MARSHAL_KINDS.has(param.marshalKind))) {
          helpers.addError(errors, 'API_VALUE_INVALID', `${paramPath}.marshalKind`, 'parameter marshalKind 枚举值无效');
        }
      });
    }
  }

  if (Object.hasOwn(cAbi, 'returns')) {
    const returnsPath = `${path}.returns`;
    if (!isPlainObject(cAbi.returns)) {
      helpers.addError(errors, 'API_VALUE_INVALID', returnsPath, 'cAbi.returns 必须是对象');
    } else {
      helpers.hasOnlyFields(cAbi.returns, CABI_RETURNS_FIELDS, returnsPath, errors);
      helpers.requireFields(cAbi.returns, ['abiKind', 'cDecls'], returnsPath, errors);
      if (Object.hasOwn(cAbi.returns, 'abiKind')
          && (typeof cAbi.returns.abiKind !== 'string' || !RETURN_ABI_KINDS.has(cAbi.returns.abiKind))) {
        helpers.addError(errors, 'API_VALUE_INVALID', `${returnsPath}.abiKind`, 'returns.abiKind 枚举值无效');
      }
      if (Object.hasOwn(cAbi.returns, 'cDecls')) {
        validateNonBlankStringArray(cAbi.returns.cDecls, `${returnsPath}.cDecls`, 0, errors, helpers);
      }
      if (Object.hasOwn(cAbi.returns, 'isOptional') && typeof cAbi.returns.isOptional !== 'boolean') {
        helpers.addError(errors, 'API_VALUE_INVALID', `${returnsPath}.isOptional`, 'returns.isOptional 必须是布尔值');
      }
      if (Object.hasOwn(cAbi.returns, 'probeEmptyOutput') && typeof cAbi.returns.probeEmptyOutput !== 'boolean') {
        helpers.addError(errors, 'API_VALUE_INVALID', `${returnsPath}.probeEmptyOutput`, 'returns.probeEmptyOutput 必须是布尔值');
      }
    }
  }

  const asyncKindValid = typeof cAbi.asyncKind === 'string' && ASYNC_KINDS.has(cAbi.asyncKind);
  if (Object.hasOwn(cAbi, 'asyncKind') && !asyncKindValid) {
    helpers.addError(errors, 'API_VALUE_INVALID', `${path}.asyncKind`, 'asyncKind 必须是 sync、async 或 deferred');
  }

  if (Object.hasOwn(cAbi, 'operationSymbols')) {
    const operationPath = `${path}.operationSymbols`;
    if (asyncKindValid && cAbi.asyncKind !== 'async') {
      helpers.addError(errors, 'API_VALUE_INVALID', operationPath, '仅 asyncKind 为 async 时允许声明 operationSymbols');
    }
    if (!isPlainObject(cAbi.operationSymbols)) {
      helpers.addError(errors, 'API_VALUE_INVALID', operationPath, 'operationSymbols 必须是对象');
    } else {
      helpers.hasOnlyFields(cAbi.operationSymbols, CABI_OPERATION_FIELDS, operationPath, errors);
      helpers.requireFields(
        cAbi.operationSymbols,
        ['handleType', 'stateType', 'poll', 'take', 'cancel', 'destroy', 'resultKind'],
        operationPath,
        errors,
      );
      helpers.validateTextFields(
        cAbi.operationSymbols,
        ['handleType', 'stateType', 'poll', 'take', 'payloadTake', 'cancel', 'destroy'],
        operationPath,
        errors,
      );
      if (Object.hasOwn(cAbi.operationSymbols, 'resultKind')
          && (typeof cAbi.operationSymbols.resultKind !== 'string'
            || !OPERATION_RESULT_KINDS.has(cAbi.operationSymbols.resultKind))) {
        helpers.addError(errors, 'API_VALUE_INVALID', `${operationPath}.resultKind`, 'operationSymbols.resultKind 枚举值无效');
      }
      if (Object.hasOwn(cAbi.operationSymbols, 'nullableJson')
          && typeof cAbi.operationSymbols.nullableJson !== 'boolean') {
        helpers.addError(errors, 'API_VALUE_INVALID', `${operationPath}.nullableJson`, 'operationSymbols.nullableJson 必须是布尔值');
      }
    }
  } else if (asyncKindValid && cAbi.asyncKind === 'async') {
    helpers.addError(errors, 'API_FIELD_REQUIRED', `${path}.operationSymbols`, 'asyncKind 为 async 时必须声明 operationSymbols');
  }

  if (Object.hasOwn(cAbi, 'deferredSymbols')) {
    const deferredPath = `${path}.deferredSymbols`;
    if (asyncKindValid && cAbi.asyncKind !== 'deferred') {
      helpers.addError(errors, 'API_VALUE_INVALID', deferredPath, '仅 asyncKind 为 deferred 时允许声明 deferredSymbols');
    }
    if (!isPlainObject(cAbi.deferredSymbols)) {
      helpers.addError(errors, 'API_VALUE_INVALID', deferredPath, 'deferredSymbols 必须是对象');
    } else {
      helpers.hasOnlyFields(cAbi.deferredSymbols, CABI_DEFERRED_FIELDS, deferredPath, errors);
      helpers.requireFields(
        cAbi.deferredSymbols,
        ['start', 'requestTake', 'complete', 'poll', 'take', 'cancel', 'destroy'],
        deferredPath,
        errors,
      );
      helpers.validateTextFields(
        cAbi.deferredSymbols,
        ['start', 'requestTake', 'complete', 'poll', 'take', 'cancel', 'destroy'],
        deferredPath,
        errors,
      );
    }
  } else if (asyncKindValid && cAbi.asyncKind === 'deferred') {
    helpers.addError(errors, 'API_FIELD_REQUIRED', `${path}.deferredSymbols`, 'asyncKind 为 deferred 时必须声明 deferredSymbols');
  }

  if (Object.hasOwn(cAbi, 'resourceLifecycle')) {
    const lifecyclePath = `${path}.resourceLifecycle`;
    if (!isPlainObject(cAbi.resourceLifecycle)) {
      helpers.addError(errors, 'API_VALUE_INVALID', lifecyclePath, 'resourceLifecycle 必须是对象');
    } else {
      helpers.hasOnlyFields(cAbi.resourceLifecycle, CABI_LIFECYCLE_FIELDS, lifecyclePath, errors);
      helpers.requireFields(cAbi.resourceLifecycle, ['role', 'resource', 'cType'], lifecyclePath, errors);
      helpers.validateTextFields(
        cAbi.resourceLifecycle,
        ['resource', 'cType', 'destroyCSymbol', 'ownerCleanupCSymbol'],
        lifecyclePath,
        errors,
      );
      if (Object.hasOwn(cAbi.resourceLifecycle, 'role')
          && (typeof cAbi.resourceLifecycle.role !== 'string' || !LIFECYCLE_ROLES.has(cAbi.resourceLifecycle.role))) {
        helpers.addError(errors, 'API_VALUE_INVALID', `${lifecyclePath}.role`, 'resourceLifecycle.role 必须是 create、destroy 或 use');
      }
    }
  }
}

function validatePermissions(
  permissions: unknown,
  path: string,
  errors: PackageConfigDiagnostic[],
  helpers: V2ValidationHelpers,
): void {
  if (!isPlainObject(permissions)) {
    helpers.addError(errors, 'API_VALUE_INVALID', path, 'permissions 必须是对象');
    return;
  }
  helpers.hasOnlyFields(permissions, PERMISSIONS_FIELDS, path, errors);
  helpers.requireFields(permissions, ['requires'], path, errors);
  helpers.validateTextFields(permissions, ['authorizationRoute'], path, errors);

  if (!Object.hasOwn(permissions, 'requires')) return;
  const requiresPath = `${path}.requires`;
  if (!isPlainObject(permissions.requires)) {
    helpers.addError(errors, 'API_VALUE_INVALID', requiresPath, 'permissions.requires 必须是对象');
    return;
  }
  helpers.hasOnlyFields(permissions.requires, REQUIRES_FIELDS, requiresPath, errors);
  helpers.requireFields(permissions.requires, ['all'], requiresPath, errors);
  if (Object.hasOwn(permissions.requires, 'all')) {
    validateNonBlankStringArray(permissions.requires.all, `${requiresPath}.all`, 0, errors, helpers);
  }
  if (Object.hasOwn(permissions.requires, 'select')) {
    const selectPath = `${requiresPath}.select`;
    const select = permissions.requires.select;
    if (!isPlainObject(select)) {
      helpers.addError(errors, 'API_VALUE_INVALID', selectPath, 'permissions.requires.select 必须是对象');
      return;
    }
    helpers.hasOnlyFields(select, SELECT_FIELDS, selectPath, errors);
    helpers.requireFields(select, ['parameter', 'field', 'cases'], selectPath, errors);
    helpers.validateTextFields(select, ['parameter', 'field'], selectPath, errors);
    if (Object.hasOwn(select, 'cases')) {
      if (!Array.isArray(select.cases) || select.cases.length === 0) {
        helpers.addError(errors, 'API_VALUE_INVALID', `${selectPath}.cases`, 'select.cases 必须是非空数组');
      } else {
        select.cases.forEach((entry, index) => {
          const casePath = `${selectPath}.cases.${index}`;
          if (!isPlainObject(entry)) {
            helpers.addError(errors, 'API_VALUE_INVALID', casePath, 'select.cases 元素必须是对象');
            return;
          }
          helpers.hasOnlyFields(entry, SELECT_CASE_FIELDS, casePath, errors);
          helpers.requireFields(entry, ['value', 'all'], casePath, errors);
          helpers.validateTextFields(entry, ['value'], casePath, errors);
          if (Object.hasOwn(entry, 'all')) {
            validateNonBlankStringArray(entry.all, `${casePath}.all`, 0, errors, helpers);
          }
        });
      }
    }
  }
}

function validateResourceMetadata(
  resource: unknown,
  path: string,
  errors: PackageConfigDiagnostic[],
  helpers: V2ValidationHelpers,
): void {
  if (!isPlainObject(resource)) {
    helpers.addError(errors, 'API_VALUE_INVALID', path, 'resource 必须是对象');
    return;
  }
  helpers.hasOnlyFields(resource, RESOURCE_FIELDS, path, errors);
  helpers.requireFields(resource, ['cType', 'createCSymbols'], path, errors);
  helpers.validateTextFields(resource, ['cType', 'cTag', 'destroyCSymbol', 'ownerCleanupCSymbol'], path, errors);
  if (Object.hasOwn(resource, 'createCSymbols')) {
    validateNonBlankStringArray(resource.createCSymbols, `${path}.createCSymbols`, 0, errors, helpers);
  }
}

function validateErrorMetadata(
  errorMeta: unknown,
  path: string,
  errors: PackageConfigDiagnostic[],
  helpers: V2ValidationHelpers,
): void {
  if (!isPlainObject(errorMeta)) {
    helpers.addError(errors, 'API_VALUE_INVALID', path, 'error 必须是对象');
    return;
  }
  helpers.hasOnlyFields(errorMeta, ERROR_FIELDS, path, errors);
  helpers.requireFields(errorMeta, ['module', 'cMacro', 'code'], path, errors);
  helpers.validateTextFields(errorMeta, ['module', 'cMacro'], path, errors);
  if (Object.hasOwn(errorMeta, 'code') && (typeof errorMeta.code !== 'number' || !Number.isInteger(errorMeta.code))) {
    helpers.addError(errors, 'API_VALUE_INVALID', `${path}.code`, 'error.code 必须是整数');
  }
}

export function validateV2SymbolExtensions(
  symbol: Record<string, unknown>,
  symbolPath: string,
  cHeaderBindingIds: Set<string>,
  errors: PackageConfigDiagnostic[],
  helpers: V2ValidationHelpers,
): void {
  const kind = typeof symbol.kind === 'string' ? symbol.kind : '';
  const hasCHeaderBinding = Array.isArray(symbol.bindings) && symbol.bindings.some((reference) => (
    isPlainObject(reference) && typeof reference.id === 'string' && cHeaderBindingIds.has(reference.id)
  ));

  if (Object.hasOwn(symbol, 'cAbi')) {
    if (kind && !CALLABLE_KINDS.has(kind)) {
      helpers.addError(errors, 'API_VALUE_INVALID', `${symbolPath}.cAbi`, 'cAbi 仅允许用于 method 或 function 符号');
    }
    validateCAbi(symbol.cAbi, `${symbolPath}.cAbi`, hasCHeaderBinding, errors, helpers);
  }
  if (Object.hasOwn(symbol, 'permissions')) {
    if (kind && !CALLABLE_KINDS.has(kind)) {
      helpers.addError(errors, 'API_VALUE_INVALID', `${symbolPath}.permissions`, 'permissions 仅允许用于 method 或 function 符号');
    }
    validatePermissions(symbol.permissions, `${symbolPath}.permissions`, errors, helpers);
  }
  if (Object.hasOwn(symbol, 'resource')) {
    if (kind && kind !== 'resource') {
      helpers.addError(errors, 'API_VALUE_INVALID', `${symbolPath}.resource`, 'resource 元数据仅允许用于 kind=resource 符号');
    }
    validateResourceMetadata(symbol.resource, `${symbolPath}.resource`, errors, helpers);
  }
  if (Object.hasOwn(symbol, 'error')) {
    if (kind && kind !== 'error') {
      helpers.addError(errors, 'API_VALUE_INVALID', `${symbolPath}.error`, 'error 元数据仅允许用于 kind=error 符号');
    }
    validateErrorMetadata(symbol.error, `${symbolPath}.error`, errors, helpers);
  }
}
