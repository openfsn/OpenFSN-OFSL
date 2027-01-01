// 组件包只在调用方提供的独占槽内写入；路径和摘要共用同一实现。
import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { findOfslPackage } from '../lib/ofsl-package-plan-loader.mjs';

export const slash = (path) => path.split(sep).join('/');

export function slotPath(root, path) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || /^[A-Za-z]:/u.test(path)
      || path.replaceAll('\\', '/').split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`组件包路径非法：${String(path)}`);
  }
  const target = resolve(root, ...path.replaceAll('\\', '/').split('/'));
  assertOwnedPath({ baseRoot: root, target, label: '组件包文件' });
  return target;
}

export function copyComponentFile(source, root, path) {
  const stat = lstatSync(source);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`组件输入必须是普通文件：${source}`);
  const target = slotPath(root, path);
  mkdirSync(dirname(target), { recursive: true });
  if (existsSync(target)) {
    if (!lstatSync(target).isFile() || !readFileSync(source).equals(readFileSync(target))) {
      throw new Error(`组件资产路径冲突：${path}`);
    }
    return;
  }
  copyFileSync(source, target, constants.COPYFILE_EXCL);
}

export function writeComponentFile(root, path, bytes) {
  const target = slotPath(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes, { flag: 'wx' });
}

export function walkComponentFiles(root, excluded = new Set()) {
  const visit = (directory, prefix = '') => readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).flatMap((entry) => {
      if (!prefix && excluded.has(entry.name)) return [];
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error(`组件树不允许链接：${path}`);
      if (entry.isDirectory()) return visit(resolve(directory, entry.name), path);
      if (!entry.isFile()) throw new Error(`组件树必须由普通文件组成：${path}`);
      return [path];
    });
  return visit(root);
}

export function identityOf(path) {
  const content = readFileSync(path);
  return { bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') };
}

export function exactDependencies(plan, identity, { web = false } = {}) {
  const result = {};
  for (const [id, edge] of Object.entries(identity.dependencies)) {
    if (web && !edge.kinds.some((kind) => kind === 'sdk' || kind === 'runtime')) continue;
    if (!web && !edge.kinds.some((kind) => kind === 'static' || kind === 'dynamic' || kind === 'header')) continue;
    const dependency = findOfslPackage(plan, id);
    if (dependency.publish && dependency.name !== identity.name) result[dependency.name] = edge.version;
  }
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

export function componentFiles(root) {
  return walkComponentFiles(root).filter((path) => path !== 'openfsn.package.json')
    .map((path) => ({ path, ...identityOf(resolve(root, ...path.split('/'))) }));
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function writeJson(root, path, value) {
  writeComponentFile(root, path, `${JSON.stringify(value, null, 2)}\n`);
}
