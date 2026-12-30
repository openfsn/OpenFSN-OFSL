import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRestrictedTsCanonicalAstProjection,
  createRestrictedTsCanonicalAstSchema,
  createRestrictedTsSchemaArtifact,
  restrictedTsCanonicalAstSchemaVersion,
  serializeRestrictedTsCanonicalAstProjection,
  parseRestrictedTsSource,
  parseRestrictedTsTags,
  validateJsonBySchema,
  validateRestrictedTsCanonicalAstProjection,
  validateRestrictedTsAst,
  normalizeRestrictedTsType,
} from '../dist/index.js';

let tempCounter = 0;

test('Restricted TS Core 解析 TS 并按默认拒绝 AST allowlist 拦截运行时语句', () => {
  // @aiep ofsl-restricted-ts-core-reuse-plan#feature/restricted-ts-core
  const parsed = parseRestrictedTsSource({
    fileName: 'sample.rts.ts',
    sourceText: 'export interface Payload { name: string; }',
  });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.diagnostics.length, 0);

  const allowed = validateRestrictedTsAst({
    sourceFile: parsed.sourceFile,
    allowedSyntaxKinds: [
      'SourceFile',
      'InterfaceDeclaration',
      'ExportKeyword',
      'Identifier',
      'PropertySignature',
      'StringKeyword',
      'EndOfFileToken',
    ],
  });
  assert.equal(allowed.ok, true);

  const denied = validateRestrictedTsAst({
    sourceFile: parseRestrictedTsSource({
      fileName: 'bad.rts.ts',
      sourceText: 'const value = 1;',
    }).sourceFile,
    allowedSyntaxKinds: ['SourceFile', 'Identifier', 'EndOfFileToken'],
  });
  assert.equal(denied.ok, false);
  assert.match(denied.failures.join('\n'), /VariableStatement/);
});

test('Restricted TS Core tag 解析保持领域中立并支持前缀过滤', () => {
  // @aiep ofsl-restricted-ts-core-reuse-plan#feature/restricted-ts-core
  const tags = parseRestrictedTsTags(`
    /**
     * @core.effect io.read
     * @core.effect io.write
     * @ofsl.requires crypto.hash
     */
  `, { tagPrefix: 'core.' });
  assert.deepEqual(tags.get('core.effect'), ['io.read', 'io.write']);
  assert.equal(tags.has('ofsl.requires'), false);
});

test('Restricted TS Core 类型模型保持领域中立闭集', () => {
  // @aiep ofsl-restricted-ts-core-reuse-plan#feature/restricted-ts-core
  const parsed = parseRestrictedTsSource({
    fileName: 'types.rts.ts',
    sourceText: `
      export type Count = int32;
      export type Data = Uint8Array;
      export type Names = string[];
      export type Tags = Record<string, string>;
      export type MaybeName = string | null;
    `,
  });
  const aliases = new Map(parsed.sourceFile.statements.map((statement) => [statement.name.text, statement.type]));

  assert.deepEqual(normalizeRestrictedTsType(aliases.get('Count')).model, { kind: 'number', numberKind: 'int32' });
  assert.deepEqual(normalizeRestrictedTsType(aliases.get('Data')).model, { kind: 'bytes' });
  assert.deepEqual(normalizeRestrictedTsType(aliases.get('Names')).model, {
    kind: 'array',
    items: { kind: 'string' },
  });
  assert.deepEqual(normalizeRestrictedTsType(aliases.get('Tags')).model, {
    kind: 'map',
    key: { kind: 'string' },
    value: { kind: 'string' },
  });
  assert.deepEqual(normalizeRestrictedTsType(aliases.get('MaybeName')).model, {
    kind: 'optional',
    item: { kind: 'string' },
  });
});

test('Restricted TS Core schema artifact helper 只生成安全 artifact plan', () => {
  // @aiep ofsl-restricted-ts-core-reuse-plan#feature/restricted-ts-core
  const outDir = makeTempDir('schema-artifact');
  const artifact = createRestrictedTsSchemaArtifact({
    outDir,
    relativeOutputPath: 'schema/restricted-ts.schema.json',
    schema: {
      type: 'object',
      required: ['kind'],
      properties: { kind: { const: 'demo' } },
      additionalProperties: false,
    },
  });
  assert.equal(artifact.relativeOutputPath, 'schema/restricted-ts.schema.json');
  assert.equal(artifact.outputPath, join(outDir, 'schema', 'restricted-ts.schema.json'));
  assert.match(artifact.text, /"kind"/);
  assert.throws(
    () => createRestrictedTsSchemaArtifact({
      outDir,
      relativeOutputPath: '../escape.schema.json',
      schema: { type: 'object' },
    }),
    /escapes root/,
  );
});

test('Restricted TS Core canonical AST projection 输出版本化类型与效应事实', () => {
  // @aiep ofsl-tooling-reusable-ts-native-tooling-plan#feature/reusable-ts-fact-tooling
  const result = createRestrictedTsCanonicalAstProjection({
    fileName: 'facts.rts.ts',
    sourceText: `
      /**
       * @core.effect io.read
       */
      export interface Payload {
        name: string;
        count?: int32;
      }
      export type MaybeName = string | null;
    `,
  });

  assert.equal(result.ok, true);
  assert.equal(result.projection.schemaVersion, restrictedTsCanonicalAstSchemaVersion);
  assert.deepEqual(result.projection.source, { fileName: 'facts.rts.ts' });
  assert.deepEqual(result.projection.declarations, [
    {
      kind: 'interface',
      name: 'Payload',
      exported: true,
      effects: ['io.read'],
      fields: [
        { name: 'name', optional: false, type: { kind: 'string' } },
        { name: 'count', optional: true, type: { kind: 'number', numberKind: 'int32' } },
      ],
    },
    {
      kind: 'typeAlias',
      name: 'MaybeName',
      exported: true,
      effects: [],
      type: { kind: 'optional', item: { kind: 'string' } },
    },
  ]);
  assert.deepEqual(result.projection.facts.effects, [{ owner: 'Payload', effects: ['io.read'] }]);
});

test('Restricted TS Core canonical AST schema 和确定性序列化保持显式 allowlist', () => {
  // @aiep ofsl-tooling-reusable-ts-native-tooling-plan#feature/reusable-ts-fact-tooling
  const { projection } = createRestrictedTsCanonicalAstProjection({
    fileName: 'schema.rts.ts',
    sourceText: 'export type Count = int32;',
  });
  const schema = createRestrictedTsCanonicalAstSchema();
  const schemaResult = validateJsonBySchema({ schema, data: projection, label: 'restricted-ts canonical ast' });
  assert.equal(schemaResult.ok, true, schemaResult.errors.join('\n'));

  const serializedA = serializeRestrictedTsCanonicalAstProjection({
    facts: projection.facts,
    declarations: projection.declarations,
    source: projection.source,
    schemaVersion: projection.schemaVersion,
  });
  const serializedB = serializeRestrictedTsCanonicalAstProjection(projection);
  assert.equal(serializedA, serializedB);
  assert.equal(serializedB.endsWith('\n'), true);
  assert.match(serializedB, /"schemaVersion":"restricted-ts-canonical-ast-v1"/);
});

test('Restricted TS Core semantic leakage negative fixtures fail-fast', () => {
  // @aiep ofsl-tooling-reusable-ts-native-tooling-plan#feature/reusable-ts-fact-tooling
  const { projection } = createRestrictedTsCanonicalAstProjection({
    fileName: 'leak.rts.ts',
    sourceText: 'export type Name = string;',
  });
  const leaks = [
    ['NativeProfile policy', { nativeProfilePolicy: { mode: 'native' } }],
    ['action/state', { action: 'save', state: { count: 1 } }],
    ['Business IR', { businessIR: { nodes: [] } }],
    ['semantic lowering', { semanticLowering: { target: 'cpp' } }],
    ['ABI memory semantics', { abi: { symbol: 'ofsc_x' }, memorySemantics: 'borrowed' }],
    ['runtime helper', { runtimeHelper: { name: 'ofsc_runtime' } }],
    ['OFSL Compiler AST/IR metadata', { ofslCompilerAst: {}, ofslCompilerIR: {} }],
  ];

  for (const [name, leak] of leaks) {
    const result = validateRestrictedTsCanonicalAstProjection({ ...projection, ...leak });
    assert.equal(result.ok, false, name);
    assert.match(result.errors.join('\n'), /semantic leakage|additional property/);
  }
});

function makeTempDir(name) {
  tempCounter += 1;
  return join(tmpdir(), `openfsn-codegen-kit-${name}-${process.pid}-${Date.now()}-${tempCounter}`);
}
