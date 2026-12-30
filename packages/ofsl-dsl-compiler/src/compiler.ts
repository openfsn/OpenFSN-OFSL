// 受限 TypeScript DSL 编译封装：解析单个 .ofsl.ts 单元，生成 IR、执行单次 VerifyIRPass 并发射 IDL。
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { extractJsDocTagValues, getClassDocText, parseTargetSupportTags } from './targetSupport.js';
import type {
  CompileDslUnitOptions,
  CompileDslUnitResult,
  IdlDocument,
  IrDocument,
  IrFunction,
  IrParam,
  IrTypeRef,
  TargetSupport,
} from './types.js';
import { verifyIrDocument } from './verifyIr.js';

/**
 * 编译单个受限 `.ofsl.ts` 契约单元为 IR 与 IDL（支持传入文件路径或内存源码，零子进程）。
 */
export function compileDslUnit(options: CompileDslUnitOptions): CompileDslUnitResult {
  const sourcePath = options.sourcePath ? resolve(options.sourcePath) : '<memory>.ofsl.ts';
  const sourceText = options.sourceText ?? readFileSync(sourcePath, 'utf8');
  const sourceFile = ts.createSourceFile(sourcePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const parseDiagnostics = (sourceFile as ts.SourceFile & { parseDiagnostics?: ts.DiagnosticWithLocation[] }).parseDiagnostics ?? [];
  if (parseDiagnostics.length > 0) {
    const first = parseDiagnostics[0];
    const msg = ts.flattenDiagnosticMessageText(first.messageText, ' ');
    throw new Error(`${sourcePath}: TypeScript 语法错误：${msg}`);
  }

  validateControlledTypeImports(sourceFile, sourcePath, options.sourcePath !== undefined);

  const defaultAbstractClasses = findDefaultExportAbstractClasses(sourceFile);
  if (defaultAbstractClasses.length !== 1) {
    throw new Error(`${sourcePath}: 每个契约单元必须且仅能声明一个 export default abstract class（H1）`);
  }
  const classDecl = defaultAbstractClasses[0];
  const className = classDecl.name?.text;
  if (!className) {
    throw new Error(`${sourcePath}: export default abstract class 必须具有显式类名`);
  }

  const classDoc = getClassDocText(classDecl, sourceFile);
  const parseFailures: string[] = [];
  const classSupport = parseTargetSupportTags(
    extractJsDocTagValues(classDoc, '@ofsl.target_support'),
    sourcePath,
    className,
    parseFailures,
  ) ?? options.defaultTargetSupport ?? { web: 'supported' };

  const moduleTag = extractJsDocTagValues(classDoc, '@ofsl.module')[0]?.trim();
  const inferredModule = options.moduleName
    ?? moduleTag
    ?? inferModuleNameFromPath(sourcePath, className);

  const irVersion = options.irVersion ?? (options.profile === 'v1' ? '1.0' : '2.1');
  const functions: Record<string, IrFunction> = {};

  for (const member of classDecl.members) {
    if (!ts.isMethodDeclaration(member) || !member.name || !ts.isIdentifier(member.name)) {
      continue;
    }
    const methodName = member.name.text;
    const methodDoc = getNodeDocText(member, sourceFile);
    const methodSupport = parseTargetSupportTags(
      extractJsDocTagValues(methodDoc, '@ofsl.target_support'),
      sourcePath,
      `${className}.${methodName}`,
      parseFailures,
    ) ?? classSupport;

    const requires = extractRequiresTags(methodDoc);
    const isAsync = Boolean(member.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.AsyncKeyword))
      || isPromiseReturnType(member.type);
    const threadSafe = extractJsDocTagValues(methodDoc, '@ofsl.thread_safe')[0]?.trim() !== 'false';

    const params: IrParam[] = member.parameters.map((param, idx) => ({
      name: ts.isIdentifier(param.name) ? param.name.text : `arg${idx}`,
      type: mapTsTypeNodeToIrRef(param.type),
    }));

    const returns = mapReturnTypeNodeToIrRef(member.type);
    functions[methodName] = {
      method: methodName,
      params,
      returns,
      attributes: {
        async: isAsync,
        requires,
        ...(irVersion !== '1.0' ? { thread_safe: threadSafe } : {}),
        ...(irVersion === '2.1' ? { targetSupport: methodSupport } : {}),
      },
    };
  }

  if (parseFailures.length > 0) {
    throw new Error(`DSL 注解解析失败：\n${parseFailures.join('\n')}`);
  }

  const ir: IrDocument = {
    irVersion,
    module: inferredModule,
    types: {},
    services: {
      [className]: {
        name: className,
        ...(irVersion === '2.1' ? { attributes: { targetSupport: classSupport } } : {}),
        functions,
      },
    },
  };

  const verification = verifyIrDocument(ir, { profile: options.profile, irVersion });
  if (!verification.valid) {
    throw new Error(`VerifyIRPass 校验失败：\n${verification.failures.join('\n')}`);
  }

  const idl: IdlDocument = emitIdlFromIr(ir);
  return {
    sourcePath,
    module: inferredModule,
    className,
    ir,
    idl,
    verification,
  };
}

/**
 * 纯机器发射 IDL（H2/P10：不进行二次校验，直接从已验证 IR 发射稳定 JSON 结构）。
 */
export function emitIdlFromIr(ir: IrDocument): IdlDocument {
  return {
    idlVersion: ir.irVersion,
    module: ir.module,
    sourceIrVersion: ir.irVersion,
    types: structuredClone(ir.types),
    services: structuredClone(ir.services),
  };
}

function findDefaultExportAbstractClasses(sourceFile: ts.SourceFile): ts.ClassDeclaration[] {
  const classes: ts.ClassDeclaration[] = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    const modifiers = statement.modifiers ?? [];
    const hasExport = modifiers.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const hasDefault = modifiers.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
    const hasAbstract = modifiers.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword);
    if (hasExport && hasDefault && hasAbstract) {
      classes.push(statement);
    }
  }
  return classes;
}

function getNodeDocText(node: ts.Node, sourceFile: ts.SourceFile): string {
  const ranges = ts.getLeadingCommentRanges(sourceFile.text, node.getFullStart()) ?? [];
  if (ranges.length === 0) return '';
  const last = ranges[ranges.length - 1];
  if (last.kind !== ts.SyntaxKind.MultiLineCommentTrivia) return '';
  const text = sourceFile.text.slice(last.pos, last.end);
  return text.startsWith('/**') ? text : '';
}

function extractRequiresTags(docText: string): string[] {
  const rawValues = extractJsDocTagValues(docText, '@ofsl.requires');
  const set = new Set<string>();
  for (const raw of rawValues) {
    for (const token of raw.split(/[,\s]+/)) {
      const trimmed = token.trim();
      if (trimmed) set.add(trimmed);
    }
  }
  return [...set].sort();
}

function inferModuleNameFromPath(sourcePath: string, className: string): string {
  const base = basename(sourcePath);
  if (base.endsWith('.ofsl.ts')) {
    return base.slice(0, -'.ofsl.ts'.length).toLowerCase().replace(/[^a-z0-9_]/g, '_');
  }
  return className.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

function isPromiseReturnType(typeNode: ts.TypeNode | undefined): boolean {
  if (!typeNode || !ts.isTypeReferenceNode(typeNode)) return false;
  return ts.isIdentifier(typeNode.typeName) && typeNode.typeName.text === 'Promise';
}

function mapReturnTypeNodeToIrRef(typeNode: ts.TypeNode | undefined): IrTypeRef {
  if (!typeNode) return { type: 'void' };
  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName) && typeNode.typeName.text === 'Promise') {
    const inner = typeNode.typeArguments?.[0];
    return mapTsTypeNodeToIrRef(inner);
  }
  return mapTsTypeNodeToIrRef(typeNode);
}

function mapTsTypeNodeToIrRef(typeNode: ts.TypeNode | undefined): IrTypeRef {
  if (!typeNode) return { type: 'void' };
  switch (typeNode.kind) {
    case ts.SyntaxKind.VoidKeyword:
      return { type: 'void' };
    case ts.SyntaxKind.StringKeyword:
      return { type: 'string' };
    case ts.SyntaxKind.BooleanKeyword:
      return { type: 'bool' };
    case ts.SyntaxKind.NumberKeyword:
      return { type: 'f64' };
    case ts.SyntaxKind.BigIntKeyword:
      return { type: 'i64' };
    default:
      break;
  }
  if (ts.isArrayTypeNode(typeNode)) {
    return { type: 'array', items: mapTsTypeNodeToIrRef(typeNode.elementType) };
  }
  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)) {
    const name = typeNode.typeName.text;
    if (name === 'Uint8Array') return { type: 'bytes' };
    if (name === 'Array' && typeNode.typeArguments?.[0]) {
      return { type: 'array', items: mapTsTypeNodeToIrRef(typeNode.typeArguments[0]) };
    }
    if (name === 'Record' && typeNode.typeArguments?.[1]) {
      return { type: 'map', key: { type: 'string' }, value: mapTsTypeNodeToIrRef(typeNode.typeArguments[1]) };
    }
    if (['i8', 'i16', 'i32', 'i64', 'u8', 'u16', 'u32', 'u64', 'f32', 'f64', 'bool', 'string', 'bytes'].includes(name)) {
      return { type: name };
    }
    return { type: name };
  }
  return { type: 'json_value' };
}

const DISALLOWED_IMPORT_TOKENS = new Set([
  'i8', 'i16', 'i32', 'i64', 'u8', 'u16', 'u32', 'u64', 'f32', 'f64',
  'int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64',
  'float32', 'float64', 'bool', 'boolean', 'string', 'bytes', 'void',
  'Record', 'Set', 'Promise', 'null', 'unknown', 'never', 'json_value',
]);

function isControlledTypeImport(statement: ts.Statement): statement is ts.ImportDeclaration {
  if (!ts.isImportDeclaration(statement)) return false;
  const clause = statement.importClause;
  if (!clause || clause.isTypeOnly !== true || clause.name !== undefined) return false;
  const bindings = clause.namedBindings;
  if (!bindings || !ts.isNamedImports(bindings) || bindings.elements.length === 0) return false;
  for (const element of bindings.elements) {
    if (element.propertyName !== undefined || DISALLOWED_IMPORT_TOKENS.has(element.name.text)) return false;
  }
  if (!ts.isStringLiteral(statement.moduleSpecifier)) return false;
  const spec = statement.moduleSpecifier.text;
  if (spec.includes('\\') || spec.includes('\0')) return false;
  if (!spec.startsWith('./') && !spec.startsWith('../')) return false;
  return spec.endsWith('.ofsl-types') || spec.endsWith('.ofsl-types.ts');
}

function validateControlledTypeImports(sourceFile: ts.SourceFile, sourcePath: string, hasDiskPath: boolean): void {
  const visiting = new Set<string>();
  const moduleDirReal = hasDiskPath ? safeRealpath(dirname(sourcePath)) : null;
  const dslRootCandidate = resolve(process.cwd(), 'ofsl/dsl');
  const dslRootReal = existsSync(dslRootCandidate) ? safeRealpath(dslRootCandidate) : null;
  if (hasDiskPath) {
    visiting.add(safeRealpath(sourcePath) ?? sourcePath);
  }
  inspectImportStatements(sourceFile, sourcePath, { hasDiskPath, moduleDirReal, dslRootReal, visiting });
}

function inspectImportStatements(
  sourceFile: ts.SourceFile,
  fromPath: string,
  ctx: { hasDiskPath: boolean; moduleDirReal: string | null; dslRootReal: string | null; visiting: Set<string> },
): void {
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) && !ts.isImportEqualsDeclaration(statement)) continue;
    if (!isControlledTypeImport(statement)) {
      throw new Error(`${fromPath}: imports are forbidden in the canonical DSL source`);
    }
    if (!ctx.hasDiskPath) continue;
    const spec = (statement.moduleSpecifier as ts.StringLiteral).text;
    const withExt = spec.endsWith('.ts') ? spec : `${spec}.ts`;
    const candidate = resolve(dirname(fromPath), withExt);
    if (!existsSync(candidate)) {
      throw new Error(`${fromPath}: type import target does not exist: ${spec}`);
    }
    const targetReal = safeRealpath(candidate);
    if (!targetReal) {
      throw new Error(`${fromPath}: cannot resolve realpath for type import: ${spec}`);
    }
    const inModule = ctx.moduleDirReal !== null && isInsideDir(targetReal, ctx.moduleDirReal);
    const inDslRoot = ctx.dslRootReal !== null && isInsideDir(targetReal, ctx.dslRootReal);
    if (!inModule && !inDslRoot) {
      throw new Error(`${fromPath}: type import escapes module directory and ofsl/dsl root: ${spec}`);
    }
    if (ctx.visiting.has(targetReal)) {
      throw new Error(`${fromPath}: cyclic *.ofsl-types.ts import detected: ${spec}`);
    }
    ctx.visiting.add(targetReal);
    const targetText = readFileSync(targetReal, 'utf8');
    const targetFile = ts.createSourceFile(targetReal, targetText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    if (targetFile.statements.some((stmt) => ts.isClassDeclaration(stmt))) {
      throw new Error(`${targetReal}: *.ofsl-types.ts must not declare service classes`);
    }
    inspectImportStatements(targetFile, targetReal, ctx);
    ctx.visiting.delete(targetReal);
  }
}

function safeRealpath(p: string): string | null {
  try { return realpathSync(p); } catch { return null; }
}

function isInsideDir(candidate: string, parent: string): boolean {
  const c = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
  const p = process.platform === 'win32' ? parent.toLowerCase() : parent;
  const rel = relative(p, c);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.startsWith(`..${sep}`));
}
