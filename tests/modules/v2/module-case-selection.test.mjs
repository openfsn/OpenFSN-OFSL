import assert from 'node:assert/strict';
import test from 'node:test';
import * as runner from './run-modules-green.mjs';

test('原 module runner 按原 allocation 选择 profile/case，未知或重复选择拒绝', () => {
  assert.equal(typeof runner.selectModulesCases, 'function');
  assert.deepEqual(runner.selectModulesCases({ profiles: ['logger'] }), ['v2-modules-logger-semantic']);
  assert.deepEqual(runner.selectModulesCases({ cases: ['v2-modules-crypto-semantic'] }), ['v2-modules-crypto-semantic']);
  assert.throws(() => runner.selectModulesCases({ profiles: ['unknown'] }), /未知/u);
  assert.throws(() => runner.selectModulesCases({ profiles: ['logger', 'logger'] }), /重复/u);
  assert.throws(() => runner.selectModulesCases({ profiles: ['logger'], cases: ['v2-modules-crypto-semantic'] }), /互斥/u);
  assert.deepEqual(runner.parseModulesGreenArgs(['--profiles=logger']).profiles, ['logger']);
});
