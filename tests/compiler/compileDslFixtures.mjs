// compileDsl 测试共享夹具与内存编译辅助函数。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { canonicalizeTextEol } from '../../scripts/compiler/lib/canonicalize-text-eol.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { toRepoPath } from '../../scripts/lib/ofsl-contract-utils.mjs';

export const sourcePath = toRepoPath('ofsl/dsl/modules/crypto_primitives/crypto_primitives.ofsl.ts');

export function compileCrypto() {
  const source = readFileSync(new URL(`../../${sourcePath}`, import.meta.url), 'utf8');
  const { ir, idl } = compileSource(source, sourcePath, 'v2');

  return {
    irText: `${JSON.stringify(ir)}\n`,
    idlText: `${JSON.stringify(idl)}\n`,
  };
}

export function compileSource(sourceText, compileSourcePath = sourcePath, profile = 'v1') {
  const result = compileSourceUnchecked(sourceText, compileSourcePath, profile);
  assert.deepEqual(result.failures, []);
  assert.equal(toRepoPath(compileSourcePath), compileSourcePath);
  return { ir: result.ir, idl: result.idl };
}

export function compileSourceUnchecked(sourceText, compileSourcePath = sourcePath, profile = 'v1') {
  const source = canonicalizeTextEol(sourceText);
  const failures = [];
  const parsedSource = parseSource(source, compileSourcePath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);
  const resolvedSemantic = resolveTypes(semanticModel, failures, profile);
  const dslHash = createHash('sha256').update(source).digest('hex');
  const ir = canonicalizeIr({
    ...emitIr({
      ...resolvedSemantic,
      _provenance: {
        _source: compileSourcePath,
        _dslHash: dslHash,
      },
    }, profile),
  });

  verifyIr(ir, resolvedSemantic, failures, profile);
  const idl = emitIdl(ir, failures, profile);

  return {
    failures,
    resolvedSemantic,
    ir,
    idl,
  };
}

export function makeContractBody(methodSource, declarationSource = '', options = {}) {
  const method = options.includeMethodDoc === false
    ? methodSource
    : `/**
   * @ofsl.requires crypto_primitives.convert
   */
  ${methodSource}`;
  return `/**
 * @ofsl.file.module ofsl.crypto_primitives
 * @ofsl.file.idlModule crypto_primitives
 * @ofsl.file.version 1.0.0
 */
${declarationSource}
export default abstract class CryptoPrimitives {
  ${method}
}
`;
}

export function compileFixtureFailures(fixtureRelPath, virtualSourcePath = 'ofsl/dsl/modules/composite/composite.ofsl.ts') {
  const fixtureSource = readFileSync(new URL(`../../${fixtureRelPath}`, import.meta.url), 'utf8');
  const source = canonicalizeTextEol(fixtureSource);
  const failures = [];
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
  emitIdl(ir, failures);
  return failures;
}

export function makeSampleDsl(module = 'crypto_primitives', methods = ['hash'], options = {}) {
  const hasExtraClass = options.extraClass === true;
  const includeNonAbstractMethod = options.includeNonAbstractMethod === true;
  const serviceName = module
    .split('_')
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join('');
  const additionalClass = hasExtraClass
    ? `
abstract class Shadow {
  /** placeholder */
  abstract dummy(): void;
}`
    : '';
  const primaryMethods = methods
    .map(
      (name, index) =>
        `/**
   * @ofsl.requires ${module}.${name}
   */\n  ${index === 0 && includeNonAbstractMethod ? `${name}` : `abstract ${name}`}(payload: Uint8Array): Uint8Array;`,
    )
    .join('\n\n');

  return `/**
 * @ofsl.file.module ofsl.${module}
 * @ofsl.file.idlModule ${module}
 * @ofsl.file.version 1.0.0
 */
export default abstract class ${serviceName} {
${primaryMethods}
}
${additionalClass}
`;
}
