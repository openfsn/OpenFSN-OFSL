import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const networkProviderLockPath = resolve(root, 'third_party', 'network-provider-dependencies.json');
const networkProviderLock = readNetworkProviderLock(networkProviderLockPath);

export const NETWORK_NATIVE_PROVIDER_DEPENDENCIES = Object.freeze(networkProviderLock.dependencies);

const NETWORK_NATIVE_PROVIDER_STATIC_ARCHIVES = Object.freeze({
  libuv: Object.freeze(['ofsl_network_libuv']),
  libcurl: Object.freeze(['ofsl_network_libcurl']),
  llhttp: Object.freeze(['ofsl_llhttp']),
  nghttp2: Object.freeze(['ofsl_nghttp2']),
  nghttp3: Object.freeze(['ofsl_nghttp3']),
  ngtcp2: Object.freeze(['ofsl_ngtcp2_crypto_boringssl', 'ofsl_ngtcp2']),
  'aws-lc': Object.freeze(['ofsl_awslc_ssl', 'ofsl_awslc_crypto']),
});
const NETWORK_NATIVE_PROVIDER_LINK_ORDER = Object.freeze([
  'libuv',
  'libcurl',
  'llhttp',
  'nghttp2',
  'nghttp3',
  'ngtcp2',
  'aws-lc',
]);
const NETWORK_NATIVE_PROVIDER_SHARED_RUNTIME_DEPENDENCIES = Object.freeze([
  'aws-lc',
  'libcurl',
  'libuv',
  'llhttp',
  'nghttp2',
  'nghttp3',
  'ngtcp2',
]);

export const COMPRESSION_THIRD_PARTY_TARGETS = Object.freeze({
  zlib: 'ofsl_zlib',
  bzip2: 'ofsl_bzip2',
  xz: 'ofsl_liblzma',
  brotli: 'ofsl_brotli',
  zstd: 'ofsl_zstd',
});

const NETWORK_NATIVE_PROVIDER_BACKENDS = Object.freeze({
  'network_dns/resolve': Object.freeze(['libuv']),
  'network_tcp/client': Object.freeze(['libuv', 'aws-lc']),
  'network_udp/socket': Object.freeze(['libuv']),
  'network_quic/transport': Object.freeze(['libuv', 'ngtcp2', 'aws-lc']),
  'network_http/client': Object.freeze(['libuv', 'libcurl', 'nghttp2', 'nghttp3', 'ngtcp2', 'aws-lc']),
  'network_websocket/client': Object.freeze(['libuv', 'libcurl', 'nghttp2', 'aws-lc']),
  'network_server/tcp_listener': Object.freeze(['libuv', 'aws-lc']),
  'network_server/http_listener': Object.freeze(['libuv', 'llhttp', 'nghttp2', 'nghttp3', 'ngtcp2', 'aws-lc']),
  'network_server/websocket_listener': Object.freeze(['libuv', 'llhttp', 'aws-lc']),
  'network_tls/client': Object.freeze(['libuv', 'aws-lc']),
});

export const NETWORK_UNIT_BACKENDS = Object.freeze({
  network_capability: Object.freeze([]),
  network_cidr: Object.freeze([]),
  network_dns: Object.freeze(['resolve']),
  network_tcp: Object.freeze(['client']),
  network_tls: Object.freeze(['client']),
  network_udp: Object.freeze(['socket']),
  network_quic: Object.freeze(['transport']),
  network_http: Object.freeze(['client']),
  network_websocket: Object.freeze(['client']),
  network_server: Object.freeze(['tcp_listener', 'http_listener', 'websocket_listener']),
});

export function isNetworkNativeProviderUnit(moduleName) {
  return typeof moduleName === 'string' && Object.hasOwn(NETWORK_UNIT_BACKENDS, moduleName);
}

export function resolveNetworkNativeProviderDependencies(unit, backend) {
  assert.equal(typeof unit, 'string', 'Native Network unit 必须是字符串');
  assert.equal(typeof backend, 'string', 'Native Network backend 必须是字符串');
  const dependencies = NETWORK_NATIVE_PROVIDER_BACKENDS[`${unit}/${backend}`];
  assert.ok(dependencies, `不支持的 Native Network Provider backend：${unit}/${backend}`);
  return Object.freeze([...dependencies]);
}

export function resolveNetworkNativeProviderStaticArchives(dependencyIds) {
  assert.ok(Array.isArray(dependencyIds), 'Native Network Provider 依赖集合必须是数组');
  const requested = new Set(dependencyIds);
  for (const dependencyId of requested) {
    assert.ok(Object.hasOwn(NETWORK_NATIVE_PROVIDER_STATIC_ARCHIVES, dependencyId),
      `不支持的 Native Network Provider 静态归档：${dependencyId}`);
  }
  return Object.freeze(NETWORK_NATIVE_PROVIDER_LINK_ORDER
    .filter((dependencyId) => requested.has(dependencyId))
    .flatMap((dependencyId) => NETWORK_NATIVE_PROVIDER_STATIC_ARCHIVES[dependencyId]));
}

const BOTAN_REQUIRED_MODULES = new Set([
  'crypto_primitives',
  'crypto_symmetric',
  'crypto_asymmetric',
  'crypto_stream',
  'crypto_gm',
  'crypto_pqc',
  'crypto_x509',
  'crypto_otp',
  'crypto_jose',
  'storage',
  'device_biometrics',
  'hardware_keystore',
]);

export function createModuleThirdPartyBuildPlan(moduleNames) {
  assert.ok(Array.isArray(moduleNames) && moduleNames.length > 0, 'module-set 不得为空');
  const botanRequired = moduleNames.some((moduleName) => BOTAN_REQUIRED_MODULES.has(moduleName));
  const requiredNetworkDependencies = new Set();
  const privateNetworkBuildDependencies = new Set();
  for (const moduleName of moduleNames) {
    if (moduleName.startsWith('network_')) {
      assert.ok(isNetworkNativeProviderUnit(moduleName), `不支持的 Native Network Provider unit：${moduleName}`);
    }
    for (const backend of NETWORK_UNIT_BACKENDS[moduleName] ?? []) {
      for (const dependency of resolveNetworkNativeProviderDependencies(moduleName, backend)) {
        requiredNetworkDependencies.add(dependency);
      }
    }
    if (moduleName.startsWith('network_') && moduleName !== 'network_capability' && moduleName !== 'network_cidr') {
      for (const dependency of NETWORK_NATIVE_PROVIDER_SHARED_RUNTIME_DEPENDENCIES) {
        privateNetworkBuildDependencies.add(dependency);
      }
    }
  }

  const plan = {
    botan: botanRequired,
  };
  if (moduleNames.some((moduleName) => moduleName.startsWith('network_'))) {
    // WHY：保持已有构建计划的可序列化字段不变，迁移锁仅供 Native Provider 配置路径消费。
    Object.defineProperty(plan, 'networkProvider', {
      value: Object.freeze({
        required: Object.freeze([...requiredNetworkDependencies].sort()),
        privateBuildRequired: Object.freeze([...privateNetworkBuildDependencies].sort()),
      }),
    });
  }
  if (moduleNames.includes('compression') || moduleNames.includes('compression_xz_bzip2') || moduleNames.includes('archive')) {
    const requiredSet = new Set();
    const cmakeTargetSet = new Set();
    if (moduleNames.includes('compression')) {
      requiredSet.add('zlib');
      cmakeTargetSet.add('ofsl_zlib');
    }
    if (moduleNames.includes('compression_xz_bzip2')) {
      for (const item of ['brotli', 'bzip2', 'xz', 'zstd']) requiredSet.add(item);
      for (const target of ['ofsl_bzip2', 'ofsl_liblzma', 'ofsl_brotli', 'ofsl_zstd']) cmakeTargetSet.add(target);
    }
    if (moduleNames.includes('archive')) {
      for (const item of ['zlib', 'bzip2', 'xz', 'zstd']) requiredSet.add(item);
      for (const target of ['ofsl_zlib', 'ofsl_bzip2', 'ofsl_liblzma', 'ofsl_zstd']) cmakeTargetSet.add(target);
    }
    const required = [...requiredSet].sort();
    const cmakeTargets = [...cmakeTargetSet];
    // WHY：compression 仅绑 ofsl_zlib，compression_xz_bzip2 与 archive 按需绑对应 Layer 0 静态压缩库。
    Object.defineProperty(plan, 'compressionCodecs', {
      value: Object.freeze({
        required: Object.freeze(required),
        cmakeTargets: Object.freeze(cmakeTargets),
      }),
    });
  }
  return Object.freeze(plan);
}

function readNetworkProviderLock(path) {
  const parsed = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(parsed.schema, 'ofsl.network-native-provider.dependencies@1', 'Native Network Provider 锁 schema 非法');
  assert.ok(parsed.dependencies && typeof parsed.dependencies === 'object', 'Native Network Provider 锁缺少 dependencies');
  for (const [id, dependency] of Object.entries(parsed.dependencies)) {
    assert.equal(dependency.id, id, `Native Network Provider 锁 id 不匹配：${id}`);
    for (const field of ['version', 'sourceUrl', 'licenseSpdx', 'noticeFile', 'vendorMarker', 'cmakeTarget']) {
      assert.equal(typeof dependency[field], 'string', `Native Network Provider 锁缺少 ${id}.${field}`);
      assert.ok(dependency[field].length > 0, `Native Network Provider 锁 ${id}.${field} 不得为空`);
    }
    assert.match(dependency.sourceUrl, /^https:\/\//, `Native Network Provider 锁 ${id}.sourceUrl 必须是 HTTPS`);
    const hasSha256 = typeof dependency.sourceSha256 === 'string' && /^[0-9a-f]{64}$/.test(dependency.sourceSha256);
    const hasCommit = typeof dependency.commit === 'string' && /^[0-9a-f]{40}$/.test(dependency.commit);
    assert.equal(hasSha256 || hasCommit, true,
      `Native Network Provider 锁 ${id} 必须声明有效 sourceSha256 或 commit`);
    assert.match(dependency.vendorMarker, /^[a-z0-9_-]+\/\.ofsl-vendor-marker\.json$/, `Native Network Provider 锁 ${id}.vendorMarker 非法`);
    assert.equal(dependency.staticLink, true, `Native Network Provider 锁 ${id} 必须静态链接`);
    assert.equal(Object.hasOwn(dependency, 'patchPath'), true,
      `Native Network Provider 锁必须显式声明 ${id}.patchPath（无补丁使用 null）`);
    assert.equal(Object.hasOwn(dependency, 'patchSha256'), true,
      `Native Network Provider 锁必须显式声明 ${id}.patchSha256（无补丁使用 null）`);
    const hasNoPatch = dependency.patchPath === null && dependency.patchSha256 === null;
    assert.equal(
      hasNoPatch || (typeof dependency.patchPath === 'string' && typeof dependency.patchSha256 === 'string'),
      true,
      `Native Network Provider 锁 ${id} 的本地补丁字段必须同时为 null 或有效路径与 hash`,
    );
    if (!hasNoPatch) {
      assert.match(dependency.patchPath, /^third_party\/[a-z0-9_-]+\/patches\/[a-z0-9._-]+\.patch$/, `Native Network Provider 锁 ${id}.patchPath 非法`);
      assert.match(dependency.patchSha256, /^[0-9a-f]{64}$/, `Native Network Provider 锁 ${id}.patchSha256 非法`);
    }
  }
  return parsed;
}
