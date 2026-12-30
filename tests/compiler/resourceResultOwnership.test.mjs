import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';

const RULE = 'VIR-022';

test('DSL 必须把 independent/dependent 资源结果原样投影到 IR 与 IDL', () => {
  const sourcePath = 'ofsl/dsl/modules/collections/collections.ofsl.ts';
  const source = `/**
 * @ofsl.file.module ofsl.collections
 * @ofsl.file.idlModule collections
 * @ofsl.file.version 0.4.0
 */
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=valueCreate destroy=valueDestroy
 */
export interface Value {}
export default abstract class Collections {
  /** @ofsl.requires collections.read */
  /** @ofsl.resource_result independent */
  abstract valueCreate(): Value;
  abstract valueDestroy(value: Value): void;
  /** @ofsl.resource_result dependent source */
  abstract valueView(source: Value): Value;
}`;
  const failures = [];
  const parsed = parseSource(source, sourcePath, failures);
  const semantic = resolveTypes(buildSemanticModel(parsed, failures), failures);
  const ir = emitIr(semantic);
  verifyIr(ir, semantic, failures);
  const idl = emitIdl(ir, failures);

  assert.deepEqual(failures, []);
  assert.deepEqual(ir.services.Collections.functions.valueCreate.resource_result, {
    relation: 'independent', dependencies: [],
  });
  assert.deepEqual(ir.services.Collections.functions.valueCreate.attributes.requires, ['collections.read']);
  assert.deepEqual(idl.services.Collections.functions.valueView.resource_result, {
    relation: 'dependent', dependencies: ['source'],
  });
});

test('VIR-022 必须成组拒绝缺失、空 dependent、重复、非 resource、非直接与非资源返回声明', () => {
  const cases = [
    ['missing', undefined, `${RULE}] services.Collections.functions.cloneValue.resource_result must exist for resource return Value`],
    ['empty-dependent', { relation: 'dependent', dependencies: [] }, `${RULE}] services.Collections.functions.cloneValue.resource_result.dependencies must contain at least one direct resource parameter for dependent result`],
    ['duplicate', { relation: 'dependent', dependencies: ['source', 'source'] }, `${RULE}] services.Collections.functions.cloneValue.resource_result.dependencies must not contain duplicate source`],
    ['non-resource', { relation: 'dependent', dependencies: ['limit'] }, `${RULE}] services.Collections.functions.cloneValue.resource_result.dependencies limit must name a direct input resource parameter`],
    ['non-direct', { relation: 'dependent', dependencies: ['missing'] }, `${RULE}] services.Collections.functions.cloneValue.resource_result.dependencies missing must name a direct input resource parameter`],
  ];

  for (const [name, resourceResult, expected] of cases) {
    const ir = baseIr();
    if (resourceResult === undefined) {
      delete ir.services.Collections.functions.cloneValue.resource_result;
    } else {
      ir.services.Collections.functions.cloneValue.resource_result = resourceResult;
    }
    const failures = verify(ir);
    assert.equal(failures.some((failure) => failure.includes(expected)), true, `${name}: ${failures.join(' | ')}`);
  }

  const independentWithDependency = baseIr();
  independentWithDependency.services.Collections.functions.cloneValue.resource_result = {
    relation: 'independent', dependencies: ['source'],
  };
  assert.equal(
    verify(independentWithDependency).some((failure) => failure.includes(`${RULE}] services.Collections.functions.cloneValue.resource_result.dependencies must be empty for independent result`)),
    true,
  );

  const scalar = baseIr();
  scalar.services.Collections.functions.getSize.resource_result = { relation: 'independent', dependencies: [] };
  assert.equal(
    verify(scalar).some((failure) => failure.includes(`${RULE}] services.Collections.functions.getSize.resource_result is only allowed for resource returns`)),
    true,
  );
});

test('VIR-022 接受 independent 空依赖和 dependent 显式直接 resource 依赖', () => {
  const independent = baseIr();
  independent.services.Collections.functions.cloneValue.resource_result = {
    relation: 'independent', dependencies: [],
  };
  assert.deepEqual(verify(independent).filter((failure) => failure.startsWith(`[${RULE}]`)), []);

  const dependent = baseIr();
  dependent.services.Collections.functions.cloneValue.resource_result = {
    relation: 'dependent', dependencies: ['source'],
  };
  assert.deepEqual(verify(dependent).filter((failure) => failure.startsWith(`[${RULE}]`)), []);
});

test('VIR-022 必须把 optional resource 返回视为显式 resource_result', () => {
  const optional = baseIr();
  optional.services.Collections.functions.tryClone = fn(
    [{ name: 'source', type: { type: 'Value' } }],
    { type: 'optional', item: { type: 'Value' } },
    { relation: 'independent', dependencies: [] },
  );
  assert.deepEqual(verify(optional).filter((failure) => failure.startsWith(`[${RULE}]`)), []);

  delete optional.services.Collections.functions.tryClone.resource_result;
  assert.equal(
    verify(optional).some((failure) => failure.includes(`${RULE}] services.Collections.functions.tryClone.resource_result must exist for resource return Value`)),
    true,
  );

  const optionalDependency = baseIr();
  optionalDependency.services.Collections.functions.cloneValue.params[0].type = {
    type: 'optional', item: { type: 'Value' },
  };
  optionalDependency.services.Collections.functions.cloneValue.resource_result = {
    relation: 'dependent', dependencies: ['source'],
  };
  assert.equal(
    verify(optionalDependency).some((failure) => failure.includes(`${RULE}] services.Collections.functions.cloneValue.resource_result.dependencies source must name a direct input resource parameter`)),
    true,
  );
});

function baseIr() {
  return {
    irVersion: '1.0', module: 'collections', namespace: 'ofsl.collections', since: '0.4.0',
    types: { Value: { kind: 'resource', lifecycle: { create: 'valueCreate', destroy: 'valueDestroy' } } },
    errors: { values: [] },
    services: {
      Collections: {
        lifecycle: { create: true, destroy: true },
        functions: {
          valueCreate: fn([], { type: 'Value' }, { relation: 'independent', dependencies: [] }),
          valueDestroy: fn([{ name: 'value', type: { type: 'Value' } }]),
          cloneValue: fn([
            { name: 'source', type: { type: 'Value' } },
            { name: 'limit', type: { type: 'uint32' } },
          ], { type: 'Value' }, { relation: 'independent', dependencies: [] }),
          getSize: fn([], { type: 'uint64' }),
        },
      },
    },
    encoding: { composite: 'utf8_json' }, _canonicalized: true,
  };
}

function fn(params, returns = { type: 'void' }, resourceResult) {
  return {
    params, returns, errors: [], attributes: { async: false, requires: [] },
    ...(resourceResult ? { resource_result: resourceResult } : {}),
  };
}

function verify(ir) {
  const failures = [];
  verifyIr(JSON.parse(JSON.stringify(ir)), { functions: [] }, failures);
  return failures;
}
