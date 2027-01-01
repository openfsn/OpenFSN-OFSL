// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/version-3-0-0-and-test-migration
// 原生交付包 API Catalog v2 与真实 C ABI 头文件声明逐条核验模块。

import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadPackageApi } from '@openfsn/package-config/api';
import { isPathInside } from '@openfsn/package-config/internal';
import { escapeRegExp } from '../sdk/package-api-target-support.mjs';

const DEFERRED_SYMBOL_KEYS = Object.freeze([
  'start',
  'requestTake',
  'complete',
  'poll',
  'take',
  'cancel',
  'destroy',
]);

const OPERATION_CALLABLE_KEYS = Object.freeze(['poll', 'take', 'payloadTake', 'cancel', 'destroy']);

// 仅剥离 C/C++ 注释并保留字符串字面量与换行（供检查 #include "..." 与真实 C 声明）。
export function stripCommentsOnly(src) {
  let out = '';
  for (let i = 0, n = src.length; i < n;) {
    const c = src[i], nx = src[i + 1] ?? '';
    if (c === '/' && nx === '/') { while (i < n && src[i] !== '\n') { out += ' '; i += 1; } }
    else if (c === '/' && nx === '*') {
      out += '  '; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i += 1; }
      if (i < n) { out += '  '; i += 2; }
    } else if (c === '"' || c === '\'') {
      const q = c; out += c; i += 1;
      while (i < n) {
        if (src[i] === '\\' && i + 1 < n) { out += src[i] + src[i + 1]; i += 2; continue; }
        out += src[i]; const end = src[i] === q; i += 1; if (end) break;
      }
    } else { out += c; i += 1; }
  }
  return out;
}

// 规范化 C 声明空白符，保留类型与参数标点结构以实现逐字符等价核对。
export function normalizeCDeclaration(text) {
  return String(text ?? '')
    .replace(/\s+/gu, ' ')
    .replace(/\s*\(\s*/gu, '(')
    .replace(/\s*\)\s*/gu, ')')
    .replace(/\s*,\s*/gu, ', ')
    .replace(/\s*;\s*/gu, ';')
    .trim();
}

function readSingleHeaderSource(pkgDir, relativePath, cache) {
  if (cache.has(relativePath)) return cache.get(relativePath);
  const entry = { ok: false, error: '头文件路径无效', raw: '', normalized: '' };
  if (typeof relativePath !== 'string' || relativePath.length === 0 || relativePath.includes('\\') || relativePath.startsWith('/')) {
    cache.set(relativePath, entry);
    return entry;
  }
  const canonicalRoot = (process.platform === 'win32' ? realpathSync.native : realpathSync)(pkgDir);
  const segments = relativePath.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    cache.set(relativePath, entry);
    return entry;
  }
  let current = canonicalRoot;
  for (let i = 0; i < segments.length; i += 1) {
    current = join(current, segments[i]);
    let st;
    try { st = lstatSync(current); } catch {
      cache.set(relativePath, { ...entry, error: `头文件不存在：${relativePath}` });
      return cache.get(relativePath);
    }
    if (st.isSymbolicLink() || (i < segments.length - 1 ? !st.isDirectory() : !st.isFile())) {
      cache.set(relativePath, { ...entry, error: `头文件不是包内普通文件：${relativePath}` });
      return cache.get(relativePath);
    }
  }
  const canonicalFile = (process.platform === 'win32' ? realpathSync.native : realpathSync)(current);
  if (!isPathInside(canonicalRoot, canonicalFile)) {
    cache.set(relativePath, { ...entry, error: `头文件越出包根：${relativePath}` });
    return cache.get(relativePath);
  }
  // 故意只读取单一目标头文件，不展开 #include 闭包，防止聚合头掩盖 cAbi.header 错指。
  const raw = stripCommentsOnly(readFileSync(canonicalFile, 'utf8'));
  const normalized = normalizeCDeclaration(raw);
  const loaded = { ok: true, error: null, raw, normalized };
  cache.set(relativePath, loaded);
  return loaded;
}

function headerContainsPrototype(normalizedHeader, prototype) {
  const target = normalizeCDeclaration(prototype);
  if (!target || !target.endsWith(';')) return false;
  let offset = 0;
  while (offset <= normalizedHeader.length - target.length) {
    const idx = normalizedHeader.indexOf(target, offset);
    if (idx < 0) return false;
    const prev = idx === 0 ? '' : normalizedHeader[idx - 1];
    if (!/[A-Za-z0-9_]/u.test(prev)) return true;
    offset = idx + 1;
  }
  return false;
}

function headerHasIdentifier(rawHeader, identifier) {
  return typeof identifier === 'string'
    && identifier.length > 0
    && new RegExp(`\\b${escapeRegExp(identifier)}\\b`, 'u').test(rawHeader);
}

function headerHasFunctionDecl(rawHeader, fnName) {
  return typeof fnName === 'string'
    && fnName.length > 0
    && new RegExp(`\\b${escapeRegExp(fnName)}\\s*\\(`, 'u').test(rawHeader);
}

function verifySymbolCAbiAgainstHeader(symbol, pkgDir, headerCache, fail) {
  const c = symbol.cAbi;
  if (!c) return;
  if (typeof c.header !== 'string' || c.header.length === 0) {
    fail('API', `${symbol.id} 缺少 cAbi.header`);
    return;
  }
  const hdr = readSingleHeaderSource(pkgDir, c.header, headerCache);
  if (!hdr.ok) {
    fail('API', `${symbol.id} ${hdr.error}`);
    return;
  }
  if (typeof c.prototype !== 'string' || c.prototype.trim().length === 0) {
    fail('API', `${symbol.id} 缺少 cAbi.prototype`);
  } else if (!headerContainsPrototype(hdr.normalized, c.prototype)) {
    fail('API', `${symbol.id} cAbi.prototype 未精确存在于 ${c.header}：${c.prototype}`);
  }

  if (c.asyncKind === 'async') {
    const op = c.operationSymbols;
    if (!op || typeof op !== 'object') {
      fail('API', `${symbol.id} asyncKind=async 缺少 cAbi.operationSymbols`);
      return;
    }
    const expectedOutDecl = `${op.handleType}** out_operation`;
    if (!Array.isArray(c.returns?.cDecls) || !c.returns.cDecls.includes(expectedOutDecl)) {
      fail('API', `${symbol.id} async returns.cDecls 未声明 ${expectedOutDecl}`);
    }
    if (typeof c.prototype === 'string' && !normalizeCDeclaration(c.prototype).includes(expectedOutDecl)) {
      fail('API', `${symbol.id} async prototype 未声明 ${expectedOutDecl}`);
    }
    for (const key of ['handleType', 'stateType']) {
      if (!headerHasIdentifier(hdr.raw, op[key])) {
        fail('API', `${symbol.id} operationSymbols.${key} (${op[key]}) 未存在于 ${c.header}`);
      }
    }
    for (const key of OPERATION_CALLABLE_KEYS) {
      if (key === 'payloadTake' && op.payloadTake === undefined) continue;
      if (!headerHasFunctionDecl(hdr.raw, op[key])) {
        fail('API', `${symbol.id} operationSymbols.${key} (${op[key]}) 未在 ${c.header} 中声明`);
      }
    }
  } else if (c.asyncKind === 'deferred') {
    const def = c.deferredSymbols;
    if (!def || typeof def !== 'object') {
      fail('API', `${symbol.id} asyncKind=deferred 缺少 cAbi.deferredSymbols`);
      return;
    }
    for (const key of DEFERRED_SYMBOL_KEYS) {
      if (!headerHasFunctionDecl(hdr.raw, def[key])) {
        fail('API', `${symbol.id} deferredSymbols.${key} (${def[key]}) 未在 ${c.header} 中声明`);
      }
    }
  }
}

export function validateApiV2(pkg, fail, { walkFiles, maxApiFileBytes }) {
  const rel = 'docs/api/base.api.json';
  const baseAbs = resolve(pkg.pkgDir, rel);
  let exists = false;
  try { exists = lstatSync(baseAbs).isFile(); } catch { exists = false; }
  if (!exists) { fail('API', `缺少 ${rel}`); return 0; }
  let loaded;
  try {
    loaded = loadPackageApi({
      packageRoot: pkg.pkgDir,
      apiPath: rel,
      packageMetadata: { name: pkg.manifest.name, version: pkg.manifest.version },
    });
  } catch (e) {
    const detail = Array.isArray(e?.diagnostics)
      ? e.diagnostics.slice(0, 4).map((x) => `${x.path}:${x.code}`).join('; ')
      : String(e?.message ?? e);
    fail('API', `loadPackageApi 失败（${detail}）`);
    return 0;
  }
  if (loaded.catalog.schemaVersion !== 2) fail('API', `schemaVersion=${loaded.catalog.schemaVersion} != 2`);
  for (const f of walkFiles(resolve(pkg.pkgDir, 'docs', 'api'))) {
    if (f.relPath.endsWith('.json') && f.size > maxApiFileBytes) fail('API', `docs/api/${f.relPath} 超 40KB`);
  }
  const headerCache = new Map();
  for (const s of loaded.symbols) {
    if (/\bOFSLError\b/u.test(`${s.id ?? ''} ${s.name ?? ''} ${s.owner ?? ''} ${(s.bindings ?? []).map((b) => `${b.name ?? ''} ${b.declaration ?? ''}`).join(' ')}`)) {
      fail('API', `残留 OFSLError（${s.id}）`);
    }
    if (s.kind === 'method' || s.kind === 'function') {
      const c = s.cAbi;
      const okIdx = c && (c.contextParameterIndex === null || (Number.isInteger(c.contextParameterIndex) && c.contextParameterIndex >= 0));
      if (!c?.cSymbol || !okIdx || !Array.isArray(c.parameters) || !c.returns || typeof c.returns !== 'object') {
        fail('API', `${s.id} 缺 cAbi`);
      }
      if (!Array.isArray(s.permissions?.requires?.all)) fail('API', `${s.id} 缺 permissions.requires.all`);
    }
    if (s.cAbi) verifySymbolCAbiAgainstHeader(s, pkg.pkgDir, headerCache, fail);
    if (s.kind === 'resource' && (!s.resource?.cType || !Array.isArray(s.resource.createCSymbols))) {
      fail('API', `${s.id} 缺 resource 配对`);
    }
  }
  return loaded.symbols.length;
}
