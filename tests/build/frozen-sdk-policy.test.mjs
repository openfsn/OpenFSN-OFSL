import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  expandTemplatesForModule,
  loadModulesRegistry,
  loadSdkTargetsRegistry,
  resolveModuleSdkTargetIds,
} from '../../scripts/generator/load-sdk-targets.mjs';
import { parseCli, resolveEmitJobs } from '../../scripts/generator/generate-from-idl.mjs';
import { cleanGenerated } from '../../scripts/clean/clean-generated.mjs';

const activeTargets = ['ts', 'cpp_sdk'];
const frozenTargets = [];

test('SDK registry 只注册 active targets，frozen 集合为空', () => {
  const registry = loadSdkTargetsRegistry();
  assert.deepEqual(registry.targets.map(({ id }) => id), activeTargets);
  assert.deepEqual(
    Object.fromEntries(registry.targets.map(({ id, supportStatus }) => [id, supportStatus])),
    {
      ts: 'active',
      cpp_sdk: 'active',
    },
  );
  assert.deepEqual(registry.targets.filter(({ supportStatus }) => supportStatus === 'frozen'), frozenTargets);
  assert.equal(Object.hasOwn(registry.templateGroups, 'node_sdk'), false);
  assert.equal(Object.hasOwn(registry.templateGroups, 'foundation_node'), false);
});

test('模块、组合与默认 matrix 只选择 active target', () => {
  const registry = loadModulesRegistry();
  const cppOnlyUnits = new Set(['filesystem_watch', 'filesystem_lock', 'filesystem_acl']);
  for (const [name, profile] of Object.entries({
    ...registry.modules,
    ...registry.sdkCompositions,
  })) {
    assert.deepEqual(profile.sdkTargets, activeTargets, `${name}.sdkTargets`);
    assert.deepEqual(profile.matrix.tier1, cppOnlyUnits.has(name) ? ['cpp'] : ['wasm', 'cpp'], `${name}.matrix.tier1`);
    assert.deepEqual(profile.matrix.tier2, [], `${name}.matrix.tier2`);
  }
});

test('matrix scaffold 默认只写 active wasm/cpp target', () => {
  const source = readFileSync(new URL('../../scripts/matrix/init-module.mjs', import.meta.url), 'utf8');
  assert.match(source, /tier1:\s*\[\.\.\.profile\.matrix\.tier1\]/);
  assert.match(source, /loadModulesRegistry\(\)\.modules\?\.\[moduleName\]/);
  assert.doesNotMatch(source, /tier1:\s*\[(?:'|\")wasm/);
});

test('matrix scaffold 拒绝未知与路径型模块名且不写盘', () => {
  const script = fileURLToPath(new URL('../../scripts/matrix/init-module.mjs', import.meta.url));
  for (const moduleName of ['unknown-module', '../escape', 'ofstd']) {
    const result = spawnSync(process.execPath, [script, moduleName], {
      encoding: 'utf8',
      shell: false,
      windowsHide: true,
    });
    assert.notEqual(result.status, 0, moduleName);
    assert.match(`${result.stdout}\n${result.stderr}`, /未知 registry 模块/, moduleName);
  }
});

test('Generator 仅展开 active templates 且不再接受 include-frozen', () => {
  const failures = [];
  assert.deepEqual(resolveModuleSdkTargetIds('numeric', failures), activeTargets);
  assert.throws(() => parseCli(['--include-frozen']), /unsupported generator option --include-frozen/u);
  const defaultOutputs = expandTemplatesForModule({ moduleName: 'numeric', failures }).map(([, output]) => output);
  assert.equal(failures.length, 0, failures.join('\n'));
  assert.equal(defaultOutputs.some((path) => /dist\/(?:node|php|java|python)\//.test(path)), false);
});

test('Generator 的 crypto_primitives job 只使用 active targets 与当前 IDL', () => {
  const failures = [];
  const [job] = resolveEmitJobs({ moduleName: 'crypto_primitives' }, failures);
  assert.deepEqual(failures, []);
  assert.equal(job.idlPath, 'ofsl/idl/crypto_primitives/crypto_primitives.json');
  const idl = JSON.parse(readFileSync(new URL('../../ofsl/idl/crypto_primitives/crypto_primitives.json', import.meta.url), 'utf8'));
  assert.equal(idl.idlVersion, '2.1.0', 'IDL schema 版本保持独立于公开 C API 世代');
  assert.deepEqual(job.sdkTargetIds, activeTargets);
});

test('默认 npm 与 full CI 入口不再暴露或调用冻结语言命令', () => {
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  for (const name of [
    'build:node',
    'build:node:all',
    'prebuild:sdk',
    'test:crypto-batch1',
    'test:crypto',
    'test:crypto-symmetric',
    'test:node-native-delivery',
    'ci:plan0017',
    'export:smoke',
    'export:smoke:copy',
    'repro:smoke:offline',
    'test:ofstd-memory-resource',
  ]) assert.equal(packageJson.scripts[name], undefined, `${name} 必须从默认命令表移除`);

  const ciSource = readFileSync(new URL('../../scripts/ci/ofsl-ci.mjs', import.meta.url), 'utf8');
  const fullStages = ciSource.slice(
    ciSource.indexOf('const FULL_STAGES = ['),
    ciSource.indexOf('\n];', ciSource.indexOf('const FULL_STAGES = [')),
  );
  assert.doesNotMatch(fullStages, /node|php|java|python/i);
});

test('统一生成清理不得删除受管 release 证据', () => {
  assert.equal(cleanGenerated({ dryRun: true }).includes('reports'), false);
});
