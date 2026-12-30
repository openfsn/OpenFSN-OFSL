import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { sha256OfCanonicalJson, sortKeysDeep } from '../../../scripts/release/lib/release-utils.mjs';
import { repoRoot } from './inventoryModel.mjs';
import { readCanonicalTargetReadback } from './targetReadbackModel.mjs';

export const MODULE_DELETION_ALLOWLIST_PATH = 'reports/migrations/v2/modules-deletion-allowlist.json';
const PROFILES = Object.freeze(['crypto', 'filesystem', 'logger']);

export function buildModuleDeletionAllowlist({ root = repoRoot } = {}) {
  const { document, rows } = readCanonicalTargetReadback({ root });
  const artifacts = readJson(root, 'reports/migrations/v2/generator-artifacts.json');
  const declarations = rows
    .map((row) => ({ row, identity: rowIdentity(row.rowId) }))
    .filter(({ row, identity }) => PROFILES.includes(identity.profile) && row.oldSurfaceAction === 'delete')
    .map(({ row, identity }) => ({
      action: row.action,
      kind: identity.kind,
      legacyDeclarationId: identity.declarationId,
      profile: identity.profile,
      rowId: row.rowId,
      targetDeclarationId: row.targetDeclarationId,
    }))
    .sort((left, right) => compare(left.rowId, right.rowId));
  const generatedSurface = (artifacts.oldSurfaceNegative ?? [])
    .filter((entry) => PROFILES.some((profile) => entry.path.includes(`/${profile}/`) || entry.path.includes(`_${profile}.`)))
    .map((entry) => ({
      absent: entry.absent,
      legacyTokens: [...entry.legacyTokens].sort(compare),
      path: entry.path.replaceAll('\\', '/'),
      sha256: entry.sha256,
    }))
    .sort((left, right) => compare(left.path, right.path));
  const allowlist = {
    schemaVersion: 'ofsl-v2-modules-deletion-allowlist-1',
    scope: 'plan0003-independent-module-old-public-surface',
    profiles: [...PROFILES],
    sourceReadback: {
      path: 'reports/migrations/v2/target-readback.json',
      digest: document.readbackDigest,
      indexDigest: document.indexDigest,
    },
    generatorArtifacts: {
      path: 'reports/migrations/v2/generator-artifacts.json',
      indexDigest: artifacts.indexDigest,
    },
    declarations,
    generatedSurface,
    summary: {
      declarationCount: declarations.length,
      generatedSurfacePathCount: generatedSurface.length,
      generatedLegacyTokenCount: generatedSurface.reduce((total, entry) => total + entry.legacyTokens.length, 0),
    },
  };
  return { ...allowlist, allowlistDigest: sha256OfCanonicalJson(allowlist) };
}

export function validateModuleDeletionAllowlist(allowlist, { root = repoRoot, current = true } = {}) {
  assert.equal(allowlist?.schemaVersion, 'ofsl-v2-modules-deletion-allowlist-1', 'modules deletion allowlist schemaVersion 无效');
  assert.deepEqual(allowlist?.profiles, PROFILES, 'modules deletion allowlist profiles 漂移');
  assert.equal(allowlist.allowlistDigest, sha256OfCanonicalJson(withoutField(allowlist, 'allowlistDigest')),
    'modules deletion allowlist digest 漂移');
  assert.equal(allowlist.summary?.declarationCount, allowlist.declarations?.length,
    'modules deletion allowlist declarationCount 漂移');
  assert.equal(allowlist.summary?.generatedSurfacePathCount, allowlist.generatedSurface?.length,
    'modules deletion allowlist generatedSurfacePathCount 漂移');
  assert.equal(allowlist.summary?.generatedLegacyTokenCount,
    allowlist.generatedSurface.reduce((total, entry) => total + entry.legacyTokens.length, 0),
    'modules deletion allowlist tokenCount 漂移');
  assert.equal(new Set(allowlist.declarations.map((entry) => entry.rowId)).size, allowlist.declarations.length,
    'modules deletion allowlist rowId 重复');
  assert.deepEqual(allowlist.declarations.map((entry) => entry.rowId),
    [...allowlist.declarations.map((entry) => entry.rowId)].sort(compare),
    'modules deletion allowlist declarations 未严格排序');
  assert.equal(allowlist.declarations.length, 94, 'modules deletion allowlist declaration 数量漂移');
  assert.ok(allowlist.generatedSurface.length > 0, 'modules deletion allowlist 缺少 generated surface negative');
  assert.equal(allowlist.generatedSurface.every((entry) => entry.absent === true), true,
    'modules deletion allowlist 仍存在 legacy generated token');
  if (current) assert.deepEqual(allowlist, buildModuleDeletionAllowlist({ root }),
    'modules deletion allowlist 未从当前 target readback 重算');
}

export function materializeModuleDeletionAllowlist({ root = repoRoot } = {}) {
  const allowlist = buildModuleDeletionAllowlist({ root });
  validateModuleDeletionAllowlist(allowlist, { root, current: false });
  const path = resolve(root, MODULE_DELETION_ALLOWLIST_PATH);
  writeFileSync(path, `${JSON.stringify(sortKeysDeep(allowlist), null, 2)}\n`, 'utf8');
  return allowlist;
}

export function readModuleDeletionAllowlist({ root = repoRoot, current = true } = {}) {
  const path = resolve(root, MODULE_DELETION_ALLOWLIST_PATH);
  assert.equal(existsSync(path), true, 'modules deletion allowlist 缺失');
  const allowlist = JSON.parse(readFileSync(path, 'utf8'));
  validateModuleDeletionAllowlist(allowlist, { root, current });
  return allowlist;
}

function readJson(root, path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}

function withoutField(value, field) {
  const { [field]: _removed, ...rest } = value;
  return rest;
}

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function rowIdentity(rowId) {
  const [profile, kind, ...declarationParts] = String(rowId).split(':');
  assert.ok(profile && kind && declarationParts.length > 0, `modules deletion allowlist rowId 无效：${rowId}`);
  return { profile, kind, declarationId: declarationParts.join(':') };
}
