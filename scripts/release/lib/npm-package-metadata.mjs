// 支持包沿既有 tar 能力只读归档；不解包落盘，也不执行包内脚本。
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';

export function readNpmPackageMetadata(archive) {
  const runTar = (args) => {
    const result = spawnSync('tar', args, {
      cwd: dirname(archive), shell: false, timeout: 30_000, maxBuffer: 8 * 1024 * 1024,
    });
    if (result.error || result.status !== 0) throw new Error(`npm 归档读取失败：${result.error?.message ?? result.stderr?.toString('utf8') ?? result.status}`);
    return result.stdout;
  };
  const lines = (bytes) => bytes.toString('utf8').replace(/\r?\n$/u, '').split(/\r?\n/u);
  const names = lines(runTar(['-tzf', archive]));
  const descriptions = lines(runTar(['-tvzf', archive]));
  if (names.length !== descriptions.length) throw new Error('npm 归档目录记录不一致');
  const entries = new Map();
  for (const [index, name] of names.entries()) {
    const path = name.replace(/\/$/u, '');
    const type = descriptions[index][0];
    if (!path.startsWith('package/') || /[\\\0*?[\]]/u.test(path)
      || path.split('/').some((segment) => !segment || segment === '.' || segment === '..')) {
      throw new Error(`npm 归档路径不安全：${name}`);
    }
    if (entries.has(path)) throw new Error(`npm 归档路径重复：${name}`);
    if (!['-', 'd'].includes(type)) throw new Error(`npm 归档仅允许普通文件和目录：${name}`);
    entries.set(path, type);
  }
  const cache = new Map();
  const entryPath = (path) => `package/${path.replace(/^\.\//u, '').replace(/\/$/u, '')}`;
  const isFile = (path) => entries.get(entryPath(path)) === '-';
  const readFile = (path) => {
    if (!isFile(path)) throw new Error(`npm 归档普通文件缺失：${path}`);
    const entry = entryPath(path);
    if (!cache.has(entry)) cache.set(entry, runTar(['-xOzf', archive, '--', entry]));
    return cache.get(entry);
  };
  const manifest = JSON.parse(readFile('package.json').toString('utf8'));
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('npm 归档 package.json 必须是对象');
  return {
    manifest, isFile, readFile, files: [...entries].filter(([, type]) => type === '-')
      .map(([path]) => path.slice('package/'.length)).sort(),
    exists: (path) => entries.has(entryPath(path)) || [...entries.keys()].some((entry) => entry.startsWith(`${entryPath(path)}/`)),
  };
}
