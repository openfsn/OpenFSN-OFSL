import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { BinaryReader, BinaryType, BinaryWriter, ByteOrder } from '@openfsn/ofsl-binary';

const CASE_ID = 'OFSTD-BINARY-001';
function bytesHex(bytes: Uint8Array): string { return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join(''); }
export async function runCase(wasmUrl: string | URL) {
  configureOfslRuntime({ moduleUrls: { binary: wasmUrl } });
  try {
    const encoded = await BinaryWriter.writeNumeric(BinaryType.UINT16, 0x1234n, ByteOrder.BIG_ENDIAN);
    await BinaryReader.readNumeric(encoded, 0n, BinaryType.UINT16, ByteOrder.BIG_ENDIAN);
    return { caseId: CASE_ID, unit: 'binary', status: 'PASS' as const, summary: 'UINT16 大端序写入', normalizedObservation: { bytesHex: bytesHex(encoded) }, errorCode: null };
  } catch (error) {
    const value = error as { code?: number | string; name?: string };
    return { caseId: CASE_ID, unit: 'binary', status: 'FAIL' as const, summary: 'UINT16 大端序写入', normalizedObservation: {}, errorCode: value.code === undefined ? null : { code: value.code, name: value.name ?? 'OFSLError' } };
  }
}
