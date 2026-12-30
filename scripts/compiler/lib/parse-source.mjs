import ts from 'typescript';
import { parseTags } from './common.mjs';
import { isControlledTypeImportStatement } from './resolve-type-imports.mjs';

// 解析源码为 TypeScript AST 并提取 DSL 扫描入口；AST 只在内存中使用，不落盘。
export function parseSource(sourceText, sourcePath, failures) {
  const tags = parseTags(sourceText);
  const sourceFile = ts.createSourceFile(sourcePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

  if (sourceFile.parseDiagnostics.length > 0) {
    for (const diagnostic of sourceFile.parseDiagnostics) {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
      failures.push(
        `${sourcePath}:${formatDiagnosticPosition(sourceFile, diagnostic)}: TS${diagnostic.code}: ${message}`,
      );
    }
  }

  const classDeclarations = {
    defaultAbstract: [],
    abstract: [],
  };

  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) || ts.isImportEqualsDeclaration(statement)) {
      if (!isControlledTypeImportStatement(statement)) {
        failures.push(`${sourcePath}: imports are forbidden in the canonical DSL source`);
      }
      continue;
    }
    if (!ts.isClassDeclaration(statement) || !statement.name) {
      continue;
    }
    if (!isAbstractClass(statement)) {
      continue;
    }
    classDeclarations.abstract.push(statement);
    if (isDefaultClass(statement)) {
      classDeclarations.defaultAbstract.push(statement);
    }
  }

  return {
    sourceText,
    sourcePath,
    tags,
    sourceFile,
    classDeclarations,
    defaultAbstractClasses: classDeclarations.defaultAbstract.map((node) => ['', node.name?.text ?? '', node]),
    abstractClasses: classDeclarations.abstract.map((node) => ['', node.name?.text ?? '', node]),
  };
}

function isAbstractClass(node) {
  return (
    node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AbstractKeyword) === true
  );
}

function isDefaultClass(node) {
  return (
    node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword) === true
    && isAbstractClass(node)
  );
}

function formatDiagnosticPosition(sourceFile, diagnostic) {
  if (diagnostic.start == null) {
    return '0:0';
  }
  const position = sourceFile.getLineAndCharacterOfPosition(diagnostic.start);
  return `${position.line + 1}:${position.character + 1}`;
}
