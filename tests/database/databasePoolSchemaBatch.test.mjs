// @aiep ofsl-database-plan-0008-v2-18-pool-ddl-and-compression#feature/v218-database-expansion
// Database 受管扩展实机验收：连接池、受管 DDL、结构化 executeBatch、跨方言 SQL 门禁、跨后端一致性、聚合/游标与保存点。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createPersistentSubprocessJsonInvoker } from '../framework/adapters/subprocess-json.mjs';
import { TYPED_ARGS_KIND } from '../framework/decode-input.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';
import { runCommandResult } from '../framework/run-command.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const layout = resolveRunnerLayout({ sourceRoot: repoRoot });
const databaseDriverExe = resolve(layout.paths.libraries, 'native/database/database_cpp_test.exe');

const typedArgs = (names, values) => ({ kind: TYPED_ARGS_KIND, names, values });

const dbVal = (tag, overrides = {}) => ({
  tag,
  boolValue: null,
  int64Value: null,
  uint64Value: null,
  float64Value: null,
  textValue: null,
  bytesValue: null,
  decimalValue: null,
  dateValue: null,
  utcDateTimeValue: null,
  ...overrides,
});

const i64Val = (n) => dbVal(3, { int64Value: { $ofslI64: String(n) } });
const u64Val = (n) => dbVal(4, { uint64Value: { $ofslU64: String(n) } });
const textVal = (s) => dbVal(6, { textValue: s });
const bytesVal = (hex) => dbVal(7, { bytesValue: { $ofslBytesHex: hex } });
const decVal = (s) => dbVal(8, { decimalValue: s });
const dateVal = (s) => dbVal(9, { dateValue: s });
const dtVal = (s) => dbVal(10, { utcDateTimeValue: s });
const entityId = (id) => ({ key: { id: typeof id === 'string' ? textVal(id) : i64Val(id) } });
const emptyFilter = () => ({ conditions: [], logic: null, negate: null, groups: null });
const singleCondFilter = (field, op, value) => ({
  conditions: [{ field, op, value, values: null }],
  logic: null,
  negate: null,
  groups: null,
});
const findOpts = (overrides = {}) => ({ orderBy: null, limit: null, offset: null, projection: null, ...overrides });
const ddlCol = (name, type, overrides = {}) => ({
  name,
  type,
  maxLength: null,
  nullable: false,
  primaryKey: false,
  unique: false,
  autoIncrement: false,
  defaultValue: null,
  ...overrides,
});
const batchOp = (kind, entityIdName, overrides = {}) => ({
  kind,
  entityId: entityIdName,
  record: null,
  entityIdValue: null,
  patch: null,
  filter: null,
  conflictFields: null,
  ...overrides,
});

const call = (d, op, names, values, ctx = noPerms) => d.invoke(op, typedArgs(names, values), ctx);
const findById = (d, repo, id) => call(d, 'find', ['repository', 'id'], [repo, entityId(id)], queryCtx);
const disposeAll = async (d, session, repos = []) => {
  for (const r of repos) await call(d, 'entityRepositoryDispose', ['repository'], [r]);
  await call(d, 'entityManagerDispose', ['session'], [session]);
};

function createDriver() {
  assert.ok(existsSync(databaseDriverExe), `缺少已编译的 database_cpp_test.exe: ${databaseDriverExe}`);
  return createPersistentSubprocessJsonInvoker({
    executable: databaseDriverExe,
    args: ['--matrix'],
    cwd: repoRoot,
    moduleName: 'database',
    label: 'database-managed',
    startupReady: false,
    deadline: Date.now() + 60_000,
  });
}

const openSession = (driver, options = null, lifecycle) => driver.invoke(
  'open',
  typedArgs(['databaseId', 'options'], ['matrix', options]),
  { context: { permissions: ['database.open'] }, ...(lifecycle ? { lifecycle } : {}) },
);

const getRepo = (driver, session, entityIdName = 'records') => driver.invoke(
  'getRepository',
  typedArgs(['session', 'entityId'], [session, entityIdName]),
  { context: { permissions: ['database.open'] } },
);

const noPerms = { context: { permissions: [] } };
const execCtx = { context: { permissions: ['database.execute'] } };
const queryCtx = { context: { permissions: ['database.query'] } };
const schemaCtx = { context: { permissions: ['database.schema'] } };
const txCtx = { context: { permissions: ['database.transaction'] } };
const batchCtx = { context: { permissions: ['database.sql_batch'] } };

test('database 受管扩展：预检 database_cpp_test.exe 存在且可由 runCommandResult 调用', () => {
  const res = runCommandResult(databaseDriverExe, ['--invalid-flag'], { cwd: repoRoot, timeout: 10_000 });
  assert.equal(res.status, 2);
});

test('database 受管扩展：OpenOptions 连接池校验与 WAL/foreign_keys=ON 启用', async () => {
  const driver = createDriver();
  try {
    const invalidOptions = [
      [0, null, null], [5, null, null], ['3', null, null],
      [null, 0, null], [null, 65, null], [null, '2', null],
      [null, null, 0], [null, null, 65], [null, null, -1],
    ].map(([poolProfile, readOnlyPoolSize, writePoolSize]) => ({
      timeoutMs: null, poolProfile, readOnlyPoolSize, writePoolSize,
    }));
    for (const opts of invalidOptions) {
      await assert.rejects(() => openSession(driver, opts), (err) => err.code === -2);
    }

    const singleSession = await openSession(
      driver,
      { timeoutMs: 10000, poolProfile: 1, readOnlyPoolSize: null, writePoolSize: null },
      { captureCommitConnection: true },
    );
    const singlePragmas = await driver.invoke('observeSqlitePragmas', typedArgs([], []), noPerms);
    assert.equal(singlePragmas.foreignKeysEnabled, true, 'PRAGMA foreign_keys=ON 必须激活');
    await driver.invoke('entityManagerDispose', typedArgs(['session'], [singleSession]), noPerms);

    const session = await openSession(driver, { timeoutMs: 10000, poolProfile: 3, readOnlyPoolSize: 2, writePoolSize: 1 });
    const pragmas = await driver.invoke('observeSqlitePragmas', typedArgs([], []), noPerms);
    assert.equal(pragmas.journalMode.toLowerCase(), 'wal', 'poolProfile=3/readOnlyPoolSize=2 必须启用 WAL');

    const repo = await getRepo(driver, session);
    await driver.invoke('insert', typedArgs(['repository', 'record'], [repo, { id: i64Val(1001), value: i64Val(42) }]), execCtx);
    const row = await driver.invoke('find', typedArgs(['repository', 'id'], [repo, entityId(1001)]), queryCtx);
    assert.equal(row.fields.value.int64Value, '42');

    await driver.invoke('entityRepositoryDispose', typedArgs(['repository'], [repo]), noPerms);
    await driver.invoke('entityManagerDispose', typedArgs(['session'], [session]), noPerms);
  } finally {
    await driver.close();
  }
});

test('database 受管扩展：FindOptions.projection 与嵌套 EntityFilter', async () => {
  const driver = createDriver();
  try {
    const session = await openSession(driver, null);
    const repo = await getRepo(driver, session, 'records');

    await driver.invoke('insertMany', typedArgs(['repository', 'records'], [repo, [
      { id: i64Val(1), value: i64Val(10) },
      { id: i64Val(2), value: i64Val(20) },
      { id: i64Val(3), value: i64Val(30) },
      { id: i64Val(4), value: i64Val(40) },
      { id: i64Val(5), value: i64Val(50) },
    ]]), execCtx);

    const projected = await driver.invoke(
      'findBy',
      typedArgs(['repository', 'filter', 'options'], [
        repo,
        emptyFilter(),
        findOpts({ orderBy: [{ field: 'id', direction: 1 }], limit: 3, projection: ['id'] }),
      ]),
      queryCtx,
    );
    assert.equal(projected.rows.length, 3);
    for (const row of projected.rows) assert.deepEqual(Object.keys(row.fields), ['id']);

    for (const badProj of [['nonexistent'], ['id', 'id'], []]) {
      await assert.rejects(
        () => driver.invoke('findBy', typedArgs(['repository', 'filter', 'options'], [
          repo, emptyFilter(), findOpts({ projection: badProj }),
        ]), queryCtx),
        (err) => err.code === -2,
      );
    }

    const nestedFilter = {
      logic: 1,
      negate: false,
      conditions: [{ field: 'id', op: 6, value: i64Val(2), values: null }],
      groups: [{
        logic: 2,
        negate: false,
        conditions: [{ field: 'value', op: 1, value: i64Val(20), values: null }],
        groups: [{
          logic: 2,
          negate: true,
          conditions: [
            { field: 'id', op: 1, value: i64Val(3), values: null },
            { field: 'id', op: 1, value: i64Val(4), values: null },
          ],
        }],
      }],
    };
    const filtered = await driver.invoke(
      'findBy',
      typedArgs(['repository', 'filter', 'options'], [
        repo, nestedFilter, findOpts({ orderBy: [{ field: 'id', direction: 1 }], projection: ['id'] }),
      ]),
      queryCtx,
    );
    assert.deepEqual(filtered.rows.map((r) => r.fields.id.int64Value), ['2', '5']);

    await driver.invoke('entityRepositoryDispose', typedArgs(['repository'], [repo]), noPerms);
    await driver.invoke('entityManagerDispose', typedArgs(['session'], [session]), noPerms);
  } finally {
    await driver.close();
  }
});

test('database 受管扩展：database.schema 受管 DDL 与权限隔离', async () => {
  const driver = createDriver();
  try {
    const session = await openSession(driver, { timeoutMs: 10000, poolProfile: 3, readOnlyPoolSize: 2, writePoolSize: null });

    await assert.rejects(
      () => driver.invoke('listTables', typedArgs(['session'], [session]), execCtx),
      (err) => err.code === -9,
      '缺少 database.schema 必须返回 PERMISSION_DENIED (-9)',
    );

    const created = await driver.invoke(
      'createTable',
      typedArgs(['session', 'table'], [session, {
        name: 'managed_items',
        ifNotExists: false,
        columns: [
          ddlCol('item_id', 1, { primaryKey: true, autoIncrement: true }),
          ddlCol('title', 6, { maxLength: 64, unique: true }),
          ddlCol('score', 1, { defaultValue: i64Val(0) }),
        ],
        indexes: [{ name: 'idx_managed_score', columns: ['score'], unique: false }],
        checks: [{
          name: 'chk_score_range',
          op: 10,
          negate: false,
          field: null,
          value: null,
          values: null,
          atoms: [
            { field: 'score', op: 6, negate: false, value: i64Val(0), values: null },
            { field: 'score', op: 4, negate: false, value: i64Val(100), values: null },
          ],
          terms: null,
        }],
      }]),
      schemaCtx,
    );
    assert.equal(created.applied, true);
    assert.equal(created.targetName, 'managed_items');

    const listed = await driver.invoke('listTables', typedArgs(['session'], [session]), schemaCtx);
    assert.ok(listed.tables.includes('managed_items'));
    const described = await driver.invoke('describeTable', typedArgs(['session', 'tableName'], [session, 'managed_items']), schemaCtx);
    assert.equal(described.name, 'managed_items');
    assert.equal(described.columns.length, 3);
    assert.equal(described.columns[0].primaryKey, true);
    assert.equal(described.columns[0].autoIncrement, true);
    assert.equal(described.columns[1].type, 6);
    assert.equal(described.columns[1].maxLength, 64);
    assert.ok(described.indexes.some((idx) => idx.name === 'idx_managed_score'));

    await driver.invoke('alterTable', typedArgs(['session', 'spec'], [session, {
      tableName: 'managed_items',
      op: 1,
      column: ddlCol('note', 5, { nullable: true }),
      columnName: null,
      newColumnName: null,
      index: null,
      indexName: null,
      ifExists: null,
    }]), schemaCtx);

    await driver.invoke('createIndex', typedArgs(['session', 'tableName', 'index', 'ifNotExists'], [
      session, 'managed_items', { name: 'idx_managed_title_score', columns: ['title', 'score'], unique: false }, true,
    ]), schemaCtx);

    const afterAlter = await driver.invoke('describeTable', typedArgs(['session', 'tableName'], [session, 'managed_items']), schemaCtx);
    assert.equal(afterAlter.columns.length, 4);
    assert.ok(afterAlter.indexes.some((idx) => idx.name === 'idx_managed_title_score'));

    await driver.invoke('dropIndex', typedArgs(['session', 'tableName', 'indexName', 'ifExists'], [
      session, 'managed_items', 'idx_managed_title_score', true,
    ]), schemaCtx);

    await assert.rejects(
      () => driver.invoke('createTable', typedArgs(['session', 'table'], [session, {
        name: 'evil; DROP TABLE records--',
        ifNotExists: false,
        columns: [ddlCol('id', 1, { primaryKey: true })],
        indexes: [],
        checks: [],
      }]), schemaCtx),
      (err) => err.code === -2,
    );
    await assert.rejects(
      () => driver.invoke('dropTable', typedArgs(['session', 'tableName', 'ifExists'], [session, 'records', false]), schemaCtx),
      (err) => err.code === -9,
      '严禁 DDL 修改 catalog 登记表 records',
    );
    await assert.rejects(
      () => driver.invoke('alterTable', typedArgs(['session', 'spec'], [session, {
        tableName: 'managed_items',
        op: 1,
        column: ddlCol('bad_req', 1),
        columnName: null,
        newColumnName: null,
        index: null,
        indexName: null,
        ifExists: null,
      }]), schemaCtx),
      (err) => err.code === -2,
      '非空无默认值列增列必须被拒',
    );

    const dropped = await driver.invoke('dropTable', typedArgs(['session', 'tableName', 'ifExists'], [session, 'managed_items', false]), schemaCtx);
    assert.equal(dropped.applied, true);
    assert.equal(await driver.invoke('describeTable', typedArgs(['session', 'tableName'], [session, 'managed_items']), schemaCtx), null);

    await driver.invoke('entityManagerDispose', typedArgs(['session'], [session]), noPerms);
  } finally {
    await driver.close();
  }
});

test('database 受管扩展：结构化 executeBatch（Insert+Update+Upsert+Remove 原子提交、回滚、保存点复用与未授权拒绝）', async () => {
  const driver = createDriver();
  try {
    const session = await openSession(driver, null);
    const repo = await getRepo(driver, session, 'records');

    // 未授 database.sql_batch 必须拒绝 (-9)
    await assert.rejects(
      () => driver.invoke('executeBatch', typedArgs(['session', 'items'], [session, [
        batchOp(1, 'records', { record: { id: i64Val(501), value: i64Val(100) } }),
      ]]), execCtx),
      (err) => err.code === -9,
      '仅授 database.execute 不得执行 executeBatch',
    );

    // 组合 Insert + Update(主键与联合filter) + Upsert(更新已有+插入新行，conflictFields:null 默认主键) + Remove(主键与filter)
    const okBatch = await driver.invoke('executeBatch', typedArgs(['session', 'items'], [session, [
      batchOp(1, 'records', { record: { id: i64Val(501), value: i64Val(100) } }),
      batchOp(1, 'records', { record: { id: i64Val(502), value: i64Val(200) } }),
      batchOp(1, 'records', { record: { id: i64Val(503), value: i64Val(300) } }),
      batchOp(2, 'records', { entityIdValue: entityId(501), patch: { value: i64Val(150) } }),
      batchOp(2, 'records', {
        entityIdValue: entityId(502),
        patch: { value: i64Val(250) },
        filter: singleCondFilter('value', 1, i64Val(200)),
      }),
      batchOp(4, 'records', { record: { id: i64Val(501), value: i64Val(175) } }),
      batchOp(4, 'records', { record: { id: i64Val(504), value: i64Val(400) } }),
      batchOp(3, 'records', { entityIdValue: entityId(503) }),
      batchOp(3, 'records', { filter: singleCondFilter('id', 1, i64Val(502)) }),
    ]]), batchCtx);
    assert.equal(okBatch.outcome, 1);
    assert.equal(okBatch.commitState, 2);
    assert.equal(okBatch.totalAffectedRows, '9');
    assert.equal(okBatch.results.length, 9);
    assert.equal((await findById(driver, repo, 501)).fields.value.int64Value, '175');
    assert.equal((await findById(driver, repo, 504)).fields.value.int64Value, '400');
    assert.equal(await findById(driver, repo, 502), null);
    assert.equal(await findById(driver, repo, 503), null);

    // Update/Remove 禁止全表误改删；未在 Catalog 登记实体拒绝；改主键字段拒绝
    for (const badItem of [
      batchOp(2, 'records', { patch: { value: i64Val(1) } }),
      batchOp(3, 'records', {}),
      batchOp(1, 'unregistered_table', { record: { id: i64Val(1) } }),
      batchOp(2, 'records', { entityIdValue: entityId(501), patch: { id: i64Val(999) } }),
    ]) {
      await assert.rejects(
        () => driver.invoke('executeBatch', typedArgs(['session', 'items'], [session, [badItem]]), batchCtx),
        (err) => err.code === -2 || err.code === -9,
      );
    }

    // 中途错误整批全回滚：第 1 条插入 505、第 2 条主键冲突 501
    await assert.rejects(
      () => driver.invoke('executeBatch', typedArgs(['session', 'items'], [session, [
        batchOp(1, 'records', { record: { id: i64Val(505), value: i64Val(555) } }),
        batchOp(1, 'records', { record: { id: i64Val(501), value: i64Val(999) } }),
      ]]), batchCtx),
      (err) => err.code === 1 || err.code === -2,
    );
    assert.equal(await findById(driver, repo, 505), null, '失败批次首条 INSERT 必须回滚');
    assert.equal((await findById(driver, repo, 501)).fields.value.int64Value, '175');

    // 复用调用方既有事务时，失败只回滚本批 savepoint，保留事务前序写操作
    await call(driver, 'begin', ['session'], [session], txCtx);
    await call(driver, 'insert', ['repository', 'record'], [repo, { id: i64Val(506), value: i64Val(600) }], execCtx);
    await assert.rejects(
      () => call(driver, 'executeBatch', ['session', 'items'], [session, [
        batchOp(1, 'records', { record: { id: i64Val(507), value: i64Val(700) } }),
        batchOp(1, 'records', { record: { id: i64Val(501), value: i64Val(999) } }),
      ]], batchCtx),
      (err) => err.code === 1 || err.code === -2,
    );
    await call(driver, 'commit', ['session'], [session], txCtx);
    assert.equal((await findById(driver, repo, 506)).fields.value.int64Value, '600');
    assert.equal(await findById(driver, repo, 507), null);

    await disposeAll(driver, session, [repo]);
  } finally {
    await driver.close();
  }
});

test('database 方言负向测试：session.query 强拒绝方言语法/非白名单函数/系统元数据表与非标准引号', async () => {
  const driver = createDriver();
  try {
    const session = await openSession(driver, null);
    const repo = await getRepo(driver, session, 'records');
    await driver.invoke('insert', typedArgs(['repository', 'record'], [repo, { id: i64Val(1), value: i64Val(10) }]), execCtx);

    for (const validSql of [
      'SELECT id FROM records WHERE id IN (1, 2) AND COALESCE(value, 0) >= 0 GROUP BY id ORDER BY id ASC LIMIT 5 OFFSET 0',
      'SELECT COUNT(*) FROM records WHERE COALESCE(ABS(value), 0) >= 0 LIMIT 10',
    ]) {
      const res = await driver.invoke('probeSessionQuerySql', typedArgs(['session', 'sql'], [session, validSql]), queryCtx);
      assert.ok(Array.isArray(res.rows), `合法只读 SQL 应被允许: ${validSql}`);
    }

    const forbiddenSqls = [
      'REPLACE INTO records (id, value) VALUES (1, 2)',
      'SELECT id FROM records WHERE id = 1 ON CONFLICT',
      'SELECT id FROM records WHERE id = 1 ON DUPLICATE KEY',
      "SELECT id FROM text_records WHERE value GLOB 'a*'",
      "SELECT id FROM text_records WHERE value REGEXP '^a'",
      "SELECT id FROM text_records WHERE value RLIKE '^a'",
      'SELECT id FROM text_records WHERE value COLLATE NOCASE',
      "SELECT 'a' || 'b' FROM records",
      'SELECT id FROM records LIMIT 1, 2',
      'SELECT NOW() FROM records',
      'SELECT CURDATE() FROM records',
      'SELECT CURRENT_TIMESTAMP FROM records',
      "SELECT STRFTIME('%Y', '2024-01-01') FROM records",
      "SELECT DATETIME('now') FROM records",
      "SELECT DATE_FORMAT('2024-01-01', '%Y') FROM records",
      'SELECT IFNULL(value, 0) FROM records',
      'SELECT RAND() FROM records',
      'SELECT RANDOM() FROM records',
      'SELECT GROUP_CONCAT(id) FROM records',
      "SELECT JSON_EXTRACT('{}', '$.a') FROM records",
      'SELECT name FROM sqlite_master',
      'SELECT name FROM sqlite_schema',
      'SELECT table_name FROM information_schema.tables',
      'SELECT table_name FROM performance_schema.tables',
      'SELECT user FROM mysql.user',
      'SELECT version FROM sys.version',
      'SELECT `id` FROM records',
      'SELECT "id" FROM records',
      "SELECT id FROM records WHERE value = BINARY '10'",
    ];

    for (const sql of forbiddenSqls) {
      await assert.rejects(
        () => driver.invoke('probeSessionQuerySql', typedArgs(['session', 'sql'], [session, sql]), queryCtx),
        (err) => err.code === -9 || err.code === -2,
        `必须拒绝跨方言危险或不可移植 SQL: ${sql}`,
      );
    }

    await driver.invoke('entityRepositoryDispose', typedArgs(['repository'], [repo]), noPerms);
    await driver.invoke('entityManagerDispose', typedArgs(['session'], [session]), noPerms);
  } finally {
    await driver.close();
  }
});

test('database 跨后端一致性：DDL 约束(事务BUSY/UInt64自增/索引maxLength/小写标识符/Decimal)、LIKE转义与aggregate规范化溢出', async () => {
  const driver = createDriver();
  try {
    const session = await openSession(driver, null);

    // 1. 事务内 DDL 统一返回 BUSY (-7)
    await driver.invoke('begin', typedArgs(['session'], [session]), txCtx);
    await assert.rejects(
      () => driver.invoke('createTable', typedArgs(['session', 'table'], [session, {
        name: 'tx_ddl_tbl',
        ifNotExists: false,
        columns: [ddlCol('id', 1, { primaryKey: true })],
        indexes: [],
        checks: [],
      }]), schemaCtx),
      (err) => err.code === -7,
    );
    await assert.rejects(
      () => driver.invoke('dropTable', typedArgs(['session', 'tableName', 'ifExists'], [session, 'tx_ddl_tbl', true]), schemaCtx),
      (err) => err.code === -7,
    );
    await driver.invoke('rollback', typedArgs(['session'], [session]), txCtx);

    // 2. UInt64 + autoIncrement 拒绝 (-2)
    await assert.rejects(
      () => driver.invoke('createTable', typedArgs(['session', 'table'], [session, {
        name: 'bad_u64_ai',
        ifNotExists: false,
        columns: [ddlCol('id', 2, { primaryKey: true, autoIncrement: true })],
        indexes: [],
        checks: [],
      }]), schemaCtx),
      (err) => err.code === -2,
    );

    // 3. 索引/主键/唯一 Text/Varchar(<=191)/Bytes(<=255) 缺失 maxLength 或超限均拒绝 (-2)
    const badIndexedDefs = [
      { name: 'bad_pk_text', columns: [ddlCol('id', 5, { primaryKey: true })], indexes: [] },
      { name: 'bad_uq_vchar', columns: [ddlCol('id', 1, { primaryKey: true }), ddlCol('code', 6, { maxLength: 192, unique: true })], indexes: [] },
      { name: 'bad_idx_bytes', columns: [ddlCol('id', 1, { primaryKey: true }), ddlCol('raw_key', 7, { maxLength: 256 })], indexes: [{ name: 'idx_raw', columns: ['raw_key'], unique: false }] },
    ];
    for (const def of badIndexedDefs) {
      await assert.rejects(
        () => driver.invoke('createTable', typedArgs(['session', 'table'], [session, { ...def, ifNotExists: false, checks: [] }]), schemaCtx),
        (err) => err.code === -2,
      );
    }

    await driver.invoke('createTable', typedArgs(['session', 'table'], [session, {
      name: 'idx_limit_tbl',
      ifNotExists: false,
      columns: [
        ddlCol('id', 1, { primaryKey: true }),
        ddlCol('plain_text', 5, { nullable: true }),
        ddlCol('plain_bytes', 7, { nullable: true }),
      ],
      indexes: [],
      checks: [],
    }]), schemaCtx);
    await assert.rejects(
      () => driver.invoke('createIndex', typedArgs(['session', 'tableName', 'index', 'ifNotExists'], [
        session, 'idx_limit_tbl', { name: 'idx_plain_text', columns: ['plain_text'], unique: false }, false,
      ]), schemaCtx),
      (err) => err.code === -2,
    );
    await assert.rejects(
      () => driver.invoke('alterTable', typedArgs(['session', 'spec'], [session, {
        tableName: 'idx_limit_tbl',
        op: 4,
        column: null,
        columnName: null,
        newColumnName: null,
        index: { name: 'idx_plain_bytes', columns: ['plain_bytes'], unique: false },
        indexName: null,
        ifExists: null,
      }]), schemaCtx),
      (err) => err.code === -2,
    );

    // 4. 大写标识符拒绝 (-2)
    await assert.rejects(
      () => driver.invoke('createTable', typedArgs(['session', 'table'], [session, {
        name: 'UpperCaseTable', ifNotExists: false, columns: [ddlCol('id', 1, { primaryKey: true })], indexes: [], checks: [],
      }]), schemaCtx),
      (err) => err.code === -2,
    );
    await assert.rejects(
      () => driver.invoke('createTable', typedArgs(['session', 'table'], [session, {
        name: 'upper_col_tbl', ifNotExists: false, columns: [ddlCol('Id', 1, { primaryKey: true })], indexes: [], checks: [],
      }]), schemaCtx),
      (err) => err.code === -2,
    );

    // 5. Decimal(38,10) 边界校验
    await assert.rejects(
      () => driver.invoke('createTable', typedArgs(['session', 'table'], [session, {
        name: 'bad_dec_tbl',
        ifNotExists: false,
        columns: [ddlCol('id', 1, { primaryKey: true }), ddlCol('amount', 8, { defaultValue: decVal('12345678901234567890123456789.01') })],
        indexes: [],
        checks: [],
      }]), schemaCtx),
      (err) => err.code === -2,
    );

    const typedRepo = await getRepo(driver, session, 'typed_value_records');
    for (const badDec of ['12345678901234567890123456789.0', '1.12345678901', '1e5', 'abc']) {
      await assert.rejects(
        () => driver.invoke('insert', typedArgs(['repository', 'record'], [typedRepo, {
          binary_key: bytesVal('aa'),
          date_key: dateVal('2024-02-29'),
          decimal_text: decVal(badDec),
          utc_datetime: dtVal('2024-02-29T12:00:00Z'),
          payload: dbVal(1),
        }]), execCtx),
        (err) => err.code === -2,
      );
    }

    // 6. LIKE 大小写敏感 + '\' 转义字面 %/_/\/GLOB元字符
    const textRepo = await getRepo(driver, session, 'text_records');
    await driver.invoke('insertMany', typedArgs(['repository', 'records'], [textRepo, [
      { id: textVal('k1'), value: textVal('Alice_100%\\path*?[x]') },
      { id: textVal('k2'), value: textVal('alice_100%\\path*?[x]') },
      { id: textVal('k3'), value: textVal('AliceX100Y\\path*?[x]') },
    ]]), execCtx);
    const likeExact = await driver.invoke('findBy', typedArgs(['repository', 'filter', 'options'], [
      textRepo, singleCondFilter('value', 8, textVal('Alice\\_100\\%\\\\path*?[x]')), null,
    ]), queryCtx);
    assert.deepEqual(likeExact.rows.map((r) => r.fields.id.textValue), ['k1']);

    const likeMissUpper = await driver.invoke('findBy', typedArgs(['repository', 'filter', 'options'], [
      textRepo, singleCondFilter('value', 8, textVal('ALICE%')), null,
    ]), queryCtx);
    assert.equal(likeMissUpper.rows.length, 0, 'LIKE 必须跨后端严格区分大小写');

    // 7. aggregate Date / UtcDateTime 规范化 + SUM 64位溢出 (-6)
    await driver.invoke('insert', typedArgs(['repository', 'record'], [typedRepo, {
      binary_key: bytesVal('01'),
      date_key: dateVal('2024-02-29 00:00:00'),
      decimal_text: decVal('1234567890123456789012345678.0123456789'),
      utc_datetime: dtVal('2024-02-29 23:59:58'),
      payload: dbVal(1),
    }]), execCtx);
    await driver.invoke('insert', typedArgs(['repository', 'record'], [typedRepo, {
      binary_key: bytesVal('02'),
      date_key: dateVal('2024-02-29 00:00:00'),
      decimal_text: decVal('0.50'),
      utc_datetime: dtVal('2024-03-01T00:00:00.123000+00:00'),
      payload: dbVal(1),
    }]), execCtx);
    const aggDates = await driver.invoke('aggregate', typedArgs(['repository', 'request'], [typedRepo, {
      filter: null,
      groupBy: ['date_key'],
      metrics: [
        { alias: 'minDt', op: 3, field: 'utc_datetime', distinct: null },
        { alias: 'maxDt', op: 4, field: 'utc_datetime', distinct: null },
      ],
      having: null,
      orderBy: null,
      limit: null,
    }]), queryCtx);
    assert.equal(aggDates.rows.length, 1);
    assert.equal(aggDates.rows[0].fields.date_key.dateValue, '2024-02-29');
    assert.equal(aggDates.rows[0].fields.minDt.utcDateTimeValue, '2024-02-29T23:59:58Z');
    assert.equal(aggDates.rows[0].fields.maxDt.utcDateTimeValue, '2024-03-01T00:00:00.123000Z');

    const recRepo = await getRepo(driver, session, 'records');
    await driver.invoke('insertMany', typedArgs(['repository', 'records'], [recRepo, [
      { id: i64Val(9001), value: i64Val('9223372036854775807') },
      { id: i64Val(9002), value: i64Val(1) },
    ]]), execCtx);
    await assert.rejects(
      () => driver.invoke('aggregate', typedArgs(['repository', 'request'], [recRepo, {
        filter: singleCondFilter('id', 6, i64Val(9001)),
        groupBy: null,
        metrics: [{ alias: 'sumVal', op: 2, field: 'value', distinct: null }],
        having: null,
        orderBy: null,
        limit: null,
      }]), queryCtx),
      (err) => err.code === -6,
    );

    const u64Repo = await getRepo(driver, session, 'uint64_records');
    await driver.invoke('insertMany', typedArgs(['repository', 'records'], [u64Repo, [
      { id: u64Val(9001), value: u64Val('9223372036854775807') },
      { id: u64Val(9002), value: u64Val('9223372036854775807') },
      { id: u64Val(9003), value: u64Val('9223372036854775807') },
    ]]), execCtx);
    await assert.rejects(
      () => driver.invoke('aggregate', typedArgs(['repository', 'request'], [u64Repo, {
        filter: null,
        groupBy: null,
        metrics: [{ alias: 'sumVal', op: 2, field: 'value', distinct: null }],
        having: null,
        orderBy: null,
        limit: null,
      }]), queryCtx),
      (err) => err.code === -6,
    );

    await disposeAll(driver, session, [u64Repo, recRepo, textRepo, typedRepo]);
  } finally {
    await driver.close();
  }
});

test('database 受管扩展：upsert、批量写、aggregate、savepoint 与 cursor 分页 + ownerCleanup', async () => {
  const driver = createDriver();
  try {
    const session = await openSession(driver, { timeoutMs: 10000, poolProfile: 3, readOnlyPoolSize: 2, writePoolSize: null });
    const repo = await getRepo(driver, session, 'records');

    const up1 = await driver.invoke('upsert', typedArgs(['repository', 'request'], [repo, {
      record: { id: i64Val(10), value: i64Val(100) },
      conflictColumns: ['id'],
      updateColumns: ['value'],
    }]), execCtx);
    assert.equal(up1.affectedRows, '1');
    const up2 = await driver.invoke('upsert', typedArgs(['repository', 'request'], [repo, {
      record: { id: i64Val(10), value: i64Val(110) },
      conflictColumns: ['id'],
      updateColumns: ['value'],
    }]), execCtx);
    assert.equal(up2.affectedRows, '1');
    assert.equal((await driver.invoke('find', typedArgs(['repository', 'id'], [repo, entityId(10)]), queryCtx)).fields.value.int64Value, '110');

    const insMany = await driver.invoke('insertMany', typedArgs(['repository', 'records'], [repo, [
      { id: i64Val(20), value: i64Val(200) },
      { id: i64Val(30), value: i64Val(300) },
      { id: i64Val(40), value: i64Val(400) },
    ]]), execCtx);
    assert.equal(insMany.affectedRows, '3');

    const updMany = await driver.invoke('updateManyById', typedArgs(['repository', 'items'], [repo, [
      { id: entityId(20), patch: { value: i64Val(220) } },
      { id: entityId(30), patch: { value: i64Val(330) } },
    ]]), execCtx);
    assert.equal(updMany.affectedRows, '2');

    const agg = await driver.invoke('aggregate', typedArgs(['repository', 'request'], [repo, {
      filter: singleCondFilter('id', 6, i64Val(10)),
      groupBy: null,
      metrics: [
        { alias: 'totalCount', op: 1, field: null, distinct: null },
        { alias: 'sumVal', op: 2, field: 'value', distinct: null },
        { alias: 'minVal', op: 3, field: 'value', distinct: null },
        { alias: 'maxVal', op: 4, field: 'value', distinct: null },
        { alias: 'avgVal', op: 5, field: 'value', distinct: null },
      ],
      having: null,
      orderBy: null,
      limit: null,
    }]), queryCtx);
    assert.equal(agg.rows.length, 1);
    const af = agg.rows[0].fields;
    assert.equal(af.totalCount.int64Value, '4');
    assert.equal(af.sumVal.int64Value, '1060');
    assert.equal(af.minVal.int64Value, '110');
    assert.equal(af.maxVal.int64Value, '400');
    assert.equal(af.avgVal.float64Value, 265);

    await driver.invoke('begin', typedArgs(['session'], [session]), txCtx);
    await driver.invoke('insert', typedArgs(['repository', 'record'], [repo, { id: i64Val(50), value: i64Val(500) }]), execCtx);
    await driver.invoke('savepoint', typedArgs(['session', 'name', 'action'], [session, 'sp1', 1]), txCtx);
    await driver.invoke('insert', typedArgs(['repository', 'record'], [repo, { id: i64Val(51), value: i64Val(510) }]), execCtx);
    await driver.invoke('savepoint', typedArgs(['session', 'name', 'action'], [session, 'sp1', 3]), txCtx);
    await driver.invoke('savepoint', typedArgs(['session', 'name', 'action'], [session, 'sp2', 1]), txCtx);
    await driver.invoke('insert', typedArgs(['repository', 'record'], [repo, { id: i64Val(52), value: i64Val(520) }]), execCtx);
    await driver.invoke('savepoint', typedArgs(['session', 'name', 'action'], [session, 'sp2', 2]), txCtx);
    await driver.invoke('commit', typedArgs(['session'], [session]), txCtx);

    assert.equal((await findById(driver, repo, 50)).fields.value.int64Value, '500');
    assert.equal(await findById(driver, repo, 51), null);
    assert.equal((await findById(driver, repo, 52)).fields.value.int64Value, '520');

    const cursor1 = await driver.invoke('openCursor', typedArgs(['session', 'entityId', 'filter', 'options', 'pageSize'], [
      session,
      'records',
      emptyFilter(),
      findOpts({ orderBy: [{ field: 'id', direction: 1 }] }),
      2,
    ]), queryCtx);
    const page1 = await driver.invoke('fetchPage', typedArgs(['cursor', 'pageSize'], [cursor1, 2]), queryCtx);
    const page2 = await driver.invoke('fetchPage', typedArgs(['cursor', 'pageSize'], [cursor1, 2]), queryCtx);
    const page3 = await driver.invoke('fetchPage', typedArgs(['cursor', 'pageSize'], [cursor1, 2]), queryCtx);
    assert.equal(page1.hasMore, true);
    assert.equal(page2.hasMore, true);
    assert.equal(page3.hasMore, false);
    assert.deepEqual(
      [...page1.rows, ...page2.rows, ...page3.rows].map((r) => r.fields.id.int64Value),
      ['10', '20', '30', '40', '50', '52'],
    );
    await driver.invoke('cursorDispose', typedArgs(['cursor'], [cursor1]), noPerms);

    const remMany = await driver.invoke('removeManyById', typedArgs(['repository', 'ids'], [repo, [
      entityId(50), entityId(52),
    ]]), execCtx);
    assert.equal(remMany.affectedRows, '2');

    const cursor2 = await driver.invoke('openCursor', typedArgs(['session', 'entityId', 'filter', 'options', 'pageSize'], [
      session, 'records', emptyFilter(), null, 2,
    ]), queryCtx);
    await driver.invoke('ownerCleanup', typedArgs([], []), noPerms);
    await assert.rejects(
      () => driver.invoke('fetchPage', typedArgs(['cursor', 'pageSize'], [cursor2, 2]), queryCtx),
      (err) => err.code === -4,
      'ownerCleanup 后游标应失效并返回 NOT_INITIALIZED (-4)',
    );

    await driver.invoke('entityRepositoryDispose', typedArgs(['repository'], [repo]), noPerms);
    await driver.invoke('entityManagerDispose', typedArgs(['session'], [session]), noPerms);
  } finally {
    await driver.close();
  }
});

test('database readPool 真实借用、事务隔离、空闲淘汰、损坏自愈、归还 ROLLBACK 与 DDL 超长参数报错', async () => {
  const driver = createDriver();
  try {
    const session = await openSession(driver, { timeoutMs: 10000, poolProfile: 3, readOnlyPoolSize: 1, writePoolSize: 1 });
    const repo = await getRepo(driver, session, 'records');

    await driver.invoke('insertMany', typedArgs(['repository', 'records'], [repo, [
      { id: i64Val(801), value: i64Val(10) },
      { id: i64Val(802), value: i64Val(20) },
    ]]), execCtx);

    // 1. 非事务只读查询（find / count / findBy / aggregate / query / cursor）必须真实借用并归还 readPool
    const s0 = await driver.invoke('observeReadPool', typedArgs(['session'], [session]), noPerms);
    assert.equal(s0.poolSlots, 1);
    assert.equal(s0.leases, 0);

    const found = await findById(driver, repo, 801);
    assert.equal(found.fields.value.int64Value, '10');
    const cnt = await call(driver, 'count', ['repository', 'filter'], [repo, emptyFilter()], queryCtx);
    assert.equal(cnt.count, '2');
    const agg = await call(driver, 'aggregate', ['repository', 'request'], [repo, {
      filter: null, groupBy: null,
      metrics: [{ alias: 'total', op: 1, field: null, distinct: null }],
      having: null, orderBy: null, limit: null,
    }], queryCtx);
    assert.equal(agg.rows[0].fields.total.int64Value, '2');
    const qRes = await call(driver, 'query', ['session', 'statementId', 'parameters'], [
      session, 'records_above_threshold', { minVal: i64Val(15) },
    ], queryCtx);
    assert.equal(qRes.rows.length, 1);

    const s1 = await call(driver, 'observeReadPool', ['session'], [session]);
    assert.equal(s1.leases, 4, '4 次非事务只读查询应借用 readPool 4 次');
    assert.equal(s1.returns, 4, '4 次非事务只读查询应归还 readPool 4 次');

    // 2. 显式事务内只读查询必须走事务主连接，保证读取到未提交写入且不借用 readPool
    await call(driver, 'begin', ['session'], [session], txCtx);
    await call(driver, 'insert', ['repository', 'record'], [repo, { id: i64Val(803), value: i64Val(30) }], execCtx);
    const txRow = await findById(driver, repo, 803);
    assert.equal(txRow.fields.value.int64Value, '30');
    const sTx = await call(driver, 'observeReadPool', ['session'], [session]);
    assert.equal(sTx.leases, s1.leases, '显式事务内只读查询不得绕过主连接借用 readPool');
    await call(driver, 'rollback', ['session'], [session], txCtx);

    // 3. 空闲超时淘汰并重建（steady_clock）
    await call(driver, 'controlReadPool', ['session', 'action'], [session, 'expireIdle']);
    const afterEvict = await findById(driver, repo, 802);
    assert.equal(afterEvict.fields.value.int64Value, '20');
    const sEvict = await call(driver, 'observeReadPool', ['session'], [session]);
    assert.equal(sEvict.idleEvictions, 1, '空闲超时必须触发 1 次淘汰重建');

    // 4. 异常连接损坏自愈重建
    await call(driver, 'controlReadPool', ['session', 'action'], [session, 'corruptSlot0']);
    const afterHeal = await call(driver, 'count', ['repository', 'filter'], [repo, emptyFilter()], queryCtx);
    assert.equal(afterHeal.count, '2');
    const sHeal = await call(driver, 'observeReadPool', ['session'], [session]);
    assert.equal(sHeal.healthRebuilds, 1, '异常断连槽位必须自动销毁重建');

    // 5. 归还前强制检测未提交事务并 ROLLBACK 清洗
    const rbCheck = await call(driver, 'controlReadPool', ['session', 'action'], [session, 'verifyPreReturnRollback']);
    assert.equal(rbCheck.wasInTx, true);
    assert.equal(rbCheck.rolledBackOnReturn, true);
    assert.equal(rbCheck.cleanAfterReturn, true);

    // 6. [m2] DDL 标识符超长(>64)返回 INVALID_ARG (-2) 而非 NULL_PTR (-3)
    const longName = 'a'.repeat(65);
    await assert.rejects(() => call(driver, 'dropTable', ['session', 'tableName', 'ifExists'], [session, longName, true], schemaCtx), (err) => err.code === -2);
    await assert.rejects(() => call(driver, 'describeTable', ['session', 'tableName'], [session, longName], schemaCtx), (err) => err.code === -2);
    await assert.rejects(() => call(driver, 'dropIndex', ['session', 'tableName', 'indexName', 'ifExists'], [session, 'records', longName, true], schemaCtx), (err) => err.code === -2);

    await disposeAll(driver, session, [repo]);
  } finally {
    await driver.close();
  }
});
