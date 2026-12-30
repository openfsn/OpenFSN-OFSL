// OpenFSN 产品配置（openfsn.package.json）校验与安全加载。

import { realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { validateDirectoryConfig, type DirectoryRootValue } from './directoryRoots.js';
import { PackageConfigError, type PackageConfigDiagnostic } from './errors.js';
import {
  addUnknownFieldDiagnostics,
  isAbsoluteDirectory,
  isPlainObject,
  isStrictSemVer,
  normalizeRelativeConfigPath,
  readRegularFile,
} from './internal.js';

export interface PackageBuildConfig {
  mode: 'development' | 'release';
  platforms: string[];
}

export interface PackageExtensionConfig {
  schemaVersion: number;
  required: boolean;
  options: Record<string, unknown>;
}

export interface PackageDirectoriesCompact {
  source: string[];
  output: DirectoryRootValue & {
    slots: { development: string; candidate: string; release: string };
    archives: string;
    evidence: string;
  };
  build: DirectoryRootValue & {
    slot: string;
    generated: string;
    libraries: string;
    sdk: string;
  };
  modules: DirectoryRootValue & {
    web: { js: string; ts: string; wasm: string; types?: string };
    native: { include: string; lib: string; bin: string };
  };
}

export interface PackageDirectoriesLegacy {
  source: string[];
  output: string;
  generated: string;
  build: string;
  sdk: string;
  libraries: string;
  packages: string;
}

export interface OpenfsnPackageConfig {
  $schema?: string;
  schemaVersion: 1;
  name: string;
  version: string;
  organization?: string | null;
  description?: string;
  license?: string;
  private?: boolean;
  repositoryURL?: string | null;
  homepageURL?: string | null;
  bugsURL?: string | null;
  author?: string | null;
  authorEmail?: string | null;
  documentation?: string;
  api?: string;
  keywords?: string[];
  dependencies?: Record<string, string>;
  buildDependencies?: Record<string, string>;
  directories: PackageDirectoriesCompact | PackageDirectoriesLegacy;
  build: PackageBuildConfig;
  extensions?: Record<string, PackageExtensionConfig>;
}

export interface ExtensionValidatorDiagnostic {
  code: string;
  path: string;
  message: string;
}

export type ExtensionValidator = (
  extension: Record<string, unknown>,
  context: { config: Record<string, unknown> },
) => ExtensionValidatorDiagnostic[];

export interface ValidatePackageConfigOptions {
  extensionValidators?: Record<string, ExtensionValidator | unknown>;
}

export interface PackageConfigValidationResult {
  valid: boolean;
  errors: PackageConfigDiagnostic[];
  warnings: PackageConfigDiagnostic[];
}

export interface LoadPackageConfigOptions {
  sourceRoot?: string;
  extensionValidators?: Record<string, ExtensionValidator | unknown>;
}

export interface LoadedPackageConfig {
  config: OpenfsnPackageConfig;
  warnings: PackageConfigDiagnostic[];
}

const TOP_LEVEL_FIELDS = new Set([
  '$schema',
  'schemaVersion',
  'name',
  'version',
  'organization',
  'description',
  'license',
  'private',
  'repositoryURL',
  'homepageURL',
  'bugsURL',
  'author',
  'authorEmail',
  'documentation',
  'api',
  'keywords',
  'dependencies',
  'buildDependencies',
  'directories',
  'build',
  'extensions',
]);
const BUILD_FIELDS = new Set(['mode', 'platforms']);
const EXTENSION_FIELDS = new Set(['schemaVersion', 'required', 'options']);
const PACKAGE_NAME_PATTERN = /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/u;
const EXTENSION_NAME_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/u;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function addDiagnostic(
  diagnostics: PackageConfigDiagnostic[],
  code: string,
  path: string,
  message: string,
): void {
  diagnostics.push({ code, path, message });
}

function validateString(
  value: unknown,
  path: string,
  diagnostics: PackageConfigDiagnostic[],
  { allowNull = false }: { allowNull?: boolean } = {},
): value is string {
  if (allowNull && value === null) return true;
  if (typeof value !== 'string' || value.trim().length === 0) {
    addDiagnostic(diagnostics, 'CONFIG_VALUE_INVALID', path, '字段必须是非空字符串');
    return false;
  }
  return true;
}

function validateMetadataUrl(value: unknown, path: string, diagnostics: PackageConfigDiagnostic[]): void {
  if (value === null) return;
  if (!validateString(value, path, diagnostics)) return;
  if (!/^https?:\/\/\S+$/u.test(value)) {
    addDiagnostic(diagnostics, 'CONFIG_URL_INVALID', path, 'URL 必须是绝对 HTTP(S) 地址或 null');
    return;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new TypeError('URL scheme');
  } catch {
    addDiagnostic(diagnostics, 'CONFIG_URL_INVALID', path, 'URL 必须是绝对 HTTP(S) 地址或 null');
  }
}

function validatePathValue(value: unknown, path: string, diagnostics: PackageConfigDiagnostic[]): void {
  if (typeof value !== 'string' || normalizeRelativeConfigPath(value) === null) {
    addDiagnostic(diagnostics, 'CONFIG_PATH_INVALID', path, '路径必须是无越界段的相对路径');
  }
}

function validateApiPath(value: unknown, diagnostics: PackageConfigDiagnostic[]): void {
  if (typeof value !== 'string' || normalizeRelativeConfigPath(value) === null) {
    addDiagnostic(diagnostics, 'CONFIG_PATH_INVALID', 'api', '路径必须是无越界段的相对路径');
  } else if (!value.endsWith('.json')) {
    addDiagnostic(diagnostics, 'CONFIG_API_PATH_INVALID', 'api', 'API catalog 路径必须以 .json 结尾');
  }
}

function validateStringMap(value: unknown, path: string, diagnostics: PackageConfigDiagnostic[]): void {
  if (!isPlainObject(value)) {
    addDiagnostic(diagnostics, 'CONFIG_VALUE_INVALID', path, '字段必须是字符串映射对象');
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (key.trim().length === 0 || typeof item !== 'string' || item.trim().length === 0) {
      addDiagnostic(diagnostics, 'CONFIG_VALUE_INVALID', `${path}.${key}`, '映射值必须是非空字符串');
    }
  }
}

function validateBuild(value: unknown, diagnostics: PackageConfigDiagnostic[]): void {
  if (!isPlainObject(value)) {
    addDiagnostic(diagnostics, 'CONFIG_VALUE_INVALID', 'build', 'build 必须是对象');
    return;
  }
  addUnknownFieldDiagnostics(value, BUILD_FIELDS, 'build', diagnostics);
  if (value.mode !== 'development' && value.mode !== 'release') {
    addDiagnostic(diagnostics, 'CONFIG_BUILD_MODE_INVALID', 'build.mode', 'mode 只能是 development 或 release');
  }
  if (!Array.isArray(value.platforms) || value.platforms.length === 0
      || value.platforms.some((item) => typeof item !== 'string' || item.trim().length === 0)) {
    addDiagnostic(diagnostics, 'CONFIG_VALUE_INVALID', 'build.platforms', 'platforms 必须是非空字符串数组');
  }
}

function validateExtensions(
  value: unknown,
  extensionValidators: unknown,
  diagnostics: PackageConfigDiagnostic[],
  warnings: PackageConfigDiagnostic[],
  config: Record<string, unknown>,
): void {
  if (!isPlainObject(value)) {
    addDiagnostic(diagnostics, 'CONFIG_VALUE_INVALID', 'extensions', 'extensions 必须是对象');
    return;
  }
  if (!isPlainObject(extensionValidators)) {
    addDiagnostic(diagnostics, 'CONFIG_EXTENSION_VALIDATORS_INVALID', 'extensionValidators', 'extensionValidators 必须是函数映射对象');
    return;
  }

  for (const [name, extension] of Object.entries(value)) {
    const extensionPath = `extensions.${name}`;
    if (!EXTENSION_NAME_PATTERN.test(name)) {
      addDiagnostic(diagnostics, 'CONFIG_EXTENSION_NAME_INVALID', extensionPath, '扩展名称格式无效');
      continue;
    }
    if (!isPlainObject(extension)) {
      addDiagnostic(diagnostics, 'CONFIG_EXTENSION_INVALID', extensionPath, '扩展必须是对象');
      continue;
    }
    addUnknownFieldDiagnostics(extension, EXTENSION_FIELDS, extensionPath, diagnostics);
    if (!Number.isInteger(extension.schemaVersion) || (extension.schemaVersion as number) < 1) {
      addDiagnostic(diagnostics, 'CONFIG_EXTENSION_INVALID', `${extensionPath}.schemaVersion`, '扩展 schemaVersion 必须是正整数');
    }
    if (typeof extension.required !== 'boolean') {
      addDiagnostic(diagnostics, 'CONFIG_EXTENSION_INVALID', `${extensionPath}.required`, '扩展 required 必须是布尔值');
    }
    if (!isPlainObject(extension.options)) {
      addDiagnostic(diagnostics, 'CONFIG_EXTENSION_INVALID', `${extensionPath}.options`, '扩展 options 必须是对象');
    }

    const hasValidator = Object.hasOwn(extensionValidators, name);
    const validator = hasValidator ? extensionValidators[name] : undefined;
    if (validator === undefined) {
      if (extension.required === true) {
        addDiagnostic(diagnostics, 'CONFIG_EXTENSION_REQUIRED_UNKNOWN', extensionPath, 'required 扩展没有注册校验器');
      } else if (extension.required === false) {
        warnings.push({
          code: 'CONFIG_EXTENSION_UNKNOWN_OPTIONAL',
          path: extensionPath,
          message: '保留未识别的 optional 扩展；不会安装或执行外部代码',
        });
      }
      continue;
    }
    if (typeof validator !== 'function') {
      addDiagnostic(diagnostics, 'CONFIG_EXTENSION_VALIDATOR_INVALID', extensionPath, '扩展校验器必须是函数');
      continue;
    }
    try {
      const returned = (validator as ExtensionValidator)(extension, { config });
      if (!Array.isArray(returned)) {
        addDiagnostic(diagnostics, 'CONFIG_EXTENSION_VALIDATOR_INVALID_OUTPUT', extensionPath, '扩展校验器必须返回诊断数组');
        continue;
      }
      for (const item of returned) {
        if (!isPlainObject(item)
            || typeof item.code !== 'string'
            || typeof item.path !== 'string'
            || typeof item.message !== 'string') {
          addDiagnostic(diagnostics, 'CONFIG_EXTENSION_VALIDATOR_INVALID_OUTPUT', extensionPath, '扩展诊断必须包含 code、path、message 字符串');
          continue;
        }
        const suffix = item.path.replace(/^\.?/u, '');
        const path = suffix.length === 0 ? extensionPath : `${extensionPath}.${suffix}`;
        addDiagnostic(diagnostics, item.code, path, item.message);
      }
    } catch {
      addDiagnostic(diagnostics, 'CONFIG_EXTENSION_VALIDATOR_FAILED', extensionPath, '扩展校验器执行失败');
    }
  }
}

export function validatePackageConfig(
  value: unknown,
  { extensionValidators = {} }: ValidatePackageConfigOptions = {},
): PackageConfigValidationResult {
  const errors: PackageConfigDiagnostic[] = [];
  const warnings: PackageConfigDiagnostic[] = [];
  if (!isPlainObject(value)) {
    addDiagnostic(errors, 'CONFIG_TYPE_INVALID', '', '产品配置必须是 JSON 对象');
    return { valid: false, errors, warnings };
  }

  addUnknownFieldDiagnostics(value, TOP_LEVEL_FIELDS, '', errors);
  if (value.schemaVersion !== 1) {
    addDiagnostic(errors, 'CONFIG_SCHEMA_VERSION_UNSUPPORTED', 'schemaVersion', 'schemaVersion 必须为 1');
  }
  if (typeof value.name !== 'string' || !PACKAGE_NAME_PATTERN.test(value.name)) {
    addDiagnostic(errors, 'CONFIG_NAME_INVALID', 'name', 'name 必须是小写 scoped package 名称');
  }
  if (!isStrictSemVer(value.version)) {
    addDiagnostic(errors, 'CONFIG_VERSION_INVALID', 'version', 'version 必须符合严格 SemVer');
  }
  if ('organization' in value && value.organization !== null) {
    validateString(value.organization, 'organization', errors);
  }
  for (const key of ['description', 'license']) {
    if (key in value) validateString(value[key], key, errors);
  }
  if ('$schema' in value) validateString(value.$schema, '$schema', errors);
  if ('private' in value && typeof value.private !== 'boolean') {
    addDiagnostic(errors, 'CONFIG_VALUE_INVALID', 'private', 'private 必须是布尔值');
  }
  for (const key of ['repositoryURL', 'homepageURL', 'bugsURL']) {
    if (key in value) validateMetadataUrl(value[key], key, errors);
  }
  if ('author' in value && value.author !== null) validateString(value.author, 'author', errors);
  if ('authorEmail' in value && value.authorEmail !== null) {
    const validEmailString = validateString(value.authorEmail, 'authorEmail', errors);
    if (validEmailString && !EMAIL_PATTERN.test(value.authorEmail as string)) {
      addDiagnostic(errors, 'CONFIG_EMAIL_INVALID', 'authorEmail', 'authorEmail 必须是邮箱地址或 null');
    }
  }
  if ('documentation' in value) validatePathValue(value.documentation, 'documentation', errors);
  if ('api' in value) validateApiPath(value.api, errors);
  if ('keywords' in value && (!Array.isArray(value.keywords)
      || value.keywords.some((item) => typeof item !== 'string' || item.trim().length === 0))) {
    addDiagnostic(errors, 'CONFIG_VALUE_INVALID', 'keywords', 'keywords 必须是字符串数组');
  }
  if ('dependencies' in value) validateStringMap(value.dependencies, 'dependencies', errors);
  if ('buildDependencies' in value) validateStringMap(value.buildDependencies, 'buildDependencies', errors);

  if (!('directories' in value)) {
    addDiagnostic(errors, 'CONFIG_FIELD_REQUIRED', 'directories', '缺少必需目录配置');
  } else {
    validateDirectoryConfig(value.directories, errors);
  }
  if (!('build' in value)) {
    addDiagnostic(errors, 'CONFIG_FIELD_REQUIRED', 'build', '缺少必需构建配置');
  } else {
    validateBuild(value.build, errors);
  }
  if ('extensions' in value) {
    validateExtensions(value.extensions, extensionValidators, errors, warnings, value);
  } else if (!isPlainObject(extensionValidators)) {
    addDiagnostic(errors, 'CONFIG_EXTENSION_VALIDATORS_INVALID', 'extensionValidators', 'extensionValidators 必须是函数映射对象');
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function loadPackageConfig(
  { sourceRoot, extensionValidators = {} }: LoadPackageConfigOptions = {},
): LoadedPackageConfig {
  if (!isAbsoluteDirectory(sourceRoot)) {
    throw new PackageConfigError([{
      code: 'CONFIG_SOURCE_ROOT_INVALID',
      path: 'sourceRoot',
      message: 'sourceRoot 必须是显式绝对目录路径',
    }]);
  }

  let canonicalRoot: string;
  try {
    canonicalRoot = realpathSync(sourceRoot);
    if (!statSync(canonicalRoot).isDirectory()) throw new TypeError('not a directory');
  } catch {
    throw new PackageConfigError([{
      code: 'CONFIG_SOURCE_ROOT_INVALID',
      path: 'sourceRoot',
      message: 'sourceRoot 必须指向可读取的现有目录',
    }]);
  }

  let contents: string;
  const configPath = join(canonicalRoot, 'openfsn.package.json');
  try {
    contents = readRegularFile(configPath).toString('utf8');
  } catch (error) {
    const errorCode = error !== null && typeof error === 'object' && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined;
    const code = errorCode === 'CONFIG_SOURCE_FILE_INVALID' || errorCode === 'ELOOP'
      ? 'CONFIG_SOURCE_FILE_INVALID'
      : 'CONFIG_READ_FAILED';
    throw new PackageConfigError([{
      code,
      path: 'openfsn.package.json',
      message: code === 'CONFIG_SOURCE_FILE_INVALID'
        ? '配置真源必须是普通文件，不允许 symlink/Junction'
        : '无法读取显式 SourceRoot 下的 openfsn.package.json',
    }]);
  }

  let config: unknown;
  try {
    config = JSON.parse(contents);
  } catch {
    throw new PackageConfigError([{
      code: 'CONFIG_JSON_INVALID',
      path: 'openfsn.package.json',
      message: 'openfsn.package.json 不是有效 JSON',
    }]);
  }
  if (isPlainObject(config) && !('documentation' in config)) {
    config.documentation = 'README.md';
  }
  if (isPlainObject(config) && !('api' in config)) {
    config.api = 'docs/api/base.api.json';
  }

  const validation = validatePackageConfig(config, { extensionValidators });
  if (!validation.valid) throw new PackageConfigError(validation.errors);
  return { config: config as unknown as OpenfsnPackageConfig, warnings: validation.warnings };
}
