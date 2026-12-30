import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { Math as OfslMath, MathOperation, MathType } from '@openfsn/ofsl-math';

const CASE_ID = 'OFSTD-MATH-001';
export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { math: wasmUrl } });
  try {
    const result = await OfslMath.unary(MathOperation.SQUARE_ROOT, MathType.FLOAT64, 4616189618054758400n);
    const passed = result.payload === 4611686018427387904n;
    return { caseId: CASE_ID, unit: 'math', status: passed ? 'PASS' as const : 'FAIL' as const, summary: 'FLOAT64 平方根', normalizedObservation: { payload: result.payload.toString() }, errorCode: null };
  } catch (error) {
    const value = error as { code?: number | string; name?: string };
    return { caseId: CASE_ID, unit: 'math', status: 'FAIL' as const, summary: 'FLOAT64 平方根', normalizedObservation: {}, errorCode: value.code === undefined ? null : { code: value.code, name: value.name ?? 'OFSLError' } };
  }
}
