import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const moduleName = 'unallocated_fixture';
const fixtureContract = {
  idlVersion: '1.0',
  module: moduleName,
  contract: { kind: 'module' },
  types: {},
  errors: { values: [] },
  services: {
    FixtureService: {
      functions: {},
    },
  },
};

function buildFixture(errors) {
  const failures = [];
  const context = buildEmitContext({
    idl: {
      ...fixtureContract,
      errors: { values: errors },
    },
    requestedModuleName: moduleName,
    sdkSurface: 'FixtureSurface',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'module',
    coreBinding: 'generated_core_anchor',
  }, failures);
  return { context, failures };
}

test('无本地错误码的逻辑模块不要求 errors.json 模块 base，并生成空映射', () => {
  const { context, failures } = buildFixture([]);

  // WHY：中性逻辑模块故意不注册 Core，只隔离并验证生产路径中的 error-range 判定。
  assert.deepEqual(failures, [
    `cpp/core/${moduleName}: C++ Core directory does not exist`,
  ]);
  assert.equal(context.moduleBase, 0);
  assert.deepEqual(context.errors, []);

  const renderFailures = [];
  const rendered = renderTemplate(
    'generator/templates/runtime/status_module_errors.inc.ejs',
    context,
    renderFailures,
  );
  assert.deepEqual(renderFailures, []);
  assert.doesNotMatch(rendered, /^\s*case\s/m);
});

test('声明本地错误码的逻辑模块仍要求 errors.json 模块 base', () => {
  const { failures } = buildFixture([{ name: 'SYNTHETIC', value: 1 }]);

  assert.match(
    failures.join('\n'),
    new RegExp(`errors\\.json modules\\.${moduleName}\\.base: missing base for ${moduleName}`),
  );
});
