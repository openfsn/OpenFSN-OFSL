import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { runActiveProfiles } from '../../scripts/build/build-active-profiles.mjs';
import { assertOfslBuildPlatformSelection } from '../../scripts/lib/ofslBuildPlatforms.mjs';
import { runMaterialize } from '../../scripts/sdk/materialize-delivery.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

function layout(platforms) {
  return { config: { build: { platforms } } };
}

test('完整交付从声明中显式选择 web 与当前桌面平台', () => {
  const declared = ['web', 'windows', 'linux', 'macos'];
  assert.deepEqual(
    assertOfslBuildPlatformSelection(layout(declared), { completeDelivery: true, hostPlatform: 'win32' }),
    ['web', 'windows'],
  );
  assert.deepEqual(
    assertOfslBuildPlatformSelection(layout(declared), { completeDelivery: true, hostPlatform: 'linux' }),
    ['web', 'linux'],
  );
  assert.deepEqual(
    assertOfslBuildPlatformSelection(layout(declared), { completeDelivery: true, hostPlatform: 'darwin' }),
    ['web', 'macos'],
  );
});

test('声明拒绝漏项、重复项与未准入平台', () => {
  assert.throws(
    () => assertOfslBuildPlatformSelection(layout(['windows']), { completeDelivery: true, hostPlatform: 'win32' }),
    /缺少本次入口所需目标/u,
  );
  assert.throws(
    () => assertOfslBuildPlatformSelection(layout(['web', 'windows', 'web']), { completeDelivery: true, hostPlatform: 'win32' }),
    /不得重复/u,
  );
  assert.throws(
    () => assertOfslBuildPlatformSelection(layout(['web', 'windows', 'android']), { completeDelivery: true, hostPlatform: 'win32' }),
    /不支持配置平台/u,
  );
  assert.throws(
    () => assertOfslBuildPlatformSelection(layout(['web', 'windows', 'ios']), { completeDelivery: true, hostPlatform: 'win32' }),
    /不支持配置平台/u,
  );
});

test('单轨入口只执行显式选择且拒绝未声明或宿主不可产目标', () => {
  const declared = ['web', 'windows', 'linux'];
  assert.deepEqual(assertOfslBuildPlatformSelection(layout(declared), { requiredTargets: ['web'], hostPlatform: 'win32' }), ['web']);
  assert.deepEqual(assertOfslBuildPlatformSelection(layout(declared), { requiredTargets: ['windows'], hostPlatform: 'win32' }), ['windows']);
  assert.deepEqual(assertOfslBuildPlatformSelection(layout(declared), { requiredTargets: ['linux'], hostPlatform: 'linux' }), ['linux']);
  assert.throws(
    () => assertOfslBuildPlatformSelection(layout(['windows']), { requiredTargets: ['web'], hostPlatform: 'win32' }),
    /缺少本次入口所需目标/u,
  );
  assert.throws(
    () => assertOfslBuildPlatformSelection(layout(declared), { requiredTargets: ['windows'], hostPlatform: 'linux' }),
    /请求了不支持的平台/u,
  );
});

test('执行意图必须明确互斥，单轨不得为空、多项或重复', () => {
  const configured = layout(['web', 'windows', 'linux']);
  for (const options of [
    {},
    { requiredTargets: [] },
    { requiredTargets: ['web', 'windows'] },
    { requiredTargets: ['web', 'web'] },
    { requiredTargets: ['web'], completeDelivery: true },
    { completeDelivery: 'true' },
  ]) {
    assert.throws(() => assertOfslBuildPlatformSelection(configured, { ...options, hostPlatform: 'win32' }));
  }
});

test('根配置声明本批 web、windows 与 linux 平台', () => {
  const config = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  assert.deepEqual(config.build.platforms, ['web', 'windows', 'linux']);
});

test('构建平台配置必须是非空无重复数组', () => {
  assert.throws(() => assertOfslBuildPlatformSelection(layout([]), { requiredTargets: ['web'] }), /非空/u);
  assert.throws(() => assertOfslBuildPlatformSelection(layout('web'), { requiredTargets: ['web'] }), /非空/u);
});

test('实际 active-profile 入口在启动子进程前拒绝未支持平台', () => {
  let spawned = 0;
  assert.throws(() => runActiveProfiles({
    profiles: [],
    registry: {},
    layout: layout(['web', 'android']),
    environment: {},
    spawnSyncImpl: () => {
      spawned += 1;
      return { status: 0 };
    },
    log: () => {},
  }), /不支持配置平台/u);
  assert.equal(spawned, 0);
});

test('native-cpp 生产物化在写入前拒绝缺少当前 Native 平台的配置', async () => {
  const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', 'platform-selection-'));
  try {
    const config = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
    config.build.platforms = ['web'];
    writeFileSync(resolve(fixtureRoot, 'openfsn.package.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    await assert.rejects(() => runMaterialize({
      sourceRoot: fixtureRoot,
      outputRoot: fixtureRoot,
      deliverySurface: 'native-cpp',
      moduleNames: ['crypto'],
      skipBuild: true,
      packagePlan: loadOfslPackagePlan({ rootDir: repoRoot, config }),
    }), /缺少本次入口所需目标/u);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('wasm-ts 生产物化在写入前要求已声明 web', async () => {
  const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', 'platform-selection-web-'));
  let writes = 0;
  try {
    const config = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
    config.build.platforms = [process.platform === 'win32' ? 'windows' : 'linux'];
    writeFileSync(resolve(fixtureRoot, 'openfsn.package.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    await assert.rejects(() => runMaterialize({
      sourceRoot: fixtureRoot,
      outputRoot: fixtureRoot,
      deliverySurface: 'wasm-ts',
      moduleNames: ['crypto'],
      skipBuild: true,
      afterWrite: () => { writes += 1; },
      packagePlan: loadOfslPackagePlan({ rootDir: repoRoot, config }),
    }), /缺少本次入口所需目标.*web/u);
    assert.equal(writes, 0);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});
