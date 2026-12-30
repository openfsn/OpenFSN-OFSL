import { configureOfslRuntime, loadOfslWasm } from '@openfsn/ofsl-runtime';
import { Network } from '@openfsn/ofsl-network';
import type { OfslContext } from '@openfsn/ofsl-runtime';

const CASE_ID = 'NET-CAP-INFO-001';
const PACKAGE = '@openfsn/ofsl-network';
const UNIT = 'network_capability';
const VERSION = '2.6.0';

type PublicError = { code: number | string; name?: string };
type ExampleCase = {
  id: string;
  status: 'pass' | 'fail';
  outcome: 'success' | 'error';
  evidence?: { snapshotCount: number; unitFound: boolean } | null;
  errorCode?: ReturnType<typeof publicError>;
};

function publicError(error: unknown): { code: number | string; name: string } | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  const value = error as PublicError;
  if (typeof value.code !== 'number' && typeof value.code !== 'string') return null;
  return { code: value.code, name: typeof value.name === 'string' ? value.name : 'OFSLError' };
}

function snapshotProvider(snapshots: readonly unknown[]) {
  const provider = (snapshots[0] as { provider?: unknown } | undefined)?.provider;
  return provider && typeof provider === 'object' ? provider : null;
}

export async function runCase(wasmUrl: string | URL) {
  let wasm: Awaited<ReturnType<typeof loadOfslWasm>> | null = null;
  let allowed: OfslContext | null = null;
  let denied: OfslContext | null = null;
  const cases: ExampleCase[] = [];
  try {
    configureOfslRuntime({ moduleUrls: { [UNIT]: wasmUrl } });
    wasm = await loadOfslWasm(UNIT, { moduleUrl: wasmUrl });
    allowed = await wasm.createContext(['network.capability.read']);
    const snapshots = await Network.info(allowed);
    const hasCapability = snapshots.some((snapshot) => snapshot.unit === UNIT);
    const identity = snapshotProvider(snapshots) as { mode?: unknown } | null;
    cases.push({
      id: CASE_ID,
      status: hasCapability ? 'pass' : 'fail',
      outcome: 'success',
      evidence: { snapshotCount: snapshots.length, unitFound: hasCapability },
    });

    denied = await wasm.createContext([]);
    try {
      await Network.info(denied);
      cases.push({
        id: 'NET-CAP-PERMISSION-DENIED-001',
        status: 'fail',
        outcome: 'error',
        errorCode: null,
      });
    } catch (error) {
      const errorCode = publicError(error);
      cases.push({
        id: 'NET-CAP-PERMISSION-DENIED-001',
        status: errorCode?.code === -9 || errorCode?.name === 'OFSN_ERR_PERMISSION_DENIED' ? 'pass' : 'fail',
        outcome: 'error',
        errorCode,
      });
    }

    return {
      schemaVersion: 'ofsl-network-example@1',
      package: PACKAGE,
      unit: UNIT,
      version: VERSION,
      runtime: 'ts-wasm',
      provider: { requested: 'auto', resolved: typeof identity?.mode === 'string' ? identity.mode : null },
      providerIdentity: identity,
      cases,
      passed: cases.filter((item) => item.status === 'pass').length,
      failed: cases.filter((item) => item.status === 'fail').length,
      status: cases.every((item) => item.status === 'pass') ? 'pass' : 'fail',
    };
  } catch (error) {
    const errorCode = publicError(error);
    return {
      schemaVersion: 'ofsl-network-example@1',
      package: PACKAGE,
      unit: UNIT,
      version: VERSION,
      runtime: 'ts-wasm',
      provider: { requested: 'auto', resolved: null },
      providerIdentity: null,
      cases: [{ id: CASE_ID, status: 'fail', outcome: 'success', evidence: null, errorCode }],
      passed: 0,
      failed: 1,
      status: 'fail',
    };
  } finally {
    if (denied) await denied.destroy().catch(() => undefined);
    if (allowed) await allowed.destroy().catch(() => undefined);
  }
}
