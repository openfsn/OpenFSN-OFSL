// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
/**
 * 归档解包与打包契约单元（ZIP / TAR / TAR.GZ / TAR.ZST / TAR.BZ2 / TAR.XZ）：
 * 纯内存与流式归档六端全支持，本地目录直接读写仅 Native 五端支持并强制防目录穿越与膨胀炸弹硬上限。
 * @ofsl.file.module ofsl.archive
 * @ofsl.file.idlModule archive
 * @ofsl.file.generated_core_anchor_namespace ofsl::archive
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"archive.filesystem.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"archive.filesystem.write","kind":"assignable_action"}
 * @ofsl.error INVALID_ARCHIVE 1
 * @ofsl.error UNSAFE_PATH 2
 * @ofsl.error LIMIT_EXCEEDED 3
 * @ofsl.error UNSUPPORTED_FORMAT 4
 * @ofsl.error CORRUPT_HEADER 5
 * @ofsl.error IO_ERROR 6
 */

/**
 * 归档容器与压缩格式枚举（不含专有 RAR 格式）。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner archive.ArchiveFormat
 */
export const enum ArchiveFormat {
  ZIP = 1,
  TAR = 2,
  TAR_GZ = 3,
  TAR_ZST = 4,
  TAR_BZ2 = 5,
  TAR_XZ = 6,
}

/**
 * 归档条目元信息（列出归档内容时返回）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner archive.ArchiveEntryInfo
 */
export interface ArchiveEntryInfo {
  path: string;
  size: uint64;
  compressedSize: uint64;
  modifiedUnixSec: int64;
  isDirectory: boolean;
  crc32: uint32;
}

/**
 * 纯内存归档条目（二进制内容使用标准 Base64 编码）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner archive.ArchiveMemoryEntry
 */
export interface ArchiveMemoryEntry {
  path: string;
  dataBase64: string;
  modifiedUnixSec: int64;
  isDirectory: boolean;
}

/**
 * 归档解包安全预算与防膨胀炸弹限制配置。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner archive.ArchiveLimitsOptions
 */
export interface ArchiveLimitsOptions {
  maxEntryBytes: uint64;
  maxTotalBytes: uint64;
  maxEntries: uint32;
  maxInflationRatio: uint32;
}

/**
 * 归档解压或打包汇总结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner archive.ArchiveExtractResult
 */
export interface ArchiveExtractResult {
  entryCount: uint32;
  totalBytes: uint64;
  entriesJson: string;
}

/**
 * 线性化有界背压流式归档解码句柄。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=streamOpen destroy=streamClose ownerCleanup=streamOwnerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner archive.ArchiveStream
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface ArchiveStream {}

/**
 * 跨平台归档解包、打包与流式处理契约服务。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅支持纯内存与流式归档，不支持本地目录直接解压与打包" android=supported ios=supported
 */
export default abstract class Archive {
  /**
   * 仅解析归档头部并列出内存归档中的全部条目元信息（零落盘）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner archive.Archive
   * @ofsl.public_subject archive_memory
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_archive_memory_list
   * @ofsl.public_method listMemory
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARCHIVE,UNSAFE_PATH,LIMIT_EXCEEDED,UNSUPPORTED_FORMAT,CORRUPT_HEADER
   */
  abstract listMemory(
    archiveBytes: Uint8Array,
    format: ArchiveFormat,
    limits: ArchiveLimitsOptions,
  ): ArchiveEntryInfo[];

  /**
   * 在纯内存中校验安全边界并解包全部归档条目。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner archive.Archive
   * @ofsl.public_subject archive_memory
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_archive_memory_decode
   * @ofsl.public_method extractMemory
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARCHIVE,UNSAFE_PATH,LIMIT_EXCEEDED,UNSUPPORTED_FORMAT,CORRUPT_HEADER
   */
  abstract extractMemory(
    archiveBytes: Uint8Array,
    format: ArchiveFormat,
    limits: ArchiveLimitsOptions,
  ): ArchiveMemoryEntry[];

  /**
   * 将内存条目按指定归档格式与压缩级别打包为归档字节流。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner archive.Archive
   * @ofsl.public_subject archive_memory
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_archive_memory_create
   * @ofsl.public_method createMemory
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARCHIVE,UNSAFE_PATH,LIMIT_EXCEEDED,UNSUPPORTED_FORMAT
   */
  abstract createMemory(
    entries: ArchiveMemoryEntry[],
    format: ArchiveFormat,
    level: int32,
  ): Uint8Array;

  /**
   * 将本地归档文件安全解压至目标目录（防路径穿越、拒绝对路径与逃逸软链）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner archive.Archive
   * @ofsl.public_subject archive_directory
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_archive_directory_decode
   * @ofsl.public_method extractToDirectory
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱禁止直接读写宿主机目录进行归档解压" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires archive.filesystem.read,archive.filesystem.write
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARCHIVE,UNSAFE_PATH,LIMIT_EXCEEDED,UNSUPPORTED_FORMAT,CORRUPT_HEADER,IO_ERROR
   */
  abstract extractToDirectory(
    archivePath: string,
    destinationDir: string,
    format: ArchiveFormat,
    limits: ArchiveLimitsOptions,
  ): ArchiveExtractResult;

  /**
   * 递归扫描本地目录并按指定格式打包为目标归档文件。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner archive.Archive
   * @ofsl.public_subject archive_directory
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_archive_directory_create
   * @ofsl.public_method createFromDirectory
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱禁止直接遍历宿主机目录打包归档" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires archive.filesystem.read,archive.filesystem.write
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARCHIVE,UNSAFE_PATH,LIMIT_EXCEEDED,UNSUPPORTED_FORMAT,IO_ERROR
   */
  abstract createFromDirectory(
    sourceDir: string,
    archivePath: string,
    format: ArchiveFormat,
    level: int32,
    limits: ArchiveLimitsOptions,
  ): ArchiveExtractResult;

  /**
   * 打开带背压缓冲上限的流式归档解码句柄。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner archive.ArchiveStream
   * @ofsl.public_subject archive_stream
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_archive_stream_open
   * @ofsl.public_method streamOpen
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws UNSUPPORTED_FORMAT,LIMIT_EXCEEDED
   */
  abstract streamOpen(
    format: ArchiveFormat,
    maxBufferedBytes: uint64,
    limits: ArchiveLimitsOptions,
  ): ArchiveStream;

  /**
   * 向流式归档句柄推送下一输入字节分块，返回当前已接收字节数。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner archive.ArchiveStream
   * @ofsl.public_subject archive_stream
   * @ofsl.public_verb push
   * @ofsl.c_symbol ofsn_archive_stream_push
   * @ofsl.public_method streamPush
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARCHIVE,UNSAFE_PATH,LIMIT_EXCEEDED,CORRUPT_HEADER
   */
  abstract streamPush(stream: ArchiveStream, chunk: Uint8Array): uint64;

  /**
   * 从流式归档句柄拉取一段解码后的输出载荷（遵循单块字节上限）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner archive.ArchiveStream
   * @ofsl.public_subject archive_stream
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_archive_stream_read
   * @ofsl.public_method streamPull
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARCHIVE,LIMIT_EXCEEDED
   */
  abstract streamPull(stream: ArchiveStream, maxChunkBytes: uint64): Uint8Array;

  /**
   * 完成流式归档输入并校验尾帧完整性，返回条目汇总结果。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner archive.ArchiveStream
   * @ofsl.public_subject archive_stream
   * @ofsl.public_verb complete
   * @ofsl.c_symbol ofsn_archive_stream_complete
   * @ofsl.public_method streamFinish
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARCHIVE,UNSAFE_PATH,LIMIT_EXCEEDED,CORRUPT_HEADER
   */
  abstract streamFinish(stream: ArchiveStream): ArchiveExtractResult;

  /**
   * 显式关闭并释放流式归档句柄（幂等）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner archive.ArchiveStream
   * @ofsl.public_subject archive_stream
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_archive_stream_close
   * @ofsl.public_method streamClose
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract streamClose(stream: ArchiveStream): void;

  /**
   * 宿主实例退出时统一清理残留流式归档句柄。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner archive.ArchiveStream
   * @ofsl.public_subject archive_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_archive_owner_cleanup
   * @ofsl.public_method streamOwnerCleanup
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract streamOwnerCleanup(): void;

  /**
   * 为已打开的流式归档句柄绑定协作式取消令牌 ID（RFC-0054）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner archive.ArchiveStream
   * @ofsl.public_subject archive_stream_cancel
   * @ofsl.public_verb bind
   * @ofsl.c_symbol ofsn_archive_stream_cancel_bind
   * @ofsl.public_method streamBindCancel
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract archiveStreamBindCancel(stream: ArchiveStream, cancelId: uint64): void;

  /**
   * 协作式取消流式归档解码句柄并阻止后续推拉操作（幂等）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner archive.ArchiveStream
   * @ofsl.public_subject archive_stream
   * @ofsl.public_verb cancel
   * @ofsl.c_symbol ofsn_archive_stream_cancel
   * @ofsl.public_method streamCancel
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract archiveStreamCancel(stream: ArchiveStream, cancelId: uint64 | null): void;
}
