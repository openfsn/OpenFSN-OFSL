import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';
import { expandTemplates } from '../../../scripts/generator/lib/expand-templates.mjs';
import { planArtifacts } from '../../../scripts/generator/lib/plan-artifacts.mjs';
import { expandV2TsSdkOwnerPlans, renderV2TsSdkOwnerPlans, validateV2TsSdkArtifactSizes } from '../../../scripts/generator/lib/ts-sdk-sharding.mjs';
import { renderTemplate } from '../../../scripts/generator/lib/template-renderer.mjs';
import { loadModulesRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';

const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const registry = loadModulesRegistry({ rootDir: root });
const databaseModule = registry.modules.database;
const productConfig = readJson('openfsn.package.json');

test('database v2 TypeScript SDK 将超大 Blob owner 按真实方法分片并保持 barrel 覆盖完整', () => {
  const moduleName = 'database';
  const ownerName = 'database.Blob';
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(databaseModule.idl),
    requestedModuleName: moduleName,
    sdkSurface: databaseModule.sdkSurface,
    sdkTargetIds: databaseModule.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: databaseModule.coreBinding,
    packageLicense: productConfig.license,
    apiPath: productConfig.api,
  }, failures);
  const basePlans = planArtifacts(expandTemplates({
    moduleName,
    sdkSurface: databaseModule.sdkSurface,
    sdkTargetIds: databaseModule.sdkTargets,
    deliveryProfile: 'module',
    failures,
  }), root, failures).map((plan) => ({
    ...plan,
    moduleName,
    isV2: true,
    deliveryProfile: 'module',
  }));
  const plannedOwners = expandV2TsSdkOwnerPlans(basePlans, context, root, failures);
  const ownerPlan = plannedOwners.find((plan) => plan.templateContext?.tsSdkOwnerPart?.owner === ownerName);
  assert.ok(ownerPlan, `${ownerName}: canonical owner plan missing`);
  const ownerPart = ownerPlan.templateContext.tsSdkOwnerPart;
  const functions = ownerPart.functions
    .slice()
    .sort((left, right) => compareOrdinal(left.method, right.method));
  const expectedMethods = ['append', 'dispose', 'info', 'read', 'write'];
  assert.deepEqual(functions.map((fn) => fn.method), expectedMethods,
    `${ownerName}: fixture must cover every actual owner function`);
  assert.ok(functions.every((fn) => typeof fn.sdk?.v2WasmBody === 'string'),
    `${ownerName}: each fixture method must retain its real SDK body`);
  const bodyMarkers = new Map(functions.map((fn, index) => [
    fn.method,
    `OFSL_V2_OWNER_BODY_${index}_${fn.method.toUpperCase()}_MARKER`,
  ]));

  const ownerWithLargeMethods = {
    ...ownerPlan,
    templateContext: {
      ...ownerPlan.templateContext,
      tsSdkOwnerPart: {
        ...ownerPart,
        functions: functions.map((fn) => ({
          ...fn,
          sdk: {
            ...fn.sdk,
            v2WasmBody: `${fn.sdk.v2WasmBody}\n// ${bodyMarkers.get(fn.method)}\n// ${'x'.repeat(14_000)}`,
          },
        })),
      },
    },
  };
  const unshardedSource = `${renderTemplate(ownerWithLargeMethods.templatePath, {
    ...context,
    ...ownerWithLargeMethods.templateContext,
  }, failures).trim()}\n`;
  assert.deepEqual(failures, [], `${ownerName}: oversized owner fixture must render`);
  assert.ok(Buffer.byteLength(unshardedSource, 'utf8') >= 40_000,
    `${ownerName}: fixture must exceed the 40,000-byte owner limit before sharding`);

  const renderedPlans = renderV2TsSdkOwnerPlans(ownerWithLargeMethods, context, failures, { renderer: renderTemplate });
  validateV2TsSdkArtifactSizes(renderedPlans, failures);
  assert.deepEqual(failures, [], `${ownerName}: sharded owner plans must pass size validation`);
  assert.ok(renderedPlans.every((plan) => Buffer.byteLength(plan.text, 'utf8') < 40_000),
    `${ownerName}: every emitted owner plan must remain below 40,000 UTF-8 bytes`);

  const barrelPlan = renderedPlans.find((plan) => plan.relativeOutputPath === ownerPlan.relativeOutputPath);
  const partPlans = renderedPlans.filter((plan) => plan.templateContext?.tsSdkOwnerPart?.shardMode === 'part');
  assert.ok(barrelPlan, `${ownerName}: sharding must emit the canonical owner barrel`);
  assert.ok(partPlans.length >= 2, `${ownerName}: oversized owner must emit multiple method parts`);
  const emittedMethods = partPlans.flatMap((plan) => plan.templateContext.tsSdkOwnerPart.functions.map((fn) => fn.method));
  assert.deepEqual(emittedMethods, expectedMethods, `${ownerName}: method plans must have no losses or duplicates`);
  assert.equal(new Set(emittedMethods).size, expectedMethods.length,
    `${ownerName}: each business method must occur in one part only`);
  const renderedMethods = partPlans.flatMap((plan) => [...plan.text.matchAll(/^  (?:static )?async ([A-Za-z_][A-Za-z0-9_]*)\(/gmu)]
    .map(([, method]) => method));
  const expectedRenderedMethods = ownerPart.resourceCompanion && !expectedMethods.includes('dispose')
    ? ['dispose', ...expectedMethods]
    : expectedMethods;
  assert.deepEqual(renderedMethods, expectedRenderedMethods, `${ownerName}: rendered parts must emit each method once`);
  for (const fn of functions) {
    const marker = bodyMarkers.get(fn.method);
    const functionPlan = partPlans.find((plan) => plan.templateContext.tsSdkOwnerPart.functions
      .some((candidate) => candidate.method === fn.method));
    assert.ok(functionPlan, `${ownerName}.${fn.method}: rendered owner part missing`);
    assert.ok(functionPlan.text.includes(marker), `${ownerName}.${fn.method}: SDK method body marker must survive in its shard`);
  }
  if (ownerPart.resourceCompanion) {
    const firstPart = partPlans[0];
    assert.match(firstPart.text, /async dispose\(\): Promise<void>/u,
      `${ownerName}: resource companion dispose must remain in the first shard`);
    assert.ok(firstPart.text.includes(ownerPart.resourceCompanion.cleanup),
      `${ownerName}: first shard must retain the resource companion cleanup call`);
  }

  const barrelModel = barrelPlan.templateContext.tsSdkOwnerPart;
  const lastPart = partPlans.at(-1);
  assert.equal(resolve(root, dirname(barrelPlan.relativeOutputPath), barrelModel.shardModuleSpecifier.replace(/\.js$/u, '.ts')),
    resolve(root, lastPart.relativeOutputPath), `${ownerName}: barrel import must target the final emitted owner part`);
  const firstPart = partPlans[0];
  assert.equal(resolve(root, dirname(barrelPlan.relativeOutputPath), barrelModel.shardBaseModuleSpecifier.replace(/\.js$/u, '.ts')),
    resolve(root, firstPart.relativeOutputPath), `${ownerName}: barrel result type re-exports must target the first emitted owner part`);
  for (let index = 1; index < partPlans.length; index += 1) {
    const previousSpecifier = partPlans[index].templateContext.tsSdkOwnerPart.shardPreviousModuleSpecifier;
    assert.equal(resolve(root, dirname(partPlans[index].relativeOutputPath), previousSpecifier.replace(/\.js$/u, '.ts')),
      resolve(root, partPlans[index - 1].relativeOutputPath), `${ownerName}: each emitted part must extend the preceding part`);
  }
});

function compareOrdinal(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function readJson(relativePath) {
  return JSON.parse(readFileSync(resolve(root, relativePath), 'utf8'));
}
