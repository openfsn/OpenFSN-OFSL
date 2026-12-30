import { lstatSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';

import ts from 'typescript';

import { isPathInside, readRegularFile } from '@openfsn/package-config/internal';
import { collectExportTargets } from './package-api-target-support.mjs';

export { collectExportTargets };

/**
 * 解析四条件 exports 节点（ofsl-web、browser、openfsn-src、default 含嵌套 { types, default }），
 * 提取三槽对应的声明路径（types/web、types/default）、源码路径（ts/）与运行时 JS 路径（js/）。
 *
 * @param {unknown} exportEntry
 * @returns {{ webTypes: string[], defaultTypes: string[], srcEntries: string[], jsEntries: string[], allTargets: string[] }}
 */
export function extractScriptConditionPaths(exportEntry) {
  const allTargets = collectExportTargets(exportEntry);
  const webTypes = [];
  const defaultTypes = [];
  const srcEntries = [];
  const jsEntries = [];

  if (exportEntry && typeof exportEntry === 'object' && !Array.isArray(exportEntry)) {
    for (const branchKey of ['ofsl-web', 'browser']) {
      const branch = exportEntry[branchKey];
      if (typeof branch === 'string') pushUnique(jsEntries, branch);
      else if (branch && typeof branch === 'object') {
        if (typeof branch.types === 'string') pushUnique(webTypes, branch.types);
        if (typeof branch.default === 'string') pushUnique(jsEntries, branch.default);
      }
    }
    if (typeof exportEntry['openfsn-src'] === 'string') {
      pushUnique(srcEntries, exportEntry['openfsn-src']);
    }
    const defBranch = exportEntry.default;
    if (typeof defBranch === 'string') {
      pushUnique(jsEntries, defBranch);
    } else if (defBranch && typeof defBranch === 'object') {
      if (typeof defBranch.types === 'string') pushUnique(defaultTypes, defBranch.types);
      if (typeof defBranch.default === 'string') pushUnique(jsEntries, defBranch.default);
    }
    if (typeof exportEntry.types === 'string') {
      if (exportEntry.types.startsWith('./types/web/')) pushUnique(webTypes, exportEntry.types);
      else pushUnique(defaultTypes, exportEntry.types);
    }
    if (typeof exportEntry.import === 'string') pushUnique(jsEntries, exportEntry.import);
  }

  for (const target of allTargets) {
    if (target.startsWith('./types/web/') && target.endsWith('.d.ts')) pushUnique(webTypes, target);
    else if (target.startsWith('./types/default/') && target.endsWith('.d.ts')) pushUnique(defaultTypes, target);
    else if (target.startsWith('./ts/') && target.endsWith('.ts') && !target.endsWith('.d.ts')) pushUnique(srcEntries, target);
    else if (target.startsWith('./js/') && target.endsWith('.js')) pushUnique(jsEntries, target);
  }

  return { webTypes, defaultTypes, srcEntries, jsEntries, allTargets };
}

function pushUnique(list, value) {
  if (typeof value === 'string' && value.length > 0 && !list.includes(value)) {
    list.push(value);
  }
}

export function loadPackageScriptBindings(packageRoot, bindings) {
  const moduleCache = new Map();
  const declarationContexts = new WeakMap();
  const result = new Map();
  for (const binding of bindings) {
    if (!['typescript', 'javascript'].includes(binding.language)) continue;
    const declarations = [];
    if (binding.language === 'typescript') declarations.push(binding.entry);
    if (typeof binding.declaration === 'string') declarations.push(binding.declaration);
    else if (Array.isArray(binding.declaration)) declarations.push(...binding.declaration.filter((d) => typeof d === 'string'));
    if (Array.isArray(binding.declarations)) {
      declarations.push(...binding.declarations.filter((d) => typeof d === 'string'));
    }
    const declarationSurfaces = [...new Set(declarations)].map((entry) => (
      loadExportClosure(packageRoot, entry, 'typescript', moduleCache, declarationContexts)
    ));
    result.set(binding.id, {
      packageRoot,
      moduleCache,
      declarationContexts,
      javascript: binding.language === 'javascript'
        ? loadExportClosure(packageRoot, binding.entry, 'javascript', moduleCache, declarationContexts)
        : null,
      declarations: declarationSurfaces,
    });
  }
  return result;
}

export function hasPackageScriptType(bindingSurface, name) {
  return bindingSurface?.declarations.length > 0
    && bindingSurface.declarations.every((surface) => hasExportedType(surface, name));
}

export function hasPackageScriptValue(bindingSurface, name) {
  return Boolean(bindingSurface?.javascript && hasExportedValue(bindingSurface.javascript, name)
    && bindingSurface.declarations.every((surface) => hasExportedType(surface, name)));
}

export function hasPackageScriptFunction(bindingSurface, name) {
  if (bindingSurface?.javascript) {
    return hasExportedFunction(bindingSurface.javascript, name)
      && bindingSurface.declarations.every((surface) => hasExportedFunction(surface, name));
  }
  return bindingSurface?.declarations.length > 0
    && bindingSurface.declarations.every((surface) => hasExportedFunction(surface, name));
}

export function hasPackageScriptClassMember(bindingSurface, className, memberName) {
  if (!bindingSurface) return false;
  const surfaces = bindingSurface.javascript
    ? [bindingSurface.javascript, ...bindingSurface.declarations]
    : bindingSurface.declarations;
  return surfaces.length > 0 && surfaces.every((surface) => (
    hasExportedClassMember(surface, className, memberName, bindingSurface)
  ));
}

function loadExportClosure(packageRoot, entry, language, moduleCache, declarationContexts) {
  const normalizedEntry = normalizeSourcePath(entry);
  const cacheKey = `${language}:${normalizedEntry}`;
  if (moduleCache.has(cacheKey)) return moduleCache.get(cacheKey).exports;
  const module = { exports: new Map(), loading: true };
  moduleCache.set(cacheKey, module);
  const sourceFile = readSourceFile(packageRoot, normalizedEntry, language);
  const localDeclarations = collectLocalDeclarations(sourceFile);
  const imports = collectImports(sourceFile);
  const context = { filePath: normalizedEntry, language, localDeclarations, imports };
  for (const declaration of localDeclarations.values()) declarationContexts.set(declaration, context);

  for (const statement of sourceFile.statements) {
    if (isExported(statement)) {
      for (const [name, declaration] of directExportDeclarations(statement)) {
        declarationContexts.set(declaration, context);
        setExportDeclaration(module.exports, name, declaration);
      }
    }
    if (!ts.isExportDeclaration(statement)) continue;
    const moduleSpecifier = moduleSpecifierText(statement.moduleSpecifier);
    if (moduleSpecifier === null) {
      for (const element of namedExports(statement)) {
        const localName = propertyName(element.propertyName) ?? propertyName(element.name);
        const exportedName = propertyName(element.name);
        const declaration = localDeclarations.get(localName)
          ?? resolveImportedDeclaration(packageRoot, normalizedEntry, imports.get(localName), language, moduleCache, declarationContexts);
        if (declaration && exportedName) setExportDeclaration(module.exports, exportedName, declaration);
      }
      continue;
    }
    if (!moduleSpecifier.startsWith('.')) continue;
    const childPath = resolveExportModule(packageRoot, normalizedEntry, moduleSpecifier, language);
    const childExports = loadExportClosure(packageRoot, childPath, language, moduleCache, declarationContexts);
    const clause = statement.exportClause;
    if (clause && ts.isNamedExports(clause)) {
      for (const element of clause.elements) {
        const importedName = propertyName(element.propertyName) ?? propertyName(element.name);
        const exportedName = propertyName(element.name);
        const declaration = childExports.get(importedName);
        if (declaration && exportedName) setExportDeclaration(module.exports, exportedName, declaration);
      }
    } else if (!clause) {
      for (const [name, declaration] of childExports) {
        if (name !== 'default' && !module.exports.has(name)) setExportDeclaration(module.exports, name, declaration);
      }
    }
  }
  module.loading = false;
  return module.exports;
}

function collectLocalDeclarations(sourceFile) {
  const declarations = new Map();
  for (const statement of sourceFile.statements) {
    for (const [name, declaration] of directExportDeclarations(statement)) {
      setExportDeclaration(declarations, name, declaration);
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const name = propertyName(declaration.name);
        if (name) setExportDeclaration(declarations, name, declaration);
      }
    }
  }
  return declarations;
}

function setExportDeclaration(declarations, name, declaration) {
  const previous = declarations.get(name);
  if (previous && (ts.isClassDeclaration(previous) && ts.isModuleDeclaration(declaration)
      || ts.isModuleDeclaration(previous) && ts.isClassDeclaration(declaration))) {
    // WHY：TypeScript merges `class Foo` with `namespace Foo`; keep the class node for member checks.
    if (ts.isClassDeclaration(declaration)) declarations.set(name, declaration);
    return;
  }
  declarations.set(name, declaration);
}

function collectImports(sourceFile) {
  const imports = new Map();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause) continue;
    const clause = statement.importClause;
    if (clause.name) imports.set(clause.name.text, { importDeclaration: statement, importedName: 'default' });
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const element of clause.namedBindings.elements) {
        imports.set(element.name.text, {
          importDeclaration: statement,
          importedName: element.propertyName?.text ?? element.name.text,
        });
      }
    }
  }
  return imports;
}

function resolveImportedDeclaration(packageRoot, fromPath, imported, language, moduleCache, declarationContexts) {
  if (!imported) return null;
  const specifier = moduleSpecifierText(imported.importDeclaration.moduleSpecifier);
  if (!specifier?.startsWith('.')) return null;
  const target = resolveExportModule(packageRoot, fromPath, specifier, language);
  return loadExportClosure(packageRoot, target, language, moduleCache, declarationContexts).get(imported.importedName) ?? null;
}

function directExportDeclarations(statement) {
  if (ts.isClassDeclaration(statement) || ts.isFunctionDeclaration(statement)
      || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
      || ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement)) {
    const name = propertyName(statement.name);
    return name ? [[name, statement]] : [];
  }
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((declaration) => {
      const name = propertyName(declaration.name);
      return name ? [[name, declaration]] : [];
    });
  }
  if (ts.isExportAssignment(statement)) return [['default', statement.expression]];
  return [];
}

function namedExports(statement) {
  return statement.exportClause && ts.isNamedExports(statement.exportClause)
    ? statement.exportClause.elements
    : [];
}

function isExported(node) {
  return (ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined)
    ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

function moduleSpecifierText(value) {
  return value && ts.isStringLiteral(value) ? value.text : null;
}

function propertyName(node) {
  return node && (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node))
    ? node.text
    : null;
}

function resolveExportModule(packageRoot, fromPath, specifier, language) {
  const target = resolve(packageRoot, dirname(fromPath), specifier);
  if (!isPathInside(packageRoot, target)) throw new TypeError(`SDK 导出转发越出包根：${fromPath}`);
  const relativeBase = relative(packageRoot, target).split(sep).join('/');
  for (const candidate of sourceCandidates(relativeBase, language)) {
    try {
      if (lstatSync(resolve(packageRoot, ...candidate.split('/'))).isFile()) return candidate;
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    }
  }
  throw new TypeError(`SDK 导出目标不存在：${fromPath} -> ${specifier}`);
}

function sourceCandidates(relativeBase, language) {
  const extension = extname(relativeBase);
  if (extension === '.js' && language === 'typescript') {
    const base = relativeBase.slice(0, -extension.length);
    return [`${base}.d.ts`, `${base}.ts`, `${base}/index.d.ts`, `${base}/index.ts`, relativeBase];
  }
  if (extension === '.mjs' && language === 'typescript') {
    const base = relativeBase.slice(0, -extension.length);
    return [`${base}.d.mts`, `${base}.mts`, relativeBase];
  }
  if (extension) return [relativeBase];
  const sourceExtensions = language === 'typescript'
    ? ['.d.ts', '.ts', '.tsx', '.js', '.mjs']
    : ['.js', '.mjs', '.cjs'];
  return [
    ...sourceExtensions.map((item) => `${relativeBase}${item}`),
    ...sourceExtensions.map((item) => `${relativeBase}/index${item}`),
  ];
}

function readSourceFile(packageRoot, relativePath, language) {
  let current = packageRoot;
  const segments = relativePath.split('/');
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    const info = lstatSync(current);
    if (info.isSymbolicLink() || (index === segments.length - 1 ? !info.isFile() : !info.isDirectory())) {
      throw new TypeError(`SDK ${language} binding 必须是包内普通文件：${relativePath}`);
    }
  }
  const canonical = (process.platform === 'win32' ? realpathSync.native : realpathSync)(current);
  if (!isPathInside(packageRoot, canonical) || !statSync(canonical).isFile()) {
    throw new TypeError(`SDK ${language} binding 越出包根：${relativePath}`);
  }
  const sourceFile = ts.createSourceFile(
    relativePath,
    readRegularFile(current).toString('utf8'),
    ts.ScriptTarget.Latest,
    true,
    language === 'javascript' ? ts.ScriptKind.JS : ts.ScriptKind.TS,
  );
  if (sourceFile.parseDiagnostics.length > 0) {
    throw new TypeError(`SDK ${language} binding 语法无效：${relativePath}`);
  }
  return sourceFile;
}

function normalizeSourcePath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\\') || value.startsWith('/')
      || value.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new TypeError('SDK binding 必须是包内安全相对路径');
  }
  return value;
}

function hasExportedType(surface, name) {
  const declaration = surface.get(name);
  if (!declaration) return false;
  return ts.isClassDeclaration(declaration) || ts.isInterfaceDeclaration(declaration)
    || ts.isTypeAliasDeclaration(declaration) || ts.isEnumDeclaration(declaration)
    || ts.isModuleDeclaration(declaration);
}

function hasExportedValue(surface, name) {
  const declaration = surface.get(name);
  return Boolean(declaration && (ts.isClassDeclaration(declaration) || ts.isFunctionDeclaration(declaration)
    || ts.isEnumDeclaration(declaration) || ts.isVariableDeclaration(declaration)));
}

function hasExportedFunction(surface, name) {
  const declaration = surface.get(name);
  return Boolean(declaration && (ts.isFunctionDeclaration(declaration)
    || ts.isVariableDeclaration(declaration) && isFunctionLike(declaration.initializer)));
}

function hasExportedClassMember(surface, className, memberName, bindingSurface = null) {
  const declaration = surface.get(className);
  return hasClassHierarchyMember(declaration, memberName, bindingSurface, new Set());
}

// WHY：大模块（如 database.Repository）会按 40 KB 上限拆成 extends 分片继承链，成员检查须在包根边界内沿继承链安全解析。
function hasClassHierarchyMember(declaration, memberName, bindingSurface, visited) {
  const classDeclaration = classLikeDeclaration(declaration);
  if (!classDeclaration || visited.has(classDeclaration)) return false;
  visited.add(classDeclaration);
  const directMatches = classDeclaration.members.filter((member) => (
    (ts.isMethodDeclaration(member) || ts.isMethodSignature(member))
    && propertyName(member.name) === memberName
  ));
  if (directMatches.length > 0) {
    // WHY：子类声明同名成员时（含重载）以当前类可见性为准，不允许 private/protected 遮蔽后静默回退父类 public 成员。
    return directMatches.some((member) => !ts.getModifiers(member)?.some((modifier) => (
      modifier.kind === ts.SyntaxKind.PrivateKeyword || modifier.kind === ts.SyntaxKind.ProtectedKeyword
    )));
  }
  if (!bindingSurface?.declarationContexts || !classDeclaration.heritageClauses) return false;
  const context = bindingSurface.declarationContexts.get(declaration)
    ?? bindingSurface.declarationContexts.get(classDeclaration);
  if (!context) return false;
  for (const clause of classDeclaration.heritageClauses) {
    if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
    for (const heritageType of clause.types) {
      if (!ts.isIdentifier(heritageType.expression)) continue;
      const baseName = heritageType.expression.text;
      const baseDeclaration = context.localDeclarations.get(baseName)
        ?? resolveImportedDeclaration(
          bindingSurface.packageRoot,
          context.filePath,
          context.imports.get(baseName),
          context.language,
          bindingSurface.moduleCache,
          bindingSurface.declarationContexts,
        );
      if (baseDeclaration && hasClassHierarchyMember(baseDeclaration, memberName, bindingSurface, visited)) {
        return true;
      }
    }
  }
  return false;
}

function classLikeDeclaration(declaration) {
  if (!declaration) return null;
  if (ts.isClassDeclaration(declaration) || ts.isClassExpression(declaration)
      || ts.isInterfaceDeclaration(declaration)) return declaration;
  if (ts.isVariableDeclaration(declaration) && declaration.initializer
      && ts.isClassExpression(declaration.initializer)) return declaration.initializer;
  return null;
}

function isFunctionLike(node) {
  return Boolean(node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node)));
}
