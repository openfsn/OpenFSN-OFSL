// SDK 三槽纯净性校验器（RFC-0042 红线 14 / RFC-0040）：校验 ts/、js/、types/{default,web}/ 与四条件 exports。
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import type { SdkPurityStats, SdkPurityValidationResult, ValidateSdkPurityOptions } from './types.js';

const WASM_URL_SPECIFIER_PATTERN = /\.wasm\.js(?:[?#].*)?$/u;
const RELATIVE_JS_EXT_PATTERN = /\.(?:js|mjs|cjs|jsx)(?:[?#].*)?$/u;
const TS_DISALLOWED_EXT_PATTERN = /\.d\.ts$|\.(?:js|mjs|cjs|jsx|mts|cts|wasm)$/u;

/**
 * 校验单个 Web SDK 组件包的三槽纯净性与四条件 exports。
 */
export function validateSdkPackagePurity(
  packageRoot: string,
  options: ValidateSdkPurityOptions = {},
): SdkPurityValidationResult {
  if (typeof packageRoot !== 'string' || packageRoot.length === 0) {
    throw new TypeError('packageRoot 必须是非空目录路径');
  }
  const resolvedRoot = resolveSafeDirectory(packageRoot, 'packageRoot');
  const errors: string[] = [];
  const stats: SdkPurityStats = { tsFiles: 0, jsFiles: 0, defaultTypeFiles: 0, webTypeFiles: 0 };

  const pkgJsonPath = join(resolvedRoot, 'package.json');
  const pkgJson = readOptionalPackageJson(pkgJsonPath);
  const openfsnMeta = (pkgJson?.openfsn ?? null) as Record<string, unknown> | null;
  const packageKind = typeof openfsnMeta?.kind === 'string' ? openfsnMeta.kind : null;

  const tsDir = join(resolvedRoot, 'ts');
  const jsDir = join(resolvedRoot, 'js');
  const typesDir = join(resolvedRoot, 'types');

  if (existsSync(tsDir)) {
    stats.tsFiles = validateTsSlot(resolvedRoot, tsDir, errors);
  }
  if (existsSync(jsDir)) {
    stats.jsFiles = validateJsSlot(resolvedRoot, jsDir, errors, packageKind);
  }
  if (existsSync(typesDir)) {
    const typeCounts = validateTypesSlots(resolvedRoot, typesDir, errors);
    stats.defaultTypeFiles = typeCounts.defaultTypeFiles;
    stats.webTypeFiles = typeCounts.webTypeFiles;
  }

  if (options.checkExports !== false && existsSync(pkgJsonPath)) {
    validatePackageExports(resolvedRoot, pkgJsonPath, errors, packageKind);
  }

  return {
    valid: errors.length === 0,
    packageRoot: resolvedRoot,
    errors,
    stats,
  };
}

function validateTsSlot(packageRoot: string, tsDir: string, errors: string[]): number {
  const files = collectRegularSlotFiles(packageRoot, tsDir, 'ts', errors);
  for (const relPath of files) {
    if (TS_DISALLOWED_EXT_PATTERN.test(relPath) || !relPath.endsWith('.ts')) {
      errors.push(`${relPath}: ts/ 槽位仅允许纯 .ts 源码文件，禁止 .d.ts / .js / 其他类型`);
      continue;
    }
    const sourceText = readFileSync(resolve(packageRoot, ...relPath.split('/')), 'utf8');
    const sourceFile = ts.createSourceFile(relPath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const parseDiagnostics = (sourceFile as ts.SourceFile & { parseDiagnostics?: ts.DiagnosticWithLocation[] }).parseDiagnostics ?? [];
    if (parseDiagnostics.length > 0) {
      errors.push(`${relPath}: ts/ 槽位源码存在 TypeScript 语法错误`);
      continue;
    }
    scanTsAst(packageRoot, relPath, sourceFile, errors);
  }
  return files.length;
}

function scanTsAst(packageRoot: string, relPath: string, sourceFile: ts.SourceFile, errors: string[]): void {
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const spec = stringLiteralText(node.moduleSpecifier);
      if (spec !== null) checkTsModuleSpecifier(relPath, spec, errors);
    } else if (ts.isImportEqualsDeclaration(node)) {
      if (ts.isExternalModuleReference(node.moduleReference)) {
        const spec = stringLiteralText(node.moduleReference.expression);
        if (spec !== null) checkTsModuleSpecifier(relPath, spec, errors);
      }
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length > 0) {
        const spec = stringLiteralText(node.arguments[0]);
        if (spec !== null) checkTsModuleSpecifier(relPath, spec, errors);
      } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require' && node.arguments.length > 0) {
        const spec = stringLiteralText(node.arguments[0]);
        if (spec !== null) {
          errors.push(`${relPath}: ts/ 槽位禁止使用 CommonJS require(${JSON.stringify(spec)})`);
        }
      }
    } else if (ts.isNewExpression(node) && isUrlConstructorCall(node)) {
      checkNewUrlExpression(packageRoot, relPath, node, 'ts', errors);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
}

function checkTsModuleSpecifier(relPath: string, specifier: string, errors: string[]): void {
  if (specifier.startsWith('node:')) {
    errors.push(`${relPath}: ts/ 槽位禁止导入 Node 内置模块 ${specifier}`);
    return;
  }
  if (isRelativeSpecifier(specifier) && RELATIVE_JS_EXT_PATTERN.test(specifier)) {
    errors.push(`${relPath}: ts/ 槽位相对 TS 模块导入禁止带 .js/.mjs/.cjs 后缀（${specifier}）`);
  }
}

function validateJsSlot(packageRoot: string, jsDir: string, errors: string[], packageKind: string | null): number {
  const files = collectRegularSlotFiles(packageRoot, jsDir, 'js', errors);
  for (const relPath of files) {
    if (!relPath.endsWith('.js')) {
      errors.push(`${relPath}: js/ 槽位仅允许纯 .js 文件，禁止 .ts / .d.ts / 其他类型`);
      continue;
    }
    const sourceText = readFileSync(resolve(packageRoot, ...relPath.split('/')), 'utf8');
    const sourceFile = ts.createSourceFile(relPath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const parseDiagnostics = (sourceFile as ts.SourceFile & { parseDiagnostics?: ts.DiagnosticWithLocation[] }).parseDiagnostics ?? [];
    if (parseDiagnostics.length > 0) {
      const firstMsg = ts.flattenDiagnosticMessageText(parseDiagnostics[0].messageText, ' ');
      errors.push(`${relPath}: js/ 槽位包含非法 JS 或残留 TS 语法（${firstMsg}）`);
    }
    scanJsAst(packageRoot, relPath, sourceFile, errors, packageKind);
  }
  return files.length;
}

function scanJsAst(
  packageRoot: string,
  relPath: string,
  sourceFile: ts.SourceFile,
  errors: string[],
  packageKind: string | null,
): void {
  let reportedTsSyntax = false;
  function reportTsSyntax(reason: string): void {
    if (reportedTsSyntax) return;
    reportedTsSyntax = true;
    errors.push(`${relPath}: js/ 槽位禁止包含 TypeScript 类型语法（${reason}）`);
  }

  function visit(node: ts.Node): void {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)
        || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)
        || ts.isTypeParameterDeclaration(node) || ts.isTypeReferenceNode(node)
        || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
        || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node)) {
      reportTsSyntax(ts.SyntaxKind[node.kind]);
    } else if ((ts.isParameter(node) || ts.isVariableDeclaration(node)
        || ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)
        || ts.isArrowFunction(node) || ts.isMethodDeclaration(node)
        || ts.isPropertyDeclaration(node) || ts.isGetAccessorDeclaration(node)
        || ts.isSetAccessorDeclaration(node)) && node.type) {
      reportTsSyntax('类型注解');
    } else if (ts.isImportDeclaration(node)) {
      if (node.importClause?.isTypeOnly) reportTsSyntax('import type');
      if (node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)
          && node.importClause.namedBindings.elements.some((el) => el.isTypeOnly)) {
        reportTsSyntax('inline type import');
      }
      const spec = stringLiteralText(node.moduleSpecifier);
      if (spec !== null) checkJsModuleSpecifier(packageRoot, relPath, spec, errors, packageKind, false);
    } else if (ts.isExportDeclaration(node)) {
      if (node.isTypeOnly) reportTsSyntax('export type');
      if (node.exportClause && ts.isNamedExports(node.exportClause)
          && node.exportClause.elements.some((el) => el.isTypeOnly)) {
        reportTsSyntax('inline type export');
      }
      const spec = stringLiteralText(node.moduleSpecifier);
      if (spec !== null) checkJsModuleSpecifier(packageRoot, relPath, spec, errors, packageKind, false);
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length > 0) {
        const spec = stringLiteralText(node.arguments[0]);
        if (spec !== null) checkJsModuleSpecifier(packageRoot, relPath, spec, errors, packageKind, true);
      } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require' && node.arguments.length > 0) {
        errors.push(`${relPath}: js/ 槽位禁止使用 CommonJS require()`);
      }
    } else if (ts.isNewExpression(node) && isUrlConstructorCall(node)) {
      checkNewUrlExpression(packageRoot, relPath, node, 'js', errors);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
}

function checkJsModuleSpecifier(
  packageRoot: string,
  relPath: string,
  specifier: string,
  errors: string[],
  packageKind: string | null,
  dynamicImport: boolean,
): void {
  if (specifier.startsWith('node:')) {
    if (packageKind === 'runtime' && dynamicImport && specifier === 'node:fs/promises') {
      return;
    }
    errors.push(`${relPath}: js/ 槽位禁止导入 Node 内置模块 ${specifier}`);
    return;
  }
  if (!isRelativeSpecifier(specifier)) return;
  const cleanSpec = stripQueryAndHash(specifier);
  if (!cleanSpec.endsWith('.js') || cleanSpec.endsWith('.d.ts')) {
    errors.push(`${relPath}: js/ 槽位相对导入必须指向合法 .js 模块（${specifier}）`);
    return;
  }
  const target = resolve(dirname(resolve(packageRoot, ...relPath.split('/'))), cleanSpec);
  if (!isPathInside(packageRoot, target)) {
    errors.push(`${relPath}: js/ 槽位相对导入越出包根（${specifier}）`);
    return;
  }
  const targetRel = relative(packageRoot, target).split(sep).join('/');
  if (!targetRel.startsWith('js/') && !cleanSpec.endsWith('.wasm.js')) {
    errors.push(`${relPath}: js/ 槽位相对导入越出 js/ 槽位（${specifier}）`);
    return;
  }
  if (!existsSync(target) || lstatSync(target).isSymbolicLink() || !lstatSync(target).isFile()) {
    errors.push(`${relPath}: js/ 槽位相对导入目标不存在或非普通文件（${specifier}）`);
  }
}

function validateTypesSlots(
  packageRoot: string,
  typesDir: string,
  errors: string[],
): { defaultTypeFiles: number; webTypeFiles: number } {
  let defaultTypeFiles = 0;
  let webTypeFiles = 0;
  for (const entry of readdirSync(typesDir, { withFileTypes: true })) {
    const full = join(typesDir, entry.name);
    const info = lstatSync(full);
    if (info.isSymbolicLink()) {
      errors.push(`types/${entry.name}: 拒绝符号链接或 Junction`);
      continue;
    }
    if (!info.isDirectory() || (entry.name !== 'default' && entry.name !== 'web')) {
      errors.push(`types/${entry.name}: types/ 根目录仅允许 default/ 与 web/ 两个声明子槽`);
      continue;
    }
    const slotPrefix = `types/${entry.name}`;
    const files = collectRegularSlotFiles(packageRoot, full, slotPrefix, errors);
    if (entry.name === 'default') defaultTypeFiles = files.length;
    else webTypeFiles = files.length;

    for (const relPath of files) {
      if (!relPath.endsWith('.d.ts')) {
        errors.push(`${relPath}: ${slotPrefix}/ 槽位仅允许 .d.ts 声明文件，禁止混入 .js 或非声明 .ts`);
        continue;
      }
      const text = readFileSync(resolve(packageRoot, ...relPath.split('/')), 'utf8');
      const sf = ts.createSourceFile(relPath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      checkDeclarationImports(packageRoot, relPath, slotPrefix, sf, errors);
    }
  }
  return { defaultTypeFiles, webTypeFiles };
}

function checkDeclarationImports(
  packageRoot: string,
  relPath: string,
  slotPrefix: string,
  sourceFile: ts.SourceFile,
  errors: string[],
): void {
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const spec = stringLiteralText(node.moduleSpecifier);
      if (spec !== null) {
        if (spec.startsWith('node:')) {
          errors.push(`${relPath}: ${slotPrefix}/ 声明文件禁止导入 Node 模块 ${spec}`);
        } else if (isRelativeSpecifier(spec)) {
          const clean = stripQueryAndHash(spec);
          const resolved = resolve(dirname(resolve(packageRoot, ...relPath.split('/'))), clean);
          if (!isPathInside(resolve(packageRoot, slotPrefix), resolved)) {
            errors.push(`${relPath}: ${slotPrefix}/ 声明相对导入越出当前声明槽（${spec}）`);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
}

function validatePackageExports(
  packageRoot: string,
  pkgJsonPath: string,
  errors: string[],
  packageKind: string | null,
): void {
  let pkgJson: Record<string, unknown>;
  try {
    pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as Record<string, unknown>;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push(`package.json: 无法解析 JSON（${message}）`);
    return;
  }
  if (!pkgJson.exports || typeof pkgJson.exports !== 'object' || Array.isArray(pkgJson.exports)) {
    return;
  }

  const hasThreeSlotDirs = existsSync(join(packageRoot, 'ts'))
    || existsSync(join(packageRoot, 'types/default'))
    || existsSync(join(packageRoot, 'types/web'));

  for (const [subpath, target] of Object.entries(pkgJson.exports as Record<string, unknown>)) {
    if (typeof target === 'string') {
      if (target.endsWith('.ts') && !target.endsWith('.d.ts') && subpath !== './api') {
        errors.push(`exports[${JSON.stringify(subpath)}]: 禁止直接导出未隔离条件的 .ts 字符串路径`);
      }
      continue;
    }
    if (!target || typeof target !== 'object' || Array.isArray(target)) continue;
    const record = target as Record<string, unknown>;

    const isAssetsExport = subpath === './assets';
    const hasFourConditionKeys = Object.hasOwn(record, 'ofsl-web')
      || Object.hasOwn(record, 'browser')
      || Object.hasOwn(record, 'openfsn-src');
    if (!hasFourConditionKeys && !hasThreeSlotDirs) continue;

    validateConditionBranch(packageRoot, subpath, 'ofsl-web', record['ofsl-web'], 'types/web/', 'js/', errors);
    validateConditionBranch(packageRoot, subpath, 'browser', record.browser, 'types/web/', 'js/', errors);
    validateConditionBranch(packageRoot, subpath, 'default', record.default, 'types/default/', 'js/', errors);

    if ((isAssetsExport || packageKind === 'runtime') && !Object.hasOwn(record, 'openfsn-src')) continue;
    const srcTarget = record['openfsn-src'];
    if (typeof srcTarget !== 'string' || !srcTarget.startsWith('./ts/') || !srcTarget.endsWith('.ts') || srcTarget.endsWith('.d.ts')) {
      errors.push(`exports[${JSON.stringify(subpath)}]["openfsn-src"]: 必须是指向 ./ts/**/*.ts 的纯 TS 入口（实际：${String(srcTarget)}）`);
    } else {
      assertExportTargetExists(packageRoot, subpath, 'openfsn-src', srcTarget, errors);
    }
  }
}

function validateConditionBranch(
  packageRoot: string,
  subpath: string,
  condition: string,
  branch: unknown,
  expectedTypesPrefix: string,
  expectedJsPrefix: string,
  errors: string[],
): void {
  if (!branch || typeof branch !== 'object' || Array.isArray(branch)) {
    errors.push(`exports[${JSON.stringify(subpath)}][${JSON.stringify(condition)}]: 必须是包含 types 与 default 的条件对象`);
    return;
  }
  const branchObj = branch as Record<string, unknown>;
  const typesPath = branchObj.types;
  const defaultPath = branchObj.default;
  if (typeof typesPath !== 'string' || !typesPath.startsWith(`./${expectedTypesPrefix}`) || !typesPath.endsWith('.d.ts')) {
    errors.push(`exports[${JSON.stringify(subpath)}][${JSON.stringify(condition)}].types: 必须指向 ./${expectedTypesPrefix}*.d.ts（实际：${String(typesPath)}）`);
  } else {
    assertExportTargetExists(packageRoot, subpath, `${condition}.types`, typesPath, errors);
  }
  if (typeof defaultPath !== 'string' || !defaultPath.startsWith(`./${expectedJsPrefix}`) || !defaultPath.endsWith('.js')) {
    errors.push(`exports[${JSON.stringify(subpath)}][${JSON.stringify(condition)}].default: 必须指向 ./${expectedJsPrefix}*.js（实际：${String(defaultPath)}）`);
  } else {
    assertExportTargetExists(packageRoot, subpath, `${condition}.default`, defaultPath, errors);
  }
}

function assertExportTargetExists(
  packageRoot: string,
  subpath: string,
  label: string,
  targetPath: string,
  errors: string[],
): void {
  const rel = targetPath.slice(2);
  const full = resolve(packageRoot, ...rel.split('/'));
  if (!isPathInside(packageRoot, full) || !existsSync(full) || lstatSync(full).isSymbolicLink() || !lstatSync(full).isFile()) {
    errors.push(`exports[${JSON.stringify(subpath)}][${JSON.stringify(label)}]: 目标文件不存在或越出包根（${targetPath}）`);
  }
}

function isUrlConstructorCall(node: ts.NewExpression): boolean {
  if (ts.isIdentifier(node.expression) && node.expression.text === 'URL') return true;
  return ts.isPropertyAccessExpression(node.expression)
    && ts.isIdentifier(node.expression.expression)
    && node.expression.expression.text === 'globalThis'
    && node.expression.name.text === 'URL';
}

function checkNewUrlExpression(
  packageRoot: string,
  relPath: string,
  node: ts.NewExpression,
  slotName: string,
  errors: string[],
): void {
  if (!node.arguments || node.arguments.length < 2) return;
  const baseArg = node.arguments[1];
  if (!isImportMetaUrl(baseArg)) return;
  const spec = stringLiteralText(node.arguments[0]);
  if (spec === null) return;
  if (WASM_URL_SPECIFIER_PATTERN.test(spec)) {
    const cleanSpec = stripQueryAndHash(spec);
    if (isRelativeSpecifier(cleanSpec)) {
      const target = resolve(dirname(resolve(packageRoot, ...relPath.split('/'))), cleanSpec);
      if (!isPathInside(packageRoot, target)) {
        errors.push(`${relPath}: ${slotName}/ 槽位 .wasm.js 资产 URL 越出包根（${spec}）`);
      }
    }
    return;
  }
  if (isRelativeSpecifier(spec) && RELATIVE_JS_EXT_PATTERN.test(spec)) {
    errors.push(`${relPath}: ${slotName}/ 槽位仅放行 *.wasm.js 资产 URL，禁止其他相对 .js URL（${spec}）`);
  }
}

function isImportMetaUrl(node: ts.Node): boolean {
  return ts.isPropertyAccessExpression(node)
    && node.name.text === 'url'
    && ts.isMetaProperty(node.expression)
    && node.expression.keywordToken === ts.SyntaxKind.ImportKeyword
    && node.expression.name.text === 'meta';
}

function collectRegularSlotFiles(
  packageRoot: string,
  slotDir: string,
  slotLabel: string,
  errors: string[],
): string[] {
  const files: string[] = [];
  function walk(currentDir: string): void {
    for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
      const full = join(currentDir, entry.name);
      const info = lstatSync(full);
      if (info.isSymbolicLink()) {
        errors.push(`${slotLabel}/: 拒绝符号链接或 Junction（${relative(packageRoot, full).split(sep).join('/')}）`);
        continue;
      }
      if (info.isDirectory()) {
        walk(full);
      } else if (info.isFile()) {
        files.push(relative(packageRoot, full).split(sep).join('/'));
      }
    }
  }
  walk(slotDir);
  return files.sort();
}

function resolveSafeDirectory(dirPath: string, label: string): string {
  const abs = resolve(dirPath);
  const info = lstatSync(abs);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new TypeError(`${label} 必须是普通目录：${dirPath}`);
  }
  return realpathSync(abs);
}

function readOptionalPackageJson(pkgJsonPath: string): Record<string, unknown> | null {
  if (!existsSync(pkgJsonPath)) return null;
  try {
    return JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function stringLiteralText(node: ts.Expression | undefined): string | null {
  return node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : null;
}

function isRelativeSpecifier(spec: string): boolean {
  return spec.startsWith('./') || spec.startsWith('../');
}

function stripQueryAndHash(spec: string): string {
  return spec.replace(/[?#].*$/u, '');
}

function isPathInside(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../'));
}
