import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { listActiveModuleNames, loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { buildComponentPackages, resolveAdmittedComponentCompositions } from '../../scripts/sdk/component-package-build.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const registry = loadModulesRegistry({ rootDir: repoRoot });
const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot, modulesRegistry: registry });
const networkCompositions = ['network', 'network_http', 'network_server', 'network_websocket'];

test('只准入注册表中的 approved Network compositions 并复用同发布身份的单单元组合', () => {
  const targets = [
    { outputTarget: 'web', nativeTarget: { outputTarget: 'windows-x64' } },
    { outputTarget: 'windows-x64', nativeTarget: { outputTarget: 'windows-x64' } },
    { outputTarget: 'linux-x64', nativeTarget: { outputTarget: 'linux-x64' } },
  ];

  for (const target of targets) {
    const admitted = resolveAdmittedComponentCompositions({ registry, packagePlan, ...target });
    assert.ok(admitted.has('ofstd'), `${target.outputTarget}: existing OFSTD admission must remain`);
    for (const name of networkCompositions) {
      const composition = registry.sdkCompositions[name];
      assert.equal(composition?.family, 'network', `${name}: registry family must be authoritative`);
      assert.ok(Array.isArray(composition?.contractUnits) && composition.contractUnits.length > 0,
        `${name}: registry must declare the exact package units`);
      assert.ok(admitted.has(name), `${target.outputTarget}: registered ${name} composition must be admitted`);
    }

    const idComposition = registry.sdkCompositions.id;
    assert.deepEqual(idComposition.contractUnits, ['id_snowflake'], 'ID 组合必须只包含唯一已准入契约单元');
    const [unit] = idComposition.contractUnits;
    assert.equal(idComposition.family, registry.modules[unit]?.family, 'ID 组合与契约单元必须同族');
    const unitPackage = findOfslPackage(packagePlan, `unit:${unit}`);
    const compositionPackage = findOfslPackage(packagePlan, 'composition:id');
    assert.equal(compositionPackage, unitPackage, 'ID 组合必须复用已准入 unit 的同一发布身份');
    assert.equal(compositionPackage.name, idComposition.identity.packageName);
    assert.ok(admitted.has('id'), `${target.outputTarget}: 同一 unit 发布身份的 ID 组合必须可准入`);
    for (const wave2Name of [
      'crypto', 'crypto_gm', 'crypto_pqc', 'crypto_x509',
      'filesystem', 'filesystem_acl', 'collections_concurrent',
      'execution_channel', 'execution_timer', 'compression_xz_bzip2',
      'secret_store', 'app_shell',
    ]) {
      assert.ok(admitted.has(wave2Name), `${target.outputTarget}: Wave 2 active ${wave2Name} composition must be admitted`);
    }
    assert.equal(admitted.has('unregistered_profile'), false, `${target.outputTarget}: unrelated profile must remain denied`);
  }
});

test('准入不越过已解析的 Native target，也不补齐缺失或未准入 registry compositions', () => {
  const mismatchedTarget = resolveAdmittedComponentCompositions({
    registry,
    packagePlan,
    outputTarget: 'linux-x64',
    nativeTarget: { outputTarget: 'windows-x64' },
  });
  assert.ok(mismatchedTarget.has('ofstd'));
  for (const name of networkCompositions) assert.equal(mismatchedTarget.has(name), false);
  assert.equal(mismatchedTarget.has('id'), false);

  const missingCompositionRegistry = structuredClone(registry);
  delete missingCompositionRegistry.sdkCompositions.network_server;
  const missing = resolveAdmittedComponentCompositions({
    registry: missingCompositionRegistry,
    packagePlan,
    outputTarget: 'web',
    nativeTarget: { outputTarget: 'windows-x64' },
  });
  assert.equal(missing.has('network_server'), false);

  const independentlyActiveUnitRegistry = structuredClone(registry);
  independentlyActiveUnitRegistry.activeProfiles = independentlyActiveUnitRegistry.activeProfiles
    .filter((name) => name !== 'id');
  independentlyActiveUnitRegistry.activeProfiles.push('id_snowflake');
  const independentlyActiveUnits = new Set(listActiveModuleNames([], { registry: independentlyActiveUnitRegistry }));
  assert.ok(independentlyActiveUnits.has('id_snowflake'), 'fixture must keep the unit independently active');
  const inactiveComposition = resolveAdmittedComponentCompositions({
    registry: independentlyActiveUnitRegistry,
    packagePlan,
    outputTarget: 'web',
    nativeTarget: { outputTarget: 'windows-x64' },
  });
  assert.equal(inactiveComposition.has('id'), false, 'active unit alone must not admit an inactive composition');

  const unapprovedRegistry = structuredClone(registry);
  const registeredUnitFacade = unapprovedRegistry.sdkCompositions.id;
  unapprovedRegistry.sdkCompositions.unapproved_single = {
    ...registeredUnitFacade,
    packageName: '@openfsn/ofsl-unapproved-single',
    identity: { ...registeredUnitFacade.identity, name: 'unapproved_single', packageName: '@openfsn/ofsl-unapproved-single' },
  };
  unapprovedRegistry.activeProfiles.push('unapproved_single');
  const unapproved = resolveAdmittedComponentCompositions({
    registry: unapprovedRegistry,
    packagePlan,
    outputTarget: 'web',
    nativeTarget: { outputTarget: 'windows-x64' },
  });
  assert.equal(unapproved.has('unapproved_single'), false, '注册名本身不得建立新的组件包身份');
});

test('组件打包仍拒绝与已准入组合不完全一致的单元集合', async () => {
  const taskTempRoot = mkdtempSync(resolve(repoRoot, 'temp', 'component-package-admission-'));
  const stagingRoot = resolve(taskTempRoot, 'staging');
  mkdirSync(stagingRoot);
  try {
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: resolve(taskTempRoot, 'layout'),
      mode: 'development', outputTarget: 'web' });
    for (const moduleNames of [['crypto_primitives'], ['id_snowflake', 'crypto_primitives']]) {
      await assert.rejects(buildComponentPackages({ layout, moduleNames, compositionName: 'id', stagingRoot,
        packOne: () => { throw new Error('exact-set rejection must happen before packing'); }, reuseValidatedBuild: true }),
      /组件必须包含完整且精确/u);
    }
  } finally {
    rmSync(taskTempRoot, { recursive: true, force: true });
  }
});
