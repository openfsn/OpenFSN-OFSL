// @aiep ofsl-network-v2-4-websocket-plan#feature/network-websocket-contract
/**
 * @ofsl.file.module ofsl.network_websocket
 * @ofsl.file.idlModule network_websocket
 * @ofsl.file.generated_core_anchor_namespace ofsl::network_websocket
 * @ofsl.file.version 2.4.0
 * @ofsl.permission_definition {"id":"network.websocket.close","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.websocket.connect","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.websocket.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.websocket.write","kind":"assignable_action"}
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
 * @ofsl.public_owner network_websocket.NetworkProviderModeWire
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
 * @ofsl.public_owner network_websocket.NetworkTransportSemanticsWire
 */
export const enum NetworkTransportSemanticsWire {
  NATIVE = 1,
  REMOTE_STREAM = 2,
  REMOTE_DATAGRAM = 3,
  RELIABLE_TUNNEL = 4,
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_websocket.NetworkOperationOptionsWire
 */
export interface NetworkOperationOptionsWire {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_websocket.NetworkProviderIdentityWire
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
 * @ofsl.public_owner network_websocket.NetworkHeaderWire
 */
export interface NetworkHeaderWire {
  name: string;
  value: string;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_websocket.NetworkHeadersWire
 */
export interface NetworkHeadersWire {
  entries: NetworkHeaderWire[];
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_websocket.NetworkBytesWire
 */
export type NetworkBytesWire = bytes;

/**
 * @ofsl.kind union
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_websocket.NetworkMessageWire
 */
export type NetworkMessageWire =
  | { kind: 'text'; text: string }
  | { kind: 'binary'; data: NetworkBytesWire };

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_websocket.WebSocketConnectionState
 */
export const enum WebSocketConnectionState {
  OPEN = 1,
  CLOSING = 2,
  CLOSED = 3,
  DISPOSED = 4,
  FAILED = 5,
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_websocket.WebSocketConnectOptions
 * @remarks `rejectPrivateIp` 默认 true（拒绝私网/保留 IP）；受管/MiniApp 上下文不可关闭。
 */
export interface WebSocketConnectOptions {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
  headers: NetworkHeadersWire | null;
  subprotocols: string[];
  maxMessageBytes: uint64 | null;
  trustRef: string | null;
  clientCertificateRef: string | null;
  clientPrivateKeyRef: string | null;
  pinnedCertSha256Hex: string | null;
  pinnedSpkiSha256Base64: string | null;
  connectAddress: string | null;
  sniHostname: string | null;
  rejectPrivateIp: boolean | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_websocket.WebSocketReadOptions
 */
export interface WebSocketReadOptions {
  timeoutMs: uint32 | null;
  maxMessageBytes: uint64 | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_websocket.WebSocketConnectionInfo
 */
export interface WebSocketConnectionInfo {
  url: string;
  provider: NetworkProviderIdentityWire;
  subprotocol: string | null;
  state: WebSocketConnectionState;
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=connect destroy=dispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner network_websocket.WebSocketConnection
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface WebSocketConnectionRef {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=gateway web_reason="浏览器端 WebSocket 受安全上下文与网关代理约束，不支持原生任意握手头" android=supported ios=supported
 */
export default abstract class NetworkWebsocket {
  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_websocket.WebSocket
   * @ofsl.public_subject websocket
   * @ofsl.public_verb connect
   * @ofsl.c_symbol ofsn_websocket_connect
   * @ofsl.public_method connect
   * @ofsl.generated_core_anchor ofsl::network_websocket::connect
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.websocket.connect
   * @ofsl.authorization_route legacy_literal
   */
  abstract connect(url: string, options: WebSocketConnectOptions | null): WebSocketConnectionRef;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_websocket.WebSocketConnection
   * @ofsl.public_subject connection
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_websocket_connection_read
   * @ofsl.public_method read
   * @ofsl.generated_core_anchor ofsl::network_websocket::read
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.websocket.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract read(connection: WebSocketConnectionRef, options: WebSocketReadOptions | null): NetworkMessageWire;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_websocket.WebSocketConnection
   * @ofsl.public_subject connection
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_websocket_connection_write
   * @ofsl.public_method write
   * @ofsl.generated_core_anchor ofsl::network_websocket::write
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.websocket.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract write(connection: WebSocketConnectionRef, message: NetworkMessageWire, options: NetworkOperationOptionsWire | null): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_websocket.WebSocketConnection
   * @ofsl.public_subject connection
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_websocket_connection_info
   * @ofsl.public_method info
   * @ofsl.generated_core_anchor ofsl::network_websocket::info
   * @ofsl.thread_safe true
   * @ofsl.throws NOT_INITIALIZED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.websocket.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract info(connection: WebSocketConnectionRef): WebSocketConnectionInfo;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_websocket.WebSocketConnection
   * @ofsl.public_subject connection
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_websocket_connection_close
   * @ofsl.public_method close
   * @ofsl.generated_core_anchor ofsl::network_websocket::close
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.websocket.close
   * @ofsl.authorization_route legacy_literal
   */
  abstract close(connection: WebSocketConnectionRef, code: uint16 | null, reason: string | null): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_websocket.WebSocketConnection
   * @ofsl.c_symbol ofsn_websocket_connection_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::network_websocket::dispose
   * @ofsl.thread_safe true
   * @ofsl.authorization_route legacy_literal
   */
  abstract dispose(connection: WebSocketConnectionRef): void;
}
