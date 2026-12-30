// old26 的报告与物理扫描分层：current-r2 可离线复核报告，初次候选生成才接触生成产物。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import {
  resolveOfslLayoutPath,
  resolveOfslOutputLayoutBinding,
} from '../../../scripts/lib/ofsl-output-layout.mjs';
import { GENERATOR_ARTIFACT_INDEX_PATH, repoRoot } from './inventoryModel.mjs';

const OLD_SURFACE_UNITS = Object.freeze([
  'atomic', 'binary', 'collections', 'crypto_asymmetric', 'crypto_primitives', 'crypto_stream',
  'crypto_symmetric', 'deterministic_random', 'execution', 'filesystem_io', 'filesystem_lock',
  'filesystem_meta', 'filesystem_watch', 'logger', 'math', 'memory_buffer', 'numeric',
  'synchronization', 'text_codec', 'time',
]);

export const OLD_SURFACE_EXPECTED = Object.freeze(OLD_SURFACE_UNITS.flatMap((unit) => {
  const legacyPrefix = unit === 'memory_buffer' ? 'ofsn_memory' : `ofsn_${unit}`;
  return [
    Object.freeze({
      path: `cpp/c_api/ofsn_${unit}.h`,
      legacyTokens: Object.freeze([`${legacyPrefix}_create`, `${legacyPrefix}_destroy`, `${legacyPrefix}_t`]),
    }),
    Object.freeze({
      path: `dist/wasm/${unit}/exports.cmake`,
      legacyTokens: Object.freeze([`_${legacyPrefix}_create`, `_${legacyPrefix}_destroy`]),
    }),
  ];
}));

export function summarizeOldSurfaceEvidence({ root = repoRoot } = {}) {
  const paths = OLD_SURFACE_EXPECTED
    .filter(({ path, legacyTokens }) => {
      const absolute = resolve(root, path);
      return existsSync(absolute) && legacyTokens.some((token) => containsLegacyToken(readFileSync(absolute, 'utf8'), token));
    })
    .map(({ path }) => path);
  return { count: paths.length, expectedCount: OLD_SURFACE_EXPECTED.length, paths };
}

export function validateGeneratedOldSurfaceNegative({ root = repoRoot, sourceRoot = repoRoot, layout = null } = {}) {
  const report = validateReportedOldSurfaceNegative({ root });
  const resolvedLayout = layout ?? resolveOfslOutputLayoutBinding({
    sourceRoot: resolve(sourceRoot),
    args: ['--output-root', resolve(root)],
    environment: process.env,
  });
  const index = readArtifactIndex(root);
  const evidence = new Map((index.oldSurfaceNegative ?? []).map((entry) => [entry.path, entry]));
  for (const expected of OLD_SURFACE_EXPECTED) {
    const bytes = readFileSync(resolveOfslLayoutPath(resolvedLayout, expected.path));
    const entry = evidence.get(expected.path);
    assert.equal(entry.sha256, createHash('sha256').update(bytes).digest('hex'), `old surface negative digest 漂移：${expected.path}`);
    assert.equal(expected.legacyTokens.some((token) => containsLegacyToken(bytes.toString('utf8'), token)), false, `old surface physical token 仍存在：${expected.path}`);
  }
  return report;
}

export function validateReportedOldSurfaceNegative({ root = repoRoot } = {}) {
  const index = readArtifactIndex(root);
  const evidence = new Map((index.oldSurfaceNegative ?? []).map((entry) => [entry.path, entry]));
  assert.equal(evidence.size, OLD_SURFACE_EXPECTED.length, 'old surface negative evidence 数量漂移');
  for (const expected of OLD_SURFACE_EXPECTED) {
    const entry = evidence.get(expected.path);
    assert.ok(entry, `old surface negative evidence 缺失：${expected.path}`);
    assert.deepEqual(entry.legacyTokens, expected.legacyTokens, `old surface negative token 集合漂移：${expected.path}`);
    assert.equal(entry.absent, true, `old surface negative 未闭合：${expected.path}`);
    assert.match(entry.sha256 ?? '', /^[0-9a-f]{64}$/, `old surface negative report digest 无效：${expected.path}`);
  }
  return { count: 0, expectedCount: OLD_SURFACE_EXPECTED.length, paths: [] };
}

function readArtifactIndex(root) {
  const index = JSON.parse(readFileSync(resolve(root, GENERATOR_ARTIFACT_INDEX_PATH), 'utf8'));
  assert.equal(index.schemaVersion, 'ofsl-v2-generator-artifact-index-1', 'old surface generator artifact index schemaVersion 无效');
  const { indexDigest, ...withoutDigest } = index;
  assert.equal(indexDigest, sha256OfCanonicalJson(withoutDigest), 'old surface generator artifact index digest 漂移');
  return index;
}

function containsLegacyToken(text, token) {
  return new RegExp(`\\b${escapeRegex(token)}\\b`).test(text);
}

function escapeRegex(value) {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
}
