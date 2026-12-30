import assert from 'node:assert/strict';
import test from 'node:test';

import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { nativeBuildInvocationsForComponentDelivery } from '../../scripts/sdk/component-package-build.mjs';

const ofstdUnits = loadModulesRegistry().sdkCompositions.ofstd.contractUnits;

// 组合一次构建全部已注册 OFSTD 单元，但 `libraries` 仍保留每库独立交付边界，避免每个 Botan 目标重复编译。
test('OFSTD Native component plans all declared libraries in one --modules build', () => {
  assert.equal(ofstdUnits.length, 12);
  const libraries = ofstdUnits.map((unit) => ({ id: `unit:${unit}`, units: [unit] }));

  assert.deepEqual(nativeBuildInvocationsForComponentDelivery({
    moduleNames: ofstdUnits,
    libraries,
    compositionName: 'ofstd',
  }), [{ moduleNames: ofstdUnits, args: ['--modules', ofstdUnits.join(',')] }]);
});

// 折叠前必须验证 library plan 对选中单元精确覆盖，不能让重复、遗漏或越界单元被组合参数掩盖。
test('OFSTD Native grouping rejects a library plan that duplicates, omits, or adds units', () => {
  const completePlan = ofstdUnits.map((unit) => ({ id: `unit:${unit}`, units: [unit] }));

  for (const libraries of [
    completePlan.slice(1),
    [...completePlan, { id: 'duplicate:foundation', units: ['foundation'] }],
    [...completePlan.slice(0, -1), { id: 'unit:other', units: ['other'] }],
  ]) {
    assert.throws(() => nativeBuildInvocationsForComponentDelivery({
      moduleNames: ofstdUnits,
      libraries,
      compositionName: 'ofstd',
    }), /OFSTD Native library plan must cover each selected unit exactly once/u);
  }
});

// 单次构建优化仅属于 OFSTD 组合；其他组件继续沿原 library 分组并保留 Network Native 迁移开关。
test('non-OFSTD Native components retain the existing per-library invocation groups', () => {
  const libraries = [
    { id: 'unit:numeric', units: ['numeric'] },
    { id: 'network', units: ['network_http', 'network_server'] },
  ];

  assert.deepEqual(nativeBuildInvocationsForComponentDelivery({
    moduleNames: ['numeric', 'network_http', 'network_server'],
    libraries,
  }), [
    { moduleNames: ['numeric'], args: ['--module', 'numeric'] },
    { moduleNames: ['network_http', 'network_server'], args: [
      '--modules', 'network_http,network_server', '--enable-network-native-provider-migration',
    ] },
  ]);
});
