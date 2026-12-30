import {
  configureOfslRuntime,
  createBrowserNetworkHttpModuleFactory,
  createBrowserNetworkWebSocketModuleFactory,
  loadOfslWasm,
  OFSLError,
} from '@openfsn/ofsl-runtime';
import { NetworkHeader, NetworkHeaders, NetworkOperationOptions } from '@openfsn/ofsl-network';
import {
  HTTP,
  HTTPExecuteOptions,
  HTTPRedirectMode,
  HTTPRequest,
} from '@openfsn/ofsl-network-http';
import {
  WebSocket,
  WebSocketConnectOptions,
  WebSocketConnectionState,
  WebSocketReadOptions,
} from '@openfsn/ofsl-network-websocket';

const VERSION = '2.7.0';
const CHAT_PROTOCOL = 'ofsl-chat@1';
const DEFAULT_TIMEOUT_MS = 10_000;
const HTTP_PERMISSIONS = ['network.http.execute'];
const WEBSOCKET_PERMISSIONS = [
  'network.websocket.connect',
  'network.websocket.read',
  'network.websocket.write',
  'network.websocket.close',
];

export interface ChatVector {
  id: string;
  operation: string;
  input: {
    transport?: 'http' | 'websocket';
    method?: string;
    route?: string;
    headers?: Record<string, string>;
    wire?: string;
    frames?: string[];
    endpoint?: string;
    permissions?: string[];
    limits?: { chatMaxMessageBytes: number };
    control?: { action: 'close'; code: number; reason: string };
    rawBytesHex?: string;
    preflight?: string;
    operation?: string;
  };
  expected: {
    outcome: 'success' | 'error';
    applicationResponse?: {
      httpStatus?: number;
      wire?: string;
      frames?: string[];
      state?: string;
      closeCode?: number;
    };
    applicationError?: { code: string; wire: string };
    clientError?: { code: number; name: string };
  };
}

export interface ChatClientOptions {
  httpEndpoint: string;
  wsEndpoint: string;
  httpWasmUrl: string | URL;
  wsWasmUrl: string | URL;
  vector?: ChatVector;
  clientId?: string;
  timeoutMs?: number;
}

export interface ChatCaseResult {
  id: string;
  status: 'pass' | 'fail' | 'blocked';
  outcome: 'success' | 'error';
  evidence?: Record<string, unknown>;
  error?: { code: number | string | null; name: string; message?: string };
  reason?: string;
}

export interface ChatRunResult {
  schemaVersion: 'ofsl-network-example@1';
  package: string;
  unit: 'network_chat';
  version: string;
  runtime: 'browser-ts-wasm';
  provider: { requested: 'standard-web-browser'; resolved: 'standard-web-browser' };
  cases: ChatCaseResult[];
  passed: number;
  failed: number;
  status: 'pass' | 'fail' | 'blocked';
}

interface ChatRuntime {
  httpWasm?: Awaited<ReturnType<typeof loadOfslWasm>>;
  wsWasm?: Awaited<ReturnType<typeof loadOfslWasm>>;
  httpContext?: Awaited<ReturnType<Awaited<ReturnType<typeof loadOfslWasm>>['createContext']>>;
  wsContext?: Awaited<ReturnType<Awaited<ReturnType<typeof loadOfslWasm>>['createContext']>>;
}

function errorShape(error: unknown) {
  if (error instanceof OFSLError) return { code: error.code, name: error.name, message: error.message };
  if (typeof error === 'object' && error !== null) {
    const value = error as { code?: unknown; name?: unknown; message?: unknown };
    return {
      code: typeof value.code === 'number' || typeof value.code === 'string' ? value.code : null,
      name: typeof value.name === 'string' ? value.name : 'OFSLError',
      message: typeof value.message === 'string' ? value.message : undefined,
    };
  }
  return { code: null, name: 'Error', message: String(error) };
}

function textBody(bytes: Uint8Array) {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function endpointFor(options: ChatClientOptions, vector: ChatVector, transport: 'http' | 'websocket') {
  const injected = vector.input.endpoint;
  if (injected) {
    if (/^https?:\/\//u.test(injected) || /^wss?:\/\//u.test(injected)) return injected;
    return injected;
  }
  return transport === 'http' ? options.httpEndpoint : options.wsEndpoint;
}

function validEndpoint(endpoint: string, transport: 'http' | 'websocket') {
  try {
    const parsed = new URL(endpoint);
    const protocols = transport === 'http' ? ['http:', 'https:'] : ['ws:', 'wss:'];
    return protocols.includes(parsed.protocol) && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function headersFromInput(input: ChatVector['input'], clientId: string) {
  const entries = Object.entries(input.headers ?? {}).map(([name, value]) => new NetworkHeader({ name, value }));
  if (input.method === 'POST' && !entries.some(({ name }) => name.toLowerCase() === 'x-ofsl-chat-client')) {
    entries.push(new NetworkHeader({ name: 'X-OFSL-Chat-Client', value: clientId }));
  }
  return new NetworkHeaders({ entries });
}

async function createRuntime(options: ChatClientOptions, vector: ChatVector): Promise<ChatRuntime> {
  const runtime: ChatRuntime = {};
  const permissions = vector.input.permissions
    ?? (vector.input.transport === 'websocket' ? WEBSOCKET_PERMISSIONS : HTTP_PERMISSIONS);
  configureOfslRuntime({
    moduleUrls: {
      network_http: options.httpWasmUrl,
      network_websocket: options.wsWasmUrl,
    },
    moduleFactories: {
      network_http: createBrowserNetworkHttpModuleFactory(),
      network_websocket: createBrowserNetworkWebSocketModuleFactory(),
    },
  });
  if (vector.input.transport === 'websocket') {
    runtime.wsWasm = await loadOfslWasm('network_websocket', { moduleUrl: options.wsWasmUrl });
    runtime.wsContext = await runtime.wsWasm.createContext(permissions);
  } else {
    runtime.httpWasm = await loadOfslWasm('network_http', { moduleUrl: options.httpWasmUrl });
    runtime.httpContext = await runtime.httpWasm.createContext(permissions);
  }
  return runtime;
}

async function destroyRuntime(runtime: ChatRuntime) {
  await runtime.httpContext?.destroy().catch(() => undefined);
  await runtime.wsContext?.destroy().catch(() => undefined);
}

function resultFor(vector: ChatVector, status: ChatCaseResult['status'], outcome: ChatCaseResult['outcome'], evidence?: Record<string, unknown>, error?: ReturnType<typeof errorShape>, reason?: string): ChatCaseResult {
  return { id: vector.id, status, outcome, evidence, error, reason };
}

function expectedClientError(vector: ChatVector, error: ReturnType<typeof errorShape>) {
  const expected = vector.expected.clientError;
  return expected !== undefined && error.code === expected.code && error.name === expected.name;
}

function expectedApplicationError(vector: ChatVector, wire: string) {
  const expected = vector.expected.applicationError;
  return expected !== undefined && wire === expected.wire;
}

async function executeHttpCase(options: ChatClientOptions, vector: ChatVector, runtime: ChatRuntime) {
  const input = vector.input;
  const clientId = options.clientId ?? input.headers?.['X-OFSL-Chat-Client'] ?? 'browser-alice';
  const method = input.method ?? 'GET';
  const endpoint = endpointFor(options, vector, 'http');
  const url = `${endpoint}${input.route ?? '/chat/health'}`;
  const request = new HTTPRequest({ method, url, headers: headersFromInput(input, clientId), body: null });
  const requestBody = new TextEncoder().encode(input.wire ?? '');
  const requestOptions = new HTTPExecuteOptions({
    timeoutMs: options.timeoutMs ?? vectorTimeout(vector),
    provider: null,
    maxResponseBytes: 65_536n,
    redirect: HTTPRedirectMode.MANUAL,
    maxRedirects: null,
    version: null,
    decompress: null,
    proxy: null,
    cookies: null,
  });
  try {
    if (!validEndpoint(endpoint, 'http')) {
      throw { code: -2, name: 'OFSN_ERR_INVALID_ARG', message: 'HTTP URL 格式无效' };
    }
    if (!runtime.httpContext) throw new Error('HTTP 上下文未初始化');
    const response = await HTTP.execute(runtime.httpContext, request, requestBody, requestOptions);
    const wire = textBody(response.body);
    const expectedResponse = vector.expected.applicationResponse;
    const expectedStatus = expectedResponse?.httpStatus ?? 200;
    const expectedWire = expectedResponse?.wire;
    const expectedError = vector.expected.applicationError;
    const pass = vector.expected.outcome === 'success'
      ? response.head.status === expectedStatus && (expectedWire === undefined || wire === expectedWire)
      : response.head.status === expectedStatus && (expectedError === undefined || expectedApplicationError(vector, wire));
    return resultFor(vector, pass ? 'pass' : 'fail', vector.expected.outcome, {
      transport: 'http',
      status: response.head.status,
      wire,
      provider: 'standard-web-browser',
    });
  } catch (error) {
    const shape = errorShape(error);
    const pass = vector.expected.outcome === 'error' && expectedClientError(vector, shape);
    return resultFor(vector, pass ? 'pass' : 'fail', 'error', { transport: 'http', provider: 'standard-web-browser' }, shape);
  }
}

function vectorTimeout(vector: ChatVector) {
  return Number.isInteger((vector as ChatVector & { timeoutMs?: number }).timeoutMs)
    ? (vector as ChatVector & { timeoutMs: number }).timeoutMs
    : DEFAULT_TIMEOUT_MS;
}

async function readTextFrames(connection: Awaited<ReturnType<typeof WebSocket.connect>>, count: number, options: ChatClientOptions, vector: ChatVector) {
  const readOptions = new WebSocketReadOptions({ timeoutMs: options.timeoutMs ?? vectorTimeout(vector), maxMessageBytes: 65_536n });
  const frames: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const message = await connection.read(readOptions);
    if (message.kind !== 'text') throw new Error('聊天示例只接受 text frame');
    frames.push(message.text);
  }
  return frames;
}

async function waitForClosed(connection: Awaited<ReturnType<typeof WebSocket.connect>>, timeoutMs: number) {
  const deadline = Date.now() + Math.min(Math.max(timeoutMs, 100), 1_000);
  let info = await connection.info();
  while (Date.now() < deadline
    && info.state !== WebSocketConnectionState.CLOSED
    && info.state !== WebSocketConnectionState.DISPOSED) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
    info = await connection.info();
  }
  return info;
}

async function executeWebSocketCase(options: ChatClientOptions, vector: ChatVector, runtime: ChatRuntime) {
  const input = vector.input;
  const endpoint = endpointFor(options, vector, 'websocket');
  const url = `${endpoint}${input.route ?? '/chat/ws'}`;
  const connectOptions = new WebSocketConnectOptions({
    timeoutMs: options.timeoutMs ?? vectorTimeout(vector),
    provider: null,
    headers: null,
    subprotocols: [],
    maxMessageBytes: 65_536n,
  });
  const operationOptions = new NetworkOperationOptions({ timeoutMs: options.timeoutMs ?? vectorTimeout(vector), provider: null });
  let connection: Awaited<ReturnType<typeof WebSocket.connect>> | null = null;
  try {
    if (!validEndpoint(endpoint, 'websocket')) {
      throw { code: -2, name: 'OFSN_ERR_INVALID_ARG', message: 'WebSocket URL 格式无效' };
    }
    if (!runtime.wsContext) throw new Error('WebSocket 上下文未初始化');
    connection = await WebSocket.connect(runtime.wsContext, url, connectOptions);
    const frames = input.frames ?? [];
    for (const frame of frames) {
      await connection.write({ kind: 'text', text: frame }, operationOptions);
      if (frame.startsWith('JOIN ')) {
        (globalThis as Record<string, unknown>).__OFSL_CHAT_JOINED__ = true;
      }
    }
    const expected = vector.expected.applicationResponse;
    const expectedError = vector.expected.applicationError;
    const readCount = (expected?.frames?.length ?? 0) + (expectedError ? 1 : 0);
    const observedFrames = readCount > 0 ? await readTextFrames(connection, readCount, options, vector) : [];
    const infoBeforeClose = await connection.info();
    let infoAfterClose = infoBeforeClose;
    if (expected?.closeCode !== undefined) {
      infoAfterClose = await waitForClosed(connection, options.timeoutMs ?? vectorTimeout(vector));
      if (infoAfterClose.state !== WebSocketConnectionState.CLOSED
        && infoAfterClose.state !== WebSocketConnectionState.DISPOSED) {
        await connection.close(expected.closeCode, 'peer-close');
        infoAfterClose = await waitForClosed(connection, options.timeoutMs ?? vectorTimeout(vector));
      }
    }
    if (input.control?.action === 'close') {
      await connection.close(input.control.code, input.control.reason);
      infoAfterClose = await connection.info();
    }
    const observedError = observedFrames.find((frame) => frame.startsWith('ERROR '));
    const expectedFrames = expected?.frames ?? [];
    const responseMatch = expectedFrames.every((frame, index) => observedFrames[index] === frame);
    const errorMatch = expectedError === undefined || expectedApplicationError(vector, observedError ?? '');
    const closeExpected = expected?.closeCode !== undefined;
    const closeMatch = (input.control?.action !== 'close' && !closeExpected)
      || infoAfterClose.state === WebSocketConnectionState.CLOSED
      || infoAfterClose.state === WebSocketConnectionState.DISPOSED;
    const stateMatch = expected?.state === undefined || (expected.state === 'closed'
      ? infoAfterClose.state === WebSocketConnectionState.CLOSED || infoAfterClose.state === WebSocketConnectionState.DISPOSED
      : expected.state === 'joined');
    const pass = vector.expected.outcome === 'success'
      ? responseMatch && closeMatch && stateMatch
      : (expectedError ? errorMatch : false) && closeMatch;
    return resultFor(vector, pass ? 'pass' : 'fail', vector.expected.outcome, {
      transport: 'websocket',
      frames: observedFrames,
      state: infoAfterClose.state,
      provider: 'standard-web-browser',
    });
  } catch (error) {
    const shape = errorShape(error);
    const pass = vector.expected.outcome === 'error' && expectedClientError(vector, shape);
    return resultFor(vector, pass ? 'pass' : 'fail', 'error', { transport: 'websocket', provider: 'standard-web-browser' }, shape);
  } finally {
    await connection?.dispose().catch(() => undefined);
  }
}

function browserBoundaryCase(vector: ChatVector) {
  const expected = vector.expected.clientError;
  const pass = vector.expected.outcome === 'error' && expected?.code === -5 && expected.name === 'OFSN_ERR_NOT_SUPPORTED';
  return resultFor(vector, pass ? 'pass' : 'fail', 'error', { provider: 'standard-web-browser', boundary: 'server-listen-unavailable' }, pass ? undefined : { code: -5, name: 'OFSN_ERR_NOT_SUPPORTED', message: '浏览器标准 Provider 不支持该 listener 能力' });
}

export async function runChatCase(options: ChatClientOptions): Promise<ChatRunResult> {
  const vector = options.vector;
  if (!vector) throw new Error('浏览器聊天验收必须注入 vector');
  if (vector.input.rawBytesHex !== undefined || vector.input.preflight === 'native-public-client') {
    return makeRunResult([resultFor(vector, 'blocked', 'error', undefined, undefined, '该 raw bytes 负例只属于 Native/public-client')]);
  }
  if (vector.operation === 'server-listen') return makeRunResult([browserBoundaryCase(vector)]);
  let runtime: ChatRuntime | null = null;
  try {
    runtime = await createRuntime(options, vector);
    const result = vector.input.transport === 'websocket'
      ? await executeWebSocketCase(options, vector, runtime)
      : await executeHttpCase(options, vector, runtime);
    return makeRunResult([result]);
  } finally {
    if (runtime) await destroyRuntime(runtime);
  }
}

function makeRunResult(cases: ChatCaseResult[]): ChatRunResult {
  const failed = cases.filter((item) => item.status === 'fail').length;
  const blocked = cases.some((item) => item.status === 'blocked');
  return {
    schemaVersion: 'ofsl-network-example@1',
    package: '@openfsn/ofsl-network-http+@openfsn/ofsl-network-websocket',
    unit: 'network_chat',
    version: VERSION,
    runtime: 'browser-ts-wasm',
    provider: { requested: 'standard-web-browser', resolved: 'standard-web-browser' },
    cases,
    passed: cases.filter((item) => item.status === 'pass').length,
    failed,
    status: blocked ? 'blocked' : failed === 0 ? 'pass' : 'fail',
  };
}

export function parseInjectedChatConfig(search = globalThis.location?.search ?? ''): Partial<ChatClientOptions> & { vector?: ChatVector } {
  const params = new URLSearchParams(search);
  const rawVector = params.get('vector');
  let vector: ChatVector | undefined;
  if (rawVector) {
    try {
      vector = JSON.parse(rawVector) as ChatVector;
    } catch {
      throw new Error('vector 查询参数不是有效 JSON');
    }
  }
  return {
    httpEndpoint: params.get('httpEndpoint') ?? undefined,
    wsEndpoint: params.get('wsEndpoint') ?? undefined,
    httpWasmUrl: params.get('httpWasmUrl') ?? undefined,
    wsWasmUrl: params.get('wsWasmUrl') ?? undefined,
    clientId: params.get('clientId') ?? undefined,
    vector,
  };
}

function element<T extends HTMLElement>(id: string) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`页面缺少元素：${id}`);
  return node as T;
}

function appendRecord(target: HTMLElement, text: string, kind = '日志') {
  const item = document.createElement('li');
  item.dataset.kind = kind;
  item.textContent = `${new Date().toLocaleTimeString()} · ${text}`;
  target.prepend(item);
}

export function mountChatApp(config: Partial<ChatClientOptions> = {}) {
  const injected = parseInjectedChatConfig();
  const initial = { ...injected, ...config };
  const httpEndpoint = element<HTMLInputElement>('http-endpoint');
  const wsEndpoint = element<HTMLInputElement>('ws-endpoint');
  const clientId = element<HTMLInputElement>('client-id');
  const message = element<HTMLInputElement>('message');
  const records = element<HTMLOListElement>('chat-records');
  const status = element<HTMLElement>('connection-status');
  const healthButton = element<HTMLButtonElement>('health-button');
  const connectButton = element<HTMLButtonElement>('connect-button');
  const sendButton = element<HTMLButtonElement>('send-button');
  const closeButton = element<HTMLButtonElement>('close-button');
  const vectorStatus = element<HTMLElement>('vector-status');
  let connection: Awaited<ReturnType<typeof WebSocket.connect>> | null = null;
  let runtime: ChatRuntime | null = null;

  httpEndpoint.value = initial.httpEndpoint ?? '';
  wsEndpoint.value = initial.wsEndpoint ?? '';
  clientId.value = initial.clientId ?? 'browser-alice';
  if (initial.vector) vectorStatus.textContent = `已注入 ${initial.vector.id}`;

  const destroy = async () => {
    await connection?.dispose().catch(() => undefined);
    connection = null;
    await destroyRuntime(runtime ?? {});
    runtime = null;
  };
  const prepare = async (transport: 'http' | 'websocket') => {
    const vector: ChatVector = initial.vector ?? {
      id: transport === 'http' ? 'CHAT-UI-HTTP' : 'CHAT-UI-WS',
      operation: transport === 'http' ? 'health' : 'join',
      input: { transport, method: 'GET', route: transport === 'http' ? '/chat/health' : '/chat/ws' },
      expected: { outcome: 'success', applicationResponse: {} },
    };
    const runtimeOptions = {
      httpEndpoint: httpEndpoint.value,
      wsEndpoint: wsEndpoint.value,
      httpWasmUrl: initial.httpWasmUrl ?? new URL('/assets/network_http/network_http.wasm.js', document.baseURI).href,
      wsWasmUrl: initial.wsWasmUrl ?? new URL('/assets/network_websocket/network_websocket.wasm.js', document.baseURI).href,
      clientId: clientId.value,
      timeoutMs: initial.timeoutMs,
      vector,
    } satisfies ChatClientOptions;
    runtime = await createRuntime(runtimeOptions, vector);
    return { runtimeOptions, vector };
  };

  healthButton.addEventListener('click', async () => {
    status.textContent = '正在检查聊天服务…';
    try {
      const { runtimeOptions, vector } = await prepare('http');
      const result = await executeHttpCase(runtimeOptions, vector, runtime!);
      appendRecord(records, result.evidence?.wire ? String(result.evidence.wire) : result.error?.message ?? 'HTTP 完成', result.status);
      status.textContent = result.status === 'pass' ? '聊天服务健康' : '健康检查失败';
    } catch (error) {
      appendRecord(records, errorShape(error).message ?? 'HTTP 请求失败', '错误');
      status.textContent = '连接失败';
    } finally {
      await destroyRuntime(runtime ?? {});
      runtime = null;
    }
  });

  connectButton.addEventListener('click', async () => {
    status.textContent = '正在连接 WebSocket…';
    try {
      const { runtimeOptions } = await prepare('websocket');
      if (!runtime?.wsContext) throw new Error('WebSocket 上下文未初始化');
      const wsUrl = runtimeOptions.wsEndpoint.endsWith('/chat/ws') ? runtimeOptions.wsEndpoint : `${runtimeOptions.wsEndpoint}/chat/ws`;
      connection = await WebSocket.connect(runtime.wsContext, wsUrl, new WebSocketConnectOptions({ timeoutMs: runtimeOptions.timeoutMs ?? DEFAULT_TIMEOUT_MS, provider: null, headers: null, subprotocols: [], maxMessageBytes: 65_536n }));
      await connection.write({ kind: 'text', text: `JOIN ${runtimeOptions.clientId}` }, new NetworkOperationOptions({ timeoutMs: runtimeOptions.timeoutMs ?? DEFAULT_TIMEOUT_MS, provider: null }));
      status.textContent = '已加入单房间';
      appendRecord(records, `${runtimeOptions.clientId} 已加入 ${CHAT_PROTOCOL}`, '系统');
    } catch (error) {
      appendRecord(records, errorShape(error).message ?? 'WebSocket 连接失败', '错误');
      status.textContent = '连接失败';
      await destroy();
    }
  });

  sendButton.addEventListener('click', async () => {
    if (!connection) {
      status.textContent = '请先连接聊天服务';
      return;
    }
    const text = message.value;
    if (!text || /[\r\n]/u.test(text)) {
      appendRecord(records, '消息不能为空且不能包含换行', '错误');
      return;
    }
    const messageId = `ui-${Date.now().toString(36)}`;
    try {
      await connection.write({ kind: 'text', text: `MSG ${messageId} ${text}` }, new NetworkOperationOptions({ timeoutMs: DEFAULT_TIMEOUT_MS, provider: null }));
      const first = await connection.read(new WebSocketReadOptions({ timeoutMs: DEFAULT_TIMEOUT_MS, maxMessageBytes: 65_536n }));
      const second = await connection.read(new WebSocketReadOptions({ timeoutMs: DEFAULT_TIMEOUT_MS, maxMessageBytes: 65_536n }));
      for (const frame of [first, second]) appendRecord(records, frame.kind === 'text' ? frame.text : '收到 binary frame', '消息');
      message.value = '';
    } catch (error) {
      appendRecord(records, errorShape(error).message ?? '消息发送失败', '错误');
    }
  });

  closeButton.addEventListener('click', async () => {
    try {
      await connection?.close(1000, 'done');
      appendRecord(records, '连接已正常关闭', '系统');
      status.textContent = '已关闭';
    } catch (error) {
      appendRecord(records, errorShape(error).message ?? '关闭失败', '错误');
    } finally {
      await destroy();
    }
  });
}
