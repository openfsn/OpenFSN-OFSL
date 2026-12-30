// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 官方 Web 包 G3 竞争、取消、排空、获锁后竞态与禁止延迟重放验收。
import assert from 'node:assert/strict';
import test from 'node:test';
import { withAuthorizationBrowser } from '../../runtime/browserAuthorizationHostSupport.mjs';
import { requiredPackageRoot, withOfficialWebPackageAssets } from './officialOpfsBrowserSupport.mjs';

function failureHasCode(error, code) {
  for (let current = error; current; current = current.cause) {
    if (Number(current.code) === code) return true;
  }
  return false;
}

test('官方 Web 包无显式事务同物理库写竞争按期限失败(-8)、默认预算等待写入并支持并发串行读回', {
  timeout: 120000, skip: !process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT,
}, async () => {
  const packageRoot = requiredPackageRoot();
  await withOfficialWebPackageAssets(packageRoot, (origin, wasmRoot, permissionCatalog, proxyRequests) =>
    withAuthorizationBrowser('database-g3-untx-contention', async ({page, report}) => {
      report.assets = {packageRoot, wasmRoot};
      report.opfsProxyRequests = proxyRequests;
      report.permissionCatalogCompatibilityId = permissionCatalog.compatibilityId;
      await page.goto(origin);
      const result = await page.evaluate(async (compatibilityId) => {
        const {createG3WorkerGroup} = await import('/officialOpfsG3PageHarness.mjs');
        const {createBoundWorker, request, cleanupAll, waitForWorkerMessage} = createG3WorkerGroup();
        let databaseFilename = null;
        const output = {};
        try {
          const holder = await createBoundWorker('g3-holder');
          const fastTimeout = await createBoundWorker('g3-untx-300ms');
          const defaultWaiter = await createBoundWorker('g3-untx-default');
          output.holderContext = await request(holder, 'lock-context', {compatibilityId, databaseId: 'matrix'});
          databaseFilename = output.holderContext.databaseFilename ?? null;
          if (!output.holderContext.ok) return output;
          output.fastContext = await request(fastTimeout, 'lock-context', {compatibilityId, databaseId: 'matrix-alias'});
          output.waiterContext = await request(defaultWaiter, 'lock-context', {compatibilityId, databaseId: 'matrix-alias-2'});
          if (!output.fastContext.ok || !output.waiterContext.ok) return output;

          output.holderPrepared = await request(holder, 'lock-prepare',
            {compatibilityId, timeoutMs: null, seedDatabase: true});
          if (!output.holderPrepared.ok) return output;
          // 无显式事务的两个竞争者都在持锁前已打开 Session 与 Repository。
          // 实测 Windows Chromium 冷开 OPFS Session 约 88-95ms，使用 300ms 稳定完成未竞争开库，
          // 再测持锁期无显式事务写入的限时失败(-8)；50ms 开库竞争仍由 officialOpfsBrowser.test.mjs 覆盖。
          output.fastOpen = await request(fastTimeout, 'g3-untx-open', {timeoutMs: 300});
          output.waiterOpen = await request(defaultWaiter, 'g3-untx-open', {timeoutMs: null});
          if (!output.fastOpen.ok || !output.waiterOpen.ok) return output;

          output.holderLock = await request(holder, 'lock-hold', {compatibilityId, rowId: '501', rowValue: '1501'});
          if (!output.holderLock.ok) return output;

          const fastStarted = waitForWorkerMessage(fastTimeout.worker, 'g3-untx-insert-started', 10000);
          const fastInsert = request(fastTimeout, 'g3-untx-insert', {rowId: '502', rowValue: '1502'}, 10000);
          output.fastStarted = await fastStarted;
          output.fastInsert = await fastInsert;

          const waiterStarted = waitForWorkerMessage(defaultWaiter.worker, 'g3-untx-insert-started', 10000);
          const waiterInsert = request(defaultWaiter, 'g3-untx-insert',
            {rowId: '503', rowValue: '1503', verifyReadback: true}, 20000);
          output.waiterStarted = await waiterStarted;
          // 维持持锁 350ms（超过 300ms 限时预算），证实默认 30000ms 预算不会被误判为短超时。
          await new Promise((resolve) => setTimeout(resolve, 350));
          output.holderRelease = await request(holder, 'lock-release', {compatibilityId});
          output.waiterInsert = await waiterInsert;

          // 两个无显式事务 Session 并发写入同一物理库，串行完成后均应持久化。
          const [concurrentA, concurrentC] = await Promise.all([
            request(holder, 'g3-untx-insert', {rowId: '504', rowValue: '1504', verifyReadback: true}, 20000),
            request(defaultWaiter, 'g3-untx-insert', {rowId: '505', rowValue: '1505', verifyReadback: true}, 20000),
          ]);
          output.concurrentA = concurrentA;
          output.concurrentC = concurrentC;

          const verifier = await createBoundWorker('g3-untx-verifier');
          output.readback = await request(verifier, 'g3-verify-readback', {
            compatibilityId,
            databaseId: 'matrix',
            checkIds: ['501', '502', '503', '504', '505'],
          });
          return output;
        } catch (error) {
          output.setupError = {name: error?.name ?? 'Error', message: error?.message ?? String(error)};
          return output;
        } finally {
          await cleanupAll(output, databaseFilename);
        }
      }, permissionCatalog.compatibilityId);

      report.untxContention = result;
      assert.equal(result.setupError, undefined, JSON.stringify(result.setupError));
      assert.equal(result.holderContext?.databaseFilename, result.fastContext?.databaseFilename);
      assert.equal(result.holderContext?.databaseFilename, result.waiterContext?.databaseFilename);
      assert.equal(result.fastOpen?.ok, true, JSON.stringify(result.fastOpen?.error));
      assert.equal(result.waiterOpen?.ok, true, JSON.stringify(result.waiterOpen?.error));
      assert.equal(result.fastStarted?.stage, 'before Repository.insert');
      assert.equal(result.fastInsert?.ok, true, JSON.stringify(result.fastInsert?.error));
      assert.equal(result.fastInsert?.insertOk, false, '持锁期间无显式事务写入必须按 300ms 超时失败');
      assert.equal(failureHasCode(result.fastInsert?.error, -8), true,
        `300ms 无事务写入超时必须返回 -8，实际：${JSON.stringify(result.fastInsert?.error)}`);
      assert.ok(result.fastInsert?.elapsedMs >= 260 && result.fastInsert?.elapsedMs <= 600,
        `300ms 无事务写入应在 deadline 附近结束，实际 ${result.fastInsert?.elapsedMs}ms`);

      assert.equal(result.waiterStarted?.stage, 'before Repository.insert');
      assert.equal(result.holderRelease?.ok, true, JSON.stringify(result.holderRelease?.error));
      assert.equal(result.waiterInsert?.ok, true, JSON.stringify(result.waiterInsert?.error));
      assert.equal(result.waiterInsert?.insertOk, true, JSON.stringify(result.waiterInsert?.error));
      assert.equal(result.waiterInsert?.affectedRows, '1');
      assert.equal(result.waiterInsert?.commitState, 2);
      assert.equal(result.waiterInsert?.readbackMatches, true);

      assert.equal(result.concurrentA?.insertOk, true, JSON.stringify(result.concurrentA?.error));
      assert.equal(result.concurrentC?.insertOk, true, JSON.stringify(result.concurrentC?.error));
      assert.equal(result.concurrentA?.readbackMatches, true);
      assert.equal(result.concurrentC?.readbackMatches, true);

      assert.deepEqual(result.readback?.rows, {
        '501': null,
        '502': null,
        '503': '1503',
        '504': '1504',
        '505': '1505',
      }, '独立新 authority 读回必须确认回滚行与超时行无残留、成功写入全部持久化');
      assert.ok(result.databaseCleanup?.removed || result.databaseCleanup?.alreadyAbsent);
    }));
});

test('官方 Web 包无显式事务竞争期撤权(-9)、Context销毁(-4)、teardown排空(-4)且禁止延迟重放', {
  timeout: 120000, skip: !process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT,
}, async () => {
  const packageRoot = requiredPackageRoot();
  await withOfficialWebPackageAssets(packageRoot, (origin, wasmRoot, permissionCatalog, proxyRequests) =>
    withAuthorizationBrowser('database-g3-cancel-drain-no-replay', async ({page, report}) => {
      report.assets = {packageRoot, wasmRoot};
      report.opfsProxyRequests = proxyRequests;
      report.permissionCatalogCompatibilityId = permissionCatalog.compatibilityId;
      await page.goto(origin);
      const result = await page.evaluate(async (compatibilityId) => {
        const {createG3WorkerGroup} = await import('/officialOpfsG3PageHarness.mjs');
        const {createBoundWorker, request, suspendWorker, cleanupAll, waitForWorkerMessage} = createG3WorkerGroup();
        let databaseFilename = null;
        const output = {};
        try {
          const holder = await createBoundWorker('g3-cancel-holder');
          const revoked = await createBoundWorker('g3-cancel-revoked');
          const destroyed = await createBoundWorker('g3-cancel-destroyed');
          const tornDown = await createBoundWorker('g3-cancel-teardown');
          output.holderContext = await request(holder, 'lock-context', {compatibilityId, databaseId: 'matrix'});
          databaseFilename = output.holderContext.databaseFilename ?? null;
          output.revokedContext = await request(revoked, 'lock-context', {compatibilityId, databaseId: 'matrix-revoked'});
          output.destroyedContext = await request(destroyed, 'lock-context', {compatibilityId, databaseId: 'matrix-destroyed'});
          output.teardownContext = await request(tornDown, 'lock-context', {compatibilityId, databaseId: 'matrix-teardown'});
          if (![output.holderContext, output.revokedContext, output.destroyedContext, output.teardownContext]
              .every((item) => item.ok)) return output;

          output.holderPrepared = await request(holder, 'lock-prepare',
            {compatibilityId, timeoutMs: null, seedDatabase: true});
          output.revokedOpen = await request(revoked, 'g3-untx-open', {timeoutMs: 5000});
          output.destroyedOpen = await request(destroyed, 'g3-untx-open', {timeoutMs: 5000});
          output.teardownOpen = await request(tornDown, 'g3-untx-open', {timeoutMs: 5000});
          if (![output.holderPrepared, output.revokedOpen, output.destroyedOpen, output.teardownOpen]
              .every((item) => item.ok)) return output;

          output.holderLock = await request(holder, 'lock-hold', {compatibilityId, rowId: '600', rowValue: '1600'});
          if (!output.holderLock.ok) return output;

          const rStart = waitForWorkerMessage(revoked.worker, 'g3-untx-insert-started', 10000);
          const rCall = request(revoked, 'g3-untx-insert', {rowId: '601', rowValue: '1601'}, 15000);
          const dStart = waitForWorkerMessage(destroyed.worker, 'g3-untx-insert-started', 10000);
          const dCall = request(destroyed, 'g3-untx-insert', {rowId: '602', rowValue: '1602'}, 15000);
          const tStart = waitForWorkerMessage(tornDown.worker, 'g3-untx-insert-started', 10000);
          const tCall = request(tornDown, 'g3-untx-insert', {rowId: '603', rowValue: '1603'}, 15000);
          await Promise.all([rStart, dStart, tStart]);
          await new Promise((resolve) => setTimeout(resolve, 40));

          output.revokedAck = await suspendWorker(revoked);
          output.destroyedAction = await request(destroyed, 'g3-destroy-context', {}, 10000);
          output.teardownAction = await request(tornDown, 'g3-teardown', {}, 10000);

          output.revokedInsert = await rCall;
          output.destroyedInsert = await dCall;
          output.teardownInsert = await tCall;

          // 释放持锁方并留出事件循环窗口，再用新 authority 读回证明取消的写入没有迟到执行。
          output.holderRelease = await request(holder, 'lock-release', {compatibilityId});
          await new Promise((resolve) => setTimeout(resolve, 80));

          const verifier = await createBoundWorker('g3-cancel-verifier');
          output.readback = await request(verifier, 'g3-verify-readback', {
            compatibilityId,
            databaseId: 'matrix',
            checkIds: ['600', '601', '602', '603'],
            recoveryRowId: '604',
            recoveryRowValue: '1604',
          });
          return output;
        } catch (error) {
          output.setupError = {name: error?.name ?? 'Error', message: error?.message ?? String(error)};
          return output;
        } finally {
          await cleanupAll(output, databaseFilename);
        }
      }, permissionCatalog.compatibilityId);

      report.cancelDrain = result;
      assert.equal(result.setupError, undefined, JSON.stringify(result.setupError));
      assert.equal(result.revokedAck?.action, 'suspended');
      assert.equal(result.revokedInsert?.insertOk, false);
      assert.equal(failureHasCode(result.revokedInsert?.error, -9), true,
        `排队期撤权必须返回 -9，实际：${JSON.stringify(result.revokedInsert?.error)}`);
      assert.equal(result.destroyedAction?.ok, true, JSON.stringify(result.destroyedAction?.error));
      assert.equal(result.destroyedAction?.destroyed, true);
      assert.equal(result.destroyedInsert?.insertOk, false);
      assert.equal(failureHasCode(result.destroyedInsert?.error, -4), true,
        `排队期 Context 销毁必须返回 -4，实际：${JSON.stringify(result.destroyedInsert?.error)}`);
      assert.equal(result.teardownAction?.ok, true, JSON.stringify(result.teardownAction?.error));
      assert.equal(result.teardownAction?.tornDown, true);
      assert.equal(result.teardownInsert?.insertOk, false);
      assert.equal(failureHasCode(result.teardownInsert?.error, -4), true,
        `排队期 Runtime teardown 排空必须返回 -4，实际：${JSON.stringify(result.teardownInsert?.error)}`);

      assert.equal(result.holderRelease?.ok, true);
      assert.deepEqual(result.readback?.rows, {
        '600': null,
        '601': null,
        '602': null,
        '603': null,
      }, '释放持锁方后，撤权/Context销毁/teardown 取消的写入绝对不得延迟重放');
      assert.equal(result.readback?.recoveryWrite?.affectedRows, '1');
      assert.equal(result.readback?.recoveryWrite?.readbackMatches, true, '取消排空后数据库必须可恢复读写');
      assert.ok(result.databaseCleanup?.removed || result.databaseCleanup?.alreadyAbsent);
    }));
});

test('官方 Web 包获锁后进入 WASM 前竞态(Context销毁与teardown)拒绝执行且不泄漏锁', {
  timeout: 120000, skip: !process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT,
}, async () => {
  const packageRoot = requiredPackageRoot();
  await withOfficialWebPackageAssets(packageRoot, (origin, wasmRoot, permissionCatalog, proxyRequests) =>
    withAuthorizationBrowser('database-g3-post-grant-race', async ({page, report}) => {
      report.assets = {packageRoot, wasmRoot};
      report.opfsProxyRequests = proxyRequests;
      report.permissionCatalogCompatibilityId = permissionCatalog.compatibilityId;
      await page.goto(origin);
      const result = await page.evaluate(async (compatibilityId) => {
        const {createG3WorkerGroup} = await import('/officialOpfsG3PageHarness.mjs');
        const {createBoundWorker, request, cleanupAll, waitForWorkerMessage} = createG3WorkerGroup();
        let databaseFilename = null;
        const output = {};
        try {
          const holder = await createBoundWorker('g3-race-holder');
          const raceDestroy = await createBoundWorker('g3-race-destroy');
          const raceTeardown = await createBoundWorker('g3-race-teardown');
          output.holderContext = await request(holder, 'lock-context', {compatibilityId, databaseId: 'matrix'});
          databaseFilename = output.holderContext.databaseFilename ?? null;
          output.destroyContext = await request(raceDestroy, 'lock-context', {compatibilityId, databaseId: 'matrix-race-destroy'});
          output.teardownContext = await request(raceTeardown, 'lock-context', {compatibilityId, databaseId: 'matrix-race-teardown'});
          if (![output.holderContext, output.destroyContext, output.teardownContext].every((item) => item.ok)) return output;

          output.holderPrepared = await request(holder, 'lock-prepare',
            {compatibilityId, timeoutMs: null, seedDatabase: true});
          output.destroyOpen = await request(raceDestroy, 'g3-untx-open', {timeoutMs: 5000});
          output.teardownOpen = await request(raceTeardown, 'g3-untx-open', {timeoutMs: 5000});
          if (![output.holderPrepared, output.destroyOpen, output.teardownOpen].every((item) => item.ok)) return output;

          output.holderLock = await request(holder, 'lock-hold', {compatibilityId, rowId: '700', rowValue: '1700'});
          if (!output.holderLock.ok) return output;

          const dStart = waitForWorkerMessage(raceDestroy.worker, 'g3-untx-insert-started', 10000);
          const dCall = request(raceDestroy, 'g3-untx-insert',
            {rowId: '701', rowValue: '1701', postGrantRace: 'context-destroy'}, 15000);
          const tStart = waitForWorkerMessage(raceTeardown.worker, 'g3-untx-insert-started', 10000);
          const tCall = request(raceTeardown, 'g3-untx-insert',
            {rowId: '702', rowValue: '1702', postGrantRace: 'teardown'}, 15000);
          await Promise.all([dStart, tStart]);
          await new Promise((resolve) => setTimeout(resolve, 40));

          // 释放持锁方使浏览器真实授予排他锁给排队 Worker，从而触发获锁后进入 WASM 前竞态。
          output.holderRelease = await request(holder, 'lock-release', {compatibilityId});
          output.destroyRace = await dCall;
          output.teardownRace = await tCall;

          const verifier = await createBoundWorker('g3-race-verifier');
          output.readback = await request(verifier, 'g3-verify-readback', {
            compatibilityId,
            databaseId: 'matrix',
            checkIds: ['700', '701', '702'],
            recoveryRowId: '703',
            recoveryRowValue: '1703',
          });
          return output;
        } catch (error) {
          output.setupError = {name: error?.name ?? 'Error', message: error?.message ?? String(error)};
          return output;
        } finally {
          await cleanupAll(output, databaseFilename);
        }
      }, permissionCatalog.compatibilityId);

      report.postGrantRace = result;
      assert.equal(result.setupError, undefined, JSON.stringify(result.setupError));
      assert.equal(result.destroyRace?.postGrantTriggered, true, '必须真实命中获锁后 Context 销毁竞态');
      assert.equal(result.destroyRace?.insertOk, false);
      assert.equal(result.destroyRace?.destroyCompleted, true);
      assert.equal(failureHasCode(result.destroyRace?.error, -4), true,
        `获锁后 Context 销毁竞态必须返回 -4，实际：${JSON.stringify(result.destroyRace?.error)}`);
      assert.equal(result.teardownRace?.postGrantTriggered, true, '必须真实命中获锁后 teardown 竞态');
      assert.equal(result.teardownRace?.insertOk, false);
      assert.equal(result.teardownRace?.teardownCompleted, true);
      assert.equal(failureHasCode(result.teardownRace?.error, -4), true,
        `获锁后 teardown 竞态必须返回 -4，实际：${JSON.stringify(result.teardownRace?.error)}`);
      assert.deepEqual(result.readback?.rows, {'700': null, '701': null, '702': null},
        '获锁后进入 WASM 前取消的写入绝对不得落盘');
      assert.equal(result.readback?.recoveryWrite?.affectedRows, '1');
      assert.equal(result.readback?.recoveryWrite?.readbackMatches, true,
        '竞态失败后必须立刻归还 Web Lock，后续独立写入可读回');
      assert.ok(result.databaseCleanup?.removed || result.databaseCleanup?.alreadyAbsent);
    }));
});
