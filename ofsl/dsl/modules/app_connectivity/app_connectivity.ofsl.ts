// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
/**
 * 应用网络连接状态与脱敏代理决议契约单元（严禁返回代理凭据 username/password，遵守 SEC-05/SEC-35）。
 * @ofsl.file.module ofsl.app_connectivity
 * @ofsl.file.idlModule app_connectivity
 * @ofsl.file.generated_core_anchor_namespace ofsl::app_connectivity
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"app.connectivity.read","kind":"assignable_action"}
 * @ofsl.error CONNECTIVITY_UNAVAILABLE 1
 * @ofsl.error INVALID_TARGET_URL 2
 * @ofsl.error PROXY_RESOLUTION_FAILED 3
 */

/**
 * 网络连通性整体状态枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_connectivity.NetworkConnectivityState
 */
export const enum NetworkConnectivityState {
  ONLINE = 1,
  OFFLINE = 2,
  METERED = 3,
  RESTRICTED = 4,
}

/**
 * 当前主网络传输介质类别枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_connectivity.NetworkTransportKind
 */
export const enum NetworkTransportKind {
  ETHERNET = 1,
  WIFI = 2,
  CELLULAR = 3,
  LOOPBACK = 4,
  UNKNOWN = 5,
}

/**
 * 系统代理协议模式枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_connectivity.ProxyMode
 */
export const enum ProxyMode {
  DIRECT = 1,
  HTTP = 2,
  HTTPS = 3,
  SOCKS5 = 4,
}

/**
 * 网络连通性与计费/代理存在状态快照。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_connectivity.NetworkStatus
 */
export interface NetworkStatus {
  state: NetworkConnectivityState;
  transportKind: NetworkTransportKind;
  isMetered: boolean;
  hasProxy: boolean;
}

/**
 * 面向目标 URL 的脱敏代理决议结果（严禁包含 username/password，显式标明是否剥离凭据）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_connectivity.ProxyResolution
 */
export interface ProxyResolution {
  mode: ProxyMode;
  host: string | null;
  port: uint32 | null;
  credentialsStripped: boolean;
  bypassMatched: boolean;
}

/**
 * 应用网络连接状态查询与系统代理脱敏决议服务。
 * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器沙箱无法读取操作系统代理配置表，代理决议恒返回 DIRECT，连通性仅反映在线降级态"
 */
export default abstract class AppConnectivity {
  /**
   * 查询当前设备网络连通性状态、主传输介质类别、是否计费及是否配置系统代理。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_connectivity.AppConnectivity
   * @ofsl.public_subject app_network_status
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_app_network_status_get
   * @ofsl.public_method getNetworkStatus
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端无法精确区分底层以太网或企业代理配置，仅返回降级连通摘要"
   * @ofsl.thread_safe true
   * @ofsl.requires app.connectivity.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CONNECTIVITY_UNAVAILABLE
   */
  abstract getNetworkStatus(): NetworkStatus;

  /**
   * 为指定目标 URL 解析系统代理配置并强制剥离任何 user:pass@ 凭据信息（SEC-05/SEC-35）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_connectivity.AppConnectivity
   * @ofsl.public_subject app_proxy
   * @ofsl.public_verb resolve
   * @ofsl.c_symbol ofsn_app_proxy_resolve
   * @ofsl.public_method resolveProxy
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器由宿主内核透明管理代理，沙箱侧恒返回 DIRECT 脱敏决议"
   * @ofsl.thread_safe true
   * @ofsl.requires app.connectivity.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CONNECTIVITY_UNAVAILABLE,INVALID_TARGET_URL,PROXY_RESOLUTION_FAILED
   */
  abstract resolveProxy(targetUrl: string): ProxyResolution;
}
