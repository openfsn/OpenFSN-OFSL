import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStepResult, normalizeToolchainEnvironment, runOfstdBindingSteps } from './run-ofstd-bindings.mjs';

test('bindings 步骤串行消费共享生成源码', async () => {
  const events = [];
  const observedSteps = [];
  let active = 0;
  let maxActive = 0;

  const results = await runOfstdBindingSteps(async (step) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    events.push(`start:${step.name}`);
    observedSteps.push({
      name: step.name,
      script: step.script,
      args: step.args ?? [],
      kind: step.kind,
      timeout: step.timeout,
    });
    await new Promise((resolve) => setImmediate(resolve));
    events.push(`end:${step.name}`);
    active -= 1;
    return { step: step.name, passed: true };
  });

  assert.equal(maxActive, 1);
  assert.deepEqual(events, [
    'start:typed-public-surface', 'end:typed-public-surface',
    'start:ts-sdk-wasm-parity', 'end:ts-sdk-wasm-parity',
    'start:cpp-sdk-native-core', 'end:cpp-sdk-native-core',
  ]);
  assert.deepEqual(observedSteps, [
    {
      name: 'typed-public-surface',
      script: 'tests/ofstd/v2/check-ofstd-binding-surface.mjs',
      args: [],
      kind: 'contract',
      timeout: 60_000,
    },
    {
      name: 'ts-sdk-wasm-parity',
      script: 'tests/ofstd/wasm/check-parity.mjs',
      args: ['--build'],
      kind: 'shared-vectors',
      timeout: 1_800_000,
    },
    {
      name: 'cpp-sdk-native-core',
      script: 'tests/ofstd/v2/check-cpp-sdk-bindings.mjs',
      args: [],
      kind: 'native-binding',
      timeout: 300_000,
    },
  ]);
  assert.deepEqual(results, [
    { step: 'typed-public-surface', passed: true },
    { step: 'ts-sdk-wasm-parity', passed: true },
    { step: 'cpp-sdk-native-core', passed: true },
  ]);
});

test('bindings 子进程收据完整分流较长 stdout、stderr 与失败信息', () => {
  const stdout = JSON.stringify({ payload: 'x'.repeat(13_000) });
  const stderr = '[OFSL contract check] 诊断信息';
  const error = '子进程退出码 1';
  const receipt = createStepResult({ name: 'ts-sdk-wasm-parity', kind: 'shared-vectors' }, 10, 1, {
    stdout,
    stderr,
    error,
  });

  assert.equal(receipt.step, 'ts-sdk-wasm-parity');
  assert.equal(receipt.status, 1);
  assert.equal(receipt.stdout, stdout);
  assert.equal(receipt.stderr, stderr);
  assert.equal(receipt.error, error);
});

test('双GLOBAL来源不要求未使用的逻辑工具根存在，仍规范为绝对路径', () => {
  const { environment, sourceRoot } = toolchainFixture();
  const missingRoot = environment.OPENFSN_MANAGED_TOOLS_ROOT;
  assert.equal(existsSync(resolve(sourceRoot, missingRoot)), false);
  assert.doesNotThrow(() => normalizeToolchainEnvironment(environment));
  assert.equal(environment.OPENFSN_MANAGED_TOOLS_ROOT, resolve(sourceRoot, missingRoot));
  for (const name of actualToolchainPaths) assert.equal(environment[name], resolve(sourceRoot, environment[name]));
  assert.equal(existsSync(environment.OPENFSN_MANAGED_TOOLS_ROOT), false);
});

test('非双GLOBAL或来源缺失仍拒绝不存在的受管工具根', () => {
  for (const [typescript, emscripten] of [
    ['SOURCE_TEMP', 'GLOBAL'], ['GLOBAL', 'SOURCE_TEMP'],
    [undefined, 'GLOBAL'], ['GLOBAL', undefined], [undefined, undefined], ['unknown', 'GLOBAL'],
  ]) {
    const { environment } = toolchainFixture();
    environment.OPENFSN_TYPESCRIPT_SOURCE = typescript;
    environment.OPENFSN_EMSCRIPTEN_SOURCE = emscripten;
    assert.throws(() => normalizeToolchainEnvironment(environment), /OPENFSN_MANAGED_TOOLS_ROOT 路径不存在/u);
  }
});

test('双GLOBAL仍逐项拒绝不存在的实际工具及Source路径', () => {
  for (const name of actualToolchainPaths) {
    const { environment, sourceRoot } = toolchainFixture();
    environment[name] = resolve(sourceRoot, environment.OPENFSN_MANAGED_TOOLS_ROOT, name);
    assert.throws(() => normalizeToolchainEnvironment(environment),
      (error) => error.message.startsWith(name + ' 路径不存在：'));
  }
});

const actualToolchainPaths = ['EMSDK', 'EMCC', 'EMXX', 'OPENFSN_TYPESCRIPT_ROOT',
  'OPENFSN_TYPESCRIPT_TSC', 'OPENFSN_SOURCE_REPO_ROOT'];

function toolchainFixture() {
  const sourceRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
  const parent = resolve(sourceRoot, 'temp/p50-s46-global-tools-fix-20261027/fixtures/bindings');
  mkdirSync(parent, { recursive: true });
  const folder = mkdtempSync(resolve(parent, 'paths-'));
  writeFileSync(resolve(folder, 'README.md'), '仅供normalizer存在性断言的合成路径，不代表真实工具身份。\n', { flag: 'wx' });
  const emsdk = resolve(folder, 'emsdk');
  const typescript = resolve(folder, 'typescript');
  mkdirSync(emsdk);
  mkdirSync(typescript);
  for (const file of [resolve(emsdk, 'emcc'), resolve(emsdk, 'emxx'), resolve(typescript, 'tsc')]) {
    writeFileSync(file, '合成存在性夹具\n', { flag: 'wx' });
  }
  return { sourceRoot, environment: {
    OPENFSN_TYPESCRIPT_SOURCE: 'GLOBAL', OPENFSN_EMSCRIPTEN_SOURCE: 'GLOBAL',
    EMSDK: relative(sourceRoot, emsdk), EMCC: relative(sourceRoot, resolve(emsdk, 'emcc')),
    EMXX: relative(sourceRoot, resolve(emsdk, 'emxx')),
    OPENFSN_TYPESCRIPT_ROOT: relative(sourceRoot, typescript),
    OPENFSN_TYPESCRIPT_TSC: relative(sourceRoot, resolve(typescript, 'tsc')),
    OPENFSN_SOURCE_REPO_ROOT: sourceRoot,
    OPENFSN_MANAGED_TOOLS_ROOT: relative(sourceRoot, resolve(folder, 'absent-managed-tools')),
  } };
}
