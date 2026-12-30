import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { diffIdl } from '../../scripts/release/diff-baseline.mjs';

test('Foundation globalSymbols 删除、改签名或重排必须判定为 breaking', () => {
  const current = JSON.parse(readFileSync(new URL('../../ofsl/idl/foundation/foundation.json', import.meta.url), 'utf8'));
  const cases = [
    current.contract.globalSymbols.slice(1),
    current.contract.globalSymbols.map((symbol, index) => index === 0
      ? { ...symbol, params: [{ name: 'size', type: 'uint32' }] }
      : symbol),
    [current.contract.globalSymbols[1], current.contract.globalSymbols[0], ...current.contract.globalSymbols.slice(2)],
  ];

  for (const globalSymbols of cases) {
    const findings = [];
    diffIdl(current, {
      ...current,
      contract: { ...current.contract, globalSymbols },
    }, findings);
    assert.equal(findings.some((item) => item.code === 'IDL_BREAKING_CHANGE'), true);
  }
});

test('历史 resource return 只有补成等价隐式依赖时才是 add-only', () => {
  const resourceType = { kind: 'resource' };
  const create = {
    attributes: { async: false, requires: [] },
    errors: [],
    params: [{ name: 'maxSize', type: { type: 'uint64' } }],
    returns: { type: 'Buffer' },
  };
  const baseline = {
    contract: {}, errors: {}, types: { Buffer: resourceType },
    services: { Memory: { functions: { create } } },
  };
  const compatible = structuredClone(baseline);
  compatible.services.Memory.functions.create.resource_result = { relation: 'independent', dependencies: [] };
  const compatibleFindings = [];
  diffIdl(baseline, compatible, compatibleFindings);
  assert.deepEqual(compatibleFindings, []);

  const incompatible = structuredClone(compatible);
  incompatible.services.Memory.functions.create.resource_result = { relation: 'dependent', dependencies: ['maxSize'] };
  const incompatibleFindings = [];
  diffIdl(baseline, incompatible, incompatibleFindings);
  assert.equal(incompatibleFindings.some((item) => item.code === 'IDL_BREAKING_CHANGE'), true);

  const dependentBaseline = structuredClone(baseline);
  dependentBaseline.services.Memory.functions.create.params = [{ name: 'source', type: { type: 'Buffer' } }];
  const dependentCompatible = structuredClone(dependentBaseline);
  dependentCompatible.services.Memory.functions.create.resource_result = {
    relation: 'dependent', dependencies: ['source'],
  };
  const dependentFindings = [];
  diffIdl(dependentBaseline, dependentCompatible, dependentFindings);
  assert.deepEqual(dependentFindings, []);

  dependentCompatible.services.Memory.functions.create.resource_result = {
    relation: 'independent', dependencies: [],
  };
  const changedLifetimeFindings = [];
  diffIdl(dependentBaseline, dependentCompatible, changedLifetimeFindings);
  assert.equal(changedLifetimeFindings.some((item) => item.code === 'IDL_BREAKING_CHANGE'), true);
});
