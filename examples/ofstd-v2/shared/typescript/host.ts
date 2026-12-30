export interface ExampleResult {
  caseId: string;
  unit: string;
  status: 'PASS' | 'FAIL' | 'UNSUPPORTED';
  summary: string;
  normalizedObservation: Record<string, unknown>;
  errorCode: { code: number; name: string } | null;
}

export function resultExitCode(result: ExampleResult): number {
  return result.status !== 'PASS' && result.status !== 'UNSUPPORTED' ? 1 : 0;
}
