import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { filesystemOfflineSmokeTarget } from './runFilesystemOfflineReleaseSmoke.mjs';

const releaseSource = readFileSync(resolve('scripts/release/build-audit-report.mjs'), 'utf8');
const helperSource = readFileSync(resolve('tests/sdk/runFilesystemOfflineReleaseSmoke.mjs'), 'utf8');
const packSource = readFileSync(resolve('scripts/sdk/pack.mjs'), 'utf8');
const materializeSource = readFileSync(resolve('scripts/sdk/materialize-delivery.mjs'), 'utf8');
const cleanSource = readFileSync(resolve('scripts/clean/clean-generated.mjs'), 'utf8');

test('filesystem release gate 纳入 blocking offline repro，crypto 行为不扩张', () => {
  assert.match(releaseSource, /name: 'filesystem-offline-repro'/);
  assert.match(releaseSource, /tests\/sdk\/runFilesystemOfflineReleaseSmoke\.mjs/);
  assert.match(releaseSource, /code: 'TEST_MATRIX_FAILED'/);
  const moduleGates = releaseSource.slice(releaseSource.indexOf('function moduleCommandGates'), releaseSource.indexOf('function unavailableRequiredGate'));
  const cryptoBranch = moduleGates.slice(moduleGates.indexOf("if (moduleName === 'crypto')"), moduleGates.indexOf('return [', moduleGates.indexOf("if (moduleName === 'crypto')") + 1));
  assert.doesNotMatch(cryptoBranch, /filesystem-offline-repro/);
});

test('filesystem gate 先完成自包含 offline build，再进入 matrix；不重复 prebuild 且 codegen kit 早于 manifest', () => {
  const filesystemStart = releaseSource.indexOf("return [", releaseSource.indexOf("if (moduleName === 'crypto')") + 1);
  const filesystemEnd = releaseSource.indexOf('\n  ];', filesystemStart);
  const filesystemGates = releaseSource.slice(filesystemStart, filesystemEnd);
  const offlineIndex = filesystemGates.indexOf("name: 'filesystem-offline-repro'");
  assert.ok(offlineIndex >= 0, 'filesystem-offline-repro 必须注册');
  for (const matrixGate of ['filesystem-native', 'filesystem-wasm', 'filesystem-cross-language']) {
    assert.ok(offlineIndex < filesystemGates.indexOf(`name: '${matrixGate}'`), `${matrixGate} 不得早于 offline repro`);
  }
  assert.doesNotMatch(filesystemGates, /path: 'scripts\/sdk\/prebuild\.mjs'/, 'offline pack 已负责 prebuild，不得重复执行');
  assert.doesNotMatch(filesystemGates, /--skip-prebuild/, 'active pack 不接受 frozen prebuild 参数');
  assert.ok(
    filesystemGates.indexOf('scripts/tooling/pack-codegen-kit.mjs') < filesystemGates.indexOf('scripts/sdk/pack.mjs'),
    'filesystem-sdk 必须先打包 codegen kit 再打包 SDK',
  );
  assert.ok(
    releaseSource.indexOf('scripts/tooling/pack-codegen-kit.mjs') < releaseSource.indexOf('buildManifest(version'),
    'pack codegen-kit 必须早于 artifact manifest 构建',
  );
});

test('offline gate 只准备 active SDK/WASM 并联合物化后执行真实离线 acceptance', () => {
  assert.doesNotMatch(helperSource, /process\.platform !== 'win32'|win32-x64|\.node|prebuild|require-linux|include-frozen/);
  assert.match(helperSource, /pack\.mjs --module crypto['"`]/);
  assert.match(helperSource, /pack\.mjs --module filesystem --skip-clean['"`]/);
  assert.match(helperSource, /runMaterialize\(\{ skipBuild: true, moduleNames: \['crypto', 'filesystem'\] \}\)/);
  assert.match(helperSource, /repro-offline-smoke\.mjs/);
  assert.match(helperSource, /--skip-build/);
  assert.doesNotMatch(helperSource, /--skip-install|--skip-acceptance/);
  assert.match(helperSource, /'temp',\s*'filesystem-offline-smoke-release-gate'/);
  assert.match(filesystemOfflineSmokeTarget.replaceAll('\\', '/'), /temp\/filesystem-offline-smoke-release-gate$/);
});

test('pack 与 materialize 不再接受 frozen Node/prebuild 参数或资产路由', () => {
  for (const source of [packSource, materializeSource, cleanSource]) {
    assert.doesNotMatch(source, /includeFrozen|include-frozen|nodePackage|dist\/node|nodejs\/|\.node|prebuild/i);
  }
  assert.doesNotMatch(helperSource, /require-linux|include-frozen|prebuild/);
});

test('普通 pack 使用 selected contract units 的 scoped clean，不调用全局 clean', () => {
  assert.match(packSource, /cleanGenerated\(\{\s*moduleNames\s*\}\)/);
  assert.doesNotMatch(packSource, /cleanGenerated\(\);/);
  assert.doesNotMatch(packSource, /preserveMaterializedDelivery/);
});
