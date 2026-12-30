import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { buildSemanticModel, getClassDocText } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildFoundationSymbols } from '../../scripts/sdk/package-api-foundation.mjs';

function compileV2Dsl(source, sourcePath = 'ofsl/dsl/modules/fixture/fixture.ofsl.ts') {
  const failures = [];
  const parsed = parseSource(source, sourcePath, failures);
  const semantic = buildSemanticModel(parsed, failures);
  const resolved = resolveTypes(semantic, failures, 'v2');
  const ir = canonicalizeIr(emitIr(resolved, 'v2'));
  verifyIr(ir, resolved, failures, 'v2');
  const idl = emitIdl(ir, failures, 'v2');
  return { failures, parsed, semantic, resolved, ir, idl };
}

function makeFixtureDsl({
  topComment = '',
  beforeClassBetween = '',
  classDoc = '/**\n * @ofsl.target_support web=supported\n */',
  methodDocExtra = '',
  requires = '[]',
} = {}) {
  return `/**
 * @ofsl.file.module ofsl.fixture
 * @ofsl.file.idlModule fixture
 * @ofsl.file.version 2.0.0
 */
${topComment}
${beforeClassBetween}
${classDoc}
export default abstract class Fixture {
  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner fixture.Value
   * @ofsl.public_subject value
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_value_get
   * @ofsl.public_method get
   * @ofsl.thread_safe true
   * @ofsl.requires ${requires}
   * @ofsl.authorization_route legacy_literal${methodDocExtra ? `\n   * ${methodDocExtra}` : ''}
   */
  abstract getValue(): uint32;
}
`;
}

test('getClassDocText 仅提取紧邻 export default abstract class 的 JSDoc，不被顶部无关注释污染', () => {
  const polluted = makeFixtureDsl({
    topComment: '/**\n * @ofsl.target_support web=unsupported web_reason="顶部污染注释"\n */',
    classDoc: '/**\n * @ofsl.target_support web=supported\n */',
  });
  const parsedPolluted = parseSource(polluted, 'ofsl/dsl/modules/fixture/fixture.ofsl.ts', []);
  const classText = getClassDocText(
    parsedPolluted.classDeclarations.defaultAbstract[0],
    parsedPolluted.sourceFile,
  );
  assert.match(classText, /web=supported/u);
  assert.doesNotMatch(classText, /顶部污染注释/u);

  const compiled = compileV2Dsl(polluted);
  assert.deepEqual(compiled.failures, []);
  assert.deepEqual(compiled.ir.services.Fixture.attributes.targetSupport, { web: 'supported' });
  assert.deepEqual(compiled.idl.services.Fixture.attributes.targetSupport, { web: 'supported' });
  assert.deepEqual(compiled.idl.services.Fixture.functions.getValue.attributes.targetSupport, { web: 'supported' });

  // 当顶部注释与 class 之间被普通注释隔断时，不得拾取顶部注释
  const separated = makeFixtureDsl({
    topComment: '/**\n * @ofsl.target_support web=supported\n */',
    beforeClassBetween: '// separator comment',
    classDoc: '',
  });
  const parsedSeparated = parseSource(separated, 'ofsl/dsl/modules/fixture/fixture.ofsl.ts', []);
  assert.equal(
    getClassDocText(parsedSeparated.classDeclarations.defaultAbstract[0], parsedSeparated.sourceFile),
    '',
  );
  const failedSeparated = compileV2Dsl(separated);
  assert.ok(failedSeparated.failures.some((item) => item.includes('[VIR-024]')));

  // 当顶部注释和 class 之间存在 interface 时，不得拾取顶部注释
  const withInterface = makeFixtureDsl({
    topComment: '/**\n * @ofsl.target_support web=supported\n */',
    beforeClassBetween: '/** @ofsl.action add\n * @ofsl.exposure value_type\n * @ofsl.public_owner fixture.Item\n */\nexport interface Item { id: uint32; }',
    classDoc: '',
  });
  const parsedInterface = parseSource(withInterface, 'ofsl/dsl/modules/fixture/fixture.ofsl.ts', []);
  assert.equal(
    getClassDocText(parsedInterface.classDeclarations.defaultAbstract[0], parsedInterface.sourceFile),
    '',
  );
  const failedInterface = compileV2Dsl(withInterface);
  assert.ok(failedInterface.failures.some((item) => item.includes('[VIR-024]')));
});

test('服务级继承、方法级覆盖与 @ofsl.requires 正交投影到 IR 与 IDL', () => {
  const source = `/**
 * @ofsl.file.module ofsl.fixture
 * @ofsl.file.idlModule fixture
 * @ofsl.file.version 2.0.0
 * @ofsl.permission_definition {"id":"fixture.read","kind":"assignable_action"}
 */
/**
 * @ofsl.target_support web=degraded web_reason="服务默认降级"
 */
export default abstract class Fixture {
  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner fixture.Value
   * @ofsl.public_subject value
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_value_get
   * @ofsl.public_method get
   * @ofsl.thread_safe true
   * @ofsl.requires fixture.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract inherited(): uint32;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner fixture.Value
   * @ofsl.public_subject value_pure
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_value_pure_execute
   * @ofsl.public_method compute
   * @ofsl.thread_safe true
   * @ofsl.target_support web=supported
   * @ofsl.requires fixture.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract overriddenSupported(): uint32;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner fixture.Value
   * @ofsl.public_subject value_native
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_value_native_open
   * @ofsl.public_method open
   * @ofsl.thread_safe true
   * @ofsl.target_support web=unsupported web_reason="浏览器禁止原生句柄"
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract overriddenUnsupported(): uint32;
}
`;
  const result = compileV2Dsl(source);
  assert.deepEqual(result.failures, []);
  const service = result.idl.services.Fixture;
  assert.deepEqual(service.attributes.targetSupport, { web: 'degraded', webReason: '服务默认降级' });
  assert.deepEqual(service.functions.inherited.attributes.targetSupport, { web: 'degraded', webReason: '服务默认降级' });
  assert.deepEqual(service.functions.inherited.attributes.requires, { all: ['fixture.read'] });
  assert.deepEqual(service.functions.overriddenSupported.attributes.targetSupport, { web: 'supported' });
  assert.deepEqual(service.functions.overriddenSupported.attributes.requires, { all: ['fixture.read'] });
  assert.deepEqual(service.functions.overriddenUnsupported.attributes.targetSupport, { web: 'unsupported', webReason: '浏览器禁止原生句柄' });
  assert.deepEqual(service.functions.overriddenUnsupported.attributes.requires, { all: [] });
});

test('VIR-024 校验 web 闭集、非 supported 必填与 1..256 UTF-8 字节 webReason（含 supported 违规/超长拦截）', () => {
  const exact256Ascii = 'a'.repeat(256);
  const exact256Utf8 = `${'中'.repeat(85)}a`; // 85*3 + 1 = 256 bytes
  assert.equal(Buffer.byteLength(exact256Utf8, 'utf8'), 256);

  for (const validReason of [exact256Ascii, exact256Utf8]) {
    const okResult = compileV2Dsl(makeFixtureDsl({
      classDoc: `/**\n * @ofsl.target_support web=unsupported web_reason="${validReason}"\n */`,
    }));
    assert.deepEqual(okResult.failures, []);
  }

  const invalidCases = [
    ['未知 web 值', '/**\n * @ofsl.target_support web=native_only\n */', '[VIR-024]'],
    ['degraded 缺 web_reason', '/**\n * @ofsl.target_support web=degraded\n */', '[VIR-024]'],
    ['gateway 缺 web_reason', '/**\n * @ofsl.target_support web=gateway\n */', '[VIR-024]'],
    ['unsupported 缺 web_reason', '/**\n * @ofsl.target_support web=unsupported\n */', '[VIR-024]'],
    ['unsupported 空 web_reason', '/**\n * @ofsl.target_support web=unsupported web_reason=""\n */', '[VIR-024]'],
    ['unsupported 纯空白 web_reason', '/**\n * @ofsl.target_support web=unsupported web_reason="   "\n */', '[VIR-024]'],
    ['unsupported 超过 256 UTF-8 字节（中文 86 字 = 258 B）', `/**\n * @ofsl.target_support web=unsupported web_reason="${'中'.repeat(86)}"\n */`, '[VIR-024]'],
    ['supported 携带空 web_reason 违规', '/**\n * @ofsl.target_support web=supported web_reason=""\n */', '[VIR-024]'],
    ['supported 携带超长 web_reason', `/**\n * @ofsl.target_support web=supported web_reason="${'a'.repeat(257)}"\n */`, '[VIR-024]'],
    ['完全缺失 @ofsl.target_support', '', '[VIR-024]'],
  ];

  for (const [label, classDoc, expectedPrefix] of invalidCases) {
    const res = compileV2Dsl(makeFixtureDsl({ classDoc }));
    assert.equal(
      res.failures.some((failure) => failure.startsWith(expectedPrefix)),
      true,
      `${label}: 预期触发 ${expectedPrefix}，实际 ${res.failures.join(' | ') || '[无]'}`,
    );
  }

  // 直接校验 IR 未知字段拒绝
  const base = compileV2Dsl(makeFixtureDsl()).ir;
  const unknownFieldIr = structuredClone(base);
  unknownFieldIr.services.Fixture.functions.getValue.attributes.targetSupport.extra = true;
  const irFailures = [];
  verifyIr(unknownFieldIr, { functions: [] }, irFailures, 'v2');
  assert.ok(irFailures.some((failure) => failure.startsWith('[VIR-024]')));
});

test('29 个生产 IDL 基线与 Foundation portable_api 符号继承对齐 Plan0050', () => {
  const foundationIdl = JSON.parse(readFileSync(new URL('../../ofsl/idl/foundation/foundation.json', import.meta.url), 'utf8'));
  assert.deepEqual(foundationIdl.services.Foundation.attributes.targetSupport, { web: 'supported' });

  const foundationMod = JSON.parse(readFileSync(new URL('../../ofsl/registry/modules.json', import.meta.url), 'utf8')).modules.foundation;
  const emitFailures = [];
  const context = buildEmitContext({
    idl: foundationIdl,
    requestedModuleName: 'foundation',
    sdkSurface: foundationMod.sdkSurface,
    sdkTargetIds: foundationMod.sdkTargets,
    coreBinding: foundationMod.coreBinding,
  }, emitFailures);
  assert.deepEqual(emitFailures, []);
  const mockBindings = [
    { id: 'ts', language: 'typescript', format: 'declarations', projection: 'sdk', modules: ['foundation'] },
  ];
  const foundationSymbols = buildFoundationSymbols(context, mockBindings, new Map(), new Map(), new Map(), {
    matchingBindings: (ctx, bindings) => bindings.filter((b) => b.modules.includes(ctx.moduleName)),
    headerHasCFunction: () => false,
    headerHasCppMember: () => false,
    isCppLanguage: () => false,
    requireScriptClassMember: () => {},
    buildReference: (binding, name) => ({ id: binding.id, name }),
    buildResultTypeSymbol: () => null,
    qualifyCppOwner: (owner) => owner.className,
  });
  const methodSymbols = foundationSymbols.filter((s) => s.kind === 'method');
  assert.equal(methodSymbols.length, 5);
  for (const sym of methodSymbols) {
    assert.deepEqual(sym.targetSupport, { web: 'supported' });
  }

  const executionIdl = JSON.parse(readFileSync(new URL('../../ofsl/idl/execution/execution.json', import.meta.url), 'utf8'));
  assert.equal(executionIdl.services.Execution.attributes.targetSupport.web, 'degraded');
  assert.deepEqual(executionIdl.services.Execution.functions.timerCreate.attributes.targetSupport, { web: 'supported' });
  assert.deepEqual(executionIdl.services.Execution.functions.channelCreate.attributes.targetSupport, { web: 'supported' });

  const databaseIdl = JSON.parse(readFileSync(new URL('../../ofsl/idl/database/database.json', import.meta.url), 'utf8'));
  assert.equal(databaseIdl.services.Database.functions.open.attributes.targetSupport.web, 'degraded');
  assert.match(databaseIdl.services.Database.functions.open.attributes.targetSupport.webReason, /SQLite OPFS/u);

  const httpIdl = JSON.parse(readFileSync(new URL('../../ofsl/idl/network_http/network_http.json', import.meta.url), 'utf8'));
  assert.equal(httpIdl.services.NetworkHttp.functions.execute.attributes.targetSupport.web, 'gateway');

  const serverIdl = JSON.parse(readFileSync(new URL('../../ofsl/idl/network_server/network_server.json', import.meta.url), 'utf8'));
  assert.equal(serverIdl.services.NetworkServer.functions.listen.attributes.targetSupport.web, 'gateway');

  for (const unit of ['network_tcp', 'network_udp', 'network_dns']) {
    const idl = JSON.parse(readFileSync(new URL(`../../ofsl/idl/${unit}/${unit}.json`, import.meta.url), 'utf8'));
    const svc = Object.values(idl.services)[0];
    assert.equal(svc.attributes.targetSupport.web, 'unsupported');
    for (const fn of Object.values(svc.functions)) {
      assert.equal(fn.attributes.targetSupport.web, 'unsupported');
    }
  }

  const platformIdl = JSON.parse(readFileSync(new URL('../../ofsl/idl/platform/platform.json', import.meta.url), 'utf8'));
  assert.equal(platformIdl.services.Platform.attributes.targetSupport.web, 'degraded');
  assert.equal(platformIdl.services.Platform.functions.appDirectoryResolve.attributes.targetSupport.web, 'unsupported');
});
