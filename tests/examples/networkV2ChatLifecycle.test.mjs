import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const chatRoot = resolve(root, 'examples/network-v2/chat');
const runnerPath = resolve(root, 'scripts/examples/network-v2/run-chat-consumers.mjs');
const browserProjectionPath = resolve(root, 'scripts/examples/network-v2/chat-browser-projection.mjs');
const serverPath = resolve(chatRoot, 'server/cpp/main.cpp');
const browserPath = resolve(root, 'tests/browser/checkNetworkV2Chat.mjs');
const TEST_RELEASE_VERSION = '2.8.0';

function readUtf8(path) {
  return readFileSync(path, 'utf8');
}

test('浏览器聊天入口按调用版本返回结果，缺失或非法版本必须拒绝', async () => {
  const { runNetworkV2ChatBrowser } = await import(pathToFileURL(browserPath));
  const result = await runNetworkV2ChatBrowser({ releaseVersion: TEST_RELEASE_VERSION, browser: 'invalid-engine' });
  assert.equal(result.version, TEST_RELEASE_VERSION);
  await assert.rejects(() => runNetworkV2ChatBrowser({ browser: 'invalid-engine' }), /release-version|版本/u);
  await assert.rejects(
    () => runNetworkV2ChatBrowser({ releaseVersion: '../bad', browser: 'invalid-engine' }),
    /release-version|版本/u,
  );
});

test('正式浏览器消费者拒绝替换已绑定的 WASM，Server 失败优先于平台 blocked', async () => {
  const browser = await import(pathToFileURL(browserPath));
  await assert.rejects(() => browser.runNetworkV2ChatBrowser({
    releaseVersion: TEST_RELEASE_VERSION,
    httpWasmUrl: 'https://old.example/network_http.wasm.js',
  }), /WASM.*覆写/u);
  const { statusOf } = await import(pathToFileURL(runnerPath));
  assert.equal(statusOf([{ status: 'blocked', server: { status: 'fail' } }]), 'fail');
  assert.equal(statusOf([{ status: 'pass', server: { status: 'blocked' } }]), 'blocked');
  assert.equal(statusOf([{ status: 'pass', server: { status: 'pass' } }]), 'pass');
});

test('聊天 runner 必须将 Playwright 投影隔离到有界单 JSON 子进程', () => {
  const runner = readUtf8(runnerPath);
  const projection = readUtf8(browserProjectionPath);
  const browser = readUtf8(browserPath);
  assert.match(projection, /runSingleJsonProcess/u, 'runner 必须使用受管单 JSON 子进程生命周期');
  assert.doesNotMatch(runner, /await\s+import\([^\n]*checkNetworkV2Chat/u, 'runner 不得在主进程内直接加载 Playwright');
  assert.match(projection, /browserProjectionOverallTimeoutMs/u, '每个 browser projection 必须有 overall timeout');
  assert.match(projection, /--broadcast-receiver-vector-json/u, 'runner 必须跨进程传递广播 receiver 向量');
  assert.match(browser, /broadcastReceiverVectorJson/u, 'browser CLI 必须解析广播 receiver 向量');
});

test('Native Server ready 前真实非零退出必须归类失败', async () => {
  const {
    waitForReady,
    ChatProcessContractError,
    ChatProcessBlockedError,
  } = await import('../../scripts/examples/network-v2/chat-process-lifecycle.mjs');
  const readyFile = resolve(root, 'temp', `no-ready-${process.pid}-${Date.now()}.json`);
  await assert.rejects(
    () => waitForReady({ exited: Promise.resolve({ code: 1, stderr: 'fixture failed' }) }, readyFile, 'case', 'digest'),
    ChatProcessContractError,
  );
  await assert.rejects(
    () => waitForReady(
      { exited: Promise.resolve({ code: 3, stderr: 'required environment blocked' }) },
      readyFile,
      'case',
      'digest',
    ),
    ChatProcessBlockedError,
  );
});

test('浏览器 JSON 子进程必须在输出后收口残留句柄，并受 overall timeout 约束', async () => {
  const { runSingleJsonProcess } = await import('../../scripts/examples/network-v2/chat-process-lifecycle.mjs');
  const jsonThenHang = [
    'process.stdout.write(`${JSON.stringify({ status: "blocked", reason: "fixture" })}\\n`);',
    'setInterval(() => undefined, 1000);',
  ].join(' ');
  const completed = await runSingleJsonProcess(process.execPath, ['-e', jsonThenHang], root, {
    label: 'JSON 后残留句柄 fixture',
    timeoutMs: 1_000,
    outputGraceMs: 50,
  });
  assert.deepEqual(completed.output, { status: 'blocked', reason: 'fixture' });
  assert.equal(completed.timedOut, false);
  assert.equal(completed.forcedKillAfterOutput, true);

  const silentHang = 'setInterval(() => undefined, 1000);';
  const timedOut = await runSingleJsonProcess(process.execPath, ['-e', silentHang], root, {
    label: '无输出永久保活 fixture',
    timeoutMs: 100,
    outputGraceMs: 25,
  });
  assert.equal(timedOut.output, null);
  assert.equal(timedOut.timedOut, true);
  assert.equal(timedOut.execution.forcedKill, true);
});

test('Native broadcast 必须等待 Server 确认 receiver JOIN，禁止用固定延时猜测就绪', async () => {
  const runner = readUtf8(runnerPath);
  const server = readUtf8(serverPath);
  assert.doesNotMatch(runner, /await\s+delay\(150\)/u, 'Native broadcast 不得用固定延时猜测 receiver ready');
  assert.match(runner, /--join-ready-file/u, 'runner 必须向 Server 传递独立 join-ready receipt 路径');
  assert.match(runner, /waitForBroadcastReceiverReady/u, 'runner 必须有界等待并校验 receiver join-ready receipt');
  assert.match(
    server,
    /websocketSessions\.push_back\(client\);[\s\S]{0,500}writeJoinReadyFile/u,
    'Server 必须在 receiver 已进入广播集合后发布 join-ready receipt',
  );
  assert.match(
    server,
    /writeAtomicReceipt[\s\S]{0,1000}\.tmp-[\s\S]{0,1000}output\.flush\(\)[\s\S]{0,1000}filesystem::create_hard_link/u,
    'Server 必须通过同目录临时文件、flush 与原子 no-clobber 硬链接发布 receipt',
  );
  assert.doesNotMatch(server, /filesystem::exists\(readyPath/u, 'Server 不得以 exists→rename 的 TOCTOU 充当 no-clobber');
  assert.doesNotMatch(server, /filesystem::rename\(temporaryPath,\s*readyPath/u, 'POSIX rename 会覆盖目标，不得用于 no-clobber 发布');
  assert.match(server, /joinReadyPublished/u, 'Server 必须拒绝同一进程重复发布 join-ready receipt');
  const {
    assertChatReceiptTargetsAvailable,
    validateBroadcastReceiverReadyReceipt,
    waitForBroadcastReceiverReady,
  } = await import(pathToFileURL(runnerPath));
  const receipt = {
    schemaVersion: 'ofsl-network-chat-join-ready@1',
    vectorId: 'NET-CHAT-WS-MSG-ACK-CHAT-001',
    vectorDigest: 'digest',
    clientId: 'bob',
    provider: 'ofsl-native',
  };
  assert.deepEqual(
    validateBroadcastReceiverReadyReceipt(receipt, receipt.vectorId, 'digest', 'bob'),
    receipt,
  );
  assert.throws(
    () => validateBroadcastReceiverReadyReceipt({ ...receipt, clientId: 'alice' }, receipt.vectorId, 'digest', 'bob'),
    /join-ready|receiver|clientId/u,
  );
  const tempRoot = mkdtempSync(resolve(root, 'temp', 'chat-join-ready-'));
  try {
    const readyFile = resolve(tempRoot, 'receiver-ready.json');
    writeFileSync(readyFile, `${JSON.stringify(receipt)}\n`, 'utf8');
    assert.throws(() => assertChatReceiptTargetsAvailable([readyFile]), /receipt 已存在|拒绝复用|拒绝覆盖/u);
    assert.equal(assertChatReceiptTargetsAvailable([resolve(tempRoot, 'unused-receipt.json')]), true);
    const pendingExit = new Promise(() => undefined);
    assert.deepEqual(await waitForBroadcastReceiverReady({
      receiver: { exited: pendingExit },
      server: { exited: pendingExit },
      readyFile,
      vectorId: receipt.vectorId,
      vectorDigest: receipt.vectorDigest,
      clientId: receipt.clientId,
      timeoutMs: 100,
    }), receipt);
    rmSync(readyFile, { force: true });
    writeFileSync(readyFile, '{invalid-json\n', 'utf8');
    await assert.rejects(() => waitForBroadcastReceiverReady({
      receiver: { exited: pendingExit },
      server: { exited: pendingExit },
      readyFile,
      vectorId: receipt.vectorId,
      vectorDigest: receipt.vectorDigest,
      clientId: receipt.clientId,
      timeoutMs: 100,
    }), /不是有效 JSON/u);
    writeFileSync(readyFile, `${JSON.stringify({ ...receipt, vectorDigest: 'wrong-digest' })}\n`, 'utf8');
    await assert.rejects(() => waitForBroadcastReceiverReady({
      receiver: { exited: pendingExit },
      server: { exited: pendingExit },
      readyFile,
      vectorId: receipt.vectorId,
      vectorDigest: receipt.vectorDigest,
      clientId: receipt.clientId,
      timeoutMs: 100,
    }), /字段不符合契约/u);
    rmSync(readyFile, { force: true });
    await assert.rejects(() => waitForBroadcastReceiverReady({
      receiver: { exited: pendingExit },
      server: { exited: Promise.resolve({ code: 1, stderr: 'server failed' }) },
      readyFile,
      vectorId: receipt.vectorId,
      vectorDigest: receipt.vectorDigest,
      clientId: receipt.clientId,
      timeoutMs: 100,
    }), /server.*JOIN ready.*server failed/u);
    await assert.rejects(() => waitForBroadcastReceiverReady({
      receiver: { exited: Promise.resolve({ code: 1, stderr: 'receiver failed' }) },
      server: { exited: pendingExit },
      readyFile,
      vectorId: receipt.vectorId,
      vectorDigest: receipt.vectorDigest,
      clientId: receipt.clientId,
      timeoutMs: 100,
    }), /receiver.*JOIN ready.*receiver failed/u);
    await assert.rejects(() => waitForBroadcastReceiverReady({
      receiver: { exited: pendingExit },
      server: { exited: pendingExit },
      readyFile,
      vectorId: receipt.vectorId,
      vectorDigest: receipt.vectorDigest,
      clientId: receipt.clientId,
      timeoutMs: 20,
    }), /等待 receiver join-ready receipt 超时/u);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
