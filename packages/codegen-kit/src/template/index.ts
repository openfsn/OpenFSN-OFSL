// 受控 EJS 模板头部契约校验与渲染引擎（禁止任意动态表达式执行）。

import { existsSync, readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import { loadJsonFile } from '../json.js';
import { ensurePathInsideRoot, toPosixPath } from '../path.js';

export interface TemplateHeaderInfo {
  file: string | undefined;
  version: string | undefined;
  output: string | undefined;
  readsFields: string[];
}

export interface TemplateSchemaMapEntry {
  path: string;
  output?: string;
  outputPath?: string;
  readsFields?: string[];
  reads_fields?: string[];
}

export interface TemplateSchemaMap {
  templates?: TemplateSchemaMapEntry[];
  forbiddenPaths?: string[];
  forbidden_paths?: string[];
  requiredPaths?: string[];
  required_paths?: string[];
}

export interface CheckTemplateContractsOptions {
  root?: string;
  templateRoot?: string;
  templates?: string;
  templateSearchRoot?: string;
  schemaMapPath?: string;
  schemaMap?: TemplateSchemaMap;
}

export interface CheckTemplateContractsResult {
  ok: boolean;
  failures: string[];
  checked: number;
}

export interface RenderTemplatesOptions {
  templateRoot?: string;
  templates?: string;
  schemaMapPath?: string;
  schemaMap?: TemplateSchemaMap;
  contextPath?: string;
  context?: Record<string, unknown>;
  outDir: string;
}

export interface RenderedTemplateArtifact {
  templatePath: string;
  outputPath: string;
  relativeOutputPath: string;
  text: string;
}

type TemplateToken =
  | { kind: 'text'; value: string }
  | { kind: 'comment' }
  | { kind: 'expr'; value: string }
  | { kind: 'code'; value: string };

export function parseTemplateHeader(
  sourceOrPath: string,
  options: { source?: string; label?: string } = {},
): TemplateHeaderInfo {
  const source = options.source ?? readFileSync(resolve(String(sourceOrPath)), 'utf8');
  const label = options.label ?? String(sourceOrPath);
  const block = source.match(/<%#([\s\S]*?)%>/);
  if (!block) {
    throw new Error(`${label}: missing template header`);
  }
  const lines = block[1].split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return {
    file: readHeaderValue(lines, ['CODEGEN-FILE', 'TEMPLATE_FILE', 'OFSL-FILE']),
    version: readHeaderValue(lines, ['TEMPLATE_VERSION']),
    output: readHeaderValue(lines, ['OUTPUT_PATH']),
    readsFields: readHeaderList(lines, 'READS_FIELDS'),
  };
}

export async function checkTemplateContracts(
  options: CheckTemplateContractsOptions,
): Promise<CheckTemplateContractsResult> {
  const templateRoot = resolve(String(options.root ?? options.templateRoot ?? options.templates));
  const templateSearchRoot = resolve(templateRoot, String(options.templateSearchRoot ?? '.'));
  const schemaMap = options.schemaMapPath
    ? loadJsonFile<TemplateSchemaMap>(options.schemaMapPath)
    : options.schemaMap;
  const failures: string[] = [];
  const entries = schemaMap?.templates ?? [];
  const entryByPath = new Map(entries.map((entry) => [normalizeTemplatePath(entry.path), entry]));
  const actualTemplates = await listTemplateFiles(templateSearchRoot, templateRoot);

  for (const entry of entries) {
    const templatePath = normalizeTemplatePath(entry.path);
    const absolutePath = ensurePathInsideRoot(templateRoot, templatePath, 'template');
    if (!existsSync(absolutePath)) {
      failures.push(`${templatePath}: template listed in schema map does not exist`);
      continue;
    }
    let header: TemplateHeaderInfo;
    try {
      header = parseTemplateHeader(absolutePath, { label: templatePath });
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
      continue;
    }
    const expectedOutput = entry.output ?? entry.outputPath;
    const expectedReads = normalizeReads(entry.readsFields ?? entry.reads_fields);
    if (header.file && normalizeTemplatePath(header.file) !== templatePath) {
      failures.push(`${templatePath}: header file must match schema map path`);
    }
    if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(header.version ?? '')) {
      failures.push(`${templatePath}: TEMPLATE_VERSION must be semver`);
    }
    if (expectedOutput && header.output !== expectedOutput) {
      failures.push(`${templatePath}: OUTPUT_PATH must match schema map`);
    }
    if (!sameArray(header.readsFields, expectedReads)) {
      failures.push(`${templatePath}: READS_FIELDS drifted from schema map`);
    }
    for (const field of expectedReads) {
      if (matchesAny(field, schemaMap?.forbiddenPaths ?? schemaMap?.forbidden_paths ?? [])) {
        failures.push(`${templatePath}: READS_FIELDS contains forbidden path ${field}`);
      }
      const required = schemaMap?.requiredPaths ?? schemaMap?.required_paths ?? [];
      if (required.length > 0 && !matchesAny(field, required)) {
        failures.push(`${templatePath}: READS_FIELDS path ${field} is not covered by requiredPaths`);
      }
    }
  }

  for (const actual of actualTemplates) {
    if (!entryByPath.has(actual)) {
      failures.push(`${actual}: template exists but is missing from schema map`);
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    checked: entries.length,
  };
}

export async function renderTemplates(options: RenderTemplatesOptions): Promise<RenderedTemplateArtifact[]> {
  const templateRoot = resolve(String(options.templateRoot ?? options.templates));
  const schemaMap = options.schemaMapPath
    ? loadJsonFile<TemplateSchemaMap>(options.schemaMapPath)
    : options.schemaMap;
  const context = options.contextPath
    ? loadJsonFile<Record<string, unknown>>(options.contextPath)
    : (options.context ?? {});
  const outDir = resolve(String(options.outDir));
  const artifacts: RenderedTemplateArtifact[] = [];

  for (const entry of schemaMap?.templates ?? []) {
    const templatePath = normalizeTemplatePath(entry.path);
    const absolutePath = ensurePathInsideRoot(templateRoot, templatePath, 'template');
    const source = readFileSync(absolutePath, 'utf8');
    const header = parseTemplateHeader(absolutePath, { source, label: templatePath });
    const relativeOutputPath = renderPath(entry.output ?? entry.outputPath ?? header.output, context);
    const outputPath = ensurePathInsideRoot(outDir, relativeOutputPath, 'artifact output');
    artifacts.push({
      templatePath,
      outputPath,
      relativeOutputPath: toPosixPath(relative(outDir, outputPath)),
      text: renderTemplateSource(source, context),
    });
  }

  return artifacts;
}

export function renderTemplateSource(source: string, context: Record<string, unknown>): string {
  const tokens = tokenize(source);
  return renderTokens(tokens, context, 0, tokens.length, {});
}

function tokenize(source: string): TemplateToken[] {
  const tokens: TemplateToken[] = [];
  let cursor = 0;
  const pattern = /<%([=#-]?)([\s\S]*?)%>/g;
  for (const match of source.matchAll(pattern)) {
    const matchIndex = match.index ?? 0;
    if (matchIndex > cursor) {
      tokens.push({ kind: 'text', value: source.slice(cursor, matchIndex) });
    }
    const flag = match[1];
    const body = match[2].trim();
    if (flag === '#') {
      tokens.push({ kind: 'comment' });
    } else if (flag === '=' || flag === '-') {
      tokens.push({ kind: 'expr', value: body });
    } else if (body) {
      tokens.push({ kind: 'code', value: body });
    }
    cursor = matchIndex + match[0].length;
  }
  if (cursor < source.length) {
    tokens.push({ kind: 'text', value: source.slice(cursor) });
  }
  return tokens;
}

function renderTokens(
  tokens: TemplateToken[],
  context: Record<string, unknown>,
  start: number,
  end: number,
  locals: Record<string, unknown>,
): string {
  let output = '';
  for (let index = start; index < end; index += 1) {
    const token = tokens[index];
    if (token.kind === 'text') {
      output += token.value;
    } else if (token.kind === 'expr') {
      output += String(readPath(token.value, context, locals));
    } else if (token.kind === 'code' && isForOpen(token.value)) {
      const closeIndex = findForClose(tokens, index, end);
      output += renderForBlock(token.value, tokens, context, index + 1, closeIndex, locals);
      index = closeIndex;
    } else if (token.kind === 'code' && isConstStatements(token.value)) {
      runConstStatements(token.value, context, locals);
    } else if (token.kind === 'code' && token.value !== '}') {
      throw new Error(`unsupported template statement: ${token.value}`);
    }
  }
  return output;
}

function renderForBlock(
  code: string,
  tokens: TemplateToken[],
  context: Record<string, unknown>,
  start: number,
  end: number,
  locals: Record<string, unknown>,
): string {
  const parsed = parseForOpen(code);
  if (!parsed) {
    throw new Error(`unsupported for block: ${code}`);
  }
  const { itemName, listPath, tail } = parsed;
  const list = readPath(listPath, context, locals);
  if (!Array.isArray(list)) {
    throw new Error(`for-of expression must resolve to array: ${listPath}`);
  }
  return list.map((item) => {
    const childLocals: Record<string, unknown> = { ...locals, [itemName]: item };
    runConstStatements(tail, context, childLocals);
    return renderTokens(tokens, context, start, end, childLocals);
  }).join('');
}

function findForClose(tokens: TemplateToken[], start: number, end: number): number {
  let depth = 0;
  for (let index = start; index < end; index += 1) {
    const token = tokens[index];
    if (token.kind !== 'code') {
      continue;
    }
    if (isForOpen(token.value)) {
      depth += 1;
    } else if (token.value === '}') {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  throw new Error('for block missing close marker');
}

function isForOpen(value: string): boolean {
  return parseForOpen(value) !== null;
}

function parseForOpen(value: string): { itemName: string; listPath: string; tail: string } | null {
  const match = value.match(/^for\s*\(\s*const\s+([A-Za-z_$][\w$]*)\s+of\s+([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\)\s*\{\s*([\s\S]*)$/);
  if (!match) {
    return null;
  }
  const tail = match[3].trim();
  if (tail && !isConstStatements(tail)) {
    return null;
  }
  return {
    itemName: match[1],
    listPath: match[2],
    tail,
  };
}

function isConstStatements(value: string): boolean {
  const statements = splitStatements(value);
  return statements.length > 0 && statements.every((statement) => parseConstStatement(statement) !== null);
}

function runConstStatements(value: string, context: Record<string, unknown>, locals: Record<string, unknown>): void {
  for (const statement of splitStatements(value)) {
    const parsed = parseConstStatement(statement);
    if (!parsed) {
      throw new Error(`unsupported template statement: ${statement}`);
    }
    locals[parsed.name] = readPath(parsed.path, context, locals);
  }
}

function splitStatements(value: string): string[] {
  return String(value).split(';').map((item) => item.trim()).filter(Boolean);
}

function parseConstStatement(statement: string): { name: string; path: string } | null {
  const match = statement.match(/^const\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)$/);
  if (!match) {
    return null;
  }
  return {
    name: match[1],
    path: match[2],
  };
}

function readPath(
  pathExpression: string,
  context: Record<string, unknown>,
  locals: Record<string, unknown>,
): unknown {
  if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(pathExpression)) {
    throw new Error(`unsupported template expression: ${pathExpression}`);
  }
  const [head, ...tail] = pathExpression.split('.');
  let value: unknown = Object.hasOwn(locals, head) ? locals[head] : context[head];
  for (const key of tail) {
    if (value == null) {
      throw new Error(`cannot read ${key} from ${String(value)}`);
    }
    value = (value as Record<string, unknown>)[key];
  }
  if (value === undefined) {
    throw new Error(`unknown template binding: ${pathExpression}`);
  }
  if (typeof value === 'function') {
    throw new Error(`unsupported template expression: ${pathExpression}`);
  }
  return value;
}

function renderPath(pattern: string | undefined, context: Record<string, unknown>): string {
  if (!pattern) {
    throw new Error('template output path is required');
  }
  return String(pattern).replace(/\{([A-Za-z_$][\w$.]*)\}/g, (_, key: string) => String(readPath(key, context, {})));
}

function readHeaderValue(lines: string[], keys: string[]): string | undefined {
  for (const key of keys) {
    const prefix = `${key}:`;
    const line = lines.find((item) => item.startsWith(prefix));
    if (line) {
      return line.slice(prefix.length).trim();
    }
  }
  return undefined;
}

function readHeaderList(lines: string[], key: string): string[] {
  const index = lines.findIndex((line) => line === `${key}:`);
  if (index === -1) {
    return [];
  }
  const values: string[] = [];
  for (const line of lines.slice(index + 1)) {
    if (!line.startsWith('- ')) {
      break;
    }
    values.push(line.slice(2).trim());
  }
  return values;
}

async function listTemplateFiles(searchRoot: string, relativeRoot = searchRoot): Promise<string[]> {
  const files: string[] = [];
  await walk(searchRoot, files);
  return files.map((file) => toPosixPath(relative(relativeRoot, file))).sort();
}

async function walk(dir: string, files: string[]): Promise<void> {
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const absolutePath = join(dir, item.name);
    if (item.isDirectory()) {
      await walk(absolutePath, files);
    } else if (item.isFile() && extname(item.name) === '.ejs') {
      files.push(absolutePath);
    }
  }
}

function normalizeTemplatePath(value: string): string {
  return toPosixPath(value).replace(/^\.\//, '');
}

function normalizeReads(value: string[] | undefined): string[] {
  return [...(value ?? [])].sort();
}

function sameArray(left: string[] | undefined, right: string[] | undefined): boolean {
  const sortedLeft = normalizeReads(left);
  const sortedRight = normalizeReads(right);
  return sortedLeft.length === sortedRight.length && sortedLeft.every((item, index) => item === sortedRight[index]);
}

function matchesAny(value: string, patterns: string[]): boolean {
  return patterns.some((pattern) => globToRegExp(pattern).test(value));
}

function globToRegExp(pattern: string): RegExp {
  const normalizedPattern = String(pattern).replaceAll('\\', '/');
  let source = '^';
  for (let index = 0; index < normalizedPattern.length; index += 1) {
    const char = normalizedPattern[index];
    const next = normalizedPattern[index + 1];
    if (char === '*' && next === '*') {
      source += '.*';
      index += 1;
    } else if (char === '*') {
      source += '[^/]*';
    } else {
      source += char.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
    }
  }
  return new RegExp(`${source}$`);
}
