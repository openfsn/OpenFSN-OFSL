// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/package-api-v2
import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { loadPackageApi, verifyPackageApiOwnership } from '@openfsn/package-config/api';
import { isPathInside, readRegularFile } from '@openfsn/package-config/internal';
import { buildFoundationSymbols } from './package-api-foundation.mjs';
import { writePackageWasmAssetResolver } from './materialize-package-assets.mjs';
import {
  hasPackageScriptClassMember,
  hasPackageScriptFunction,
  hasPackageScriptType,
  hasPackageScriptValue,
  loadPackageScriptBindings,
} from './package-api-script-exports.mjs';
import {
  buildModuleErrorSymbols,
  collectExportTargets,
  escapeRegExp,
  resolveMethodCAbi,
  resolveMethodPermissions,
  resolveMethodTargetSupport,
  resolveOwnerTargetSupport,
  resolveResourceMetadata,
  resolveServiceTargetSupport,
  validatePackageFiles,
} from './package-api-target-support.mjs';

const DEFAULT_API_PATH = 'docs/api/base.api.json';
const CATALOG_PRODUCER = '@openfsn/ofsl-api-catalog';
const MAX_API_DOCUMENT_BYTES = 32 * 1024;
const PACKAGE_NAME = /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/u;
const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-((?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;

export function writePackageApiCatalog({
  packageRoot,
  surfaceKind,
  packageIdentity,
  moduleName,
  sdkSurface,
  emitContext,
  emitContexts,
  bindings,
  apiPath = DEFAULT_API_PATH,
  wasmAssets = false,
  wasmAssetSource,
  wasmAssetPaths,
} = {}) {
  if (wasmAssets && surfaceKind === 'package' && !wasmAssetSource) {
    throw new TypeError('WASM 正式 API writer 必须提供 receipt 与包计划真实来源');
  }
  const canonicalRoot = canonicalPackageRoot(packageRoot);
  const contexts = normalizeEmitContexts({ emitContext, emitContexts, moduleName, sdkSurface });
  const identity = resolvePackageIdentity(canonicalRoot, surfaceKind, packageIdentity);
  const normalizedApiPath = normalizePackageApiPath(apiPath);
  const descriptors = normalizeBindings(bindings, contexts);
  const packageMetadata = readPackageJson(canonicalRoot, surfaceKind);
  if (surfaceKind === 'package') {
    validatePackageFiles(packageMetadata, normalizedApiPath, descriptors);
  }

  const scriptBindings = loadPackageScriptBindings(canonicalRoot, descriptors);
  const wasmExports = readWasmExports(canonicalRoot, descriptors);
  const headerSources = readBindingHeaders(canonicalRoot, descriptors);
  const symbols = collectPublicSymbols(contexts, descriptors, wasmExports, headerSources, scriptBindings);
  const documents = buildDocuments(identity, descriptors, symbols);
  writeDocuments(canonicalRoot, normalizedApiPath, documents, packageMetadata, descriptors, identity);
  if (wasmAssets && surfaceKind === 'package') writePackageWasmAssetResolver({ packageRoot: canonicalRoot, bindings: descriptors, wasmAssetSource, assetPaths: wasmAssetPaths });

  return loadPackageApi({
    packageRoot: canonicalRoot,
    apiPath: normalizedApiPath,
    packageMetadata: identity,
  });
}

function canonicalPackageRoot(packageRoot) {
  if (typeof packageRoot !== 'string' || packageRoot.length === 0) {
    throw new TypeError('packageRoot 必须是已存在的包目录');
  }
  const canonicalRoot = realpathSync(resolve(packageRoot));
  if (!statSync(canonicalRoot).isDirectory()) throw new TypeError('packageRoot 必须是已存在的包目录');
  return canonicalRoot;
}

function normalizeEmitContexts({ emitContext, emitContexts, moduleName, sdkSurface }) {
  const contexts = emitContexts ?? (emitContext ? [emitContext] : []);
  if (!Array.isArray(contexts) || contexts.length === 0 || contexts.some((context) => (
    !context || typeof context.moduleName !== 'string' || !Array.isArray(context.publicOwnerModels)
  ))) {
    throw new TypeError('必须提供由现有 Generator 链生成的公开 emit context');
  }
  if (new Set(contexts.map((context) => context.moduleName)).size !== contexts.length) {
    throw new TypeError('emitContexts 不得重复包含同一模块');
  }
  if (contexts.length === 1) {
    if (moduleName !== undefined && contexts[0].moduleName !== moduleName) {
      throw new TypeError('moduleName 与真实 emit context 不一致');
    }
    if (sdkSurface !== undefined && contexts[0].sdkSurface !== sdkSurface) {
      throw new TypeError('sdkSurface 与真实 emit context 不一致');
    }
  } else if (moduleName !== undefined || sdkSurface !== undefined) {
    throw new TypeError('组合 catalog 必须传入真实 emitContexts 数组，不得声明单一模块入口');
  }
  return [...contexts].sort((left, right) => compareText(left.moduleName, right.moduleName));
}

function resolvePackageIdentity(packageRoot, surfaceKind, packageIdentity) {
  if (!['package', 'module-delivery'].includes(surfaceKind)) {
    throw new TypeError('surfaceKind 必须为 package 或 module-delivery');
  }
  const packageJsonPath = join(packageRoot, 'package.json');
  let actualIdentity = null;
  try {
    lstatSync(packageJsonPath);
    const parsed = JSON.parse(readRegularFile(packageJsonPath).toString('utf8'));
    actualIdentity = { name: parsed.name, version: parsed.version };
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw new TypeError('无法安全读取 package.json 身份');
  }
  if (surfaceKind === 'package' && actualIdentity === null) {
    throw new TypeError('package surface 必须从真实 package.json 读取包身份');
  }
  if (actualIdentity && packageIdentity !== undefined && !sameIdentity(actualIdentity, packageIdentity)) {
    throw new TypeError('传入包身份与 package.json 不一致');
  }
  const identity = actualIdentity ?? packageIdentity;
  if (!identity || !PACKAGE_NAME.test(identity.name ?? '') || !SEMVER.test(identity.version ?? '')) {
    throw new TypeError('catalog 必须使用真实包名与严格 SemVer 版本');
  }
  return { name: identity.name, version: identity.version };
}

function readPackageJson(packageRoot, surfaceKind) {
  const packageJsonPath = join(packageRoot, 'package.json');
  try {
    const parsed = JSON.parse(readRegularFile(packageJsonPath).toString('utf8'));
    return parsed;
  } catch (error) {
    if (surfaceKind === 'module-delivery' && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
    throw new TypeError('无法读取 package.json 的实际导出与文件配置');
  }
}

function normalizeCatalogPath(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\\') || value.startsWith('/')
      || /^[A-Za-z]:/u.test(value) || /[\u0000-\u001f<>:"|?*]/u.test(value)) {
    throw new TypeError(`${label} 必须是包内相对 POSIX 路径`);
  }
  const segments = value.split('/');
  if (segments.some((segment) => (
    segment.length === 0 || segment === '.' || segment === '..' || /[. ]$/u.test(segment)
    || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/iu.test(segment)
  ))) {
    throw new TypeError(`${label} 必须是包内相对 POSIX 路径`);
  }
  return value;
}

function normalizePackageApiPath(value) {
  if (typeof value !== 'string' || value.length === 0) throw new TypeError('API 路径必须是包内相对路径');
  const normalized = normalizeCatalogPath(value.replaceAll('\\', '/'), 'API 路径');
  if (!normalized.endsWith('.json')) throw new TypeError('API catalog 路径必须以 .json 结尾');
  return normalized;
}

function normalizeBindings(bindings, contexts) {
  if (!Array.isArray(bindings) || bindings.length === 0) throw new TypeError('必须显式提供实际交付 bindings');
  const modules = new Set(contexts.map((context) => context.moduleName));
  const ids = new Set();
  return bindings.map((binding, index) => {
    if (!binding || typeof binding !== 'object' || Array.isArray(binding)) {
      throw new TypeError(`bindings[${index}] 必须是对象`);
    }
    if (typeof binding.id !== 'string' || binding.id.trim() === '' || ids.has(binding.id)) {
      throw new TypeError(`bindings[${index}].id 必须非空且唯一`);
    }
    if (typeof binding.format !== 'string' || binding.format.trim() === '') {
      throw new TypeError(`bindings[${index}].format 必须是非空字符串`);
    }
    if (binding.language === 'wasm') {
      throw new TypeError(`bindings[${index}].language 不得使用 wasm`);
    }
    ids.add(binding.id);
    const entry = normalizeCatalogPath(binding.entry, `bindings[${index}].entry`);
    const declaration = binding.declaration === undefined
      ? undefined
      : normalizeCatalogPath(binding.declaration, `bindings[${index}].declaration`);
    const scopedModules = binding.moduleNames === undefined
      ? (binding.moduleName === undefined ? null : [binding.moduleName])
      : binding.moduleNames;
    if (binding.moduleNames !== undefined && binding.moduleName !== undefined) {
      throw new TypeError(`bindings[${index}] 只能设置 moduleName 或 moduleNames`);
    }
    if (scopedModules !== null && (!Array.isArray(scopedModules) || scopedModules.length === 0
        || scopedModules.some((name) => typeof name !== 'string' || !modules.has(name)))) {
      throw new TypeError(`bindings[${index}] 的模块范围必须引用已准备的真实 emit context`);
    }
    if (contexts.length > 1 && scopedModules === null) {
      throw new TypeError(`组合 catalog 的每个 binding 必须显式列出 moduleName 或 moduleNames`);
    }
    if (typeof binding.language === 'string' && binding.language.trim() === '') {
      throw new TypeError(`bindings[${index}].language 不得为空字符串`);
    }
    if (typeof binding.runtime === 'string' && binding.runtime.trim() === '') {
      throw new TypeError(`bindings[${index}].runtime 不得为空字符串`);
    }
    const projection = binding.projection ?? 'sdk';
    if (!['sdk', 'types'].includes(projection)
        || projection === 'types' && !['typescript', 'javascript'].includes(binding.language)) {
      throw new TypeError(`bindings[${index}].projection 仅允许 TS/JS 的 sdk 或 types`);
    }
    return {
      id: binding.id,
      ...(binding.language === undefined ? {} : { language: binding.language }),
      format: binding.format,
      projection,
      ...(binding.runtime === undefined ? {} : { runtime: binding.runtime }),
      entry,
      declaration,
      modules: scopedModules === null ? [...modules] : [...new Set(scopedModules)],
    };
  }).sort((left, right) => compareText(left.id, right.id));
}

function readWasmExports(packageRoot, bindings) {
  const exportsByBinding = new Map();
  for (const binding of bindings.filter((item) => item.format === 'wasm')) {
    const filename = resolvePackageFile(packageRoot, binding.entry);
    try {
      const module = new WebAssembly.Module(readRegularFile(filename));
      exportsByBinding.set(binding.id, new Map(WebAssembly.Module.exports(module).map((item) => [item.name, item.kind])));
    } catch {
      throw new TypeError(`WASM binding 不是有效的 WebAssembly.Module：${binding.id}`);
    }
  }
  return exportsByBinding;
}

function collectPublicSymbols(contexts, bindings, wasmExports, headerSources, scriptBindings) {
  const symbols = [];
  for (const context of contexts) {
    for (const owner of context.publicOwnerModels) {
      if (typeof owner.className === 'string') {
        const typeSymbol = buildTypeSymbol(context, owner, bindings, headerSources, scriptBindings);
        if (typeSymbol) symbols.push(typeSymbol);
      }
      for (const fn of owner.functions ?? []) {
        const methodSymbol = buildMethodSymbol(context, owner, fn, bindings, wasmExports, headerSources, scriptBindings);
        if (methodSymbol) symbols.push(methodSymbol);
      }
      for (const result of owner.resultModels ?? []) {
        const resultSymbol = buildResultTypeSymbol(context, owner, result, bindings, headerSources, scriptBindings);
        if (resultSymbol) symbols.push(resultSymbol);
      }
      if (owner.typeKind === 'union') symbols.push(...buildUnionCodecSymbols(context, owner, bindings, scriptBindings));
      if (owner.typeKind === 'enum') {
        const assertionSymbol = buildEnumAssertionSymbol(context, owner, bindings, scriptBindings);
        if (assertionSymbol) symbols.push(assertionSymbol);
      }
    }
    symbols.push(...buildFoundationSymbols(context, bindings, wasmExports, headerSources, scriptBindings, {
      matchingBindings, headerHasCFunction, headerHasCppMember, isCppLanguage,
      requireScriptClassMember, buildReference, buildResultTypeSymbol, qualifyCppOwner,
    }));
    symbols.push(...buildModuleErrorSymbols(context, bindings, headerSources, {
      matchingBindings, buildReference,
    }));
  }
  symbols.sort((left, right) => compareText(left.id, right.id));
  const ids = new Set();
  for (const symbol of symbols) {
    if (ids.has(symbol.id)) throw new TypeError(`公开符号 id 重复：${symbol.id}`);
    ids.add(symbol.id);
  }
  return symbols;
}

function buildTypeSymbol(context, owner, bindings, headerSources, scriptBindings) {
  const name = owner.className;
  const model = context.namedTypeModels?.[name]
    ?? Object.values(context.namedTypeModels ?? {}).find((candidate) => candidate.publicOwner === owner.owner)
    ?? {};
  const projectedTypeName = model.name ?? name;
  const kind = owner.typeKind ?? 'class';
  const references = [];
  for (const binding of matchingBindings(context, bindings, 'sdk')) {
    let bindingName = null;
    if (binding.language === 'c') {
      bindingName = model.kind === 'enum' ? model.cType
        : model.kind === 'union' ? model.cWireType
          : model.kind === 'resource' ? owner.resourceCType : null;
      if (!headerHasIdentifier(headerSources.get(binding.id), bindingName)) bindingName = null;
    } else if (isCppLanguage(binding.language)) {
      if (headerHasCppType(headerSources.get(binding.id), name)) bindingName = qualifyCppOwner(owner);
    } else if (binding.language === 'typescript') {
      requireScriptType(scriptBindings, binding, name);
      bindingName = name;
    } else if (binding.language === 'javascript' && !['alias', 'union'].includes(kind)) {
      requireScriptValue(scriptBindings, binding, name);
      bindingName = name;
    }
    if (bindingName) references.push(buildReference(binding, bindingName));
  }
  if (model.exposure !== 'internal') {
    for (const binding of matchingBindings(context, bindings, 'types')) {
      let bindingName = null;
      if (binding.language === 'typescript' && ['enum', 'struct'].includes(model.kind)) {
        requireScriptType(scriptBindings, binding, projectedTypeName);
        bindingName = projectedTypeName;
      }
      if (binding.language === 'javascript' && model.kind === 'enum') {
        requireScriptValue(scriptBindings, binding, projectedTypeName);
        bindingName = projectedTypeName;
      }
      if (bindingName) references.push(buildReference(binding, bindingName));
    }
  }
  const targetSupport = resolveOwnerTargetSupport(context, owner);
  const resource = kind === 'resource' ? resolveResourceMetadata(context, owner, model) : undefined;
  return references.length === 0 ? null : {
    id: `ofsl:${context.moduleName}:type:${name}`,
    kind,
    name,
    owner: owner.owner,
    ...(targetSupport ? { targetSupport } : {}),
    ...(resource ? { resource } : {}),
    bindings: references,
  };
}

function buildResultTypeSymbol(context, owner, result, bindings, headerSources, scriptBindings) {
  const references = [];
  for (const binding of matchingBindings(context, bindings, 'sdk')) {
    if (binding.language === 'typescript') {
      requireScriptType(scriptBindings, binding, result.name);
      references.push(buildReference(binding, result.name));
    }
    if (isCppLanguage(binding.language) && headerHasCppType(headerSources.get(binding.id), result.cppName)) {
      references.push(buildReference(binding, qualifyCppNamespace(owner, result.cppName)));
    }
  }
  for (const binding of matchingBindings(context, bindings, 'types')) {
    if (binding.language === 'typescript') {
      requireScriptType(scriptBindings, binding, result.name);
      references.push(buildReference(binding, result.name));
    }
  }
  const targetSupport = resolveServiceTargetSupport(context);
  return references.length === 0 ? null : {
    id: `ofsl:${context.moduleName}:type:${owner.owner}:${result.name}`,
    kind: 'type',
    name: result.name,
    owner: owner.owner,
    ...(targetSupport ? { targetSupport } : {}),
    bindings: references,
  };
}

function buildUnionCodecSymbols(context, owner, bindings, scriptBindings) {
  const matching = matchingBindings(context, bindings, 'sdk')
    .filter((binding) => binding.language === 'typescript' || binding.language === 'javascript');
  const targetSupport = resolveOwnerTargetSupport(context, owner);
  return [`encode${owner.className}Transport`, `decode${owner.className}Transport`].map((name) => ({
    id: `ofsl:${context.moduleName}:function:${owner.owner}:${name}`,
    kind: 'function',
    name,
    owner: owner.owner,
    ...(targetSupport ? { targetSupport } : {}),
    bindings: matching.map((binding) => {
      requireScriptFunction(scriptBindings, binding, name);
      return buildReference(binding, name);
    }),
  })).filter((symbol) => symbol.bindings.length > 0);
}

function buildEnumAssertionSymbol(context, owner, bindings, scriptBindings) {
  const enumModel = Object.values(context.namedTypeModels ?? {}).find((model) => (
    model.kind === 'enum' && model.publicOwner === owner.owner
  ));
  const name = `assert${enumModel?.name ?? owner.className}`;
  const references = matchingBindings(context, bindings, 'types')
    .filter((binding) => binding.language === 'typescript' || binding.language === 'javascript')
    .map((binding) => {
      requireScriptFunction(scriptBindings, binding, name);
      return buildReference(binding, name);
    });
  const targetSupport = resolveServiceTargetSupport(context);
  return references.length === 0 ? null : {
    id: `ofsl:${context.moduleName}:function:${owner.owner}:${name}`,
    kind: 'function',
    name,
    owner: owner.owner,
    ...(targetSupport ? { targetSupport } : {}),
    bindings: references,
  };
}

function buildMethodSymbol(context, owner, fn, bindings, wasmExports, headerSources, scriptBindings) {
  const cSymbol = fn.cSymbol ?? fn.cAbi?.cName;
  const references = [];
  for (const binding of matchingBindings(context, bindings, 'sdk')) {
    let bindingName = null;
    if (binding.format === 'wasm') {
      const exports = wasmExports.get(binding.id);
      if (typeof cSymbol === 'string' && exports?.get(cSymbol) === 'function') bindingName = cSymbol;
    } else if (binding.language === 'c') {
      if (headerHasCFunction(headerSources.get(binding.id), cSymbol)) bindingName = cSymbol;
    } else if (isCppLanguage(binding.language)) {
      const cppMethod = fn.cppMethod ?? fn.method;
      if (headerHasCppMember(headerSources.get(binding.id), owner.className, cppMethod)) {
        bindingName = `${qualifyCppOwner(owner)}::${cppMethod}`;
      }
    } else if (binding.language === 'typescript' || binding.language === 'javascript') {
      requireScriptClassMember(scriptBindings, binding, owner.className, fn.method);
      bindingName = `${owner.className}.${fn.method}`;
    }
    if (bindingName) references.push(buildReference(binding, bindingName));
  }
  if (references.length === 0) return null;
  const targetSupport = resolveMethodTargetSupport(context, fn);
  const cAbi = resolveMethodCAbi(context, fn, references, bindings);
  const permissions = resolveMethodPermissions(context, fn);
  return {
    id: `ofsl:${context.moduleName}:method:${owner.owner}:${fn.method}:${cSymbol ?? fn.name}`,
    kind: 'method',
    name: fn.method,
    owner: owner.owner,
    ...(targetSupport ? { targetSupport } : {}),
    ...(cAbi ? { cAbi } : {}),
    ...(permissions ? { permissions } : {}),
    bindings: references,
  };
}

function readBindingHeaders(packageRoot, bindings) {
  const sources = new Map();
  for (const binding of bindings) {
    if (!['c', 'cpp', 'c++'].includes(binding.language) || binding.format !== 'header') continue;
    const visited = new Set();
    sources.set(binding.id, readHeaderClosure(packageRoot, binding.entry, visited));
  }
  return sources;
}

function readHeaderClosure(packageRoot, relativePath, visited) {
  const normalizedPath = normalizeCatalogPath(relativePath, 'binding header');
  if (visited.has(normalizedPath)) return '';
  visited.add(normalizedPath);
  const source = stripHeaderComments(readPackageText(packageRoot, normalizedPath));
  const includes = [...source.matchAll(/^\s*#\s*include\s*"([^"]+)"/gmu)];
  const children = [];
  for (const include of includes) {
    const currentFile = resolve(packageRoot, ...normalizedPath.split('/'));
    const target = resolve(dirname(currentFile), include[1]);
    if (!isPathInside(packageRoot, target)) throw new TypeError(`binding header include 越出包根：${normalizedPath}`);
    const childPath = relative(packageRoot, target).split(sep).join('/');
    try {
      children.push(readHeaderClosure(packageRoot, childPath, visited));
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    }
  }
  return `${source}\n${children.join('\n')}`;
}

function readPackageText(packageRoot, relativePath) {
  const segments = normalizeCatalogPath(relativePath, 'binding header').split('/');
  let current = packageRoot;
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    const info = lstatSync(current);
    if (info.isSymbolicLink() || (index === segments.length - 1 ? !info.isFile() : !info.isDirectory())) {
      throw new TypeError(`binding header 必须是包内普通文件：${relativePath}`);
    }
  }
  const canonical = (process.platform === 'win32' ? realpathSync.native : realpathSync)(current);
  if (!isPathInside(packageRoot, canonical)) throw new TypeError(`binding header 越出包根：${relativePath}`);
  return readRegularFile(current).toString('utf8');
}

function stripHeaderComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/[^\r\n]*/gu, '');
}

function headerHasCFunction(source, name) {
  if (typeof name !== 'string' || !source) return false;
  const escaped = escapeRegExp(name);
  return new RegExp(`(?:^|[;{}\\n])\\s*[^;{}#]*\\b${escaped}\\s*\\([^;{}]*\\)\\s*;`, 'mu').test(source);
}

function headerHasIdentifier(source, name) {
  return typeof name === 'string' && source !== undefined
    && new RegExp(`\\b${escapeRegExp(name)}\\b`, 'u').test(source);
}

function headerHasCppType(source, name) {
  if (typeof name !== 'string' || !source) return false;
  const escaped = escapeRegExp(name);
  return new RegExp(`\\b(?:class|struct|enum(?:\\s+class)?|using|typedef)\\s+${escaped}\\b`, 'u').test(source);
}

function headerHasCppMember(source, className, memberName) {
  if (typeof className !== 'string' || typeof memberName !== 'string' || !source) return false;
  const escapedClass = escapeRegExp(className);
  const escapedMember = escapeRegExp(memberName);
  const declaration = new RegExp(`\\b(?:class|struct)\\s+${escapedClass}\\b[^;{}]*\\{`, 'gu');
  for (const match of source.matchAll(declaration)) {
    const openingBrace = match.index + match[0].lastIndexOf('{');
    let depth = 1;
    for (let index = openingBrace + 1; index < source.length && depth > 0; index += 1) {
      if (source[index] === '{') depth += 1;
      else if (source[index] === '}') depth -= 1;
      if (depth === 0 && new RegExp(`\\b${escapedMember}\\s*\\(`, 'u').test(source.slice(openingBrace + 1, index))) return true;
    }
  }
  return false;
}

function matchingBindings(context, bindings, projection = 'sdk') {
  return bindings.filter((binding) => binding.modules.includes(context.moduleName) && binding.projection === projection);
}

function requireScriptType(scriptBindings, binding, name) {
  if (!hasPackageScriptType(scriptBindings.get(binding.id), name)) {
    throw new TypeError(`实际 TypeScript binding ${binding.id} 缺少公开类型：${name}`);
  }
}

function requireScriptValue(scriptBindings, binding, name) {
  if (!hasPackageScriptValue(scriptBindings.get(binding.id), name)) {
    throw new TypeError(`实际 JavaScript binding ${binding.id} 缺少公开值：${name}`);
  }
}

function requireScriptFunction(scriptBindings, binding, name) {
  if (!hasPackageScriptFunction(scriptBindings.get(binding.id), name)) {
    throw new TypeError(`实际 ${binding.language} binding ${binding.id} 缺少公开函数：${name}`);
  }
}

function requireScriptClassMember(scriptBindings, binding, className, methodName) {
  if (!hasPackageScriptClassMember(scriptBindings.get(binding.id), className, methodName)) {
    throw new TypeError(`实际 ${binding.language} binding ${binding.id} 缺少公开成员：${className}.${methodName}`);
  }
}

function buildReference(binding, name) {
  return {
    id: binding.id,
    name,
    ...(binding.declaration ? { declaration: binding.declaration } : {}),
  };
}

function isCppLanguage(language) {
  return language === 'cpp' || language === 'c++';
}

function qualifyCppOwner(owner) {
  const namespace = typeof owner.cppNamespace === 'string' ? owner.cppNamespace : '';
  return `openfsn::${[namespace, owner.className].filter(Boolean).join('::')}`;
}

function qualifyCppNamespace(owner, name) {
  const namespace = typeof owner.cppNamespace === 'string' ? owner.cppNamespace : '';
  return `openfsn::${[namespace, name].filter(Boolean).join('::')}`;
}

function readDocuments(identity, bindings, symbols) {
  const rootBindings = bindings.map(({ id, language, format, runtime, entry }) => ({
    id,
    ...(language === undefined ? {} : { language }),
    format,
    ...(runtime === undefined ? {} : { runtime }),
    entry,
  }));
  const root = { schemaVersion: 2, package: identity, bindings: rootBindings, symbols, includes: [] };
  if (jsonBytes(root).length <= MAX_API_DOCUMENT_BYTES) return [{ path: '', document: root }];

  const categories = new Map();
  for (const symbol of symbols) {
    const category = typeof symbol.owner === 'string' ? symbol.owner.split('.')[0] : 'api';
    const entries = categories.get(category) ?? [];
    entries.push(symbol);
    categories.set(category, entries);
  }
  const fragments = [];
  for (const [category, categorySymbols] of [...categories.entries()].sort(([left], [right]) => compareText(left, right))) {
    let chunk = [];
    for (const symbol of categorySymbols) {
      const candidate = [...chunk, symbol];
      if (chunk.length > 0 && jsonBytes({ schemaVersion: 2, symbols: candidate }).length > MAX_API_DOCUMENT_BYTES) {
        fragments.push({ category, symbols: chunk });
        chunk = [symbol];
      } else {
        chunk = candidate;
      }
      if (jsonBytes({ schemaVersion: 2, symbols: chunk }).length > MAX_API_DOCUMENT_BYTES) {
        throw new TypeError(`单个 API 符号超过 catalog 文件上限：${symbol.id}`);
      }
    }
    if (chunk.length > 0) fragments.push({ category, symbols: chunk });
  }
  const included = fragments.map((fragment, index) => ({
    path: `fragments/part-${String(index + 1).padStart(4, '0')}.api.json`,
    document: { schemaVersion: 2, symbols: fragment.symbols },
    category: `${fragment.category}-${String(index + 1).padStart(4, '0')}`,
  }));
  root.symbols = [];
  root.includes = included.map(({ path, category }) => ({ category, file: path }));
  if (jsonBytes(root).length > MAX_API_DOCUMENT_BYTES) throw new TypeError('API catalog root 超过文件上限');
  return [{ path: '', document: root }, ...included];
}

function buildDocuments(identity, bindings, symbols) {
  return readDocuments(identity, bindings, symbols);
}

function inspectManagedCatalog(packageRoot, apiPath, identity) {
  const manifestPath = ownershipManifestPath(apiPath);
  if (!inspectPackageFile(packageRoot, manifestPath, { allowMissing: true })) {
    return { rootVerified: false, fragments: [] };
  }
  const ownership = verifyPackageApiOwnership({
    packageRoot, apiPath, packageMetadata: identity, producer: CATALOG_PRODUCER,
    manifest: JSON.parse(readFileSync(resolvePackageOutput(packageRoot, manifestPath), 'utf8')),
  });
  for (const file of ownership.files) {
    inspectPackageFile(packageRoot, file.path, { allowMissing: false });
    if (createHash('sha256').update(readFileSync(resolvePackageOutput(packageRoot, file.path))).digest('hex') !== file.sha256) {
      throw new TypeError(`API catalog 摘要不匹配：${file.path}`);
    }
  }
  return { rootVerified: true, fragments: ownership.fragments };
}

function writeDocuments(packageRoot, apiPath, documents, packageMetadata, bindings, identity) {
  const apiDirectory = dirname(apiPath) === '.' ? '' : dirname(apiPath).replaceAll('\\', '/');
  const outputDocuments = documents.map((item) => ({
    relativePath: item.path === '' ? apiPath : `${apiDirectory ? `${apiDirectory}/` : ''}${item.path}`,
    bytes: jsonBytes(item.document),
  }));
  const manifestPath = ownershipManifestPath(apiPath);
  const files = outputDocuments.map(({ relativePath, bytes }) => ({
    path: relativePath,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  })).sort((left, right) => compareText(left.path, right.path));
  outputDocuments.push({
    relativePath: manifestPath,
    bytes: jsonBytes({ schemaVersion: 1, producer: CATALOG_PRODUCER, apiPath, package: identity, files }),
  });
  const matchesOutput = ({ relativePath, bytes }) => (
    inspectPackageFile(packageRoot, relativePath, { allowMissing: true })
    && readRegularFile(resolvePackageOutput(packageRoot, relativePath)).equals(bytes)
  );
  const unchanged = matchesOutput(outputDocuments.at(-1)) && outputDocuments.slice(0, -1).every(matchesOutput);
  const previousCatalog = unchanged
    ? { rootVerified: true, fragments: outputDocuments.slice(1, -1).map(({ relativePath }) => relativePath) }
    : inspectManagedCatalog(packageRoot, apiPath, identity);
  const currentPaths = new Set(outputDocuments.map((item) => item.relativePath.toLowerCase()));
  const managedPaths = new Set([
    ...(previousCatalog.rootVerified ? [apiPath, manifestPath] : []),
    ...previousCatalog.fragments,
  ].map((path) => path.toLowerCase()));
  const protectedPaths = collectProtectedPackagePaths(packageMetadata, bindings, apiPath);
  preflightOutputPaths(packageRoot, outputDocuments, managedPaths, protectedPaths);
  for (const relativePath of previousCatalog.fragments) {
    if (currentPaths.has(relativePath.toLowerCase())) continue;
    assertNoProtectedPathConflict(relativePath, protectedPaths);
    inspectPackageFile(packageRoot, relativePath, { allowMissing: true });
  }
  // 仅原始字节完全一致时免写删；调用方仍须执行完整的新鲜回读。
  if (unchanged) return;
  for (const output of outputDocuments) {
    const outputDirectory = dirname(output.relativePath).replaceAll('\\', '/');
    ensureDirectoryInsideRoot(packageRoot, outputDirectory === '.' ? '' : outputDirectory);
  }
  for (const output of outputDocuments) {
    const filename = resolvePackageOutput(packageRoot, output.relativePath);
    writeFileSync(filename, output.bytes);
  }
  removeStaleFragments(packageRoot, previousCatalog.fragments, currentPaths);
}

function ownershipManifestPath(apiPath) {
  return apiPath.replace(/([^/]+)\.json$/u, '.$1.generated.json');
}

function collectProtectedPackagePaths(packageMetadata, bindings, apiPath) {
  const paths = new Set(['package.json']);
  for (const binding of bindings) {
    paths.add(binding.entry.toLowerCase());
    if (binding.declaration) paths.add(binding.declaration.toLowerCase());
  }
  const packageExports = packageMetadata?.exports;
  const hasApiExport = packageExports && typeof packageExports === 'object' && !Array.isArray(packageExports)
    && Object.hasOwn(packageExports, './api');
  if (hasApiExport && packageExports['./api'] !== `./${apiPath}`) {
    throw new TypeError('package.json exports["./api"] 必须与规范化 API catalog 路径一致');
  }
  const exportTargets = hasApiExport
    ? Object.entries(packageExports).filter(([key]) => key !== './api')
      .flatMap(([, value]) => collectExportTargets(value))
    : collectExportTargets(packageExports);
  for (const target of exportTargets) {
    if (target.startsWith('./') && !target.includes('*')) paths.add(target.slice(2).toLowerCase());
  }
  return {
    files: paths,
    exports: exportTargets.filter((target) => target.startsWith('./')),
  };
}

function preflightOutputPaths(packageRoot, outputs, managedPaths, protectedPaths) {
  const outputPaths = outputs.map((output) => output.relativePath.toLowerCase());
  if (new Set(outputPaths).size !== outputPaths.length) throw new TypeError('API catalog 输出路径重复');
  for (let index = 0; index < outputPaths.length; index += 1) {
    const path = outputPaths[index];
    if (outputPaths.some((other, otherIndex) => otherIndex !== index && packagePathsOverlap(path, other))) {
      throw new TypeError(`API catalog 输出路径重叠：${outputs[index].relativePath}`);
    }
    assertNoProtectedPathConflict(path, protectedPaths);
    const exists = inspectPackageFile(packageRoot, outputs[index].relativePath, { allowMissing: true });
    if (exists && !managedPaths.has(path)) {
      throw new TypeError(`拒绝覆盖非 catalog 普通文件：${outputs[index].relativePath}`);
    }
  }
}

function assertNoProtectedPathConflict(path, protectedPaths) {
  const normalized = path.toLowerCase();
  if ([...protectedPaths.files].some((protectedPath) => packagePathsOverlap(normalized, protectedPath))) {
    throw new TypeError(`API catalog 路径与包入口或 binding 冲突：${path}`);
  }
  for (const target of protectedPaths.exports) {
    const exportPath = target.slice(2).toLowerCase();
    if (!exportPath.includes('*')) {
      if (packagePathsOverlap(normalized, exportPath)) throw new TypeError(`API catalog 路径与 package exports 冲突：${path}`);
      continue;
    }
    const expression = new RegExp(`^${exportPath.split('*').map(escapeRegExp).join('.*')}$`, 'u');
    const fixedPrefix = exportPath.slice(0, exportPath.indexOf('*')).replace(/\/$/u, '');
    if (expression.test(normalized) || fixedPrefix && packagePathsOverlap(normalized, fixedPrefix)) {
      throw new TypeError(`API catalog 路径与 package exports 冲突：${path}`);
    }
  }
}

function packagePathsOverlap(first, second) {
  return first === second || first.startsWith(`${second}/`) || second.startsWith(`${first}/`);
}

function inspectPackageFile(packageRoot, relativePath, { allowMissing }) {
  const safePath = normalizeCatalogPath(relativePath, 'API 输出路径');
  const segments = safePath.split('/');
  let current = packageRoot;
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    let info;
    try {
      info = lstatSync(current);
    } catch (error) {
      if (allowMissing && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return false;
      throw error;
    }
    if (info.isSymbolicLink()) throw new TypeError(`拒绝使用 symlink/Junction API 路径：${relativePath}`);
    if (index < segments.length - 1) {
      if (!info.isDirectory()) throw new TypeError(`API 输出父路径不是目录：${relativePath}`);
      const canonical = (process.platform === 'win32' ? realpathSync.native : realpathSync)(current);
      if (!isPathInside(packageRoot, canonical)) throw new TypeError(`API 输出父路径越出包根：${relativePath}`);
      current = canonical;
    } else {
      if (!info.isFile()) throw new TypeError(`拒绝覆盖非普通 API 文件：${relativePath}`);
      const canonical = (process.platform === 'win32' ? realpathSync.native : realpathSync)(current);
      if (!isPathInside(packageRoot, canonical)) throw new TypeError(`API 输出文件越出包根：${relativePath}`);
      return true;
    }
  }
  return false;
}

function removeStaleFragments(packageRoot, previousFragments, currentPaths) {
  for (const relativePath of previousFragments) {
    if (currentPaths.has(relativePath.toLowerCase())) continue;
    const filename = resolvePackageOutput(packageRoot, relativePath);
    try {
      const info = lstatSync(filename);
      if (info.isSymbolicLink() || !info.isFile()) throw new TypeError(`拒绝清理非普通 API fragment：${relativePath}`);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    unlinkSync(filename);
  }
}

function ensureDirectoryInsideRoot(packageRoot, relativePath) {
  if (relativePath === '') return;
  const safePath = normalizeCatalogPath(relativePath, 'API 输出目录');
  let current = packageRoot;
  for (const segment of safePath.split('/')) {
    current = join(current, segment);
    try {
      mkdirSync(current);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const canonical = (process.platform === 'win32' ? realpathSync.native : realpathSync)(current);
    if (!isPathInside(packageRoot, canonical) || !statSync(canonical).isDirectory()) {
      throw new TypeError(`API 输出目录越出包根或不是目录：${relativePath}`);
    }
    current = canonical;
  }
}

function resolvePackageFile(packageRoot, relativePath) {
  const safePath = normalizeCatalogPath(relativePath, '包内文件路径');
  const filename = resolve(packageRoot, ...safePath.split('/'));
  const canonical = realpathSync(filename);
  if (!isPathInside(packageRoot, canonical) || !statSync(canonical).isFile()) {
    throw new TypeError(`包内文件不存在或越出包根：${relativePath}`);
  }
  return canonical;
}

function resolvePackageOutput(packageRoot, relativePath) {
  const safePath = normalizeCatalogPath(relativePath, 'API 输出路径');
  const filename = resolve(packageRoot, ...safePath.split('/'));
  if (!isPathInside(packageRoot, filename)) throw new TypeError('API 输出路径越出包根');
  return filename;
}

function jsonBytes(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function sameIdentity(left, right) {
  return left?.name === right?.name && left?.version === right?.version;
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
