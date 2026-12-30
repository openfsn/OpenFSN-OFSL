import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { assertSnapshotCurrent, repoRoot } from './prerequisite-model.mjs';

const manifestPath = resolve(repoRoot, 'tests/ofstd/contracts/prerequisite-freeze.json');
if (!existsSync(manifestPath)) {
  throw new Error('缺少机器可读前置冻结清单：tests/ofstd/contracts/prerequisite-freeze.json');
}

const snapshot = JSON.parse(readFileSync(manifestPath, 'utf8'));
assertSnapshotCurrent(snapshot);
console.log(`[OFSTD v0.8 prerequisites] ${snapshot.prerequisites.length} versions, ${snapshot.acceptedRfcs.length} RFCs, candidate=${snapshot.candidate.commit}`);
