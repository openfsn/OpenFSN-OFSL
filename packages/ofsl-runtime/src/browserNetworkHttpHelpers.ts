// 标准 Web Fetch 适配器纯协议解析、编解码、响应读取与错误构造辅助模块。

import { NetworkProviderError } from './network-provider.js';
import { decodeBase64 } from './canonicalJsonInternals.js';
import { parseStrictJson } from './strictJson.js';

export const PROVIDER_AUTO = 1;
export const PROVIDER_BROWSER = 3;
export const REDIRECT_MANUAL = 1;
export const REDIRECT_FOLLOW = 2;
export const VERSION_AUTO = 1;
export const VERSION_H1 = 2;
export const VERSION_H2 = 3;
export const VERSION_H3 = 4;
export const BODY_NONE = 1;
export const BODY_BYTES = 2;
export const BODY_MULTIPART = 3;
export const DEFAULT_TIMEOUT_MS = 30_000;
export const MAX_OP_BYTES = 1024 * 1024;
export const DEFAULT_BUF_BYTES = 4 * 1024 * 1024;
export const MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;
export const MAX_UINT64 = 0xffff_ffff_ffff_ffffn;

export const JAR_PERMS: Record<string, string> = {
  ofsn_http_cookie_jar_open: 'open',
  ofsn_http_cookie_jar_write: 'write',
  ofsn_http_cookie_jar_reset_write: 'write',
  ofsn_http_cookie_jar_read: 'read',
  ofsn_http_cookie_jar_execute: 'execute',
};

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export interface MultipartField {
  name: string;
  filename: string | null;
  contentType: string | null;
  data: Uint8Array;
}

export interface HeaderEntry {
  name: string;
  value: string;
}

export interface BodySpec {
  kind: number;
  parts: Array<{ headers: HeaderEntry[]; offset: number; length: number }> | null;
}

export interface Req {
  method: string;
  url: string;
  headers: { entries: HeaderEntry[] } | null;
  body: BodySpec | null;
}

export interface Opts {
  timeoutMs: number;
  provider: number;
  redirect: number;
  maxRedirects: number;
  maxResponseBytes: number | null;
  maxBufferedBytes: number;
  cancelId: bigint | null;
  trustRef: string | null;
  range: { start: bigint; end: bigint | null } | null;
}

export interface Op {
  handle?: number;
  controller: AbortController;
  cancelId: bigint | null;
  promise: Promise<unknown> | null;
  result: Record<string, unknown> | null;
  completed: boolean;
  cancelled: boolean;
  timedOut: boolean;
  onTimeout: (() => void | Promise<void>) | null;
}

export interface RequestStreamState {
  controller: ReadableStreamDefaultController<Uint8Array> | null;
  closed: boolean;
  cancelled: boolean;
  chunks: Uint8Array[];
  pendingPull: (() => void) | null;
}

export interface ExState {
  handle: number;
  request: Req;
  response: Response | null;
  responsePromise: Promise<Response> | null;
  head: Record<string, unknown> | null;
  reader: ReadableStreamDefaultReader<Uint8Array> | null;
  pending: Uint8Array;
  requestStream: RequestStreamState | null;
  uploadedBytes: bigint;
  uploadBytesWritten: bigint;
  uploadTotalBytes: bigint | null;
  downloadedBytes: bigint;
  downloadTotalBytes: bigint | null;
  downloadDone: boolean;
  maxBufferedBytes: number;
  cancelId: bigint | null;
  cancelled: boolean;
  disposed: boolean;
  openOperation?: Op;
  fetchOperation?: Op;
}

export const err = (c: number, n: string, m: string): NetworkProviderError => new NetworkProviderError(c, n, m);
export const inv = (m: string): NetworkProviderError => err(-2, 'OFSN_ERR_INVALID_ARG', m);
export const uninit = (m: string): NetworkProviderError => err(-4, 'OFSN_ERR_NOT_INITIALIZED', m);
export const unsup = (m: string): NetworkProviderError => err(-5, 'OFSN_ERR_NOT_SUPPORTED', m);
export const exhausted = (m: string): NetworkProviderError => err(-6, 'OFSN_ERR_RESOURCE_EXHAUSTED', m);
export const busy = (m: string): NetworkProviderError => err(-7, 'OFSN_ERR_BUSY', m);
export const permErr = (): NetworkProviderError => err(-9, 'OFSN_ERR_PERMISSION_DENIED', 'Provider 授权被拒绝');
export const timeoutErr = (): NetworkProviderError => err(-8, 'OFSN_ERR_TIMEOUT', 'HTTP 操作超时');

export async function readBody(res: Response, maxBytes: number, op: Op): Promise<Uint8Array> {
  if (!res.body?.getReader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) throw exhausted('HTTP response exceeds maxResponseBytes');
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (op.cancelled || op.controller.signal.aborted) throw uninit('HTTP 操作已取消');
      const chunk = asBytes(value, 'Fetch response chunk');
      length += chunk.byteLength;
      if (length > maxBytes) throw exhausted('HTTP response exceeds maxResponseBytes');
      chunks.push(chunk);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* 忽略已关闭流解锁异常 */ }
  }
  const out = new Uint8Array(length);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

export function makeHead(res: Response): Record<string, unknown> {
  return {
    status: Number(res.status),
    version: 1,
    headers: { entries: res.headers ? [...res.headers.entries()].map(([name, value]) => ({ name, value })) : [] },
    setCookies: [],
    provider: {
      mode: PROVIDER_BROWSER,
      name: 'standard-web-browser',
      version: null,
      capabilities: ['network.capability.read'],
      limitations: ['browser-hosted'],
      transportSemantics: 2,
    },
  };
}

export function parseReq(raw: unknown, stream: boolean): Req {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw inv('HTTP request 必须是对象');
  const v = raw as Record<string, unknown>;
  if (typeof v.method !== 'string' || !v.method.trim()) throw inv('HTTP method 无效');
  if (typeof v.url !== 'string' || !v.url) throw inv('HTTP URL 无效');
  for (let i = 0; i < v.url.length; i += 1) {
    const c = v.url.charCodeAt(i);
    if (c <= 0x20 || c === 0x7f) throw inv('HTTP URL 非法');
  }
  if (v.url.includes('#')) throw inv('HTTP URL 不得包含 fragment');
  let parsed: URL;
  try { parsed = new URL(v.url); } catch { throw inv('HTTP URL 无效'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw inv('HTTP URL 协议仅允许 http/https');
  if (parsed.username || parsed.password || parsed.host.length === 0) throw inv('HTTP URL authority 非法');
  if (stream && v.body !== null && v.body !== undefined) throw inv('HTTP stream request 不允许携带 body');
  return { method: v.method.toUpperCase(), url: v.url, headers: parseHeaders(v.headers), body: stream ? null : parseBody(v.body) };
}

function parseBody(raw: unknown): BodySpec | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw inv('HTTP body 无效');
  const v = raw as Record<string, unknown>;
  const kind = toU32(v.kind, 'body.kind');
  if (kind !== BODY_NONE && kind !== BODY_BYTES && kind !== BODY_MULTIPART) throw inv('HTTP body kind 无效');
  if (kind !== BODY_MULTIPART) return { kind, parts: null };
  if (!Array.isArray(v.parts) || v.parts.length === 0) throw inv('multipart body parts 缺失');
  let prevEnd = 0;
  const parts = v.parts.map((e: unknown) => {
    if (!e || typeof e !== 'object' || Array.isArray(e)) throw inv('multipart part 无效');
    const item = e as Record<string, unknown>;
    const headers = parseHeaders(item.headers);
    if (!headers) throw inv('multipart part headers 缺失');
    const offset = Number(toU64(item.offset, 'part.offset'));
    const length = Number(toU64(item.length, 'part.length'));
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < prevEnd) throw inv('multipart part range 非法');
    prevEnd = offset + length;
    return { headers: headers.entries, offset, length };
  });
  return { kind, parts };
}

function parseHeaders(raw: unknown): { entries: HeaderEntry[] } | null {
  if (raw === null || raw === undefined) return null;
  const v = raw as { entries?: unknown };
  if (!v || typeof v !== 'object' || !Array.isArray(v.entries)) throw inv('HTTP headers 无效');
  return {
    entries: v.entries.map((e: unknown) => {
      const item = e as { name?: unknown; value?: unknown } | null;
      if (!item || typeof item.name !== 'string' || typeof item.value !== 'string') throw inv('HTTP header 无效');
      return { name: item.name, value: item.value };
    }),
  };
}

export function parseOpts(raw: unknown, open: boolean, maxBufferedHardCap: number): Opts {
  if (raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) throw inv('HTTP options 无效');
  const v = raw as Record<string, unknown> | null;
  // 严格禁止对浏览器物理不支持的选项静默忽略，显式抛出 NOT_SUPPORTED(-5)。
  if (v?.proxy != null) throw unsup('浏览器 Fetch Provider 不支持自定义 HTTP 代理');
  if (v?.cookies != null) throw unsup('浏览器 Fetch Provider 不支持手动覆盖请求 Cookies');
  if (v?.decompress != null) {
    if (typeof v.decompress !== 'boolean') throw inv('HTTP decompress 必须是布尔值');
    if (v.decompress === false) throw unsup('浏览器 Fetch Provider 不支持禁用自动解压');
  }
  if (v?.version != null) {
    const ver = toU32(v.version, 'version');
    if (ver !== VERSION_AUTO && ver !== VERSION_H1 && ver !== VERSION_H2 && ver !== VERSION_H3) {
      throw inv('HTTP version preference 无效');
    }
    if (ver !== VERSION_AUTO) throw unsup('浏览器 Fetch Provider 不支持锁定 HTTP 版本协议');
  }
  const timeoutMs = v?.timeoutMs == null ? DEFAULT_TIMEOUT_MS : toU32(v.timeoutMs, 'timeoutMs');
  const provider = v?.provider == null ? PROVIDER_BROWSER : toU32(v.provider, 'provider');
  const redirect = v?.redirect == null ? REDIRECT_MANUAL : toU32(v.redirect, 'redirect');
  if (redirect !== REDIRECT_MANUAL && redirect !== REDIRECT_FOLLOW) throw inv('HTTP redirect mode 无效');
  const maxRedirects = v?.maxRedirects == null ? 5 : toU32(v.maxRedirects, 'maxRedirects');
  if (maxRedirects > 20) throw inv('HTTP maxRedirects 超过上限 20');
  const maxResponseBytes = open ? null : toByteLimit(v?.maxResponseBytes);
  const maxBufferedBytes = toBufferedLimit(v?.maxBufferedBytes, maxBufferedHardCap);
  const cancelId = v?.cancelId == null ? null : toU64(v.cancelId, 'cancelId');
  const trustRef = v?.trustRef ?? null;
  if (trustRef !== null && (typeof trustRef !== 'string' || trustRef.length === 0)) throw inv('HTTP trustRef 无效');
  return {
    timeoutMs,
    provider,
    redirect,
    maxRedirects,
    maxResponseBytes,
    maxBufferedBytes,
    cancelId,
    trustRef,
    range: parseRange(v?.range),
  };
}

function parseRange(raw: unknown): { start: bigint; end: bigint | null } | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw inv('HTTP range 无效');
  const v = raw as Record<string, unknown>;
  const start = toU64(v.start, 'range.start');
  const end = v.end == null ? null : toU64(v.end, 'range.end');
  if (end !== null && end < start) throw inv('HTTP byte range end 小于 start');
  return { start, end };
}

export function parseMultipartFields(raw: unknown): MultipartField[] {
  if (!Array.isArray(raw) || raw.length === 0) throw inv('multipart fields 不能为空');
  let total = 0;
  return raw.map((e: unknown) => {
    if (!e || typeof e !== 'object' || Array.isArray(e)) throw inv('multipart field 无效');
    const item = e as Record<string, unknown>;
    if (typeof item.name !== 'string' || !isSafeFieldText(item.name)) throw inv('multipart name 非法');
    const filename = item.filename ?? null;
    if (filename !== null && (typeof filename !== 'string' || !isSafeFieldText(filename))) throw inv('multipart filename 非法');
    const contentType = item.contentType ?? null;
    if (contentType !== null && (typeof contentType !== 'string' || !isSafeFieldText(contentType))) throw inv('multipart contentType 非法');
    let data: Uint8Array;
    if (item.data instanceof Uint8Array) data = item.data;
    else if (typeof item.data === 'string') {
      try { data = decodeBase64(item.data, 'multipart.data', 'v2'); } catch { throw inv('multipart data Base64URL 无效'); }
    } else throw inv('multipart data 无效');
    total += data.byteLength;
    if (total > MAX_PAYLOAD_BYTES) throw exhausted('multipart payload 超过 16 MiB');
    return { name: item.name, filename, contentType, data };
  });
}

export function buildExecuteForm(req: Req, body: Uint8Array): FormData | null {
  if (!req.body) return null;
  if (req.body.kind === BODY_NONE) {
    if (body.byteLength !== 0) throw inv('HTTP none body 不得携带 raw body');
    return null;
  }
  if (req.body.kind === BODY_BYTES) return null;
  const fields: MultipartField[] = (req.body.parts ?? []).map((part) => {
    if (part.offset > body.byteLength || part.length > body.byteLength - part.offset) throw inv('multipart body range 非法');
    let name: string | null = null;
    let filename: string | null = null;
    let contentType: string | null = null;
    for (const h of part.headers) {
      const lower = h.name.toLowerCase();
      if (lower === 'content-length' || lower === 'transfer-encoding') throw inv('multipart part 不允许覆盖长度头');
      if (lower === 'content-type') {
        if (!isSafeFieldText(h.value)) throw inv('multipart Content-Type 非法');
        contentType = h.value;
      } else if (lower === 'content-disposition') {
        ({ name, filename } = parseContentDisp(h.value));
      }
    }
    if (name === null) throw inv('multipart part 缺失 Content-Disposition name');
    return { name, filename, contentType, data: body.subarray(part.offset, part.offset + part.length) };
  });
  return toFormData(req, fields);
}

export function toFormData(req: Req, fields: MultipartField[]): FormData {
  if (typeof FormData !== 'function') throw unsup('当前宿主未提供 FormData API');
  if (req.method !== 'POST') throw inv('multipart 仅支持 POST');
  if (req.headers?.entries.some((e) => ['content-type', 'content-length', 'transfer-encoding'].includes(e.name.toLowerCase()))) {
    throw inv('multipart 不接受显式 Content-Type/Content-Length/Transfer-Encoding');
  }
  const fd = new FormData();
  for (const f of fields) {
    if (f.filename !== null || f.contentType !== null) {
      const blob = new Blob([new Uint8Array(f.data).buffer], f.contentType ? { type: f.contentType } : undefined);
      if (f.filename !== null) fd.append(f.name, blob, f.filename);
      else fd.append(f.name, blob);
    } else {
      try { fd.append(f.name, dec.decode(f.data)); }
      catch { fd.append(f.name, new Blob([new Uint8Array(f.data).buffer])); }
    }
  }
  return fd;
}

function parseContentDisp(value: string): { name: string; filename: string | null } {
  let quotes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) throw inv('multipart Content-Disposition 非法');
    if (c === 0x22) quotes += 1;
  }
  if (quotes % 2 !== 0) throw inv('multipart Content-Disposition 引号未闭合');
  const segs = value.split(';').map((s) => s.trim()).filter(Boolean);
  if (segs[0]?.toLowerCase() !== 'form-data') throw inv('multipart Content-Disposition 必须为 form-data');
  let name: string | null = null;
  let filename: string | null = null;
  for (const seg of segs.slice(1)) {
    const m = /^([A-Za-z0-9_-]+)="([^"]*)"$/u.exec(seg);
    if (!m || !isSafeFieldText(m[2])) throw inv('multipart Content-Disposition 参数非法');
    const k = m[1].toLowerCase();
    if (k === 'name') name = m[2];
    else if (k === 'filename') filename = m[2];
  }
  if (name === null) throw inv('multipart Content-Disposition 缺失 name');
  return { name, filename };
}

function isSafeFieldText(v: string): boolean {
  if (v.length === 0) return false;
  for (let i = 0; i < v.length; i += 1) {
    const c = v.charCodeAt(i);
    if (c < 0x20 || c === 0x7f || c === 0x22) return false;
  }
  return true;
}

export function toU64(value: unknown, field: string): bigint {
  let n: bigint;
  try {
    if (typeof value === 'bigint') n = value;
    else if (typeof value === 'number' && Number.isSafeInteger(value)) n = BigInt(value);
    else if (typeof value === 'string' && /^(?:0|[1-9][0-9]*)$/u.test(value)) n = BigInt(value);
    else throw new Error('invalid');
  } catch {
    throw inv(`${field} 无效`);
  }
  if (n < 0n || n > MAX_UINT64) throw inv(`${field} 超出范围`);
  return n;
}

function toByteLimit(v: unknown): number {
  if (v == null) return MAX_PAYLOAD_BYTES;
  const n = toU64(v, 'maxResponseBytes');
  if (n === 0n || n > BigInt(MAX_PAYLOAD_BYTES)) throw inv('maxResponseBytes 必须为 1..16 MiB');
  return Number(n);
}

function toBufferedLimit(v: unknown, maxBufferedHardCap: number): number {
  if (v == null) return DEFAULT_BUF_BYTES;
  const n = toU64(v, 'maxBufferedBytes');
  if (n === 0n) return DEFAULT_BUF_BYTES;
  if (n > BigInt(maxBufferedHardCap)) throw inv('maxBufferedBytes > 16 MiB');
  return Number(n);
}

export function toU32(v: unknown, f: string): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0 || n > 0xffffffff) throw inv(`${f} 超出范围`);
  return n;
}

export function toHandle(v: unknown): number {
  const h = Number(v);
  if (!Number.isSafeInteger(h) || h <= 0) throw inv('HTTP handle 无效');
  return h;
}

export function asBytes(v: unknown, f: string): Uint8Array {
  if (!(v instanceof Uint8Array)) throw inv(`${f} 必须是 Uint8Array`);
  return v;
}

export function decodeJson(v: unknown): unknown {
  if (!(v instanceof Uint8Array)) throw inv('JSON carrier 必须是 Uint8Array');
  try { return parseStrictJson(v, { label: 'browser-network-http' }); }
  catch { throw inv('JSON carrier 无效'); }
}

export function encodeJson(value: unknown): Uint8Array {
  return enc.encode(JSON.stringify(value, (_k, v: unknown) => {
    if (typeof v === 'bigint') return v.toString();
    if (!v || typeof v !== 'object' || Array.isArray(v) || v instanceof Uint8Array) return v;
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
  }));
}

export function parseLength(v: string | null): bigint | null {
  if (v === null || !/^[0-9]+$/u.test(v)) return null;
  const len = BigInt(v);
  return len <= MAX_UINT64 ? len : null;
}

export const isStreamingMethod = (m: string): boolean => m === 'POST' || m === 'PUT' || m === 'PATCH';

export function newAbort(): AbortController {
  if (typeof AbortController !== 'function') throw unsup('当前宿主未提供 AbortController API');
  return new AbortController();
}
