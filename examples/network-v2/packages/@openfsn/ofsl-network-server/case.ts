import { configureOfslRuntime, loadOfslWasm } from '@openfsn/ofsl-runtime';
import { IPAddress, IPEndpoint, IPFamily } from '@openfsn/ofsl-network';
import {
  NetworkListenerState,
  NetworkServerLimits,
  NetworkServerPlacement,
  NetworkServerProtocol,
  NetworkListenOptions,
  Server,
} from '@openfsn/ofsl-network-server';

const UNIT = 'network_server';
const PACKAGE = '@openfsn/ofsl-network-server';
const VERSION = '2.6.0';

function errorShape(error: unknown) {
  if (typeof error !== 'object' || error === null) return null;
  const value = error as { code?: unknown; name?: unknown };
  return { code: typeof value.code === 'number' || typeof value.code === 'string' ? value.code : null, name: typeof value.name === 'string' ? value.name : 'OFSLError' };
}

export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { [UNIT]: wasmUrl } });
  const wasm = await loadOfslWasm(UNIT, { moduleUrl: wasmUrl });
  const context = await wasm.createContext(['network.server.listen', 'network.server.read']);
  const endpoint = new IPEndpoint({ address: new IPAddress({ family: IPFamily.IPV4, value: '127.0.0.1', scopeId: null }), port: 0 });
  const listenOptions = new NetworkListenOptions({ protocol: NetworkServerProtocol.TCP, endpoint, placement: NetworkServerPlacement.LOCAL, tls: null, provider: null, limits: new NetworkServerLimits({ maxSessions: 8, maxFrameBytes: 65536n, idleTimeoutMs: null, acceptTimeoutMs: 1000 }) });
  const cases: Array<Record<string, unknown>> = [];
  let listener: Awaited<ReturnType<typeof Server.listen>> | null = null;
  try {
    try {
      listener = await Server.listen(context, listenOptions);
      const info = await listener.info();
      const passed = info.state === NetworkListenerState.LISTENING && info.actualPlacement === NetworkServerPlacement.LOCAL;
      cases.push({ id: 'NET-SRV-LISTEN-001', status: passed ? 'pass' : 'fail', outcome: 'success', evidence: { state: info.state, placement: info.actualPlacement, port: info.endpoint.port } });
      await listener.dispose();
      listener = null;
      cases.push({ id: 'NET-SRV-LISTENER-DISPOSE-001', status: 'pass', outcome: 'success', evidence: { disposed: true } });
    } catch (error) {
      const observed = errorShape(error);
      const unsupported = observed?.code === -5 || observed?.name === 'OFSN_ERR_NOT_SUPPORTED';
      cases.push({ id: 'NET-SRV-LISTEN-001', status: unsupported ? 'pass' : 'fail', outcome: unsupported ? 'unsupported' : 'error', errorCode: observed });
      cases.push({ id: 'NET-SRV-LISTENER-DISPOSE-001', status: unsupported ? 'pass' : 'fail', outcome: unsupported ? 'not-created' : 'error', errorCode: observed });
    }
    const failed = cases.filter((item) => item.status !== 'pass').length;
    return { schemaVersion: 'ofsl-network-example@1', package: PACKAGE, unit: UNIT, version: VERSION, runtime: 'ts-wasm', cases, passed: cases.length - failed, failed, status: failed === 0 ? 'pass' : 'fail' };
  } finally {
    if (listener) await listener.dispose().catch(() => undefined);
    await context.destroy().catch(() => undefined);
  }
}
