import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { test } from 'node:test';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildFoundationStatusErrors } from '../../scripts/generator/lib/foundation-status-errors.mjs';
import { readJson } from '../../scripts/lib/ofsl-contract-utils.mjs';

const modules = readJson('ofsl/registry/modules.json').modules;

test('Network staged unit 复用 family 错误码区间', () => {
  const moduleName = 'network_capability';
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(modules[moduleName].idl),
    requestedModuleName: moduleName,
    sdkSurface: modules[moduleName].sdkSurface,
    sdkTargetIds: modules[moduleName].sdkTargets,
    coreBinding: modules[moduleName].coreBinding,
  }, failures);

  assert.doesNotMatch(failures.join('\n'), /errors\.json modules\.network_capability\.base: missing base/);
  assert.equal(context.moduleBase, 3000);
  assert.equal(context.cErrorCode(context.errors[0]), '-3001');
});

test('没有 family 的普通模块仍使用自身错误码区间', () => {
  const moduleName = 'crypto';
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(modules[moduleName].idl),
    requestedModuleName: moduleName,
    sdkSurface: modules[moduleName].sdkSurface,
    sdkTargetIds: [],
    deliveryProfile: 'test_fixture',
    coreBinding: modules[moduleName].coreBinding,
  }, failures);

  assert.equal(context.moduleBase, 1000);
});

test('Foundation 状态聚合纳入已激活 database 且不将共享 family 的 network 单元直接混入全局状态表', () => {
  const failures = [];
  const errors = buildFoundationStatusErrors(failures);

  assert.deepEqual(failures, []);
  assert.equal(errors.some((error) => error.cMacro === 'OFSN_DATABASE_ERR_SCHEMA_MISMATCH' && error.cCode === '-19003'), true);
  assert.equal(errors.some((error) => error.cMacro.startsWith('OFSN_NETWORK_')), false);
});

test('共享 family 的单元不得无独立基址混入 Foundation 状态聚合', () => {
  const failures = [];
  buildFoundationStatusErrors(failures, { selectedCandidateModules: ['network_capability', 'network_dns'] });
  assert.ok(failures.some((message) => /errors\.json modules\.network_capability\.base: missing/u.test(message)),
    failures.join('\n'));
});

test('Foundation 模板生成的状态表包含已激活 database 错误且不混入共享 family network 本地错误', (t) => {
  const tempRoot = resolve('temp');
  mkdirSync(tempRoot, { recursive: true });
  const outputRoot = mkdtempSync(resolve(tempRoot, 'generator-database-status-'));
  t.after(() => {
    assert.equal(relative(tempRoot, outputRoot).startsWith('..'), false);
    rmSync(outputRoot, { recursive: true, force: true });
  });

  const foundation = modules.foundation;
  const result = runGenerator({
    jobs: [{
      moduleName: 'foundation',
      idlPath: foundation.idl,
      sdkSurface: foundation.sdkSurface,
      sdkTargetIds: [],
      coreBinding: foundation.coreBinding,
    }],
    outputRoot,
    generatedRoot: outputRoot,
    packageLicense: 'Apache-2.0',
    apiPath: 'docs/api/base.api.json',
  });

  assert.deepEqual(result.failures, []);
  const statusTable = readFileSync(resolve(outputRoot, 'cpp/runtime/ofsn_status_all_errors.inc'), 'utf8');
  assert.match(statusTable, /case -19003: return "OFSN_DATABASE_ERR_SCHEMA_MISMATCH";/u);
  assert.doesNotMatch(statusTable, /OFSN_NETWORK_/u);
});
