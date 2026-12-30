import { configureOfslRuntime, loadOfslWasm } from '@openfsn/ofsl-runtime';
import { DNS, DNSAddressFamily, DNSResolveOptions } from '@openfsn/ofsl-network/DNS';

const UNIT = 'network_dns';
const PACKAGE = '@openfsn/ofsl-network';
const VERSION = '2.6.0';

function errorShape(error: unknown) {
  if (typeof error !== 'object' || error === null) return null;
  const value = error as { code?: unknown; name?: unknown };
  return {
    code: typeof value.code === 'number' || typeof value.code === 'string' ? value.code : null,
    name: typeof value.name === 'string' ? value.name : 'OFSLError',
  };
}

export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { [UNIT]: wasmUrl } });
  const wasm = await loadOfslWasm(UNIT, { moduleUrl: wasmUrl });
  const allowed = await wasm.createContext(['network.dns.resolve']);
  const denied = await wasm.createContext([]);
  const resolveOptions = new DNSResolveOptions({ timeoutMs: 30000, provider: null, family: DNSAddressFamily.IPV4, maxResults: 8 });
  const deniedOptions = new DNSResolveOptions({ timeoutMs: 1000, provider: null, family: DNSAddressFamily.IPV4, maxResults: 1 });
  const cases: Array<Record<string, unknown>> = [];
  try {
    try {
      const addresses = await DNS.resolve(allowed, 'localhost', resolveOptions);
      cases.push({ id: 'NET-DNS-RESOLVE-001', status: addresses.length > 0 ? 'pass' : 'fail', outcome: 'success', evidence: { count: addresses.length } });
    } catch (error) {
      const observed = errorShape(error);
      const unsupported = observed?.code === -5 || observed?.name === 'OFSN_ERR_NOT_SUPPORTED';
      cases.push({ id: 'NET-DNS-RESOLVE-001', status: unsupported ? 'pass' : 'fail', outcome: unsupported ? 'unsupported' : 'error', errorCode: observed });
    }
    try {
      await DNS.resolve(denied, 'localhost', deniedOptions);
      cases.push({ id: 'NET-DNS-PERMISSION-DENIED-001', status: 'fail', outcome: 'error', errorCode: null });
    } catch (error) {
      const observed = errorShape(error);
      const deniedByPolicy = observed?.code === -9 || observed?.name === 'OFSN_ERR_PERMISSION_DENIED';
      cases.push({ id: 'NET-DNS-PERMISSION-DENIED-001', status: deniedByPolicy ? 'pass' : 'fail', outcome: 'error', errorCode: observed });
    }
    const failed = cases.filter((item) => item.status !== 'pass').length;
    return { schemaVersion: 'ofsl-network-example@1', package: PACKAGE, unit: UNIT, version: VERSION, runtime: 'ts-wasm', cases, passed: cases.length - failed, failed, status: failed === 0 ? 'pass' : 'fail' };
  } finally {
    await denied.destroy().catch(() => undefined);
    await allowed.destroy().catch(() => undefined);
  }
}
