import assert from 'node:assert/strict';
import test from 'node:test';
import { runLinuxD05Acceptance } from './linux-d05/acceptanceFlow.mjs';

test('Linux D05 受控 Ubuntu Host/G 正式安全 runner', async () => {
  const result = await runLinuxD05Acceptance();
  assert.notEqual(result.identity.tests.t22.eofRace, 'partial-unknown-response',
    `T22 EOF竞态未取得真实response；候选仅为partial，身份见 ${result.identityPath}`);
  process.stdout.write(`D05_CANDIDATE ${JSON.stringify({
    candidateId: result.candidateId,
    candidate: result.candidate,
    identity: result.identityPath,
    pair: result.identity.pair,
    tests: result.identity.tests,
  })}\n`);
});
