// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave0-contracts-and-infra
// 验证同名多单元 composition（hardware = [hardware, hardware_attestation, hardware_peripherals]）在包计划、profile 选择、pack 描述符与权限目录中的唯一身份语义。
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveProfiles } from '../../scripts/build/build-active-profiles.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { getOfslNativeLibraryPlan, getOfslPackage } from '../../scripts/lib/ofsl-package-plan.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { permissionCatalogEntries } from '../../scripts/sdk/permission-catalog-delivery.mjs';
import {
  parseModuleFilter,
  requestedSdkComposition,
  resolvePackDescriptors,
} from '../../scripts/sdk/sdk-packages.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const EXPECTED_HARDWARE_UNITS = ['hardware', 'hardware_attestation', 'hardware_peripherals'];

test('同名多单元 composition:hardware 独占 @openfsn/ofsl-hardware 发布身份且保留三独立二进制', () => {
  const registry = loadModulesRegistry({ rootDir });
  const plan = loadOfslPackagePlan({ rootDir });

  const compositionPkg = getOfslPackage(plan, 'composition:hardware');
  const memberHardwarePkg = getOfslPackage(plan, 'unit:hardware');
  const memberAttestationPkg = getOfslPackage(plan, 'unit:hardware_attestation');
  const memberPeripheralsPkg = getOfslPackage(plan, 'unit:hardware_peripherals');

  assert.equal(compositionPkg.name, '@openfsn/ofsl-hardware');
  assert.equal(compositionPkg.publish, true);
  assert.deepEqual(compositionPkg.units, EXPECTED_HARDWARE_UNITS);
  assert.equal(memberHardwarePkg.name, '@openfsn/ofsl-hardware');
  assert.equal(memberHardwarePkg.publish, false);
  assert.equal(memberAttestationPkg.publish, true);
  assert.equal(memberPeripheralsPkg.publish, true);

  assert.equal(registry.modules.hardware.binaryUnit, 'ofsl_hardware');
  assert.equal(registry.modules.hardware_attestation.binaryUnit, 'ofsl_hardware_attestation');
  assert.equal(registry.modules.hardware_peripherals.binaryUnit, 'ofsl_hardware_peripherals');

  const nativeLibraries = getOfslNativeLibraryPlan(plan, ['composition:hardware']);
  const libraryIds = nativeLibraries.map((entry) => entry.id);
  assert.ok(libraryIds.includes('hardware'), '原生库计划必须包含 hardware');
  assert.ok(libraryIds.includes('hardware_attestation'), '原生库计划必须包含 hardware_attestation');
  assert.ok(libraryIds.includes('hardware_peripherals'), '原生库计划必须包含 hardware_peripherals');
});

test('build:profiles 与 pack:sdk 选择 hardware 时命中 3 单元 composition 且权限目录互不覆盖', () => {
  const registry = loadModulesRegistry({ rootDir });
  const [profile] = resolveProfiles(['hardware'], registry);
  assert.equal(profile.kind, 'composition');
  assert.equal(profile.name, 'hardware');
  assert.deepEqual(profile.moduleNames, EXPECTED_HARDWARE_UNITS);
  assert.equal(profile.packageName, '@openfsn/ofsl-hardware');

  const filteredUnits = parseModuleFilter(['--module', 'hardware'], { rootDir });
  assert.deepEqual(filteredUnits, EXPECTED_HARDWARE_UNITS);
  assert.equal(requestedSdkComposition(['--module', 'hardware'], { rootDir }), 'hardware');

  const descriptors = resolvePackDescriptors({
    moduleNames: filteredUnits,
    compositionName: 'hardware',
    rootDir,
  });
  assert.equal(descriptors.length, 1);
  assert.equal(descriptors[0].kind, 'npm');
  assert.equal(descriptors[0].pkg.name, '@openfsn/ofsl-hardware');
  assert.deepEqual(descriptors[0].pkg.contractUnits, EXPECTED_HARDWARE_UNITS);

  const entries = permissionCatalogEntries({
    rootDir,
    moduleNames: EXPECTED_HARDWARE_UNITS,
    compositionName: 'hardware',
  });
  assert.deepEqual(
    entries.map(({ name, path }) => ({ name, path })).sort((a, b) => a.name.localeCompare(b.name)),
    [
      { name: 'composition-hardware', path: 'metadata/permission-catalog/composition-hardware.json' },
      { name: 'hardware', path: 'metadata/permission-catalog/hardware.json' },
      { name: 'hardware_attestation', path: 'metadata/permission-catalog/hardware_attestation.json' },
      { name: 'hardware_peripherals', path: 'metadata/permission-catalog/hardware_peripherals.json' },
    ],
  );
});
