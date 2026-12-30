import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

export function assertOwnedPath({ baseRoot, target, label, allowBase = false }) {
  const normalizedBase = resolve(baseRoot);
  const normalizedTarget = resolve(target);
  const relativePath = relative(normalizedBase, normalizedTarget);
  if ((!allowBase && relativePath === '') || isAbsolute(relativePath) || relativePath.startsWith('..')) {
    throw new Error(`拒绝访问 owner 根或 owner 外路径：${label}`);
  }

  const baseRealPath = (process.platform === 'win32' ? realpathSync.native : realpathSync)(normalizedBase);
  let currentPath = normalizedBase;
  for (const segment of relativePath.split(/[\\/]+/).filter(Boolean)) {
    currentPath = resolve(currentPath, segment);
    if (!existsSync(currentPath)) continue;
    if (lstatSync(currentPath).isSymbolicLink()) {
      throw new Error(`拒绝通过 symlink/Junction 访问 owned path：${label}`);
    }
    const currentRealPath = (process.platform === 'win32' ? realpathSync.native : realpathSync)(currentPath);
    const currentRelativePath = relative(baseRealPath, currentRealPath);
    if (isAbsolute(currentRelativePath) || currentRelativePath.startsWith('..')) {
      throw new Error(`拒绝访问 owner realpath 外路径：${label}`);
    }
  }
}

export function assertOwnedDirectoryTree({ baseRoot, target, label }) {
  assertOwnedPath({ baseRoot, target, label });
  let current = resolve(baseRoot);
  for (const segment of relative(current, resolve(target)).split(/[\\/]+/u).filter(Boolean)) {
    current = resolve(current, segment);
    let info;
    try { info = lstatSync(current); } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`${label} 必须是无链接的普通目录：${current}`);
  }
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`${label} 包含链接：${path}`);
      if (entry.isDirectory()) visit(path);
      else if (!entry.isFile()) throw new Error(`${label} 包含特殊文件：${path}`);
    }
  };
  visit(current);
}
