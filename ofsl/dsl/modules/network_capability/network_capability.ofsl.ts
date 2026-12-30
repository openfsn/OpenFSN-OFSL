// @aiep ofsl-network-v2-1-shared-contract-provider-plan#feature/network-v2-capability
/**
 * @ofsl.file.module ofsl.network_capability
 * @ofsl.file.idlModule network_capability
 * @ofsl.file.generated_core_anchor_namespace ofsl::network_capability
 * @ofsl.file.version 2.1.0
 * @ofsl.permission_definition {"id":"network.capability.read","kind":"assignable_action"}
 * @ofsl.error INVALID_ARG 1
 * @ofsl.error PERMISSION_DENIED 2
 * @ofsl.error INTERNAL 3
 */

/**
 * @ofsl.kind enum
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.IPFamily
 */
export const enum IPFamily {
  IPV4 = 1,
  IPV6 = 2,
}

/**
 * @ofsl.kind enum
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.NetworkProviderMode
 */
export const enum NetworkProviderMode {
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
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.NetworkTransportSemantics
 */
export const enum NetworkTransportSemantics {
  NATIVE = 1,
  REMOTE_STREAM = 2,
  REMOTE_DATAGRAM = 3,
  RELIABLE_TUNNEL = 4,
}

/**
 * @ofsl.kind enum
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.NetworkResourceState
 */
export const enum NetworkResourceState {
  OPEN = 1,
  DISPOSED = 2,
  FAILED = 3,
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.IPAddress
 */
export interface IPAddress {
  family: IPFamily;
  value: string;
  scopeId: uint32 | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.IPEndpoint
 */
export interface IPEndpoint {
  address: IPAddress;
  port: uint16;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.NetworkProviderIdentity
 */
export interface NetworkProviderIdentity {
  mode: NetworkProviderMode;
  name: string;
  version: string | null;
  capabilities: string[];
  limitations: string[];
  transportSemantics: NetworkTransportSemantics | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.NetworkOperationOptions
 */
export interface NetworkOperationOptions {
  timeoutMs: uint32 | null;
  provider: NetworkProviderMode | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.NetworkErrorInfo
 */
export interface NetworkErrorInfo {
  code: int32;
  operation: string;
  retryable: boolean;
  provider: NetworkProviderIdentity | null;
  detail: string | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.NetworkCapabilitySnapshot
 */
export interface NetworkCapabilitySnapshot {
  unit: string;
  provider: NetworkProviderIdentity;
  operations: string[];
  limitations: string[];
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.NetworkBytes
 */
export type NetworkBytes = bytes;

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.NetworkHeader
 */
export interface NetworkHeader {
  name: string;
  value: string;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.NetworkHeaders
 */
export interface NetworkHeaders {
  entries: NetworkHeader[];
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.kind union
 * @ofsl.public_owner network_capability.NetworkMessage
 */
export type NetworkMessage =
  | { kind: 'text'; text: string }
  | { kind: 'binary'; data: NetworkBytes };

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=gateway web_reason="浏览器端网络能力探测仅反映受限网关与浏览器传输模式" android=supported ios=supported
 */
export default abstract class NetworkCapability {
  /**
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_capability.Network
   * @ofsl.public_subject network_capability
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_network_capability_info
   * @ofsl.public_method info
   * @ofsl.generated_core_anchor ofsl::network_capability::info
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.capability.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract info(): NetworkCapabilitySnapshot[];
}
