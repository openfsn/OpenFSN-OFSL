// @aiep ofsl-id-snowflake-module-intake-validation-plan#feature/id-contract
/**
 * @ofsl.file.module ofsl.id_snowflake
 * @ofsl.file.idlModule id_snowflake
 * @ofsl.file.generated_core_anchor_namespace ofsl::id_snowflake
 * @ofsl.file.version 2.0.0
 */

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner id.snowflake.Snowflake64State
 */
export interface Snowflake64State {
  schemaVersion: uint32;
  epochMs: uint64;
  datacenterId: uint8;
  workerId: uint8;
  initialized: boolean;
  lastTimestampMs: uint64;
  lastSequence: uint16;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner id.snowflake.Snowflake64Parts
 */
export interface Snowflake64Parts {
  timestampMs: uint64;
  datacenterId: uint8;
  workerId: uint8;
  sequence: uint16;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner id.uuid.UUIDParts
 */
export interface UUIDParts {
  canonical: string;
  version: uint8;
  variant: uint8;
  timestampMs: uint64 | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner id.snowflake.Snowflake128State
 */
export interface Snowflake128State {
  schemaVersion: uint32;
  epochMs: uint64;
  nodeId: uint32;
  initialized: boolean;
  lastTimestampMs: uint64;
  lastSequence: uint32;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner id.snowflake.Snowflake128Parts
 */
export interface Snowflake128Parts {
  timestampMs: uint64;
  nodeId: uint32;
  sequence: uint32;
  randomBits: uint32;
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=open destroy=close ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner id.snowflake.IDSnowflake
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Snowflake64Handle {}

/**
 * 128 位扩展雪花 ID 生成器资源句柄（48-bit 时间差 + 24-bit 节点 + 24-bit 序列 + 32-bit CSPRNG 随机数）。
 *
 * @ofsl.kind resource
 * @ofsl.lifecycle create=open128 destroy=close128 ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner id.snowflake.Snowflake128
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Snowflake128Handle {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class IdSnowflake {
  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.snowflake.IDSnowflake
   * @ofsl.public_subject snowflake
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_snowflake_create
   * @ofsl.public_method create
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract open(epochMs: uint64, datacenterId: uint8, workerId: uint8, state: Snowflake64State | null): Snowflake64Handle;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.snowflake.IDSnowflake
   * @ofsl.public_subject snowflake
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_snowflake_read
   * @ofsl.public_method next
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract next(handle: Snowflake64Handle, timestampMs: uint64): uint64;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.snowflake.IDSnowflake
   * @ofsl.public_subject snowflake
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_snowflake_parse
   * @ofsl.public_method parse
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract parse(id: uint64, epochMs: uint64): Snowflake64Parts;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.snowflake.IDSnowflake
   * @ofsl.public_subject snowflake
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_snowflake_get
   * @ofsl.public_method exportState
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract exportState(handle: Snowflake64Handle): Snowflake64State;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.snowflake.IDSnowflake
   * @ofsl.public_subject null
   * @ofsl.public_verb null
   * @ofsl.c_symbol ofsn_snowflake_destroy
   * @ofsl.public_method dispose
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract close(handle: Snowflake64Handle): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.uuid.UUID
   * @ofsl.public_subject uuid_v4
   * @ofsl.public_verb generate
   * @ofsl.c_symbol ofsn_uuid_v4_generate
   * @ofsl.public_method generateV4
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract uuidV4(): string;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.uuid.UUID
   * @ofsl.public_subject uuid_v7
   * @ofsl.public_verb generate
   * @ofsl.c_symbol ofsn_uuid_v7_generate
   * @ofsl.public_method generateV7
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract uuidV7(timestampMs: uint64): string;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.uuid.UUID
   * @ofsl.public_subject uuid
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_uuid_parse
   * @ofsl.public_method parse
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract uuidParse(text: string): UUIDParts;

  /**
   * 清理本实例持有的全部 Snowflake64Handle 与 Snowflake128Handle 资源（实例 teardown 内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner id.snowflake.IDSnowflake
   * @ofsl.public_subject id_snowflake_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_id_snowflake_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::id_snowflake::ownerCleanup
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;

  /**
   * 创建 128 位扩展雪花 ID 生成器句柄（可选恢复既有状态）。
   *
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.snowflake.Snowflake128
   * @ofsl.public_subject id128
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_snowflake_id128_create
   * @ofsl.public_method create
   * @ofsl.generated_core_anchor ofsl::id_snowflake::open128
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract open128(epochMs: uint64, nodeId: uint32, state: Snowflake128State | null): Snowflake128Handle;

  /**
   * 生成规范 32 位小写十六进制 128-bit 雪花 ID（48-bit 时间差 | 24-bit 节点 | 24-bit 单调序列 | 32-bit CSPRNG 随机位）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.snowflake.Snowflake128
   * @ofsl.public_subject id128
   * @ofsl.public_verb next
   * @ofsl.c_symbol ofsn_snowflake_id128_next
   * @ofsl.public_method next
   * @ofsl.generated_core_anchor ofsl::id_snowflake::next128
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract next128(handle: Snowflake128Handle, timestampMs: uint64): string;

  /**
   * 严格校验并无损解包 32 字符十六进制 128-bit 雪花 ID。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.snowflake.Snowflake128
   * @ofsl.public_subject snowflake_id128
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_snowflake_id128_parse
   * @ofsl.public_method parse
   * @ofsl.generated_core_anchor ofsl::id_snowflake::parse128
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract parse128(idHex: string, epochMs: uint64): Snowflake128Parts;

  /**
   * 导出 128-bit 雪花 ID 生成器当前可持久化状态快照。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.snowflake.Snowflake128
   * @ofsl.public_subject id128
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_snowflake_id128_get
   * @ofsl.public_method exportState
   * @ofsl.generated_core_anchor ofsl::id_snowflake::exportState128
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract exportState128(handle: Snowflake128Handle): Snowflake128State;

  /**
   * 销毁 128-bit 雪花 ID 生成器句柄并回收资源。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner id.snowflake.Snowflake128
   * @ofsl.public_subject null
   * @ofsl.public_verb null
   * @ofsl.c_symbol ofsn_snowflake_id128_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::id_snowflake::close128
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract close128(handle: Snowflake128Handle): void;
}
