// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-oss-cmake
// 校验 Native Network Provider 构建计划与 AWS-LC + llhttp + nghttp2/ngtcp2/nghttp3 依赖锁一致性。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import * as thirdPartyBuildPlan from '../../scripts/cmake/module-third-party-build-plan.mjs';

const { createModuleThirdPartyBuildPlan } = thirdPartyBuildPlan;
const repoRoot = resolve(import.meta.dirname, '../..');

test('非 crypto 非 network module-set 不得注入第三方密码后端', () => {
  const plan = createModuleThirdPartyBuildPlan(['foundation']);
  assert.equal(plan.botan, false);
  assert.equal(Object.hasOwn(plan, 'mbedtls'), false);
  assert.equal(Object.hasOwn(plan, 'networkProvider'), false);
});

test('Network unit 的迁移计划声明逻辑 Provider 与共享 runtime 的完整私有依赖', () => {
  const sharedRuntimeDependencies = ['aws-lc', 'libcurl', 'libuv', 'llhttp', 'nghttp2', 'nghttp3', 'ngtcp2'];
  for (const [modules, expectedDependencies, expectedPrivateBuildDependencies] of [
    [['network_capability'], [], []],
    [['network_dns'], ['libuv'], sharedRuntimeDependencies],
    [['network_tcp'], ['aws-lc', 'libuv'], sharedRuntimeDependencies],
    [['network_udp'], ['libuv'], sharedRuntimeDependencies],
    [['network_quic'], ['aws-lc', 'libuv', 'ngtcp2'], sharedRuntimeDependencies],
    [['network_http', 'network_websocket'], ['aws-lc', 'libcurl', 'libuv', 'nghttp2', 'nghttp3', 'ngtcp2'], sharedRuntimeDependencies],
    [['network_server'], ['aws-lc', 'libuv', 'llhttp', 'nghttp2', 'nghttp3', 'ngtcp2'], sharedRuntimeDependencies],
  ]) {
    const plan = createModuleThirdPartyBuildPlan(modules);
    assert.equal(plan.botan, false);
    assert.equal(Object.hasOwn(plan, 'mbedtls'), false);
    assert.deepEqual(plan.networkProvider.required, expectedDependencies,
      `${modules.join(',')} 的迁移计划必须显式声明固定 Provider 依赖`);
    assert.deepEqual(plan.networkProvider.privateBuildRequired, expectedPrivateBuildDependencies,
      `${modules.join(',')} 的共享 Native runtime 必须声明完整私有 Provider 构建依赖`);
  }
});

test('包含 crypto 单元的 module-set 保留既有第三方密码后端', () => {
  for (const modules of [['crypto_primitives'], ['foundation', 'crypto_primitives'], ['crypto_gm'], ['crypto_pqc'], ['crypto_x509']]) {
    const plan = createModuleThirdPartyBuildPlan(modules);
    assert.equal(plan.botan, true);
    assert.equal(Object.hasOwn(plan, 'mbedtls'), false);
  }
});

test('Native Network Provider 依赖锁按 unit/backend 固定来源、provenance、许可证、marker 与静态 target', () => {
  assert.equal(typeof thirdPartyBuildPlan.resolveNetworkNativeProviderDependencies, 'function',
    '构建计划必须导出 Native Network unit/backend 依赖解析器');
  assert.equal(typeof thirdPartyBuildPlan.NETWORK_NATIVE_PROVIDER_DEPENDENCIES, 'object',
    '构建计划必须导出 Native Network 固定依赖锁');

  const expectedDependencies = [
    ['network_dns', 'resolve', ['libuv']],
    ['network_tcp', 'client', ['libuv', 'aws-lc']],
    ['network_udp', 'socket', ['libuv']],
    ['network_quic', 'transport', ['libuv', 'ngtcp2', 'aws-lc']],
    ['network_server', 'tcp_listener', ['libuv', 'aws-lc']],
    ['network_http', 'client', ['libuv', 'libcurl', 'nghttp2', 'nghttp3', 'ngtcp2', 'aws-lc']],
    ['network_websocket', 'client', ['libuv', 'libcurl', 'nghttp2', 'aws-lc']],
    ['network_server', 'http_listener', ['libuv', 'llhttp', 'nghttp2', 'nghttp3', 'ngtcp2', 'aws-lc']],
    ['network_server', 'websocket_listener', ['libuv', 'llhttp', 'aws-lc']],
  ];
  for (const [unit, backend, dependencies] of expectedDependencies) {
    assert.deepEqual(
      thirdPartyBuildPlan.resolveNetworkNativeProviderDependencies(unit, backend),
      dependencies,
      `${unit}/${backend} 必须解析到唯一固定 Provider 依赖集合`,
    );
  }
  assert.throws(
    () => thirdPartyBuildPlan.resolveNetworkNativeProviderDependencies('network_dns', 'http_listener'),
    /不支持|unsupported/i,
    '未知 unit/backend 组合不得猜测或回退到其他 Provider',
  );
  assert.throws(
    () => createModuleThirdPartyBuildPlan(['network_unknown']),
    /不支持|unsupported/i,
    '未知 Network unit 不得被当作零依赖 Provider 计划放行',
  );

  const lock = thirdPartyBuildPlan.NETWORK_NATIVE_PROVIDER_DEPENDENCIES;
  assert.deepEqual(Object.keys(lock).sort(), ['aws-lc', 'libcurl', 'libuv', 'llhttp', 'nghttp2', 'nghttp3', 'ngtcp2']);
  for (const [id, dependency] of Object.entries(lock)) {
    assert.equal(dependency.id, id, `${id} 锁记录必须自描述`);
    assert.match(dependency.version, /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/,
      `${id} 必须固定完整版本`);
    assert.match(dependency.sourceUrl, /^https:\/\//, `${id} 必须固定 HTTPS 来源`);
    const hasSha256 = typeof dependency.sourceSha256 === 'string' && /^[a-f0-9]{64}$/i.test(dependency.sourceSha256);
    const hasCommit = typeof dependency.commit === 'string' && /^[a-f0-9]{40}$/i.test(dependency.commit);
    assert.equal(hasSha256 || hasCommit, true, `${id} 必须固定源码 SHA-256 或 commit`);
    assert.match(dependency.licenseSpdx, /^[A-Za-z0-9.+-]+(?:\s+(?:AND|OR)\s+[A-Za-z0-9.+-]+)*$/,
      `${id} 必须声明 SPDX 许可证`);
    assert.match(dependency.noticeFile, /\S/, `${id} 必须声明 NOTICE 或许可证文件`);
    assert.match(dependency.vendorMarker, /^[A-Za-z0-9._/-]+$/, `${id} 必须声明受管 vendor marker`);
    assert.match(dependency.cmakeTarget, /\S/, `${id} 必须声明私有 CMake target`);
    assert.equal(dependency.staticLink, true, `${id} 必须在本迁移中静态链接`);
    assert.equal(Object.hasOwn(dependency, 'patchPath'), true, `${id} 必须显式声明 patchPath`);
    assert.equal(Object.hasOwn(dependency, 'patchSha256'), true, `${id} 必须显式声明 patchSha256`);
    const markerPath = resolve(repoRoot, 'third_party', dependency.vendorMarker);
    assert.equal(existsSync(markerPath), true, `${id} marker 必须存在`);
    const marker = JSON.parse(readFileSync(markerPath, 'utf8'));
    const provenanceField = hasSha256 ? 'sourceSha256' : 'commit';
    for (const field of ['id', 'version', 'sourceUrl', provenanceField, 'licenseSpdx', 'noticeFile', 'cmakeTarget', 'staticLink', 'patchPath', 'patchSha256']) {
      assert.deepEqual(marker[field], dependency[field], `${id} marker.${field} 必须与锁一致`);
    }
    if (dependency.patchPath === null) {
      assert.equal(dependency.patchSha256, null, `${id} 无补丁必须显式使用 null hash`);
    } else {
      const patchPath = resolve(repoRoot, dependency.patchPath);
      assert.equal(existsSync(patchPath), true, `${id} 已声明补丁必须存在`);
      const actualPatchSha256 = createHash('sha256').update(readFileSync(patchPath)).digest('hex');
      assert.equal(actualPatchSha256, dependency.patchSha256, `${id} 补丁 hash 必须与锁一致`);
    }
  }

  const nativePlan = createModuleThirdPartyBuildPlan([
    'network_capability', 'network_dns', 'network_tcp', 'network_udp', 'network_quic',
    'network_http', 'network_websocket', 'network_server',
  ]);
  assert.deepEqual(
    nativePlan.networkProvider.required,
    ['aws-lc', 'libcurl', 'libuv', 'llhttp', 'nghttp2', 'nghttp3', 'ngtcp2'],
    '实际 build plan 必须消费固定依赖锁，而非仅由测试读取锁表',
  );

  assert.equal(typeof thirdPartyBuildPlan.resolveNetworkNativeProviderStaticArchives, 'function',
    '交付链必须从同一 Provider 计划解析静态归档，而不是在 package config 另写依赖表');
  assert.deepEqual(
    thirdPartyBuildPlan.resolveNetworkNativeProviderStaticArchives(['libuv']),
    ['ofsl_network_libuv'],
  );
  assert.deepEqual(
    thirdPartyBuildPlan.resolveNetworkNativeProviderStaticArchives(['libcurl', 'libuv', 'nghttp2', 'nghttp3', 'ngtcp2', 'aws-lc']),
    [
      'ofsl_network_libuv', 'ofsl_network_libcurl', 'ofsl_nghttp2', 'ofsl_nghttp3',
      'ofsl_ngtcp2_crypto_boringssl', 'ofsl_ngtcp2', 'ofsl_awslc_ssl', 'ofsl_awslc_crypto',
    ],
    'HTTP/WebSocket 必须交付 libuv、libcurl、nghttp2、nghttp3、ngtcp2 与 AWS-LC 完整静态闭包且按链接顺序排列',
  );
  assert.deepEqual(
    thirdPartyBuildPlan.resolveNetworkNativeProviderStaticArchives(['llhttp', 'libuv', 'nghttp2', 'nghttp3', 'ngtcp2', 'aws-lc']),
    [
      'ofsl_network_libuv', 'ofsl_llhttp', 'ofsl_nghttp2', 'ofsl_nghttp3',
      'ofsl_ngtcp2_crypto_boringssl', 'ofsl_ngtcp2', 'ofsl_awslc_ssl', 'ofsl_awslc_crypto',
    ],
    'Server 必须交付 libuv、llhttp、nghttp2、nghttp3、ngtcp2 与 AWS-LC 完整静态闭包',
  );
  assert.throws(
    () => thirdPartyBuildPlan.resolveNetworkNativeProviderStaticArchives(['system_curl']),
    /不支持|unsupported/i,
    '交付链不得为未知依赖回退到系统库',
  );
});
