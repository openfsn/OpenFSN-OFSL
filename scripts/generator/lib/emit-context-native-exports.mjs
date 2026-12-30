// Native 导出必须复用已冻结 IDL 与运行时头，避免 Windows DEF 和 WASM/C ABI 投影各自维护符号表。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { readJson, repoRoot } from '../../lib/ofsl-contract-utils.mjs';

const CONTEXT_HEADER_PATH = 'cpp/runtime/ofsn_context.h';
const AUTHORITY_HEADER_PATH = 'cpp/runtime/ofsn_authority.h';
const FOUNDATION_IDL_PATH = 'ofsl/idl/foundation/foundation.json';
const FOUNDATION_RUNTIME_IMPLEMENTATION_PATH = 'cpp/runtime/ofsn_runtime.cpp';

export function buildNativeExportSurface({ moduleName, isFoundation, functions = [], foundationSymbols = [] } = {}) {
  const moduleSymbols = uniqueSymbols([
    ...functions.flatMap((fn) => {
      const cAbiSymbol = fn?.isDeferredOperation === true && typeof fn?.asyncPublicMethod !== 'string'
        ? null
        : fn?.cAbi?.cName;
      const operationSymbols = Object.values(fn?.operationModel?.symbols ?? {})
        .filter((symbol) => symbol !== cAbiSymbol);
      return [
        cAbiSymbol,
        ...operationSymbols,
      ].filter(Boolean);
    }),
  ], `${moduleName ?? 'unknown'} module`);
  const sharedFoundationSymbols = (isFoundation ? foundationSymbols : loadFoundationSymbols())
    .filter(isExportedFoundationSymbol)
    .map(foundationCSymbol);
  assertFoundationRuntimeDefinitions(sharedFoundationSymbols);
  const contextSymbols = isFoundation ? [] : collectCHeaderSymbols(CONTEXT_HEADER_PATH);
  const authoritySymbols = isFoundation ? [] : [...collectCHeaderSymbols(AUTHORITY_HEADER_PATH), ...collectCHeaderSymbols('cpp/runtime/ofsn_policy.h')];
  const symbols = uniqueSymbols([
    ...moduleSymbols,
    ...contextSymbols,
    ...authoritySymbols,
    ...sharedFoundationSymbols,
  ], `${moduleName ?? 'unknown'} native export`);
  return Object.freeze({
    moduleSymbols: Object.freeze(moduleSymbols),
    contextSymbols: Object.freeze(contextSymbols),
    authoritySymbols: Object.freeze(authoritySymbols),
    foundationSymbols: Object.freeze(sharedFoundationSymbols),
    symbols: Object.freeze(symbols),
  });
}

export function collectCHeaderSymbols(relativePath) {
  const source = readFileSync(resolve(repoRoot, relativePath), 'utf8');
  return collectCHeaderSymbolsFromSource(source, relativePath);
}

export function collectCHeaderSymbolsFromSource(source, scope = 'C header') {
  const symbols = [...String(source).matchAll(C_FUNCTION_DECLARATION)].map((match) => match[1]);
  return uniqueSymbols(symbols, scope);
}

export function parseNativeExportDefinition(source, scope = 'Native DEF') {
  const lines = String(source).split(/\r?\n/u).map((line) => line.trim());
  const markers = lines.reduce((indices, line, index) => (line === 'EXPORTS' ? [...indices, index] : indices), []);
  if (markers.length !== 1) throw new Error(`${scope} must contain exactly one EXPORTS section`);
  const symbols = lines.slice(markers[0] + 1).filter((line) => line.length > 0 && !line.startsWith(';'));
  return uniqueSymbols(symbols, scope);
}

function loadFoundationSymbols() {
  return readJson(FOUNDATION_IDL_PATH).contract?.globalSymbols ?? [];
}

function assertFoundationRuntimeDefinitions(symbols) {
  const source = readFileSync(resolve(repoRoot, FOUNDATION_RUNTIME_IMPLEMENTATION_PATH), 'utf8');
  for (const symbol of symbols) {
    const expression = new RegExp(`\\b${symbol}\\s*\\([^;{}]*\\)\\s*\\{`, 'su');
    if (!expression.test(source)) {
      throw new Error(`Foundation Runtime implementation is missing: ${symbol}`);
    }
  }
}

function isExportedFoundationSymbol(symbol) {
  const v2 = symbol?.v2 ?? symbol;
  return v2.action !== 'delete' && v2.exposure !== 'internal';
}

function foundationCSymbol(symbol) {
  const cName = symbol?.cName ?? symbol?.v2?.cSymbol ?? symbol?.name;
  if (typeof cName !== 'string' || !/^ofsn_[a-z][a-z0-9_]*$/.test(cName)) {
    throw new Error(`Foundation native export is invalid: ${cName ?? '[missing]'}`);
  }
  return cName;
}

function uniqueSymbols(symbols, scope) {
  const result = [];
  const seen = new Set();
  for (const symbol of symbols) {
    if (typeof symbol !== 'string' || !/^ofsn_[a-z][a-z0-9_]*$/.test(symbol)) {
      throw new Error(`${scope} C symbol is invalid: ${symbol ?? '[missing]'}`);
    }
    if (seen.has(symbol)) throw new Error(`${scope} C symbol is duplicated: ${symbol}`);
    seen.add(symbol);
    result.push(symbol);
  }
  return result;
}

// DEF 只能导出完整函数声明；函数指针 typedef 中的 carrier 不是 ABI 函数。
const C_FUNCTION_DECLARATION = /^(?!\s*typedef\b)\s*(?:[A-Za-z_][A-Za-z0-9_]*|\*)[A-Za-z0-9_\s*]*?\b(ofsn_[a-z][a-z0-9_]*)\s*\((?:[^()]|\([^()]*\))*\)\s*;/gm;
