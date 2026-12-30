import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { readJson, validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const outputRoot = mkRepoTempDir(repoRoot, ['tests', 'generator-direct-status'], 'rejected-binding');
const moduleSchema = readJson('ofsl/schema/modules.v1.schema.json');
const moduleRegistry = readJson('ofsl/registry/modules.json');

after(() => cleanupRepoTempDir(repoRoot, outputRoot));

test('registry 只允许 generated_core_anchor，direct_status 与 method_value 均不得成为模块 binding', () => {
  assert.deepEqual(moduleSchema.$defs.moduleEntry.properties.coreBinding, {
    const: 'generated_core_anchor',
  });

  for (const unsupported of ['direct_status', 'method_value']) {
    const candidate = structuredClone(moduleRegistry);
    candidate.modules.crypto_primitives.coreBinding = unsupported;
    assert.notDeepEqual(validateJsonAgainstSchema(candidate, moduleSchema), [],
      `${unsupported} 不得通过模块 registry schema`);
  }
  assert.ok(Object.entries(moduleRegistry.modules)
    .filter(([, profile]) => /^2\./u.test(readJson(profile.idl).idlVersion))
    .every(([, profile]) => profile.coreBinding === 'generated_core_anchor'),
  '所有当前 IDL profile 必须显式选择唯一的 generated_core_anchor binding');
});

test('buildEmitContext 拒绝 direct_status/method_value/缺省 binding，不建立可渲染上下文', () => {
  const idl = readJson('ofsl/idl/crypto_primitives/crypto_primitives.json');
  for (const coreBinding of ['direct_status', 'method_value', undefined]) {
    const failures = [];
    const context = buildEmitContext({
      idl,
      requestedModuleName: 'crypto_primitives',
      sdkSurface: 'CryptoPrimitives',
      sdkTargetIds: [],
      ...(coreBinding === undefined ? {} : { coreBinding }),
    }, failures);
    assert.equal(context, null, `${coreBinding ?? 'missing'} binding 必须 fail-closed`);
    assert.ok(failures.some((failure) => failure.includes('generated_core_anchor')),
      `${coreBinding ?? 'missing'} binding 错误必须指出唯一允许的 binding`);
  }
});

test('程序化 Generator 收到 direct_status 时 fail-closed 且不写产物', () => {
  const result = runGenerator({
    outputRoot,
    jobs: [{
      moduleName: 'crypto_primitives',
      idlPath: resolve(repoRoot, 'ofsl/idl/crypto_primitives/crypto_primitives.json'),
      sdkSurface: 'CryptoPrimitives',
      sdkTargetIds: ['ts', 'cpp_sdk'],
      deliveryProfile: 'test_fixture',
      coreBinding: 'direct_status',
    }],
  });
  assert.ok(result.failures.some((failure) => failure.includes('generated_core_anchor')));
  assert.deepEqual(readdirSync(outputRoot), [], '非法 binding 不得写入 C ABI 或 SDK 产物');
});
