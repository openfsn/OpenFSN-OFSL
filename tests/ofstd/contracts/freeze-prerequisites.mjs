import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

import { buildPrerequisiteSnapshot, repoRoot } from './prerequisite-model.mjs';

const candidateCommit = parseCandidate(process.argv.slice(2)) ?? gitHead();
const snapshot = buildPrerequisiteSnapshot(candidateCommit);
const outputPath = resolve(repoRoot, 'tests/ofstd/contracts/prerequisite-freeze.json');

writeFileSync(outputPath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
console.log(`[OFSTD v0.8 prerequisites] frozen candidate=${candidateCommit}`);

function parseCandidate(args) {
  if (args.length === 0) {
    return undefined;
  }
  if (args.length !== 2 || args[0] !== '--candidate' || !args[1]) {
    throw new Error('用法：node freeze-prerequisites.mjs [--candidate <full-commit>]');
  }
  return args[1];
}

function gitHead() {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  if (result.status !== 0) {
    throw new Error([result.stdout, result.stderr].filter(Boolean).join('\n'));
  }
  return result.stdout.trim();
}
