// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics
// error-registry 动态 SSOT 与 RFC-0056 扩展输出目标布局定向单测。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { repoRoot, validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';
import {
  normalizeOfslOutputTarget,
  OFSL_EXTENDED_OUTPUT_TARGETS,
  resolveOfslLayoutPath,
  resolveOfslOutputLayout,
} from '../../scripts/lib/ofsl-output-layout.mjs';
import {
  ALL_TARGET_SUPPORT_PLATFORMS,
  assertOfslBuildPlatformSelection,
  classifyOfslBuildPlatform,
  EXTENDED_BUILD_PLATFORMS,
  REQUIRED_BUILD_PLATFORMS,
} from '../../scripts/lib/ofslBuildPlatforms.mjs';
import { validateErrorRegistry } from '../../scripts/quality/check-error-registry.mjs';

const errorSchema = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/schema/error-registry.v1.schema.json'), 'utf8'));
const errorRegistry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/errors.json'), 'utf8'));
const modulesRegistry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
const foundationIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/foundation/foundation.json'), 'utf8'));
const packageSchema = JSON.parse(readFileSync(resolve(repoRoot, 'packages/package-config/schema/openfsn-package.v1.schema.json'), 'utf8'));
const rootPackageConfig = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));

test('error-registry.v1.schema.json 解除 26 模块硬编码并校验现役 errors.json', () => {
  assert.equal(errorSchema.properties.modules.required, undefined);
  assert.equal(errorSchema.properties.modules.propertyNames.pattern, '^[a-z][a-z0-9_]{0,63}$');
  assert.deepEqual(validateJsonAgainstSchema(errorRegistry, errorSchema), []);
  assert.deepEqual(
    validateErrorRegistry({ registry: errorRegistry, modulesRegistry, foundationIdl }),
    [],
  );
});

test('validateErrorRegistry 支持 Wave 2 新增拆分子单元且不依赖硬编码模块清单', () => {
  const nextModules = structuredClone(modulesRegistry);
  nextModules.modules.wave2_split_probe = {
    contractKind: 'module',
    idl: 'ofsl/idl/wave2_split_probe/wave2_split_probe.json',
  };
  const nextErrors = structuredClone(errorRegistry);
  nextErrors.modules.wave2_split_probe = { base: 90000, range: [-90000, -90999] };

  assert.deepEqual(validateJsonAgainstSchema(nextErrors, errorSchema), []);
  assert.deepEqual(
    validateErrorRegistry({
      registry: nextErrors,
      modulesRegistry: nextModules,
      foundationIdl,
      readIdl: (idlPath) => (
        idlPath === 'ofsl/idl/wave2_split_probe/wave2_split_probe.json'
          ? { errors: { values: [{ name: 'PROBE_INVALID_KEY', value: 1 }] } }
          : JSON.parse(readFileSync(resolve(repoRoot, idlPath), 'utf8'))
      ),
    }),
    [],
  );
});

test('validateErrorRegistry 拦截段重叠、错误步长、越界错误码与 reserved 冲突', () => {
  const overlap = structuredClone(errorRegistry);
  overlap.modules.crypto_gm.base = 24000;
  overlap.modules.crypto_gm.range = [-24000, -24999];
  assert.match(
    validateErrorRegistry({ registry: overlap, modulesRegistry, foundationIdl }).join('\n'),
    /collides|overlap/,
  );

  const badStep = structuredClone(errorRegistry);
  badStep.modules.crypto_primitives.base = 1500;
  badStep.modules.crypto_primitives.range = [-1500, -2499];
  assert.match(
    validateErrorRegistry({ registry: badStep, modulesRegistry, foundationIdl }).join('\n'),
    /multiple of 1000/,
  );

  const reservedConflict = structuredClone(errorRegistry);
  reservedConflict.reserved = [
    { name: 'OFSN_ERR_CONFLICT', code: -1001, status: 'proposed', rfc: 'RFC-0056', message: 'conflict' },
  ];
  assert.match(
    validateErrorRegistry({ registry: reservedConflict, modulesRegistry, foundationIdl }).join('\n'),
    /conflicts with active module crypto_primitives/,
  );
});

test('RFC-0056 扩展输出目标布局、平台分层与 package schema 目录键兼容', () => {
  assert.deepEqual(REQUIRED_BUILD_PLATFORMS, ['web', 'windows', 'linux']);
  assert.deepEqual(EXTENDED_BUILD_PLATFORMS, ['macos', 'android', 'ios']);
  assert.deepEqual(ALL_TARGET_SUPPORT_PLATFORMS, ['windows', 'linux', 'macos', 'web', 'android', 'ios']);
  assert.equal(classifyOfslBuildPlatform('linux').tier, 'required');
  assert.equal(classifyOfslBuildPlatform('android').tier, 'extended');
  assert.equal(classifyOfslBuildPlatform('android').buildSupported, false);
  assert.deepEqual(
    assertOfslBuildPlatformSelection({ config: { build: { platforms: ['web', 'windows', 'linux', 'macos'] } } }, { completeDelivery: true, hostPlatform: 'win32' }),
    ['web', 'windows'],
  );
  assert.throws(
    () => assertOfslBuildPlatformSelection({ config: { build: { platforms: ['web', 'windows', 'android'] } } }, { completeDelivery: true, hostPlatform: 'win32' }),
    /不支持配置平台/u,
  );

  assert.deepEqual(OFSL_EXTENDED_OUTPUT_TARGETS, ['android-arm64', 'ios-arm64']);
  assert.equal(normalizeOfslOutputTarget('android'), 'android-arm64');
  assert.equal(normalizeOfslOutputTarget('ios'), 'ios-arm64');
  assert.equal(normalizeOfslOutputTarget('macos'), 'macos-arm64');
  assert.equal(normalizeOfslOutputTarget('windows'), 'windows');

  const outputBaseRoot = resolve(repoRoot, 'temp', 'rfc0056-layout-check');
  for (const invalidTarget of ['../outside', 'windows', 'portable/other', 'web-wasm32', 'web-wasm64']) {
    assert.throws(() => resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot, outputTarget: invalidTarget }), /target|目标/u);
  }
  for (const [input, expectedTarget, expectedReleasePlatform] of [
    ['android-arm64', 'android-arm64', 'android-arm64'],
    ['ios-arm64', 'ios-arm64', 'ios-arm64'],
    ['android', 'android-arm64', 'android-arm64'],
    ['ios', 'ios-arm64', 'ios-arm64'],
    ['macos', 'macos-arm64', 'darwin-arm64'],
  ]) {
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot, outputTarget: input });
    assert.equal(layout.paths.outputTarget, expectedTarget);
    assert.equal(
      resolveOfslLayoutPath(layout, `dist/native/${expectedReleasePlatform}/build/native/crypto/libofsl_crypto.so`),
      resolve(layout.paths.libraries, 'native', expectedReleasePlatform, 'crypto/libofsl_crypto.so'),
    );
  }

  const pkgWithExtendedTargets = structuredClone(rootPackageConfig);
  pkgWithExtendedTargets.directories.output.targets = {
    'android-arm64': 'dist-mobile/android',
    'ios-arm64': 'dist-mobile/ios',
  };
  assert.deepEqual(validateJsonAgainstSchema(pkgWithExtendedTargets, packageSchema), []);
});
