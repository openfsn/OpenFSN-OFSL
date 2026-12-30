// 生成器清理只操作仓库根目录下的真实目录，避免跟随 Windows Junction 或符号链接。
import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export function assertSafeArtifactDirectory(root, target, failures = [], label = '生成产物') {
  const absoluteRoot = resolve(root);
  const absoluteTarget = resolve(target);
  if (!isInside(absoluteRoot, absoluteTarget)) {
    failures.push(`${absoluteTarget}: ${label}输出目录越界`);
    return false;
  }
  let realRoot;
  try {
    realRoot = realpathSync.native(absoluteRoot);
  } catch (error) {
    failures.push(`${absoluteRoot}: 无法确认${label}输出根目录：${error.message}`);
    return false;
  }
  const directories = [absoluteRoot];
  let current = absoluteRoot;
  for (const segment of relative(absoluteRoot, absoluteTarget).split(sep).filter(Boolean)) {
    current = resolve(current, segment);
    directories.push(current);
  }
  for (const directory of directories) {
    let info;
    try {
      info = lstatSync(directory);
    } catch (error) {
      if (error.code === 'ENOENT') return true;
      failures.push(`${directory}: 无法检查${label}输出目录：${error.message}`);
      return false;
    }
    if (info.isSymbolicLink()) {
      failures.push(`${directory}: ${label}输出目录包含符号链接，拒绝访问`);
      return false;
    }
    if (!info.isDirectory()) {
      failures.push(`${directory}: ${label}输出路径中包含非目录项`);
      return false;
    }
    let realDirectory;
    try {
      realDirectory = realpathSync.native(directory);
    } catch (error) {
      failures.push(`${directory}: 无法解析${label}输出目录：${error.message}`);
      return false;
    }
    if (!isInside(realRoot, realDirectory)) {
      failures.push(`${directory}: ${label}输出目录解析后越界，拒绝访问`);
      return false;
    }
  }
  return true;
}

function isInside(root, target) {
  const relation = relative(resolve(root), resolve(target));
  return relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation);
}
