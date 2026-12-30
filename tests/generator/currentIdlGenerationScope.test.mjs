import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { resolveEmitJobs, runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { loadIdl } from '../../scripts/generator/lib/load-idl.mjs';
import { listCurrentIdlModuleNames } from '../../scripts/generator/load-sdk-targets.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const outputRoot = mkRepoTempDir(repoRoot, ['tests', 'generator-current-idl'], 'legacy-v1-cli');

after(() => cleanupRepoTempDir(repoRoot, outputRoot));

test('all-modules 包含已迁入 V2 的模块且 Composite tombstone 不形成产品 API', () => {
  const failures = [];
  const jobs = resolveEmitJobs({ allModules: true }, failures);
  assert.deepEqual(failures, []);
  assert.deepEqual(jobs.map((job) => job.moduleName), listCurrentIdlModuleNames());
  for (const moduleName of ['composite', 'storage', 'language']) {
    assert.ok(jobs.some((job) => job.moduleName === moduleName), `${moduleName} 必须进入当前 V2 scope`);
  }

  const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
  for (const job of jobs) {
    const idl = JSON.parse(readFileSync(resolve(repoRoot, job.idlPath), 'utf8'));
    assert.match(idl.idlVersion, /^2\./u, `${job.moduleName} 必须使用当前 IDL schema`);

    if (job.moduleName === 'composite') {
      const functions = Object.values(idl.services ?? {})
        .flatMap((service) => Object.values(service.functions ?? {}));
      assert.ok(functions.length > 0, 'Composite 删除记录必须保留为显式 tombstone');
      assert.ok(functions.every((fn) => fn.action === 'delete'), 'Composite 产品面只能保留 delete tombstone');
      assert.ok(functions.every((fn) => fn.cSymbol === null
        && fn.publicOwner === null
        && fn.publicSubject === null
        && fn.publicVerb === null
        && fn.publicMethod === null), 'Composite tombstone 不得声明产品符号或 SDK 方法');

      const contextFailures = [];
      const context = buildEmitContext({
        idl,
        requestedModuleName: job.moduleName,
        sdkSurface: registry.modules[job.moduleName].sdkSurface,
        sdkTargetIds: registry.modules[job.moduleName].sdkTargets,
        deliveryProfile: 'module',
        coreBinding: registry.modules[job.moduleName].coreBinding,
      }, contextFailures);
      assert.deepEqual(contextFailures, []);
      assert.deepEqual(context.functions, [], 'Composite tombstone 不得进入公开 C ABI/SDK 投影');
      assert.deepEqual(context.generatedCoreAnchorBindings, [], 'Composite tombstone 不需要 Core anchor');
    }
  }
});

test('production --module/--idl 拒绝 frozen schema 1 并且不产出旧 ABI projection', () => {
  const legacyIdlPath = 'baseline/idl/0.1.0/crypto.json';
  const result = spawnSync(process.execPath, [
    'scripts/generator/generate-from-idl.mjs',
    '--module', 'crypto',
    legacyIdlPath,
    '--out-dir', outputRoot,
  ], {
    cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 30_000, maxBuffer: 1024 * 1024,
    env: createOfslOutputLayoutEnvironment(resolveOfslOutputLayout({
      sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode: 'development',
    })),
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

  assert.notEqual(result.status, 0, 'module delivery 必须拒绝历史 schema');
  assert.match(output, /explicit IDL schema 2\.0\.0 \/ 2\.1\.0/u);
  assert.deepEqual(readdirSync(outputRoot), [], '拒绝历史 schema 前不得写入 ABI projection');
});

test('schema 1 在所有加载与上下文入口 fail-closed，包括 test_fixture', () => {
  const idlPath = 'baseline/idl/0.1.0/crypto.json';
  const idl = JSON.parse(readFileSync(resolve(repoRoot, idlPath), 'utf8'));
  for (const deliveryProfile of ['module', 'test_fixture']) {
    const failures = [];
    assert.equal(loadIdl(idlPath, failures, { deliveryProfile }), null,
      `${deliveryProfile} 不得加载 frozen schema`);
    assert.ok(failures.some((failure) => failure.includes('explicit IDL schema 2.0.0 / 2.1.0')),
      `${deliveryProfile} 必须报告 schema 版本拒绝`);
  }

  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'crypto',
    sdkSurface: 'Crypto',
    sdkTargetIds: ['ts'],
    deliveryProfile: 'test_fixture',
  }, failures);
  assert.equal(context, null, '直接上下文入口不得生成旧 ABI 语义');
  assert.ok(failures.some((failure) => failure.includes('explicit IDL schema 2.0.0 / 2.1.0')));

  for (const options of [
    { moduleName: 'crypto', idlPath },
    { idlPath },
  ]) {
    const jobFailures = [];
    assert.deepEqual(resolveEmitJobs(options, jobFailures), []);
    assert.ok(jobFailures.some((failure) => failure.includes('explicit IDL schema 2.0.0 / 2.1.0')));
  }
});

test('显式 frozen schema 在 resolveEmitJobs 与程序化入口都拒绝且不写产物', () => {
  const idlPath = 'baseline/idl/0.1.0/crypto.json';
  const resolutionFailures = [];
  const jobs = resolveEmitJobs({ moduleName: 'crypto', idlPath }, resolutionFailures);
  assert.deepEqual(jobs, [], 'frozen schema 不得进入任何 Generator scope');
  assert.ok(resolutionFailures.some((failure) => failure.includes('explicit IDL schema 2.0.0 / 2.1.0')));

  const output = mkRepoTempDir(repoRoot, ['tests', 'generator-current-idl'], 'programmatic-schema1');
  try {
    const result = runGenerator({
      outputRoot: output,
      jobs: [{
        moduleName: 'crypto',
        idlPath: resolve(repoRoot, idlPath),
        sdkSurface: 'Crypto',
        sdkTargetIds: ['ts'],
        deliveryProfile: 'test_fixture',
      }],
    });
    assert.ok(result.failures.some((failure) => failure.includes('explicit IDL schema 2.0.0 / 2.1.0')));
    assert.deepEqual(readdirSync(output), [], 'schema 拒绝后不得写入任何 ABI/SDK 产物');
  } finally {
    cleanupRepoTempDir(repoRoot, output);
  }
});
