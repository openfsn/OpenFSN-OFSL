import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BASELINE_FILE_KEYS,
  CANDIDATE_RECORD_PATH,
  readbackBaseline,
  validateBaselineRecord,
  validateFreezePrerequisites,
} from '../../../scripts/release/lib/release-baseline.mjs';
import { baselineSourcePaths } from '../../../scripts/release/extract-baseline.mjs';
import { REQUIRED_TOOL_VERSION_KEYS } from '../../../scripts/release/lib/tool-versions.mjs';

const COMMIT = 'a'.repeat(40);
const HASH = 'b'.repeat(64);

function validFile(path, key) {
  return {
    path,
    sha256: HASH,
    sizeBytes: 42,
    schemaVersion: '1.0.0',
  };
}

function validRecord(overrides = {}) {
  return {
    schemaVersion: '1.0.0',
    kind: 'candidate-baseline',
    releaseVersion: '1.0.0',
    module: 'ofstd',
    canonicalModule: 'foundation',
    against: '0.8.0',
    commit: COMMIT,
    worktreeStatus: '',
    toolVersions: Object.fromEntries(REQUIRED_TOOL_VERSION_KEYS.map((key) => [key, key === 'emscripten'
      ? {
        command: 'test-emcc', version: '1.0.0-emscripten', sourceDigest: HASH,
        path: 'temp/toolchain/emcc', root: 'temp/toolchain', rootDigest: HASH,
        emcc: { path: 'temp/toolchain/emcc', version: '1.0.0', sourceDigest: HASH },
        emxx: { path: 'temp/toolchain/em++', version: '1.0.0', sourceDigest: HASH },
        cmake: { path: 'temp/toolchain/Emscripten.cmake', sourceDigest: HASH },
      }
      : { command: `test-${key}`, version: `1.0.0-${key}`, sourceDigest: HASH }])),
    files: {
      idl: validFile('temp/ofstd-release/1.0.0/baseline/idl/foundation.json', 'idl'),
      c_api_symbols: validFile('temp/ofstd-release/1.0.0/baseline/abi/foundation/c_api_symbols.json', 'c_api_symbols'),
      wasm_exports: validFile('temp/ofstd-release/1.0.0/baseline/abi/foundation/wasm_exports.json', 'wasm_exports'),
    },
    sourceDigests: (() => {
      const sources = baselineSourcePaths('foundation');
      return {
        idl: sources.idlSources.map((path) => validFile(path, 'idl')),
        c_api: sources.capiHeaders.map((path) => validFile(path, 'c_api')),
        wasm_exports: sources.wasmExports.map((path) => validFile(path, 'wasm_exports')),
        wasm_binary: sources.wasmBinaries.map((path) => validFile(path, 'wasm_binary')),
      };
    })(),
    addOnly: { status: 'GO', against: '0.8.0', findings: [] },
    ...overrides,
  };
}

test('baseline record 的三件路径必须完整且 canonical 元数据有效', () => {
  const result = validateBaselineRecord(validRecord());
  assert.equal(result.status, 'GO', result.reasons.join('; '));
  assert.deepEqual(Object.keys(validRecord().files).sort(), [...BASELINE_FILE_KEYS].sort());
});

test('premature freeze 禁止 caller 伪造 required receipt', () => {
  const result = validateFreezePrerequisites({
    commit: COMMIT,
    worktreeStatus: '',
    receipts: { nativeReadback: { status: 'GO', commit: COMMIT, worktreeStatus: '' } },
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /caller|注入/);
});

test('promote 禁止 caller 传入 forged requiredReceipts', async () => {
  const { promoteCandidateBaseline } = await import('../../../scripts/release/lib/release-baseline.mjs');
  assert.throws(() => promoteCandidateBaseline({
    commit: COMMIT,
    requiredReceipts: [{ status: 'GO', commit: COMMIT }],
  }), /caller|注入/);
});

test('baseline readback 拒绝 tamper、commit mismatch 与 symlink', () => {
  const record = validRecord();
  const canonical = '{}';
  const pathInfo = () => ({ exists: true, symlink: false, sizeBytes: 42, sha256: HASH, text: canonical });
  const tampered = readbackBaseline({
    readJson: () => ({ ...record, files: { ...record.files, idl: { ...record.files.idl, sha256: 'c'.repeat(64) } } }),
    expectedCommit: COMMIT,
    liveWorktreeStatus: '',
    pathInfo,
  });
  assert.equal(tampered.status, 'NO-GO');
  assert.match(tampered.reasons.join('\n'), /digest|schema/);

  const mismatch = readbackBaseline({ readJson: () => record, expectedCommit: 'c'.repeat(40), liveWorktreeStatus: '', pathInfo });
  assert.equal(mismatch.status, 'NO-GO');
  assert.match(mismatch.reasons.join('\n'), /commit/);

  const symlink = readbackBaseline({
    readJson: () => record,
    expectedCommit: COMMIT,
    liveWorktreeStatus: '',
    pathInfo: () => ({ exists: true, symlink: true, sizeBytes: 42, sha256: HASH, text: canonical }),
  });
  assert.equal(symlink.status, 'NO-GO');
  assert.match(symlink.reasons.join('\n'), /symlink/);
});

test('baseline 与 record 协同篡改仍必须被 source 重算拒绝', () => {
  const record = validRecord();
  const result = readbackBaseline({
    recordPath: CANDIDATE_RECORD_PATH,
    readJson: (path) => {
      if (path === CANDIDATE_RECORD_PATH) return record;
      if (path.includes('c_api_symbols')) return { module: 'foundation', changed: false };
      if (path.includes('wasm_exports')) return { module: 'foundation', changed: false };
      if (path.includes('baseline/idl')) return { module: 'foundation', changed: false };
      return { module: 'foundation', changed: false };
    },
    expectedCommit: COMMIT,
    liveWorktreeStatus: '',
    pathInfo: () => ({ exists: true, symlink: false, sizeBytes: 42, sha256: HASH, text: '{}' }),
    collectIdl: () => ({ module: 'foundation', changed: true }),
    collectAbi: () => ({
      capiSymbols: { module: 'foundation', changed: true },
      wasmExports: { module: 'foundation', changed: true },
    }),
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /重算结果不一致|source/);
});

test('当前 V2 diff 逐单元拒绝改签、重排、缺单元，且不把缺基准当首发', async () => {
  const { diffCurrentV2 } = await import('../../../scripts/release/diff-baseline.mjs');
  assert.equal(typeof diffCurrentV2, 'function', '当前 V2 必须使用逐单元基准比较');
  const fixture = {
    foundation: {
      idl: { module: 'foundation', services: { Foundation: { functions: { ping: { params: [], returns: { type: 'int32' } } } } } },
      capiSymbols: { module: 'foundation', symbols: [{ name: 'ofsn_ping', signature: 'int ofsn_ping(void)' }], constants: [] },
      wasmExports: { module: 'foundation', exports: ['ofsn_ping', 'ofsn_next'] },
    },
    numeric: {
      idl: { module: 'numeric', services: {} },
      capiSymbols: { module: 'numeric', symbols: [{ name: 'ofsn_num', signature: 'int ofsn_num(void)' }], constants: [] },
      wasmExports: { module: 'numeric', exports: ['ofsn_num'] },
    },
  };
  assert.deepEqual(diffCurrentV2(fixture, structuredClone(fixture), { units: ['foundation', 'numeric'], version: '2.8.2' }), []);
  const changed = structuredClone(fixture);
  changed.foundation.capiSymbols.symbols[0].signature = 'void ofsn_ping(void)';
  changed.foundation.wasmExports.exports.reverse();
  delete changed.numeric;
  const failures = diffCurrentV2(fixture, changed, { units: ['foundation', 'numeric'], version: '2.8.2' });
  assert.ok(failures.some((item) => /signature|c_api_symbols/u.test(item.message)));
  assert.ok(failures.some((item) => /wasm_exports/u.test(item.message)));
  assert.ok(failures.some((item) => /numeric/u.test(item.message)));
  assert.throws(() => diffCurrentV2(null, fixture, { units: ['foundation', 'numeric'], version: '2.8.2' }), /baseline|基准/u);
});

test('当前 V2 的 ABI revision 与 OFSTD suite 是独立版本域', async () => {
  const { diffCurrentV2 } = await import('../../../scripts/release/diff-baseline.mjs');
  const entry = {
    idl: { module: 'foundation' },
    capiSymbols: { module: 'foundation', symbols: [], constants: [
      { name: 'OFSN_ABI_VERSION_MAJOR', value: '1' },
      { name: 'OFSN_ABI_VERSION_MINOR', value: '0' },
      { name: 'OFSN_ABI_VERSION_PATCH', value: '0' },
      { name: 'OFSN_OFSTD_VERSION_MAJOR', value: '2' },
      { name: 'OFSN_OFSTD_VERSION_MINOR', value: '8' },
      { name: 'OFSN_OFSTD_VERSION_PATCH', value: '1' },
    ] },
    wasmExports: { module: 'foundation', exports: ['ofsn_test'] },
  };
  const actual = structuredClone(entry);
  actual.capiSymbols.constants[5].value = '2';
  assert.deepEqual(diffCurrentV2({ foundation: entry }, { foundation: actual }, { units: ['foundation'], version: '2.8.2' }), []);
  actual.capiSymbols.constants[0].value = '2';
  assert.ok(diffCurrentV2({ foundation: entry }, { foundation: actual }, { units: ['foundation'], version: '2.8.2' }).some(({ message }) => /constants/u.test(message)));
});

test('当前 V2 profile 和记录路径取 active registry 并拒绝 staged', async () => {
  const baseline = await import('../../../scripts/release/lib/release-baseline.mjs');
  assert.equal(typeof baseline.currentV2BaselinePaths, 'function');
  assert.equal(typeof baseline.currentV2ProfileUnits, 'function');
  const units = baseline.currentV2ProfileUnits('ofstd');
  assert.deepEqual(units, ['foundation', 'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections', 'time', 'deterministic_random', 'atomic', 'synchronization', 'execution', 'debug']);
  assert.deepEqual(baseline.currentV2ProfileUnits('crypto'), ['crypto_primitives', 'crypto_symmetric', 'crypto_asymmetric', 'crypto_stream']);
  assert.deepEqual(baseline.currentV2ProfileUnits('filesystem'), ['filesystem_io', 'filesystem_meta', 'filesystem_watch', 'filesystem_lock']);
  assert.deepEqual(baseline.currentV2ProfileUnits('logger'), ['logger']);
  assert.throws(() => baseline.currentV2ProfileUnits('staged_unknown'), /active/u);
  const paths = baseline.currentV2BaselinePaths('2.8.2', 'ofstd', units);
  assert.equal(paths.candidateRecord, 'reports/release/2.8.2/baseline/ofstd/baseline-record.json');
  assert.equal(paths.immutableRecord, 'baseline/release/2.8.2/ofstd/baseline-record.json');
  assert.equal(paths.candidate.numeric.idl, 'reports/release/2.8.2/baseline/ofstd/idl/numeric.json');
  assert.equal(paths.immutable.numeric.idl, 'baseline/idl/2.8.2/numeric.json');
  assert.throws(() => baseline.currentV2BaselinePaths('2.8.2', '../ofstd', units), /profile|active/u);
});

test('当前 V2 record 必须绑定精确 unit、候选路径、against 和完整来源', async () => {
  const { currentV2BaselinePaths, validateCurrentV2BaselineRecord } = await import('../../../scripts/release/lib/release-baseline.mjs');
  assert.equal(typeof validateCurrentV2BaselineRecord, 'function');
  const units = ['crypto_primitives', 'crypto_symmetric', 'crypto_asymmetric', 'crypto_stream'];
  const paths = currentV2BaselinePaths('2.8.2', 'crypto', units);
  const file = (path) => ({ path, sha256: HASH, sizeBytes: 42 });
  const record = {
    schemaVersion: '2.0.0', kind: 'candidate-baseline', releaseVersion: '2.8.2', profile: 'crypto', units,
    commit: COMMIT, worktreeStatus: '', layout: { mode: 'release', candidateId: 'fixture-one', outputRoot: 'temp/fixture' },
    against: { version: '2.8.1', record: file('baseline/release/2.8.1/crypto/baseline-record.json') },
    configuration: ['openfsn.package.json', 'package.json', 'ofsl/registry/modules.json', 'ofsl/registry/sdk-targets.json', 'packages/ofsl-runtime/package.json', 'packages/ofsl-consumer-kit/package.json'].map(file), packagePlanDigest: HASH,
    files: Object.fromEntries(units.map((unit) => [
      unit,
      Object.fromEntries(Object.entries(paths.candidate[unit]).map(([key, path]) => [key, file(path)])),
    ])),
    sourceDigests: Object.fromEntries(units.map((unit) => [unit, {
      dsl: file(`ofsl/dsl/modules/${unit}/${unit}.ofsl.ts`), ir: file(`ofsl/ir/${unit}/${unit}.ir.json`),
      idl: file(`ofsl/idl/${unit}/${unit}.json`), headers: [file(`cpp/c_api/ofsn_${unit}.h`)],
      wasmExports: file(`dist/wasm/${unit}/exports.cmake`), wasmBinary: file(`dist/wasm/${unit}/${unit}.wasm`),
    }])),
  };
  const context = { version: '2.8.2', profile: 'crypto', against: '2.8.1', expectedCommit: COMMIT, expectedOutputRoot: 'temp/fixture', candidateId: 'fixture-one' };
  assert.deepEqual(validateCurrentV2BaselineRecord(record, context), []);
  for (const mutate of [
    (value) => { value.units = []; },
    (value) => { value.files.crypto_primitives.idl.path = 'baseline/idl/2.8.2/crypto_primitives.json'; },
    (value) => { value.against.version = '2.8.2'; },
    (value) => { delete value.sourceDigests.crypto_primitives.wasmBinary; },
    (value) => { value.layout.outputRoot = 'temp/other'; },
  ]) {
    const malformed = structuredClone(record);
    mutate(malformed);
    assert.notDeepEqual(validateCurrentV2BaselineRecord(malformed, context), []);
  }
});
