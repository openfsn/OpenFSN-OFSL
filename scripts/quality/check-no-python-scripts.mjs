// 全仓零Py静态门禁：直接解析仓库 Git 索引扫描受跟踪 .py 文件，仅放行第三方开源目录与上游 Botan 调用包装。

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoFailures, repoRoot } from '../lib/ofsl-contract-utils.mjs';

/** 允许保留的上游构建包装路径（非 OFSL 自研业务/测试脚本）。 */
export const ALLOWED_PYTHON_EXACT_PATHS = Object.freeze(new Set([
  'cmake/botan_configure.py',
]));

/** 允许保留的第三方上游源码目录前缀。 */
export const ALLOWED_PYTHON_PREFIXES = Object.freeze([
  'third_party/',
]);

/**
 * 判断仓库相对路径是否属于零Py门禁的白名单豁免范围。
 */
export function isAllowedPythonPath(relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    return false;
  }
  const normalized = relativePath.replaceAll('\\', '/');
  if (normalized.startsWith('/') || normalized.split('/').includes('..')) {
    return false;
  }
  if (ALLOWED_PYTHON_EXACT_PATHS.has(normalized)) {
    return true;
  }
  return ALLOWED_PYTHON_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

function resolveGitIndexPath(root) {
  const dotGitPath = resolve(root, '.git');
  if (!existsSync(dotGitPath)) {
    throw new Error(`未找到 Git 目录或文件：${dotGitPath}`);
  }
  const stat = lstatSync(dotGitPath);
  if (stat.isDirectory()) {
    return resolve(dotGitPath, 'index');
  }
  const pointer = readFileSync(dotGitPath, 'utf8').trim();
  const match = pointer.match(/^gitdir:\s*(.+)$/u);
  if (!match) {
    throw new Error(`无法解析 .git 工作树指针：${dotGitPath}`);
  }
  return resolve(dirname(dotGitPath), match[1].trim(), 'index');
}

function readGitVarInt(buffer, startOffset) {
  let offset = startOffset;
  let byte = buffer[offset];
  offset += 1;
  let value = byte & 0x7f;
  while ((byte & 0x80) !== 0) {
    value += 1;
    byte = buffer[offset];
    offset += 1;
    value = (value << 7) + (byte & 0x7f);
  }
  return { value, nextOffset: offset };
}

/**
 * 解析 Git DIRC 索引（v2/v3/v4），返回所有受跟踪且当前磁盘仍存在的 .py 路径。
 */
export function listTrackedPythonFiles(root = repoRoot) {
  const indexPath = resolveGitIndexPath(root);
  const buffer = readFileSync(indexPath);
  if (buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'DIRC') {
    throw new Error(`无效的 Git 索引文件头：${indexPath}`);
  }
  const version = buffer.readUInt32BE(4);
  if (version < 2 || version > 4) {
    throw new Error(`不支持的 Git 索引版本：${version}`);
  }
  const entryCount = buffer.readUInt32BE(8);
  const files = [];
  let offset = 12;
  let previousPath = '';

  for (let index = 0; index < entryCount; index += 1) {
    const entryStart = offset;
    offset += 60;
    const flags = buffer.readUInt16BE(offset);
    offset += 2;
    if (version >= 3 && (flags & 0x4000) !== 0) {
      offset += 2;
    }

    let entryPath;
    if (version === 4) {
      const strip = readGitVarInt(buffer, offset);
      offset = strip.nextOffset;
      const nulIndex = buffer.indexOf(0, offset);
      if (nulIndex === -1) {
        throw new Error(`Git v4 索引条目缺少结束符：index=${index}`);
      }
      const suffix = buffer.toString('utf8', offset, nulIndex);
      entryPath = `${previousPath.slice(0, previousPath.length - strip.value)}${suffix}`;
      previousPath = entryPath;
      offset = nulIndex + 1;
    } else {
      const nulIndex = buffer.indexOf(0, offset);
      if (nulIndex === -1) {
        throw new Error(`Git 索引条目缺少结束符：index=${index}`);
      }
      entryPath = buffer.toString('utf8', offset, nulIndex);
      const consumed = nulIndex - entryStart + 1;
      const padded = (consumed + 7) & ~7;
      offset = entryStart + padded;
    }

    const normalized = entryPath.replaceAll('\\', '/');
    if (normalized.endsWith('.py') && existsSync(resolve(root, normalized))) {
      files.push(normalized);
    }
  }

  return [...new Set(files)].sort();
}

/**
 * 过滤出违背零Py门禁的受跟踪 .py 文件。
 */
export function findDisallowedPythonScripts(files) {
  return files.filter((file) => !isAllowedPythonPath(file)).sort();
}

function main() {
  const trackedPythonFiles = listTrackedPythonFiles(repoRoot);
  const disallowed = findDisallowedPythonScripts(trackedPythonFiles);
  const failures = disallowed.map(
    (file) => `${file}: 禁止存在非白名单Py脚本（仅放行 third_party/** 与 cmake/botan_configure.py）`,
  );
  assertNoFailures(
    failures,
    `零Py门禁：已扫描 ${trackedPythonFiles.length} 个受跟踪 .py 文件，全部属于允许白名单`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
