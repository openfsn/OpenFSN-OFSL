import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import test from 'node:test';

import { planArtifacts } from '../../scripts/generator/lib/plan-artifacts.mjs';
import {
  createOfslOutputLayoutEnvironment,
  OFSL_OUTPUT_LAYOUT_BINDING_ENV,
  resolveOfslLayoutPath,
  resolveOfslOutputLayout,
} from '../../scripts/lib/ofsl-output-layout.mjs';
import { sha256OfCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';
import { OLD_SURFACE_EXPECTED, validateGeneratedOldSurfaceNegative } from '../../tests/migration/v2/oldSurfaceNegativeModel.mjs';
import { repoRoot } from '../../tests/migration/v2/inventoryModel.mjs';

test('旧表面物理读回使用 Generator Output 且不误读 Source 旧头并保留逻辑 artifact key', () => {
  const temporaryRoot = resolve(repoRoot, 'temp');
  const outputRoot = mkdtempSync(resolve(temporaryRoot, 'ofsl-old-surface-layout-'));
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot });
  const previousLayoutBinding = process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  const scopedEnvironment = createOfslOutputLayoutEnvironment(layout);
  process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV] = scopedEnvironment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  try {
    const entries = OLD_SURFACE_EXPECTED.map((expected) => {
      const [{ outputPath: absolute }] = planArtifacts([['fixture.ejs', expected.path]], outputRoot, [], {
        generatedRoot: layout.paths.generated,
      });
      const text = expected.path.startsWith('dist/')
        ? 'cmake_minimum_required(VERSION 3.24)\n'
        : 'ofsn_status_t ofsn_fixture_check(void);\n';
      mkdirSync(resolve(absolute, '..'), { recursive: true });
      writeFileSync(absolute, text, 'utf8');
      if (expected.path.startsWith('cpp/')) {
        assert.notEqual(readFileSync(resolve(repoRoot, expected.path), 'utf8'), text,
          'Source 旧头必须与 Output 夹具不同，保证能捕获误读');
      }
      assert.equal(existsSync(absolute), true, `物理输入缺失：${absolute}`);
      const bytes = readFileSync(absolute);
      return {
        path: expected.path,
        legacyTokens: expected.legacyTokens,
        absent: true,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      };
    });
    const index = {
      schemaVersion: 'ofsl-v2-generator-artifact-index-1',
      oldSurfaceNegative: entries,
    };
    index.indexDigest = sha256OfCanonicalJson(index);
    const reportPath = resolve(outputRoot, 'reports/migrations/v2/generator-artifacts.json');
    mkdirSync(resolve(reportPath, '..'), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');

    const staleLegacyPath = resolve(outputRoot, 'dist/wasm', OLD_SURFACE_EXPECTED.find(({ path }) => path.startsWith('dist/wasm/')).path.split('/')[2], 'exports.cmake');
    mkdirSync(resolve(staleLegacyPath, '..'), { recursive: true });
    writeFileSync(staleLegacyPath, 'stale legacy output\n', 'utf8');

    const result = validateGeneratedOldSurfaceNegative({ root: outputRoot, sourceRoot: repoRoot });
    assert.equal(result.count, 0);
    assert.equal(result.expectedCount, OLD_SURFACE_EXPECTED.length);
  } finally {
    try {
      const relation = relative(temporaryRoot, outputRoot);
      assert.notEqual(relation, '..');
      assert.equal(relation.startsWith(`..${sep}`), false);
      assert.equal(isLink(outputRoot), false);
      rmSync(outputRoot, { recursive: true, force: true });
    } finally {
      if (previousLayoutBinding === undefined) delete process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
      else process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV] = previousLayoutBinding;
    }
  }
});

function isLink(path) {
  return lstatSync(path).isSymbolicLink();
}
