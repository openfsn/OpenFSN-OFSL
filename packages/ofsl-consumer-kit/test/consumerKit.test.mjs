import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  copyNativeAssets,
  selectSdkRoute,
  verifyNativeAssets,
} from '../dist/index.js';

test('无匹配宿主不选 route，Node 与 browser 仅使用 active WASM route', () => {
  const manifest = {
    schemaVersion: 'ofsl-consumer-manifest@1',
    capabilities: [
      {
        id: 'crypto.sha256',
        status: 'real',
        routes: [
          {
            host: 'node',
            target: 'node',
            status: 'available',
          },
          {
            host: 'node',
            target: 'wasm',
            status: 'available',
            packageName: '@openfsn/ofsl-crypto',
          },
          {
            host: 'browser',
            target: 'wasm',
            status: 'available',
            packageName: '@openfsn/ofsl-crypto',
          },
        ],
      },
    ],
  };

  const unknownRoute = selectSdkRoute(manifest, {
    host: 'unknown-profile',
    capabilityId: 'crypto.sha256',
  });
  assert.equal(unknownRoute.status, 'unavailable');

  const nodeRoute = selectSdkRoute(manifest, {
    host: 'node',
    capabilityId: 'crypto.sha256',
  });
  assert.equal(nodeRoute.status, 'available');
  assert.equal(nodeRoute.target, 'wasm');

  const browserRoute = selectSdkRoute(manifest, {
    host: 'browser',
    capabilityId: 'crypto.sha256',
  });
  assert.equal(browserRoute.status, 'available');
  assert.equal(browserRoute.target, 'wasm');

  const nativeRoute = selectSdkRoute(manifest, {
    host: 'windows',
    capabilityId: 'crypto.sha256',
  });
  assert.equal(nativeRoute.status, 'blocked');
  assert.match(nativeRoute.diagnostics.join(' '), /Native.*未自动降级/u);
});

test('通用 consumerHints route 和 routes 仍可按宿主选路', () => {
  const manifest = {
    schemaVersion: 'ofsl-consumer-manifest@1',
    consumerHints: {
      node: { route: { target: 'wasm', packageName: '@openfsn/ofsl-node-fixture' } },
      browser: { routes: [{ target: 'wasm', packageName: '@openfsn/ofsl-browser-fixture' }] },
    },
  };
  for (const host of ['node', 'browser']) {
    const route = selectSdkRoute(manifest, { host });
    assert.equal(route.status, 'available');
    assert.equal(route.target, 'wasm');
    assert.equal(route.packageName, `@openfsn/ofsl-${host}-fixture`);
  }
});

test('资产 sha256 校验能区分通过与污染', () => {
  const fixtureRoot = makeFixtureRoot('hash');
  try {
    const assetPath = join(fixtureRoot, 'cpp/bin/windows-x64/ofsl_crypto.dll');
    mkdirSync(resolve(assetPath, '..'), { recursive: true });
    writeFileSync(assetPath, 'native asset v1');

    const manifest = {
      schemaVersion: 'ofsl-consumer-manifest@1',
      nativeAssets: [
        {
          path: 'cpp/bin/windows-x64/ofsl_crypto.dll',
          platform: 'win32',
          arch: 'x64',
          sha256: sha256(assetPath),
        },
      ],
    };

    const pass = verifyNativeAssets(manifest, { assetRoot: fixtureRoot });
    assert.equal(pass.status, 'pass');
    assert.equal(pass.checked, 1);

    writeFileSync(assetPath, 'native asset v2');
    const fail = verifyNativeAssets(manifest, { assetRoot: fixtureRoot });
    assert.equal(fail.status, 'fail');
    assert.equal(fail.assets[0].status, 'mismatch');
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('copyNativeAssets 复制前会先校验 hash', () => {
  const fixtureRoot = makeFixtureRoot('copy');
  const targetRoot = makeFixtureRoot('copy-target');
  try {
    const assetPath = join(fixtureRoot, 'cpp/bin/windows-x64/ofsl_crypto.dll');
    mkdirSync(resolve(assetPath, '..'), { recursive: true });
    writeFileSync(assetPath, 'dll asset');

    const manifest = {
      schemaVersion: 'ofsl-consumer-manifest@1',
      nativeAssets: [
        {
          path: 'cpp/bin/windows-x64/ofsl_crypto.dll',
          sha256: sha256(assetPath),
        },
      ],
    };

    const copied = copyNativeAssets(manifest, {
      assetRoot: fixtureRoot,
      targetDir: targetRoot,
    });

    assert.equal(copied.status, 'copied');
    const copiedPath = join(targetRoot, 'cpp/bin/windows-x64/ofsl_crypto.dll');
    assert.equal(readFileSync(copiedPath, 'utf8'), 'dll asset');
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
    rmSync(targetRoot, { recursive: true, force: true });
  }
});

function makeFixtureRoot(label) {
  fixtureCounter += 1;
  return resolve(tmpdir(), `ofsl-consumer-kit-${label}-${Date.now()}-${fixtureCounter}`);
}

let fixtureCounter = 0;

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
