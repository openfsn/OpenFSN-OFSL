import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { Bytes } from '@openfsn/ofsl-memory';

const CASE_ID = 'OFSTD-MEMORY-001';
function bytesHex(bytes: Uint8Array): string { return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join(''); }
export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { memory: wasmUrl } });
  try {
    const output = await Bytes.fill(4n, 0xab);
    return { caseId: CASE_ID, unit: 'memory', status: 'PASS' as const, summary: 'Bytes 固定填充', normalizedObservation: { bytesHex: bytesHex(output) }, errorCode: null };
  } catch (error) {
    const value = error as { code?: number | string; name?: string };
    return { caseId: CASE_ID, unit: 'memory', status: 'FAIL' as const, summary: 'Bytes 固定填充', normalizedObservation: {}, errorCode: value.code === undefined ? null : { code: value.code, name: value.name ?? 'OFSLError' } };
  }
}
