#!/usr/bin/env node
// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics
// 安全限额唯一 SSOT 门禁：校验 security-limits.json 的 Schema 合规性、key 唯一性、
// 数值单调性（hardMin <= default <= hardMax）以及 C++/TS 生成产物字节一致性。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertNoFailures,
  repoRoot,
  validateJsonAgainstSchema,
} from '../lib/ofsl-contract-utils.mjs';
import {
  CPP_SECURITY_LIMITS_PATH,
  SECURITY_LIMITS_REGISTRY_PATH,
  syncSecurityLimits,
  TS_SECURITY_LIMITS_PATH,
} from './sync-security-limits.mjs';

export const SECURITY_LIMITS_SCHEMA_PATH = 'ofsl/schema/security-limits.schema.json';

function compareBounds(key, lowLabel, lowValue, highLabel, highValue, failures) {
  if (typeof lowValue === 'number' && typeof highValue === 'number') {
    if (lowValue > highValue) {
      failures.push(`${key}: ${lowLabel} (${lowValue}) must be <= ${highLabel} (${highValue})`);
    }
    return;
  }
  if (typeof lowValue === 'number' && highValue && typeof highValue === 'object') {
    for (const [tier, tierHigh] of Object.entries(highValue)) {
      if (typeof tierHigh === 'number' && lowValue > tierHigh) {
        failures.push(`${key}: ${lowLabel} (${lowValue}) must be <= ${highLabel}.${tier} (${tierHigh})`);
      }
    }
    return;
  }
  if (lowValue && typeof lowValue === 'object' && typeof highValue === 'number') {
    for (const [tier, tierLow] of Object.entries(lowValue)) {
      if (typeof tierLow === 'number' && tierLow > highValue) {
        failures.push(`${key}: ${lowLabel}.${tier} (${tierLow}) must be <= ${highLabel} (${highValue})`);
      }
    }
    return;
  }
  if (lowValue && typeof lowValue === 'object' && highValue && typeof highValue === 'object') {
    for (const [tier, tierLow] of Object.entries(lowValue)) {
      if (!(tier in highValue)) {
        failures.push(`${key}: ${highLabel} missing tier '${tier}' present in ${lowLabel}`);
        continue;
      }
      const tierHigh = highValue[tier];
      if (typeof tierLow === 'number' && typeof tierHigh === 'number' && tierLow > tierHigh) {
        failures.push(`${key}: ${lowLabel}.${tier} (${tierLow}) must be <= ${highLabel}.${tier} (${tierHigh})`);
      }
    }
  }
}

export function validateSecurityLimits({
  registry,
  schema,
  root = repoRoot,
  checkSync = true,
} = {}) {
  const failures = [];
  if (schema) {
    failures.push(...validateJsonAgainstSchema(registry, schema));
  }

  const seenKeys = new Set();
  for (const entry of registry?.limits ?? []) {
    if (seenKeys.has(entry.key)) {
      failures.push(`duplicate security limit key: ${entry.key}`);
    } else {
      seenKeys.add(entry.key);
    }

    if (entry.hardMin !== undefined) {
      compareBounds(entry.key, 'hardMin', entry.hardMin, 'default', entry.default, failures);
      compareBounds(entry.key, 'hardMin', entry.hardMin, 'hardMax', entry.hardMax, failures);
    }
    compareBounds(entry.key, 'default', entry.default, 'hardMax', entry.hardMax, failures);

    if (entry.tiers && typeof entry.tiers === 'object') {
      for (const [tierName, tierMeta] of Object.entries(entry.tiers)) {
        if (tierMeta && typeof tierMeta === 'object' && !Array.isArray(tierMeta)) {
          if (typeof tierMeta.slotBitsMin === 'number' && typeof tierMeta.slotBitsMax === 'number'
              && tierMeta.slotBitsMin > tierMeta.slotBitsMax) {
            failures.push(`${entry.key}: tiers.${tierName}.slotBitsMin (${tierMeta.slotBitsMin}) must be <= slotBitsMax (${tierMeta.slotBitsMax})`);
          }
        }
      }
    }
  }

  if (checkSync) {
    const syncResult = syncSecurityLimits({ root, write: false });
    for (const driftedPath of syncResult.drifted) {
      failures.push(`${driftedPath}: 与 ${SECURITY_LIMITS_REGISTRY_PATH} 不同步，请运行 node scripts/quality/sync-security-limits.mjs --write`);
    }
  }

  return failures;
}

function main() {
  const registry = JSON.parse(readFileSync(resolve(repoRoot, SECURITY_LIMITS_REGISTRY_PATH), 'utf8'));
  const schema = JSON.parse(readFileSync(resolve(repoRoot, SECURITY_LIMITS_SCHEMA_PATH), 'utf8'));
  const failures = validateSecurityLimits({ registry, schema, root: repoRoot, checkSync: true });
  assertNoFailures(
    failures,
    `security limits SSOT verified (${registry.limits.length} entries, synced to ${CPP_SECURITY_LIMITS_PATH} & ${TS_SECURITY_LIMITS_PATH})`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
