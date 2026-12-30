// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-udp-unit
/**
 * @ofsl.file.module ofsl.network_udp
 * @ofsl.file.idlModule network_udp
 * @ofsl.file.generated_core_anchor_namespace ofsl::network_udp
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"network.udp.bind","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.udp.configure","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.udp.detach","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.udp.join","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.udp.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.udp.write","kind":"assignable_action"}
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
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_udp.IPFamilyWire
 */
export const enum IPFamilyWire {
  IPV4 = 1,
  IPV6 = 2,
}

/**
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_udp.IPAddressWire
 */
export interface IPAddressWire {
  family: IPFamilyWire;
  value: string;
  scopeId: uint32 | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_udp.IPEndpointWire
 */
export interface IPEndpointWire {
  address: IPAddressWire;
  port: uint16;
}

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_udp.NetworkProviderModeWire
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

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_udp.NetworkTransportSemanticsWire
 */
export const enum NetworkTransportSemanticsWire {
  NATIVE = 1,
  REMOTE_STREAM = 2,
  REMOTE_DATAGRAM = 3,
  RELIABLE_TUNNEL = 4,
}

/**
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_udp.NetworkOperationOptionsWire
 */
export interface NetworkOperationOptionsWire {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_udp.NetworkProviderIdentityWire
 */
export interface NetworkProviderIdentityWire {
  mode: NetworkProviderModeWire;
  name: string;
  version: string | null;
  capabilities: string[];
  limitations: string[];
  transportSemantics: NetworkTransportSemanticsWire | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_udp.NetworkBytesWire
 */
export type NetworkBytesWire = bytes;

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_udp.NetworkResourceStateWire
 */
export const enum NetworkResourceStateWire {
  OPEN = 1,
  DISPOSED = 2,
  FAILED = 3,
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_udp.UDPBindOptions
 */
export interface UDPBindOptions {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
  reuseAddress: boolean | null;
  broadcast: boolean | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_udp.UDPDatagram
 */
export interface UDPDatagram {
  peer: IPEndpointWire;
  payload: NetworkBytesWire;
  truncated: boolean;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_udp.UDPSocketInfo
 */
export interface UDPSocketInfo {
  local: IPEndpointWire;
  provider: NetworkProviderIdentityWire;
  state: NetworkResourceStateWire;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_udp.UDPMulticastGroup
 */
export interface UDPMulticastGroup {
  groupAddress: IPAddressWire;
  interfaceAddress: IPAddressWire | null;
  ttl: uint8 | null;
  loopback: boolean | null;
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=bind destroy=dispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner network_udp.UDPSocket
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface UDPSocketRef {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止裸 UDP 套接字绑定与数据报收发" android=supported ios=supported
 */
export default abstract class NetworkUdp {
  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_udp.UDP
   * @ofsl.public_subject udp
   * @ofsl.public_verb bind
   * @ofsl.c_symbol ofsn_udp_bind
   * @ofsl.public_method bind
   * @ofsl.generated_core_anchor ofsl::network_udp::bind
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.udp.bind
   * @ofsl.authorization_route legacy_literal
   */
  abstract bind(endpoint: IPEndpointWire, options: UDPBindOptions | null): UDPSocketRef;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_udp.UDPSocket
   * @ofsl.public_subject socket
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_udp_socket_read
   * @ofsl.public_method read
   * @ofsl.generated_core_anchor ofsl::network_udp::read
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.udp.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract read(socket: UDPSocketRef, maxBytes: uint32, options: NetworkOperationOptionsWire | null): UDPDatagram;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_udp.UDPSocket
   * @ofsl.public_subject socket
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_udp_socket_write
   * @ofsl.public_method write
   * @ofsl.generated_core_anchor ofsl::network_udp::write
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.udp.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract write(socket: UDPSocketRef, peer: IPEndpointWire, payload: NetworkBytesWire, options: NetworkOperationOptionsWire | null): uint64;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_udp.UDPSocket
   * @ofsl.public_subject socket
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_udp_socket_info
   * @ofsl.public_method info
   * @ofsl.generated_core_anchor ofsl::network_udp::info
   * @ofsl.thread_safe true
   * @ofsl.throws NOT_INITIALIZED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.udp.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract info(socket: UDPSocketRef): UDPSocketInfo;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_udp.UDPSocket
   * @ofsl.c_symbol ofsn_udp_socket_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::network_udp::dispose
   * @ofsl.thread_safe true
   * @ofsl.authorization_route legacy_literal
   */
  abstract dispose(socket: UDPSocketRef): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_udp.UDPSocket
   * @ofsl.public_subject multicast
   * @ofsl.public_verb join
   * @ofsl.c_symbol ofsn_udp_multicast_join
   * @ofsl.public_method joinMulticast
   * @ofsl.generated_core_anchor ofsl::network_udp::joinMulticast
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止加入 UDP 组播组" android=supported ios=supported
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.udp.join
   * @ofsl.authorization_route legacy_literal
   */
  abstract joinMulticast(socket: UDPSocketRef, group: UDPMulticastGroup): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_udp.UDPSocket
   * @ofsl.public_subject multicast
   * @ofsl.public_verb detach
   * @ofsl.c_symbol ofsn_udp_multicast_detach
   * @ofsl.public_method leaveMulticast
   * @ofsl.generated_core_anchor ofsl::network_udp::leaveMulticast
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止退出 UDP 组播组" android=supported ios=supported
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.udp.detach
   * @ofsl.authorization_route legacy_literal
   */
  abstract leaveMulticast(socket: UDPSocketRef, group: UDPMulticastGroup): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_udp.UDPSocket
   * @ofsl.public_subject multicast
   * @ofsl.public_verb configure
   * @ofsl.c_symbol ofsn_udp_multicast_configure
   * @ofsl.public_method configureMulticast
   * @ofsl.generated_core_anchor ofsl::network_udp::configureMulticast
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止配置 UDP 组播参数" android=supported ios=supported
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.udp.configure
   * @ofsl.authorization_route legacy_literal
   */
  abstract configureMulticast(socket: UDPSocketRef, ttl: uint8 | null, loopback: boolean | null): void;
}
