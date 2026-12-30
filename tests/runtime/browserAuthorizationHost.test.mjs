// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import test from 'node:test';
import { showAuthorizationBrowserPage, sourceRoot, withAuthorizationBrowser } from './browserAuthorizationHostSupport.mjs';

test('Browser 真实桌面 Chromium/Edge/Firefox 满足已批准宿主准入并拒绝未准入 UA', { timeout: 60000 }, async () => {
  const source = readFileSync(resolve(sourceRoot, 'cpp/runtime/ofsn_policy_host.cpp'), 'utf8');
  const body = /EM_JS\(int, verifiedBrowserClock, \(\), \{([\s\S]*?)\n\}\);/u.exec(source)?.[1];
  assert.ok(body, '找到原生产EM_JS准入函数');
  assert.equal(body.includes('\\'), false, 'EM_JS 函数体禁止反斜杠转义以免编译器静默吞字');
  await withAuthorizationBrowser('admission', async ({ page, session, report }) => {
    assert.match(report.browser.product, /(?:HeadlessChrome|Chrome|Chromium)\/151\./u);
    report.admitted = await page.evaluate((functionBody) => Function(functionBody)(), body);
    assert.equal(Boolean(report.admitted), true, `实际页面应准入：${JSON.stringify(report.page)}`);
    report.positiveProfiles = [];
    for (const profile of [
      { name: 'Windows Edge 138', platform: 'Win32', userAgent: `${report.page.ua} Edg/138.0.0.0` },
      { name: 'Windows Firefox 153', platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:153.0) Gecko/20100101 Firefox/153.0' },
      { name: 'Linux x86_64 Chromium 151', platform: 'Linux x86_64', userAgent: report.page.ua.replace('Windows NT 10.0; Win64; x64', 'X11; Linux x86_64') },
      { name: 'Linux aarch64 Firefox 153', platform: 'Linux aarch64', userAgent: 'Mozilla/5.0 (X11; Linux aarch64; rv:153.0) Gecko/20100101 Firefox/153.0' },
    ]) {
      await session.send('Emulation.setUserAgentOverride', { platform: profile.platform, userAgent: profile.userAgent });
      const admitted = await page.evaluate((functionBody) => Function(functionBody)(), body);
      report.positiveProfiles.push({ ...profile, admitted: Boolean(admitted), method: '真实页面CDP UA覆盖正例' });
      assert.equal(Boolean(admitted), true, `${profile.name}应准入`);
    }
    report.negativeProfiles = [];
    for (const profile of [
      { name: '过旧主版本', platform: 'Win32', userAgent: report.page.ua.replace(/(HeadlessChrome|Chrome|Chromium)\/[0-9]+\./u, '$1/119.') },
      { name: '平台与OS不匹配', platform: 'Win32', userAgent: report.page.ua.replace('Windows NT 10.0; Win64; x64', 'X11; Linux x86_64') },
      { name: '未准入Opera', platform: 'Win32', userAgent: `${report.page.ua} OPR/151.0.0.0` },
      { name: '未准入SamsungBrowser', platform: 'Win32', userAgent: `${report.page.ua} SamsungBrowser/25.0` },
      { name: '未准入SeaMonkey大小写', platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0 SeaMonkey/2.53.19' },
      { name: '前缀伪造Chrome', platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) NotChrome/130.0.0.0 Safari/537.36' },
      { name: '前缀伪造Edg', platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FakeEdg/130.0.0.0 Safari/537.36' },
      { name: '前缀伪造Firefox', platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) MyGecko/20100101 NotFirefox/130.0' },
      { name: 'Edge三段旧版本不得回落Chromium', platform: 'Win32', userAgent: `${report.page.ua} Edg/119.0.0` },
      { name: 'Edge移动端变体不得回落Chromium', platform: 'Win32', userAgent: `${report.page.ua} EdgA/130.0.0.0` },
      { name: 'Linux伪造platform字符串', platform: 'Linuxs', userAgent: report.page.ua.replace('Windows NT 10.0; Win64; x64', 'X11; Linux x86_64') },
      { name: 'Android桌面模式armv8l', platform: 'Linux armv8l', userAgent: report.page.ua.replace('Windows NT 10.0; Win64; x64', 'X11; Linux armv8l') },
      { name: '未实测MacIntel平台', platform: 'MacIntel', userAgent: report.page.ua.replace('Windows NT 10.0; Win64; x64', 'Macintosh; Intel Mac OS X 10_15_7') },
    ]) {
      await session.send('Emulation.setUserAgentOverride', { platform: profile.platform, userAgent: profile.userAgent });
      const admitted = await page.evaluate((functionBody) => Function(functionBody)(), body);
      report.negativeProfiles.push({ ...profile, admitted: Boolean(admitted), method: '真实页面CDP UA覆盖负例' });
      assert.equal(Boolean(admitted), false, `${profile.name}必须拒绝`);
    }
  });
});

async function withProductionAssets(run) {
  const configured = process.env.OFSL_BROWSER_AUTHORIZATION_WASM_ROOT;
  assert.ok(configured, '必须显式提供本轮正式filesystem.js/wasm目录OFSL_BROWSER_AUTHORIZATION_WASM_ROOT');
  const wasmRoot = resolve(configured);
  const catalogPath = process.env.OFSL_BROWSER_AUTHORIZATION_CATALOG;
  assert.ok(catalogPath, '必须显式提供同候选正式权限目录OFSL_BROWSER_AUTHORIZATION_CATALOG');
  const catalog = JSON.parse(readFileSync(resolve(catalogPath), 'utf8'));
  const files = new Map([
    ['/ofsl_filesystem.js', [resolve(wasmRoot, 'ofsl_filesystem.js'), 'text/javascript']],
    ['/ofsl_filesystem.wasm', [resolve(wasmRoot, 'ofsl_filesystem.wasm'), 'application/wasm']],
    ['/fixture.mjs', [resolve(import.meta.dirname, 'browserAuthorizationHostPage.mjs'), 'text/javascript']],
  ]);
  const server = createServer((request, response) => {
    if (request.url === '/' || request.url === '/next') return response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Browser宿主验证</title>');
    const entry = files.get(request.url);
    if (!entry) return response.writeHead(404).end('未找到');
    response.writeHead(200, { 'Content-Type': entry[1] }).end(readFileSync(entry[0]));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    return await run({ wasmRoot, catalogPath, catalog, origin: `http://127.0.0.1:${server.address().port}` });
  } finally {
    await new Promise((done) => server.close(done));
  }
}

test('Browser正式WASM公开ABI与生命周期租约', { timeout: 90000 }, async () => {
  await withProductionAssets(async ({ wasmRoot, catalogPath, catalog, origin }) => {
    await withAuthorizationBrowser('production', async ({ context, page, session, report, directory }) => {
      report.artifacts = { wasmRoot, catalogPath: resolve(catalogPath), compatibilityId: catalog.compatibilityId };
      report.pageErrors = [];
      page.on('pageerror', (error) => report.pageErrors.push(error.message));
      await context.addInitScript(() => {
        const originalAdd = EventTarget.prototype.addEventListener, originalRemove = EventTarget.prototype.removeEventListener;
        const listeners = [];
        const watched = (target, type) => (target === window && type === 'pagehide')
          || (target === document && ['visibilitychange', 'freeze'].includes(type));
        EventTarget.prototype.addEventListener = function(type, callback, options) {
          if (watched(this, type)) listeners.push({ target: this, type, callback });
          return originalAdd.call(this, type, callback, options);
        };
        EventTarget.prototype.removeEventListener = function(type, callback, options) {
          const index = listeners.findIndex((entry) => entry.target === this && entry.type === type && entry.callback === callback);
          if (index >= 0) listeners.splice(index, 1);
          return originalRemove.call(this, type, callback, options);
        };
        window.policyListenerCount = () => listeners.length;
        window.onAuthorizationPagehide = (callback) => originalAdd.call(window, 'pagehide', callback, { once: true });
        window.policyLifecycleEvents = [];
        for (const type of ['freeze', 'resume', 'visibilitychange']) originalAdd.call(document, type,
          (event) => window.policyLifecycleEvents.push({ type, isTrusted: event.isTrusted, hidden: document.hidden }));
      });
      await page.goto(origin);
      report.initial = await page.evaluate(async (compatibilityId) => {
        const { default: factory } = await import('/ofsl_filesystem.js');
        const { createHostFixture } = await import('/fixture.mjs');
        const first = createHostFixture(await factory()); const second = createHostFixture(await factory());
        const a = first.create(); first.equal(a.status, 0, '正式Browser create可消费');
        first.equal(window.policyListenerCount(), 3, '首authority监听三事件');
        const b = first.create(); first.equal(b.status, 0, '同实例第二authority');
        first.equal(window.policyListenerCount(), 3, '同实例共享订阅租约');
        const c = second.create(); second.equal(c.status, 0, '另一WASM实例authority');
        first.equal(window.policyListenerCount(), 6, '独立WASM实例各自订阅');
        first.equal(first.shutdown(a), 0, '释放一个authority');
        first.equal(window.policyListenerCount(), 6, '非最后authority不得早卸载');
        first.authorize(b, compatibilityId); second.authorize(c, compatibilityId);
        const seven = first.seven(b); second.seven(c);
        window.authorizationHost = { factory, createHostFixture, first, second, b, c, compatibilityId };
        return { seven, initialEpoch: b.state.policyEpoch, listenerCount: window.policyListenerCount() };
      }, catalog.compatibilityId);
      // headless的CDP冻结和窗口最小化未发真实事件；改用真实导航pagehide验收此生命周期分支。
      await page.evaluate(() => window.onAuthorizationPagehide((event) => {
        try {
        const { first, second, b, c } = window.authorizationHost;
        first.stale(b); second.stale(c);
        const old = { ...b.authority, bytes: Array.from(first.wasm.HEAPU8.subarray(b.authority.pointer, b.authority.pointer + 32)) };
        first.equal(first.shutdown(b), 0, '挂起后shutdown旧实例');
        first.equal(window.policyListenerCount(), 3, '最后租约卸载仅所属实例');
        second.equal(second.shutdown(c), 0, '清理另一实例');
        first.equal(window.policyListenerCount(), 0, '所有authority释放后卸载全部监听');
        first.equal(window.policyListenerCount(), 0, 'pagehide后最终卸载');
        first.free(); second.free();
        sessionStorage.setItem('authorizationPagehide', JSON.stringify({ oldEpochRejected: true,
          oldEpoch: b.state.policyEpoch, oldToken: old.bytes, listenerCount: window.policyListenerCount(),
          isTrusted: event.isTrusted, persisted: event.persisted, lifecycleEvents: window.policyLifecycleEvents }));
        } catch (error) { sessionStorage.setItem('authorizationPagehide', JSON.stringify({ error: error.message })); }
      }));
      await page.goto(`${origin}/next`);
      const navigationEvidence = await page.evaluate(() => JSON.parse(sessionStorage.getItem('authorizationPagehide')));
      const { oldToken, ...publicEvidence } = navigationEvidence ?? {};
      report.afterPagehide = publicEvidence;
      assert.ok(report.afterPagehide && !report.afterPagehide.error, JSON.stringify(report.afterPagehide));
      assert.equal(report.afterPagehide.isTrusted, true, '必须是真实导航pagehide');
      assert.equal(report.afterPagehide.oldEpochRejected, true);
      assert.equal(report.afterPagehide.listenerCount, 0);
      report.unverifiedLifecycle = ['系统sleep', 'BFCache恢复须另运行独立用例'];
      await page.goto(origin);
      report.freshEpoch = await page.evaluate(async ({ oldEpoch, oldToken }) => {
        const { default: factory } = await import('/ofsl_filesystem.js');
        const { createHostFixture } = await import('/fixture.mjs');
        window.authorizationHost = { factory, createHostFixture };
        const fixture = createHostFixture(await factory()), fresh = fixture.create();
        fixture.equal(fresh.status, 0, '恢复只可建新epoch');
        if (fresh.state.policyEpoch === oldEpoch) throw new Error('旧epoch不得复活');
        const token = fixture.allocate(new Uint8Array(oldToken));
        fixture.equal(fixture.query(token).status, -9, '新epoch不得接受旧authority令牌');
        fixture.equal(fixture.shutdown(fresh), 0, '清理新epoch'); fixture.free();
        return fresh.state.policyEpoch;
      }, { ...publicEvidence, oldToken });
      report.clockFault = await page.evaluate(async (compatibilityId) => {
        const { factory, createHostFixture } = window.authorizationHost;
        const host = createHostFixture(await factory()), fixture = host.create();
        host.equal(fixture.status, 0, '时钟故障前正式create'); host.authorize(fixture, compatibilityId); host.seven(fixture);
        const descriptor = Object.getOwnPropertyDescriptor(performance, 'now');
        const contextOutput = host.allocate(4);
        let faultStatus;
        try {
          Object.defineProperty(performance, 'now', { configurable: true, value: () => 0 });
          faultStatus = host.call('ofsn_verified_context_bind_v1', fixture.authority.pointer, 32n, fixture.owner.pointer, 32n,
            fixture.grant.pointer, 32n, fixture.generation, contextOutput.pointer);
          host.equal(faultStatus, -9, '真实页面monotonic故障必须拒绝旧grant');
        } finally {
          if (descriptor) Object.defineProperty(performance, 'now', descriptor); else delete performance.now;
        }
        const restoredStatus = host.call('ofsn_verified_context_bind_v1', fixture.authority.pointer, 32n, fixture.owner.pointer, 32n,
          fixture.grant.pointer, 32n, fixture.generation, contextOutput.pointer);
        host.equal(restoredStatus, -9, '恢复时钟不得复活失效epoch');
        host.equal(host.shutdown(fixture), 0, '故障后shutdown'); host.free();
        host.equal(window.policyListenerCount(), 0, '时钟故障后监听卸载');
        return { injection: '仅本测试页面performance.now返回0，无系统时钟改动', faultStatus, restoredStatus };
      }, catalog.compatibilityId);
      await page.screenshot({ path: resolve(directory, 'page.png') });
      report.unknownHost = [];
      for (const profile of [
        { name: '过旧主版本', platform: 'Win32', userAgent: report.page.ua.replace(/(HeadlessChrome|Chrome|Chromium)\/[0-9]+\./u, '$1/119.') },
        { name: '平台与OS不匹配', platform: 'Win32', userAgent: report.page.ua.replace('Windows NT 10.0; Win64; x64', 'X11; Linux x86_64') },
        { name: '未准入Opera', platform: 'Win32', userAgent: `${report.page.ua} OPR/151.0.0.0` },
      ]) {
        await session.send('Emulation.setUserAgentOverride', { platform: profile.platform, userAgent: profile.userAgent });
        const result = await page.evaluate(async () => {
          const { factory, createHostFixture } = window.authorizationHost;
          const fixture = createHostFixture(await factory()); const created = fixture.create();
          fixture.equal(created.status, -5, '未准入宿主正式create拒绝');
          fixture.equal(window.policyListenerCount(), 0, '拒绝不遗留监听'); fixture.free();
          return { status: created.status, ua: navigator.userAgent, platform: navigator.platform };
        });
        report.unknownHost.push({ name: profile.name, ...result });
      }
    });
  });
});

test('Browser原默认context真实hidden与freeze终态失活', { timeout: 180000 }, async () => {
  await withProductionAssets(async ({ wasmRoot, catalogPath, catalog, origin }) => {
    await withAuthorizationBrowser('production-hidden-freeze', async ({ context, page, session, report, directory }) => {
      report.artifacts = { wasmRoot, catalogPath: resolve(catalogPath), compatibilityId: catalog.compatibilityId };
      await context.addInitScript(() => {
        window.policyLifecycleEvents = [];
        for (const type of ['visibilitychange', 'freeze', 'resume']) document.addEventListener(type,
          (event) => window.policyLifecycleEvents.push({ type, isTrusted: event.isTrusted, hidden: document.hidden }));
      });
      report.lifecycle = [];
      report.visibility = [];
      const recordVisibility = async (branch, stage) => {
        const window = await session.send('Browser.getWindowForTarget');
        const bounds = await session.send('Browser.getWindowBounds', { windowId: window.windowId });
        const pageState = await page.evaluate(() => ({ hidden: document.hidden,
          visibilityState: document.visibilityState, focused: document.hasFocus(), events: [...(window.policyLifecycleEvents ?? [])] }));
        report.visibility.push({ branch, stage, window, bounds, page: pageState });
      };
      for (const branch of ['hidden', 'freeze']) {
        await recordVisibility(branch, '导航前');
        await page.goto(origin); await showAuthorizationBrowserPage(page, session);
        await recordVisibility(branch, '激活后');
        try { await page.waitForFunction(() => !document.hidden); }
        catch (error) {
          try { await recordVisibility(branch, '可见性前置失败'); }
          catch (diagnosticError) {
            report.visibility.push({ branch, stage: '可见性前置失败', diagnosticError: diagnosticError.stack ?? String(diagnosticError) });
          }
          throw error;
        }
        await recordVisibility(branch, '可见性前置通过');
        const before = await page.evaluate(async (compatibilityId) => {
          const { default: factory } = await import('/ofsl_filesystem.js');
          const { createHostFixture } = await import('/fixture.mjs');
          const host = createHostFixture(await factory()), fixture = host.create();
          host.equal(fixture.status, 0, '生命周期前新epoch创建'); host.authorize(fixture, compatibilityId);
          const seven = host.seven(fixture);
          window.lifecycleHost = { factory, createHostFixture, host, fixture, compatibilityId };
          window.lifecycleReject = () => {
            const output = host.allocate(8), request = host.allocate(JSON.stringify({ uri: 'datafile://root/new-file.bin' }));
            const grantStatus = host.call('ofsn_verified_context_bind_v1', fixture.authority.pointer, 32n,
              fixture.owner.pointer, 32n, fixture.grant.pointer, 32n, fixture.generation, output.pointer);
            const contextStatus = host.call('ofsn_file_sync_write', fixture.context, fixture.owner.pointer, 32n,
              request.pointer, BigInt(request.length), 0, 0n, output.pointer);
            const state = host.query(fixture.authority).value.authorityState;
            host.equal(grantStatus, -9, '真实事件后旧grant拒绝'); host.equal(contextStatus, -9, '真实事件后旧Context拒绝');
            host.equal(state, 'closing', '真实事件后authority终态closing');
            return { grantStatus, contextStatus, state };
          };
          window.policyLifecycleEvents = [];
          return { epoch: fixture.state.policyEpoch, hidden: document.hidden, seven };
        }, catalog.compatibilityId);
        if (report.lifecycle.length) assert.notEqual(before.epoch, report.lifecycle.at(-1).before.epoch, '两种刺激各建独立epoch');
        let background;
        if (branch === 'hidden') {
          background = await context.newPage(); await background.bringToFront();
          await page.waitForFunction(() => document.hidden);
        } else {
          await session.send('Page.setWebLifecycleState', { state: 'frozen' });
          await session.send('Page.setWebLifecycleState', { state: 'active' });
        }
        const after = await page.evaluate(() => {
          return { hidden: document.hidden, events: [...window.policyLifecycleEvents], ...window.lifecycleReject() };
        });
        assert.ok(after.events.some((event) => event.isTrusted && (branch === 'hidden'
          ? event.type === 'visibilitychange' && event.hidden : event.type === 'freeze')), `${branch}必须有可信实际事件`);
        assert.equal(after.hidden, true, '真实生命周期刺激后页面hidden');
        if (branch === 'freeze') {
          const hiddenIndex = after.events.findIndex((event) => event.type === 'visibilitychange' && event.hidden && event.isTrusted);
          const freezeIndex = after.events.findIndex((event) => event.type === 'freeze' && event.isTrusted);
          assert.ok(hiddenIndex >= 0 && freezeIndex > hiddenIndex, '真实Chrome先交付hidden再freeze');
          // CDP active保留hidden状态，切换自有标签让浏览器实际恢复可见。
          background = await context.newPage(); await background.bringToFront();
        }
        await page.bringToFront(); await page.waitForFunction(() => !document.hidden);
        const restored = await page.evaluate(() => {
          const { host, fixture, compatibilityId } = window.lifecycleHost;
          const rejected = window.lifecycleReject();
          const oldEpoch = fixture.state.policyEpoch;
          const oldToken = new Uint8Array(host.wasm.HEAPU8.subarray(fixture.authority.pointer, fixture.authority.pointer + 32));
          host.equal(host.shutdown(fixture), 0, '生命周期失活后shutdown'); host.free();
          const fresh = host.create(); host.equal(fresh.status, 0, '恢复只建新epoch');
          if (fresh.state.policyEpoch === oldEpoch) throw new Error('恢复不得复活旧epoch');
          const oldAuthorityStatus = host.query(host.allocate(oldToken)).status;
          host.equal(oldAuthorityStatus, -9, '新epoch拒绝旧authority');
          host.authorize(fresh, compatibilityId); const seven = host.seven(fresh);
          host.equal(host.shutdown(fresh), 0, '新epoch显式授权后清理'); host.free();
          return { hidden: document.hidden, oldEpoch, freshEpoch: fresh.state.policyEpoch,
            oldGrantStatus: rejected.grantStatus, oldContextStatus: rejected.contextStatus, oldAuthorityStatus, seven,
            events: [...window.policyLifecycleEvents] };
        });
        report.lifecycle.push({ branch, before, after, restored,
          trigger: branch === 'hidden' ? '自有后台标签' : 'CDP冻结/恢复；浏览器先交付hidden再交付freeze，未独立隔离freeze监听因果' });
        if (background) await background.close();
      }
      report.unverifiedLifecycle = ['系统sleep', 'BFCache恢复须另运行独立用例'];
      await page.screenshot({ path: resolve(directory, 'page.png') });
    }, { rawDefaultContext: true, evidenceRoot: process.env.OFSL_BROWSER_AUTHORIZATION_EVIDENCE_ROOT
      ?? resolve(sourceRoot, 'temp/p49-development-20261023/resumed-cdp-lifecycle') });
  });
});

test('Browser真实BFCache返回后旧授权失活且新epoch可用', { timeout: 90000 }, async () => {
  await withProductionAssets(async ({ wasmRoot, catalogPath, catalog, origin }) => {
    await withAuthorizationBrowser('production-bfcache', async ({ context, page, session, report }) => {
      report.artifacts = { wasmRoot, catalogPath: resolve(catalogPath), compatibilityId: catalog.compatibilityId };
      report.cacheDiagnostics = [];
      await session.send('Page.enable');
      session.on('Page.backForwardCacheNotUsed', (event) => report.cacheDiagnostics.push(event));
      await context.addInitScript(() => {
        window.bfcacheEvents = [];
        for (const type of ['pagehide', 'pageshow']) window.addEventListener(type, (event) => {
          window.bfcacheEvents.push({ type, persisted: event.persisted, isTrusted: event.isTrusted });
        });
      });
      await page.goto(origin);
      report.before = await page.evaluate(async (compatibilityId) => {
        const { default: factory } = await import('/ofsl_filesystem.js');
        const { createHostFixture } = await import('/fixture.mjs');
        const binary = await (await fetch('/ofsl_filesystem.wasm')).arrayBuffer();
        const io = { calls: [], originals: {} };
        // 使用原WASM及其真实WASI导入，记录已提交I/O；独立pread只读同一打开的MEMFS文件。
        const wasm = await factory({ instantiateWasm(imports, receive) {
          if (imports.env !== imports.wasi_snapshot_preview1) throw new Error('WASI导入表不再共享');
          for (const name of ['fd_pread', 'fd_pwrite']) {
            const original = imports.env[name];
            if (typeof original !== 'function') throw new Error(`缺少真实WASI导入：${name}`);
            io.originals[name] = original;
            imports.env[name] = (...args) => {
              const result = original(...args);
              io.calls.push({ name, fd: args[0], result });
              return result;
            };
          }
          const module = new WebAssembly.Module(binary), instance = new WebAssembly.Instance(module, imports);
          receive(instance, module);
          return instance.exports;
        } });
        const host = createHostFixture(wasm), fixture = host.create();
        host.equal(fixture.status, 0, 'BFCache前创建authority');
        host.authorize(fixture, compatibilityId);
        const text = (value) => host.allocate(JSON.stringify(value));
        const request = text({ uri: 'datafile://root/bfcache.bin' });
        const open = text({ mode: 'w', uri: 'datafile://root/bfcache.bin' });
        const count = host.allocate(8), handleOutput = host.allocate(4), data = host.allocate('abcdef');
        const deniedData = host.allocate('DENIED');
        fixture.companion = host.allocate(32);
        host.equal(host.call('ofsn_file_sync_open', fixture.context, fixture.owner.pointer, 32n, open.pointer, BigInt(open.length),
          fixture.companion.pointer, 32n, count.pointer, handleOutput.pointer), 0, 'BFCache前打开真实文件');
        const u32 = (pointer) => new DataView(wasm.HEAPU8.buffer).getUint32(pointer, true);
        fixture.handle = u32(handleOutput.pointer);
        const resource = [fixture.context, fixture.owner.pointer, 32n, fixture.handle, fixture.companion.pointer, 32n];
        const zero = text('0'), position = text(null), output = host.allocate(16);
        host.equal(host.call('ofsn_file_handle_write', ...resource, data.pointer, 6n, 0n, 6n, 6n,
          zero.pointer, BigInt(zero.length), count.pointer), 0, 'BFCache前写入abcdef');
        // v2.20 起 managed handle 采用不透明代际句柄（不再暴露裸堆指针）；通过两次真实 cursor 读取扫描线性内存唯一 0->2->5 偏移。
        const snapshotU64 = () => new BigUint64Array(
          wasm.HEAPU8.buffer,
          wasm.HEAPU8.byteOffset,
          wasm.HEAPU8.byteLength >>> 3,
        ).slice();
        const first = snapshotU64();
        host.equal(host.call('ofsn_file_handle_read', ...resource, 0n, 2n, 2n, position.pointer, BigInt(position.length),
          output.pointer, 16n, count.pointer), 0, '首个cursor读取');
        host.equal(new TextDecoder().decode(wasm.HEAPU8.subarray(output.pointer, output.pointer + 2)), 'ab', '首个cursor内容');
        const second = snapshotU64();
        host.equal(host.call('ofsn_file_handle_read', ...resource, 0n, 3n, 3n, position.pointer, BigInt(position.length),
          output.pointer, 16n, count.pointer), 0, '第二个cursor读取');
        host.equal(new TextDecoder().decode(wasm.HEAPU8.subarray(output.pointer, output.pointer + 3)), 'cde', '第二个cursor内容');
        const third = snapshotU64();
        const cursorByteOffsets = [];
        const minLen = Math.min(first.length, second.length, third.length);
        for (let idx = 0; idx < minLen; idx += 1) {
          if (first[idx] === 0n && second[idx] === 2n && third[idx] === 5n) {
            cursorByteOffsets.push(idx * 8);
          }
        }
        host.equal(cursorByteOffsets.length, 1, '真实cursor变化必须唯一可观测');
        const cursorByteOffset = cursorByteOffsets[0];
        const reads = io.calls.filter((entry) => entry.name === 'fd_pread');
        if (reads.length < 2 || reads.at(-1).fd !== reads.at(-2).fd) throw new Error('两次cursor读取未命中同一真实文件');
        const fd = reads.at(-1).fd, iov = host.allocate(8), probeOutput = host.allocate(16), probeCount = host.allocate(4);
        const probeFile = () => {
          const view = new DataView(wasm.HEAPU8.buffer);
          view.setUint32(iov.pointer, probeOutput.pointer, true); view.setUint32(iov.pointer + 4, 16, true);
          host.equal(io.originals.fd_pread(fd, iov.pointer, 1, 0n, probeCount.pointer), 0, '只读原MEMFS文件');
          return new TextDecoder().decode(wasm.HEAPU8.subarray(probeOutput.pointer, probeOutput.pointer + u32(probeCount.pointer)));
        };
        host.equal(probeFile(), 'abcdef', 'BFCache前底层文件内容');
        const refs = { wasm, authority: fixture.authority, owner: fixture.owner, grant: fixture.grant, context: fixture.context,
          contextOutput: fixture.contextOutput, companion: fixture.companion, handle: fixture.handle };
        const tokens = Object.fromEntries(['authority', 'owner', 'grant', 'companion'].map((name) => [name,
          wasm.HEAPU8.slice(fixture[name].pointer, fixture[name].pointer + 32)]));
        window.bfcacheHost = { host, fixture, compatibilityId, request, open, count, deniedData, output, position,
          resource, cursorByteOffset, probeFile, io, refs, tokens };
        return { epoch: fixture.state.policyEpoch, cursor: Number(new DataView(wasm.HEAPU8.buffer).getBigUint64(cursorByteOffset, true)), content: 'abcdef', fd };
      }, catalog.compatibilityId);
      await page.goto(`${origin}/next`);
      await page.goBack({ waitUntil: 'commit' });
      try { await page.waitForFunction(() => window.bfcacheEvents?.some((event) => event.type === 'pageshow' && event.persisted)); }
      catch (error) {
        report.navigation = await page.evaluate(() => ({ events: window.bfcacheEvents,
          reasons: performance.getEntriesByType('navigation')[0]?.notRestoredReasons }));
        throw error;
      }
      report.events = await page.evaluate(() => window.bfcacheEvents);
      assert.ok(report.events.some((event) => event.type === 'pagehide' && event.persisted === true && event.isTrusted === true),
        '必须观察到可信且进入BFCache的pagehide');
      assert.ok(report.events.some((event) => event.type === 'pageshow' && event.persisted === true && event.isTrusted === true),
        '必须观察到可信且来自BFCache的pageshow');
      assert.ok(report.events.findIndex((event) => event.type === 'pagehide' && event.persisted && event.isTrusted)
        < report.events.findIndex((event) => event.type === 'pageshow' && event.persisted && event.isTrusted), '返回事件必须发生在离页之后');
      report.after = await page.evaluate(() => {
        const { host, fixture, compatibilityId, request, open, count, deniedData, output, position,
          resource, cursorByteOffset, probeFile, io, refs, tokens } = window.bfcacheHost;
        const wasm = host.wasm, view = () => new DataView(wasm.HEAPU8.buffer);
        for (const [name, current] of Object.entries({ wasm, authority: fixture.authority, owner: fixture.owner,
          grant: fixture.grant, context: fixture.context, contextOutput: fixture.contextOutput, companion: fixture.companion, handle: fixture.handle })) {
          host.equal(current, refs[name], `返回保留原${name}`);
        }
        for (const [name, bytes] of Object.entries(tokens)) {
          if (!bytes.every((byte, index) => byte === wasm.HEAPU8[fixture[name].pointer + index])) throw new Error(`返回后原${name}字节变化`);
        }
        host.equal(view().getUint32(fixture.contextOutput.pointer, true), refs.context, '返回后原Context指针保持');
        const cursor = () => view().getBigUint64(cursorByteOffset, true);
        host.equal(cursor(), 5n, '返回后原cursor保持');
        host.equal(probeFile(), 'abcdef', '返回后原文件内容保持');
        const oldToken = new Uint8Array(wasm.HEAPU8.subarray(fixture.authority.pointer, fixture.authority.pointer + 32));
        const contextOutput = host.allocate(4), exists = host.allocate(4), companion = host.allocate(32), handle = host.allocate(4);
        const sentinel = 0x5a;
        for (const buffer of [contextOutput, exists, companion, handle, count, output]) wasm.HEAPU8.fill(sentinel, buffer.pointer, buffer.pointer + buffer.length);
        const unchanged = (buffer, name) => {
          if (!wasm.HEAPU8.subarray(buffer.pointer, buffer.pointer + buffer.length).every((byte) => byte === sentinel)) throw new Error(`${name}拒绝后输出被修改`);
        };
        io.calls.length = 0;
        const status = {
          bind: host.call('ofsn_verified_context_bind_v1', fixture.authority.pointer, 32n, fixture.owner.pointer, 32n,
            fixture.grant.pointer, 32n, fixture.generation, contextOutput.pointer),
          exists: host.call('ofsn_file_sync_exists', fixture.context, fixture.owner.pointer, 32n, request.pointer, BigInt(request.length), exists.pointer),
          read: host.call('ofsn_file_sync_read', fixture.context, fixture.owner.pointer, 32n, request.pointer, BigInt(request.length), output.pointer, 16n, count.pointer),
          write: host.call('ofsn_file_sync_write', fixture.context, fixture.owner.pointer, 32n, request.pointer, BigInt(request.length), deniedData.pointer, 6n, count.pointer),
          open: host.call('ofsn_file_sync_open', fixture.context, fixture.owner.pointer, 32n, open.pointer, BigInt(open.length),
            companion.pointer, 32n, count.pointer, handle.pointer),
          handleRead: host.call('ofsn_file_handle_read', ...resource, 0n, 2n, 2n, position.pointer, BigInt(position.length), output.pointer, 16n, count.pointer),
          handleWrite: host.call('ofsn_file_handle_write', ...resource, deniedData.pointer, 6n, 0n, 2n, 6n, position.pointer, BigInt(position.length), count.pointer),
          handleClose: host.call('ofsn_file_handle_close', ...resource),
        };
        // exists的既有公开合同把不可见权限拒绝映射为成功及false，不暴露文件存在性。
        host.equal(status.exists, 0, '旧exists按合同隐藏存在性');
        host.equal(view().getInt32(exists.pointer, true), 0, '旧exists必须返回false');
        for (const [name, code] of Object.entries(status)) if (name !== 'exists') host.equal(code, -9, `旧${name}必须拒绝`);
        for (const [name, buffer] of Object.entries({ contextOutput, companion, handle, count, output })) unchanged(buffer, name);
        const oldWasiReadWriteCalls = io.calls.length;
        host.equal(oldWasiReadWriteCalls, 0, '旧业务操作不得到达真实文件读写');
        host.equal(cursor(), 5n, '旧业务操作不得推进cursor');
        host.equal(probeFile(), 'abcdef', '旧业务操作不得改变原文件内容');
        const state = host.query(fixture.authority).value.authorityState;
        host.equal(state, 'closing', '旧authority保持closing');
        const cleanupIoStart = io.calls.length;
        host.equal(host.call('ofsn_resource_cleanup_v1', fixture.owner.pointer, 32n, fixture.companion.pointer, 32n), 0, '失活后允许纯资源cleanup');
        if (!wasm.HEAPU8.subarray(fixture.companion.pointer, fixture.companion.pointer + 32).every((byte) => byte === 0)) throw new Error('纯cleanup未清零companion');
        host.equal(host.call('ofsn_resource_owner_shutdown_v1', fixture.owner.pointer, 32n), 0, '失活后允许owner shutdown');
        host.equal(host.shutdown(fixture), 0, '失活后允许authority shutdown');
        const cleanupWasiCalls = io.calls.slice(cleanupIoStart);
        host.equal(cleanupWasiCalls.length, 0, `清理不得到达真实文件读写：${JSON.stringify(cleanupWasiCalls)}`);
        const fresh = host.create();
        host.equal(fresh.status, 0, '显式创建新epoch');
        if (fresh.state.policyEpoch === fixture.state.policyEpoch) throw new Error('新epoch不得复活旧epoch');
        const oldAuthorityStatus = host.query(host.allocate(oldToken)).status;
        host.equal(oldAuthorityStatus, -9, '新epoch拒绝旧authority令牌');
        host.authorize(fresh, compatibilityId);
        const seven = host.seven(fresh);
        host.equal(host.shutdown(fresh), 0, '新epoch验证后shutdown');
        host.free();
        return { status, existsVisible: false, state, content: 'abcdef', cursor: 5, wasiReadWriteCalls: oldWasiReadWriteCalls,
          cleanupWasiReadWriteCalls: cleanupWasiCalls.length, cleanup: 'ok',
          oldEpoch: fixture.state.policyEpoch, freshEpoch: fresh.state.policyEpoch, oldAuthorityStatus, seven };
      });
      report.unverifiedLifecycle = ['系统sleep'];
    }, { ignoreDefaultArgs: ['--disable-back-forward-cache'] });
  });
});
