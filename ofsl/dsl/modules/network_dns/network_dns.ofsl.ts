// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-dns-unit
/**
 * @ofsl.file.module ofsl.network_dns
 * @ofsl.file.idlModule network_dns
 * @ofsl.file.generated_core_anchor_namespace ofsl::network_dns
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"network.dns.resolve","kind":"assignable_action"}
 * @ofsl.error INVALID_ARG 1
 * @ofsl.error NOT_SUPPORTED 2
 * @ofsl.error TIMEOUT 3
 * @ofsl.error PERMISSION_DENIED 4
 * @ofsl.error INTERNAL 5
 */

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_dns.IPFamilyWire
 */
export const enum IPFamilyWire {
  IPV4 = 1,
  IPV6 = 2,
}

/**
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_dns.IPAddressWire
 */
export interface IPAddressWire {
  family: IPFamilyWire;
  value: string;
  scopeId: uint32 | null;
}

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_dns.NetworkProviderModeWire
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
 * @ofsl.public_owner network_dns.NetworkTransportSemanticsWire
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
 * @ofsl.public_owner network_dns.NetworkOperationOptionsWire
 */
export interface NetworkOperationOptionsWire {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_dns.NetworkProviderIdentityWire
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
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_dns.DNSAddressFamily
 */
export const enum DNSAddressFamily {
  ANY = 1,
  IPV4 = 2,
  IPV6 = 3,
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_dns.DNSResolveOptions
 */
export interface DNSResolveOptions {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
  family: DNSAddressFamily | null;
  maxResults: uint16 | null;
}

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_dns.DNSRecordType
 */
export const enum DNSRecordType {
  CNAME = 1,
  TXT = 2,
  SRV = 3,
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_dns.DNSRecordQueryOptions
 */
export interface DNSRecordQueryOptions {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
  maxResults: uint16 | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_dns.DNSRecord
 */
export interface DNSRecord {
  recordType: DNSRecordType;
  name: string;
  ttl: uint32;
  target: string | null;
  texts: string[] | null;
  priority: uint16 | null;
  weight: uint16 | null;
  port: uint16 | null;
}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止直接发起底层 DNS 解析查询" android=supported ios=supported
 */
export default abstract class NetworkDns {
  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_dns.DNS
   * @ofsl.public_subject dns
   * @ofsl.public_verb resolve
   * @ofsl.c_symbol ofsn_dns_resolve
   * @ofsl.public_method resolve
   * @ofsl.generated_core_anchor ofsl::network_dns::resolve
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.dns.resolve
   * @ofsl.authorization_route legacy_literal
   */
  abstract resolve(hostname: string, options: DNSResolveOptions | null): IPAddressWire[];

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_dns.DNS
   * @ofsl.public_subject dns_record
   * @ofsl.public_verb resolve
   * @ofsl.c_symbol ofsn_dns_record_resolve
   * @ofsl.public_method resolveRecords
   * @ofsl.generated_core_anchor ofsl::network_dns::resolveRecords
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止直接查询 DNS CNAME/TXT/SRV 记录" android=supported ios=supported
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.dns.resolve
   * @ofsl.authorization_route legacy_literal
   */
  abstract resolveRecords(hostname: string, recordType: DNSRecordType, options: DNSRecordQueryOptions | null): DNSRecord[];
}
