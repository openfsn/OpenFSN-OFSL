// Generator 复合 SDK 公开类型门禁：验证 logical publicTypes、DTO/helper 与 optional ABI 的生成片段。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { resolveModuleIdlPath, resolveModuleSdkSurface, resolveModuleSdkTargetIds } from '../../scripts/generator/load-sdk-targets.mjs';
import { loadIdl } from '../../scripts/generator/lib/load-idl.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const canonicalJsonOracle = JSON.parse(
  readFileSync(new URL('../fixtures/composite/canonical-json-oracle.json', import.meta.url), 'utf8'),
);

function buildSyntheticTypedPublicModelContext(failures) {
  const idl = loadIdl(resolveModuleIdlPath('crypto', failures), failures);
  const synthetic = JSON.parse(JSON.stringify(idl));
  synthetic.types.Profile = {
    kind: 'struct',
    fields: [
      { name: 'name', type: { type: 'string' } },
      { name: 'scores', type: { type: 'map', key: { type: 'string' }, value: { type: 'uint64' } } },
    ],
  };
  synthetic.services.Crypto.functions = {
    projectProfile: {
      params: [
        { name: 'profile', type: { type: 'Profile' } },
        { name: 'tags', type: { type: 'array', items: { type: 'string' } } },
        { name: 'scores', type: { type: 'map', key: { type: 'string' }, value: { type: 'uint64' } } },
        { name: 'note', type: { type: 'optional', item: { type: 'string' } } },
      ],
      returns: { type: 'Profile' },
      errors: [],
      attributes: {},
    },
  };

  return buildEmitContext(
    {
      idl: synthetic,
      requestedModuleName: 'crypto',
      sdkSurface: resolveModuleSdkSurface('crypto', failures),
      sdkTargetIds: resolveModuleSdkTargetIds('crypto', failures),
    },
    failures,
  );
}

function buildSyntheticOptionalProfileContext(failures) {
  const idl = loadIdl(resolveModuleIdlPath('crypto', failures), failures);
  const synthetic = JSON.parse(JSON.stringify(idl));
  synthetic.types.Profile = {
    kind: 'struct',
    fields: [
      { name: 'name', type: { type: 'string' } },
      { name: 'scores', type: { type: 'map', key: { type: 'string' }, value: { type: 'uint64' } } },
    ],
  };
  synthetic.services.Crypto.functions = {
    maybeProfile: {
      params: [
        { name: 'left', type: { ownership: 'borrow', type: 'bytes' } },
        { name: 'right', type: { ownership: 'borrow', type: 'bytes' } },
      ],
      returns: { type: 'optional', item: { type: 'Profile' } },
      errors: [],
      attributes: {},
    },
  };

  return buildEmitContext(
    {
      idl: synthetic,
      requestedModuleName: 'crypto',
      sdkSurface: resolveModuleSdkSurface('crypto', failures),
      sdkTargetIds: resolveModuleSdkTargetIds('crypto', failures),
    },
    failures,
  );
}

test('TS/C++ SDK public signatures 应从 logical publicTypes 渲染复合参数与返回', () => {
  const failures = [];
  const emitContext = buildSyntheticTypedPublicModelContext(failures);
  const tsWasm = renderTemplate('generator/templates/ts_sdk/sdk.ejs', emitContext, failures);
  const cppHpp = renderTemplate('generator/templates/cpp_sdk/sdk.hpp.ejs', emitContext, failures);
  const cppSdk = renderTemplate('generator/templates/cpp_sdk/sdk.cpp.ejs', emitContext, failures);

  assert.equal(failures.length, 0);
  assert.match(tsWasm, /import \{ loadOfslWasm, OFSLError, encodeOfslCanonicalJson, decodeOfslCanonicalJson \} from '@openfsn\/ofsl-runtime'/);
  assert.match(tsWasm, /export interface Profile \{\s+name: string;\s+scores: Record<string, bigint>;\s+\}/);
  assert.match(
    tsWasm,
    /async projectProfile\(profile: Profile, tags: Array<string>, scores: Record<string, bigint>, note: string \| null\): Promise<Profile>/,
  );
  assert.match(tsWasm, /const OFSL_TEXT_ENCODER = new TextEncoder\(\)/);
  assert.match(tsWasm, /const profileJson = OFSL_TEXT_ENCODER\.encode\(encodeOfslCanonicalJson\(\{"type":"Profile"\}, profile, \{ types: OFSL_CANONICAL_JSON_TYPES \}\)\)/);
  assert.match(tsWasm, /const tagsJson = OFSL_TEXT_ENCODER\.encode\(encodeOfslCanonicalJson\(\{"type":"array","items":\{"type":"string"\}\}, tags, \{ types: OFSL_CANONICAL_JSON_TYPES \}\)\)/);
  assert.match(tsWasm, /const scoresJson = OFSL_TEXT_ENCODER\.encode\(encodeOfslCanonicalJson\(\{"type":"map","key":\{"type":"string"\},"value":\{"type":"uint64"\}\}, scores, \{ types: OFSL_CANONICAL_JSON_TYPES \}\)\)/);
  assert.match(tsWasm, /const noteJson = OFSL_TEXT_ENCODER\.encode\(encodeOfslCanonicalJson\(\{"type":"optional","item":\{"type":"string"\}\}, note, \{ types: OFSL_CANONICAL_JSON_TYPES \}\)\)/);
  assert.match(tsWasm, /const raw = await this\.wasm\.callBytesVector\('ofsn_crypto_project_profile', this\.liveHandle, \[profileJson, tagsJson, scoresJson, noteJson\]\)/);
  assert.match(tsWasm, /return decodeOfslCanonicalJson\(\{"type":"Profile"\}, raw, \{ types: OFSL_CANONICAL_JSON_TYPES \}\) as Profile/);
  assert.match(
    cppHpp,
    /Profile projectProfile\(Profile profile, std::vector<std::string> tags, std::map<std::string, std::uint64_t> scores, std::optional<std::string> note\)/,
  );
  assert.match(cppHpp, /struct Profile \{\s+std::string name;\s+std::map<std::string, std::uint64_t> scores;\s+\}/);
  assert.match(cppSdk, /const auto profile_json = encodeJson\(profile\)/);
  assert.match(cppSdk, /const auto tags_json = encodeJson\(tags\)/);
  assert.match(cppSdk, /return decodeProfile\(out\)/);
  assert.doesNotMatch(cppSdk, /std::string encodeJson\(const T&\)\s*\{\s*return "\{\}";\s*\}/);
  assert.doesNotMatch(cppSdk, /std::string encodeJson\(const Profile&\)\s*\{\s*return "\{\}";\s*\}/);
  assert.doesNotMatch(cppSdk, /Profile decodeProfile\(const std::string&\)\s*\{\s*return Profile\{\};\s*\}/);
  assert.match(cppSdk, /std::string encodeJson\(const std::map<std::string, T>& value\)/);
  assert.match(cppSdk, /std::string encodeJson\(const std::optional<T>& value\)/);
  assert.match(cppSdk, /std::string encodeJson\(const std::uint64_t value\)\s*\{\s*return quoteJsonString\(std::to_string\(value\)\);/);
  assert.match(cppSdk, /if \(!std::isfinite\(value\)\)/);
  assert.match(cppSdk, /if \(value == 0\.0\)/);
  assert.match(cppSdk, /out \+= "\\"scores\\":";/);
  assert.match(cppSdk, /readJsonValue<decltype\(std::declval<Profile>\(\)\.scores\)>\(requireJsonField\(object, "scores"\)\)/);
});

test('optional 复合返回的 C ABI 必须在完整 UTF-8 JSON out 参数后追加 out_present', () => {
  const failures = [];
  const emitContext = buildSyntheticOptionalProfileContext(failures);
  const [fn] = emitContext.functions;
  const tsWasm = renderTemplate('generator/templates/ts_sdk/sdk.ejs', emitContext, failures);
  assert.equal(failures.length, 0);
  assert.equal(
    emitContext.cFunctionPrototype(fn),
    'ofsn_status_t ofsn_crypto_maybe_profile(ofsn_crypto_t* ctx, const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len, int32_t* out_present);',
  );
  assert.match(tsWasm, /async maybeProfile\(left: Uint8Array, right: Uint8Array\): Promise<Profile \| null>/);
  assert.match(tsWasm, /const raw = await this\.wasm\.callOptionalBytesVector\('ofsn_crypto_maybe_profile', this\.liveHandle, \[left, right\]\)/);
  assert.match(tsWasm, /return raw === null \? null : decodeOfslCanonicalJson\(\{"type":"optional","item":\{"type":"Profile"\}\}, raw, \{ types: OFSL_CANONICAL_JSON_TYPES \}\) as Profile \| null/);
});

test('共享 canonical JSON oracle fixture 覆盖复合 codec 与浮点边界', () => {
  assert.equal(canonicalJsonOracle.version, 1);

  for (const required of [
    'bytes-base64',
    'int64-decimal-string',
    'uint64-decimal-string',
    'optional-null',
    'map-key-utf8-byte-order',
    'float32-canonical-spelling',
    'float64-canonical-spelling',
    'negative-zero-to-zero',
    'non-finite-fail-fast',
  ]) {
    assert.ok(canonicalJsonOracle.coverage.includes(required), required);
  }

  const positiveIds = new Set(canonicalJsonOracle.positive.map((vector) => vector.id));
  assert.ok(positiveIds.has('profile-special-leaves'));
  assert.ok(positiveIds.has('map-utf8-byte-order'));
  assert.ok(positiveIds.has('float32-shortest'));
  assert.ok(positiveIds.has('float64-negative-zero'));

  const negativeIds = new Set(canonicalJsonOracle.negative.map((vector) => vector.id));
  assert.ok(negativeIds.has('float64-nan'));
  assert.ok(negativeIds.has('float64-infinity'));
  assert.ok(negativeIds.has('float64-negative-infinity'));
  assert.ok(negativeIds.has('map-non-canonical-order'));
  assert.ok(negativeIds.has('bytes-missing-padding'));
  assert.ok(negativeIds.has('uint64-overflow'));
});
