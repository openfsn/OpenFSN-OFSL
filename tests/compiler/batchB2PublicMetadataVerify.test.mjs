import { legacyV2Profile } from './permissionTestSupport.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import {
  isClosedPublicVerb,
  PUBLIC_OWNER_PATTERN_SOURCE,
} from '../../scripts/compiler/lib/v2-public-surface-registry.mjs';

const PUBLIC_RULE = 'VIR-023';

test('RFC-0024 管理面动词由唯一 V2 public surface registry 闭集承载', () => {
  for (const verb of ['configure', 'trans', 'derive', 'generate', 'crypt', 'mac']) {
    assert.equal(isClosedPublicVerb(verb), true, `${verb} 必须加入现有 closedVerbs`);
  }
});

test('B2 v2 JSDoc public metadata 机械进入 IR 与 IDL，v1 投影保持不变', () => {
  const v2 = compileFixture('v2');
  assert.deepEqual(v2.failures, []);
  const v2Function = v2.ir.services.Fixture.functions.convert;
  assert.deepEqual(publicFields(v2Function), {
    exposure: 'portable_api',
    publicOwner: 'FixtureValue',
    publicSubject: 'fixture_value',
    publicVerb: 'convert',
    cSymbol: 'ofsn_fixture_value_convert',
    publicMethod: 'convert',
  });
  assert.equal(v2Function.attributes.thread_safe, true);
  assert.deepEqual(v2Function.attributes.requires, ['fixture.convert']);
  assert.deepEqual(publicFields(v2.idl.services.Fixture.functions.convert), publicFields(v2Function));

  const v1 = compileFixture('v1');
  assert.deepEqual(v1.failures, []);
  assert.deepEqual(publicFields(v1.ir.services.Fixture.functions.convert), {});
  assert.equal(v1.ir.$schema, '../../../ofsl/schema/ir.v1.schema.json');
  assert.equal(v1.idl.$schema, '../../../ofsl/schema/idl.v1.schema.json');
});

test('B2 VerifyIRPass table-driven 闭合 v2 public metadata 与 requires', () => {
  const cases = [
    {
      name: '缺 publicOwner',
      metadata: { owner: null },
      expected: `[${PUBLIC_RULE}] services.Fixture.functions.convert.publicOwner must be a logical owner path`,
    },
    {
      name: '未知 publicVerb',
      metadata: { verb: 'unregistered', cSymbol: 'ofsn_fixture_value_unregistered' },
      expected: `[${PUBLIC_RULE}] services.Fixture.functions.convert.publicVerb unregistered is not in the closed registry`,
    },
    {
      name: 'C symbol 非机械投影',
      metadata: { cSymbol: 'ofsn_fixture_value_other' },
      expected: `[${PUBLIC_RULE}] services.Fixture.functions.convert.cSymbol must equal ofsn_fixture_value_convert`,
    },
    {
      name: '缺 thread_safe',
      metadata: { threadSafe: null },
      expected: `[${PUBLIC_RULE}] services.Fixture.functions.convert.attributes.thread_safe must exist for v2`,
    },
    {
      name: 'requires 未排序',
      metadata: { requires: ['fixture.write', 'fixture.read'] },
      expected: '[VIR-018] convert: attributes.requires must be sorted and unique',
    },
  ];

  for (const item of cases) {
    const result = compileFixture('v2', item.metadata);
    assert.equal(
      result.failures.some((failure) => failure === item.expected),
      true,
      `${item.name}: ${result.failures.join(' | ') || '[无]'}`,
    );
  }
});

test('B2 同一 Verify 运行上下文拒绝跨 unit 的 C symbol 碰撞', () => {
  const context = { cSymbols: new Map() };
  const first = compileFixture('v2', {
    module: 'alpha',
    className: 'Alpha',
    owner: 'SharedValue',
    subject: 'shared_value',
    verb: 'get',
    cSymbol: 'ofsn_shared_value_get',
    requires: [],
  }, context);
  const second = compileFixture('v2', {
    module: 'beta',
    className: 'Beta',
    owner: 'SharedValue',
    subject: 'shared_value',
    verb: 'get',
    cSymbol: 'ofsn_shared_value_get',
    requires: [],
  }, context);

  assert.deepEqual(first.failures, []);
  assert.equal(
    second.failures.includes('[VIR-023] services.Beta.functions.convert.cSymbol ofsn_shared_value_get duplicates alpha.Alpha.convert'),
    true,
    second.failures.join(' | ') || '[无]',
  );
});

test('B2 owner grammar 在 v2 schema 与 VerifyIRPass 间不得漂移', () => {
  for (const schemaPath of ['../../ofsl/schema/ir.v2.schema.json', '../../ofsl/schema/idl.v2.schema.json']) {
    const schema = JSON.parse(readFileSync(new URL(schemaPath, import.meta.url), 'utf8'));
    assert.equal(schema.$defs.function.properties.publicOwner.pattern, PUBLIC_OWNER_PATTERN_SOURCE, `${schemaPath} publicOwner pattern 漂移`);
  }
});

test('B2 v2 支持 dotted logical owner、SHA3 numeric suffix 与已登记的 subject-only one-shot', () => {
  for (const owner of [
    'crypto.hash.SHA256', 'crypto.hash.SHA_224', 'crypto.hash.SHA3_224', 'crypto.hash.SHA3_256', 'crypto.hash.SHA3_384', 'crypto.hash.SHA3_512',
    'filesystem_io.path.CopyRequest', 'filesystem_meta.directory.Entry', 'filesystem_meta.metadata.FileStat', 'filesystem_io.path.MoveOptions',
    'filesystem_io.path.MoveRequest', 'filesystem_io.file.OpenRequest', 'filesystem_io.file.ReadOptions', 'filesystem_io.file.ReadRequest',
    'filesystem_io.file.WriteRequest',
  ]) {
    const allowed = compileFixture('v2', {
      owner,
      subject: 'sha256',
      verb: '[]',
      cSymbol: 'ofsn_sha256',
      requires: [],
    });
    assert.deepEqual(allowed.failures, [], `${owner}: ${allowed.failures.join(' | ') || '[无]'}`);
  }

  for (const owner of [
    'crypto..hash.SHA3_224', 'crypto.hash.SHA3_224.', '.crypto.hash.SHA3_224', 'crypto.hash.sha3_224',
    'crypto.hash.SHA3__224', 'crypto.hash.SHA3_224_extra', 'crypto.hash.SHA3-224',
    'crypto.hash.SHA3_224.Value', 'crypto.Hash.Value', 'crypto.hash.SHA3.Value', 'crypto.hash.SHA3.Value.More',
  ]) {
    const invalidOwner = compileFixture('v2', { owner });
    assert.equal(
      invalidOwner.failures.includes('[VIR-023] services.Fixture.functions.convert.publicOwner must be a logical owner path'),
      true,
      `${owner}: ${invalidOwner.failures.join(' | ') || '[无]'}`,
    );
  }

  const invalidSubjectOnly = compileFixture('v2', {
    subject: 'fixture_value',
    verb: '[]',
    cSymbol: 'ofsn_fixture_value',
  });
  assert.equal(
    invalidSubjectOnly.failures.includes('[VIR-023] services.Fixture.functions.convert.publicVerb [] is only allowed for a registered one-shot subject'),
    true,
    invalidSubjectOnly.failures.join(' | ') || '[无]',
  );

  const wrongSubjectOnlySymbol = compileFixture('v2', {
    owner: 'crypto.hash.SHA256',
    subject: 'sha256',
    verb: '[]',
    cSymbol: 'ofsn_sha256_get',
  });
  assert.equal(
    wrongSubjectOnlySymbol.failures.includes('[VIR-023] services.Fixture.functions.convert.cSymbol must equal ofsn_sha256'),
    true,
    wrongSubjectOnlySymbol.failures.join(' | ') || '[无]',
  );

  const missingOwner = compileFixture('v2', {
    owner: null,
    subject: 'sha256',
    verb: '[]',
    cSymbol: 'ofsn_sha256',
  });
  assert.equal(
    missingOwner.failures.includes('[VIR-023] services.Fixture.functions.convert.publicOwner must be a logical owner path'),
    true,
    missingOwner.failures.join(' | ') || '[无]',
  );
});

test('B2 资源 result/dependency 继续通过同一 VerifyIRPass 校验', () => {
  const valid = compileResourceFixture('dependent');
  assert.deepEqual(valid.failures, []);
  assert.deepEqual(valid.idl.services.Fixture.functions.sessionView.resource_result, {
    relation: 'dependent', dependencies: ['source'],
  });

  const invalid = compileResourceFixture('missing');
  assert.equal(
    invalid.failures.includes('[VIR-022] services.Fixture.functions.sessionView.resource_result must exist for resource return Session'),
    true,
    invalid.failures.join(' | ') || '[无]',
  );
});

test('B2 out 参数规则不再对 atomic/synchronization 使用 module 名 bypass', () => {
  for (const module of ['crypto', 'atomic', 'synchronization', 'execution']) {
    const failures = [];
    verifyIr(outReturnIr(module), { functions: [] }, failures);
    assert.equal(
      failures.includes(`[VIR-004] services.${toServiceName(module)}.functions.read: functions with out parameters must return void`),
      true,
      `${module}: ${failures.join(' | ') || '[无]'}`,
    );
  }
});

function compileFixture(profile, overrides = {}, context) {
  if (profile === 'v2') profile = legacyV2Profile;
  const module = overrides.module ?? 'fixture';
  const sourcePath = `ofsl/dsl/modules/${module}/${module}.ofsl.ts`;
  const failures = [];
  const parsed = parseSource(fixtureSource(overrides), sourcePath, failures);
  const semantic = buildSemanticModel(parsed, failures);
  const resolved = resolveTypes(semantic, failures, profile);
  const ir = canonicalizeIr(emitIr(resolved, profile));
  verifyIr(ir, resolved, failures, profile, context);
  const idl = emitIdl(ir, failures, profile);
  return { failures, ir, idl };
}

function compileResourceFixture(resourceResult) {
  const failures = [];
  const sourcePath = 'ofsl/dsl/modules/fixture/fixture.ofsl.ts';
  const parsed = parseSource(resourceFixtureSource(resourceResult), sourcePath, failures);
  const semantic = buildSemanticModel(parsed, failures);
  const resolved = resolveTypes(semantic, failures, legacyV2Profile);
  const ir = canonicalizeIr(emitIr(resolved, legacyV2Profile));
  verifyIr(ir, resolved, failures, legacyV2Profile);
  const idl = emitIdl(ir, failures, legacyV2Profile);
  return { failures, ir, idl };
}

function fixtureSource(overrides) {
  const metadata = {
    module: 'fixture',
    className: 'Fixture',
    exposure: 'portable_api',
    owner: 'FixtureValue',
    subject: 'fixture_value',
    verb: 'convert',
    cSymbol: 'ofsn_fixture_value_convert',
    publicMethod: 'convert',
    threadSafe: true,
    requires: ['fixture.convert'],
    ...overrides,
  };
  return `/**
 * @ofsl.file.module ofsl.${metadata.module}
 * @ofsl.file.idlModule ${metadata.module}
 * @ofsl.file.version 2.0.0
 */
export default abstract class ${metadata.className} {
${metadataLines(metadata)}
  abstract convert(input: uint64): uint64;
}
`;
}

function resourceFixtureSource(resourceResult) {
  return `/**
 * @ofsl.file.module ofsl.fixture
 * @ofsl.file.idlModule fixture
 * @ofsl.file.version 2.0.0
 */
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=sessionCreate destroy=sessionDestroy
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner fixture.Session
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Session {}
export default abstract class Fixture {
${metadataLines({ owner: 'Session', subject: 'session', verb: 'create', cSymbol: 'ofsn_session_create', publicMethod: 'create', requires: [], resourceResult: 'independent' })}
  abstract sessionCreate(): Session;
${metadataLines({ owner: 'Session', subject: 'session', verb: 'destroy', cSymbol: 'ofsn_session_destroy', requires: [] })}
  abstract sessionDestroy(session: Session): void;
${metadataLines({ owner: 'Session', subject: 'session', verb: 'get', cSymbol: 'ofsn_session_get', publicMethod: 'get', requires: [], resourceResult: resourceResult === 'dependent' ? 'dependent source' : null })}
  abstract sessionView(source: Session): Session;
}
`;
}

function metadataLines(metadata) {
  const lines = [
    '  /**',
    `   * @ofsl.action ${metadata.action ?? 'move'}`,
    `   * @ofsl.exposure ${metadata.exposure ?? 'portable_api'}`,
    ...(metadata.owner === null ? [] : [`   * @ofsl.public_owner ${metadata.owner ?? 'FixtureValue'}`]),
    ...(metadata.subject === null ? [] : [`   * @ofsl.public_subject ${metadata.subject ?? 'fixture_value'}`]),
    ...(metadata.verb === null ? [] : [`   * @ofsl.public_verb ${metadata.verb ?? 'convert'}`]),
    ...(metadata.cSymbol === null ? [] : [`   * @ofsl.c_symbol ${metadata.cSymbol ?? 'ofsn_fixture_value_convert'}`]),
    ...(metadata.publicMethod === null ? [] : [`   * @ofsl.public_method ${metadata.publicMethod ?? (metadata.verb === 'destroy' ? 'dispose' : 'convert')}`]),
    ...(metadata.threadSafe === null ? [] : [`   * @ofsl.thread_safe ${metadata.threadSafe ?? true}`]),
    ...(metadata.requires?.length ? [`   * @ofsl.requires ${metadata.requires.join(',')}`] : []),
    ...(metadata.resourceResult ? [`   * @ofsl.resource_result ${metadata.resourceResult}`] : []),
    '   */',
  ];
  return lines.join('\n');
}

function publicFields(fn) {
  return Object.fromEntries(
    ['exposure', 'publicOwner', 'publicSubject', 'publicVerb', 'cSymbol', 'publicMethod']
      .filter((key) => Object.hasOwn(fn, key))
      .map((key) => [key, fn[key]]),
  );
}

function outReturnIr(module) {
  const serviceName = toServiceName(module);
  return {
    irVersion: '1.0', module, namespace: `ofsl.${module}`, since: '1.0.0',
    types: {}, errors: { values: [] },
    services: {
      [serviceName]: {
        lifecycle: { create: true, destroy: true },
        functions: {
          read: {
            params: [{ name: 'value', direction: 'out', type: { type: 'uint64' } }],
            returns: { type: 'uint64' }, errors: [], attributes: { async: false, requires: [] },
          },
        },
      },
    },
    encoding: { composite: 'utf8_json' }, _canonicalized: true,
  };
}

function toServiceName(module) {
  return module[0].toUpperCase() + module.slice(1);
}
