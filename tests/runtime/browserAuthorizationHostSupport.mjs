// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { resolveCryptoBrowserPlaywright } from '../browser/cryptoWasmBrowserSupport.mjs';
import { createAuthorizationWindowLease, readAuthorizationBrowserIdentity } from './browserAuthorizationWindow.mjs';

export const sourceRoot = resolve(import.meta.dirname, '../..');
export const evidenceRoot = resolve(process.env.OFSL_BROWSER_AUTHORIZATION_EVIDENCE_ROOT
  ?? resolve(sourceRoot, 'temp/p49-development-20261023/resumed-browser'));
const rawWindows = new WeakMap();

export async function waitForAuthorizationBrowserEndpoint(profile, checkProcess = () => {}) {
  for (let attempt = 0; attempt < 300; attempt++) {
    checkProcess();
    try {
      const [port, path] = readFileSync(resolve(profile, 'DevToolsActivePort'), 'utf8').trim().split(/\r?\n/u);
      if (/^\d+$/u.test(port) && path?.startsWith('/devtools/browser/') && path.length > '/devtools/browser/'.length) {
        return `ws://127.0.0.1:${port}${path}`;
      }
    } catch (error) {
      // Windows 写入者的共享锁只在既有启动预算内等待；权限及未知错误仍立即拒绝。
      if (error.code !== 'ENOENT' && !(process.platform === 'win32' && error.code === 'EBUSY')) throw error;
    }
    await delay(50);
  }
  throw new Error('自有profile未提供DevToolsActivePort');
}

export async function rawDefaultContext(chromium, binding, directory, report) {
  const profile = resolve(directory, 'profile');
  const args = [`--user-data-dir=${profile}`, '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    '--disable-crash-reporter', '--disable-crashpad', 'about:blank'];
  // 真实可见性门禁不得向自有 GUI 窗口传入 SW_HIDE。
  const child = spawn(binding.executablePath, args, { cwd: sourceRoot, windowsHide: false,
    env: { ...process.env, TEMP: directory, TMP: directory, TMPDIR: directory }, stdio: 'ignore' });
  let exited = false, launchError;
  const exit = new Promise((done) => {
    child.once('exit', (code, signal) => { exited = true; report.rawExit = { code, signal }; done(); });
    child.once('error', (error) => { launchError = error; exited = true; done(); });
  });
  report.rawProcess = { pid: child.pid, args };
  let browser, windowLease;
  async function close() {
    const failures = [];
    try { windowLease?.restore(); } catch (error) { failures.push(error); }
    if (browser?.isConnected()) {
      try { const session = await browser.newBrowserCDPSession(); await session.send('Browser.close'); }
      catch (error) { if (!exited && !/closed/iu.test(error?.message ?? String(error))) failures.push(error); }
      try { await browser.close(); } catch (error) { failures.push(error); }
      if (failures.length && !exited) child.kill();
    } else if (!exited) child.kill();
    try {
      await Promise.race([exit, delay(10000, undefined, { ref: false }).then(() => { if (!exited) throw new Error('自有Chrome未在关闭后退出'); })]);
    } catch (error) { failures.push(error); }
    if (failures.length) throw failures[0];
  }
  try {
    const endpoint = await waitForAuthorizationBrowserEndpoint(profile, () => {
      if (launchError) throw launchError;
      if (exited) throw new Error('自有Chrome在CDP连接前退出');
    });
    // 端点就绪后、连接前绑定本次 spawn 的完整原生身份，后续窗口动作逐次重验。
    report.rawProcess.identity = readAuthorizationBrowserIdentity(child.pid, process.pid, binding.executablePath);
    windowLease = createAuthorizationWindowLease(report.rawProcess.identity, report);
    // 原默认context跳过Playwright焦点覆盖，真实后台事件才可由浏览器交付。
    browser = await chromium.connectOverCDP(endpoint, { noDefaults: true });
    const context = browser.contexts()[0];
    if (!context) throw new Error('自有Chrome原默认context缺失');
    rawWindows.set(context, { windowLease, report });
    return { context, close };
  } catch (error) {
    try { await close(); } catch (cleanupError) { (report.cleanupErrors ??= []).push(cleanupError?.stack ?? String(cleanupError)); }
    throw error;
  }
}

export async function showAuthorizationBrowserPage(page, session) {
  const owned = rawWindows.get(page.context());
  if (!owned) throw new Error('真实可见性驱动缺少自有原默认context窗口租约');
  const { windowId } = await session.send('Browser.getWindowForTarget');
  const target = (await session.send('Target.getTargetInfo')).targetInfo;
  // minimized/fullscreen 不能直接切换maximized；正常化后再显示同一自有窗口。
  await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
  await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
  await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
  const nativeWindow = owned.windowLease.show();
  await page.bringToFront();
  // 窗口前置不保证Chrome刷新occlusion状态；执行一次真实标签激活，不伪造可见事件。
  let auxiliary, failure, failed = false;
  try {
    auxiliary = await page.context().newPage();
    await auxiliary.bringToFront();
    await page.bringToFront();
  } catch (error) { failure = error; failed = true; }
  finally {
    try { if (auxiliary) await auxiliary.close(); }
    catch (error) {
      if (!failed) { failure = error; failed = true; }
      else owned.report.cleanupErrors.push(error?.stack ?? String(error));
    }
  }
  if (failed) throw failure;
  const afterTarget = (await session.send('Target.getTargetInfo')).targetInfo;
  const afterWindow = await session.send('Browser.getWindowForTarget');
  if (afterTarget.targetId !== target.targetId || afterWindow.windowId !== windowId) throw new Error('真实激活后原target/window身份漂移');
  (owned.report.windowActivation ??= []).push({ targetId: target.targetId, windowId,
    hwnd: nativeWindow.after.hwnd, page: await page.evaluate(() => ({ hidden: document.hidden,
      focused: document.hasFocus(), events: [...(window.policyLifecycleEvents ?? [])] })) });
}

function processes(ids) {
  // runner 的直接 console 随 runner 退出，由外层采集器负责；浏览器关闭不拥有它。
  const command = ids
    ? `Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate -Filter '${ids.map((id) => `ProcessId = ${id}`).join(' OR ')}' | Select-Object ProcessId,ParentProcessId,CreationDate | ConvertTo-Json -Compress`
    : `$all = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,Name); $parents = @(${process.pid}); $items = @(); for($depth = 0; $depth -lt 8 -and $parents.Count; $depth++) { $children = @($all | Where-Object { $parents -contains $_.ParentProcessId -and $_.Name -notmatch '^powershell' -and -not ($_.ParentProcessId -eq ${process.pid} -and $_.Name -eq 'conhost.exe') }); $items += $children; $parents = @($children | ForEach-Object { $_.ProcessId }) }; $items | Select-Object ProcessId,ParentProcessId,CreationDate | ConvertTo-Json -Compress`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', command], {
    cwd: sourceRoot, encoding: 'utf8', windowsHide: true, timeout: 20000,
  });
  if (result.status !== 0) throw new Error(`无法核实浏览器进程：${result.error?.message ?? result.stderr}`);
  return result.stdout.trim() ? [JSON.parse(result.stdout.trim())].flat() : [];
}

export async function withAuthorizationBrowser(label, run, options = {}) {
  const outputRoot = options.evidenceRoot ?? evidenceRoot;
  mkdirSync(outputRoot, { recursive: true });
  writeFileSync(resolve(outputRoot, 'README.md'), '# Browser 宿主准入验证\n\n归属：本轮 Browser owner。真实 Windows Chromium 151 页面、公开 WASM ABI 及生命周期验证证据。profile、进程记录仅属于本任务；不覆盖旧冻结材料，不代表系统休眠或强隔离验收。\n');
  const directory = mkdtempSync(resolve(outputRoot, `${label}-`));
  const report = { label, startedAt: new Date().toISOString(),
    headless: options.rawDefaultContext ? false : options.headless ?? true,
    rawDefaultContext: options.rawDefaultContext ?? false, cleanupErrors: [] };
  let raw, context, failure, failed = false, launchStarted = false;
  const ownedProcesses = [];
  report.ownedProcesses = ownedProcesses;
  try {
    const { binding, chromium } = resolveCryptoBrowserPlaywright({ sourceRoot, onUnavailable(message) { throw new Error(message); } });
    report.binding = { version: binding.version, packageRoot: binding.packageRoot, executablePath: binding.executablePath };
    report.runner = processes([process.pid])[0];
    launchStarted = true;
    raw = options.rawDefaultContext ? await rawDefaultContext(chromium, binding, directory, report) : null;
    context = raw?.context ?? await chromium.launchPersistentContext(resolve(directory, 'profile'), {
      executablePath: binding.executablePath, headless: options.headless ?? true,
      ignoreDefaultArgs: options.ignoreDefaultArgs,
      env: { ...process.env, TEMP: directory, TMP: directory, TMPDIR: directory },
      args: ['--disable-crash-reporter', '--disable-crashpad'],
    });
    ownedProcesses.push(...processes());
    const page = context.pages()[0];
    const session = await context.newCDPSession(page);
    report.browser = await session.send('Browser.getVersion');
    report.page = await page.evaluate(() => ({ ua: navigator.userAgent, platform: navigator.platform,
      wall: Date.now(), monotonic: performance.now(), hidden: document.hidden }));
    await run({ context, page, session, report, directory });
  } catch (error) {
    failure = error; failed = true;
  } finally {
    const cleanupFailed = (error) => {
      report.cleanupErrors.push(error?.stack ?? String(error));
      if (!failed) { failure = error; failed = true; }
    };
    try {
      for (const current of launchStarted ? processes() : []) {
        if (!ownedProcesses.some((owned) => owned.ProcessId === current.ProcessId && owned.CreationDate === current.CreationDate)) ownedProcesses.push(current);
      }
    } catch (error) { cleanupFailed(error); }
    try { if (raw) await raw.close(); else if (context) await context.close(); }
    catch (error) { cleanupFailed(error); }
    try {
      const live = ownedProcesses.length ? processes(ownedProcesses.map((item) => item.ProcessId)) : [];
      report.remaining = live.filter((item) => ownedProcesses.some((owned) => owned.ProcessId === item.ProcessId
        && owned.CreationDate === item.CreationDate));
      if (report.remaining.length) cleanupFailed(new Error(`本轮浏览器进程未退出：${JSON.stringify(report.remaining)}`));
    } catch (error) { cleanupFailed(error); }
    report.passed = !failed;
    if (failed) report.error = failure?.stack ?? String(failure);
    report.finishedAt = new Date().toISOString();
    try { writeFileSync(resolve(directory, 'result.json'), `${JSON.stringify(report, null, 2)}\n`); }
    catch (error) { cleanupFailed(error); }
  }
  if (failed) throw failure;
  return report;
}
