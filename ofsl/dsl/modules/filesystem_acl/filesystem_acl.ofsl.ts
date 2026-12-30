// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
/**
 * Filesystem 私有 ACL 与独占临时文件契约（独立包 @openfsn/ofsl-filesystem-acl，独立 binaryUnit ofsl_filesystem_acl）。
 * @ofsl.file.module ofsl.filesystem_acl
 * @ofsl.file.idlModule filesystem_acl
 * @ofsl.file.generated_core_anchor_namespace ofsl::filesystem_acl
 * @ofsl.file.version 2.0.0
 * @ofsl.permission_definition {"id":"filesystem.grant_valid","kind":"verification_condition","proofKind":"runtime.filesystem.grant_current.v1"}
 * @ofsl.permission_definition {"id":"filesystem.private_acl","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"filesystem.write","kind":"assignable_action"}
 * @ofsl.error NOT_FOUND 1
 * @ofsl.error ALREADY_EXISTS 2
 * @ofsl.error ACCESS_DENIED 3
 * @ofsl.error PRIVATE_ACCESS_DENIED 4
 * @ofsl.error IO_FAILED 8
 */
/**
 * 受管同步路径请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_acl.SyncPathRequest
 */
export interface SyncPathRequest {
  uri: string;
}

/**
 * 安全独占临时文件创建请求（prefixUri 必须以 XXXXXX 结尾）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_acl.acl.MkstempRequest
 */
export interface MkstempRequest {
  prefixUri: string;
}

/**
 * 安全独占临时文件创建结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_acl.acl.MkstempResult
 * @ofsl.reject_unknown_fields true
 */
export interface MkstempResult {
  uri: string;
}

/**
 * 私有 ACL 文件独占创建请求。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner filesystem_acl.acl.CreatePrivateFileRequest
 */
export interface CreatePrivateFileRequest {
  uri: string;
}

/**
 * Filesystem 私有 ACL 服务契约。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器 OPFS 沙箱无 Win32 DACL/POSIX 0600 私有 ACL 能力" android=supported ios=supported
 */
export default abstract class FilesystemAcl {
  /**
   * 使用 CSPRNG 独占创建带私有 ACL 的临时文件并返回其受管 URI。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_acl.TempFile
   * @ofsl.public_subject temp_file
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_temp_file_create
   * @ofsl.public_method mkstemp
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.private_acl,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.throws NOT_FOUND,ALREADY_EXISTS,ACCESS_DENIED,PRIVATE_ACCESS_DENIED,IO_FAILED
   */
  abstract mkstemp(owner: bytes, request: MkstempRequest): MkstempResult;

  /**
   * 创建态原子施加 Protected DACL / 0600 私有权限并独占写入初始载荷。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_acl.PrivateFile
   * @ofsl.public_subject private_file
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_private_file_create
   * @ofsl.public_method createPrivateFile
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.private_acl,filesystem.write
   * @ofsl.owned_request request
   * @ofsl.throws ALREADY_EXISTS,ACCESS_DENIED,PRIVATE_ACCESS_DENIED,IO_FAILED
   */
  abstract createPrivateFile(owner: bytes, request: CreatePrivateFileRequest, data: bytes): void;

  /**
   * 核验沙箱路径是否满足当前用户私有访问约束（拒重解析点、宽松 ACL 与扩展 POSIX ACL）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_acl.PrivateAccess
   * @ofsl.public_subject private_path
   * @ofsl.public_verb verify
   * @ofsl.c_symbol ofsn_private_path_verify
   * @ofsl.public_method verifyPrivateAccess
   * @ofsl.thread_safe true
   * @ofsl.authorization_route managed_r1
   * @ofsl.requires filesystem.grant_valid,filesystem.private_acl
   * @ofsl.owned_request request
   * @ofsl.throws NOT_FOUND,PRIVATE_ACCESS_DENIED,ACCESS_DENIED
   */
  abstract verifyPrivateAccess(owner: bytes, request: SyncPathRequest): void;
}
