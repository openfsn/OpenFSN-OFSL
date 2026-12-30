// VerifyIR 可执行约束用例：聚焦 0005 计划中可在当前 IR 形态直接证明的 fail-fast 场景。
// 每个 case 限定一条 VIR 与红绿预期，供 `check:verify-ir-rules` 与 `checkVerifyIrExecution` 共用。
import { toRepoPath } from '../../../scripts/lib/ofsl-contract-utils.mjs';

const BASE_IR = {
  $schema: '../../../ofsl/schema/ir.v1.schema.json',
  irVersion: '1.0',
  module: 'crypto',
  namespace: 'ofsl.crypto',
  since: '1.0.0',
  types: {},
  errors: { values: [] },
  services: {
    Crypto: {
      lifecycle: {
        create: true,
        destroy: true,
      },
      functions: {
        hash: {
          params: [],
          returns: {
            type: 'bytes',
          },
          errors: [],
          attributes: {
            async: false,
            requires: ['crypto.hash'],
          },
        },
      },
    },
  },
  encoding: {
    composite: 'utf8_json',
  },
  _canonicalized: true,
};

const BASE_IDL = {
  $schema: '../../../ofsl/schema/idl.v1.schema.json',
  idlVersion: '1.0.0',
  module: 'crypto',
  namespace: 'ofsl.crypto',
  since: '1.0.0',
  encoding: {
    composite: 'utf8_json',
  },
  types: {},
  errors: { values: [] },
  services: {
    Crypto: {
      lifecycle: {
        create: true,
        destroy: true,
      },
      functions: {
        hash: {
          params: [],
          returns: {
            type: 'bytes',
          },
          errors: [],
          attributes: {
            async: false,
            requires: ['crypto.hash'],
          },
        },
      },
    },
  },
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function irTemplate(overrides) {
  const ir = clone(BASE_IR);
  return {
    ...ir,
    ...overrides,
  };
}

function buildServiceRequiresCase(requires, serviceKey = 'Crypto') {
  const ir = irTemplate({});
  ir.services = {
    [serviceKey]: clone(ir.services.Crypto),
  };
  ir.services[serviceKey].functions.hash.attributes.requires = requires;
  return ir;
}

function buildFunctionTypeCase({ params = [], returns = { type: 'void' }, types = {}, functions = {} }) {
  const ir = irTemplate({});
  ir.types = types;
  ir.services.Crypto.functions.hash.params = params;
  ir.services.Crypto.functions.hash.returns = returns;
  Object.assign(ir.services.Crypto.functions, functions);
  return ir;
}

function buildResourceLifecycleCase({
  createParams = [],
  createReturns = { type: 'Session' },
  destroyParams = [{ name: 'handle', type: { type: 'Session' } }],
  destroyReturns = { type: 'void' },
  types = {},
  functions = {},
}) {
  const ir = irTemplate({});
  ir.types = {
    Session: { kind: 'resource', lifecycle: { create: 'createSession', destroy: 'destroySession' } },
    ...types,
  };
  ir.services.Crypto.functions = {
    createSession: lifecycleFunction(createParams, createReturns),
    destroySession: lifecycleFunction(destroyParams, destroyReturns),
    ...functions,
  };
  return ir;
}

function buildNoncanonicalResourceLifecycleCase(serviceOrder) {
  const ir = buildResourceLifecycleCase({});
  const canonicalService = clone(ir.services.Crypto);
  const noncanonicalService = clone(canonicalService);
  noncanonicalService.functions.createSession.returns = { type: 'bytes' };
  delete noncanonicalService.functions.createSession.resource_result;
  noncanonicalService.functions.destroySession.returns = { type: 'uint32' };
  if (serviceOrder === 'noncanonical-only') {
    ir.services = { Shadow: canonicalService };
    return ir;
  }
  ir.services = serviceOrder === 'canonical-first'
    ? { Crypto: canonicalService, Shadow: noncanonicalService }
    : { Shadow: noncanonicalService, Crypto: canonicalService };
  return ir;
}

function lifecycleFunction(params, returns) {
  return {
    params, returns, errors: [], attributes: { async: false, requires: [] },
    ...(/^[A-Z]/.test(returns.type ?? '') ? { resource_result: { relation: 'independent', dependencies: [] } } : {}),
  };
}

function resourceType(typeName) {
  return {
    kind: 'resource',
    lifecycle: { create: `create${typeName}`, destroy: `destroy${typeName}` },
  };
}

function resourceLifecycleFunctions(typeName) {
  return {
    [`create${typeName}`]: lifecycleFunction([], { type: typeName }),
    [`destroy${typeName}`]: lifecycleFunction([{ name: 'handle', type: { type: typeName } }], { type: 'void' }),
  };
}

function makeIdlBase() {
  return clone(BASE_IDL);
}

function buildV2PublicMetadataCase({
  owner = 'crypto.hash.SHA256',
  subject = 'sha256',
  verb = '[]',
  cSymbol = 'ofsn_sha256',
  publicMethod = 'hash',
} = {}) {
  const ir = irTemplate({
    $schema: '../../../ofsl/schema/ir.v2.1.schema.json',
    irVersion: '2.1',
    permissionDefinitions: [{ id: 'crypto.hash', kind: 'assignable_action' }],
  });
  ir.services.Crypto.attributes = { targetSupport: { web: 'supported' } };
  const fn = ir.services.Crypto.functions.hash;
  Object.assign(fn, {
    action: 'move',
    exposure: 'portable_api',
    publicOwner: owner,
    publicSubject: subject,
    publicVerb: verb,
    cSymbol,
    publicMethod,
  });
  fn.attributes.thread_safe = true;
  fn.attributes.requires = { all: ['crypto.hash'] };
  fn.attributes.authorizationRoute = 'legacy_literal';
  fn.attributes.targetSupport = { web: 'supported' };
  return ir;
}

function makeDslSource({
  module = 'crypto',
  namespace = 'ofsl.crypto',
  methodName = 'hash',
  requires = ['crypto.hash'],
  throws = '',
  errorDefs = ['HASH_OK 1'],
  ownership = [],
  holds = [],
}) {
  const requiresLine = requires.length > 0 ? ` * @ofsl.requires ${requires.join(',')}\n` : '';
  const throwsLine = throws ? ` * @ofsl.throws ${throws}\n` : '';
  const ownershipLine = ownership.length > 0 ? ` * @ofsl.ownership ${ownership.join(',')}\n` : '';
  const holdsLine = holds.length > 0 ? ` * @ofsl.holds ${holds.join(',')}\n` : '';
  const errorDefsText = errorDefs.length > 0
    ? errorDefs.map((item) => ` * @ofsl.error ${item}\n`).join('')
    : '';

  return `/**
 * @ofsl.file.module ${namespace}
 * @ofsl.file.idlModule ${module}
 * @ofsl.file.version 1.0.0
 */
export default abstract class ${module.charAt(0).toUpperCase() + module.slice(1)} {
  /**
${errorDefsText}${requiresLine}${throwsLine}${ownershipLine}${holdsLine}   * @ofsl.file.desc ${methodName}
   */
  abstract ${methodName}(payload: Uint8Array): Uint8Array;
}
`;
}

function makeV2DslSource(owner = 'crypto.hash.SHA256', classTargetSupport = '@ofsl.target_support web=supported', methodTargetSupport = '') {
  return `/**
 * @ofsl.file.module ofsl.crypto
 * @ofsl.file.idlModule crypto
 * @ofsl.file.version 2.0.0
 * @ofsl.permission_definition {"id":"crypto.hash","kind":"assignable_action"}
 */
${classTargetSupport ? `/**\n * ${classTargetSupport}\n */\n` : ''}export default abstract class Crypto {
  /**
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ${owner}
   * @ofsl.public_subject sha256
   * @ofsl.public_verb []
   * @ofsl.c_symbol ofsn_sha256
   * @ofsl.public_method hash
   * @ofsl.thread_safe true
   * @ofsl.requires crypto.hash
   * @ofsl.authorization_route legacy_literal${methodTargetSupport ? `\n   * ${methodTargetSupport}` : ''}
   */
  abstract hash(input: Uint8Array): Uint8Array;
}
`;
}

export const VERIFY_IR_RULE_FIXTURES = [
  {
    ruleId: 'VIR-001',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-001 通过：IR 根字段完整',
        expectPass: true,
        ir: irTemplate({}),
        functions: [{ name: 'hash', attributes: { requires: ['crypto.hash'] } }],
      },
      {
        name: 'VIR-001 失败：缺失 irVersion',
        expectPass: false,
        ir: (() => {
          const ir = irTemplate({});
          delete ir.irVersion;
          return ir;
        })(),
        functions: [{ name: 'hash', attributes: { requires: ['crypto.hash'] } }],
        expectedExactFailures: ["IR $: missing required property irVersion"],
      },
    ],
  },
  {
    ruleId: 'VIR-002',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-002 通过：服务键为 Crypto',
        expectPass: true,
        ir: irTemplate({}),
        functions: [{ name: 'hash', attributes: { requires: ['crypto.hash'] } }],
      },
      {
        name: 'VIR-002 失败：服务键缺失',
        expectPass: false,
        ir: {
          ...irTemplate({}),
          services: {},
        },
        functions: [{ name: 'hash', attributes: { requires: ['crypto.hash'] } }],
        expectedExactFailures: ["IR services must contain exactly one service","IR service key must be Crypto","IR $.services: object properties count must be >= 1"],
      },
      {
        name: 'VIR-002 失败：服务键大小写不匹配',
        expectPass: false,
        ir: buildServiceRequiresCase(['crypto.hash'], 'crypto'),
        functions: [{ name: 'hash', attributes: { requires: ['crypto.hash'] } }],
        expectedExactFailures: ["IR service key must be Crypto"],
      },
    ],
  },
  {
    ruleId: 'VIR-003',
    mode: 'dsl',
    sourcePath: toRepoPath('ofsl/dsl/modules/crypto/crypto.ofsl.ts'),
    cases: [
      {
        name: 'VIR-003 通过：namespace 与 module 路径一致',
        expectPass: true,
        source: makeDslSource({ namespace: 'ofsl.crypto' }),
      },
      {
        name: 'VIR-003 失败：namespace 第二段与 module 不一致',
        expectPass: false,
        source: makeDslSource({ namespace: 'ofsl.storage' }),
        expectedExactFailures: ['ofsl/dsl/modules/crypto/crypto.ofsl.ts: @ofsl.file.module must equal ofsl.crypto'],
      },
    ],
  },
  {
    ruleId: 'VIR-013',
    mode: 'dsl',
    sourcePath: toRepoPath('ofsl/dsl/modules/crypto/crypto.ofsl.ts'),
    cases: [
      {
        name: 'VIR-013 通过：throws 引用本地错误名',
        expectPass: true,
        source: makeDslSource({
          throws: 'HASH_OK',
          errorDefs: ['HASH_OK 1'],
        }),
      },
      {
        name: 'VIR-013 失败：throws 引用未声明错误',
        expectPass: false,
        source: makeDslSource({
          throws: 'UNKNOWN_ERR',
          errorDefs: ['HASH_OK 1'],
        }),
        expectedExactFailures: ["ofsl/dsl/modules/crypto/crypto.ofsl.ts: hash references unknown @ofsl.throws UNKNOWN_ERR"],
      },
    ],
  },
  {
    ruleId: 'VIR-004',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-004 通过：原语与本地 named type 都在闭集内',
        expectPass: true,
        ir: buildFunctionTypeCase({
          returns: { type: 'Digest' },
          types: {
            Digest: {
              kind: 'struct',
              fields: [
                {
                  name: 'hex',
                  type: { type: 'string' },
                },
              ],
            },
          },
        }),
      },
      {
        name: 'VIR-004 失败：函数引用未声明 named type',
        expectPass: false,
        ir: buildFunctionTypeCase({
          params: [
            {
              name: 'payload',
              type: { type: 'Promise' },
            },
          ],
          returns: { type: 'void' },
        }),
        expectedExactFailures: ["[VIR-004] services.Crypto.functions.hash.params[0].type.type references unknown type Promise"],
      },
    ],
  },
  {
    ruleId: 'VIR-005',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-005 通过：map.key 严格为 string',
        expectPass: true,
        ir: buildFunctionTypeCase({
          params: [
            {
              name: 'labels',
              type: {
                type: 'map',
                key: { type: 'string' },
                value: { type: 'bytes' },
              },
            },
          ],
        }),
      },
      {
        name: 'VIR-005 失败：map.key 不是 string',
        expectPass: false,
        ir: buildFunctionTypeCase({
          params: [
            {
              name: 'labels',
              type: {
                type: 'map',
                key: { type: 'int32' },
                value: { type: 'bytes' },
              },
            },
          ],
        }),
        expectedExactFailures: ["[VIR-005] services.Crypto.functions.hash.params[0].type.key must be exactly { type: \"string\" }","IR $.services.Crypto.functions.hash.params[0].type: expected exactly one schema branch to match, got 0"],
      },
    ],
  },
  {
    ruleId: 'VIR-006',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-006 通过：top-level resource param 允许',
        expectPass: true,
        ir: buildFunctionTypeCase({
          params: [
            {
              name: 'handle',
              type: { type: 'FileHandle' },
            },
          ],
          types: {
            FileHandle: resourceType('FileHandle'),
          },
          functions: resourceLifecycleFunctions('FileHandle'),
        }),
      },
      {
        name: 'VIR-006 失败：struct field 内引用 resource',
        expectPass: false,
        ir: buildFunctionTypeCase({
          returns: { type: 'SessionInfo' },
          types: {
            FileHandle: resourceType('FileHandle'),
            SessionInfo: {
              kind: 'struct',
              fields: [
                {
                  name: 'handle',
                  type: { type: 'FileHandle' },
                },
              ],
            },
          },
          functions: resourceLifecycleFunctions('FileHandle'),
        }),
        expectedExactFailures: ["[VIR-006] types.SessionInfo.fields[0].type.type cannot place resource FileHandle inside composite or struct field"],
      },
    ],
  },
  {
    ruleId: 'VIR-007',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-007 通过：resource 引用不携带 ownership',
        expectPass: true,
        ir: buildFunctionTypeCase({
          params: [
            {
              name: 'handle',
              type: { type: 'FileHandle' },
            },
          ],
          types: {
            FileHandle: resourceType('FileHandle'),
          },
          functions: resourceLifecycleFunctions('FileHandle'),
        }),
      },
      {
        name: 'VIR-007 失败：resource 引用携带 ownership',
        expectPass: false,
        ir: buildFunctionTypeCase({
          params: [
            {
              name: 'handle',
              type: { type: 'FileHandle', ownership: 'borrow' },
            },
          ],
          types: {
            FileHandle: resourceType('FileHandle'),
          },
          functions: resourceLifecycleFunctions('FileHandle'),
        }),
        expectedExactFailures: ["[VIR-007] services.Crypto.functions.hash.params[0].type.type resource FileHandle must not carry ownership"],
      },
    ],
  },
  {
    ruleId: 'VIR-009',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-009 通过：resource create 允许零参数，destroy 接收对应 handle',
        expectPass: true,
        ir: buildResourceLifecycleCase({ createParams: [] }),
      },
      {
        name: 'VIR-009 通过：resource create 允许多个普通入参',
        expectPass: true,
        ir: buildResourceLifecycleCase({
          createParams: [
            { name: 'name', type: { type: 'string' } },
            { name: 'payload', type: { type: 'bytes' } },
            { name: 'limit', type: { type: 'uint32' } },
          ],
        }),
      },
      {
        name: 'VIR-009 失败：create 仅允许普通输入，即使 VIR-004 同时拒绝 out',
        expectPass: false,
        expectedExactFailures: ["[VIR-009] types.Session.lifecycle.create must accept only ordinary input parameters","[VIR-004] services.Crypto.functions.createSession: functions with out parameters must return void"],
        ir: buildResourceLifecycleCase({
          createParams: [{ name: 'limit', direction: 'out', type: { type: 'uint32' } }],
        }),
      },
      {
        name: 'VIR-009 失败：create 必须直接返回对应 resource',
        expectPass: false,
        expectedExactFailures: ["[VIR-009] types.Session.lifecycle.create must directly return resource Session"],
        ir: buildResourceLifecycleCase({ createReturns: { type: 'bytes' } }),
      },
      {
        name: 'VIR-009 失败：create 不得返回 optional resource',
        expectPass: false,
        expectedExactFailures: ["[VIR-009] types.Session.lifecycle.create must directly return resource Session","[VIR-022] services.Crypto.functions.createSession.resource_result must exist for resource return Session"],
        ir: buildResourceLifecycleCase({ createReturns: { type: 'optional', item: { type: 'Session' } } }),
      },
      {
        name: 'VIR-009 失败：destroy 必须接收 handle',
        expectPass: false,
        expectedExactFailures: ["[VIR-009] types.Session.lifecycle.destroy must accept exactly one Session handle"],
        ir: buildResourceLifecycleCase({ destroyParams: [] }),
      },
      {
        name: 'VIR-009 失败：destroy handle 必须对应 resource',
        expectPass: false,
        expectedExactFailures: ["[VIR-009] types.Session.lifecycle.destroy must accept exactly one Session handle"],
        ir: buildResourceLifecycleCase({
          destroyParams: [{ name: 'handle', type: { type: 'Other' } }],
          types: {
            Other: { kind: 'resource', lifecycle: { create: 'createOther', destroy: 'destroyOther' } },
          },
          functions: {
            createOther: lifecycleFunction([], { type: 'Other' }),
            destroyOther: lifecycleFunction([{ name: 'handle', type: { type: 'Other' } }], { type: 'void' }),
          },
        }),
      },
      {
        name: 'VIR-009 失败：destroy 不得携带额外参数',
        expectPass: false,
        expectedExactFailures: ["[VIR-009] types.Session.lifecycle.destroy must accept exactly one Session handle"],
        ir: buildResourceLifecycleCase({
          destroyParams: [
            { name: 'handle', type: { type: 'Session' } },
            { name: 'limit', type: { type: 'uint32' } },
          ],
        }),
      },
      {
        name: 'VIR-009 失败：destroy 必须返回 void',
        expectPass: false,
        expectedExactFailures: ["[VIR-009] types.Session.lifecycle.destroy must return void"],
        ir: buildResourceLifecycleCase({ destroyReturns: { type: 'uint32' } }),
      },
      {
        name: 'VIR-009 失败：多 service 的规范 service 前置条件不依赖键序（canonical-first）',
        expectPass: false,
        expectedExactFailures: ["IR services must contain exactly one service","[VIR-009] resource lifecycle requires exactly one canonical service before resolving lifecycle functions","IR $.services: object properties count must be <= 1"],
        ir: buildNoncanonicalResourceLifecycleCase('canonical-first'),
      },
      {
        name: 'VIR-009 失败：多 service 的规范 service 前置条件不依赖键序（canonical-last）',
        expectPass: false,
        expectedExactFailures: ["IR services must contain exactly one service","[VIR-009] resource lifecycle requires exactly one canonical service before resolving lifecycle functions","IR $.services: object properties count must be <= 1"],
        ir: buildNoncanonicalResourceLifecycleCase('canonical-last'),
      },
      {
        name: 'VIR-009 失败：唯一但非规范 service 不解析 lifecycle target',
        expectPass: false,
        expectedExactFailures: ["IR service key must be Crypto","[VIR-009] resource lifecycle requires exactly one canonical service before resolving lifecycle functions"],
        ir: buildNoncanonicalResourceLifecycleCase('noncanonical-only'),
      },
      {
        name: 'VIR-009 通过：resource lifecycle 分别指向匹配形状的本 service 函数',
        expectPass: true,
        ir: buildResourceLifecycleCase({
          createParams: [{ name: 'limit', type: { type: 'uint32' } }],
        }),
      },
      {
        name: 'VIR-009 失败：resource lifecycle 指向不存在函数',
        expectPass: false,
        ir: buildFunctionTypeCase({
          params: [
            {
              name: 'handle',
              type: { type: 'FileHandle' },
            },
          ],
          types: {
            FileHandle: {
              kind: 'resource',
              lifecycle: {
                create: 'open',
                destroy: 'close',
              },
            },
          },
        }),
        expectedExactFailures: ["[VIR-009] types.FileHandle.lifecycle.create must reference a local service function","[VIR-009] types.FileHandle.lifecycle.destroy must reference a local service function"],
      },
    ],
  },
  {
    ruleId: 'VIR-008',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-008 通过：resource 引用留在本地 types',
        expectPass: true,
        ir: buildFunctionTypeCase({
          params: [
            {
              name: 'handle',
              type: { type: 'SessionHandle' },
            },
          ],
          types: {
            SessionHandle: resourceType('SessionHandle'),
          },
          functions: resourceLifecycleFunctions('SessionHandle'),
        }),
      },
      {
        name: 'VIR-008 失败：resource 引用使用跨模块限定名',
        expectPass: false,
        ir: buildFunctionTypeCase({
          params: [
            {
              name: 'handle',
              type: { type: 'storage.FileHandle' },
            },
          ],
        }),
        expectedExactFailures: ["[VIR-008] services.Crypto.functions.hash.params[0].type.type resource references must stay in local module types: storage.FileHandle","IR $.services.Crypto.functions.hash.params[0].type: expected exactly one schema branch to match, got 0"],
      },
    ],
  },
  {
    ruleId: 'VIR-010',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-010 通过：struct optional 字段只保留 name/type',
        expectPass: true,
        ir: buildFunctionTypeCase({
          returns: { type: 'DigestMeta' },
          types: {
            DigestMeta: {
              kind: 'struct',
              fields: [
                {
                  name: 'label',
                  type: {
                    type: 'optional',
                    item: { type: 'string' },
                  },
                },
              ],
            },
          },
        }),
      },
      {
        name: 'VIR-010 失败：struct optional 字段不得用 required=false 表达可省略 key',
        expectPass: false,
        ir: buildFunctionTypeCase({
          returns: { type: 'DigestMeta' },
          types: {
            DigestMeta: {
              kind: 'struct',
              fields: [
                {
                  name: 'label',
                  required: false,
                  type: {
                    type: 'optional',
                    item: { type: 'string' },
                  },
                },
              ],
            },
          },
        }),
        expectedExactFailures: ["[VIR-010] types.DigestMeta.fields[0] optional field must preserve key; required is not allowed to model missing-key semantics","IR $.types.DigestMeta: expected exactly one schema branch to match, got 0"],
      },
    ],
  },
  {
    ruleId: 'VIR-015',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-015 通过：requires 可显式为空数组',
        expectPass: true,
        ir: buildServiceRequiresCase([]),
      },
      {
        name: 'VIR-015 失败：缺失 requires 字段',
        expectPass: false,
        ir: (() => {
          const ir = buildServiceRequiresCase(['crypto.hash']);
          delete ir.services.Crypto.functions.hash.attributes.requires;
          return ir;
        })(),
        expectedExactFailures: ["[VIR-015] services.Crypto.functions.hash.attributes.requires must exist","IR $.services.Crypto.functions.hash.attributes: missing required property requires"],
      },
    ],
  },
  {
    ruleId: 'VIR-012',
    mode: 'dsl',
    sourcePath: toRepoPath('ofsl/dsl/modules/crypto/crypto.ofsl.ts'),
    cases: [
      {
        name: 'VIR-012 通过：transfer 参数显式声明 holds',
        expectPass: true,
        source: makeDslSource({
          methodName: 'store',
          requires: ['crypto.store'],
          errorDefs: ['STORE_OK 1'],
          ownership: ['payload=transfer'],
          holds: ['payload'],
        }),
      },
      {
        name: 'VIR-012 失败：transfer 参数缺少 holds',
        expectPass: false,
        source: makeDslSource({
          methodName: 'store',
          requires: ['crypto.store'],
          errorDefs: ['STORE_OK 1'],
          ownership: ['payload=transfer'],
        }),
        expectedExactFailures: ["[VIR-012] services.Crypto.functions.store.params[0].type ownership transfer requires @ofsl.holds payload"],
      },
    ],
  },
  {
    ruleId: 'VIR-014',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-014 通过：函数 errors 只列本地错误名',
        expectPass: true,
        ir: (() => {
          const ir = buildFunctionTypeCase({});
          ir.errors.values = [{ name: 'HASH_FAILED', value: 1 }];
          ir.services.Crypto.functions.hash.errors = ['HASH_FAILED'];
          return ir;
        })(),
      },
      {
        name: 'VIR-014 失败：函数 errors 直接列全局错误名',
        expectPass: false,
        ir: (() => {
          const ir = buildFunctionTypeCase({});
          ir.services.Crypto.functions.hash.errors = ['OFSN_ERR_INVALID_ARG'];
          return ir;
        })(),
        expectedExactFailures: ["[VIR-014] services.Crypto.functions.hash.errors must not list global error OFSN_ERR_INVALID_ARG"],
      },
    ],
  },
  {
    ruleId: 'VIR-018',
    mode: 'dsl',
    sourcePath: toRepoPath('ofsl/dsl/modules/crypto/crypto.ofsl.ts'),
    cases: [
      {
        name: 'VIR-018 通过：requires 为 module 前缀且有序去重',
        expectPass: true,
        source: makeDslSource({
          requires: ['crypto.encrypt', 'crypto.hash'],
          errorDefs: ['HASH_OK 1'],
          throws: 'HASH_OK',
        }),
      },
      {
        name: 'VIR-018 失败：requires 未按 module 前缀限制',
        expectPass: false,
        source: makeDslSource({
          requires: ['storage.encrypt'],
          errorDefs: ['HASH_OK 1'],
          throws: 'HASH_OK',
        }),
        expectedExactFailures: ["ofsl/dsl/modules/crypto/crypto.ofsl.ts: hash @ofsl.requires entries must use crypto.*"],
      },
      {
        name: 'VIR-018 失败：requires 排序不符合',
        expectPass: false,
        source: makeDslSource({
          requires: ['crypto.hash', 'crypto.encrypt'],
          errorDefs: ['HASH_OK 1'],
          throws: 'HASH_OK',
        }),
        expectedExactFailures: ["[VIR-018] hash: attributes.requires must be sorted and unique"],
      },
    ],
  },
  {
    ruleId: 'VIR-017',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-017 通过：top-level bytes/string ownership 合法',
        expectPass: true,
        ir: buildFunctionTypeCase({
          params: [
            {
              name: 'payload',
              type: { type: 'bytes', ownership: 'borrow' },
            },
          ],
          returns: { type: 'string', ownership: 'caller' },
        }),
      },
      {
        name: 'VIR-017 失败：ownership 出现在复合类型内部',
        expectPass: false,
        ir: buildFunctionTypeCase({
          params: [
            {
              name: 'payloads',
              type: {
                type: 'array',
                items: { type: 'bytes', ownership: 'borrow' },
              },
            },
          ],
        }),
        expectedExactFailures: ["[VIR-017] services.Crypto.functions.hash.params[0].type.items.ownership is only allowed on top-level string/bytes params or returns"],
      },
    ],
  },
  {
    ruleId: 'VIR-011',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-011 通过：returns ownership caller 合法',
        expectPass: true,
        ir: buildFunctionTypeCase({
          returns: { type: 'bytes', ownership: 'caller' },
        }),
      },
      {
        name: 'VIR-011 失败：returns ownership borrow 非法',
        expectPass: false,
        ir: buildFunctionTypeCase({
          returns: { type: 'bytes', ownership: 'borrow' },
        }),
        expectedExactFailures: ["[VIR-011] services.Crypto.functions.hash.returns.ownership borrow is not allowed on returns"],
      },
    ],
  },
  {
    ruleId: 'VIR-019',
    mode: 'idl',
    cases: [
      {
        name: 'VIR-019 通过：IDL 中无 Class B 字段',
        expectPass: true,
        ir: (() => {
          const ir = irTemplate({});
          return ir;
        })(),
        functions: [{ name: 'hash', attributes: { requires: ['crypto.hash'] } }],
      },
      {
        name: 'VIR-019 失败：IDL 前置过滤后仍不允许泄漏前缀字段',
        expectPass: false,
        ir: irTemplate({}),
        idl: (() => {
          const idl = makeIdlBase();
          delete idl.since;
          idl.services.Crypto.functions.hash.attributes._private = true;
          return idl;
        })(),
        expectedExactFailures: ["fixture.idl.json: $.services.Crypto.functions.hash.attributes: additional property _private is not allowed","$.services.Crypto.functions.hash.attributes: IDL contains forbidden Class B key _private"],
      },
    ],
  },
  {
    ruleId: 'VIR-016',
    mode: 'idl',
    cases: [
      {
        name: 'VIR-016 通过：发射 IDL 时移除 IR Class B 字段',
        expectPass: true,
        ir: irTemplate({}),
      },
      {
        name: 'VIR-016 失败：IDL 属性不得包含 encoding',
        expectPass: false,
        ir: irTemplate({}),
        idl: (() => {
          const idl = makeIdlBase();
          delete idl.since;
          idl.services.Crypto.functions.hash.attributes.encoding = 'utf8_json';
          return idl;
        })(),
        expectedExactFailures: ['fixture.idl.json: $.services.Crypto.functions.hash.attributes: additional property encoding is not allowed'],
      },
      {
        name: 'VIR-016 失败：IDL 属性不得包含 sync',
        expectPass: false,
        ir: irTemplate({}),
        idl: (() => {
          const idl = makeIdlBase();
          delete idl.since;
          idl.services.Crypto.functions.hash.attributes.sync = false;
          return idl;
        })(),
        expectedExactFailures: ['fixture.idl.json: $.services.Crypto.functions.hash.attributes: additional property sync is not allowed'],
      },
      {
        name: 'VIR-016 失败：IDL 不得泄漏 Class B 字段',
        expectPass: false,
        ir: irTemplate({}),
        idl: (() => {
          const idl = makeIdlBase();
          delete idl.since;
          idl.services.Crypto.functions.hash.attributes._private = true;
          return idl;
        })(),
        expectedExactFailures: ['fixture.idl.json: $.services.Crypto.functions.hash.attributes: additional property _private is not allowed', '$.services.Crypto.functions.hash.attributes: IDL contains forbidden Class B key _private'],
      },
    ],
  },
  {
    ruleId: 'VIR-020',
    mode: 'canonical-json',
    cases: [
      {
        name: 'VIR-020 通过：不同插入顺序输出相同的递归排序 JSON',
        expectPass: true,
        inputs: [
          { z: [{ b: 2, a: 1 }], a: { z: 3, y: 2 } },
          { a: { y: 2, z: 3 }, z: [{ a: 1, b: 2 }] },
        ],
        expectedCanonicalJson: '{"a":{"y":2,"z":3},"z":[{"a":1,"b":2}]}',
      },
      {
        name: 'VIR-020 失败：逆序键不能作为 canonical JSON 结果',
        expectPass: false,
        inputs: [{ b: 1, a: 2 }],
        expectedCanonicalJson: '{"b":1,"a":2}',
        expectedExactFailures: ['canonical JSON 第 1 个输入结果不符：预期 {"b":1,"a":2}，实际 {"a":2,"b":1}'],
      },
    ],
  },
  {
    ruleId: 'VIR-021',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-021 通过：thread_safe 纯值函数保持允许',
        expectPass: true,
        ir: (() => {
          const ir = irTemplate({});
          ir.services.Crypto.functions.hash.attributes.thread_safe = true;
          return ir;
        })(),
      },
      {
        name: 'VIR-021 失败：thread_safe resource lifecycle 优先于其直接 resource 返回',
        expectPass: false,
        expectedExactFailures: ["[VIR-021] services.Crypto.functions.createSession: attributes.thread_safe true is forbidden before resource-lifecycle-linearization because it is a resource lifecycle function"],
        ir: (() => {
          const ir = buildResourceLifecycleCase({});
          ir.services.Crypto.functions.createSession.attributes.thread_safe = true;
          return ir;
        })(),
      },
      {
        name: 'VIR-021 失败：thread_safe 直接 resource 参数',
        expectPass: false,
        expectedExactFailures: ["[VIR-021] services.Crypto.functions.useSession.params[0].type: attributes.thread_safe true is forbidden before resource-lifecycle-linearization for direct resource Session"],
        ir: (() => {
          const ir = buildResourceLifecycleCase({
            functions: {
              useSession: lifecycleFunction([{ name: 'session', type: { type: 'Session' } }], { type: 'void' }),
            },
          });
          ir.services.Crypto.functions.useSession.attributes.thread_safe = true;
          return ir;
        })(),
      },
    ],
  },
  {
    ruleId: 'VIR-022',
    mode: 'ir',
    cases: [
      {
        name: 'VIR-022 通过：resource返回显式independent且无依赖',
        expectPass: true,
        ir: buildResourceLifecycleCase({}),
      },
      {
        name: 'VIR-022 失败：resource返回缺失resource_result',
        expectPass: false,
        expectedExactFailures: ["[VIR-022] services.Crypto.functions.createSession.resource_result must exist for resource return Session"],
        ir: (() => {
          const ir = buildResourceLifecycleCase({});
          delete ir.services.Crypto.functions.createSession.resource_result;
          return ir;
        })(),
      },
      {
        name: 'VIR-022 失败：dependent结果只能依赖直接resource参数',
        expectPass: false,
        expectedExactFailures: ["[VIR-022] services.Crypto.functions.viewSession.resource_result.dependencies missing must name a direct input resource parameter"],
        ir: (() => {
          const ir = buildResourceLifecycleCase({
            functions: {
              viewSession: lifecycleFunction([{ name: 'source', type: { type: 'Session' } }], { type: 'Session' }),
            },
          });
          ir.services.Crypto.functions.viewSession.resource_result = { relation: 'dependent', dependencies: ['missing'] };
          return ir;
        })(),
      },
    ],
  },
  {
    ruleId: 'VIR-023',
    mode: 'ir',
    sourcePath: toRepoPath('ofsl/dsl/modules/crypto/crypto.ofsl.ts'),
    cases: [
      {
        name: 'VIR-023 通过：dotted owner 与已登记 subject-only one-shot',
        profile: 'v2',
        expectPass: true,
        ir: buildV2PublicMetadataCase(),
      },
      {
        name: 'VIR-023 失败：非法 dotted owner',
        profile: 'v2',
        expectPass: false,
        expectedExactFailures: ["[VIR-023] services.Crypto.functions.hash.publicOwner must be a logical owner path","IR $.services.Crypto.functions.hash.publicOwner: value does not match pattern ^(?:[a-z][a-z0-9_]{0,127}\\.)*(?:[A-Z][A-Za-z0-9]{0,127}|[A-Z][A-Z0-9]*_[0-9]+)$"],
        ir: buildV2PublicMetadataCase({ owner: 'crypto..hash.SHA256' }),
      },
      {
        name: 'VIR-023 失败：未登记 subject-only subject',
        profile: 'v2',
        expectPass: false,
        expectedExactFailures: ["[VIR-023] services.Crypto.functions.hash.publicVerb [] is only allowed for a registered one-shot subject"],
        ir: buildV2PublicMetadataCase({ subject: 'unregistered_one_shot', cSymbol: 'ofsn_unregistered_one_shot' }),
      },
      {
        name: 'VIR-023 通过：v2 DSL fixture 经完整编译链验证',
        mode: 'dsl',
        profile: 'v2',
        expectPass: true,
        source: makeV2DslSource(),
      },
      {
        name: 'VIR-023 失败：v2 DSL owner 同时受 VerifyIR 与 schema 校验',
        mode: 'dsl',
        profile: 'v2',
        expectPass: false,
        source: makeV2DslSource('crypto..hash.SHA256'),
        expectedExactFailures: ["[VIR-023] services.Crypto.functions.hash.publicOwner must be a logical owner path", "IR $.services.Crypto.functions.hash.publicOwner: value does not match pattern ^(?:[a-z][a-z0-9_]{0,127}\\.)*(?:[A-Z][A-Za-z0-9]{0,127}|[A-Z][A-Z0-9]*_[0-9]+)$"],
      },
    ],
  },
  {
    ruleId: 'VIR-024',
    mode: 'ir',
    sourcePath: toRepoPath('ofsl/dsl/modules/crypto/crypto.ofsl.ts'),
    cases: [
      {
        name: 'VIR-024 通过：service 与 function attributes.targetSupport 合法（含非 supported 1..256 B webReason）',
        profile: 'v2',
        expectPass: true,
        ir: (() => {
          const ir = buildV2PublicMetadataCase();
          ir.services.Crypto.functions.hash.attributes.targetSupport = { web: 'unsupported', webReason: '浏览器不支持原生能力' };
          return ir;
        })(),
      },
      {
        name: 'VIR-024 失败：非 supported 缺失 webReason',
        profile: 'v2',
        expectPass: false,
        ir: (() => {
          const ir = buildV2PublicMetadataCase();
          ir.services.Crypto.functions.hash.attributes.targetSupport = { web: 'gateway' };
          return ir;
        })(),
        expectedExactFailures: [
          '[VIR-024] services.Crypto.functions.hash.attributes.targetSupport.webReason is required when web is gateway',
          'IR $.services.Crypto.functions.hash.attributes.targetSupport: missing required property webReason',
        ],
      },
      {
        name: 'VIR-024 失败：supported 携带超长 webReason',
        profile: 'v2',
        expectPass: false,
        ir: (() => {
          const ir = buildV2PublicMetadataCase();
          ir.services.Crypto.functions.hash.attributes.targetSupport = { web: 'supported', webReason: '中'.repeat(86) };
          return ir;
        })(),
        expectedExactFailures: [
          '[VIR-024] services.Crypto.functions.hash.attributes.targetSupport.webReason must be a non-blank single-line string of 1..256 UTF-8 bytes',
        ],
      },
      {
        name: 'VIR-024 通过：DSL 服务级与方法级覆盖经单次 VerifyIR 验证',
        mode: 'dsl',
        profile: 'v2',
        expectPass: true,
        source: makeV2DslSource('crypto.hash.SHA256', '@ofsl.target_support web=supported', '@ofsl.target_support web=degraded web_reason="浏览器端降级"'),
      },
      {
        name: 'VIR-024 失败：DSL 缺失 @ofsl.target_support 触发 VIR-024 与 schema 报错',
        mode: 'dsl',
        profile: 'v2',
        expectPass: false,
        source: makeV2DslSource('crypto.hash.SHA256', '', ''),
        expectedExactFailures: [
          '[VIR-024] services.Crypto.attributes.targetSupport must exist as an object',
          '[VIR-024] services.Crypto.functions.hash.attributes.targetSupport must exist as an object',
          'IR $.services.Crypto.attributes: missing required property targetSupport',
          'IR $.services.Crypto.functions.hash.attributes: missing required property targetSupport',
        ],
      },
    ],
  },
];
