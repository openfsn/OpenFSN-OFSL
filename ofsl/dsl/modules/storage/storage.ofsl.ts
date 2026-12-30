// @aiep ofsl-cross-module-plan-0006-canonical-context-c-abi-cutover#feature/production-v2-migration
/**
 * @ofsl.file.module ofsl.storage
 * @ofsl.file.idlModule storage
 * @ofsl.file.generated_core_anchor_namespace ofsl::storage
 * @ofsl.file.version 2.0.0
 * @ofsl.permission_definition {"id":"storage.init","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"storage.secure_clear","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"storage.secure_get","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"storage.secure_remove","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"storage.secure_set","kind":"assignable_action"}
 * @ofsl.error NOT_FOUND 1
 * @ofsl.error NOT_INITIALIZED 2
 * @ofsl.error CORRUPT_BLOB 3
 */

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=create destroy=dispose ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner storage.Storage
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface StorageRef {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅支持内存或受限本地存储快照，不提供原生系统级密钥库持久化" android=supported ios=supported
 */
export default abstract class Storage {
  /** @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner storage.Storage
   * @ofsl.public_subject storage
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_storage_create
   * @ofsl.public_method create
   * @ofsl.thread_safe false
   * @ofsl.requires storage.init
   * @ofsl.authorization_route legacy_literal
   */
  abstract create(payload: bytes): StorageRef;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner storage.Storage
   * @ofsl.public_subject storage
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_storage_set
   * @ofsl.public_method set
   * @ofsl.thread_safe false
   * @ofsl.requires storage.secure_set
   * @ofsl.authorization_route legacy_literal
   */
  abstract set(store: StorageRef, key: bytes, value: bytes): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner storage.Storage
   * @ofsl.public_subject storage
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_storage_get
   * @ofsl.public_method get
   * @ofsl.thread_safe false
   * @ofsl.throws NOT_FOUND,CORRUPT_BLOB
   * @ofsl.requires storage.secure_get
   * @ofsl.authorization_route legacy_literal
   */
  abstract get(store: StorageRef, key: bytes): bytes;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner storage.Storage
   * @ofsl.public_subject storage
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_storage_remove
   * @ofsl.public_method remove
   * @ofsl.thread_safe false
   * @ofsl.throws NOT_FOUND
   * @ofsl.requires storage.secure_remove
   * @ofsl.authorization_route legacy_literal
   */
  abstract remove(store: StorageRef, key: bytes): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner storage.Storage
   * @ofsl.public_subject storage
   * @ofsl.public_verb clear
   * @ofsl.c_symbol ofsn_storage_clear
   * @ofsl.public_method clear
   * @ofsl.thread_safe false
   * @ofsl.requires storage.secure_clear
   * @ofsl.authorization_route legacy_literal
   */
  abstract clear(store: StorageRef): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner storage.Storage
   * @ofsl.public_subject storage
   * @ofsl.public_verb save
   * @ofsl.c_symbol ofsn_storage_save
   * @ofsl.public_method exportSnapshot
   * @ofsl.thread_safe false
   * @ofsl.throws NOT_INITIALIZED,CORRUPT_BLOB
   * @ofsl.requires storage.secure_get
   * @ofsl.authorization_route legacy_literal
   */
  abstract exportSnapshot(store: StorageRef): bytes;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner storage.Storage
   * @ofsl.public_subject storage
   * @ofsl.public_verb load
   * @ofsl.c_symbol ofsn_storage_load
   * @ofsl.public_method importSnapshot
   * @ofsl.thread_safe false
   * @ofsl.throws NOT_INITIALIZED,CORRUPT_BLOB
   * @ofsl.requires storage.secure_set
   * @ofsl.authorization_route legacy_literal
   */
  abstract importSnapshot(store: StorageRef, snapshot: bytes): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner storage.Storage
   * @ofsl.public_subject storage
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_storage_destroy
   * @ofsl.public_method dispose
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract dispose(store: StorageRef): void;

  /**
   * 清理本实例持有的全部 StorageRef 安全存储实例并擦除内存密钥（实例 teardown 内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner storage.Storage
   * @ofsl.public_subject storage_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_storage_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::storage::ownerCleanup
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;
}
