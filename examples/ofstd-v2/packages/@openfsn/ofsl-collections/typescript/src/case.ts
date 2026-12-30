import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { List, SortOrder, Value, ValueKind } from '@openfsn/ofsl-collections';

const CASE_ID = 'OFSTD-COLLECTIONS-001';
export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { collections: wasmUrl } });
  try {
    const list = new List({ values: [new Value({ kind: ValueKind.INT32, scalarPayload: 2n, bytesPayload: new Uint8Array() }), new Value({ kind: ValueKind.INT32, scalarPayload: 1n, bytesPayload: new Uint8Array() })] });
    const sorted = await List.sort(list, SortOrder.ASCENDING, 0n, 2n);
    return { caseId: CASE_ID, unit: 'collections', status: 'PASS' as const, summary: 'INT32 List 升序排序', normalizedObservation: { kind: await Value.kind(sorted.values[0]!), scalars: sorted.values.map((value) => value.scalarPayload.toString()) }, errorCode: null };
  } catch (error) {
    const value = error as { code?: number | string; name?: string };
    return { caseId: CASE_ID, unit: 'collections', status: 'FAIL' as const, summary: 'INT32 List 升序排序', normalizedObservation: {}, errorCode: value.code === undefined ? null : { code: value.code, name: value.name ?? 'OFSLError' } };
  }
}
