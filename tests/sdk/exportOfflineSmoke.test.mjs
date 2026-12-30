import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runExportOffline, resolveOfflineArtifactNames } from '../../scripts/sdk/export-offline-smoke.mjs';
import { repoRoot } from '../../scripts/sdk/sdk-packages.mjs';
import {
  createOfslOutputLayoutEnvironment,
  OFSL_OUTPUT_LAYOUT_BINDING_ENV,
  resolveOfslOutputLayout,
} from '../../scripts/lib/ofsl-output-layout.mjs';

const exporterSource = readFileSync(resolve('scripts/sdk/export-offline-smoke.mjs'), 'utf8');

test('离线 smoke 制品清单从 dependencies 提取、排序并去重', () => {
  const packageManifest = {
    dependencies: {
      z: 'file:./artifacts/openfsn-ofsl-z-0.1.0.tgz',
      duplicateA: 'file:./artifacts/openfsn-ofsl-runtime-0.1.0.tgz',
      duplicateB: 'file:./artifacts/openfsn-ofsl-runtime-0.1.0.tgz',
      a: 'file:./artifacts/openfsn-ofsl-a-0.1.0.tgz',
      external: '^1.0.0',
    },
  };

  assert.deepEqual(resolveOfflineArtifactNames(packageManifest), [
    'openfsn-ofsl-a-0.1.0.tgz',
    'openfsn-ofsl-runtime-0.1.0.tgz',
    'openfsn-ofsl-z-0.1.0.tgz',
  ]);
});

test('离线 smoke 缺少制品依赖时 fail-fast', () => {
  assert.throws(
    () => resolveOfflineArtifactNames({ dependencies: { runtime: '^1.0.0' } }),
    /未声明 file:\.\/artifacts\/\*\.tgz 制品/,
  );
});

test('OFSTD fresh export 只复制 active demo 与自包含离线配置', () => {
  assert.match(exporterSource, /copyOfstdOfflineDemo/);
  assert.match(exporterSource, /'\.npmrc'/);
  assert.match(exporterSource, /'demo\/js\/wasmRoundtrip\.mjs'/);
  assert.match(exporterSource, /'demo\/cpp\/ofstd_roundtrip\.cpp'/);
});

test('OFSTD 离线 WASM demo 只消费生成的 SecureRandom owner', () => {
  const demo = readFileSync(resolve('examples/offline-smoke/demo/js/wasmRoundtrip.mjs'), 'utf8');
  assert.match(demo, /import \{ SecureRandom \} from '@openfsn\/ofstd'/);
  assert.match(demo, /await SecureRandom\.fill\(output\)/);
  assert.doesNotMatch(demo, /new Foundation\(|\.abiVersion\(/);
});

test('离线 smoke 从绑定布局复制 SDK 与 artifact', async (t) => {
  const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', 'ofsl-offline-layout-'));
  t.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));
  writeFileSync(resolve(fixtureRoot, 'README.md'), '中文说明：本目录只用于离线 smoke 布局回归。\n', 'utf8');

  const outputBaseRoot = resolve(fixtureRoot, 'outputs');
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot, mode: 'development' });
  const sdkRoot = layout.paths.sdk;
  const consumerRoot = resolve(sdkRoot, 'consumer');
  const demoRoot = resolve(sdkRoot, 'demo');
  const artifactName = `openfsn-ofsl-layout-fixture-${process.pid}.tgz`;
  const artifactBytes = Buffer.from('离线布局制品 fixture\n');
  mkdirSync(consumerRoot, { recursive: true });
  mkdirSync(demoRoot, { recursive: true });
  mkdirSync(layout.paths.packages, { recursive: true });
  for (const [name, contents] of Object.entries({
    'consumer-manifest.json': '{}\n',
    'native-assets.json': '{}\n',
    'README.md': 'consumer\n',
  })) {
    writeFileSync(resolve(consumerRoot, name), contents, 'utf8');
  }
  writeFileSync(resolve(demoRoot, 'package.json'), JSON.stringify({
    name: 'offline-layout-fixture',
    version: '1.0.0',
    dependencies: { crypto: `file:./artifacts/${artifactName}` },
  }, null, 2) + '\n', 'utf8');
  writeFileSync(resolve(demoRoot, 'smoke.mjs'), 'export {};\n', 'utf8');
  writeFileSync(resolve(layout.paths.packages, artifactName), artifactBytes);

  const previousBinding = process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  const fixtureEnvironment = createOfslOutputLayoutEnvironment(layout);
  process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV] = fixtureEnvironment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  const targetRoot = resolve(fixtureRoot, 'consumer-output');
  try {
    await runExportOffline([
      '--target', targetRoot,
      '--module', 'crypto',
      '--output-root', outputBaseRoot,
      '--mode', 'development',
      '--skip-build',
    ]);
  } finally {
    if (previousBinding === undefined) delete process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
    else process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV] = previousBinding;
  }

  assert.deepEqual(readFileSync(resolve(targetRoot, 'artifacts', artifactName)), artifactBytes);
  assert.equal(existsSync(resolve(targetRoot, 'sdk', 'consumer', 'consumer-manifest.json')), true);
  assert.equal(existsSync(resolve(targetRoot, 'smoke.mjs')), true);
});
