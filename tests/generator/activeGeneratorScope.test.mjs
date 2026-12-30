import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveEmitJobs } from '../../scripts/generator/generate-from-idl.mjs';
import {
  DEFAULT_ACTIVE_PROFILE_NAMES,
  listActiveModuleNames,
  listCurrentIdlModuleNames,
  listModuleNames,
} from '../../scripts/generator/load-sdk-targets.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));

test('Generator 默认 active 范围与显式 all-modules 当前 schema 范围均由 registry 导出', () => {
  const activeFailures = [];
  const activeNames = listActiveModuleNames(activeFailures);
  assert.deepEqual(activeFailures, []);

  const cases = [
    { name: 'default active', options: {}, expected: activeNames },
    { name: 'explicit all current schema', options: { allModules: true }, expected: listCurrentIdlModuleNames() },
  ];
  for (const entry of cases) {
    const failures = [];
    const actual = resolveEmitJobs(entry.options, failures).map((job) => job.moduleName);
    assert.deepEqual(failures, [], entry.name);
    assert.deepEqual(actual, entry.expected, entry.name);
  }

  const explicitOnly = listModuleNames().filter((name) => !activeNames.includes(name));
  assert.deepEqual(explicitOnly, [
    'composite',
  ]);
  assert.deepEqual(
    listCurrentIdlModuleNames().filter((name) => ['composite', 'language', 'storage'].includes(name)).sort(),
    ['composite', 'language', 'storage'],
    'all-modules current schema 必须包含 Composite tombstone、Storage 与 Language',
  );
  const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
  assert.deepEqual(DEFAULT_ACTIVE_PROFILE_NAMES, registry.activeProfiles);
  assert.equal(DEFAULT_ACTIVE_PROFILE_NAMES.length, 41);
});

test('公开 check:generator 默认走 active 范围，兼容 all-modules 仍仅由显式调用启用', () => {
  const packageJson = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'));
  assert.equal(packageJson.scripts['check:generator'], 'node scripts/generator/generate-from-idl.mjs --check');
  assert.match(packageJson.scripts['emit:generator'], /generate-from-idl\.mjs --all-modules/);
});
