import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { readJson } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'generator-resource-lifecycle'], 'rejected-context');
const outputRoot = resolve(fixtureRoot, 'output');
const fixtureIdlPath = resolve(fixtureRoot, 'id_snowflake.noncanonical-lifecycle.json');

after(() => cleanupRepoTempDir(repoRoot, fixtureRoot));

test('非canonical resource lifecycle symbol 记录稳定拒绝并阻止 emit，不抛出进程级异常', () => {
  const idl = structuredClone(readJson('ofsl/idl/id_snowflake/id_snowflake.json'));
  const service = Object.values(idl.services)[0];
  const resource = Object.values(idl.types).find((definition) => definition?.kind === 'resource');
  service.functions[resource.lifecycle.destroy].cSymbol = 'ofsn_id_snowflake_handle_destroy';
  const failures = [];

  const context = buildEmitContext({
    idl,
    requestedModuleName: 'id_snowflake',
    sdkSurface: 'IDSnowflake',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'module',
    coreBinding: 'generated_core_anchor',
  }, failures);

  assert.equal(context, null, '不canonical lifecycle 不得构造可渲染上下文');
  assert.ok(failures.some((failure) => failure.includes('id_snowflake.Snowflake64Handle: resource lifecycle create/destroy cSymbol 非 canonical')));
});

test('程序化 Generator 对隔离的非法 id_snowflake lifecycle IDL 稳定 NO-GO 且不写产物', () => {
  const idl = structuredClone(readJson('ofsl/idl/id_snowflake/id_snowflake.json'));
  const profile = readJson('ofsl/registry/modules.json').modules.id_snowflake;
  const service = Object.values(idl.services)[0];
  const resource = Object.values(idl.types).find((definition) => definition?.kind === 'resource');
  service.functions[resource.lifecycle.destroy].cSymbol = 'ofsn_id_snowflake_handle_destroy';
  mkdirSync(outputRoot, { recursive: true });
  writeFileSync(fixtureIdlPath, JSON.stringify(idl), 'utf8');

  const result = runGenerator({
    outputRoot,
    jobs: [{
      moduleName: 'id_snowflake',
      idlPath: fixtureIdlPath,
      sdkSurface: profile.sdkSurface,
      sdkTargetIds: profile.sdkTargets,
      deliveryProfile: 'module',
      coreBinding: profile.coreBinding ?? 'method_value',
    }],
  });

  assert.deepEqual(result.failures, [
    'id_snowflake.Snowflake64Handle: resource lifecycle create/destroy cSymbol 非 canonical',
  ]);
  assert.deepEqual(readdirSync(outputRoot), []);
});
