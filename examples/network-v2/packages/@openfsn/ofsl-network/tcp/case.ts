import { configureOfslRuntime, loadOfslWasm } from '@openfsn/ofsl-runtime';
import {
  IPAddress,
  IPEndpoint,
  IPFamily,
  NetworkOperationOptions,
  NetworkResourceState,
} from '@openfsn/ofsl-network';
import {
  TCP,
  TCPConnectOptions,
} from '@openfsn/ofsl-network/TCP';

const UNIT = 'network_tcp';
const PACKAGE = '@openfsn/ofsl-network';
const VERSION = '2.6.0';

function errorShape(error: unknown) {
  if (typeof error !== 'object' || error === null) return null;
  const value = error as { code?: unknown; name?: unknown };
  return { code: typeof value.code === 'number' || typeof value.code === 'string' ? value.code : null, name: typeof value.name === 'string' ? value.name : 'OFSLError' };
}

export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { [UNIT]: wasmUrl } });
  const wasm = await loadOfslWasm(UNIT, { moduleUrl: wasmUrl });
  const allowed = await wasm.createContext(['network.tcp.connect', 'network.tcp.read', 'network.tcp.write']);
  const denied = await wasm.createContext([]);
  const endpoint = new IPEndpoint({ address: new IPAddress({ family: IPFamily.IPV4, value: '127.0.0.1', scopeId: null }), port: 39001 });
  const connectOptions = new TCPConnectOptions({ timeoutMs: 30000, provider: null, noDelay: true, keepAliveMs: null });
  const deniedConnectOptions = new TCPConnectOptions({ timeoutMs: 1000, provider: null, noDelay: null, keepAliveMs: null });
  const operationOptions = new NetworkOperationOptions({ timeoutMs: 30000, provider: null });
  const cases: Array<Record<string, unknown>> = [];
  try {
    try {
      const socket = await TCP.connect(allowed, endpoint, connectOptions);
      const info = await socket.info();
      await socket.write(new TextEncoder().encode('ofsl-tcp-echo'), operationOptions);
      const reply = await socket.read(4096, operationOptions);
      await socket.dispose();
      cases.push({ id: 'NET-TCP-CONNECT-001', status: info.state === NetworkResourceState.OPEN && reply.length > 0 ? 'pass' : 'fail', outcome: 'success', evidence: { bytes: reply.length } });
    } catch (error) {
      const observed = errorShape(error);
      const unsupported = observed?.code === -5 || observed?.name === 'OFSN_ERR_NOT_SUPPORTED';
      cases.push({ id: 'NET-TCP-CONNECT-001', status: unsupported ? 'pass' : 'fail', outcome: unsupported ? 'unsupported' : 'error', errorCode: observed });
    }
    try {
      await TCP.connect(denied, endpoint, deniedConnectOptions);
      cases.push({ id: 'NET-TCP-PERMISSION-DENIED-001', status: 'fail', outcome: 'error', errorCode: null });
    } catch (error) {
      const observed = errorShape(error);
      cases.push({ id: 'NET-TCP-PERMISSION-DENIED-001', status: observed?.code === -9 || observed?.name === 'OFSN_ERR_PERMISSION_DENIED' ? 'pass' : 'fail', outcome: 'error', errorCode: observed });
    }
    const failed = cases.filter((item) => item.status !== 'pass').length;
    return { schemaVersion: 'ofsl-network-example@1', package: PACKAGE, unit: UNIT, version: VERSION, runtime: 'ts-wasm', cases, passed: cases.length - failed, failed, status: failed === 0 ? 'pass' : 'fail' };
  } finally {
    await denied.destroy().catch(() => undefined);
    await allowed.destroy().catch(() => undefined);
  }
}
