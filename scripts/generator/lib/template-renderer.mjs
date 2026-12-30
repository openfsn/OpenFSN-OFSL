#!/usr/bin/env node
// 受控 EJS 子集渲染器：只解释已登记插值、for-of、布尔 if/else 与局部 const，禁止动态执行模板源码。
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { repoRoot } from '../../lib/ofsl-contract-utils.mjs';

export function renderTemplate(templatePath, context, failures = []) {
  const absolutePath = resolve(repoRoot, templatePath);
  if (!existsSync(absolutePath)) {
    failures.push(`${templatePath}: template does not exist`);
    return '';
  }
  if (isPackageManifestTemplate(templatePath)
      && (typeof context?.packageLicense !== 'string' || context.packageLicense.trim().length === 0)) {
    failures.push(`${templatePath}: 渲染 SDK package.json 必须提供 Source 配置中的非空 license`);
    return '';
  }

  try {
    return renderTokens(
      tokenize(readFileSync(absolutePath, 'utf8')),
      withTemplateDefaults(context),
      templatePath,
    ).text;
  } catch (error) {
    failures.push(`${templatePath}: template render failed: ${error.message}`);
    return '';
  }
}

function isPackageManifestTemplate(templatePath) {
  return templatePath === 'generator/templates/ts_sdk/package.json.ejs'
    || templatePath === 'generator/templates/foundation/package.json.ejs';
}

/**
 * 对受控 EJS token 做与渲染器一致的 TypeScript 语法审计。
 * 不执行表达式；此入口供模板门禁与 Batch C fixture 共同复用，避免两套扫描规则漂移。
 */
export function inspectTemplateRendererSyntax(templatePath, source) {
  const failures = [];
  const counts = { templates: 1, expressions: 0, scriptlets: 0, comments: 0 };
  for (const token of tokenize(source)) {
    if (token.kind === 'expr') {
      counts.expressions += 1;
      inspectExpressionSyntax(templatePath, source, token, counts.expressions, failures);
    } else if (token.kind === 'code') {
      counts.scriptlets += 1;
      inspectScriptletSyntax(templatePath, source, token, counts.scriptlets, failures);
    } else if (token.kind === 'comment') {
      counts.comments += 1;
    }
  }
  return { counts, failures };
}

function withTemplateDefaults(context) {
  return {
    cAbiGlueHasParts: false,
    cAbiGluePartIncludes: [],
    cAbiGlueEmitModuleSupport: true,
    cAbiGlueNeedsChrono: false,
    cAbiGlueNeedsUtf8: false,
    cppSetInclude: '',
    cppSpanInclude: '',
    hasCppSdkOwnerHeaders: false,
    cppSdkOwnerHeaderParts: [],
    cppCanonicalSetCodec: '',
    cppCanonicalJsonAdapter: { active: false, aliases: '', descriptors: '', lowering: '', bridges: '' },
    operationCHeaders: [],
    deferredOperationCHeaders: [],
    operationGlue: '',
    deferredOperationGlue: '',
    syncFunctions: (context.functions ?? []).filter((fn) => (
      !fn.operationModel || fn.hasAsyncPublicProjection === true || typeof fn.asyncPublicMethod === 'string'
    )),
    ...context,
  };
}

function tokenize(source) {
  const tokens = [];
  let cursor = 0;
  const tokenPattern = /<%([=#-]?)([\s\S]*?)%>/g;
  for (const match of source.matchAll(tokenPattern)) {
    if (match.index > cursor) {
      tokens.push({ kind: 'text', value: source.slice(cursor, match.index), offset: cursor });
    }
    const [, flag, code] = match;
    if (flag === '#') {
      tokens.push({ kind: 'comment', value: code, offset: match.index });
    } else if (flag === '=' || flag === '-') {
      tokens.push({ kind: 'expr', value: code.trim(), offset: match.index });
    } else if (code.trim() !== '') {
      tokens.push({ kind: 'code', value: code.trim(), offset: match.index });
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < source.length) {
    tokens.push({ kind: 'text', value: source.slice(cursor), offset: cursor });
  }
  return tokens;
}

function inspectExpressionSyntax(templatePath, source, token, index, failures) {
  inspectSyntaxTree(
    templatePath,
    source,
    token,
    index,
    '插值',
    `const __ofsl_template_expression = (${token.value});`,
    failures,
  );
}

function inspectScriptletSyntax(templatePath, source, token, index, failures) {
  if (token.value === '}') return;
  const scriptlet = isBlockOpen(token.value) ? `${token.value}\n}`
    : isElseOpen(token.value) ? 'if (true) {} else {}'
      : token.value;
  inspectSyntaxTree(templatePath, source, token, index, 'scriptlet', scriptlet, failures);
}

function inspectSyntaxTree(templatePath, source, token, index, kind, code, failures) {
  const parsed = ts.createSourceFile(
    `${templatePath}.${kind}-${index}.ts`,
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const location = templateLocation(source, token.offset);
  if (parsed.parseDiagnostics.length > 0) {
    failures.push(`${templatePath}:${location}: EJS ${kind} ${index} is not valid TypeScript`);
    return;
  }
  if (containsConditionalExpression(parsed)) {
    failures.push(`${templatePath}:${location}: EJS ${kind} ${index} must not use ConditionalExpression`);
  }
}

function containsConditionalExpression(node) {
  if (ts.isConditionalExpression(node)) return true;
  let found = false;
  ts.forEachChild(node, (child) => {
    if (containsConditionalExpression(child)) found = true;
  });
  return found;
}

function templateLocation(source, offset) {
  const preceding = source.slice(0, offset);
  const line = preceding.split('\n').length;
  const column = offset - preceding.lastIndexOf('\n');
  return `${line}:${column}`;
}

function renderTokens(tokens, context, templatePath, start = 0, end = tokens.length, locals = {}) {
  let output = '';
  let index = start;
  while (index < end) {
    const token = tokens[index];
    if (token.kind === 'text') {
      output += token.value;
      index += 1;
      continue;
    }
    if (token.kind === 'comment') {
      index += 1;
      continue;
    }
    if (token.kind === 'expr') {
      output += String(evaluateExpression(token.value, context, locals, templatePath));
      index += 1;
      continue;
    }
    if (isForOpen(token.value)) {
      const { closeIndex } = findMatchingControl(tokens, index, end, templatePath);
      output += renderForBlock(token.value, tokens, context, templatePath, index + 1, closeIndex, locals);
      index = closeIndex + 1;
      continue;
    }
    if (isIfOpen(token.value)) {
      const { elseIndex, closeIndex } = findMatchingControl(tokens, index, end, templatePath);
      const condition = evaluateCondition(ifCondition(token.value), context, locals, templatePath);
      const branchStart = condition ? index + 1 : (elseIndex === null ? closeIndex : elseIndex + 1);
      const branchEnd = condition ? (elseIndex ?? closeIndex) : closeIndex;
      output += renderTokens(tokens, context, templatePath, branchStart, branchEnd, locals).text;
      index = closeIndex + 1;
      continue;
    }
    if (isElseOpen(token.value)) {
      return { text: output, nextIndex: index };
    }
    if (token.value === '}') {
      return { text: output, nextIndex: index };
    }
    runConstStatements(token.value, context, locals, templatePath);
    index += 1;
  }
  return { text: output, nextIndex: index };
}

function isForOpen(code) {
  return /^for\s*\(\s*const\s+[A-Za-z_$][\w$]*\s+of\s+[\s\S]+?\)\s*\{/.test(code);
}

function isIfOpen(code) {
  return /^if\s*\([\s\S]+?\)\s*\{$/.test(code);
}

function isElseOpen(code) {
  return code === '} else {';
}

function isBlockOpen(code) {
  return isForOpen(code) || isIfOpen(code);
}

function ifCondition(code) {
  const match = code.match(/^if\s*\(([\s\S]+)\)\s*\{$/);
  if (!match) throw new Error(`unsupported template if block: ${code}`);
  return match[1].trim();
}

function findMatchingControl(tokens, start, end, templatePath) {
  let depth = 0;
  let elseIndex = null;
  for (let index = start; index < end; index += 1) {
    const token = tokens[index];
    if (token.kind !== 'code') {
      continue;
    }
    if (isBlockOpen(token.value)) {
      depth += 1;
    } else if (isElseOpen(token.value) && depth === 1) {
      if (elseIndex !== null) throw new Error(`${templatePath}: if block has multiple else branches`);
      elseIndex = index;
    } else if (token.value === '}') {
      depth -= 1;
      if (depth === 0) {
        return { elseIndex, closeIndex: index };
      }
    }
  }
  throw new Error(`${templatePath}: template control block missing close marker`);
}

function renderForBlock(code, tokens, context, templatePath, start, end, locals) {
  const match = code.match(/^for\s*\(\s*const\s+([A-Za-z_$][\w$]*)\s+of\s+([\s\S]+?)\)\s*\{([\s\S]*)$/);
  if (!match) {
    throw new Error(`unsupported template control block: ${code}`);
  }
  const [, itemName, iterableExpr, tail] = match;
  const iterable = evaluateExpression(iterableExpr.trim(), context, locals, templatePath);
  if (!Array.isArray(iterable)) {
    throw new Error(`for-of expression must resolve to array: ${iterableExpr.trim()}`);
  }

  let output = '';
  for (const item of iterable) {
    const childLocals = { ...locals, [itemName]: item };
    runConstStatements(tail, context, childLocals, templatePath);
    output += renderTokens(tokens, context, templatePath, start, end, childLocals).text;
  }
  return output;
}

function runConstStatements(code, context, locals, templatePath) {
  const statements = code.split(';').map((item) => item.trim()).filter(Boolean);
  for (const statement of statements) {
    const match = statement.match(/^const\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+)$/);
    if (!match) {
      throw new Error(`unsupported template statement: ${statement}`);
    }
    locals[match[1]] = evaluateExpression(match[2], context, locals, templatePath);
  }
}

function evaluateExpression(source, context, locals, templatePath) {
  const file = ts.createSourceFile(
    `${templatePath}.expr.ts`,
    `const __value = ${source};`,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  if (file.parseDiagnostics.length > 0) {
    const diagnostic = file.parseDiagnostics[0];
    throw new Error(`invalid expression "${source}": ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`);
  }
  const statement = file.statements[0];
  const expression = statement?.declarationList?.declarations?.[0]?.initializer;
  if (!expression) {
    throw new Error(`invalid expression "${source}"`);
  }
  return evaluateNode(expression, context, locals, templatePath);
}

function evaluateNode(node, context, locals, templatePath) {
  if (ts.isIdentifier(node)) {
    return lookupBinding(node.text, context, locals, templatePath);
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isNumericLiteral(node)) {
    return Number(node.text);
  }
  if (node.kind === ts.SyntaxKind.NullKeyword) {
    return null;
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) {
    return true;
  }
  if (node.kind === ts.SyntaxKind.FalseKeyword) {
    return false;
  }
  if (ts.isPropertyAccessExpression(node)) {
    return readProperty(evaluateNode(node.expression, context, locals, templatePath), node.name.text);
  }
  if (ts.isElementAccessExpression(node)) {
    return readProperty(
      evaluateNode(node.expression, context, locals, templatePath),
      evaluateNode(node.argumentExpression, context, locals, templatePath),
    );
  }
  if (ts.isCallExpression(node)) {
    return evaluateCall(node, context, locals, templatePath);
  }
  if (ts.isBinaryExpression(node)) {
    return evaluateBinary(node, context, locals, templatePath);
  }
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
    return !evaluateNode(node.operand, context, locals, templatePath);
  }
  if (ts.isTemplateExpression(node)) {
    return renderTemplateLiteral(node, context, locals, templatePath);
  }
  if (ts.isParenthesizedExpression(node)) {
    return evaluateNode(node.expression, context, locals, templatePath);
  }
  if (ts.isRegularExpressionLiteral(node)) {
    const match = node.text.match(/^\/([\s\S]*)\/([a-z]*)$/i);
    if (!match) {
      throw new Error(`invalid regular expression literal ${node.text}`);
    }
    return new RegExp(match[1], match[2]);
  }
  throw new Error(`unsupported template expression node: ${ts.SyntaxKind[node.kind]}`);
}

function evaluateCall(node, context, locals, templatePath) {
  const args = node.arguments.map((arg) => evaluateNode(arg, context, locals, templatePath));
  if (ts.isIdentifier(node.expression)) {
    const fn = lookupBinding(node.expression.text, context, locals, templatePath);
    if (typeof fn !== 'function') {
      throw new Error(`${node.expression.text} is not callable`);
    }
    return fn(...args);
  }
  if (ts.isPropertyAccessExpression(node.expression)) {
    const receiver = evaluateNode(node.expression.expression, context, locals, templatePath);
    const method = node.expression.name.text;
    return callAllowedMethod(receiver, method, args);
  }
  throw new Error('unsupported template call expression');
}

function evaluateBinary(node, context, locals, templatePath) {
  const left = evaluateNode(node.left, context, locals, templatePath);
  const right = evaluateNode(node.right, context, locals, templatePath);
  switch (node.operatorToken.kind) {
    case ts.SyntaxKind.PlusToken:
      return left + right;
    case ts.SyntaxKind.EqualsEqualsEqualsToken:
      return left === right;
    case ts.SyntaxKind.ExclamationEqualsEqualsToken:
      return left !== right;
    case ts.SyntaxKind.AmpersandAmpersandToken:
      return left && right;
    case ts.SyntaxKind.BarBarToken:
      return left || right;
    default:
      throw new Error(`unsupported binary operator: ${ts.SyntaxKind[node.operatorToken.kind]}`);
  }
}

function evaluateCondition(source, context, locals, templatePath) {
  const value = evaluateExpression(source, context, locals, templatePath);
  if (typeof value !== 'boolean') throw new Error(`template if condition must be boolean: ${source}`);
  return value;
}

function renderTemplateLiteral(node, context, locals, templatePath) {
  let value = node.head.text;
  for (const span of node.templateSpans) {
    value += String(evaluateNode(span.expression, context, locals, templatePath));
    value += span.literal.text;
  }
  return value;
}

function lookupBinding(name, context, locals, templatePath) {
  if (Object.hasOwn(locals, name)) {
    return locals[name];
  }
  if (Object.hasOwn(context, name)) {
    return context[name];
  }
  throw new Error(`${templatePath}: unknown template binding ${name}`);
}

function readProperty(value, key) {
  if (value == null) {
    throw new Error(`cannot read ${String(key)} from ${value}`);
  }
  return value[key];
}

function callAllowedMethod(receiver, method, args) {
  const allowed = {
    string: new Set(['toLowerCase', 'toUpperCase', 'replace', 'replaceAll']),
    array: new Set(['join']),
  };
  if (typeof receiver === 'string' && allowed.string.has(method)) {
    return receiver[method](...args);
  }
  if (Array.isArray(receiver) && allowed.array.has(method)) {
    return receiver[method](...args);
  }
  throw new Error(`unsupported template method call: ${method}`);
}
