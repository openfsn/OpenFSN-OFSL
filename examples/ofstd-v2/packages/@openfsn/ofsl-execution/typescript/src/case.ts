import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { Channel } from '@openfsn/ofsl-execution';

const CASE_ID = 'OFSTD-EXECUTION-001';
function publicErrorCode(error: unknown): { code: number | string; name: string } | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  const value = error as { code: unknown; name?: unknown };
  return typeof value.code === 'number' || typeof value.code === 'string' ? { code: value.code, name: typeof value.name === 'string' ? value.name : 'OFSLError' } : null;
}
function bytesHex(bytes: Uint8Array): string { return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join(''); }
export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { execution: wasmUrl } });
  try {
    const channel = await Channel.create(1n, 3n);
    try {
      await channel.put(3, 5n, new Uint8Array([1, 2, 3]), 0n, 0);
      const item = await channel.take(0n, 0);
      await channel.close();
      return { caseId: CASE_ID, unit: 'execution', status: 'PASS' as const, summary: 'Channel typed payload 往返', normalizedObservation: { kind: item.kind, scalar: item.scalarPayload.toString(), bytesHex: bytesHex(item.bytesPayload), present: item.present }, errorCode: null };
    } finally { await channel.dispose(); }
  } catch (error) {
    return { caseId: CASE_ID, unit: 'execution', status: 'FAIL' as const, summary: 'Channel typed payload 往返', normalizedObservation: {}, errorCode: publicErrorCode(error) };
  }
}
