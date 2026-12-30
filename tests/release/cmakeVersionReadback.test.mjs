import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));

const versionReader = resolve(repoRoot, 'cmake', 'ofsl-version.cmake');

function runCmakeVersionReader(rootDir) {
  const result = spawnSync('cmake', [
    `-DOFSL_ROOT=${rootDir}`,
    '-P',
    versionReader,
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
  });
  return { ...result, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

test('cmake -P 从根 openfsn.package.json 读回当前产品版本', () => {
  const result = runCmakeVersionReader(repoRoot);
  const productVersion = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8')).version;

  assert.equal(result.status, 0, result.output);
  assert.match(result.output, new RegExp(`OFSL 产品版本：${productVersion.replaceAll('.', '\\.')}`));
});

test('CMake 不从 VERSION 回退，并对产品配置错误 fail-fast', (t) => {
  const tempRoot = mkRepoTempDir(repoRoot, ['cmake-version-readback'], 'fixtures');
  t.after(() => cleanupRepoTempDir(repoRoot, tempRoot));

  const missingRoot = resolve(tempRoot, 'missing-config');
  mkdirSync(missingRoot, { recursive: true });
  writeFileSync(resolve(missingRoot, 'VERSION'), '9.9.9\n', 'utf8');
  const missingResult = runCmakeVersionReader(missingRoot);
  assert.notEqual(missingResult.status, 0, missingResult.output);
  assert.match(missingResult.output, /openfsn\.package\.json/u);

  const validRoot = resolve(tempRoot, 'valid-semver');
  mkdirSync(validRoot, { recursive: true });
  writeFileSync(
    resolve(validRoot, 'openfsn.package.json'),
    `${JSON.stringify({ version: '2.3.4-rc.1+build.9' }, null, 2)}\n`,
    'utf8',
  );
  const validResult = runCmakeVersionReader(validRoot);
  assert.equal(validResult.status, 0, validResult.output);
  assert.match(validResult.output, /OFSL 产品版本：2\.3\.4-rc\.1\+build\.9/u);

  for (const [name, bytes] of [
    ['invalid-json', Buffer.from('{ invalid }\n', 'utf8')],
    ['missing-version', Buffer.from('{"name":"@openfsn/ofsl"}\n', 'utf8')],
    ['invalid-semver', Buffer.from('{"version":"01.0.0"}\n', 'utf8')],
    ['invalid-prerelease', Buffer.from('{"version":"1.0.0-01"}\n', 'utf8')],
  ]) {
    const fixtureRoot = resolve(tempRoot, name);
    mkdirSync(fixtureRoot, { recursive: true });
    writeFileSync(resolve(fixtureRoot, 'openfsn.package.json'), bytes);
    const result = runCmakeVersionReader(fixtureRoot);
    assert.notEqual(result.status, 0, `${name} must fail fast`);
    assert.match(result.output, /openfsn\.package\.json/u, `${name} must identify the product config error`);
  }
});
