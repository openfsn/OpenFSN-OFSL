// 受管 WebSocket Gateway 驱动的 network_server 浏览器适配器。

import {
  GatewayClient,
  LISTENER_DISPOSED,
  LISTENER_LISTENING,
  MAX_HTTP_PAYLOAD_BYTES,
  MAX_SSE_EVENT_BYTES,
  MAX_SSE_STREAMS,
  PLACEMENT_AUTO,
  PLACEMENT_GATEWAY,
  PLACEMENT_LOCAL,
  PROTOCOL_HTTP,
  PROTOCOL_WEBSOCKET,
  PROVIDER_AUTO,
  PROVIDER_WEBSOCKET_GATEWAY,
  SESSION_CLOSED,
  SESSION_DISPOSED,
  SESSION_OPEN,
  type ServerFrame,
  bytes,
  decodeHttpPayloadJson,
  decodeJson,
  encodeJson,
  errOf,
  extractRangeHeader,
  formatSseEventBytes,
  fromBase64,
  gatewayIdentity,
  invalidArgError,
  listenError,
  normalizeEndpoint,
  normalizeHandle,
  normalizeWireHeaders,
  permissionError,
  protocolName,
  providerError,
  readResult,
  requiredText,
  singleInput,
  toBase64,
  unsupportedError,
  validateOutboundFrame,
  wireEndpoint,
} from './browserNetworkServerCodec.js';
import { allocateBrowserNetworkHandle } from './browserNetworkHandle.js';
import {
  assertNetworkOperationPermission,
  normalizeNetworkPermissionScopes,
  registerBrowserNetworkAdapter,
} from './browserNetworkPermissions.js';
import { getValidatedContextInputHandle } from './contextInput.js';
import type { BrowserNetworkServerModuleFactoryOptions, RawWasmInstanceLike } from './runtimeTypes.js';

// WHY：Standard Web 不能本地监听，只有受管 Gateway placement 可以提供同一 Server 公共语义。

interface ServerOperation {
  handle: number;
  settled: boolean;
  result: Record<string, unknown> | null;
  error: unknown;
  promise: Promise<void>;
  cancel?: () => void;
}

interface QueuedHttpRequest {
  session: ServerSessionState;
  frame: ServerFrame;
}

interface PendingHttpRequestState {
  session: ServerSessionState;
  streaming: boolean;
}

interface ServerListenerState {
  handle: number;
  remoteId: string;
  client: GatewayClient;
  protocol: number;
  endpoint: Record<string, unknown>;
  requestedPlacement: number;
  state: number;
  queuedSessions: number[];
  acceptors: Array<{ resolve: (v: { session: number }) => void; reject: (e: unknown) => void }>;
  queuedHttpRequests: QueuedHttpRequest[];
  httpRequestWaiters: Array<{ resolve: (req: QueuedHttpRequest) => void; reject: (e: unknown) => void }>;
  pendingHttpRequests: Map<string, PendingHttpRequestState>;
  activeSseStreams: Set<string>;
}

interface ServerSessionState {
  handle: number;
  remoteId: string;
  client: GatewayClient;
  protocol: number;
  peer: Record<string, unknown>;
  local: Record<string, unknown>;
  state: number;
  acceptedByAccept: boolean;
  claimedByRequestQueue: boolean;
  frames: ServerFrame[];
  readers: Array<{ resolve: (frame: ServerFrame) => void; reject: (e: unknown) => void }>;
}

export function createBrowserNetworkServerModuleFactory(
  options: BrowserNetworkServerModuleFactoryOptions,
): (factoryOptions?: Record<string, unknown>) => RawWasmInstanceLike {
  return (factoryOptions: Record<string, unknown> = {}) => {
    const provider = new BrowserNetworkServerProvider(options);
    const instance: RawWasmInstanceLike = {
      exports: {
        memory: { buffer: new ArrayBuffer(0) },
        ofsn_context_destroy(handle: unknown) { provider.destroyContext(handle); return 0; },
      },
      __ofslFactoryOptions: factoryOptions,
    };
    return registerBrowserNetworkAdapter(instance, provider);
  };
}

export class BrowserNetworkServerProvider {
  #contexts = new Map<number, Set<string>>();
  #operations = new Map<number, ServerOperation>();
  #listeners = new Map<number, ServerListenerState>();
  #sessions = new Map<number, ServerSessionState>();
  #client: GatewayClient | null = null;
  #connecting: Promise<GatewayClient> | null = null;
  readonly WebSocket: typeof globalThis.WebSocket | undefined;
  readonly gatewayUrl: string;
  readonly protocolVersion: string;
  readonly tokenProvider: () => string | Promise<string>;

  constructor(options: BrowserNetworkServerModuleFactoryOptions) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('browser network Server options must be an object');
    this.WebSocket = options.WebSocket ?? globalThis.WebSocket;
    this.gatewayUrl = requiredText(options.gatewayUrl, 'gatewayUrl');
    this.protocolVersion = options.protocolVersion ?? 'ofsl-network-gateway/1';
    const provider = typeof options.tokenProvider === 'function'
      ? options.tokenProvider
      : typeof options.token === 'string' && options.token ? async () => options.token as string : null;
    if (!provider) throw new TypeError('Gateway tokenProvider 必须存在');
    this.tokenProvider = provider;
  }

  createContext(permissions: unknown): number {
    const handle = this.allocate();
    this.#contexts.set(handle, normalizeNetworkPermissionScopes(permissions, invalidArgError));
    return handle;
  }

  destroyContext(handle: unknown): void {
    if (!this.#contexts.delete(normalizeHandle(handle))) throw providerError(-4, 'OFSN_ERR_NOT_INITIALIZED', '权限上下文已释放');
  }

  async callNoHandle(name: string, inputs: unknown[]): Promise<unknown> {
    const rest = inputs.slice(1);
    const perm = (scope: string) => this.assertPermission(getValidatedContextInputHandle(inputs?.[0]), scope);
    if (name === 'ofsn_server_listen') {
      try { perm('listen'); } catch (error) { throw listenError(error, null); }
      return this.startListen(rest);
    }
    const routes: Record<string, [string, (args: unknown[]) => unknown]> = {
      ofsn_server_listener_accept: ['accept', (a) => this.startAccept(a)],
      ofsn_server_session_read: ['read', (a) => this.startRead(a)],
      ofsn_server_session_write: ['write', (a) => this.startWrite(a)],
      ofsn_server_session_close: ['close', (a) => this.startClose(a)],
      ofsn_server_listener_info: ['info', (a) => this.listenerInfo(a)],
      ofsn_server_session_info: ['info', (a) => this.sessionInfo(a)],
      ofsn_server_request_read: ['read', (a) => this.startNextRequest(a)],
      ofsn_server_request_write: ['write', (a) => this.startRespond(a)],
      ofsn_server_sse_event_write: ['write', (a) => this.startSendSseEvent(a)],
      ofsn_server_static_profile_write: ['write', () => { throw unsupportedError('浏览器端不支持静态托管'); }],
    };
    const route = routes[name];
    if (route) { perm(route[0]); return route[1](rest); }
    if (name.endsWith('_info')) throw unsupportedError(`不支持 ${name}`);
    if (name.endsWith('_operation_cancel')) { this.#operations.get(normalizeHandle(inputs?.[0]))?.cancel?.(); return undefined; }
    const operation = await this.complete(inputs?.[0]);
    if (name.endsWith('_operation_poll')) return { state: 1 };
    if (name === 'ofsn_server_listen_operation_take_listener') return operation.result?.listener;
    if (name === 'ofsn_server_listener_accept_operation_take_session') return operation.result?.session;
    if (name.endsWith('_operation_take')) return undefined;
    throw unsupportedError(`不支持 ${name}`);
  }

  async callBytesVector(name: string, handle: unknown): Promise<Uint8Array> {
    const { result } = await this.complete(handle);
    if (name === 'ofsn_server_session_read_operation_take_frame_info_json') return encodeJson(result?.metadata);
    if (name === 'ofsn_server_request_read_operation_take_info_json') return encodeJson(result?.info);
    if (name === 'ofsn_server_session_read_operation_take_payload_bytes'
        || name === 'ofsn_server_request_read_operation_take_payload_bytes') return new Uint8Array(result?.payload as Uint8Array);
    throw unsupportedError(`不支持 ${name}`);
  }

  async destroyHandle(name: string, handleInput: unknown): Promise<void> {
    const handle = normalizeHandle(handleInput);
    if (name.endsWith('_operation_destroy')) { this.#operations.delete(handle); return; }
    if (name === 'ofsn_server_listener_destroy') {
      const listener = this.#listeners.get(handle);
      if (!listener) return;
      listener.state = LISTENER_DISPOSED;
      const err = errOf(-4, 'OFSN_ERR_NOT_INITIALIZED', 'listener 已释放');
      while (listener.acceptors.length) listener.acceptors.shift()!.reject(err);
      while (listener.httpRequestWaiters.length) listener.httpRequestWaiters.shift()!.reject(err);
      listener.queuedHttpRequests.length = 0;
      listener.pendingHttpRequests.clear();
      listener.activeSseStreams.clear();
      try { listener.client.send({ type: 'listener_close', listenerId: listener.remoteId }); }
      finally { this.#listeners.delete(handle); }
      return;
    }
    if (name === 'ofsn_server_session_destroy') {
      const session = this.#sessions.get(handle);
      if (!session) return;
      session.state = SESSION_DISPOSED;
      try { session.client.send({ type: 'session_close', sessionId: session.remoteId }); }
      finally { this.#sessions.delete(handle); }
      return;
    }
    throw unsupportedError(`浏览器 Server Provider 不支持 ${name}`);
  }

  private startListen(inputs: unknown[]): number {
    let requestedPlacement: 1 | 2 | 3 | null = null;
    try {
      const options = decodeJson(singleInput(inputs, 'Server.listen')) as Record<string, unknown>;
      requestedPlacement = options?.placement === null
        ? PLACEMENT_AUTO
        : (options?.placement === PLACEMENT_LOCAL || options?.placement === PLACEMENT_GATEWAY || options?.placement === PLACEMENT_AUTO)
          ? (options.placement as 1 | 2 | 3)
          : null;
      if (options.placement === PLACEMENT_LOCAL) throw unsupportedError('Standard Web 不支持 local listener');
      if (options.placement !== null && options.placement !== PLACEMENT_GATEWAY && options.placement !== PLACEMENT_AUTO) {
        throw invalidArgError('Server placement 无效');
      }
      if (options.provider !== null && options.provider !== PROVIDER_AUTO && options.provider !== PROVIDER_WEBSOCKET_GATEWAY) {
        throw unsupportedError('Server provider mode 不可用');
      }
      const protocol = protocolName(options.protocol);
      const endpoint = normalizeEndpoint(options.endpoint);
      return this.operation(this.getClient().then(async (client) => {
        const remote = await client.request({ type: 'listen', protocol, host: endpoint.address.value, port: endpoint.port }, 'listen');
        const handle = this.allocate();
        const listener: ServerListenerState = {
          handle, remoteId: String(remote.listenerId), client, protocol: options.protocol as number,
          endpoint: wireEndpoint(remote.endpoint),
          requestedPlacement: options.placement === null ? PLACEMENT_AUTO : (options.placement as number),
          state: LISTENER_LISTENING, queuedSessions: [], acceptors: [],
          queuedHttpRequests: [], httpRequestWaiters: [], pendingHttpRequests: new Map(), activeSseStreams: new Set(),
        };
        this.#listeners.set(handle, listener);
        client.bindListener(listener.remoteId, (message) => this.openSession(listener, message));
        return { listener: handle };
      }).catch((error) => { throw listenError(error, requestedPlacement); }));
    } catch (error) { throw listenError(error, requestedPlacement); }
  }

  private startAccept(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 2) throw invalidArgError('NetworkListener.accept 参数不完整');
    const listener = this.getListener(inputs[0]);
    if (listener.queuedSessions.length) {
      const sessionHandle = listener.queuedSessions.shift()!;
      const session = this.#sessions.get(sessionHandle);
      if (session) {
        session.acceptedByAccept = true;
        this.drainQueuedHttpToSession(listener, session);
      }
      return this.operation(Promise.resolve({ session: sessionHandle }));
    }
    return this.operation(new Promise((resolve, reject) => listener.acceptors.push({ resolve, reject })));
  }

  private startNextRequest(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 2) throw invalidArgError('nextRequest 参数不完整');
    const listener = this.getHttpListener(inputs[0]);
    const opts = decodeJson(inputs[1]) as { maxBytes?: unknown; timeoutMs?: unknown } | null;
    const maxBytes = Number(opts?.maxBytes);
    if (!Number.isInteger(maxBytes) || maxBytes <= 0) throw invalidArgError('nextRequest maxBytes 无效');
    const timeoutMs = opts?.timeoutMs == null ? 30000 : Number(opts.timeoutMs);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 0) throw invalidArgError('nextRequest timeoutMs 无效');
    let cancelWaiter: (() => void) | undefined;
    const waiterPromise = new Promise<QueuedHttpRequest>((resolve, reject) => {
      if (listener.queuedHttpRequests.length) { resolve(listener.queuedHttpRequests.shift()!); return; }
      let settled = false;
      const drop = () => { const i = listener.httpRequestWaiters.indexOf(waiter); if (i >= 0) listener.httpRequestWaiters.splice(i, 1); };
      const done = (fn: () => void) => { if (!settled) { settled = true; clearTimeout(timer); fn(); } };
      const waiter = { resolve: (r: QueuedHttpRequest) => done(() => resolve(r)), reject: (e: unknown) => done(() => reject(e)) };
      const timer = setTimeout(() => { drop(); waiter.reject(errOf(-8, 'OFSN_ERR_TIMEOUT', 'nextRequest 超时')); }, timeoutMs);
      cancelWaiter = () => { drop(); waiter.reject(errOf(-7, 'OFSN_ERR_BUSY', 'nextRequest 已取消')); };
      listener.httpRequestWaiters.push(waiter);
    }).then(({ session, frame }) => {
      this.claimSessionForRequestQueue(listener, session);
      if (frame.payload.byteLength > MAX_HTTP_PAYLOAD_BYTES || frame.payload.byteLength > maxBytes) throw errOf(-6, 'OFSN_ERR_RESOURCE_EXHAUSTED', 'HTTP 负载超限');
      const meta = (frame.metadata ?? {}) as Record<string, unknown>;
      const requestId = typeof meta.requestId === 'string' ? meta.requestId : '';
      if (!requestId) throw invalidArgError('HTTP requestId 缺失');
      const headers = (meta.headers as { entries?: Array<{ name: string; value: string }> } | undefined) ?? { entries: [] };
      listener.pendingHttpRequests.set(requestId, { session, streaming: false });
      return {
        info: { headers, method: typeof meta.method === 'string' ? meta.method : 'GET', rangeHeader: extractRangeHeader(headers), remote: session.peer, requestId, target: typeof meta.target === 'string' ? meta.target : '/' },
        payload: frame.payload,
      };
    });
    return this.operation(waiterPromise, cancelWaiter);
  }

  private startRespond(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 3) throw invalidArgError('respond 参数不完整');
    const listener = this.getHttpListener(inputs[0]);
    const res = decodeHttpPayloadJson(inputs[1]) as Record<string, unknown> | null;
    if (inputs[2] && bytes(inputs[2]).byteLength > 0) decodeJson(inputs[2]);
    const [requestId, pending] = this.requirePendingHttpRequest(listener, res?.requestId);
    if (pending.streaming) throw invalidArgError('事件流不能改为普通响应');
    const status = Number(res?.status);
    if (!Number.isInteger(status) || status < 100 || status > 599) throw invalidArgError('HTTP status 非法');
    const headers = normalizeWireHeaders(res?.headers ?? null);
    const body = typeof res?.body === 'string' ? fromBase64(res.body) : bytes(res?.body);
    if (body.byteLength > MAX_HTTP_PAYLOAD_BYTES) throw errOf(-6, 'OFSN_ERR_RESOURCE_EXHAUSTED', 'HTTP response 超限');
    this.releasePendingHttpRequest(listener, requestId, pending, false);
    const promise = pending.session.client.request({
      type: 'session_frame', sessionId: pending.session.remoteId,
      metadata: { kind: 'http_response', requestId, status, headers, end: true }, data: toBase64(body),
    }, 'frame').finally(() => this.#sessions.delete(pending.session.handle));
    return this.operation(promise.then(() => ({})));
  }

  private startSendSseEvent(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 3) throw invalidArgError('sendSseEvent 参数不完整');
    const listener = this.getHttpListener(inputs[0]);
    const rawEventBytes = bytes(inputs[1]);
    if (rawEventBytes.byteLength > MAX_SSE_EVENT_BYTES) throw errOf(-6, 'OFSN_ERR_RESOURCE_EXHAUSTED', 'SSE 事件超 1 MiB');
    if (inputs[2] && bytes(inputs[2]).byteLength > 0) decodeJson(inputs[2]);
    const event = decodeJson(rawEventBytes) as Record<string, unknown>;
    const [requestId, pending] = this.requirePendingHttpRequest(listener, event?.requestId);
    const end = event.end === true;
    const formatted = formatSseEventBytes(event);
    const firstFrame = !pending.streaming;
    if (firstFrame) {
      if (listener.activeSseStreams.size >= MAX_SSE_STREAMS) {
        this.releasePendingHttpRequest(listener, requestId, pending, true);
        try { pending.session.client.send({ type: 'session_frame', sessionId: pending.session.remoteId, metadata: { kind: 'http_response', requestId, status: 503, headers: { entries: [] }, end: true }, data: '' }); } catch {}
        throw errOf(-6, 'OFSN_ERR_RESOURCE_EXHAUSTED', 'SSE 并发超限');
      }
      pending.streaming = true;
      if (!end) listener.activeSseStreams.add(requestId);
    }
    const headers = firstFrame ? { entries: [{ name: 'content-type', value: 'text/event-stream' }, { name: 'cache-control', value: 'no-cache' }] } : { entries: [] };
    return this.operation(pending.session.client.request({
      type: 'session_frame', sessionId: pending.session.remoteId,
      metadata: { kind: 'http_response', requestId, status: 200, headers, eventStream: true, end }, data: toBase64(formatted),
    }, 'frame').then(
      () => { if (end) this.releasePendingHttpRequest(listener, requestId, pending, true); return {}; },
      (error) => { this.releasePendingHttpRequest(listener, requestId, pending, true); throw error; },
    ));
  }

  private getHttpListener(handle: unknown): ServerListenerState {
    const listener = this.getListener(handle);
    if (listener.protocol !== PROTOCOL_HTTP) throw invalidArgError('需要 HTTP 监听器');
    return listener;
  }

  private requirePendingHttpRequest(listener: ServerListenerState, rawId: unknown): [string, PendingHttpRequestState] {
    const requestId = typeof rawId === 'string' ? rawId : '';
    if (!requestId) throw invalidArgError('HTTP requestId 无效');
    const pending = listener.pendingHttpRequests.get(requestId);
    if (!pending) throw invalidArgError('请求编号不属于此监听器');
    return [requestId, pending];
  }

  private releasePendingHttpRequest(
    listener: ServerListenerState, requestId: string, pending: PendingHttpRequestState, deleteSession: boolean,
  ): void {
    listener.pendingHttpRequests.delete(requestId);
    listener.activeSseStreams.delete(requestId);
    pending.session.state = SESSION_CLOSED;
    if (deleteSession) this.#sessions.delete(pending.session.handle);
  }

  private startRead(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 2) throw invalidArgError('NetworkSession.read 参数不完整');
    const session = this.getSession(inputs[0]);
    const maxBytes = Number((decodeJson(inputs[1]) as { maxBytes?: unknown }).maxBytes);
    if (!Number.isInteger(maxBytes) || maxBytes <= 0) throw invalidArgError('read maxBytes 无效');
    const promise = session.frames.length
      ? Promise.resolve(readResult(session.frames.shift()!, maxBytes))
      : new Promise<Record<string, unknown>>((resolve, reject) => session.readers.push({
          resolve: (frame) => resolve(readResult(frame, maxBytes)),
          reject,
        }));
    return this.operation(promise);
  }

  private startWrite(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 4) throw invalidArgError('NetworkSession.write 参数不完整');
    const session = this.getSession(inputs[0]);
    const metadata = decodeJson(inputs[1]);
    const payload = bytes(inputs[2]);
    validateOutboundFrame(session.protocol, metadata);
    return this.operation(Promise.resolve().then(() => {
      session.client.send({ type: 'session_frame', sessionId: session.remoteId, metadata, data: toBase64(payload) });
      return {};
    }));
  }

  private startClose(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 3) throw invalidArgError('NetworkSession.close 参数不完整');
    const session = this.getSession(inputs[0]);
    const code = decodeJson(inputs[1]);
    const reason = decodeJson(inputs[2]);
    if (session.protocol !== PROTOCOL_WEBSOCKET && (code !== null || reason !== null)) throw invalidArgError('TCP/HTTP close 不接受 code/reason');
    return this.operation(Promise.resolve().then(() => {
      session.client.send({ type: 'session_close', sessionId: session.remoteId, code, reason });
      session.state = SESSION_CLOSED;
      return {};
    }));
  }

  private listenerInfo(inputs: unknown[]): Uint8Array {
    const listener = this.getListener(inputs?.[0]);
    return encodeJson({
      protocol: listener.protocol, endpoint: listener.endpoint,
      requestedPlacement: listener.requestedPlacement, actualPlacement: PLACEMENT_GATEWAY,
      provider: gatewayIdentity(), state: listener.state,
    });
  }

  private sessionInfo(inputs: unknown[]): Uint8Array {
    const session = this.getSession(inputs?.[0]);
    return encodeJson({
      protocol: session.protocol, peer: session.peer, local: session.local,
      placement: PLACEMENT_GATEWAY, provider: gatewayIdentity(), state: session.state,
    });
  }

  private openSession(listener: ServerListenerState, message: Record<string, unknown>): void {
    const handle = this.allocate();
    const session: ServerSessionState = {
      handle, remoteId: String(message.sessionId), client: listener.client, protocol: listener.protocol,
      peer: wireEndpoint(message.peer), local: wireEndpoint(message.local), state: SESSION_OPEN,
      acceptedByAccept: false, claimedByRequestQueue: false, frames: [], readers: [],
    };
    this.#sessions.set(handle, session);
    listener.client.bindSession(session.remoteId, (frame) => this.queueFrame(listener, session, frame));
    const acceptor = listener.acceptors.shift();
    if (acceptor) {
      session.acceptedByAccept = true;
      acceptor.resolve({ session: handle });
    } else {
      listener.queuedSessions.push(handle);
    }
  }

  private queueFrame(listener: ServerListenerState, session: ServerSessionState, message: Record<string, unknown>): void {
    if (message.type === 'session_closed') {
      const requestId = typeof message.requestId === 'string' ? message.requestId : '';
      if (requestId) {
        listener.pendingHttpRequests.delete(requestId);
        listener.activeSseStreams.delete(requestId);
      }
      session.state = SESSION_CLOSED;
      return;
    }
    const frame: ServerFrame = {
      metadata: message.type === 'session_data' ? { kind: 'tcp', end: message.end === true } : message.metadata,
      payload: fromBase64(message.data),
    };
    const meta = (frame.metadata ?? {}) as Record<string, unknown>;
    if (!session.acceptedByAccept && !session.claimedByRequestQueue
        && listener.protocol === PROTOCOL_HTTP && meta.kind === 'http_request' && session.readers.length === 0) {
      const waiter = listener.httpRequestWaiters.shift();
      if (waiter) {
        this.claimSessionForRequestQueue(listener, session);
        waiter.resolve({ session, frame });
      } else {
        listener.queuedHttpRequests.push({ session, frame });
      }
      return;
    }
    const reader = session.readers.shift();
    if (reader) reader.resolve(frame);
    else session.frames.push(frame);
  }

  private claimSessionForRequestQueue(listener: ServerListenerState, session: ServerSessionState): void {
    session.claimedByRequestQueue = true;
    const index = listener.queuedSessions.indexOf(session.handle);
    if (index >= 0) listener.queuedSessions.splice(index, 1);
  }

  private drainQueuedHttpToSession(listener: ServerListenerState, session: ServerSessionState): void {
    for (let i = 0; i < listener.queuedHttpRequests.length;) {
      if (listener.queuedHttpRequests[i].session !== session) { i += 1; continue; }
      const [{ frame }] = listener.queuedHttpRequests.splice(i, 1);
      const reader = session.readers.shift();
      if (reader) reader.resolve(frame); else session.frames.push(frame);
    }
  }

  private async getClient(): Promise<GatewayClient> {
    if (this.#client?.connected) return this.#client;
    if (!this.#connecting) {
      const client = new GatewayClient({
        WebSocket: this.WebSocket,
        url: this.gatewayUrl,
        tokenProvider: this.tokenProvider,
        protocolVersion: this.protocolVersion,
      });
      this.#connecting = client.connect().then(() => {
        this.#client = client;
        return client;
      }).finally(() => { this.#connecting = null; });
    }
    return this.#connecting;
  }

  private operation(promise: Promise<Record<string, unknown>>, cancel?: () => void): number {
    const handle = this.allocate();
    const operation: ServerOperation = { handle, settled: false, result: null, error: null, promise: Promise.resolve(), cancel };
    operation.promise = Promise.resolve(promise).then(
      (result) => { operation.result = result; operation.settled = true; },
      (error) => { operation.error = error; operation.settled = true; },
    );
    this.#operations.set(handle, operation);
    return handle;
  }

  private async complete(handleInput: unknown): Promise<ServerOperation> {
    const operation = this.#operations.get(normalizeHandle(handleInput));
    if (!operation) throw providerError(-4, 'OFSN_ERR_NOT_INITIALIZED', 'operation 已释放');
    if (!operation.settled) await operation.promise;
    if (operation.error) throw operation.error;
    return operation;
  }

  private getListener(handle: unknown): ServerListenerState {
    const listener = this.#listeners.get(normalizeHandle(handle));
    if (!listener || listener.state !== LISTENER_LISTENING) throw providerError(-4, 'OFSN_ERR_NOT_INITIALIZED', 'listener 已释放');
    return listener;
  }

  private getSession(handle: unknown): ServerSessionState {
    const session = this.#sessions.get(normalizeHandle(handle));
    if (!session || session.state === SESSION_DISPOSED) throw providerError(-4, 'OFSN_ERR_NOT_INITIALIZED', 'session 已释放');
    return session;
  }

  private assertPermission(handle: number | bigint, operation: string): void {
    const permissions = this.#contexts.get(normalizeHandle(handle));
    if (!permissions) throw providerError(-4, 'OFSN_ERR_NOT_INITIALIZED', '权限上下文已释放');
    assertNetworkOperationPermission(permissions, 'network_server', operation, permissionError);
  }

  private allocate(): number { return allocateBrowserNetworkHandle(); }
}
