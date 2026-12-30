#!/usr/bin/env node
// @aiep ofsl-tooling-main-pipeline-implementation-hardening-plan#verify-ir-executable
// @aiep ofsl-tooling-main-pipeline-implementation-hardening-plan#feature/verify-ir-executable
// VerifyIR 规则注册表一致性门禁：校验 ofsl/registry/verify-ir-rules.json 与规则契约一致。
// VerifyIR 是编译器在 IR 阶段执行的「单次 Verify」（H2/P10），本门禁保证其规则集稳定可审计。
// 本脚本现在不再只校验元数据：新增 execute-fixture 校验，验证已实现 VIR 的红绿用例。
// 约束要点：
// 1. domainPriority 必须等于既定优先级序列（Schema→Type→Resource→Ownership→AttributePolicy→Error→EmitBoundary）；
// 2. 规则 id 必须唯一，且恰好覆盖 VIR-001..VIR-024（缺失 / 多余均判失败）；
// 3. 每条规则的 domain / category 必须与 expectedRules 对齐，且 category 与 domain 的映射自洽；
// 4. stage 必须为 VerifyIR、severity 必须为 ERROR；dependsOn 不得指向未知或已废弃规则；
// 5. doc 引用必须指向 SPEC-* 或 OFSL-Core 的具体小节；
// 6. 已实现 VIR 必须有可执行红绿 fixture 覆盖。
import {
  assertNoFailures,
  deepEqual,
  readJson,
  uniqueValues,
  validateJsonAgainstSchema,
} from '../lib/ofsl-contract-utils.mjs';
import { emitIdl } from '../compiler/lib/emit-idl.mjs';
import { emitIr } from '../compiler/lib/emit-ir.mjs';
import { canonicalizeIr } from '../compiler/lib/canonicalize-ir.mjs';
import { buildSemanticModel } from '../compiler/lib/build-semantic-model.mjs';
import { parseSource } from '../compiler/lib/parse-source.mjs';
import { resolveTypes } from '../compiler/lib/resolve-types.mjs';
import { verifyIr } from '../compiler/lib/verify-ir.mjs';
import { VERIFY_IR_RULE_FIXTURES } from '../../tests/fixtures/verify-ir/ruleFixtures.mjs';

const domainPriority = ['Schema', 'Type', 'Resource', 'Ownership', 'AttributePolicy', 'Error', 'EmitBoundary'];
const categoryByDomain = {
  Schema: 'SCHEMA',
  Type: 'TYPE',
  Resource: 'RESOURCE',
  Ownership: 'OWNERSHIP',
  AttributePolicy: 'ATTRIBUTE',
  Error: 'ERROR',
  EmitBoundary: 'BOUNDARY',
};
const expectedRules = {
  'VIR-001': ['Schema', 'SCHEMA'],
  'VIR-002': ['Schema', 'SCHEMA'],
  'VIR-003': ['Schema', 'SCHEMA'],
  'VIR-004': ['Type', 'TYPE'],
  'VIR-005': ['Type', 'TYPE'],
  'VIR-006': ['Resource', 'RESOURCE'],
  'VIR-007': ['Ownership', 'OWNERSHIP'],
  'VIR-008': ['Resource', 'RESOURCE'],
  'VIR-009': ['Resource', 'RESOURCE'],
  'VIR-010': ['Type', 'TYPE'],
  'VIR-011': ['Ownership', 'OWNERSHIP'],
  'VIR-012': ['Ownership', 'OWNERSHIP'],
  'VIR-013': ['Error', 'ERROR'],
  'VIR-014': ['Error', 'ERROR'],
  'VIR-015': ['AttributePolicy', 'ATTRIBUTE'],
  'VIR-016': ['EmitBoundary', 'BOUNDARY'],
  'VIR-017': ['Ownership', 'OWNERSHIP'],
  'VIR-018': ['AttributePolicy', 'ATTRIBUTE'],
  'VIR-019': ['EmitBoundary', 'BOUNDARY'],
  'VIR-020': ['EmitBoundary', 'BOUNDARY'],
  'VIR-021': ['AttributePolicy', 'ATTRIBUTE'],
  'VIR-022': ['Ownership', 'OWNERSHIP'],
  'VIR-023': ['AttributePolicy', 'ATTRIBUTE'],
  'VIR-024': ['AttributePolicy', 'ATTRIBUTE'],
};

export const VIR_RULE_IMPLEMENTATIONS = Object.freeze({
  'VIR-001': {
    implemented: 'scripts/compiler/compile-dsl.mjs:verifyIr + validateJsonAgainstSchema',
  },
  'VIR-002': {
    implemented: 'scripts/compiler/compile-dsl.mjs:verifyIr service count and service key check',
  },
  'VIR-003': {
    implemented: 'scripts/compiler/compile-dsl.mjs:parseDsl namespace and module path check',
  },
  'VIR-004': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:collectTypeCatalog + validateTypeRef，校验 primitive/named/composite type ref 都落在现有 IR/IDL 闭集',
  },
  'VIR-005': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateMapKey，校验 map.key 严格等于 { type: "string" }',
  },
  'VIR-006': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateNamedTypes + validateTypeRef，校验 resource 不得进入 struct.fields/array/map/optional',
  },
  'VIR-007': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateTypeRef，校验 resource 类型引用不得携带 ownership',
  },
  'VIR-008': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateTypeRef，校验带点号的跨模块 resource 引用 fail-fast，未声明 named type 继续由 VIR-004 拒绝',
  },
  'VIR-009': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateResourceLifecycles + resolveCanonicalServiceFunctions + validateResourceLifecycleFunctionShape，校验 lifecycle 只解析唯一 canonical service，create 直接返回对应 resource 并允许 0..N 个普通输入，destroy 恰接收对应 handle 并返回 void',
  },
  'VIR-010': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateStructField，校验 struct optional 字段不得携带 required/omittable 等 missing-key 语义扩展',
  },
  'VIR-011': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateOwnership，校验 returns 上禁止 ownership: borrow',
  },
  'VIR-012': {
    implemented:
      'scripts/compiler/lib/build-semantic-model.mjs + resolve-types.mjs + verify-ir.mjs，解析 @ofsl.ownership/@ofsl.holds 并校验 transfer 参数必须显式 holds',
  },
  'VIR-013': {
    implemented: 'scripts/compiler/compile-dsl.mjs:parseMethods errors sanity + VerifyIR schema/verifyIr path',
  },
  'VIR-014': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateFunctionErrors，校验 function errors 不得直接列全局错误名',
  },
  'VIR-015': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateFunctionAttributes，校验 attributes.async / attributes.requires 必填；v1 显式数组，current v2 显式 all 对象',
  },
  'VIR-016': {
    implemented:
      'scripts/compiler/compile-dsl.mjs:collectKeys artifact guard and stripClassB (当前主要覆盖 ClassB 边界；encoding/sync 需跟随 IR schema 约束增强)',
  },
  'VIR-017': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateOwnership，校验 ownership 仅允许出现在 top-level string/bytes params/returns',
  },
  'VIR-018': {
    implemented: 'scripts/compiler/compile-dsl.mjs:parseMethods requires prefix check + verifyIr sorted unique',
  },
  'VIR-019': {
    implemented: 'scripts/compiler/compile-dsl.mjs:collectKeys artifact guard and stripClassB',
  },
  'VIR-020': {
    implemented: 'scripts/compiler/lib/canonicalize-ir.mjs:canonicalizeIr，确定性键排序',
  },
  'VIR-021': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateThreadSafeResourceDeferral，只有完整直接 resource 闭包显式 thread_safe 才视为线性化；否则精确拒绝 lifecycle 和直接 resource 边界，不扩张至 composite resource',
  },
  'VIR-022': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateResourceResultOwnership，校验resource_result relation与显式直接resource依赖参数',
  },
  'VIR-023': {
    implemented:
      'scripts/compiler/lib/verify-ir.mjs:validateV2PublicMetadata，通过ofsl/registry/v2-public-surface.json校验v2 owner路径、closed verb、subject-only与机械C symbol',
  },
  'VIR-024': {
    implemented:
      'scripts/compiler/lib/build-semantic-model.mjs:getClassDocText + parseTargetSupportTags + verify-ir.mjs:validateTargetSupport，校验 service 与每个 function 的 attributes.targetSupport（web 闭集与非 supported 必配 1..256 B webReason）',
  },
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function asFunctionsFromIr(ir) {
  const services = ir?.services;
  if (!services || typeof services !== 'object') {
    return [];
  }
  const serviceName = Object.keys(services)[0];
  const service = services[serviceName];
  if (!service || typeof service !== 'object') {
    return [];
  }
  return Object.entries(service.functions ?? {}).map(([name, fn]) => ({
    name,
    attributes: fn?.attributes ?? { async: false, requires: [] },
  }));
}

function runIrFixtureCase(testCase) {
  const failures = [];
  verifyIr(clone(testCase.ir), { functions: testCase.functions ?? asFunctionsFromIr(testCase.ir) }, failures, testCase.profile ?? 'v1');
  return failures;
}

function runDslFixtureCase(testCase, sourcePath) {
  const failures = [];
  const profile = testCase.profile ?? 'v1';
  const parsed = parseSource(testCase.source, sourcePath, failures);
  const semantic = buildSemanticModel(parsed, failures);
  const resolved = resolveTypes(semantic, failures, profile);
  if (failures.length > 0) {
    return failures;
  }
  const ir = canonicalizeIr(emitIr({
    ...resolved,
    _provenance: {
      _source: sourcePath,
      _dslHash: 'fixture',
    },
  }, profile));
  verifyIr(ir, resolved, failures, profile);
  return failures;
}

function runIdlFixtureCase(testCase) {
  const failures = [];
  const profile = testCase.profile ?? 'v1';
  verifyIr(clone(testCase.ir), { functions: testCase.functions ?? asFunctionsFromIr(testCase.ir) }, failures, profile);
  const idlSource = testCase.idl ? testCase.idl : emitIdl(clone(testCase.ir), failures, profile);
  if (failures.length > 0) {
    return failures;
  }
  validateIdlFixture(idlSource, 'fixture.idl.json', failures);
  return failures;
}

function runCanonicalJsonFixtureCase(testCase) {
  const actual = testCase.inputs.map((input) => JSON.stringify(canonicalizeIr(clone(input))));
  return actual.flatMap((value, index) => value === testCase.expectedCanonicalJson
    ? []
    : [`canonical JSON 第 ${index + 1} 个输入结果不符：预期 ${testCase.expectedCanonicalJson}，实际 ${value}`]);
}

function validateIdlFixture(idl, idlPath, failures) {
  const idlSchema = readJson('ofsl/schema/idl.v1.schema.json');
  failures.push(...validateJsonAgainstSchema(idl, idlSchema).map((item) => `${idlPath}: ${item}`));
  assertNoClassB(idl, '$', failures);
}

function assertNoClassB(value, path, failureList) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoClassB(item, `${path}[${index}]`, failureList));
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key.startsWith('_')) {
      failureList.push(`${path}: IDL contains forbidden Class B key ${key}`);
    }
    assertNoClassB(child, `${path}.${key}`, failureList);
  }
}

function evaluateFixtureCase(fixture, testCase) {
  const mode = testCase.mode ?? fixture.mode ?? 'ir';
  if (!['ir', 'dsl', 'idl', 'canonical-json'].includes(mode)) {
    return `${fixture.ruleId}: 未知 fixture mode：${mode}`;
  }
  if (typeof testCase.expectPass !== 'boolean') {
    return `${fixture.ruleId}: ${testCase.name} expectPass 必须是布尔值`;
  }
  if (mode === 'canonical-json') {
    if (!Array.isArray(testCase.inputs) || testCase.inputs.length === 0) {
      return `${fixture.ruleId}: ${testCase.name} canonical-json fixture inputs 必须是非空数组`;
    }
    if (typeof testCase.expectedCanonicalJson !== 'string' || testCase.expectedCanonicalJson.trim().length === 0) {
      return `${fixture.ruleId}: ${testCase.name} expectedCanonicalJson 必须是非空字符串`;
    }
  }
  const failures = mode === 'dsl'
    ? runDslFixtureCase(testCase, fixture.sourcePath)
    : mode === 'idl'
      ? runIdlFixtureCase(testCase)
      : mode === 'canonical-json'
        ? runCanonicalJsonFixtureCase(testCase)
        : runIrFixtureCase(testCase);
  if (testCase.expectPass) {
    if (failures.length === 0) {
      return null;
    }
    return `${fixture.ruleId}: ${testCase.name} 预期通过但实际失败: ${failures.join(' | ')}`;
  }
  if (!Array.isArray(testCase.expectedExactFailures)) {
    return `${fixture.ruleId}: ${testCase.name} 负例必须声明 expectedExactFailures`;
  }
  if (testCase.expectedExactFailures.length === 0) {
    return `${fixture.ruleId}: ${testCase.name} 负例预期诊断不能为空`;
  }
  if (failures.length === 0) {
    return `${fixture.ruleId}: ${testCase.name} 负例未触发诊断`;
  }
  if (deepEqual(failures, testCase.expectedExactFailures)) {
    return null;
  }
  return `${fixture.ruleId}: ${testCase.name} 诊断集合不精确，预期 ${testCase.expectedExactFailures.join(' | ') || '[无]'}，实际 ${failures.join(' | ') || '[无]'}`;
}

function collectVerifyIrFixtureFailures(fixtures = VERIFY_IR_RULE_FIXTURES, implementations = VIR_RULE_IMPLEMENTATIONS) {
  const failures = [];
  const implementationByRule = new Map(Object.entries(implementations));
  const implementedRuleIds = new Set(
    Array.from(implementationByRule.entries())
      .filter(([, implementation]) => implementation && Object.hasOwn(implementation, 'implemented'))
      .map(([ruleId]) => ruleId),
  );

  const fixtureCounts = new Map();
  for (const fixture of fixtures) {
    fixtureCounts.set(fixture.ruleId, (fixtureCounts.get(fixture.ruleId) ?? 0) + 1);
    if (!implementedRuleIds.has(fixture.ruleId)) {
      failures.push(`${fixture.ruleId}: fixture 对应规则未标记为已实现`);
      continue;
    }
    if (!Array.isArray(fixture.cases) || fixture.cases.length === 0) {
      failures.push(`${fixture.ruleId}: fixture 没有测试用例`);
      continue;
    }

    if (!fixture.cases.some((testCase) => testCase.expectPass === true)) {
      failures.push(`${fixture.ruleId}: 正例 fixture 覆盖缺失`);
    }
    if (!fixture.cases.some((testCase) => testCase.expectPass === false)) {
      failures.push(`${fixture.ruleId}: 负例 fixture 覆盖缺失`);
    }

    for (const testCase of fixture.cases) {
      const caseFailure = evaluateFixtureCase(fixture, testCase);
      if (caseFailure) {
        failures.push(caseFailure);
      }
    }
  }

  for (const [ruleId, count] of fixtureCounts) {
    if (count > 1) {
      failures.push(`${ruleId}: 可执行 fixture 重复`);
    }
  }
  for (const ruleId of implementedRuleIds) {
    if (!fixtureCounts.has(ruleId)) {
      failures.push(`${ruleId}: 已实现规则缺少 fixture`);
    }
  }
  return failures;
}

export function collectVerifyIrFixtures(fixtures = VERIFY_IR_RULE_FIXTURES, implementations = VIR_RULE_IMPLEMENTATIONS) {
  return collectVerifyIrFixtureFailures(fixtures, implementations);
}

export function collectVerifyIrFailures(registry, implementations = VIR_RULE_IMPLEMENTATIONS, fixtures = VERIFY_IR_RULE_FIXTURES) {
  const failures = [];
  if (!deepEqual(registry.domainPriority, domainPriority)) {
    failures.push(`domainPriority must equal ${domainPriority.join(' -> ')}`);
  }

  const rules = registry.rules ?? [];
  const ids = rules.map((rule) => rule.id);
  if (!uniqueValues(ids)) {
    failures.push('rule ids must be unique');
  }

  for (const expectedId of Object.keys(expectedRules)) {
    if (!ids.includes(expectedId)) {
      failures.push(`missing ${expectedId}`);
    }
  }
  for (const id of ids) {
    if (!expectedRules[id]) {
      failures.push(`unexpected rule id ${id}`);
    }
  }
  if (!deepEqual(Object.keys(implementations).sort(), Object.keys(expectedRules).sort())) {
    const missing = Object.keys(expectedRules).filter((id) => !(id in implementations));
    const extra = Object.keys(implementations).filter((id) => !(id in expectedRules));
    if (missing.length > 0) {
      failures.push(`implementation registry missing ${missing.join(', ')}`);
    }
    if (extra.length > 0) {
      failures.push(`implementation registry has unknown entries ${extra.join(', ')}`);
    }
  }

  const ruleById = new Map(rules.map((rule) => [rule.id, rule]));
  for (const implementationId of Object.keys(implementations)) {
    if (!ruleById.has(implementationId)) {
      failures.push(`实现映射引用了注册表中不存在的规则：${implementationId}`);
    }
  }
  for (const rule of rules) {
    const expected = expectedRules[rule.id];
    if (!expected) {
      continue;
    }
    const [expectedDomain, expectedCategory] = expected;
    if (rule.domain !== expectedDomain) {
      failures.push(`${rule.id}: domain must be ${expectedDomain}`);
    }
    if (rule.category !== expectedCategory || categoryByDomain[rule.domain] !== rule.category) {
      failures.push(`${rule.id}: category must be ${expectedCategory} for domain ${rule.domain}`);
    }
    if (rule.stage !== 'VerifyIR') {
      failures.push(`${rule.id}: stage must be VerifyIR`);
    }
    if (rule.severity !== 'ERROR') {
      failures.push(`${rule.id}: severity must be ERROR`);
    }
    for (const dependency of rule.dependsOn ?? []) {
      if (!ruleById.has(dependency)) {
        failures.push(`${rule.id}: dependsOn references unknown ${dependency}`);
      } else if (ruleById.get(dependency).deprecated) {
        failures.push(`${rule.id}: dependsOn references deprecated ${dependency}`);
      }
    }
    for (const doc of rule.doc ?? []) {
      if (!/^(SPEC-[A-Z-]+|OFSL-Core) §/.test(doc)) {
        failures.push(`${rule.id}: doc must point to SPEC-* or OFSL-Core section, got ${doc}`);
      }
    }

    const implementation = implementations[rule.id];
    const hasImplemented = implementation && Object.hasOwn(implementation, 'implemented');
    const hasBlocked = implementation && Object.hasOwn(implementation, 'blocked');
    if (!implementation || (!hasImplemented && !hasBlocked)) {
      failures.push(`${rule.id}: implementation registry missing implemented/blocked`);
      continue;
    }
    if (hasImplemented && hasBlocked) {
      failures.push(`${rule.id}: implementation registry must not contain both implemented and blocked`);
    }
    if (hasImplemented && (!implementation.implemented || implementation.implemented.trim().length === 0)) {
      failures.push(`${rule.id}: implemented mapping must be non-empty`);
    }
    if (hasBlocked && (!implementation.blocked || implementation.blocked.trim().length === 0)) {
      failures.push(`${rule.id}: blocked mapping must be non-empty`);
    }
  }

  failures.push(...collectVerifyIrFixtureFailures(fixtures, implementations));

  return failures;
}

const failures = collectVerifyIrFailures(readJson('ofsl/registry/verify-ir-rules.json'));
assertNoFailures(failures, 'VerifyIR rule registry covers VIR-001..VIR-024 consistently');
