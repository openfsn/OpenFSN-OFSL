// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/package-api-v2
// OpenFSN 包公开 API catalog v1/v2 双读校验、安全加载及归属验证（含 targetSupport 与 v2 C ABI 内联元数据）。

import { lstatSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

import {
  validateV2SymbolExtensions,
  type PackageApiCAbi,
  type PackageApiCAbiAsyncKind,
  type PackageApiCAbiDeferredSymbols,
  type PackageApiCAbiMarshalKind,
  type PackageApiCAbiOperationResultKind,
  type PackageApiCAbiOperationSymbols,
  type PackageApiCAbiParameter,
  type PackageApiCAbiParameterDirection,
  type PackageApiCAbiParameterKind,
  type PackageApiCAbiResourceLifecycle,
  type PackageApiCAbiReturnKind,
  type PackageApiCAbiReturns,
  type PackageApiErrorMetadata,
  type PackageApiPermissionRequires,
  type PackageApiPermissionSelect,
  type PackageApiPermissionSelectCase,
  type PackageApiPermissions,
  type PackageApiResourceLifecycleRole,
  type PackageApiResourceMetadata,
} from './apiCatalogV2.js';
import { PackageConfigError, type PackageConfigDiagnostic } from './errors.js';
import { isPathInside, isPlainObject, isStrictSemVer, readRegularFile } from './internal.js';

export type {
  PackageApiCAbi,
  PackageApiCAbiAsyncKind,
  PackageApiCAbiDeferredSymbols,
  PackageApiCAbiMarshalKind,
  PackageApiCAbiOperationResultKind,
  PackageApiCAbiOperationSymbols,
  PackageApiCAbiParameter,
  PackageApiCAbiParameterDirection,
  PackageApiCAbiParameterKind,
  PackageApiCAbiResourceLifecycle,
  PackageApiCAbiReturnKind,
  PackageApiCAbiReturns,
  PackageApiErrorMetadata,
  PackageApiPermissionRequires,
  PackageApiPermissionSelect,
  PackageApiPermissionSelectCase,
  PackageApiPermissions,
  PackageApiResourceLifecycleRole,
  PackageApiResourceMetadata,
};

export const TARGET_SUPPORT_PLATFORMS = ['windows', 'linux', 'macos', 'web', 'android', 'ios'] as const;
export type PackageTargetSupportPlatform = (typeof TARGET_SUPPORT_PLATFORMS)[number];
export type PackageTargetSupportMode = 'supported' | 'degraded' | 'gateway' | 'unsupported';
export type PackageTargetWebSupport = PackageTargetSupportMode;

export interface PackageApiTargetSupport {
  windows?: PackageTargetSupportMode;
  linux?: PackageTargetSupportMode;
  macos?: PackageTargetSupportMode;
  web: PackageTargetSupportMode;
  android?: PackageTargetSupportMode;
  ios?: PackageTargetSupportMode;
  windowsReason?: string;
  linuxReason?: string;
  macosReason?: string;
  webReason?: string;
  androidReason?: string;
  iosReason?: string;
}

export interface PackageApiBinding {
  id: string;
  language?: string;
  format: string;
  runtime?: string;
  entry: string;
}

export interface PackageApiSymbolBinding {
  id: string;
  name: string;
  declaration?: string;
}

export interface PackageApiSymbol {
  id: string;
  kind: string;
  name: string;
  owner?: string;
  summary?: string;
  targetSupport?: PackageApiTargetSupport;
  cAbi?: PackageApiCAbi;
  permissions?: PackageApiPermissions;
  resource?: PackageApiResourceMetadata;
  error?: PackageApiErrorMetadata;
  bindings: PackageApiSymbolBinding[];
}

export interface PackageApiInclude {
  category: string;
  file: string;
}

export interface PackageApiIdentity {
  name: string;
  version: string;
}

export type PackageApiSchemaVersion = 1 | 2;

export interface PackageApiCatalog {
  schemaVersion: PackageApiSchemaVersion;
  package: PackageApiIdentity;
  bindings: PackageApiBinding[];
  symbols: PackageApiSymbol[];
  includes: PackageApiInclude[];
}

export interface PackageApiFragment {
  schemaVersion: PackageApiSchemaVersion;
  symbols: PackageApiSymbol[];
}

export interface ValidatePackageApiOptions {
  packageMetadata?: PackageApiIdentity;
  fragments?: Record<string, unknown>;
}

export interface ValidatePackageApiResult {
  valid: boolean;
  errors: PackageConfigDiagnostic[];
  warnings: PackageConfigDiagnostic[];
}

export interface LoadPackageApiOptions {
  packageRoot?: string;
  apiPath?: string;
  packageMetadata?: PackageApiIdentity;
}

export interface LoadedPackageApi {
  catalog: PackageApiCatalog;
  symbols: PackageApiSymbol[];
  warnings: PackageConfigDiagnostic[];
}

export interface PackageApiOwnershipFile {
  path: string;
  sha256: string;
}

export interface PackageApiOwnershipManifest {
  schemaVersion: 1;
  producer: string;
  apiPath: string;
  package: PackageApiIdentity;
  files: PackageApiOwnershipFile[];
}

export interface VerifyPackageApiOwnershipOptions {
  packageRoot?: string;
  apiPath?: string;
  packageMetadata?: PackageApiIdentity;
  manifest?: unknown;
  producer?: string;
}

const CATALOG_FIELDS = new Set(['schemaVersion', 'package', 'bindings', 'symbols', 'includes']);
const FRAGMENT_FIELDS = new Set(['schemaVersion', 'symbols']);
const PACKAGE_FIELDS = new Set(['name', 'version']);
const BINDING_FIELDS = new Set(['id', 'language', 'format', 'runtime', 'entry']);
const V1_SYMBOL_FIELDS = new Set(['id', 'kind', 'name', 'owner', 'summary', 'bindings', 'targetSupport']);
const V2_SYMBOL_FIELDS = new Set([
  'id',
  'kind',
  'name',
  'owner',
  'summary',
  'bindings',
  'targetSupport',
  'cAbi',
  'permissions',
  'resource',
  'error',
]);
const SYMBOL_BINDING_FIELDS = new Set(['id', 'name', 'declaration']);
const TARGET_SUPPORT_FIELDS = new Set<string>([
  ...TARGET_SUPPORT_PLATFORMS,
  ...TARGET_SUPPORT_PLATFORMS.map((platform) => `${platform}Reason`),
]);
const TARGET_SUPPORT_MODE_VALUES = new Set(['supported', 'degraded', 'gateway', 'unsupported']);
const INCLUDE_FIELDS = new Set(['category', 'file']);
const PACKAGE_NAME = /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/u;
const RESERVED_PATH_SEGMENT = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/iu;

function errorCodeOf(error: unknown): string | undefined {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function addError(
  errors: PackageConfigDiagnostic[],
  code: string,
  path: string,
  message: string,
): void {
  errors.push({ code, path, message });
}

function hasOnlyFields(
  value: Record<string, unknown>,
  fields: Set<string>,
  path: string,
  errors: PackageConfigDiagnostic[],
): void {
  for (const key of Object.keys(value)) {
    if (!fields.has(key)) addError(errors, 'API_FIELD_UNKNOWN', path ? `${path}.${key}` : key, '存在未知 API catalog 字段');
  }
}

function requireFields(
  value: Record<string, unknown>,
  fields: readonly string[],
  path: string,
  errors: PackageConfigDiagnostic[],
): void {
  for (const key of fields) {
    if (!Object.hasOwn(value, key)) addError(errors, 'API_FIELD_REQUIRED', path ? `${path}.${key}` : key, '缺少必需 API catalog 字段');
  }
}

function validText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function safeCatalogPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\\')) return false;
  if (value.startsWith('/') || /^[A-Za-z]:/u.test(value) || /[\u0000-\u001f<>:"|?*]/u.test(value)) return false;
  return value.split('/').every((segment) => (
    segment.length > 0
    && segment !== '.'
    && segment !== '..'
    && !/[. ]$/u.test(segment)
    && !RESERVED_PATH_SEGMENT.test(segment)
  ));
}

function validateTextFields(
  value: Record<string, unknown>,
  fields: readonly string[],
  path: string,
  errors: PackageConfigDiagnostic[],
): void {
  for (const field of fields) {
    if (Object.hasOwn(value, field) && !validText(value[field])) {
      addError(errors, 'API_VALUE_INVALID', `${path}.${field}`, '字段必须是非空字符串');
    }
  }
}

function validateTargetSupport(
  targetSupport: unknown,
  path: string,
  errors: PackageConfigDiagnostic[],
): void {
  if (!isPlainObject(targetSupport)) {
    addError(errors, 'API_VALUE_INVALID', path, 'targetSupport 必须是对象');
    return;
  }
  hasOnlyFields(targetSupport, TARGET_SUPPORT_FIELDS, path, errors);
  requireFields(targetSupport, ['web'], path, errors);

  for (const platform of TARGET_SUPPORT_PLATFORMS) {
    const hasPlatform = Object.hasOwn(targetSupport, platform);
    const modeValue = targetSupport[platform];
    const hasValidMode = hasPlatform
      && typeof modeValue === 'string'
      && TARGET_SUPPORT_MODE_VALUES.has(modeValue);
    if (hasPlatform && !hasValidMode) {
      addError(errors, 'API_VALUE_INVALID', `${path}.${platform}`, `targetSupport.${platform} 必须是 supported|degraded|gateway|unsupported`);
    }
    const effectiveMode = hasPlatform ? modeValue : 'supported';
    const reasonKey = `${platform}Reason`;
    if (Object.hasOwn(targetSupport, reasonKey)) {
      const reason = targetSupport[reasonKey];
      if (!validText(reason) || /[\r\n]/.test(reason) || Buffer.byteLength(reason, 'utf8') > 256) {
        addError(errors, 'API_VALUE_INVALID', `${path}.${reasonKey}`, `targetSupport.${reasonKey} 必须是 1..256 UTF-8 字节的单行非空字符串`);
      } else if ((!hasPlatform || hasValidMode) && effectiveMode === 'supported') {
        addError(errors, 'API_VALUE_INVALID', `${path}.${reasonKey}`, `${platform} 为 supported 时不得携带冗余 targetSupport.${reasonKey}`);
      }
    } else if (hasValidMode && effectiveMode !== 'supported') {
      addError(errors, 'API_FIELD_REQUIRED', `${path}.${reasonKey}`, `${platform} 非 supported 时必须声明 targetSupport.${reasonKey}`);
    }
  }
}

function validateSymbols(
  symbols: unknown,
  path: string,
  schemaVersion: PackageApiSchemaVersion,
  bindingIds: Set<string>,
  cHeaderBindingIds: Set<string>,
  symbolIds: Set<string>,
  errors: PackageConfigDiagnostic[],
): void {
  if (!Array.isArray(symbols)) {
    addError(errors, 'API_VALUE_INVALID', path, 'symbols 必须是数组');
    return;
  }

  const allowedSymbolFields = schemaVersion === 2 ? V2_SYMBOL_FIELDS : V1_SYMBOL_FIELDS;
  const v2Helpers = {
    addError,
    hasOnlyFields,
    requireFields,
    validText,
    safeCatalogPath,
    validateTextFields,
  };

  symbols.forEach((symbol, index) => {
    const symbolPath = `${path}.${index}`;
    if (!isPlainObject(symbol)) {
      addError(errors, 'API_VALUE_INVALID', symbolPath, 'symbol 必须是对象');
      return;
    }
    hasOnlyFields(symbol, allowedSymbolFields, symbolPath, errors);
    requireFields(symbol, ['id', 'kind', 'name', 'bindings'], symbolPath, errors);
    validateTextFields(symbol, ['id', 'kind', 'name', 'owner', 'summary'], symbolPath, errors);
    if (Object.hasOwn(symbol, 'targetSupport')) {
      validateTargetSupport(symbol.targetSupport, `${symbolPath}.targetSupport`, errors);
    }
    if (validText(symbol.id)) {
      if (symbolIds.has(symbol.id)) addError(errors, 'API_SYMBOL_ID_DUPLICATE', `${symbolPath}.id`, 'symbol id 必须全局唯一');
      symbolIds.add(symbol.id);
    }
    if (!Array.isArray(symbol.bindings) || symbol.bindings.length === 0) {
      addError(errors, 'API_VALUE_INVALID', `${symbolPath}.bindings`, 'bindings 必须是非空数组');
    } else {
      const referencedIds = new Set<string>();
      symbol.bindings.forEach((reference, referenceIndex) => {
        const referencePath = `${symbolPath}.bindings.${referenceIndex}`;
        if (!isPlainObject(reference)) {
          addError(errors, 'API_VALUE_INVALID', referencePath, 'symbol binding 必须是对象');
          return;
        }
        hasOnlyFields(reference, SYMBOL_BINDING_FIELDS, referencePath, errors);
        requireFields(reference, ['id', 'name'], referencePath, errors);
        validateTextFields(reference, ['id', 'name'], referencePath, errors);
        if (validText(reference.id)) {
          if (referencedIds.has(reference.id)) {
            addError(errors, 'API_BINDING_REFERENCE_DUPLICATE', `${referencePath}.id`, '同一 symbol 不得重复引用 binding');
          }
          referencedIds.add(reference.id);
          if (!bindingIds.has(reference.id)) {
            addError(errors, 'API_BINDING_REFERENCE_INVALID', `${referencePath}.id`, 'symbol 引用了未声明的 binding');
          }
        }
        if (Object.hasOwn(reference, 'declaration') && !safeCatalogPath(reference.declaration)) {
          addError(errors, 'API_PATH_INVALID', `${referencePath}.declaration`, '声明文件必须是包内安全相对路径');
        }
      });
    }
    if (schemaVersion === 2) {
      validateV2SymbolExtensions(symbol, symbolPath, cHeaderBindingIds, errors, v2Helpers);
    }
  });
}

function validatePackageIdentity(
  value: unknown,
  path: string,
  errors: PackageConfigDiagnostic[],
): value is PackageApiIdentity {
  if (!isPlainObject(value)) {
    addError(errors, 'API_VALUE_INVALID', path, 'package 必须是对象');
    return false;
  }
  hasOnlyFields(value, PACKAGE_FIELDS, path, errors);
  requireFields(value, ['name', 'version'], path, errors);
  const nameValid = typeof value.name === 'string' && PACKAGE_NAME.test(value.name);
  if (!nameValid) addError(errors, 'API_PACKAGE_IDENTITY_INVALID', `${path}.name`, 'package name 必须是小写 scoped package 名称');
  if (!isStrictSemVer(value.version)) addError(errors, 'API_PACKAGE_IDENTITY_INVALID', `${path}.version`, 'package version 必须符合严格 SemVer');
  return nameValid && isStrictSemVer(value.version);
}

function compareIdentity(
  actual: PackageApiIdentity,
  expected: unknown,
  path: string,
  errors: PackageConfigDiagnostic[],
): void {
  if (!isPlainObject(expected) || typeof expected.name !== 'string' || !PACKAGE_NAME.test(expected.name) || !isStrictSemVer(expected.version)) {
    addError(errors, 'API_PACKAGE_IDENTITY_INVALID', path, '必须提供有效 package name 与严格 SemVer version');
    return;
  }
  if (actual.name !== expected.name || actual.version !== expected.version) {
    addError(errors, 'API_PACKAGE_IDENTITY_MISMATCH', path, 'catalog package 身份必须与真实包元数据完全一致');
  }
}

export function validatePackageApi(
  value: unknown,
  { packageMetadata, fragments }: ValidatePackageApiOptions = {},
): ValidatePackageApiResult {
  const errors: PackageConfigDiagnostic[] = [];
  const warnings: PackageConfigDiagnostic[] = [];
  if (!isPlainObject(value)) {
    addError(errors, 'API_TYPE_INVALID', '', 'API catalog 必须是 JSON 对象');
    return { valid: false, errors, warnings };
  }

  hasOnlyFields(value, CATALOG_FIELDS, '', errors);
  requireFields(value, ['schemaVersion', 'package', 'bindings', 'symbols', 'includes'], '', errors);
  const schemaVersionValid = value.schemaVersion === 1 || value.schemaVersion === 2;
  if (!schemaVersionValid) {
    addError(errors, 'API_SCHEMA_VERSION_UNSUPPORTED', 'schemaVersion', 'schemaVersion 必须为 1 或 2');
  }
  const effectiveSchemaVersion: PackageApiSchemaVersion = value.schemaVersion === 2 ? 2 : 1;
  const identityValid = validatePackageIdentity(value.package, 'package', errors);
  if (identityValid && packageMetadata !== undefined) {
    compareIdentity(value.package as unknown as PackageApiIdentity, packageMetadata, 'package', errors);
  }

  const bindingIds = new Set<string>();
  const cHeaderBindingIds = new Set<string>();
  if (!Array.isArray(value.bindings) || value.bindings.length === 0) {
    addError(errors, 'API_VALUE_INVALID', 'bindings', 'bindings 必须是非空数组');
  } else {
    value.bindings.forEach((binding, index) => {
      const path = `bindings.${index}`;
      if (!isPlainObject(binding)) {
        addError(errors, 'API_VALUE_INVALID', path, 'binding 必须是对象');
        return;
      }
      hasOnlyFields(binding, BINDING_FIELDS, path, errors);
      requireFields(binding, ['id', 'format', 'entry'], path, errors);
      validateTextFields(binding, ['id', 'language', 'format', 'runtime'], path, errors);
      if (binding.language === 'wasm') {
        addError(errors, 'API_BINDING_LANGUAGE_INVALID', `${path}.language`, 'wasm binding 不得声明 language 字段');
      }
      if (validText(binding.id)) {
        if (bindingIds.has(binding.id)) addError(errors, 'API_BINDING_ID_DUPLICATE', `${path}.id`, 'binding id 必须唯一');
        bindingIds.add(binding.id);
        if (binding.language === 'c' && binding.format === 'header') {
          cHeaderBindingIds.add(binding.id);
        }
      }
      if (!safeCatalogPath(binding.entry)) addError(errors, 'API_PATH_INVALID', `${path}.entry`, 'binding entry 必须是包内安全相对路径');
    });
  }

  const symbolIds = new Set<string>();
  validateSymbols(value.symbols, 'symbols', effectiveSchemaVersion, bindingIds, cHeaderBindingIds, symbolIds, errors);

  const includedFiles = new Set<string>();
  const referencedFragments = new Set<string>();
  if (!Array.isArray(value.includes)) {
    addError(errors, 'API_VALUE_INVALID', 'includes', 'includes 必须是数组');
  } else {
    value.includes.forEach((include, index) => {
      const path = `includes.${index}`;
      if (!isPlainObject(include)) {
        addError(errors, 'API_VALUE_INVALID', path, 'include 必须是对象');
        return;
      }
      hasOnlyFields(include, INCLUDE_FIELDS, path, errors);
      requireFields(include, ['category', 'file'], path, errors);
      validateTextFields(include, ['category'], path, errors);
      if (!safeCatalogPath(include.file)) {
        addError(errors, 'API_PATH_INVALID', `${path}.file`, 'fragment 路径必须是 API 入口目录内安全相对路径');
        return;
      }
      const normalizedFile = include.file.toLowerCase();
      if (includedFiles.has(normalizedFile)) {
        addError(errors, 'API_FRAGMENT_FILE_DUPLICATE', `${path}.file`, 'fragment 文件不得重复引用');
      }
      includedFiles.add(normalizedFile);
      referencedFragments.add(include.file);
      if (!isPlainObject(fragments) || !Object.hasOwn(fragments, include.file)) {
        addError(errors, 'API_FRAGMENT_NOT_FOUND', `${path}.file`, '缺少显式引用的 API fragment 文档');
      }
    });
  }

  if (fragments !== undefined && !isPlainObject(fragments)) {
    addError(errors, 'API_FRAGMENTS_INVALID', 'fragments', 'fragments 必须是文件名到 JSON 文档的对象映射');
  } else if (isPlainObject(fragments)) {
    for (const [file, fragment] of Object.entries(fragments)) {
      if (!referencedFragments.has(file)) {
        addError(errors, 'API_FRAGMENT_UNREFERENCED', `fragments.${file}`, '不允许提供未被 includes 引用的 fragment');
      }
      if (!isPlainObject(fragment)) {
        addError(errors, 'API_VALUE_INVALID', `fragments.${file}`, 'fragment 必须是 JSON 对象');
        continue;
      }
      if (Object.hasOwn(fragment, 'includes')) {
        addError(errors, 'API_FRAGMENT_NESTED', `fragments.${file}.includes`, 'fragment 不允许继续引用其他 fragment');
      }
      hasOnlyFields(fragment, FRAGMENT_FIELDS, `fragments.${file}`, errors);
      requireFields(fragment, ['schemaVersion', 'symbols'], `fragments.${file}`, errors);
      const fragmentVersionValid = schemaVersionValid
        ? fragment.schemaVersion === effectiveSchemaVersion
        : (fragment.schemaVersion === 1 || fragment.schemaVersion === 2);
      if (!fragmentVersionValid) {
        addError(
          errors,
          'API_SCHEMA_VERSION_UNSUPPORTED',
          `fragments.${file}.schemaVersion`,
          schemaVersionValid
            ? `fragment schemaVersion 必须与根 catalog 一致（${effectiveSchemaVersion}）`
            : 'fragment schemaVersion 必须为 1 或 2',
        );
      }
      const fragmentVersion: PackageApiSchemaVersion = fragment.schemaVersion === 2
        ? 2
        : fragment.schemaVersion === 1
          ? 1
          : effectiveSchemaVersion;
      validateSymbols(
        fragment.symbols,
        `fragments.${file}.symbols`,
        fragmentVersion,
        bindingIds,
        cHeaderBindingIds,
        symbolIds,
        errors,
      );
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

function absoluteDirectory(packageRoot: unknown): string | null {
  if (typeof packageRoot !== 'string' || !isAbsolute(packageRoot)) return null;
  try {
    const canonical = realpathSync(packageRoot);
    return statSync(canonical).isDirectory() ? canonical : null;
  } catch {
    return null;
  }
}

function samePath(first: string, second: string): boolean {
  return isPathInside(first, second) && isPathInside(second, first);
}

function resolveCatalogFile(
  packageRoot: string,
  baseDirectory: string,
  relativePath: string,
  diagnosticPath: string,
  errors: PackageConfigDiagnostic[],
  missingCode: string,
  allowedRoot: string = packageRoot,
): string | null {
  if (!safeCatalogPath(relativePath)) {
    addError(errors, 'API_PATH_INVALID', diagnosticPath, '文件路径必须是包内安全相对路径');
    return null;
  }
  const ordinary = resolveOrdinaryCatalogFile(packageRoot, baseDirectory, relativePath, diagnosticPath, errors, missingCode, allowedRoot);
  if (ordinary !== undefined) return ordinary;
  return resolveLinkedCatalogFile(packageRoot, baseDirectory, relativePath, diagnosticPath, errors, missingCode, allowedRoot);
}

function resolveOrdinaryCatalogFile(
  packageRoot: string,
  baseDirectory: string,
  relativePath: string,
  diagnosticPath: string,
  errors: PackageConfigDiagnostic[],
  missingCode: string,
  allowedRoot: string,
): string | null | undefined {
  let current = baseDirectory;
  const segments = relativePath.split('/');
  for (let index = 0; index < segments.length; index += 1) {
    current = join(current, segments[index]);
    let info;
    try {
      info = lstatSync(current);
    } catch (error) {
      const code = errorCodeOf(error);
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        addError(errors, missingCode, diagnosticPath, '包内引用文件不存在');
      } else {
        addError(errors, 'API_PATH_INSPECTION_FAILED', diagnosticPath, '无法检查包内路径');
      }
      return null;
    }
    if (info.isSymbolicLink()) return undefined;
    if (index < segments.length - 1 && !info.isDirectory()) {
      addError(errors, 'API_PATH_NOT_DIRECTORY', diagnosticPath, '包内引用路径的中间项必须是目录');
      return null;
    }
    if (index === segments.length - 1 && !info.isFile()) {
      addError(errors, 'API_ENTRY_NOT_FILE', diagnosticPath, '包内引用项必须是普通文件');
      return null;
    }
  }

  let canonical: string;
  try {
    canonical = process.platform === 'win32' ? realpathSync.native(current) : realpathSync(current);
  } catch {
    addError(errors, 'API_PATH_LINK_INVALID', diagnosticPath, '包内路径包含无法解析的 symlink/Junction');
    return null;
  }
  if (!isPathInside(packageRoot, canonical) || !isPathInside(allowedRoot, canonical)) {
    addError(errors, 'API_PATH_LINK_ESCAPE', diagnosticPath, 'symlink/Junction 不得越出当前 API 路径根');
    return null;
  }
  // 每次引用都重新检查；检查期间出现链接时仍走逐段解析，禁止复用成功结果。
  if (!samePath(current, canonical)) return undefined;
  try {
    if (!statSync(current).isFile()) {
      addError(errors, 'API_ENTRY_NOT_FILE', diagnosticPath, '包内引用项必须是普通文件');
      return null;
    }
  } catch {
    addError(errors, missingCode, diagnosticPath, '包内引用文件不存在');
    return null;
  }
  return current;
}

function resolveLinkedCatalogFile(
  packageRoot: string,
  baseDirectory: string,
  relativePath: string,
  diagnosticPath: string,
  errors: PackageConfigDiagnostic[],
  missingCode: string,
  allowedRoot: string,
): string | null {
  let current = baseDirectory;
  const segments = relativePath.split('/');
  for (let index = 0; index < segments.length; index += 1) {
    const candidate = join(current, segments[index]);
    let info;
    try {
      info = lstatSync(candidate);
    } catch (error) {
      const code = errorCodeOf(error);
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        addError(errors, missingCode, diagnosticPath, '包内引用文件不存在');
      } else {
        addError(errors, 'API_PATH_INSPECTION_FAILED', diagnosticPath, '无法检查包内路径');
      }
      return null;
    }

    let canonical: string;
    try {
      canonical = process.platform === 'win32' ? realpathSync.native(candidate) : realpathSync(candidate);
    } catch {
      addError(errors, 'API_PATH_LINK_INVALID', diagnosticPath, '包内路径包含无法解析的 symlink/Junction');
      return null;
    }
    const linked = info.isSymbolicLink() || !samePath(candidate, canonical);
    if (linked && (!isPathInside(packageRoot, canonical) || !isPathInside(allowedRoot, canonical))) {
      addError(errors, 'API_PATH_LINK_ESCAPE', diagnosticPath, 'symlink/Junction 不得越出当前 API 路径根');
      return null;
    }
    current = linked ? canonical : candidate;
    if (index < segments.length - 1) {
      try {
        if (!statSync(current).isDirectory()) {
          addError(errors, 'API_PATH_NOT_DIRECTORY', diagnosticPath, '包内引用路径的中间项必须是目录');
          return null;
        }
      } catch {
        addError(errors, 'API_PATH_INSPECTION_FAILED', diagnosticPath, '无法检查包内路径目录');
        return null;
      }
    }
  }
  try {
    if (!statSync(current).isFile()) {
      addError(errors, 'API_ENTRY_NOT_FILE', diagnosticPath, '包内引用项必须是普通文件');
      return null;
    }
  } catch {
    addError(errors, missingCode, diagnosticPath, '包内引用文件不存在');
    return null;
  }
  return current;
}

function readJsonFile(
  filename: string,
  diagnosticPath: string,
  errors: PackageConfigDiagnostic[],
  invalidCode: string,
): unknown {
  let contents: string;
  try {
    contents = readRegularFile(filename).toString('utf8');
  } catch (error) {
    const code = errorCodeOf(error) === 'CONFIG_SOURCE_FILE_INVALID' ? 'API_PATH_LINK_ESCAPE' : 'API_READ_FAILED';
    addError(errors, code, diagnosticPath, '无法安全读取包内 API JSON 文件');
    return null;
  }
  try {
    return JSON.parse(contents);
  } catch {
    addError(errors, invalidCode, diagnosticPath, '包内 API JSON 文件格式无效');
    return null;
  }
}

function readPackageIdentity(
  packageRoot: string,
  suppliedMetadata: unknown,
  errors: PackageConfigDiagnostic[],
): PackageApiIdentity | null {
  const packageJson = join(packageRoot, 'package.json');
  let actualMetadata: PackageApiIdentity | undefined;
  let packageJsonExists = false;
  try {
    lstatSync(packageJson);
    packageJsonExists = true;
  } catch (error) {
    const code = errorCodeOf(error);
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      addError(errors, 'API_PACKAGE_METADATA_INVALID', 'package.json', '无法检查 package.json 身份文件');
      return null;
    }
  }
  if (packageJsonExists) {
    try {
      const info = lstatSync(packageJson);
      if (info.isSymbolicLink() || !info.isFile()) {
        addError(errors, 'API_PACKAGE_METADATA_INVALID', 'package.json', '包身份来源必须是 package 根目录的普通 package.json');
        return null;
      }
      const parsed = JSON.parse(readRegularFile(packageJson).toString('utf8')) as { name?: unknown; version?: unknown };
      actualMetadata = { name: parsed.name as string, version: parsed.version as string };
    } catch {
      addError(errors, 'API_PACKAGE_METADATA_INVALID', 'package.json', '无法读取 package.json 中的真实包身份');
      return null;
    }
    if (!isPlainObject(actualMetadata)
        || typeof actualMetadata.name !== 'string'
        || !PACKAGE_NAME.test(actualMetadata.name)
        || !isStrictSemVer(actualMetadata.version)) {
      addError(errors, 'API_PACKAGE_METADATA_INVALID', 'package.json', 'package.json 必须提供有效 name 与严格 SemVer version');
      return null;
    }
    if (suppliedMetadata !== undefined) compareIdentity(actualMetadata, suppliedMetadata, 'packageMetadata', errors);
    return actualMetadata;
  }
  if (suppliedMetadata === undefined) {
    addError(errors, 'API_PACKAGE_IDENTITY_REQUIRED', 'packageMetadata', '没有 package.json 时必须显式提供真实包身份');
    return null;
  }
  if (!isPlainObject(suppliedMetadata)
      || typeof suppliedMetadata.name !== 'string'
      || !PACKAGE_NAME.test(suppliedMetadata.name)
      || !isStrictSemVer(suppliedMetadata.version)) {
    addError(errors, 'API_PACKAGE_IDENTITY_INVALID', 'packageMetadata', '必须提供有效 package name 与严格 SemVer version');
    return null;
  }
  return { name: suppliedMetadata.name, version: suppliedMetadata.version };
}

function wasmExports(
  filename: string,
  bindingId: string,
  errors: PackageConfigDiagnostic[],
): Map<string, string> | null {
  try {
    const module = new WebAssembly.Module(new Uint8Array(readRegularFile(filename)));
    return new Map(WebAssembly.Module.exports(module).map((item) => [item.name, item.kind]));
  } catch {
    addError(errors, 'API_WASM_INVALID', `bindings.${bindingId}.entry`, 'WASM entry 不是有效的 WebAssembly 模块');
    return null;
  }
}

export function loadPackageApi({
  packageRoot,
  apiPath = 'docs/api/base.api.json',
  packageMetadata,
}: LoadPackageApiOptions = {}): LoadedPackageApi {
  const errors: PackageConfigDiagnostic[] = [];
  const canonicalRoot = absoluteDirectory(packageRoot);
  if (canonicalRoot === null) {
    throw new PackageConfigError([{
      code: 'API_PACKAGE_ROOT_INVALID',
      path: 'packageRoot',
      message: 'packageRoot 必须是显式绝对现有目录',
    }], 'API catalog 无效');
  }

  const identity = readPackageIdentity(canonicalRoot, packageMetadata, errors);
  const baseFile = resolveCatalogFile(
    canonicalRoot,
    canonicalRoot,
    apiPath,
    'apiPath',
    errors,
    'API_CATALOG_NOT_FOUND',
  );
  const rootCatalog = baseFile === null ? null : readJsonFile(baseFile, apiPath, errors, 'API_JSON_INVALID');
  if (!isPlainObject(rootCatalog)) {
    addError(errors, 'API_TYPE_INVALID', apiPath, 'API catalog 必须是 JSON 对象');
    if (errors.length > 0) throw new PackageConfigError(errors, 'API catalog 无效');
  }

  const fragments: Record<string, unknown> = {};
  if (isPlainObject(rootCatalog) && Array.isArray(rootCatalog.includes) && baseFile !== null) {
    const apiDirectory = dirname(baseFile);
    for (const include of rootCatalog.includes) {
      if (!isPlainObject(include) || !safeCatalogPath(include.file) || Object.hasOwn(fragments, include.file)) continue;
      const filename = resolveCatalogFile(
        canonicalRoot,
        apiDirectory,
        include.file,
        `includes.${include.file}`,
        errors,
        'API_FRAGMENT_NOT_FOUND',
        apiDirectory,
      );
      if (filename !== null) {
        fragments[include.file] = readJsonFile(
          filename,
          `includes.${include.file}`,
          errors,
          'API_JSON_INVALID',
        );
      }
    }
  }

  if (isPlainObject(rootCatalog) && identity) {
    const validation = validatePackageApi(rootCatalog, { packageMetadata: identity, fragments });
    errors.push(...validation.errors);
  }

  const allSymbols: PackageApiSymbol[] = isPlainObject(rootCatalog) && Array.isArray(rootCatalog.symbols)
    ? [...(rootCatalog.symbols as PackageApiSymbol[])]
    : [];
  if (isPlainObject(rootCatalog) && Array.isArray(rootCatalog.includes)) {
    for (const include of rootCatalog.includes) {
      if (isPlainObject(include) && typeof include.file === 'string') {
        const frag = fragments[include.file];
        if (isPlainObject(frag) && Array.isArray(frag.symbols)) {
          allSymbols.push(...(frag.symbols as PackageApiSymbol[]));
        }
      }
    }
  }

  const bindingFiles = new Map<string, string>();
  const wasmExportsByBinding = new Map<string, Map<string, string> | null>();
  if (isPlainObject(rootCatalog) && Array.isArray(rootCatalog.bindings)) {
    rootCatalog.bindings.forEach((binding, index) => {
      if (!isPlainObject(binding) || !validText(binding.id) || typeof binding.entry !== 'string') return;
      const filename = resolveCatalogFile(
        canonicalRoot,
        canonicalRoot,
        binding.entry,
        `bindings.${index}.entry`,
        errors,
        'API_ENTRY_NOT_FOUND',
      );
      if (filename !== null) {
        bindingFiles.set(binding.id, filename);
        if (binding.format === 'wasm') wasmExportsByBinding.set(binding.id, wasmExports(filename, binding.id, errors));
      }
    });
  }

  allSymbols.forEach((symbol, symbolIndex) => {
    if (!isPlainObject(symbol)) return;
    if (isPlainObject(symbol.cAbi) && Object.hasOwn(symbol.cAbi, 'header') && typeof symbol.cAbi.header === 'string') {
      resolveCatalogFile(
        canonicalRoot,
        canonicalRoot,
        symbol.cAbi.header,
        `symbols.${symbolIndex}.cAbi.header`,
        errors,
        'API_ENTRY_NOT_FOUND',
      );
    }
    if (!Array.isArray(symbol.bindings)) return;
    symbol.bindings.forEach((reference, referenceIndex) => {
      if (!isPlainObject(reference) || !validText(reference.id)) return;
      if (Object.hasOwn(reference, 'declaration') && typeof reference.declaration === 'string') {
        resolveCatalogFile(
          canonicalRoot,
          canonicalRoot,
          reference.declaration,
          `symbols.${symbolIndex}.bindings.${referenceIndex}.declaration`,
          errors,
          'API_ENTRY_NOT_FOUND',
        );
      }
      const exportsMap = wasmExportsByBinding.get(reference.id);
      if (exportsMap instanceof Map && typeof reference.name === 'string' && (exportsMap.get(reference.name) !== 'function')) {
        addError(errors, 'API_WASM_EXPORT_MISSING', `symbols.${symbolIndex}.bindings.${referenceIndex}.name`, 'WASM binding 必须对应真实函数 export');
      }
    });
  });

  if (errors.length > 0) throw new PackageConfigError(errors, 'API catalog 无效');
  return {
    catalog: rootCatalog as unknown as PackageApiCatalog,
    symbols: allSymbols,
    warnings: [],
  };
}

export function verifyPackageApiOwnership({
  packageRoot,
  apiPath,
  packageMetadata,
  manifest,
  producer,
}: VerifyPackageApiOwnershipOptions = {}): { fragments: string[]; files: PackageApiOwnershipFile[] } {
  if (!isPlainObject(manifest) || manifest.schemaVersion !== 1 || manifest.producer !== producer
      || manifest.apiPath !== apiPath || !isPlainObject(manifest.package)
      || manifest.package.name !== packageMetadata?.name || manifest.package.version !== packageMetadata?.version
      || !Array.isArray(manifest.files) || typeof apiPath !== 'string') {
    throw new TypeError('API catalog 归属 manifest 身份无效');
  }

  const { catalog } = loadPackageApi({ packageRoot, apiPath, packageMetadata });
  const apiDirectory = dirname(apiPath) === '.' ? '' : dirname(apiPath).replaceAll('\\', '/');
  const fragments = catalog.includes.map((include) => {
    if (!/^fragments\/part-[0-9]{4}\.api\.json$/u.test(include.file) || !/-[0-9]{4}$/u.test(include.category)) {
      throw new TypeError('API catalog 归属 manifest 包含非生成 fragment');
    }
    return `${apiDirectory ? `${apiDirectory}/` : ''}${include.file}`;
  });
  const expected = new Set([apiPath, ...fragments]);
  if (manifest.files.length !== expected.size || manifest.files.some((file) => (
    !isPlainObject(file)
    || typeof file.path !== 'string'
    || !expected.delete(file.path)
    || typeof file.sha256 !== 'string'
    || !/^[a-f0-9]{64}$/u.test(file.sha256)
  ))) {
    throw new TypeError('API catalog 归属 manifest 文件清单无效');
  }
  return { fragments, files: manifest.files as PackageApiOwnershipFile[] };
}
