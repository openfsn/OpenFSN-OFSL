// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// network_server 浏览器适配器编解码、帧校验与 Gateway 控制面消息严格解析（零 Node 依赖纯 TS）。

import { NetworkProviderError, createNetworkServerRouteDiagnostic } from './network-provider.js';
import { OFSL_SECURITY_LIMITS } from './securityLimits.js';
import { parseStrictJson } from './strictJson.js';

export const PLACEMENT_LOCAL = 1;
export const PLACEMENT_GATEWAY = 2;
export const PLACEMENT_AUTO = 3;
export const PROVIDER_AUTO = 1;
export const PROVIDER_WEBSOCKET_GATEWAY = 7;
export const PROTOCOL_TCP = 1;
export const PROTOCOL_HTTP = 2;
export const PROTOCOL_WEBSOCKET = 3;
export const LISTENER_LISTENING = 1;
export const LISTENER_DISPOSED = 2;
export const SESSION_OPEN = 1;
export const SESSION_CLOSED = 3;
export const SESSION_DISPOSED = 4;
export const MAX_SSE_STREAMS = 256;
export const MAX_SSE_EVENT_BYTES = 1024 * 1024;
export const MAX_HTTP_PAYLOAD_BYTES = 16 * 1024 * 1024;
// 浏览器/WASM 运行时零 Node 依赖，无法读取磁盘 package.json；以唯一常量对齐 @openfsn/ofsl-network-gateway 身份版本。
export const OFSL_WEBSOCKET_GATEWAY_NAME = 'ofsl-websocket-gateway';
export const OFSL_WEBSOCKET_GATEWAY_VERSION = '2.5.0';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const MAX_HTTP_JSON_CARRIER_BYTES = Math.max(
  OFSL_SECURITY_LIMITS.structuredMaxBytes.hardMax.format,
  MAX_HTTP_PAYLOAD_BYTES * 2,
);

export interface ServerFrame {
  metadata: unknown;
  payload: Uint8Array;
}

export function gatewayIdentity() {
  return {
    mode: PROVIDER_WEBSOCKET_GATEWAY,
    name: OFSL_WEBSOCKET_GATEWAY_NAME,
    version: OFSL_WEBSOCKET_GATEWAY_VERSION,
    capabilities: [
      'network.server.accept',
      'network.server.close',
      'network.server.listen',
      'network.server.read',
      'network.server.write',
    ],
    limitations: ['gateway-authorized', 'reliable-tunnel'],
    transportSemantics: 4,
  };
}

export function listenError(error: unknown, requestedPlacement: 1 | 2 | 3 | null): unknown {
  // 连接故障由并发请求共享，诊断只能写到本请求的错误副本。
  const errObj = error as Record<string, unknown>;
  const properties = Object.getOwnPropertyDescriptors(errObj);
  delete properties.route;
  // DOMException 等原型 getter 依赖内部槽，必须在原实例上读取并固化诊断值。
  for (const key of ['name', 'message', 'code', 'module', 'retryable', 'stack']) {
    const descriptor = properties[key];
    properties[key] = {
      value: errObj[key],
      enumerable: descriptor?.enumerable ?? false,
      configurable: descriptor?.configurable ?? true,
      writable: descriptor?.writable ?? true,
    };
  }
  const copy = Object.create(Object.getPrototypeOf(error), properties);
  Object.defineProperty(copy, 'route', {
    value: createNetworkServerRouteDiagnostic({ requestedPlacement, actualPlacement: null, provider: null, endpoint: null }),
    enumerable: true,
    writable: false,
    configurable: false,
  });
  return copy;
}

export function readResult(frame: ServerFrame, maxBytes: number): Record<string, unknown> {
  if (frame.payload.byteLength > maxBytes) throw invalidArgError('frame 超出 maxBytes');
  return { metadata: frame.metadata, payload: frame.payload };
}

export function protocolName(protocol: unknown): string {
  if (protocol === PROTOCOL_TCP) return 'tcp';
  if (protocol === PROTOCOL_HTTP) return 'http';
  if (protocol === PROTOCOL_WEBSOCKET) return 'websocket';
  throw invalidArgError('Server protocol 无效');
}

export function validateOutboundFrame(protocol: number, rawMetadata: unknown): void {
  if (!rawMetadata || typeof rawMetadata !== 'object' || Array.isArray(rawMetadata)) {
    throw invalidArgError('Server frame metadata 无效');
  }
  const metadata = rawMetadata as Record<string, unknown>;
  if (protocol === PROTOCOL_TCP && metadata.kind === 'tcp' && typeof metadata.end === 'boolean') return;
  if (protocol === PROTOCOL_HTTP && metadata.kind === 'http_response'
      && typeof metadata.requestId === 'string' && Number.isInteger(metadata.status)
      && typeof metadata.end === 'boolean') {
    return;
  }
  const msg = metadata.message as { kind?: unknown } | undefined;
  if (protocol === PROTOCOL_WEBSOCKET && metadata.kind === 'websocket'
      && typeof msg?.kind === 'string' && ['text', 'binary'].includes(msg.kind)) {
    return;
  }
  throw invalidArgError('Server frame 与 session protocol/direction 不匹配');
}

export function normalizeEndpoint(value: unknown): { address: { value: string }; port: number } {
  const endpoint = value as { address?: { value?: unknown }; port?: unknown } | null;
  if (!endpoint?.address || typeof endpoint.address.value !== 'string' || !Number.isInteger(endpoint.port)) {
    throw invalidArgError('endpoint 无效');
  }
  return { address: { value: endpoint.address.value }, port: endpoint.port as number };
}

export function wireEndpoint(value: unknown): Record<string, unknown> {
  const endpoint = value as { host?: string; address?: string; port?: number } | null;
  const host = endpoint?.host ?? endpoint?.address ?? '';
  return {
    address: { family: host.includes(':') ? 2 : 1, value: host, scopeId: null },
    port: Number(endpoint?.port ?? 0),
  };
}

export function singleInput(inputs: unknown[], name: string): unknown {
  if (!Array.isArray(inputs) || inputs.length !== 1) throw invalidArgError(`${name} 参数不完整`);
  return inputs[0];
}

export function parseGatewayControlMessage(rawData: unknown): Record<string, unknown> {
  if (typeof rawData !== 'string') throw new TypeError('Gateway 消息必须是文本');
  const parsed = parseStrictJson(rawData, {
    maxBytes: MAX_HTTP_JSON_CARRIER_BYTES,
    label: 'browser-network-server.gatewayMessage',
  });
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('Gateway 消息对象无效');
  }
  return parsed as Record<string, unknown>;
}

export function decodeJson(value: unknown, maxBytes?: number): unknown {
  const raw = bytes(value);
  return parseStrictJson(decoder.decode(raw), {
    maxBytes: maxBytes ?? OFSL_SECURITY_LIMITS.structuredMaxBytes.default.json,
    label: 'browser-network-server.decodeJson',
  });
}

export function decodeHttpPayloadJson(value: unknown): unknown {
  return decodeJson(value, MAX_HTTP_JSON_CARRIER_BYTES);
}

export function encodeJson(value: unknown): Uint8Array {
  return encoder.encode(canonicalJson(value));
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`).join(',')}}`;
}

export function bytes(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) throw invalidArgError('输入必须是 Uint8Array');
  return new Uint8Array(value);
}

export function toBase64(value: Uint8Array): string {
  let binary = '';
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(value: unknown): Uint8Array {
  const binary = atob(String(value));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function normalizeHandle(value: unknown): number {
  const handle = typeof value === 'bigint' ? Number(value) : Number(value);
  if (!Number.isSafeInteger(handle) || handle <= 0) throw invalidArgError('handle 无效');
  return handle;
}

export function requiredText(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value) throw new TypeError(`${name} 必须是非空字符串`);
  return value;
}

export function extractRangeHeader(headers: { entries?: Array<{ name?: unknown; value?: unknown }> }): string | null {
  let found: string | null = null;
  for (const entry of headers.entries ?? []) {
    if (String(entry?.name ?? '').toLowerCase() !== 'range') continue;
    if (found !== null) return 'invalid';
    found = String(entry?.value ?? '');
  }
  return found;
}

export function normalizeWireHeaders(rawHeaders: unknown): { entries: Array<{ name: string; value: string }> } {
  if (rawHeaders == null) return { entries: [] };
  const entries = (rawHeaders as { entries?: unknown })?.entries;
  if (!Array.isArray(entries)) throw invalidArgError('HTTP headers 无效');
  return {
    entries: entries.map((entry) => {
      const name = String((entry as { name?: unknown })?.name ?? '');
      const value = String((entry as { value?: unknown })?.value ?? '');
      if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/u.test(name) || /[\r\n\0]/u.test(value)) {
        throw invalidArgError('HTTP header 非法');
      }
      return { name, value };
    }),
  };
}

export function formatSseEventBytes(event: Record<string, unknown>): Uint8Array {
  let text = '';
  for (const key of ['event', 'id'] as const) {
    const val = event[key];
    if (val == null) continue;
    if (typeof val !== 'string' || /[\r\n\0]/u.test(val)) throw invalidArgError(`SSE ${key} 非法`);
    text += `${key}: ${val}\n`;
  }
  if (event.retryMs != null) {
    const retryMs = Number(event.retryMs);
    if (!Number.isInteger(retryMs) || retryMs < 0 || retryMs > 0xffffffff) throw invalidArgError('SSE retryMs 非法');
    text += `retry: ${retryMs}\n`;
  }
  if (typeof event.data !== 'string') throw invalidArgError('SSE data 必须是字符串');
  for (const line of event.data.split(/\r\n|\r|\n/u)) {
    text += `data: ${line}\n`;
    if (text.length > MAX_SSE_EVENT_BYTES) throw errOf(-6, 'OFSN_ERR_RESOURCE_EXHAUSTED', 'SSE 事件超 1 MiB');
  }
  const encoded = encoder.encode(`${text}\n`);
  if (encoded.byteLength > MAX_SSE_EVENT_BYTES) throw errOf(-6, 'OFSN_ERR_RESOURCE_EXHAUSTED', 'SSE 事件超 1 MiB');
  return encoded;
}

export function invalidArgError(message: string): NetworkProviderError {
  return errOf(-2, 'OFSN_ERR_INVALID_ARG', message);
}

export function permissionError(): NetworkProviderError {
  return errOf(-9, 'OFSN_ERR_PERMISSION_DENIED', '权限被拒绝');
}

export function unsupportedError(message: string): NetworkProviderError {
  return errOf(-5, 'OFSN_ERR_NOT_SUPPORTED', message);
}

export function errOf(code: number, name: string, message: string): NetworkProviderError {
  return new NetworkProviderError(code, name, message);
}

export function providerError(code: number, name: string, message: string): NetworkProviderError {
  return errOf(code, name, message);
}

export class GatewayClient {
  readonly WebSocket: typeof globalThis.WebSocket | undefined;
  readonly url: string;
  readonly tokenProvider: () => string | Promise<string>;
  readonly protocolVersion: string;
  private readonly pending = new Map<string, { resolve: (msg: Record<string, unknown>) => void; reject: (err: unknown) => void }>();
  private readonly listeners = new Map<string, (msg: Record<string, unknown>) => void>();
  private readonly sessions = new Map<string, (msg: Record<string, unknown>) => void>();
  private sequence = 0;
  connected = false;
  private failure: Error | null = null;
  private rejectConnect: ((err: unknown) => void) | null = null;
  private socket: WebSocket | null = null;

  constructor(options: {
    WebSocket: typeof globalThis.WebSocket | undefined;
    url: string;
    tokenProvider: () => string | Promise<string>;
    protocolVersion: string;
  }) {
    this.WebSocket = options.WebSocket;
    this.url = options.url;
    this.tokenProvider = options.tokenProvider;
    this.protocolVersion = options.protocolVersion;
  }

  connect(): Promise<void> {
    if (typeof this.WebSocket !== 'function') throw unsupportedError('当前宿主未提供 WebSocket API');
    const WebSocketCtor = this.WebSocket;
    return new Promise((resolve, reject) => {
      this.rejectConnect = reject;
      const socket = new WebSocketCtor(this.url);
      this.socket = socket;
      socket.addEventListener('open', async () => {
        try {
          const token = await this.tokenProvider();
          if (!this.failure) socket.send(JSON.stringify({ type: 'authenticate', protocolVersion: this.protocolVersion, token }));
        } catch (error) { this.fail(error); }
      }, { once: true });
      socket.addEventListener('message', (event) => {
        if (this.failure) return;
        try {
          const message = parseGatewayControlMessage(event.data);
          if (message.type === 'authenticated') { this.connected = true; resolve(); }
          else if (!this.connected) return;
          else if (message.type === 'listener_ready' || message.type === 'session_frame_ack' || message.type === 'error') {
            const pending = this.pending.get(String(message.requestId));
            if (!pending) return;
            this.pending.delete(String(message.requestId));
            if (message.type === 'error') {
              const statusCode = typeof message.statusCode === 'number' ? message.statusCode : -9;
              const errorName = typeof message.errorName === 'string' ? message.errorName : 'OFSN_ERR_PERMISSION_DENIED';
              pending.reject(providerError(statusCode, errorName, String(message.message)));
            }
            else pending.resolve(message);
          } else if (message.type === 'session_open') this.listeners.get(String(message.listenerId))?.(message);
          else if (message.type === 'session_data' || message.type === 'session_frame' || message.type === 'session_closed') this.sessions.get(String(message.sessionId))?.(message);
        } catch { this.fail(unsupportedError('Gateway 消息无效')); }
      });
      socket.addEventListener('error', () => this.fail(unsupportedError('Gateway WebSocket 连接失败')), { once: true });
      socket.addEventListener('close', (event) => this.fail(event.code === 1008
        ? permissionError() : unsupportedError('Gateway WebSocket 已关闭'), false), { once: true });
    });
  }

  private fail(error: unknown, closeSocket = true): void {
    if (this.failure) return;
    const normalized = error instanceof Error ? error : unsupportedError('Gateway 连接失败');
    this.failure = normalized;
    this.connected = false;
    this.rejectConnect?.(normalized);
    for (const pending of this.pending.values()) pending.reject(normalized);
    this.pending.clear();
    this.listeners.clear();
    this.sessions.clear();
    if (closeSocket) { try { this.socket?.close(); } catch { /* 忽略重复关闭。 */ } }
  }

  request(message: Record<string, unknown>, prefix = 'listen'): Promise<Record<string, unknown>> {
    const requestId = `${prefix}-${++this.sequence}`;
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      try { this.send({ ...message, requestId }); }
      catch (error) { this.pending.delete(requestId); reject(error); }
    });
  }

  bindListener(id: string, callback: (msg: Record<string, unknown>) => void): void { this.listeners.set(id, callback); }
  bindSession(id: string, callback: (msg: Record<string, unknown>) => void): void { this.sessions.set(id, callback); }

  send(message: Record<string, unknown>): void {
    if (!this.connected) throw this.failure ?? unsupportedError('Gateway 尚未完成认证');
    try { this.socket!.send(JSON.stringify(message)); }
    catch (error) { this.fail(error); throw this.failure; }
  }
}
