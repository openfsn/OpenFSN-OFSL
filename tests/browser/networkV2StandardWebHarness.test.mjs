import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import test from 'node:test';
import { configureBrowserTempEnvironment, createFixtureSocketLifecycle } from './networkV2StandardWebHarness.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');

test('Network V2 browser harness 将 Playwright 临时目录约束在仓内 temp', () => {
  const environment = { TEMP: 'C:\\external-temp', TMP: 'C:\\external-temp' };
  const tempRoot = configureBrowserTempEnvironment(repoRoot, 'firefox', environment);
  const expectedRoot = resolve(repoRoot, 'temp', 'tests', 'network-v2-standard-web', 'firefox');

  assert.equal(tempRoot, expectedRoot);
  assert.equal(environment.TEMP, expectedRoot);
  assert.equal(environment.TMP, expectedRoot);
  assert.equal(environment.TMPDIR, expectedRoot);
  assert.ok(existsSync(expectedRoot));
  assert.ok(tempRoot.startsWith(`${resolve(repoRoot, 'temp')}${sep}`));
});

test('Network V2 browser harness 拒绝用 browser 名逃逸 temp 根目录', () => {
  assert.throws(
    () => configureBrowserTempEnvironment(repoRoot, '..\\..\\outside', {}),
    /browser engine/,
  );
});

function createSocket() {
  const socket = new EventEmitter();
  socket.end = (payload) => { socket.closePayload = payload; };
  socket.destroy = () => { queueMicrotask(() => socket.emit('close')); };
  return socket;
}

for (const phase of ['close', 'teardown']) {
  test(`Network V2 fixture 在 ${phase} 阶段允许 peer ECONNRESET 并等待 socket 关闭`, async () => {
    const lifecycle = createFixtureSocketLifecycle();
    const socket = createSocket();
    lifecycle.track(socket);
    if (phase === 'close') {
      const closeFrame = Buffer.from([0x88, 0x00]);
      lifecycle.end(socket, closeFrame);
      assert.deepEqual(socket.closePayload, closeFrame);
    } else {
      lifecycle.beginTeardown();
    }
    assert.doesNotThrow(() => socket.emit('error', Object.assign(new Error('peer reset'), { code: 'ECONNRESET' })));
    let closed = false;
    socket.once('close', () => { closed = true; });
    await lifecycle.finishTeardown();
    assert.equal(closed, true);
  });
}

for (const scenario of [
  { name: '运行中的 peer reset', code: 'ECONNRESET', teardown: false },
  { name: 'teardown 中的其他异常', code: 'EIO', teardown: true },
]) {
  test(`Network V2 fixture 保留并传播${scenario.name}`, async () => {
    const lifecycle = createFixtureSocketLifecycle();
    const socket = createSocket();
    lifecycle.track(socket);
    if (scenario.teardown) lifecycle.beginTeardown();
    const failure = Object.assign(new Error(scenario.name), { code: scenario.code });
    socket.emit('error', failure);
    socket.emit('close');
    await assert.rejects(lifecycle.finishTeardown(), (error) => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors, [failure]);
      return true;
    });
  });
}

test('Network V2 fixture 正常 close 不产生错误', async () => {
  const lifecycle = createFixtureSocketLifecycle();
  const socket = createSocket();
  lifecycle.track(socket);
  lifecycle.end(socket, Buffer.from([0x88, 0x00]));
  socket.emit('close');
  await lifecycle.finishTeardown();
});
