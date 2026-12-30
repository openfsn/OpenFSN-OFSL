// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-contract
/**
 * @ofsl.file.module ofsl.database
 * @ofsl.file.idlModule database
 * @ofsl.file.generated_core_anchor_namespace ofsl::database
 * @ofsl.file.version 2.0.0
 * @ofsl.permission_definition {"id":"database.execute","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"database.open","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"database.query","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"database.schema","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"database.sql_batch","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"database.transaction","kind":"assignable_action"}
 * @ofsl.error ALREADY_EXISTS 1
 * @ofsl.error NOT_FOUND 2
 * @ofsl.error SCHEMA_MISMATCH 3
 * @ofsl.error OUTCOME_UNKNOWN 4
 */

import type {
  ValueTag,
  OperationOutcome,
  CommitState,
  PoolProfile,
  OpenOptions,
  DatabaseValue,
  EntityRecord,
  EntityPatch,
  EntityId,
  EntityRow,
  EntityMutationResult,
  FilterOp,
  SortDirection,
  FilterLogicOp,
  FilterCondition,
  FilterSubGroup,
  FilterGroup,
  EntityFilter,
  OrderByClause,
  FindOptions,
  EntityRowList,
  EntityCountResult,
  QueryParameters,
  QueryResult,
  SchemaColumnType,
  SchemaCheckOp,
  SchemaCheckAtom,
  SchemaCheckTerm,
  SchemaCheckExpr,
  SchemaColumnDef,
  SchemaIndexDef,
  SchemaTableDef,
  SchemaAlterOp,
  SchemaAlterSpec,
  SchemaTableInfo,
  SchemaTableListResult,
  SchemaMigrationResult,
  AggregateOp,
  AggregateMetric,
  AggregateRequest,
  AggregateResult,
  UpsertRequest,
  EntityUpdateItem,
  BatchMutationResult,
  CursorPage,
  SavepointAction,
  BatchOperationKind,
  BatchOperationItem,
  BatchOperationItemResult,
  BatchOperationResult,
} from './database.ofsl-types';

/** @ofsl.kind resource
 * @ofsl.lifecycle create=open destroy=entityManagerDispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner database.Session
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface DatabaseSessionRef {}

/** @ofsl.kind resource
 * @ofsl.lifecycle create=getRepository destroy=entityRepositoryDispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner database.Repository
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface EntityRepositoryRef {}

/** @ofsl.kind resource
 * @ofsl.lifecycle create=openCursor destroy=cursorDispose ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner database.Cursor
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface CursorHandle {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅支持受限 OPFS 持久化存储后端，不支持本地直连外部数据库" android=supported ios=supported
 */
export default abstract class Database {
  /** @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Database
   * @ofsl.public_subject database_session
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_database_session_open
   * @ofsl.public_method open
   * @ofsl.generated_core_anchor ofsl::database::open
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1024
   * @ofsl.thread_safe false
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="Web 目标仅支持 SQLite OPFS 后端，不支持外部数据库连接" android=supported ios=supported
   * @ofsl.requires database.open
   * @ofsl.authorization_route managed_r1
   */
  abstract open(databaseId: string, options: OpenOptions | null): DatabaseSessionRef;

  /** @ofsl.resource_result dependent session
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_database_repository_get
   * @ofsl.public_method getRepository
   * @ofsl.generated_core_anchor ofsl::database::getRepository
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.thread_safe false
   * @ofsl.requires database.open
   * @ofsl.authorization_route managed_r1
   */
  abstract getRepository(session: DatabaseSessionRef, entityId: string): EntityRepositoryRef;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_session
   * @ofsl.public_verb begin
   * @ofsl.c_symbol ofsn_database_session_begin
   * @ofsl.public_method begin
   * @ofsl.generated_core_anchor ofsl::database::begin
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.thread_safe false
   * @ofsl.requires database.transaction
   * @ofsl.authorization_route managed_r1
   */
  abstract begin(session: DatabaseSessionRef): void;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_session
   * @ofsl.public_verb commit
   * @ofsl.c_symbol ofsn_database_session_commit
   * @ofsl.public_method commit
   * @ofsl.generated_core_anchor ofsl::database::commit
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.thread_safe false
   * @ofsl.requires database.transaction
   * @ofsl.authorization_route managed_r1
   */
  abstract commit(session: DatabaseSessionRef): void;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_session
   * @ofsl.public_verb rollback
   * @ofsl.c_symbol ofsn_database_session_rollback
   * @ofsl.public_method rollback
   * @ofsl.generated_core_anchor ofsl::database::rollback
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.thread_safe false
   * @ofsl.requires database.transaction
   * @ofsl.authorization_route managed_r1
   */
  abstract rollback(session: DatabaseSessionRef): void;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_session
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_database_session_query
   * @ofsl.public_method query
   * @ofsl.generated_core_anchor ofsl::database::query
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.query
   * @ofsl.authorization_route managed_r1
   */
  abstract query(
    session: DatabaseSessionRef,
    statementId: string,
    parameters: QueryParameters,
  ): QueryResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_session
   * @ofsl.public_verb dispose
   * @ofsl.c_symbol ofsn_database_session_dispose
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::database::entityManagerDispose
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract entityManagerDispose(session: DatabaseSessionRef): void;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb find
   * @ofsl.c_symbol ofsn_database_repository_find
   * @ofsl.public_method find
   * @ofsl.generated_core_anchor ofsl::database::find
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.query
   * @ofsl.authorization_route managed_r1
   */
  abstract find(repository: EntityRepositoryRef, id: EntityId): EntityRow | null;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb find_by
   * @ofsl.c_symbol ofsn_database_repository_find_by
   * @ofsl.public_method findBy
   * @ofsl.generated_core_anchor ofsl::database::findBy
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.query
   * @ofsl.authorization_route managed_r1
   */
  abstract findBy(
    repository: EntityRepositoryRef,
    filter: EntityFilter,
    options: FindOptions | null,
  ): EntityRowList;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb find_one_by
   * @ofsl.c_symbol ofsn_database_repository_find_one_by
   * @ofsl.public_method findOneBy
   * @ofsl.generated_core_anchor ofsl::database::findOneBy
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.query
   * @ofsl.authorization_route managed_r1
   */
  abstract findOneBy(
    repository: EntityRepositoryRef,
    filter: EntityFilter,
    options: FindOptions | null,
  ): EntityRow | null;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb count
   * @ofsl.c_symbol ofsn_database_repository_count
   * @ofsl.public_method count
   * @ofsl.generated_core_anchor ofsl::database::count
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.query
   * @ofsl.authorization_route managed_r1
   */
  abstract count(
    repository: EntityRepositoryRef,
    filter: EntityFilter,
  ): EntityCountResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb insert
   * @ofsl.c_symbol ofsn_database_repository_insert
   * @ofsl.public_method insert
   * @ofsl.generated_core_anchor ofsl::database::insert
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.execute
   * @ofsl.authorization_route managed_r1
   */
  abstract insert(repository: EntityRepositoryRef, record: EntityRecord): EntityMutationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb update
   * @ofsl.c_symbol ofsn_database_repository_update
   * @ofsl.public_method update
   * @ofsl.generated_core_anchor ofsl::database::update
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.execute
   * @ofsl.authorization_route managed_r1
   */
  abstract update(
    repository: EntityRepositoryRef,
    id: EntityId,
    patch: EntityPatch,
  ): EntityMutationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb update_by
   * @ofsl.c_symbol ofsn_database_repository_update_by
   * @ofsl.public_method updateBy
   * @ofsl.generated_core_anchor ofsl::database::updateBy
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.execute
   * @ofsl.authorization_route managed_r1
   */
  abstract updateBy(
    repository: EntityRepositoryRef,
    filter: EntityFilter,
    patch: EntityPatch,
  ): EntityMutationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_database_repository_remove
   * @ofsl.public_method remove
   * @ofsl.generated_core_anchor ofsl::database::remove
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.execute
   * @ofsl.authorization_route managed_r1
   */
  abstract remove(
    repository: EntityRepositoryRef,
    id: EntityId,
  ): EntityMutationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb remove_by
   * @ofsl.c_symbol ofsn_database_repository_remove_by
   * @ofsl.public_method removeBy
   * @ofsl.generated_core_anchor ofsl::database::removeBy
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.execute
   * @ofsl.authorization_route managed_r1
   */
  abstract removeBy(
    repository: EntityRepositoryRef,
    filter: EntityFilter,
  ): EntityMutationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb dispose
   * @ofsl.c_symbol ofsn_database_repository_dispose
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::database::entityRepositoryDispose
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract entityRepositoryDispose(repository: EntityRepositoryRef): void;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_table
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_database_table_create
   * @ofsl.public_method createTable
   * @ofsl.generated_core_anchor ofsl::database::createTable
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.schema
   * @ofsl.authorization_route managed_r1
   */
  abstract createTable(session: DatabaseSessionRef, table: SchemaTableDef): SchemaMigrationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_table
   * @ofsl.public_verb update
   * @ofsl.c_symbol ofsn_database_table_update
   * @ofsl.public_method alterTable
   * @ofsl.generated_core_anchor ofsl::database::alterTable
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.schema
   * @ofsl.authorization_route managed_r1
   */
  abstract alterTable(session: DatabaseSessionRef, spec: SchemaAlterSpec): SchemaMigrationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_table
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_database_table_remove
   * @ofsl.public_method dropTable
   * @ofsl.generated_core_anchor ofsl::database::dropTable
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.thread_safe false
   * @ofsl.requires database.schema
   * @ofsl.authorization_route managed_r1
   */
  abstract dropTable(session: DatabaseSessionRef, tableName: string, ifExists: boolean): SchemaMigrationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_index
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_database_index_create
   * @ofsl.public_method createIndex
   * @ofsl.generated_core_anchor ofsl::database::createIndex
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 65536
   * @ofsl.thread_safe false
   * @ofsl.requires database.schema
   * @ofsl.authorization_route managed_r1
   */
  abstract createIndex(
    session: DatabaseSessionRef,
    tableName: string,
    index: SchemaIndexDef,
    ifNotExists: boolean,
  ): SchemaMigrationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_index
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_database_index_remove
   * @ofsl.public_method dropIndex
   * @ofsl.generated_core_anchor ofsl::database::dropIndex
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.thread_safe false
   * @ofsl.requires database.schema
   * @ofsl.authorization_route managed_r1
   */
  abstract dropIndex(
    session: DatabaseSessionRef,
    tableName: string,
    indexName: string,
    ifExists: boolean,
  ): SchemaMigrationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_table
   * @ofsl.public_verb list_tables
   * @ofsl.c_symbol ofsn_database_table_list_tables
   * @ofsl.public_method listTables
   * @ofsl.generated_core_anchor ofsl::database::listTables
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.thread_safe false
   * @ofsl.requires database.schema
   * @ofsl.authorization_route managed_r1
   */
  abstract listTables(session: DatabaseSessionRef): SchemaTableListResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_table
   * @ofsl.public_verb describe_table
   * @ofsl.c_symbol ofsn_database_table_describe_table
   * @ofsl.public_method describeTable
   * @ofsl.generated_core_anchor ofsl::database::describeTable
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.thread_safe false
   * @ofsl.requires database.schema
   * @ofsl.authorization_route managed_r1
   */
  abstract describeTable(session: DatabaseSessionRef, tableName: string): SchemaTableInfo | null;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb aggregate
   * @ofsl.c_symbol ofsn_database_repository_aggregate
   * @ofsl.public_method aggregate
   * @ofsl.generated_core_anchor ofsl::database::aggregate
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.query
   * @ofsl.authorization_route managed_r1
   */
  abstract aggregate(repository: EntityRepositoryRef, request: AggregateRequest): AggregateResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_record
   * @ofsl.public_verb save
   * @ofsl.c_symbol ofsn_database_record_save
   * @ofsl.public_method upsert
   * @ofsl.generated_core_anchor ofsl::database::upsert
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.execute
   * @ofsl.authorization_route managed_r1
   */
  abstract upsert(repository: EntityRepositoryRef, request: UpsertRequest): EntityMutationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb insert_many
   * @ofsl.c_symbol ofsn_database_repository_insert_many
   * @ofsl.public_method insertMany
   * @ofsl.generated_core_anchor ofsl::database::insertMany
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.execute
   * @ofsl.authorization_route managed_r1
   */
  abstract insertMany(repository: EntityRepositoryRef, records: EntityRecord[]): BatchMutationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb update_many_by_id
   * @ofsl.c_symbol ofsn_database_repository_update_many_by_id
   * @ofsl.public_method updateManyById
   * @ofsl.generated_core_anchor ofsl::database::updateManyById
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.execute
   * @ofsl.authorization_route managed_r1
   */
  abstract updateManyById(
    repository: EntityRepositoryRef,
    items: EntityUpdateItem[],
  ): BatchMutationResult;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Repository
   * @ofsl.public_subject database_repository
   * @ofsl.public_verb remove_many_by_id
   * @ofsl.c_symbol ofsn_database_repository_remove_many_by_id
   * @ofsl.public_method removeManyById
   * @ofsl.generated_core_anchor ofsl::database::removeManyById
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.execute
   * @ofsl.authorization_route managed_r1
   */
  abstract removeManyById(repository: EntityRepositoryRef, ids: EntityId[]): BatchMutationResult;

  /** @ofsl.resource_result dependent session
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_cursor
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_database_cursor_open
   * @ofsl.public_method openCursor
   * @ofsl.generated_core_anchor ofsl::database::openCursor
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.query
   * @ofsl.authorization_route managed_r1
   */
  abstract openCursor(
    session: DatabaseSessionRef,
    entityId: string,
    filter: EntityFilter,
    options: FindOptions | null,
    pageSize: uint32,
  ): CursorHandle;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Cursor
   * @ofsl.public_subject database_cursor
   * @ofsl.public_verb fetch_page
   * @ofsl.c_symbol ofsn_database_cursor_fetch_page
   * @ofsl.public_method fetchPage
   * @ofsl.generated_core_anchor ofsl::database::fetchPage
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.thread_safe false
   * @ofsl.requires database.query
   * @ofsl.authorization_route managed_r1
   */
  abstract fetchPage(cursor: CursorHandle, pageSize: uint32): CursorPage;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Cursor
   * @ofsl.public_subject database_cursor
   * @ofsl.public_verb dispose
   * @ofsl.c_symbol ofsn_database_cursor_dispose
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::database::cursorDispose
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract cursorDispose(cursor: CursorHandle): void;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_savepoint
   * @ofsl.public_verb apply
   * @ofsl.c_symbol ofsn_database_savepoint_apply
   * @ofsl.public_method savepoint
   * @ofsl.generated_core_anchor ofsl::database::savepoint
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.thread_safe false
   * @ofsl.requires database.transaction
   * @ofsl.authorization_route managed_r1
   */
  abstract savepoint(session: DatabaseSessionRef, name: string, action: SavepointAction): void;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner database.Session
   * @ofsl.public_subject database_session
   * @ofsl.public_verb execute_batch
   * @ofsl.c_symbol ofsn_database_session_execute_batch
   * @ofsl.public_method executeBatch
   * @ofsl.generated_core_anchor ofsl::database::executeBatch
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 1048576
   * @ofsl.thread_safe false
   * @ofsl.requires database.sql_batch
   * @ofsl.authorization_route managed_r1
   */
  abstract executeBatch(session: DatabaseSessionRef, items: BatchOperationItem[]): BatchOperationResult;

  /** @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner database.DatabaseOwner
   * @ofsl.public_subject database_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_database_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::database::ownerCleanup
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;
}
