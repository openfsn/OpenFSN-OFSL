// 复合类型 public TS/WASM SDK runtime lane：从单一 DSL fixture 经 Compiler/Generator 到 generated SDK 方法调用。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { test } from 'node:test';
import ts from 'typescript';

import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { canonicalizeTextEol } from '../../scripts/compiler/lib/canonicalize-text-eol.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const fixturePath = resolve(repoRoot, 'tests/fixtures/composite/composite.ofsl.ts');
const virtualSourcePath = 'ofsl/dsl/modules/composite/composite.ofsl.ts';
const encoder = new TextEncoder();

test('单一 DSL fixture 生成的 TS/WASM SDK 可用 canonical JSON 调用复合 public 方法', async () => {
  const failures = [];
  const idl = compileFixtureToIdl(failures);
  const emitContext = buildEmitContext(
    {
      idl,
      requestedModuleName: 'composite',
      sdkSurface: 'Composite',
      sdkTargetIds: ['ts'],
      deliveryProfile: 'test_fixture',
    },
    failures,
  );
  assert.deepEqual(failures, []);

  const source = renderTemplate('generator/templates/ts_sdk/sdk.ejs', emitContext, failures);
  assert.deepEqual(failures, []);
  assert.match(source, /export interface Profile/);
  assert.match(source, /async projectProfile\(profile: Profile, tags: Array<string>, note: string \| null\): Promise<Profile>/);

  const { Composite } = await importGeneratedSdk(source);
  const calls = [];
  const fakeWasm = {
    async callBytesVector(functionName, handle, inputs) {
      calls.push({ functionName, handle, inputs });
      assert.equal(functionName, 'ofsn_composite_project_profile_with_auth');
      assert.equal(handle, 7001);
      assert.deepEqual(inputs.map(bytesToText), [
        '{"blob":"AAH/","labels":{"a":["first",null],"é":["utf8"]},"name":"alice","note":null,"ratio":1.25,"scores":{"max":"9223372036854775807","min":"-2"},"tags":["blue","green"]}',
        '["zeta","alpha"]',
        'null',
      ]);
      return encoder.encode(
        '{"blob":"AQID","labels":{"b":["done"]},"name":"bob","note":"ok","ratio":0,"scores":{"total":"3"},"tags":["roundtrip"]}',
      );
    },
    async callBytesVectorWithAuth(functionName, handle, auth, inputs) {
      assert.equal(auth, null);
      return this.callBytesVector(functionName, handle, inputs);
    },
    async callOptionalBytesVector(functionName, handle, inputs) {
      calls.push({ functionName, handle, inputs });
      assert.equal(functionName, 'ofsn_composite_maybe_profile_with_auth');
      assert.equal(handle, 7001);
      assert.equal(bytesToText(inputs[0]), '{"blob":"AAH/","labels":{"a":["first",null],"é":["utf8"]},"name":"alice","note":null,"ratio":1.25,"scores":{"max":"9223372036854775807","min":"-2"},"tags":["blue","green"]}');
      return null;
    },
    async callOptionalBytesVectorWithAuth(functionName, handle, auth, inputs) {
      assert.equal(auth, null);
      return this.callOptionalBytesVector(functionName, handle, inputs);
    },
  };

  const sdk = new Composite(fakeWasm, 7001);
  const profile = {
    name: 'alice',
    blob: new Uint8Array([0, 1, 255]),
    scores: { max: 9223372036854775807n, min: -2n },
    tags: ['blue', 'green'],
    note: null,
    labels: { 'é': ['utf8'], a: ['first', null] },
    ratio: 1.25,
  };

  const projected = await sdk.projectProfile(profile, ['zeta', 'alpha'], null);
  assert.equal(Object.getPrototypeOf(projected.scores), null);
  assert.equal(Object.getPrototypeOf(projected.labels), null);
  assert.deepEqual({
    ...projected,
    scores: { ...projected.scores },
    labels: { ...projected.labels },
  }, {
    name: 'bob',
    blob: new Uint8Array([1, 2, 3]),
    scores: { total: 3n },
    tags: ['roundtrip'],
    note: 'ok',
    labels: { b: ['done'] },
    ratio: 0,
  });

  assert.equal(await sdk.maybeProfile(profile), null);
  assert.deepEqual(calls.map((call) => call.functionName), [
    'ofsn_composite_project_profile_with_auth',
    'ofsn_composite_maybe_profile_with_auth',
  ]);
});

function compileFixtureToIdl(failures) {
  const source = canonicalizeTextEol(readFileSync(fixturePath, 'utf8'));
  const parsedSource = parseSource(source, virtualSourcePath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);
  const resolvedSemantic = resolveTypes(semanticModel, failures);
  const dslHash = createHash('sha256').update(source).digest('hex');
  const ir = canonicalizeIr({
    ...emitIr({
      ...resolvedSemantic,
      _provenance: {
        _source: virtualSourcePath,
        _dslHash: dslHash,
      },
    }),
  });
  verifyIr(ir, resolvedSemantic, failures);
  return emitIdl(ir, failures);
}

async function importGeneratedSdk(source) {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'composite-sdk-runtime'], 'ofsl-composite-sdk');
  try {
    writeFileSync(resolve(tempDir, 'package.json'), '{"type":"module"}\n', 'utf8');
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ES2022,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
    const modulePath = resolve(tempDir, 'Composite.mjs');
    writeFileSync(modulePath, transpiled, 'utf8');
    return await import(pathToFileURL(modulePath).href);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
}

function bytesToText(bytes) {
  return new TextDecoder().decode(bytes);
}
