import assert from 'node:assert/strict';
import test from 'node:test';

import { readJson } from '../../../scripts/lib/ofsl-contract-utils.mjs';
import {
  loadModulesRegistry,
  resolveModuleProfile,
} from '../../../scripts/generator/load-sdk-targets.mjs';
import {
  computeFamilyValueShapeDigest,
  validateSdkCompositions,
} from '../../../scripts/generator/lib/sdk-composition.mjs';
import {
  assertNoLinksRecursively,
  assertSourceFreeTrace,
} from '../../../scripts/examples/network-v2/run-foundation-consumers.mjs';

const publicSurface = readJson('ofsl/registry/v2-public-surface.json');

test('Network V2 public surface contains exactly the five accepted add-only verbs', () => {
  const verbs = ['resolve', 'connect', 'bind', 'listen', 'accept'];
  assert.deepEqual(
    verbs.filter((verb) => publicSurface.closedVerbs.includes(verb)),
    verbs,
  );
  assert.equal(new Set(publicSurface.closedVerbs).size, publicSurface.closedVerbs.length);
});

test('active profiles come from one registry and include promoted id and Network compositions', () => {
  const registry = loadModulesRegistry();
  assert.deepEqual(registry.activeProfiles, [
    'ofstd', 'crypto', 'crypto_gm', 'crypto_pqc', 'crypto_x509',
    'filesystem', 'filesystem_acl', 'logger', 'database',
    'id', 'network', 'network_http', 'network_websocket', 'network_server', 'network_quic',
    'storage', 'platform', 'secret_store', 'app_shell', 'hardware',
    'compression', 'compression_xz_bzip2', 'collections_concurrent', 'json',
    'execution_channel', 'execution_timer', 'uri', 'config', 'regexp', 'process',
  ]);
  for (const profileName of registry.activeProfiles) {
    assert.doesNotThrow(() => resolveModuleProfile(profileName));
  }
});

test('Network compositions use generic active identity and active SDK targets only', () => {
  const registry = loadModulesRegistry();
  const expected = {
    network: ['network_capability', 'network_dns', 'network_tcp', 'network_udp'],
    network_http: ['network_http'],
    network_websocket: ['network_websocket'],
    network_server: ['network_server'],
    network_quic: ['network_quic'],
  };
  for (const [name, units] of Object.entries(expected)) {
    const composition = registry.sdkCompositions[name];
    assert.ok(composition, `缺少 active composition ${name}`);
    assert.notEqual(composition.staged, true);
    assert.equal(composition.family, 'network');
    assert.match(composition.packageName, /^@openfsn\/ofsl-network(?:-[a-z]+)?$/);
    assert.deepEqual(composition.contractUnits, units);
    assert.deepEqual(composition.sdkTargets, ['ts', 'cpp_sdk']);
  }
  assert.deepEqual(validateSdkCompositions(registry), []);
});

test('familyValueBindings preserve one owner unit and SDK-only consumer projection', () => {
  const registry = loadModulesRegistry();
  assert.ok(Array.isArray(registry.familyValueBindings));
  assert.ok(registry.familyValueBindings.length >= 10);
  assert.ok(
    registry.familyValueBindings.some((binding) => binding.consumerUnit === 'network_dns'
      && binding.logicalType === 'IPAddress'
      && binding.wireType === 'IPAddressWire'),
    'network_dns 必须通过 SDK-only binding 复用 canonical IPAddress，禁止重复公开类型',
  );
  for (const binding of registry.familyValueBindings) {
    assert.equal(binding.family, 'network');
    assert.match(binding.consumerUnit, /^network_[a-z_]+$/);
    assert.equal(binding.ownerUnit, 'network_capability');
    assert.equal(binding.exposure, 'sdk_only');
    assert.match(binding.logicalType, /^(?:IP|Network)[A-Za-z]+$/);
    assert.equal(typeof binding.wireType, 'string');
    assert.match(binding.wireShapeDigest, /^[a-f0-9]{64}$/);
    assert.equal(
      binding.wireShapeDigest,
      computeFamilyValueShapeDigest(registry.familyValueShapes[binding.logicalType]),
    );
  }
});

test('registry validation rejects staged profile activation and wire-shape digest drift', () => {
  const registry = loadModulesRegistry();
  const activated = structuredClone(registry);
  activated.sdkCompositions.network.staged = true;
  assert.match(validateSdkCompositions(activated).join('\n'), /staged profile network cannot be active/);

  const drifted = structuredClone(registry);
  drifted.familyValueBindings[0].wireShapeDigest = '0'.repeat(64);
  assert.match(validateSdkCompositions(drifted).join('\n'), /wireShapeDigest does not match canonical wire shape/);
});

test('source-free trace rejects every declared project implementation root after absolute path normalization', () => {
  const projectRoot = 'D:/workspace/openFSN-OFSL';
  const forbidden = [
    'cpp/core/network_capability/network.cpp',
    'cpp/c_api/ofsn_network.cpp',
    'cpp/pal/network/network_provider.cpp',
    'cpp/runtime/ofsn_runtime.cpp',
    'dist/cpp/network/network.cpp',
    'dist/cpp_sdk/network/Network.cpp',
    'scripts/generator/templates/cpp_sdk/Network.cpp',
  ];
  for (const relativePath of forbidden) {
    const trace = `compiler.exe -c "${projectRoot}/build/../${relativePath}"`;
    assert.throws(
      () => assertSourceFreeTrace(trace, projectRoot),
      /C\+\+ compile\/link trace 命中 OFSL 实现源码/,
      relativePath,
    );
  }
  assert.doesNotThrow(() => assertSourceFreeTrace(
    `cmake --build "${projectRoot}/build/consumer" --target ofsl_network_capability_example`,
    projectRoot,
  ));
});

test('recursive SDK/package walk lstat rejects a nested link even when the root is a regular directory', () => {
  const root = 'D:/virtual/network-sdk';
  const entries = new Map([
    [root, { kind: 'directory', children: ['include'] }],
    [`${root}/include`, { kind: 'directory', children: ['nested-junction'] }],
    [`${root}/include/nested-junction`, { kind: 'directory', children: [], linked: true }],
  ]);
  const fakeFs = {
    lstatSync(path) {
      const entry = entries.get(path.replaceAll('\\', '/'));
      assert.ok(entry, `unexpected lstat path: ${path}`);
      return {
        isSymbolicLink: () => entry.linked === true,
        isDirectory: () => entry.kind === 'directory',
      };
    },
    readdirSync(path) {
      const entry = entries.get(path.replaceAll('\\', '/'));
      assert.ok(entry, `unexpected readdir path: ${path}`);
      return entry.children.map((name) => ({
        name,
        isDirectory: () => entries.get(`${path.replaceAll('\\', '/')}/${name}`)?.kind === 'directory',
        isFile: () => entries.get(`${path.replaceAll('\\', '/')}/${name}`)?.kind === 'file',
      }));
    },
  };
  assert.throws(
    () => assertNoLinksRecursively(root, '测试 SDK', fakeFs),
    /测试 SDK.*不得是 symlink\/Junction\/reparse point/,
  );
});
