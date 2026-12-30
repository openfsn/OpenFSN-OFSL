// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
// 浏览器受管文件授权公开编排封装：仅搬运 filesystem.wasm 公开 C ABI 与跨边界内存（P4/P6/P14），
// 不自建第二套授权引擎、隔离机制或文件存储实现；宿主准入与撤销由 WASM Core/Runtime 唯一裁决。

import { isZeroPointer, type MemoryArena, toU64Arg } from './memoryArena.js';
import { OFSL_SECURITY_LIMITS } from './securityLimits.js';
import { parseStrictJson } from './strictJson.js';
import type { OfslContext, OfslWasmModule } from './index.js';

/** 授权范围表达：支持语义字符串或对应 C ABI 整数常量。 */
export type BrowserGrantScopeKind = 'exact' | 'subtree' | 1 | 2;

/** 受管文件根映射配置。 */
export interface BrowserFilesystemRootConfig {
  readonly rootId: string;
  readonly resourceDomain?: string;
  readonly uriRoot: string;
}

/** 创建浏览器文件受管 authority 的配置项。 */
export interface BrowserFilesystemAuthorityOptions {
  readonly providerId?: string;
  readonly targetId?: string;
  readonly roots?: readonly BrowserFilesystemRootConfig[];
  readonly limits?: Record<string, unknown>;
  readonly initialization?: Record<string, unknown>;
}

/** 受管主体身份描述。 */
export interface BrowserAuthorizationPrincipal {
  readonly issuer: string;
  readonly audience: string;
  readonly applicationId: string;
  readonly subjectId: string;
  readonly tenantId: string | null;
}

/** 策略查询返回的权威状态快照元数据。 */
export interface BrowserPolicyState {
  readonly schemaVersion: string;
  readonly targetId: string;
  readonly runtimeDomainId: string;
  readonly policyEpoch: string;
  readonly managerEpoch: string;
  readonly revision: string;
  readonly authorityState: 'active' | 'closing';
  readonly lastApplied: Record<string, unknown> | null;
}

/** 策略发布参数：直接提供完整 publication，或提供 compatibilityId 与结构化策略项。 */
export type BrowserPolicyPublishOptions =
  | {
      readonly publication: Record<string, unknown>;
      readonly compatibilityId?: undefined;
    }
  | {
      readonly publication?: undefined;
      readonly compatibilityId: string;
      readonly merge?: boolean;
      readonly operationSequence?: string | number | bigint;
      readonly operationId?: string;
      readonly candidateId?: string;
      readonly expectedRevision?: string | number | bigint;
      readonly snapshot?: Record<string, unknown>;
      readonly groups?: readonly Record<string, unknown>[];
      readonly bindings?: readonly Record<string, unknown>[];
      readonly retiredIds?: {
        readonly groups: readonly string[];
        readonly bindings: readonly string[];
      };
    };

/** 受管资源 owner 创建参数。 */
export interface BrowserManagedOwnerOptions {
  readonly identity?: Record<string, unknown>;
  readonly principal?: Partial<BrowserAuthorizationPrincipal>;
  readonly sessionId?: string;
  readonly authenticatedAtMs?: string | number | bigint;
  readonly validUntilMs?: string | number | bigint;
  readonly resourceDomain?: string;
  readonly maximumContexts?: string | number | bigint;
}

/** grant 签发参数。 */
export interface BrowserGrantIssueOptions {
  readonly uri?: string;
  readonly scopeKind?: BrowserGrantScopeKind;
  readonly actions?: readonly string[];
  readonly expiresAtMs?: string | number | bigint;
  readonly grantTtlMs?: number;
}

/** grant 签发或撤销结果（撤销成功时 grant 为已清零的 32 字节缓冲区）。 */
export interface BrowserGrantResult {
  readonly grant: Uint8Array;
  readonly generation: bigint;
}

/** 一步式浏览器文件授权会话参数。 */
export interface BrowserFilesystemSessionOptions {
  readonly compatibilityId: string;
  readonly rootId?: string;
  readonly uri?: string;
  readonly scopeKind?: BrowserGrantScopeKind;
  readonly actions?: readonly string[];
  readonly grantActions?: readonly string[];
  readonly effect?: 'allow' | 'deny';
  readonly principal?: Partial<BrowserAuthorizationPrincipal>;
  readonly sessionId?: string;
  readonly authenticatedAtMs?: string | number | bigint;
  readonly policyValidUntilMs?: string | number | bigint;
  readonly policyTtlMs?: number;
  readonly expiresAtMs?: string | number | bigint;
  readonly grantTtlMs?: number;
  readonly maximumContexts?: string | number | bigint;
  readonly groupId?: string;
  readonly bindingId?: string;
  readonly displayName?: string;
  readonly description?: string;
}

/** 已授权的浏览器文件访问会话，封装 owner、grant、已验证 OfslContext 与撤权/清理入口。 */
export interface BrowserFilesystemAuthorizedSession {
  readonly authority: OfslBrowserFilesystemAuthority;
  readonly owner: Uint8Array;
  readonly grant: Uint8Array;
  readonly generation: bigint;
  readonly context: OfslContext;
  readonly policyResult: Record<string, unknown>;
  revoke(): BrowserGrantResult | undefined;
  destroy(): Promise<void>;
}

const OFSN_OK = 0;
const OFSN_ERR_BUFFER_TOO_SMALL = -3;
const TOKEN_BYTES = 32;
const INITIAL_JSON_OUTPUT_BYTES = 4096;
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();
const ZERO_TOKEN_BYTES = new Uint8Array(TOKEN_BYTES);
const authorityConstructorToken = Symbol('ofsl.browser.filesystem.authority');

export const BROWSER_VOLATILE_FS_PROVIDER_ID = 'browser-volatile-fs-v1' as const;
export const OFSL_GRANT_SCOPE_EXACT = 1 as const;
export const OFSL_GRANT_SCOPE_SUBTREE = 2 as const;
export const DEFAULT_BROWSER_FILESYSTEM_ACTIONS: readonly string[] = Object.freeze([
  'filesystem.close',
  'filesystem.read',
  'filesystem.stat',
  'filesystem.write',
]);

const DEFAULT_PRINCIPAL: BrowserAuthorizationPrincipal = Object.freeze({
  issuer: 'openfsn-browser-host',
  audience: 'openfsn-ofsl-filesystem',
  applicationId: 'openfsn-web-app',
  subjectId: 'browser-session',
  tenantId: null,
});

function asciiCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function assertWasmModule(wasm: unknown): asserts wasm is OfslWasmModule {
  const candidate = wasm as OfslWasmModule | null;
  if (!candidate || typeof candidate.call !== 'function' || typeof candidate.getExport !== 'function'
      || typeof candidate.toError !== 'function' || typeof candidate.bindVerifiedContext !== 'function') {
    throw new TypeError('createBrowserFilesystemAuthority 需要有效的 OfslWasmModule 实例');
  }
}

function assertToken(value: unknown, label: string): asserts value is Uint8Array {
  if (!(value instanceof Uint8Array) || value.byteLength !== TOKEN_BYTES) {
    throw new TypeError(`${label} 必须是 ${TOKEN_BYTES} 字节 Uint8Array`);
  }
}

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${label} 必须是非空字符串`);
  }
}

function assertUint64BigInt(value: unknown, label: string): asserts value is bigint {
  if (typeof value !== 'bigint' || value < 0n || value > 0xffff_ffff_ffff_ffffn) {
    throw new RangeError(`${label} 必须是无符号 64 位 bigint`);
  }
}

function normalizePositiveTtlMs(value: unknown, fallback: number, label: string): number {
  const actual = value === undefined ? fallback : value;
  if (typeof actual !== 'number' || !Number.isSafeInteger(actual) || actual <= 0) {
    throw new RangeError(`${label} 必须是正安全整数（毫秒）`);
  }
  return actual;
}

function normalizeUint64Like(value: unknown, label: string): bigint {
  if (typeof value === 'bigint') {
    assertUint64BigInt(value, label);
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`${label} 必须是非负安全整数`);
    }
    return BigInt(value);
  }
  if (typeof value === 'string' && /^\d+$/u.test(value)) {
    const parsed = BigInt(value);
    assertUint64BigInt(parsed, label);
    return parsed;
  }
  throw new TypeError(`${label} 必须是无符号 64 位整数（bigint、非负安全整数或十进制字符串）`);
}

function normalizeScopeKind(scopeKind: unknown): { numeric: 1 | 2; text: 'exact' | 'subtree' } {
  if (scopeKind === 'exact' || scopeKind === OFSL_GRANT_SCOPE_EXACT) {
    return { numeric: OFSL_GRANT_SCOPE_EXACT, text: 'exact' };
  }
  if (scopeKind === 'subtree' || scopeKind === OFSL_GRANT_SCOPE_SUBTREE) {
    return { numeric: OFSL_GRANT_SCOPE_SUBTREE, text: 'subtree' };
  }
  throw new TypeError('scopeKind 必须是 "exact"、"subtree"、1 或 2');
}

function normalizeRoots(roots: unknown): Array<Readonly<Required<BrowserFilesystemRootConfig>>> {
  const list = roots === undefined
    ? [{ rootId: 'root', resourceDomain: 'filesystem', uriRoot: 'datafile://root' }]
    : roots;
  if (!Array.isArray(list) || list.length === 0) {
    throw new TypeError('roots 必须是非空数组');
  }
  return list.map((raw, index) => {
    if (!raw || typeof raw !== 'object') {
      throw new TypeError(`roots[${index}] 必须是对象`);
    }
    const item = raw as BrowserFilesystemRootConfig;
    const rootId = item.rootId;
    const resourceDomain = item.resourceDomain ?? 'filesystem';
    const uriRoot = item.uriRoot;
    assertNonEmptyString(rootId, `roots[${index}].rootId`);
    assertNonEmptyString(resourceDomain, `roots[${index}].resourceDomain`);
    assertNonEmptyString(uriRoot, `roots[${index}].uriRoot`);
    return Object.freeze({ rootId, resourceDomain, uriRoot });
  });
}

function normalizeActions(actions: unknown): string[] {
  const list = actions === undefined ? DEFAULT_BROWSER_FILESYSTEM_ACTIONS : actions;
  if (!Array.isArray(list) || list.some((item) => typeof item !== 'string' || item.length === 0)) {
    throw new TypeError('actions 必须是非空字符串数组');
  }
  return [...new Set(list as string[])].sort(asciiCompare);
}

function normalizePrincipal(principal: Partial<BrowserAuthorizationPrincipal> = {}): BrowserAuthorizationPrincipal {
  if (!principal || typeof principal !== 'object') {
    throw new TypeError('principal 必须是对象');
  }
  const merged: BrowserAuthorizationPrincipal = {
    issuer: principal.issuer ?? DEFAULT_PRINCIPAL.issuer,
    audience: principal.audience ?? DEFAULT_PRINCIPAL.audience,
    applicationId: principal.applicationId ?? DEFAULT_PRINCIPAL.applicationId,
    subjectId: principal.subjectId ?? DEFAULT_PRINCIPAL.subjectId,
    tenantId: principal.tenantId ?? DEFAULT_PRINCIPAL.tenantId,
  };
  for (const field of ['issuer', 'audience', 'applicationId', 'subjectId'] as const) {
    assertNonEmptyString(merged[field], `principal.${field}`);
  }
  if (merged.tenantId !== null) {
    assertNonEmptyString(merged.tenantId, 'principal.tenantId');
  }
  return merged;
}

function createUuidV4(counter: number): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  const suffix = String(counter).padStart(12, '0');
  return `00000000-0000-4000-8000-${suffix}`;
}

function writeBytes(mem: MemoryArena, bytes: Uint8Array): { ptr: number | bigint; len: bigint } {
  const ptr = mem.alloc(bytes.byteLength === 0 ? 1 : bytes.byteLength);
  if (bytes.byteLength > 0) mem.write(ptr, bytes);
  return { ptr, len: toU64Arg(bytes.byteLength) };
}

function wipeTokenPtr(mem: MemoryArena, ptr: number | bigint): void {
  if (!isZeroPointer(ptr)) {
    mem.write(ptr, ZERO_TOKEN_BYTES);
  }
}

function callJsonOutput<T>(
  wasm: OfslWasmModule,
  invoke: (mem: MemoryArena, outPtr: number | bigint, cap: bigint, lenPtr: number | bigint) => unknown,
): T {
  return wasm.call((mem) => {
    const lenPtr = mem.alloc(8);
    let capacity = INITIAL_JSON_OUTPUT_BYTES;
    let outPtr = mem.alloc(capacity);
    let status = Number(invoke(mem, outPtr, toU64Arg(capacity), lenPtr));
    if (status === OFSN_ERR_BUFFER_TOO_SMALL) {
      mem.free(outPtr);
      capacity = mem.readU64AsSafeNumber(lenPtr);
      outPtr = mem.alloc(capacity === 0 ? 1 : capacity);
      status = Number(invoke(mem, outPtr, toU64Arg(capacity), lenPtr));
    }
    if (status !== OFSN_OK) {
      throw wasm.toError(wasm.moduleName, status);
    }
    const outLength = mem.readU64AsSafeNumber(lenPtr);
    if (outLength > capacity) {
      throw wasm.toError(wasm.moduleName, -999);
    }
    const bytes = mem.read(outPtr, outLength);
    return parseStrictJson(bytes, {
      maxBytes: OFSL_SECURITY_LIMITS.structuredMaxBytes.hardMax.json,
      label: 'browserFilesystemAuthorization',
    }) as T;
  });
}

function callTokenOutput(
  wasm: OfslWasmModule,
  invoke: (mem: MemoryArena, outPtr: number | bigint, cap: bigint, lenPtr: number | bigint) => unknown,
): Uint8Array {
  return wasm.call((mem) => {
    const outPtr = mem.alloc(TOKEN_BYTES);
    const lenPtr = mem.alloc(8);
    try {
      const status = Number(invoke(mem, outPtr, toU64Arg(TOKEN_BYTES), lenPtr));
      if (status !== OFSN_OK) {
        throw wasm.toError(wasm.moduleName, status);
      }
      const outLength = mem.readU64AsSafeNumber(lenPtr);
      if (outLength !== TOKEN_BYTES) {
        throw wasm.toError(wasm.moduleName, -999);
      }
      return mem.read(outPtr, TOKEN_BYTES);
    } finally {
      wipeTokenPtr(mem, outPtr);
    }
  });
}

/** 绑定单个 WASM 实例的浏览器受管文件授权宿主封装；仅可经 createBrowserFilesystemAuthority 创建。 */
export class OfslBrowserFilesystemAuthority {
  #wasm: OfslWasmModule;
  #authorityToken: Uint8Array;
  #providerId: string;
  #targetId: string;
  #roots: readonly BrowserFilesystemRootConfig[];
  #operationSequence = 0n;
  #uuidCounter = 1;
  #closed = false;
  #groups: Record<string, unknown>[] = [];
  #bindings: Record<string, unknown>[] = [];
  #retiredGroups: string[] = [];
  #retiredBindings: string[] = [];

  constructor(
    token: symbol,
    wasm: OfslWasmModule,
    config: {
      authorityToken: Uint8Array;
      providerId: string;
      targetId: string;
      roots: readonly BrowserFilesystemRootConfig[];
    },
  ) {
    if (token !== authorityConstructorToken) {
      throw new TypeError('OfslBrowserFilesystemAuthority 必须由 createBrowserFilesystemAuthority 创建');
    }
    assertWasmModule(wasm);
    assertToken(config.authorityToken, 'authorityToken');
    this.#wasm = wasm;
    this.#authorityToken = config.authorityToken.slice();
    this.#providerId = config.providerId;
    this.#targetId = config.targetId;
    this.#roots = Object.freeze(config.roots);
  }

  get wasm(): OfslWasmModule { return this.#wasm; }
  get providerId(): string { return this.#providerId; }
  get targetId(): string { return this.#targetId; }
  get roots(): readonly BrowserFilesystemRootConfig[] { return this.#roots; }
  get authorityToken(): Uint8Array { return this.#authorityToken.slice(); }
  get closed(): boolean { return this.#closed; }

  #assertOpen(): void {
    if (this.#closed) {
      throw this.#wasm.toError(this.#wasm.moduleName, -4);
    }
  }

  /** 查询当前受管策略 epoch、revision 与 authority 状态。 */
  queryPolicy(): BrowserPolicyState {
    this.#assertOpen();
    const token = this.#authorityToken;
    const fn = this.#wasm.getExport('ofsn_policy_query_v1');
    return callJsonOutput<BrowserPolicyState>(this.#wasm, (mem, outPtr, cap, lenPtr) => {
      const tokenBuf = writeBytes(mem, token);
      try {
        return fn(tokenBuf.ptr, tokenBuf.len, outPtr, cap, lenPtr);
      } finally {
        wipeTokenPtr(mem, tokenBuf.ptr);
      }
    });
  }

  /** 显式发布策略快照（可传入完整 publication 对象或结构化快捷参数）。 */
  publishPolicy(options: BrowserPolicyPublishOptions): Record<string, unknown> {
    this.#assertOpen();
    if (!options || typeof options !== 'object') {
      throw new TypeError('publishPolicy 需要对象参数');
    }
    const current = this.queryPolicy();
    const remoteHighWater = current.lastApplied?.operationSequence !== undefined
      ? normalizeUint64Like(current.lastApplied.operationSequence, 'lastApplied.operationSequence')
      : 0n;
    const baseSequence = this.#operationSequence > remoteHighWater ? this.#operationSequence : remoteHighWater;

    let publication = options.publication;
    let nextSnapshot: Record<string, unknown> | null = null;
    let submittedSequence: bigint | null = null;
    if (!publication) {
      assertNonEmptyString(options.compatibilityId, 'compatibilityId');
      const nextRevision = String(BigInt(current.revision) + 1n);
      submittedSequence = options.operationSequence !== undefined
        ? normalizeUint64Like(options.operationSequence, 'operationSequence')
        : baseSequence + 1n;
      const sequenceText = String(submittedSequence);
      const operationId = options.operationId ?? `${current.managerEpoch}:${sequenceText}`;
      const candidateId = options.candidateId ?? createUuidV4(this.#uuidCounter++);
      if (options.snapshot) {
        nextSnapshot = options.snapshot;
      } else {
        const groups = (options.merge === true
          ? [...this.#groups, ...(options.groups ?? [])]
          : [...(options.groups ?? [])]
        ).sort((a, b) => asciiCompare(String(a.id), String(b.id)));
        const bindings = (options.merge === true
          ? [...this.#bindings, ...(options.bindings ?? [])]
          : [...(options.bindings ?? [])]
        ).sort((a, b) => asciiCompare(String(a.id), String(b.id)));
        const nextGroupIds = new Set(groups.map((item) => item.id));
        const nextBindingIds = new Set(bindings.map((item) => item.id));
        const retiredIds = options.retiredIds ?? {
          groups: [...new Set([
            ...this.#retiredGroups,
            ...this.#groups.map((item) => String(item.id)).filter((id) => !nextGroupIds.has(id)),
          ])].sort(asciiCompare),
          bindings: [...new Set([
            ...this.#retiredBindings,
            ...this.#bindings.map((item) => String(item.id)).filter((id) => !nextBindingIds.has(id)),
          ])].sort(asciiCompare),
        };
        nextSnapshot = {
          schemaVersion: '1',
          targetId: this.#targetId,
          policyEpoch: current.policyEpoch,
          revision: nextRevision,
          catalog: { schemaVersion: '1', compatibilityId: options.compatibilityId },
          groups,
          bindings,
          retiredIds,
        };
      }
      publication = {
        schemaVersion: '1',
        targetId: this.#targetId,
        policyEpoch: current.policyEpoch,
        managerEpoch: current.managerEpoch,
        candidateId,
        operationId,
        operationSequence: sequenceText,
        expectedRevision: String(options.expectedRevision ?? current.revision),
        snapshot: nextSnapshot,
      };
    } else {
      if (publication.snapshot && typeof publication.snapshot === 'object') {
        nextSnapshot = publication.snapshot as Record<string, unknown>;
      }
      if (publication.operationSequence !== undefined) {
        submittedSequence = normalizeUint64Like(publication.operationSequence, 'publication.operationSequence');
      }
    }
    const payload = TEXT_ENCODER.encode(JSON.stringify(publication));
    const token = this.#authorityToken;
    const fn = this.#wasm.getExport('ofsn_policy_publish_v1');
    const result = callJsonOutput<Record<string, unknown>>(this.#wasm, (mem, outPtr, cap, lenPtr) => {
      const tokenBuf = writeBytes(mem, token);
      const bodyBuf = writeBytes(mem, payload);
      try {
        return fn(tokenBuf.ptr, tokenBuf.len, bodyBuf.ptr, bodyBuf.len, outPtr, cap, lenPtr);
      } finally {
        wipeTokenPtr(mem, tokenBuf.ptr);
      }
    });
    if (submittedSequence !== null && submittedSequence > this.#operationSequence) {
      this.#operationSequence = submittedSequence;
    }
    if (nextSnapshot && Array.isArray(nextSnapshot.groups) && Array.isArray(nextSnapshot.bindings)) {
      this.#groups = structuredClone(nextSnapshot.groups) as Record<string, unknown>[];
      this.#bindings = structuredClone(nextSnapshot.bindings) as Record<string, unknown>[];
      const retired = nextSnapshot.retiredIds as { groups?: string[]; bindings?: string[] } | undefined;
      this.#retiredGroups = [...(retired?.groups ?? this.#retiredGroups)].sort(asciiCompare);
      this.#retiredBindings = [...(retired?.bindings ?? this.#retiredBindings)].sort(asciiCompare);
    }
    return result;
  }

  /** 创建受管资源 owner，返回 32 字节不透明 owner 令牌。 */
  createManagedOwner(options: BrowserManagedOwnerOptions = {}): Uint8Array {
    this.#assertOpen();
    if (!options || typeof options !== 'object') {
      throw new TypeError('createManagedOwner 需要对象参数');
    }
    const now = Date.now();
    const identity = options.identity ?? {
      schemaVersion: '1',
      principal: {
        ...normalizePrincipal(options.principal),
        sessionId: options.sessionId ?? 'session',
        authenticatedAtMs: String(options.authenticatedAtMs !== undefined
          ? normalizeUint64Like(options.authenticatedAtMs, 'authenticatedAtMs')
          : BigInt(now - 100)),
        validUntilMs: String(options.validUntilMs !== undefined
          ? normalizeUint64Like(options.validUntilMs, 'validUntilMs')
          : BigInt(now + 300_000)),
      },
      resourceDomain: options.resourceDomain ?? 'filesystem',
      maximumContexts: String(normalizeUint64Like(options.maximumContexts ?? '8', 'maximumContexts')),
    };
    const payload = TEXT_ENCODER.encode(JSON.stringify(identity));
    const token = this.#authorityToken;
    const fn = this.#wasm.getExport('ofsn_resource_owner_create_managed_v1');
    return callTokenOutput(this.#wasm, (mem, outPtr, cap, lenPtr) => {
      const tokenBuf = writeBytes(mem, token);
      const bodyBuf = writeBytes(mem, payload);
      try {
        return fn(tokenBuf.ptr, tokenBuf.len, bodyBuf.ptr, bodyBuf.len, outPtr, cap, lenPtr);
      } finally {
        wipeTokenPtr(mem, tokenBuf.ptr);
      }
    });
  }

  /** 签发文件访问 grant，返回 32 字节 grant 令牌与 generation。 */
  issueGrant(ownerToken: Uint8Array, options: BrowserGrantIssueOptions = {}): BrowserGrantResult {
    this.#assertOpen();
    assertToken(ownerToken, 'ownerToken');
    if (!options || typeof options !== 'object') {
      throw new TypeError('issueGrant 需要对象参数');
    }
    const uri = options.uri ?? this.#roots[0].uriRoot;
    assertNonEmptyString(uri, 'uri');
    const scope = normalizeScopeKind(options.scopeKind ?? 'subtree');
    const actions = normalizeActions(options.actions);
    const expiresAtMs = options.expiresAtMs !== undefined
      ? normalizeUint64Like(options.expiresAtMs, 'expiresAtMs')
      : BigInt(Date.now() + normalizePositiveTtlMs(options.grantTtlMs, 60_000, 'grantTtlMs'));
    const uriBytes = TEXT_ENCODER.encode(uri);
    const actionsBytes = TEXT_ENCODER.encode(JSON.stringify(actions));
    const authority = this.#authorityToken;
    const fn = this.#wasm.getExport('ofsn_grant_issue_v1');
    return this.#wasm.call((mem) => {
      const authBuf = writeBytes(mem, authority);
      const ownerBuf = writeBytes(mem, ownerToken);
      const uriBuf = writeBytes(mem, uriBytes);
      const actionsBuf = writeBytes(mem, actionsBytes);
      const grantPtr = mem.alloc(TOKEN_BYTES);
      const lenPtr = mem.alloc(8);
      const genPtr = mem.alloc(8);
      try {
        const status = Number(fn(
          authBuf.ptr, authBuf.len,
          ownerBuf.ptr, ownerBuf.len,
          uriBuf.ptr, uriBuf.len,
          scope.numeric,
          actionsBuf.ptr, actionsBuf.len,
          expiresAtMs,
          grantPtr, toU64Arg(TOKEN_BYTES), lenPtr, genPtr,
        ));
        if (status !== OFSN_OK) {
          throw this.#wasm.toError(this.#wasm.moduleName, status);
        }
        if (mem.readU64AsSafeNumber(lenPtr) !== TOKEN_BYTES) {
          throw this.#wasm.toError(this.#wasm.moduleName, -999);
        }
        return {
          grant: mem.read(grantPtr, TOKEN_BYTES),
          generation: mem.readU64(genPtr),
        };
      } finally {
        wipeTokenPtr(mem, authBuf.ptr);
        wipeTokenPtr(mem, ownerBuf.ptr);
        wipeTokenPtr(mem, grantPtr);
      }
    });
  }

  /** 撤销已签发 grant；返回已清零 grant 副本与新 generation（全 0 输入幂等返回 0n）。 */
  revokeGrant(grantToken: Uint8Array, expectedGeneration: bigint): BrowserGrantResult {
    this.#assertOpen();
    assertToken(grantToken, 'grantToken');
    assertUint64BigInt(expectedGeneration, 'expectedGeneration');
    const authority = this.#authorityToken;
    const fn = this.#wasm.getExport('ofsn_grant_revoke_v1');
    return this.#wasm.call((mem) => {
      const authBuf = writeBytes(mem, authority);
      const grantBuf = writeBytes(mem, grantToken);
      const outGenPtr = mem.alloc(8);
      // WHY：全 0 token 路径下 C ABI 直接返回 OFSN_OK 且不写 *out_generation，须先清零防读脏内存。
      this.#wasm.writeCallbackUint64(outGenPtr, 0n);
      try {
        const status = Number(fn(
          authBuf.ptr, authBuf.len,
          grantBuf.ptr, grantBuf.len,
          expectedGeneration,
          outGenPtr,
        ));
        if (status !== OFSN_OK) {
          throw this.#wasm.toError(this.#wasm.moduleName, status);
        }
        return {
          grant: mem.read(grantBuf.ptr, TOKEN_BYTES),
          generation: mem.readU64(outGenPtr),
        };
      } finally {
        wipeTokenPtr(mem, authBuf.ptr);
        wipeTokenPtr(mem, grantBuf.ptr);
      }
    });
  }

  /** 将受管 authority/owner/grant 绑定为公开 OfslContext。 */
  bindVerifiedContext(ownerToken: Uint8Array, grantToken: Uint8Array, expectedGeneration: bigint): Promise<OfslContext> {
    this.#assertOpen();
    assertToken(ownerToken, 'ownerToken');
    assertToken(grantToken, 'grantToken');
    assertUint64BigInt(expectedGeneration, 'expectedGeneration');
    return this.#wasm.bindVerifiedContext(this.#authorityToken, ownerToken, grantToken, expectedGeneration);
  }

  /** 关闭单个受管 owner 及其资源（若仍存在活跃句柄/在途请求，原样抛出 -7 OFSN_ERR_BUSY）。 */
  closeOwner(ownerToken: Uint8Array): void {
    assertToken(ownerToken, 'ownerToken');
    const fn = this.#wasm.getExport('ofsn_resource_owner_close_v1');
    this.#wasm.call((mem) => {
      const ownerBuf = writeBytes(mem, ownerToken);
      try {
        const status = Number(fn(ownerBuf.ptr, ownerBuf.len));
        if (status !== OFSN_OK) {
          throw this.#wasm.toError(this.#wasm.moduleName, status);
        }
      } finally {
        wipeTokenPtr(mem, ownerBuf.ptr);
      }
    });
  }

  /** 强制关闭单个受管 owner。 */
  shutdownOwner(ownerToken: Uint8Array): void {
    assertToken(ownerToken, 'ownerToken');
    const fn = this.#wasm.getExport('ofsn_resource_owner_shutdown_v1');
    this.#wasm.call((mem) => {
      const ownerBuf = writeBytes(mem, ownerToken);
      try {
        const status = Number(fn(ownerBuf.ptr, ownerBuf.len));
        if (status !== OFSN_OK) {
          throw this.#wasm.toError(this.#wasm.moduleName, status);
        }
      } finally {
        wipeTokenPtr(mem, ownerBuf.ptr);
      }
    });
  }

  /** 一步式受管文件授权：预校验参数后顺序执行发布策略、创建 owner、签发 grant 与绑定 OfslContext。 */
  async authorizeFilesystemSession(options: BrowserFilesystemSessionOptions): Promise<BrowserFilesystemAuthorizedSession> {
    this.#assertOpen();
    if (!options || typeof options !== 'object') {
      throw new TypeError('authorizeFilesystemSession 需要对象参数');
    }
    assertNonEmptyString(options.compatibilityId, 'compatibilityId');
    const rootId = options.rootId ?? this.#roots[0].rootId;
    const root = this.#roots.find((item) => item.rootId === rootId);
    if (!root) {
      throw new TypeError(`未知 rootId：${String(rootId)}`);
    }
    const uri = options.uri ?? root.uriRoot;
    assertNonEmptyString(uri, 'uri');
    const scope = normalizeScopeKind(options.scopeKind ?? 'subtree');
    const actions = normalizeActions(options.actions);
    const grantActions = normalizeActions(options.grantActions ?? actions);
    const effect = options.effect ?? 'allow';
    if (effect !== 'allow' && effect !== 'deny') {
      throw new TypeError('effect 必须是 "allow" 或 "deny"');
    }
    const principal = normalizePrincipal(options.principal);
    const sessionId = options.sessionId ?? 'session';
    assertNonEmptyString(sessionId, 'sessionId');
    const now = Date.now();
    const policyTtlMs = normalizePositiveTtlMs(options.policyTtlMs, 300_000, 'policyTtlMs');
    const grantTtlMs = normalizePositiveTtlMs(options.grantTtlMs, 60_000, 'grantTtlMs');
    const authenticatedAtMs = options.authenticatedAtMs !== undefined
      ? normalizeUint64Like(options.authenticatedAtMs, 'authenticatedAtMs')
      : BigInt(now - 100);
    const policyValidUntilMs = options.policyValidUntilMs !== undefined
      ? normalizeUint64Like(options.policyValidUntilMs, 'policyValidUntilMs')
      : BigInt(now + policyTtlMs);
    const expiresAtMs = options.expiresAtMs !== undefined
      ? normalizeUint64Like(options.expiresAtMs, 'expiresAtMs')
      : BigInt(now + grantTtlMs);
    const maximumContexts = normalizeUint64Like(options.maximumContexts ?? '8', 'maximumContexts');

    const groupId = options.groupId ?? createUuidV4(this.#uuidCounter++);
    const bindingId = options.bindingId ?? createUuidV4(this.#uuidCounter++);
    const policyResult = this.publishPolicy({
      compatibilityId: options.compatibilityId,
      merge: true,
      groups: [{
        id: groupId,
        revision: '1',
        displayName: options.displayName ?? 'browser-filesystem-access',
        description: options.description ?? '',
        actions,
      }],
      bindings: [{
        id: bindingId,
        revision: '1',
        principal: { ...principal, session: { mode: 'exact', sessionId } },
        groupId,
        resource: {
          kind: 'filesystem',
          resourceDomain: root.resourceDomain ?? 'filesystem',
          rootId: root.rootId,
          uri,
          scopeKind: scope.text,
        },
        effect,
        validUntilMs: String(policyValidUntilMs),
      }],
    });
    const owner = this.createManagedOwner({
      principal,
      sessionId,
      authenticatedAtMs,
      validUntilMs: policyValidUntilMs,
      resourceDomain: root.resourceDomain,
      maximumContexts,
    });
    let context: OfslContext | null = null;
    try {
      const issued = this.issueGrant(owner, {
        uri,
        scopeKind: scope.numeric,
        actions: grantActions,
        expiresAtMs,
      });
      context = await this.bindVerifiedContext(owner, issued.grant, issued.generation);
      const authority = this;
      const internalOwner = owner;
      const internalGrant = issued.grant;
      const publicOwner = internalOwner.slice();
      const publicGrant = internalGrant.slice();
      let revoked = false;
      let destroyed = false;
      let destroyPromise: Promise<void> | null = null;
      const activeContext = context;
      return {
        authority,
        owner: publicOwner,
        grant: publicGrant,
        generation: issued.generation,
        context: activeContext,
        policyResult,
        revoke() {
          if (revoked) return undefined;
          const result = authority.revokeGrant(internalGrant, issued.generation);
          internalGrant.fill(0);
          revoked = true;
          return result;
        },
        destroy() {
          if (destroyed) return Promise.resolve();
          if (destroyPromise) return destroyPromise;
          const run = Promise.resolve().then(async () => {
            await activeContext.destroy();
            const isClosing = authority.closed || authority.queryPolicy().authorityState === 'closing';
            if (!isClosing) {
              authority.closeOwner(internalOwner);
            }
            internalGrant.fill(0);
            internalOwner.fill(0);
            destroyed = true;
          });
          destroyPromise = run;
          return run.finally(() => {
            if (destroyPromise === run) destroyPromise = null;
          });
        },
      };
    } catch (error) {
      if (context) {
        try { await context.destroy(); } catch { /* 保留原始授权失败原因。 */ }
      }
      if (!this.#closed) {
        try { this.closeOwner(owner); } catch { /* 保留原始授权失败原因。 */ }
      }
      owner.fill(0);
      throw error;
    }
  }

  /** 关闭并释放当前受管 authority（卸载页面生命周期监听并吊销全部下属 grant，幂等）。 */
  shutdown(): void {
    if (this.#closed) return;
    const token = this.#authorityToken;
    const fn = this.#wasm.getExport('ofsn_host_authority_shutdown_v1');
    const status = this.#wasm.call((mem) => {
      const tokenBuf = writeBytes(mem, token);
      try {
        const code = Number(fn(tokenBuf.ptr, tokenBuf.len));
        if (code === OFSN_OK) {
          this.#authorityToken.fill(0);
        }
        return code;
      } finally {
        wipeTokenPtr(mem, tokenBuf.ptr);
      }
    });
    if (status !== OFSN_OK) {
      throw this.#wasm.toError(this.#wasm.moduleName, status);
    }
    this.#closed = true;
  }
}

/** 在浏览器受管宿主中创建文件授权 authority（默认使用 browser-volatile-fs-v1 易失 MEMFS）。 */
export function createBrowserFilesystemAuthority(
  wasm: OfslWasmModule,
  options: BrowserFilesystemAuthorityOptions = {},
): OfslBrowserFilesystemAuthority {
  assertWasmModule(wasm);
  if (!options || typeof options !== 'object') {
    throw new TypeError('createBrowserFilesystemAuthority options 必须是对象');
  }
  const providerId = options.providerId ?? BROWSER_VOLATILE_FS_PROVIDER_ID;
  const targetId = options.targetId ?? 'browser-filesystem-host';
  assertNonEmptyString(providerId, 'providerId');
  assertNonEmptyString(targetId, 'targetId');
  const roots = normalizeRoots(options.roots);
  const limits = options.limits ?? {};
  if (!limits || typeof limits !== 'object' || Array.isArray(limits)) {
    throw new TypeError('limits 必须是对象');
  }
  const initialization = options.initialization ?? { mode: 'new_volatile_epoch' };
  if (!initialization || typeof initialization !== 'object' || Array.isArray(initialization)) {
    throw new TypeError('initialization 必须是对象');
  }
  const config = {
    schemaVersion: '1',
    targetId,
    limits,
    providerId,
    roots,
    initialization,
  };
  const payload = TEXT_ENCODER.encode(JSON.stringify(config));
  const fn = wasm.getExport('ofsn_trusted_application_authority_create_v1');
  const authorityToken = callTokenOutput(wasm, (mem, outPtr, cap, lenPtr) => {
    const bodyBuf = writeBytes(mem, payload);
    if (isZeroPointer(bodyBuf.ptr)) throw wasm.toError(wasm.moduleName, -6);
    return fn(bodyBuf.ptr, bodyBuf.len, outPtr, cap, lenPtr);
  });
  return new OfslBrowserFilesystemAuthority(authorityConstructorToken, wasm, {
    authorityToken,
    providerId,
    targetId,
    roots,
  });
}
