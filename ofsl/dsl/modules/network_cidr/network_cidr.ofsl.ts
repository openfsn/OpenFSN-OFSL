// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
/**
 * IPv4/IPv6 CIDR 解析、包含判定、网段重叠与 SSRF 阻断表匹配契约单元（纯计算、零网络 I/O）。
 * @ofsl.file.module ofsl.network_cidr
 * @ofsl.file.idlModule network_cidr
 * @ofsl.file.generated_core_anchor_namespace ofsl::network_cidr
 * @ofsl.file.version 2.2.0
 * @ofsl.error INVALID_ARG 1
 * @ofsl.error INTERNAL 2
 */

/**
 * 规范化后的 IPv4/IPv6 CIDR 网段元信息与保留地址段分类。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_cidr.CidrInfo
 */
export interface CidrInfo {
  canonical: string;
  networkAddress: string;
  prefixLength: uint32;
  ipVersion: uint32;
  isPrivate: boolean;
  isLoopback: boolean;
  isLinkLocal: boolean;
}

/**
 * 六端全支持、零敏感权限的 CIDR 网段与 IP 阻断列表纯计算服务。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class NetworkCidr {
  /**
   * 解析并规范化 IPv4/IPv6 CIDR 表达式（兼容 IPv4-mapped IPv6 地址段判定）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_cidr.CIDR
   * @ofsl.public_subject network_cidr
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_network_cidr_parse
   * @ofsl.public_method cidrParse
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARG
   */
  abstract cidrParse(cidrText: string): CidrInfo;

  /**
   * 判断指定 IPv4/IPv6 地址是否落入目标 CIDR 网段。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_cidr.CIDR
   * @ofsl.public_subject network_cidr_address
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_network_cidr_address_query
   * @ofsl.public_method cidrContains
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARG
   */
  abstract cidrContains(cidrText: string, ipAddress: string): boolean;

  /**
   * 判断两个 CIDR 网段是否存在地址交集。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_cidr.CIDR
   * @ofsl.public_subject network_cidr_overlap
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_network_cidr_overlap_query
   * @ofsl.public_method cidrOverlaps
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARG
   */
  abstract cidrOverlaps(leftCidr: string, rightCidr: string): boolean;

  /**
   * 判断目标 IP 是否命中 CIDR/IP 阻断规则集合（支持 IPv4-mapped IPv6 穿透归一）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_cidr.CIDR
   * @ofsl.public_subject network_cidr_block_list
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_network_cidr_block_list_validate
   * @ofsl.public_method blockListMatch
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARG
   */
  abstract blockListMatch(rules: string[], ipAddress: string): boolean;
}
