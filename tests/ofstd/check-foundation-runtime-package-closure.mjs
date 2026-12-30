import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { readJson, repoRoot } from '../../scripts/lib/ofsl-contract-utils.mjs';

const aggregate = 'ofsn_status_all_errors.inc';

const runtimeSource = readFileSync(resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'), 'utf8');
assert.match(runtimeSource, new RegExp(`#include\\s+"${aggregate}"`));
assert.doesNotMatch(
  runtimeSource,
  /#include\s+"ofsn_status_(?!(?:all|global)_errors\.inc")[^"]+_errors\.inc"/,
  'Foundation Runtime 不得手写包含业务错误 .inc',
);

const aggregatePath = resolve(repoRoot, 'cpp/runtime', aggregate);
assert.equal(existsSync(aggregatePath), true, '缺少生成的 Foundation 错误聚合');
const aggregateSource = readFileSync(aggregatePath, 'utf8');
const modules = readJson('ofsl/registry/modules.json').modules ?? {};
const errors = readJson('ofsl/registry/errors.json').modules ?? {};
for (const moduleName of Object.keys(modules).sort()) {
  if (modules[moduleName]?.contractKind === 'foundation') continue;
  const idl = readJson(modules[moduleName].idl);
  for (const error of idl.errors?.values ?? []) {
    const cCode = `-${errors[moduleName].base + error.value}`;
    const cMacro = `OFSN_${moduleName.toUpperCase()}_ERR_${error.name}`;
    assert.match(aggregateSource, new RegExp(`case ${cCode}: return \\"${error.name.toLowerCase().replaceAll('_', ' ')}\\";`));
    assert.match(aggregateSource, new RegExp(`case ${cCode}: return \\"${cMacro}\\";`));
  }
}

console.log('[OFSTD Foundation Runtime] generated aggregate passed');
