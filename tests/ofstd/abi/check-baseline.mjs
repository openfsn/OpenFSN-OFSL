#!/usr/bin/env node
// OFSTD ABI baseline focused 回归：只验证现有 release 抽取与 add-only 链。
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  assertBaselineWriteAllowed,
  collectCurrentAbi,
  collectCurrentIdl,
} from '../../../scripts/release/extract-baseline.mjs';
import {
  assertBaselineSelection,
  diffAgainst,
  diffAbi,
  diffIdl,
  listBaselineVersions,
} from '../../../scripts/release/diff-baseline.mjs';
import { readRepositoryVersion } from '../../../scripts/lib/ofsl-contract-utils.mjs';

const version = '0.8.0';
const moduleName = 'foundation';
const expectedVersion = readRepositoryVersion();
const baselineFiles = [
  `baseline/idl/${version}/${moduleName}.json`,
  `baseline/abi/${version}/${moduleName}/c_api_symbols.json`,
  `baseline/abi/${version}/${moduleName}/wasm_exports.json`,
];

function runNode(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: resolve(import.meta.dirname, '..', '..', '..'),
    encoding: 'utf8',
    shell: false,
  });
  return {
    code: result.status,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
  };
}

function readJson(path) {
  return JSON.parse(readFileSync(resolve(import.meta.dirname, '..', '..', '..', path), 'utf8'));
}

function clone(value) {
  return structuredClone(value);
}

test('OFSTD 0.8.0 候选 baseline 必须由现有抽取链完整生成', () => {
  for (const path of baselineFiles) {
    assert.ok(existsSync(resolve(import.meta.dirname, '..', '..', '..', path)), `缺少候选 baseline：${path}`);
  }

  assert.deepEqual(readJson(baselineFiles[0]), collectCurrentIdl({ moduleName }), 'IDL baseline 必须等于当前聚合 IDL');
  const currentAbi = collectCurrentAbi({ moduleName });
  const historicalAbi = readJson(baselineFiles[1]);
  assert.deepEqual(historicalAbi.symbols, currentAbi.capiSymbols.symbols, '历史 C ABI 符号必须保持不变');
  assert.deepEqual(
    historicalAbi.constants.map(({ name }) => name),
    currentAbi.capiSymbols.constants.map(({ name }) => name),
    '历史 C ABI 常量名称和顺序必须保持不变',
  );
  assert.equal(historicalAbi.constants[15].value, '0', '0.8 baseline 的 OFSTD major 必须保持历史值');
  assert.equal(historicalAbi.constants[16].value, '7', '0.8 baseline 的 OFSTD minor 必须保持历史值');
  assert.deepEqual(readJson(baselineFiles[2]), currentAbi.wasmExports, 'WASM baseline 必须等于当前 exports.cmake 抽取结果');
});

test('首发选择必须显式、且不能把已有模块 baseline 当作首发', () => {
  assert.deepEqual(assertBaselineSelection('none', { moduleName: 'filesystem' }), {
    againstVersion: 'none',
    firstRelease: true,
  });
  assert.throws(
    () => assertBaselineSelection('none', { moduleName }),
    /必须显式提供 --against=<version>/,
  );
});

test('缺失或误用版本必须 fail-closed，不得借用其它模块 baseline', () => {
  const missing = runNode('scripts/release/diff-baseline.mjs', ['0.7.0', '--module=foundation']);
  assert.notEqual(missing.code, 0);
  assert.match(missing.output, /baseline 0\.7\.0 不存在或不完整/);

  const otherModule = runNode('scripts/release/diff-baseline.mjs', [version, '--module=crypto']);
  assert.notEqual(otherModule.code, 0);
  assert.match(otherModule.output, /baseline 0\.8\.0 不存在或不完整/);
});

test('首发、旧基线和候选基线的 CLI 语义必须可观察', () => {
  const previous = runNode('scripts/release/diff-baseline.mjs', ['0.6.0', '--module=foundation']);
  assert.equal(previous.code, 0);
  assert.match(previous.output, /add-only/);

  const candidate = runNode('scripts/release/diff-baseline.mjs', [version, '--module=foundation']);
  assert.equal(candidate.code, 0);
  assert.match(candidate.output, /add-only/);
});

test('0.8.0 到当前 release 的版本常量演进不得被判为 ABI breaking', () => {
  const result = diffAgainst(version, { moduleName });
  assert.deepEqual(result.findings, []);
});

test('IDL 类型定义的 kind、struct fields、enum values 与嵌套结构必须 deep add-only', () => {
  const baseline = collectCurrentIdl({ moduleName });
  const structEntry = Object.entries(baseline.types)
    .find(([, definition]) => definition.kind === 'struct' && definition.fields.length >= 2);
  const enumEntry = Object.entries(baseline.types)
    .find(([, definition]) => definition.kind === 'enum' && definition.values.length >= 2);
  assert.ok(structEntry, '需要至少一个双字段 struct 类型');
  assert.ok(enumEntry, '需要至少一个双值 enum 类型');

  const kindChanged = clone(baseline);
  kindChanged.types[structEntry[0]].kind = 'enum';
  const kindFindings = [];
  diffIdl(baseline, kindChanged, kindFindings);
  assert.ok(kindFindings.some((finding) => /类型定义被修改/.test(finding.message)));

  const fieldChanged = clone(baseline);
  fieldChanged.types[structEntry[0]].fields[0].name += 'Changed';
  const fieldFindings = [];
  diffIdl(baseline, fieldChanged, fieldFindings);
  assert.ok(fieldFindings.some((finding) => finding.code === 'IDL_BREAKING_CHANGE'));

  const fieldReordered = clone(baseline);
  [fieldReordered.types[structEntry[0]].fields[0], fieldReordered.types[structEntry[0]].fields[1]] = [
    fieldReordered.types[structEntry[0]].fields[1],
    fieldReordered.types[structEntry[0]].fields[0],
  ];
  const fieldOrderFindings = [];
  diffIdl(baseline, fieldReordered, fieldOrderFindings);
  assert.ok(fieldOrderFindings.some((finding) => finding.code === 'IDL_BREAKING_CHANGE'));

  const fieldAppended = clone(baseline);
  fieldAppended.types[structEntry[0]].fields.push({
    name: 'appendedField',
    type: clone(fieldAppended.types[structEntry[0]].fields[0].type),
  });
  const fieldAppendFindings = [];
  diffIdl(baseline, fieldAppended, fieldAppendFindings);
  assert.deepEqual(fieldAppendFindings, [], 'struct.fields 尾部追加必须保持兼容');

  const enumChanged = clone(baseline);
  enumChanged.types[enumEntry[0]].values[0].value += 1000;
  const enumFindings = [];
  diffIdl(baseline, enumChanged, enumFindings);
  assert.ok(enumFindings.some((finding) => finding.code === 'IDL_BREAKING_CHANGE'));

  const enumReordered = clone(baseline);
  [enumReordered.types[enumEntry[0]].values[0], enumReordered.types[enumEntry[0]].values[1]] = [
    enumReordered.types[enumEntry[0]].values[1],
    enumReordered.types[enumEntry[0]].values[0],
  ];
  const enumOrderFindings = [];
  diffIdl(baseline, enumReordered, enumOrderFindings);
  assert.ok(enumOrderFindings.some((finding) => finding.code === 'IDL_BREAKING_CHANGE'));

  const enumAppended = clone(baseline);
  const enumValues = enumAppended.types[enumEntry[0]].values;
  enumValues.push({ name: 'APPENDED_VALUE', value: Math.max(...enumValues.map((entry) => entry.value)) + 1 });
  const enumAppendFindings = [];
  diffIdl(baseline, enumAppended, enumAppendFindings);
  assert.deepEqual(enumAppendFindings, [], 'enum.values 尾部追加必须保持兼容');
});

test('IDL contract.globalErrors 删除、改值与重排必须判定为 breaking', () => {
  const baseline = collectCurrentIdl({ moduleName });
  assert.ok(baseline.contract.globalErrors.length >= 2);

  const removed = clone(baseline);
  removed.contract.globalErrors.pop();
  const removedFindings = [];
  diffIdl(baseline, removed, removedFindings);
  assert.ok(removedFindings.some((finding) => /globalErrors/.test(finding.message)));

  const changed = clone(baseline);
  changed.contract.globalErrors[0].code += 1000;
  const changedFindings = [];
  diffIdl(baseline, changed, changedFindings);
  assert.ok(changedFindings.some((finding) => /globalErrors/.test(finding.message)));

  const reordered = clone(baseline);
  [reordered.contract.globalErrors[0], reordered.contract.globalErrors[1]] = [
    reordered.contract.globalErrors[1],
    reordered.contract.globalErrors[0],
  ];
  const reorderedFindings = [];
  diffIdl(baseline, reordered, reorderedFindings);
  assert.ok(reorderedFindings.some((finding) => /globalErrors/.test(finding.message)));
});

test('抽取链必须拒绝覆盖已有候选 baseline', () => {
  assert.throws(
    () => assertBaselineWriteAllowed(version, { moduleName }),
    /默认禁止覆盖/,
  );
});

test('IDL 删除、改签名与重排必须判定为 breaking', () => {
  const baseline = collectCurrentIdl({ moduleName });
  const removed = clone(baseline);
  delete removed.services.Foundation;
  const removedFindings = [];
  diffIdl(baseline, removed, removedFindings);
  assert.ok(removedFindings.some((finding) => /service 被删除/.test(finding.message)));

  const [service, serviceDefinition] = Object.entries(baseline.services)
    .find(([, definition]) => Object.keys(definition.functions ?? {}).length > 0);
  const functionName = Object.keys(serviceDefinition.functions)[0];
  const changed = clone(baseline);
  changed.services[service].functions[functionName].returns = { type: 'string' };
  const changedFindings = [];
  diffIdl(baseline, changed, changedFindings);
  assert.ok(changedFindings.some((finding) => /函数签名\/契约被修改/.test(finding.message)));

  const reordered = clone(baseline);
  [reordered.contract.capabilities[0], reordered.contract.capabilities[1]] = [
    reordered.contract.capabilities[1],
    reordered.contract.capabilities[0],
  ];
  const reorderedFindings = [];
  diffIdl(baseline, reordered, reorderedFindings);
  assert.ok(reorderedFindings.some((finding) => /被修改或重排/.test(finding.message)));
});

test('C ABI 删除、改签名与重排以及 WASM 缺失必须判定为 breaking', () => {
  const baseline = collectCurrentAbi({ moduleName });

  assert.ok(Array.isArray(baseline.capiSymbols.constants));
  assert.ok(baseline.capiSymbols.constants.some((constant) => constant.name === 'OFSN_ABI_VERSION_MAJOR'));
  assert.ok(baseline.capiSymbols.constants.some((constant) => constant.name === 'OFSN_OFSTD_VERSION_MINOR'));
  assert.ok(baseline.capiSymbols.constants.some((constant) => constant.name === 'OFSN_CAPABILITY_EXECUTION'));

  const removed = clone(baseline);
  removed.capiSymbols.symbols.pop();
  const removedFindings = [];
  diffAbi(baseline, removed, removedFindings);
  assert.ok(removedFindings.some((finding) => /条目数从/.test(finding.message)));

  const changed = clone(baseline);
  changed.capiSymbols.symbols[0].signature += ' changed';
  const changedFindings = [];
  diffAbi(baseline, changed, changedFindings);
  assert.ok(changedFindings.some((finding) => /第 1 项被修改或重排/.test(finding.message)));

  const reordered = clone(baseline);
  [reordered.capiSymbols.symbols[0], reordered.capiSymbols.symbols[1]] = [
    reordered.capiSymbols.symbols[1],
    reordered.capiSymbols.symbols[0],
  ];
  const reorderedFindings = [];
  diffAbi(baseline, reordered, reorderedFindings);
  assert.ok(reorderedFindings.some((finding) => /第 1 项被修改或重排/.test(finding.message)));

  const missingExport = clone(baseline);
  missingExport.wasmExports.exports.pop();
  const missingFindings = [];
  diffAbi(baseline, missingExport, missingFindings);
  assert.ok(missingFindings.some((finding) => /导出符号 .* 缺失|条目数从/.test(finding.message)));

  const removedConstant = clone(baseline);
  removedConstant.capiSymbols.constants.pop();
  const removedConstantFindings = [];
  diffAbi(baseline, removedConstant, removedConstantFindings);
  assert.ok(removedConstantFindings.some((finding) => /c_api_constants/.test(finding.message)));

  const changedConstant = clone(baseline);
  changedConstant.capiSymbols.constants[0].value += ' changed';
  const changedConstantFindings = [];
  diffAbi(baseline, changedConstant, changedConstantFindings);
  assert.ok(changedConstantFindings.some((finding) => /c_api_constants/.test(finding.message)));

  const changedVersionConstant = clone(baseline);
  changedVersionConstant.capiSymbols.constants[15].value = '99';
  const changedVersionFindings = [];
  diffAbi(baseline, changedVersionConstant, changedVersionFindings, { expectedVersion });
  assert.ok(changedVersionFindings.some((finding) => /c_api_constants/.test(finding.message)));

  for (const [index, invalidValue] of [[11, '99'], [12, '999'], [13, '999'], [15, '99'], [16, '999'], [17, '999']]) {
    const invalidVersion = clone(baseline);
    invalidVersion.capiSymbols.constants[index].value = invalidValue;
    const invalidFindings = [];
    diffAbi(baseline, invalidVersion, invalidFindings, { expectedVersion });
    assert.ok(invalidFindings.some((finding) => /c_api_constants/.test(finding.message)));
  }

  for (const index of [14, 18]) {
    const changedAggregate = clone(baseline);
    changedAggregate.capiSymbols.constants[index].value += ' changed';
    const aggregateFindings = [];
    diffAbi(baseline, changedAggregate, aggregateFindings, { expectedVersion });
    assert.ok(aggregateFindings.some((finding) => /c_api_constants/.test(finding.message)));
  }

  const missingExpectedFindings = [];
  diffAbi(baseline, baseline, missingExpectedFindings);
  assert.ok(missingExpectedFindings.some((finding) => finding.code === 'ABI_VERSION_EXPECTED_MISSING'));

  const invalidExpectedFindings = [];
  diffAbi(baseline, baseline, invalidExpectedFindings, { expectedVersion: '1.0' });
  assert.ok(invalidExpectedFindings.some((finding) => finding.code === 'ABI_VERSION_EXPECTED_INVALID'));

  const legalVersionMetadata = clone(baseline);
  const [major, minor, patch] = expectedVersion.split('.');
  for (const [name, value] of [
    ['OFSN_ABI_VERSION_MAJOR', major],
    ['OFSN_ABI_VERSION_MINOR', minor],
    ['OFSN_ABI_VERSION_PATCH', patch],
    ['OFSN_OFSTD_VERSION_MAJOR', major],
    ['OFSN_OFSTD_VERSION_MINOR', minor],
    ['OFSN_OFSTD_VERSION_PATCH', patch],
  ]) {
    legalVersionMetadata.capiSymbols.constants.find((constant) => constant.name === name).value = value;
  }
  const legalVersionFindings = [];
  diffAbi(baseline, legalVersionMetadata, legalVersionFindings, { expectedVersion });
  assert.equal(legalVersionFindings.some((finding) => /c_api_constants/.test(finding.message)), false);

  const legacyAbi = {
    capiSymbols: {
      module: 'crypto',
      symbols: [],
      constants: [{ name: 'OFSN_ABI_VERSION_MAJOR', value: '1' }],
    },
    wasmExports: { exports: [] },
  };
  const changedLegacyAbi = clone(legacyAbi);
  changedLegacyAbi.capiSymbols.constants[0].value = '999';
  const legacyFindings = [];
  diffAbi(legacyAbi, changedLegacyAbi, legacyFindings);
  assert.ok(legacyFindings.some((finding) => /c_api_constants/.test(finding.message)), 'legacy module 版本常量变更必须严格 breaking');

  for (const moduleName of ['crypto', 'filesystem']) {
    const moduleBaseline = clone(legacyAbi);
    moduleBaseline.capiSymbols.module = moduleName;
    const moduleCurrent = clone(moduleBaseline);
    moduleCurrent.capiSymbols.constants[0].value = '999';
    const moduleFindings = [];
    diffAbi(moduleBaseline, moduleCurrent, moduleFindings);
    assert.ok(moduleFindings.some((finding) => /c_api_constants/.test(finding.message)), `${moduleName} 版本常量变更必须严格 breaking`);
  }

  const reorderedVersionConstants = clone(baseline);
  [reorderedVersionConstants.capiSymbols.constants[15], reorderedVersionConstants.capiSymbols.constants[16]] = [
    reorderedVersionConstants.capiSymbols.constants[16],
    reorderedVersionConstants.capiSymbols.constants[15],
  ];
  const reorderedVersionFindings = [];
  diffAbi(baseline, reorderedVersionConstants, reorderedVersionFindings, { expectedVersion });
  assert.ok(reorderedVersionFindings.some((finding) => /c_api_constants/.test(finding.message)));

  const appendedConstant = clone(baseline);
  appendedConstant.capiSymbols.constants.push({ name: 'OFSN_TEST_APPEND_ONLY', value: '1' });
  const appendedConstantFindings = [];
  diffAbi(baseline, appendedConstant, appendedConstantFindings);
  assert.equal(
    appendedConstantFindings.some((finding) => /c_api_constants/.test(finding.message)),
    false,
    '新 C ABI 常量只能追加到末尾',
  );

  const reorderedConstants = clone(baseline);
  [reorderedConstants.capiSymbols.constants[0], reorderedConstants.capiSymbols.constants[1]] = [
    reorderedConstants.capiSymbols.constants[1],
    reorderedConstants.capiSymbols.constants[0],
  ];
  const reorderedConstantFindings = [];
  diffAbi(baseline, reorderedConstants, reorderedConstantFindings);
  assert.ok(reorderedConstantFindings.some((finding) => /c_api_constants/.test(finding.message)));
});

test('历史 0.6.0 C ABI baseline 必须包含受管 constants 快照', () => {
  const historical = readJson('baseline/abi/0.6.0/foundation/c_api_symbols.json');
  assert.ok(Array.isArray(historical.constants));
  const names = new Set(historical.constants.map((constant) => constant.name));
  for (const name of [
    'OFSN_ABI_VERSION_MAJOR',
    'OFSN_ABI_VERSION_MINOR',
    'OFSN_ABI_VERSION_PATCH',
    'OFSN_OFSTD_VERSION_MAJOR',
    'OFSN_OFSTD_VERSION_MINOR',
    'OFSN_OFSTD_VERSION_PATCH',
    'OFSN_CAPABILITY_EXECUTION',
  ]) {
    assert.ok(names.has(name), `历史 constants 缺少 ${name}`);
  }
});

test('C ABI baseline 缺少 constants 时必须 fail-closed，不能降级为空数组', () => {
  const current = collectCurrentAbi({ moduleName });
  const incomplete = clone(current);
  delete incomplete.capiSymbols.constants;
  const findings = [];
  diffAbi(incomplete, current, findings);
  assert.ok(findings.some((finding) => finding.code === 'ABI_BASELINE_INCOMPLETE'));
});

test('WASM 清单与实际 binary 漂移、binary 缺失及清单缺失必须 fail-closed', () => {
  const emptyWasm = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
  assert.throws(
    () => collectCurrentAbi({
      moduleName,
      fileExistsFn: (path) => !path.endsWith('.wasm'),
    }),
    /WASM binary 文件缺失/,
  );

  assert.throws(
    () => collectCurrentAbi({
      moduleName,
      readBinaryFn: (path) => path.includes('/foundation/') ? emptyWasm : readFileSync(resolve(import.meta.dirname, '..', '..', '..', path)),
    }),
    /WASM binary.*缺少|WASM binary.*不一致/,
  );

  const originalReadText = (path) => readFileSync(resolve(import.meta.dirname, '..', '..', '..', path), 'utf8');
  assert.throws(
    () => collectCurrentAbi({
      moduleName,
      readTextFn: (path) => path.endsWith('foundation/exports.cmake')
        ? originalReadText(path).replace('"_ofsn_alloc"', '')
        : originalReadText(path),
    }),
    /WASM binary.*(缺少|不一致)/,
  );
});

test('partial baseline 与首发当前输入缺失必须 fail-closed', () => {
  assert.throws(
    () => assertBaselineSelection(version, {
      moduleName,
      fileExistsFn: (path) => path.includes('/0.8.0/') && path.endsWith('/foundation.json'),
    }),
    /baseline 0\.8\.0 不完整/,
  );

  assert.throws(
    () => diffAgainst('none', { moduleName: 'filesystem' }),
    /WASM binary 文件缺失|WASM exports 文件缺失/,
  );
});

test('none 首发选择必须联合扫描 IDL 与 ABI 目录并拒绝 ABI-only orphan', () => {
  const directoryEntry = (name) => ({ name, isDirectory: () => true });
  const readDirectoryFn = (directory) => directory.toLowerCase().endsWith('baseline\\idl')
    ? [directoryEntry('9.9.0')]
    : [directoryEntry('8.8.0')];
  const fileExistsFn = (path) => path.replaceAll('\\', '/').includes('/abi/8.8.0/');
  assert.throws(
    () => listBaselineVersions(moduleName, { fileExistsFn, readDirectoryFn }),
    /不完整/,
  );
  assert.throws(
    () => assertBaselineSelection('none', { moduleName, fileExistsFn, readDirectoryFn }),
    /不完整/,
  );
});

console.log(`OFSTD_ABI_FINDINGS_CONTRACT version=${version} module=${moduleName} firstReleaseSelector=filesystem:true candidateAgainst=0.6.0`);
