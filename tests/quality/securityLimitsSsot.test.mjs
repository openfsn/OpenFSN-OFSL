// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics
// 安全限额唯一 SSOT 链定向单测：校验 security-limits.json、Schema、C++/TS 生成产物与单调性检查。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { repoRoot, validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';
import {
  SECURITY_LIMITS_SCHEMA_PATH,
  validateSecurityLimits,
} from '../../scripts/quality/check-security-limits.mjs';
import {
  buildCppSecurityLimitsHeader,
  buildTsSecurityLimitsModule,
  CPP_SECURITY_LIMITS_PATH,
  SECURITY_LIMITS_REGISTRY_PATH,
  syncSecurityLimits,
  TS_SECURITY_LIMITS_PATH,
} from '../../scripts/quality/sync-security-limits.mjs';

const registry = JSON.parse(readFileSync(resolve(repoRoot, SECURITY_LIMITS_REGISTRY_PATH), 'utf8'));
const schema = JSON.parse(readFileSync(resolve(repoRoot, SECURITY_LIMITS_SCHEMA_PATH), 'utf8'));
const byKey = new Map(registry.limits.map((item) => [item.key, item]));

test('security-limits.json 通过 Draft 2020-12 Schema 与强 SSOT 门禁校验', () => {
  assert.deepEqual(validateJsonAgainstSchema(registry, schema), []);
  assert.deepEqual(validateSecurityLimits({ registry, schema, root: repoRoot, checkSync: true }), []);
  assert.equal(syncSecurityLimits({ root: repoRoot, write: false }).ok, true);
});

test('Spec0003 关键校准数值与分档条目全部精准落表', () => {
  assert.equal(byKey.get('managedUriMaxBytes')?.default, 4096);
  assert.equal(byKey.get('managedUriMaxBytes')?.hardMax, 16384);
  assert.equal(byKey.get('httpMaxBodyBytes')?.hardMax, 16777216);
  assert.equal(byKey.get('zstdWindowLogMax')?.default, 24);
  assert.equal(byKey.get('zstdWindowLogMax')?.hardMax, 27);
  assert.equal(byKey.get('allocSingleMaxBytes')?.default, 268435456);
  assert.deepEqual(byKey.get('allocSingleMaxBytes')?.hardMax, {
    wasm32: 268435456,
    native: 1073741824,
  });
  assert.deepEqual(byKey.get('handlesPerInstanceMax')?.default, {
    osIo: 1024,
    lightweightValue: 65536,
  });
  assert.deepEqual(byKey.get('handlesPerInstanceMax')?.hardMax, {
    osIo: 4096,
    lightweightValue: 262144,
  });
  assert.deepEqual(byKey.get('handlesPerInstanceMax')?.tiers, {
    osIo: { slotBitsMin: 14, slotBitsMax: 16 },
    lightweightValue: { slotBitsMin: 14, slotBitsMax: 16 },
  });
  assert.deepEqual(byKey.get('pbkdf2Iterations')?.default, {
    storage: 100000,
    crypto_pkcs8: 50000,
    passwordHashPolicy: 600000,
  });
  assert.equal(byKey.get('pbkdf2Iterations')?.hardMin, 1);
  assert.equal(byKey.get('pbkdf2Iterations')?.hardMax, 2000000);
  assert.equal(byKey.get('tpmMaxCallsPerMin')?.default, 30);
  assert.equal(byKey.get('tpmMaxCallsPerMin')?.windowMs, 60000);
});

test('生成的 C/C++17 头文件与纯 TS 模块满足语法契约、字节规范与双端分档要求', () => {
  const headerBytes = readFileSync(resolve(repoRoot, CPP_SECURITY_LIMITS_PATH));
  const headerText = headerBytes.toString('utf8');
  const tsBytes = readFileSync(resolve(repoRoot, TS_SECURITY_LIMITS_PATH));
  const tsText = tsBytes.toString('utf8');

  assert.equal(headerBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), false);
  assert.equal(tsBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), false);
  assert.equal(headerText.includes('\r'), false);
  assert.equal(tsText.includes('\r'), false);
  assert.ok(headerBytes.length <= 40000);
  assert.ok(tsBytes.length <= 40000);

  const firstLine = headerText.split('\n')[0];
  assert.match(firstLine, /^\/\/ .*scripts\/quality\/sync-security-limits\.mjs.*禁止手工编辑/u);
  assert.ok(headerText.includes('#ifndef OFSN_SECURITY_LIMITS_H'));
  assert.ok(headerText.includes('#if defined(__wasm__) || defined(__EMSCRIPTEN__)'));
  assert.ok(headerText.includes('#define OFSN_LIMIT_ALLOC_SINGLE_MAX_BYTES_HARD_MAX OFSN_LIMIT_ALLOC_SINGLE_MAX_BYTES_HARD_MAX_WASM32'));
  assert.ok(headerText.includes('namespace ofsl::runtime::limits {'));
  assert.ok(headerText.includes('inline constexpr std::uint64_t kAllocSingleMaxBytesHardMax = OFSN_LIMIT_ALLOC_SINGLE_MAX_BYTES_HARD_MAX;'));
  assert.equal(headerText, buildCppSecurityLimitsHeader(registry));

  assert.ok(tsText.includes('export const OFSL_SECURITY_LIMITS = Object.freeze({'));
  assert.ok(tsText.includes('export type OfslSecurityLimitKey = keyof typeof OFSL_SECURITY_LIMITS;'));
  assert.equal(/\bfrom\s+['"]node:/u.test(tsText), false);
  assert.equal(tsText, buildTsSecurityLimitsModule(registry));
});

test('validateSecurityLimits 拒绝重复 key、上下界倒挂与非法 tiers', () => {
  const duplicated = structuredClone(registry);
  duplicated.limits.push(structuredClone(duplicated.limits[0]));
  assert.match(
    validateSecurityLimits({ registry: duplicated, schema, checkSync: false }).join('\n'),
    /duplicate security limit key/,
  );

  const inverted = structuredClone(registry);
  inverted.limits[0].default = inverted.limits[0].hardMax + 1;
  assert.match(
    validateSecurityLimits({ registry: inverted, schema, checkSync: false }).join('\n'),
    /must be <= hardMax/,
  );

  const badMin = structuredClone(registry);
  const pbkdf2 = badMin.limits.find((item) => item.key === 'pbkdf2Iterations');
  pbkdf2.hardMin = 3000000;
  assert.match(
    validateSecurityLimits({ registry: badMin, schema, checkSync: false }).join('\n'),
    /must be <= default/,
  );
});
