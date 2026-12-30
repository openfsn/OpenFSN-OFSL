import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import test from 'node:test';

import {
  assertBaselineWriteAllowed,
  assertSafeParentChain,
  collectCurrentAbi,
  extractBaseline,
  resolveBaselineExtractionRequest,
} from '../../scripts/release/extract-baseline.mjs';
import { createWasmFunctionExports } from './wasmFixtures.mjs';

const safetyFixtureRoot = resolve(import.meta.dirname, '../../temp', `baseline-path-safety-${process.pid}`);

test.after(() => rmSync(safetyFixtureRoot, { recursive: true, force: true }));

test('已有 baseline 默认拒绝覆盖', () => {
  assert.throws(
    () => assertBaselineWriteAllowed('0.1.0', {}, () => true),
    /baseline 0\.1\.0 已存在.*--reset-unreleased/,
  );
});

test('初始参考明确绑定历史 Source、候选与隔离输出，拒绝缺项及直接抽取', () => {
  const oldSource = resolve(safetyFixtureRoot, 'historical');
  const oldOutput = resolve(oldSource, 'temp/r');
  const output = resolve(safetyFixtureRoot, 'reference');
  const base = ['2.8.1', '--approved-initial-reference'];
  assert.throws(() => resolveBaselineExtractionRequest(base), /显式提供/u);
  assert.throws(() => resolveBaselineExtractionRequest([...base, '--reference-source-root', 'relative']), /绝对路径/u);
  const request = resolveBaselineExtractionRequest([
    ...base, '--reference-source-root', oldSource, '--reference-output-root', oldOutput,
    '--output-root', output, '--candidate-id', 'historical-281', '--profile', 'ofstd',
  ]);
  assert.deepEqual(request, {
    kind: 'approved-initial-reference', version: '2.8.1', profile: 'ofstd', sourceRoot: oldSource,
    referenceOutputRoot: oldOutput, outputRoot: output, candidateId: 'historical-281',
  });
  const readback = ['2.8.1', '--readback-initial-reference', '--output-root', output, '--profile', 'ofstd'];
  assert.throws(() => resolveBaselineExtractionRequest([...readback, '--reference-source-root', oldSource]), /显式提供/u);
  assert.equal(resolveBaselineExtractionRequest(readback).sourceRoot, undefined);
  assert.equal(resolveBaselineExtractionRequest([
    ...readback, '--reference-source-root', oldSource, '--reference-output-root', oldOutput, '--candidate-id', 'historical-281',
  ]).sourceRoot, oldSource);
  assert.throws(() => extractBaseline('2.8.3', { moduleName: 'crypto' }), /禁止直接 extract/u);
});

test('OFSTD 1.0 formal baseline 禁止 extract-baseline 直接写入', () => {
  assert.throws(
    () => extractBaseline('1.0.0', { moduleName: 'foundation' }),
    /promoteCandidateBaseline|formal baseline/,
  );
  assert.throws(
    () => assertBaselineWriteAllowed('1.0.0', { moduleName: 'foundation', candidateRoot: 'baseline/idl/1.0.0' }),
    /temp/,
  );
});

test('baseline candidate 最终 symlink 必须在写入前 fail-closed', () => {
  mkdirSync(safetyFixtureRoot, { recursive: true });
  const outside = resolve(safetyFixtureRoot, 'outside.json');
  const link = resolve(safetyFixtureRoot, 'candidate.json');
  writeFileSync(outside, '{}\n', 'utf8');
  let lstatFn = lstatSync;
  try {
    symlinkSync(outside, link, 'file');
  } catch (error) {
    assert.equal(error.code, 'EPERM');
    lstatFn = (candidate) => candidate === link
      ? { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false }
      : lstatSync(candidate);
  }
  assert.throws(
    () => assertSafeParentChain(relative(resolve(import.meta.dirname, '../..'), link).replaceAll(sep, '/'), { lstatFn }),
    /symlink|junction|普通文件/i,
  );
});

test('已有 baseline 只有显式 reset 和 RFC-0011 决策引用同时存在才允许覆盖', () => {
  assert.throws(
    () => assertBaselineWriteAllowed('0.1.0', { resetUnreleased: true }, () => true),
    /RFC-0011/,
  );
  assert.throws(
    () => assertBaselineWriteAllowed(
      '0.1.0',
      { resetUnreleased: true, decisionRef: 'RFC-0006' },
      () => true,
    ),
    /RFC-0011/,
  );
  assert.doesNotThrow(() => assertBaselineWriteAllowed(
    '0.1.0',
    { resetUnreleased: true, decisionRef: 'RFC-0011' },
    () => true,
  ));
});

test('CLI 解析要求 reset 携带 RFC-0011 决策引用', () => {
  assert.throws(
    () => resolveBaselineExtractionRequest(['0.1.0', '--reset-unreleased']),
    /--decision RFC-0011/,
  );
  assert.deepEqual(
    resolveBaselineExtractionRequest([
      '0.1.0',
      '--reset-unreleased',
      '--decision',
      'RFC-0011',
    ]),
    { version: '0.1.0', resetUnreleased: true, decisionRef: 'RFC-0011', moduleName: 'crypto' },
  );
});

test('WASM exports 文件缺失时 fail-fast', () => {
  assert.throws(
    () => collectCurrentAbi({
      fileExistsFn: (path) => path.endsWith('.h'),
    }),
    /WASM exports.*缺失/,
  );
});

test('WASM exports 解析为空时 fail-fast', () => {
  assert.throws(
    () => collectCurrentAbi({
      fileExistsFn: () => true,
      readTextFn: (path) => path.endsWith('exports.cmake') ? 'set(OFSL_WASM_EXPORTS)' : '',
    }),
    /WASM exports.*为空/,
  );
});

test('WASM baseline 将受管 Emscripten runtime _malloc/_free 归一化后纳入清单', () => {
  const abi = collectCurrentAbi({
    fileExistsFn: () => true,
    readTextFn: (path) => path.endsWith('exports.cmake')
      ? '"_ofsn_crypto_create" "_malloc" "_free"'
      : '',
    readBinaryFn: () => createWasmFunctionExports([
      '_ofsn_crypto_create',
      '_malloc',
      '_free',
    ]),
  });
  assert.deepEqual(abi.wasmExports.exports, ['ofsn_crypto_create']);
});

test('WASM 未声明原始 allocator 时允许二进制保留 Emscripten base free', () => {
  const abi = collectCurrentAbi({
    fileExistsFn: () => true,
    readTextFn: (path) => path.endsWith('exports.cmake') ? '"_ofsn_fixture_authorized_call"' : '',
    readBinaryFn: () => createWasmFunctionExports(['_ofsn_fixture_authorized_call', '_free']),
  });
  assert.deepEqual(abi.wasmExports.exports, ['ofsn_fixture_authorized_call']);
});

test('WASM baseline 不得因 runtime 兼容规则放行未受管导出', () => {
  assert.throws(
    () => collectCurrentAbi({
      fileExistsFn: () => true,
      readTextFn: (path) => path.endsWith('exports.cmake')
        ? '"_ofsn_crypto_create" "_malloc" "_free"'
        : '',
      readBinaryFn: () => createWasmFunctionExports([
        '_ofsn_crypto_create',
        '_malloc',
        '_free',
        'other_export',
      ]),
    }),
    /unexpected=.*other_export/,
  );
});
