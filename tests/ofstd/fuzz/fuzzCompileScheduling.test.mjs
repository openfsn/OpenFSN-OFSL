import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { loadFuzzManifest, runOfstdFuzz } from '../../../scripts/release/ofstd-fuzz.mjs';

test('fuzz 复用有界编译调度并保留失败分类、全局期限与清理', async (t) => {
  const root = mkRepoTempDir(resolve('.'), ['tests', 'ofstd', 'fuzz-scheduling'], 'fake-');
  t.after(() => cleanupRepoTempDir(resolve('.'), root));
  writeFileSync(join(root, 'README.md'), '# fuzz 编译调度夹具\n\n本次测试独占的 fake compiler、参数日志与 PID 记录，结束后清理。\n');
  const fake = join(root, 'compiler.mjs');
  writeFileSync(fake, `import { appendFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(process.env.FUZZ_FAKE_LOG, JSON.stringify({ pid: process.pid, args }) + '\\n');
if (args.includes('-c')) {
  setTimeout(() => { console.error('受控 fake TU 编译失败'); process.exit(23); }, 30);
} else { writeFileSync(args[args.indexOf('-o') + 1], ''); }
`);
  const logPath = join(root, 'commands.jsonl');
  const toolchainOverride = { available: true, emxx: process.execPath, emxxPrefixArgs: [fake],
    node: process.execPath, env: { ...process.env, FUZZ_FAKE_LOG: logPath } };
  assert.equal(loadFuzzManifest().globalDeadlineMs, 120_000, '既有编译+运行共享全局预算不得增加');
  const failure = await runOfstdFuzz({ sanitizer: 'asan-ubsan', deadlineMs: 10_000, toolchainOverride });
  assert.equal(failure.status, 'failed');
  assert.equal(failure.blocking.code, 'TEST_MATRIX_FAILED');
  assert.match(failure.summary, /stage=compile code=COMPILER_FAILED elapsedMs=\d+ requestedTimeoutMs=400000 effectiveTimeoutMs=\d+ exit=23/);
  assert.match(failure.summary, /受控 fake TU 编译失败/);
  const commands = readFileSync(logPath, 'utf8').trim().split(/\r?\n/).map(JSON.parse);
  assert.ok(commands.length >= 1 && commands.length <= 4, '首批失败后不得继续调度其余 TU');
  assert.ok(commands.every(({ args }) => args.includes('-c')), '编译失败不得链接');
  const compileDirectory = resolve(commands[0].args[commands[0].args.indexOf('-o') + 1], '..', '..');
  assert.equal(existsSync(compileDirectory), false, '等待 helper 清理完进程树后须删除本次 fuzz 目录');
  for (const { pid } of commands) {
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, '失败后不得残留 fake compiler');
  }
  const probe = await runOfstdFuzz({ deadlineMs: 1, timeoutProbe: true, toolchainOverride });
  assert.equal(probe.status, 'blocked');
  assert.equal(probe.blocking.code, 'ENVIRONMENT_BLOCKED');
  assert.match(probe.summary, /真实子进程 timeout 已终止/);
  assert.ok(existsSync(root), '不得清理调用方拥有的其它临时目录');
});
