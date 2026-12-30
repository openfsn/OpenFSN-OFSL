// 测试专用候选清单与摘要签名，不代表真实交付证据。
import { sha256OfCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';

export const candidateVersion = '2.0.0';

export function finalCandidateFixture(registry) {
  const requiredProfiles = [...registry.activeProfiles].sort().map((profile) => ({
    profile,
    contractUnits: registry.sdkCompositions?.[profile]?.contractUnits
      ?? [profile],
  }));
  const units = [...new Set(requiredProfiles.flatMap(({ contractUnits }) => contractUnits))].sort();
  const sourceDigestMap = Object.fromEntries(units.map((unit, index) => [unit, `${String(index + 1).repeat(64)}`.slice(0, 64)]));
  const idlDigestMap = Object.fromEntries(units.map((unit, index) => [unit, `${String(index + 2).repeat(64)}`.slice(0, 64)]));
  const coverage = Object.fromEntries([
    ['caseAllocation', 'a'], ['contract', 'b'], ['cutover', 'c'],
    ['final', 'd'], ['modules', 'e'], ['ofstd', 'f'],
  ].map(([name, value]) => [name, value.repeat(64)]));
  const receipts = Object.fromEntries([
    ['contractReceipt', 'contract'], ['cutoverReadyReceipt', 'cutover-ready'],
    ['cutoverReceipt', 'cutover'], ['finalReceipt', 'final'],
    ['moduleReceipt', 'modules'], ['ofstdReceipt', 'ofstd'],
  ].map(([key, name]) => [key, {
    path: `reports/migrations/v2/${name}-receipt.json`,
    receiptDigest: `${name.replaceAll('-', '').slice(0, 1).repeat(64)}`,
    coverageDigest: coverage[name === 'cutover-ready' ? 'cutover' : name],
  }]));
  const candidateId = 'candidate-v2-final-001';
  const cutoverDigest = 'c'.repeat(64);
  const manifest = {
    schemaVersion: 'ofsl-v2-migration-candidate-manifest-1',
    status: 'final-candidate-ready',
    releaseVersion: candidateVersion,
    againstVersion: '0.8.0',
    candidateId,
    cutoverDigest,
    sourceTreeDigest: '1'.repeat(64),
    sourceCommit: '1'.repeat(40),
    dirtyState: { boundToCommit: true, sourceCommit: '1'.repeat(40) },
    generationRunId: '2'.repeat(64),
    sourceDigestMap,
    idlDigestMap,
    aggregateSourceDigest: sha256OfCanonicalJson(sourceDigestMap),
    aggregateIdlDigest: sha256OfCanonicalJson(idlDigestMap),
    requiredProfiles,
    receiptCoverageDigestMap: coverage,
    receipts,
    candidateInputs: {
      candidateId,
      postCutoverSourceTreeDigest: '1'.repeat(64),
      cutoverDigest,
      version: candidateVersion,
      againstVersion: '0.8.0',
      toolchain: { node: 'v22.14.0' },
      requiredProfiles,
      receiptCoverageDigestMap: { caseAllocation: coverage.caseAllocation },
    },
  };
  return { ...manifest, manifestDigest: sha256OfCanonicalJson(manifest) };
}

export function signCandidate(value) {
  const { manifestDigest: _manifestDigest, ...unsigned } = value;
  return { ...unsigned, manifestDigest: sha256OfCanonicalJson(unsigned) };
}
