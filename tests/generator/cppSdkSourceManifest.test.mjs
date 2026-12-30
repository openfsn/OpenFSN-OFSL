import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import {
  CPP_SDK_SOURCE_MANIFEST_FORMAT,
  readCppSdkSourceManifest,
} from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const fixtureRoot = resolve(repoRoot, 'temp', 'cpp-sdk-source-manifest-contract');

function writeFixture(name, manifest, files = {}) {
  const directory = resolve(fixtureRoot, name);
  mkdirSync(directory, { recursive: true });
  if (manifest) writeFileSync(resolve(directory, 'Fixture.sources.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  for (const [path, text] of Object.entries(files)) writeFileSync(resolve(directory, path), text, 'utf8');
  return directory;
}

function manifest(overrides = {}) {
  return {
    format: CPP_SDK_SOURCE_MANIFEST_FORMAT,
    module: 'fixture',
    surface: 'Fixture',
    sources: ['Fixture.cpp'],
    privateSupport: [],
    ...overrides,
  };
}

test('C++ SDK 单 source 也必须由 manifest 唯一列出', () => {
  const directory = writeFixture('single', manifest(), { 'Fixture.cpp': 'int fixture_entry = 0;\n' });
  const failures = [];
  const plan = readCppSdkSourceManifest(directory, { surface: 'Fixture', failures });
  assert.deepEqual(failures, []);
  assert.deepEqual(plan.sources, ['Fixture.cpp']);
});

for (const row of [
  {
    name: 'missing-manifest',
    manifest: null,
    files: { 'Fixture.cpp': 'int fixture_entry = 0;\n' },
    pattern: /manifest 缺失/u,
  },
  {
    name: 'duplicate-source',
    manifest: manifest({ sources: ['Fixture.cpp', 'Fixture.cpp'] }),
    files: { 'Fixture.cpp': 'int fixture_entry = 0;\n' },
    pattern: /重复、越界或非 canonical/u,
  },
  {
    name: 'missing-part',
    manifest: manifest({ sources: ['Fixture.cpp', 'Fixture.part-000.cpp'] }),
    files: { 'Fixture.cpp': 'int fixture_entry = 0;\n' },
    pattern: /part 缺失/u,
  },
  {
    name: 'stale-extra',
    manifest: manifest(),
    files: { 'Fixture.cpp': 'int fixture_entry = 0;\n', 'Fixture.part-000.cpp': 'int stale = 0;\n' },
    pattern: /过期或额外 part/u,
  },
  {
    name: 'oversized-source',
    manifest: manifest(),
    files: { 'Fixture.cpp': 'x'.repeat(40_000) },
    pattern: /超过40K/u,
  },
]) {
  test(`C++ SDK source manifest 对 ${row.name} fail-closed`, () => {
    const directory = writeFixture(row.name, row.manifest, row.files);
    const failures = [];
    assert.equal(readCppSdkSourceManifest(directory, { surface: 'Fixture', failures }), null);
    assert.match(failures.join('\n'), row.pattern);
  });
}
