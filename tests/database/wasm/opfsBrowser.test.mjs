// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// G0 同实例 OPFS 技术验证；不代替生成 SDK、权限、生产隔离或 G3 验收。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { sourceRoot, withAuthorizationBrowser } from '../../runtime/browserAuthorizationHostSupport.mjs';
import { assertOwnedPath } from '../../../scripts/fs/assert-owned-path.mjs';
import { createGeneratedFacadePaths, runGeneratedFacadeBrowserTest } from './generatedFacadeSupport.mjs';
import { requiredPath, withAssets, runWorker, startLiveWorkers, callLiveWorker, terminateLiveWorkers, queryText } from './opfsBrowserSupport.mjs';
import './opfsFuture.test.mjs';

test('database 生成 TS facade 经真实 Worker 和 OPFS 持久化', {
  timeout: 120000, skip: process.env.OFSL_DATABASE_G0_GENERATED_FACADE !== '1',
}, async () => {
  const paths = createGeneratedFacadePaths(sourceRoot, requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'));
  await withAssets((origin, wasmRoot, assetSha256) => runGeneratedFacadeBrowserTest({repoRoot: sourceRoot,
    paths, origin, wasmRoot, assetSha256, runWorker}), {generatedFacadePaths: paths});
});

test('同一 database WASM 实例使用 SQLite 标准 OPFS 并在 reload 后重开', {timeout: 120000}, async () => {
  const expectedSourceId = /^#define\s+SQLITE_SOURCE_ID\s+"([^"]+)"/mu
    .exec(readFileSync(resolve(sourceRoot, 'third_party/sqlite3/sqlite3.h'), 'utf8'))?.[1];
  assert.ok(expectedSourceId, '读取同仓 SQLite 头的 sourceId');
  const vector = JSON.parse(readFileSync(resolve(sourceRoot, 'tests/modules/database/vectors/smoke.json'), 'utf8'))
    .find((item) => item.id === 'sqlite-file-persists-after-dispose-and-reopen');
  assert.ok(vector, '读取 Native 同源 database smoke 向量');
  const expected = (id) => {
    const found = vector.steps.find((item) => item.id === id);
    assert.ok(found, `共享向量缺少步骤 ${id}`);
    return found.expect.json;
  };
  const evidenceRoot = resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'), `database-g0-${randomUUID()}`);
  assertOwnedPath({baseRoot: resolve(sourceRoot, 'temp'), target: evidenceRoot, label: 'database G0 证据根'});
  await withAssets(async (origin, wasmRoot, assetSha256) => withAuthorizationBrowser('database-opfs-g0', async ({page, report}) => {
    report.assets = {wasmRoot, sha256: assetSha256};
    report.console = [];
    page.on('console', (message) => {
      if (['warning', 'error'].includes(message.type())) report.console.push({type: message.type(), text: message.text()});
    });
    page.on('pageerror', (error) => report.console.push({type: 'pageerror', text: error.message}));
    const path = `/database-g0-${randomUUID()}.sqlite3`;
    await page.goto(origin);
    report.write = await runWorker(page, 'write', path);
    assert.equal(report.write.environment.crossOriginIsolated, true, '须真实启用 COOP/COEP');
    assert.equal(report.write.environment.sharedArrayBuffer, true, '须获得真实 SAB');
    assert.equal(report.write.ok, true, JSON.stringify(report.write));
    assert.equal(report.write.ready, true, 'VFS 和 OPFS 根目录必须同时就绪');
    assert.equal(report.write.sqliteSourceId, expectedSourceId, '桥读取的 SQLite sourceId 必须与本仓头一致');
    assert.equal(report.write.result, 0, '真实 SQLite 创建并写入');
    await page.reload();
    report.reloadRead = await runWorker(page, 'read', path);
    assert.equal(report.reloadRead.ok, true, JSON.stringify(report.reloadRead));
    assert.equal(report.reloadRead.ready, true);
    assert.equal(report.reloadRead.sqliteSourceId, expectedSourceId);
    assert.equal(report.reloadRead.result, 41, '新 Worker 必须从 OPFS 读回');

    const corePath = `/database-core-g0-${randomUUID()}.sqlite3`;
    report.coreWrite = await runWorker(page, 'core-write', corePath);
    assert.equal(report.coreWrite.ok, true, JSON.stringify(report.coreWrite));
    assert.equal(report.coreWrite.sqliteSourceId, expectedSourceId);
    assert.equal(report.coreWrite.result.vectorId, vector.id);
    assert.deepEqual(report.coreWrite.result.schema, expected('schema'));
    assert.deepEqual(report.coreWrite.result.write, expected('write-bound-value'));
    assert.deepEqual(report.coreWrite.result.query, expected('read-bound-value'), '真实 Core 须读回绑定值');
    assert.equal(report.coreWrite.result.disposed, true, '生成 Session 必须成功销毁');
    await page.reload();
    report.coreReloadRead = await runWorker(page, 'core-read', corePath);
    assert.equal(report.coreReloadRead.ok, true, JSON.stringify(report.coreReloadRead));
    assert.equal(report.coreReloadRead.sqliteSourceId, expectedSourceId);
    assert.equal(report.coreReloadRead.result.vectorId, vector.id);
    assert.deepEqual(report.coreReloadRead.result.query, expected('read-after-reopen'), 'reload 后新 Worker 的真实 Core 须读回');
    assert.equal(report.coreReloadRead.result.disposed, true);

    await page.goto(`${origin}/unisolated`);
    report.noSab = await runWorker(page, 'read', path);
    assert.equal(report.noSab.environment.crossOriginIsolated, false, '负例必须来自未隔离真实页面');
    assert.equal(report.noSab.environment.sharedArrayBuffer, false, '负例必须真实缺少 SAB');
    assert.equal(report.noSab.environment.secureContext, true, '负例须保持安全上下文');
    assert.equal(report.noSab.environment.opfsAvailable, true, '负例须保留真实 OPFS API');
    assert.equal(report.noSab.ok, false, '缺 SAB 必须拒绝初始化');
    assert.equal(report.noSab.ready, false, '缺 SAB 不得标记 Core ready');
    assert.equal(report.noSab.error.message, 'SQLite 标准 OPFS VFS 未完全就绪', '须到达官方 VFS 安装失败路径');

    await page.goto(`${origin}/opaque.html`);
    const opaqueContent = page.frameLocator('#opaque').locator('p');
    await opaqueContent.waitFor({state: 'attached'});
    report.opaque = await opaqueContent.evaluate(async () => {
      const result = {origin: location.origin, secureContext: isSecureContext,
        opfsAvailable: typeof navigator.storage?.getDirectory === 'function'};
      try { await navigator.storage.getDirectory(); return {...result, denied: false}; }
      catch (error) { return {...result, denied: true, error: {name: error?.name, message: error?.message}}; }
    });
    assert.equal(report.opaque.origin, 'null', '测试上下文必须是真实 opaque origin');
    assert.equal(report.opaque.secureContext, true, 'opaque 负例必须保持安全上下文');
    assert.equal(report.opaque.opfsAvailable, true, 'opaque 负例必须调用真实 OPFS API');
    assert.equal(report.opaque.denied, true, '真实 OPFS 调用必须拒绝 opaque origin');
    assert.equal(report.opaque.error.name, 'SecurityError');

    await page.goto(origin);
    report.cleanup = await page.evaluate(async (filenames) => {
      const root = await navigator.storage.getDirectory();
      for (const filename of filenames) await root.removeEntry(filename);
      return {removedSyntheticDatabases: filenames.length};
    }, [path.slice(1), corePath.slice(1)]);
  }, {evidenceRoot}));
});

test('database OPFS 两个真实 Worker 的锁冲突和释放', {timeout: 180000}, async () => {
  const evidenceRoot = resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'), `database-lock-${randomUUID()}`);
  assertOwnedPath({baseRoot: resolve(sourceRoot, 'temp'), target: evidenceRoot, label: 'database 锁验证证据根'});
  await withAssets(async (origin, wasmRoot, assetSha256) => withAuthorizationBrowser('database-opfs-lock', async ({context, page, report}) => {
    report.assets = {wasmRoot, sha256: assetSha256};
    const path = `/database-lock-${randomUUID()}.sqlite3`;
    await page.goto(origin);
    const secondPage = await context.newPage();
    try {
      await secondPage.goto(origin);
      report.pages = await Promise.all([page, secondPage].map((item) => item.evaluate(() =>
        ({origin: location.origin, crossOriginIsolated}))));
      assert.equal(report.pages.every((item) => item.origin === origin && item.crossOriginIsolated), true,
        '两个真实页面必须属于同一隔离 origin');
      await startLiveWorkers(page, ['a']);
      await startLiveWorkers(secondPage, ['b']);
      const call = (name, action, input) => callLiveWorker(name === 'a' ? page : secondPage, name, action, input);
      report.aOpen = await call('a', 'live-open', {path});
      assert.equal(report.aOpen.ok, true, JSON.stringify(report.aOpen));
      report.schema = await call('a', 'live-schema');
      assert.deepEqual(report.schema.result, {outcome: 1, commitState: 2, affectedRows: '0', insertedId: null});
      report.baselineWrite = await call('a', 'live-write', {id: 17, value: 'baseline'});
      assert.deepEqual(report.baselineWrite.result, {outcome: 1, commitState: 2, affectedRows: '1', insertedId: null});
      report.bOpen = await call('b', 'live-open', {path});
      assert.equal(report.bOpen.ok, true, JSON.stringify(report.bOpen));
      report.bBaseline = await call('b', 'live-query', {id: 17});
      assert.deepEqual(queryText(report.bBaseline), ['baseline']);
      report.aBegin = await call('a', 'live-begin');
      assert.deepEqual(report.aBegin.result, {outcome: 1, transactionState: 1, commitState: 1});
      report.aPending = await call('a', 'live-write', {id: 18, value: 'uncommitted'});
      assert.deepEqual(report.aPending.result, {outcome: 1, commitState: 1, affectedRows: '1', insertedId: null});
      report.nativeLock = await runWorker(page, 'storage-lock', path);
      assert.equal(report.nativeLock.ok, true);
      assert.equal(report.nativeLock.acquired, false, 'A 的事务必须真实持有 OPFS 访问锁');
      assert.equal(report.nativeLock.error.name, 'NoModificationAllowedError');
      await call('b', 'live-reset-diagnostics');
      report.bConflict = await call('b', 'live-write', {id: 19, value: 'winner'});
      report.bConflictVfs = await call('b', 'live-diagnostics');
      assert.equal(report.bConflict.ok, false, '锁持有期间 B 写入必须拒绝');
      assert.equal(report.bConflictVfs.ok, true);
      assert.ok(report.bConflictVfs.result.xLockCalls > 0, '必须真实执行官方 VFS xLock');
      assert.equal(report.bConflictVfs.result.xLockError, 5, '官方 VFS 的锁冲突必须返回 SQLITE_BUSY');
      assert.equal(report.bConflict.error.code, -7, 'SQLite BUSY 必须映射 OFSN_ERR_BUSY');
      report.aRollback = await call('a', 'live-rollback');
      assert.deepEqual(report.aRollback.result, {outcome: 1, transactionState: 2, commitState: 1});
      report.bAfterRelease = await call('b', 'live-write', {id: 19, value: 'winner'});
      assert.deepEqual(report.bAfterRelease.result, {outcome: 1, commitState: 2, affectedRows: '1', insertedId: null});
      report.absentA = await call('b', 'live-query', {id: 18});
      report.presentB = await call('b', 'live-query', {id: 19});
      assert.deepEqual(queryText(report.absentA), [], 'A 回滚的数据不得持久化');
      assert.deepEqual(queryText(report.presentB), ['winner'], '释放锁后 B 的写入必须可读');
      report.aClose = await call('a', 'live-close');
      report.bClose = await call('b', 'live-close');
      assert.equal(report.aClose.ok && report.bClose.ok, true, '两个 Session 必须成功销毁');
      report.cleanup = await page.evaluate(async (filename) => {
        await (await navigator.storage.getDirectory()).removeEntry(filename);
        return {removedSyntheticDatabase: true};
      }, path.slice(1));
    } finally {
      try { await terminateLiveWorkers(page); }
      finally {
        try { await terminateLiveWorkers(secondPage); }
        finally { await secondPage.close(); }
      }
    }
  }, {evidenceRoot}));
});

test('database OPFS 真实配额失败保留已提交基线', {timeout: 180000}, async () => {
  const evidenceRoot = resolve(requiredPath('OFSL_DATABASE_G0_EVIDENCE_ROOT'), `database-quota-${randomUUID()}`);
  assertOwnedPath({baseRoot: resolve(sourceRoot, 'temp'), target: evidenceRoot, label: 'database 配额验证证据根'});
  await withAssets(async (origin, wasmRoot, assetSha256) => withAuthorizationBrowser('database-opfs-quota', async ({page, session, report}) => {
    report.assets = {wasmRoot, sha256: assetSha256};
    const path = `/database-quota-${randomUUID()}.sqlite3`;
    await page.goto(origin);
    await startLiveWorkers(page, ['writer', 'reader', 'retry']);
    try {
      const call = (name, action, input) => callLiveWorker(page, name, action, input);
      report.open = await call('writer', 'live-open', {path});
      assert.equal(report.open.ok, true, JSON.stringify(report.open));
      report.schema = await call('writer', 'live-schema');
      assert.deepEqual(report.schema.result, {outcome: 1, commitState: 2, affectedRows: '0', insertedId: null});
      report.baselineWrite = await call('writer', 'live-write', {id: 17, value: 'baseline'});
      assert.deepEqual(report.baselineWrite.result, {outcome: 1, commitState: 2, affectedRows: '1', insertedId: null});
      report.baselineRead = await call('writer', 'live-query', {id: 17});
      assert.deepEqual(queryText(report.baselineRead), ['baseline']);
      report.before = await session.send('Storage.getUsageAndQuota', {origin});
      assert.ok(Number.isSafeInteger(report.before.usage) && report.before.usage > 0, '必须获得真实存储用量');
      const quotaSize = report.before.usage + 8192;
      await session.send('Storage.overrideQuotaForOrigin', {origin, quotaSize});
      report.override = await session.send('Storage.getUsageAndQuota', {origin});
      assert.equal(report.override.overrideActive, true, 'CDP 必须确认配额覆盖生效');
      assert.ok(report.override.quota - report.override.usage < 131072, '剩余配额必须小于尝试写入的数据');
      await call('writer', 'live-reset-diagnostics');
      report.writeUnderQuota = await call('writer', 'live-write', {id: 18, value: 'x'.repeat(131072)});
      report.vfs = await call('writer', 'live-diagnostics');
      assert.ok(report.vfs.result.xWriteCalls > 0, '必须真正执行官方 VFS xWrite');
      assert.equal(report.vfs.result.xWriteError, 778, '官方 VFS 的超额短写/异常必须记录 SQLITE_IOERR_WRITE');
      if (report.writeUnderQuota.ok) {
        assert.deepEqual(report.writeUnderQuota.result,
          {outcome: 2, commitState: 3, affectedRows: null, insertedId: null}, '无法确认写入时必须返回 UNKNOWN');
      } else {
        assert.equal(report.writeUnderQuota.error.code, -999, 'IOERR 的确定失败按现有合同返回 INTERNAL');
      }
      // 当前 Chromium 无 resetQuotaForOrigin；先提高本专用 origin 的上限以允许真实 SQLite 恢复。
      await session.send('Storage.overrideQuotaForOrigin', {origin, quotaSize: report.before.usage + 2 * 1024 * 1024});
      report.recoveryQuotaRaised = true;
      report.writerClose = await call('writer', 'live-close');
      assert.equal(report.writerClose.ok, true, JSON.stringify(report.writerClose));
      report.readerOpen = await call('reader', 'live-open', {path, readOnly: true});
      assert.equal(report.readerOpen.ok, true, JSON.stringify(report.readerOpen));
      report.baselineReopen = await call('reader', 'live-query', {id: 17});
      assert.deepEqual(queryText(report.baselineReopen), ['baseline'], '重新打开后原提交值必须完整');
      const quotaRow = await call('reader', 'live-query', {id: 18});
      const rows = queryText(quotaRow);
      report.quotaRow = {ok: quotaRow.ok, rows: rows.length, valueLengths: rows.map((value) => value.length)};
      assert.deepEqual(rows, [], '配额失败的数据不得部分或完整残留');
      report.readerClose = await call('reader', 'live-close');
      assert.equal(report.readerClose.ok, true);
      report.retryOpen = await call('retry', 'live-open', {path});
      assert.equal(report.retryOpen.ok, true, JSON.stringify(report.retryOpen));
      report.retryWrite = await call('retry', 'live-write', {id: 19, value: 'x'.repeat(131072)});
      assert.deepEqual(report.retryWrite.result, {outcome: 1, commitState: 2, affectedRows: '1', insertedId: null},
        '恢复额度后同尺寸写入必须成功');
      const retryRead = await call('retry', 'live-query', {id: 19});
      const retryValues = queryText(retryRead);
      report.retryRead = {ok: retryRead.ok, rows: retryValues.length,
        valueLengths: retryValues.map((value) => value.length), matches: retryValues[0] === 'x'.repeat(131072)};
      assert.equal(report.retryRead.rows, 1);
      assert.deepEqual(report.retryRead.valueLengths, [131072]);
      assert.equal(report.retryRead.matches, true, '恢复后的合成数据必须完整读回');
      report.retryClose = await call('retry', 'live-close');
      assert.equal(report.retryClose.ok, true);
      report.cleanup = await page.evaluate(async (filename) => {
        await (await navigator.storage.getDirectory()).removeEntry(filename);
        return {removedSyntheticDatabase: true};
      }, path.slice(1));
    } finally { await terminateLiveWorkers(page); }
  }, {evidenceRoot}));
});
