// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 正式 Web 包消费验证：通过公开 authority/Context 和生成 SDK 完成 OPFS 数据库读写。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { sourceRoot, withAuthorizationBrowser } from '../../runtime/browserAuthorizationHostSupport.mjs';
import { requiredPackageRoot, withOfficialWebPackageAssets } from './officialOpfsBrowserSupport.mjs';

test('database Web 包经公开 Context 在新 authority 下读回 OPFS 数据', {
  timeout: 120000, skip: !process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT,
}, async () => {
  const packageRoot = requiredPackageRoot();
  const vector = JSON.parse(readFileSync(resolve(sourceRoot, 'tests/modules/database/vectors/smoke.json'), 'utf8'))
    .find((item) => item.id === 'sqlite-entity-crud-persists-after-dispose-and-reopen');
  assert.ok(vector, '必须读取与 Native 共用的数据库 smoke 向量');
  const expectedStep = (id) => {
    const step = vector.steps.find((item) => item.id === id);
    assert.ok(step, `共享 CRUD 向量缺少 ${id}`);
    return step;
  };
  const inserted = expectedStep('read-inserted-record').expect.json;
  const updated = expectedStep('read-updated-record').expect.json;
  const reopened = expectedStep('read-after-reopen').expect.json;
  const rowId = inserted.fields.id.int64Value;
  const initialValue = inserted.fields.value.int64Value;
  const expectedValue = updated.fields.value.int64Value;
  assert.equal(reopened.fields.value.int64Value, expectedValue,
    '共享向量重开读回值须等于 update 后的值');
  for (const value of [rowId, initialValue, expectedValue]) {
    assert.ok(typeof value === 'string' && /^-?\d+$/u.test(value),
      '共享向量须提供十进制主键与 INT64 值');
  }
  await withOfficialWebPackageAssets(packageRoot, (origin, wasmRoot, permissionCatalog, proxyRequests) =>
    withAuthorizationBrowser('database-official-opfs-package', async ({page, report}) => {
      report.assets = {packageRoot, wasmRoot};
      report.opfsProxyRequests = proxyRequests;
      report.browserConsoleMessages = [];
      page.on('console', (message) => report.browserConsoleMessages.push({
        type: message.type(), text: message.text(), location: message.location(),
      }));
      report.permissionCatalogCompatibilityId = permissionCatalog.compatibilityId;
      report.vector = {id: vector.id, rowId, initialValue, updatedValue: expectedValue};
      await page.goto(origin);
      report.environment = await page.evaluate(() => ({
        crossOriginIsolated: globalThis.crossOriginIsolated,
        sharedArrayBuffer: typeof globalThis.SharedArrayBuffer === 'function',
        visibilityState: document.visibilityState,
      }));
      assert.equal(report.environment.crossOriginIsolated, true);
      assert.equal(report.environment.sharedArrayBuffer, true);
      assert.equal(report.environment.visibilityState, 'visible', 'Web smoke 必须从可见页面绑定 Worker');
      const result = await page.evaluate(async ({rowId, initialValue, updatedValue, compatibilityId}) => {
        const waitForWorkerMessage = (worker, action, timeoutMs, failureAction = null) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => finish(new Error(`Worker ${action} 超时`)), timeoutMs);
          const finish = (error, value) => {
            clearTimeout(timer);
            worker.removeEventListener('message', onMessage);
            worker.removeEventListener('error', onError);
            if (error) reject(error); else resolve(value);
          };
          const onMessage = (event) => {
            if (event.data?.action === action || event.data?.action === failureAction) finish(null, event.data);
          };
          const onError = (event) => finish(new Error(event.message));
          worker.addEventListener('message', onMessage);
          worker.addEventListener('error', onError);
        });
        const protocol = 'openfsn.ofsl.database.worker-lifecycle';
        const protocolVersion = 1;
        const worker = new Worker('/officialOpfsWorker.mjs?opfs-sanity-check', {type: 'module'});
        const channel = new MessageChannel();
        const waiters = new Map();
        const relayErrors = [];
        let revoked = document.visibilityState !== 'visible' || document.hidden;
        let revocationPromise = null;
        const waitForRelay = (action, timeoutMs = 5000) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            waiters.delete(action);
            reject(new Error(`Worker 生命周期中继 ${action} 超时`));
          }, timeoutMs);
          waiters.set(action, (message) => {
            clearTimeout(timer);
            waiters.delete(action);
            resolve(message);
          });
        });
        channel.port1.addEventListener('message', (event) => {
          const resolve = waiters.get(event.data?.action);
          if (resolve) resolve(event.data);
        });
        channel.port1.start();
        const send = (action, reply) => {
          const acknowledgement = waitForRelay(reply);
          channel.port1.postMessage({protocol, version: protocolVersion, action});
          return acknowledgement;
        };
        const runInvalidLifecycleFrame = async (frame) => {
          const invalidWorker = new Worker('/officialOpfsWorker.mjs', {type: 'module'});
          const invalidChannel = new MessageChannel();
          const invalidWaiters = new Map();
          const waitForInvalidRelay = (action) => new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              invalidWaiters.delete(action);
              reject(new Error(`非法帧撤权回执 ${action} 超时`));
            }, 5000);
            invalidWaiters.set(action, (message) => {
              clearTimeout(timer);
              invalidWaiters.delete(action);
              resolve(message);
            });
          });
          invalidChannel.port1.addEventListener('message', (event) => {
            invalidWaiters.get(event.data?.action)?.(event.data);
          });
          invalidChannel.port1.start();
          try {
            const ready = waitForInvalidRelay('ready');
            invalidWorker.postMessage({protocol, version: protocolVersion, action: 'bind',
              initialState: 'active'}, [invalidChannel.port2]);
            await ready;
            invalidWorker.postMessage({action: 'lifecycle-arm', rowValue: updatedValue, compatibilityId});
            const armed = await waitForWorkerMessage(invalidWorker, 'lifecycle-armed', 10000,
              'lifecycle-arm-result');
            if (!armed.ok) throw new Error(`非法帧撤权探针建立失败：${JSON.stringify(armed.error)}`);
            const suspended = waitForInvalidRelay('suspended');
            invalidChannel.port1.postMessage(frame);
            const acknowledgement = await suspended;
            invalidWorker.postMessage({action: 'lifecycle-probe', rowValue: updatedValue, compatibilityId});
            const lifecycle = await waitForWorkerMessage(invalidWorker, 'lifecycle-probe-result', 10000);
            return {armed, acknowledgement, lifecycle};
          } finally {
            invalidWorker.terminate();
            invalidChannel.port1.close();
          }
        };
        const revoke = () => {
          if (revoked) return revocationPromise ?? Promise.resolve({alreadyRevoked: true});
          revoked = true;
          revocationPromise = send('suspend', 'suspended');
          return revocationPromise;
        };
        const onVisibilityChange = () => {
          if (document.hidden) revoke().catch((error) => relayErrors.push(error.message));
        };
        const onFreeze = () => revoke().catch((error) => relayErrors.push(error.message));
        const onPageHide = () => revoke().catch((error) => relayErrors.push(error.message));
        document.addEventListener('visibilitychange', onVisibilityChange);
        document.addEventListener('freeze', onFreeze);
        window.addEventListener('pagehide', onPageHide);
        try {
          const ready = waitForRelay('ready');
          worker.postMessage({protocol, version: protocolVersion, action: 'bind',
            initialState: revoked ? 'suspended' : 'active'}, [channel.port2]);
          await ready;
          worker.postMessage({action: 'exercise', rowId, initialValue,
            rowValue: updatedValue, compatibilityId});
          const database = await waitForWorkerMessage(worker, 'exercise-result', 60000);
          if (!database.ok) throw new Error(`Worker OPFS CRUD smoke 失败：${JSON.stringify(database.error)}`);
          worker.postMessage({action: 'lifecycle-arm', rowValue: updatedValue, compatibilityId});
          const armed = await waitForWorkerMessage(worker, 'lifecycle-armed', 10000, 'lifecycle-arm-result');
          if (!armed.ok) throw new Error(`Worker 撤权探针建立失败：${JSON.stringify({
            error: armed.error, firstManagerEpoch: database.firstManagerEpoch,
            secondManagerEpoch: database.secondManagerEpoch,
          })}`);
          document.dispatchEvent(new Event('freeze'));
          await revoke();
          await send('resume', 'resume-ignored');
          worker.postMessage({action: 'lifecycle-probe', rowValue: updatedValue, compatibilityId});
          const lifecycle = await waitForWorkerMessage(worker, 'lifecycle-probe-result', 10000);
          const invalidLifecycle = await runInvalidLifecycleFrame(
            {protocol, version: protocolVersion, action: 'unknown-command'});
          const invalidProtocolLifecycle = await runInvalidLifecycleFrame(
            {protocol: `${protocol}.invalid`, version: protocolVersion, action: 'suspend'});
          const plainWorker = new Worker('/officialOpfsWorker.mjs', {type: 'module'});
          const noRelayStarted = performance.now();
          let noRelay;
          try {
            plainWorker.postMessage({action: 'initialize'});
            noRelay = await waitForWorkerMessage(plainWorker, 'initialize-result', 10000);
          } finally { plainWorker.terminate(); }
          const noRelayElapsedMs = performance.now() - noRelayStarted;
          return {...database, noRelay: {...noRelay, elapsedMs: noRelayElapsedMs},
            lifecycle: {armed, ...lifecycle}, invalidLifecycle, invalidProtocolLifecycle, relayErrors};
        } finally {
          worker.terminate();
          document.removeEventListener('visibilitychange', onVisibilityChange);
          document.removeEventListener('freeze', onFreeze);
          window.removeEventListener('pagehide', onPageHide);
          channel.port1.close();
        }
      }, {rowId, initialValue, updatedValue: expectedValue,
        compatibilityId: permissionCatalog.compatibilityId});
      report.database = result;
      if (result.databaseFilename) {
        report.cleanup = await page.evaluate(async (filename) => {
          const root = await navigator.storage.getDirectory();
          try {
            await root.removeEntry(filename.slice(1));
            return {removedSyntheticDatabases: 1};
          } catch (error) {
            if (error?.name !== 'NotFoundError') throw error;
            return {removedSyntheticDatabases: 0, alreadyAbsent: true};
          }
        }, result.databaseFilename);
      }
      assert.equal(result.ok, true, JSON.stringify(result.error));
      assert.equal(result.ready, true);
      assert.equal(result.sameModule, true);
      assert.equal(result.openAttempted, true);
      assert.equal(result.databaseOpenCount, 2);
      assert.equal(result.sameDatabaseFilename, true);
      assert.equal(result.newAuthorityEpoch, true);
      assert.equal(result.inserted, true);
      assert.equal(result.immediateReadback, true);
      assert.equal(result.transactionRollback, true, 'rollback 后插入的记录不得残留');
      assert.equal(result.transactionCommit, true, '显式事务更新必须成功提交');
      assert.equal(result.updated, true, '共享向量的 update 必须读回新值');
      assert.equal(result.emptyPatchRejected, true, '空 patch 必须按共享向量拒绝');
      assert.equal(result.newAuthorityReadback, true);
      assert.equal(result.removed, true, '共享向量的 remove 必须删除持久化记录');
      assert.equal(result.lifecycleSeeded, true, '生命周期撤权用例须使用独立持久化行');
      assert.equal(result.closed, true);
      assert.equal(result.noRelay.ready, false, '未绑定页面中继的 Worker 必须 fail closed');
      assert.ok(JSON.stringify(result.noRelay.error).includes('生命周期中继'),
        '缺少页面中继必须返回可诊断失败');
      assert.ok(result.noRelay.elapsedMs < 9000, '缺少页面中继不得无限等待');
      assert.equal(result.lifecycle.armed.ok, true, '撤权前必须持有有效数据库 authority');
      assert.equal(result.lifecycle.oldAuthorityDenied, true, '页面 freeze 后旧 authority 必须失效');
      assert.equal(result.lifecycle.newAuthorityDenied, true, '页面 freeze 后不得恢复或新建 authority');
      assert.deepEqual(result.lifecycle.cleanupErrors, [], '撤权后数据库与 authority 纯清理必须完成');
      for (const [name, resultSet] of Object.entries({
        unknownAction: result.invalidLifecycle,
        invalidProtocol: result.invalidProtocolLifecycle,
      })) {
        assert.equal(resultSet.armed.ok, true, `${name} 帧探针须先持有有效数据库 authority`);
        assert.equal(resultSet.acknowledgement.action, 'suspended', `${name} 生命周期帧须立即撤权`);
        assert.equal(resultSet.lifecycle.oldAuthorityDenied, true, `${name} 帧必须撤销已有 authority`);
        assert.equal(resultSet.lifecycle.newAuthorityDenied, true, `${name} 帧后不得新建 authority`);
        assert.deepEqual(resultSet.lifecycle.cleanupErrors, [], `${name} 帧撤权后仍须完成清理`);
      }
      assert.deepEqual(result.relayErrors, [], '页面生命周期中继不得超时');
    }));
});

test('官方 Web 包真实 OPFS 锁竞争按 50ms 期限失败、释放后可重试', {
  timeout: 120000, skip: !process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT,
}, async () => {
  const packageRoot = requiredPackageRoot();
  await withOfficialWebPackageAssets(packageRoot, (origin, wasmRoot, permissionCatalog, proxyRequests) =>
    withAuthorizationBrowser('database-official-opfs-lock-deadline', async ({page, report}) => {
      report.assets = {packageRoot, wasmRoot};
      report.opfsProxyRequests = proxyRequests;
      report.permissionCatalogCompatibilityId = permissionCatalog.compatibilityId;
      await page.goto(origin);
      const result = await page.evaluate(async (compatibilityId) => {
        const protocol = 'openfsn.ofsl.database.worker-lifecycle';
        const protocolVersion = 1;
        const waitForWorkerMessage = (worker, action, timeoutMs = 30000) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => finish(new Error(`Worker ${action} 超时`)), timeoutMs);
          const finish = (error, value) => {
            clearTimeout(timer);
            worker.removeEventListener('message', onMessage);
            worker.removeEventListener('error', onError);
            if (error) reject(error); else resolve(value);
          };
          const onMessage = (event) => {
            if (event.data?.action === action) finish(null, event.data);
          };
          const onError = (event) => finish(new Error(event.message));
          worker.addEventListener('message', onMessage);
          worker.addEventListener('error', onError);
        });
        const workers = [];
        const createBoundWorker = async (name) => {
          const worker = new Worker(`/officialOpfsWorker.mjs?${name}`, {type: 'module'});
          const bound = {worker, port: null, waitForRelay: null, ready: false,
            suspended: false, suspendAcknowledgement: null};
          workers.push(bound);
          const channel = new MessageChannel();
          bound.port = channel.port1;
          const relayWaiters = new Map();
          const waitForRelay = (action, timeoutMs = 10000) => new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              relayWaiters.delete(action);
              reject(new Error(`Worker 生命周期中继 ${action} 超时`));
            }, timeoutMs);
            relayWaiters.set(action, (message) => {
              clearTimeout(timer);
              relayWaiters.delete(action);
              resolve(message);
            });
          });
          bound.waitForRelay = waitForRelay;
          channel.port1.addEventListener('message', (event) => relayWaiters.get(event.data?.action)?.(event.data));
          channel.port1.start();
          const ready = waitForRelay('ready');
          worker.postMessage({protocol, version: protocolVersion, action: 'bind', initialState: 'active'},
            [channel.port2]);
          const acknowledgement = await ready;
          if (acknowledgement.action !== 'ready') throw new Error(`Worker ${name} 生命周期绑定失败`);
          bound.ready = true;
          return bound;
        };
        const request = async (bound, action, fields = {}, timeoutMs = 30000) => {
          const response = waitForWorkerMessage(bound.worker, `${action}-result`, timeoutMs);
          bound.worker.postMessage({action, ...fields});
          return response;
        };
        let databaseFilename = null;
        let databaseCleanup = null;
        const result = {};
        try {
          const holder = await createBoundWorker('database-lock-holder');
          const contender = await createBoundWorker('database-lock-contender');
          const revokedWaiter = await createBoundWorker('database-lock-revoked-waiter');
          result.holderContext = await request(holder, 'lock-context', {compatibilityId, databaseId: 'matrix'});
          databaseFilename = result.holderContext.databaseFilename ?? null;
          if (!result.holderContext.ok) return result;
          result.contenderContext = await request(contender, 'lock-context',
            {compatibilityId, databaseId: 'matrix-alias'});
          if (!result.contenderContext.ok) return result;
          result.revokedWaiterContext = await request(revokedWaiter, 'lock-context',
            {compatibilityId, databaseId: 'matrix-revoked'});
          if (!result.revokedWaiterContext.ok) return result;
          result.holderPrepared = await request(holder, 'lock-prepare',
            {compatibilityId, timeoutMs: null, seedDatabase: true});
          if (!result.holderPrepared.ok) return result;
          result.holderLock = await request(holder, 'lock-hold',
            {compatibilityId, rowId: '407', rowValue: '1407'});
          if (!result.holderLock.ok) return result;
          const contenderOpenStarted = waitForWorkerMessage(contender.worker, 'lock-open-started', 10000);
          const contenderOpenResponse = request(contender, 'lock-open', {compatibilityId, timeoutMs: 50}, 10000);
          result.contenderOpenStarted = await contenderOpenStarted;
          result.contenderOpen = await contenderOpenResponse;
          if (!result.contenderOpen.ok || result.contenderOpen.databaseOpenOk) return result;
          const revokedOpenStarted = waitForWorkerMessage(revokedWaiter.worker, 'lock-open-started', 10000);
          const revokedOpenResponse = request(revokedWaiter, 'lock-open',
            {compatibilityId, timeoutMs: 5000}, 15000);
          result.revokedWaiterOpenStarted = await revokedOpenStarted;
          const revokedWaiterSuspended = revokedWaiter.waitForRelay('suspended');
          revokedWaiter.port.postMessage({protocol, version: protocolVersion, action: 'suspend'});
          revokedWaiter.suspendAcknowledgement = await revokedWaiterSuspended;
          revokedWaiter.suspended = true;
          result.revokedWaiterSuspended = revokedWaiter.suspendAcknowledgement;
          result.revokedWaiterOpen = await revokedOpenResponse;
          result.holderRelease = await request(holder, 'lock-release', {compatibilityId});
          if (!result.holderRelease.ok) return result;
          result.contenderReopen = await request(contender, 'lock-reopen',
            {compatibilityId, heldRowId: '407', rowId: '408', rowValue: '1408'});
          if (!result.contenderReopen.ok) return result;
          result.holderClosed = await request(holder, 'lock-close', {}, 10000);
          return result;
        } catch (error) {
          result.setupError = {name: error?.name ?? 'Error', message: error?.message ?? String(error),
            ...(Number.isInteger(error?.code) ? {code: error.code} : {})};
          return result;
        } finally {
          for (const bound of [...workers].reverse()) {
            if (!bound.ready) continue;
            try {
              const closed = await request(bound, 'lock-close', {}, 10000);
              result.workerCleanup ??= [];
              result.workerCleanup.push(closed);
            } catch (error) {
              result.workerCleanup ??= [];
              result.workerCleanup.push({error: error.message});
            }
          }
          for (const bound of workers) {
            try {
              if (bound.ready && !bound.suspended) {
                const suspended = bound.waitForRelay('suspended');
                bound.port.postMessage({protocol, version: protocolVersion, action: 'suspend'});
                bound.suspendAcknowledgement = await suspended;
                bound.suspended = true;
              }
              result.lifecycleCleanup ??= [];
              if (bound.suspendAcknowledgement) result.lifecycleCleanup.push(bound.suspendAcknowledgement);
            } catch (error) {
              result.lifecycleCleanup ??= [];
              result.lifecycleCleanup.push({error: error.message});
            }
            bound.worker.terminate();
            bound.port?.close();
          }
          if (databaseFilename) {
            try {
              const cleanup = await (async (filename) => {
                const root = await navigator.storage.getDirectory();
                try {
                  await root.removeEntry(filename.slice(1));
                  return {removed: true};
                } catch (error) {
                  if (error?.name !== 'NotFoundError') throw error;
                  return {removed: false, alreadyAbsent: true};
                }
              })(databaseFilename);
              databaseCleanup = cleanup;
              result.databaseCleanup = databaseCleanup;
            } catch (error) {
              result.databaseCleanup = {error: error.message};
            }
          }
        }
      }, permissionCatalog.compatibilityId);
      report.lockDeadline = result;
      assert.equal(result.setupError, undefined, JSON.stringify(result.setupError));
      assert.equal(result.holderContext?.ok, true, JSON.stringify(result.holderContext?.error));
      assert.equal(result.contenderContext?.ok, true, JSON.stringify(result.contenderContext?.error));
      assert.equal(result.revokedWaiterContext?.ok, true, JSON.stringify(result.revokedWaiterContext?.error));
      assert.equal(result.holderContext?.databaseId, 'matrix');
      assert.equal(result.contenderContext?.databaseId, 'matrix-alias');
      assert.equal(result.revokedWaiterContext?.databaseId, 'matrix-revoked');
      assert.equal(result.holderContext?.databaseFilename, result.contenderContext?.databaseFilename,
        '不同 authority 的逻辑别名必须映射到同一 OPFS 物理库');
      assert.equal(result.holderContext?.databaseFilename, result.revokedWaiterContext?.databaseFilename,
        '撤权等待者必须指向同一 OPFS 物理库');
      assert.equal(result.holderPrepared?.ok, true, JSON.stringify(result.holderPrepared?.error));
      assert.equal(result.holderLock?.ok, true, JSON.stringify(result.holderLock?.error));
      assert.equal(result.holderLock?.held, true);
      assert.equal(result.holderLock?.affectedRows, '1');
      assert.equal(result.holderLock?.readback, true, '锁必须由已写入并在事务中读回的真实行持有');
      assert.equal(result.contenderOpen?.ok, true, JSON.stringify(result.contenderOpen?.error));
      assert.equal(result.contenderOpenStarted?.action, 'lock-open-started');
      assert.equal(result.contenderOpenStarted?.stage, 'before Database.open',
        '开始回执只证明调用已启动，不代表已进入锁等待队列');
      assert.equal(result.contenderOpen?.databaseOpenOk, false,
        '真实锁持有期间，公开 Database.open 首次连接必须因 deadline 失败');
      assert.equal(result.contenderOpen?.stage, 'Database.open', '50ms 结果必须来自 Database.open，不混入 getRepository');
      const failureHasCode = (error, code) => {
        for (let current = error; current; current = current.cause) {
          if (Number(current.code) === code) return true;
        }
        return false;
      };
      assert.equal(failureHasCode(result.contenderOpen?.error, -8), true,
        'Database.open 的 50ms 期限耗尽必须返回 OFSN_ERR_TIMEOUT');
      assert.ok(result.contenderOpen?.elapsedMs >= 40 && result.contenderOpen?.elapsedMs <= 125,
        `Database.open 应在 50ms deadline 附近结束，实际 ${result.contenderOpen?.elapsedMs}ms`);
      assert.equal(result.revokedWaiterOpenStarted?.action, 'lock-open-started');
      assert.equal(result.revokedWaiterOpenStarted?.stage, 'before Database.open',
        '撤权等待测试回执只证明公开调用已启动');
      assert.equal(result.revokedWaiterSuspended?.action, 'suspended', '持锁期间必须完成等待者撤权');
      assert.equal(result.revokedWaiterOpen?.ok, true, JSON.stringify(result.revokedWaiterOpen?.error));
      assert.equal(result.revokedWaiterOpen?.databaseOpenOk, false,
        '持锁期间撤权的等待者不得完成 Database.open');
      assert.equal(result.revokedWaiterOpen?.stage, 'Database.open');
      assert.equal(failureHasCode(result.revokedWaiterOpen?.error, -9), true,
        '撤权等待者必须在锁释放前以 OFSN_ERR_PERMISSION_DENIED 结束');
      assert.equal(result.holderRelease?.ok, true, JSON.stringify(result.holderRelease?.error));
      assert.equal(result.holderRelease?.released, true);
      assert.equal(result.holderRelease?.heldRowAbsent, true, '持锁事务 rollback 后未提交行不得残留');
      assert.equal(result.contenderReopen?.ok, true, JSON.stringify(result.contenderReopen?.error));
      assert.equal(result.contenderReopen?.databaseOpenOk, true);
      assert.equal(result.contenderReopen?.getRepositoryOk, true);
      assert.equal(result.contenderReopen?.heldRowAbsent, true, 'rollback 后 B 的新 Session 必须读到持锁行不存在');
      assert.equal(result.contenderReopen?.affectedRows, '1', '释放锁后新会话可成功写入一行');
      assert.equal(result.contenderReopen?.readbackMatches, true, '新会话必须从正式 Repository 读回写入值');
      assert.equal(result.holderClosed?.ok, true, JSON.stringify(result.holderClosed?.error));
      assert.equal(result.holderClosed?.closed, true,
        'B 必须能在 A 的事务 rollback 后、A 的 Session dispose 前以默认预算重开');
      assert.deepEqual(result.workerCleanup?.map((item) => item.closed), [true, true, true],
        '三个 Worker 的 Repository、Session 与 Context 清理必须成功');
      assert.deepEqual(result.lifecycleCleanup?.map((item) => item.action), ['suspended', 'suspended', 'suspended'],
        '三个 Worker 完成数据库清理后必须收到撤权回执');
      assert.ok(result.databaseCleanup?.removed || result.databaseCleanup?.alreadyAbsent,
        '锁竞争测试的 OPFS 数据库必须清理');
    }));
});

test('官方 Web Runtime 在 OPFS VFS bootstrap 缺失时拒绝数据库初始化', {
  timeout: 120000, skip: !process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT,
}, async () => {
  const packageRoot = requiredPackageRoot();
  await withOfficialWebPackageAssets(packageRoot, (origin, wasmRoot, permissionCatalog, proxyRequests) =>
    withAuthorizationBrowser('database-official-opfs-vfs-unavailable', async ({page, report}) => {
      report.assets = {packageRoot, wasmRoot};
      report.opfsProxyRequests = proxyRequests;
      await page.goto(origin);
      const result = await page.evaluate(async () => {
        const protocol = 'openfsn.ofsl.database.worker-lifecycle';
        const protocolVersion = 1;
        const worker = new Worker('/officialOpfsWorker.mjs?database-opfs-vfs-unavailable', {type: 'module'});
        let channel = null;
        let boundReady = false;
        let waitForRelay = null;
        try {
          channel = new MessageChannel();
          const relayWaiters = new Map();
          waitForRelay = (action, timeoutMs = 10000) => new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              relayWaiters.delete(action);
              reject(new Error(`Worker 生命周期中继 ${action} 超时`));
            }, timeoutMs);
            relayWaiters.set(action, (message) => {
              clearTimeout(timer);
              relayWaiters.delete(action);
              resolve(message);
            });
          });
          channel.port1.addEventListener('message', (event) => relayWaiters.get(event.data?.action)?.(event.data));
          channel.port1.start();
          const ready = waitForRelay('ready');
          worker.postMessage({protocol, version: protocolVersion, action: 'bind', initialState: 'active'},
            [channel.port2]);
          const acknowledgement = await ready;
          if (acknowledgement.action !== 'ready') throw new Error('无 VFS Worker 生命周期绑定失败');
          boundReady = true;
          const response = new Promise((resolve, reject) => {
            const timer = setTimeout(() => finish(new Error('官方 Runtime 初始化等待超时')), 30000);
            const finish = (error, value) => {
              clearTimeout(timer);
              worker.removeEventListener('message', onMessage);
              worker.removeEventListener('error', onError);
              if (error) reject(error); else resolve(value);
            };
            const onMessage = (event) => {
              if (event.data?.action === 'initialize-result') finish(null, event.data);
            };
            const onError = (event) => finish(new Error(event.message));
            worker.addEventListener('message', onMessage);
            worker.addEventListener('error', onError);
          });
          worker.postMessage({action: 'initialize'});
          return await response;
        } finally {
          try {
            if (channel && boundReady) {
              const suspended = waitForRelay('suspended');
              channel.port1.postMessage({protocol, version: protocolVersion, action: 'suspend'});
              await suspended;
            }
          } finally {
            worker.terminate();
            channel?.port1.close();
          }
        }
      });
      report.initialization = result;
      assert.ok(proxyRequests.some((request) => request.path === '/sqlite3-opfs-async-proxy.js'
        && request.status === 404), '正式 SQLite OPFS proxy 资产必须真实返回 404');
      assert.equal(result.ok, false, '官方 OPFS VFS 不可用时 Runtime 初始化必须拒绝');
      assert.equal(result.ready, false);
      const officialOpfsFailure = (error) => {
        for (let current = error; current; current = current.cause) {
          if (current.code === 'OFSL_WASM_FACTORY_FAILED'
              && current.cause?.message === 'database WASM 的 SQLite 官方 OPFS VFS 未就绪') return true;
        }
        return false;
      };
      assert.equal(officialOpfsFailure(result.error), true,
        '失败因果链必须包含官方 WASM 工厂错误码及 VFS 未就绪原因');
    }), {omitOpfsProxy: true});
});
