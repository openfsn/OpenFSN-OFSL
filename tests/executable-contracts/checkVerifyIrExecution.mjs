#!/usr/bin/env node
// VerifyIR 规则执行映射自测：
// - 映射完整时应该通过；
// - 缺失一条 VIR 实现映射时应该失败；
// - 覆盖 implemented / blocked 的互斥约束。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  collectVerifyIrFailures,
  VIR_RULE_IMPLEMENTATIONS,
} from '../../scripts/quality/check-verify-ir-rules.mjs';
import { collectVerifyIrFixtures } from '../../scripts/quality/check-verify-ir-rules.mjs';
import { VERIFY_IR_RULE_FIXTURES } from '../../tests/fixtures/verify-ir/ruleFixtures.mjs';
import { readJson } from '../../scripts/lib/ofsl-contract-utils.mjs';

const registry = readJson('ofsl/registry/verify-ir-rules.json');
const clone = (value) => JSON.parse(JSON.stringify(value));

function collectFailures(
  registryInput = registry,
  implementations = VIR_RULE_IMPLEMENTATIONS,
  fixtures = VERIFY_IR_RULE_FIXTURES,
) {
  return collectVerifyIrFailures(registryInput, implementations, fixtures);
}

test('VerifyIR 已登记规则的实现映射与 fixture 必须完整闭合', () => {
  const failures = collectVerifyIrFailures(registry, VIR_RULE_IMPLEMENTATIONS);
  assert.equal(failures.length, 0, failures.join('\n'));
});

test('VerifyIR rule mapping should fail when one VIR lacks implemented/blocked', () => {
  const incomplete = { ...VIR_RULE_IMPLEMENTATIONS };
  delete incomplete['VIR-010'];
  const failures = collectVerifyIrFailures(registry, incomplete);
  assert.equal(failures.length > 0, true, 'missing implementation record should fail');
  assert.ok(failures.some((item) => item.includes('VIR-010')), `expected failure for VIR-010, got: ${failures.join('\n')}`);
});

test('VerifyIR rule mapping should fail when both implemented and blocked are set', () => {
  const bothDefined = {
    ...VIR_RULE_IMPLEMENTATIONS,
    'VIR-010': {
      implemented: 'temporary function',
      blocked: 'temporary block',
    },
  };
  const failures = collectVerifyIrFailures(registry, bothDefined);
  assert.equal(failures.length > 0, true, 'both implemented and blocked should fail');
  assert.ok(failures.some((item) => item.includes('VIR-010')), `expected conflict for VIR-010, got: ${failures.join('\n')}`);
});

test('VerifyIR implemented rules should have executable red/green fixture coverage', () => {
  const failures = collectVerifyIrFixtures();
  assert.equal(failures.length, 0, failures.join('\n'));
});

test('规则注册、实现映射与 fixture 集合必须独立闭合', () => {
  const registeredIds = registry.rules.map((rule) => rule.id).sort();
  const mappedIds = Object.keys(VIR_RULE_IMPLEMENTATIONS).sort();
  const fixtureIds = [...new Set(VERIFY_IR_RULE_FIXTURES.map((fixture) => fixture.ruleId))].sort();

  assert.deepEqual(mappedIds, registeredIds, '实现映射必须逐条对应规则注册表');
  assert.deepEqual(fixtureIds, mappedIds, '每条已实现规则必须有 fixture');
});

test('从规则注册表删除规则时必须报告未关联的实现映射', () => {
  const registryWithoutRule = clone(registry);
  registryWithoutRule.rules = registryWithoutRule.rules.filter((rule) => rule.id !== 'VIR-023');
  const failures = collectFailures(registryWithoutRule);

  assert.ok(
    failures.some((item) => item.includes('实现映射') && item.includes('注册表')),
    `应报告注册表与实现映射不闭合，实际为：${failures.join('\n') || '[无]'}`,
  );
});

test('移除单条规则 fixture 时必须报告覆盖缺失', () => {
  const fixtures = clone(VERIFY_IR_RULE_FIXTURES)
    .filter((fixture) => fixture.ruleId !== 'VIR-023');
  const failures = collectFailures(registry, VIR_RULE_IMPLEMENTATIONS, fixtures);

  assert.ok(
    failures.some((item) => item.includes('fixture')),
    `应报告缺失规则 fixture，实际为：${failures.join('\n') || '[无]'}`,
  );
});

test('移除规则唯一正例或负例时必须报告对应覆盖缺失', () => {
  for (const [expectPass, expectedCoverage] of [[true, '正例'], [false, '负例']]) {
    const fixtures = clone(VERIFY_IR_RULE_FIXTURES);
    const fixture = fixtures.find((item) => item.ruleId === 'VIR-001');
    fixture.cases = fixture.cases.filter((testCase) => Boolean(testCase.expectPass) !== expectPass);
    const failures = collectFailures(registry, VIR_RULE_IMPLEMENTATIONS, fixtures);

    assert.ok(
      failures.some((item) => item.includes(expectedCoverage)),
      `应报告 ${expectedCoverage} fixture 缺失，实际为：${failures.join('\n') || '[无]'}`,
    );
  }
});

test('放宽 fixture 诊断后必须失败', () => {
  const fixtures = clone(VERIFY_IR_RULE_FIXTURES);
  const testCase = fixtures.find((fixture) => fixture.ruleId === 'VIR-001')
    .cases.find((item) => !item.expectPass);
  testCase.expectedExactFailures = ['required'];
  const failures = collectFailures(registry, VIR_RULE_IMPLEMENTATIONS, fixtures);

  assert.ok(
    failures.some((item) => item.includes('诊断')),
    `应拒绝放宽诊断断言，实际为：${failures.join('\n') || '[无]'}`,
  );
});

test('精确诊断 fixture 不得忽略额外的 IR schema 错误', () => {
  const fixtures = clone(VERIFY_IR_RULE_FIXTURES);
  const testCase = fixtures.find((fixture) => fixture.ruleId === 'VIR-023')
    .cases.find((item) => Array.isArray(item.expectedExactFailures));
  testCase.ir.unexpectedExtra = true;
  const failures = collectFailures(registry, VIR_RULE_IMPLEMENTATIONS, fixtures);

  assert.ok(
    failures.some((item) => item.includes('诊断')),
    `应将所有实际诊断与精确预期比较，实际为：${failures.join('\n') || '[无]'}`,
  );
});

test('负例内容有效且预期诊断为空时必须失败', () => {
  const fixtures = clone(VERIFY_IR_RULE_FIXTURES);
  const fixture = fixtures.find((item) => item.ruleId === 'VIR-001');
  const positive = fixture.cases.find((item) => item.expectPass);
  const negative = fixture.cases.find((item) => !item.expectPass);
  negative.ir = clone(positive.ir);
  negative.expectedExactFailures = [];
  const failures = collectFailures(registry, VIR_RULE_IMPLEMENTATIONS, fixtures);

  assert.ok(
    failures.some((item) => item.includes('负例') && item.includes('不能为空')),
    `应拒绝不触发诊断的负例，实际为：${failures.join('\n') || '[无]'}`,
  );
});

test('未知 fixture mode 必须 fail closed', () => {
  const fixtures = clone(VERIFY_IR_RULE_FIXTURES);
  fixtures.find((item) => item.ruleId === 'VIR-001').mode = 'unknown';
  const failures = collectFailures(registry, VIR_RULE_IMPLEMENTATIONS, fixtures);

  assert.ok(
    failures.some((item) => item.includes('未知 fixture mode')),
    `应拒绝未知 fixture mode，实际为：${failures.join('\n') || '[无]'}`,
  );
});

test('canonical-json fixture 输入必须是非空数组', () => {
  const fixtures = clone(VERIFY_IR_RULE_FIXTURES);
  const testCase = fixtures.find((item) => item.ruleId === 'VIR-020').cases.find((item) => item.expectPass);
  testCase.inputs = [];
  const failures = collectFailures(registry, VIR_RULE_IMPLEMENTATIONS, fixtures);

  assert.ok(
    failures.some((item) => item.includes('inputs') && item.includes('非空数组')),
    `应拒绝空 canonical-json 输入，实际为：${failures.join('\n') || '[无]'}`,
  );
});

test('canonical-json 负例不能用 expectedExactFailures 吸收空预期字符串', () => {
  const fixtures = clone(VERIFY_IR_RULE_FIXTURES);
  const testCase = fixtures.find((item) => item.ruleId === 'VIR-020').cases.find((item) => !item.expectPass);
  testCase.expectedCanonicalJson = '';
  testCase.expectedExactFailures = ['canonical JSON 第 1 个输入结果不符：预期 ，实际 {"a":2,"b":1}'];
  const failures = collectFailures(registry, VIR_RULE_IMPLEMENTATIONS, fixtures);

  assert.ok(
    failures.some((item) => item.includes('expectedCanonicalJson') && item.includes('非空字符串')),
    `应直接拒绝空 expectedCanonicalJson，实际为：${failures.join('\n') || '[无]'}`,
  );
});

test('fixture 的 expectPass 必须是布尔值', () => {
  const fixtures = clone(VERIFY_IR_RULE_FIXTURES);
  const testCase = fixtures.find((item) => item.ruleId === 'VIR-020').cases.find((item) => item.expectPass);
  testCase.expectPass = 'true';
  const failures = collectFailures(registry, VIR_RULE_IMPLEMENTATIONS, fixtures);

  assert.ok(
    failures.some((item) => item.includes('expectPass') && item.includes('布尔值')),
    `应拒绝非布尔 expectPass，实际为：${failures.join('\n') || '[无]'}`,
  );
});
