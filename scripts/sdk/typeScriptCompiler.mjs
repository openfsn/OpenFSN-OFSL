import { existsSync } from 'node:fs';
import { basename, dirname, isAbsolute, resolve } from 'node:path';

// 截止时间按每个SDK项目重新开始，不限制整个编译批次的累计时间。
export const DEFAULT_TYPESCRIPT_PROJECT_TIMEOUT_MS = 400_000;

export function compileTypeScriptProject({ timeoutMs = DEFAULT_TYPESCRIPT_PROJECT_TIMEOUT_MS,
  now = () => performance.now(), ...options } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new Error('TypeScript单SDK预算必须是正整数毫秒值');
  if (typeof options.typescriptApi?.OperationCanceledException !== 'function') throw new Error('受管TypeScript API缺少取消异常类型');
  const started = now();
  const expired = () => now() - started >= timeoutMs;
  const cancellationToken = {
    isCancellationRequested: expired,
    throwIfCancellationRequested() { if (expired()) throw new options.typescriptApi.OperationCanceledException(); },
  };
  try {
    cancellationToken.throwIfCancellationRequested();
    const result = compileProject({ ...options, cancellationToken });
    cancellationToken.throwIfCancellationRequested();
    return result;
  } catch (cause) {
    if (!expired()) throw cause;
    const error = new Error(`TypeScript 单个SDK编译超出 ${timeoutMs}ms 预算：${options.tsconfigPath}`, { cause });
    error.code = 'ETIMEDOUT';
    throw error;
  }
}

export function createTypeScriptCompilationBatch({ typescriptApi } = {}) {
  if (typeof typescriptApi?.createCompilerHost !== 'function'
    || typeof typescriptApi?.createDocumentRegistry !== 'function') {
    throw new Error('TypeScript 编译批次需要受管 CompilerHost 与 DocumentRegistry API');
  }
  const groups = new Map();
  return {
    createCompilerHost(api, options) {
      if (api !== typescriptApi) throw new Error('TypeScript API 与编译批次身份不一致');
      const host = api.createCompilerHost(options);
      const originalGetSourceFile = host.getSourceFile;
      // configFilePath 仅记录项目配置来源，其余全部编译参数参与批次隔离。
      const settingsKey = JSON.stringify(Object.fromEntries(Object.entries(options)
        .filter(([name]) => name !== 'configFilePath')
        .sort(([left], [right]) => left.localeCompare(right))));
      if (!groups.has(settingsKey)) groups.set(settingsKey, new Map());
      const parsingGroups = groups.get(settingsKey);
      const libraryDirectory = host.getCanonicalFileName(resolve(host.getDefaultLibLocation()));
      host.getSourceFile = (fileName, languageOptions, onError, shouldCreateNewSourceFile) => {
        const canonicalName = host.getCanonicalFileName(resolve(fileName));
        if (shouldCreateNewSourceFile
          || host.getCanonicalFileName(dirname(canonicalName)) !== libraryDirectory
          || !/^lib\..*\.d\.ts$/u.test(basename(canonicalName))) {
          return originalGetSourceFile(fileName, languageOptions, onError, shouldCreateNewSourceFile);
        }
        const text = host.readFile(fileName);
        if (text === undefined) return originalGetSourceFile(fileName, languageOptions, onError, shouldCreateNewSourceFile);
        const parsingKey = JSON.stringify([
          typeof languageOptions === 'number' ? languageOptions : languageOptions?.languageVersion,
          languageOptions?.impliedNodeFormat,
          languageOptions?.jsDocParsingMode,
        ]);
        if (!parsingGroups.has(parsingKey)) {
          parsingGroups.set(parsingKey, {
            registry: api.createDocumentRegistry(api.sys.useCaseSensitiveFileNames, host.getCurrentDirectory(), languageOptions?.jsDocParsingMode),
            documents: new Map(),
          });
        }
        const { registry, documents } = parsingGroups.get(parsingKey);
        const existing = documents.get(canonicalName);
        const version = existing?.text === text ? existing.version : String(Number(existing?.version ?? 0) + 1);
        const snapshot = api.ScriptSnapshot.fromString(text);
        const sourceFile = existing
          ? registry.updateDocument(fileName, options, snapshot, version, api.ScriptKind.TS, languageOptions)
          : registry.acquireDocument(fileName, options, snapshot, version, api.ScriptKind.TS, languageOptions);
        documents.set(canonicalName, { text, version });
        return sourceFile;
      };
      return host;
    },
  };
}

function formatTypeScriptDiagnostics(typescriptApi, diagnostics, tsconfigPath) {
  const items = (diagnostics ?? []).filter(Boolean);
  if (items.length === 0) return '';
  const formatHost = {
    getCanonicalFileName: (fileName) => fileName,
    getCurrentDirectory: () => dirname(tsconfigPath),
    getNewLine: () => typescriptApi.sys?.newLine ?? '\n',
  };
  if (typeof typescriptApi.formatDiagnosticsWithColorAndContext === 'function') {
    return typescriptApi.formatDiagnosticsWithColorAndContext(items, formatHost).trim();
  }
  return items.map((diagnostic) => {
    const message = typeof typescriptApi.flattenDiagnosticMessageText === 'function'
      ? typescriptApi.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
      : String(diagnostic.messageText ?? diagnostic);
    return `${diagnostic.file?.fileName ?? tsconfigPath}: ${message}`;
  }).join('\n');
}

function throwOnTypeScriptDiagnostics(typescriptApi, diagnostics, phase, tsconfigPath) {
  const formatted = formatTypeScriptDiagnostics(typescriptApi, diagnostics, tsconfigPath);
  if (formatted) {
    throw new Error(`TypeScript ${phase} diagnostics：\n${formatted}`);
  }
}

function compileProject({
  tsconfigPath,
  typescriptApi,
  compilerOptions = undefined,
  compilationBatch = null,
  cancellationToken,
} = {}) {
  if (!isAbsolute(tsconfigPath ?? '')) throw new Error('tsconfig 路径必须为绝对路径');
  if (!typescriptApi?.sys || typeof typescriptApi.sys.readFile !== 'function') {
    throw new Error('受管 TypeScript API 缺少 ts.sys.readFile');
  }
  let configResult;
  try {
    configResult = typescriptApi.readConfigFile(tsconfigPath, typescriptApi.sys.readFile);
  } catch (error) {
    throw new Error(`TypeScript 配置读取失败：${tsconfigPath}：${error.message}`);
  }
  if (configResult?.error) {
    throwOnTypeScriptDiagnostics(typescriptApi, [configResult.error], '配置', tsconfigPath);
  }
  if (!configResult || !configResult.config) {
    throw new Error(`TypeScript 配置读取失败：${tsconfigPath}`);
  }
  cancellationToken.throwIfCancellationRequested();
  let parsedConfig;
  try {
    parsedConfig = typescriptApi.parseJsonConfigFileContent(
      configResult.config,
      typescriptApi.sys,
      dirname(tsconfigPath),
      compilerOptions,
      tsconfigPath,
    );
  } catch (error) {
    throw new Error(`TypeScript 配置解析失败：${tsconfigPath}：${error.message}`);
  }
  throwOnTypeScriptDiagnostics(typescriptApi, parsedConfig?.errors, '配置', tsconfigPath);
  if (!parsedConfig || !Array.isArray(parsedConfig.fileNames)) {
    throw new Error(`TypeScript 配置未生成有效输入文件：${tsconfigPath}`);
  }
  cancellationToken.throwIfCancellationRequested();
  const host = compilationBatch?.createCompilerHost(typescriptApi, parsedConfig.options);
  if (host) {
    const getSourceFile = host.getSourceFile;
    host.getSourceFile = (...args) => {
      cancellationToken.throwIfCancellationRequested();
      const file = getSourceFile.apply(host, args);
      cancellationToken.throwIfCancellationRequested();
      return file;
    };
  }
  let program;
  try {
    program = typescriptApi.createProgram({
      rootNames: parsedConfig.fileNames,
      options: parsedConfig.options,
      projectReferences: parsedConfig.projectReferences,
      host,
    });
  } catch (error) {
    throw new Error(`TypeScript program 创建失败：${tsconfigPath}：${error.message}`);
  }
  cancellationToken.throwIfCancellationRequested();
  throwOnTypeScriptDiagnostics(
    typescriptApi,
    typescriptApi.getPreEmitDiagnostics(program, undefined, cancellationToken),
    '配置/语义',
    tsconfigPath,
  );
  cancellationToken.throwIfCancellationRequested();
  let emitResult;
  try {
    const afterTransformer = createRelativeImportExtensionTransformer(typescriptApi);
    const afterDeclarationsTransformer = createRelativeImportExtensionTransformer(typescriptApi, { declarationFiles: true });
    const customTransformers = afterTransformer || afterDeclarationsTransformer ? {
      ...(afterTransformer ? { after: [afterTransformer] } : {}),
      ...(afterDeclarationsTransformer ? { afterDeclarations: [afterDeclarationsTransformer] } : {}),
    } : undefined;
    emitResult = program.emit(undefined, undefined, cancellationToken, undefined, customTransformers);
  } catch (error) {
    throw new Error(`TypeScript emit 执行失败：${tsconfigPath}：${error.message}`);
  }
  throwOnTypeScriptDiagnostics(typescriptApi, emitResult?.diagnostics, 'emit', tsconfigPath);
  if (!emitResult || emitResult.emitSkipped) {
    throw new Error(`TypeScript emitSkipped：${tsconfigPath}`);
  }
  return {
    emitSkipped: false,
    fileNames: parsedConfig.fileNames,
  };
}

const PRESERVED_EXTENSION_PATTERN = /\.(?:d\.(?:ts|mts|cts)|js|mjs|cjs|json|wasm)$/iu;

/**
 * 为发射出的 ESM `.js` 与 `.d.ts` 文件补回无扩展名相对导入的 `.js` 后缀。
 * `.ts` 源码仍保持 Bundler 友好的 extensionless specifier；WASM URL 资产不是模块导入，不会被改写。
 */
export function createRelativeImportExtensionTransformer(typescriptApi, { declarationFiles = false } = {}) {
  if (!typescriptApi?.factory
    || typeof typescriptApi.visitNode !== 'function'
    || typeof typescriptApi.visitEachChild !== 'function') {
    return null;
  }
  const ts = typescriptApi;
  return (context) => (sourceFile) => {
    if (!sourceFile || Boolean(sourceFile.isDeclarationFile) !== declarationFiles) return sourceFile;
    const sourceDir = dirname(sourceFile.fileName);

    const rewriteSpecifier = (specifier) => {
      if (typeof specifier !== 'string') return null;
      if (!specifier.startsWith('./') && !specifier.startsWith('../')) return null;
      const splitMatch = /^([^?#]+)([?#].*)?$/u.exec(specifier);
      if (!splitMatch) return null;
      const [, cleanPath, suffix = ''] = splitMatch;
      if (cleanPath.endsWith('/') || PRESERVED_EXTENSION_PATTERN.test(cleanPath)) return null;
      const resolvedBase = resolve(sourceDir, cleanPath);
      const fileExtensions = declarationFiles
        ? ['.d.ts', '.d.mts', '.d.cts', '.ts', '.tsx', '.mts', '.cts']
        : ['.ts', '.tsx'];
      const hasFile = fileExtensions.some((extension) => existsSync(`${resolvedBase}${extension}`));
      const hasIndex = fileExtensions.some((extension) => existsSync(resolve(resolvedBase, `index${extension}`)));
      const isDirectoryIndex = !hasFile && hasIndex;
      return `${cleanPath}${isDirectoryIndex ? '/index.js' : '.js'}${suffix}`;
    };

    const visit = (node) => {
      if (ts.isImportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const nextSpec = rewriteSpecifier(node.moduleSpecifier.text);
        if (nextSpec !== null) {
          return ts.factory.updateImportDeclaration(
            node,
            node.modifiers,
            node.importClause,
            ts.factory.createStringLiteral(nextSpec),
            node.attributes,
          );
        }
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const nextSpec = rewriteSpecifier(node.moduleSpecifier.text);
        if (nextSpec !== null) {
          return ts.factory.updateExportDeclaration(
            node,
            node.modifiers,
            node.isTypeOnly,
            node.exportClause,
            ts.factory.createStringLiteral(nextSpec),
            node.attributes,
          );
        }
      } else if (ts.isCallExpression(node)
        && node.expression.kind === ts.SyntaxKind.ImportKeyword
        && node.arguments.length >= 1) {
        const arg0 = node.arguments[0];
        if (ts.isStringLiteral(arg0) || ts.isNoSubstitutionTemplateLiteral(arg0)) {
          const nextSpec = rewriteSpecifier(arg0.text);
          if (nextSpec !== null) {
            const visitedRest = node.arguments.slice(1).map((arg) => ts.visitNode(arg, visit));
            return ts.factory.updateCallExpression(
              node,
              node.expression,
              node.typeArguments,
              [ts.factory.createStringLiteral(nextSpec), ...visitedRest],
            );
          }
        }
      } else if (declarationFiles && ts.isImportTypeNode(node)
        && ts.isLiteralTypeNode(node.argument)
        && ts.isStringLiteral(node.argument.literal)) {
        const nextSpec = rewriteSpecifier(node.argument.literal.text);
        if (nextSpec !== null) {
          return ts.factory.updateImportTypeNode(
            node,
            ts.factory.updateLiteralTypeNode(node.argument, ts.factory.createStringLiteral(nextSpec)),
            node.attributes,
            node.qualifier,
            node.typeArguments,
            node.isTypeOf,
          );
        }
      }
      return ts.visitEachChild(node, visit, context);
    };

    return ts.visitNode(sourceFile, visit);
  };
}
