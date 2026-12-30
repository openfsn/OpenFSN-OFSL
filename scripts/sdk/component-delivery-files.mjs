import assert from 'node:assert/strict';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { normalizeRelativeConfigPath, readRegularFile } from '@openfsn/package-config/internal';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { safeRelative, sha256, slash } from './versioned-delivery-candidate.mjs';

export function safeDeliveryPath(value) {
  safeRelative(value);
  assert.notEqual(normalizeRelativeConfigPath(value), null, `交付路径不安全：${value}`);
  return value;
}

export function assertPlainDirectory(path, label) {
  assert.ok(isAbsolute(path), `${label}必须是绝对路径`);
  const actual = resolve(path);
  const stat = lstatSync(actual);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), `${label}必须是无链接目录`);
  assert.equal(realpathSync(actual), actual, `${label}不得经过链接或大小写别名`);
  return actual;
}

// 对已有路径逐段核对目录项，兼容大小写敏感和不敏感文件系统。
export function assertOwnedEntry(root, path, { allowMissing = false, allowBase = false } = {}) {
  assertOwnedPath({ baseRoot: root, target: path, allowBase, label: '组件交付路径' });
  const rel = relative(root, path);
  if (!rel) return;
  let current = root;
  const parts = rel.split(sep);
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const names = readdirSync(current);
    const aliases = names.filter((name) => name.toLowerCase() === part.toLowerCase());
    assert.ok(aliases.length <= 1 && (!aliases.length || aliases[0] === part), `路径大小写别名：${path}`);
    if (!aliases.length) {
      assert.ok(allowMissing, `路径不存在：${path}`);
      return;
    }
    current = resolve(current, part);
    const stat = lstatSync(current);
    assert.ok(!stat.isSymbolicLink(), `路径包含链接：${current}`);
    if (i < parts.length - 1) assert.ok(stat.isDirectory(), `路径父级不是目录：${current}`);
  }
}

export function readOwnedFile(root, path) {
  assertOwnedEntry(root, path);
  return readRegularFile(path);
}

export function readBoundFile(root, descriptor, label) {
  assert.ok(descriptor && typeof descriptor === 'object' && !Array.isArray(descriptor), `${label}描述无效`);
  const path = safeDeliveryPath(descriptor.path);
  assert.ok(Number.isSafeInteger(descriptor.bytes) && descriptor.bytes >= 0, `${label}大小无效`);
  assert.match(descriptor.sha256 ?? '', /^[0-9a-f]{64}$/u, `${label}摘要无效`);
  const data = readOwnedFile(root, resolve(root, ...path.split('/')));
  assert.equal(data.length, descriptor.bytes, `${label}大小漂移：${path}`);
  assert.equal(sha256(data), descriptor.sha256, `${label}原字节漂移：${path}`);
  return data;
}

export function uniqueCaseInsensitive(values, label) {
  const keys = new Set();
  for (const value of values) {
    const key = value.toLowerCase();
    assert.ok(!keys.has(key), `${label}存在重复或大小写别名：${value}`);
    keys.add(key);
  }
}

export function inspectComponentTree(root, owner) {
  const result = [];
  const visit = (directory) => {
    assertOwnedEntry(owner, directory, { allowBase: directory === owner });
    const names = readdirSync(directory);
    uniqueCaseInsensitive(names, '组件目录');
    for (const name of names.sort()) {
      const path = resolve(directory, name);
      const entry = lstatSync(path);
      assert.ok(!entry.isSymbolicLink(), `组件包含链接：${path}`);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) result.push(slash(relative(root, path)));
      else throw new Error(`组件包含特殊文件：${path}`);
    }
  };
  visit(root);
  return result;
}

export function assertDisjointPaths(paths, label) {
  const normalized = paths.map((path) => safeDeliveryPath(path).toLowerCase());
  uniqueCaseInsensitive(normalized, label);
  for (let i = 0; i < normalized.length; i += 1) {
    for (let j = i + 1; j < normalized.length; j += 1) {
      assert.ok(!normalized[i].startsWith(`${normalized[j]}/`) && !normalized[j].startsWith(`${normalized[i]}/`), `${label}路径重叠`);
    }
  }
}

export function sameFileIdentity(path, expected) {
  try {
    const actual = lstatSync(path, { bigint: true });
    // Windows 的 lstat.dev 可能为零；无链接路径上仍可比较精确文件 ID。
    return !actual.isSymbolicLink() && expected.ino !== 0n && actual.ino === expected.ino
      && (actual.dev === 0n || expected.dev === 0n || actual.dev === expected.dev);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
