import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { NumericArithmetic, NumericOperation, NumericType } from '@openfsn/ofsl-numeric';

const CASE_ID = 'OFSTD-NUMERIC-001';
const UNIT = 'numeric';
const SUMMARY = 'INT32 加法';

export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { [UNIT]: wasmUrl } });
  try {
    const result = await NumericArithmetic.binary(NumericOperation.ADD, NumericType.INT32, 2n, NumericType.INT32, 3n);
    return { caseId: CASE_ID, unit: UNIT, status: 'PASS' as const, summary: SUMMARY, normalizedObservation: { type: result.type, payload: result.payload.toString() }, errorCode: null };
  } catch (error) {
    const value = error as { code?: number | string; name?: string };
    return { caseId: CASE_ID, unit: UNIT, status: 'FAIL' as const, summary: SUMMARY, normalizedObservation: {}, errorCode: value.code === undefined ? null : { code: value.code, name: value.name ?? 'OFSLError' } };
  }
}
