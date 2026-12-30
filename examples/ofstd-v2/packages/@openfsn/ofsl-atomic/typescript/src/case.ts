import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { AtomicType, AtomicValue, FetchOperation, MemoryOrder } from '@openfsn/ofsl-atomic';

const CASE_ID = 'OFSTD-ATOMIC-001';
export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { atomic: wasmUrl } });
  try {
    const value = await AtomicValue.create(AtomicType.UINT64, 1n);
    try {
      const previous = await value.fetch(FetchOperation.ADD, 2n, MemoryOrder.SEQUENTIALLY_CONSISTENT);
      const exchanged = await value.compareExchange(3n, 5n, MemoryOrder.SEQUENTIALLY_CONSISTENT, MemoryOrder.SEQUENTIALLY_CONSISTENT);
      const current = await value.load(MemoryOrder.SEQUENTIALLY_CONSISTENT);
      return { caseId: CASE_ID, unit: 'atomic', status: 'PASS' as const, summary: 'UINT64 原子状态迁移', normalizedObservation: { previous: previous.toString(), observed: exchanged.observed.toString(), exchanged: exchanged.exchanged, value: current.toString() }, errorCode: null };
    } finally { await value.dispose(); }
  } catch (error) {
    const value = error as { code?: number | string; name?: string };
    return { caseId: CASE_ID, unit: 'atomic', status: 'FAIL' as const, summary: 'UINT64 原子状态迁移', normalizedObservation: {}, errorCode: value.code === undefined ? null : { code: value.code, name: value.name ?? 'OFSLError' } };
  }
}
