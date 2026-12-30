// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
/**
 * Filesystem 跨单元共享值类型（由 filesystem_{io,meta,lock,acl} 受控纯类型导入）。
 */

/**
 * Legacy 路径请求。
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem.PathRequest
 */
export interface PathRequest {
  uri: string;
}

/**
 * 受管同步路径请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem.file.SyncPathRequest
 */
export interface SyncPathRequest {
  uri: string;
}

/**
 * 基础文件/目录元信息。
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem.metadata.FileStat
 */
export interface FileStat {
  uri: string;
  kind: string;
  size: int64;
}

/**
 * 扩展文件/目录元信息（含设备号、inode、硬链接数、属主/权限位与毫秒时间戳）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem.metadata.ExtendedMetadata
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
