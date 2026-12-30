import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import test from 'node:test';

import { assertBaselineSelection, diffAbi, diffAgainst } from '../../scripts/release/diff-baseline.mjs';
import { resolveReleaseGateRequest } from '../../scripts/release/release-gate.mjs';
import { buildAuditReport, moduleCommandGates, resolveBaselineGateResult } from '../../scripts/release/build-audit-report.mjs';
import { buildOfstdFormalProfile } from '../../scripts/release/lib/ofstd-formal-profile.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { repoRoot } from '../../scripts/release/lib/release-utils.mjs';
import { resolve } from 'node:path';
import { createWasmFunctionExports } from './wasmFixtures.mjs';

test('已有受管 baseline 时必须显式指定 --against', () => {
  assert.throws(
    () => assertBaselineSelection(null),
    /已有 crypto 受管 baseline.*--against/,
  );
  assert.throws(
    () => diffAgainst('none'),
    /已有 crypto 受管 baseline.*--against/,
  );
});

test('指定不存在的 baseline 必须 fail-fast', () => {
  assert.throws(
    () => assertBaselineSelection('9.9.9-missing'),
    /baseline 9\.9\.9-missing 不存在或不完整/,
  );
});

test('完整的 0.1.0 baseline 可进入真实 add-only diff', (t) => {
  const selection = assertBaselineSelection('0.1.0');
  assert.equal(selection.firstRelease, false);
  assert.equal(selection.againstVersion, '0.1.0');

  mkdirSync(resolve(repoRoot, 'temp'), { recursive: true });
  const outputRoot = mkdtempSync(resolve(repoRoot, 'temp', `release-baseline-selection-${process.pid}-`));
  t.after(() => rmSync(outputRoot, { recursive: true, force: true }));
  writeFileSync(resolve(outputRoot, 'README.md'), '归属：release baseline 选择测试夹具，测试结束后清理。\n', { flag: 'wx' });
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode: 'release', candidateId: 'baseline-selection-fixture' });
  const wasmRoot = resolve(layout.paths.generated, 'wasm', 'crypto');
  mkdirSync(wasmRoot, { recursive: true });
  writeFileSync(resolve(wasmRoot, 'exports.cmake'), 'set(OFSL_WASM_EXPORTS "_ofsn_fixture_crypto_call")\n', { flag: 'wx' });
  writeFileSync(resolve(wasmRoot, 'crypto.wasm'), createWasmFunctionExports(['ofsn_fixture_crypto_call']), { flag: 'wx' });
  const result = diffAgainst('0.1.0', { layout });
  assert.equal(result.firstRelease, false);
  assert.equal(result.againstVersion, '0.1.0');
  assert.ok(result.findings.some(({ code, message }) => code === 'ABI_BREAKING_CHANGE' && message.includes('abi.wasm_exports')));
});

test('OFSTD alias baseline selection 使用 foundation canonical 路径', () => {
  const selection = assertBaselineSelection('0.8.0', { moduleName: 'ofstd' });
  assert.equal(selection.firstRelease, false);
  assert.equal(selection.againstVersion, '0.8.0');
});

test('release gate 在执行昂贵门禁前拒绝遗漏 --against', () => {
  assert.throws(
    () => resolveReleaseGateRequest(['0.1.0', '--delivery-root=temp/delivery-candidates/0.1.0/crypto']),
    /已有 crypto 受管 baseline.*--against/,
  );
});

test('release gate 缺少 delivery root 必须 fail-closed', () => {
  assert.throws(
    () => resolveReleaseGateRequest(['0.1.0', '--against=0.1.0']),
    /必须显式指定 --delivery-root/,
  );
  assert.throws(
    () => buildAuditReport('0.1.0', { against: '0.1.0', moduleName: 'crypto' }),
    /必须显式指定 --delivery-root/,
  );
});

test('release gate 支持显式 filesystem module 参数且默认保持 crypto', () => {
  const cryptoRequest = resolveReleaseGateRequest(['0.1.0', '--against=0.1.0', '--delivery-root=temp/delivery-candidates/0.1.0/crypto']);
  assert.equal(cryptoRequest.moduleName, 'crypto');

  const filesystemRequest = resolveReleaseGateRequest(['0.1.0', '--against=none', '--module=filesystem', '--delivery-root=temp/delivery-candidates/0.1.0/filesystem']);
  assert.equal(filesystemRequest.moduleName, 'filesystem');
  assert.equal(filesystemRequest.against, 'none');
  assert.match(filesystemRequest.deliveryRoot, /temp[\\/]delivery-candidates[\\/]0\.1\.0[\\/]filesystem$/);
});

test('release gate 显式传递同一候选 DAG 的已验证构建复用请求', () => {
  const request = resolveReleaseGateRequest([
    '2.0.0',
    '--against=0.1.0',
    '--module=crypto',
    '--reuse-validated-build',
    '--delivery-root=temp/delivery-candidates/2.0.0/crypto',
  ]);
  assert.equal(request.reuseValidatedBuild, true);
});

test('候选 release 复用只替换重复构建，保留原有运行与回执门禁', () => {
  const crypto = moduleCommandGates('crypto', '2.0.0', { reuseValidatedBuild: true });
  assert.deepEqual(crypto.find(({ name }) => name === 'native').steps[0].args, ['--run-only']);
  assert.deepEqual(crypto.find(({ name }) => name === 'wasm').steps[0].args, ['--run-only']);
  assert.deepEqual(crypto.find(({ name }) => name === 'crosslang').steps[0].args, ['crypto']);

  const filesystemPack = moduleCommandGates('filesystem', '2.0.0', { reuseValidatedBuild: true })
    .find(({ name }) => name === 'filesystem-sdk').steps[1].args;
  assert.equal(filesystemPack.includes('--reuse-validated-build'), true);
  const filesystemMaterialize = moduleCommandGates('filesystem', '2.0.0', { reuseValidatedBuild: true, deliveryRoot: 'temp/one-root/filesystem' })
    .find(({ name }) => name === 'filesystem-sdk').steps[2].args;
  assert.deepEqual(filesystemMaterialize.slice(-2), ['--delivery-root', 'temp/one-root/filesystem']);

  const ofstd = buildOfstdFormalProfile('2.0.0', { reuseValidatedBuild: true, deliveryRoot: 'temp/one-root/ofstd' });
  assert.equal(ofstd.find(({ name }) => name === 'native').steps[0].args.includes('--reuse-validated-build'), true);
  assert.equal(ofstd.find(({ name }) => name === 'wasm').steps[0].args.includes('--reuse-validated-build'), true);
  for (const name of ['active-sdk', 'offline']) {
    assert.deepEqual(ofstd.find(({ name: gateName }) => gateName === name).steps[0].args.slice(-2), ['--delivery-root', 'temp/one-root/ofstd']);
  }
});

test('filesystem 无受管 baseline 时允许按首发 release gate 处理', () => {
  const selection = assertBaselineSelection('none', { moduleName: 'filesystem' });
  assert.equal(selection.firstRelease, true);
  assert.equal(selection.againstVersion, 'none');
});

test('当前 V2 不允许因缺少旧 formal baseline 自动首发，也不得默认使用 V1 的 0.8', () => {
  assert.throws(() => assertBaselineSelection('none', { moduleName: 'filesystem', version: '2.8.2' }), /baseline|基准/u);
  assert.throws(() => resolveReleaseGateRequest(['2.8.2', '--against=none', '--module=filesystem', '--delivery-root=temp/delivery-candidates/2.8.2/filesystem']), /baseline|基准/u);
  const missingAgainst = buildOfstdFormalProfile('2.8.2', { deliveryRoot: 'temp/delivery-candidates/2.8.2/ofstd' });
  assert.ok(missingAgainst.find(({ name }) => name === 'baseline').steps[0].args.includes('--against=none'));
  const profile = buildOfstdFormalProfile('2.8.2', { against: '2.8.1', deliveryRoot: 'temp/delivery-candidates/2.8.2/ofstd' });
  const baselineArgs = profile.find(({ name }) => name === 'baseline').steps[0].args;
  assert.ok(baselineArgs.includes('2.8.2'));
  assert.ok(baselineArgs.includes('--against=2.8.1'));
  assert.ok(!baselineArgs.includes('--against=0.8.0'));
});

test('当前 V2 formal SDK 与 fresh 显式接收同一 release layout', () => {
  const outputRoot = resolve(repoRoot, 'temp/current-v2-baseline-1103/formal-layout');
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode: 'release', candidateId: 'formal-id' });
  const profile = buildOfstdFormalProfile('2.8.2', { against: '2.8.1', deliveryRoot: resolve(layout.paths.sdk, 'modules/ofstd'), layout });
  for (const name of ['active-sdk', 'offline']) {
    const args = profile.find((gate) => gate.name === name).steps[0].args;
    assert.deepEqual(args.slice(-6), ['--mode', 'release', '--output-root', outputRoot, '--candidate-id', 'formal-id']);
    assert.ok(!args.includes('--reuse-candidate-artifacts'));
  }
});

test('V2 breaking baseline 只有绑定 CUTOVER_APPLIED candidate 才能转为通过', () => {
  const diff = {
    firstRelease: false,
    againstVersion: '0.1.0',
    findings: [{ code: 'IDL_BREAKING_CHANGE', message: 'old surface removed' }],
  };
  assert.equal(resolveBaselineGateResult(diff, { version: '2.0.0' }).status, 'failed');
  assert.equal(resolveBaselineGateResult(diff, {
    version: '2.0.0',
    candidateManifest: {
      status: 'cutover-applied',
      releaseVersion: '2.0.0',
      cutoverDigest: 'a'.repeat(64),
      receipts: { cutoverReceipt: { receiptDigest: 'b'.repeat(64) } },
    },
  }).approvedBreakingCutover, true);
});

test('logger release profile 不得回落到 filesystem gates', () => {
  const gates = moduleCommandGates('logger', '2.0.0');
  assert.deepEqual(gates.map(({ name }) => name), ['logger-matrix']);
  assert.equal(gates[0].steps[0].args[0], 'logger');
});

test('release gate 拒绝未知 module 参数', () => {
  assert.throws(
    () => resolveReleaseGateRequest(['0.1.0', '--against=0.1.0', '--module=archive']),
    /unsupported release module: archive/,
  );
});

test('ABI 顺序诊断使用一基索引', () => {
  const findings = [];
  diffAbi({
    capiSymbols: { symbols: ['first', 'second'] },
    wasmExports: { exports: [] },
  }, {
    capiSymbols: { symbols: ['changed', 'second'] },
    wasmExports: { exports: [] },
  }, findings);
  assert.match(findings[0].message, /第 1 项/);
});
