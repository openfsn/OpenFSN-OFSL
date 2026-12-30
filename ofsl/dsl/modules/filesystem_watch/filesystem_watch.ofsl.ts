// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
/**
 * Filesystem 目录事件监听契约：受管目录监听开启、轮询、异步等待与句柄关闭清理。
 * @ofsl.file.module ofsl.filesystem_watch
 * @ofsl.file.idlModule filesystem_watch
 * @ofsl.file.generated_core_anchor_namespace ofsl::filesystem_watch
 * @ofsl.file.version 2.0.0
 * @ofsl.permission_definition {"id":"filesystem.grant_valid","kind":"verification_condition","proofKind":"runtime.filesystem.grant_current.v1"}
 * @ofsl.permission_definition {"id":"filesystem.watch","kind":"assignable_action"}
 * @ofsl.error NOT_FOUND 1
 * @ofsl.error OPEN_NOT_FOUND 33
 * @ofsl.error OPEN_ACCESS_DENIED 36
 * @ofsl.error OPEN_INVALID_ARGUMENT 39
 * @ofsl.error OPEN_TOO_MANY_OPEN_FILES 42
 * @ofsl.error OPEN_IO 46
 * @ofsl.error OPEN_UNSUPPORTED 48
 * @ofsl.error OPEN_UNCLASSIFIED 53
 * @ofsl.error READ_ACCESS_DENIED 68
 * @ofsl.error READ_BAD_DESCRIPTOR 70
 * @ofsl.error READ_IO 78
 * @ofsl.error READ_UNSUPPORTED 80
 * @ofsl.error READ_INTERRUPTED 84
 * @ofsl.error READ_UNCLASSIFIED 85
 * @ofsl.error CLOSE_BAD_DESCRIPTOR 134
 * @ofsl.error CLOSE_IO 142
 * @ofsl.error CLOSE_INTERRUPTED 148
 * @ofsl.error CLOSE_UNCLASSIFIED 149
 */

/**
 * 目录监听开启请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_watch.watch.WatchOpenRequest
 */
export interface WatchOpenRequest {
  uri: string;
  recursive: boolean;
}

/**
 * 单条目录变更事件。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_watch.watch.Event
 */
export interface WatchEvent {
  kind: string;
  path: string;
  timestampMs: int64;
}

/**
 * 目录监听事件批。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_watch.watch.Batch
 */
export interface WatchBatch {
  events: WatchEvent[];
  droppedCount: uint32;
  overflowed: boolean;
}

/**
 * 线性化目录监听句柄资源。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=watchOpen destroy=watchClose ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner filesystem_watch.WatchHandle
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface WatchHandleRef {}

/**
 * Filesystem 目录监听服务契约。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱不支持原生目录文件系统事件监听" android=degraded android_reason="Android 应用沙箱受 SELinux 与 inotify 配额限制，仅支持应用私有目录监听" ios=degraded ios_reason="iOS 应用沙箱仅支持前台受管容器目录事件监听"
 */
export default abstract class FilesystemWatch {
  /**
   * 宿主 Runtime 退出时统一清理当前实例残留目录监听句柄。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner filesystem_watch.WatchHandle
   * @ofsl.public_subject filesystem_watch_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_filesystem_watch_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;

  /**
   * 开启受管目录监听句柄。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_watch.Watch
   * @ofsl.public_subject watch
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_watch_open
   * @ofsl.public_method open
   * @ofsl.thread_safe false
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.watch
   * @ofsl.owned_request request
   * @ofsl.throws NOT_FOUND,OPEN_NOT_FOUND,OPEN_ACCESS_DENIED,OPEN_INVALID_ARGUMENT,OPEN_TOO_MANY_OPEN_FILES,OPEN_IO,OPEN_UNSUPPORTED,OPEN_UNCLASSIFIED
   */
  abstract watchOpen(owner: bytes, request: WatchOpenRequest): WatchHandleRef;

  /**
   * 非阻塞轮询已到达的目录变更事件批。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_watch.Watch
   * @ofsl.public_subject watch
   * @ofsl.public_verb peek
   * @ofsl.c_symbol ofsn_watch_peek
   * @ofsl.public_method poll
   * @ofsl.thread_safe false
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.watch
   * @ofsl.throws READ_ACCESS_DENIED,READ_BAD_DESCRIPTOR,READ_IO,READ_UNSUPPORTED,READ_UNCLASSIFIED
   */
  abstract watchPoll(owner: bytes, handle: WatchHandleRef): WatchBatch;

  /**
   * 异步等待下一批目录变更事件。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_watch.Watch
   * @ofsl.public_subject watch
   * @ofsl.public_verb next
   * @ofsl.c_symbol ofsn_watch_next
   * @ofsl.public_method next
   * @ofsl.async true
   * @ofsl.thread_safe false
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.watch
   * @ofsl.throws READ_ACCESS_DENIED,READ_BAD_DESCRIPTOR,READ_IO,READ_UNSUPPORTED,READ_INTERRUPTED,READ_UNCLASSIFIED
   */
  abstract watchNext(owner: bytes, handle: WatchHandleRef, timeoutMs: uint32): WatchBatch;

  /**
   * 关闭目录监听句柄。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_watch.Watch
   * @ofsl.public_subject watch
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_watch_close
   * @ofsl.public_method close
   * @ofsl.thread_safe false
   * @ofsl.authorization_route legacy_literal
   * @ofsl.requires []
   * @ofsl.throws CLOSE_BAD_DESCRIPTOR,CLOSE_IO,CLOSE_INTERRUPTED,CLOSE_UNCLASSIFIED
   */
  abstract watchClose(handle: WatchHandleRef): void;
}
