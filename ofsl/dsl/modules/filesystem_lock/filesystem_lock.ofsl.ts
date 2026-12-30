// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
/**
 * Filesystem 文件锁句柄契约：建议性共享/独占锁获取、锁态 fstat/fsync/ftruncate 与解锁释放。
 * @ofsl.file.module ofsl.filesystem_lock
 * @ofsl.file.idlModule filesystem_lock
 * @ofsl.file.generated_core_anchor_namespace ofsl::filesystem_lock
 * @ofsl.file.version 2.0.0
 * @ofsl.permission_definition {"id":"filesystem.grant_valid","kind":"verification_condition","proofKind":"runtime.filesystem.grant_current.v1"}
 * @ofsl.permission_definition {"id":"filesystem.lock","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.metadata","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.write","kind":"assignable_action"}
 * @ofsl.error NOT_FOUND 1
 * @ofsl.error ACCESS_DENIED 3
 * @ofsl.error LOCK_CONFLICT 5
 * @ofsl.error IS_DIRECTORY 6
 * @ofsl.error IO_FAILED 8
 * @ofsl.error INVALID_SIZE 9
 */
/**
 * 扩展文件/目录元信息（含设备号、inode、硬链接数、属主/权限位与毫秒时间戳）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_lock.ExtendedMetadata
 * @ofsl.reject_unknown_fields true
 */
export interface ExtendedMetadata {
  dev: uint64;
  ino: uint64;
  nlink: uint64;
  uid: uint32;
  gid: uint32;
  mode: uint32;
  size: uint64;
  isDirectory: boolean;
  isSymlink: boolean;
  atimeMs: int64;
  mtimeMs: int64;
  ctimeMs: int64;
  birthtimeMs: int64;
}

/**
 * 建议性文件锁句柄打开请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_lock.lock.LockOpenRequest
 */
export interface LockOpenRequest {
  uri: string;
  writable: boolean;
  exclusive: boolean;
  nonBlocking: boolean;
}

/**
 * 可显式刷盘、截断、查询扩展元信息与加/解锁的受控文件锁句柄。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=openLockHandle destroy=unlockAndClose ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner filesystem_lock.LockHandle
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface LockHandleRef {}

/**
 * Filesystem 文件锁句柄服务契约。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器 OPFS 沙箱不支持跨进程建议性文件锁句柄" android=supported ios=supported
 */
export default abstract class FilesystemLock {
  /**
   * 宿主 Runtime 退出时统一清理残留文件锁句柄。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner filesystem_lock.LockHandle
   * @ofsl.public_subject filesystem_lock_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_filesystem_lock_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;

  /**
   * 打开受管文件句柄并立即获取建议性共享/独占文件锁。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_lock.LockHandle
   * @ofsl.public_subject lock_handle
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_lock_handle_open
   * @ofsl.public_method openLockHandle
   * @ofsl.resource_result independent
   * @ofsl.thread_safe false
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.lock
   * @ofsl.owned_request request
   * @ofsl.throws NOT_FOUND,ACCESS_DENIED,LOCK_CONFLICT,IS_DIRECTORY,IO_FAILED
   */
  abstract openLockHandle(owner: bytes, request: LockOpenRequest): LockHandleRef;

  /**
   * 基于已打开锁句柄查询扩展元信息。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_lock.LockHandle
   * @ofsl.public_subject lock_handle
   * @ofsl.public_verb stat
   * @ofsl.c_symbol ofsn_lock_handle_stat
   * @ofsl.public_method fstat
   * @ofsl.thread_safe false
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.metadata
   * @ofsl.throws ACCESS_DENIED,IO_FAILED
   */
  abstract handleFstat(owner: bytes, handle: LockHandleRef): ExtendedMetadata;

  /**
   * 基于已打开锁句柄执行强制刷盘。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_lock.LockHandle
   * @ofsl.public_subject lock_handle
   * @ofsl.public_verb flush
   * @ofsl.c_symbol ofsn_lock_handle_flush
   * @ofsl.public_method fsync
   * @ofsl.thread_safe false
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.write
   * @ofsl.throws ACCESS_DENIED,IO_FAILED
   */
  abstract handleFsync(owner: bytes, handle: LockHandleRef): void;

  /**
   * 基于已打开锁句柄执行文件长度截断或扩展。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_lock.LockHandle
   * @ofsl.public_subject lock_handle
   * @ofsl.public_verb resize
   * @ofsl.c_symbol ofsn_lock_handle_resize
   * @ofsl.public_method ftruncate
   * @ofsl.thread_safe false
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.write
   * @ofsl.throws ACCESS_DENIED,INVALID_SIZE,IO_FAILED
   */
  abstract handleFtruncate(owner: bytes, handle: LockHandleRef, length: uint64): void;

  /**
   * 解锁并关闭受管文件锁句柄。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_lock.LockHandle
   * @ofsl.public_subject lock_handle
   * @ofsl.public_verb unlock
   * @ofsl.c_symbol ofsn_lock_handle_unlock
   * @ofsl.public_method unlockAndClose
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws IO_FAILED
   */
  abstract unlockAndClose(handle: LockHandleRef): void;
}
