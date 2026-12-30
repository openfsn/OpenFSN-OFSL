import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  assertSnapshotCurrent,
  inspectAcceptedRfcSource,
  inspectPlanTerminalSource,
  repoRoot,
} from './prerequisite-model.mjs';

const snapshot = JSON.parse(readFileSync(
  resolve(repoRoot, 'tests/ofstd/contracts/prerequisite-freeze.json'),
  'utf8',
));

test('当前机器可读前置冻结清单保持有效', () => {
  assert.doesNotThrow(() => assertSnapshotCurrent(snapshot));
});

test('历史冻结校验不依赖后续工作树变化', () => {
  const historicalHeader = snapshot.frozenInputGroups.capability
    .find(({ path }) => path === 'cpp/runtime/ofsn_abi.h');
  const currentHeader = readFileSync(resolve(repoRoot, 'cpp/runtime/ofsn_abi.h'));
  assert.notEqual(historicalHeader.sha256, createHash('sha256').update(currentHeader).digest('hex'));
  assert.doesNotThrow(() => assertSnapshotCurrent(snapshot));
});

test('冻结输入哈希被篡改时 fail-closed', () => {
  for (const groupName of Object.keys(snapshot.frozenInputGroups)) {
    const tampered = structuredClone(snapshot);
    tampered.frozenInputGroups[groupName][0].sha256 = '0'.repeat(64);
    assert.throws(
      () => assertSnapshotCurrent(tampered),
      /前置状态或冻结输入已漂移/,
      groupName,
    );
  }
});

test('非 done、非 pass 与重复终态记录均 fail-closed', () => {
  const source = (featureState, records) => `
- feature/example: ${featureState}: example; type=code; files=x; tests=x
${records}
## currentStatus
### stage
completed；example
`;
  const pass = '- test/version-acceptance: pass: ok; tests=tests/example.mjs; covers=policy/example; reviewed=test; datetime=2026-08-16T00:00:00Z';
  const fail = '- test/version-acceptance: fail: no; tests=tests/example.mjs; covers=policy/example; reviewed=test; datetime=2026-08-16T00:00:00Z';
  assert.throws(
    () => inspectPlanTerminalSource(source('pending', pass), 'fixture-plan', 'version-acceptance'),
    /仍有非 done feature/,
  );
  assert.throws(
    () => inspectPlanTerminalSource(source('done', fail), 'fixture-plan', 'version-acceptance'),
    /未通过/,
  );
  assert.throws(
    () => inspectPlanTerminalSource(source('done', `${pass}\n${pass}`), 'fixture-plan', 'version-acceptance'),
    /必须且只能出现一次/,
  );
});

test('RFC 非 accepted 时 fail-closed', () => {
  assert.throws(
    () => inspectAcceptedRfcSource('status: proposed\n', 'fixture-rfc'),
    /未 accepted/,
  );
});

test('前置版本证据被篡改时 fail-closed', () => {
  const tampered = structuredClone(snapshot);
  tampered.prerequisites[0].acceptanceSummary = 'tampered';
  assert.throws(
    () => assertSnapshotCurrent(tampered),
    /前置状态或冻结输入已漂移/,
  );
});
