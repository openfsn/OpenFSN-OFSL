// 受控 Network Gateway 服务：管理鉴权 WebSocket 隧道及 TCP/HTTP/WebSocket 监听会话生命周期。
import { randomUUID } from 'node:crypto';
import {
  createServer as createHttpServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from 'node:http';
import { createServer as createTcpServer, type AddressInfo, type Server as TcpServer, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';

import {
  normalizeGatewayConfig,
  safeEqual,
  validateListenRequest,
  type GatewayConfigInput,
  type GatewayEndpoint,
  type GatewayListenerProtocol,
  type GatewayPolicyDependencies,
  type NormalizedGatewayConfig,
} from './policy.js';
import { acceptWebSocket, type ServerWebSocketConnection } from './websocket-server.js';

// WHY：Gateway 只搬运受策略约束的 listener/session 数据，不形成第二套公开 Network Core。

export interface GatewaySecretProvider {
  resolve(secretRef: string): Promise<string> | string;
}

export interface GatewayAuditEvent {
  readonly type: string;
  readonly datetime: string;
  readonly [key: string]: unknown;
}

export interface GatewayAuditSink {
  record(event: GatewayAuditEvent): void;
}

export interface GatewayDependencies extends GatewayPolicyDependencies {
  secretProvider: GatewaySecretProvider;
  auditSink: GatewayAuditSink;
}

export interface GatewayHealthSnapshot {
  readonly readiness: string;
  readonly activeConnections: number;
  readonly activeListeners: number;
  readonly activeSessions: number;
  readonly policyRevision: string;
}

export interface GatewayInfo {
  readonly version: string;
  readonly protocolVersion: string;
  readonly transports: readonly string[];
  readonly managementEndpoint: string;
  readonly dataEndpoints: readonly string[];
  readonly policyRevision: string;
  readonly readiness: string;
}

export interface NetworkGatewayInstance {
  start(): Promise<GatewayInfo>;
  health(): GatewayHealthSnapshot;
  stop(options?: { graceMs?: number }): Promise<void>;
}

interface ConnectionContext {
  authenticated: boolean;
  listeners: Set<string>;
  sessions: Set<string>;
  connection: ServerWebSocketConnection | null;
}

const MAX_SSE_STREAMS_PER_LISTENER = 256;
const MAX_SSE_EVENT_BYTES = 1024 * 1024;

class GatewayProtocolError extends Error {
  readonly statusCode: number;
  readonly errorName: string;
  readonly code: string;

  constructor(statusCode: number, errorName: string, message: string, code = 'GATEWAY_DENIED') {
    super(message);
    this.statusCode = statusCode;
    this.errorName = errorName;
    this.code = code;
  }
}

interface ListenerRecord {
  id: string;
  server: HttpServer | TcpServer;
  connection: ServerWebSocketConnection;
  protocol: GatewayListenerProtocol;
  activeSseSessions: Set<string>;
}

interface PeerEndpoint {
  address: string;
  port: number;
}

interface BaseSessionRecord {
  id: string;
  listenerId: string;
  protocol: GatewayListenerProtocol;
  connection: ServerWebSocketConnection;
  closeExternal: (code?: number, reason?: string) => void;
  peer: PeerEndpoint;
  local: PeerEndpoint;
}

interface TcpSessionRecord extends BaseSessionRecord {
  protocol: 'tcp';
  socket: Socket;
}

interface HttpSessionRecord extends BaseSessionRecord {
  protocol: 'http';
  requestId: string;
  response: ServerResponse;
  responseStarted: boolean;
  isSse: boolean;
}

interface WebSocketSessionRecord extends BaseSessionRecord {
  protocol: 'websocket';
  webSocket: ServerWebSocketConnection;
}

type SessionRecord = TcpSessionRecord | HttpSessionRecord | WebSocketSessionRecord;

interface GatewayControlMessage {
  type?: string;
  protocolVersion?: string;
  token?: unknown;
  requestId?: unknown;
  sessionId?: unknown;
  listenerId?: unknown;
  data?: unknown;
  end?: unknown;
  code?: number;
  reason?: string;
  metadata?: Record<string, unknown>;
}

/**
 * 依据配置与依赖创建受控 Network Gateway 实例。
 */
export function createNetworkGateway(
  configInput: GatewayConfigInput | unknown,
  dependencies: GatewayDependencies,
): NetworkGatewayInstance {
  const config = normalizeGatewayConfig(configInput, dependencies);
  return new NetworkGateway(config, dependencies);
}

class NetworkGateway implements NetworkGatewayInstance {
  private readonly config: NormalizedGatewayConfig;
  private readonly dependencies: GatewayDependencies;
  private state: 'stopped' | 'starting' | 'ready' | 'stopping';
  private token: string | null;
  private server: HttpServer | null;
  private readonly connections: Set<ServerWebSocketConnection>;
  private readonly listeners: Map<string, ListenerRecord>;
  private readonly sessions: Map<string, SessionRecord>;

  constructor(config: NormalizedGatewayConfig, dependencies: GatewayDependencies) {
    this.config = config;
    this.dependencies = dependencies;
    this.state = 'stopped';
    this.token = null;
    this.server = null;
    this.connections = new Set();
    this.listeners = new Map();
    this.sessions = new Map();
  }

  async start(): Promise<GatewayInfo> {
    if (this.state !== 'stopped') throw new Error('Gateway 不允许重复启动');
    this.state = 'starting';
    this.token = String(await this.dependencies.secretProvider.resolve(this.config.secretRef));
    if (!this.token) {
      this.state = 'stopped';
      throw new Error('secret provider 返回空凭据');
    }
    this.server = createHttpServer((request, response) => this._handleHttp(request, response));
    this.server.on('upgrade', (request, socket, head) => this._handleUpgrade(request, socket, head));
    await listen(this.server, this.config.managementEndpoint);
    this.state = 'ready';
    this._audit('gateway_started', { protocolVersion: this.config.protocolVersion });
    return this._info();
  }

  health(): GatewayHealthSnapshot {
    return Object.freeze({
      readiness: this.state === 'ready' ? 'ready' : this.state,
      activeConnections: this.connections.size,
      activeListeners: this.listeners.size,
      activeSessions: this.sessions.size,
      policyRevision: this.config.policyRevision,
    });
  }

  async stop({ graceMs = 5000 }: { graceMs?: number } = {}): Promise<void> {
    if (this.state === 'stopped') return;
    this.state = 'stopping';
    for (const connection of this.connections) connection.close(1001, 'gateway stopping');
    for (const session of this.sessions.values()) session.closeExternal();
    for (const listener of this.listeners.values()) await closeServer(listener.server);
    this.listeners.clear();
    this.sessions.clear();
    const server = this.server;
    this.server = null;
    if (server) await Promise.race([closeServer(server), delay(Math.max(0, graceMs))]);
    this.token = null;
    this.state = 'stopped';
    this._audit('gateway_stopped', {});
  }

  private _info(): GatewayInfo {
    const address = this.server?.address() as AddressInfo | null;
    if (!address) throw new Error('Gateway server 尚未绑定监听地址');
    const host = displayHost(address.address);
    const base = `http://${host}:${address.port}`;
    return Object.freeze({
      version: this.config.version,
      protocolVersion: this.config.protocolVersion,
      transports: Object.freeze(['websocket']),
      managementEndpoint: base,
      dataEndpoints: Object.freeze([`ws://${host}:${address.port}/v1/tunnel`]),
      policyRevision: this.config.policyRevision,
      readiness: 'ready',
    });
  }

  private _handleHttp(request: IncomingMessage, response: ServerResponse): void {
    if (request.url !== '/health') {
      response.writeHead(404).end();
      return;
    }
    if (!this._authorizedHeader(request.headers.authorization)) {
      this._audit('management_denied', { path: '/health' });
      response.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    response.end(JSON.stringify(this.health()));
  }

  private _handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    if (this.state !== 'ready' || this.connections.size >= this.config.quota.maxConnections) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    const context: ConnectionContext = { authenticated: false, listeners: new Set(), sessions: new Set(), connection: null };
    const connection = acceptWebSocket(request, socket, head, {
      maxFrameBytes: (this.config.quota.maxFrameBytes * 2) + 4096,
      onMessage: (message) => this._handleMessage(context, message),
      onClose: () => this._closeConnection(context),
    });
    if (!connection) return;
    context.connection = connection;
    this.connections.add(connection);
  }

  private async _handleMessage(context: ConnectionContext, rawMessage: unknown): Promise<void> {
    const message = (rawMessage && typeof rawMessage === 'object' ? rawMessage : {}) as GatewayControlMessage;
    const connection = context.connection;
    if (!connection) return;

    if (!context.authenticated) {
      if (message.type !== 'authenticate' || message.protocolVersion !== this.config.protocolVersion || !safeEqual(message.token, this.token)) {
        this._audit('authentication_denied', {});
        connection.close(1008, 'unauthorized');
        return;
      }
      context.authenticated = true;
      connection.send({ type: 'authenticated', protocolVersion: this.config.protocolVersion });
      this._audit('authentication_passed', {});
      return;
    }
    try {
      if (message.type === 'listen') await this._openListener(context, message);
      else if (message.type === 'session_data') this._writeSession(context, message);
      else if (message.type === 'session_frame') this._writeSessionFrame(context, message);
      else if (message.type === 'session_close') this._closeSession(context, message.sessionId, message.code, message.reason);
      else if (message.type === 'listener_close') await this._closeListener(context, message.listenerId);
      else throw new Error('未知 Gateway message type');
    } catch (error) {
      this._audit('request_denied', { type: String(message.type ?? 'unknown') });
      connection.send({
        type: 'error',
        requestId: safeText(message.requestId),
        code: error instanceof GatewayProtocolError ? error.code : 'GATEWAY_DENIED',
        ...(error instanceof GatewayProtocolError
          ? { statusCode: error.statusCode, errorName: error.errorName }
          : {}),
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async _openListener(context: ConnectionContext, message: GatewayControlMessage): Promise<void> {
    const connection = context.connection;
    if (!connection) return;
    if (context.listeners.size >= this.config.quota.maxListeners) throw new Error('listener quota exceeded');
    const request = validateListenRequest(this.config, message);
    const listenerId = randomUUID();
    const server = this._createListenerServer(context, listenerId, request.protocol);
    await listen(server, { host: request.host, port: request.port });
    const address = server.address() as AddressInfo | null;
    if (!address) throw new Error('listener 尚未绑定端口');
    const listener: ListenerRecord = {
      id: listenerId,
      server,
      connection,
      protocol: request.protocol,
      activeSseSessions: new Set(),
    };
    this.listeners.set(listenerId, listener);
    context.listeners.add(listenerId);
    connection.send({
      type: 'listener_ready',
      requestId: safeText(message.requestId),
      listenerId,
      protocol: request.protocol,
      endpoint: { host: displayHost(address.address), port: address.port },
    });
    this._audit('listener_open', { listenerId, protocol: request.protocol });
  }

  private _createListenerServer(
    context: ConnectionContext,
    listenerId: string,
    protocol: GatewayListenerProtocol,
  ): HttpServer | TcpServer {
    if (protocol === 'tcp') return createTcpServer((socket) => this._openTcpSession(context, listenerId, socket));
    if (protocol === 'http') return createHttpServer((request, response) => this._openHttpSession(context, listenerId, request, response));
    const server = createHttpServer((_request, response) => response.writeHead(426).end());
    server.on('upgrade', (request, socket, head) => this._openWebSocketSession(context, listenerId, request, socket, head));
    return server;
  }

  private _openTcpSession(context: ConnectionContext, listenerId: string, socket: Socket): void {
    if (context.sessions.size >= this.config.quota.maxSessions) {
      socket.destroy();
      this._audit('session_denied', { listenerId, reason: 'quota' });
      return;
    }
    const session = this._registerSession<TcpSessionRecord>(context, listenerId, {
      protocol: 'tcp',
      closeExternal: () => socket.destroy(),
      peer: endpointOf(socket.remoteAddress, socket.remotePort),
      local: endpointOf(socket.localAddress, socket.localPort),
      socket,
    });
    const sessionId = session.id;
    socket.setTimeout(this.config.quota.idleTimeoutMs, () => this._closeSession(context, sessionId));
    socket.on('data', (data: Buffer) => {
      if (data.length > this.config.quota.maxFrameBytes) {
        this._closeSession(context, sessionId);
        return;
      }
      this._emitSessionFrame(context, sessionId, { kind: 'tcp', end: false }, data);
    });
    socket.on('end', () => this._emitSessionFrame(context, sessionId, { kind: 'tcp', end: true }, Buffer.alloc(0)));
    socket.on('close', () => this._forgetSession(context, sessionId));
    socket.on('error', () => this._forgetSession(context, sessionId));
  }

  private _openHttpSession(
    context: ConnectionContext,
    listenerId: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): void {
    if (context.sessions.size >= this.config.quota.maxSessions) {
      response.writeHead(503).end();
      this._audit('session_denied', { listenerId, reason: 'quota' });
      return;
    }
    const requestId = randomUUID();
    const session = this._registerSession<HttpSessionRecord>(context, listenerId, {
      protocol: 'http',
      closeExternal: () => { if (!response.writableEnded) response.end(); },
      peer: endpointOf(request.socket.remoteAddress, request.socket.remotePort),
      local: endpointOf(request.socket.localAddress, request.socket.localPort),
      requestId,
      response,
      responseStarted: false,
      isSse: false,
    });
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > this.config.quota.maxFrameBytes) {
        response.writeHead(413).end();
        this._closeSession(context, session.id);
      } else chunks.push(Buffer.from(chunk));
    });
    request.on('end', () => {
      if (!this.sessions.has(session.id)) return;
      this._emitSessionFrame(context, session.id, {
        kind: 'http_request',
        requestId,
        method: request.method ?? 'GET',
        target: request.url ?? '/',
        headers: headersOf(request.headers),
        end: true,
      }, Buffer.concat(chunks));
    });
    request.on('error', () => this._closeSession(context, session.id));
    response.on('close', () => this._forgetSession(context, session.id));
  }

  private _openWebSocketSession(
    context: ConnectionContext,
    listenerId: string,
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): void {
    if (context.sessions.size >= this.config.quota.maxSessions) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      this._audit('session_denied', { listenerId, reason: 'quota' });
      return;
    }
    let session: WebSocketSessionRecord | undefined;
    const connection = acceptWebSocket(request, socket, head, {
      path: null,
      deferHead: true,
      maxFrameBytes: this.config.quota.maxFrameBytes,
      onFrame: ({ binary, payload }) => {
        if (!session) return;
        this._emitSessionFrame(context, session.id, {
          kind: 'websocket',
          message: { kind: binary ? 'binary' : 'text' },
        }, payload);
      },
      onClose: () => { if (session) this._forgetSession(context, session.id); },
    });
    if (!connection) return;
    const netSocket = socket as Socket;
    session = this._registerSession<WebSocketSessionRecord>(context, listenerId, {
      protocol: 'websocket',
      closeExternal: (code = 1000, reason = '') => connection.close(code, reason),
      peer: endpointOf(netSocket.remoteAddress, netSocket.remotePort),
      local: endpointOf(netSocket.localAddress, netSocket.localPort),
      webSocket: connection,
    });
    if (head?.length) connection.receive(head);
  }

  private _registerSession<T extends TcpSessionRecord | HttpSessionRecord | WebSocketSessionRecord>(
    context: ConnectionContext,
    listenerId: string,
    transport: Omit<T, 'id' | 'listenerId' | 'connection'>,
  ): T {
    const connection = context.connection;
    if (!connection) throw new Error('Gateway connection 不存在');
    const sessionId = randomUUID();
    const session = {
      id: sessionId,
      listenerId,
      connection,
      ...transport,
    } as T;
    this.sessions.set(sessionId, session);
    context.sessions.add(sessionId);
    connection.send({
      type: 'session_open',
      listenerId,
      sessionId,
      protocol: session.protocol,
      peer: session.peer,
      local: session.local,
    });
    this._audit('session_open', { listenerId, sessionId, protocol: session.protocol });
    return session;
  }

  private _writeSession(context: ConnectionContext, message: GatewayControlMessage): void {
    const session = this.sessions.get(String(message.sessionId));
    if (!session || session.connection !== context.connection) throw new Error('session 不属于当前连接');
    if (typeof message.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/u.test(message.data)) {
      throw new Error('session data 不是合法 Base64');
    }
    const data = Buffer.from(message.data, 'base64');
    if (data.length > this.config.quota.maxFrameBytes) throw new Error('session frame quota exceeded');
    if (session.protocol !== 'tcp') throw new Error('session_data 仅支持 TCP');
    if (data.length) session.socket.write(data);
    if (message.end === true) session.socket.end();
  }

  private _writeSessionFrame(context: ConnectionContext, message: GatewayControlMessage): void {
    const session = this.sessions.get(String(message.sessionId));
    if (!session || session.connection !== context.connection) {
      throw new GatewayProtocolError(-4, 'OFSN_ERR_NOT_INITIALIZED', 'session 不属于当前连接');
    }
    if (!message.metadata || typeof message.metadata !== 'object' || Array.isArray(message.metadata)) {
      throw new GatewayProtocolError(-2, 'OFSN_ERR_INVALID_ARG', 'session metadata 无效');
    }
    if (typeof message.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/u.test(message.data)) {
      throw new GatewayProtocolError(-2, 'OFSN_ERR_INVALID_ARG', 'session data 不是合法 Base64');
    }
    const data = Buffer.from(message.data, 'base64');
    const isSseEvent = session.protocol === 'http' && message.metadata.eventStream === true;
    if (isSseEvent && data.length > MAX_SSE_EVENT_BYTES) {
      throw new GatewayProtocolError(-6, 'OFSN_ERR_RESOURCE_EXHAUSTED', 'SSE 事件超过 1 MiB 限制');
    }
    if (data.length > this.config.quota.maxFrameBytes) {
      throw new GatewayProtocolError(-6, 'OFSN_ERR_RESOURCE_EXHAUSTED', 'session frame quota exceeded');
    }
    if (session.protocol === 'tcp') {
      if (message.metadata.kind !== 'tcp' || typeof message.metadata.end !== 'boolean') {
        throw new GatewayProtocolError(-2, 'OFSN_ERR_INVALID_ARG', 'TCP frame 无效');
      }
      if (data.length) session.socket.write(data);
      if (message.metadata.end) session.socket.end();
    } else if (session.protocol === 'http') {
      this._writeHttpResponse(session, message.metadata, data);
    } else {
      const wsMessage = message.metadata.message as Record<string, unknown> | undefined;
      if (message.metadata.kind !== 'websocket' || typeof wsMessage?.kind !== 'string' || !['text', 'binary'].includes(wsMessage.kind)) {
        throw new GatewayProtocolError(-2, 'OFSN_ERR_INVALID_ARG', 'WebSocket frame 无效');
      }
      if (wsMessage.kind === 'text') session.webSocket.sendText(data);
      else session.webSocket.sendBinary(data);
    }
    if (typeof message.requestId === 'string' && message.requestId.length > 0) {
      context.connection?.send({
        type: 'session_frame_ack',
        requestId: safeText(message.requestId),
        sessionId: session.id,
      });
    }
  }

  private _writeHttpResponse(session: HttpSessionRecord, metadata: Record<string, unknown>, data: Buffer): void {
    if (metadata.kind !== 'http_response' || metadata.requestId !== session.requestId || typeof metadata.end !== 'boolean') {
      throw new GatewayProtocolError(-2, 'OFSN_ERR_INVALID_ARG', 'HTTP response frame 无效');
    }
    const isEventStream = metadata.eventStream === true;
    if (session.isSse && !isEventStream) {
      throw new GatewayProtocolError(-2, 'OFSN_ERR_INVALID_ARG', '事件流不能改为普通响应');
    }
    if (isEventStream && data.length > MAX_SSE_EVENT_BYTES) {
      throw new GatewayProtocolError(-6, 'OFSN_ERR_RESOURCE_EXHAUSTED', 'SSE 事件超过 1 MiB 限制');
    }
    if (!session.responseStarted) {
      if (isEventStream) {
        const listener = this.listeners.get(session.listenerId);
        if (!listener) {
          throw new GatewayProtocolError(-4, 'OFSN_ERR_NOT_INITIALIZED', 'listener 已释放');
        }
        if (listener.activeSseSessions.size >= MAX_SSE_STREAMS_PER_LISTENER) {
          if (!session.response.writableEnded) session.response.writeHead(503).end();
          this.sessions.delete(session.id);
          throw new GatewayProtocolError(-6, 'OFSN_ERR_RESOURCE_EXHAUSTED', 'SSE 并发连接已达上限 (256)');
        }
        const mergedHeaders = metadata.headers ? responseHeaders(metadata.headers) : {};
        delete mergedHeaders['content-type'];
        delete mergedHeaders['cache-control'];
        mergedHeaders['content-type'] = 'text/event-stream';
        mergedHeaders['cache-control'] = 'no-cache';
        session.response.writeHead(200, mergedHeaders);
        session.response.flushHeaders?.();
        session.responseStarted = true;
        session.isSse = true;
        if (!metadata.end) listener.activeSseSessions.add(session.id);
      } else {
        if (typeof metadata.status !== 'number' || !Number.isInteger(metadata.status) || metadata.status < 100 || metadata.status > 599) {
          throw new GatewayProtocolError(-2, 'OFSN_ERR_INVALID_ARG', 'HTTP status 无效');
        }
        session.response.writeHead(metadata.status, responseHeaders(metadata.headers));
        session.responseStarted = true;
      }
    } else {
      const headers = metadata.headers as { entries?: unknown[] } | undefined;
      if ((headers?.entries?.length ?? 0) > 0) {
        throw new GatewayProtocolError(-2, 'OFSN_ERR_INVALID_ARG', 'HTTP response headers 只能发送一次');
      }
    }
    if (data.length) session.response.write(data);
    if (metadata.end) {
      if (session.isSse) this.listeners.get(session.listenerId)?.activeSseSessions.delete(session.id);
      session.response.end();
    }
  }

  private _emitSessionFrame(
    context: ConnectionContext,
    sessionId: string,
    metadata: Record<string, unknown>,
    data: Buffer,
  ): void {
    const payload = Buffer.from(data);
    if (payload.length > this.config.quota.maxFrameBytes) throw new Error('session frame quota exceeded');
    context.connection?.send({ type: 'session_frame', sessionId, metadata, data: payload.toString('base64') });
  }

  private _closeSession(context: ConnectionContext, sessionIdInput: unknown, code?: number, reason?: string): void {
    const sessionId = String(sessionIdInput);
    const session = this.sessions.get(sessionId);
    if (!session || session.connection !== context.connection) return;
    session.closeExternal(code, reason);
    this._forgetSession(context, sessionId);
  }

  private _forgetSession(context: ConnectionContext, sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.sessions.delete(sessionId);
    context.sessions.delete(sessionId);
    if (session.protocol === 'http') {
      this.listeners.get(session.listenerId)?.activeSseSessions.delete(sessionId);
      if (session.isSse) {
        try {
          context.connection?.send({
            type: 'session_closed',
            listenerId: session.listenerId,
            sessionId,
            requestId: session.requestId,
          });
        } catch {
          // 忽略隧道已关闭时的通知失败。
        }
      }
    }
    this._audit('session_close', { sessionId });
  }

  private async _closeListener(context: ConnectionContext, listenerIdInput: unknown): Promise<void> {
    const listenerId = String(listenerIdInput);
    const listener = this.listeners.get(listenerId);
    if (!listener || listener.connection !== context.connection) return;
    this.listeners.delete(listenerId);
    context.listeners.delete(listenerId);
    beginCloseServer(listener.server);
    this._audit('listener_close', { listenerId });
  }

  private _closeConnection(context: ConnectionContext): void {
    if (context.connection) this.connections.delete(context.connection);
    for (const sessionId of [...context.sessions]) this._closeSession(context, sessionId);
    for (const listenerId of [...context.listeners]) this._closeListener(context, listenerId).catch(() => {});
  }

  private _authorizedHeader(value: string | undefined): boolean {
    return typeof value === 'string' && value.startsWith('Bearer ') && safeEqual(value.slice(7), this.token);
  }

  private _audit(type: string, fields: Record<string, unknown>): void {
    this.dependencies.auditSink.record(Object.freeze({
      type,
      ...fields,
      datetime: new Date().toISOString(),
    }));
  }
}

function listen(server: HttpServer | TcpServer, endpoint: GatewayEndpoint): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(endpoint.port, endpoint.host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

function closeServer(server: HttpServer | TcpServer): Promise<void> {
  return new Promise((resolve) => {
    if (!server?.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

function beginCloseServer(server: HttpServer | TcpServer): void {
  if (server?.listening) server.close();
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function displayHost(host: string): string {
  return host.includes(':') ? `[${host}]` : host;
}

function endpointOf(host: string | undefined, port: number | undefined): PeerEndpoint {
  return { address: host ?? '', port: port ?? 0 };
}

function headersOf(headers: IncomingHttpHeaders): { entries: Array<{ name: string; value: string }> } {
  const entries: Array<{ name: string; value: string }> = [];
  for (const [name, value] of Object.entries(headers)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) entries.push({ name: name.toLowerCase(), value: String(item) });
    }
  }
  return { entries };
}

function responseHeaders(headersInput: unknown): Record<string, string> {
  const headers = headersInput as { entries?: Array<{ name?: unknown; value?: unknown }> } | undefined;
  if (!headers || !Array.isArray(headers.entries)) {
    throw new GatewayProtocolError(-2, 'OFSN_ERR_INVALID_ARG', 'HTTP headers 无效');
  }
  const output: Record<string, string> = {};
  for (const entry of headers.entries) {
    const name = String(entry?.name ?? '').toLowerCase();
    const value = String(entry?.value ?? '');
    if (!/^[a-z0-9!#$%&'*+.^_`|~-]+$/u.test(name) || /[\r\n\0]/u.test(value)) {
      throw new GatewayProtocolError(-2, 'OFSN_ERR_INVALID_ARG', 'HTTP header 无效');
    }
    if (['connection', 'content-length', 'transfer-encoding', 'upgrade'].includes(name)) {
      throw new GatewayProtocolError(-2, 'OFSN_ERR_INVALID_ARG', 'HTTP hop-by-hop header 被拒绝');
    }
    output[name] = output[name] === undefined ? value : `${output[name]}, ${value}`;
  }
  return output;
}

function safeText(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 128 ? value : null;
}
