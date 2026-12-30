import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { buildModuleDeletionAllowlist } from './moduleDeletionAllowlist.mjs';
import { runMatrix } from '../../modules/v2/run-modules-green.mjs';
import {
  createModulesReceipt,
  transitionCandidateToModulesGreen,
  validateModulesEvidence,
  validateModulesTransition,
} from './modulesReceiptModel.mjs';
import { currentOfstdReceiptModelInputs as liveInputs,
  modulesReceiptModelEvidence as fixtureEvidence } from './currentReceiptModelFixture.mjs';

test('MODULES_GREEN 必须绑定三个 profile、聚合证据、closure 与 deletion allowlist 并追加 r4', () => {
  const inputs = liveInputs();
  const deletionAllowlist = buildModuleDeletionAllowlist();
  const evidence = fixtureEvidence(inputs.candidate.migrationRunId, deletionAllowlist);
  const receipt = createModulesReceipt({ ...inputs, evidence, deletionAllowlist });
  assert.equal(receipt.coverage.activeMethodCount, 183, '当前 Source 拆分后 crypto/filesystem/logger 全部方法必须计入 active ABI');
  const transitioned = transitionCandidateToModulesGreen({ candidate: inputs.candidate, receipt });

  validateModulesTransition({ ...inputs, candidate: transitioned, receipt });
  assert.equal(transitioned.status, 'modules-green');
  assert.equal(transitioned.manifestRevision, 4);
  assert.deepEqual(
    transitioned.requiredProfiles.filter((profile) => profile.stage === 'modules-green').map((profile) => profile.profile),
    ['crypto', 'filesystem', 'logger'],
  );
  assert.equal(transitioned.requiredProfiles.find((profile) => profile.profile === 'ofstd').stage, 'ofstd-green');
  assert.equal(transitioned.receiptCoverageDigestMap.modules, receipt.coverageDigest);
  assert.equal(transitioned.receipts.moduleReceipt.receiptDigest, receipt.receiptDigest);
});

test('MODULES_GREEN 对缺 profile、skipped vector 或篡改 allowlist 必须 fail-closed', () => {
  const inputs = liveInputs();
  const deletionAllowlist = buildModuleDeletionAllowlist();
  const evidence = fixtureEvidence(inputs.candidate.migrationRunId, deletionAllowlist);

  assert.throws(() => createModulesReceipt({
    ...inputs,
    evidence: { ...evidence, profiles: evidence.profiles.slice(0, 2) },
    deletionAllowlist,
  }), /profile 集合/);
  assert.throws(() => createModulesReceipt({
    ...inputs,
    evidence: {
      ...evidence,
      profiles: evidence.profiles.map((profile) => profile.profile === 'logger'
        ? { ...profile, skippedVectorCount: 1 }
        : profile),
    },
    deletionAllowlist,
  }), /skipped vector/);
  assert.throws(() => createModulesReceipt({
    ...inputs,
    evidence,
    deletionAllowlist: { ...deletionAllowlist, allowlistDigest: '0'.repeat(64) },
  }), /allowlist digest/);
});

test('MODULES_GREEN 接纳当前受管 Crypto 三套向量的双轨精确计数', () => {
  const migrationRunId = 'modules-current-crypto-catalog';
  const deletionAllowlist = buildModuleDeletionAllowlist();
  const evidence = fixtureEvidence(migrationRunId, deletionAllowlist);
  const catalog = cryptoVectorCatalog();
  evidence.profiles[0] = profile('crypto', 117, catalog.cpp.length, catalog.wasm.length);
  assert.doesNotThrow(() => validateModulesEvidence(evidence, { migrationRunId }));
});

test('R4 Crypto 复用原精确计数表解析受管向量的双轨 TAP', () => {
  const catalog = cryptoVectorCatalog();
  const executions = [];
  const result = runMatrix('crypto', undefined, undefined, (args, label, timeout) => {
    executions.push({ args, label });
    assert.equal(timeout, 60_000);
    return { stdout: args[0] === 'tests/framework/matrix-runner.mjs' ? matrixTap(catalog) : acceptanceTap() };
  });
  assert.deepEqual(executions, [
    { args: ['tests/framework/matrix-runner.mjs', 'crypto'], label: 'crypto matrix' },
    { args: ['tests/crypto/check-crypto-native.mjs', '--run-only'], label: 'crypto native acceptance' },
    { args: ['tests/crypto/check-crypto-wasm.mjs', '--run-only'], label: 'crypto wasm acceptance' },
  ]);
  assert.equal(result.activeMethodCount, 117, 'activeMethodCount 记录 Native ABI，包含 native_runtime_abi 方法');
  assert.equal(result.nativeVectorCount, catalog.cpp.length);
  assert.equal(result.wasmVectorCount, catalog.wasm.length);
});

test('R4 Crypto 原真实入口的失败、skip或不完整TAP不得被矩阵通过掩盖', () => {
  const catalog = cryptoVectorCatalog();
  for (const entry of ['native', 'wasm']) {
    for (const invalid of [acceptanceTap().replace('# fail 0', '# fail 1'),
      acceptanceTap().replace('# skipped 0', '# skipped 1'), '']) {
      assert.throws(() => runMatrix('crypto', undefined, undefined, (args) => ({
        stdout: args[0] === 'tests/framework/matrix-runner.mjs' ? matrixTap(catalog)
          : args[0].includes(`-${entry}.mjs`) ? invalid : acceptanceTap(),
      })));
    }
  }
});

test('R4 Crypto 三次真实执行继承同一候选布局且不改变矩阵向量数', () => {
  const outputLayout = { paths: { outputBaseRoot: resolve(import.meta.dirname, '../../../temp/modules-r4-layout-fixture'),
    mode: 'release', candidateId: 'r4-layout-fixture' } };
  const layoutArgs = ['--output-root', outputLayout.paths.outputBaseRoot, '--mode', 'release', '--candidate-id', 'r4-layout-fixture'];
  const executions = [];
  const result = runMatrix('crypto', undefined, undefined, (args, _label, timeout, layout) => {
    assert.equal(layout, outputLayout);
    assert.equal(timeout, 60_000);
    assert.deepEqual(args.slice(2), layoutArgs);
    executions.push(args);
    return { stdout: args[0].includes('matrix-runner') ? matrixTap(cryptoVectorCatalog()) : acceptanceTap() };
  }, outputLayout);
  assert.equal(executions.length, 3);
  assert.equal(result.nativeVectorCount, 83);
  assert.equal(result.wasmVectorCount, 83);
});

test('R4 Crypto 缺 Native、缺 WASM、多向量或失败 TAP 均拒绝', () => {
  const catalog = cryptoVectorCatalog();
  for (const [adapter, message] of [['cpp', /Native vector count 漂移/u], ['wasm', /WASM vector count 漂移/u]]) {
    for (const rows of [catalog[adapter].slice(1), [...catalog[adapter], catalog[adapter][0]]]) {
      const altered = { ...catalog, [adapter]: rows };
      assert.throws(() => runMatrix('crypto', undefined, undefined, () => ({ stdout: matrixTap(altered) })), message);
    }
  }
  assert.throws(() => runMatrix('crypto', undefined, undefined, () => ({ stdout: matrixTap(catalog, 1) })), /matrix 存在失败/u);
  assert.throws(() => runMatrix('crypto', undefined, undefined, () => ({ stdout: `${matrixTap(catalog)}# skipped 1\n` })), /skipped/u);
});

test('MODULES_GREEN Crypto receipt 对双轨缺失、超量与 skip 均拒绝', () => {
  const migrationRunId = 'modules-crypto-count-rejection';
  const deletionAllowlist = buildModuleDeletionAllowlist();
  const catalog = cryptoVectorCatalog();
  for (const [adapter, key] of [['cpp', 'nativeVectorCount'], ['wasm', 'wasmVectorCount']]) {
    for (const delta of [-1, 1]) {
      const evidence = fixtureEvidence(migrationRunId, deletionAllowlist);
      evidence.profiles[0] = profile('crypto', 117,
        catalog.cpp.length + (adapter === 'cpp' ? delta : 0),
        catalog.wasm.length + (adapter === 'wasm' ? delta : 0));
      assert.throws(() => validateModulesEvidence(evidence, { migrationRunId }), new RegExp(`crypto\\.${key} 漂移`, 'u'));
    }
  }
  const evidence = fixtureEvidence(migrationRunId, deletionAllowlist);
  evidence.profiles[0].skippedVectorCount = 1;
  assert.throws(() => validateModulesEvidence(evidence, { migrationRunId }), /存在 skipped vector/u);
});

function matrixTap(catalog, fail = 0) {
  const names = Object.entries(catalog).flatMap(([adapter, vectors]) => vectors.map(vector => `crypto/${vector.id}/${adapter}`));
  return `${names.map((name, index) => `ok ${index + 1} - ${name}`).join('\n')}\n# fail ${fail}\n`;
}

function acceptanceTap() {
  return 'TAP version 13\nok 1 - 原真实入口\n1..1\n# tests 1\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';
}

function cryptoVectorCatalog() {
  const directory = resolve(import.meta.dirname, '../../modules/crypto');
  const manifest = JSON.parse(readFileSync(resolve(directory, 'matrix.manifest.json'), 'utf8'));
  const vectors = manifest.suites.flatMap(suite => JSON.parse(readFileSync(resolve(directory, 'vectors', `${suite}.json`), 'utf8')));
  assert.equal(new Set(vectors.map(vector => vector.id)).size, vectors.length, '受管向量 ID 不得重复');
  assert.deepEqual(manifest.tier1, ['wasm', 'cpp']);
  return Object.fromEntries(manifest.tier1.map(adapter => [adapter, vectors.filter(vector =>
    (!vector.adapters || vector.adapters.includes(adapter)) && !(vector.skipAdapters ?? []).includes(adapter))]));
}

function profile(profileName, activeMethodCount, nativeVectorCount, wasmVectorCount) {
  const body = { profile: profileName, activeMethodCount, nativeVectorCount, wasmVectorCount, skippedVectorCount: 0 };
  return { ...body, resultDigest: sha256OfCanonicalJson(body) };
}
