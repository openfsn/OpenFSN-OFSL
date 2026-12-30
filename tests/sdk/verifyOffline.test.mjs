import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveOfflineArtifactNames } from '../../examples/offline-smoke/scripts/verify-offline.mjs';

const verifierSource = readFileSync(
  resolve('examples/offline-smoke/scripts/verify-offline.mjs'),
  'utf8',
);

test('offline verifier 从 package.json dependencies 派生 tgz 并 fail-fast', () => {
  assert.deepEqual(resolveOfflineArtifactNames({
    dependencies: {
      filesystem: 'file:./artifacts/openfsn-ofsl-filesystem-0.1.0.tgz',
      runtime: 'file:./artifacts/openfsn-ofsl-runtime-0.1.0.tgz',
      duplicate: 'file:./artifacts/openfsn-ofsl-runtime-0.1.0.tgz',
      external: '^1.0.0',
    },
  }), [
    'openfsn-ofsl-filesystem-0.1.0.tgz',
    'openfsn-ofsl-runtime-0.1.0.tgz',
  ]);
  assert.throws(
    () => resolveOfflineArtifactNames({ dependencies: { runtime: '^1.0.0' } }),
    /未声明 file:\.\/artifacts\/\*\.tgz 制品/,
  );
});

test('offline verifier 不保留硬编码 tgz，且继续检查非 tgz SDK 文件', () => {
  assert.match(verifierSource, /package\.json/);
  assert.match(verifierSource, /file:\\\.\\\/artifacts/);
  assert.doesNotMatch(verifierSource, /openfsn-ofsl-[^'"`\n]+\.tgz/);
  assert.match(verifierSource, /sdk\/modules\/foundation\/c\/include\/ofsn_abi\.h/);
  assert.match(verifierSource, /sdk\/modules\/numeric\/c\/include\/ofsn_numeric\.h/);
  assert.match(verifierSource, /sdk\/consumer\/consumer-manifest\.json/);
  assert.match(verifierSource, /verifyNativeAssets/);
  assert.match(verifierSource, /allowedAssetTargets/);
});
