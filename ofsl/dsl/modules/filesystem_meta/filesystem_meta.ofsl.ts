// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
/**
 * Filesystem 元信息与属性查询契约：存在性探测、stat/lstat/statEx、目录枚举、符号链接解析、权限/时间戳修改与卷统计。
 * @ofsl.file.module ofsl.filesystem_meta
 * @ofsl.file.idlModule filesystem_meta
 * @ofsl.file.generated_core_anchor_namespace ofsl::filesystem_meta
 * @ofsl.file.version 2.0.0
 * @ofsl.permission_definition {"id":"filesystem.grant_valid","kind":"verification_condition","proofKind":"runtime.filesystem.grant_current.v1"}
 * @ofsl.permission_definition {"id":"filesystem.link","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.list","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.metadata","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.stat","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.write","kind":"assignable_action"}
 * @ofsl.error NOT_FOUND 1
 * @ofsl.error ACCESS_DENIED 3
 * @ofsl.error IO_FAILED 8
 * @ofsl.error OPEN_NOT_FOUND 33
 * @ofsl.error OPEN_PARENT_NOT_DIRECTORY 34
 * @ofsl.error OPEN_IS_DIRECTORY 35
 * @ofsl.error OPEN_ACCESS_DENIED 36
 * @ofsl.error OPEN_OPERATION_NOT_PERMITTED 37
 * @ofsl.error OPEN_BAD_DESCRIPTOR 38
 * @ofsl.error OPEN_INVALID_ARGUMENT 39
 * @ofsl.error OPEN_NO_SPACE 40
 * @ofsl.error OPEN_READ_ONLY_FILESYSTEM 41
 * @ofsl.error OPEN_TOO_MANY_OPEN_FILES 42
 * @ofsl.error OPEN_FILE_TABLE_FULL 43
 * @ofsl.error OPEN_OUT_OF_MEMORY 44
 * @ofsl.error OPEN_BUSY 45
 * @ofsl.error OPEN_IO 46
 * @ofsl.error OPEN_NAME_TOO_LONG 47
 * @ofsl.error OPEN_UNSUPPORTED 48
 * @ofsl.error OPEN_TOO_MANY_LINKS 49
 * @ofsl.error OPEN_FILE_TOO_LARGE 50
 * @ofsl.error OPEN_ALREADY_EXISTS 51
 * @ofsl.error OPEN_INTERRUPTED 52
 * @ofsl.error OPEN_UNCLASSIFIED 53
 * @ofsl.error STAT_NOT_FOUND 161
 * @ofsl.error STAT_PARENT_NOT_DIRECTORY 162
 * @ofsl.error STAT_ACCESS_DENIED 164
 * @ofsl.error STAT_OPERATION_NOT_PERMITTED 165
 * @ofsl.error STAT_BAD_DESCRIPTOR 166
 * @ofsl.error STAT_INVALID_ARGUMENT 167
 * @ofsl.error STAT_OUT_OF_MEMORY 172
 * @ofsl.error STAT_BUSY 173
 * @ofsl.error STAT_IO 174
 * @ofsl.error STAT_NAME_TOO_LONG 175
 * @ofsl.error STAT_UNSUPPORTED 176
 * @ofsl.error STAT_TOO_MANY_LINKS 177
 * @ofsl.error STAT_INTERRUPTED 180
 * @ofsl.error STAT_UNCLASSIFIED 181
 * @ofsl.error FSTAT_ACCESS_DENIED 196
 * @ofsl.error FSTAT_OPERATION_NOT_PERMITTED 197
 * @ofsl.error FSTAT_BAD_DESCRIPTOR 198
 * @ofsl.error FSTAT_INVALID_ARGUMENT 199
 * @ofsl.error FSTAT_OUT_OF_MEMORY 204
 * @ofsl.error FSTAT_BUSY 205
 * @ofsl.error FSTAT_IO 206
 * @ofsl.error FSTAT_UNSUPPORTED 208
 * @ofsl.error FSTAT_INTERRUPTED 212
 * @ofsl.error FSTAT_UNCLASSIFIED 213
 */
/**
 * Legacy 路径请求。
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_meta.PathRequest
 */
export interface PathRequest {
  uri: string;
}

/**
 * 受管同步路径请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_meta.SyncPathRequest
 */
export interface SyncPathRequest {
  uri: string;
}

/**
 * 基础文件/目录元信息。
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_meta.metadata.FileStat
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
 * @ofsl.public_owner filesystem_meta.ExtendedMetadata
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
 * 目录枚举条目。
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_meta.directory.Entry
 */
export interface DirectoryEntry {
  uri: string;
  name: string;
  kind: string;
}

/**
 * POSIX 权限位更新请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_meta.metadata.ChmodRequest
 */
export interface ChmodRequest {
  uri: string;
  mode: uint32;
}

/**
 * 文件访问与修改时间更新请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_meta.metadata.UtimesRequest
 */
export interface UtimesRequest {
  uri: string;
  atimeMs: int64;
  mtimeMs: int64;
}

/**
 * 扩展元信息查询请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_meta.metadata.StatExRequest
 */
export interface StatExRequest {
  uri: string;
  followSymlinks: boolean;
}

/**
 * 文件系统卷空间统计信息。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_meta.volume.FilesystemStats
 * @ofsl.reject_unknown_fields true
 */
export interface FilesystemStats {
  totalBytes: uint64;
  freeBytes: uint64;
  availableBytes: uint64;
  blockSize: uint64;
}

/**
 * 递归目录遍历条目（walkDir 输出）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_meta.directory.WalkDirEntry
 */
export interface WalkDirEntry {
  path: string;
  relativePath: string;
  name: string;
  kind: string;
  depth: uint32;
  size: uint64;
}

/**
 * Filesystem 元信息与属性服务契约。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅支持 OPFS 受管沙箱基础元信息查询，不支持宿主机路径与 POSIX 权限属性" android=supported ios=supported
 */
export default abstract class FilesystemMeta {
  /**
   * 判断路径是否存在（Legacy 入口）。
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_meta.Metadata
   * @ofsl.public_subject path
   * @ofsl.public_verb exists
   * @ofsl.c_symbol ofsn_path_exists
   * @ofsl.public_method exists
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem.stat
   * @ofsl.authorization_route legacy_literal
   */
  abstract exists(request: PathRequest): boolean;

  /**
   * 查询基础文件/目录元信息（Legacy 入口）。
   * @ofsl.throws NOT_FOUND
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_meta.Metadata
   * @ofsl.public_subject path
   * @ofsl.public_verb stat
   * @ofsl.c_symbol ofsn_path_stat
   * @ofsl.public_method stat
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem.stat
   * @ofsl.authorization_route legacy_literal
   */
  abstract stat(request: PathRequest): FileStat;

  /**
   * 枚举目录子项（Legacy 入口）。
   * @ofsl.throws NOT_FOUND
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_meta.Directory
   * @ofsl.public_subject directory
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_directory_list
   * @ofsl.public_method list
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem.list
   * @ofsl.authorization_route legacy_literal
   */
  abstract listDirectory(request: PathRequest): ReadonlyArray<DirectoryEntry>;

  /**
   * 受管同步探测路径是否存在（无权限时按合约返回 false）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_meta.File
   * @ofsl.public_subject file_sync
   * @ofsl.public_verb exists
   * @ofsl.c_symbol ofsn_file_sync_exists
   * @ofsl.public_method existsSync
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.stat
   * @ofsl.owned_request request
   * @ofsl.permission_denied false
   * @ofsl.throws STAT_NOT_FOUND,STAT_PARENT_NOT_DIRECTORY,STAT_ACCESS_DENIED,STAT_OPERATION_NOT_PERMITTED,STAT_BAD_DESCRIPTOR,STAT_INVALID_ARGUMENT,STAT_OUT_OF_MEMORY,STAT_BUSY,STAT_IO,STAT_NAME_TOO_LONG,STAT_UNSUPPORTED,STAT_TOO_MANY_LINKS,STAT_INTERRUPTED,STAT_UNCLASSIFIED,OPEN_NOT_FOUND,OPEN_PARENT_NOT_DIRECTORY,OPEN_IS_DIRECTORY,OPEN_ACCESS_DENIED,OPEN_OPERATION_NOT_PERMITTED,OPEN_BAD_DESCRIPTOR,OPEN_INVALID_ARGUMENT,OPEN_NO_SPACE,OPEN_READ_ONLY_FILESYSTEM,OPEN_TOO_MANY_OPEN_FILES,OPEN_FILE_TABLE_FULL,OPEN_OUT_OF_MEMORY,OPEN_BUSY,OPEN_IO,OPEN_NAME_TOO_LONG,OPEN_UNSUPPORTED,OPEN_TOO_MANY_LINKS,OPEN_FILE_TOO_LARGE,OPEN_ALREADY_EXISTS,OPEN_INTERRUPTED,OPEN_UNCLASSIFIED,FSTAT_ACCESS_DENIED,FSTAT_OPERATION_NOT_PERMITTED,FSTAT_BAD_DESCRIPTOR,FSTAT_INVALID_ARGUMENT,FSTAT_OUT_OF_MEMORY,FSTAT_BUSY,FSTAT_IO,FSTAT_UNSUPPORTED,FSTAT_INTERRUPTED,FSTAT_UNCLASSIFIED
   */
  abstract syncExists(owner: bytes, request: SyncPathRequest): boolean;

  /**
   * 不跟随符号链接查询基础元信息。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_meta.Metadata
   * @ofsl.public_subject path_link
   * @ofsl.public_verb stat
   * @ofsl.c_symbol ofsn_path_link_stat
   * @ofsl.public_method lstat
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.stat
   * @ofsl.owned_request request
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端 OPFS 无原生符号链接，仅返回受限元信息投影" android=supported ios=supported
   * @ofsl.throws NOT_FOUND,STAT_NOT_FOUND,STAT_PARENT_NOT_DIRECTORY,STAT_ACCESS_DENIED,STAT_INVALID_ARGUMENT,STAT_IO,STAT_UNSUPPORTED,STAT_UNCLASSIFIED
   */
  abstract lstat(owner: bytes, request: SyncPathRequest): FileStat;

  /**
   * 读取受管沙箱内符号链接目标。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_meta.Link
   * @ofsl.public_subject symlink
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_symlink_read
   * @ofsl.public_method readlink
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.link,filesystem.read
   * @ofsl.owned_request request
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱无 POSIX 符号链接读取能力" android=supported ios=supported
   * @ofsl.throws NOT_FOUND,OPEN_NOT_FOUND,OPEN_ACCESS_DENIED,OPEN_INVALID_ARGUMENT,OPEN_IO,OPEN_UNSUPPORTED,OPEN_UNCLASSIFIED
   */
  abstract readlink(owner: bytes, request: SyncPathRequest): string;

  /**
   * 解析受管沙箱内规范化真实路径。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_meta.Path
   * @ofsl.public_subject path_real
   * @ofsl.public_verb resolve
   * @ofsl.c_symbol ofsn_path_real_resolve
   * @ofsl.public_method realpath
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.link,filesystem.read
   * @ofsl.owned_request request
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱禁止暴露宿主机真实物理路径" android=supported ios=supported
   * @ofsl.throws NOT_FOUND,STAT_NOT_FOUND,STAT_ACCESS_DENIED,STAT_INVALID_ARGUMENT,STAT_IO,STAT_UNSUPPORTED,STAT_UNCLASSIFIED
   */
  abstract realpath(owner: bytes, request: SyncPathRequest): string;

  /**
   * 修改受管沙箱内文件或目录权限位。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_meta.Metadata
   * @ofsl.public_subject path_permissions
   * @ofsl.public_verb update
   * @ofsl.c_symbol ofsn_path_permissions_update
   * @ofsl.public_method chmod
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.metadata,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱无 POSIX 文件权限位模型" android=supported ios=supported
   * @ofsl.throws NOT_FOUND,OPEN_NOT_FOUND,OPEN_ACCESS_DENIED,OPEN_OPERATION_NOT_PERMITTED,OPEN_INVALID_ARGUMENT,OPEN_READ_ONLY_FILESYSTEM,OPEN_IO,OPEN_UNSUPPORTED,OPEN_UNCLASSIFIED
   */
  abstract chmod(owner: bytes, request: ChmodRequest): void;

  /**
   * 修改受管沙箱内文件或目录访问与修改时间戳。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_meta.Metadata
   * @ofsl.public_subject path_times
   * @ofsl.public_verb update
   * @ofsl.c_symbol ofsn_path_times_update
   * @ofsl.public_method utimes
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.metadata,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱不支持修改文件访问与修改时间戳" android=supported ios=supported
   * @ofsl.throws NOT_FOUND,OPEN_NOT_FOUND,OPEN_ACCESS_DENIED,OPEN_OPERATION_NOT_PERMITTED,OPEN_INVALID_ARGUMENT,OPEN_READ_ONLY_FILESYSTEM,OPEN_IO,OPEN_UNSUPPORTED,OPEN_UNCLASSIFIED
   */
  abstract utimes(owner: bytes, request: UtimesRequest): void;

  /**
   * 查询沙箱受管路径的扩展元信息。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_meta.Metadata
   * @ofsl.public_subject path_extended
   * @ofsl.public_verb stat
   * @ofsl.c_symbol ofsn_path_extended_stat
   * @ofsl.public_method statEx
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.metadata
   * @ofsl.owned_request request
   * @ofsl.throws NOT_FOUND,ACCESS_DENIED,IO_FAILED
   */
  abstract fileStatEx(owner: bytes, request: StatExRequest): ExtendedMetadata;

  /**
   * 查询沙箱卷空间统计信息。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_meta.Volume
   * @ofsl.public_subject volume
   * @ofsl.public_verb stat
   * @ofsl.c_symbol ofsn_volume_stat
   * @ofsl.public_method statfs
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.metadata
   * @ofsl.owned_request request
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器 OPFS 沙箱不提供原生文件系统卷空间统计" android=supported ios=supported
   * @ofsl.throws NOT_FOUND,ACCESS_DENIED,IO_FAILED
   */
  abstract statfs(owner: bytes, request: SyncPathRequest): FilesystemStats;

  /**
   * 按最大深度与最大条目数上限安全递归遍历目录树（不跟随循环软链接）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_meta.Directory
   * @ofsl.public_subject directory_tree
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_directory_tree_list
   * @ofsl.public_method walkDir
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱禁止直接递归遍历宿主机目录树（walkDir）" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NOT_FOUND,ACCESS_DENIED,IO_FAILED
   */
  abstract walkDir(rootDir: string, maxDepth: uint32, maxEntries: uint32): WalkDirEntry[];
}
