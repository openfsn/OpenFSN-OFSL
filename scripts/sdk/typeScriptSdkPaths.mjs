import { lstatSync, readdirSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';

function pathInfo(path) {
  try { return lstatSync(path); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function assertUnlinkedPath(root, target) {
  assertOwnedPath({ baseRoot: root, target, label: target, allowBase: true });
  // existsSync 会把悬空链接视作不存在，仍需逐段检查链接本体。
  let current = root;
  for (const segment of ['', ...relative(root, target).split(/[\\/]+/).filter(Boolean)]) {
    current = resolve(current, segment);
    if (pathInfo(current)?.isSymbolicLink()) throw new Error(`拒绝通过 symlink/Junction 编译 SDK：${current}`);
  }
}

function assertUnlinkedTree(root, directory, skipNodeModules = false) {
  assertUnlinkedPath(root, directory);
  if (!pathInfo(directory)?.isDirectory()) return;
  for (const name of readdirSync(directory)) {
    if (skipNodeModules && name === 'node_modules') continue;
    const child = resolve(directory, name);
    assertUnlinkedPath(root, child);
    if (pathInfo(child)?.isDirectory()) assertUnlinkedTree(root, child);
  }
}

function overlaps(left, right) {
  const child = relative(left, right);
  return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith('../') && !child.startsWith('..\\'));
}

export function assertTypeScriptSdkPaths({ root, source, output, entry, sameDirectory, runtimeSource, runtimeOwnerRoot }) {
  assertUnlinkedPath(root, source);
  assertUnlinkedPath(root, output);
  assertUnlinkedPath(runtimeOwnerRoot, runtimeSource);
  for (const directory of [source, output]) {
    if (overlaps(runtimeSource, directory) || overlaps(directory, runtimeSource)) {
      throw new Error(`拒绝编译或覆盖 Runtime 源 owner：${directory}`);
    }
  }
  const sourceConfig = resolve(source, 'tsconfig.json');
  assertUnlinkedPath(root, sourceConfig);
  if (!pathInfo(sourceConfig)?.isFile()) throw new Error(`缺少 tsconfig.json：${sourceConfig}`);
  const segments = typeof entry === 'string' ? entry.replaceAll('\\', '/').split('/') : [];
  if (!segments.length || !entry.endsWith('.ts') || entry.endsWith('.d.ts')
    || segments.some((part) => !part || part === '.' || part === '..' || /[:\0<>"|?*]|[. ]$/u.test(part))) {
    throw new Error(`拒绝非法 TypeScript SDK 包内入口：${entry}`);
  }
  const entryPath = resolve(source, ...segments);
  assertUnlinkedPath(root, entryPath);
  if (!pathInfo(entryPath)?.isFile()) throw new Error(`缺少 TypeScript SDK 入口：${entryPath}`);
  if (!sameDirectory && pathInfo(output)
    && (!pathInfo(output).isDirectory() || readdirSync(output).length > 0)) {
    throw new Error(`拒绝覆盖既有非空 TypeScript SDK 隔离输出：${output}`);
  }
  assertUnlinkedTree(root, source, true);
  assertUnlinkedTree(runtimeOwnerRoot, runtimeSource, true);
  for (const directory of new Set([source, output])) {
    for (const path of ['package.json', 'tsconfig.json', 'node_modules/@openfsn/ofsl-runtime']) {
      assertUnlinkedPath(root, resolve(directory, path));
    }
    const base = segments.join('/').slice(0, -3);
    for (const variant of new Set([base, base.toLowerCase()])) {
      for (const suffix of ['.js', '.d.ts']) {
        const target = resolve(directory, `${variant}${suffix}`);
        assertUnlinkedPath(root, target);
        if (pathInfo(target) && !pathInfo(target).isFile()) throw new Error(`拒绝清理非文件 SDK 派生入口：${target}`);
      }
    }
  }
}
