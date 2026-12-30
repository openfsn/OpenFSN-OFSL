// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 正式 Web consumer 只通过 Runtime Context 与生成的 Database SDK 访问数据库。
import { Database } from '/database-sdk/Database.js';
import { configureOfslRuntime, loadOfslWasm } from '/runtime/index.js';
import { G3_ACTIONS, handleG3Action } from '/officialOpfsG3WorkerActions.mjs';

const TARGET_ID = 'ofsl-browser-opfs-g3';
const RESOURCE_DOMAIN = 'database';
const ROOT_ID = 'root';
const URI_ROOT = 'datafile://database';
const DATABASE_URI = `${URI_ROOT}/official-opfs.sqlite3`;
const DATABASE_ID = 'matrix';
const LOCK_PROBE_DATABASE_IDS = new Set([
  DATABASE_ID, 'matrix-alias', 'matrix-alias-2', 'matrix-revoked',
  'matrix-destroyed', 'matrix-teardown', 'matrix-race-destroy', 'matrix-race-teardown',
]);
const ENTITY_ID = 'records';
const LIFECYCLE_ROW_ID = 18n;
const ACTIONS = ['database.execute', 'database.open', 'database.query', 'database.transaction'];
const PRINCIPAL = { issuer: 'issuer', audience: 'audience', applicationId: 'app', subjectId: 'subject', tenantId: null };
const encoder = new TextEncoder();
const decoder = new TextDecoder();
let lastDatabaseFilename = null;
let lifecycleProbeState = null;
let lockProbeState = null;

export async function loadReadyDatabaseRuntime() {
  configureOfslRuntime({moduleUrls: {database: new URL('/database.js', location.href).href}});
  const runtime = await loadOfslWasm('database');
  const module = runtime.instance;
  const sqlite3 = module?.sqlite3;
  if (!sqlite3 || typeof sqlite3.asyncPostInit !== 'function'
      || typeof sqlite3.capi?.sqlite3_vfs_find !== 'function') {
    throw new Error('SQLite 官方 bootstrap 未绑定到 database Runtime 的同一 Emscripten Module');
  }
  // SOCI 使用 SQLite C API；oo1.OpfsDb 是可选便捷封装，不属于此集成合同。
  if (!sqlite3.capi.sqlite3_vfs_find('opfs')) {
    throw new Error('database Runtime resolve 后 SQLite 官方 OPFS VFS 缺失');
  }
  return {module, runtime, sqlite3};
}

function allocate(module, allocations, value) {
  const bytes = typeof value === 'number' ? new Uint8Array(value)
    : typeof value === 'string' ? encoder.encode(value) : value;
  const pointer = module._ofsn_alloc(BigInt(bytes.length || 1));
  if (!pointer) throw new Error('公开 ofsn_alloc 分配失败');
  allocations.push(pointer);
  module.HEAPU8.set(bytes, pointer);
  return {pointer, length: bytes.length};
}

function abi(module, name, ...args) {
  const call = module[`_${name}`];
  if (typeof call !== 'function') throw new Error(`WASM 缺少现有公开 C ABI：${name}`);
  return call(...args);
}

function readU64(module, pointer) {
  return new DataView(module.HEAPU8.buffer).getBigUint64(pointer, true);
}

function textInput(module, allocations, value) {
  return allocate(module, allocations, JSON.stringify(value));
}

function assertStatus(status, operation) {
  if (status !== 0) throw new Error(`${operation} 失败：${status}`);
}

function errorHasCode(error, expectedCode) {
  for (let current = error; current; current = current.cause) {
    if (Number(current.code) === expectedCode) return true;
  }
  return false;
}

function databaseCatalog() {
  const field = (id) => ({id, columnId: id, tag: 'INT64', nullable: '0', generated: '0', readOnly: '0'});
  return {
    entities: [{id: ENTITY_ID, tableId: ENTITY_ID, fields: [field('id'), field('value')], primaryKey: ['id'], relations: []}],
    tables: [{id: ENTITY_ID, physicalName: 'records', kind: 'TABLE',
      columns: [{id: 'id', physicalName: 'id', tag: 'INT64', nullable: '0', generated: '0'},
        {id: 'value', physicalName: 'value', tag: 'INT64', nullable: '0', generated: '0'}],
      primaryKey: ['id'], foreignKeys: [], indexes: []}],
    statements: [], migrations: [], sequences: [], routines: [], blobs: [],
  };
}

function databaseMapping(databaseId = DATABASE_ID, catalog = databaseCatalog()) {
  return {logicalDatabaseId: databaseId, resourceDomain: RESOURCE_DOMAIN, rootId: ROOT_ID,
    uri: DATABASE_URI, schemaVersion: '1', accessMode: 'READ_WRITE', catalog};
}

function probeAuthorityStatus(module) {
  const allocations = [];
  const call = (name, ...args) => abi(module, name, ...args);
  try {
    const tokenLength = allocate(module, allocations, 8);
    const authorityOutput = allocate(module, allocations, 32);
    const config = textInput(module, allocations, {schemaVersion: '1', targetId: TARGET_ID, limits: {},
      providerId: 'browser-volatile-fs-v1',
      roots: [{rootId: ROOT_ID, resourceDomain: RESOURCE_DOMAIN, uriRoot: URI_ROOT}],
      initialization: {mode: 'new_volatile_epoch'}, databaseMappings: [databaseMapping(DATABASE_ID)]});
    const status = Number(call('ofsn_trusted_application_authority_create_v1', config.pointer, BigInt(config.length),
      authorityOutput.pointer, 32n, tokenLength.pointer));
    if (status === 0) call('ofsn_host_authority_shutdown_v1', authorityOutput.pointer, 32n);
    return status;
  } finally {
    for (const pointer of allocations.reverse()) call('ofsn_free', pointer);
  }
}

async function databaseFilename() {
  // 只用于种入本批 Worker 夹具；真实 Database 路径仍由 Runtime Botan 映射。
  const fields = [TARGET_ID, RESOURCE_DOMAIN, ROOT_ID, DATABASE_URI].map((value) => encoder.encode(value));
  const size = fields.reduce((total, field) => total + 4 + field.length, 0);
  const tuple = new Uint8Array(size);
  const view = new DataView(tuple.buffer);
  let offset = 0;
  for (const field of fields) {
    view.setUint32(offset, field.length, false);
    offset += 4;
    tuple.set(field, offset);
    offset += field.length;
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', tuple));
  const hex = [...digest].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `/ofsl-db-v1-${hex}.sqlite3`;
}

async function createManagedContext(module, runtime, compatibilityId, databaseId = DATABASE_ID, catalog = databaseCatalog()) {
  const allocations = [];
  let authority = null;
  let context = null;
  const call = (name, ...args) => abi(module, name, ...args);
  const outputBuffer = allocate(module, allocations, 8192);
  const outputLength = allocate(module, allocations, 8);
  const tokenLength = allocate(module, allocations, 8);
  const authorityOutput = allocate(module, allocations, 32);
  try {
    const config = textInput(module, allocations, {schemaVersion: '1', targetId: TARGET_ID, limits: {},
      providerId: 'browser-volatile-fs-v1',
      roots: [{rootId: ROOT_ID, resourceDomain: RESOURCE_DOMAIN, uriRoot: URI_ROOT}],
      initialization: {mode: 'new_volatile_epoch'}, databaseMappings: [databaseMapping(databaseId, catalog)]});
    assertStatus(call('ofsn_trusted_application_authority_create_v1', config.pointer, BigInt(config.length),
      authorityOutput.pointer, 32n, tokenLength.pointer), '公开 authority 创建');
    authority = allocate(module, allocations, module.HEAPU8.slice(authorityOutput.pointer, authorityOutput.pointer + 32));
    const query = () => {
      assertStatus(call('ofsn_policy_query_v1', authority.pointer, 32n, outputBuffer.pointer, 8192n, outputLength.pointer),
        '公开策略 query');
      const length = Number(readU64(module, outputLength.pointer));
      return JSON.parse(decoder.decode(module.HEAPU8.subarray(outputBuffer.pointer, outputBuffer.pointer + length)));
    };
    const state = query();
    if (state.revision !== '1' || state.targetId !== TARGET_ID) throw new Error('新 authority 初始策略身份异常');

    const now = Date.now();
    const groupId = '33333333-3333-3333-3333-333333333333';
    const snapshot = {schemaVersion: '1', targetId: TARGET_ID, policyEpoch: state.policyEpoch, revision: '2',
      catalog: {schemaVersion: '1', compatibilityId},
      groups: [{id: groupId, revision: '1', displayName: 'OPFS database', description: '', actions: ACTIONS}],
    bindings: [{id: '44444444-4444-4444-4444-444444444444', revision: '1',
        principal: {...PRINCIPAL, session: {mode: 'exact', sessionId: 'session'}}, groupId,
        resource: {kind: 'filesystem', resourceDomain: RESOURCE_DOMAIN, rootId: ROOT_ID,
          uri: DATABASE_URI, scopeKind: 'exact'}, effect: 'allow', validUntilMs: String(now + 300000)}],
      retiredIds: {groups: [], bindings: []}};
    const publication = textInput(module, allocations, {schemaVersion: '1', targetId: TARGET_ID,
      policyEpoch: state.policyEpoch, managerEpoch: state.managerEpoch,
      candidateId: '66666666-6666-6666-6666-666666666666', operationId: `${state.managerEpoch}:1`,
      operationSequence: '1', expectedRevision: '1', snapshot});
    assertStatus(call('ofsn_policy_publish_v1', authority.pointer, 32n, publication.pointer,
      BigInt(publication.length), outputBuffer.pointer, 8192n, outputLength.pointer),
    `公开策略 publish（policyEpoch=${state.policyEpoch} managerEpoch=${state.managerEpoch}）`);

    const identity = textInput(module, allocations, {schemaVersion: '1',
      principal: {...PRINCIPAL, sessionId: 'session', authenticatedAtMs: String(now - 100), validUntilMs: String(now + 300000)},
      resourceDomain: RESOURCE_DOMAIN, maximumContexts: '8'});
    const ownerOutput = allocate(module, allocations, 32);
    assertStatus(call('ofsn_resource_owner_create_managed_v1', authority.pointer, 32n,
      identity.pointer, BigInt(identity.length), ownerOutput.pointer, 32n, tokenLength.pointer), '公开 managed owner 创建');
    const owner = allocate(module, allocations, module.HEAPU8.slice(ownerOutput.pointer, ownerOutput.pointer + 32));

    const grantOutput = allocate(module, allocations, 32);
    const generationOutput = allocate(module, allocations, 8);
    const uri = allocate(module, allocations, DATABASE_URI);
    const scopes = allocate(module, allocations, JSON.stringify(ACTIONS));
    assertStatus(call('ofsn_grant_issue_v1', authority.pointer, 32n, owner.pointer, 32n,
      uri.pointer, BigInt(uri.length), 1, scopes.pointer, BigInt(scopes.length), BigInt(now + 300000),
      grantOutput.pointer, 32n, tokenLength.pointer, generationOutput.pointer), '公开 exact grant 签发');
    const grant = allocate(module, allocations, module.HEAPU8.slice(grantOutput.pointer, grantOutput.pointer + 32));
    context = await runtime.bindVerifiedContext(
      module.HEAPU8.slice(authority.pointer, authority.pointer + 32),
      module.HEAPU8.slice(owner.pointer, owner.pointer + 32),
      module.HEAPU8.slice(grant.pointer, grant.pointer + 32), readU64(module, generationOutput.pointer));
    return {state, context, allocations, authority, module, async close() {
      await context.destroy();
      context = null;
      const status = call('ofsn_host_authority_shutdown_v1', authority.pointer, 32n);
      if (status !== 0) throw new Error(`公开 authority shutdown 失败：${status}`);
      for (const pointer of allocations.splice(0).reverse()) call('ofsn_free', pointer);
    }};
  } catch (error) {
    try { await context?.destroy(); } catch {}
    if (authority) call('ofsn_host_authority_shutdown_v1', authority.pointer, 32n);
    for (const pointer of allocations.reverse()) call('ofsn_free', pointer);
    throw error;
  }
}

function int64(value) {
  return {tag: 3, boolValue: null, int64Value: value, uint64Value: null, float64Value: null,
    textValue: null, bytesValue: null, decimalValue: null, dateValue: null, utcDateTimeValue: null};
}

function seedDatabase(sqlite3, filename) {
  const {capi, wasm} = sqlite3;
  if (typeof capi?.sqlite3_open_v2 !== 'function'
      || typeof capi.sqlite3_exec !== 'function'
      || typeof capi.sqlite3_close_v2 !== 'function'
      || typeof wasm?.scopedAllocPush !== 'function') {
    throw new Error('SQLite 官方 C API 无法准备 OPFS 测试库');
  }
  // 仅用官方 C API 预建测试夹具；被验收的 CRUD 仍全部经 Database/SOCI。
  const scope = wasm.scopedAllocPush();
  let database = 0;
  let failure = null;
  try {
    const databaseOutput = wasm.scopedAlloc(wasm.ptrSizeof);
    wasm.pokePtr(databaseOutput, 0);
    const flags = capi.SQLITE_OPEN_READWRITE | capi.SQLITE_OPEN_CREATE;
    const openStatus = capi.sqlite3_open_v2(filename, databaseOutput, flags, 'opfs');
    database = wasm.peekPtr(databaseOutput);
    if (openStatus !== capi.SQLITE_OK) {
      const extendedStatus = database && typeof capi.sqlite3_extended_errcode === 'function'
        ? capi.sqlite3_extended_errcode(database) : openStatus;
      const detail = database ? capi.sqlite3_errmsg(database) : 'database handle 未创建';
      const extendedDetail = typeof capi.sqlite3_errstr === 'function'
        ? capi.sqlite3_errstr(extendedStatus) : 'extended message unavailable';
      throw new Error(`SQLite 官方 OPFS 测试库打开失败（${openStatus}/${extendedStatus}）：${detail}；${extendedDetail}`);
    }
    const schemaStatus = capi.sqlite3_exec(database,
      'PRAGMA user_version = 1; CREATE TABLE records (id INTEGER PRIMARY KEY, value INTEGER NOT NULL) STRICT', 0, 0, 0);
    if (schemaStatus !== capi.SQLITE_OK) {
      throw new Error(`SQLite 官方 OPFS 测试库初始化失败（${schemaStatus}）：${capi.sqlite3_errmsg(database)}`);
    }
  } catch (error) {
    failure = error;
  }
  let closeStatus = capi.SQLITE_OK;
  if (database) {
    try { closeStatus = capi.sqlite3_close_v2(database); }
    catch (error) { failure ??= error; }
  }
  try { wasm.scopedAllocPop(scope); }
  catch (error) { failure ??= error; }
  if (failure) throw failure;
  if (closeStatus !== capi.SQLITE_OK) {
    throw new Error(`SQLite 官方 OPFS 测试库关闭失败（${closeStatus}）`);
  }
}

async function openSession(context, timeoutMs = null, databaseId = DATABASE_ID) {
  const session = await Database.open(context, databaseId,
    {timeoutMs, poolProfile: null, readOnlyPoolSize: null, writePoolSize: null});
  try {
    const repository = await session.getRepository(context, ENTITY_ID);
    return {session, repository};
  } catch (error) {
    await session.dispose();
    throw error;
  }
}

async function closeSession(live) {
  if (!live) return;
  try { await live.repository?.dispose(); }
  finally { await live.session?.dispose(); }
}

function attachDatabaseCallStages(repository) {
  const wasm = repository?.wasm;
  if (!wasm) throw new Error('Database Repository 缺少所属 Runtime Module');
  const originalCall = wasm.call;
  if (typeof originalCall !== 'function') throw new Error('Runtime 缺少 call');
  wasm.call = function (callback) {
    return originalCall.call(this, function (memory) {
      const operation = this;
      for (const methodName of ['callNoHandle', 'callBytesVector', 'destroyHandle']) {
        const original = operation[methodName];
        if (typeof original !== 'function') throw new Error(`Runtime continuation 缺少 ${methodName}`);
        operation[methodName] = async function (operationName, ...args) {
          try { return await original(operationName, ...args); }
          catch (error) {
            const failure = new Error(`Runtime continuation ${methodName}(${operationName}) 失败`, {cause: error});
            failure.stage = `${methodName}:${operationName}`;
            throw failure;
          }
        };
      }
      return callback.call(operation, memory);
    });
  };
}

async function exerciseDatabase(module, runtime, sqlite3, rowId, initialValue, rowValue, compatibilityId) {
  const filename = await databaseFilename();
  lastDatabaseFilename = filename;
  seedDatabase(sqlite3, filename);
  let first = null;
  let firstLive = null;
  let second = null;
  let secondLive = null;
  const rollbackId = 19n;
  const entityId = (id) => ({key: {id: int64(id)}});
  let stage = 'create first authority';
  try {
    first = await createManagedContext(module, runtime, compatibilityId);
    const firstPolicyEpoch = first.state.policyEpoch;
    const firstManagerEpoch = first.state.managerEpoch;
    stage = 'first Database.open and getRepository';
    firstLive = await openSession(first.context);
    attachDatabaseCallStages(firstLive.repository);
    stage = 'first insert';
    const inserted = await firstLive.repository.insert(first.context,
      {id: int64(rowId), value: int64(initialValue)});
    stage = 'first immediate find';
    const immediate = await firstLive.repository.find(first.context, entityId(rowId));
    stage = 'transaction rollback insert';
    await firstLive.session.begin(first.context);
    await firstLive.repository.insert(first.context,
      {id: int64(rollbackId), value: int64(initialValue)});
    await firstLive.session.rollback(first.context);
    const rolledBack = await firstLive.repository.find(first.context, entityId(rollbackId));
    stage = 'transaction commit update';
    await firstLive.session.begin(first.context);
    const transactionUpdate = await firstLive.repository.update(first.context, entityId(rowId),
      {value: int64(rowValue)});
    await firstLive.session.commit(first.context);
    stage = 'read updated record';
    const updatedRead = await firstLive.repository.find(first.context, entityId(rowId));
    let emptyPatchRejected = false;
    try {
      await firstLive.repository.update(first.context, entityId(rowId), {});
    } catch (error) {
      emptyPatchRejected = errorHasCode(error, -2);
    }
    stage = 'first session disposal';
    await closeSession(firstLive);
    firstLive = null;
    stage = 'first authority shutdown';
    await first.close();
    first = null;

    stage = 'create second authority';
    const secondFilename = await databaseFilename();
    second = await createManagedContext(module, runtime, compatibilityId);
    stage = 'second Database.open and getRepository';
    secondLive = await openSession(second.context);
    stage = 'new authority readback';
    const persisted = await secondLive.repository.find(second.context, entityId(rowId));
    stage = 'remove persisted record';
    const removed = await secondLive.repository.remove(second.context, entityId(rowId));
    stage = 'confirm removed record';
    const removedRead = await secondLive.repository.find(second.context, entityId(rowId));
    stage = 'seed lifecycle record';
    const lifecycleSeed = await secondLive.repository.insert(second.context,
      {id: int64(LIFECYCLE_ROW_ID), value: int64(rowValue)});
    const lifecycleRead = await secondLive.repository.find(second.context, entityId(LIFECYCLE_ROW_ID));
    const result = {ready: true, sameModule: runtime.instance === module, openAttempted: true,
      databaseOpenCount: 2, databaseFilename: filename, sameDatabaseFilename: filename === secondFilename,
      firstAuthorityEpoch: firstPolicyEpoch, secondAuthorityEpoch: second.state.policyEpoch,
      firstManagerEpoch, secondManagerEpoch: second.state.managerEpoch,
      newAuthorityEpoch: firstPolicyEpoch !== second.state.policyEpoch,
      inserted: inserted.affectedRows === 1n,
      immediateReadback: immediate?.fields?.value?.int64Value === initialValue,
      transactionRollback: rolledBack === null,
      transactionCommit: transactionUpdate.affectedRows === 1n,
      updated: updatedRead?.fields?.value?.int64Value === rowValue,
      emptyPatchRejected,
      newAuthorityReadback: persisted?.fields?.value?.int64Value === rowValue,
      removed: removed.affectedRows === 1n && removedRead === null,
      lifecycleSeeded: lifecycleSeed.affectedRows === 1n
        && lifecycleRead?.fields?.value?.int64Value === rowValue,
      closed: true};
    await closeSession(secondLive);
    secondLive = null;
    await second.close();
    second = null;
    return result;
  } catch (error) {
    const failure = new Error(`数据库 smoke 阶段“${stage}”失败`, {cause: error});
    failure.stage = stage;
    throw failure;
  } finally {
    if (firstLive) await closeSession(firstLive);
    if (first) await first.close();
    if (secondLive) await closeSession(secondLive);
    if (second) await second.close();
  }
}

async function armLifecycleProbe(module, runtime, rowValue, compatibilityId) {
  if (lifecycleProbeState) throw new Error('Worker 生命周期探针已占用');
  const managed = await createManagedContext(module, runtime, compatibilityId);
  let live = null;
  try {
    live = await openSession(managed.context);
    const row = await live.repository.find(managed.context,
      {key: {id: int64(LIFECYCLE_ROW_ID)}});
    if (row?.fields?.value?.int64Value !== rowValue) throw new Error('撤权探针未读到已持久化行');
    lifecycleProbeState = {managed, live};
    return {ok: true, action: 'lifecycle-armed', rowReadback: true};
  } catch (error) {
    if (live) await closeSession(live);
    await managed.close();
    throw error;
  }
}

async function runLifecycleProbe(module, runtime, rowValue, compatibilityId) {
  const probe = lifecycleProbeState;
  if (!probe) throw new Error('Worker 生命周期探针尚未建立');
  lifecycleProbeState = null;
  let oldAuthorityDenied = false;
  let oldAuthorityError = null;
  try {
    const row = await probe.live.repository.find(probe.managed.context,
      {key: {id: int64(LIFECYCLE_ROW_ID)}});
    oldAuthorityError = {message: '撤权后读取仍成功', value: row?.fields?.value?.int64Value?.toString() ?? null};
  } catch (error) {
    oldAuthorityDenied = true;
    oldAuthorityError = serializeWorkerFailure(error);
  }
  let newAuthorityDenied = false;
  let newAuthorityError = null;
  try {
    const fresh = await createManagedContext(module, runtime, compatibilityId);
    await fresh.close();
  } catch (error) {
    newAuthorityDenied = true;
    newAuthorityError = serializeWorkerFailure(error);
  }
  const cleanupErrors = [];
  try { await closeSession(probe.live); }
  catch (error) { cleanupErrors.push({cleanupStage: 'closeSession', ...serializeWorkerFailure(error)}); }
  try { await probe.managed.close(); }
  catch (error) { cleanupErrors.push({cleanupStage: 'managed.close', ...serializeWorkerFailure(error)}); }
  return {ok: true, action: 'lifecycle-probe-result', oldAuthorityDenied,
    oldAuthorityError, newAuthorityDenied, newAuthorityError, cleanupErrors};
}

function serializeWorkerFailure(error, depth = 0) {
  const result = {name: error?.name ?? 'Error', message: error?.message ?? String(error)};
  for (const key of ['code', 'stage', 'reason']) {
    if (typeof error?.[key] === 'string' || (key === 'code' && Number.isInteger(error?.[key])))
      result[key] = error[key];
  }
  if (error?.cause && depth < 4) result.cause = serializeWorkerFailure(error.cause, depth + 1);
  return result;
}

async function prepareLockProbe(sqlite3, timeoutMs, seedDatabaseFirst) {
  const probe = requiredLockProbe();
  if (probe.live) throw new Error('Worker 数据库锁探针已有 Session');
  const filename = await databaseFilename();
  lastDatabaseFilename = filename;
  if (seedDatabaseFirst) seedDatabase(sqlite3, filename);
  probe.live = await openSession(probe.managed.context, timeoutMs, probe.databaseId);
  return {ready: true, databaseFilename: filename, timeoutMs};
}

async function prepareLockContext(module, runtime, compatibilityId, databaseId) {
  if (lockProbeState) throw new Error('Worker 数据库锁探针已占用');
  if (!LOCK_PROBE_DATABASE_IDS.has(databaseId)) throw new Error('锁探针 databaseId 不在隔离 authority 夹具白名单内');
  const filename = await databaseFilename();
  lastDatabaseFilename = filename;
  const managed = await createManagedContext(module, runtime, compatibilityId, databaseId);
  lockProbeState = {managed, live: null, heldId: null, databaseId, databaseFilename: filename};
  return {contextReady: true, sameModule: runtime.instance === module, databaseId, databaseFilename: filename};
}

function requiredLockProbe() {
  if (!lockProbeState) throw new Error('Worker 数据库锁探针尚未建立');
  return lockProbeState;
}

function entityId(id) {
  return {key: {id: int64(id)}};
}

async function holdDatabaseWriteLock(idText, valueText) {
  const probe = requiredLockProbe();
  const id = BigInt(idText);
  const value = BigInt(valueText);
  await probe.live.session.begin(probe.managed.context);
  probe.heldId = id;
  const inserted = await probe.live.repository.insert(probe.managed.context,
    {id: int64(id), value: int64(value)});
  if (inserted.affectedRows !== 1n) throw new Error('锁持有事务未实际插入一行');
  const readback = await probe.live.repository.find(probe.managed.context, entityId(id));
  const readbackValue = readback?.fields?.value?.int64Value;
  if (readbackValue !== value) throw new Error('锁持有事务内真实插入行读回不一致');
  return {held: true, affectedRows: inserted.affectedRows.toString(),
    readback: true, readbackValue: readbackValue.toString()};
}

async function openSessionUnderLock(timeoutMs) {
  const probe = requiredLockProbe();
  if (probe.live) throw new Error('锁探针已有活动 Database Session');
  const startedAt = performance.now();
  try {
    self.postMessage({ok: true, action: 'lock-open-started', stage: 'before Database.open',
      databaseId: probe.databaseId, databaseFilename: probe.databaseFilename});
    const session = await Database.open(probe.managed.context, probe.databaseId,
      {timeoutMs, poolProfile: null, readOnlyPoolSize: null, writePoolSize: null});
    probe.live = {session, repository: null};
    return {databaseOpenOk: true, stage: 'Database.open', elapsedMs: performance.now() - startedAt};
  } catch (error) {
    return {databaseOpenOk: false, stage: 'Database.open', elapsedMs: performance.now() - startedAt,
      error: serializeWorkerFailure(error)};
  }
}

async function releaseDatabaseWriteLock() {
  const probe = requiredLockProbe();
  if (probe.heldId === null) throw new Error('Worker 尚未持有数据库写事务');
  await probe.live.session.rollback(probe.managed.context);
  const heldId = probe.heldId;
  probe.heldId = null;
  const row = await probe.live.repository.find(probe.managed.context, entityId(heldId));
  return {released: true, heldRowAbsent: row === null};
}

async function reopenDatabaseAndVerify(heldIdText, rowIdText, valueText) {
  const probe = requiredLockProbe();
  if (probe.live) throw new Error('重开验证前必须释放并清理此前的 Database Session');
  const id = BigInt(rowIdText);
  const value = BigInt(valueText);
  const openStartedAt = performance.now();
  const session = await Database.open(probe.managed.context, probe.databaseId,
    {timeoutMs: null, poolProfile: null, readOnlyPoolSize: null, writePoolSize: null});
  const live = {session, repository: null};
  probe.live = live;
  try {
    const repository = await session.getRepository(probe.managed.context, ENTITY_ID);
    live.repository = repository;
    const held = await repository.find(probe.managed.context, entityId(BigInt(heldIdText)));
    const inserted = await repository.insert(probe.managed.context,
      {id: int64(id), value: int64(value)});
    const readback = await repository.find(probe.managed.context, entityId(id));
    const readbackValue = readback?.fields?.value?.int64Value;
    return {databaseOpenOk: true, openElapsedMs: performance.now() - openStartedAt,
      getRepositoryOk: true, heldRowAbsent: held === null,
      affectedRows: inserted.affectedRows.toString(),
      readbackValue: readbackValue?.toString() ?? null,
      readbackMatches: readbackValue === value};
  } finally {
    try { await closeSession(live); }
    finally { probe.live = null; }
  }
}

async function closeLockProbe() {
  const probe = lockProbeState;
  if (!probe) return {closed: true, alreadyClosed: true};
  lockProbeState = null;
  const cleanupErrors = [];
  const cleanupAttempts = {rollback: probe.heldId !== null, closeSession: Boolean(probe.live), managedClose: true};
  if (probe.heldId !== null && !probe.tornDown) {
    try {
      await probe.live.session.rollback(probe.managed.context);
      probe.heldId = null;
    } catch (error) {
      cleanupErrors.push({stage: 'rollback', ...serializeWorkerFailure(error)});
    }
  }
  if (probe.live && !probe.tornDown) {
    try { await closeSession(probe.live); }
    catch (error) { cleanupErrors.push({stage: 'closeSession', ...serializeWorkerFailure(error)}); }
  }
  try { await probe.managed.close(); }
  catch (error) { cleanupErrors.push({stage: 'managed.close', ...serializeWorkerFailure(error)}); }
  return {closed: cleanupErrors.length === 0, cleanupAttempts, cleanupErrors};
}

self.addEventListener('message', async (event) => {
  const action = event.data?.action;
  const lockActions = ['lock-prepare', 'lock-context', 'lock-hold', 'lock-open', 'lock-release',
    'lock-reopen', 'lock-close'];
  if (!['initialize', 'exercise', 'lifecycle-arm', 'lifecycle-probe', ...lockActions].includes(action)
      && !G3_ACTIONS.has(action)) return;
  lastDatabaseFilename = null;
  try {
    const {module, runtime, sqlite3} = await loadReadyDatabaseRuntime();
    if (G3_ACTIONS.has(action)) {
      const result = await handleG3Action(action, event.data ?? {}, {module, runtime, sqlite3}, {
        createManagedContext,
        openSession,
        closeSession,
        databaseFilename,
        requiredLockProbe,
        serializeWorkerFailure,
        int64,
        entityId,
        probeAuthorityStatus,
      });
      self.postMessage({ok: true, action: `${action}-result`, sameModule: runtime.instance === module, ...result});
      return;
    }
    if (action === 'initialize') {
      self.postMessage({ok: true, action: 'initialize-result', ready: true,
        sameModule: runtime.instance === module, openAttempted: false});
      return;
    }
    if (lockActions.includes(action)) {
      let result;
      if (action === 'lock-close') result = await closeLockProbe();
      else {
        const compatibilityId = event.data?.compatibilityId;
        if (typeof compatibilityId !== 'string' || !/^[0-9a-f]{64}$/u.test(compatibilityId)) {
          throw new Error('测试宿主必须提供正式 database permission catalog compatibilityId');
        }
        if (action === 'lock-prepare') {
          const timeoutMs = event.data?.timeoutMs;
          if (!(timeoutMs === null || (Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 300000)))
            throw new Error('锁探针 timeoutMs 必须为 null 或 1..300000');
          if (typeof event.data?.seedDatabase !== 'boolean') throw new Error('锁探针必须显式指定是否初始化测试表');
          result = await prepareLockProbe(sqlite3, timeoutMs, event.data.seedDatabase);
        } else if (action === 'lock-context') {
          result = await prepareLockContext(module, runtime, compatibilityId, event.data?.databaseId);
        } else if (action === 'lock-open') {
          const timeoutMs = event.data?.timeoutMs;
          if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000)
            throw new Error('锁竞争首开 timeoutMs 必须为 1..300000');
          result = await openSessionUnderLock(timeoutMs);
        } else if (action === 'lock-hold') {
          const id = event.data?.rowId;
          const value = event.data?.rowValue;
          if (![id, value].every((item) => typeof item === 'string' && /^-?\d+$/u.test(item)))
            throw new Error('锁探针行主键与值必须为十进制 INT64');
          result = await holdDatabaseWriteLock(id, value);
        } else if (action === 'lock-release') result = await releaseDatabaseWriteLock();
        else if (action === 'lock-reopen') {
          const heldId = event.data?.heldRowId;
          const rowId = event.data?.rowId;
          const rowValue = event.data?.rowValue;
          if (![heldId, rowId, rowValue].every((item) => typeof item === 'string' && /^-?\d+$/u.test(item)))
            throw new Error('锁探针读回主键必须为十进制 INT64');
          result = await reopenDatabaseAndVerify(heldId, rowId, rowValue);
        }
      }
      self.postMessage({ok: true, action: `${action}-result`, sameModule: runtime.instance === module, ...result});
      return;
    }
    if (action === 'lifecycle-arm' || action === 'lifecycle-probe') {
      const rowValueText = event.data?.rowValue;
      if (typeof rowValueText !== 'string' || !/^-?\d+$/u.test(rowValueText)) {
        throw new Error('测试向量必须提供十进制 INT64');
      }
      const compatibilityId = event.data?.compatibilityId;
      if (typeof compatibilityId !== 'string' || !/^[0-9a-f]{64}$/u.test(compatibilityId)) {
        throw new Error('测试宿主必须提供正式 database permission catalog compatibilityId');
      }
      const rowValue = BigInt(rowValueText);
      const result = action === 'lifecycle-arm'
        ? await armLifecycleProbe(module, runtime, rowValue, compatibilityId)
        : await runLifecycleProbe(module, runtime, rowValue, compatibilityId);
      self.postMessage({...result, sameModule: runtime.instance === module});
      return;
    }
    const rowIdText = event.data?.rowId;
    const initialValueText = event.data?.initialValue;
    const rowValueText = event.data?.rowValue;
    if (![rowIdText, initialValueText, rowValueText].every((value) =>
      typeof value === 'string' && /^-?\d+$/u.test(value))) {
      throw new Error('共享 CRUD 向量必须提供十进制主键与 INT64 值');
    }
    const compatibilityId = event.data?.compatibilityId;
    if (typeof compatibilityId !== 'string' || !/^[0-9a-f]{64}$/u.test(compatibilityId)) {
      throw new Error('测试宿主必须提供正式 database permission catalog compatibilityId');
    }
    const result = await exerciseDatabase(module, runtime, sqlite3, BigInt(rowIdText),
      BigInt(initialValueText), BigInt(rowValueText), compatibilityId);
    self.postMessage({ok: true, action: 'exercise-result', ...result});
  } catch (error) {
    self.postMessage({ok: false, action: `${action}-result`, ready: false,
      ...(lastDatabaseFilename ? {databaseFilename: lastDatabaseFilename} : {}),
      error: serializeWorkerFailure(error)});
  }
});
