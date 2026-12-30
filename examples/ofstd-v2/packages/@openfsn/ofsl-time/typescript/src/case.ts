import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { Clock, ClockKind, Duration } from '@openfsn/ofsl-time';

const CASE_ID = 'OFSTD-TIME-001';
export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { time: wasmUrl } });
  try {
    const normalized = await Duration.normalize(new Duration({ seconds: 1n, nanoseconds: -1 }));
    await Clock.info(ClockKind.MONOTONIC);
    return { caseId: CASE_ID, unit: 'time', status: 'PASS' as const, summary: 'Duration 负纳秒规范化', normalizedObservation: { seconds: normalized.seconds.toString(), nanoseconds: normalized.nanoseconds }, errorCode: null };
  } catch (error) {
    const value = error as { code?: number | string; name?: string };
    return { caseId: CASE_ID, unit: 'time', status: 'FAIL' as const, summary: 'Duration 负纳秒规范化', normalizedObservation: {}, errorCode: value.code === undefined ? null : { code: value.code, name: value.name ?? 'OFSLError' } };
  }
}
