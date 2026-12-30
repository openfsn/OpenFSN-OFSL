// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-tcp-unit
/**
 * @ofsl.file.module ofsl.network_tcp
 * @ofsl.file.idlModule network_tcp
 * @ofsl.file.generated_core_anchor_namespace ofsl::network_tcp
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"network.tcp.configure","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.tcp.connect","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.tcp.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.tcp.write","kind":"assignable_action"}
 * @ofsl.error INVALID_ARG 1
 * @ofsl.error NOT_INITIALIZED 2
 * @ofsl.error NOT_SUPPORTED 3
 * @ofsl.error RESOURCE_EXHAUSTED 4
 * @ofsl.error BUSY 5
 * @ofsl.error TIMEOUT 6
 * @ofsl.error PERMISSION_DENIED 7
 * @ofsl.error INTERNAL 8
 */

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_tcp.IPFamilyWire
 */
export const enum IPFamilyWire {
  IPV4 = 1,
  IPV6 = 2,
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_tcp.IPAddressWire
 */
export interface IPAddressWire {
  family: IPFamilyWire;
  value: string;
  scopeId: uint32 | null;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_tcp.IPEndpointWire
 */
export interface IPEndpointWire {
  address: IPAddressWire;
  port: uint16;
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_tcp.NetworkProviderModeWire
 */
export const enum NetworkProviderModeWire {
  AUTO = 1,
  NATIVE = 2,
  BROWSER = 3,
  HOST_BRIDGE = 4,
  DIRECT = 5,
  WEBTRANSPORT_GATEWAY = 6,
  WEBSOCKET_GATEWAY = 7,
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_tcp.NetworkTransportSemanticsWire
 */
export const enum NetworkTransportSemanticsWire {
  NATIVE = 1,
  REMOTE_STREAM = 2,
  REMOTE_DATAGRAM = 3,
  RELIABLE_TUNNEL = 4,
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_tcp.NetworkOperationOptionsWire
 */
export interface NetworkOperationOptionsWire {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_tcp.NetworkProviderIdentityWire
 */
export interface NetworkProviderIdentityWire {
  mode: NetworkProviderModeWire;
  name: string;
  version: string | null;
  capabilities: string[];
  limitations: string[];
  transportSemantics: NetworkTransportSemanticsWire | null;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_tcp.NetworkBytesWire
 */
export type NetworkBytesWire = bytes;

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_tcp.NetworkResourceStateWire
 */
export const enum NetworkResourceStateWire {
  OPEN = 1,
  DISPOSED = 2,
  FAILED = 3,
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_tcp.TCPConnectOptions
 * @remarks `rejectPrivateIp` 默认 true（拒绝私网/保留 IP）；受管/MiniApp 上下文不可关闭。
 */
export interface TCPConnectOptions {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
  noDelay: boolean | null;
  keepAliveMs: uint32 | null;
  enableTls: boolean | null;
  sniHostname: string | null;
  trustRef: string | null;
  clientCertificateRef: string | null;
  clientPrivateKeyRef: string | null;
  pinnedCertSha256Hex: string | null;
  pinnedSpkiSha256Base64: string | null;
  alpnProtocols: string[] | null;
  udsPath: string | null;
  rejectPrivateIp: boolean | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_tcp.TCPSocketInfo
 */
export interface TCPSocketInfo {
  local: IPEndpointWire;
  peer: IPEndpointWire;
  provider: NetworkProviderIdentityWire;
  state: NetworkResourceStateWire;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_tcp.TCPSocketTuneOptions
 */
export interface TCPSocketTuneOptions {
  noDelay: boolean | null;
  keepAliveMs: uint32 | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_tcp.TCPLocalProfileOptions
 */
export interface TCPLocalProfileOptions {
  profileId: string;
  timeoutMs: uint32 | null;
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=connect destroy=dispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner network_tcp.TCPSocket
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface TCPSocketRef {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止裸 TCP Socket 连接与收发" android=supported ios=supported
 */
export default abstract class NetworkTcp {
  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tcp.TCP
   * @ofsl.public_subject tcp
   * @ofsl.public_verb connect
   * @ofsl.c_symbol ofsn_tcp_connect
   * @ofsl.public_method connect
   * @ofsl.generated_core_anchor ofsl::network_tcp::connect
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.tcp.connect
   * @ofsl.authorization_route legacy_literal
   */
  abstract connect(endpoint: IPEndpointWire, options: TCPConnectOptions | null): TCPSocketRef;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tcp.TCPSocket
   * @ofsl.public_subject socket
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_tcp_socket_read
   * @ofsl.public_method read
   * @ofsl.generated_core_anchor ofsl::network_tcp::read
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.tcp.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract read(socket: TCPSocketRef, maxBytes: uint32, options: NetworkOperationOptionsWire | null): NetworkBytesWire;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tcp.TCPSocket
   * @ofsl.public_subject socket
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_tcp_socket_write
   * @ofsl.public_method write
   * @ofsl.generated_core_anchor ofsl::network_tcp::write
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.tcp.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract write(socket: TCPSocketRef, data: NetworkBytesWire, options: NetworkOperationOptionsWire | null): uint64;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tcp.TCPSocket
   * @ofsl.public_subject socket
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_tcp_socket_info
   * @ofsl.public_method info
   * @ofsl.generated_core_anchor ofsl::network_tcp::info
   * @ofsl.thread_safe true
   * @ofsl.throws NOT_INITIALIZED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.tcp.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract info(socket: TCPSocketRef): TCPSocketInfo;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tcp.TCPSocket
   * @ofsl.c_symbol ofsn_tcp_socket_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::network_tcp::dispose
   * @ofsl.thread_safe true
   * @ofsl.authorization_route legacy_literal
   */
  abstract dispose(socket: TCPSocketRef): void;

  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tcp.TCP
   * @ofsl.public_subject local_profile
   * @ofsl.public_verb connect
   * @ofsl.c_symbol ofsn_tcp_local_profile_connect
   * @ofsl.public_method connectLocalProfile
   * @ofsl.generated_core_anchor ofsl::network_tcp::connectLocalProfile
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止连接本地预注册 UDS/Named Pipe profile" android=supported ios=supported
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.tcp.connect
   * @ofsl.authorization_route legacy_literal
   */
  abstract connectLocalProfile(profile: TCPLocalProfileOptions): TCPSocketRef;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tcp.TCPSocket
   * @ofsl.public_subject socket
   * @ofsl.public_verb configure
   * @ofsl.c_symbol ofsn_tcp_socket_configure
   * @ofsl.public_method configure
   * @ofsl.generated_core_anchor ofsl::network_tcp::configure
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止配置裸 TCP Socket 选项" android=supported ios=supported
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.tcp.configure
   * @ofsl.authorization_route legacy_literal
   */
  abstract configure(socket: TCPSocketRef, options: TCPSocketTuneOptions): void;
}
