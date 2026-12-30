// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 官方 Web 包 G3 配额失败恢复、无 SAB/opaque 拒绝与未准入浏览器矩阵负向实测。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  evidenceRoot,
  sourceRoot,
  withAuthorizationBrowser,
} from '../../runtime/browserAuthorizationHostSupport.mjs';
import { resolveCryptoBrowserPlaywright } from '../../browser/cryptoWasmBrowserSupport.mjs';
import { requiredPackageRoot, withOfficialWebPackageAssets } from './officialOpfsBrowserSupport.mjs';

function failureHasCode(error, code) {
  for (let current = error; current; current = current.cause) {
    if (Number(current.code) === code) return true;
  }
  return false;
}

test('官方 Web 包真实 CDP 配额耗尽失败保留基线、无残留、恢复后 131072B 写入并新 authority 读回', {
  timeout: 120000, skip: !process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT,
}, async () => {
  const packageRoot = requiredPackageRoot();
  await withOfficialWebPackageAssets(packageRoot, (origin, wasmRoot, permissionCatalog, proxyRequests) =>
    withAuthorizationBrowser('database-g3-quota-recovery', async ({page, session, report}) => {
      report.assets = {packageRoot, wasmRoot};
      report.opfsProxyRequests = proxyRequests;
      report.permissionCatalogCompatibilityId = permissionCatalog.compatibilityId;
      await page.goto(origin);

      const seeded = await page.evaluate(async (compatibilityId) => {
        const protocol = 'openfsn.ofsl.database.worker-lifecycle';
        const protocolVersion = 1;
        const worker = new Worker('/officialOpfsWorker.mjs?quota-writer', {type: 'module'});
        const channel = new MessageChannel();
        const relayWaiters = new Map();
        const waitForRelay = (action, timeoutMs = 10000) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => { relayWaiters.delete(action); reject(new Error(`relay ${action} 超时`)); }, timeoutMs);
          relayWaiters.set(action, (msg) => { clearTimeout(timer); relayWaiters.delete(action); resolve(msg); });
        });
        const waitForMsg = (action, timeoutMs = 30000) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => finish(new Error(`worker ${action} 超时`)), timeoutMs);
          const finish = (err, val) => {
            clearTimeout(timer);
            worker.removeEventListener('message', onMsg);
            worker.removeEventListener('error', onErr);
            if (err) reject(err); else resolve(val);
          };
          const onMsg = (e) => { if (e.data?.action === action) finish(null, e.data); };
          const onErr = (e) => finish(new Error(e.message));
          worker.addEventListener('message', onMsg);
          worker.addEventListener('error', onErr);
        });
        channel.port1.addEventListener('message', (e) => relayWaiters.get(e.data?.action)?.(e.data));
        channel.port1.start();
        const ready = waitForRelay('ready');
        worker.postMessage({protocol, version: protocolVersion, action: 'bind', initialState: 'active'}, [channel.port2]);
        await ready;
        window.__quotaHarness = {worker, port: channel.port1, waitForRelay, waitForMsg, protocol, protocolVersion};
        const response = waitForMsg('g3-quota-seed-result');
        worker.postMessage({action: 'g3-quota-seed', compatibilityId});
        return response;
      }, permissionCatalog.compatibilityId);

      report.seeded = seeded;
      assert.equal(seeded.ok, true, JSON.stringify(seeded.error));
      assert.equal(seeded.seeded, true);
      assert.equal(seeded.affectedRows, '1');
      assert.equal(seeded.baselineMatches, true);

      try {
        report.beforeQuota = await session.send('Storage.getUsageAndQuota', {origin});
        assert.ok(Number.isSafeInteger(report.beforeQuota.usage) && report.beforeQuota.usage > 0,
          '必须获得真实 OPFS 存储用量');
        const tightQuota = report.beforeQuota.usage + 8192;
        await session.send('Storage.overrideQuotaForOrigin', {origin, quotaSize: tightQuota});
        report.overrideQuota = await session.send('Storage.getUsageAndQuota', {origin});
        assert.equal(report.overrideQuota.overrideActive, true, 'CDP 必须确认配额覆盖生效');
        assert.ok(report.overrideQuota.quota - report.overrideQuota.usage < 131072,
          '剩余配额必须小于拟写入的 131072B');

        const writeUnderQuota = await page.evaluate(() => {
          const {worker, waitForMsg} = window.__quotaHarness;
          const response = waitForMsg('g3-quota-write-result');
          worker.postMessage({action: 'g3-quota-write', payloadBytes: 131072});
          return response;
        });
        report.writeUnderQuota = writeUnderQuota;
        assert.equal(writeUnderQuota.ok, true, JSON.stringify(writeUnderQuota.error));
        if (writeUnderQuota.writeOk) {
          assert.equal(writeUnderQuota.outcome, 2, '无法确认写入时必须返回 OperationOutcome.UNKNOWN');
          assert.equal(writeUnderQuota.commitState, 3, '无法确认写入时必须返回 CommitState.UNKNOWN');
          assert.equal(writeUnderQuota.affectedRows, null);
        } else {
          assert.ok(
            failureHasCode(writeUnderQuota.error, -6) || failureHasCode(writeUnderQuota.error, -999),
            `配额耗尽确定失败须返回 -6 或 -999，实际：${JSON.stringify(writeUnderQuota.error)}`,
          );
        }

        await session.send('Storage.overrideQuotaForOrigin', {
          origin,
          quotaSize: report.beforeQuota.usage + 2 * 1024 * 1024,
        });
        report.recoveryQuotaRaised = true;

        const closed = await page.evaluate(async () => {
          const {worker, port, waitForRelay, waitForMsg, protocol, protocolVersion} = window.__quotaHarness;
          const response = waitForMsg('g3-quota-close-result');
          worker.postMessage({action: 'g3-quota-close'});
          const closeResult = await response;
          const suspended = waitForRelay('suspended');
          port.postMessage({protocol, version: protocolVersion, action: 'suspend'});
          await suspended;
          worker.terminate();
          port.close();
          delete window.__quotaHarness;
          return closeResult;
        });
        report.writerClosed = closed;
        assert.equal(closed.ok, true, JSON.stringify(closed.error));
        assert.equal(closed.closed, true, JSON.stringify(closed.cleanupErrors));

        const recovered = await page.evaluate(async (compatibilityId) => {
          const protocol = 'openfsn.ofsl.database.worker-lifecycle';
          const protocolVersion = 1;
          const worker = new Worker('/officialOpfsWorker.mjs?quota-recover', {type: 'module'});
          const channel = new MessageChannel();
          const relayWaiters = new Map();
          const waitForRelay = (action, timeoutMs = 10000) => new Promise((resolve, reject) => {
            const timer = setTimeout(() => { relayWaiters.delete(action); reject(new Error(`relay ${action} 超时`)); }, timeoutMs);
            relayWaiters.set(action, (msg) => { clearTimeout(timer); relayWaiters.delete(action); resolve(msg); });
          });
          const waitForMsg = (action, timeoutMs = 30000) => new Promise((resolve, reject) => {
            const timer = setTimeout(() => finish(new Error(`worker ${action} 超时`)), timeoutMs);
            const finish = (err, val) => {
              clearTimeout(timer);
              worker.removeEventListener('message', onMsg);
              worker.removeEventListener('error', onErr);
              if (err) reject(err); else resolve(val);
            };
            const onMsg = (e) => { if (e.data?.action === action) finish(null, e.data); };
            const onErr = (e) => finish(new Error(e.message));
            worker.addEventListener('message', onMsg);
            worker.addEventListener('error', onErr);
          });
          channel.port1.addEventListener('message', (e) => relayWaiters.get(e.data?.action)?.(e.data));
          channel.port1.start();
          try {
            const ready = waitForRelay('ready');
            worker.postMessage({protocol, version: protocolVersion, action: 'bind', initialState: 'active'}, [channel.port2]);
            await ready;
            const response = waitForMsg('g3-quota-recover-result');
            worker.postMessage({action: 'g3-quota-recover', compatibilityId, payloadBytes: 131072});
            return await response;
          } finally {
            try {
              const suspended = waitForRelay('suspended');
              channel.port1.postMessage({protocol, version: protocolVersion, action: 'suspend'});
              await suspended;
            } finally {
              worker.terminate();
              channel.port1.close();
            }
          }
        }, permissionCatalog.compatibilityId);

        report.recovered = recovered;
        assert.equal(recovered.ok, true, JSON.stringify(recovered.error));
        assert.equal(recovered.baselineMatches, true, '配额失败后原已提交基线必须完整保留');
        assert.equal(recovered.failedRowAbsent, true, '配额失败的数据不得部分或完整残留');
        assert.equal(recovered.retryWriteOutcome, 1);
        assert.equal(recovered.retryWriteCommitState, 2);
        assert.equal(recovered.retryAffectedRows, '1');
        assert.equal(recovered.retryReadLength, 131072);
        assert.equal(recovered.retryReadMatches, true, '恢复配额后 131072B 写入必须完整读回');
      } finally {
        await page.evaluate(async (filename) => {
          if (window.__quotaHarness) {
            window.__quotaHarness.worker.terminate();
            window.__quotaHarness.port.close();
            delete window.__quotaHarness;
          }
          if (filename) {
            try { await (await navigator.storage.getDirectory()).removeEntry(filename.slice(1)); }
            catch (error) { if (error?.name !== 'NotFoundError') throw error; }
          }
        }, seeded.databaseFilename ?? null);
      }
    }));
});

test('官方 Web 包在无 COOP/COEP(无SAB)与 opaque origin 下真实拒绝', {
  timeout: 120000, skip: !process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT,
}, async () => {
  const packageRoot = requiredPackageRoot();
  await withOfficialWebPackageAssets(packageRoot, (origin, wasmRoot, permissionCatalog) =>
    withAuthorizationBrowser('database-g3-unisolated-and-opaque', async ({page, report}) => {
      report.assets = {packageRoot, wasmRoot};
      report.permissionCatalogCompatibilityId = permissionCatalog.compatibilityId;

      await page.goto(`${origin}/unisolated`);
      report.unisolated = await page.evaluate(async () => {
        const environment = {
          crossOriginIsolated: globalThis.crossOriginIsolated,
          sharedArrayBuffer: typeof globalThis.SharedArrayBuffer === 'function',
          secureContext: globalThis.isSecureContext,
          opfsAvailable: typeof navigator.storage?.getDirectory === 'function',
        };
        const protocol = 'openfsn.ofsl.database.worker-lifecycle';
        const protocolVersion = 1;
        const worker = new Worker('/officialOpfsWorker.mjs?unisolated', {type: 'module'});
        const channel = new MessageChannel();
        const relayWaiters = new Map();
        const waitForRelay = (action, timeoutMs = 10000) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => { relayWaiters.delete(action); reject(new Error(`relay ${action} 超时`)); }, timeoutMs);
          relayWaiters.set(action, (msg) => { clearTimeout(timer); relayWaiters.delete(action); resolve(msg); });
        });
        channel.port1.addEventListener('message', (e) => relayWaiters.get(e.data?.action)?.(e.data));
        channel.port1.start();
        try {
          const ready = waitForRelay('ready');
          worker.postMessage({protocol, version: protocolVersion, action: 'bind', initialState: 'active'}, [channel.port2]);
          await ready;
          const initResult = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => finish(new Error('unisolated initialize 超时')), 30000);
            const finish = (err, val) => {
              clearTimeout(timer);
              worker.removeEventListener('message', onMsg);
              worker.removeEventListener('error', onErr);
              if (err) reject(err); else resolve(val);
            };
            const onMsg = (e) => { if (e.data?.action === 'initialize-result') finish(null, e.data); };
            const onErr = (e) => finish(new Error(e.message));
            worker.addEventListener('message', onMsg);
            worker.addEventListener('error', onErr);
            worker.postMessage({action: 'initialize'});
          });
          return {environment, initResult};
        } finally {
          try {
            const suspended = waitForRelay('suspended');
            channel.port1.postMessage({protocol, version: protocolVersion, action: 'suspend'});
            await suspended;
          } finally {
            worker.terminate();
            channel.port1.close();
          }
        }
      });

      assert.equal(report.unisolated.environment.crossOriginIsolated, false);
      assert.equal(report.unisolated.environment.sharedArrayBuffer, false);
      assert.equal(report.unisolated.environment.secureContext, true);
      assert.equal(report.unisolated.environment.opfsAvailable, true);
      assert.equal(report.unisolated.initResult.ok, false, '缺 SAB 必须拒绝初始化');
      assert.equal(report.unisolated.initResult.ready, false);
      const hasVfsUnavailable = (error) => {
        for (let cur = error; cur; cur = cur.cause) {
          if (cur.code === 'OFSL_WASM_FACTORY_FAILED'
              && cur.cause?.message === 'database WASM 的 SQLite 官方 OPFS VFS 未就绪') return true;
        }
        return false;
      };
      assert.equal(hasVfsUnavailable(report.unisolated.initResult.error), true,
        `缺 SAB 必须到达官方 OPFS VFS 未就绪拒绝路径，实际：${JSON.stringify(report.unisolated.initResult.error)}`);

      await page.goto(`${origin}/opaque.html`);
      const opaqueContent = page.frameLocator('#opaque').locator('p');
      await opaqueContent.waitFor({state: 'attached'});
      report.opaque = await opaqueContent.evaluate(async () => {
        const info = {
          origin: location.origin,
          secureContext: globalThis.isSecureContext,
          opfsAvailable: typeof navigator.storage?.getDirectory === 'function',
        };
        try {
          await navigator.storage.getDirectory();
          return {...info, denied: false};
        } catch (error) {
          return {...info, denied: true, error: {name: error?.name, message: error?.message}};
        }
      });
      assert.equal(report.opaque.origin, 'null');
      assert.equal(report.opaque.secureContext, true);
      assert.equal(report.opaque.opfsAvailable, true);
      assert.equal(report.opaque.denied, true);
      assert.equal(report.opaque.error.name, 'SecurityError');
    }));
});

function resolveEdgeExecutable() {
  const candidates = [];
  if (process.env.OFSL_EDGE_EXECUTABLE) candidates.push(process.env.OFSL_EDGE_EXECUTABLE);
  if (process.platform === 'win32') {
    for (const root of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]) {
      if (root) candidates.push(resolve(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    }
  } else if (process.platform === 'linux') {
    candidates.push('/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable');
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
  }
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

test('已准入多浏览器(Edge 138 与 Firefox 153)真实完成官方 OPFS CRUD、事务与新 authority 读回，未准入 UA 拒绝', {
  timeout: 180000, skip: !process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT,
}, async () => {
  const packageRoot = requiredPackageRoot();
  const resolved = resolveCryptoBrowserPlaywright({
    sourceRoot,
    onUnavailable(message) { throw new Error(message); },
  });
  const requireFrom = createRequire(resolve(resolved.binding.packageRoot, 'package.json'));
  const playwright = requireFrom(resolved.binding.packageRoot);
  const edgeExecutable = resolveEdgeExecutable();
  if (process.platform === 'win32') {
    assert.ok(edgeExecutable, 'Windows 宿主必须可定位本机 Edge 可执行文件');
  }

  mkdirSync(evidenceRoot, {recursive: true});
  const directory = mkdtempSync(resolve(evidenceRoot, 'database-g3-browser-matrix-'));
  const report = {
    label: 'database-g3-browser-matrix',
    startedAt: new Date().toISOString(),
    packageRoot,
    browsers: {},
    unapprovedNegative: null,
  };

  const runExerciseInContext = async (label, context, compatibilityId) => {
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(originRef);
    const outcome = await page.evaluate(async (catalogId) => {
      const protocol = 'openfsn.ofsl.database.worker-lifecycle';
      const protocolVersion = 1;
      const worker = new Worker(`/officialOpfsWorker.mjs?matrix-${Date.now()}`, {type: 'module'});
      const channel = new MessageChannel();
      const relayWaiters = new Map();
      const waitForRelay = (action, timeoutMs = 10000) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => { relayWaiters.delete(action); reject(new Error(`relay ${action} 超时`)); }, timeoutMs);
        relayWaiters.set(action, (msg) => { clearTimeout(timer); relayWaiters.delete(action); resolve(msg); });
      });
      channel.port1.addEventListener('message', (e) => relayWaiters.get(e.data?.action)?.(e.data));
      channel.port1.start();
      let filename = null;
      try {
        const ready = waitForRelay('ready');
        worker.postMessage({protocol, version: protocolVersion, action: 'bind', initialState: 'active'}, [channel.port2]);
        await ready;
        const result = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => finish(new Error('exercise 超时')), 60000);
          const finish = (err, val) => {
            clearTimeout(timer);
            worker.removeEventListener('message', onMsg);
            worker.removeEventListener('error', onErr);
            if (err) reject(err); else resolve(val);
          };
          const onMsg = (e) => { if (e.data?.action === 'exercise-result') finish(null, e.data); };
          const onErr = (e) => finish(new Error(e.message));
          worker.addEventListener('message', onMsg);
          worker.addEventListener('error', onErr);
          worker.postMessage({
            action: 'exercise',
            rowId: '17',
            initialValue: '42',
            rowValue: '9007199254740995',
            compatibilityId: catalogId,
          });
        });
        filename = result?.databaseFilename ?? null;
        return {
          pageEnv: {
            userAgent: navigator.userAgent,
            platform: navigator.platform,
            crossOriginIsolated: globalThis.crossOriginIsolated,
            sharedArrayBuffer: typeof globalThis.SharedArrayBuffer === 'function',
          },
          exercise: result,
        };
      } finally {
        try {
          const suspended = waitForRelay('suspended');
          channel.port1.postMessage({protocol, version: protocolVersion, action: 'suspend'});
          await suspended;
        } finally {
          worker.terminate();
          channel.port1.close();
          if (filename) {
            try { await (await navigator.storage.getDirectory()).removeEntry(filename.slice(1)); }
            catch (error) { if (error?.name !== 'NotFoundError') throw error; }
          }
        }
      }
    }, compatibilityId);
    report.browsers[label] = outcome;
  };

  let originRef = '';
  try {
    await withOfficialWebPackageAssets(packageRoot, async (origin, wasmRoot, permissionCatalog) => {
      originRef = origin;
      report.wasmRoot = wasmRoot;
      report.permissionCatalogCompatibilityId = permissionCatalog.compatibilityId;

      if (edgeExecutable) {
        const edgeContext = await playwright.chromium.launchPersistentContext(resolve(directory, 'edge-profile'), {
          executablePath: edgeExecutable,
          headless: true,
          env: {...process.env, TEMP: directory, TMP: directory, TMPDIR: directory},
          args: ['--disable-crash-reporter', '--disable-crashpad'],
        });
        try { await runExerciseInContext('edge', edgeContext, permissionCatalog.compatibilityId); }
        finally { await edgeContext.close(); }
      }

      const previousBrowsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
      process.env.PLAYWRIGHT_BROWSERS_PATH = resolved.binding.cacheRoot;
      let firefoxContext = null;
      try {
        firefoxContext = await playwright.firefox.launchPersistentContext(resolve(directory, 'firefox-profile'), {
          headless: true,
          env: {...process.env, TEMP: directory, TMP: directory, TMPDIR: directory},
        });
        await runExerciseInContext('firefox', firefoxContext, permissionCatalog.compatibilityId);
      } finally {
        if (firefoxContext) await firefoxContext.close();
        if (previousBrowsersPath === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
        else process.env.PLAYWRIGHT_BROWSERS_PATH = previousBrowsersPath;
      }

      await withAuthorizationBrowser('database-g3-unapproved-ua', async ({page, session, report: negReport}) => {
        await page.goto(origin);
        const runAuthorityProbe = async (queryKey, platform, userAgent) => {
          await session.send('Emulation.setUserAgentOverride', {platform, userAgent});
          return page.evaluate(async (key) => {
            const protocol = 'openfsn.ofsl.database.worker-lifecycle';
            const worker = new Worker(`/officialOpfsWorker.mjs?probe-${key}`, {type: 'module'});
            const channel = new MessageChannel();
            const relayWaiters = new Map();
            const waitForRelay = (action, timeoutMs = 10000) => new Promise((resolve, reject) => {
              const timer = setTimeout(() => { relayWaiters.delete(action); reject(new Error(`relay ${action} 超时`)); }, timeoutMs);
              relayWaiters.set(action, (msg) => { clearTimeout(timer); relayWaiters.delete(action); resolve(msg); });
            });
            channel.port1.addEventListener('message', (e) => relayWaiters.get(e.data?.action)?.(e.data));
            channel.port1.start();
            try {
              const ready = waitForRelay('ready');
              worker.postMessage({protocol, version: 1, action: 'bind', initialState: 'active'}, [channel.port2]);
              await ready;
              return await new Promise((resolve, reject) => {
                const timer = setTimeout(() => finish(new Error('g3-authority-probe 超时')), 30000);
                const finish = (err, val) => {
                  clearTimeout(timer);
                  worker.removeEventListener('message', onMsg);
                  worker.removeEventListener('error', onErr);
                  if (err) reject(err); else resolve(val);
                };
                const onMsg = (e) => { if (e.data?.action === 'g3-authority-probe-result') finish(null, e.data); };
                const onErr = (e) => finish(new Error(e.message));
                worker.addEventListener('message', onMsg);
                worker.addEventListener('error', onErr);
                worker.postMessage({action: 'g3-authority-probe'});
              });
            } finally {
              try {
                const suspended = waitForRelay('suspended');
                channel.port1.postMessage({protocol, version: 1, action: 'suspend'});
                await suspended;
              } finally {
                worker.terminate();
                channel.port1.close();
              }
            }
          }, queryKey);
        };
        const runPageCompiledWasmProbe = async (platform, userAgent) => {
          await session.send('Emulation.setUserAgentOverride', {platform, userAgent});
          return page.evaluate(async () => {
            const { default: factory } = await import('/database.js');
            const mod = await factory();
            const allocs = [];
            const allocBytes = (size) => {
              const ptr = Number(mod._ofsn_alloc(BigInt(size)));
              if (!ptr) throw new Error('ofsn_alloc 失败');
              allocs.push(ptr);
              return ptr;
            };
            try {
              const bytes = new TextEncoder().encode(JSON.stringify({
                schemaVersion: '1',
                targetId: 'page-linux-probe',
                limits: {},
                providerId: 'browser-volatile-fs-v1',
                roots: [{rootId: 'root', resourceDomain: 'database', uriRoot: 'datafile://database'}],
                initialization: {mode: 'new_volatile_epoch'},
              }));
              const cfgPtr = allocBytes(bytes.length);
              mod.HEAPU8.set(bytes, cfgPtr);
              const outPtr = allocBytes(32);
              const lenPtr = allocBytes(8);
              const status = Number(mod._ofsn_trusted_application_authority_create_v1(
                cfgPtr, BigInt(bytes.length), outPtr, 32n, lenPtr,
              ));
              if (status === 0) mod._ofsn_host_authority_shutdown_v1(outPtr, 32n);
              return {ok: true, authorityStatus: status, platform: navigator.platform, userAgent: navigator.userAgent};
            } finally {
              for (const ptr of allocs.reverse()) mod._ofsn_free(ptr);
            }
          });
        };
        const linuxUa = negReport.page.ua.replace('Windows NT 10.0; Win64; x64', 'X11; Linux x86_64');
        const probes = {
          linuxDesktopPositive: await runPageCompiledWasmProbe('Linux x86_64', linuxUa),
          linuxPlatformSpoofNegative: await runPageCompiledWasmProbe('Linuxs', linuxUa),
          win32LinuxMismatch: await runAuthorityProbe('win32-linux-mismatch', 'Linux x86_64', linuxUa),
          opera: await runAuthorityProbe('opera', 'Win32', `${negReport.page.ua} OPR/151.0.0.0`),
          seaMonkey: await runAuthorityProbe(
            'seamonkey', 'Win32',
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0 SeaMonkey/2.53.19',
          ),
          edgeShortFallback: await runAuthorityProbe('edg-119', 'Win32', `${negReport.page.ua} Edg/119.0.0`),
        };
        negReport.probes = probes;
        report.compiledWasmUaProbes = probes;
        report.unapprovedNegative = probes.opera;
      });
    });

    const expectedLabels = edgeExecutable ? ['edge', 'firefox'] : ['firefox'];
    for (const label of expectedLabels) {
      const entry = report.browsers[label];
      assert.ok(entry, `${label} 必须产出实测记录`);
      assert.equal(entry.pageEnv.crossOriginIsolated, true, `${label} 必须处于真实 COOP/COEP 隔离页`);
      assert.equal(entry.pageEnv.sharedArrayBuffer, true, `${label} 必须具备真实 SAB`);
      assert.equal(entry.exercise.ok, true, `${label} 官方 OPFS 全链路 CRUD 失败：${JSON.stringify(entry.exercise.error)}`);
      assert.equal(entry.exercise.inserted, true, `${label} insert 必须成功`);
      assert.equal(entry.exercise.immediateReadback, true, `${label} 写入后立即读回必须一致`);
      assert.equal(entry.exercise.transactionRollback, true, `${label} 事务回滚必须生效`);
      assert.equal(entry.exercise.transactionCommit, true, `${label} 事务提交必须生效`);
      assert.equal(entry.exercise.updated, true, `${label} update 后 INT64(9007199254740995) 必须精确读回`);
      assert.equal(entry.exercise.emptyPatchRejected, true, `${label} 空 patch 必须返回 -2`);
      assert.equal(entry.exercise.newAuthorityEpoch, true, `${label} 必须切换新 authority epoch`);
      assert.equal(entry.exercise.newAuthorityReadback, true, `${label} 新 authority 重开读回必须保留 INT64 数据`);
      assert.equal(entry.exercise.removed, true, `${label} remove 后记录必须消失`);
      assert.equal(entry.exercise.closed, true, `${label} 资源必须干净释放`);
    }
    assert.equal(report.compiledWasmUaProbes?.linuxDesktopPositive?.ok, true, JSON.stringify(report.compiledWasmUaProbes));
    assert.equal(report.compiledWasmUaProbes?.linuxDesktopPositive?.platform, 'Linux x86_64');
    assert.equal(report.compiledWasmUaProbes?.linuxDesktopPositive?.authorityStatus, 0,
      `已编译 database.wasm 在 Linux x86_64 桌面正例必须准入(0)，实际 ${report.compiledWasmUaProbes?.linuxDesktopPositive?.authorityStatus}`);
    for (const [key, label] of [
      ['linuxPlatformSpoofNegative', 'Linuxs 伪造 platform'],
      ['win32LinuxMismatch', 'Worker Win32/Linux 不匹配'],
      ['opera', 'Opera UA'],
      ['seaMonkey', 'SeaMonkey UA'],
      ['edgeShortFallback', 'Edge 旧版三段 UA'],
    ]) {
      assert.equal(report.compiledWasmUaProbes?.[key]?.ok, true, JSON.stringify(report.compiledWasmUaProbes?.[key]));
      assert.equal(report.compiledWasmUaProbes?.[key]?.authorityStatus, -5,
        `已编译 database.wasm 必须拒绝 ${label}(-5)，实际 ${report.compiledWasmUaProbes?.[key]?.authorityStatus}`);
    }
    report.passed = true;
  } catch (error) {
    report.passed = false;
    report.error = error?.stack ?? String(error);
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    writeFileSync(resolve(directory, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
  }
});
