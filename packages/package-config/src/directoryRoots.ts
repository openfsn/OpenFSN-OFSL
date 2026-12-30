// OpenFSN 目录根与交付槽位解析及校验（包含三槽分离可选 web.types 校验）。

import { createHash } from 'node:crypto';
import type { PackageConfigDiagnostic } from './errors.js';
import { isPlainObject, isStrictSemVer, normalizeRelativeConfigPath, pathsOverlap } from './internal.js';

export interface TargetableRoot {
  default: string;
  targets?: Record<string, string>;
}

export type DirectoryRootValue = string | TargetableRoot;

export type DeliverySlotStage = 'development' | 'candidate' | 'release';

export interface FormatDeliverySlotInput {
  stage: DeliverySlotStage;
  version: string;
  candidateId?: string | null;
}

const LEGACY_FIELDS = ['output', 'generated', 'build', 'sdk', 'libraries', 'packages'];
const ROOT_FIELDS = ['default', 'targets'];
const SLOTS: Record<DeliverySlotStage, string> = {
  development: 'dev-{version}',
  candidate: 'rc-{version}-{candidateKey}',
  release: '{version}',
};
const BUILD_SLOT = '{version}-{key}';
const RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/iu;

export function isDirectoryCandidateId(value: unknown): value is string {
  return typeof value === 'string'
    && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value)
    && !value.endsWith('.')
    && !RESERVED.test(value);
}

export function isDirectoryTarget(value: unknown): value is string {
  return typeof value === 'string'
    && /^[a-z0-9][a-z0-9._-]{0,127}$/u.test(value)
    && !value.endsWith('.')
    && !RESERVED.test(value);
}

export function directoryRoot(value: DirectoryRootValue, target?: string): string {
  if (typeof value === 'string') return value;
  return target !== undefined && value.targets && Object.hasOwn(value.targets, target)
    ? value.targets[target]
    : value.default;
}

export function directoryRootChoices(value: DirectoryRootValue): string[] {
  return typeof value === 'string' ? [value] : [value.default, ...Object.values(value.targets ?? {})];
}

export function formatDirectorySlot(template: string, values: Record<string, string | undefined>): string {
  return template.replace(/\{([A-Za-z]+)\}/gu, (_, name: string) => values[name] ?? '');
}

export function formatDeliverySlot(
  { stage, version, candidateId }: FormatDeliverySlotInput,
  templates: Record<string, string> = SLOTS,
): string {
  if (!Object.hasOwn(templates, stage) || !isStrictSemVer(version)
      || (stage === 'candidate' ? !isDirectoryCandidateId(candidateId) : candidateId != null)) {
    throw new TypeError('交付槽必须绑定有效的阶段、版本和候选身份');
  }
  const candidateKey = stage === 'candidate'
    ? createHash('sha256').update(candidateId as string).digest('hex').slice(0, 16)
    : undefined;
  return formatDirectorySlot(templates[stage], { version, candidateKey });
}

export function validateModuleDirectories(
  value: unknown,
  path: string,
  diagnostics: PackageConfigDiagnostic[],
): void {
  if (!validateRoots(value, path, ['web', 'native'], diagnostics)) return;
  const record = value as Record<string, unknown>;
  const used = ['openfsn.package.json', 'package.json', 'license'];
  // web.types 为三槽分离的可选声明槽位，存在时须通过路径合法性与防重叠校验，同时继续拒绝未知字段。
  const specs: Record<'web' | 'native', { required: string[]; optional: string[] }> = {
    web: { required: ['js', 'ts', 'wasm'], optional: ['types'] },
    native: { required: ['include', 'lib', 'bin'], optional: [] },
  };
  for (const [kind, { required, optional }] of Object.entries(specs) as Array<['web' | 'native', { required: string[]; optional: string[] }]>) {
    const field = `${path}.${kind}`;
    const section = record[kind];
    validateFields(section, field, required, diagnostics, optional);
    for (const key of optional) {
      if (isPlainObject(section) && Object.hasOwn(section, key)) {
        validatePath(section[key], `${field}.${key}`, diagnostics);
      }
    }
    for (const key of [...required, ...optional]) {
      const candidate = isPlainObject(section) ? section[key] : undefined;
      const leaf = normalizeRelativeConfigPath(candidate)?.toLowerCase();
      if (leaf === undefined) continue;
      if (used.some((other) => pathsOverlap(leaf, other))) {
        diagnostics.push({
          code: 'CONFIG_PATH_OVERLAP',
          path: `${field}.${key}`,
          message: '组件目录不得与其他组件目录或包根文件重叠',
        });
      }
      used.push(leaf);
    }
  }
}

export function validateDirectoryConfig(
  value: unknown,
  diagnostics: PackageConfigDiagnostic[],
): void {
  const path = 'directories';
  if (!isPlainObject(value)) {
    addInvalid(diagnostics, path, '目录配置必须是对象');
    return;
  }
  if (!Array.isArray(value.source) || value.source.length === 0) {
    addInvalid(diagnostics, `${path}.source`, 'source 必须是非空相对路径数组');
  } else {
    value.source.forEach((item, index) => validatePath(item, `${path}.source.${index}`, diagnostics));
  }
  if (!Object.hasOwn(value, 'modules')) {
    validateFields(value, path, LEGACY_FIELDS, diagnostics, ['source']);
    return;
  }

  rejectUnknown(value, path, ['source', 'output', 'build', 'modules'], diagnostics);
  if (validateRoots(value.output, `${path}.output`, ['slots', 'archives', 'evidence'], diagnostics)) {
    const output = value.output as Record<string, unknown>;
    validateFields(output, `${path}.output`, ['archives', 'evidence'], diagnostics, [...ROOT_FIELDS, 'slots']);
    validateTemplates(output.slots, `${path}.output.slots`, SLOTS, diagnostics);
  }
  if (validateRoots(value.build, `${path}.build`, ['slot', 'generated', 'libraries', 'sdk'], diagnostics)) {
    const build = value.build as Record<string, unknown>;
    validateFields(build, `${path}.build`, ['generated', 'libraries', 'sdk'], diagnostics, [...ROOT_FIELDS, 'slot']);
    if (build.slot !== BUILD_SLOT) addInvalid(diagnostics, `${path}.build.slot`, `构建槽格式必须为 ${BUILD_SLOT}`);
  }
  validateModuleDirectories(value.modules, `${path}.modules`, diagnostics);
}

function validateRoots(
  value: unknown,
  path: string,
  extra: string[],
  diagnostics: PackageConfigDiagnostic[],
): value is Record<string, unknown> {
  if (!isPlainObject(value)) {
    addInvalid(diagnostics, path, '目录根必须是对象');
    return false;
  }
  rejectUnknown(value, path, [...ROOT_FIELDS, ...extra], diagnostics);
  validatePath(value.default, `${path}.default`, diagnostics);
  if (value.targets === undefined) return true;
  if (!isPlainObject(value.targets)) {
    addInvalid(diagnostics, `${path}.targets`, 'targets 必须是目标到目录的映射');
    return true;
  }
  for (const [target, root] of Object.entries(value.targets)) {
    const field = `${path}.targets.${target}`;
    if (!isDirectoryTarget(target)) addInvalid(diagnostics, field, '目录覆盖目标无效');
    validatePath(root, field, diagnostics);
  }
  return true;
}

function validateFields(
  value: unknown,
  path: string,
  keys: string[],
  diagnostics: PackageConfigDiagnostic[],
  extra: string[] = [],
): void {
  if (!isPlainObject(value)) {
    addInvalid(diagnostics, path, '目录分类必须是对象');
    return;
  }
  rejectUnknown(value, path, [...keys, ...extra], diagnostics);
  for (const key of keys) {
    const field = `${path}.${key}`;
    if (!Object.hasOwn(value, key)) {
      diagnostics.push({ code: 'CONFIG_FIELD_REQUIRED', path: field, message: '缺少必需目录配置' });
    } else {
      validatePath(value[key], field, diagnostics);
    }
  }
}

function validateTemplates(
  value: unknown,
  path: string,
  templates: Record<string, string>,
  diagnostics: PackageConfigDiagnostic[],
): void {
  if (!isPlainObject(value)) {
    addInvalid(diagnostics, path, 'slots 必须声明交付槽');
    return;
  }
  rejectUnknown(value, path, Object.keys(templates), diagnostics);
  for (const [key, expected] of Object.entries(templates)) {
    if (value[key] !== expected) addInvalid(diagnostics, `${path}.${key}`, `交付槽格式必须为 ${expected}`);
  }
}

function validatePath(value: unknown, path: string, diagnostics: PackageConfigDiagnostic[]): void {
  if (normalizeRelativeConfigPath(value) === null) {
    diagnostics.push({ code: 'CONFIG_PATH_INVALID', path, message: '路径必须是无越界段的相对路径' });
  }
}

function rejectUnknown(
  value: Record<string, unknown>,
  path: string,
  keys: string[],
  diagnostics: PackageConfigDiagnostic[],
): void {
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) {
      diagnostics.push({ code: 'CONFIG_FIELD_UNKNOWN', path: `${path}.${key}`, message: '未知目录配置字段' });
    }
  }
}

function addInvalid(diagnostics: PackageConfigDiagnostic[], path: string, message: string): void {
  diagnostics.push({ code: 'CONFIG_DIRECTORY_ROOTS_INVALID', path, message });
}
