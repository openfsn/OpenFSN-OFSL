import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const repoRoot = resolve(import.meta.dirname, '..', '..');

test('compiler --profile v2 --all-modules 编译 registry.modules 中的每个正式 DSL', () => {
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const outputRoot = mkdtempSync(resolve(tempRoot, 'compiler-v2-registry-'));
  try {
    const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
    const moduleNames = Object.keys(registry.modules).sort();
    const result = spawnSync(
      process.execPath,
      ['scripts/compiler/compile-dsl.mjs', '--all-modules', '--profile', 'v2', '--out-dir', outputRoot],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

    assert.equal(result.status, 0, output);
    assert.match(output, new RegExp(`compiled ${moduleNames.length} DSL source\\(s\\)`, 'u'));
    for (const moduleName of moduleNames) {
      assert.equal(
        existsSync(resolve(outputRoot, `ofsl/ir/${moduleName}/${moduleName}.ir.json`)),
        true,
        `missing registry module IR: ${moduleName}`,
      );
      assert.equal(
        existsSync(resolve(outputRoot, `ofsl/idl/${moduleName}/${moduleName}.json`)),
        true,
        `missing registry module IDL: ${moduleName}`,
      );
    }
  } finally {
    rmSync(outputRoot, { recursive: true, force: true });
  }
});
