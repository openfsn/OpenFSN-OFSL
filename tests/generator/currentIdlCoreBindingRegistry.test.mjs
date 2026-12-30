import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  loadModulesRegistry,
  resolveModuleCoreBinding,
} from '../../scripts/generator/load-sdk-targets.mjs';

const PLAN0006_MODULES = ['composite', 'storage', 'language'];

test('Plan0006 V2 模块从唯一 modules.json 声明 generated_core_anchor', () => {
  const registry = loadModulesRegistry();

  for (const moduleName of PLAN0006_MODULES) {
    assert.equal(
      registry.modules[moduleName]?.coreBinding,
      'generated_core_anchor',
      `modules.${moduleName}.coreBinding 必须来自唯一 modules.json`,
    );

    const failures = [];
    assert.equal(resolveModuleCoreBinding(moduleName, failures), 'generated_core_anchor');
    assert.deepEqual(failures, []);
  }
});
