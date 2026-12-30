import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPersistentSubprocessJsonInvoker } from './adapters/subprocess-json.mjs';

const fixture = String.raw`
if (process.env.OFSL_STARTUP_TEST_PID_LOG) require('node:fs').appendFileSync(
  process.env.OFSL_STARTUP_TEST_PID_LOG,
  JSON.stringify({ pid: process.pid, ppid: process.ppid, started: new Date().toISOString() }) + '\n');
const args = process.argv.slice(1);
const nonce = args.find((arg) => arg.startsWith('--matrix-startup-ready='))?.split('=')[1];
const mode = args.find((arg) => arg.startsWith('--mode='))?.split('=')[1];
const delay = Number(args.find((arg) => arg.startsWith('--delay='))?.split('=')[1] ?? 0);
let ready = false;
let early = false;
let buffer = '';
const frame = { protocol: 'ofsl.matrix.startupReady', version: 1, module: 'fixture', nonce };
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  early ||= !ready;
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const request = JSON.parse(buffer.slice(0, index));
    buffer = buffer.slice(index + 1);
    if (mode === 'silent') continue;
    if (mode === 'late') {
      process.stdout.write(JSON.stringify(frame) + '\n');
      continue;
    }
    const respond = () => process.stdout.write(JSON.stringify({ ok: true, json: {
      early, method: request.method, input: request.input, pid: process.pid,
    } }) + '\n');
    if (ready) respond();
    else setTimeout(respond, delay);
  }
});
process.stdin.on('end', () => process.exit(0));
if (mode !== 'never') setTimeout(() => {
  ready = true;
  if (mode === 'nonce') frame.nonce = '0'.repeat(32);
  if (mode === 'module') frame.module = 'foreign';
  if (mode === 'version') frame.version = 2;
  if (mode === 'extra') frame.extra = true;
  if (mode === 'business') {
    process.stdout.write(JSON.stringify({ ok: true, json: frame }) + '\n');
  } else if (mode === 'malformed') {
    process.stdout.write('{bad}\n');
  } else if (mode === 'utf8') {
    process.stdout.write(Buffer.from([0xff, 0x0a]));
  } else if (mode === 'eof') {
    process.stdout.end(() => process.exit(0));
  } else if (mode === 'exit') {
    process.exit(0);
  } else {
    const line = JSON.stringify(frame) + '\n';
    process.stdout.write(mode === 'duplicate' ? line + line : line);
  }
}, delay);
`;

function createFixture(mode, delay = 0, options = {}) {
  return createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', fixture, '--', `--mode=${mode}`, `--delay=${delay}`],
    cwd: process.cwd(),
    moduleName: 'fixture',
    startupReady: true,
    ...options,
  });
}

async function assertClosed(invoker) {
  const cleanup = await invoker.close();
  assert.equal(cleanup.childClosed, true);
  assert.equal(cleanup.pending, 0);
}

test('慢启动超过500ms及原5000ms时等待真实ready才发送业务请求', async () => {
  for (const delay of [800, 6000]) {
    const invoker = createFixture('echo', delay);
    try {
      const result = await invoker.invoke('echo', new Uint8Array([0x42]));
      assert.deepEqual({ ...result, pid: 0 }, { early: false, method: 'echo', input: '42', pid: 0 });
      assert.ok(result.pid > 0);
    } finally {
      await assertClosed(invoker);
    }
  }
});

test('ready后无响应仍按原500ms锁存并关闭child', async () => {
  const invoker = createFixture('silent', 650);
  let first;
  try {
    await assert.rejects(invoker.invoke('echo', new Uint8Array()), (error) => {
      first = error;
      return /默认 persistent request deadline \(500ms\)/.test(error.message);
    });
    await assert.rejects(invoker.invoke('again', new Uint8Array()), (error) => error === first);
  } finally {
    await assertClosed(invoker);
  }
});

test('startup不就绪按独立15000ms上限锁存', async () => {
  const invoker = createFixture('never');
  const started = Date.now();
  let first;
  try {
    await assert.rejects(invoker.invoke('echo', new Uint8Array()), (error) => {
      first = error;
      return /startup.*15000ms/.test(error.message);
    });
    assert.ok(Date.now() - started >= 14500, 'startup 不得在原5000ms上限提前失败');
    assert.ok(Date.now() - started < 17000, 'startup 必须在15000ms上限后的有界窗口内失败');
    await assert.rejects(invoker.invoke('again', new Uint8Array()), (error) => error === first);
  } finally {
    await assertClosed(invoker);
  }
});

test('非法或错序ready帧统一锁存并清理', async (t) => {
  const expectedErrors = {
    nonce: /startup ready 控制帧无效/,
    module: /startup ready 控制帧无效/,
    version: /startup ready 控制帧无效/,
    extra: /startup ready 控制帧无效/,
    business: /startup ready 控制帧无效/,
    malformed: /startup ready 输出非 JSON/,
    utf8: /stdout 包含非法 UTF-8/,
    duplicate: /没有对应请求/,
    late: /响应异常/,
    eof: /EOF|提前退出/,
    exit: /EOF|提前退出/,
  };
  for (const [mode, expectedError] of Object.entries(expectedErrors)) {
    await t.test(mode, async () => {
      const invoker = createFixture(mode);
      let first;
      try {
        await assert.rejects(invoker.invoke('echo', new Uint8Array()), (error) => {
          first = error;
          return expectedError.test(error.message);
        });
        await assert.rejects(invoker.invoke('again', new Uint8Array()), (error) => error === first);
      } finally {
        await assertClosed(invoker);
      }
    });
  }
});

test('未启用startup协议仍拒绝无请求控制帧', async () => {
  const invoker = createFixture('echo', 0, { startupReady: false });
  try {
    await assert.rejects(invoker.invoke('echo', new Uint8Array()), /没有对应请求|响应异常/);
  } finally {
    await assertClosed(invoker);
  }
});

test('starting中close结算所有等待者且无遗留child', async () => {
  const invoker = createFixture('never');
  const outcome = assert.rejects(invoker.invoke('echo', new Uint8Array()), /已关闭/);
  await assertClosed(invoker);
  await outcome;
});

test('startup不延长显式全局deadline，过期后拒绝发送', async () => {
  for (const delay of [0, 800]) {
    const started = Date.now();
    const invoker = createFixture('silent', delay, { deadline: started + 250 });
    let first;
    try {
      await assert.rejects(invoker.invoke('echo', new Uint8Array()), (error) => {
        first = error;
        return /全局 deadline/.test(error.message);
      });
      assert.ok(Date.now() - started < 2000, 'startup 不得延长显式全局deadline');
      await assert.rejects(invoker.invoke('again', new Uint8Array()), (error) => error === first);
    } finally {
      await assertClosed(invoker);
    }
  }
});
