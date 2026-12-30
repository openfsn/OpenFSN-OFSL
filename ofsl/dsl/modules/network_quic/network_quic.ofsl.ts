// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
// OFSL network_quic 模块受限 TS 契约：定义合规 RFC 9000/9001/9221 QUIC 客户端/服务端、流与 Datagram 接口。
/**
 * @ofsl.file.module ofsl.network_quic
 * @ofsl.file.idlModule network_quic
 * @ofsl.file.generated_core_anchor_namespace ofsl::network_quic
 * @ofsl.file.version 2.17.0
 * @ofsl.permission_definition {"id":"network.quic.accept","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.quic.close","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.quic.connect","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.quic.listen","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.quic.open","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.quic.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.quic.write","kind":"assignable_action"}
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
 * @ofsl.public_owner network_quic.IPFamilyWire
 */
export const enum IPFamilyWire {
  IPV4 = 1,
  IPV6 = 2,
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_quic.IPAddressWire
 */
export interface IPAddressWire {
  family: IPFamilyWire;
  value: string;
  scopeId: uint32 | null;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_quic.IPEndpointWire
 */
export interface IPEndpointWire {
  address: IPAddressWire;
  port: uint16;
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_quic.NetworkProviderModeWire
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
 * @ofsl.public_owner network_quic.NetworkTransportSemanticsWire
 */
export const enum NetworkTransportSemanticsWire {
  NATIVE = 1,
  REMOTE_STREAM = 2,
  REMOTE_DATAGRAM = 3,
  RELIABLE_TUNNEL = 4,
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_quic.NetworkOperationOptionsWire
 */
export interface NetworkOperationOptionsWire {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_quic.NetworkProviderIdentityWire
 */
export interface NetworkProviderIdentityWire {
  mode: NetworkProviderModeWire;
  name: string;
  version: string | null;
  capabilities: string[];
  limitations: string[];
  transportSemantics: NetworkTransportSemanticsWire | null;
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_quic.NetworkResourceStateWire
 */
export const enum NetworkResourceStateWire {
  OPEN = 1,
  DISPOSED = 2,
  FAILED = 3,
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_quic.NetworkBytesWire
 */
export type NetworkBytesWire = bytes;

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_quic.QuicConnectOptions
 * @remarks `rejectPrivateIp` 默认 true（拒绝私网/保留 IP）；受管/MiniApp 上下文不可关闭。
 */
export interface QuicConnectOptions {
  sniHostname: string | null;
  alpnProtocols: string[];
  trustRef: string | null;
  clientCertificateRef: string | null;
  clientPrivateKeyRef: string | null;
  pinnedCertSha256Hex: string | null;
  pinnedSpkiSha256Base64: string | null;
  idleTimeoutMs: uint32 | null;
  maxDatagramFrameSize: uint32 | null;
  rejectPrivateIp: boolean | null;
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_quic.QuicListenOptions
 */
export interface QuicListenOptions {
  endpoint: IPEndpointWire;
  certificateRef: string;
  privateKeyRef: string;
  clientTrustRef: string | null;
  requireClientCert: boolean | null;
  alpnProtocols: string[];
  enableAddressValidation: boolean | null;
  idleTimeoutMs: uint32 | null;
  maxConnections: uint32 | null;
  maxDatagramFrameSize: uint32 | null;
  provider: NetworkProviderModeWire | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_quic.QuicConnectionInfo
 */
export interface QuicConnectionInfo {
  local: IPEndpointWire;
  peer: IPEndpointWire;
  alpn: string;
  addressValidated: boolean;
  peerAuthenticated: boolean;
  peerCertSha256Hex: string | null;
  peerSpkiSha256Base64: string | null;
  maxDatagramPayloadBytes: uint32;
  provider: NetworkProviderIdentityWire;
  state: NetworkResourceStateWire;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_quic.QuicStreamReadResult
 */
export interface QuicStreamReadResult {
  data: NetworkBytesWire;
  fin: boolean;
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=listen destroy=listenerDispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner network_quic.QuicListener
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface QuicListenerRef {}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=connect destroy=connectionDispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner network_quic.QuicConnection
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface QuicConnectionRef {}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=openStream destroy=streamDispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner network_quic.QuicStream
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface QuicStreamRef {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器端无法访问原生 RFC 9000 UDP/QUIC 套接字" android=supported ios=supported
 */
export default abstract class NetworkQuic {
  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QUIC
   * @ofsl.public_subject quic
   * @ofsl.public_verb connect
   * @ofsl.c_symbol ofsn_quic_connect
   * @ofsl.public_method connect
   * @ofsl.generated_core_anchor ofsl::network_quic::connect
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.quic.connect
   * @ofsl.authorization_route legacy_literal
   */
  abstract connect(endpoint: IPEndpointWire, options: QuicConnectOptions): QuicConnectionRef;

  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QUIC
   * @ofsl.public_subject quic
   * @ofsl.public_verb listen
   * @ofsl.c_symbol ofsn_quic_listen
   * @ofsl.public_method listen
   * @ofsl.generated_core_anchor ofsl::network_quic::listen
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.quic.listen
   * @ofsl.authorization_route legacy_literal
   */
  abstract listen(options: QuicListenOptions): QuicListenerRef;

  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QuicListener
   * @ofsl.public_subject listener
   * @ofsl.public_verb accept
   * @ofsl.c_symbol ofsn_quic_listener_accept
   * @ofsl.public_method accept
   * @ofsl.generated_core_anchor ofsl::network_quic::accept
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.quic.accept
   * @ofsl.authorization_route legacy_literal
   */
  abstract accept(listener: QuicListenerRef, timeoutMs: uint32 | null): QuicConnectionRef;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QuicConnection
   * @ofsl.public_subject connection
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_quic_connection_info
   * @ofsl.public_method info
   * @ofsl.generated_core_anchor ofsl::network_quic::getConnectionInfo
   * @ofsl.thread_safe true
   * @ofsl.throws NOT_INITIALIZED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.quic.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract getConnectionInfo(connection: QuicConnectionRef): QuicConnectionInfo;

  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QuicConnection
   * @ofsl.public_subject stream
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_quic_stream_open
   * @ofsl.public_method openStream
   * @ofsl.generated_core_anchor ofsl::network_quic::openStream
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.quic.open
   * @ofsl.authorization_route legacy_literal
   */
  abstract openStream(connection: QuicConnectionRef, bidirectional: boolean): QuicStreamRef;

  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QuicConnection
   * @ofsl.public_subject stream
   * @ofsl.public_verb accept
   * @ofsl.c_symbol ofsn_quic_stream_accept
   * @ofsl.public_method acceptStream
   * @ofsl.generated_core_anchor ofsl::network_quic::acceptStream
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.quic.accept
   * @ofsl.authorization_route legacy_literal
   */
  abstract acceptStream(connection: QuicConnectionRef, timeoutMs: uint32 | null): QuicStreamRef;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QuicStream
   * @ofsl.public_subject stream
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_quic_stream_read
   * @ofsl.public_method read
   * @ofsl.generated_core_anchor ofsl::network_quic::streamRead
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.quic.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract streamRead(stream: QuicStreamRef, maxBytes: uint32, timeoutMs: uint32 | null): QuicStreamReadResult;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QuicStream
   * @ofsl.public_subject stream
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_quic_stream_write
   * @ofsl.public_method write
   * @ofsl.generated_core_anchor ofsl::network_quic::streamWrite
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.quic.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract streamWrite(stream: QuicStreamRef, data: NetworkBytesWire, fin: boolean, timeoutMs: uint32 | null): uint32;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QuicStream
   * @ofsl.c_symbol ofsn_quic_stream_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::network_quic::streamDispose
   * @ofsl.thread_safe true
   * @ofsl.authorization_route legacy_literal
   */
  abstract streamDispose(stream: QuicStreamRef): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QuicConnection
   * @ofsl.public_subject datagram
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_quic_datagram_write
   * @ofsl.public_method sendDatagram
   * @ofsl.generated_core_anchor ofsl::network_quic::sendDatagram
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.quic.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract sendDatagram(connection: QuicConnectionRef, data: NetworkBytesWire): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QuicConnection
   * @ofsl.public_subject datagram
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_quic_datagram_read
   * @ofsl.public_method receiveDatagram
   * @ofsl.generated_core_anchor ofsl::network_quic::receiveDatagram
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.quic.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract receiveDatagram(connection: QuicConnectionRef, timeoutMs: uint32 | null): NetworkBytesWire;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QuicConnection
   * @ofsl.public_subject connection
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_quic_connection_close
   * @ofsl.public_method close
   * @ofsl.generated_core_anchor ofsl::network_quic::connectionClose
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.quic.close
   * @ofsl.authorization_route legacy_literal
   */
  abstract connectionClose(connection: QuicConnectionRef, appErrorCode: uint64, reason: string | null): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QuicConnection
   * @ofsl.c_symbol ofsn_quic_connection_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::network_quic::connectionDispose
   * @ofsl.thread_safe true
   * @ofsl.authorization_route legacy_literal
   */
  abstract connectionDispose(connection: QuicConnectionRef): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_quic.QuicListener
   * @ofsl.c_symbol ofsn_quic_listener_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::network_quic::listenerDispose
   * @ofsl.thread_safe true
   * @ofsl.authorization_route legacy_literal
   */
  abstract listenerDispose(listener: QuicListenerRef): void;
}
