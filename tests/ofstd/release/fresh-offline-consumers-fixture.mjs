import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import { mkRepoTempDir } from '../../framework/temp-root.mjs';
import {
  createOfslOutputLayoutEnvironment,
  OFSL_OUTPUT_LAYOUT_BINDING_ENV,
  resolveOfslOutputLayout,
} from '../../../scripts/lib/ofsl-output-layout.mjs';

export function withTemporaryEnvironment(overrides, action) {
  const previous = new Map(Object.keys(overrides).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(overrides)) process.env[key] = value;
  try {
    return action();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

export function withFixtureOutputLayout(root, action) {
  const previousBinding = process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  const layout = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: root, mode: 'development' });
  const environment = createOfslOutputLayoutEnvironment(layout);
  const binding = environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  const result = withTemporaryEnvironment({ [OFSL_OUTPUT_LAYOUT_BINDING_ENV]: binding }, () => {
    const scopedBinding = JSON.parse(process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV]);
    assert.equal(scopedBinding.sourceRoot, root);
    assert.equal(scopedBinding.outputBaseRoot, root);
    return action();
  });
  assert.equal(process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV], previousBinding);
  return result;
}

export function readEnvironmentValue(environment, key) {
  const actualKey = Object.keys(environment).find((name) => name.toLowerCase() === key.toLowerCase());
  return actualKey === undefined ? undefined : environment[actualKey];
}

export function createConfiguredFixtureRoot(name) {
  const root = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'fresh-offline-consumers'], name);
  mkdirSync(resolve(root, 'temp'), { recursive: true });
  writeFileSync(resolve(root, 'README.md'), '本目录由 OFSL fresh consumer 测试创建，测试结束后清理。\n', 'utf8');
  writeFileSync(
    resolve(root, 'openfsn.package.json'),
    readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'),
    'utf8',
  );
  return root;
}
