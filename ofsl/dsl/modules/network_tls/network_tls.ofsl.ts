// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
/**
 * 独立 TLS 客户端会话、STARTTLS 升级、证书固定校验与防 SSRF 重定向校验契约单元（底层复用 AWS-LC + libuv）。
 * @ofsl.file.module ofsl.network_tls
 * @ofsl.file.idlModule network_tls
 * @ofsl.file.generated_core_anchor_namespace ofsl::network_tls
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"network.tls.connect","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.tls.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.tls.write","kind":"assignable_action"}
 * @ofsl.error INVALID_ARG 1
 * @ofsl.error NOT_INITIALIZED 2
 * @ofsl.error NOT_SUPPORTED 3
 * @ofsl.error RESOURCE_EXHAUSTED 4
 * @ofsl.error BUSY 5
 * @ofsl.error TIMEOUT 6
 * @ofsl.error PERMISSION_DENIED 7
 * @ofsl.error INTERNAL 8
 */

/**
 * 独立 TLS 连接配置项（默认强制 TLS 1.2+、证书链与主机名校验、私网 SSRF 阻断）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_tls.TlsConnectOptions
 */
export interface TlsConnectOptions {
  host: string;
  port: uint32;
  serverName: string;
  alpnProtocols: string[];
  caBundlePem: string;
  pinnedSha256List: string[];
  blockedCidrs: string[];
  allowPrivateIp: boolean;
  startTlsBannerPrefix: string;
  timeoutMs: uint32;
}

/**
 * 已建立 TLS 会话的协议版本、密码套件、ALPN 与对端证书摘要信息。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_tls.TlsSessionInfo
 */
export interface TlsSessionInfo {
  protocolVersion: string;
  cipherSuite: string;
  negotiatedAlpn: string;
  peerSha256Hex: string;
  peerIp: string;
  startTlsUpgraded: boolean;
}

/**
 * 线性化独立 TLS 会话句柄。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=tlsConnect destroy=tlsClose ownerCleanup=tlsOwnerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner network_tls.TlsSession
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface TlsSession {}

/**
 * 独立 TLS 会话、STARTTLS 与重定向 SSRF 校验契约服务（Native 五端支持，Web 仅支持纯值重定向校验）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止建立原生独立 TLS Socket 与 STARTTLS 会话" android=supported ios=supported
 */
export default abstract class NetworkTls {
  /**
   * 建立独立 TLS 客户端会话（执行 DNS 解析、私网 CIDR 阻断、TLS 握手与可选公钥指纹校验）。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tls.TLS
   * @ofsl.public_subject tls
   * @ofsl.public_verb connect
   * @ofsl.c_symbol ofsn_tls_connect
   * @ofsl.public_method tlsConnect
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止建立原生独立 TLS 连接" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires network.tls.connect
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   */
  abstract tlsConnect(options: TlsConnectOptions): TlsSession;

  /**
   * 查询已建立 TLS 会话的协商协议、套件、ALPN 与对端证书 SHA-256 指纹。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tls.TlsSession
   * @ofsl.public_subject session
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_tls_session_info
   * @ofsl.public_method tlsGetInfo
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱不支持原生独立 TLS 会话查询" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires network.tls.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NOT_INITIALIZED,PERMISSION_DENIED,INTERNAL
   */
  abstract tlsGetInfo(session: TlsSession): TlsSessionInfo;

  /**
   * 向已建立 TLS 会话写入加密应用载荷，返回实际写入字节数。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tls.TlsSession
   * @ofsl.public_subject session
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_tls_session_write
   * @ofsl.public_method tlsWrite
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止原生独立 TLS 写入" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires network.tls.write
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   */
  abstract tlsWrite(session: TlsSession, data: Uint8Array): uint64;

  /**
   * 从已建立 TLS 会话读取有界解密应用字节。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tls.TlsSession
   * @ofsl.public_subject session
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_tls_session_read
   * @ofsl.public_method tlsRead
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止原生独立 TLS 读取" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires network.tls.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   */
  abstract tlsRead(session: TlsSession, maxBytes: uint64): Uint8Array;

  /**
   * 在已建立的明文前置会话上执行显式 STARTTLS 握手升级并返回最新 TLS 会话信息。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tls.TlsSession
   * @ofsl.public_subject session
   * @ofsl.public_verb connect
   * @ofsl.c_symbol ofsn_tls_session_connect
   * @ofsl.public_method tlsUpgradeStartTls
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止原生 STARTTLS 协议升级" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires network.tls.connect
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,TIMEOUT,PERMISSION_DENIED,INTERNAL
   */
  abstract tlsUpgradeStartTls(session: TlsSession, serverName: string): TlsSessionInfo;

  /**
   * 关闭并销毁独立 TLS 会话句柄（幂等）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tls.TlsSession
   * @ofsl.c_symbol ofsn_tls_session_destroy
   * @ofsl.public_method dispose
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱无原生 TLS 会话句柄可关闭" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract tlsClose(session: TlsSession): void;

  /**
   * 宿主实例退出时统一清理残留独立 TLS 会话句柄。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner network_tls.TlsSession
   * @ofsl.public_subject network_tls_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_network_tls_owner_cleanup
   * @ofsl.public_method tlsOwnerCleanup
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器端无原生 TLS 句柄归属清理状态" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract tlsOwnerCleanup(): void;

  /**
   * 纯值校验 HTTP/HTTPS 重定向目标 URL 是否违反私网地址与自定义 CIDR 阻断表（防 SSRF）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tls.TLS
   * @ofsl.public_subject network_tls_redirect
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_network_tls_redirect_validate
   * @ofsl.public_method validateRedirectTarget
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARG
   */
  abstract validateRedirectTarget(
    targetUrl: string,
    blockedCidrs: string[],
    allowPrivateIp: boolean,
  ): boolean;
}
