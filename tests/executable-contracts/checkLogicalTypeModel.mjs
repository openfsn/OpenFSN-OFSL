// Generator logical type model 门禁：验证逻辑类型保真、边界诊断与 target 派生。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { resolveModuleSdkSurface, resolveModuleSdkTargetIds } from '../../scripts/generator/load-sdk-targets.mjs';
import { buildCAbiReturn, buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildLogicalType, derivePublicTypes } from '../../scripts/generator/lib/logical-type-model.mjs';

function createIdl(types, functions) {
  return {
    module: 'crypto',
    types,
    errors: { values: [] },
    services: { Crypto: { functions } },
  };
}

function buildContext(idl, failures, sdkTargetIds = resolveModuleSdkTargetIds('crypto', failures)) {
  return buildEmitContext({
    idl,
    requestedModuleName: 'crypto',
    sdkSurface: resolveModuleSdkSurface('crypto', failures),
    sdkTargetIds,
  }, failures);
}

test('Generator context 应在 ABI transport 之外保留复合 logical type 与 target 公开类型模型', () => {
  const failures = [];
  const idl = createIdl({
    Profile: {
      kind: 'struct',
      fields: [
        { name: 'name', type: { type: 'string' } },
        { name: 'tags', type: { type: 'array', items: { type: 'string' } } },
        {
          name: 'scores',
          type: {
            type: 'map',
            key: { type: 'string' },
            value: { type: 'uint64' },
          },
        },
        { name: 'note', type: { type: 'optional', item: { type: 'string' } } },
        { name: 'maybeMax', type: { type: 'optional', item: { type: 'uint64' } } },
      ],
    },
  }, {
    transformProfiles: {
      params: [{ name: 'profiles', type: { type: 'array', items: { type: 'Profile' } } }],
      returns: { type: 'optional', item: { type: 'Profile' } },
      errors: [],
      attributes: {},
    },
    readCounter: {
      params: [],
      returns: { type: 'uint64' },
      errors: [],
      attributes: {},
    },
    projectProfile: {
      params: [
        { name: 'profile', type: { type: 'Profile' } },
        { name: 'tags', type: { type: 'array', items: { type: 'string' } } },
        {
          name: 'scores',
          type: {
            type: 'map',
            key: { type: 'string' },
            value: { type: 'uint64' },
          },
        },
        { name: 'note', type: { type: 'optional', item: { type: 'string' } } },
      ],
      returns: { type: 'Profile' },
      errors: [],
      attributes: {},
    },
  });

  const emitContext = buildContext(idl, failures);

  assert.deepEqual(failures, []);
  const fn = emitContext.functions.find((item) => item.name === 'transformProfiles');
  const directCounter = emitContext.functions.find((item) => item.name === 'readCounter');
  const projectProfile = emitContext.functions.find((item) => item.name === 'projectProfile');
  assert.deepEqual(fn.cAbi.params[0].logicalType, {
    type: 'array',
    items: { type: 'Profile' },
  });
  assert.deepEqual(fn.cAbi.params[0].publicTypes, {
    ts: 'Array<Profile>',
    cpp_sdk: '::openfsn::Array<Profile>',
  });
  assert.deepEqual(fn.cAbi.returns.logicalType, {
    type: 'optional',
    item: { type: 'Profile' },
  });
  assert.deepEqual(fn.cAbi.returns.publicTypes, {
    ts: 'Profile | null',
    cpp_sdk: '::openfsn::Optional<Profile>',
  });
  assert.equal(
    emitContext.cFunctionPrototype(fn),
    'ofsn_status_t ofsn_crypto_transform_profiles(ofsn_crypto_t* ctx, const uint8_t* profiles, uint64_t profiles_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len, int32_t* out_present);',
  );
  assert.deepEqual(
    emitContext.namedTypeModels.Profile.fields.map((field) => ({
      name: field.name,
      logicalType: field.logicalType,
      publicTypes: field.publicTypes,
    })),
    [
      {
        name: 'name',
        logicalType: { type: 'string' },
        publicTypes: {
          ts: 'string',
          cpp_sdk: '::openfsn::String',
        },
      },
      {
        name: 'tags',
        logicalType: { type: 'array', items: { type: 'string' } },
        publicTypes: {
          ts: 'Array<string>',
          cpp_sdk: '::openfsn::Array<::openfsn::String>',
        },
      },
      {
        name: 'scores',
        logicalType: {
          type: 'map',
          key: { type: 'string' },
          value: { type: 'uint64' },
        },
        publicTypes: {
          ts: 'Record<string, bigint>',
          cpp_sdk: '::openfsn::Map<uint64_t>',
        },
      },
      {
        name: 'note',
        logicalType: { type: 'optional', item: { type: 'string' } },
        publicTypes: {
          ts: 'string | null',
          cpp_sdk: '::openfsn::Optional<::openfsn::String>',
        },
      },
      {
        name: 'maybeMax',
        logicalType: { type: 'optional', item: { type: 'uint64' } },
        publicTypes: {
          ts: 'bigint | null',
          cpp_sdk: '::openfsn::Optional<uint64_t>',
        },
      },
    ],
  );
  assert.equal(directCounter.cAbi.returns.publicTypes.cpp_sdk, 'uint64_t');
  assert.deepEqual(projectProfile.cAbi.params.map((param) => param.abiKind), [
    'utf8_json',
    'utf8_json',
    'utf8_json',
    'utf8_json',
  ]);
  assert.equal(
    emitContext.cFunctionPrototype(projectProfile),
    'ofsn_status_t ofsn_crypto_project_profile(ofsn_crypto_t* ctx, const uint8_t* profile, uint64_t profile_len, const uint8_t* tags, uint64_t tags_len, const uint8_t* scores, uint64_t scores_len, const uint8_t* note, uint64_t note_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);',
  );
  assert.equal(
    projectProfile.cAbi.sdk.wasmParamList,
    'profile: Profile, tags: Array<string>, scores: Record<string, bigint>, note: string | null',
  );
  assert.equal(projectProfile.cAbi.sdk.wasmReturnType, 'Profile');
  assert.equal(
    projectProfile.cAbi.sdk.cppParamList,
    'const Profile& profile, const ::openfsn::Array<::openfsn::String>& tags, const ::openfsn::Map<uint64_t>& scores, const ::openfsn::Optional<::openfsn::String>& note',
  );
  assert.equal(projectProfile.cAbi.sdk.cppReturnType, 'Profile');
});

test('Generator logical type model 对 direct unknown fail-fast 且允许 direct enum/resource', () => {
  const failures = [];
  const types = {
    Mode: { kind: 'enum', values: ['FAST', 'SAFE'] },
    SessionHandle: { kind: 'resource', lifecycle: { create: 'open', destroy: 'close' } },
  };

  assert.deepEqual(buildLogicalType({ type: 'Mode' }, {
    failures,
    path: 'direct.enum',
    types,
  }), { type: 'Mode' });
  assert.deepEqual(buildLogicalType({ type: 'SessionHandle' }, {
    failures,
    path: 'direct.resource',
    types,
  }), { type: 'SessionHandle' });
  assert.deepEqual(failures, []);

  assert.deepEqual(buildLogicalType({ type: 'MissingType' }, {
    failures,
    path: 'direct.unknown',
    types,
  }), { type: 'MissingType' });
  assert.deepEqual(failures, ['direct.unknown: unknown named type MissingType']);
});

test('Generator C ABI model 应 unwrap 顶层 optional 的 transport 后追加 out_present', () => {
  const failures = [];
  const types = {
    Profile: {
      kind: 'struct',
      fields: [{ name: 'name', type: { type: 'string' } }],
    },
  };

  assert.deepEqual(
    buildCAbiReturn({ type: 'optional', item: { type: 'string' } }, { failures, types }).cDecls,
    ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len', 'int32_t* out_present'],
  );
  assert.deepEqual(
    buildCAbiReturn({ type: 'optional', item: { type: 'bytes' } }, { failures, types }).cDecls,
    ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len', 'int32_t* out_present'],
  );
  assert.deepEqual(
    buildCAbiReturn({ type: 'optional', item: { type: 'Profile' } }, { failures, types }).cDecls,
    ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len', 'int32_t* out_present'],
  );
  assert.deepEqual(
    buildCAbiReturn({ type: 'optional', item: { type: 'bool' } }, { failures, types }).cDecls,
    ['int32_t* out_value', 'int32_t* out_present'],
  );
  assert.deepEqual(
    buildCAbiReturn({ type: 'optional', item: { type: 'int64' } }, { failures, types }).cDecls,
    ['int64_t* out_value', 'int32_t* out_present'],
  );
  assert.deepEqual(
    buildCAbiReturn({ type: 'optional', item: { type: 'uint64' } }, { failures, types }).cDecls,
    ['uint64_t* out_value', 'int32_t* out_present'],
  );
  assert.deepEqual(failures, []);
});

test('Generator logical type model 只派生注入的 active sdk target 子集', () => {
  const failures = [];
  const idl = createIdl({
    Profile: {
      kind: 'struct',
      fields: [{ name: 'name', type: { type: 'string' } }],
    },
  }, {
    readProfile: {
      params: [],
      returns: { type: 'Profile' },
      errors: [],
      attributes: {},
    },
  });

  const emitContext = buildContext(idl, failures, ['cpp_sdk']);

  assert.deepEqual(failures, []);
  assert.deepEqual(Object.keys(emitContext.namedTypeModels.Profile.targetNames), ['cpp_sdk']);
  assert.deepEqual(Object.keys(emitContext.namedTypeModels.Profile.fields[0].publicTypes), ['cpp_sdk']);
  assert.deepEqual(Object.keys(emitContext.functions[0].cAbi.returns.publicTypes), ['cpp_sdk']);
  assert.deepEqual(emitContext.functions[0].cAbi.returns.publicTypes, {
    cpp_sdk: 'Profile',
  });
});

test('Generator logical type model 对 composite 内 resource 与 unknown named type fail-fast', () => {
  const failures = [];
  const idl = createIdl({
    SessionHandle: {
      kind: 'resource',
      lifecycle: {
        create: 'openSession',
        destroy: 'closeSession',
      },
    },
  }, {
    invalidResource: {
      params: [],
      returns: { type: 'array', items: { type: 'SessionHandle' } },
      errors: [],
      attributes: {},
    },
    invalidUnknown: {
      params: [],
      returns: { type: 'optional', item: { type: 'MissingStruct' } },
      errors: [],
      attributes: {},
    },
  });

  buildContext(idl, failures);

  assert.equal(
    failures.some((item) => item.includes('returns.items: resource SessionHandle cannot be nested in a composite type')),
    true,
  );
  assert.equal(
    failures.some((item) => item.includes('returns.item: unknown named type MissingStruct')),
    true,
  );
});

test('Generator logical type model 对跨语言保留字段名 fail-fast 且不隐式重命名', () => {
  const idl = createIdl({
    Profile: {
      kind: 'struct',
      fields: [
        { name: 'class', type: { type: 'string' } },
        { name: 'this', type: { type: 'string' } },
      ],
    },
  }, {});

  const tsOnlyFailures = [];
  buildContext(idl, tsOnlyFailures, ['ts']);
  assert.deepEqual(tsOnlyFailures, []);

  const crossLanguageFailures = [];
  buildContext(idl, crossLanguageFailures, ['cpp_sdk']);
  assert.equal(
    crossLanguageFailures.some((item) => item.includes('types.Profile.fields.class') && item.includes('cpp_sdk')),
    true,
  );
  assert.equal(
    crossLanguageFailures.some((item) => item.includes('types.Profile.fields.this') && item.includes('cpp_sdk')),
    true,
  );
  assert.equal(crossLanguageFailures.every((item) => item.includes('implicit rename is forbidden')), true);
});
