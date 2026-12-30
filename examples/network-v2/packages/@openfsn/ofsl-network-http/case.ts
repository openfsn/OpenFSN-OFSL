import { configureOfslRuntime, createBrowserNetworkHttpModuleFactory, loadOfslWasm } from '@openfsn/ofsl-runtime';
import { NetworkHeader, NetworkHeaders, NetworkOperationOptions } from '@openfsn/ofsl-network';
import {
  HTTP,
  HTTPExecuteOptions,
  HTTPRequest,
  HTTPStreamRequest,
  HTTPOpenOptions,
  HTTPRedirectMode,
} from '@openfsn/ofsl-network-http';

const UNIT = 'network_http';
const PACKAGE = '@openfsn/ofsl-network-http';
const VERSION = '2.6.0';

function errorShape(error: unknown) {
  if (typeof error !== 'object' || error === null) return null;
  const value = error as { code?: unknown; name?: unknown };
  return { code: typeof value.code === 'number' || typeof value.code === 'string' ? value.code : null, name: typeof value.name === 'string' ? value.name : 'OFSLError' };
}

export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({
    moduleUrls: { [UNIT]: wasmUrl },
    moduleFactories: { [UNIT]: createBrowserNetworkHttpModuleFactory() },
  });
  const wasm = await loadOfslWasm(UNIT, { moduleUrl: wasmUrl });
  const context = await wasm.createContext(['network.http.execute', 'network.http.open', 'network.http.read', 'network.http.write']);
  const headers = new NetworkHeaders({ entries: [new NetworkHeader({ name: 'accept', value: 'text/plain' })] });
  const executeRequest = new HTTPRequest({ method: 'GET', url: 'http://127.0.0.1:39003/hello', headers, body: null });
  const executeOptions = new HTTPExecuteOptions({ timeoutMs: 30000, provider: null, maxResponseBytes: 65536n, redirect: HTTPRedirectMode.MANUAL, maxRedirects: null, version: null, decompress: null, proxy: null, cookies: null });
  const streamRequest = new HTTPStreamRequest({ method: 'POST', url: 'http://127.0.0.1:39003/echo', headers: new NetworkHeaders({ entries: [new NetworkHeader({ name: 'content-type', value: 'application/octet-stream' })] }) });
  const openOptions = new HTTPOpenOptions({ timeoutMs: 30000, provider: null, redirect: HTTPRedirectMode.MANUAL, maxRedirects: null, version: null, decompress: null, maxChunkBytes: 65536 });
  const operationOptions = new NetworkOperationOptions({ timeoutMs: 30000, provider: null });
  const cases: Array<Record<string, unknown>> = [];
  try {
    try {
      const response = await HTTP.execute(context, executeRequest, new Uint8Array(), executeOptions);
      cases.push({ id: 'NET-HTTP-EXECUTE-001', status: response.head.status >= 200 && response.head.status < 300 ? 'pass' : 'fail', outcome: 'success', evidence: { status: response.head.status, bytes: response.body.length } });
    } catch (error) {
      cases.push({ id: 'NET-HTTP-EXECUTE-001', status: 'fail', outcome: 'error', errorCode: errorShape(error) });
    }
    try {
      const exchange = await HTTP.open(context, streamRequest, openOptions);
      try {
        const written = await exchange.write(new TextEncoder().encode('ofsl-http-echo'), true, operationOptions);
        const chunk = await exchange.read(65536, operationOptions);
        const head = await exchange.info();
        cases.push({ id: 'NET-HTTP-OPEN-001', status: head.status >= 200 && head.status < 300 && written > 0 && chunk.data.length > 0 ? 'pass' : 'fail', outcome: 'success', evidence: { status: head.status, bytes: chunk.data.length, end: chunk.end } });
      } finally {
        await exchange.dispose();
      }
    } catch (error) {
      cases.push({ id: 'NET-HTTP-OPEN-001', status: 'fail', outcome: 'error', errorCode: errorShape(error) });
    }
    const failed = cases.filter((item) => item.status !== 'pass').length;
    return { schemaVersion: 'ofsl-network-example@1', package: PACKAGE, unit: UNIT, version: VERSION, runtime: 'ts-wasm', cases, passed: cases.length - failed, failed, status: failed === 0 ? 'pass' : 'fail' };
  } finally {
    await context.destroy().catch(() => undefined);
  }
}
