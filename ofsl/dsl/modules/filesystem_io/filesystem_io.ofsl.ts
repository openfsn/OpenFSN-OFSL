// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
/**
 * Filesystem I/O 核心契约：受管/异步/句柄文件读写、目录建删、递归复制删除、硬链接/符号链接、原子写、刷盘与截断。
 * @ofsl.file.module ofsl.filesystem_io
 * @ofsl.file.idlModule filesystem_io
 * @ofsl.file.generated_core_anchor_namespace ofsl::filesystem_io
 * @ofsl.file.version 2.0.0
 * @ofsl.permission_definition {"id":"filesystem.close","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.copy","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.cross_scheme_move","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.delete","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.grant_valid","kind":"verification_condition","proofKind":"runtime.filesystem.grant_current.v1"}
 * @ofsl.permission_definition {"id":"filesystem.link","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.move","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.private_acl","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.write","kind":"assignable_action"}
 * @ofsl.error NOT_FOUND 1
 * @ofsl.error ALREADY_EXISTS 2
 * @ofsl.error ACCESS_DENIED 3
 * @ofsl.error PRIVATE_ACCESS_DENIED 4
 * @ofsl.error IS_DIRECTORY 6
 * @ofsl.error NOT_DIRECTORY 7
 * @ofsl.error IO_FAILED 8
 * @ofsl.error INVALID_SIZE 9
 * @ofsl.error DEPTH_EXCEEDED 10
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
 * @ofsl.error READ_IS_DIRECTORY 67
 * @ofsl.error READ_ACCESS_DENIED 68
 * @ofsl.error READ_OPERATION_NOT_PERMITTED 69
 * @ofsl.error READ_BAD_DESCRIPTOR 70
 * @ofsl.error READ_INVALID_ARGUMENT 71
 * @ofsl.error READ_OUT_OF_MEMORY 76
 * @ofsl.error READ_BUSY 77
 * @ofsl.error READ_IO 78
 * @ofsl.error READ_UNSUPPORTED 80
 * @ofsl.error READ_FILE_TOO_LARGE 82
 * @ofsl.error READ_INTERRUPTED 84
 * @ofsl.error READ_UNCLASSIFIED 85
 * @ofsl.error WRITE_IS_DIRECTORY 99
 * @ofsl.error WRITE_ACCESS_DENIED 100
 * @ofsl.error WRITE_OPERATION_NOT_PERMITTED 101
 * @ofsl.error WRITE_BAD_DESCRIPTOR 102
 * @ofsl.error WRITE_INVALID_ARGUMENT 103
 * @ofsl.error WRITE_NO_SPACE 104
 * @ofsl.error WRITE_READ_ONLY_FILESYSTEM 105
 * @ofsl.error WRITE_OUT_OF_MEMORY 108
 * @ofsl.error WRITE_BUSY 109
 * @ofsl.error WRITE_IO 110
 * @ofsl.error WRITE_UNSUPPORTED 112
 * @ofsl.error WRITE_FILE_TOO_LARGE 114
 * @ofsl.error WRITE_INTERRUPTED 116
 * @ofsl.error WRITE_UNCLASSIFIED 117
 * @ofsl.error CLOSE_BAD_DESCRIPTOR 134
 * @ofsl.error CLOSE_IO 142
 * @ofsl.error CLOSE_INTERRUPTED 148
 * @ofsl.error CLOSE_UNCLASSIFIED 149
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
 * @ofsl.public_owner filesystem_io.PathRequest
 */
export interface PathRequest {
  uri: string;
}

/**
 * 受管同步路径请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.SyncPathRequest
 */
export interface SyncPathRequest {
  uri: string;
}

/**
 * 读取文件编码选项。
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.file.ReadOptions
 */
export interface ReadFileOptions {
  encoding: string;
}

/**
 * 整文件读取请求。
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.file.ReadRequest
 */
export interface ReadFileRequest {
  uri: string;
  options: ReadFileOptions;
}

/**
 * 整文件写入请求。
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.file.WriteRequest
 */
export interface WriteFileRequest {
  uri: string;
  content: Uint8Array;
}

/**
 * 路径复制请求。
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.path.CopyRequest
 */
export interface CopyRequest {
  sourceUri: string;
  targetUri: string;
  overwrite: boolean;
}

/**
 * 路径移动选项。
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.path.MoveOptions
 */
export interface MoveOptions {
  allowNonAtomic: boolean;
}

/**
 * 路径移动请求。
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.path.MoveRequest
 */
export interface MoveRequest {
  sourceUri: string;
  targetUri: string;
  options: MoveOptions;
}

/**
 * 打开文件句柄请求。
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.file.OpenRequest
 */
export interface OpenFileRequest {
  uri: string;
}

/**
 * 线性化受管文件句柄资源。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=open destroy=close ownerCleanup=ownerCleanup
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner filesystem_io.FileHandle
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface FileHandleRef {}

/**
 * 受管同步打开请求（mode 支持 r/w/wx）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.file.SyncOpenRequest
 */
export interface SyncOpenRequest {
  uri: string;
  mode: string;
}

/**
 * 创建目录请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.directory.CreateRequest
 */
export interface CreateDirectoryRequest {
  uri: string;
  recursive: boolean;
}

/**
 * 异步范围读取请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.file.AsyncReadRequest
 * @ofsl.reject_unknown_fields true
 */
export interface AsyncReadRequest {
  uri: string;
  offset: uint64;
  length: uint64 | null;
}

/**
 * 异步范围写入请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.file.AsyncWriteRequest
 * @ofsl.reject_unknown_fields true
 */
export interface AsyncWriteRequest {
  uri: string;
  offset: uint64;
  truncate: boolean;
}

/**
 * 符号链接创建请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.link.SymlinkRequest
 */
export interface SymlinkRequest {
  targetUri: string;
  linkUri: string;
  isDirectory: boolean | null;
}

/**
 * 硬链接创建请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.link.HardLinkRequest
 */
export interface HardLinkRequest {
  existingUri: string;
  newUri: string;
}

/**
 * 文件截断请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.file.TruncateFileRequest
 */
export interface TruncateFileRequest {
  uri: string;
  length: uint64;
}

/**
 * 目录/文件递归复制请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.tree.CopyRecursiveRequest
 */
export interface CopyRecursiveRequest {
  sourceUri: string;
  targetUri: string;
  overwrite: boolean;
}

/**
 * 原子写文件请求（同目录临时文件 + 刷盘 + 原子替换）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_io.file.WriteAtomicRequest
 */
export interface WriteAtomicRequest {
  uri: string;
  privateAcl: boolean;
}
/** 有界流式文件选项。*@ofsl.action add*@ofsl.exposure value_type*@ofsl.public_owner filesystem_io.file.StreamOptions */
export interface FileStreamOptions { uri: string; mode: string; maxBufferedBytes: uint64; chunkBytes: uint32; cancelId: uint64 | null; }
/** 受管文件流句柄。*@ofsl.kind resource*@ofsl.lifecycle create=fileStreamOpen destroy=fileStreamClose ownerCleanup=ownerCleanup*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner filesystem_io.FileStream*@ofsl.resource_capability linearized*@ofsl.thread_safe false */
export interface FileStreamRef {}

/**
 * Filesystem I/O 服务契约。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅支持受管 OPFS 沙箱文件系统，不支持宿主任意本地路径与 POSIX 链接操作" android=supported ios=supported
 */
export default abstract class FilesystemIo {
  /**
   * 宿主 Runtime 退出时统一清理当前实例持有的残留文件句柄。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner filesystem_io.FileHandle
   * @ofsl.public_subject filesystem_io_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_filesystem_io_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅清理 OPFS 沙箱受管文件句柄" android=supported ios=supported
   */
  abstract ownerCleanup(): void;

  /**
   * 打开只读文件句柄。
   * @ofsl.requires filesystem.grant_valid,filesystem.read
   * @ofsl.throws NOT_FOUND
   * @ofsl.authorization_route legacy_literal
   * @ofsl.resource_result independent
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_file_open
   * @ofsl.public_method open
   * @ofsl.thread_safe false
   */
  abstract open(request: OpenFileRequest): FileHandleRef;

  /**
   * 基于已打开文件句柄读取字节。
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_file_read
   * @ofsl.public_method read
   * @ofsl.thread_safe false
   * @ofsl.requires filesystem.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract read(handle: FileHandleRef, length: int64): Uint8Array;

  /**
   * 关闭文件句柄。
   * @ofsl.empty_output
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_file_close
   * @ofsl.public_method close
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract close(handle: FileHandleRef): void;

  /**
   * 整文件读取。
   * @ofsl.throws NOT_FOUND
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file_contents
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_file_contents_read
   * @ofsl.public_method readAll
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem.grant_valid,filesystem.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract readFile(request: ReadFileRequest): Uint8Array;

  /**
   * 整文件写入。
   * @ofsl.empty_output
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file_contents
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_file_contents_write
   * @ofsl.public_method writeAll
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract writeFile(request: WriteFileRequest): Uint8Array;

  /**
   * 删除受管路径文件或空目录。
   * @ofsl.empty_output
   * @ofsl.throws NOT_FOUND
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.Path
   * @ofsl.public_subject path
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_path_remove
   * @ofsl.public_method remove
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem.delete
   * @ofsl.authorization_route legacy_literal
   */
  abstract remove(request: PathRequest): Uint8Array;

  /**
   * 复制单个文件。
   * @ofsl.empty_output
   * @ofsl.throws NOT_FOUND,ALREADY_EXISTS
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.Path
   * @ofsl.public_subject path
   * @ofsl.public_verb copy
   * @ofsl.c_symbol ofsn_path_copy
   * @ofsl.public_method copy
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem.copy
   * @ofsl.authorization_route legacy_literal
   */
  abstract copy(request: CopyRequest): Uint8Array;

  /**
   * 移动文件或跨 scheme 迁移。
   * @ofsl.empty_output
   * @ofsl.throws NOT_FOUND,ALREADY_EXISTS
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.Path
   * @ofsl.public_subject path
   * @ofsl.public_verb move
   * @ofsl.c_symbol ofsn_path_move
   * @ofsl.public_method move
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem.cross_scheme_move,filesystem.move
   * @ofsl.authorization_route legacy_literal
   */
  abstract move(request: MoveRequest): Uint8Array;

  /**
   * 受管同步读取文件全部字节。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file_sync
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_file_sync_read
   * @ofsl.public_method readSync
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.read
   * @ofsl.owned_request request
   * @ofsl.throws OPEN_NOT_FOUND,OPEN_PARENT_NOT_DIRECTORY,OPEN_IS_DIRECTORY,OPEN_ACCESS_DENIED,OPEN_OPERATION_NOT_PERMITTED,OPEN_BAD_DESCRIPTOR,OPEN_INVALID_ARGUMENT,OPEN_NO_SPACE,OPEN_READ_ONLY_FILESYSTEM,OPEN_TOO_MANY_OPEN_FILES,OPEN_FILE_TABLE_FULL,OPEN_OUT_OF_MEMORY,OPEN_BUSY,OPEN_IO,OPEN_NAME_TOO_LONG,OPEN_UNSUPPORTED,OPEN_TOO_MANY_LINKS,OPEN_FILE_TOO_LARGE,OPEN_ALREADY_EXISTS,OPEN_INTERRUPTED,OPEN_UNCLASSIFIED,READ_IS_DIRECTORY,READ_ACCESS_DENIED,READ_OPERATION_NOT_PERMITTED,READ_BAD_DESCRIPTOR,READ_INVALID_ARGUMENT,READ_OUT_OF_MEMORY,READ_BUSY,READ_IO,READ_UNSUPPORTED,READ_FILE_TOO_LARGE,READ_INTERRUPTED,READ_UNCLASSIFIED,STAT_NOT_FOUND,STAT_PARENT_NOT_DIRECTORY,STAT_ACCESS_DENIED,STAT_OPERATION_NOT_PERMITTED,STAT_BAD_DESCRIPTOR,STAT_INVALID_ARGUMENT,STAT_OUT_OF_MEMORY,STAT_BUSY,STAT_IO,STAT_NAME_TOO_LONG,STAT_UNSUPPORTED,STAT_TOO_MANY_LINKS,STAT_INTERRUPTED,STAT_UNCLASSIFIED,FSTAT_ACCESS_DENIED,FSTAT_OPERATION_NOT_PERMITTED,FSTAT_BAD_DESCRIPTOR,FSTAT_INVALID_ARGUMENT,FSTAT_OUT_OF_MEMORY,FSTAT_BUSY,FSTAT_IO,FSTAT_UNSUPPORTED,FSTAT_INTERRUPTED,FSTAT_UNCLASSIFIED,CLOSE_BAD_DESCRIPTOR,CLOSE_IO,CLOSE_INTERRUPTED,CLOSE_UNCLASSIFIED
   */
  abstract syncRead(owner: bytes, request: SyncPathRequest): bytes;

  /**
   * 受管同步写入文件全部字节。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file_sync
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_file_sync_write
   * @ofsl.public_method writeSync
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.throws OPEN_NOT_FOUND,OPEN_PARENT_NOT_DIRECTORY,OPEN_IS_DIRECTORY,OPEN_ACCESS_DENIED,OPEN_OPERATION_NOT_PERMITTED,OPEN_BAD_DESCRIPTOR,OPEN_INVALID_ARGUMENT,OPEN_NO_SPACE,OPEN_READ_ONLY_FILESYSTEM,OPEN_TOO_MANY_OPEN_FILES,OPEN_FILE_TABLE_FULL,OPEN_OUT_OF_MEMORY,OPEN_BUSY,OPEN_IO,OPEN_NAME_TOO_LONG,OPEN_UNSUPPORTED,OPEN_TOO_MANY_LINKS,OPEN_FILE_TOO_LARGE,OPEN_ALREADY_EXISTS,OPEN_INTERRUPTED,OPEN_UNCLASSIFIED,WRITE_IS_DIRECTORY,WRITE_ACCESS_DENIED,WRITE_OPERATION_NOT_PERMITTED,WRITE_BAD_DESCRIPTOR,WRITE_INVALID_ARGUMENT,WRITE_NO_SPACE,WRITE_READ_ONLY_FILESYSTEM,WRITE_OUT_OF_MEMORY,WRITE_BUSY,WRITE_IO,WRITE_UNSUPPORTED,WRITE_FILE_TOO_LARGE,WRITE_INTERRUPTED,WRITE_UNCLASSIFIED,FSTAT_ACCESS_DENIED,FSTAT_OPERATION_NOT_PERMITTED,FSTAT_BAD_DESCRIPTOR,FSTAT_INVALID_ARGUMENT,FSTAT_OUT_OF_MEMORY,FSTAT_BUSY,FSTAT_IO,FSTAT_UNSUPPORTED,FSTAT_INTERRUPTED,FSTAT_UNCLASSIFIED,CLOSE_BAD_DESCRIPTOR,CLOSE_IO,CLOSE_INTERRUPTED,CLOSE_UNCLASSIFIED
   */
  abstract syncWrite(owner: bytes, request: SyncPathRequest, data: bytes): uint64;

  /**
   * 受管同步按模式（r/w/wx）打开文件句柄与 companion 令牌。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file_sync
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_file_sync_open
   * @ofsl.public_method openSync
   * @ofsl.thread_safe false
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid
   * @ofsl.owned_request request
   * @ofsl.requires_when {"parameter":"request","field":"mode","cases":[{"value":"r","all":["filesystem.read"]},{"value":"w","all":["filesystem.write"]},{"value":"wx","all":["filesystem.write"]}]}
   * @ofsl.resource_result independent
   * @ofsl.out companion
   * @ofsl.resource_companion {"ownerParameter":"owner","resource":"return","companionParameter":"companion","byteLength":32,"cleanup":"ofsn_resource_cleanup_v1"}
   * @ofsl.throws OPEN_NOT_FOUND,OPEN_PARENT_NOT_DIRECTORY,OPEN_IS_DIRECTORY,OPEN_ACCESS_DENIED,OPEN_OPERATION_NOT_PERMITTED,OPEN_BAD_DESCRIPTOR,OPEN_INVALID_ARGUMENT,OPEN_NO_SPACE,OPEN_READ_ONLY_FILESYSTEM,OPEN_TOO_MANY_OPEN_FILES,OPEN_FILE_TABLE_FULL,OPEN_OUT_OF_MEMORY,OPEN_BUSY,OPEN_IO,OPEN_NAME_TOO_LONG,OPEN_UNSUPPORTED,OPEN_TOO_MANY_LINKS,OPEN_FILE_TOO_LARGE,OPEN_ALREADY_EXISTS,OPEN_INTERRUPTED,OPEN_UNCLASSIFIED,FSTAT_ACCESS_DENIED,FSTAT_OPERATION_NOT_PERMITTED,FSTAT_BAD_DESCRIPTOR,FSTAT_INVALID_ARGUMENT,FSTAT_OUT_OF_MEMORY,FSTAT_BUSY,FSTAT_IO,FSTAT_UNSUPPORTED,FSTAT_INTERRUPTED,FSTAT_UNCLASSIFIED
   */
  abstract syncOpen(owner: bytes, request: SyncOpenRequest, companion: bytes): FileHandleRef;

  /**
   * 通过受管文件句柄同步读取指定偏移区间字节。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.FileHandle
   * @ofsl.public_subject file_handle
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_file_handle_read
   * @ofsl.public_method readSync
   * @ofsl.thread_safe false
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.read
   * @ofsl.resource_companion {"ownerParameter":"owner","resource":"handle","companionParameter":"companion","byteLength":32,"cleanup":"ofsn_resource_cleanup_v1"}
   * @ofsl.throws READ_IS_DIRECTORY,READ_ACCESS_DENIED,READ_OPERATION_NOT_PERMITTED,READ_BAD_DESCRIPTOR,READ_INVALID_ARGUMENT,READ_OUT_OF_MEMORY,READ_BUSY,READ_IO,READ_UNSUPPORTED,READ_FILE_TOO_LARGE,READ_INTERRUPTED,READ_UNCLASSIFIED,FSTAT_ACCESS_DENIED,FSTAT_OPERATION_NOT_PERMITTED,FSTAT_BAD_DESCRIPTOR,FSTAT_INVALID_ARGUMENT,FSTAT_OUT_OF_MEMORY,FSTAT_BUSY,FSTAT_IO,FSTAT_UNSUPPORTED,FSTAT_INTERRUPTED,FSTAT_UNCLASSIFIED
   */
  abstract handleRead(owner: bytes, handle: FileHandleRef, companion: bytes, offset: uint64, length: uint64, bufferLength: uint64, position: uint64 | null): bytes;

  /**
   * 通过受管文件句柄同步写入指定偏移区间字节。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.FileHandle
   * @ofsl.public_subject file_handle
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_file_handle_write
   * @ofsl.public_method writeSync
   * @ofsl.thread_safe false
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.write
   * @ofsl.resource_companion {"ownerParameter":"owner","resource":"handle","companionParameter":"companion","byteLength":32,"cleanup":"ofsn_resource_cleanup_v1"}
   * @ofsl.throws WRITE_IS_DIRECTORY,WRITE_ACCESS_DENIED,WRITE_OPERATION_NOT_PERMITTED,WRITE_BAD_DESCRIPTOR,WRITE_INVALID_ARGUMENT,WRITE_NO_SPACE,WRITE_READ_ONLY_FILESYSTEM,WRITE_OUT_OF_MEMORY,WRITE_BUSY,WRITE_IO,WRITE_UNSUPPORTED,WRITE_FILE_TOO_LARGE,WRITE_INTERRUPTED,WRITE_UNCLASSIFIED,FSTAT_ACCESS_DENIED,FSTAT_OPERATION_NOT_PERMITTED,FSTAT_BAD_DESCRIPTOR,FSTAT_INVALID_ARGUMENT,FSTAT_OUT_OF_MEMORY,FSTAT_BUSY,FSTAT_IO,FSTAT_UNSUPPORTED,FSTAT_INTERRUPTED,FSTAT_UNCLASSIFIED
   */
  abstract handleWrite(owner: bytes, handle: FileHandleRef, companion: bytes, data: bytes, offset: uint64, length: uint64, bufferLength: uint64, position: uint64 | null): uint64;

  /**
   * 关闭受管同步打开的文件句柄与 companion。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.FileHandle
   * @ofsl.public_subject file_handle
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_file_handle_close
   * @ofsl.public_method close
   * @ofsl.thread_safe false
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.close,filesystem.grant_valid
   * @ofsl.resource_companion {"ownerParameter":"owner","resource":"handle","companionParameter":"companion","byteLength":32,"cleanup":"ofsn_resource_cleanup_v1"}
   * @ofsl.throws CLOSE_BAD_DESCRIPTOR,CLOSE_IO,CLOSE_INTERRUPTED,CLOSE_UNCLASSIFIED
   */
  abstract handleClose(owner: bytes, handle: FileHandleRef, companion: bytes): void;

  /**
   * 创建目录（Legacy URI 入口）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.Directory
   * @ofsl.public_subject directory
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_directory_create
   * @ofsl.public_method create
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem.write
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NOT_FOUND,ALREADY_EXISTS
   */
  abstract createDirectory(request: CreateDirectoryRequest): void;

  /**
   * 受管同步创建目录。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.Directory
   * @ofsl.public_subject directory_sync
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_directory_sync_create
   * @ofsl.public_method createSync
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.throws OPEN_NOT_FOUND,OPEN_PARENT_NOT_DIRECTORY,OPEN_IS_DIRECTORY,OPEN_ACCESS_DENIED,OPEN_OPERATION_NOT_PERMITTED,OPEN_BAD_DESCRIPTOR,OPEN_INVALID_ARGUMENT,OPEN_NO_SPACE,OPEN_READ_ONLY_FILESYSTEM,OPEN_TOO_MANY_OPEN_FILES,OPEN_FILE_TABLE_FULL,OPEN_OUT_OF_MEMORY,OPEN_BUSY,OPEN_IO,OPEN_NAME_TOO_LONG,OPEN_UNSUPPORTED,OPEN_TOO_MANY_LINKS,OPEN_FILE_TOO_LARGE,OPEN_ALREADY_EXISTS,OPEN_INTERRUPTED,OPEN_UNCLASSIFIED,STAT_NOT_FOUND,STAT_PARENT_NOT_DIRECTORY,STAT_ACCESS_DENIED,STAT_OPERATION_NOT_PERMITTED,STAT_BAD_DESCRIPTOR,STAT_INVALID_ARGUMENT,STAT_OUT_OF_MEMORY,STAT_BUSY,STAT_IO,STAT_NAME_TOO_LONG,STAT_UNSUPPORTED,STAT_TOO_MANY_LINKS,STAT_INTERRUPTED,STAT_UNCLASSIFIED,FSTAT_ACCESS_DENIED,FSTAT_OPERATION_NOT_PERMITTED,FSTAT_BAD_DESCRIPTOR,FSTAT_INVALID_ARGUMENT,FSTAT_OUT_OF_MEMORY,FSTAT_BUSY,FSTAT_IO,FSTAT_UNSUPPORTED,FSTAT_INTERRUPTED,FSTAT_UNCLASSIFIED
   */
  abstract syncCreateDirectory(owner: bytes, request: CreateDirectoryRequest): void;

  /**
   * 受管异步范围读取文件。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file_async
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_file_async_read
   * @ofsl.public_method readAsync
   * @ofsl.generated_core_anchor ofsl::filesystem_io::asyncRead
   * @ofsl.async true
   * @ofsl.canonical_input_max_bytes 20480
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.read
   * @ofsl.throws OPEN_NOT_FOUND,OPEN_PARENT_NOT_DIRECTORY,OPEN_IS_DIRECTORY,OPEN_ACCESS_DENIED,OPEN_OPERATION_NOT_PERMITTED,OPEN_BAD_DESCRIPTOR,OPEN_INVALID_ARGUMENT,OPEN_NO_SPACE,OPEN_READ_ONLY_FILESYSTEM,OPEN_TOO_MANY_OPEN_FILES,OPEN_FILE_TABLE_FULL,OPEN_OUT_OF_MEMORY,OPEN_BUSY,OPEN_IO,OPEN_NAME_TOO_LONG,OPEN_UNSUPPORTED,OPEN_TOO_MANY_LINKS,OPEN_FILE_TOO_LARGE,OPEN_ALREADY_EXISTS,OPEN_INTERRUPTED,OPEN_UNCLASSIFIED,READ_IS_DIRECTORY,READ_ACCESS_DENIED,READ_OPERATION_NOT_PERMITTED,READ_BAD_DESCRIPTOR,READ_INVALID_ARGUMENT,READ_OUT_OF_MEMORY,READ_BUSY,READ_IO,READ_UNSUPPORTED,READ_FILE_TOO_LARGE,READ_INTERRUPTED,READ_UNCLASSIFIED,STAT_NOT_FOUND,STAT_PARENT_NOT_DIRECTORY,STAT_ACCESS_DENIED,STAT_OPERATION_NOT_PERMITTED,STAT_BAD_DESCRIPTOR,STAT_INVALID_ARGUMENT,STAT_OUT_OF_MEMORY,STAT_BUSY,STAT_IO,STAT_NAME_TOO_LONG,STAT_UNSUPPORTED,STAT_TOO_MANY_LINKS,STAT_INTERRUPTED,STAT_UNCLASSIFIED,FSTAT_ACCESS_DENIED,FSTAT_OPERATION_NOT_PERMITTED,FSTAT_BAD_DESCRIPTOR,FSTAT_INVALID_ARGUMENT,FSTAT_OUT_OF_MEMORY,FSTAT_BUSY,FSTAT_IO,FSTAT_UNSUPPORTED,FSTAT_INTERRUPTED,FSTAT_UNCLASSIFIED,CLOSE_BAD_DESCRIPTOR,CLOSE_IO,CLOSE_INTERRUPTED,CLOSE_UNCLASSIFIED
   */
  abstract asyncRead(owner: bytes, request: AsyncReadRequest): bytes;

  /**
   * 受管异步范围写入文件。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file_async
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_file_async_write
   * @ofsl.public_method writeAsync
   * @ofsl.generated_core_anchor ofsl::filesystem_io::asyncWrite
   * @ofsl.async true
   * @ofsl.canonical_input_max_bytes 20480
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.write
   * @ofsl.throws OPEN_NOT_FOUND,OPEN_PARENT_NOT_DIRECTORY,OPEN_IS_DIRECTORY,OPEN_ACCESS_DENIED,OPEN_OPERATION_NOT_PERMITTED,OPEN_BAD_DESCRIPTOR,OPEN_INVALID_ARGUMENT,OPEN_NO_SPACE,OPEN_READ_ONLY_FILESYSTEM,OPEN_TOO_MANY_OPEN_FILES,OPEN_FILE_TABLE_FULL,OPEN_OUT_OF_MEMORY,OPEN_BUSY,OPEN_IO,OPEN_NAME_TOO_LONG,OPEN_UNSUPPORTED,OPEN_TOO_MANY_LINKS,OPEN_FILE_TOO_LARGE,OPEN_ALREADY_EXISTS,OPEN_INTERRUPTED,OPEN_UNCLASSIFIED,WRITE_IS_DIRECTORY,WRITE_ACCESS_DENIED,WRITE_OPERATION_NOT_PERMITTED,WRITE_BAD_DESCRIPTOR,WRITE_INVALID_ARGUMENT,WRITE_NO_SPACE,WRITE_READ_ONLY_FILESYSTEM,WRITE_OUT_OF_MEMORY,WRITE_BUSY,WRITE_IO,WRITE_UNSUPPORTED,WRITE_FILE_TOO_LARGE,WRITE_INTERRUPTED,WRITE_UNCLASSIFIED,FSTAT_ACCESS_DENIED,FSTAT_OPERATION_NOT_PERMITTED,FSTAT_BAD_DESCRIPTOR,FSTAT_INVALID_ARGUMENT,FSTAT_OUT_OF_MEMORY,FSTAT_BUSY,FSTAT_IO,FSTAT_UNSUPPORTED,FSTAT_INTERRUPTED,FSTAT_UNCLASSIFIED,CLOSE_BAD_DESCRIPTOR,CLOSE_IO,CLOSE_INTERRUPTED,CLOSE_UNCLASSIFIED
   */
  abstract asyncWrite(owner: bytes, request: AsyncWriteRequest, data: bytes): uint64;

  /**
   * 异步读取文件（Legacy 入口）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file_contents_async
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_file_contents_async_read
   * @ofsl.public_method readAllAsync
   * @ofsl.generated_core_anchor ofsl::filesystem_io::readFileAsync
   * @ofsl.async true
   * @ofsl.canonical_input_max_bytes 20480
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem.grant_valid,filesystem.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NOT_FOUND
   */
  abstract readFileAsync(request: AsyncReadRequest): bytes;

  /**
   * 异步写入文件（Legacy 入口）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file_contents_async
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_file_contents_async_write
   * @ofsl.public_method writeAllAsync
   * @ofsl.generated_core_anchor ofsl::filesystem_io::writeFileAsync
   * @ofsl.async true
   * @ofsl.canonical_input_max_bytes 20480
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem.write
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NOT_FOUND
   */
  abstract writeFileAsync(request: AsyncWriteRequest, data: bytes): uint64;

  /**
   * 递归删除受管沙箱内文件或目录树（遇符号链接仅删链接本体）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.Path
   * @ofsl.public_subject path_recursive
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_path_recursive_remove
   * @ofsl.public_method rmRecursive
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.delete,filesystem.grant_valid
   * @ofsl.owned_request request
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅支持 OPFS 受管沙箱目录递归删除" android=supported ios=supported
   * @ofsl.throws NOT_FOUND,OPEN_NOT_FOUND,OPEN_ACCESS_DENIED,OPEN_OPERATION_NOT_PERMITTED,OPEN_INVALID_ARGUMENT,OPEN_IO,OPEN_UNSUPPORTED,OPEN_UNCLASSIFIED
   */
  abstract rmRecursive(owner: bytes, request: SyncPathRequest): void;

  /**
   * 在受管沙箱内独占创建临时目录。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.Directory
   * @ofsl.public_subject directory_temp
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_directory_temp_create
   * @ofsl.public_method mkdtemp
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅支持 OPFS 沙箱内创建临时目录" android=supported ios=supported
   * @ofsl.throws ALREADY_EXISTS,OPEN_NOT_FOUND,OPEN_PARENT_NOT_DIRECTORY,OPEN_ACCESS_DENIED,OPEN_INVALID_ARGUMENT,OPEN_NO_SPACE,OPEN_IO,OPEN_UNSUPPORTED,OPEN_UNCLASSIFIED
   */
  abstract mkdtemp(owner: bytes, request: SyncPathRequest): string;

  /**
   * 在受管沙箱内创建符号链接。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.Link
   * @ofsl.public_subject symlink
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_symlink_create
   * @ofsl.public_method symlink
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.link,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱无 POSIX 符号链接创建能力" android=supported ios=supported
   * @ofsl.throws ALREADY_EXISTS,OPEN_NOT_FOUND,OPEN_PARENT_NOT_DIRECTORY,OPEN_ACCESS_DENIED,OPEN_OPERATION_NOT_PERMITTED,OPEN_INVALID_ARGUMENT,OPEN_IO,OPEN_UNSUPPORTED,OPEN_UNCLASSIFIED
   */
  abstract symlink(owner: bytes, request: SymlinkRequest): void;

  /**
   * 同步刷新文件数据与元数据至持久存储。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file
   * @ofsl.public_verb flush
   * @ofsl.c_symbol ofsn_file_flush
   * @ofsl.public_method fsyncFile
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.throws NOT_FOUND,ACCESS_DENIED,IS_DIRECTORY,IO_FAILED
   */
  abstract fsyncFile(owner: bytes, request: SyncPathRequest): void;

  /**
   * 同步刷新目录项元数据至持久存储。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.Directory
   * @ofsl.public_subject directory
   * @ofsl.public_verb flush
   * @ofsl.c_symbol ofsn_directory_flush
   * @ofsl.public_method fsyncDir
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器 OPFS 沙箱不支持目录元数据 fsync" android=supported ios=supported
   * @ofsl.throws NOT_FOUND,NOT_DIRECTORY,ACCESS_DENIED,IO_FAILED
   */
  abstract fsyncDir(owner: bytes, request: SyncPathRequest): void;

  /**
   * 在同一受管沙箱根内创建硬链接。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.Link
   * @ofsl.public_subject hard_link
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_hard_link_create
   * @ofsl.public_method hardLink
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器 OPFS 沙箱不支持 POSIX/NTFS 硬链接" android=supported ios=supported
   * @ofsl.throws NOT_FOUND,ALREADY_EXISTS,ACCESS_DENIED,IS_DIRECTORY,IO_FAILED
   */
  abstract hardLink(owner: bytes, request: HardLinkRequest): void;

  /**
   * 将已有普通文件按指定长度截断或扩展。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file
   * @ofsl.public_verb resize
   * @ofsl.c_symbol ofsn_file_resize
   * @ofsl.public_method ftruncate
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.throws NOT_FOUND,ACCESS_DENIED,IS_DIRECTORY,INVALID_SIZE,IO_FAILED
   */
  abstract ftruncateFile(owner: bytes, request: TruncateFileRequest): void;

  /**
   * 在受管沙箱内递归复制文件或目录树（拒重解析点与符号链接）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.Tree
   * @ofsl.public_subject tree
   * @ofsl.public_verb copy
   * @ofsl.c_symbol ofsn_tree_copy
   * @ofsl.public_method cpRecursive
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.read,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.throws NOT_FOUND,ALREADY_EXISTS,ACCESS_DENIED,DEPTH_EXCEEDED,IO_FAILED
   */
  abstract cpRecursive(owner: bytes, request: CopyRecursiveRequest): void;

  /**
   * 同目录 CSPRNG 临时文件写入、刷盘并原子替换目标文件。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_io.File
   * @ofsl.public_subject file_atomic
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_file_atomic_write
   * @ofsl.public_method writeAtomic
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.throws NOT_FOUND,ACCESS_DENIED,PRIVATE_ACCESS_DENIED,IS_DIRECTORY,IO_FAILED
   */
  abstract writeAtomic(owner: bytes, request: WriteAtomicRequest, data: bytes): void;
  /** 打开有界文件流。*@ofsl.resource_result independent*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner filesystem_io.FileStream*@ofsl.public_subject file_stream*@ofsl.public_verb open*@ofsl.c_symbol ofsn_file_stream_open*@ofsl.public_method open*@ofsl.thread_safe false*@ofsl.requires filesystem.grant_valid*@ofsl.authorization_route legacy_literal*@ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅支持 OPFS 沙箱受管文件流" android=supported ios=supported*@ofsl.throws NOT_FOUND,ACCESS_DENIED,IS_DIRECTORY,IO_FAILED */
  abstract fileStreamOpen(options: FileStreamOptions): FileStreamRef;
  /** 读取文件流分块。*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner filesystem_io.FileStream*@ofsl.public_subject file_stream*@ofsl.public_verb read*@ofsl.c_symbol ofsn_file_stream_read*@ofsl.public_method read*@ofsl.thread_safe false*@ofsl.requires filesystem.read*@ofsl.authorization_route legacy_literal*@ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅支持 OPFS 沙箱受管文件流读取" android=supported ios=supported*@ofsl.throws ACCESS_DENIED,IO_FAILED */
  abstract fileStreamRead(stream: FileStreamRef, maxBytes: uint64): Uint8Array;
  /** 写入文件流分块。*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner filesystem_io.FileStream*@ofsl.public_subject file_stream*@ofsl.public_verb write*@ofsl.c_symbol ofsn_file_stream_write*@ofsl.public_method write*@ofsl.thread_safe false*@ofsl.requires filesystem.write*@ofsl.authorization_route legacy_literal*@ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅支持 OPFS 沙箱受管文件流写入" android=supported ios=supported*@ofsl.throws ACCESS_DENIED,IO_FAILED */
  abstract fileStreamWrite(stream: FileStreamRef, data: Uint8Array): uint64;
  /** 关闭文件流句柄。*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner filesystem_io.FileStream*@ofsl.public_subject file_stream*@ofsl.public_verb close*@ofsl.c_symbol ofsn_file_stream_close*@ofsl.public_method close*@ofsl.thread_safe false*@ofsl.requires []*@ofsl.authorization_route legacy_literal*@ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端关闭 OPFS 沙箱受管文件流句柄" android=supported ios=supported */
  abstract fileStreamClose(stream: FileStreamRef): void;
}
