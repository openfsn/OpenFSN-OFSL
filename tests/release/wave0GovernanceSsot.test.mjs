import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

import {
  RELEASE_ELIGIBLE_MODULES,
  commandGatesForModule,
  listReleaseEligibleModules as listGateEligibleModules,
  moduleCommandGates,
} from '../../scripts/release/lib/commandGates.mjs';
import {
  RELEASE_ELIGIBLE_MODULES as LEAF_RELEASE_ELIGIBLE_MODULES,
  resolveActiveReleaseProfiles,
} from '../../scripts/release/lib/release-eligible-modules.mjs';
import {
  isActiveProfile,
  isReleaseEligibleModule,
  listActiveProfiles,
  listReleaseEligibleModules,
} from '../../scripts/release/module-profiles.mjs';
import { requiredArchivePaths } from '../../scripts/release/lib/release-binding.mjs';
import { verifyModuleGovernanceSsot } from '../../scripts/quality/check-api-matrix.mjs';
import { loadSchema, repoRoot, validateAgainstSchema } from '../../scripts/release/lib/release-utils.mjs';

const readJson = (path) => JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));

test('module-profiles 严格区分 activeProfiles (modules.json) 与 release-eligible (commandGates.mjs)', () => {
  const registry = readJson('ofsl/registry/modules.json');
  const productConfig = readJson('openfsn.package.json');
  const configuredProfiles = productConfig?.extensions?.['openfsn.ofsl']?.options?.profiles ?? [];
  const active = listActiveProfiles();
  assert.deepEqual(active, registry.activeProfiles);
  assert.deepEqual([...resolveActiveReleaseProfiles()], configuredProfiles);
  assert.deepEqual(new Set(configuredProfiles), new Set(registry.activeProfiles));
  assert.ok(active.length >= 41, `预期 activeProfiles 数量 >= 41，实际：${active.length}`);
  assert.equal(isActiveProfile('database'), true);
  assert.equal(isActiveProfile('crypto_gm'), true);
  assert.equal(isActiveProfile('crypto_ext'), false);
  assert.equal(isActiveProfile('filesystem_ext'), false);
  assert.equal(isActiveProfile('storage'), true);
  assert.equal(isActiveProfile('archive'), true);
  assert.equal(isActiveProfile('nonexistent_profile'), false);

  const eligible = listReleaseEligibleModules();
  assert.deepEqual(eligible, listGateEligibleModules());
  assert.deepEqual(eligible, [...RELEASE_ELIGIBLE_MODULES]);
  assert.deepEqual([...RELEASE_ELIGIBLE_MODULES], [...LEAF_RELEASE_ELIGIBLE_MODULES]);
  assert.equal(isReleaseEligibleModule('ofstd'), true);
  assert.equal(isReleaseEligibleModule('foundation'), true);
  assert.equal(isReleaseEligibleModule('database'), true);
  assert.equal(isReleaseEligibleModule('storage'), false);
  assert.equal(isReleaseEligibleModule('archive'), false);
});

test('artifact-manifest schema enum 与 modules.json activeProfiles 强 SSOT 对齐且拒绝 invalid', () => {
  const registry = readJson('ofsl/registry/modules.json');
  const schema = loadSchema('ofsl/schema/artifact-manifest.v1.schema.json');
  const ssot = verifyModuleGovernanceSsot({ registry, manifestSchema: schema });
  assert.deepEqual(new Set(ssot.manifestEnum), new Set(['foundation', ...registry.activeProfiles]));

  const baseManifest = {
    version: '2.20.0',
    module: 'database',
    profile: 'database',
    gitCommit: 'a'.repeat(40),
    toolVersions: { node: '22.22.2' },
    artifacts: [{
      path: 'dist/wasm/database/database.wasm',
      kind: 'wasm',
      module: 'database',
      platform: 'web',
      arch: 'wasm32',
      sha256: 'b'.repeat(64),
      sizeBytes: 0,
    }],
    sbom: [],
  };

  for (const mod of ['foundation', ...registry.activeProfiles]) {
    assert.deepEqual(validateAgainstSchema({ ...baseManifest, module: mod }, schema), [], `应接受 active 模块: ${mod}`);
  }
  assert.notDeepEqual(validateAgainstSchema({ ...baseManifest, module: 'invalid' }, schema), []);

  assert.throws(
    () => verifyModuleGovernanceSsot({
      registry,
      manifestSchema: { properties: { module: { enum: ['foundation', 'crypto'] } } },
    }),
    /不一致/,
  );
  assert.throws(
    () => verifyModuleGovernanceSsot({
      registry,
      manifestSchema: schema,
      releaseEligibleModules: ['crypto', 'ghost_module'],
    }),
    /未对齐/,
  );
  assert.throws(
    () => verifyModuleGovernanceSsot({
      registry: { ...registry, activeProfiles: registry.activeProfiles.filter((name) => name !== 'crypto') },
      manifestSchema: {
        properties: {
          module: { enum: schema.properties.module.enum.filter((name) => name !== 'crypto') },
        },
      },
    }),
    /未对齐.*crypto/,
  );
});

test('直接导入 commandGates.mjs（不导入 build-audit-report.mjs）可立即调用 foundation gates', async () => {
  const cmdGates = commandGatesForModule('foundation', '2.20.0');
  const modGates = moduleCommandGates('foundation', '2.20.0');
  assert.deepEqual(cmdGates.map((gate) => gate.name), ['schema', 'compiler', 'generator', 'registry']);
  assert.equal(modGates.length, 9);

  const isolatedUrl = `${pathToFileURL(resolve(repoRoot, 'scripts/release/lib/commandGates.mjs')).href}?isolated=1`;
  const isolatedGates = await import(isolatedUrl);
  assert.deepEqual(
    isolatedGates.commandGatesForModule('foundation', '2.20.0').map((gate) => gate.name),
    ['schema', 'compiler', 'generator', 'registry'],
  );
  assert.equal(isolatedGates.moduleCommandGates('foundation', '2.20.0').length, 9);
});

test('ofstd 移出 activeProfiles 或标为 staged 时 verifyModuleGovernanceSsot 必拒绝 foundation', () => {
  const registry = readJson('ofsl/registry/modules.json');
  const schema = loadSchema('ofsl/schema/artifact-manifest.v1.schema.json');
  const schemaWithoutFoundation = {
    properties: {
      module: { enum: schema.properties.module.enum.filter((name) => name !== 'foundation') },
    },
  };

  const withoutOfstd = {
    ...registry,
    activeProfiles: registry.activeProfiles.filter((name) => name !== 'ofstd'),
  };
  assert.throws(
    () => verifyModuleGovernanceSsot({
      registry: withoutOfstd,
      manifestSchema: {
        properties: {
          module: { enum: schemaWithoutFoundation.properties.module.enum.filter((name) => name !== 'ofstd') },
        },
      },
      releaseEligibleModules: ['foundation'],
    }),
    /未对齐.*foundation/,
  );
  assert.throws(
    () => verifyModuleGovernanceSsot({
      registry: withoutOfstd,
      manifestSchema: schema,
      releaseEligibleModules: ['foundation'],
    }),
    /不一致.*extra=\[foundation, ofstd\]/,
  );

  const stagedOfstd = {
    ...registry,
    sdkCompositions: {
      ...registry.sdkCompositions,
      ofstd: { ...registry.sdkCompositions.ofstd, staged: true },
    },
  };
  assert.throws(
    () => verifyModuleGovernanceSsot({
      registry: stagedOfstd,
      manifestSchema: schemaWithoutFoundation,
    }),
    /未对齐.*foundation/,
  );
});

test('release-binding 对 >= 2.20.0 解绑 Plan0033 并保持 1.x / 2.0.0 / 2.19.0 历史行为不变', () => {
  const legacyPlan = 'docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md';
  const v220Roadmap = 'docs/_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md';

  assert.equal(requiredArchivePaths('1.0.0').includes(legacyPlan), true);
  assert.equal(requiredArchivePaths('2.19.0').includes(legacyPlan), true);
  assert.equal(requiredArchivePaths('2.0.0').includes(legacyPlan), false);

  for (const ver of ['2.20.0', '2.25.0', '3.0.0']) {
    const paths = requiredArchivePaths(ver);
    assert.equal(paths.includes(v220Roadmap), true, `${ver} 应绑定 v2.20-v2.25 roadmap`);
    assert.equal(paths.includes(legacyPlan), false, `${ver} 不得再硬锁历史 Plan0033`);
  }
});

test('THIRD_PARTY_NOTICES 已清理淘汰项并补全 7 项在仓三方库及 Wave 0 准入声明', () => {
  const noticesPath = resolve(repoRoot, 'THIRD_PARTY_NOTICES');
  const buf = readFileSync(noticesPath);
  assert.equal(buf.includes('\r\n'), false, 'THIRD_PARTY_NOTICES 必须为 LF');
  assert.ok(buf.length <= 40_000, `THIRD_PARTY_NOTICES 必须 ≤ 40,000 B，当前 ${buf.length}`);

  const text = buf.toString('utf8');
  assert.doesNotMatch(text, /CivetWeb|civetweb/i);
  assert.doesNotMatch(text, /Mbed TLS|mbedtls/i);
  assert.match(text, /Wave 0/);
  assert.match(text, /SHA-256/);

  const requiredEntries = [
    ['aws-lc', '1.73.0', 'Apache-2.0 AND ISC'],
    ['brotli', '1.2.1', 'MIT'],
    ['zstd', '1.5.7', 'BSD-3-Clause'],
    ['llhttp', '9.5.0', 'MIT'],
    ['nghttp2', '1.69.0', 'MIT'],
    ['nghttp3', '1.9.0', 'MIT'],
    ['ngtcp2', '1.9.1', 'MIT'],
  ];
  for (const [id, version, spdx] of requiredEntries) {
    assert.ok(text.includes(`third_party/${id}/`), `缺少 third_party/${id}/ 路径`);
    assert.ok(text.includes(version), `缺少 ${id} 版本 ${version}`);
    assert.ok(text.includes(spdx), `缺少 ${id} SPDX ${spdx}`);
  }
});
