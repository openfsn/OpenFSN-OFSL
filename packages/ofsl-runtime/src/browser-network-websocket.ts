// 标准 Web WebSocket API 驱动的 network_websocket 浏览器适配器。

import { NetworkProviderError } from './network-provider.js';
import { allocateBrowserNetworkHandle } from './browserNetworkHandle.js';
import {
  assertNetworkOperationPermission,
  normalizeNetworkPermissionScopes,
  registerBrowserNetworkAdapter,
} from './browserNetworkPermissions.js';
import { getValidatedContextInputHandle } from './contextInput.js';
import { parseStrictJson } from './strictJson.js';
import type { BrowserNetworkWebSocketModuleFactoryOptions, RawWasmInstanceLike } from './runtimeTypes.js';

const PROVIDER_AUTO = 1;
const PROVIDER_BROWSER = 3;
const STATE_OPEN = 1;
const STATE_CLOSING = 2;
const STATE_CLOSED = 3;
const STATE_DISPOSED = 4;
const STATE_FAILED = 5;
const DEFAULT_TIMEOUT_MS = 30_000;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

interface WebSocketOperationState {
  handle: number;
  promise: Promise<unknown> | null;
  result: Record<string, unknown> | null;
  completed: boolean;
  cancelled: boolean;
  cancel: (() => void) | null;
}

interface WebSocketMessage {
  kind: 'text' | 'binary';
  payload: Uint8Array;
}

interface WebSocketReader {
  resolve: (msg: WebSocketMessage) => void;
  reject: (err: Error) => void;
}

interface WebSocketConnectionState {
  handle: number;
  socket: WebSocket;
  url: string;
  maxMessageBytes: number;
  state: number;
  queue: WebSocketMessage[];
  readers: WebSocketReader[];
  disposed: boolean;
}

export function createBrowserNetworkWebSocketModuleFactory(
  options: BrowserNetworkWebSocketModuleFactoryOptions = {},
): (factoryOptions?: Record<string, unknown>) => RawWasmInstanceLike {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('browser network WebSocket options must be an object');
  }
  return (factoryOptions: Record<string, unknown> = {}) => {
    const provider = new BrowserNetworkWebSocketProvider(options);
    const instance: RawWasmInstanceLike = {
      exports: {
        memory: { buffer: new ArrayBuffer(0) },
        ofsn_context_destroy(handle: unknown) {
          provider.destroyContext(handle);
          return 0;
        },
      },
      __ofslFactoryOptions: factoryOptions,
    };
    return registerBrowserNetworkAdapter(instance, provider);
  };
}

export class BrowserNetworkWebSocketProvider {
  #contexts = new Map<number, Set<string>>();
  #operations = new Map<number, WebSocketOperationState>();
  #connections = new Map<number, WebSocketConnectionState>();
  readonly WebSocket: typeof globalThis.WebSocket | undefined;

  constructor(options: BrowserNetworkWebSocketModuleFactoryOptions = {}) {
    this.WebSocket = options.WebSocket ?? globalThis.WebSocket;
  }

  createContext(permissions: unknown): number {
    const handle = this._allocateHandle();
    this.#contexts.set(handle, normalizeNetworkPermissionScopes(permissions, invalidArgError));
    return handle;
  }

  destroyContext(handle: unknown): number {
    if (!this.#contexts.delete(normalizeHandle(handle))) throw notInitializedError('权限上下文已释放');
    return 0;
  }

  async callNoHandle(functionExportName: string, inputs: unknown[]): Promise<unknown> {
    const operationInputs = inputs.slice(1);
    switch (functionExportName) {
      case 'ofsn_websocket_connect':
        this._assertPermission(getValidatedContextInputHandle(inputs?.[0]), 'connect');
        return this._startConnect(operationInputs);
      case 'ofsn_websocket_connection_read':
        this._assertPermission(getValidatedContextInputHandle(inputs?.[0]), 'read');
        return this._startRead(operationInputs);
      case 'ofsn_websocket_connection_write':
        this._assertPermission(getValidatedContextInputHandle(inputs?.[0]), 'write');
        return this._startWrite(operationInputs);
      case 'ofsn_websocket_connection_info':
        this._assertPermission(getValidatedContextInputHandle(inputs?.[0]), 'info');
        return this._connectionInfo(operationInputs);
      case 'ofsn_websocket_connection_close':
        this._assertPermission(getValidatedContextInputHandle(inputs?.[0]), 'close');
        return this._startClose(operationInputs);
    }
    if (functionExportName.endsWith('_info')) throw unsupportedError(`浏览器 WebSocket Provider 不支持 ${functionExportName}`);
    const handle = inputs?.[0];
    if (functionExportName.endsWith('_operation_poll')) {
      await this._completeOperation(handle);
      return { state: 1 };
    }
    if (functionExportName.endsWith('_operation_cancel')) return this._cancelOperation(handle);
    if (functionExportName === 'ofsn_websocket_connect_operation_take_connection') {
      return (await this._completeOperation(handle)).result?.connection;
    }
    if (functionExportName.endsWith('_operation_take')) {
      await this._completeOperation(handle);
      return undefined;
    }
    throw unsupportedError(`浏览器 WebSocket Provider 不支持 ${functionExportName}`);
  }

  async callBytesVector(functionExportName: string, handle: unknown): Promise<Uint8Array> {
    const operation = await this._completeOperation(handle);
    if (functionExportName === 'ofsn_websocket_connection_read_operation_take_frame_info_json') {
      return encodeJson({ kind: operation.result?.kind });
    }
    if (functionExportName === 'ofsn_websocket_connection_read_operation_take_payload_bytes') {
      return new Uint8Array(operation.result?.payload as Uint8Array);
    }
    throw unsupportedError(`浏览器 WebSocket Provider 不支持 ${functionExportName}`);
  }

  async destroyHandle(functionExportName: string, handle: unknown): Promise<void> {
    if (functionExportName.endsWith('_operation_destroy')) {
      const key = normalizeHandle(handle);
      this._cancelOperation(key, true);
      this.#operations.delete(key);
      return;
    }
    if (functionExportName === 'ofsn_websocket_connection_destroy') {
      this._disposeConnection(handle);
      return;
    }
    throw unsupportedError(`浏览器 WebSocket Provider 不支持 ${functionExportName}`);
  }

  private _startConnect(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 2) throw invalidArgError('WebSocket.connect 参数不完整');
    if (typeof this.WebSocket !== 'function') throw unsupportedError('当前宿主未提供 WebSocket API');
    const url = decodeText(inputs[0]);
    if (!/^wss?:\/\//u.test(url)) throw invalidArgError('WebSocket URL 必须使用 ws 或 wss');
    const options = normalizeConnectOptions(decodeJson(inputs[1]));
    this._assertProvider(options.provider);
    if (options.trustRef !== null) throw unsupportedError('标准 Web WebSocket 不支持注入自定义 trustRef');
    if (options.headers?.entries?.length) throw unsupportedError('标准 Web WebSocket API 不支持自定义握手 headers');
    const operation = this._createOperation();
    const WebSocketCtor = this.WebSocket;
    operation.promise = this._withTimeout(operation, () => new Promise((resolve, reject) => {
      let socket: WebSocket;
      try {
        socket = new WebSocketCtor(url, options.subprotocols);
      } catch {
        reject(invalidArgError('WebSocket 创建失败'));
        return;
      }
      socket.binaryType = 'arraybuffer';
      const connection = this._createConnection(socket, url, options.maxMessageBytes);
      const cleanupHandshake = (): void => {
        socket.removeEventListener('open', onOpen);
        socket.removeEventListener('error', onError);
      };
      const onOpen = (): void => {
        cleanupHandshake();
        connection.state = STATE_OPEN;
        resolve({ connection: connection.handle });
      };
      const onError = (): void => {
        cleanupHandshake();
        connection.state = STATE_FAILED;
        this.#connections.delete(connection.handle);
        reject(unsupportedError('WebSocket 握手失败'));
      };
      socket.addEventListener('open', onOpen);
      socket.addEventListener('error', onError);
      socket.addEventListener('close', () => {
        if (connection.state !== STATE_DISPOSED && connection.state !== STATE_FAILED) connection.state = STATE_CLOSED;
        this._wakeReaders(connection);
      });
      socket.addEventListener('message', (event) => {
        void this._queueMessage(connection, event.data);
      });
      operation.cancel = () => {
        connection.state = STATE_FAILED;
        socket.close();
      };
    }), options.timeoutMs);
    return operation.handle;
  }

  private _startRead(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 2) throw invalidArgError('WebSocketConnection.read 参数不完整');
    const connection = this._getConnection(inputs[0]);
    const options = normalizeReadOptions(decodeJson(inputs[1]), connection.maxMessageBytes);
    const operation = this._createOperation();
    operation.promise = this._withTimeout(operation, () => this._readMessage(connection, operation, options.maxMessageBytes), options.timeoutMs);
    return operation.handle;
  }

  private _startWrite(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 4) throw invalidArgError('WebSocketConnection.write 参数不完整');
    const connection = this._getOpenConnection(inputs[0]);
    const metadata = decodeJson(inputs[1]) as { kind?: unknown } | null;
    const payload = normalizeBytes(inputs[2], 'WebSocket payload');
    const options = normalizeOperationOptions(decodeJson(inputs[3]));
    this._assertProvider(options.provider);
    const operation = this._createOperation();
    operation.promise = this._withTimeout(operation, async () => {
      if (metadata?.kind === 'text') connection.socket.send(textDecoder.decode(payload));
      else if (metadata?.kind === 'binary') connection.socket.send(new Uint8Array(payload));
      else throw invalidArgError('WebSocket message discriminator 无效');
      return {};
    }, options.timeoutMs);
    return operation.handle;
  }

  private _startClose(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 3) throw invalidArgError('WebSocketConnection.close 参数不完整');
    const connection = this._getConnection(inputs[0]);
    const code = decodeJson(inputs[1]) as number | null;
    const reason = decodeJson(inputs[2]) as string | null;
    validateClose(code, reason);
    const operation = this._createOperation();
    operation.promise = new Promise((resolve) => {
      if (connection.state === STATE_CLOSED) {
        resolve({});
        return;
      }
      connection.state = STATE_CLOSING;
      connection.socket.addEventListener('close', () => resolve({}), { once: true });
      if (code === null) connection.socket.close();
      else connection.socket.close(code, reason ?? '');
    });
    operation.cancel = () => connection.socket.close();
    return operation.handle;
  }

  private _connectionInfo(inputs: unknown[]): Uint8Array {
    if (!Array.isArray(inputs) || inputs.length !== 1) throw invalidArgError('WebSocketConnection.info 参数不完整');
    const connection = this._getConnection(inputs[0]);
    return encodeJson({
      provider: {
        capabilities: ['network.websocket.close', 'network.websocket.connect', 'network.websocket.read', 'network.websocket.write'],
        limitations: ['browser-hosted', 'custom-headers-unsupported'],
        mode: PROVIDER_BROWSER,
        name: 'standard-web-browser',
        transportSemantics: 2,
        version: null,
      },
      state: connection.state,
      subprotocol: connection.socket.protocol || null,
      url: connection.url,
    });
  }

  private _createConnection(socket: WebSocket, url: string, maxMessageBytes: number): WebSocketConnectionState {
    const connection: WebSocketConnectionState = {
      handle: this._allocateHandle(),
      socket,
      url,
      maxMessageBytes,
      state: STATE_CLOSING,
      queue: [],
      readers: [],
      disposed: false,
    };
    this.#connections.set(connection.handle, connection);
    return connection;
  }

  private async _queueMessage(connection: WebSocketConnectionState, data: unknown): Promise<void> {
    try {
      let message: WebSocketMessage;
      if (typeof data === 'string') message = { kind: 'text', payload: textEncoder.encode(data) };
      else if (data instanceof ArrayBuffer) message = { kind: 'binary', payload: new Uint8Array(data) };
      else if (ArrayBuffer.isView(data)) message = { kind: 'binary', payload: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
      else if (data && typeof (data as Blob).arrayBuffer === 'function') message = { kind: 'binary', payload: new Uint8Array(await (data as Blob).arrayBuffer()) };
      else throw unsupportedError('WebSocket 收到不支持的消息类型');
      message.payload = new Uint8Array(message.payload);
      if (message.payload.byteLength > connection.maxMessageBytes) {
        connection.state = STATE_FAILED;
        connection.socket.close(1009, 'message too large');
        this._wakeReaders(connection, invalidArgError('WebSocket message exceeds maxMessageBytes'));
        return;
      }
      const reader = connection.readers.shift();
      if (reader) reader.resolve(message);
      else connection.queue.push(message);
    } catch (error) {
      this._wakeReaders(connection, error instanceof Error ? error : new Error(String(error)));
    }
  }

  private _readMessage(
    connection: WebSocketConnectionState,
    operation: WebSocketOperationState,
    maxMessageBytes: number,
  ): Promise<WebSocketMessage> {
    if (connection.queue.length) return Promise.resolve(assertMessageSize(connection.queue.shift()!, maxMessageBytes));
    if (connection.state !== STATE_OPEN) return Promise.reject(notInitializedError('WebSocket connection 已关闭'));
    return new Promise((resolve, reject) => {
      const reader: WebSocketReader = {
        resolve: (message) => resolve(assertMessageSize(message, maxMessageBytes)),
        reject,
      };
      connection.readers.push(reader);
      operation.cancel = () => {
        const index = connection.readers.indexOf(reader);
        if (index >= 0) connection.readers.splice(index, 1);
        reject(notInitializedError('WebSocket read 已取消'));
      };
    });
  }

  private _wakeReaders(connection: WebSocketConnectionState, error: Error = notInitializedError('WebSocket connection 已关闭')): void {
    for (const reader of connection.readers.splice(0)) reader.reject(error);
  }

  private _createOperation(): WebSocketOperationState {
    const operation: WebSocketOperationState = {
      handle: this._allocateHandle(),
      promise: null,
      result: null,
      completed: false,
      cancelled: false,
      cancel: null,
    };
    this.#operations.set(operation.handle, operation);
    return operation;
  }

  private async _completeOperation(handle: unknown): Promise<WebSocketOperationState> {
    const operation = this.#operations.get(normalizeHandle(handle));
    if (!operation) throw notInitializedError('异步 WebSocket 操作已释放');
    if (!operation.completed) {
      operation.result = (await operation.promise) as Record<string, unknown>;
      operation.completed = true;
    }
    return operation;
  }

  private _cancelOperation(handle: unknown, ignoreMissing = false): void {
    const operation = this.#operations.get(normalizeHandle(handle));
    if (!operation) {
      if (ignoreMissing) return;
      throw notInitializedError('异步 WebSocket 操作已释放');
    }
    if (!operation.completed && !operation.cancelled) {
      operation.cancelled = true;
      operation.cancel?.();
    }
  }

  private _withTimeout<T>(operation: WebSocketOperationState, task: () => Promise<T>, timeoutMs: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = <V>(callback: (value: V) => void, value: V): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        callback(value);
      };
      const timer = setTimeout(() => {
        operation.cancelled = true;
        operation.cancel?.();
        finish(reject, timeoutError());
      }, timeoutMs);
      Promise.resolve().then(task).then((value) => finish(resolve, value), (error) => finish(reject, error));
    });
  }

  private _disposeConnection(handle: unknown): void {
    const connection = this._getConnection(handle);
    connection.disposed = true;
    connection.state = STATE_DISPOSED;
    this._wakeReaders(connection);
    try { connection.socket.close(); } catch { /* 已关闭时 dispose 仍保持幂等。 */ }
    this.#connections.delete(connection.handle);
  }

  private _getConnection(handle: unknown): WebSocketConnectionState {
    const connection = this.#connections.get(normalizeHandle(handle));
    if (!connection || connection.disposed) throw notInitializedError('WebSocket connection 已释放');
    return connection;
  }

  private _getOpenConnection(handle: unknown): WebSocketConnectionState {
    const connection = this._getConnection(handle);
    if (connection.state !== STATE_OPEN) throw notInitializedError('WebSocket connection 未处于 OPEN');
    return connection;
  }

  private _assertPermission(handle: number | bigint, operation: string): void {
    const scopes = this.#contexts.get(normalizeHandle(handle));
    if (!scopes) throw notInitializedError('权限上下文已释放');
    assertNetworkOperationPermission(scopes, 'network_websocket', operation, permissionError);
  }

  private _assertProvider(provider: unknown): void {
    if (provider === null || provider === undefined || provider === PROVIDER_AUTO || provider === PROVIDER_BROWSER) return;
    throw unsupportedError('浏览器 WebSocket Provider 不支持请求的 provider mode');
  }

  private _allocateHandle(): number { return allocateBrowserNetworkHandle(); }
}

function normalizeConnectOptions(raw: unknown) {
  if (raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) throw invalidArgError('WebSocket options 无效');
  const value = raw as Record<string, unknown> | null;
  const subprotocols = value?.subprotocols ?? [];
  if (!Array.isArray(subprotocols) || subprotocols.some((item) => typeof item !== 'string')) throw invalidArgError('WebSocket subprotocols 无效');
  const trustRef = value?.trustRef ?? null;
  if (trustRef !== null && (typeof trustRef !== 'string' || trustRef.length === 0)) throw invalidArgError('WebSocket trustRef 无效');
  return {
    timeoutMs: normalizeTimeout(value?.timeoutMs),
    provider: value?.provider ?? PROVIDER_BROWSER,
    headers: value?.headers as { entries?: unknown[] } | null ?? null,
    subprotocols: subprotocols as string[],
    maxMessageBytes: normalizeByteLimit(value?.maxMessageBytes),
    trustRef,
  };
}

function normalizeReadOptions(raw: unknown, inheritedLimit: number) {
  if (raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) throw invalidArgError('WebSocket read options 无效');
  const value = raw as Record<string, unknown> | null;
  return {
    timeoutMs: normalizeTimeout(value?.timeoutMs),
    maxMessageBytes: value?.maxMessageBytes == null ? inheritedLimit : normalizeByteLimit(value.maxMessageBytes),
  };
}

function normalizeOperationOptions(raw: unknown) {
  if (raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) throw invalidArgError('WebSocket operation options 无效');
  const value = raw as Record<string, unknown> | null;
  return { timeoutMs: normalizeTimeout(value?.timeoutMs), provider: value?.provider ?? PROVIDER_BROWSER };
}

function normalizeTimeout(value: unknown): number {
  if (value == null) return DEFAULT_TIMEOUT_MS;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > 0xffffffff) throw invalidArgError('timeoutMs 超出范围');
  return number;
}

function normalizeByteLimit(value: unknown): number {
  if (value == null) return Number.MAX_SAFE_INTEGER;
  const number = Number(typeof value === 'bigint' ? value : BigInt(value as string | number));
  if (!Number.isSafeInteger(number) || number < 0) throw invalidArgError('maxMessageBytes 超出范围');
  return number;
}

function validateClose(code: unknown, reason: unknown): void {
  if (code !== null && (typeof code !== 'number' || !Number.isInteger(code) || code < 1000 || code > 4999 || [1004, 1005, 1006, 1015].includes(code))) {
    throw invalidArgError('WebSocket close code 无效');
  }
  if (reason !== null && typeof reason !== 'string') throw invalidArgError('WebSocket close reason 无效');
  if (reason !== null && textEncoder.encode(reason).byteLength > 123) throw invalidArgError('WebSocket close reason 超过 123 bytes');
}

function assertMessageSize(message: WebSocketMessage, limit: number): WebSocketMessage {
  if (message.payload.byteLength > limit) throw invalidArgError('WebSocket message exceeds maxMessageBytes');
  return message;
}

function normalizeHandle(value: unknown): number {
  const handle = Number(value);
  if (!Number.isSafeInteger(handle) || handle <= 0) throw invalidArgError('WebSocket handle 无效');
  return handle;
}

function normalizeBytes(value: unknown, field: string): Uint8Array {
  if (!(value instanceof Uint8Array)) throw invalidArgError(`${field} 必须是 Uint8Array`);
  return value;
}

function decodeText(value: unknown): string {
  try { return textDecoder.decode(normalizeBytes(value, 'UTF-8 carrier')); }
  catch { throw invalidArgError('UTF-8 carrier 无效'); }
}

function decodeJson(value: unknown): unknown {
  try { return parseStrictJson(decodeText(value), { label: 'browser-network-websocket' }); }
  catch (error) {
    if (error instanceof NetworkProviderError) throw error;
    throw invalidArgError('JSON carrier 无效');
  }
}

function encodeJson(value: unknown): Uint8Array {
  return textEncoder.encode(JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === 'bigint') return item.toString();
    if (!item || typeof item !== 'object' || Array.isArray(item) || item instanceof Uint8Array) return item;
    return Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)));
  }));
}

function invalidArgError(message: string): NetworkProviderError { return new NetworkProviderError(-2, 'OFSN_ERR_INVALID_ARG', message); }
function notInitializedError(message: string): NetworkProviderError { return new NetworkProviderError(-4, 'OFSN_ERR_NOT_INITIALIZED', message); }
function unsupportedError(message: string): NetworkProviderError { return new NetworkProviderError(-5, 'OFSN_ERR_NOT_SUPPORTED', message); }
function timeoutError(): NetworkProviderError { return new NetworkProviderError(-8, 'OFSN_ERR_TIMEOUT', 'WebSocket 操作超时'); }
function permissionError(): NetworkProviderError { return new NetworkProviderError(-9, 'OFSN_ERR_PERMISSION_DENIED', 'Provider 授权被拒绝'); }
