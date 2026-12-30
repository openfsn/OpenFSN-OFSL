// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
/**
 * 只读内存映射文件契约单元（仅常规文件、有界字节上限与 SIGBUS / 截断故障防护，Native 五端支持）。
 * @ofsl.file.module ofsl.filesystem_mmap
 * @ofsl.file.idlModule filesystem_mmap
 * @ofsl.file.generated_core_anchor_namespace ofsl::filesystem_mmap
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"filesystem_mmap.read","kind":"assignable_action"}
 * @ofsl.error NOT_REGULAR_FILE 1
 * @ofsl.error LIMIT_EXCEEDED 2
 * @ofsl.error SIGBUS_FAULT 3
 * @ofsl.error INVALID_OFFSET 4
 * @ofsl.error IO_ERROR 5
 */

/**
 * 线性化只读内存映射句柄（绝不向外部暴露裸指针）。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=mmapOpenReadOnly destroy=mmapClose ownerCleanup=mmapOwnerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner filesystem_mmap.ReadOnlyMapping
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface ReadOnlyMapping {}

/**
 * Native 只读内存映射文件访问契约服务（Web 端为 unsupported，WASM 返回 -5）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱禁止原生只读内存文件映射（mmap）" android=supported ios=supported
 */
export default abstract class FilesystemMmap {
  /**
   * 以只读模式映射常规文件（校验非目录/非管道/非设备且字节长度不超过 maxBytes）。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_mmap.ReadOnlyMapping
   * @ofsl.public_subject filesystem_mmap
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_filesystem_mmap_open
   * @ofsl.public_method mmapOpenReadOnly
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱禁止打开原生只读内存映射" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem_mmap.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NOT_REGULAR_FILE,LIMIT_EXCEEDED,IO_ERROR
   */
  abstract mmapOpenReadOnly(path: string, maxBytes: uint64): ReadOnlyMapping;

  /**
   * 查询已打开只读内存映射的总字节长度。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_mmap.ReadOnlyMapping
   * @ofsl.public_subject filesystem_mmap_length
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_filesystem_mmap_length_get
   * @ofsl.public_method mmapByteLength
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱不支持原生只读内存映射长度查询" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem_mmap.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws IO_ERROR
   */
  abstract mmapByteLength(mapping: ReadOnlyMapping): uint64;

  /**
   * 按偏移与长度安全拷贝只读内存映射切片（带越界与底层文件截断 SIGBUS 防护）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_mmap.ReadOnlyMapping
   * @ofsl.public_subject filesystem_mmap
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_filesystem_mmap_read
   * @ofsl.public_method mmapReadSlice
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱禁止读取原生只读内存映射切片" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem_mmap.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_OFFSET,LIMIT_EXCEEDED,SIGBUS_FAULT,IO_ERROR
   */
  abstract mmapReadSlice(mapping: ReadOnlyMapping, offset: uint64, length: uint64): Uint8Array;

  /**
   * 解除内存映射并关闭底层文件句柄（幂等）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_mmap.ReadOnlyMapping
   * @ofsl.public_subject filesystem_mmap
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_filesystem_mmap_close
   * @ofsl.public_method mmapClose
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱无原生内存映射句柄可关闭" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract mmapClose(mapping: ReadOnlyMapping): void;

  /**
   * 宿主实例退出时统一解除并清理残留内存映射句柄。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner filesystem_mmap.ReadOnlyMapping
   * @ofsl.public_subject filesystem_mmap_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_filesystem_mmap_owner_cleanup
   * @ofsl.public_method mmapOwnerCleanup
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器端无原生内存映射归属清理状态" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract mmapOwnerCleanup(): void;
}
