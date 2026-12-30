import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { qualifyV2TsTypeForContext } from '../../scripts/generator/lib/emit-context-v2-projection.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const registry = readJson('ofsl/registry/modules.json');

test('v2 TypeScript 方法体复用 public-owner named type 投影', () => {
  const cases = [
    {
      moduleName: 'numeric',
      owner: 'numeric.NumericArithmetic',
      logicalName: 'Type',
      publicName: 'NumericType',
      generatedReference: /type: Number\(result\.type\) as NumericType/u,
      forbiddenReference: /\bas Type\b/u,
    },
    {
      moduleName: 'deterministic_random',
      owner: 'deterministic_random.RandomSequence',
      logicalName: 'Engine',
      publicName: 'RandomSequence',
      generatedReference: /return RandomSequence\.createFromOwner\(/u,
      forbiddenReference: /\bEngine\.createFromOwner\(/u,
    },
    {
      moduleName: 'atomic',
      owner: 'atomic.AtomicValue',
      logicalName: 'Value',
      publicName: 'AtomicValue',
      generatedReference: /return AtomicValue\.createFromOwner\(/u,
      forbiddenReference: /\bValue\.createFromOwner\(/u,
    },
  ];

  for (const item of cases) {
    const module = registry.modules[item.moduleName];
    const failures = [];
    const context = buildEmitContext({
      idl: readJson(`ofsl/idl/${item.moduleName}/${item.moduleName}.json`),
      requestedModuleName: item.moduleName,
      sdkSurface: module.sdkSurface,
      sdkTargetIds: module.sdkTargets,
      deliveryProfile: 'module',
      coreBinding: module.coreBinding,
    }, failures);
    const part = context.tsSdkOwnerParts.find((candidate) => candidate.owner === item.owner);
    assert.ok(part, `${item.owner}: owner part missing`);
    const source = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
      ...context,
      tsSdkOwnerPart: part,
    }, failures);
    assert.deepEqual(failures, [], `${item.moduleName}: render failures`);
    assert.equal(
      qualifyV2TsTypeForContext(item.logicalName, context.namedTypeModels),
      item.publicName,
      `${item.moduleName}.${item.logicalName}: public named type projection drift`,
    );
    assert.match(source, item.generatedReference, `${item.owner}: method body must use public named type`);
    assert.doesNotMatch(source, item.forbiddenReference, `${item.owner}: physical named type must not leak into method body`);
  }
});

test('v2 TypeScript resource factory 使用 value import', () => {
  const module = registry.modules.filesystem_io;
  const failures = [];
  const context = buildEmitContext({
    idl: readJson('ofsl/idl/filesystem_io/filesystem_io.json'),
    requestedModuleName: 'filesystem_io',
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
  }, failures);
  const part = context.tsSdkOwnerParts.find((candidate) => candidate.owner === 'filesystem_io.File');
  const source = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context,
    tsSdkOwnerPart: part,
  }, failures);
  assert.deepEqual(failures, []);
  assert.match(source, /import \{ FileHandle \} from '\.\/FileHandle';/u);
  assert.doesNotMatch(source, /003-filesystem_FileHandle/u);
  assert.doesNotMatch(source, /import type \{ FileHandle \}/u);
});

function readJson(path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}
