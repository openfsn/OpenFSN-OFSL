import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, test } from 'node:test';

import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import {
  assertWasmArtifactFreshness,
  writeWasmArtifactReceipt,
} from '../../scripts/wasm/wasm-artifact-freshness.mjs';
import * as freshness from '../../scripts/wasm/wasm-artifact-freshness.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const taskTempSegments = ['rfc31-implementation-20261022', 'delivery-fixtures', 'wasm-freshness'];
const fixtureRoot = mkRepoTempDir(repoRoot, taskTempSegments, 'receipt');

after(() => cleanupRepoTempDir(repoRoot, fixtureRoot));

test('包资产身份从原 receipt 和 ABI 宏只读投影并拒绝陈旧字节', () => {
  const root = mkRepoTempDir(repoRoot, taskTempSegments, 'identity');
  try {
    writeFixtureFiles(root);
    writeFileSync(resolve(root, 'README.md'), '本目录为 Plan0048 原 receipt 身份投影测试独占夹具，结束后由本测试清理。\n');
    writeFileSync(resolve(root, 'cpp/runtime/ofsn_abi.h'),
      '#define OFSN_ABI_VERSION_MAJOR 65535\n#define OFSN_ABI_VERSION_MINOR 7\n#define OFSN_ABI_VERSION_PATCH 4294967295\n');
    const { receipt, path } = writeWasmArtifactReceipt('foundation', root);
    const before = readFileSync(path, 'utf8');
    assert.equal(typeof freshness.projectWasmAssetIdentity, 'function', '原 receipt owner 必须提供只读身份投影');
    const options = { packageIdentity: { name: '@openfsn/ofstd', version: '3.2.1' } };
    const identity = freshness.projectWasmAssetIdentity('foundation', root, options);
    assert.deepEqual(identity, { unit: 'foundation', packageName: '@openfsn/ofstd', packageVersion: '3.2.1',
      inputDigest: receipt.inputDigest, wasmSha256: receipt.outputs.files.find((item) => item.path.endsWith('.wasm')).sha256,
      wasmBytes: 5, expectedCAbi: '65535.7.4294967295' });
    assert.equal(readFileSync(path, 'utf8'), before, '投影不能重签或改写 receipt');
    writeFileSync(resolve(root, 'dist/wasm/foundation/foundation.wasm'), 'wrong');
    assert.throws(() => freshness.projectWasmAssetIdentity('foundation', root, options), /WASM 产物陈旧/u);
    writeFileSync(resolve(root, 'dist/wasm/foundation/foundation.wasm'), 'wasm\n');
    const wrongReceipt = JSON.parse(before);
    wrongReceipt.inputDigest = wrongReceipt.inputDigest.toUpperCase();
    writeFileSync(path, JSON.stringify(wrongReceipt));
    assert.throws(() => freshness.projectWasmAssetIdentity('foundation', root, options), /WASM 产物陈旧/u);
    writeFileSync(path, before);
    for (const [major, minor, patch] of [['65536', '0', '0'], ['1', '65536', '0'], ['1', '0', '4294967296'], ['01', '0', '0']]) {
      writeFileSync(resolve(root, 'cpp/runtime/ofsn_abi.h'),
        `#define OFSN_ABI_VERSION_MAJOR ${major}\n#define OFSN_ABI_VERSION_MINOR ${minor}\n#define OFSN_ABI_VERSION_PATCH ${patch}\n`);
      writeWasmArtifactReceipt('foundation', root);
      assert.throws(() => freshness.projectWasmAssetIdentity('foundation', root, options), /ABI/u);
    }
    assert.throws(() => freshness.projectWasmAssetIdentity('foundation', root,
      { packageIdentity: { name: '@openfsn/ofstd', version: '01.2.3' } }), /SemVer/u);
  } finally { cleanupRepoTempDir(repoRoot, root); }
});

test('WASM receipt 同时绑定 exports、IDL、Runtime 头和输出摘要', () => {
  writeFixtureFiles(fixtureRoot);
  const { receipt } = writeWasmArtifactReceipt('foundation', fixtureRoot);
  assert.equal(receipt.module, 'foundation');
  assert.equal(assertWasmArtifactFreshness('foundation', fixtureRoot).inputDigest, receipt.inputDigest);

  assert.ok(receipt.inputs.runtimeHeaders.files.some((file) => file.path === 'cpp/runtime/ofsn_authority.h'));
  for (const name of ['ofsn_status.h', 'ofsn_authority.h']) {
    const path = resolve(fixtureRoot, 'cpp/runtime', name);
    const before = readFileSync(path, 'utf8');
    writeFileSync(path, 'changed\n', 'utf8');
    assert.throws(
      () => assertWasmArtifactFreshness('foundation', fixtureRoot),
      /WASM 产物陈旧：module=foundation reason=IDL\/exports\.cmake\/Runtime 构建输入摘要漂移/u,
    );
    writeFileSync(path, before, 'utf8');
  }
});

test('WASM receipt 必须绑定模块 PAL、Native CMake 声明和 registry build-plan 输入', () => {
  const root = mkRepoTempDir(repoRoot, taskTempSegments, 'pal-inputs');
  try {
    writeFixtureFiles(root);
    writeWasmArtifactReceipt('foundation', root);

    for (const path of [
      'cpp/pal/foundation/wasm/provider.cpp',
      'cmake/ofsl-network-native-targets.cmake',
      'cmake/ofsl-native-module.cmake',
      'cmake/ofsl-native-plan.cmake',
      'cmake/ofsl-runtime-objects.cmake',
      'cmake/ofsl-policy-catalog.cmake',
      'scripts/generator/lib/native-runtime-catalog.mjs',
      'ofsl/registry/modules.json',
    ]) {
      const absolute = resolve(root, path);
      const before = readFileSync(absolute, 'utf8');
      writeFileSync(absolute, `${before}changed\n`, 'utf8');
      assert.throws(() => assertWasmArtifactFreshness('foundation', root), /WASM 产物陈旧/u, path);
      writeFileSync(absolute, before, 'utf8');
      writeWasmArtifactReceipt('foundation', root);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, root);
  }
});

test('缺少 receipt 必须提示唯一 WASM 构建入口', () => {
  const missingRoot = mkRepoTempDir(repoRoot, taskTempSegments, 'missing');
  try {
    assert.throws(
      () => assertWasmArtifactFreshness('foundation', missingRoot),
      /build-module-wasm\.mjs --module foundation/u,
    );
  } finally {
    cleanupRepoTempDir(repoRoot, missingRoot);
  }
});

function writeFixtureFiles(root) {
  const files = {
    'CMakeLists.txt': 'cmake\n',
    'cmake/ofsl-module.cmake': 'module\n',
    'cmake/ofsl-network-native-targets.cmake': 'network-native-targets\n',
    'cmake/ofsl-native-module.cmake': 'native-module\n',
    'cmake/ofsl-native-plan.cmake': 'native-plan\n',
    'cmake/ofsl-runtime-objects.cmake': 'runtime-objects\n',
    'cmake/ofsl-policy-catalog.cmake': 'policy-catalog\n',
    'scripts/generator/lib/native-runtime-catalog.mjs': 'catalog-resolver\n',
    'cmake/wasm.cmake': 'wasm\n',
    'ofsl/registry/modules.json': '{"modules":{"foundation":{}}}\n',
    'ofsl/registry/sdk-targets.json': '{"targets":[]}\n',
    'ofsl/idl/foundation/foundation.json': '{}\n',
    'dist/wasm/foundation/exports.cmake': 'set(OFSL_FOUNDATION_WASM_EXPORTS "_ofsn_status_name_get")\n',
    'dist/wasm/foundation/foundation.js': 'export default () => ({})\n',
    'dist/wasm/foundation/foundation.wasm': 'wasm\n',
    'cpp/runtime/ofsn_abi.h': 'abi\n',
    'cpp/runtime/ofsn_alloc.h': 'alloc\n',
    'cpp/runtime/ofsn_authority.h': 'authority\n',
    'cpp/runtime/ofsn_context.h': 'context\n',
    'cpp/runtime/ofsn_policy.h': 'policy\n',
    'cpp/runtime/ofsn_random.h': 'random\n',
    'cpp/runtime/ofsn_status.h': 'status\n',
    'cpp/runtime/ofsn_runtime.cpp': 'runtime\n',
    'cpp/pal/foundation/wasm/provider.cpp': 'provider\n',
  };
  for (const [path, content] of Object.entries(files)) {
    const absolute = resolve(root, path);
    mkdirSync(resolve(absolute, '..'), { recursive: true });
    writeFileSync(absolute, content, 'utf8');
  }
  assert.equal(readFileSync(resolve(root, 'dist/wasm/foundation/foundation.wasm'), 'utf8'), 'wasm\n');
}
