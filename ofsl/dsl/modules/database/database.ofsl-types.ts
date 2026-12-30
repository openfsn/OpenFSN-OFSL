// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// Database 契约非资源值类型与枚举定义（由 database.ofsl.ts 按单一书写面拆出以控制单文件体积）。

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.ValueTag
 */
export const enum ValueTag {
  NULL = 1,
  BOOL = 2,
  INT64 = 3,
  UINT64 = 4,
  FLOAT64 = 5,
  TEXT = 6,
  BYTES = 7,
  DECIMAL_TEXT = 8,
  DATE = 9,
  UTC_DATETIME = 10,
}

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.OperationOutcome
 */
export const enum OperationOutcome {
  COMPLETED = 1,
  UNKNOWN = 2,
}

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.CommitState
 */
export const enum CommitState {
  UNCOMMITTED = 1,
  COMMITTED = 2,
  UNKNOWN = 3,
}

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.PoolProfile
 */
export const enum PoolProfile {
  DEFAULT = 1,
  LOW_LATENCY = 2,
  HIGH_CONCURRENCY = 3,
  READ_HEAVY = 4,
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.OpenOptions
 * @ofsl.reject_unknown_fields true
 */
export interface OpenOptions {
  timeoutMs: uint32 | null;
  poolProfile: PoolProfile | null;
  readOnlyPoolSize: uint32 | null;
  writePoolSize: uint32 | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.DatabaseValue
 * @ofsl.reject_unknown_fields true
 */
export interface DatabaseValue {
  tag: ValueTag;
  boolValue: boolean | null;
  int64Value: int64 | null;
  uint64Value: uint64 | null;
  float64Value: float64 | null;
  textValue: string | null;
  bytesValue: bytes | null;
  decimalValue: string | null;
  dateValue: string | null;
  utcDateTimeValue: string | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.EntityRecord
 */
export type EntityRecord = Record<string, DatabaseValue>;

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.EntityPatch
 */
export type EntityPatch = Record<string, DatabaseValue>;

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.EntityId
 * @ofsl.reject_unknown_fields true
 */
export interface EntityId {
  key: Record<string, DatabaseValue>;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.EntityRow
 * @ofsl.reject_unknown_fields true
 */
export interface EntityRow {
  fields: Record<string, DatabaseValue>;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.EntityMutationResult
 * @ofsl.reject_unknown_fields true
 */
export interface EntityMutationResult {
  outcome: OperationOutcome;
  commitState: CommitState;
  affectedRows: uint64 | null;
  id: EntityId | null;
}

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.FilterOp
 */
export const enum FilterOp {
  EQ = 1,
  NE = 2,
  LT = 3,
  LTE = 4,
  GT = 5,
  GTE = 6,
  IN = 7,
  LIKE = 8,
  IS_NULL = 9,
  IS_NOT_NULL = 10,
}

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SortDirection
 */
export const enum SortDirection {
  ASC = 1,
  DESC = 2,
}

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.FilterLogicOp
 */
export const enum FilterLogicOp {
  AND = 1,
  OR = 2,
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.FilterCondition
 * @ofsl.reject_unknown_fields true
 */
export interface FilterCondition {
  field: string;
  op: FilterOp;
  value: DatabaseValue | null;
  values: DatabaseValue[] | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.FilterSubGroup
 * @ofsl.reject_unknown_fields true
 */
export interface FilterSubGroup {
  logic: FilterLogicOp;
  negate: boolean;
  conditions: FilterCondition[];
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.FilterGroup
 * @ofsl.reject_unknown_fields true
 */
export interface FilterGroup {
  logic: FilterLogicOp;
  negate: boolean;
  conditions: FilterCondition[];
  groups: FilterSubGroup[] | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.EntityFilter
 * @ofsl.reject_unknown_fields true
 */
export interface EntityFilter {
  conditions: FilterCondition[];
  logic: FilterLogicOp | null;
  negate: boolean | null;
  groups: FilterGroup[] | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.OrderByClause
 * @ofsl.reject_unknown_fields true
 */
export interface OrderByClause {
  field: string;
  direction: SortDirection;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.FindOptions
 * @ofsl.reject_unknown_fields true
 */
export interface FindOptions {
  orderBy: OrderByClause[] | null;
  limit: uint32 | null;
  offset: uint64 | null;
  projection: string[] | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.EntityRowList
 * @ofsl.reject_unknown_fields true
 */
export interface EntityRowList {
  rows: EntityRow[];
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.EntityCountResult
 * @ofsl.reject_unknown_fields true
 */
export interface EntityCountResult {
  count: uint64;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.QueryParameters
 */
export type QueryParameters = Record<string, DatabaseValue>;

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.QueryResult
 * @ofsl.reject_unknown_fields true
 */
export interface QueryResult {
  rows: EntityRow[];
}

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaColumnType
 */
export const enum SchemaColumnType {
  INT64 = 1,
  UINT64 = 2,
  FLOAT64 = 3,
  BOOL = 4,
  TEXT = 5,
  VARCHAR = 6,
  BYTES = 7,
  DECIMAL = 8,
  DATE = 9,
  UTC_DATETIME = 10,
}

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaCheckOp
 */
export const enum SchemaCheckOp {
  EQ = 1,
  NE = 2,
  LT = 3,
  LTE = 4,
  GT = 5,
  GTE = 6,
  IN = 7,
  IS_NULL = 8,
  IS_NOT_NULL = 9,
  AND = 10,
  OR = 11,
  NOT = 12,
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaCheckAtom
 * @ofsl.reject_unknown_fields true
 */
export interface SchemaCheckAtom {
  field: string;
  op: SchemaCheckOp;
  negate: boolean;
  value: DatabaseValue | null;
  values: DatabaseValue[] | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaCheckTerm
 * @ofsl.reject_unknown_fields true
 */
export interface SchemaCheckTerm {
  op: SchemaCheckOp;
  negate: boolean;
  atoms: SchemaCheckAtom[];
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaCheckExpr
 * @ofsl.reject_unknown_fields true
 */
export interface SchemaCheckExpr {
  name: string | null;
  op: SchemaCheckOp;
  negate: boolean;
  field: string | null;
  value: DatabaseValue | null;
  values: DatabaseValue[] | null;
  atoms: SchemaCheckAtom[] | null;
  terms: SchemaCheckTerm[] | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaColumnDef
 * @ofsl.reject_unknown_fields true
 */
export interface SchemaColumnDef {
  name: string;
  type: SchemaColumnType;
  maxLength: uint32 | null;
  nullable: boolean;
  primaryKey: boolean;
  unique: boolean;
  autoIncrement: boolean;
  defaultValue: DatabaseValue | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaIndexDef
 * @ofsl.reject_unknown_fields true
 */
export interface SchemaIndexDef {
  name: string;
  columns: string[];
  unique: boolean;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaTableDef
 * @ofsl.reject_unknown_fields true
 */
export interface SchemaTableDef {
  name: string;
  ifNotExists: boolean;
  columns: SchemaColumnDef[];
  indexes: SchemaIndexDef[];
  checks: SchemaCheckExpr[];
}

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaAlterOp
 */
export const enum SchemaAlterOp {
  ADD_COLUMN = 1,
  DROP_COLUMN = 2,
  RENAME_COLUMN = 3,
  ADD_INDEX = 4,
  DROP_INDEX = 5,
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaAlterSpec
 * @ofsl.reject_unknown_fields true
 */
export interface SchemaAlterSpec {
  tableName: string;
  op: SchemaAlterOp;
  column: SchemaColumnDef | null;
  columnName: string | null;
  newColumnName: string | null;
  index: SchemaIndexDef | null;
  indexName: string | null;
  ifExists: boolean | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaTableInfo
 * @ofsl.reject_unknown_fields true
 */
export interface SchemaTableInfo {
  name: string;
  columns: SchemaColumnDef[];
  indexes: SchemaIndexDef[];
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaTableListResult
 * @ofsl.reject_unknown_fields true
 */
export interface SchemaTableListResult {
  tables: string[];
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SchemaMigrationResult
 * @ofsl.reject_unknown_fields true
 */
export interface SchemaMigrationResult {
  outcome: OperationOutcome;
  applied: boolean;
  targetName: string;
}

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.AggregateOp
 */
export const enum AggregateOp {
  COUNT = 1,
  SUM = 2,
  MIN = 3,
  MAX = 4,
  AVG = 5,
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.AggregateMetric
 * @ofsl.reject_unknown_fields true
 */
export interface AggregateMetric {
  alias: string;
  op: AggregateOp;
  field: string | null;
  distinct: boolean | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.AggregateRequest
 * @ofsl.reject_unknown_fields true
 */
export interface AggregateRequest {
  filter: EntityFilter | null;
  groupBy: string[] | null;
  metrics: AggregateMetric[];
  having: EntityFilter | null;
  orderBy: OrderByClause[] | null;
  limit: uint32 | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.AggregateResult
 * @ofsl.reject_unknown_fields true
 */
export interface AggregateResult {
  rows: EntityRow[];
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.UpsertRequest
 * @ofsl.reject_unknown_fields true
 */
export interface UpsertRequest {
  record: EntityRecord;
  conflictColumns: string[];
  updateColumns: string[] | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.EntityUpdateItem
 * @ofsl.reject_unknown_fields true
 */
export interface EntityUpdateItem {
  id: EntityId;
  patch: EntityPatch;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.BatchMutationResult
 * @ofsl.reject_unknown_fields true
 */
export interface BatchMutationResult {
  outcome: OperationOutcome;
  commitState: CommitState;
  affectedRows: uint64;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.CursorPage
 * @ofsl.reject_unknown_fields true
 */
export interface CursorPage {
  rows: EntityRow[];
  hasMore: boolean;
}

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.SavepointAction
 */
export const enum SavepointAction {
  BEGIN = 1,
  COMMIT = 2,
  ROLLBACK = 3,
}

/** @ofsl.action add
 * @ofsl.kind enum
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.BatchOperationKind
 */
export const enum BatchOperationKind {
  INSERT = 1,
  UPDATE = 2,
  REMOVE = 3,
  UPSERT = 4,
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.BatchOperationItem
 * @ofsl.reject_unknown_fields true
 */
export interface BatchOperationItem {
  kind: BatchOperationKind;
  entityId: string;
  record: Record<string, DatabaseValue> | null;
  entityIdValue: EntityId | null;
  patch: Record<string, DatabaseValue> | null;
  filter: EntityFilter | null;
  conflictFields: string[] | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.BatchOperationItemResult
 * @ofsl.reject_unknown_fields true
 */
export interface BatchOperationItemResult {
  index: uint32;
  affectedRows: uint64;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner database.BatchOperationResult
 * @ofsl.reject_unknown_fields true
 */
export interface BatchOperationResult {
  outcome: OperationOutcome;
  commitState: CommitState;
  totalAffectedRows: uint64;
  results: BatchOperationItemResult[];
}
