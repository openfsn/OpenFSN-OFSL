// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test, { after, before, describe } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { evidenceRoot, rawDefaultContext, waitForAuthorizationBrowserEndpoint, withAuthorizationBrowser } from './browserAuthorizationHostSupport.mjs';

const powershell = process.env.OFSL_BROWSER_STARTUP_POWERSHELL ?? 'powershell.exe';
const endpoint = 'ws://127.0.0.1:12345/devtools/browser/startup-fixture';
const contents = '12345\n/devtools/browser/startup-fixture\n';
mkdirSync(evidenceRoot, { recursive: true });
const root = mkdtempSync(resolve(evidenceRoot, 'startup-focused-'));
writeFileSync(resolve(root, 'README.md'), '# Browser 启动短测\n\n归属：Browser 测试 owner。只含本轮新夹具；不锁真实 Chrome profile，不代表正式 Browser 或候选验收。\n');

function profile(label) {
  return mkdtempSync(resolve(root, `${label}-`));
}

async function lockEndpoint(directory) {
  const file = resolve(directory, 'DevToolsActivePort');
  const ready = resolve(directory, 'locked');
  const release = resolve(directory, 'release');
  const script = resolve(directory, 'lock.ps1');
  writeFileSync(file, contents);
  writeFileSync(script, `param($File,$Ready,$Release)
$ErrorActionPreference='Stop'
$stream=[IO.File]::Open($File,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
try {
  [IO.File]::WriteAllText($Ready,'locked')
  $deadline=[datetime]::UtcNow.AddSeconds(25)
  while(-not [IO.File]::Exists($Release) -and [datetime]::UtcNow -lt $deadline){Start-Sleep -Milliseconds 25}
} finally {$stream.Dispose()}
`);
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const child = spawn(powershell, ['-NoProfile', '-File', script, file, ready, release], { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '', childResult;
  const childErrors = [];
  child.stderr.on('data', (part) => { stderr += part; });
  child.on('error', (error) => { childErrors.push({ code: error.code, message: error.message }); });
  const finished = new Promise((done) => {
    child.once('close', (code, signal) => { childResult = { code, signal, closedAt: new Date().toISOString() }; done(childResult); });
  });
  async function fail(error) {
    let killed = false, killError;
    try { if (!childResult && child.pid) killed = child.kill(); }
    catch (failure) { killError = String(failure); }
    const exit = await Promise.race([finished, delay(2000, null, { ref: false })]);
    const diagnostic = { pid: child.pid, startedAt, elapsedMs: performance.now() - started, ready: existsSync(ready),
      stderr, childErrors, exit, killed, killError, failure: error.stack ?? String(error) };
    const report = resolve(directory, 'lock-failure.json');
    writeFileSync(report, `${JSON.stringify(diagnostic, null, 2)}\n`);
    throw new Error(`真实共享锁夹具失败，诊断已保存：${report}`, { cause: error });
  }
  try {
    const deadline = started + 15000;
    while (!existsSync(ready) && !childResult && performance.now() < deadline) {
      await Promise.race([finished, delay(50)]);
    }
    assert.equal(childResult, undefined, `真实共享锁子进程提前退出：${stderr}`);
    assert.ok(existsSync(ready), `真实共享锁必须就绪：${stderr}`);
    assert.throws(() => readFileSync(file), { code: 'EBUSY' });
  } catch (error) {
    await fail(error);
  }
  let releasing;
  return () => {
    releasing ??= (async () => {
      try {
        writeFileSync(release, 'release');
        const result = await Promise.race([finished, delay(2000, null, { ref: false })]);
        assert.ok(result, '真实共享锁子进程未在释放后退出');
        assert.equal(result.code, 0, stderr);
      } catch (error) { await fail(error); }
    })();
    return releasing;
  };
}

describe('真实共享锁释放准备', () => {
  let directory, unlock;
  before(async () => { directory = profile('released-lock'); unlock = await lockEndpoint(directory); }, { timeout: 20000 });
  after(async () => { if (unlock) await unlock(); }, { timeout: 8000 });
  test('真实共享锁释放后在原启动等待中读取端点', { timeout: 15000 }, async () => {
    const release = delay(500).then(unlock);
    try { assert.equal(await waitForAuthorizationBrowserEndpoint(directory), endpoint); }
    finally { await release; }
  });
});

test('端口单行半写文件等待完整协议后才交付', async () => {
  const directory = profile('partial');
  const file = resolve(directory, 'DevToolsActivePort');
  writeFileSync(file, '12345\n');
  const complete = delay(250).then(() => writeFileSync(file, contents));
  try { assert.equal(await waitForAuthorizationBrowserEndpoint(directory), endpoint); }
  finally { await complete; }
});

test('绑定失败也保存本轮失败结果', async () => {
  const outputRoot = profile('binding-failure');
  const previous = process.env.OPENFSN_PLAYWRIGHT_SOURCE;
  process.env.OPENFSN_PLAYWRIGHT_SOURCE = 'INVALID_STARTUP_FIXTURE';
  try {
    await assert.rejects(withAuthorizationBrowser('failed-binding', () => assert.fail('启动失败不得执行正文'), { evidenceRoot: outputRoot }), /Playwright/);
  } finally {
    if (previous === undefined) delete process.env.OPENFSN_PLAYWRIGHT_SOURCE;
    else process.env.OPENFSN_PLAYWRIGHT_SOURCE = previous;
  }
  const directory = readdirSync(outputRoot).find((name) => name.startsWith('failed-binding-'));
  const report = JSON.parse(readFileSync(resolve(outputRoot, directory, 'result.json'), 'utf8'));
  assert.equal(report.passed, false);
  assert.match(report.error, /Playwright/);
  assert.ok(report.finishedAt);
  assert.deepEqual(report.remaining, []);
});

test('真实Chrome正文失败后清理错误不覆盖主错误且结果落盘', { timeout: 90000 }, async () => {
  const outputRoot = profile('cleanup-failure');
  const primary = false;
  await assert.rejects(withAuthorizationBrowser('failed-cleanup', async ({ context }) => {
    const close = context.close.bind(context);
    context.close = async () => { await close(); throw null; };
    throw primary;
  }, { evidenceRoot: outputRoot }), (error) => error === primary);
  const directory = readdirSync(outputRoot).find((name) => name.startsWith('failed-cleanup-'));
  const report = JSON.parse(readFileSync(resolve(outputRoot, directory, 'result.json'), 'utf8'));
  assert.equal(report.passed, false);
  assert.equal(report.error, 'false');
  assert.deepEqual(report.cleanupErrors, ['null']);
  assert.deepEqual(report.remaining, []);
});

describe('永久共享锁准备', () => {
  let locked, unlock;
  before(async () => { locked = profile('permanent-lock'); unlock = await lockEndpoint(locked); }, { timeout: 20000 });
  after(async () => { if (unlock) await unlock(); }, { timeout: 8000 });
  test('永久锁与不存在均在原300次等待预算后拒绝', { timeout: 25000 }, async () => {
    const missing = profile('missing');
    const started = performance.now();
    try {
      await Promise.all([locked, missing].map((directory) => assert.rejects(
        waitForAuthorizationBrowserEndpoint(directory), /自有profile未提供DevToolsActivePort/,
      )));
      const elapsed = performance.now() - started;
      assert.ok(elapsed >= 15000 && elapsed < 20000, `原300×50ms预算，实际${elapsed}ms`);
    } finally { await unlock(); }
  });
});

test('未知文件错误立即拒绝并保留原code', async () => {
  const directory = profile('read-error');
  mkdirSync(resolve(directory, 'DevToolsActivePort'));
  let actual;
  try { readFileSync(resolve(directory, 'DevToolsActivePort'), 'utf8'); }
  catch (error) { actual = error; }
  assert.ok(actual?.code);
  assert.ok(!['ENOENT', 'EBUSY'].includes(actual.code));
  const started = performance.now();
  await assert.rejects(waitForAuthorizationBrowserEndpoint(directory), { code: actual.code });
  assert.ok(performance.now() - started < 1000);
});

test('真实子进程提前退出与启动ENOENT均保留原失败', async () => {
  const exitedReport = {};
  await assert.rejects(rawDefaultContext({}, { executablePath: process.execPath }, profile('early-exit'), exitedReport), /自有Chrome在CDP连接前退出/);
  assert.equal(exitedReport.rawExit.code, 9);
  assert.equal(exitedReport.rawExit.signal, null);
  assert.throws(() => process.kill(exitedReport.rawProcess.pid, 0), { code: 'ESRCH' });
  const failedReport = {};
  await assert.rejects(rawDefaultContext({}, { executablePath: resolve(root, 'absent-chrome.exe') }, profile('launch-error'), failedReport), { code: 'ENOENT' });
  assert.equal(failedReport.rawProcess.pid, undefined);
});
