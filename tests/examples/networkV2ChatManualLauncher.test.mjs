import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '../..');
const launcherPath = path.resolve(root, 'scripts/examples/network-v2/start-chat-manual.mjs');
const lifecyclePath = path.resolve(root, 'scripts/examples/network-v2/chat-process-lifecycle.mjs');
const assetPath = path.resolve(root, 'scripts/examples/network-v2/chat-asset-server.mjs');
const TEST_RELEASE_VERSION = '2.8.0';

test('asset 自动监听选择高位端口且提供真实 HTTP 响应', async () => {
  const { listenChatAssetServer, closeChatAssetServer } = await import(pathToFileURL(assetPath));
  const server = createServer((incoming, response) => response.end('资产可用'));
  const listen = server.listen;
  const requestedPorts = [];
  server.listen = function (port, ...args) {
    requestedPorts.push(port);
    return listen.call(this, port, ...args);
  };
  try {
    const { origin, port } = await listenChatAssetServer(server);
    assert.ok(requestedPorts.every((value) => value >= 49152 && value <= 65535));
    assert.ok(port >= 49152 && port <= 65535);
    const body = await new Promise((resolve, reject) => {
      request(origin, (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { text += chunk; });
        response.once('end', () => resolve(text));
      }).once('error', reject).end();
    });
    assert.equal(body, '资产可用');
  } finally {
    await closeChatAssetServer(server);
  }
});

test('人工启动器参数必须固定 EXE 名称、build-root containment 和 ready-output 路径', async () => {
  const { parseArguments, resolveReadyOutput, validateChatExecutable } = await import(pathToFileURL(launcherPath));
  const buildRoot = path.resolve(root, 'temp/network-v2/manual-test-build');
  const serverExe = path.resolve(buildRoot, 'ofsl_network_chat_server.exe');
  const clientExe = path.resolve(buildRoot, 'ofsl_network_chat_client.exe');
  mkdirSync(buildRoot, { recursive: true });
  writeFileSync(serverExe, 'fake server', 'utf8');
  writeFileSync(clientExe, 'fake client', 'utf8');
  try {
    const parsed = parseArguments([
      '--server-exe', serverExe,
      '--client-exe', clientExe,
      '--build-root', buildRoot,
      '--release-version', TEST_RELEASE_VERSION,
      '--ready-output', 'network-v2/manual-ready.json',
      '--asset-port', '0',
    ]);
    assert.equal(parsed.assetPort, 0);
    assert.equal(parsed.releaseVersion, TEST_RELEASE_VERSION);
    assert.equal(parsed.readyOutput, 'network-v2/manual-ready.json');
    assert.equal(resolveReadyOutput(parsed.readyOutput).startsWith(path.resolve(root, 'temp')), true);
    assert.equal(validateChatExecutable('server', serverExe, buildRoot), serverExe);
    assert.throws(() => validateChatExecutable('server', path.resolve(buildRoot, 'server.exe'), buildRoot), /固定|allowlist|名称/u);
    assert.throws(() => validateChatExecutable('client', path.resolve(root, 'outside/ofsl_network_chat_client.exe'), buildRoot), /build-root|containment|allowlist|不存在/u);
  } finally {
    rmSync(buildRoot, { recursive: true, force: true });
  }
});

test('人工启动器默认 receipt 必须声明 Web URL、双 endpoint、EXE/PID、runRoot 和停止方式', async () => {
  const { manualReadyReceipt } = await import(pathToFileURL(launcherPath));
  const receipt = manualReadyReceipt({
    releaseVersion: TEST_RELEASE_VERSION,
    pageUrl: 'http://127.0.0.1:41000/index.html',
    httpEndpoint: 'http://127.0.0.1:41001',
    wsEndpoint: 'ws://127.0.0.1:41002',
    serverExecutable: 'C:\\build\\ofsl_network_chat_server.exe',
    clientExecutable: 'C:\\build\\ofsl_network_chat_client.exe',
    serverPid: 42,
    runRoot: path.resolve(root, 'temp/network-v2/chat-manual/test'),
    vectorId: 'NET-CHAT-HEALTH-001',
    vectorDigest: 'digest',
  });
  assert.equal(receipt.schemaVersion, 'ofsl-network-chat-manual-ready@1');
  assert.equal(receipt.releaseVersion, TEST_RELEASE_VERSION);
  for (const field of ['pageUrl', 'httpEndpoint', 'wsEndpoint', 'serverExecutable', 'clientExecutable', 'serverPid', 'runRoot', 'stop']) {
    assert.notEqual(receipt[field], undefined, `receipt 缺少 ${field}`);
  }
});

test('共享进程生命周期 helper 必须用 STOP 优雅结束自有子进程，并支持强制收尾标记', async () => {
  const { startProcess, stopProcess } = await import(pathToFileURL(lifecyclePath));
  const script = 'process.stdin.setEncoding("utf8"); process.stdin.on("data", (chunk) => { if (chunk.includes("STOP")) process.exit(0); });';
  const handle = startProcess(process.execPath, ['-e', script], root);
  const result = await stopProcess(handle, { timeoutMs: 2000 });
  assert.equal(result.code, 0);
  assert.equal(result.forcedKill, false);
});

test('stopProcess 遇到 writableEnded/destroyed/closed stdin 时不得再次写入，仍须安全等待或 kill 自有 child', async () => {
  const { stopProcess } = await import(pathToFileURL(lifecyclePath));
  for (const state of ['writableEnded', 'destroyed', 'closed']) {
    let resolveExit;
    let writeCalls = 0;
    let endCalls = 0;
    let killCalls = 0;
    const exited = new Promise((resolvePromise) => { resolveExit = resolvePromise; });
    const stdin = {
      writable: true,
      writableEnded: state === 'writableEnded',
      destroyed: state === 'destroyed',
      closed: state === 'closed',
      write() {
        writeCalls += 1;
        throw new Error('ERR_STREAM_WRITE_AFTER_END');
      },
      end() {
        endCalls += 1;
        throw new Error('ERR_STREAM_WRITE_AFTER_END');
      },
    };
    const child = {
      exitCode: null,
      stdin,
      kill() {
        killCalls += 1;
        this.exitCode = 137;
        resolveExit({ code: null, signal: 'SIGTERM', stdout: '', stderr: '' });
      },
    };
    const result = await stopProcess({ child, exited }, { timeoutMs: 10 });
    assert.equal(writeCalls, 0, `${state} stdin 不得 write`);
    assert.equal(endCalls, 0, `${state} stdin 不得 end`);
    assert.equal(killCalls, 1, `${state} stdin 超时后只能 kill 一次`);
    assert.equal(result.forcedKill, true);
  }
});

test('Asset Server 必须拒绝 /chat/*，且不代替 Native Server 处理业务路由', async () => {
  const { createChatAssetServer, listenChatAssetServer, closeChatAssetServer } = await import(pathToFileURL(assetPath));
  const runRoot = path.resolve(root, 'temp/network-v2/chat-manual-asset-test');
  mkdirSync(path.resolve(runRoot, 'sandbox'), { recursive: true });
  const asset = createChatAssetServer({
    runRoot,
    installed: { packages: {} },
    compiled: { output: path.resolve(runRoot, 'missing-main.js') },
  });
  const { origin } = await listenChatAssetServer(asset.server, 0);
  const status = await new Promise((resolvePromise, reject) => {
    const requestHandle = request(`${origin}/chat/health`, (response) => {
      response.resume();
      response.once('end', () => resolvePromise(response.statusCode));
    });
    requestHandle.once('error', reject);
    requestHandle.end();
  });
  await closeChatAssetServer(asset.server);
  rmSync(runRoot, { recursive: true, force: true });
  assert.equal(status, 500);
  assert.deepEqual(asset.violations, ['/chat/health']);
});

test('人工入口源码必须禁止浏览器 harness 作为生命周期 owner，并固定本机安全边界', () => {
  const source = readFileSync(launcherPath, 'utf8');
  const assetSource = readFileSync(assetPath, 'utf8');
  const lifecycleSource = readFileSync(lifecyclePath, 'utf8');
  assert.doesNotMatch(source, /checkNetworkV2Chat|runNetworkV2ChatBrowser/u);
  assert.match(source, /ofsl_network_chat_server\.exe/u);
  assert.match(source, /ofsl_network_chat_client\.exe/u);
  assert.match(`${source}\n${assetSource}`, /127\.0\.0\.1/u);
  assert.match(`${source}\n${assetSource}\n${lifecycleSource}`, /shell:\s*false/u);
  assert.match(source, /ready-output/u);
  assert.match(source, /STOP/u);
});
