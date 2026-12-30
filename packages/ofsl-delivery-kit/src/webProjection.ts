// Web 目标类型声明树投影器（RFC-0040）：从 types/default/ 确定性派生 types/web/，注入 OfslWebUnsupported<Msg>。
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import type {
  InjectedUnsupportedMethod,
  TargetSupport6D,
  TransformDeclarationOptions,
  UnsupportedMethodEntry,
  UnsupportedMethodMap,
  UnsupportedMethodMapInput,
  WebDeclarationProjectionOptions,
  WebDeclarationProjectionResult,
  WebDeclarationTransformResult,
} from './types.js';

export const OFSL_WEB_UNSUPPORTED_BRAND_DECLARATION = [
  'declare const OFSL_WEB_UNSUPPORTED_BRAND: unique symbol;',
  'export interface OfslWebUnsupported<Msg extends string> {',
  '  readonly [OFSL_WEB_UNSUPPORTED_BRAND]: Msg;',
  '}',
].join('\n');

const SHARD_SUFFIX_PATTERN = /Part\d{3}$/u;

interface IdlFunctionLike {
  publicOwner?: string;
  publicMethod?: string;
  asyncPublicMethod?: string;
  attributes?: {
    targetSupport?: TargetSupport6D;
  };
}

interface IdlServiceLike {
  attributes?: {
    targetSupport?: TargetSupport6D;
  };
  functions?: Record<string, IdlFunctionLike>;
}

interface IdlLike {
  module?: string;
  services?: Record<string, IdlServiceLike>;
  idl?: IdlLike;
}

/**
 * 从一组模块 IDL 中提取 Web 目标不支持（unsupported）的方法映射表。
 */
export function buildUnsupportedMethodMap(unitIdls: unknown): UnsupportedMethodMap {
  const idls = normalizeIdlInputs(unitIdls);
  const byUnit = new Map<string, Map<string, Map<string, UnsupportedMethodEntry>>>();
  const byOwnerPath = new Map<string, Map<string, UnsupportedMethodEntry>>();
  const byClass = new Map<string, Map<string, UnsupportedMethodEntry>>();
  const units: string[] = [];

  for (const idl of idls) {
    const moduleName = idl?.module;
    if (typeof moduleName !== 'string' || moduleName.length === 0) {
      throw new TypeError('IDL 缺少有效的 module 字段，无法提取 targetSupport');
    }
    units.push(moduleName);
    const unitMap = byUnit.get(moduleName) ?? new Map<string, Map<string, UnsupportedMethodEntry>>();
    byUnit.set(moduleName, unitMap);

    for (const [serviceName, service] of Object.entries(idl.services ?? {})) {
      const serviceSupport = service?.attributes?.targetSupport ?? null;
      for (const fn of Object.values(service?.functions ?? {})) {
        const support = fn?.attributes?.targetSupport ?? serviceSupport;
        if (support?.web !== 'unsupported') continue;
        const webReason = typeof support.webReason === 'string' && support.webReason.trim().length > 0
          ? support.webReason.trim()
          : '当前能力不支持 Web 目标';
        const owner = typeof fn.publicOwner === 'string' && fn.publicOwner.length > 0
          ? fn.publicOwner
          : `${moduleName}.${serviceName}`;
        const className = owner.split('.').at(-1) ?? owner;
        const ownerPrefix = resolveOwnerPathPrefix(owner, className, moduleName);
        const methodNames = [fn.publicMethod, fn.asyncPublicMethod]
          .filter((name): name is string => typeof name === 'string' && name.length > 0);

        for (const methodName of methodNames) {
          const entry: UnsupportedMethodEntry = {
            moduleName,
            owner,
            className,
            ownerPrefix,
            method: methodName,
            webReason,
            message: `${moduleName}.${methodName} 不支持 Web 目标：${webReason}`,
          };
          addEntryToClassMap(unitMap, className, methodName, entry);
          addEntryToClassMap(byOwnerPath, `${moduleName}:${ownerPrefix}`, methodName, entry);
          addEntryToClassMap(byClass, className, methodName, entry);
        }
      }
    }
  }

  return {
    kind: 'ofsl-unsupported-map',
    units: [...new Set(units)].sort(),
    byUnit,
    byOwnerPath,
    byClass,
  };
}

/**
 * 使用 TypeScript Compiler API AST 对单个 `.d.ts` 文件源码注入 `OfslWebUnsupported<Msg>` `this` 约束。
 */
export function transformDeclarationForWeb(
  sourceText: string,
  unsupportedMethodMap: UnsupportedMethodMapInput,
  options: TransformDeclarationOptions = {},
): WebDeclarationTransformResult {
  if (typeof sourceText !== 'string') {
    throw new TypeError('sourceText 必须是字符串');
  }
  const fileName = options.fileName ?? options.filePath ?? 'declaration.d.ts';
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const classDeclarations = collectClassDeclarations(sourceFile);
  if (classDeclarations.length === 0) {
    return { code: sourceText, changed: false, injectedMethods: [] };
  }

  const edits: Array<{ pos: number; text: string }> = [];
  const injectedMethods: InjectedUnsupportedMethod[] = [];

  for (const classDecl of classDeclarations) {
    const rawClassName = classDecl.name?.text;
    if (!rawClassName) continue;
    const methodLookup = resolveClassMethodLookup(rawClassName, unsupportedMethodMap, options);
    if (!methodLookup || methodLookup.size === 0) continue;

    for (const member of classDecl.members) {
      if (!ts.isMethodDeclaration(member)) continue;
      if (hasPrivateOrProtectedModifier(member)) continue;
      const methodName = readMemberName(member.name);
      if (!methodName) continue;
      const spec = methodLookup.get(methodName);
      if (!spec) continue;
      if (hasExplicitThisParameter(member, sourceFile)) continue;

      const constraintText = `this: OfslWebUnsupported<${JSON.stringify(spec.message)}>`;
      if (member.parameters.length === 0) {
        edits.push({ pos: member.parameters.pos, text: constraintText });
      } else {
        edits.push({ pos: member.parameters[0].getStart(sourceFile), text: `${constraintText}, ` });
      }
      injectedMethods.push({
        className: rawClassName,
        method: methodName,
        moduleName: spec.moduleName ?? options.unitName ?? null,
        webReason: spec.webReason ?? null,
        message: spec.message,
      });
    }
  }

  if (edits.length === 0) {
    return { code: sourceText, changed: false, injectedMethods: [] };
  }

  const newline = sourceText.includes('\r\n') ? '\r\n' : '\n';
  if (!hasOfslWebUnsupportedDeclaration(sourceFile)) {
    const insertPos = findBrandInsertPosition(sourceFile);
    const brandBlock = OFSL_WEB_UNSUPPORTED_BRAND_DECLARATION.replaceAll('\n', newline);
    const prefix = insertPos > 0 && sourceText[insertPos - 1] !== '\n' ? newline : '';
    edits.push({ pos: insertPos, text: `${prefix}${brandBlock}${newline}` });
  }

  edits.sort((left, right) => right.pos - left.pos);
  let output = sourceText;
  for (const edit of edits) {
    output = `${output.slice(0, edit.pos)}${edit.text}${output.slice(edit.pos)}`;
  }

  return { code: output, changed: true, injectedMethods };
}

/**
 * 将 `types/default/` 声明目录 1:1 投影到 `types/web/`。
 */
export function projectWebDeclarationTree(
  options: WebDeclarationProjectionOptions = {} as WebDeclarationProjectionOptions,
): WebDeclarationProjectionResult {
  const {
    defaultTypesDir,
    webTypesDir,
    unitIdls,
    rootUnit,
    unsupportedMethodMap,
    clean = true,
  } = options;
  if (typeof defaultTypesDir !== 'string' || defaultTypesDir.length === 0) {
    throw new TypeError('defaultTypesDir 必须是非空目录路径');
  }
  if (typeof webTypesDir !== 'string' || webTypesDir.length === 0) {
    throw new TypeError('webTypesDir 必须是非空目录路径');
  }

  const resolvedDefault = resolveSafeDirectory(defaultTypesDir, 'defaultTypesDir');
  const resolvedWeb = resolveSafeTargetDirectory(webTypesDir, 'webTypesDir');
  if (resolvedDefault === resolvedWeb) {
    throw new TypeError('webTypesDir 不得与 defaultTypesDir 相同');
  }

  const map = unsupportedMethodMap ?? buildUnsupportedMethodMap(unitIdls ?? []);
  const inferredRootUnit = rootUnit ?? (isOfslUnsupportedMap(map) && map.units.length === 1 ? map.units[0] : undefined);
  const relativeFiles = listRegularFiles(resolvedDefault);
  const expectedSet = new Set(relativeFiles);

  let transformedFiles = 0;
  let copiedFiles = 0;
  const injectedMethods: InjectedUnsupportedMethod[] = [];

  for (const relPath of relativeFiles) {
    const srcFile = resolve(resolvedDefault, ...relPath.split('/'));
    const destFile = resolve(resolvedWeb, ...relPath.split('/'));
    ensureSafeParentDirectory(resolvedWeb, dirname(destFile));

    if (relPath.endsWith('.d.ts')) {
      const unitName = inferUnitFromRelativePath(relPath, inferredRootUnit);
      const sourceText = readFileSync(srcFile, 'utf8');
      const result = transformDeclarationForWeb(sourceText, map, {
        fileName: relPath,
        filePath: relPath,
        unitName,
        rootUnit: inferredRootUnit,
      });
      if (result.changed) {
        writeIfChanged(destFile, Buffer.from(result.code, 'utf8'));
        transformedFiles += 1;
        injectedMethods.push(...result.injectedMethods.map((item) => ({ ...item, file: relPath })));
        continue;
      }
    }

    writeIfChanged(destFile, readFileSync(srcFile));
    copiedFiles += 1;
  }

  let removedFiles = 0;
  if (clean) {
    removedFiles = removeStaleFiles(resolvedWeb, expectedSet);
  }

  return {
    totalFiles: relativeFiles.length,
    transformedFiles,
    copiedFiles,
    removedFiles,
    injectedMethods,
  };
}

function isOfslUnsupportedMap(value: unknown): value is UnsupportedMethodMap {
  return Boolean(value) && typeof value === 'object' && (value as UnsupportedMethodMap).kind === 'ofsl-unsupported-map';
}

function normalizeIdlInputs(unitIdls: unknown): IdlLike[] {
  if (!unitIdls) return [];
  const rawItems: unknown[] = unitIdls instanceof Map
    ? [...unitIdls.values()]
    : Array.isArray(unitIdls)
      ? unitIdls
      : typeof unitIdls === 'object'
        && typeof (unitIdls as IdlLike).module !== 'string'
        && !(unitIdls as IdlLike).idl
        ? Object.values(unitIdls as Record<string, unknown>)
        : [unitIdls];

  return rawItems
    .map((item): IdlLike | null => {
      if (typeof item === 'string') {
        return JSON.parse(readFileSync(resolve(item), 'utf8')) as IdlLike;
      }
      if (item && typeof item === 'object' && (item as IdlLike).idl && typeof (item as IdlLike).idl === 'object') {
        return (item as IdlLike).idl ?? null;
      }
      return (item as IdlLike) ?? null;
    })
    .filter((item): item is IdlLike => Boolean(item));
}

function resolveOwnerPathPrefix(owner: string, className: string, moduleName: string): string {
  const namespaceParts = owner.split('.').slice(0, -1);
  if (namespaceParts[0] === moduleName) namespaceParts.shift();
  return `owners/${[...namespaceParts, className].join('/')}`;
}

function addEntryToClassMap(
  container: Map<string, Map<string, UnsupportedMethodEntry>>,
  key: string,
  methodName: string,
  entry: UnsupportedMethodEntry,
): void {
  let methodMap = container.get(key);
  if (!methodMap) {
    methodMap = new Map<string, UnsupportedMethodEntry>();
    container.set(key, methodMap);
  }
  methodMap.set(methodName, entry);
}

function resolveClassMethodLookup(
  rawClassName: string,
  mapInput: UnsupportedMethodMapInput,
  options: TransformDeclarationOptions,
): Map<string, Pick<UnsupportedMethodEntry, 'moduleName' | 'method' | 'webReason' | 'message'>> | null {
  if (!mapInput) return null;
  const candidateNames = [rawClassName];
  if (SHARD_SUFFIX_PATTERN.test(rawClassName)) {
    candidateNames.push(rawClassName.replace(SHARD_SUFFIX_PATTERN, ''));
  }

  if (isOfslUnsupportedMap(mapInput)) {
    const unitName = options.unitName ?? inferUnitFromRelativePath(options.filePath ?? '', options.rootUnit);
    const localRelPath = stripUnitPrefix(options.filePath ?? '');

    if (unitName && localRelPath) {
      for (const name of candidateNames) {
        const prefix = extractOwnerPrefixFromRelPath(localRelPath, name);
        if (prefix) {
          const hit = mapInput.byOwnerPath.get(`${unitName}:${prefix}`);
          if (hit) return hit;
        }
      }
    }

    if (unitName) {
      const unitMap = mapInput.byUnit.get(unitName);
      if (unitMap) {
        for (const name of candidateNames) {
          const hit = unitMap.get(name);
          if (hit) return hit;
        }
      }
      return null;
    }

    if (localRelPath) {
      for (const unit of mapInput.units) {
        for (const name of candidateNames) {
          const prefix = extractOwnerPrefixFromRelPath(localRelPath, name);
          if (prefix) {
            const hit = mapInput.byOwnerPath.get(`${unit}:${prefix}`);
            if (hit) return hit;
          }
        }
      }
    }

    for (const name of candidateNames) {
      const hit = mapInput.byClass.get(name);
      if (hit) return hit;
    }
    return null;
  }

  const lookup = new Map<string, Pick<UnsupportedMethodEntry, 'moduleName' | 'method' | 'webReason' | 'message'>>();
  const entries = mapInput instanceof Map ? [...mapInput.entries()] : Object.entries(mapInput);
  for (const [key, value] of entries) {
    if (candidateNames.includes(key) && value && (value instanceof Map || typeof value === 'object')) {
      const methodEntries = value instanceof Map ? [...value.entries()] : Object.entries(value as Record<string, unknown>);
      for (const [methodName, spec] of methodEntries) {
        lookup.set(methodName, normalizeSpecEntry(key, methodName, spec, options));
      }
    } else if (typeof key === 'string' && key.includes('.')) {
      const dotIndex = key.lastIndexOf('.');
      const cls = key.slice(0, dotIndex);
      const methodName = key.slice(dotIndex + 1);
      if (candidateNames.includes(cls)) {
        lookup.set(methodName, normalizeSpecEntry(cls, methodName, value, options));
      }
    } else if (options.className && candidateNames.includes(options.className)) {
      lookup.set(key, normalizeSpecEntry(options.className, key, value, options));
    }
  }
  return lookup.size > 0 ? lookup : null;
}

function normalizeSpecEntry(
  className: string,
  methodName: string,
  value: unknown,
  options: TransformDeclarationOptions,
): Pick<UnsupportedMethodEntry, 'moduleName' | 'method' | 'webReason' | 'message'> {
  if (typeof value === 'string') {
    const moduleName = options.unitName ?? className;
    const isFullMessage = value.includes('不支持 Web 目标：');
    return {
      moduleName,
      method: methodName,
      webReason: isFullMessage ? value.split('不支持 Web 目标：').slice(1).join('不支持 Web 目标：') : value,
      message: isFullMessage ? value : `${moduleName}.${methodName} 不支持 Web 目标：${value}`,
    };
  }
  const obj = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const moduleName = typeof obj.moduleName === 'string' ? obj.moduleName : (options.unitName ?? className);
  const webReason = typeof obj.webReason === 'string' ? obj.webReason : '当前能力不支持 Web 目标';
  return {
    moduleName,
    method: typeof obj.method === 'string' ? obj.method : methodName,
    webReason,
    message: typeof obj.message === 'string' ? obj.message : `${moduleName}.${methodName} 不支持 Web 目标：${webReason}`,
  };
}

function inferUnitFromRelativePath(relPath: string, rootUnit: string | undefined): string | undefined {
  const normalized = relPath.replaceAll('\\', '/');
  if (normalized.startsWith('units/')) {
    const segments = normalized.split('/');
    if (segments[1]) return segments[1];
  }
  return rootUnit;
}

function stripUnitPrefix(relPath: string): string {
  const normalized = relPath.replaceAll('\\', '/');
  if (normalized.startsWith('units/')) {
    const segments = normalized.split('/');
    return segments.slice(2).join('/');
  }
  return normalized;
}

function extractOwnerPrefixFromRelPath(localRelPath: string, className: string): string | null {
  if (!localRelPath.startsWith('owners/')) return null;
  if (localRelPath.endsWith(`/${className}.d.ts`)) {
    return localRelPath.slice(0, -'.d.ts'.length);
  }
  const marker = `/${className}/`;
  const idx = localRelPath.indexOf(marker);
  if (idx !== -1) {
    return localRelPath.slice(0, idx + marker.length - 1);
  }
  return null;
}

function collectClassDeclarations(sourceFile: ts.SourceFile): ts.ClassDeclaration[] {
  const classes: ts.ClassDeclaration[] = [];
  function visit(node: ts.Node): void {
    if (ts.isClassDeclaration(node)) {
      classes.push(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return classes;
}

function hasPrivateOrProtectedModifier(member: ts.MethodDeclaration): boolean {
  const modifiers = ts.canHaveModifiers(member) ? ts.getModifiers(member) : undefined;
  return Boolean(modifiers?.some((mod) => (
    mod.kind === ts.SyntaxKind.PrivateKeyword || mod.kind === ts.SyntaxKind.ProtectedKeyword
  )));
}

function readMemberName(nameNode: ts.PropertyName | undefined): string | null {
  if (!nameNode) return null;
  if (ts.isIdentifier(nameNode) || ts.isStringLiteral(nameNode) || ts.isNumericLiteral(nameNode)) {
    return nameNode.text;
  }
  return null;
}

function hasExplicitThisParameter(member: ts.MethodDeclaration, sourceFile: ts.SourceFile): boolean {
  if (member.parameters.length === 0) return false;
  const first = member.parameters[0];
  return first.name?.getText(sourceFile) === 'this';
}

function hasOfslWebUnsupportedDeclaration(sourceFile: ts.SourceFile): boolean {
  return sourceFile.statements.some((stmt) => (
    ts.isInterfaceDeclaration(stmt) && stmt.name.text === 'OfslWebUnsupported'
  ));
}

function findBrandInsertPosition(sourceFile: ts.SourceFile): number {
  const statements = sourceFile.statements;
  if (statements.length === 0) return sourceFile.text.length;
  for (const stmt of statements) {
    if (ts.isImportDeclaration(stmt) || ts.isImportEqualsDeclaration(stmt)) continue;
    return stmt.getStart(sourceFile);
  }
  return sourceFile.text.length;
}

function resolveSafeDirectory(dirPath: string, label: string): string {
  const absolute = resolve(dirPath);
  const info = lstatSync(absolute);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new TypeError(`${label} 必须是普通目录：${dirPath}`);
  }
  return realpathSync(absolute);
}

function resolveSafeTargetDirectory(dirPath: string, label: string): string {
  const absolute = resolve(dirPath);
  try {
    const info = lstatSync(absolute);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new TypeError(`${label} 必须是普通目录：${dirPath}`);
    }
    return realpathSync(absolute);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== 'ENOENT') throw error;
    mkdirSync(absolute, { recursive: true });
    return realpathSync(absolute);
  }
}

function listRegularFiles(rootDir: string): string[] {
  const files: string[] = [];
  function walk(currentDir: string): void {
    for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = join(currentDir, entry.name);
      const info = lstatSync(fullPath);
      if (info.isSymbolicLink()) {
        throw new TypeError(`拒绝遍历符号链接或 Junction：${fullPath}`);
      }
      if (info.isDirectory()) {
        walk(fullPath);
      } else if (info.isFile()) {
        files.push(relative(rootDir, fullPath).split(sep).join('/'));
      }
    }
  }
  walk(rootDir);
  return files.sort();
}

function ensureSafeParentDirectory(rootDir: string, dirPath: string): void {
  const rel = relative(rootDir, dirPath);
  if (rel === '') return;
  if (rel.startsWith('..') || rel.includes(`..${sep}`)) {
    throw new TypeError(`目标路径越出 webTypesDir：${dirPath}`);
  }
  let current = rootDir;
  for (const segment of rel.split(sep).filter(Boolean)) {
    current = join(current, segment);
    try {
      const info = lstatSync(current);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new TypeError(`目标父目录不是普通目录：${current}`);
      }
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code !== 'ENOENT') throw error;
      mkdirSync(current);
    }
  }
}

function writeIfChanged(filePath: string, contentBuffer: Buffer): void {
  try {
    const info = lstatSync(filePath);
    if (info.isSymbolicLink() || !info.isFile()) {
      throw new TypeError(`拒绝覆写符号链接或非普通文件：${filePath}`);
    }
    const existing = readFileSync(filePath);
    if (existing.equals(contentBuffer)) return;
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== 'ENOENT') throw error;
  }
  writeFileSync(filePath, contentBuffer);
}

function removeStaleFiles(webRoot: string, expectedSet: Set<string>): number {
  let removed = 0;
  function walkAndClean(currentDir: string): void {
    const entries = readdirSync(currentDir);
    for (const name of entries) {
      const fullPath = join(currentDir, name);
      const info = lstatSync(fullPath);
      if (info.isSymbolicLink()) {
        throw new TypeError(`拒绝清理符号链接或 Junction：${fullPath}`);
      }
      if (info.isDirectory()) {
        walkAndClean(fullPath);
        if (readdirSync(fullPath).length === 0) {
          rmSync(fullPath, { recursive: false });
        }
      } else if (info.isFile()) {
        const rel = posix.normalize(relative(webRoot, fullPath).split(sep).join('/'));
        if (!expectedSet.has(rel)) {
          rmSync(fullPath);
          removed += 1;
        }
      }
    }
  }
  walkAndClean(webRoot);
  return removed;
}
