// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
/**
 * 应用深链安全白名单校验、受控外部打开与启动深链读取契约单元（严禁危险 Scheme、控制符与凭据泄露）。
 * @ofsl.file.module ofsl.app_deeplink
 * @ofsl.file.idlModule app_deeplink
 * @ofsl.file.generated_core_anchor_namespace ofsl::app_deeplink
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"app.deeplink.open","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"app.deeplink.read","kind":"assignable_action"}
 * @ofsl.error URI_TOO_LONG 1
 * @ofsl.error SCHEME_DENIED 2
 * @ofsl.error INVALID_URI 3
 * @ofsl.error OPEN_FAILED 4
 * @ofsl.error HEADLESS_SESSION 5
 */

/**
 * 深链白名单校验策略（默认仅放行安全白名单 Scheme，严禁 javascript/vbscript/data/file/blob/about/ms-msdt 等危险协议）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_deeplink.DeepLinkPolicy
 */
export interface DeepLinkPolicy {
  allowedSchemes: string[];
  allowedHosts: string[] | null;
  maxUriBytes: uint32 | null;
  allowCustomSchemes: boolean | null;
}

/**
 * 深链白名单校验与规范化脱敏结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_deeplink.DeepLinkValidationResult
 */
export interface DeepLinkValidationResult {
  valid: boolean;
  scheme: string | null;
  host: string | null;
  path: string | null;
  query: string | null;
  redactedUri: string | null;
  rejectedReason: string | null;
}

/**
 * 受控外部深链打开结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_deeplink.DeepLinkOpenResult
 */
export interface DeepLinkOpenResult {
  opened: boolean;
  redactedUri: string;
  scheme: string;
}

/**
 * 应用启动时捕获的脱敏初始深链信息。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_deeplink.InitialDeepLinkResult
 */
export interface InitialDeepLinkResult {
  present: boolean;
  scheme: string | null;
  host: string | null;
  path: string | null;
  redactedUri: string | null;
}

/**
 * 深链白名单校验与受控打开服务（强制先校验再打开，严禁绕过 P14）。
 * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端完整支持纯值白名单校验，外部深链唤起与启动深链受浏览器安全策略降级约束"
 */
export default abstract class AppDeeplink {
  /**
   * 纯值白名单校验深链 URI（强制拒止危险 Scheme、控制符、CRLF、超过 64 KiB 与百分号混淆，并输出脱敏 URI）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_deeplink.AppDeeplink
   * @ofsl.public_subject app_deeplink_uri
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_app_deeplink_uri_validate
   * @ofsl.public_method validateUri
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws URI_TOO_LONG,INVALID_URI
   */
  abstract validateUri(rawUri: string, policy: DeepLinkPolicy | null): DeepLinkValidationResult;

  /**
   * 经强制白名单过滤后将深链移交宿主打开（未通过 validateUri 必拒，绝不拼接 shell 命令）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_deeplink.AppDeeplink
   * @ofsl.public_subject app_deeplink_uri
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_app_deeplink_uri_open
   * @ofsl.public_method openExternal
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端外部深链唤起受用户手势及导航策略限制，默认返回降级拒绝"
   * @ofsl.thread_safe true
   * @ofsl.requires app.deeplink.open
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws URI_TOO_LONG,SCHEME_DENIED,INVALID_URI,OPEN_FAILED,HEADLESS_SESSION
   */
  abstract openExternal(rawUri: string, policy: DeepLinkPolicy | null): DeepLinkOpenResult;

  /**
   * 读取脱敏后的应用初始启动深链（不暴露未经脱敏的敏感查询凭据）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_deeplink.AppDeeplink
   * @ofsl.public_subject app_initial_deeplink
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_app_initial_deeplink_get
   * @ofsl.public_method getInitialLink
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端启动深链仅可经宿主桥接提供脱敏摘要，默认返回未提供"
   * @ofsl.thread_safe true
   * @ofsl.requires app.deeplink.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws HEADLESS_SESSION
   */
  abstract getInitialLink(): InitialDeepLinkResult;
}
