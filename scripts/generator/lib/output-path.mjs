import { resolve } from 'node:path';

export function resolveGeneratorOutputPath(root, relativeOutputPath, generatedRoot) {
  const normalizedPath = String(relativeOutputPath ?? '').replaceAll('\\', '/');
  // WHY：逻辑 artifact 键保持稳定，物理目录随配置派生，避免自定义输出误读旧 dist。
  if (generatedRoot && normalizedPath.startsWith('dist/')) {
    return resolve(generatedRoot, normalizedPath.slice('dist/'.length));
  }
  return resolve(root, relativeOutputPath);
}
