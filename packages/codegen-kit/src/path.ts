// 路径安全校验、POSIX 归一化与父目录创建辅助函数。

import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

export function toPosixPath(value: string): string {
  return String(value).replaceAll('\\', '/');
}

export function ensurePathInsideRoot(root: string, candidate: string, label = 'path'): string {
  if (!root) {
    throw new Error(`${label}: root is required`);
  }
  if (candidate == null || candidate === '') {
    throw new Error(`${label}: path is required`);
  }
  const rootPath = resolve(String(root));
  const targetPath = isAbsolute(String(candidate))
    ? resolve(String(candidate))
    : resolve(rootPath, String(candidate));
  const relation = relative(rootPath, targetPath);
  if (relation === '' || (!relation.startsWith('..') && !isAbsolute(relation))) {
    return targetPath;
  }
  throw new Error(`${label}: path escapes root: ${candidate}`);
}

export function ensureParentDir(filePath: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
}

export function relativeDisplayPath(root: string, target: string): string {
  const relativePath = relative(resolve(root), resolve(target));
  return toPosixPath(relativePath === '' ? `.${sep}` : relativePath);
}
