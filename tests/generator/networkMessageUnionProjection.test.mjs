import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { buildEmitContext, resolveAbiKind } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const unionType = {
  kind: 'union',
  discriminator: 'kind',
  variants: [
    { tag: 'text', fields: [{ name: 'text', type: { type: 'string' } }] },
    { tag: 'binary', fields: [{ name: 'data', type: { type: 'NetworkBytes' } }] },
  ],
  action: 'add',
  exposure: 'value_type',
  publicOwner: 'network_capability.NetworkMessage',
};

function fixtureIdl() {
  return {
    idlVersion: '2.0.0',
    module: 'network_capability',
    namespace: 'openfsn.network_capability',
    types: {
      NetworkBytes: {
        kind: 'alias',
        target: { type: 'bytes' },
        carrier: { type: 'bytes' },
        action: 'add',
        exposure: 'value_type',
        publicOwner: 'network_capability.NetworkBytes',
      },
      NetworkMessage: unionType,
    },
    errors: { values: [] },
    services: {
      NetworkCapability: { lifecycle: { create: true, destroy: true }, functions: {} },
    },
    encoding: { composite: 'utf8_json' },
  };
}

test('NetworkMessage 公开 SDK 是逻辑 union，C carrier 是 discriminator + raw payload', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: fixtureIdl(),
    requestedModuleName: 'network_capability',
    sdkSurface: 'Network',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    coreBinding: 'generated_core_anchor',
  }, failures);
  assert.deepEqual(failures, []);

  const owner = context.tsSdkOwnerParts.find((entry) => entry.className === 'NetworkMessage');
  assert.ok(owner, 'NetworkMessage owner 分片必须存在');
  const ts = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', { ...context, tsSdkOwnerPart: owner }, failures);
  const cpp = renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: 'dist/cpp_sdk/network_capability/Network.hpp',
    outputPath: resolve(process.cwd(), 'dist/cpp_sdk/network_capability/Network.hpp'),
  }, context, failures).map((item) => item.text).join('\n');
  const c = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  assert.deepEqual(failures, []);

  assert.match(ts, /export type NetworkMessage\s*=\s*\{\s*kind: 'text';\s*text: string;\s*\}\s*\|\s*\{\s*kind: 'binary';\s*data: Uint8Array;\s*\};/s);
  assert.doesNotMatch(ts, /text:\s*string\s*\|\s*null|data:\s*Uint8Array\s*\|\s*null/);
  assert.match(cpp, /struct NetworkMessageText\s*\{\s*::openfsn::String text\{\};\s*\};/s);
  assert.match(cpp, /struct NetworkMessageBinary\s*\{\s*::openfsn::Bytes data\{\};\s*\};/s);
  assert.match(cpp, /using NetworkMessage = ::openfsn::Variant<NetworkMessageText, NetworkMessageBinary>;/);
  assert.match(c, /typedef int32_t ofsn_network_capability_network_message_kind_t;/);
  assert.match(c, /OFSN_NETWORK_CAPABILITY_NETWORK_MESSAGE_TEXT \(1\)/);
  assert.match(c, /OFSN_NETWORK_CAPABILITY_NETWORK_MESSAGE_BINARY \(2\)/);
  assert.match(c, /typedef struct ofsn_network_capability_network_message_wire \{\s*ofsn_network_capability_network_message_kind_t kind;\s*const uint8_t\* payload;\s*uint64_t payload_len;\s*\} ofsn_network_capability_network_message_wire_t;/s);
  assert.doesNotMatch(c, /base64/i);
  assert.equal(
    resolveAbiKind({ type: 'NetworkMessage' }, { types: fixtureIdl().types }),
    'union',
    'simple union 必须复用显式 union carrier，不得退化为 utf8_json/Base64',
  );
});
