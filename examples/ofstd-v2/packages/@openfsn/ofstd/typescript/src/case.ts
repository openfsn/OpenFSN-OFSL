import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { Capability, SecureRandom } from '@openfsn/ofstd';

const CASE_ID = 'OFSTD-FOUNDATION-001';
const UNIT = 'foundation';
const SUMMARY = '固定长度安全随机填充';

function publicErrorCode(error: unknown): { code: number; name: string } | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  const value = error as { code: unknown; name?: unknown };
  if (typeof value.code !== 'number') return null;
  return { code: value.code, name: typeof value.name === 'string' ? value.name : 'OFSLError' };
}

export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { [UNIT]: wasmUrl } });
  try {
    const output = new Uint8Array(24);
    await SecureRandom.fill(output);
    let captured: { code: number; name: string } | null = null;
    try {
      await Capability.query(0);
    } catch (error) {
      captured = publicErrorCode(error);
    }
    const errorMatched = captured !== null
      && captured.code === -2
      && captured.name === 'OFSN_ERR_INVALID_ARG';
    return {
      caseId: CASE_ID,
      unit: UNIT,
      status: errorMatched ? ('PASS' as const) : ('FAIL' as const),
      summary: SUMMARY,
      normalizedObservation: errorMatched
        ? { length: output.length, errorCode: captured!.code, errorName: captured!.name }
        : { length: output.length },
      errorCode: null,
    };
  } catch (error) {
    return { caseId: CASE_ID, unit: UNIT, status: 'FAIL' as const, summary: SUMMARY, normalizedObservation: {}, errorCode: publicErrorCode(error) };
  }
}
