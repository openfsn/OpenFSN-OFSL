import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { Console, ConsoleLevel } from '@openfsn/ofsl-debug';

const CASE_ID = 'OFSTD-DEBUG-001';
const UNIT = 'debug';
const SUMMARY = 'Console 输出与高精度计时';

export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { [UNIT]: wasmUrl } });
  try {
    const enabled = await Console.isEnabled(ConsoleLevel.LOG);
    await Console.log('ofsl-debug example');
    await Console.time('ofsl-debug-timer');
    const elapsedLog = await Console.timeLog('ofsl-debug-timer', 'tick');
    const elapsedEnd = await Console.timeEnd('ofsl-debug-timer');
    const timerOrdered = elapsedLog >= 0n && elapsedEnd >= elapsedLog;
    const passed = enabled && timerOrdered;
    return {
      caseId: CASE_ID,
      unit: UNIT,
      status: passed ? ('PASS' as const) : ('FAIL' as const),
      summary: SUMMARY,
      normalizedObservation: { enabled, timerOrdered },
      errorCode: null,
    };
  } catch (error) {
    const value = error as { code?: number; name?: string };
    return {
      caseId: CASE_ID,
      unit: UNIT,
      status: 'FAIL' as const,
      summary: SUMMARY,
      normalizedObservation: {},
      errorCode: typeof value.code === 'number' ? { code: value.code, name: value.name ?? 'OFSLError' } : null,
    };
  }
}
