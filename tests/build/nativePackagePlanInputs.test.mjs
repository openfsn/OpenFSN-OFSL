import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { ofslPackagePlanInputs } from '../../scripts/lib/ofsl-package-plan-loader.mjs';

test('Native 原配置监听覆盖生成上下文实际读取的错误 registry', () => {
  const rootDir = resolve(import.meta.dirname, '../..');
  const inputs = ofslPackagePlanInputs({ rootDir, moduleNames: ['numeric'] });
  assert.ok(inputs.includes(resolve(rootDir, 'ofsl/registry/errors.json')),
    '错误 registry 改动必须触发原 CMake 重新预检');
  assert.ok(inputs.includes(resolve(rootDir, 'ofsl/idl/numeric/numeric.json')));
  assert.equal(new Set(inputs).size, inputs.length);
});
