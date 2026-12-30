// 受限 TypeScript Core AST 解析、白名单校验与规范 AST 投影工具。

import ts from 'typescript';
import { createArtifactPlan, type ArtifactPlanItem } from '../artifact/index.js';
import { validateJsonBySchema, type JsonSchemaNode } from '../schema/index.js';

export type RestrictedTsNumberKind = 'int32' | 'uint32' | 'int64' | 'uint64' | 'float32' | 'float64';

export type RestrictedTsTypeModel =
  | { kind: 'string' | 'bool' | 'void' | 'bytes' | 'invalid' }
  | { kind: 'number'; numberKind: RestrictedTsNumberKind }
  | { kind: 'array'; items: RestrictedTsTypeModel }
  | { kind: 'optional'; item: RestrictedTsTypeModel }
  | { kind: 'map'; key: RestrictedTsTypeModel; value: RestrictedTsTypeModel }
  | { kind: 'struct'; fields: RestrictedTsFieldModel[] }
  | { kind: 'ref'; name: string }
  | { kind: 'unsupported'; syntaxKind: string };

export interface RestrictedTsFieldModel {
  name: string;
  optional: boolean;
  type: RestrictedTsTypeModel;
}

export type RestrictedTsDeclarationProjection =
  | { kind: 'interface'; name: string; exported: boolean; effects: string[]; fields: RestrictedTsFieldModel[] }
  | { kind: 'typeAlias'; name: string; exported: boolean; effects: string[]; type: RestrictedTsTypeModel }
  | {
      kind: 'function';
      name: string;
      exported: boolean;
      effects: string[];
      parameters: RestrictedTsFieldModel[];
      returnType: RestrictedTsTypeModel;
    };

export interface RestrictedTsCanonicalAstProjection {
  schemaVersion: typeof restrictedTsCanonicalAstSchemaVersion;
  source: { fileName: string };
  declarations: RestrictedTsDeclarationProjection[];
  facts: {
    types: Array<{ name: string; kind: 'interface' | 'typeAlias' | 'function'; exported: boolean }>;
    effects: Array<{ owner: string; effects: string[] }>;
  };
}

export interface ParseRestrictedTsSourceOptions {
  sourceText?: string;
  fileName?: string;
}

export interface ParseRestrictedTsSourceResult {
  ok: boolean;
  sourceFile: ts.SourceFile;
  diagnostics: string[];
}

export interface CreateRestrictedTsCanonicalAstProjectionOptions {
  sourceFile?: ts.SourceFile;
  sourceText?: string;
  fileName?: string;
}

export interface CreateRestrictedTsCanonicalAstProjectionResult {
  ok: boolean;
  projection: RestrictedTsCanonicalAstProjection;
  diagnostics: string[];
}

export interface ValidateRestrictedTsAstOptions {
  sourceFile: ts.SourceFile;
  allowedSyntaxKinds?: readonly (string | number)[];
}

export interface NormalizeRestrictedTsTypeOptions {
  numberAliases?: Record<string, RestrictedTsNumberKind>;
  bytesTypeName?: string;
}

export interface CreateRestrictedTsSchemaArtifactOptions {
  outDir: string;
  relativeOutputPath?: string;
  path?: string;
  schema?: Record<string, unknown>;
}

const defaultNumberAliases: Readonly<Record<string, RestrictedTsNumberKind>> = Object.freeze({
  int32: 'int32',
  uint32: 'uint32',
  int64: 'int64',
  uint64: 'uint64',
  float32: 'float32',
  float64: 'float64',
});

export const defaultRestrictedTsAllowedSyntaxKinds: readonly string[] = Object.freeze([
  'SourceFile',
  'EndOfFileToken',
]);

export const restrictedTsCanonicalAstSchemaVersion = 'restricted-ts-canonical-ast-v1' as const;

export function parseRestrictedTsSource(options: ParseRestrictedTsSourceOptions): ParseRestrictedTsSourceResult {
  // @aiep ofsl-restricted-ts-core-reuse-plan#feature/restricted-ts-core
  const sourceText = stripUtf8Bom(String(options.sourceText ?? ''));
  const fileName = String(options.fileName ?? 'restricted.ts');
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const parseDiagnostics = (sourceFile as ts.SourceFile & { parseDiagnostics?: ts.DiagnosticWithLocation[] }).parseDiagnostics ?? [];
  const diagnostics = parseDiagnostics.map((diagnostic) => formatDiagnostic(sourceFile, diagnostic));
  return {
    ok: diagnostics.length === 0,
    sourceFile,
    diagnostics,
  };
}

export function createRestrictedTsCanonicalAstProjection(
  options: CreateRestrictedTsCanonicalAstProjectionOptions,
): CreateRestrictedTsCanonicalAstProjectionResult {
  // @aiep ofsl-tooling-reusable-ts-native-tooling-plan#feature/reusable-ts-fact-tooling
  const parsed: ParseRestrictedTsSourceResult = options.sourceFile
    ? { ok: true, sourceFile: options.sourceFile, diagnostics: [] }
    : parseRestrictedTsSource(options);
  if (!parsed.sourceFile || !ts.isSourceFile(parsed.sourceFile)) {
    throw new Error('restricted-ts canonical AST projection requires a TypeScript SourceFile or sourceText');
  }
  const diagnostics = [...parsed.diagnostics];
  const projection: RestrictedTsCanonicalAstProjection = {
    schemaVersion: restrictedTsCanonicalAstSchemaVersion,
    source: { fileName: parsed.sourceFile.fileName },
    declarations: [],
    facts: {
      types: [],
      effects: [],
    },
  };

  if (!parsed.ok) {
    return { ok: false, projection, diagnostics };
  }

  for (const statement of parsed.sourceFile.statements) {
    const declaration = projectRestrictedTsDeclaration(statement, parsed.sourceFile, diagnostics);
    if (!declaration) {
      continue;
    }
    projection.declarations.push(declaration);
    projection.facts.types.push({
      name: declaration.name,
      kind: declaration.kind,
      exported: declaration.exported,
    });
    if (declaration.effects.length > 0) {
      projection.facts.effects.push({
        owner: declaration.name,
        effects: declaration.effects,
      });
    }
  }

  const schemaResult = validateRestrictedTsCanonicalAstProjection(projection);
  diagnostics.push(...schemaResult.errors);
  return {
    ok: diagnostics.length === 0,
    projection,
    diagnostics,
  };
}

export function createRestrictedTsCanonicalAstSchema(): JsonSchemaNode {
  // @aiep ofsl-tooling-reusable-ts-native-tooling-plan#feature/reusable-ts-fact-tooling
  return {
    type: 'object',
    required: ['schemaVersion', 'source', 'declarations', 'facts'],
    additionalProperties: false,
    properties: {
      schemaVersion: { const: restrictedTsCanonicalAstSchemaVersion },
      source: {
        type: 'object',
        required: ['fileName'],
        additionalProperties: false,
        properties: {
          fileName: { type: 'string', minLength: 1 },
        },
      },
      declarations: {
        type: 'array',
        items: { $ref: '#/$defs/declaration' },
      },
      facts: {
        type: 'object',
        required: ['types', 'effects'],
        additionalProperties: false,
        properties: {
          types: {
            type: 'array',
            items: { $ref: '#/$defs/typeFact' },
          },
          effects: {
            type: 'array',
            items: { $ref: '#/$defs/effectFact' },
          },
        },
      },
    },
    $defs: {
      declaration: {
        oneOf: [
          { $ref: '#/$defs/interfaceDeclaration' },
          { $ref: '#/$defs/typeAliasDeclaration' },
          { $ref: '#/$defs/functionDeclaration' },
        ],
      },
      declarationBase: {
        type: 'object',
        required: ['kind', 'name', 'exported', 'effects'],
        properties: {
          kind: { enum: ['interface', 'typeAlias', 'function'] },
          name: { type: 'string', minLength: 1 },
          exported: { type: 'boolean' },
          effects: {
            type: 'array',
            items: { type: 'string', minLength: 1 },
          },
        },
      },
      interfaceDeclaration: {
        type: 'object',
        required: ['kind', 'name', 'exported', 'effects', 'fields'],
        additionalProperties: false,
        properties: {
          kind: { const: 'interface' },
          name: { type: 'string', minLength: 1 },
          exported: { type: 'boolean' },
          effects: { type: 'array', items: { type: 'string', minLength: 1 } },
          fields: { type: 'array', items: { $ref: '#/$defs/field' } },
        },
      },
      typeAliasDeclaration: {
        type: 'object',
        required: ['kind', 'name', 'exported', 'effects', 'type'],
        additionalProperties: false,
        properties: {
          kind: { const: 'typeAlias' },
          name: { type: 'string', minLength: 1 },
          exported: { type: 'boolean' },
          effects: { type: 'array', items: { type: 'string', minLength: 1 } },
          type: { $ref: '#/$defs/typeModel' },
        },
      },
      functionDeclaration: {
        type: 'object',
        required: ['kind', 'name', 'exported', 'effects', 'parameters', 'returnType'],
        additionalProperties: false,
        properties: {
          kind: { const: 'function' },
          name: { type: 'string', minLength: 1 },
          exported: { type: 'boolean' },
          effects: { type: 'array', items: { type: 'string', minLength: 1 } },
          parameters: { type: 'array', items: { $ref: '#/$defs/field' } },
          returnType: { $ref: '#/$defs/typeModel' },
        },
      },
      field: {
        type: 'object',
        required: ['name', 'optional', 'type'],
        additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 1 },
          optional: { type: 'boolean' },
          type: { $ref: '#/$defs/typeModel' },
        },
      },
      typeFact: {
        type: 'object',
        required: ['name', 'kind', 'exported'],
        additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 1 },
          kind: { enum: ['interface', 'typeAlias', 'function'] },
          exported: { type: 'boolean' },
        },
      },
      effectFact: {
        type: 'object',
        required: ['owner', 'effects'],
        additionalProperties: false,
        properties: {
          owner: { type: 'string', minLength: 1 },
          effects: { type: 'array', items: { type: 'string', minLength: 1 } },
        },
      },
      typeModel: {
        oneOf: [
          {
            type: 'object',
            required: ['kind'],
            additionalProperties: false,
            properties: { kind: { enum: ['string', 'bool', 'void', 'bytes', 'invalid'] } },
          },
          {
            type: 'object',
            required: ['kind', 'numberKind'],
            additionalProperties: false,
            properties: {
              kind: { const: 'number' },
              numberKind: { enum: ['int32', 'uint32', 'int64', 'uint64', 'float32', 'float64'] },
            },
          },
          {
            type: 'object',
            required: ['kind', 'items'],
            additionalProperties: false,
            properties: {
              kind: { const: 'array' },
              items: { $ref: '#/$defs/typeModel' },
            },
          },
          {
            type: 'object',
            required: ['kind', 'item'],
            additionalProperties: false,
            properties: {
              kind: { const: 'optional' },
              item: { $ref: '#/$defs/typeModel' },
            },
          },
          {
            type: 'object',
            required: ['kind', 'key', 'value'],
            additionalProperties: false,
            properties: {
              kind: { const: 'map' },
              key: { $ref: '#/$defs/typeModel' },
              value: { $ref: '#/$defs/typeModel' },
            },
          },
          {
            type: 'object',
            required: ['kind', 'fields'],
            additionalProperties: false,
            properties: {
              kind: { const: 'struct' },
              fields: { type: 'array', items: { $ref: '#/$defs/field' } },
            },
          },
          {
            type: 'object',
            required: ['kind', 'name'],
            additionalProperties: false,
            properties: {
              kind: { const: 'ref' },
              name: { type: 'string', minLength: 1 },
            },
          },
          {
            type: 'object',
            required: ['kind', 'syntaxKind'],
            additionalProperties: false,
            properties: {
              kind: { const: 'unsupported' },
              syntaxKind: { type: 'string', minLength: 1 },
            },
          },
        ],
      },
    },
  };
}

export function validateRestrictedTsCanonicalAstProjection(
  projection: unknown,
): { ok: boolean; errors: string[] } {
  // @aiep ofsl-tooling-reusable-ts-native-tooling-plan#feature/reusable-ts-fact-tooling
  const schemaResult = validateJsonBySchema({
    schema: createRestrictedTsCanonicalAstSchema(),
    data: projection,
    label: 'restricted-ts canonical ast',
  });
  const leakageErrors: string[] = [];
  collectSemanticLeakage(projection, '$', leakageErrors);
  return {
    ok: schemaResult.ok && leakageErrors.length === 0,
    errors: [...schemaResult.errors, ...leakageErrors],
  };
}

export function serializeRestrictedTsCanonicalAstProjection(projection: unknown): string {
  // @aiep ofsl-tooling-reusable-ts-native-tooling-plan#feature/reusable-ts-fact-tooling
  const result = validateRestrictedTsCanonicalAstProjection(projection);
  if (!result.ok) {
    throw new Error(`restricted-ts canonical ast validation failed\n${result.errors.join('\n')}`);
  }
  return `${stableStringify(projection)}\n`;
}

export function parseRestrictedTsTags(
  text: string,
  options: { tagPrefix?: string | null } = {},
): Map<string, string[]> {
  // @aiep ofsl-restricted-ts-core-reuse-plan#feature/restricted-ts-core
  const tagPrefix = options.tagPrefix == null ? null : String(options.tagPrefix);
  const tags = new Map<string, string[]>();
  for (const match of String(text).matchAll(/@([A-Za-z0-9_.]+)\s+([^\r\n*]+)/g)) {
    const key = match[1];
    if (tagPrefix && !key.startsWith(tagPrefix)) {
      continue;
    }
    const values = tags.get(key) ?? [];
    values.push(match[2].trim());
    tags.set(key, values);
  }
  return tags;
}

export function validateRestrictedTsAst(
  options: ValidateRestrictedTsAstOptions,
): { ok: boolean; failures: string[] } {
  // @aiep ofsl-restricted-ts-core-reuse-plan#feature/restricted-ts-core
  const sourceFile = options.sourceFile;
  if (!sourceFile || !ts.isSourceFile(sourceFile)) {
    throw new Error('restricted-ts AST validation requires a TypeScript SourceFile');
  }
  const allowed = createSyntaxKindSet(options.allowedSyntaxKinds ?? defaultRestrictedTsAllowedSyntaxKinds);
  const failures: string[] = [];
  visitSyntaxNode(sourceFile, allowed, failures, sourceFile);
  return {
    ok: failures.length === 0,
    failures,
  };
}

export function normalizeRestrictedTsType(
  typeNode: ts.TypeNode | undefined,
  options: NormalizeRestrictedTsTypeOptions = {},
): { ok: boolean; model: RestrictedTsTypeModel; errors: string[] } {
  // @aiep ofsl-restricted-ts-core-reuse-plan#feature/restricted-ts-core
  const errors: string[] = [];
  const model = normalizeTypeNode(typeNode, {
    numberAliases: { ...defaultNumberAliases, ...(options.numberAliases ?? {}) },
    bytesTypeName: options.bytesTypeName ?? 'Uint8Array',
  }, errors);
  return {
    ok: errors.length === 0,
    model,
    errors,
  };
}

export function createRestrictedTsSchemaArtifact(
  options: CreateRestrictedTsSchemaArtifactOptions,
): ArtifactPlanItem {
  // @aiep ofsl-restricted-ts-core-reuse-plan#feature/restricted-ts-core
  const schema = options.schema ?? {};
  const text = `${JSON.stringify(schema, null, 2)}\n`;
  return createArtifactPlan({
    outDir: options.outDir,
    artifacts: [{
      relativeOutputPath: options.relativeOutputPath ?? options.path ?? 'restricted-ts.schema.json',
      text,
    }],
  })[0];
}

function projectRestrictedTsDeclaration(
  statement: ts.Statement,
  sourceFile: ts.SourceFile,
  diagnostics: string[],
): RestrictedTsDeclarationProjection | null {
  if (ts.isInterfaceDeclaration(statement)) {
    return projectInterfaceDeclaration(statement, sourceFile, diagnostics);
  }
  if (ts.isTypeAliasDeclaration(statement)) {
    return projectTypeAliasDeclaration(statement, sourceFile, diagnostics);
  }
  if (ts.isFunctionDeclaration(statement)) {
    return projectFunctionDeclaration(statement, sourceFile, diagnostics);
  }
  diagnostics.push(`unsupported restricted TS declaration syntax: ${syntaxKindName(statement.kind)}`);
  return null;
}

function projectInterfaceDeclaration(
  statement: ts.InterfaceDeclaration,
  sourceFile: ts.SourceFile,
  diagnostics: string[],
): RestrictedTsDeclarationProjection {
  return {
    kind: 'interface',
    name: statement.name.text,
    exported: hasExportModifier(statement),
    effects: collectCoreEffects(statement, sourceFile),
    fields: statement.members.map((member) => projectField(member, sourceFile, diagnostics)),
  };
}

function projectTypeAliasDeclaration(
  statement: ts.TypeAliasDeclaration,
  sourceFile: ts.SourceFile,
  diagnostics: string[],
): RestrictedTsDeclarationProjection {
  return {
    kind: 'typeAlias',
    name: statement.name.text,
    exported: hasExportModifier(statement),
    effects: collectCoreEffects(statement, sourceFile),
    type: normalizeTypeForProjection(statement.type, diagnostics),
  };
}

function projectFunctionDeclaration(
  statement: ts.FunctionDeclaration,
  sourceFile: ts.SourceFile,
  diagnostics: string[],
): RestrictedTsDeclarationProjection {
  if (!statement.name) {
    diagnostics.push('restricted TS function declaration requires a name');
  }
  return {
    kind: 'function',
    name: statement.name?.text ?? '<anonymous>',
    exported: hasExportModifier(statement),
    effects: collectCoreEffects(statement, sourceFile),
    parameters: statement.parameters.map((parameter) => projectParameter(parameter, diagnostics)),
    returnType: normalizeTypeForProjection(statement.type ?? syntheticVoidTypeNode(), diagnostics),
  };
}

function projectField(
  member: ts.TypeElement,
  sourceFile: ts.SourceFile,
  diagnostics: string[],
): RestrictedTsFieldModel {
  if (!ts.isPropertySignature(member)) {
    diagnostics.push(`unsupported restricted TS interface member syntax: ${syntaxKindName(member.kind)}`);
    return { name: member.getText(sourceFile), optional: false, type: { kind: 'unsupported', syntaxKind: syntaxKindName(member.kind) } };
  }
  return {
    name: member.name.getText(sourceFile),
    optional: member.questionToken !== undefined,
    type: normalizeTypeForProjection(member.type, diagnostics),
  };
}

function projectParameter(parameter: ts.ParameterDeclaration, diagnostics: string[]): RestrictedTsFieldModel {
  return {
    name: parameter.name.getText(),
    optional: parameter.questionToken !== undefined,
    type: normalizeTypeForProjection(parameter.type, diagnostics),
  };
}

function normalizeTypeForProjection(
  typeNode: ts.TypeNode | undefined,
  diagnostics: string[],
): RestrictedTsTypeModel {
  const result = normalizeRestrictedTsType(typeNode);
  diagnostics.push(...result.errors);
  return result.model;
}

function collectCoreEffects(node: ts.Node, sourceFile: ts.SourceFile): string[] {
  const leadingText = sourceFile.text.slice(node.getFullStart(), node.getStart(sourceFile));
  const tags = parseRestrictedTsTags(leadingText, { tagPrefix: 'core.' });
  return uniqueSorted(tags.get('core.effect') ?? []);
}

function hasExportModifier(node: ts.HasModifiers): boolean {
  return (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
}

function syntheticVoidTypeNode(): ts.TypeNode {
  return ts.factory.createKeywordTypeNode(ts.SyntaxKind.VoidKeyword);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function collectSemanticLeakage(value: unknown, path: string, errors: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectSemanticLeakage(item, `${path}[${index}]`, errors));
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const normalized = normalizeFieldName(key);
    if (forbiddenSemanticFieldNames.has(normalized)) {
      errors.push(`${path}.${key}: semantic leakage field is not allowed`);
    }
    collectSemanticLeakage(child, `${path}.${key}`, errors);
  }
}

function normalizeFieldName(value: string): string {
  return String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.map(String))].sort();
}

const forbiddenSemanticFieldNames = new Set([
  'nativeprofile',
  'nativeprofilepolicy',
  'action',
  'actions',
  'state',
  'states',
  'businessir',
  'semanticlowering',
  'lowering',
  'abi',
  'cabi',
  'memory',
  'memorysemantics',
  'runtime',
  'runtimehelper',
  'ofslcompilerast',
  'ofslcompilerir',
  'compilerast',
  'compilerir',
  'nodeapi',
  'browserapi',
]);

interface NormalizedTypeContext {
  numberAliases: Record<string, RestrictedTsNumberKind>;
  bytesTypeName: string;
}

function normalizeTypeNode(
  typeNode: ts.TypeNode | undefined,
  options: NormalizedTypeContext,
  errors: string[],
): RestrictedTsTypeModel {
  if (!typeNode) {
    errors.push('type node is required');
    return { kind: 'invalid' };
  }
  if (typeNode.kind === ts.SyntaxKind.StringKeyword) {
    return { kind: 'string' };
  }
  if (typeNode.kind === ts.SyntaxKind.BooleanKeyword) {
    return { kind: 'bool' };
  }
  if (typeNode.kind === ts.SyntaxKind.VoidKeyword) {
    return { kind: 'void' };
  }
  if (ts.isArrayTypeNode(typeNode)) {
    return { kind: 'array', items: normalizeTypeNode(typeNode.elementType, options, errors) };
  }
  if (ts.isUnionTypeNode(typeNode)) {
    return normalizeUnionType(typeNode, options, errors);
  }
  if (ts.isTypeReferenceNode(typeNode)) {
    return normalizeTypeReference(typeNode, options, errors);
  }
  if (ts.isTypeLiteralNode(typeNode)) {
    return {
      kind: 'struct',
      fields: typeNode.members
        .filter(ts.isPropertySignature)
        .map((member) => ({
          name: member.name.getText(),
          type: normalizeTypeNode(member.type, options, errors),
          optional: member.questionToken !== undefined,
        })),
    };
  }
  const syntaxKind = syntaxKindName(typeNode.kind);
  errors.push(`unsupported restricted TS type syntax: ${syntaxKind}`);
  return { kind: 'unsupported', syntaxKind };
}

function normalizeTypeReference(
  typeNode: ts.TypeReferenceNode,
  options: NormalizedTypeContext,
  errors: string[],
): RestrictedTsTypeModel {
  const name = typeNode.typeName.getText();
  if (name === options.bytesTypeName) {
    return { kind: 'bytes' };
  }
  if (Object.hasOwn(options.numberAliases, name)) {
    return { kind: 'number', numberKind: options.numberAliases[name] };
  }
  if (name === 'Record') {
    if (typeNode.typeArguments?.length !== 2) {
      errors.push('Record type requires exactly two type arguments');
      return { kind: 'unsupported', syntaxKind: 'Record' };
    }
    const [keyType, valueType] = typeNode.typeArguments;
    const key = normalizeTypeNode(keyType, options, errors);
    if (key.kind !== 'string') {
      errors.push('Record key type must be string');
    }
    return {
      kind: 'map',
      key,
      value: normalizeTypeNode(valueType, options, errors),
    };
  }
  return { kind: 'ref', name };
}

function normalizeUnionType(
  typeNode: ts.UnionTypeNode,
  options: NormalizedTypeContext,
  errors: string[],
): RestrictedTsTypeModel {
  const nonNullTypes = typeNode.types.filter((item) => !isNullTypeNode(item));
  if (typeNode.types.length === 2 && nonNullTypes.length === 1) {
    return { kind: 'optional', item: normalizeTypeNode(nonNullTypes[0], options, errors) };
  }
  errors.push('only T | null optional unions are supported');
  return { kind: 'unsupported', syntaxKind: 'UnionType' };
}

function isNullTypeNode(typeNode: ts.TypeNode): boolean {
  return typeNode.kind === ts.SyntaxKind.NullKeyword
    || (ts.isLiteralTypeNode(typeNode) && typeNode.literal.kind === ts.SyntaxKind.NullKeyword);
}

function visitSyntaxNode(
  node: ts.Node,
  allowed: Set<number>,
  failures: string[],
  sourceFile: ts.SourceFile,
): void {
  if (!allowed.has(node.kind)) {
    const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    failures.push(`${sourceFile.fileName}:${position.line + 1}:${position.character + 1}: ${syntaxKindName(node.kind)} is not allowed`);
  }
  ts.forEachChild(node, (child) => visitSyntaxNode(child, allowed, failures, sourceFile));
}

function createSyntaxKindSet(values: readonly (string | number)[]): Set<number> {
  return new Set(values.map((value) => {
    if (typeof value === 'number') {
      return value;
    }
    const kind = (ts.SyntaxKind as unknown as Record<string, unknown>)[value];
    if (typeof kind !== 'number') {
      throw new Error(`unknown TypeScript SyntaxKind: ${value}`);
    }
    return kind;
  }));
}

function formatDiagnostic(sourceFile: ts.SourceFile, diagnostic: ts.DiagnosticWithLocation): string {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
  if (diagnostic.start === undefined) {
    return message;
  }
  const position = sourceFile.getLineAndCharacterOfPosition(diagnostic.start);
  return `${sourceFile.fileName}:${position.line + 1}:${position.character + 1}: ${message}`;
}

function stripUtf8Bom(value: string): string {
  return value.charCodeAt(0) === 0xfeff ? value.slice(1) : value;
}

function syntaxKindName(kind: ts.SyntaxKind): string {
  const explicit = explicitSyntaxKindNames.get(kind);
  if (explicit) {
    return explicit;
  }
  return syntaxKindNames.get(kind) ?? `SyntaxKind(${kind})`;
}

const explicitSyntaxKindNames = new Map<number, string>([
  [ts.SyntaxKind.VariableStatement, 'VariableStatement'],
]);

const syntaxKindNames = new Map<number, string>();
for (const [name, value] of Object.entries(ts.SyntaxKind)) {
  if (typeof value !== 'number' || name.startsWith('First') || name.startsWith('Last')) {
    continue;
  }
  if (!syntaxKindNames.has(value)) {
    syntaxKindNames.set(value, name);
  }
}
