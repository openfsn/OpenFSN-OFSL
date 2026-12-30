// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1-binary-unit-model
// 6 维目标支持度矩阵与 binaryUnit 全链路定向单测：覆盖解析/校验、矩阵门禁、binaryUnit 分组与跨边界拦截。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import {
  TARGET_SUPPORT_PLATFORMS,
  parseTargetSupportTags,
  resolveEffectiveTargetSupport,
  validateTargetSupportObject,
} from '@openfsn/ofsl-dsl-compiler';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { listUnitsByBinaryUnit, resolveModuleBinaryUnit } from '../../scripts/generator/load-sdk-targets.mjs';
import { analyzeModuleDependencyDag } from '../../scripts/quality/check-module-dependency-dag.mjs';
import { checkTargetSupportMatrix } from '../../scripts/quality/check-target-support-matrix.mjs';

const repoConfig = JSON.parse(readFileSync(resolve('config/module-dependency-dag.json'), 'utf8'));

test('6 维 @ofsl.target_support 注解解析、VIR-024 校验与过渡期缺省展开', () => {
  assert.deepEqual([...TARGET_SUPPORT_PLATFORMS], ['windows', 'linux', 'macos', 'web', 'android', 'ios']);

  const parseFailures = [];
  const parsed = parseTargetSupportTags(
    ['windows=supported linux=degraded linux_reason="依赖 glibc" macos=supported web=unsupported web_reason="浏览器不可用" android=gateway android_reason="走代理" ios=unsupported ios_reason="沙箱限制"'],
    'fixture.ofsl.ts',
    'Fixture',
    parseFailures,
  );
  assert.deepEqual(parseFailures, []);
  assert.deepEqual(parsed, {
    windows: 'supported',
    linux: 'degraded',
    linuxReason: '依赖 glibc',
    macos: 'supported',
    web: 'unsupported',
    webReason: '浏览器不可用',
    android: 'gateway',
    androidReason: '走代理',
    ios: 'unsupported',
    iosReason: '沙箱限制',
  });

  const validFailures = [];
  validateTargetSupportObject(parsed, 'targetSupport', validFailures);
  assert.deepEqual(validFailures, []);

  // 过渡期仅写 web 时其余 5 维默认解析为 supported
  const effective = resolveEffectiveTargetSupport({ web: 'degraded', webReason: 'OPFS 降级' });
  assert.equal(effective.windows, 'supported');
  assert.equal(effective.linux, 'supported');
  assert.equal(effective.macos, 'supported');
  assert.equal(effective.android, 'supported');
  assert.equal(effective.ios, 'supported');
  assert.equal(effective.web, 'degraded');

  // 非 supported 缺 reason 拦截；supported 冗余 reason 拦截；未知平台拦截
  for (const [badObj, expectedFragment] of [
    [{ web: 'supported', ios: 'unsupported' }, 'iosReason is required'],
    [{ web: 'supported', windows: 'supported', windowsReason: '冗余' }, 'windowsReason is not allowed when windows is supported'],
    [{ web: 'supported', harmony: 'supported' }, 'harmony is not allowed'],
    [{ web: 'supported', macos: 'invalid' }, 'macos must be supported, degraded, gateway or unsupported'],
  ]) {
    const f = [];
    validateTargetSupportObject(badObj, 'targetSupport', f);
    assert.ok(f.some((item) => item.includes(expectedFragment)), `预期包含 ${expectedFragment}，实际：${f.join(' | ')}`);
  }
});

test('checkTargetSupportMatrix 放行全仓 v2.1.0 单元且 strict-6d 全量通过并在缺失维度时拦截', () => {
  const modulesRegistry = JSON.parse(readFileSync(resolve('ofsl/registry/modules.json'), 'utf8'));
  const expectedUnits = Object.entries(modulesRegistry.modules ?? {}).filter(([unitName, entry]) => {
    const idlRel = entry?.idl ?? `ofsl/idl/${unitName}/${unitName}.json`;
    const idl = JSON.parse(readFileSync(resolve(idlRel), 'utf8'));
    return idl?.idlVersion === '2.1.0';
  }).length;
  assert.ok(expectedUnits >= 64, `预期全仓 v2.1.0 单元数 >= 64，实际：${expectedUnits}`);

  const transitional = checkTargetSupportMatrix({ strict6d: false });
  assert.deepEqual(transitional.failures, []);
  assert.equal(transitional.checkedUnits, expectedUnits);
  assert.ok(transitional.checkedFunctions > 0);

  const strict = checkTargetSupportMatrix({ strict6d: true });
  assert.deepEqual(strict.failures, []);
  assert.equal(strict.checkedUnits, expectedUnits);
});

test('resolveModuleBinaryUnit 与 listUnitsByBinaryUnit 支持未显式配置回退及多单元共享聚合', () => {
  const registry = {
    activeProfiles: ['crypto', 'crypto_hash', 'crypto_cipher'],
    modules: {
      crypto: { contractKind: 'module', idl: 'ofsl/idl/crypto/crypto.json', sdkSurface: 'Crypto', sdkTargets: ['ts'], matrix: {}, build: { wasm: 'cmake', native: 'cmake' } },
      crypto_hash: { contractKind: 'module', binaryUnit: 'crypto_core', idl: 'ofsl/idl/crypto/crypto.json', sdkSurface: 'CryptoHash', sdkTargets: ['ts'], matrix: {}, build: { wasm: 'cmake', native: 'cmake' } },
      crypto_cipher: { contractKind: 'module', binaryUnit: 'crypto_core', idl: 'ofsl/idl/crypto/crypto.json', sdkSurface: 'CryptoCipher', sdkTargets: ['ts'], matrix: {}, build: { wasm: 'cmake', native: 'cmake' } },
    },
    sdkCompositions: {},
  };
  assert.equal(resolveModuleBinaryUnit('crypto', { registry }), 'crypto');
  assert.equal(resolveModuleBinaryUnit('crypto_hash', { registry }), 'crypto_core');
  assert.equal(resolveModuleBinaryUnit('crypto_cipher', { registry }), 'crypto_core');
  assert.deepEqual(listUnitsByBinaryUnit('crypto_core', { registry }), ['crypto_cipher', 'crypto_hash']);
  assert.deepEqual(listUnitsByBinaryUnit('crypto', { registry }), ['crypto']);
});

test('DAG 门禁与 VerifyIR 识别同 binaryUnit 协作与跨 binaryUnit 禁止边界', () => {
  const registry = {
    activeProfiles: ['crypto_hash', 'crypto_cipher', 'storage'],
    modules: {
      crypto_hash: { contractKind: 'module', binaryUnit: 'crypto_core', idl: 'a', sdkSurface: 'CryptoHash', sdkTargets: ['ts'], matrix: {}, build: { wasm: 'cmake', native: 'cmake' } },
      crypto_cipher: { contractKind: 'module', binaryUnit: 'crypto_core', idl: 'b', sdkSurface: 'CryptoCipher', sdkTargets: ['ts'], matrix: {}, build: { wasm: 'cmake', native: 'cmake' } },
      storage: { contractKind: 'module', binaryUnit: 'storage', idl: 'c', sdkSurface: 'Storage', sdkTargets: ['ts'], matrix: {}, build: { wasm: 'cmake', native: 'cmake' } },
    },
    sdkCompositions: {},
  };

  const config = {
    ...repoConfig,
    layers: {
      ...repoConfig.layers,
      'core/crypto_hash': 1,
      'core/crypto_cipher': 1,
    },
    frozenLegacyFileEdges: [],
  };

  // 同 binaryUnit 受控协作在显式开启时放行，跨 binaryUnit C API 头引用必须拦截
  const files = new Map([
    ['cpp/core/crypto_cipher/cipher_internal.h', '#pragma once\n'],
    ['cpp/core/crypto_hash/hash.cpp', '#include "../crypto_cipher/cipher_internal.h"\n'],
    ['cpp/c_api/ofsn_storage.h', '#pragma once\n'],
    ['cpp/core/crypto_hash/cross_bin.cpp', '#include <ofsn_storage.h>\n'],
  ]);
  const resDefault = analyzeModuleDependencyDag(files, config, { modulesRegistry: registry });
  assert.ok(resDefault.findings.some((f) => f.includes('同 binaryUnit 受控协作边未在 DAG 白名单登记')));
  assert.ok(resDefault.findings.some((f) => f.includes('禁止跨 binaryUnit 包含他人公开 C API 头')));

  const resCollab = analyzeModuleDependencyDag(
    new Map([
      ['cpp/core/crypto_cipher/cipher_internal.h', '#pragma once\n'],
      ['cpp/core/crypto_hash/hash.cpp', '#include "../crypto_cipher/cipher_internal.h"\n'],
    ]),
    { ...config, allowSameBinaryUnitCollaboration: true },
    { modulesRegistry: registry },
  );
  assert.deepEqual(resCollab.findings, []);
  assert.equal(resCollab.checkedSameBinaryUnitEdges, 1);

  // VerifyIR binaryUnit 跨单元句柄边界钩子
  const irFailures = [];
  const ir = {
    irVersion: '2.1',
    module: 'crypto_hash',
    namespace: 'ofsl.crypto_hash',
    permissionDefinitions: [],
    types: {
      ForeignHandle: {
        kind: 'resource',
        _originUnit: 'storage',
        lifecycle: { create: 'open', destroy: 'close' },
        action: 'add',
        exposure: 'portable_api',
        publicOwner: 'crypto_hash.ForeignHandle',
        resourceCapability: 'linearized',
        threadSafe: true,
      },
    },
    errors: { values: [] },
    services: {
      CryptoHash: {
        attributes: { targetSupport: { web: 'supported' } },
        functions: {
          open: {
            action: 'add',
            exposure: 'portable_api',
            publicOwner: 'crypto_hash.ForeignHandle',
            publicSubject: 'foreign_handle',
            publicVerb: 'open',
            cSymbol: 'ofsn_hash_foreign_handle_open',
            publicMethod: 'open',
            params: [],
            returns: { type: 'ForeignHandle' },
            errors: [],
            resource_result: { relation: 'independent', dependencies: [] },
            attributes: { async: false, requires: { all: [] }, thread_safe: true, targetSupport: { web: 'supported' } },
          },
          close: {
            action: 'add',
            exposure: 'native_runtime_abi',
            publicOwner: 'crypto_hash.ForeignHandle',
            publicSubject: null,
            publicVerb: null,
            cSymbol: 'ofsn_hash_foreign_handle_destroy',
            publicMethod: 'dispose',
            params: [{ name: 'handle', type: { type: 'ForeignHandle' } }],
            returns: { type: 'void' },
            errors: [],
            attributes: { async: false, requires: { all: [] }, thread_safe: true, targetSupport: { web: 'supported' } },
          },
        },
      },
    },
    _canonicalized: true,
  };
  verifyIr(ir, { functions: [] }, irFailures, 'v2', { modulesRegistry: registry });
  assert.ok(
    irFailures.some((item) => item.includes('[VIR-008]') && item.includes('binaryUnit boundary')),
    `预期触发跨 binaryUnit 句柄边界 VIR-008，实际：${irFailures.join(' | ')}`,
  );
});
