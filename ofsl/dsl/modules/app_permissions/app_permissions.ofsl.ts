// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
/**
 * 应用级操作系统权限只读查询契约单元（纯非 UI 只读查询，绝不弹出系统权限请求框）。
 * @ofsl.file.module ofsl.app_permissions
 * @ofsl.file.idlModule app_permissions
 * @ofsl.file.generated_core_anchor_namespace ofsl::app_permissions
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"app.permissions.query","kind":"assignable_action"}
 * @ofsl.error INVALID_PERMISSION_NAME 1
 * @ofsl.error QUERY_UNAVAILABLE 2
 */

/**
 * 操作系统权限授权状态枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_permissions.PermissionGrantStatus
 */
export const enum PermissionGrantStatus {
  GRANTED = 1,
  DENIED = 2,
  PROMPT = 3,
  RESTRICTED = 4,
  UNSUPPORTED = 5,
}

/**
 * 单个操作系统权限的纯只读状态查询结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_permissions.PermissionStatusResult
 */
export interface PermissionStatusResult {
  permissionName: string;
  status: PermissionGrantStatus;
  canRequestInHostUi: boolean;
  requiresOsSettings: boolean;
  detail: string | null;
}

/**
 * 当前平台支持查询的权限条目描述符。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_permissions.SupportedPermissionDescriptor
 */
export interface SupportedPermissionDescriptor {
  permissionName: string;
  supported: boolean;
  canRequestInHostUi: boolean;
  requiresOsSettings: boolean;
}

/**
 * 当前平台支持只读查询的权限清单结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_permissions.SupportedPermissionsResult
 */
export interface SupportedPermissionsResult {
  items: SupportedPermissionDescriptor[];
}

/**
 * 应用权限只读查询服务（严禁触发任何交互式系统权限弹窗）。
 * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器 Permissions API 仅覆盖部分 Web 权限子集，其余权限返回 UNSUPPORTED"
 */
export default abstract class AppPermissions {
  /**
   * 只读查询指定权限在当前宿主与操作系统中的授权状态（绝不弹窗）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_permissions.AppPermissions
   * @ofsl.public_subject app_permission_status
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_app_permission_status_query
   * @ofsl.public_method queryStatus
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器沙箱仅能反映 Web 权限子集的静态状态"
   * @ofsl.thread_safe true
   * @ofsl.requires app.permissions.query
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_PERMISSION_NAME,QUERY_UNAVAILABLE
   */
  abstract queryStatus(permissionName: string): PermissionStatusResult;

  /**
   * 枚举当前宿主平台支持只读查询的权限名称与交互能力摘要。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_permissions.AppPermissions
   * @ofsl.public_subject app_supported_permissions
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_app_supported_permissions_list
   * @ofsl.public_method listSupportedPermissions
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端仅列出 Web 沙箱受控子集权限描述符"
   * @ofsl.thread_safe true
   * @ofsl.requires app.permissions.query
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws QUERY_UNAVAILABLE
   */
  abstract listSupportedPermissions(): SupportedPermissionsResult;
}
