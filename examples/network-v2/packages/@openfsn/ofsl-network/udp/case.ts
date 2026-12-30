import { configureOfslRuntime, loadOfslWasm } from '@openfsn/ofsl-runtime';
import {
  IPAddress,
  IPEndpoint,
  IPFamily,
  NetworkResourceState,
} from '@openfsn/ofsl-network';
import {
  UDP,
  UDPBindOptions,
} from '@openfsn/ofsl-network/UDP';

const UNIT = 'network_udp';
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
  const allowed = await wasm.createContext(['network.udp.bind', 'network.udp.read', 'network.udp.write']);
  const denied = await wasm.createContext([]);
  const endpoint = new IPEndpoint({ address: new IPAddress({ family: IPFamily.IPV4, value: '127.0.0.1', scopeId: null }), port: 0 });
  const bindOptions = new UDPBindOptions({ timeoutMs: 30000, provider: null, reuseAddress: true, broadcast: null });
  const deniedBindOptions = new UDPBindOptions({ timeoutMs: 1000, provider: null, reuseAddress: null, broadcast: null });
  const cases: Array<Record<string, unknown>> = [];
  try {
    try {
      const socket = await UDP.bind(allowed, endpoint, bindOptions);
      const info = await socket.info();
      await socket.dispose();
      cases.push({ id: 'NET-UDP-BIND-001', status: info.state === NetworkResourceState.OPEN ? 'pass' : 'fail', outcome: 'success', evidence: { port: info.local.port } });
    } catch (error) {
      const observed = errorShape(error);
      const unsupported = observed?.code === -5 || observed?.name === 'OFSN_ERR_NOT_SUPPORTED';
      cases.push({ id: 'NET-UDP-BIND-001', status: unsupported ? 'pass' : 'fail', outcome: unsupported ? 'unsupported' : 'error', errorCode: observed });
    }
    try {
      await UDP.bind(denied, endpoint, deniedBindOptions);
      cases.push({ id: 'NET-UDP-PERMISSION-DENIED-001', status: 'fail', outcome: 'error', errorCode: null });
    } catch (error) {
      const observed = errorShape(error);
      cases.push({ id: 'NET-UDP-PERMISSION-DENIED-001', status: observed?.code === -9 || observed?.name === 'OFSN_ERR_PERMISSION_DENIED' ? 'pass' : 'fail', outcome: 'error', errorCode: observed });
    }
    const failed = cases.filter((item) => item.status !== 'pass').length;
    return { schemaVersion: 'ofsl-network-example@1', package: PACKAGE, unit: UNIT, version: VERSION, runtime: 'ts-wasm', cases, passed: cases.length - failed, failed, status: failed === 0 ? 'pass' : 'fail' };
  } finally {
    await denied.destroy().catch(() => undefined);
    await allowed.destroy().catch(() => undefined);
  }
}
