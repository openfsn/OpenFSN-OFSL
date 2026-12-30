import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { DeterministicRandomAlgorithm, RandomSequence } from '@openfsn/ofsl-deterministic_random';

const CASE_ID = 'OFSTD-DETERMINISTIC-RANDOM-001';
function bytesHex(bytes: Uint8Array): string { return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join(''); }
export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { deterministic_random: wasmUrl } });
  try {
    const sequence = await RandomSequence.create(5489n, DeterministicRandomAlgorithm.MT19937_64_V1);
    try {
      const bytes = await sequence.fillBytes(10n);
      const next = await sequence.next();
      return { caseId: CASE_ID, unit: 'deterministic_random', status: 'PASS' as const, summary: 'MT19937-64 V1 固定种子 KAT', normalizedObservation: { bytesHex: bytesHex(bytes), next: next.toString() }, errorCode: null };
    } finally { await sequence.dispose(); }
  } catch (error) {
    const value = error as { code?: number | string; name?: string };
    return { caseId: CASE_ID, unit: 'deterministic_random', status: 'FAIL' as const, summary: 'MT19937-64 V1 固定种子 KAT', normalizedObservation: {}, errorCode: value.code === undefined ? null : { code: value.code, name: value.name ?? 'OFSLError' } };
  }
}
