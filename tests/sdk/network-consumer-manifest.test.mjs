#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { buildConsumerManifest } from '../../scripts/sdk/build-consumer-manifest.mjs';
import { repoRoot } from '../../scripts/sdk/sdk-packages.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';

const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot });

test('network consumer manifest 只登记实际 aggregate package', () => {
  const tempDir = resolve(repoRoot, 'temp', `network-consumer-manifest-${process.pid}`);
  const sdkManifestPath = resolve(tempDir, 'manifest.json');
  try {
    mkdirSync(tempDir, { recursive: true });
    writeFileSync(sdkManifestPath, JSON.stringify({
      modules: ['network_capability', 'network_dns', 'network_tcp', 'network_udp'],
      files: [],
    }), 'utf8');
    const manifest = buildConsumerManifest({
      sdkManifestPath,
      moduleNames: ['network_capability', 'network_dns', 'network_tcp', 'network_udp'],
      compositionName: 'network',
      releaseVersion: packagePlan.suiteVersion,
    });

    assert.ok(manifest.packages.some(({ name, version }) =>
      name === '@openfsn/ofsl-network' && version === packagePlan.packages['composition:network'].version));
    for (const unit of ['network_capability', 'network_dns', 'network_tcp', 'network_udp']) {
      assert.equal(manifest.packages.some(({ name }) => name === `@openfsn/ofsl-${unit}`), false);
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('consumer manifest 识别 materialize 的 Linux ARM64 与 macOS 目录', () => {
  const tempDir = resolve(repoRoot, 'temp', `native-platform-consumer-manifest-${process.pid}`);
  const sdkManifestPath = resolve(tempDir, 'manifest.json');
  const paths = [
    'modules/network_http/cpp/lib/linux-aarch64/libofsl_network_http_static.a',
    'modules/network_http/cpp/lib/macos-x86_64/libofsl_network_http_static.a',
    'modules/network_http/cpp/lib/macos-aarch64/libofsl_network_http_static.a',
  ];
  try {
    mkdirSync(tempDir, { recursive: true });
    writeFileSync(sdkManifestPath, JSON.stringify({
      modules: ['network_http'],
      files: paths.map((path) => ({ path, bytes: 1, sha256: 'a'.repeat(64) })),
    }), 'utf8');
    const manifest = buildConsumerManifest({
      sdkManifestPath,
      moduleNames: ['network_http'],
      compositionName: 'network_http',
      releaseVersion: packagePlan.suiteVersion,
    });
    assert.deepEqual(
      manifest.nativeAssets.map(({ platform, arch }) => ({ platform, arch })),
      [
        { platform: 'linux', arch: 'arm64' },
        { platform: 'darwin', arch: 'arm64' },
        { platform: 'darwin', arch: 'x64' },
      ],
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
