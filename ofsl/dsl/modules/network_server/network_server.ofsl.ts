// @aiep ofsl-network-v2-5-server-gateway-plan#feature/network-server-contract
/**
 * @ofsl.file.module ofsl.network_server
 * @ofsl.file.idlModule network_server
 * @ofsl.file.generated_core_anchor_namespace ofsl::network_server
 * @ofsl.file.version 2.5.0
 * @ofsl.permission_definition {"id":"network.server.accept","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.server.close","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.server.listen","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.server.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.server.write","kind":"assignable_action"}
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
 * @ofsl.public_owner network_server.IPFamilyWire
 */
export const enum IPFamilyWire {
  IPV4 = 1,
  IPV6 = 2,
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_server.IPAddressWire
 */
export interface IPAddressWire {
  family: IPFamilyWire;
  value: string;
  scopeId: uint32 | null;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_server.IPEndpointWire
 */
export interface IPEndpointWire {
  address: IPAddressWire;
  port: uint16;
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_server.NetworkProviderModeWire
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
 * @ofsl.public_owner network_server.NetworkTransportSemanticsWire
 */
export const enum NetworkTransportSemanticsWire {
  NATIVE = 1,
  REMOTE_STREAM = 2,
  REMOTE_DATAGRAM = 3,
  RELIABLE_TUNNEL = 4,
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_server.NetworkOperationOptionsWire
 */
export interface NetworkOperationOptionsWire {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_server.NetworkProviderIdentityWire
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
 * @ofsl.public_owner network_server.NetworkHeaderWire
 */
export interface NetworkHeaderWire {
  name: string;
  value: string;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_server.NetworkHeadersWire
 */
export interface NetworkHeadersWire {
  entries: NetworkHeaderWire[];
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_server.NetworkBytesWire
 */
export type NetworkBytesWire = bytes;

/**
 * @ofsl.kind union
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_server.NetworkMessageWire
 */
export type NetworkMessageWire =
  | { kind: 'text'; text: string }
  | { kind: 'binary'; data: NetworkBytesWire };

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkServerProtocol
 */
export const enum NetworkServerProtocol {
  TCP = 1,
  HTTP = 2,
  WEBSOCKET = 3,
  HTTP2 = 4,
  HTTP3 = 5,
  UDS = 6,
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkServerPlacement
 */
export const enum NetworkServerPlacement {
  LOCAL = 1,
  GATEWAY = 2,
  AUTO = 3,
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.ServerTLSMode
 */
export const enum ServerTLSMode {
  DISABLED = 1,
  TERMINATE = 2,
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkListenerState
 */
export const enum NetworkListenerState {
  LISTENING = 1,
  DISPOSED = 2,
  FAILED = 3,
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkSessionState
 */
export const enum NetworkSessionState {
  OPEN = 1,
  CLOSING = 2,
  CLOSED = 3,
  DISPOSED = 4,
  FAILED = 5,
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.ServerTLSOptions
 */
export interface ServerTLSOptions {
  mode: ServerTLSMode;
  certificateRef: string | null;
  privateKeyRef: string | null;
  clientTrustRef: string | null;
  requireClientCert: boolean | null;
  alpnProtocols: string[] | null;
  enableHttp2: boolean | null;
  enableHttp3: boolean | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkServerLimits
 */
export interface NetworkServerLimits {
  maxSessions: uint32 | null;
  maxFrameBytes: uint64 | null;
  idleTimeoutMs: uint32 | null;
  acceptTimeoutMs: uint32 | null;
  headerTimeoutMs: uint32 | null;
  bodyTimeoutMs: uint32 | null;
  keepAliveTimeoutMs: uint32 | null;
  maxRequestsPerConnection: uint32 | null;
  maxHeaderBytes: uint32 | null;
  maxBodyBytes: uint64 | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkListenOptions
 */
export interface NetworkListenOptions {
  protocol: NetworkServerProtocol;
  endpoint: IPEndpointWire;
  placement: NetworkServerPlacement | null;
  tls: ServerTLSOptions | null;
  provider: NetworkProviderModeWire | null;
  limits: NetworkServerLimits | null;
  udsPath: string | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkListenerInfo
 */
export interface NetworkListenerInfo {
  protocol: NetworkServerProtocol;
  endpoint: IPEndpointWire;
  requestedPlacement: NetworkServerPlacement;
  actualPlacement: NetworkServerPlacement;
  provider: NetworkProviderIdentityWire;
  state: NetworkListenerState;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkServerReadOptions
 */
export interface NetworkServerReadOptions {
  maxBytes: uint32;
  timeoutMs: uint32 | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkSessionInfo
 */
export interface NetworkSessionInfo {
  protocol: NetworkServerProtocol;
  peer: IPEndpointWire;
  local: IPEndpointWire;
  placement: NetworkServerPlacement;
  provider: NetworkProviderIdentityWire;
  state: NetworkSessionState;
}

/**
 * @ofsl.kind union
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkServerFrame
 */
export type NetworkServerFrame =
  | { kind: 'tcp'; data: NetworkBytesWire; end: boolean }
  | { kind: 'http_request'; requestId: string; method: string; target: string; headers: NetworkHeadersWire; data: NetworkBytesWire; end: boolean }
  | { kind: 'http_response'; requestId: string; status: uint16; headers: NetworkHeadersWire; data: NetworkBytesWire; end: boolean }
  | { kind: 'websocket'; message: NetworkMessageWire };

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkHTTPRequest
 */
export interface NetworkHTTPRequest {
  requestId: string;
  method: string;
  target: string;
  headers: NetworkHeadersWire;
  body: NetworkBytesWire;
  rangeHeader: string | null;
  remote: IPEndpointWire;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkHTTPResponse
 */
export interface NetworkHTTPResponse {
  requestId: string;
  status: uint16;
  headers: NetworkHeadersWire | null;
  body: NetworkBytesWire;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkStaticProfileRequest
 */
export interface NetworkStaticProfileRequest {
  requestId: string;
  profileId: string;
  requestPath: string;
  rangeHeader: string | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_server.NetworkSSEEvent
 */
export interface NetworkSSEEvent {
  requestId: string;
  event: string | null;
  id: string | null;
  data: string;
  retryMs: uint32 | null;
  end: boolean;
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=listen destroy=listenerDispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner network_server.NetworkListener
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface NetworkListenerRef {}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=accept destroy=sessionDispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner network_server.NetworkSession
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface NetworkSessionRef {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=gateway web_reason="浏览器端不支持本地端口监听，仅可通过网关代理模式接入" android=degraded android_reason="Android 后台进程监听受系统省电策略限制，仅限前台本地回环或受管场景" ios=degraded ios_reason="iOS 应用切入后台后挂起监听套接字，仅限前台本地回环或受管场景"
 */
export default abstract class NetworkServer {
  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.Server
   * @ofsl.public_subject server
   * @ofsl.public_verb listen
   * @ofsl.c_symbol ofsn_server_listen
   * @ofsl.public_method listen
   * @ofsl.generated_core_anchor ofsl::network_server::listen
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=gateway web_reason="浏览器端 Server.listen 仅支持网关模式，禁止 Local 本地监听" android=degraded android_reason="Android 后台进程监听受系统省电策略限制，仅限前台本地回环或受管场景" ios=degraded ios_reason="iOS 应用切入后台后挂起监听套接字，仅限前台本地回环或受管场景"
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.server.listen
   * @ofsl.authorization_route legacy_literal
   */
  abstract listen(options: NetworkListenOptions): NetworkListenerRef;

  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkListener
   * @ofsl.public_subject listener
   * @ofsl.public_verb accept
   * @ofsl.c_symbol ofsn_server_listener_accept
   * @ofsl.public_method accept
   * @ofsl.generated_core_anchor ofsl::network_server::accept
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.server.accept
   * @ofsl.authorization_route legacy_literal
   */
  abstract accept(listener: NetworkListenerRef, options: NetworkOperationOptionsWire | null): NetworkSessionRef;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkListener
   * @ofsl.public_subject listener
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_server_listener_info
   * @ofsl.public_method info
   * @ofsl.generated_core_anchor ofsl::network_server::listenerInfo
   * @ofsl.thread_safe true
   * @ofsl.throws NOT_INITIALIZED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.server.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract listenerInfo(listener: NetworkListenerRef): NetworkListenerInfo;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkSession
   * @ofsl.public_subject session
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_server_session_read
   * @ofsl.public_method read
   * @ofsl.generated_core_anchor ofsl::network_server::read
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.server.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract read(session: NetworkSessionRef, options: NetworkServerReadOptions): NetworkServerFrame;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkSession
   * @ofsl.public_subject session
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_server_session_write
   * @ofsl.public_method write
   * @ofsl.generated_core_anchor ofsl::network_server::write
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.server.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract write(session: NetworkSessionRef, frame: NetworkServerFrame, options: NetworkOperationOptionsWire | null): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkSession
   * @ofsl.public_subject session
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_server_session_info
   * @ofsl.public_method info
   * @ofsl.generated_core_anchor ofsl::network_server::sessionInfo
   * @ofsl.thread_safe true
   * @ofsl.throws NOT_INITIALIZED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.server.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract sessionInfo(session: NetworkSessionRef): NetworkSessionInfo;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkSession
   * @ofsl.public_subject session
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_server_session_close
   * @ofsl.public_method close
   * @ofsl.generated_core_anchor ofsl::network_server::close
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.server.close
   * @ofsl.authorization_route legacy_literal
   */
  abstract close(session: NetworkSessionRef, code: uint16 | null, reason: string | null): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkListener
   * @ofsl.c_symbol ofsn_server_listener_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::network_server::listenerDispose
   * @ofsl.thread_safe true
   * @ofsl.authorization_route legacy_literal
   */
  abstract listenerDispose(listener: NetworkListenerRef): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkSession
   * @ofsl.c_symbol ofsn_server_session_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::network_server::sessionDispose
   * @ofsl.thread_safe true
   * @ofsl.authorization_route legacy_literal
   */
  abstract sessionDispose(session: NetworkSessionRef): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkListener
   * @ofsl.public_subject request
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_server_request_read
   * @ofsl.public_method nextRequest
   * @ofsl.generated_core_anchor ofsl::network_server::nextRequest
   * @ofsl.async true
   * @ofsl.async_payload_max_bytes 16777216
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=gateway web_reason="浏览器端 Server 仅通过网关代理接收 HTTP 请求" android=degraded android_reason="Android 后台进程监听受系统省电策略限制，仅限前台本地回环或受管场景" ios=degraded ios_reason="iOS 应用切入后台后挂起监听套接字，仅限前台本地回环或受管场景"
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.server.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract nextRequest(listener: NetworkListenerRef, options: NetworkServerReadOptions): NetworkHTTPRequest;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkListener
   * @ofsl.public_subject request
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_server_request_write
   * @ofsl.public_method respond
   * @ofsl.generated_core_anchor ofsl::network_server::respond
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=gateway web_reason="浏览器端 Server 仅通过网关代理发送 HTTP 响应" android=degraded android_reason="Android 后台进程监听受系统省电策略限制，仅限前台本地回环或受管场景" ios=degraded ios_reason="iOS 应用切入后台后挂起监听套接字，仅限前台本地回环或受管场景"
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.server.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract respond(listener: NetworkListenerRef, response: NetworkHTTPResponse, options: NetworkOperationOptionsWire | null): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkListener
   * @ofsl.public_subject static_profile
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_server_static_profile_write
   * @ofsl.public_method serveStaticProfile
   * @ofsl.generated_core_anchor ofsl::network_server::serveStaticProfile
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器端不支持本地预注册 profile 静态文件托管" android=degraded android_reason="Android 后台进程监听受系统省电策略限制，仅限前台本地回环或受管场景" ios=degraded ios_reason="iOS 应用切入后台后挂起监听套接字，仅限前台本地回环或受管场景"
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.server.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract serveStaticProfile(listener: NetworkListenerRef, request: NetworkStaticProfileRequest): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkListener
   * @ofsl.public_subject sse_event
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_server_sse_event_write
   * @ofsl.public_method sendSseEvent
   * @ofsl.generated_core_anchor ofsl::network_server::sendSseEvent
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=gateway web_reason="浏览器端 Server SSE 推送仅支持网关代理模式" android=degraded android_reason="Android 后台进程监听受系统省电策略限制，仅限前台本地回环或受管场景" ios=degraded ios_reason="iOS 应用切入后台后挂起监听套接字，仅限前台本地回环或受管场景"
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.server.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract sendSseEvent(listener: NetworkListenerRef, event: NetworkSSEEvent, options: NetworkOperationOptionsWire | null): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_server.NetworkListener
   * @ofsl.public_subject listener
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_server_listener_close
   * @ofsl.public_method drain
   * @ofsl.generated_core_anchor ofsl::network_server::drain
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.server.close
   * @ofsl.authorization_route legacy_literal
   */
  abstract drain(listener: NetworkListenerRef, timeoutMs: uint32 | null): void;
}
