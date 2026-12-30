// OpenFSN 产品配置内部工具：常规文件读取、安全路径解析与边界检查。

import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

import type { PackageConfigDiagnostic } from './errors.js';

const WINDOWS_RESERVED_NAME = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/iu;
const ENVIRONMENT_REFERENCE = /\$(?:\{[A-Za-z_][A-Za-z0-9_]*\}|[A-Za-z_][A-Za-z0-9_]*)|%[A-Za-z_][A-Za-z0-9_]*%/u;

interface NodeErrnoLike {
  code?: string;
}

function createCodedError(message: string, code: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

function errorCodeOf(error: unknown): string | undefined {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    const code = (error as NodeErrnoLike).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function isStrictSemVer(value: unknown): value is string {
  return typeof value === 'string'
    && /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-((?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u.test(value);
}

export function readRegularFile(filename: string): Buffer {
  let descriptor: number | undefined;
  try {
    const beforeOpen = lstatSync(filename);
    if (beforeOpen.isSymbolicLink() || !beforeOpen.isFile()) {
      throw createCodedError('文件必须是普通文件', 'CONFIG_SOURCE_FILE_INVALID');
    }
    descriptor = openSync(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(descriptor);
    const identityChanged = beforeOpen.ino !== 0 && opened.ino !== 0 && opened.ino !== beforeOpen.ino;
    if (!opened.isFile() || identityChanged) {
      throw createCodedError('文件在打开期间发生变化', 'CONFIG_SOURCE_FILE_INVALID');
    }
    return readFileSync(descriptor);
  } catch (error) {
    const code = errorCodeOf(error);
    if (code === 'CONFIG_SOURCE_FILE_INVALID' || code === 'ELOOP') {
      throw createCodedError('文件必须是普通文件', 'CONFIG_SOURCE_FILE_INVALID');
    }
    throw error;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

export function normalizeRelativeConfigPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || /[\u0000-\u001f]/u.test(value)) {
    return null;
  }
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:/u.test(value)) return null;
  if (ENVIRONMENT_REFERENCE.test(value)) return null;

  const segments = value.split(/[\\/]/u);
  if (segments.some((segment) => (
    segment.length === 0
    || segment === '.'
    || segment === '..'
    || /[<>:"|?*]/u.test(segment)
    || /[. ]$/u.test(segment)
    || WINDOWS_RESERVED_NAME.test(segment)
  ))) {
    return null;
  }
  return segments.join(sep);
}

export function isAbsoluteDirectory(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && isAbsolute(value);
}

export function canonicalExistingDirectory(value: string): string {
  const canonical = realpathSync(value);
  if (!statSync(canonical).isDirectory()) {
    throw new TypeError('指定路径不是目录');
  }
  return canonical;
}

export function canonicalDirectoryWithMissingTail(value: string): string {
  let cursor = resolve(value);
  const missingSegments: string[] = [];

  while (true) {
    try {
      lstatSync(cursor);
      const canonical = realpathSync(cursor);
      if (!statSync(canonical).isDirectory()) {
        throw new TypeError('指定路径不是目录');
      }
      return join(canonical, ...missingSegments.reverse());
    } catch (error) {
      const code = errorCodeOf(error);
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
      const parent = resolve(cursor, '..');
      if (parent === cursor) throw error;
      missingSegments.push(cursor.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
      cursor = parent;
    }
  }
}

export function resolveSafePath(
  root: string,
  relativePath: string,
  diagnosticPath: string,
  diagnostics: PackageConfigDiagnostic[],
  escapeCode: string,
  { rejectLinks = false }: { rejectLinks?: boolean } = {},
): string | null {
  const segments = relativePath.split(/[\\/]/u);
  let current = root;

  for (let index = 0; index < segments.length; index += 1) {
    const candidate = join(current, segments[index]);
    let info;
    try {
      info = lstatSync(candidate);
    } catch (error) {
      const code = errorCodeOf(error);
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return join(candidate, ...segments.slice(index + 1));
      }
      diagnostics.push({
        code: 'CONFIG_PATH_INSPECTION_FAILED',
        path: diagnosticPath,
        message: '无法检查路径的现有目录项',
      });
      return null;
    }

    let target: string;
    try {
      target = realpathSync(candidate);
    } catch {
      if (info.isSymbolicLink()) {
        diagnostics.push({
          code: 'CONFIG_PATH_LINK_INVALID',
          path: diagnosticPath,
          message: '路径包含无法解析的 symlink/Junction',
        });
        return null;
      }
      target = candidate;
    }
    const isLink = info.isSymbolicLink() || !samePath(candidate, target);
    if (rejectLinks && isLink) {
      diagnostics.push({
        code: escapeCode,
        path: diagnosticPath,
        message: '输出路径不得包含现有 symlink/Junction，以保护版本隔离',
      });
      return null;
    }
    if (isLink) {
      if (!isPathInside(root, target)) {
        diagnostics.push({
          code: escapeCode,
          path: diagnosticPath,
          message: '路径中的 symlink/Junction 越过指定根目录',
        });
        return null;
      }
      current = target;
    } else {
      current = candidate;
    }

    try {
      if (!statSync(current).isDirectory()) {
        diagnostics.push({
          code: 'CONFIG_PATH_NOT_DIRECTORY',
          path: diagnosticPath,
          message: '目录配置中的现有路径项不是目录',
        });
        return null;
      }
    } catch (error) {
      const code = errorCodeOf(error);
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return join(current, ...segments.slice(index + 1));
      }
      diagnostics.push({
        code: 'CONFIG_PATH_INSPECTION_FAILED',
        path: diagnosticPath,
        message: '无法检查路径的现有目录项',
      });
      return null;
    }
  }

  return current;
}

export function isPathInside(parent: string, candidate: string): boolean {
  const relativePath = relative(parent, candidate);
  return relativePath === ''
    || (relativePath !== '..'
      && !relativePath.startsWith(`..${sep}`)
      && !isAbsolute(relativePath));
}

function samePath(first: string, second: string): boolean {
  return isPathInside(first, second) && isPathInside(second, first);
}

export function pathsOverlap(first: string, second: string): boolean {
  return isPathInside(first, second) || isPathInside(second, first);
}

export function addUnknownFieldDiagnostics(
  value: Record<string, unknown>,
  allowedFields: Set<string>,
  parentPath: string,
  diagnostics: PackageConfigDiagnostic[],
): void {
  for (const key of Object.keys(value)) {
    if (!allowedFields.has(key)) {
      diagnostics.push({
        code: 'CONFIG_FIELD_UNKNOWN',
        path: parentPath ? `${parentPath}.${key}` : key,
        message: '未知标准配置字段',
      });
    }
  }
}
