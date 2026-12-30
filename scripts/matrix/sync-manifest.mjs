#!/usr/bin/env node
// 从 modules.json 同步 tests/modules/<m>/matrix.manifest.json（保留 manifest.adapters）。
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deepEqual, readJson, repoRoot } from '../lib/ofsl-contract-utils.mjs';
import { loadModulesRegistry, resolveModuleProfile } from '../generator/load-sdk-targets.mjs';
import { buildSyncedManifest, pickComparableFields } from './manifest-sync-model.mjs';

main();

function main() {
  const { moduleName, checkOnly } = parseArgs(process.argv.slice(2));
  const failures = [];
  const profile = resolveModuleProfile(moduleName, failures);
  if (failures.length > 0) {
    console.error(failures.join('\n'));
    process.exit(1);
  }

  const registry = loadModulesRegistry();
  const ofstd = registry.sdkCompositions?.ofstd;
  const isOfstdUnit = ofstd?.contractUnits?.includes(moduleName);
  const manifestRelativePath = isOfstdUnit
    ? moduleName === 'foundation'
      ? 'tests/modules/ofstd/matrix.manifest.json'
      : `tests/modules/ofstd/${moduleName}.matrix.manifest.json`
    : `tests/modules/${moduleName}/matrix.manifest.json`;
  const manifestPath = resolve(repoRoot, manifestRelativePath);
  if (!existsSync(manifestPath)) {
    console.error(`manifest 不存在: ${manifestRelativePath}`);
    process.exit(1);
  }

  const existing = readJson(manifestRelativePath);
  const synced = buildSyncedManifest(moduleName, profile, existing, moduleName === 'foundation' && isOfstdUnit ? ofstd.matrix : null);

  if (checkOnly) {
    const actual = pickComparableFields(existing);
    const expected = pickComparableFields(synced);
    if (!deepEqual(actual, expected)) {
      console.error(`[sync:matrix-manifest] drift: tests/modules/${moduleName}/matrix.manifest.json 与 modules.json 不一致`);
      process.exit(1);
    }
    console.log(`[sync:matrix-manifest] OK ${manifestRelativePath}`);
    return;
  }

  writeFileSync(manifestPath, `${JSON.stringify(synced, null, 2)}\n`, 'utf8');
  console.log(`[sync:matrix-manifest] synced ${manifestRelativePath}`);
}

function parseArgs(argv) {
  let moduleName = null;
  let checkOnly = false;
  for (const arg of argv) {
    if (arg === '--check') {
      checkOnly = true;
      continue;
    }
    if (arg.startsWith('-')) {
      console.error(`未知参数: ${arg}`);
      process.exit(1);
    }
    if (moduleName) {
      console.error('用法: node scripts/matrix/sync-manifest.mjs <module> [--check]');
      process.exit(1);
    }
    moduleName = arg;
  }
  if (!moduleName) {
    console.error('用法: node scripts/matrix/sync-manifest.mjs <module> [--check]');
    process.exit(1);
  }
  return { moduleName, checkOnly };
}
