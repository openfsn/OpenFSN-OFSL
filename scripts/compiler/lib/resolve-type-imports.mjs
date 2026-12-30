// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics
// 受控纯类型导入解析器：仅允许 `import type { A, B } from './x.ofsl-types(.ts)'`，并内联合并进单单元自包含 IR/IDL。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { repoRoot } from '../../lib/ofsl-contract-utils.mjs';
import { canonicalizeTextEol } from './canonicalize-text-eol.mjs';
import { hasModifier, parseNamedTypes } from './parse-named-types.mjs';
import { isPrimitiveTypeName } from './type-registry.mjs';

const BUILTIN_TYPE_TOKENS = new Set(['Record', 'Set', 'Promise', 'null', 'void', 'unknown', 'never', 'json_value']);

/**
 * 判断一条 AST 语句是否为受控的纯类型导入语句：
 * 1) 必须为 `ts.isImportDeclaration` 且 `importClause.isTypeOnly === true`（拒绝 default/namespace/值导入）；
 * 2) 必须为非空 `ts.isNamedImports` 且禁止 `as` 别名伪装原语 token；
 * 3) `moduleSpecifier` 必须为 `./` 或 `../` 相对路径且以 `.ofsl-types` 或 `.ofsl-types.ts` 结尾。
 */
export function isControlledTypeImportStatement(statement) {
  if (!ts.isImportDeclaration(statement)) {
    return false;
  }
  const clause = statement.importClause;
  if (!clause || clause.isTypeOnly !== true || clause.name !== undefined) {
    return false;
  }
  const bindings = clause.namedBindings;
  if (!bindings || !ts.isNamedImports(bindings) || bindings.elements.length === 0) {
    return false;
  }
  for (const element of bindings.elements) {
    if (element.propertyName !== undefined) {
      return false;
    }
    const name = element.name.text;
    if (isPrimitiveTypeName(name) || BUILTIN_TYPE_TOKENS.has(name)) {
      return false;
    }
  }
  if (!ts.isStringLiteral(statement.moduleSpecifier)) {
    return false;
  }
  const specifier = statement.moduleSpecifier.text;
  if (specifier.includes('\\') || specifier.includes('\0')) {
    return false;
  }
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
    return false;
  }
  return specifier.endsWith('.ofsl-types') || specifier.endsWith('.ofsl-types.ts');
}

/**
 * 解析并内联当前单元及其受控 `*.ofsl-types.ts` 导入的命名类型与递归依赖，保证单单元 IR/IDL 自包含。
 */
export function resolveTypeImports({
  sourceFile,
  sourcePath,
  sourceAbs,
  localTypes = [],
  failures,
}) {
  const importSpecs = collectControlledImports(sourceFile);
  if (importSpecs.length === 0) {
    return {
      mergedTypes: localTypes,
      importedFiles: [],
    };
  }

  const entryAbs = sourceAbs ? resolve(sourceAbs) : resolve(repoRoot, sourcePath);
  const moduleDirReal = safeRealpath(dirname(entryAbs));
  const dslRoot = resolve(repoRoot, 'ofsl/dsl');
  const dslRootReal = existsSync(dslRoot) ? safeRealpath(dslRoot) : null;

  const localNames = new Set(localTypes.map((item) => item.name).filter(Boolean));
  const importedByName = new Map();
  const importedFiles = new Map();
  const parsedCache = new Map();
  const visiting = new Set([safeRealpath(entryAbs) ?? entryAbs]);

  const context = {
    moduleDirReal,
    dslRootReal,
    visiting,
    parsedCache,
    importedFiles,
    failures,
  };

  for (const spec of importSpecs) {
    const resolvedTarget = resolveControlledTargetPath(entryAbs, sourcePath, spec.moduleSpecifier, context);
    if (!resolvedTarget) continue;
    const loaded = loadTypeModule(resolvedTarget, context);
    if (!loaded) continue;

    for (const importedName of spec.names) {
      if (localNames.has(importedName)) {
        failures.push(`${sourcePath}: imported type ${importedName} collides with local named type`);
        continue;
      }
      if (!loaded.exportedNames.has(importedName)) {
        failures.push(`${sourcePath}: ${spec.moduleSpecifier} does not export named type ${importedName}`);
        continue;
      }
      collectTypeClosure(loaded, importedName, importedByName, localNames, sourcePath, context);
    }
  }

  const importedList = [...importedByName.values()].sort((left, right) => (
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  ));
  return {
    mergedTypes: [...localTypes, ...importedList],
    importedFiles: [...importedFiles.values()].sort((left, right) => (
      left.path < right.path ? -1 : left.path > right.path ? 1 : 0
    )),
  };
}

function collectControlledImports(sourceFile) {
  if (!sourceFile) return [];
  const specs = [];
  for (const statement of sourceFile.statements) {
    if (!isControlledTypeImportStatement(statement)) continue;
    specs.push({
      moduleSpecifier: statement.moduleSpecifier.text,
      names: statement.importClause.namedBindings.elements.map((element) => element.name.text),
    });
  }
  return specs;
}

function resolveControlledTargetPath(fromAbs, fromLabel, specifier, context) {
  const withExt = specifier.endsWith('.ts') ? specifier : `${specifier}.ts`;
  const candidateAbs = resolve(dirname(fromAbs), withExt);
  if (!existsSync(candidateAbs)) {
    context.failures.push(`${fromLabel}: type import target does not exist: ${specifier}`);
    return null;
  }
  let targetReal;
  try {
    targetReal = realpathSync(candidateAbs);
  } catch {
    context.failures.push(`${fromLabel}: cannot resolve realpath for type import: ${specifier}`);
    return null;
  }
  const inModuleDir = context.moduleDirReal !== null && isPathInside(targetReal, context.moduleDirReal);
  const inDslRoot = context.dslRootReal !== null && isPathInside(targetReal, context.dslRootReal);
  if (!inModuleDir && !inDslRoot) {
    context.failures.push(`${fromLabel}: type import escapes module directory and ofsl/dsl root: ${specifier}`);
    return null;
  }
  return targetReal;
}

function loadTypeModule(targetReal, context) {
  if (context.visiting.has(targetReal)) {
    context.failures.push(`${toRepoOrDisplayPath(targetReal)}: cyclic *.ofsl-types.ts import detected`);
    return null;
  }
  const cached = context.parsedCache.get(targetReal);
  if (cached) return cached;

  context.visiting.add(targetReal);
  const displayPath = toRepoOrDisplayPath(targetReal);
  let text;
  try {
    text = canonicalizeTextEol(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(targetReal)));
  } catch {
    context.failures.push(`${displayPath}: *.ofsl-types.ts 含非法 UTF-8`);
    context.visiting.delete(targetReal);
    return null;
  }

  context.importedFiles.set(targetReal, {
    path: displayPath,
    sha256: createHash('sha256').update(text).digest('hex'),
  });

  const sourceFile = ts.createSourceFile(displayPath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  if (sourceFile.parseDiagnostics.length > 0) {
    for (const diagnostic of sourceFile.parseDiagnostics) {
      const msg = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
      context.failures.push(`${displayPath}: TS${diagnostic.code}: ${msg}`);
    }
  }

  const subImports = [];
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) || ts.isImportEqualsDeclaration(statement)) {
      if (!isControlledTypeImportStatement(statement)) {
        context.failures.push(`${displayPath}: imports are forbidden in the canonical DSL source`);
      } else {
        subImports.push({
          moduleSpecifier: statement.moduleSpecifier.text,
          names: statement.importClause.namedBindings.elements.map((element) => element.name.text),
        });
      }
      continue;
    }
    if (ts.isClassDeclaration(statement)) {
      context.failures.push(`${displayPath}: *.ofsl-types.ts must not declare service classes`);
    }
  }

  const exportedNames = new Set();
  for (const statement of sourceFile.statements) {
    if ((ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isEnumDeclaration(statement))
        && statement.name
        && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      exportedNames.add(statement.name.text);
    }
  }

  const namedTypes = parseNamedTypes(sourceFile, null, displayPath, context.failures);
  const typesByName = new Map(namedTypes.map((item) => [item.name, item]));
  const subImportBySymbol = new Map();

  for (const subSpec of subImports) {
    const subTargetReal = resolveControlledTargetPath(targetReal, displayPath, subSpec.moduleSpecifier, context);
    if (!subTargetReal) continue;
    const subModule = loadTypeModule(subTargetReal, context);
    if (!subModule) continue;
    for (const symName of subSpec.names) {
      if (!subModule.exportedNames.has(symName)) {
        context.failures.push(`${displayPath}: ${subSpec.moduleSpecifier} does not export named type ${symName}`);
        continue;
      }
      if (typesByName.has(symName)) {
        context.failures.push(`${displayPath}: imported type ${symName} collides with local named type`);
        continue;
      }
      subImportBySymbol.set(symName, subModule);
    }
  }

  context.visiting.delete(targetReal);
  const moduleInfo = {
    path: displayPath,
    realPath: targetReal,
    exportedNames,
    typesByName,
    subImportBySymbol,
  };
  context.parsedCache.set(targetReal, moduleInfo);
  return moduleInfo;
}

function collectTypeClosure(moduleInfo, typeName, importedByName, localNames, rootSourcePath, context, seen = new Set()) {
  const visitKey = `${moduleInfo.realPath}:${typeName}`;
  if (seen.has(visitKey)) return;
  seen.add(visitKey);

  const subModule = moduleInfo.subImportBySymbol.get(typeName);
  if (subModule) {
    collectTypeClosure(subModule, typeName, importedByName, localNames, rootSourcePath, context, seen);
    return;
  }

  const typeDef = moduleInfo.typesByName.get(typeName);
  if (!typeDef) return;

  if (localNames.has(typeName)) {
    context.failures.push(`${rootSourcePath}: transitive imported type ${typeName} collides with local named type`);
    return;
  }
  const existing = importedByName.get(typeName);
  if (existing) {
    if (existing.__originPath !== moduleInfo.realPath) {
      context.failures.push(`${rootSourcePath}: imported type ${typeName} collides across ${toRepoOrDisplayPath(existing.__originPath)} and ${moduleInfo.path}`);
    }
    return;
  }

  const { __originPath: _ignored, ...cleanDef } = typeDef;
  Object.defineProperty(cleanDef, '__originPath', { value: moduleInfo.realPath, enumerable: false });
  importedByName.set(typeName, cleanDef);

  for (const refName of extractReferencedTypeNames(typeDef)) {
    if (moduleInfo.typesByName.has(refName) || moduleInfo.subImportBySymbol.has(refName)) {
      collectTypeClosure(moduleInfo, refName, importedByName, localNames, rootSourcePath, context, seen);
    }
  }
}

function extractReferencedTypeNames(typeDef) {
  const tokens = [];
  const collectToken = (raw) => {
    if (typeof raw !== 'string') return;
    for (const match of raw.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
      const name = match[1];
      if (!isPrimitiveTypeName(name) && !BUILTIN_TYPE_TOKENS.has(name)) {
        tokens.push(name);
      }
    }
  };
  if (typeDef.kind === 'struct') {
    for (const field of typeDef.fields ?? []) collectToken(field.type);
  } else if (typeDef.kind === 'union') {
    for (const variant of typeDef.variants ?? []) {
      for (const field of variant.fields ?? []) collectToken(field.type);
    }
  } else if (typeDef.kind === 'alias') {
    collectToken(typeDef.target);
  } else if (typeDef.kind === 'callback') {
    for (const param of typeDef.params ?? []) collectToken(param.type);
    collectToken(typeDef.returns);
  }
  return tokens;
}

function safeRealpath(pathValue) {
  try {
    return realpathSync(pathValue);
  } catch {
    return null;
  }
}

function isPathInside(candidate, parent) {
  const normalizedCandidate = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
  const normalizedParent = process.platform === 'win32' ? parent.toLowerCase() : parent;
  const rel = relative(normalizedParent, normalizedCandidate);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.startsWith(`..${sep}`));
}

function toRepoOrDisplayPath(absPath) {
  const rel = relative(repoRoot, absPath).replaceAll('\\', '/');
  return rel.startsWith('..') ? absPath.replaceAll('\\', '/') : rel;
}
