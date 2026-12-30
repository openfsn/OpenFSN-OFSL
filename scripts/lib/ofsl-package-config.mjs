import { isAbsolute, resolve } from 'node:path';

import { loadPackageConfig } from '@openfsn/package-config';
import { validateOfslPackageOptions } from './ofsl-package-plan-validation.mjs';

export const OFSL_PACKAGE_EXTENSION_ID = 'openfsn.ofsl';

const extensionOptionNames = new Set(['moduleRegistry', 'sdkTargetRegistry', 'profiles', 'packages', 'native', 'delivery']);
const windowsReservedPathSegment = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/iu;

function makeDiagnostic(path, message, code = 'OFSL_PACKAGE_EXTENSION_INVALID') {
  return { code, path, message };
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSafeRelativePath(value) {
  if (typeof value !== 'string'
      || value.length === 0
      || value.includes('\\')
      || value.startsWith('/')
      || /^[A-Za-z]:/u.test(value)
      || /[$%\u0000-\u001f]/u.test(value)) {
    return false;
  }
  return value.split('/').every((segment) => (
    segment !== ''
    && segment !== '.'
    && segment !== '..'
    && !/[<>:"|?*]/u.test(segment)
    && !/[. ]$/u.test(segment)
    && !windowsReservedPathSegment.test(segment)
  ));
}

function validateOfslExtension(extension) {
  const errors = [];
  if (!isRecord(extension)) {
    return [makeDiagnostic('', 'OFSL 扩展必须是对象')];
  }
  if (extension.schemaVersion !== 1) {
    errors.push(makeDiagnostic('schemaVersion', 'OFSL 扩展 schemaVersion 必须为 1'));
  }
  if (extension.required !== true) {
    errors.push(makeDiagnostic('required', 'OFSL 扩展必须声明 required: true'));
  }
  if (!isRecord(extension.options)) {
    errors.push(makeDiagnostic('options', 'OFSL 扩展 options 必须是对象'));
    return errors;
  }

  for (const key of Object.keys(extension.options)) {
    if (!extensionOptionNames.has(key)) {
      errors.push(makeDiagnostic(`options.${key}`, 'OFSL 扩展包含不支持的配置项'));
    }
  }
  for (const key of ['moduleRegistry', 'sdkTargetRegistry']) {
    const value = extension.options[key];
    if (!isSafeRelativePath(value)) {
      errors.push(makeDiagnostic(`options.${key}`, 'registry 路径必须是规范的仓库相对路径'));
    }
  }

  const profiles = extension.options.profiles;
  if (!Array.isArray(profiles) || profiles.length === 0) {
    errors.push(makeDiagnostic('options.profiles', 'profiles 必须是非空数组'));
  } else {
    const invalidProfiles = profiles.filter((profile) => (
      typeof profile !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(profile)
    ));
    if (invalidProfiles.length > 0) {
      errors.push(makeDiagnostic('options.profiles', 'profiles 只能包含小写 profile 标识符'));
    }
    if (new Set(profiles).size !== profiles.length) {
      errors.push(makeDiagnostic('options.profiles', 'profiles 不得重复'));
    }
  }
  return [...errors, ...validateOfslPackageOptions(extension.options)];
}

export function loadOfslPackageConfig(options = {}) {
  const { sourceRoot, extensionValidators = {} } = options;
  if (typeof sourceRoot !== 'string' || !isAbsolute(sourceRoot)) {
    throw new TypeError('OFSL 产品配置必须提供绝对 sourceRoot');
  }
  const absoluteSourceRoot = resolve(sourceRoot);
  const result = loadPackageConfig({
    sourceRoot: absoluteSourceRoot,
    extensionValidators: {
      ...extensionValidators,
      [OFSL_PACKAGE_EXTENSION_ID]: validateOfslExtension,
    },
  });
  const extension = result.config.extensions?.[OFSL_PACKAGE_EXTENSION_ID];
  if (!extension) {
    throw new Error(`OFSL 产品配置缺少必需扩展：${OFSL_PACKAGE_EXTENSION_ID}`);
  }
  return result;
}
