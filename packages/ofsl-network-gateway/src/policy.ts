// Gateway 策略与参数校验：必须独立重做授权、目标allowlist、配额与 SSRF 地址防护。
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';

// WHY：Gateway 必须独立重做授权、目标与地址校验，不能信任客户端已经通过的 SDK 权限。

const PROTOCOL_VERSION = 'ofsl-network-gateway/1';
const GATEWAY_PACKAGE_VERSION = readGatewayPackageVersion();
const TRANSPORTS = new Set(['websocket']);
const LISTENER_PROTOCOLS = new Set(['tcp', 'http', 'websocket']);

/**
 * 从本包 package.json 读取唯一权威版本号，避免源码重复硬编码。
 */
function readGatewayPackageVersion(): string {
  const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  const match = /"version"\s*:\s*"([^"]+)"/u.exec(raw);
  if (!match?.[1]) {
    throw new Error('@openfsn/ofsl-network-gateway package.json 缺少合法 version 字段');
  }
  return match[1];
}

export type GatewayListenerProtocol = 'tcp' | 'http' | 'websocket';

export interface GatewayEndpoint {
  readonly host: string;
  readonly port: number;
}

export interface GatewayDataEndpointInput extends GatewayEndpoint {
  transport: string;
}

export interface GatewayListenerAllowlistRuleInput {
  protocol: string;
  hosts: readonly string[];
  ports: readonly number[];
  allowLoopback?: boolean;
}

export interface NormalizedListenerAllowlistRule {
  readonly protocol: GatewayListenerProtocol;
  readonly hosts: readonly string[];
  readonly ports: readonly number[];
  readonly allowLoopback: boolean;
}

export interface GatewayDestinationRulesInput {
  allowedHosts: readonly string[];
  allowedPorts: readonly number[];
  denyPrivate?: boolean;
}

export interface NormalizedDestinationRules {
  readonly allowedHosts: readonly string[];
  readonly allowedPorts: readonly number[];
  readonly denyPrivate: boolean;
}

export interface GatewayDnsPolicy {
  readonly recheck: boolean;
  readonly denyPrivate: boolean;
}

export interface GatewayQuotaInput {
  maxConnections: number;
  maxListeners: number;
  maxSessions: number;
  maxFrameBytes: number;
  idleTimeoutMs: number;
}

export interface NormalizedQuota {
  readonly maxConnections: number;
  readonly maxListeners: number;
  readonly maxSessions: number;
  readonly maxFrameBytes: number;
  readonly idleTimeoutMs: number;
}

export interface GatewayConfigInput {
  protocolVersion: string;
  auth: {
    secretRef: string;
    [key: string]: unknown;
  };
  managementEndpoint: GatewayEndpoint;
  dataEndpoints: readonly GatewayDataEndpointInput[];
  listenerAllowlist: readonly GatewayListenerAllowlistRuleInput[];
  destinationRules: GatewayDestinationRulesInput;
  dnsPolicy: {
    recheck: boolean;
    denyPrivate?: boolean;
  };
  quota: GatewayQuotaInput;
  policyRevision: string;
}

export interface NormalizedGatewayConfig {
  readonly version: string;
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly secretRef: string;
  readonly managementEndpoint: GatewayEndpoint;
  readonly dataEndpoint: GatewayEndpoint;
  readonly listenerAllowlist: readonly NormalizedListenerAllowlistRule[];
  readonly destinationRules: NormalizedDestinationRules;
  readonly dnsPolicy: GatewayDnsPolicy;
  readonly quota: NormalizedQuota;
  readonly policyRevision: string;
}

export interface DestinationPolicyInput {
  destinationRules: GatewayDestinationRulesInput;
}

export interface ValidatedListenRequest {
  protocol: GatewayListenerProtocol;
  host: string;
  port: number;
}

export interface ValidatedDestination {
  readonly host: string;
  readonly port: number;
  readonly addresses: readonly string[];
}

export interface GatewayPolicyDependencies {
  secretProvider: {
    resolve(secretRef: string): Promise<string> | string;
  };
  auditSink: {
    record(event: Record<string, unknown>): void;
  };
}

/**
 * 校验并冻结 Gateway 配置与运行依赖，拒绝内嵌明文密钥与空 allowlist。
 */
export function normalizeGatewayConfig(
  input: unknown,
  dependencies: GatewayPolicyDependencies,
): NormalizedGatewayConfig {
  if (!isRecord(input)) throw new TypeError('Gateway config 必须是对象');
  if (input.protocolVersion !== PROTOCOL_VERSION) throw new TypeError(`protocolVersion 必须是 ${PROTOCOL_VERSION}`);
  const authRecord = isRecord(input.auth) ? input.auth : {};
  const secretRef = requiredText(authRecord.secretRef, 'auth.secretRef');
  if (Object.keys(authRecord).some((key) => key !== 'secretRef')) {
    throw new TypeError('auth 只允许 secretRef，禁止内嵌 secret');
  }
  if (!dependencies?.secretProvider || typeof dependencies.secretProvider.resolve !== 'function') {
    throw new TypeError('dependencies.secretProvider.resolve 必须存在');
  }
  if (!dependencies?.auditSink || typeof dependencies.auditSink.record !== 'function') {
    throw new TypeError('dependencies.auditSink.record 必须存在');
  }
  const managementEndpoint = normalizeEndpoint(input.managementEndpoint, 'managementEndpoint');
  if (!Array.isArray(input.dataEndpoints) || input.dataEndpoints.length !== 1) {
    throw new TypeError('dataEndpoints 必须精确包含一个 websocket endpoint');
  }
  const firstDataEndpoint = input.dataEndpoints[0];
  const dataEndpoint = normalizeEndpoint(firstDataEndpoint, 'dataEndpoints[0]');
  if (!isRecord(firstDataEndpoint) || typeof firstDataEndpoint.transport !== 'string' || !TRANSPORTS.has(firstDataEndpoint.transport)) {
    throw new TypeError('Gateway transport 仅支持 websocket');
  }
  if (!Array.isArray(input.listenerAllowlist) || input.listenerAllowlist.length === 0) {
    throw new TypeError('listener allowlist 不得为空');
  }
  const listenerAllowlist = input.listenerAllowlist.map(normalizeListenerRule);
  const destinationRules = normalizeDestinationRules(input.destinationRules);
  const dnsRecord = isRecord(input.dnsPolicy) ? input.dnsPolicy : {};
  const dnsPolicy: GatewayDnsPolicy = {
    recheck: dnsRecord.recheck === true,
    denyPrivate: dnsRecord.denyPrivate !== false,
  };
  if (!dnsPolicy.recheck) throw new TypeError('dnsPolicy.recheck 必须为 true');
  const quota = normalizeQuota(input.quota);
  return Object.freeze({
    version: GATEWAY_PACKAGE_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    secretRef,
    managementEndpoint,
    dataEndpoint,
    listenerAllowlist,
    destinationRules,
    dnsPolicy,
    quota,
    policyRevision: requiredText(input.policyRevision, 'policyRevision'),
  });
}

/**
 * 按 default-deny allowlist 与 loopback 安全策略校验客户端发起的监听请求。
 */
export function validateListenRequest(
  config: NormalizedGatewayConfig,
  request: unknown,
): ValidatedListenRequest {
  if (!isRecord(request)) throw new TypeError('listen request 必须是对象');
  const protocol = requiredText(request.protocol, 'listen.protocol');
  const host = requiredText(request.host, 'listen.host').toLowerCase();
  const port = boundedInteger(request.port, 0, 65535, 'listen.port');
  if (!LISTENER_PROTOCOLS.has(protocol)) throw new TypeError('listen protocol 不受支持');
  const typedProtocol = protocol as GatewayListenerProtocol;
  const rule = config.listenerAllowlist.find((candidate) =>
    candidate.protocol === typedProtocol && candidate.hosts.includes(host) && candidate.ports.includes(port));
  if (!rule) throw new Error('listener 未命中 default-deny allowlist');
  if (isUnsafeAddress(host) && !rule.allowLoopback) throw new Error('listener 地址被安全策略拒绝');
  return { protocol: typedProtocol, host, port };
}

/**
 * 校验目标主机、端口及 DNS 解析地址，阻断内网、环回及元数据服务 SSRF 攻击。
 */
export async function validateGatewayDestination(
  input: NormalizedGatewayConfig | DestinationPolicyInput,
  hostInput: string,
  portInput: number,
  resolvedAddresses: readonly string[],
): Promise<ValidatedDestination> {
  const config = 'protocolVersion' in input && input.destinationRules
    ? input
    : normalizeDestinationPolicyOnly(input);
  const host = requiredText(hostInput, '目标 host').toLowerCase();
  const port = boundedInteger(portInput, 1, 65535, '目标 port');
  if (!Array.isArray(resolvedAddresses) || resolvedAddresses.length === 0) throw new Error('目标 DNS 解析结果为空');
  if (config.destinationRules.denyPrivate && (isUnsafeAddress(host) || resolvedAddresses.some(isUnsafeAddress))) {
    throw new Error('目标地址被 SSRF 安全策略拒绝');
  }
  if (!config.destinationRules.allowedHosts.includes(host)) throw new Error('目标 host 未命中 allowlist');
  if (!config.destinationRules.allowedPorts.includes(port)) throw new Error('目标 port 未命中 allowlist');
  return Object.freeze({ host, port, addresses: [...resolvedAddresses] });
}

/**
 * 常量时间字节比对，避免令牌校验侧信道泄露。
 */
export function safeEqual(left: unknown, right: unknown): boolean {
  const a = new TextEncoder().encode(String(left));
  const b = new TextEncoder().encode(String(right));
  if (a.byteLength !== b.byteLength) return false;
  let difference = 0;
  for (let index = 0; index < a.byteLength; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

function normalizeEndpoint(value: unknown, path: string): GatewayEndpoint {
  if (!isRecord(value)) throw new TypeError(`${path} 必须是对象`);
  return Object.freeze({
    host: requiredText(value.host, `${path}.host`).toLowerCase(),
    port: boundedInteger(value.port, 0, 65535, `${path}.port`),
  });
}

function normalizeListenerRule(value: unknown, index: number): NormalizedListenerAllowlistRule {
  if (!isRecord(value)) throw new TypeError(`listenerAllowlist[${index}] 必须是对象`);
  const protocol = requiredText(value.protocol, 'listener protocol');
  if (!LISTENER_PROTOCOLS.has(protocol)) throw new TypeError('listener allowlist protocol 不受支持');
  if (!Array.isArray(value.hosts) || value.hosts.length === 0) throw new TypeError('listener allowlist hosts 不得为空');
  if (!Array.isArray(value.ports) || value.ports.length === 0) throw new TypeError('listener allowlist ports 不得为空');
  return Object.freeze({
    protocol: protocol as GatewayListenerProtocol,
    hosts: Object.freeze(value.hosts.map((host) => requiredText(host, 'listener host').toLowerCase())),
    ports: Object.freeze(value.ports.map((port) => boundedInteger(port, 0, 65535, 'listener port'))),
    allowLoopback: value.allowLoopback === true,
  });
}

function normalizeDestinationRules(value: unknown): NormalizedDestinationRules {
  if (!isRecord(value)) throw new TypeError('destinationRules 必须是对象');
  if (!Array.isArray(value.allowedHosts) || value.allowedHosts.length === 0) {
    throw new TypeError('destinationRules.allowedHosts 不得为空');
  }
  if (!Array.isArray(value.allowedPorts) || value.allowedPorts.length === 0) {
    throw new TypeError('destinationRules.allowedPorts 不得为空');
  }
  return Object.freeze({
    allowedHosts: Object.freeze(value.allowedHosts.map((host) => requiredText(host, 'destination host').toLowerCase())),
    allowedPorts: Object.freeze(value.allowedPorts.map((port) => boundedInteger(port, 1, 65535, 'destination port'))),
    denyPrivate: value.denyPrivate !== false,
  });
}

function normalizeDestinationPolicyOnly(value: unknown): { destinationRules: NormalizedDestinationRules } {
  if (!isRecord(value)) throw new TypeError('destination policy 必须是对象');
  return { destinationRules: normalizeDestinationRules(value.destinationRules) };
}

function normalizeQuota(value: unknown): NormalizedQuota {
  if (!isRecord(value)) throw new TypeError('quota 必须是对象');
  return Object.freeze({
    maxConnections: boundedInteger(value.maxConnections, 1, 1024, 'quota.maxConnections'),
    maxListeners: boundedInteger(value.maxListeners, 1, 1024, 'quota.maxListeners'),
    maxSessions: boundedInteger(value.maxSessions, 1, 65536, 'quota.maxSessions'),
    maxFrameBytes: boundedInteger(value.maxFrameBytes, 1, 16 * 1024 * 1024, 'quota.maxFrameBytes'),
    idleTimeoutMs: boundedInteger(value.idleTimeoutMs, 100, 3_600_000, 'quota.idleTimeoutMs'),
  });
}

function isUnsafeAddress(address: string): boolean {
  const value = String(address).toLowerCase();
  if (value === 'localhost' || value === '::1' || value === '0.0.0.0' || value === '::') return true;
  if (value === '169.254.169.254' || value.startsWith('169.254.')) return true;
  if (isIP(value) === 4) {
    const [a, b] = value.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || a === 0 || a >= 224;
  }
  if (isIP(value) === 6) return value === '::1' || value.startsWith('fe80:') || value.startsWith('fc') || value.startsWith('fd');
  return false;
}

function boundedInteger(value: unknown, minimum: number, maximum: number, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) {
    throw new TypeError(`${path} 超出范围`);
  }
  return value;
}

function requiredText(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) {
    throw new TypeError(`${path} 必须是非空字符串`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
