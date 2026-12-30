import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { BoundedQueue, QueueValueKind } from '@openfsn/ofsl-synchronization';

const CASE_ID = 'OFSTD-SYNCHRONIZATION-001';
function bytesHex(bytes: Uint8Array): string { return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join(''); }
export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { synchronization: wasmUrl } });
  try {
    const queue = await BoundedQueue.create(QueueValueKind.BYTES, 1n, 3n);
    try {
      await queue.push(42n, new Uint8Array([1, 2, 3]), 0n, 0);
      const item = await queue.pop(0n, 0);
      await queue.close();
      return { caseId: CASE_ID, unit: 'synchronization', status: 'PASS' as const, summary: 'BoundedQueue BYTES 往返', normalizedObservation: { scalar: item.scalarPayload.toString(), bytesHex: bytesHex(item.bytesPayload), present: item.present }, errorCode: null };
    } finally { await queue.dispose(); }
  } catch (error) {
    const value = error as { code?: number | string; name?: string };
    return { caseId: CASE_ID, unit: 'synchronization', status: 'FAIL' as const, summary: 'BoundedQueue BYTES 往返', normalizedObservation: {}, errorCode: value.code === undefined ? null : { code: value.code, name: value.name ?? 'OFSLError' } };
  }
}
