import assert from 'node:assert/strict';
import test from 'node:test';

import {
  compareWasmExportSurface,
} from '../../tests/ofstd/release/check-reproducible-build.mjs';
import {
  normalizeWasmExportName,
  parseWasmBinaryFunctionExports,
  parseWasmBinaryExports,
} from '../../scripts/release/lib/release-utils.mjs';
import { createWasmFunctionExports } from './wasmFixtures.mjs';

const RUNTIME_ALIAS_WASM = Uint8Array.from([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x04, 0x01, 0x60, 0x00, 0x00,
  0x03, 0x03, 0x02, 0x00, 0x00,
  0x07, 0x11, 0x02,
  0x06, 0x6d, 0x61, 0x6c, 0x6c, 0x6f, 0x63, 0x00, 0x00,
  0x04, 0x66, 0x72, 0x65, 0x65, 0x00, 0x01,
  0x0a, 0x07, 0x02, 0x02, 0x00, 0x0b, 0x02, 0x00, 0x0b,
]);

test('WASM runtime alias 只归一化 _malloc/_free，不泛化 leading underscore', () => {
  assert.equal(normalizeWasmExportName('_malloc'), 'malloc');
  assert.equal(normalizeWasmExportName('_free'), 'free');
  assert.equal(normalizeWasmExportName('_ofsn_atomic_create'), 'ofsn_atomic_create');
  assert.equal(normalizeWasmExportName('_other_symbol'), '_other_symbol');
});

test('WASM binary collector 保留 malloc/free runtime alias', () => {
  assert.deepEqual(parseWasmBinaryExports(RUNTIME_ALIAS_WASM), ['malloc', 'free']);
});

test('WASM raw function view 保留未受管导出供 baseline fail-closed 校验', () => {
  const binary = createWasmFunctionExports([
    '_ofsn_crypto_create',
    '_malloc',
    '_free',
    'other_export',
  ]);
  assert.deepEqual(parseWasmBinaryFunctionExports(binary), [
    'ofsn_crypto_create',
    'malloc',
    'free',
    'other_export',
  ]);
});

test('缺失 ofsn_* 必须 fail-closed 且报告 module/count/diff', () => {
  const result = compareWasmExportSurface(
    'atomic',
    ['ofsn_atomic_create', 'malloc', 'free'],
    ['malloc', 'free'],
  );
  assert.equal(result.status, 'NO-GO');
  assert.deepEqual(result.declaredOnly, ['ofsn_atomic_create']);
  assert.deepEqual(result.actualOnly, []);
  assert.match(result.reason, /module=atomic/);
  assert.match(result.reason, /declared=3/);
  assert.match(result.reason, /actual=2/);
  assert.match(result.reason, /declaredOnly=ofsn_atomic_create/);
  assert.match(result.reason, /actualOnly=none/);
});
