import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { test } from 'node:test';

import { cleanupRepoTempDir, mkRepoTempDir } from './temp-root.mjs';
import { repoRoot, runModuleMatrix, runNodeScript } from './matrix-runner.mjs';
import { createOfslOutputLayoutBinding, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runCommandResult } from './run-command.mjs';

test('matrix adapter 截止预算在读取 manifest 或构建前拒绝非法值', async () => {
  for (const value of ['', '0', '-1', '1.5', 'NaN', 'Infinity', '2147483648']) {
    await assert.rejects(
      () => runModuleMatrix(resolve(repoRoot, 'temp/nonexistent-deadline-manifest'), {
        argv: [`--adapter-deadline-ms=${value}`],
      }),
      /adapter-deadline-ms.*正整数/u,
    );
  }
  await assert.rejects(
    () => runModuleMatrix(resolve(repoRoot, 'temp/nonexistent-deadline-manifest'), {
      argv: ['--adapter-deadline-ms'],
    }),
    /adapter-deadline-ms.*正整数/u,
  );
});

test('runNodeScript 使用有界缓冲接收超过默认上限的构建输出', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['matrix-runner'], 'build-output-budget');
  try {
    const script = resolve(fixtureRoot, 'large-output.mjs');
    const outputSize = 2 * 1024 * 1024;
    writeFileSync(script, [
      `process.stdout.write('x'.repeat(${outputSize}));`,
      `process.stderr.write('y'.repeat(${outputSize}));`,
      '',
    ].join('\n'), 'utf8');

    const result = runNodeScript(relative(repoRoot, script));
    assert.equal(result.error, undefined);
    assert.equal(result.stdout.length, outputSize);
    assert.equal(result.stderr.length, outputSize);
  } finally {
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});

test('正式 matrix 入口透传一次性有限 adapter 截止，允许真实子进程响应超过默认预算', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'matrix'], 'adapter-deadline');
  try {
    const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/composite/matrix.fixture.manifest.json'), 'utf8'));
    manifest.tier1 = ['deadline-fixture'];
    manifest.tier2 = [];
    manifest.suites = ['deadline'];
    manifest.sequential = true;
    const adapter = resolve(fixtureRoot, 'adapter.mjs');
    manifest.localAdapters = { 'deadline-fixture': adapter };
    mkdirSync(resolve(fixtureRoot, 'vectors'));
    writeFileSync(resolve(fixtureRoot, 'matrix.manifest.json'), JSON.stringify(manifest));
    const call = { tags: ['fixture'], method: 'maybeProfile', input: { args: { profile: {} } },
      context: { permissions: ['composite.maybe_profile'] }, expect: { null: true } };
    writeFileSync(resolve(fixtureRoot, 'vectors/deadline.json'), JSON.stringify([
      { id: 'first', ...call }, { id: 'second', ...call },
    ]));
    const server = `process.stdin.setEncoding('utf8');
let input = '';
process.stdin.on('data', chunk => {
  input += chunk;
  while (input.includes('\\n')) {
    input = input.slice(input.indexOf('\\n') + 1);
    setTimeout(() => process.stdout.write('{"ok":true,"json":null}\\n'), 650);
  }
});`;
    writeFileSync(adapter, `import assert from 'node:assert/strict';
import { createPersistentSubprocessJsonInvoker } from ${JSON.stringify(new URL('./adapters/subprocess-json.mjs', import.meta.url).href)};
export function createAdapter(ctx) {
  assert.ok(Number.isFinite(ctx.deadline) && ctx.deadline > Date.now());
  const deadline = ctx.deadline;
  globalThis.deadlineObservations.push(deadline);
  const invoker = createPersistentSubprocessJsonInvoker({ executable: process.execPath,
    args: ['-e', ${JSON.stringify(server)}], cwd: process.cwd(), moduleName: 'composite', deadline });
  return { async invoke(method, input, vector) {
    globalThis.deadlineObservations.push(ctx.deadline);
    assert.equal(ctx.deadline, deadline);
    return invoker.invoke(method, input, vector);
  }, close: () => invoker.close() };
}
export function destroyAdapter(handle) { return handle.close(); }
`);
    const script = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runModuleMatrix } from ${JSON.stringify(new URL('./matrix-runner.mjs', import.meta.url).href)};
globalThis.deadlineObservations = [];
await runModuleMatrix(${JSON.stringify(fixtureRoot)}, { argv: ['--adapter-deadline-ms=10000'] });
test('核对两个真实响应共享相同截止', () => {
  assert.equal(globalThis.deadlineObservations.length, 3);
  assert.equal(new Set(globalThis.deadlineObservations).size, 1);
});
`;
    const child = runCommandResult(process.execPath, ['--input-type=module', '-e', script], {
      cwd: repoRoot, timeout: 30000, maxBuffer: 1024 * 1024,
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    assert.match(child.stdout, /核对两个真实响应共享相同截止/u);
  } finally {
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});

test('runModuleMatrix 保留 OFSTD layout 参数值并转发给 check-matrix', async () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['runner-layout'], 'ofstd-forward');
  const previousBinding = process.env.OPENFSN_OFSL_OUTPUT_LAYOUT;
  try {
    // 独立夹具绑定自己的输出根，避免继承 CI 候选布局造成无关的冲突。
    process.env.OPENFSN_OFSL_OUTPUT_LAYOUT = JSON.stringify(createOfslOutputLayoutBinding(
      resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: fixtureRoot, mode: 'development' }),
    ));
    writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录由 matrix-runner focused test 创建并在测试结束时清理。\n', 'utf8');
    const manifestFile = resolve(fixtureRoot, 'runner-layout.matrix.manifest.json');
    writeFileSync(manifestFile, JSON.stringify({ module: 'foundation', execution: 'ofstd' }), 'utf8');

    await assert.rejects(
      () => runModuleMatrix(resolve(repoRoot, 'tests/modules/ofstd'), {
        manifestFile,
        argv: [
          'ofstd',
          '--output-root', fixtureRoot,
          '--mode', 'development',
          '--suite=runner-layout-invalid-suite',
        ],
      }),
      /未知 OFSTD suite: runner-layout-invalid-suite/,
    );
  } finally {
    if (previousBinding === undefined) delete process.env.OPENFSN_OFSL_OUTPUT_LAYOUT;
    else process.env.OPENFSN_OFSL_OUTPUT_LAYOUT = previousBinding;
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});
