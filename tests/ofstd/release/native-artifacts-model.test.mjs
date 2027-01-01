import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { loadOfslPackagePlan } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';

import {
  REQUIRED_NATIVE_RUNTIME_PLATFORMS,
  expectedNativeArtifactSpecs,
  inspectNativeArtifacts,
  nativeReceiptPath,
  validateRequiredNativeReleaseReceipts,
  validateNativeReleaseReceipt,
} from '../../../scripts/release/lib/native-artifacts.mjs';

const UNITS = ['foundation', 'numeric'];
const COMMIT = 'a'.repeat(40);
const HASH = 'b'.repeat(64);
const rootDir = resolve(import.meta.dirname, '../../..');
const bothConfig = JSON.parse(readFileSync(resolve(rootDir, 'openfsn.package.json'), 'utf8'));
bothConfig.extensions['openfsn.ofsl'].options.native = { defaultLinkage: 'both' };
const bothPlan = loadOfslPackagePlan({ rootDir, config: bothConfig });
const fixtureStaticClosures = Object.fromEntries(['foundation', 'numeric', 'network_capability'].map((unit) => [unit, {
  format: 'ofsl.native-static-link.v1', library: unit, units: [unit], systemLibraries: [],
  archives: unit === 'foundation' ? [] : [{ target: 'ofsl_runtime', path: 'dependencies/ofsl_runtime/ofsl_runtime.lib' }],
}]));

test('expectedNativeArtifactSpecs 由 OFSTD units 推导当前平台纯 C ABI native 与 Header-Only C++ SDK 头文件', () => {
  const specs = expectedNativeArtifactSpecs({
    units: UNITS,
    platform: 'win32',
    arch: 'x64',
    packagePlan: bothPlan,
    staticLinkClosures: fixtureStaticClosures,
  });
  const nativePaths = specs.filter((spec) => spec.kind === 'native').map((spec) => spec.path);
  assert.deepEqual(nativePaths, [
    'build/native/foundation/ofsl_foundation.dll',
    'build/native/foundation/ofsl_foundation.lib',
    'build/native/foundation/ofsl_foundation_static.lib',
    'build/native/foundation/ofsl_foundation_static.link.json',
    'build/native/numeric/ofsl_numeric.dll',
    'build/native/numeric/ofsl_numeric.lib',
    'build/native/numeric/ofsl_numeric_static.lib',
    'build/native/numeric/ofsl_numeric_static.link.json',
    'build/native/dependencies/ofsl_runtime/ofsl_runtime.lib',
  ]);
  const sdkSpecs = specs.filter((spec) => spec.kind === 'sdk');
  const sdkPaths = sdkSpecs.map((spec) => spec.path);
  for (const required of [
    'dist/cpp_sdk/foundation/Capability.hpp',
    'dist/cpp_sdk/foundation/Foundation.hpp',
    'dist/cpp_sdk/foundation/SecureRandom.hpp',
    'dist/cpp_sdk/foundation/Status.hpp',
    'dist/cpp_sdk/foundation/Version.hpp',
    'dist/cpp_sdk/numeric/Numeric.hpp',
    'dist/cpp_sdk/numeric/NumericTypes.hpp',
  ]) {
    assert.ok(sdkPaths.includes(required), `缺少 Header-Only C++ SDK 头文件：${required}`);
  }
  assert.ok(sdkSpecs.every((spec) => spec.role === 'cpp-sdk-header' && /\.(?:hpp|inl)$/u.test(spec.path)));
  assert.equal(specs.some((spec) => /cpp_sdk_static|OFSLError\.hpp|\.cpp$/u.test(spec.path)), false);
  assert.ok(specs.every((spec) => spec.platform === 'win32' && spec.arch === 'x64'));
});

test('Network family Native artifact 不要求单独 C++ SDK static library，仅含纯 C ABI 与公开头', () => {
  const specs = expectedNativeArtifactSpecs({
    units: ['network_capability'],
    platform: 'win32',
    arch: 'x64',
    packagePlan: bothPlan,
    staticLinkClosures: fixtureStaticClosures,
  });
  assert.equal(
    specs.some((spec) => spec.role === 'cpp-sdk-static-library'),
    false,
    'Network family 不得要求 unit wrapper artifact',
  );
  assert.deepEqual(specs.filter((spec) => spec.kind === 'native').map((spec) => spec.path), [
    'build/native/network_capability/ofsl_network_capability.dll',
    'build/native/network_capability/ofsl_network_capability.lib',
    'build/native/network_capability/ofsl_network_capability_static.lib',
    'build/native/network_capability/ofsl_network_capability_static.link.json',
    'build/native/dependencies/ofsl_runtime/ofsl_runtime.lib',
  ]);
  const sdkPaths = specs.filter((spec) => spec.kind === 'sdk').map((spec) => spec.path);
  assert.ok(sdkPaths.includes('dist/cpp_sdk/network_capability/Network.hpp'));
  assert.ok(sdkPaths.includes('dist/cpp_sdk/network_capability/NetworkTypes.hpp'));
  assert.equal(sdkPaths.some((path) => path.endsWith('.cpp')), false);
});

test('移动和未知宿主的 native artifact 命名必须 fail-closed', () => {
  for (const platform of ['android', 'ios', 'unknown']) {
    assert.throws(
      () => expectedNativeArtifactSpecs({ units: ['numeric'], platform, arch: 'arm64' }),
      /不支持|unsupported|未知.*平台|platform/i,
      `${platform} 不得静默回落 Linux artifact 命名`,
    );
  }
  assert.throws(
    () => expectedNativeArtifactSpecs({ units: ['numeric'], platform: 'linux', arch: 'riscv64' }),
    /不支持|unsupported|arch/i,
  );
});

test('五种 required Native 宿主使用各自的确定性 binary 命名', () => {
  const pathsByTarget = new Map(REQUIRED_NATIVE_RUNTIME_PLATFORMS.map((target) => [
    target.releasePlatform,
    expectedNativeArtifactSpecs({ units: ['numeric'], requiredPlatforms: [target] })
      .filter((spec) => spec.kind === 'native')
      .map((spec) => spec.path),
  ]));
  assert.match(pathsByTarget.get('linux-x64')[0], /libofsl_numeric\.so$/u);
  assert.match(pathsByTarget.get('linux-aarch64')[0], /libofsl_numeric\.so$/u);
  assert.match(pathsByTarget.get('win32-x64')[0], /ofsl_numeric\.dll$/u);
  assert.match(pathsByTarget.get('darwin-x64')[0], /libofsl_numeric\.dylib$/u);
  assert.match(pathsByTarget.get('darwin-arm64')[0], /libofsl_numeric\.dylib$/u);
  assert.ok([...pathsByTarget.values()].every((paths) => paths.every((path) => !/cpp_sdk_static/u.test(path))));
});

test('inspectNativeArtifacts fail-closed 处理缺失、空文件和无效 SHA-256', () => {
  const specs = expectedNativeArtifactSpecs({
    units: ['foundation'],
    platform: 'win32',
    arch: 'x64',
    packagePlan: bothPlan,
    staticLinkClosures: fixtureStaticClosures,
  });
  const byPath = new Map([
    [specs[0].path, { exists: false }],
    [specs[1].path, { exists: true, sizeBytes: 0, sha256: HASH }],
    [specs[2].path, { exists: true, sizeBytes: 12, sha256: 'not-a-hash' }],
    ['dist/cpp_sdk/foundation/Foundation.hpp', { exists: true, sizeBytes: 12, sha256: HASH }],
  ]);
  const result = inspectNativeArtifacts(specs, (path) => byPath.get(path) ?? { exists: false });
  assert.deepEqual(result.artifacts.map((artifact) => artifact.path), ['dist/cpp_sdk/foundation/Foundation.hpp']);
  assert.match(result.failures.join('\n'), /artifact 缺失：build\/native\/foundation\/ofsl_foundation\.dll/);
  assert.match(result.failures.join('\n'), /artifact sizeBytes 无效：build\/native\/foundation\/ofsl_foundation\.lib/);
  assert.match(result.failures.join('\n'), /artifact sha256 无效：build\/native\/foundation\/ofsl_foundation_static\.lib/);
});

test('validateNativeReleaseReceipt 绑定版本、commit、平台、target 边界和完整 artifact 集', () => {
  const specs = expectedNativeArtifactSpecs({
    units: ['foundation'],
    platform: 'win32',
    arch: 'x64',
  });
  const goodReceipt = {
    receiptType: 'native-artifacts-receipt',
    status: 'GO',
    version: '1.0.0',
    commit: COMMIT,
    platform: 'win32',
    arch: 'x64',
    activeTargets: ['ts', 'cpp_sdk'],
    frozenTargetsNotStartedByDefault: [],
    artifacts: specs.map((spec) => ({ ...spec, sha256: HASH, sizeBytes: 12 })),
  };
  assert.deepEqual(validateNativeReleaseReceipt(goodReceipt, {
    version: '1.0.0',
    commit: COMMIT,
    platform: 'win32',
    arch: 'x64',
    expectedArtifactPaths: specs.map((spec) => spec.path),
  }), []);
  assert.deepEqual(validateNativeReleaseReceipt({
    ...goodReceipt,
    activeTargets: [...goodReceipt.activeTargets].reverse(),
    frozenTargetsNotStartedByDefault: [...goodReceipt.frozenTargetsNotStartedByDefault].sort(),
  }, {
    version: '1.0.0',
    commit: COMMIT,
    platform: 'win32',
    arch: 'x64',
    expectedArtifactPaths: specs.map((spec) => spec.path),
  }), []);

  const badReceipt = {
    receiptType: 'native-artifacts-receipt',
    status: 'GO',
    ...goodReceipt,
    commit: '0'.repeat(40),
    artifacts: goodReceipt.artifacts.slice(1),
    frozenTargetsNotStartedByDefault: ['node'],
  };
  const failures = validateNativeReleaseReceipt(badReceipt, {
    version: '1.0.0',
    commit: COMMIT,
    platform: 'win32',
    arch: 'x64',
    expectedArtifactPaths: specs.map((spec) => spec.path),
  });
  assert.match(failures.join('\n'), /commit 不匹配或无效/);
  assert.match(failures.join('\n'), /frozen targets 未证明默认不启动/);
  assert.match(failures.join('\n'), /artifact 缺失：build\/native\/foundation\/ofsl_foundation\.dll/);
});

test('validateRequiredNativeReleaseReceipts 要求 META-Acceptance native runtime 矩阵全部 receipt', () => {
  assert.deepEqual(REQUIRED_NATIVE_RUNTIME_PLATFORMS.map((target) => target.releasePlatform), [
    'linux-x64',
    'linux-aarch64',
    'win32-x64',
    'darwin-x64',
    'darwin-arm64',
  ]);
  assert.equal(nativeReceiptPath({
    version: '1.0.0',
    platform: 'win32',
    arch: 'x64',
  }), 'temp/ofstd-release/1.0.0/native/win32-x64/native-artifacts-receipt.json');

  const receiptsByTarget = new Map(REQUIRED_NATIVE_RUNTIME_PLATFORMS.map((target) => {
    const specs = expectedNativeArtifactSpecs({
      units: ['foundation'],
      requiredPlatforms: [target],
    });
    return [target.releasePlatform, {
      receiptType: 'native-artifacts-receipt',
      status: 'GO',
      version: '1.0.0',
      commit: COMMIT,
      platform: target.platform,
      arch: target.arch,
      activeTargets: ['ts', 'cpp_sdk'],
      frozenTargetsNotStartedByDefault: [],
      artifacts: specs.map((spec) => ({ ...spec, sha256: HASH, sizeBytes: 12 })),
    }];
  }));
  assert.deepEqual(validateRequiredNativeReleaseReceipts({
    receiptsByTarget,
    version: '1.0.0',
    commit: COMMIT,
    units: ['foundation'],
    rootDir: null,
  }), []);

  receiptsByTarget.delete('linux-aarch64');
  const failures = validateRequiredNativeReleaseReceipts({
    receiptsByTarget,
    version: '1.0.0',
    commit: COMMIT,
    units: ['foundation'],
  });
  assert.match(failures.join('\n'), /required native receipt 缺失：linux-aarch64/);
});

test('native target contract 从注入 registry 派生，registry 漂移必须可检测', () => {
  const specs = expectedNativeArtifactSpecs({ units: ['foundation'], platform: 'win32', arch: 'x64' });
  const receipt = {
    receiptType: 'native-artifacts-receipt', status: 'GO', version: '1.0.0', commit: COMMIT,
    platform: 'win32', arch: 'x64', activeTargets: ['custom_active'], frozenTargetsNotStartedByDefault: ['custom_frozen'],
    artifacts: specs.map((spec) => ({ ...spec, sha256: HASH, sizeBytes: 12 })),
  };
  assert.deepEqual(validateNativeReleaseReceipt(receipt, {
    version: '1.0.0', commit: COMMIT, platform: 'win32', arch: 'x64', expectedArtifactPaths: specs.map((spec) => spec.path), rootDir: null,
    configuration: { activeTargets: ['custom_active'], frozenTargets: ['custom_frozen'] },
  }), []);
  assert.match(validateNativeReleaseReceipt(receipt, {
    version: '1.0.0', commit: COMMIT, platform: 'win32', arch: 'x64', expectedArtifactPaths: specs.map((spec) => spec.path), rootDir: null,
    configuration: { activeTargets: ['drifted'], frozenTargets: ['custom_frozen'] },
  }).join('\n'), /active targets/);
});

test('required native readback 在 dirty checkout 前后均不得写 receipt', () => {
  const receiptPath = resolve('temp/ofstd-release/1.0.0/native/native-required-readback.json');
  const indexPath = resolve('temp', `native-readback-dirty-${process.pid}-${Date.now()}.index`);
  mkdirSync(resolve('temp'), { recursive: true });
  const before = existsSync(receiptPath)
    ? { bytes: readFileSync(receiptPath), mtimeMs: statSync(receiptPath).mtimeMs }
    : null;
  const isolatedEnv = { ...process.env, GIT_INDEX_FILE: indexPath };
  try {
    const readTree = spawnSync('git', ['read-tree', 'HEAD'], {
      cwd: process.cwd(), encoding: 'utf8', env: isolatedEnv, shell: false,
    });
    assert.equal(readTree.status, 0, `${readTree.stdout}\n${readTree.stderr}`);
    const dirtyIndex = spawnSync('git', ['update-index', '--force-remove', '--', 'package.json'], {
      cwd: process.cwd(), encoding: 'utf8', env: isolatedEnv, shell: false,
    });
    assert.equal(dirtyIndex.status, 0, `${dirtyIndex.stdout}\n${dirtyIndex.stderr}`);
    const result = spawnSync(process.execPath, [
      'tests/ofstd/release/check-native-artifacts.mjs',
      '--version', '1.0.0',
      '--module', 'ofstd',
      '--readback-required-platforms',
    ], { cwd: process.cwd(), encoding: 'utf8', env: isolatedEnv, shell: false });
    assert.equal(result.status, 1);
    assert.match(`${result.stdout}\n${result.stderr}`, /非 clean|dirty|禁止写 required native readback/i);
  } finally {
    rmSync(indexPath, { force: true });
  }
  const after = existsSync(receiptPath)
    ? { bytes: readFileSync(receiptPath), mtimeMs: statSync(receiptPath).mtimeMs }
    : null;
  assert.equal(Boolean(after), Boolean(before));
  if (before && after) {
    assert.deepEqual(after.bytes, before.bytes);
    assert.equal(after.mtimeMs, before.mtimeMs);
  }
});
