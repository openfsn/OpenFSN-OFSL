// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAuthorityContractSuite } from './native/authorityContractRunner.mjs';

for (const target of ['native', 'wasm']) {
  test(`Plan0049 ${target}策略求值、CAS、来源和有限租约`, () => {
    const result = runAuthorityContractSuite(target).policy;
    assert.equal(result.compile.status, 0, `${result.compile.stdout}\n${result.compile.stderr}`);
    assert.ok(result.run);
    assert.equal(result.run.status, 0, `${result.run.stdout}\n${result.run.stderr}`);
    const report = JSON.parse(result.run.stdout.trim());
    assert.equal(report.vector, 'plan0049-policy-v1');
    assert.deepEqual(report.covers, ['T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T14', 'T15', 'T19', 'T20', 'T21']);
    assert.equal(report.productionBootstrap, 'not-supported');
  });
}
