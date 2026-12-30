import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { parseArgs, resolveProfiles, runActiveProfiles, buildProfileCommands, requiredNativeArtifactPaths, assertProfileManifestSelection } from '../../scripts/build/build-active-profiles.mjs';
import { runMaterialize } from '../../scripts/sdk/materialize-delivery.mjs';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { resolveOfslLayoutPath, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const repositoryVersion = readRepositoryVersion();

test('--all-profiles 由 registry 覆盖全部契约单元且每个单元恰好一次，保持 staged 与默认集合', () => {
  const registry = loadModulesRegistry();
  const before = structuredClone(registry);
  const { profiles } = parseArgs(['--all-profiles']);
  const resolved = resolveProfiles(profiles);
  const units = resolved.flatMap(({ moduleNames }) => moduleNames);
  assert.deepEqual([...units].sort(), Object.keys(registry.modules).sort());
  assert.equal(units.length, new Set(units).size);
  assert.ok(Object.keys(registry.sdkCompositions).every((name) => profiles.includes(name)));
  assert.notEqual(resolved.find(({ name }) => name === 'id').staged, true);
  assert.equal(registry.modules.platform.stage, undefined);
  assert.equal(registry.modules.database.stage, undefined);
  assert.ok(profiles.includes('database'));
  assert.deepEqual(resolved.find(({ name }) => name === 'database')?.moduleNames, ['database']);
  const explicitDatabase = parseArgs(['--profile', 'database']).profiles;
  assert.deepEqual(explicitDatabase, ['database']);
  assert.deepEqual(resolveProfiles(explicitDatabase).map(({ moduleNames }) => moduleNames), [['database']]);
  assert.deepEqual(parseArgs([]).profiles, registry.activeProfiles);
  assert.equal(parseArgs([]).profiles.length, 41);
  assert.deepEqual(registry, before);
  for (const args of [['--all-profiles', '--profile', 'crypto'], ['crypto', '--all-profiles']]) {
    assert.throws(() => parseArgs(args), /不能.*混用|互斥/u);
  }
  const overlapping = structuredClone(registry);
  overlapping.sdkCompositions.duplicate = { contractUnits: ['crypto_primitives'] };
  overlapping.sdkCompositions.alsoDuplicate = { contractUnits: ['crypto_primitives'] };
  assert.throws(() => parseArgs(['--all-profiles'], { registry: overlapping }), /重复.*crypto_primitives|crypto_primitives.*重复/u);
  let builds = 0;
  assert.throws(() => runActiveProfiles({
    profiles: ['crypto', 'unknown-profile'],
    spawnSyncImpl: () => { builds += 1; return { status: 0 }; },
    log() {},
  }), /未知 profile/u);
  assert.equal(builds, 0, '全部 profile 必须在首个构建前完成预检');
});

test('两个 profile 使用构建命令指定的独立根真实物化，manifest 选择不相互污染', async (t) => {
  const outputRoot = mkdtempSync(resolve(repoRoot, 'temp', 'all-profile-materialize-'));
  writeFileSync(resolve(outputRoot, 'README.md'), '归属：全部 profile 选择与物化隔离测试；结束自动清理。\n', 'utf8');
  t.after(() => rmSync(outputRoot, { recursive: true, force: true }));
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot });
  const generated = runGenerator({ moduleNames: ['language', 'storage'], outputRoot, generatedRoot: layout.paths.generated });
  assert.deepEqual(generated.failures, []);
  for (const profile of resolveProfiles(['language', 'storage'])) {
    for (const nativePath of requiredNativeArtifactPaths(profile.name)) {
      const target = resolveOfslLayoutPath(layout, nativePath);
      mkdirSync(resolve(target, '..'), { recursive: true });
      writeFileSync(target, 'profile 选择隔离测试原生制品夹具\n', 'utf8');
    }
  }
  const manifests = [];
  for (const profile of resolveProfiles(['language', 'storage'])) {
    const command = buildProfileCommands(profile.name, repositoryVersion, repoRoot, {}, layout)[1];
    const deliveryRoot = command.args[command.args.indexOf('--delivery-root') + 1];
    assert.equal(deliveryRoot, resolve(layout.paths.sdk, 'modules', profile.name));
    await runMaterialize({
      sourceRoot: repoRoot, outputRoot, deliveryRoot,
      moduleNames: profile.moduleNames, profileName: profile.name,
      releaseVersion: repositoryVersion, skipBuild: true,
      deliverySurface: 'native-cpp', allowMissingPackageApiForTests: true,
    });
    const manifestPath = resolve(deliveryRoot, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assertProfileManifestSelection(manifest, profile);
    assert.ok(existsSync(resolve(deliveryRoot, 'modules', profile.name, 'cpp')));
    manifests.push({ manifestPath, content: readFileSync(manifestPath, 'utf8'), profile });
  }
  for (const { manifestPath, content, profile } of manifests) {
    assert.equal(readFileSync(manifestPath, 'utf8'), content);
    assertProfileManifestSelection(JSON.parse(content), profile);
  }
});

