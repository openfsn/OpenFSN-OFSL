import { configureOfslRuntime, createBrowserNetworkWebSocketModuleFactory, loadOfslWasm } from '@openfsn/ofsl-runtime';
import { NetworkOperationOptions } from '@openfsn/ofsl-network';
import type { NetworkMessage } from '@openfsn/ofsl-network';
import {
  WebSocket,
  WebSocketConnectOptions,
  WebSocketConnectionState,
  WebSocketReadOptions,
} from '@openfsn/ofsl-network-websocket';

const UNIT = 'network_websocket';
const PACKAGE = '@openfsn/ofsl-network-websocket';
const VERSION = '2.6.0';

function errorShape(error: unknown) {
  if (typeof error !== 'object' || error === null) return null;
  const value = error as { code?: unknown; name?: unknown };
  return { code: typeof value.code === 'number' || typeof value.code === 'string' ? value.code : null, name: typeof value.name === 'string' ? value.name : 'OFSLError' };
}

export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({
    moduleUrls: { [UNIT]: wasmUrl },
    moduleFactories: { [UNIT]: createBrowserNetworkWebSocketModuleFactory() },
  });
  const wasm = await loadOfslWasm(UNIT, { moduleUrl: wasmUrl });
  const context = await wasm.createContext(['network.websocket.connect', 'network.websocket.read', 'network.websocket.write', 'network.websocket.close']);
  const connectOptions = new WebSocketConnectOptions({ timeoutMs: 30000, provider: null, headers: null, subprotocols: [], maxMessageBytes: 65536n });
  const operationOptions = new NetworkOperationOptions({ timeoutMs: 30000, provider: null });
  const readOptions = new WebSocketReadOptions({ timeoutMs: 30000, maxMessageBytes: 65536n });
  const cases: Array<Record<string, unknown>> = [];
  let connection: Awaited<ReturnType<typeof WebSocket.connect>> | null = null;
  try {
    try {
      connection = await WebSocket.connect(context, 'ws://127.0.0.1:39004/echo', connectOptions);
      await connection.write({ kind: 'text', text: 'ofsl-websocket-echo' } satisfies NetworkMessage, operationOptions);
      const reply = await connection.read(readOptions);
      const info = await connection.info();
      const passed = reply.kind === 'text' && reply.text === 'ofsl-websocket-echo' && info.state === WebSocketConnectionState.OPEN;
      await connection.close(1000, 'done');
      cases.push({ id: 'NET-WS-CONNECT-001', status: passed ? 'pass' : 'fail', outcome: 'success', evidence: { kind: reply.kind, state: info.state } });
      cases.push({ id: 'NET-WS-CLOSE-001', status: 'pass', outcome: 'success', evidence: { code: 1000 } });
    } catch (error) {
      cases.push({ id: 'NET-WS-CONNECT-001', status: 'fail', outcome: 'error', errorCode: errorShape(error) });
      cases.push({ id: 'NET-WS-CLOSE-001', status: 'fail', outcome: 'error', errorCode: errorShape(error) });
    }
    const failed = cases.filter((item) => item.status !== 'pass').length;
    return { schemaVersion: 'ofsl-network-example@1', package: PACKAGE, unit: UNIT, version: VERSION, runtime: 'ts-wasm', cases, passed: cases.length - failed, failed, status: failed === 0 ? 'pass' : 'fail' };
  } finally {
    if (connection) await connection.dispose();
    await context.destroy().catch(() => undefined);
  }
}
