import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  assertAggregateEvidenceBindings,
  assertRequiredEvidenceRows,
  normalizeExecutionTarget,
  readMatrixEvidenceRows,
  resolveMatrixCliExecutionTarget,
  vectorMatchesExecutionTarget,
} from '../../scripts/matrix/target-matrix.mjs';
import { validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { matrixResultExitCode, shouldValidateRequiredEvidence } from './matrix-runner.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from './temp-root.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

test('matrix target selector 只调度当前宿主与浏览器', () => {
  const windows = normalizeExecutionTarget({ host: 'windows' });
  const chromium = normalizeExecutionTarget({ host: 'web', browser: 'chromium' });

  assert.equal(vectorMatchesExecutionTarget({ hosts: ['windows'] }, windows), true);
  assert.equal(vectorMatchesExecutionTarget({ hosts: ['linux'] }, windows), false);
  assert.equal(vectorMatchesExecutionTarget({ hosts: ['web'], browsers: ['chromium'] }, chromium), true);
  assert.equal(vectorMatchesExecutionTarget({ hosts: ['web'], browsers: ['firefox'] }, chromium), false);
});

test('matrix CLI 可显式区分 Android 与 Web browser，默认仍映射桌面 platform', () => {
  assert.deepEqual(resolveMatrixCliExecutionTarget({}, 'win32'), { host: 'windows' });
  assert.deepEqual(resolveMatrixCliExecutionTarget({ host: 'android' }, 'linux'), { host: 'android' });
  assert.deepEqual(resolveMatrixCliExecutionTarget({ host: 'web', browser: 'webkit' }, 'linux'), {
    host: 'web',
    browser: 'webkit',
  });
  assert.throws(() => resolveMatrixCliExecutionTarget({ browser: 'chromium' }, 'linux'), /--host=web/u);
  assert.throws(() => resolveMatrixCliExecutionTarget({ host: 'linux', browser: 'chromium' }, 'linux'), /browser.*web|web.*browser/u);
});

test('evidence-file 只读取 repo temp/reports 内普通 JSON，并校验已有 receipt 的摘要、目标和候选绑定', () => {
  const root = mkRepoTempDir(repoRoot, ['tests', 'matrix'], 'evidence');
  const receiptFile = resolve(root, 'consumer-receipt.json');
  const file = resolve(root, 'receipt.json');
  try {
    const receipt = {
      schemaVersion: 'ofsl-ts-wasm-browser-consumer@1',
      module: 'fixture',
    status: 'pass',
      releaseVersion: '1.0.0',
      source: { checkout: { head: 'a'.repeat(40), digest: '1'.repeat(64) } },
      artifactManifest: { digest: '2'.repeat(64) },
      candidate: {
        module: 'fixture',
        releaseVersion: '1.0.0',
        sourceTreeDigest: '1'.repeat(64),
        artifactManifestDigest: '2'.repeat(64),
      },
      target: { host: 'web', browser: 'chromium' },
      browser: { engine: 'chromium' },
      command: { exitCode: 0 },
      exitCode: 0,
      result: { status: 'PASS' },
      environment: { platform: 'linux', nodeVersion: process.version },
    };
    writeFileSync(receiptFile, `${JSON.stringify(receipt)}\n`, 'utf8');
    const receiptPath = receiptFile.slice(repoRoot.length + 1).replaceAll('\\', '/');
    const receiptSha256 = createHash('sha256').update(readFileSync(receiptFile)).digest('hex');
    writeFileSync(file, `${JSON.stringify({ evidenceRows: [{
      id: 'web-chromium',
      host: 'web',
      browser: 'chromium',
      adapter: 'wasm',
      receipt: { path: receiptPath, sha256: receiptSha256 },
    }] })}\n`, 'utf8');
    assert.deepEqual(readMatrixEvidenceRows(repoRoot, file, { module: 'fixture' }), [{
      id: 'web-chromium',
      host: 'web',
      browser: 'chromium',
      adapter: 'wasm',
      status: 'pass',
      binding: {
        sourceTreeDigest: '1'.repeat(64),
        sourceHead: 'a'.repeat(40),
        releaseVersion: '1.0.0',
        artifactManifestDigest: '2'.repeat(64),
        candidateModule: 'fixture',
        candidateReleaseVersion: '1.0.0',
      },
      receipt: { path: receiptPath, sha256: receiptSha256 },
    }]);
    writeFileSync(receiptFile, `${JSON.stringify({ ...receipt, status: 'fail' })}\n`, 'utf8');
    assert.throws(() => readMatrixEvidenceRows(repoRoot, file, { module: 'fixture' }), /摘要.*不匹配/u);
    const wrongTarget = { ...receipt, target: { host: 'web', browser: 'firefox' }, browser: { engine: 'firefox' } };
    writeFileSync(receiptFile, `${JSON.stringify(wrongTarget)}\n`, 'utf8');
    const wrongTargetDigest = createHash('sha256').update(readFileSync(receiptFile)).digest('hex');
    writeFileSync(file, `${JSON.stringify({ evidenceRows: [{
      id: 'web-chromium', host: 'web', browser: 'chromium', adapter: 'wasm',
      receipt: { path: receiptPath, sha256: wrongTargetDigest },
    }] })}\n`, 'utf8');
    assert.throws(() => readMatrixEvidenceRows(repoRoot, file, { module: 'fixture' }), /目标错配/u);
    writeFileSync(file, `${JSON.stringify({ evidenceRows: [{
      id: 'web-chromium', host: 'web', browser: 'chromium', adapter: 'wasm', status: 'pass',
    }] })}\n`, 'utf8');
    assert.throws(() => readMatrixEvidenceRows(repoRoot, file, { module: 'fixture' }), /receipt\.sha256/u);
    assert.throws(() => readMatrixEvidenceRows(repoRoot, 'ofsl/registry/modules.json'), /temp|reports/u);
    assert.throws(() => readMatrixEvidenceRows(repoRoot, resolve(root, 'missing.json')), /不存在/u);
  } finally {
    cleanupRepoTempDir(repoRoot, root);
  }
});

test('matrix target selector 对未知宿主、未知浏览器和 host/browser 错配 fail-closed', () => {
  assert.throws(() => normalizeExecutionTarget({ host: 'solaris' }), /未知.*host|host.*未知/u);
  assert.throws(() => normalizeExecutionTarget({ host: 'web', browser: 'edge' }), /未知.*browser|browser.*未知/u);
  assert.throws(() => normalizeExecutionTarget({ host: 'linux', browser: 'chromium' }), /browser.*web|web.*browser/u);
  assert.throws(
    () => vectorMatchesExecutionTarget({ hosts: ['windows', 'solaris'] }, { host: 'windows' }),
    /未知.*host|host.*未知/u,
  );
});

test('required evidence rows 缺行、重复、目标错配或 skip 都必须失败', () => {
  const binding = {
    sourceTreeDigest: '1'.repeat(64), sourceHead: '2'.repeat(40), releaseVersion: '2.1.0',
    artifactManifestDigest: '3'.repeat(64), candidateModule: 'fixture', candidateReleaseVersion: '2.1.0',
  };
  const requiredRows = [
    { id: 'native-windows', host: 'windows', adapter: 'cpp' },
    { id: 'web-chromium', host: 'web', browser: 'chromium', adapter: 'wasm' },
  ];
  const complete = [
    { id: 'native-windows', host: 'windows', adapter: 'cpp', status: 'pass', binding },
    { id: 'web-chromium', host: 'web', browser: 'chromium', adapter: 'wasm', status: 'blocked', binding },
  ];

  assert.deepEqual(assertRequiredEvidenceRows(requiredRows, complete), { pass: 1, blocked: 1 });
  assert.throws(() => assertRequiredEvidenceRows(requiredRows, complete.slice(0, 1)), /required.*缺失|缺少.*required/u);
  assert.throws(() => assertRequiredEvidenceRows(requiredRows, [...complete, complete[0]]), /重复/u);
  assert.throws(
    () => assertRequiredEvidenceRows(requiredRows, [{ ...complete[0], host: 'linux' }, complete[1]]),
    /缺失|错配/u,
  );
  assert.throws(
    () => assertRequiredEvidenceRows(requiredRows, [complete[0], { ...complete[1], status: 'skip' }]),
    /status|skip/u,
  );
});

test('required evidence blocked 必须传播为整体 blocked，只有显式诊断参数可返回零退出码', () => {
  assert.equal(matrixResultExitCode({ status: 'pass' }, {}), 0);
  assert.equal(matrixResultExitCode({ status: 'blocked' }, {}), 3);
  assert.equal(matrixResultExitCode({ status: 'blocked' }, { 'allow-blocked-evidence': true }), 0);
  assert.equal(matrixResultExitCode({ status: 'fail' }, {}), 1);
});

test('当前 target 运行与 required aggregate gate 分离', () => {
  assert.equal(shouldValidateRequiredEvidence({}, {}), false);
  assert.equal(shouldValidateRequiredEvidence({ 'final-aggregate': true }, {}), true);
  assert.equal(shouldValidateRequiredEvidence({ 'evidence-file': 'reports/evidence.json' }, {}), true);
  assert.equal(shouldValidateRequiredEvidence({}, { evidenceFile: 'reports/evidence.json' }), true);
});

test('required aggregate 全行必须绑定同一 source 与候选版本/摘要', () => {
  const binding = {
    sourceTreeDigest: '1'.repeat(64), sourceHead: '2'.repeat(40), releaseVersion: '2.1.0',
    artifactManifestDigest: '3'.repeat(64), candidateModule: 'platform', candidateReleaseVersion: '2.1.0',
  };
  const rows = [{ id: 'a', binding }, { id: 'b', binding: { ...binding } }];
  assert.deepEqual(assertAggregateEvidenceBindings(rows), binding);
  for (const field of ['sourceTreeDigest', 'sourceHead', 'releaseVersion', 'artifactManifestDigest', 'candidateModule', 'candidateReleaseVersion']) {
    const changed = field.includes('Digest') ? '4'.repeat(64) : field === 'sourceHead' ? '5'.repeat(40) : field.includes('Version') || field === 'releaseVersion' ? '2.1.1' : 'crypto';
    assert.throws(() => assertAggregateEvidenceBindings([rows[0], { id: 'b', binding: { ...binding, [field]: changed } }]), /aggregate.*不一致/u);
  }
});

test('matrix vector schema 与 runner 对 host/browser selector 保持一致', () => {
  const schema = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/schema/matrix-vector-suite.v1.schema.json'), 'utf8'));
  const base = { id: 'target-case', method: 'runtime', input: { args: {} }, expect: { value: true }, tags: ['smoke'] };
  assert.deepEqual(validateJsonAgainstSchema([{ ...base, hosts: ['android'] }], schema), []);
  assert.deepEqual(validateJsonAgainstSchema([{ ...base, hosts: ['web'], browsers: ['firefox'] }], schema), []);
  assert.notDeepEqual(validateJsonAgainstSchema([{ ...base, browsers: ['firefox'] }], schema), []);
  assert.notDeepEqual(validateJsonAgainstSchema([{ ...base, hosts: ['linux'], browsers: ['firefox'] }], schema), []);
  assert.notDeepEqual(validateJsonAgainstSchema([{ ...base, hosts: ['solaris'] }], schema), []);
});

test('matrix manifest schema 接受通用模块 requiredEvidenceRows 并拒绝未知目标', () => {
  const schema = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/schema/matrix-manifest.v1.schema.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/platform/matrix.manifest.json'), 'utf8'));
  assert.deepEqual(validateJsonAgainstSchema(manifest, schema), []);
  assert.notDeepEqual(validateJsonAgainstSchema({
    ...manifest,
    requiredEvidenceRows: [{ ...manifest.requiredEvidenceRows[0], host: 'solaris' }],
  }, schema), []);
});
